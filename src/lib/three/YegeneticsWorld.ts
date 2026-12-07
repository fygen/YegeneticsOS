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
import { CyberDaemonSystem } from '$lib/engine/CyberDaemonSystem';
import { DynamicSpawner, type DynamicPropKind } from '$lib/engine/DynamicSpawner';
import { EcosystemPropSystem } from '$lib/engine/EcosystemPropSystem';
import { controlBindings } from '$lib/engine/ControlBindings';
import { mapSlotStore } from '$lib/engine/MapSlotStore';
import { buildPeerPortalSlots } from '$lib/engine/PortalHubMath';
import { NeonTrailSystem } from '$lib/engine/NeonTrailSystem';
import { createWorldRules, formatWorldRules, getRuleTags, type WorldRuleConfig } from '$lib/engine/WorldRules';
import { commandBus } from '$lib/engine/commandRegistry';
import type { CommandDefinition } from '$lib/engine/CommandBus';
import type { SceneRuntime, SpawnEntityOptions, SpawnEntityResult } from '$lib/engine/SceneRuntime';
import { PulseCycleManager, type VehicleHudState } from '$lib/engine/VehicleSystem';
import { networkManager } from '$lib/net/NetworkManager';
import { appState } from '$lib/stores/appState.svelte';
import type {
	AimTarget,
	BotFaction,
	CvItem,
	DiscThrowEvent,
	GravityMode,
	LangCode,
	LobbyDiscHudState,
	PdfEntry,
	PerfTelemetry,
	ProfileData,
	QualityLevel,
	SpawnableEntityKind,
	SwingStyle,
	WorldPresetId
} from '$lib/types';
import { ControlsManager, type BoxObstacle } from './ControlsManager';
import { createAboutFaceTextures, createItemFaceTextures, type FaceTextureSet } from './FaceTextureFactory';
import { GliderRig } from './GliderRig';
import { RemoteAvatarManager } from './RemoteAvatarManager';
import { createSafeWebGLRenderer, disposeWebGLRenderer } from './webgl';

export interface ColumnNode {
	id: string;
	title: string;
	dateLabel: string;
	category: string;
	position: THREE.Vector3;
	rotY: number;
	accent: string;
	hasVideo: boolean;
	item?: CvItem;
	faceMeshes: THREE.Mesh[];
	textureSet: FaceTextureSet | null;
	dist: number;
}

export interface WorldCallbacks {
	onOpenFullscreen: (itemId: string, options?: { autoVideo?: boolean; fromFps?: boolean }) => void;
	onNearestChange: (itemId: string | null) => void;
	onAimChange: (target: AimTarget | null) => void;
	onFpsChange: (locked: boolean) => void;
	onSprintChange: (sprinting: boolean) => void;
	onCrouchChange: (crouching: boolean) => void;
	onToggleTerminal: () => void;
	onEnterArcade?: () => void;
	onOpenPortalSlot?: (slotIndex: number) => void;
	onOpenOsmPortal?: () => void;
	onEnterCustomSlot?: (slotIndex: number) => void;
	onLobbyDiscHud?: (hud: LobbyDiscHudState) => void;
	onVehicleHud?: (hud: VehicleHudState) => void;
	onTelemetry?: (stats: PerfTelemetry) => void;
	onWebGLError?: (err: unknown) => void;
	isModalOpen: () => boolean;
}

interface LobbyDiscVisual {
	state: DiscState;
	group: THREE.Group;
	ringMat: THREE.MeshBasicMaterial;
	coreMat: THREE.MeshBasicMaterial;
	trailLine: THREE.Line;
	trailGeo: THREE.BufferGeometry;
	trailMat: THREE.LineBasicMaterial;
	trailPositions: Float32Array;
}

const LOBBY_TRAIL_POINTS = 18;

const PRISM_W = 3.2;
const PRISM_H = 4.25;
const PRISM_D = 3.2;
const FACE_W = 3.04;
const FACE_H = 3.92;
const FACE_OFFSET = PRISM_W / 2 + 0.025;
const MAX_ACTIVE_TEX_COLS = 7;

export class YegeneticsWorld implements SceneRuntime {
	readonly sceneId = '3d-lobby';
	readonly sceneLabel = '3D CV Lobby';

	private container: HTMLElement;
	private callbacks: WorldCallbacks;
	private isTouch: boolean;

	private scene = new THREE.Scene();
	private worldGroup = new THREE.Group();
	private camera: THREE.PerspectiveCamera;
	private renderer: THREE.WebGLRenderer;
	private controls: ControlsManager;
	private gliderRig = new GliderRig('#00f0ff');
	private remoteAvatars: RemoteAvatarManager;

	private floorShaderMat: THREE.ShaderMaterial | null = null;
	private pathRibbonMat: THREE.MeshBasicMaterial | null = null;
	private gravityMode: GravityMode = 'normal';
	private elapsedZeroG = 0;
	private readonly arcadeGatePos = new THREE.Vector3(-5.6, 0, 2.2);
	private arcadeGateTriggered = false;
	private readonly centralPortalPos = new THREE.Vector3(7.6, 0, 2.2);
	private readonly osmGatePos = new THREE.Vector3(-6.8, 0, 7.2);
	private customPortalsGroup: THREE.Group | null = null;
	private portalDisposables: Array<{ dispose: () => void }> = [];
	private portalInteractableMeshes: THREE.Mesh[] = [];
	private centralPortalTriggered = false;
	private osmGateTriggered = false;

	private columns: ColumnNode[] = [];
	private interactableMeshes: THREE.Mesh[] = [];
	private pointLights: THREE.PointLight[] = [];
	private sharedFaceGeo = new THREE.PlaneGeometry(FACE_W, FACE_H);
	private placeholderFaceMat = new THREE.MeshBasicMaterial({ color: 0x040b12 });

	private disposables: Array<{ dispose: () => void }> = [];
	private worldDisposables: Array<{ dispose: () => void }> = [];

	private rafId = 0;
	private pausedHidden = false;
	private contextLost = false;
	private disposeContextListeners: (() => void) | null = null;
	private clock = new THREE.Clock();
	private resizeObserver: ResizeObserver;

	// Pre-allocated scratch buffers (ZERO GC per frame)
	private readonly raycaster = new THREE.Raycaster();
	private readonly ndcVec = new THREE.Vector2();
	private readonly centerNdc = new THREE.Vector2(0, 0);
	private frameCounter = 0;

	// DRS & Quality
	private qualityMode: QualityLevel = 'auto';
	private currentDpr = 1;
	private frameTimes: number[] = [];
	private lastTelemetryTime = 0;
	private fpsAccumulator = 0;
	private fpsFrames = 0;
	private rendererLabel = 'WebGL';

	private currentNearest: string | null = null;
	private currentAimKey = '';
	private storedProfile: ProfileData | null = null;
	private storedPdfs: PdfEntry[] = [];
	private storedLang: LangCode = 'en';

