import assert from 'node:assert/strict';
import test from 'node:test';
import { getSkillKit, isValidFaction, isValidSkillKit, SKILL_KITS } from '../src/lib/engine/ActorSkillKit.ts';
import { AiBotManager } from '../src/lib/engine/AiBotManager.ts';
import { CommandBus, type CommandHost } from '../src/lib/engine/CommandBus.ts';
import {
	createDefaultSaveProfile,
	decodeSignedSave,
	encodeSignedSave,
	sanitizeSaveProfile
} from '../src/lib/engine/SaveProfileCodec.ts';
import type { SceneRuntime } from '../src/lib/engine/SceneRuntime.ts';
import { SpatialGrid } from '../src/lib/engine/SpatialGrid.ts';
import { MAX_MAP_OBJECTS, validateWorldMap } from '../src/lib/engine/WorldMapSchema.ts';
import { createWorldRules, parseRuleValue, WORLD_PRESETS } from '../src/lib/engine/WorldRules.ts';
import { getConfiguredAdminHash, hashAdminCode, verifyAdminCode } from '../src/lib/net/AdminAuth.ts';
import type { UserRole } from '../src/lib/types.ts';

function createMockHost(initialRole: UserRole = 'user', initialCredits = 50) {
	let role: UserRole = initialRole;
	let credits = initialCredits;
	const granted = new Set<string>();
	const remoteCalls: Array<{ target: string; rawCommand: string }> = [];
	const toasts: string[] = [];

	const host: CommandHost = {
		getRole: () => role,
		isAdmin: () => role === 'admin',
		hasGrantedCommand: (name: string) => granted.has(name.toLowerCase()),
		grantCommand: (name: string) => {
			granted.add(name.toLowerCase());
		},
		revokeCommand: (name: string) => {
			granted.delete(name.toLowerCase());
		},
		revokeAllGrantedCommands: () => {
			granted.clear();
		},
		getGrantedCommands: () => Array.from(granted),
		spendCredits: (cost: number) => {
			if (credits < cost) return false;
			credits -= cost;
			return true;
		},
		canUseFreeCommands: () => role === 'admin' || role === 'vip',
		getCredits: () => credits,
		getLocalNickname: () => 'Yusuf',
		getPeerNicknames: () => ['Ali', 'Zeynep'],
		broadcastRemoteCommand: (target, rawCommand) => {
			remoteCalls.push({ target, rawCommand });
		},
		showToast: (msg) => {
			toasts.push(msg);
		}
	};

	return {
		host,
		setRole: (r: UserRole) => {
			role = r;
		},
		getCredits: () => credits,
		remoteCalls,
		toasts
	};
}

function registerSampleCommands(bus: CommandBus) {
	bus.registerCommand({
		name: 'spawn',
		usage: 'spawn <kind>',
		description: 'Spawn item',
		minRole: 'vip',
		creditCost: 10,
		remoteAllowed: true,
		completions: () => ['cycle', 'cube', 'jump-pad'],
		handler: (ctx) => {
			if (!ctx.chargeCredits(10)) return { ok: false, error: 'Not enough credits' };
			return { ok: true, output: `spawned ${ctx.args[0] || 'cube'}` };
		}
	});
	bus.registerCommand({
		name: 'speed',
		usage: 'speed <val>',
		description: 'Set speed',
		minRole: 'vip',
		remoteAllowed: true,
		handler: (ctx) => ({ ok: true, output: `speed=${ctx.args[0] || '1'}` })
	});
	bus.registerCommand({
		name: 'god',
		usage: 'god',
		description: 'God mode',
		minRole: 'admin',
		remoteAllowed: true,
		handler: () => ({ ok: true, output: 'god toggled' })
	});
	bus.registerCommand({
		name: 'gravity',
		usage: 'gravity <mode>',
		description: 'Set gravity',
		minRole: 'user',
		remoteAllowed: true,
		completions: () => ['normal', 'low', 'zero'],
		handler: (ctx) => ({ ok: true, output: `gravity=${ctx.args[0] || 'normal'}` })
	});
	bus.registerCommand({
		name: 'auth',
		usage: 'auth <code>',
		description: 'Auth',
		minRole: 'user',
		remoteAllowed: false,
		hidden: true,
		handler: () => ({ ok: true, output: 'authed' })
	});
}

