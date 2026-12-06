import * as THREE from 'three';
import type { ArenaBox } from '$lib/arcade/DiscPhysics';
import type { BoxObstacle } from './SlopeMath';
import { ChunkFrustumCuller, SpatialGrid, type CullableChunk } from './SpatialGrid';
import { ECOSYSTEM_KINDS, type MapObjectDef, type MapObjectKind, type WorldMapSchema } from './WorldMapSchema';

export type SpatialObstacle = BoxObstacle & { kind: MapObjectKind };

export interface JumpPadSpot {
	x: number;
	y: number;
	z: number;
	radius: number;
}

const KIND_COLOR: Record<MapObjectKind, string> = {
	cube: '#00f0ff',
	pillar: '#ff9e00',
	wall: '#00d8ff',
	platform: '#b44cff',
	ramp: '#00ff9d',
	slope: '#ffe600',
	'jump-pad': '#ff3366',
	'gc-tree': '#00f0ff',
	'firewall-bldg': '#00d8ff',
	'data-bus': '#00ff9d',
	'ping-beacon': '#ffe600',
	'pcb-trace': '#00f0ff',
	'null-unit': '#b44cff',
	'cache-bench': '#00ff9d'
};

function createUnitWedgeGeo(): THREE.BufferGeometry {
	const geo = new THREE.BufferGeometry();
	// Unit wedge inside [-0.5..0.5, -0.5..0.5, -0.5..0.5], rising toward -Z (forward)
	const positions = new Float32Array([
		// Sloped deck
		-0.5, -0.5, 0.5,   0.5, -0.5, 0.5,   0.5, 0.5, -0.5,
		-0.5, -0.5, 0.5,   0.5, 0.5, -0.5,  -0.5, 0.5, -0.5,
		// Back vertical wall (-Z)
		-0.5, -0.5, -0.5, -0.5, 0.5, -0.5,   0.5, 0.5, -0.5,
		-0.5, -0.5, -0.5,  0.5, 0.5, -0.5,   0.5, -0.5, -0.5,
		// Bottom face
		-0.5, -0.5, -0.5,  0.5, -0.5, -0.5,  0.5, -0.5, 0.5,
		-0.5, -0.5, -0.5,  0.5, -0.5, 0.5,  -0.5, -0.5, 0.5,
		// Left triangle
		-0.5, -0.5, 0.5,  -0.5, 0.5, -0.5,  -0.5, -0.5, -0.5,
		// Right triangle
		 0.5, -0.5, 0.5,   0.5, -0.5, -0.5,  0.5, 0.5, -0.5
	]);
	geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
	geo.computeVertexNormals();
	return geo;
}

/**
 * Compiles any WorldMapSchema (up to 2,000 objects, including stairs 'ramp' and launch 'slope')
 * into 16x16m spatial chunks with InstancedMesh + merged neon edges + SpatialGrid collisions.
 */
export class ChunkedMapRenderer {
	readonly group = new THREE.Group();
	readonly grid = new SpatialGrid<SpatialObstacle>(16);

	private chunks: CullableChunk[] = [];
	private culler = new ChunkFrustumCuller();
	private allObstacles: BoxObstacle[] = [];
	private allArenaBoxes: ArenaBox[] = [];
	private jumpPads: JumpPadSpot[] = [];
	private disposables: Array<{ dispose: () => void }> = [];

	private unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
	private unitBoxEdgesGeo = new THREE.EdgesGeometry(this.unitBoxGeo);
	private unitWedgeGeo = createUnitWedgeGeo();
	private unitWedgeEdgesGeo = new THREE.EdgesGeometry(this.unitWedgeGeo);
	private darkMat = new THREE.MeshStandardMaterial({
		color: 0x050d16,
		roughness: 0.42,
		metalness: 0.65,
		side: THREE.DoubleSide
	});

	constructor(map?: WorldMapSchema) {
		if (map) this.build(map);
	}

