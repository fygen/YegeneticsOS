import test from 'node:test';
import assert from 'node:assert/strict';
import {
	createCircuitPuzzle,
	createWorldConduitChain,
	rotatePuzzleCell,
	rotateWorldConduitNode
} from '../src/lib/engine/PowerGridPuzzle.ts';
import {
	chunkKey,
	generateProceduralChunkObjects,
	getBiomeAtmosphereProfile,
	getChunkInteractiveSpecs,
	getCyberCityDistrict,
	type CyberCityDistrict
} from '../src/lib/engine/ProceduralChunkMath.ts';
import { createStarterMap } from '../src/lib/engine/MapSlotStore.ts';

function hexLuminance(hex: string): number {
	const clean = hex.replace('#', '');
	const r = parseInt(clean.slice(0, 2), 16) / 255;
	const g = parseInt(clean.slice(2, 4), 16) / 255;
	const b = parseInt(clean.slice(4, 6), 16) / 255;
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('Phase 9B generates all 7 city biomes including 20-story metropolis, 7-story apartments & undergrid slums', () => {
	const seen = new Set<CyberCityDistrict>();
	let saw20FRoof = false;
	let saw7FAptRoof = false;
	let sawDenseSlums = false;
	let sawAnt20F = false;
	let sawBlackoutPlant = false;

	for (let cz = -5; cz <= 5; cz++) {
		for (let cx = -5; cx <= 5; cx++) {
			const biome = getCyberCityDistrict(cx, cz, 2027);
			seen.add(biome);
			if (cx === 0 && cz === 0) continue;

			const objs = generateProceduralChunkObjects(2027, cx, cz, 'cyber-city');
			const specs = getChunkInteractiveSpecs(2027, cx, cz, 'cyber-city');

			if (biome === 'metropolis') {
				if (objs.some((o) => o.t === 'platform' && o.y >= 72)) saw20FRoof = true;
				const elev = specs.find((s) => s.kind === 'elevator-shaft');
				assert.ok(elev && elev.kind === 'elevator-shaft' && elev.floors.some((f) => f.y >= 76));
				if (specs.some((s) => s.kind === 'rooftop-antenna' && s.y >= 76)) sawAnt20F = true;
			} else if (biome === 'apartments') {
				const maxAptRoof = Math.max(0, ...objs.filter((o) => o.t === 'platform').map((o) => o.y + o.sy));
				assert.ok(maxAptRoof >= 24 && maxAptRoof <= 32, `Expected 7-story apartment roof ~26.6m, got ${maxAptRoof}`);
				saw7FAptRoof = true;
				assert.ok(specs.some((s) => s.kind === 'elevator-shaft' && s.floors.some((f) => f.label.includes('7F'))));
			} else if (biome === 'slums') {
				const maxH = Math.max(0, ...objs.map((o) => o.y + o.sy));
				assert.ok(objs.length >= 10, `Expected dense slums structures (>=10), got ${objs.length}`);
				assert.ok(maxH <= 14, `Expected low-rise slums <= 14m, got ${maxH}`);
				assert.ok(specs.some((s) => s.kind === 'broken-circuit'));
				sawDenseSlums = true;
			} else if (biome === 'blackout-sector') {
				if (specs.some((s) => s.kind === 'reactor-puzzle')) sawBlackoutPlant = true;
			}
		}
	}

	assert.equal(seen.size, 7);
	assert.ok(saw20FRoof && sawAnt20F, 'Expected 20F skyscraper decks and rooftop antennas');
	assert.ok(saw7FAptRoof, 'Expected 7-story apartment decks');
	assert.ok(sawDenseSlums, 'Expected dense undergrid slums chunks');
	assert.ok(sawBlackoutPlant, 'Expected blackout power-station reactor puzzle');

	// Verify atmosphere profile ordering covers slums & apartments cleanly
	assert.ok(
		getBiomeAtmosphereProfile('blackout-sector').brightnessRank <
			getBiomeAtmosphereProfile('slums').brightnessRank &&
			getBiomeAtmosphereProfile('slums').brightnessRank < getBiomeAtmosphereProfile('apartments').brightnessRank
	);

	// Starter map also features ascendable 20F skydecks (y >= 75m)
	const starter = createStarterMap('cyber-city', '9b');
	assert.ok(starter.objects.some((o) => o.t === 'platform' && o.y >= 75));
});

test('Phase 9B blackout chunk illumination flips structures from dark unlit slate to bright neon', () => {
	// (3, 4) is inside near-origin blackout-sector quadrant
	const cx = 3;
	const cz = 4;
	assert.equal(getCyberCityDistrict(cx, cz, 2027), 'blackout-sector');

	const darkObjs = generateProceduralChunkObjects(2027, cx, cz, 'cyber-city');
	const darkMaxLum = Math.max(
		...darkObjs
			.filter((o) => o.t === 'firewall-bldg' || o.t === 'cube')
			.map((o) => hexLuminance(o.c || '#162233'))
	);
	assert.ok(darkMaxLum < 0.2, `Expected unlit blackout max luminance < 0.2, got ${darkMaxLum}`);

	const litObjs = generateProceduralChunkObjects(2027, cx, cz, 'cyber-city', undefined, new Set([chunkKey(cx, cz)]));
	const litMinLum = Math.min(
		...litObjs
			.filter((o) => o.t === 'firewall-bldg' || o.t === 'cube')
			.map((o) => hexLuminance(o.c || '#00f0ff'))
	);
	assert.ok(litMinLum > 0.45, `Expected illuminated blackout luminance > 0.45, got ${litMinLum}`);
});

test('Phase 9B Tier 1 (3x3) and Tier 2 (4x4) circuit puzzles & 3D conduit chains solve deterministically', () => {
	for (const tier of [1, 2] as const) {
		let p = createCircuitPuzzle(`test-t${tier}`, 2027 + tier * 97, tier, `Tier ${tier}`);
		assert.equal(p.size, tier === 1 ? 3 : 4);
		assert.equal(p.solved, false);

		// Align every path tile to its solutionRot one step at a time
		for (let r = 0; r < p.size; r++) {
			for (let c = 0; c < p.size; c++) {
				const cell = p.cells[r][c];
				if (!cell.onPath) continue;
				while (p.cells[r][c].rot !== cell.solutionRot) {
					p = rotatePuzzleCell(p, r, c);
				}
			}
		}
		assert.equal(p.solved, true, `Tier ${tier} puzzle should solve once path rotations match solutionRot`);
	}

	// Verify 3D conduit chain completes when nodes align
	let chain = createWorldConduitChain('c-test', 404);
	assert.equal(chain.completed, false);
	for (let i = 0; i < chain.nodes.length; i++) {
		while (!chain.nodes[i].powered) {
			chain = rotateWorldConduitNode(chain, i);
		}
	}
	assert.equal(chain.completed, true);
	assert.equal(chain.poweredCount, 3);
});
