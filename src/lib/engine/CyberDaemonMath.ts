import type { DaemonClass, DaemonState } from '../types.ts';
import { stepBotScriptOnAgent, type BotScriptProgram } from './BotScriptEngine.ts';

export type ProximityZone = 'FAR' | 'MID' | 'NEAR';
export type UserIntent = 'OBSERVER' | 'ANOMALY';

export interface SessionFootprintNode {
	id: string;
	x: number;
	y: number;
	z: number;
	age: number;
}

export interface BotGuideTarget {
	x: number;
	z: number;
	label: string;
}

export interface DaemonAgentState {
	id: string;
	pid: number;
	daemonClass: DaemonClass;
	state: DaemonState;
	stateTimer: number;
	alert: boolean;
	x: number;
	y: number;
	z: number;
	homeX: number;
	homeZ: number;
	yaw: number;
	speed: number;
	phase: number;
	cleanedCount: number;
	handshakeTimer: number;
	statusLabel: string;
	followUser?: boolean;
	guideTarget?: BotGuideTarget | null;
	guardRadius?: number;
	sectorKey?: string;
	script?: BotScriptProgram | null;
}

export interface DaemonStepContext {
	userX: number;
	userY: number;
	userZ: number;
	userSpeed: number;
	userTurnRate: number;
	ddosActive: boolean;
	footprints: readonly SessionFootprintNode[];
	shelterPos?: { x: number; z: number } | null;
	bounds?: { minX: number; maxX: number; minZ: number; maxZ: number } | null;
	sampleGroundY?: (x: number, z: number) => number;
}

export function classifyProximity(dist: number): ProximityZone {
	if (dist > 18) return 'FAR';
	if (dist >= 7) return 'MID';
	return 'NEAR';
}

export function classifyUserIntent(speedMs: number, turnRateRad = 0): UserIntent {
	return speedMs > 11.5 || turnRateRad > 5.5 ? 'ANOMALY' : 'OBSERVER';
}

export function getTelemetryColor(state: DaemonState, alert = false): string {
	if (alert) return '#ff3355';
	if (state === 'EXECUTE') return '#ffaa00';
	if (state === 'SYNC') return '#00ff9d';
	return '#00f0ff';
}

export function createDaemonAgent(
	id: string,
	pid: number,
	daemonClass: DaemonClass,
	x: number,
	y: number,
	z: number
): DaemonAgentState {
	return {
		id,
		pid,
		daemonClass,
		state: 'IDLE',
		stateTimer: 0.6,
		alert: false,
		x,
		y,
		z,
		homeX: x,
		homeZ: z,
		yaw: 0,
		speed: 0,
		phase: (pid % 100) * 0.17,
		cleanedCount: 0,
		handshakeTimer: 0,
		statusLabel: 'STANDBY'
	};
}

/**
 * Steps a single event-driven Daemon agent according to its system role,
 * packet weather events, proximity zone, and external User motion intent.
 */
