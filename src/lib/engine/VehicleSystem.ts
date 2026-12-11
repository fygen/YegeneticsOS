import * as THREE from 'three';
import { soundEngine } from '$lib/audio/SoundEngine';
import { computeObstacleSurfaceY, doesVerticalRangeOverlap, type BoxObstacle } from '$lib/engine/SlopeMath';
import type { VoxelCollider } from '$lib/three/ControlsManager';
import type { GravityMode, VehicleKind } from '$lib/types';

export interface VehicleEntity {
	id: string;
	kind: 'cycle' | 'copter';
	pos: THREE.Vector3;
	yaw: number;
	velY: number;
	speed: number;
	roll: number;
	wasOnSlope: boolean;
	lastSlopeRatio: number;
	lastSlopeTopY: number;
	color: string;
	group: THREE.Group;
	wheelMeshes: THREE.Mesh[];
	rotorMeshes?: THREE.Mesh[];
}

export interface VehicleInputState {
	forward: number;
	turn: number;
	boost: boolean;
	jumpPressed: boolean;
	climb?: number;
	trailSurface?: { surfaceY: number; slopeTilt: number };
}

export interface VehicleHudState {
	mounted: boolean;
	vehicleKind: VehicleKind;
	speedKmh: number;
	boosting: boolean;
	cameraMode: 'third' | 'first';
	nearVehicle: boolean;
}

export interface VehicleEnergyOptions {
	hasInfiniteEnergy: boolean;
	consumeEnergy: (amount: number) => boolean;
	speedMul: number;
	jumpMul: number;
}

const MAX_CYCLES = 6;

/**
 * Shared low-poly Neon Motor (PulseCycle) & future NeoCopter manager.
 * Zero per-frame allocations inside update() for 60 FPS Android/iOS smoothness.
 */
export class PulseCycleManager {
	private scene: THREE.Scene;
	private cycles: VehicleEntity[] = [];
	private activeCycleId: string | null = null;
	private cameraMode: 'third' | 'first' = 'third';
	private idSeq = 0;
	private boostSoundCooldown = 0;
	private voxelCollider: VoxelCollider | null = null;

	// Shared geometries across all vehicles
	private hullGeo = new THREE.BoxGeometry(0.76, 0.48, 2.25);
	private hullEdgesGeo = new THREE.EdgesGeometry(this.hullGeo);
	private canopyGeo = new THREE.BoxGeometry(0.56, 0.34, 0.92);
	private wheelGeo = new THREE.TorusGeometry(0.38, 0.1, 8, 18);
	private visorGeo = new THREE.BoxGeometry(0.62, 0.1, 0.12);
	private copterBodyGeo = new THREE.BoxGeometry(1.15, 0.85, 2.1);
	private copterBodyEdgesGeo = new THREE.EdgesGeometry(this.copterBodyGeo);
	private copterBoomGeo = new THREE.BoxGeometry(0.24, 0.24, 1.85);
	private copterBladeGeo = new THREE.BoxGeometry(3.4, 0.04, 0.18);
	private copterSkidGeo = new THREE.BoxGeometry(0.1, 0.1, 2.2);
	private darkHullMat = new THREE.MeshBasicMaterial({ color: 0x050e18 });
	private disposables: Array<{ dispose: () => void }> = [];

	// Pre-allocated camera scratch vectors
	private readonly _camTarget = new THREE.Vector3();
	private readonly _camLook = new THREE.Vector3();

	constructor(scene: THREE.Scene) {
		this.scene = scene;
	}

