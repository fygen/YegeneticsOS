export const OSM_DEFAULT_ZOOM = 14;
export const OSM_DEM_ZOOM = 15;
export const FLOOR_HEIGHT_M = 3.1;
export const ROOF_PARAPET_M = 1.4;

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

export function metersPerDegLat(latDeg: number): number {
	const rad = (latDeg * Math.PI) / 180;
	return 111132.92 - 559.82 * Math.cos(2 * rad) + 1.175 * Math.cos(4 * rad);
}

export function metersPerDegLon(latDeg: number): number {
	const rad = (latDeg * Math.PI) / 180;
	return Math.max(15000, 111412.84 * Math.cos(rad) - 93.5 * Math.cos(3 * rad));
}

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
	const midLat = (lat + originLat) * 0.5;
	const x = (lon - originLon) * metersPerDegLon(midLat);
	const z = -(lat - originLat) * metersPerDegLat(midLat);
	return { x, z };
}

export function localMetersToLatLon(
	x: number,
	z: number,
	originLat: number,
	originLon: number
): { lat: number; lon: number } {
	const lat = originLat - z / metersPerDegLat(originLat);
	const midLat = (lat + originLat) * 0.5;
	const lon = originLon + x / metersPerDegLon(midLat);
	return { lat, lon };
}

export function computeSeaDatumElevation(originElevM: number): number {
	if (originElevM <= 120) return 0;
	return Math.floor((originElevM - 20) / 10) * 10;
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

export interface BuildingHeightEstimateOptions {
	footprintAreaM2?: number;
	overpassedLevels?: number;
	overpassedHeight?: number;
	userOverrideLevels?: number;
	urbanDensityHint?: number;
}

export function estimateBuildingHeight(
	props: Record<string, string | number | boolean>,
	seedHash = 0,
	opts?: BuildingHeightEstimateOptions
): { height: number; minHeight: number; floors: number; source: 'override' | 'osm' | 'estimated' } {
	const rawRender = Number(props.render_height);
	const rawHeight = typeof props.height === 'number' ? props.height : parseFloat(String(props.height ?? ''));
	const rawLevels =
		typeof props['building:levels'] === 'number'
			? props['building:levels']
			: parseFloat(String(props['building:levels'] ?? props.levels ?? ''));

	const area = opts?.footprintAreaM2 ?? 120;
	const density = opts?.urbanDensityHint ?? 0;

	let height = 0;
	let floors = 1;
	let source: 'override' | 'osm' | 'estimated' = 'estimated';

	if (opts?.userOverrideLevels && opts.userOverrideLevels >= 1) {
		floors = Math.max(1, Math.min(80, Math.round(opts.userOverrideLevels)));
		height = floors * FLOOR_HEIGHT_M + ROOF_PARAPET_M;
		source = 'override';
	} else if (opts?.overpassedHeight && Number.isFinite(opts.overpassedHeight) && opts.overpassedHeight > 2.5) {
		height = opts.overpassedHeight;
		floors = Math.max(1, Math.round((height - ROOF_PARAPET_M) / FLOOR_HEIGHT_M));
		source = 'osm';
	} else if (opts?.overpassedLevels && Number.isFinite(opts.overpassedLevels) && opts.overpassedLevels >= 1) {
		floors = Math.max(1, Math.min(80, Math.round(opts.overpassedLevels)));
		height = floors * FLOOR_HEIGHT_M + ROOF_PARAPET_M;
		source = 'osm';
	} else if (Number.isFinite(rawHeight) && rawHeight > 0.5) {
		height = rawHeight;
		floors = Math.max(1, Math.round(height / FLOOR_HEIGHT_M));
		source = 'osm';
	} else if (Number.isFinite(rawLevels) && rawLevels > 0) {
		floors = Math.max(1, Math.round(rawLevels));
		height = floors * FLOOR_HEIGHT_M + ROOF_PARAPET_M;
		source = 'osm';
	} else if (Number.isFinite(rawRender) && rawRender > 0.5 && (Math.abs(rawRender - 5) > 0.05 || area < 45)) {
		// Accept OpenFreeMap render_height ONLY when it isn't the generic 5m missing-tag placeholder
		height = rawRender;
		floors = Math.max(1, Math.round(height / FLOOR_HEIGHT_M));
		source = 'osm';
	} else {
		const cls = String(props.class ?? props.subclass ?? props.building ?? '').toLowerCase();
		const jitter = Math.abs(seedHash) % 4;
		if (area < 55) {
			floors = 1 + (jitter % 2);
		} else if (area > 650) {
			floors = cls.includes('commercial') || cls.includes('office') ? 5 + (jitter % 4) : 4 + (jitter % 3);
		} else if (cls.includes('commercial') || cls.includes('office')) {
			floors = 5 + jitter;
		} else if (density >= 0.4 && area >= 85) {
			// Dense multi-story urban districts (e.g. Uskudar): 4-7 story residential blocks
			floors = 4 + (jitter % 4);
		} else if (area >= 95) {
			floors = 3 + (jitter % 3);
		} else {
			floors = 2 + (jitter % 2);
		}
		height = floors * FLOOR_HEIGHT_M + ROOF_PARAPET_M;
		source = 'estimated';
	}

	height = Math.max(3.2, Math.min(260, height));
	const rawMin = Number(props.render_min_height ?? props.min_height ?? 0);
	const minHeight = Number.isFinite(rawMin) && rawMin > 0 ? Math.min(height - 2, rawMin) : 0;

	return {
		height: Number(height.toFixed(2)),
		minHeight: Number(Math.max(0, minHeight).toFixed(2)),
		floors,
		source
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
