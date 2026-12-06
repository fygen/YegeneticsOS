import * as THREE from 'three';
import type { PurgeHudState } from '$lib/types';
import type { BoxObstacle } from './SlopeMath';
import {
	PurgeSimulation,
	type DynamicBlockState,
	type PurgeActorProbe,
	type PurgeEngineConfig
} from './PurgeCollapseMath';
import type { WorldMapSchema } from './WorldMapSchema';
import type { WorldRuleConfig } from './WorldRules';

interface DynMeshEntry {
	mesh: THREE.Mesh;
	wire: THREE.LineSegments;
	wireMat: THREE.LineBasicMaterial;
	fillMat: THREE.MeshBasicMaterial;
	warnRing?: THREE.Mesh;
	warnMat?: THREE.MeshBasicMaterial;
}

interface SectorVisualEntry {
	mesh: THREE.LineSegments;
	mat: THREE.LineBasicMaterial;
}

interface MeteorVisualEntry {
	meteorMesh: THREE.Mesh;
	meteorMat: THREE.MeshBasicMaterial;
	ringMesh: THREE.Mesh;
	ringMat: THREE.MeshBasicMaterial;
}

/**
 * 3D visual & collision host for Neon Purge:
 * Renders dynamic blocks (`crumble`/`moving`/`falling`), software-glitch wireframes,
 * shrinking ring wall, sector collapse zones, and rising digital void plane.
 */
export class PurgeCollapseEngine {
	private scene: THREE.Scene;
	private group = new THREE.Group();
	private sim: PurgeSimulation;
	private rules: WorldRuleConfig;
	private map: WorldMapSchema;

	private dynMeshes = new Map<string, DynMeshEntry>();
	private glitchMeshes = new Map<number, THREE.LineSegments>();
	private sectorMeshes = new Map<string, SectorVisualEntry>();
	private meteorMeshes = new Map<string, MeteorVisualEntry>();
	private chaseWall: THREE.Group;
	private chaseWallMat = new THREE.MeshBasicMaterial({
		color: '#ff2400',
		transparent: true,
		opacity: 0.42,
		side: THREE.DoubleSide
	});
	private chaseWallWireMat = new THREE.LineBasicMaterial({ color: '#ffaa00' });
	private meteorGeo = new THREE.OctahedronGeometry(0.95, 0);
	private ringMesh: THREE.Mesh | null = null;
	private ringMat = new THREE.MeshBasicMaterial({
		color: '#ff2255',
		transparent: true,
		opacity: 0.24,
		side: THREE.DoubleSide
	});
	private voidPlane: THREE.Mesh;
	private voidMat = new THREE.MeshBasicMaterial({
		color: '#ff1e4d',
		transparent: true,
		opacity: 0.34,
		side: THREE.DoubleSide,
		wireframe: false
	});

	private unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
	private unitEdgesGeo = new THREE.EdgesGeometry(this.unitBoxGeo);
	private warnRingGeo = new THREE.RingGeometry(0.95, 1.45, 16);
	private sectorEdgesGeo = new THREE.EdgesGeometry(new THREE.CylinderGeometry(1, 1, 2, 12));
	private clockSec = 0;

	constructor(scene: THREE.Scene, map: WorldMapSchema, rules: WorldRuleConfig, seed = 1337) {
		this.scene = scene;
		this.map = map;
		this.rules = rules;
		this.scene.add(this.group);

		this.sim = new PurgeSimulation(this.makeConfig(map, rules, seed), map.objects);

		const voidGeo = new THREE.PlaneGeometry(240, 240, 24, 24);
		this.voidPlane = new THREE.Mesh(voidGeo, this.voidMat);
		this.voidPlane.rotation.x = -Math.PI / 2;
		this.voidPlane.visible = false;
		this.group.add(this.voidPlane);

		const ringGeo = new THREE.CylinderGeometry(1, 1, 12, 36, 1, true);
		this.ringMesh = new THREE.Mesh(ringGeo, this.ringMat);
		this.ringMesh.visible = false;
		this.group.add(this.ringMesh);

		// Dino-Run horizontal advancing pyroclastic doom wall
		this.chaseWall = new THREE.Group();
		const wallGeo = new THREE.PlaneGeometry(140, 48, 8, 4);
		const wallMesh = new THREE.Mesh(wallGeo, this.chaseWallMat);
		wallMesh.position.set(0, 22, 0);
		const wallEdgeGeo = new THREE.EdgesGeometry(wallGeo);
		const wallWire = new THREE.LineSegments(wallEdgeGeo, this.chaseWallWireMat);
		wallWire.position.copy(wallMesh.position);
		this.chaseWall.add(wallMesh, wallWire);
		this.chaseWall.visible = false;
		this.group.add(this.chaseWall);

		this.rebuildDynamicMeshes();
	}

