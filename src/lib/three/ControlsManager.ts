import * as THREE from 'three';
import { soundEngine } from '$lib/audio/SoundEngine';
import { controlBindings } from '$lib/engine/ControlBindings';
import {
	computeCeilingClampY,
	computeObstacleSurfaceY,
	doesVerticalRangeOverlap,
	type BoxObstacle
} from '$lib/engine/SlopeMath';
import type { GravityMode } from '$lib/types';

export { computeObstacleSurfaceY, type BoxObstacle };

export interface VoxelCollider {
	isSolid(wx: number, wy: number, wz: number): boolean;
	getSupportY(x: number, z: number, feetY: number, radius?: number): number;
}

export interface ControlsCallbacks {
	onInteract?: () => void;
	onFpsChange?: (locked: boolean) => void;
	onFpsClick?: () => void;
	onPointerDelta?: (dx: number, dy: number) => void;
	onScreenTap?: (clientX: number, clientY: number) => void;
	onSprintChange?: (sprinting: boolean) => void;
	onCrouchChange?: (crouching: boolean) => void;
	onJump?: (isDoubleJump: boolean) => void;
	onLand?: (impactSpeed: number) => void;
	onSlide?: () => void;
	onMantle?: () => void;
	onToggleTerminal?: () => void;
	onGlideChange?: (gliding: boolean) => void;
	consumeGlideEnergy?: (amount: number) => boolean;
	isPaused?: () => boolean;
}

/**
 * Handles desktop (WASD + Arrows, Shift/double-W sprint, C/Ctrl crouch & slide,
 * Space double-jump & roof climbing, E interact, Backquote terminal, hybrid drag + FPS)
 * and mobile damped touch look + multi-touch joystick/parkour buttons.
 */
export class ControlsManager {
	private camera: THREE.PerspectiveCamera;
	private domContainer: HTMLElement;
	private callbacks: ControlsCallbacks;
	private obstacles: BoxObstacle[] = [];

	private keys = new Set<string>();
	private shiftHeld = false;
	private crouchHeld = false;
	private jumpHeld = false;
	private touchJumpHeld = false;
	private touchCrouchHeld = false;
	private gliding = false;
	private doubleWTapSprint = false;
	private lastWTapTime = 0;
	private mobileSprintToggle = false;
	private mobileCrouchToggle = false;
	private currentlySprinting = false;
	private currentlyCrouching = false;

	private yaw = 0;
	private pitch = -0.04;
	private targetYaw = 0;
	private targetPitch = -0.04;
	private roll = 0;

	private feetY = 0;
	private velY = 0;
	private grounded = true;
	private jumpsUsed = 0;
	private currentEyeHeight = 1.75;
	private readonly standEyeHeight = 1.75;
	private readonly crouchEyeHeight = 0.95;

	private readonly walkSpeed = 7.4;
	private readonly sprintSpeed = 14.5;
	private readonly crouchSpeed = 4.3;
	private readonly jumpImpulse1 = 7.6;
	private readonly jumpImpulse2 = 10.3;
	private gravityMode: GravityMode = 'normal';
	private gravity = -18.5;
	private readonly playerRadius = 0.68;
	private readonly baseFov = 65;
	private readonly sprintFov = 73;

	// Sprint-slide boost state
	private slideTimer = 0;
	private slideCooldown = 0;
	private slideDirX = 0;
	private slideDirZ = -1;
	private mantleCooldown = 0;

	private joyX = 0;
	private joyY = 0;

	private dragging = false;
	private lastPointerX = 0;
	private lastPointerY = 0;
	private pointerMovedDist = 0;
	private activePointerId: number | null = null;
	private pointerLocked = false;
	private minXBound = -16;
	private maxXBound = 16;
	private minZBound = -220;
	private maxZBound = 14;
	private speedMul = 1;
	private jumpMul = 1;
	private externalDrive = false;
	private externalJumpQueued = false;
	private flyMode = false;
	private externalFloorY = -Infinity;
	private infiniteBounds = false;
	private voxelCollider: VoxelCollider | null = null;
	private minFloorY = 0;

