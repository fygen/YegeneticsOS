import type {
	ArcadeDifficulty,
	GravityMode,
	PurgeCollapseStyle,
	PurgeVariant,
	WorldPresetId
} from '../types.ts';

export interface WorldRuleConfig {
	combat: boolean;
	pvp: boolean;
	discs: boolean;
	vehicles: boolean;
	trails: boolean;
	trailLifeSec: number;
	purge: boolean;
	purgeVariant: PurgeVariant;
	purgeCollapseStyle: PurgeCollapseStyle;
	purgeEndless: boolean;
	purgeHardcore: boolean;
	gravity: GravityMode;
	fog: number;
	energyDrain: number;
	botDifficulty: ArcadeDifficulty;
	desyncRespawnSec: number;
}

export const WORLD_PRESET_IDS: WorldPresetId[] = ['lobby', 'arena', 'coop', 'moto', 'purge', 'sandbox'];

export const WORLD_RULE_KEYS: Array<keyof WorldRuleConfig> = [
	'combat',
	'pvp',
	'discs',
	'vehicles',
	'trails',
	'trailLifeSec',
	'purge',
	'purgeVariant',
	'purgeCollapseStyle',
	'purgeEndless',
	'purgeHardcore',
	'gravity',
	'fog',
	'energyDrain',
	'botDifficulty',
	'desyncRespawnSec'
];

export const WORLD_PRESETS: Record<WorldPresetId, WorldRuleConfig> = {
	lobby: {
		combat: false,
		pvp: false,
		discs: true,
		vehicles: true,
		trails: false,
		trailLifeSec: 8,
		purge: false,
		purgeVariant: 'glitch',
		purgeCollapseStyle: 'both',
		purgeEndless: false,
		purgeHardcore: false,
		gravity: 'normal',
		fog: 0.017,
		energyDrain: 0.5,
		botDifficulty: 'normal',
		desyncRespawnSec: 2.8
	},
	arena: {
		combat: true,
		pvp: true,
		discs: true,
		vehicles: true,
		trails: false,
		trailLifeSec: 8,
		purge: false,
		purgeVariant: 'glitch',
		purgeCollapseStyle: 'both',
		purgeEndless: false,
		purgeHardcore: false,
		gravity: 'normal',
		fog: 0.016,
		energyDrain: 1.0,
		botDifficulty: 'normal',
		desyncRespawnSec: 2.8
	},
	coop: {
		combat: true,
		pvp: false,
		discs: true,
		vehicles: true,
		trails: false,
		trailLifeSec: 8,
		purge: false,
		purgeVariant: 'glitch',
		purgeCollapseStyle: 'both',
		purgeEndless: false,
		purgeHardcore: false,
		gravity: 'normal',
		fog: 0.016,
		energyDrain: 1.0,
		botDifficulty: 'normal',
		desyncRespawnSec: 2.8
	},
	moto: {
		combat: true,
		pvp: true,
		discs: true,
		vehicles: true,
		trails: true,
		trailLifeSec: 8,
		purge: false,
		purgeVariant: 'glitch',
		purgeCollapseStyle: 'both',
		purgeEndless: false,
		purgeHardcore: false,
		gravity: 'normal',
		fog: 0.014,
		energyDrain: 1.2,
		botDifficulty: 'normal',
		desyncRespawnSec: 2.5
	},
	purge: {
		combat: true,
		pvp: false,
		discs: true,
		vehicles: true,
		trails: false,
		trailLifeSec: 8,
		purge: true,
		purgeVariant: 'glitch',
		purgeCollapseStyle: 'both',
		purgeEndless: false,
		purgeHardcore: false,
		gravity: 'normal',
		fog: 0.028,
		energyDrain: 1.5,
		botDifficulty: 'pro',
		desyncRespawnSec: 2.2
	},
	sandbox: {
		combat: false,
		pvp: false,
		discs: true,
		vehicles: true,
		trails: false,
		trailLifeSec: 8,
		purge: false,
		purgeVariant: 'glitch',
		purgeCollapseStyle: 'both',
		purgeEndless: false,
		purgeHardcore: false,
		gravity: 'low',
		fog: 0.01,
		energyDrain: 0,
		botDifficulty: 'easy',
		desyncRespawnSec: 1.5
	}
};

export function createWorldRules(preset: WorldPresetId, overrides?: Partial<WorldRuleConfig>): WorldRuleConfig {
	const base = WORLD_PRESETS[preset] ?? WORLD_PRESETS.lobby;
	return { ...base, ...overrides };
}

function parseBoolFlag(raw: string): boolean | null {
	const low = raw.trim().toLowerCase();
	if (low === 'on' || low === 'true' || low === '1' || low === 'yes') return true;
	if (low === 'off' || low === 'false' || low === '0' || low === 'no') return false;
	return null;
}