	private makeConfig(map: WorldMapSchema, rules: WorldRuleConfig, seed: number): PurgeEngineConfig {
		return {
			seed,
			variant: rules.purgeVariant,
			collapseStyle: rules.purgeCollapseStyle,
			endless: rules.purgeEndless,
			hardcore: rules.purgeHardcore,
			bounds: map.bounds
		};
	}

	syncToMap(map: WorldMapSchema, rules: WorldRuleConfig, seed?: number): void {
		this.map = map;
		this.rules = rules;
		const cfg = this.makeConfig(map, rules, seed ?? 1337);
		this.clearTransientVisuals();
		this.sim.reset(seed, map.objects, cfg);
		this.rebuildDynamicMeshes();
	}

	reset(seed?: number): void {
		this.clearTransientVisuals();
		this.sim.reset(seed, this.map.objects, this.makeConfig(this.map, this.rules, seed ?? 1337));
		this.rebuildDynamicMeshes();
	}

	private clearTransientVisuals(): void {
		for (const e of this.dynMeshes.values()) {
			this.group.remove(e.mesh, e.wire);
			if (e.warnRing) this.group.remove(e.warnRing);
			e.fillMat.dispose();
			e.wireMat.dispose();
			e.warnMat?.dispose();
		}
		this.dynMeshes.clear();
		for (const m of this.glitchMeshes.values()) {
			this.group.remove(m);
			(m.material as THREE.Material).dispose();
		}
		this.glitchMeshes.clear();
		for (const s of this.sectorMeshes.values()) {
			this.group.remove(s.mesh);
			s.mat.dispose();
		}
		this.sectorMeshes.clear();
		for (const m of this.meteorMeshes.values()) {
			this.group.remove(m.meteorMesh, m.ringMesh);
			m.meteorMat.dispose();
			m.ringMat.dispose();
		}
		this.meteorMeshes.clear();
	}

	private rebuildDynamicMeshes(): void {
		const blocks = this.sim.getDynamicBlocks();
		for (let i = 0; i < blocks.length; i++) {
			this.ensureDynMesh(blocks[i]);
		}
	}

	private ensureDynMesh(b: DynamicBlockState): void {
		if (this.dynMeshes.has(b.id)) return;
		const fillMat = new THREE.MeshBasicMaterial({
			color: b.behavior === 'falling' ? '#24050e' : b.behavior === 'crumble' ? '#1e1004' : '#041624'
		});
		const wireMat = new THREE.LineBasicMaterial({ color: b.color });
		const mesh = new THREE.Mesh(this.unitBoxGeo, fillMat);
		const wire = new THREE.LineSegments(this.unitEdgesGeo, wireMat);
		mesh.scale.set(b.sx, b.sy, b.sz);
		wire.scale.set(b.sx + 0.03, b.sy + 0.03, b.sz + 0.03);
		mesh.position.set(b.x, b.y + b.sy * 0.5, b.z);
		wire.position.copy(mesh.position);
		this.group.add(mesh, wire);
		let warnRing: THREE.Mesh | undefined;
		let warnMat: THREE.MeshBasicMaterial | undefined;
		if (b.behavior === 'falling') {
			warnMat = new THREE.MeshBasicMaterial({
				color: '#ff2255',
				transparent: true,
				opacity: 0.75,
				side: THREE.DoubleSide
			});
			warnRing = new THREE.Mesh(this.warnRingGeo, warnMat);
			warnRing.rotation.x = -Math.PI / 2;
			warnRing.position.set(b.x, b.targetStopY + 0.08, b.z);
			warnRing.scale.set(Math.max(1, b.sx * 0.35), Math.max(1, b.sz * 0.35), 1);
			warnRing.visible = false;
			this.group.add(warnRing);
		}
		this.dynMeshes.set(b.id, { mesh, wire, wireMat, fillMat, warnRing, warnMat });
	}