test('SpatialGrid returns only nearby unique boxes across large 400-box world', () => {
	const grid = new SpatialGrid<{ id: number }>(16);
	let idSeq = 0;
	for (let gx = -10; gx < 10; gx++) {
		for (let gz = -10; gz < 10; gz++) {
			idSeq++;
			const cx = gx * 10;
			const cz = gz * 10;
			grid.insertBox({ id: idSeq }, cx - 2, cx + 2, cz - 2, cz + 2);
		}
	}
	assert.equal(idSeq, 400);

	const out: Array<{ id: number }> = [];
	grid.queryNearby(0, 0, 8, out);
	assert.ok(out.length > 0 && out.length <= 25, `Expected small neighborhood, got ${out.length}`);
	const uniqueIds = new Set(out.map((o) => o.id));
	assert.equal(uniqueIds.size, out.length, 'SpatialGrid must deduplicate multi-cell items');
});

test('validateWorldMap accepts valid v1 maps and enforces schema + 2000-object limit', () => {
	const valid = validateWorldMap({
		ygMapVersion: 1,
		id: 'custom-arena-1',
		name: 'Neon Rooftop',
		mode: 'moto',
		bounds: { minX: -48, maxX: 48, minZ: -48, maxZ: 48, maxY: 20 },
		objects: [
			{ t: 'pillar', x: 10, y: 0, z: -10, sx: 2, sy: 6, sz: 2, c: '#00f0ff' },
			{ t: 'jump-pad', x: 0, y: 0, z: 0, sx: 3, sy: 0.4, sz: 3 }
		],
		vehicles: [{ t: 'cycle', x: 4, y: 0, z: 4 }],
		energyNodes: [{ x: 0, y: 1.2, z: -12, energy: 40, credits: 20 }],
		interactables: [{ id: 'door-1', t: 'hack-door', x: 12, y: 0, z: 8, reward: { credits: 50 } }]
	});
	assert.equal(valid.ok, true);
	assert.equal(valid.map?.objects.length, 2);
	assert.equal(valid.map?.interactables?.length, 1);

	const badVersion = validateWorldMap({ ygMapVersion: 99, id: 'x', name: 'x', mode: 'moto', bounds: { minX: -1, maxX: 1, minZ: -1, maxZ: 1, maxY: 5 }, objects: [] });
	assert.equal(badVersion.ok, false);

	const tooMany = Array.from({ length: MAX_MAP_OBJECTS + 1 }, (_, i) => ({
		t: 'cube',
		x: i,
		y: 0,
		z: 0,
		sx: 1,
		sy: 1,
		sz: 1
	}));
	const overBudget = validateWorldMap({
		ygMapVersion: 1,
		id: 'heavy',
		name: 'Heavy',
		mode: 'sandbox',
		bounds: { minX: -200, maxX: 2500, minZ: -50, maxZ: 50, maxY: 20 },
		objects: tooMany
	});
	assert.equal(overBudget.ok, false);
});

test('AdminAuth hashes deterministically to 64-char SHA-256 and verifies matching vs wrong codes', async () => {
	const digest = await hashAdminCode('my-secret-pass-99');
	assert.match(digest, /^[0-9a-f]{64}$/);
	const digestAgain = await hashAdminCode('my-secret-pass-99');
	assert.equal(digest, digestAgain);

	const configured = getConfiguredAdminHash();
	assert.match(configured, /^[0-9a-f]{64}$/);
	const wrongOk = await verifyAdminCode('definitely-wrong-password-123');
	assert.equal(wrongOk, false);
});

test('CommandBus enforces user/vip/admin roles and credit charges/bypasses', async () => {
	const mock = createMockHost('user', 15);
	const bus = new CommandBus(mock.host);
	bus.registerCommand({
		name: 'heal',
		usage: 'heal',
		description: 'Heal',
		minRole: 'user',
		creditCost: 10,
		remoteAllowed: true,
		handler: (ctx) => (ctx.chargeCredits(10) ? { ok: true, output: 'healed' } : { ok: false, error: 'no cr' })
	});
	registerSampleCommands(bus);

	// Standard user can run user command & pays credits
	const r1 = await bus.execute('heal');
	assert.equal(r1.ok, true);
	assert.equal(mock.getCredits(), 5);
	const r2 = await bus.execute('heal');
	assert.equal(r2.ok, false);

	// Standard user blocked from VIP & Admin commands
	const vipDenied = await bus.execute('speed 2');
	assert.equal(vipDenied.ok, false);
	const adminDenied = await bus.execute('god');
	assert.equal(adminDenied.ok, false);

	// VIP unlocks VIP command & bypasses credits, still blocked from Admin
	mock.setRole('vip');
	const vipOk = await bus.execute('speed 2');
	assert.equal(vipOk.ok, true);
	const freeHeal = await bus.execute('heal');
	assert.equal(freeHeal.ok, true);
	assert.equal(mock.getCredits(), 5);
	const vipNoAdmin = await bus.execute('god');
	assert.equal(vipNoAdmin.ok, false);

	// Admin unlocks all
	mock.setRole('admin');
	const adminOk = await bus.execute('god');
	assert.equal(adminOk.ok, true);
});

