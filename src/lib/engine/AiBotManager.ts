import type { BotFaction, RemotePeerState, SkillKitId, SwingStyle, ViewMode } from '../types.ts';
import { FACTION_COLORS, SKILL_KITS, type BotSpawnSpec } from './ActorSkillKit.ts';
import { evaluateTrailInteraction, senseTrailObstacleDist, type TrailSegment } from './NeonTrailMath.ts';
import { computeObstacleSurfaceY, doesVerticalRangeOverlap, type BoxObstacle } from './SlopeMath.ts';
import type { WorldRuleConfig } from './WorldRules.ts';

export const MAX_BOTS = 8;

export interface BotAgent {
	id: string;
	name: string;
	faction: BotFaction;
	kit: SkillKitId;
	immortal: boolean;
	autoTask: boolean;
	ownerId?: string;
	ownerName?: string;
	spawnerId?: string;
	hp: number;
	maxHp: number;
	hitFlashTimer: number;
	color: string;
	x: number;
	y: number;
	z: number;
	spawnX: number;
	spawnY: number;
	spawnZ: number;
	yaw: number;
	velY: number;
	strafeAngle: number;
	throwCooldown: number;
	parryTimer: number;
	desyncTimer: number;
	interactCooldown: number;
	score: number;
	deaths: number;
	hasDisc: boolean;
	vehicle: 'none' | 'cycle';
	roll: number;
	speed: number;
}

export interface BotActorTarget {
	id: string;
	name: string;
	x: number;
	y: number;
	z: number;
	desynced: boolean;
}

export interface BotInteractableNode {
	id: string;
	x: number;
	y: number;
	z: number;
	available: boolean;
}

export interface BotUpdateContext {
	scene: ViewMode;
	rules: WorldRuleConfig;
	bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
	localPlayer: BotActorTarget;
	humanPeers: BotActorTarget[];
	obstacles?: BoxObstacle[];
	interactables?: BotInteractableNode[];
	trailSegments?: readonly TrailSegment[];
	onEmitTrailSegment?: (seg: {
		ownerId: string;
		ownerName: string;
		color: string;
		ax: number;
		ay: number;
		az: number;
		bx: number;
		by: number;
		bz: number;
		roll: number;
		height: number;
		maxAge: number;
	}) => void;
	onBotTrailCrash?: (bot: BotAgent, killerId: string) => void;
	onThrowDisc: (
		bot: BotAgent,
		targetX: number,
		targetY: number,
		targetZ: number,
		style: SwingStyle,
		speedMul: number
	) => void;
	onCompanionInteract?: (bot: BotAgent, interactableId: string) => void;
}

const SWING_STYLES: SwingStyle[] = ['forehand', 'backhand', 'straight', 'vertical'];
const FACTION_PREFIXES: Record<BotFaction, string> = {
	enemy: 'ARES',
	friendly: 'ALLY',
	companion: 'NOVA',
	neutral: 'NODE'
};

