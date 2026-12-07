import test from 'node:test';
import assert from 'node:assert/strict';
import {
	PEER_PORTAL_SLOTS,
	PLAYER_PORTAL_SLOTS,
	buildPeerPortalSlots,
	computeSpawnBesidePeer,
	isSameWorldPeer,
	shouldRespondToMapSync
} from '../src/lib/engine/PortalHubMath.ts';
import type { RemotePeerState } from '../src/lib/types.ts';

function makePeer(overrides: Partial<RemotePeerState> & { id: string; name: string }): RemotePeerState {
	return {
		color: '#00f0ff',
		scene: 'custom',
		x: 0,
		y: 0,
		z: 0,
		yaw: 0,
		pitch: 0,
		crouching: false,
		sprinting: false,
		hasDisc: true,
		parryActive: false,
		desynced: false,
		score: 0,
		pingMs: 18,
		lastSeen: 1000,
		activeMapId: 'cyber-city-1',
		activeMapName: 'Neo Sector',
		activeMapMode: 'sandbox',
		activeMapObjects: 42,
		allowGuestBuild: true,
		...overrides
	};
}

test('PortalHubMath exposes 5+5 slot constants and builds deterministic sorted peer slots', () => {
	assert.equal(PLAYER_PORTAL_SLOTS, 5);
	assert.equal(PEER_PORTAL_SLOTS, 5);

	const peers: RemotePeerState[] = [
		makePeer({ id: 'p-lobby', name: 'LobbyPeer', scene: '3d', activeMapId: 'should-ignore' }),
		makePeer({ id: 'p-nomap', name: 'NoMapPeer', scene: 'custom', activeMapId: undefined }),
		makePeer({ id: 'p-zoe', name: 'Zoe', activeMapName: 'Sky Grid', allowGuestBuild: false }),
		makePeer({ id: 'p-ali', name: 'Ali', activeMapName: 'Cyber Hub', pingMs: 12 }),
		makePeer({ id: 'p-mert', name: 'Mert', activeMapName: 'Moto Arena' }),
		makePeer({ id: 'p-can', name: 'Can' }),
		makePeer({ id: 'p-deniz', name: 'Deniz' }),
		makePeer({ id: 'p-extra', name: 'ZeroExtra' })
	];

	const slots = buildPeerPortalSlots(peers);
	assert.equal(slots.length, 5);
	assert.deepEqual(
		slots.map((s) => s?.nickname ?? null),
		['Ali', 'Can', 'Deniz', 'Mert', 'ZeroExtra']
	);
	assert.equal(slots[0]?.slotIndex, 0);
	assert.equal(slots[0]?.mapName, 'Cyber Hub');
	assert.equal(slots[0]?.allowGuestBuild, true);

	const partial = buildPeerPortalSlots([peers[2], peers[3]]);
	assert.equal(partial.length, 5);
	assert.equal(partial[0]?.nickname, 'Ali');
	assert.equal(partial[1]?.nickname, 'Zoe');
	assert.equal(partial[2], null);
	assert.equal(partial[4], null);
});

test('computeSpawnBesidePeer offsets ~2.6m beside peer, faces them, and clamps within bounded maps', () => {
	const openSpawn = computeSpawnBesidePeer({ x: 10, y: 4, z: -8, yaw: 0 }, { minX: -40, maxX: 40, minZ: -40, maxZ: 40 }, false);
	assert.ok(Math.hypot(openSpawn.x - 10, openSpawn.z - -8) >= 2.5);
	assert.equal(openSpawn.y, 4);

	// Player yaw faces (-sin(ry), -cos(ry)); verify spawned player looks back toward friend (10, -8)
	const fx = -Math.sin(openSpawn.ry);
	const fz = -Math.cos(openSpawn.ry);
	const toFriendX = 10 - openSpawn.x;
	const toFriendZ = -8 - openSpawn.z;
	assert.ok(fx * toFriendX + fz * toFriendZ > 2.4);

	// Corner clamp test on bounded arena
	const cornerSpawn = computeSpawnBesidePeer(
		{ x: 23.2, y: 0, z: 0, yaw: 0 },
		{ minX: -24, maxX: 24, minZ: -24, maxZ: 24 },
		false
	);
	assert.ok(cornerSpawn.x <= 22.5);
	assert.ok(Math.hypot(cornerSpawn.x - 23.2, cornerSpawn.z - 0) >= 2.0);

	// Infinite world skips boundary clamping
	const infSpawn = computeSpawnBesidePeer(
		{ x: 1500, y: 0, z: -2400, yaw: Math.PI / 2 },
		{ minX: -40, maxX: 40, minZ: -40, maxZ: 40 },
		true
	);
	assert.ok(Math.hypot(infSpawn.x - 1500, infSpawn.z - -2400) > 2.4);
});

test('isSameWorldPeer and shouldRespondToMapSync isolate instances and direct join requests', () => {
	const samePeer = makePeer({ id: 'p1', name: 'A', activeMapId: 'map-alpha' });
	const diffPeer = makePeer({ id: 'p2', name: 'B', activeMapId: 'map-beta' });
	const legacyPeer = makePeer({ id: 'p3', name: 'C', activeMapId: undefined });

	assert.equal(isSameWorldPeer('map-alpha', samePeer), true);
	assert.equal(isSameWorldPeer('map-alpha', diffPeer), false);
	assert.equal(isSameWorldPeer('map-alpha', legacyPeer), true);

	assert.equal(shouldRespondToMapSync({ isHost: false, localPeerId: 'N123', targetPeerId: 'N123' }), true);
	assert.equal(shouldRespondToMapSync({ isHost: true, localPeerId: 'N123', targetPeerId: 'N999' }), false);
	assert.equal(shouldRespondToMapSync({ isHost: true, localPeerId: 'N123' }), true);
	assert.equal(shouldRespondToMapSync({ isHost: false, localPeerId: 'N123' }), false);
});
