const GEOHASH_BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';
const METERS_PER_DEG_LAT = 111_320;
const OSM_BORDER_PRECONNECT_M = 45;
const OSM_CELL_HYSTERESIS_M = 25;
const OSM_HIGH_SPEED_DEBOUNCE_MS = 2500;
const OSM_HIGH_SPEED_THRESHOLD_MS = 16;

export type LobbyRegion = 'tr' | 'eu' | 'us' | 'as';

export interface GeohashBounds {
	minLat: number;
	maxLat: number;
	minLon: number;
	maxLon: number;
	centerLat: number;
	centerLon: number;
}

export interface OsmGridRoomDecision {
	primaryCell: string;
	neighborCell: string | null;
	shouldSwitch: boolean;
	roomId: string;
	neighborRoomId: string | null;
}

/**
 * Free, zero-API-key STUN servers used first for direct NAT hole punching (and LAN ICE host).
 */
export const DEFAULT_PUBLIC_STUN_SERVERS: RTCIceServer[] = [
	{ urls: 'stun:stun.l.google.com:19302' },
	{ urls: 'stun:stun1.l.google.com:19302' },
	{ urls: 'stun:stun.cloudflare.com:3478' }
];

function clampLat(lat: number): number {
	return Math.max(-89.99999, Math.min(89.99999, lat));
}

function wrapLon(lon: number): number {
	let v = ((lon + 180) % 360 + 360) % 360 - 180;
	if (v === -180 && lon > 0) v = 180;
	return v;
}

/**
 * Encodes WGS84 coordinates into a Base32 Geohash string (precision 7 ~= 153m x 153m).
 */
export function encodeGeohash(lat: number, lon: number, precision = 7): string {
	const safeLat = clampLat(Number.isFinite(lat) ? lat : 0);
	const safeLon = wrapLon(Number.isFinite(lon) ? lon : 0);
	const len = Math.max(1, Math.min(12, Math.floor(precision)));
	let minLat = -90;
	let maxLat = 90;
	let minLon = -180;
	let maxLon = 180;
	let isEven = true;
	let bit = 0;
	let ch = 0;
	let out = '';

	while (out.length < len) {
		if (isEven) {
			const mid = (minLon + maxLon) * 0.5;
			if (safeLon >= mid) {
				ch |= 1 << (4 - bit);
				minLon = mid;
			} else {
				maxLon = mid;
			}
		} else {
			const mid = (minLat + maxLat) * 0.5;
			if (safeLat >= mid) {
				ch |= 1 << (4 - bit);
				minLat = mid;
			} else {
				maxLat = mid;
			}
		}
		isEven = !isEven;
		if (bit < 4) {
			bit += 1;
		} else {
			out += GEOHASH_BASE32[ch];
			bit = 0;
			ch = 0;
		}
	}
	return out;
}

/**
 * Decodes a Base32 Geohash back into bounding coordinates and center.
 */
export function decodeGeohashBounds(hash: string): GeohashBounds {
	let minLat = -90;
	let maxLat = 90;
	let minLon = -180;
	let maxLon = 180;
	let isEven = true;
	const clean = hash.trim().toLowerCase();

	for (let i = 0; i < clean.length; i++) {
		const idx = GEOHASH_BASE32.indexOf(clean[i]);
		if (idx < 0) continue;
		for (let n = 4; n >= 0; n--) {
			const bit = (idx >> n) & 1;
			if (isEven) {
				const mid = (minLon + maxLon) * 0.5;
				if (bit === 1) minLon = mid;
				else maxLon = mid;
			} else {
				const mid = (minLat + maxLat) * 0.5;
				if (bit === 1) minLat = mid;
				else maxLat = mid;
			}
			isEven = !isEven;
		}
	}
	return {
		minLat,
		maxLat,
		minLon,
		maxLon,
		centerLat: (minLat + maxLat) * 0.5,
		centerLon: (minLon + maxLon) * 0.5
	};
}

/**
 * Computes meter distances to the 4 cell edges and finds the nearest neighbor Geohash when close to a border.
 */
export function getGeohashBorderMetrics(
	lat: number,
	lon: number,
	hash: string,
	borderThresholdM = OSM_BORDER_PRECONNECT_M
): {
	northM: number;
	southM: number;
	eastM: number;
	westM: number;
	adjacentHash: string | null;
} {
	const b = decodeGeohashBounds(hash);
	const mPerLon = METERS_PER_DEG_LAT * Math.max(0.15, Math.cos((b.centerLat * Math.PI) / 180));
	const northM = (b.maxLat - lat) * METERS_PER_DEG_LAT;
	const southM = (lat - b.minLat) * METERS_PER_DEG_LAT;
	const eastM = (b.maxLon - lon) * mPerLon;
	const westM = (lon - b.minLon) * mPerLon;

	const dLat = (b.maxLat - b.minLat) * 0.6;
	const dLon = (b.maxLon - b.minLon) * 0.6;
	const precision = hash.length || 7;

	let minEdge = borderThresholdM;
	let adjacentHash: string | null = null;
	const candNorth = northM >= 0 ? northM : Infinity;
	const candSouth = southM >= 0 ? southM : Infinity;
	const candEast = eastM >= 0 ? eastM : Infinity;
	const candWest = westM >= 0 ? westM : Infinity;

	if (candNorth < minEdge) {
		minEdge = candNorth;
		adjacentHash = encodeGeohash(b.centerLat + dLat, b.centerLon, precision);
	}
	if (candSouth < minEdge) {
		minEdge = candSouth;
		adjacentHash = encodeGeohash(b.centerLat - dLat, b.centerLon, precision);
	}
	if (candEast < minEdge) {
		minEdge = candEast;
		adjacentHash = encodeGeohash(b.centerLat, b.centerLon + dLon, precision);
	}
	if (candWest < minEdge) {
		adjacentHash = encodeGeohash(b.centerLat, b.centerLon - dLon, precision);
	}
	if (adjacentHash === hash) adjacentHash = null;

	return { northM, southM, eastM, westM, adjacentHash };
}

