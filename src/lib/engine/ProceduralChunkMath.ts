import type { EcosystemBiome } from '../types.ts';
import { mulberry32 } from './PurgeCollapseMath.ts';
import type { MapObjectDef } from './WorldMapSchema.ts';

export const PROCEDURAL_CHUNK_SIZE = 32;
export const PROCEDURAL_CHUNK_RADIUS = 2;

export type CyberCityDistrict =
	| 'boulevard'
	| 'metropolis'
	| 'energy-plains'
	| 'outpost-village'
	| 'blackout-sector';

export interface BiomeAtmosphereProfile {
	id: CyberCityDistrict;
	zenithHex: string;
	horizonHex: string;
	fogHex: string;
	fogDensity: number;
	hemiIntensity: number;
	keyIntensity: number;
	rimIntensity: number;
	cloudIntensity: number;
	northGlow: number;
	bloomStrength: number;
	gridHex: string;
	bgHex: string;
	skylineGlow: number;
	brightnessRank: number;
}

const BIOME_PROFILES: Record<CyberCityDistrict, BiomeAtmosphereProfile> = {
	boulevard: {
		id: 'boulevard',
		zenithHex: '#02060f',
		horizonHex: '#071529',
		fogHex: '#040c18',
		fogDensity: 0.0044,
		hemiIntensity: 0.68,
		keyIntensity: 1.05,
		rimIntensity: 0.44,
		cloudIntensity: 0.64,
		northGlow: 0.34,
		bloomStrength: 0.42,
		gridHex: '#00d8ff',
		bgHex: '#02060e',
		skylineGlow: 0.56,
		brightnessRank: 0.68
	},
	metropolis: {
		id: 'metropolis',
		zenithHex: '#01040b',
		horizonHex: '#051122',
		fogHex: '#030a16',
		fogDensity: 0.0052,
		hemiIntensity: 0.54,
		keyIntensity: 0.92,
		rimIntensity: 0.48,
		cloudIntensity: 0.72,
		northGlow: 0.26,
		bloomStrength: 0.48,
		gridHex: '#00c4f0',
		bgHex: '#02050b',
		skylineGlow: 0.62,
		brightnessRank: 0.6
	},
	'outpost-village': {
		id: 'outpost-village',
		zenithHex: '#02070e',
		horizonHex: '#081a24',
		fogHex: '#051119',
		fogDensity: 0.0048,
		hemiIntensity: 0.58,
		keyIntensity: 0.84,
		rimIntensity: 0.44,
		cloudIntensity: 0.54,
		northGlow: 0.2,
		bloomStrength: 0.38,
		gridHex: '#00cfa8',
		bgHex: '#02070c',
		skylineGlow: 0.44,
		brightnessRank: 0.52
	},
	'energy-plains': {
		id: 'energy-plains',
		zenithHex: '#010308',
		horizonHex: '#040d18',
		fogHex: '#02070f',
		fogDensity: 0.0036,
		hemiIntensity: 0.38,
		keyIntensity: 0.6,
		rimIntensity: 0.28,
		cloudIntensity: 0.44,
		northGlow: 0.16,
		bloomStrength: 0.32,
		gridHex: '#008aa8',
		bgHex: '#010409',
		skylineGlow: 0.28,
		brightnessRank: 0.32
	},
	'blackout-sector': {
		id: 'blackout-sector',
		zenithHex: '#000104',
		horizonHex: '#02050c',
		fogHex: '#010308',
		fogDensity: 0.0092,
		hemiIntensity: 0.2,
		keyIntensity: 0.3,
		rimIntensity: 0.12,
		cloudIntensity: 0.22,
		northGlow: 0.04,
		bloomStrength: 0.18,
		gridHex: '#0d2233',
		bgHex: '#010205',
		skylineGlow: 0.1,
		brightnessRank: 0.12
	}
};

export function getBiomeAtmosphereProfile(district: CyberCityDistrict): BiomeAtmosphereProfile {
	return BIOME_PROFILES[district];
}

export function hashChunkCoords(seed: number, cx: number, cz: number): number {
	let h = (seed | 0) ^ (Math.imul(cx | 0, 73856093) ^ Math.imul(cz | 0, 19349663));
	h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
	h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
	return (h ^ (h >>> 16)) >>> 0 || 1;
}

