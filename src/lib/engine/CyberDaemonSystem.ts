import * as THREE from 'three';
import type { DaemonClass } from '$lib/types';
import { parseBotScript, type BotScriptProgram } from './BotScriptEngine';
import {
	createDaemonAgent,
	getTelemetryColor,
	stepDaemonAgent,
	type DaemonAgentState,
	type SessionFootprintNode
} from './CyberDaemonMath';

interface DaemonVisualEntry {
	agent: DaemonAgentState;
	group: THREE.Group;
	coreMat: THREE.MeshBasicMaterial;
	accentMat: THREE.MeshBasicMaterial;
	edgeMat: THREE.LineBasicMaterial;
	rings: THREE.Mesh[];
	scanBeam?: THREE.Mesh;
	orbitGroup?: THREE.Group;
	swarmMembers?: THREE.Mesh[];
	leftArm: THREE.Mesh;
	rightArm: THREE.Mesh;
	leftLeg: THREE.Mesh;
	rightLeg: THREE.Mesh;
	stridePhase: number;
	floorHalo?: THREE.Mesh;
	badgeSprite?: THREE.Sprite;
	badgeTex?: THREE.Texture;
	badgeMat?: THREE.SpriteMaterial;
}

interface FootprintVisual {
	node: SessionFootprintNode;
	mesh: THREE.Mesh;
	mat: THREE.MeshBasicMaterial;
}

const MAX_FOOTPRINTS = 12;

/**
 * 3D Event-Driven Humanoid AI-Bot Ecosystem & Companion Drone Renderer:
 * - Renders sleek obsidian-armored neon-edged humanoid Program avatars (`crawler-guide`,
 *   `garbage-collector`, `firewall-guard`, `data-runner`, `cron-swarm`) with articulated walk cycles.
 * - Attaches each class's signature orbiting companion drone (Guide orb+rings, 6-pyramid Cron swarm,
 *   GC octahedron scanner, Firewall shield emitter, Runner twin speed-wing drones).
 * - Leaves fading Session Footprints behind walking User that GC bots pursue & clear.
 * - Evaluates center-screen gaze/hover PID telemetry + `[E]` handshake Ping action.
 */
export class CyberDaemonSystem {
	readonly group = new THREE.Group();
	private scene: THREE.Scene;
	private entries: DaemonVisualEntry[] = [];
	private footprints: FootprintVisual[] = [];
	private fpSeq = 0;
	private pidSeq = 4090;
	private fpCooldown = 0;
	private lastFootX = 0;
	private lastFootZ = 0;
	private lastUserYaw = 0;
	private hoveredAgent: DaemonAgentState | null = null;
	private maxDaemons = 4;
	private guideLine: THREE.Line;
	private guideLineGeo: THREE.BufferGeometry;
	private guideLineMat: THREE.LineBasicMaterial;
	private activeGuideTarget: { agentId: string; x: number; z: number; label: string } | null = null;

	// Shared obsidian armor + humanoid rig geometries
	private armorMat = new THREE.MeshStandardMaterial({
		color: 0x091322,
		roughness: 0.24,
		metalness: 0.85
	});
	private torsoGeo = new THREE.BoxGeometry(0.62, 0.9, 0.32);
	private torsoEdgesGeo = new THREE.EdgesGeometry(this.torsoGeo);
	private headGeo = new THREE.BoxGeometry(0.38, 0.38, 0.38);
	private headEdgesGeo = new THREE.EdgesGeometry(this.headGeo);
	private visorGeo = new THREE.BoxGeometry(0.32, 0.1, 0.06);
	private coreStripGeo = new THREE.BoxGeometry(0.14, 0.52, 0.36);
	private limbGeo = new THREE.BoxGeometry(0.16, 0.72, 0.16);
	private limbEdgesGeo = new THREE.EdgesGeometry(this.limbGeo);
	private shoulderGeo = new THREE.BoxGeometry(0.86, 0.16, 0.38);

	// Shared companion drone geometries
	private coneGeo = new THREE.ConeGeometry(0.22, 0.65, 4);
	private octGeo = new THREE.OctahedronGeometry(0.28, 0);
	private shieldGeo = new THREE.BoxGeometry(0.68, 0.88, 0.12);
	private sphereGeo = new THREE.SphereGeometry(0.24, 12, 10);
	private ringGeo = new THREE.TorusGeometry(0.46, 0.032, 6, 20);
	private swarmPyraGeo = new THREE.ConeGeometry(0.16, 0.42, 4);
	private scanBeamGeo = new THREE.CylinderGeometry(0.04, 0.38, 0.9, 8, 1, true);
	private fpGeo = new THREE.RingGeometry(0.32, 0.52, 4);

