import type { DaemonAgentState, DaemonStepContext } from './CyberDaemonMath.ts';

export type BotScriptInstruction =
	| { op: 'goto'; x: number; z: number }
	| { op: 'patrol'; radius: number }
	| { op: 'follow'; durationSec: number }
	| { op: 'guard'; radius: number; durationSec: number }
	| { op: 'build'; kind: 'cube' | 'ramp' | 'bridge' }
	| { op: 'scan' }
	| { op: 'harvest' }
	| { op: 'light' }
	| { op: 'wait'; sec: number }
	| { op: 'return' }
	| { op: 'loop' };

export interface BotScriptProgram {
	raw: string;
	instructions: BotScriptInstruction[];
	pc: number;
	waitTimer: number;
	patrolCorner: number;
	loop: boolean;
	running: boolean;
	lastStepLabel: string;
}

export interface BotScriptPreset {
	id: string;
	labelKey: string;
	script: string;
}

export const BOT_SCRIPT_PRESETS: BotScriptPreset[] = [
	{ id: 'patrol-scan', labelKey: 'bots.script.presets.patrolScan', script: 'patrol 10; scan; wait 2; loop' },
	{ id: 'guard-perimeter', labelKey: 'bots.script.presets.guard', script: 'guard 8 10; scan; loop' },
	{ id: 'assist-build', labelKey: 'bots.script.presets.build', script: 'goto here; build cube; wait 1' },
	{ id: 'come-light', labelKey: 'bots.script.presets.comeLight', script: 'goto here; light; scan' },
	{ id: 'harvest-loop', labelKey: 'bots.script.presets.harvest', script: 'patrol 8; harvest; wait 3; loop' },
	{ id: 'return-home', labelKey: 'bots.script.presets.returnHome', script: 'return; wait 1' }
];

const PATROL_OFFSETS: ReadonlyArray<[number, number]> = [
	[1, 0],
	[0, 1],
	[-1, 0],
	[0, -1]
];

/**
 * Parses a semicolon-separated CommandBus-compatible bot script into a safe runtime AST.
 */
export function parseBotScript(
	raw: string,
	ctx?: { playerX: number; playerZ: number }
): { ok: boolean; program?: BotScriptProgram; error?: string } {
	const parts = raw
		.split(/[;\n]+/)
		.map((s) => s.trim())
		.filter((s) => s.length > 0 && !s.startsWith('#') && !s.startsWith('//'));

	if (parts.length === 0) {
		return { ok: false, error: 'Empty bot script' };
	}
	if (parts.length > 16) {
		return { ok: false, error: 'Max 16 instructions per script' };
	}

	const instructions: BotScriptInstruction[] = [];
	let hasLoop = false;

	for (const part of parts) {
		const tokens = part.split(/\s+/);
		const cmd = tokens[0].toLowerCase();

		if (cmd === 'loop') {
			hasLoop = true;
			instructions.push({ op: 'loop' });
		} else if (cmd === 'goto') {
			if (tokens[1]?.toLowerCase() === 'here') {
				instructions.push({
					op: 'goto',
					x: Math.round((ctx?.playerX ?? 0) * 10) / 10,
					z: Math.round((ctx?.playerZ ?? 0) * 10) / 10
				});
			} else {
				const x = Number(tokens[1]);
				const z = Number(tokens[2]);
				if (!Number.isFinite(x) || !Number.isFinite(z)) {
					return { ok: false, error: `Invalid goto coords in "${part}"` };
				}
				instructions.push({ op: 'goto', x, z });
			}
		} else if (cmd === 'patrol') {
			const radius = tokens[1] !== undefined ? Number(tokens[1]) : 10;
			if (!Number.isFinite(radius) || radius < 2 || radius > 48) {
				return { ok: false, error: `Invalid patrol radius (2-48) in "${part}"` };
			}
			instructions.push({ op: 'patrol', radius });
		} else if (cmd === 'follow') {
			const durationSec = tokens[1] !== undefined ? Number(tokens[1]) : 6;
			if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 60) {
				return { ok: false, error: `Invalid follow seconds in "${part}"` };
			}
			instructions.push({ op: 'follow', durationSec });
		} else if (cmd === 'wait') {
			const sec = tokens[1] !== undefined ? Number(tokens[1]) : 1.5;
			if (!Number.isFinite(sec) || sec <= 0 || sec > 30) {
				return { ok: false, error: `Invalid wait duration in "${part}"` };
			}
			instructions.push({ op: 'wait', sec });
		} else if (cmd === 'guard') {
			const radius = tokens[1] !== undefined ? Number(tokens[1]) : 8;
			const durationSec = tokens[2] !== undefined ? Number(tokens[2]) : 12;
			if (!Number.isFinite(radius) || radius < 2 || radius > 36) {
				return { ok: false, error: `Invalid guard radius (2-36) in "${part}"` };
			}
			if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 60) {
				return { ok: false, error: `Invalid guard seconds in "${part}"` };
			}
			instructions.push({ op: 'guard', radius, durationSec });
		} else if (cmd === 'build') {
			const rawKind = (tokens[1] || 'cube').toLowerCase();
			if (rawKind !== 'cube' && rawKind !== 'ramp' && rawKind !== 'bridge') {
				return { ok: false, error: `Invalid build kind "${rawKind}" (use cube|ramp|bridge)` };
			}
			instructions.push({ op: 'build', kind: rawKind });
		} else if (cmd === 'scan' || cmd === 'harvest' || cmd === 'light' || cmd === 'return') {
			instructions.push({ op: cmd });
		} else {
			return { ok: false, error: `Unknown command "${cmd}"` };
		}
	}

	return {
		ok: true,
		program: {
			raw: raw.trim(),
			instructions,
			pc: 0,
			waitTimer: 0,
			patrolCorner: 0,
			loop: hasLoop,
			running: true,
			lastStepLabel: `SCRIPT [1/${instructions.length}] ${parts[0].toUpperCase()}`
		}
	};
}

