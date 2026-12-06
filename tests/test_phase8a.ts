import test from 'node:test';
import assert from 'node:assert/strict';
import {
	generateSectorArchModules,
	sampleArchBiome,
	type ArchModuleDef
} from '../src/lib/engine/arch/ArchTerrainMath.ts';
import {
	buildModuleObstacles,
	getModulePickBounds,
	getSkyscraperHeight
} from '../src/lib/engine/arch/ArchModuleCatalog.ts';
import { createStarterMap } from '../src/lib/engine/MapSlotStore.ts';
import { validateWorldMap } from '../src/lib/engine/WorldMapSchema.ts';

test('Phase 8A origin metropolis spawns towering skyscrapers and elevated skyway around open boulevard', () => {
	const mods0 = generateSectorArchModules(0, 0, 2027);
	const spires = mods0.filter((m) => m.kind === 'skyscraper-spire');
	const skyways = mods0.filter((m) => m.kind === 'skyway-span');

	assert.ok(spires.length >= 2, 'Expected flanking skyscraper spires at origin metropolis');
	assert.ok(skyways.length >= 1, 'Expected elevated skyway crossing the boulevard');
	assert.ok(skyways[0].y >= 12, 'Elevated skyway should sit cleanly overhead');

	// Verify spawn point (0, 0, 10) is NOT inside any solid obstacle wall
	for (const m of mods0) {
		for (const b of buildModuleObstacles(m)) {
			const insideFootprint = 0 >= b.minX && 0 <= b.maxX && 10 >= b.minZ && 10 <= b.maxZ;
			const atSpawnHeight = (b.baseY ?? 0) <= 1.75 && b.topY >= 0.1;
			assert.equal(insideFootprint && atSpawnHeight, false, `Spawn blocked by ${m.id}`);
		}
	}
});

test('Phase 8A skyscraper lobby, skyway deck, and Outlands glass safehouse collision physics', () => {
	const spire: ArchModuleDef = { id: 'sp-1', kind: 'skyscraper-spire', x: -15, y: 0, z: -10, ry: Math.PI * 0.5 };
	const spireH = getSkyscraperHeight(spire);
	assert.ok(spireH >= 48 && spireH <= 91);

	const spireBoxes = buildModuleObstacles(spire);
	assert.equal(spireBoxes.length, 6);
	assert.ok(spireBoxes[5].topY === spireH, 'Rooftop landing pad top matches getSkyscraperHeight');
	const pick = getModulePickBounds(spire);
	assert.ok(pick.maxY >= spireH);

	const skyway: ArchModuleDef = { id: 'sw-1', kind: 'skyway-span', x: 0, y: 13.5, z: -15, ry: 0 };
	const swBoxes = buildModuleObstacles(skyway);
	assert.equal(swBoxes.length, 3); // roadway deck + 2 curb barriers
	assert.ok(swBoxes[0].maxZ - swBoxes[0].minZ >= 25.5);

	const safe: ArchModuleDef = { id: 'sh-1', kind: 'glass-safehouse', x: 40, y: 4, z: -40, ry: 0 };
	const shBoxes = buildModuleObstacles(safe);
	assert.equal(shBoxes.length, 5); // backlit floor + 3 glass walls (open +Z) + cantilevered roof
});

test('Phase 8A outer biome sectors & WorldMapSchema monumental module validation', () => {
	let sawSafehouse = false;
	let sawPrism = false;
	let sawVault = false;
	let sawOuterSpire = false;

	for (let cz = -8; cz <= 8; cz++) {
		for (let cx = -8; cx <= 8; cx++) {
			if (cx === 0 && cz === 0) continue;
			const b = sampleArchBiome(cx * 32, cz * 32, 2027).biome;
			const mods = generateSectorArchModules(cx, cz, 2027);
			if (b === 'quarantine') {
				if (mods.some((m) => m.kind === 'glass-safehouse')) sawSafehouse = true;
				if (mods.some((m) => m.kind === 'corrupt-prism')) sawPrism = true;
			} else if (b === 'heap-waste') {
				if (mods.some((m) => m.kind === 'vault-tunnel')) sawVault = true;
			} else if (b === 'ram-plains' || b === 'core-monoliths') {
				if (mods.some((m) => m.kind === 'skyscraper-spire')) sawOuterSpire = true;
			}
		}
	}

	assert.ok(sawOuterSpire, 'Expected skyscrapers in outer metropolis sectors');
	assert.ok(sawVault, 'Expected subterranean vault tunnels in sub-grid transit biome');
	assert.ok(sawSafehouse, 'Expected glass safehouse in obsidian outlands biome');
	assert.ok(sawPrism, 'Expected corrupt prism shards in outlands biome');

	const base = createStarterMap('cyber-city', '8a');
	const check = validateWorldMap({
		...base,
		archModules: [
			{ id: 'm1', kind: 'skyscraper-spire', x: 20, y: 0, z: 20, ry: 0 },
			{ id: 'm2', kind: 'skyway-span', x: 0, y: 14, z: 24, ry: 0 },
			{ id: 'm3', kind: 'glass-safehouse', x: -24, y: 2, z: -24, ry: 0 }
		]
	});
	assert.equal(check.ok, true);
	assert.equal(check.map?.archModules?.length, 3);
});
