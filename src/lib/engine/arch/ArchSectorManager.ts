import * as THREE from 'three';
import type { BoxObstacle } from '../SlopeMath';
import { buildModuleObstacles, getModulePickBounds } from './ArchModuleCatalog';
import { ArchModuleRenderer } from './ArchModuleRenderer';
import { createArchTerrainMaterial } from './ArchTerrainMaterial';
import {
	ARCH_GRID_STEP,
	ARCH_SECTOR_SIZE,
	generateSectorArchModules,
	sampleArchBiome,
	sampleArchTerrain,
	worldToArchSector,
	type ArchBiomeId,
	type ArchModuleDef
} from './ArchTerrainMath';

interface LoadedArchSector {
	key: string;
	cx: number;
	cz: number;
	mesh: THREE.Mesh;
	geo: THREE.BufferGeometry;
	mat: THREE.ShaderMaterial;
	compileProgress: number;
	procModules: ArchModuleDef[];
}

function keyOf(cx: number, cz: number): string {
	return `${cx},${cz}`;
}

export class ArchSectorManager {
	private scene: THREE.Scene;
	private terrainGroup = new THREE.Group();
	private moduleRenderer: ArchModuleRenderer;
	private loaded = new Map<string, LoadedArchSector>();
	private userModules = new Map<string, ArchModuleDef>();
	private removedIds = new Set<string>();
	private activeModules: ArchModuleDef[] = [];
	private cachedObstacles: BoxObstacle[] = [];
	private seed = 2027;
	private radius = 4;
	private lastCenterKey = '';
	private dirtyModules = true;
	private elapsedSec = 0;

	constructor(scene: THREE.Scene) {
		this.scene = scene;
		this.terrainGroup.name = 'ArchTerrainGroup';
		this.scene.add(this.terrainGroup);
		this.moduleRenderer = new ArchModuleRenderer(this.scene);
	}

	configure(
		seed: number,
		userModules?: readonly ArchModuleDef[],
		removedIds?: readonly string[],
		isTouch = false
	): void {
		this.clear();
		this.seed = seed || 2027;
		this.radius = isTouch ? 3 : 4;
		if (userModules) {
			for (let i = 0; i < userModules.length; i++) {
				const m = userModules[i];
				this.userModules.set(m.id, { ...m });
			}
		}
		if (removedIds) {
			for (let i = 0; i < removedIds.length; i++) {
				this.removedIds.add(removedIds[i]);
			}
		}
		// Immediately materialize origin plaza & inner ring
		for (let dz = -1; dz <= 1; dz++) {
			for (let dx = -1; dx <= 1; dx++) {
				this.ensureSector(dx, dz, dx === 0 && dz === 0);
			}
		}
		this.rebuildModulesAndObstacles();
	}

