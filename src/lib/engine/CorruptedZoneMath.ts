import { localMetersToLatLon } from './osm/OsmGeoMath.ts';

export type LiberationPath = 'core-repair' | 'wave-clear' | 'stealth-relays';

export interface CorruptedRelayNode {
	id: string;
	x: number;
	z: number;
	disabled: boolean;
}

export interface ZoneDoorwaySpawner {
	id: string;
	faction: 'enemy' | 'friendly';
	x: number;
	z: number;
	yaw: number;
	shieldHp: number;
	maxShieldHp: number;
	captured: boolean;
	spawnCooldownSec: number;
}

export interface CorruptedZoneState {
	id: string;
	label: string;
	kind: 'frontier' | 'cyber-city' | 'osm';
	x: number;
	z: number;
	radius: number;
	lat?: number;
	lon?: number;
	relays: CorruptedRelayNode[];
	spawners: ZoneDoorwaySpawner[];
	coreProgress: number;
	corruptedRemaining: number;
	corruptedTotal: number;
	liberated: boolean;
	liberatedBy?: LiberationPath;
}

function hash2D(ix: number, iz: number, seed: number): number {
	let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041)) | 0;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function makeRelays(zoneId: string, cx: number, cz: number, radius: number, phaseOffset: number): CorruptedRelayNode[] {
	const relays: CorruptedRelayNode[] = [];
	const r = radius * 0.72;
	for (let i = 0; i < 3; i++) {
		const a = phaseOffset + (i * Math.PI * 2) / 3;
		relays.push({
			id: `${zoneId}-r${i + 1}`,
			x: Math.round((cx + Math.cos(a) * r) * 10) / 10,
			z: Math.round((cz + Math.sin(a) * r) * 10) / 10,
			disabled: false
		});
	}
	return relays;
}

function makeZoneSpawners(
	zoneId: string,
	cx: number,
	cz: number,
	radius: number,
	angleOffset = 0
): ZoneDoorwaySpawner[] {
	const eAng = angleOffset + Math.PI * 0.85;
	const ex = cx + Math.cos(eAng) * (radius * 0.36);
	const ez = cz + Math.sin(eAng) * (radius * 0.36);
	const eYaw = Math.atan2(cx - ex, cz - ez);

	const fAng = angleOffset - Math.PI * 0.15;
	const fx = cx + Math.cos(fAng) * (radius * 0.88);
	const fz = cz + Math.sin(fAng) * (radius * 0.88);
	const fYaw = Math.atan2(cx - fx, cz - fz);

	return [
		{
			id: `${zoneId}-sp-enemy`,
			faction: 'enemy',
			x: Math.round(ex * 10) / 10,
			z: Math.round(ez * 10) / 10,
			yaw: eYaw,
			shieldHp: 3,
			maxShieldHp: 3,
			captured: false,
			spawnCooldownSec: 1.5
		},
		{
			id: `${zoneId}-sp-friendly`,
			faction: 'friendly',
			x: Math.round(fx * 10) / 10,
			z: Math.round(fz * 10) / 10,
			yaw: fYaw,
			shieldHp: 3,
			maxShieldHp: 3,
			captured: true,
			spawnCooldownSec: 1.5
		}
	];
}

/**
 * Finds the closest exterior wall segment of a real building polygon within maxDist
 * and snaps a doorway threshold flush to that wall facing outward onto the street.
 */
