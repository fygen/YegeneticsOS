import contentRaw from '$lib/generated/content.json';
import pdfsRaw from '$lib/generated/pdfs.json';
import { soundEngine } from '$lib/audio/SoundEngine';
import { SKILL_KITS } from '$lib/engine/ActorSkillKit';
import { networkManager, type NetworkSnapshot } from '$lib/net/NetworkManager';
import { probeWebGL } from '$lib/three/webgl';
import type {
	AdminBuffKey,
	AimTarget,
	ArcadeDifficulty,
	ArcadeGameId,
	CvItem,
	GeneratedContent,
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

function detectDebugMode(): boolean {
	if (typeof window === 'undefined') return false;
	return new URLSearchParams(window.location.search).get('debug') === '1';
}

function loadInitialCredits(): number {
	if (typeof window === 'undefined') return 50;
	const raw = Number(window.localStorage.getItem('yg_credits'));
	return Number.isFinite(raw) && raw >= 0 ? Math.min(99999, Math.floor(raw)) : 50;
}

const initialWebGLProbe = probeWebGL();

class AppState {
	mode = $state<ViewMode>('portal');
	transition = $state<TransitionDirection>('idle');
	lang = $state<LangCode>(detectInitialLang());
	quality = $state<QualityLevel>(detectInitialQuality());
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
	fpsLock = $state<boolean>(false);
	sprinting = $state<boolean>(false);
	crouching = $state<boolean>(false);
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

	// Vitals, Economy, Vehicle & Admin state
	vitals = $state<PlayerVitals>({
		hp: 100,
		maxHp: 100,
		energy: 100,
		maxEnergy: 100,
		credits: loadInitialCredits()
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

	setTheme(preset: ThemePreset) {
		this.themePreset = preset;
		if (typeof document !== 'undefined') {
			document.documentElement.style.setProperty('--neon-cyan', THEME_HEX[preset]);
		}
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
		}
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
	}

	addCredits(amount: number) {
		if (amount <= 0) return;
		this.vitals.credits = Math.min(99999, Math.round(this.vitals.credits + amount));
		if (typeof window !== 'undefined') {
			window.localStorage.setItem('yg_credits', String(this.vitals.credits));
		}
	}

	spendCredits(cost: number): boolean {
		if (this.canUseFreeCommands()) return true;
		if (this.vitals.credits < cost) return false;
		this.vitals.credits -= cost;
		if (typeof window !== 'undefined') {
			window.localStorage.setItem('yg_credits', String(this.vitals.credits));
		}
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