	spawnCycle(x: number, y: number, z: number, yaw = 0, color = '#00f0ff'): VehicleEntity {
		if (this.cycles.length >= MAX_CYCLES) {
			const oldest = this.cycles.find((c) => c.id !== this.activeCycleId) ?? this.cycles[0];
			this.removeCycle(oldest.id);
		}

		this.idSeq += 1;
		const id = `cycle-${this.idSeq}`;
		const group = new THREE.Group();
		group.position.set(x, y, z);
		group.rotation.y = yaw;

		const edgeMat = new THREE.LineBasicMaterial({ color });
		const glowMat = new THREE.MeshBasicMaterial({ color });
		this.disposables.push(edgeMat, glowMat);

		const hull = new THREE.Mesh(this.hullGeo, this.darkHullMat);
		hull.position.y = 0.56;
		const hullLines = new THREE.LineSegments(this.hullEdgesGeo, edgeMat);
		hullLines.position.copy(hull.position);
		group.add(hull, hullLines);

		const canopy = new THREE.Mesh(this.canopyGeo, this.darkHullMat);
		canopy.position.set(0, 0.88, -0.15);
		group.add(canopy);

		const frontVisor = new THREE.Mesh(this.visorGeo, glowMat);
		frontVisor.position.set(0, 0.72, -1.14);
		group.add(frontVisor);

		const frontWheel = new THREE.Mesh(this.wheelGeo, glowMat);
		frontWheel.rotation.y = Math.PI / 2;
		frontWheel.position.set(0, 0.4, -0.92);

		const rearWheel = new THREE.Mesh(this.wheelGeo, glowMat);
		rearWheel.rotation.y = Math.PI / 2;
		rearWheel.position.set(0, 0.4, 0.92);
		group.add(frontWheel, rearWheel);

		this.scene.add(group);

		const entity: VehicleEntity = {
			id,
			kind: 'cycle',
			pos: group.position,
			yaw,
			velY: 0,
			speed: 0,
			roll: 0,
			wasOnSlope: false,
			lastSlopeRatio: 0.45,
			lastSlopeTopY: 0,
			color,
			group,
			wheelMeshes: [frontWheel, rearWheel]
		};
		this.cycles.push(entity);
		return entity;
	}

	spawnCopter(x: number, y: number, z: number, yaw = 0, color = '#00f0ff'): VehicleEntity {
		if (this.cycles.length >= MAX_CYCLES) {
			const oldest = this.cycles.find((c) => c.id !== this.activeCycleId) ?? this.cycles[0];
			this.removeCycle(oldest.id);
		}

		this.idSeq += 1;
		const id = `copter-${this.idSeq}`;
		const group = new THREE.Group();
		group.position.set(x, y, z);
		group.rotation.y = yaw;

		const edgeMat = new THREE.LineBasicMaterial({ color });
		const glowMat = new THREE.MeshBasicMaterial({ color });
		this.disposables.push(edgeMat, glowMat);

		const cabin = new THREE.Mesh(this.copterBodyGeo, this.darkHullMat);
		cabin.position.y = 0.72;
		const cabinLines = new THREE.LineSegments(this.copterBodyEdgesGeo, edgeMat);
		cabinLines.position.copy(cabin.position);
		group.add(cabin, cabinLines);

		const boom = new THREE.Mesh(this.copterBoomGeo, this.darkHullMat);
		boom.position.set(0, 0.78, 1.45);
		const boomEdge = new THREE.LineSegments(new THREE.EdgesGeometry(this.copterBoomGeo), edgeMat);
		boomEdge.position.copy(boom.position);
		group.add(boom, boomEdge);
		this.disposables.push(boomEdge.geometry);

		const skidL = new THREE.Mesh(this.copterSkidGeo, glowMat);
		skidL.position.set(-0.62, 0.08, 0);
		const skidR = new THREE.Mesh(this.copterSkidGeo, glowMat);
		skidR.position.set(0.62, 0.08, 0);
		group.add(skidL, skidR);

		const mainRotor1 = new THREE.Mesh(this.copterBladeGeo, glowMat);
		mainRotor1.position.set(0, 1.32, 0);
		const mainRotor2 = new THREE.Mesh(this.copterBladeGeo, glowMat);
		mainRotor2.position.set(0, 1.32, 0);
		mainRotor2.rotation.y = Math.PI / 2;
		const rotorHub = new THREE.Group();
		rotorHub.position.set(0, 1.32, 0);
		mainRotor1.position.set(0, 0, 0);
		mainRotor2.position.set(0, 0, 0);
		rotorHub.add(mainRotor1, mainRotor2);
		group.add(rotorHub);

		this.scene.add(group);

		const entity: VehicleEntity = {
			id,
			kind: 'copter',
			pos: group.position,
			yaw,
			velY: 0,
			speed: 0,
			roll: 0,
			wasOnSlope: false,
			lastSlopeRatio: 0.45,
			lastSlopeTopY: 0,
			color,
			group,
			wheelMeshes: [],
			rotorMeshes: [mainRotor1, mainRotor2]
		};
		this.cycles.push(entity);
		return entity;
	}

