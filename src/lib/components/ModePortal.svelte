<script lang="ts">
	import { Box, GitBranch, FileDown, Globe, AlertTriangle, Download, Gamepad2, RefreshCw } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { withBase } from '$lib/utils/markdown';

	interface Props {
		onSelectMode: (target: '3d' | '2d' | 'arcade') => void;
	}

	let { onSelectMode }: Props = $props();
	const profile = $derived(appState.localeBundle.profile);
	const showInstall = $derived(
		!appState.isStandalone && (appState.canInstallPwa || appState.isIosBrowser)
	);

	function handleRetryWebGL() {
		const ok = appState.recheckWebGL();
		if (ok) {
			appState.showToast(t('portal.webglRecovered', appState.lang), 2200);
		}
	}

	function handleSelect(target: '3d' | '2d' | 'arcade') {
		if ((target === '3d' || target === 'arcade') && !appState.webglSupported) {
			appState.recheckWebGL();
		}
		onSelectMode(target);
	}
</script>

<section class="portal-shell">
	<div class="portal-grid-bg"></div>

	<div class="portal-card-wrap">
		<header class="portal-header">
			<div class="brand-row">
				{#if profile.logo}
					<img class="brand-logo" src={withBase(profile.logo)} alt={profile.name} />
				{/if}
				<div>
					<p class="eyebrow">{t('portal.subtitle', appState.lang)}</p>
					<h1>{profile.name}</h1>
					<p class="headline">{profile.headline}</p>
				</div>
			</div>

			<button type="button" class="lang-pill" onclick={() => appState.toggleLang()}>
				<Globe size={15} />
				<span>{appState.lang.toUpperCase()}</span>
			</button>
		</header>

		{#if !appState.webglSupported}
			<div class="webgl-warn">
				<AlertTriangle size={18} />
				<div class="webgl-warn-body">
					<span class="webgl-warn-title">{t('portal.webglMissing', appState.lang)}</span>
					{#if appState.webglDiagnostic}
						<span class="webgl-warn-diag">{appState.webglDiagnostic}</span>
					{/if}
					<span class="webgl-warn-hint">{t('portal.webglHint', appState.lang)}</span>
				</div>
				<button type="button" class="webgl-retry-btn" onclick={handleRetryWebGL}>
					<RefreshCw size={14} />
					<span>{t('portal.webglRetry', appState.lang)}</span>
				</button>
			</div>
		{/if}

		<p class="choose-label">{t('portal.chooseMode', appState.lang)}</p>

		<div class="mode-grid">
			<button
				type="button"
				class="mode-btn mode-3d"
				class:dimmed={!appState.webglSupported}
				onclick={() => handleSelect('3d')}
			>
				<div class="mode-top">
					<Box size={32} />
					<span class="mode-badge">{t('portal.enter3dBadge', appState.lang)}</span>
				</div>
				<h2>{t('portal.enter3dTitle', appState.lang)}</h2>
				<p>{t('portal.enter3dDesc', appState.lang)}</p>
				{#if appState.webglSupported}
					<span class="rec-tag cyan">{t('portal.recommended', appState.lang)}</span>
				{/if}
			</button>

			<button type="button" class="mode-btn mode-2d" onclick={() => handleSelect('2d')}>
				<div class="mode-top">
					<GitBranch size={32} />
					<span class="mode-badge">{t('portal.enter2dBadge', appState.lang)}</span>
				</div>
				<h2>{t('portal.enter2dTitle', appState.lang)}</h2>
				<p>{t('portal.enter2dDesc', appState.lang)}</p>
				{#if !appState.webglSupported}
					<span class="rec-tag amber">{t('portal.recommended', appState.lang)}</span>
				{/if}
			</button>

			<button
				type="button"
				class="mode-btn mode-arcade"
				class:dimmed={!appState.webglSupported}
				onclick={() => handleSelect('arcade')}
			>
				<div class="mode-top">
					<Gamepad2 size={32} />
					<span class="mode-badge">{t('portal.enterArcadeBadge', appState.lang)}</span>
				</div>
				<h2>{t('portal.enterArcadeTitle', appState.lang)}</h2>
				<p>{t('portal.enterArcadeDesc', appState.lang)}</p>
			</button>
		</div>

		{#if showInstall}
			<div class="pwa-cta">
				<div>
					<strong>{t('pwa.install', appState.lang)}</strong>
					<p>{t('pwa.installDesc', appState.lang)}</p>
				</div>
				<button type="button" class="pwa-btn" onclick={() => appState.triggerInstall()}>
					<Download size={16} />
					<span>{t('pwa.installShort', appState.lang)}</span>
				</button>
			</div>
		{/if}

		{#if appState.pdfsForCurrentLang.length > 0}
			<div class="portal-pdfs">
				<span class="pdf-heading"><FileDown size={15} /> {t('timeline2d.atsTitle', appState.lang)}:</span>
				<div class="pdf-links">
					{#each appState.pdfsForCurrentLang as pdf}
						<a href={withBase(pdf.url)} target="_blank" rel="noopener noreferrer" class="pdf-chip">
							{pdf.label} (.pdf)
						</a>
					{/each}
				</div>
			</div>
		{/if}
	</div>
</section>

<style>
	.portal-shell {
		position: relative;
		min-height: 100dvh;
		width: 100%;
		background: #000;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 24px 16px;
		overflow: hidden;
	}

	.portal-grid-bg {
		position: absolute;
		inset: 0;
		background-image:
			linear-gradient(to right, rgba(0, 240, 255, 0.08) 1px, transparent 1px),
			linear-gradient(to bottom, rgba(0, 240, 255, 0.08) 1px, transparent 1px);
		background-size: 48px 48px;
		mask-image: radial-gradient(circle at center, black 35%, transparent 85%);
		pointer-events: none;
	}

	.portal-card-wrap {
		position: relative;
		z-index: 2;
		width: min(980px, 100%);
		background: rgba(2, 8, 16, 0.92);
		border: 1px solid rgba(0, 240, 255, 0.45);
		border-radius: 14px;
		padding: 28px;
		box-shadow: 0 0 50px rgba(0, 240, 255, 0.14);
		backdrop-filter: blur(10px);
	}

	.portal-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
		border-bottom: 1px solid rgba(0, 240, 255, 0.2);
		padding-bottom: 20px;
	}

	.brand-row {
		display: flex;
		align-items: center;
		gap: 16px;
	}

	.brand-logo {
		width: 56px;
		height: 56px;
		object-fit: contain;
		filter: drop-shadow(0 0 10px rgba(0, 240, 255, 0.65));
	}

	.eyebrow {
		margin: 0 0 4px;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		letter-spacing: 0.14em;
		color: var(--neon-cyan);
	}

	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: clamp(1.35rem, 3vw, 2rem);
		color: #fff;
		letter-spacing: 0.04em;
	}

	.headline {
		margin: 4px 0 0;
		color: var(--text-muted);
		font-size: 0.92rem;
	}

	.lang-pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		background: rgba(0, 240, 255, 0.1);
		color: var(--neon-cyan);
		border: 1px solid rgba(0, 240, 255, 0.5);
		border-radius: 999px;
		padding: 7px 14px;
		font-family: var(--font-mono);
		font-size: 0.8rem;
		cursor: pointer;
	}

	.webgl-warn {
		margin-top: 16px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
		padding: 10px 14px;
		border-radius: 8px;
		border: 1px solid rgba(255, 158, 0, 0.6);
		background: rgba(255, 158, 0, 0.1);
		color: #ffd38a;
		font-size: 0.85rem;
	}

	.webgl-warn-body {
		flex: 1 1 260px;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.webgl-warn-title {
		font-weight: 600;
	}

	.webgl-warn-diag {
		font-family: var(--font-mono);
		font-size: 0.74rem;
		color: #ffb85c;
		opacity: 0.92;
	}

	.webgl-warn-hint {
		font-size: 0.76rem;
		color: var(--text-muted);
	}

	.webgl-retry-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 7px 12px;
		border-radius: 7px;
		border: 1px solid rgba(255, 158, 0, 0.75);
		background: rgba(255, 158, 0, 0.18);
		color: #fff;
		font-family: var(--font-mono);
		font-size: 0.76rem;
		cursor: pointer;
	}

	.webgl-retry-btn:hover {
		background: rgba(255, 158, 0, 0.3);
	}

	.choose-label {
		margin: 20px 0 12px;
		font-family: var(--font-mono);
		font-size: 0.82rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--neon-ice);
	}

	.mode-grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 16px;
	}

	@media (max-width: 860px) {
		.mode-grid {
			grid-template-columns: 1fr;
		}
		.portal-card-wrap {
			padding: 18px;
		}
	}

	.mode-btn {
		position: relative;
		text-align: left;
		background: rgba(3, 12, 22, 0.88);
		border-radius: 12px;
		padding: 22px;
		color: var(--text-primary);
		cursor: pointer;
		transition: transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease;
	}

	.mode-3d {
		border: 1.5px solid rgba(0, 240, 255, 0.65);
		box-shadow: 0 0 24px rgba(0, 240, 255, 0.14);
	}

	.mode-3d:hover {
		transform: translateY(-3px);
		border-color: var(--neon-cyan);
		box-shadow: 0 0 34px rgba(0, 240, 255, 0.35);
	}

	.mode-2d {
		border: 1.5px solid rgba(255, 158, 0, 0.6);
		box-shadow: 0 0 24px rgba(255, 158, 0, 0.12);
	}

	.mode-2d:hover {
		transform: translateY(-3px);
		border-color: var(--neon-amber);
		box-shadow: 0 0 34px rgba(255, 158, 0, 0.32);
	}

	.mode-arcade {
		border: 1.5px solid rgba(180, 76, 255, 0.65);
		box-shadow: 0 0 24px rgba(180, 76, 255, 0.14);
	}

	.mode-arcade:hover {
		transform: translateY(-3px);
		border-color: var(--neon-violet);
		box-shadow: 0 0 34px rgba(180, 76, 255, 0.35);
	}

	.mode-arcade .mode-top {
		color: #d69bff;
	}

	.mode-btn.dimmed {
		opacity: 0.68;
	}

	.mode-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		margin-bottom: 14px;
		color: var(--neon-cyan);
	}

	.mode-2d .mode-top {
		color: var(--neon-amber);
	}

	.mode-badge {
		font-family: var(--font-mono);
		font-size: 0.68rem;
		letter-spacing: 0.08em;
		padding: 3px 8px;
		border-radius: 4px;
		border: 1px solid currentColor;
		opacity: 0.85;
	}

	.mode-btn h2 {
		margin: 0 0 8px;
		font-family: var(--font-display);
		font-size: 1.25rem;
		letter-spacing: 0.06em;
	}

	.mode-btn p {
		margin: 0;
		font-size: 0.9rem;
		line-height: 1.55;
		color: var(--text-muted);
	}

	.rec-tag {
		display: inline-block;
		margin-top: 14px;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		letter-spacing: 0.1em;
		padding: 3px 9px;
		border-radius: 4px;
	}

	.rec-tag.cyan {
		background: rgba(0, 240, 255, 0.16);
		color: var(--neon-cyan);
		border: 1px solid rgba(0, 240, 255, 0.5);
	}

	.rec-tag.amber {
		background: rgba(255, 158, 0, 0.16);
		color: var(--neon-amber);
		border: 1px solid rgba(255, 158, 0, 0.5);
	}

	.pwa-cta {
		margin-top: 18px;
		padding: 12px 16px;
		border-radius: 10px;
		border: 1px solid rgba(0, 255, 157, 0.45);
		background: rgba(0, 255, 157, 0.08);
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
	}

	.pwa-cta strong {
		color: #b5ffe1;
		font-family: var(--font-mono);
		font-size: 0.85rem;
	}

	.pwa-cta p {
		margin: 2px 0 0;
		font-size: 0.8rem;
		color: var(--text-muted);
	}

	.pwa-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		background: rgba(0, 255, 157, 0.22);
		border: 1px solid var(--neon-green);
		color: #fff;
		border-radius: 8px;
		padding: 8px 14px;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		cursor: pointer;
	}

	.portal-pdfs {
		margin-top: 18px;
		padding-top: 16px;
		border-top: 1px solid rgba(0, 240, 255, 0.2);
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}

	.pdf-heading {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		color: var(--neon-ice);
	}

	.pdf-links {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}

	.pdf-chip {
		font-family: var(--font-mono);
		font-size: 0.76rem;
		color: var(--neon-cyan);
		text-decoration: none;
		padding: 5px 10px;
		border-radius: 6px;
		border: 1px solid rgba(0, 240, 255, 0.4);
		background: rgba(0, 240, 255, 0.08);
	}
</style>
