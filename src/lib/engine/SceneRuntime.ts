import type { BotFaction, GravityMode, SpawnableEntityKind, WorldPresetId } from '../types.ts';
import type { BotSpawnSpec } from './ActorSkillKit.ts';
import type { BotAgent } from './AiBotManager.ts';
import type { CommandDefinition } from './CommandBus.ts';
import type { WorldRuleConfig } from './WorldRules.ts';

export interface SpawnEntityOptions {
	x?: number;
	y?: number;
	z?: number;
	yaw?: number;
	color?: string;
	remote?: boolean;
}

export interface SpawnEntityResult {
	ok: boolean;
	label: string;
	pos?: { x: number; y: number; z: number; yaw: number };
	error?: string;
}

/**
 * Universal 3D scene runtime contract implemented by every 3D world/arena/builder map.
 * Separates map geometry from WorldRuleConfig, ActorSkillKit, and AiBotManager so any map
 * can switch between peaceful Lobby, Disc Arena, Co-op, MotoArena, and Purge behaviors live.
 */
export interface SceneRuntime {
	readonly sceneId: string;
	readonly sceneLabel: string;
	getPlayerPosition(): { x: number; y: number; z: number; yaw: number };
	teleportToCoords(x: number, y: number, z: number): void;
	teleportToQuery?(query: string): string | null;
	setGravityMode(mode: GravityMode): void;
	setThemeColor(hex: string): void;
	setBuffMultipliers(speedMul: number, jumpMul: number): void;
	spawnEntity(kind: SpawnableEntityKind, opts?: SpawnEntityOptions): SpawnEntityResult;
	clearSpawnedEntities(): number;
	dismountVehicle?(): boolean;
	getRules(): WorldRuleConfig;
	applyRules(patch: Partial<WorldRuleConfig>): WorldRuleConfig;
	applyPreset(preset: WorldPresetId): WorldRuleConfig;
	spawnBot(spec: BotSpawnSpec): BotAgent;
	updateBot(nameOrId: string, patch: Partial<BotSpawnSpec>): BotAgent | null;
	removeBot(nameOrId: string): BotAgent | null;
	clearBots(faction?: BotFaction): number;
	listBots(): BotAgent[];
	setWeather?(mode: 'clear' | 'patch-rain' | 'ddos-storm' | 'auto'): string;
	getSceneCommands?(): CommandDefinition[];
	getSceneSummary(): string;
}
