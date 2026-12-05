import assert from 'node:assert/strict';
import test from 'node:test';
import { createStarterMap } from '../src/lib/engine/MapSlotStore.ts';
import {
	evaluateTrailInteraction,
	pruneTrailSegments,
	type TrailSegment
} from '../src/lib/engine/NeonTrailMath.ts';
import {
	checkCrushCollision,
	mulberry32,
	PurgeSimulation,
	type DynamicBlockState
} from '../src/lib/engine/PurgeCollapseMath.ts';
import { decodeSignedSave, encodeSignedSave } from '../src/lib/engine/SaveProfileCodec.ts';
import { validateWorldMap, type MapObjectDef } from '../src/lib/engine/WorldMapSchema.ts';
import { createWorldRules, parseRuleValue } from '../src/lib/engine/WorldRules.ts';

test('NeonTrailMath supports banked rideable ramps, broadside crashes, self grace & timed vs permanent ribbons', () => {
	const bankedSeg: TrailSegment = {
		id: 'seg-banked',
		ownerId: 'p2',
		ownerName: 'Rival',
		color: '#ff3366',
		ax: 0,
		ay: 0,
		az: 10,
		bx: 0,
		by: 0,
		bz: -10,
		roll: 0.34, // leans toward positive X
		height: 1.65,
		age: 2.0,
		maxAge: 8
	};

	// Approaching from the banked side climbs smoothly like a ramp
	const ride = evaluateTrailInteraction(
		{ id: 'p1', x: 0.55, y: 0.4, z: 0, speed: 14, radius: 0.5 },
		[bankedSeg]
	);
	assert.equal(ride.kind, 'ride');
	if (ride.kind === 'ride') {
		assert.ok(ride.surfaceY > 0.2 && ride.surfaceY < 2.2);
	}

	// Upright broadside hit at high speed triggers crash DE-SYNCED
	const uprightSeg: TrailSegment = {
		...bankedSeg,
		id: 'seg-wall',
		roll: 0
	};
	const crash = evaluateTrailInteraction(
		{ id: 'p1', x: 0.1, y: 0.2, z: 0, speed: 15, radius: 0.5 },
		[uprightSeg]
	);
	assert.equal(crash.kind, 'crash');
	if (crash.kind === 'crash') {
		assert.equal(crash.killerId, 'p2');
	}

	// Low speed grazing is non-fatal
	const slow = evaluateTrailInteraction(
		{ id: 'p1', x: 0.1, y: 0.2, z: 0, speed: 5.0, radius: 0.5 },
		[uprightSeg]
	);
	assert.equal(slow.kind, 'none');

	// Self-tail grace buffer (1.2s) protects rider from immediate own trail spawn crash
	const selfRecent: TrailSegment = { ...uprightSeg, id: 'seg-self', ownerId: 'p1', age: 0.5 };
	assert.equal(
		evaluateTrailInteraction({ id: 'p1', x: 0.05, y: 0.2, z: 0, speed: 18, radius: 0.5 }, [selfRecent]).kind,
		'none'
	);

	// Timed vs Permanent trail pruning (maxAge = 0 persists forever)
	const permSeg: TrailSegment = { ...uprightSeg, id: 'seg-perm', age: 0, maxAge: 0 };
	const timedSeg: TrailSegment = { ...uprightSeg, id: 'seg-timed', age: 7.5, maxAge: 8 };
	const remaining = pruneTrailSegments([permSeg, timedSeg], 1.0);
	assert.equal(remaining.length, 1);
	assert.equal(remaining[0].id, 'seg-perm');
});