function clampVal(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

/**
 * Shared multi-faction AI & Companion manager used identically across all 3D maps
 * (3D CV Lobby, 3D Disc Arena, and future Builder/MotoArena/Purge worlds).
 */
export class AiBotManager {
	private bots: BotAgent[] = [];
	private idSeq = 1;
	private cachedPeers: RemotePeerState[] = [];
	private trailAnchors = new Map<string, { x: number; y: number; z: number }>();

	spawnBot(spec: BotSpawnSpec = {}): BotAgent {
		if (this.bots.length >= MAX_BOTS) {
			const victimIdx = this.bots.findIndex((b) => b.faction !== 'companion');
			this.bots.splice(victimIdx >= 0 ? victimIdx : 0, 1);
		}

		const faction: BotFaction = spec.faction ?? 'enemy';
		const kit: SkillKitId = spec.kit ?? (faction === 'companion' ? 'hacker' : 'disc');
		const seq = this.idSeq++;
		const id = spec.id?.trim() || `__bot_${seq}__`;
		const cleanName = (spec.name || `${FACTION_PREFIXES[faction]}-${seq}`).trim().slice(0, 16);
		const color = spec.color || FACTION_COLORS[faction];
		const maxHp = Math.max(1, Math.min(10, Math.round(spec.maxHp ?? 1)));

		const agent: BotAgent = {
			id,
			name: cleanName,
			faction,
			kit,
			immortal: Boolean(spec.immortal),
			autoTask: spec.autoTask ?? (faction === 'companion' && kit === 'hacker'),
			ownerId: spec.ownerId,
			ownerName: spec.ownerName,
			spawnerId: spec.spawnerId,
			hp: maxHp,
			maxHp,
			hitFlashTimer: 0,
			color,
			x: spec.x ?? 0,
			y: spec.y ?? 0,
			z: spec.z ?? -8,
			spawnX: spec.x ?? 0,
			spawnY: spec.y ?? 0,
			spawnZ: spec.z ?? -8,
			yaw: 0,
			velY: 0,
			strafeAngle: (seq * 1.35) % (Math.PI * 2),
			throwCooldown: 1.2,
			parryTimer: 0,
			desyncTimer: 0,
			interactCooldown: 0,
			score: 0,
			deaths: 0,
			hasDisc: true,
			vehicle: 'none',
			roll: 0,
			speed: 0
		};
		this.bots.push(agent);
		return agent;
	}

	findBot(nameOrId: string): BotAgent | null {
		const q = nameOrId.trim().toLowerCase();
		if (!q) return null;
		return this.bots.find((b) => b.id.toLowerCase() === q || b.name.toLowerCase() === q) ?? null;
	}

	updateBot(nameOrId: string, patch: Partial<BotSpawnSpec>): BotAgent | null {
		const bot = this.findBot(nameOrId);
		if (!bot) return null;
		if (patch.faction) {
			bot.faction = patch.faction;
			if (!patch.color) bot.color = FACTION_COLORS[patch.faction];
		}
		if (patch.kit) bot.kit = patch.kit;
		if (typeof patch.immortal === 'boolean') bot.immortal = patch.immortal;
		if (typeof patch.autoTask === 'boolean') bot.autoTask = patch.autoTask;
		if (patch.name?.trim()) bot.name = patch.name.trim().slice(0, 16);
		if (patch.color) bot.color = patch.color;
		if (typeof patch.ownerId === 'string') bot.ownerId = patch.ownerId;
		return bot;
	}

	removeBot(nameOrId: string): BotAgent | null {
		const bot = this.findBot(nameOrId);
		if (!bot) return null;
		const idx = this.bots.indexOf(bot);
		if (idx >= 0) this.bots.splice(idx, 1);
		return bot;
	}

	removeBotsBySpawner(spawnerId: string): number {
		const before = this.bots.length;
		this.bots = this.bots.filter((b) => b.spawnerId !== spawnerId);
		return before - this.bots.length;
	}

	countLiveBotsBySpawner(spawnerId: string): number {
		let count = 0;
		for (let i = 0; i < this.bots.length; i++) {
			if (this.bots[i].spawnerId === spawnerId && this.bots[i].desyncTimer <= 0) {
				count += 1;
			}
		}
		return count;
	}

	clearBots(faction?: BotFaction): number {
		if (!faction) {
			const count = this.bots.length;
			this.bots.length = 0;
			return count;
		}
		const before = this.bots.length;
		this.bots = this.bots.filter((b) => b.faction !== faction);
		return before - this.bots.length;
	}

	listBots(): BotAgent[] {
		return this.bots;
	}

	resetAll(): void {
		for (let i = 0; i < this.bots.length; i++) {
			const b = this.bots[i];
			b.score = 0;
			b.deaths = 0;
			b.desyncTimer = 0;
			b.parryTimer = 0;
			b.hitFlashTimer = 0;
			b.hp = b.maxHp;
			b.throwCooldown = 1.2;
		}
	}

	update(dt: number, ctx: BotUpdateContext): void {
		const clampedDt = Math.min(dt, 0.05);
		const diff = ctx.rules.botDifficulty;
		const baseInterval = diff === 'pro' ? 1.35 : diff === 'normal' ? 1.85 : 2.55;
		const baseMoveSpeed = diff === 'pro' ? 7.2 : diff === 'normal' ? 5.4 : 3.9;

		for (let i = 0; i < this.bots.length; i++) {
			const bot = this.bots[i];
			const kitProfile = SKILL_KITS[bot.kit];

			if (bot.parryTimer > 0) bot.parryTimer = Math.max(0, bot.parryTimer - clampedDt);
			if (bot.hitFlashTimer > 0) bot.hitFlashTimer = Math.max(0, bot.hitFlashTimer - clampedDt);
			if (bot.interactCooldown > 0) bot.interactCooldown = Math.max(0, bot.interactCooldown - clampedDt);

			if (bot.desyncTimer > 0) {
				this.trailAnchors.delete(bot.id);
				bot.roll = 0;
				bot.speed = 0;
				bot.desyncTimer = Math.max(0, bot.desyncTimer - clampedDt);
				if (bot.desyncTimer <= 0) {
					bot.x = clampVal(bot.spawnX, ctx.bounds.minX + 1.5, ctx.bounds.maxX - 1.5);
					bot.z = clampVal(bot.spawnZ, ctx.bounds.minZ + 1.5, ctx.bounds.maxZ - 1.5);
					bot.y = Math.max(0, bot.spawnY);
					bot.velY = 0;
					bot.hp = bot.maxHp;
				}
				continue;
			}

			bot.strafeAngle += clampedDt * (diff === 'pro' ? 1.7 : 1.15);

			const isMotoMode = ctx.rules.trails && ctx.rules.vehicles && bot.faction !== 'neutral';
			if (isMotoMode) {
				bot.vehicle = 'cycle';
				this.updateMotoBot(bot, kitProfile.speedMul, baseSpeedMulFromDiff(diff), clampedDt, ctx);
			} else {
				bot.vehicle = 'none';
				bot.roll = 0;
				this.trailAnchors.delete(bot.id);
				if (bot.faction === 'companion') {
					this.updateCompanion(bot, kitProfile.speedMul, baseMoveSpeed, clampedDt, ctx, baseInterval);
				} else if (bot.faction === 'enemy') {
					this.updateEnemy(bot, kitProfile.speedMul, kitProfile.throwCooldownMul, kitProfile.launchSpeedMul, baseMoveSpeed, baseInterval, clampedDt, ctx);
				} else if (bot.faction === 'friendly') {
					this.updateFriendly(bot, kitProfile.speedMul, kitProfile.throwCooldownMul, kitProfile.launchSpeedMul, baseMoveSpeed, baseInterval, clampedDt, ctx);
				} else {
					// neutral patrol
					bot.x = clampVal(bot.x + Math.cos(bot.strafeAngle) * 2.2 * clampedDt, ctx.bounds.minX + 1.2, ctx.bounds.maxX - 1.2);
					bot.z = clampVal(bot.z + Math.sin(bot.strafeAngle) * 2.2 * clampedDt, ctx.bounds.minZ + 1.2, ctx.bounds.maxZ - 1.2);
					bot.yaw = bot.strafeAngle + Math.PI * 0.5;
				}
			}

			if (ctx.obstacles) {
				this.pushOutOfObstacles(bot, ctx.obstacles);
				let supportY = 0;
				for (let k = 0; k < ctx.obstacles.length; k++) {
					const o = ctx.obstacles[k];
					if (bot.x + 0.35 > o.minX && bot.x - 0.35 < o.maxX && bot.z + 0.35 > o.minZ && bot.z - 0.35 < o.maxZ) {
						if (bot.y < (o.baseY ?? 0) - 0.15) continue;
						const sy = computeObstacleSurfaceY(bot.x, bot.z, o);
						const tol = o.slopeDirX !== undefined ? 0.85 : 0.55;
						if (bot.y >= sy - tol && sy > supportY) supportY = sy;
					}
				}
				if (bot.y > supportY) {
					bot.y = Math.max(supportY, bot.y - 16 * clampedDt);
				} else {
					bot.y = supportY;
				}
			}
			bot.x = clampVal(bot.x, ctx.bounds.minX + 1.0, ctx.bounds.maxX - 1.0);
			bot.z = clampVal(bot.z, ctx.bounds.minZ + 1.0, ctx.bounds.maxZ - 1.0);
		}
	}

	private updateMotoBot(
		bot: BotAgent,
		speedMul: number,
		bikeSpeed: number,
		dt: number,
		ctx: BotUpdateContext
	) {
		const target = ctx.localPlayer;
		const speed = bikeSpeed * speedMul;
		bot.speed = speed;
		bot.strafeAngle += dt * 0.9;

		// Aim ahead + wide weave offset so bots sweep past instead of orbiting into their own tail
		const weaveX = Math.cos(bot.strafeAngle) * 10.5;
		const weaveZ = Math.sin(bot.strafeAngle) * 10.5;
		const aimX = target.x + weaveX;
		const aimZ = target.z + weaveZ;
		const desiredYaw = Math.atan2(-(aimX - bot.x), -(aimZ - bot.z));
		let angleDiff = desiredYaw - bot.yaw;
		while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
		while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;

		let turnCmd = clampVal(angleDiff * 1.15, -1, 1);

		// Avoid arena walls smoothly before trapping against edge
		const margin = 11.5;
		const fwdX = -Math.sin(bot.yaw);
		const fwdZ = -Math.cos(bot.yaw);
		const probeX = bot.x + fwdX * margin;
		const probeZ = bot.z + fwdZ * margin;
		if (
			probeX <= ctx.bounds.minX + 2 ||
			probeX >= ctx.bounds.maxX - 2 ||
			probeZ <= ctx.bounds.minZ + 2 ||
			probeZ >= ctx.bounds.maxZ - 2
		) {
			const cx = (ctx.bounds.minX + ctx.bounds.maxX) * 0.5;
			const cz = (ctx.bounds.minZ + ctx.bounds.maxZ) * 0.5;
			const toCenterYaw = Math.atan2(-(cx - bot.x), -(cz - bot.z));
			let cDiff = toCenterYaw - bot.yaw;
			while (cDiff > Math.PI) cDiff -= Math.PI * 2;
			while (cDiff < -Math.PI) cDiff += Math.PI * 2;
			turnCmd = cDiff >= 0 ? 1 : -1;
		} else if (ctx.trailSegments && ctx.trailSegments.length > 0) {
			// 5-ray long-range trail feeler (0, +-28 deg, +-62 deg)
			const maxLook = 14.0;
			const aheadD = senseTrailObstacleDist(bot.x, bot.y, bot.z, fwdX, fwdZ, maxLook, ctx.trailSegments, bot.id);
			if (aheadD < maxLook - 1.2) {
				const offsets = [0.48, -0.48, 1.08, -1.08];
				let bestYawOffset = 0.48;
				let bestClear = -1;
				for (let o = 0; o < offsets.length; o++) {
					const ry = bot.yaw + offsets[o];
					const d = senseTrailObstacleDist(
						bot.x,
						bot.y,
						bot.z,
						-Math.sin(ry),
						-Math.cos(ry),
						maxLook,
						ctx.trailSegments,
						bot.id
					);
					if (d > bestClear) {
						bestClear = d;
						bestYawOffset = offsets[o];
					}
				}
				turnCmd = bestYawOffset > 0 ? 1 : -1;
				// If boxed in from all forward angles, vault over the wall!
				if (aheadD < 3.6 && bestClear < 4.2 && bot.y <= 0.12 && bot.velY <= 0.1) {
					bot.velY = 9.8;
				}
			}
		}

		const turnRate = 2.05;
		bot.yaw += turnCmd * turnRate * dt;
		const targetRoll = clampVal(-turnCmd * 0.32, -0.34, 0.34);
		bot.roll += (targetRoll - bot.roll) * Math.min(1, dt * 8);

		const nextFwdX = -Math.sin(bot.yaw);
		const nextFwdZ = -Math.cos(bot.yaw);
		bot.x += nextFwdX * speed * dt;
		bot.z += nextFwdZ * speed * dt;

		// Vertical gravity/hop for trail wall vaulting
		if (bot.y > 0.01 || bot.velY > 0) {
			bot.velY += -20 * dt;
			bot.y += bot.velY * dt;
			if (bot.y <= 0) {
				bot.y = 0;
				bot.velY = 0;
			}
		}

		// Check trail interaction (ride top/slope OR directional broadside crash)
		if (ctx.trailSegments && ctx.trailSegments.length > 0) {
			const inter = evaluateTrailInteraction(
				{ id: bot.id, x: bot.x, y: bot.y, z: bot.z, speed, dirX: nextFwdX, dirZ: nextFwdZ },
				ctx.trailSegments
			);
			if (inter.kind === 'ride') {
				bot.y = Math.max(bot.y, inter.surfaceY);
			} else if (inter.kind === 'crash' && ctx.rules.combat && !bot.immortal) {
				bot.deaths += 1;
				bot.desyncTimer = ctx.rules.desyncRespawnSec;
				this.trailAnchors.delete(bot.id);
				ctx.onBotTrailCrash?.(bot, inter.killerId);
				return;
			}
		}

		// Emit AI neon trail segment from rear wheel (-2.2m) so turning doesn't clip tail
		if (ctx.onEmitTrailSegment) {
			const rearX = bot.x + Math.sin(bot.yaw) * 2.2;
			const rearZ = bot.z + Math.cos(bot.yaw) * 2.2;
			const prev = this.trailAnchors.get(bot.id);
			if (!prev) {
				this.trailAnchors.set(bot.id, { x: rearX, y: bot.y, z: rearZ });
			} else {
				const dist = Math.hypot(rearX - prev.x, bot.y - prev.y, rearZ - prev.z);
				if (dist >= 1.5 && dist <= 12) {
					ctx.onEmitTrailSegment({
						ownerId: bot.id,
						ownerName: bot.name,
						color: bot.color,
						ax: prev.x,
						ay: prev.y + 0.04,
						az: prev.z,
						bx: rearX,
						by: bot.y + 0.04,
						bz: rearZ,
						roll: bot.roll,
						height: 1.65,
						maxAge: ctx.rules.trailLifeSec
					});
					this.trailAnchors.set(bot.id, { x: rearX, y: bot.y, z: rearZ });
				} else if (dist > 12) {
					this.trailAnchors.set(bot.id, { x: rearX, y: bot.y, z: rearZ });
				}
			}
		}
	}

	private updateCompanion(
		bot: BotAgent,
		speedMul: number,
		baseSpeed: number,
		dt: number,
		ctx: BotUpdateContext,
		baseInterval: number
	) {
		const owner =
			(bot.ownerId && ctx.humanPeers.find((p) => p.id === bot.ownerId)) || ctx.localPlayer;
		const canAutoTask = (bot.autoTask || SKILL_KITS[bot.kit].autoInteract) && ctx.interactables;

		let taskNode: BotInteractableNode | null = null;
		if (canAutoTask && bot.interactCooldown <= 0 && ctx.interactables) {
			let bestD = 7.0;
			for (let j = 0; j < ctx.interactables.length; j++) {
				const n = ctx.interactables[j];
				if (!n.available) continue;
				const d = Math.hypot(n.x - bot.x, n.z - bot.z);
				if (d < bestD) {
					bestD = d;
					taskNode = n;
				}
			}
			if (taskNode && bestD < 2.4) {
				bot.interactCooldown = 2.0;
				ctx.onCompanionInteract?.(bot, taskNode.id);
				taskNode = null;
			}
		}

		// Move toward interactable task if present, else orbit behind/beside owner
		const targetX = taskNode ? taskNode.x : owner.x + Math.cos(bot.strafeAngle * 0.5) * 3.1;
		const targetZ = taskNode ? taskNode.z : owner.z + Math.sin(bot.strafeAngle * 0.5) * 3.1;
		this.moveToward(bot, targetX, targetZ, baseSpeed * speedMul, taskNode ? 0.5 : 1.0, dt);
		bot.yaw = Math.atan2(-(owner.x - bot.x), -(owner.z - bot.z));

		// Protect owner from nearby enemies when combat is active
		if (ctx.rules.combat && ctx.rules.discs) {
			const enemy = this.findClosestBotTarget(bot, 'enemy', 22);
			if (enemy) {
				bot.yaw = Math.atan2(-(enemy.x - bot.x), -(enemy.z - bot.z));
				bot.throwCooldown -= dt;
				if (bot.throwCooldown <= 0) {
					bot.throwCooldown = baseInterval * SKILL_KITS[bot.kit].throwCooldownMul;
					const style = SWING_STYLES[Math.floor(Math.random() * SWING_STYLES.length)];
					ctx.onThrowDisc(bot, enemy.x, enemy.y + 1.3, enemy.z, style, SKILL_KITS[bot.kit].launchSpeedMul);
				}
			}
		}
	}

	private updateEnemy(
		bot: BotAgent,
		speedMul: number,
		cdMul: number,
		launchMul: number,
		baseSpeed: number,
		baseInterval: number,
		dt: number,
		ctx: BotUpdateContext
	) {
		if (!ctx.rules.combat) {
			// Peaceful orbit around start/player when combat is disabled
			const anchor = ctx.localPlayer;
			const tx = anchor.x + Math.cos(bot.strafeAngle) * 7.5;
			const tz = anchor.z + Math.sin(bot.strafeAngle) * 7.5;
			this.moveToward(bot, tx, tz, baseSpeed * 0.75 * speedMul, 0.5, dt);
			bot.yaw = Math.atan2(-(anchor.x - bot.x), -(anchor.z - bot.z));
			return;
		}

		// Pick closest hostile target: living player, living human peer, or living friendly/companion bot
		let tx = ctx.localPlayer.x;
		let ty = ctx.localPlayer.y;
		let tz = ctx.localPlayer.z;
		let bestD = ctx.localPlayer.desynced ? Infinity : Math.hypot(tx - bot.x, tz - bot.z);

		for (let p = 0; p < ctx.humanPeers.length; p++) {
			const peer = ctx.humanPeers[p];
			if (peer.desynced) continue;
			const d = Math.hypot(peer.x - bot.x, peer.z - bot.z);
			if (d < bestD) {
				bestD = d;
				tx = peer.x;
				ty = peer.y;
				tz = peer.z;
			}
		}

		for (let b = 0; b < this.bots.length; b++) {
			const other = this.bots[b];
			if (other.desyncTimer > 0) continue;
			if (other.faction !== 'friendly' && other.faction !== 'companion') continue;
			const d = Math.hypot(other.x - bot.x, other.z - bot.z);
			if (d < bestD) {
				bestD = d;
				tx = other.x;
				ty = other.y + 1.35;
				tz = other.z;
			}
		}

		if (!Number.isFinite(bestD)) return;

		const goalX = tx + Math.cos(bot.strafeAngle) * 8.2;
		const goalZ = tz + Math.sin(bot.strafeAngle) * 8.2;
		this.moveToward(bot, goalX, goalZ, baseSpeed * speedMul, 0.8, dt);
		bot.yaw = Math.atan2(-(tx - bot.x), -(tz - bot.z));

		if (ctx.rules.discs) {
			bot.throwCooldown -= dt;
			if (bot.throwCooldown <= 0 && bestD < 26) {
				bot.throwCooldown = baseInterval * cdMul;
				const style = SWING_STYLES[Math.floor(Math.random() * SWING_STYLES.length)];
				ctx.onThrowDisc(bot, tx, ty, tz, style, launchMul);
			}
		}
	}

	private updateFriendly(
		bot: BotAgent,
		speedMul: number,
		cdMul: number,
		launchMul: number,
		baseSpeed: number,
		baseInterval: number,
		dt: number,
		ctx: BotUpdateContext
	) {
		const enemy = ctx.rules.combat ? this.findClosestBotTarget(bot, 'enemy', 26) : null;
		if (enemy && ctx.rules.discs) {
			const gx = enemy.x + Math.cos(bot.strafeAngle) * 6.5;
			const gz = enemy.z + Math.sin(bot.strafeAngle) * 6.5;
			this.moveToward(bot, gx, gz, baseSpeed * speedMul, 0.8, dt);
			bot.yaw = Math.atan2(-(enemy.x - bot.x), -(enemy.z - bot.z));
			bot.throwCooldown -= dt;
			if (bot.throwCooldown <= 0) {
				bot.throwCooldown = baseInterval * cdMul;
				const style = SWING_STYLES[Math.floor(Math.random() * SWING_STYLES.length)];
				ctx.onThrowDisc(bot, enemy.x, enemy.y + 1.3, enemy.z, style, launchMul);
			}
		} else {
			const anchor = ctx.localPlayer;
			const gx = anchor.x + Math.cos(bot.strafeAngle * 0.7) * 5.2;
			const gz = anchor.z + Math.sin(bot.strafeAngle * 0.7) * 5.2;
			this.moveToward(bot, gx, gz, baseSpeed * 0.8 * speedMul, 0.6, dt);
			bot.yaw = Math.atan2(-(anchor.x - bot.x), -(anchor.z - bot.z));
		}
	}

	private findClosestBotTarget(source: BotAgent, faction: BotFaction, maxDist: number): BotAgent | null {
		let best: BotAgent | null = null;
		let bestD = maxDist;
		for (let i = 0; i < this.bots.length; i++) {
			const cand = this.bots[i];
			if (cand.id === source.id || cand.faction !== faction || cand.desyncTimer > 0) continue;
			const d = Math.hypot(cand.x - source.x, cand.z - source.z);
			if (d < bestD) {
				bestD = d;
				best = cand;
			}
		}
		return best;
	}

	private moveToward(bot: BotAgent, gx: number, gz: number, speed: number, minDist: number, dt: number) {
		const dx = gx - bot.x;
		const dz = gz - bot.z;
		const dist = Math.hypot(dx, dz) || 1;
		if (dist > minDist) {
			const step = Math.min(dist - minDist, speed * dt);
			bot.x += (dx / dist) * step;
			bot.z += (dz / dist) * step;
		}
	}

	private pushOutOfObstacles(bot: BotAgent, obstacles: BoxObstacle[]) {
		const r = 0.75;
		const botHeight = 1.8;
		for (let i = 0; i < obstacles.length; i++) {
			const o = obstacles[i];
			if (bot.x + r > o.minX && bot.x - r < o.maxX && bot.z + r > o.minZ && bot.z - r < o.maxZ) {
				const surfY = computeObstacleSurfaceY(bot.x, bot.z, o);
				const stepTol = o.slopeDirX !== undefined ? 0.78 : 0.55;
				if (!doesVerticalRangeOverlap(bot.y, botHeight, o, surfY, stepTol)) continue;
				const cx = (o.minX + o.maxX) * 0.5;
				const cz = (o.minZ + o.maxZ) * 0.5;
				const dx = bot.x - cx;
				const dz = bot.z - cz;
				if (Math.abs(dx) > Math.abs(dz)) {
					bot.x = dx >= 0 ? o.maxX + r : o.minX - r;
				} else {
					bot.z = dz >= 0 ? o.maxZ + r : o.minZ - r;
				}
			}
		}
	}

	handleDiscHit(
		bot: BotAgent,
		_attackerId: string,
		_attackerName: string,
		rules: WorldRuleConfig
	): 'ignored' | 'immortal' | 'parried' | 'damaged' | 'desynced' {
		if (!rules.combat || bot.desyncTimer > 0) return 'ignored';
		if (bot.immortal) {
			bot.parryTimer = 0.45;
			return 'immortal';
		}

		const kitMul = SKILL_KITS[bot.kit].parryRadiusMul;
		const baseParry = rules.botDifficulty === 'pro' ? 0.42 : rules.botDifficulty === 'normal' ? 0.24 : 0.1;
		if (Math.random() < Math.min(0.72, baseParry * kitMul)) {
			bot.parryTimer = 0.35;
			return 'parried';
		}

		if (bot.hp > 1) {
			bot.hp -= 1;
			bot.hitFlashTimer = 0.25;
			return 'damaged';
		}

		bot.hp = 0;
		bot.deaths += 1;
		bot.desyncTimer = rules.desyncRespawnSec;
		return 'desynced';
	}

	getRemotePeerStates(scene: ViewMode): RemotePeerState[] {
		const now = Date.now();
		this.cachedPeers.length = this.bots.length;
		for (let i = 0; i < this.bots.length; i++) {
			const b = this.bots[i];
			const tag = b.faction.slice(0, 3).toUpperCase();
			const hpTag = b.maxHp > 1 ? ` · ${b.hp}/${b.maxHp}` : '';
			const label = `${b.name} [${tag}${b.immortal ? '★' : ''}${hpTag}]`;
			let entry = this.cachedPeers[i];
			if (!entry) {
				entry = {
					id: b.id,
					name: label,
					color: b.color,
					scene,
					x: b.x,
					y: b.y,
					z: b.z,
					yaw: b.yaw,
					pitch: 0,
					crouching: false,
					sprinting: b.faction !== 'neutral',
					hasDisc: b.hasDisc,
					parryActive: b.parryTimer > 0,
					desynced: b.desyncTimer > 0,
					vehicle: b.vehicle,
					score: b.score,
					pingMs: 0,
					lastSeen: now
				};
				this.cachedPeers[i] = entry;
			} else {
				entry.id = b.id;
				entry.name = label;
				entry.color = b.color;
				entry.scene = scene;
				entry.x = b.x;
				entry.y = b.y;
				entry.z = b.z;
				entry.yaw = b.yaw;
				entry.parryActive = b.parryTimer > 0;
				entry.desynced = b.desyncTimer > 0;
				entry.vehicle = b.vehicle;
				entry.score = b.score;
				entry.lastSeen = now;
			}
		}
		return this.cachedPeers;
	}
}

function baseSpeedMulFromDiff(diff: 'easy' | 'normal' | 'pro'): number {
	return diff === 'pro' ? 19 : diff === 'normal' ? 15.5 : 12.5;
}
