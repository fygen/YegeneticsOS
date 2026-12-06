import * as THREE from 'three';
import { soundEngine } from '$lib/audio/SoundEngine';
import { controlBindings } from '$lib/engine/ControlBindings';
import { SKILL_KITS, type BotSpawnSpec } from '$lib/engine/ActorSkillKit';
import { AiBotManager, type BotAgent } from '$lib/engine/AiBotManager';
import { DynamicSpawner, type DynamicPropKind } from '$lib/engine/DynamicSpawner';
import { NeonTrailSystem } from '$lib/engine/NeonTrailSystem';
import { createWorldRules, formatWorldRules, getRuleTags, type WorldRuleConfig } from '$lib/engine/WorldRules';
import { commandBus } from '$lib/engine/commandRegistry';
import type { CommandDefinition } from '$lib/engine/CommandBus';
import type { SceneRuntime, SpawnEntityOptions, SpawnEntityResult } from '$lib/engine/SceneRuntime';
import { PulseCycleManager, type VehicleHudState } from '$lib/engine/VehicleSystem';
import { networkManager } from '$lib/net/NetworkManager';
import { appState } from '$lib/stores/appState.svelte';
import { ControlsManager, type BoxObstacle } from '$lib/three/ControlsManager';
import { GliderRig } from '$lib/three/GliderRig';
import { RemoteAvatarManager } from '$lib/three/RemoteAvatarManager';
import { createSafeWebGLRenderer, disposeWebGLRenderer } from '$lib/three/webgl';
import type {
	ArcadeDifficulty,
	Arena3DHudState,
	BotFaction,
	CvItem,
	DiscThrowEvent,
	GravityMode,
	PerfTelemetry,
	QualityLevel,
	RemotePeerState,
	SpawnableEntityKind,
	SwingStyle,
	WorldPresetId
} from '$lib/types';
import {
	computeLaunchVectors,
	predictDiscPath,
	resolveDiscClashes,
	stepDiscPhysics,
	type ArenaBounds,
	type ArenaBox,
	type DiscState
} from './DiscPhysics';

export interface DiscArena3DOptions {
	items: CvItem[];
	themeHex: string;
	difficulty: ArcadeDifficulty;
	quality: QualityLevel;
	isTouch: boolean;
	onHudUpdate: (hud: Arena3DHudState) => void;
	onUnlockItem: (item: CvItem) => void;
	onTelemetry?: (stats: PerfTelemetry) => void;
	onWebGLError?: (err: unknown) => void;
	onToggleTerminal?: () => void;
	onVehicleHud?: (hud: VehicleHudState) => void;
	isModalOpen?: () => boolean;
}

interface DiscVisual {
	state: DiscState;
	group: THREE.Group;
	ringMat: THREE.MeshBasicMaterial;
	coreMat: THREE.MeshBasicMaterial;
	trailLine: THREE.Line;
	trailGeo: THREE.BufferGeometry;
	trailMat: THREE.LineBasicMaterial;
	trailPositions: Float32Array;
}

const TRAIL_POINTS = 18;

interface CvCrystalTarget {
	item: CvItem;
	mesh: THREE.Mesh;
	mat: THREE.MeshBasicMaterial;
	pos: THREE.Vector3;
	unlocked: boolean;
}

interface SparkParticle {
	mesh: THREE.Mesh;
	mat: THREE.MeshBasicMaterial;
	vel: THREE.Vector3;
	life: number;
	maxLife: number;
}

const ARENA_HALF = 14;
const ARENA_HEIGHT = 9;
const ARENA_BOUNDS: ArenaBounds = {
	minX: -ARENA_HALF,
	maxX: ARENA_HALF,
	minY: 0,
	maxY: ARENA_HEIGHT,
	minZ: -ARENA_HALF,
	maxZ: ARENA_HALF
};

const SPAWN_POINTS: Array<[number, number, number, number]> = [
	[0, 1.75, 11.2, 0],
	[0, 1.75, -11.2, Math.PI],
	[-11.2, 1.75, 0, -Math.PI / 2],
	[11.2, 1.75, 0, Math.PI / 2]
];

export class DiscArena3D implements SceneRuntime {
	readonly sceneId = 'arena3d';
	readonly sceneLabel = '3D Disc Arena';

	private container: HTMLElement;
	private options: DiscArena3DOptions;

	private scene = new THREE.Scene();
	private camera: THREE.PerspectiveCamera;
	private renderer: THREE.WebGLRenderer;
	private controls: ControlsManager;
	private gliderRig = new GliderRig('#00f0ff');
	private remoteAvatars: RemoteAvatarManager;
	private disposeContextListeners: (() => void) | null = null;
	private contextLost = false;
	private pausedHidden = false;
	private externalPaused = false;
	private resizeObserver: ResizeObserver;
	private rafId = 0;
	private clock = new THREE.Clock();

	private qualityMode: QualityLevel;
	private currentDpr = 1;
	private frameTimes: number[] = [];
	private lastTelemetryTime = 0;
	private fpsAccumulator = 0;
	private fpsFrames = 0;
	private rendererLabel = 'WebGL2';

	private floorMat: THREE.ShaderMaterial | null = null;
	private wallEdgeMat: THREE.LineBasicMaterial | null = null;
	private disposables: Array<{ dispose: () => void }> = [];

	// Geometry obstacles (shared between ControlsManager & DiscPhysics)
	private basePhysicsBoxes: ArenaBox[] = [];
	private baseControlBoxes: BoxObstacle[] = [];
	private physicsBoxes: ArenaBox[] = [];
	private controlBoxes: BoxObstacle[] = [];
	private crystals: CvCrystalTarget[] = [];
	private unlockedIds: string[] = [];

	// Dynamic vehicles, spawner, rules & AI/companion bots
	private rules: WorldRuleConfig = createWorldRules('arena');
	private botManager = new AiBotManager();
	private autoSoloBot = true;
	private vehicles: PulseCycleManager;
	private spawner: DynamicSpawner;
	private gravityMode: GravityMode = 'normal';
	private arenaSpeedMul = 1;
	private arenaJumpMul = 1;
	private lastVehicleHudAt = 0;
	private readonly _sparkVec = new THREE.Vector3();
	private readonly _botOrigin = new THREE.Vector3();
	private readonly _botFwd = new THREE.Vector3();
	private readonly _botRight = new THREE.Vector3();
	private readonly _botUp = new THREE.Vector3();

	// First-person hand disc & M&B preview line
	private handDiscGroup = new THREE.Group();
	private handDiscRingMat: THREE.MeshBasicMaterial;
	private previewLine: THREE.Line;
	private previewPositions = new Float32Array(26 * 3);
	private previewGeo = new THREE.BufferGeometry();
	private previewMat: THREE.LineBasicMaterial;

	// Pooled spark burst particles (zero GC during play)
	private sparks: SparkParticle[] = [];
	private nextSparkIdx = 0;

