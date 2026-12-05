import * as THREE from 'three';
import { soundEngine } from '$lib/audio/SoundEngine';
import {
	computeLaunchVectors,
	predictDiscPath,
	stepDiscPhysics,
	type ArenaBounds,
	type ArenaBox,
	type DiscState
} from '$lib/arcade/DiscPhysics';
import { SKILL_KITS, type BotSpawnSpec } from '$lib/engine/ActorSkillKit';
import { AiBotManager, type BotAgent, type BotInteractableNode } from '$lib/engine/AiBotManager';
import { ChunkedMapRenderer } from '$lib/engine/ChunkedMapRenderer';
import { controlBindings } from '$lib/engine/ControlBindings';
import { DynamicSpawner, type DynamicPropKind } from '$lib/engine/DynamicSpawner';
import type { CommandDefinition } from '$lib/engine/CommandBus';
import { commandBus } from '$lib/engine/commandRegistry';
import type { SceneRuntime, SpawnEntityOptions, SpawnEntityResult } from '$lib/engine/SceneRuntime';
import { PulseCycleManager, type VehicleHudState } from '$lib/engine/VehicleSystem';
import {
	MAX_MAP_BOTS,
	MAX_MAP_OBJECTS,
	type MapEnergyNodeDef,
	type MapObjectDef,
	type MapObjectKind,
	type MapVehicleDef,
	type WorldMapSchema
} from '$lib/engine/WorldMapSchema';
import { createWorldRules, formatWorldRules, getRuleTags, type WorldRuleConfig } from '$lib/engine/WorldRules';
import { networkManager } from '$lib/net/NetworkManager';
import { appState } from '$lib/stores/appState.svelte';
import { ControlsManager, type BoxObstacle } from '$lib/three/ControlsManager';
import { RemoteAvatarManager } from '$lib/three/RemoteAvatarManager';
import { createSafeWebGLRenderer, disposeWebGLRenderer } from '$lib/three/webgl';
import type {
	BotFaction,
	DiscThrowEvent,
	GravityMode,
	PerfTelemetry,
	QualityLevel,
	SpawnableEntityKind,
	SwingStyle,
	WorldPresetId
} from '$lib/types';

export type BuilderToolKind = MapObjectKind | 'cycle' | 'energy-node' | 'bot';

export const BUILDER_TOOL_ORDER: BuilderToolKind[] = [
	'cube',
	'pillar',
	'wall',
	'platform',
	'ramp',
	'slope',
	'jump-pad',
	'cycle',
	'energy-node',
	'bot'
];

export interface BuilderHudState {
	buildMode: boolean;
	skyCamera: boolean;
	skyHeight: number;
	tool: BuilderToolKind;
	rotationDeg: number;
	objectCount: number;
	maxObjects: number;
	canUndo: boolean;
	ghostPos: { x: number; y: number; z: number };
	mapName: string;
	mapMode: WorldMapSchema['mode'];
	themeColor: string;
	charging: boolean;
	chargeStyle: SwingStyle;
	chargePct: number;
	discReady: boolean;
}

export interface CustomWorldCallbacks {
	onToggleTerminal: () => void;
	onBuilderHud?: (hud: BuilderHudState) => void;
	onVehicleHud?: (hud: VehicleHudState) => void;
	onTelemetry?: (stats: PerfTelemetry) => void;
	onFpsChange?: (locked: boolean) => void;
	onWebGLError?: (err: unknown) => void;
	isModalOpen: () => boolean;
}

interface CustomDiscVisual {
	state: DiscState;
	group: THREE.Group;
	ringMat: THREE.MeshBasicMaterial;
	coreMat: THREE.MeshBasicMaterial;
	trailLine: THREE.Line;
	trailGeo: THREE.BufferGeometry;
	trailMat: THREE.LineBasicMaterial;
	trailPositions: Float32Array;
}

interface UndoEntry {
	category: 'object' | 'vehicle' | 'energy' | 'bot';
	index: number;
}

const TOOL_SPEC: Record<BuilderToolKind, { sx: number; sy: number; sz: number; color: string }> = {
	cube: { sx: 2.4, sy: 2.4, sz: 2.4, color: '#00f0ff' },
	pillar: { sx: 1.8, sy: 5.5, sz: 1.8, color: '#ff9e00' },
	wall: { sx: 6.0, sy: 3.6, sz: 0.8, color: '#00d8ff' },
	platform: { sx: 6.0, sy: 1.0, sz: 6.0, color: '#b44cff' },
	ramp: { sx: 3.6, sy: 2.8, sz: 6.0, color: '#00ff9d' },
	slope: { sx: 4.8, sy: 3.6, sz: 8.0, color: '#ffe600' },
	'jump-pad': { sx: 3.0, sy: 0.3, sz: 3.0, color: '#ff3366' },
	cycle: { sx: 1.2, sy: 1.2, sz: 2.4, color: '#00f0ff' },
	'energy-node': { sx: 1.0, sy: 1.0, sz: 1.0, color: '#00ff9d' },
	bot: { sx: 1.1, sy: 2.0, sz: 1.1, color: '#ff3355' }
};

const TRAIL_POINTS = 18;
const GRID_STEP = 2;

export class CustomMapWorld implements SceneRuntime {
	readonly sceneId = 'custom-world';
	readonly sceneLabel = 'Custom World';

	private container: HTMLElement;
	private callbacks: CustomWorldCallbacks;
	private isTouch: boolean;

	private scene = new THREE.Scene();
	private camera: THREE.PerspectiveCamera;
	private renderer: THREE.WebGLRenderer;
	private controls: ControlsManager;
	private mapRenderer = new ChunkedMapRenderer();
	private vehicles: PulseCycleManager;
	private spawner: DynamicSpawner;
	private botManager = new AiBotManager();
	private remoteAvatars: RemoteAvatarManager;

	private map: WorldMapSchema;
	private rules: WorldRuleConfig;
	private gravityMode: GravityMode = 'normal';
	private speedMul = 1;
	private jumpMul = 1;

	private floorMat: THREE.ShaderMaterial;
	private borderWallEdges: THREE.LineSegments | null = null;
	private borderDisposables: Array<{ dispose: () => void }> = [];

	private allObstacles: BoxObstacle[] = [];
	private allArenaBoxes: ArenaBox[] = [];
	private arenaBounds: ArenaBounds;

	// Energy nodes spawned from WorldMapSchema.energyNodes
	private mapEnergyNodes: Array<{
		def: MapEnergyNodeDef;
		mesh: THREE.Mesh;
		mat: THREE.MeshBasicMaterial;
		cooldown: number;
	}> = [];
	private energyNodeGeo = new THREE.OctahedronGeometry(0.46, 0);
	private cachedInteractables: BotInteractableNode[] = [];
	private jumpPadCooldown = 0;

	// Builder State
	private buildMode: boolean;
	private skyCamera = false;
	private skyX = 0;
	private skyZ = 0;
	private skyHeight = 32;
	private currentTool: BuilderToolKind = 'cube';
	private rotationDeg = 0;
	private ghostPos = new THREE.Vector3(0, 0, 0);
	private undoStack: UndoEntry[] = [];

	private ghostGroup = new THREE.Group();
	private ghostWire: THREE.LineSegments;
	private ghostFillMat: THREE.MeshBasicMaterial;
	private ghostLineMat: THREE.LineBasicMaterial;
	private ghostUnitGeo = new THREE.BoxGeometry(1, 1, 1);
	private ghostUnitEdgesGeo = new THREE.EdgesGeometry(this.ghostUnitGeo);

	// Raycaster for sky camera cursor placement
	private readonly raycaster = new THREE.Raycaster();
	private readonly ndc = new THREE.Vector2();
	private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
	private readonly rayHit = new THREE.Vector3();

