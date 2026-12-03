export type ViewMode = 'portal' | '3d' | '2d';
export type TransitionDirection = 'idle' | 'to-2d' | 'to-3d';
export type ItemCategory = 'experience' | 'project' | 'education';
export type LangCode = 'en' | 'tr';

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