	build(
		map: WorldMapSchema,
		options?: { excludeIndices?: Set<number>; skipDynamicBehaviors?: boolean }
	): void {
		this.clear();

		interface ExpandedPrimitive {
			kind: MapObjectKind;
			shape: 'box' | 'wedge';
			x: number;
			y: number;
			z: number;
			sx: number;
			sy: number;
			sz: number;
			ry: number;
			color: string;
		}

		const expanded: ExpandedPrimitive[] = [];

		for (let i = 0; i < map.objects.length; i++) {
			if (options?.excludeIndices?.has(i)) continue;
			const o = map.objects[i];
			if (options?.skipDynamicBehaviors && o.behavior && o.behavior !== 'static') continue;
			const ry = o.ry || 0;
			const color = o.c || KIND_COLOR[o.t];
			const sinY = Math.sin(ry);
			const cosY = Math.cos(ry);
			const hx = o.sx * 0.5;
			const hz = o.sz * 0.5;
			const aabbHalfX = Math.abs(cosY) * hx + Math.abs(sinY) * hz;
			const aabbHalfZ = Math.abs(sinY) * hx + Math.abs(cosY) * hz;

			if (o.t === 'slope') {
				// Smooth inclined motor/player launch ramp rising toward local -Z
				expanded.push({
					kind: 'slope',
					shape: 'wedge',
					x: o.x,
					y: o.y,
					z: o.z,
					sx: o.sx,
					sy: o.sy,
					sz: o.sz,
					ry,
					color
				});
				const obs: SpatialObstacle = {
					minX: o.x - aabbHalfX,
					maxX: o.x + aabbHalfX,
					minZ: o.z - aabbHalfZ,
					maxZ: o.z + aabbHalfZ,
					topY: o.y + o.sy,
					baseY: o.y,
					slopeDirX: -sinY,
					slopeDirZ: -cosY,
					kind: 'slope'
				};
				this.grid.insertBox(obs, obs.minX, obs.maxX, obs.minZ, obs.maxZ);
				this.allObstacles.push(obs);
				this.allArenaBoxes.push({
					minX: obs.minX,
					maxX: obs.maxX,
					minY: o.y,
					maxY: o.y + o.sy * 0.65,
					minZ: obs.minZ,
					maxZ: obs.maxZ
				});
			} else if (o.t === 'ramp') {
				// Human-scale multi-step visual stairs with unified smooth walkable slope physics
				const stepCount = Math.max(4, Math.min(12, Math.ceil(o.sy / 0.38)));
				const stepDepth = o.sz / stepCount;

				for (let s = 0; s < stepCount; s++) {
					const zLoc = o.sz * 0.5 - stepDepth * (s + 0.5);
					const h = o.sy * ((s + 1) / stepCount);
					const wx = o.x + zLoc * sinY;
					const wz = o.z + zLoc * cosY;
					expanded.push({
						kind: 'ramp',
						shape: 'box',
						x: wx,
						y: o.y,
						z: wz,
						sx: o.sx,
						sy: h,
						sz: stepDepth,
						ry,
						color
					});
				}
				const stairObs: SpatialObstacle = {
					minX: o.x - aabbHalfX,
					maxX: o.x + aabbHalfX,
					minZ: o.z - aabbHalfZ,
					maxZ: o.z + aabbHalfZ,
					baseY: o.y,
					topY: o.y + o.sy,
					slopeDirX: -sinY,
					slopeDirZ: -cosY,
					isStair: true,
					kind: 'ramp'
				};
				this.grid.insertBox(stairObs, stairObs.minX, stairObs.maxX, stairObs.minZ, stairObs.maxZ);
				this.allObstacles.push(stairObs);
				this.allArenaBoxes.push({
					minX: stairObs.minX,
					maxX: stairObs.maxX,
					minY: o.y,
					maxY: o.y + o.sy * 0.65,
					minZ: stairObs.minZ,
					maxZ: stairObs.maxZ
				});
			} else if (ECOSYSTEM_KINDS.has(o.t)) {
				// Ecosystem props render rich bespoke geometry in EcosystemPropSystem; register functional collisions only
				const addEcosystemBox = (lx: number, ly: number, lz: number, bsx: number, bsy: number, bsz: number) => {
					const wx = o.x + lx * cosY + lz * sinY;
					const wz = o.z - lx * sinY + lz * cosY;
					const bhx = (Math.abs(cosY) * bsx + Math.abs(sinY) * bsz) * 0.5;
					const bhz = (Math.abs(sinY) * bsx + Math.abs(cosY) * bsz) * 0.5;
					const boxObs: SpatialObstacle = {
						minX: wx - bhx,
						maxX: wx + bhx,
						minZ: wz - bhz,
						maxZ: wz + bhz,
						baseY: ly,
						topY: ly + bsy,
						kind: o.t
					};
					this.grid.insertBox(boxObs, boxObs.minX, boxObs.maxX, boxObs.minZ, boxObs.maxZ);
					this.allObstacles.push(boxObs);
					this.allArenaBoxes.push({
						minX: boxObs.minX,
						maxX: boxObs.maxX,
						minY: ly,
						maxY: ly + bsy,
						minZ: boxObs.minZ,
						maxZ: boxObs.maxZ
					});
				};
				if (o.t === 'firewall-bldg') {
					const wt = 0.65;
					const h = o.sy;
					addEcosystemBox(-hx + wt * 0.5, o.y, 0, wt, h, o.sz);
					addEcosystemBox(hx - wt * 0.5, o.y, 0, wt, h, o.sz);
					addEcosystemBox(0, o.y, -hz + wt * 0.5, o.sx, h, wt);
					addEcosystemBox(0, o.y + h - 0.55, 0, o.sx, 0.55, o.sz);
				} else if (o.t === 'gc-tree') {
					addEcosystemBox(0, o.y, 0, Math.max(0.8, o.sx * 0.28), o.sy * 0.7, Math.max(0.8, o.sz * 0.28));
				} else if (o.t === 'ping-beacon') {
					addEcosystemBox(0, o.y, 0, 0.65, o.sy, 0.65);
				} else if (o.t === 'null-unit') {
					addEcosystemBox(0, o.y, 0, o.sx * 0.65, o.sy, o.sz * 0.65);
				} else if (o.t === 'cache-bench') {
					addEcosystemBox(0, o.y, 0, o.sx, o.sy, o.sz);
				}
			} else {
				expanded.push({
					kind: o.t,
					shape: 'box',
					x: o.x,
					y: o.y,
					z: o.z,
					sx: o.sx,
					sy: o.sy,
					sz: o.sz,
					ry,
					color
				});
				const obs: SpatialObstacle = {
					minX: o.x - aabbHalfX,
					maxX: o.x + aabbHalfX,
					minZ: o.z - aabbHalfZ,
					maxZ: o.z + aabbHalfZ,
					baseY: o.y,
					topY: o.y + o.sy,
					kind: o.t
				};
				this.grid.insertBox(obs, obs.minX, obs.maxX, obs.minZ, obs.maxZ);
				this.allObstacles.push(obs);
				if (o.t === 'jump-pad') {
					this.jumpPads.push({
						x: o.x,
						y: o.y + o.sy,
						z: o.z,
						radius: Math.max(1.3, Math.max(o.sx, o.sz) * 0.55)
					});
				} else if (ECOSYSTEM_KINDS.has(o.t)) {
				// Ecosystem props render rich bespoke geometry in EcosystemPropSystem; register functional collisions only
				const addEcosystemBox = (lx: number, ly: number, lz: number, bsx: number, bsy: number, bsz: number) => {
					const wx = o.x + lx * cosY + lz * sinY;
					const wz = o.z - lx * sinY + lz * cosY;
					const bhx = (Math.abs(cosY) * bsx + Math.abs(sinY) * bsz) * 0.5;
					const bhz = (Math.abs(sinY) * bsx + Math.abs(cosY) * bsz) * 0.5;
					const boxObs: SpatialObstacle = {
						minX: wx - bhx,
						maxX: wx + bhx,
						minZ: wz - bhz,
						maxZ: wz + bhz,
						baseY: ly,
						topY: ly + bsy,
						kind: o.t
					};
					this.grid.insertBox(boxObs, boxObs.minX, boxObs.maxX, boxObs.minZ, boxObs.maxZ);
					this.allObstacles.push(boxObs);
					this.allArenaBoxes.push({
						minX: boxObs.minX,
						maxX: boxObs.maxX,
						minY: ly,
						maxY: ly + bsy,
						minZ: boxObs.minZ,
						maxZ: boxObs.maxZ
					});
				};
				if (o.t === 'firewall-bldg') {
					const wt = 0.65;
					const h = o.sy;
					addEcosystemBox(-hx + wt * 0.5, o.y, 0, wt, h, o.sz);
					addEcosystemBox(hx - wt * 0.5, o.y, 0, wt, h, o.sz);
					addEcosystemBox(0, o.y, -hz + wt * 0.5, o.sx, h, wt);
					addEcosystemBox(0, o.y + h - 0.55, 0, o.sx, 0.55, o.sz);
				} else if (o.t === 'gc-tree') {
					addEcosystemBox(0, o.y, 0, Math.max(0.8, o.sx * 0.28), o.sy * 0.7, Math.max(0.8, o.sz * 0.28));
				} else if (o.t === 'ping-beacon') {
					addEcosystemBox(0, o.y, 0, 0.65, o.sy, 0.65);
				} else if (o.t === 'null-unit') {
					addEcosystemBox(0, o.y, 0, o.sx * 0.65, o.sy, o.sz * 0.65);
				} else if (o.t === 'cache-bench') {
					addEcosystemBox(0, o.y, 0, o.sx, o.sy, o.sz);
				}
			} else {
					this.allArenaBoxes.push({
						minX: obs.minX,
						maxX: obs.maxX,
						minY: o.y,
						maxY: o.y + o.sy,
						minZ: obs.minZ,
						maxZ: obs.maxZ
					});
				}
			}
		}

		// Group into 16x16m spatial chunks
		const buckets = new Map<string, { boxes: ExpandedPrimitive[]; wedges: ExpandedPrimitive[] }>();
		for (let i = 0; i < expanded.length; i++) {
			const item = expanded[i];
			const key = `${Math.floor(item.x / 16)}:${Math.floor(item.z / 16)}`;
			let bucket = buckets.get(key);
			if (!bucket) {
				bucket = { boxes: [], wedges: [] };
				buckets.set(key, bucket);
			}
			if (item.shape === 'wedge') bucket.wedges.push(item);
			else bucket.boxes.push(item);
		}

		for (const bucket of buckets.values()) {
			const chunkGroup = new THREE.Group();
			const bbox = new THREE.Box3();
			if (bucket.boxes.length > 0) {
				this.emitInstancedBatch(chunkGroup, bbox, bucket.boxes, this.unitBoxGeo, this.unitBoxEdgesGeo);
			}
			if (bucket.wedges.length > 0) {
				this.emitInstancedBatch(chunkGroup, bbox, bucket.wedges, this.unitWedgeGeo, this.unitWedgeEdgesGeo);
			}
			this.group.add(chunkGroup);
			const sphere = new THREE.Sphere();
			bbox.getBoundingSphere(sphere);
			this.chunks.push({ object: chunkGroup, sphere });
		}
	}