	// Play-mode Disc combat
	private discs = new Map<string, CustomDiscVisual>();
	private discGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.05, 6);
	private coreGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.06, 6);
	private bladeGeo = new THREE.BoxGeometry(0.58, 0.022, 0.075);
	private discCounter = 0;
	private handDisc: THREE.Group;
	private handMat: THREE.MeshBasicMaterial;
	private previewLine: THREE.Line;
	private previewPositions = new Float32Array(26 * 3);
	private previewGeo = new THREE.BufferGeometry();
	private previewMat: THREE.LineBasicMaterial;
	private sparks: Array<{
		mesh: THREE.Mesh;
		mat: THREE.MeshBasicMaterial;
		vel: THREE.Vector3;
		life: number;
		maxLife: number;
	}> = [];
	private nextSpark = 0;

	private charging = false;
	private chargeTime = 0;
	private chargeStyle: SwingStyle = 'straight';
	private swipeX = 0;
	private swipeY = 0;
	private rmbCharging = false;
	private lastRmbX = 0;
	private lastRmbY = 0;

	private parryTimer = 0;
	private parryCooldown = 0;
	private desyncTimer = 0;
	private hurtCooldown = 0;
	private score = 0;
	private deaths = 0;
	private combo = 0;
	private lastKiller = '';

	// Runtime bookkeeping
	private rafId = 0;
	private pausedHidden = false;
	private contextLost = false;
	private disposeContextListeners: (() => void) | null = null;
	private clock = new THREE.Clock();
	private resizeObserver: ResizeObserver;
	private qualityMode: QualityLevel = 'auto';
	private currentDpr = 1;
	private frameTimes: number[] = [];
	private lastTelemetryTime = 0;
	private fpsAccumulator = 0;
	private fpsFrames = 0;
	private rendererLabel = 'WebGL';
	private lastCombatHudAt = 0;
	private lastVehicleHudAt = 0;
	private lastBuilderHudAt = 0;
	private unsubThrow: () => void;

	private readonly _fwd = new THREE.Vector3();
	private readonly _right = new THREE.Vector3();
	private readonly _up = new THREE.Vector3();
	private readonly _sparkVec = new THREE.Vector3();
	private readonly _botOrigin = new THREE.Vector3();
	private readonly _botFwd = new THREE.Vector3();
	private readonly _botRight = new THREE.Vector3();
	private readonly _botUp = new THREE.Vector3();

	constructor(
		container: HTMLElement,
		initialMap: WorldMapSchema,
		callbacks: CustomWorldCallbacks,
		options?: { startInBuilder?: boolean; quality?: QualityLevel; isTouch?: boolean }
	) {
		this.container = container;
		this.callbacks = callbacks;
		this.qualityMode = options?.quality ?? 'auto';
		this.isTouch = options?.isTouch ?? false;
		this.buildMode = options?.startInBuilder ?? true;

		this.map = this.cloneMap(initialMap);
		const presetId: WorldPresetId =
			this.map.mode === 'disc'
				? 'arena'
				: this.map.mode === 'moto'
					? 'moto'
					: this.map.mode === 'purge'
						? 'purge'
						: 'sandbox';
		this.rules = createWorldRules(presetId);
		if (this.map.rules) {
			Object.assign(this.rules, this.map.rules);
		}
		this.arenaBounds = {
			minX: this.map.bounds.minX,
			maxX: this.map.bounds.maxX,
			minY: 0,
			maxY: this.map.bounds.maxY,
			minZ: this.map.bounds.minZ,
			maxZ: this.map.bounds.maxZ
		};

		const width = container.clientWidth || window.innerWidth;
		const height = container.clientHeight || window.innerHeight;

		this.scene.background = new THREE.Color(0x010409);
		this.scene.fog = new THREE.FogExp2(0x010409, this.rules.fog);
		this.camera = new THREE.PerspectiveCamera(68, width / height, 0.1, 220);
		this.scene.add(this.camera);
		this.scene.add(this.mapRenderer.group);

		try {
			const created = createSafeWebGLRenderer({
				antialias: !this.isTouch && this.qualityMode === 'high',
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
			this.callbacks.onWebGLError?.(err);
			throw err;
		}

		this.currentDpr = this.targetDpr(this.qualityMode);
		this.renderer.setPixelRatio(this.currentDpr);
		this.renderer.setSize(width, height);
		this.renderer.domElement.style.position = 'absolute';
		this.renderer.domElement.style.inset = '0';
		this.renderer.domElement.style.width = '100%';
		this.renderer.domElement.style.height = '100%';
		this.renderer.domElement.style.touchAction = 'none';
		container.appendChild(this.renderer.domElement);

		this.floorMat = this.setupFloorAndBorder();

		this.controls = new ControlsManager(this.camera, container, {
			onInteract: () => {
				if (this.buildMode) {
					this.placeAtGhost();
					return;
				}
				if (this.vehicles.isMounted()) {
					this.toggleMountCycle();
					return;
				}
				const pose = this.controls.getPoseSnapshot();
				if (this.vehicles.findNearestCycle(pose.x, pose.z)) {
					this.toggleMountCycle();
				}
			},
			onFpsChange: (locked) => this.callbacks.onFpsChange?.(locked),
			onPointerDelta: (dx, dy) => {
				if (this.charging) this.accumulateSwipe(dx, dy);
			},
			onToggleTerminal: () => this.callbacks.onToggleTerminal(),
			onJump: (dbl) => (dbl ? soundEngine.playDoubleJump() : soundEngine.playJump()),
			onLand: (imp) => soundEngine.playLand(imp),
			onSlide: () => soundEngine.playSlide(),
			onMantle: () => soundEngine.playMantle(),
			isPaused: () => appState.isInputBlocked() || this.callbacks.isModalOpen() || (this.buildMode && this.skyCamera)
		});
		this.controls.setFlyMode(this.buildMode);
		this.controls.setBounds(
			this.map.bounds.minX + 0.8,
			this.map.bounds.maxX - 0.8,
			this.map.bounds.minZ + 0.8,
			this.map.bounds.maxZ - 0.8
		);
		this.controls.setPose(0, this.buildMode ? 3.5 : 1.75, 16, 0, -0.05);

		this.vehicles = new PulseCycleManager(this.scene);
		this.spawner = new DynamicSpawner(this.scene);
		this.remoteAvatars = new RemoteAvatarManager(this.scene);

		// Builder Ghost Box
		this.ghostFillMat = new THREE.MeshBasicMaterial({
			color: '#00f0ff',
			transparent: true,
			opacity: 0.24
		});
		this.ghostLineMat = new THREE.LineBasicMaterial({ color: '#00f0ff' });
		const ghostBox = new THREE.Mesh(this.ghostUnitGeo, this.ghostFillMat);
		this.ghostWire = new THREE.LineSegments(this.ghostUnitEdgesGeo, this.ghostLineMat);
		this.ghostGroup.add(ghostBox, this.ghostWire);
		this.ghostGroup.visible = this.buildMode;
		this.scene.add(this.ghostGroup);
		this.updateGhostVisual();

		// Practice / Combat Hand Disc
		this.handMat = new THREE.MeshBasicMaterial({ color: this.map.theme || '#00f0ff', wireframe: true });
		const handRing = new THREE.Mesh(this.discGeo, this.handMat);
		const handCoreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
		const handCore = new THREE.Mesh(this.coreGeo, handCoreMat);
		this.handDisc = new THREE.Group();
		this.handDisc.add(handRing, handCore);
		this.handDisc.position.set(0.42, -0.34, -0.68);
		this.handDisc.visible = false;
		this.camera.add(this.handDisc);

		this.previewGeo.setAttribute('position', new THREE.BufferAttribute(this.previewPositions, 3));
		this.previewMat = new THREE.LineBasicMaterial({
			color: this.map.theme || '#00f0ff',
			transparent: true,
			opacity: 0.75
		});
		this.previewLine = new THREE.Line(this.previewGeo, this.previewMat);
		this.previewLine.visible = false;
		this.previewLine.frustumCulled = false;
		this.scene.add(this.previewLine);

		const sparkGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
		for (let i = 0; i < 18; i++) {
			const mat = new THREE.MeshBasicMaterial({ color: '#00f0ff' });
			const mesh = new THREE.Mesh(sparkGeo, mat);
			mesh.visible = false;
			this.scene.add(mesh);
			this.sparks.push({ mesh, mat, vel: new THREE.Vector3(), life: 0, maxLife: 0.3 });
		}
		this.borderDisposables.push(handCoreMat, sparkGeo);

		this.rebuildFromSchema();

		this.unsubThrow = networkManager.onThrow((ev) => {
			if (ev.scene === 'custom') this.spawnCustomDisc(ev);
		});

		this.container.addEventListener('mousedown', this.onMouseDown);
		this.container.addEventListener('mousemove', this.onMouseMove);
		this.container.addEventListener('wheel', this.onWheel, { passive: false });
		this.container.addEventListener('contextmenu', this.onContextMenu);
		window.addEventListener('mousemove', this.onWindowMouseMove);
		window.addEventListener('mouseup', this.onMouseUp);
		window.addEventListener('keydown', this.onKeyDown);
		document.addEventListener('visibilitychange', this.onVisibilityChange);

		this.resizeObserver = new ResizeObserver(() => this.handleResize());
		this.resizeObserver.observe(container);

		commandBus.registerActiveScene(this);
		this.startLoop();
		this.emitBuilderHud(true);
		this.emitCombatHud(true);
		this.emitVehicleHud(0, false, true);
	}

	private cloneMap(m: WorldMapSchema): WorldMapSchema {
		return JSON.parse(JSON.stringify(m)) as WorldMapSchema;
	}

	private setupFloorAndBorder(): THREE.ShaderMaterial {
		const sizeX = this.map.bounds.maxX - this.map.bounds.minX;
		const sizeZ = this.map.bounds.maxZ - this.map.bounds.minZ;
		const cx = (this.map.bounds.minX + this.map.bounds.maxX) / 2;
		const cz = (this.map.bounds.minZ + this.map.bounds.maxZ) / 2;
		const span = Math.max(sizeX, sizeZ, 96) + 24;

		const floorGeo = new THREE.PlaneGeometry(span, span);
		const floorMat = new THREE.ShaderMaterial({
			uniforms: {
				uGridColor: { value: new THREE.Color(this.map.theme || '#00f0ff') },
				uBgColor: { value: new THREE.Color('#02070e') }
			},
			vertexShader: `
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
					float dist = length(vWorldPos.xz - cameraPosition.xz);
					float fade = exp(-dist * 0.018);
					vec3 col = mix(uBgColor, uGridColor * 0.38, line * fade);
					gl_FragColor = vec4(col, 1.0);
				}
			`
		});
		const floor = new THREE.Mesh(floorGeo, floorMat);
		floor.rotation.x = -Math.PI / 2;
		floor.position.set(cx, 0, cz);
		this.scene.add(floor);

		const borderGeo = new THREE.BoxGeometry(sizeX, 3.2, sizeZ);
		const borderEdges = new THREE.EdgesGeometry(borderGeo);
		const borderMat = new THREE.LineBasicMaterial({
			color: this.map.theme || '#00f0ff',
			transparent: true,
			opacity: 0.45
		});
		this.borderWallEdges = new THREE.LineSegments(borderEdges, borderMat);
		this.borderWallEdges.position.set(cx, 1.6, cz);
		this.scene.add(this.borderWallEdges);

		this.borderDisposables.push(floorGeo, floorMat, borderGeo, borderEdges, borderMat);
		return floorMat;
	}

	private rebuildFromSchema() {
		this.mapRenderer.build(this.map);

		// Vehicles
		this.vehicles.clearAll();
		for (const v of this.map.vehicles ?? []) {
			this.vehicles.spawnCycle(v.x, v.y, v.z, v.ry ?? 0, v.c ?? this.map.theme ?? '#00f0ff');
		}

		// Energy nodes
		for (const n of this.mapEnergyNodes) {
			this.scene.remove(n.mesh);
			n.mat.dispose();
		}
		this.mapEnergyNodes = [];
		for (const def of this.map.energyNodes ?? []) {
			const mat = new THREE.MeshBasicMaterial({ color: '#00ff9d', wireframe: true });
			const mesh = new THREE.Mesh(this.energyNodeGeo, mat);
			mesh.position.set(def.x, Math.max(0.9, def.y), def.z);
			this.scene.add(mesh);
			this.mapEnergyNodes.push({ def, mesh, mat, cooldown: 0 });
		}

		// Bots
		this.botManager.clearBots();
		for (const b of this.map.bots ?? []) {
			this.botManager.spawnBot(b);
		}

		this.syncObstacles();
	}

	private syncObstacles() {
		this.allObstacles = [...this.mapRenderer.getAllObstacles(), ...this.spawner.getBoxObstacles()];
		this.allArenaBoxes = [...this.mapRenderer.getAllArenaBoxes(), ...this.spawner.getArenaBoxes()];
		this.controls.setObstacles(this.allObstacles, this.map.bounds.minZ + 0.5);
	}

	private updateGhostVisual() {
		const spec = TOOL_SPEC[this.currentTool];
		this.ghostGroup.scale.set(spec.sx, spec.sy, spec.sz);
		this.ghostGroup.position.set(this.ghostPos.x, this.ghostPos.y + spec.sy / 2, this.ghostPos.z);
		this.ghostGroup.rotation.y = (this.rotationDeg * Math.PI) / 180;
		this.ghostFillMat.color.set(spec.color);
		this.ghostLineMat.color.set(spec.color);
	}

	private computeGhostFromFirstPerson() {
		const yaw = this.controls.getYaw();
		const forwardX = -Math.sin(yaw);
		const forwardZ = -Math.cos(yaw);
		const rawX = this.camera.position.x + forwardX * 6;
		const rawZ = this.camera.position.z + forwardZ * 6;
		const gx = THREE.MathUtils.clamp(
			Math.round(rawX / GRID_STEP) * GRID_STEP,
			this.map.bounds.minX + 2,
			this.map.bounds.maxX - 2
		);
		const gz = THREE.MathUtils.clamp(
			Math.round(rawZ / GRID_STEP) * GRID_STEP,
			this.map.bounds.minZ + 2,
			this.map.bounds.maxZ - 2
		);
		const baseY = this.currentTool === 'cycle' || this.currentTool === 'bot' ? 0 : this.findSupportYAt(gx, gz);
		this.ghostPos.set(gx, baseY, gz);
		this.updateGhostVisual();
	}

	private findSupportYAt(x: number, z: number): number {
		let top = 0;
		for (let i = 0; i < this.allObstacles.length; i++) {
			const o = this.allObstacles[i];
			if (x >= o.minX && x <= o.maxX && z >= o.minZ && z <= o.maxZ && !o.slopeDirX && !o.slopeDirZ) {
				if (o.topY > top && o.topY <= 20) top = o.topY;
			}
		}
		return Number(top.toFixed(1));
	}

	// ---- Public Builder Controls ----
	isBuildMode(): boolean {
		return this.buildMode;
	}

	setBuildMode(enabled: boolean) {
		this.buildMode = enabled;
		this.controls.setFlyMode(enabled);
		this.ghostGroup.visible = enabled;
		if (!enabled) {
			this.skyCamera = false;
			if (this.camera.position.y > 14) {
				this.controls.setPose(this.skyX, 2.2, Math.min(this.map.bounds.maxZ - 2, this.skyZ + 4), 0, -0.04);
			}
		} else {
			if (this.vehicles.isMounted()) this.toggleMountCycle();
			this.charging = false;
			this.handDisc.visible = false;
			this.previewLine.visible = false;
		}
		this.emitBuilderHud(true);
	}

	toggleBuildMode(): boolean {
		this.setBuildMode(!this.buildMode);
		soundEngine.playUiClick();
		return this.buildMode;
	}

	setSkyCamera(enabled: boolean) {
		if (!this.buildMode && enabled) this.setBuildMode(true);
		this.skyCamera = enabled;
		if (enabled) {
			this.controls.exitPointerLock();
			this.skyX = this.camera.position.x;
			this.skyZ = this.camera.position.z;
		} else {
			this.controls.setPose(this.skyX, Math.max(2.5, Math.min(12, this.camera.position.y)), this.skyZ, 0, -0.18);
		}
		this.emitBuilderHud(true);
	}

	toggleSkyCamera(): boolean {
		this.setSkyCamera(!this.skyCamera);
		soundEngine.playUiClick();
		return this.skyCamera;
	}

	zoomSky(delta: number) {
		this.skyHeight = THREE.MathUtils.clamp(this.skyHeight + delta, 14, 68);
		this.emitBuilderHud(true);
	}

	setTool(tool: BuilderToolKind) {
		this.currentTool = tool;
		this.updateGhostVisual();
		this.emitBuilderHud(true);
	}

	rotateSelection() {
		this.rotationDeg = (this.rotationDeg + 90) % 360;
		this.updateGhostVisual();
		soundEngine.playUiClick();
		this.emitBuilderHud(true);
	}

	setMapName(name: string) {
		this.map.name = name.trim().slice(0, 48) || 'Custom Neon World';
		this.emitBuilderHud(true);
	}

	setMapMode(mode: WorldMapSchema['mode']) {
		this.map.mode = mode;
		const presetId: WorldPresetId =
			mode === 'disc' ? 'arena' : mode === 'moto' ? 'moto' : mode === 'purge' ? 'purge' : 'sandbox';
		this.applyPreset(presetId);
		this.emitBuilderHud(true);
	}

	placeAtGhost(): boolean {
		if (!this.buildMode) return false;
		const gx = this.ghostPos.x;
		const gy = this.ghostPos.y;
		const gz = this.ghostPos.z;
		const ry = (this.rotationDeg * Math.PI) / 180;
		const spec = TOOL_SPEC[this.currentTool];

		if (this.currentTool === 'cycle') {
			if (!this.map.vehicles) this.map.vehicles = [];
			if (this.map.vehicles.length >= 6) return false;
			const v: MapVehicleDef = { t: 'cycle', x: gx, y: 0, z: gz, ry, c: spec.color };
			this.map.vehicles.push(v);
			this.undoStack.push({ category: 'vehicle', index: this.map.vehicles.length - 1 });
			this.rebuildFromSchema();
		} else if (this.currentTool === 'energy-node') {
			if (!this.map.energyNodes) this.map.energyNodes = [];
			if (this.map.energyNodes.length >= 24) return false;
			this.map.energyNodes.push({ x: gx, y: gy + 1.3, z: gz, energy: 45, credits: 20 });
			this.undoStack.push({ category: 'energy', index: this.map.energyNodes.length - 1 });
			this.rebuildFromSchema();
		} else if (this.currentTool === 'bot') {
			if (!this.map.bots) this.map.bots = [];
			if (this.map.bots.length >= MAX_MAP_BOTS) return false;
			this.map.bots.push({
				name: `ARES-${this.map.bots.length + 1}`,
				faction: 'enemy',
				kit: 'disc',
				x: gx,
				y: 0,
				z: gz
			});
			this.undoStack.push({ category: 'bot', index: this.map.bots.length - 1 });
			this.rebuildFromSchema();
		} else {
			if (this.map.objects.length >= MAX_MAP_OBJECTS) return false;
			const obj: MapObjectDef = {
				t: this.currentTool,
				x: gx,
				y: gy,
				z: gz,
				sx: spec.sx,
				sy: spec.sy,
				sz: spec.sz,
				ry,
				c: spec.color
			};
			this.map.objects.push(obj);
			this.undoStack.push({ category: 'object', index: this.map.objects.length - 1 });
			this.rebuildFromSchema();
		}

		soundEngine.playEnergyPickup();
		this.emitBuilderHud(true);
		return true;
	}

	deleteAtGhost(): boolean {
		if (!this.buildMode) return false;
		const gx = this.ghostPos.x;
		const gz = this.ghostPos.z;
		let bestDist = 3.2;
		let hitType: UndoEntry | null = null;

		for (let i = this.map.objects.length - 1; i >= 0; i--) {
			const o = this.map.objects[i];
			const d = Math.hypot(o.x - gx, o.z - gz);
			if (d <= bestDist) {
				bestDist = d;
				hitType = { category: 'object', index: i };
			}
		}
		for (let i = (this.map.vehicles?.length ?? 0) - 1; i >= 0; i--) {
			const v = this.map.vehicles![i];
			const d = Math.hypot(v.x - gx, v.z - gz);
			if (d <= bestDist) {
				bestDist = d;
				hitType = { category: 'vehicle', index: i };
			}
		}
		for (let i = (this.map.energyNodes?.length ?? 0) - 1; i >= 0; i--) {
			const e = this.map.energyNodes![i];
			const d = Math.hypot(e.x - gx, e.z - gz);
			if (d <= bestDist) {
				bestDist = d;
				hitType = { category: 'energy', index: i };
			}
		}
		for (let i = (this.map.bots?.length ?? 0) - 1; i >= 0; i--) {
			const b = this.map.bots![i];
			const d = Math.hypot((b.x ?? 0) - gx, (b.z ?? 0) - gz);
			if (d <= bestDist) {
				bestDist = d;
				hitType = { category: 'bot', index: i };
			}
		}

		if (!hitType) return false;
		if (hitType.category === 'object') this.map.objects.splice(hitType.index, 1);
		else if (hitType.category === 'vehicle') this.map.vehicles?.splice(hitType.index, 1);
		else if (hitType.category === 'energy') this.map.energyNodes?.splice(hitType.index, 1);
		else if (hitType.category === 'bot') this.map.bots?.splice(hitType.index, 1);

		this.rebuildFromSchema();
		soundEngine.playUiClick();
		this.emitBuilderHud(true);
		return true;
	}

	undoLast(): boolean {
		const entry = this.undoStack.pop();
		if (!entry) return false;
		if (entry.category === 'object' && this.map.objects.length > 0) this.map.objects.pop();
		else if (entry.category === 'vehicle' && this.map.vehicles?.length) this.map.vehicles.pop();
		else if (entry.category === 'energy' && this.map.energyNodes?.length) this.map.energyNodes.pop();
		else if (entry.category === 'bot' && this.map.bots?.length) this.map.bots.pop();
		else return false;
		this.rebuildFromSchema();
		soundEngine.playUiClick();
		this.emitBuilderHud(true);
		return true;
	}

	clearMapObjects() {
		this.map.objects = [];
		this.map.vehicles = [];
		this.map.energyNodes = [];
		this.map.bots = [];
		this.undoStack = [];
		this.rebuildFromSchema();
		this.emitBuilderHud(true);
	}

	getMapSnapshot(): WorldMapSchema {
		const snap = this.cloneMap(this.map);
		snap.rules = { ...this.rules };
		return snap;
	}

	// ---- Quality / Pointer / Input Handlers ----
	private targetDpr(q: QualityLevel): number {
		const raw = window.devicePixelRatio || 1;
		if (q === 'low') return Math.min(raw, 1.0);
		if (q === 'medium') return Math.min(raw, 1.25);
		if (q === 'high') return Math.min(raw, 1.75);
		return Math.min(raw, this.isTouch ? 1.25 : 1.5);
	}

	setQuality(q: QualityLevel) {
		this.qualityMode = q;
		this.currentDpr = this.targetDpr(q);
		this.renderer.setPixelRatio(this.currentDpr);
	}

	getControls(): ControlsManager {
		return this.controls;
	}

	private onContextMenu = (e: MouseEvent) => {
		e.preventDefault();
	};

	private onMouseDown = (e: MouseEvent) => {
		if (appState.isInputBlocked() || this.callbacks.isModalOpen()) return;
		const target = e.target as HTMLElement | null;
		if (target?.closest('button, input, select, nav, aside, .builder-hud')) return;

		if (this.buildMode) {
			if (this.skyCamera) {
				this.updateGhostFromCursor(e.clientX, e.clientY);
			}
			if (e.button === 0) {
				e.preventDefault();
				this.placeAtGhost();
			} else if (e.button === 2) {
				e.preventDefault();
				this.deleteAtGhost();
			}
			return;
		}

		// Play mode Disc charge
		if (!this.rules.discs || this.hasActiveDisc(networkManager.getLocalId()) || this.desyncTimer > 0) return;
		if (this.controls.isPointerLocked() && e.button === 0) {
			this.startCharge();
		} else if (!this.controls.isPointerLocked() && e.button === 2) {
			e.preventDefault();
			this.rmbCharging = true;
			this.lastRmbX = e.clientX;
			this.lastRmbY = e.clientY;
			this.startCharge();
		}
	};

	private onMouseMove = (e: MouseEvent) => {
		if (!this.buildMode || !this.skyCamera || appState.isInputBlocked()) return;
		this.updateGhostFromCursor(e.clientX, e.clientY);
	};

	private onWindowMouseMove = (e: MouseEvent) => {
		if (!this.rmbCharging || !this.charging) return;
		const dx = e.clientX - this.lastRmbX;
		const dy = e.clientY - this.lastRmbY;
		this.lastRmbX = e.clientX;
		this.lastRmbY = e.clientY;
		this.accumulateSwipe(dx, dy);
	};

	private onMouseUp = (e: MouseEvent) => {
		if (this.buildMode) return;
		if ((e.button === 0 && this.controls.isPointerLocked()) || (e.button === 2 && this.rmbCharging)) {
			this.rmbCharging = false;
			if (this.charging) this.releaseCharge();
		}
	};

	private onWheel = (e: WheelEvent) => {
		if (!this.buildMode || !this.skyCamera || appState.isInputBlocked()) return;
		e.preventDefault();
		this.zoomSky(e.deltaY > 0 ? 3 : -3);
	};

	private onKeyDown = (e: KeyboardEvent) => {
		if (appState.isInputBlocked() || this.callbacks.isModalOpen()) return;
		const tag = document.activeElement?.tagName;
		if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

		if (controlBindings.matchesAction('buildToggle', e)) {
			e.preventDefault();
			this.toggleBuildMode();
			return;
		}
		if (this.buildMode) {
			if (controlBindings.matchesAction('skyCam', e)) {
				e.preventDefault();
				this.toggleSkyCamera();
				return;
			}
			if (controlBindings.matchesAction('rotate', e)) {
				e.preventDefault();
				this.rotateSelection();
				return;
			}
			if (controlBindings.matchesAction('undo', e)) {
				e.preventDefault();
				this.undoLast();
				return;
			}
			// Hotkeys 1..9, 0 for 10 palette items
			if (/^Digit[0-9]$/.test(e.code)) {
				const num = Number(e.code.replace('Digit', ''));
				const idx = num === 0 ? 9 : num - 1;
				if (BUILDER_TOOL_ORDER[idx]) {
					e.preventDefault();
					this.setTool(BUILDER_TOOL_ORDER[idx]);
					return;
				}
			}
		} else {
			if (controlBindings.matchesAction('camera', e) && this.vehicles.isMounted()) {
				e.preventDefault();
				this.vehicles.toggleCameraMode();
				this.emitVehicleHud(appState.vehicleSpeedKmh, false, true);
			} else if (controlBindings.matchesAction('parry', e) && this.rules.combat) {
				if (this.parryCooldown <= 0 && this.parryTimer <= 0) {
					e.preventDefault();
					this.parryTimer = 0.36 * SKILL_KITS[appState.playerKit].parryRadiusMul;
					this.parryCooldown = 0.78;
					soundEngine.playParryDeflect();
				}
			}
		}
	};

	private updateGhostFromCursor(clientX: number, clientY: number) {
		const rect = this.renderer.domElement.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return;
		this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
		this.raycaster.setFromCamera(this.ndc, this.camera);
		if (this.raycaster.ray.intersectPlane(this.groundPlane, this.rayHit)) {
			const gx = THREE.MathUtils.clamp(
				Math.round(this.rayHit.x / GRID_STEP) * GRID_STEP,
				this.map.bounds.minX + 2,
				this.map.bounds.maxX - 2
			);
			const gz = THREE.MathUtils.clamp(
				Math.round(this.rayHit.z / GRID_STEP) * GRID_STEP,
				this.map.bounds.minZ + 2,
				this.map.bounds.maxZ - 2
			);
			const baseY = this.currentTool === 'cycle' || this.currentTool === 'bot' ? 0 : this.findSupportYAt(gx, gz);
			this.ghostPos.set(gx, baseY, gz);
			this.updateGhostVisual();
		}
	}

	// ---- Play Mode Disc & Combat ----
	private hasActiveDisc(ownerId: string): boolean {
		for (const d of this.discs.values()) {
			if (d.state.ownerId === ownerId && d.state.active) return true;
		}
		return false;
	}

	private startCharge() {
		soundEngine.unlock();
		this.charging = true;
		this.chargeTime = 0;
		this.chargeStyle = 'straight';
		this.swipeX = 0;
		this.swipeY = 0;
		this.handDisc.visible = true;
		this.previewLine.visible = true;
	}

	private accumulateSwipe(dx: number, dy: number) {
		this.swipeX += dx;
		this.swipeY += dy;
		const len = Math.hypot(this.swipeX, this.swipeY);
		if (len > 14) {
			if (Math.abs(this.swipeX) >= Math.abs(this.swipeY)) {
				this.chargeStyle = this.swipeX > 0 ? 'forehand' : 'backhand';
			} else {
				this.chargeStyle = this.swipeY < 0 ? 'vertical' : 'straight';
			}
		}
	}

	private releaseCharge() {
		this.charging = false;
		this.handDisc.visible = false;
		this.previewLine.visible = false;

		const chargeNorm = Math.min(1, Math.max(0.15, this.chargeTime / 0.55));
		this.camera.getWorldDirection(this._fwd).normalize();
		this._up.set(0, 1, 0);
		this._right.crossVectors(this._fwd, this._up).normalize();
		const { vel, spin } = computeLaunchVectors(this._fwd, this._right, this._up, this.chargeStyle, chargeNorm);

		const ownerId = networkManager.getLocalId();
		this.discCounter += 1;
		const ev: DiscThrowEvent = {
			discId: `${ownerId}-c-${this.discCounter}`,
			ownerId,
			ownerColor: appState.netColor || '#00f0ff',
			scene: 'custom',
			px: this.camera.position.x + this._fwd.x * 0.9,
			py: this.camera.position.y - 0.14,
			pz: this.camera.position.z + this._fwd.z * 0.9,
			vx: vel.x,
			vy: vel.y,
			vz: vel.z,
			sx: spin.x,
			sy: spin.y,
			sz: spin.z,
			style: this.chargeStyle
		};
		this.spawnCustomDisc(ev);
		networkManager.broadcastThrow(ev);
		soundEngine.playDiscThrow(this.chargeStyle !== 'straight');
	}

	private spawnCustomDisc(ev: DiscThrowEvent) {
		if (this.discs.has(ev.discId)) return;
		const group = new THREE.Group();
		group.position.set(ev.px, ev.py, ev.pz);

		const ringMat = new THREE.MeshBasicMaterial({ color: ev.ownerColor, wireframe: true });
		const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
		const ring = new THREE.Mesh(this.discGeo, ringMat);
		const core = new THREE.Mesh(this.coreGeo, coreMat);
		const b1 = new THREE.Mesh(this.bladeGeo, coreMat);
		const b2 = new THREE.Mesh(this.bladeGeo, coreMat);
		b2.rotation.y = Math.PI / 2;
		group.add(ring, core, b1, b2);
		this.scene.add(group);

		const trailPositions = new Float32Array(TRAIL_POINTS * 3);
		for (let i = 0; i < TRAIL_POINTS; i++) {
			trailPositions[i * 3] = ev.px;
			trailPositions[i * 3 + 1] = ev.py;
			trailPositions[i * 3 + 2] = ev.pz;
		}
		const trailGeo = new THREE.BufferGeometry();
		trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
		const trailMat = new THREE.LineBasicMaterial({ color: ev.ownerColor, transparent: true, opacity: 0.78 });
		const trailLine = new THREE.Line(trailGeo, trailMat);
		trailLine.frustumCulled = false;
		this.scene.add(trailLine);

		this.discs.set(ev.discId, {
			state: {
				id: ev.discId,
				ownerId: ev.ownerId,
				ownerName: this.resolveOwnerName(ev.ownerId),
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
				radius: 0.36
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

	private removeDisc(d: CustomDiscVisual) {
		this.scene.remove(d.group);
		this.scene.remove(d.trailLine);
		d.ringMat.dispose();
		d.coreMat.dispose();
		d.trailGeo.dispose();
		d.trailMat.dispose();
	}

	private resolveOwnerName(ownerId: string): string {
		if (ownerId === networkManager.getLocalId()) return networkManager.getNickname();
		const bot = this.botManager.findBot(ownerId);
		if (bot) return bot.name;
		const p = networkManager.getPeersForScene('custom').find((x) => x.id === ownerId);
		return p?.name || 'Player';
	}

	private findOwnerPos(ownerId: string): THREE.Vector3 {
		if (ownerId === networkManager.getLocalId()) return this.camera.position;
		const bot = this.botManager.findBot(ownerId);
		if (bot) return new THREE.Vector3(bot.x, bot.y + 1.35, bot.z);
		const p = networkManager.getPeersForScene('custom').find((x) => x.id === ownerId);
		if (p) return new THREE.Vector3(p.x, p.y + 1.35, p.z);
		return new THREE.Vector3(0, 1.75, 16);
	}

	private emitSparks(pt: THREE.Vector3, colorHex: string, count = 6) {
		for (let i = 0; i < count; i++) {
			const sp = this.sparks[this.nextSpark];
			this.nextSpark = (this.nextSpark + 1) % this.sparks.length;
			sp.mesh.position.copy(pt);
			sp.mat.color.set(colorHex);
			sp.vel.set((Math.random() - 0.5) * 12, (Math.random() - 0.2) * 10, (Math.random() - 0.5) * 12);
			sp.life = 0.28 + Math.random() * 0.12;
			sp.maxLife = sp.life;
			sp.mesh.visible = true;
		}
	}

	private throwBotDisc(bot: BotAgent, tx: number, ty: number, tz: number, style: SwingStyle, speedMul: number) {
		this._botOrigin.set(bot.x, bot.y + 1.4, bot.z);
		this._botFwd.set(tx - this._botOrigin.x, ty - this._botOrigin.y, tz - this._botOrigin.z).normalize();
		this._botUp.set(0, 1, 0);
		this._botRight.crossVectors(this._botFwd, this._botUp).normalize();
		const { vel, spin } = computeLaunchVectors(this._botFwd, this._botRight, this._botUp, style, 0.52);
		vel.multiplyScalar(speedMul);

		this.discCounter += 1;
		this.spawnCustomDisc({
			discId: `bot-${bot.id}-${this.discCounter}`,
			ownerId: bot.id,
			ownerColor: bot.color,
			scene: 'custom',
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

	private updateDiscs(dt: number) {
		const localId = networkManager.getLocalId();
		const pose = this.controls.getPoseSnapshot();

		for (const [id, vis] of this.discs.entries()) {
			const ownerPos = this.findOwnerPos(vis.state.ownerId);
			const res = stepDiscPhysics(vis.state, dt, this.allArenaBoxes, this.arenaBounds, ownerPos);
			for (const b of res.bounces) {
				this.emitSparks(b.point, vis.state.color, 5);
				soundEngine.playRicochet(1.0);
			}

			if (!vis.state.returning && vis.state.active) {
				const bots = this.botManager.listBots();
				for (let i = 0; i < bots.length; i++) {
					const bot = bots[i];
					if (bot.id === vis.state.ownerId || bot.desyncTimer > 0) continue;
					const horiz = Math.hypot(vis.state.pos.x - bot.x, vis.state.pos.z - bot.z);
					if (horiz < 0.85 && Math.abs(vis.state.pos.y - (bot.y + 1.0)) < 1.15) {
						const hitRes = this.botManager.handleDiscHit(bot, vis.state.ownerId, vis.state.ownerName, this.rules);
						if (hitRes === 'parried') {
							const back = ownerPos.clone().sub(vis.state.pos).normalize();
							vis.state.vel.copy(back).multiplyScalar(32);
							vis.state.spin.set(0, 0, 0);
							vis.state.ownerId = bot.id;
							vis.state.ownerName = bot.name;
							soundEngine.playParryDeflect();
							this.emitSparks(vis.state.pos, bot.color, 10);
						} else if (hitRes === 'desynced' || hitRes === 'immortal') {
							vis.state.returning = true;
							if (hitRes === 'desynced' && vis.state.ownerId === localId) {
								this.score += 1;
								this.combo += 1;
								soundEngine.playGoal(true);
							}
							this.emitSparks(vis.state.pos, bot.color, 14);
						}
						break;
					}
				}
			}

			// Local player hit
			if (
				this.rules.combat &&
				vis.state.ownerId !== localId &&
				!vis.state.returning &&
				vis.state.active &&
				this.desyncTimer <= 0 &&
				this.hurtCooldown <= 0
			) {
				const dist = Math.hypot(vis.state.pos.x - pose.x, vis.state.pos.z - pose.z);
				if (dist < 0.88 && Math.abs(vis.state.pos.y - (this.camera.position.y - 0.5)) < 1.2) {
					if (this.parryTimer > 0) {
						this.camera.getWorldDirection(this._fwd).normalize();
						vis.state.vel.copy(this._fwd).multiplyScalar(34);
						vis.state.ownerId = localId;
						vis.state.ownerName = networkManager.getNickname();
						soundEngine.playParryDeflect();
						this.emitSparks(vis.state.pos, '#00ff9d', 12);
					} else if (!appState.godMode && this.desyncTimer <= 0) {
						this.hurtCooldown = 0.65;
						soundEngine.playDesyncShatter();
						this.emitSparks(vis.state.pos, '#ff3355', 14);
						vis.state.returning = true;
						this.desyncTimer = this.rules.desyncRespawnSec;
						this.deaths += 1;
						this.combo = 0;
						this.lastKiller = vis.state.ownerName;
						appState.recordDesync();
						this.emitCombatHud(true);
					}
				}
			}

			if (res.caught || !vis.state.active) {
				this.removeDisc(vis);
				this.discs.delete(id);
				continue;
			}

			vis.group.position.copy(vis.state.pos);
			vis.group.rotation.y += dt * 16;
			const p = vis.trailPositions;
			for (let i = TRAIL_POINTS - 1; i > 0; i--) {
				p[i * 3] = p[(i - 1) * 3];
				p[i * 3 + 1] = p[(i - 1) * 3 + 1];
				p[i * 3 + 2] = p[(i - 1) * 3 + 2];
			}
			p[0] = vis.state.pos.x;
			p[1] = vis.state.pos.y;
			p[2] = vis.state.pos.z;
			vis.trailGeo.attributes.position.needsUpdate = true;
		}
	}

	private updatePreviewAndSparks(dt: number) {
		if (this.charging && this.previewLine.visible) {
			this.camera.getWorldDirection(this._fwd).normalize();
			this._up.set(0, 1, 0);
			this._right.crossVectors(this._fwd, this._up).normalize();
			const norm = Math.min(1, Math.max(0.15, this.chargeTime / 0.55));
			this._sparkVec.set(
				this.camera.position.x + this._fwd.x * 0.9,
				this.camera.position.y - 0.14,
				this.camera.position.z + this._fwd.z * 0.9
			);
			const pts = predictDiscPath(
				this._sparkVec,
				this._fwd,
				this._right,
				this._up,
				this.chargeStyle,
				norm,
				this.allArenaBoxes,
				this.arenaBounds
			);
			for (let i = 0; i < 26; i++) {
				const pt = pts[Math.min(i, pts.length - 1)];
				this.previewPositions[i * 3] = pt.x;
				this.previewPositions[i * 3 + 1] = pt.y;
				this.previewPositions[i * 3 + 2] = pt.z;
			}
			this.previewGeo.attributes.position.needsUpdate = true;
		}

		for (let i = 0; i < this.sparks.length; i++) {
			const sp = this.sparks[i];
			if (sp.life <= 0) continue;
			sp.life -= dt;
			if (sp.life <= 0) {
				sp.mesh.visible = false;
			} else {
				sp.mesh.position.addScaledVector(sp.vel, dt);
				sp.vel.y -= 16 * dt;
			}
		}
	}

	// ---- Main Loop ----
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

	private handleResize() {
		const w = this.container.clientWidth || window.innerWidth;
		const h = this.container.clientHeight || window.innerHeight;
		if (w <= 0 || h <= 0) return;
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		this.renderer.setSize(w, h);
	}

	private startLoop() {
		const tick = () => {
			this.rafId = requestAnimationFrame(tick);
			if (this.pausedHidden || this.contextLost) return;

			const dt = Math.min(this.clock.getDelta(), 0.05);
			const simPaused = appState.shouldPauseSimulation();
			const inputBlocked = appState.isInputBlocked();

			if (!simPaused) {
				if (this.jumpPadCooldown > 0) this.jumpPadCooldown = Math.max(0, this.jumpPadCooldown - dt);
				if (this.parryTimer > 0) this.parryTimer = Math.max(0, this.parryTimer - dt);
				if (this.parryCooldown > 0) this.parryCooldown = Math.max(0, this.parryCooldown - dt);
				if (this.hurtCooldown > 0) this.hurtCooldown = Math.max(0, this.hurtCooldown - dt);
				if (this.desyncTimer > 0) {
					this.desyncTimer = Math.max(0, this.desyncTimer - dt);
					if (this.desyncTimer <= 0) {
						this.controls.setPose(0, 1.75, 16, 0, -0.02);
						soundEngine.playRespawn();
						this.emitCombatHud(true);
					}
				}
			}

			let ridingBoosting = false;
			let ridingSpeedKmh = 0;

			if (!simPaused) {
				if (this.buildMode && this.skyCamera) {
					if (!inputBlocked && !this.callbacks.isModalOpen()) {
						const m = this.controls.getMoveInput();
						const panSpeed = this.skyHeight * 0.85 * dt;
						this.skyX = THREE.MathUtils.clamp(
							this.skyX - m.turn * panSpeed,
							this.map.bounds.minX,
							this.map.bounds.maxX
						);
						this.skyZ = THREE.MathUtils.clamp(
							this.skyZ - m.forward * panSpeed,
							this.map.bounds.minZ,
							this.map.bounds.maxZ
						);
					}
					this.camera.position.set(this.skyX, this.skyHeight, this.skyZ + this.skyHeight * 0.42);
					this.camera.lookAt(this.skyX, 0, this.skyZ);
				} else if (this.desyncTimer <= 0) {
					if (!this.buildMode && this.vehicles.isMounted() && !inputBlocked && !this.callbacks.isModalOpen()) {
						const moveIn = this.controls.getMoveInput();
						const jumpPressed = this.controls.consumeJumpPress();
						const stepRes = this.vehicles.update(
							dt,
							{
								forward: moveIn.forward,
								turn: moveIn.turn,
								boost: moveIn.boost,
								jumpPressed
							},
							this.camera,
							this.allObstacles,
							{
								minX: this.map.bounds.minX + 0.8,
								maxX: this.map.bounds.maxX - 0.8,
								minZ: this.map.bounds.minZ + 0.8,
								maxZ: this.map.bounds.maxZ - 0.8
							},
							this.gravityMode,
							{
								hasInfiniteEnergy: appState.hasInfiniteEnergy(),
								consumeEnergy: (amt) => appState.consumeEnergy(amt),
								speedMul: this.speedMul,
								jumpMul: this.jumpMul
							}
						);
						ridingBoosting = stepRes.boosting;
						ridingSpeedKmh = stepRes.speedKmh;
					} else {
						this.controls.update(dt);
					}
					if (this.buildMode && !this.skyCamera) {
						this.computeGhostFromFirstPerson();
					}
				}

				if (!this.buildMode && !ridingBoosting) {
					const regenMul = SKILL_KITS[appState.playerKit].energyRegenMul;
					appState.addEnergy(dt * 7 * regenMul);
				}

				// Map jump pads
				if (!this.buildMode && this.jumpPadCooldown <= 0) {
					const pos = this.getPlayerPosition();
					const pads = this.mapRenderer.getJumpPads();
					for (let i = 0; i < pads.length; i++) {
						const pad = pads[i];
						if (Math.hypot(pos.x - pad.x, pos.z - pad.z) <= pad.radius && Math.abs(pos.y - 1.75 - pad.y) < 1.8) {
							this.jumpPadCooldown = 0.55;
							if (this.vehicles.isMounted()) this.vehicles.applyVerticalImpulse(16);
							else this.controls.applyVerticalImpulse(16);
							break;
						}
					}
				}

				// Map energy nodes
				const pPos = this.getPlayerPosition();
				for (let i = 0; i < this.mapEnergyNodes.length; i++) {
					const n = this.mapEnergyNodes[i];
					if (n.cooldown > 0) {
						n.cooldown -= dt;
						if (n.cooldown <= 0) n.mesh.visible = true;
						continue;
					}
					n.mesh.rotation.y += dt * 2.2;
					if (!this.buildMode && Math.hypot(pPos.x - n.def.x, pPos.z - n.def.z) < 1.8 && Math.abs(pPos.y - 1.75 - n.def.y) < 2.2) {
						n.cooldown = 12;
						n.mesh.visible = false;
						appState.addEnergy(n.def.energy ?? 40);
						appState.addCredits(n.def.credits ?? 15);
						appState.recordNodeCollected();
						soundEngine.playEnergyPickup();
						this.emitSparks(n.mesh.position, '#00ff9d', 10);
					}
				}

				this.spawner.update(dt, pPos, {
					onJumpPad: (vy) => {
						if (this.vehicles.isMounted()) this.vehicles.applyVerticalImpulse(vy);
						else this.controls.applyVerticalImpulse(vy);
					},
					onEnergyPickup: (x, y, z) => {
						appState.addEnergy(35);
						appState.addCredits(15);
						soundEngine.playEnergyPickup();
						this._sparkVec.set(x, y, z);
						this.emitSparks(this._sparkVec, '#00ff9d', 10);
					}
				});
			}

			this.mapRenderer.updateCulling(this.camera, 120);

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

			const humanPeers = networkManager.getPeersForScene('custom');
			if (!simPaused && !this.buildMode) {
				this.cachedInteractables = this.mapEnergyNodes.map((n, idx) => ({
					id: `node-${idx}`,
					x: n.def.x,
					y: n.def.y,
					z: n.def.z,
					available: n.cooldown <= 0
				}));
				this.botManager.update(dt, {
					scene: 'custom',
					rules: this.rules,
					bounds: {
						minX: this.map.bounds.minX + 1,
						maxX: this.map.bounds.maxX - 1,
						minZ: this.map.bounds.minZ + 1,
						maxZ: this.map.bounds.maxZ - 1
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
					obstacles: this.allObstacles,
					interactables: this.cachedInteractables,
					onThrowDisc: (bot, tx, ty, tz, style, speedMul) =>
						this.throwBotDisc(bot, tx, ty, tz, style, speedMul),
					onCompanionInteract: (bot, interactableId) => {
						const idx = Number(interactableId.replace('node-', ''));
						const n = this.mapEnergyNodes[idx];
						if (!n || n.cooldown > 0) return;
						n.cooldown = 12;
						n.mesh.visible = false;
						appState.addEnergy(35);
						appState.addCredits(15);
						soundEngine.playEnergyPickup();
						this.emitSparks(n.mesh.position, bot.color, 10);
					}
				});
			}

			networkManager.publishPose('custom', {
				...pose,
				vehicle: activeCycle ? 'cycle' : 'none',
				hasDisc: !this.hasActiveDisc(networkManager.getLocalId()),
				parryActive: this.parryTimer > 0,
				desynced: this.desyncTimer > 0
			});
			const botPeers = this.botManager.getRemotePeerStates('custom');
			this.remoteAvatars.update(dt, botPeers.length > 0 ? [...humanPeers, ...botPeers] : humanPeers);

			if (!simPaused && !this.buildMode) {
				if (this.charging && !inputBlocked) this.chargeTime += dt;
				this.updateDiscs(dt);
				this.updatePreviewAndSparks(dt);
			}

			this.emitBuilderHud(false);
			this.emitVehicleHud(ridingSpeedKmh, ridingBoosting);
			this.emitCombatHud(false);

			this.renderer.render(this.scene, this.camera);
			this.updateTelemetry(dt);
		};
		tick();
	}

	private updateTelemetry(dt: number) {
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
			this.callbacks.onTelemetry?.({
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

	private emitBuilderHud(force: boolean) {
		const now = performance.now();
		if (!force && now - this.lastBuilderHudAt < 90) return;
		this.lastBuilderHudAt = now;
		this.callbacks.onBuilderHud?.({
			buildMode: this.buildMode,
			skyCamera: this.skyCamera,
			skyHeight: this.skyHeight,
			tool: this.currentTool,
			rotationDeg: this.rotationDeg,
			objectCount: this.map.objects.length,
			maxObjects: MAX_MAP_OBJECTS,
			canUndo: this.undoStack.length > 0,
			ghostPos: {
				x: Number(this.ghostPos.x.toFixed(1)),
				y: Number(this.ghostPos.y.toFixed(1)),
				z: Number(this.ghostPos.z.toFixed(1))
			},
			mapName: this.map.name,
			mapMode: this.map.mode,
			themeColor: this.map.theme || '#00f0ff',
			charging: this.charging,
			chargeStyle: this.chargeStyle,
			chargePct: Math.min(1, this.chargeTime / 0.55),
			discReady: !this.hasActiveDisc(networkManager.getLocalId())
		});
	}

	private emitCombatHud(force: boolean) {
		const now = performance.now();
		if (!force && now - this.lastCombatHudAt < 90) return;
		this.lastCombatHudAt = now;
		appState.updateCombatHud({
			sceneId: this.sceneId,
			combatActive: this.rules.combat && !this.buildMode,
			desynced: this.desyncTimer > 0,
			desyncTimer: Number(Math.max(0, this.desyncTimer).toFixed(1)),
			parryActive: this.parryTimer > 0,
			parryCooldownPct: Math.min(1, Math.max(0, 1 - this.parryCooldown / 0.78)),
			score: this.score,
			deaths: this.deaths,
			combo: this.combo,
			lastKiller: this.lastKiller,
			ruleTags: getRuleTags(this.rules),
			botCount: this.botManager.listBots().length
		});
	}

	private emitVehicleHud(speedKmh: number, boosting: boolean, force = false) {
		const now = performance.now();
		if (!force && now - this.lastVehicleHudAt < 100) return;
		this.lastVehicleHudAt = now;
		const mounted = this.vehicles.isMounted();
		const pos = this.getPlayerPosition();
		const near = !this.buildMode && !mounted && Boolean(this.vehicles.findNearestCycle(pos.x, pos.z));
		this.callbacks.onVehicleHud?.({
			mounted,
			vehicleKind: mounted ? 'cycle' : 'none',
			speedKmh,
			boosting,
			cameraMode: this.vehicles.getCameraMode(),
			nearVehicle: near
		});
	}

	// ---- SceneRuntime Contract ----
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

	teleportToCoords(x: number, y: number, z: number) {
		if (this.vehicles.isMounted()) this.toggleMountCycle();
		this.controls.setPose(x, Math.max(1.75, y), z, this.controls.getYaw(), -0.02);
	}

	setGravityMode(mode: GravityMode) {
		this.gravityMode = mode;
		this.controls.setGravityMode(mode);
	}

	setThemeColor(hex: string) {
		this.map.theme = hex;
		this.floorMat.uniforms.uGridColor.value.set(hex);
		if (this.borderWallEdges) {
			(this.borderWallEdges.material as THREE.LineBasicMaterial).color.set(hex);
		}
		this.handMat.color.set(hex);
		this.previewMat.color.set(hex);
	}

	setBuffMultipliers(speedMul: number, jumpMul: number) {
		this.speedMul = speedMul;
		this.jumpMul = jumpMul;
		this.controls.setMultipliers(speedMul, jumpMul);
	}

	toggleMountCycle(): boolean {
		if (this.vehicles.isMounted()) {
			const exit = this.vehicles.dismount();
			this.controls.setExternalDrive(false);
			if (exit) this.controls.setPose(exit.x, exit.y, exit.z, exit.yaw, -0.02);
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

	spawnEntity(kind: SpawnableEntityKind, opts?: SpawnEntityOptions): SpawnEntityResult {
		const p = this.getPlayerPosition();
		const yaw = opts?.yaw ?? p.yaw;
		const dist = 4.2;
		const sx = opts?.x ?? THREE.MathUtils.clamp(p.x - Math.sin(yaw) * dist, this.map.bounds.minX + 2, this.map.bounds.maxX - 2);
		const sz = opts?.z ?? THREE.MathUtils.clamp(p.z - Math.cos(yaw) * dist, this.map.bounds.minZ + 2, this.map.bounds.maxZ - 2);
		const sy = opts?.y ?? 0;
		const color = opts?.color ?? this.map.theme ?? '#00f0ff';

		if (kind === 'cycle') {
			const c = this.vehicles.spawnCycle(sx, sy, sz, yaw, color);
			return { ok: true, label: 'Pulse Cycle', pos: { x: c.pos.x, y: c.pos.y, z: c.pos.z, yaw: c.yaw } };
		}
		const placed = this.spawner.spawn(kind as DynamicPropKind, sx, sy, sz, yaw, color);
		this.syncObstacles();
		return { ok: true, label: kind, pos: { x: placed.x, y: placed.y, z: placed.z, yaw } };
	}

	clearSpawnedEntities(): number {
		const props = this.spawner.clearAll();
		const cycles = this.vehicles.clearAll();
		this.controls.setExternalDrive(false);
		this.syncObstacles();
		return props + cycles;
	}

	getRules(): WorldRuleConfig {
		return { ...this.rules };
	}

	applyRules(patch: Partial<WorldRuleConfig>): WorldRuleConfig {
		Object.assign(this.rules, patch);
		this.map.rules = { ...this.rules };
		if (patch.gravity) this.setGravityMode(patch.gravity);
		if (patch.fog !== undefined && this.scene.fog instanceof THREE.FogExp2) {
			this.scene.fog.density = this.rules.fog;
		}
		this.emitCombatHud(true);
		return { ...this.rules };
	}

	applyPreset(preset: WorldPresetId): WorldRuleConfig {
		const fresh = createWorldRules(preset);
		this.rules = fresh;
		this.map.rules = { ...fresh };
		this.setGravityMode(fresh.gravity);
		if (this.scene.fog instanceof THREE.FogExp2) {
			this.scene.fog.density = fresh.fog;
		}
		this.emitCombatHud(true);
		return { ...fresh };
	}

	spawnBot(spec: BotSpawnSpec): BotAgent {
		return this.botManager.spawnBot({
			...spec,
			x: spec.x ?? 0,
			y: spec.y ?? 0,
			z: spec.z ?? -8
		});
	}

	updateBot(nameOrId: string, patch: Partial<BotSpawnSpec>): BotAgent | null {
		return this.botManager.updateBot(nameOrId, patch);
	}

	removeBot(nameOrId: string): BotAgent | null {
		return this.botManager.removeBot(nameOrId);
	}

	clearBots(faction?: BotFaction): number {
		return this.botManager.clearBots(faction);
	}

	listBots(): BotAgent[] {
		return this.botManager.listBots();
	}

	getSceneCommands(): CommandDefinition[] {
		return [];
	}

	getSceneSummary(): string {
		const stats = this.mapRenderer.getStats();
		return [
			`scene=${this.sceneId} (${this.map.name} · ${this.map.mode})`,
			`objects=${this.map.objects.length} chunks=${stats.chunkCount} gridCells=${stats.gridCells} bots=${this.botManager.listBots().length}`,
			formatWorldRules(this.rules)
		].join('\n');
	}

	dispose() {
		commandBus.unregisterActiveScene(this.sceneId);
		appState.resetCombatHud();
		appState.mountedVehicle = 'none';
		cancelAnimationFrame(this.rafId);
		this.unsubThrow();
		this.container.removeEventListener('mousedown', this.onMouseDown);
		this.container.removeEventListener('mousemove', this.onMouseMove);
		this.container.removeEventListener('wheel', this.onWheel);
		this.container.removeEventListener('contextmenu', this.onContextMenu);
		window.removeEventListener('mousemove', this.onWindowMouseMove);
		window.removeEventListener('mouseup', this.onMouseUp);
		window.removeEventListener('keydown', this.onKeyDown);
		document.removeEventListener('visibilitychange', this.onVisibilityChange);
		this.resizeObserver.disconnect();
		this.controls.dispose();
		this.vehicles.dispose();
		this.spawner.dispose();
		this.remoteAvatars.dispose();
		this.mapRenderer.dispose();
		for (const d of this.discs.values()) this.removeDisc(d);
		this.discs.clear();
		for (const n of this.mapEnergyNodes) {
			this.scene.remove(n.mesh);
			n.mat.dispose();
		}
		this.mapEnergyNodes = [];
		this.energyNodeGeo.dispose();
		this.discGeo.dispose();
		this.coreGeo.dispose();
		this.bladeGeo.dispose();
		this.handMat.dispose();
		this.previewGeo.dispose();
		this.previewMat.dispose();
		this.ghostUnitGeo.dispose();
		this.ghostUnitEdgesGeo.dispose();
		this.ghostFillMat.dispose();
		this.ghostLineMat.dispose();
		for (const sp of this.sparks) sp.mat.dispose();
		for (const d of this.borderDisposables) d.dispose();
		this.disposeContextListeners?.();
		disposeWebGLRenderer(this.renderer);
		this.renderer.domElement.remove();
	}
}
