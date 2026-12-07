import { decodeMvtTile, type MvtFeature, type MvtLayer, type MvtTile } from './MvtTileDecoder.ts';
import { clampLat, decodeTerrariumPixel, wrapLon } from './OsmGeoMath.ts';

const TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
const FALLBACK_PBF_TEMPLATE = 'https://tiles.openfreemap.org/planet/latest/{z}/{x}/{y}.pbf';
const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const OVERPASS_ENDPOINTS = [
	'https://overpass-api.de/api/interpreter',
	'https://overpass.kumi.systems/api/interpreter'
];
const OSM_LAYERS = new Set([
	'building',
	'transportation',
	'transportation_name',
	'water',
	'park',
	'landcover',
	'poi',
	'place'
]);
const BLDG_OVERRIDE_KEY = 'yg_osm_bldg_overrides_v1';
const OVP_CACHE_PREFIX = 'yg_osm_ovp_';

export interface OverpassBuildingTag {
	lat: number;
	lon: number;
	levels?: number;
	height?: number;
	name?: string;
	amenity?: string;
	shop?: string;
	buildingType?: string;
	street?: string;
	houseNumber?: string;
}

export interface OverpassPoiNode {
	id: number;
	lat: number;
	lon: number;
	name: string;
	tags: Record<string, string>;
}

export interface OverpassNeighborhoodData {
	key: string;
	buildings: OverpassBuildingTag[];
	pois: OverpassPoiNode[];
	fetchedAt: number;
}

export interface OsmSearchResult {
	label: string;
	subtitle: string;
	lat: number;
	lon: number;
}

export interface VectorTileEntry {
	tile: MvtTile;
	synthetic: boolean;
}

export interface TerrariumTileEntry {
	grid: Float32Array;
	size: number;
	synthetic: boolean;
}

const DEFAULT_TILE_EXTENT = 4096;

function setLru<K, V>(map: Map<K, V>, key: K, val: V, maxEntries = 48): void {
	if (map.has(key)) map.delete(key);
	map.set(key, val);
	if (map.size > maxEntries) {
		const oldest = map.keys().next().value;
		if (oldest !== undefined) map.delete(oldest);
	}
}

async function gunzipIfNeeded(bytes: Uint8Array): Promise<Uint8Array> {
	if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
	if (typeof DecompressionStream === 'undefined') return bytes;
	const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
	const buf = await new Response(stream).arrayBuffer();
	return new Uint8Array(buf);
}

async function fetchWithTimeout(url: string, timeoutMs = 8500): Promise<Response> {
	const ac = new AbortController();
	const timer = setTimeout(() => ac.abort(), timeoutMs);
	try {
		return await fetch(url, { mode: 'cors', signal: ac.signal });
	} finally {
		clearTimeout(timer);
	}
}

function makeSyntheticVectorTile(tx: number, ty: number): MvtTile {
	const seed = Math.abs((tx * 73856093) ^ (ty * 19349663)) % 10000;
	const buildings: MvtFeature[] = [];
	const roads: MvtFeature[] = [];

	// Orthogonal + angled avenue streets
	for (let g = 512; g < 4096; g += 1024) {
		roads.push({
			id: roads.length + 1,
			type: 'linestring',
			properties: { class: g === 1536 ? 'primary' : 'residential' },
			rings: [[[0, g], [4096, g + 120]]]
		});
		roads.push({
			id: roads.length + 1,
			type: 'linestring',
			properties: { class: g === 2560 ? 'secondary' : 'residential' },
			rings: [[[g, 0], [g - 90, 4096]]]
		});
	}

	// Deterministic angled/trapezoid neighborhood blocks
	for (let gx = 0; gx < 4; gx++) {
		for (let gy = 0; gy < 4; gy++) {
			if (gx === 1 && gy === 1) continue;
			const bx = gx * 1024 + 220;
			const by = gy * 1024 + 220;
			const hHash = (seed + gx * 31 + gy * 97) % 100;
			const skew = ((gx + gy) % 3 - 1) * 45;
			const w = 240 + (hHash % 140);
			const d = 220 + ((hHash * 3) % 140);
			const outer: Array<[number, number]> = [
				[bx, by],
				[bx + w, by + skew],
				[bx + w - skew * 0.5, by + d],
				[bx - skew * 0.4, by + d - skew * 0.6]
			];
			const levels = 3 + (hHash % 10);
			buildings.push({
				id: buildings.length + 1,
				type: 'polygon',
				properties: { render_height: levels * 3.5 },
				rings: [outer],
				polygons: [{ outer, holes: [] }]
			});
		}
	}

	const parkLayer: MvtLayer = {
		name: 'park',
		extent: DEFAULT_TILE_EXTENT,
		features: [
			{
				id: 9001,
				type: 'polygon',
				properties: { class: 'park' },
				rings: [[[1180, 1180], [1880, 1210], [1850, 1880], [1160, 1840]]],
				polygons: [{ outer: [[1180, 1180], [1880, 1210], [1850, 1880], [1160, 1840]], holes: [] }]
			}
		]
	};

	return {
		layers: {
			building: { name: 'building', extent: DEFAULT_TILE_EXTENT, features: buildings },
			transportation: { name: 'transportation', extent: DEFAULT_TILE_EXTENT, features: roads },
			park: parkLayer
		}
	};
}

