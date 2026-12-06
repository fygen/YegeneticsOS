import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateTrailInteraction, type TrailSegment } from '../src/lib/engine/NeonTrailMath.ts';
import {
	buildTeleporterLinks,
	getNextAutoTeleporterTag,
	resolveTeleporterDestination
} from '../src/lib/engine/TeleporterGraph.ts';
import { PurgeSimulation } from '../src/lib/engine/PurgeCollapseMath.ts';
import { generateProceduralChunkObjects } from '../src/lib/engine/ProceduralChunkMath.ts';
import type { MapInteractableDef } from '../src/lib/engine/WorldMapSchema.ts';

test('Phase 6A MotoArena directional crash, no false parallel self-kill, and walkable wall top', () => {
	const seg: TrailSegment = {
		id: 't1',
		ownerId: 'self',
		ownerName: 'ME',
		color: '#00f0ff',
		ax: 0,
		ay: 0,
		az: -20,
		bx: 0,
		by: 0,
		bz: 20,
		roll: 0,
		height: 1.65,
		age: 2.5,
		maxAge: 8
	};

	// Riding parallel next to own or enemy wall must NOT trigger crash
	const parallel = evaluateTrailInteraction(
		{ id: 'self', x: 0.45, y: 0.1, z: 0, speed: 22, radius: 0.7, dirX: 0, dirZ: -1 },
		[seg]
	);
	assert.equal(parallel.kind, 'none');

	// Turning away from wall must NOT trigger crash
	const away = evaluateTrailInteraction(
		{ id: 'self', x: 0.45, y: 0.1, z: 0, speed: 22, radius: 0.7, dirX: 1, dirZ: 0 },
		[seg]
	);
	assert.equal(away.kind, 'none');

	// Slamming straight into wall at high speed triggers crash (even own wall after grace)
	const headOn = evaluateTrailInteraction(
		{ id: 'self', x: 0.45, y: 0.3, z: 0, speed: 18, radius: 0.7, dirX: -1, dirZ: 0 },
		[seg]
	);
	assert.equal(headOn.kind, 'crash');

	// Walking on top of an upright wall returns 'ride' support surface
	const walkTop = evaluateTrailInteraction(
		{ id: 'other', x: 0.1, y: 1.55, z: 0, speed: 5, radius: 0.45, isOnFoot: true },
		[seg]
	);
	assert.equal(walkTop.kind, 'ride');
	if (walkTop.kind === 'ride') {
		assert.ok(Math.abs(walkTop.surfaceY - 1.65) < 0.05);
	}
});

