import * as THREE from 'three';
import type { VoxelCollider } from '$lib/three/ControlsManager';
import type { OsmWorldConfig } from '$lib/engine/WorldMapSchema';
import { osmDataClient, type TerrariumTileEntry, type VectorTileEntry } from './OsmDataClient';
import {
	OSM_DEFAULT_ZOOM,
	type OsmVisualStyle,
	computePolygonBounds2D,
	ensureRingWinding,
	estimateBuildingHeight,
	latLonToLocalMeters,
	latLonToTile,
	latLonToTileFloat,
	localMetersToLatLon,
	pointInPolygon2D,
	sampleHeightGridBilinear,
	signedPolygonArea2D,
	tilePixelToLatLon
} from './OsmGeoMath';

const CHUNK_SIZE_M = 256;
const GRID_DIVS = 32;

export interface OsmHudState {
	lat: number;
	lon: number;
	label: string;
	elevM: number;
	style: OsmVisualStyle;
	loadedTiles: number;
	loading: boolean;
	offlineFallback: boolean;
}

interface OsmBuildingCollider {
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
	baseY: number;
	topY: number;
	outer: Array<[number, number]>;
	holes: Array<Array<[number, number]>>;
}

interface OsmRoadRecord {
	points: Array<[number, number]>;
	halfWidth: number;
	roadClass: string;
}

interface OsmWaterRecord {
	outer: Array<[number, number]>;
	holes: Array<Array<[number, number]>>;
}

interface OsmParkRecord {
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
	outer: Array<[number, number]>;
}

interface CachedProjectedTile {
	key: string;
	z: number;
	x: number;
	y: number;
	synthetic: boolean;
	buildings: Array<{
		id: number;
		cx: number;
		cz: number;
		outer: Array<[number, number]>;
		holes: Array<Array<[number, number]>>;
		height: number;
		cls: string;
	}>;
	roads: OsmRoadRecord[];
	waters: OsmWaterRecord[];
	parks: OsmParkRecord[];
}

interface ChunkVisualSwap {
	geo: THREE.BufferGeometry;
	cyberColors: Float32Array;
	daylightColors: Float32Array;
}

interface BuiltOsmChunk {
	key: string;
	cx: number;
	cz: number;
	group: THREE.Group;
	disposables: THREE.BufferGeometry[];
	swaps: ChunkVisualSwap[];
	colliders: OsmBuildingCollider[];
	spatialCells: Map<string, OsmBuildingCollider[]>;
}

const SPATIAL_CELL_M = 24;

function spatialKey(x: number, z: number): string {
	return `${Math.floor(x / SPATIAL_CELL_M)},${Math.floor(z / SPATIAL_CELL_M)}`;
}

function dedupeRing(pts: Array<[number, number]>, minSpacing = 0.25): Array<[number, number]> {
	const out: Array<[number, number]> = [];
	for (const pt of pts) {
		if (out.length === 0) {
			out.push(pt);
		} else {
			const prev = out[out.length - 1];
			if (Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) >= minSpacing) {
				out.push(pt);
			}
		}
	}
	if (out.length > 2) {
		const first = out[0];
		const last = out[out.length - 1];
		if (Math.hypot(first[0] - last[0], first[1] - last[1]) < minSpacing) {
			out.pop();
		}
	}
	return out;
}

export class OsmWorldManager {
	readonly group = new THREE.Group();
	private scene: THREE.Scene;
	private config: OsmWorldConfig | null = null;
	private style: OsmVisualStyle = 'cyber';
	private isTouch = false;

	private originElevM = 0;
	private originGrounded = false;
	private onOriginReady: ((originGroundY: number) => void) | null = null;

	private demTiles = new Map<string, TerrariumTileEntry>();
	private vectorTiles = new Map<string, CachedProjectedTile>();
	private loadingTileKeys = new Set<string>();
	private activeChunks = new Map<string, BuiltOsmChunk>();
	private dirtyChunks = new Set<string>();
	private desiredChunkKeys = new Set<string>();
	private lastCenterChunkKey = '';
	private generation = 0;

	// Shared materials swapped instantaneously on Cyber <-> Daylight toggle
	private terrainMat: THREE.MeshStandardMaterial;
	private terrainWireMat: THREE.LineBasicMaterial;
	private buildingMat: THREE.MeshStandardMaterial;
	private edgeMat: THREE.LineBasicMaterial;
	private roadMat: THREE.MeshBasicMaterial;
	private waterMat: THREE.MeshBasicMaterial;

	constructor(scene: THREE.Scene, isTouch = false) {
		this.scene = scene;
		this.isTouch = isTouch;
		this.scene.add(this.group);

		this.terrainMat = new THREE.MeshStandardMaterial({
			vertexColors: true,
			roughness: 0.92,
			metalness: 0.08
		});
		this.terrainWireMat = new THREE.LineBasicMaterial({
			color: '#00f0ff',
			transparent: true,
			opacity: 0.14
		});
		this.buildingMat = new THREE.MeshStandardMaterial({
			vertexColors: true,
			roughness: 0.24,
			metalness: 0.72
		});
		this.edgeMat = new THREE.LineBasicMaterial({
			vertexColors: true,
			transparent: true,
			opacity: 0.9
		});
		this.roadMat = new THREE.MeshBasicMaterial({
			vertexColors: true,
			side: THREE.DoubleSide
		});
		this.waterMat = new THREE.MeshBasicMaterial({
			color: '#072a45',
			transparent: true,
			opacity: 0.88,
			side: THREE.DoubleSide
		});
	}