	constructor(scene: THREE.Scene) {
		this.scene = scene;
		this.scene.add(this.group);

		this.guideLineGeo = new THREE.BufferGeometry();
		const initPts = new Float32Array(16 * 3);
		this.guideLineGeo.setAttribute('position', new THREE.BufferAttribute(initPts, 3));
		this.guideLineMat = new THREE.LineBasicMaterial({
			color: '#00f0ff',
			transparent: true,
			opacity: 0.88
		});
		this.guideLine = new THREE.Line(this.guideLineGeo, this.guideLineMat);
		this.guideLine.visible = false;
		this.guideLine.frustumCulled = false;
		this.group.add(this.guideLine);
	}

	setMaxDaemons(limit: number): void {
		this.maxDaemons = Math.max(0, Math.min(20, Math.floor(limit)));
		this.trimToMax();
	}

	getMaxDaemons(): number {
		return this.maxDaemons;
	}

	getDaemonCount(): number {
		return this.entries.length;
	}

	getPrimaryAgent(): DaemonAgentState | null {
		return this.hoveredAgent ?? this.entries[0]?.agent ?? null;
	}

	private trimToMax(): void {
		if (this.maxDaemons === 0) {
			for (let i = this.entries.length - 1; i >= 0; i--) {
				const e = this.entries[i];
				if (e.agent.followUser || e.agent.guideTarget) continue;
				this.disposeEntry(e);
				this.entries.splice(i, 1);
			}
			return;
		}
		for (let i = this.entries.length - 1; i >= 0 && this.entries.length > this.maxDaemons; i--) {
			const e = this.entries[i];
			if (e.agent.followUser || e.agent.guideTarget) continue;
			this.disposeEntry(e);
			this.entries.splice(i, 1);
		}
	}

	setGuideTarget(agentId: string, target: { x: number; z: number; label: string } | null): boolean {
		const found = this.entries.find((e) => e.agent.id === agentId);
		if (!found) return false;
		found.agent.guideTarget = target;
		if (target) {
			found.agent.followUser = false;
			found.agent.script = null;
			this.activeGuideTarget = { agentId, ...target };
		} else if (this.activeGuideTarget?.agentId === agentId) {
			this.activeGuideTarget = null;
			this.guideLine.visible = false;
		}
		return true;
	}

	ensureHelperDroneNear(x: number, y: number, z: number): DaemonAgentState {
		const existing = this.entries.find((e) => e.agent.daemonClass === 'crawler-guide');
		if (existing) {
			existing.agent.x = x;
			existing.agent.y = y;
			existing.agent.z = z;
			existing.agent.homeX = x;
			existing.agent.homeZ = z;
			existing.group.position.set(x, y, z);
			return existing.agent;
		}
		return this.spawnDaemon('crawler-guide', x, y, z, 'osm-helper');
	}

