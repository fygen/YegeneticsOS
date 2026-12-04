import * as THREE from 'three';
import { soundEngine } from '$lib/audio/SoundEngine';
import { createSafeWebGLRenderer, disposeWebGLRenderer } from '$lib/three/webgl';
import type { ArcadeDifficulty, ArcadeHudState, CvItem, PerfTelemetry, QualityLevel } from '$lib/types';
import type { ArcadeGameModule } from './types';

export interface ArcadeHostOptions {
	items: CvItem[];
	themeHex: string;
	difficulty: ArcadeDifficulty;
	quality: QualityLevel;
	isTouch: boolean;
	onHudUpdate: (hud: ArcadeHudState) => void;
	onUnlockItem: (item: CvItem) => void;
	onTelemetry?: (stats: PerfTelemetry) => void;
	onWebGLError?: (err: unknown) => void;
}

/**
 * Shared pure-WebGL Arcade host providing a 1-draw-call procedural neon floor,
 * DRS resolution scaling, normalized pointer/swipe + keyboard input, and module lifecycle.
 */
export class ArcadeHost {
	private container: HTMLElement;
	private options: ArcadeHostOptions;
	private scene = new THREE.Scene();
	private camera: THREE.PerspectiveCamera;
	private renderer: THREE.WebGLRenderer;
	private activeGame: ArcadeGameModule | null = null;

	private floorShaderMat: THREE.ShaderMaterial | null = null;
	private disposables: Array<{ dispose: () => void }> = [];
	private resizeObserver: ResizeObserver;

	private rafId = 0;
	private pausedHidden = false;
	private contextLost = false;
	private disposeContextListeners: (() => void) | null = null;
	private clock = new THREE.Clock();

	private qualityMode: QualityLevel;
	private currentDpr = 1;
	private frameTimes: number[] = [];
	private lastTelemetryTime = 0;
	private fpsAccumulator = 0;
	private fpsFrames = 0;
	private rendererLabel = 'WebGL';

	private pointerActive = false;
	private activeTouchId: number | null = null;
	private lastNx = 0;
	private lastNy = 0;
	private lastMoveTime = 0;
	private lastVx = 0;
	private lastVy = 0;

	constructor(container: HTMLElement, options: ArcadeHostOptions) {
		this.container = container;
		this.options = options;
		this.qualityMode = options.quality;

		const width = container.clientWidth || window.innerWidth;
		const height = container.clientHeight || window.innerHeight;

		this.scene.background = new THREE.Color(0x000000);
		this.scene.fog = new THREE.FogExp2(0x000000, 0.015);
		this.camera = new THREE.PerspectiveCamera(56, width / height, 0.1, 140);

		try {
			const created = createSafeWebGLRenderer({
				antialias: !options.isTouch && options.quality === 'high',
				onContextLost: () => {
					this.contextLost = true;
				},
				onContextRestored: () => {
					this.contextLost = false;
					this.clock.getDelta();
				}
			});
			this.renderer = created.renderer;
			this.rendererLabel = created.rendererLabel;
			this.disposeContextListeners = created.disposeContextListeners;
		} catch (err) {
			options.onWebGLError?.(err);
			throw err;
		}

		this.currentDpr = this.targetDpr(options.quality);
		this.renderer.setPixelRatio(this.currentDpr);
		this.renderer.setSize(width, height);
		this.renderer.domElement.style.position = 'absolute';
		this.renderer.domElement.style.inset = '0';
		this.renderer.domElement.style.width = '100%';
		this.renderer.domElement.style.height = '100%';
		this.renderer.domElement.style.touchAction = 'none';
		container.appendChild(this.renderer.domElement);

		this.setupSharedFloor(options.themeHex);
		this.bindEvents();
		this.resizeObserver = new ResizeObserver(() => this.handleResize());
		this.resizeObserver.observe(container);
		this.startLoop();
	}

	private targetDpr(q: QualityLevel): number {
		const raw = window.devicePixelRatio || 1;
		if (q === 'low') return Math.min(raw, 1.0);
		if (q === 'medium') return Math.min(raw, 1.25);
		if (q === 'high') return Math.min(raw, 1.75);
		return Math.min(raw, this.options.isTouch ? 1.25 : 1.5);
	}

	private setupSharedFloor(themeHex: string) {
		const floorGeo = new THREE.PlaneGeometry(80, 90);
		const floorMat = new THREE.ShaderMaterial({
			uniforms: {
				uGridColor: { value: new THREE.Color(themeHex) },
				uBgColor: { value: new THREE.Color(0x020409) }
			},
			vertexShader: `
				precision highp float;
				varying vec3 vWorldPos;
				void main() {
					vec4 wp = modelMatrix * vec4(position, 1.0);
					vWorldPos = wp.xyz;
					gl_Position = projectionMatrix * viewMatrix * wp;
				}
			`,
			fragmentShader: `
				precision highp float;
				varying vec3 vWorldPos;
				uniform vec3 uGridColor;
				uniform vec3 uBgColor;
				void main() {
					vec2 coord = vWorldPos.xz * 0.5;
					vec2 grid = abs(fract(coord - 0.5) - 0.5);
					float line = 1.0 - smoothstep(0.0, 0.045, min(grid.x, grid.y));
					float dist = length(vWorldPos.xz);
					float fade = exp(-dist * 0.045);
					vec3 col = mix(uBgColor, uGridColor * 0.3, line * fade);
					gl_FragColor = vec4(col, 1.0);
				}
			`
		});
		this.floorShaderMat = floorMat;
		const floor = new THREE.Mesh(floorGeo, floorMat);
		floor.rotation.x = -Math.PI / 2;
		floor.position.y = -0.02;
		this.scene.add(floor);
		this.disposables.push(floorGeo, floorMat);
	}