	configure(config: OsmWorldConfig, onOriginReady?: (groundY: number) => void): void {
		const sameOrigin =
			this.config &&
			Math.abs(this.config.lat - config.lat) < 1e-6 &&
			Math.abs(this.config.lon - config.lon) < 1e-6;
		const nextStyle: OsmVisualStyle = config.style === 'daylight' ? 'daylight' : 'cyber';

		if (sameOrigin) {
			this.config = { ...config, style: nextStyle };
			if (nextStyle !== this.style) {
				this.setVisualStyle(nextStyle);
			}
			return;
		}

		this.clear();
		this.generation += 1;
		this.config = { ...config, style: nextStyle };
		this.style = nextStyle;
		this.originElevM = 0;
		this.originGrounded = false;
		this.onOriginReady = onOriginReady ?? null;
		this.applyMaterialPalette();
		this.update(0, 0);
	}

	clear(): void {
		this.generation += 1;
		for (const ch of this.activeChunks.values()) {
			this.disposeChunk(ch);
		}
		this.activeChunks.clear();
		this.dirtyChunks.clear();
		this.desiredChunkKeys.clear();
		this.demTiles.clear();
		this.vectorTiles.clear();
		this.loadingTileKeys.clear();
		this.lastCenterChunkKey = '';
		this.config = null;
	}

	setVisualStyle(nextStyle: OsmVisualStyle): void {
		if (this.style === nextStyle) return;
		this.style = nextStyle;
		if (this.config) this.config.style = nextStyle;
		this.applyMaterialPalette();
		for (const ch of this.activeChunks.values()) {
			for (const sw of ch.swaps) {
				const arr = nextStyle === 'daylight' ? sw.daylightColors : sw.cyberColors;
				sw.geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
			}
		}
	}

	getVisualStyle(): OsmVisualStyle {
		return this.style;
	}

	private applyMaterialPalette(): void {
		if (this.style === 'daylight') {
			this.terrainMat.roughness = 0.96;
			this.terrainMat.metalness = 0.02;
			this.terrainWireMat.color.set('#3b556b');
			this.terrainWireMat.opacity = 0.1;
			this.buildingMat.roughness = 0.78;
			this.buildingMat.metalness = 0.08;
			this.edgeMat.opacity = 0.48;
			this.waterMat.color.set('#6cb9e6');
			this.waterMat.opacity = 0.92;
		} else {
			this.terrainMat.roughness = 0.9;
			this.terrainMat.metalness = 0.14;
			this.terrainWireMat.color.set('#00e5ff');
			this.terrainWireMat.opacity = 0.16;
			this.buildingMat.roughness = 0.2;
			this.buildingMat.metalness = 0.82;
			this.edgeMat.opacity = 0.92;
			this.waterMat.color.set('#062947');
			this.waterMat.opacity = 0.88;
		}
		this.terrainMat.needsUpdate = true;
		this.buildingMat.needsUpdate = true;
	}

	update(playerX: number, playerZ: number): void {
		if (!this.config) return;
		const cx = Math.floor(playerX / CHUNK_SIZE_M);
		const cz = Math.floor(playerZ / CHUNK_SIZE_M);
		const centerKey = `${cx},${cz}`;

		if (centerKey !== this.lastCenterChunkKey) {
			this.lastCenterChunkKey = centerKey;
			const rad = this.isTouch ? 1 : 1; // 3x3 = 768x768m streaming window
			const nextDesired = new Set<string>();
			for (let dx = -rad; dx <= rad; dx++) {
				for (let dz = -rad; dz <= rad; dz++) {
					nextDesired.add(`${cx + dx},${cz + dz}`);
				}
			}

			for (const [k, ch] of this.activeChunks.entries()) {
				if (!nextDesired.has(k)) {
					this.disposeChunk(ch);
					this.activeChunks.delete(k);
				}
			}
			this.desiredChunkKeys = nextDesired;
			for (const k of nextDesired) {
				this.ensureTilesForChunkKey(k);
			}
		}

		// Build at most 1 dirty chunk per frame so camera movement stays silky smooth
		for (const k of this.dirtyChunks) {
			this.dirtyChunks.delete(k);
			if (this.desiredChunkKeys.has(k)) {
				this.rebuildChunk(k);
				break;
			}
		}
	}

	private getChunksBoundingTiles(cx: number, cz: number): Array<{ z: number; x: number; y: number }> {
		if (!this.config) return [];
		const minX = cx * CHUNK_SIZE_M - 32;
		const maxX = (cx + 1) * CHUNK_SIZE_M + 32;
		const minZ = cz * CHUNK_SIZE_M - 32;
		const maxZ = (cz + 1) * CHUNK_SIZE_M + 32;

		const nw = localMetersToLatLon(minX, minZ, this.config.lat, this.config.lon);
		const se = localMetersToLatLon(maxX, maxZ, this.config.lat, this.config.lon);
		const tNW = latLonToTile(nw.lat, nw.lon, OSM_DEFAULT_ZOOM);
		const tSE = latLonToTile(se.lat, se.lon, OSM_DEFAULT_ZOOM);

		const minTx = Math.min(tNW.x, tSE.x);
		const maxTx = Math.max(tNW.x, tSE.x);
		const minTy = Math.min(tNW.y, tSE.y);
		const maxTy = Math.max(tNW.y, tSE.y);

		const out: Array<{ z: number; x: number; y: number }> = [];
		for (let tx = minTx; tx <= maxTx; tx++) {
			for (let ty = minTy; ty <= maxTy; ty++) {
				out.push({ z: OSM_DEFAULT_ZOOM, x: tx, y: ty });
			}
		}
		return out;
	}

