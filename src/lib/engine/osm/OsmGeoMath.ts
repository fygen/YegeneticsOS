export const OSM_DEFAULT_ZOOM = 14;

export type OsmVisualStyle = 'cyber' | 'daylight';

export interface OsmPresetLocation {
	id: string;
	labelTr: string;
	labelEn: string;
	lat: number;
	lon: number;
	noteTr: string;
	noteEn: string;
}

export const OSM_PRESET_LOCATIONS: OsmPresetLocation[] = [
	{
		id: 'uskudar',
		labelTr: 'İstanbul · Üsküdar',
		labelEn: 'Istanbul · Uskudar',
		lat: 41.0256,
		lon: 29.0156,
		noteTr: 'Mimar Sinan, yokuşlar ve Boğaz kıyısı',
		noteEn: 'Mimar Sinan hills & Bosphorus shoreline'
	},
	{
		id: 'galata',
		labelTr: 'İstanbul · Galata',
		labelEn: 'Istanbul · Galata',
		lat: 41.0256,
		lon: 28.9741,
		noteTr: 'Galata Kulesi çevresi ve dik sokaklar',
		noteEn: 'Galata Tower slopes & historic blocks'
	},
	{
		id: 'kizilay',
		labelTr: 'Ankara · Kızılay',
		labelEn: 'Ankara · Kizilay',
		lat: 39.9208,
		lon: 32.8541,
		noteTr: 'Geniş bulvarlar ve yüksek yapılar',
		noteEn: 'Wide avenues & central city blocks'
	},
	{
		id: 'konak',
		labelTr: 'İzmir · Konak',
		labelEn: 'Izmir · Konak',
		lat: 38.4192,
		lon: 27.1287,
		noteTr: 'Kıyı meydanı ve iç mahalleler',
		noteEn: 'Waterfront plaza & inner neighborhoods'
	},
	{
		id: 'shibuya',
		labelTr: 'Tokyo · Shibuya',
		labelEn: 'Tokyo · Shibuya',
		lat: 35.6595,
		lon: 139.7004,
		noteTr: 'Yoğun metropol blokları & gökdelenler',
		noteEn: 'Dense metropolis towers & crossing'
	},
	{
		id: 'midtown',
		labelTr: 'New York · Midtown',
		labelEn: 'New York · Midtown',
		lat: 40.758,
		lon: -73.9855,
		noteTr: 'Yüksek gökdelen koridoru',
		noteEn: 'Skyscraper corridor'
	}
];

const MAX_MERCATOR_LAT = 85.05112878;
const METERS_PER_LAT = 110540;
const METERS_PER_LON_EQ = 111320;

export function clampLat(lat: number): number {
	return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
}

export function wrapLon(lon: number): number {
	const w = ((((lon + 180) % 360) + 360) % 360) - 180;
	return w === -180 && lon > 0 ? 180 : w;
}

export function latLonToTileFloat(lat: number, lon: number, zoom: number): { tx: number; ty: number } {
	const cLat = clampLat(lat);
	const cLon = wrapLon(lon);
	const n = 2 ** zoom;
	const tx = ((cLon + 180) / 360) * n;
	const latRad = (cLat * Math.PI) / 180;
	const ty = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
	return { tx, ty };
}

export function latLonToTile(lat: number, lon: number, zoom: number): { z: number; x: number; y: number } {
	const n = 2 ** zoom;
	const { tx, ty } = latLonToTileFloat(lat, lon, zoom);
	const x = Math.max(0, Math.min(n - 1, Math.floor(tx)));
	const y = Math.max(0, Math.min(n - 1, Math.floor(ty)));
	return { z: zoom, x, y };
}

export function tilePixelToLatLon(
	z: number,
	x: number,
	y: number,
	px: number,
	py: number,
	extent = 4096
): { lat: number; lon: number } {
	const n = 2 ** z;
	const tx = x + px / extent;
	const ty = y + py / extent;
	const lon = (tx / n) * 360 - 180;
	const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n)));
	const lat = (latRad * 180) / Math.PI;
	return { lat, lon };
}

export function latLonToLocalMeters(
	lat: number,
	lon: number,
	originLat: number,
	originLon: number
): { x: number; z: number } {
	const cosLat = Math.max(0.15, Math.cos((originLat * Math.PI) / 180));
	const x = (lon - originLon) * METERS_PER_LON_EQ * cosLat;
	const z = -(lat - originLat) * METERS_PER_LAT;
	return { x, z };
}

export function localMetersToLatLon(
	x: number,
	z: number,
	originLat: number,
	originLon: number
): { lat: number; lon: number } {
	const cosLat = Math.max(0.15, Math.cos((originLat * Math.PI) / 180));
	const lat = originLat - z / METERS_PER_LAT;
	const lon = originLon + x / (METERS_PER_LON_EQ * cosLat);
	return { lat, lon };
}