	constructor(camera: THREE.PerspectiveCamera, domContainer: HTMLElement, callbacks: ControlsCallbacks = {}) {
		this.camera = camera;
		this.domContainer = domContainer;
		this.callbacks = callbacks;
		this.camera.rotation.order = 'YXZ';
		this.syncRotation();
		this.bindEvents();
	}

	setObstacles(obstacles: BoxObstacle[], minZBound: number) {
		this.obstacles = obstacles;
		this.minZBound = minZBound;
	}

	setBounds(minX: number, maxX: number, minZ: number, maxZ: number) {
		this.minXBound = minX;
		this.maxXBound = maxX;
		this.minZBound = minZ;
		this.maxZBound = maxZ;
	}

	setExternalFloorY(y: number | null) {
		this.externalFloorY = y === null ? -Infinity : y;
	}

	setInfiniteBounds(infinite: boolean) {
		this.infiniteBounds = infinite;
	}

	setVoxelCollider(collider: VoxelCollider | null, minFloorY = 0) {
		this.voxelCollider = collider;
		this.minFloorY = minFloorY;
	}

	setMultipliers(speedMul: number, jumpMul: number) {
		this.speedMul = Math.max(0.5, Math.min(3.5, speedMul));
		this.jumpMul = Math.max(0.5, Math.min(3.0, jumpMul));
	}

	setExternalDrive(active: boolean) {
		this.externalDrive = active;
		if (!active) {
			this.externalJumpQueued = false;
		}
	}

	setFlyMode(active: boolean) {
		this.flyMode = active;
		if (active) {
			this.velY = 0;
			this.grounded = false;
		}
	}

	isFlyMode(): boolean {
		return this.flyMode;
	}

	isGliding(): boolean {
		return this.gliding;
	}

	setTouchJumpHeld(held: boolean) {
		this.touchJumpHeld = held;
	}

	setTouchCrouchHeld(held: boolean) {
		this.touchCrouchHeld = held;
	}

	isJumpHeld(): boolean {
		return this.jumpHeld || this.touchJumpHeld;
	}

	isCrouchHeld(): boolean {
		return this.crouchHeld || this.touchCrouchHeld;
	}

	/**
	 * Moves feet smoothly during a Neon Light-Elevator lift (gravity paused for this step).
	 */
	stepElevatorLift(vy: number, maxFeetY: number, dt: number): void {
		const nextFeetY = Math.max(0, Math.min(maxFeetY, this.feetY + vy * dt));
		const supportY = this.getSupportY(this.camera.position.x, this.camera.position.z, nextFeetY);
		this.feetY = Math.max(supportY, nextFeetY);
		this.velY = 0;
		this.gliding = false;
		this.grounded = this.feetY <= supportY + 0.02;
		this.camera.position.y = this.feetY + (this.crouchHeld ? 1.18 : 1.75);
	}

	/**
	 * Glides feet vertically toward a selected floor height inside an elevator shaft.
	 * Returns true once the target elevation is reached.
	 */
	glideVerticalTo(targetFeetY: number, dt: number, speed = 32): boolean {
		const diff = targetFeetY - this.feetY;
		if (Math.abs(diff) <= 0.12) {
			this.feetY = targetFeetY;
			this.velY = 0;
			this.grounded = true;
			this.gliding = false;
			this.camera.position.y = this.feetY + (this.crouchHeld ? 1.18 : 1.75);
			return true;
		}
		const step = Math.sign(diff) * Math.min(Math.abs(diff), speed * Math.max(0.004, dt));
		this.feetY += step;
		this.velY = 0;
		this.grounded = false;
		this.gliding = false;
		this.camera.position.y = this.feetY + (this.crouchHeld ? 1.18 : 1.75);
		return false;
	}

	getFlyVerticalInput(): number {
		const up = this.keys.has('up') || this.jumpHeld || this.touchJumpHeld ? 1 : 0;
		const down = this.crouchHeld || this.touchCrouchHeld ? 1 : 0;
		return up - down;
	}

	consumeJumpPress(): boolean {
		const queued = this.externalJumpQueued;
		this.externalJumpQueued = false;
		return queued;
	}