	update(
		dt: number,
		actor: PurgeActorProbe,
		buildMode: boolean
	): {
		newlyDissolved: number[];
		crushed: boolean;
		inVoidHazard: boolean;
		waveAdvanced: boolean;
		riderCarry: { dx: number; dy: number; dz: number };
		hitDynamicJumpPad: boolean;
		cameraShake: number;
	} {
		this.clockSec += dt;
		if (buildMode) {
			this.voidPlane.visible = false;
			this.chaseWall.visible = false;
			if (this.ringMesh) this.ringMesh.visible = false;
			for (const e of this.dynMeshes.values()) {
				e.mesh.visible = false;
				e.wire.visible = false;
				if (e.warnRing) e.warnRing.visible = false;
			}
			for (const m of this.glitchMeshes.values()) m.visible = false;
			for (const s of this.sectorMeshes.values()) s.mesh.visible = false;
			for (const mt of this.meteorMeshes.values()) {
				mt.meteorMesh.visible = false;
				mt.ringMesh.visible = false;
			}
			return {
				newlyDissolved: [],
				crushed: false,
				inVoidHazard: false,
				waveAdvanced: false,
				riderCarry: { dx: 0, dy: 0, dz: 0 },
				hitDynamicJumpPad: false,
				cameraShake: 0
			};
		}

		const res = this.sim.step(dt, actor, { purgeActive: this.rules.purge });

		// Spawn / remove procedural dynamic blocks
		for (const b of res.spawnedProcedural) {
			this.ensureDynMesh(b);
		}
		for (const id of res.recycledIds) {
			const e = this.dynMeshes.get(id);
			if (e) {
				this.group.remove(e.mesh, e.wire);
				if (e.warnRing) this.group.remove(e.warnRing);
				e.fillMat.dispose();
				e.wireMat.dispose();
				e.warnMat?.dispose();
				this.dynMeshes.delete(id);
			}
		}

		// Update dynamic block transforms, crumble jitter & falling shadow warnings
		const blocks = this.sim.getDynamicBlocks();
		for (let i = 0; i < blocks.length; i++) {
			const b = blocks[i];
			const e = this.dynMeshes.get(b.id);
			if (!e) continue;
			if (b.fallen) {
				e.mesh.visible = false;
				e.wire.visible = false;
				if (e.warnRing) e.warnRing.visible = false;
				continue;
			}
			e.mesh.visible = true;
			e.wire.visible = true;
			const jitterX = b.behavior === 'crumble' && b.triggered ? Math.sin(this.clockSec * 52 + i) * 0.12 : 0;
			const jitterZ = b.behavior === 'crumble' && b.triggered ? Math.cos(this.clockSec * 48 + i) * 0.12 : 0;
			e.mesh.position.set(b.x + jitterX, b.y + b.sy * 0.5, b.z + jitterZ);
			e.wire.position.copy(e.mesh.position);
			if (b.behavior === 'crumble' && b.triggered) {
				e.wireMat.color.setHex(0xff3355);
			}
			if (e.warnRing && e.warnMat) {
				const showWarn = b.behavior === 'falling' && b.triggered && b.y > b.targetStopY + 0.15;
				e.warnRing.visible = showWarn;
				if (showWarn) {
					e.warnMat.opacity = 0.45 + 0.4 * Math.abs(Math.sin(this.clockSec * 12));
				}
			}
		}

		// Software Glitch flickering overlays on static blocks about to vanish
		const glitchSet = new Set(this.sim.getGlitchingIndices());
		for (const idx of res.newlyGlitching) {
			const obj = this.map.objects[idx];
			if (!obj || this.glitchMeshes.has(idx)) continue;
			const mat = new THREE.LineBasicMaterial({ color: '#ff2255' });
			const wire = new THREE.LineSegments(this.unitEdgesGeo, mat);
			wire.scale.set(obj.sx + 0.14, obj.sy + 0.14, obj.sz + 0.14);
			wire.position.set(obj.x, obj.y + obj.sy * 0.5, obj.z);
			wire.rotation.y = obj.ry ?? 0;
			this.group.add(wire);
			this.glitchMeshes.set(idx, wire);
		}
		for (const [idx, wire] of this.glitchMeshes.entries()) {
			if (!glitchSet.has(idx)) {
				this.group.remove(wire);
				(wire.material as THREE.Material).dispose();
				this.glitchMeshes.delete(idx);
				continue;
			}
			const obj = this.map.objects[idx];
			if (!obj) continue;
			wire.visible = Math.sin(this.clockSec * 38 + idx) > -0.3;
			wire.position.set(
				obj.x + Math.sin(this.clockSec * 45 + idx) * 0.15,
				obj.y + obj.sy * 0.5,
				obj.z + Math.cos(this.clockSec * 41 + idx) * 0.15
			);
			(wire.material as THREE.LineBasicMaterial).color.setHex(
				Math.floor(this.clockSec * 14 + idx) % 2 === 0 ? 0xff2255 : 0x00f0ff
			);
		}

		const hud = this.sim.getHudState(this.rules.purge);
		const cx = (this.map.bounds.minX + this.map.bounds.maxX) * 0.5;
		const cz = (this.map.bounds.minZ + this.map.bounds.maxZ) * 0.5;

		// Safe ring wall (Glitch Collapse: ring | both)
		if (this.ringMesh) {
			const showRing = this.rules.purge && hud.variant === 'glitch' && (hud.collapseStyle === 'ring' || hud.collapseStyle === 'both');
			this.ringMesh.visible = showRing;
			if (showRing) {
				this.ringMesh.position.set(cx, 5.5, cz);
				this.ringMesh.scale.set(hud.safeRadius, 1, hud.safeRadius);
			}
		}

		// Sector glitch zones
		const sectors = this.sim.getSectors();
		const activeSectorIds = new Set(sectors.map((s) => s.id));
		for (const [sid, entry] of this.sectorMeshes.entries()) {
			if (!activeSectorIds.has(sid)) {
				this.group.remove(entry.mesh);
				entry.mat.dispose();
				this.sectorMeshes.delete(sid);
			}
		}
		for (let i = 0; i < sectors.length; i++) {
			const sec = sectors[i];
			let entry = this.sectorMeshes.get(sec.id);
			if (!entry) {
				const mat = new THREE.LineBasicMaterial({ color: '#ff9e00' });
				const mesh = new THREE.LineSegments(this.sectorEdgesGeo, mat);
				mesh.position.set(sec.x, sec.y + 3, sec.z);
				mesh.scale.set(sec.radius, 6, sec.radius);
				this.group.add(mesh);
				entry = { mesh, mat };
				this.sectorMeshes.set(sec.id, entry);
			}
			entry.mesh.visible = this.rules.purge && hud.variant === 'glitch';
			if (sec.active) {
				entry.mat.color.setHex(0xff1e4d);
			} else {
				entry.mesh.visible = entry.mesh.visible && Math.sin(this.clockSec * 14) > -0.4;
			}
		}

		// Rising Digital Collapse Void Plane (Escape variant)
		this.voidPlane.visible = this.rules.purge && hud.variant === 'escape';
		if (this.voidPlane.visible) {
			this.voidPlane.position.set(cx, hud.voidY, cz);
		}

		// Horizontal Pyroclastic Doom Wall & Data Meteors (Dino-Run variant)
		const isDino = this.rules.purge && hud.variant === 'dino-run';
		this.chaseWall.visible = isDino;
		if (isDino) {
			this.chaseWall.position.set(actor.x, 0, this.sim.getChaseZ());
			this.chaseWallMat.opacity = 0.36 + 0.14 * Math.sin(this.clockSec * 9);
		}

		const meteors = this.sim.getMeteors();
		const activeMetIds = new Set(meteors.map((m) => m.id));
		for (const [mid, mv] of this.meteorMeshes.entries()) {
			if (!activeMetIds.has(mid)) {
				this.group.remove(mv.meteorMesh, mv.ringMesh);
				mv.meteorMat.dispose();
				mv.ringMat.dispose();
				this.meteorMeshes.delete(mid);
			}
		}
		for (let i = 0; i < meteors.length; i++) {
			const mt = meteors[i];
			let mv = this.meteorMeshes.get(mt.id);
			if (!mv) {
				const meteorMat = new THREE.MeshBasicMaterial({ color: '#ff5500' });
				const meteorMesh = new THREE.Mesh(this.meteorGeo, meteorMat);
				const ringMat = new THREE.MeshBasicMaterial({
					color: '#ff2200',
					transparent: true,
					opacity: 0.78,
					side: THREE.DoubleSide
				});
				const ringMesh = new THREE.Mesh(this.warnRingGeo, ringMat);
				ringMesh.rotation.x = -Math.PI / 2;
				this.group.add(meteorMesh, ringMesh);
				mv = { meteorMesh, meteorMat, ringMesh, ringMat };
				this.meteorMeshes.set(mt.id, mv);
			}
			mv.ringMesh.visible = isDino;
			mv.ringMesh.position.set(mt.targetX, mt.targetY + 0.08, mt.targetZ);
			if (!mt.impacted) {
				const ringScale = mt.radius * (0.55 + 0.35 * Math.sin(this.clockSec * 14));
				mv.ringMesh.scale.set(ringScale, ringScale, 1);
				mv.meteorMesh.visible = isDino && mt.warnTimer <= 0.1;
				mv.meteorMesh.position.set(mt.x, mt.y, mt.z);
				mv.meteorMesh.rotation.x += dt * 7;
				mv.meteorMesh.rotation.y += dt * 5;
			} else {
				const shock = 1 + mt.impactAge * 3.5;
				mv.ringMesh.scale.set(mt.radius * shock, mt.radius * shock, 1);
				mv.ringMat.opacity = Math.max(0, 0.78 * (1 - mt.impactAge / 0.75));
				mv.meteorMesh.visible = false;
			}
		}

		return {
			newlyDissolved: res.newlyDissolved,
			crushed: res.crushed,
			inVoidHazard: res.inVoidHazard,
			waveAdvanced: res.waveAdvanced,
			riderCarry: res.riderCarry,
			hitDynamicJumpPad: res.hitDynamicJumpPad,
			cameraShake: this.sim.getCameraShake()
		};
	}

	getDynamicObstacles(): BoxObstacle[] {
		return this.sim.getDynamicObstacles();
	}

	getDissolvedIndices(): Set<number> {
		return this.sim.getDissolvedIndices();
	}

	getHudState(active: boolean, actorZ = 0): PurgeHudState {
		return this.sim.getHudState(active, actorZ);
	}

	dispose(): void {
		this.clearTransientVisuals();
		this.unitBoxGeo.dispose();
		this.unitEdgesGeo.dispose();
		this.warnRingGeo.dispose();
		this.sectorEdgesGeo.dispose();
		this.meteorGeo.dispose();
		this.ringMat.dispose();
		this.voidMat.dispose();
		this.chaseWallMat.dispose();
		this.chaseWallWireMat.dispose();
		this.ringMesh?.geometry.dispose();
		this.voidPlane.geometry.dispose();
		for (const ch of this.chaseWall.children) {
			if (ch instanceof THREE.Mesh || ch instanceof THREE.LineSegments) {
				ch.geometry.dispose();
			}
		}
		this.scene.remove(this.group);
	}
}