	private buildSectorGeometry(cx: number, cz: number): THREE.BufferGeometry {
		const nPerSide = ARCH_SECTOR_SIZE / ARCH_GRID_STEP + 1; // 17 vertices per side
		const vertCount = nPerSide * nPerSide;
		const positions = new Float32Array(vertCount * 3);
		const normals = new Float32Array(vertCount * 3);
		const colors = new Float32Array(vertCount * 3);
		const meta = new Float32Array(vertCount * 4);
		const originX = cx * ARCH_SECTOR_SIZE - ARCH_SECTOR_SIZE * 0.5;
		const originZ = cz * ARCH_SECTOR_SIZE - ARCH_SECTOR_SIZE * 0.5;

		let vi = 0;
		for (let iz = 0; iz < nPerSide; iz++) {
			const wz = originZ + iz * ARCH_GRID_STEP;
			for (let ix = 0; ix < nPerSide; ix++) {
				const wx = originX + ix * ARCH_GRID_STEP;
				const s = sampleArchTerrain(wx, wz, this.seed);

				// Seamless central-difference normal matching neighboring sectors identically
				const hL = sampleArchTerrain(wx - ARCH_GRID_STEP, wz, this.seed).y;
				const hR = sampleArchTerrain(wx + ARCH_GRID_STEP, wz, this.seed).y;
				const hD = sampleArchTerrain(wx, wz - ARCH_GRID_STEP, this.seed).y;
				const hU = sampleArchTerrain(wx, wz + ARCH_GRID_STEP, this.seed).y;
				const nx = hL - hR;
				const ny = 2 * ARCH_GRID_STEP;
				const nz = hD - hU;
				const invLen = 1 / Math.hypot(nx, ny, nz);

				positions[vi * 3] = wx;
				positions[vi * 3 + 1] = s.y;
				positions[vi * 3 + 2] = wz;

				normals[vi * 3] = nx * invLen;
				normals[vi * 3 + 1] = ny * invLen;
				normals[vi * 3 + 2] = nz * invLen;

				if (s.biome === 'core-monoliths') {
					colors[vi * 3] = 1.0;
					colors[vi * 3 + 1] = 0.68;
					colors[vi * 3 + 2] = 0.1;
				} else if (s.biome === 'quarantine') {
					colors[vi * 3] = 1.0;
					colors[vi * 3 + 1] = 0.18;
					colors[vi * 3 + 2] = 0.4;
				} else if (s.biome === 'heap-waste') {
					colors[vi * 3] = 0.0;
					colors[vi * 3 + 1] = 1.0;
					colors[vi * 3 + 2] = 0.65;
				} else {
					colors[vi * 3] = 0.0;
					colors[vi * 3 + 1] = 0.92;
					colors[vi * 3 + 2] = 1.0;
				}

				meta[vi * 4] = s.roadWeight;
				meta[vi * 4 + 1] = s.glassWeight;
				meta[vi * 4 + 2] = s.trenchWeight;
				meta[vi * 4 + 3] = s.subnet;
				vi++;
			}
		}

		const quadCount = (nPerSide - 1) * (nPerSide - 1);
		const indices = new Uint16Array(quadCount * 6);
		let ii = 0;
		for (let iz = 0; iz < nPerSide - 1; iz++) {
			for (let ix = 0; ix < nPerSide - 1; ix++) {
				const a = iz * nPerSide + ix;
				const b = a + 1;
				const c = (iz + 1) * nPerSide + ix;
				const d = c + 1;
				indices[ii++] = a;
				indices[ii++] = c;
				indices[ii++] = b;
				indices[ii++] = b;
				indices[ii++] = c;
				indices[ii++] = d;
			}
		}

		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
		geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
		geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
		geo.setAttribute('aMeta', new THREE.BufferAttribute(meta, 4));
		geo.setIndex(new THREE.BufferAttribute(indices, 1));
		geo.computeBoundingSphere();
		return geo;
	}

	private ensureSector(cx: number, cz: number, instant = false): boolean {
		const k = keyOf(cx, cz);
		if (this.loaded.has(k)) return false;

		const geo = this.buildSectorGeometry(cx, cz);
		const mat = createArchTerrainMaterial();
		mat.uniforms.uCompileProgress.value = instant ? 1 : 0.08;
		const mesh = new THREE.Mesh(geo, mat);
		mesh.frustumCulled = true;
		this.terrainGroup.add(mesh);

		const procModules = generateSectorArchModules(cx, cz, this.seed);
		this.loaded.set(k, {
			key: k,
			cx,
			cz,
			mesh,
			geo,
			mat,
			compileProgress: instant ? 1 : 0.08,
			procModules
		});
		this.dirtyModules = true;
		return true;
	}

	private rebuildModulesAndObstacles(): void {
		this.dirtyModules = false;
		const merged: ArchModuleDef[] = [];
		for (const sec of this.loaded.values()) {
			for (let i = 0; i < sec.procModules.length; i++) {
				const pm = sec.procModules[i];
				if (!this.removedIds.has(pm.id)) {
					merged.push(pm);
				}
			}
		}
		for (const um of this.userModules.values()) {
			merged.push(um);
		}
		this.activeModules = merged;
		this.moduleRenderer.sync(merged);

		const obs: BoxObstacle[] = [];
		for (let i = 0; i < merged.length; i++) {
			const boxes = buildModuleObstacles(merged[i]);
			for (let j = 0; j < boxes.length; j++) {
				obs.push(boxes[j]);
			}
		}
		this.cachedObstacles = obs;
	}