	getMoveInput(): { forward: number; turn: number; boost: boolean } {
		let forward = 0;
		let turn = 0;
		if (this.keys.has('forward')) forward += 1;
		if (this.keys.has('backward')) forward -= 1;
		if (this.keys.has('right')) turn += 1;
		if (this.keys.has('left')) turn -= 1;

		forward = Math.max(-1, Math.min(1, forward + this.joyY));
		turn = Math.max(-1, Math.min(1, turn + this.joyX));
		const boost =
			this.shiftHeld || this.doubleWTapSprint || this.mobileSprintToggle || Math.hypot(this.joyX, this.joyY) > 0.86;
		return { forward, turn, boost };
	}

	getPoseSnapshot() {
		return {
			x: this.camera.position.x,
			y: this.feetY,
			z: this.camera.position.z,
			yaw: this.yaw,
			pitch: this.pitch,
			crouching: this.currentlyCrouching,
			sprinting: this.currentlySprinting,
			feetY: this.feetY
		};
	}

	setPose(x: number, y: number, z: number, yaw = 0, pitch = -0.04) {
		this.feetY = Math.max(0, y - this.currentEyeHeight);
		this.camera.position.set(x, y, z);
		this.yaw = yaw;
		this.pitch = pitch;
		this.targetYaw = yaw;
		this.targetPitch = pitch;
		this.velY = 0;
		this.grounded = this.feetY <= 0.02;
		this.jumpsUsed = this.grounded ? 0 : this.jumpsUsed;
		this.syncRotation();
	}

	getYaw(): number {
		return this.yaw;
	}

	getPitch(): number {
		return this.pitch;
	}

	isPointerLocked(): boolean {
		return this.pointerLocked;
	}

	setGravityMode(mode: GravityMode) {
		this.gravityMode = mode;
		if (mode === 'normal') {
			this.gravity = -18.5;
		} else if (mode === 'low') {
			this.gravity = -6.8;
		} else {
			this.gravity = -1.2;
		}
	}

	setJoystickVector(x: number, y: number) {
		this.joyX = Math.max(-1, Math.min(1, x));
		this.joyY = Math.max(-1, Math.min(1, y));
	}

	setSprintToggle(active: boolean) {
		this.mobileSprintToggle = active;
	}

	setCrouchToggle(active: boolean) {
		const wasCrouching = this.currentlyCrouching;
		this.mobileCrouchToggle = active;
		if (active && !wasCrouching) {
			this.tryTriggerSlide();
		}
	}

	addLookDelta(dx: number, dy: number, isTouch = false) {
		if (this.callbacks.isPaused?.()) return;
		const cfg = controlBindings.getConfig();
		const sensMul = isTouch ? cfg.touchSensitivity : cfg.mouseSensitivity;
		const sensitivity = 0.0042 * sensMul;
		const ySign = cfg.invertY ? -1 : 1;
		this.targetYaw -= dx * sensitivity;
		this.targetPitch = Math.max(-1.32, Math.min(1.15, this.targetPitch - dy * sensitivity * ySign));
	}

	triggerJump() {
		if (this.callbacks.isPaused?.()) return;
		soundEngine.unlock();

		if (this.externalDrive) {
			this.externalJumpQueued = true;
			return;
		}

		if (this.gravityMode === 'zero') {
			this.velY = 4.8 * this.jumpMul;
			this.grounded = false;
			this.callbacks.onJump?.(false);
			return;
		}

		if (this.grounded) {
			this.velY = this.jumpImpulse1 * this.jumpMul;
			this.grounded = false;
			this.jumpsUsed = 1;
			this.slideTimer = 0;
			this.callbacks.onJump?.(false);
		} else if (this.jumpsUsed < 2) {
			this.velY = this.jumpImpulse2 * this.jumpMul;
			this.jumpsUsed = 2;
			this.callbacks.onJump?.(true);
		}
	}

	applyVerticalImpulse(vy: number) {
		this.velY = Math.max(this.velY, vy * this.jumpMul);
		this.grounded = false;
		this.jumpsUsed = Math.min(this.jumpsUsed, 1);
		this.callbacks.onJump?.(true);
	}

