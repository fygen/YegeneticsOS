import * as THREE from 'three';
import type { SwingStyle } from '$lib/types';

export interface ArenaBounds {
	minX: number;
	maxX: number;
	minY: number;
	maxY: number;
	minZ: number;
	maxZ: number;
}

export interface ArenaBox {
	minX: number;
	maxX: number;
	minY: number;
	maxY: number;
	minZ: number;
	maxZ: number;
}

export interface DiscState {
	id: string;
	ownerId: string;
	ownerName: string;
	color: string;
	pos: THREE.Vector3;
	vel: THREE.Vector3;
	spin: THREE.Vector3;
	style: SwingStyle;
	bouncesLeft: number;
	maxBounces: number;
	age: number;
	maxAge: number;
	returning: boolean;
	active: boolean;
	radius: number;
}

export interface BounceImpact {
	point: THREE.Vector3;
	normal: THREE.Vector3;
}

export interface StepDiscResult {
	bounces: BounceImpact[];
	caught: boolean;
}

const MAGNUS_FACTOR = 0.085;
const SPIN_BOUNCE_BITE = 0.042;
const BOUNCE_DAMPING = 0.94;
const RETURN_SPEED = 32;

const _tmpCross = new THREE.Vector3();
const _tmpDelta = new THREE.Vector3();
const _tmpReturnDir = new THREE.Vector3();

/**
 * Computes initial velocity and Magnus spin vectors matching Mount & Blade-style directional swings.
 */
export function computeLaunchVectors(
	forward: THREE.Vector3,
	right: THREE.Vector3,
	up: THREE.Vector3,
	style: SwingStyle,
	chargePct: number
): { vel: THREE.Vector3; spin: THREE.Vector3 } {
	const c = Math.max(0, Math.min(1, chargePct));
	const baseSpeed = 29 + c * 8;
	const fwd = forward.clone().normalize();
	const rgt = right.clone().normalize();
	const upv = up.clone().normalize();

	if (style === 'forehand') {
		// Left -> Right swing: launch slightly left so Magnus curve sweeps right back onto target
		const dir = fwd.clone().addScaledVector(rgt, -(0.22 + c * 0.14)).normalize();
		const spin = upv.clone().multiplyScalar(9.5 + c * 6.5);
		return { vel: dir.multiplyScalar(baseSpeed), spin };
	}
	if (style === 'backhand') {
		// Right -> Left swing: launch slightly right so Magnus curve sweeps left
		const dir = fwd.clone().addScaledVector(rgt, 0.22 + c * 0.14).normalize();
		const spin = upv.clone().multiplyScalar(-(9.5 + c * 6.5));
		return { vel: dir.multiplyScalar(baseSpeed), spin };
	}
	if (style === 'vertical') {
		// Bottom -> Top swing: vertical arc over pillars and off ceiling/floor
		const dir = fwd.clone().addScaledVector(upv, 0.16 + c * 0.08).normalize();
		const spin = rgt.clone().multiplyScalar(-(6.5 + c * 4.5));
		return { vel: dir.multiplyScalar(baseSpeed), spin };
	}

	// Straight razor throw
	return {
		vel: fwd.multiplyScalar(baseSpeed + 3),
		spin: new THREE.Vector3(0, 0, 0)
	};
}

function sweepSegmentBox(
	p0: THREE.Vector3,
	delta: THREE.Vector3,
	box: ArenaBox,
	radius: number
): { t: number; normal: THREE.Vector3 } | null {
	const minX = box.minX - radius;
	const maxX = box.maxX + radius;
	const minY = box.minY - radius;
	const maxY = box.maxY + radius;
	const minZ = box.minZ - radius;
	const maxZ = box.maxZ + radius;

	let tEnter = 0;
	let tExit = 1;
	let hitNormalX = 0;
	let hitNormalY = 0;
	let hitNormalZ = 0;

	// X axis slab
	if (Math.abs(delta.x) < 1e-8) {
		if (p0.x < minX || p0.x > maxX) return null;
	} else {
		const inv = 1 / delta.x;
		let t1 = (minX - p0.x) * inv;
		let t2 = (maxX - p0.x) * inv;
		let nx = -1;
		if (t1 > t2) {
			const tmp = t1;
			t1 = t2;
			t2 = tmp;
			nx = 1;
		}
		if (t1 > tEnter) {
			tEnter = t1;
			hitNormalX = nx;
			hitNormalY = 0;
			hitNormalZ = 0;
		}
		if (t2 < tExit) tExit = t2;
		if (tEnter > tExit) return null;
	}

	// Y axis slab
	if (Math.abs(delta.y) < 1e-8) {
		if (p0.y < minY || p0.y > maxY) return null;
	} else {
		const inv = 1 / delta.y;
		let t1 = (minY - p0.y) * inv;
		let t2 = (maxY - p0.y) * inv;
		let ny = -1;
		if (t1 > t2) {
			const tmp = t1;
			t1 = t2;
			t2 = tmp;
			ny = 1;
		}
		if (t1 > tEnter) {
			tEnter = t1;
			hitNormalX = 0;
			hitNormalY = ny;
			hitNormalZ = 0;
		}
		if (t2 < tExit) tExit = t2;
		if (tEnter > tExit) return null;
	}

	// Z axis slab
	if (Math.abs(delta.z) < 1e-8) {
		if (p0.z < minZ || p0.z > maxZ) return null;
	} else {
		const inv = 1 / delta.z;
		let t1 = (minZ - p0.z) * inv;
		let t2 = (maxZ - p0.z) * inv;
		let nz = -1;
		if (t1 > t2) {
			const tmp = t1;
			t1 = t2;
			t2 = tmp;
			nz = 1;
		}
		if (t1 > tEnter) {
			tEnter = t1;
			hitNormalX = 0;
			hitNormalY = 0;
			hitNormalZ = nz;
		}
		if (t2 < tExit) tExit = t2;
		if (tEnter > tExit) return null;
	}

	if (hitNormalX === 0 && hitNormalY === 0 && hitNormalZ === 0) return null;
	// Ignore backface / already moving outward
	const dot = delta.x * hitNormalX + delta.y * hitNormalY + delta.z * hitNormalZ;
	if (dot >= 0) return null;

	return {
		t: tEnter,
		normal: new THREE.Vector3(hitNormalX, hitNormalY, hitNormalZ)
	};
}

