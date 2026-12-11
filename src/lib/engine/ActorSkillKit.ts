import type { BotFaction, SkillKitId } from '../types.ts';

export interface ActorSkillProfile {
	id: SkillKitId;
	label: string;
	color: string;
	speedMul: number;
	parryRadiusMul: number;
	throwCooldownMul: number;
	launchSpeedMul: number;
	energyRegenMul: number;
	autoInteract: boolean;
	skills: string[];
}

export const SKILL_KIT_IDS: SkillKitId[] = ['disc', 'blade', 'pulse', 'hacker'];
export const BOT_FACTIONS: BotFaction[] = ['enemy', 'friendly', 'companion', 'neutral'];

export const FACTION_COLORS: Record<BotFaction, string> = {
	enemy: '#ff3366',
	friendly: '#00ff9d',
	companion: '#00f0ff',
	neutral: '#ff9e00'
};

export const SKILL_KITS: Record<SkillKitId, ActorSkillProfile> = {
	disc: {
		id: 'disc',
		label: 'Neon Disc',
		color: '#00f0ff',
		speedMul: 1.0,
		parryRadiusMul: 1.0,
		throwCooldownMul: 1.0,
		launchSpeedMul: 1.0,
		energyRegenMul: 1.0,
		autoInteract: false,
		skills: ['curved-disc', 'parry', 'boomerang']
	},
	blade: {
		id: 'blade',
		label: 'Cyber Blade',
		color: '#ff9e00',
		speedMul: 1.15,
		parryRadiusMul: 1.35,
		throwCooldownMul: 1.1,
		launchSpeedMul: 0.95,
		energyRegenMul: 1.0,
		autoInteract: false,
		skills: ['neon-slash', 'wide-parry', 'dash']
	},
	pulse: {
		id: 'pulse',
		label: 'Pulse Striker',
		color: '#b44cff',
		speedMul: 1.0,
		parryRadiusMul: 0.95,
		throwCooldownMul: 0.72,
		launchSpeedMul: 1.18,
		energyRegenMul: 0.9,
		autoInteract: false,
		skills: ['rapid-disc', 'high-velocity']
	},
	hacker: {
		id: 'hacker',
		label: 'Grid Hacker',
		color: '#00ff9d',
		speedMul: 1.05,
		parryRadiusMul: 1.05,
		throwCooldownMul: 1.15,
		launchSpeedMul: 0.95,
		energyRegenMul: 1.5,
		autoInteract: true,
		skills: ['auto-node', 'hack-door', 'overcharge']
	}
};

export interface BotSpawnSpec {
	id?: string;
	name?: string;
	faction?: BotFaction;
	kit?: SkillKitId;
	immortal?: boolean;
	autoTask?: boolean;
	ownerId?: string;
	ownerName?: string;
	x?: number;
	y?: number;
	z?: number;
	color?: string;
	maxHp?: number;
	spawnerId?: string;
}

export function isValidSkillKit(raw: string): raw is SkillKitId {
	const low = raw.toLowerCase();
	return low === 'disc' || low === 'blade' || low === 'pulse' || low === 'hacker';
}

export function isValidFaction(raw: string): raw is BotFaction {
	const low = raw.toLowerCase();
	return low === 'enemy' || low === 'friendly' || low === 'companion' || low === 'neutral';
}

export function getSkillKit(id: string): ActorSkillProfile {
	const low = id.toLowerCase();
	return isValidSkillKit(low) ? SKILL_KITS[low] : SKILL_KITS.disc;
}