	translatePosition(dx: number, dy: number, dz: number) {
		if (dx !== 0) {
			const nx = this.camera.position.x + dx;
			this.camera.position.x = this.infiniteBounds ? nx : Math.max(this.minXBound, Math.min(this.maxXBound, nx));
		}
		if (dz !== 0) {
			const nz = this.camera.position.z + dz;
			this.camera.position.z = this.infiniteBounds ? nz : Math.max(this.minZBound, Math.min(this.maxZBound, nz));
		}
		if (dy !== 0) {
			this.feetY = Math.max(this.minFloorY, this.feetY + dy);
			this.camera.position.y = this.feetY + this.currentEyeHeight;
		}
	}

	applyForwardDash(speed = 13.5) {
		this.slideDirX = -Math.sin(this.yaw);
		this.slideDirZ = -Math.cos(this.yaw);
		this.slideTimer = Math.max(this.slideTimer, Math.min(0.45, Math.max(0.22, speed * 0.022)));
	}

	private tryTriggerSlide() {
		if (this.currentlySprinting && this.grounded && this.slideCooldown <= 0) {
			this.slideTimer = 0.52;
			this.slideCooldown = 0.85;
			this.slideDirX = -Math.sin(this.yaw);
			this.slideDirZ = -Math.cos(this.yaw);
			this.callbacks.onSlide?.();
		}
	}

	requestPointerLock() {
		try {
			this.domContainer.requestPointerLock?.();
		} catch {
			// Ignore if browser blocks pointer lock outside gesture
		}
	}

	togglePointerLock() {
		if (this.pointerLocked) {
			document.exitPointerLock?.();
		} else {
			this.requestPointerLock();
		}
	}

	exitPointerLock() {
		if (this.pointerLocked) {
			document.exitPointerLock?.();
		}
	}

	private syncRotation() {
		this.camera.rotation.y = this.yaw;
		this.camera.rotation.x = this.pitch;
		this.camera.rotation.z = this.roll;
	}

	private isInteractiveTarget(target: EventTarget | null): boolean {
		const el = target as HTMLElement | null;
		if (!el || typeof el.closest !== 'function') return false;
		return Boolean(el.closest('button, a, input, textarea, select, nav, aside'));
	}

	private onKeyDown = (e: KeyboardEvent) => {
		soundEngine.unlock();

		if (controlBindings.matchesAction('sprint', e)) {
			this.shiftHeld = true;
		}

		// Configurable terminal toggle key (Backquote default) even during FPS lock
		if (controlBindings.matchesAction('terminal', e)) {
			const activeTag = document.activeElement?.tagName;
			if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
				e.preventDefault();
				this.exitPointerLock();
				this.callbacks.onToggleTerminal?.();
				return;
			}
		}

		if (this.callbacks.isPaused?.()) return;
		const activeTag = document.activeElement?.tagName;
		if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

