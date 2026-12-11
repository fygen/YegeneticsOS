import type { DaemonClass, EcosystemBiome, MapBlockBehavior } from '../types.ts';
import type { ArchModuleDef, ArchModuleKind } from './arch/ArchTerrainMath.ts';
import type { BotSpawnSpec } from './ActorSkillKit.ts';
import type { OsmVisualStyle } from './osm/OsmGeoMath.ts';
import type { WorldRuleConfig } from './WorldRules.ts';

const VALID_ARCH_KINDS = new Set<ArchModuleKind>([
	'light-bridge',
	'firewall-dome',
	'energy-pillar',
	'glass-deck',
	'arch-ramp',
	'relay-tower',
	'data-arch',
	'vault-tunnel',
	'corrupt-prism',
	'skyscraper-spire',
	'skyway-span',
	'glass-safehouse'
]);

export const MAX_MAP_OBJECTS = 2000;
export const MAX_MAP_BOTS = 6;

export type EcosystemObjectKind =
	| 'gc-tree'
	| 'firewall-bldg'
	| 'data-bus'
	| 'ping-beacon'
	| 'pcb-trace'
	| 'null-unit'
	| 'cache-bench';

export type MapObjectKind =
	| 'cube'
	| 'pillar'
	| 'wall'
	| 'platform'
	| 'ramp'
	| 'slope'
	| 'jump-pad'
	| EcosystemObjectKind;

export const ECOSYSTEM_KINDS = new Set<MapObjectKind>([
	'gc-tree',
	'firewall-bldg',
	'data-bus',
	'ping-beacon',
	'pcb-trace',
	'null-unit',
	'cache-bench'
]);

export interface MapObjectDef {
	id?: string;
	t: MapObjectKind;
	x: number;
	y: number;
	z: number;
	sx: number;
	sy: number;
	sz: number;
	ry?: number;
	c?: string;
	behavior?: MapBlockBehavior;
	moveAxis?: 'x' | 'y' | 'z';
	moveAmp?: number;
	moveSpeed?: number;
}

export interface MapVehicleDef {
	t: 'cycle' | 'copter';
	x: number;
	y: number;
	z: number;
	ry?: number;
	c?: string;
}

export interface MapEnergyNodeDef {
	x: number;
	y: number;
	z: number;
	energy?: number;
	credits?: number;
}

export interface MapInteractableDef {
	id: string;
	t: 'portal' | 'hack-door' | 'crystal' | 'finish' | 'teleporter' | 'checkpoint' | 'bot-spawner';
	x: number;
	y: number;
	z: number;
	faction?: 'enemy' | 'friendly';
	ry?: number;
	label?: string;
	targetMap?: string;
	minGame?: string;
	pairId?: string;
	order?: number;
	color?: string;
	reward?: {
		hp?: number;
		energy?: number;
		credits?: number;
	};
}

export interface MapSpawnPointDef {
	x: number;
	y: number;
	z: number;
	ry?: number;
}

export interface MapDaemonDef extends BotSpawnSpec {
	daemonClass?: DaemonClass;
}

export interface OsmWorldConfig {
	lat: number;
	lon: number;
	label: string;
	style?: OsmVisualStyle;
}

export interface WorldMapSchema {
	ygMapVersion: 1;
	id: string;
	name: string;
	mode: 'sandbox' | 'disc' | 'moto' | 'purge';
	theme?: string;
	infinite?: boolean;
	seed?: number;
	biome?: EcosystemBiome;
	osmWorld?: OsmWorldConfig;
	removedProceduralIds?: string[];
	voxelWorld?: boolean;
	voxelDeltas?: Array<[number, number, number, number]>;
	archWorld?: boolean;
	corruptedFrontier?: boolean;
	archModules?: ArchModuleDef[];
	removedArchIds?: string[];
	bounds: {
		minX: number;
		maxX: number;
		minZ: number;
		maxZ: number;
		maxY: number;
	};
	objects: MapObjectDef[];
	playerSpawns?: MapSpawnPointDef[];
	vehicles?: MapVehicleDef[];
	energyNodes?: MapEnergyNodeDef[];
	interactables?: MapInteractableDef[];
	rules?: Partial<WorldRuleConfig>;
	bots?: MapDaemonDef[];
}