function makeSyntheticElevationGrid(tx: number, ty: number, size = 32): Float32Array {
	const grid = new Float32Array(size * size);
	for (let y = 0; y < size; y++) {
		const wy = ty + y / (size - 1);
		for (let x = 0; x < size; x++) {
			const wx = tx + x / (size - 1);
			grid[y * size + x] = 18 + Math.sin(wx * 5.2) * 9 + Math.cos(wy * 4.7) * 7;
		}
	}
	return grid;
}

class OsmDataClient {
	private vectorTemplatePromise: Promise<string> | null = null;
	private vectorCache = new Map<string, VectorTileEntry>();
	private vectorInflight = new Map<string, Promise<VectorTileEntry>>();
	private demCache = new Map<string, TerrariumTileEntry>();
	private demInflight = new Map<string, Promise<TerrariumTileEntry>>();
	private overpassCache = new Map<string, OverpassNeighborhoodData>();
	private overpassInflight = new Map<string, Promise<OverpassNeighborhoodData | null>>();
	private lastOverpassAt = 0;
	private overpassEndpointIdx = 0;
	private userOverrides: Record<string, number> | null = null;

	private async getVectorTemplate(): Promise<string> {
		if (!this.vectorTemplatePromise) {
			this.vectorTemplatePromise = (async () => {
				try {
					const res = await fetchWithTimeout(TILEJSON_URL, 6000);
					if (res.ok) {
						const data = (await res.json()) as { tiles?: string[] };
						if (Array.isArray(data.tiles) && typeof data.tiles[0] === 'string' && data.tiles[0].includes('{z}')) {
							return data.tiles[0];
						}
					}
				} catch {
					// Fallback below
				}
				return FALLBACK_PBF_TEMPLATE;
			})();
		}
		return this.vectorTemplatePromise;
	}

	async fetchVectorTile(z: number, x: number, y: number): Promise<VectorTileEntry> {
		const n = 2 ** z;
		const wx = ((x % n) + n) % n;
		const wy = Math.max(0, Math.min(n - 1, y));
		const key = `${z}/${wx}/${wy}`;

		const cached = this.vectorCache.get(key);
		if (cached) return cached;

		const inflight = this.vectorInflight.get(key);
		if (inflight) return inflight;

		const task = (async (): Promise<VectorTileEntry> => {
			try {
				const tpl = await this.getVectorTemplate();
				const url = tpl.replace('{z}', String(z)).replace('{x}', String(wx)).replace('{y}', String(wy));
				const res = await fetchWithTimeout(url, 9000);
				if (!res.ok) {
					const fb = { tile: makeSyntheticVectorTile(wx, wy), synthetic: true };
					setLru(this.vectorCache, key, fb);
					return fb;
				}
				const rawBytes = new Uint8Array(await res.arrayBuffer());
				const bytes = await gunzipIfNeeded(rawBytes);
				const entry = { tile: decodeMvtTile(bytes, OSM_LAYERS), synthetic: false };
				setLru(this.vectorCache, key, entry);
				return entry;
			} catch {
				const fb = { tile: makeSyntheticVectorTile(wx, wy), synthetic: true };
				setLru(this.vectorCache, key, fb);
				return fb;
			} finally {
				this.vectorInflight.delete(key);
			}
		})();

		this.vectorInflight.set(key, task);
		return task;
	}

