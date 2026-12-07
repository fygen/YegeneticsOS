import test from 'node:test';
import assert from 'node:assert/strict';
import {
	createCodeRepairChallenge,
	runCodeRepairTests,
	safeEvaluateReturnLine
} from '../src/lib/engine/CodeRepairChallenge.ts';
import { BOT_SCRIPT_PRESETS, parseBotScript } from '../src/lib/engine/BotScriptEngine.ts';
import { createDaemonAgent, stepDaemonAgent } from '../src/lib/engine/CyberDaemonMath.ts';
import { getChunkInteractiveSpecs } from '../src/lib/engine/ProceduralChunkMath.ts';

test('Phase 9C CodeRepairChallenge safely evaluates all 5 bug templates without eval', () => {
	const seenTemplates = new Set<string>();
	const expectedFixes: Record<string, string> = {
		'voltage-gate': 'return voltage >= 220;',
		'street-lux': 'return lux < 35;',
		'relay-parity': 'return id % 2 === 0;',
		'power-ratio': 'return active * 2 >= total;',
		'thermal-guard': 'return load > 100 ? 100 : load;'
	};

	for (let s = 1; s < 40; s++) {
		const chal = createCodeRepairChallenge(`t-${s}`, s * 137, '3,4');
		seenTemplates.add(chal.templateId);
		assert.equal(chal.allPassed, false, `Initial buggy code for ${chal.templateId} should fail at least 1 test`);
		assert.equal(chal.quickPatches.length, 3, 'Expected 3 mobile quick-patch candidates');

		const fix = expectedFixes[chal.templateId];
		assert.ok(fix, `Missing expected fix map for ${chal.templateId}`);
		assert.ok(
			chal.quickPatches.some((p) => p.trim() === fix.trim()),
			`Quick patches should include working fix for ${chal.templateId}`
		);

		const solved = runCodeRepairTests(chal, fix);
		assert.equal(solved.allPassed, true, `Expected fix to pass all unit tests for ${chal.templateId}`);
		assert.equal(solved.solved, true);
		assert.ok(solved.testResults.every((r) => r.passed));
	}

	assert.equal(seenTemplates.size, 5, 'Expected all 5 software test templates to appear');
	// Safe evaluator also handles alternative valid expressions (Math.min)
	assert.equal(safeEvaluateReturnLine('return Math.min(load, 100);', { load: 140 }), 100);
	assert.equal(safeEvaluateReturnLine('return Math.min(load, 100);', { load: 60 }), 60);
});

test('Phase 9C BotScriptEngine parses semicolon DSL, resolves goto here & drives agent actions', () => {
	const bad = parseBotScript('fly_to_moon 99');
	assert.equal(bad.ok, false);

	const parsed = parseBotScript('goto 6 0; scan; harvest; light; wait 0.5; loop', { playerX: 4, playerZ: -2 });
	assert.equal(parsed.ok, true);
	assert.ok(parsed.program);
	assert.equal(parsed.program.instructions.length, 6);
	assert.equal(parsed.program.loop, true);

	const agent = createDaemonAgent('bot-script-test', 4901, 'crawler-guide', 0, 0, 0);
	agent.script = parsed.program;

	const ctx = {
		userX: 12,
		userY: 1.75,
		userZ: 12,
		userSpeed: 0,
		userTurnRate: 0,
		ddosActive: false,
		footprints: []
	};

	const firedEvents: string[] = [];
	for (let step = 0; step < 60; step++) {
		const res = stepDaemonAgent(agent, 0.05, ctx);
		if (res.scriptEvent) firedEvents.push(res.scriptEvent);
	}

	assert.ok(agent.x > 5.0, `Expected programmed bot to walk to x=6, reached x=${agent.x.toFixed(2)}`);
	assert.ok(firedEvents.includes('scan'), 'Expected script to trigger scan event');
	assert.ok(firedEvents.includes('harvest'), 'Expected script to trigger harvest event');
	assert.ok(firedEvents.includes('light'), 'Expected script to trigger light event');

	// Verify all presets parse cleanly with `goto here` context
	for (const preset of BOT_SCRIPT_PRESETS) {
		const pRes = parseBotScript(preset.script, { playerX: 3, playerZ: -5 });
		assert.equal(pRes.ok, true, `Preset ${preset.id} failed to parse: ${pRes.error}`);
	}
});

test('Phase 9C spawns software debug terminals in plaza, slums & blackout settlements', () => {
	assert.ok(getChunkInteractiveSpecs(2027, 0, 0, 'cyber-city').some((s) => s.kind === 'code-terminal'));
	assert.ok(getChunkInteractiveSpecs(2027, 3, 1, 'cyber-city').some((s) => s.kind === 'code-terminal')); // slums
	assert.ok(getChunkInteractiveSpecs(2027, 3, 4, 'cyber-city').some((s) => s.kind === 'code-terminal')); // blackout
});
