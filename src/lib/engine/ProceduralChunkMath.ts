import type { EcosystemBiome } from '../types.ts';
import { mulberry32 } from './PurgeCollapseMath.ts';
import type { MapObjectDef } from './WorldMapSchema.ts';

export const PROCEDURAL_CHUNK_SIZE = 32;
export const PROCEDURAL_CHUNK_RADIUS = 2;

export type CyberCityDistrict =
	| 'boulevard'
	| 'metropolis'
	| 'apartments'
	| 'slums'
	| 'outpost-village'
	| 'blackout-sector'
	| 'energy-plains';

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

export interface ElevatorFloorStop {
	label: string;
	y: number;
}

export type ChunkInteractiveSpec =
	| {
			kind: 'elevator-shaft';
			id: string;
			buildingName: string;
			x: number;
			z: number;
			baseY: number;
			floors: ElevatorFloorStop[];
			lockedAboveY?: number;
			chunkKey: string;
	  }
	| {
			kind: 'reactor-puzzle';
			id: string;
			label: string;
			x: number;
			y: number;
			z: number;
			tier: 1 | 2;
			unlocksElevator: boolean;
			chunkKey: string;
	  }
	| {
			kind: 'conduit-chain';
			id: string;
			nodes: Array<{ x: number; y: number; z: number }>;
			chunkKey: string;
	  }
	| {
			kind: 'rooftop-antenna';
			id: string;
			x: number;
			y: number;
			z: number;
			chunkKey: string;
	  }
	| {
			kind: 'broken-circuit';
			id: string;
			x: number;
			y: number;
			z: number;
			energyCost: number;
			chunkKey: string;
	  }
	| {
			kind: 'energy-well';
			id: string;
			x: number;
			y: number;
			z: number;
			chunkKey: string;
	  }
	| {
			kind: 'street-lamp';
			id: string;
			x: number;
			y: number;
			z: number;
			energyCost: number;
			chunkKey: string;
	  }
	| {
			kind: 'code-terminal';
			id: string;
			label: string;
			x: number;
			y: number;
			z: number;
			chunkKey: string;
	  };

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
		fogDensity: 0.0048,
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
	apartments: {
		id: 'apartments',
		zenithHex: '#02060d',
		horizonHex: '#071828',
		fogHex: '#040f1c',
		fogDensity: 0.0046,
		hemiIntensity: 0.56,
		keyIntensity: 0.88,
		rimIntensity: 0.46,
		cloudIntensity: 0.58,
		northGlow: 0.22,
		bloomStrength: 0.4,
		gridHex: '#00c4d8',
		bgHex: '#02070d',
		skylineGlow: 0.5,
		brightnessRank: 0.54
	},
	slums: {
		id: 'slums',
		zenithHex: '#020206',
		horizonHex: '#100b08',
		fogHex: '#090708',
		fogDensity: 0.0074,
		hemiIntensity: 0.34,
		keyIntensity: 0.48,
		rimIntensity: 0.38,
		cloudIntensity: 0.36,
		northGlow: 0.1,
		bloomStrength: 0.28,
		gridHex: '#664828',
		bgHex: '#040304',
		skylineGlow: 0.22,
		brightnessRank: 0.24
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
	'apartments',
	'slums',
	'outpost-village',
	'blackout-sector',
	'energy-plains'
];

/**
 * Classifies chunks into 7 cohesive macro-scale biomes (~192m Voronoi regions)
 * with curated quadrants around origin so exploration reaches every neighborhood fast.
 */