	private ensureTilesForChunkKey(chunkKey: string): void {
		const [cxStr, czStr] = chunkKey.split(',');
		const cx = Number(cxStr);
		const cz = Number(czStr);
		const tiles = this.getChunksBoundingTiles(cx, cz);

		let allReady = true;
		for (const t of tiles) {
			const tKey = `${t.z}/${t.x}/${t.y}`;
			if (!this.demTiles.has(tKey) || !this.vectorTiles.has(tKey)) {
				allReady = false;
				this.requestTilePair(t.z, t.x, t.y, tKey);
			}
		}
		if (allReady || !this.activeChunks.has(chunkKey)) {
			this.dirtyChunks.add(chunkKey);
		}
	}

	private requestTilePair(z: number, x: number, y: number, tKey: string): void {
		if (this.loadingTileKeys.has(tKey) || !this.config) return;
		this.loadingTileKeys.add(tKey);
		const gen = this.generation;
		const originLat = this.config.lat;
		const originLon = this.config.lon;

		void Promise.all([
			osmDataClient.fetchTerrariumTile(z, x, y),
			osmDataClient.fetchVectorTile(z, x, y)
		]).then(([demEntry, vecEntry]) => {
			this.loadingTileKeys.delete(tKey);
			if (gen !== this.generation || !this.config) return;

			this.demTiles.set(tKey, demEntry);
			this.vectorTiles.set(tKey, this.projectVectorTile(tKey, z, x, y, vecEntry, originLat, originLon));

			if (!this.originGrounded) {
				const originTile = latLonToTile(originLat, originLon, OSM_DEFAULT_ZOOM);
				const originKey = `${originTile.z}/${originTile.x}/${originTile.y}`;
				if (this.demTiles.has(originKey)) {
					this.originElevM = this.sampleAbsoluteElevationAtLatLon(originLat, originLon);
					this.originGrounded = true;
					for (const k of this.desiredChunkKeys) {
						this.dirtyChunks.add(k);
					}
					this.onOriginReady?.(this.sampleWorldHeight(0, 0));
					return;
				}
			}

			for (const k of this.desiredChunkKeys) {
				const [cxStr, czStr] = k.split(',');
				const needed = this.getChunksBoundingTiles(Number(cxStr), Number(czStr));
				if (needed.some((nt) => `${nt.z}/${nt.x}/${nt.y}` === tKey)) {
					this.dirtyChunks.add(k);
				}
			}
		});
	}

