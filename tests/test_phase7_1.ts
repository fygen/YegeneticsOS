import test from 'node:test';
import assert from 'node:assert/strict';
import {
	generateSectorArchModules,
	getArchSectorSockets,
	sampleArchBiome,
	sampleArchTerrain,
	type ArchBiomeId,
	type ArchModuleDef
} from '../src/lib/engine/arch/ArchTerrainMath.ts';
import {
	buildModuleObstacles,
	getModulePickBounds,
	PLAYABLE_ARCH_MODULES
} from '../src/lib/engine/arch/ArchModuleCatalog.ts';
import { createDaemonAgent, stepDaemonAgent } from '../src/lib/engine/CyberDaemonMath.ts';
import { BotQuestManager } from '../src/lib/engine/BotQuestSystem.ts';
import { createStarterMap } from '../src/lib/engine/MapSlotStore.ts';
import { validateWorldMap } from '../src/lib/engine/WorldMapSchema.ts';
import { applyMapLiveOp } from '../src/lib/engine/MapLiveSync.ts';

test('Phase 7.1 ArchTerrainMath determinism, smooth continuity, 4 biomes & matching sockets', () => {
	const s0 = sampleArchTerrain(0, 0, 2027);
	const s0Again = sampleArchTerrain(0, 0, 2027);
	assert.deepEqual(s0, s0Again);
	assert.equal(s0.biome, 'ram-plains');
	assert.equal(s0.y, 0);

	// Origin sector showcase spawns non-Minecraft composite structures immediately around plaza
	const mods0 = generateSectorArchModules(0, 0, 2027);
	assert.ok(mods0.some((m) => m.kind === 'firewall-dome'));
	assert.ok(mods0.some((m) => m.kind === 'energy-pillar'));
	assert.ok(mods0.some((m) => m.kind === 'arch-ramp'));
	assert.ok(mods0.some((m) => m.kind === 'glass-deck'));

	// Adjacent sector sockets match across borders
	for (let cz = -2; cz <= 2; cz++) {
		for (let cx = -2; cx <= 2; cx++) {
			const a = getArchSectorSockets(cx, cz, 2027);
			const east = getArchSectorSockets(cx + 1, cz, 2027);
			const south = getArchSectorSockets(cx, cz + 1, 2027);
			assert.equal(a.east, east.west);
			assert.equal(a.south, south.north);
		}
	}

	// All 4 biomes (ram-plains, core-monoliths, heap-waste, quarantine) appear across explored grid
	const seen = new Set<ArchBiomeId>();
	for (let z = -320; z <= 320; z += 32) {
		for (let x = -320; x <= 320; x += 32) {
			seen.add(sampleArchBiome(x, z, 2027).biome);
		}
	}
	assert.equal(seen.size, 4, `Expected all 4 biomes, saw ${Array.from(seen).join(', ')}`);

	// Heightfield transitions continuously without vertical cliff tears across step = 0.5m
	for (let x = 20; x < 160; x += 2) {
		const a = sampleArchTerrain(x, 64, 2027).y;
		const b = sampleArchTerrain(x + 0.5, 64, 2027).y;
		assert.ok(Math.abs(a - b) < 1.5, `Height discontinuity at x=${x}: ${a} vs ${b}`);
	}
});

test('Phase 7.1 ArchModuleCatalog 7 playable modules & hollow/sloped collision boxes', () => {
	assert.equal(PLAYABLE_ARCH_MODULES.length, 7);

	const rampObs = buildModuleObstacles({ id: 'r1', kind: 'arch-ramp', x: 0, y: 0, z: 0, ry: 0 });
	assert.equal(rampObs.length, 1);
	assert.ok(rampObs[0].slopeDirZ !== undefined && rampObs[0].slopeDirZ < -0.9);

	const fwObs = buildModuleObstacles({ id: 'fw1', kind: 'firewall-dome', x: 10, y: 2, z: 10, ry: 0 });
	assert.equal(fwObs.length, 5); // floor + 3 walls (open +Z entrance) + roof

	const bridgeObs = buildModuleObstacles({ id: 'br1', kind: 'light-bridge', x: 0, y: 5, z: 0, ry: Math.PI * 0.5 });
	assert.equal(bridgeObs.length, 1);
	assert.ok(bridgeObs[0].maxX - bridgeObs[0].minX > 9.5); // rotated 90 deg along X axis

	const vaultObs = buildModuleObstacles({ id: 'vt1', kind: 'vault-tunnel', x: 0, y: -6, z: 0, ry: 0 });
	assert.equal(vaultObs.length, 3);
	assert.ok(vaultObs[2].baseY! > -2.0); // overhead tunnel clearance

	const pick = getModulePickBounds({ id: 'cp1', kind: 'corrupt-prism', x: 5, y: 4, z: 5, ry: 0 });
	assert.ok(pick.maxY > pick.minY);
});

