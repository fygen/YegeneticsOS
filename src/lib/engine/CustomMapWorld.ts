import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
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
import {
	generateCyberCityCorruptedZones,
	generateFrontierZones,
	generateOsmAnomalyPockets,
	type CorruptedZoneState,
	type LiberationPath
} from '$lib/engine/CorruptedZoneMath';
import { CorruptedZoneSystem } from '$lib/engine/CorruptedZoneSystem';
import { resolveInteractPriority } from '$lib/engine/InteractPriority';
import {
	ArchSectorManager
} from '$lib/engine/arch/ArchSectorManager';
import { ArchAtmosphere } from '$lib/engine/arch/ArchAtmosphere';
import { PLAYABLE_ARCH_MODULES } from '$lib/engine/arch/ArchModuleCatalog';
import { createModuleHologramGhost } from '$lib/engine/arch/ArchModuleRenderer';
import type { ArchBiomeId, ArchModuleDef, ArchModuleKind } from '$lib/engine/arch/ArchTerrainMath';
import { BotQuestManager, type BotQuestKind } from '$lib/engine/BotQuestSystem';
import { DynamicSpawner, type DynamicPropKind } from '$lib/engine/DynamicSpawner';
import { EcosystemPropSystem } from '$lib/engine/EcosystemPropSystem';
import { applyMapLiveOp, canPeerApplyLiveOp, type MapLiveOp } from '$lib/engine/MapLiveSync';
import { OsmWorldManager, type OsmHudState, type OsmInspectTarget } from '$lib/engine/osm/OsmWorldManager';
import { latLonToLocalMeters, type OsmVisualStyle } from '$lib/engine/osm/OsmGeoMath';
import { computeSpawnBesidePeer, isSameWorldPeer, shouldRespondToMapSync } from '$lib/engine/PortalHubMath';
import { NeonTrailSystem } from '$lib/engine/NeonTrailSystem';
import { PacketWeatherSystem } from '$lib/engine/PacketWeatherSystem';
import { ProceduralChunkManager } from '$lib/engine/ProceduralChunkManager';
import {
	CityInteractiveSystem,
	type ActiveElevatorShaftInfo
} from '$lib/engine/CityInteractiveSystem';
import type { CodeRepairChallengeState } from '$lib/engine/CodeRepairChallenge';
import type { CircuitPuzzleState } from '$lib/engine/PowerGridPuzzle';
import {
	getBiomeAtmosphereProfile,
	getCyberCityBiomeAtWorld
} from '$lib/engine/ProceduralChunkMath';
import { createStarterMap } from '$lib/engine/MapSlotStore';
import { PurgeCollapseEngine } from '$lib/engine/PurgeCollapseEngine';
import {
	buildTeleporterLinks,
	getDisplayTeleporterTag,
	getNextAutoTeleporterTag,
	parseTeleporterTag,
	resolveTeleporterDestination
} from '$lib/engine/TeleporterGraph';
import { VoxelSectorManager, type VoxelRaycastHit } from '$lib/engine/voxel/VoxelSectorManager';
import {
	packVoxel,
	SECTOR_MIN_Y,
	unpackFlags,
	VOXEL_FLAG_UNBREAKABLE,
	VOXEL_PALETTE_BLOCKS,
	VoxelBlockId
} from '$lib/engine/voxel/VoxelTypes';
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
import {
	BOT_DENSITY_LIMITS,
	type BotDensity,
	type BotFaction,
	type DaemonClass,
	type DiscThrowEvent,
	type GravityMode,
	type MapBlockBehavior,
	type PacketWeatherState,
	type PerfTelemetry,
	type PurgeCollapseStyle,
	type PurgeVariant,
	type QualityLevel,
	type SkillKitId,
	type SpawnableEntityKind,
	type SwingStyle,
	type WorldPresetId
} from '$lib/types';

