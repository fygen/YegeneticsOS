import contentRaw from '$lib/generated/content.json';
import pdfsRaw from '$lib/generated/pdfs.json';
import { soundEngine } from '$lib/audio/SoundEngine';
import { SKILL_KITS } from '$lib/engine/ActorSkillKit';
import {
	createDefaultCityProgress,
	sanitizeCityProgress,
	type CityProgressSnapshot
} from '$lib/engine/CityNavMath';
import { createDefaultSaveProfile, decodeSignedSave, encodeSignedSave, type PlayerSaveProfile } from '$lib/engine/SaveProfileCodec';
import { buildOsmMapId, type OsmVisualStyle } from '$lib/engine/osm/OsmGeoMath';
import { createWorldRules } from '$lib/engine/WorldRules';
import type { WorldMapSchema } from '$lib/engine/WorldMapSchema';
import type { EdgeHubStatus } from '$lib/net/EdgeHubClient';
import { networkManager, type NetworkSnapshot } from '$lib/net/NetworkManager';
import { probeWebGL } from '$lib/three/webgl';
import type {
	AdminBuffKey,
	AimTarget,
	ArcadeDifficulty,
	ArcadeGameId,
	BotDensity,
	CvItem,
	GeneratedContent,
	GlobalCombatHudState,
	GravityMode,
	ItemCategory,
	LangCode,
	LocaleBundle,
	NetMode,
	NetStatus,
	PdfEntry,
	PerfTelemetry,
	PlayerBuffs,
	PlayerVitals,
	QualityLevel,
	RemotePeerState,
	SkillKitId,
	WorldPresetId,
	ThemePreset,
	TransitionDirection,
	UserRole,
	VehicleKind,
	ViewMode
} from '$lib/types';

const contentData = contentRaw as GeneratedContent;
const pdfsData = pdfsRaw as PdfEntry[];

export const THEME_HEX: Record<ThemePreset, string> = {
	cyan: '#00f0ff',
	amber: '#ff9e00',
	violet: '#b44cff',
	red: '#ff3355',
	emerald: '#00ff9d'
};

export interface BeforeInstallPromptEvent extends Event {
	prompt: () => Promise<void>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function detectWebGLSupport(): boolean {
	return probeWebGL().supported;
}

function detectInitialLang(): LangCode {
	if (typeof window === 'undefined') return 'en';
	const stored = window.localStorage.getItem('cvauto_lang');
	if (stored === 'tr' || stored === 'en') return stored;
	const nav = (window.navigator.language || '').toLowerCase();
	return nav.startsWith('tr') ? 'tr' : 'en';
}

function detectInitialQuality(): QualityLevel {
	if (typeof window === 'undefined') return 'auto';
	const stored = window.localStorage.getItem('yg_quality');
	if (stored === 'auto' || stored === 'low' || stored === 'medium' || stored === 'high') {
		return stored;
	}
	return 'auto';
}

function detectInitialBotDensity(): BotDensity {
	if (typeof window === 'undefined') return 'low';
	const stored = window.localStorage.getItem('yg_bot_density');
	if (stored === 'off' || stored === 'low' || stored === 'normal' || stored === 'high') {
		return stored;
	}
	return 'low';
}

function detectInitialOsmAnomalies(): boolean {
	if (typeof window === 'undefined') return true;
	return window.localStorage.getItem('yg_osm_anomalies') !== 'false';
}

function detectDebugMode(): boolean {
	if (typeof window === 'undefined') return false;
	return new URLSearchParams(window.location.search).get('debug') === '1';
}

const SAVE_STORAGE_KEY = 'yg_save_v1';

function defaultCombatHud(): GlobalCombatHudState {
	return {
		sceneId: '',
		combatActive: false,
		desynced: false,
		desyncTimer: 0,
		lastKiller: '',
		parryActive: false,
		parryCooldownPct: 1,
		score: 0,
		deaths: 0,
		combo: 0,
		ruleTags: [],
		botCount: 0
	};
}

const initialWebGLProbe = probeWebGL();

class AppState {
	mode = $state<ViewMode>('portal');
	transition = $state<TransitionDirection>('idle');
	lang = $state<LangCode>(detectInitialLang());
	quality = $state<QualityLevel>(detectInitialQuality());
	botDensity = $state<BotDensity>(detectInitialBotDensity());
	osmAnomaliesEnabled = $state<boolean>(detectInitialOsmAnomalies());
	themePreset = $state<ThemePreset>('cyan');
	gravityMode = $state<GravityMode>('normal');
	categoryFilter = $state<'all' | ItemCategory>('all');
	searchQuery = $state<string>('');
	webglSupported = $state<boolean>(initialWebGLProbe.supported);
	webglDiagnostic = $state<string | null>(initialWebGLProbe.reason);
	readerItemId = $state<string | null>(null);
	readerAutoVideo = $state<boolean>(false);
	resumeFpsOnClose = $state<boolean>(false);
	helpOpen = $state<boolean>(false);
	terminalOpen = $state<boolean>(false);
	gameMenuOpen = $state<boolean>(false);
	gameMenuTab = $state<'system' | 'controls'>('system');
	portalModalOpen = $state<boolean>(false);
	portalModalFocusSlot = $state<number | null>(null);
	osmModalOpen = $state<boolean>(false);
	activeCustomMap = $state<WorldMapSchema | null>(null);
	activeCustomSlotIndex = $state<number | null>(null);
	customStartInBuilder = $state<boolean>(false);
	pendingP2pMap = $state<{ fromId?: string; fromName: string; map: WorldMapSchema; receivedAt: number } | null>(null);
	pendingJoinPeerId = $state<string | null>(null);
	pendingJoinTargetPose = $state<{
		peerId: string;
		name: string;
		x: number;
		y: number;
		z: number;
		yaw: number;
	} | null>(null);
	activeCustomHostPeerId = $state<string | null>(null);
	portalSlotsVersion = $state<number>(0);
	fpsLock = $state<boolean>(false);
	sprinting = $state<boolean>(false);
	crouching = $state<boolean>(false);
	gliding = $state<boolean>(false);
	mobileHudEditorOpen = $state<boolean>(false);
	activeCustomMapVersion = $state<number>(0);
	activeCustomIsHost = $state<boolean>(true);
	customCoopBuild = $state<boolean>(false);
	nearestItemId = $state<string | null>(null);
	aimTarget = $state<AimTarget | null>(null);
	isTouchDevice = $state<boolean>(false);
	pdfMenuOpen = $state<boolean>(false);
	toastMessage = $state<string | null>(null);
	debugEnabled = $state<boolean>(detectDebugMode());
	debugLogs = $state<string[]>([]);
	telemetry = $state<PerfTelemetry>({
		fps: 0,
		frameMs: 0,
		dpr: 1,
		drawCalls: 0,
		textures: 0,
		rendererInfo: ''
	});