	update(dt: number, playerX: number, playerZ: number): { obstaclesChanged: boolean } {
		this.elapsedSec += dt;
		this.moduleRenderer.update(dt, this.elapsedSec);

		const { cx, cz } = worldToArchSector(playerX, playerZ);
		const centerKey = keyOf(cx, cz);
		if (centerKey !== this.lastCenterKey) {
			this.lastCenterKey = centerKey;
			for (const [k, sec] of this.loaded.entries()) {
				if (Math.abs(sec.cx - cx) > this.radius + 1 || Math.abs(sec.cz - cz) > this.radius + 1) {
					this.terrainGroup.remove(sec.mesh);
					sec.geo.dispose();
					sec.mat.dispose();
					this.loaded.delete(k);
					this.dirtyModules = true;
				}
			}
		}

		// Stream up to 2 missing sectors per frame sorted closest-first
		let builtThisFrame = 0;
		const missing: Array<{ cx: number; cz: number; d: number }> = [];
		for (let dz = -this.radius; dz <= this.radius; dz++) {
			for (let dx = -this.radius; dx <= this.radius; dx++) {
				const tx = cx + dx;
				const tz = cz + dz;
				if (!this.loaded.has(keyOf(tx, tz))) {
					missing.push({ cx: tx, cz: tz, d: dx * dx + dz * dz });
				}
			}
		}
		if (missing.length > 0) {
			missing.sort((a, b) => a.d - b.d);
			for (let i = 0; i < missing.length && builtThisFrame < 2; i++) {
				if (this.ensureSector(missing[i].cx, missing[i].cz, false)) {
					builtThisFrame++;
				}
			}
		}

		for (const sec of this.loaded.values()) {
			sec.mat.uniforms.uTime.value = this.elapsedSec;
			if (sec.compileProgress < 1) {
				sec.compileProgress = Math.min(1, sec.compileProgress + dt * 1.65);
				sec.mat.uniforms.uCompileProgress.value = sec.compileProgress;
			}
		}

		let obstaclesChanged = false;
		if (this.dirtyModules) {
			this.rebuildModulesAndObstacles();
			obstaclesChanged = true;
		}
		return { obstaclesChanged };
	}

	getGroundHeight(wx: number, wz: number): number {
		return sampleArchTerrain(wx, wz, this.seed).y;
	}

	getBiomeAt(wx: number, wz: number): ArchBiomeId {
		return sampleArchBiome(wx, wz, this.seed).biome;
	}

	getObstacles(): BoxObstacle[] {
		return this.cachedObstacles;
	}

	queryEcosystemAt(
		wx: number,
		wy: number,
		wz: number
	): { inFirewall: boolean; nearEnergyPillar: boolean; inDataArch: boolean } {
		let inFirewall = false;
		let nearEnergyPillar = false;
		let inDataArch = false;

		for (let i = 0; i < this.activeModules.length; i++) {
			const m = this.activeModules[i];
			const dx = wx - m.x;
			const dz = wz - m.z;
			const d2 = dx * dx + dz * dz;
			if (
				(m.kind === 'firewall-dome' && d2 < 14 && wy >= m.y - 0.5 && wy <= m.y + 5.2) ||
				(m.kind === 'glass-safehouse' && d2 < 28 && wy >= m.y - 0.5 && wy <= m.y + 5.0) ||
				(m.kind === 'skyscraper-spire' && d2 < 24 && wy >= m.y - 0.5 && wy <= m.y + 5.6)
			) {
				inFirewall = true;
			} else if (m.kind === 'energy-pillar' && d2 < 24 && Math.abs(wy - m.y) < 10) {
				nearEnergyPillar = true;
			} else if (m.kind === 'data-arch' && d2 < 7.5 && Math.abs(wy - m.y) < 5.5) {
				inDataArch = true;
			}
		}
		return { inFirewall, nearEnergyPillar, inDataArch };
	}

	findNearestInterestPoint(wx: number, wz: number): { x: number; y: number; z: number; kind: string } | null {
		let best: { x: number; y: number; z: number; kind: string } | null = null;
		let bestDistSq = Infinity;
		const priority = new Set([
			'corrupt-prism',
			'glass-safehouse',
			'vault-tunnel',
			'skyscraper-spire',
			'relay-tower',
			'firewall-dome'
		]);
		for (let i = 0; i < this.activeModules.length; i++) {
			const m = this.activeModules[i];
			if (!priority.has(m.kind)) continue;
			const dx = m.x - wx;
			const dz = m.z - wz;
			const d2 = dx * dx + dz * dz;
			if (d2 > 36 && d2 < bestDistSq) {
				bestDistSq = d2;
				best = { x: m.x, y: m.y, z: m.z, kind: m.kind };
			}
		}
		return best;
	}