test('Phase 7.1 CyberDaemonMath terrain grounding, followUser & runner patrol tether', () => {
	const gc = createDaemonAgent('gc1', 4101, 'garbage-collector', 10, 0, 10);
	const elevatedGround = () => 6.5;
	for (let i = 0; i < 30; i++) {
		stepDaemonAgent(gc, 0.05, {
			userX: 22,
			userY: 8.2,
			userZ: 10,
			userSpeed: 5,
			userTurnRate: 0,
			ddosActive: false,
			footprints: [],
			sampleGroundY: elevatedGround
		});
	}
	assert.ok(gc.y > 6.3 && gc.y < 6.7, `Expected GC grounded near 6.5m, got ${gc.y}`);

	// Follow command pulls Crawler Guide toward player
	const guide = createDaemonAgent('cg1', 4104, 'crawler-guide', 0, 2, 0);
	guide.followUser = true;
	const startDist = Math.hypot(30 - guide.x, 0 - guide.z);
	for (let i = 0; i < 20; i++) {
		stepDaemonAgent(guide, 0.05, {
			userX: 30,
			userY: 1.75,
			userZ: 0,
			userSpeed: 0,
			userTurnRate: 0,
			ddosActive: false,
			footprints: [],
			sampleGroundY: () => 0
		});
	}
	const endDist = Math.hypot(30 - guide.x, 0 - guide.z);
	assert.ok(endDist < startDist - 4);
	assert.equal(guide.statusLabel, 'FOLLOWING USER');

	// Data Runner stays tethered around home instead of running into infinity
	const runner = createDaemonAgent('dr1', 4107, 'data-runner', 35, 0, 0);
	runner.homeX = 0;
	runner.homeZ = 0;
	stepDaemonAgent(runner, 0.05, {
		userX: -100,
		userY: 1.75,
		userZ: -100,
		userSpeed: 0,
		userTurnRate: 0,
		ddosActive: false,
		footprints: []
	});
	assert.equal(runner.statusLabel, 'PATROL RETURN');
});

test('Phase 7.1 BotQuestSystem quick actions, 4 mini-quests & buffer trade', () => {
	const qm = new BotQuestManager();
	const qGuide = qm.triggerQuickAction('crawler-guide');
	assert.equal(qGuide.scanTrigger, true);
	assert.ok(qGuide.energyDelta >= 35);

	const qGuard = qm.triggerQuickAction('firewall-guard');
	assert.ok(qGuard.shieldSec >= 10);

	// Prism quest completion
	qm.startQuest('purge-prisms', 0, 0, 'ram-plains');
	assert.equal(qm.recordPrismDecompiled(), null);
	assert.equal(qm.recordPrismDecompiled(), null);
	const done1 = qm.recordPrismDecompiled();
	assert.ok(done1 && done1.completed && done1.credits === 120);

	// Explore biome quest completion
	const bioQ = qm.startQuest('explore-biome', 0, 0, 'ram-plains');
	assert.equal(bioQ.targetBiome, 'core-monoliths');
	const doneBio = qm.recordPlayerPosition(100, 100, 'core-monoliths');
	assert.ok(doneBio && doneBio.completed);

	// Buffer trade
	assert.equal(qm.tradeBuffer(2).ok, false);
	const tr = qm.tradeBuffer(5);
	assert.equal(tr.ok, true);
	assert.equal(tr.creditsGain, 60);
});

test('Phase 7.1 ArchWorld schema validation & P2P arch-add / arch-del sync', () => {
	const base = createStarterMap('cyber-city', '71');
	const city = { ...base, archWorld: true };
	const check = validateWorldMap(city);
	assert.equal(check.ok, true);
	assert.equal(check.map?.archWorld, true);

	const mod: ArchModuleDef = {
		id: 'arch-test-1',
		kind: 'light-bridge',
		x: 10,
		y: 4,
		z: 10,
		ry: 0,
		color: '#00f0ff'
	};
	const added = applyMapLiveOp(city, { op: 'arch-add', module: mod });
	assert.equal(added.changed, false);
	assert.equal(added.map.archModules?.length, 1);

	const deletedUser = applyMapLiveOp(added.map, { op: 'arch-del', id: 'arch-test-1', isProcedural: false });
	assert.equal(deletedUser.map.archModules?.length, 0);

	const deletedProc = applyMapLiveOp(deletedUser.map, { op: 'arch-del', id: 'proc:0:0:1', isProcedural: true });
	assert.deepEqual(deletedProc.map.removedArchIds, ['proc:0:0:1']);
});