function sweepSegmentBounds(
	p0: THREE.Vector3,
	delta: THREE.Vector3,
	bounds: ArenaBounds,
	radius: number
): { t: number; normal: THREE.Vector3 } | null {
	let bestT = 1.01;
	let bestN: THREE.Vector3 | null = null;

	const checkPlane = (limit: number, pVal: number, dVal: number, nx: number, ny: number, nz: number) => {
		if (Math.abs(dVal) < 1e-8) return;
		const t = (limit - pVal) / dVal;
		if (t >= 0 && t <= 1 && t < bestT) {
			if (dVal * (nx || ny || nz) < 0) {
				bestT = t;
				bestN = new THREE.Vector3(nx, ny, nz);
			}
		}
	};

	checkPlane(bounds.minX + radius, p0.x, delta.x, 1, 0, 0);
	checkPlane(bounds.maxX - radius, p0.x, delta.x, -1, 0, 0);
	checkPlane(bounds.minY + radius, p0.y, delta.y, 0, 1, 0);
	checkPlane(bounds.maxY - radius, p0.y, delta.y, 0, -1, 0);
	checkPlane(bounds.minZ + radius, p0.z, delta.z, 0, 0, 1);
	checkPlane(bounds.maxZ - radius, p0.z, delta.z, 0, 0, -1);

	if (!bestN || bestT > 1) return null;
	return { t: bestT, normal: bestN };
}

/**
 * Advances a disc by dt using Magnus curve acceleration and continuous swept collision
 * against arena walls, floor, ceiling, and obstacle boxes (anti-tunneling).
 */
export function stepDiscPhysics(
	disc: DiscState,
	dt: number,
	obstacles: ArenaBox[],
	bounds: ArenaBounds,
	ownerPos: THREE.Vector3
): StepDiscResult {
	const result: StepDiscResult = { bounces: [], caught: false };
	if (!disc.active) return result;

	const clampedDt = Math.min(dt, 0.05);
	disc.age += clampedDt;

	if (!disc.returning && (disc.bouncesLeft <= 0 || disc.age >= disc.maxAge)) {
		disc.returning = true;
	}

	if (disc.returning) {
		_tmpReturnDir.subVectors(ownerPos, disc.pos);
		const dist = _tmpReturnDir.length();
		if (dist < 1.35 || disc.age >= disc.maxAge + 3.0) {
			disc.active = false;
			result.caught = true;
			return result;
		}
		_tmpReturnDir.normalize().multiplyScalar(RETURN_SPEED);
		disc.vel.lerp(_tmpReturnDir, Math.min(1, clampedDt * 12));
		disc.pos.addScaledVector(disc.vel, clampedDt);
		// Keep returning disc inside arena bounds softly
		disc.pos.y = Math.max(bounds.minY + disc.radius, Math.min(bounds.maxY - disc.radius, disc.pos.y));
		return result;
	}

	// Apply Magnus force perpendicular to velocity & spin, preserving speed magnitude
	if (disc.spin.lengthSq() > 0.001) {
		const speed = disc.vel.length();
		if (speed > 0.1) {
			_tmpCross.crossVectors(disc.vel, disc.spin).multiplyScalar(MAGNUS_FACTOR * clampedDt);
			disc.vel.add(_tmpCross).normalize().multiplyScalar(speed);
		}
	}

	let remainingFraction = 1;
	for (let iter = 0; iter < 3 && remainingFraction > 0.001; iter++) {
		_tmpDelta.copy(disc.vel).multiplyScalar(clampedDt * remainingFraction);

		let earliest = sweepSegmentBounds(disc.pos, _tmpDelta, bounds, disc.radius);
		for (let i = 0; i < obstacles.length; i++) {
			const hit = sweepSegmentBox(disc.pos, _tmpDelta, obstacles[i], disc.radius);
			if (hit && (!earliest || hit.t < earliest.t)) {
				earliest = hit;
			}
		}

		if (!earliest) {
			disc.pos.add(_tmpDelta);
			break;
		}

		const safeT = Math.max(0, earliest.t - 0.001);
		disc.pos.addScaledVector(_tmpDelta, safeT);
		// Nudge slightly off surface to prevent re-triggering
		disc.pos.addScaledVector(earliest.normal, 0.02);

		const impactPoint = disc.pos.clone();
		result.bounces.push({ point: impactPoint, normal: earliest.normal.clone() });

		// Specular reflection + spin friction kick along the wall tangent
		const speed = disc.vel.length();
		const dot = disc.vel.dot(earliest.normal);
		const reflected = disc.vel.clone().addScaledVector(earliest.normal, -2 * dot);
		if (disc.spin.lengthSq() > 0.001) {
			const spinKick = new THREE.Vector3().crossVectors(disc.spin, earliest.normal);
			reflected.addScaledVector(spinKick, speed * SPIN_BOUNCE_BITE);
			disc.spin.multiplyScalar(0.58);
		}
		disc.vel.copy(reflected).normalize().multiplyScalar(speed * BOUNCE_DAMPING);
		disc.bouncesLeft -= 1;

		remainingFraction *= Math.max(0, 1 - earliest.t);
		if (disc.bouncesLeft <= 0) {
			disc.returning = true;
			break;
		}
	}

	return result;
}