/**
 * Decides the active OSM Geohash-7 cell and optional border neighbor room with 25m hysteresis & speed debounce.
 */
export function computeOsmGridRoomDecision(input: {
	lat: number;
	lon: number;
	speedMs: number;
	currentCell: string | null;
	lastSwitchAtMs: number;
	nowMs: number;
}): OsmGridRoomDecision {
	const cand = encodeGeohash(input.lat, input.lon, 7);
	if (!input.currentCell) {
		const metrics = getGeohashBorderMetrics(input.lat, input.lon, cand);
		return {
			primaryCell: cand,
			neighborCell: metrics.adjacentHash,
			shouldSwitch: true,
			roomId: `yg-osm-g7-${cand}`,
			neighborRoomId: metrics.adjacentHash ? `yg-osm-g7-${metrics.adjacentHash}` : null
		};
	}

	let primaryCell = input.currentCell;
	let shouldSwitch = false;

	if (cand !== input.currentCell) {
		const prevBounds = decodeGeohashBounds(input.currentCell);
		const mPerLon = METERS_PER_DEG_LAT * Math.max(0.15, Math.cos((prevBounds.centerLat * Math.PI) / 180));
		const outLatM =
			input.lat > prevBounds.maxLat
				? (input.lat - prevBounds.maxLat) * METERS_PER_DEG_LAT
				: input.lat < prevBounds.minLat
					? (prevBounds.minLat - input.lat) * METERS_PER_DEG_LAT
					: 0;
		const outLonM =
			input.lon > prevBounds.maxLon
				? (input.lon - prevBounds.maxLon) * mPerLon
				: input.lon < prevBounds.minLon
					? (prevBounds.minLon - input.lon) * mPerLon
					: 0;
		const distOutsideM = Math.hypot(outLatM, outLonM);

		const highSpeedTooSoon =
			input.speedMs > OSM_HIGH_SPEED_THRESHOLD_MS &&
			input.nowMs - input.lastSwitchAtMs < OSM_HIGH_SPEED_DEBOUNCE_MS;

		if (distOutsideM >= OSM_CELL_HYSTERESIS_M && !highSpeedTooSoon) {
			primaryCell = cand;
			shouldSwitch = true;
		}
	}

	const metrics = getGeohashBorderMetrics(input.lat, input.lon, primaryCell);
	const neighborCell =
		primaryCell === input.currentCell && cand !== primaryCell
			? cand
			: metrics.adjacentHash;

	return {
		primaryCell,
		neighborCell,
		shouldSwitch,
		roomId: `yg-osm-g7-${primaryCell}`,
		neighborRoomId: neighborCell ? `yg-osm-g7-${neighborCell}` : null
	};
}

/**
 * Resolves a geographic lobby region code (`tr`, `eu`, `us`, `as`) for low-latency regional sharding.
 */
export function detectLobbyRegion(tz?: string, lang?: string): LobbyRegion {
	let zone = tz;
	let navLang = lang;
	if (zone === undefined && typeof Intl !== 'undefined') {
		try {
			zone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
		} catch {
			zone = '';
		}
	}
	if (navLang === undefined && typeof navigator !== 'undefined') {
		navLang = navigator.language || '';
	}
	const lowTz = (zone || '').toLowerCase();
	const lowLang = (navLang || '').toLowerCase();
	if (lowTz.includes('istanbul') || lowLang.startsWith('tr')) return 'tr';
	if (lowTz.startsWith('america/')) return 'us';
	if (lowTz.startsWith('asia/') || lowTz.startsWith('australia/') || lowTz.startsWith('pacific/')) return 'as';
	return 'eu';
}

export function buildGlobalLobbyRoomId(region: LobbyRegion, channel: number): string {
	const safeCh = Math.max(1, Math.min(99, Math.floor(channel || 1)));
	return `yg-lobby-${region}-${safeCh}`;
}

/**
 * Deterministic single-peer coordinator election so only ONE member sends `lobby-redirect` when a shard is full.
 */
export function shouldCascadeRedirect(opts: {
	localId: string;
	peerIds: string[];
	maxPlayers: number;
}): boolean {
	if (opts.peerIds.length + 1 < opts.maxPlayers) return false;
	let smallest = opts.localId;
	for (const id of opts.peerIds) {
		if (id < smallest) smallest = id;
	}
	return smallest === opts.localId;
}