	// Safe Lobby Practice Disc state
	private lobbyPhysicsBoxes: ArenaBox[] = [];
	private lobbyBounds: ArenaBounds = { minX: -16, maxX: 16, minY: 0, maxY: 14, minZ: -220, maxZ: 14 };
	private lobbyDiscs = new Map<string, LobbyDiscVisual>();
	private lobbyDiscGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.05, 6);
	private lobbyCoreGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.06, 6);
	private lobbyBladeGeo = new THREE.BoxGeometry(0.58, 0.022, 0.075);
	private lobbyDiscCounter = 0;
	private lobbyHandDisc: THREE.Group;
	private lobbyHandMat: THREE.MeshBasicMaterial;
	private lobbyPreviewLine: THREE.Line;
	private lobbyPreviewPositions = new Float32Array(26 * 3);
	private lobbyPreviewGeo = new THREE.BufferGeometry();
	private lobbyPreviewMat: THREE.LineBasicMaterial;
	private lobbySparks: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; vel: THREE.Vector3; life: number; maxLife: number }> = [];
	private nextLobbySpark = 0;

	private lobbyCharging = false;
	private lobbyChargeTime = 0;
	private lobbyChargeStyle: SwingStyle = 'straight';
	private lobbySwipeX = 0;
	private lobbySwipeY = 0;
	private fpsHoldTimer: ReturnType<typeof setTimeout> | null = null;
	private rmbCharging = false;
	private lastRmbX = 0;
	private lastRmbY = 0;
	private unsubLobbyThrow: () => void;
	private unsubLobbyTrail: () => void;

	// Neon Motor (PulseCycle) + Corridor Energy Nodes + DynamicSpawner + Rules & AI Bots
	private rules: WorldRuleConfig = createWorldRules('lobby');
	private botManager = new AiBotManager();
	private vehicles: PulseCycleManager;
	private trailSystem: NeonTrailSystem;
	private daemonSystem: CyberDaemonSystem;
	private lobbyEcosystem: EcosystemPropSystem;
	private hoveredDaemonLabel: string | null = null;
	private lastLobbyPos = new THREE.Vector3(0, 1.75, 7.6);
	private spawner: DynamicSpawner;
	private energyNodes: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; pos: THREE.Vector3; cooldown: number }> = [];
	private cachedInteractables: BotInteractableNode[] = [];
	private baseLobbyObstacles: BoxObstacle[] = [];
	private baseLobbyPhysicsBoxes: ArenaBox[] = [];
	private lobbyObstacles: BoxObstacle[] = [];
	private lobbySpeedMul = 1;
	private lobbyJumpMul = 1;
	private lobbyParryTimer = 0;
	private lobbyParryCooldown = 0;
	private lobbyDesyncTimer = 0;
	private lobbyHurtCooldown = 0;
	private lobbyScore = 0;
	private lobbyDeaths = 0;
	private lobbyCombo = 0;
	private lobbyLastKiller = '';
	private lastCombatHudAt = 0;
	private lastVehicleHudAt = 0;
	private readonly _sparkVec = new THREE.Vector3();
	private readonly _botOrigin = new THREE.Vector3();
	private readonly _botFwd = new THREE.Vector3();
	private readonly _botRight = new THREE.Vector3();
	private readonly _botUp = new THREE.Vector3();

	private readonly _fwd = new THREE.Vector3();
	private readonly _right = new THREE.Vector3();
	private readonly _up = new THREE.Vector3();

	private cameraAnim: {
		startTime: number;
		duration: number;
		fromPos: THREE.Vector3;
		toPos: THREE.Vector3;
		fromYaw: number;
		toYaw: number;
		fromPitch: number;
		toPitch: number;
		onDone?: () => void;
	} | null = null;

	constructor(container: HTMLElement, callbacks: WorldCallbacks, initialQuality: QualityLevel = 'auto', isTouch = false) {
		this.container = container;
		this.callbacks = callbacks;
		this.qualityMode = initialQuality;
		this.isTouch = isTouch;

		const width = container.clientWidth || window.innerWidth;
		const height = container.clientHeight || window.innerHeight;

		this.scene.background = new THREE.Color(0x000000);
		this.scene.fog = new THREE.FogExp2(0x000000, 0.017);
		this.scene.add(this.worldGroup);

		this.camera = new THREE.PerspectiveCamera(65, width / height, 0.1, 210);
		this.scene.add(this.camera);

		try {
			const created = createSafeWebGLRenderer({
				antialias: !isTouch && initialQuality === 'high',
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

		this.currentDpr = this.targetDprForQuality(initialQuality);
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
				if (this.vehicles.isMounted()) {
					this.toggleMountCycle();
					return;
				}
				const pose = this.controls.getPoseSnapshot();
				if (this.vehicles.findNearestCycle(pose.x, pose.z)) {
					this.toggleMountCycle();
					return;
				}
				if (this.controls.isPointerLocked()) {
					const hit = this.raycastCenter();
					if (hit) {
						this.controls.exitPointerLock();
						if (hit.itemId === '__arcade__') {
							this.callbacks.onEnterArcade?.();
						} else if (hit.itemId === '__osm_gate__') {
							this.callbacks.onOpenOsmPortal?.();
						} else if (hit.itemId === '__portal_hub__' || hit.itemId.startsWith('__portal_slot_')) {
							this.callbacks.onOpenPortalSlot?.(0);
						} else {
							this.callbacks.onOpenFullscreen(hit.itemId, { autoVideo: hit.isVideo, fromFps: true });
						}
						return;
					}
				}
				if (this.currentNearest) {
					const fromFps = this.controls.isPointerLocked();
					if (fromFps) this.controls.exitPointerLock();
					this.callbacks.onOpenFullscreen(this.currentNearest, { fromFps });
					return;
				}
				const ping = this.daemonSystem?.pingHovered();
				if (ping?.ok && ping.message) {
					soundEngine.playEnergyPickup();
					appState.showToast(ping.message, 3400);
				}
			},
			onFpsChange: (locked) => {
				this.callbacks.onFpsChange(locked);
				if (!locked) {
					this.currentAimKey = '';
					this.callbacks.onAimChange(null);
				}
			},
			onPointerDelta: (dx, dy) => {
				if (this.lobbyCharging) {
					this.accumulateLobbySwipe(dx, dy);
				}
			},
			onScreenTap: (cx, cy) => this.pickAtClientPoint(cx, cy),
			onSprintChange: (s) => this.callbacks.onSprintChange(s),
			onCrouchChange: (c) => this.callbacks.onCrouchChange(c),
			onJump: (dbl) => (dbl ? soundEngine.playDoubleJump() : soundEngine.playJump()),
			onLand: (imp) => soundEngine.playLand(imp),
			onSlide: () => soundEngine.playSlide(),
			onMantle: () => soundEngine.playMantle(),
			onGlideChange: (g) => {
				appState.gliding = g;
			},
			consumeGlideEnergy: (amt) => appState.consumeEnergy(amt),
			onToggleTerminal: () => this.callbacks.onToggleTerminal(),
			isPaused: () => appState.isInputBlocked() || this.callbacks.isModalOpen() || this.cameraAnim !== null
		});

		this.controls.setPose(0, 1.75, 7.6, 0, -0.03);
		this.camera.add(this.gliderRig.group);
		this.remoteAvatars = new RemoteAvatarManager(this.scene);
		this.vehicles = new PulseCycleManager(this.scene);
		this.vehicles.spawnCycle(4.2, 0, 5.2, 0, '#00f0ff');
		this.vehicles.spawnCopter(-4.2, 0, 5.2, 0, '#00ff9d');
		this.buildEnergyNodes();

		// Safe-lobby practice hand disc (shown only while charging)
		this.lobbyHandMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff, wireframe: true });
		const handRing = new THREE.Mesh(this.lobbyDiscGeo, this.lobbyHandMat);
		const handCoreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
		const handCore = new THREE.Mesh(this.lobbyCoreGeo, handCoreMat);
		this.lobbyHandDisc = new THREE.Group();
		this.lobbyHandDisc.add(handRing, handCore);
		this.lobbyHandDisc.position.set(0.42, -0.34, -0.68);
		this.lobbyHandDisc.visible = false;
		this.camera.add(this.lobbyHandDisc);
		this.disposables.push(this.lobbyHandMat, handCoreMat);

		this.lobbyPreviewGeo.setAttribute('position', new THREE.BufferAttribute(this.lobbyPreviewPositions, 3));
		this.lobbyPreviewMat = new THREE.LineBasicMaterial({
			color: 0x00f0ff,
			transparent: true,
			opacity: 0.72
		});
		this.lobbyPreviewLine = new THREE.Line(this.lobbyPreviewGeo, this.lobbyPreviewMat);
		this.lobbyPreviewLine.visible = false;
		this.lobbyPreviewLine.frustumCulled = false;
		this.scene.add(this.lobbyPreviewLine);
		this.disposables.push(this.lobbyPreviewGeo, this.lobbyPreviewMat);

		const sparkGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
		this.disposables.push(sparkGeo);
		for (let i = 0; i < 18; i++) {
			const mat = new THREE.MeshBasicMaterial({ color: '#00f0ff' });
			const mesh = new THREE.Mesh(sparkGeo, mat);
			mesh.visible = false;
			this.scene.add(mesh);
			this.disposables.push(mat);
			this.lobbySparks.push({ mesh, mat, vel: new THREE.Vector3(), life: 0, maxLife: 0.3 });
		}

		this.trailSystem = new NeonTrailSystem(this.scene);
		this.unsubLobbyThrow = networkManager.onThrow((ev) => {
			if (ev.scene === '3d') {
				this.spawnLobbyDisc(ev);
			}
		});
		this.unsubLobbyTrail = networkManager.onTrailSegment((pkt) => {
			if (pkt.scene === '3d') {
				this.trailSystem.addRemoteSegment(pkt);
			}
		});

		this.container.addEventListener('mousedown', this.onLobbyMouseDown);
		this.container.addEventListener('contextmenu', this.onLobbyContextMenu);
		window.addEventListener('mousemove', this.onLobbyMouseMove);
		window.addEventListener('mouseup', this.onLobbyMouseUp);
		window.addEventListener('keydown', this.onLobbyExtraKey);

		this.setupLightsAndShaderFloor();

		this.resizeObserver = new ResizeObserver(() => this.handleResize());
		this.resizeObserver.observe(container);
		document.addEventListener('visibilitychange', this.onVisibilityChange);
		this.spawner = new DynamicSpawner(this.scene);
		this.lobbyEcosystem = new EcosystemPropSystem(this.scene);
		this.lobbyEcosystem.syncObjects([
			{ id: 'lob-gctree-l', t: 'gc-tree', x: -13.5, y: 0, z: 4, sx: 3.4, sy: 7.2, sz: 3.4, c: '#00f0ff' },
			{ id: 'lob-gctree-r', t: 'gc-tree', x: 13.5, y: 0, z: 4, sx: 3.4, sy: 7.2, sz: 3.4, c: '#00ff9d' },
			{ id: 'lob-beacon', t: 'ping-beacon', x: -13.5, y: 0, z: -8, sx: 1.5, sy: 8.5, sz: 1.5, c: '#ffe600' },
			{ id: 'lob-cache', t: 'cache-bench', x: 13.5, y: 0, z: -6, sx: 4.0, sy: 0.65, sz: 4.0, c: '#00f0ff' },
			{ id: 'lob-null', t: 'null-unit', x: 13.5, y: 0, z: -13, sx: 2.0, sy: 2.2, sz: 2.0, c: '#b44cff' }
		]);
		this.daemonSystem = new CyberDaemonSystem(this.scene);
		this.daemonSystem.spawnDaemon('crawler-guide', 4.5, 1.5, 4.5);
		this.daemonSystem.spawnDaemon('garbage-collector', -6.5, 0, 5.5);
		this.daemonSystem.spawnDaemon('firewall-guard', 9.5, 0, -2.5);
		this.daemonSystem.spawnDaemon('data-runner', -11, 0, -4);
		this.daemonSystem.spawnDaemon('cron-swarm', 0, 2.2, -2);
		this.startLoop();
		commandBus.registerActiveScene(this);
		appState.registerSceneRuleHandler((patch) => this.applyRules(patch));
	}

	private targetDprForQuality(q: QualityLevel): number {
		const raw = window.devicePixelRatio || 1;
		if (q === 'low') return Math.min(raw, 1.0);
		if (q === 'medium') return Math.min(raw, 1.25);
		if (q === 'high') return Math.min(raw, 1.75);
		return Math.min(raw, this.isTouch ? 1.25 : 1.5);
	}

	private faceTexResolution(): [number, number] {
		if (this.qualityMode === 'low' || (this.qualityMode === 'auto' && this.isTouch)) {
			return [384, 480];
		}
		if (this.qualityMode === 'high') return [640, 800];
		return [512, 640];
	}

	setQuality(level: QualityLevel) {
		this.qualityMode = level;
		this.currentDpr = this.targetDprForQuality(level);
		this.renderer.setPixelRatio(this.currentDpr);
		this.frameTimes.length = 0;

		const maxLights = level === 'low' ? 2 : level === 'medium' ? 3 : 4;
		for (let i = 0; i < this.pointLights.length; i++) {
			if (i >= maxLights) this.pointLights[i].intensity = 0;
		}
		for (const col of this.columns) {
			this.releaseColumnTextures(col);
		}
	}

	setThemeColor(hex: string) {
		this.gliderRig.setColor(hex);
		if (this.floorShaderMat) {
			this.floorShaderMat.uniforms.uGridColor.value.set(hex);
		}
		if (this.pathRibbonMat) {
			this.pathRibbonMat.color.set(hex);
		}
	}

	setGravityMode(mode: GravityMode) {
		this.gravityMode = mode;
		this.controls.setGravityMode(mode);
	}

	teleportToQuery(query: string): string | null {
		const q = query.trim().toLowerCase();
		if (!q) return null;
		if (q === 'start' || q === 'about' || q === 'home') {
			this.jumpToItem('__about__');
			return this.storedProfile?.name || 'About';
		}
		const match = this.columns.find((c) => {
			if (c.id.toLowerCase().includes(q) || c.title.toLowerCase().includes(q)) return true;
			if (c.item) {
				const tags = c.item.tags.join(' ').toLowerCase();
				return c.item.organization.toLowerCase().includes(q) || tags.includes(q);
			}
			return false;
		});
		if (!match) return null;
		this.jumpToItem(match.id);
		return match.title;
	}

	private setupLightsAndShaderFloor() {
		const ambient = new THREE.AmbientLight(0x0c1926, 0.7);
		this.scene.add(ambient);

		for (let i = 0; i < 4; i++) {
			const light = new THREE.PointLight(0x00f0ff, 18, 16, 1.5);
			light.position.set(0, 3.4, 0);
			this.scene.add(light);
			this.pointLights.push(light);
		}

		// 1-Draw-Call Procedural GLSL Floor (precision highp float, zero fwidth for 100% iOS Metal/ANGLE compatibility)
		const floorGeo = new THREE.PlaneGeometry(110, 420);
		const floorMat = new THREE.ShaderMaterial({
			uniforms: {
				uGridColor: { value: new THREE.Color(0x00f0ff) },
				uBgColor: { value: new THREE.Color(0x020408) }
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
					vec2 coord = vWorldPos.xz * 0.4;
					vec2 grid = abs(fract(coord - 0.5) - 0.5);
					float line = 1.0 - smoothstep(0.0, 0.045, min(grid.x, grid.y));
					float dist = length(vWorldPos.xz - cameraPosition.xz);
					float fade = exp(-dist * 0.028);
					vec3 col = mix(uBgColor, uGridColor * 0.34, line * fade);
					gl_FragColor = vec4(col, 1.0);
				}
			`
		});
		this.floorShaderMat = floorMat;
		const floor = new THREE.Mesh(floorGeo, floorMat);
		floor.rotation.x = -Math.PI / 2;
		floor.position.set(0, 0, -160);
		this.scene.add(floor);
		this.disposables.push(floorGeo, floorMat);
	}

	buildWorld(profile: ProfileData, items: CvItem[], pdfs: PdfEntry[], lang: LangCode) {
		this.clearWorld();
		this.storedProfile = profile;
		this.storedPdfs = pdfs;
		this.storedLang = lang;

		const total = items.length + 1;
		const obstacles: BoxObstacle[] = [];
		const pathPoints: THREE.Vector3[] = [];

		// Instanced prism cores + halos + single merged wireframe LineSegments
		const coreGeo = new THREE.BoxGeometry(PRISM_W, PRISM_H, PRISM_D);
		const coreMat = new THREE.MeshStandardMaterial({
			color: 0x050d16,
			roughness: 0.4,
			metalness: 0.68
		});
		const coreInstanced = new THREE.InstancedMesh(coreGeo, coreMat, total);

		const ringGeo = new THREE.RingGeometry(2.2, 2.4, 4);
		const ringMat = new THREE.MeshBasicMaterial({
			color: 0xffffff,
			side: THREE.DoubleSide,
			transparent: true,
			opacity: 0.72
		});
		const ringInstanced = new THREE.InstancedMesh(ringGeo, ringMat, total);

		const edgeBase = new THREE.EdgesGeometry(coreGeo);
		const basePosAttr = edgeBase.getAttribute('position');
		const vertsPerBox = basePosAttr.count;
		const mergedPositions = new Float32Array(total * vertsPerBox * 3);
		const mergedColors = new Float32Array(total * vertsPerBox * 3);

		const dummy = new THREE.Object3D();
		const tmpColor = new THREE.Color();
		const tmpVec = new THREE.Vector3();
		const tmpQuat = new THREE.Quaternion();
		const yAxis = new THREE.Vector3(0, 1, 0);

		const addColumnGeometry = (idx: number, pos: THREE.Vector3, rotY: number, accentHex: string) => {
			tmpColor.set(accentHex);

			dummy.position.set(pos.x, PRISM_H / 2, pos.z);
			dummy.rotation.set(0, rotY, 0);
			dummy.scale.set(1, 1, 1);
			dummy.updateMatrix();
			coreInstanced.setMatrixAt(idx, dummy.matrix);
			coreInstanced.setColorAt(idx, tmpColor);

			dummy.position.set(pos.x, 0.025, pos.z);
			dummy.rotation.set(-Math.PI / 2, 0, Math.PI / 4 + rotY);
			dummy.updateMatrix();
			ringInstanced.setMatrixAt(idx, dummy.matrix);
			ringInstanced.setColorAt(idx, tmpColor);

			tmpQuat.setFromAxisAngle(yAxis, rotY);
			for (let v = 0; v < vertsPerBox; v++) {
				tmpVec.set(basePosAttr.getX(v) * 1.006, basePosAttr.getY(v) * 1.004 + PRISM_H / 2, basePosAttr.getZ(v) * 1.006);
				tmpVec.applyQuaternion(tmpQuat);
				tmpVec.add(pos);
				const outIdx = (idx * vertsPerBox + v) * 3;
				mergedPositions[outIdx] = tmpVec.x;
				mergedPositions[outIdx + 1] = tmpVec.y;
				mergedPositions[outIdx + 2] = tmpVec.z;
				mergedColors[outIdx] = tmpColor.r;
				mergedColors[outIdx + 1] = tmpColor.g;
				mergedColors[outIdx + 2] = tmpColor.b;
			}
		};

		// 1. Start / About Monolith at (0, 0, 0)
		const aboutPos = new THREE.Vector3(0, 0, 0);
		addColumnGeometry(0, aboutPos, 0, '#e0fbff');
		pathPoints.push(new THREE.Vector3(0, 0.015, 0));
		obstacles.push(this.makeObstacle(aboutPos));
		this.columns.push(this.createColumnNode('__about__', profile.name, 'START', 'about', aboutPos, 0, '#e0fbff', false));

		// 2. Chronological Zigzag Columns (Newest -> Oldest)
		const zSpacing = 11.5;
		const xOffset = 5.0;
		items.forEach((item, i) => {
			const idx = i + 1;
			const side = i % 2 === 0 ? 1 : -1;
			const pos = new THREE.Vector3(side * xOffset, 0, -idx * zSpacing);
			const rotY = side > 0 ? -0.32 : 0.32;
			const accent = this.colorForItem(item);

			addColumnGeometry(idx, pos, rotY, accent);
			obstacles.push(this.makeObstacle(pos));

			const spinePoint = new THREE.Vector3(side * 2.2, 0.015, pos.z);
			pathPoints.push(spinePoint);
			this.createGroundSpurAndDate(spinePoint, pos, side, item.dateLabel, accent);

			this.columns.push(
				this.createColumnNode(item.id, item.title, item.dateLabel, item.type, pos, rotY, accent, item.videos.length > 0, item)
			);
		});

		coreInstanced.instanceMatrix.needsUpdate = true;
		if (coreInstanced.instanceColor) coreInstanced.instanceColor.needsUpdate = true;
		ringInstanced.instanceMatrix.needsUpdate = true;
		if (ringInstanced.instanceColor) ringInstanced.instanceColor.needsUpdate = true;

		const mergedEdgeGeo = new THREE.BufferGeometry();
		mergedEdgeGeo.setAttribute('position', new THREE.BufferAttribute(mergedPositions, 3));
		mergedEdgeGeo.setAttribute('color', new THREE.BufferAttribute(mergedColors, 3));
		const mergedEdgeMat = new THREE.LineBasicMaterial({ vertexColors: true });
		const mergedEdges = new THREE.LineSegments(mergedEdgeGeo, mergedEdgeMat);

		this.worldGroup.add(coreInstanced, ringInstanced, mergedEdges);
		this.worldDisposables.push(coreGeo, coreMat, ringGeo, ringMat, edgeBase, mergedEdgeGeo, mergedEdgeMat);

		const minZBound = -(items.length + 2) * zSpacing;
		this.lobbyPhysicsBoxes = obstacles.map((o) => ({
			minX: o.minX,
			maxX: o.maxX,
			minY: 0,
			maxY: o.topY,
			minZ: o.minZ,
			maxZ: o.maxZ
		}));
		this.lobbyBounds = { minX: -16, maxX: 16, minY: 0, maxY: 14, minZ: minZBound, maxZ: 14 };
		this.baseLobbyObstacles = obstacles;
		this.baseLobbyPhysicsBoxes = [...this.lobbyPhysicsBoxes];
		this.lobbyObstacles = obstacles;
		this.createGroundPathRibbon(pathPoints);
		this.createArcadeGate(lang);
		this.buildCustomPortals(lang);
		this.syncDynamicObstacles();
	}

	private syncDynamicObstacles() {
		const dynObs = this.spawner ? this.spawner.getBoxObstacles() : [];
		this.lobbyObstacles = [...this.baseLobbyObstacles, ...dynObs];
		const dynArena = this.spawner ? this.spawner.getArenaBoxes() : [];
		this.lobbyPhysicsBoxes = [...this.baseLobbyPhysicsBoxes, ...dynArena];
		this.controls.setObstacles(this.lobbyObstacles, this.lobbyBounds.minZ);
	}

	private createArcadeGate(lang: LangCode) {
		const gateGroup = new THREE.Group();
		gateGroup.position.copy(this.arcadeGatePos);
		gateGroup.rotation.y = 0.42;

		const pillarGeo = new THREE.BoxGeometry(0.26, 3.6, 0.26);
		const pillarMat = new THREE.MeshBasicMaterial({ color: 0xb44cff });
		const leftP = new THREE.Mesh(pillarGeo, pillarMat);
		leftP.position.set(-1.35, 1.8, 0);
		const rightP = new THREE.Mesh(pillarGeo, pillarMat);
		rightP.position.set(1.35, 1.8, 0);

		const topGeo = new THREE.BoxGeometry(3.1, 0.28, 0.3);
		const topBar = new THREE.Mesh(topGeo, pillarMat);
		topBar.position.set(0, 3.65, 0);

		// Portal shimmer plane (clickable via Raycaster!)
		const portalGeo = new THREE.PlaneGeometry(2.44, 3.4);
		const portalMat = new THREE.MeshBasicMaterial({
			color: 0xff9e00,
			transparent: true,
			opacity: 0.24,
			side: THREE.DoubleSide
		});
		const portalPlane = new THREE.Mesh(portalGeo, portalMat);
		portalPlane.position.set(0, 1.75, 0);
		const gateLabel = lang === 'tr' ? 'ARCADE KAPISI // 3D DİSK ARENASI' : 'ARCADE GATE // 3D DISC ARENA';
		portalPlane.userData = { itemId: '__arcade__', title: gateLabel, face: 'front', hasVideo: false };
		this.interactableMeshes.push(portalPlane);

		// Neon sign header above gate
		const canvas = document.createElement('canvas');
		canvas.width = 512;
		canvas.height = 128;
		const c2d = canvas.getContext('2d')!;
		c2d.fillStyle = '#070412';
		c2d.fillRect(4, 8, 504, 112);
		c2d.strokeStyle = '#ff9e00';
		c2d.lineWidth = 4;
		c2d.strokeRect(4, 8, 504, 112);
		c2d.fillStyle = '#ffd38a';
		c2d.font = 'bold 28px ui-monospace, Menlo, monospace';
		c2d.textAlign = 'center';
		c2d.textBaseline = 'middle';
		c2d.fillText(gateLabel, 256, 64);

		const signTex = new THREE.CanvasTexture(canvas);
		signTex.generateMipmaps = false;
		signTex.minFilter = THREE.LinearFilter;
		signTex.colorSpace = THREE.SRGBColorSpace;
		const signGeo = new THREE.PlaneGeometry(3.2, 0.8);
		const signMat = new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide });
		const signMesh = new THREE.Mesh(signGeo, signMat);
		signMesh.position.set(0, 4.28, 0);

		gateGroup.add(leftP, rightP, topBar, portalPlane, signMesh);
		this.worldGroup.add(gateGroup);
		this.worldDisposables.push(pillarGeo, pillarMat, topGeo, portalGeo, portalMat, signTex, signGeo, signMat);
	}

	private createColumnNode(
		id: string,
		title: string,
		dateLabel: string,
		category: string,
		pos: THREE.Vector3,
		rotY: number,
		accent: string,
		hasVideo: boolean,
		item?: CvItem
	): ColumnNode {
		const pivot = new THREE.Group();
		pivot.position.copy(pos);
		pivot.rotation.y = rotY;
		this.worldGroup.add(pivot);

		const faceDefs = [
			{ name: 'front', x: 0, z: FACE_OFFSET, ry: 0 },
			{ name: 'right', x: FACE_OFFSET, z: 0, ry: Math.PI / 2 },
			{ name: 'left', x: -FACE_OFFSET, z: 0, ry: -Math.PI / 2 },
			{ name: 'back', x: 0, z: -FACE_OFFSET, ry: Math.PI }
		];

		const faceMeshes: THREE.Mesh[] = [];
		for (const f of faceDefs) {
			const mesh = new THREE.Mesh(this.sharedFaceGeo, this.placeholderFaceMat);
			mesh.position.set(f.x, PRISM_H / 2, f.z);
			mesh.rotation.y = f.ry;
			mesh.userData = { itemId: id, title, face: f.name, hasVideo };
			pivot.add(mesh);
			faceMeshes.push(mesh);
			this.interactableMeshes.push(mesh);
		}

		return {
			id,
			title,
			dateLabel,
			category,
			position: pos,
			rotY,
			accent,
			hasVideo,
			item,
			faceMeshes,
			textureSet: null,
			dist: 999
		};
	}

	private createGroundPathRibbon(points: THREE.Vector3[]) {
		if (points.length < 2) return;
		const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.12);
		const samples = curve.getPoints(points.length * 14);
		const halfW = 0.13;
		const positions: number[] = [];

		for (let i = 0; i < samples.length - 1; i++) {
			const a = samples[i];
			const b = samples[i + 1];
			const dx = b.x - a.x;
			const dz = b.z - a.z;
			const len = Math.hypot(dx, dz) || 1;
			const nx = (-dz / len) * halfW;
			const nz = (dx / len) * halfW;

			positions.push(a.x - nx, 0.015, a.z - nz);
			positions.push(a.x + nx, 0.015, a.z + nz);
			positions.push(b.x - nx, 0.015, b.z - nz);

			positions.push(a.x + nx, 0.015, a.z + nz);
			positions.push(b.x + nx, 0.015, b.z + nz);
			positions.push(b.x - nx, 0.015, b.z - nz);
		}

		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
		const mat = new THREE.MeshBasicMaterial({
			color: 0x00f0ff,
			transparent: true,
			opacity: 0.85,
			side: THREE.DoubleSide
		});
		this.pathRibbonMat = mat;
		const mesh = new THREE.Mesh(geo, mat);
		this.worldGroup.add(mesh);
		this.worldDisposables.push(geo, mat);
	}

	private createGroundSpurAndDate(
		spinePoint: THREE.Vector3,
		colPos: THREE.Vector3,
		side: number,
		dateLabel: string,
		accent: string
	) {
		const spurLen = Math.abs(colPos.x - spinePoint.x);
		const spurGeo = new THREE.PlaneGeometry(spurLen, 0.1);
		const spurMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(accent), transparent: true, opacity: 0.72 });
		const spur = new THREE.Mesh(spurGeo, spurMat);
		spur.rotation.x = -Math.PI / 2;
		spur.position.set((spinePoint.x + colPos.x) / 2, 0.014, colPos.z);
		this.worldGroup.add(spur);
		this.worldDisposables.push(spurGeo, spurMat);

		const canvas = document.createElement('canvas');
		canvas.width = 512;
		canvas.height = 128;
		const ctx = canvas.getContext('2d')!;
		ctx.fillStyle = 'rgba(0, 10, 18, 0.94)';
		ctx.fillRect(6, 10, 500, 108);
		ctx.strokeStyle = accent;
		ctx.lineWidth = 4;
		ctx.strokeRect(6, 10, 500, 108);

		ctx.fillStyle = accent;
		ctx.font = 'bold 38px ui-monospace, Menlo, monospace';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillText(dateLabel.toUpperCase(), 256, 64);

		const tex = new THREE.CanvasTexture(canvas);
		tex.generateMipmaps = false;
		tex.minFilter = THREE.LinearFilter;
		tex.colorSpace = THREE.SRGBColorSpace;

		const geo = new THREE.PlaneGeometry(3.2, 0.78);
		const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, polygonOffset: true, polygonOffsetFactor: -2 });
		const plaque = new THREE.Mesh(geo, mat);
		plaque.rotation.x = -Math.PI / 2;
		plaque.position.set(colPos.x - side * 2.25, 0.055, colPos.z + 2.25);
		this.worldGroup.add(plaque);
		this.worldDisposables.push(tex, geo, mat);
	}

	private colorForItem(item: CvItem): string {
		if (item.accentColor) return item.accentColor;
		if (item.type === 'project') return '#ff9e00';
		if (item.type === 'education') return '#b44cff';
		return '#00f0ff';
	}

	private makeObstacle(pos: THREE.Vector3): BoxObstacle {
		const half = PRISM_W / 2 + 0.35;
		return {
			minX: pos.x - half,
			maxX: pos.x + half,
			minZ: pos.z - half,
			maxZ: pos.z + half,
			topY: PRISM_H
		};
	}

	private clearCustomPortals() {
		if (this.portalInteractableMeshes.length > 0) {
			const toRemove = new Set(this.portalInteractableMeshes);
			this.interactableMeshes = this.interactableMeshes.filter((m) => !toRemove.has(m));
			this.portalInteractableMeshes = [];
		}
		if (this.customPortalsGroup) {
			this.worldGroup.remove(this.customPortalsGroup);
			this.customPortalsGroup = null;
		}
		for (const d of this.portalDisposables) d.dispose();
		this.portalDisposables = [];
	}

	refreshCustomPortals() {
		this.buildCustomPortals(this.storedLang);
	}

	private buildCustomPortals(lang: LangCode) {
		this.clearCustomPortals();
		const group = new THREE.Group();
		const slots = mapSlotStore.getSlots();
		const filledCount = slots.filter(Boolean).length;
		const peerWorldCount = buildPeerPortalSlots(appState.netPeers).filter(Boolean).length;

		const outerGeo = new THREE.BoxGeometry(0.36, 4.35, 0.36);
		const innerGeo = new THREE.BoxGeometry(0.18, 3.85, 0.22);
		const topGeo = new THREE.BoxGeometry(3.96, 0.32, 0.38);
		const baseGeo = new THREE.BoxGeometry(4.1, 0.14, 1.1);
		const portalGeo = new THREE.PlaneGeometry(3.2, 3.8);
		const signGeo = new THREE.PlaneGeometry(3.8, 1.08);
		this.portalDisposables.push(outerGeo, innerGeo, topGeo, baseGeo, portalGeo, signGeo);

		const accentHex = peerWorldCount > 0 ? 0x00ff9d : 0x00f0ff;
		const accentCss = peerWorldCount > 0 ? '#00ff9d' : '#00f0ff';

		const gate = new THREE.Group();
		gate.position.copy(this.centralPortalPos);
		gate.rotation.y = -0.42;

		const obsidianMat = new THREE.MeshStandardMaterial({
			color: 0x050b14,
			roughness: 0.32,
			metalness: 0.72
		});
		const neonMat = new THREE.MeshBasicMaterial({ color: accentHex });
		const portalMat = new THREE.MeshBasicMaterial({
			color: accentHex,
			transparent: true,
			opacity: 0.26,
			side: THREE.DoubleSide
		});

		const leftOuter = new THREE.Mesh(outerGeo, obsidianMat);
		leftOuter.position.set(-1.8, 2.18, 0);
		const rightOuter = new THREE.Mesh(outerGeo, obsidianMat);
		rightOuter.position.set(1.8, 2.18, 0);
		const leftInner = new THREE.Mesh(innerGeo, neonMat);
		leftInner.position.set(-1.58, 1.98, 0);
		const rightInner = new THREE.Mesh(innerGeo, neonMat);
		rightInner.position.set(1.58, 1.98, 0);
		const topBar = new THREE.Mesh(topGeo, neonMat);
		topBar.position.set(0, 4.35, 0);
		const basePlinth = new THREE.Mesh(baseGeo, obsidianMat);
		basePlinth.position.set(0, 0.07, 0);

		const portalPlane = new THREE.Mesh(portalGeo, portalMat);
		portalPlane.position.set(0, 1.95, 0);
		const gateTitle =
			lang === 'tr'
				? `PORTAL HUB 5+5 (${filledCount}/5 HARİTA · ${peerWorldCount}/5 CANLI P2P)`
				: `PORTAL HUB 5+5 (${filledCount}/5 MAPS · ${peerWorldCount}/5 LIVE P2P)`;
		portalPlane.userData = {
			itemId: '__portal_hub__',
			title: gateTitle,
			face: 'front',
			hasVideo: false
		};
		this.interactableMeshes.push(portalPlane);
		this.portalInteractableMeshes.push(portalPlane);

		const canvas = document.createElement('canvas');
		canvas.width = 512;
		canvas.height = 148;
		const c2d = canvas.getContext('2d')!;
		c2d.fillStyle = '#04121d';
		c2d.fillRect(4, 6, 504, 136);
		c2d.strokeStyle = accentCss;
		c2d.lineWidth = 5;
		c2d.strokeRect(4, 6, 504, 136);
		c2d.fillStyle = '#e8fcff';
		c2d.font = 'bold 30px ui-monospace, Menlo, monospace';
		c2d.textAlign = 'center';
		c2d.textBaseline = 'middle';
		c2d.fillText('PORTAL HUB // 5+5', 256, 50);
		c2d.fillStyle = accentCss;
		c2d.font = 'bold 22px ui-monospace, Menlo, monospace';
		const subLine = `${filledCount}/5 ${lang === 'tr' ? 'HARİTA' : 'MAPS'} · ${peerWorldCount}/5 ${lang === 'tr' ? 'CANLI P2P' : 'LIVE P2P'}`;
		c2d.fillText(subLine, 256, 102);

		const signTex = new THREE.CanvasTexture(canvas);
		signTex.generateMipmaps = false;
		signTex.minFilter = THREE.LinearFilter;
		signTex.colorSpace = THREE.SRGBColorSpace;
		const signMat = new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide });
		const signMesh = new THREE.Mesh(signGeo, signMat);
		signMesh.position.set(0, 5.15, 0);

		gate.add(leftOuter, rightOuter, leftInner, rightInner, topBar, basePlinth, portalPlane, signMesh);
		group.add(gate);
		this.portalDisposables.push(obsidianMat, neonMat, portalMat, signTex, signMat);

		// Separate Monumental Real-World Gate // OSM (Front-Left Plaza)
		const osmPeerCount = appState.netPeers.filter(
			(p) => p.scene === 'custom' && p.activeMapId?.startsWith('osm:')
		).length;
		const osmGate = new THREE.Group();
		osmGate.position.copy(this.osmGatePos);
		osmGate.rotation.y = 0.65;

		const osmPillarMat = new THREE.MeshBasicMaterial({ color: 0x00ff9d });
		const osmTrimMat = new THREE.MeshBasicMaterial({ color: 0xffe600 });
		const osmPortalMat = new THREE.MeshBasicMaterial({
			color: 0x00ff9d,
			transparent: true,
			opacity: 0.24,
			side: THREE.DoubleSide
		});
		const osmLO = new THREE.Mesh(outerGeo, obsidianMat);
		osmLO.position.set(-1.72, 2.18, 0);
		const osmRO = new THREE.Mesh(outerGeo, obsidianMat);
		osmRO.position.set(1.72, 2.18, 0);
		const osmLI = new THREE.Mesh(innerGeo, osmPillarMat);
		osmLI.position.set(-1.5, 1.98, 0);
		const osmRI = new THREE.Mesh(innerGeo, osmPillarMat);
		osmRI.position.set(1.5, 1.98, 0);
		const osmTop = new THREE.Mesh(topGeo, osmTrimMat);
		osmTop.position.set(0, 4.35, 0);
		const osmBase = new THREE.Mesh(baseGeo, obsidianMat);
		osmBase.position.set(0, 0.07, 0);

		const osmPlane = new THREE.Mesh(portalGeo, osmPortalMat);
		osmPlane.position.set(0, 1.95, 0);
		osmPlane.userData = {
			itemId: '__osm_gate__',
			title: lang === 'tr' ? 'GERÇEK DÜNYA KAPISI // OSM 3B' : 'REAL-WORLD GATE // OSM 3D',
			face: 'front',
			hasVideo: false
		};
		this.interactableMeshes.push(osmPlane);
		this.portalInteractableMeshes.push(osmPlane);

		const osmCanvas = document.createElement('canvas');
		osmCanvas.width = 512;
		osmCanvas.height = 148;
		const oc = osmCanvas.getContext('2d')!;
		oc.fillStyle = '#031712';
		oc.fillRect(4, 6, 504, 136);
		oc.strokeStyle = '#ffe600';
		oc.lineWidth = 5;
		oc.strokeRect(4, 6, 504, 136);
		oc.fillStyle = '#b5ffe1';
		oc.font = 'bold 29px ui-monospace, Menlo, monospace';
		oc.textAlign = 'center';
		oc.textBaseline = 'middle';
		oc.fillText('REAL-WORLD GATE // OSM', 256, 50);
		oc.fillStyle = '#ffe600';
		oc.font = 'bold 21px ui-monospace, Menlo, monospace';
		const osmSub =
			osmPeerCount > 0
				? `${lang === 'tr' ? 'CANLI HARİTA' : 'LIVE MAP'} · ${osmPeerCount} P2P`
				: lang === 'tr'
					? 'CANLI HARİTA & 3B YÜKSELTİ'
					: 'LIVE MAP & 3D ELEVATION';
		oc.fillText(osmSub, 256, 102);

		const osmSignTex = new THREE.CanvasTexture(osmCanvas);
		osmSignTex.generateMipmaps = false;
		osmSignTex.minFilter = THREE.LinearFilter;
		osmSignTex.colorSpace = THREE.SRGBColorSpace;
		const osmSignMat = new THREE.MeshBasicMaterial({ map: osmSignTex, side: THREE.DoubleSide });
		const osmSignMesh = new THREE.Mesh(signGeo, osmSignMat);
		osmSignMesh.position.set(0, 5.15, 0);

		osmGate.add(osmLO, osmRO, osmLI, osmRI, osmTop, osmBase, osmPlane, osmSignMesh);
		group.add(osmGate);
		this.portalDisposables.push(osmPillarMat, osmTrimMat, osmPortalMat, osmSignTex, osmSignMat);

		this.customPortalsGroup = group;
		this.worldGroup.add(group);
	}

	private clearWorld() {
		this.clearCustomPortals();
		this.pathRibbonMat = null;
		for (const col of this.columns) {
			this.releaseColumnTextures(col);
		}
		this.columns = [];
		this.interactableMeshes = [];
		while (this.worldGroup.children.length > 0) {
			this.worldGroup.remove(this.worldGroup.children[0]);
		}
		for (const d of this.worldDisposables) d.dispose();
		this.worldDisposables = [];
	}

	private releaseColumnTextures(col: ColumnNode) {
		if (!col.textureSet) return;
		for (const mesh of col.faceMeshes) {
			const mat = mesh.material;
			mesh.material = this.placeholderFaceMat;
			if (mat !== this.placeholderFaceMat && mat instanceof THREE.Material) {
				mat.dispose();
			}
		}
		col.textureSet.dispose();
		col.textureSet = null;
	}

	private ensureColumnTextures(col: ColumnNode) {
		if (col.textureSet || !this.storedProfile) return;
		const [w, h] = this.faceTexResolution();
		const texSet =
			col.id === '__about__'
				? createAboutFaceTextures(this.storedProfile, this.storedPdfs, this.storedLang, w, h)
				: col.item
					? createItemFaceTextures(col.item, col.accent, this.storedLang, w, h)
					: null;
		if (!texSet) return;

		col.textureSet = texSet;
		col.faceMeshes.forEach((mesh, idx) => {
			mesh.material = new THREE.MeshBasicMaterial({ map: texSet.textures[idx] });
		});
	}

	pickAtClientPoint(clientX: number, clientY: number) {
		const rect = this.renderer.domElement.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return;
		this.ndcVec.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
		this.raycaster.setFromCamera(this.ndcVec, this.camera);
		const hits = this.raycaster.intersectObjects(this.interactableMeshes, false);
		if (hits.length === 0) return;

		const hit = hits[0];
		if (hit.distance > 28) return;
		const { itemId, face, hasVideo } = hit.object.userData as {
			itemId: string;
			face: string;
			hasVideo: boolean;
		};
		const uvY = hit.uv ? hit.uv.y : 0.5;
		if (itemId === '__arcade__') {
			this.callbacks.onEnterArcade?.();
			return;
		}
		if (itemId === '__osm_gate__') {
			this.callbacks.onOpenOsmPortal?.();
			return;
		}
		if (itemId === '__portal_hub__' || itemId.startsWith('__portal_slot_')) {
			this.callbacks.onOpenPortalSlot?.(0);
			return;
		}
		const isVideoHotspot = face === 'left' && hasVideo && uvY > 0.3 && uvY < 0.85;
		this.callbacks.onOpenFullscreen(itemId, { autoVideo: isVideoHotspot, fromFps: false });
	}

	private raycastCenter(): AimTarget | null {
		this.raycaster.setFromCamera(this.centerNdc, this.camera);
		const hits = this.raycaster.intersectObjects(this.interactableMeshes, false);
		if (hits.length === 0 || hits[0].distance > 14) return null;
		const hit = hits[0];
		const { itemId, title, face, hasVideo } = hit.object.userData as {
			itemId: string;
			title: string;
			face: string;
			hasVideo: boolean;
		};
		const uvY = hit.uv ? hit.uv.y : 0.5;
		const isVideo = face === 'left' && hasVideo && uvY > 0.3 && uvY < 0.85;
		return { itemId, title, isVideo, face };
	}

	triggerCrosshairClick() {
		const target = this.raycastCenter();
		if (!target) return;
		this.controls.exitPointerLock();
		if (target.itemId === '__arcade__') {
			this.callbacks.onEnterArcade?.();
			return;
		}
		if (target.itemId === '__osm_gate__') {
			this.callbacks.onOpenOsmPortal?.();
			return;
		}
		if (target.itemId === '__portal_hub__' || target.itemId.startsWith('__portal_slot_')) {
			this.callbacks.onOpenPortalSlot?.(0);
			return;
		}
		this.callbacks.onOpenFullscreen(target.itemId, { autoVideo: target.isVideo, fromFps: true });
	}

	jumpToItem(itemId: string) {
		const target = this.columns.find((c) => c.id === itemId);
		if (!target) return;
		const sideSign = target.position.x >= 0 ? 1 : -1;
		const destX = target.id === '__about__' ? 0 : target.position.x - sideSign * 2.1;
		const destZ = target.position.z + 5.6;
		const destYaw = target.id === '__about__' ? 0 : Math.atan2(destX - target.position.x, destZ - target.position.z);

		this.cameraAnim = {
			startTime: performance.now(),
			duration: 500,
			fromPos: this.camera.position.clone(),
			toPos: new THREE.Vector3(destX, 1.75, destZ),
			fromYaw: this.controls.getYaw(),
			toYaw: destYaw,
			fromPitch: this.controls.getPitch(),
			toPitch: -0.02
		};
	}

	animateToTopDown(durationMs = 500): Promise<void> {
		return new Promise((resolve) => {
			this.cameraAnim = {
				startTime: performance.now(),
				duration: durationMs,
				fromPos: this.camera.position.clone(),
				toPos: new THREE.Vector3(0, 26, this.camera.position.z - 8),
				fromYaw: this.controls.getYaw(),
				toYaw: 0,
				fromPitch: this.controls.getPitch(),
				toPitch: -1.18,
				onDone: resolve
			};
		});
	}

	animateFromTopDown(durationMs = 560): Promise<void> {
		this.controls.setPose(0, 26, -12, 0, -1.18);
		return new Promise((resolve) => {
			this.cameraAnim = {
				startTime: performance.now(),
				duration: durationMs,
				fromPos: this.camera.position.clone(),
				toPos: new THREE.Vector3(0, 1.75, 7.6),
				fromYaw: 0,
				toYaw: 0,
				fromPitch: -1.18,
				toPitch: -0.03,
				onDone: resolve
			};
		});
	}

	getControls(): ControlsManager {
		return this.controls;
	}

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
			const dt = this.clock.getDelta();
			this.frameCounter++;

			const simPaused = appState.shouldPauseSimulation();
			const inputBlocked = appState.isInputBlocked();

			if (!simPaused) {
				if (this.lobbyParryTimer > 0) this.lobbyParryTimer = Math.max(0, this.lobbyParryTimer - dt);
				if (this.lobbyParryCooldown > 0) this.lobbyParryCooldown = Math.max(0, this.lobbyParryCooldown - dt);
				if (this.lobbyHurtCooldown > 0) this.lobbyHurtCooldown = Math.max(0, this.lobbyHurtCooldown - dt);
				if (this.lobbyDesyncTimer > 0) {
					this.lobbyDesyncTimer = Math.max(0, this.lobbyDesyncTimer - dt);
					if (this.lobbyDesyncTimer <= 0) {
						this.controls.setPose(0, 1.75, 6, 0, -0.02);
						soundEngine.playRespawn();
						this.emitGlobalCombatHud(true);
					}
				}
			}

			// Zero-G world float effect
			if (this.gravityMode === 'zero') {
				this.elapsedZeroG += dt;
				this.worldGroup.position.y = Math.sin(this.elapsedZeroG * 1.4) * 0.45 + 0.55;
			} else if (this.worldGroup.position.y > 0.005) {
				this.worldGroup.position.y *= Math.max(0, 1 - dt * 8);
			} else {
				this.worldGroup.position.y = 0;
			}

			let ridingBoosting = false;
			let ridingSpeedKmh = 0;
			if (simPaused || this.lobbyDesyncTimer > 0) {
				// Frozen during solo pause or DE-SYNCED respawn countdown
			} else if (this.cameraAnim) {
				const elapsed = performance.now() - this.cameraAnim.startTime;
				const rawT = Math.min(1, elapsed / this.cameraAnim.duration);
				const ease = 1 - Math.pow(1 - rawT, 3);
				this.camera.position.lerpVectors(this.cameraAnim.fromPos, this.cameraAnim.toPos, ease);
				const yaw = THREE.MathUtils.lerp(this.cameraAnim.fromYaw, this.cameraAnim.toYaw, ease);
				const pitch = THREE.MathUtils.lerp(this.cameraAnim.fromPitch, this.cameraAnim.toPitch, ease);
				this.controls.setPose(this.camera.position.x, this.camera.position.y, this.camera.position.z, yaw, pitch);
				if (rawT >= 1) {
					const done = this.cameraAnim.onDone;
					this.cameraAnim = null;
					done?.();
				}
			} else if (this.vehicles.isMounted() && !inputBlocked && !this.callbacks.isModalOpen()) {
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
					this.lobbyObstacles,
					{
						minX: this.lobbyBounds.minX,
						maxX: this.lobbyBounds.maxX,
						minZ: this.lobbyBounds.minZ,
						maxZ: this.lobbyBounds.maxZ
					},
					this.gravityMode,
					{
						hasInfiniteEnergy: appState.hasInfiniteEnergy(),
						consumeEnergy: (amt) => appState.consumeEnergy(amt),
						speedMul: this.lobbySpeedMul,
						jumpMul: this.lobbyJumpMul
					}
				);
				ridingBoosting = stepRes.boosting;
				ridingSpeedKmh = stepRes.speedKmh;

				if (preInter.kind === 'crash' && this.rules.combat && this.lobbyHurtCooldown <= 0) {
					if (preInter.killerId && preInter.killerId !== localId) {
						networkManager.broadcastHit(preInter.killerId, preInter.killerName);
					}
					this.vehicles.dismount();
					this.controls.setExternalDrive(false);
					this.trailSystem.resetRiderAnchor(localId);
					this.lobbyDeaths += 1;
					this.lobbyCombo = 0;
					this.lobbyLastKiller = preInter.killerName;
					this.lobbyDesyncTimer = this.rules.desyncRespawnSec;
					this.lobbyHurtCooldown = this.rules.desyncRespawnSec + 0.4;
					appState.recordDesync();
					soundEngine.playDesyncShatter();
					this.emitGlobalCombatHud(true);
				} else if (
					mountedEntity &&
					mountedEntity.kind === 'cycle' &&
					this.rules.trails &&
					this.lobbyDesyncTimer <= 0 &&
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
							networkManager.broadcastTrailSegment({ ...seg, scene: '3d' });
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
			}
			this.gliderRig.update(dt, this.controls.isGliding(), 0);
			if (!simPaused) {
				this.trailSystem.update(dt);
			}

			if (!simPaused && !ridingBoosting) {
				const regenMul = SKILL_KITS[appState.playerKit].energyRegenMul;
				appState.addEnergy(dt * 7 * regenMul);
			}

			if (!simPaused) {
				this.updateEnergyNodes(dt);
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
						soundEngine.playEnergyPickup();
						this._sparkVec.set(x, y, z);
						this.emitLobbySparks(this._sparkVec, '#00ff9d', 10);
					}
				});
			}
			this.updateProximityPoolAndLights();

			// Sync Safe-Lobby Neon Cyber Avatars, Vehicles, AI/Companion Bots & Practice/Combat Discs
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
			const humanPeers = networkManager.getPeersForScene('3d');
			if (!simPaused) {
				const userSpd = Math.hypot(pose.x - this.lastLobbyPos.x, pose.z - this.lastLobbyPos.z) / Math.max(0.008, dt);
				this.lastLobbyPos.set(pose.x, pose.y, pose.z);
				const eco = this.lobbyEcosystem.update(dt, pose);
				if (eco.nearGcTree || eco.onCacheBench) {
					appState.addEnergy(dt * 8);
				}
				const dRes = this.daemonSystem.update(dt, this.camera, {
					x: pose.x,
					y: this.camera.position.y,
					z: pose.z,
					yaw: pose.yaw,
					speed: userSpd,
					ddosActive: false,
					bounds: {
						minX: this.lobbyBounds.minX + 1,
						maxX: this.lobbyBounds.maxX - 1,
						minZ: this.lobbyBounds.minZ + 1,
						maxZ: this.lobbyBounds.maxZ - 1
					}
				});
				this.hoveredDaemonLabel = dRes.hoveredLabel;
				this.syncLobbyBotInteractables();
				this.botManager.update(dt, {
					scene: '3d',
					rules: this.rules,
					bounds: {
						minX: this.lobbyBounds.minX + 1,
						maxX: this.lobbyBounds.maxX - 1,
						minZ: this.lobbyBounds.minZ + 1,
						maxZ: this.lobbyBounds.maxZ - 1
					},
					localPlayer: {
						id: networkManager.getLocalId(),
						name: networkManager.getNickname(),
						x: pose.x,
						y: this.camera.position.y,
						z: pose.z,
						desynced: this.lobbyDesyncTimer > 0
					},
					humanPeers: humanPeers.map((p) => ({
						id: p.id,
						name: p.name,
						x: p.x,
						y: p.y + 1.35,
						z: p.z,
						desynced: p.desynced
					})),
					obstacles: this.lobbyObstacles,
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
							networkManager.broadcastTrailSegment({ ...added, scene: '3d' });
						}
					},
					onThrowDisc: (bot, tx, ty, tz, style, speedMul) => this.throwLobbyBotDisc(bot, tx, ty, tz, style, speedMul),
					onCompanionInteract: (bot, interactableId) => this.handleCompanionInteract(bot, interactableId)
				});
			}

			networkManager.publishPose('3d', {
				...pose,
				vehicle: activeCycle ? activeCycle.kind : 'none',
				gliding: this.controls.isGliding(),
				hasDisc: !this.hasActiveLobbyDisc(networkManager.getLocalId()),
				parryActive: this.lobbyParryTimer > 0,
				desynced: this.lobbyDesyncTimer > 0
			});
			this.emitVehicleHud(ridingSpeedKmh, ridingBoosting);
			const botPeers = this.botManager.getRemotePeerStates('3d');
			this.remoteAvatars.update(dt, botPeers.length > 0 ? [...humanPeers, ...botPeers] : humanPeers);
			this.emitGlobalCombatHud();
			if (!simPaused && !this.callbacks.isModalOpen()) {
				if (this.lobbyCharging && !inputBlocked) this.lobbyChargeTime += dt;
				this.updateLobbyDiscs(dt);
				this.updateLobbyPreviewAndSparks(dt);
			}

			if (this.controls.isPointerLocked() && this.frameCounter % 4 === 0 && !this.callbacks.isModalOpen()) {
				const aim = this.raycastCenter();
				const aimKey = aim ? `${aim.itemId}:${aim.isVideo ? 'v' : 'r'}` : '';
				if (aimKey !== this.currentAimKey) {
					this.currentAimKey = aimKey;
					this.callbacks.onAimChange(aim);
				}
			}

			this.renderer.render(this.scene, this.camera);
			this.updateTelemetryAndDrs(dt);
		};
		tick();
	}

	private updateProximityPoolAndLights() {
		if (this.columns.length === 0) return;
		const px = this.camera.position.x;
		const pz = this.camera.position.z;

		for (let i = 0; i < this.columns.length; i++) {
			const c = this.columns[i];
			c.dist = Math.hypot(c.position.x - px, c.position.z - pz);
		}
		this.columns.sort((a, b) => a.dist - b.dist);

		const maxLights = this.qualityMode === 'low' ? 2 : this.qualityMode === 'medium' ? 3 : 4;
		for (let i = 0; i < this.pointLights.length; i++) {
			const c = this.columns[i];
			if (c && i < maxLights) {
				this.pointLights[i].position.set(c.position.x, 3.3, c.position.z);
				this.pointLights[i].color.set(c.accent);
				this.pointLights[i].intensity = 20;
			} else {
				this.pointLights[i].intensity = 0;
			}
		}

		let builtThisFrame = false;
		for (let i = 0; i < this.columns.length; i++) {
			const col = this.columns[i];
			const inFogRange = col.dist <= 95;
			for (let m = 0; m < col.faceMeshes.length; m++) {
				col.faceMeshes[m].visible = inFogRange;
			}
			if (i < MAX_ACTIVE_TEX_COLS) {
				if (!col.textureSet && !builtThisFrame) {
					this.ensureColumnTextures(col);
					builtThisFrame = true;
				}
			} else if (col.dist > 46 && col.textureSet) {
				this.releaseColumnTextures(col);
			}
		}

		const nearest = this.columns[0];
		const nextNearest = nearest && nearest.dist < 7.2 ? nearest.id : null;
		if (nextNearest !== this.currentNearest) {
			this.currentNearest = nextNearest;
			this.callbacks.onNearestChange(nextNearest);
		}

		// Walk-through ARCADE GATE trigger
		if (!this.arcadeGateTriggered && !appState.isInputBlocked() && !this.callbacks.isModalOpen()) {
			const gateDist = Math.hypot(px - this.arcadeGatePos.x, pz - this.arcadeGatePos.z);
			if (gateDist < 1.8 && this.camera.position.y < 4.5) {
				this.arcadeGateTriggered = true;
				this.controls.exitPointerLock();
				this.callbacks.onEnterArcade?.();
			}
		}

		// Walk-through Central 5+5 Portal Hub Gate & Separate Real-World OSM Gate
		if (!appState.isInputBlocked() && !this.callbacks.isModalOpen() && this.camera.position.y < 4.5) {
			const hubDist = Math.hypot(px - this.centralPortalPos.x, pz - this.centralPortalPos.z);
			if (hubDist < 2.05 && !this.centralPortalTriggered) {
				this.centralPortalTriggered = true;
				this.controls.exitPointerLock();
				this.callbacks.onOpenPortalSlot?.(0);
			} else if (hubDist > 3.2 && this.centralPortalTriggered) {
				this.centralPortalTriggered = false;
			}

			const osmDist = Math.hypot(px - this.osmGatePos.x, pz - this.osmGatePos.z);
			if (osmDist < 2.05 && !this.osmGateTriggered) {
				this.osmGateTriggered = true;
				this.controls.exitPointerLock();
				this.callbacks.onOpenOsmPortal?.();
			} else if (osmDist > 3.2 && this.osmGateTriggered) {
				this.osmGateTriggered = false;
			}
		}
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

				const maxDpr = this.targetDprForQuality('auto');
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

	startPracticeCharge() {
		if (!this.rules.discs || this.callbacks.isModalOpen() || this.hasActiveLobbyDisc(networkManager.getLocalId())) return;
		soundEngine.unlock();
		this.lobbyCharging = true;
		this.lobbyChargeTime = 0;
		this.lobbyChargeStyle = 'straight';
		this.lobbySwipeX = 0;
		this.lobbySwipeY = 0;
		soundEngine.playDiscCharge();
		this.emitLobbyHud();
	}

	updatePracticeSwipe(dx: number, dy: number) {
		if (this.lobbyCharging) {
			this.accumulateLobbySwipe(dx, dy);
		}
	}

	releasePracticeCharge() {
		if (!this.lobbyCharging) return;
		this.lobbyCharging = false;
		this.lobbyPreviewLine.visible = false;
		if (this.hasActiveLobbyDisc(networkManager.getLocalId())) {
			this.emitLobbyHud();
			return;
		}

		const kit = SKILL_KITS[appState.playerKit];
		const chargePct = Math.min(1, (this.lobbyChargeTime / 0.55) / kit.throwCooldownMul);
		this.camera.updateMatrixWorld();
		this.camera.getWorldDirection(this._fwd);
		this._right.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
		this._up.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();

		const { vel, spin } = computeLaunchVectors(this._fwd, this._right, this._up, this.lobbyChargeStyle, chargePct);
		vel.multiplyScalar(kit.launchSpeedMul);
		const spawnPos = this.camera.position.clone().addScaledVector(this._fwd, 0.95).addScaledVector(this._right, 0.18);

		this.lobbyDiscCounter += 1;
		const localId = networkManager.getLocalId();
		const color = networkManager.getColor() || '#00f0ff';
		const ev: DiscThrowEvent = {
			discId: `lobby-${localId}-${this.lobbyDiscCounter}`,
			ownerId: localId,
			ownerColor: color,
			scene: '3d',
			px: spawnPos.x,
			py: spawnPos.y,
			pz: spawnPos.z,
			vx: vel.x,
			vy: vel.y,
			vz: vel.z,
			sx: spin.x,
			sy: spin.y,
			sz: spin.z,
			style: this.lobbyChargeStyle
		};

		this.spawnLobbyDisc(ev);
		networkManager.broadcastThrow(ev);
		soundEngine.playDiscThrow(this.lobbyChargeStyle !== 'straight');
		this.emitLobbyHud();
	}

	private accumulateLobbySwipe(dx: number, dy: number) {
		this.lobbySwipeX = this.lobbySwipeX * 0.72 + dx;
		this.lobbySwipeY = this.lobbySwipeY * 0.72 + dy;
		const mag = Math.hypot(this.lobbySwipeX, this.lobbySwipeY);
		if (mag < 11) return;
		if (Math.abs(this.lobbySwipeX) >= Math.abs(this.lobbySwipeY)) {
			this.lobbyChargeStyle = this.lobbySwipeX > 0 ? 'forehand' : 'backhand';
		} else {
			this.lobbyChargeStyle = 'vertical';
		}
		this.emitLobbyHud();
	}

	private emitLobbyHud() {
		this.callbacks.onLobbyDiscHud?.({
			charging: this.lobbyCharging,
			chargeStyle: this.lobbyChargeStyle,
			chargePct: Math.min(1, this.lobbyChargeTime / 0.55),
			discReady: !this.hasActiveLobbyDisc(networkManager.getLocalId())
		});
	}

	private hasActiveLobbyDisc(ownerId: string): boolean {
		for (const d of this.lobbyDiscs.values()) {
			if (d.state.ownerId === ownerId && d.state.active) return true;
		}
		return false;
	}

	private onLobbyContextMenu = (e: MouseEvent) => {
		e.preventDefault();
	};

	private onLobbyMouseDown = (e: MouseEvent) => {
		if (this.isTouch || this.callbacks.isModalOpen()) return;
		if (this.controls.isPointerLocked() && e.button === 0) {
			if (this.fpsHoldTimer) clearTimeout(this.fpsHoldTimer);
			this.fpsHoldTimer = setTimeout(() => {
				this.fpsHoldTimer = null;
				this.startPracticeCharge();
			}, 180);
		} else if (!this.controls.isPointerLocked() && e.button === 2) {
			const el = e.target as HTMLElement | null;
			if (el?.closest('button, a, input, nav, aside, .modal-backdrop')) return;
			e.preventDefault();
			this.rmbCharging = true;
			this.lastRmbX = e.clientX;
			this.lastRmbY = e.clientY;
			this.startPracticeCharge();
		}
	};

	private onLobbyMouseMove = (e: MouseEvent) => {
		if (!this.rmbCharging || !this.lobbyCharging) return;
		const dx = e.clientX - this.lastRmbX;
		const dy = e.clientY - this.lastRmbY;
		this.lastRmbX = e.clientX;
		this.lastRmbY = e.clientY;
		this.accumulateLobbySwipe(dx, dy);
	};

	private onLobbyMouseUp = (e: MouseEvent) => {
		if (e.button === 0 && this.controls.isPointerLocked()) {
			if (this.fpsHoldTimer) {
				clearTimeout(this.fpsHoldTimer);
				this.fpsHoldTimer = null;
				if (!this.lobbyCharging) {
					this.triggerCrosshairClick();
					return;
				}
			}
			if (this.lobbyCharging) {
				this.releasePracticeCharge();
			}
		} else if (e.button === 2 && this.rmbCharging) {
			this.rmbCharging = false;
			if (this.lobbyCharging) {
				this.releasePracticeCharge();
			}
		}
	};

	private spawnLobbyDisc(ev: DiscThrowEvent) {
		if (this.lobbyDiscs.has(ev.discId)) return;
		const group = new THREE.Group();
		group.position.set(ev.px, ev.py, ev.pz);

		const ringMat = new THREE.MeshBasicMaterial({ color: ev.ownerColor, wireframe: true });
		const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
		const ring = new THREE.Mesh(this.lobbyDiscGeo, ringMat);
		const core = new THREE.Mesh(this.lobbyCoreGeo, coreMat);
		const b1 = new THREE.Mesh(this.lobbyBladeGeo, coreMat);
		const b2 = new THREE.Mesh(this.lobbyBladeGeo, coreMat);
		b2.rotation.y = Math.PI / 2;
		group.add(ring, core, b1, b2);

		if (ev.style === 'vertical') group.rotation.z = Math.PI / 2;
		else if (ev.style === 'forehand') group.rotation.z = -0.34;
		else if (ev.style === 'backhand') group.rotation.z = 0.34;
		this.scene.add(group);

		const trailPositions = new Float32Array(LOBBY_TRAIL_POINTS * 3);
		for (let i = 0; i < LOBBY_TRAIL_POINTS; i++) {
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

		this.lobbyDiscs.set(ev.discId, {
			state: {
				id: ev.discId,
				ownerId: ev.ownerId,
				ownerName: this.resolveLobbyOwnerName(ev.ownerId),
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

	private removeLobbyDisc(d: LobbyDiscVisual) {
		this.scene.remove(d.group);
		this.scene.remove(d.trailLine);
		d.ringMat.dispose();
		d.coreMat.dispose();
		d.trailGeo.dispose();
		d.trailMat.dispose();
	}

	private resolveLobbyOwnerName(ownerId: string): string {
		if (ownerId === networkManager.getLocalId()) return networkManager.getNickname();
		const bot = this.botManager.findBot(ownerId);
		if (bot) return bot.name;
		const p = networkManager.getPeersForScene('3d').find((x) => x.id === ownerId);
		return p?.name || 'Practice';
	}

	private findLobbyOwnerPos(ownerId: string): THREE.Vector3 {
		if (ownerId === networkManager.getLocalId()) return this.camera.position;
		const bot = this.botManager.findBot(ownerId);
		if (bot) return new THREE.Vector3(bot.x, bot.y + 1.35, bot.z);
		const p = networkManager.getPeersForScene('3d').find((x) => x.id === ownerId);
		if (p) return new THREE.Vector3(p.x, p.y + 1.35, p.z);
		return new THREE.Vector3(0, 1.5, 6);
	}

	private emitLobbySparks(pt: THREE.Vector3, colorHex: string, count = 6) {
		for (let i = 0; i < count; i++) {
			const sp = this.lobbySparks[this.nextLobbySpark];
			this.nextLobbySpark = (this.nextLobbySpark + 1) % this.lobbySparks.length;
			sp.mesh.position.copy(pt);
			sp.mat.color.set(colorHex);
			sp.vel.set((Math.random() - 0.5) * 12, (Math.random() - 0.2) * 10, (Math.random() - 0.5) * 12);
			sp.life = 0.28 + Math.random() * 0.12;
			sp.maxLife = sp.life;
			sp.mesh.visible = true;
		}
	}

	private updateLobbyDiscs(dt: number) {
		const localId = networkManager.getLocalId();
		const capsules = this.remoteAvatars.getAvatarHitCapsules();
		const pose = this.controls.getPoseSnapshot();

		for (const [id, vis] of this.lobbyDiscs.entries()) {
			const ownerPos = this.findLobbyOwnerPos(vis.state.ownerId);
			const res = stepDiscPhysics(vis.state, dt, this.lobbyPhysicsBoxes, this.lobbyBounds, ownerPos);

			for (const b of res.bounces) {
				this.emitLobbySparks(b.point, vis.state.color, 5);
				soundEngine.playRicochet(1.0);
			}

			// Bot & Peer hit resolution governed dynamically by WorldRuleConfig (combat / pvp)
			if (!vis.state.returning && vis.state.active) {
				const bots = this.botManager.listBots();
				for (let bIdx = 0; bIdx < bots.length; bIdx++) {
					const bot = bots[bIdx];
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
							vis.state.color = bot.color;
							vis.ringMat.color.set(bot.color);
							soundEngine.playParryDeflect();
							this.emitLobbySparks(vis.state.pos, bot.color, 10);
						} else if (hitRes === 'immortal') {
							vis.state.returning = true;
							soundEngine.playParryDeflect();
							this.emitLobbySparks(vis.state.pos, '#00f0ff', 12);
							appState.showToast(`[IMMORTAL] ${bot.name} blocked hit!`, 1600);
						} else if (hitRes === 'desynced') {
							if (vis.state.ownerId === localId) {
								this.lobbyScore += 1;
								this.lobbyCombo += 1;
								appState.recordElimination();
							}
							vis.state.returning = true;
							soundEngine.playGoal(true);
							this.emitLobbySparks(vis.state.pos, bot.color, 16);
							appState.showToast(`${bot.name} [${bot.faction.toUpperCase()}] DE-SYNCED — ${vis.state.ownerName}`, 2400);
							this.emitGlobalCombatHud(true);
						} else {
							vis.state.returning = true;
							soundEngine.playParryDeflect();
							this.emitLobbySparks(vis.state.pos, vis.state.color, 10);
						}
						break;
					}
				}

				if (!vis.state.returning && !vis.state.returning) {
					for (const cap of capsules) {
						if (cap.id === vis.state.ownerId || this.botManager.findBot(cap.id)) continue;
						const horiz = Math.hypot(vis.state.pos.x - cap.centerX, vis.state.pos.z - cap.centerZ);
						if (horiz < 0.78 && Math.abs(vis.state.pos.y - cap.centerY) < cap.halfHeight + 0.25) {
							vis.state.returning = true;
							this.emitLobbySparks(vis.state.pos, vis.state.color, 10);
							soundEngine.playParryDeflect();
							break;
						}
					}
				}

				if (!vis.state.returning && vis.state.ownerId !== localId) {
					const horiz = Math.hypot(vis.state.pos.x - this.camera.position.x, vis.state.pos.z - this.camera.position.z);
					if (horiz < 0.75 && vis.state.pos.y >= pose.feetY && vis.state.pos.y <= this.camera.position.y + 0.2) {
						const botOwner = this.botManager.findBot(vis.state.ownerId);
						const isFriendlyBot = botOwner && (botOwner.faction === 'friendly' || botOwner.faction === 'companion');
						const isHostile =
							this.rules.combat &&
							!appState.godMode &&
							!isFriendlyBot &&
							(Boolean(botOwner) || this.rules.pvp);

						if (!isHostile) {
							vis.state.returning = true;
							this.emitLobbySparks(vis.state.pos, vis.state.color, 10);
							soundEngine.playParryDeflect();
						} else if (this.lobbyParryTimer > 0) {
							const back = ownerPos.clone().sub(vis.state.pos).normalize();
							vis.state.vel.copy(back).multiplyScalar(33);
							vis.state.spin.set(0, 0, 0);
							vis.state.ownerId = localId;
							vis.state.ownerName = networkManager.getNickname();
							vis.state.color = networkManager.getColor() || '#00f0ff';
							vis.ringMat.color.set(vis.state.color);
							soundEngine.playParryDeflect();
							this.emitLobbySparks(vis.state.pos, vis.state.color, 12);
						} else if (this.lobbyDesyncTimer <= 0 && this.lobbyHurtCooldown <= 0) {
							this.lobbyDeaths += 1;
							this.lobbyCombo = 0;
							this.lobbyLastKiller = vis.state.ownerName;
							this.lobbyDesyncTimer = this.rules.desyncRespawnSec;
							this.lobbyHurtCooldown = this.rules.desyncRespawnSec + 0.4;
							appState.recordDesync();
							vis.state.returning = true;
							soundEngine.playDesyncShatter();
							this.emitLobbySparks(this.camera.position, '#ff3366', 16);
							this.emitGlobalCombatHud(true);
						}
					}
				}
			}

			if (!vis.state.active) {
				this.removeLobbyDisc(vis);
				this.lobbyDiscs.delete(id);
				this.emitLobbyHud();
				continue;
			}

			vis.group.position.copy(vis.state.pos);
			const spinSign = vis.state.style === 'backhand' ? -1 : 1;
			vis.group.rotation.y += dt * 24 * spinSign;

			for (let k = LOBBY_TRAIL_POINTS - 1; k > 0; k--) {
				vis.trailPositions[k * 3] = vis.trailPositions[(k - 1) * 3];
				vis.trailPositions[k * 3 + 1] = vis.trailPositions[(k - 1) * 3 + 1];
				vis.trailPositions[k * 3 + 2] = vis.trailPositions[(k - 1) * 3 + 2];
			}
			vis.trailPositions[0] = vis.state.pos.x;
			vis.trailPositions[1] = vis.state.pos.y;
			vis.trailPositions[2] = vis.state.pos.z;
			(vis.trailGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
		}
	}

	private updateLobbyPreviewAndSparks(dt: number) {
		this.lobbyHandDisc.visible = this.lobbyCharging;
		if (this.lobbyCharging) {
			this.lobbyHandDisc.children[0].rotation.y += dt * 14;
			this.camera.updateMatrixWorld();
			this.camera.getWorldDirection(this._fwd);
			this._right.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
			this._up.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();
			const startPos = this.camera.position.clone().addScaledVector(this._fwd, 0.95).addScaledVector(this._right, 0.18);
			const pts = predictDiscPath(
				startPos,
				this._fwd,
				this._right,
				this._up,
				this.lobbyChargeStyle,
				Math.min(1, this.lobbyChargeTime / 0.55),
				this.lobbyPhysicsBoxes,
				this.lobbyBounds
			);
			const count = Math.min(26, pts.length);
			for (let i = 0; i < count; i++) {
				this.lobbyPreviewPositions[i * 3] = pts[i].x;
				this.lobbyPreviewPositions[i * 3 + 1] = pts[i].y;
				this.lobbyPreviewPositions[i * 3 + 2] = pts[i].z;
			}
			this.lobbyPreviewGeo.setDrawRange(0, count);
			(this.lobbyPreviewGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
			this.lobbyPreviewLine.visible = true;
		} else {
			this.lobbyPreviewLine.visible = false;
		}

		for (let i = 0; i < this.lobbySparks.length; i++) {
			const sp = this.lobbySparks[i];
			if (sp.life <= 0) continue;
			sp.life -= dt;
			if (sp.life <= 0) {
				sp.mesh.visible = false;
				continue;
			}
			sp.vel.y -= 12 * dt;
			sp.mesh.position.addScaledVector(sp.vel, dt);
			sp.mesh.scale.setScalar(Math.max(0.15, sp.life / sp.maxLife));
		}
	}

	spawnCycleNearPlayer(): boolean {
		return this.spawnEntity('cycle').ok;
	}

	spawnEntity(kind: SpawnableEntityKind, opts?: SpawnEntityOptions): SpawnEntityResult {
		const pos = this.getPlayerPosition();
		const yaw = opts?.yaw ?? pos.yaw;
		const sx = opts?.x ?? pos.x - Math.sin(yaw) * 3.6;
		const sy = opts?.y ?? 0;
		const sz = opts?.z ?? pos.z - Math.cos(yaw) * 3.6;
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

	dismountVehicle(): boolean {
		if (!this.vehicles.isMounted()) return false;
		this.toggleMountCycle();
		return true;
	}

	getSceneCommands(): CommandDefinition[] {
		return [
			{
				name: 'monoliths',
				usage: 'monoliths',
				description: 'List CV monolith keywords for tp <keyword>',
				minRole: 'user',
				remoteAllowed: false,
				handler: () => {
					const lines = this.columns.slice(0, 20).map((c) => `• ${c.id}: ${c.title} (${c.dateLabel})`);
					return { ok: true, output: `CV Monoliths (${this.columns.length} total):\n${lines.join('\n')}` };
				}
			}
		];
	}

	getSceneSummary(): string {
		const p = this.getPlayerPosition();
		return `3D CV Lobby · pos=(${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}) · combat=${this.rules.combat ? 'ON' : 'OFF'} · Bots=${this.botManager.listBots().length} · Cycles=${this.vehicles.getCycleCount()} · Props=${this.spawner.getCount()}\n${formatWorldRules(this.rules)}`;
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
		if (!this.rules.vehicles && this.vehicles.isMounted()) {
			this.toggleMountCycle();
		}
		if (!this.rules.trails) this.trailSystem.clear();
		this.emitGlobalCombatHud(true);
		return this.rules;
	}

	applyPreset(preset: WorldPresetId): WorldRuleConfig {
		this.rules = createWorldRules(preset);
		if (this.scene.fog instanceof THREE.FogExp2) {
			this.scene.fog.density = this.rules.fog;
		}
		appState.setGravity(this.rules.gravity);
		this.setGravityMode(this.rules.gravity);
		if (!this.rules.vehicles && this.vehicles.isMounted()) {
			this.toggleMountCycle();
		}
		if (!this.rules.trails) this.trailSystem.clear();
		this.emitGlobalCombatHud(true);
		return this.rules;
	}

	spawnBot(spec: BotSpawnSpec): BotAgent {
		const pos = this.getPlayerPosition();
		const yaw = pos.yaw;
		const spawned = this.botManager.spawnBot({
			...spec,
			ownerId: spec.ownerId ?? networkManager.getLocalId(),
			ownerName: spec.ownerName ?? networkManager.getNickname(),
			x: spec.x ?? pos.x - Math.sin(yaw) * 6,
			y: spec.y ?? 0,
			z: spec.z ?? pos.z - Math.cos(yaw) * 6
		});
		this.emitGlobalCombatHud(true);
		return spawned;
	}

	updateBot(nameOrId: string, patch: Partial<BotSpawnSpec>): BotAgent | null {
		const updated = this.botManager.updateBot(nameOrId, patch);
		this.emitGlobalCombatHud(true);
		return updated;
	}

	removeBot(nameOrId: string): BotAgent | null {
		const removed = this.botManager.removeBot(nameOrId);
		this.emitGlobalCombatHud(true);
		return removed;
	}

	clearBots(faction?: BotFaction): number {
		const count = this.botManager.clearBots(faction);
		this.emitGlobalCombatHud(true);
		return count;
	}

	private emitGlobalCombatHud(force = false) {
		const now = performance.now();
		if (!force && now - this.lastCombatHudAt < 80) return;
		this.lastCombatHudAt = now;
		appState.updateCombatHud({
			sceneId: this.sceneId,
			combatActive: this.rules.combat,
			desynced: this.lobbyDesyncTimer > 0,
			desyncTimer: Number(Math.max(0, this.lobbyDesyncTimer).toFixed(1)),
			lastKiller: this.lobbyLastKiller,
			parryActive: this.lobbyParryTimer > 0,
			parryCooldownPct: Math.min(1, Math.max(0, 1 - this.lobbyParryCooldown / 0.78)),
			score: this.lobbyScore,
			deaths: this.lobbyDeaths,
			combo: this.lobbyCombo,
			ruleTags: getRuleTags(this.rules),
			botCount: this.botManager.listBots().length,
			trailsActive: this.rules.trails,
			trailLifeSec: this.rules.trailLifeSec,
			trailRemainingSec: this.rules.trails ? this.trailSystem.getLatestRemainingSec() : null,
			hoveredDaemonLabel: this.hoveredDaemonLabel
		});
	}

	listBots(): BotAgent[] {
		return this.botManager.listBots();
	}

	private syncLobbyBotInteractables() {
		this.cachedInteractables.length = this.energyNodes.length;
		for (let i = 0; i < this.energyNodes.length; i++) {
			const n = this.energyNodes[i];
			const existing = this.cachedInteractables[i];
			if (!existing) {
				this.cachedInteractables[i] = {
					id: `node-${i}`,
					x: n.pos.x,
					y: n.pos.y,
					z: n.pos.z,
					available: n.cooldown <= 0
				};
			} else {
				existing.available = n.cooldown <= 0;
			}
		}
	}

	private handleCompanionInteract(bot: BotAgent, interactableId: string) {
		const idx = Number(interactableId.replace('node-', ''));
		const node = this.energyNodes[idx];
		if (!node || node.cooldown > 0) return;
		node.cooldown = 14;
		node.mesh.visible = false;
		appState.addEnergy(35);
		appState.addCredits(15);
		appState.recordNodeCollected();
		soundEngine.playEnergyPickup();
		this.emitLobbySparks(node.pos, bot.color, 10);
		appState.showToast(`[COMPANION ${bot.name}] +35 EN · +15 CR`, 2000);
	}

	private throwLobbyBotDisc(
		bot: BotAgent,
		tx: number,
		ty: number,
		tz: number,
		style: SwingStyle,
		speedMul: number
	) {
		this._botOrigin.set(bot.x, bot.y + 1.4, bot.z);
		this._botFwd.set(tx - this._botOrigin.x, ty - this._botOrigin.y, tz - this._botOrigin.z).normalize();
		this._botUp.set(0, 1, 0);
		this._botRight.crossVectors(this._botFwd, this._botUp).normalize();
		const { vel, spin } = computeLaunchVectors(this._botFwd, this._botRight, this._botUp, style, 0.52);
		vel.multiplyScalar(speedMul);

		this.lobbyDiscCounter += 1;
		this.spawnLobbyDisc({
			discId: `bot-${bot.id}-${this.lobbyDiscCounter}`,
			ownerId: bot.id,
			ownerColor: bot.color,
			scene: '3d',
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

	toggleMountCycle(): boolean {
		if (this.vehicles.isMounted()) {
			const exit = this.vehicles.dismount();
			this.controls.setExternalDrive(false);
			if (exit) {
				this.controls.setPose(exit.x, exit.y, exit.z, exit.yaw, -0.02);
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

	toggleVehicleCamera(): 'third' | 'first' {
		const mode = this.vehicles.toggleCameraMode();
		this.emitVehicleHud(appState.vehicleSpeedKmh, false, true);
		return mode;
	}

	teleportToCoords(x: number, y: number, z: number) {
		if (this.vehicles.isMounted()) {
			this.toggleMountCycle();
		}
		this.controls.setPose(x, Math.max(1.75, y), z, this.controls.getYaw(), -0.02);
	}

	setBuffMultipliers(speedMul: number, jumpMul: number) {
		this.lobbySpeedMul = speedMul;
		this.lobbyJumpMul = jumpMul;
		this.controls.setMultipliers(speedMul, jumpMul);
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

	private buildEnergyNodes() {
		const zPositions = [-12, -35, -60, -90, -125, -160];
		const geo = new THREE.OctahedronGeometry(0.45, 0);
		this.disposables.push(geo);
		zPositions.forEach((z, idx) => {
			const x = idx % 2 === 0 ? 2.1 : -2.1;
			const mat = new THREE.MeshBasicMaterial({ color: '#00ff9d', wireframe: true });
			const mesh = new THREE.Mesh(geo, mat);
			mesh.position.set(x, 1.2, z);
			this.worldGroup.add(mesh);
			this.disposables.push(mat);
			this.energyNodes.push({
				mesh,
				mat,
				pos: new THREE.Vector3(x, 1.2, z),
				cooldown: 0
			});
		});
	}

	private updateEnergyNodes(dt: number) {
		const p = this.getPlayerPosition();
		for (let i = 0; i < this.energyNodes.length; i++) {
			const node = this.energyNodes[i];
			if (node.cooldown > 0) {
				node.cooldown -= dt;
				if (node.cooldown <= 0) node.mesh.visible = true;
				continue;
			}
			node.mesh.rotation.y += dt * 2.4;
			node.mesh.position.y = 1.2 + Math.sin(performance.now() * 0.003 + i) * 0.18;
			const dist = Math.hypot(p.x - node.pos.x, p.z - node.pos.z);
			const pickDist = SKILL_KITS[appState.playerKit].autoInteract ? 4.6 : 2.15;
			if (dist < pickDist && Math.abs(p.y - node.pos.y) < 2.6) {
				node.cooldown = 14;
				node.mesh.visible = false;
				appState.addEnergy(35);
				appState.addCredits(15);
				appState.recordNodeCollected();
				soundEngine.playEnergyPickup();
				this.emitLobbySparks(node.pos, '#00ff9d', 10);
			}
		}
	}

	private emitVehicleHud(speedKmh: number, boosting: boolean, force = false) {
		const now = performance.now();
		if (!force && now - this.lastVehicleHudAt < 80) return;
		this.lastVehicleHudAt = now;

		const active = this.vehicles.getActiveCycle();
		const mounted = Boolean(active);
		const pos = this.getPlayerPosition();
		const near = !mounted && Boolean(this.vehicles.findNearestCycle(pos.x, pos.z));

		this.callbacks.onVehicleHud?.({
			mounted,
			vehicleKind: active ? active.kind : 'none',
			speedKmh,
			boosting,
			cameraMode: this.vehicles.getCameraMode(),
			nearVehicle: near
		});
	}

	triggerLobbyParry() {
		if (!this.rules.combat) return;
		if (this.lobbyParryCooldown <= 0 && this.lobbyParryTimer <= 0) {
			const kit = SKILL_KITS[appState.playerKit];
			this.lobbyParryTimer = 0.36 * kit.parryRadiusMul;
			this.lobbyParryCooldown = 0.78;
			soundEngine.playParryDeflect();
			if (appState.playerKit === 'blade' && !this.vehicles.isMounted()) {
				this.controls.applyForwardDash(13.5);
				this.emitLobbySparks(this.camera.position, '#ff9e00', 8);
			}
			networkManager.broadcastParry(this.camera.position.x, this.camera.position.y, this.camera.position.z);
		}
	}

	private onLobbyExtraKey = (e: KeyboardEvent) => {
		if (appState.isInputBlocked() || this.callbacks.isModalOpen()) return;
		const activeTag = document.activeElement?.tagName;
		if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
		if (controlBindings.matchesAction('camera', e) && this.vehicles.isMounted()) {
			e.preventDefault();
			this.toggleVehicleCamera();
		} else if (controlBindings.matchesAction('parry', e) && this.rules.combat) {
			e.preventDefault();
			this.triggerLobbyParry();
		}
	};

	dispose() {
		commandBus.unregisterActiveScene(this.sceneId);
		appState.registerSceneRuleHandler(null);
		appState.resetCombatHud();
		appState.mountedVehicle = 'none';
		appState.gliding = false;
		cancelAnimationFrame(this.rafId);
		if (this.fpsHoldTimer) clearTimeout(this.fpsHoldTimer);
		this.unsubLobbyThrow();
		this.unsubLobbyTrail();
		this.gliderRig.dispose();
		this.trailSystem.dispose();
		this.daemonSystem.dispose();
		this.lobbyEcosystem.dispose();
		this.container.removeEventListener('mousedown', this.onLobbyMouseDown);
		this.container.removeEventListener('contextmenu', this.onLobbyContextMenu);
		window.removeEventListener('mousemove', this.onLobbyMouseMove);
		window.removeEventListener('mouseup', this.onLobbyMouseUp);
		window.removeEventListener('keydown', this.onLobbyExtraKey);
		document.removeEventListener('visibilitychange', this.onVisibilityChange);
		this.resizeObserver.disconnect();
		this.controls.dispose();
		this.vehicles.dispose();
		this.spawner.dispose();
		this.remoteAvatars.dispose();
		for (const d of this.lobbyDiscs.values()) this.removeLobbyDisc(d);
		this.lobbyDiscs.clear();
		this.lobbyDiscGeo.dispose();
		this.lobbyCoreGeo.dispose();
		this.lobbyBladeGeo.dispose();
		this.clearWorld();
		this.sharedFaceGeo.dispose();
		this.placeholderFaceMat.dispose();
		for (const d of this.disposables) d.dispose();
		this.disposeContextListeners?.();
		disposeWebGLRenderer(this.renderer);
		this.renderer.domElement.remove();
	}
}
