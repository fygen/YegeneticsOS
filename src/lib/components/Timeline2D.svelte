<script lang="ts">
	import { Search, Maximize2, FileDown, ExternalLink, Calendar, MapPin, Building2, ChevronDown, ChevronUp } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { handleEmbeddedYouTubeAction, renderMarkdown, withBase } from '$lib/utils/markdown';
	import type { ItemCategory } from '$lib/types';
	import YouTubePlayer from './YouTubePlayer.svelte';

	interface Props {
		enteringFrom3d?: boolean;
		exitingTo3d?: boolean;
	}

	let { enteringFrom3d = false, exitingTo3d = false }: Props = $props();

	let expandedCards = $state<Record<string, boolean>>({});
	const profile = $derived(appState.localeBundle.profile);
	const items = $derived(appState.filteredItems);

	const categories: Array<'all' | ItemCategory> = ['all', 'experience', 'project', 'education'];

	function accentFor(type: string, custom?: string): string {
		if (custom) return custom;
		if (type === 'project') return '#ff9e00';
		if (type === 'education') return '#b44cff';
		return '#00f0ff';
	}

	function toggleExpand(id: string) {
		expandedCards[id] = !expandedCards[id];
	}
</script>

<div
	class="timeline-shell"
	class:morph-in={enteringFrom3d}
	class:morph-out={exitingTo3d}