	private emitInstancedBatch(
		chunkGroup: THREE.Group,
		bbox: THREE.Box3,
		list: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number; color: string }>,
		geo: THREE.BufferGeometry,
		edgesGeo: THREE.EdgesGeometry
	) {
		const count = list.length;
		const instanced = new THREE.InstancedMesh(geo, this.darkMat, count);
		const basePosAttr = edgesGeo.getAttribute('position');
		const vertsPerItem = basePosAttr.count;
		const edgePositions = new Float32Array(count * vertsPerItem * 3);
		const edgeColors = new Float32Array(count * vertsPerItem * 3);

		const dummy = new THREE.Object3D();
		const tmpColor = new THREE.Color();
		const tmpVec = new THREE.Vector3();
		const tmpQuat = new THREE.Quaternion();
		const yAxis = new THREE.Vector3(0, 1, 0);
		const ptMin = new THREE.Vector3();
		const ptMax = new THREE.Vector3();

		for (let i = 0; i < count; i++) {
			const o = list[i];
			const cy = o.y + o.sy * 0.5;
			tmpColor.set(o.color);

			dummy.position.set(o.x, cy, o.z);
			dummy.rotation.set(0, o.ry, 0);
			dummy.scale.set(o.sx, o.sy, o.sz);
			dummy.updateMatrix();
			instanced.setMatrixAt(i, dummy.matrix);
			instanced.setColorAt(i, tmpColor);

			tmpQuat.setFromAxisAngle(yAxis, o.ry);
			for (let v = 0; v < vertsPerItem; v++) {
				tmpVec.set(
					basePosAttr.getX(v) * o.sx * 1.004,
					basePosAttr.getY(v) * o.sy * 1.004,
					basePosAttr.getZ(v) * o.sz * 1.004
				);
				tmpVec.applyQuaternion(tmpQuat);
				tmpVec.x += o.x;
				tmpVec.y += cy;
				tmpVec.z += o.z;

				const outIdx = (i * vertsPerItem + v) * 3;
				edgePositions[outIdx] = tmpVec.x;
				edgePositions[outIdx + 1] = tmpVec.y;
				edgePositions[outIdx + 2] = tmpVec.z;
				edgeColors[outIdx] = tmpColor.r;
				edgeColors[outIdx + 1] = tmpColor.g;
				edgeColors[outIdx + 2] = tmpColor.b;
			}

			const pad = Math.max(o.sx, o.sz) * 0.72;
			ptMin.set(o.x - pad, o.y, o.z - pad);
			ptMax.set(o.x + pad, o.y + o.sy, o.z + pad);
			bbox.expandByPoint(ptMin);
			bbox.expandByPoint(ptMax);
		}

		instanced.instanceMatrix.needsUpdate = true;
		if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;

		const edgeGeo = new THREE.BufferGeometry();
		edgeGeo.setAttribute('position', new THREE.BufferAttribute(edgePositions, 3));
		edgeGeo.setAttribute('color', new THREE.BufferAttribute(edgeColors, 3));
		const edgeMat = new THREE.LineBasicMaterial({ vertexColors: true });
		const edges = new THREE.LineSegments(edgeGeo, edgeMat);

		chunkGroup.add(instanced, edges);
		this.disposables.push(edgeGeo, edgeMat);
	}

	updateCulling(camera: THREE.PerspectiveCamera, maxFogDist = 96): number {
		return this.culler.update(this.chunks, camera, maxFogDist);
	}

	getAllObstacles(): BoxObstacle[] {
		return this.allObstacles;
	}

	getAllArenaBoxes(): ArenaBox[] {
		return this.allArenaBoxes;
	}

	getJumpPads(): JumpPadSpot[] {
		return this.jumpPads;
	}

	getStats(): { chunkCount: number; gridCells: number } {
		return {
			chunkCount: this.chunks.length,
			gridCells: this.grid.getCellCount()
		};
	}

	clear(): void {
		this.grid.clear();
		this.chunks.length = 0;
		this.allObstacles.length = 0;
		this.allArenaBoxes.length = 0;
		this.jumpPads.length = 0;
		for (let i = this.group.children.length - 1; i >= 0; i--) {
			this.group.remove(this.group.children[i]);
		}
		for (const d of this.disposables) d.dispose();
		this.disposables.length = 0;
	}

	dispose(): void {
		this.clear();
		this.unitBoxGeo.dispose();
		this.unitBoxEdgesGeo.dispose();
		this.unitWedgeGeo.dispose();
		this.unitWedgeEdgesGeo.dispose();
		this.darkMat.dispose();
	}
}
