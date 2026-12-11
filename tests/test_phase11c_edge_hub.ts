import test from 'node:test';
import assert from 'node:assert/strict';
import {
	EDGE_HUB_CIRCUIT_COOLDOWN_MS,
	EdgeHubClient
} from '../src/lib/net/EdgeHubClient.ts';

test('Phase 11C EdgeHubClient makes zero network calls when unconfigured', async () => {
	let fetchCalls = 0;
	const client = new EdgeHubClient({
		initialUrl: '',
		fetchImpl: async () => {
			fetchCalls += 1;
			throw new Error('Should not be called');
		}
	});

	assert.equal(client.getState().status, 'unconfigured');
	assert.equal(client.isAvailable(), false);
	assert.equal(await client.requestTurnCredentials(), null);
	assert.equal(await client.requestMatchmake('tr', 1), null);
	assert.equal(fetchCalls, 0);
});

test('Phase 11C EdgeHubClient merges STUN + TURN credentials, caches TTL, and matches channels', async () => {
	let now = 1_000_000;
	let fetchCalls = 0;
	const client = new EdgeHubClient({
		initialUrl: 'https://edge-hub.example.workers.dev/',
		nowImpl: () => now,
		fetchImpl: async (url) => {
			fetchCalls += 1;
			const sUrl = String(url);
			if (sUrl.endsWith('/turn-credentials')) {
				return new Response(
					JSON.stringify({
						iceServers: [{ urls: 'turn:turn.cloudflare.com:3478?transport=udp', username: 'u', credential: 'p' }],
						ttlSec: 3600
					}),
					{ status: 200 }
				);
			}
			return new Response(
				JSON.stringify({ channel: 4, roomId: 'yg-lobby-tr-4', activeCount: 2 }),
				{ status: 200 }
			);
		}
	});

	assert.equal(client.getState().status, 'standby');
	const servers1 = await client.requestTurnCredentials();
	assert.ok(servers1);
	assert.ok(servers1.some((s) => String(s.urls).startsWith('stun:')));
	assert.ok(servers1.some((s) => String(s.urls).startsWith('turn:')));
	assert.equal(client.getState().status, 'active-turn');
	assert.equal(fetchCalls, 1);

	// Cached TURN response within TTL triggers 0 extra fetches
	now += 60_000;
	const servers2 = await client.requestTurnCredentials();
	assert.ok(servers2);
	assert.equal(fetchCalls, 1);

	const mm = await client.requestMatchmake('tr', 1);
	assert.deepEqual(mm, { channel: 4, roomId: 'yg-lobby-tr-4', activeCount: 2 });
	assert.equal(fetchCalls, 2);
});

test('Phase 11C EdgeHubClient opens 15-minute circuit breaker on HTTP 429 or network errors', async () => {
	let now = 5_000_000;
	let fetchCalls = 0;
	let returnStatus = 429;
	const client = new EdgeHubClient({
		initialUrl: 'https://edge-hub.example.workers.dev',
		nowImpl: () => now,
		fetchImpl: async () => {
			fetchCalls += 1;
			if (returnStatus === 0) throw new Error('offline');
			if (returnStatus === 200) {
				return new Response(JSON.stringify({ channel: 2, roomId: 'yg-lobby-tr-2' }), { status: 200 });
			}
			return new Response('rate limited', { status: returnStatus });
		}
	});

	// HTTP 429 trips 15m circuit immediately
	assert.equal(await client.requestMatchmake('tr', 1), null);
	assert.equal(fetchCalls, 1);
	assert.equal(client.getState().status, 'tripped');
	assert.equal(client.getState().lastReason, 'quota-429');
	assert.equal(client.isAvailable(), false);

	// Subsequent calls during 15m window make zero fetches
	now += 5 * 60 * 1000;
	assert.equal(await client.requestTurnCredentials(), null);
	assert.equal(fetchCalls, 1);

	// After 15m cooldown passes, client recovers seamlessly
	now += EDGE_HUB_CIRCUIT_COOLDOWN_MS;
	returnStatus = 200;
	assert.equal(client.isAvailable(), true);
	const recovered = await client.requestMatchmake('tr', 1);
	assert.equal(recovered?.channel, 2);
	assert.equal(fetchCalls, 2);

	// Network failure also trips circuit cleanly without throwing
	returnStatus = 0;
	assert.equal(await client.requestMatchmake('tr', 2), null);
	assert.equal(client.getState().status, 'tripped');
});
