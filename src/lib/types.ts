export type ViewMode = 'portal' | '3d' | '2d' | 'arcade';
export type TransitionDirection = 'idle' | 'to-2d' | 'to-3d';
export type ItemCategory = 'experience' | 'project' | 'education';
export type LangCode = 'en' | 'tr';
export type QualityLevel = 'auto' | 'low' | 'medium' | 'high';
export type GravityMode = 'normal' | 'low' | 'zero';
export type ThemePreset = 'cyan' | 'amber' | 'violet' | 'red' | 'emerald';
export type ArcadeDifficulty = 'easy' | 'normal' | 'pro';
export type ArcadeGameId = 'ricochet';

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