	private projectVectorTile(
		key: string,
		z: number,
		x: number,
		y: number,
		vecEntry: VectorTileEntry,
		originLat: number,
		originLon: number
	): CachedProjectedTile {
		const buildings: CachedProjectedTile['buildings'] = [];
		const roads: OsmRoadRecord[] = [];
		const waters: OsmWaterRecord[] = [];
		const parks: OsmParkRecord[] = [];

		const bLayer = vecEntry.tile.layers.building;
		if (bLayer) {
			const ext = bLayer.extent || 4096;
			for (const feat of bLayer.features) {
				if (feat.type !== 'polygon' || !feat.polygons) continue;
				for (const poly of feat.polygons) {
					const rawOuter = poly.outer.map(([px, py]) => {
						const ll = tilePixelToLatLon(z, x, y, px, py, ext);
						const m = latLonToLocalMeters(ll.lat, ll.lon, originLat, originLon);
						return [m.x, m.z] as [number, number];
					});
					const outer = dedupeRing(rawOuter, 0.35);
					if (outer.length < 3 || Math.abs(signedPolygonArea2D(outer)) < 2.2) continue;

					const holes: Array<Array<[number, number]>> = [];
					for (const h of poly.holes) {
						const rawHole = h.map(([px, py]) => {
							const ll = tilePixelToLatLon(z, x, y, px, py, ext);
							const m = latLonToLocalMeters(ll.lat, ll.lon, originLat, originLon);
							return [m.x, m.z] as [number, number];
						});
						const dh = dedupeRing(rawHole, 0.35);
						if (dh.length >= 3 && Math.abs(signedPolygonArea2D(dh)) >= 1.5) {
							holes.push(dh);
						}
					}

					let sumX = 0;
					let sumZ = 0;
					for (const pt of outer) {
						sumX += pt[0];
						sumZ += pt[1];
					}
					const cx = sumX / outer.length;
					const cz = sumZ / outer.length;
					const { height } = estimateBuildingHeight(feat.properties, feat.id + Math.round(cx + cz));
					buildings.push({
						id: feat.id,
						cx,
						cz,
						outer,
						holes,
						height,
						cls: String(feat.properties.class ?? feat.properties.subclass ?? '')
					});
				}
			}
		}

		const tLayer = vecEntry.tile.layers.transportation;
		if (tLayer) {
			const ext = tLayer.extent || 4096;
			for (const feat of tLayer.features) {
				if (feat.type !== 'linestring') continue;
				const cls = String(feat.properties.class ?? '').toLowerCase();
				const halfWidth =
					cls === 'motorway' || cls === 'trunk'
						? 5.2
						: cls === 'primary'
							? 4.2
							: cls === 'secondary'
								? 3.4
								: cls === 'tertiary'
									? 2.8
									: cls === 'path' || cls === 'footway' || cls === 'cycleway'
										? 1.15
										: 2.2;
				for (const ring of feat.rings) {
					if (ring.length < 2) continue;
					const pts = dedupeRing(
						ring.map(([px, py]) => {
							const ll = tilePixelToLatLon(z, x, y, px, py, ext);
							const m = latLonToLocalMeters(ll.lat, ll.lon, originLat, originLon);
							return [m.x, m.z] as [number, number];
						}),
						1.2
					);
					if (pts.length >= 2) {
						roads.push({ points: pts, halfWidth, roadClass: cls });
					}
				}
			}
		}

		const wLayer = vecEntry.tile.layers.water;
		if (wLayer) {
			const ext = wLayer.extent || 4096;
			for (const feat of wLayer.features) {
				if (feat.type !== 'polygon' || !feat.polygons) continue;
				for (const poly of feat.polygons) {
					const outer = dedupeRing(
						poly.outer.map(([px, py]) => {
							const ll = tilePixelToLatLon(z, x, y, px, py, ext);
							const m = latLonToLocalMeters(ll.lat, ll.lon, originLat, originLon);
							return [m.x, m.z] as [number, number];
						}),
						1.0
					);
					if (outer.length >= 3 && Math.abs(signedPolygonArea2D(outer)) > 6) {
						waters.push({ outer, holes: [] });
					}
				}
			}
		}

		for (const pName of ['park', 'landcover'] as const) {
			const pLayer = vecEntry.tile.layers[pName];
			if (!pLayer) continue;
			const ext = pLayer.extent || 4096;
			for (const feat of pLayer.features) {
				if (feat.type !== 'polygon' || !feat.polygons) continue;
				const cls = String(feat.properties.class ?? '').toLowerCase();
				if (
					pName === 'landcover' &&
					!cls.includes('grass') &&
					!cls.includes('wood') &&
					!cls.includes('forest') &&
					!cls.includes('park')
				) {
					continue;
				}
				for (const poly of feat.polygons) {
					const outer = dedupeRing(
						poly.outer.map(([px, py]) => {
							const ll = tilePixelToLatLon(z, x, y, px, py, ext);
							const m = latLonToLocalMeters(ll.lat, ll.lon, originLat, originLon);
							return [m.x, m.z] as [number, number];
						}),
						1.5
					);
					if (outer.length >= 3) {
						const b = computePolygonBounds2D(outer);
						parks.push({ ...b, outer });
					}
				}
			}
		}

		return {
			key,
			z,
			x,
			y,
			synthetic: vecEntry.synthetic,
			buildings,
			roads,
			waters,
			parks
		};
	}

	private sampleAbsoluteElevationAtLatLon(lat: number, lon: number): number {
		const { tx, ty } = latLonToTileFloat(lat, lon, OSM_DEFAULT_ZOOM);
		const n = 2 ** OSM_DEFAULT_ZOOM;
		const ix = Math.max(0, Math.min(n - 1, Math.floor(tx)));
		const iy = Math.max(0, Math.min(n - 1, Math.floor(ty)));
		const entry = this.demTiles.get(`${OSM_DEFAULT_ZOOM}/${ix}/${iy}`);
		if (!entry) return this.originElevM;
		return sampleHeightGridBilinear(entry.grid, entry.size, tx - ix, ty - iy);
	}

	sampleWorldHeight(wx: number, wz: number): number {
		if (!this.config) return 0;
		const ll = localMetersToLatLon(wx, wz, this.config.lat, this.config.lon);
		const absElev = this.sampleAbsoluteElevationAtLatLon(ll.lat, ll.lon);
		return absElev - this.originElevM;
	}

