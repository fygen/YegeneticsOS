import type { EcosystemBiome } from '../types.ts';
import { mulberry32 } from './PurgeCollapseMath.ts';
import type { MapObjectDef } from './WorldMapSchema.ts';

export const PROCEDURAL_CHUNK_SIZE = 32;
export const PROCEDURAL_CHUNK_RADIUS = 2;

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

	const push = (obj: Omit<MapObjectDef, 'id'>) => {
		const id = `p_${cx}_${cz}_${seq++}`;
		if (removedIds && removedIds.has(id)) return;
		items.push({ id, ...obj });
	};

	if (biome === 'cyber-city') {
		// 90-deg PCB boulevard trace through chunk center + 45-deg cross-branch
		push({
			t: 'pcb-trace',
			x: ox,
			y: 0,
			z: oz,
			sx: 3.4,
			sy: 0.12,
			sz: PROCEDURAL_CHUNK_SIZE,
			ry: 0,
			c: '#00f0ff'
		});
		if ((Math.abs(cx + cz) & 1) === 0) {
			push({
				t: 'pcb-trace',
				x: ox + 8,
				y: 0,
				z: oz,
				sx: 2.2,
				sy: 0.12,
				sz: 18,
				ry: Math.PI / 4,
				c: '#00ff9d'
			});
		}
		// Hollow Firewall shelter building in alternating blocks
		if (rng() < 0.72) {
			const bx = ox + (rng() < 0.5 ? -9 : 9);
			const bz = oz + (rng() - 0.5) * 10;
			push({
				t: 'firewall-bldg',
				x: bx,
				y: 0,
				z: bz,
				sx: 9,
				sy: 6.5,
				sz: 9,
				ry: 0,
				c: '#00d8ff'
			});
		}
		// Garbage-Collector Energy Tree
		if (rng() < 0.85) {
			push({
				t: 'gc-tree',
				x: ox + (rng() - 0.5) * 14,
				y: 0,
				z: oz + (rng() - 0.5) * 14,
				sx: 3.6,
				sy: 7.2,
				sz: 3.6,
				c: '#00f0ff'
			});
		}
		// Data Bus / Ping Beacon / Null Unit / Cache Bench mix
		const roll = rng();
		if (roll < 0.4) {
			push({
				t: 'data-bus',
				x: ox - 5,
				y: 0,
				z: oz,
				sx: 2.6,
				sy: 0.24,
				sz: 24,
				c: '#00ff9d'
			});
		} else if (roll < 0.7) {
			push({
				t: 'ping-beacon',
				x: ox + 5,
				y: 0,
				z: oz + 6,
				sx: 1.6,
				sy: 8.5,
				sz: 1.6,
				c: '#ffe600'
			});
		} else {
			push({
				t: 'cache-bench',
				x: ox - 4,
				y: 0,
				z: oz - 5,
				sx: 4.5,
				sy: 0.65,
				sz: 4.5,
				c: '#00f0ff'
			});
			push({
				t: 'null-unit',
				x: ox + 5,
				y: 0,
				z: oz - 5,
				sx: 2.0,
				sy: 2.2,
				sz: 2.0,
				c: '#b44cff'
			});
		}
		// Elevated parkour / stunt bridge occasionally linking blocks
		if (rng() < 0.45) {
			push({
				t: 'platform',
				x: ox + (rng() - 0.5) * 12,
				y: 4 + Math.floor(rng() * 3) * 2,
				z: oz + (rng() - 0.5) * 12,
				sx: 6,
				sy: 0.8,
				sz: 6,
				c: '#b44cff'
			});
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