test('CommandBus supports granular per-command allow and revoke grants', async () => {
	const mock = createMockHost('user', 50);
	const bus = new CommandBus(mock.host);
	registerSampleCommands(bus);

	assert.equal((await bus.execute('spawn cube')).ok, false);

	// Grant only 'spawn' to user
	mock.host.grantCommand('spawn');
	const grantedRes = await bus.execute('spawn cube');
	assert.equal(grantedRes.ok, true);
	assert.equal(mock.getCredits(), 40);

	// Other VIP/Admin commands stay blocked
	assert.equal((await bus.execute('god')).ok, false);
	assert.equal((await bus.execute('speed 2')).ok, false);

	// Revoke removes permission again
	mock.host.revokeCommand('spawn');
	assert.equal((await bus.execute('spawn cube')).ok, false);
});

test('CommandBus routes @all / @nick remote commands and enforces strict remoteAllowed allowlist', async () => {
	const mock = createMockHost('admin', 50);
	const bus = new CommandBus(mock.host);
	registerSampleCommands(bus);

	// @Ali sends only remotely without running locally on Yusuf
	const rAli = await bus.execute('@Ali gravity zero');
	assert.equal(rAli.ok, true);
	assert.deepEqual(mock.remoteCalls, [{ target: 'Ali', rawCommand: 'gravity zero' }]);

	// @all broadcasts and executes locally
	const rAll = await bus.execute('@all spawn cycle');
	assert.equal(rAll.ok, true);
	assert.equal(mock.remoteCalls.length, 2);
	assert.match(rAll.output || '', /spawned cycle/);

	// @all blocks remoteAllowed: false commands ('auth')
	const blockedOutbound = await bus.execute('@all auth secret');
	assert.equal(blockedOutbound.ok, false);
	assert.equal(mock.remoteCalls.length, 2);

	// Defense-in-depth on receiver side
	const blockedInbound = await bus.executeRemote('Rogue', 'auth secret');
	assert.equal(blockedInbound.ok, false);

	// Non-admin cannot use @target
	mock.setRole('vip');
	const nonAdminTarget = await bus.execute('@all gravity low');
	assert.equal(nonAdminTarget.ok, false);
});

test('CommandBus dynamically registers and unregisters scene-specific commands', async () => {
	const mock = createMockHost('admin', 50);
	const bus = new CommandBus(mock.host);
	registerSampleCommands(bus);

	let botState = 'auto';
	let sceneRules = createWorldRules('arena');
	const botMgr = new AiBotManager();
	const arenaScene: SceneRuntime = {
		sceneId: 'arena3d',
		sceneLabel: '3D Disc Arena',
		getPlayerPosition: () => ({ x: 0, y: 1.75, z: 11, yaw: 0 }),
		teleportToCoords: () => {},
		setGravityMode: () => {},
		setThemeColor: () => {},
		setBuffMultipliers: () => {},
		spawnEntity: (k) => ({ ok: true, label: k }),
		clearSpawnedEntities: () => 0,
		getRules: () => sceneRules,
		applyRules: (patch) => {
			sceneRules = { ...sceneRules, ...patch };
			return sceneRules;
		},
		applyPreset: (p) => {
			sceneRules = createWorldRules(p);
			return sceneRules;
		},
		spawnBot: (spec) => botMgr.spawnBot(spec),
		updateBot: (n, patch) => botMgr.updateBot(n, patch),
		removeBot: (n) => botMgr.removeBot(n),
		clearBots: (f) => botMgr.clearBots(f),
		listBots: () => botMgr.listBots(),
		getSceneSummary: () => 'arena',
		getSceneCommands: () => [
			{
				name: 'bot',
				usage: 'bot <on|off>',
				description: 'Control bot',
				minRole: 'admin',
				remoteAllowed: true,
				completions: () => ['on', 'off'],
				handler: (ctx) => {
					botState = ctx.args[0] || 'auto';
					return { ok: true, output: `bot=${botState}` };
				}
			}
		]
	};

	assert.equal((await bus.execute('bot off')).ok, false);

	bus.registerActiveScene(arenaScene);
	const botRes = await bus.execute('bot off');
	assert.equal(botRes.ok, true);
	assert.equal(botState, 'off');

	bus.unregisterActiveScene('arena3d');
	assert.equal((await bus.execute('bot on')).ok, false);
});