	// Audio state
	sfxEnabled = $state<boolean>(soundEngine.isSfxEnabled());
	musicEnabled = $state<boolean>(soundEngine.isMusicEnabled());

	// Arcade state
	arcadeGame = $state<ArcadeGameId>('arena3d');
	arcadeDifficulty = $state<ArcadeDifficulty>('normal');
	arcadeUnlockedIds = $state<string[]>([]);

	// Serverless WebRTC / Offline QR state
	netDrawerOpen = $state<boolean>(false);
	netMode = $state<NetMode>('offline');
	netStatus = $state<NetStatus>('idle');
	netRoomLabel = $state<string>('');
	netRoomCode = $state<string>('');
	netPeerCount = $state<number>(0);
	netAvgPing = $state<number>(0);
	netPeers = $state<RemotePeerState[]>([]);
	netNickname = $state<string>(networkManager.getNickname());
	netColor = $state<string>(networkManager.getColor());
	autoWifiEnabled = $state<boolean>(networkManager.isAutoWifiEnabled());
	netLobbyRegion = $state<'tr' | 'eu' | 'us' | 'as'>(networkManager.getLobbyRegion());
	netLobbyChannel = $state<number>(1);
	netOsmCell = $state<string | null>(null);
	netTransportTag = $state<'OFFLINE' | 'P2P-STUN' | 'P2P-TURN' | 'LAN-QR'>('OFFLINE');
	netEdgeHubStatus = $state<EdgeHubStatus>('unconfigured');
	netEdgeHubUrl = $state<string>('');