	private removeCycle(id: string) {
		const idx = this.cycles.findIndex((c) => c.id === id);
		if (idx < 0) return;
		const c = this.cycles[idx];
		if (this.activeCycleId === id) this.activeCycleId = null;
		this.scene.remove(c.group);
		this.cycles.splice(idx, 1);
	}

	isMounted(): boolean {
		return this.activeCycleId !== null;
	}

	getCycleCount(): number {
		return this.cycles.length;
	}

	clearAll(): number {
		const count = this.cycles.length;
		this.activeCycleId = null;
		for (let i = 0; i < this.cycles.length; i++) {
			this.scene.remove(this.cycles[i].group);
		}
		this.cycles.length = 0;
		return count;
	}

	applyVerticalImpulse(vy: number) {
		const active = this.getActiveCycle();
		if (!active) return;
		active.velY = Math.max(active.velY, vy);
		soundEngine.playDoubleJump();
	}

	getActiveCycle(): VehicleEntity | null {
		if (!this.activeCycleId) return null;
		return this.cycles.find((c) => c.id === this.activeCycleId) ?? null;
	}

	getCameraMode(): 'third' | 'first' {
		return this.cameraMode;
	}

	setVoxelCollider(collider: VoxelCollider | null) {
		this.voxelCollider = collider;
	}

	regroundAll(getSupportY: (x: number, z: number, curY: number) => number): void {
		for (const c of this.cycles) {
			const sy = getSupportY(c.pos.x, c.pos.z, c.pos.y);
			if (Number.isFinite(sy)) {
				c.pos.y = sy;
				c.velY = 0;
				c.group.position.copy(c.pos);
			}
		}
	}

	toggleCameraMode(): 'third' | 'first' {
		this.cameraMode = this.cameraMode === 'third' ? 'first' : 'third';
		return this.cameraMode;
	}

	findNearestCycle(x: number, z: number, maxDist = 4.2): VehicleEntity | null {
		let best: VehicleEntity | null = null;
		let bestD = maxDist;
		for (let i = 0; i < this.cycles.length; i++) {
			const c = this.cycles[i];
			const d = Math.hypot(c.pos.x - x, c.pos.z - z);
			if (d <= bestD) {
				bestD = d;
				best = c;
			}
		}
		return best;
	}

	mountNearest(x: number, z: number): VehicleEntity | null {
		const c = this.findNearestCycle(x, z);
		if (!c) return null;
		this.activeCycleId = c.id;
		soundEngine.playVehicleMount(true);
		return c;
	}

	mountCycle(id: string): boolean {
		const c = this.cycles.find((x) => x.id === id);
		if (!c) return false;
		this.activeCycleId = c.id;
		soundEngine.playVehicleMount(true);
		return true;
	}

	summonNearestOrSpawn(x: number, y: number, z: number, yaw: number, color = '#00f0ff'): VehicleEntity {
		let best: VehicleEntity | null = null;
		let bestD = Infinity;
		for (let i = 0; i < this.cycles.length; i++) {
			const c = this.cycles[i];
			if (c.id === this.activeCycleId) continue;
			const d = Math.hypot(c.pos.x - x, c.pos.z - z);
			if (d < bestD) {
				bestD = d;
				best = c;
			}
		}
		if (best) {
			best.pos.set(x, y, z);
			best.yaw = yaw;
			best.velY = 0;
			best.speed = 0;
			best.roll = 0;
			best.group.position.copy(best.pos);
			best.group.rotation.set(0, yaw, 0);
			soundEngine.playEnergyPickup();
			return best;
		}
		return this.spawnCycle(x, y, z, yaw, color);
	}