	spawnDaemon(daemonClass: DaemonClass, x: number, y: number, z: number, sectorKey?: string): DaemonAgentState {
		this.pidSeq += 3;
		const id = `dmn-${daemonClass}-${this.pidSeq}`;
		const spawnY = daemonClass === 'crawler-guide' || daemonClass === 'cron-swarm' ? Math.max(0, y > 1.5 && y < 2.2 ? 0 : y) : y;
		const agent = createDaemonAgent(id, this.pidSeq, daemonClass, x, spawnY, z);
		if (sectorKey) agent.sectorKey = sectorKey;

		const group = new THREE.Group();
		group.position.set(x, spawnY, z);

		const coreMat = new THREE.MeshBasicMaterial({ color: '#00f0ff', wireframe: false });
		const accentMat = new THREE.MeshBasicMaterial({
			color: '#00f0ff',
			transparent: true,
			opacity: 0.72,
			side: THREE.DoubleSide
		});
		const edgeMat = new THREE.LineBasicMaterial({ color: '#00f0ff', transparent: true, opacity: 0.88 });

		// --- Humanoid AI-Bot Rig ---
		const torso = new THREE.Mesh(this.torsoGeo, this.armorMat);
		torso.position.y = 1.18;
		const torsoEdges = new THREE.LineSegments(this.torsoEdgesGeo, edgeMat);
		torso.add(torsoEdges);

		const coreStrip = new THREE.Mesh(this.coreStripGeo, coreMat);
		torso.add(coreStrip);

		const head = new THREE.Mesh(this.headGeo, this.armorMat);
		head.position.y = 1.9;
		const headEdges = new THREE.LineSegments(this.headEdgesGeo, edgeMat);
		head.add(headEdges);

		const visor = new THREE.Mesh(this.visorGeo, coreMat);
		visor.position.set(0, 0.03, -0.18);
		head.add(visor);

		const leftArm = new THREE.Mesh(this.limbGeo, this.armorMat);
		leftArm.position.set(-0.44, 1.18, 0);
		leftArm.add(new THREE.LineSegments(this.limbEdgesGeo, edgeMat));

		const rightArm = new THREE.Mesh(this.limbGeo, this.armorMat);
		rightArm.position.set(0.44, 1.18, 0);
		rightArm.add(new THREE.LineSegments(this.limbEdgesGeo, edgeMat));

		const leftLeg = new THREE.Mesh(this.limbGeo, this.armorMat);
		leftLeg.position.set(-0.18, 0.37, 0);
		leftLeg.add(new THREE.LineSegments(this.limbEdgesGeo, edgeMat));

		const rightLeg = new THREE.Mesh(this.limbGeo, this.armorMat);
		rightLeg.position.set(0.18, 0.37, 0);
		rightLeg.add(new THREE.LineSegments(this.limbEdgesGeo, edgeMat));

		group.add(torso, head, leftArm, rightArm, leftLeg, rightLeg);

		if (daemonClass === 'firewall-guard') {
			const shoulder = new THREE.Mesh(this.shoulderGeo, this.armorMat);
			shoulder.position.y = 1.62;
			group.add(shoulder);
		}

		// --- Class-Specific Orbiting Companion Drone ---
		const rings: THREE.Mesh[] = [];
		const orbitGroup = new THREE.Group();
		orbitGroup.position.set(0, 2.05, 0);
		group.add(orbitGroup);

		let scanBeam: THREE.Mesh | undefined;
		let swarmMembers: THREE.Mesh[] | undefined;

		if (daemonClass === 'crawler-guide') {
			// Classic floating Guide Sphere + twin spinning gyro rings orbiting around the humanoid Guide
			const droneAnchor = new THREE.Group();
			droneAnchor.position.set(1.05, 0.15, 0);
			const core = new THREE.Mesh(this.sphereGeo, coreMat);
			const r1 = new THREE.Mesh(this.ringGeo, accentMat);
			r1.rotation.x = Math.PI / 3;
			const r2 = new THREE.Mesh(this.ringGeo, accentMat);
			r2.rotation.y = Math.PI / 3;
			r2.scale.setScalar(1.24);
			droneAnchor.add(core, r1, r2);
			orbitGroup.add(droneAnchor);
			rings.push(r1, r2);
		} else if (daemonClass === 'cron-swarm') {
			// 6 micro-pyramids orbiting helically around the humanoid Cron controller
			swarmMembers = [];
			for (let s = 0; s < 6; s++) {
				const p = new THREE.Mesh(this.swarmPyraGeo, coreMat);
				const a = (s / 6) * Math.PI * 2;
				p.position.set(Math.cos(a) * 1.15, Math.sin(a * 2) * 0.28, Math.sin(a) * 1.15);
				orbitGroup.add(p);
				swarmMembers.push(p);
			}
		} else if (daemonClass === 'garbage-collector') {
			// Hovering Octahedron Scanner Drone beside shoulder + purge scan cone
			const droneAnchor = new THREE.Group();
			droneAnchor.position.set(-0.92, 0.12, -0.2);
			const oct = new THREE.Mesh(this.octGeo, coreMat);
			const cone = new THREE.Mesh(this.scanBeamGeo, accentMat);
			cone.position.y = -0.55;
			droneAnchor.add(oct, cone);
			orbitGroup.add(droneAnchor);
			scanBeam = cone;
		} else if (daemonClass === 'firewall-guard') {
			// Floating shield emitter in front + overhead security scan visor ring
			const shield = new THREE.Mesh(this.shieldGeo, accentMat);
			shield.position.set(0, 1.25, -0.62);
			const visorRing = new THREE.Mesh(this.ringGeo, accentMat);
			visorRing.rotation.x = Math.PI / 2;
			visorRing.scale.setScalar(1.1);
			visorRing.position.set(0, 0.35, 0);
			const beam = new THREE.Mesh(this.scanBeamGeo, accentMat);
			beam.rotation.x = Math.PI / 2;
			beam.scale.set(0.85, 3.0, 0.85);
			beam.position.set(0, 1.25, -1.9);
			beam.visible = false;
			group.add(shield, beam);
			orbitGroup.add(visorRing);
			rings.push(visorRing);
			scanBeam = beam;
		} else {
			// Data Runner: orbiting twin speed-chevron wing drones + rear pulse halo
			const leftDrone = new THREE.Mesh(this.coneGeo, coreMat);
			leftDrone.rotation.x = -Math.PI / 2;
			leftDrone.position.set(-0.85, 0.05, 0.35);
			const rightDrone = new THREE.Mesh(this.coneGeo, coreMat);
			rightDrone.rotation.x = -Math.PI / 2;
			rightDrone.position.set(0.85, 0.05, 0.35);
			const speedHalo = new THREE.Mesh(this.ringGeo, accentMat);
			speedHalo.scale.setScalar(0.85);
			speedHalo.position.set(0, -0.65, 0.45);
			orbitGroup.add(leftDrone, rightDrone, speedHalo);
			rings.push(speedHalo);
		}

		// Subtle pulsing floor beacon halo + crisp 3D overhead nameplate
		const floorHalo = new THREE.Mesh(this.fpGeo, accentMat);
		floorHalo.rotation.x = -Math.PI / 2;
		floorHalo.scale.setScalar(2.1);
		floorHalo.position.y = 0.06;
		group.add(floorHalo);

		let badgeSprite: THREE.Sprite | undefined;
		let badgeTex: THREE.Texture | undefined;
		let badgeMat: THREE.SpriteMaterial | undefined;
		if (typeof document !== 'undefined') {
			const canvas = document.createElement('canvas');
			canvas.width = 256;
			canvas.height = 64;
			const ctx = canvas.getContext('2d');
			if (ctx) {
				const roleShort =
					daemonClass === 'crawler-guide'
						? 'REHBER · GUIDE'
						: daemonClass === 'garbage-collector'
							? 'GC-BOT · CLEANER'
							: daemonClass === 'firewall-guard'
								? 'MUHAFIZ · SHIELD'
								: daemonClass === 'data-runner'
									? 'KURYE · RUNNER'
									: 'CRON · SWARM';
				ctx.fillStyle = 'rgba(2, 12, 24, 0.82)';
				ctx.strokeStyle = '#00f0ff';
				ctx.lineWidth = 3;
				ctx.fillRect(6, 6, 244, 52);
				ctx.strokeRect(6, 6, 244, 52);
				ctx.fillStyle = '#9ff7ff';
				ctx.font = 'bold 21px monospace';
				ctx.textAlign = 'center';
				ctx.textBaseline = 'middle';
				ctx.fillText(roleShort, 128, 33);
				badgeTex = new THREE.CanvasTexture(canvas);
				badgeMat = new THREE.SpriteMaterial({ map: badgeTex, transparent: true, depthWrite: false });
				badgeSprite = new THREE.Sprite(badgeMat);
				badgeSprite.position.set(0, 2.85, 0);
				badgeSprite.scale.set(3.2, 0.8, 1);
				group.add(badgeSprite);
			}
		}

		this.group.add(group);
		this.entries.push({
			agent,
			group,
			coreMat,
			accentMat,
			edgeMat,
			rings,
			scanBeam,
			orbitGroup,
			swarmMembers,
			leftArm,
			rightArm,
			leftLeg,
			rightLeg,
			stridePhase: (this.pidSeq % 13) * 0.4,
			floorHalo,
			badgeSprite,
			badgeTex,
			badgeMat
		});
		return agent;
	}

