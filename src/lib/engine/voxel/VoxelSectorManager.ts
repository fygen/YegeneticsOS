import * as THREE from 'three';
import { buildSectorGreedyMesh, type SectorMeshOutput, type VoxelMeshBuffers } from './VoxelGreedyMesher';
import { createVoxelShaderMaterial } from './VoxelMaterial';
import { generateVoxelSector, sampleBiome, type VoxelBiomeId } from './VoxelTerrainGen';
import {
	isVoxelSolid,
	localCoordFromWorld,
	SECTOR_MAX_Y,
	SECTOR_MIN_Y,
	SECTOR_SX,
	SECTOR_SY,
	SECTOR_SZ,
	unpackTopo,
	VoxelBlockId,
	voxelIndex,
	worldToSector,
	type VoxelDeltaTuple
} from './VoxelTypes';
import type { WorkerSectorResponse } from './voxel.worker';

interface LoadedSector {
	key: string;
	cx: number;
	cz: number;
	voxels: Uint32Array;
	opaqueMesh: THREE.Mesh | null;
	translucentMesh: THREE.Mesh | null;
	opaqueMat: THREE.ShaderMaterial | null;
	translucentMat: THREE.ShaderMaterial | null;
	compileProgress: number;
}

export interface VoxelRaycastHit {
	x: number;
	y: number;
	z: number;
	nx: number;
	ny: number;
	nz: number;
	val: number;
}

function sectorKey(cx: number, cz: number): string {
	return `${cx},${cz}`;
}

function deltaKey(wx: number, wy: number, wz: number): string {
	return `${wx},${wy},${wz}`;
}

function buildGeometryFromBuffers(buf: VoxelMeshBuffers): THREE.BufferGeometry | null {
	if (buf.indices.length === 0) return null;
	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.BufferAttribute(buf.positions, 3));
	geo.setAttribute('normal', new THREE.BufferAttribute(buf.normals, 3));
	geo.setAttribute('aColor', new THREE.BufferAttribute(buf.colors, 3));
	geo.setAttribute('aMeta', new THREE.BufferAttribute(buf.meta, 4));
	geo.setIndex(new THREE.BufferAttribute(buf.indices, 1));
	geo.computeBoundingSphere();
	return geo;
}

/**
 * Manages adaptive Bit-Packed Voxel Memory Sectors (`7x7` mobile, `11x11` desktop),
 * Web Worker Zero-Copy background compilation, O(1) physics collisions, DDA voxel raycast,
 * and incremental delta persistence.
 */
export class VoxelSectorManager {
	readonly group = new THREE.Group();
	private scene: THREE.Scene;
	private radius: number;
	private seed = 2027;
	private sectors = new Map<string, LoadedSector>();
	private deltas = new Map<string, VoxelDeltaTuple>();
	private inFlight = new Set<string>();
	private dirtyRemesh = new Set<string>();
	private worker: Worker | null = null;
	private workerFailed = false;
	private reqSeq = 0;
	private lastCenterKey = '';
	private clockSec = 0;
	private pendingUploads: Array<{ cx: number; cz: number; voxels: Uint32Array; mesh: SectorMeshOutput }> = [];

	constructor(scene: THREE.Scene, isTouch: boolean) {
		this.scene = scene;
		this.radius = isTouch ? 3 : 5;
		this.scene.add(this.group);
		this.initWorker();
	}

	private initWorker(): void {
		if (typeof Worker === 'undefined') {
			this.workerFailed = true;
			return;
		}
		try {
			this.worker = new Worker(new URL('./voxel.worker.ts', import.meta.url), { type: 'module' });
			this.worker.onmessage = (e: MessageEvent<WorkerSectorResponse>) => {
				const { cx, cz, voxels, mesh } = e.data;
				const key = sectorKey(cx, cz);
				this.inFlight.delete(key);
				this.pendingUploads.push({ cx, cz, voxels, mesh });
			};
			this.worker.onerror = () => {
				this.workerFailed = true;
				this.worker?.terminate();
				this.worker = null;
				this.inFlight.clear();
			};
		} catch {
			this.workerFailed = true;
			this.worker = null;
		}
	}

