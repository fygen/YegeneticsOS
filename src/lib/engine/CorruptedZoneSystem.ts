import * as THREE from 'three';
import {
	advanceCoreRepair,
	applyZoneLiberatedExternal,
	disableRelayInZone,
	recordCorruptedBotCleared,
	type CorruptedZoneState,
	type LiberationPath
} from './CorruptedZoneMath';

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
	baseY: number;
}

export interface CorruptedZonePrompt {
	zoneId: string;
	target: 'core' | 'relay';
	relayId?: string;
	label: string;
	x: number;
	z: number;
}

/**
 * Renders 3D Corrupted Frontier / Cyber-City Red Sectors / OSM Anomaly Pockets:
 * crimson pulsing barrier domes, rotating core crystal, and 3 hackable perimeter relays.
 */
export class CorruptedZoneSystem {
	readonly group = new THREE.Group();
	private scene: THREE.Scene;
	private zones = new Map<string, ZoneVisualEntry>();
	private elapsed = 0;

	private domeGeo = new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5);
	private ringGeo = new THREE.RingGeometry(0.94, 1, 48);
	private coreGeo = new THREE.OctahedronGeometry(1.15, 0);
	private pillarGeo = new THREE.CylinderGeometry(0.22, 0.35, 4.2, 8);
	private relayGeo = new THREE.CylinderGeometry(0.18, 0.28, 2.8, 6);

	constructor(scene: THREE.Scene) {
		this.scene = scene;
		this.scene.add(this.group);
	}

	syncZones(
		nextZones: CorruptedZoneState[],
		sampleGroundY: (x: number, z: number) => number,
		liberatedSet: ReadonlySet<string>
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
				entry = this.createEntry({ ...z, relays: z.relays.map((r) => ({ ...r })) }, sampleGroundY);
				this.zones.set(z.id, entry);
			}
			if (liberatedSet.has(z.id) && !entry.state.liberated) {
				applyZoneLiberatedExternal(entry.state);
				this.applyVisualColors(entry);
			}
		}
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
	} {
		this.elapsed += Math.min(dt, 0.05);
		let activeZone: CorruptedZoneState | null = null;
		let nearestPrompt: CorruptedZonePrompt | null = null;
		let bestPromptDist = 7.5;
		let insideActiveCorrupted = false;

		for (const entry of this.zones.values()) {
			const z = entry.state;
			entry.coreMesh.rotation.y += dt * (z.liberated ? 0.6 : 2.1);
			entry.coreMesh.position.y = entry.baseY + 3.2 + Math.sin(this.elapsed * 2.4) * 0.25;
			if (!z.liberated) {
				entry.ringMat.opacity = 0.56 + Math.sin(this.elapsed * 3.5) * 0.16;
			}

			const dCenter = Math.hypot(playerX - z.x, playerZ - z.z);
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
			}
		}

		return { activeZone, nearestPrompt, insideActiveCorrupted };
	}

	interactNearest(
		playerX: number,
		playerZ: number
	): {
		ok: boolean;
		zone?: CorruptedZoneState;
		action?: 'relay' | 'core';
		justLiberated?: boolean;
		path?: LiberationPath;
	} {
		for (const entry of this.zones.values()) {
			const z = entry.state;
			if (z.liberated) continue;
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
			if (Math.hypot(x - st.x, z - st.z) <= st.radius + 16) {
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
	}

	clear(): void {
		for (const entry of this.zones.values()) {
			this.disposeEntry(entry);
		}
		this.zones.clear();
	}

	dispose(): void {
		this.clear();
		this.domeGeo.dispose();
		this.ringGeo.dispose();
		this.coreGeo.dispose();
		this.pillarGeo.dispose();
		this.relayGeo.dispose();
		this.scene.remove(this.group);
	}
}