	private disposeEntry(e: DaemonVisualEntry): void {
		this.group.remove(e.group);
		e.coreMat.dispose();
		e.accentMat.dispose();
		e.edgeMat.dispose();
		e.badgeMat?.dispose();
		e.badgeTex?.dispose();
	}

	clearDaemons(): void {
		for (let i = 0; i < this.entries.length; i++) {
			this.disposeEntry(this.entries[i]);
		}
		this.entries = [];
		for (let i = 0; i < this.footprints.length; i++) {
			this.group.remove(this.footprints[i].mesh);
			this.footprints[i].mat.dispose();
		}
		this.footprints = [];
		this.hoveredAgent = null;
		this.activeGuideTarget = null;
		this.guideLine.visible = false;
	}

	private recordFootprint(x: number, y: number, z: number): void {
		if (Math.hypot(x - this.lastFootX, z - this.lastFootZ) < 2.2) return;
		this.lastFootX = x;
		this.lastFootZ = z;
		while (this.footprints.length >= MAX_FOOTPRINTS) {
			const oldest = this.footprints.shift();
			if (oldest) {
				this.group.remove(oldest.mesh);
				oldest.mat.dispose();
			}
		}
		this.fpSeq += 1;
		const node: SessionFootprintNode = {
			id: `fp-${this.fpSeq}`,
			x: Math.round(x * 2) / 2,
			y: Math.max(0.05, y + 0.05),
			z: Math.round(z * 2) / 2,
			age: 0
		};
		const mat = new THREE.MeshBasicMaterial({
			color: '#00f0ff',
			transparent: true,
			opacity: 0.45,
			side: THREE.DoubleSide
		});
		const mesh = new THREE.Mesh(this.fpGeo, mat);
		mesh.rotation.x = -Math.PI / 2;
		mesh.position.set(node.x, node.y, node.z);
		this.group.add(mesh);
		this.footprints.push({ node, mesh, mat });
	}