	configure(seed: number, initialDeltas?: readonly VoxelDeltaTuple[]): void {
		this.clear();
		this.seed = seed;
		this.deltas.clear();
		if (initialDeltas) {
			for (let i = 0; i < initialDeltas.length; i++) {
				const d = initialDeltas[i];
				this.deltas.set(deltaKey(d[0], d[1], d[2]), [d[0], d[1], d[2], d[3] >>> 0]);
			}
		}
		this.lastCenterKey = '';
	}

	getBiomeAt(wx: number, wz: number): VoxelBiomeId {
		return sampleBiome(wx, wz, this.seed).biome;
	}

	private getDeltasForSector(cx: number, cz: number): VoxelDeltaTuple[] {
		const out: VoxelDeltaTuple[] = [];
		const minX = cx * SECTOR_SX;
		const maxX = minX + SECTOR_SX;
		const minZ = cz * SECTOR_SZ;
		const maxZ = minZ + SECTOR_SZ;
		for (const d of this.deltas.values()) {
			if (d[0] >= minX && d[0] < maxX && d[2] >= minZ && d[2] < maxZ) {
				out.push(d);
			}
		}
		return out;
	}

	update(dt: number, playerX: number, playerZ: number): void {
		this.clockSec += dt;

		const { cx, cz } = worldToSector(playerX, playerZ);
		const cKey = sectorKey(cx, cz);

		if (cKey !== this.lastCenterKey) {
			this.lastCenterKey = cKey;
			const keep = new Set<string>();
			const needed: Array<{ x: number; z: number; dist: number }> = [];

			for (let dx = -this.radius; dx <= this.radius; dx++) {
				for (let dz = -this.radius; dz <= this.radius; dz++) {
					const sx = cx + dx;
					const sz = cz + dz;
					const k = sectorKey(sx, sz);
					keep.add(k);
					if (!this.sectors.has(k) && !this.inFlight.has(k)) {
						needed.push({ x: sx, z: sz, dist: dx * dx + dz * dz });
					}
				}
			}

			// Evict off-range sectors immediately
			for (const [k, s] of this.sectors.entries()) {
				if (!keep.has(k)) {
					this.disposeSector(s);
					this.sectors.delete(k);
				}
			}

			// Prioritize nearest sectors first
			needed.sort((a, b) => a.dist - b.dist);
			for (let i = 0; i < needed.length; i++) {
				const item = needed[i];
				const k = sectorKey(item.x, item.z);
				if (this.worker && !this.workerFailed) {
					this.inFlight.add(k);
					this.reqSeq += 1;
					this.worker.postMessage({
						reqId: this.reqSeq,
						cx: item.x,
						cz: item.z,
						seed: this.seed,
						deltas: this.getDeltasForSector(item.x, item.z)
					});
				} else {
					const voxels = generateVoxelSector(item.x, item.z, this.seed, this.getDeltasForSector(item.x, item.z));
					const mesh = buildSectorGreedyMesh(voxels, item.x, item.z);
					this.pendingUploads.push({ cx: item.x, cz: item.z, voxels, mesh });
				}
			}
		}

		// Upload up to 2 finished sector meshes per frame to keep mobile FPS locked
		let uploaded = 0;
		while (this.pendingUploads.length > 0 && uploaded < 2) {
			const job = this.pendingUploads.shift()!;
			const k = sectorKey(job.cx, job.cz);
			if (Math.abs(job.cx - cx) > this.radius + 1 || Math.abs(job.cz - cz) > this.radius + 1) continue;
			this.mountSectorMesh(job.cx, job.cz, job.voxels, job.mesh, true);
			uploaded += 1;
			this.dirtyRemesh.delete(k);
		}

		// Flush immediate dirty edits (single sector remesh after Decompile/Compile)
		if (this.dirtyRemesh.size > 0) {
			for (const dk of this.dirtyRemesh) {
				const sec = this.sectors.get(dk);
				if (sec) {
					const mesh = buildSectorGreedyMesh(sec.voxels, sec.cx, sec.cz, {
						nx: this.sectors.get(sectorKey(sec.cx - 1, sec.cz))?.voxels,
						px: this.sectors.get(sectorKey(sec.cx + 1, sec.cz))?.voxels,
						nz: this.sectors.get(sectorKey(sec.cx, sec.cz - 1))?.voxels,
						pz: this.sectors.get(sectorKey(sec.cx, sec.cz + 1))?.voxels
					});
					this.mountSectorMesh(sec.cx, sec.cz, sec.voxels, mesh, false);
				}
			}
			this.dirtyRemesh.clear();
		}

		// Animate shader Clock Pulse + Compile Scanline progress
		for (const s of this.sectors.values()) {
			if (s.compileProgress < 1) {
				s.compileProgress = Math.min(1, s.compileProgress + dt * 1.75);
			}
			if (s.opaqueMat) {
				s.opaqueMat.uniforms.uTime.value = this.clockSec;
				s.opaqueMat.uniforms.uCompileProgress.value = s.compileProgress;
			}
			if (s.translucentMat) {
				s.translucentMat.uniforms.uTime.value = this.clockSec;
				s.translucentMat.uniforms.uCompileProgress.value = s.compileProgress;
			}
		}
	}

