import * as THREE from 'three';
import {
	advanceCoreRepair,
	applyZoneLiberatedExternal,
	damageEnemyDoorway,
	disableRelayInZone,
	hackEnemyDoorway,
	recordCorruptedBotCleared,
	type CorruptedZoneState,
	type LiberationPath,
	type ZoneDoorwaySpawner
} from './CorruptedZoneMath';

interface DoorwayVisualEntry {
	spawner: ZoneDoorwaySpawner;
	group: THREE.Group;
	edgeMat: THREE.LineBasicMaterial;
	padMat: THREE.MeshBasicMaterial;
	shieldSegments: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }>;
	baseY: number;
}

interface ZoneVisualEntry {
	state: CorruptedZoneState;
	group: THREE.Group;
	ringMesh: THREE.Mesh;
	ringMat: THREE.MeshBasicMaterial;
	domeMesh: THREE.Mesh;
	domeMat: THREE.MeshBasicMaterial;
	coreMesh: THREE.Mesh;
	coreMat: THREE.MeshBasicMaterial;
	pillarMesh: THREE.Mesh;
	relayMeshes: Map<string, { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }>;
	doorwayMeshes: Map<string, DoorwayVisualEntry>;
	baseY: number;
}

export interface CorruptedZonePrompt {
	zoneId: string;
	target: 'core' | 'relay' | 'doorway';
	relayId?: string;
	spawnerId?: string;
	label: string;
	x: number;
	z: number;
}

/**
 * Renders Corrupted Zones & matching obsidian/neon architectural building spawn doorways:
 * - Crimson / Emerald doorways attach flush to OSM building walls or standalone cyber outposts.
 * - Includes 3-segment doorway shield bar destroyed by disc hits or bypassed via [E] hack.
 */
export class CorruptedZoneSystem {
	readonly group = new THREE.Group();
	private scene: THREE.Scene;
	private zones = new Map<string, ZoneVisualEntry>();
	private elapsed = 0;