const VALID_KINDS = new Set<MapObjectKind>([
	'cube',
	'pillar',
	'wall',
	'platform',
	'ramp',
	'slope',
	'jump-pad',
	'gc-tree',
	'firewall-bldg',
	'data-bus',
	'ping-beacon',
	'pcb-trace',
	'null-unit',
	'cache-bench'
]);
const VALID_MODES = new Set(['sandbox', 'disc', 'moto', 'purge']);
const VALID_BIOMES = new Set<EcosystemBiome>(['grid', 'cyber-city', 'apocalypse']);
const VALID_BEHAVIORS = new Set<MapBlockBehavior>(['static', 'crumble', 'moving', 'falling']);
const VALID_AXES = new Set(['x', 'y', 'z']);

function isFiniteNum(v: unknown): v is number {
	return typeof v === 'number' && Number.isFinite(v);
}

/**
 * Validates and sanitizes an untrusted JSON map (authored in-game, shared over P2P,
 * or generated from future OSM city exporters).
 */
export function validateWorldMap(raw: unknown): { ok: boolean; map?: WorldMapSchema; error?: string } {
	if (!raw || typeof raw !== 'object') {
		return { ok: false, error: 'Map payload must be a JSON object' };
	}

	const obj = raw as Record<string, unknown>;
	if (obj.ygMapVersion !== 1) {
		return { ok: false, error: 'Unsupported ygMapVersion (expected 1)' };
	}

	if (typeof obj.id !== 'string' || !obj.id.trim()) {
		return { ok: false, error: 'Map requires a non-empty string id' };
	}
	if (typeof obj.name !== 'string' || !obj.name.trim()) {
		return { ok: false, error: 'Map requires a non-empty string name' };
	}
	if (typeof obj.mode !== 'string' || !VALID_MODES.has(obj.mode)) {
		return { ok: false, error: 'Invalid map mode' };
	}

	const b = obj.bounds as Record<string, unknown> | undefined;
	if (
		!b ||
		!isFiniteNum(b.minX) ||
		!isFiniteNum(b.maxX) ||
		!isFiniteNum(b.minZ) ||
		!isFiniteNum(b.maxZ) ||
		!isFiniteNum(b.maxY) ||
		b.minX >= b.maxX ||
		b.minZ >= b.maxZ ||
		b.maxY <= 2
	) {
		return { ok: false, error: 'Invalid map bounds' };
	}

	if (!Array.isArray(obj.objects)) {
		return { ok: false, error: 'Map objects must be an array' };
	}
	if (obj.objects.length > MAX_MAP_OBJECTS) {
		return { ok: false, error: `Map exceeds ${MAX_MAP_OBJECTS} object budget` };
	}

	const sanitizedObjects: MapObjectDef[] = [];
	for (let i = 0; i < obj.objects.length; i++) {
		const item = obj.objects[i] as Record<string, unknown> | null;
		if (!item || typeof item.t !== 'string' || !VALID_KINDS.has(item.t as MapObjectKind)) {
			return { ok: false, error: `Invalid object kind at index ${i}` };
		}
		if (
			!isFiniteNum(item.x) ||
			!isFiniteNum(item.y) ||
			!isFiniteNum(item.z) ||
			!isFiniteNum(item.sx) ||
			!isFiniteNum(item.sy) ||
			!isFiniteNum(item.sz) ||
			item.sx <= 0 ||
			item.sy <= 0 ||
			item.sz <= 0
		) {
			return { ok: false, error: `Invalid coordinates/dimensions at index ${i}` };
		}
		const behavior =
			typeof item.behavior === 'string' && VALID_BEHAVIORS.has(item.behavior as MapBlockBehavior)
				? (item.behavior as MapBlockBehavior)
				: undefined;
		const moveAxis =
			typeof item.moveAxis === 'string' && VALID_AXES.has(item.moveAxis)
				? (item.moveAxis as 'x' | 'y' | 'z')
				: undefined;
		const moveAmp = isFiniteNum(item.moveAmp) ? Math.max(1, Math.min(18, item.moveAmp)) : undefined;
		const moveSpeed = isFiniteNum(item.moveSpeed) ? Math.max(0.4, Math.min(6, item.moveSpeed)) : undefined;

		sanitizedObjects.push({
			id: typeof item.id === 'string' ? item.id.slice(0, 32) : undefined,
			t: item.t as MapObjectKind,
			x: item.x,
			y: item.y,
			z: item.z,
			sx: item.sx,
			sy: item.sy,
			sz: item.sz,
			ry: isFiniteNum(item.ry) ? item.ry : 0,
			c: typeof item.c === 'string' ? item.c : undefined,
			...(behavior && behavior !== 'static' ? { behavior } : {}),
			...(moveAxis ? { moveAxis } : {}),
			...(moveAmp !== undefined ? { moveAmp } : {}),
			...(moveSpeed !== undefined ? { moveSpeed } : {})
		});
	}

	const vehicles: MapVehicleDef[] = Array.isArray(obj.vehicles)
		? obj.vehicles
				.filter((v): v is MapVehicleDef => {
					const r = v as Record<string, unknown> | null;
					return Boolean(
						r &&
							(r.t === 'cycle' || r.t === 'copter') &&
							isFiniteNum(r.x) &&
							isFiniteNum(r.y) &&
							isFiniteNum(r.z)
					);
				})
				.slice(0, 24)
		: [];

	const energyNodes: MapEnergyNodeDef[] = Array.isArray(obj.energyNodes)
		? obj.energyNodes
				.filter((n): n is MapEnergyNodeDef => {
					const r = n as Record<string, unknown> | null;
					return Boolean(r && isFiniteNum(r.x) && isFiniteNum(r.y) && isFiniteNum(r.z));
				})
				.slice(0, 64)
		: [];

	const interactables: MapInteractableDef[] = Array.isArray(obj.interactables)
		? obj.interactables
				.filter((ia): ia is MapInteractableDef => {
					const r = ia as Record<string, unknown> | null;
					return Boolean(
						r &&
							typeof r.id === 'string' &&
							(r.t === 'portal' ||
								r.t === 'hack-door' ||
								r.t === 'crystal' ||
								r.t === 'finish' ||
								r.t === 'teleporter' ||
								r.t === 'checkpoint' ||
								r.t === 'bot-spawner') &&
							isFiniteNum(r.x) &&
							isFiniteNum(r.y) &&
							isFiniteNum(r.z)
					);
				})
				.slice(0, 64)
		: [];

	const playerSpawns: MapSpawnPointDef[] = Array.isArray(obj.playerSpawns)
		? obj.playerSpawns
				.filter((sp): sp is MapSpawnPointDef => {
					const r = sp as Record<string, unknown> | null;
					return Boolean(r && isFiniteNum(r.x) && isFiniteNum(r.y) && isFiniteNum(r.z));
				})
				.map((sp) => ({
					x: sp.x,
					y: Math.max(0, sp.y),
					z: sp.z,
					...(isFiniteNum(sp.ry) ? { ry: sp.ry } : {})
				}))
				.slice(0, 6)
		: [];

	const rules =
		obj.rules && typeof obj.rules === 'object' && !Array.isArray(obj.rules)
			? (obj.rules as Partial<WorldRuleConfig>)
			: undefined;

	const bots: MapDaemonDef[] = Array.isArray(obj.bots)
		? obj.bots
				.filter((b): b is MapDaemonDef => Boolean(b && typeof b === 'object'))
				.slice(0, MAX_MAP_BOTS)
		: [];

	const infinite = obj.infinite === true ? true : undefined;
	const seed = isFiniteNum(obj.seed) ? Math.floor(obj.seed) : undefined;
	const biome =
		typeof obj.biome === 'string' && VALID_BIOMES.has(obj.biome as EcosystemBiome)
			? (obj.biome as EcosystemBiome)
			: undefined;
	const removedProceduralIds = Array.isArray(obj.removedProceduralIds)
		? obj.removedProceduralIds.filter((s): s is string => typeof s === 'string' && s.length <= 48).slice(0, 2000)
		: undefined;
	const voxelWorld = obj.voxelWorld === true ? true : undefined;
	const voxelDeltas: Array<[number, number, number, number]> | undefined = Array.isArray(obj.voxelDeltas)
		? obj.voxelDeltas
				.filter(
					(d): d is [number, number, number, number] =>
						Array.isArray(d) &&
						d.length === 4 &&
						isFiniteNum(d[0]) &&
						isFiniteNum(d[1]) &&
						isFiniteNum(d[2]) &&
						isFiniteNum(d[3])
				)
				.map((d) => [Math.floor(d[0]), Math.floor(d[1]), Math.floor(d[2]), d[3] >>> 0] as [number, number, number, number])
				.slice(0, 8000)
		: undefined;
	const archWorld = obj.archWorld === true ? true : undefined;
	const corruptedFrontier = obj.corruptedFrontier === true ? true : undefined;
	const archModules: ArchModuleDef[] | undefined = Array.isArray(obj.archModules)
		? obj.archModules
				.filter((m): m is ArchModuleDef => {
					const r = m as Record<string, unknown> | null;
					return Boolean(
						r &&
							typeof r.id === 'string' &&
							typeof r.kind === 'string' &&
							VALID_ARCH_KINDS.has(r.kind as ArchModuleKind) &&
							isFiniteNum(r.x) &&
							isFiniteNum(r.y) &&
							isFiniteNum(r.z) &&
							isFiniteNum(r.ry)
					);
				})
				.map((m) => ({
					id: m.id.slice(0, 48),
					kind: m.kind,
					x: m.x,
					y: m.y,
					z: m.z,
					ry: m.ry,
					...(typeof m.color === 'string' ? { color: m.color } : {}),
					...(m.procedural ? { procedural: true } : {})
				}))
				.slice(0, 1500)
		: undefined;
	const removedArchIds = Array.isArray(obj.removedArchIds)
		? obj.removedArchIds.filter((s): s is string => typeof s === 'string' && s.length <= 48).slice(0, 1500)
		: undefined;
	let osmWorld: OsmWorldConfig | undefined;
	if (obj.osmWorld && typeof obj.osmWorld === 'object' && !Array.isArray(obj.osmWorld)) {
		const ow = obj.osmWorld as Record<string, unknown>;
		if (
			isFiniteNum(ow.lat) &&
			ow.lat >= -85.0512 &&
			ow.lat <= 85.0512 &&
			isFiniteNum(ow.lon) &&
			ow.lon >= -180 &&
			ow.lon <= 180
		) {
			osmWorld = {
				lat: ow.lat,
				lon: ow.lon,
				label: typeof ow.label === 'string' && ow.label.trim() ? ow.label.trim().slice(0, 64) : 'OSM Sector',
				style: ow.style === 'daylight' ? 'daylight' : 'cyber'
			};
		}
	}

	return {
		ok: true,
		map: {
			ygMapVersion: 1,
			id: obj.id.trim().slice(0, 48),
			name: obj.name.trim().slice(0, 48),
			mode: obj.mode as WorldMapSchema['mode'],
			theme: typeof obj.theme === 'string' ? obj.theme : undefined,
			...(infinite ? { infinite } : {}),
			...(seed !== undefined ? { seed } : {}),
			...(biome ? { biome } : {}),
			...(osmWorld ? { osmWorld } : {}),
			...(removedProceduralIds && removedProceduralIds.length ? { removedProceduralIds } : {}),
			...(voxelWorld ? { voxelWorld } : {}),
			...(voxelDeltas && voxelDeltas.length ? { voxelDeltas } : {}),
			...(archWorld ? { archWorld } : {}),
			...(corruptedFrontier ? { corruptedFrontier } : {}),
			...(archModules && archModules.length ? { archModules } : {}),
			...(removedArchIds && removedArchIds.length ? { removedArchIds } : {}),
			bounds: {
				minX: b.minX,
				maxX: b.maxX,
				minZ: b.minZ,
				maxZ: b.maxZ,
				maxY: b.maxY
			},
			objects: sanitizedObjects,
			...(playerSpawns.length ? { playerSpawns } : {}),
			vehicles,
			energyNodes,
			interactables,
			...(rules ? { rules } : {}),
			...(bots.length ? { bots } : {})
		}
	};
}