>
	<div class="circuit-bg"></div>

	<div class="timeline-container">
		<!-- Hero / Profile Monolith Card -->
		<section class="hero-card">
			<div class="hero-top">
				{#if profile.photo}
					<img class="hero-avatar" src={withBase(profile.photo)} alt={profile.name} />
				{/if}
				<div class="hero-meta">
					<span class="hero-tag">{t('hud.aboutMonolith', appState.lang)}</span>
					<h1>{profile.name}</h1>
					<p class="hero-headline">{profile.headline}</p>
					<p class="hero-location"><MapPin size={14} /> {profile.location}</p>
					<p class="hero-summary">{profile.summary}</p>
					<div class="hero-socials">
						{#each profile.social_networks as soc}
							<a href={withBase(soc.url)} target="_blank" rel="noopener noreferrer" class="social-pill">
								<span>{soc.network}</span>
								<ExternalLink size={12} />
							</a>
						{/each}
					</div>
				</div>
			</div>

			<!-- Skills Grid -->
			<div class="skills-block">
				<h2>{t('timeline2d.skillsTitle', appState.lang)}</h2>
				<div class="skills-grid">
					{#each profile.skills as sk}
						<div class="skill-card">
							<strong>{sk.label}</strong>
							<span>{sk.details}</span>
						</div>
					{/each}
				</div>
			</div>

			<!-- ATS RenderCV PDF Bar -->
			{#if appState.pdfsForCurrentLang.length > 0}
				<div class="ats-bar">
					<span class="ats-title"><FileDown size={15} /> {t('timeline2d.atsTitle', appState.lang)}:</span>
					<div class="ats-buttons">
						{#each appState.pdfsForCurrentLang as pdf}
							<a href={withBase(pdf.url)} target="_blank" rel="noopener noreferrer" class="ats-btn">
								{pdf.label} (.pdf)
							</a>
						{/each}
					</div>
				</div>
			{/if}
		</section>

		<!-- Filter & Search Bar -->
		<div class="filter-bar">
			<div class="cat-tabs" role="tablist">
				{#each categories as cat}
					<button
						type="button"
						role="tab"
						aria-selected={appState.categoryFilter === cat}
						class="cat-tab"
						class:active={appState.categoryFilter === cat}
						onclick={() => (appState.categoryFilter = cat)}
					>
						{t(`categories.${cat}`, appState.lang)}
					</button>
				{/each}
			</div>

			<div class="search-and-order">
				<span class="order-note">{t('timeline2d.orderNote', appState.lang)}</span>
				<label class="search-box">
					<Search size={15} />
					<input
						type="search"
						bind:value={appState.searchQuery}
						placeholder={t('timeline2d.searchPlaceholder', appState.lang)}
					/>
				</label>
			</div>
		</div>

		<!-- Zigzag Circuit Timeline -->
		{#if items.length === 0}
			<div class="empty-state">{t('timeline2d.empty', appState.lang)}</div>
		{:else}
			<div class="circuit-timeline">
				<div class="spine-line" aria-hidden="true"></div>

				{#each items as item, idx (item.id)}
					{@const side = idx % 2 === 0 ? 'right' : 'left'}
					{@const accent = accentFor(item.type, item.accentColor)}
					<article
						class={`timeline-row ${side}`}
						style={`--accent: ${accent}; --stagger: ${Math.min(idx, 10) * 35}ms`}
					>
						<div class="node-marker">
							<span class="node-dot"></span>
							<span class="node-date">{item.dateLabel}</span>
						</div>

						<div class="circuit-card">
							<header class="card-head">
								<div class="card-badges">
									<span class="type-pill">{t(`categories.${item.type}`, appState.lang)}</span>
									<span class="date-pill"><Calendar size={12} /> {item.dateLabel}</span>
								</div>
								<h3>{item.title}</h3>
								<div class="org-row">
									{#if item.organization}
										<span><Building2 size={13} /> {item.organization}</span>
									{/if}
									{#if item.location}
										<span><MapPin size={13} /> {item.location}</span>
									{/if}
								</div>
							</header>

							{#if item.cover}
								<img class="card-cover" src={withBase(item.cover)} alt={item.title} loading="lazy" />
							{/if}

							<p class="card-summary">{item.summary}</p>

							{#if item.videos.length > 0}
								<div class="card-videos">
									{#each item.videos as vid}
										<YouTubePlayer videoId={vid.id} title={vid.title} />
									{/each}
								</div>
							{/if}

							{#if expandedCards[item.id]}
								<!-- svelte-ignore a11y_click_events_have_key_events -->
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<div class="card-details tron-md" onclick={handleEmbeddedYouTubeAction}>
									{@html renderMarkdown(item.markdown)}
								</div>
							{/if}

							{#if item.tags.length > 0}
								<div class="card-tags">
									{#each item.tags as tag}
										<span class="tag-chip">{tag}</span>
									{/each}
								</div>
							{/if}

							<footer class="card-foot">
								<button type="button" class="foot-btn" onclick={() => toggleExpand(item.id)}>
									{#if expandedCards[item.id]}
										<ChevronUp size={15} />
									{:else}
										<ChevronDown size={15} />
									{/if}
									<span>{t('timeline2d.details', appState.lang)}</span>
								</button>

								<button type="button" class="foot-btn primary" onclick={() => appState.openReader(item.id)}>
									<Maximize2 size={14} />
									<span>{t('timeline2d.readFullscreen', appState.lang)}</span>
								</button>
							</footer>
						</div>
					</article>
				{/each}
			</div>
		{/if}

		<!-- Certificates Footer -->
		{#if profile.certificates.length > 0}
			<section class="certs-section">
				<h2>{t('timeline2d.certsTitle', appState.lang)}</h2>
				<div class="certs-grid">
					{#each profile.certificates as cert}
						<a href={withBase(cert.url)} target="_blank" rel="noopener noreferrer" class="cert-card">
							{#if cert.image}
								<img src={withBase(cert.image)} alt={cert.name} loading="lazy" />
							{/if}
							<div>
								<strong>{cert.name}</strong>
								<span>{cert.summary}</span>
							</div>
						</a>
					{/each}
				</div>
			</section>
		{/if}
	</div>
</div>

<style>
	.timeline-shell {
		position: relative;
		min-height: 100vh;
		width: 100%;
		background: #000;
		padding: 76px 16px 64px;
		overflow-x: hidden;
		perspective: 1200px;
	}

	.circuit-bg {
		position: fixed;
		inset: 0;
		background-image:
			linear-gradient(to right, rgba(0, 240, 255, 0.05) 1px, transparent 1px),
			linear-gradient(to bottom, rgba(0, 240, 255, 0.05) 1px, transparent 1px);
		background-size: 56px 56px;
		pointer-events: none;
		z-index: 0;
	}

	.timeline-container {
		position: relative;
		z-index: 2;
		width: min(1160px, 100%);
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 24px;
	}

	/* 3D <-> 2D Spatial Morph Animations */
	.morph-in .hero-card,
	.morph-in .timeline-row {
		animation: morphInto2D 0.62s cubic-bezier(0.22, 1, 0.36, 1) backwards;
		animation-delay: var(--stagger, 0ms);
	}

	.morph-out .timeline-container {
		transform: rotateX(18deg) scale(0.92) translateY(-28px);
		opacity: 0;
		transition: transform 0.52s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.48s ease;
	}

	@keyframes morphInto2D {
		from {
			opacity: 0;
			transform: rotateX(22deg) translateY(36px) scale(0.93);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}

	.hero-card {
		background: rgba(3, 10, 18, 0.92);
		border: 1.5px solid rgba(0, 240, 255, 0.55);
		border-radius: 14px;
		padding: 24px;
		box-shadow: 0 0 34px rgba(0, 240, 255, 0.14);
		display: flex;
		flex-direction: column;
		gap: 20px;
	}

	.hero-top {
		display: flex;
		gap: 22px;
		align-items: flex-start;
		flex-wrap: wrap;
	}

	.hero-avatar {
		width: 132px;
		height: 132px;
		object-fit: cover;
		border-radius: 12px;
		border: 2px solid var(--neon-cyan);
		box-shadow: 0 0 22px rgba(0, 240, 255, 0.3);
	}

	.hero-meta {
		flex: 1;
		min-width: 240px;
	}

	.hero-tag {
		display: inline-block;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		letter-spacing: 0.12em;
		color: var(--neon-cyan);
		border: 1px solid rgba(0, 240, 255, 0.45);
		padding: 2px 8px;
		border-radius: 4px;
		margin-bottom: 8px;
	}

	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: clamp(1.5rem, 3vw, 2.2rem);
		color: #fff;
	}

	.hero-headline {
		margin: 6px 0 4px;
		color: var(--neon-cyan);
		font-weight: 600;
	}

	.hero-location {
		margin: 0 0 10px;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: 0.85rem;
		color: var(--text-muted);
	}

	.hero-summary {
		margin: 0 0 14px;
		line-height: 1.6;
		color: var(--text-primary);
		font-size: 0.94rem;
	}

	.hero-socials {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.social-pill {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 5px 11px;
		border-radius: 999px;
		border: 1px solid rgba(0, 240, 255, 0.45);
		background: rgba(0, 240, 255, 0.08);
		color: var(--neon-ice);
		text-decoration: none;
		font-family: var(--font-mono);
		font-size: 0.76rem;
	}

	.skills-block h2,
	.certs-section h2 {
		margin: 0 0 12px;
		font-family: var(--font-display);
		font-size: 1.05rem;
		color: var(--neon-ice);
		letter-spacing: 0.06em;
	}

	.skills-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: 10px;
	}

	.skill-card {
		background: rgba(0, 16, 28, 0.75);
		border: 1px solid rgba(0, 240, 255, 0.25);
		border-radius: 8px;
		padding: 10px 12px;
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 0.84rem;
	}

	.skill-card strong {
		color: var(--neon-cyan);
		font-family: var(--font-mono);
		font-size: 0.78rem;
	}

	.skill-card span {
		color: var(--text-muted);
		line-height: 1.45;
	}

	.ats-bar {
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
		padding-top: 14px;
		border-top: 1px solid rgba(0, 240, 255, 0.2);
	}

	.ats-title {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-family: var(--font-mono);
		font-size: 0.8rem;
		color: var(--neon-amber);
	}

	.ats-buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.ats-btn {
		padding: 6px 12px;
		border-radius: 6px;
		border: 1px solid rgba(255, 158, 0, 0.6);
		background: rgba(255, 158, 0, 0.12);
		color: #ffd38a;
		text-decoration: none;
		font-family: var(--font-mono);
		font-size: 0.76rem;
	}

	.ats-btn:hover {
		background: rgba(255, 158, 0, 0.24);
	}

	/* Filter Bar */
	.filter-bar {
		position: sticky;
		top: 62px;
		z-index: 40;
		background: rgba(2, 8, 16, 0.94);
		border: 1px solid rgba(0, 240, 255, 0.35);
		border-radius: 10px;
		padding: 10px 14px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
		backdrop-filter: blur(8px);
	}

	.cat-tabs {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}

	.cat-tab {
		padding: 6px 12px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.3);
		background: transparent;
		color: var(--text-muted);
		font-family: var(--font-mono);
		font-size: 0.78rem;
		cursor: pointer;
	}

	.cat-tab.active {
		background: rgba(0, 240, 255, 0.18);
		border-color: var(--neon-cyan);
		color: #fff;
		box-shadow: 0 0 12px rgba(0, 240, 255, 0.3);
	}

	.search-and-order {
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}

	.order-note {
		font-family: var(--font-mono);
		font-size: 0.74rem;
		color: var(--neon-cyan);
	}

	.search-box {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 10px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.35);
		background: rgba(0, 14, 24, 0.8);
		color: var(--neon-cyan);
	}

	.search-box input {
		background: transparent;
		border: none;
		outline: none;
		color: #fff;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		min-width: 190px;
	}

	/* Circuit Timeline */
	.circuit-timeline {
		position: relative;
		padding: 12px 0;
		display: flex;
		flex-direction: column;
		gap: 28px;
	}

	.spine-line {
		position: absolute;
		left: 50%;
		top: 0;
		bottom: 0;
		width: 3px;
		transform: translateX(-50%);
		background: linear-gradient(180deg, #00f0ff, #ff9e00 50%, #b44cff);
		box-shadow: 0 0 18px rgba(0, 240, 255, 0.75);
	}

	.timeline-row {
		position: relative;
		width: 50%;
		padding: 0 34px;
	}

	.timeline-row.right {
		align-self: flex-end;
	}

	.timeline-row.left {
		align-self: flex-start;
	}

	.node-marker {
		position: absolute;
		top: 18px;
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.timeline-row.right .node-marker {
		left: -10px;
	}

	.timeline-row.left .node-marker {
		right: -10px;
		flex-direction: row-reverse;
	}

	.node-dot {
		width: 20px;
		height: 20px;
		border-radius: 50%;
		background: #000;
		border: 3px solid var(--accent, #00f0ff);
		box-shadow: 0 0 16px var(--accent, #00f0ff);
		flex-shrink: 0;
	}

	.node-date {
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: var(--accent, #00f0ff);
		background: rgba(0, 10, 18, 0.92);
		border: 1px solid var(--accent, #00f0ff);
		padding: 2px 8px;
		border-radius: 4px;
		white-space: nowrap;
		display: none;
	}

	.circuit-card {
		background: rgba(3, 10, 18, 0.94);
		border: 1.5px solid var(--accent, #00f0ff);
		border-radius: 12px;
		padding: 18px;
		box-shadow: 0 0 24px color-mix(in srgb, var(--accent, #00f0ff) 18%, transparent);
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.card-badges {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
		margin-bottom: 6px;
	}

	.type-pill {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		padding: 2px 8px;
		border-radius: 4px;
		background: color-mix(in srgb, var(--accent, #00f0ff) 18%, transparent);
		border: 1px solid var(--accent, #00f0ff);
		color: #fff;
	}

	.date-pill {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-family: var(--font-mono);
		font-size: 0.76rem;
		color: var(--accent, #00f0ff);
	}

	.circuit-card h3 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.15rem;
		color: #fff;
	}

	.org-row {
		margin-top: 4px;
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		font-size: 0.84rem;
		color: var(--text-muted);
	}

	.org-row span {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}

	.card-cover {
		width: 100%;
		max-height: 220px;
		object-fit: cover;
		border-radius: 8px;
		border: 1px solid color-mix(in srgb, var(--accent, #00f0ff) 40%, transparent);
	}

	.card-summary {
		margin: 0;
		font-size: 0.92rem;
		line-height: 1.55;
		color: #d6ecf8;
	}

	.card-videos {
		display: grid;
		gap: 10px;
	}

	.card-details {
		border-top: 1px solid rgba(0, 240, 255, 0.2);
		padding-top: 12px;
		max-height: 360px;
		overflow-y: auto;
	}

	.card-tags {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.tag-chip {
		font-family: var(--font-mono);
		font-size: 0.72rem;
		padding: 3px 8px;
		border-radius: 999px;
		background: rgba(0, 240, 255, 0.08);
		border: 1px solid rgba(0, 240, 255, 0.3);
		color: var(--neon-ice);
	}

	.card-foot {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
		padding-top: 8px;
		border-top: 1px solid rgba(0, 240, 255, 0.16);
	}

	.foot-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 7px 12px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.4);
		background: rgba(0, 20, 34, 0.7);
		color: var(--neon-ice);
		font-family: var(--font-mono);
		font-size: 0.75rem;
		cursor: pointer;
	}

	.foot-btn.primary {
		border-color: var(--accent, #00f0ff);
		background: color-mix(in srgb, var(--accent, #00f0ff) 18%, transparent);
		color: #fff;
	}

	@media (max-width: 860px) {
		.spine-line {
			left: 14px;
			transform: none;
		}
		.timeline-row,
		.timeline-row.left,
		.timeline-row.right {
			width: 100%;
			align-self: stretch;
			padding: 0 0 0 38px;
		}
		.timeline-row.right .node-marker,
		.timeline-row.left .node-marker {
			left: 4px;
			right: auto;
			flex-direction: row;
		}
	}

	/* Certificates */
	.certs-section {
		background: rgba(3, 10, 18, 0.9);
		border: 1px solid rgba(0, 240, 255, 0.35);
		border-radius: 12px;
		padding: 20px;
	}

	.certs-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
		gap: 12px;
	}

	.cert-card {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px;
		border-radius: 8px;
		border: 1px solid rgba(0, 240, 255, 0.28);
		background: rgba(0, 14, 24, 0.75);
		color: var(--text-primary);
		text-decoration: none;
	}

	.cert-card img {
		width: 48px;
		height: 48px;
		object-fit: cover;
		border-radius: 6px;
	}

	.cert-card strong {
		display: block;
		font-size: 0.85rem;
		color: var(--neon-cyan);
	}

	.cert-card span {
		font-size: 0.76rem;
		color: var(--text-muted);
	}

	.empty-state {
		padding: 40px;
		text-align: center;
		border: 1px dashed rgba(0, 240, 255, 0.35);
		border-radius: 10px;
		font-family: var(--font-mono);
		color: var(--text-muted);
	}
</style>