	// Vitals, Economy, Vehicle, Save & Global Combat HUD state
	vitals = $state<PlayerVitals>({
		hp: 100,
		maxHp: 100,
		energy: 100,
		maxEnergy: 100,
		credits: 50
	});
	combatHud = $state<GlobalCombatHudState>(defaultCombatHud());
	saveModalOpen = $state<boolean>(false);
	saveTamperDetected = $state<boolean>(false);
	navbarCollapsed = $state<boolean>(false);
	cityProgress = $state<CityProgressSnapshot>(createDefaultCityProgress());
	saveStats = $state<{
		eliminations: number;
		desyncs: number;
		nodesCollected: number;
		bestPurgeSec: number;
		bestPurgeAlt: number;
		motoWins: number;
	}>({
		eliminations: 0,
		desyncs: 0,
		nodesCollected: 0,
		bestPurgeSec: 0,
		bestPurgeAlt: 0,
		motoWins: 0
	});
	isAdmin = $state<boolean>(false);
	godMode = $state<boolean>(false);
	playerKit = $state<SkillKitId>('disc');
	speedMultiplierOverride = $state<number | null>(null);
	jumpMultiplierOverride = $state<number | null>(null);
	grantedCommands = $state<string[]>([]);
	buffs = $state<PlayerBuffs>({
		speedBoost: false,
		superJump: false,
		infiniteEnergy: false,
		vipConsole: false
	});
	mountedVehicle = $state<VehicleKind>('none');
	nearVehicle = $state<boolean>(false);
	vehicleSpeedKmh = $state<number>(0);
	vehicleCamMode = $state<'third' | 'first'>('third');

	// PWA state
	canInstallPwa = $state<boolean>(false);
	isStandalone = $state<boolean>(false);
	isIosBrowser = $state<boolean>(false);
	iosInstallGuideOpen = $state<boolean>(false);
	swUpdateAvailable = $state<boolean>(false);

	private toastTimer: ReturnType<typeof setTimeout> | null = null;
	private saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
	private fpsRestoreCallback: (() => void) | null = null;
	private deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
	private swUpdateCallback: (() => void) | null = null;

	constructor() {
		if (typeof window !== 'undefined') {
			this.isTouchDevice =
				'ontouchstart' in window || navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches;
			const ua = window.navigator.userAgent || '';
			this.isIosBrowser = /iPhone|iPad|iPod/i.test(ua);
			this.isStandalone =
				window.matchMedia('(display-mode: standalone)').matches ||
				Boolean((window.navigator as unknown as { standalone?: boolean }).standalone);

			this.loadSealedSaveFromStorage();

			networkManager.subscribe((snap: NetworkSnapshot) => {
				this.netMode = snap.mode;
				this.netStatus = snap.status;
				this.netRoomLabel = snap.roomLabel;
				this.netRoomCode = snap.roomCode;
				this.netPeerCount = snap.peerCount;
				this.netAvgPing = snap.avgPing;
				this.netPeers = snap.peers;
				this.netNickname = snap.nickname;
				this.netColor = snap.color;
				this.autoWifiEnabled = snap.autoWifiEnabled;
				this.netLobbyRegion = snap.lobbyRegion;
				this.netLobbyChannel = snap.lobbyChannel;
				this.netOsmCell = snap.osmCell;
				this.netTransportTag = snap.transportTag;
				this.netEdgeHubStatus = snap.edgeHub.status;
				this.netEdgeHubUrl = snap.edgeHub.baseUrl;
			});
		}
	}

	get localeBundle(): LocaleBundle {
		return contentData.locales[this.lang] ?? contentData.locales['en'];
	}

	get allItems(): CvItem[] {
		return this.localeBundle.items;
	}

	get filteredItems(): CvItem[] {
		const q = this.searchQuery.trim().toLowerCase();
		return this.allItems.filter((item) => {
			if (this.categoryFilter !== 'all' && item.type !== this.categoryFilter) {
				return false;
			}
			if (!q) return true;
			const haystack = [
				item.title,
				item.organization,
				item.summary,
				item.location,
				item.dateLabel,
				...item.tags
			]
				.join(' ')
				.toLowerCase();
			return haystack.includes(q);
		});
	}

	get pdfsForCurrentLang(): PdfEntry[] {
		const primary = pdfsData.filter((p) => p.lang === this.lang);
		return primary.length ? primary : pdfsData;
	}

	get allPdfs(): PdfEntry[] {
		return pdfsData;
	}

	setLang(next: LangCode) {
		this.lang = next;
		if (typeof window !== 'undefined') {
			window.localStorage.setItem('cvauto_lang', next);
			this.scheduleSave();
		}
	}

	toggleLang() {
		soundEngine.playUiClick();
		this.setLang(this.lang === 'tr' ? 'en' : 'tr');
	}

	setQuality(next: QualityLevel) {
		this.quality = next;
		if (typeof window !== 'undefined') {
			window.localStorage.setItem('yg_quality', next);
			document.documentElement.classList.toggle('perf-low', next === 'low');
		}
	}

	cycleQuality() {
		soundEngine.playUiClick();
		const order: QualityLevel[] = ['auto', 'low', 'medium', 'high'];
		const idx = order.indexOf(this.quality);
		this.setQuality(order[(idx + 1) % order.length]);
	}

