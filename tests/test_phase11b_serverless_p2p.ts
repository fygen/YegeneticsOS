import test from 'node:test';
import assert from 'node:assert/strict';
import {
	DEFAULT_PUBLIC_STUN_SERVERS,
	buildGlobalLobbyRoomId,
	computeOsmGridRoomDecision,
	decodeGeohashBounds,
	detectLobbyRegion,
	encodeGeohash,
	shouldCascadeRedirect
} from '../src/lib/net/GeohashMath.ts';
import { applyMapLiveOp, canPeerApplyLiveOp } from '../src/lib/engine/MapLiveSync.ts';
import { createStarterMap } from '../src/lib/engine/MapSlotStore.ts';

test('Phase 11B Geohash-7 encoding & decoding is accurate on Istanbul Uskudar coordinates', () => {
	const lat = 41.0266;
	const lon = 29.0156;
	const hash = encodeGeohash(lat, lon, 7);
	assert.equal(hash.length, 7);
	assert.ok(hash.startsWith('sxk9'));

	const bounds = decodeGeohashBounds(hash);
	assert.ok(lat >= bounds.minLat && lat <= bounds.maxLat);
	assert.ok(lon >= bounds.minLon && lon <= bounds.maxLon);
	assert.ok(Math.abs(bounds.centerLat - lat) < 0.002);
	assert.ok(Math.abs(bounds.centerLon - lon) < 0.002);
});

test('Phase 11B computeOsmGridRoomDecision applies 25m border hysteresis, neighbor preconnect, and speed debounce', () => {
	const init = computeOsmGridRoomDecision({
		lat: 41.0266,
		lon: 29.0156,
		speedMs: 4,
		currentCell: null,
		lastSwitchAtMs: 0,
		nowMs: 1000
	});
	assert.equal(init.shouldSwitch, true);
	assert.ok(init.roomId.startsWith('yg-osm-g7-'));

	const bounds = decodeGeohashBounds(init.primaryCell);
	// Just 8m past eastern edge (< 25m hysteresis) -> should NOT switch primary cell, but should expose neighbor!
	const slightCrossLon = bounds.maxLon + 8 / (111320 * Math.cos((bounds.centerLat * Math.PI) / 180));
	const nearBorder = computeOsmGridRoomDecision({
		lat: bounds.centerLat,
		lon: slightCrossLon,
		speedMs: 5,
		currentCell: init.primaryCell,
		lastSwitchAtMs: 1000,
		nowMs: 2000
	});
	assert.equal(nearBorder.shouldSwitch, false);
	assert.equal(nearBorder.primaryCell, init.primaryCell);
	assert.ok(nearBorder.neighborRoomId && nearBorder.neighborRoomId !== nearBorder.roomId);

	// 40m past eastern edge at high speed (28 m/s) within 2500ms -> debounced!
	const farCrossLon = bounds.maxLon + 40 / (111320 * Math.cos((bounds.centerLat * Math.PI) / 180));
	const fastDebounced = computeOsmGridRoomDecision({
		lat: bounds.centerLat,
		lon: farCrossLon,
		speedMs: 28,
		currentCell: init.primaryCell,
		lastSwitchAtMs: 1000,
		nowMs: 2200
	});
	assert.equal(fastDebounced.shouldSwitch, false);

	// After 2500ms cooldown passes, switches smoothly
	const switched = computeOsmGridRoomDecision({
		lat: bounds.centerLat,
		lon: farCrossLon,
		speedMs: 28,
		currentCell: init.primaryCell,
		lastSwitchAtMs: 1000,
		nowMs: 3600
	});
	assert.equal(switched.shouldSwitch, true);
	assert.notEqual(switched.primaryCell, init.primaryCell);
});

test('Phase 11B regional lobby sharding, deterministic cascade redirect & public STUN config work cleanly', () => {
	assert.equal(detectLobbyRegion('Europe/Istanbul', 'tr-TR'), 'tr');
	assert.equal(detectLobbyRegion('Europe/Berlin', 'de-DE'), 'eu');
	assert.equal(detectLobbyRegion('America/New_York', 'en-US'), 'us');
	assert.equal(detectLobbyRegion('Asia/Tokyo', 'ja-JP'), 'as');
	assert.equal(buildGlobalLobbyRoomId('tr', 3), 'yg-lobby-tr-3');

	// Exactly ONE lexicographically smallest peer initiates redirect when 6/6 full
	assert.equal(
		shouldCascadeRedirect({
			localId: 'N100001',
			peerIds: ['N200002', 'N300003', 'N400004', 'N500005', 'N600006'],
			maxPlayers: 6
		}),
		true
	);
	assert.equal(
		shouldCascadeRedirect({
			localId: 'N400004',
			peerIds: ['N100001', 'N200002', 'N300003', 'N500005', 'N600006'],
			maxPlayers: 6
		}),
		false
	);

	// Default ICE servers are pure free public STUN (Google + Cloudflare)
	assert.ok(DEFAULT_PUBLIC_STUN_SERVERS.length >= 3);
	for (const srv of DEFAULT_PUBLIC_STUN_SERVERS) {
		const u = String(srv.urls);
		assert.ok(u.startsWith('stun:'));
	}
});

test('Phase 11B MapLiveSync supports cooperative OSM floor calibration deltas across peers', () => {
	assert.equal(
		canPeerApplyLiveOp({
			isHost: false,
			allowGuestBuild: false,
			isSenderHost: false,
			op: 'osm-floor'
		}),
		true
	);

	const map = createStarterMap('empty');
	const res = applyMapLiveOp(map, { op: 'osm-floor', buildingKey: 'osm-b-41026_29015_7', floors: 120 });
	assert.deepEqual(res.osmFloorOp, { buildingKey: 'osm-b-41026_29015_7', floors: 80 });
});