	private rebuildChunk(chunkKey: string): void {
		if (!this.config) return;
		const prev = this.activeChunks.get(chunkKey);
		if (prev) {
			this.disposeChunk(prev);
			this.activeChunks.delete(chunkKey);
		}

		const [cxStr, czStr] = chunkKey.split(',');
		const cx = Number(cxStr);
		const cz = Number(czStr);
		const minX = cx * CHUNK_SIZE_M;
		const maxX = minX + CHUNK_SIZE_M;
		const minZ = cz * CHUNK_SIZE_M;
		const maxZ = minZ + CHUNK_SIZE_M;

		const boundTiles = this.getChunksBoundingTiles(cx, cz);
		const seenTiles = new Map<string, CachedProjectedTile>();
		for (const bt of boundTiles) {
			const tKey = `${bt.z}/${bt.x}/${bt.y}`;
			const vt = this.vectorTiles.get(tKey);
			if (vt) seenTiles.set(tKey, vt);
		}
		const parksChunk: OsmParkRecord[] = [];
		const buildingsChunk: CachedProjectedTile['buildings'] = [];
		const roadsChunk: OsmRoadRecord[] = [];
		const watersChunk: OsmWaterRecord[] = [];

		for (const vt of seenTiles.values()) {
			for (const p of vt.parks) {
				if (p.maxX >= minX && p.minX <= maxX && p.maxZ >= minZ && p.minZ <= maxZ) {
					parksChunk.push(p);
				}
			}
			for (const b of vt.buildings) {
				if (b.cx >= minX && b.cx < maxX && b.cz >= minZ && b.cz < maxZ) {
					buildingsChunk.push(b);
				}
			}
			for (const r of vt.roads) {
				if (r.points.some(([rx, rz]) => rx >= minX - 24 && rx <= maxX + 24 && rz >= minZ - 24 && rz <= maxZ + 24)) {
					roadsChunk.push(r);
				}
			}
			for (const w of vt.waters) {
				const b = computePolygonBounds2D(w.outer);
				if (b.maxX >= minX && b.minX <= maxX && b.maxZ >= minZ && b.minZ <= maxZ) {
					watersChunk.push(w);
				}
			}
		}

		const chunkGroup = new THREE.Group();
		const disposables: THREE.BufferGeometry[] = [];
		const swaps: ChunkVisualSwap[] = [];
		const colliders: OsmBuildingCollider[] = [];
		const spatialCells = new Map<string, OsmBuildingCollider[]>();

		// 1. Square-grid 32x32 1:1 Heightfield Terrain
		const terrainBuilt = this.buildTerrainMesh(minX, minZ, parksChunk);
		disposables.push(terrainBuilt.geo, terrainBuilt.wireGeo);
		swaps.push(terrainBuilt.swap);
		chunkGroup.add(terrainBuilt.mesh, terrainBuilt.wireMesh);

		// 2. Real Polygon Building Extrusions + Crisp Corner/Roof Edges
		if (buildingsChunk.length > 0) {
			const bBuilt = this.buildBuildingsMesh(buildingsChunk);
			if (bBuilt) {
				disposables.push(bBuilt.bldGeo, bBuilt.edgeGeo);
				swaps.push(bBuilt.bldSwap, bBuilt.edgeSwap);
				chunkGroup.add(bBuilt.bldMesh, bBuilt.edgeMesh);
				for (const c of bBuilt.colliders) {
					colliders.push(c);
					const gx0 = Math.floor((c.minX - 1) / SPATIAL_CELL_M);
					const gx1 = Math.floor((c.maxX + 1) / SPATIAL_CELL_M);
					const gz0 = Math.floor((c.minZ - 1) / SPATIAL_CELL_M);
					const gz1 = Math.floor((c.maxZ + 1) / SPATIAL_CELL_M);
					for (let gx = gx0; gx <= gx1; gx++) {
						for (let gz = gz0; gz <= gz1; gz++) {
							const sk = `${gx},${gz}`;
							const bucket = spatialCells.get(sk);
							if (bucket) bucket.push(c);
							else spatialCells.set(sk, [c]);
						}
					}
				}
			}
		}

		// 3. Sloped Road Ribbons
		if (roadsChunk.length > 0) {
			const rBuilt = this.buildRoadsMesh(roadsChunk);
			if (rBuilt) {
				disposables.push(rBuilt.geo);
				swaps.push(rBuilt.swap);
				chunkGroup.add(rBuilt.mesh);
			}
		}

		// 4. Water Surface Polygons
		if (watersChunk.length > 0) {
			const wGeo = this.buildWaterMesh(watersChunk);
			if (wGeo) {
				disposables.push(wGeo);
				chunkGroup.add(new THREE.Mesh(wGeo, this.waterMat));
			}
		}

		this.group.add(chunkGroup);
		this.activeChunks.set(chunkKey, {
			key: chunkKey,
			cx,
			cz,
			group: chunkGroup,
			disposables,
			swaps,
			colliders,
			spatialCells
		});
	}

