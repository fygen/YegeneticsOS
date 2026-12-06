import test from 'node:test';
import assert from 'node:assert/strict';
import {
	classifyProximity,
	classifyUserIntent,
	createDaemonAgent,
	getTelemetryColor,
	stepDaemonAgent
} from '../src/lib/engine/CyberDaemonMath.ts';
import { createStarterMap } from '../src/lib/engine/MapSlotStore.ts';
import { validateWorldMap } from '../src/lib/engine/WorldMapSchema.ts';

test('Phase 6B Event-Driven Daemon AI state machine, sensory intent & Cron Swarm parting', () => {
	assert.equal(classifyProximity(24), 'FAR');
	assert.equal(classifyProximity(12), 'MID');
	assert.equal(classifyProximity(4), 'NEAR');

	assert.equal(classifyUserIntent(4.5, 0.5), 'OBSERVER');
	assert.equal(classifyUserIntent(14.5, 0.5), 'ANOMALY');

	assert.equal(getTelemetryColor('IDLE', false), '#00f0ff');
	assert.equal(getTelemetryColor('EXECUTE', false), '#ffaa00');
	assert.equal(getTelemetryColor('SYNC', false), '#00ff9d');
	assert.equal(getTelemetryColor('EXECUTE', true), '#ff3355');

	// Firewall Guard flips red ALERT on ANOMALY speed in NEAR range
	const guard = createDaemonAgent('g1', 4092, 'firewall-guard', 0, 0, 0);
	stepDaemonAgent(guard, 0.05, {
		userX: 3,
		userY: 1.75,
		userZ: 0,
		userSpeed: 15,
		userTurnRate: 0,
		ddosActive: false,
		footprints: []
	});
	assert.equal(guard.alert, true);
	assert.equal(guard.state, 'EXECUTE');

	// Garbage Collector pursues nearby Session Footprint and clears it
	const gc = createDaemonAgent('gc1', 4095, 'garbage-collector', 0, 0, 0);
	const res = stepDaemonAgent(gc, 0.05, {
		userX: 12,
		userY: 1.75,
		userZ: 12,
		userSpeed: 5,
		userTurnRate: 0,
		ddosActive: false,
		footprints: [{ id: 'fp-1', x: 0.4, y: 0.05, z: 0.4, age: 0.2 }]
	});
	assert.equal(res.clearedFootprintId, 'fp-1');
	assert.equal(gc.cleanedCount, 1);

	// Cron Swarm executes parting lateral push when User walks right through (< 4.2m)
	const swarm = createDaemonAgent('sw1', 4098, 'cron-swarm', 1, 2, 0);
	const startX = swarm.x;
	stepDaemonAgent(swarm, 0.05, {
		userX: 0,
		userY: 1.75,
		userZ: 0,
		userSpeed: 4,
		userTurnRate: 0,
		ddosActive: false,
		footprints: []
	});
	assert.equal(swarm.state, 'EXECUTE');
	assert.notEqual(swarm.x, startX);
});

test('Phase 6B WorldMapSchema ecosystem props, infinite metadata & Dino-Run / Cyber-City starter templates', () => {
	for (const tpl of ['purge-dino', 'cyber-city'] as const) {
		const map = createStarterMap(tpl, 'p6');
		const check = validateWorldMap(map);
		assert.equal(check.ok, true, `Template ${tpl} should validate cleanly: ${check.error}`);
	}

	const city = createStarterMap('cyber-city', 'check');
	assert.equal(city.infinite, true);
	assert.equal(city.biome, 'cyber-city');
	assert.ok(city.objects.some((o) => o.t === 'gc-tree'));
	assert.ok(city.objects.some((o) => o.t === 'firewall-bldg'));
	assert.ok(city.objects.some((o) => o.t === 'data-bus'));
	assert.ok((city.bots?.length ?? 0) >= 5);

	// Verify Phase 6B ecosystem prop schemas remain valid in hybrid/custom maps
	const propCheck = validateWorldMap({
		...city,
		objects: [
			{ t: 'gc-tree', x: 6, y: 1, z: 6, sx: 2, sy: 6, sz: 2, ry: 0 },
			{ t: 'firewall-bldg', x: -8, y: 1, z: 6, sx: 8, sy: 6, sz: 8, ry: 0 },
			{ t: 'data-bus', x: 0, y: 1, z: -8, sx: 10, sy: 1, sz: 2, ry: 0 }
		]
	});
	assert.equal(propCheck.ok, true);
});