test('Phase 6A TeleporterGraph auto-naming, bidirectional 1A<->1B, and multi-portal round-robin', () => {
	const pads: MapInteractableDef[] = [];
	const t1: MapInteractableDef = { id: 'p1', t: 'teleporter', x: 0, y: 0, z: 0, pairId: getNextAutoTeleporterTag(pads) };
	pads.push(t1);
	const t2: MapInteractableDef = { id: 'p2', t: 'teleporter', x: 4, y: 0, z: 0, pairId: getNextAutoTeleporterTag(pads) };
	pads.push(t2);
	const t3: MapInteractableDef = { id: 'p3', t: 'teleporter', x: 8, y: 0, z: 0, pairId: getNextAutoTeleporterTag(pads) };
	pads.push(t3);
	const t4: MapInteractableDef = { id: 'p4', t: 'teleporter', x: 12, y: 0, z: 0, pairId: getNextAutoTeleporterTag(pads) };
	pads.push(t4);

	assert.equal(t1.pairId, '1A');
	assert.equal(t2.pairId, '1B');
	assert.equal(t3.pairId, '2A');
	assert.equal(t4.pairId, '2B');

	const rr = new Map<string, number>();
	assert.equal(resolveTeleporterDestination('p1', pads, rr).dest?.id, 'p2');
	assert.equal(resolveTeleporterDestination('p2', pads, rr).dest?.id, 'p1');
	assert.equal(resolveTeleporterDestination('p3', pads, rr).dest?.id, 'p4');
	assert.equal(resolveTeleporterDestination('p4', pads, rr).dest?.id, 'p3');

	// Two 1A + one 1B -> entering 1B alternates between first 1A and second 1A
	const asym: MapInteractableDef[] = [
		{ id: 'a1', t: 'teleporter', x: 0, y: 0, z: 0, pairId: '1A' },
		{ id: 'a2', t: 'teleporter', x: 2, y: 0, z: 0, pairId: '1A' },
		{ id: 'b1', t: 'teleporter', x: 4, y: 0, z: 0, pairId: '1B' }
	];
	const rrAsym = new Map<string, number>();
	assert.equal(resolveTeleporterDestination('b1', asym, rrAsym).dest?.id, 'a1');
	assert.equal(resolveTeleporterDestination('b1', asym, rrAsym).dest?.id, 'a2');
	assert.equal(resolveTeleporterDestination('b1', asym, rrAsym).dest?.id, 'a1');

	// Full loop with two 1A + two 1B: 1A#1 -> 1B#1 -> 1A#2 -> 1B#2 -> 1A#1
	const ringPads: MapInteractableDef[] = [
		{ id: 'a1', t: 'teleporter', x: 0, y: 0, z: 0, pairId: '1A' },
		{ id: 'b1', t: 'teleporter', x: 2, y: 0, z: 0, pairId: '1B' },
		{ id: 'a2', t: 'teleporter', x: 4, y: 0, z: 0, pairId: '1A' },
		{ id: 'b2', t: 'teleporter', x: 6, y: 0, z: 0, pairId: '1B' }
	];
	const rrRing = new Map<string, number>();
	assert.equal(resolveTeleporterDestination('a1', ringPads, rrRing).dest?.id, 'b1');
	assert.equal(resolveTeleporterDestination('b1', ringPads, rrRing).dest?.id, 'a2');
	assert.equal(resolveTeleporterDestination('a2', ringPads, rrRing).dest?.id, 'b2');
	assert.equal(resolveTeleporterDestination('b2', ringPads, rrRing).dest?.id, 'a1');
	assert.equal(buildTeleporterLinks(ringPads).length, 4);
});

test('Phase 6A Dino-Run horizontal chase wall, Data Meteors & ProceduralChunkMath streaming delta', () => {
	const sim = new PurgeSimulation(
		{
			seed: 4040,
			variant: 'dino-run',
			collapseStyle: 'both',
			endless: true,
			hardcore: false,
			bounds: { minX: -48, maxX: 48, minZ: -200, maxZ: 60, maxY: 80 }
		},
		[{ t: 'cube', x: 0, y: 0, z: 40, sx: 10, sy: 2, sz: 10 }]
	);

	const initialChaseZ = sim.getChaseZ();
	let spawnedCorridor = 0;
	let sawMeteor = false;
	for (let i = 0; i < 45; i++) {
		const step = sim.step(0.05, { x: 0, z: -20 - i, feetY: 0, headY: 1.8, radius: 0.45 });
		spawnedCorridor += step.spawnedProcedural.length;
		if (sim.getMeteors().length > 0) sawMeteor = true;
	}
	assert.ok(sim.getChaseZ() < initialChaseZ, 'Dino-run chase wall should advance toward -Z');
	assert.ok(spawnedCorridor > 0, 'Endless Dino-run should generate procedural corridor ahead');
	assert.equal(sawMeteor, true, 'Dino-run should spawn incoming Data Meteors');

	// Deterministic procedural chunk generation & delta removal
	const chunkA = generateProceduralChunkObjects(2027, 1, -2, 'cyber-city');
	const chunkB = generateProceduralChunkObjects(2027, 1, -2, 'cyber-city');
	assert.equal(chunkA.length, chunkB.length);
	assert.ok(chunkA.length >= 3);
	const removedId = chunkA[0].id!;
	const chunkMinusOne = generateProceduralChunkObjects(2027, 1, -2, 'cyber-city', new Set([removedId]));
	assert.equal(chunkMinusOne.length, chunkA.length - 1);
	assert.equal(generateProceduralChunkObjects(2027, 0, 0, 'cyber-city').length, 0);
});
