/**
 * Optional Lazy Cloudflare Edge Hub Worker (Free Tier: 100k req/day + 1 TB/mo Calls TURN).
 * Never required for gameplay; called lazily ONLY on 4.5G/CGNAT ICE failure or multi-hop lobby overflow.
 */

export interface Env {
	CF_TURN_KEY_ID?: string;
	CF_TURN_API_TOKEN?: string;
	ALLOWED_ORIGINS?: string;
}

const REGION_CHANNELS = new Map<string, Map<number, number>>();
const IP_RATE = new Map<string, { count: number; resetAt: number }>();

function resolveCorsOrigin(request: Request, env: Env): string {
	const allowed = (env.ALLOWED_ORIGINS || '*').split(',').map((s) => s.trim());
	const origin = request.headers.get('Origin') || '';
	if (allowed.includes('*')) return origin || '*';
	return allowed.includes(origin) ? origin : allowed[0] || '';
}

function corsHeaders(origin: string): Record<string, string> {
	return {
		'Access-Control-Allow-Origin': origin || '*',
		'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
		'Access-Control-Allow-Headers': 'Content-Type',
		'Content-Type': 'application/json'
	};
}

function allowIp(ip: string): boolean {
	const now = Date.now();
	const rec = IP_RATE.get(ip);
	if (!rec || now >= rec.resetAt) {
		IP_RATE.set(ip, { count: 1, resetAt: now + 60_000 });
		return true;
	}
	if (rec.count >= 30) return false;
	rec.count += 1;
	return true;
}

function pickLobbyChannel(region: string, requestedCurrent: number): { channel: number; roomId: string; activeCount: number } {
	const safeRegion = ['tr', 'eu', 'us', 'as'].includes(region) ? region : 'eu';
	const now = Date.now();
	let channels = REGION_CHANNELS.get(safeRegion);
	if (!channels) {
		channels = new Map();
		REGION_CHANNELS.set(safeRegion, channels);
	}
	// Clean stale counters every check (approximate active hints)
	for (let ch = 1; ch <= 25; ch++) {
		if (ch === requestedCurrent) continue;
		const count = channels.get(ch) ?? 0;
		if (count < 5) {
			channels.set(ch, count + 1);
			if (channels.size > 40 && now % 2 === 0) channels.delete(ch);
			return { channel: ch, roomId: `yg-lobby-${safeRegion}-${ch}`, activeCount: count + 1 };
		}
	}
	return { channel: 1, roomId: `yg-lobby-${safeRegion}-1`, activeCount: 1 };
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const origin = resolveCorsOrigin(request, env);
		const headers = corsHeaders(origin);
		if (request.method === 'OPTIONS') {
			return new Response(null, { status: 204, headers });
		}

		const ip = request.headers.get('CF-Connecting-IP') || 'anon';
		if (!allowIp(ip)) {
			return new Response(JSON.stringify({ error: 'rate_limited' }), { status: 429, headers });
		}

		const url = new URL(request.url);
		if (url.pathname === '/health') {
			return new Response(JSON.stringify({ ok: true, mode: 'lazy-edge-hub' }), { status: 200, headers });
		}

		if (url.pathname === '/matchmake' && request.method === 'POST') {
			const body = (await request.json().catch(() => ({}))) as { region?: string; currentChannel?: number };
			const pick = pickLobbyChannel(String(body.region || 'eu'), Number(body.currentChannel || 0));
			return new Response(JSON.stringify(pick), { status: 200, headers });
		}

		if (url.pathname === '/turn-credentials' && request.method === 'POST') {
			if (!env.CF_TURN_KEY_ID || !env.CF_TURN_API_TOKEN) {
				return new Response(JSON.stringify({ error: 'turn_not_configured' }), { status: 503, headers });
			}
			const cfRes = await fetch(
				`https://rtc.live.cloudflare.com/v1/turn/keys/${env.CF_TURN_KEY_ID}/credentials/generate-ice-servers`,
				{
					method: 'POST',
					headers: {
						Authorization: `Bearer ${env.CF_TURN_API_TOKEN}`,
						'Content-Type': 'application/json'
					},
					body: JSON.stringify({ ttl: 3600 })
				}
			);
			if (!cfRes.ok) {
				return new Response(JSON.stringify({ error: 'cf_turn_upstream_error' }), { status: 502, headers });
			}
			const data = (await cfRes.json()) as { iceServers?: unknown };
			return new Response(JSON.stringify({ iceServers: data.iceServers ?? [], ttlSec: 3600 }), {
				status: 200,
				headers
			});
		}

		return new Response(JSON.stringify({ error: 'not_found' }), { status: 404, headers });
	}
};
