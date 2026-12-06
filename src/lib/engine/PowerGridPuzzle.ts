import { mulberry32 } from './PurgeCollapseMath.ts';

export const DIR_NORTH = 1;
export const DIR_EAST = 2;
export const DIR_SOUTH = 4;
export const DIR_WEST = 8;

export type PipeKind = 'straight' | 'corner' | 'tee' | 'cross';

export interface CircuitCell {
	row: number;
	col: number;
	kind: PipeKind;
	rot: number;
	solutionRot: number;
	mask: number;
	powered: boolean;
	isStart: boolean;
	isEnd: boolean;
	onPath: boolean;
}

export interface CircuitPuzzleState {
	id: string;
	label: string;
	tier: 1 | 2;
	size: number;
	startRow: number;
	endRow: number;
	rewardCredits: number;
	rewardEnergy: number;
	solved: boolean;
	cells: CircuitCell[][];
}

export interface WorldConduitChainState {
	id: string;
	nodes: Array<{
		rot: number;
		requiredRot: number;
		powered: boolean;
	}>;
	poweredCount: number;
	completed: boolean;
}

export function getBaseMask(kind: PipeKind): number {
	switch (kind) {
		case 'straight':
			return DIR_NORTH | DIR_SOUTH;
		case 'corner':
			return DIR_NORTH | DIR_EAST;
		case 'tee':
			return DIR_NORTH | DIR_EAST | DIR_WEST;
		case 'cross':
			return DIR_NORTH | DIR_EAST | DIR_SOUTH | DIR_WEST;
	}
}

export function rotateMask(mask: number, rotSteps: number): number {
	const steps = ((rotSteps % 4) + 4) % 4;
	let out = mask;
	for (let s = 0; s < steps; s++) {
		let next = 0;
		if (out & DIR_NORTH) next |= DIR_EAST;
		if (out & DIR_EAST) next |= DIR_SOUTH;
		if (out & DIR_SOUTH) next |= DIR_WEST;
		if (out & DIR_WEST) next |= DIR_NORTH;
		out = next;
	}
	return out;
}

function findMatchingPipeAndRot(requiredMask: number): { kind: PipeKind; solutionRot: number } {
	const candidates: PipeKind[] = ['straight', 'corner', 'tee', 'cross'];
	for (const kind of candidates) {
		const base = getBaseMask(kind);
		for (let r = 0; r < 4; r++) {
			const m = rotateMask(base, r);
			if ((m & requiredMask) === requiredMask) {
				return { kind, solutionRot: r };
			}
		}
	}
	return { kind: 'cross', solutionRot: 0 };
}

/**
 * Generates a deterministic, guaranteed-solvable 3x3 (Tier 1) or 4x4 (Tier 2)
 * rotating energy conduit grid with live BFS flow tracking.
 */
export function createCircuitPuzzle(
	id: string,
	seed: number,
	tier: 1 | 2,
	label: string
): CircuitPuzzleState {
	const rng = mulberry32(seed);
	const size = tier === 1 ? 3 : 4;
	const startRow = Math.floor(rng() * size);
	const endRow = Math.floor(rng() * size);

	// Carve a monotonic non-repeating path from (startRow, 0) to (endRow, size - 1)
	const path: Array<{ row: number; col: number }> = [];
	const midCol = tier === 1 ? 1 : 1 + Math.floor(rng() * 2);
	let r = startRow;
	let c = 0;
	path.push({ row: r, col: c });
	while (c < midCol) {
		c += 1;
		path.push({ row: r, col: c });
	}
	while (r !== endRow) {
		r += r < endRow ? 1 : -1;
		path.push({ row: r, col: c });
	}
	while (c < size - 1) {
		c += 1;
		path.push({ row: r, col: c });
	}

	const pathDirMap = new Map<string, number>();
	for (let i = 0; i < path.length; i++) {
		const cur = path[i];
		let req = 0;
		if (i === 0) req |= DIR_WEST;
		if (i === path.length - 1) req |= DIR_EAST;

		if (i > 0) {
			const prev = path[i - 1];
			if (prev.row < cur.row) req |= DIR_NORTH;
			else if (prev.row > cur.row) req |= DIR_SOUTH;
			else if (prev.col < cur.col) req |= DIR_WEST;
			else if (prev.col > cur.col) req |= DIR_EAST;
		}
		if (i < path.length - 1) {
			const nxt = path[i + 1];
			if (nxt.row < cur.row) req |= DIR_NORTH;
			else if (nxt.row > cur.row) req |= DIR_SOUTH;
			else if (nxt.col < cur.col) req |= DIR_WEST;
			else if (nxt.col > cur.col) req |= DIR_EAST;
		}
		pathDirMap.set(`${cur.row},${cur.col}`, req);
	}

	const decoyKinds: PipeKind[] = ['straight', 'corner', 'tee'];
	const cells: CircuitCell[][] = [];
	for (let row = 0; row < size; row++) {
		const rowCells: CircuitCell[] = [];
		for (let col = 0; col < size; col++) {
			const req = pathDirMap.get(`${row},${col}`);
			if (req !== undefined) {
				const { kind, solutionRot } = findMatchingPipeAndRot(req);
				// Scramble path tiles cleanly off solutionRot (avoid trivial pre-solved state)
				const offset = kind === 'cross' ? 0 : 1 + Math.floor(rng() * 3);
				const rot = (solutionRot + offset) % 4;
				rowCells.push({
					row,
					col,
					kind,
					rot,
					solutionRot,
					mask: rotateMask(getBaseMask(kind), rot),
					powered: false,
					isStart: row === startRow && col === 0,
					isEnd: row === endRow && col === size - 1,
					onPath: true
				});
			} else {
				const kind = decoyKinds[Math.floor(rng() * decoyKinds.length)];
				const rot = Math.floor(rng() * 4);
				rowCells.push({
					row,
					col,
					kind,
					rot,
					solutionRot: rot,
					mask: rotateMask(getBaseMask(kind), rot),
					powered: false,
					isStart: false,
					isEnd: false,
					onPath: false
				});
			}
		}
		cells.push(rowCells);
	}

	let puzzle = evaluateCircuitPuzzle({
		id,
		label,
		tier,
		size,
		startRow,
		endRow,
		rewardCredits: tier === 1 ? 120 : 250,
		rewardEnergy: tier === 1 ? 50 : 90,
		solved: false,
		cells
	});

	// Safety: if a scrambled path accidentally aligned an alternate route, perturb first non-cross path tile
	if (puzzle.solved) {
		for (const p of path) {
			const cell = puzzle.cells[p.row][p.col];
			if (cell.kind !== 'cross') {
				puzzle = rotatePuzzleCell(puzzle, p.row, p.col);
				if (!puzzle.solved) break;
			}
		}
	}

	return puzzle;
}

