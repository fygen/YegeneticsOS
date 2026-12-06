import { soundEngine } from '$lib/audio/SoundEngine';
import { hashAdminCode, verifyAdminCode } from '$lib/net/AdminAuth';
import { networkManager } from '$lib/net/NetworkManager';
import { createStarterMap, mapSlotStore, type StarterTemplateKind } from './MapSlotStore';
import { appState, THEME_HEX } from '$lib/stores/appState.svelte';
import { withBase } from '$lib/utils/markdown';
import type {
	AdminBuffKey,
	BotFaction,
	GravityMode,
	QualityLevel,
	SkillKitId,
	SpawnableEntityKind,
	ThemePreset,
	WorldPresetId
} from '$lib/types';
import {
	BOT_FACTIONS,
	isValidFaction,
	isValidSkillKit,
	SKILL_KIT_IDS,
	SKILL_KITS,
	type BotSpawnSpec
} from './ActorSkillKit';
import { CommandBus, type CommandDefinition, type CommandHost } from './CommandBus';
import {
	formatWorldRules,
	parseRuleValue,
	WORLD_PRESET_IDS,
	WORLD_RULE_KEYS,
	type WorldRuleConfig
} from './WorldRules';

const THEME_PRESETS: ThemePreset[] = ['cyan', 'amber', 'violet', 'red', 'emerald'];
const SPAWN_KINDS: SpawnableEntityKind[] = ['cycle', 'copter', 'energy-node', 'cube', 'pillar', 'ramp', 'jump-pad'];

const appCommandHost: CommandHost = {
	getRole: () => appState.effectiveRole,
	isAdmin: () => appState.isAdmin,
	hasGrantedCommand: (name: string) => appState.hasGrantedCommand(name),
	grantCommand: (name: string) => appState.grantCommand(name),
	revokeCommand: (name: string) => appState.revokeCommand(name),
	revokeAllGrantedCommands: () => appState.revokeAllGrantedCommands(),
	getGrantedCommands: () => appState.grantedCommands,
	spendCredits: (cost: number) => appState.spendCredits(cost),
	canUseFreeCommands: () => appState.canUseFreeCommands(),
	getCredits: () => appState.vitals.credits,
	getLocalNickname: () => appState.netNickname,
	getPeerNicknames: () => networkManager.getSnapshot().peers.map((p) => p.name),
	broadcastRemoteCommand: (target: string, rawCommand: string) => {
		networkManager.broadcastRemoteCommand(target, rawCommand);
	},
	showToast: (msg: string, ms?: number) => {
		appState.showToast(msg, ms);
	}
};

export const commandBus = new CommandBus(appCommandHost);

function normalizeSpawnKind(raw: string): SpawnableEntityKind | null {
	const k = raw.toLowerCase();
	if (k === 'cycle' || k === 'motor') return 'cycle';
	if (k === 'copter' || k === 'heli' || k === 'helicopter' || k === 'neocopter') return 'copter';
	if (k === 'energy-node' || k === 'node' || k === 'energy') return 'energy-node';
	if (k === 'cube' || k === 'box' || k === 'block') return 'cube';
	if (k === 'pillar' || k === 'column') return 'pillar';
	if (k === 'ramp' || k === 'stairs') return 'ramp';
	if (k === 'jump-pad' || k === 'jumppad' || k === 'pad') return 'jump-pad';
	return null;
}

function parseGravity(raw: string): GravityMode | null {
	const k = raw.toLowerCase();
	if (k === 'normal' || k === '1') return 'normal';
	if (k === 'low') return 'low';
	if (k === 'zero' || k === '0') return 'zero';
	return null;
}

function syncSceneMultipliers() {
	const s = commandBus.getActiveScene();
	if (s) {
		s.setBuffMultipliers(appState.effectiveSpeedMul, appState.effectiveJumpMul);
	}
}

function parseBotSpawnArgs(args: string[]): BotSpawnSpec {
	const spec: BotSpawnSpec = {};
	for (const tok of args) {
		const eqIdx = tok.indexOf('=');
		if (eqIdx > 0) {
			const k = tok.slice(0, eqIdx).toLowerCase();
			const v = tok.slice(eqIdx + 1);
			if (k === 'kit' && isValidSkillKit(v)) spec.kit = v;
			else if (k === 'faction' && isValidFaction(v)) spec.faction = v;
			else if (k === 'immortal') spec.immortal = v.toLowerCase() !== 'off' && v.toLowerCase() !== 'false' && v !== '0';
			else if (k === 'autotask' || k === 'auto') spec.autoTask = v.toLowerCase() !== 'off' && v.toLowerCase() !== 'false' && v !== '0';
			else if (k === 'name' && v.trim()) spec.name = v.trim();
			continue;
		}
		if (!spec.faction && isValidFaction(tok)) {
			spec.faction = tok.toLowerCase() as BotFaction;
		} else if (!spec.kit && isValidSkillKit(tok)) {
			spec.kit = tok.toLowerCase() as SkillKitId;
		} else if (!spec.name && tok.trim()) {
			spec.name = tok.trim();
		}
	}
	return spec;
}