export function getCyberCityDistrict(cx: number, cz: number, seed = 2027): CyberCityDistrict {
	if (cx === 0 && cz >= -1 && cz <= 1) return 'boulevard';

	// Curated macro zones near origin covering all 7 biomes cleanly
	if (Math.abs(cx) <= 5 && Math.abs(cz) <= 5) {
		if (cx === 0) return cz <= -2 ? 'metropolis' : 'energy-plains';
		if (cx <= -1 && cz <= -1) return 'metropolis';
		if (cx <= -1 && cz >= 0 && cz <= 2) return 'apartments';
		if (cx <= -1 && cz >= 3) return 'energy-plains';
		if (cx >= 1 && cz <= -1) return 'outpost-village';
		if (cx >= 1 && cz >= 0 && cz <= 2) return 'slums';
		return 'blackout-sector';
	}

	// Arterial North/South ceremonial boulevard highway every 18 chunks along X=0
	if (cx === 0 && Math.abs(cz) % 7 <= 1) return 'boulevard';

	// Warped 6x6-chunk (~192m) Voronoi macro-biome field across 6 distinct districts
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
 * Emits a true 20-story ascendable skyscraper (76m-108m spire) with:
 * - Split-slab lower atrium stairs (G -> 2F -> 3F)
 * - Ascendable upper sky-decks at 5F (20m), 10F (40m), 15F (60m), and 20F Rooftop (76m)
 * - Unobstructed vertical exterior-edge Neon Light-Elevator shaft clearance at (bx - side*5.9, bz)
 */
function buildTwentyStorySkyscraper(
	push: PushFn,
	bx: number,
	bz: number,
	spireH: number,
	side: number,
	accent: string,
	isPowered: boolean,
	hasLockedUpper: boolean
): void {
	const coreW = 9.6;
	const coreD = 10.0;
	const slabT = 0.5;
	const y2Top = 4.2;
	const y3Top = 8.4;
	const frameCol = isPowered || !hasLockedUpper ? accent : '#22364c';
	const deckCol = isPowered || !hasLockedUpper ? '#00d8ff' : '#1b2c40';

	// 4 Corner megacolumns rising full 84m-108m height
	for (const [px, pz] of [
		[-4.6, -4.8],
		[4.6, -4.8],
		[-4.6, 4.8],
		[4.6, 4.8]
	]) {
		push({ t: 'pillar', x: bx + px, y: 0, z: bz + pz, sx: 1.15, sy: spireH, sz: 1.15, ry: 0, c: frameCol });
	}

	// Open framing outer wall + interior central elevator spine behind floors
	push({ t: 'wall', x: bx + side * 4.9, y: 0, z: bz, sx: 0.55, sy: 76.0, sz: 8.6, ry: 0, c: frameCol });

	// 2nd Floor split-slab + flush stair
	push({ t: 'platform', x: bx + 1.55, y: y2Top - slabT, z: bz, sx: 6.5, sy: slabT, sz: coreD, ry: 0, c: deckCol });
	push({ t: 'platform', x: bx - 3.25, y: y2Top - slabT, z: bz - 3.25, sx: 3.1, sy: slabT, sz: 3.5, ry: 0, c: deckCol });
	push({ t: 'ramp', x: bx - 3.2, y: 0, z: bz + 1.6, sx: 2.6, sy: y2Top, sz: 6.2, ry: 0, c: '#00f0ff' });

	// 3rd Floor split-slab + flush stair
	push({ t: 'platform', x: bx - 1.55, y: y3Top - slabT, z: bz, sx: 6.5, sy: slabT, sz: coreD, ry: 0, c: frameCol });
	push({ t: 'platform', x: bx + 3.25, y: y3Top - slabT, z: bz + 3.25, sx: 3.1, sy: slabT, sz: 3.5, ry: 0, c: frameCol });
	push({ t: 'ramp', x: bx + 3.2, y: y2Top, z: bz - 1.5, sx: 2.6, sy: y3Top - y2Top, sz: 6.0, ry: Math.PI, c: '#00ff9d' });

	// Upper Walkable Floors: 5F (20m), 10F (40m), 15F (60m), 20F Rooftop (76m)
	for (const fy of [20, 40, 60, 76]) {
		push({
			t: 'platform',
			x: bx,
			y: fy - slabT,
			z: bz,
			sx: coreW,
			sy: slabT,
			sz: coreD,
			ry: 0,
			c: fy === 76 ? accent : deckCol
		});
	}

	// Setback architectural crown monolith & spire above 20F roof (from 76m to spireH)
	if (spireH > 82) {
		push({
			t: 'cube',
			x: bx + side * 2.2,
			y: 76.0,
			z: bz,
			sx: 4.2,
			sy: spireH - 76.0,
			sz: 4.2,
			ry: 0,
			c: isPowered ? '#00ff9d' : frameCol
		});
	}

	push({
		t: 'jump-pad',
		x: bx - side * 6.8,
		y: 0,
		z: bz + 5.2,
		sx: 2.8,
		sy: 0.35,
		sz: 2.8,
		ry: 0,
		c: '#ff3366'
	});
}

/**
 * Deterministic per-chunk interactive stations (elevators, circuit puzzles, 20F antennas,
 * broken circuits, energy collector wells & street lamps) covering both (0,0) and all procedural chunks.
 */
export function getChunkInteractiveSpecs(
	seed: number,
	cx: number,
	cz: number,
	biome: EcosystemBiome
): ChunkInteractiveSpec[] {
	if (biome !== 'cyber-city') return [];
	const k = chunkKey(cx, cz);

	if (cx === 0 && cz === 0) {
		return [
			{
				kind: 'elevator-shaft',
				id: 'elev_0_0_west',
				buildingName: 'WEST SPIRE · 20F',
				x: -5.9,
				z: -6.0,
				baseY: 0,
				floors: [
					{ label: 'G', y: 0 },
					{ label: '2F', y: 4.2 },
					{ label: '3F', y: 8.4 },
					{ label: '5F', y: 20 },
					{ label: '10F', y: 40 },
					{ label: '15F', y: 60 },
					{ label: '20F ROOF', y: 76 }
				],
				chunkKey: k
			},
			{
				kind: 'elevator-shaft',
				id: 'elev_0_0_east',
				buildingName: 'EAST SPIRE · 20F',
				x: 5.9,
				z: -6.0,
				baseY: 0,
				floors: [
					{ label: 'G', y: 0 },
					{ label: '2F', y: 4.2 },
					{ label: '3F', y: 8.4 },
					{ label: '5F', y: 20 },
					{ label: '10F', y: 40 },
					{ label: '15F', y: 60 },
					{ label: '20F ROOF', y: 76 }
				],
				chunkKey: k
			},
			{
				kind: 'conduit-chain',
				id: 'conduit_0_0',
				nodes: [
					{ x: -1.8, y: 0, z: 4.5 },
					{ x: 0.0, y: 0, z: 2.5 },
					{ x: 1.8, y: 0, z: 0.5 }
				],
				chunkKey: k
			},
			{
				kind: 'reactor-puzzle',
				id: 'reactor_0_0',
				label: 'PLAZA CORE · 3x3 GRID',
				x: -4.2,
				y: 0,
				z: -2.0,
				tier: 1,
				unlocksElevator: false,
				chunkKey: k
			},
			{
				kind: 'rooftop-antenna',
				id: 'ant_0_0_20f',
				x: 12.0,
				y: 76.0,
				z: -8.5,
				chunkKey: k
			},
			{
				kind: 'broken-circuit',
				id: 'brk_0_0',
				x: -7.5,
				y: 0,
				z: 9.2,
				energyCost: 25,
				chunkKey: k
			},
			{
				kind: 'code-terminal',
				id: 'code_0_0',
				label: 'PLAZA DEBUG TERMINAL',
				x: 4.2,
				y: 0,
				z: -2.0,
				chunkKey: k
			}
		];
	}

	const ox = cx * PROCEDURAL_CHUNK_SIZE;
	const oz = cz * PROCEDURAL_CHUNK_SIZE;
	const district = getCyberCityDistrict(cx, cz, seed);
	const side = ((cx * 3 + cz * 5) & 1) === 0 ? 1 : -1;
	const h = hashChunkCoords(seed + 307, cx, cz);
	const specs: ChunkInteractiveSpec[] = [];

	if (district === 'metropolis') {
		const bx = ox + side * 9.5;
		const elevX = bx - side * 5.9;
		const hasLockedUpper = (h & 1) === 1;
		const tier: 1 | 2 = (h & 2) === 0 ? 1 : 2;
		specs.push({
			kind: 'elevator-shaft',
			id: `elev_${cx}_${cz}`,
			buildingName: hasLockedUpper ? `LOCKED SPIRE · 20F` : `METROPOLIS TOWER · 20F`,
			x: elevX,
			z: oz,
			baseY: 0,
			floors: [
				{ label: 'G', y: 0 },
				{ label: '2F', y: 4.2 },
				{ label: '5F', y: 20 },
				{ label: '10F', y: 40 },
				{ label: '15F', y: 60 },
				{ label: '20F ROOF', y: 76 }
			],
			lockedAboveY: hasLockedUpper ? 8.4 : undefined,
			chunkKey: k
		});
		specs.push({
			kind: 'rooftop-antenna',
			id: `ant_${cx}_${cz}`,
			x: bx - side * 1.5,
			y: 76,
			z: oz + 2.2,
			chunkKey: k
		});
		if (hasLockedUpper) {
			specs.push({
				kind: 'reactor-puzzle',
				id: `reactor_${cx}_${cz}`,
				label: tier === 2 ? 'SPIRE REACTOR · 4x4 GRID' : 'SPIRE RELAY · 3x3 GRID',
				x: bx - side * 6.0,
				y: 0,
				z: oz - 4.0,
				tier,
				unlocksElevator: true,
				chunkKey: k
			});
		} else {
			specs.push({
				kind: 'conduit-chain',
				id: `conduit_${cx}_${cz}`,
				nodes: [
					{ x: ox - side * 2.0, y: 0, z: oz - 5.0 },
					{ x: ox, y: 0, z: oz - 2.0 },
					{ x: ox + side * 2.2, y: 0, z: oz + 1.0 }
				],
				chunkKey: k
			});
		}
		return specs;
	}

	if (district === 'apartments') {
		const aptX = ox - side * 9.2;
		specs.push({
			kind: 'elevator-shaft',
			id: `elev_apt_${cx}_${cz}`,
			buildingName: 'RESIDENCE BLOCK · 7F',
			x: aptX + side * 5.7,
			z: oz - 1.5,
			baseY: 0,
			floors: [
				{ label: 'G', y: 0 },
				{ label: '2F', y: 3.8 },
				{ label: '4F', y: 11.4 },
				{ label: '6F', y: 19.0 },
				{ label: '7F ROOF', y: 26.6 }
			],
			chunkKey: k
		});
		specs.push({
			kind: 'broken-circuit',
			id: `brk_apt_${cx}_${cz}`,
			x: ox + side * 4.5,
			y: 0,
			z: oz + 6.5,
			energyCost: 25,
			chunkKey: k
		});
		specs.push({
			kind: 'street-lamp',
			id: `lamp_apt_${cx}_${cz}`,
			x: ox,
			y: 0,
			z: oz - 8.0,
			energyCost: 15,
			chunkKey: k
		});
		return specs;
	}

	if (district === 'slums') {
		specs.push({
			kind: 'broken-circuit',
			id: `brk_slum_${cx}_${cz}`,
			x: ox + side * 3.8,
			y: 0,
			z: oz + 4.5,
			energyCost: 25,
			chunkKey: k
		});
		specs.push({
			kind: 'street-lamp',
			id: `lamp_slum_${cx}_${cz}`,
			x: ox - side * 2.5,
			y: 0,
			z: oz - 7.5,
			energyCost: 15,
			chunkKey: k
		});
		specs.push({
			kind: 'code-terminal',
			id: `code_slum_${cx}_${cz}`,
			label: 'UNDERGRID PATCH NODE',
			x: ox - side * 3.8,
			y: 0,
			z: oz + 2.0,
			chunkKey: k
		});
		return specs;
	}

	if (district === 'outpost-village') {
		specs.push({
			kind: 'street-lamp',
			id: `lamp_vil_${cx}_${cz}`,
			x: ox + side * 3.5,
			y: 0,
			z: oz + 8.0,
			energyCost: 15,
			chunkKey: k
		});
		return specs;
	}

	if (district === 'blackout-sector') {
		const tier: 1 | 2 = (h & 1) === 0 ? 1 : 2;
		specs.push({
			kind: 'reactor-puzzle',
			id: `station_${cx}_${cz}`,
			label: tier === 2 ? 'SUBSTATION ALPHA · 4x4 GRID' : 'VILLAGE PLANT · 3x3 GRID',
			x: ox - side * 4.2,
			y: 0,
			z: oz + 6.5,
			tier,
			unlocksElevator: false,
			chunkKey: k
		});
		specs.push({
			kind: 'street-lamp',
			id: `lamp_blk_${cx}_${cz}`,
			x: ox + side * 4.2,
			y: 0,
			z: oz - 6.0,
			energyCost: 15,
			chunkKey: k
		});
		specs.push({
			kind: 'code-terminal',
			id: `code_blk_${cx}_${cz}`,
			label: 'BLACKOUT KERNEL TERMINAL',
			x: ox + side * 4.5,
			y: 0,
			z: oz + 6.5,
			chunkKey: k
		});
		return specs;
	}

	if (district === 'energy-plains') {
		specs.push({
			kind: 'energy-well',
			id: `well_${cx}_${cz}`,
			x: ox + side * 6.0,
			y: 0,
			z: oz - 4.0,
			chunkKey: k
		});
		return specs;
	}

	return specs;
}

/**
 * Deterministically generates 32x32m procedural chunk objects across all 7 contrasting
 * city districts, reacting dynamically to `poweredChunks` lighting restorations.
 */
export function generateProceduralChunkObjects(
	seed: number,
	cx: number,
	cz: number,
	biome: EcosystemBiome,
	removedIds?: ReadonlySet<string>,
	poweredChunks?: ReadonlySet<string>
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
		const isPowered = poweredChunks?.has(chunkKey(cx, cz)) ?? false;
		const side = ((cx * 3 + cz * 5) & 1) === 0 ? 1 : -1;
		const accent = rng() < 0.32 ? '#ff9e00' : '#00f0ff';

		const traceColor =
			district === 'blackout-sector' && !isPowered
				? '#122030'
				: district === 'slums' && !isPowered
					? '#4a3520'
					: district === 'energy-plains'
						? '#007a99'
						: '#00d8ff';
		push({
			t: 'pcb-trace',
			x: ox,
			y: 0,
			z: oz,
			sx: district === 'boulevard' ? 5.0 : district === 'slums' ? 2.4 : 3.4,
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
			for (const sxSign of [-1, 1]) {
				const ph = 72 + Math.floor(rng() * 20);
				push({ t: 'pillar', x: ox + sxSign * 12.2, y: 0, z: oz - 6, sx: 1.8, sy: ph, sz: 1.8, ry: 0, c: accent });
				push({ t: 'pillar', x: ox + sxSign * 12.2, y: 0, z: oz + 6, sx: 1.5, sy: ph * 0.78, sz: 1.5, ry: 0, c: '#00d8ff' });
			}
			return items;
		}

		if (district === 'metropolis') {
			const h = hashChunkCoords(seed + 307, cx, cz);
			const hasLockedUpper = (h & 1) === 1;
			const spireH = 84 + Math.floor(rng() * 26); // 84m-110m true 20-story+ skyscrapers
			const bx = ox + side * 9.5;
			buildTwentyStorySkyscraper(push, bx, oz, spireH, side, accent, isPowered, hasLockedUpper);

			// Secondary flanking skyscraper / podium on opposite side for rich metropolis density
			const oppX = ox - side * 10.6;
			const oppH = 56 + Math.floor(rng() * 32);
			push({
				t: 'cube',
				x: oppX,
				y: 0,
				z: oz - 4.0,
				sx: 6.4,
				sy: oppH,
				sz: 6.4,
				ry: 0,
				c: isPowered || !hasLockedUpper ? '#00d8ff' : '#1b2c40'
			});
			push({
				t: 'pillar',
				x: oppX + side * 3.4,
				y: 0,
				z: oz - 7.4,
				sx: 0.95,
				sy: oppH + 10,
				sz: 0.95,
				ry: 0,
				c: accent
			});
			if ((h & 2) === 0) {
				// Drivable elevated Motor Skyway overpass cutting along the opposite avenue lane
				push({ t: 'platform', x: oppX, y: 4.6, z: oz, sx: 5.0, sy: 0.5, sz: 12.0, ry: 0, c: '#00d8ff' });
				push({ t: 'slope', x: oppX, y: 0, z: oz + 9.5, sx: 5.0, sy: 5.1, sz: 7.0, ry: 0, c: '#ffe600' });
				push({ t: 'slope', x: oppX, y: 0, z: oz - 9.5, sx: 5.0, sy: 5.1, sz: 7.0, ry: Math.PI, c: '#ff9e00' });
			} else {
				push({
					t: 'platform',
					x: oppX,
					y: 4.0,
					z: oz + 6.5,
					sx: 6.2,
					sy: 0.45,
					sz: 6.2,
					ry: 0,
					c: '#00f0ff'
				});
				pushFlushExteriorRamp(push, {
					attachEdge: 'south',
					platX: oppX,
					platZ: oz + 6.5,
					platSx: 6.2,
					platSz: 6.2,
					platTopY: 4.45,
					baseY: 0,
					width: 2.6,
					length: 5.8,
					color: '#00ff9d'
				});
			}
			return items;
		}

		if (district === 'apartments') {
			// 7-Story Apartment District (~26.6m roofs) with balconies, courtyards & stairs
			const aptCol = isPowered ? '#00ff9d' : '#00d8ff';
			const trimCol = '#ff9e00';
			const aptX = ox - side * 9.2;
			const aptZ = oz - 1.5;

			// Building A: Walkable 7-story Apartment Block (floors at 3.8, 7.6, 11.4, 15.2, 19.0, 22.8, 26.6m)
			for (const [px, pz] of [
				[-4.2, -4.5],
				[4.2, -4.5],
				[-4.2, 4.5],
				[4.2, 4.5]
			]) {
				push({ t: 'pillar', x: aptX + px, y: 0, z: aptZ + pz, sx: 0.85, sy: 28.5, sz: 0.85, ry: 0, c: trimCol });
			}
			push({ t: 'cube', x: aptX - side * 1.4, y: 0, z: aptZ, sx: 5.4, sy: 26.2, sz: 7.4, ry: 0, c: aptCol });
			// 7 exterior cantilevered balcony ledges + rooftop terrace (stopping clean of elevator shaft at aptX + side*5.7)
			for (let floor = 1; floor <= 7; floor++) {
				const fy = floor * 3.8;
				push({
					t: 'platform',
					x: aptX,
					y: fy - 0.4,
					z: aptZ,
					sx: 8.8,
					sy: 0.4,
					sz: 9.4,
					ry: 0,
					c: floor === 7 ? trimCol : aptCol
				});
			}
			pushFlushExteriorRamp(push, {
				attachEdge: 'south',
				platX: aptX,
				platZ: aptZ,
				platSx: 8.8,
				platSz: 9.4,
				platTopY: 3.8,
				baseY: 0,
				rampOffset: -side * 1.5,
				width: 2.5,
				length: 5.5,
				color: '#00ff9d'
			});

			// Building B: Companion 7-story apartment tower across street
			const oppX = ox + side * 9.4;
			push({ t: 'cube', x: oppX, y: 0, z: oz - 6.5, sx: 7.6, sy: 25.0, sz: 7.6, ry: 0, c: aptCol });
			push({ t: 'platform', x: oppX, y: 12.0, z: oz - 6.5, sx: 8.8, sy: 0.4, sz: 8.8, ry: 0, c: trimCol });
			push({ t: 'platform', x: oppX, y: 25.0, z: oz - 6.5, sx: 8.6, sy: 0.4, sz: 8.6, ry: 0, c: aptCol });
			// Courtyard residential shelter & tree
			push({ t: 'firewall-bldg', x: oppX, y: 0, z: oz + 6.5, sx: 6.4, sy: 4.8, sz: 6.4, ry: side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5, c: '#00d8ff' });
			push({ t: 'gc-tree', x: ox + side * 2.8, y: 0, z: oz + 11.0, sx: 2.8, sy: 5.8, sz: 2.8, ry: 0, c: '#00ff9d' });
			push({ t: 'cache-bench', x: ox - side * 2.8, y: 0, z: oz + 10.5, sx: 3.2, sy: 0.5, sz: 2.2, ry: 0, c: '#00ff9d' });
			return items;
		}

		if (district === 'slums') {
			// Undergrid Slums (Fakir Mahallesi): dense, cramped 1-3 story container shacks + narrow alleys
			const rustA = isPowered ? '#00d8ff' : '#6e4522';
			const rustB = isPowered ? '#00ff9d' : '#2c4857';
			const rustC = isPowered ? '#ff9e00' : '#4a3828';

			// West tight stack of scrap shacks (cramped footprint + 2F deck)
			push({ t: 'cube', x: ox - 8.5, y: 0, z: oz - 8.0, sx: 5.6, sy: 3.6, sz: 5.2, ry: 0, c: rustA });
			push({ t: 'cube', x: ox - 7.8, y: 3.6, z: oz - 7.5, sx: 4.2, sy: 3.2, sz: 4.4, ry: 0, c: rustB });
			push({ t: 'cube', x: ox - 10.2, y: 0, z: oz + 1.0, sx: 4.8, sy: 4.2, sz: 6.4, ry: 0, c: rustC });
			push({ t: 'platform', x: ox - 5.8, y: 2.8, z: oz + 2.5, sx: 4.6, sy: 0.4, sz: 5.2, ry: 0, c: rustB });
			pushFlushExteriorRamp(push, {
				attachEdge: 'south',
				platX: ox - 5.8,
				platZ: oz + 2.5,
				platSx: 4.6,
				platSz: 5.2,
				platTopY: 3.2,
				baseY: 0,
				width: 2.1,
				length: 4.5,
				color: rustA
			});

			// East tight stack of salvaged shanties + overhead jury-rigged pipe beam
			push({ t: 'cube', x: ox + 7.2, y: 0, z: oz - 6.5, sx: 6.2, sy: 3.8, sz: 5.6, ry: 0, c: rustB });
			push({ t: 'cube', x: ox + 8.4, y: 3.8, z: oz - 5.8, sx: 4.4, sy: 4.6, sz: 4.0, ry: 0, c: rustA });
			push({ t: 'firewall-bldg', x: ox + 8.0, y: 0, z: oz + 6.5, sx: 6.0, sy: 4.2, sz: 6.0, ry: -Math.PI * 0.5, c: rustC });
			push({ t: 'cube', x: ox - 6.0, y: 0, z: oz + 10.5, sx: 5.2, sy: 3.4, sz: 4.6, ry: 0, c: rustB });
			// Low overhead improvised utility bridge crossing alley (height 5.0m)
			push({ t: 'wall', x: ox, y: 5.2, z: oz - 4.0, sx: 14.0, sy: 0.45, sz: 0.6, ry: 0, c: isPowered ? '#ff9e00' : '#5e4326' });
			push({ t: 'pillar', x: ox - 4.2, y: 0, z: oz - 10.5, sx: 0.5, sy: 8.5, sz: 0.5, ry: 0, c: rustA });
			push({ t: 'pillar', x: ox + 3.8, y: 0, z: oz + 9.5, sx: 0.5, sy: 7.5, sz: 0.5, ry: 0, c: rustB });
			return items;
		}

		if (district === 'energy-plains') {
			// Open unsettled wilderness (ZERO tall buildings) with raw energy pillars & circuit traces
			push({ t: 'pcb-trace', x: ox, y: 0, z: oz, sx: 26.0, sy: 0.08, sz: 2.2, ry: 0, c: '#006880' });
			push({
				t: 'gc-tree',
				x: ox + (rng() - 0.5) * 16,
				y: 0,
				z: oz + (rng() - 0.5) * 16,
				sx: 3.2,
				sy: 5.5 + rng() * 2.5,
				sz: 3.2,
				ry: 0,
				c: '#00ff9d'
			});
			if (rng() < 0.5) {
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
			// Illuminated dense low-rise settlement (4-14m) with enterable shelters, street pylons & flush terrace stairs
			push({
				t: 'firewall-bldg',
				x: ox - side * 9.0,
				y: 0,
				z: oz - 5.5,
				sx: 7.4,
				sy: 5.6,
				sz: 7.4,
				ry: side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5,
				c: '#00d8ff'
			});
			push({
				t: 'firewall-bldg',
				x: ox - side * 9.0,
				y: 0,
				z: oz + 6.5,
				sx: 6.6,
				sy: 4.8,
				sz: 6.6,
				ry: side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5,
				c: '#00ff9d'
			});
			const deckX = ox + side * 8.8;
			const deckZ = oz + 1.5;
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
			push({ t: 'gc-tree', x: ox + side * 9.2, y: 0, z: oz - 8.5, sx: 3.2, sy: 6.8, sz: 3.2, ry: 0, c: '#00f0ff' });
			push({ t: 'pillar', x: ox + side * 4.5, y: 0, z: oz - 10.0, sx: 0.65, sy: 9.5, sz: 0.65, ry: 0, c: '#ff9e00' });
			push({ t: 'cache-bench', x: deckX, y: 2.85, z: deckZ, sx: 3.4, sy: 0.55, sz: 3.4, ry: 0, c: '#00ff9d' });
			return items;
		}

		// 'blackout-sector': Dark unpowered dead settlement -> lights up vividly when poweredChunks includes this chunk!
		const structColA = isPowered ? '#00f0ff' : '#162233';
		const structColB = isPowered ? '#00ff9d' : '#1b293b';
		const pylonCol = isPowered ? '#ff9e00' : '#162233';
		push({
			t: 'firewall-bldg',
			x: ox - side * 9.0,
			y: 0,
			z: oz - 4.0,
			sx: 7.8,
			sy: 5.8,
			sz: 7.8,
			ry: side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5,
			c: structColA
		});
		push({
			t: 'firewall-bldg',
			x: ox - side * 9.0,
			y: 0,
			z: oz + 7.5,
			sx: 6.2,
			sy: 4.6,
			sz: 6.2,
			ry: side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5,
			c: structColB
		});
		push({
			t: 'cube',
			x: ox + side * 9.2,
			y: 0,
			z: oz + 2.5,
			sx: 6.4,
			sy: 11.0 + Math.floor(rng() * 6),
			sz: 6.4,
			ry: 0,
			c: structColB
		});
		push({
			t: 'pillar',
			x: ox + side * 6.0,
			y: 0,
			z: oz - 9.0,
			sx: 0.85,
			sy: 13.5,
			sz: 0.85,
			ry: 0,
			c: pylonCol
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
			c: structColA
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
			color: structColB
		});
		if (!isPowered && rng() < 0.75) {
			push({ t: 'ping-beacon', x: ox - side * 5.2, y: 0, z: oz + 8.5, sx: 0.8, sy: 5.2, sz: 0.8, ry: 0, c: '#7a3b10' });
		}
		return items;
	}

	if (biome === 'apocalypse') {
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
