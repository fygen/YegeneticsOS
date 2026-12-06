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
import { FACTION_COLORS, SKILL_KITS, type BotSpawnSpec } from '$lib/engine/ActorSkillKit';
import { AiBotManager, type BotAgent, type BotInteractableNode } from '$lib/engine/AiBotManager';
import {
	computeFaceSnapPlacement,
	extractRegionPrefab,
	generateDragFillLine,
	stampRegionPrefab,
	type BlockFootprint,
	type PrefabBlock
} from '$lib/engine/BuilderMath';
import { ChunkedMapRenderer } from '$lib/engine/ChunkedMapRenderer';
import { controlBindings } from '$lib/engine/ControlBindings';
import { CyberDaemonSystem } from '$lib/engine/CyberDaemonSystem';
import { DynamicSpawner, type DynamicPropKind } from '$lib/engine/DynamicSpawner';
import { EcosystemPropSystem } from '$lib/engine/EcosystemPropSystem';
import { applyMapLiveOp, canPeerApplyLiveOp, type MapLiveOp } from '$lib/engine/MapLiveSync';
import { NeonTrailSystem } from '$lib/engine/NeonTrailSystem';
import { PacketWeatherSystem } from '$lib/engine/PacketWeatherSystem';
import { ProceduralChunkManager } from '$lib/engine/ProceduralChunkManager';
import { PurgeCollapseEngine } from '$lib/engine/PurgeCollapseEngine';
import {
	buildTeleporterLinks,
	getDisplayTeleporterTag,
	getNextAutoTeleporterTag,
	parseTeleporterTag,
	resolveTeleporterDestination
} from '$lib/engine/TeleporterGraph';
import type { CommandDefinition } from '$lib/engine/CommandBus';
import { commandBus } from '$lib/engine/commandRegistry';
import type { SceneRuntime, SpawnEntityOptions, SpawnEntityResult } from '$lib/engine/SceneRuntime';
import { PulseCycleManager, type VehicleHudState } from '$lib/engine/VehicleSystem';
import {
	MAX_MAP_BOTS,
	MAX_MAP_OBJECTS,
	type MapEnergyNodeDef,
	type MapInteractableDef,
	type MapObjectDef,
	type MapObjectKind,
	type MapSpawnPointDef,
	type MapVehicleDef,
	type WorldMapSchema
} from '$lib/engine/WorldMapSchema';
import { createWorldRules, formatWorldRules, getRuleTags, type WorldRuleConfig } from '$lib/engine/WorldRules';
import { networkManager } from '$lib/net/NetworkManager';
import { appState } from '$lib/stores/appState.svelte';
import { ControlsManager, type BoxObstacle } from '$lib/three/ControlsManager';
import { GliderRig } from '$lib/three/GliderRig';
import { RemoteAvatarManager } from '$lib/three/RemoteAvatarManager';
import { createSafeWebGLRenderer, disposeWebGLRenderer } from '$lib/three/webgl';
import type {
	BotFaction,
	DaemonClass,
	DiscThrowEvent,
	GravityMode,
	MapBlockBehavior,
	PacketWeatherState,
	PerfTelemetry,
	PurgeCollapseStyle,
	PurgeVariant,
	QualityLevel,
	SkillKitId,
	SpawnableEntityKind,
	SwingStyle,
	WorldPresetId
} from '$lib/types';

export type BuilderToolKind =
	| MapObjectKind
	| 'cycle'
	| 'copter'
	| 'energy-node'
	| 'bot'
	| 'player-spawn'
	| 'teleporter'
	| 'checkpoint'
	| 'finish';

export const BUILDER_TOOL_ORDER: BuilderToolKind[] = [
	'cube',
	'pillar',
	'wall',
	'platform',
	'ramp',
	'slope',
	'jump-pad',
	'cycle',
	'copter',
	'energy-node',
	'bot',
	'player-spawn',
	'teleporter',
	'checkpoint',
	'finish',
	'gc-tree',
	'firewall-bldg',
	'data-bus',
	'ping-beacon',
	'pcb-trace',
	'null-unit',
	'cache-bench'
];

export const BUILDER_NEON_PALETTE = [
	'#00f0ff',
	'#00ff9d',
	'#ffe600',
	'#ff9e00',
	'#b44cff',
	'#ff3366'
];

export type RegionSelectMode = 'off' | 'cornerA' | 'cornerB' | 'stamp';

export interface BuilderHudState {
	buildMode: boolean;
	skyCamera: boolean;
	skyHeight: number;
	tool: BuilderToolKind;
	rotationDeg: number;
	gridStep: 1 | 2;
	layerLockEnabled: boolean;
	layerLockY: number;
	dragFillEnabled: boolean;
	brushSize: { sx: number; sy: number; sz: number };
	brushColor: string;
	botFaction: BotFaction;
	botKit: SkillKitId;
	botImmortal: boolean;
	regionMode: RegionSelectMode;
	regionCount: number;
	copiedCount: number;
	hasHoverTarget: boolean;
	hoverLabel: string;
	objectCount: number;
	maxObjects: number;
	playerSpawnCount: number;
	botCount: number;
	canUndo: boolean;
	canRedo: boolean;
	ghostPos: { x: number; y: number; z: number };
	mapName: string;
	mapMode: WorldMapSchema['mode'];
	mapHalfSize: number;
	rules: WorldRuleConfig;
	themeColor: string;
	charging: boolean;
	chargeStyle: SwingStyle;
	chargePct: number;
	discReady: boolean;
	raceActive: boolean;
	raceElapsedSec: number;
	checkpointsPassed: number;
	totalCheckpoints: number;
	hasFinish: boolean;
	bestRaceSec: number | null;
	isHost: boolean;
	allowGuestBuild: boolean;
	gliding: boolean;
	blockBehavior: MapBlockBehavior;
	blockMoveAxis: 'x' | 'y' | 'z';
	teleporterTagMode: 'auto' | 'manual';
	teleporterGroup: string;
	teleporterSide: 'A' | 'B';
	nextAutoTeleporterTag: string;
	infiniteWorld: boolean;
	weatherState: PacketWeatherState;
	daemonClass: DaemonClass | 'none';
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

interface HoveredTarget {
	category: 'object' | 'procedural' | 'vehicle' | 'energy' | 'bot' | 'player-spawn' | 'interactable';
	index: number;
	proceduralId?: string;
	footprint: BlockFootprint;
	faceNormal: { x: number; y: number; z: number };
	label: string;
}

const DEFAULT_TOOL_SPECS: Record<BuilderToolKind, { sx: number; sy: number; sz: number; color: string }> = {
	cube: { sx: 2, sy: 2, sz: 2, color: '#00f0ff' },
	pillar: { sx: 2, sy: 6, sz: 2, color: '#ff9e00' },
	wall: { sx: 4, sy: 4, sz: 1, color: '#00d8ff' },
	platform: { sx: 6, sy: 1, sz: 6, color: '#b44cff' },
	ramp: { sx: 4, sy: 3, sz: 6, color: '#00ff9d' },
	slope: { sx: 4, sy: 4, sz: 8, color: '#ffe600' },
	'jump-pad': { sx: 2, sy: 0.3, sz: 2, color: '#ff3366' },
	cycle: { sx: 1.4, sy: 1.3, sz: 2.5, color: '#00f0ff' },
	copter: { sx: 2.2, sy: 1.8, sz: 3.4, color: '#00f0ff' },
	'energy-node': { sx: 1.2, sy: 1.2, sz: 1.2, color: '#00ff9d' },
	bot: { sx: 1.2, sy: 2.0, sz: 1.2, color: '#ff3355' },
	'player-spawn': { sx: 2.0, sy: 0.5, sz: 2.0, color: '#00f0ff' },
	teleporter: { sx: 2.2, sy: 0.6, sz: 2.2, color: '#00f0ff' },
	checkpoint: { sx: 4.0, sy: 3.4, sz: 1.0, color: '#ffe600' },
	finish: { sx: 5.0, sy: 4.0, sz: 1.2, color: '#00ff9d' },
	'gc-tree': { sx: 3.6, sy: 7.2, sz: 3.6, color: '#00f0ff' },
	'firewall-bldg': { sx: 9.0, sy: 6.5, sz: 9.0, color: '#00d8ff' },
	'data-bus': { sx: 2.6, sy: 0.24, sz: 16.0, color: '#00ff9d' },
	'ping-beacon': { sx: 1.6, sy: 8.5, sz: 1.6, color: '#ffe600' },
	'pcb-trace': { sx: 3.2, sy: 0.12, sz: 16.0, color: '#00f0ff' },
	'null-unit': { sx: 2.0, sy: 2.2, sz: 2.0, color: '#b44cff' },
	'cache-bench': { sx: 4.5, sy: 0.65, sz: 4.5, color: '#00ff9d' }
};

const TRAIL_POINTS = 18;
const MAX_HISTORY = 40;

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
	private chunkManager = new ProceduralChunkManager();
	private ecosystemSystem: EcosystemPropSystem;
	private weatherSystem: PacketWeatherSystem;
	private daemonSystem: CyberDaemonSystem;
	private vehicles: PulseCycleManager;
	private trailSystem: NeonTrailSystem;
	private purgeEngine: PurgeCollapseEngine;
	private spawner: DynamicSpawner;
	private botManager = new AiBotManager();
	private remoteAvatars: RemoteAvatarManager;

	private map: WorldMapSchema;
	private rules: WorldRuleConfig;
	private gravityMode: GravityMode = 'normal';
	private speedMul = 1;
	private jumpMul = 1;

	private floorMesh: THREE.Mesh | null = null;
	private floorMat: THREE.ShaderMaterial | null = null;
	private borderWallEdges: THREE.LineSegments | null = null;
	private floorDisposables: Array<{ dispose: () => void }> = [];
	private coreDisposables: Array<{ dispose: () => void }> = [];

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

	// Visual markers for spawns, bots (build mode), teleporters, checkpoints & finish
	private builderMarkersGroup = new THREE.Group();
	private interactableVisualGroup = new THREE.Group();
	private markerDisposables: Array<{ dispose: () => void }> = [];

	// Lightweight invisible 3D pick meshes for exact 3D hover highlight, face-snap & delete
	private pickGroup = new THREE.Group();
	private pickBoxGeo = new THREE.BoxGeometry(1, 1, 1);
	private pickMat = new THREE.MeshBasicMaterial({ visible: false });
	private hoveredTarget: HoveredTarget | null = null;
	private hoverWireMesh: THREE.LineSegments;
	private hoverWireGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
	private hoverWireMat = new THREE.LineBasicMaterial({ color: '#ff2a55' });

	// Teleporter & Race Checkpoint state
	private teleportCooldown = 0;
	private teleporterRrState = new Map<string, number>();
	private teleporterTagMode: 'auto' | 'manual' = 'auto';
	private teleporterGroup = '1';
	private teleporterSide: 'A' | 'B' = 'A';
	private raceActive = false;
	private raceElapsedSec = 0;
	private passedCheckpoints = new Set<string>();
	private lastCheckpointSpawn: MapSpawnPointDef | null = null;
	private bestRaceSec: number | null = null;
	private purgeSeed = Math.floor(Date.now() % 1000000);
	private blockBehavior: MapBlockBehavior = 'static';
	private blockMoveAxis: 'x' | 'y' | 'z' = 'x';
	private skyTouchMoved = 0;
	private skyTouchStart = { x: 0, y: 0 };
	private hoveredDaemonLabel: string | null = null;
	private weatherHudLabel: string | null = null;
	private weatherShielded = false;
	private weatherManualActive = false;
	private lastUserMoveVec = new THREE.Vector3(0, 1.75, 0);

	// Builder State & Pro Settings
	private buildMode: boolean;
	private skyCamera = false;
	private skyX = 0;
	private skyZ = 0;
	private skyHeight = 32;
	private currentTool: BuilderToolKind = 'cube';
	private toolSizes: Record<BuilderToolKind, { sx: number; sy: number; sz: number }>;
	private toolColors: Record<BuilderToolKind, string>;
	private rotationDeg = 0;
	private gridStep: 1 | 2 = 2;
	private layerLockEnabled = false;
	private layerLockY = 0;
	private dragFillEnabled = false;
	private dragFillStart: { x: number; y: number; z: number } | null = null;
	private dragPreviewGroup = new THREE.Group();
	private dragPreviewGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
	private dragPreviewMat = new THREE.LineBasicMaterial({ color: '#00ff9d' });

	// Bot Builder Configuration
	private botFaction: BotFaction = 'friendly';
	private botKit: SkillKitId = 'disc';
	private botImmortal = false;
	private daemonClass: DaemonClass | 'none' = 'none';

	// 3D Region Copy / Rotate / Stamp
	private regionMode: RegionSelectMode = 'off';
	private regionCornerA: { x: number; y: number; z: number } | null = null;
	private regionCornerB: { x: number; y: number; z: number } | null = null;
	private regionSelectionWire: THREE.LineSegments;
	private regionWireMat = new THREE.LineBasicMaterial({ color: '#ffe600' });
	private copiedPrefab: PrefabBlock[] = [];
	private regionStampRotDeg = 0;
	private stampPreviewGroup = new THREE.Group();
	private stampPreviewMat = new THREE.LineBasicMaterial({ color: '#00f0ff' });