	async fetchTerrariumTile(z: number, x: number, y: number): Promise<TerrariumTileEntry> {
		const n = 2 ** z;
		const wx = ((x % n) + n) % n;
		const wy = Math.max(0, Math.min(n - 1, y));
		const key = `${z}/${wx}/${wy}`;

		const cached = this.demCache.get(key);
		if (cached) return cached;

		const inflight = this.demInflight.get(key);
		if (inflight) return inflight;

		const task = (async (): Promise<TerrariumTileEntry> => {
			try {
				const url = TERRARIUM_URL.replace('{z}', String(z)).replace('{x}', String(wx)).replace('{y}', String(wy));
				const res = await fetchWithTimeout(url, 9000);
				if (res.ok) {
					const blob = await res.blob();
					const grid = await this.decodePngBlobToGrid(blob);
					const entry = { grid, size: 256, synthetic: false };
					setLru(this.demCache, key, entry);
					return entry;
				}
				// If z=15 misses, crop quadrant cleanly from z=14 instead of inventing waves
				if (z > 14) {
					const pz = z - 1;
					const px = Math.floor(wx / 2);
					const py = Math.floor(wy / 2);
					const parent = await this.fetchTerrariumTile(pz, px, py);
					const cropped = new Float32Array(256 * 256);
					const ox = (wx % 2) * 128;
					const oy = (wy % 2) * 128;
					for (let r = 0; r < 256; r++) {
						const sy = Math.min(parent.size - 1, Math.floor(((oy + r * 0.5) / 256) * parent.size));
						for (let c = 0; c < 256; c++) {
							const sx = Math.min(parent.size - 1, Math.floor(((ox + c * 0.5) / 256) * parent.size));
							cropped[r * 256 + c] = parent.grid[sy * parent.size + sx] ?? 0;
						}
					}
					const entry = { grid: cropped, size: 256, synthetic: parent.synthetic };
					setLru(this.demCache, key, entry);
					return entry;
				}
				const fb = { grid: makeSyntheticElevationGrid(wx, wy, 32), size: 32, synthetic: true };
				setLru(this.demCache, key, fb);
				return fb;
			} catch {
				const fb = { grid: makeSyntheticElevationGrid(wx, wy, 32), size: 32, synthetic: true };
				setLru(this.demCache, key, fb);
				return fb;
			} finally {
				this.demInflight.delete(key);
			}
		})();

		this.demInflight.set(key, task);
		return task;
	}