	dismount(): { x: number; y: number; z: number; yaw: number } | null {
		const active = this.getActiveCycle();
		if (!active) return null;
		this.activeCycleId = null;
		active.roll = 0;
		active.group.rotation.z = 0;
		soundEngine.playVehicleMount(false);
		const exitX = active.pos.x - Math.cos(active.yaw) * 1.45;
		const exitZ = active.pos.z + Math.sin(active.yaw) * 1.45;
		return {
			x: exitX,
			y: active.pos.y + 1.75,
			z: exitZ,
			yaw: active.yaw
		};
	}

	update(
		dt: number,
		input: VehicleInputState,
		camera: THREE.PerspectiveCamera,
		obstacles: BoxObstacle[],
		bounds: { minX: number; maxX: number; minZ: number; maxZ: number; infinite?: boolean },
		gravityMode: GravityMode,
		energyOpts: VehicleEnergyOptions
	): { boosting: boolean; speedKmh: number; speedMs: number; roll: number } {
		const clampedDt = Math.min(dt, 0.05);
		const active = this.getActiveCycle();
		if (!active) {
			return { boosting: false, speedKmh: 0, speedMs: 0, roll: 0 };
		}

		if (this.boostSoundCooldown > 0) this.boostSoundCooldown -= clampedDt;

		// Spin rotors idly on grounded copters too? Keep spinning faster when flown
		if (active.kind === 'copter') {
			return this.updateCopterFlight(clampedDt, active, input, camera, obstacles, bounds, energyOpts);
		}

		// Steering & acceleration (Neon Motor)
		let canBoost = false;
		if (input.boost && Math.abs(input.forward) > 0.05) {
			canBoost = energyOpts.hasInfiniteEnergy || energyOpts.consumeEnergy(22 * clampedDt);
			if (canBoost && this.boostSoundCooldown <= 0) {
				soundEngine.playBoostPulse();
				this.boostSoundCooldown = 0.42;
			}
		}

		const topSpeed = (canBoost ? 35 : 22) * energyOpts.speedMul;
		const targetSpeed = input.forward > 0 ? topSpeed * input.forward : input.forward < 0 ? 11 * input.forward : 0;
		const accelRate = targetSpeed !== 0 ? 18 : 10;
		active.speed += (targetSpeed - active.speed) * Math.min(1, clampedDt * accelRate);

		const turnFactor = 2.35 * (active.speed >= -0.5 ? 1 : -1);
		active.yaw -= input.turn * turnFactor * clampedDt;

		const targetRoll = THREE.MathUtils.clamp(input.turn * 0.34 * Math.min(1, Math.abs(active.speed) / 14), -0.36, 0.36);
		active.roll += (targetRoll - active.roll) * Math.min(1, clampedDt * 10);

		const fwdX = -Math.sin(active.yaw);
		const fwdZ = -Math.cos(active.yaw);
		const dx = fwdX * active.speed * clampedDt;
		const dz = fwdZ * active.speed * clampedDt;

		// Horizontal obstacle collision
		const radius = 0.85;
		const nextX = active.pos.x + dx;
		if (!this.collidesBox(nextX, active.pos.z, active.pos.y, radius, obstacles)) {
			active.pos.x = bounds.infinite ? nextX : THREE.MathUtils.clamp(nextX, bounds.minX, bounds.maxX);
		} else {
			active.speed *= 0.35;
		}

		const nextZ = active.pos.z + dz;
		if (!this.collidesBox(active.pos.x, nextZ, active.pos.y, radius, obstacles)) {
			active.pos.z = bounds.infinite ? nextZ : THREE.MathUtils.clamp(nextZ, bounds.minZ, bounds.maxZ);
		} else {
			active.speed *= 0.35;
		}

		// Vertical physics + Slope Ramp Launch + Rideable Neon Trail Ramp + Energy Hop
		const g = gravityMode === 'normal' ? -20 : gravityMode === 'low' ? -7.2 : -1.5;
		const support = this.getSupportInfo(active.pos.x, active.pos.z, active.pos.y, obstacles);
		const onBankedTrail = Boolean(input.trailSurface && input.trailSurface.surfaceY > support.y);
		const supportY = onBankedTrail ? input.trailSurface!.surfaceY : support.y;

		if (support.onSlope || onBankedTrail) {
			active.wasOnSlope = true;
			active.lastSlopeRatio = onBankedTrail
				? Math.max(support.slopeRatio, input.trailSurface!.slopeTilt * 0.72)
				: support.slopeRatio;
			active.lastSlopeTopY = onBankedTrail
				? Math.max(support.slopeTopY, supportY)
				: support.slopeTopY;
		} else if (active.wasOnSlope) {
			active.wasOnSlope = false;
			if (Math.abs(active.speed) > 5.5 && active.pos.y >= active.lastSlopeTopY - 0.65 && supportY < active.pos.y - 0.15) {
				const launchVy = Math.min(18.5, Math.abs(active.speed) * active.lastSlopeRatio * 1.15);
				active.velY = Math.max(active.velY, launchVy);
				soundEngine.playBoostPulse();
			}
		}

		if (input.jumpPressed && active.pos.y <= supportY + 0.16) {
			if (energyOpts.hasInfiniteEnergy || energyOpts.consumeEnergy(14)) {
				active.velY = (gravityMode === 'zero' ? 6.2 : 9.4) * energyOpts.jumpMul;
				soundEngine.playJump();
			}
		}

		if (active.pos.y > supportY + 0.01 || active.velY > 0) {
			active.velY += g * clampedDt;
			if (gravityMode === 'zero') {
				active.velY *= Math.pow(0.9, clampedDt * 10);
			}
			active.pos.y += active.velY * clampedDt;
			const groundAfter = this.getSupportInfo(active.pos.x, active.pos.z, active.pos.y, obstacles).y;
			const landedY = onBankedTrail ? Math.max(groundAfter, supportY) : groundAfter;
			if (active.pos.y <= landedY) {
				active.pos.y = landedY;
				active.velY = 0;
			}
		} else {
			active.pos.y = supportY;
			active.velY = 0;
		}

		active.group.rotation.y = active.yaw;
		active.group.rotation.z = active.roll;
		const targetPitch = support.onSlope
			? Math.min(0.46, support.slopeRatio * 0.58)
			: onBankedTrail
				? Math.min(0.36, input.trailSurface!.slopeTilt * 0.45)
				: active.pos.y > supportY + 0.12
					? THREE.MathUtils.clamp(active.velY * 0.028, -0.28, 0.36)
					: 0;
		active.group.rotation.x += (targetPitch - active.group.rotation.x) * Math.min(1, clampedDt * 12);
		for (let i = 0; i < active.wheelMeshes.length; i++) {
			active.wheelMeshes[i].rotation.x -= active.speed * clampedDt * 2.1;
		}

		// Update chase or cockpit camera smoothly (zero allocations)
		if (this.cameraMode === 'first') {
			this._camTarget.set(
				active.pos.x + fwdX * 0.2,
				active.pos.y + 1.25,
				active.pos.z + fwdZ * 0.2
			);
			camera.position.lerp(this._camTarget, Math.min(1, clampedDt * 18));
			this._camLook.set(
				active.pos.x + fwdX * 14,
				active.pos.y + 1.15,
				active.pos.z + fwdZ * 14
			);
			camera.lookAt(this._camLook);
		} else {
			const chaseDist = canBoost ? 5.6 : 4.8;
			const chaseHeight = 2.45;
			this._camTarget.set(
				active.pos.x - fwdX * chaseDist,
				active.pos.y + chaseHeight,
				active.pos.z - fwdZ * chaseDist
			);
			camera.position.lerp(this._camTarget, Math.min(1, clampedDt * 10));
			this._camLook.set(
				active.pos.x + fwdX * 6,
				active.pos.y + 1.05,
				active.pos.z + fwdZ * 6
			);
			camera.lookAt(this._camLook);
		}

		const targetFov = canBoost ? 84 : Math.abs(active.speed) > 15 ? 74 : 67;
		if (Math.abs(camera.fov - targetFov) > 0.1) {
			camera.fov += (targetFov - camera.fov) * Math.min(1, clampedDt * 8);
			camera.updateProjectionMatrix();
		}

		return {
			boosting: canBoost,
			speedKmh: Math.round(Math.abs(active.speed) * 4.2),
			speedMs: Math.abs(active.speed),
			roll: active.roll
		};
	}