export function snapDoorwayToBuildingEdge(
	targetX: number,
	targetZ: number,
	buildings: ReadonlyArray<{ outer: ReadonlyArray<readonly [number, number]> }>,
	maxDist = 55
): { x: number; z: number; yaw: number } | null {
	let bestDistSq = maxDist * maxDist;
	let bestPose: { x: number; z: number; yaw: number } | null = null;

	for (let b = 0; b < buildings.length; b++) {
		const ring = buildings[b].outer;
		if (!ring || ring.length < 3) continue;

		let cSumX = 0;
		let cSumZ = 0;
		for (let i = 0; i < ring.length; i++) {
			cSumX += ring[i][0];
			cSumZ += ring[i][1];
		}
		const bCx = cSumX / ring.length;
		const bCz = cSumZ / ring.length;

		for (let i = 0; i < ring.length; i++) {
			const a = ring[i];
			const c = ring[(i + 1) % ring.length];
			const abx = c[0] - a[0];
			const abz = c[1] - a[1];
			const lenSq = abx * abx + abz * abz;
			if (lenSq < 1) continue;
			const t = Math.max(0.2, Math.min(0.8, ((targetX - a[0]) * abx + (targetZ - a[1]) * abz) / lenSq));
			const px = a[0] + abx * t;
			const pz = a[1] + abz * t;
			const d2 = (px - targetX) * (px - targetX) + (pz - targetZ) * (pz - targetZ);
			if (d2 >= bestDistSq) continue;

			const len = Math.sqrt(lenSq);
			let nx = -abz / len;
			let nz = abx / len;
			// Pick outward normal facing away from building interior centroid
			if ((px - bCx) * nx + (pz - bCz) * nz < 0) {
				nx = -nx;
				nz = -nz;
			}
			bestDistSq = d2;
			bestPose = {
				x: Math.round((px + nx * 0.42) * 10) / 10,
				z: Math.round((pz + nz * 0.42) * 10) / 10,
				yaw: Math.atan2(nx, nz)
			};
		}
	}

	return bestPose;
}

/**
 * Generates curated Red Sectors for the dedicated Corrupted Frontier template map.
 */
export function generateFrontierZones(seed = 2027): CorruptedZoneState[] {
	return [
		{
			id: 'frontier-north-alpha',
			label: 'KIZIL SEKTÖR ALFA',
			kind: 'frontier',
			x: 0,
			z: -34,
			radius: 30,
			relays: makeRelays('frontier-north-alpha', 0, -34, 30, (seed % 7) * 0.3),
			spawners: makeZoneSpawners('frontier-north-alpha', 0, -34, 30, Math.PI * 0.5),
			coreProgress: 0,
			corruptedRemaining: 3,
			corruptedTotal: 3,
			liberated: false
		},
		{
			id: 'frontier-east-beta',
			label: 'KIZIL SEKTÖR BETA',
			kind: 'frontier',
			x: 34,
			z: -12,
			radius: 26,
			relays: makeRelays('frontier-east-beta', 34, -12, 26, 0.9),
			spawners: makeZoneSpawners('frontier-east-beta', 34, -12, 26, 0.2),
			coreProgress: 0,
			corruptedRemaining: 2,
			corruptedTotal: 2,
			liberated: false
		}
	];
}

/**
 * Deterministic outer-ring Red Sectors for Cyber City (always >= 95m outside central safe plaza).
 */
export function generateCyberCityCorruptedZones(
	seed: number,
	playerX: number,
	playerZ: number
): CorruptedZoneState[] {
	const cellSize = 160;
	const px = Math.floor(playerX / cellSize);
	const pz = Math.floor(playerZ / cellSize);
	const out: CorruptedZoneState[] = [];

	for (let dz = -1; dz <= 1; dz++) {
		for (let dx = -1; dx <= 1; dx++) {
			const gx = px + dx;
			const gz = pz + dz;
			const h = hash2D(gx, gz, seed + 911);
			if (h < 0.58) continue;
			const cx = gx * cellSize + (hash2D(gx, gz, seed + 17) - 0.5) * 60;
			const cz = gz * cellSize + (hash2D(gx, gz, seed + 31) - 0.5) * 60;
			if (Math.hypot(cx, cz) < 95) continue;
			const id = `city-anom-${gx}_${gz}`;
			out.push({
				id,
				label: `KARANTİNA [${gx},${gz}]`,
				kind: 'cyber-city',
				x: Math.round(cx * 10) / 10,
				z: Math.round(cz * 10) / 10,
				radius: 34,
				relays: makeRelays(id, cx, cz, 34, h * Math.PI * 2),
				spawners: makeZoneSpawners(id, cx, cz, 34, h * Math.PI * 2),
				coreProgress: 0,
				corruptedRemaining: 3,
				corruptedTotal: 3,
				liberated: false
			});
		}
	}
	return out;
}

