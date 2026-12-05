import * as THREE from 'three';
import type { ArenaBox } from '$lib/arcade/DiscPhysics';
import type { BoxObstacle } from '$lib/three/ControlsManager';
import type { SpawnableEntityKind } from '$lib/types';

export type DynamicPropKind = Exclude<SpawnableEntityKind, 'cycle' | 'copter'>;

const MAX_DYNAMIC_OBJECTS = 64;

interface DynamicObjectEntry {
	id: number;
	kind: DynamicPropKind;
	group: THREE.Group;
	materials: THREE.Material[];
	obstacles: BoxObstacle[];
	arenaBoxes: ArenaBox[];
	x: number;
	y: number;
	z: number;
	cooldown: number;
	animMesh?: THREE.Object3D;
}

export interface DynamicSpawnerHooks {
	onJumpPad: (vy: number) => void;
	onEnergyPickup: (x: number, y: number, z: number) => void;
}

/**
 * Zero-GC dynamic object spawner shared across all 3D scenes (Lobby, 3D Arena, future Builder/MotoArena).
 * Rebuilds obstacle arrays only when objects are spawned or cleared.
 */
export class DynamicSpawner {
	private scene: THREE.Scene;
	private entries: DynamicObjectEntry[] = [];
	private cachedBoxObstacles: BoxObstacle[] = [];
	private cachedArenaBoxes: ArenaBox[] = [];
	private nextId = 1;

	// Shared reusable geometries & base dark fill material
	private readonly darkMat = new THREE.MeshBasicMaterial({ color: 0x06101c });
	private readonly cubeGeo = new THREE.BoxGeometry(2.2, 2.2, 2.2);
	private readonly cubeEdgeGeo = new THREE.EdgesGeometry(this.cubeGeo);
	private readonly pillarGeo = new THREE.BoxGeometry(1.6, 5.2, 1.6);
	private readonly pillarEdgeGeo = new THREE.EdgesGeometry(this.pillarGeo);
	private readonly rampGeos = [
		new THREE.BoxGeometry(2.7, 0.55, 1.44),
		new THREE.BoxGeometry(2.7, 1.15, 1.44),
		new THREE.BoxGeometry(2.7, 1.8, 1.44)
	];
	private readonly rampEdgeGeos = this.rampGeos.map((g) => new THREE.EdgesGeometry(g));
	private readonly padGeo = new THREE.BoxGeometry(2.6, 0.22, 2.6);
	private readonly padRingGeo = new THREE.TorusGeometry(0.95, 0.08, 6, 18);
	private readonly nodeGeo = new THREE.OctahedronGeometry(0.46, 0);

	constructor(scene: THREE.Scene) {
		this.scene = scene;
	}

	spawn(
		kind: DynamicPropKind,
		x: number,
		y: number,
		z: number,
		yaw = 0,
		color = '#00f0ff'
	): { x: number; y: number; z: number } {
		if (this.entries.length >= MAX_DYNAMIC_OBJECTS) {
			const oldest = this.entries.shift();
			if (oldest) this.destroyEntry(oldest);
		}

		const safeY = Math.max(0, y);
		const id = this.nextId++;
		const group = new THREE.Group();
		group.position.set(x, safeY, z);
		group.rotation.y = yaw;

		const materials: THREE.Material[] = [];
		const obstacles: BoxObstacle[] = [];
		const arenaBoxes: ArenaBox[] = [];
		let animMesh: THREE.Object3D | undefined;

		if (kind === 'cube') {
			const edgeMat = new THREE.LineBasicMaterial({ color });
			materials.push(edgeMat);
			const mesh = new THREE.Mesh(this.cubeGeo, this.darkMat);
			mesh.position.y = 1.1;
			const edges = new THREE.LineSegments(this.cubeEdgeGeo, edgeMat);
			edges.position.y = 1.1;
			group.add(mesh, edges);

			obstacles.push({
				minX: x - 1.1,
				maxX: x + 1.1,
				minZ: z - 1.1,
				maxZ: z + 1.1,
				topY: safeY + 2.2
			});
			arenaBoxes.push({
				minX: x - 1.1,
				maxX: x + 1.1,
				minY: safeY,
				maxY: safeY + 2.2,
				minZ: z - 1.1,
				maxZ: z + 1.1
			});
		} else if (kind === 'pillar') {
			const edgeMat = new THREE.LineBasicMaterial({ color });
			materials.push(edgeMat);
			const mesh = new THREE.Mesh(this.pillarGeo, this.darkMat);
			mesh.position.y = 2.6;
			const edges = new THREE.LineSegments(this.pillarEdgeGeo, edgeMat);
			edges.position.y = 2.6;
			group.add(mesh, edges);

			obstacles.push({
				minX: x - 0.8,
				maxX: x + 0.8,
				minZ: z - 0.8,
				maxZ: z + 0.8,
				topY: safeY + 5.2
			});
			arenaBoxes.push({
				minX: x - 0.8,
				maxX: x + 0.8,
				minY: safeY,
				maxY: safeY + 5.2,
				minZ: z - 0.8,
				maxZ: z + 0.8
			});
		} else if (kind === 'ramp') {
			const edgeMat = new THREE.LineBasicMaterial({ color });
			materials.push(edgeMat);
			const heights = [0.55, 1.15, 1.8];
			const zLocals = [1.2, 0, -1.2];
			const sinY = Math.sin(yaw);
			const cosY = Math.cos(yaw);
			const halfW = 1.35;
			const halfD = 0.72;
			const aabbHalfX = Math.abs(cosY) * halfW + Math.abs(sinY) * halfD;
			const aabbHalfZ = Math.abs(sinY) * halfW + Math.abs(cosY) * halfD;

			for (let i = 0; i < 3; i++) {
				const h = heights[i];
				const zLoc = zLocals[i];
				const mesh = new THREE.Mesh(this.rampGeos[i], this.darkMat);
				mesh.position.set(0, h / 2, zLoc);
				const edges = new THREE.LineSegments(this.rampEdgeGeos[i], edgeMat);
				edges.position.copy(mesh.position);
				group.add(mesh, edges);

				const wx = x + zLoc * sinY;
				const wz = z + zLoc * cosY;
				obstacles.push({
					minX: wx - aabbHalfX,
					maxX: wx + aabbHalfX,
					minZ: wz - aabbHalfZ,
					maxZ: wz + aabbHalfZ,
					topY: safeY + h
				});
				arenaBoxes.push({
					minX: wx - aabbHalfX,
					maxX: wx + aabbHalfX,
					minY: safeY,
					maxY: safeY + h,
					minZ: wz - aabbHalfZ,
					maxZ: wz + aabbHalfZ
				});
			}
		} else if (kind === 'jump-pad') {
			const ringMat = new THREE.MeshBasicMaterial({ color: '#00ff9d', wireframe: true });
			materials.push(ringMat);
			const base = new THREE.Mesh(this.padGeo, this.darkMat);
			base.position.y = 0.11;
			const ring = new THREE.Mesh(this.padRingGeo, ringMat);
			ring.rotation.x = Math.PI / 2;
			ring.position.y = 0.3;
			group.add(base, ring);
			animMesh = ring;

			obstacles.push({
				minX: x - 1.3,
				maxX: x + 1.3,
				minZ: z - 1.3,
				maxZ: z + 1.3,
				topY: safeY + 0.22
			});
		} else {
			// energy-node
			const nodeMat = new THREE.MeshBasicMaterial({ color: '#00ff9d', wireframe: true });
			materials.push(nodeMat);
			const mesh = new THREE.Mesh(this.nodeGeo, nodeMat);
			mesh.position.y = 1.2;
			group.add(mesh);
			animMesh = mesh;
		}

		this.scene.add(group);
		this.entries.push({
			id,
			kind,
			group,
			materials,
			obstacles,
			arenaBoxes,
			x,
			y: safeY,
			z,
			cooldown: 0,
			animMesh
		});
		this.rebuildCaches();
		return { x, y: safeY, z };
	}