	async fetchOverpassNeighborhood(lat: number, lon: number, radiusM = 230): Promise<OverpassNeighborhoodData | null> {
		const snapLat = (Math.round(lat * 400) / 400).toFixed(4);
		const snapLon = (Math.round(lon * 400) / 400).toFixed(4);
		const key = `${snapLat},${snapLon}`;

		const mem = this.overpassCache.get(key);
		if (mem && Date.now() - mem.fetchedAt < 86_400_000) return mem;

		if (typeof window !== 'undefined') {
			try {
				const raw = window.localStorage.getItem(`${OVP_CACHE_PREFIX}${key}`);
				if (raw) {
					const parsed = JSON.parse(raw) as OverpassNeighborhoodData;
					if (parsed && Array.isArray(parsed.buildings) && Date.now() - parsed.fetchedAt < 86_400_000) {
						setLru(this.overpassCache, key, parsed, 24);
						return parsed;
					}
				}
			} catch {
				// Ignore corrupt cache
			}
		}

		const inflight = this.overpassInflight.get(key);
		if (inflight) return inflight;

		const now = Date.now();
		if (now - this.lastOverpassAt < 5500) {
			return null;
		}
		this.lastOverpassAt = now;

		const query = `[out:json][timeout:8];(way["building"](around:${radiusM},${snapLat},${snapLon});node["name"]["amenity"](around:${radiusM},${snapLat},${snapLon});node["name"]["shop"](around:${radiusM},${snapLat},${snapLon});node["name"]["railway"](around:${radiusM},${snapLat},${snapLon});node["name"]["public_transport"](around:${radiusM},${snapLat},${snapLon}););out center tags;`;

		const task = (async (): Promise<OverpassNeighborhoodData | null> => {
			for (let attempt = 0; attempt < OVERPASS_ENDPOINTS.length; attempt++) {
				const ep = OVERPASS_ENDPOINTS[(this.overpassEndpointIdx + attempt) % OVERPASS_ENDPOINTS.length];
				try {
					const ac = new AbortController();
					const timer = setTimeout(() => ac.abort(), 9000);
					const res = await fetch(ep, {
						method: 'POST',
						headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
						body: `data=${encodeURIComponent(query)}`,
						signal: ac.signal
					});
					clearTimeout(timer);
					if (!res.ok) continue;
					const json = (await res.json()) as {
						elements?: Array<{
							type?: string;
							id?: number;
							lat?: number;
							lon?: number;
							center?: { lat?: number; lon?: number };
							tags?: Record<string, string>;
						}>;
					};
					const buildings: OverpassBuildingTag[] = [];
					const pois: OverpassPoiNode[] = [];
					for (const el of json.elements ?? []) {
						const tags = el.tags ?? {};
						const elLat = el.lat ?? el.center?.lat;
						const elLon = el.lon ?? el.center?.lon;
						if (!Number.isFinite(elLat) || !Number.isFinite(elLon)) continue;
						if (tags.building) {
							const lvRaw = parseFloat(tags['building:levels'] ?? '');
							const htRaw = parseFloat(tags.height ?? '');
							buildings.push({
								lat: Number(elLat),
								lon: Number(elLon),
								...(Number.isFinite(lvRaw) && lvRaw > 0 ? { levels: lvRaw } : {}),
								...(Number.isFinite(htRaw) && htRaw > 0 ? { height: htRaw } : {}),
								...(tags.name ? { name: tags.name } : {}),
								...(tags.amenity ? { amenity: tags.amenity } : {}),
								...(tags.shop ? { shop: tags.shop } : {}),
								...(tags.building !== 'yes' ? { buildingType: tags.building } : {}),
								...(tags['addr:street'] ? { street: tags['addr:street'] } : {}),
								...(tags['addr:housenumber'] ? { houseNumber: tags['addr:housenumber'] } : {})
							});
						} else if (tags.name && el.id) {
							pois.push({
								id: el.id,
								lat: Number(elLat),
								lon: Number(elLon),
								name: tags.name,
								tags
							});
						}
					}
					this.overpassEndpointIdx = (this.overpassEndpointIdx + attempt) % OVERPASS_ENDPOINTS.length;
					const payload: OverpassNeighborhoodData = {
						key,
						buildings,
						pois,
						fetchedAt: Date.now()
					};
					setLru(this.overpassCache, key, payload, 24);
					if (typeof window !== 'undefined') {
						try {
							window.localStorage.setItem(`${OVP_CACHE_PREFIX}${key}`, JSON.stringify(payload));
						} catch {
							// Quota full — ignore
						}
					}
					return payload;
				} catch {
					// Try next mirror
				}
			}
			return null;
		})().finally(() => {
			this.overpassInflight.delete(key);
		});

		this.overpassInflight.set(key, task);
		return task;
	}

	private loadOverrides(): Record<string, number> {
		if (this.userOverrides) return this.userOverrides;
		this.userOverrides = {};
		if (typeof window !== 'undefined') {
			try {
				const raw = window.localStorage.getItem(BLDG_OVERRIDE_KEY);
				if (raw) {
					const parsed = JSON.parse(raw) as Record<string, number>;
					if (parsed && typeof parsed === 'object') this.userOverrides = parsed;
				}
			} catch {
				// Ignore
			}
		}
		return this.userOverrides;
	}

	getBuildingFloorOverride(buildingKey: string): number | undefined {
		const v = this.loadOverrides()[buildingKey];
		return typeof v === 'number' && Number.isFinite(v) && v >= 1 ? v : undefined;
	}

	setBuildingFloorOverride(buildingKey: string, floors: number): void {
		const map = this.loadOverrides();
		map[buildingKey] = Math.max(1, Math.min(80, Math.round(floors)));
		if (typeof window !== 'undefined') {
			try {
				window.localStorage.setItem(BLDG_OVERRIDE_KEY, JSON.stringify(map));
			} catch {
				// Ignore
			}
		}
	}