export function worldToChunkCoords(x: number, z: number): { cx: number; cz: number } {
	return {
		cx: Math.floor((x + PROCEDURAL_CHUNK_SIZE * 0.5) / PROCEDURAL_CHUNK_SIZE),
		cz: Math.floor((z + PROCEDURAL_CHUNK_SIZE * 0.5) / PROCEDURAL_CHUNK_SIZE)
	};
}

export function chunkKey(cx: number, cz: number): string {
	return `${cx},${cz}`;
}

const OUTER_BIOME_CYCLE: CyberCityDistrict[] = [
	'metropolis',
	'energy-plains',
	'outpost-village',
	'blackout-sector'
];

/**
 * Classifies chunks into cohesive macro-scale biomes (~160–220m Voronoi regions)
 * with curated contrasting quadrants surrounding the central Portal Boulevard.
 */
export function getCyberCityDistrict(cx: number, cz: number, seed = 2027): CyberCityDistrict {
	if (cx === 0 && cz >= -1 && cz <= 1) return 'boulevard';

	// Curated macro quadrants near origin so exploration within 1–2 minutes visits all 5 zones
	if (Math.abs(cx) <= 5 && Math.abs(cz) <= 5) {
		if (cx === 0) return cz < 0 ? 'metropolis' : 'energy-plains';
		if (cx <= -1 && cz <= 1) return 'metropolis';
		if (cx >= 1 && cz <= 1) return 'outpost-village';
		if (cx <= -1 && cz >= 2) return 'energy-plains';
		return 'blackout-sector';
	}

	// Arterial North/South ceremonial boulevard highway every 18 chunks along X=0
	if (cx === 0 && Math.abs(cz) % 7 <= 1) return 'boulevard';

	// Warped 6x6-chunk (~192m) Voronoi macro-biome field
	const MACRO = 6;
	const mx = Math.floor(cx / MACRO);
	const mz = Math.floor(cz / MACRO);
	let bestDistSq = Infinity;
	let bestBiome: CyberCityDistrict = 'metropolis';

	for (let dx = -1; dx <= 1; dx++) {
		for (let dz = -1; dz <= 1; dz++) {
			const nmx = mx + dx;
			const nmz = mz + dz;
			const h = hashChunkCoords(seed + 71, nmx, nmz);
			const jx = nmx * MACRO + 1.1 + ((h & 255) / 255) * 3.8;
			const jz = nmz * MACRO + 1.1 + (((h >>> 8) & 255) / 255) * 3.8;
			const ddx = cx - jx;
			const ddz = cz - jz;
			const distSq = ddx * ddx + ddz * ddz;
			if (distSq < bestDistSq) {
				bestDistSq = distSq;
				bestBiome = OUTER_BIOME_CYCLE[(h >>> 16) % OUTER_BIOME_CYCLE.length];
			}
		}
	}
	return bestBiome;
}

export function getCyberCityBiomeAtWorld(x: number, z: number, seed = 2027): CyberCityDistrict {
	const { cx, cz } = worldToChunkCoords(x, z);
	return getCyberCityDistrict(cx, cz, seed);
}

type PushFn = (obj: Omit<MapObjectDef, 'id'>) => void;

/**
 * Attaches a flush exterior stair ('ramp') whose high edge meets a platform slab edge
 * at exact deck height with zero horizontal or vertical slab clipping.
 */