	setBotDensity(next: BotDensity) {
		this.botDensity = next;
		if (typeof window !== 'undefined') {
			window.localStorage.setItem('yg_bot_density', next);
		}
	}

	cycleBotDensity() {
		soundEngine.playUiClick();
		const order: BotDensity[] = ['off', 'low', 'normal', 'high'];
		const idx = order.indexOf(this.botDensity);
		this.setBotDensity(order[(idx + 1) % order.length]);
	}

	setOsmAnomaliesEnabled(on: boolean) {
		this.osmAnomaliesEnabled = on;
		if (typeof window !== 'undefined') {
			window.localStorage.setItem('yg_osm_anomalies', String(on));
		}
	}

	toggleOsmAnomalies() {
		soundEngine.playUiClick();
		this.setOsmAnomaliesEnabled(!this.osmAnomaliesEnabled);
	}

	setTheme(preset: ThemePreset) {
		this.themePreset = preset;
		if (typeof document !== 'undefined') {
			document.documentElement.style.setProperty('--neon-cyan', THEME_HEX[preset]);
		}
		this.scheduleSave();
	}

	setGravity(mode: GravityMode) {
		this.gravityMode = mode;
	}

	toggleSfx() {
		const next = !this.sfxEnabled;
		this.sfxEnabled = next;
		soundEngine.setSfxEnabled(next);
		if (next) soundEngine.playUiClick();
	}

	toggleMusic() {
		const next = !this.musicEnabled;
		this.musicEnabled = next;
		soundEngine.setMusicEnabled(next);
	}

	setInstallPrompt(ev: BeforeInstallPromptEvent | null) {
		this.deferredInstallPrompt = ev;
		this.canInstallPwa = Boolean(ev);
	}

	async triggerInstall() {
		soundEngine.playUiClick();
		if (this.deferredInstallPrompt) {
			await this.deferredInstallPrompt.prompt();
			const res = await this.deferredInstallPrompt.userChoice;
			if (res.outcome === 'accepted') {
				this.deferredInstallPrompt = null;
				this.canInstallPwa = false;
			}
			return;
		}
		if (this.isIosBrowser && !this.isStandalone) {
			this.iosInstallGuideOpen = true;
		}
	}

	setSwUpdateHandler(cb: () => void) {
		this.swUpdateCallback = cb;
		this.swUpdateAvailable = true;
	}

	applySwUpdate() {
		this.swUpdateCallback?.();
	}

	setFpsRestoreHandler(cb: (() => void) | null) {
		this.fpsRestoreCallback = cb;
	}

	getItemById(id: string | null): CvItem | null {
		if (!id || id === '__about__') return null;
		return this.allItems.find((i) => i.id === id) ?? null;
	}

	openReader(id: string, options?: { autoVideo?: boolean; fromFps?: boolean }) {
		soundEngine.playModalOpen();
		this.readerItemId = id;
		this.readerAutoVideo = Boolean(options?.autoVideo);
		if (options?.fromFps !== undefined) {
			this.resumeFpsOnClose = options.fromFps;
		}
		this.pdfMenuOpen = false;
	}

	closeReader(restoreFps = false) {
		soundEngine.playUiClick();
		const shouldRestore = restoreFps && this.resumeFpsOnClose;
		this.readerItemId = null;
		this.readerAutoVideo = false;
		this.resumeFpsOnClose = false;
		if (shouldRestore && this.fpsRestoreCallback) {
			this.fpsRestoreCallback();
		}
	}

	showToast(msg: string, ms = 2600) {
		this.toastMessage = msg;
		if (this.toastTimer) clearTimeout(this.toastTimer);
		this.toastTimer = setTimeout(() => {
			this.toastMessage = null;
		}, ms);
	}

	pushDebugLog(msg: string) {
		const ts = new Date().toISOString().slice(11, 19);
		this.debugLogs = [`[${ts}] ${msg}`, ...this.debugLogs].slice(0, 60);
	}

	recheckWebGL(): boolean {
		const res = probeWebGL();
		this.webglSupported = res.supported;
		this.webglDiagnostic = res.reason;
		this.pushDebugLog(
			`WebGL probe: supported=${res.supported} renderer=${res.rendererInfo || 'none'} reason=${res.reason || 'ok'}`
		);
		return res.supported;
	}

	unlockArcadeItem(id: string) {
		if (!this.arcadeUnlockedIds.includes(id)) {
			this.arcadeUnlockedIds = [...this.arcadeUnlockedIds, id];
			this.persistSaveNow();
		}
	}