	private buildTerrainMesh(minX: number, minZ: number, parks: OsmParkRecord[]) {
		const step = CHUNK_SIZE_M / GRID_DIVS;
		const vertsPerRow = GRID_DIVS + 1;
		const vertCount = vertsPerRow * vertsPerRow;
		const positions = new Float32Array(vertCount * 3);
		const cyberColors = new Float32Array(vertCount * 3);
		const daylightColors = new Float32Array(vertCount * 3);
		const indices: number[] = [];

		for (let iz = 0; iz <= GRID_DIVS; iz++) {
			const wz = minZ + iz * step;
			for (let ix = 0; ix <= GRID_DIVS; ix++) {
				const wx = minX + ix * step;
				const wy = this.sampleWorldHeight(wx, wz);
				const vIdx = iz * vertsPerRow + ix;
				const p3 = vIdx * 3;
				positions[p3] = wx;
				positions[p3 + 1] = wy;
				positions[p3 + 2] = wz;

				let inPark = false;
				for (const pk of parks) {
					if (wx >= pk.minX && wx <= pk.maxX && wz >= pk.minZ && wz <= pk.maxZ && pointInPolygon2D(wx, wz, pk.outer)) {
						inPark = true;
						break;
					}
				}

				const elevShade = Math.max(0, Math.min(1, (wy + 10) / 70));
				if (inPark) {
					cyberColors[p3] = 0.03;
					cyberColors[p3 + 1] = 0.16 + elevShade * 0.08;
					cyberColors[p3 + 2] = 0.11;

					daylightColors[p3] = 0.56;
					daylightColors[p3 + 1] = 0.78 + elevShade * 0.06;
					daylightColors[p3 + 2] = 0.52;
				} else {
					cyberColors[p3] = 0.025 + elevShade * 0.03;
					cyberColors[p3 + 1] = 0.045 + elevShade * 0.05;
					cyberColors[p3 + 2] = 0.09 + elevShade * 0.06;

					daylightColors[p3] = 0.84 + elevShade * 0.08;
					daylightColors[p3 + 1] = 0.82 + elevShade * 0.07;
					daylightColors[p3 + 2] = 0.77 + elevShade * 0.06;
				}
			}
		}

		const wireVerts: number[] = [];
		for (let iz = 0; iz < GRID_DIVS; iz++) {
			for (let ix = 0; ix < GRID_DIVS; ix++) {
				const a = iz * vertsPerRow + ix;
				const b = a + 1;
				const c = (iz + 1) * vertsPerRow + ix;
				const d = c + 1;
				indices.push(a, c, b, b, c, d);
				if ((ix + iz) % 2 === 0 || ix % 2 === 0) {
					const a3 = a * 3;
					const b3 = b * 3;
					const c3 = c * 3;
					wireVerts.push(
						positions[a3], positions[a3 + 1] + 0.06, positions[a3 + 2],
						positions[b3], positions[b3 + 1] + 0.06, positions[b3 + 2],
						positions[a3], positions[a3 + 1] + 0.06, positions[a3 + 2],
						positions[c3], positions[c3 + 1] + 0.06, positions[c3 + 2]
					);
				}
			}
		}

		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
		geo.setAttribute(
			'color',
			new THREE.BufferAttribute(this.style === 'daylight' ? daylightColors : cyberColors, 3)
		);
		geo.setIndex(indices);
		geo.computeVertexNormals();

		const wireGeo = new THREE.BufferGeometry();
		wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(wireVerts, 3));

		const mesh = new THREE.Mesh(geo, this.terrainMat);
		const wireMesh = new THREE.LineSegments(wireGeo, this.terrainWireMat);

