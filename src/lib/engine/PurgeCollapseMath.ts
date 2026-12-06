import type {
	MapBlockBehavior,
	PurgeCollapseStyle,
	PurgeHudState,
	PurgeVariant
} from '../types.ts';
import type { BoxObstacle } from './SlopeMath.ts';
import type { MapObjectDef, MapObjectKind } from './WorldMapSchema.ts';

export interface DynamicBlockState {
	id: string;
	sourceIndex: number;
	kind: MapObjectKind;
	behavior: MapBlockBehavior;
	x: number;
	y: number;
	z: number;
	prevX: number;
	prevY: number;
	prevZ: number;
	baseX: number;
	baseY: number;
	baseZ: number;
	sx: number;
	sy: number;
	sz: number;
	ry: number;
	color: string;
	moveAxis: 'x' | 'y' | 'z';
	moveAmp: number;
	moveSpeed: number;
	phase: number;
	crumbleTimer: number;
	fallen: boolean;
	velY: number;
	triggered: boolean;
	targetStopY: number;
	procedural: boolean;
}

export interface GlitchSectorState {
	id: string;
	x: number;
	y: number;
	z: number;
	radius: number;
	warnTimer: number;
	active: boolean;
}

export interface MeteorStrikeState {
	id: string;
	x: number;
	y: number;
	z: number;
	targetX: number;
	targetY: number;
	targetZ: number;
	vx: number;
	vy: number;
	vz: number;
	warnTimer: number;
	impacted: boolean;
	impactAge: number;
	radius: number;
}

export interface PurgeEngineConfig {
	seed: number;
	variant: PurgeVariant;
	collapseStyle: PurgeCollapseStyle;
	endless: boolean;
	hardcore: boolean;
	bounds: {
		minX: number;
		maxX: number;
		minZ: number;
		maxZ: number;
		maxY: number;
	};
}

export interface PurgeActorProbe {
	x: number;
	z: number;
	feetY: number;
	headY: number;
	radius: number;
}

interface StaticRef {
	index: number;
	x: number;
	y: number;
	z: number;
}

const MAX_PROCEDURAL_ACTIVE = 56;

