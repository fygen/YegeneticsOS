import * as THREE from 'three';
import type { BoxObstacle } from '$lib/three/ControlsManager';
import { ChunkFrustumCuller, SpatialGrid, type CullableChunk } from './SpatialGrid';
import type { MapObjectDef, MapObjectKind, WorldMapSchema } from './WorldMapSchema';

export type SpatialObstacle = BoxObstacle & { kind: MapObjectKind };

const KIND_COLOR: Record<MapObjectKind, string> = {
	cube: '#00f0ff',
	pillar: '#ff9e00',
	wall: '#00d8ff',
	platform: '#b44cff',
	ramp: '#00ff9d',
	'jump-pad': '#ff3366'
};

/**
 * Compiles any WorldMapSchema (up to 2,000 objects) into 16x16m spatial chunks.
 * Each chunk draws all objects via 1 InstancedMesh + 1 merged Edge LineSegments
 * and feeds an O(1) SpatialGrid for collision queries.
 */
export class ChunkedMapRenderer {
	readonly group = new THREE.Group();
	readonly grid = new SpatialGrid<SpatialObstacle>(16);

	private chunks: CullableChunk[] = [];
	private culler = new ChunkFrustumCuller();
	private disposables: Array<{ dispose: () => void }> = [];
	private unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
	private unitEdgesGeo = new THREE.EdgesGeometry(this.unitBoxGeo);
	private darkMat = new THREE.MeshStandardMaterial({
		color: 0x050d16,
		roughness: 0.42,
		metalness: 0.65
	});

	constructor(map?: WorldMapSchema) {
		if (map) this.build(map);
	}

	build(map: WorldMapSchema): void {
		this.clear();

		const buckets = new Map<string, MapObjectDef[]>();
		for (let i = 0; i < map.objects.length; i++) {
			const item = map.objects[i];
			const cx = Math.floor(item.x / 16);
			const cz = Math.floor(item.z / 16);
			const key = `${cx}:${cz}`;
			let arr = buckets.get(key);
			if (!arr) {
				arr = [];
				buckets.set(key, arr);
			}
			arr.push(item);

			const hw = item.sx * 0.5;
			const hd = item.sz * 0.5;
			const obs: SpatialObstacle = {
				minX: item.x - hw,
				maxX: item.x + hw,
				minZ: item.z - hd,
				maxZ: item.z + hd,
				topY: item.y + item.sy,
				kind: item.t
			};
			this.grid.insertBox(obs, obs.minX, obs.maxX, obs.minZ, obs.maxZ);
		}

		const basePosAttr = this.unitEdgesGeo.getAttribute('position');
		const vertsPerBox = basePosAttr.count;
		const dummy = new THREE.Object3D();
		const tmpColor = new THREE.Color();
		const tmpVec = new THREE.Vector3();
		const tmpQuat = new THREE.Quaternion();
		const tmpScale = new THREE.Vector3();
		const yAxis = new THREE.Vector3(0, 1, 0);

		for (const list of buckets.values()) {
			const chunkGroup = new THREE.Group();
			const count = list.length;
			const instanced = new THREE.InstancedMesh(this.unitBoxGeo, this.darkMat, count);

			const edgePositions = new Float32Array(count * vertsPerBox * 3);
			const edgeColors = new Float32Array(count * vertsPerBox * 3);
			const bbox = new THREE.Box3();
			const ptMin = new THREE.Vector3();
			const ptMax = new THREE.Vector3();

			for (let i = 0; i < count; i++) {
				const o = list[i];
				const ry = o.ry || 0;
				const cy = o.y + o.sy * 0.5;
				tmpColor.set(o.c || KIND_COLOR[o.t]);

				dummy.position.set(o.x, cy, o.z);
				dummy.rotation.set(0, ry, 0);
				dummy.scale.set(o.sx, o.sy, o.sz);
				dummy.updateMatrix();
				instanced.setMatrixAt(i, dummy.matrix);
				instanced.setColorAt(i, tmpColor);

				tmpQuat.setFromAxisAngle(yAxis, ry);
				tmpScale.set(o.sx * 1.004, o.sy * 1.004, o.sz * 1.004);
				for (let v = 0; v < vertsPerBox; v++) {
					tmpVec.set(
						basePosAttr.getX(v) * tmpScale.x,
						basePosAttr.getY(v) * tmpScale.y + cy,
						basePosAttr.getZ(v) * tmpScale.z
					);
					tmpVec.applyQuaternion(tmpQuat);
					tmpVec.x += o.x;
					tmpVec.z += o.z;

					const outIdx = (i * vertsPerBox + v) * 3;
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
			this.group.add(chunkGroup);
			this.disposables.push(edgeGeo, edgeMat);

			const sphere = new THREE.Sphere();
			bbox.getBoundingSphere(sphere);
			this.chunks.push({ object: chunkGroup, sphere });
		}
	}

	updateCulling(camera: THREE.PerspectiveCamera, maxFogDist = 96): number {
		return this.culler.update(this.chunks, camera, maxFogDist);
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
		for (let i = this.group.children.length - 1; i >= 0; i--) {
			this.group.remove(this.group.children[i]);
		}
		for (const d of this.disposables) d.dispose();
		this.disposables.length = 0;
	}

	dispose(): void {
		this.clear();
		this.unitBoxGeo.dispose();
		this.unitEdgesGeo.dispose();
		this.darkMat.dispose();
	}
}