	update(dt: number, playerPos: { x: number; y: number; z: number }, hooks: DynamicSpawnerHooks): void {
		if (this.entries.length === 0) return;
		const now = performance.now() * 0.004;

		for (let i = 0; i < this.entries.length; i++) {
			const e = this.entries[i];
			if (e.cooldown > 0) {
				e.cooldown -= dt;
				if (e.cooldown <= 0 && e.kind === 'energy-node' && e.animMesh) {
					e.animMesh.visible = true;
				}
			}

			if (e.kind === 'jump-pad') {
				if (e.animMesh) {
					const s = 1 + Math.sin(now * 1.4 + e.id) * 0.08;
					e.animMesh.scale.set(s, s, 1);
				}
				if (e.cooldown <= 0) {
					const dist = Math.hypot(playerPos.x - e.x, playerPos.z - e.z);
					if (dist < 1.45 && Math.abs(playerPos.y - (e.y + 1.6)) < 2.2) {
						e.cooldown = 0.45;
						hooks.onJumpPad(14.5);
					}
				}
			} else if (e.kind === 'energy-node') {
				if (e.animMesh && e.animMesh.visible) {
					e.animMesh.rotation.y += dt * 2.5;
					e.animMesh.position.y = 1.2 + Math.sin(now + e.id) * 0.18;
				}
				if (e.cooldown <= 0) {
					const dist = Math.hypot(playerPos.x - e.x, playerPos.z - e.z);
					if (dist < 2.15 && Math.abs(playerPos.y - (e.y + 1.4)) < 2.3) {
						e.cooldown = 12;
						if (e.animMesh) e.animMesh.visible = false;
						hooks.onEnergyPickup(e.x, e.y + 1.2, e.z);
					}
				}
			}
		}
	}

	getBoxObstacles(): BoxObstacle[] {
		return this.cachedBoxObstacles;
	}

	getArenaBoxes(): ArenaBox[] {
		return this.cachedArenaBoxes;
	}

	getCount(): number {
		return this.entries.length;
	}

	clearAll(): number {
		const count = this.entries.length;
		for (let i = 0; i < this.entries.length; i++) {
			this.destroyEntry(this.entries[i]);
		}
		this.entries.length = 0;
		this.rebuildCaches();
		return count;
	}

	private destroyEntry(e: DynamicObjectEntry) {
		this.scene.remove(e.group);
		for (let i = 0; i < e.materials.length; i++) {
			e.materials[i].dispose();
		}
	}

	private rebuildCaches() {
		this.cachedBoxObstacles.length = 0;
		this.cachedArenaBoxes.length = 0;
		for (let i = 0; i < this.entries.length; i++) {
			const e = this.entries[i];
			for (let j = 0; j < e.obstacles.length; j++) {
				this.cachedBoxObstacles.push(e.obstacles[j]);
			}
			for (let j = 0; j < e.arenaBoxes.length; j++) {
				this.cachedArenaBoxes.push(e.arenaBoxes[j]);
			}
		}
	}

	dispose(): void {
		this.clearAll();
		this.darkMat.dispose();
		this.cubeGeo.dispose();
		this.cubeEdgeGeo.dispose();
		this.pillarGeo.dispose();
		this.pillarEdgeGeo.dispose();
		for (const g of this.rampGeos) g.dispose();
		for (const g of this.rampEdgeGeos) g.dispose();
		this.padGeo.dispose();
		this.padRingGeo.dispose();
		this.nodeGeo.dispose();
	}
}
