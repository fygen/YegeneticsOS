import { mulberry32 } from './PurgeCollapseMath.ts';

export interface CodeTestCaseResult {
	name: string;
	input: string;
	expected: string;
	actual: string;
	passed: boolean;
}

export interface CodeRepairChallengeState {
	id: string;
	templateId: string;
	title: string;
	description: string;
	chunkKey: string;
	prefixLines: string[];
	buggyLine: string;
	currentLine: string;
	suffixLines: string[];
	quickPatches: string[];
	testResults: CodeTestCaseResult[];
	allPassed: boolean;
	solved: boolean;
	rewardCredits: number;
	rewardEnergy: number;
}

interface TestVector {
	name: string;
	inputLabel: string;
	vars: Record<string, number>;
	expected: boolean | number;
}

interface ChallengeTemplate {
	templateId: string;
	title: string;
	description: string;
	prefixLines: string[];
	buggyLine: string;
	correctLine: string;
	distractorLines: [string, string];
	suffixLines: string[];
	vectors: TestVector[];
}

const TEMPLATES: ChallengeTemplate[] = [
	{
		templateId: 'voltage-gate',
		title: 'VOLTAJ EŞİK KONTROLÜ',
		description: 'Şebeke en az 220V olduğunda güç hattını açmalı.',
		prefixLines: ['function isGridReady(voltage) {'],
		buggyLine: '  return voltage <= 220;',
		correctLine: '  return voltage >= 220;',
		distractorLines: ['  return voltage < 220;', '  return voltage === 0;'],
		suffixLines: ['}'],
		vectors: [
			{ name: 'Yüksek Voltaj', inputLabel: '240', vars: { voltage: 240 }, expected: true },
			{ name: 'Alt Sınır (220V)', inputLabel: '220', vars: { voltage: 220 }, expected: true },
			{ name: 'Düşük Voltaj', inputLabel: '110', vars: { voltage: 110 }, expected: false }
		]
	},
	{
		templateId: 'street-lux',
		title: 'SOKAK AYDINLATMA SENSÖRÜ',
		description: 'Ortam ışığı 35 lüx altına düştüğünde sokak lambaları yanmalı.',
		prefixLines: ['function shouldLightLamp(lux) {'],
		buggyLine: '  return lux > 35;',
		correctLine: '  return lux < 35;',
		distractorLines: ['  return lux >= 35;', '  return lux === 100;'],
		suffixLines: ['}'],
		vectors: [
			{ name: 'Gece Karanlığı', inputLabel: '10', vars: { lux: 10 }, expected: true },
			{ name: 'Alacakaranlık', inputLabel: '28', vars: { lux: 28 }, expected: true },
			{ name: 'Gündüz Işığı', inputLabel: '80', vars: { lux: 80 }, expected: false }
		]
	},
	{
		templateId: 'relay-parity',
		title: 'ÇİFT DÜĞÜM DENGELEME',
		description: 'Yalnızca çift ID değerine sahip röleler ana hatta bağlanmalı.',
		prefixLines: ['function isPrimaryNode(id) {'],
		buggyLine: '  return id % 2 !== 0;',
		correctLine: '  return id % 2 === 0;',
		distractorLines: ['  return id % 3 === 0;', '  return id < 0;'],
		suffixLines: ['}'],
		vectors: [
			{ name: 'Düğüm #4', inputLabel: '4', vars: { id: 4 }, expected: true },
			{ name: 'Düğüm #12', inputLabel: '12', vars: { id: 12 }, expected: true },
			{ name: 'Düğüm #7', inputLabel: '7', vars: { id: 7 }, expected: false }
		]
	},
	{
		templateId: 'power-ratio',
		title: 'YEDEK KAPASİTE ORANI',
		description: 'Aktif ünite sayısı toplamın en az yarısı (%50) ise güç açılmalı.',
		prefixLines: ['function hasReserve(active, total) {'],
		buggyLine: '  return active * 2 < total;',
		correctLine: '  return active * 2 >= total;',
		distractorLines: ['  return active >= total;', '  return active + total < 2;'],
		suffixLines: ['}'],
		vectors: [
			{ name: '3 / 4 Aktif', inputLabel: '3, 4', vars: { active: 3, total: 4 }, expected: true },
			{ name: '2 / 4 Sınır', inputLabel: '2, 4', vars: { active: 2, total: 4 }, expected: true },
			{ name: '1 / 4 Yetersiz', inputLabel: '1, 4', vars: { active: 1, total: 4 }, expected: false }
		]
	},
	{
		templateId: 'thermal-guard',
		title: 'AŞIRI YÜK SINIRLAYICI',
		description: 'Yük 100 üstüne çıktığında sıfırlamak yerine 100 değerinde sabitle.',
		prefixLines: ['function clampLoad(load) {'],
		buggyLine: '  return load > 100 ? 0 : load;',
		correctLine: '  return load > 100 ? 100 : load;',
		distractorLines: ['  return load > 100 ? 200 : load;', '  return load - 100;'],
		suffixLines: ['}'],
		vectors: [
			{ name: 'Aşırı Yük (135)', inputLabel: '135', vars: { load: 135 }, expected: 100 },
			{ name: 'Tam Sınır (100)', inputLabel: '100', vars: { load: 100 }, expected: 100 },
			{ name: 'Normal Yük (65)', inputLabel: '65', vars: { load: 65 }, expected: 65 }
		]
	}
];