	private mountSectorMesh(
		cx: number,
		cz: number,
		voxels: Uint32Array,
		meshOut: SectorMeshOutput,
		animateScanline: boolean
	): void {
		const key = sectorKey(cx, cz);
		const existing = this.sectors.get(key);
		const prevProgress = existing && !animateScanline ? existing.compileProgress : 0.02;
		if (existing) {
			this.disposeSector(existing);
		}

		let opaqueMesh: THREE.Mesh | null = null;
		let opaqueMat: THREE.ShaderMaterial | null = null;
		const opGeo = buildGeometryFromBuffers(meshOut.opaque);
		if (opGeo) {
			opaqueMat = createVoxelShaderMaterial(false);
			opaqueMat.uniforms.uCompileProgress.value = prevProgress;
			opaqueMesh = new THREE.Mesh(opGeo, opaqueMat);
			opaqueMesh.frustumCulled = false;
			this.group.add(opaqueMesh);
		}

		let translucentMesh: THREE.Mesh | null = null;
		let translucentMat: THREE.ShaderMaterial | null = null;
		const trGeo = buildGeometryFromBuffers(meshOut.translucent);
		if (trGeo) {
			translucentMat = createVoxelShaderMaterial(true);
			translucentMat.uniforms.uCompileProgress.value = prevProgress;
			translucentMesh = new THREE.Mesh(trGeo, translucentMat);
			translucentMesh.renderOrder = 2;
			translucentMesh.frustumCulled = false;
			this.group.add(translucentMesh);
		}

		this.sectors.set(key, {
			key,
			cx,
			cz,
			voxels,
			opaqueMesh,
			translucentMesh,
			opaqueMat,
			translucentMat,
			compileProgress: prevProgress
		});
	}

	getVoxelWorld(wx: number, wy: number, wz: number): number {
		const ix = Math.floor(wx);
		const iy = Math.floor(wy);
		const iz = Math.floor(wz);
		if (iy < SECTOR_MIN_Y || iy > SECTOR_MAX_Y) return 0;
		const { cx, cz, lx, ly, lz } = localCoordFromWorld(ix, iy, iz);
		const sec = this.sectors.get(sectorKey(cx, cz));
		if (!sec) return 0;
		return sec.voxels[voxelIndex(lx, ly, lz)];
	}

	isSolidWorld(wx: number, wy: number, wz: number): boolean {
		return isVoxelSolid(this.getVoxelWorld(wx, wy, wz));
	}

