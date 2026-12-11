import {
	chunkKey,
	getCyberCityDistrict,
	PROCEDURAL_CHUNK_SIZE,
	worldToChunkCoords,
	type CyberCityDistrict
} from './ProceduralChunkMath.ts';

export interface CityProgressSnapshot {
	poweredChunks: string[];
	solvedIds: string[];
	antennasAligned: number;
	terminalsSolved: number;
	reactorsSolved: number;
	lampsLit: number;
	liberatedZones?: string[];
}

export interface CompassOffsetResult {
	offset: number;
	visible: boolean;
	distM: number;
}

export interface CompassCardinalTick {
	label: string;
	offset: number;
}

export interface TacticalGridCell {
	cx: number;
	cz: number;
	worldX: number;
	worldZ: number;
	biome: CyberCityDistrict;
	powered: boolean;
	isPlayerChunk: boolean;
}

export const BIOME_MAP_COLORS: Record<
	CyberCityDistrict,
	{ fill: string; stroke: string; shortTr: string; shortEn: string }
> = {
	boulevard: { fill: '#0a2e46', stroke: '#00f0ff', shortTr: 'BLV', shortEn: 'BLV' },
	metropolis: { fill: '#0c2444', stroke: '#38c8ff', shortTr: '20F', shortEn: '20F' },
	apartments: { fill: '#10323c', stroke: '#00cfa8', shortTr: '7F', shortEn: '7F' },
	slums: { fill: '#332014', stroke: '#cc7a38', shortTr: 'ALT', shortEn: 'SLM' },
	'outpost-village': { fill: '#0e382e', stroke: '#00ff9d', shortTr: 'KÖY', shortEn: 'VLG' },
	'blackout-sector': { fill: '#0b0f18', stroke: '#3a4c66', shortTr: 'KAR', shortEn: 'BLK' },
	'energy-plains': { fill: '#081e2c', stroke: '#008aa8', shortTr: 'OVA', shortEn: 'PLN' }
};

export function createDefaultCityProgress(): CityProgressSnapshot {
	return {
		poweredChunks: [],
		solvedIds: [],
		antennasAligned: 0,
		terminalsSolved: 0,
		reactorsSolved: 0,
		lampsLit: 0
	};
}

function clampCount(v: unknown, max = 9999): number {
	const n = Number(v);
	if (!Number.isFinite(n) || n < 0) return 0;
	return Math.min(max, Math.round(n));
}

export function sanitizeCityProgress(raw: unknown): CityProgressSnapshot {
	if (!raw || typeof raw !== 'object') return createDefaultCityProgress();
	const obj = raw as Partial<CityProgressSnapshot>;
	const poweredSet = new Set<string>();
	if (Array.isArray(obj.poweredChunks)) {
		for (const k of obj.poweredChunks) {
			if (typeof k === 'string' && /^-?\d+,-?\d+$/.test(k.trim())) {
				poweredSet.add(k.trim());
				if (poweredSet.size >= 250) break;
			}
		}
	}
	const solvedSet = new Set<string>();
	if (Array.isArray(obj.solvedIds)) {
		for (const id of obj.solvedIds) {
			if (typeof id === 'string' && id.trim()) {
				solvedSet.add(id.trim().slice(0, 64));
				if (solvedSet.size >= 500) break;
			}
		}
	}
	const liberatedSet = new Set<string>();
	if (Array.isArray(obj.liberatedZones)) {
		for (const zid of obj.liberatedZones) {
			if (typeof zid === 'string' && zid.trim()) {
				liberatedSet.add(zid.trim().slice(0, 64));
				if (liberatedSet.size >= 250) break;
			}
		}
	}
	return {
		poweredChunks: Array.from(poweredSet),
		solvedIds: Array.from(solvedSet),
		antennasAligned: clampCount(obj.antennasAligned),
		terminalsSolved: clampCount(obj.terminalsSolved),
		reactorsSolved: clampCount(obj.reactorsSolved),
		lampsLit: clampCount(obj.lampsLit),
		...(liberatedSet.size > 0 ? { liberatedZones: Array.from(liberatedSet) } : {})
	};
}

