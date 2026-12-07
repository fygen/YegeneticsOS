import * as THREE from 'three';
import type { EcosystemBiome } from '$lib/types';
import { ChunkedMapRenderer, type JumpPadSpot } from './ChunkedMapRenderer';
import {
	chunkKey,
	generateProceduralChunkObjects,
	PROCEDURAL_CHUNK_RADIUS,
	worldToChunkCoords
} from './ProceduralChunkMath';
import type { BoxObstacle } from './SlopeMath';
import type { MapObjectDef } from './WorldMapSchema';

interface LoadedProceduralChunk {
	key: string;
	cx: number;
	cz: number;
	renderer: ChunkedMapRenderer;
	objects: MapObjectDef[];
}

/**
 * Infinite procedural 32x32m chunk streamer (5x5 active window) with delta removal support
 * and clean disposal of off-range chunks.
 */
export class ProceduralChunkManager {
	readonly group = new THREE.Group();
	private chunks = new Map<string, LoadedProceduralChunk>();
	private lastCenterKey = '';
	private seed = 2027;
	private biome: EcosystemBiome = 'cyber-city';
	private enabled = false;
	private removedIds = new Set<string>();
	private poweredChunks = new Set<string>();
	private radius = PROCEDURAL_CHUNK_RADIUS;
	private cachedObstacles: BoxObstacle[] = [];
	private cachedObjects: MapObjectDef[] = [];
	private cachedJumpPads: JumpPadSpot[] = [];

	setRadius(r: number): void {
		const clamped = Math.max(1, Math.min(4, Math.floor(r)));
		if (clamped !== this.radius) {
			this.radius = clamped;
			this.lastCenterKey = '';
		}
	}

	configure(opts: {
		enabled: boolean;
		seed?: number;
		biome?: EcosystemBiome;
		removedIds?: readonly string[];
	}): boolean {
		const nextSeed = opts.seed ?? 2027;
		const nextBiome = opts.biome ?? 'cyber-city';
		const nextRemoved = new Set(opts.removedIds ?? []);
		const dirty =
			this.enabled !== opts.enabled ||
			this.seed !== nextSeed ||
			this.biome !== nextBiome ||
			nextRemoved.size !== this.removedIds.size;

		this.enabled = opts.enabled;
		this.seed = nextSeed;
		this.biome = nextBiome;
		this.removedIds = nextRemoved;

		if (!this.enabled) {
			if (this.chunks.size > 0) {
				this.clear();
				return true;
			}
			return false;
		}
		if (dirty) {
			this.clear();
			this.lastCenterKey = '';
		}
		return dirty;
	}

	/**
	 * Ensures 5x5 chunks around world (x, z) are loaded and unloads far chunks.
	 * Returns true if the active chunk set changed.
	 */
	updateCenter(x: number, z: number, force = false): boolean {
		if (!this.enabled) return false;
		const { cx, cz } = worldToChunkCoords(x, z);
		const centerKey = chunkKey(cx, cz);
		if (!force && centerKey === this.lastCenterKey && this.chunks.size > 0) {
			return false;
		}
		this.lastCenterKey = centerKey;

		const keep = new Set<string>();
		let changed = false;

		for (let dx = -this.radius; dx <= this.radius; dx++) {
			for (let dz = -this.radius; dz <= this.radius; dz++) {
				const tx = cx + dx;
				const tz = cz + dz;
				const k = chunkKey(tx, tz);
				keep.add(k);
				if (!this.chunks.has(k)) {
					const objects = generateProceduralChunkObjects(
						this.seed,
						tx,
						tz,
						this.biome,
						this.removedIds,
						this.poweredChunks
					);
					const renderer = new ChunkedMapRenderer();
					if (objects.length > 0) {
						renderer.build({
							ygMapVersion: 1,
							id: `chunk-${k}`,
							name: k,
							mode: 'sandbox',
							bounds: { minX: -10000, maxX: 10000, minZ: -10000, maxZ: 10000, maxY: 160 },
							objects
						});
						this.group.add(renderer.group);
					}
					this.chunks.set(k, { key: k, cx: tx, cz: tz, renderer, objects });
					changed = true;
				}
			}
		}

		for (const [k, chunk] of this.chunks.entries()) {
			if (!keep.has(k)) {
				this.group.remove(chunk.renderer.group);
				chunk.renderer.dispose();
				this.chunks.delete(k);
				changed = true;
			}
		}

		if (changed) {
			this.rebuildCaches();
		}
		return changed;
	}

	setChunkPowered(cx: number, cz: number, powered = true): boolean {
		const k = chunkKey(cx, cz);
		if (powered) {
			if (this.poweredChunks.has(k)) return false;
			this.poweredChunks.add(k);
		} else {
			if (!this.poweredChunks.has(k)) return false;
			this.poweredChunks.delete(k);
		}
		const existing = this.chunks.get(k);
		if (existing) {
			this.group.remove(existing.renderer.group);
			existing.renderer.dispose();
			this.chunks.delete(k);
			this.lastCenterKey = '';
		}
		return true;
	}

	isChunkPowered(cx: number, cz: number): boolean {
		return this.poweredChunks.has(chunkKey(cx, cz));
	}

	getPoweredChunks(): ReadonlySet<string> {
		return this.poweredChunks;
	}

	hydratePoweredChunks(keys: readonly string[]): void {
		let added = false;
		for (const k of keys) {
			if (!this.poweredChunks.has(k)) {
				this.poweredChunks.add(k);
				added = true;
			}
		}
		if (added && this.chunks.size > 0) {
			this.clear();
			this.lastCenterKey = '';
		}
	}

	getLoadedChunkCoords(): Array<{ cx: number; cz: number }> {
		const out: Array<{ cx: number; cz: number }> = [];
		for (const c of this.chunks.values()) {
			out.push({ cx: c.cx, cz: c.cz });
		}
		return out;
	}

	removeProceduralObject(id: string): boolean {
		if (this.removedIds.has(id)) return false;
		this.removedIds.add(id);
		const parts = id.split('_');
		if (parts.length >= 3) {
			const k = chunkKey(Number(parts[1]), Number(parts[2]));
			const chunk = this.chunks.get(k);
			if (chunk) {
				this.group.remove(chunk.renderer.group);
				chunk.renderer.dispose();
				this.chunks.delete(k);
				this.lastCenterKey = '';
			}
		}
		this.rebuildCaches();
		return true;
	}

	private rebuildCaches(): void {
		const obs: BoxObstacle[] = [];
		const objs: MapObjectDef[] = [];
		const pads: JumpPadSpot[] = [];
		for (const chunk of this.chunks.values()) {
			obs.push(...chunk.renderer.getAllObstacles());
			objs.push(...chunk.objects);
			pads.push(...chunk.renderer.getJumpPads());
		}
		this.cachedObstacles = obs;
		this.cachedObjects = objs;
		this.cachedJumpPads = pads;
	}

	getObstacles(): BoxObstacle[] {
		return this.cachedObstacles;
	}

	getLoadedObjects(): readonly MapObjectDef[] {
		return this.cachedObjects;
	}

	getJumpPads(): readonly JumpPadSpot[] {
		return this.cachedJumpPads;
	}

	clear(): void {
		for (const chunk of this.chunks.values()) {
			this.group.remove(chunk.renderer.group);
			chunk.renderer.dispose();
		}
		this.chunks.clear();
		this.cachedObstacles = [];
		this.cachedObjects = [];
		this.cachedJumpPads = [];
		this.lastCenterKey = '';
	}

	dispose(): void {
		this.clear();
	}
}
