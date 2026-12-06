import type { EcosystemBiome } from '../types.ts';
import { mulberry32 } from './PurgeCollapseMath.ts';
import type { MapObjectDef } from './WorldMapSchema.ts';

export const PROCEDURAL_CHUNK_SIZE = 32;
export const PROCEDURAL_CHUNK_RADIUS = 2;

export type CyberCityDistrict = 'metropolis-core' | 'skyway-corridor' | 'spire-parkour' | 'sanctuary-plaza';

export function getCyberCityDistrict(cx: number, cz: number, seed = 2027): CyberCityDistrict {
	if (cx === 0 && cz === 0) return 'metropolis-core';
	const idx = hashChunkCoords(seed + 19, cx, cz) % 4;
	if (idx === 0) return 'metropolis-core';
	if (idx === 1) return 'skyway-corridor';
	if (idx === 2) return 'spire-parkour';
	return 'sanctuary-plaza';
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
		const district = getCyberCityDistrict(cx, cz, seed);
		// Unobstructed cardinal obsidian-neon boulevard spine
		push({
			t: 'pcb-trace',
			x: ox,
			y: 0,
			z: oz,
			sx: 3.8,
			sy: 0.1,
			sz: PROCEDURAL_CHUNK_SIZE,
			ry: 0,
			c: '#00d8ff'
		});
		if (((cx + cz) & 1) === 0) {
			push({
				t: 'pcb-trace',
				x: ox,
				y: 0,
				z: oz,
				sx: PROCEDURAL_CHUNK_SIZE,
				sy: 0.1,
				sz: 3.4,
				ry: 0,
				c: '#00f0ff'
			});
		}

		const side = ((cx * 3 + cz * 5) & 1) === 0 ? 1 : -1;
		const accent = rng() < 0.28 ? '#ff9e00' : '#00f0ff';

		if (district === 'metropolis-core') {
			// Walkable 3-story Legacy Atrium Skyscraper with interior stairs & tall silhouette spires
			const bx = ox + side * 10;
			const bz = oz;
			const spireH = 22 + Math.floor(rng() * 14);
			for (const [px, pz] of [
				[-4.2, -4.5],
				[4.2, -4.5],
				[-4.2, 4.5],
				[4.2, 4.5]
			]) {
				push({ t: 'pillar', x: bx + px, y: 0, z: bz + pz, sx: 1.0, sy: spireH, sz: 1.0, ry: 0, c: accent });
			}
			// Side framing wall (front & back open lobby entry)
			push({ t: 'wall', x: bx + side * 4.4, y: 0, z: bz, sx: 0.65, sy: 8.2, sz: 9.0, ry: 0, c: '#00d8ff' });
			// 2nd & 3rd floor cantilevered platforms
			push({ t: 'platform', x: bx, y: 3.7, z: bz, sx: 9.2, sy: 0.45, sz: 9.8, ry: 0, c: '#00d8ff' });
			push({ t: 'platform', x: bx, y: 7.75, z: bz, sx: 9.2, sy: 0.45, sz: 9.8, ry: 0, c: accent });
			// Real climbable stairs (ground -> 2F -> 3F)
			push({ t: 'ramp', x: bx - side * 2.6, y: 0, z: bz + 1.8, sx: 2.6, sy: 3.9, sz: 6.2, ry: 0, c: '#00f0ff' });
			push({ t: 'ramp', x: bx + side * 1.4, y: 4.15, z: bz - 1.2, sx: 2.6, sy: 3.9, sz: 6.2, ry: Math.PI, c: '#00ff9d' });
			return items;
		}

		if (district === 'skyway-corridor') {
			// Drivable elevated Skyway overpass with flush start/end motor slopes above main avenue
			push({ t: 'platform', x: ox, y: 5.2, z: oz, sx: 5.2, sy: 0.55, sz: 18.0, ry: 0, c: '#00d8ff' });
			push({ t: 'slope', x: ox, y: 0, z: oz + 12.5, sx: 5.2, sy: 5.75, sz: 7.0, ry: 0, c: '#ffe600' });
			push({ t: 'slope', x: ox, y: 0, z: oz - 12.5, sx: 5.2, sy: 5.75, sz: 7.0, ry: Math.PI, c: '#ff9e00' });
			for (const [px, pz] of [
				[-3.2, -7.5],
				[3.2, -7.5],
				[-3.2, 7.5],
				[3.2, 7.5]
			]) {
				push({ t: 'pillar', x: ox + px, y: 0, z: oz + pz, sx: 0.9, sy: 5.6, sz: 0.9, ry: 0, c: '#00f0ff' });
			}
			push({ t: 'data-bus', x: ox + side * 6.5, y: 0, z: oz, sx: 2.4, sy: 0.22, sz: 26, ry: 0, c: '#00ff9d' });
			return items;
		}

		if (district === 'spire-parkour') {
			// Tiered vertical spire terraces + stairs + Jump Pad + tall Ping Beacon
			const sx = ox + side * 9.5;
			push({ t: 'platform', x: sx, y: 4.4, z: oz, sx: 6.8, sy: 0.5, sz: 6.8, ry: 0, c: '#00d8ff' });
			push({ t: 'ramp', x: sx, y: 0, z: oz + 6.5, sx: 2.8, sy: 4.6, sz: 6.2, ry: 0, c: '#00f0ff' });
			push({ t: 'platform', x: sx, y: 10.2, z: oz, sx: 5.8, sy: 0.5, sz: 5.8, ry: 0, c: '#b44cff' });
			push({ t: 'jump-pad', x: ox - side * 8.0, y: 0, z: oz + 4.0, sx: 2.8, sy: 0.35, sz: 2.8, ry: 0, c: '#ff3366' });
			push({ t: 'pillar', x: sx - 2.4, y: 0, z: oz - 2.4, sx: 0.9, sy: 26, sz: 0.9, ry: 0, c: accent });
			push({ t: 'pillar', x: sx + 2.4, y: 0, z: oz - 2.4, sx: 0.9, sy: 26, sz: 0.9, ry: 0, c: accent });
			push({ t: 'ping-beacon', x: sx, y: 10.7, z: oz, sx: 1.4, sy: 12.0, sz: 1.4, ry: 0, c: '#ffe600' });
			return items;
		}

		// 'sanctuary-plaza': minimalist enterable Firewall shelter + Energy Tree + walkable viewing deck
		push({
			t: 'firewall-bldg',
			x: ox - side * 9.5,
			y: 0,
			z: oz - 2.0,
			sx: 8.6,
			sy: 6.2,
			sz: 8.6,
			ry: side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5,
			c: '#00d8ff'
		});
		push({
			t: 'gc-tree',
			x: ox + side * 9.5,
			y: 0,
			z: oz - 5.0,
			sx: 3.4,
			sy: 7.4,
			sz: 3.4,
			ry: 0,
			c: '#00f0ff'
		});
		push({
			t: 'platform',
			x: ox + side * 9.0,
			y: 2.6,
			z: oz + 7.0,
			sx: 5.8,
			sy: 0.45,
			sz: 5.8,
			ry: 0,
			c: '#00d8ff'
		});
		push({
			t: 'ramp',
			x: ox + side * 4.5,
			y: 0,
			z: oz + 7.0,
			sx: 2.4,
			sy: 2.7,
			sz: 4.8,
			ry: side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5,
			c: '#00ff9d'
		});
		push({ t: 'cache-bench', x: ox - side * 8.5, y: 0, z: oz + 9.0, sx: 4.5, sy: 0.6, sz: 4.5, ry: 0, c: '#00ff9d' });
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
