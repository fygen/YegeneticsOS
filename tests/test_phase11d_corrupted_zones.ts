import test from 'node:test';
import assert from 'node:assert/strict';
import {
	advanceCoreRepair,
	disableRelayInZone,
	generateFrontierZones,
	generateOsmAnomalyPockets,
	hackEnemyDoorway,
	recordCorruptedBotCleared
} from '../src/lib/engine/CorruptedZoneMath.ts';
import { createStarterMap } from '../src/lib/engine/MapSlotStore.ts';
import { validateWorldMap } from '../src/lib/engine/WorldMapSchema.ts';
import { applyMapLiveOp, canPeerApplyLiveOp } from '../src/lib/engine/MapLiveSync.ts';
import { createDefaultSaveProfile, decodeSignedSave, encodeSignedSave } from '../src/lib/engine/SaveProfileCodec.ts';

test('Phase 11D generateOsmAnomalyPockets is deterministic, skips water, and stays >= 120m from spawn', () => {
	const pocketsA = generateOsmAnomalyPockets({
		originLat: 41.0266,
		originLon: 29.0156,
		playerX: 400,
		playerZ: -350,
		sampleElevM: () => 18,
		seaLevelWorldY: 0
	});
	const pocketsB = generateOsmAnomalyPockets({
		originLat: 41.0266,
		originLon: 29.0156,
		playerX: 400,
		playerZ: -350,
		sampleElevM: () => 18,
		seaLevelWorldY: 0
	});

	assert.ok(pocketsA.length >= 1, 'Expected at least 1 land anomaly pocket around (400, -350)');
	assert.deepEqual(
		pocketsA.map((p) => p.id),
		pocketsB.map((p) => p.id)
	);
	for (const p of pocketsA) {
		assert.ok(Math.hypot(p.x, p.z) >= 120, `Expected pocket >= 120m from spawn, got ${Math.hypot(p.x, p.z)}`);
		assert.equal(typeof p.lat, 'number');
		assert.equal(typeof p.lon, 'number');
		assert.equal(p.relays.length, 3);
	}

	// Submerged terrain yields zero anomaly pockets
	const underwaterOnly = generateOsmAnomalyPockets({
		originLat: 41.0266,
		originLon: 29.0156,
		playerX: 400,
		playerZ: -350,
		sampleElevM: () => -3.5,
		seaLevelWorldY: 0
	});
	assert.equal(underwaterOnly.length, 0);
});

test('Phase 11D supports all 3 independent zone liberation paths (stealth-relays, core-repair, wave-clear)', () => {
	const z1 = generateFrontierZones(2027)[0];
	const r1 = disableRelayInZone(z1, z1.relays[0].id);
	assert.equal(r1.changed, true);
	assert.equal(r1.justLiberated, false);
	disableRelayInZone(z1, z1.relays[1].id);
	const r3 = disableRelayInZone(z1, z1.relays[2].id);
	assert.equal(r3.justLiberated, true);
	assert.equal(r3.path, 'stealth-relays');
	assert.equal(z1.liberated, true);

	const z2 = generateFrontierZones(2027)[1];
	const c1 = advanceCoreRepair(z2, 0.5);
	assert.equal(c1.justLiberated, false);
	const c2 = advanceCoreRepair(z2, 0.55);
	assert.equal(c2.justLiberated, true);
	assert.equal(c2.path, 'core-repair');
	assert.equal(z2.liberated, true);

	const z3 = generateFrontierZones(2027)[1];
	const enemyDoor = z3.spawners.find((s) => s.faction === 'enemy');
	assert.ok(enemyDoor, 'Expected enemy spawner doorway in frontier zone');
	const wLocked1 = recordCorruptedBotCleared(z3);
	assert.equal(wLocked1.justLiberated, false);
	assert.equal(z3.corruptedRemaining, 1);
	const wLocked2 = recordCorruptedBotCleared(z3);
	assert.equal(wLocked2.justLiberated, false);
	assert.equal(z3.corruptedRemaining, 1);
	const cap = hackEnemyDoorway(z3, enemyDoor!.id);
	assert.equal(cap.doorwayCaptured, true);
	const wFin = recordCorruptedBotCleared(z3);
	assert.equal(wFin.justLiberated, true);
	assert.equal(wFin.path, 'wave-clear');
	assert.equal(z3.liberated, true);
});

test('Phase 11D corrupted-frontier template, P2P zone-liberated sync, and .ygsave persistence work cleanly', () => {
	const frontier = createStarterMap('corrupted-frontier', '1');
	const check = validateWorldMap(frontier);
	assert.equal(check.ok, true);
	assert.equal(check.map?.corruptedFrontier, true);
	assert.ok((frontier.bots ?? []).some((b) => b.faction === 'friendly'));
	assert.ok((frontier.bots ?? []).some((b) => b.faction === 'enemy'));

	assert.equal(
		canPeerApplyLiveOp({
			isHost: false,
			allowGuestBuild: false,
			isSenderHost: false,
			op: 'zone-liberated'
		}),
		true
	);
	const syncRes = applyMapLiveOp(frontier, { op: 'zone-liberated', zoneId: 'frontier-north-alpha' });
	assert.equal(syncRes.liberatedZoneId, 'frontier-north-alpha');

	const profile = createDefaultSaveProfile();
	profile.nickname = 'GUARDIAN';
	profile.lang = 'tr';
	profile.cityProgress = {
		poweredChunks: ['1,2'],
		solvedIds: [],
		antennasAligned: 0,
		terminalsSolved: 0,
		reactorsSolved: 0,
		lampsLit: 1,
		liberatedZones: ['frontier-north-alpha', 'osm-anom-1_-1']
	};
	const token = encodeSignedSave(profile);
	const decoded = decodeSignedSave(token);
	assert.equal(decoded.ok, true);
	if (decoded.ok) {
		assert.deepEqual(decoded.profile.cityProgress?.liberatedZones, ['frontier-north-alpha', 'osm-anom-1_-1']);
	}
});