function evalNumericExpr(expr: string, vars: Record<string, number>): number | null {
	const clean = expr.trim();
	// Direct Math.min(a, b) / Math.max(a, b)
	const mathMatch = /^Math\.(min|max)\(([^,]+),([^)]+)\)$/.exec(clean);
	if (mathMatch) {
		const left = evalNumericExpr(mathMatch[2], vars);
		const right = evalNumericExpr(mathMatch[3], vars);
		if (left === null || right === null) return null;
		return mathMatch[1] === 'min' ? Math.min(left, right) : Math.max(left, right);
	}
	// Parentheses wrap
	if (clean.startsWith('(') && clean.endsWith(')')) {
		return evalNumericExpr(clean.slice(1, -1), vars);
	}
	// Binary arithmetic (+, -, *, /, %) preserving low-precedence +,- before *,/,%
	for (const op of ['+', '-', '*', '/', '%'] as const) {
		let depth = 0;
		for (let i = clean.length - 1; i >= 1; i--) {
			const ch = clean[i];
			if (ch === ')') depth++;
			else if (ch === '(') depth--;
			else if (depth === 0 && ch === op) {
				const l = evalNumericExpr(clean.slice(0, i), vars);
				const r = evalNumericExpr(clean.slice(i + 1), vars);
				if (l === null || r === null) continue;
				if (op === '+') return l + r;
				if (op === '-') return l - r;
				if (op === '*') return l * r;
				if (op === '/') return r === 0 ? NaN : l / r;
				return r === 0 ? NaN : l % r;
			}
		}
	}
	if (/^-?\d+(\.\d+)?$/.test(clean)) return Number(clean);
	if (Object.prototype.hasOwnProperty.call(vars, clean)) return vars[clean];
	return null;
}

function evalComparison(expr: string, vars: Record<string, number>): boolean | null {
	const ops = ['===', '!==', '>=', '<=', '==', '!=', '>', '<'] as const;
	for (const op of ops) {
		const idx = expr.indexOf(op);
		if (idx > 0) {
			const left = evalNumericExpr(expr.slice(0, idx), vars);
			const right = evalNumericExpr(expr.slice(idx + op.length), vars);
			if (left === null || right === null) return null;
			switch (op) {
				case '===':
				case '==':
					return left === right;
				case '!==':
				case '!=':
					return left !== right;
				case '>=':
					return left >= right;
				case '<=':
					return left <= right;
				case '>':
					return left > right;
				case '<':
					return left < right;
			}
		}
	}
	return null;
}

/**
 * Safely evaluates a single-line JS return expression without using `eval` or `Function`.
 */
export function safeEvaluateReturnLine(
	userLine: string,
	vars: Record<string, number>
): boolean | number | null {
	let body = userLine.trim().replace(/;+\s*$/, '');
	if (body.startsWith('return ')) {
		body = body.slice('return '.length).trim();
	}
	if (!body) return null;

	// Support ternary `cond ? a : b`
	const qIdx = body.indexOf('?');
	const cIdx = body.lastIndexOf(':');
	if (qIdx > 0 && cIdx > qIdx) {
		const cond = evalComparison(body.slice(0, qIdx).trim(), vars);
		if (cond === null) return null;
		const branchExpr = cond ? body.slice(qIdx + 1, cIdx) : body.slice(cIdx + 1);
		const num = evalNumericExpr(branchExpr, vars);
		if (num !== null) return num;
		return evalComparison(branchExpr, vars);
	}

	const cmp = evalComparison(body, vars);
	if (cmp !== null) return cmp;
	return evalNumericExpr(body, vars);
}

function evaluateVectors(tpl: ChallengeTemplate, line: string): CodeTestCaseResult[] {
	return tpl.vectors.map((v) => {
		const res = safeEvaluateReturnLine(line, v.vars);
		const actual = res === null ? 'SYNTAX_ERR' : String(res);
		const expected = String(v.expected);
		return {
			name: v.name,
			input: v.inputLabel,
			expected,
			actual,
			passed: res !== null && res === v.expected
		};
	});
}

export function createCodeRepairChallenge(
	id: string,
	seed: number,
	chunkKey: string
): CodeRepairChallengeState {
	const rng = mulberry32(seed);
	const tpl = TEMPLATES[Math.floor(rng() * TEMPLATES.length)];
	const candidates = [tpl.correctLine, tpl.distractorLines[0], tpl.distractorLines[1]];
	// Deterministic Fisher-Yates shuffle for quick patch choices
	for (let i = candidates.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		const tmp = candidates[i];
		candidates[i] = candidates[j];
		candidates[j] = tmp;
	}
	const testResults = evaluateVectors(tpl, tpl.buggyLine);
	return {
		id,
		templateId: tpl.templateId,
		title: tpl.title,
		description: tpl.description,
		chunkKey,
		prefixLines: [...tpl.prefixLines],
		buggyLine: tpl.buggyLine,
		currentLine: tpl.buggyLine,
		suffixLines: [...tpl.suffixLines],
		quickPatches: candidates,
		testResults,
		allPassed: testResults.every((t) => t.passed),
		solved: false,
		rewardCredits: 160,
		rewardEnergy: 65
	};
}

export function runCodeRepairTests(
	state: CodeRepairChallengeState,
	submittedLine: string
): CodeRepairChallengeState {
	const tpl = TEMPLATES.find((t) => t.templateId === state.templateId) ?? TEMPLATES[0];
	const testResults = evaluateVectors(tpl, submittedLine);
	const allPassed = testResults.every((t) => t.passed);
	return {
		...state,
		currentLine: submittedLine,
		testResults,
		allPassed,
		solved: state.solved || allPassed
	};
}
