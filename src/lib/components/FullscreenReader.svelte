<script lang="ts">
	import { X, ChevronLeft, ChevronRight, ExternalLink, Calendar, MapPin, Building2, FileDown } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { handleEmbeddedYouTubeAction, renderMarkdown, withBase } from '$lib/utils/markdown';
	import YouTubePlayer from './YouTubePlayer.svelte';

	const items = $derived(appState.allItems);
	const profile = $derived(appState.localeBundle.profile);
	const isAbout = $derived(appState.readerItemId === '__about__');
	const currentItem = $derived(appState.getItemById(appState.readerItemId));
	const currentIndex = $derived(currentItem ? items.findIndex((i) => i.id === currentItem.id) : -1);

	let zoomedImage = $state<string | null>(null);

	function navigate(delta: number) {
		if (currentIndex < 0 || items.length === 0) return;
		const nextIdx = (currentIndex + delta + items.length) % items.length;
		appState.readerItemId = items[nextIdx].id;
		appState.readerAutoVideo = false;
	}

	function handleBodyClick(e: MouseEvent) {
		if (handleEmbeddedYouTubeAction(e)) return;
		const target = e.target as HTMLElement | null;
		if (target && target.tagName === 'IMG') {
			const img = target as HTMLImageElement;
			if (!img.classList.contains('yg-yt-thumb')) {
				zoomedImage = img.src;
			}
		}
	}

	$effect(() => {
		if (!appState.readerItemId) {
			zoomedImage = null;
			return;
		}
		const onKey = (e: KeyboardEvent) => {
			const activeTag = document.activeElement?.tagName;
			if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

			if (e.key === 'Escape') {
				if (zoomedImage) {
					zoomedImage = null;
				} else {
					appState.closeReader(false);
				}
			} else if (e.code === 'KeyE' || e.key.toLowerCase() === 'e') {
				e.preventDefault();
				e.stopPropagation();
				if (zoomedImage) {
					zoomedImage = null;
				} else {
					appState.closeReader(true);
				}
			} else if (!isAbout && e.key === 'ArrowLeft') {
				navigate(-1);
			} else if (!isAbout && e.key === 'ArrowRight') {
				navigate(1);
			}
		};
		window.addEventListener('keydown', onKey, true);
		return () => window.removeEventListener('keydown', onKey, true);
	});

	function accentFor(type: string, custom?: string): string {
		if (custom) return custom;
		if (type === 'project') return '#ff9e00';
		if (type === 'education') return '#b44cff';
		return '#00f0ff';
	}
</script>