/**
 * Evaluates live BFS power flow from IN (west edge of startRow) across matching ports to OUT (east edge of endRow).
 */
export function evaluateCircuitPuzzle(puzzle: CircuitPuzzleState): CircuitPuzzleState {
	const size = puzzle.size;
	const cells: CircuitCell[][] = puzzle.cells.map((row) =>
		row.map((cell) => ({
			...cell,
			mask: rotateMask(getBaseMask(cell.kind), cell.rot),
			powered: false
		}))
	);

	const queue: Array<[number, number]> = [];
	const startCell = cells[puzzle.startRow]?.[0];
	if (startCell && (startCell.mask & DIR_WEST) !== 0) {
		startCell.powered = true;
		queue.push([puzzle.startRow, 0]);
	}

	const neighbors: Array<{ dr: number; dc: number; outBit: number; inBit: number }> = [
		{ dr: -1, dc: 0, outBit: DIR_NORTH, inBit: DIR_SOUTH },
		{ dr: 0, dc: 1, outBit: DIR_EAST, inBit: DIR_WEST },
		{ dr: 1, dc: 0, outBit: DIR_SOUTH, inBit: DIR_NORTH },
		{ dr: 0, dc: -1, outBit: DIR_WEST, inBit: DIR_EAST }
	];

	let head = 0;
	while (head < queue.length) {
		const [r, c] = queue[head++];
		const cur = cells[r][c];
		for (const n of neighbors) {
			if ((cur.mask & n.outBit) === 0) continue;
			const nr = r + n.dr;
			const nc = c + n.dc;
			if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
			const next = cells[nr][nc];
			if (next.powered || (next.mask & n.inBit) === 0) continue;
			next.powered = true;
			queue.push([nr, nc]);
		}
	}

	const endCell = cells[puzzle.endRow]?.[size - 1];
	const solved = Boolean(endCell && endCell.powered && (endCell.mask & DIR_EAST) !== 0);

	return {
		...puzzle,
		solved,
		cells
	};
}

export function rotatePuzzleCell(puzzle: CircuitPuzzleState, row: number, col: number): CircuitPuzzleState {
	if (row < 0 || row >= puzzle.size || col < 0 || col >= puzzle.size) return puzzle;
	const updated: CircuitPuzzleState = {
		...puzzle,
		cells: puzzle.cells.map((rCells, rIdx) =>
			rIdx !== row
				? rCells
				: rCells.map((cell, cIdx) => (cIdx !== col ? cell : { ...cell, rot: (cell.rot + 1) % 4 }))
		)
	};
	return evaluateCircuitPuzzle(updated);
}

/**
 * In-world 3D rotatable conduit relay chain (3 nodes in series feeding a skyscraper or relay).
 */
export function createWorldConduitChain(id: string, seed: number): WorldConduitChainState {
	const rng = mulberry32(seed);
	const nodes: WorldConduitChainState['nodes'] = [];
	for (let i = 0; i < 3; i++) {
		const requiredRot = Math.floor(rng() * 4);
		const offset = i === 0 ? 1 : 1 + Math.floor(rng() * 3);
		nodes.push({
			rot: (requiredRot + offset) % 4,
			requiredRot,
			powered: false
		});
	}
	return evaluateWorldConduitChain({ id, nodes, poweredCount: 0, completed: false });
}

export function evaluateWorldConduitChain(chain: WorldConduitChainState): WorldConduitChainState {
	let stillLit = true;
	let poweredCount = 0;
	const nodes = chain.nodes.map((n) => {
		const aligned = n.rot % 2 === n.requiredRot % 2;
		stillLit = stillLit && aligned;
		if (stillLit) poweredCount++;
		return { ...n, powered: stillLit };
	});
	return {
		...chain,
		nodes,
		poweredCount,
		completed: poweredCount === nodes.length
	};
}

export function rotateWorldConduitNode(chain: WorldConduitChainState, index: number): WorldConduitChainState {
	if (index < 0 || index >= chain.nodes.length) return chain;
	const nodes = chain.nodes.map((n, i) => (i === index ? { ...n, rot: (n.rot + 1) % 4 } : n));
	return evaluateWorldConduitChain({ ...chain, nodes });
}
