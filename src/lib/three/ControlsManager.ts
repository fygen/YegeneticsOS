import * as THREE from 'three';

export interface BoxObstacle {
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
}

export interface ControlsCallbacks {
	onInteract?: () => void;
	onFpsChange?: (locked: boolean) => void;
	isPaused?: () => boolean;
}

/**
 * Handles desktop (WASD + Arrows case-insensitive, Space jump, E interact,
 * hybrid drag-look + optional PointerLock) and mobile multi-touch joystick/look.
 */
export class ControlsManager {
	private camera: THREE.PerspectiveCamera;
	private domContainer: HTMLElement;
	private callbacks: ControlsCallbacks;
	private obstacles: BoxObstacle[] = [];

	private keys = new Set<string>();
	private yaw = 0;
	private pitch = -0.04;
	private velY = 0;
	private grounded = true;
	private readonly eyeHeight = 1.75;
	private readonly walkSpeed = 7.4;
	private readonly jumpImpulse = 6.6;
	private readonly gravity = -18.5;
	private readonly playerRadius = 0.72;

	private joyX = 0;
	private joyY = 0;

	private dragging = false;
	private lastPointerX = 0;
	private lastPointerY = 0;
	private activePointerId: number | null = null;
	private pointerLocked = false;
	private minZBound = -180;
	private maxZBound = 14;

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

	setPose(x: number, y: number, z: number, yaw = 0, pitch = -0.04) {
		this.camera.position.set(x, y, z);
		this.yaw = yaw;
		this.pitch = pitch;
		this.velY = 0;
		this.grounded = y <= this.eyeHeight + 0.01;
		this.syncRotation();
	}

	getYaw(): number {
		return this.yaw;
	}

	getPitch(): number {
		return this.pitch;
	}

	setJoystickVector(x: number, y: number) {
		this.joyX = Math.max(-1, Math.min(1, x));
		this.joyY = Math.max(-1, Math.min(1, y));
	}

	addLookDelta(dx: number, dy: number) {
		if (this.callbacks.isPaused?.()) return;
		const sensitivity = 0.0042;
		this.yaw -= dx * sensitivity;
		this.pitch = Math.max(-1.32, Math.min(1.15, this.pitch - dy * sensitivity));
		this.syncRotation();
	}

	triggerJump() {
		if (this.callbacks.isPaused?.()) return;
		if (this.grounded) {
			this.velY = this.jumpImpulse;
			this.grounded = false;
		}
	}