	/**
	 * Smart Pause: pauses simulation only when playing solo; in multiplayer keeps simulation alive
	 * while blocking local movement/camera input during ESC Game Menu.
	 */
	shouldPauseSimulation(): boolean {
		if (
			this.readerItemId ||
			this.helpOpen ||
			this.terminalOpen ||
			this.saveModalOpen ||
			this.portalModalOpen ||
			this.osmModalOpen
		) {
			return true;
		}
		if (this.gameMenuOpen && this.netPeerCount === 0) {
			return true;
		}
		return false;
	}

	isInputBlocked(): boolean {
		return Boolean(
			this.readerItemId ||
				this.helpOpen ||
				this.terminalOpen ||
				this.saveModalOpen ||
				this.portalModalOpen ||
				this.osmModalOpen ||
				this.netDrawerOpen ||
				this.gameMenuOpen ||
				this.mobileHudEditorOpen
		);
	}

	private joinTimeoutTimer: ReturnType<typeof setTimeout> | null = null;

	openCustomMap(
		map: WorldMapSchema,
		options?: {
			slotIndex?: number | null;
			builder?: boolean;
			rulePreset?: WorldPresetId;
			trailLifeSec?: number;
			isHost?: boolean;
			allowGuestBuild?: boolean;
			hostPeerId?: string | null;
			spawnBesidePeer?: {
				peerId: string;
				name: string;
				x: number;
				y: number;
				z: number;
				yaw: number;
			} | null;
		}
	) {
		const copy = JSON.parse(JSON.stringify(map)) as WorldMapSchema;
		if (options?.rulePreset) {
			const targetMode =
				options.rulePreset === 'arena'
					? 'disc'
					: options.rulePreset === 'moto'
						? 'moto'
						: options.rulePreset === 'purge'
							? 'purge'
							: 'sandbox';
			const presetRules = createWorldRules(options.rulePreset);
			if (copy.mode === targetMode && copy.rules) {
				copy.rules = { ...presetRules, ...copy.rules };
			} else {
				copy.rules = presetRules;
			}
			copy.mode = targetMode;
		}
		if (options?.trailLifeSec !== undefined) {
			copy.rules = { ...(copy.rules ?? {}), trailLifeSec: options.trailLifeSec };
		}
		this.activeCustomMap = copy;
		this.activeCustomSlotIndex = options?.slotIndex ?? null;
		this.customStartInBuilder = Boolean(options?.builder);
		this.activeCustomIsHost = options?.isHost ?? true;
		this.activeCustomHostPeerId = options?.hostPeerId ?? null;
		this.pendingJoinTargetPose = options?.spawnBesidePeer ?? null;
		this.customCoopBuild =
			typeof options?.allowGuestBuild === 'boolean'
				? options.allowGuestBuild
				: this.activeCustomIsHost &&
					(copy.mode === 'sandbox' ||
						options?.rulePreset === 'coop' ||
						options?.rulePreset === 'sandbox' ||
						Boolean(options?.builder));
		this.activeCustomMapVersion += 1;
		this.portalModalOpen = false;
		this.gameMenuOpen = false;
		this.terminalOpen = false;
		if (this.isTouchDevice) {
			this.navbarCollapsed = true;
		}
		this.mode = 'custom';
	}

