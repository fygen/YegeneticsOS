import assert from 'node:assert/strict';
import test from 'node:test';
import { AiBotManager } from '../src/lib/engine/AiBotManager.ts';
import {
	computeFaceSnapPlacement,
	extractRegionPrefab,
	generateDragFillLine,
	stampRegionPrefab
} from '../src/lib/engine/BuilderMath.ts';
import { createStarterMap } from '../src/lib/engine/MapSlotStore.ts';
import {
	computeCeilingClampY,
	computeObstacleSurfaceY,
	doesVerticalRangeOverlap,
	type BoxObstacle
} from '../src/lib/engine/SlopeMath.ts';
import { validateWorldMap, type MapObjectDef } from '../src/lib/engine/WorldMapSchema.ts';
import { createWorldRules } from '../src/lib/engine/WorldRules.ts';

test('SlopeMath 3D clearance allows walking and riding underneath floating blocks & clamps ceiling hits', () => {
	const floatingBlock: BoxObstacle = {
		minX: -2,
		maxX: 2,
		minZ: -2,
		maxZ: 2,
		baseY: 3.0,
		topY: 5.0
	};
	const surfY = computeObstacleSurfaceY(0, 0, floatingBlock);
	assert.equal(surfY, 5.0);

	// Standing player (1.82m tall) and mounted Neon Motor (1.45m tall) pass cleanly under baseY = 3.0
	assert.equal(doesVerticalRangeOverlap(0, 1.82, floatingBlock, surfY, 0.42), false);
	assert.equal(doesVerticalRangeOverlap(0, 1.45, floatingBlock, surfY, 0.38), false);

	// Jumping mid-wall (feetY = 1.8, head = 3.62 -> overlaps [3.0, 5.0]) collides horizontally
	assert.equal(doesVerticalRangeOverlap(1.8, 1.82, floatingBlock, surfY, 0.42), true);

	// Standing on top (feetY = 5.0) does not collide horizontally
	assert.equal(doesVerticalRangeOverlap(5.0, 1.82, floatingBlock, surfY, 0.42), false);

	// Ceiling clamp when upward jump pushes head above baseY = 3.0
	const clamped = computeCeilingClampY(1.0, 1.4, 1.82, floatingBlock);
	assert.ok(clamped !== null && clamped <= 3.0 - 1.82);
	assert.equal(computeCeilingClampY(0, 0.4, 1.82, floatingBlock), null);
});

test('BuilderMath computeFaceSnapPlacement snaps flush to side, top, and underside faces', () => {
	const hit = { x: 4, y: 2, z: -6, sx: 2, sy: 2, sz: 2, ry: 0 };
	const size = { sx: 2, sy: 2, sz: 2 };

	// +X side face -> x = 6, same y = 2, z = -6
	const right = computeFaceSnapPlacement(hit, { x: 1, y: 0, z: 0 }, size, 0, 1);
	assert.deepEqual(right, { x: 6, y: 2, z: -6 });

	// -Z side face -> z = -8, same y = 2
	const north = computeFaceSnapPlacement(hit, { x: 0, y: 0, z: -1 }, size, 0, 1);
	assert.deepEqual(north, { x: 4, y: 2, z: -8 });

	// +Y top face -> y = 4
	const top = computeFaceSnapPlacement(hit, { x: 0, y: 1, z: 0 }, size, 0, 1);
	assert.deepEqual(top, { x: 4, y: 4, z: -6 });

	// -Y underside face -> y = 0
	const bottom = computeFaceSnapPlacement(hit, { x: 0, y: -1, z: 0 }, size, 0, 1);
	assert.deepEqual(bottom, { x: 4, y: 0, z: -6 });
});