test('PurgeCollapseMath is deterministic by seed, dissolves Glitch ring/sectors, crushes & generates endless spire', () => {
	// Deterministic PRNG matches exactly across peers
	const rngA = mulberry32(4242);
	const rngB = mulberry32(4242);
	for (let i = 0; i < 12; i++) {
		assert.equal(rngA(), rngB());
	}

	// Ring glitch collapse dissolves outer static block while keeping center alive
	const glitchObjs: MapObjectDef[] = [
		{ t: 'platform', x: 0, y: 0, z: 0, sx: 6, sy: 1, sz: 6 },
		{ t: 'cube', x: 38, y: 0, z: 0, sx: 4, sy: 4, sz: 4 }
	];
	const glitchSim = new PurgeSimulation(
		{
			seed: 9001,
			variant: 'glitch',
			collapseStyle: 'ring',
			endless: false,
			hardcore: false,
			bounds: { minX: -48, maxX: 48, minZ: -48, maxZ: 48, maxY: 32 }
		},
		glitchObjs
	);
	for (let i = 0; i < 1000; i++) {
		glitchSim.step(0.05, { x: 0, z: 0, feetY: 1, headY: 2.8, radius: 0.45 });
	}
	assert.equal(glitchSim.getDissolvedIndices().has(1), true);
	assert.equal(glitchSim.getDissolvedIndices().has(0), false);

	// Sectors-only mode deterministically spawns corrupted zones over time
	const sectorSim = new PurgeSimulation(
		{
			seed: 9001,
			variant: 'glitch',
			collapseStyle: 'sectors',
			endless: false,
			hardcore: false,
			bounds: { minX: -48, maxX: 48, minZ: -48, maxZ: 48, maxY: 32 }
		},
		glitchObjs
	);
	for (let i = 0; i < 160; i++) {
		sectorSim.step(0.05, { x: 0, z: 0, feetY: 1, headY: 2.8, radius: 0.45 });
	}
	assert.ok(sectorSim.getSectors().length >= 1);

	// Swept crush collision detects falling block hitting player's head
	const fallingBlock: DynamicBlockState = {
		id: 'fall-1',
		sourceIndex: 0,
		kind: 'cube',
		behavior: 'falling',
		x: 0,
		y: 2.0,
		z: 0,
		prevX: 0,
		prevY: 2.5,
		prevZ: 0,
		baseX: 0,
		baseY: 0,
		baseZ: 0,
		sx: 4,
		sy: 2,
		sz: 4,
		ry: 0,
		color: '#ff3366',
		moveAxis: 'x',
		moveAmp: 4,
		moveSpeed: 1,
		phase: 0,
		crumbleTimer: 0.65,
		fallen: false,
		velY: -8.5,
		triggered: true,
		targetStopY: 0,
		procedural: false
	};
	assert.equal(
		checkCrushCollision({ x: 0, z: 0, feetY: 0.5, headY: 2.3, radius: 0.45 }, fallingBlock, 2.5),
		true
	);
	assert.equal(
		checkCrushCollision({ x: 8, z: 0, feetY: 0.5, headY: 2.3, radius: 0.45 }, fallingBlock, 2.5),
		false
	);

	// Escape + Endless spire generates procedural sky blocks as player climbs & recycles below voidY
	const escSim = new PurgeSimulation(
		{
			seed: 777,
			variant: 'escape',
			collapseStyle: 'both',
			endless: true,
			hardcore: false,
			bounds: { minX: -48, maxX: 48, minZ: -48, maxZ: 48, maxY: 96 }
		},
		[{ t: 'platform', x: 0, y: 0, z: 0, sx: 6, sy: 1, sz: 6, behavior: 'moving', moveAxis: 'x', moveAmp: 4, moveSpeed: 1.5 }]
	);
	const res = escSim.step(0.05, { x: 0, z: 0, feetY: 24, headY: 25.8, radius: 0.45 });
	assert.ok(res.spawnedProcedural.length >= 4);
	assert.ok(escSim.getDynamicObstacles().length >= 5);
});

test('Phase 5D templates, dynamic block validation, WorldRules extensions & .ygsave record fields', () => {
	for (const tpl of ['moto', 'purge-glitch', 'purge-run'] as const) {
		const map = createStarterMap(tpl, 't');
		const check = validateWorldMap(map);
		assert.equal(check.ok, true, `Template ${tpl} should validate cleanly: ${check.error}`);
	}

	const purgeRun = createStarterMap('purge-run', 'check');
	assert.ok(purgeRun.objects.some((o) => o.behavior === 'crumble'));
	assert.ok(purgeRun.objects.some((o) => o.behavior === 'moving'));
	assert.ok(purgeRun.objects.some((o) => o.behavior === 'falling'));

	assert.equal(parseRuleValue('trailLife', '0').value, 0);
	assert.equal(parseRuleValue('variant', 'escape').value, 'escape');
	assert.equal(parseRuleValue('collapse', 'sectors').value, 'sectors');
	const endlessRule = parseRuleValue('endless', 'on');
	assert.equal(endlessRule.ok, true);
	assert.equal(endlessRule.value, true);
	const motoRules = createWorldRules('moto');
	assert.equal(motoRules.trails, true);
	assert.equal(motoRules.trailLifeSec, 8);

	// Legacy save decode without Phase 5D stats + roundtrip with Phase 5D stats
	const legacyToken = encodeSignedSave({
		v: 1,
		nickname: 'NEO',
		color: '#00f0ff',
		hp: 100,
		maxHp: 100,
		energy: 90,
		maxEnergy: 100,
		credits: 120,
		kit: 'blade',
		unlockedIds: [],
		stats: { eliminations: 3, desyncs: 1, nodesCollected: 4 },
		theme: 'cyan',
		lang: 'tr',
		updatedAt: Date.now()
	});
	const decodedLegacy = decodeSignedSave(legacyToken);
	assert.equal(decodedLegacy.ok, true);
	if (decodedLegacy.ok) {
		assert.equal(decodedLegacy.profile.stats.bestPurgeSec, 0);
		assert.equal(decodedLegacy.profile.stats.bestPurgeAlt, 0);
		assert.equal(decodedLegacy.profile.stats.motoWins, 0);
	}

	const newToken = encodeSignedSave({
		v: 1,
		nickname: 'ACE',
		color: '#00ff9d',
		hp: 100,
		maxHp: 100,
		energy: 100,
		maxEnergy: 100,
		credits: 300,
		kit: 'disc',
		unlockedIds: [],
		stats: { eliminations: 5, desyncs: 0, nodesCollected: 8, bestPurgeSec: 94, bestPurgeAlt: 42, motoWins: 3 },
		theme: 'emerald',
		lang: 'en',
		updatedAt: Date.now()
	});
	const decodedNew = decodeSignedSave(newToken);
	assert.equal(decodedNew.ok, true);
	if (decodedNew.ok) {
		assert.equal(decodedNew.profile.stats.bestPurgeSec, 94);
		assert.equal(decodedNew.profile.stats.bestPurgeAlt, 42);
		assert.equal(decodedNew.profile.stats.motoWins, 3);
	}
});