function pushFlushExteriorRamp(
	push: PushFn,
	opts: {
		attachEdge: 'south' | 'north' | 'west' | 'east';
		platX: number;
		platZ: number;
		platSx: number;
		platSz: number;
		platTopY: number;
		baseY: number;
		rampOffset?: number;
		width: number;
		length: number;
		color: string;
	}
): void {
	const sy = Math.max(0.4, opts.platTopY - opts.baseY);
	const off = opts.rampOffset ?? 0;
	if (opts.attachEdge === 'south') {
		const edgeZ = opts.platZ + opts.platSz * 0.5;
		push({
			t: 'ramp',
			x: opts.platX + off,
			y: opts.baseY,
			z: edgeZ + opts.length * 0.5,
			sx: opts.width,
			sy,
			sz: opts.length,
			ry: 0,
			c: opts.color
		});
		return;
	}
	if (opts.attachEdge === 'north') {
		const edgeZ = opts.platZ - opts.platSz * 0.5;
		push({
			t: 'ramp',
			x: opts.platX + off,
			y: opts.baseY,
			z: edgeZ - opts.length * 0.5,
			sx: opts.width,
			sy,
			sz: opts.length,
			ry: Math.PI,
			c: opts.color
		});
		return;
	}
	if (opts.attachEdge === 'west') {
		const edgeX = opts.platX - opts.platSx * 0.5;
		push({
			t: 'ramp',
			x: edgeX - opts.length * 0.5,
			y: opts.baseY,
			z: opts.platZ + off,
			sx: opts.width,
			sy,
			sz: opts.length,
			ry: -Math.PI * 0.5,
			c: opts.color
		});
		return;
	}
	const edgeX = opts.platX + opts.platSx * 0.5;
	push({
		t: 'ramp',
		x: edgeX + opts.length * 0.5,
		y: opts.baseY,
		z: opts.platZ + off,
		sx: opts.width,
		sy,
		sz: opts.length,
		ry: Math.PI * 0.5,
		c: opts.color
	});
}

/**
 * Emits a 3-story walkable atrium base with true split-slab stairwells (open air above stairs,
 * ramp tops flush with upper landing edges) + tall skyscraper crown pillars (55–115m).
 */
function buildWalkableSkyscraper(
	push: PushFn,
	bx: number,
	bz: number,
	towerH: number,
	side: number,
	accent: string,
	rng: () => number
): void {
	const coreW = 9.6;
	const coreD = 10.0;
	const slabT = 0.45;
	const y2Top = 4.2;
	const y3Top = 8.4;

	// Corner structural megacolumns rising 55–115m
	for (const [px, pz] of [
		[-4.6, -4.8],
		[4.6, -4.8],
		[-4.6, 4.8],
		[4.6, 4.8]
	]) {
		push({ t: 'pillar', x: bx + px, y: 0, z: bz + pz, sx: 1.15, sy: towerH, sz: 1.15, ry: 0, c: accent });
	}

	// Upper setback architectural crown monoliths + roof ring beams (55–115m visual scale)
	const setbackBase = Math.max(22, towerH * 0.48);
	const coreH = towerH - setbackBase;
	push({
		t: 'cube',
		x: bx,
		y: setbackBase,
		z: bz,
		sx: 6.4,
		sy: Math.max(18, coreH * 0.72),
		sz: 6.6,
		ry: 0,
		c: '#00d8ff'
	});
	// Crown spire antenna / beam frame at top
	push({
		t: 'wall',
		x: bx,
		y: towerH - 4.0,
		z: bz,
		sx: 7.4,
		sy: 0.7,
		sz: 7.6,
		ry: 0,
		c: accent
	});
	if (rng() < 0.75) {
		push({
			t: 'ping-beacon',
			x: bx,
			y: towerH,
			z: bz,
			sx: 1.2,
			sy: 10.0,
			sz: 1.2,
			ry: 0,
			c: accent
		});
	}

	// Open framing side wall
	push({ t: 'wall', x: bx + side * 4.9, y: 0, z: bz, sx: 0.55, sy: 8.8, sz: 9.2, ry: 0, c: '#00d8ff' });

	// 2nd Floor: West stair shaft [bx-4.6..bx-1.8], East Gallery + North Landing flush at Z=bz-1.5
	push({
		t: 'platform',
		x: bx + 1.55,
		y: y2Top - slabT,
		z: bz,
		sx: 6.5,
		sy: slabT,
		sz: coreD,
		ry: 0,
		c: '#00d8ff'
	});
	push({
		t: 'platform',
		x: bx - 3.25,
		y: y2Top - slabT,
		z: bz - 3.25,
		sx: 3.1,
		sy: slabT,
		sz: 3.5,
		ry: 0,
		c: '#00d8ff'
	});
	// Ground -> 2F flush interior stair ending at Z = bz - 1.5
	push({
		t: 'ramp',
		x: bx - 3.2,
		y: 0,
		z: bz + 1.6,
		sx: 2.6,
		sy: y2Top,
		sz: 6.2,
		ry: 0,
		c: '#00f0ff'
	});

	// 3rd Floor: East stair shaft [bx+1.8..bx+4.6], West Gallery + South Landing flush at Z=bz+1.5
	push({
		t: 'platform',
		x: bx - 1.55,
		y: y3Top - slabT,
		z: bz,
		sx: 6.5,
		sy: slabT,
		sz: coreD,
		ry: 0,
		c: accent
	});
	push({
		t: 'platform',
		x: bx + 3.25,
		y: y3Top - slabT,
		z: bz + 3.25,
		sx: 3.1,
		sy: slabT,
		sz: 3.5,
		ry: 0,
		c: accent
	});
	// 2F -> 3F flush interior stair rising +Z from Z = bz - 4.5 to Z = bz + 1.5
	push({
		t: 'ramp',
		x: bx + 3.2,
		y: y2Top,
		z: bz - 1.5,
		sx: 2.6,
		sy: y3Top - y2Top,
		sz: 6.0,
		ry: Math.PI,
		c: '#00ff9d'
	});

	// High skydeck roof terrace slab with exterior vertical jump-pad access
	push({
		t: 'platform',
		x: bx,
		y: 13.8,
		z: bz,
		sx: coreW,
		sy: 0.55,
		sz: coreD,
		ry: 0,
		c: accent
	});
	push({
		t: 'jump-pad',
		x: bx - side * 7.2,
		y: 0,
		z: bz + 3.8,
		sx: 2.8,
		sy: 0.35,
		sz: 2.8,
		ry: 0,
		c: '#ff3366'
	});
}