	raycastCompileSpot(
		origin: THREE.Vector3,
		dir: THREE.Vector3,
		maxDist = 26
	): { x: number; y: number; z: number } | null {
		const step = 0.4;
		let px = origin.x;
		let py = origin.y;
		let pz = origin.z;
		for (let d = 2.0; d <= maxDist; d += step) {
			const tx = origin.x + dir.x * d;
			const ty = origin.y + dir.y * d;
			const tz = origin.z + dir.z * d;
			const gy = this.getGroundHeight(tx, tz);
			if (ty <= gy + 0.08) {
				const sx = Math.round(tx);
				const sz = Math.round(tz);
				return { x: sx, y: this.getGroundHeight(sx, sz), z: sz };
			}
			// Check upper decks/towers for stacked compilation
			for (let i = 0; i < this.cachedObstacles.length; i++) {
				const o = this.cachedObstacles[i];
				if (tx >= o.minX && tx <= o.maxX && tz >= o.minZ && tz <= o.maxZ && ty <= o.topY + 0.15 && py >= o.topY - 0.5) {
					return { x: Math.round(tx), y: o.topY, z: Math.round(tz) };
				}
			}
			px = tx;
			py = ty;
			pz = tz;
		}
		// Fallback placement directly ahead on terrain
		const fx = Math.round(origin.x + dir.x * 9);
		const fz = Math.round(origin.z + dir.z * 9);
		return { x: fx, y: this.getGroundHeight(fx, fz), z: fz };
	}

	raycastModule(origin: THREE.Vector3, dir: THREE.Vector3, maxDist = 26): ArchModuleDef | null {
		let best: ArchModuleDef | null = null;
		let bestT = maxDist;
		const invX = Math.abs(dir.x) > 1e-6 ? 1 / dir.x : 1e9;
		const invY = Math.abs(dir.y) > 1e-6 ? 1 / dir.y : 1e9;
		const invZ = Math.abs(dir.z) > 1e-6 ? 1 / dir.z : 1e9;

		for (let i = 0; i < this.activeModules.length; i++) {
			const mod = this.activeModules[i];
			const b = getModulePickBounds(mod);
			const t1 = (b.minX - origin.x) * invX;
			const t2 = (b.maxX - origin.x) * invX;
			const t3 = (b.minY - origin.y) * invY;
			const t4 = (b.maxY - origin.y) * invY;
			const t5 = (b.minZ - origin.z) * invZ;
			const t6 = (b.maxZ - origin.z) * invZ;
			const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4), Math.min(t5, t6));
			const tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4), Math.max(t5, t6));
			if (tmax >= 0 && tmin <= tmax && tmin < bestT && tmin > 0.4) {
				bestT = tmin;
				best = mod;
			}
		}
		return best;
	}

	addUserModule(mod: ArchModuleDef): void {
		this.userModules.set(mod.id, { ...mod, procedural: false });
		this.rebuildModulesAndObstacles();
	}

	removeModuleById(id: string): { removed?: ArchModuleDef; wasProcedural: boolean } {
		const userMod = this.userModules.get(id);
		if (userMod) {
			this.userModules.delete(id);
			this.rebuildModulesAndObstacles();
			return { removed: userMod, wasProcedural: false };
		}
		const proc = this.activeModules.find((m) => m.id === id);
		if (proc) {
			this.removedIds.add(id);
			this.rebuildModulesAndObstacles();
			return { removed: proc, wasProcedural: true };
		}
		return { wasProcedural: false };
	}

	exportUserModules(): ArchModuleDef[] {
		return Array.from(this.userModules.values());
	}

	exportRemovedIds(): string[] {
		return Array.from(this.removedIds.values()).slice(-1500);
	}

	clear(): void {
		for (const sec of this.loaded.values()) {
			this.terrainGroup.remove(sec.mesh);
			sec.geo.dispose();
			sec.mat.dispose();
		}
		this.loaded.clear();
		this.userModules.clear();
		this.removedIds.clear();
		this.activeModules = [];
		this.cachedObstacles = [];
		this.lastCenterKey = '';
		this.moduleRenderer.sync([]);
	}

	dispose(): void {
		this.clear();
		this.moduleRenderer.dispose();
		this.terrainGroup.parent?.remove(this.terrainGroup);
	}
}