test('Phase 5D.5 moving riderCarry, dynamic jump-pad & portal rule preset merge', () => {
	// Moving platform riderCarry delta when standing on top vs off-platform
	const carrySim = new PurgeSimulation(
		{
			seed: 42,
			variant: 'escape',
			collapseStyle: 'both',
			endless: false,
			hardcore: false,
			bounds: { minX: -24, maxX: 24, minZ: -24, maxZ: 24, maxY: 40 }
		},
		[{ t: 'platform', x: 0, y: 1, z: 0, sx: 6, sy: 1, sz: 6, behavior: 'moving', moveAxis: 'x', moveAmp: 5, moveSpeed: 2 }]
	);
	const firstStep = carrySim.step(0.1, { x: 0, z: 0, feetY: 1.5, headY: 3.3, radius: 0.45 });
	assert.ok(Math.abs(firstStep.riderCarry.dx) > 0.05, 'Standing on moving platform should carry rider along X');
	assert.equal(firstStep.riderCarry.dy, 0);
	assert.equal(firstStep.riderCarry.dz, 0);

	// Off-platform actor should receive zero carry
	const movingObs = carrySim.getDynamicObstacles()[0];
	const offStep = carrySim.step(0.1, { x: (movingObs.minX + movingObs.maxX) * 0.5 + 20, z: 20, feetY: 1.5, headY: 3.3, radius: 0.45 });
	assert.equal(offStep.riderCarry.dx, 0);
	assert.equal(offStep.riderCarry.dz, 0);

	// Dynamic jump-pad contact triggers hitDynamicJumpPad
	const padSim = new PurgeSimulation(
		{
			seed: 99,
			variant: 'glitch',
			collapseStyle: 'both',
			endless: false,
			hardcore: false,
			bounds: { minX: -24, maxX: 24, minZ: -24, maxZ: 24, maxY: 40 }
		},
		[{ t: 'jump-pad', x: 4, y: 1, z: 4, sx: 2.5, sy: 0.4, sz: 2.5, behavior: 'moving', moveAmp: 0 }]
	);
	const padHit = padSim.step(0.05, { x: 4, z: 4, feetY: 1.2, headY: 3.0, radius: 0.45 });
	assert.equal(padHit.hitDynamicJumpPad, true);
	const padMiss = padSim.step(0.05, { x: -10, z: -10, feetY: 1.2, headY: 3.0, radius: 0.45 });
	assert.equal(padMiss.hitDynamicJumpPad, false);

	// Portal merge behavior when opening a map in its native preset ('purge-run')
	const purgeRun = createStarterMap('purge-run', 'portal');
	const targetMode = purgeRun.mode === 'disc' ? 'arena' : purgeRun.mode; // 'purge'
	const presetRules = createWorldRules(targetMode);
	assert.equal(presetRules.purgeVariant, 'glitch');
	const mergedSameMode = purgeRun.mode === targetMode ? { ...presetRules, ...purgeRun.rules } : presetRules;
	assert.equal(mergedSameMode.purgeVariant, 'escape');
	assert.equal(mergedSameMode.purgeEndless, false);
});
