export interface BoxObstacle {
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
	topY: number;
	baseY?: number;
	slopeDirX?: number;
	slopeDirZ?: number;
	isStair?: boolean;
}

/**
 * Computes exact surface height at (x, z) for flat boxes or inclined motor/player launch slopes.
 * Pure TS with zero DOM/Three.js imports so Node unit tests & 60 FPS loops share the exact math.
 */
export function computeObstacleSurfaceY(x: number, z: number, obs: BoxObstacle): number {
	if (obs.slopeDirX === undefined || obs.slopeDirZ === undefined) {
		return obs.topY;
	}
	const cx = (obs.minX + obs.maxX) * 0.5;
	const cz = (obs.minZ + obs.maxZ) * 0.5;
	const halfLen =
		(Math.abs(obs.slopeDirX) * (obs.maxX - obs.minX) + Math.abs(obs.slopeDirZ) * (obs.maxZ - obs.minZ)) * 0.5 || 1;
	const proj = (x - cx) * obs.slopeDirX + (z - cz) * obs.slopeDirZ;
	const t = Math.max(0, Math.min(1, (proj + halfLen) / (2 * halfLen)));
	const base = obs.baseY ?? 0;
	return base + t * (obs.topY - base);
}

/**
 * Returns true if an actor occupying [feetY, feetY + actorHeight] horizontally collides with `obs`.
 * Actors step onto obstacles within `stepTol` of `surfaceY` and pass cleanly underneath floating blocks
 * whose `baseY` is at or above the actor's head (`feetY + actorHeight <= baseY + 0.05`).
 */
export function doesVerticalRangeOverlap(
	feetY: number,
	actorHeight: number,
	obs: BoxObstacle,
	surfaceY: number,
	stepTol: number
): boolean {
	if (feetY >= surfaceY - stepTol) return false;
	const base = obs.baseY ?? 0;
	if (feetY + actorHeight <= base + 0.05) return false;
	return true;
}

/**
 * Clamps upward jump motion when an actor's head strikes the underside (`baseY`) of a floating block.
 * Returns the clamped feetY if a ceiling hit occurs, otherwise null.
 */
export function computeCeilingClampY(
	prevFeetY: number,
	nextFeetY: number,
	actorHeight: number,
	obs: BoxObstacle
): number | null {
	const base = obs.baseY ?? 0;
	if (base <= 0.25) return null;
	if (prevFeetY + actorHeight <= base + 0.08 && nextFeetY + actorHeight > base) {
		return Math.max(0, base - actorHeight - 0.02);
	}
	return null;
}