/**
 * Computes normalized horizontal compass offset (-1..+1) matching Three.js camera yaw
 * (yaw = 0 faces -Z North; positive yaw turns left toward -X West).
 */
export function computeCompassOffset(
	playerX: number,
	playerZ: number,
	playerYaw: number,
	targetX: number,
	targetZ: number,
	halfFovRad = Math.PI * 0.5
): CompassOffsetResult {
	const dx = targetX - playerX;
	const dz = targetZ - playerZ;
	const distM = Math.round(Math.hypot(dx, dz));
	if (distM < 1) {
		return { offset: 0, visible: true, distM: 0 };
	}
	const fwdX = -Math.sin(playerYaw);
	const fwdZ = -Math.cos(playerYaw);
	const rightX = Math.cos(playerYaw);
	const rightZ = -Math.sin(playerYaw);

	const fDot = (dx * fwdX + dz * fwdZ) / Math.max(0.0001, Math.hypot(dx, dz));
	const rDot = (dx * rightX + dz * rightZ) / Math.max(0.0001, Math.hypot(dx, dz));
	const relAngle = Math.atan2(rDot, fDot);
	const offset = relAngle / halfFovRad;
	return {
		offset: Math.max(-1.05, Math.min(1.05, offset)),
		visible: Math.abs(relAngle) <= halfFovRad * 1.05,
		distM
	};
}

const CARDINAL_DIRS: ReadonlyArray<{ angle: number; tr: string; en: string }> = [
	{ angle: 0, tr: 'K', en: 'N' },
	{ angle: Math.PI * 0.25, tr: 'KD', en: 'NE' },
	{ angle: Math.PI * 0.5, tr: 'D', en: 'E' },
	{ angle: Math.PI * 0.75, tr: 'GD', en: 'SE' },
	{ angle: Math.PI, tr: 'G', en: 'S' },
	{ angle: -Math.PI * 0.75, tr: 'GB', en: 'SW' },
	{ angle: -Math.PI * 0.5, tr: 'B', en: 'W' },
	{ angle: -Math.PI * 0.25, tr: 'KB', en: 'NW' }
];

export function computeCompassCardinals(
	playerYaw: number,
	lang: 'tr' | 'en',
	halfFovRad = Math.PI * 0.5
): CompassCardinalTick[] {
	// Camera yaw=0 -> heading 0 (North, -Z); yaw=+PI/2 -> West (-PI/2 heading)
	const heading = -playerYaw;
	const ticks: CompassCardinalTick[] = [];
	for (const d of CARDINAL_DIRS) {
		let diff = d.angle - heading;
		while (diff > Math.PI) diff -= Math.PI * 2;
		while (diff < -Math.PI) diff += Math.PI * 2;
		if (Math.abs(diff) <= halfFovRad * 1.02) {
			ticks.push({
				label: lang === 'tr' ? d.tr : d.en,
				offset: diff / halfFovRad
			});
		}
	}
	return ticks;
}

/**
 * Builds a deterministic (2r+1)x(2r+1) chunk grid centered on player position for mini-radar & [M] tactical map.
 */
export function buildTacticalGrid(
	centerX: number,
	centerZ: number,
	seed: number,
	poweredChunks: ReadonlySet<string>,
	radiusChunks = 5
): TacticalGridCell[] {
	const { cx: pcx, cz: pcz } = worldToChunkCoords(centerX, centerZ);
	const out: TacticalGridCell[] = [];
	for (let dz = -radiusChunks; dz <= radiusChunks; dz++) {
		for (let dx = -radiusChunks; dx <= radiusChunks; dx++) {
			const cx = pcx + dx;
			const cz = pcz + dz;
			const k = chunkKey(cx, cz);
			out.push({
				cx,
				cz,
				worldX: cx * PROCEDURAL_CHUNK_SIZE,
				worldZ: cz * PROCEDURAL_CHUNK_SIZE,
				biome: getCyberCityDistrict(cx, cz, seed),
				powered: poweredChunks.has(k),
				isPlayerChunk: dx === 0 && dz === 0
			});
		}
	}
	return out;
}