	/**
	 * O(1) column scan returning highest walkable voxel surface <= feetY + 1.05 (auto-step friendly).
	 */
	getSupportY(x: number, z: number, feetY: number, radius = 0.28): number {
		let bestY = SECTOR_MIN_Y;
		const maxCheckY = Math.min(SECTOR_MAX_Y, Math.floor(feetY + 1.05));
		const minCheckY = Math.max(SECTOR_MIN_Y, Math.floor(feetY - 6));

		const offsets = [
			[0, 0],
			[radius, 0],
			[-radius, 0],
			[0, radius],
			[0, -radius]
		];

		for (let o = 0; o < offsets.length; o++) {
			const sx = Math.floor(x + offsets[o][0]);
			const sz = Math.floor(z + offsets[o][1]);
			const lc = localCoordFromWorld(sx, 0, sz);
			const sec = this.sectors.get(sectorKey(lc.cx, lc.cz));
			if (!sec) continue;
			for (let wy = maxCheckY; wy >= minCheckY; wy--) {
				const ly = wy - SECTOR_MIN_Y;
				if (ly < 0 || ly >= SECTOR_SY) continue;
				const v = sec.voxels[voxelIndex(lc.lx, ly, lc.lz)];
				if (isVoxelSolid(v)) {
					const topY = wy + 1;
					if (feetY >= topY - 1.06 && topY > bestY) {
						bestY = topY;
					}
					break;
				}
			}
		}
		return bestY;
	}

	setVoxelWorld(wx: number, wy: number, wz: number, packedVal: number): { changed: boolean; oldVal: number } {
		const ix = Math.floor(wx);
		const iy = Math.floor(wy);
		const iz = Math.floor(wz);
		if (iy < SECTOR_MIN_Y + 1 || iy > SECTOR_MAX_Y) {
			return { changed: false, oldVal: 0 };
		}
		const { cx, cz, lx, ly, lz } = localCoordFromWorld(ix, iy, iz);
		const k = sectorKey(cx, cz);
		const sec = this.sectors.get(k);
		if (!sec) return { changed: false, oldVal: 0 };

		const idx = voxelIndex(lx, ly, lz);
		const oldVal = sec.voxels[idx];
		const nextVal = packedVal >>> 0;
		if (oldVal === nextVal) return { changed: false, oldVal };

		sec.voxels[idx] = nextVal;
		this.deltas.set(deltaKey(ix, iy, iz), [ix, iy, iz, nextVal]);

		// Recompute PCB topology bits in immediate local neighborhood
		const patchTopo = (tx: number, ty: number, tz: number) => {
			if (tx < 0 || tx >= SECTOR_SX || tz < 0 || tz >= SECTOR_SZ || ty < 0 || ty >= SECTOR_SY) return;
			const ti = voxelIndex(tx, ty, tz);
			const tv = sec.voxels[ti];
			if ((tv & 0xff) !== VoxelBlockId.PCB_TRACE) return;
			let m = 0;
			if (tz > 0 && (sec.voxels[voxelIndex(tx, ty, tz - 1)] & 0xff) === VoxelBlockId.PCB_TRACE) m |= 1;
			if (tx < SECTOR_SX - 1 && (sec.voxels[voxelIndex(tx + 1, ty, tz)] & 0xff) === VoxelBlockId.PCB_TRACE) m |= 2;
			if (tz < SECTOR_SZ - 1 && (sec.voxels[voxelIndex(tx, ty, tz + 1)] & 0xff) === VoxelBlockId.PCB_TRACE) m |= 4;
			if (tx > 0 && (sec.voxels[voxelIndex(tx - 1, ty, tz)] & 0xff) === VoxelBlockId.PCB_TRACE) m |= 8;
			if (m !== unpackTopo(tv)) {
				sec.voxels[ti] = ((tv & ~(0x0f << 16)) | ((m & 0x0f) << 16)) >>> 0;
			}
		};
		patchTopo(lx, ly, lz);
		patchTopo(lx + 1, ly, lz);
		patchTopo(lx - 1, ly, lz);
		patchTopo(lx, ly, lz + 1);
		patchTopo(lx, ly, lz - 1);

		this.dirtyRemesh.add(k);
		if (lx === 0) this.dirtyRemesh.add(sectorKey(cx - 1, cz));
		if (lx === SECTOR_SX - 1) this.dirtyRemesh.add(sectorKey(cx + 1, cz));
		if (lz === 0) this.dirtyRemesh.add(sectorKey(cx, cz - 1));
		if (lz === SECTOR_SZ - 1) this.dirtyRemesh.add(sectorKey(cx, cz + 1));

		return { changed: true, oldVal };
	}