test('CommandBus handles semicolon command chaining and Tab autocompletion', async () => {
	const mock = createMockHost('admin', 50);
	const bus = new CommandBus(mock.host);
	registerSampleCommands(bus);

	const chainRes = await bus.execute('gravity low ; speed 2 ; spawn cube');
	assert.equal(chainRes.ok, true);
	assert.match(chainRes.output || '', /gravity=low/);
	assert.match(chainRes.output || '', /speed=2/);
	assert.match(chainRes.output || '', /spawned cube/);

	// @ target completion (@Al matches both @all & @Ali; @Z narrows uniquely to @Zeynep)
	const broadComp = bus.getCompletions('@Al');
	assert.deepEqual(broadComp.matches, ['@all', '@Ali']);
	const peerComp = bus.getCompletions('@Z');
	assert.deepEqual(peerComp.matches, ['@Zeynep']);
	assert.equal(peerComp.replacement, '@Zeynep ');

	// Remote command after @Ali only proposes remoteAllowed commands (never hidden auth)
	const afterTarget = bus.getCompletions('@Ali sp');
	assert.equal(afterTarget.matches.includes('spawn'), true);
	assert.equal(afterTarget.matches.includes('speed'), true);

	// Subcommand arg completion inside chain
	const argComp = bus.getCompletions('gravity low ; spawn ju');
	assert.deepEqual(argComp.matches, ['jump-pad']);
	assert.equal(argComp.replacement, 'gravity low ; spawn jump-pad ');
});

test('WorldRules presets, parseRuleValue and WorldMapSchema rules/bots work cohesively', () => {
	assert.equal(WORLD_PRESETS.lobby.combat, false);
	assert.equal(WORLD_PRESETS.arena.combat, true);
	assert.equal(WORLD_PRESETS.coop.pvp, false);
	assert.equal(WORLD_PRESETS.purge.purge, true);
	assert.equal(WORLD_PRESETS.moto.trails, true);

	const p1 = parseRuleValue('combat', 'off');
	assert.equal(p1.ok, true);
	assert.equal(p1.key, 'combat');
	assert.equal(p1.value, false);

	const pFog = parseRuleValue('fog', '0.5');
	assert.equal(pFog.ok, true);
	assert.equal(pFog.value, 0.06);

	const badRule = parseRuleValue('unknownRule', 'on');
	assert.equal(badRule.ok, false);

	const mapWithRules = validateWorldMap({
		ygMapVersion: 1,
		id: 'purge-city-1',
		name: 'Purge Sector',
		mode: 'purge',
		bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50, maxY: 20 },
		objects: [{ t: 'cube', x: 0, y: 0, z: 0, sx: 2, sy: 2, sz: 2 }],
		rules: { combat: true, purge: true, trails: true },
		bots: [{ name: 'Ares', faction: 'enemy', kit: 'blade' }]
	});
	assert.equal(mapWithRules.ok, true);
	assert.equal(mapWithRules.map?.rules?.purge, true);
	assert.equal(mapWithRules.map?.bots?.[0]?.name, 'Ares');
});

test('ActorSkillKit exposes shared skill kits & factions for players and bots', () => {
	assert.equal(isValidSkillKit('blade'), true);
	assert.equal(isValidSkillKit('wizard'), false);
	assert.equal(isValidFaction('companion'), true);

	const hacker = getSkillKit('hacker');
	assert.equal(hacker.autoInteract, true);
	assert.ok(hacker.energyRegenMul > 1);
	assert.ok(SKILL_KITS.blade.parryRadiusMul > 1);
});

