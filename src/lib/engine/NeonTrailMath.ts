export interface TrailSegment {
	id: string;
	ownerId: string;
	ownerName: string;
	color: string;
	ax: number;
	ay: number;
	az: number;
	bx: number;
	by: number;
	bz: number;
	roll: number;
	height: number;
	age: number;
	maxAge: number;
}

export type TrailInteractionResult =
	| { kind: 'none' }
	| { kind: 'ride'; surfaceY: number; slopeTilt: number; segId: string }
	| { kind: 'crash'; killerId: string; killerName: string; segId: string };

export interface TrailActorProbe {
	id: string;
	x: number;
	y: number;
	z: number;
	speed: number;
	radius?: number;
}

function clamp(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

/**
 * Advances ages and removes expired segments (`maxAge <= 0` means permanent until manual clear).
 */
export function pruneTrailSegments(segments: TrailSegment[], dt: number): TrailSegment[] {
	const out: TrailSegment[] = [];
	for (let i = 0; i < segments.length; i++) {
		const s = segments[i];
		s.age += dt;
		if (s.maxAge <= 0 || s.age < s.maxAge) {
			out.push(s);
		}
	}
	return out;
}

/**
 * Evaluates an actor against banked neon energy ribbons:
 * - Tilted trails (|roll| >= 0.14 rad) act as rideable/walkable dynamic ramps when approached across the lean slope.
 * - High-speed broadside hits (speed >= crashSpeedMin) against the wall core cause DE-SYNCED, preserving a self-tail buffer.
 */
export function evaluateTrailInteraction(
	actor: TrailActorProbe,
	segments: readonly TrailSegment[],
	opts?: { selfGraceSec?: number; crashSpeedMin?: number }
): TrailInteractionResult {
	const selfGraceSec = opts?.selfGraceSec ?? 1.2;
	const crashSpeedMin = opts?.crashSpeedMin ?? 9.5;
	const radius = actor.radius ?? 0.45;

	let bestRide: { surfaceY: number; slopeTilt: number; segId: string } | null = null;

	for (let i = 0; i < segments.length; i++) {
		const seg = segments[i];
		if (seg.ownerId === actor.id && seg.age < selfGraceSec) continue;

		const dx = seg.bx - seg.ax;
		const dz = seg.bz - seg.az;
		const lenSq = dx * dx + dz * dz;
		if (lenSq < 1e-4) continue;
		const len = Math.sqrt(lenSq);

		const t = clamp(((actor.x - seg.ax) * dx + (actor.z - seg.az) * dz) / lenSq, 0, 1);
		const cx = seg.ax + dx * t;
		const cz = seg.az + dz * t;
		const baseY = seg.ay + (seg.by - seg.ay) * t;

		// Right-hand lateral normal of segment direction
		const nx = -dz / len;
		const nz = dx / len;
		const latSigned = (actor.x - cx) * nx + (actor.z - cz) * nz;
		const dist = Math.abs(latSigned);

		const absRoll = Math.abs(seg.roll);
		const effHeight = Math.max(0.65, Math.cos(Math.min(1.2, absRoll)) * seg.height);
		const tiltOffset = Math.sin(seg.roll) * seg.height * 1.45;
		const tiltWidth = Math.min(2.4, Math.abs(tiltOffset));

		// Check banked rideable ramp first so riders climb slanted trails cleanly instead of crashing
		if (absRoll >= 0.14 && dist <= tiltWidth + radius + 0.2) {
			const sameLeanSide = tiltOffset === 0 ? true : latSigned * tiltOffset >= -0.35;
			if (
				sameLeanSide &&
				actor.y >= baseY - 0.45 &&
				actor.y <= baseY + effHeight + 1.0
			) {
				const normSpan = Math.max(0.45, tiltWidth);
				// Near the spine (dist ~ 0 -> highest or edge?): base leans toward tiltOffset; outer lip is lower when climbing up toward spine!
				const progress = clamp(1 - dist / normSpan, 0, 1);
				const surfaceY = baseY + 0.15 + progress * effHeight;
				if (!bestRide || surfaceY > bestRide.surfaceY) {
					bestRide = { surfaceY, slopeTilt: Math.abs(Math.sin(absRoll)), segId: seg.id };
				}
				continue;
			}
		}

		// Otherwise check high-speed crash into upright trail wall
		if (
			dist <= 0.42 + radius &&
			actor.y < baseY + effHeight - 0.15 &&
			actor.y + 1.45 > baseY &&
			actor.speed >= crashSpeedMin
		) {
			return {
				kind: 'crash',
				killerId: seg.ownerId,
				killerName: seg.ownerName,
				segId: seg.id
			};
		}
	}

	if (bestRide) {
		return { kind: 'ride', ...bestRide };
	}
	return { kind: 'none' };
}

/**
 * Computes lateral raycast clearance distance for Moto AI steering away from nearby neon trails.
 */
export function senseTrailObstacleDist(
	x: number,
	y: number,
	z: number,
	dirX: number,
	dirZ: number,
	maxDist: number,
	segments: readonly TrailSegment[],
	selfId: string
): number {
	let minHit = maxDist;
	for (let i = 0; i < segments.length; i++) {
		const s = segments[i];
		if (s.ownerId === selfId && s.age < 1.2) continue;
		const midY = (s.ay + s.by) * 0.5;
		if (y > midY + s.height + 0.5 || y + 1.5 < midY) continue;

		// Sample ray at 2.5m, 5.0m, 7.5m for fast O(N) feeler
		for (let step = 2.0; step <= maxDist; step += 2.0) {
			if (step >= minHit) break;
			const px = x + dirX * step;
			const pz = z + dirZ * step;
			const dx = s.bx - s.ax;
			const dz = s.bz - s.az;
			const l2 = dx * dx + dz * dz;
			if (l2 < 1e-4) continue;
			const t = clamp(((px - s.ax) * dx + (pz - s.az) * dz) / l2, 0, 1);
			const cx = s.ax + dx * t;
			const cz = s.az + dz * t;
			const d = Math.hypot(px - cx, pz - cz);
			if (d <= 1.25) {
				minHit = step;
				break;
			}
		}
	}
	return minHit;
}