	private ghostPos = new THREE.Vector3(0, 0, 0);
	private ghostGroup = new THREE.Group();
	private ghostWire: THREE.LineSegments;
	private ghostFillMat: THREE.MeshBasicMaterial;
	private ghostLineMat: THREE.LineBasicMaterial;
	private ghostUnitGeo = new THREE.BoxGeometry(1, 1, 1);
	private ghostUnitEdgesGeo = new THREE.EdgesGeometry(this.ghostUnitGeo);

	// Full snapshot Undo / Redo stacks
	private undoStack: WorldMapSchema[] = [];
	private redoStack: WorldMapSchema[] = [];

	// Raycaster & Ground Plane
	private readonly raycaster = new THREE.Raycaster();
	private readonly ndc = new THREE.Vector2();
	private readonly centerNdc = new THREE.Vector2(0, 0);
	private readonly targetPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
	private readonly rayHit = new THREE.Vector3();
	private readonly _hitNormal = new THREE.Vector3();
	private readonly _cursorCoords = { clientX: 0, clientY: 0, active: false };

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
	private unsubMapOp: () => void;
	private unsubMapReq: () => void;
	private unsubTrail: () => void;
	private unsubPurge: () => void;
	private unsubParry: () => void;
	private unsubHit: () => void;
	private unsubClash: () => void;
	private gliderRig = new GliderRig(appState.netColor || '#00f0ff');
	private isHost: boolean;
	private allowGuestBuild = false;
	private mapRev = 0;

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
		options?: { startInBuilder?: boolean; quality?: QualityLevel; isTouch?: boolean; isHost?: boolean }
	) {
		this.container = container;
		this.callbacks = callbacks;
		this.qualityMode = options?.quality ?? 'auto';
		this.isTouch = options?.isTouch ?? false;
		this.buildMode = options?.startInBuilder ?? true;
		this.isHost = options?.isHost ?? true;
		appState.customCoopBuild = this.allowGuestBuild;

		this.toolSizes = Object.fromEntries(
			BUILDER_TOOL_ORDER.map((k) => [k, { sx: DEFAULT_TOOL_SPECS[k].sx, sy: DEFAULT_TOOL_SPECS[k].sy, sz: DEFAULT_TOOL_SPECS[k].sz }])
		) as unknown as Record<BuilderToolKind, { sx: number; sy: number; sz: number }>;
		this.toolColors = Object.fromEntries(
			BUILDER_TOOL_ORDER.map((k) => [k, DEFAULT_TOOL_SPECS[k].color])
		) as Record<BuilderToolKind, string>;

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
		this.camera = new THREE.PerspectiveCamera(68, width / height, 0.1, 240);
		this.scene.add(this.camera);
		this.camera.add(this.gliderRig.group);
		this.scene.add(this.mapRenderer.group);
		this.scene.add(this.builderMarkersGroup);
		this.scene.add(this.interactableVisualGroup);
		this.scene.add(this.pickGroup);
		this.scene.add(this.dragPreviewGroup);
		this.scene.add(this.stampPreviewGroup);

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

		this.setupFloorAndBorder();

		this.controls = new ControlsManager(this.camera, container, {
			onInteract: () => {
				if (this.buildMode) {
					this.handlePrimaryBuildAction();
					return;
				}
				if (this.buildMode) {
					if (this.hoveredTarget?.category === 'interactable') {
						const ia = this.map.interactables?.[this.hoveredTarget.index];
						if (ia?.t === 'teleporter') {
							this.cycleHoveredTeleporterTag();
							return;
						}
					}
					return;
				}
				const dPing = this.daemonSystem?.pingHovered();
				if (dPing?.ok && dPing.message) {
					soundEngine.playEnergyPickup();
					appState.showToast(dPing.message, 3400);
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
			onGlideChange: (gliding) => {
				appState.gliding = gliding;
			},
			consumeGlideEnergy: (amt) => appState.hasInfiniteEnergy() || appState.consumeEnergy(amt),
			isPaused: () => appState.isInputBlocked() || this.callbacks.isModalOpen() || (this.buildMode && this.skyCamera)
		});
		this.controls.setFlyMode(this.buildMode);
		this.controls.setBounds(
			this.map.bounds.minX + 0.8,
			this.map.bounds.maxX - 0.8,
			this.map.bounds.minZ + 0.8,
			this.map.bounds.maxZ - 0.8
		);
		const startSpawn = this.pickPlaySpawn(false);
		this.controls.setPose(
			startSpawn.x,
			this.buildMode ? Math.max(3.5, startSpawn.y + 3.5) : Math.max(1.75, startSpawn.y + 1.75),
			startSpawn.z,
			startSpawn.ry ?? 0,
			-0.05
		);

		this.vehicles = new PulseCycleManager(this.scene);
		this.trailSystem = new NeonTrailSystem(this.scene);
		this.purgeEngine = new PurgeCollapseEngine(this.scene, this.map, this.rules, this.purgeSeed);
		this.spawner = new DynamicSpawner(this.scene);
		this.ecosystemSystem = new EcosystemPropSystem(this.scene);
		this.weatherSystem = new PacketWeatherSystem(this.scene, true);
		this.daemonSystem = new CyberDaemonSystem(this.scene);
		this.scene.add(this.chunkManager.group);
		this.remoteAvatars = new RemoteAvatarManager(this.scene);

		// Hover Target Red Wireframe
		this.hoverWireMesh = new THREE.LineSegments(this.hoverWireGeo, this.hoverWireMat);
		this.hoverWireMesh.visible = false;
		this.scene.add(this.hoverWireMesh);

		// Region Yellow Selection Wireframe
		this.regionSelectionWire = new THREE.LineSegments(this.hoverWireGeo, this.regionWireMat);
		this.regionSelectionWire.visible = false;
		this.scene.add(this.regionSelectionWire);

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
		this.coreDisposables.push(handCoreMat, sparkGeo);

		this.rebuildFromSchema();

		this.unsubThrow = networkManager.onThrow((ev) => {
			if (ev.scene === 'custom') this.spawnCustomDisc(ev);
		});
		this.unsubMapOp = networkManager.onMapOp((pkt) => {
			const senderIsHost = !this.isHost;
			if (
				!canPeerApplyLiveOp({
					isHost: this.isHost,
					allowGuestBuild: this.allowGuestBuild,
					isSenderHost: senderIsHost,
					op: pkt.payload.op
				})
			) {
				return;
			}
			if ((pkt.payload.op === 'add-obj' || pkt.payload.op === 'del-obj') && pkt.mapId !== this.map.id) {
				return;
			}
			const res = applyMapLiveOp(this.map, pkt.payload);
			if (res.coopBuildChanged !== undefined) {
				this.allowGuestBuild = res.coopBuildChanged;
				appState.customCoopBuild = this.allowGuestBuild;
				if (!this.allowGuestBuild && !this.isHost && this.buildMode) {
					this.setBuildMode(false);
				} else {
					this.emitBuilderHud(true);
				}
			}
			if (res.changed) {
				this.map = this.cloneMap(res.map);
				this.rebuildFromSchema();
				this.emitBuilderHud(true);
			}
		});
		this.unsubMapReq = networkManager.onMapSyncRequest(() => {
			if (!this.isHost) return;
			networkManager.broadcastCustomMap(this.getMapSnapshot(), false);
			if (this.allowGuestBuild) {
				this.emitLiveOp({ op: 'coop-perm', allowGuestBuild: true });
			}
		});
		if (!this.isHost) {
			networkManager.requestActiveMapSync();
		} else if (this.rules.purge) {
			networkManager.broadcastPurgeSync({
				sceneId: this.sceneId,
				seed: this.purgeSeed,
				variant: this.rules.purgeVariant,
				collapseStyle: this.rules.purgeCollapseStyle,
				endless: this.rules.purgeEndless,
				hardcore: this.rules.purgeHardcore,
				startedAt: Date.now()
			});
		}
		this.unsubTrail = networkManager.onTrailSegment((pkt) => {
			if (pkt.scene === 'custom') {
				this.trailSystem.addRemoteSegment(pkt);
			}
		});
		this.unsubPurge = networkManager.onPurgeSync((pkt) => {
			if (this.isHost) return;
			this.purgeSeed = pkt.seed;
			this.rules.purge = true;
			this.rules.purgeVariant = pkt.variant;
			this.rules.purgeCollapseStyle = pkt.collapseStyle;
			this.rules.purgeEndless = pkt.endless;
			this.rules.purgeHardcore = pkt.hardcore;
			this.purgeEngine.syncToMap(this.map, this.rules, pkt.seed);
			if (!this.buildMode) {
				this.mapRenderer.build(this.map, {
					excludeIndices: this.purgeEngine.getDissolvedIndices(),
					skipDynamicBehaviors: true
				});
				this.syncObstacles();
			}
			this.emitCombatHud(true);
		});
		this.unsubParry = networkManager.onParry((ev) => {
			soundEngine.playParryDeflect();
			this.emitSparks(new THREE.Vector3(ev.px, ev.py, ev.pz), ev.ownerColor, 10);
		});
		this.unsubHit = networkManager.onHit((ev) => {
			if (ev.attackerId === networkManager.getLocalId()) {
				this.score += 1;
				this.combo += 1;
				appState.addCredits(25);
				appState.recordElimination();
				if (this.rules.trails) appState.recordMotoWin();
				soundEngine.playGoal(true);
				this.emitCombatHud(true);
			}
		});
		this.unsubClash = networkManager.onClash((ev) => {
			soundEngine.playDiscClash();
			this.emitSparks(new THREE.Vector3(ev.x, ev.y, ev.z), '#ffffff', 12);
		});

		this.container.addEventListener('mousedown', this.onMouseDown);
		this.container.addEventListener('mousemove', this.onMouseMove);
		this.container.addEventListener('wheel', this.onWheel, { passive: false });
		this.container.addEventListener('contextmenu', this.onContextMenu);
		this.container.addEventListener('touchstart', this.onSkyTouchStart, { passive: true });
		this.container.addEventListener('touchmove', this.onSkyTouchMove, { passive: true });
		this.container.addEventListener('touchend', this.onSkyTouchEnd, { passive: true });
		window.addEventListener('mousemove', this.onWindowMouseMove);
		window.addEventListener('mouseup', this.onMouseUp);
		window.addEventListener('keydown', this.onKeyDown);
		document.addEventListener('visibilitychange', this.onVisibilityChange);

		this.resizeObserver = new ResizeObserver(() => this.handleResize());
		this.resizeObserver.observe(container);

		commandBus.registerActiveScene(this);
		appState.registerSceneRuleHandler((patch) => this.applyRules(patch));
		this.controls.setInfiniteBounds(Boolean(this.map.infinite));
		this.startLoop();
		this.emitBuilderHud(true);
		this.emitCombatHud(true);
		this.emitVehicleHud(0, false, true);
	}

	private cloneMap(m: WorldMapSchema): WorldMapSchema {
		return JSON.parse(JSON.stringify(m)) as WorldMapSchema;
	}

	private pushUndoSnapshot() {
		this.undoStack.push(this.cloneMap(this.map));
		if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
		this.redoStack.length = 0;
	}

	private setupFloorAndBorder() {
		if (this.floorMesh) {
			this.scene.remove(this.floorMesh);
			this.floorMesh = null;
		}
		if (this.borderWallEdges) {
			this.scene.remove(this.borderWallEdges);
			this.borderWallEdges = null;
		}
		for (const d of this.floorDisposables) d.dispose();
		this.floorDisposables = [];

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
					float fade = exp(-dist * 0.015);
					vec3 col = mix(uBgColor, uGridColor * 0.38, line * fade);
					gl_FragColor = vec4(col, 1.0);
				}
			`
		});
		this.floorMat = floorMat;
		this.floorMesh = new THREE.Mesh(floorGeo, floorMat);
		this.floorMesh.rotation.x = -Math.PI / 2;
		this.floorMesh.position.set(cx, 0, cz);
		this.scene.add(this.floorMesh);

		const borderGeo = new THREE.BoxGeometry(sizeX, 3.2, sizeZ);
		const borderEdges = new THREE.EdgesGeometry(borderGeo);
		const borderMat = new THREE.LineBasicMaterial({
			color: this.map.theme || '#00f0ff',
			transparent: true,
			opacity: 0.45
		});
		this.borderWallEdges = new THREE.LineSegments(borderEdges, borderMat);
		this.borderWallEdges.position.set(cx, 1.6, cz);
		this.borderWallEdges.visible = !this.map.infinite;
		this.scene.add(this.borderWallEdges);

		this.floorDisposables.push(floorGeo, floorMat, borderGeo, borderEdges, borderMat);
	}

	private clearGroups() {
		this.pickGroup.clear();
		this.builderMarkersGroup.clear();
		this.interactableVisualGroup.clear();
		for (const d of this.markerDisposables) d.dispose();
		this.markerDisposables = [];
	}

	private addPickBox(
		category: HoveredTarget['category'],
		index: number,
		footprint: BlockFootprint,
		label: string
	) {
		const m = new THREE.Mesh(this.pickBoxGeo, this.pickMat);
		m.position.set(footprint.x, footprint.y + footprint.sy * 0.5, footprint.z);
		m.scale.set(footprint.sx, footprint.sy, footprint.sz);
		m.rotation.y = footprint.ry ?? 0;
		m.userData = { category, index, footprint, label };
		this.pickGroup.add(m);
	}

	private rebuildFromSchema() {
		this.mapRenderer.build(this.map, {
			excludeIndices: this.buildMode ? undefined : this.purgeEngine?.getDissolvedIndices(),
			skipDynamicBehaviors: !this.buildMode
		});
		const infEnabled = Boolean(this.map.infinite);
		this.controls.setInfiniteBounds(infEnabled);
		if (this.borderWallEdges) this.borderWallEdges.visible = !infEnabled;
		this.chunkManager.configure({
			enabled: infEnabled,
			seed: this.map.seed ?? 2027,
			biome: this.map.biome ?? 'cyber-city',
			removedIds: this.map.removedProceduralIds
		});
		if (infEnabled) {
			const curP = this.getPlayerPosition();
			this.chunkManager.updateCenter(curP.x, curP.z, true);
		}
		const combinedObjects = infEnabled
			? [...this.map.objects, ...this.chunkManager.getLoadedObjects()]
			: this.map.objects;
		this.ecosystemSystem.syncObjects(combinedObjects);
		this.clearGroups();

		// Pick boxes for all structural objects
		for (let i = 0; i < this.map.objects.length; i++) {
			const o = this.map.objects[i];
			this.addPickBox(
				'object',
				i,
				{ x: o.x, y: o.y, z: o.z, sx: o.sx, sy: o.sy, sz: o.sz, ry: o.ry ?? 0 },
				`${o.t.toUpperCase()} (${o.sx}×${o.sy}×${o.sz})`
			);
		}
		if (infEnabled) {
			const procObjs = this.chunkManager.getLoadedObjects();
			for (let i = 0; i < procObjs.length; i++) {
				const po = procObjs[i];
				const m = new THREE.Mesh(this.pickBoxGeo, this.pickMat);
				m.position.set(po.x, po.y + po.sy * 0.5, po.z);
				m.scale.set(po.sx, po.sy, po.sz);
				m.rotation.y = po.ry ?? 0;
				m.userData = {
					category: 'procedural',
					index: i,
					proceduralId: po.id,
					footprint: { x: po.x, y: po.y, z: po.z, sx: po.sx, sy: po.sy, sz: po.sz, ry: po.ry ?? 0 },
					label: `CHUNK ${po.t.toUpperCase()}`
				};
				this.pickGroup.add(m);
			}
		}

		// Vehicles + pick boxes
		this.vehicles.clearAll();
		const vehicles = this.map.vehicles ?? [];
		for (let i = 0; i < vehicles.length; i++) {
			const v = vehicles[i];
			const col = v.c ?? this.map.theme ?? '#00f0ff';
			if (v.t === 'copter') {
				this.vehicles.spawnCopter(v.x, v.y, v.z, v.ry ?? 0, col);
				this.addPickBox(
					'vehicle',
					i,
					{ x: v.x, y: v.y, z: v.z, sx: 2.2, sy: 1.8, sz: 3.4, ry: v.ry ?? 0 },
					'NEOCOPTER'
				);
			} else {
				this.vehicles.spawnCycle(v.x, v.y, v.z, v.ry ?? 0, col);
				this.addPickBox(
					'vehicle',
					i,
					{ x: v.x, y: v.y, z: v.z, sx: 1.4, sy: 1.3, sz: 2.5, ry: v.ry ?? 0 },
					'NEON MOTOR'
				);
			}
		}

		// Energy nodes + pick boxes
		for (const n of this.mapEnergyNodes) {
			this.scene.remove(n.mesh);
			n.mat.dispose();
		}
		this.mapEnergyNodes = [];
		const nodes = this.map.energyNodes ?? [];
		for (let i = 0; i < nodes.length; i++) {
			const def = nodes[i];
			const mat = new THREE.MeshBasicMaterial({ color: '#00ff9d', wireframe: true });
			const mesh = new THREE.Mesh(this.energyNodeGeo, mat);
			const ny = Math.max(0.9, def.y);
			mesh.position.set(def.x, ny, def.z);
			this.scene.add(mesh);
			this.mapEnergyNodes.push({ def, mesh, mat, cooldown: 0 });
			this.addPickBox(
				'energy',
				i,
				{ x: def.x, y: Math.max(0, ny - 0.6), z: def.z, sx: 1.2, sy: 1.2, sz: 1.2 },
				'ENERGY NODE'
			);
		}

		// AI Bots & Event-Driven Daemons + Build-mode visual spawn pads
		this.botManager.clearBots();
		this.daemonSystem.clearDaemons();
		const bots = this.map.bots ?? [];
		const padGeo = new THREE.CylinderGeometry(0.65, 0.72, 0.14, 12);
		const bodyHoloGeo = new THREE.CylinderGeometry(0.28, 0.34, 1.5, 6);
		this.markerDisposables.push(padGeo, bodyHoloGeo);
		let spawnedDaemonsCount = 0;
		for (let i = 0; i < bots.length; i++) {
			const b = bots[i];
			const bx = b.x ?? 0;
			const by = b.y ?? 0;
			const bz = b.z ?? -8;
			const col = b.color || FACTION_COLORS[b.faction ?? 'enemy'];
			if (b.daemonClass) {
				this.daemonSystem.spawnDaemon(b.daemonClass, bx, by, bz);
				spawnedDaemonsCount += 1;
			} else {
				this.botManager.spawnBot(b);
			}

			if (this.buildMode) {
				const mat = new THREE.MeshBasicMaterial({ color: col, wireframe: true });
				const pad = new THREE.Mesh(padGeo, mat);
				pad.position.set(bx, by + 0.08, bz);
				const holo = new THREE.Mesh(bodyHoloGeo, mat);
				holo.position.set(bx, by + 0.9, bz);
				this.builderMarkersGroup.add(pad, holo);
				this.markerDisposables.push(mat);
			}
			this.addPickBox(
				'bot',
				i,
				{ x: bx, y: by, z: bz, sx: 1.3, sy: 1.9, sz: 1.3 },
				`${b.daemonClass ? `DAEMON ${b.daemonClass.toUpperCase()}` : `BOT ${b.name || i + 1} [${(b.faction || 'enemy').toUpperCase()}]`}`
			);
		}
		if (!this.buildMode && spawnedDaemonsCount === 0 && (this.map.infinite || this.map.biome === 'cyber-city')) {
			this.daemonSystem.spawnDaemon('crawler-guide', 4, 1.6, 4);
			this.daemonSystem.spawnDaemon('garbage-collector', -6, 0, 2);
			this.daemonSystem.spawnDaemon('firewall-guard', -9, 0, -6);
			this.daemonSystem.spawnDaemon('data-runner', 8, 0, -4);
			this.daemonSystem.spawnDaemon('cron-swarm', 0, 2.2, -8);
		}

		// Player Spawns (Build-mode cyan holo pads + facing arrow)
		const spawns = this.map.playerSpawns ?? [];
		const spawnBaseGeo = new THREE.RingGeometry(0.5, 0.85, 6);
		const arrowGeo = new THREE.ConeGeometry(0.26, 0.6, 4);
		this.markerDisposables.push(spawnBaseGeo, arrowGeo);
		for (let i = 0; i < spawns.length; i++) {
			const sp = spawns[i];
			if (this.buildMode) {
				const spMat = new THREE.MeshBasicMaterial({ color: '#00f0ff', side: THREE.DoubleSide });
				const ring = new THREE.Mesh(spawnBaseGeo, spMat);
				ring.rotation.x = -Math.PI / 2;
				ring.position.set(sp.x, sp.y + 0.06, sp.z);
				const arrow = new THREE.Mesh(arrowGeo, spMat);
				arrow.rotation.x = -Math.PI / 2;
				arrow.rotation.z = sp.ry ?? 0;
				arrow.position.set(
					sp.x - Math.sin(sp.ry ?? 0) * 0.75,
					sp.y + 0.35,
					sp.z - Math.cos(sp.ry ?? 0) * 0.75
				);
				this.builderMarkersGroup.add(ring, arrow);
				this.markerDisposables.push(spMat);
			}
			this.addPickBox(
				'player-spawn',
				i,
				{ x: sp.x, y: sp.y, z: sp.z, sx: 1.8, sy: 0.7, sz: 1.8, ry: sp.ry ?? 0 },
				`PLAYER SPAWN #${i + 1}`
			);
		}

		// Interactables: Teleporter / Checkpoint / Finish visuals (visible in Build & Play)
		const interactables = this.map.interactables ?? [];
		const tpRingGeo = new THREE.TorusGeometry(0.9, 0.11, 8, 22);
		const gatePillarGeo = new THREE.BoxGeometry(0.22, 3.2, 0.22);
		const gateTopGeo = new THREE.BoxGeometry(4.2, 0.24, 0.24);
		this.markerDisposables.push(tpRingGeo, gatePillarGeo, gateTopGeo);

		for (let i = 0; i < interactables.length; i++) {
			const ia = interactables[i];
			if (ia.t === 'teleporter') {
				const tpColor = ia.color || '#00f0ff';
				const mat = new THREE.MeshBasicMaterial({ color: tpColor });
				const ring = new THREE.Mesh(tpRingGeo, mat);
				ring.rotation.x = Math.PI / 2;
				ring.position.set(ia.x, ia.y + 0.16, ia.z);
				const halo = new THREE.Mesh(tpRingGeo, mat);
				halo.position.set(ia.x, ia.y + 1.15, ia.z);
				const dispTag = getDisplayTeleporterTag(ia, interactables);
				const sprite = this.createTagSprite(dispTag, tpColor);
				sprite.position.set(ia.x, ia.y + 2.55, ia.z);
				this.interactableVisualGroup.add(ring, halo, sprite);
				this.markerDisposables.push(mat);
				this.addPickBox(
					'interactable',
					i,
					{ x: ia.x, y: ia.y, z: ia.z, sx: 2.0, sy: 2.0, sz: 2.0 },
					`TELEPORTER ${dispTag} (${ia.pairId || '1A'})`
				);
			} else if (ia.t === 'checkpoint' || ia.t === 'finish') {
				const col = ia.t === 'finish' ? '#00ff9d' : '#ffe600';
				const mat = new THREE.MeshBasicMaterial({ color: col });
				const g = new THREE.Group();
				g.position.set(ia.x, ia.y, ia.z);
				const leftP = new THREE.Mesh(gatePillarGeo, mat);
				leftP.position.set(-2.0, 1.6, 0);
				const rightP = new THREE.Mesh(gatePillarGeo, mat);
				rightP.position.set(2.0, 1.6, 0);
				const topBar = new THREE.Mesh(gateTopGeo, mat);
				topBar.position.set(0, 3.25, 0);
				g.add(leftP, rightP, topBar);
				this.interactableVisualGroup.add(g);
				this.markerDisposables.push(mat);
				this.addPickBox(
					'interactable',
					i,
					{ x: ia.x, y: ia.y, z: ia.z, sx: 4.2, sy: 3.3, sz: 1.0 },
					ia.t === 'finish' ? 'RACE FINISH' : `CHECKPOINT #${ia.order ?? 1}`
				);
			}
		}

		// Build-mode directional curved arcs visualizing every Teleporter exit link
		if (this.buildMode) {
			const links = buildTeleporterLinks(interactables);
			const tipGeo = new THREE.ConeGeometry(0.28, 0.72, 6);
			this.markerDisposables.push(tipGeo);
			for (let k = 0; k < links.length; k++) {
				const lk = links[k];
				const p0 = new THREE.Vector3(lk.from.x, lk.from.y + 1.5, lk.from.z);
				const p2 = new THREE.Vector3(lk.to.x, lk.to.y + 1.5, lk.to.z);
				const mid = p0.clone().add(p2).multiplyScalar(0.5);
				mid.y += Math.min(10, Math.max(2.6, p0.distanceTo(p2) * 0.22));
				const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);
				const curveGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(18));
				const curveMat = new THREE.LineBasicMaterial({ color: lk.color, transparent: true, opacity: 0.78 });
				const arc = new THREE.Line(curveGeo, curveMat);
				const tipMat = new THREE.MeshBasicMaterial({ color: lk.color });
				const tip = new THREE.Mesh(tipGeo, tipMat);
				const tipPos = curve.getPoint(0.86);
				const tipTan = curve.getTangent(0.86).normalize();
				tip.position.copy(tipPos);
				tip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tipTan);
				this.interactableVisualGroup.add(arc, tip);
				this.markerDisposables.push(curveGeo, curveMat, tipMat);
			}
		}

		this.syncObstacles();
	}

	private createTagSprite(text: string, colorHex: string): THREE.Sprite {
		const canvas = document.createElement('canvas');
		canvas.width = 192;
		canvas.height = 64;
		const ctx = canvas.getContext('2d');
		if (ctx) {
			ctx.fillStyle = 'rgba(2, 12, 24, 0.88)';
			ctx.strokeStyle = colorHex;
			ctx.lineWidth = 4;
			ctx.fillRect(6, 6, 180, 52);
			ctx.strokeRect(6, 6, 180, 52);
			ctx.fillStyle = colorHex;
			ctx.font = 'bold 28px monospace';
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			ctx.fillText(text, 96, 33);
		}
		const tex = new THREE.CanvasTexture(canvas);
		const mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
		const sp = new THREE.Sprite(mat);
		sp.scale.set(2.4, 0.8, 1);
		this.markerDisposables.push(tex, mat);
		return sp;
	}

	private syncObstacles() {
		this.allObstacles = [
			...this.mapRenderer.getAllObstacles(),
			...this.chunkManager.getObstacles(),
			...this.spawner.getBoxObstacles(),
			...(this.buildMode || !this.purgeEngine ? [] : this.purgeEngine.getDynamicObstacles())
		];
		this.allArenaBoxes = [...this.mapRenderer.getAllArenaBoxes(), ...this.spawner.getArenaBoxes()];
		const minZBound = this.map.infinite ? -1000000 : this.map.bounds.minZ + 0.5;
		this.controls.setObstacles(this.allObstacles, minZBound);
	}

	private updateGhostVisual() {
		const spec = this.toolSizes[this.currentTool];
		const color = this.toolColors[this.currentTool];
		this.ghostGroup.visible = this.buildMode && this.regionMode === 'off';
		this.ghostGroup.scale.set(spec.sx, spec.sy, spec.sz);
		this.ghostGroup.position.set(this.ghostPos.x, this.ghostPos.y + spec.sy / 2, this.ghostPos.z);
		this.ghostGroup.rotation.y = (this.rotationDeg * Math.PI) / 180;
		this.ghostFillMat.color.set(color);
		this.ghostLineMat.color.set(color);
	}

	private updateRegionVisuals() {
		if (!this.buildMode || this.regionMode === 'off') {
			this.regionSelectionWire.visible = false;
			this.stampPreviewGroup.visible = false;
			return;
		}
		if ((this.regionMode === 'cornerB' || this.regionMode === 'cornerA') && this.regionCornerA) {
			const b = this.regionCornerB ?? this.ghostPos;
			const minX = Math.min(this.regionCornerA.x, b.x) - 1;
			const maxX = Math.max(this.regionCornerA.x, b.x) + 1;
			const minY = Math.min(this.regionCornerA.y, b.y);
			const maxY = Math.max(this.regionCornerA.y, b.y) + 2;
			const minZ = Math.min(this.regionCornerA.z, b.z) - 1;
			const maxZ = Math.max(this.regionCornerA.z, b.z) + 1;
			this.regionSelectionWire.visible = true;
			this.regionSelectionWire.position.set((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
			this.regionSelectionWire.scale.set(Math.max(1, maxX - minX), Math.max(1, maxY - minY), Math.max(1, maxZ - minZ));
		} else {
			this.regionSelectionWire.visible = false;
		}

		if (this.regionMode === 'stamp' && this.copiedPrefab.length > 0) {
			this.stampPreviewGroup.visible = true;
			this.stampPreviewGroup.position.set(this.ghostPos.x, this.ghostPos.y, this.ghostPos.z);
			this.stampPreviewGroup.rotation.y = (this.regionStampRotDeg * Math.PI) / 180;
		} else {
			this.stampPreviewGroup.visible = false;
		}
	}

	private rebuildStampPreviewMeshes() {
		this.stampPreviewGroup.clear();
		for (const b of this.copiedPrefab) {
			const w = new THREE.LineSegments(this.dragPreviewGeo, this.stampPreviewMat);
			w.position.set(b.dx, b.dy + b.sy * 0.5, b.dz);
			w.scale.set(b.sx, b.sy, b.sz);
			w.rotation.y = b.ry;
			this.stampPreviewGroup.add(w);
		}
	}

	private updateAimAndPlacement(useCursorNdc: boolean) {
		if (!this.buildMode) {
			this.hoveredTarget = null;
			this.hoverWireMesh.visible = false;
			return;
		}

		if (useCursorNdc && this._cursorCoords.active) {
			const rect = this.renderer.domElement.getBoundingClientRect();
			if (rect.width > 0 && rect.height > 0) {
				this.ndc.set(
					((this._cursorCoords.clientX - rect.left) / rect.width) * 2 - 1,
					-((this._cursorCoords.clientY - rect.top) / rect.height) * 2 + 1
				);
			}
		} else {
			this.ndc.copy(this.centerNdc);
		}

		this.raycaster.setFromCamera(this.ndc, this.camera);
		const maxDist = useCursorNdc ? 170 : 26;
		const hits = this.raycaster.intersectObjects(this.pickGroup.children, false);

		let validHit: THREE.Intersection | null = null;
		for (let i = 0; i < hits.length; i++) {
			if (hits[i].distance <= maxDist) {
				validHit = hits[i];
				break;
			}
		}

		if (validHit && validHit.face) {
			const ud = validHit.object.userData as {
				category: HoveredTarget['category'];
				index: number;
				proceduralId?: string;
				footprint: BlockFootprint;
				label: string;
			};
			this._hitNormal.copy(validHit.face.normal).applyQuaternion(validHit.object.quaternion);
			this.hoveredTarget = {
				category: ud.category,
				index: ud.index,
				proceduralId: ud.proceduralId,
				footprint: ud.footprint,
				faceNormal: {
					x: this._hitNormal.x,
					y: this._hitNormal.y,
					z: this._hitNormal.z
				},
				label: ud.label
			};
			this.hoverWireMesh.visible = true;
			this.hoverWireMesh.position.set(
				ud.footprint.x,
				ud.footprint.y + ud.footprint.sy * 0.5,
				ud.footprint.z
			);
			this.hoverWireMesh.scale.set(ud.footprint.sx + 0.1, ud.footprint.sy + 0.1, ud.footprint.sz + 0.1);
			this.hoverWireMesh.rotation.y = ud.footprint.ry ?? 0;

			// True 3D Face-Snap when placing onto an existing block & Layer Lock is off
			if ((ud.category === 'object' || ud.category === 'procedural') && !this.layerLockEnabled && this.regionMode === 'off' && !this.dragFillStart) {
				const size = this.toolSizes[this.currentTool];
				const placed = computeFaceSnapPlacement(
					ud.footprint,
					this.hoveredTarget.faceNormal,
					size,
					this.rotationDeg,
					this.gridStep
				);
				const gx = this.map.infinite ? placed.x : THREE.MathUtils.clamp(placed.x, this.map.bounds.minX + 1, this.map.bounds.maxX - 1);
				const gz = this.map.infinite ? placed.z : THREE.MathUtils.clamp(placed.z, this.map.bounds.minZ + 1, this.map.bounds.maxZ - 1);
				this.ghostPos.set(gx, placed.y, gz);
				this.updateGhostVisual();
				this.updateRegionVisuals();
				return;
			}
		} else {
			this.hoveredTarget = null;
			this.hoverWireMesh.visible = false;
		}

		// Plane intersection (layerLockY or Y=0 ground)
		const targetY = this.layerLockEnabled ? this.layerLockY : 0;
		this.targetPlane.constant = -targetY;

		let placedOnPlane = false;
		if (this.raycaster.ray.intersectPlane(this.targetPlane, this.rayHit)) {
			const d = this.rayHit.distanceTo(this.camera.position);
			if (d <= (useCursorNdc ? 180 : 28)) {
				const rx = Math.round(this.rayHit.x / this.gridStep) * this.gridStep;
				const rz = Math.round(this.rayHit.z / this.gridStep) * this.gridStep;
				const gx = this.map.infinite ? rx : THREE.MathUtils.clamp(rx, this.map.bounds.minX + 1, this.map.bounds.maxX - 1);
				const gz = this.map.infinite ? rz : THREE.MathUtils.clamp(rz, this.map.bounds.minZ + 1, this.map.bounds.maxZ - 1);
				this.ghostPos.set(gx, targetY, gz);
				placedOnPlane = true;
			}
		}

		if (!placedOnPlane) {
			const yaw = this.controls.getYaw();
			const rawX = Math.round((this.camera.position.x - Math.sin(yaw) * 6) / this.gridStep) * this.gridStep;
			const rawZ = Math.round((this.camera.position.z - Math.cos(yaw) * 6) / this.gridStep) * this.gridStep;
			const gx = this.map.infinite ? rawX : THREE.MathUtils.clamp(rawX, this.map.bounds.minX + 1, this.map.bounds.maxX - 1);
			const gz = this.map.infinite ? rawZ : THREE.MathUtils.clamp(rawZ, this.map.bounds.minZ + 1, this.map.bounds.maxZ - 1);
			this.ghostPos.set(gx, targetY, gz);
		}

		if (this.dragFillStart && this.skyCamera && this.dragFillEnabled) {
			this.updateDragPreview();
		}
		this.updateGhostVisual();
		this.updateRegionVisuals();
	}

	private updateDragPreview() {
		this.dragPreviewGroup.clear();
		if (!this.dragFillStart) return;
		const spec = this.toolSizes[this.currentTool];
		const pts = generateDragFillLine(this.dragFillStart, this.ghostPos, spec.sx, spec.sz, 32);
		for (const pt of pts) {
			const w = new THREE.LineSegments(this.dragPreviewGeo, this.dragPreviewMat);
			w.position.set(pt.x, pt.y + spec.sy * 0.5, pt.z);
			w.scale.set(spec.sx, spec.sy, spec.sz);
			w.rotation.y = (this.rotationDeg * Math.PI) / 180;
			this.dragPreviewGroup.add(w);
		}
	}

	private pickPlaySpawn(preferFarthestFromEnemies: boolean): MapSpawnPointDef {
		const fallback: MapSpawnPointDef = {
			x: 0,
			y: 0,
			z: Math.min(16, this.map.bounds.maxZ - 2),
			ry: 0
		};
		const spawns = this.map.playerSpawns;
		if (!spawns || spawns.length === 0) return fallback;
		if (!preferFarthestFromEnemies || spawns.length === 1) return spawns[0];

		const enemies = this.botManager.listBots().filter((b) => b.faction === 'enemy' && b.desyncTimer <= 0);
		if (enemies.length === 0) return spawns[0];

		let best = spawns[0];
		let bestScore = -1;
		for (const sp of spawns) {
			let minEnemyDist = Infinity;
			for (const e of enemies) {
				const d = Math.hypot(sp.x - e.x, sp.z - e.z);
				if (d < minEnemyDist) minEnemyDist = d;
			}
			if (minEnemyDist > bestScore) {
				bestScore = minEnemyDist;
				best = sp;
			}
		}
		return best;
	}

	// ---- Public Builder Controls & Settings ----
	isBuildMode(): boolean {
		return this.buildMode;
	}

	setBuildMode(enabled: boolean) {
		if (enabled && !this.isHost && !this.allowGuestBuild) return;
		this.buildMode = enabled;
		this.controls.setFlyMode(enabled);
		this.dragFillStart = null;
		this.dragPreviewGroup.clear();
		this.trailSystem.clear();
		this.trailSystem.resetRiderAnchor(networkManager.getLocalId());
		this.lastCheckpointSpawn = null;
		if (!enabled) {
			this.skyCamera = false;
			this.hoveredTarget = null;
			this.hoverWireMesh.visible = false;
			this.ghostGroup.visible = false;
			this.regionSelectionWire.visible = false;
			this.stampPreviewGroup.visible = false;
			this.raceActive = false;
			this.raceElapsedSec = 0;
			this.passedCheckpoints.clear();
			this.purgeSeed = Math.floor(Date.now() % 1000000);
			this.purgeEngine.syncToMap(this.map, this.rules, this.purgeSeed);
			if (this.camera.position.y > 24 && this.rules.purgeVariant !== 'escape') {
				const sp = this.pickPlaySpawn(false);
				this.controls.setPose(sp.x, sp.y + 1.75, sp.z, sp.ry ?? 0, -0.04);
			}
			if (this.isHost && this.rules.purge) {
				networkManager.broadcastPurgeSync({
					sceneId: this.sceneId,
					seed: this.purgeSeed,
					variant: this.rules.purgeVariant,
					collapseStyle: this.rules.purgeCollapseStyle,
					endless: this.rules.purgeEndless,
					hardcore: this.rules.purgeHardcore,
					startedAt: Date.now()
				});
			}
		} else {
			if (this.vehicles.isMounted()) this.toggleMountCycle();
			this.charging = false;
			this.handDisc.visible = false;
			this.previewLine.visible = false;
			this.purgeEngine.syncToMap(this.map, this.rules, this.purgeSeed);
		}
		this.rebuildFromSchema();
		this.updateGhostVisual();
		this.emitBuilderHud(true);
		this.emitCombatHud(true);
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
			this.controls.setPose(this.skyX, Math.max(2.5, Math.min(14, this.camera.position.y)), this.skyZ, 0, -0.18);
		}
		this.emitBuilderHud(true);
	}

	toggleSkyCamera(): boolean {
		this.setSkyCamera(!this.skyCamera);
		soundEngine.playUiClick();
		return this.skyCamera;
	}

	zoomSky(delta: number) {
		this.skyHeight = THREE.MathUtils.clamp(this.skyHeight + delta, 12, 84);
		this.emitBuilderHud(true);
	}

	setTool(tool: BuilderToolKind) {
		this.currentTool = tool;
		this.regionMode = 'off';
		this.updateGhostVisual();
		this.updateRegionVisuals();
		this.emitBuilderHud(true);
	}

	setGridStep(step: 1 | 2) {
		this.gridStep = step;
		this.emitBuilderHud(true);
	}

	toggleLayerLock() {
		this.layerLockEnabled = !this.layerLockEnabled;
		if (this.layerLockEnabled) {
			this.layerLockY = Math.max(0, Math.round(this.ghostPos.y));
		}
		this.emitBuilderHud(true);
	}

	nudgeLayerY(delta: number) {
		this.layerLockEnabled = true;
		this.layerLockY = Math.max(0, Math.min(40, this.layerLockY + delta));
		this.ghostPos.y = this.layerLockY;
		this.updateGhostVisual();
		this.emitBuilderHud(true);
	}

	toggleDragFill() {
		this.dragFillEnabled = !this.dragFillEnabled;
		this.dragFillStart = null;
		this.dragPreviewGroup.clear();
		this.emitBuilderHud(true);
	}

	adjustBrushSize(axis: 'sx' | 'sy' | 'sz', delta: number) {
		const spec = this.toolSizes[this.currentTool];
		const minVal = axis === 'sy' && this.currentTool === 'jump-pad' ? 0.3 : 1;
		spec[axis] = Math.max(minVal, Math.min(24, Number((spec[axis] + delta).toFixed(1))));
		this.updateGhostVisual();
		this.emitBuilderHud(true);
	}

	setBrushColor(hex: string) {
		this.toolColors[this.currentTool] = hex;
		this.updateGhostVisual();
		this.emitBuilderHud(true);
	}

	setBotConfig(patch: { faction?: BotFaction; kit?: SkillKitId; immortal?: boolean; daemonClass?: DaemonClass | 'none' }) {
		if (patch.faction) this.botFaction = patch.faction;
		if (patch.kit) this.botKit = patch.kit;
		if (typeof patch.immortal === 'boolean') this.botImmortal = patch.immortal;
		if (patch.daemonClass !== undefined) this.daemonClass = patch.daemonClass;
		this.emitBuilderHud(true);
	}

	setTeleporterConfig(patch: { mode?: 'auto' | 'manual'; group?: string; side?: 'A' | 'B' }) {
		if (patch.mode) this.teleporterTagMode = patch.mode;
		if (patch.group !== undefined) {
			this.teleporterGroup = patch.group.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 8) || '1';
		}
		if (patch.side) this.teleporterSide = patch.side;
		this.emitBuilderHud(true);
	}

	cycleHoveredTeleporterTag(): boolean {
		if (!this.buildMode || !this.hoveredTarget || this.hoveredTarget.category !== 'interactable') return false;
		const ia = this.map.interactables?.[this.hoveredTarget.index];
		if (!ia || ia.t !== 'teleporter') return false;
		this.pushUndoSnapshot();
		const parsed = parseTeleporterTag(ia.pairId);
		const num = Number(parsed.group);
		if (parsed.side === 'A') {
			ia.pairId = `${parsed.group}B`;
		} else if (Number.isFinite(num)) {
			ia.pairId = `${(num % 9) + 1}A`;
		} else {
			ia.pairId = `${parsed.group}A`;
		}
		this.rebuildFromSchema();
		this.emitLiveOp({ op: 'set-snapshot', map: this.getMapSnapshot() });
		soundEngine.playUiClick();
		appState.showToast(`TELEPORTER → ${ia.pairId}`, 1800);
		this.emitBuilderHud(true);
		return true;
	}

	toggleInfiniteWorld(enabled?: boolean) {
		this.pushUndoSnapshot();
		this.map.infinite = enabled ?? !this.map.infinite;
		if (this.map.infinite && !this.map.seed) this.map.seed = 2027;
		if (this.map.infinite && !this.map.biome) this.map.biome = 'cyber-city';
		this.rebuildFromSchema();
		this.emitLiveOp({ op: 'set-snapshot', map: this.getMapSnapshot() });
		this.emitBuilderHud(true);
	}

	setWeather(mode: PacketWeatherState | 'auto'): string {
		if (mode === 'auto') {
			this.weatherSystem.setAutoCycle(true);
			this.weatherManualActive = true;
			return 'AUTO CYCLE';
		}
		this.weatherSystem.setWeather(mode, true);
		this.weatherManualActive = mode !== 'clear';
		this.emitBuilderHud(true);
		this.emitCombatHud(true);
		return mode.toUpperCase();
	}

	eyedropHovered(): boolean {
		if (!this.buildMode || !this.hoveredTarget) return false;
		if (this.hoveredTarget.category === 'interactable') {
			const ia = this.map.interactables?.[this.hoveredTarget.index];
			if (ia?.t === 'teleporter') {
				this.currentTool = 'teleporter';
				const parsed = parseTeleporterTag(ia.pairId);
				this.teleporterTagMode = 'manual';
				this.teleporterGroup = parsed.group;
				this.teleporterSide = parsed.side ?? 'A';
				if (ia.color) this.toolColors.teleporter = ia.color;
				this.updateGhostVisual();
				soundEngine.playUiClick();
				this.emitBuilderHud(true);
				return true;
			}
		}
		if (this.hoveredTarget.category === 'object' || this.hoveredTarget.category === 'procedural') {
			const obj =
				this.hoveredTarget.category === 'object'
					? this.map.objects[this.hoveredTarget.index]
					: this.chunkManager.getLoadedObjects()[this.hoveredTarget.index];
			if (!obj) return false;
			this.currentTool = obj.t;
			this.toolSizes[obj.t] = { sx: obj.sx, sy: obj.sy, sz: obj.sz };
			if (obj.c) this.toolColors[obj.t] = obj.c;
			this.blockBehavior = obj.behavior ?? 'static';
			if (obj.moveAxis) this.blockMoveAxis = obj.moveAxis;
			this.rotationDeg = Math.round(((obj.ry ?? 0) * 180) / Math.PI) % 360;
			this.regionMode = 'off';
			this.updateGhostVisual();
			soundEngine.playUiClick();
			this.emitBuilderHud(true);
			return true;
		}
		return false;
	}

	// ---- Region Copy / Rotate / Stamp / Delete ----
	startRegionSelect() {
		this.regionMode = this.regionMode === 'off' ? 'cornerA' : 'off';
		this.regionCornerA = null;
		this.regionCornerB = null;
		this.updateGhostVisual();
		this.updateRegionVisuals();
		this.emitBuilderHud(true);
	}

	copySelectedRegion(): boolean {
		if (!this.regionCornerA || !this.regionCornerB) return false;
		const res = extractRegionPrefab(this.map.objects, this.regionCornerA, this.regionCornerB);
		if (res.blocks.length === 0) return false;
		this.copiedPrefab = res.blocks;
		this.regionStampRotDeg = 0;
		this.regionMode = 'stamp';
		this.rebuildStampPreviewMeshes();
		this.updateGhostVisual();
		this.updateRegionVisuals();
		soundEngine.playEnergyPickup();
		this.emitBuilderHud(true);
		return true;
	}

	enterStampMode() {
		if (this.copiedPrefab.length === 0) return;
		this.regionMode = 'stamp';
		this.rebuildStampPreviewMeshes();
		this.updateGhostVisual();
		this.updateRegionVisuals();
		this.emitBuilderHud(true);
	}

	deleteSelectedRegion(): boolean {
		if (!this.regionCornerA || !this.regionCornerB) return false;
		const res = extractRegionPrefab(this.map.objects, this.regionCornerA, this.regionCornerB);
		if (res.indices.length === 0) return false;
		this.pushUndoSnapshot();
		const removeSet = new Set(res.indices);
		this.map.objects = this.map.objects.filter((_, idx) => !removeSet.has(idx));
		this.regionMode = 'off';
		this.regionCornerA = null;
		this.regionCornerB = null;
		this.rebuildFromSchema();
		this.updateGhostVisual();
		this.updateRegionVisuals();
		this.emitLiveOp({ op: 'set-snapshot', map: this.getMapSnapshot() });
		soundEngine.playUiClick();
		this.emitBuilderHud(true);
		return true;
	}

	rotateSelection() {
		if (this.regionMode === 'stamp') {
			this.regionStampRotDeg = (this.regionStampRotDeg + 90) % 360;
			this.updateRegionVisuals();
		} else {
			this.rotationDeg = (this.rotationDeg + 90) % 360;
			this.updateGhostVisual();
		}
		soundEngine.playUiClick();
		this.emitBuilderHud(true);
	}

	setMapName(name: string) {
		this.map.name = name.trim().slice(0, 48) || 'Custom Neon World';
		this.emitBuilderHud(true);
	}

	private emitLiveOp(payload: MapLiveOp) {
		if (!this.isHost && !this.allowGuestBuild) return;
		this.mapRev += 1;
		networkManager.broadcastMapOp({
			mapId: this.map.id,
			rev: this.mapRev,
			payload
		});
	}

	setAllowGuestBuild(on: boolean) {
		if (!this.isHost) return;
		this.allowGuestBuild = on;
		appState.customCoopBuild = on;
		this.emitLiveOp({ op: 'coop-perm', allowGuestBuild: on });
		this.emitBuilderHud(true);
	}

	setBlockBehavior(behavior: MapBlockBehavior) {
		this.blockBehavior = behavior;
		this.emitBuilderHud(true);
	}

	setBlockMoveAxis(axis: 'x' | 'y' | 'z') {
		this.blockMoveAxis = axis;
		this.emitBuilderHud(true);
	}

	launchPurgeMode(opts: {
		variant: PurgeVariant;
		collapseStyle?: PurgeCollapseStyle;
		endless?: boolean;
		hardcore?: boolean;
	}) {
		this.map.mode = 'purge';
		this.applyPreset('purge');
		this.applyRules({
			purge: true,
			purgeVariant: opts.variant,
			...(opts.collapseStyle ? { purgeCollapseStyle: opts.collapseStyle } : {}),
			...(typeof opts.endless === 'boolean' ? { purgeEndless: opts.endless } : {}),
			...(typeof opts.hardcore === 'boolean' ? { purgeHardcore: opts.hardcore } : {})
		});
		this.setBuildMode(false);
		const sp = this.pickPlaySpawn(false);
		this.controls.setPose(sp.x, Math.max(1.75, sp.y + 1.75), sp.z, sp.ry ?? 0, -0.04);
	}

	private triggerPlayerDesync(killerName: string) {
		if (this.desyncTimer > 0 || this.hurtCooldown > 0) return;
		if (this.vehicles.isMounted()) {
			this.vehicles.dismount();
			this.controls.setExternalDrive(false);
		}
		this.trailSystem.resetRiderAnchor(networkManager.getLocalId());
		this.deaths += 1;
		this.combo = 0;
		this.lastKiller = killerName;
		this.desyncTimer = this.rules.desyncRespawnSec;
		this.hurtCooldown = this.rules.desyncRespawnSec + 0.45;
		appState.recordDesync();
		soundEngine.playDesyncShatter();
		if (this.rules.purge && this.rules.purgeHardcore) {
			this.purgeSeed = Math.floor(Date.now() % 1000000);
			this.lastCheckpointSpawn = null;
			this.passedCheckpoints.clear();
			this.purgeEngine.syncToMap(this.map, this.rules, this.purgeSeed);
			this.rebuildFromSchema();
			appState.showToast('HARDCORE PURGE RESET!', 2600);
		}
		this.emitCombatHud(true);
	}

	loadMap(nextMap: WorldMapSchema, opts?: { builder?: boolean; isHost?: boolean }) {
		if (typeof opts?.isHost === 'boolean') {
			this.isHost = opts.isHost;
		}
		this.map = this.cloneMap(nextMap);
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
		this.setGravityMode(this.rules.gravity);
		if (this.scene.fog instanceof THREE.FogExp2) {
			this.scene.fog.density = this.rules.fog;
		}
		this.arenaBounds = {
			minX: this.map.bounds.minX,
			maxX: this.map.bounds.maxX,
			minY: 0,
			maxY: this.map.bounds.maxY,
			minZ: this.map.bounds.minZ,
			maxZ: this.map.bounds.maxZ
		};
		this.controls.setBounds(
			this.map.bounds.minX + 0.8,
			this.map.bounds.maxX - 0.8,
			this.map.bounds.minZ + 0.8,
			this.map.bounds.maxZ - 0.8
		);
		this.undoStack = [];
		this.redoStack = [];
		this.hoveredTarget = null;
		this.hoverWireMesh.visible = false;
		this.setupFloorAndBorder();
		if (typeof opts?.builder === 'boolean') {
			const canBuild = opts.builder && (this.isHost || this.allowGuestBuild);
			this.setBuildMode(canBuild);
		} else {
			this.trailSystem.clear();
			this.purgeEngine.syncToMap(this.map, this.rules, this.purgeSeed);
			this.rebuildFromSchema();
		}
		const sp = this.pickPlaySpawn(false);
		this.controls.setPose(
			sp.x,
			this.buildMode ? Math.max(3.5, sp.y + 3.5) : Math.max(1.75, sp.y + 1.75),
			sp.z,
			sp.ry ?? 0,
			-0.04
		);
		this.emitBuilderHud(true);
		this.emitCombatHud(true);
		this.emitVehicleHud(0, false, true);
	}

	launchPlayInPreset(preset: WorldPresetId) {
		this.map.mode =
			preset === 'arena' ? 'disc' : preset === 'moto' ? 'moto' : preset === 'purge' ? 'purge' : 'sandbox';
		this.applyPreset(preset);
		this.setBuildMode(false);
		const sp = this.pickPlaySpawn(false);
		this.controls.setPose(sp.x, Math.max(1.75, sp.y + 1.75), sp.z, sp.ry ?? 0, -0.04);
		if (this.isHost) {
			this.emitLiveOp({ op: 'set-snapshot', map: this.getMapSnapshot() });
		}
		soundEngine.playUiClick();
	}

	setMapMode(mode: WorldMapSchema['mode']) {
		this.map.mode = mode;
		const presetId: WorldPresetId =
			mode === 'disc' ? 'arena' : mode === 'moto' ? 'moto' : mode === 'purge' ? 'purge' : 'sandbox';
		this.applyPreset(presetId);
		this.emitLiveOp({ op: 'set-snapshot', map: this.getMapSnapshot() });
		this.emitBuilderHud(true);
	}

	setMapBoundsHalfSize(half: number) {
		const h = Math.max(24, Math.min(100, half));
		this.map.bounds = { minX: -h, maxX: h, minZ: -h, maxZ: h, maxY: Math.max(28, Math.round(h * 0.6)) };
		this.arenaBounds = { minX: -h, maxX: h, minY: 0, maxY: this.map.bounds.maxY, minZ: -h, maxZ: h };
		this.controls.setBounds(-h + 0.8, h - 0.8, -h + 0.8, h - 0.8);
		this.setupFloorAndBorder();
		this.emitLiveOp({ op: 'set-snapshot', map: this.getMapSnapshot() });
		this.emitBuilderHud(true);
	}

	handlePrimaryBuildAction(): boolean {
		if (!this.buildMode) return false;
		if (this.regionMode === 'cornerA') {
			this.regionCornerA = { x: this.ghostPos.x, y: this.ghostPos.y, z: this.ghostPos.z };
			this.regionMode = 'cornerB';
			this.updateRegionVisuals();
			this.emitBuilderHud(true);
			return true;
		}
		if (this.regionMode === 'cornerB') {
			this.regionCornerB = { x: this.ghostPos.x, y: this.ghostPos.y, z: this.ghostPos.z };
			this.updateRegionVisuals();
			this.emitBuilderHud(true);
			return true;
		}
		if (this.regionMode === 'stamp') {
			return this.stampCopiedRegion();
		}
		return this.placeAtGhost();
	}

	private stampCopiedRegion(): boolean {
		if (this.copiedPrefab.length === 0) return false;
		const budget = MAX_MAP_OBJECTS - this.map.objects.length;
		const stamped = stampRegionPrefab(
			this.copiedPrefab,
			{ x: this.ghostPos.x, y: this.ghostPos.y, z: this.ghostPos.z },
			this.regionStampRotDeg,
			this.map.bounds,
			budget
		);
		if (stamped.length === 0) return false;
		this.pushUndoSnapshot();
		this.map.objects.push(...stamped);
		this.rebuildFromSchema();
		this.emitLiveOp({ op: 'set-snapshot', map: this.getMapSnapshot() });
		soundEngine.playEnergyPickup();
		this.emitBuilderHud(true);
		return true;
	}

	placeAtGhost(skipSnapshot = false): boolean {
		if (!this.buildMode) return false;
		const gx = this.ghostPos.x;
		const gy = this.ghostPos.y;
		const gz = this.ghostPos.z;
		const ry = (this.rotationDeg * Math.PI) / 180;
		const spec = this.toolSizes[this.currentTool];
		const color = this.toolColors[this.currentTool];
		let placedObj: MapObjectDef | null = null;

		if (this.currentTool === 'cycle' || this.currentTool === 'copter') {
			if (!this.map.vehicles) this.map.vehicles = [];
			if (this.map.vehicles.length >= 12) return false;
			if (!skipSnapshot) this.pushUndoSnapshot();
			const v: MapVehicleDef = { t: this.currentTool, x: gx, y: gy, z: gz, ry, c: color };
			this.map.vehicles.push(v);
		} else if (this.currentTool === 'energy-node') {
			if (!this.map.energyNodes) this.map.energyNodes = [];
			if (this.map.energyNodes.length >= 48) return false;
			if (!skipSnapshot) this.pushUndoSnapshot();
			this.map.energyNodes.push({ x: gx, y: gy + 1.2, z: gz, energy: 45, credits: 20 });
		} else if (this.currentTool === 'bot') {
			if (!this.map.bots) this.map.bots = [];
			if (this.map.bots.length >= MAX_MAP_BOTS) return false;
			if (!skipSnapshot) this.pushUndoSnapshot();
			const prefix =
				this.botFaction === 'friendly'
					? 'ALLY'
					: this.botFaction === 'companion'
						? 'NOVA'
						: this.botFaction === 'neutral'
							? 'NODE'
							: 'ARES';
			this.map.bots.push({
				name: `${prefix}-${this.map.bots.length + 1}`,
				faction: this.botFaction,
				kit: this.botKit,
				immortal: this.botImmortal,
				autoTask: this.botFaction === 'companion' && this.botKit === 'hacker',
				...(this.daemonClass !== 'none' ? { daemonClass: this.daemonClass } : {}),
				x: gx,
				y: gy,
				z: gz
			});
		} else if (this.currentTool === 'player-spawn') {
			if (!this.map.playerSpawns) this.map.playerSpawns = [];
			if (this.map.playerSpawns.length >= 6) return false;
			if (!skipSnapshot) this.pushUndoSnapshot();
			this.map.playerSpawns.push({ x: gx, y: gy, z: gz, ry });
		} else if (
			this.currentTool === 'teleporter' ||
			this.currentTool === 'checkpoint' ||
			this.currentTool === 'finish'
		) {
			if (!this.map.interactables) this.map.interactables = [];
			if (this.map.interactables.length >= 64) return false;
			if (!skipSnapshot) this.pushUndoSnapshot();
			const existingCps = this.map.interactables.filter((x) => x.t === 'checkpoint').length;
			const assignedTag =
				this.teleporterTagMode === 'auto'
					? getNextAutoTeleporterTag(this.map.interactables)
					: `${this.teleporterGroup}${this.teleporterSide}`;
			const item: MapInteractableDef = {
				id: `${this.currentTool}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
				t: this.currentTool,
				x: gx,
				y: gy,
				z: gz,
				...(this.currentTool === 'teleporter'
					? { pairId: assignedTag, color }
					: {}),
				...(this.currentTool === 'checkpoint' ? { order: existingCps + 1 } : {})
			};
			this.map.interactables.push(item);
		} else {
			if (this.map.objects.length >= MAX_MAP_OBJECTS) return false;
			if (!skipSnapshot) this.pushUndoSnapshot();
		const obj: MapObjectDef = {
			t: this.currentTool,
			x: gx,
			y: gy,
			z: gz,
			sx: spec.sx,
			sy: spec.sy,
			sz: spec.sz,
			ry,
			c: color,
			...(this.blockBehavior !== 'static' ? { behavior: this.blockBehavior } : {}),
			...(this.blockBehavior === 'moving' ? { moveAxis: this.blockMoveAxis, moveAmp: 5, moveSpeed: 1.5 } : {})
		};
		this.map.objects.push(obj);
		placedObj = obj;
		}

		this.rebuildFromSchema();
		if (!skipSnapshot) {
			if (placedObj) {
				this.emitLiveOp({ op: 'add-obj', obj: placedObj });
			} else {
				this.emitLiveOp({ op: 'set-snapshot', map: this.getMapSnapshot() });
			}
			soundEngine.playEnergyPickup();
			this.emitBuilderHud(true);
		}
		return true;
	}

	deleteAtGhost(): boolean {
		if (!this.buildMode) return false;

		if (this.hoveredTarget) {
			const h = this.hoveredTarget;
			this.pushUndoSnapshot();
			if (h.category === 'object') {
				this.map.objects.splice(h.index, 1);
			} else if (h.category === 'procedural' && h.proceduralId) {
				if (!this.map.removedProceduralIds) this.map.removedProceduralIds = [];
				if (!this.map.removedProceduralIds.includes(h.proceduralId)) {
					this.map.removedProceduralIds.push(h.proceduralId);
				}
				this.chunkManager.removeProceduralObject(h.proceduralId);
			} else if (h.category === 'vehicle') this.map.vehicles?.splice(h.index, 1);
			else if (h.category === 'energy') this.map.energyNodes?.splice(h.index, 1);
			else if (h.category === 'bot') this.map.bots?.splice(h.index, 1);
			else if (h.category === 'player-spawn') this.map.playerSpawns?.splice(h.index, 1);
			else if (h.category === 'interactable') this.map.interactables?.splice(h.index, 1);
			this.hoveredTarget = null;
			this.hoverWireMesh.visible = false;
			this.rebuildFromSchema();
			if (h.category === 'object') {
				this.emitLiveOp({ op: 'del-obj', index: h.index });
			} else {
				this.emitLiveOp({ op: 'set-snapshot', map: this.getMapSnapshot() });
			}
			soundEngine.playUiClick();
			this.emitBuilderHud(true);
			return true;
		}

		// Fallback 3D nearest deletion when triggered from UI button
		const gx = this.ghostPos.x;
		const gy = this.ghostPos.y;
		const gz = this.ghostPos.z;
		let bestDist = 3.5;
		let bestIdx = -1;
		for (let i = this.map.objects.length - 1; i >= 0; i--) {
			const o = this.map.objects[i];
			const d = Math.hypot(o.x - gx, o.y - gy, o.z - gz);
			if (d <= bestDist) {
				bestDist = d;
				bestIdx = i;
			}
		}
		if (bestIdx < 0) return false;
		this.pushUndoSnapshot();
		this.map.objects.splice(bestIdx, 1);
		this.rebuildFromSchema();
		this.emitLiveOp({ op: 'del-obj', index: bestIdx });
		soundEngine.playUiClick();
		this.emitBuilderHud(true);
		return true;
	}

	undoLast(): boolean {
		const prev = this.undoStack.pop();
		if (!prev) return false;
		this.redoStack.push(this.cloneMap(this.map));
		this.map = this.cloneMap(prev);
		this.rebuildFromSchema();
		this.emitLiveOp({ op: 'set-snapshot', map: this.getMapSnapshot() });
		soundEngine.playUiClick();
		this.emitBuilderHud(true);
		return true;
	}

	redoLast(): boolean {
		const next = this.redoStack.pop();
		if (!next) return false;
		this.undoStack.push(this.cloneMap(this.map));
		this.map = this.cloneMap(next);
		this.rebuildFromSchema();
		this.emitLiveOp({ op: 'set-snapshot', map: this.getMapSnapshot() });
		soundEngine.playUiClick();
		this.emitBuilderHud(true);
		return true;
	}

	clearMapObjects() {
		this.pushUndoSnapshot();
		this.map.objects = [];
		this.map.vehicles = [];
		this.map.energyNodes = [];
		this.map.bots = [];
		this.map.playerSpawns = [];
		this.map.interactables = [];
		this.rebuildFromSchema();
		this.emitLiveOp({ op: 'set-snapshot', map: this.getMapSnapshot() });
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

	private onSkyTouchStart = (e: TouchEvent) => {
		if (!this.buildMode || !this.skyCamera || appState.isInputBlocked()) return;
		const target = e.target as HTMLElement | null;
		if (target?.closest('button, input, select, nav, aside, .builder-hud, .settings-popover, .mob-controls')) return;
		const t0 = e.changedTouches[0];
		if (!t0) return;
		this.skyTouchMoved = 0;
		this.skyTouchStart = { x: t0.clientX, y: t0.clientY };
		this._cursorCoords.clientX = t0.clientX;
		this._cursorCoords.clientY = t0.clientY;
		this._cursorCoords.active = true;
		this.updateAimAndPlacement(true);
	};

	private onSkyTouchMove = (e: TouchEvent) => {
		if (!this.buildMode || !this.skyCamera || appState.isInputBlocked()) return;
		const t0 = e.changedTouches[0];
		if (!t0) return;
		this.skyTouchMoved += Math.hypot(t0.clientX - this.skyTouchStart.x, t0.clientY - this.skyTouchStart.y);
		this.skyTouchStart = { x: t0.clientX, y: t0.clientY };
		this._cursorCoords.clientX = t0.clientX;
		this._cursorCoords.clientY = t0.clientY;
		this._cursorCoords.active = true;
	};

	private onSkyTouchEnd = () => {
		if (!this.buildMode || !this.skyCamera || appState.isInputBlocked()) return;
		if (this.skyTouchMoved < 16) {
			this.updateAimAndPlacement(true);
			this.handlePrimaryBuildAction();
		}
	};

	private onMouseDown = (e: MouseEvent) => {
		if (appState.isInputBlocked() || this.callbacks.isModalOpen()) return;
		const target = e.target as HTMLElement | null;
		if (target?.closest('button, input, select, nav, aside, .builder-hud, .settings-popover')) return;

		if (this.buildMode) {
			if (this.skyCamera) {
				this._cursorCoords.clientX = e.clientX;
				this._cursorCoords.clientY = e.clientY;
				this._cursorCoords.active = true;
				this.updateAimAndPlacement(true);
				if (e.button === 0 && this.dragFillEnabled && this.regionMode === 'off') {
					e.preventDefault();
					this.dragFillStart = { x: this.ghostPos.x, y: this.ghostPos.y, z: this.ghostPos.z };
					this.updateDragPreview();
					return;
				}
			}
			if (e.button === 0) {
				if (this.skyCamera || this.controls.isPointerLocked()) {
					e.preventDefault();
					this.handlePrimaryBuildAction();
				}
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
		this._cursorCoords.clientX = e.clientX;
		this._cursorCoords.clientY = e.clientY;
		this._cursorCoords.active = true;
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
		if (this.buildMode) {
			if (e.button === 0 && this.dragFillStart) {
				const start = this.dragFillStart;
				this.dragFillStart = null;
				this.dragPreviewGroup.clear();
				const spec = this.toolSizes[this.currentTool];
				const line = generateDragFillLine(start, this.ghostPos, spec.sx, spec.sz, 32);
				if (line.length > 0) {
					this.pushUndoSnapshot();
					for (const pt of line) {
						this.ghostPos.set(pt.x, pt.y, pt.z);
						this.placeAtGhost(true);
					}
					this.emitLiveOp({ op: 'set-snapshot', map: this.getMapSnapshot() });
					soundEngine.playEnergyPickup();
					this.emitBuilderHud(true);
				}
			}
			return;
		}
		if ((e.button === 0 && this.controls.isPointerLocked()) || (e.button === 2 && this.rmbCharging)) {
			this.rmbCharging = false;
			if (this.charging) this.releaseCharge();
		}
	};

	private onWheel = (e: WheelEvent) => {
		if (!this.buildMode || !this.skyCamera || appState.isInputBlocked()) return;
		e.preventDefault();
		this.zoomSky(e.deltaY > 0 ? 4 : -4);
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
			if (e.code === 'KeyY' || e.key.toLowerCase() === 'y') {
				e.preventDefault();
				this.redoLast();
				return;
			}
			if (e.code === 'KeyI' || e.key.toLowerCase() === 'i') {
				e.preventDefault();
				this.eyedropHovered();
				return;
			}
			if (e.code === 'BracketLeft') {
				e.preventDefault();
				this.nudgeLayerY(-1);
				return;
			}
			if (e.code === 'BracketRight') {
				e.preventDefault();
				this.nudgeLayerY(1);
				return;
			}
			// Hotkeys 1..9, 0 select tools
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
				this.toggleVehicleCamera();
			} else if (controlBindings.matchesAction('parry', e) && this.rules.combat) {
				e.preventDefault();
				this.triggerParry();
			}
		}
	};

	setTouchJumpHeld(held: boolean) {
		this.controls.setTouchJumpHeld(held);
	}

	setTouchCrouchHeld(held: boolean) {
		this.controls.setTouchCrouchHeld(held);
	}

	toggleVehicleCamera() {
		if (!this.vehicles.isMounted()) return;
		this.vehicles.toggleCameraMode();
		this.emitVehicleHud(appState.vehicleSpeedKmh, false, true);
	}

	triggerParry() {
		if (this.buildMode || !this.rules.combat) return;
		if (this.parryCooldown <= 0 && this.parryTimer <= 0) {
			const kit = SKILL_KITS[appState.playerKit];
			this.parryTimer = 0.36 * kit.parryRadiusMul;
			this.parryCooldown = 0.78;
			soundEngine.playParryDeflect();
			if (appState.playerKit === 'blade' && !this.vehicles.isMounted()) {
				this.controls.applyForwardDash(13.5);
				this.emitSparks(this.camera.position, '#ff9e00', 8);
			}
			networkManager.broadcastParry(this.camera.position.x, this.camera.position.y, this.camera.position.z);
		}
	}

	startTouchCharge() {
		if (this.buildMode || !this.rules.discs || this.hasActiveDisc(networkManager.getLocalId()) || this.desyncTimer > 0) {
			return;
		}
		this.startCharge();
	}

	updateTouchSwipe(dx: number, dy: number) {
		if (this.charging) {
			this.accumulateSwipe(dx, dy);
		}
	}

	releaseTouchCharge() {
		if (this.charging) {
			this.releaseCharge();
		}
	}

	// ---- Play Mode Disc, Teleporters, Race & Combat ----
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

		const kit = SKILL_KITS[appState.playerKit];
		const chargeNorm = Math.min(1, Math.max(0.15, (this.chargeTime / 0.55) / kit.throwCooldownMul));
		this.camera.getWorldDirection(this._fwd).normalize();
		this._up.set(0, 1, 0);
		this._right.crossVectors(this._fwd, this._up).normalize();
		const { vel, spin } = computeLaunchVectors(this._fwd, this._right, this._up, this.chargeStyle, chargeNorm);
		vel.multiplyScalar(kit.launchSpeedMul);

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

	private updateInteractableTriggers(dt: number, px: number, py: number, pz: number) {
		if (this.teleportCooldown > 0) this.teleportCooldown = Math.max(0, this.teleportCooldown - dt);
		const interactables = this.map.interactables ?? [];
		if (interactables.length === 0) return;

		if (this.raceActive) {
			this.raceElapsedSec += dt;
		}

		for (let i = 0; i < interactables.length; i++) {
			const ia = interactables[i];
			const distXZ = Math.hypot(px - ia.x, pz - ia.z);
			const dy = Math.abs(py - 1.5 - ia.y);

			if (ia.t === 'teleporter' && this.teleportCooldown <= 0 && distXZ < 1.5 && dy < 2.2) {
				const resolved = resolveTeleporterDestination(ia.id, interactables, this.teleporterRrState);
				const dest = resolved.dest;
				if (dest) {
					this.teleportCooldown = 1.3;
					const cycle = this.vehicles.getActiveCycle();
					if (cycle) {
						cycle.pos.set(dest.x, dest.y + 0.1, dest.z);
					} else {
						this.controls.setPose(dest.x, dest.y + 1.75, dest.z, this.controls.getYaw(), this.controls.getPitch());
					}
					soundEngine.playEnergyPickup();
					appState.showToast(`TELEPORT: ${resolved.fromLabel} → ${resolved.toLabel}`, 1800);
					this.emitSparks(new THREE.Vector3(dest.x, dest.y + 1, dest.z), ia.color || '#00f0ff', 14);
					break;
				}
			} else if (ia.t === 'checkpoint' && distXZ < 2.3 && dy < 3.0) {
				if (!this.raceActive) {
					this.raceActive = true;
					this.raceElapsedSec = 0;
				}
				if (!this.passedCheckpoints.has(ia.id)) {
					this.passedCheckpoints.add(ia.id);
					this.lastCheckpointSpawn = { x: ia.x, y: ia.y + 0.5, z: ia.z, ry: 0 };
					soundEngine.playEnergyPickup();
					this.emitSparks(new THREE.Vector3(ia.x, ia.y + 1.6, ia.z), '#ffe600', 10);
				}
			} else if (ia.t === 'finish' && distXZ < 2.6 && dy < 3.2) {
				const allCheckpoints = interactables.filter((x) => x.t === 'checkpoint');
				if (this.passedCheckpoints.size >= allCheckpoints.length) {
					if (this.raceActive) {
						const finishSec = Number(this.raceElapsedSec.toFixed(2));
						if (this.bestRaceSec === null || finishSec < this.bestRaceSec) {
							this.bestRaceSec = finishSec;
						}
						this.raceActive = false;
						this.passedCheckpoints.clear();
						soundEngine.playGoal(true);
						if (this.rules.purge) {
							const pHud = this.purgeEngine.getHudState(true);
							appState.recordPurgeRun(pHud.elapsedSec, pHud.altitudeM);
							appState.addCredits(50);
						}
						this.emitSparks(new THREE.Vector3(ia.x, ia.y + 1.8, ia.z), '#00ff9d', 16);
						appState.showToast(`FINISH! ${finishSec.toFixed(2)}s`, 2800);
					}
				}
			}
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
						const sp =
							this.rules.purge && !this.rules.purgeHardcore && this.lastCheckpointSpawn
								? this.lastCheckpointSpawn
								: this.pickPlaySpawn(true);
						this.controls.setPose(sp.x, Math.max(1.75, sp.y + 1.75), sp.z, sp.ry ?? 0, -0.02);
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
					this.updateAimAndPlacement(true);
				} else if (this.desyncTimer <= 0) {
					if (!this.buildMode && this.vehicles.isMounted() && !inputBlocked && !this.callbacks.isModalOpen()) {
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
						const climb = this.controls.getFlyVerticalInput();
						const stepRes = this.vehicles.update(
							dt,
							{
								forward: moveIn.forward,
								turn: moveIn.turn,
								boost: moveIn.boost,
								jumpPressed,
								climb,
								trailSurface:
									preInter.kind === 'ride'
										? { surfaceY: preInter.surfaceY, slopeTilt: preInter.slopeTilt }
										: undefined
							},
							this.camera,
							this.allObstacles,
							{
								minX: this.map.bounds.minX + 0.8,
								maxX: this.map.bounds.maxX - 0.8,
								minZ: this.map.bounds.minZ + 0.8,
								maxZ: this.map.bounds.maxZ - 0.8,
								infinite: Boolean(this.map.infinite)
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

						if (preInter.kind === 'crash' && this.rules.combat && this.hurtCooldown <= 0) {
							if (preInter.killerId && preInter.killerId !== localId) {
								networkManager.broadcastHit(preInter.killerId, preInter.killerName);
							}
							this.triggerPlayerDesync(preInter.killerName);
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
									networkManager.broadcastTrailSegment({ ...seg, scene: 'custom' });
								}
							}
						} else {
							this.trailSystem.resetRiderAnchor(localId);
						}
					} else {
						const localId = networkManager.getLocalId();
						this.trailSystem.resetRiderAnchor(localId);
						const footInter = !this.buildMode
							? this.trailSystem.evaluateActor({
									id: localId,
									x: this.camera.position.x,
									y: this.camera.position.y - 1.75,
									z: this.camera.position.z,
									speed: 0,
									radius: 0.42,
									isOnFoot: true
								})
							: ({ kind: 'none' } as const);
						this.controls.setExternalFloorY(footInter.kind === 'ride' ? footInter.surfaceY : 0);
						this.controls.update(dt);
					}
					if (this.buildMode && !this.skyCamera && this.frameCounterMod2()) {
						this.updateAimAndPlacement(false);
					}
				}
				this.trailSystem.update(dt);

				const curPos = this.getPlayerPosition();

				// Infinite chunk streaming + endless floor follower + Cyber-OS Ecosystem Props & Weather & Daemons
				if (this.map.infinite) {
					const chunkChanged = this.chunkManager.updateCenter(curPos.x, curPos.z);
					if (chunkChanged) {
						this.ecosystemSystem.syncObjects([...this.map.objects, ...this.chunkManager.getLoadedObjects()]);
						this.syncObstacles();
					}
					if (this.floorMesh) {
						this.floorMesh.position.set(Math.round(curPos.x / 32) * 32, 0, Math.round(curPos.z / 32) * 32);
					}
				}

				const ecoRes = this.ecosystemSystem.update(dt, curPos);
				const weatherEnabled =
					!this.buildMode &&
					(Boolean(this.map.infinite) || this.map.biome === 'cyber-city' || this.weatherManualActive);
				const wRes = this.weatherSystem.update(dt, curPos, ecoRes.inFirewall, weatherEnabled);
				this.weatherHudLabel = wRes.hudLabel;
				this.weatherShielded = wRes.shielded;

				if (!this.buildMode) {
					if (ecoRes.nearGcTree) appState.addEnergy(dt * 8);
					if (ecoRes.onCacheBench) appState.addEnergy(dt * 12);
					if (ecoRes.onDataBus) appState.addEnergy(dt * 10);
					if (wRes.energyDelta > 0) appState.addEnergy(wRes.energyDelta);
					else if (wRes.energyDelta < 0) appState.consumeEnergy(-wRes.energyDelta);
					if (wRes.hpDelta > 0) appState.heal(wRes.hpDelta);
					const combinedSpeedMul = this.speedMul * (ecoRes.onDataBus ? 1.2 : 1.0) * wRes.speedMul;
					this.controls.setMultipliers(combinedSpeedMul, this.jumpMul);
				}

				const userSpd =
					Math.hypot(curPos.x - this.lastUserMoveVec.x, curPos.z - this.lastUserMoveVec.z) / Math.max(0.008, dt);
				this.lastUserMoveVec.set(curPos.x, curPos.y, curPos.z);
				const firstFirewall = this.map.objects.find((o) => o.t === 'firewall-bldg');
				const daemonRes = this.daemonSystem.update(dt, this.camera, {
					x: curPos.x,
					y: curPos.y,
					z: curPos.z,
					yaw: curPos.yaw,
					speed: userSpd,
					ddosActive: wRes.state === 'ddos-storm',
					shelterPos: firstFirewall ? { x: firstFirewall.x, z: firstFirewall.z } : null,
					bounds: this.map.infinite ? null : this.map.bounds
				});
				this.hoveredDaemonLabel = daemonRes.hoveredLabel;

				// Dino-Run volcanic sky mood + subtle camera shake
				const dinoMood = !this.buildMode && this.rules.purge && this.rules.purgeVariant === 'dino-run';
				if (this.scene.background instanceof THREE.Color) {
					this.scene.background.setHex(dinoMood ? 0x1a040a : 0x010409);
				}
				if (this.scene.fog instanceof THREE.FogExp2) {
					this.scene.fog.color.setHex(dinoMood ? 0x26060d : 0x010409);
				}

				if (!this.buildMode) {
					const purgeRes = this.purgeEngine.update(
						dt,
						{
							x: curPos.x,
							z: curPos.z,
							feetY: curPos.y - 1.75,
							headY: curPos.y + 0.15,
							radius: 0.45
						},
						false
					);
					if (purgeRes.cameraShake > 0.02) {
						this.camera.position.x += Math.sin(performance.now() * 0.06) * purgeRes.cameraShake * 0.14;
						this.camera.position.y += Math.cos(performance.now() * 0.08) * purgeRes.cameraShake * 0.1;
					}
					if (purgeRes.newlyDissolved.length > 0) {
						this.mapRenderer.build(this.map, {
							excludeIndices: this.purgeEngine.getDissolvedIndices(),
							skipDynamicBehaviors: true
						});
					}
					this.syncObstacles();
					const carry = purgeRes.riderCarry;
					if (carry.dx !== 0 || carry.dy !== 0 || carry.dz !== 0) {
						const activeCycleCarry = this.vehicles.getActiveCycle();
						if (activeCycleCarry) {
							activeCycleCarry.pos.x += carry.dx;
							activeCycleCarry.pos.y = Math.max(0, activeCycleCarry.pos.y + carry.dy);
							activeCycleCarry.pos.z += carry.dz;
						} else if (this.desyncTimer <= 0) {
							this.controls.translatePosition(carry.dx, carry.dy, carry.dz);
						}
					}
					if (purgeRes.hitDynamicJumpPad && this.jumpPadCooldown <= 0) {
						this.jumpPadCooldown = 0.55;
						if (this.vehicles.isMounted()) this.vehicles.applyVerticalImpulse(16);
						else this.controls.applyVerticalImpulse(16);
					}
					if ((purgeRes.crushed || purgeRes.inVoidHazard) && this.desyncTimer <= 0 && this.hurtCooldown <= 0) {
						this.triggerPlayerDesync(purgeRes.crushed ? 'CRUSHED BY BLOCK' : 'DIGITAL PURGE');
					}
					if (purgeRes.waveAdvanced) {
						const pHud = this.purgeEngine.getHudState(true);
						appState.addCredits(15);
						appState.recordPurgeRun(pHud.elapsedSec, pHud.altitudeM);
						soundEngine.playEnergyPickup();
						if (this.rules.purgeVariant === 'glitch') {
							appState.showToast(`WAVE ${pHud.wave} // GLITCH ESCALATION`, 2400);
							if (this.botManager.listBots().length < MAX_MAP_BOTS) {
								const angle = (pHud.wave * 2.1) % (Math.PI * 2);
								const rSpawn = Math.max(8, pHud.safeRadius * 0.6);
								this.botManager.spawnBot({
									name: `WAVE-${pHud.wave}`,
									faction: 'enemy',
									kit: pHud.wave % 2 === 0 ? 'pulse' : 'blade',
									x: Math.cos(angle) * rSpawn,
									y: 1,
									z: Math.sin(angle) * rSpawn
								});
							}
						}
					}
				}

				if (!this.buildMode && !ridingBoosting) {
					const regenMul = SKILL_KITS[appState.playerKit].energyRegenMul;
					appState.addEnergy(dt * 7 * regenMul);
				}

				const pPos = this.getPlayerPosition();
				if (!this.buildMode) {
					if (this.jumpPadCooldown <= 0) {
						const pads = this.mapRenderer.getJumpPads();
						for (let i = 0; i < pads.length; i++) {
							const pad = pads[i];
							if (Math.hypot(pPos.x - pad.x, pPos.z - pad.z) <= pad.radius && Math.abs(pPos.y - 1.75 - pad.y) < 1.8) {
								this.jumpPadCooldown = 0.55;
								if (this.vehicles.isMounted()) this.vehicles.applyVerticalImpulse(16);
								else this.controls.applyVerticalImpulse(16);
								break;
							}
						}
					}
					this.updateInteractableTriggers(dt, pPos.x, pPos.y, pPos.z);
				}

				for (let i = 0; i < this.mapEnergyNodes.length; i++) {
					const n = this.mapEnergyNodes[i];
					if (n.cooldown > 0) {
						n.cooldown -= dt;
						if (n.cooldown <= 0) n.mesh.visible = true;
						continue;
					}
					n.mesh.rotation.y += dt * 2.2;
					const nodeMagnet = SKILL_KITS[appState.playerKit].autoInteract ? 4.6 : 1.8;
					if (!this.buildMode && Math.hypot(pPos.x - n.def.x, pPos.z - n.def.z) < nodeMagnet && Math.abs(pPos.y - 1.75 - n.def.y) < 2.6) {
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

			const isGlidingNow = !this.buildMode && !this.vehicles.isMounted() && this.controls.isGliding();
			this.gliderRig.update(dt, isGlidingNow, 0);

			this.mapRenderer.updateCulling(this.camera, 140);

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
							networkManager.broadcastTrailSegment({ ...added, scene: 'custom' });
						}
					},
					onBotTrailCrash: (_bot, killerId) => {
						if (killerId === networkManager.getLocalId()) {
							this.score += 1;
							this.combo += 1;
							appState.addCredits(25);
							appState.recordMotoWin();
							soundEngine.playGoal(true);
							this.emitCombatHud(true);
						}
					},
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
				vehicle: activeCycle ? activeCycle.kind : 'none',
				gliding: isGlidingNow,
				hasDisc: !this.hasActiveDisc(networkManager.getLocalId()),
				parryActive: this.parryTimer > 0,
				desynced: this.desyncTimer > 0
			});
			const botPeers = this.botManager.getRemotePeerStates('custom');
			this.remoteAvatars.update(
				dt,
				this.buildMode ? humanPeers : botPeers.length > 0 ? [...humanPeers, ...botPeers] : humanPeers
			);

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

	private _aimTick = 0;
	private frameCounterMod2(): boolean {
		this._aimTick = (this._aimTick + 1) & 1;
		return this._aimTick === 0;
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
		const regionSelectedCount =
			this.regionCornerA && this.regionCornerB
				? extractRegionPrefab(this.map.objects, this.regionCornerA, this.regionCornerB).blocks.length
				: 0;
		const interactables = this.map.interactables ?? [];
		const totalCheckpoints = interactables.filter((x) => x.t === 'checkpoint').length;
		const hasFinish = interactables.some((x) => x.t === 'finish');

		this.callbacks.onBuilderHud?.({
			buildMode: this.buildMode,
			skyCamera: this.skyCamera,
			skyHeight: this.skyHeight,
			tool: this.currentTool,
			rotationDeg: this.regionMode === 'stamp' ? this.regionStampRotDeg : this.rotationDeg,
			gridStep: this.gridStep,
			layerLockEnabled: this.layerLockEnabled,
			layerLockY: this.layerLockY,
			dragFillEnabled: this.dragFillEnabled,
			brushSize: { ...this.toolSizes[this.currentTool] },
			brushColor: this.toolColors[this.currentTool],
			botFaction: this.botFaction,
			botKit: this.botKit,
			botImmortal: this.botImmortal,
			regionMode: this.regionMode,
			regionCount: regionSelectedCount,
			copiedCount: this.copiedPrefab.length,
			hasHoverTarget: Boolean(this.hoveredTarget),
			hoverLabel: this.hoveredTarget?.label ?? '',
			objectCount: this.map.objects.length,
			maxObjects: MAX_MAP_OBJECTS,
			playerSpawnCount: this.map.playerSpawns?.length ?? 0,
			botCount: this.map.bots?.length ?? 0,
			canUndo: this.undoStack.length > 0,
			canRedo: this.redoStack.length > 0,
			ghostPos: {
				x: Number(this.ghostPos.x.toFixed(1)),
				y: Number(this.ghostPos.y.toFixed(1)),
				z: Number(this.ghostPos.z.toFixed(1))
			},
			mapName: this.map.name,
			mapMode: this.map.mode,
			mapHalfSize: Math.round((this.map.bounds.maxX - this.map.bounds.minX) * 0.5),
			rules: { ...this.rules },
			themeColor: this.map.theme || '#00f0ff',
			charging: this.charging,
			chargeStyle: this.chargeStyle,
			chargePct: Math.min(1, this.chargeTime / 0.55),
			discReady: !this.hasActiveDisc(networkManager.getLocalId()),
			raceActive: this.raceActive,
			raceElapsedSec: Number(this.raceElapsedSec.toFixed(2)),
			checkpointsPassed: this.passedCheckpoints.size,
			totalCheckpoints,
			hasFinish,
			bestRaceSec: this.bestRaceSec,
			isHost: this.isHost,
			allowGuestBuild: this.allowGuestBuild,
			gliding: this.controls.isGliding(),
			blockBehavior: this.blockBehavior,
			blockMoveAxis: this.blockMoveAxis,
			teleporterTagMode: this.teleporterTagMode,
			teleporterGroup: this.teleporterGroup,
			teleporterSide: this.teleporterSide,
			nextAutoTeleporterTag: getNextAutoTeleporterTag(this.map.interactables ?? []),
			infiniteWorld: Boolean(this.map.infinite),
			weatherState: this.weatherSystem.getWeather(),
			daemonClass: this.daemonClass
		});
	}

	private emitCombatHud(force: boolean) {
		const now = performance.now();
		if (!force && now - this.lastCombatHudAt < 90) return;
		this.lastCombatHudAt = now;
		const pPos = this.getPlayerPosition();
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
			botCount: this.botManager.listBots().length,
			purgeHud: !this.buildMode && this.rules.purge ? this.purgeEngine.getHudState(true, pPos.z) : undefined,
			trailsActive: this.rules.trails && !this.buildMode,
			trailLifeSec: this.rules.trailLifeSec,
			trailRemainingSec: this.rules.trails && !this.buildMode ? this.trailSystem.getLatestRemainingSec() : null,
			hoveredDaemonLabel: !this.buildMode ? this.hoveredDaemonLabel : null,
			weatherLabel: !this.buildMode ? this.weatherHudLabel : null,
			weatherShielded: this.weatherShielded
		});
	}

	private emitVehicleHud(speedKmh: number, boosting: boolean, force = false) {
		const now = performance.now();
		if (!force && now - this.lastVehicleHudAt < 100) return;
		this.lastVehicleHudAt = now;
		const mounted = this.vehicles.isMounted();
		const active = this.vehicles.getActiveCycle();
		const pos = this.getPlayerPosition();
		const near = !this.buildMode && !mounted && Boolean(this.vehicles.findNearestCycle(pos.x, pos.z));
		this.callbacks.onVehicleHud?.({
			mounted,
			vehicleKind: active ? active.kind : 'none',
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
		if (this.floorMat) this.floorMat.uniforms.uGridColor.value.set(hex);
		if (this.borderWallEdges) {
			(this.borderWallEdges.material as THREE.LineBasicMaterial).color.set(hex);
		}
		this.handMat.color.set(hex);
		this.previewMat.color.set(hex);
		this.gliderRig.setColor(hex);
		this.emitBuilderHud(true);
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
		if (kind === 'copter') {
			const c = this.vehicles.spawnCopter(sx, sy, sz, yaw, color);
			return { ok: true, label: 'NeoCopter', pos: { x: c.pos.x, y: c.pos.y, z: c.pos.z, yaw: c.yaw } };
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
		if (!this.rules.trails) this.trailSystem.clear();
		this.purgeEngine?.syncToMap(this.map, this.rules, this.purgeSeed);
		if (this.isHost && this.rules.purge) {
			networkManager.broadcastPurgeSync({
				sceneId: this.sceneId,
				seed: this.purgeSeed,
				variant: this.rules.purgeVariant,
				collapseStyle: this.rules.purgeCollapseStyle,
				endless: this.rules.purgeEndless,
				hardcore: this.rules.purgeHardcore,
				startedAt: Date.now()
			});
		}
		this.emitLiveOp({ op: 'set-snapshot', map: this.getMapSnapshot() });
		this.emitCombatHud(true);
		this.emitBuilderHud(true);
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
		if (!this.rules.trails) this.trailSystem.clear();
		this.purgeEngine?.syncToMap(this.map, this.rules, this.purgeSeed);
		this.emitCombatHud(true);
		this.emitBuilderHud(true);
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
		appState.registerSceneRuleHandler(null);
		appState.resetCombatHud();
		appState.mountedVehicle = 'none';
		appState.gliding = false;
		appState.customCoopBuild = false;
		cancelAnimationFrame(this.rafId);
		this.unsubThrow();
		this.unsubMapOp();
		this.unsubMapReq();
		this.unsubTrail();
		this.unsubPurge();
		this.unsubParry();
		this.unsubHit();
		this.unsubClash();
		this.trailSystem.dispose();
		this.purgeEngine.dispose();
		this.chunkManager.dispose();
		this.ecosystemSystem.dispose();
		this.weatherSystem.dispose();
		this.daemonSystem.dispose();
		this.container.removeEventListener('mousedown', this.onMouseDown);
		this.container.removeEventListener('mousemove', this.onMouseMove);
		this.container.removeEventListener('wheel', this.onWheel);
		this.container.removeEventListener('contextmenu', this.onContextMenu);
		this.container.removeEventListener('touchstart', this.onSkyTouchStart);
		this.container.removeEventListener('touchmove', this.onSkyTouchMove);
		this.container.removeEventListener('touchend', this.onSkyTouchEnd);
		window.removeEventListener('mousemove', this.onWindowMouseMove);
		window.removeEventListener('mouseup', this.onMouseUp);
		window.removeEventListener('keydown', this.onKeyDown);
		document.removeEventListener('visibilitychange', this.onVisibilityChange);
		this.resizeObserver.disconnect();
		this.controls.dispose();
		this.gliderRig.dispose();
		this.vehicles.dispose();
		this.spawner.dispose();
		this.remoteAvatars.dispose();
		this.mapRenderer.dispose();
		this.clearGroups();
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
		this.pickBoxGeo.dispose();
		this.pickMat.dispose();
		this.hoverWireGeo.dispose();
		this.hoverWireMat.dispose();
		this.regionWireMat.dispose();
		this.dragPreviewGeo.dispose();
		this.dragPreviewMat.dispose();
		this.stampPreviewMat.dispose();
		for (const sp of this.sparks) sp.mat.dispose();
		for (const d of this.floorDisposables) d.dispose();
		for (const d of this.coreDisposables) d.dispose();
		this.disposeContextListeners?.();
		disposeWebGLRenderer(this.renderer);
		this.renderer.domElement.remove();
	}
}