	update(
		dt: number,
		camera: THREE.Camera,
		user: {
			x: number;
			y: number;
			z: number;
			yaw: number;
			speed: number;
			ddosActive: boolean;
			shelterPos?: { x: number; z: number } | null;
			bounds?: { minX: number; maxX: number; minZ: number; maxZ: number } | null;
			sampleGroundY?: (x: number, z: number) => number;
		}
	): {
		hoveredLabel: string | null;
		scriptEvents: Array<{
			agentId: string;
			pid: number;
			event: 'scan' | 'harvest' | 'light' | 'build' | 'guard-pulse' | 'finished';
			buildKind?: 'cube' | 'ramp' | 'bridge';
			x: number;
			y: number;
			z: number;
		}>;
	} {
		const clampedDt = Math.min(dt, 0.05);
		const turnRate = Math.abs(user.yaw - this.lastUserYaw) / Math.max(0.008, clampedDt);
		this.lastUserYaw = user.yaw;

		this.fpCooldown -= clampedDt;
		if (this.maxDaemons > 0 && this.entries.length > 0 && user.speed > 0.6 && this.fpCooldown <= 0) {
			this.fpCooldown = 0.35;
			this.recordFootprint(user.x, Math.max(0, user.y - 1.75), user.z);
		}

		// Age & decay footprints
		for (let i = this.footprints.length - 1; i >= 0; i--) {
			const fv = this.footprints[i];
			fv.node.age += clampedDt;
			const fade = Math.max(0, 1 - fv.node.age / 6.0);
			fv.mat.opacity = 0.45 * fade;
			if (fv.node.age >= 6.0) {
				this.group.remove(fv.mesh);
				fv.mat.dispose();
				this.footprints.splice(i, 1);
			}
		}

		const fpNodes = this.footprints.map((f) => f.node);
		const camPos = camera.position;
		const camDir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
		let bestHover: DaemonAgentState | null = null;
		let bestHoverScore = 0.94; // tight ~20 deg gaze cone so bots never steal [E] from vehicles/buildings
		const scriptEvents: Array<{
			agentId: string;
			pid: number;
			event: 'scan' | 'harvest' | 'light' | 'build' | 'guard-pulse' | 'finished';
			buildKind?: 'cube' | 'ramp' | 'bridge';
			x: number;
			y: number;
			z: number;
		}> = [];

		for (let i = 0; i < this.entries.length; i++) {
			const e = this.entries[i];
			const prevX = e.agent.x;
			const prevZ = e.agent.z;
			const step = stepDaemonAgent(e.agent, clampedDt, {
				userX: user.x,
				userY: user.y,
				userZ: user.z,
				userSpeed: user.speed,
				userTurnRate: turnRate,
				ddosActive: user.ddosActive,
				footprints: fpNodes,
				shelterPos: user.shelterPos,
				bounds: user.bounds,
				sampleGroundY: user.sampleGroundY
			});

			if (step.clearedFootprintId) {
				const idx = this.footprints.findIndex((f) => f.node.id === step.clearedFootprintId);
				if (idx >= 0) {
					this.group.remove(this.footprints[idx].mesh);
					this.footprints[idx].mat.dispose();
					this.footprints.splice(idx, 1);
				}
			}
			if (step.scriptEvent) {
				scriptEvents.push({
					agentId: e.agent.id,
					pid: e.agent.pid,
					event: step.scriptEvent,
					buildKind: step.buildKind,
					x: e.agent.x,
					y: e.agent.y,
					z: e.agent.z
				});
			}

			e.group.position.set(e.agent.x, e.agent.y, e.agent.z);
			e.group.rotation.y = e.agent.yaw;

			const moveSpeed = Math.hypot(e.agent.x - prevX, e.agent.z - prevZ) / Math.max(0.008, clampedDt);
			const isMoving = moveSpeed > 0.35;
			if (isMoving) {
				e.stridePhase += clampedDt * Math.min(12, Math.max(4, moveSpeed * 1.4));
			}
			const legSwing = isMoving ? Math.sin(e.stridePhase) * 0.48 : 0;
			const armSwing = isMoving ? Math.sin(e.stridePhase) * 0.36 : Math.sin(e.agent.phase * 2) * 0.05;
			e.leftLeg.rotation.x = legSwing;
			e.rightLeg.rotation.x = -legSwing;
			e.leftArm.rotation.x = -armSwing;
			e.rightArm.rotation.x = armSwing;

			const col = getTelemetryColor(e.agent.state, e.agent.alert);
			e.coreMat.color.set(col);
			e.accentMat.color.set(col);
			e.edgeMat.color.set(col);

			if (e.orbitGroup) {
				const orbSpeed = e.agent.handshakeTimer > 0 ? 4.2 : 1.15;
				if (e.agent.daemonClass === 'crawler-guide' || e.agent.daemonClass === 'garbage-collector') {
					e.orbitGroup.rotation.y += clampedDt * orbSpeed;
					e.orbitGroup.position.y = 2.05 + Math.sin(e.agent.phase * 2.4) * 0.14;
				} else if (e.agent.daemonClass === 'data-runner') {
					e.orbitGroup.position.y = 1.65 + Math.sin(e.agent.phase * 3.8) * 0.12;
				} else {
					e.orbitGroup.position.y = 2.05 + Math.sin(e.agent.phase * 2.1) * 0.16;
				}
			}

			for (let r = 0; r < e.rings.length; r++) {
				e.rings[r].rotation.z += clampedDt * (e.agent.handshakeTimer > 0 ? 9 : 2.1);
				e.rings[r].rotation.x += clampedDt * 0.9;
			}
			if (e.agent.daemonClass === 'firewall-guard' && e.scanBeam) {
				e.scanBeam.visible = e.agent.state === 'SYNC' || e.agent.alert;
			}
			if (e.swarmMembers) {
				for (let s = 0; s < e.swarmMembers.length; s++) {
					const m = e.swarmMembers[s];
					const ang = e.agent.phase * 2.4 + (s / e.swarmMembers.length) * Math.PI * 2;
					const spread = e.agent.state === 'EXECUTE' ? 1.75 : 1.1;
					m.position.set(Math.cos(ang) * spread, Math.sin(ang * 2) * 0.32, Math.sin(ang) * spread);
					m.rotation.y = ang;
				}
			}

			// Gaze / Hover ray + generous proximity alignment test for effortless PC & touch interaction
			const toBot = new THREE.Vector3(
				e.agent.x - camPos.x,
				e.agent.y + 1.35 - camPos.y,
				e.agent.z - camPos.z
			);
			const dCam = toBot.length();
			const userDist = Math.hypot(e.agent.x - user.x, e.agent.z - user.z);
			if (e.floorHalo) {
				const nearScale = userDist < 8.5 ? 2.4 + Math.sin(e.agent.phase * 5) * 0.25 : 1.75;
				e.floorHalo.scale.setScalar(nearScale);
			}
			if (dCam > 0.6 && dCam < 9.5) {
				toBot.multiplyScalar(1 / dCam);
				const dot = camDir.dot(toBot);
				if (dot > bestHoverScore) {
					bestHoverScore = dot;
					bestHover = e.agent;
				}
			}
		}

		// Update 3D luminous guide path when a bot is guiding user to a POI/waypoint
		if (this.activeGuideTarget) {
			const gt = this.activeGuideTarget;
			const guideEntry = this.entries.find((en) => en.agent.id === gt.agentId);
			const playerDist = Math.hypot(gt.x - user.x, gt.z - user.z);
			if (!guideEntry || playerDist < 4.5) {
				if (guideEntry) guideEntry.agent.guideTarget = null;
				this.activeGuideTarget = null;
				this.guideLine.visible = false;
			} else {
				const posAttr = this.guideLineGeo.getAttribute('position') as THREE.BufferAttribute;
				const segs = posAttr.count - 1;
				for (let s = 0; s <= segs; s++) {
					const t = s / segs;
					const px = user.x + (gt.x - user.x) * t;
					const pz = user.z + (gt.z - user.z) * t;
					const gy = user.sampleGroundY ? user.sampleGroundY(px, pz) : Math.max(0, user.y - 1.5);
					const archLift = Math.sin(t * Math.PI) * 1.6;
					posAttr.setXYZ(s, px, gy + 1.45 + archLift, pz);
				}
				posAttr.needsUpdate = true;
				this.guideLine.visible = true;
			}
		}

		this.hoveredAgent = bestHover;
		const hoveredLabel = bestHover
			? `PID:${bestHover.pid} | ${bestHover.daemonClass.toUpperCase()} | ${bestHover.statusLabel}`
			: null;
		return { hoveredLabel, scriptEvents };
	}