	// Active discs in flight
	private discs = new Map<string, DiscVisual>();
	private discGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.055, 6);
	private discCoreGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.065, 6);
	private bladeGeo = new THREE.BoxGeometry(0.66, 0.025, 0.08);
	private discCounter = 0;

	// Local player combat state
	private score = 0;
	private deaths = 0;
	private combo = 0;
	private charging = false;
	private chargeTime = 0;
	private chargeStyle: SwingStyle = 'straight';
	private swipeAccumX = 0;
	private swipeAccumY = 0;
	private parryTimer = 0;
	private parryCooldown = 0;
	private desyncTimer = 0;
	private lastKiller = '';
	private hurtCooldown = 0;

	private unsubThrow: () => void;
	private unsubParry: () => void;
	private unsubHit: () => void;
	private unsubClash: () => void;
	private unsubTrail: () => void;
	private trailSystem: NeonTrailSystem;
	private lastHudEmit = 0;

	private readonly _fwd = new THREE.Vector3();
	private readonly _right = new THREE.Vector3();
	private readonly _up = new THREE.Vector3();
	private readonly _proj = new THREE.Vector3();

	constructor(container: HTMLElement, options: DiscArena3DOptions) {
		this.container = container;
		this.options = options;
		this.qualityMode = options.quality;

		const width = container.clientWidth || window.innerWidth;
		const height = container.clientHeight || window.innerHeight;

		this.scene.background = new THREE.Color(0x000000);
		this.scene.fog = new THREE.FogExp2(0x000000, 0.016);
		this.camera = new THREE.PerspectiveCamera(68, width / height, 0.1, 140);
		this.scene.add(this.camera);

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

		this.controls = new ControlsManager(this.camera, container, {
			onInteract: () => {
				if (this.vehicles.isMounted() || this.vehicles.findNearestCycle(this.camera.position.x, this.camera.position.z)) {
					this.toggleMountCycle();
				}
			},
			onFpsClick: () => {
				// LMB handled seamlessly via mousedown/mouseup for M&B hold+release
			},
			onPointerDelta: (dx, dy) => {
				if (this.charging) {
					this.accumulateSwipe(dx, dy);
				}
			},
			onToggleTerminal: () => {
				this.options.onToggleTerminal?.();
			},
			onJump: (dbl) => (dbl ? soundEngine.playDoubleJump() : soundEngine.playJump()),
			onLand: (imp) => soundEngine.playLand(imp),
			onSlide: () => soundEngine.playSlide(),
			onMantle: () => soundEngine.playMantle(),
			onGlideChange: (g) => {
				appState.gliding = g;
			},
			consumeGlideEnergy: (amt) => appState.consumeEnergy(amt),
			isPaused: () => this.isInputFrozen()
		});
		this.controls.setBounds(-ARENA_HALF + 0.75, ARENA_HALF - 0.75, -ARENA_HALF + 0.75, ARENA_HALF - 0.75);
		this.controls.setPose(0, 1.75, 11.2, 0, -0.02);
		this.camera.add(this.gliderRig.group);
		this.gliderRig.setColor(options.themeHex);

		this.vehicles = new PulseCycleManager(this.scene);
		this.spawner = new DynamicSpawner(this.scene);
		this.remoteAvatars = new RemoteAvatarManager(this.scene);

		// First-person hand disc attached to camera
		this.handDiscRingMat = new THREE.MeshBasicMaterial({ color: options.themeHex, wireframe: true });
		const handRing = new THREE.Mesh(this.discGeo, this.handDiscRingMat);
		const handCoreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
		const handCore = new THREE.Mesh(this.discCoreGeo, handCoreMat);
		this.handDiscGroup.add(handRing, handCore);
		this.handDiscGroup.position.set(0.42, -0.34, -0.68);
		this.camera.add(this.handDiscGroup);
		this.disposables.push(this.handDiscRingMat, handCoreMat);

		// Preview trajectory line
		this.previewGeo.setAttribute('position', new THREE.BufferAttribute(this.previewPositions, 3));
		this.previewMat = new THREE.LineBasicMaterial({
			color: options.themeHex,
			transparent: true,
			opacity: 0.78
		});
		this.previewLine = new THREE.Line(this.previewGeo, this.previewMat);
		this.previewLine.visible = false;
		this.previewLine.frustumCulled = false;
		this.scene.add(this.previewLine);
		this.disposables.push(this.previewGeo, this.previewMat);

		this.buildArenaGeometry(options.themeHex);
		this.buildCvCrystals(options.items);
		this.buildSparkPool();
		this.bindEvents();

		this.trailSystem = new NeonTrailSystem(this.scene);
		this.unsubThrow = networkManager.onThrow((ev) => {
			if (ev.scene === '3d') return;
			this.spawnDiscFromEvent(ev);
		});
		this.unsubTrail = networkManager.onTrailSegment((pkt) => {
			if (pkt.scene === 'arcade') {
				this.trailSystem.addRemoteSegment(pkt);
			}
		});
		this.unsubParry = networkManager.onParry((ev) => {
			soundEngine.playParryDeflect();
			this.emitSparks(new THREE.Vector3(ev.px, ev.py, ev.pz), ev.ownerColor, 10);
		});
		this.unsubHit = networkManager.onHit((ev) => {
			if (ev.attackerId === networkManager.getLocalId()) {
				this.score += 1;
				this.combo += 1;
				soundEngine.playGoal(true);
				this.emitHud(true);
			}
		});
		this.unsubClash = networkManager.onClash((ev) => {
			soundEngine.playDiscClash();
			this.emitSparks(new THREE.Vector3(ev.x, ev.y, ev.z), '#ffffff', 12);
		});

		this.resizeObserver = new ResizeObserver(() => this.handleResize());
		this.resizeObserver.observe(container);
		this.rules.botDifficulty = options.difficulty;
		if (networkManager.getPeersForScene('arcade').length === 0) {
			this.ensureSoloBot();
		}
		this.startLoop();
		this.emitHud(true);
		commandBus.registerActiveScene(this);
		appState.registerSceneRuleHandler((patch) => this.applyRules(patch));
	}

	private ensureSoloBot() {
		if (!this.autoSoloBot || this.botManager.listBots().length > 0) return;
		this.botManager.spawnBot({
			id: '__arena_bot__',
			name: 'NEON-AI',
			faction: 'enemy',
			kit: 'disc',
			x: 0,
			y: 0,
			z: -10.5
		});
	}

	private isFrozen(): boolean {
		return (
			this.externalPaused ||
			this.pausedHidden ||
			this.contextLost ||
			appState.shouldPauseSimulation() ||
			(appState.netPeerCount === 0 && Boolean(this.options.isModalOpen?.()))
		);
	}

	private isInputFrozen(): boolean {
		return this.isFrozen() || appState.isInputBlocked() || Boolean(this.options.isModalOpen?.());
	}

	private targetDpr(q: QualityLevel): number {
		const raw = window.devicePixelRatio || 1;
		if (q === 'low') return Math.min(raw, 1.0);
		if (q === 'medium') return Math.min(raw, 1.25);
		if (q === 'high') return Math.min(raw, 1.75);
		return Math.min(raw, this.options.isTouch ? 1.25 : 1.5);
	}

	setQuality(q: QualityLevel) {
		this.qualityMode = q;
		this.currentDpr = this.targetDpr(q);
		this.renderer.setPixelRatio(this.currentDpr);
	}

	setThemeColor(hex: string) {
		this.gliderRig.setColor(hex);
		if (this.floorMat) this.floorMat.uniforms.uGridColor.value.set(hex);
		if (this.wallEdgeMat) this.wallEdgeMat.color.set(hex);
		this.handDiscRingMat.color.set(hex);
		this.previewMat.color.set(hex);
	}

	setDifficulty(diff: ArcadeDifficulty) {
		this.options.difficulty = diff;
		this.rules.botDifficulty = diff;
	}

	setGravityMode(mode: GravityMode) {
		this.gravityMode = mode;
		this.rules.gravity = mode;
		this.controls.setGravityMode(mode);
	}

	setBuffMultipliers(speedMul: number, jumpMul: number) {
		this.arenaSpeedMul = speedMul;
		this.arenaJumpMul = jumpMul;
		this.controls.setMultipliers(speedMul, jumpMul);
	}

	teleportToCoords(x: number, y: number, z: number) {
		if (this.vehicles.isMounted()) {
			this.toggleMountCycle();
		}
		this.controls.setPose(
			THREE.MathUtils.clamp(x, -ARENA_HALF + 1, ARENA_HALF - 1),
			Math.max(1.75, y),
			THREE.MathUtils.clamp(z, -ARENA_HALF + 1, ARENA_HALF - 1),
			this.controls.getYaw(),
			-0.02
		);
	}

	getPlayerPosition(): { x: number; y: number; z: number; yaw: number } {
		const active = this.vehicles.getActiveCycle();
		if (active) {
			return { x: active.pos.x, y: active.pos.y + 1.75, z: active.pos.z, yaw: active.yaw };
		}
		return {
			x: this.camera.position.x,
			y: this.camera.position.y,
			z: this.camera.position.z,
			yaw: this.controls.getYaw()
		};
	}

	spawnEntity(kind: SpawnableEntityKind, opts?: SpawnEntityOptions): SpawnEntityResult {
		const pos = this.getPlayerPosition();
		const yaw = opts?.yaw ?? pos.yaw;
		const sx = THREE.MathUtils.clamp(opts?.x ?? pos.x - Math.sin(yaw) * 3.4, -ARENA_HALF + 1.5, ARENA_HALF - 1.5);
		const sy = opts?.y ?? 0;
		const sz = THREE.MathUtils.clamp(opts?.z ?? pos.z - Math.cos(yaw) * 3.4, -ARENA_HALF + 1.5, ARENA_HALF - 1.5);
		const color = opts?.color || appState.netColor || '#00f0ff';

		if (kind === 'cycle') {
			this.vehicles.spawnCycle(sx, Math.max(0, sy), sz, yaw, color);
			soundEngine.playVehicleMount(true);
			this.emitVehicleHud(0, false, true);
			return { ok: true, label: 'Neon Motor', pos: { x: sx, y: Math.max(0, sy), z: sz, yaw } };
		}
		if (kind === 'copter') {
			this.vehicles.spawnCopter(sx, Math.max(0, sy), sz, yaw, color);
			soundEngine.playVehicleMount(true);
			this.emitVehicleHud(0, false, true);
			return { ok: true, label: 'NeoCopter', pos: { x: sx, y: Math.max(0, sy), z: sz, yaw } };
		}

		const spawned = this.spawner.spawn(kind as DynamicPropKind, sx, sy, sz, yaw, color);
		this.syncDynamicObstacles();
		soundEngine.playUiClick();
		return { ok: true, label: kind, pos: { x: spawned.x, y: spawned.y, z: spawned.z, yaw } };
	}

	clearSpawnedEntities(): number {
		const count = this.spawner.clearAll() + this.vehicles.clearAll();
		this.controls.setExternalDrive(false);
		this.syncDynamicObstacles();
		this.emitVehicleHud(0, false, true);
		return count;
	}

	toggleMountCycle(): boolean {
		if (this.vehicles.isMounted()) {
			const exit = this.vehicles.dismount();
			this.controls.setExternalDrive(false);
			if (exit) {
				this.controls.setPose(
					THREE.MathUtils.clamp(exit.x, -ARENA_HALF + 1, ARENA_HALF - 1),
					exit.y,
					THREE.MathUtils.clamp(exit.z, -ARENA_HALF + 1, ARENA_HALF - 1),
					exit.yaw,
					-0.02
				);
			}
			this.emitVehicleHud(0, false, true);
			return false;
		}
		const pos = this.getPlayerPosition();
		const mounted = this.vehicles.mountNearest(pos.x, pos.z);
		if (mounted) {
			this.controls.setExternalDrive(true);
			this.emitVehicleHud(0, false, true);
			return true;
		}
		return false;
	}

	dismountVehicle(): boolean {
		if (!this.vehicles.isMounted()) return false;
		this.toggleMountCycle();
		return true;
	}

	toggleVehicleCamera(): 'third' | 'first' {
		const mode = this.vehicles.toggleCameraMode();
		this.emitVehicleHud(appState.vehicleSpeedKmh, false, true);
		return mode;
	}

	getSceneCommands(): CommandDefinition[] {
		return [
			{
				name: 'arena-reset',
				usage: 'arena-reset',
				description: 'Reset scores, discs & spawned arena objects',
				minRole: 'admin',
				remoteAllowed: true,
				handler: () => {
					this.clearSpawnedEntities();
					this.restart();
					return { ok: true, output: '3D Disc Arena reset.' };
				}
			}
		];
	}

	getSceneSummary(): string {
		const p = this.getPlayerPosition();
		return `3D Disc Arena · pos=(${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}) · Score=${this.score}/${this.deaths} · Bots=${this.botManager.listBots().length} · Cycles=${this.vehicles.getCycleCount()} · Props=${this.spawner.getCount()}\n${formatWorldRules(this.rules)}`;
	}

	getRules(): WorldRuleConfig {
		return this.rules;
	}

	applyRules(patch: Partial<WorldRuleConfig>): WorldRuleConfig {
		this.rules = { ...this.rules, ...patch };
		if (this.scene.fog instanceof THREE.FogExp2) {
			this.scene.fog.density = this.rules.fog;
		}
		if (patch.gravity !== undefined) {
			appState.setGravity(this.rules.gravity);
			this.setGravityMode(this.rules.gravity);
		}
		if (patch.botDifficulty !== undefined) {
			this.options.difficulty = this.rules.botDifficulty;
		}
		if (!this.rules.vehicles && this.vehicles.isMounted()) {
			this.toggleMountCycle();
		}
		if (!this.rules.trails) this.trailSystem.clear();
		this.emitHud(true);
		return this.rules;
	}

	applyPreset(preset: WorldPresetId): WorldRuleConfig {
		this.rules = createWorldRules(preset);
		if (this.scene.fog instanceof THREE.FogExp2) {
			this.scene.fog.density = this.rules.fog;
		}
		appState.setGravity(this.rules.gravity);
		this.setGravityMode(this.rules.gravity);
		this.options.difficulty = this.rules.botDifficulty;
		if (!this.rules.vehicles && this.vehicles.isMounted()) {
			this.toggleMountCycle();
		}
		if (!this.rules.trails) this.trailSystem.clear();
		this.emitHud(true);
		return this.rules;
	}

	spawnBot(spec: BotSpawnSpec): BotAgent {
		const pos = this.getPlayerPosition();
		const yaw = pos.yaw;
		const bot = this.botManager.spawnBot({
			...spec,
			ownerId: spec.ownerId ?? networkManager.getLocalId(),
			ownerName: spec.ownerName ?? networkManager.getNickname(),
			x: THREE.MathUtils.clamp(spec.x ?? pos.x - Math.sin(yaw) * 6, -ARENA_HALF + 1.5, ARENA_HALF - 1.5),
			y: spec.y ?? 0,
			z: THREE.MathUtils.clamp(spec.z ?? pos.z - Math.cos(yaw) * 6, -ARENA_HALF + 1.5, ARENA_HALF - 1.5)
		});
		this.emitHud(true);
		return bot;
	}

	updateBot(nameOrId: string, patch: Partial<BotSpawnSpec>): BotAgent | null {
		const res = this.botManager.updateBot(nameOrId, patch);
		this.emitHud(true);
		return res;
	}

	removeBot(nameOrId: string): BotAgent | null {
		const res = this.botManager.removeBot(nameOrId);
		if (res) this.autoSoloBot = false;
		this.emitHud(true);
		return res;
	}

	clearBots(faction?: BotFaction): number {
		const count = this.botManager.clearBots(faction);
		if (!faction || faction === 'enemy') this.autoSoloBot = false;
		this.emitHud(true);
		return count;
	}

	listBots(): BotAgent[] {
		return this.botManager.listBots();
	}

	setPaused(paused: boolean) {
		this.externalPaused = paused;
		if (paused) {
			this.charging = false;
			this.previewLine.visible = false;
		}
	}

	setJoystick(x: number, y: number) {
		this.controls.setJoystickVector(x, y);
	}

	triggerJump() {
		this.controls.triggerJump();
	}

	setCrouch(active: boolean) {
		this.controls.setCrouchToggle(active);
	}

	setSprint(active: boolean) {
		this.controls.setSprintToggle(active);
	}

	setJumpHeld(held: boolean) {
		this.controls.setTouchJumpHeld(held);
	}

	setCrouchHeld(held: boolean) {
		this.controls.setTouchCrouchHeld(held);
	}

	getControls(): ControlsManager {
		return this.controls;
	}

	addLookDelta(dx: number, dy: number) {
		this.controls.addLookDelta(dx, dy);
	}

	requestPointerLock() {
		this.controls.requestPointerLock();
	}

	restart() {
		this.score = 0;
		this.deaths = 0;
		this.combo = 0;
		this.desyncTimer = 0;
		this.lastKiller = '';
		this.autoSoloBot = true;
		this.botManager.resetAll();
		if (networkManager.getPeersForScene('arcade').length === 0) {
			this.ensureSoloBot();
		}
		for (const d of this.discs.values()) {
			this.removeDiscVisual(d);
		}
		this.discs.clear();
		this.controls.setPose(0, 1.75, 11.2, 0, -0.02);
		this.emitHud(true);
	}

	// Mobile & Desktop Charge / Throw / Parry API
	startMobileCharge() {
		if (this.isFrozen() || this.desyncTimer > 0) return;
		this.startCharge();
	}

	updateMobileSwipe(dx: number, dy: number) {
		if (!this.charging) return;
		this.accumulateSwipe(dx, dy);
	}

	releaseMobileCharge() {
		if (this.charging) this.releaseCharge();
	}

	triggerParry(): boolean {
		if (this.isFrozen() || this.desyncTimer > 0) return false;
		if (this.parryCooldown > 0 || this.parryTimer > 0) return false;
		soundEngine.unlock();
		this.parryTimer = 0.36 * SKILL_KITS[appState.playerKit].parryRadiusMul;
		this.parryCooldown = 0.78;
		if (appState.playerKit === 'blade' && !this.vehicles.isMounted()) {
			this.controls.applyForwardDash(13.5);
			this.emitSparks(this.camera.position, '#ff9e00', 8);
		}
		networkManager.broadcastParry(this.camera.position.x, this.camera.position.y, this.camera.position.z);
		this.tryImmediateParryDeflect();
		this.emitHud(true);
		return true;
	}

	private startCharge() {
		if (!this.rules.discs || this.hasActiveOwnedDisc(networkManager.getLocalId()) || this.desyncTimer > 0) return;
		soundEngine.unlock();
		this.charging = true;
		this.chargeTime = 0;
		this.chargeStyle = 'straight';
		this.swipeAccumX = 0;
		this.swipeAccumY = 0;
		soundEngine.playDiscCharge();
	}

	private accumulateSwipe(dx: number, dy: number) {
		this.swipeAccumX = this.swipeAccumX * 0.72 + dx;
		this.swipeAccumY = this.swipeAccumY * 0.72 + dy;
		const mag = Math.hypot(this.swipeAccumX, this.swipeAccumY);
		if (mag < 11) return;

		if (Math.abs(this.swipeAccumX) >= Math.abs(this.swipeAccumY)) {
			this.chargeStyle = this.swipeAccumX > 0 ? 'forehand' : 'backhand';
		} else {
			this.chargeStyle = 'vertical';
		}
	}

	private releaseCharge() {
		if (!this.charging) return;
		this.charging = false;
		this.previewLine.visible = false;
		if (this.hasActiveOwnedDisc(networkManager.getLocalId()) || this.desyncTimer > 0) return;

		const kit = SKILL_KITS[appState.playerKit];
		const chargePct = Math.min(1, (this.chargeTime / 0.55) / kit.throwCooldownMul);
		this.camera.updateMatrixWorld();
		this.camera.getWorldDirection(this._fwd);
		this._right.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
		this._up.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();

		const { vel, spin } = computeLaunchVectors(this._fwd, this._right, this._up, this.chargeStyle, chargePct);
		vel.multiplyScalar(kit.launchSpeedMul);
		const spawnPos = this.camera.position.clone().addScaledVector(this._fwd, 0.95).addScaledVector(this._right, 0.2);

		this.discCounter += 1;
		const localId = networkManager.getLocalId();
		const color = networkManager.getColor() || this.options.themeHex;
		const ev: DiscThrowEvent = {
			discId: `${localId}-${this.discCounter}`,
			ownerId: localId,
			ownerColor: color,
			scene: 'arcade',
			px: spawnPos.x,
			py: spawnPos.y,
			pz: spawnPos.z,
			vx: vel.x,
			vy: vel.y,
			vz: vel.z,
			sx: spin.x,
			sy: spin.y,
			sz: spin.z,
			style: this.chargeStyle
		};

		this.spawnDiscFromEvent(ev);
		networkManager.broadcastThrow(ev);
		soundEngine.playDiscThrow(this.chargeStyle !== 'straight');
		this.emitHud(true);
	}

	private buildArenaGeometry(themeHex: string) {
		// 1-draw-call GLSL neon floor grid
		const floorGeo = new THREE.PlaneGeometry(ARENA_HALF * 2, ARENA_HALF * 2);
		const floorMat = new THREE.ShaderMaterial({
			uniforms: {
				uGridColor: { value: new THREE.Color(themeHex) },
				uBgColor: { value: new THREE.Color(0x02060c) }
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
					float edge = max(abs(vWorldPos.x), abs(vWorldPos.z));
					float rim = smoothstep(13.1, 14.0, edge);
					vec3 col = mix(uBgColor, uGridColor * 0.34, line);
					col += uGridColor * rim * 0.45;
					gl_FragColor = vec4(col, 1.0);
				}
			`
		});
		this.floorMat = floorMat;
		const floor = new THREE.Mesh(floorGeo, floorMat);
		floor.rotation.x = -Math.PI / 2;
		this.scene.add(floor);
		this.disposables.push(floorGeo, floorMat);

		// Outer arena wireframe cage & ceiling grid (clearly communicates ricochet boundaries)
		const cageGeo = new THREE.BoxGeometry(ARENA_HALF * 2, ARENA_HEIGHT, ARENA_HALF * 2);
		const cageEdges = new THREE.EdgesGeometry(cageGeo);
		const wallEdgeMat = new THREE.LineBasicMaterial({ color: themeHex, transparent: true, opacity: 0.72 });
		this.wallEdgeMat = wallEdgeMat;
		const cageLines = new THREE.LineSegments(cageEdges, wallEdgeMat);
		cageLines.position.y = ARENA_HEIGHT * 0.5;
		this.scene.add(cageLines);

		const ceilingGrid = new THREE.GridHelper(ARENA_HALF * 2, 14, themeHex, '#0a2233');
		ceilingGrid.position.y = ARENA_HEIGHT;
		this.scene.add(ceilingGrid);
		this.disposables.push(cageGeo, cageEdges, wallEdgeMat, ceilingGrid);

		// Symmetrical multi-level obstacles: 4 climbable cover pillars + raised central platform
		const specs: Array<{ x: number; z: number; w: number; h: number; d: number; color: string }> = [
			{ x: -6.4, z: -6.4, w: 2.2, h: 4.1, d: 2.2, color: '#00f0ff' },
			{ x: 6.4, z: -6.4, w: 2.2, h: 4.1, d: 2.2, color: '#ff9e00' },
			{ x: -6.4, z: 6.4, w: 2.2, h: 4.1, d: 2.2, color: '#ff9e00' },
			{ x: 6.4, z: 6.4, w: 2.2, h: 4.1, d: 2.2, color: '#00f0ff' },
			{ x: 0, z: 0, w: 4.8, h: 2.35, d: 4.8, color: '#b44cff' }
		];

		const darkBlockMat = new THREE.MeshBasicMaterial({ color: 0x050c14 });
		this.disposables.push(darkBlockMat);

		for (const s of specs) {
			const geo = new THREE.BoxGeometry(s.w, s.h, s.d);
			const mesh = new THREE.Mesh(geo, darkBlockMat);
			mesh.position.set(s.x, s.h * 0.5, s.z);
			this.scene.add(mesh);

			const edgeGeo = new THREE.EdgesGeometry(geo);
			const edgeMat = new THREE.LineBasicMaterial({ color: s.color });
			const edges = new THREE.LineSegments(edgeGeo, edgeMat);
			edges.position.copy(mesh.position);
			this.scene.add(edges);
			this.disposables.push(geo, edgeGeo, edgeMat);

			const hw = s.w * 0.5;
			const hd = s.d * 0.5;
			this.physicsBoxes.push({
				minX: s.x - hw,
				maxX: s.x + hw,
				minY: 0,
				maxY: s.h,
				minZ: s.z - hd,
				maxZ: s.z + hd
			});
			this.controlBoxes.push({
				minX: s.x - hw,
				maxX: s.x + hw,
				minZ: s.z - hd,
				maxZ: s.z + hd,
				topY: s.h
			});
		}

		this.basePhysicsBoxes = [...this.physicsBoxes];
		this.baseControlBoxes = [...this.controlBoxes];
		this.syncDynamicObstacles();
	}

	private syncDynamicObstacles() {
		this.physicsBoxes = [...this.basePhysicsBoxes, ...this.spawner.getArenaBoxes()];
		this.controlBoxes = [...this.baseControlBoxes, ...this.spawner.getBoxObstacles()];
		this.controls.setObstacles(this.controlBoxes, -ARENA_HALF + 0.75);
	}

	private isBotActive(humanPeerCount: number): boolean {
		return this.botManager.listBots().length > 0 || (this.autoSoloBot && humanPeerCount === 0);
	}

	private emitVehicleHud(speedKmh: number, boosting: boolean, force = false) {
		const now = performance.now();
		if (!force && now - this.lastVehicleHudAt < 80) return;
		this.lastVehicleHudAt = now;
		const active = this.vehicles.getActiveCycle();
		const mounted = Boolean(active);
		const pos = this.getPlayerPosition();
		const near = !mounted && Boolean(this.vehicles.findNearestCycle(pos.x, pos.z));
		this.options.onVehicleHud?.({
			mounted,
			vehicleKind: active ? active.kind : 'none',
			speedKmh,
			boosting,
			cameraMode: this.vehicles.getCameraMode(),
			nearVehicle: near
		});
	}

	private buildCvCrystals(items: CvItem[]) {
		const sample = items.slice(0, 4);
		const positions: Array<[number, number, number]> = [
			[-10.2, 2.3, -10.2],
			[10.2, 2.3, -10.2],
			[-10.2, 2.3, 10.2],
			[10.2, 2.3, 10.2]
		];
		const geo = new THREE.OctahedronGeometry(0.55, 0);
		this.disposables.push(geo);

		sample.forEach((item, idx) => {
			const [px, py, pz] = positions[idx % positions.length];
			const mat = new THREE.MeshBasicMaterial({
				color: item.accentColor || '#00ff9d',
				wireframe: true
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.position.set(px, py, pz);
			this.scene.add(mesh);
			this.disposables.push(mat);
			this.crystals.push({
				item,
				mesh,
				mat,
				pos: new THREE.Vector3(px, py, pz),
				unlocked: false
			});
		});
	}

	private buildSparkPool() {
		const geo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
		this.disposables.push(geo);
		for (let i = 0; i < 28; i++) {
			const mat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
			const mesh = new THREE.Mesh(geo, mat);
			mesh.visible = false;
			this.scene.add(mesh);
			this.disposables.push(mat);
			this.sparks.push({
				mesh,
				mat,
				vel: new THREE.Vector3(),
				life: 0,
				maxLife: 0.35
			});
		}
	}

	private emitSparks(point: THREE.Vector3, colorHex: string, count = 8) {
		for (let i = 0; i < count; i++) {
			const sp = this.sparks[this.nextSparkIdx];
			this.nextSparkIdx = (this.nextSparkIdx + 1) % this.sparks.length;
			sp.mesh.position.copy(point);
			sp.mat.color.set(colorHex);
			sp.vel.set(
				(Math.random() - 0.5) * 14,
				(Math.random() - 0.2) * 12,
				(Math.random() - 0.5) * 14
			);
			sp.life = 0.28 + Math.random() * 0.15;
			sp.maxLife = sp.life;
			sp.mesh.visible = true;
		}
	}

	private spawnDiscFromEvent(ev: DiscThrowEvent) {
		if (this.discs.has(ev.discId)) return;

		const group = new THREE.Group();
		group.position.set(ev.px, ev.py, ev.pz);

		const ringMat = new THREE.MeshBasicMaterial({ color: ev.ownerColor, wireframe: true });
		const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
		const ring = new THREE.Mesh(this.discGeo, ringMat);
		const core = new THREE.Mesh(this.discCoreGeo, coreMat);
		const blade1 = new THREE.Mesh(this.bladeGeo, coreMat);
		const blade2 = new THREE.Mesh(this.bladeGeo, coreMat);
		blade2.rotation.y = Math.PI / 2;
		group.add(ring, core, blade1, blade2);

		if (ev.style === 'vertical') {
			group.rotation.z = Math.PI / 2;
		} else if (ev.style === 'forehand') {
			group.rotation.z = -0.34;
		} else if (ev.style === 'backhand') {
			group.rotation.z = 0.34;
		}

		this.scene.add(group);

		// Dynamic neon ribbon trail (18-point ring buffer, zero per-frame allocations)
		const trailPositions = new Float32Array(TRAIL_POINTS * 3);
		for (let i = 0; i < TRAIL_POINTS; i++) {
			trailPositions[i * 3] = ev.px;
			trailPositions[i * 3 + 1] = ev.py;
			trailPositions[i * 3 + 2] = ev.pz;
		}
		const trailGeo = new THREE.BufferGeometry();
		trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
		const trailMat = new THREE.LineBasicMaterial({
			color: ev.ownerColor,
			transparent: true,
			opacity: 0.78
		});
		const trailLine = new THREE.Line(trailGeo, trailMat);
		trailLine.frustumCulled = false;
		this.scene.add(trailLine);

		const peer = networkManager.getPeersForScene('arcade').find((p) => p.id === ev.ownerId);
		const botOwner = this.botManager.findBot(ev.ownerId);
		const ownerName =
			ev.ownerId === networkManager.getLocalId()
				? networkManager.getNickname()
				: botOwner
					? botOwner.name
					: peer?.name || 'Node';

		this.discs.set(ev.discId, {
			state: {
				id: ev.discId,
				ownerId: ev.ownerId,
				ownerName,
				color: ev.ownerColor,
				pos: new THREE.Vector3(ev.px, ev.py, ev.pz),
				vel: new THREE.Vector3(ev.vx, ev.vy, ev.vz),
				spin: new THREE.Vector3(ev.sx, ev.sy, ev.sz),
				style: ev.style,
				bouncesLeft: 4,
				maxBounces: 4,
				age: 0,
				maxAge: 2.3,
				returning: false,
				active: true,
				radius: 0.38
			},
			group,
			ringMat,
			coreMat,
			trailLine,
			trailGeo,
			trailMat,
			trailPositions
		});
	}

	private removeDiscVisual(d: DiscVisual) {
		this.scene.remove(d.group);
		this.scene.remove(d.trailLine);
		d.ringMat.dispose();
		d.coreMat.dispose();
		d.trailGeo.dispose();
		d.trailMat.dispose();
	}

	private hasActiveOwnedDisc(ownerId: string): boolean {
		for (const d of this.discs.values()) {
			if (d.state.ownerId === ownerId && d.state.active) return true;
		}
		return false;
	}

	private tryImmediateParryDeflect() {
		const localId = networkManager.getLocalId();
		const playerPos = this.camera.position;
		this.camera.getWorldDirection(this._fwd);

		const parryRadius = 2.95 * SKILL_KITS[appState.playerKit].parryRadiusMul;
		for (const d of this.discs.values()) {
			const s = d.state;
			if (!s.active || s.ownerId === localId || s.returning) continue;
			const dist = s.pos.distanceTo(playerPos);
			if (dist <= parryRadius) {
				// Deflect directly back along player crosshair at 1.25x speed!
				const speed = Math.min(44, Math.max(30, s.vel.length() * 1.25));
				s.vel.copy(this._fwd).multiplyScalar(speed);
				s.spin.set(0, 0, 0);
				s.ownerId = localId;
				s.ownerName = networkManager.getNickname();
				s.color = networkManager.getColor() || this.options.themeHex;
				s.bouncesLeft = 4;
				s.age = 0;
				d.ringMat.color.set(s.color);
				soundEngine.playParryDeflect();
				this.emitSparks(s.pos, s.color, 12);
				networkManager.broadcastParry(s.pos.x, s.pos.y, s.pos.z);
				networkManager.broadcastThrow({
					discId: `${s.id}-p`,
					px: s.pos.x,
					py: s.pos.y,
					pz: s.pos.z,
					vx: s.vel.x,
					vy: s.vel.y,
					vz: s.vel.z,
					sx: 0,
					sy: 0,
					sz: 0,
					style: 'straight'
				});
			}
		}
	}

	private findOwnerPosition(ownerId: string): THREE.Vector3 {
		if (ownerId === networkManager.getLocalId()) {
			return this.camera.position;
		}
		const botOwner = this.botManager.findBot(ownerId);
		if (botOwner) {
			return new THREE.Vector3(botOwner.x, botOwner.y + 1.35, botOwner.z);
		}
		const p = networkManager.getPeersForScene('arcade').find((x) => x.id === ownerId);
		if (p) return new THREE.Vector3(p.x, p.y + 1.35, p.z);
		return new THREE.Vector3(0, 1.5, 0);
	}

	private pickFarthestSpawn(): [number, number, number, number] {
		const threats = networkManager.getPeersForScene('arcade');
		const bots = this.botManager.listBots();
		let best = SPAWN_POINTS[0];
		let bestMinDist = -1;
		for (const sp of SPAWN_POINTS) {
			let minDist = Infinity;
			for (const t of threats) {
				minDist = Math.min(minDist, Math.hypot(sp[0] - t.x, sp[2] - t.z));
			}
			for (const b of bots) {
				if (b.faction === 'enemy') {
					minDist = Math.min(minDist, Math.hypot(sp[0] - b.x, sp[2] - b.z));
				}
			}
			if (minDist > bestMinDist) {
				bestMinDist = minDist;
				best = sp;
			}
		}
		return best;
	}

	private throwArenaBotDisc(
		bot: BotAgent,
		tx: number,
		ty: number,
		tz: number,
		style: SwingStyle,
		speedMul: number
	) {
		this._botOrigin.set(bot.x, bot.y + 1.45, bot.z);
		this._botFwd.set(tx - this._botOrigin.x, ty - this._botOrigin.y, tz - this._botOrigin.z).normalize();
		this._botUp.set(0, 1, 0);
		this._botRight.crossVectors(this._botFwd, this._botUp).normalize();
		const { vel, spin } = computeLaunchVectors(this._botFwd, this._botRight, this._botUp, style, 0.55);
		vel.multiplyScalar(speedMul);

		this.discCounter += 1;
		this.spawnDiscFromEvent({
			discId: `bot-${bot.id}-${this.discCounter}`,
			ownerId: bot.id,
			ownerColor: bot.color,
			px: this._botOrigin.x + this._botFwd.x * 0.9,
			py: this._botOrigin.y,
			pz: this._botOrigin.z + this._botFwd.z * 0.9,
			vx: vel.x,
			vy: vel.y,
			vz: vel.z,
			sx: spin.x,
			sy: spin.y,
			sz: spin.z,
			style
		});
		soundEngine.playDiscThrow(style !== 'straight');
	}

	private updateDiscsAndCollisions(dt: number, humanPeers: RemotePeerState[]) {
		const localId = networkManager.getLocalId();
		const activeList: DiscState[] = [];

		for (const [id, vis] of this.discs.entries()) {
			const ownerPos = this.findOwnerPosition(vis.state.ownerId);
			const res = stepDiscPhysics(vis.state, dt, this.physicsBoxes, ARENA_BOUNDS, ownerPos);

			for (const b of res.bounces) {
				this.emitSparks(b.point, vis.state.color, 6);
				soundEngine.playRicochet(1.1);
			}

			if (!vis.state.active) {
				this.removeDiscVisual(vis);
				this.discs.delete(id);
				continue;
			}

			vis.group.position.copy(vis.state.pos);
			const spinSign = vis.state.style === 'backhand' ? -1 : 1;
			vis.group.rotation.y += dt * 24 * spinSign;

			// Shift neon ribbon trail buffer
			for (let k = TRAIL_POINTS - 1; k > 0; k--) {
				vis.trailPositions[k * 3] = vis.trailPositions[(k - 1) * 3];
				vis.trailPositions[k * 3 + 1] = vis.trailPositions[(k - 1) * 3 + 1];
				vis.trailPositions[k * 3 + 2] = vis.trailPositions[(k - 1) * 3 + 2];
			}
			vis.trailPositions[0] = vis.state.pos.x;
			vis.trailPositions[1] = vis.state.pos.y;
			vis.trailPositions[2] = vis.state.pos.z;
			(vis.trailGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

			activeList.push(vis.state);
		}

		// Mid-air Disc-to-Disc Neon Clashes
		const clashes = resolveDiscClashes(activeList);
		for (const pt of clashes) {
			soundEngine.playDiscClash();
			this.emitSparks(pt, '#ffffff', 12);
			networkManager.broadcastClash(pt.x, pt.y, pt.z);
		}

		// Check CV crystal targets (owned by local player)
		for (const c of this.crystals) {
			c.mesh.rotation.y += dt * 1.4;
			c.mesh.rotation.x += dt * 0.7;
			if (c.unlocked) continue;
			for (const d of activeList) {
				if (d.ownerId === localId && d.pos.distanceTo(c.pos) < 0.98) {
					c.unlocked = true;
					c.mat.color.set('#ffffff');
					c.mesh.scale.setScalar(0.5);
					if (!this.unlockedIds.includes(c.item.id)) {
						this.unlockedIds = [...this.unlockedIds, c.item.id];
					}
					soundEngine.playTargetUnlock();
					this.emitSparks(c.pos, c.item.accentColor || '#00ff9d', 12);
					this.options.onUnlockItem(c.item);
					break;
				}
			}
		}

		// Shared Multi-Faction AI Bot hit / parry checks governed by WorldRuleConfig
		const bots = this.botManager.listBots();
		for (let bIdx = 0; bIdx < bots.length; bIdx++) {
			const bot = bots[bIdx];
			if (bot.desyncTimer > 0) continue;
			const botCenterY = bot.y + 1.0;
			for (const d of activeList) {
				if (d.ownerId === bot.id || d.returning) continue;
				const horiz = Math.hypot(d.pos.x - bot.x, d.pos.z - bot.z);
				if (horiz < 0.85 && Math.abs(d.pos.y - botCenterY) < 1.1) {
					const hitRes = this.botManager.handleDiscHit(bot, d.ownerId, d.ownerName, this.rules);
					if (hitRes === 'parried') {
						const back = this.findOwnerPosition(d.ownerId).sub(d.pos).normalize();
						d.vel.copy(back).multiplyScalar(33);
						d.spin.set(0, 0, 0);
						d.ownerId = bot.id;
						d.ownerName = bot.name;
						d.color = bot.color;
						const vis = this.discs.get(d.id);
						if (vis) vis.ringMat.color.set(bot.color);
						soundEngine.playParryDeflect();
						this.emitSparks(d.pos, bot.color, 10);
					} else if (hitRes === 'immortal') {
						d.returning = true;
						soundEngine.playParryDeflect();
						this.emitSparks(d.pos, '#00f0ff', 12);
						appState.showToast(`[IMMORTAL] ${bot.name} blocked hit!`, 1600);
					} else if (hitRes === 'desynced') {
						if (d.ownerId === localId) {
							this.score += 1;
							this.combo += 1;
							appState.recordElimination();
						} else {
							const atkBot = this.botManager.findBot(d.ownerId);
							if (atkBot) atkBot.score += 1;
						}
						d.returning = true;
						soundEngine.playGoal(true);
						this._sparkVec.set(bot.x, botCenterY, bot.z);
						this.emitSparks(this._sparkVec, bot.color, 16);
						appState.showToast(`${bot.name} [${bot.faction.toUpperCase()}] DE-SYNCED — ${d.ownerName}`, 2400);
					} else {
						// combat: false -> peaceful friendly boomerang bounce
						d.returning = true;
						soundEngine.playParryDeflect();
						this.emitSparks(d.pos, d.color, 10);
					}
					break;
				}
			}
		}

		// Local defender-fair hit check + Parry + WorldRuleConfig combat/pvp symmetry
		const pose = this.controls.getPoseSnapshot();
		const playerFootY = pose.feetY;
		const playerHeadY = this.camera.position.y + 0.18;

		if (this.parryTimer > 0) {
			this.tryImmediateParryDeflect();
		} else if (this.desyncTimer <= 0 && this.hurtCooldown <= 0) {
			for (const d of activeList) {
				if (d.ownerId === localId || d.returning) continue;
				const horiz = Math.hypot(d.pos.x - this.camera.position.x, d.pos.z - this.camera.position.z);
				if (horiz < 0.72 && d.pos.y >= playerFootY - 0.1 && d.pos.y <= playerHeadY) {
					const botOwner = this.botManager.findBot(d.ownerId);
					const isFriendlyBot = botOwner && (botOwner.faction === 'friendly' || botOwner.faction === 'companion');
					const isHostile =
						this.rules.combat &&
						!appState.godMode &&
						!isFriendlyBot &&
						(Boolean(botOwner) || this.rules.pvp);

					if (!isHostile) {
						d.returning = true;
						this.emitSparks(d.pos, d.color, 10);
						soundEngine.playParryDeflect();
						break;
					}

					// Hit confirmed on defender's own client!
					this.deaths += 1;
					this.combo = 0;
					this.desyncTimer = this.rules.desyncRespawnSec;
					this.hurtCooldown = this.rules.desyncRespawnSec + 0.4;
					this.lastKiller = d.ownerName;
					appState.recordDesync();
					this.charging = false;
					this.previewLine.visible = false;
					if (botOwner) {
						botOwner.score += 1;
					}
					d.returning = true;
					soundEngine.playDesyncShatter();
					networkManager.broadcastHit(d.ownerId, d.ownerName);
					this.emitHud(true);
					break;
				}
			}
		}
	}

	private computeIncomingParryPrompt(): Arena3DHudState['incomingParryPrompt'] {
		if (this.desyncTimer > 0) return null;
		const localId = networkManager.getLocalId();
		let closestDist = 11.5;
		let targetPos: THREE.Vector3 | null = null;

		for (const d of this.discs.values()) {
			const s = d.state;
			if (!s.active || s.ownerId === localId || s.returning) continue;
			const toPlayer = this.camera.position.clone().sub(s.pos);
			const dist = toPlayer.length();
			if (dist > closestDist || dist < 0.8) continue;
			toPlayer.normalize();
			if (s.vel.dot(toPlayer) > 2.5) {
				closestDist = dist;
				targetPos = s.pos;
			}
		}

		if (!targetPos) return null;
		this._proj.copy(targetPos).project(this.camera);
		if (this._proj.z >= 1) return null;
		const sx = (this._proj.x * 0.5 + 0.5) * 100;
		const sy = (-this._proj.y * 0.5 + 0.5) * 100;
		if (sx < 5 || sx > 95 || sy < 5 || sy > 95) return null;

		return {
			active: true,
			screenX: Math.round(sx * 10) / 10,
			screenY: Math.round(sy * 10) / 10,
			dist: Number(closestDist.toFixed(1))
		};
	}

	private updateViewModelAndPreview(dt: number) {
		const localId = networkManager.getLocalId();
		const hasReady = !this.hasActiveOwnedDisc(localId) && this.desyncTimer <= 0 && !this.vehicles.isMounted();
		this.handDiscGroup.visible = hasReady;

		if (hasReady) {
			this.handDiscGroup.children[0].rotation.y += dt * (this.charging ? 14 : 3.5);
			let targetRotZ = 0.08;
			let targetX = 0.42;
			if (this.charging) {
				if (this.chargeStyle === 'forehand') {
					targetRotZ = -0.38;
					targetX = 0.54;
				} else if (this.chargeStyle === 'backhand') {
					targetRotZ = 0.42;
					targetX = 0.24;
				} else if (this.chargeStyle === 'vertical') {
					targetRotZ = Math.PI * 0.48;
					targetX = 0.36;
				}
			}
			this.handDiscGroup.rotation.z += (targetRotZ - this.handDiscGroup.rotation.z) * Math.min(1, dt * 16);
			this.handDiscGroup.position.x += (targetX - this.handDiscGroup.position.x) * Math.min(1, dt * 16);
		}

		if (this.charging && hasReady) {
			const chargePct = Math.min(1, this.chargeTime / 0.55);
			this.camera.updateMatrixWorld();
			this.camera.getWorldDirection(this._fwd);
			this._right.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
			this._up.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();
			const startPos = this.camera.position
				.clone()
				.addScaledVector(this._fwd, 0.95)
				.addScaledVector(this._right, 0.2);

			const pts = predictDiscPath(
				startPos,
				this._fwd,
				this._right,
				this._up,
				this.chargeStyle,
				chargePct,
				this.physicsBoxes,
				ARENA_BOUNDS
			);

			const count = Math.min(26, pts.length);
			for (let i = 0; i < count; i++) {
				this.previewPositions[i * 3] = pts[i].x;
				this.previewPositions[i * 3 + 1] = pts[i].y;
				this.previewPositions[i * 3 + 2] = pts[i].z;
			}
			this.previewGeo.setDrawRange(0, count);
			(this.previewGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
			this.previewLine.visible = true;
		} else {
			this.previewLine.visible = false;
		}
	}

	private updateSparks(dt: number) {
		for (let i = 0; i < this.sparks.length; i++) {
			const sp = this.sparks[i];
			if (sp.life <= 0) continue;
			sp.life -= dt;
			if (sp.life <= 0) {
				sp.mesh.visible = false;
				continue;
			}
			sp.vel.y -= 14 * dt;
			sp.mesh.position.addScaledVector(sp.vel, dt);
			const s = Math.max(0.15, sp.life / sp.maxLife);
			sp.mesh.scale.setScalar(s);
		}
	}

	private onMouseDown = (e: MouseEvent) => {
		if (this.isFrozen() || this.options.isTouch) return;
		if (!this.controls.isPointerLocked()) {
			const el = e.target as HTMLElement | null;
			if (el?.closest('button, a, input, nav, aside, .modal-backdrop')) return;
			this.controls.requestPointerLock();
		}
		soundEngine.unlock();

		if (e.button === 0) {
			this.startCharge();
		} else if (e.button === 2) {
			e.preventDefault();
			this.triggerParry();
		}
	};

	private onMouseUp = (e: MouseEvent) => {
		if (e.button === 0 && this.charging) {
			this.releaseCharge();
		}
	};

	private onContextMenu = (e: MouseEvent) => {
		e.preventDefault();
	};

	private onKeyDown = (e: KeyboardEvent) => {
		if (this.isInputFrozen()) return;
		const activeTag = document.activeElement?.tagName;
		if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
		if (controlBindings.matchesAction('parry', e)) {
			e.preventDefault();
			this.triggerParry();
		} else if (controlBindings.matchesAction('camera', e) && this.vehicles.isMounted()) {
			e.preventDefault();
			this.toggleVehicleCamera();
		}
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
		this.container.addEventListener('mousedown', this.onMouseDown);
		this.container.addEventListener('contextmenu', this.onContextMenu);
		window.addEventListener('mouseup', this.onMouseUp);
		window.addEventListener('keydown', this.onKeyDown);
		document.addEventListener('visibilitychange', this.onVisibilityChange);
	}

	private handleResize() {
		const w = this.container.clientWidth || window.innerWidth;
		const h = this.container.clientHeight || window.innerHeight;
		if (w <= 0 || h <= 0) return;
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		this.renderer.setSize(w, h);
	}

	private emitHud(force = false) {
		const now = performance.now();
		if (!force && now - this.lastHudEmit < 65) return;
		this.lastHudEmit = now;

		const peers = networkManager.getPeersForScene('arcade');
		const bots = this.botManager.listBots();
		const botActive = this.isBotActive(peers.length);
		const peerScores = [
			{
				id: networkManager.getLocalId(),
				name: networkManager.getNickname(),
				color: networkManager.getColor(),
				score: this.score,
				isSelf: true
			},
			...peers.map((p) => ({
				id: p.id,
				name: p.name,
				color: p.color,
				score: p.score
			})),
			...bots.map((b) => ({
				id: b.id,
				name: `${b.name}`,
				color: b.color,
				score: b.score
			}))
		];

		const localId = networkManager.getLocalId();
		let discReady = true;
		let discReturning = false;
		for (const d of this.discs.values()) {
			if (d.state.ownerId === localId && d.state.active) {
				discReady = false;
				discReturning = d.state.returning;
				break;
			}
		}

		const desynced = this.desyncTimer > 0;
		const desyncSec = Number(Math.max(0, this.desyncTimer).toFixed(1));
		const parryCooldownPct = Math.min(1, Math.max(0, 1 - this.parryCooldown / 0.78));
		const parryActive = this.parryTimer > 0;

		this.options.onHudUpdate({
			score: this.score,
			deaths: this.deaths,
			combo: this.combo,
			discReady,
			discReturning,
			parryCooldownPct,
			parryActive,
			charging: this.charging,
			chargeStyle: this.chargeStyle,
			chargePct: Math.min(1, this.chargeTime / 0.55),
			desynced,
			desyncTimer: desyncSec,
			lastKiller: this.lastKiller,
			botActive,
			peerScores,
			incomingParryPrompt: this.computeIncomingParryPrompt(),
			unlockedIds: this.unlockedIds
		});

		appState.updateCombatHud({
			sceneId: this.sceneId,
			combatActive: this.rules.combat,
			desynced,
			desyncTimer: desyncSec,
			lastKiller: this.lastKiller,
			parryActive,
			parryCooldownPct,
			score: this.score,
			deaths: this.deaths,
			combo: this.combo,
			ruleTags: getRuleTags(this.rules),
			botCount: bots.length,
			trailsActive: this.rules.trails,
			trailLifeSec: this.rules.trailLifeSec,
			trailRemainingSec: this.rules.trails ? this.trailSystem.getLatestRemainingSec() : null
		});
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

	private startLoop() {
		const tick = () => {
			this.rafId = requestAnimationFrame(tick);
			if (this.pausedHidden || this.contextLost) return;

			const dt = Math.min(this.clock.getDelta(), 0.05);

			if (!this.isFrozen()) {
				if (this.parryTimer > 0) this.parryTimer = Math.max(0, this.parryTimer - dt);
				if (this.parryCooldown > 0) this.parryCooldown = Math.max(0, this.parryCooldown - dt);
				if (this.hurtCooldown > 0) this.hurtCooldown = Math.max(0, this.hurtCooldown - dt);

				let ridingBoosting = false;
				let ridingSpeedKmh = 0;

				if (this.desyncTimer > 0) {
					this.desyncTimer = Math.max(0, this.desyncTimer - dt);
					if (this.desyncTimer <= 0) {
						if (this.vehicles.isMounted()) {
							this.vehicles.dismount();
							this.controls.setExternalDrive(false);
						}
						const [sx, sy, sz, yaw] = this.pickFarthestSpawn();
						this.controls.setPose(sx, sy, sz, yaw, -0.02);
						soundEngine.playRespawn();
					}
				} else if (this.vehicles.isMounted()) {
					const mountedEntity = this.vehicles.getActiveCycle();
					const localId = networkManager.getLocalId();
					this.controls.setExternalFloorY(0);
					const preInter =
						mountedEntity && mountedEntity.kind === 'cycle'
							? this.trailSystem.evaluateActor({
									id: localId,
									x: mountedEntity.pos.x,
									y: mountedEntity.pos.y,
									z: mountedEntity.pos.z,
									speed: Math.abs(mountedEntity.speed),
									radius: 0.72,
									dirX: -Math.sin(mountedEntity.yaw),
									dirZ: -Math.cos(mountedEntity.yaw)
								})
							: { kind: 'none' as const };
					const moveIn = this.controls.getMoveInput();
					const jumpPressed = this.controls.consumeJumpPress();
					const stepRes = this.vehicles.update(
						dt,
						{
							forward: moveIn.forward,
							turn: moveIn.turn,
							boost: moveIn.boost,
							jumpPressed,
							climb: this.controls.getFlyVerticalInput(),
							trailSurface:
								preInter.kind === 'ride'
									? { surfaceY: preInter.surfaceY, slopeTilt: preInter.slopeTilt }
									: undefined
						},
						this.camera,
						this.controlBoxes,
						{
							minX: -ARENA_HALF + 1.0,
							maxX: ARENA_HALF - 1.0,
							minZ: -ARENA_HALF + 1.0,
							maxZ: ARENA_HALF - 1.0
						},
						this.gravityMode,
						{
							hasInfiniteEnergy: appState.hasInfiniteEnergy(),
							consumeEnergy: (amt) => appState.consumeEnergy(amt),
							speedMul: this.arenaSpeedMul,
							jumpMul: this.arenaJumpMul
						}
					);
					ridingBoosting = stepRes.boosting;
					ridingSpeedKmh = stepRes.speedKmh;
					if (this.charging) this.chargeTime += dt;

					if (preInter.kind === 'crash' && this.rules.combat && this.hurtCooldown <= 0) {
						if (preInter.killerId && preInter.killerId !== localId) {
							networkManager.broadcastHit(preInter.killerId, preInter.killerName);
						}
						this.vehicles.dismount();
						this.controls.setExternalDrive(false);
						this.trailSystem.resetRiderAnchor(localId);
						this.deaths += 1;
						this.combo = 0;
						this.lastKiller = preInter.killerName;
						this.desyncTimer = this.rules.desyncRespawnSec;
						this.hurtCooldown = this.rules.desyncRespawnSec + 0.4;
						appState.recordDesync();
						soundEngine.playDesyncShatter();
						this.emitHud(true);
					} else if (
						mountedEntity &&
						mountedEntity.kind === 'cycle' &&
						this.rules.trails &&
						this.desyncTimer <= 0 &&
						stepRes.speedMs >= 4.0
					) {
						const hasJuice =
							appState.hasInfiniteEnergy() ||
							this.rules.energyDrain <= 0 ||
							appState.consumeEnergy(dt * 6 * this.rules.energyDrain);
						if (hasJuice) {
							const seg = this.trailSystem.recordRiderPoint({
								ownerId: localId,
								ownerName: networkManager.getNickname(),
								color: appState.netColor || '#00f0ff',
								x: mountedEntity.pos.x,
								y: mountedEntity.pos.y,
								z: mountedEntity.pos.z,
								roll: stepRes.roll,
								maxAge: this.rules.trailLifeSec,
								yaw: mountedEntity.yaw,
								rearOffset: 2.35
							});
							if (seg) {
								networkManager.broadcastTrailSegment({ ...seg, scene: 'arcade' });
							}
						}
					} else {
						this.trailSystem.resetRiderAnchor(localId);
					}
				} else {
					const localId = networkManager.getLocalId();
					this.trailSystem.resetRiderAnchor(localId);
					const footInter = this.trailSystem.evaluateActor({
						id: localId,
						x: this.camera.position.x,
						y: this.camera.position.y - 1.75,
						z: this.camera.position.z,
						speed: 0,
						radius: 0.42,
						isOnFoot: true
					});
					this.controls.setExternalFloorY(footInter.kind === 'ride' ? footInter.surfaceY : 0);
					this.controls.update(dt);
					appState.addEnergy(dt * 8);
					if (this.charging) {
						this.chargeTime += dt;
					}
				}
				this.trailSystem.update(dt);
				this.gliderRig.update(dt, this.controls.isGliding(), 0);

				if (!ridingBoosting && this.vehicles.isMounted()) {
					appState.addEnergy(dt * 6);
				}

				this.spawner.update(dt, this.getPlayerPosition(), {
					onJumpPad: (vy) => {
						if (this.vehicles.isMounted()) {
							this.vehicles.applyVerticalImpulse(vy);
						} else {
							this.controls.applyVerticalImpulse(vy);
						}
					},
					onEnergyPickup: (x, y, z) => {
						appState.addEnergy(35);
						appState.addCredits(15);
						appState.recordNodeCollected();
						soundEngine.playEnergyPickup();
						this._sparkVec.set(x, y, z);
						this.emitSparks(this._sparkVec, '#00ff9d', 10);
					}
				});

				const humanPeers = networkManager.getPeersForScene('arcade');
				if (this.autoSoloBot && humanPeers.length === 0 && this.botManager.listBots().length === 0) {
					this.ensureSoloBot();
				}
				const activeCycle = this.vehicles.getActiveCycle();
				const pose = activeCycle
					? {
							x: activeCycle.pos.x,
							y: activeCycle.pos.y,
							z: activeCycle.pos.z,
							yaw: activeCycle.yaw,
							pitch: 0,
							crouching: false,
							sprinting: ridingBoosting
						}
					: this.controls.getPoseSnapshot();

				this.botManager.update(dt, {
					scene: 'arcade',
					rules: this.rules,
					bounds: {
						minX: -ARENA_HALF + 0.8,
						maxX: ARENA_HALF - 0.8,
						minZ: -ARENA_HALF + 0.8,
						maxZ: ARENA_HALF - 0.8
					},
					localPlayer: {
						id: networkManager.getLocalId(),
						name: networkManager.getNickname(),
						x: pose.x,
						y: this.camera.position.y,
						z: pose.z,
						desynced: this.desyncTimer > 0
					},
					humanPeers: humanPeers.map((p) => ({
						id: p.id,
						name: p.name,
						x: p.x,
						y: p.y + 1.35,
						z: p.z,
						desynced: p.desynced
					})),
					obstacles: this.controlBoxes,
					trailSegments: this.trailSystem.getSegments(),
					onEmitTrailSegment: (seg) => {
						const added = this.trailSystem.recordRiderPoint({
							ownerId: seg.ownerId,
							ownerName: seg.ownerName,
							color: seg.color,
							x: seg.bx,
							y: seg.by,
							z: seg.bz,
							roll: seg.roll,
							maxAge: seg.maxAge,
							minStep: 1.35
						});
						if (added) {
							networkManager.broadcastTrailSegment({ ...added, scene: 'arcade' });
						}
					},
					onThrowDisc: (bot, tx, ty, tz, style, speedMul) => this.throwArenaBotDisc(bot, tx, ty, tz, style, speedMul)
				});

				const botPeers = this.botManager.getRemotePeerStates('arcade');
				this.remoteAvatars.update(dt, botPeers.length > 0 ? [...humanPeers, ...botPeers] : humanPeers);

				networkManager.publishPose('arcade', {
					...pose,
					vehicle: activeCycle ? activeCycle.kind : 'none',
					gliding: this.controls.isGliding(),
					hasDisc: !this.hasActiveOwnedDisc(networkManager.getLocalId()),
					parryActive: this.parryTimer > 0,
					desynced: this.desyncTimer > 0,
					score: this.score
				});
				this.emitVehicleHud(ridingSpeedKmh, ridingBoosting);

				this.updateDiscsAndCollisions(dt, humanPeers);
				this.updateViewModelAndPreview(dt);
				this.updateSparks(dt);
				this.emitHud();
			}

			this.renderer.render(this.scene, this.camera);
			this.updateTelemetryAndDrs(dt);
		};
		tick();
	}

	dispose() {
		commandBus.unregisterActiveScene(this.sceneId);
		appState.registerSceneRuleHandler(null);
		appState.resetCombatHud();
		appState.mountedVehicle = 'none';
		appState.gliding = false;
		cancelAnimationFrame(this.rafId);
		this.gliderRig.dispose();
		this.trailSystem.dispose();
		this.unsubThrow();
		this.unsubParry();
		this.unsubHit();
		this.unsubClash();
		this.unsubTrail();

		this.container.removeEventListener('mousedown', this.onMouseDown);
		this.container.removeEventListener('contextmenu', this.onContextMenu);
		window.removeEventListener('mouseup', this.onMouseUp);
		window.removeEventListener('keydown', this.onKeyDown);
		document.removeEventListener('visibilitychange', this.onVisibilityChange);

		this.resizeObserver.disconnect();
		this.controls.dispose();
		this.vehicles.dispose();
		this.spawner.dispose();
		this.remoteAvatars.dispose();

		for (const d of this.discs.values()) {
			this.removeDiscVisual(d);
		}
		this.discs.clear();
		this.discGeo.dispose();
		this.discCoreGeo.dispose();
		this.bladeGeo.dispose();
		for (const d of this.disposables) d.dispose();

		this.disposeContextListeners?.();
		disposeWebGLRenderer(this.renderer);
		this.renderer.domElement.remove();
	}
}