export function parseRuleValue(
	rawKey: string,
	rawVal: string
): {
	ok: boolean;
	key?: keyof WorldRuleConfig;
	value?: WorldRuleConfig[keyof WorldRuleConfig];
	error?: string;
} {
	const keyMap: Record<string, keyof WorldRuleConfig> = {
		combat: 'combat',
		pvp: 'pvp',
		discs: 'discs',
		vehicles: 'vehicles',
		trails: 'trails',
		traillife: 'trailLifeSec',
		traillifesec: 'trailLifeSec',
		purge: 'purge',
		purgevariant: 'purgeVariant',
		variant: 'purgeVariant',
		collapse: 'purgeCollapseStyle',
		purgecollapsestyle: 'purgeCollapseStyle',
		endless: 'purgeEndless',
		purgeendless: 'purgeEndless',
		hardcore: 'purgeHardcore',
		purgehardcore: 'purgeHardcore',
		gravity: 'gravity',
		fog: 'fog',
		energydrain: 'energyDrain',
		energy_drain: 'energyDrain',
		botdifficulty: 'botDifficulty',
		difficulty: 'botDifficulty',
		desyncrespawnsec: 'desyncRespawnSec',
		respawn: 'desyncRespawnSec'
	};
	const key = keyMap[rawKey.trim().toLowerCase()];
	if (!key) {
		return { ok: false, error: `Unknown rule '${rawKey}'. Valid: ${WORLD_RULE_KEYS.join(', ')}` };
	}

	const lowVal = rawVal.trim().toLowerCase();
	if (
		key === 'combat' ||
		key === 'pvp' ||
		key === 'discs' ||
		key === 'vehicles' ||
		key === 'trails' ||
		key === 'purge' ||
		key === 'purgeEndless' ||
		key === 'purgeHardcore'
	) {
		const b = parseBoolFlag(lowVal);
		if (b === null) return { ok: false, error: `Rule '${key}' expects on | off` };
		return { ok: true, key, value: b };
	}

	if (key === 'purgeVariant') {
		if (lowVal === 'dino' || lowVal === 'dino-run') {
			return { ok: true, key, value: 'dino-run' };
		}
		if (lowVal !== 'glitch' && lowVal !== 'escape') {
			return { ok: false, error: `Rule 'purgeVariant' expects glitch | escape | dino-run` };
		}
		return { ok: true, key, value: lowVal };
	}

	if (key === 'purgeCollapseStyle') {
		if (lowVal !== 'ring' && lowVal !== 'sectors' && lowVal !== 'both') {
			return { ok: false, error: `Rule 'purgeCollapseStyle' expects ring | sectors | both` };
		}
		return { ok: true, key, value: lowVal };
	}

	if (key === 'gravity') {
		const g: GravityMode | null =
			lowVal === 'normal' || lowVal === '1'
				? 'normal'
				: lowVal === 'low'
					? 'low'
					: lowVal === 'zero' || lowVal === '0'
						? 'zero'
						: null;
		if (!g) return { ok: false, error: `Rule 'gravity' expects normal | low | zero` };
		return { ok: true, key, value: g };
	}

	if (key === 'botDifficulty') {
		if (lowVal !== 'easy' && lowVal !== 'normal' && lowVal !== 'pro') {
			return { ok: false, error: `Rule 'botDifficulty' expects easy | normal | pro` };
		}
		return { ok: true, key, value: lowVal };
	}

	const num = Number(rawVal);
	if (!Number.isFinite(num)) {
		return { ok: false, error: `Rule '${key}' expects a number.` };
	}
	if (key === 'trailLifeSec') {
		return { ok: true, key, value: Math.max(0, Math.min(60, Math.round(num))) };
	}
	if (key === 'fog') {
		return { ok: true, key, value: Math.max(0.004, Math.min(0.06, num)) };
	}
	if (key === 'energyDrain') {
		return { ok: true, key, value: Math.max(0, Math.min(3, num)) };
	}
	return { ok: true, key, value: Math.max(0.5, Math.min(10, num)) };
}

export function formatWorldRules(rules: WorldRuleConfig): string {
	return [
		`combat=${rules.combat ? 'ON' : 'OFF'} · pvp=${rules.pvp ? 'ON' : 'OFF'} · discs=${rules.discs ? 'ON' : 'OFF'} · vehicles=${rules.vehicles ? 'ON' : 'OFF'}`,
		`trails=${rules.trails ? 'ON' : 'OFF'} (${rules.trailLifeSec === 0 ? '∞' : `${rules.trailLifeSec}s`}) · purge=${rules.purge ? 'ON' : 'OFF'} (${rules.purgeVariant}/${rules.purgeCollapseStyle}) · gravity=${rules.gravity}`,
		`endless=${rules.purgeEndless ? 'ON' : 'OFF'} · hardcore=${rules.purgeHardcore ? 'ON' : 'OFF'} · fog=${rules.fog} · energyDrain=${rules.energyDrain} · difficulty=${rules.botDifficulty}`
	].join('\n');
}

export function getRuleTags(rules: WorldRuleConfig): string[] {
	const tags: string[] = [];
	if (rules.combat) {
		tags.push('COMBAT');
		tags.push(rules.pvp ? 'PVP' : 'CO-OP');
	}
	if (rules.trails) tags.push(rules.trailLifeSec === 0 ? 'TRAILS ∞' : 'TRAILS');
	if (rules.purge) {
		tags.push('PURGE');
		tags.push(rules.purgeVariant === 'dino-run' ? 'DINO-RUN' : rules.purgeVariant === 'escape' ? 'ESCAPE' : 'GLITCH');
		if (rules.purgeEndless) tags.push('ENDLESS');
		if (rules.purgeHardcore) tags.push('HARDCORE');
	}
	if (rules.gravity !== 'normal') tags.push(`GRAV:${rules.gravity.toUpperCase()}`);
	return tags;
}
