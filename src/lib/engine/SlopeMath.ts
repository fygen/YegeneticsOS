export interface BoxObstacle {
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
	topY: number;
	baseY?: number;
	slopeDirX?: number;
	slopeDirZ?: number;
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
