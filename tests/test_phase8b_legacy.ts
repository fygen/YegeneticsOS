import test from 'node:test';
import assert from 'node:assert/strict';
import {
	generateProceduralChunkObjects,
	getCyberCityDistrict,
	type CyberCityDistrict
} from '../src/lib/engine/ProceduralChunkMath.ts';
import { createStarterMap } from '../src/lib/engine/MapSlotStore.ts';
import { validateWorldMap } from '../src/lib/engine/WorldMapSchema.ts';

test('Phase 8B Legacy cyber-city starter template uses native Builder blocks with walkable stairs & clear spawn', () => {
	const city = createStarterMap('cyber-city', '8b');
	assert.equal(city.infinite, true);
	assert.equal(city.biome, 'cyber-city');
	assert.equal(city.archWorld, undefined);
	assert.equal(city.voxelWorld, undefined);

	const check = validateWorldMap(city);
	assert.equal(check.ok, true);

	// Contains genuine multi-story functional Builder blocks
	assert.ok(city.objects.some((o) => o.t === 'ramp'));
	assert.ok(city.objects.some((o) => o.t === 'slope'));
	assert.ok(city.objects.some((o) => o.t === 'platform' && o.y >= 7));
	assert.ok(city.objects.some((o) => o.t === 'pillar' && o.sy >= 24));
	assert.ok(city.objects.some((o) => o.t === 'firewall-bldg'));
	assert.ok(city.objects.some((o) => o.t === 'gc-tree'));
	assert.ok(city.objects.some((o) => o.t === 'data-bus'));

	// Player spawn (0, 0.1, 12) is not inside any solid structural wall/pillar/slope
	const sp = city.playerSpawns![0];
	for (const o of city.objects) {
		if (o.t === 'pcb-trace' || o.t === 'data-bus') continue;
		const insideX = Math.abs(sp.x - o.x) <= o.sx * 0.5;
		const insideZ = Math.abs(sp.z - o.z) <= o.sz * 0.5;
		const overlapsY = o.y <= 1.8 && o.y + o.sy >= 0.2;
		assert.equal(insideX && insideZ && overlapsY, false, `Spawn overlaps block ${o.t} at (${o.x}, ${o.z})`);
	}
});

test('Phase 8B ProceduralChunkMath cyber-city builds all 5 macro biomes with delta removal', () => {
	const seenDistricts = new Set<CyberCityDistrict>();
	let sawStairs = false;
	let sawSlopeOverpass = false;
	let sawPlatformBridge = false;

	for (let cz = -4; cz <= 4; cz++) {
		for (let cx = -4; cx <= 4; cx++) {
			if (cx === 0 && cz === 0) {
				assert.equal(generateProceduralChunkObjects(2027, 0, 0, 'cyber-city').length, 0);
				continue;
			}
			const dist = getCyberCityDistrict(cx, cz, 2027);
			seenDistricts.add(dist);
			const objs = generateProceduralChunkObjects(2027, cx, cz, 'cyber-city');
			assert.ok(objs.length >= 3 && objs.length <= 24, `Minimalist block budget exceeded in (${cx},${cz}): ${objs.length}`);
			if (objs.some((o) => o.t === 'ramp')) sawStairs = true;
			if (objs.some((o) => o.t === 'slope')) sawSlopeOverpass = true;
			if (objs.some((o) => o.t === 'platform' && o.y >= 4)) sawPlatformBridge = true;
		}
	}

	assert.equal(seenDistricts.size, 5);
	assert.ok(sawStairs, 'Expected procedural walkable ramp stairs');
	assert.ok(sawSlopeOverpass, 'Expected procedural slope skyways');
	assert.ok(sawPlatformBridge, 'Expected elevated procedural platform decks');

	// Verify delta deletion filter works deterministically
	const raw = generateProceduralChunkObjects(2027, 1, 0, 'cyber-city');
	assert.ok(raw.length > 0 && raw[0].id);
	const filtered = generateProceduralChunkObjects(2027, 1, 0, 'cyber-city', new Set([raw[0].id!]));
	assert.equal(filtered.length, raw.length - 1);
});