{#if isAbout}
	<div
		class="reader-backdrop"
		role="dialog"
		aria-modal="true"
		aria-label={profile.name}
		tabindex="-1"
		onclick={(e) => {
			if (e.target === e.currentTarget) appState.closeReader(false);
		}}
		onkeydown={(e) => {
			if (e.key === 'Escape') appState.closeReader(false);
		}}
	>
		<article class="reader-modal" style="--accent: #e0fbff">
			<header class="reader-head">
				<div class="meta-top">
					<span class="cat-badge">{t('hud.aboutMonolith', appState.lang)}</span>
					<span class="meta-chip"><MapPin size={13} /> {profile.location}</span>
				</div>
				<div class="title-row">
					<h2>{profile.name} — {t('reader.aboutTitle', appState.lang)}</h2>
					<button type="button" class="close-btn" onclick={() => appState.closeReader(false)}>
						<X size={16} />
						<span>{t('reader.close', appState.lang)}</span>
					</button>
				</div>
			</header>

			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="reader-scroll" onclick={handleBodyClick}>
				<div class="about-hero">
					{#if profile.photo}
						<img class="about-avatar" src={withBase(profile.photo)} alt={profile.name} />
					{/if}
					<div>
						<p class="lead-summary">{profile.summary}</p>
					</div>
				</div>

				<section class="yg-md md-section">
					{@html renderMarkdown(profile.about_markdown)}
				</section>

				<section>
					<h3>{t('timeline2d.skillsTitle', appState.lang)}</h3>
					<div class="about-skills">
						{#each profile.skills as sk}
							<div class="about-skill-card">
								<strong>{sk.label}</strong>
								<span>{sk.details}</span>
							</div>
						{/each}
					</div>
				</section>

				<section>
					<h3>{t('timeline2d.atsTitle', appState.lang)}</h3>
					<div class="links-wrap">
						{#each appState.pdfsForCurrentLang as pdf}
							<a href={withBase(pdf.url)} target="_blank" rel="noopener noreferrer" class="ext-link">
								<FileDown size={14} />
								<span>{pdf.label} (.pdf)</span>
							</a>
						{/each}
					</div>
				</section>
			</div>
		</article>
	</div>
{:else if currentItem}
	{@const accent = accentFor(currentItem.type, currentItem.accentColor)}
	<div
		class="reader-backdrop"
		role="dialog"
		aria-modal="true"
		aria-label={currentItem.title}
		tabindex="-1"
		onclick={(e) => {
			if (e.target === e.currentTarget) appState.closeReader(false);
		}}
		onkeydown={(e) => {
			if (e.key === 'Escape') appState.closeReader(false);
		}}
	>
		<article class="reader-modal" style={`--accent: ${accent}`}>
			<header class="reader-head">
				<div class="meta-top">
					<span class="cat-badge">{t(`categories.${currentItem.type}`, appState.lang)}</span>
					<span class="meta-chip"><Calendar size={13} /> {currentItem.dateLabel}</span>
					{#if currentItem.organization}
						<span class="meta-chip"><Building2 size={13} /> {currentItem.organization}</span>
					{/if}
					{#if currentItem.location}
						<span class="meta-chip"><MapPin size={13} /> {currentItem.location}</span>
					{/if}
				</div>
				<div class="title-row">
					<h2>{currentItem.title}</h2>
					<button type="button" class="close-btn" onclick={() => appState.closeReader(false)}>
						<X size={16} />
						<span>{t('reader.close', appState.lang)}</span>
					</button>
				</div>
			</header>

			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="reader-scroll" onclick={handleBodyClick}>
				{#if currentItem.summary}
					<p class="lead-summary">{currentItem.summary}</p>
				{/if}

				{#if currentItem.videos.length > 0}
					<section class="media-section">
						<h3>{t('reader.videos', appState.lang)}</h3>
						<div class="video-grid">
							{#each currentItem.videos as vid, vIdx}
								<YouTubePlayer
									videoId={vid.id}
									title={vid.title}
									autoStart={appState.readerAutoVideo && vIdx === 0}
								/>
							{/each}
						</div>
					</section>
				{/if}

				<section class="yg-md md-section">
					{@html renderMarkdown(currentItem.markdown)}
				</section>

				{#if currentItem.tags.length > 0}
					<section class="tags-section">
						<h3>{t('reader.tech', appState.lang)}</h3>
						<div class="tags-wrap">
							{#each currentItem.tags as tag}
								<span class="tag-pill">{tag}</span>
							{/each}
						</div>
					</section>
				{/if}

				{#if currentItem.links.length > 0}
					<section class="links-section">
						<h3>{t('reader.links', appState.lang)}</h3>
						<div class="links-wrap">
							{#each currentItem.links as link}
								<a href={withBase(link.url)} target="_blank" rel="noopener noreferrer" class="ext-link">
									<span>{link.label}</span>
									<ExternalLink size={13} />
								</a>
							{/each}
						</div>
					</section>
				{/if}
			</div>

			<footer class="reader-foot">
				<button type="button" class="nav-step" onclick={() => navigate(-1)}>
					<ChevronLeft size={16} />
					<span>{t('reader.prev', appState.lang)}</span>
				</button>
				<span class="counter">{currentIndex + 1} / {items.length}</span>
				<button type="button" class="nav-step" onclick={() => navigate(1)}>
					<span>{t('reader.next', appState.lang)}</span>
					<ChevronRight size={16} />
				</button>
			</footer>
		</article>
	</div>
{/if}

{#if zoomedImage}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="lightbox" onclick={() => (zoomedImage = null)}>
		<img src={zoomedImage} alt="Zoomed preview" />
	</div>
{/if}

<style>
	.reader-backdrop {
		position: fixed;
		inset: 0;
		z-index: 850;
		background: rgba(0, 0, 0, 0.88);
		backdrop-filter: blur(8px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}

	.reader-modal {
		width: min(920px, 100%);
		height: min(90dvh, 920px);
		display: flex;
		flex-direction: column;
		background: rgba(2, 9, 16, 0.98);
		border: 1.5px solid var(--accent, #00f0ff);
		border-radius: 14px;
		box-shadow: 0 0 42px color-mix(in srgb, var(--accent, #00f0ff) 32%, transparent);
		overflow: hidden;
	}

	.reader-head {
		padding: 16px 20px;
		border-bottom: 1px solid rgba(0, 240, 255, 0.22);
		background: rgba(0, 14, 24, 0.95);
	}

	.meta-top {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
		margin-bottom: 8px;
	}

	.cat-badge {
		font-family: var(--font-mono);
		font-size: 0.72rem;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		padding: 2px 8px;
		border-radius: 4px;
		background: color-mix(in srgb, var(--accent, #00f0ff) 20%, transparent);
		border: 1px solid var(--accent, #00f0ff);
		color: #fff;
	}

	.meta-chip {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: var(--text-muted);
	}

	.title-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
	}

	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: clamp(1.1rem, 2.4vw, 1.5rem);
		color: #fff;
	}

	.close-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		background: rgba(255, 255, 255, 0.08);
		border: 1px solid rgba(0, 240, 255, 0.45);
		color: var(--neon-ice);
		border-radius: 7px;
		padding: 6px 12px;
		font-family: var(--font-mono);
		font-size: 0.76rem;
		cursor: pointer;
	}

	.reader-scroll {
		flex: 1;
		overflow-y: auto;
		padding: 20px 24px;
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	.about-hero {
		display: flex;
		gap: 16px;
		align-items: center;
		flex-wrap: wrap;
	}

	.about-avatar {
		width: 108px;
		height: 108px;
		object-fit: cover;
		border-radius: 12px;
		border: 2px solid var(--neon-cyan);
	}

	.about-skills {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: 10px;
	}

	.about-skill-card {
		background: rgba(0, 16, 28, 0.75);
		border: 1px solid rgba(0, 240, 255, 0.25);
		border-radius: 8px;
		padding: 10px;
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 0.84rem;
	}

	.about-skill-card strong {
		color: var(--neon-cyan);
		font-family: var(--font-mono);
		font-size: 0.78rem;
	}

	.lead-summary {
		margin: 0;
		padding: 12px 14px;
		border-left: 3px solid var(--accent, #00f0ff);
		background: rgba(0, 240, 255, 0.06);
		border-radius: 0 8px 8px 0;
		font-size: 0.96rem;
		line-height: 1.55;
		color: var(--neon-ice);
	}

	h3 {
		margin: 0 0 10px;
		font-family: var(--font-display);
		font-size: 0.95rem;
		letter-spacing: 0.06em;
		color: var(--accent, #00f0ff);
	}

	.video-grid {
		display: grid;
		gap: 14px;
	}

	.tags-wrap,
	.links-wrap {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.tag-pill {
		font-family: var(--font-mono);
		font-size: 0.76rem;
		padding: 4px 10px;
		border-radius: 999px;
		border: 1px solid rgba(0, 240, 255, 0.35);
		background: rgba(0, 240, 255, 0.08);
		color: var(--neon-ice);
	}

	.ext-link {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-family: var(--font-mono);
		font-size: 0.8rem;
		color: var(--neon-cyan);
		text-decoration: none;
		padding: 6px 12px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.4);
		background: rgba(0, 240, 255, 0.08);
	}

	.reader-foot {
		padding: 12px 20px;
		border-top: 1px solid rgba(0, 240, 255, 0.22);
		display: flex;
		align-items: center;
		justify-content: space-between;
		background: rgba(0, 12, 22, 0.95);
	}

	.nav-step {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		background: rgba(0, 240, 255, 0.12);
		border: 1px solid rgba(0, 240, 255, 0.45);
		color: var(--neon-ice);
		border-radius: 7px;
		padding: 7px 14px;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		cursor: pointer;
	}

	.counter {
		font-family: var(--font-mono);
		font-size: 0.8rem;
		color: var(--text-muted);
	}

	.lightbox {
		position: fixed;
		inset: 0;
		z-index: 990;
		background: rgba(0, 0, 0, 0.94);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 20px;
		cursor: zoom-out;
	}

	.lightbox img {
		max-width: 95vw;
		max-height: 92vh;
		border-radius: 8px;
		border: 1px solid var(--neon-cyan);
	}
</style>
