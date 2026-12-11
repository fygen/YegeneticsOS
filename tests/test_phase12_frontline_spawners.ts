import test from 'node:test';
import assert from 'node:assert/strict';
import { AiBotManager } from '../src/lib/engine/AiBotManager.ts';
import { createWorldRules } from '../src/lib/engine/WorldRules.ts';
import {
	damageEnemyDoorway,
	generateFrontierZones,
	hackEnemyDoorway,
	hasOpenEnemyDoorway,
	recordCorruptedBotCleared,
	snapDoorwayToBuildingEdge
} from '../src/lib/engine/CorruptedZoneMath.ts';
import { validateWorldMap } from '../src/lib/engine/WorldMapSchema.ts';
import { createStarterMap } from '../src/lib/engine/MapSlotStore.ts';

test('Phase 12 AiBotManager supports 3 HP frontline durability, respawn reset, and spawner tracking', () => {
	const mgr = new AiBotManager();
	const rules = createWorldRules('coop', { combat: true, discs: true });

	const origRandom = Math.random;
	Math.random = () => 0.99;
	try {
		// Backwards-compatible default maxHp = 1 (instant desync in Arena/Lobby)
		const fragile = mgr.spawnBot({
			name: 'ARENA-1',
			faction: 'enemy',
			kit: 'disc',
			x: 0,
			y: 0,
			z: -8
		});
		assert.equal(fragile.maxHp, 1);
		assert.equal(fragile.hp, 1);
		assert.equal(mgr.handleDiscHit(fragile, 'local', 'Hero', rules), 'desynced');
		assert.ok(fragile.desyncTimer > 0);

		// Frontline bot with maxHp = 3 survives 2 disc hits before desyncing on the 3rd
		const frontline = mgr.spawnBot({
			name: 'FRONT-3HP',
			faction: 'enemy',
			kit: 'pulse',
			x: 5,
			y: 0,
			z: -12,
			maxHp: 3,
			spawnerId: 'sp-alpha-enemy'
		});
		assert.equal(frontline.maxHp, 3);
		assert.equal(frontline.hp, 3);
		assert.equal(mgr.countLiveBotsBySpawner('sp-alpha-enemy'), 1);

		const h1 = mgr.handleDiscHit(frontline, 'local', 'Hero', rules);
		assert.equal(h1, 'damaged');
		assert.equal(frontline.hp, 2);
		assert.equal(frontline.desyncTimer, 0);
		assert.ok(frontline.hitFlashTimer > 0);

		const h2 = mgr.handleDiscHit(frontline, 'local', 'Hero', rules);
		assert.equal(h2, 'damaged');
		assert.equal(frontline.hp, 1);
		assert.equal(frontline.desyncTimer, 0);

		const h3 = mgr.handleDiscHit(frontline, 'local', 'Hero', rules);
		assert.equal(h3, 'desynced');
		assert.equal(frontline.hp, 0);
		assert.ok(frontline.desyncTimer > 0);
		assert.equal(mgr.countLiveBotsBySpawner('sp-alpha-enemy'), 0);

		// Advancing simulation past desyncTimer (stepped at 50ms dt frames) restores full maxHp = 3
		for (let f = 0; f < 80; f++) {
			mgr.update(0.05, {
				scene: 'custom',
				rules,
				bounds: { minX: -40, maxX: 40, minZ: -40, maxZ: 40 },
				localPlayer: { id: 'local', name: 'Hero', x: 0, y: 1.75, z: 20, desynced: false },
				humanPeers: [],
				interactables: [],
				onThrowDisc: () => {}
			});
		}
		assert.equal(frontline.desyncTimer, 0);
		assert.equal(frontline.hp, 3);
		assert.equal(mgr.countLiveBotsBySpawner('sp-alpha-enemy'), 1);

		// removeBotsBySpawner cleans up all bots belonging to that gate
		mgr.removeBotsBySpawner('sp-alpha-enemy');
		assert.equal(mgr.countLiveBotsBySpawner('sp-alpha-enemy'), 0);
	} finally {
		Math.random = origRandom;
	}
});