const coreDefinitions: CommandDefinition[] = [
	{
		name: 'help',
		aliases: ['?'],
		usage: 'help',
		description: 'Show commands for current role & active 3D map',
		minRole: 'user',
		remoteAllowed: false,
		handler: (ctx) => {
			const vis = ctx.bus.getVisibleCommands();
			const lines: string[] = [];
			lines.push(`Commands (${appState.effectiveRole.toUpperCase()} · ${ctx.scene?.sceneLabel || appState.mode.toUpperCase()}):`);
			for (const c of vis.core) {
				const cost = c.creditCost ? ` [${c.creditCost} CR]` : '';
				lines.push(`  ${c.usage.padEnd(28)} ${c.description}${cost}`);
			}
			if (vis.scene.length > 0 && ctx.scene) {
				lines.push('', `[SCENE: ${ctx.scene.sceneLabel.toUpperCase()}]`);
				for (const c of vis.scene) {
					lines.push(`  ${c.usage.padEnd(28)} ${c.description}`);
				}
			}
			if (vis.granted.length > 0) {
				lines.push('', `[GRANTED]: ${vis.granted.join(', ')}`);
			}
			if (vis.admin.length > 0) {
				lines.push('', '[ADMIN COMMANDS]');
				for (const c of vis.admin) {
					lines.push(`  ${c.usage.padEnd(28)} ${c.description}`);
				}
			}
			lines.push(
				'',
				`Tips: Tab = autocomplete · a ; b = chain${appState.isAdmin ? ' · @all <cmd> / @<nick> <cmd> = remote execute' : ''}`
			);
			return { ok: true, output: lines.join('\n') };
		}
	},
	{
		name: 'clear',
		aliases: ['cls'],
		usage: 'clear',
		description: 'Clear terminal output',
		minRole: 'user',
		remoteAllowed: false,
		handler: () => ({ ok: true, clearTerminal: true })
	},
	{
		name: 'whoami',
		usage: 'whoami',
		description: 'Profile summary',
		minRole: 'user',
		remoteAllowed: false,
		handler: () => {
			const p = appState.localeBundle.profile;
			return { ok: true, output: `${p.name}\n${p.headline}\n${p.location} · ${p.email}` };
		}
	},
	{
		name: 'skills',
		usage: 'skills',
		description: 'List technical skills',
		minRole: 'user',
		remoteAllowed: false,
		handler: () => ({
			ok: true,
			output: appState.localeBundle.profile.skills.map((s) => `• ${s.label}: ${s.details}`).join('\n')
		})
	},
	{
		name: 'stats',
		usage: 'stats',
		description: 'Show HP, Energy, Credits, Role & Buffs',
		minRole: 'user',
		remoteAllowed: false,
		handler: (ctx) => {
			const activeBuffs = [
				appState.godMode ? 'GOD' : '',
				appState.buffs.speedBoost ? 'SPEED' : '',
				appState.buffs.superJump ? 'JUMP' : '',
				appState.buffs.infiniteEnergy ? 'INF-ENERGY' : '',
				appState.buffs.vipConsole ? 'VIP' : ''
			]
				.filter(Boolean)
				.join(', ');
			const granted = appState.grantedCommands.length ? ` · Granted: [${appState.grantedCommands.join(', ')}]` : '';
			return {
				ok: true,
				output: `HP: ${Math.round(appState.vitals.hp)}/${appState.vitals.maxHp} · Energy: ${Math.round(appState.vitals.energy)}/${appState.vitals.maxEnergy} · Credits: ${appState.vitals.credits}\nRole: ${appState.effectiveRole.toUpperCase()} · Scene: ${ctx.scene?.sceneLabel || appState.mode.toUpperCase()} · Buffs: ${activeBuffs || 'none'}${granted}`
			};
		}
	},
	{
		name: 'scene',
		usage: 'scene',
		description: 'Show active 3D map coordinates & runtime state',
		minRole: 'user',
		remoteAllowed: false,
		handler: (ctx) => {
			if (!ctx.scene) {
				return { ok: true, output: `Active view: ${appState.mode.toUpperCase()} (no active 3D SceneRuntime)` };
			}
			return { ok: true, output: ctx.scene.getSceneSummary() };
		}
	},
	{
		name: 'peers',
		usage: 'peers',
		description: 'List connected P2P players',
		minRole: 'user',
		remoteAllowed: false,
		handler: () => {
			const snap = networkManager.getSnapshot();
			if (snap.peers.length === 0) {
				return { ok: true, output: `Mode: ${snap.mode} · No remote peers connected.` };
			}
			const rows = snap.peers.map(
				(p) => `• ${p.name} [${p.scene}] ping=${p.pingMs}ms pos=(${p.x.toFixed(1)}, ${p.z.toFixed(1)})`
			);
			return { ok: true, output: `Room: ${snap.roomLabel || snap.mode} (${snap.peers.length} peers)\n${rows.join('\n')}` };
		}
	},
	{
		name: 'tp',
		aliases: ['goto'],
		usage: 'tp <x z | x y z | keyword>',
		description: 'Teleport in any active 3D map',
		minRole: 'user',
		remoteAllowed: true,
		completions: ({ args }) => (args.length === 0 ? ['start', '0 0', '0 6 0', 'vertibird', 'kuka'] : []),
		handler: (ctx) => {
			if (!ctx.scene) {
				appState.mode = '3d';
				return { ok: true, output: 'Switching to 3D Lobby... Run tp again once loaded.' };
			}
			if (ctx.args.length >= 2) {
				const n0 = Number(ctx.args[0]);
				const n1 = Number(ctx.args[1]);
				const n2 = ctx.args.length >= 3 ? Number(ctx.args[2]) : NaN;
				if (Number.isFinite(n0) && Number.isFinite(n1)) {
					if (ctx.args.length >= 3 && Number.isFinite(n2)) {
						ctx.scene.teleportToCoords(n0, n1, n2);
						return { ok: true, output: `Teleported -> (${n0.toFixed(1)}, ${n1.toFixed(1)}, ${n2.toFixed(1)})` };
					}
					ctx.scene.teleportToCoords(n0, 1.75, n1);
					return { ok: true, output: `Teleported -> (${n0.toFixed(1)}, 1.8, ${n1.toFixed(1)})` };
				}
			}
			if (ctx.scene.teleportToQuery) {
				const matched = ctx.scene.teleportToQuery(ctx.rawArg || 'start');
				if (matched) return { ok: true, output: `Teleported -> ${matched}` };
				return { ok: false, error: `No target matched '${ctx.rawArg}'.` };
			}
			return { ok: false, error: 'Usage: tp <x> <z> or tp <x> <y> <z>' };
		}
	},
	{
		name: 'summon',
		usage: 'summon [nick|all]',
		description: 'Pull peer(s) to your coordinates in current map',
		minRole: 'admin',
		remoteAllowed: false,
		completions: ({ host }) => ['all', ...host.getPeerNicknames()],
		handler: (ctx) => {
			const target = ctx.args[0] || 'all';
			const pos = ctx.scene?.getPlayerPosition() || { x: 0, y: 1.75, z: 6, yaw: 0 };
			const cmdStr = `tp ${pos.x.toFixed(2)} ${pos.y.toFixed(2)} ${(pos.z + 2.2).toFixed(2)}`;
			ctx.host.broadcastRemoteCommand(target, cmdStr);
			return { ok: true, output: `Summoned '${target}' -> (${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}, ${(pos.z + 2.2).toFixed(1)})` };
		}
	},
	{
		name: 'spawn',
		usage: 'spawn <bot|cycle|cube|pillar|ramp|jump-pad|energy-node>',
		description: 'Spawn AI/companion bot, vehicle, or prop in ANY 3D map',
		minRole: 'user',
		creditCost: 10,
		remoteAllowed: true,
		completions: ({ args }) => {
			if (args.length === 0) return ['bot', ...SPAWN_KINDS];
			if (args[0].toLowerCase() === 'bot') {
				return [...BOT_FACTIONS, 'kit=disc', 'kit=blade', 'kit=pulse', 'kit=hacker', 'immortal=on', 'autotask=on'];
			}
			return [];
		},
		handler: (ctx) => {
			if (!ctx.scene) {
				return { ok: false, error: 'Switch to a 3D map (Lobby or 3D Arena) first.' };
			}
			const firstArg = (ctx.args[0] || '').toLowerCase();
			if (firstArg === 'bot') {
				const spec = parseBotSpawnArgs(ctx.args.slice(1));
				const botCost = spec.faction === 'companion' ? 20 : 15;
				if (!ctx.chargeCredits(botCost)) {
					return { ok: false, error: `Need ${botCost} CR (you have ${ctx.host.getCredits()} CR).` };
				}
				const bot = ctx.scene.spawnBot(spec);
				if (!ctx.isRemote && appState.isAdmin) {
					networkManager.broadcastBotSync({
						sceneId: ctx.scene.sceneId,
						action: 'spawn',
						name: bot.name,
						faction: bot.faction,
						kit: bot.kit,
						immortal: bot.immortal,
						autoTask: bot.autoTask,
						x: bot.x,
						y: bot.y,
						z: bot.z,
						color: bot.color
					});
				}
				return {
					ok: true,
					output: `Spawned bot ${bot.name} [${bot.faction.toUpperCase()} · ${bot.kit}${bot.immortal ? ' · IMMORTAL' : ''}${bot.autoTask ? ' · AUTO' : ''}] in ${ctx.scene.sceneLabel}.`
				};
			}

			const kind = normalizeSpawnKind(firstArg);
			if (!kind) {
				return { ok: false, error: `Usage: spawn bot [faction] [name] [kit=...] | spawn ${SPAWN_KINDS.join(' | ')}` };
			}
			const cost = kind === 'copter' ? 40 : kind === 'cycle' ? 30 : 10;
			if (!ctx.chargeCredits(cost)) {
				return { ok: false, error: `Need ${cost} CR (you have ${ctx.host.getCredits()} CR). Collect Energy Nodes!` };
			}
			const res = ctx.scene.spawnEntity(kind, {
				color: appState.netColor || '#00f0ff',
				remote: ctx.isRemote
			});
			if (!res.ok) {
				return { ok: false, error: res.error || `Failed to spawn ${kind}.` };
			}
			if (!ctx.isRemote && appState.isAdmin && res.pos) {
				networkManager.broadcastEntitySpawn({
					sceneId: ctx.scene.sceneId,
					action: 'spawn',
					entityKind: kind,
					x: res.pos.x,
					y: res.pos.y,
					z: res.pos.z,
					yaw: res.pos.yaw,
					color: appState.netColor || '#00f0ff'
				});
			}
			const costLabel = ctx.isRemote || ctx.host.canUseFreeCommands() ? 'FREE' : `-${cost} CR`;
			return { ok: true, output: `Spawned ${res.label} (${costLabel}) in ${ctx.scene.sceneLabel}.` };
		}
	},
	{
		name: 'rules',
		usage: 'rules',
		description: 'Show active map WorldRuleConfig attributes',
		minRole: 'user',
		remoteAllowed: false,
		handler: (ctx) => {
			if (!ctx.scene) return { ok: false, error: 'Switch to a 3D map first.' };
			return { ok: true, output: `[${ctx.scene.sceneLabel} Rules]\n${formatWorldRules(ctx.scene.getRules())}` };
		}
	},
	{
		name: 'rule',
		usage: 'rule <key> <value>',
		description: 'Mutate any map attribute live (combat, pvp, trails, purge, fog, gravity...)',
		minRole: 'admin',
		remoteAllowed: true,
		completions: ({ args }) => {
			if (args.length === 0) return [...WORLD_RULE_KEYS];
			const k = args[0].toLowerCase();
			if (k === 'gravity') return ['normal', 'low', 'zero'];
			if (k === 'botdifficulty' || k === 'difficulty') return ['easy', 'normal', 'pro'];
			if (k === 'fog') return ['0.008', '0.017', '0.03'];
			return ['on', 'off'];
		},
		handler: (ctx) => {
			if (!ctx.scene) return { ok: false, error: 'Switch to a 3D map first.' };
			const keyRaw = ctx.args[0] || '';
			const valRaw = ctx.args[1] || '';
			if (!keyRaw || !valRaw) {
				return { ok: false, error: `Usage: rule <${WORLD_RULE_KEYS.join('|')}> <value>` };
			}
			const parsed = parseRuleValue(keyRaw, valRaw);
			if (!parsed.ok || !parsed.key) {
				return { ok: false, error: parsed.error || 'Invalid rule.' };
			}
			const updated = ctx.scene.applyRules({ [parsed.key]: parsed.value } as Partial<WorldRuleConfig>);
			if (!ctx.isRemote && appState.isAdmin) {
				networkManager.broadcastWorldRule({
					sceneId: ctx.scene.sceneId,
					patch: { [parsed.key]: parsed.value as string | number | boolean }
				});
			}
			return {
				ok: true,
				output: `${ctx.scene.sceneLabel} rule '${parsed.key}' -> ${String(updated[parsed.key])}`
			};
		}
	},
	{
		name: 'preset',
		usage: 'preset <lobby|arena|coop|moto|purge|sandbox>',
		description: 'Apply full mode preset to active 3D map',
		minRole: 'admin',
		remoteAllowed: true,
		completions: () => [...WORLD_PRESET_IDS],
		handler: (ctx) => {
			if (!ctx.scene) return { ok: false, error: 'Switch to a 3D map first.' };
			const id = (ctx.args[0] || '').toLowerCase() as WorldPresetId;
			if (!WORLD_PRESET_IDS.includes(id)) {
				return { ok: false, error: `Usage: preset ${WORLD_PRESET_IDS.join(' | ')}` };
			}
			const rules = ctx.scene.applyPreset(id);
			if (!ctx.isRemote && appState.isAdmin) {
				networkManager.broadcastWorldRule({ sceneId: ctx.scene.sceneId, preset: id });
			}
			return { ok: true, output: `Preset '${id}' applied to ${ctx.scene.sceneLabel}.\n${formatWorldRules(rules)}` };
		}
	},
	{
		name: 'kit',
		usage: 'kit <disc|blade|pulse|hacker>',
		description: 'Select shared actor skill kit',
		minRole: 'user',
		remoteAllowed: true,
		completions: () => [...SKILL_KIT_IDS],
		handler: (ctx) => {
			const raw = (ctx.args[0] || '').toLowerCase();
			if (!isValidSkillKit(raw)) {
				return { ok: false, error: `Usage: kit ${SKILL_KIT_IDS.join(' | ')}` };
			}
			appState.setPlayerKit(raw);
			syncSceneMultipliers();
			const prof = SKILL_KITS[raw];
			return {
				ok: true,
				output: `Skill Kit -> ${prof.label} [${prof.skills.join(', ')}] (spd=${prof.speedMul}x, parry=${prof.parryRadiusMul}x)`
			};
		}
	},
	{
		name: 'bots',
		usage: 'bots',
		description: 'List named AI / companion bots in active map',
		minRole: 'user',
		remoteAllowed: false,
		handler: (ctx) => {
			if (!ctx.scene) return { ok: false, error: 'Switch to a 3D map first.' };
			const list = ctx.scene.listBots();
			if (list.length === 0) return { ok: true, output: `No bots in ${ctx.scene.sceneLabel}. Try: spawn bot enemy Ares` };
			const rows = list.map(
				(b) =>
					`• ${b.name} [${b.faction.toUpperCase()} · ${b.kit}${b.immortal ? ' · IMMORTAL' : ''}${b.autoTask ? ' · AUTO' : ''}] K/D=${b.score}/${b.deaths} ${b.desyncTimer > 0 ? '(DE-SYNCED)' : '(ACTIVE)'}`
			);
			return { ok: true, output: `Bots (${list.length}):\n${rows.join('\n')}` };
		}
	},
	{
		name: 'bot',
		usage: 'bot <set|remove|clear|reset> ...',
		description: 'Manage or modify AI / companion bots dynamically',
		minRole: 'admin',
		remoteAllowed: true,
		completions: ({ args, scene }) => {
			if (args.length === 0) return ['set', 'remove', 'clear', 'reset', 'off', 'on'];
			const sub = args[0].toLowerCase();
			const names = scene?.listBots().map((b) => b.name) ?? [];
			if ((sub === 'set' || sub === 'remove') && args.length === 1) return names;
			if (sub === 'set' && args.length === 2) return ['faction', 'kit', 'immortal', 'autotask', 'name'];
			if (sub === 'set' && args.length === 3) {
				const prop = args[2].toLowerCase();
				if (prop === 'faction') return [...BOT_FACTIONS];
				if (prop === 'kit') return [...SKILL_KIT_IDS];
				if (prop === 'immortal' || prop === 'autotask') return ['on', 'off'];
			}
			if (sub === 'clear' && args.length === 1) return [...BOT_FACTIONS];
			return [];
		},
		handler: (ctx) => {
			if (!ctx.scene) return { ok: false, error: 'Switch to a 3D map first.' };
			const sub = (ctx.args[0] || '').toLowerCase();
			if (sub === 'off' || sub === 'clear') {
				const fac = ctx.args[1] && isValidFaction(ctx.args[1]) ? (ctx.args[1].toLowerCase() as BotFaction) : undefined;
				const count = ctx.scene.clearBots(fac);
				if (!ctx.isRemote && appState.isAdmin) {
					networkManager.broadcastBotSync({ sceneId: ctx.scene.sceneId, action: 'clear', faction: fac });
				}
				return { ok: true, output: `Cleared ${count} bot(s) in ${ctx.scene.sceneLabel}.` };
			}
			if (sub === 'on') {
				const bot = ctx.scene.spawnBot({ faction: 'enemy', kit: 'disc' });
				if (!ctx.isRemote && appState.isAdmin) {
					networkManager.broadcastBotSync({
						sceneId: ctx.scene.sceneId,
						action: 'spawn',
						name: bot.name,
						faction: bot.faction,
						kit: bot.kit,
						x: bot.x,
						y: bot.y,
						z: bot.z,
						color: bot.color
					});
				}
				return { ok: true, output: `Spawned bot ${bot.name} in ${ctx.scene.sceneLabel}.` };
			}
			if (sub === 'reset') {
				const bots = ctx.scene.listBots();
				for (const b of bots) {
					b.score = 0;
					b.deaths = 0;
					b.desyncTimer = 0;
				}
				return { ok: true, output: `Reset ${bots.length} bot(s).` };
			}
			if (sub === 'remove') {
				const name = ctx.args[1] || '';
				const removed = ctx.scene.removeBot(name);
				if (!removed) return { ok: false, error: `Bot '${name}' not found.` };
				if (!ctx.isRemote && appState.isAdmin) {
					networkManager.broadcastBotSync({ sceneId: ctx.scene.sceneId, action: 'remove', name: removed.name });
				}
				return { ok: true, output: `Removed bot ${removed.name}.` };
			}
			if (sub === 'set') {
				const name = ctx.args[1] || '';
				const prop = (ctx.args[2] || '').toLowerCase();
				const val = ctx.args[3] || '';
				if (!name || !prop || !val) {
					return { ok: false, error: 'Usage: bot set <name> <faction|kit|immortal|autotask|name> <val>' };
				}
				const patch: BotSpawnSpec = {};
				if (prop === 'faction' && isValidFaction(val)) patch.faction = val.toLowerCase() as BotFaction;
				else if (prop === 'kit' && isValidSkillKit(val)) patch.kit = val.toLowerCase() as typeof patch.kit;
				else if (prop === 'immortal') patch.immortal = val.toLowerCase() !== 'off' && val.toLowerCase() !== 'false';
				else if (prop === 'autotask' || prop === 'auto') patch.autoTask = val.toLowerCase() !== 'off' && val.toLowerCase() !== 'false';
				else if (prop === 'name') patch.name = val;
				else return { ok: false, error: `Invalid property/value '${prop}=${val}'.` };

				const updated = ctx.scene.updateBot(name, patch);
				if (!updated) return { ok: false, error: `Bot '${name}' not found.` };
				if (!ctx.isRemote && appState.isAdmin) {
					networkManager.broadcastBotSync({
						sceneId: ctx.scene.sceneId,
						action: 'update',
						name: updated.name,
						faction: updated.faction,
						kit: updated.kit,
						immortal: updated.immortal,
						autoTask: updated.autoTask
					});
				}
				return { ok: true, output: `Updated bot ${updated.name} -> [${updated.faction} · ${updated.kit}${updated.immortal ? ' · IMMORTAL' : ''}]` };
			}
			return { ok: false, error: 'Usage: bot <set|remove|clear|reset|on|off> ...' };
		}
	},
	{
		name: 'clear-spawns',
		aliases: ['despawn'],
		usage: 'clear-spawns',
		description: 'Remove dynamically spawned vehicles & props in current map',
		minRole: 'admin',
		remoteAllowed: true,
		handler: (ctx) => {
			if (!ctx.scene) {
				return { ok: false, error: 'No active 3D map.' };
			}
			const removed = ctx.scene.clearSpawnedEntities();
			if (!ctx.isRemote && appState.isAdmin) {
				networkManager.broadcastEntitySpawn({
					sceneId: ctx.scene.sceneId,
					action: 'clear'
				});
			}
			return { ok: true, output: `Cleared ${removed} spawned entities in ${ctx.scene.sceneLabel}.` };
		}
	},
	{
		name: 'dismount',
		usage: 'dismount',
		description: 'Exit active Neon Motor',
		minRole: 'user',
		remoteAllowed: true,
		handler: (ctx) => {
			const exited = ctx.scene?.dismountVehicle?.() ?? false;
			return { ok: true, output: exited ? 'Dismounted from vehicle.' : 'Not riding a vehicle.' };
		}
	},
	{
		name: 'gravity',
		usage: 'gravity <normal|low|zero>',
		description: 'Set gravity in current scene (1 / 0 shortcuts)',
		minRole: 'user',
		remoteAllowed: true,
		completions: () => ['normal', 'low', 'zero'],
		handler: (ctx) => {
			const mode = parseGravity(ctx.args[0] || '');
			if (!mode) {
				return { ok: false, error: 'Usage: gravity normal | low | zero (or 1 / 0)' };
			}
			appState.setGravity(mode);
			ctx.scene?.setGravityMode(mode);
			return { ok: true, output: `Gravity -> ${mode.toUpperCase()}` };
		}
	},
	{
		name: 'theme',
		usage: 'theme <cyan|amber|violet|red|emerald>',
		description: 'Switch neon theme color',
		minRole: 'user',
		remoteAllowed: true,
		completions: () => [...THEME_PRESETS],
		handler: (ctx) => {
			const preset = (ctx.args[0] || '').toLowerCase() as ThemePreset;
			if (!THEME_PRESETS.includes(preset)) {
				return { ok: false, error: `Usage: theme ${THEME_PRESETS.join(' | ')}` };
			}
			appState.setTheme(preset);
			ctx.scene?.setThemeColor(THEME_HEX[preset]);
			return { ok: true, output: `Theme -> ${preset}` };
		}
	},
	{
		name: 'speed',
		usage: 'speed <0.5..3.5 | reset>',
		description: 'Override movement/motor speed multiplier',
		minRole: 'vip',
		remoteAllowed: true,
		completions: () => ['1', '1.5', '2', '2.5', 'reset'],
		handler: (ctx) => {
			const raw = (ctx.args[0] || '').toLowerCase();
			if (!raw) return { ok: false, error: 'Usage: speed <0.5..3.5 | reset>' };
			if (raw === 'reset') {
				appState.speedMultiplierOverride = null;
				syncSceneMultipliers();
				return { ok: true, output: `Speed multiplier reset -> ${appState.effectiveSpeedMul.toFixed(2)}x` };
			}
			const val = Number(raw);
			if (!Number.isFinite(val)) return { ok: false, error: 'Invalid speed number.' };
			const clamped = Math.max(0.5, Math.min(3.5, val));
			appState.speedMultiplierOverride = clamped;
			syncSceneMultipliers();
			return { ok: true, output: `Speed multiplier -> ${clamped.toFixed(2)}x` };
		}
	},
	{
		name: 'jump',
		usage: 'jump <0.5..3.0 | reset>',
		description: 'Override jump/impulse multiplier',
		minRole: 'vip',
		remoteAllowed: true,
		completions: () => ['1', '1.5', '2', 'reset'],
		handler: (ctx) => {
			const raw = (ctx.args[0] || '').toLowerCase();
			if (!raw) return { ok: false, error: 'Usage: jump <0.5..3.0 | reset>' };
			if (raw === 'reset') {
				appState.jumpMultiplierOverride = null;
				syncSceneMultipliers();
				return { ok: true, output: `Jump multiplier reset -> ${appState.effectiveJumpMul.toFixed(2)}x` };
			}
			const val = Number(raw);
			if (!Number.isFinite(val)) return { ok: false, error: 'Invalid jump number.' };
			const clamped = Math.max(0.5, Math.min(3.0, val));
			appState.jumpMultiplierOverride = clamped;
			syncSceneMultipliers();
			return { ok: true, output: `Jump multiplier -> ${clamped.toFixed(2)}x` };
		}
	},
	{
		name: 'god',
		usage: 'god [on|off]',
		description: 'Toggle invulnerability & infinite energy',
		minRole: 'admin',
		remoteAllowed: true,
		completions: () => ['on', 'off'],
		handler: (ctx) => {
			const arg = (ctx.args[0] || '').toLowerCase();
			const next = arg === 'on' ? true : arg === 'off' ? false : !appState.godMode;
			appState.godMode = next;
			if (next) {
				appState.heal(100);
				appState.addEnergy(100);
				soundEngine.playAdminChime();
			}
			return { ok: true, output: `GOD MODE -> ${next ? 'ON' : 'OFF'}` };
		}
	},
	{
		name: 'heal',
		usage: 'heal',
		description: 'Restore HP to max',
		minRole: 'user',
		creditCost: 15,
		remoteAllowed: true,
		handler: (ctx) => {
			if (!ctx.chargeCredits(15)) {
				return { ok: false, error: `Need 15 CR (you have ${ctx.host.getCredits()}).` };
			}
			appState.heal(100);
			soundEngine.playEnergyPickup();
			return { ok: true, output: `HP restored to ${appState.vitals.maxHp}.` };
		}
	},
	{
		name: 'energy',
		usage: 'energy',
		description: 'Restore Energy to max',
		minRole: 'user',
		creditCost: 15,
		remoteAllowed: true,
		handler: (ctx) => {
			if (!ctx.chargeCredits(15)) {
				return { ok: false, error: `Need 15 CR (you have ${ctx.host.getCredits()}).` };
			}
			appState.addEnergy(100);
			soundEngine.playEnergyPickup();
			return { ok: true, output: `Energy restored to ${appState.vitals.maxEnergy}.` };
		}
	},
	{
		name: 'gift',
		usage: 'gift [credits]',
		description: 'Grant credits & refill energy',
		minRole: 'admin',
		remoteAllowed: true,
		completions: () => ['100', '250', '500'],
		handler: (ctx) => {
			const amt = Math.max(10, Math.min(5000, Number(ctx.args[0]) || 100));
			appState.addCredits(amt);
			appState.addEnergy(100);
			soundEngine.playEnergyPickup();
			return { ok: true, output: `+${amt} CR & full Energy granted.` };
		}
	},
	{
		name: 'say',
		usage: 'say <message>',
		description: 'Broadcast announcement banner',
		minRole: 'admin',
		remoteAllowed: true,
		handler: (ctx) => {
			if (!ctx.rawArg) return { ok: false, error: 'Usage: say <message>' };
			soundEngine.playAdminChime();
			appState.showToast(`[ADMIN ${ctx.fromName}] ${ctx.rawArg}`, 4200);
			if (!ctx.isRemote) {
				ctx.host.broadcastRemoteCommand('all', `say ${ctx.rawArg}`);
			}
			return { ok: true, output: `Banner sent: ${ctx.rawArg}` };
		}
	},
	{
		name: 'allow',
		usage: 'allow <command>',
		description: 'Grant single command privilege (combine with @nick)',
		minRole: 'admin',
		remoteAllowed: true,
		completions: ({ host }) => commandBus.getAllCommandNames(false).filter((n) => !host.getGrantedCommands().includes(n)),
		handler: (ctx) => {
			const targetCmd = (ctx.args[0] || '').toLowerCase();
			if (!targetCmd) return { ok: false, error: 'Usage: allow <command> (or @Ali allow spawn)' };
			const def = ctx.bus.resolveCommand(targetCmd);
			if (!def || def.hidden) return { ok: false, error: `Unknown command '${targetCmd}'.` };
			ctx.host.grantCommand(def.name);
			soundEngine.playAdminChime();
			return { ok: true, output: `Command '${def.name}' allowed for ${appState.netNickname}.` };
		}
	},
	{
		name: 'revoke',
		usage: 'revoke <all | command>',
		description: 'Revoke granted command or all buffs',
		minRole: 'admin',
		remoteAllowed: true,
		completions: () => ['all', ...commandBus.getAllCommandNames(false)],
		handler: (ctx) => {
			const arg = (ctx.args[0] || 'all').toLowerCase();
			if (arg === 'all') {
				appState.clearBuffs();
				syncSceneMultipliers();
				return { ok: true, output: 'All buffs, overrides & granted commands revoked.' };
			}
			const def = ctx.bus.resolveCommand(arg);
			const key = def ? def.name : arg;
			ctx.host.revokeCommand(key);
			return { ok: true, output: `Revoked permission for '${key}'.` };
		}
	},
	{
		name: 'role',
		usage: 'role <vip|user>',
		description: 'Set VIP or normal user role (use @nick role vip)',
		minRole: 'admin',
		remoteAllowed: true,
		completions: () => ['vip', 'user'],
		handler: (ctx) => {
			const next = (ctx.args[0] || '').toLowerCase();
			if (next !== 'vip' && next !== 'user') {
				return { ok: false, error: 'Usage: role vip | user' };
			}
			appState.setBuff('vip', next === 'vip');
			if (next === 'vip') soundEngine.playAdminChime();
			return { ok: true, output: `VIP role -> ${next === 'vip' ? 'ENABLED' : 'STANDARD USER'}` };
		}
	},
	{
		name: 'buff',
		usage: 'buff <speed|jump|energy|vip> [on|off]',
		description: 'Toggle player buff flags',
		minRole: 'admin',
		remoteAllowed: true,
		completions: () => ['speed', 'jump', 'energy', 'vip'],
		handler: (ctx) => {
			const key = (ctx.args[0] || '').toLowerCase() as AdminBuffKey;
			if (!['speed', 'jump', 'energy', 'vip'].includes(key)) {
				return { ok: false, error: 'Usage: buff <speed|jump|energy|vip> [on|off]' };
			}
			const flag = (ctx.args[1] || 'on').toLowerCase() !== 'off';
			appState.setBuff(key, flag);
			syncSceneMultipliers();
			if (flag) soundEngine.playAdminChime();
			return { ok: true, output: `Buff '${key}' -> ${flag ? 'ON' : 'OFF'}` };
		}
	},
	{
		name: 'lobby',
		aliases: ['3d'],
		usage: 'lobby',
		description: 'Switch to 3D CV Lobby',
		minRole: 'user',
		remoteAllowed: true,
		handler: () => {
			appState.mode = '3d';
			appState.terminalOpen = false;
			return { ok: true, output: 'Switching to 3D Lobby...' };
		}
	},
	{
		name: '2d',
		usage: '2d',
		description: 'Switch to 2D Circuit Timeline',
		minRole: 'user',
		remoteAllowed: true,
		handler: () => {
			appState.mode = '2d';
			appState.terminalOpen = false;
			return { ok: true, output: 'Switching to 2D Circuit...' };
		}
	},
	{
		name: 'arena',
		aliases: ['arcade', 'play'],
		usage: 'arena',
		description: 'Launch 3D Disc Arena',
		minRole: 'user',
		remoteAllowed: true,
		handler: () => {
			appState.arcadeGame = 'arena3d';
			appState.mode = 'arcade';
			appState.terminalOpen = false;
			return { ok: true, output: 'Launching 3D Disc Arena...' };
		}
	},
	{
		name: 'classic',
		usage: 'classic',
		description: 'Launch 2D Neon Ricochet',
		minRole: 'user',
		remoteAllowed: true,
		handler: () => {
			appState.arcadeGame = 'ricochet';
			appState.mode = 'arcade';
			appState.terminalOpen = false;
			return { ok: true, output: 'Launching Classic Ricochet...' };
		}
	},
	{
		name: 'save',
		usage: 'save [open|export|download|import <token>|reset]',
		description: 'Manage signed .ygsave profile (Credits, Energy, Kit, Stats)',
		minRole: 'user',
		remoteAllowed: false,
		completions: () => ['open', 'export', 'download', 'import', 'reset'],
		handler: (ctx) => {
			const sub = (ctx.args[0] || 'open').toLowerCase();
			if (sub === 'open') {
				appState.saveModalOpen = true;
				appState.terminalOpen = false;
				return { ok: true, output: 'Opening Signed Profile Save Manager...' };
			}
			if (sub === 'export') {
				const token = appState.exportSaveToken();
				return { ok: true, output: `Signed YGS1 Save Token:\n${token}` };
			}
			if (sub === 'download') {
				appState.downloadSaveFile();
				return { ok: true, output: 'Downloading .ygsave profile file...' };
			}
			if (sub === 'import') {
				const raw = ctx.args.slice(1).join(' ').trim();
				if (!raw) return { ok: false, error: 'Usage: save import <YGS1...>' };
				const res = appState.importSaveToken(raw);
				if (!res.ok) return { ok: false, error: res.error || 'Tampered or invalid save token.' };
				syncSceneMultipliers();
				ctx.scene?.setThemeColor(THEME_HEX[appState.themePreset]);
				return { ok: true, output: 'Signed profile verified & loaded!' };
			}
			if (sub === 'reset') {
				appState.resetSaveProfile();
				syncSceneMultipliers();
				ctx.scene?.setThemeColor(THEME_HEX[appState.themePreset]);
				return { ok: true, output: 'Profile reset to clean sealed defaults.' };
			}
			return { ok: false, error: 'Usage: save [open | export | download | import <token> | reset]' };
		}
	},
	{
		name: 'cv',
		aliases: ['pdf'],
		usage: 'cv [all|web|deep]',
		description: 'List or open ATS RenderCV PDF',
		minRole: 'user',
		remoteAllowed: false,
		completions: () => ['all', 'web', 'deep'],
		handler: (ctx) => {
			const pdfs = appState.pdfsForCurrentLang;
			const argLow = (ctx.args[0] || '').toLowerCase();
			if (!argLow) {
				return { ok: true, output: pdfs.map((p) => `• ${p.id}: ${p.label} (${p.url})`).join('\n') };
			}
			const hit = pdfs.find((p) => p.id.includes(argLow));
			if (hit) {
				window.open(withBase(hit.url), '_blank', 'noopener,noreferrer');
				return { ok: true, output: `Opening ${hit.filename}...` };
			}
			return { ok: false, error: 'Try: cv all | cv web | cv deep' };
		}
	},
	{
		name: 'lang',
		usage: 'lang <tr|en>',
		description: 'Switch UI language',
		minRole: 'user',
		remoteAllowed: false,
		completions: () => ['tr', 'en'],
		handler: (ctx) => {
			const next = (ctx.args[0] || '').toLowerCase();
			if (next !== 'tr' && next !== 'en') return { ok: false, error: 'Usage: lang tr | en' };
			appState.setLang(next);
			return { ok: true, output: `Language -> ${next.toUpperCase()}` };
		}
	},
	{
		name: 'quality',
		usage: 'quality <auto|low|medium|high>',
		description: '3D render quality preset',
		minRole: 'user',
		remoteAllowed: false,
		completions: () => ['auto', 'low', 'medium', 'high'],
		handler: (ctx) => {
			const next = (ctx.args[0] || '').toLowerCase() as QualityLevel;
			if (!['auto', 'low', 'medium', 'high'].includes(next)) {
				return { ok: false, error: 'Usage: quality auto | low | medium | high' };
			}
			appState.setQuality(next);
			return { ok: true, output: `3D Quality -> ${next}` };
		}
	},
	{
		name: 'sound',
		usage: 'sound <on|off|music>',
		description: 'Audio controls',
		minRole: 'user',
		remoteAllowed: false,
		completions: () => ['on', 'off', 'music'],
		handler: (ctx) => {
			const arg = (ctx.args[0] || '').toLowerCase();
			if (arg === 'on') {
				if (!appState.sfxEnabled) appState.toggleSfx();
				return { ok: true, output: 'SFX: ON' };
			}
			if (arg === 'off') {
				if (appState.sfxEnabled) appState.toggleSfx();
				if (appState.musicEnabled) appState.toggleMusic();
				return { ok: true, output: 'Audio: OFF' };
			}
			if (arg === 'music') {
				appState.toggleMusic();
				return { ok: true, output: `Ambient Synth: ${appState.musicEnabled ? 'ON' : 'OFF'}` };
			}
			return { ok: false, error: 'Usage: sound on | off | music' };
		}
	},
	{
		name: 'debug',
		usage: 'debug [on|off]',
		description: 'Toggle telemetry debug overlay',
		minRole: 'user',
		remoteAllowed: false,
		completions: () => ['on', 'off'],
		handler: (ctx) => {
			const arg = (ctx.args[0] || 'on').toLowerCase();
			if (arg === 'off') {
				appState.debugEnabled = false;
				return { ok: true, output: 'Debug overlay: OFF' };
			}
			appState.debugEnabled = true;
			return { ok: true, output: 'Debug overlay: ON' };
		}
	},
	{
		name: 'auth',
		usage: 'auth <code>',
		description: 'Authenticate operator session',
		minRole: 'user',
		remoteAllowed: false,
		hidden: true,
		handler: async (ctx) => {
			if (!ctx.rawArg) return { ok: false, error: 'Usage: auth <code>' };
			const ok = await verifyAdminCode(ctx.rawArg);
			if (!ok) return { ok: false, error: 'Invalid authorization code.' };
			appState.isAdmin = true;
			appState.heal(100);
			appState.addEnergy(100);
			soundEngine.playAdminChime();
			return { ok: true, output: 'ADMIN ACCESS GRANTED. Type help for operator commands.' };
		}
	},
	{
		name: 'logout',
		usage: 'logout',
		description: 'Close admin session',
		minRole: 'admin',
		remoteAllowed: false,
		handler: () => {
			appState.isAdmin = false;
			appState.godMode = false;
			return { ok: true, output: 'Admin session closed.' };
		}
	},
	{
		name: 'genhash',
		usage: 'genhash <secret>',
		description: 'Compute salted SHA-256 for VITE_ADMIN_HASH',
		minRole: 'admin',
		remoteAllowed: false,
		handler: async (ctx) => {
			if (!ctx.rawArg) return { ok: false, error: 'Usage: genhash <new_secret>' };
			const hex = await hashAdminCode(ctx.rawArg);
			return { ok: true, output: `SHA-256 for VITE_ADMIN_HASH:\n${hex}` };
		}
	},
	{
		name: 'portals',
		usage: 'portals',
		description: 'Open the 5-slot Lobby Portal & JSON Map Manager',
		minRole: 'user',
		remoteAllowed: false,
		handler: () => {
			appState.portalModalFocusSlot = null;
			appState.portalModalOpen = true;
			return { ok: true, output: 'Opened 5-Slot Portal Manager.' };
		}
	},
	{
		name: 'builder',
		usage: 'builder [empty|stunt|arena|moto|purge-glitch|purge-run|purge-dino|cyber-city]',
		description: 'Launch 3D Map Builder & Stunt/Arena/Moto/Purge/City Creator',
		minRole: 'user',
		remoteAllowed: false,
		completions: () => ['stunt', 'arena', 'moto', 'purge-glitch', 'purge-run', 'purge-dino', 'cyber-city', 'empty'],
		handler: (ctx) => {
			const tplRaw = (ctx.args[0] || 'stunt').toLowerCase();
			const validTpls: StarterTemplateKind[] = [
				'empty',
				'stunt',
				'arena',
				'moto',
				'purge-glitch',
				'purge-run',
				'purge-dino',
				'cyber-city'
			];
			const tpl: StarterTemplateKind = validTpls.includes(tplRaw as StarterTemplateKind)
				? (tplRaw as StarterTemplateKind)
				: 'stunt';
			const rawSlot = mapSlotStore.findFirstEmptySlot();
			const slot = rawSlot >= 0 ? rawSlot : null;
			const map = createStarterMap(tpl, slot !== null ? String(slot + 1) : undefined);
			appState.openCustomMap(map, { slotIndex: slot, builder: true });
			return { ok: true, output: `Opening 3D Map Builder (${tpl.toUpperCase()})...` };
		}
	},
	{
		name: 'purge',
		usage: 'purge [glitch|escape|dino-run|ring|sectors|both|endless|hardcore|off]',
		description: 'Configure and toggle Neon Purge mode on the active 3D scene',
		minRole: 'user',
		remoteAllowed: true,
		completions: () => ['glitch', 'escape', 'dino-run', 'ring', 'sectors', 'both', 'endless', 'hardcore', 'off'],
		handler: (ctx) => {
			if (!ctx.scene) return { ok: false, error: 'Switch to a 3D map first.' };
			const arg = (ctx.args[0] || 'glitch').toLowerCase();
			const cur = ctx.scene.getRules();
			const patch: Partial<WorldRuleConfig> = arg === 'off' ? { purge: false } : { purge: true };
			if (arg === 'glitch' || arg === 'escape') patch.purgeVariant = arg;
			else if (arg === 'dino' || arg === 'dino-run') {
				patch.purgeVariant = 'dino-run';
				patch.purgeEndless = true;
			} else if (arg === 'ring' || arg === 'sectors' || arg === 'both') {
				patch.purgeCollapseStyle = arg;
			} else if (arg === 'endless') {
				patch.purgeVariant = cur.purgeVariant === 'dino-run' ? 'dino-run' : 'escape';
				patch.purgeEndless = !cur.purgeEndless;
			} else if (arg === 'hardcore') {
				patch.purgeHardcore = !cur.purgeHardcore;
			}
			const updated = ctx.scene.applyRules(patch);
			if (!ctx.isRemote && appState.isAdmin) {
				networkManager.broadcastWorldRule({ sceneId: ctx.scene.sceneId, patch });
			}
			return {
				ok: true,
				output: `${ctx.scene.sceneLabel} Purge -> ${updated.purge ? 'ON' : 'OFF'}\n${formatWorldRules(updated)}`
			};
		}
	},
	{
		name: 'weather',
		usage: 'weather [clear|patch|ddos|auto]',
		description: 'Control Cyber-OS Packet Rain / DDoS Storm weather on active scene',
		minRole: 'user',
		remoteAllowed: false,
		completions: () => ['clear', 'patch', 'ddos', 'auto'],
		handler: (ctx) => {
			if (!ctx.scene || !ctx.scene.setWeather) {
				return { ok: false, error: 'Open a Custom World or Procedural City first to control Packet Weather.' };
			}
			const arg = (ctx.args[0] || 'auto').toLowerCase();
			const mode =
				arg === 'patch' || arg === 'patch-rain'
					? 'patch-rain'
					: arg === 'ddos' || arg === 'ddos-storm'
						? 'ddos-storm'
						: arg === 'clear'
							? 'clear'
							: 'auto';
			const res = ctx.scene.setWeather(mode);
			return { ok: true, output: `Packet Weather -> ${res}` };
		}
	},
	{
		name: 'controls',
		usage: 'controls',
		description: 'Open ESC Game Menu on Device Controls & Keybinds tab',
		minRole: 'user',
		remoteAllowed: false,
		handler: () => {
			appState.gameMenuTab = 'controls';
			appState.gameMenuOpen = true;
			return { ok: true, output: 'Opened Controls & Keybinds settings.' };
		}
	},
	{
		name: 'publish-map',
		usage: 'publish-map [slot 1-5]',
		description: 'Broadcast active custom map JSON over P2P Wi-Fi/WebRTC room',
		minRole: 'user',
		remoteAllowed: false,
		handler: (ctx) => {
			const slotArg = ctx.args[0] ? Number(ctx.args[0]) - 1 : null;
			const targetMap =
				slotArg !== null && Number.isInteger(slotArg)
					? mapSlotStore.getSlot(slotArg)
					: appState.activeCustomMap;
			if (!targetMap) {
				return { ok: false, error: 'No custom map active or slot is empty. Usage: publish-map [1-5]' };
			}
			const ok = networkManager.broadcastCustomMap(targetMap, true);
			return ok
				? { ok: true, output: `Broadcasted '${targetMap.name}' to connected P2P peers.` }
				: { ok: false, error: 'No P2P room active. Connect in Wi-Fi / QR Drawer first.' };
		}
	}
];