		return {
			geo,
			wireGeo,
			mesh,
			wireMesh,
			swap: { geo, cyberColors, daylightColors }
		};
	}

	private buildBuildingsMesh(buildings: CachedProjectedTile['buildings']) {
		const posChunks: Float32Array[] = [];
		const normChunks: Float32Array[] = [];
		const cyberChunks: Float32Array[] = [];
		const dayChunks: Float32Array[] = [];
		const edgePosList: number[] = [];
		const edgeCyberList: number[] = [];
		const edgeDayList: number[] = [];
		const colliders: OsmBuildingCollider[] = [];

		let totalVerts = 0;

		for (const b of buildings) {
			let minGroundY = Infinity;
			let maxGroundY = -Infinity;
			for (const [wx, wz] of b.outer) {
				const gy = this.sampleWorldHeight(wx, wz);
				if (gy < minGroundY) minGroundY = gy;
				if (gy > maxGroundY) maxGroundY = gy;
			}
			if (!Number.isFinite(minGroundY)) continue;

			const baseY = minGroundY - 1.5;
			const topY = maxGroundY + b.height;
			const depth = Math.max(2.5, topY - baseY);

			const shapePts = ensureRingWinding(
				b.outer.map(([wx, wz]) => [wx, -wz] as [number, number]),
				true
			);
			const shape = new THREE.Shape(shapePts.map(([sx, sy]) => new THREE.Vector2(sx, sy)));
			for (const hole of b.holes) {
				const hPts = ensureRingWinding(
					hole.map(([wx, wz]) => [wx, -wz] as [number, number]),
					false
				);
				shape.holes.push(new THREE.Path(hPts.map(([sx, sy]) => new THREE.Vector2(sx, sy))));
			}

			let ex: THREE.BufferGeometry;
			try {
				ex = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 });
			} catch {
				continue;
			}

			ex.rotateX(-Math.PI / 2);
			ex.translate(0, baseY, 0);
			const nonIdx = ex.index ? ex.toNonIndexed() : ex;
			nonIdx.computeVertexNormals();
			if (nonIdx !== ex) ex.dispose();

			const pAttr = nonIdx.getAttribute('position') as THREE.BufferAttribute;
			const nAttr = nonIdx.getAttribute('normal') as THREE.BufferAttribute;
			const count = pAttr.count;
			if (count === 0) {
				nonIdx.dispose();
				continue;
			}

			const posCopy = new Float32Array(pAttr.array);
			const normCopy = new Float32Array(nAttr.array);
			const cyCol = new Float32Array(count * 3);
			const dyCol = new Float32Array(count * 3);

			const hNorm = Math.min(1, b.height / 42);
			const cyAccent =
				b.height >= 28 ? new THREE.Color('#b44cff') : b.height >= 16 ? new THREE.Color('#00f0ff') : new THREE.Color('#00ff9d');
			const cyBody = new THREE.Color(0x050e1a).lerp(cyAccent, 0.08 + hNorm * 0.14);
			const dayTint = (b.id % 5) * 0.025;
			const dyBody = new THREE.Color(0xdcd6cb - Math.round(dayTint * 255));
			dyBody.setRGB(0.84 - dayTint, 0.81 - dayTint * 0.8, 0.75 - dayTint * 0.5);
			if (b.height >= 24) dyBody.setRGB(0.76, 0.82, 0.88);

			for (let i = 0; i < count; i++) {
				const i3 = i * 3;
				const isRoof = normCopy[i3 + 1] > 0.7;
				cyCol[i3] = isRoof ? cyBody.r * 1.45 : cyBody.r;
				cyCol[i3 + 1] = isRoof ? cyBody.g * 1.45 : cyBody.g;
				cyCol[i3 + 2] = isRoof ? cyBody.b * 1.45 : cyBody.b;

				dyCol[i3] = isRoof ? Math.min(1, dyBody.r * 1.07) : dyBody.r * 0.94;
				dyCol[i3 + 1] = isRoof ? Math.min(1, dyBody.g * 1.07) : dyBody.g * 0.94;
				dyCol[i3 + 2] = isRoof ? Math.min(1, dyBody.b * 1.07) : dyBody.b * 0.94;
			}

			posChunks.push(posCopy);
			normChunks.push(normCopy);
			cyberChunks.push(cyCol);
			dayChunks.push(dyCol);
			totalVerts += count;
			nonIdx.dispose();

			// Crisp wireframe corner + roof outline segments
			for (let k = 0; k < b.outer.length; k++) {
				const a = b.outer[k];
				const nxt = b.outer[(k + 1) % b.outer.length];
				// Roof outline
				edgePosList.push(a[0], topY + 0.04, a[1], nxt[0], topY + 0.04, nxt[1]);
				// Vertical corner
				edgePosList.push(a[0], Math.max(baseY, minGroundY - 0.1), a[1], a[0], topY + 0.04, a[1]);

				for (let p = 0; p < 4; p++) {
					edgeCyberList.push(cyAccent.r, cyAccent.g, cyAccent.b);
					edgeDayList.push(0.42, 0.44, 0.48);
				}
			}

			const bounds = computePolygonBounds2D(b.outer);
			colliders.push({
				...bounds,
				baseY,
				topY,
				outer: b.outer,
				holes: b.holes
			});
		}

		if (totalVerts === 0) return null;

		const positions = new Float32Array(totalVerts * 3);
		const normals = new Float32Array(totalVerts * 3);
		const cyberColors = new Float32Array(totalVerts * 3);
		const daylightColors = new Float32Array(totalVerts * 3);

		let offset = 0;
		for (let i = 0; i < posChunks.length; i++) {
			positions.set(posChunks[i], offset);
			normals.set(normChunks[i], offset);
			cyberColors.set(cyberChunks[i], offset);
			daylightColors.set(dayChunks[i], offset);
			offset += posChunks[i].length;
		}

		const bldGeo = new THREE.BufferGeometry();
		bldGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
		bldGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
		bldGeo.setAttribute(
			'color',
			new THREE.BufferAttribute(this.style === 'daylight' ? daylightColors : cyberColors, 3)
		);
		const bldMesh = new THREE.Mesh(bldGeo, this.buildingMat);

		const edgePosArr = new Float32Array(edgePosList);
		const edgeCyArr = new Float32Array(edgeCyberList);
		const edgeDyArr = new Float32Array(edgeDayList);
		const edgeGeo = new THREE.BufferGeometry();
		edgeGeo.setAttribute('position', new THREE.BufferAttribute(edgePosArr, 3));
		edgeGeo.setAttribute(
			'color',
			new THREE.BufferAttribute(this.style === 'daylight' ? edgeDyArr : edgeCyArr, 3)
		);
		const edgeMesh = new THREE.LineSegments(edgeGeo, this.edgeMat);

		return {
			bldGeo,
			edgeGeo,
			bldMesh,
			edgeMesh,
			colliders,
			bldSwap: { geo: bldGeo, cyberColors, daylightColors },
			edgeSwap: { geo: edgeGeo, cyberColors: edgeCyArr, daylightColors: edgeDyArr }
		};
	}

	private buildRoadsMesh(roads: OsmRoadRecord[]) {
		const positions: number[] = [];
		const cyberList: number[] = [];
		const dayList: number[] = [];

		for (const r of roads) {
			const isMajor = r.roadClass === 'motorway' || r.roadClass === 'trunk' || r.roadClass === 'primary';
			const cy = isMajor ? [0.95, 0.62, 0.08] : [0.0, 0.72, 0.88];
			const dy = isMajor ? [0.97, 0.82, 0.44] : [0.94, 0.94, 0.96];

			for (let i = 0; i < r.points.length - 1; i++) {
				const [ax, az] = r.points[i];
				const [bx, bz] = r.points[i + 1];
				const dx = bx - ax;
				const dz = bz - az;
				const len = Math.hypot(dx, dz);
				if (len < 0.4) continue;
				const nx = (-dz / len) * r.halfWidth;
				const nz = (dx / len) * r.halfWidth;

				const ay = this.sampleWorldHeight(ax, az) + 0.14;
				const by = this.sampleWorldHeight(bx, bz) + 0.14;

				const p1x = ax + nx, p1z = az + nz;
				const p2x = ax - nx, p2z = az - nz;
				const p3x = bx + nx, p3z = bz + nz;
				const p4x = bx - nx, p4z = bz - nz;

				positions.push(
					p1x, ay, p1z, p2x, ay, p2z, p3x, by, p3z,
					p3x, by, p3z, p2x, ay, p2z, p4x, by, p4z
				);
				for (let k = 0; k < 6; k++) {
					cyberList.push(cy[0], cy[1], cy[2]);
					dayList.push(dy[0], dy[1], dy[2]);
				}
			}
		}

		if (positions.length === 0) return null;
		const geo = new THREE.BufferGeometry();
		const cyberColors = new Float32Array(cyberList);
		const daylightColors = new Float32Array(dayList);
		geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
		geo.setAttribute(
			'color',
			new THREE.BufferAttribute(this.style === 'daylight' ? daylightColors : cyberColors, 3)
		);
		const mesh = new THREE.Mesh(geo, this.roadMat);
		return {
			geo,
			mesh,
			swap: { geo, cyberColors, daylightColors }
		};
	}

	private buildWaterMesh(waters: OsmWaterRecord[]): THREE.BufferGeometry | null {
		const posChunks: Float32Array[] = [];
		let totalVerts = 0;

		for (const w of waters) {
			const shapePts = ensureRingWinding(
				w.outer.map(([wx, wz]) => [wx, -wz] as [number, number]),
				true
			);
			const shape = new THREE.Shape(shapePts.map(([sx, sy]) => new THREE.Vector2(sx, sy)));
			let sg: THREE.BufferGeometry;
			try {
				sg = new THREE.ShapeGeometry(shape, 1);
			} catch {
				continue;
			}
			sg.rotateX(-Math.PI / 2);
			const yLevel = this.sampleWorldHeight(w.outer[0][0], w.outer[0][1]) + 0.08;
			sg.translate(0, yLevel, 0);
			const nonIdx = sg.index ? sg.toNonIndexed() : sg;
			if (nonIdx !== sg) sg.dispose();
			const pAttr = nonIdx.getAttribute('position') as THREE.BufferAttribute;
			if (pAttr.count > 0) {
				posChunks.push(new Float32Array(pAttr.array));
				totalVerts += pAttr.count;
			}
			nonIdx.dispose();
		}

		if (totalVerts === 0) return null;
		const positions = new Float32Array(totalVerts * 3);
		let offset = 0;
		for (const pc of posChunks) {
			positions.set(pc, offset);
			offset += pc.length;
		}
		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
		return geo;
	}

	createCollider(): VoxelCollider {
		return {
			isSolid: (wx: number, wy: number, wz: number): boolean => {
				const cx = Math.floor(wx / CHUNK_SIZE_M);
				const cz = Math.floor(wz / CHUNK_SIZE_M);
				const ch = this.activeChunks.get(`${cx},${cz}`);
				if (!ch) return false;
				const bucket = ch.spatialCells.get(spatialKey(wx, wz));
				if (!bucket) return false;
				for (const b of bucket) {
					if (wy < b.baseY || wy >= b.topY - 0.15) continue;
					if (wx < b.minX || wx > b.maxX || wz < b.minZ || wz > b.maxZ) continue;
					if (pointInPolygon2D(wx, wz, b.outer, b.holes)) {
						return true;
					}
				}
				return false;
			},
			getSupportY: (wx: number, wz: number, feetY: number, radius = 0): number => {
				let bestY = this.sampleWorldHeight(wx, wz);
				const r = radius > 0 ? radius * 0.55 : 0;
				const pts: Array<[number, number]> =
					r > 0
						? [
								[wx, wz],
								[wx - r, wz - r],
								[wx + r, wz - r],
								[wx - r, wz + r],
								[wx + r, wz + r]
							]
						: [[wx, wz]];

				const cx = Math.floor(wx / CHUNK_SIZE_M);
				const cz = Math.floor(wz / CHUNK_SIZE_M);
				const ch = this.activeChunks.get(`${cx},${cz}`);
				if (ch) {
					const bucket = ch.spatialCells.get(spatialKey(wx, wz));
					if (bucket) {
						for (const b of bucket) {
							if (b.topY > feetY + 0.55) continue;
							for (const [px, pz] of pts) {
								if (px >= b.minX && px <= b.maxX && pz >= b.minZ && pz <= b.maxZ) {
									if (pointInPolygon2D(px, pz, b.outer, b.holes) && b.topY > bestY) {
										bestY = b.topY;
									}
								}
							}
						}
					}
				}
				return bestY;
			}
		};
	}

	getHudSnapshot(playerX: number, playerZ: number): OsmHudState | null {
		if (!this.config) return null;
		const ll = localMetersToLatLon(playerX, playerZ, this.config.lat, this.config.lon);
		const absElev = this.sampleAbsoluteElevationAtLatLon(ll.lat, ll.lon);
		let offlineFallback = false;
		for (const vt of this.vectorTiles.values()) {
			if (vt.synthetic) {
				offlineFallback = true;
				break;
			}
		}
		return {
			lat: Number(ll.lat.toFixed(5)),
			lon: Number(ll.lon.toFixed(5)),
			label: this.config.label,
			elevM: Math.round(absElev),
			style: this.style,
			loadedTiles: this.vectorTiles.size,
			loading: this.loadingTileKeys.size > 0,
			offlineFallback
		};
	}

	private disposeChunk(ch: BuiltOsmChunk): void {
		this.group.remove(ch.group);
		for (const d of ch.disposables) d.dispose();
	}

	dispose(): void {
		this.clear();
		this.scene.remove(this.group);
		this.terrainMat.dispose();
		this.terrainWireMat.dispose();
		this.buildingMat.dispose();
		this.edgeMat.dispose();
		this.roadMat.dispose();
		this.waterMat.dispose();
	}
}