	/**
	 * Exact 3D DDA traversal returning targeted solid voxel coordinate + face normal.
	 */
	raycastVoxel(origin: THREE.Vector3, dir: THREE.Vector3, maxDist = 8.5): VoxelRaycastHit | null {
		let x = Math.floor(origin.x);
		let y = Math.floor(origin.y);
		let z = Math.floor(origin.z);

		const dx = dir.x;
		const dy = dir.y;
		const dz = dir.z;

		const stepX = dx >= 0 ? 1 : -1;
		const stepY = dy >= 0 ? 1 : -1;
		const stepZ = dz >= 0 ? 1 : -1;

		const tDeltaX = Math.abs(dx) > 1e-6 ? Math.abs(1 / dx) : 1e6;
		const tDeltaY = Math.abs(dy) > 1e-6 ? Math.abs(1 / dy) : 1e6;
		const tDeltaZ = Math.abs(dz) > 1e-6 ? Math.abs(1 / dz) : 1e6;

		let tMaxX = dx >= 0 ? (x + 1 - origin.x) * tDeltaX : (origin.x - x) * tDeltaX;
		let tMaxY = dy >= 0 ? (y + 1 - origin.y) * tDeltaY : (origin.y - y) * tDeltaY;
		let tMaxZ = dz >= 0 ? (z + 1 - origin.z) * tDeltaZ : (origin.z - z) * tDeltaZ;

		let nx = 0;
		let ny = 0;
		let nz = 0;
		let dist = 0;

		for (let i = 0; i < 64 && dist <= maxDist; i++) {
			if (i > 0) {
				const v = this.getVoxelWorld(x, y, z);
				if (isVoxelSolid(v)) {
					return { x, y, z, nx, ny, nz, val: v };
				}
			}
			if (tMaxX < tMaxY && tMaxX < tMaxZ) {
				dist = tMaxX;
				tMaxX += tDeltaX;
				x += stepX;
				nx = -stepX;
				ny = 0;
				nz = 0;
			} else if (tMaxY < tMaxZ) {
				dist = tMaxY;
				tMaxY += tDeltaY;
				y += stepY;
				nx = 0;
				ny = -stepY;
				nz = 0;
			} else {
				dist = tMaxZ;
				tMaxZ += tDeltaZ;
				z += stepZ;
				nx = 0;
				ny = 0;
				nz = -stepZ;
			}
		}
		return null;
	}

	exportDeltas(): VoxelDeltaTuple[] {
		return Array.from(this.deltas.values()).slice(0, 8000);
	}

	private disposeSector(s: LoadedSector): void {
		if (s.opaqueMesh) {
			this.group.remove(s.opaqueMesh);
			s.opaqueMesh.geometry.dispose();
		}
		if (s.translucentMesh) {
			this.group.remove(s.translucentMesh);
			s.translucentMesh.geometry.dispose();
		}
		s.opaqueMat?.dispose();
		s.translucentMat?.dispose();
	}

	clear(): void {
		for (const s of this.sectors.values()) {
			this.disposeSector(s);
		}
		this.sectors.clear();
		this.inFlight.clear();
		this.dirtyRemesh.clear();
		this.pendingUploads = [];
		this.lastCenterKey = '';
	}

	dispose(): void {
		this.clear();
		if (this.worker) {
			this.worker.terminate();
			this.worker = null;
		}
		this.scene.remove(this.group);
	}
}