export function stepDaemonAgent(
	agent: DaemonAgentState,
	dt: number,
	ctx: DaemonStepContext
): {
	clearedFootprintId?: string;
	scriptEvent?: 'scan' | 'harvest' | 'light' | 'build' | 'guard-pulse' | 'finished';
	buildKind?: 'cube' | 'ramp' | 'bridge';
} {
	const clampedDt = Math.min(dt, 0.05);
	agent.phase += clampedDt;
	agent.stateTimer = Math.max(0, agent.stateTimer - clampedDt);
	agent.handshakeTimer = Math.max(0, agent.handshakeTimer - clampedDt);

	const dxU = ctx.userX - agent.x;
	const dzU = ctx.userZ - agent.z;
	const distU = Math.hypot(dxU, dzU);
	const zone = classifyProximity(distU);
	const intent = classifyUserIntent(ctx.userSpeed, ctx.userTurnRate);

	let clearedFootprintId: string | undefined;
	let scriptEvent: 'scan' | 'harvest' | 'light' | 'build' | 'guard-pulse' | 'finished' | undefined;
	let buildKind: 'cube' | 'ramp' | 'bridge' | undefined;

	if (agent.script && agent.script.running) {
		const res = stepBotScriptOnAgent(agent, clampedDt, ctx);
		if (res.handled) {
			scriptEvent = res.event;
			buildKind = res.buildKind;
		}
	}

	if (scriptEvent !== undefined || (agent.script && agent.script.running)) {
		// Script controls XY motion this frame; fall through cleanly to bounds + ground snapping
	} else if (agent.daemonClass === 'data-runner') {
		// Follows 90-degree PCB axes; shelters during DDoS; 90-deg crisp sidestep around blocking User
		if (ctx.ddosActive && ctx.shelterPos) {
			agent.state = 'DISPATCH';
			agent.alert = true;
			agent.statusLabel = 'SEEKING FIREWALL';
			const toSX = ctx.shelterPos.x - agent.x;
			const toSZ = ctx.shelterPos.z - agent.z;
			const dS = Math.hypot(toSX, toSZ);
			if (dS > 1.8) {
				agent.yaw = Math.atan2(-toSX, -toSZ);
				agent.speed = 11.5;
				agent.x += (toSX / dS) * agent.speed * clampedDt;
				agent.z += (toSZ / dS) * agent.speed * clampedDt;
			} else {
				agent.state = 'SYNC';
				agent.alert = false;
				agent.speed = 0;
				agent.statusLabel = 'SHELTERED';
			}
		} else {
			agent.alert = false;
			if (zone === 'NEAR' && distU < 4.5) {
				// Sharp 90-degree cardinal sidestep around User
				agent.state = 'EXECUTE';
				agent.statusLabel = '90° REROUTE';
				const stepAngle = Math.round((Math.atan2(-dxU, -dzU) + Math.PI * 0.5) / (Math.PI * 0.5)) * (Math.PI * 0.5);
				agent.yaw = stepAngle;
			} else if (Math.hypot(agent.x - agent.homeX, agent.z - agent.homeZ) > 26) {
				// Tether back into home sector corridor so runners never drift off infinitely
				agent.yaw = Math.atan2(-(agent.homeX - agent.x), -(agent.homeZ - agent.z));
				agent.state = 'DISPATCH';
				agent.statusLabel = 'PATROL RETURN';
			} else if (agent.stateTimer <= 0) {
				const prevCard = Math.round(agent.yaw / (Math.PI * 0.5)) * (Math.PI * 0.5);
				const turnDir = Math.floor(agent.phase * 3) % 2 === 0 ? 1 : -1;
				agent.yaw = prevCard + turnDir * (Math.PI * 0.5);
				agent.state = 'EXECUTE';
				agent.stateTimer = 2.6 + (agent.pid % 4) * 0.6;
				agent.statusLabel = 'PACKET TRANSIT';
			}
			agent.speed = 8.4;
			agent.x += -Math.sin(agent.yaw) * agent.speed * clampedDt;
			agent.z += -Math.cos(agent.yaw) * agent.speed * clampedDt;
		}
	} else if (agent.daemonClass === 'garbage-collector') {
		if (agent.followUser && distU > 3.8 && distU > 0.05) {
			agent.state = 'SYNC';
			agent.alert = false;
			agent.statusLabel = 'ESCORT GC';
			agent.yaw = Math.atan2(-dxU, -dzU);
			agent.x += (dxU / distU) * 5.8 * clampedDt;
			agent.z += (dzU / distU) * 5.8 * clampedDt;
		} else {
			// Seeks nearest non-clinging Session Footprint to purge; keeps polite space around User
			let nearestFp: SessionFootprintNode | null = null;
			let bestFpDist = 26;
			for (let i = 0; i < ctx.footprints.length; i++) {
				const fp = ctx.footprints[i];
				const fpUserDist = Math.hypot(fp.x - ctx.userX, fp.z - ctx.userZ);
				if (fpUserDist < 4.5) continue;
				const d = Math.hypot(fp.x - agent.x, fp.z - agent.z);
				if (d < bestFpDist) {
					bestFpDist = d;
					nearestFp = fp;
				}
			}

			if (distU < 3.4 && distU > 0.05) {
				// Politely step aside to respect External User priority
				agent.state = 'IDLE';
				agent.statusLabel = 'YIELDING TO USER';
				const awayX = -dxU / distU;
				const awayZ = -dzU / distU;
				agent.x += awayX * 3.8 * clampedDt;
				agent.z += awayZ * 3.8 * clampedDt;
			} else if (nearestFp) {
				agent.state = 'EXECUTE';
				agent.alert = false;
				agent.statusLabel = 'PURGING CACHE';
				const tx = nearestFp.x - agent.x;
				const tz = nearestFp.z - agent.z;
				const d = Math.hypot(tx, tz);
				if (d < 1.2) {
					clearedFootprintId = nearestFp.id;
					agent.cleanedCount += 1;
					agent.state = 'SYNC';
					agent.stateTimer = 0.7;
					agent.statusLabel = `GC +${agent.cleanedCount}`;
				} else {
					agent.yaw = Math.atan2(-tx, -tz);
					agent.x += (tx / d) * 4.6 * clampedDt;
					agent.z += (tz / d) * 4.6 * clampedDt;
				}
			} else {
				agent.state = ctx.ddosActive ? 'DISPATCH' : 'IDLE';
				agent.statusLabel = ctx.ddosActive ? 'GRID REPAIR' : 'GC STANDBY';
				const px = agent.homeX + Math.cos(agent.phase * 0.45) * 6.5;
				const pz = agent.homeZ + Math.sin(agent.phase * 0.45) * 6.5;
				agent.x += (px - agent.x) * Math.min(1, clampedDt * 1.6);
				agent.z += (pz - agent.z) * Math.min(1, clampedDt * 1.6);
			}
		}
	} else if (agent.daemonClass === 'firewall-guard') {
		// Patrols perimeter; MID/NEAR scans User; ANOMALY or DDoS triggers RED Alert
		if (ctx.ddosActive || (zone !== 'FAR' && intent === 'ANOMALY')) {
			agent.state = 'EXECUTE';
			agent.alert = true;
			agent.statusLabel = ctx.ddosActive ? 'DDOS DEFENSE' : 'ANOMALY SCAN';
			agent.yaw = Math.atan2(-dxU, -dzU);
		} else if (zone === 'MID' || zone === 'NEAR') {
			agent.state = 'SYNC';
			agent.alert = false;
			agent.statusLabel = 'SCAN OK · USER';
			agent.yaw = Math.atan2(-dxU, -dzU);
		} else {
			agent.state = 'IDLE';
			agent.alert = false;
			agent.statusLabel = 'PERIMETER WATCH';
			const targetX = agent.homeX + Math.cos(agent.phase * 0.35) * 7.5;
			const targetZ = agent.homeZ + Math.sin(agent.phase * 0.35) * 7.5;
			const mx = targetX - agent.x;
			const mz = targetZ - agent.z;
			if (Math.hypot(mx, mz) > 0.1) {
				agent.yaw = Math.atan2(-mx, -mz);
				agent.x += mx * Math.min(1, clampedDt * 1.2);
				agent.z += mz * Math.min(1, clampedDt * 1.2);
			}
		}
	} else if (agent.daemonClass === 'crawler-guide') {
		agent.alert = false;
		if (agent.guideTarget) {
			const gdx = agent.guideTarget.x - agent.x;
			const gdz = agent.guideTarget.z - agent.z;
			const gDist = Math.hypot(gdx, gdz);
			if (gDist > 2.2) {
				agent.state = 'DISPATCH';
				agent.statusLabel = `GUIDING -> ${agent.guideTarget.label}`;
				agent.yaw = Math.atan2(-gdx, -gdz);
				const guideSpd = 7.8;
				agent.speed = guideSpd;
				agent.x += (gdx / gDist) * Math.min(guideSpd * clampedDt, gDist);
				agent.z += (gdz / gDist) * Math.min(guideSpd * clampedDt, gDist);
			} else {
				agent.state = 'SYNC';
				agent.speed = 0;
				agent.yaw = Math.atan2(-dxU, -dzU);
				agent.statusLabel = `ARRIVED: ${agent.guideTarget.label}`;
			}
		} else if (agent.followUser) {
			agent.yaw = Math.atan2(-dxU, -dzU);
			if (distU > 3.8) {
				agent.state = 'DISPATCH';
				agent.statusLabel = 'FOLLOWING USER';
				const followSpd = 7.2;
				agent.speed = followSpd;
				agent.x += (dxU / distU) * followSpd * clampedDt;
				agent.z += (dzU / distU) * followSpd * clampedDt;
			} else {
				agent.state = 'SYNC';
				agent.speed = 0;
				agent.statusLabel = 'FOLLOWING USER';
			}
		} else if (distU < 3.4 && distU > 0.05) {
			agent.state = 'IDLE';
			agent.speed = 3.2;
			agent.statusLabel = 'YIELDING';
			agent.x += (-dxU / distU) * 3.2 * clampedDt;
			agent.z += (-dzU / distU) * 3.2 * clampedDt;
		} else {
			agent.state = 'IDLE';
			agent.statusLabel = 'INDEXING SECTORS';
			const ox = agent.homeX + Math.sin(agent.phase * 0.4) * 5.0;
			const oz = agent.homeZ + Math.cos(agent.phase * 0.4) * 5.0;
			const mx = (ox - agent.x) * Math.min(1, clampedDt * 1.1);
			const mz = (oz - agent.z) * Math.min(1, clampedDt * 1.1);
			agent.x += mx;
			agent.z += mz;
			agent.speed = Math.hypot(mx, mz) / Math.max(0.008, clampedDt);
		}
		if (!ctx.sampleGroundY) agent.y = 0;
	} else if (agent.daemonClass === 'cron-swarm') {
		// Periodic formation orbit anchored at sector home; splits smoothly when User walks directly through (< 4.2m)
		agent.alert = false;
		const orbitX = agent.homeX + Math.cos(agent.phase * 0.65) * 6.5;
		const orbitZ = agent.homeZ + Math.sin(agent.phase * 0.65) * 6.5;
		let vx = orbitX - agent.x;
		let vz = orbitZ - agent.z;

		if (distU < 4.2 && distU > 0.05) {
			// Fluid boid parting impulse perpendicular & away from User
			agent.state = 'EXECUTE';
			agent.statusLabel = 'SWARM PARTING';
			const awayX = -dxU / distU;
			const awayZ = -dzU / distU;
			const sideSign = agent.pid % 2 === 0 ? 1 : -1;
			const perpX = -awayZ * sideSign;
			const perpZ = awayX * sideSign;
			vx += (awayX * 8.5 + perpX * 11.0);
			vz += (awayZ * 8.5 + perpZ * 11.0);
		} else {
			agent.state = Math.sin(agent.phase * 0.5) > 0.7 ? 'SYNC' : 'IDLE';
			agent.statusLabel = agent.state === 'SYNC' ? 'CRON SYNCING' : 'CRON FORMATION';
		}

		const vLen = Math.hypot(vx, vz);
		if (vLen > 0.05) {
			const moveSpd = Math.min(7.8, Math.max(2.6, vLen));
			agent.speed = moveSpd;
			agent.yaw = Math.atan2(-vx, -vz);
			agent.x += (vx / vLen) * moveSpd * clampedDt;
			agent.z += (vz / vLen) * moveSpd * clampedDt;
		} else {
			agent.speed = 0;
		}
		if (!ctx.sampleGroundY) agent.y = 0;
	}

	// Keep finite bounds if supplied, otherwise let infinite worlds roam naturally around user/home
	if (ctx.bounds) {
		if (agent.x < ctx.bounds.minX + 1.5) {
			agent.x = ctx.bounds.minX + 1.5;
			agent.yaw += Math.PI * 0.5;
		} else if (agent.x > ctx.bounds.maxX - 1.5) {
			agent.x = ctx.bounds.maxX - 1.5;
			agent.yaw += Math.PI * 0.5;
		}
		if (agent.z < ctx.bounds.minZ + 1.5) {
			agent.z = ctx.bounds.minZ + 1.5;
			agent.yaw += Math.PI * 0.5;
		} else if (agent.z > ctx.bounds.maxZ - 1.5) {
			agent.z = ctx.bounds.maxZ - 1.5;
			agent.yaw += Math.PI * 0.5;
		}
	}

	// Snap cleanly onto sculpted continuous terrain height
	if (ctx.sampleGroundY) {
		const groundY = ctx.sampleGroundY(agent.x, agent.z);
		agent.y += (groundY - agent.y) * Math.min(1, clampedDt * 12);
	}

	return { clearedFootprintId, scriptEvent, buildKind };
}