		if (controlBindings.matchesAction('forward', e)) {
			if (!this.keys.has('forward')) {
				const now = performance.now();
				if (now - this.lastWTapTime < 260) {
					this.doubleWTapSprint = true;
				}
				this.lastWTapTime = now;
			}
			this.keys.add('forward');
		} else if (controlBindings.matchesAction('backward', e)) {
			this.keys.add('backward');
		} else if (controlBindings.matchesAction('left', e)) {
			this.keys.add('left');
		} else if (controlBindings.matchesAction('right', e)) {
			this.keys.add('right');
		} else if (controlBindings.matchesAction('crouch', e)) {
			if (!this.crouchHeld) {
				this.crouchHeld = true;
				if (!this.flyMode) this.tryTriggerSlide();
			}
		} else if (controlBindings.matchesAction('jump', e)) {
			e.preventDefault();
			this.keys.add('up');
			this.jumpHeld = true;
			if (!this.flyMode && !e.repeat) this.triggerJump();
		} else if (controlBindings.matchesAction('interact', e)) {
			e.preventDefault();
			this.callbacks.onInteract?.();
		} else if (controlBindings.matchesAction('fpsLock', e)) {
			e.preventDefault();
			this.togglePointerLock();
		}
	};

	private onKeyUp = (e: KeyboardEvent) => {
		if (controlBindings.matchesAction('sprint', e)) {
			this.shiftHeld = false;
		}
		if (controlBindings.matchesAction('crouch', e)) {
			this.crouchHeld = false;
		}
		if (controlBindings.matchesAction('jump', e)) {
			this.keys.delete('up');
			this.jumpHeld = false;
		}
		if (controlBindings.matchesAction('forward', e)) {
			this.keys.delete('forward');
			this.doubleWTapSprint = false;
		} else if (controlBindings.matchesAction('backward', e)) {
			this.keys.delete('backward');
		} else if (controlBindings.matchesAction('left', e)) {
			this.keys.delete('left');
		} else if (controlBindings.matchesAction('right', e)) {
			this.keys.delete('right');
		}
	};

	private onMouseDown = (e: MouseEvent) => {
		soundEngine.unlock();
		if (this.callbacks.isPaused?.()) return;
		if (this.pointerLocked && e.button === 0) {
			this.callbacks.onFpsClick?.();
		}
	};

	private onPointerDown = (e: PointerEvent) => {
		soundEngine.unlock();
		if (this.callbacks.isPaused?.()) return;
		if (e.pointerType === 'touch') return;
		if (this.pointerLocked) return;
		if (this.isInteractiveTarget(e.target)) return;

		this.dragging = true;
		this.activePointerId = e.pointerId;
		this.lastPointerX = e.clientX;
		this.lastPointerY = e.clientY;
		this.pointerMovedDist = 0;
	};

	private onPointerMove = (e: PointerEvent) => {
		if (this.callbacks.isPaused?.()) return;
		if (this.pointerLocked) {
			this.addLookDelta(e.movementX, e.movementY);
			this.callbacks.onPointerDelta?.(e.movementX, e.movementY);
			return;
		}
		if (!this.dragging || e.pointerId !== this.activePointerId) return;
		const dx = e.clientX - this.lastPointerX;
		const dy = e.clientY - this.lastPointerY;
		this.pointerMovedDist += Math.hypot(dx, dy);
		this.lastPointerX = e.clientX;
		this.lastPointerY = e.clientY;
		this.addLookDelta(dx * 1.15, dy * 1.15);
		this.callbacks.onPointerDelta?.(dx, dy);
	};

	private onPointerUp = (e: PointerEvent) => {
		if (e.pointerId === this.activePointerId) {
			const wasTap = this.pointerMovedDist < 6;
			const tapX = e.clientX;
			const tapY = e.clientY;
			this.dragging = false;
			this.activePointerId = null;
			if (wasTap && !this.pointerLocked && !this.callbacks.isPaused?.()) {
				this.callbacks.onScreenTap?.(tapX, tapY);
			}
		}
	};

	private onPointerLockChange = () => {
		this.pointerLocked = document.pointerLockElement === this.domContainer;
		this.callbacks.onFpsChange?.(this.pointerLocked);
	};

	private onBlur = () => {
		this.keys.clear();
		this.shiftHeld = false;
		this.crouchHeld = false;
		this.doubleWTapSprint = false;
		this.dragging = false;
		this.joyX = 0;
		this.joyY = 0;
	};

	private bindEvents() {
		window.addEventListener('keydown', this.onKeyDown);
		window.addEventListener('keyup', this.onKeyUp);
		window.addEventListener('blur', this.onBlur);
		this.domContainer.addEventListener('mousedown', this.onMouseDown);
		this.domContainer.addEventListener('pointerdown', this.onPointerDown);
		window.addEventListener('pointermove', this.onPointerMove);
		window.addEventListener('pointerup', this.onPointerUp);
		document.addEventListener('pointerlockchange', this.onPointerLockChange);
	}

	update(dt: number) {
		if (this.callbacks.isPaused?.()) return;
		const clampedDt = Math.min(dt, 0.05);

		if (this.slideCooldown > 0) this.slideCooldown -= clampedDt;
		if (this.mantleCooldown > 0) this.mantleCooldown -= clampedDt;

		// Damped camera look
		const lookAlpha = this.pointerLocked ? 0.65 : 1 - Math.exp(-20 * clampedDt);
		this.yaw += (this.targetYaw - this.yaw) * lookAlpha;
		this.pitch += (this.targetPitch - this.pitch) * lookAlpha;

		// Crouch eye height lerp
		const wantsCrouch = this.crouchHeld || this.mobileCrouchToggle || this.slideTimer > 0;
		if (wantsCrouch !== this.currentlyCrouching) {
			this.currentlyCrouching = wantsCrouch;
			this.callbacks.onCrouchChange?.(wantsCrouch);
		}
		const targetEye = wantsCrouch ? this.crouchEyeHeight : this.standEyeHeight;
		this.currentEyeHeight += (targetEye - this.currentEyeHeight) * Math.min(1, clampedDt * 14);

		// Subtle camera tilt while sliding
		const targetRoll = this.slideTimer > 0 ? 0.055 : 0;
		this.roll += (targetRoll - this.roll) * Math.min(1, clampedDt * 12);
		this.syncRotation();

		let moveForward = 0;
		let moveRight = 0;

		if (this.keys.has('forward')) moveForward += 1;
		if (this.keys.has('backward')) moveForward -= 1;
		if (this.keys.has('right')) moveRight += 1;
		if (this.keys.has('left')) moveRight -= 1;

		const joyMag = Math.hypot(this.joyX, this.joyY);
		moveRight += this.joyX;
		moveForward += this.joyY;

		const len = Math.hypot(moveForward, moveRight);
		if (len > 1) {
			moveForward /= len;
			moveRight /= len;
		}

		const moving = len > 0.02;
		const wantsSprint =
			moving &&
			!wantsCrouch &&
			(this.shiftHeld || this.doubleWTapSprint || this.mobileSprintToggle || joyMag > 0.86);

		if (wantsSprint !== this.currentlySprinting) {
			this.currentlySprinting = wantsSprint;
			this.callbacks.onSprintChange?.(wantsSprint);
		}

		// Smooth Sprint FOV transition
		const targetFov = wantsSprint || this.slideTimer > 0 ? this.sprintFov : this.baseFov;
		if (Math.abs(this.camera.fov - targetFov) > 0.05) {
			this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, clampedDt * 10);
			this.camera.updateProjectionMatrix();
		}

		let dx = 0;
		let dz = 0;

		if (this.slideTimer > 0) {
			this.slideTimer = Math.max(0, this.slideTimer - clampedDt);
			const slideSpeed = 6.0 + (this.slideTimer / 0.52) * 11.0;
			dx = this.slideDirX * slideSpeed * clampedDt;
			dz = this.slideDirZ * slideSpeed * clampedDt;
		} else if (this.gliding) {
			const glideFwd = moving ? Math.max(0.45, moveForward) : 0.88;
			const forwardX = -Math.sin(this.yaw);
			const forwardZ = -Math.cos(this.yaw);
			const rightX = Math.cos(this.yaw);
			const rightZ = -Math.sin(this.yaw);
			const glideSpeed = 12.2 * this.speedMul;
			dx = (forwardX * glideFwd + rightX * moveRight * 0.7) * glideSpeed * clampedDt;
			dz = (forwardZ * glideFwd + rightZ * moveRight * 0.7) * glideSpeed * clampedDt;
		} else if (moving) {
			const baseSpeed = wantsCrouch ? this.crouchSpeed : wantsSprint ? this.sprintSpeed : this.walkSpeed;
			const speed = baseSpeed * this.speedMul;
			const forwardX = -Math.sin(this.yaw);
			const forwardZ = -Math.cos(this.yaw);
			const rightX = Math.cos(this.yaw);
			const rightZ = -Math.sin(this.yaw);

			dx = (forwardX * moveForward + rightX * moveRight) * speed * clampedDt;
			dz = (forwardZ * moveForward + rightZ * moveRight) * speed * clampedDt;
		}

		if (dx !== 0 || dz !== 0) {
			const nextX = this.camera.position.x + dx;
			const hitX = this.findCollidingObstacle(nextX, this.camera.position.z, this.feetY);
			if (!hitX) {
				const stepX = this.tryVoxelStep(nextX, this.camera.position.z);
				if (stepX.allowed) {
					this.camera.position.x = this.infiniteBounds ? nextX : Math.max(this.minXBound, Math.min(this.maxXBound, nextX));
					if (stepX.steppedY !== null) this.feetY = stepX.steppedY;
				}
			} else {
				this.tryAutoMantle(hitX);
			}

			const nextZ = this.camera.position.z + dz;
			const hitZ = this.findCollidingObstacle(this.camera.position.x, nextZ, this.feetY);
			if (!hitZ) {
				const stepZ = this.tryVoxelStep(this.camera.position.x, nextZ);
				if (stepZ.allowed) {
					this.camera.position.z = this.infiniteBounds ? nextZ : Math.max(this.minZBound, Math.min(this.maxZBound, nextZ));
					if (stepZ.steppedY !== null) this.feetY = stepZ.steppedY;
				}
			} else {
				this.tryAutoMantle(hitZ);
			}
		}

		if (this.flyMode) {
			if (this.gliding) {
				this.gliding = false;
				this.callbacks.onGlideChange?.(false);
			}
			const climb = this.getFlyVerticalInput();
			this.feetY = Math.max(this.minFloorY, Math.min(64, this.feetY + climb * 12.5 * clampedDt));
			this.velY = 0;
			this.grounded = false;
			this.camera.position.y = this.feetY + this.currentEyeHeight;
			return;
		}

		// Vertical physics + 3D roof/slope platform support, ceiling clamp & Energy Glider
		const prevGliding = this.gliding;
		const actorHeight = this.crouchHeld ? 1.18 : 1.82;
		const supportY = this.getSupportY(this.camera.position.x, this.camera.position.z, this.feetY);
		if (!this.grounded || this.feetY > supportY + 0.01 || this.velY > 0) {
			const prevFeetY = this.feetY;
			this.velY += this.gravity * clampedDt;
			if (this.gravityMode === 'zero') {
				this.velY *= Math.pow(0.88, clampedDt * 10);
			}

			const wantsGlide = (this.jumpHeld || this.touchJumpHeld) && this.velY < -0.5;
			if (wantsGlide) {
				const canAfford = !this.callbacks.consumeGlideEnergy || this.callbacks.consumeGlideEnergy(12 * clampedDt);
				this.gliding = canAfford;
				if (canAfford) {
					this.velY = Math.max(this.velY, -2.1);
				}
			} else {
				this.gliding = false;
			}

			this.feetY += this.velY * clampedDt;

			if (this.velY > 0) {
				const r = this.playerRadius;
				const px = this.camera.position.x;
				const pz = this.camera.position.z;
				for (let i = 0; i < this.obstacles.length; i++) {
					const obs = this.obstacles[i];
					if (px + r > obs.minX && px - r < obs.maxX && pz + r > obs.minZ && pz - r < obs.maxZ) {
						const clampedCeiling = computeCeilingClampY(prevFeetY, this.feetY, actorHeight, obs);
						if (clampedCeiling !== null) {
							this.feetY = clampedCeiling;
							this.velY = 0;
							break;
						}
					}
				}
				if (this.voxelCollider && this.collidesVoxelAtHeight(px, pz, this.feetY + actorHeight - 0.1)) {
					this.feetY = Math.floor(prevFeetY + 0.05);
					this.velY = 0;
				}
			}

			const landedSupport = this.getSupportY(this.camera.position.x, this.camera.position.z, this.feetY);
			if (this.feetY <= landedSupport) {
				const impact = Math.abs(this.velY);
				this.feetY = landedSupport;
				this.velY = 0;
				if (!this.grounded && impact > 2.2) {
					this.callbacks.onLand?.(Math.min(1.6, impact / 10));
				}
				this.grounded = true;
				this.jumpsUsed = 0;
				this.gliding = false;
			} else {
				this.grounded = false;
			}
		} else {
			this.feetY = supportY;
			this.grounded = true;
			this.jumpsUsed = 0;
			this.gliding = false;
		}

		if (this.gliding !== prevGliding) {
			this.callbacks.onGlideChange?.(this.gliding);
		}

		this.camera.position.y = this.feetY + this.currentEyeHeight;
	}

	private tryAutoMantle(obs: BoxObstacle) {
		if (this.grounded || this.mantleCooldown > 0) return;
		// If airborne near the top edge of a prism roof, assist climbing onto the roof
		if (this.feetY >= obs.topY - 1.55 && this.feetY < obs.topY + 0.1) {
			this.feetY = obs.topY + 0.05;
			this.velY = Math.max(this.velY, 3.2);
			this.mantleCooldown = 0.45;
			// Nudge slightly toward roof center so player lands cleanly on top
			const cx = (obs.minX + obs.maxX) * 0.5;
			const cz = (obs.minZ + obs.maxZ) * 0.5;
			this.camera.position.x += (cx - this.camera.position.x) * 0.18;
			this.camera.position.z += (cz - this.camera.position.z) * 0.18;
			this.callbacks.onMantle?.();
		}
	}

	private collidesVoxelAtHeight(x: number, z: number, wy: number): boolean {
		if (!this.voxelCollider) return false;
		const r = 0.36;
		const iy = Math.floor(wy);
		return (
			this.voxelCollider.isSolid(x - r, iy, z - r) ||
			this.voxelCollider.isSolid(x + r, iy, z - r) ||
			this.voxelCollider.isSolid(x - r, iy, z + r) ||
			this.voxelCollider.isSolid(x + r, iy, z + r)
		);
	}

	private tryVoxelStep(x: number, z: number): { allowed: boolean; steppedY: number | null } {
		if (!this.voxelCollider) return { allowed: true, steppedY: null };
		const bodyBlocked =
			this.collidesVoxelAtHeight(x, z, this.feetY + 0.25) ||
			this.collidesVoxelAtHeight(x, z, this.feetY + 1.15);
		if (!bodyBlocked) return { allowed: true, steppedY: null };

		// 1-block smooth auto-step when grounded and headroom is open
		if (this.grounded) {
			const stepY = Math.floor(this.feetY + 0.1) + 1;
			if (
				stepY - this.feetY <= 1.05 &&
				!this.collidesVoxelAtHeight(x, z, stepY + 0.2) &&
				!this.collidesVoxelAtHeight(x, z, stepY + 1.2)
			) {
				return { allowed: true, steppedY: stepY };
			}
		}
		return { allowed: false, steppedY: null };
	}

	private getSupportY(x: number, z: number, feetY: number): number {
		let bestY = Math.max(this.externalFloorY, this.minFloorY);
		if (this.voxelCollider) {
			bestY = Math.max(bestY, this.voxelCollider.getSupportY(x, z, feetY, 0.28));
		}
		const margin = 0.28;
		for (let i = 0; i < this.obstacles.length; i++) {
			const obs = this.obstacles[i];
			if (x + margin > obs.minX && x - margin < obs.maxX && z + margin > obs.minZ && z - margin < obs.maxZ) {
				if (feetY < (obs.baseY ?? 0) - 0.15) continue;
				const surfY = computeObstacleSurfaceY(x, z, obs);
				const tol = obs.slopeDirX !== undefined ? 0.85 : 0.45;
				if (feetY >= surfY - tol && surfY > bestY) {
					bestY = surfY;
				}
			}
		}
		return bestY;
	}

	private findCollidingObstacle(x: number, z: number, feetY: number): BoxObstacle | null {
		const r = this.playerRadius;
		const actorHeight = this.crouchHeld ? 1.18 : 1.82;
		for (let i = 0; i < this.obstacles.length; i++) {
			const obs = this.obstacles[i];
			if (x + r > obs.minX && x - r < obs.maxX && z + r > obs.minZ && z - r < obs.maxZ) {
				const surfY = computeObstacleSurfaceY(x, z, obs);
				const stepTol = obs.slopeDirX !== undefined ? 0.78 : 0.42;
				if (!doesVerticalRangeOverlap(feetY, actorHeight, obs, surfY, stepTol)) continue;
				return obs;
			}
		}
		return null;
	}

	dispose() {
		window.removeEventListener('keydown', this.onKeyDown);
		window.removeEventListener('keyup', this.onKeyUp);
		window.removeEventListener('blur', this.onBlur);
		this.domContainer.removeEventListener('mousedown', this.onMouseDown);
		this.domContainer.removeEventListener('pointerdown', this.onPointerDown);
		window.removeEventListener('pointermove', this.onPointerMove);
		window.removeEventListener('pointerup', this.onPointerUp);
		document.removeEventListener('pointerlockchange', this.onPointerLockChange);
		this.exitPointerLock();
	}
}
