import contentRaw from '$lib/generated/content.json';
import pdfsRaw from '$lib/generated/pdfs.json';
import type {
	CvItem,
	GeneratedContent,
	ItemCategory,
	LangCode,
	LocaleBundle,
	PdfEntry,
	TransitionDirection,
	ViewMode
} from '$lib/types';

const contentData = contentRaw as GeneratedContent;
const pdfsData = pdfsRaw as PdfEntry[];

export function detectWebGLSupport(): boolean {
	if (typeof window === 'undefined') return false;
	try {
		const canvas = document.createElement('canvas');
		return Boolean(
			window.WebGLRenderingContext &&
				(canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl'))
		);
	} catch {
		return false;
	}
}

function detectInitialLang(): LangCode {
	if (typeof window === 'undefined') return 'en';
	const stored = window.localStorage.getItem('cvauto_lang');
	if (stored === 'tr' || stored === 'en') return stored;
	const nav = (window.navigator.language || '').toLowerCase();
	return nav.startsWith('tr') ? 'tr' : 'en';
}

class AppState {
	mode = $state<ViewMode>('portal');
	transition = $state<TransitionDirection>('idle');
	lang = $state<LangCode>(detectInitialLang());
	categoryFilter = $state<'all' | ItemCategory>('all');
	searchQuery = $state<string>('');
	webglSupported = $state<boolean>(detectWebGLSupport());
	readerItemId = $state<string | null>(null);
	helpOpen = $state<boolean>(false);
	fpsLock = $state<boolean>(false);
	nearestItemId = $state<string | null>(null);
	isTouchDevice = $state<boolean>(false);
	pdfMenuOpen = $state<boolean>(false);

	constructor() {
		if (typeof window !== 'undefined') {
			this.isTouchDevice =
				'ontouchstart' in window || navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches;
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
		this.setLang(this.lang === 'tr' ? 'en' : 'tr');
	}

	getItemById(id: string | null): CvItem | null {
		if (!id) return null;
		return this.allItems.find((i) => i.id === id) ?? null;
	}

	openReader(id: string) {
		this.readerItemId = id;
		this.pdfMenuOpen = false;
	}

	closeReader() {
		this.readerItemId = null;
	}
}

export const appState = new AppState();