	private armorMat = new THREE.MeshStandardMaterial({
		color: 0x091322,
		roughness: 0.28,
		metalness: 0.82
	});
	private domeGeo = new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5);
	private ringGeo = new THREE.RingGeometry(0.94, 1, 48);
	private coreGeo = new THREE.OctahedronGeometry(1.15, 0);
	private pillarGeo = new THREE.CylinderGeometry(0.22, 0.35, 4.2, 8);
	private relayGeo = new THREE.CylinderGeometry(0.18, 0.28, 2.8, 6);

	// Architectural building doorway frame pieces
	private jambGeo = new THREE.BoxGeometry(0.42, 3.1, 0.54);
	private jambEdgeGeo = new THREE.EdgesGeometry(this.jambGeo);
	private lintelGeo = new THREE.BoxGeometry(2.85, 0.46, 0.6);
	private lintelEdgeGeo = new THREE.EdgesGeometry(this.lintelGeo);
	private thresholdGeo = new THREE.BoxGeometry(2.2, 0.08, 1.15);
	private shieldSegGeo = new THREE.BoxGeometry(0.62, 0.14, 0.18);

	constructor(scene: THREE.Scene) {
		this.scene = scene;
		this.scene.add(this.group);
	}

	syncZones(
		nextZones: CorruptedZoneState[],
		sampleGroundY: (x: number, z: number) => number,
		liberatedSet: ReadonlySet<string>,
		snapDoorway?: (x: number, z: number) => { x: number; z: number; yaw: number } | null
	): void {
		const keepIds = new Set(nextZones.map((z) => z.id));
		for (const [id, entry] of this.zones.entries()) {
			if (!keepIds.has(id)) {
				this.disposeEntry(entry);
				this.zones.delete(id);
			}
		}

		for (const z of nextZones) {
			let entry = this.zones.get(z.id);
			if (!entry) {
				const clonedSpawners = z.spawners.map((sp) => {
					const snapped = snapDoorway ? snapDoorway(sp.x, sp.z) : null;
					return {
						...sp,
						x: snapped ? snapped.x : sp.x,
						z: snapped ? snapped.z : sp.z,
						yaw: snapped ? snapped.yaw : sp.yaw
					};
				});
				entry = this.createEntry(
					{
						...z,
						relays: z.relays.map((r) => ({ ...r })),
						spawners: clonedSpawners
					},
					sampleGroundY
				);
				this.zones.set(z.id, entry);
			}
			if (liberatedSet.has(z.id) && !entry.state.liberated) {
				applyZoneLiberatedExternal(entry.state);
				this.applyVisualColors(entry);
			}
		}
	}

	private createDoorwayVisual(
		spawner: ZoneDoorwaySpawner,
		sampleGroundY: (x: number, z: number) => number
	): DoorwayVisualEntry {
		const baseY = sampleGroundY(spawner.x, spawner.z);
		const isEnemy = spawner.faction === 'enemy' && !spawner.captured;
		const hexCol = isEnemy ? 0xff2244 : 0x00ff9d;

		const group = new THREE.Group();
		group.position.set(spawner.x, baseY, spawner.z);
		group.rotation.y = spawner.yaw;

		const edgeMat = new THREE.LineBasicMaterial({ color: hexCol });
		const padMat = new THREE.MeshBasicMaterial({
			color: hexCol,
			transparent: true,
			opacity: 0.42
		});

		const leftJamb = new THREE.Mesh(this.jambGeo, this.armorMat);
		leftJamb.position.set(-1.12, 1.55, 0);
		leftJamb.add(new THREE.LineSegments(this.jambEdgeGeo, edgeMat));

		const rightJamb = new THREE.Mesh(this.jambGeo, this.armorMat);
		rightJamb.position.set(1.12, 1.55, 0);
		rightJamb.add(new THREE.LineSegments(this.jambEdgeGeo, edgeMat));

		const lintel = new THREE.Mesh(this.lintelGeo, this.armorMat);
		lintel.position.set(0, 3.18, 0);
		lintel.add(new THREE.LineSegments(this.lintelEdgeGeo, edgeMat));

		const threshold = new THREE.Mesh(this.thresholdGeo, padMat);
		threshold.position.set(0, 0.05, 0.25);

		const shieldSegments: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
		for (let i = 0; i < 3; i++) {
			const sMat = new THREE.MeshBasicMaterial({
				color: hexCol,
				transparent: true,
				opacity: isEnemy ? 0.9 : 0.35
			});
			const sMesh = new THREE.Mesh(this.shieldSegGeo, sMat);
			sMesh.position.set((i - 1) * 0.72, 3.62, 0);
			group.add(sMesh);
			shieldSegments.push({ mesh: sMesh, mat: sMat });
		}

		group.add(leftJamb, rightJamb, lintel, threshold);
		return { spawner, group, edgeMat, padMat, shieldSegments, baseY };
	}

	private createEntry(
		state: CorruptedZoneState,
		sampleGroundY: (x: number, z: number) => number
	): ZoneVisualEntry {
		const baseY = sampleGroundY(state.x, state.z);
		const group = new THREE.Group();

		const col = state.liberated ? 0x00ff9d : 0xff2244;
		const ringMat = new THREE.MeshBasicMaterial({
			color: col,
			transparent: true,
			opacity: state.liberated ? 0.35 : 0.72,
			side: THREE.DoubleSide
		});
		const ringMesh = new THREE.Mesh(this.ringGeo, ringMat);
		ringMesh.rotation.x = -Math.PI / 2;
		ringMesh.scale.setScalar(state.radius);
		ringMesh.position.set(state.x, baseY + 0.14, state.z);

		const domeMat = new THREE.MeshBasicMaterial({
			color: col,
			transparent: true,
			opacity: state.liberated ? 0.03 : 0.11,
			wireframe: true
		});
		const domeMesh = new THREE.Mesh(this.domeGeo, domeMat);
		domeMesh.scale.set(state.radius, state.radius * 0.55, state.radius);
		domeMesh.position.set(state.x, baseY, state.z);
		domeMesh.visible = !state.liberated;

		const coreMat = new THREE.MeshBasicMaterial({
			color: col,
			wireframe: false
		});
		const coreMesh = new THREE.Mesh(this.coreGeo, coreMat);
		coreMesh.position.set(state.x, baseY + 3.2, state.z);

		const pillarMesh = new THREE.Mesh(this.pillarGeo, coreMat);
		pillarMesh.position.set(state.x, baseY + 2.1, state.z);

		group.add(ringMesh, domeMesh, coreMesh, pillarMesh);

		const relayMeshes = new Map<string, { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }>();
		for (const r of state.relays) {
			const ry = sampleGroundY(r.x, r.z);
			const rMat = new THREE.MeshBasicMaterial({
				color: r.disabled || state.liberated ? 0x00ff9d : 0xff6633
			});
			const rMesh = new THREE.Mesh(this.relayGeo, rMat);
			rMesh.position.set(r.x, ry + 1.4, r.z);
			group.add(rMesh);
			relayMeshes.set(r.id, { mesh: rMesh, mat: rMat });
		}

		const doorwayMeshes = new Map<string, DoorwayVisualEntry>();
		for (const sp of state.spawners) {
			const dv = this.createDoorwayVisual(sp, sampleGroundY);
			group.add(dv.group);
			doorwayMeshes.set(sp.id, dv);
		}

		this.group.add(group);
		return {
			state,
			group,
			ringMesh,
			ringMat,
			domeMesh,
			domeMat,
			coreMesh,
			coreMat,
			pillarMesh,
			relayMeshes,
			doorwayMeshes,
			baseY
		};
	}

	private applyVisualColors(entry: ZoneVisualEntry): void {
		const lib = entry.state.liberated;
		const col = lib ? 0x00ff9d : 0xff2244;
		entry.ringMat.color.setHex(col);
		entry.ringMat.opacity = lib ? 0.32 : 0.72;
		entry.domeMat.color.setHex(col);
		entry.domeMesh.visible = !lib;
		entry.coreMat.color.setHex(col);
		for (const r of entry.state.relays) {
			const rm = entry.relayMeshes.get(r.id);
			if (rm) {
				rm.mat.color.setHex(lib || r.disabled ? 0x00ff9d : 0xff6633);
			}
		}
		for (const sp of entry.state.spawners) {
			const dv = entry.doorwayMeshes.get(sp.id);
			if (!dv) continue;
			const isEnemy = sp.faction === 'enemy' && !sp.captured && !lib;
			const dCol = isEnemy ? 0xff2244 : 0x00ff9d;
			dv.edgeMat.color.setHex(dCol);
			dv.padMat.color.setHex(dCol);
			for (let i = 0; i < dv.shieldSegments.length; i++) {
				const seg = dv.shieldSegments[i];
				seg.mat.color.setHex(dCol);
				if (isEnemy) {
					seg.mesh.visible = i < sp.shieldHp;
					seg.mat.opacity = 0.92;
				} else {
					seg.mesh.visible = true;
					seg.mat.opacity = 0.3;
				}
			}
		}
	}

	update(
		dt: number,
		playerX: number,
		_playerY: number,
		playerZ: number
	): {
		activeZone: CorruptedZoneState | null;
		nearestPrompt: CorruptedZonePrompt | null;
		insideActiveCorrupted: boolean;
		frontlineCombatActive: boolean;
	} {
		this.elapsed += Math.min(dt, 0.05);
		let activeZone: CorruptedZoneState | null = null;
		let nearestPrompt: CorruptedZonePrompt | null = null;
		let bestPromptDist = 7.5;
		let insideActiveCorrupted = false;
		let frontlineCombatActive = false;

		for (const entry of this.zones.values()) {
			const z = entry.state;
			entry.coreMesh.rotation.y += dt * (z.liberated ? 0.6 : 2.1);
			entry.coreMesh.position.y = entry.baseY + 3.2 + Math.sin(this.elapsed * 2.4) * 0.25;
			if (!z.liberated) {
				entry.ringMat.opacity = 0.56 + Math.sin(this.elapsed * 3.5) * 0.16;
			}

			const dCenter = Math.hypot(playerX - z.x, playerZ - z.z);
			if (!z.liberated && dCenter <= Math.max(95, z.radius + 55)) {
				frontlineCombatActive = true;
			}
			if (dCenter <= z.radius + 8) {
				activeZone = z;
				if (!z.liberated && dCenter <= z.radius) {
					insideActiveCorrupted = true;
				}
			}

			if (!z.liberated) {
				if (dCenter < bestPromptDist) {
					bestPromptDist = dCenter;
					nearestPrompt = {
						zoneId: z.id,
						target: 'core',
						label: 'zones.promptCore',
						x: z.x,
						z: z.z
					};
				}
				for (const r of z.relays) {
					if (r.disabled) continue;
					const dRelay = Math.hypot(playerX - r.x, playerZ - r.z);
					if (dRelay < bestPromptDist) {
						bestPromptDist = dRelay;
						nearestPrompt = {
							zoneId: z.id,
							target: 'relay',
							relayId: r.id,
							label: 'zones.promptRelay',
							x: r.x,
							z: r.z
						};
					}
				}
				for (const sp of z.spawners) {
					if (sp.faction !== 'enemy' || sp.captured) continue;
					const dSp = Math.hypot(playerX - sp.x, playerZ - sp.z);
					if (dSp < Math.min(bestPromptDist, 6.2)) {
						bestPromptDist = dSp;
						nearestPrompt = {
							zoneId: z.id,
							target: 'doorway',
							spawnerId: sp.id,
							label: 'zones.promptDoorway',
							x: sp.x,
							z: sp.z
						};
					}
				}
			}
		}

		return { activeZone, nearestPrompt, insideActiveCorrupted, frontlineCombatActive };
	}

	hitDoorwayWithDisc(pos: THREE.Vector3): {
		hit: boolean;
		zone?: CorruptedZoneState;
		spawner?: ZoneDoorwaySpawner;
		captured?: boolean;
		justLiberated?: boolean;
	} {
		for (const entry of this.zones.values()) {
			const z = entry.state;
			if (z.liberated) continue;
			for (const sp of z.spawners) {
				if (sp.faction !== 'enemy' || sp.captured) continue;
				const dv = entry.doorwayMeshes.get(sp.id);
				const baseY = dv?.baseY ?? entry.baseY;
				if (pos.y < baseY - 0.5 || pos.y > baseY + 3.9) continue;
				if (Math.hypot(pos.x - sp.x, pos.z - sp.z) <= 2.15) {
					const res = damageEnemyDoorway(z, sp.id, 1);
					this.applyVisualColors(entry);
					return {
						hit: true,
						zone: z,
						spawner: sp,
						captured: res.doorwayCaptured,
						justLiberated: res.justLiberated
					};
				}
			}
		}
		return { hit: false };
	}

	interactNearest(
		playerX: number,
		playerZ: number
	): {
		ok: boolean;
		zone?: CorruptedZoneState;
		action?: 'relay' | 'core' | 'doorway';
		justLiberated?: boolean;
		doorwayCaptured?: boolean;
		path?: LiberationPath;
	} {
		for (const entry of this.zones.values()) {
			const z = entry.state;
			if (z.liberated) continue;
			for (const sp of z.spawners) {
				if (sp.faction !== 'enemy' || sp.captured) continue;
				if (Math.hypot(playerX - sp.x, playerZ - sp.z) <= 6.2) {
					const res = hackEnemyDoorway(z, sp.id);
					this.applyVisualColors(entry);
					return {
						ok: true,
						zone: z,
						action: 'doorway',
						doorwayCaptured: res.doorwayCaptured,
						justLiberated: res.justLiberated,
						path: res.path
					};
				}
			}
			for (const r of z.relays) {
				if (r.disabled) continue;
				if (Math.hypot(playerX - r.x, playerZ - r.z) <= 6.8) {
					const res = disableRelayInZone(z, r.id);
					this.applyVisualColors(entry);
					return { ok: true, zone: z, action: 'relay', justLiberated: res.justLiberated, path: res.path };
				}
			}
			if (Math.hypot(playerX - z.x, playerZ - z.z) <= 7.5) {
				const res = advanceCoreRepair(z, 0.35);
				this.applyVisualColors(entry);
				return { ok: true, zone: z, action: 'core', justLiberated: res.justLiberated, path: res.path };
			}
		}
		return { ok: false };
	}

	repairCoreFromBotNear(
		playerX: number,
		playerZ: number,
		amount = 0.5
	): { ok: boolean; zone?: CorruptedZoneState; justLiberated?: boolean } {
		for (const entry of this.zones.values()) {
			const z = entry.state;
			if (z.liberated) continue;
			if (Math.hypot(playerX - z.x, playerZ - z.z) <= z.radius + 15) {
				const res = advanceCoreRepair(z, amount);
				this.applyVisualColors(entry);
				return { ok: true, zone: z, justLiberated: res.justLiberated };
			}
		}
		return { ok: false };
	}

	notifyCorruptedBotDefeatedNear(
		x: number,
		z: number
	): { zone?: CorruptedZoneState; justLiberated?: boolean } {
		for (const entry of this.zones.values()) {
			const st = entry.state;
			if (st.liberated) continue;
			if (Math.hypot(x - st.x, z - st.z) <= st.radius + 18) {
				const res = recordCorruptedBotCleared(st);
				this.applyVisualColors(entry);
				return { zone: st, justLiberated: res.justLiberated };
			}
		}
		return {};
	}

	markZoneLiberated(zoneId: string): CorruptedZoneState | null {
		const entry = this.zones.get(zoneId);
		if (!entry) return null;
		applyZoneLiberatedExternal(entry.state);
		this.applyVisualColors(entry);
		return entry.state;
	}

	getZones(): CorruptedZoneState[] {
		return Array.from(this.zones.values()).map((e) => e.state);
	}

	private disposeEntry(entry: ZoneVisualEntry): void {
		this.group.remove(entry.group);
		entry.ringMat.dispose();
		entry.domeMat.dispose();
		entry.coreMat.dispose();
		for (const rm of entry.relayMeshes.values()) {
			rm.mat.dispose();
		}
		for (const dv of entry.doorwayMeshes.values()) {
			dv.edgeMat.dispose();
			dv.padMat.dispose();
			for (const s of dv.shieldSegments) s.mat.dispose();
		}
	}

	clear(): void {
		for (const entry of this.zones.values()) {
			this.disposeEntry(entry);
		}
		this.zones.clear();
	}

	dispose(): void {
		this.clear();
		this.armorMat.dispose();
		this.domeGeo.dispose();
		this.ringGeo.dispose();
		this.coreGeo.dispose();
		this.pillarGeo.dispose();
		this.relayGeo.dispose();
		this.jambGeo.dispose();
		this.jambEdgeGeo.dispose();
		this.lintelGeo.dispose();
		this.lintelEdgeGeo.dispose();
		this.thresholdGeo.dispose();
		this.shieldSegGeo.dispose();
		this.scene.remove(this.group);
	}
}
