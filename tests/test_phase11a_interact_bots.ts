import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveInteractPriority } from '../src/lib/engine/InteractPriority.ts';
import { createDaemonAgent, stepDaemonAgent } from '../src/lib/engine/CyberDaemonMath.ts';
import { parseBotScript, stepBotScriptOnAgent } from '../src/lib/engine/BotScriptEngine.ts';
import { BOT_DENSITY_LIMITS } from '../src/lib/types.ts';

test('Phase 11A InteractPriority always prioritizes dismount and near vehicle mount over bots & OSM buildings', () => {
	assert.equal(
		resolveInteractPriority({
			isMounted: true,
			nearVehicleDistM: 0,
			hasCityPrompt: true,
			hasFocusedBot: true,
			hasOsmAimTarget: true,
			hasOpenOsmInspect: true
		}),
		'dismount'
	);

	assert.equal(
		resolveInteractPriority({
			isMounted: false,
			nearVehicleDistM: 3.1,
			hasCityPrompt: true,
			hasFocusedBot: true,
			hasOsmAimTarget: true,
			hasOpenOsmInspect: false
		}),
		'mount'
	);

	assert.equal(
		resolveInteractPriority({
			isMounted: false,
			nearVehicleDistM: null,
			hasCityPrompt: false,
			hasFocusedBot: true,
			hasOsmAimTarget: true,
			hasOpenOsmInspect: false
		}),
		'bot'
	);

	assert.equal(
		resolveInteractPriority({
			isMounted: false,
			nearVehicleDistM: null,
			hasCityPrompt: false,
			hasFocusedBot: false,
			hasOsmAimTarget: true,
			hasOpenOsmInspect: false
		}),
		'osm-inspect'
	);

	assert.equal(
		resolveInteractPriority({
			isMounted: false,
			nearVehicleDistM: null,
			hasCityPrompt: false,
			hasFocusedBot: false,
			hasOsmAimTarget: false,
			hasOpenOsmInspect: true
		}),
		'osm-close'
	);
});

test('Phase 11A CyberDaemonMath removes clinginess and guides toward explicit POI/waypoint targets', () => {
	// Without followUser or guideTarget, crawler-guide does NOT chase player at 10m
	const guide = createDaemonAgent('g1', 4201, 'crawler-guide', 0, 0, 0);
	for (let i = 0; i < 20; i++) {
		stepDaemonAgent(guide, 0.05, {
			userX: 12,
			userY: 1.75,
			userZ: 0,
			userSpeed: 0,
			userTurnRate: 0,
			ddosActive: false,
			footprints: []
		});
	}
	assert.equal(guide.statusLabel, 'INDEXING SECTORS');
	assert.ok(guide.x < 6, `Idle crawler-guide should not chase player toward x=12, got x=${guide.x}`);

	// With explicit guideTarget, crawler-guide moves directly toward target and reports ARRIVED
	guide.guideTarget = { x: 20, z: 0, label: 'KAFE TEST' };
	for (let i = 0; i < 60; i++) {
		stepDaemonAgent(guide, 0.05, {
			userX: 0,
			userY: 1.75,
			userZ: 0,
			userSpeed: 0,
			userTurnRate: 0,
			ddosActive: false,
			footprints: []
		});
	}
	assert.ok(guide.x > 17.5, `Expected crawler-guide near x=20 target, got x=${guide.x}`);
	assert.equal(guide.statusLabel, 'ARRIVED: KAFE TEST');

	// Garbage Collector skips footprints within 4.5m of player
	const gc = createDaemonAgent('gc-near', 4204, 'garbage-collector', 10, 0, 0);
	const gcRes = stepDaemonAgent(gc, 0.05, {
		userX: 10,
		userY: 1.75,
		userZ: 0,
		userSpeed: 2,
		userTurnRate: 0,
		ddosActive: false,
		footprints: [{ id: 'fp-close', x: 10.5, y: 0, z: 0.2, age: 0.1 }]
	});
	assert.equal(gcRes.clearedFootprintId, undefined);
	assert.equal(gc.cleanedCount, 0);
});

test('Phase 11A BotScriptEngine guard & build commands and BOT_DENSITY_LIMITS work cleanly', () => {
	assert.deepEqual(BOT_DENSITY_LIMITS, { off: 0, low: 4, normal: 8, high: 14 });

	const parsed = parseBotScript('guard 8 4; build bridge; scan');
	assert.equal(parsed.ok, true);
	assert.ok(parsed.program);
	assert.equal(parsed.program.instructions.length, 3);

	const agent = createDaemonAgent('bot-fn', 4301, 'firewall-guard', 0, 0, 0);
	agent.script = parsed.program;

	const firstStep = stepBotScriptOnAgent(agent, 0.05, {
		userX: 2,
		userY: 1.75,
		userZ: 2,
		userSpeed: 0,
		userTurnRate: 0,
		ddosActive: false,
		footprints: []
	});
	assert.equal(firstStep.handled, true);
	assert.equal(firstStep.event, 'guard-pulse');

	let builtEvent: string | undefined;
	let builtKind: string | undefined;
	for (let i = 0; i < 100; i++) {
		const res = stepBotScriptOnAgent(agent, 0.05, {
			userX: 2,
			userY: 1.75,
			userZ: 2,
			userSpeed: 0,
			userTurnRate: 0,
			ddosActive: false,
			footprints: []
		});
		if (res.event === 'build') {
			builtEvent = res.event;
			builtKind = res.buildKind;
			break;
		}
	}
	assert.equal(builtEvent, 'build');
	assert.equal(builtKind, 'bridge');
});