export type BuilderToolKind =
	| MapObjectKind
	| 'cycle'
	| 'copter'
	| 'energy-node'
	| 'bot'
	| 'bot-spawner'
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
	'bot-spawner',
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
	voxelWorld: boolean;
	selectedVoxelBlock: number;
	voxelBufferCount: number;
	voxelBiomeLabel: string;
	archWorld: boolean;
	selectedArchKind: ArchModuleKind;
	archRotationDeg: number;
	nearBotLabel: string | null;
	activeBotCard: {
		id: string;
		pid: number;
		daemonClass: DaemonClass;
		statusLabel: string;
		following: boolean;
		quickSummary: string;
		canFollow: boolean;
		scriptRaw?: string;
		scriptRunning?: boolean;
		scriptStatus?: string;
	} | null;
	activeCodeTerminal: CodeRepairChallengeState | null;
	osmHud?: OsmHudState | null;
	activeOsmInspect?: OsmInspectTarget | null;
	osmAnomalyMarkers?: Array<{ id: string; lat: number; lon: number; liberated: boolean }>;
	activeCorruptedHud?: {
		id: string;
		label: string;
		relaysDisabled: number;
		relaysTotal: number;
		corePct: number;
		corruptedRemaining: number;
		enemyDoorsOpen: number;
		liberated: boolean;
		prompt: string | null;
	} | null;
	activeQuest: {
		titleKey: string;
		progress: number;
		target: number;
		rewardCredits: number;
		targetBiome?: string;
		distM: number | null;
	} | null;
	cityPrompt: string | null;
	activeElevator: {
		id: string;
		buildingName: string;
		currentY: number;
		maxUnlockedY: number;
		floors: Array<{ label: string; y: number; locked: boolean }>;
	} | null;
	activeCircuitPuzzle: {
		id: string;
		label: string;
		tier: 1 | 2;
		size: number;
		chunkKey: string;
		unlocksElevator: boolean;
		solved: boolean;
		rewardCredits: number;
		rewardEnergy: number;
		startRow: number;
		endRow: number;
		cells: Array<{
			row: number;
			col: number;
			kind: string;
			rot: number;
			mask: number;
			powered: boolean;
			isStart: boolean;
			isEnd: boolean;
		}>;
	} | null;
	navHud: {
		playerX: number;
		playerZ: number;
		playerYaw: number;
		seed: number;
		poweredChunks: string[];
		waypoint: { x: number; z: number } | null;
		markers: Array<{ id: string; kind: string; x: number; z: number; solved: boolean }>;
		progress: { powered: number; antennas: number; terminals: number; reactors: number; lamps: number };
	} | null;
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
	'bot-spawner': { sx: 2.8, sy: 3.2, sz: 0.8, color: '#ff2244' },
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
	private voxelManager: VoxelSectorManager | null = null;
	private voxelHit: VoxelRaycastHit | null = null;
	private voxelAimWire: THREE.LineSegments;
	private voxelCompilePreview: THREE.Mesh;
	private voxelPullParticles: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; vel: THREE.Vector3; life: number }> = [];
	private selectedVoxelBlock: number = VoxelBlockId.PCB_TRACE;
	private voxelBufferCount = 0;
	private voxelBiomeLabel = 'RAM-PLAINS';
	private archManager: ArchSectorManager | null = null;
	private archAtmosphere: ArchAtmosphere | null = null;
	private osmManager: OsmWorldManager | null = null;
	private osmDayLights: THREE.Group | null = null;
	private activeOsmInspect: OsmInspectTarget | null = null;
	private wasOsmUnderwater = false;
	private bloomComposer: EffectComposer | null = null;
	private bloomPass: UnrealBloomPass | null = null;
	private archAimedModule: ArchModuleDef | null = null;
	private archCompileSpot: { x: number; y: number; z: number } | null = null;
	private archGhostGroup: THREE.Group | null = null;
	private archAimWire: THREE.LineSegments;
	private selectedArchKind: ArchModuleKind = 'light-bridge';
	private archRotationDeg = 0;
	private botQuestManager = new BotQuestManager();
	private activeBotCard: BuilderHudState['activeBotCard'] = null;
	private botSpeedBoostTimer = 0;
	private botShieldTimer = 0;
	private waypointBeam: THREE.Mesh;
	private waypointTarget: { x: number; y: number; z: number; timer: number } | null = null;
	private sectorPopTimer = 0;
	private ecosystemSystem: EcosystemPropSystem;
	private weatherSystem: PacketWeatherSystem;
	private daemonSystem: CyberDaemonSystem;
	private corruptedZones: CorruptedZoneSystem;
	private zoneSyncTimer = 0;
	private spawnedZoneBotIds = new Set<string>();
	private customSpawnerCooldowns = new Map<string, number>();
	private activeCorruptedHud: BuilderHudState['activeCorruptedHud'] = null;
	private osmAnomalyMarkers: Array<{ id: string; lat: number; lon: number; liberated: boolean }> = [];
	private insideCorruptedZone = false;
	private frontlineCombatActive = false;
	private wasInsideCorruptedZone = false;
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
	private cityInteractive: CityInteractiveSystem;
	private cityPrompt: string | null = null;
	private activeElevatorShaft: ActiveElevatorShaftInfo | null = null;
	private elevatorPanelOpen = false;
	private elevatorGlideTargetY: number | null = null;
	private activeCircuitPuzzleState: { puzzle: CircuitPuzzleState; chunkKey: string; unlocksElevator: boolean } | null = null;
	private activeCodeChallenge: { challenge: CodeRepairChallengeState; chunkKey: string } | null = null;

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
	private osmGeohashTimer = 0;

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
	private hostPeerId: string | null = null;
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
		options?: {
			startInBuilder?: boolean;
			quality?: QualityLevel;
			isTouch?: boolean;
			isHost?: boolean;
			allowGuestBuild?: boolean;
			hostPeerId?: string | null;
			spawnBesidePeer?: { x: number; y: number; z: number; yaw: number } | null;
		}
	) {
		this.container = container;
		this.callbacks = callbacks;
		this.qualityMode = options?.quality ?? 'auto';
		this.isTouch = options?.isTouch ?? false;
		this.buildMode = options?.startInBuilder ?? true;
		this.isHost = options?.isHost ?? true;
		this.hostPeerId = options?.hostPeerId ?? null;
		this.allowGuestBuild =
			typeof options?.allowGuestBuild === 'boolean'
				? options.allowGuestBuild
				: this.isHost && (initialMap.mode === 'sandbox' || this.buildMode);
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

		try {
			const composer = new EffectComposer(this.renderer);
			composer.setPixelRatio(this.currentDpr);
			composer.setSize(width, height);
			composer.addPass(new RenderPass(this.scene, this.camera));
			const bloomScale = this.isTouch ? 0.5 : 1.0;
			const bloomPass = new UnrealBloomPass(
				new THREE.Vector2(Math.max(1, Math.floor(width * bloomScale)), Math.max(1, Math.floor(height * bloomScale))),
				this.isTouch ? 0.34 : 0.46,
				0.42,
				0.58
			);
			composer.addPass(bloomPass);
			composer.addPass(new OutputPass());
			this.bloomComposer = composer;
			this.bloomPass = bloomPass;
		} catch {
			this.bloomComposer = null;
			this.bloomPass = null;
		}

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
				this.triggerInteract();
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
		const startSpawn = options?.spawnBesidePeer
			? computeSpawnBesidePeer(options.spawnBesidePeer, this.map.bounds, Boolean(this.map.infinite))
			: this.pickPlaySpawn(false);
		if (options?.spawnBesidePeer) {
			appState.pendingJoinTargetPose = null;
		}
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
		this.corruptedZones = new CorruptedZoneSystem(this.scene);
		this.cityInteractive = new CityInteractiveSystem(this.scene);
		this.scene.add(this.chunkManager.group);
		this.voxelManager = new VoxelSectorManager(this.scene, this.isTouch);
		this.osmManager = new OsmWorldManager(this.scene, this.isTouch);
		const dayGroup = new THREE.Group();
		const dayHemi = new THREE.HemisphereLight(0xf2f8ff, 0x8d8978, 1.35);
		const daySun = new THREE.DirectionalLight(0xfff7e6, 1.25);
		daySun.position.set(160, 260, 140);
		dayGroup.add(dayHemi, daySun);
		dayGroup.visible = false;
		this.osmDayLights = dayGroup;
		this.scene.add(dayGroup);
		this.archAtmosphere = new ArchAtmosphere(this.scene, this.renderer);
		this.archManager = new ArchSectorManager(this.scene);
		this.archAimWire = new THREE.LineSegments(
			this.hoverWireGeo,
			new THREE.LineBasicMaterial({ color: '#ff3366' })
		);
		this.archAimWire.visible = false;
		this.archGhostGroup = createModuleHologramGhost(this.selectedArchKind, '#00f0ff');
		this.archGhostGroup.visible = false;
		const beamGeo = new THREE.CylinderGeometry(0.18, 0.9, 44, 10, 1, true);
		this.coreDisposables.push(beamGeo);
		this.waypointBeam = new THREE.Mesh(
			beamGeo,
			new THREE.MeshBasicMaterial({
				color: '#00ff9d',
				transparent: true,
				opacity: 0.42,
				side: THREE.DoubleSide,
				depthWrite: false
			})
		);
		this.waypointBeam.visible = false;
		this.scene.add(this.archAimWire, this.archGhostGroup, this.waypointBeam);
		this.voxelAimWire = new THREE.LineSegments(
			this.hoverWireGeo,
			new THREE.LineBasicMaterial({ color: '#ff3366' })
		);
		this.voxelAimWire.visible = false;
		this.voxelCompilePreview = new THREE.Mesh(
			this.ghostUnitGeo,
			new THREE.MeshBasicMaterial({ color: '#00f0ff', transparent: true, opacity: 0.34 })
		);
		this.voxelCompilePreview.visible = false;
		this.scene.add(this.voxelAimWire, this.voxelCompilePreview);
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
			const senderIsHost = this.hostPeerId ? pkt.fromId === this.hostPeerId : !this.isHost;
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
			if (pkt.payload.op === 'voxel-set') {
				const resV = applyMapLiveOp(this.map, pkt.payload);
				this.map.voxelDeltas = resV.map.voxelDeltas;
				this.voxelManager?.setVoxelWorld(pkt.payload.x, pkt.payload.y, pkt.payload.z, pkt.payload.val);
				return;
			}
			if (pkt.payload.op === 'arch-add') {
				const resA = applyMapLiveOp(this.map, pkt.payload);
				this.map.archModules = resA.map.archModules;
				this.archManager?.addUserModule(pkt.payload.module);
				this.syncObstacles();
				return;
			}
			if (pkt.payload.op === 'arch-del') {
				const resD = applyMapLiveOp(this.map, pkt.payload);
				this.map.archModules = resD.map.archModules;
				this.map.removedArchIds = resD.map.removedArchIds;
				this.archManager?.removeModuleById(pkt.payload.id);
				this.syncObstacles();
				return;
			}
			const res = applyMapLiveOp(this.map, pkt.payload);
			if (res.osmFloorOp) {
				const updated = this.osmManager?.setBuildingFloorsOverride(res.osmFloorOp.buildingKey, res.osmFloorOp.floors);
				if (updated && this.activeOsmInspect?.buildingKey === res.osmFloorOp.buildingKey) {
					this.activeOsmInspect = updated;
					this.emitBuilderHud(true);
				}
				return;
			}
			if (res.liberatedZoneId) {
				const z = this.corruptedZones.markZoneLiberated(res.liberatedZoneId);
				if (z) this.convertZoneBotsToFriendly(z);
				appState.recordCityProgress({ liberatedZoneId: res.liberatedZoneId });
				appState.showToast(`🛡️ ${pkt.fromName} ANOMALİ BÖLGESİNİ GÜVENLİ YAPTI!`, 2600);
				this.emitBuilderHud(true);
				return;
			}
			if (res.poweredChunkOp) {
				const { cx, cz, solvedId } = res.poweredChunkOp;
				const key = `${cx},${cz}`;
				this.cityInteractive?.applyRemoteChunkPower(key, solvedId);
				this.applyChunkPowerRestoration(key, false, solvedId);
				appState.showToast(`⚡ ${pkt.fromName} BİR BÖLGEYİ AYDINLATTI!`, 2600);
				this.emitBuilderHud(true);
				return;
			}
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
		this.unsubMapReq = networkManager.onMapSyncRequest((fromId, targetPeerId) => {
			if (
				!shouldRespondToMapSync({
					isHost: this.isHost,
					localPeerId: networkManager.getLocalId(),
					targetPeerId
				})
			) {
				return;
			}
			networkManager.broadcastCustomMap(this.getMapSnapshot(), false, fromId);
			if (this.allowGuestBuild || targetPeerId) {
				networkManager.broadcastMapOp({
					mapId: this.map.id,
					rev: this.mapRev,
					payload: { op: 'coop-perm', allowGuestBuild: this.allowGuestBuild }
				});
			}
		});
		if (!this.isHost && !options?.spawnBesidePeer) {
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
		this.publishWorldPresence();
		this.startLoop();
		this.emitBuilderHud(true);
		this.emitCombatHud(true);
		this.emitVehicleHud(0, false, true);
	}

	private publishWorldPresence() {
		networkManager.setActiveWorldMeta({
			mapId: this.map.id,
			mapName: this.map.name,
			mapMode: this.map.mode,
			objectCount: this.map.objects.length,
			allowGuestBuild: this.allowGuestBuild
		});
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
		const span = this.map.infinite ? 420 : Math.max(sizeX, sizeZ, 96) + 24;

		const floorGeo = new THREE.PlaneGeometry(span, span);
		const floorMat = new THREE.ShaderMaterial({
			uniforms: {
				uGridColor: { value: new THREE.Color(this.map.theme || '#00e5ff') },
				uBgColor: { value: new THREE.Color('#030812') },
				uFogColor: { value: new THREE.Color('#050e1c') }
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
				uniform vec3 uFogColor;
				void main() {
					vec2 fine = abs(fract(vWorldPos.xz * 0.5 - 0.5) - 0.5);
					float fineLine = 1.0 - smoothstep(0.0, 0.032, min(fine.x, fine.y));

					vec2 major = abs(fract(vWorldPos.xz * 0.0625 - 0.5) - 0.5);
					float majorLine = 1.0 - smoothstep(0.0, 0.014, min(major.x, major.y));

					vec3 viewDir = normalize(cameraPosition - vWorldPos);
					vec2 reflUV = vWorldPos.xz * 0.14 - viewDir.xz * 2.8;
					float streak = pow(max(0.0, sin(reflUV.x * 1.9 + cos(reflUV.y * 1.1))), 8.0) * 0.09;

					float dist = length(vWorldPos.xz - cameraPosition.xz);
					float lineFade = exp(-dist * 0.011);
					float mist = clamp(1.0 - exp(-pow(dist * 0.0052, 2.0)), 0.0, 0.96);

					vec3 base = uBgColor + vec3(0.0, 0.06, 0.1) * streak;
					vec3 gridGlow = uGridColor * (fineLine * 0.22 + majorLine * 0.65) * lineFade;
					gl_FragColor = vec4(mix(base + gridGlow, uFogColor, mist), 1.0);
				}
			`
		});
		this.floorMat = floorMat;
		this.floorMesh = new THREE.Mesh(floorGeo, floorMat);
		this.floorMesh.rotation.x = -Math.PI / 2;
		this.floorMesh.position.set(cx, 0, cz);
		this.floorMesh.visible = !this.map.voxelWorld;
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

	private isLegacyCityMap(): boolean {
		return Boolean(this.map.infinite && this.map.biome === 'cyber-city') && !this.map.voxelWorld && !this.map.osmWorld;
	}

	private isArchWorldMap(): boolean {
		return Boolean(this.map.archWorld) && this.map.biome !== 'cyber-city' && !this.map.osmWorld;
	}

	private isOsmWorldMap(): boolean {
		return Boolean(this.map.osmWorld);
	}

	private applyOsmAtmosphere(style: OsmVisualStyle) {
		this.wasOsmUnderwater = false;
		if (style === 'daylight') {
			this.archAtmosphere?.setActive(false);
			if (this.osmDayLights) this.osmDayLights.visible = true;
			this.scene.environment = null;
			this.scene.background = new THREE.Color(0xb8dcf5);
			this.scene.fog = new THREE.FogExp2(0xc7e3f7, 0.00145);
			this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
			this.renderer.toneMappingExposure = 1.05;
			if (this.bloomPass) this.bloomPass.strength = 0.04;
		} else {
			if (this.osmDayLights) this.osmDayLights.visible = false;
			this.archAtmosphere?.setGameSkylineVisible(false);
			this.archAtmosphere?.setActive(true);
			this.scene.environment = this.archAtmosphere?.getEnvMap() ?? null;
			this.scene.background = new THREE.Color(0x020712);
			this.scene.fog = new THREE.FogExp2(0x040d1b, 0.0028);
			this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
			this.renderer.toneMappingExposure = 1.02;
			if (this.bloomPass) this.bloomPass.strength = 0.32;
		}
		if (this.camera.far < 820) {
			this.camera.far = 900;
			this.camera.updateProjectionMatrix();
		}
	}

	setOsmVisualStyle(style: OsmVisualStyle) {
		if (!this.isOsmWorldMap() || !this.map.osmWorld || !this.osmManager) return;
		this.map.osmWorld.style = style;
		this.osmManager.setVisualStyle(style);
		this.applyOsmAtmosphere(style);
		this.emitBuilderHud(true);
	}

	toggleOsmVisualStyle(): OsmVisualStyle {
		const next: OsmVisualStyle = this.osmManager?.getVisualStyle() === 'daylight' ? 'cyber' : 'daylight';
		this.setOsmVisualStyle(next);
		return next;
	}

	closeOsmInspect() {
		this.activeOsmInspect = null;
		this.emitBuilderHud(true);
	}

	calibrateOsmBuildingFloors(buildingKey: string, delta: number) {
		if (!this.isOsmWorldMap() || !this.osmManager) return;
		const curFloors = this.activeOsmInspect?.floors ?? 5;
		const nextFloors = Math.max(1, Math.min(80, curFloors + delta));
		const updated = this.osmManager.setBuildingFloorsOverride(buildingKey, nextFloors);
		if (updated) {
			this.activeOsmInspect = updated;
			soundEngine.playUiClick();
			this.emitLiveOp({ op: 'osm-floor', buildingKey, floors: nextFloors });
			this.emitBuilderHud(true);
		}
	}

	dropOsmWaypointAtLatLon(lat: number, lon: number) {
		if (!this.isOsmWorldMap() || !this.map.osmWorld || !this.osmManager) return;
		const m = latLonToLocalMeters(lat, lon, this.map.osmWorld.lat, this.map.osmWorld.lon);
		const gy = this.osmManager.sampleWorldHeight(m.x, m.z);
		this.waypointTarget = { x: m.x, y: gy, z: m.z, timer: 90 };
		soundEngine.playUiClick();
		appState.showToast(`◆ WAYPOINT (${lat.toFixed(4)}, ${lon.toFixed(4)})`, 2200);
		this.emitBuilderHud(true);
	}

	teleportToOsmLatLon(lat: number, lon: number) {
		if (!this.isOsmWorldMap() || !this.map.osmWorld || !this.osmManager) return;
		const m = latLonToLocalMeters(lat, lon, this.map.osmWorld.lat, this.map.osmWorld.lon);
		this.osmManager.update(m.x, m.z, 0.016);
		const gy = this.osmManager.sampleWorldHeight(m.x, m.z);
		this.controls.setPose(m.x, Math.max(gy + 1.9, this.osmManager.getSeaLevelWorldY() + 1.8), m.z, this.controls.getYaw(), -0.04);
		soundEngine.playGoal(true);
		appState.showToast(`⚡ (${lat.toFixed(4)}, ${lon.toFixed(4)})`, 2200);
		this.emitBuilderHud(true);
	}

	private rebuildFromSchema() {
		const isOsm = this.isOsmWorldMap();
		const isLegacyCity = this.isLegacyCityMap();
		if (isLegacyCity && (this.map.archWorld || this.map.objects.length === 0)) {
			delete this.map.archWorld;
			if (this.map.objects.length === 0) {
				const freshCity = createStarterMap('cyber-city');
				this.map.objects = freshCity.objects;
				if (!this.map.playerSpawns || this.map.playerSpawns.length === 0) {
					this.map.playerSpawns = freshCity.playerSpawns;
				}
				if (!this.map.vehicles || this.map.vehicles.length === 0) {
					this.map.vehicles = freshCity.vehicles;
				}
				if (!this.map.interactables || this.map.interactables.length === 0) {
					this.map.interactables = freshCity.interactables;
				}
				if (!this.map.bots || this.map.bots.length === 0) {
					this.map.bots = freshCity.bots;
				}
			}
		}
		this.mapRenderer.build(this.map, {
			excludeIndices: this.buildMode ? undefined : this.purgeEngine?.getDissolvedIndices(),
			skipDynamicBehaviors: !this.buildMode
		});
		const isArch = this.isArchWorldMap();
		const isVoxel = Boolean(this.map.voxelWorld) && !isArch && !isLegacyCity && !isOsm;
		const infEnabled = Boolean(this.map.infinite);
		const cinematicMode = isArch || isLegacyCity;
		this.controls.setInfiniteBounds(infEnabled);
		if (this.floorMesh) this.floorMesh.visible = !isVoxel && !isArch && !isOsm;
		if (this.borderWallEdges) this.borderWallEdges.visible = !infEnabled && !isVoxel && !isArch && !isOsm;
		if (isOsm && this.map.osmWorld) {
			this.applyOsmAtmosphere(this.map.osmWorld.style === 'daylight' ? 'daylight' : 'cyber');
		} else if (cinematicMode) {
			if (this.osmDayLights) this.osmDayLights.visible = false;
			this.archAtmosphere?.setGameSkylineVisible(true);
			this.archAtmosphere?.setActive(true);
			this.scene.environment = this.archAtmosphere?.getEnvMap() ?? null;
			this.scene.background = new THREE.Color(0x02060e);
			this.scene.fog = new THREE.FogExp2(0x040c18, isLegacyCity ? 0.0044 : 0.0046);
			if (this.camera.far < 600) {
				this.camera.far = 650;
				this.camera.updateProjectionMatrix();
			}
			this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
			this.renderer.toneMappingExposure = 1.0;
		} else {
			if (this.osmDayLights) this.osmDayLights.visible = false;
			this.archAtmosphere?.setActive(false);
			this.scene.environment = null;
			this.scene.background = new THREE.Color(0x010409);
			this.scene.fog = new THREE.FogExp2(0x010409, this.rules.fog);
			if (this.camera.far > 300) {
				this.camera.far = 240;
				this.camera.updateProjectionMatrix();
			}
			this.renderer.toneMapping = THREE.NoToneMapping;
		}
		this.chunkManager.setRadius(isLegacyCity && !this.isTouch ? 3 : 2);
		if (this.osmManager) {
			if (isOsm && this.map.osmWorld) {
				this.osmManager.configure(this.map.osmWorld, (groundY) => {
					const cur = this.getPlayerPosition();
					if (Math.hypot(cur.x, cur.z) < 16) {
						this.controls.setPose(cur.x, groundY + 1.85, cur.z, this.controls.getYaw(), -0.05);
					}
					this.vehicles.regroundAll((vx, vz) => this.osmManager!.sampleWorldHeight(vx, vz));
					this.emitBuilderHud(true);
				});
				const osmCol = this.osmManager.createCollider();
				this.controls.setVoxelCollider(osmCol, -120);
				this.vehicles.setVoxelCollider(osmCol);
			} else {
				this.osmManager.clear();
				this.activeOsmInspect = null;
			}
		}
		if (this.archManager) {
			if (isArch) {
				this.archManager.configure(
					this.map.seed ?? 2027,
					this.map.archModules,
					this.map.removedArchIds,
					this.isTouch
				);
				const archGroundCollider = {
					isSolid: () => false,
					getSupportY: (x: number, z: number) => this.archManager!.getGroundHeight(x, z)
				};
				this.controls.setVoxelCollider(archGroundCollider, -24);
				this.vehicles.setVoxelCollider(archGroundCollider);
			} else {
				this.archManager.clear();
			}
		}
		if (this.voxelManager) {
			if (isVoxel) {
				this.voxelManager.configure(this.map.seed ?? 2027, this.map.voxelDeltas);
				const vCol = {
					isSolid: (wx: number, wy: number, wz: number) => this.voxelManager!.isSolidWorld(wx, wy, wz),
					getSupportY: (x: number, z: number, feetY: number, radius?: number) =>
						this.voxelManager!.getSupportY(x, z, feetY, radius)
				};
				this.controls.setVoxelCollider(vCol, SECTOR_MIN_Y);
				this.vehicles.setVoxelCollider(vCol);
			} else if (!isArch && !isOsm) {
				this.voxelManager.clear();
				this.controls.setVoxelCollider(null, 0);
				this.vehicles.setVoxelCollider(null);
			} else {
				this.voxelManager.clear();
			}
		}
		this.chunkManager.configure({
			enabled: infEnabled && !isVoxel && !isArch && !isOsm,
			seed: this.map.seed ?? 2027,
			biome: this.map.biome ?? 'cyber-city',
			removedIds: this.map.removedProceduralIds
		});
		if (infEnabled && !isVoxel && !isArch && !isOsm) {
			const curP = this.getPlayerPosition();
			this.chunkManager.hydratePoweredChunks(appState.cityProgress.poweredChunks);
			this.chunkManager.updateCenter(curP.x, curP.z, true);
		}
		this.cityInteractive?.syncChunks(
			isOsm ? [] : this.chunkManager.getLoadedChunkCoords(),
			this.map.seed ?? 2027,
			this.map.biome ?? 'grid',
			isLegacyCity
		);
		if (isLegacyCity) {
			this.cityInteractive?.hydrateProgress(
				appState.cityProgress.poweredChunks,
				appState.cityProgress.solvedIds
			);
		}
		const combinedObjects =
			infEnabled && !isVoxel && !isArch && !isOsm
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
		this.corruptedZones.clear();
		this.spawnedZoneBotIds.clear();
		this.customSpawnerCooldowns.clear();
		this.activeCorruptedHud = null;
		this.osmAnomalyMarkers = [];
		this.insideCorruptedZone = false;
		this.frontlineCombatActive = false;
		this.wasInsideCorruptedZone = false;
		this.zoneSyncTimer = 99;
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
				this.botManager.spawnBot({
					...b,
					maxHp: b.maxHp ?? (this.map.corruptedFrontier ? 3 : 1)
				});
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
		const maxDaemons = this.isOsmWorldMap() ? 0 : BOT_DENSITY_LIMITS[appState.botDensity];
		this.daemonSystem.setMaxDaemons(maxDaemons);
		if (
			!this.buildMode &&
			!this.isOsmWorldMap() &&
			maxDaemons > 0 &&
			spawnedDaemonsCount === 0 &&
			(this.map.infinite || this.map.biome === 'cyber-city')
		) {
			const starters: Array<[DaemonClass, number, number, number]> = [
				['crawler-guide', 4, 1.6, 4],
				['garbage-collector', -6, 0, 2],
				['firewall-guard', -9, 0, -6],
				['data-runner', 8, 0, -4],
				['cron-swarm', 0, 2.2, -8]
			];
			for (let i = 0; i < Math.min(starters.length, maxDaemons); i++) {
				const [cls, sx, sy, sz] = starters[i];
				this.daemonSystem.spawnDaemon(cls, sx, sy, sz);
			}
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
			} else if (ia.t === 'bot-spawner') {
				const isFriendly = ia.faction === 'friendly';
				const col = ia.color || (isFriendly ? '#00ff9d' : '#ff2244');
				const armorMat = new THREE.MeshBasicMaterial({ color: '#090e1a' });
				const edgeMat = new THREE.LineBasicMaterial({ color: col });
				const padMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.42 });
				const jambGeo = new THREE.BoxGeometry(0.4, 3.1, 0.72);
				const jambEdge = new THREE.EdgesGeometry(jambGeo);
				const lintelGeo = new THREE.BoxGeometry(2.75, 0.44, 0.78);
				const lintelEdge = new THREE.EdgesGeometry(lintelGeo);
				const padGeo = new THREE.BoxGeometry(1.9, 0.08, 0.9);
				const g = new THREE.Group();
				g.position.set(ia.x, ia.y, ia.z);
				g.rotation.y = ia.ry ?? 0;
				const leftJamb = new THREE.Mesh(jambGeo, armorMat);
				leftJamb.position.set(-1.12, 1.55, 0);
				leftJamb.add(new THREE.LineSegments(jambEdge, edgeMat));
				const rightJamb = new THREE.Mesh(jambGeo, armorMat);
				rightJamb.position.set(1.12, 1.55, 0);
				rightJamb.add(new THREE.LineSegments(jambEdge, edgeMat));
				const lintel = new THREE.Mesh(lintelGeo, armorMat);
				lintel.position.set(0, 3.18, 0);
				lintel.add(new THREE.LineSegments(lintelEdge, edgeMat));
				const pad = new THREE.Mesh(padGeo, padMat);
				pad.position.set(0, 0.05, 0.25);
				g.add(leftJamb, rightJamb, lintel, pad);
				this.interactableVisualGroup.add(g);
				this.markerDisposables.push(armorMat, edgeMat, padMat, jambGeo, jambEdge, lintelGeo, lintelEdge, padGeo);
				this.addPickBox(
					'interactable',
					i,
					{ x: ia.x, y: ia.y, z: ia.z, sx: 2.8, sy: 3.3, sz: 0.9, ry: ia.ry ?? 0 },
					`SPAWN GATE [${(ia.faction || 'enemy').toUpperCase()}]`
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
		this.publishWorldPresence();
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
			...(this.isArchWorldMap() && this.archManager ? this.archManager.getObstacles() : []),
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

	setSelectedArchKind(kind: ArchModuleKind) {
		this.selectedArchKind = kind;
		const spec = PLAYABLE_ARCH_MODULES.find((m) => m.kind === kind) ?? PLAYABLE_ARCH_MODULES[0];
		if (this.archGhostGroup) {
			const prevVis = this.archGhostGroup.visible;
			this.scene.remove(this.archGhostGroup);
			(this.archGhostGroup.userData.disposeGhost as (() => void) | undefined)?.();
			this.archGhostGroup = createModuleHologramGhost(kind, spec.color);
			this.archGhostGroup.visible = prevVis;
			this.scene.add(this.archGhostGroup);
		}
		soundEngine.playUiClick();
		this.emitBuilderHud(true);
	}

	rotateArchModule() {
		this.archRotationDeg = (this.archRotationDeg + 90) % 360;
		soundEngine.playUiClick();
		this.emitBuilderHud(true);
	}

	compileAimedArchModule(): boolean {
		if (!this.isArchWorldMap() || !this.archManager) return false;
		const spot = this.archCompileSpot;
		if (!spot) return false;
		const spec = PLAYABLE_ARCH_MODULES.find((m) => m.kind === this.selectedArchKind) ?? PLAYABLE_ARCH_MODULES[0];
		const id = `arch-${Date.now().toString(36)}-${Math.floor(Math.random() * 999)}`;
		const mod: ArchModuleDef = {
			id,
			kind: this.selectedArchKind,
			x: spot.x,
			y: spot.y,
			z: spot.z,
			ry: (this.archRotationDeg * Math.PI) / 180,
			color: spec.color,
			procedural: false
		};
		this.archManager.addUserModule(mod);
		this.map.archWorld = true;
		this.map.archModules = this.archManager.exportUserModules();
		this.syncObstacles();
		soundEngine.playEnergyPickup();
		this.emitSparks(new THREE.Vector3(spot.x, spot.y + 1.5, spot.z), spec.color, 12);
		this.emitLiveOp({ op: 'arch-add', module: mod });
		const qDone = this.botQuestManager.recordModuleCompiled();
		if (qDone) this.applyQuestCompletion(qDone.credits, qDone.buffer, qDone.titleKey);
		this.emitBuilderHud(true);
		return true;
	}

	decompileAimedArchModule(): boolean {
		if (!this.isArchWorldMap() || !this.archManager) return false;
		const hit = this.archAimedModule;
		if (!hit) return false;
		const res = this.archManager.removeModuleById(hit.id);
		if (!res.removed) return false;
		this.map.archWorld = true;
		this.map.archModules = this.archManager.exportUserModules();
		this.map.removedArchIds = this.archManager.exportRemovedIds();
		const isPrism = hit.kind === 'corrupt-prism';
		this.voxelBufferCount += isPrism ? 3 : 1;
		this.spawnVoxelPullParticles(hit.x, hit.y + 1.0, hit.z, isPrism ? '#ff2e63' : '#00f0ff');
		this.syncObstacles();
		soundEngine.playUiClick();
		this.emitLiveOp({ op: 'arch-del', id: hit.id, isProcedural: res.wasProcedural });
		if (isPrism) {
			const qDone = this.botQuestManager.recordPrismDecompiled();
			if (qDone) this.applyQuestCompletion(qDone.credits, qDone.buffer, qDone.titleKey);
		}
		this.emitBuilderHud(true);
		return true;
	}

	private applyQuestCompletion(credits: number, buffer: number, _titleKey: string) {
		appState.addCredits(credits);
		this.voxelBufferCount += buffer;
		this.waypointTarget = null;
		this.waypointBeam.visible = false;
		soundEngine.playEnergyPickup();
		appState.showToast(`QUEST COMPLETE · +${credits} CR · +${buffer} BUFFER`, 3800);
	}

	setBotDensity(density: BotDensity): void {
		const limit = this.isOsmWorldMap() ? 0 : BOT_DENSITY_LIMITS[density];
		this.daemonSystem.setMaxDaemons(limit);
		this.emitBuilderHud(true);
	}

	/**
	 * Unified interaction handler shared by PC [E] and Mobile Interact slot:
	 * Uses strict priority: Dismount -> Near Vehicle Mount -> City -> Focused Bot -> OSM Inspect.
	 */
	triggerInteract(): boolean {
		if (this.buildMode) return false;
		const p = this.getPlayerPosition();
		const isMounted = this.vehicles.isMounted();
		const nearCycle = isMounted ? null : this.vehicles.findNearestCycle(p.x, p.z, 3.8);
		const nearVehicleDistM = nearCycle ? Math.hypot(nearCycle.pos.x - p.x, nearCycle.pos.z - p.z) : null;
		const hasCityPrompt = Boolean(
			(this.isLegacyCityMap() && this.cityInteractive && this.cityPrompt) ||
				this.activeCorruptedHud?.prompt
		);
		const hoveredBot = this.daemonSystem?.getHoveredAgent() ?? null;
		let inspectedTarget: OsmInspectTarget | null = null;
		if (
			this.isOsmWorldMap() &&
			this.osmManager &&
			!isMounted &&
			nearVehicleDistM === null &&
			!hoveredBot
		) {
			this.camera.getWorldDirection(this._fwd);
			inspectedTarget = this.osmManager.inspectAimedBuildingOrPoi(this.camera.position, this._fwd, 38);
		}

		const action = resolveInteractPriority({
			isMounted,
			nearVehicleDistM,
			hasCityPrompt,
			hasFocusedBot: Boolean(hoveredBot),
			hasOsmAimTarget: Boolean(inspectedTarget),
			hasOpenOsmInspect: Boolean(this.activeOsmInspect)
		});

		if (action === 'dismount' || action === 'mount') {
			this.activeOsmInspect = null;
			this.toggleMountCycle();
			this.emitBuilderHud(true);
			return true;
		}
		if (action === 'osm-inspect' && inspectedTarget) {
			this.activeOsmInspect = inspectedTarget;
			this.controls.exitPointerLock();
			soundEngine.playUiClick();
			this.emitBuilderHud(true);
			return true;
		}
		if (action === 'osm-close') {
			this.activeOsmInspect = null;
			soundEngine.playUiClick();
			this.emitBuilderHud(true);
			return true;
		}
		if (action === 'city') {
			const zoneRes = this.corruptedZones.interactNearest(p.x, p.z);
			if (zoneRes.ok && zoneRes.zone) {
				this.emitSparks(new THREE.Vector3(p.x, p.y - 0.3, p.z), zoneRes.justLiberated ? '#00ff9d' : '#ff3366', 12);
				soundEngine.playEnergyPickup();
				if (zoneRes.justLiberated) {
					this.handleZoneLiberated(zoneRes.zone, zoneRes.path ?? 'core-repair');
				} else {
					appState.showToast(
						zoneRes.action === 'doorway'
							? appState.lang === 'tr'
								? '🚪 ÜS KAPISI ELE GEÇİRİLDİ (DOST)'
								: '🚪 SPAWN GATE CAPTURED (FRIENDLY)'
							: zoneRes.action === 'relay'
								? `📡 SİNYAL DİREĞİ KAPATILDI (${zoneRes.zone.relays.filter((r) => r.disabled).length}/${zoneRes.zone.relays.length})`
								: `⚙️ ÇEKİRDEK ONARILIYOR %${Math.round(zoneRes.zone.coreProgress * 100)}`,
						1900
					);
				}
				this.emitBuilderHud(true);
				return true;
			}
		}
		if (action === 'city' && this.isLegacyCityMap() && this.cityInteractive) {
			const feet = { x: p.x, y: Math.max(0, p.y - 1.75), z: p.z };
			const curEnergy = appState.buffs.infiniteEnergy ? 9999 : appState.vitals.energy;
			const outcome = this.cityInteractive.interactNearest(feet, curEnergy);
			if (outcome.type !== 'none') {
				if (outcome.type === 'insufficient-energy') {
					soundEngine.playUiClick();
					appState.showToast(`ENERJİ YETERSİZ (${outcome.required} EN GEREKLİ)`, 2400);
					return true;
				}
				if (outcome.type === 'open-elevator') {
					this.elevatorPanelOpen = !this.elevatorPanelOpen;
					if (this.elevatorPanelOpen) this.controls.exitPointerLock();
					soundEngine.playUiClick();
					this.emitBuilderHud(true);
					return true;
				}
				if (outcome.type === 'open-puzzle') {
					this.activeCircuitPuzzleState = {
						puzzle: outcome.puzzle,
						chunkKey: outcome.chunkKey,
						unlocksElevator: outcome.unlocksElevator
					};
					this.controls.exitPointerLock();
					soundEngine.playUiClick();
					this.emitBuilderHud(true);
					return true;
				}
				if (outcome.type === 'conduit-rotated') {
					soundEngine.playEnergyPickup();
					if (outcome.rewardCredits > 0) appState.addCredits(outcome.rewardCredits);
					if (outcome.rewardEnergy > 0) appState.addEnergy(outcome.rewardEnergy);
					if (outcome.completed) {
						this.applyChunkPowerRestoration(outcome.chunkKey, true, outcome.chainId);
						appState.showToast(`ENERJİ HATTI TAMAMLANDI! +${outcome.rewardCredits} CR`, 3200);
					} else {
						appState.showToast(`İLETKEN DÖNDÜRÜLDÜ (${outcome.poweredCount}/${outcome.totalCount})`, 1800);
					}
					this.emitBuilderHud(true);
					return true;
				}
				if (outcome.type === 'repaired-circuit') {
					appState.consumeEnergy(outcome.energyCost);
					appState.addCredits(outcome.rewardCredits);
					this.applyChunkPowerRestoration(outcome.chunkKey, true, outcome.id);
					soundEngine.playGoal(true);
					this.emitSparks(new THREE.Vector3(outcome.x, outcome.y + 0.8, outcome.z), '#00ff9d', 14);
					appState.showToast(`BOZUK DEVRE ONARILDI! MAHALLE IŞIKLANDI +${outcome.rewardCredits} CR`, 3000);
					this.emitBuilderHud(true);
					return true;
				}
				if (outcome.type === 'aligned-antenna') {
					appState.addCredits(outcome.rewardCredits);
					appState.addEnergy(outcome.rewardEnergy);
					appState.recordCityProgress({ solvedId: outcome.id, kind: 'antenna' });
					soundEngine.playGoal(true);
					this.emitSparks(new THREE.Vector3(outcome.x, outcome.y + 2.0, outcome.z), '#00f0ff', 18);
					appState.showToast(`20F ÇATI ANTENİ HİZALANDI! +${outcome.rewardCredits} CR`, 3200);
					this.emitBuilderHud(true);
					return true;
				}
				if (outcome.type === 'built-well-antenna') {
					appState.addCredits(outcome.rewardCredits);
					appState.addEnergy(outcome.rewardEnergy);
					appState.recordCityProgress({ solvedId: outcome.id, kind: 'antenna' });
					soundEngine.playGoal(true);
					this.emitSparks(new THREE.Vector3(outcome.x, outcome.y + 1.5, outcome.z), '#00ff9d', 16);
					appState.showToast(`ENERJİ ANTENİ KURULDU! +${outcome.rewardEnergy} EN · +${outcome.rewardCredits} CR`, 3200);
					this.emitBuilderHud(true);
					return true;
				}
				if (outcome.type === 'lit-lamp') {
					appState.consumeEnergy(outcome.energyCost);
					appState.addCredits(outcome.rewardCredits);
					appState.recordCityProgress({ solvedId: outcome.id, kind: 'lamp' });
					soundEngine.playEnergyPickup();
					this.emitSparks(new THREE.Vector3(outcome.x, outcome.y + 3.2, outcome.z), '#88f7ff', 10);
					appState.showToast(`SOKAK LAMBASI AYDINLANDI! +${outcome.rewardCredits} CR`, 2400);
					this.emitBuilderHud(true);
					return true;
				}
				if (outcome.type === 'open-code-terminal') {
					this.activeCodeChallenge = { challenge: outcome.challenge, chunkKey: outcome.chunkKey };
					this.controls.exitPointerLock();
					soundEngine.playUiClick();
					this.emitBuilderHud(true);
					return true;
				}
			}
		}
		if (action === 'bot') {
			const ping = this.daemonSystem?.pingHovered();
			if (ping?.ok && ping.agent) {
				const a = ping.agent;
				const quick = this.botQuestManager.triggerQuickAction(a.daemonClass);
				if (quick.energyDelta > 0) appState.addEnergy(quick.energyDelta);
				if (quick.creditDelta > 0) appState.addCredits(quick.creditDelta);
				if (quick.bufferDelta > 0) this.voxelBufferCount += quick.bufferDelta;
				if (quick.speedBoostSec > 0) this.botSpeedBoostTimer = Math.max(this.botSpeedBoostTimer, quick.speedBoostSec);
				if (quick.shieldSec > 0) this.botShieldTimer = Math.max(this.botShieldTimer, quick.shieldSec);
				if (quick.scanTrigger) this.triggerActiveBotScan(a.x, a.z);

				this.activeBotCard = {
					id: a.id,
					pid: a.pid,
					daemonClass: a.daemonClass,
					statusLabel: a.statusLabel,
					following: Boolean(a.followUser),
					quickSummary: quick.summaryKey,
					canFollow: a.daemonClass === 'crawler-guide' || a.daemonClass === 'garbage-collector',
					scriptRaw: a.script?.raw ?? 'patrol 10; scan; wait 2; loop',
					scriptRunning: Boolean(a.script?.running),
					scriptStatus: a.script?.lastStepLabel ?? a.statusLabel
				};
				soundEngine.playEnergyPickup();
				if (ping.message) appState.showToast(ping.message, 3200);
				this.emitBuilderHud(true);
				return true;
			}
		}
		return false;
	}

	private applyChunkPowerRestoration(
		cKey: string,
		broadcast = true,
		solvedId?: string,
		kind?: 'antenna' | 'terminal' | 'reactor' | 'lamp'
	) {
		const parts = cKey.split(',');
		const cx = Number(parts[0]);
		const cz = Number(parts[1]);
		if (Number.isFinite(cx) && Number.isFinite(cz)) {
			appState.recordCityProgress({
				poweredChunkKey: cKey,
				solvedId,
				kind
			});
			if (!(cx === 0 && cz === 0)) {
				if (this.chunkManager.setChunkPowered(cx, cz, true)) {
					const p = this.getPlayerPosition();
					this.chunkManager.updateCenter(p.x, p.z, true);
					this.ecosystemSystem.syncObjects([...this.map.objects, ...this.chunkManager.getLoadedObjects()]);
					this.syncObstacles();
				}
			}
			if (broadcast && appState.netPeerCount > 0) {
				this.mapRev += 1;
				networkManager.broadcastMapOp({
					mapId: this.map.id,
					rev: this.mapRev,
					payload: { op: 'chunk-power', cx, cz, powered: true, solvedId }
				});
			}
		}
	}

	setManualWaypoint(x: number, z: number) {
		this.waypointTarget = { x, y: 0, z, timer: 60 };
		soundEngine.playUiClick();
		appState.showToast(`WAYPOINT (${Math.round(x)}, ${Math.round(z)})`, 2200);
		this.emitBuilderHud(true);
	}

	selectElevatorFloor(floorY: number) {
		if (!this.activeElevatorShaft) return;
		if (floorY > this.activeElevatorShaft.maxUnlockedY + 0.1) {
			soundEngine.playUiClick();
			appState.showToast('ÜST KATLAR KİLİTLİ · ZEMİN DEVRESİNİ ÇÖZÜN!', 2600);
			return;
		}
		if (this.vehicles.isMounted()) this.toggleMountCycle();
		this.elevatorGlideTargetY = floorY;
		this.elevatorPanelOpen = false;
		soundEngine.playEnergyPickup();
		this.emitBuilderHud(true);
	}

	closeElevatorPanel() {
		this.elevatorPanelOpen = false;
		this.emitBuilderHud(true);
	}

	rotateCircuitPuzzleCell(row: number, col: number) {
		if (!this.activeCircuitPuzzleState) return;
		const { puzzle, chunkKey, unlocksElevator } = this.activeCircuitPuzzleState;
		const res = this.cityInteractive.rotatePuzzleCell(puzzle.id, row, col);
		if (!res.puzzle) return;
		this.activeCircuitPuzzleState = { puzzle: res.puzzle, chunkKey, unlocksElevator };
		soundEngine.playUiClick();
		if (res.newlySolved) {
			appState.addCredits(res.puzzle.rewardCredits);
			appState.addEnergy(res.puzzle.rewardEnergy);
			this.applyChunkPowerRestoration(chunkKey, true, res.puzzle.id, 'reactor');
			soundEngine.playGoal(true);
			const p = this.getPlayerPosition();
			this.emitSparks(new THREE.Vector3(p.x, p.y, p.z), '#00ff9d', 22);
			appState.showToast(
				unlocksElevator
					? `REAKTÖR ÇÖZÜLDÜ! 20F ASANSÖRÜ AÇILDI · +${res.puzzle.rewardCredits} CR`
					: `SANTRAL DEVREDE! BÖLGE AYDINLANDI · +${res.puzzle.rewardCredits} CR`,
				3600
			);
		}
		this.emitBuilderHud(true);
	}

	closeCircuitPuzzle() {
		this.activeCircuitPuzzleState = null;
		this.emitBuilderHud(true);
	}

	runCodeTerminalTests(submittedLine: string) {
		if (!this.activeCodeChallenge) return;
		const { challenge, chunkKey } = this.activeCodeChallenge;
		const res = this.cityInteractive.runCodeTerminalTests(challenge.id, submittedLine);
		if (!res.challenge) return;
		this.activeCodeChallenge = { challenge: res.challenge, chunkKey };
		soundEngine.playUiClick();
		if (res.newlySolved) {
			appState.addCredits(res.challenge.rewardCredits);
			appState.addEnergy(res.challenge.rewardEnergy);
			this.applyChunkPowerRestoration(chunkKey, true, res.challenge.id, 'terminal');
			soundEngine.playGoal(true);
			const p = this.getPlayerPosition();
			this.emitSparks(new THREE.Vector3(p.x, p.y, p.z), '#00ff9d', 22);
			appState.showToast(
				`TÜM TESTLER GEÇTİ! SİSTEM AYDINLANDI · +${res.challenge.rewardCredits} CR`,
				3600
			);
		}
		this.emitBuilderHud(true);
	}

	closeCodeTerminal() {
		this.activeCodeChallenge = null;
		this.emitBuilderHud(true);
	}

	programActiveBot(rawScript: string): { ok: boolean; error?: string } {
		if (!this.activeBotCard) return { ok: false, error: 'No active bot selected' };
		const p = this.getPlayerPosition();
		const res = this.daemonSystem.setAgentScript(this.activeBotCard.id, rawScript, { x: p.x, z: p.z });
		if (!res.ok || !res.program) {
			soundEngine.playUiClick();
			appState.showToast(`BETİK HATASI: ${res.error ?? 'Sözdizimi'}`, 2600);
			return { ok: false, error: res.error };
		}
		this.activeBotCard = {
			...this.activeBotCard,
			following: false,
			scriptRaw: res.program.raw,
			scriptRunning: true,
			scriptStatus: res.program.lastStepLabel
		};
		soundEngine.playEnergyPickup();
		appState.showToast(`BOT PROGRAMLANDI: ${res.program.instructions.length} KOMUT`, 2400);
		this.emitBuilderHud(true);
		return { ok: true };
	}

	stopActiveBotScript() {
		if (!this.activeBotCard) return;
		this.daemonSystem.stopAgentScript(this.activeBotCard.id);
		this.activeBotCard = {
			...this.activeBotCard,
			scriptRunning: false,
			scriptStatus: 'STANDBY'
		};
		soundEngine.playUiClick();
		this.emitBuilderHud(true);
	}

	toggleActiveBotFollow(): void {
		if (!this.activeBotCard) return;
		const next = this.daemonSystem.toggleFollow(this.activeBotCard.id);
		this.activeBotCard = { ...this.activeBotCard, following: next };
		soundEngine.playUiClick();
		this.emitBuilderHud(true);
	}

	triggerActiveBotScan(fromX?: number, fromZ?: number): void {
		const p = this.getPlayerPosition();
		const fx = fromX ?? p.x;
		const fz = fromZ ?? p.z;
		let target = this.archManager?.findNearestInterestPoint(fx, fz) ?? null;
		if (!target && this.isLegacyCityMap()) {
			const loaded = [...this.map.objects, ...this.chunkManager.getLoadedObjects()];
			let bestDistSq = Infinity;
			for (let i = 0; i < loaded.length; i++) {
				const o = loaded[i];
				if (o.t !== 'firewall-bldg' && o.t !== 'ping-beacon' && o.t !== 'gc-tree' && o.t !== 'slope') continue;
				const d2 = (o.x - fx) * (o.x - fx) + (o.z - fz) * (o.z - fz);
				if (d2 > 49 && d2 < bestDistSq) {
					bestDistSq = d2;
					target = { x: o.x, y: o.y, z: o.z, kind: o.t };
				}
			}
		}
		if (target) {
			this.waypointTarget = { x: target.x, y: target.y, z: target.z, timer: 24 };
			soundEngine.playUiClick();
			appState.showToast(`SCAN LOCKED: ${target.kind.toUpperCase()} (${Math.round(Math.hypot(target.x - p.x, target.z - p.z))}m)`, 2800);
		}
	}

	acceptBotQuest(kind: BotQuestKind | 'next' = 'next'): void {
		const p = this.getPlayerPosition();
		const biome: ArchBiomeId = this.archManager ? this.archManager.getBiomeAt(p.x, p.z) : 'ram-plains';
		const q = this.botQuestManager.startQuest(kind, p.x, p.z, biome);
		if (q.beaconX !== undefined && q.beaconZ !== undefined) {
			const gy = this.archManager ? this.archManager.getGroundHeight(q.beaconX, q.beaconZ) : 0;
			this.waypointTarget = { x: q.beaconX, y: gy, z: q.beaconZ, timer: 90 };
		}
		soundEngine.playEnergyPickup();
		this.emitBuilderHud(true);
	}

	tradeBotBuffer(): boolean {
		const res = this.botQuestManager.tradeBuffer(this.voxelBufferCount);
		if (!res.ok) {
			soundEngine.playUiClick();
			appState.showToast(`NEED ${res.bufferCost} BUFFER`, 1800);
			return false;
		}
		this.voxelBufferCount -= res.bufferCost;
		appState.addCredits(res.creditsGain);
		appState.addEnergy(res.energyGain);
		soundEngine.playEnergyPickup();
		appState.showToast(`+${res.creditsGain} CR · +${res.energyGain} ENERGY`, 2400);
		this.emitBuilderHud(true);
		return true;
	}

	closeActiveBotCard(): void {
		this.activeBotCard = null;
		this.emitBuilderHud(true);
	}

	private sampleWorldSupportY(x: number, z: number): number {
		if (this.isOsmWorldMap() && this.osmManager) {
			return this.osmManager.sampleWorldHeight(x, z);
		}
		if (this.isArchWorldMap() && this.archManager) {
			return this.archManager.getGroundHeight(x, z);
		}
		return 0;
	}

	toggleOsmHelperDrone(): boolean {
		if (!this.isOsmWorldMap() || !this.osmManager) return false;
		if (this.daemonSystem.getDaemonCount() > 0) {
			this.daemonSystem.clearDaemons();
			this.activeBotCard = null;
			soundEngine.playUiClick();
			this.emitBuilderHud(true);
			return false;
		}
		const p = this.getPlayerPosition();
		const hx = p.x - Math.sin(p.yaw) * 3.2;
		const hz = p.z - Math.cos(p.yaw) * 3.2;
		const hy = this.sampleWorldSupportY(hx, hz);
		const a = this.daemonSystem.ensureHelperDroneNear(hx, hy, hz);
		this.activeBotCard = {
			id: a.id,
			pid: a.pid,
			daemonClass: a.daemonClass,
			statusLabel: a.statusLabel,
			following: true,
			quickSummary: 'bots.quick.guide',
			canFollow: true,
			scriptRaw: a.script?.raw ?? 'patrol 10; scan; wait 2; loop',
			scriptRunning: false,
			scriptStatus: a.statusLabel
		};
		a.followUser = true;
		soundEngine.playEnergyPickup();
		this.emitBuilderHud(true);
		return true;
	}

	/**
	 * Role 1: Smart Guide & 3D Route Navigation toward nearest OSM POI, City objective, or Waypoint.
	 */
	dispatchBotGuide(): boolean {
		const agent =
			(this.activeBotCard ? this.daemonSystem.getAgentById(this.activeBotCard.id) : null) ??
			this.daemonSystem.getPrimaryAgent();
		if (!agent) return false;
		const p = this.getPlayerPosition();
		let target: { x: number; z: number; label: string } | null = null;
		if (this.waypointTarget && this.waypointTarget.timer > 2) {
			target = { x: this.waypointTarget.x, z: this.waypointTarget.z, label: 'WAYPOINT' };
		} else if (this.isOsmWorldMap() && this.osmManager) {
			const poi = this.osmManager.findNearestPoiInfo(p.x, p.z, 320);
			if (poi) {
				target = { x: poi.x, z: poi.z, label: poi.name.slice(0, 18).toUpperCase() };
			}
		} else if (this.isLegacyCityMap() && this.cityInteractive) {
			const markers = this.cityInteractive.getNavMarkers(p.x, p.z, 220);
			const nextMarker = markers.find((m) => !m.solved) ?? markers[0];
			if (nextMarker) {
				target = { x: nextMarker.x, z: nextMarker.z, label: nextMarker.kind.toUpperCase() };
			}
		} else if (this.archManager) {
			const pt = this.archManager.findNearestInterestPoint(p.x, p.z);
			if (pt) {
				target = { x: pt.x, z: pt.z, label: pt.kind.toUpperCase() };
			}
		}
		if (!target) {
			target = {
				x: p.x - Math.sin(p.yaw) * 45,
				z: p.z - Math.cos(p.yaw) * 45,
				label: 'SECTOR SCAN'
			};
		}
		const gy = this.sampleWorldSupportY(target.x, target.z);
		this.waypointTarget = { x: target.x, y: gy, z: target.z, timer: 60 };
		this.daemonSystem.setGuideTarget(agent.id, target);
		if (this.activeBotCard && this.activeBotCard.id === agent.id) {
			this.activeBotCard = {
				...this.activeBotCard,
				following: false,
				scriptRunning: false,
				scriptStatus: `GUIDING -> ${target.label}`
			};
		}
		soundEngine.playEnergyPickup();
		const distM = Math.round(Math.hypot(target.x - p.x, target.z - p.z));
		appState.showToast(`◆ ${target.label} (${distM}m)`, 2800);
		this.emitBuilderHud(true);
		return true;
	}

	/**
	 * Role 2: Field Technician — repairs nearest dark streetlamp/circuit and recharges player energy/shield.
	 */
	dispatchBotRepair(): boolean {
		const agent =
			(this.activeBotCard ? this.daemonSystem.getAgentById(this.activeBotCard.id) : null) ??
			this.daemonSystem.getPrimaryAgent();
		const p = this.getPlayerPosition();
		let repairedMsg = '';
		if (this.isLegacyCityMap() && this.cityInteractive) {
			const lit = this.cityInteractive.igniteNearestLampAt(p.x, p.z, 55);
			if (lit.lit && lit.x !== undefined && lit.z !== undefined) {
				appState.addCredits(20);
				this.emitSparks(new THREE.Vector3(lit.x, 3.6, lit.z), '#00ff9d', 14);
				repairedMsg = '+20 CR';
			}
		}
		appState.addEnergy(45);
		this.botShieldTimer = Math.max(this.botShieldTimer, 6.0);
		const zRep = this.corruptedZones.repairCoreFromBotNear(p.x, p.z, 0.5);
		if (zRep.ok && zRep.zone) {
			if (zRep.justLiberated) {
				this.handleZoneLiberated(zRep.zone, 'core-repair');
			} else {
				repairedMsg = `CORE %${Math.round(zRep.zone.coreProgress * 100)}`;
			}
		}
		if (agent) {
			agent.handshakeTimer = 1.2;
			agent.state = 'SYNC';
			agent.statusLabel = 'REPAIR + SHIELD';
			this.emitSparks(new THREE.Vector3(agent.x, agent.y + 1.5, agent.z), '#00ff9d', 12);
		}
		soundEngine.playEnergyPickup();
		appState.showToast(`⚡ +45 EN · 🛡 6s${repairedMsg ? ` · ${repairedMsg}` : ''}`, 2400);
		this.emitBuilderHud(true);
		return true;
	}

	/**
	 * Role 3: Tactical Vehicle Summoner + OSM 120m Area Scout Sweep.
	 */
	dispatchBotSummonVehicle(): boolean {
		const p = this.getPlayerPosition();
		const vx = p.x - Math.sin(p.yaw) * 4.2;
		const vz = p.z - Math.cos(p.yaw) * 4.2;
		const vy = this.sampleWorldSupportY(vx, vz);
		const color = this.map.theme || '#00f0ff';
		this.vehicles.summonNearestOrSpawn(vx, vy, vz, p.yaw, color);
		this.emitSparks(new THREE.Vector3(vx, vy + 0.9, vz), color, 12);
		let extra = '';
		if (this.isOsmWorldMap() && this.osmManager) {
			const poiCount = this.osmManager.countPoisNear(p.x, p.z, 120);
			extra = ` · ${poiCount} POI (120m)`;
		}
		appState.showToast(`🏍️ VEHICLE READY${extra}`, 2500);
		this.emitBuilderHud(true);
		return true;
	}

	setOsmAnomaliesEnabled(on: boolean): void {
		if (this.isOsmWorldMap() && !on) {
			this.corruptedZones.clear();
			this.osmAnomalyMarkers = [];
			this.activeCorruptedHud = null;
			this.insideCorruptedZone = false;
			this.frontlineCombatActive = false;
			if (this.wasInsideCorruptedZone && this.osmManager) {
				this.wasInsideCorruptedZone = false;
				this.applyOsmAtmosphere(this.osmManager.getVisualStyle());
			}
		} else {
			this.zoneSyncTimer = 99;
		}
		this.emitBuilderHud(true);
	}

	private convertZoneBotsToFriendly(zone: CorruptedZoneState): void {
		for (const bot of this.botManager.listBots()) {
			if (bot.faction === 'enemy' && Math.hypot(bot.x - zone.x, bot.z - zone.z) <= zone.radius + 18) {
				this.botManager.updateBot(bot.id, { faction: 'friendly', color: '#00ff9d' });
			}
		}
	}

	private handleZoneLiberated(zone: CorruptedZoneState, path: LiberationPath): void {
		this.convertZoneBotsToFriendly(zone);
		appState.addCredits(80);
		appState.addEnergy(60);
		appState.recordCityProgress({ liberatedZoneId: zone.id });
		soundEngine.playGoal(true);
		this.emitSparks(new THREE.Vector3(zone.x, this.sampleWorldSupportY(zone.x, zone.z) + 2.5, zone.z), '#00ff9d', 24);
		this.emitLiveOp({ op: 'zone-liberated', zoneId: zone.id });
		appState.showToast(`🛡️ ${zone.label} KURTARILDI! (${path.toUpperCase()}) +80 CR`, 3400);
	}

	private hasActiveStandaloneFrontline(px: number, pz: number): boolean {
		const list = this.map.interactables ?? [];
		for (const ia of list) {
			if (ia.t === 'bot-spawner' && ia.faction !== 'friendly' && Math.hypot(ia.x - px, ia.z - pz) <= 105) {
				return true;
			}
		}
		return false;
	}

	private stepStandaloneSpawners(dt: number, px: number, pz: number): void {
		const interactables = this.map.interactables ?? [];
		if (interactables.length === 0) return;
		let spawnedCount = this.botManager.listBots().length;
		for (const ia of interactables) {
			if (ia.t !== 'bot-spawner') continue;
			if (Math.hypot(px - ia.x, pz - ia.z) > 105) continue;
			const spId = ia.id;
			const nextCd = (this.customSpawnerCooldowns.get(spId) ?? 1.0) - dt;
			if (nextCd > 0) {
				this.customSpawnerCooldowns.set(spId, nextCd);
				continue;
			}
			this.customSpawnerCooldowns.set(spId, 7.5);
			if (this.botManager.countLiveBotsBySpawner(spId) >= 2 || spawnedCount >= 8) continue;
			const yaw = ia.ry ?? 0;
			const sx = ia.x + Math.sin(yaw) * 1.65;
			const sz = ia.z + Math.cos(yaw) * 1.65;
			const isFriendly = ia.faction === 'friendly';
			this.botManager.spawnBot({
				name: `${isFriendly ? 'ALLY-GATE' : 'CORE-UNIT'}-${Math.floor(Math.random() * 90 + 10)}`,
				faction: isFriendly ? 'friendly' : 'enemy',
				kit: isFriendly ? 'disc' : 'pulse',
				color: ia.color || (isFriendly ? '#00ff9d' : '#ff2244'),
				x: sx,
				y: this.sampleWorldSupportY(sx, sz) + 0.5,
				z: sz,
				maxHp: 3,
				spawnerId: spId
			});
			spawnedCount += 1;
		}
	}

	private stepZoneDoorwayWaves(syncedZones: CorruptedZoneState[], px: number, pz: number, elapsedStep: number): void {
		let totalBots = this.botManager.listBots().length;
		for (const z of syncedZones) {
			if (z.liberated) continue;
			if (Math.hypot(px - z.x, pz - z.z) > 105) continue;
			const firstEntry = !this.spawnedZoneBotIds.has(z.id);
			if (firstEntry) {
				this.spawnedZoneBotIds.add(z.id);
				if (z.spawners.length === 0) {
					for (let i = 0; i < z.corruptedTotal && totalBots < 8; i++) {
						const ang = i * 2.1;
						const bx = z.x + Math.cos(ang) * 7;
						const bz = z.z + Math.sin(ang) * 7;
						this.botManager.spawnBot({
							name: `ANOMALY-${i + 1}`,
							faction: 'enemy',
							kit: i % 2 === 0 ? 'disc' : 'pulse',
							color: '#ff2244',
							x: bx,
							y: this.sampleWorldSupportY(bx, bz) + 0.5,
							z: bz,
							maxHp: 3
						});
						totalBots += 1;
					}
					for (let i = 0; i < 2 && totalBots < 8; i++) {
						const dirZ = pz >= z.z ? 1 : -1;
						const fx = z.x + (i === 0 ? -4 : 4);
						const fz = z.z + dirZ * (z.radius * 0.52);
						this.botManager.spawnBot({
							name: `DEFEND-${i + 1}`,
							faction: 'friendly',
							kit: i === 0 ? 'disc' : 'pulse',
							color: '#00ff9d',
							x: fx,
							y: this.sampleWorldSupportY(fx, fz) + 0.5,
							z: fz,
							maxHp: 3
						});
						totalBots += 1;
					}
					continue;
				}
			}
			for (const sp of z.spawners) {
				if (firstEntry) {
					sp.spawnCooldownSec = sp.faction === 'enemy' ? 0 : 1.5;
				} else {
					sp.spawnCooldownSec -= elapsedStep;
				}
				if (sp.spawnCooldownSec > 0) continue;
				sp.spawnCooldownSec = 7.5;
				if (this.botManager.countLiveBotsBySpawner(sp.id) >= 2 || totalBots >= 8) continue;
				const isFriendly = sp.faction === 'friendly' || sp.captured;
				const sx = sp.x + Math.sin(sp.yaw) * 1.65;
				const sz = sp.z + Math.cos(sp.yaw) * 1.65;
				this.botManager.spawnBot({
					name: `${isFriendly ? 'PATROL' : 'RAIDER'}-${Math.floor(Math.random() * 90 + 10)}`,
					faction: isFriendly ? 'friendly' : 'enemy',
					kit: isFriendly ? 'disc' : Math.random() > 0.45 ? 'disc' : 'pulse',
					color: isFriendly ? '#00ff9d' : '#ff2244',
					x: sx,
					y: this.sampleWorldSupportY(sx, sz) + 0.5,
					z: sz,
					maxHp: 3,
					spawnerId: sp.id
				});
				totalBots += 1;
			}
		}
	}

	private syncAndStepCorruptedZones(dt: number, px: number, py: number, pz: number): void {
		const isFrontier = Boolean(this.map.corruptedFrontier);
		const isCity = this.isLegacyCityMap();
		const isOsm = this.isOsmWorldMap();
		if (!isFrontier && !isCity && !(isOsm && appState.osmAnomaliesEnabled)) {
			this.insideCorruptedZone = false;
			this.frontlineCombatActive = false;
			this.activeCorruptedHud = null;
			this.osmAnomalyMarkers = [];
			return;
		}

		this.zoneSyncTimer += dt;
		if (this.zoneSyncTimer >= 1.5) {
			const elapsedStep = Math.min(4, this.zoneSyncTimer);
			this.zoneSyncTimer = 0;
			const liberatedSet = new Set(appState.cityProgress.liberatedZones ?? []);
			let nextZones: CorruptedZoneState[] = [];
			if (isFrontier) {
				nextZones = generateFrontierZones(this.map.seed ?? 2027);
			} else if (isCity) {
				nextZones = generateCyberCityCorruptedZones(this.map.seed ?? 2027, px, pz);
			} else if (isOsm && this.map.osmWorld && this.osmManager) {
				const seaY = this.osmManager.getSeaLevelWorldY();
				nextZones = generateOsmAnomalyPockets({
					originLat: this.map.osmWorld.lat,
					originLon: this.map.osmWorld.lon,
					playerX: px,
					playerZ: pz,
					sampleElevM: (x, z) => this.osmManager!.sampleWorldHeight(x, z),
					seaLevelWorldY: seaY
				});
			}
			this.corruptedZones.syncZones(
				nextZones,
				(x, z) => this.sampleWorldSupportY(x, z),
				liberatedSet,
				isOsm && this.osmManager ? (x, z) => this.osmManager!.findNearestBuildingDoorway(x, z, 55) : undefined
			);
			const syncedZones = this.corruptedZones.getZones();
			this.osmAnomalyMarkers = syncedZones
				.filter((z) => z.lat !== undefined && z.lon !== undefined)
				.map((z) => ({ id: z.id, lat: z.lat!, lon: z.lon!, liberated: z.liberated }));
			this.stepZoneDoorwayWaves(syncedZones, px, pz, elapsedStep);
		}

		const res = this.corruptedZones.update(dt, px, py, pz);
		this.insideCorruptedZone = res.insideActiveCorrupted;
		this.frontlineCombatActive = res.frontlineCombatActive;
		const az = res.activeZone;
		const promptLabel = res.nearestPrompt
			? res.nearestPrompt.target === 'doorway'
				? appState.lang === 'tr'
					? '[E] Kızıl Üs Kapısını Ele Geçir'
					: '[E] Capture Red Spawn Gate'
				: res.nearestPrompt.target === 'core'
					? appState.lang === 'tr'
						? '[E] Kızıl Çekirdeği Onar'
						: '[E] Repair Red Core'
					: appState.lang === 'tr'
						? '[E] Bozuk Sinyal Direğini Kapat'
						: '[E] Disable Signal Relay'
			: null;
		this.activeCorruptedHud = az
			? {
					id: az.id,
					label: az.label,
					relaysDisabled: az.relays.filter((r) => r.disabled).length,
					relaysTotal: az.relays.length,
					corePct: Math.round(az.coreProgress * 100),
					corruptedRemaining: az.corruptedRemaining,
					enemyDoorsOpen: az.spawners.filter((s) => s.faction === 'enemy' && !s.captured).length,
					liberated: az.liberated,
					prompt: promptLabel
				}
			: null;
		if (promptLabel && !this.cityPrompt) {
			this.cityPrompt = promptLabel;
		}
		if (this.insideCorruptedZone && !this.wasInsideCorruptedZone) {
			this.wasInsideCorruptedZone = true;
			if (this.scene.fog instanceof THREE.FogExp2) {
				this.scene.fog.color.setHex(0x280814);
				this.scene.fog.density = Math.max(this.scene.fog.density, 0.011);
			}
		} else if (!this.insideCorruptedZone && this.wasInsideCorruptedZone) {
			this.wasInsideCorruptedZone = false;
			if (isOsm && this.osmManager) {
				this.applyOsmAtmosphere(this.osmManager.getVisualStyle());
			} else if (this.scene.fog instanceof THREE.FogExp2) {
				this.scene.fog.color.setHex(0x030812);
				this.scene.fog.density = this.rules.fog;
			}
		}
	}

	setSelectedVoxelBlock(id: number) {
		this.selectedVoxelBlock = id;
		const entry = VOXEL_PALETTE_BLOCKS.find((b) => b.id === id);
		if (entry) {
			(this.voxelCompilePreview.material as THREE.MeshBasicMaterial).color.set(entry.color);
		}
		soundEngine.playUiClick();
		this.emitBuilderHud(true);
	}

	private spawnVoxelPullParticles(wx: number, wy: number, wz: number, colorHex: string) {
		const geo = new THREE.OctahedronGeometry(0.16, 0);
		this.coreDisposables.push(geo);
		for (let i = 0; i < 6; i++) {
			const mat = new THREE.MeshBasicMaterial({ color: colorHex });
			const mesh = new THREE.Mesh(geo, mat);
			mesh.position.set(
				wx + 0.5 + (Math.random() - 0.5) * 0.65,
				wy + 0.5 + (Math.random() - 0.5) * 0.65,
				wz + 0.5 + (Math.random() - 0.5) * 0.65
			);
			const vel = new THREE.Vector3(
				(Math.random() - 0.5) * 3.2,
				1.8 + Math.random() * 2.5,
				(Math.random() - 0.5) * 3.2
			);
			this.scene.add(mesh);
			this.voxelPullParticles.push({ mesh, mat, vel, life: 0.65 });
		}
	}

	decompileAimedVoxel(): boolean {
		if (!this.map.voxelWorld || !this.voxelManager) return false;
		const hit = this.voxelHit;
		if (!hit) return false;
		if ((unpackFlags(hit.val) & VOXEL_FLAG_UNBREAKABLE) !== 0) {
			appState.showToast('ROOT BEDROCK // UNBREAKABLE', 1500);
			return false;
		}
		const res = this.voxelManager.setVoxelWorld(hit.x, hit.y, hit.z, 0);
		if (!res.changed) return false;
		this.map.voxelDeltas = this.voxelManager.exportDeltas();
		this.voxelBufferCount += 1;
		this.spawnVoxelPullParticles(hit.x, hit.y, hit.z, '#00f0ff');
		soundEngine.playUiClick();
		this.emitLiveOp({ op: 'voxel-set', x: hit.x, y: hit.y, z: hit.z, val: 0 });
		this.emitBuilderHud(true);
		return true;
	}

	compileAimedVoxel(): boolean {
		if (!this.map.voxelWorld || !this.voxelManager) return false;
		const hit = this.voxelHit;
		if (!hit) return false;
		const tx = hit.x + hit.nx;
		const ty = hit.y + hit.ny;
		const tz = hit.z + hit.nz;
		// Prevent compiling inside player body
		const p = this.getPlayerPosition();
		if (
			Math.abs(p.x - (tx + 0.5)) < 0.72 &&
			Math.abs(p.z - (tz + 0.5)) < 0.72 &&
			ty >= Math.floor(p.y - 1.75) &&
			ty <= Math.floor(p.y + 0.1)
		) {
			return false;
		}
		const spec = VOXEL_PALETTE_BLOCKS.find((b) => b.id === this.selectedVoxelBlock) ?? VOXEL_PALETTE_BLOCKS[0];
		const packed = packVoxel(spec.id, spec.defaultSignal, 15, 0, spec.defaultSubnet, spec.flags);
		const res = this.voxelManager.setVoxelWorld(tx, ty, tz, packed);
		if (!res.changed) return false;
		this.map.voxelDeltas = this.voxelManager.exportDeltas();
		soundEngine.playEnergyPickup();
		this.emitSparks(new THREE.Vector3(tx + 0.5, ty + 0.5, tz + 0.5), spec.color, 10);
		this.emitLiveOp({ op: 'voxel-set', x: tx, y: ty, z: tz, val: packed });
		this.emitBuilderHud(true);
		return true;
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
		this.publishWorldPresence();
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
		this.publishWorldPresence();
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

	loadMap(
		nextMap: WorldMapSchema,
		opts?: {
			builder?: boolean;
			isHost?: boolean;
			allowGuestBuild?: boolean;
			hostPeerId?: string | null;
			spawnBesidePeer?: { x: number; y: number; z: number; yaw: number } | null;
		}
	) {
		if (typeof opts?.isHost === 'boolean') {
			this.isHost = opts.isHost;
		}
		if (opts?.hostPeerId !== undefined) {
			this.hostPeerId = opts.hostPeerId;
		}
		if (typeof opts?.allowGuestBuild === 'boolean') {
			this.allowGuestBuild = opts.allowGuestBuild;
			appState.customCoopBuild = opts.allowGuestBuild;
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
		const sp = opts?.spawnBesidePeer
			? computeSpawnBesidePeer(opts.spawnBesidePeer, this.map.bounds, Boolean(this.map.infinite))
			: this.pickPlaySpawn(false);
		if (opts?.spawnBesidePeer) {
			appState.pendingJoinTargetPose = null;
		}
		this.controls.setPose(
			sp.x,
			this.buildMode ? Math.max(3.5, sp.y + 3.5) : Math.max(1.75, sp.y + 1.75),
			sp.z,
			sp.ry ?? 0,
			-0.04
		);
		this.publishWorldPresence();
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
		this.publishWorldPresence();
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
			this.currentTool === 'finish' ||
			this.currentTool === 'bot-spawner'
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
				...(this.currentTool === 'checkpoint' ? { order: existingCps + 1 } : {}),
				...(this.currentTool === 'bot-spawner'
					? {
							faction: this.botFaction === 'friendly' ? 'friendly' : 'enemy',
							ry,
							color: this.botFaction === 'friendly' ? '#00ff9d' : '#ff2244'
						}
					: {})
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

		// Arch World / Voxel World Decompile & Compile click actions when peaceful or not charging disc
		if ((this.isArchWorldMap() || this.map.voxelWorld) && this.controls.isPointerLocked()) {
			if (e.button === 0 && (!this.rules.discs || !this.rules.combat)) {
				e.preventDefault();
				if (this.isArchWorldMap()) this.decompileAimedArchModule();
				else this.decompileAimedVoxel();
				return;
			}
			if (e.button === 2) {
				e.preventDefault();
				if (this.isArchWorldMap()) this.compileAimedArchModule();
				else this.compileAimedVoxel();
				return;
			}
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
			} else if ((this.isArchWorldMap() || this.map.voxelWorld) && (e.code === 'KeyF' || e.key.toLowerCase() === 'f')) {
				e.preventDefault();
				if (this.isArchWorldMap()) this.decompileAimedArchModule();
				else this.decompileAimedVoxel();
			} else if ((this.isArchWorldMap() || this.map.voxelWorld) && (e.code === 'KeyG' || e.key.toLowerCase() === 'g')) {
				e.preventDefault();
				if (this.isArchWorldMap()) this.compileAimedArchModule();
				else this.compileAimedVoxel();
			} else if (this.isArchWorldMap() && (e.code === 'KeyR' || e.key.toLowerCase() === 'r')) {
				e.preventDefault();
				this.rotateArchModule();
			} else if (this.isArchWorldMap() && /^Digit[1-7]$/.test(e.code)) {
				const idx = Number(e.code.replace('Digit', '')) - 1;
				const entry = PLAYABLE_ARCH_MODULES[idx];
				if (entry) {
					e.preventDefault();
					this.setSelectedArchKind(entry.kind);
				}
			} else if (!this.isArchWorldMap() && this.map.voxelWorld && /^Digit[1-7]$/.test(e.code)) {
				const idx = Number(e.code.replace('Digit', '')) - 1;
				const entry = VOXEL_PALETTE_BLOCKS[idx];
				if (entry) {
					e.preventDefault();
					this.setSelectedVoxelBlock(entry.id);
				}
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
				if (vis.state.ownerId === localId) {
					const doorHit = this.corruptedZones.hitDoorwayWithDisc(vis.state.pos);
					if (doorHit.hit && doorHit.spawner) {
						vis.state.returning = true;
						vis.state.vel.negate();
						soundEngine.playParryDeflect();
						this.emitSparks(vis.state.pos, doorHit.captured ? '#00ff9d' : '#ff5522', 14);
						if (doorHit.justLiberated && doorHit.zone) {
							this.handleZoneLiberated(doorHit.zone, 'wave-clear');
						} else if (doorHit.captured) {
							appState.showToast(
								appState.lang === 'tr' ? '🚪 KIZIL ÜS KAPISI ELE GEÇİRİLDİ!' : '🚪 RED SPAWN GATE CAPTURED!',
								2000
							);
						} else {
							appState.showToast(
								appState.lang === 'tr'
									? `🚪 ÜS KAPISI KALKANI: ${doorHit.spawner.shieldHp}/${doorHit.spawner.maxShieldHp}`
									: `🚪 GATE SHIELD: ${doorHit.spawner.shieldHp}/${doorHit.spawner.maxShieldHp}`,
								1200
							);
						}
						continue;
					}
				}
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
						} else if (hitRes === 'damaged') {
							vis.state.returning = true;
							soundEngine.playRicochet(1.35);
							this.emitSparks(vis.state.pos, '#ff9e00', 8);
							if (vis.state.ownerId === localId) {
								appState.showToast(`💥 ${bot.name} (${bot.hp}/${bot.maxHp} HP)`, 900);
							}
						} else if (hitRes === 'desynced' || hitRes === 'immortal') {
							vis.state.returning = true;
							if (hitRes === 'desynced') {
								if (bot.faction === 'enemy') {
									const defRes = this.corruptedZones.notifyCorruptedBotDefeatedNear(bot.x, bot.z);
									if (defRes.justLiberated && defRes.zone) {
										this.handleZoneLiberated(defRes.zone, 'wave-clear');
									}
								}
								if (vis.state.ownerId === localId) {
									this.score += 1;
									this.combo += 1;
									soundEngine.playGoal(true);
								}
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
		this.bloomComposer?.setSize(w, h);
		const bloomScale = this.isTouch ? 0.5 : 1.0;
		this.bloomPass?.setSize(Math.max(1, Math.floor(w * bloomScale)), Math.max(1, Math.floor(h * bloomScale)));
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
						this.controls.setExternalFloorY(null);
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
						this.controls.setExternalFloorY(footInter.kind === 'ride' ? footInter.surfaceY : null);
						this.controls.update(dt);
						if (!this.buildMode && this.isLegacyCityMap()) {
							if (this.elevatorGlideTargetY !== null) {
								const arrived = this.controls.glideVerticalTo(this.elevatorGlideTargetY, dt, 34);
								if (arrived) {
									this.elevatorGlideTargetY = null;
									soundEngine.playUiClick();
								}
							} else if (this.activeElevatorShaft) {
								if (this.controls.isJumpHeld()) {
									this.controls.stepElevatorLift(22.0, this.activeElevatorShaft.maxUnlockedY, dt);
								} else if (this.controls.isCrouchHeld()) {
									this.controls.stepElevatorLift(-18.0, this.activeElevatorShaft.maxUnlockedY, dt);
								}
							}
						}
					}
					if (this.buildMode && !this.skyCamera && this.frameCounterMod2()) {
						this.updateAimAndPlacement(false);
					}
				}
				this.trailSystem.update(dt);

				const curPos = this.getPlayerPosition();
				const isArch = this.isArchWorldMap();
				if (this.botSpeedBoostTimer > 0) this.botSpeedBoostTimer = Math.max(0, this.botSpeedBoostTimer - dt);
				if (this.botShieldTimer > 0) this.botShieldTimer = Math.max(0, this.botShieldTimer - dt);

				// Smooth 4-Biome Digital Architecture streaming + module compile/decompile aim
				if (isArch && this.archManager) {
					this.archAtmosphere?.update(dt, curPos.x, curPos.z);
					const archStep = this.archManager.update(dt, curPos.x, curPos.z);
					if (archStep.obstaclesChanged) {
						this.syncObstacles();
					}
					const bId = this.archManager.getBiomeAt(curPos.x, curPos.z);
					const nextBiomeLabel = bId.toUpperCase();
					if (nextBiomeLabel !== this.voxelBiomeLabel) {
						this.voxelBiomeLabel = nextBiomeLabel;
						this.emitBuilderHud(true);
					}
					const qDoneMove = this.botQuestManager.recordPlayerPosition(curPos.x, curPos.z, bId);
					if (qDoneMove) {
						this.applyQuestCompletion(qDoneMove.credits, qDoneMove.buffer, qDoneMove.titleKey);
						this.emitBuilderHud(true);
					}
					if (!this.buildMode) {
						const aimDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
						this.archAimedModule = this.archManager.raycastModule(this.camera.position, aimDir, 26);
						if (this.archAimedModule) {
							const am = this.archAimedModule;
							this.archAimWire.visible = true;
							this.archAimWire.position.set(am.x, am.y + 1.5, am.z);
							this.archAimWire.scale.set(2.4, 3.0, 2.4);
						} else {
							this.archAimWire.visible = false;
						}
						this.archCompileSpot = this.archManager.raycastCompileSpot(this.camera.position, aimDir, 24);
						if (this.archCompileSpot && this.archGhostGroup && !this.archAimedModule) {
							this.archGhostGroup.visible = true;
							this.archGhostGroup.position.set(
								this.archCompileSpot.x,
								this.archCompileSpot.y,
								this.archCompileSpot.z
							);
							this.archGhostGroup.rotation.y = (this.archRotationDeg * Math.PI) / 180;
						} else if (this.archGhostGroup) {
							this.archGhostGroup.visible = false;
						}
					} else {
						this.archAimWire.visible = false;
						if (this.archGhostGroup) this.archGhostGroup.visible = false;
					}
				} else {
					this.archAimWire.visible = false;
					if (this.archGhostGroup) this.archGhostGroup.visible = false;
					this.archAimedModule = null;
					this.archCompileSpot = null;
				}

				// Bit-Packed Voxel Memory Sector streaming + aim glitch/compile preview + particle pull
				if (!isArch && this.map.voxelWorld && this.voxelManager) {
					this.voxelManager.update(dt, curPos.x, curPos.z);
					const bId = this.voxelManager.getBiomeAt(curPos.x, curPos.z);
					const nextBiomeLabel = bId.toUpperCase();
					if (nextBiomeLabel !== this.voxelBiomeLabel) {
						this.voxelBiomeLabel = nextBiomeLabel;
						this.emitBuilderHud(true);
					}
					const aimDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
					this.voxelHit = !this.buildMode ? this.voxelManager.raycastVoxel(this.camera.position, aimDir, 8.5) : null;
					if (this.voxelHit) {
						this.voxelAimWire.visible = true;
						this.voxelAimWire.position.set(this.voxelHit.x + 0.5, this.voxelHit.y + 0.5, this.voxelHit.z + 0.5);
						this.voxelAimWire.scale.set(1.03, 1.03, 1.03);
						this.voxelCompilePreview.visible = true;
						this.voxelCompilePreview.position.set(
							this.voxelHit.x + this.voxelHit.nx + 0.5,
							this.voxelHit.y + this.voxelHit.ny + 0.5,
							this.voxelHit.z + this.voxelHit.nz + 0.5
						);
						this.voxelCompilePreview.scale.set(0.98, 0.98, 0.98);
					} else {
						this.voxelAimWire.visible = false;
						this.voxelCompilePreview.visible = false;
					}
				} else {
					this.voxelHit = null;
					this.voxelAimWire.visible = false;
					this.voxelCompilePreview.visible = false;
				}
				for (let pIdx = this.voxelPullParticles.length - 1; pIdx >= 0; pIdx--) {
					const pt = this.voxelPullParticles[pIdx];
					pt.life -= dt;
					if (pt.life <= 0) {
						this.scene.remove(pt.mesh);
						pt.mat.dispose();
						this.voxelPullParticles.splice(pIdx, 1);
					} else {
						const toCam = new THREE.Vector3(
							this.camera.position.x - pt.mesh.position.x,
							this.camera.position.y - 0.35 - pt.mesh.position.y,
							this.camera.position.z - pt.mesh.position.z
						);
						pt.vel.lerp(toCam.multiplyScalar(5.5), Math.min(1, dt * 8));
						pt.mesh.position.addScaledVector(pt.vel, dt);
						pt.mesh.rotation.x += dt * 10;
						pt.mesh.rotation.y += dt * 8;
					}
				}

				// Infinite chunk streaming + endless floor follower + Cyber-OS Ecosystem Props & Weather & Daemons
				const isOsmWorld = this.isOsmWorldMap();
				if (isOsmWorld && this.osmManager) {
					if (this.osmManager.getVisualStyle() === 'cyber') {
						this.archAtmosphere?.update(dt, curPos.x, curPos.z);
					}
					this.osmManager.update(curPos.x, curPos.z, dt);
					this.osmGeohashTimer += dt;
					if (this.osmGeohashTimer >= 1.0) {
						this.osmGeohashTimer = 0;
						if (networkManager.getSnapshot().mode === 'osm-geohash') {
							const osmHud = this.osmManager.getHudSnapshot(curPos.x, curPos.z, curPos.y, curPos.yaw);
							if (osmHud) {
								const osmSpd = Math.hypot(curPos.x - this.lastUserMoveVec.x, curPos.z - this.lastUserMoveVec.z) / Math.max(0.008, dt);
								networkManager.updateOsmGeohashPosition(osmHud.lat, osmHud.lon, osmSpd);
							}
						}
					}
					const underwaterNow = curPos.y < this.osmManager.getSeaLevelWorldY();
					if (underwaterNow) {
						this.wasOsmUnderwater = true;
						if (this.scene.fog instanceof THREE.FogExp2) {
							this.scene.fog.color.setHex(0x06354d);
							this.scene.fog.density = 0.022;
						}
						if (this.scene.background instanceof THREE.Color) {
							this.scene.background.setHex(0x042436);
						}
					} else if (this.wasOsmUnderwater) {
						this.wasOsmUnderwater = false;
						this.applyOsmAtmosphere(this.osmManager.getVisualStyle());
					}
				}
				const isLegacyCity = this.isLegacyCityMap();
				if (isLegacyCity) {
					this.archAtmosphere?.update(dt, curPos.x, curPos.z);
					const district = getCyberCityBiomeAtWorld(curPos.x, curPos.z, this.map.seed ?? 2027);
					const distName = district.toUpperCase();
					if (distName !== this.voxelBiomeLabel) {
						this.voxelBiomeLabel = distName;
						this.emitBuilderHud(true);
					}
					const mood = this.archAtmosphere?.applyBiomeMood(getBiomeAtmosphereProfile(district), dt);
					if (mood) {
						if (this.scene.fog instanceof THREE.FogExp2) {
							this.scene.fog.color.copy(mood.fogColor);
							this.scene.fog.density = mood.fogDensity;
						}
						if (this.scene.background instanceof THREE.Color) {
							this.scene.background.copy(mood.fogColor);
						}
						if (this.bloomPass) {
							this.bloomPass.strength = mood.bloomStrength;
						}
						if (this.floorMat) {
							(this.floorMat.uniforms.uGridColor.value as THREE.Color).copy(mood.gridColor);
							(this.floorMat.uniforms.uBgColor.value as THREE.Color).copy(mood.bgColor);
							(this.floorMat.uniforms.uFogColor.value as THREE.Color).copy(mood.fogColor);
						}
					}
					const mappedBiome: ArchBiomeId =
						district === 'energy-plains'
							? 'heap-waste'
							: district === 'outpost-village' || district === 'apartments'
								? 'core-monoliths'
								: district === 'blackout-sector' || district === 'slums'
									? 'quarantine'
									: 'ram-plains';
					const qMoveLegacy = this.botQuestManager.recordPlayerPosition(curPos.x, curPos.z, mappedBiome);
					if (qMoveLegacy) {
						this.applyQuestCompletion(qMoveLegacy.credits, qMoveLegacy.buffer, qMoveLegacy.titleKey);
						this.emitBuilderHud(true);
					}
					const feetPos = { x: curPos.x, y: Math.max(0, curPos.y - 1.75), z: curPos.z };
					const curEnergy = appState.buffs.infiniteEnergy ? 9999 : appState.vitals.energy;
					const cityStep = this.cityInteractive.update(dt, feetPos, curEnergy);
					const prevPrompt = this.cityPrompt;
					const prevShaftId = this.activeElevatorShaft?.id ?? null;
					this.activeElevatorShaft = cityStep.activeShaft;
					this.cityPrompt = !this.buildMode && cityStep.nearestPrompt ? cityStep.nearestPrompt.label : null;
					if (!this.activeElevatorShaft && this.elevatorPanelOpen) {
						this.elevatorPanelOpen = false;
						this.emitBuilderHud(true);
					}
					if (this.cityPrompt !== prevPrompt || (this.activeElevatorShaft?.id ?? null) !== prevShaftId) {
						this.emitBuilderHud(true);
					}
				} else {
					this.activeElevatorShaft = null;
					this.cityPrompt = null;
				}
				if (!this.buildMode) {
					this.syncAndStepCorruptedZones(dt, curPos.x, curPos.y, curPos.z);
					this.stepStandaloneSpawners(dt, curPos.x, curPos.z);
				}
				if (this.map.infinite && !this.map.voxelWorld && !isArch) {
					const chunkChanged = this.chunkManager.updateCenter(curPos.x, curPos.z);
					if (chunkChanged) {
						this.ecosystemSystem.syncObjects([...this.map.objects, ...this.chunkManager.getLoadedObjects()]);
						this.syncObstacles();
						this.cityInteractive.syncChunks(
							this.chunkManager.getLoadedChunkCoords(),
							this.map.seed ?? 2027,
							this.map.biome ?? 'grid',
							isLegacyCity
						);
					}
					if (this.floorMesh) {
						this.floorMesh.position.set(Math.round(curPos.x / 32) * 32, 0, Math.round(curPos.z / 32) * 32);
					}
				}

				const ecoRes = this.ecosystemSystem.update(dt, curPos);
				const archEco =
					isArch && this.archManager
						? this.archManager.queryEcosystemAt(curPos.x, curPos.y - 1.75, curPos.z)
						: { inFirewall: false, nearEnergyPillar: false, inDataArch: false };
				const inFirewallNow = ecoRes.inFirewall || archEco.inFirewall || this.botShieldTimer > 0;
				const nearEnergyNow = ecoRes.nearGcTree || archEco.nearEnergyPillar;
				const dataBoostMul = archEco.inDataArch ? 1.25 : 1.0;

				const weatherEnabled =
					!this.buildMode &&
					(Boolean(this.map.infinite) || this.map.biome === 'cyber-city' || this.weatherManualActive);
				const wRes = this.weatherSystem.update(dt, curPos, inFirewallNow, weatherEnabled);
				this.weatherHudLabel = wRes.hudLabel;
				this.weatherShielded = wRes.shielded || this.botShieldTimer > 0;

				if (!this.buildMode) {
					if (nearEnergyNow) appState.addEnergy(dt * 10);
					if (ecoRes.onCacheBench) appState.addEnergy(dt * 12);
					if (ecoRes.onDataBus || archEco.inDataArch) appState.addEnergy(dt * 10);
					if (wRes.energyDelta > 0) appState.addEnergy(wRes.energyDelta);
					else if (wRes.energyDelta < 0) appState.consumeEnergy(-wRes.energyDelta);
					if (wRes.hpDelta > 0) appState.heal(wRes.hpDelta);
					const botSpeedMul = this.botSpeedBoostTimer > 0 ? 1.35 : 1.0;
					const combinedSpeedMul =
						this.speedMul * (ecoRes.onDataBus ? 1.2 : 1.0) * dataBoostMul * botSpeedMul * wRes.speedMul;
					this.controls.setMultipliers(combinedSpeedMul, this.jumpMul);
				}

				const userSpd =
					Math.hypot(curPos.x - this.lastUserMoveVec.x, curPos.z - this.lastUserMoveVec.z) / Math.max(0.008, dt);
				this.lastUserMoveVec.set(curPos.x, curPos.y, curPos.z);
				const firstFirewall = this.map.objects.find((o) => o.t === 'firewall-bldg');
				if ((isArch || this.map.infinite) && !this.isOsmWorldMap() && !this.buildMode && BOT_DENSITY_LIMITS[appState.botDensity] > 0) {
					this.sectorPopTimer += dt;
					if (this.sectorPopTimer >= 0.9) {
						this.sectorPopTimer = 0;
						this.daemonSystem.syncSectorPopulation(
							curPos.x,
							curPos.z,
							this.map.seed ?? 2027,
							(x, z) => (isArch && this.archManager ? this.archManager.getGroundHeight(x, z) : 0),
							(x, z) =>
								isArch && this.archManager
									? this.archManager.getBiomeAt(x, z)
									: isLegacyCity
										? getCyberCityBiomeAtWorld(x, z, this.map.seed ?? 2027)
										: 'ram-plains'
						);
					}
				}
				const daemonRes = this.daemonSystem.update(dt, this.camera, {
					x: curPos.x,
					y: curPos.y,
					z: curPos.z,
					yaw: curPos.yaw,
					speed: userSpd,
					ddosActive: wRes.state === 'ddos-storm',
					shelterPos: firstFirewall ? { x: firstFirewall.x, z: firstFirewall.z } : null,
					bounds: this.map.infinite ? null : this.map.bounds,
					sampleGroundY: this.isOsmWorldMap() && this.osmManager
						? (x, z) => this.osmManager!.sampleWorldHeight(x, z)
						: isArch && this.archManager
							? (x, z) => this.archManager!.getGroundHeight(x, z)
							: undefined
				});
				const prevHoveredBot = this.hoveredDaemonLabel;
				this.hoveredDaemonLabel = daemonRes.hoveredLabel;
				if (prevHoveredBot !== this.hoveredDaemonLabel) {
					this.emitBuilderHud(true);
				}
				if (daemonRes.scriptEvents.length > 0) {
					for (const ev of daemonRes.scriptEvents) {
						if (ev.event === 'scan') {
							this.triggerActiveBotScan(ev.x, ev.z);
							this.emitSparks(new THREE.Vector3(ev.x, ev.y + 1.8, ev.z), '#00f0ff', 8);
						} else if (ev.event === 'harvest') {
							appState.addEnergy(15);
							appState.addCredits(10);
							soundEngine.playEnergyPickup();
							this.emitSparks(new THREE.Vector3(ev.x, ev.y + 1.4, ev.z), '#00ff9d', 8);
						} else if (ev.event === 'light') {
							this.emitSparks(new THREE.Vector3(ev.x, ev.y + 1.8, ev.z), '#88f7ff', 10);
							if (this.cityInteractive) {
								const lit = this.cityInteractive.igniteNearestLampAt(ev.x, ev.z, 24);
								if (lit.lit && lit.x !== undefined && lit.z !== undefined) {
									appState.addCredits(20);
									soundEngine.playEnergyPickup();
									this.emitSparks(new THREE.Vector3(lit.x, 3.6, lit.z), '#88f7ff', 12);
									appState.showToast(`BOT [PID:${ev.pid}] SOKAK LAMBASINI YAKTI! +20 CR`, 2200);
								}
							}
						} else if (ev.event === 'guard-pulse') {
							this.emitSparks(new THREE.Vector3(ev.x, ev.y + 1.5, ev.z), '#00f0ff', 12);
							if (Math.hypot(ev.x - curPos.x, ev.z - curPos.z) < 12) {
								this.botShieldTimer = Math.max(this.botShieldTimer, 4.0);
							}
						} else if (ev.event === 'build') {
							if (!this.isOsmWorldMap() && this.map.objects.length < MAX_MAP_OBJECTS) {
								const bKind = ev.buildKind ?? 'cube';
								const obj: MapObjectDef = {
									t: bKind === 'ramp' ? 'ramp' : 'cube',
									x: Math.round(ev.x),
									y: Math.max(0, Math.round(ev.y)),
									z: Math.round(ev.z),
									sx: bKind === 'bridge' ? 3 : 2,
									sy: bKind === 'bridge' ? 0.5 : 2,
									sz: bKind === 'bridge' ? 4 : 2,
									c: '#00f0ff'
								};
								this.map.objects.push(obj);
								this.rebuildFromSchema();
								this.emitLiveOp({ op: 'add-obj', obj });
							}
							soundEngine.playEnergyPickup();
							this.emitSparks(new THREE.Vector3(ev.x, ev.y + 1.2, ev.z), '#00f0ff', 12);
							appState.showToast(`BOT [PID:${ev.pid}] BUILD OK`, 1800);
						}
					}
					if (this.activeBotCard) {
						const liveAgent = this.daemonSystem.getAgentById(this.activeBotCard.id);
						if (liveAgent) {
							this.activeBotCard = {
								...this.activeBotCard,
								scriptRunning: Boolean(liveAgent.script?.running),
								scriptStatus: liveAgent.script?.lastStepLabel ?? liveAgent.statusLabel
							};
							this.emitBuilderHud(true);
						}
					}
				}
				if (this.waypointTarget) {
					this.waypointTarget.timer -= dt;
					if (this.waypointTarget.timer <= 0) {
						this.waypointTarget = null;
						this.waypointBeam.visible = false;
					} else {
						this.waypointBeam.visible = true;
						this.waypointBeam.position.set(this.waypointTarget.x, this.waypointTarget.y + 22, this.waypointTarget.z);
						this.waypointBeam.rotation.y += dt * 1.4;
					}
				} else {
					this.waypointBeam.visible = false;
				}

				// Dino-Run volcanic sky mood + subtle camera shake (preserve Neo-Noir sky in Legacy City & archWorld)
				const dinoMood = !this.buildMode && this.rules.purge && this.rules.purgeVariant === 'dino-run';
				if ((!isArch && !isLegacyCity) || dinoMood) {
					if (this.scene.background instanceof THREE.Color) {
						this.scene.background.setHex(dinoMood ? 0x1a040a : 0x010409);
					}
					if (this.scene.fog instanceof THREE.FogExp2) {
						this.scene.fog.color.setHex(dinoMood ? 0x26060d : 0x010409);
					}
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
						const staticPads = this.mapRenderer.getJumpPads();
						const chunkPads = this.chunkManager.getJumpPads();
						const allPads = chunkPads.length > 0 ? [...staticPads, ...chunkPads] : staticPads;
						for (let i = 0; i < allPads.length; i++) {
							const pad = allPads[i];
							if (Math.hypot(pPos.x - pad.x, pPos.z - pad.z) <= pad.radius && Math.abs(pPos.y - 1.75 - pad.y) < 2.2) {
								this.jumpPadCooldown = 0.55;
								if (this.vehicles.isMounted()) this.vehicles.applyVerticalImpulse(18.5);
								else this.controls.applyVerticalImpulse(18.5);
								soundEngine.playEnergyPickup();
								this.emitSparks(new THREE.Vector3(pad.x, pad.y + 0.3, pad.z), '#ff3366', 14);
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

			this.mapRenderer.updateCulling(this.camera, this.isLegacyCityMap() ? 240 : 140);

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

			const humanPeers = networkManager
				.getPeersForScene('custom')
				.filter((p) => isSameWorldPeer(this.map.id, p));
			if (!simPaused && !this.buildMode) {
				this.cachedInteractables = this.mapEnergyNodes.map((n, idx) => ({
					id: `node-${idx}`,
					x: n.def.x,
					y: n.def.y,
					z: n.def.z,
					available: n.cooldown <= 0
				}));
				const zoneCombatRules =
					(this.insideCorruptedZone ||
						this.frontlineCombatActive ||
						this.hasActiveStandaloneFrontline(pose.x, pose.z)) &&
					!this.rules.combat
						? { ...this.rules, combat: true, discs: true }
						: this.rules;
				const botBounds = this.map.infinite
					? {
							minX: pose.x - 140,
							maxX: pose.x + 140,
							minZ: pose.z - 140,
							maxZ: pose.z + 140
						}
					: {
							minX: this.map.bounds.minX + 1,
							maxX: this.map.bounds.maxX - 1,
							minZ: this.map.bounds.minZ + 1,
							maxZ: this.map.bounds.maxZ - 1
						};
				this.botManager.update(dt, {
					scene: 'custom',
					rules: zoneCombatRules,
					bounds: botBounds,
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

			const useBloom =
				Boolean(this.bloomComposer) &&
				(this.isLegacyCityMap() ||
					this.isArchWorldMap() ||
					(this.isOsmWorldMap() && this.osmManager?.getVisualStyle() === 'cyber'));
			if (useBloom && this.bloomComposer) {
				this.bloomComposer.render();
			} else {
				this.renderer.render(this.scene, this.camera);
			}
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

		const isArch = this.isArchWorldMap();
		const qState = this.botQuestManager.getActiveQuest();
		const curP = this.getPlayerPosition();
		const qDistM =
			qState && qState.beaconX !== undefined && qState.beaconZ !== undefined
				? Math.round(Math.hypot(qState.beaconX - curP.x, qState.beaconZ - curP.z))
				: null;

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
			daemonClass: this.daemonClass,
			voxelWorld: Boolean(this.map.voxelWorld) && !isArch,
			selectedVoxelBlock: this.selectedVoxelBlock,
			voxelBufferCount: this.voxelBufferCount,
			voxelBiomeLabel: this.voxelBiomeLabel,
			archWorld: isArch,
			selectedArchKind: this.selectedArchKind,
			archRotationDeg: this.archRotationDeg,
			nearBotLabel: !this.buildMode ? this.hoveredDaemonLabel : null,
			activeBotCard: !this.buildMode ? this.activeBotCard : null,
			activeQuest:
				!this.buildMode && qState
					? {
							titleKey: qState.titleKey,
							progress: qState.progress,
							target: qState.target,
							rewardCredits: qState.rewardCredits,
							targetBiome: qState.targetBiome,
							distM: qDistM
						}
					: null,
			cityPrompt: !this.buildMode ? this.cityPrompt : null,
			activeElevator:
				!this.buildMode && this.elevatorPanelOpen && this.activeElevatorShaft
					? {
							id: this.activeElevatorShaft.id,
							buildingName: this.activeElevatorShaft.buildingName,
							currentY: Number(Math.max(0, curP.y - 1.75).toFixed(1)),
							maxUnlockedY: this.activeElevatorShaft.maxUnlockedY,
							floors: this.activeElevatorShaft.floors
						}
					: null,
			activeCircuitPuzzle:
				!this.buildMode && this.activeCircuitPuzzleState
					? {
							id: this.activeCircuitPuzzleState.puzzle.id,
							label: this.activeCircuitPuzzleState.puzzle.label,
							tier: this.activeCircuitPuzzleState.puzzle.tier,
							size: this.activeCircuitPuzzleState.puzzle.size,
							chunkKey: this.activeCircuitPuzzleState.chunkKey,
							unlocksElevator: this.activeCircuitPuzzleState.unlocksElevator,
							solved: this.activeCircuitPuzzleState.puzzle.solved,
							rewardCredits: this.activeCircuitPuzzleState.puzzle.rewardCredits,
							rewardEnergy: this.activeCircuitPuzzleState.puzzle.rewardEnergy,
							startRow: this.activeCircuitPuzzleState.puzzle.startRow,
							endRow: this.activeCircuitPuzzleState.puzzle.endRow,
							cells: this.activeCircuitPuzzleState.puzzle.cells.flat().map((c) => ({
								row: c.row,
								col: c.col,
								kind: c.kind,
								rot: c.rot,
								mask: c.mask,
								powered: c.powered,
								isStart: c.isStart,
								isEnd: c.isEnd
							}))
						}
					: null,
			activeCodeTerminal: !this.buildMode && this.activeCodeChallenge ? this.activeCodeChallenge.challenge : null,
			osmHud: this.isOsmWorldMap()
				? this.osmManager?.getHudSnapshot(curP.x, curP.z, curP.y, this.controls.getYaw()) ?? null
				: null,
			activeOsmInspect: !this.buildMode && this.isOsmWorldMap() ? this.activeOsmInspect : null,
			osmAnomalyMarkers: this.isOsmWorldMap() ? this.osmAnomalyMarkers : [],
			activeCorruptedHud: !this.buildMode ? this.activeCorruptedHud : null,
			navHud:
				!this.buildMode && this.isLegacyCityMap()
					? {
							playerX: Number(curP.x.toFixed(1)),
							playerZ: Number(curP.z.toFixed(1)),
							playerYaw: this.controls.getYaw(),
							seed: this.map.seed ?? 2027,
							poweredChunks: Array.from(this.chunkManager.getPoweredChunks()),
							waypoint: this.waypointTarget ? { x: this.waypointTarget.x, z: this.waypointTarget.z } : null,
							markers: this.cityInteractive.getNavMarkers(curP.x, curP.z, 130),
							progress: {
								powered: appState.cityProgress.poweredChunks.length,
								antennas: appState.cityProgress.antennasAligned,
								terminals: appState.cityProgress.terminalsSolved,
								reactors: appState.cityProgress.reactorsSolved,
								lamps: appState.cityProgress.lampsLit
							}
						}
					: null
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
			if (exit) {
				const gy = this.sampleWorldSupportY(exit.x, exit.z);
				const safeY = Math.max(exit.y, gy + 1.75);
				this.controls.setPose(exit.x, safeY, exit.z, exit.yaw, -0.02);
			}
			this.activeOsmInspect = null;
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
		return [
			{
				name: 'botscript',
				aliases: ['daemon', 'program'],
				usage: 'botscript <active|pid|guide|gc|runner> <cmd1; cmd2; ... | stop>',
				description: 'Program a live Daemon AI-Bot with CommandBus-style instructions (goto, patrol, follow, scan, harvest, light, wait, return, loop).',
				minRole: 'user',
				remoteAllowed: true,
				handler: (ctx) => {
					const targetArg = ctx.args[0];
					const body = ctx.args.slice(1).join(' ').trim();
					if (!targetArg || !body) {
						return { ok: false, error: 'Usage: botscript <active|pid|guide|gc|runner> <goto x z; scan; loop | stop>' };
					}
					const agent =
						targetArg.toLowerCase() === 'active' && this.activeBotCard
							? this.daemonSystem.getAgentById(this.activeBotCard.id)
							: this.daemonSystem.findAgentByTarget(targetArg);
					if (!agent) {
						return { ok: false, error: `No Daemon bot matching "${targetArg}".` };
					}
					if (body.toLowerCase() === 'stop') {
						this.daemonSystem.stopAgentScript(agent.id);
						if (this.activeBotCard?.id === agent.id) {
							this.activeBotCard = { ...this.activeBotCard, scriptRunning: false, scriptStatus: 'STANDBY' };
							this.emitBuilderHud(true);
						}
						return { ok: true, output: `Daemon [PID:${agent.pid}] script stopped.` };
					}
					const p = this.getPlayerPosition();
					const res = this.daemonSystem.setAgentScript(agent.id, body, { x: p.x, z: p.z });
					if (!res.ok || !res.program) {
						return { ok: false, error: res.error ?? 'Invalid bot script' };
					}
					if (this.activeBotCard?.id === agent.id) {
						this.activeBotCard = {
							...this.activeBotCard,
							following: false,
							scriptRaw: res.program.raw,
							scriptRunning: true,
							scriptStatus: res.program.lastStepLabel
						};
						this.emitBuilderHud(true);
					}
					return {
						ok: true,
						output: `Daemon [PID:${agent.pid} · ${agent.daemonClass}] running ${res.program.instructions.length} step(s): ${res.program.raw}`
					};
				}
			}
		];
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
		this.voxelManager?.dispose();
		this.osmManager?.dispose();
		if (this.osmDayLights) {
			this.scene.remove(this.osmDayLights);
			this.osmDayLights = null;
		}
		this.archManager?.dispose();
		this.archAtmosphere?.dispose();
		this.bloomComposer?.dispose();
		this.ecosystemSystem.dispose();
		this.weatherSystem.dispose();
		this.daemonSystem.dispose();
		this.corruptedZones.dispose();
		this.cityInteractive.dispose();
		this.scene.remove(this.voxelAimWire, this.voxelCompilePreview, this.archAimWire, this.waypointBeam);
		(this.voxelAimWire.material as THREE.Material).dispose();
		(this.voxelCompilePreview.material as THREE.Material).dispose();
		(this.archAimWire.material as THREE.Material).dispose();
		(this.waypointBeam.material as THREE.Material).dispose();
		if (this.archGhostGroup) {
			this.scene.remove(this.archGhostGroup);
			(this.archGhostGroup.userData.disposeGhost as (() => void) | undefined)?.();
		}
		for (const vp of this.voxelPullParticles) {
			this.scene.remove(vp.mesh);
			vp.mat.dispose();
		}
		this.voxelPullParticles = [];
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
		networkManager.setActiveWorldMeta(null);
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