	private updateCopterFlight(
		clampedDt: number,
		active: VehicleEntity,
		input: VehicleInputState,
		camera: THREE.PerspectiveCamera,
		obstacles: BoxObstacle[],
		bounds: { minX: number; maxX: number; minZ: number; maxZ: number; infinite?: boolean },
		energyOpts: VehicleEnergyOptions
	): { boosting: boolean; speedKmh: number; speedMs: number; roll: number } {
		let canBoost = false;
		if (input.boost && (Math.abs(input.forward) > 0.05 || (input.climb ?? 0) !== 0)) {
			canBoost = energyOpts.hasInfiniteEnergy || energyOpts.consumeEnergy(20 * clampedDt);
			if (canBoost && this.boostSoundCooldown <= 0) {
				soundEngine.playBoostPulse();
				this.boostSoundCooldown = 0.45;
			}
		}

		const topSpeed = (canBoost ? 30 : 20) * energyOpts.speedMul;
		const targetSpeed = input.forward > 0 ? topSpeed * input.forward : input.forward < 0 ? 12 * input.forward : 0;
		active.speed += (targetSpeed - active.speed) * Math.min(1, clampedDt * 8);

		active.yaw -= input.turn * 2.2 * clampedDt;
		const targetRoll = THREE.MathUtils.clamp(input.turn * 0.28, -0.32, 0.32);
		active.roll += (targetRoll - active.roll) * Math.min(1, clampedDt * 9);

		const climbDir = input.climb ?? (input.jumpPressed ? 1 : 0);
		const climbTarget = climbDir * (canBoost ? 13 : 9.5) * energyOpts.jumpMul;
		active.velY += (climbTarget - active.velY) * Math.min(1, clampedDt * 8);

		const fwdX = -Math.sin(active.yaw);
		const fwdZ = -Math.cos(active.yaw);
		const dx = fwdX * active.speed * clampedDt;
		const dz = fwdZ * active.speed * clampedDt;

		const radius = 1.05;
		const nextX = active.pos.x + dx;
		if (!this.collidesBox(nextX, active.pos.z, active.pos.y, radius, obstacles)) {
			active.pos.x = bounds.infinite ? nextX : THREE.MathUtils.clamp(nextX, bounds.minX, bounds.maxX);
		} else {
			active.speed *= 0.25;
		}
		const nextZ = active.pos.z + dz;
		if (!this.collidesBox(active.pos.x, nextZ, active.pos.y, radius, obstacles)) {
			active.pos.z = bounds.infinite ? nextZ : THREE.MathUtils.clamp(nextZ, bounds.minZ, bounds.maxZ);
		} else {
			active.speed *= 0.25;
		}

		const support = this.getSupportInfo(active.pos.x, active.pos.z, active.pos.y, obstacles).y;
		active.pos.y = THREE.MathUtils.clamp(active.pos.y + active.velY * clampedDt, support, 44);
		if (active.pos.y <= support + 0.01 && active.velY < 0) active.velY = 0;

		active.group.rotation.y = active.yaw;
		active.group.rotation.z = active.roll;
		const targetPitch = -THREE.MathUtils.clamp((active.speed / 22) * 0.22, -0.22, 0.22);
		active.group.rotation.x += (targetPitch - active.group.rotation.x) * Math.min(1, clampedDt * 10);

		if (active.rotorMeshes) {
			for (let i = 0; i < active.rotorMeshes.length; i++) {
				active.rotorMeshes[i].rotation.y += clampedDt * (canBoost ? 34 : 24);
			}
		}

		if (this.cameraMode === 'first') {
			this._camTarget.set(active.pos.x + fwdX * 0.45, active.pos.y + 0.95, active.pos.z + fwdZ * 0.45);
			camera.position.lerp(this._camTarget, Math.min(1, clampedDt * 16));
			this._camLook.set(active.pos.x + fwdX * 14, active.pos.y + 0.72, active.pos.z + fwdZ * 14);
			camera.lookAt(this._camLook);
		} else {
			const chaseDist = canBoost ? 7.2 : 6.2;
			this._camTarget.set(active.pos.x - fwdX * chaseDist, active.pos.y + 3.1, active.pos.z - fwdZ * chaseDist);
			camera.position.lerp(this._camTarget, Math.min(1, clampedDt * 10));
			this._camLook.set(active.pos.x + fwdX * 5, active.pos.y + 0.9, active.pos.z + fwdZ * 5);
			camera.lookAt(this._camLook);
		}

		const targetFov = canBoost ? 82 : 70;
		if (Math.abs(camera.fov - targetFov) > 0.1) {
			camera.fov += (targetFov - camera.fov) * Math.min(1, clampedDt * 8);
			camera.updateProjectionMatrix();
		}

		return {
			boosting: canBoost,
			speedKmh: Math.round(Math.hypot(active.speed, active.velY) * 4.2),
			speedMs: Math.hypot(active.speed, active.velY),
			roll: active.roll
		};
	}