test('BuilderMath extractRegionPrefab, stampRegionPrefab & generateDragFillLine work end-to-end', () => {
	const objs: MapObjectDef[] = [
		{ t: 'pillar', x: 0, y: 0, z: 0, sx: 2, sy: 4, sz: 2, c: '#00f0ff' },
		{ t: 'pillar', x: 4, y: 0, z: 0, sx: 2, sy: 4, sz: 2, c: '#00f0ff' },
		{ t: 'platform', x: 2, y: 4, z: 0, sx: 6, sy: 1, sz: 2, c: '#b44cff' },
		{ t: 'cube', x: 30, y: 0, z: 30, sx: 2, sy: 2, sz: 2 }
	];

	const extracted = extractRegionPrefab(objs, { x: -1, y: 0, z: -1 }, { x: 5, y: 5, z: 1 });
	assert.equal(extracted.blocks.length, 3);
	assert.deepEqual(extracted.indices, [0, 1, 2]);

	// Stamp rotated 90 degrees at anchor (10, 0, 10)
	const stamped = stampRegionPrefab(
		extracted.blocks,
		{ x: 10, y: 0, z: 10 },
		90,
		{ minX: -48, maxX: 48, minZ: -48, maxZ: 48 },
		50
	);
	assert.equal(stamped.length, 3);
	// Pillars originally spread along X (-2, +2 from avg 2) now spread along Z
	const dzSpan = Math.abs(stamped[0].z - stamped[1].z);
	assert.ok(Math.abs(dzSpan - 4) < 0.01);

	const line = generateDragFillLine({ x: 0, y: 2, z: 0 }, { x: 8, y: 2, z: 0 }, 2, 2);
	assert.equal(line.length, 5);
	assert.deepEqual(line[0], { x: 0, y: 2, z: 0 });
	assert.deepEqual(line[4], { x: 8, y: 2, z: 0 });
});

test('WorldMapSchema validates playerSpawns, teleporters, checkpoints, finish & legacy maps', () => {
	const stunt = createStarterMap('stunt', '1');
	const checkNew = validateWorldMap(stunt);
	assert.equal(checkNew.ok, true);
	assert.ok((checkNew.map?.playerSpawns?.length ?? 0) >= 1);
	assert.ok((checkNew.map?.interactables?.length ?? 0) >= 3);

	// Legacy v1 JSON without playerSpawns still passes cleanly
	const legacy = {
		ygMapVersion: 1,
		id: 'legacy-1',
		name: 'Legacy Box',
		mode: 'sandbox',
		bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20, maxY: 16 },
		objects: [{ t: 'cube', x: 0, y: 0, z: 0, sx: 2, sy: 2, sz: 2 }]
	};
	const checkLegacy = validateWorldMap(legacy);
	assert.equal(checkLegacy.ok, true);
	assert.equal(checkLegacy.map?.objects.length, 1);
});

test('AiBotManager spawns friendly/companion bots on exact pads, respawns there & walks under floating blocks', () => {
	const mgr = new AiBotManager();
	const bot = mgr.spawnBot({
		id: 'ally-1',
		name: 'ALLY-TEST',
		faction: 'friendly',
		kit: 'blade',
		x: -14,
		y: 4,
		z: 12
	});
	assert.equal(bot.spawnX, -14);
	assert.equal(bot.spawnY, 4);
	assert.equal(bot.spawnZ, 12);

	const rules = createWorldRules('arena');
	const hit = mgr.handleDiscHit(bot, 'p2', 'Rival', { ...rules, botDifficulty: 'easy' });
	if (hit === 'parried') {
		bot.desyncTimer = 0.05;
	}
	assert.ok(bot.desyncTimer > 0);

	// Advance past respawn timer in 0.05s clamped steps -> bot returns to its exact authored spawn pad
	for (let step = 0; step < 80 && bot.desyncTimer > 0; step++) {
		mgr.update(0.05, {
			scene: 'custom',
			rules,
			bounds: { minX: -48, maxX: 48, minZ: -48, maxZ: 48 },
			localPlayer: { id: 'p1', name: 'Me', x: 0, y: 1.75, z: 16, desynced: false },
			humanPeers: [],
			onThrowDisc: () => {}
		});
	}
	assert.equal(bot.desyncTimer, 0);
	assert.equal(bot.x, -14);
	assert.equal(bot.y, 4);
	assert.equal(bot.z, 12);

	// Ground-level bot underneath a floating bridge (baseY = 3.2) is NOT pushed away horizontally
	const runner = mgr.spawnBot({ id: 'enemy-2', name: 'ARES-U', faction: 'enemy', x: 0, y: 0, z: 0 });
	const bridge: BoxObstacle[] = [{ minX: -3, maxX: 3, minZ: -3, maxZ: 3, baseY: 3.2, topY: 4.2 }];
	mgr.update(0.016, {
		scene: 'custom',
		rules,
		bounds: { minX: -48, maxX: 48, minZ: -48, maxZ: 48 },
		localPlayer: { id: 'p1', name: 'Me', x: 0, y: 1.75, z: 10, desynced: false },
		humanPeers: [],
		obstacles: bridge,
		onThrowDisc: () => {}
	});
	assert.ok(Math.abs(runner.x) < 1.5 && Math.abs(runner.z) < 1.5);
});