/**
 * Deterministic ~480m-spaced OSM Anomaly Pockets:
 * - Never spawns within 120m of initial world spawn (0, 0)
 * - Skips water/underwater terrain (elev >= seaLevelWorldY + 1.2m)
 * - Deterministic IDs so P2P friends on the same street share identical anomaly zones & liberation state
 */
export function generateOsmAnomalyPockets(opts: {
	originLat: number;
	originLon: number;
	playerX: number;
	playerZ: number;
	sampleElevM?: (x: number, z: number) => number;
	seaLevelWorldY?: number;
}): CorruptedZoneState[] {
	const gridStep = 480;
	const seed = Math.round(opts.originLat * 1000) * 73 + Math.round(opts.originLon * 1000) * 137;
	const ux = Math.floor((opts.playerX + gridStep * 0.5) / gridStep);
	const uz = Math.floor((opts.playerZ + gridStep * 0.5) / gridStep);
	const minWaterClearY = (opts.seaLevelWorldY ?? -9999) + 1.2;
	const out: CorruptedZoneState[] = [];

	for (let dz = -1; dz <= 1; dz++) {
		for (let dx = -1; dx <= 1; dx++) {
			const gx = ux + dx;
			const gz = uz + dz;
			const jx = (hash2D(gx, gz, seed + 13) - 0.5) * 220;
			const jz = (hash2D(gx, gz, seed + 59) - 0.5) * 220;
			const wx = Math.round((gx * gridStep + jx) * 10) / 10;
			const wz = Math.round((gz * gridStep + jz) * 10) / 10;

			if (Math.hypot(wx, wz) < 120) continue;
			if (opts.sampleElevM && opts.sampleElevM(wx, wz) < minWaterClearY) continue;

			const ll = localMetersToLatLon(wx, wz, opts.originLat, opts.originLon);
			const id = `osm-anom-${gx}_${gz}`;
			const phase = hash2D(gx, gz, seed) * Math.PI * 2;
			out.push({
				id,
				label: `ANOMALİ [${gx},${gz}]`,
				kind: 'osm',
				x: wx,
				z: wz,
				radius: 45,
				lat: Number(ll.lat.toFixed(6)),
				lon: Number(ll.lon.toFixed(6)),
				relays: makeRelays(id, wx, wz, 45, phase),
				spawners: makeZoneSpawners(id, wx, wz, 45, phase),
				coreProgress: 0,
				corruptedRemaining: 2,
				corruptedTotal: 2,
				liberated: false
			});
		}
	}
	return out;
}

export function hasOpenEnemyDoorway(zone: CorruptedZoneState): boolean {
	return zone.spawners.some((s) => s.faction === 'enemy' && !s.captured);
}

/** Hit or hack an enemy doorway spawner; 3 disc hits (or hack) captures it to friendly. */
export function damageEnemyDoorway(
	zone: CorruptedZoneState,
	spawnerId: string,
	dmg = 1
): { changed: boolean; doorwayCaptured: boolean; justLiberated: boolean; path?: LiberationPath } {
	if (zone.liberated || dmg <= 0) return { changed: false, doorwayCaptured: false, justLiberated: false };
	const sp = zone.spawners.find((s) => s.id === spawnerId && s.faction === 'enemy' && !s.captured);
	if (!sp) return { changed: false, doorwayCaptured: false, justLiberated: false };

	sp.shieldHp = Math.max(0, sp.shieldHp - dmg);
	let doorwayCaptured = false;
	if (sp.shieldHp === 0) {
		sp.captured = true;
		sp.faction = 'friendly';
		doorwayCaptured = true;
	}
	if (!hasOpenEnemyDoorway(zone) && zone.corruptedRemaining <= 0) {
		finalizeZoneLiberation(zone, 'wave-clear');
		return { changed: true, doorwayCaptured, justLiberated: true, path: 'wave-clear' };
	}
	return { changed: true, doorwayCaptured, justLiberated: false };
}