test('AiBotManager supports named enemy/friendly/companion bots, immortal guard, autoTask & combat toggling', () => {
	const mgr = new AiBotManager();
	const ares = mgr.spawnBot({ name: 'Ares', faction: 'enemy', kit: 'pulse', x: 0, y: 0, z: -10 });
	const nova = mgr.spawnBot({
		name: 'Nova',
		faction: 'companion',
		kit: 'hacker',
		immortal: true,
		autoTask: true,
		ownerId: 'u1',
		x: 1,
		y: 0,
		z: 4
	});
	assert.equal(mgr.listBots().length, 2);
	assert.equal(nova.immortal, true);

	// Peaceful mode (combat: false): enemy does NOT throw, and hits are ignored (boomerang)
	let throwsCount = 0;
	let companionInteracts = 0;
	const lobbyRules = createWorldRules('lobby');
	ares.throwCooldown = 0;
	mgr.update(0.04, {
		scene: '3d',
		rules: lobbyRules,
		bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 },
		localPlayer: { id: 'u1', name: 'Yusuf', x: 0, y: 1.75, z: 4, desynced: false },
		humanPeers: [],
		interactables: [{ id: 'node-0', x: 1.2, y: 1.2, z: 4.1, available: true }],
		onThrowDisc: () => {
			throwsCount++;
		},
		onCompanionInteract: () => {
			companionInteracts++;
		}
	});
	assert.equal(throwsCount, 0);
	assert.equal(companionInteracts, 1);
	assert.equal(mgr.handleDiscHit(ares, 'u1', 'Yusuf', lobbyRules), 'ignored');

	// Combat mode (combat: true): immortal Nova blocks all hits; Ares throws and can be de-synced
	const arenaRules = createWorldRules('arena', { botDifficulty: 'easy' });
	assert.equal(mgr.handleDiscHit(nova, 'e1', 'Enemy', arenaRules), 'immortal');
	assert.equal(nova.deaths, 0);
	assert.equal(nova.desyncTimer, 0);

	ares.throwCooldown = 0;
	mgr.update(0.04, {
		scene: '3d',
		rules: arenaRules,
		bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 },
		localPlayer: { id: 'u1', name: 'Yusuf', x: 0, y: 1.75, z: 4, desynced: false },
		humanPeers: [],
		onThrowDisc: () => {
			throwsCount++;
		}
	});
	assert.equal(throwsCount, 1);

	// Live bot mutation
	const updated = mgr.updateBot('Ares', { faction: 'friendly', immortal: true });
	assert.equal(updated?.faction, 'friendly');
	assert.equal(mgr.handleDiscHit(ares, 'u1', 'Yusuf', arenaRules), 'immortal');
});

test('SaveProfileCodec encrypts saves without plaintext leakage and restores exact state', () => {
	const prof = createDefaultSaveProfile();
	prof.nickname = 'YusufHero';
	prof.credits = 777;
	prof.kit = 'hacker';
	prof.unlockedIds = ['proj-1', 'proj-2'];
	prof.stats = { eliminations: 9, desyncs: 2, nodesCollected: 14 };

	const token = encodeSignedSave(prof);
	assert.equal(token.startsWith('YGS1.'), true);
	assert.equal(token.includes('YusufHero'), false);
	assert.equal(token.includes('777'), false);
	assert.equal(token.includes('credits'), false);

	const decoded = decodeSignedSave(token);
	assert.equal(decoded.ok, true);
	if (decoded.ok) {
		assert.equal(decoded.profile.nickname, 'YusufHero');
		assert.equal(decoded.profile.credits, 777);
		assert.equal(decoded.profile.kit, 'hacker');
		assert.deepEqual(decoded.profile.unlockedIds, ['proj-1', 'proj-2']);
		assert.equal(decoded.profile.stats.eliminations, 9);
	}
});

test('SaveProfileCodec rejects modified payload, altered MAC, and raw JSON tampering', () => {
	const prof = createDefaultSaveProfile();
	prof.credits = 500;
	const token = encodeSignedSave(prof);
	const [ver, payload, mac] = token.split('.');

	// Flip 1 character in payload
	const flippedPayload = (payload[0] === 'A' ? 'B' : 'A') + payload.slice(1);
	const badPayloadRes = decodeSignedSave(`${ver}.${flippedPayload}.${mac}`);
	assert.equal(badPayloadRes.ok, false);
	if (!badPayloadRes.ok) assert.equal(badPayloadRes.tampered, true);

	// Flip 1 character in MAC
	const flippedMac = (mac[0] === '0' ? '1' : '0') + mac.slice(1);
	const badMacRes = decodeSignedSave(`${ver}.${payload}.${flippedMac}`);
	assert.equal(badMacRes.ok, false);
	if (!badMacRes.ok) assert.equal(badMacRes.tampered, true);

	// Raw JSON rejected
	const rawJsonRes = decodeSignedSave(JSON.stringify(prof));
	assert.equal(rawJsonRes.ok, false);
});

test('SaveProfileCodec sanitizes out-of-range fields cleanly', () => {
	const clean = sanitizeSaveProfile({
		credits: 99999999,
		hp: -50,
		energy: 500,
		kit: 'invalid-kit' as never,
		theme: 'invalid-theme' as never
	});
	assert.equal(clean.credits, 99999);
	assert.equal(clean.hp, 1);
	assert.equal(clean.energy, 100);
	assert.equal(clean.kit, 'disc');
	assert.equal(clean.theme, 'cyan');
});