	private async decodePngBlobToGrid(blob: Blob): Promise<Float32Array> {
		const size = 256;
		const grid = new Float32Array(size * size);
		if (typeof createImageBitmap !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
			const bmp = await createImageBitmap(blob);
			const canvas = new OffscreenCanvas(size, size);
			const ctx = canvas.getContext('2d');
			if (ctx) {
				ctx.drawImage(bmp, 0, 0, size, size);
				const data = ctx.getImageData(0, 0, size, size).data;
				for (let i = 0; i < size * size; i++) {
					const idx = i * 4;
					grid[i] = decodeTerrariumPixel(data[idx], data[idx + 1], data[idx + 2]);
				}
			}
			bmp.close();
			return grid;
		}

		if (typeof document !== 'undefined') {
			const url = URL.createObjectURL(blob);
			try {
				const img = await new Promise<HTMLImageElement>((resolve, reject) => {
					const el = new Image();
					el.crossOrigin = 'anonymous';
					el.onload = () => resolve(el);
					el.onerror = () => reject(new Error('Image decode failed'));
					el.src = url;
				});
				const canvas = document.createElement('canvas');
				canvas.width = size;
				canvas.height = size;
				const ctx = canvas.getContext('2d');
				if (ctx) {
					ctx.drawImage(img, 0, 0, size, size);
					const data = ctx.getImageData(0, 0, size, size).data;
					for (let i = 0; i < size * size; i++) {
						const idx = i * 4;
						grid[i] = decodeTerrariumPixel(data[idx], data[idx + 1], data[idx + 2]);
					}
				}
			} finally {
				URL.revokeObjectURL(url);
			}
		}
		return grid;
	}

	async searchOsmLocations(rawQuery: string): Promise<OsmSearchResult[]> {
		const q = rawQuery.trim();
		if (q.length < 2) return [];

		// Primary: Photon (Komoot) — fast, open CORS, no API key
		try {
			const url = `https://photon.komoot.io/api?q=${encodeURIComponent(q)}&limit=6`;
			const res = await fetchWithTimeout(url, 6000);
			if (res.ok) {
				const json = (await res.json()) as {
					features?: Array<{
						geometry?: { coordinates?: [number, number] };
						properties?: {
							name?: string;
							street?: string;
							district?: string;
							city?: string;
							state?: string;
							country?: string;
						};
					}>;
				};
				const items: OsmSearchResult[] = [];
				for (const f of json.features ?? []) {
					const coords = f.geometry?.coordinates;
					const props = f.properties ?? {};
					if (!coords || coords.length < 2) continue;
					const lon = wrapLon(Number(coords[0]));
					const lat = clampLat(Number(coords[1]));
					if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
					const label = props.name || props.street || props.city || `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
					const parts = [props.district, props.city, props.state, props.country].filter(Boolean);
					items.push({
						label: String(label).slice(0, 64),
						subtitle: parts.join(' · ').slice(0, 80),
						lat,
						lon
					});
				}
				if (items.length > 0) return items;
			}
		} catch {
			// Fall back to Nominatim
		}

		// Secondary: OSM Nominatim
		try {
			const url = `https://nominatim.openstreetmap.org/search?format=json&limit=6&q=${encodeURIComponent(q)}`;
			const res = await fetchWithTimeout(url, 6000);
			if (res.ok) {
				const list = (await res.json()) as Array<{
					display_name?: string;
					lat?: string;
					lon?: string;
				}>;
				const items: OsmSearchResult[] = [];
				for (const entry of list) {
					const lat = clampLat(Number(entry.lat));
					const lon = wrapLon(Number(entry.lon));
					if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
					const parts = String(entry.display_name || '').split(',').map((s) => s.trim()).filter(Boolean);
					items.push({
						label: (parts[0] || `${lat.toFixed(4)}, ${lon.toFixed(4)}`).slice(0, 64),
						subtitle: parts.slice(1, 4).join(' · ').slice(0, 80),
						lat,
						lon
					});
				}
				return items;
			}
		} catch {
			// Ignore network block
		}
		return [];
	}

	async detectBrowserLocation(): Promise<{ ok: boolean; lat?: number; lon?: number; error?: string }> {
		if (typeof navigator === 'undefined' || !navigator.geolocation) {
			return { ok: false, error: 'Geolocation API not supported' };
		}
		return new Promise((resolve) => {
			navigator.geolocation.getCurrentPosition(
				(pos) => {
					resolve({
						ok: true,
						lat: clampLat(pos.coords.latitude),
						lon: wrapLon(pos.coords.longitude)
					});
				},
				(err) => {
					resolve({ ok: false, error: err.message || 'Location denied' });
				},
				{ enableHighAccuracy: true, timeout: 9000, maximumAge: 60000 }
			);
		});
	}
}

export const osmDataClient = new OsmDataClient();