	/**
	 * Dynamically keeps surrounding 32x32m infinite sectors populated with living Daemons
	 * across both macro-biomes and arch-world sectors, culling distant agents (>95m).
	 */
	syncSectorPopulation(
		userX: number,
		userZ: number,
		seed: number,
		sampleGroundY: (x: number, z: number) => number,
		sampleBiome: (x: number, z: number) => string
	): void {
		const sectorSize = 48;
		const ucx = Math.floor((userX + 24) / sectorSize);
		const ucz = Math.floor((userZ + 24) / sectorSize);

		// Cull distant dynamic sector bots (> 75m)
		for (let i = this.entries.length - 1; i >= 0; i--) {
			const e = this.entries[i];
			if (!e.agent.sectorKey || e.agent.followUser || e.agent.guideTarget) continue;
			if (Math.hypot(e.agent.x - userX, e.agent.z - userZ) > 75) {
				this.disposeEntry(e);
				this.entries.splice(i, 1);
			}
		}
		this.trimToMax();
		if (this.entries.length >= this.maxDaemons) return;

		const activeSectorKeys = new Set<string>();
		for (let i = 0; i < this.entries.length; i++) {
			const sk = this.entries[i].agent.sectorKey;
			if (sk) activeSectorKeys.add(sk);
		}

		for (let dz = -1; dz <= 1 && this.entries.length < this.maxDaemons; dz++) {
			for (let dx = -1; dx <= 1 && this.entries.length < this.maxDaemons; dx++) {
				const cx = ucx + dx;
				const cz = ucz + dz;
				if (cx === 0 && cz === 0) continue; // plaza already holds curated starter bots
				const key = `${cx},${cz}`;
				if (activeSectorKeys.has(key)) continue;

				const sx = cx * sectorSize + (((seed + cx * 37 + cz * 91) & 7) - 3.5) * 1.5;
				const sz = cz * sectorSize + (((seed + cx * 53 + cz * 17) & 7) - 3.5) * 1.5;
				const biome = sampleBiome(sx, sz);
				const gy = sampleGroundY(sx, sz);
				let cls: DaemonClass;
				if (biome === 'blackout-sector' || biome === 'quarantine' || biome === 'slums') {
					cls = Math.abs(cx + cz) % 2 === 0 ? 'firewall-guard' : 'garbage-collector';
				} else if (biome === 'energy-plains' || biome === 'heap-waste') {
					cls = Math.abs(cx) % 2 === 0 ? 'garbage-collector' : 'data-runner';
				} else if (biome === 'outpost-village' || biome === 'apartments') {
					cls = Math.abs(cx + cz) % 2 === 0 ? 'crawler-guide' : 'cron-swarm';
				} else if (biome === 'core-monoliths') {
					cls = 'data-runner';
				} else {
					const pick = Math.abs(cx * 3 + cz * 5) % 4;
					cls =
						pick === 0
							? 'crawler-guide'
							: pick === 1
								? 'data-runner'
								: pick === 2
									? 'garbage-collector'
									: 'cron-swarm';
				}
				this.spawnDaemon(cls, sx, gy, sz, key);
				activeSectorKeys.add(key);
			}
		}
	}