/**
 * Resolves mid-air Neon Clashes between discs owned by different players.
 */
export function resolveDiscClashes(discs: DiscState[]): THREE.Vector3[] {
	const clashPoints: THREE.Vector3[] = [];
	const minDist = 0.92;
	const minDistSq = minDist * minDist;

	for (let i = 0; i < discs.length; i++) {
		const a = discs[i];
		if (!a.active) continue;
		for (let j = i + 1; j < discs.length; j++) {
			const b = discs[j];
			if (!b.active || a.ownerId === b.ownerId) continue;
			if (a.returning && b.returning) continue;

			const dx = b.pos.x - a.pos.x;
			const dy = b.pos.y - a.pos.y;
			const dz = b.pos.z - a.pos.z;
			const dSq = dx * dx + dy * dy + dz * dz;
			if (dSq > minDistSq || dSq < 1e-8) continue;

			const d = Math.sqrt(dSq);
			const nx = dx / d;
			const ny = dy / d;
			const nz = dz / d;

			// Separate discs
			const push = (minDist - d) * 0.55;
			a.pos.x -= nx * push;
			a.pos.y -= ny * push;
			a.pos.z -= nz * push;
			b.pos.x += nx * push;
			b.pos.y += ny * push;
			b.pos.z += nz * push;

			// Reflect both velocities sharply apart (elastic momentum exchange + slight upward spark lift)
			const vAx = a.vel.x;
			const vAy = a.vel.y;
			const vAz = a.vel.z;
			a.vel.set(b.vel.x * 0.9, Math.max(0.8, Math.abs(ny) * 2 + 1.2), b.vel.z * 0.9);
			b.vel.set(vAx * 0.9, Math.max(0.8, -vAy * 0.6 + 1.2), vAz * 0.9);
			a.vel.normalize().multiplyScalar(27);
			b.vel.normalize().multiplyScalar(27);
			a.spin.negate();
			b.spin.negate();

			clashPoints.push(
				new THREE.Vector3(
					(a.pos.x + b.pos.x) * 0.5,
					(a.pos.y + b.pos.y) * 0.5,
					(a.pos.z + b.pos.z) * 0.5
				)
			);
		}
	}

	return clashPoints;
}

/**
 * Simulates a short future arc (showing curve + first bounce) for the M&B trajectory preview.
 */
export function predictDiscPath(
	startPos: THREE.Vector3,
	forward: THREE.Vector3,
	right: THREE.Vector3,
	up: THREE.Vector3,
	style: SwingStyle,
	chargePct: number,
	obstacles: ArenaBox[],
	bounds: ArenaBounds
): THREE.Vector3[] {
	const { vel, spin } = computeLaunchVectors(forward, right, up, style, chargePct);
	const ghost: DiscState = {
		id: 'preview',
		ownerId: 'preview',
		ownerName: '',
		color: '#00f0ff',
		pos: startPos.clone(),
		vel,
		spin,
		style,
		bouncesLeft: 2,
		maxBounces: 2,
		age: 0,
		maxAge: 1.5,
		returning: false,
		active: true,
		radius: 0.38
	};

	const pts: THREE.Vector3[] = [ghost.pos.clone()];
	let bounced = false;
	for (let i = 0; i < 24 && ghost.active && !ghost.returning; i++) {
		const res = stepDiscPhysics(ghost, 0.025, obstacles, bounds, startPos);
		pts.push(ghost.pos.clone());
		if (res.bounces.length > 0) {
			if (bounced) break;
			bounced = true;
		}
	}
	return pts;
}