	loadGame(module: ArcadeGameModule) {
		if (this.activeGame) {
			this.activeGame.dispose();
		}
		this.activeGame = module;
		module.init({
			scene: this.scene,
			camera: this.camera,
			items: this.options.items,
			themeHex: this.options.themeHex,
			difficulty: this.options.difficulty,
			onHudUpdate: this.options.onHudUpdate,
			onUnlockItem: this.options.onUnlockItem
		});
		module.onResize?.(this.camera.aspect);
	}

	getGame(): ArcadeGameModule | null {
		return this.activeGame;
	}

	setQuality(level: QualityLevel) {
		this.qualityMode = level;
		this.currentDpr = this.targetDpr(level);
		this.renderer.setPixelRatio(this.currentDpr);
		this.frameTimes.length = 0;
	}

	setThemeColor(hex: string) {
		this.options.themeHex = hex;
		if (this.floorShaderMat) {
			this.floorShaderMat.uniforms.uGridColor.value.set(hex);
		}
		this.activeGame?.setThemeColor(hex);
	}

	setDifficulty(diff: ArcadeDifficulty) {
		this.options.difficulty = diff;
		this.activeGame?.setDifficulty(diff);
	}

	private normalizeClient(clientX: number, clientY: number): [number, number] {
		const rect = this.renderer.domElement.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return [0, 0];
		const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
		const ny = ((clientY - rect.top) / rect.height) * 2 - 1;
		return [Math.max(-1, Math.min(1, nx)), Math.max(-1, Math.min(1, ny))];
	}

	private onTouchStart = (e: TouchEvent) => {
		soundEngine.unlock();
		if (this.activeTouchId !== null) return;
		const touch = e.changedTouches[0];
		if (!touch) return;
		e.preventDefault();
		this.activeTouchId = touch.identifier;
		const [nx, ny] = this.normalizeClient(touch.clientX, touch.clientY);
		this.lastNx = nx;
		this.lastNy = ny;
		this.lastMoveTime = performance.now();
		this.lastVx = 0;
		this.lastVy = 0;
		this.activeGame?.handlePointerDown(nx, ny);
	};

	private onTouchMove = (e: TouchEvent) => {
		if (this.activeTouchId === null) return;
		for (const touch of Array.from(e.changedTouches)) {
			if (touch.identifier === this.activeTouchId) {
				e.preventDefault();
				const [nx, ny] = this.normalizeClient(touch.clientX, touch.clientY);
				const now = performance.now();
				const dt = Math.max(0.008, (now - this.lastMoveTime) / 1000);
				this.lastVx = (nx - this.lastNx) / dt;
				this.lastVy = (ny - this.lastNy) / dt;
				this.lastNx = nx;
				this.lastNy = ny;
				this.lastMoveTime = now;
				this.activeGame?.handlePointerMove(nx, ny, this.lastVx, this.lastVy);
				break;
			}
		}
	};

	private onTouchEnd = (e: TouchEvent) => {
		if (this.activeTouchId === null) return;
		for (const touch of Array.from(e.changedTouches)) {
			if (touch.identifier === this.activeTouchId) {
				this.activeTouchId = null;
				this.activeGame?.handlePointerUp(this.lastVx, this.lastVy);
				break;
			}
		}
	};

	private onPointerDown = (e: PointerEvent) => {
		soundEngine.unlock();
		if (e.pointerType === 'touch') return;
		this.pointerActive = true;
		const [nx, ny] = this.normalizeClient(e.clientX, e.clientY);
		this.lastNx = nx;
		this.lastNy = ny;
		this.lastMoveTime = performance.now();
		this.lastVx = 0;
		this.lastVy = 0;
		this.activeGame?.handlePointerDown(nx, ny);
	};

	private onPointerMove = (e: PointerEvent) => {
		if (e.pointerType === 'touch') return;
		const [nx, ny] = this.normalizeClient(e.clientX, e.clientY);
		const now = performance.now();
		const dt = Math.max(0.008, (now - this.lastMoveTime) / 1000);
		this.lastVx = (nx - this.lastNx) / dt;
		this.lastVy = (ny - this.lastNy) / dt;
		this.lastNx = nx;
		this.lastNy = ny;
		this.lastMoveTime = now;
		if (this.pointerActive || !this.options.isTouch) {
			this.activeGame?.handlePointerMove(nx, ny, this.lastVx, this.lastVy);
		}
	};

