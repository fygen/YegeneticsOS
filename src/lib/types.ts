export type ViewMode = 'portal' | '3d' | '2d' | 'arcade' | 'custom';
export type TransitionDirection = 'idle' | 'to-2d' | 'to-3d';
export type ItemCategory = 'experience' | 'project' | 'education';
export type LangCode = 'en' | 'tr';
export type QualityLevel = 'auto' | 'low' | 'medium' | 'high';
export type BotDensity = 'off' | 'low' | 'normal' | 'high';

export const BOT_DENSITY_LIMITS: Record<BotDensity, number> = {
	off: 0,
	low: 4,
	normal: 8,
	high: 14
};
export type GravityMode = 'normal' | 'low' | 'zero';
export type ThemePreset = 'cyan' | 'amber' | 'violet' | 'red' | 'emerald';
export type ArcadeDifficulty = 'easy' | 'normal' | 'pro';
export type ArcadeGameId = 'arena3d' | 'ricochet';
export type NetMode = 'offline' | 'global-lobby' | 'osm-geohash' | 'wifi-auto' | 'room-code' | 'qr-host' | 'qr-guest';
export type NetStatus = 'idle' | 'connecting' | 'connected' | 'error';
export type SwingStyle = 'straight' | 'forehand' | 'backhand' | 'vertical';
export type VehicleKind = 'none' | 'cycle' | 'copter';
export type AdminBuffKey = 'speed' | 'jump' | 'energy' | 'vip';
export type UserRole = 'user' | 'vip' | 'admin';
export type SpawnableEntityKind = 'cycle' | 'copter' | 'energy-node' | 'cube' | 'pillar' | 'ramp' | 'jump-pad';
export type SkillKitId = 'disc' | 'blade' | 'pulse' | 'hacker';
export type BotFaction = 'enemy' | 'friendly' | 'companion' | 'neutral';
export type WorldPresetId = 'lobby' | 'arena' | 'coop' | 'moto' | 'purge' | 'sandbox';
export type PurgeVariant = 'glitch' | 'escape' | 'dino-run';
export type PurgeCollapseStyle = 'ring' | 'sectors' | 'both';
export type MapBlockBehavior = 'static' | 'crumble' | 'moving' | 'falling';
export type EcosystemBiome = 'grid' | 'cyber-city' | 'apocalypse';
export type PacketWeatherState = 'clear' | 'patch-rain' | 'ddos-storm';
export type DaemonClass = 'data-runner' | 'garbage-collector' | 'firewall-guard' | 'crawler-guide' | 'cron-swarm';
export type DaemonState = 'IDLE' | 'DISPATCH' | 'EXECUTE' | 'SYNC';

export interface TrailSegmentPacket {
	id: string;
	ownerId: string;
	ownerName: string;
	color: string;
	scene: ViewMode;
	ax: number;
	ay: number;
	az: number;
	bx: number;
	by: number;
	bz: number;
	roll: number;
	height: number;
	maxAge: number;
}

export interface PurgeSyncPacket {
	sceneId: string;
	seed: number;
	variant: PurgeVariant;
	collapseStyle: PurgeCollapseStyle;
	endless: boolean;
	hardcore: boolean;
	startedAt: number;
}

export interface PurgeHudState {
	active: boolean;
	variant: PurgeVariant;
	collapseStyle: PurgeCollapseStyle;
	wave: number;
	elapsedSec: number;
	altitudeM: number;
	bestAltitudeM: number;
	safeRadius: number;
	voidY: number;
	endless: boolean;
	hardcore: boolean;
	warningText?: string;
	wallDistM?: number;
	distanceM?: number;
	activeMeteors?: number;
}

export interface WorldRulePacket {
	sceneId: string;
	fromName: string;
	preset?: WorldPresetId;
	patch?: Record<string, string | number | boolean>;
}

export interface BotSyncPacket {
	sceneId: string;
	fromName: string;
	action: 'spawn' | 'update' | 'remove' | 'clear';
	name?: string;
	faction?: BotFaction;
	kit?: SkillKitId;
	immortal?: boolean;
	autoTask?: boolean;
	ownerId?: string;
	x?: number;
	y?: number;
	z?: number;
	color?: string;
}

export interface GlobalCombatHudState {
	sceneId: string;
	combatActive: boolean;
	desynced: boolean;
	desyncTimer: number;
	lastKiller: string;
	parryActive: boolean;
	parryCooldownPct: number;
	score: number;
	deaths: number;
	combo: number;
	ruleTags: string[];
	botCount: number;
	purgeHud?: PurgeHudState;
	trailsActive?: boolean;
	trailLifeSec?: number;
	trailRemainingSec?: number | null;
	hoveredDaemonLabel?: string | null;
	weatherLabel?: string | null;
	weatherShielded?: boolean;
}

