import test from 'node:test';
import assert from 'node:assert/strict';
import {
	buildTacticalGrid,
	computeCompassCardinals,
	computeCompassOffset
} from '../src/lib/engine/CityNavMath.ts';
import { applyMapLiveOp, canPeerApplyLiveOp } from '../src/lib/engine/MapLiveSync.ts';
import { createStarterMap } from '../src/lib/engine/MapSlotStore.ts';
import {
	createDefaultSaveProfile,
	decodeSignedSave,
	encodeSignedSave
} from '../src/lib/engine/SaveProfileCodec.ts';

test('Phase 10A computeCompassOffset & computeCompassCardinals follow camera yaw accurately', () => {
	// Facing North (yaw = 0 -> -Z): North target is centered (offset ~ 0)
	const north = computeCompassOffset(0, 0, 0, 0, -40);
	assert.equal(north.visible, true);
	assert.ok(Math.abs(north.offset) < 0.01);
	assert.equal(north.distM, 40);

	// East target (+X) while facing North (yaw = 0) appears on right side (offset ~ +1)
	const east = computeCompassOffset(0, 0, 0, 40, 0);
	assert.equal(east.visible, true);
	assert.ok(east.offset > 0.9);

	// South target (+Z) while facing North (yaw = 0) is behind camera (visible === false)
	const south = computeCompassOffset(0, 0, 0, 0, 40);
	assert.equal(south.visible, false);

	// Turning right toward East (yaw = -PI/2) centers East cardinal 'D' / 'E'
	const ticksTr = computeCompassCardinals(-Math.PI * 0.5, 'tr');
	const eastTickTr = ticksTr.find((t) => t.label === 'D');
	assert.ok(eastTickTr && Math.abs(eastTickTr.offset) < 0.05);

	const ticksEn = computeCompassCardinals(0, 'en');
	const northTickEn = ticksEn.find((t) => t.label === 'N');
	assert.ok(northTickEn && Math.abs(northTickEn.offset) < 0.05);
});

test('Phase 10A buildTacticalGrid produces exact dimensions, biomes & powered chunk states', () => {
	const powered = new Set(['3,4']);
	const grid = buildTacticalGrid(0, 0, 2027, powered, 5);
	assert.equal(grid.length, 121); // 11 x 11
	const center = grid.find((c) => c.cx === 0 && c.cz === 0);
	assert.ok(center && center.isPlayerChunk && center.biome === 'boulevard');

	const lit = grid.find((c) => c.cx === 3 && c.cz === 4);
	assert.ok(lit && lit.biome === 'blackout-sector' && lit.powered === true);
});

test('Phase 10A SaveProfileCodec preserves cityProgress across signed .ygsave roundtrip & rejects tampering', () => {
	const prof = createDefaultSaveProfile();
	prof.cityProgress = {
		poweredChunks: ['3,4', '-2,-1'],
		solvedIds: ['code_3_4', 'ant_0_0_20f'],
		antennasAligned: 1,
		terminalsSolved: 1,
		reactorsSolved: 0,
		lampsLit: 2
	};
	const token = encodeSignedSave(prof);
	const decoded = decodeSignedSave(token);
	assert.equal(decoded.ok, true);
	if (decoded.ok) {
		assert.deepEqual(decoded.profile.cityProgress, prof.cityProgress);
	}

	const tampered = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0');
	const bad = decodeSignedSave(tampered);
	assert.equal(bad.ok, false);
});

test('Phase 10A MapLiveSync supports cooperative P2P chunk-power synchronization', () => {
	assert.equal(
		canPeerApplyLiveOp({
			isHost: true,
			allowGuestBuild: false,
			isSenderHost: false,
			op: 'chunk-power'
		}),
		true
	);
	const baseMap = createStarterMap('cyber-city', '10a');
	const res = applyMapLiveOp(baseMap, {
		op: 'chunk-power',
		cx: 3,
		cz: 4,
		powered: true,
		solvedId: 'code_3_4'
	});
	assert.deepEqual(res.poweredChunkOp, {
		cx: 3,
		cz: 4,
		powered: true,
		solvedId: 'code_3_4'
	});
});
