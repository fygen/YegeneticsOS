import { base } from '$app/paths';
import DOMPurify from 'dompurify';
import { Marked, Renderer } from 'marked';

const YOUTUBE_REGEX =
	/(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^&\s]*&)*v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i;

export function withBase(relPath: string): string {
	if (!relPath) return '';
	if (/^(https?:|mailto:|tel:|data:|\/)/i.test(relPath)) return relPath;
	const cleanBase = base.endsWith('/') ? base.slice(0, -1) : base;
	return `${cleanBase}/${relPath.replace(/^\.\//, '')}`;
}

export function extractYouTubeId(url: string): string | null {
	const m = url.match(YOUTUBE_REGEX);
	return m ? m[1] : null;
}

function escapeAttr(val: string): string {
	return val
		.replace(/&/g, '&amp;')
		.replace(/"/g, '&quot;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

function buildYouTubeFacadeHtml(videoId: string, title: string): string {
	const safeId = escapeAttr(videoId);
	const safeTitle = escapeAttr(title || 'YouTube Video');
	const thumbUrl = `https://i.ytimg.com/vi/${safeId}/hqdefault.jpg`;
	return `
<div class="tron-yt-embed face-interactive" data-yt-id="${safeId}" data-yt-title="${safeTitle}" data-yt-state="facade">
	<div class="tron-yt-stage" data-yt-action="toggle" role="button" tabindex="0" aria-label="${safeTitle}">
		<img class="tron-yt-thumb" src="${thumbUrl}" alt="${safeTitle}" loading="lazy" />
		<div class="tron-yt-play-overlay">
			<div class="tron-yt-play-badge">▶</div>
			<span>${safeTitle}</span>
		</div>
	</div>
	<div class="tron-yt-bar">
		<span class="tron-yt-label">▶ ${safeTitle}</span>
		<div class="tron-yt-actions">
			<button type="button" class="tron-yt-btn" data-yt-action="toggle">▶ / ❚❚</button>
			<button type="button" class="tron-yt-btn" data-yt-action="fullscreen">⛶</button>
		</div>
	</div>
</div>`;
}

const renderer = new Renderer();

renderer.link = function ({ href, title, text }) {
	const safeHref = href || '';
	const ytId = extractYouTubeId(safeHref);
	if (ytId) {
		return buildYouTubeFacadeHtml(ytId, text || title || 'YouTube Video');
	}
	const resolved = withBase(safeHref);
	const titleAttr = title ? ` title="${escapeAttr(title)}"` : '';
	const external = /^https?:/i.test(resolved) ? ' target="_blank" rel="noopener noreferrer"' : '';
	return `<a href="${escapeAttr(resolved)}"${titleAttr}${external}>${text}</a>`;
};

renderer.image = function ({ href, title, text }) {
	const resolved = withBase(href || '');
	const titleAttr = title ? ` title="${escapeAttr(title)}"` : '';
	return `<img src="${escapeAttr(resolved)}" alt="${escapeAttr(text || '')}"${titleAttr} loading="lazy" />`;
};

const markedInstance = new Marked({
	gfm: true,
	breaks: true,
	renderer
});

export function renderMarkdown(md: string): string {
	if (!md) return '';
	const rawHtml = markedInstance.parse(md) as string;
	return DOMPurify.sanitize(rawHtml, {
		ADD_TAGS: ['iframe', 'button'],
		ADD_ATTR: [
			'data-yt-id',
			'data-yt-title',
			'data-yt-state',
			'data-yt-action',
			'target',
			'rel',
			'loading',
			'type',
			'tabindex',
			'role',
			'aria-label'
		]
	});
}

/**
 * Delegated click/tap handler for inline `.tron-yt-embed` facades inside rendered Markdown
 * (used inside 3D CSS3D walls as well as FullscreenReader and 2D bodies).
 */
export function handleEmbeddedYouTubeAction(event: Event): boolean {
	const target = event.target as HTMLElement | null;
	if (!target) return false;
	const actionEl = target.closest('[data-yt-action]') as HTMLElement | null;
	if (!actionEl) return false;
	const embed = actionEl.closest('.tron-yt-embed') as HTMLElement | null;
	if (!embed) return false;

	event.stopPropagation();
	const action = actionEl.dataset.ytAction;
	const videoId = embed.dataset.ytId || '';
	const stage = embed.querySelector('.tron-yt-stage') as HTMLElement | null;
	if (!videoId || !stage) return false;

	if (action === 'fullscreen') {
		const req =
			embed.requestFullscreen ||
			(embed as any).webkitRequestFullscreen ||
			(embed as any).mozRequestFullScreen;
		if (document.fullscreenElement === embed) {
			document.exitFullscreen?.();
		} else if (req) {
			Promise.resolve(req.call(embed)).catch(() => {
				embed.classList.toggle('tron-yt-expanded');
			});
		} else {
			embed.classList.toggle('tron-yt-expanded');
		}
		return true;
	}

	if (action === 'toggle') {
		const state = embed.dataset.ytState || 'facade';
		if (state === 'facade') {
			const iframe = document.createElement('iframe');
			iframe.src = `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&enablejsapi=1&playsinline=1&rel=0`;
			iframe.title = embed.dataset.ytTitle || 'YouTube Video';
			iframe.allow =
				'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen';
			iframe.allowFullscreen = true;
			stage.innerHTML = '';
			stage.appendChild(iframe);
			embed.dataset.ytState = 'playing';
		} else if (state === 'playing') {
			const iframe = stage.querySelector('iframe');
			iframe?.contentWindow?.postMessage(
				JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }),
				'*'
			);
			embed.dataset.ytState = 'paused';
		} else {
			const iframe = stage.querySelector('iframe');
			iframe?.contentWindow?.postMessage(
				JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
				'*'
			);
			embed.dataset.ytState = 'playing';
		}
		return true;
	}
	return false;
}