export function hackEnemyDoorway(
	zone: CorruptedZoneState,
	spawnerId: string
): { changed: boolean; doorwayCaptured: boolean; justLiberated: boolean; path?: LiberationPath } {
	const sp = zone.spawners.find((s) => s.id === spawnerId && s.faction === 'enemy' && !s.captured);
	if (!sp) return { changed: false, doorwayCaptured: false, justLiberated: false };
	return damageEnemyDoorway(zone, spawnerId, sp.maxShieldHp);
}

function finalizeZoneLiberation(zone: CorruptedZoneState, path?: LiberationPath): void {
	zone.liberated = true;
	if (path) zone.liberatedBy = path;
	zone.coreProgress = 1;
	zone.corruptedRemaining = 0;
	for (const r of zone.relays) r.disabled = true;
	for (const sp of zone.spawners) {
		sp.captured = true;
		sp.shieldHp = 0;
		sp.faction = 'friendly';
	}
}

/** Path 1: Disable a perimeter signal relay; disabling all 3 silently shuts down the zone. */
export function disableRelayInZone(
	zone: CorruptedZoneState,
	relayId: string
): { changed: boolean; justLiberated: boolean; path?: LiberationPath } {
	if (zone.liberated) return { changed: false, justLiberated: false };
	const relay = zone.relays.find((r) => r.id === relayId);
	if (!relay || relay.disabled) return { changed: false, justLiberated: false };
	relay.disabled = true;
	const allDisabled = zone.relays.every((r) => r.disabled);
	if (allDisabled) {
		finalizeZoneLiberation(zone, 'stealth-relays');
		return { changed: true, justLiberated: true, path: 'stealth-relays' };
	}
	return { changed: true, justLiberated: false };
}

/** Path 2: Repair central Red Anomaly Core directly or via Field Technician bot. */
export function advanceCoreRepair(
	zone: CorruptedZoneState,
	deltaProgress: number
): { changed: boolean; justLiberated: boolean; path?: LiberationPath } {
	if (zone.liberated || deltaProgress <= 0) return { changed: false, justLiberated: false };
	zone.coreProgress = Math.min(1, zone.coreProgress + deltaProgress);
	if (zone.coreProgress >= 1) {
		finalizeZoneLiberation(zone, 'core-repair');
		return { changed: true, justLiberated: true, path: 'core-repair' };
	}
	return { changed: true, justLiberated: false };
}

/**
 * Path 3: Clear corrupted bots inside the zone; NEVER auto-liberates while an enemy doorway is still open.
 */
export function recordCorruptedBotCleared(
	zone: CorruptedZoneState
): { changed: boolean; justLiberated: boolean; path?: LiberationPath } {
	if (zone.liberated) return { changed: false, justLiberated: false };
	if (hasOpenEnemyDoorway(zone)) {
		zone.corruptedRemaining = Math.max(1, zone.corruptedRemaining - 1);
		return { changed: true, justLiberated: false };
	}
	zone.corruptedRemaining = Math.max(0, zone.corruptedRemaining - 1);
	if (zone.corruptedRemaining === 0) {
		finalizeZoneLiberation(zone, 'wave-clear');
		return { changed: true, justLiberated: true, path: 'wave-clear' };
	}
	return { changed: true, justLiberated: false };
}

export function applyZoneLiberatedExternal(zone: CorruptedZoneState): void {
	finalizeZoneLiberation(zone);
}