	private collidesBox(x: number, z: number, y: number, r: number, obstacles: BoxObstacle[]): boolean {
		const vehicleHeight = 1.45;
		for (let i = 0; i < obstacles.length; i++) {
			const o = obstacles[i];
			if (x + r > o.minX && x - r < o.maxX && z + r > o.minZ && z - r < o.maxZ) {
				const surfY = computeObstacleSurfaceY(x, z, o);
				const stepTol = o.slopeDirX !== undefined ? 0.78 : 0.38;
				if (!doesVerticalRangeOverlap(y, vehicleHeight, o, surfY, stepTol)) continue;
				return true;
			}
		}
		if (this.voxelCollider) {
			const vr = 0.55;
			const iy = Math.floor(y + 1.08);
			if (
				this.voxelCollider.isSolid(x - vr, iy, z - vr) ||
				this.voxelCollider.isSolid(x + vr, iy, z - vr) ||
				this.voxelCollider.isSolid(x - vr, iy, z + vr) ||
				this.voxelCollider.isSolid(x + vr, iy, z + vr)
			) {
				return true;
			}
		}
		return false;
	}

	private getSupportInfo(
		x: number,
		z: number,
		y: number,
		obstacles: BoxObstacle[]
	): { y: number; onSlope: boolean; slopeRatio: number; slopeTopY: number } {
		let best = this.voxelCollider ? this.voxelCollider.getSupportY(x, z, y, 0.4) : 0;
		let onSlope = false;
		let slopeRatio = 0.45;
		let slopeTopY = 0;
		for (let i = 0; i < obstacles.length; i++) {
			const o = obstacles[i];
			if (x > o.minX && x < o.maxX && z > o.minZ && z < o.maxZ) {
				if (y < (o.baseY ?? 0) - 0.15) continue;
				const surfY = computeObstacleSurfaceY(x, z, o);
				const tol = o.slopeDirX !== undefined ? 0.95 : 0.42;
				if (y >= surfY - tol && surfY > best) {
					best = surfY;
					if (o.slopeDirX !== undefined && o.slopeDirZ !== undefined && !o.isStair) {
						onSlope = true;
						const runLen =
							Math.abs(o.slopeDirX) * (o.maxX - o.minX) + Math.abs(o.slopeDirZ) * (o.maxZ - o.minZ) || 1;
						slopeRatio = (o.topY - (o.baseY ?? 0)) / runLen;
						slopeTopY = o.topY;
					} else {
						onSlope = false;
					}
				}
			}
		}
		return { y: best, onSlope, slopeRatio, slopeTopY };
	}

	dispose(): void {
		for (const c of this.cycles) {
			this.scene.remove(c.group);
		}
		this.cycles.length = 0;
		this.activeCycleId = null;
		for (const d of this.disposables) d.dispose();
		this.disposables.length = 0;
		this.hullGeo.dispose();
		this.hullEdgesGeo.dispose();
		this.canopyGeo.dispose();
		this.wheelGeo.dispose();
		this.visorGeo.dispose();
		this.copterBodyGeo.dispose();
		this.copterBodyEdgesGeo.dispose();
		this.copterBoomGeo.dispose();
		this.copterBladeGeo.dispose();
		this.copterSkidGeo.dispose();
		this.darkHullMat.dispose();
	}
}