	getHoveredAgent(): DaemonAgentState | null {
		return this.hoveredAgent;
	}

	getAgentById(id: string): DaemonAgentState | null {
		const found = this.entries.find((e) => e.agent.id === id);
		return found ? found.agent : null;
	}

	toggleFollow(id: string): boolean {
		const found = this.entries.find((e) => e.agent.id === id);
		if (!found) return false;
		found.agent.followUser = !found.agent.followUser;
		return Boolean(found.agent.followUser);
	}

	setAgentScript(
		id: string,
		rawScript: string,
		playerPos: { x: number; z: number }
	): { ok: boolean; program?: BotScriptProgram; error?: string } {
		const found = this.entries.find((e) => e.agent.id === id);
		if (!found) return { ok: false, error: 'Daemon not found' };
		const parsed = parseBotScript(rawScript, { playerX: playerPos.x, playerZ: playerPos.z });
		if (!parsed.ok || !parsed.program) {
			return { ok: false, error: parsed.error ?? 'Invalid script' };
		}
		found.agent.script = parsed.program;
		found.agent.followUser = false;
		found.agent.statusLabel = parsed.program.lastStepLabel;
		return { ok: true, program: parsed.program };
	}

	stopAgentScript(id: string): boolean {
		const found = this.entries.find((e) => e.agent.id === id);
		if (!found) return false;
		found.agent.script = null;
		found.agent.statusLabel = 'STANDBY';
		return true;
	}