for (const def of coreDefinitions) {
	commandBus.registerCommand(def);
}

/**
 * Connects P2P remote admin commands (rcmd) and live entity spawn sync (espawn)
 * to the active SceneRuntime + CommandBus.
 */
export function initCommandNetworkBridge(): () => void {
	const unsubCmd = networkManager.onRemoteCommand((pkt) => {
		const targetLow = pkt.target.trim().toLowerCase();
		const selfLow = appState.netNickname.trim().toLowerCase();
		if (targetLow !== 'all' && targetLow !== selfLow) return;
		void commandBus.executeRemote(pkt.fromName, pkt.rawCommand);
	});

	const unsubSpawn = networkManager.onEntitySpawn((pkt) => {
		const scene = commandBus.getActiveScene();
		if (!scene || scene.sceneId !== pkt.sceneId) return;
		if (pkt.action === 'clear') {
			scene.clearSpawnedEntities();
			appState.showToast(`[${pkt.fromName}] Cleared spawned objects`, 2200);
			return;
		}
		if (pkt.action === 'spawn' && pkt.entityKind) {
			scene.spawnEntity(pkt.entityKind, {
				x: pkt.x,
				y: pkt.y,
				z: pkt.z,
				yaw: pkt.yaw,
				color: pkt.color,
				remote: true
			});
			appState.showToast(`[${pkt.fromName}] Spawned ${pkt.entityKind}`, 2200);
		}
	});

	const unsubRule = networkManager.onWorldRule((pkt) => {
		const scene = commandBus.getActiveScene();
		if (!scene || scene.sceneId !== pkt.sceneId) return;
		if (pkt.preset) {
			scene.applyPreset(pkt.preset);
			appState.showToast(`[${pkt.fromName}] Preset -> ${pkt.preset.toUpperCase()}`, 2400);
		} else if (pkt.patch) {
			scene.applyRules(pkt.patch as Partial<WorldRuleConfig>);
			appState.showToast(`[${pkt.fromName}] World rules updated`, 2000);
		}
	});

	const unsubBot = networkManager.onBotSync((pkt) => {
		const scene = commandBus.getActiveScene();
		if (!scene || scene.sceneId !== pkt.sceneId) return;
		if (pkt.action === 'clear') {
			scene.clearBots(pkt.faction);
		} else if (pkt.action === 'remove' && pkt.name) {
			scene.removeBot(pkt.name);
		} else if (pkt.action === 'update' && pkt.name) {
			scene.updateBot(pkt.name, {
				faction: pkt.faction,
				kit: pkt.kit,
				immortal: pkt.immortal,
				autoTask: pkt.autoTask
			});
		} else if (pkt.action === 'spawn') {
			scene.spawnBot({
				name: pkt.name,
				faction: pkt.faction,
				kit: pkt.kit,
				immortal: pkt.immortal,
				autoTask: pkt.autoTask,
				x: pkt.x,
				y: pkt.y,
				z: pkt.z,
				color: pkt.color
			});
		}
	});

	return () => {
		unsubCmd();
		unsubSpawn();
		unsubRule();
		unsubBot();
	};
}