	togglePointerLock() {
		if (this.pointerLocked) {
			document.exitPointerLock?.();
		} else {
			this.domContainer.requestPointerLock?.();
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
	}

	private isInteractiveTarget(target: EventTarget | null): boolean {
		const el = target as HTMLElement | null;
		if (!el || typeof el.closest !== 'function') return false;
		return Boolean(el.closest('button, a, input, textarea, select, iframe, .tron-yt-embed, .face-interactive, .tron-face-scroll'));
	}

	private onKeyDown = (e: KeyboardEvent) => {
		if (this.callbacks.isPaused?.()) return;
		const activeTag = document.activeElement?.tagName;
		if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

		const keyLower = e.key.toLowerCase();
		const code = e.code;

		if (code === 'KeyW' || keyLower === 'w' || code === 'ArrowUp') {
			this.keys.add('forward');
		} else if (code === 'KeyS' || keyLower === 's' || code === 'ArrowDown') {
			this.keys.add('backward');
		} else if (code === 'KeyA' || keyLower === 'a' || code === 'ArrowLeft') {
			this.keys.add('left');
		} else if (code === 'KeyD' || keyLower === 'd' || code === 'ArrowRight') {
			this.keys.add('right');
		} else if (code === 'Space' || e.key === ' ') {
			e.preventDefault();
			this.triggerJump();
		} else if (code === 'KeyE' || keyLower === 'e') {
			e.preventDefault();
			this.callbacks.onInteract?.();
		} else if (code === 'KeyF' || keyLower === 'f') {
			e.preventDefault();
			this.togglePointerLock();
		}
	};

	private onKeyUp = (e: KeyboardEvent) => {
		const keyLower = e.key.toLowerCase();
		const code = e.code;

		if (code === 'KeyW' || keyLower === 'w' || code === 'ArrowUp') {
			this.keys.delete('forward');
		} else if (code === 'KeyS' || keyLower === 's' || code === 'ArrowDown') {
			this.keys.delete('backward');
		} else if (code === 'KeyA' || keyLower === 'a' || code === 'ArrowLeft') {
			this.keys.delete('left');
		} else if (code === 'KeyD' || keyLower === 'd' || code === 'ArrowRight') {
			this.keys.delete('right');
		}
	};

	private onPointerDown = (e: PointerEvent) => {
		if (this.callbacks.isPaused?.()) return;
		if (e.pointerType === 'touch') return; // Touch handled by MobileControls
		if (this.pointerLocked) return;
		if (this.isInteractiveTarget(e.target)) return;

		this.dragging = true;
		this.activePointerId = e.pointerId;
		this.lastPointerX = e.clientX;
		this.lastPointerY = e.clientY;
	};

	private onPointerMove = (e: PointerEvent) => {
		if (this.callbacks.isPaused?.()) return;
		if (this.pointerLocked) {
			this.addLookDelta(e.movementX, e.movementY);
			return;
		}
		if (!this.dragging || e.pointerId !== this.activePointerId) return;
		const dx = e.clientX - this.lastPointerX;
		const dy = e.clientY - this.lastPointerY;
		this.lastPointerX = e.clientX;
		this.lastPointerY = e.clientY;
		this.addLookDelta(dx * 1.15, dy * 1.15);
	};

	private onPointerUp = (e: PointerEvent) => {
		if (e.pointerId === this.activePointerId) {
			this.dragging = false;
			this.activePointerId = null;
		}
	};

	private onPointerLockChange = () => {
		this.pointerLocked = document.pointerLockElement === this.domContainer;
		this.callbacks.onFpsChange?.(this.pointerLocked);
	};

	private onBlur = () => {
		this.keys.clear();
		this.dragging = false;
		this.joyX = 0;
		this.joyY = 0;
	};

	private bindEvents() {
		window.addEventListener('keydown', this.onKeyDown);
		window.addEventListener('keyup', this.onKeyUp);
		window.addEventListener('blur', this.onBlur);
		this.domContainer.addEventListener('pointerdown', this.onPointerDown);
		window.addEventListener('pointermove', this.onPointerMove);
		window.addEventListener('pointerup', this.onPointerUp);
		document.addEventListener('pointerlockchange', this.onPointerLockChange);
	}

	update(dt: number) {
		if (this.callbacks.isPaused?.()) return;
		const clampedDt = Math.min(dt, 0.05);

		let moveForward = 0;
		let moveRight = 0;

		if (this.keys.has('forward')) moveForward += 1;
		if (this.keys.has('backward')) moveForward -= 1;
		if (this.keys.has('right')) moveRight += 1;
		if (this.keys.has('left')) moveRight -= 1;

		moveRight += this.joyX;
		moveForward += this.joyY;

		const len = Math.hypot(moveForward, moveRight);
		if (len > 1) {
			moveForward /= len;
			moveRight /= len;
		}

		if (len > 0.01) {
			const forwardX = -Math.sin(this.yaw);
			const forwardZ = -Math.cos(this.yaw);
			const rightX = Math.cos(this.yaw);
			const rightZ = -Math.sin(this.yaw);

			const dx = (forwardX * moveForward + rightX * moveRight) * this.walkSpeed * clampedDt;
			const dz = (forwardZ * moveForward + rightZ * moveRight) * this.walkSpeed * clampedDt;

			const nextX = this.camera.position.x + dx;
			if (!this.collides(nextX, this.camera.position.z)) {
				this.camera.position.x = Math.max(-16, Math.min(16, nextX));
			}
			const nextZ = this.camera.position.z + dz;
			if (!this.collides(this.camera.position.x, nextZ)) {
				this.camera.position.z = Math.max(this.minZBound, Math.min(this.maxZBound, nextZ));
			}
		}

		// Vertical jump & gravity physics
		if (!this.grounded || this.velY !== 0) {
			this.velY += this.gravity * clampedDt;
			this.camera.position.y += this.velY * clampedDt;
			if (this.camera.position.y <= this.eyeHeight) {
				this.camera.position.y = this.eyeHeight;
				this.velY = 0;
				this.grounded = true;
			}
		}
	}

	private collides(x: number, z: number): boolean {
		const r = this.playerRadius;
		for (const obs of this.obstacles) {
			if (x + r > obs.minX && x - r < obs.maxX && z + r > obs.minZ && z - r < obs.maxZ) {
				return true;
			}
		}
		return false;
	}

	dispose() {
		window.removeEventListener('keydown', this.onKeyDown);
		window.removeEventListener('keyup', this.onKeyUp);
		window.removeEventListener('blur', this.onBlur);
		this.domContainer.removeEventListener('pointerdown', this.onPointerDown);
		window.removeEventListener('pointermove', this.onPointerMove);
		window.removeEventListener('pointerup', this.onPointerUp);
		document.removeEventListener('pointerlockchange', this.onPointerLockChange);
		this.exitPointerLock();
	}
}