export function buildOsmMapId(lat: number, lon: number): string {
	return `osm:${lat.toFixed(3)}:${lon.toFixed(3)}`;
}

export function decodeTerrariumPixel(r: number, g: number, b: number): number {
	return r * 256 + g + b / 256 - 32768;
}

export function sampleHeightGridBilinear(grid: Float32Array, size: number, u: number, v: number): number {
	if (size <= 1 || grid.length === 0) return grid[0] ?? 0;
	const cu = Math.max(0, Math.min(1, u));
	const cv = Math.max(0, Math.min(1, v));
	const fx = cu * (size - 1);
	const fy = cv * (size - 1);
	const x0 = Math.floor(fx);
	const y0 = Math.floor(fy);
	const x1 = Math.min(size - 1, x0 + 1);
	const y1 = Math.min(size - 1, y0 + 1);
	const tx = fx - x0;
	const ty = fy - y0;

	const h00 = grid[y0 * size + x0] ?? 0;
	const h10 = grid[y0 * size + x1] ?? 0;
	const h01 = grid[y1 * size + x0] ?? 0;
	const h11 = grid[y1 * size + x1] ?? 0;

	const top = h00 + (h10 - h00) * tx;
	const bot = h01 + (h11 - h01) * tx;
	return top + (bot - top) * ty;
}

export function estimateBuildingHeight(
	props: Record<string, string | number | boolean>,
	seedHash = 0
): { height: number; minHeight: number } {
	const rawRender = Number(props.render_height);
	const rawHeight = typeof props.height === 'number' ? props.height : parseFloat(String(props.height ?? ''));
	const rawLevels =
		typeof props['building:levels'] === 'number'
			? props['building:levels']
			: parseFloat(String(props['building:levels'] ?? props.levels ?? ''));

	let height = 0;
	if (Number.isFinite(rawRender) && rawRender > 0.5) {
		height = rawRender;
	} else if (Number.isFinite(rawHeight) && rawHeight > 0.5) {
		height = rawHeight;
	} else if (Number.isFinite(rawLevels) && rawLevels > 0) {
		height = rawLevels * 3.4;
	} else {
		const cls = String(props.class ?? props.subclass ?? '').toLowerCase();
		const jitter = (Math.abs(seedHash) % 5) * 2.5;
		if (cls.includes('commercial') || cls.includes('office')) {
			height = 18 + jitter;
		} else if (cls.includes('industrial') || cls.includes('warehouse')) {
			height = 10 + jitter * 0.6;
		} else {
			height = 9.5 + jitter;
		}
	}

	height = Math.max(3.2, Math.min(260, height));
	const rawMin = Number(props.render_min_height ?? props.min_height ?? 0);
	const minHeight = Number.isFinite(rawMin) && rawMin > 0 ? Math.min(height - 2, rawMin) : 0;

	return {
		height: Number(height.toFixed(2)),
		minHeight: Number(Math.max(0, minHeight).toFixed(2))
	};
}

export function signedPolygonArea2D(ring: Array<[number, number]>): number {
	let sum = 0;
	for (let i = 0; i < ring.length; i++) {
		const a = ring[i];
		const b = ring[(i + 1) % ring.length];
		sum += a[0] * b[1] - b[0] * a[1];
	}
	return sum * 0.5;
}

export function ensureRingWinding(ring: Array<[number, number]>, ccw: boolean): Array<[number, number]> {
	const area = signedPolygonArea2D(ring);
	const isCcw = area > 0;
	return isCcw === ccw ? ring.slice() : ring.slice().reverse();
}

function pointInRing2D(px: number, pz: number, ring: Array<[number, number]>): boolean {
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const xi = ring[i][0];
		const zi = ring[i][1];
		const xj = ring[j][0];
		const zj = ring[j][1];
		const intersect = zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
		if (intersect) inside = !inside;
	}
	return inside;
}

export function pointInPolygon2D(
	px: number,
	pz: number,
	outer: Array<[number, number]>,
	holes?: Array<Array<[number, number]>>
): boolean {
	if (outer.length < 3 || !pointInRing2D(px, pz, outer)) return false;
	if (holes && holes.length > 0) {
		for (const h of holes) {
			if (h.length >= 3 && pointInRing2D(px, pz, h)) return false;
		}
	}
	return true;
}

export function computePolygonBounds2D(ring: Array<[number, number]>): {
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
} {
	let minX = Infinity;
	let maxX = -Infinity;
	let minZ = Infinity;
	let maxZ = -Infinity;
	for (const pt of ring) {
		if (pt[0] < minX) minX = pt[0];
		if (pt[0] > maxX) maxX = pt[0];
		if (pt[1] < minZ) minZ = pt[1];
		if (pt[1] > maxZ) maxZ = pt[1];
	}
	return { minX, maxX, minZ, maxZ };
}