export function mulberry32(seed: number): () => number {
	let a = (seed >>> 0) || 1;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * Swept downward crush test when a falling block drops onto a player's head.
 */
export function checkCrushCollision(
	actor: PurgeActorProbe,
	block: DynamicBlockState,
	prevBlockBottomY: number
): boolean {
	if (block.fallen || block.velY >= -2.5) return false;
	const halfX = block.sx * 0.5 + actor.radius * 0.65;
	const halfZ = block.sz * 0.5 + actor.radius * 0.65;
	if (Math.abs(actor.x - block.x) > halfX || Math.abs(actor.z - block.z) > halfZ) {
		return false;
	}
	const curBottom = block.y;
	return prevBlockBottomY >= actor.headY - 0.35 && curBottom <= actor.headY + 0.12 && curBottom >= actor.feetY - 0.45;
}

/**
 * Pure deterministic simulation core for BOTH Neon Purge modes:
 * 1) `glitch`: shrinking safe ring and/or random 3D software-decay glitch sectors.
 * 2) `escape`: crumbling/moving/falling dynamic blocks, rising digital collapse void, crush physics, and endless spire generation.
 */
export class PurgeSimulation {
	private config: PurgeEngineConfig;
	private rng: () => number;
	private sourceObjects: MapObjectDef[];
	private staticRefs: StaticRef[] = [];
	private glitchingTimers = new Map<number, number>();
	private dissolvedIndices = new Set<number>();
	private sectors: GlitchSectorState[] = [];
	private sectorSpawnCooldown = 3.5;
	private sectorSeq = 0;

	private dynamicBlocks: DynamicBlockState[] = [];
	private proceduralSeq = 0;
	private highestProceduralY = 0;
	private highestProceduralX = 0;
	private highestProceduralZ = 0;

	// Dino-run horizontal apocalypse chase state
	private meteors: MeteorStrikeState[] = [];
	private meteorSeq = 0;
	private meteorCooldown = 1.4;
	private startZ = 42;
	private chaseZ = 66;
	private corridorFrontZ = -18;
	private currentDistanceM = 0;
	private cameraShake = 0;

	private elapsedSec = 0;
	private wave = 1;
	private safeRadius: number;
	private initialMaxRadius: number;
	private voidY = -6;
	private bestAltitudeM = 0;
	private currentAltitudeM = 0;
	private warningText = '';

	constructor(config: PurgeEngineConfig, mapObjects: MapObjectDef[]) {
		this.config = { ...config, bounds: { ...config.bounds } };
		this.rng = mulberry32(config.seed);
		this.sourceObjects = mapObjects;
		const halfX = (config.bounds.maxX - config.bounds.minX) * 0.5;
		const halfZ = (config.bounds.maxZ - config.bounds.minZ) * 0.5;
		this.initialMaxRadius = Math.max(20, Math.hypot(halfX, halfZ));
		this.safeRadius = this.initialMaxRadius;
		this.initFromObjects(mapObjects);
	}

	private initFromObjects(objects: MapObjectDef[]): void {
		this.staticRefs = [];
		this.glitchingTimers.clear();
		this.dissolvedIndices.clear();
		this.sectors = [];
		this.meteors = [];
		this.dynamicBlocks = [];
		this.highestProceduralY = 6;
		this.highestProceduralX = 0;
		this.highestProceduralZ = 0;
		this.meteorCooldown = 1.4;
		this.cameraShake = 0;
		let minObjZ = 0;
		let maxObjZ = 42;
		for (let i = 0; i < objects.length; i++) {
			if (objects[i].z < minObjZ) minObjZ = objects[i].z;
			if (objects[i].z > maxObjZ) maxObjZ = objects[i].z;
		}
		this.startZ = Math.min(maxObjZ, Math.max(24, maxObjZ));
		this.chaseZ = this.startZ + 26;
		this.corridorFrontZ = minObjZ;
		this.currentDistanceM = 0;
		let procIndex = 0;

		for (let i = 0; i < objects.length; i++) {
			const o = objects[i];
			const behavior = o.behavior ?? 'static';
			if (o.y + o.sy > this.highestProceduralY) {
				this.highestProceduralY = o.y + o.sy;
				this.highestProceduralX = o.x;
				this.highestProceduralZ = o.z;
			}
			if (behavior === 'static') {
				this.staticRefs.push({
					index: i,
					x: o.x,
					y: o.y + o.sy * 0.5,
					z: o.z
				});
			} else {
				const isFalling = behavior === 'falling';
				const startY = isFalling ? o.y + 18 : o.y;
				procIndex += 1;
				this.dynamicBlocks.push({
					id: o.id || `dyn-${i}-${procIndex}`,
					sourceIndex: i,
					kind: o.t,
					behavior,
					x: o.x,
					y: startY,
					z: o.z,
					prevX: o.x,
					prevY: startY,
					prevZ: o.z,
					baseX: o.x,
					baseY: o.y,
					baseZ: o.z,
					sx: o.sx,
					sy: o.sy,
					sz: o.sz,
					ry: o.ry ?? 0,
					color: o.c || (behavior === 'crumble' ? '#ff9e00' : behavior === 'moving' ? '#00f0ff' : '#ff3366'),
					moveAxis: o.moveAxis ?? 'x',
					moveAmp: o.moveAmp ?? 5,
					moveSpeed: o.moveSpeed ?? 1.5,
					phase: (i * 0.85) % (Math.PI * 2),
					crumbleTimer: 0.65,
					fallen: false,
					velY: 0,
					triggered: false,
					targetStopY: o.y,
					procedural: false
				});
			}
		}
	}

	reset(newSeed?: number, nextObjects?: MapObjectDef[], patchConfig?: Partial<PurgeEngineConfig>): void {
		if (patchConfig) {
			Object.assign(this.config, patchConfig);
			if (patchConfig.bounds) this.config.bounds = { ...patchConfig.bounds };
		}
		if (newSeed !== undefined) this.config.seed = newSeed;
		if (nextObjects) this.sourceObjects = nextObjects;
		this.rng = mulberry32(this.config.seed);
		this.elapsedSec = 0;
		this.wave = 1;
		this.sectorSpawnCooldown = 3.5;
		this.sectorSeq = 0;
		this.proceduralSeq = 0;
		this.safeRadius = this.initialMaxRadius;
		this.voidY = this.config.variant === 'escape' ? -3.5 : -12;
		this.currentAltitudeM = 0;
		this.warningText = '';
		this.initFromObjects(this.sourceObjects);
	}

	step(
		dt: number,
		actor: PurgeActorProbe,
		opts?: { purgeActive?: boolean }
	): {
		newlyGlitching: number[];
		newlyDissolved: number[];
		crushed: boolean;
		inVoidHazard: boolean;
		waveAdvanced: boolean;
		spawnedProcedural: DynamicBlockState[];
		recycledIds: string[];
		riderCarry: { dx: number; dy: number; dz: number };
		hitDynamicJumpPad: boolean;
	} {
		const clampedDt = Math.min(dt, 0.05);
		const purgeOn = opts?.purgeActive ?? true;
		const newlyGlitching: number[] = [];
		const newlyDissolved: number[] = [];
		const spawnedProcedural: DynamicBlockState[] = [];
		const recycledIds: string[] = [];
		const riderCarry = { dx: 0, dy: 0, dz: 0 };
		let hitDynamicJumpPad = false;
		let crushed = false;
		let inVoidHazard = false;
		let waveAdvanced = false;

		this.elapsedSec += clampedDt;
		this.cameraShake = Math.max(0, this.cameraShake - clampedDt * 2.2);
		this.currentAltitudeM = Math.max(0, Number(actor.feetY.toFixed(1)));
		if (this.currentAltitudeM > this.bestAltitudeM) {
			this.bestAltitudeM = this.currentAltitudeM;
		}
		this.currentDistanceM = Math.max(this.currentDistanceM, Number(Math.max(0, this.startZ - actor.z).toFixed(1)));

		const nextWave = 1 + Math.floor(this.elapsedSec / 18);
		if (nextWave > this.wave) {
			this.wave = nextWave;
			waveAdvanced = true;
		}

		const cx = (this.config.bounds.minX + this.config.bounds.maxX) * 0.5;
		const cz = (this.config.bounds.minZ + this.config.bounds.maxZ) * 0.5;

		// 1. Always simulate dynamic blocks (crumble / moving / falling / dynamic jump-pads)
		for (let i = 0; i < this.dynamicBlocks.length; i++) {
			const b = this.dynamicBlocks[i];
			if (b.fallen) continue;

			if (b.kind === 'jump-pad') {
				if (
					Math.abs(actor.x - b.x) <= b.sx * 0.65 + actor.radius * 0.4 &&
					Math.abs(actor.z - b.z) <= b.sz * 0.65 + actor.radius * 0.4 &&
					Math.abs(actor.feetY - (b.y + b.sy)) <= 0.95
				) {
					hitDynamicJumpPad = true;
				}
			}

			if (b.behavior === 'moving') {
				b.prevX = b.x;
				b.prevY = b.y;
				b.prevZ = b.z;
				const offset = Math.sin(this.elapsedSec * b.moveSpeed + b.phase) * b.moveAmp;
				b.x = b.moveAxis === 'x' ? b.baseX + offset : b.baseX;
				b.y = b.moveAxis === 'y' ? Math.max(0.5, b.baseY + offset) : b.baseY;
				b.z = b.moveAxis === 'z' ? b.baseZ + offset : b.baseZ;

				const riding =
					Math.abs(actor.x - b.prevX) <= b.sx * 0.5 + actor.radius * 0.6 &&
					Math.abs(actor.z - b.prevZ) <= b.sz * 0.5 + actor.radius * 0.6 &&
					Math.abs(actor.feetY - (b.prevY + b.sy)) <= 0.6;
				if (riding) {
					riderCarry.dx += b.x - b.prevX;
					riderCarry.dy += b.y - b.prevY;
					riderCarry.dz += b.z - b.prevZ;
				}
			} else if (b.behavior === 'crumble') {
				const topY = b.y + b.sy;
				const onTop =
					Math.abs(actor.x - b.x) <= b.sx * 0.5 + actor.radius * 0.5 &&
					Math.abs(actor.z - b.z) <= b.sz * 0.5 + actor.radius * 0.5 &&
					Math.abs(actor.feetY - topY) <= 0.55;
				if (onTop) {
					b.triggered = true;
				}
				if (b.triggered) {
					b.crumbleTimer -= clampedDt;
					if (b.crumbleTimer <= 0) {
						b.fallen = true;
					}
				}
			} else if (b.behavior === 'falling') {
				if (!b.triggered) {
					const distXZ = Math.hypot(actor.x - b.x, actor.z - b.z);
					if (distXZ <= 15 && actor.feetY >= b.targetStopY - 6) {
						b.triggered = true;
					}
				}
				if (b.triggered && b.y > b.targetStopY) {
					const prevBottom = b.y;
					b.velY = Math.max(-24, b.velY - 19 * clampedDt);
					b.y = Math.max(b.targetStopY, b.y + b.velY * clampedDt);
					if (checkCrushCollision(actor, b, prevBottom)) {
						crushed = true;
					}
					if (b.y <= b.targetStopY + 0.001) {
						b.velY = 0;
					}
				}
			}
		}

		if (!purgeOn) {
			return {
				newlyGlitching,
				newlyDissolved,
				crushed,
				inVoidHazard: false,
				waveAdvanced: false,
				spawnedProcedural,
				recycledIds,
				riderCarry,
				hitDynamicJumpPad
			};
		}

		// 2. Purge Variant Logic
		this.warningText = '';
		if (this.config.variant === 'glitch') {
			const useRing = this.config.collapseStyle === 'ring' || this.config.collapseStyle === 'both';
			const useSectors = this.config.collapseStyle === 'sectors' || this.config.collapseStyle === 'both';

			if (useRing) {
				const minR = 6.5;
				const shrinkRate = (this.initialMaxRadius - minR) / 90;
				this.safeRadius = Math.max(minR, this.safeRadius - shrinkRate * clampedDt);
				if (Math.hypot(actor.x - cx, actor.z - cz) > this.safeRadius) {
					inVoidHazard = true;
					this.warningText = 'OUTSIDE SAFE RING';
				}
			}

			if (useSectors) {
				this.sectorSpawnCooldown -= clampedDt;
				if (this.sectorSpawnCooldown <= 0) {
					this.sectorSpawnCooldown = Math.max(3.6, 6.8 - this.wave * 0.45);
					this.sectorSeq += 1;
					const spanX = (this.config.bounds.maxX - this.config.bounds.minX) * 0.72;
					const spanZ = (this.config.bounds.maxZ - this.config.bounds.minZ) * 0.72;
					const sx = cx + (this.rng() - 0.5) * spanX;
					const sz = cz + (this.rng() - 0.5) * spanZ;
					const sy = this.rng() * 10;
					this.sectors.push({
						id: `sec-${this.sectorSeq}`,
						x: sx,
						y: sy,
						z: sz,
						radius: 7.5 + this.rng() * 3.5,
						warnTimer: 2.8,
						active: false
					});
					if (this.sectors.length > 14) {
						this.sectors.shift();
					}
				}

				for (let s = 0; s < this.sectors.length; s++) {
					const sec = this.sectors[s];
					if (!sec.active) {
						sec.warnTimer -= clampedDt;
						if (Math.hypot(actor.x - sec.x, actor.z - sec.z) <= sec.radius) {
							this.warningText = 'SECTOR GLITCH IMMINENT';
						}
						if (sec.warnTimer <= 0) {
							sec.active = true;
						}
					} else {
						const dActor = Math.hypot(actor.x - sec.x, actor.z - sec.z);
						if (dActor <= sec.radius * 0.85 && Math.abs(actor.feetY - sec.y) <= 5.5) {
							inVoidHazard = true;
							this.warningText = 'SECTOR CORRUPTED';
						}
					}
				}
			}

			// Flag static objects outside ring or inside active glitch sectors
			for (let i = 0; i < this.staticRefs.length; i++) {
				const st = this.staticRefs[i];
				if (this.dissolvedIndices.has(st.index)) continue;

				let shouldDecay = false;
				if (useRing && Math.hypot(st.x - cx, st.z - cz) > this.safeRadius + 1.5) {
					shouldDecay = true;
				}
				if (!shouldDecay && useSectors) {
					for (let s = 0; s < this.sectors.length; s++) {
						const sec = this.sectors[s];
						if (!sec.active) continue;
						if (Math.hypot(st.x - sec.x, st.y - sec.y, st.z - sec.z) <= sec.radius) {
							shouldDecay = true;
							break;
						}
					}
				}

				if (shouldDecay && !this.glitchingTimers.has(st.index)) {
					this.glitchingTimers.set(st.index, 2.0);
					newlyGlitching.push(st.index);
				}
			}

			for (const [idx, rem] of this.glitchingTimers.entries()) {
				const next = rem - clampedDt;
				if (next <= 0) {
					this.glitchingTimers.delete(idx);
					this.dissolvedIndices.add(idx);
					newlyDissolved.push(idx);
				} else {
					this.glitchingTimers.set(idx, next);
				}
			}
		} else if (this.config.variant === 'dino-run') {
			// Dino-Run horizontal apocalypse: Pyroclastic Glitch Wall advances along -Z + Data Meteors + Corridor extension
			const baseSpeed = 9.5 + Math.min(10.5, (this.wave - 1) * 1.4);
			const gapToPlayer = this.chaseZ - actor.z;
			// Soft rubber-band so the doom wall never disappears miles behind a boosting player
			const catchup = gapToPlayer > 52 ? Math.min(14, (gapToPlayer - 52) * 0.45) : 0;
			this.chaseZ -= (baseSpeed + catchup) * clampedDt;

			if (actor.z >= this.chaseZ - 0.8) {
				inVoidHazard = true;
				this.warningText = 'DOOM WALL CONSUMED YOU';
			} else if (this.chaseZ - actor.z < 12) {
				this.warningText = `WALL BEHIND! ${Math.max(0, this.chaseZ - actor.z).toFixed(0)}m`;
			}

			// Dissolve static blocks behind the advancing chase wall
			for (let i = 0; i < this.staticRefs.length; i++) {
				const st = this.staticRefs[i];
				if (this.dissolvedIndices.has(st.index)) continue;
				if (st.z > this.chaseZ - 2.0 && !this.glitchingTimers.has(st.index)) {
					this.glitchingTimers.set(st.index, 0.8);
					newlyGlitching.push(st.index);
				}
			}
			for (const [idx, rem] of this.glitchingTimers.entries()) {
				const next = rem - clampedDt;
				if (next <= 0) {
					this.glitchingTimers.delete(idx);
					this.dissolvedIndices.add(idx);
					newlyDissolved.push(idx);
				} else {
					this.glitchingTimers.set(idx, next);
				}
			}

			// Incoming angled Data Meteors ahead of the runner
			if (purgeOn) {
				this.meteorCooldown -= clampedDt;
				if (this.meteorCooldown <= 0 && this.meteors.length < 7) {
					this.meteorCooldown = Math.max(0.45, 1.35 - (this.wave - 1) * 0.12);
					this.meteorSeq += 1;
					const tx = actor.x + (this.rng() - 0.5) * 26;
					const tz = actor.z - (10 + this.rng() * 34);
					const ty = 0;
					this.meteors.push({
						id: `met-${this.meteorSeq}`,
						x: tx + 10,
						y: ty + 34,
						z: tz - 8,
						targetX: tx,
						targetY: ty,
						targetZ: tz,
						vx: -6.2,
						vy: -22,
						vz: 5,
						warnTimer: 1.55,
						impacted: false,
						impactAge: 0,
						radius: 3.4
					});
				}
			}

			for (let m = this.meteors.length - 1; m >= 0; m--) {
				const met = this.meteors[m];
				if (!met.impacted) {
					if (met.warnTimer > 0) {
						met.warnTimer -= clampedDt;
					} else {
						met.x += met.vx * clampedDt;
						met.y += met.vy * clampedDt;
						met.z += met.vz * clampedDt;
						if (met.y <= met.targetY + 0.3) {
							met.y = met.targetY;
							met.x = met.targetX;
							met.z = met.targetZ;
							met.impacted = true;
							this.cameraShake = Math.max(this.cameraShake, 0.75);
							const distHit = Math.hypot(actor.x - met.targetX, actor.z - met.targetZ);
							if (distHit <= met.radius && Math.abs(actor.feetY - met.targetY) <= 3.2) {
								crushed = true;
								this.warningText = 'METEOR STRIKE IMPACT';
							}
						}
					}
				} else {
					met.impactAge += clampedDt;
					if (met.impactAge > 0.75) {
						this.meteors.splice(m, 1);
					}
				}
			}

			// Endless forward corridor extension along -Z
			if (this.config.endless) {
				while (actor.z < this.corridorFrontZ + 48) {
					const slice = this.generateDinoCorridorSlice();
					spawnedProcedural.push(...slice);
				}
				for (let i = this.dynamicBlocks.length - 1; i >= 0; i--) {
					const b = this.dynamicBlocks[i];
					if (b.procedural && b.z > this.chaseZ + 12) {
						recycledIds.push(b.id);
						this.dynamicBlocks.splice(i, 1);
					}
				}
				while (this.dynamicBlocks.length > MAX_PROCEDURAL_ACTIVE) {
					const idx = this.dynamicBlocks.findIndex((x) => x.procedural);
					if (idx < 0) break;
					recycledIds.push(this.dynamicBlocks[idx].id);
					this.dynamicBlocks.splice(idx, 1);
				}
			}
		} else {
			// Escape / System Collapse Run variant
			const riseRate = 1.15 + Math.min(1.6, (this.wave - 1) * 0.18);
			this.voidY += riseRate * clampedDt;
			if (actor.feetY < this.voidY) {
				inVoidHazard = true;
				this.warningText = 'DIGITAL VOID RISING';
			} else if (actor.feetY - this.voidY < 4.5) {
				this.warningText = 'CLIMB! VOID APPROACHING';
			}

			if (this.config.endless) {
				while (actor.feetY > this.highestProceduralY - 18) {
					const created = this.generateEndlessCluster(cx, cz);
					spawnedProcedural.push(...created);
				}
				// Recycle procedural blocks swallowed below voidY - 8
				for (let i = this.dynamicBlocks.length - 1; i >= 0; i--) {
					const b = this.dynamicBlocks[i];
					if (b.procedural && b.y + b.sy < this.voidY - 8) {
						recycledIds.push(b.id);
						this.dynamicBlocks.splice(i, 1);
					}
				}
				while (this.dynamicBlocks.length > MAX_PROCEDURAL_ACTIVE) {
					const idx = this.dynamicBlocks.findIndex((x) => x.procedural);
					if (idx < 0) break;
					recycledIds.push(this.dynamicBlocks[idx].id);
					this.dynamicBlocks.splice(idx, 1);
				}
			}
		}

		return {
			newlyGlitching,
			newlyDissolved,
			crushed,
			inVoidHazard,
			waveAdvanced,
			spawnedProcedural,
			recycledIds,
			riderCarry,
			hitDynamicJumpPad
		};
	}

	private generateDinoCorridorSlice(): DynamicBlockState[] {
		const slice: DynamicBlockState[] = [];
		const baseZ = this.corridorFrontZ - 14;
		this.corridorFrontZ = baseZ;
		const laneX = (this.rng() - 0.5) * 14;
		const patterns = this.rng();

		this.proceduralSeq += 1;
		slice.push({
			id: `dproc-${this.proceduralSeq}`,
			sourceIndex: -1,
			kind: patterns < 0.25 ? 'ramp' : patterns < 0.55 ? 'platform' : 'cube',
			behavior: patterns > 0.72 ? 'crumble' : 'moving',
			x: laneX,
			y: patterns < 0.25 ? 0 : 1.2 + this.rng() * 2.5,
			z: baseZ,
			prevX: laneX,
			prevY: 1.5,
			prevZ: baseZ,
			baseX: laneX,
			baseY: patterns < 0.25 ? 0 : 1.2 + this.rng() * 2.5,
			baseZ: baseZ,
			sx: 8,
			sy: patterns < 0.25 ? 2.8 : 1.1,
			sz: 10,
			ry: 0,
			color: patterns > 0.72 ? '#ff9e00' : '#ff3366',
			moveAxis: 'x',
			moveAmp: patterns > 0.72 ? 0 : 3.5,
			moveSpeed: 1.4,
			phase: this.rng() * Math.PI * 2,
			crumbleTimer: 0.75,
			fallen: false,
			velY: 0,
			triggered: false,
			targetStopY: 1.5,
			procedural: true
		});

		if (this.rng() > 0.45) {
			this.proceduralSeq += 1;
			const jx = laneX + (this.rng() - 0.5) * 5;
			slice.push({
				id: `dproc-${this.proceduralSeq}`,
				sourceIndex: -1,
				kind: 'jump-pad',
				behavior: 'moving',
				x: jx,
				y: 0.2,
				z: baseZ + 6,
				prevX: jx,
				prevY: 0.2,
				prevZ: baseZ + 6,
				baseX: jx,
				baseY: 0.2,
				baseZ: baseZ + 6,
				sx: 2.6,
				sy: 0.35,
				sz: 2.6,
				ry: 0,
				color: '#ffe600',
				moveAxis: 'x',
				moveAmp: 0,
				moveSpeed: 1,
				phase: 0,
				crumbleTimer: 1,
				fallen: false,
				velY: 0,
				triggered: false,
				targetStopY: 0.2,
				procedural: true
			});
		}

		for (const b of slice) {
			this.dynamicBlocks.push(b);
		}
		return slice;
	}

	private generateEndlessCluster(cx: number, cz: number): DynamicBlockState[] {
		const cluster: DynamicBlockState[] = [];
		const halfSpan = Math.min(28, (this.config.bounds.maxX - this.config.bounds.minX) * 0.34);
		for (let k = 0; k < 4; k++) {
			this.proceduralSeq += 1;
			this.highestProceduralY += 2.6 + this.rng() * 1.3;
			const angle = this.rng() * Math.PI * 2;
			const dist = 4 + this.rng() * 8;
			const nx = clampNum(this.highestProceduralX + Math.cos(angle) * dist, cx - halfSpan, cx + halfSpan);
			const nz = clampNum(this.highestProceduralZ + Math.sin(angle) * dist, cz - halfSpan, cz + halfSpan);
			this.highestProceduralX = nx;
			this.highestProceduralZ = nz;

			const roll = this.rng();
			const behavior: MapBlockBehavior =
				roll < 0.34 ? 'crumble' : roll < 0.68 ? 'moving' : roll < 0.88 ? 'falling' : 'static';
			const kind: MapObjectKind = roll >= 0.88 ? 'jump-pad' : 'platform';
			const sx = kind === 'jump-pad' ? 2.4 : 4.2;
			const sy = kind === 'jump-pad' ? 0.35 : 0.8;
			const sz = kind === 'jump-pad' ? 2.4 : 4.2;
			const startY = behavior === 'falling' ? this.highestProceduralY + 14 : this.highestProceduralY;

			const block: DynamicBlockState = {
				id: `proc-${this.proceduralSeq}`,
				sourceIndex: -1,
				kind,
				behavior: behavior === 'static' ? 'crumble' : behavior,
				x: nx,
				y: startY,
				z: nz,
				prevX: nx,
				prevY: startY,
				prevZ: nz,
				baseX: nx,
				baseY: this.highestProceduralY,
				baseZ: nz,
				sx,
				sy,
				sz,
				ry: 0,
				color: kind === 'jump-pad' ? '#ff3366' : behavior === 'moving' ? '#00f0ff' : behavior === 'falling' ? '#ff3366' : '#ff9e00',
				moveAxis: k % 2 === 0 ? 'x' : 'z',
				moveAmp: 4,
				moveSpeed: 1.5,
				phase: this.rng() * Math.PI * 2,
				crumbleTimer: 0.72,
				fallen: false,
				velY: 0,
				triggered: false,
				targetStopY: this.highestProceduralY,
				procedural: true
			};
			this.dynamicBlocks.push(block);
			cluster.push(block);
		}
		return cluster;
	}

	getDynamicObstacles(): BoxObstacle[] {
		const out: BoxObstacle[] = [];
		for (let i = 0; i < this.dynamicBlocks.length; i++) {
			const b = this.dynamicBlocks[i];
			if (b.fallen) continue;
			out.push({
				minX: b.x - b.sx * 0.5,
				maxX: b.x + b.sx * 0.5,
				minZ: b.z - b.sz * 0.5,
				maxZ: b.z + b.sz * 0.5,
				baseY: b.y,
				topY: b.y + b.sy
			});
		}
		return out;
	}

	getDynamicBlocks(): readonly DynamicBlockState[] {
		return this.dynamicBlocks;
	}

	getGlitchingIndices(): number[] {
		return Array.from(this.glitchingTimers.keys());
	}

	getDissolvedIndices(): Set<number> {
		return this.dissolvedIndices;
	}

	getSectors(): readonly GlitchSectorState[] {
		return this.sectors;
	}

	getMeteors(): readonly MeteorStrikeState[] {
		return this.meteors;
	}

	getChaseZ(): number {
		return this.chaseZ;
	}

	getCameraShake(): number {
		return this.cameraShake;
	}

	getHudState(active: boolean, actorZ = 0): PurgeHudState {
		return {
			active,
			variant: this.config.variant,
			collapseStyle: this.config.collapseStyle,
			wave: this.wave,
			elapsedSec: Number(this.elapsedSec.toFixed(1)),
			altitudeM: this.currentAltitudeM,
			bestAltitudeM: this.bestAltitudeM,
			safeRadius: Number(this.safeRadius.toFixed(1)),
			voidY: Number(this.voidY.toFixed(1)),
			endless: this.config.endless,
			hardcore: this.config.hardcore,
			warningText: this.warningText || undefined,
			...(this.config.variant === 'dino-run'
				? {
						distanceM: this.currentDistanceM,
						wallDistM: Math.max(0, Number((this.chaseZ - actorZ).toFixed(1))),
						activeMeteors: this.meteors.length
					}
				: {})
		};
	}
}

function clampNum(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}