test('Phase 12 enemy doorways lock wave-clear until captured by 3 disc hits or [E] hack', () => {
	const zone = generateFrontierZones(2027)[0];
	const enemyDoor = zone.spawners.find((s) => s.faction === 'enemy');
	assert.ok(enemyDoor);
	assert.equal(hasOpenEnemyDoorway(zone), true);
	assert.equal(enemyDoor!.shieldHp, 3);

	// Even repeated bot clears cannot auto-liberate while Red Doorway stays active
	for (let i = 0; i < 6; i++) {
		const res = recordCorruptedBotCleared(zone);
		assert.equal(res.justLiberated, false);
		assert.equal(zone.liberated, false);
		assert.ok(zone.corruptedRemaining >= 1);
	}

	// 2 disc hits reduce shieldHp to 1 without capturing yet
	const d1 = damageEnemyDoorway(zone, enemyDoor!.id, 1);
	assert.equal(d1.changed, true);
	assert.equal(d1.doorwayCaptured, false);
	assert.equal(enemyDoor!.shieldHp, 2);

	const d2 = damageEnemyDoorway(zone, enemyDoor!.id, 1);
	assert.equal(d2.doorwayCaptured, false);
	assert.equal(enemyDoor!.shieldHp, 1);

	// 3rd disc hit captures the doorway and converts it to friendly
	const d3 = damageEnemyDoorway(zone, enemyDoor!.id, 1);
	assert.equal(d3.doorwayCaptured, true);
	assert.equal(enemyDoor!.captured, true);
	assert.equal(enemyDoor!.faction, 'friendly');
	assert.equal(hasOpenEnemyDoorway(zone), false);

	// Now clearing the remaining bots liberates the zone
	const fin = recordCorruptedBotCleared(zone);
	assert.equal(fin.justLiberated, true);
	assert.equal(fin.path, 'wave-clear');
	assert.equal(zone.liberated, true);

	// Test [E] instant hack path on second frontier zone
	const zone2 = generateFrontierZones(2027)[1];
	const enemyDoor2 = zone2.spawners.find((s) => s.faction === 'enemy')!;
	const hacked = hackEnemyDoorway(zone2, enemyDoor2.id);
	assert.equal(hacked.doorwayCaptured, true);
	assert.equal(enemyDoor2.captured, true);
	assert.equal(enemyDoor2.faction, 'friendly');
	assert.equal(hasOpenEnemyDoorway(zone2), false);
});

test('Phase 12 snapDoorwayToBuildingEdge aligns doorway flush onto nearest polygon facade', () => {
	// Square building spanning [-10, 10] x [-10, 10]
	const squareBuilding = {
		outer: [
			[-10, -10],
			[10, -10],
			[10, 10],
			[-10, 10]
		] as const
	};

	const snapped = snapDoorwayToBuildingEdge(2, 16, [squareBuilding], 30);
	assert.ok(snapped, 'Expected doorway to snap onto southern wall z=10');
	assert.ok(Math.abs(snapped!.x - 2) < 1e-6);
	assert.ok(Math.abs(snapped!.z - 10.35) < 0.1, `Expected slight outward offset from z=10, got ${snapped!.z}`);
	assert.ok(Math.abs(snapped!.yaw) < 0.05, `Expected outward yaw ~0 along +Z, got ${snapped!.yaw}`);

	// Far away building beyond maxDist returns null
	const miss = snapDoorwayToBuildingEdge(100, 100, [squareBuilding], 25);
	assert.equal(miss, null);
});

test('Phase 12 WorldMapSchema preserves bot-spawner interactables in starter & custom maps', () => {
	const frontier = createStarterMap('corrupted-frontier', 'test');
	const res = validateWorldMap({
		...frontier,
		interactables: [
			...(frontier.interactables ?? []),
			{ id: 'custom-gate-1', t: 'bot-spawner', faction: 'enemy', x: 12, y: 0, z: -6, ry: 1.57, color: '#ff2244' }
		]
	});
	assert.equal(res.ok, true);
	const customGate = res.map?.interactables?.find((ia) => ia.id === 'custom-gate-1');
	assert.ok(customGate);
	assert.equal(customGate?.t, 'bot-spawner');
	assert.equal(customGate?.faction, 'enemy');
	assert.equal(customGate?.ry, 1.57);
});