	openOsmWorld(opts: { lat: number; lon: number; label: string; style?: OsmVisualStyle }) {
		const lat = Number(opts.lat);
		const lon = Number(opts.lon);
		const cleanLabel = opts.label.trim().slice(0, 64) || `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
		const map: WorldMapSchema = {
			ygMapVersion: 1,
			id: buildOsmMapId(lat, lon),
			name: cleanLabel.slice(0, 48),
			mode: 'sandbox',
			theme: opts.style === 'daylight' ? '#38bdf8' : '#00ff9d',
			infinite: true,
			osmWorld: {
				lat,
				lon,
				label: cleanLabel,
				style: opts.style === 'daylight' ? 'daylight' : 'cyber'
			},
			bounds: { minX: -2000, maxX: 2000, minZ: -2000, maxZ: 2000, maxY: 260 },
			objects: [],
			playerSpawns: [{ x: 0, y: 0, z: 0, ry: 0 }],
			vehicles: [
				{ t: 'cycle', x: -3.2, y: 0, z: 4.0, ry: 0, c: '#00f0ff' },
				{ t: 'copter', x: 4.8, y: 0, z: 5.5, ry: 0, c: '#00ff9d' }
			],
			rules: {
				combat: false,
				pvp: false,
				vehicles: true,
				discs: true,
				gravity: 'normal'
			}
		};
		this.osmModalOpen = false;
		this.openCustomMap(map, {
			slotIndex: null,
			builder: false,
			isHost: true,
			allowGuestBuild: true
		});
	}

	clearPendingJoin() {
		if (this.joinTimeoutTimer) {
			clearTimeout(this.joinTimeoutTimer);
			this.joinTimeoutTimer = null;
		}
		this.pendingJoinPeerId = null;
	}

	requestJoinPeerWorld(peer: {
		peerId: string;
		nickname: string;
		x: number;
		y: number;
		z: number;
		yaw: number;
	}) {
		if (this.joinTimeoutTimer) {
			clearTimeout(this.joinTimeoutTimer);
			this.joinTimeoutTimer = null;
		}
		this.pendingJoinPeerId = peer.peerId;
		this.pendingJoinTargetPose = {
			peerId: peer.peerId,
			name: peer.nickname,
			x: peer.x,
			y: peer.y,
			z: peer.z,
			yaw: peer.yaw
		};
		networkManager.requestActiveMapSync(peer.peerId);
		this.showToast(`🔗 ${peer.nickname} ...`, 2400);
		this.joinTimeoutTimer = setTimeout(() => {
			if (this.pendingJoinPeerId === peer.peerId) {
				this.pendingJoinPeerId = null;
				this.joinTimeoutTimer = null;
				this.showToast(
					this.lang === 'tr'
						? `${peer.nickname} haritası yanıt vermedi.`
						: `${peer.nickname} world did not respond.`,
					2600
				);
			}
		}, 6000);
	}

	setNavbarCollapsed(collapsed: boolean) {
		this.navbarCollapsed = collapsed;
	}

	toggleNavbarCollapsed() {
		this.navbarCollapsed = !this.navbarCollapsed;
	}

	recordCityProgress(patch: {
		poweredChunkKey?: string;
		solvedId?: string;
		kind?: 'antenna' | 'terminal' | 'reactor' | 'lamp';
		liberatedZoneId?: string;
	}) {
		const nextChunks = this.cityProgress.poweredChunks.slice();
		const nextSolved = this.cityProgress.solvedIds.slice();
		const nextLiberated = (this.cityProgress.liberatedZones ?? []).slice();
		let antennasAligned = this.cityProgress.antennasAligned;
		let terminalsSolved = this.cityProgress.terminalsSolved;
		let reactorsSolved = this.cityProgress.reactorsSolved;
		let lampsLit = this.cityProgress.lampsLit;
		let changed = false;

		if (patch.poweredChunkKey && !nextChunks.includes(patch.poweredChunkKey)) {
			nextChunks.push(patch.poweredChunkKey);
			changed = true;
		}
		if (patch.liberatedZoneId && !nextLiberated.includes(patch.liberatedZoneId)) {
			nextLiberated.push(patch.liberatedZoneId);
			changed = true;
		}
		if (patch.solvedId && !nextSolved.includes(patch.solvedId)) {
			nextSolved.push(patch.solvedId);
			changed = true;
			if (patch.kind === 'antenna') antennasAligned += 1;
			else if (patch.kind === 'terminal') terminalsSolved += 1;
			else if (patch.kind === 'reactor') reactorsSolved += 1;
			else if (patch.kind === 'lamp') lampsLit += 1;
		}

		if (!changed) return;
		this.cityProgress = sanitizeCityProgress({
			poweredChunks: nextChunks,
			solvedIds: nextSolved,
			antennasAligned,
			terminalsSolved,
			reactorsSolved,
			lampsLit,
			liberatedZones: nextLiberated
		});
		this.scheduleSave();
	}

	private sceneRulePatchHandler: ((patch: Record<string, unknown>) => void) | null = null;

	registerSceneRuleHandler(handler: ((patch: Record<string, unknown>) => void) | null) {
		this.sceneRulePatchHandler = handler;
	}

	applySceneRulePatch(patch: Record<string, unknown>) {
		this.sceneRulePatchHandler?.(patch);
	}

	notifyPortalSlotsChanged() {
		this.portalSlotsVersion += 1;
	}

	updateCombatHud(next: GlobalCombatHudState) {
		this.combatHud = next;
	}

	resetCombatHud() {
		this.combatHud = defaultCombatHud();
	}

	recordElimination() {
		this.saveStats = { ...this.saveStats, eliminations: this.saveStats.eliminations + 1 };
		this.scheduleSave();
	}

	recordDesync() {
		this.saveStats = { ...this.saveStats, desyncs: this.saveStats.desyncs + 1 };
		this.scheduleSave();
	}

	recordNodeCollected() {
		this.saveStats = { ...this.saveStats, nodesCollected: this.saveStats.nodesCollected + 1 };
		this.scheduleSave();
	}

	recordPurgeRun(elapsedSec: number, altitudeM: number) {
		const sec = Math.max(0, Math.round(elapsedSec));
		const alt = Math.max(0, Math.round(altitudeM));
		if (sec > this.saveStats.bestPurgeSec || alt > this.saveStats.bestPurgeAlt) {
			this.saveStats = {
				...this.saveStats,
				bestPurgeSec: Math.max(this.saveStats.bestPurgeSec, sec),
				bestPurgeAlt: Math.max(this.saveStats.bestPurgeAlt, alt)
			};
			this.persistSaveNow();
		}
	}

	recordMotoWin() {
		this.saveStats = { ...this.saveStats, motoWins: this.saveStats.motoWins + 1 };
		this.persistSaveNow();
	}

	get effectiveRole(): UserRole {
		if (this.isAdmin) return 'admin';
		if (this.buffs.vipConsole) return 'vip';
		return 'user';
	}

	get effectiveSpeedMul(): number {
		const base = this.speedMultiplierOverride ?? (this.buffs.speedBoost ? 1.55 : 1);
		return base * SKILL_KITS[this.playerKit].speedMul;
	}

	setPlayerKit(kit: SkillKitId) {
		this.playerKit = kit;
		this.persistSaveNow();
	}

	private buildSaveSnapshot(): PlayerSaveProfile {
		return {
			v: 1,
			nickname: this.netNickname,
			color: this.netColor,
			hp: Math.round(this.vitals.hp),
			maxHp: this.vitals.maxHp,
			energy: Math.round(this.vitals.energy),
			maxEnergy: this.vitals.maxEnergy,
			credits: Math.round(this.vitals.credits),
			kit: this.playerKit,
			unlockedIds: [...this.arcadeUnlockedIds],
			stats: { ...this.saveStats },
			theme: this.themePreset,
			lang: this.lang,
			cityProgress: sanitizeCityProgress(this.cityProgress),
			updatedAt: Date.now()
		};
	}

	private applySaveSnapshot(profile: PlayerSaveProfile) {
		this.vitals = {
			hp: profile.hp,
			maxHp: profile.maxHp,
			energy: profile.energy,
			maxEnergy: profile.maxEnergy,
			credits: profile.credits
		};
		this.playerKit = profile.kit;
		this.arcadeUnlockedIds = [...profile.unlockedIds];
		this.saveStats = {
			eliminations: profile.stats.eliminations,
			desyncs: profile.stats.desyncs,
			nodesCollected: profile.stats.nodesCollected,
			bestPurgeSec: profile.stats.bestPurgeSec ?? 0,
			bestPurgeAlt: profile.stats.bestPurgeAlt ?? 0,
			motoWins: profile.stats.motoWins ?? 0
		};
		this.themePreset = profile.theme;
		if (typeof document !== 'undefined') {
			document.documentElement.style.setProperty('--neon-cyan', THEME_HEX[profile.theme]);
		}
		this.lang = profile.lang;
		this.cityProgress = profile.cityProgress ? sanitizeCityProgress(profile.cityProgress) : createDefaultCityProgress();
		if (typeof window !== 'undefined') {
			window.localStorage.setItem('cvauto_lang', profile.lang);
		}
		if (profile.nickname) {
			networkManager.setIdentity(profile.nickname, profile.color);
		}
	}

	private loadSealedSaveFromStorage() {
		if (typeof window === 'undefined') return;
		const raw = window.localStorage.getItem(SAVE_STORAGE_KEY);
		if (raw) {
			const res = decodeSignedSave(raw);
			if (res.ok) {
				this.applySaveSnapshot(res.profile);
				return;
			}
			// Tampered or corrupted localStorage save detected: reset to clean sealed defaults
			this.saveTamperDetected = true;
			const fresh = createDefaultSaveProfile();
			this.applySaveSnapshot(fresh);
			window.localStorage.setItem(SAVE_STORAGE_KEY, encodeSignedSave(this.buildSaveSnapshot()));
			return;
		}

		// One-time migration from legacy plain yg_credits if present
		const legacyRaw = window.localStorage.getItem('yg_credits');
		if (legacyRaw !== null) {
			const parsedCr = Number(legacyRaw);
			if (Number.isFinite(parsedCr) && parsedCr >= 0) {
				this.vitals.credits = Math.min(99999, Math.floor(parsedCr));
			}
			window.localStorage.removeItem('yg_credits');
		}
		this.persistSaveNow();
	}

	scheduleSave() {
		if (typeof window === 'undefined') return;
		if (this.saveDebounceTimer) clearTimeout(this.saveDebounceTimer);
		this.saveDebounceTimer = setTimeout(() => {
			this.persistSaveNow();
		}, 300);
	}

	persistSaveNow() {
		if (typeof window === 'undefined') return;
		if (this.saveDebounceTimer) {
			clearTimeout(this.saveDebounceTimer);
			this.saveDebounceTimer = null;
		}
		const token = encodeSignedSave(this.buildSaveSnapshot());
		window.localStorage.setItem(SAVE_STORAGE_KEY, token);
	}

	exportSaveToken(): string {
		this.persistSaveNow();
		return encodeSignedSave(this.buildSaveSnapshot());
	}

	downloadSaveFile() {
		if (typeof window === 'undefined') return;
		const token = this.exportSaveToken();
		const blob = new Blob([token], { type: 'text/plain;charset=utf-8' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `yegenetics-profile-${(this.netNickname || 'node').toLowerCase()}.ygsave`;
		document.body.appendChild(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	importSaveToken(raw: string): { ok: boolean; error?: string } {
		const res = decodeSignedSave(raw);
		if (!res.ok) {
			return { ok: false, error: res.reason };
		}
		this.saveTamperDetected = false;
		this.applySaveSnapshot(res.profile);
		this.persistSaveNow();
		return { ok: true };
	}

	resetSaveProfile() {
		const fresh = createDefaultSaveProfile();
		fresh.lang = this.lang;
		fresh.nickname = this.netNickname;
		fresh.color = this.netColor;
		this.saveTamperDetected = false;
		this.applySaveSnapshot(fresh);
		this.persistSaveNow();
	}

	get effectiveJumpMul(): number {
		return this.jumpMultiplierOverride ?? (this.buffs.superJump ? 1.45 : 1);
	}

	hasInfiniteEnergy(): boolean {
		return this.isAdmin || this.godMode || this.buffs.infiniteEnergy;
	}

	canUseFreeCommands(): boolean {
		return this.isAdmin || this.buffs.vipConsole;
	}

	grantCommand(cmd: string) {
		const clean = cmd.trim().toLowerCase();
		if (!clean || this.grantedCommands.includes(clean)) return;
		this.grantedCommands = [...this.grantedCommands, clean];
	}

	revokeCommand(cmd: string) {
		const clean = cmd.trim().toLowerCase();
		this.grantedCommands = this.grantedCommands.filter((c) => c !== clean);
	}

	revokeAllGrantedCommands() {
		this.grantedCommands = [];
	}

	hasGrantedCommand(cmd: string): boolean {
		return this.grantedCommands.includes(cmd.trim().toLowerCase());
	}

	consumeEnergy(amount: number): boolean {
		if (this.hasInfiniteEnergy()) return true;
		if (this.vitals.energy < amount) return false;
		this.vitals.energy = Math.max(0, this.vitals.energy - amount);
		return true;
	}

	addEnergy(amount: number) {
		this.vitals.energy = Math.min(this.vitals.maxEnergy, this.vitals.energy + amount);
	}

	heal(amount: number) {
		this.vitals.hp = Math.min(this.vitals.maxHp, this.vitals.hp + amount);
		this.scheduleSave();
	}

	addCredits(amount: number) {
		if (amount <= 0) return;
		this.vitals.credits = Math.min(99999, Math.round(this.vitals.credits + amount));
		this.persistSaveNow();
	}

	spendCredits(cost: number): boolean {
		if (this.canUseFreeCommands()) return true;
		if (this.vitals.credits < cost) return false;
		this.vitals.credits -= cost;
		this.persistSaveNow();
		return true;
	}

	setBuff(key: AdminBuffKey, on: boolean) {
		if (key === 'speed') this.buffs.speedBoost = on;
		else if (key === 'jump') this.buffs.superJump = on;
		else if (key === 'energy') this.buffs.infiniteEnergy = on;
		else if (key === 'vip') this.buffs.vipConsole = on;
	}

	clearBuffs() {
		this.godMode = false;
		this.speedMultiplierOverride = null;
		this.jumpMultiplierOverride = null;
		this.grantedCommands = [];
		this.buffs = {
			speedBoost: false,
			superJump: false,
			infiniteEnergy: false,
			vipConsole: false
		};
	}
}

export const appState = new AppState();