	private onPointerUp = (e: PointerEvent) => {
		if (e.pointerType === 'touch') return;
		if (this.pointerActive) {
			this.pointerActive = false;
			this.activeGame?.handlePointerUp(this.lastVx, this.lastVy);
		}
	};

	private onKeyDown = (e: KeyboardEvent) => {
		soundEngine.unlock();
		const activeTag = document.activeElement?.tagName;
		if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
		this.activeGame?.handleKeyDown(e.code, e.key);
	};

	private onKeyUp = (e: KeyboardEvent) => {
		this.activeGame?.handleKeyUp(e.code, e.key);
	};

	private onVisibilityChange = () => {
		this.pausedHidden = document.hidden;
		if (this.pausedHidden) {
			cancelAnimationFrame(this.rafId);
			this.rafId = 0;
		} else if (!this.rafId) {
			this.clock.getDelta();
			this.startLoop();
		}
	};

	private bindEvents() {
		const el = this.renderer.domElement;
		el.addEventListener('touchstart', this.onTouchStart, { passive: false });
		el.addEventListener('touchmove', this.onTouchMove, { passive: false });
		el.addEventListener('touchend', this.onTouchEnd);
		el.addEventListener('touchcancel', this.onTouchEnd);
		el.addEventListener('pointerdown', this.onPointerDown);
		window.addEventListener('pointermove', this.onPointerMove);
		window.addEventListener('pointerup', this.onPointerUp);
		window.addEventListener('keydown', this.onKeyDown);
		window.addEventListener('keyup', this.onKeyUp);
		document.addEventListener('visibilitychange', this.onVisibilityChange);
	}

	private handleResize() {
		const w = this.container.clientWidth || window.innerWidth;
		const h = this.container.clientHeight || window.innerHeight;
		if (w <= 0 || h <= 0) return;
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		this.renderer.setSize(w, h);
		this.activeGame?.onResize?.(this.camera.aspect);
	}

	private startLoop() {
		const tick = () => {
			this.rafId = requestAnimationFrame(tick);
			if (this.pausedHidden || this.contextLost) return;
			const dt = Math.min(this.clock.getDelta(), 0.05);
			this.activeGame?.update(dt);
			this.renderer.render(this.scene, this.camera);
			this.updateTelemetryAndDrs(dt);
		};
		tick();
	}

	private updateTelemetryAndDrs(dt: number) {
		const ms = dt * 1000;
		this.fpsAccumulator += dt;
		this.fpsFrames++;

		if (this.qualityMode === 'auto') {
			this.frameTimes.push(ms);
			if (this.frameTimes.length >= 30) {
				let sum = 0;
				for (let i = 0; i < this.frameTimes.length; i++) sum += this.frameTimes[i];
				const avgMs = sum / this.frameTimes.length;
				this.frameTimes.length = 0;
				const maxDpr = this.targetDpr('auto');
				if (avgMs > 25 && this.currentDpr > 0.72) {
					this.currentDpr = Math.max(0.7, Number((this.currentDpr - 0.15).toFixed(2)));
					this.renderer.setPixelRatio(this.currentDpr);
				} else if (avgMs < 13 && this.currentDpr < maxDpr) {
					this.currentDpr = Math.min(maxDpr, Number((this.currentDpr + 0.1).toFixed(2)));
					this.renderer.setPixelRatio(this.currentDpr);
				}
			}
		}

		const now = performance.now();
		if (now - this.lastTelemetryTime >= 500 && this.fpsAccumulator > 0) {
			const fps = Math.round(this.fpsFrames / this.fpsAccumulator);
			this.options.onTelemetry?.({
				fps,
				frameMs: Number(((this.fpsAccumulator / this.fpsFrames) * 1000).toFixed(1)),
				dpr: this.currentDpr,
				drawCalls: this.renderer.info.render.calls,
				textures: this.renderer.info.memory.textures,
				rendererInfo: this.rendererLabel
			});
			this.lastTelemetryTime = now;
			this.fpsAccumulator = 0;
			this.fpsFrames = 0;
		}
	}

	dispose() {
		cancelAnimationFrame(this.rafId);
		const el = this.renderer.domElement;
		el.removeEventListener('touchstart', this.onTouchStart);
		el.removeEventListener('touchmove', this.onTouchMove);
		el.removeEventListener('touchend', this.onTouchEnd);
		el.removeEventListener('touchcancel', this.onTouchEnd);
		el.removeEventListener('pointerdown', this.onPointerDown);
		window.removeEventListener('pointermove', this.onPointerMove);
		window.removeEventListener('pointerup', this.onPointerUp);
		window.removeEventListener('keydown', this.onKeyDown);
		window.removeEventListener('keyup', this.onKeyUp);
		document.removeEventListener('visibilitychange', this.onVisibilityChange);
		this.resizeObserver.disconnect();
		this.activeGame?.dispose();
		for (const d of this.disposables) d.dispose();
		this.disposeContextListeners?.();
		disposeWebGLRenderer(this.renderer);
		this.renderer.domElement.remove();
	}
}