export interface RemoteCommandPacket {
	id: string;
	fromName: string;
	target: string;
	rawCommand: string;
}

export interface EntitySpawnPacket {
	sceneId: string;
	fromName: string;
	action: 'spawn' | 'clear';
	entityKind?: SpawnableEntityKind;
	x?: number;
	y?: number;
	z?: number;
	yaw?: number;
	color?: string;
}

export interface PlayerVitals {
	hp: number;
	maxHp: number;
	energy: number;
	maxEnergy: number;
	credits: number;
}

export interface PlayerBuffs {
	speedBoost: boolean;
	superJump: boolean;
	infiniteEnergy: boolean;
	vipConsole: boolean;
}

export interface AdminRoomCommand {
	action: 'gravity' | 'summon' | 'gift' | 'grant' | 'revoke' | 'say';
	fromName: string;
	target: string;
	value?: string;
	amount?: number;
	x?: number;
	y?: number;
	z?: number;
}

export interface RemotePeerState {
	id: string;
	name: string;
	color: string;
	scene: ViewMode;
	x: number;
	y: number;
	z: number;
	yaw: number;
	pitch: number;
	crouching: boolean;
	sprinting: boolean;
	hasDisc: boolean;
	parryActive: boolean;
	desynced: boolean;
	gliding?: boolean;
	vehicle?: VehicleKind;
	score: number;
	pingMs: number;
	lastSeen: number;
	activeMapId?: string;
	activeMapName?: string;
	activeMapMode?: string;
	activeMapObjects?: number;
	allowGuestBuild?: boolean;
}

export interface DiscThrowEvent {
	discId: string;
	ownerId: string;
	ownerColor: string;
	scene?: '3d' | 'arcade' | 'custom';
	px: number;
	py: number;
	pz: number;
	vx: number;
	vy: number;
	vz: number;
	sx: number;
	sy: number;
	sz: number;
	style: SwingStyle;
}

export interface LobbyDiscHudState {
	charging: boolean;
	chargeStyle: SwingStyle;
	chargePct: number;
	discReady: boolean;
}

export interface Arena3DHudState {
	score: number;
	deaths: number;
	combo: number;
	discReady: boolean;
	discReturning: boolean;
	parryCooldownPct: number;
	parryActive: boolean;
	charging: boolean;
	chargeStyle: SwingStyle;
	chargePct: number;
	desynced: boolean;
	desyncTimer: number;
	lastKiller: string;
	botActive: boolean;
	peerScores: Array<{ id: string; name: string; color: string; score: number; isSelf?: boolean }>;
	incomingParryPrompt: { active: boolean; screenX: number; screenY: number; dist: number } | null;
	unlockedIds: string[];
}

export interface ArcadeHudState {
	scorePlayer: number;
	scoreAi: number;
	rally: number;
	discSpeed: number;
	status: 'ready' | 'serving' | 'playing' | 'paused' | 'won' | 'lost';
	unlockedIds: string[];
	countdown: number;
}

export interface AimTarget {
	itemId: string;
	title: string;
	isVideo: boolean;
	face: string;
}

export interface PerfTelemetry {
	fps: number;
	frameMs: number;
	dpr: number;
	drawCalls: number;
	textures: number;
	rendererInfo: string;
}

export interface SocialLink {
	network: string;
	username: string;
	url: string;
}

export interface SkillGroup {
	label: string;
	details: string;
}

export interface Certificate {
	name: string;
	summary: string;
	url: string;
	image?: string;
}

export interface ProfileData {
	name: string;
	email: string;
	phone: string;
	website: string;
	photo: string;
	logo: string;
	social_networks: SocialLink[];
	headline: string;
	location: string;
	summary: string;
	about_markdown: string;
	skills: SkillGroup[];
	certificates: Certificate[];
}

export interface VideoRef {
	id: string;
	title: string;
	url: string;
}

export interface LinkRef {
	label: string;
	url: string;
}

export interface FacePayloads {
	front: string;
	right: string;
	left: string;
	back: string;
}

export interface CvItem {
	slug: string;
	id: string;
	type: ItemCategory;
	start_date: string;
	end_date: string;
	date: string;
	dateLabel: string;
	location: string;
	title: string;
	organization: string;
	summary: string;
	tags: string[];
	cover: string;
	images: string[];
	videos: VideoRef[];
	links: LinkRef[];
	accentColor: string;
	webVisible: boolean;
	markdown: string;
	faces: FacePayloads;
}

export interface LocaleBundle {
	profile: ProfileData;
	items: CvItem[];
}

export interface GeneratedContent {
	languages: string[];
	locales: Record<string, LocaleBundle>;
}

export interface PdfEntry {
	id: string;
	lang: string;
	label: string;
	filename: string;
	url: string;
	sizeBytes: number;
}
