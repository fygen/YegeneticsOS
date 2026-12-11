import * as THREE from 'three';
import type { VoxelCollider } from '$lib/three/ControlsManager';
import type { OsmWorldConfig } from '$lib/engine/WorldMapSchema';
import {
	osmDataClient,
	type OverpassBuildingTag,
	type OverpassPoiNode,
	type TerrariumTileEntry,
	type VectorTileEntry
} from './OsmDataClient';
import {
	FLOOR_HEIGHT_M,
	OSM_DEFAULT_ZOOM,
	OSM_DEM_ZOOM,
	type OsmVisualStyle,
	computePolygonBounds2D,
	computeSeaDatumElevation,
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
import { classifyOsmPoi, getOsmPoiSpec, type OsmPoiCategory } from './OsmPoiCatalog';
import { snapDoorwayToBuildingEdge } from '../CorruptedZoneMath';

const CHUNK_SIZE_M = 256;
const MAX_POI_SPRITES = 18;
const MAX_POI_RADIUS_M = 115;

export interface OsmHudState {
	lat: number;
	lon: number;
	label: string;
	elevM: number;
	waterDepthM: number;
	underwater: boolean;
	currentStreet: string;
	currentDistrict: string;
	style: OsmVisualStyle;
	loadedTiles: number;
	loading: boolean;
	offlineFallback: boolean;
	playerYaw: number;
	nearbyPoiCount: number;
}

export interface OsmInspectTarget {
	buildingKey?: string;
	chunkKey?: string;
	name: string;
	category: OsmPoiCategory;
	categoryLabelTr: string;
	categoryLabelEn: string;
	icon: string;
	street?: string;
	houseNumber?: string;
	floors?: number;
	heightM?: number;
	source?: 'override' | 'osm' | 'estimated';
	canCalibrateFloors: boolean;
	lat: number;
	lon: number;
}

interface OsmBuildingCollider {
	buildingKey: string;
	lat: number;
	lon: number;
	name: string;
	category: OsmPoiCategory;
	street?: string;
	houseNumber?: string;
	floors: number;
	heightM: number;
	source: 'override' | 'osm' | 'estimated';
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

interface OsmStreetLabelRecord {
	name: string;
	points: Array<[number, number]>;
	cx: number;
	cz: number;
}

interface OsmPoiRecord {
	id: string;
	name: string;
	x: number;
	z: number;
	lat: number;
	lon: number;
	category: OsmPoiCategory;
	icon: string;
	cyberHex: string;
	dayHex: string;
	categoryLabelTr: string;
	categoryLabelEn: string;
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
		lat: number;
		lon: number;
		outer: Array<[number, number]>;
		holes: Array<Array<[number, number]>>;
		areaM2: number;
		props: Record<string, string | number | boolean>;
		cls: string;
	}>;
	roads: OsmRoadRecord[];
	streetLabels: OsmStreetLabelRecord[];
	pois: OsmPoiRecord[];
	places: Array<{ name: string; x: number; z: number }>;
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

interface PoiSpriteSlot {
	sprite: THREE.Sprite;
	canvas: HTMLCanvasElement;
	ctx: CanvasRenderingContext2D;
	tex: THREE.CanvasTexture;
	lastSig: string;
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

function pointToSegmentDistSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
	const dx = bx - ax;
	const dz = bz - az;
	const lenSq = dx * dx + dz * dz;
	if (lenSq <= 1e-6) return (px - ax) ** 2 + (pz - az) ** 2;
	const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
	const projX = ax + dx * t;
	const projZ = az + dz * t;
	return (px - projX) ** 2 + (pz - projZ) ** 2;
}

function createFacadeTexture(style: OsmVisualStyle): THREE.CanvasTexture {
	const canvas = document.createElement('canvas');
	canvas.width = 128;
	canvas.height = 128;
	const ctx = canvas.getContext('2d');
	if (ctx) {
		if (style === 'daylight') {
			ctx.fillStyle = '#ece9e1';
			ctx.fillRect(0, 0, 128, 128);
			// Slab divider line at floor seam (y=0..8 & y=120..128)
			ctx.fillStyle = '#c8c3b8';
			ctx.fillRect(0, 0, 128, 10);
			ctx.fillRect(0, 118, 128, 10);
			// Crisp apartment windows across the 3.1m story band
			for (let x = 10; x < 120; x += 28) {
				ctx.fillStyle = '#536f88';
				ctx.fillRect(x, 26, 18, 66);
				ctx.fillStyle = '#789bb8';
				ctx.fillRect(x + 2, 28, 14, 24);
			}
		} else {
			ctx.fillStyle = '#a8bac9';
			ctx.fillRect(0, 0, 128, 128);
			// Floor slab neon seam
			ctx.fillStyle = '#d4f7ff';
			ctx.fillRect(0, 0, 128, 6);
			ctx.fillRect(0, 122, 128, 6);
			// Illuminated window slits per 3.1m floor
			for (let x = 10; x < 120; x += 28) {
				ctx.fillStyle = '#506478';
				ctx.fillRect(x, 28, 18, 58);
				if ((x / 28) % 2 === 0) {
					ctx.fillStyle = '#e8fbff';
					ctx.fillRect(x + 3, 34, 12, 16);
				}
			}
		}
	}
	const tex = new THREE.CanvasTexture(canvas);
	tex.wrapS = THREE.RepeatWrapping;
	tex.wrapT = THREE.RepeatWrapping;
	tex.anisotropy = 4;
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

export class OsmWorldManager {
	readonly group = new THREE.Group();
	private poiGroup = new THREE.Group();
	private scene: THREE.Scene;
	private config: OsmWorldConfig | null = null;
	private style: OsmVisualStyle = 'cyber';
	private isTouch = false;

	private originElevM = 0;
	private datumElevM = 0;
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

	private overpassBuildings: OverpassBuildingTag[] = [];
	private overpassPois: OverpassPoiNode[] = [];
	private lastOverpassTriggerX = Infinity;
	private lastOverpassTriggerZ = Infinity;

	private poiSprites: PoiSpriteSlot[] = [];
	private poiUpdateTimer = 0;
	private lastPoiPlayerX = Infinity;
	private lastPoiPlayerZ = Infinity;
	private lastNearbyPoiCount = 0;

	private cyberFacadeTex: THREE.CanvasTexture | null = null;
	private daylightFacadeTex: THREE.CanvasTexture | null = null;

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
		this.group.add(this.poiGroup);

		if (typeof document !== 'undefined') {
			this.cyberFacadeTex = createFacadeTexture('cyber');
			this.daylightFacadeTex = createFacadeTexture('daylight');
		}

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
			map: this.cyberFacadeTex,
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
			color: '#0b5c8a',
			transparent: true,
			opacity: 0.48,
			depthWrite: false,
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
		this.datumElevM = 0;
		this.originGrounded = false;
		this.onOriginReady = onOriginReady ?? null;
		this.applyMaterialPalette();
		this.update(0, 0, 0.5);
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
		this.overpassBuildings = [];
		this.overpassPois = [];
		this.lastOverpassTriggerX = Infinity;
		this.lastOverpassTriggerZ = Infinity;
		this.lastPoiPlayerX = Infinity;
		this.lastPoiPlayerZ = Infinity;
		this.lastCenterChunkKey = '';
		for (const slot of this.poiSprites) {
			slot.sprite.visible = false;
		}
		this.config = null;
	}

	getSeaLevelWorldY(): number {
		return -this.datumElevM;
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
		this.lastPoiPlayerX = Infinity;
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
			this.buildingMat.map = this.daylightFacadeTex;
			this.buildingMat.roughness = 0.78;
			this.buildingMat.metalness = 0.08;
			this.edgeMat.opacity = 0.52;
			this.waterMat.color.set('#3a9cd6');
			this.waterMat.opacity = 0.52;
		} else {
			this.terrainMat.roughness = 0.88;
			this.terrainMat.metalness = 0.14;
			this.terrainWireMat.color.set('#00e5ff');
			this.terrainWireMat.opacity = 0.17;
			this.buildingMat.map = this.cyberFacadeTex;
			this.buildingMat.roughness = 0.22;
			this.buildingMat.metalness = 0.82;
			this.edgeMat.opacity = 0.92;
			this.waterMat.color.set('#0b5c8a');
			this.waterMat.opacity = 0.48;
		}
		this.terrainMat.needsUpdate = true;
		this.buildingMat.needsUpdate = true;
	}

	update(playerX: number, playerZ: number, dt = 0.016): void {
		if (!this.config) return;
		const cx = Math.floor(playerX / CHUNK_SIZE_M);
		const cz = Math.floor(playerZ / CHUNK_SIZE_M);
		const centerKey = `${cx},${cz}`;

		if (centerKey !== this.lastCenterChunkKey) {
			this.lastCenterChunkKey = centerKey;
			const rad = 1; // 3x3 = 768x768m streaming window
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

		// Periodically enrich active neighborhood via cached Overpass
		if (Math.hypot(playerX - this.lastOverpassTriggerX, playerZ - this.lastOverpassTriggerZ) > 95) {
			this.lastOverpassTriggerX = playerX;
			this.lastOverpassTriggerZ = playerZ;
			const ll = localMetersToLatLon(playerX, playerZ, this.config.lat, this.config.lon);
			const gen = this.generation;
			void osmDataClient.fetchOverpassNeighborhood(ll.lat, ll.lon, 230).then((data) => {
				if (!data || gen !== this.generation || !this.config) return;
				this.mergeOverpassData(data.buildings, data.pois);
				for (const k of this.desiredChunkKeys) {
					this.dirtyChunks.add(k);
				}
				this.lastPoiPlayerX = Infinity;
			});
		}

		for (const k of this.dirtyChunks) {
			this.dirtyChunks.delete(k);
			if (this.desiredChunkKeys.has(k)) {
				this.rebuildChunk(k);
				break;
			}
		}

		this.poiUpdateTimer += dt;
		if (
			this.poiUpdateTimer >= 0.25 &&
			(Math.hypot(playerX - this.lastPoiPlayerX, playerZ - this.lastPoiPlayerZ) > 2.5 || this.lastPoiPlayerX === Infinity)
		) {
			this.poiUpdateTimer = 0;
			this.lastPoiPlayerX = playerX;
			this.lastPoiPlayerZ = playerZ;
			this.refreshNearbyPoiSprites(playerX, playerZ);
		}
	}

	private mergeOverpassData(buildings: OverpassBuildingTag[], pois: OverpassPoiNode[]): void {
		const bKeys = new Set(this.overpassBuildings.map((b) => `${b.lat.toFixed(5)},${b.lon.toFixed(5)}`));
		for (const b of buildings) {
			const k = `${b.lat.toFixed(5)},${b.lon.toFixed(5)}`;
			if (!bKeys.has(k)) {
				bKeys.add(k);
				this.overpassBuildings.push(b);
			}
		}
		if (this.overpassBuildings.length > 900) {
			this.overpassBuildings.splice(0, this.overpassBuildings.length - 900);
		}

		const pIds = new Set(this.overpassPois.map((p) => p.id));
		for (const p of pois) {
			if (!pIds.has(p.id)) {
				pIds.add(p.id);
				this.overpassPois.push(p);
			}
		}
		if (this.overpassPois.length > 450) {
			this.overpassPois.splice(0, this.overpassPois.length - 450);
		}
	}

	private getChunksBoundingVectorTiles(cx: number, cz: number): Array<{ z: number; x: number; y: number }> {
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

	private getChunksBoundingDemTiles(cx: number, cz: number): Array<{ z: number; x: number; y: number }> {
		if (!this.config) return [];
		const minX = cx * CHUNK_SIZE_M - 32;
		const maxX = (cx + 1) * CHUNK_SIZE_M + 32;
		const minZ = cz * CHUNK_SIZE_M - 32;
		const maxZ = (cz + 1) * CHUNK_SIZE_M + 32;

		const nw = localMetersToLatLon(minX, minZ, this.config.lat, this.config.lon);
		const se = localMetersToLatLon(maxX, maxZ, this.config.lat, this.config.lon);
		const tNW = latLonToTile(nw.lat, nw.lon, OSM_DEM_ZOOM);
		const tSE = latLonToTile(se.lat, se.lon, OSM_DEM_ZOOM);

		const minTx = Math.min(tNW.x, tSE.x);
		const maxTx = Math.max(tNW.x, tSE.x);
		const minTy = Math.min(tNW.y, tSE.y);
		const maxTy = Math.max(tNW.y, tSE.y);

		const out: Array<{ z: number; x: number; y: number }> = [];
		for (let tx = minTx; tx <= maxTx; tx++) {
			for (let ty = minTy; ty <= maxTy; ty++) {
				out.push({ z: OSM_DEM_ZOOM, x: tx, y: ty });
			}
		}
		return out;
	}

	private ensureTilesForChunkKey(chunkKey: string): void {
		const [cxStr, czStr] = chunkKey.split(',');
		const cx = Number(cxStr);
		const cz = Number(czStr);
		const vecTiles = this.getChunksBoundingVectorTiles(cx, cz);
		const demTiles = this.getChunksBoundingDemTiles(cx, cz);

		let allReady = true;
		for (const t of vecTiles) {
			const tKey = `${t.z}/${t.x}/${t.y}`;
			if (!this.vectorTiles.has(tKey)) {
				allReady = false;
				this.requestVectorTile(t.z, t.x, t.y, tKey);
			}
		}
		for (const dt of demTiles) {
			const dKey = `${dt.z}/${dt.x}/${dt.y}`;
			if (!this.demTiles.has(dKey)) {
				allReady = false;
				this.requestDemTile(dt.z, dt.x, dt.y, dKey);
			}
		}
		if (allReady || !this.activeChunks.has(chunkKey)) {
			this.dirtyChunks.add(chunkKey);
		}
	}

	private requestVectorTile(z: number, x: number, y: number, tKey: string): void {
		if (this.loadingTileKeys.has(`v:${tKey}`) || !this.config) return;
		this.loadingTileKeys.add(`v:${tKey}`);
		const gen = this.generation;
		const originLat = this.config.lat;
		const originLon = this.config.lon;

		void osmDataClient.fetchVectorTile(z, x, y).then((vecEntry) => {
			this.loadingTileKeys.delete(`v:${tKey}`);
			if (gen !== this.generation || !this.config) return;
			this.vectorTiles.set(tKey, this.projectVectorTile(tKey, z, x, y, vecEntry, originLat, originLon));
			for (const k of this.desiredChunkKeys) {
				const [cxStr, czStr] = k.split(',');
				const needed = this.getChunksBoundingVectorTiles(Number(cxStr), Number(czStr));
				if (needed.some((nt) => `${nt.z}/${nt.x}/${nt.y}` === tKey)) {
					this.dirtyChunks.add(k);
				}
			}
			this.lastPoiPlayerX = Infinity;
		});
	}

	private requestDemTile(z: number, x: number, y: number, dKey: string): void {
		if (this.loadingTileKeys.has(`d:${dKey}`) || !this.config) return;
		this.loadingTileKeys.add(`d:${dKey}`);
		const gen = this.generation;
		const originLat = this.config.lat;
		const originLon = this.config.lon;

		void osmDataClient.fetchTerrariumTile(z, x, y).then((demEntry) => {
			this.loadingTileKeys.delete(`d:${dKey}`);
			if (gen !== this.generation || !this.config) return;
			this.demTiles.set(dKey, demEntry);

			if (!this.originGrounded) {
				const originTile = latLonToTile(originLat, originLon, OSM_DEM_ZOOM);
				const originKey = `${originTile.z}/${originTile.x}/${originTile.y}`;
				if (this.demTiles.has(originKey)) {
					this.originElevM = this.sampleAbsoluteElevationAtLatLon(originLat, originLon);
					this.datumElevM = computeSeaDatumElevation(this.originElevM);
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
				const needed = this.getChunksBoundingDemTiles(Number(cxStr), Number(czStr));
				if (needed.some((nt) => `${nt.z}/${nt.x}/${nt.y}` === dKey)) {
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
		const streetLabels: OsmStreetLabelRecord[] = [];
		const pois: OsmPoiRecord[] = [];
		const places: Array<{ name: string; x: number; z: number }> = [];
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
					const areaM2 = Math.abs(signedPolygonArea2D(outer));
					if (outer.length < 3 || areaM2 < 2.2) continue;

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
					const centerLl = localMetersToLatLon(cx, cz, originLat, originLon);
					buildings.push({
						id: feat.id,
						cx,
						cz,
						lat: centerLl.lat,
						lon: centerLl.lon,
						outer,
						holes,
						areaM2,
						props: feat.properties,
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
										: 2.3;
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
						const roadName = String(feat.properties['name:tr'] ?? feat.properties.name ?? '').trim();
						if (roadName) {
							const mid = pts[Math.floor(pts.length / 2)];
							streetLabels.push({ name: roadName, points: pts, cx: mid[0], cz: mid[1] });
						}
					}
				}
			}
		}

		const tnLayer = vecEntry.tile.layers.transportation_name;
		if (tnLayer) {
			const ext = tnLayer.extent || 4096;
			for (const feat of tnLayer.features) {
				const roadName = String(feat.properties['name:tr'] ?? feat.properties.name ?? '').trim();
				if (!roadName) continue;
				for (const ring of feat.rings) {
					if (ring.length === 0) continue;
					const pts = ring.map(([px, py]) => {
						const ll = tilePixelToLatLon(z, x, y, px, py, ext);
						const m = latLonToLocalMeters(ll.lat, ll.lon, originLat, originLon);
						return [m.x, m.z] as [number, number];
					});
					const mid = pts[Math.floor(pts.length / 2)];
					streetLabels.push({ name: roadName, points: pts, cx: mid[0], cz: mid[1] });
				}
			}
		}

		const poiLayer = vecEntry.tile.layers.poi;
		if (poiLayer) {
			const ext = poiLayer.extent || 4096;
			for (const feat of poiLayer.features) {
				const name = String(feat.properties['name:tr'] ?? feat.properties.name ?? '').trim();
				if (!name || feat.rings.length === 0 || feat.rings[0].length === 0) continue;
				const [px, py] = feat.rings[0][0];
				const ll = tilePixelToLatLon(z, x, y, px, py, ext);
				const m = latLonToLocalMeters(ll.lat, ll.lon, originLat, originLon);
				const spec = classifyOsmPoi(feat.properties);
				pois.push({
					id: `mvt-${key}-${feat.id}-${pois.length}`,
					name,
					x: m.x,
					z: m.z,
					lat: ll.lat,
					lon: ll.lon,
					category: spec.category,
					icon: spec.icon,
					cyberHex: spec.cyberHex,
					dayHex: spec.dayHex,
					categoryLabelTr: spec.labelTr,
					categoryLabelEn: spec.labelEn
				});
			}
		}

		const placeLayer = vecEntry.tile.layers.place;
		if (placeLayer) {
			const ext = placeLayer.extent || 4096;
			for (const feat of placeLayer.features) {
				const name = String(feat.properties['name:tr'] ?? feat.properties.name ?? '').trim();
				if (!name || feat.rings.length === 0 || feat.rings[0].length === 0) continue;
				const [px, py] = feat.rings[0][0];
				const ll = tilePixelToLatLon(z, x, y, px, py, ext);
				const m = latLonToLocalMeters(ll.lat, ll.lon, originLat, originLon);
				places.push({ name, x: m.x, z: m.z });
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
			streetLabels,
			pois,
			places,
			waters,
			parks
		};
	}

	private sampleAbsoluteElevationAtLatLon(lat: number, lon: number): number {
		const { tx, ty } = latLonToTileFloat(lat, lon, OSM_DEM_ZOOM);
		const n = 2 ** OSM_DEM_ZOOM;
		const ix = Math.max(0, Math.min(n - 1, Math.floor(tx)));
		const iy = Math.max(0, Math.min(n - 1, Math.floor(ty)));
		const entry = this.demTiles.get(`${OSM_DEM_ZOOM}/${ix}/${iy}`);
		if (!entry) return this.originElevM;
		return sampleHeightGridBilinear(entry.grid, entry.size, tx - ix, ty - iy);
	}

	private sampleRawWorldHeight(wx: number, wz: number): number {
		if (!this.config) return 0;
		const ll = localMetersToLatLon(wx, wz, this.config.lat, this.config.lon);
		const absElev = this.sampleAbsoluteElevationAtLatLon(ll.lat, ll.lon);
		return absElev - this.datumElevM;
	}

	sampleWorldHeight(wx: number, wz: number): number {
		if (!this.config) return 0;
		const c = this.sampleRawWorldHeight(wx, wz);
		const n = this.sampleRawWorldHeight(wx, wz - 4);
		const s = this.sampleRawWorldHeight(wx, wz + 4);
		const e = this.sampleRawWorldHeight(wx + 4, wz);
		const w = this.sampleRawWorldHeight(wx - 4, wz);
		return c * 0.5 + (n + s + e + w) * 0.125;
	}

	private findMatchingOverpassBuilding(wx: number, wz: number): OverpassBuildingTag | null {
		if (!this.config || this.overpassBuildings.length === 0) return null;
		let best: OverpassBuildingTag | null = null;
		let bestD2 = 16 * 16;
		for (const ob of this.overpassBuildings) {
			const m = latLonToLocalMeters(ob.lat, ob.lon, this.config.lat, this.config.lon);
			const d2 = (m.x - wx) ** 2 + (m.z - wz) ** 2;
			if (d2 < bestD2) {
				bestD2 = d2;
				best = ob;
			}
		}
		return best;
	}

	private findMatchingPoiNear(wx: number, wz: number, pois: OsmPoiRecord[]): OsmPoiRecord | null {
		let best: OsmPoiRecord | null = null;
		let bestD2 = 14 * 14;
		for (const p of pois) {
			const d2 = (p.x - wx) ** 2 + (p.z - wz) ** 2;
			if (d2 < bestD2) {
				bestD2 = d2;
				best = p;
			}
		}
		return best;
	}

	private collectMergedPois(): OsmPoiRecord[] {
		const out: OsmPoiRecord[] = [];
		const seen = new Set<string>();
		const pushUnique = (p: OsmPoiRecord) => {
			const dedupeKey = `${p.name.toLowerCase()}@${Math.round(p.x / 24)},${Math.round(p.z / 24)}`;
			if (seen.has(dedupeKey)) return;
			seen.add(dedupeKey);
			out.push(p);
		};

		if (this.config) {
			for (const op of this.overpassPois) {
				const m = latLonToLocalMeters(op.lat, op.lon, this.config.lat, this.config.lon);
				const spec = classifyOsmPoi(op.tags);
				pushUnique({
					id: `ovp-${op.id}`,
					name: op.name,
					x: m.x,
					z: m.z,
					lat: op.lat,
					lon: op.lon,
					category: spec.category,
					icon: spec.icon,
					cyberHex: spec.cyberHex,
					dayHex: spec.dayHex,
					categoryLabelTr: spec.labelTr,
					categoryLabelEn: spec.labelEn
				});
			}
		}

		for (const vt of this.vectorTiles.values()) {
			for (const p of vt.pois) {
				pushUnique(p);
			}
		}
		return out;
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

		const boundTiles = this.getChunksBoundingVectorTiles(cx, cz);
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

		// 1. High-Res 4m Square-Grid Heightfield Terrain (including underwater bathymetry)
		const terrainBuilt = this.buildTerrainMesh(minX, minZ, parksChunk, watersChunk);
		disposables.push(terrainBuilt.geo, terrainBuilt.wireGeo);
		swaps.push(terrainBuilt.swap);
		chunkGroup.add(terrainBuilt.mesh, terrainBuilt.wireMesh);

		// 2. Real Polygon Building Extrusions + 3.1m Floor UVs + Category Storefront Awnings
		if (buildingsChunk.length > 0) {
			const mergedPois = this.collectMergedPois();
			const urbanDensityHint = Math.min(1, buildingsChunk.length / 75);
			const bBuilt = this.buildBuildingsMesh(buildingsChunk, mergedPois, urbanDensityHint);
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

		// 4. Translucent 0.0m Sea-Level Water Polygons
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

	private buildTerrainMesh(
		minX: number,
		minZ: number,
		parks: OsmParkRecord[],
		waters: OsmWaterRecord[]
	) {
		const divs = this.isTouch ? 48 : 64;
		const step = CHUNK_SIZE_M / divs;
		const vertsPerRow = divs + 1;
		const vertCount = vertsPerRow * vertsPerRow;
		const positions = new Float32Array(vertCount * 3);
		const cyberColors = new Float32Array(vertCount * 3);
		const daylightColors = new Float32Array(vertCount * 3);
		const indices: number[] = [];
		const seaY = this.getSeaLevelWorldY();

		const waterBounds = waters.map((w) => ({ w, b: computePolygonBounds2D(w.outer) }));

		for (let iz = 0; iz <= divs; iz++) {
			const wz = minZ + iz * step;
			for (let ix = 0; ix <= divs; ix++) {
				const wx = minX + ix * step;
				let wy = this.sampleWorldHeight(wx, wz);

				let inWater = false;
				for (const wb of waterBounds) {
					if (wx >= wb.b.minX && wx <= wb.b.maxX && wz >= wb.b.minZ && wz <= wb.b.maxZ) {
						if (pointInPolygon2D(wx, wz, wb.w.outer)) {
							inWater = true;
							break;
						}
					}
				}

				if (inWater && wy > seaY - 0.8) {
					wy = seaY - 1.2;
				}

				const vIdx = iz * vertsPerRow + ix;
				const p3 = vIdx * 3;
				positions[p3] = wx;
				positions[p3 + 1] = wy;
				positions[p3 + 2] = wz;

				let inPark = false;
				if (!inWater) {
					for (const pk of parks) {
						if (wx >= pk.minX && wx <= pk.maxX && wz >= pk.minZ && wz <= pk.maxZ && pointInPolygon2D(wx, wz, pk.outer)) {
							inPark = true;
							break;
						}
					}
				}

				if (wy < seaY - 0.1 || inWater) {
					const depthFrac = Math.min(1, Math.max(0, (seaY - wy) / 22));
					cyberColors[p3] = 0.02 + (1 - depthFrac) * 0.04;
					cyberColors[p3 + 1] = 0.14 + (1 - depthFrac) * 0.18;
					cyberColors[p3 + 2] = 0.24 + (1 - depthFrac) * 0.2;

					daylightColors[p3] = 0.24 + (1 - depthFrac) * 0.28;
					daylightColors[p3 + 1] = 0.44 + (1 - depthFrac) * 0.22;
					daylightColors[p3 + 2] = 0.54 + (1 - depthFrac) * 0.16;
				} else if (inPark) {
					const elevShade = Math.max(0, Math.min(1, wy / 55));
					cyberColors[p3] = 0.03;
					cyberColors[p3 + 1] = 0.2 + elevShade * 0.08;
					cyberColors[p3 + 2] = 0.12;

					daylightColors[p3] = 0.54;
					daylightColors[p3 + 1] = 0.78 + elevShade * 0.06;
					daylightColors[p3 + 2] = 0.49;
				} else {
					const elevShade = Math.max(0, Math.min(1, wy / 60));
					cyberColors[p3] = 0.03 + elevShade * 0.035;
					cyberColors[p3 + 1] = 0.055 + elevShade * 0.06;
					cyberColors[p3 + 2] = 0.11 + elevShade * 0.06;

					daylightColors[p3] = 0.83 + elevShade * 0.08;
					daylightColors[p3 + 1] = 0.81 + elevShade * 0.07;
					daylightColors[p3 + 2] = 0.76 + elevShade * 0.06;
				}
			}
		}

		const wireVerts: number[] = [];
		for (let iz = 0; iz < divs; iz++) {
			for (let ix = 0; ix < divs; ix++) {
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

	private buildBuildingsMesh(
		buildings: CachedProjectedTile['buildings'],
		mergedPois: OsmPoiRecord[],
		urbanDensityHint: number
	) {
		const posChunks: Float32Array[] = [];
		const normChunks: Float32Array[] = [];
		const uvChunks: Float32Array[] = [];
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

			const buildingKey = `${b.lat.toFixed(5)},${b.lon.toFixed(5)}`;
			const ovpMatch = this.findMatchingOverpassBuilding(b.cx, b.cz);
			const nearPoi = this.findMatchingPoiNear(b.cx, b.cz, mergedPois);
			const userOverride = osmDataClient.getBuildingFloorOverride(buildingKey);

			const est = estimateBuildingHeight(b.props, b.id + Math.round(b.cx + b.cz), {
				footprintAreaM2: b.areaM2,
				overpassedLevels: ovpMatch?.levels,
				overpassedHeight: ovpMatch?.height,
				userOverrideLevels: userOverride,
				urbanDensityHint
			});

			const baseY = minGroundY - 1.5;
			const topY = maxGroundY + est.height;
			const depth = Math.max(2.5, topY - baseY);

			const combinedTags: Record<string, string | number | boolean> = {
				...b.props,
				...(ovpMatch?.amenity ? { amenity: ovpMatch.amenity } : {}),
				...(ovpMatch?.shop ? { shop: ovpMatch.shop } : {}),
				...(ovpMatch?.buildingType ? { building: ovpMatch.buildingType } : {})
			};
			const hasTagType = Boolean(ovpMatch?.amenity || ovpMatch?.shop || ovpMatch?.buildingType || b.cls);
			const poiSpec = hasTagType
				? classifyOsmPoi(combinedTags)
				: nearPoi
					? classifyOsmPoi({ amenity: nearPoi.category })
					: null;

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
			const uvCopy = new Float32Array(count * 2);
			const cyCol = new Float32Array(count * 3);
			const dyCol = new Float32Array(count * 3);

			const hNorm = Math.min(1, est.height / 36);
			const cyAccent = poiSpec
				? new THREE.Color(poiSpec.cyberHex)
				: est.height >= 26
					? new THREE.Color('#b44cff')
					: est.height >= 16
						? new THREE.Color('#00f0ff')
						: new THREE.Color('#00ff9d');
			const cyBody = new THREE.Color(0x061120).lerp(cyAccent, poiSpec ? 0.22 : 0.1 + hNorm * 0.12);

			const dayTone = (b.id % 5) * 0.022;
			const dyBody = new THREE.Color();
			if (poiSpec) {
				dyBody.set(poiSpec.dayHex).lerp(new THREE.Color('#ece6dc'), 0.62);
			} else if (est.height >= 22) {
				dyBody.setRGB(0.77, 0.82, 0.87);
			} else {
				dyBody.setRGB(0.86 - dayTone, 0.82 - dayTone * 0.8, 0.76 - dayTone * 0.5);
			}
			const dyEdgeCol = poiSpec ? new THREE.Color(poiSpec.dayHex) : new THREE.Color(0x6b7078);

			for (let i = 0; i < count; i++) {
				const i3 = i * 3;
				const i2 = i * 2;
				const px = posCopy[i3];
				const py = posCopy[i3 + 1];
				const pz = posCopy[i3 + 2];
				const nx = normCopy[i3];
				const ny = normCopy[i3 + 1];
				const nz = normCopy[i3 + 2];
				const isRoof = ny > 0.7;

				if (Math.abs(ny) > 0.7) {
					uvCopy[i2] = 0.05;
					uvCopy[i2 + 1] = 0.96;
				} else {
					uvCopy[i2] = (Math.abs(nz) >= Math.abs(nx) ? px : pz) / 5.5;
					uvCopy[i2 + 1] = (py - maxGroundY) / FLOOR_HEIGHT_M;
				}

				cyCol[i3] = isRoof ? cyBody.r * 1.35 : cyBody.r;
				cyCol[i3 + 1] = isRoof ? cyBody.g * 1.35 : cyBody.g;
				cyCol[i3 + 2] = isRoof ? cyBody.b * 1.35 : cyBody.b;

				dyCol[i3] = isRoof ? Math.min(1, dyBody.r * 1.04) : dyBody.r * 0.96;
				dyCol[i3 + 1] = isRoof ? Math.min(1, dyBody.g * 1.04) : dyBody.g * 0.96;
				dyCol[i3 + 2] = isRoof ? Math.min(1, dyBody.b * 1.04) : dyBody.b * 0.96;
			}

			posChunks.push(posCopy);
			normChunks.push(normCopy);
			uvChunks.push(uvCopy);
			cyberChunks.push(cyCol);
			dayChunks.push(dyCol);
			totalVerts += count;
			nonIdx.dispose();

			const showAwning = Boolean(poiSpec?.hasAwningGlow);
			for (let k = 0; k < b.outer.length; k++) {
				const a = b.outer[k];
				const nxt = b.outer[(k + 1) % b.outer.length];
				edgePosList.push(a[0], topY + 0.04, a[1], nxt[0], topY + 0.04, nxt[1]);
				edgePosList.push(a[0], Math.max(baseY, minGroundY - 0.1), a[1], a[0], topY + 0.04, a[1]);
				for (let p = 0; p < 4; p++) {
					edgeCyberList.push(cyAccent.r, cyAccent.g, cyAccent.b);
					edgeDayList.push(dyEdgeCol.r, dyEdgeCol.g, dyEdgeCol.b);
				}

				if (showAwning) {
					const awningY = maxGroundY + 3.2;
					edgePosList.push(a[0], awningY, a[1], nxt[0], awningY, nxt[1]);
					for (let p = 0; p < 2; p++) {
						edgeCyberList.push(cyAccent.r, cyAccent.g, cyAccent.b);
						edgeDayList.push(dyEdgeCol.r, dyEdgeCol.g, dyEdgeCol.b);
					}
				}
			}

			const bounds = computePolygonBounds2D(b.outer);
			const bName =
				ovpMatch?.name ||
				String(b.props.name ?? '').trim() ||
				nearPoi?.name ||
				(poiSpec ? poiSpec.labelTr : `Bina #${b.id % 1000}`);

			colliders.push({
				buildingKey,
				lat: b.lat,
				lon: b.lon,
				name: bName,
				category: poiSpec ? poiSpec.category : 'landmark',
				street: ovpMatch?.street,
				houseNumber: ovpMatch?.houseNumber,
				floors: est.floors,
				heightM: est.height,
				source: est.source,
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
		const uvs = new Float32Array(totalVerts * 2);
		const cyberColors = new Float32Array(totalVerts * 3);
		const daylightColors = new Float32Array(totalVerts * 3);

		let offset3 = 0;
		let offset2 = 0;
		for (let i = 0; i < posChunks.length; i++) {
			positions.set(posChunks[i], offset3);
			normals.set(normChunks[i], offset3);
			cyberColors.set(cyberChunks[i], offset3);
			daylightColors.set(dayChunks[i], offset3);
			offset3 += posChunks[i].length;

			uvs.set(uvChunks[i], offset2);
			offset2 += uvChunks[i].length;
		}

		const bldGeo = new THREE.BufferGeometry();
		bldGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
		bldGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
		bldGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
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
		const seaY = this.getSeaLevelWorldY();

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
			sg.translate(0, seaY, 0);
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

	private ensurePoiSpriteSlot(index: number): PoiSpriteSlot | null {
		if (typeof document === 'undefined') return null;
		while (this.poiSprites.length <= index) {
			const canvas = document.createElement('canvas');
			canvas.width = 256;
			canvas.height = 64;
			const ctx = canvas.getContext('2d')!;
			const tex = new THREE.CanvasTexture(canvas);
			tex.generateMipmaps = false;
			tex.minFilter = THREE.LinearFilter;
			tex.colorSpace = THREE.SRGBColorSpace;
			const mat = new THREE.SpriteMaterial({
				map: tex,
				transparent: true,
				depthWrite: false
			});
			const sprite = new THREE.Sprite(mat);
			sprite.visible = false;
			this.poiGroup.add(sprite);
			this.poiSprites.push({ sprite, canvas, ctx, tex, lastSig: '' });
		}
		return this.poiSprites[index];
	}

	private refreshNearbyPoiSprites(px: number, pz: number): void {
		const merged = this.collectMergedPois();
		const candidates: Array<{ poi: OsmPoiRecord; distSq: number }> = [];
		const maxR2 = MAX_POI_RADIUS_M * MAX_POI_RADIUS_M;

		for (const p of merged) {
			const d2 = (p.x - px) ** 2 + (p.z - pz) ** 2;
			if (d2 <= maxR2) {
				candidates.push({ poi: p, distSq: d2 });
			}
		}

		candidates.sort((a, b) => a.distSq - b.distSq);
		const chosen = candidates.slice(0, MAX_POI_SPRITES);
		this.lastNearbyPoiCount = chosen.length;

		for (let i = 0; i < MAX_POI_SPRITES; i++) {
			const item = chosen[i];
			if (!item) {
				if (this.poiSprites[i]) this.poiSprites[i].sprite.visible = false;
				continue;
			}
			const slot = this.ensurePoiSpriteSlot(i);
			if (!slot) continue;
			const { poi } = item;
			const accent = this.style === 'daylight' ? poi.dayHex : poi.cyberHex;
			const sig = `${poi.id}:${this.style}`;
			if (slot.lastSig !== sig) {
				slot.lastSig = sig;
				const { ctx, canvas, tex } = slot;
				ctx.clearRect(0, 0, canvas.width, canvas.height);
				ctx.fillStyle = this.style === 'daylight' ? 'rgba(248, 250, 252, 0.92)' : 'rgba(2, 12, 24, 0.88)';
				ctx.fillRect(4, 8, 248, 48);
				ctx.strokeStyle = accent;
				ctx.lineWidth = 3;
				ctx.strokeRect(4, 8, 248, 48);
				ctx.fillStyle = this.style === 'daylight' ? '#0f172a' : '#e6f9ff';
				ctx.font = 'bold 21px ui-monospace, Menlo, monospace';
				ctx.textAlign = 'center';
				ctx.textBaseline = 'middle';
				const labelText = `${poi.icon} ${poi.name.slice(0, 16)}`;
				ctx.fillText(labelText, 128, 33);
				tex.needsUpdate = true;
			}
			const gy = this.sampleWorldHeight(poi.x, poi.z);
			slot.sprite.position.set(poi.x, gy + 5.8, poi.z);
			slot.sprite.scale.set(6.4, 1.6, 1);
			slot.sprite.visible = true;
		}
	}

	private findCurrentStreetAndDistrict(px: number, pz: number): { street: string; district: string } {
		let bestStreet = '';
		let bestStreetD2 = 48 * 48;
		let bestDistrict = '';
		let bestPlaceD2 = 600 * 600;

		for (const vt of this.vectorTiles.values()) {
			for (const sl of vt.streetLabels) {
				if ((sl.cx - px) ** 2 + (sl.cz - pz) ** 2 > 180 * 180) continue;
				for (let i = 0; i < sl.points.length - 1; i++) {
					const d2 = pointToSegmentDistSq(
						px,
						pz,
						sl.points[i][0],
						sl.points[i][1],
						sl.points[i + 1][0],
						sl.points[i + 1][1]
					);
					if (d2 < bestStreetD2) {
						bestStreetD2 = d2;
						bestStreet = sl.name;
					}
				}
			}
			for (const pl of vt.places) {
				const d2 = (pl.x - px) ** 2 + (pl.z - pz) ** 2;
				if (d2 < bestPlaceD2) {
					bestPlaceD2 = d2;
					bestDistrict = pl.name;
				}
			}
		}

		return { street: bestStreet, district: bestDistrict };
	}

	inspectAimedBuildingOrPoi(origin: THREE.Vector3, dir: THREE.Vector3, maxDist = 48): OsmInspectTarget | null {
		if (!this.config) return null;
		const normDir = dir.clone().normalize();
		const mergedPois = this.collectMergedPois();

		// 1. Check nearby POI near the ray first
		let bestPoi: OsmPoiRecord | null = null;
		let bestPoiDist = 4.2;
		for (const p of mergedPois) {
			const gy = this.sampleWorldHeight(p.x, p.z) + 2.5;
			const toP = new THREE.Vector3(p.x - origin.x, gy - origin.y, p.z - origin.z);
			const proj = toP.dot(normDir);
			if (proj < 1 || proj > maxDist) continue;
			const perp = toP.sub(normDir.clone().multiplyScalar(proj)).length();
			if (perp < bestPoiDist) {
				bestPoiDist = perp;
				bestPoi = p;
			}
		}

		// 2. Ray-march building polygons
		for (let d = 1.5; d <= maxDist; d += 1.2) {
			const rx = origin.x + normDir.x * d;
			const ry = origin.y + normDir.y * d;
			const rz = origin.z + normDir.z * d;
			const b = this.findBuildingAt(rx, ry, rz);
			if (b) {
				const spec = classifyOsmPoi({ amenity: b.category });
				return {
					buildingKey: b.buildingKey,
					name: bestPoi && bestPoiDist < 3.5 ? bestPoi.name : b.name,
					category: b.category,
					categoryLabelTr: spec.labelTr,
					categoryLabelEn: spec.labelEn,
					icon: spec.icon,
					street: b.street,
					houseNumber: b.houseNumber,
					floors: b.floors,
					heightM: b.heightM,
					source: b.source,
					canCalibrateFloors: true,
					lat: b.lat,
					lon: b.lon
				};
			}
		}

		if (bestPoi) {
			return {
				name: bestPoi.name,
				category: bestPoi.category,
				categoryLabelTr: bestPoi.categoryLabelTr,
				categoryLabelEn: bestPoi.categoryLabelEn,
				icon: bestPoi.icon,
				canCalibrateFloors: false,
				lat: bestPoi.lat,
				lon: bestPoi.lon
			};
		}
		return null;
	}

	findNearestBuildingDoorway(
		wx: number,
		wz: number,
		maxDist = 55
	): { x: number; z: number; yaw: number } | null {
		const nearby: OsmBuildingCollider[] = [];
		for (const ch of this.activeChunks.values()) {
			for (const b of ch.colliders) {
				if (Math.hypot((b.minX + b.maxX) * 0.5 - wx, (b.minZ + b.maxZ) * 0.5 - wz) <= maxDist + 65) {
					nearby.push(b);
				}
			}
		}
		return snapDoorwayToBuildingEdge(wx, wz, nearby, maxDist);
	}

	private findBuildingAt(wx: number, wy: number, wz: number): OsmBuildingCollider | null {
		const cx = Math.floor(wx / CHUNK_SIZE_M);
		const cz = Math.floor(wz / CHUNK_SIZE_M);
		const ch = this.activeChunks.get(`${cx},${cz}`);
		if (!ch) return null;
		const bucket = ch.spatialCells.get(spatialKey(wx, wz));
		if (!bucket) return null;
		for (const b of bucket) {
			if (wy < b.baseY || wy > b.topY) continue;
			if (wx < b.minX || wx > b.maxX || wz < b.minZ || wz > b.maxZ) continue;
			if (pointInPolygon2D(wx, wz, b.outer, b.holes)) {
				return b;
			}
		}
		return null;
	}

	setBuildingFloorsOverride(buildingKey: string, floors: number): OsmInspectTarget | null {
		const clamped = Math.max(1, Math.min(80, Math.round(floors)));
		osmDataClient.setBuildingFloorOverride(buildingKey, clamped);
		for (const ch of this.activeChunks.values()) {
			if (ch.colliders.some((c) => c.buildingKey === buildingKey)) {
				this.rebuildChunk(ch.key);
				for (const c of this.activeChunks.get(ch.key)?.colliders ?? []) {
					if (c.buildingKey === buildingKey) {
						const spec = classifyOsmPoi({ amenity: c.category });
						return {
							buildingKey: c.buildingKey,
							name: c.name,
							category: c.category,
							categoryLabelTr: spec.labelTr,
							categoryLabelEn: spec.labelEn,
							icon: spec.icon,
							street: c.street,
							houseNumber: c.houseNumber,
							floors: c.floors,
							heightM: c.heightM,
							source: c.source,
							canCalibrateFloors: true,
							lat: c.lat,
							lon: c.lon
						};
					}
				}
			}
		}
		return null;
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

	findNearestPoiInfo(
		wx: number,
		wz: number,
		maxDist = 260
	): { x: number; z: number; name: string; icon: string } | null {
		const merged = this.collectMergedPois();
		let best: { x: number; z: number; name: string; icon: string } | null = null;
		let bestDistSq = maxDist * maxDist;
		for (const p of merged) {
			if (!p.name) continue;
			const dx = p.x - wx;
			const dz = p.z - wz;
			const d2 = dx * dx + dz * dz;
			if (d2 > 36 && d2 < bestDistSq) {
				bestDistSq = d2;
				best = {
					x: p.x,
					z: p.z,
					name: p.name,
					icon: getOsmPoiSpec(p.category).icon
				};
			}
		}
		return best;
	}

	countPoisNear(wx: number, wz: number, radiusM = 120): number {
		const merged = this.collectMergedPois();
		const r2 = radiusM * radiusM;
		let count = 0;
		for (const p of merged) {
			const dx = p.x - wx;
			const dz = p.z - wz;
			if (dx * dx + dz * dz <= r2) count += 1;
		}
		return count;
	}

	getHudSnapshot(playerX: number, playerZ: number, playerY = 1.75, playerYaw = 0): OsmHudState | null {
		if (!this.config) return null;
		const ll = localMetersToLatLon(playerX, playerZ, this.config.lat, this.config.lon);
		const absElev = this.sampleAbsoluteElevationAtLatLon(ll.lat, ll.lon);
		const seaWorldY = this.getSeaLevelWorldY();
		const underwater = playerY < seaWorldY;
		const waterDepthM = underwater ? Number((seaWorldY - playerY).toFixed(1)) : 0;
		const { street, district } = this.findCurrentStreetAndDistrict(playerX, playerZ);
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
			waterDepthM,
			underwater,
			currentStreet: street,
			currentDistrict: district || this.config.label,
			style: this.style,
			loadedTiles: this.vectorTiles.size,
			loading: this.loadingTileKeys.size > 0,
			offlineFallback,
			playerYaw,
			nearbyPoiCount: this.lastNearbyPoiCount
		};
	}

	private disposeChunk(ch: BuiltOsmChunk): void {
		this.group.remove(ch.group);
		for (const d of ch.disposables) d.dispose();
	}

	dispose(): void {
		this.clear();
		for (const slot of this.poiSprites) {
			slot.tex.dispose();
			(slot.sprite.material as THREE.SpriteMaterial).dispose();
			this.poiGroup.remove(slot.sprite);
		}
		this.poiSprites = [];
		this.cyberFacadeTex?.dispose();
		this.daylightFacadeTex?.dispose();
		this.scene.remove(this.group);
		this.terrainMat.dispose();
		this.terrainWireMat.dispose();
		this.buildingMat.dispose();
		this.edgeMat.dispose();
		this.roadMat.dispose();
		this.waterMat.dispose();
	}
}
