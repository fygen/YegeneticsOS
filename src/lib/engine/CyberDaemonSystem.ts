import * as THREE from 'three';
import type { DaemonClass } from '$lib/types';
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
	rings: THREE.Mesh[];
	scanBeam?: THREE.Mesh;
	swarmMembers?: THREE.Mesh[];
}

interface FootprintVisual {
	node: SessionFootprintNode;
	mesh: THREE.Mesh;
	mat: THREE.MeshBasicMaterial;
}

const MAX_FOOTPRINTS = 24;

/**
 * 3D Event-Driven Daemon AI Ecosystem & External User Sensory Renderer:
 * - Renders 5 distinct low-poly Daemon geometries (`data-runner`, `garbage-collector`,
 *   `firewall-guard`, `crawler-guide`, `cron-swarm`).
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

	// Shared base geometries
	private coneGeo = new THREE.ConeGeometry(0.45, 1.35, 4);
	private octGeo = new THREE.OctahedronGeometry(0.62, 0);
	private shieldGeo = new THREE.BoxGeometry(0.95, 1.35, 0.35);
	private sphereGeo = new THREE.SphereGeometry(0.46, 12, 10);
	private ringGeo = new THREE.TorusGeometry(0.75, 0.045, 6, 20);
	private swarmPyraGeo = new THREE.ConeGeometry(0.24, 0.56, 4);
	private scanBeamGeo = new THREE.CylinderGeometry(0.05, 0.45, 1.0, 8, 1, true);
	private fpGeo = new THREE.RingGeometry(0.32, 0.52, 4);

	constructor(scene: THREE.Scene) {
		this.scene = scene;
		this.scene.add(this.group);
	}

	spawnDaemon(daemonClass: DaemonClass, x: number, y: number, z: number): DaemonAgentState {
		this.pidSeq += 3;
		const id = `dmn-${daemonClass}-${this.pidSeq}`;
		const agent = createDaemonAgent(id, this.pidSeq, daemonClass, x, y, z);

		const group = new THREE.Group();
		group.position.set(x, y, z);

		const coreMat = new THREE.MeshBasicMaterial({ color: '#00f0ff', wireframe: false });
		const accentMat = new THREE.MeshBasicMaterial({
			color: '#00f0ff',
			transparent: true,
			opacity: 0.72,
			side: THREE.DoubleSide
		});
		const rings: THREE.Mesh[] = [];
		let scanBeam: THREE.Mesh | undefined;
		let swarmMembers: THREE.Mesh[] | undefined;

		if (daemonClass === 'data-runner') {
			const mesh = new THREE.Mesh(this.coneGeo, coreMat);
			mesh.rotation.x = -Math.PI / 2;
			mesh.position.y = 0.65;
			const tail = new THREE.Mesh(this.ringGeo, accentMat);
			tail.scale.setScalar(0.55);
			tail.position.set(0, 0.65, 0.55);
			group.add(mesh, tail);
		} else if (daemonClass === 'garbage-collector') {
			const body = new THREE.Mesh(this.octGeo, coreMat);
			body.position.y = 1.25;
			const cone = new THREE.Mesh(this.scanBeamGeo, accentMat);
			cone.scale.set(1.2, 1.0, 1.2);
			cone.position.y = 0.55;
			group.add(body, cone);
			scanBeam = cone;
		} else if (daemonClass === 'firewall-guard') {
			const body = new THREE.Mesh(this.shieldGeo, coreMat);
			body.position.y = 1.1;
			const visor = new THREE.Mesh(this.ringGeo, accentMat);
			visor.rotation.x = Math.PI / 2;
			visor.position.y = 1.95;
			const beam = new THREE.Mesh(this.scanBeamGeo, accentMat);
			beam.rotation.x = Math.PI / 2;
			beam.scale.set(0.8, 3.2, 0.8);
			beam.position.set(0, 1.15, -1.9);
			beam.visible = false;
			group.add(body, visor, beam);
			rings.push(visor);
			scanBeam = beam;
		} else if (daemonClass === 'crawler-guide') {
			const core = new THREE.Mesh(this.sphereGeo, coreMat);
			const r1 = new THREE.Mesh(this.ringGeo, accentMat);
			r1.rotation.x = Math.PI / 3;
			const r2 = new THREE.Mesh(this.ringGeo, accentMat);
			r2.rotation.y = Math.PI / 3;
			r2.scale.setScalar(1.22);
			group.add(core, r1, r2);
			rings.push(r1, r2);
		} else {
			// Cron Swarm: 6 micro-pyramids flying in coherent orbit
			swarmMembers = [];
			for (let s = 0; s < 6; s++) {
				const p = new THREE.Mesh(this.swarmPyraGeo, coreMat);
				const a = (s / 6) * Math.PI * 2;
				p.position.set(Math.cos(a) * 1.1, Math.sin(a * 2) * 0.25, Math.sin(a) * 1.1);
				group.add(p);
				swarmMembers.push(p);
			}
		}

		this.group.add(group);
		this.entries.push({ agent, group, coreMat, accentMat, rings, scanBeam, swarmMembers });
		return agent;
	}

	clearDaemons(): void {
		for (let i = 0; i < this.entries.length; i++) {
			const e = this.entries[i];
			this.group.remove(e.group);
			e.coreMat.dispose();
			e.accentMat.dispose();
		}
		this.entries = [];
		for (let i = 0; i < this.footprints.length; i++) {
			this.group.remove(this.footprints[i].mesh);
			this.footprints[i].mat.dispose();
		}
		this.footprints = [];
		this.hoveredAgent = null;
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
		}
	): { hoveredLabel: string | null } {
		const clampedDt = Math.min(dt, 0.05);
		const turnRate = Math.abs(user.yaw - this.lastUserYaw) / Math.max(0.008, clampedDt);
		this.lastUserYaw = user.yaw;

		this.fpCooldown -= clampedDt;
		if (user.speed > 0.6 && this.fpCooldown <= 0) {
			this.fpCooldown = 0.25;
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
		let bestHoverScore = 0.94; // cos threshold (~20 deg cone)

		for (let i = 0; i < this.entries.length; i++) {
			const e = this.entries[i];
			const step = stepDaemonAgent(e.agent, clampedDt, {
				userX: user.x,
				userY: user.y,
				userZ: user.z,
				userSpeed: user.speed,
				userTurnRate: turnRate,
				ddosActive: user.ddosActive,
				footprints: fpNodes,
				shelterPos: user.shelterPos,
				bounds: user.bounds
			});

			if (step.clearedFootprintId) {
				const idx = this.footprints.findIndex((f) => f.node.id === step.clearedFootprintId);
				if (idx >= 0) {
					this.group.remove(this.footprints[idx].mesh);
					this.footprints[idx].mat.dispose();
					this.footprints.splice(idx, 1);
				}
			}

			e.group.position.set(e.agent.x, e.agent.y, e.agent.z);
			e.group.rotation.y = e.agent.yaw;

			const col = getTelemetryColor(e.agent.state, e.agent.alert);
			e.coreMat.color.set(col);
			e.accentMat.color.set(col);

			for (let r = 0; r < e.rings.length; r++) {
				e.rings[r].rotation.z += clampedDt * (e.agent.handshakeTimer > 0 ? 9 : 1.6);
				e.rings[r].rotation.x += clampedDt * 0.9;
			}
			if (e.agent.daemonClass === 'firewall-guard' && e.scanBeam) {
				e.scanBeam.visible = e.agent.state === 'SYNC' || e.agent.alert;
			}
			if (e.swarmMembers) {
				for (let s = 0; s < e.swarmMembers.length; s++) {
					const m = e.swarmMembers[s];
					const ang = e.agent.phase * 2.4 + (s / e.swarmMembers.length) * Math.PI * 2;
					const spread = e.agent.state === 'EXECUTE' ? 2.1 : 1.05;
					m.position.set(Math.cos(ang) * spread, Math.sin(ang * 2) * 0.35, Math.sin(ang) * spread);
					m.rotation.y = ang;
				}
			}

			// Gaze / Hover ray alignment test
			const toBot = new THREE.Vector3(
				e.agent.x - camPos.x,
				e.agent.y + 1.0 - camPos.y,
				e.agent.z - camPos.z
			);
			const dCam = toBot.length();
			if (dCam > 1 && dCam < 28) {
				toBot.multiplyScalar(1 / dCam);
				const dot = camDir.dot(toBot);
				if (dot > bestHoverScore) {
					bestHoverScore = dot;
					bestHover = e.agent;
				}
			}
		}

		this.hoveredAgent = bestHover;
		const hoveredLabel = bestHover
			? `PID:${bestHover.pid} | ${bestHover.daemonClass.toUpperCase()} | ${bestHover.statusLabel}`
			: null;
		return { hoveredLabel };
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