function advancePc(prog: BotScriptProgram): 'finished' | undefined {
	prog.waitTimer = 0;
	prog.pc += 1;
	if (prog.pc >= prog.instructions.length) {
		if (prog.loop) {
			prog.pc = 0;
			return undefined;
		}
		prog.running = false;
		prog.lastStepLabel = 'SCRIPT DONE';
		return 'finished';
	}
	return undefined;
}

/**
 * Advances a programmed Daemon one frame along its script AST.
 */
export function stepBotScriptOnAgent(
	agent: DaemonAgentState,
	dt: number,
	ctx: DaemonStepContext
): {
	handled: boolean;
	event?: 'scan' | 'harvest' | 'light' | 'build' | 'guard-pulse' | 'finished';
	buildKind?: 'cube' | 'ramp' | 'bridge';
} {
	const prog = agent.script;
	if (!prog || !prog.running || prog.instructions.length === 0) {
		return { handled: false };
	}

	if (prog.pc >= prog.instructions.length) {
		prog.pc = 0;
	}
	const ins = prog.instructions[prog.pc];
	const labelPrefix = `SCRIPT [${prog.pc + 1}/${prog.instructions.length}]`;
	const moveSpeed = 6.8;

	if (ins.op === 'loop') {
		prog.pc = 0;
		prog.waitTimer = 0;
		agent.state = 'SYNC';
		agent.statusLabel = `${labelPrefix} LOOP`;
		return { handled: true };
	}

	if (ins.op === 'build') {
		agent.state = 'SYNC';
		agent.handshakeTimer = 0.7;
		agent.speed = 0;
		agent.statusLabel = `${labelPrefix} BUILD ${ins.kind.toUpperCase()}`;
		prog.lastStepLabel = agent.statusLabel;
		advancePc(prog);
		return { handled: true, event: 'build', buildKind: ins.kind };
	}

	if (ins.op === 'scan' || ins.op === 'harvest' || ins.op === 'light') {
		agent.state = 'SYNC';
		agent.handshakeTimer = 0.65;
		agent.speed = 0;
		agent.statusLabel = `${labelPrefix} ${ins.op.toUpperCase()}`;
		prog.lastStepLabel = agent.statusLabel;
		advancePc(prog);
		return { handled: true, event: ins.op };
	}

	if (ins.op === 'wait') {
		if (prog.waitTimer <= 0) prog.waitTimer = ins.sec;
		prog.waitTimer -= dt;
		agent.state = 'IDLE';
		agent.speed = 0;
		agent.statusLabel = `${labelPrefix} WAIT ${Math.max(0, prog.waitTimer).toFixed(1)}s`;
		prog.lastStepLabel = agent.statusLabel;
		if (prog.waitTimer <= 0) {
			const done = advancePc(prog);
			return { handled: true, event: done };
		}
		return { handled: true };
	}

	if (ins.op === 'guard') {
		const startedPulse = prog.waitTimer <= 0;
		if (startedPulse) prog.waitTimer = ins.durationSec;
		prog.waitTimer -= dt;
		agent.guardRadius = ins.radius;
		const ang = agent.phase * 1.1;
		const gx = agent.homeX + Math.cos(ang) * ins.radius;
		const gz = agent.homeZ + Math.sin(ang) * ins.radius;
		const dx = gx - agent.x;
		const dz = gz - agent.z;
		const d = Math.hypot(dx, dz);
		agent.state = 'EXECUTE';
		agent.alert = false;
		if (d > 0.5) {
			agent.yaw = Math.atan2(-dx, -dz);
			agent.speed = 6.2;
			agent.x += (dx / d) * Math.min(d, agent.speed * dt);
			agent.z += (dz / d) * Math.min(d, agent.speed * dt);
		} else {
			agent.speed = 0;
		}
		agent.statusLabel = `${labelPrefix} GUARD ${Math.max(0, prog.waitTimer).toFixed(0)}s`;
		prog.lastStepLabel = agent.statusLabel;
		if (prog.waitTimer <= 0) {
			const done = advancePc(prog);
			return { handled: true, event: done ?? (startedPulse ? 'guard-pulse' : undefined) };
		}
		return { handled: true, event: startedPulse ? 'guard-pulse' : undefined };
	}

	if (ins.op === 'follow') {
		if (prog.waitTimer <= 0) prog.waitTimer = ins.durationSec;
		prog.waitTimer -= dt;
		const dx = ctx.userX - agent.x;
		const dz = ctx.userZ - agent.z;
		const dist = Math.hypot(dx, dz);
		agent.yaw = Math.atan2(-dx, -dz);
		agent.state = 'SYNC';
		if (dist > 3.2) {
			agent.speed = 6.5;
			agent.x += (dx / dist) * agent.speed * dt;
			agent.z += (dz / dist) * agent.speed * dt;
		} else {
			agent.speed = 0;
		}
		agent.statusLabel = `${labelPrefix} FOLLOW ${Math.max(0, prog.waitTimer).toFixed(0)}s`;
		prog.lastStepLabel = agent.statusLabel;
		if (prog.waitTimer <= 0) {
			const done = advancePc(prog);
			return { handled: true, event: done };
		}
		return { handled: true };
	}

	// Movement instructions: goto, patrol, return
	let tx = agent.homeX;
	let tz = agent.homeZ;
	if (ins.op === 'goto') {
		tx = ins.x;
		tz = ins.z;
	} else if (ins.op === 'patrol') {
		const [ox, oz] = PATROL_OFFSETS[prog.patrolCorner % 4];
		tx = agent.homeX + ox * ins.radius;
		tz = agent.homeZ + oz * ins.radius;
	}

	const dx = tx - agent.x;
	const dz = tz - agent.z;
	const d = Math.hypot(dx, dz);
	agent.state = 'EXECUTE';
	agent.alert = false;
	agent.statusLabel = `${labelPrefix} ${ins.op.toUpperCase()}`;
	prog.lastStepLabel = agent.statusLabel;

	if (d > 0.75) {
		agent.yaw = Math.atan2(-dx, -dz);
		agent.speed = moveSpeed;
		const step = Math.min(d, moveSpeed * dt);
		agent.x += (dx / d) * step;
		agent.z += (dz / d) * step;
	} else {
		agent.speed = 0;
		if (ins.op === 'patrol') {
			prog.patrolCorner = (prog.patrolCorner + 1) % 4;
		}
		const done = advancePc(prog);
		return { handled: true, event: done };
	}

	return { handled: true };
}