	findAgentByTarget(target: string): DaemonAgentState | null {
		const clean = target.trim().toLowerCase();
		if (!clean) return this.hoveredAgent ?? this.entries[0]?.agent ?? null;
		const byExact = this.entries.find((e) => e.agent.id.toLowerCase() === clean);
		if (byExact) return byExact.agent;
		const asNum = Number(clean);
		if (Number.isFinite(asNum)) {
			const byPid = this.entries.find((e) => e.agent.pid === asNum);
			if (byPid) return byPid.agent;
		}
		const byClass = this.entries.find((e) => e.agent.daemonClass.toLowerCase().includes(clean));
		return byClass ? byClass.agent : null;
	}

	pingHovered(): { ok: boolean; agent?: DaemonAgentState; message?: string } {
		if (!this.hoveredAgent) return { ok: false };
		const a = this.hoveredAgent;
		a.handshakeTimer = 1.1;
		a.state = 'SYNC';
		const msg =
			a.daemonClass === 'crawler-guide'
				? `[PID:${a.pid}] CRAWLER: Cyber-OS Grid nominal. Firewall shelters deflect DDoS storms.`
				: a.daemonClass === 'garbage-collector'
					? `[PID:${a.pid}] GC-BOT: Purged ${a.cleanedCount} transient footprint block(s).`
					: a.daemonClass === 'firewall-guard'
						? `[PID:${a.pid}] FIREWALL: External Session Access -> ${a.alert ? 'THROTTLED' : 'GUEST / ROOT VERIFIED'}`
						: a.daemonClass === 'data-runner'
							? `[PID:${a.pid}] RUNNER: SYN/ACK Handshake OK (12.4 Gbps PCB link).`
							: `[PID:${a.pid}] CRON SWARM: Scheduled beacon telemetry synchronized.`;
		return { ok: true, agent: a, message: msg };
	}

	dispose(): void {
		this.clearDaemons();
		this.guideLineGeo.dispose();
		this.guideLineMat.dispose();
		this.armorMat.dispose();
		this.torsoGeo.dispose();
		this.torsoEdgesGeo.dispose();
		this.headGeo.dispose();
		this.headEdgesGeo.dispose();
		this.visorGeo.dispose();
		this.coreStripGeo.dispose();
		this.limbGeo.dispose();
		this.limbEdgesGeo.dispose();
		this.shoulderGeo.dispose();
		this.coneGeo.dispose();
		this.octGeo.dispose();
		this.shieldGeo.dispose();
		this.sphereGeo.dispose();
		this.ringGeo.dispose();
		this.swarmPyraGeo.dispose();
		this.scanBeamGeo.dispose();
		this.fpGeo.dispose();
		this.scene.remove(this.group);
	}
}