/**
 * Deterministically generates 32x32m procedural chunk objects for `grid`, `cyber-city`,
 * or `apocalypse` biomes, filtering out any IDs deleted in the player's delta overlay.
 */
export function generateProceduralChunkObjects(
	seed: number,
	cx: number,
	cz: number,
	biome: EcosystemBiome,
	removedIds?: ReadonlySet<string>
): MapObjectDef[] {
	// Keep origin plaza (0,0) clean so authored spawn area & plaza props never collide
	if (cx === 0 && cz === 0) return [];

	const rng = mulberry32(hashChunkCoords(seed, cx, cz));
	const ox = cx * PROCEDURAL_CHUNK_SIZE;
	const oz = cz * PROCEDURAL_CHUNK_SIZE;
	const items: MapObjectDef[] = [];
	let seq = 0;

	const push: PushFn = (obj) => {
		const id = `p_${cx}_${cz}_${seq++}`;
		if (removedIds && removedIds.has(id)) return;
		items.push({ id, ...obj });
	};

	if (biome === 'cyber-city') {
		const district = getCyberCityDistrict(cx, cz, seed);
		const side = ((cx * 3 + cz * 5) & 1) === 0 ? 1 : -1;
		const accent = rng() < 0.3 ? '#ff9e00' : '#00f0ff';

		// Unobstructed ground circuit trace spine (dimmer in blackout zones)
		const traceColor = district === 'blackout-sector' ? '#122030' : district === 'energy-plains' ? '#007a99' : '#00d8ff';
		push({
			t: 'pcb-trace',
			x: ox,
			y: 0,
			z: oz,
			sx: district === 'boulevard' ? 5.0 : 3.4,
			sy: 0.08,
			sz: PROCEDURAL_CHUNK_SIZE,
			ry: 0,
			c: traceColor
		});

		if (district === 'boulevard') {
			push({
				t: 'data-bus',
				x: ox + side * 4.4,
				y: 0,
				z: oz,
				sx: 2.2,
				sy: 0.16,
				sz: PROCEDURAL_CHUNK_SIZE - 4,
				ry: 0,
				c: '#00ff9d'
			});
			// Flanking monumental boulevard pylons (58–74m) keeping center avenue clear
			for (const sxSign of [-1, 1]) {
				const ph = 58 + Math.floor(rng() * 16);
				push({ t: 'pillar', x: ox + sxSign * 12.2, y: 0, z: oz - 6, sx: 1.8, sy: ph, sz: 1.8, ry: 0, c: accent });
				push({ t: 'pillar', x: ox + sxSign * 12.2, y: 0, z: oz + 6, sx: 1.5, sy: ph * 0.72, sz: 1.5, ry: 0, c: '#00d8ff' });
			}
			return items;
		}

		if (district === 'metropolis') {
			const archetype = hashChunkCoords(seed + 307, cx, cz) % 4;
			if (archetype === 0) {
				// Archetype 0: Walkable 3-story Stepped Obsidian Skyscraper (72–112m)
				const towerH = 72 + Math.floor(rng() * 40);
				buildWalkableSkyscraper(push, ox + side * 9.5, oz, towerH, side, accent, rng);
				return items;
			}

			if (archetype === 1) {
				// Archetype 1: Twin Skybridge Towers (64–96m) linked by elevated walkway + flush stair
				const hA = 64 + Math.floor(rng() * 32);
				const hB = 56 + Math.floor(rng() * 28);
				push({ t: 'cube', x: ox - 9.8, y: 0, z: oz - 1.5, sx: 6.2, sy: hA, sz: 6.2, ry: 0, c: '#00d8ff' });
				push({ t: 'cube', x: ox + 9.8, y: 0, z: oz - 1.5, sx: 6.2, sy: hB, sz: 6.2, ry: 0, c: accent });
				push({ t: 'pillar', x: ox - 9.8, y: hA, z: oz - 1.5, sx: 1.2, sy: 14, sz: 1.2, ry: 0, c: '#00f0ff' });
				push({ t: 'pillar', x: ox + 9.8, y: hB, z: oz - 1.5, sx: 1.2, sy: 12, sz: 1.2, ry: 0, c: accent });
				// Elevated Skybridge deck at y=5.2 + flush access landing & ramp
				push({ t: 'platform', x: ox, y: 4.8, z: oz - 1.5, sx: 13.4, sy: 0.5, sz: 4.4, ry: 0, c: '#00f0ff' });
				pushFlushExteriorRamp(push, {
					attachEdge: 'south',
					platX: ox,
					platZ: oz - 1.5,
					platSx: 13.4,
					platSz: 4.4,
					platTopY: 5.3,
					baseY: 0,
					rampOffset: side * 2.4,
					width: 3.0,
					length: 7.4,
					color: '#00ff9d'
				});
				push({ t: 'jump-pad', x: ox - side * 5.2, y: 0, z: oz + 9.0, sx: 2.8, sy: 0.35, sz: 2.8, ry: 0, c: '#ff3366' });
				return items;
			}

			if (archetype === 2) {
				// Archetype 2: Motor Skyway Overpass cutting past a towering 60–88m Monolith Spire
				const spireH = 60 + Math.floor(rng() * 28);
				push({ t: 'platform', x: ox, y: 5.0, z: oz, sx: 5.2, sy: 0.55, sz: 18.0, ry: 0, c: '#00d8ff' });
				push({ t: 'slope', x: ox, y: 0, z: oz + 12.5, sx: 5.2, sy: 5.55, sz: 7.0, ry: 0, c: '#ffe600' });
				push({ t: 'slope', x: ox, y: 0, z: oz - 12.5, sx: 5.2, sy: 5.55, sz: 7.0, ry: Math.PI, c: '#ff9e00' });
				push({ t: 'cube', x: ox + side * 10.2, y: 0, z: oz, sx: 6.8, sy: spireH, sz: 6.8, ry: 0, c: accent });
				push({ t: 'pillar', x: ox + side * 6.5, y: 0, z: oz - 3.0, sx: 0.9, sy: spireH + 10, sz: 0.9, ry: 0, c: '#00f0ff' });
				push({ t: 'pillar', x: ox + side * 6.5, y: 0, z: oz + 3.0, sx: 0.9, sy: spireH + 10, sz: 0.9, ry: 0, c: '#00f0ff' });
				push({ t: 'data-bus', x: ox - side * 6.5, y: 0, z: oz, sx: 2.4, sy: 0.2, sz: 26, ry: 0, c: '#00ff9d' });
				return items;
			}

			// Archetype 3: Tiered Vertical Parkour Energy Spire (70–106m) with flush stairs + 2 Jump Pads
			const sx = ox + side * 9.0;
			const spireH = 70 + Math.floor(rng() * 36);
			push({ t: 'cube', x: sx, y: 18.0, z: oz, sx: 5.8, sy: spireH - 18.0, sz: 5.8, ry: 0, c: accent });
			push({ t: 'pillar', x: sx - 3.2, y: 0, z: oz - 3.2, sx: 0.95, sy: spireH + 8, sz: 0.95, ry: 0, c: '#00f0ff' });
			push({ t: 'pillar', x: sx + 3.2, y: 0, z: oz - 3.2, sx: 0.95, sy: spireH + 8, sz: 0.95, ry: 0, c: '#00f0ff' });
			push({ t: 'platform', x: sx, y: 4.2, z: oz, sx: 6.8, sy: 0.5, sz: 6.8, ry: 0, c: '#00d8ff' });
			pushFlushExteriorRamp(push, {
				attachEdge: 'south',
				platX: sx,
				platZ: oz,
				platSx: 6.8,
				platSz: 6.8,
				platTopY: 4.7,
				baseY: 0,
				width: 2.8,
				length: 6.8,
				color: '#00f0ff'
			});
			push({ t: 'platform', x: sx, y: 10.6, z: oz, sx: 6.2, sy: 0.5, sz: 6.2, ry: 0, c: '#b44cff' });
			push({ t: 'jump-pad', x: ox - side * 6.2, y: 0, z: oz + 3.5, sx: 2.8, sy: 0.35, sz: 2.8, ry: 0, c: '#ff3366' });
			push({ t: 'jump-pad', x: sx - 1.5, y: 4.7, z: oz - 1.2, sx: 2.4, sy: 0.32, sz: 2.4, ry: 0, c: '#ff3366' });
			push({ t: 'ping-beacon', x: sx, y: spireH, z: oz, sx: 1.4, sy: 10.0, sz: 1.4, ry: 0, c: '#ffe600' });
			return items;
		}

		if (district === 'energy-plains') {
			// Open unsettled wilderness (ZERO tall buildings) with raw energy pillars & circuit traces
			push({
				t: 'pcb-trace',
				x: ox,
				y: 0,
				z: oz,
				sx: 26.0,
				sy: 0.08,
				sz: 2.2,
				ry: 0,
				c: '#006880'
			});
			const nodeX = ox + (rng() - 0.5) * 18;
			const nodeZ = oz + (rng() - 0.5) * 18;
			push({
				t: 'gc-tree',
				x: nodeX,
				y: 0,
				z: nodeZ,
				sx: 3.2,
				sy: 5.5 + rng() * 2.5,
				sz: 3.2,
				ry: 0,
				c: '#00ff9d'
			});
			if (rng() < 0.45) {
				// Low field collector pad + cache bench
				const padX = ox - side * 8.0;
				const padZ = oz + 5.0;
				push({ t: 'platform', x: padX, y: 1.4, z: padZ, sx: 5.6, sy: 0.4, sz: 5.6, ry: 0, c: '#0088aa' });
				pushFlushExteriorRamp(push, {
					attachEdge: 'south',
					platX: padX,
					platZ: padZ,
					platSx: 5.6,
					platSz: 5.6,
					platTopY: 1.8,
					baseY: 0,
					width: 2.4,
					length: 3.6,
					color: '#00cfa8'
				});
				push({ t: 'cache-bench', x: padX, y: 1.8, z: padZ - 1.2, sx: 2.8, sy: 0.5, sz: 2.2, ry: 0, c: '#00ff9d' });
			}
			return items;
		}

		if (district === 'outpost-village') {
			// Illuminated low-rise settlement (4–14m) with enterable shelters, street pylons & flush terrace stairs
			push({
				t: 'firewall-bldg',
				x: ox - side * 9.0,
				y: 0,
				z: oz - 3.5,
				sx: 7.8,
				sy: 5.8,
				sz: 7.8,
				ry: side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5,
				c: '#00d8ff'
			});
			if (rng() < 0.72) {
				push({
					t: 'firewall-bldg',
					x: ox - side * 9.0,
					y: 0,
					z: oz + 8.0,
					sx: 6.4,
					sy: 4.8,
					sz: 6.4,
					ry: side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5,
					c: '#00ff9d'
				});
			}
			const deckX = ox + side * 8.8;
			const deckZ = oz + 2.0;
			push({ t: 'platform', x: deckX, y: 2.4, z: deckZ, sx: 6.4, sy: 0.45, sz: 6.4, ry: 0, c: '#00d8ff' });
			pushFlushExteriorRamp(push, {
				attachEdge: side > 0 ? 'west' : 'east',
				platX: deckX,
				platZ: deckZ,
				platSx: 6.4,
				platSz: 6.4,
				platTopY: 2.85,
				baseY: 0,
				width: 2.4,
				length: 4.8,
				color: '#00ff9d'
			});
			push({ t: 'gc-tree', x: ox + side * 9.2, y: 0, z: oz - 7.5, sx: 3.2, sy: 6.8, sz: 3.2, ry: 0, c: '#00f0ff' });
			push({ t: 'pillar', x: ox + side * 4.5, y: 0, z: oz - 10.0, sx: 0.65, sy: 9.5, sz: 0.65, ry: 0, c: '#ff9e00' });
			push({ t: 'cache-bench', x: deckX, y: 2.85, z: deckZ, sx: 3.4, sy: 0.55, sz: 3.4, ry: 0, c: '#00ff9d' });
			return items;
		}

		// 'blackout-sector': Genuinely dark, unpowered dead settlement waiting for power restoration
		const deadSlate = '#162233';
		const deadSteel = '#1b293b';
		push({
			t: 'firewall-bldg',
			x: ox - side * 9.0,
			y: 0,
			z: oz - 3.0,
			sx: 8.0,
			sy: 6.0,
			sz: 8.0,
			ry: side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5,
			c: deadSlate
		});
		push({
			t: 'cube',
			x: ox + side * 9.2,
			y: 0,
			z: oz + 2.0,
			sx: 6.4,
			sy: 9.0 + Math.floor(rng() * 7),
			sz: 6.4,
			ry: 0,
			c: deadSteel
		});
		push({
			t: 'pillar',
			x: ox + side * 6.0,
			y: 0,
			z: oz - 8.5,
			sx: 0.85,
			sy: 12.5,
			sz: 0.85,
			ry: 0,
			c: deadSlate
		});
		push({
			t: 'platform',
			x: ox + side * 9.0,
			y: 2.6,
			z: oz - 7.5,
			sx: 5.6,
			sy: 0.45,
			sz: 5.6,
			ry: 0,
			c: deadSteel
		});
		pushFlushExteriorRamp(push, {
			attachEdge: 'south',
			platX: ox + side * 9.0,
			platZ: oz - 7.5,
			platSx: 5.6,
			platSz: 5.6,
			platTopY: 3.05,
			baseY: 0,
			width: 2.4,
			length: 5.0,
			color: deadSlate
		});
		// Single dim amber fault beacon hinting at a future power-station / terminal repair
		if (rng() < 0.65) {
			push({ t: 'ping-beacon', x: ox - side * 5.2, y: 0, z: oz + 7.5, sx: 0.8, sy: 5.2, sz: 0.8, ry: 0, c: '#7a3b10' });
		}
		return items;
	}

	if (biome === 'apocalypse') {
		// Chasm ramps & broken viaducts along -Z escape corridor
		push({
			t: 'ramp',
			x: ox + (rng() - 0.5) * 10,
			y: 0,
			z: oz + 6,
			sx: 4.5,
			sy: 2.8,
			sz: 6.5,
			ry: 0,
			c: '#ff9e00'
		});
		push({
			t: 'platform',
			x: ox + (rng() - 0.5) * 10,
			y: 3.2,
			z: oz - 5,
			sx: 7,
			sy: 0.9,
			sz: 7,
			c: '#ff3366'
		});
		if (rng() < 0.6) {
			push({
				t: 'jump-pad',
				x: ox + (rng() - 0.5) * 10,
				y: 0,
				z: oz - 12,
				sx: 2.6,
				sy: 0.35,
				sz: 2.6,
				c: '#ffe600'
			});
		}
		return items;
	}

	// Default 'grid' biome
	push({
		t: rng() < 0.5 ? 'cube' : 'pillar',
		x: ox + (rng() - 0.5) * 18,
		y: 0,
		z: oz + (rng() - 0.5) * 18,
		sx: 3.5,
		sy: 3 + rng() * 5,
		sz: 3.5,
		c: '#00f0ff'
	});
	if (rng() < 0.55) {
		push({
			t: rng() < 0.5 ? 'slope' : 'platform',
			x: ox + (rng() - 0.5) * 18,
			y: rng() < 0.5 ? 0 : 3.5,
			z: oz + (rng() - 0.5) * 18,
			sx: 5,
			sy: 2.2,
			sz: 6,
			ry: Math.floor(rng() * 4) * (Math.PI / 2),
			c: '#00ff9d'
		});
	}
	return items;
}
