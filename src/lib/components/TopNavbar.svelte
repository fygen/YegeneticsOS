<script lang="ts">
	import { Box, GitBranch, FileDown, Globe, HelpCircle, Home, ChevronDown } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { withBase } from '$lib/utils/markdown';

	interface Props {
		onSwitchMode: (target: '3d' | '2d' | 'portal') => void;
	}

	let { onSwitchMode }: Props = $props();
	const profile = $derived(appState.localeBundle.profile);
</script>

<nav class="tron-nav" aria-label="Primary Navigation">
	<div class="nav-left">
		<button
			type="button"
			class="brand-btn"
			onclick={() => onSwitchMode('portal')}
			title={t('nav.portal', appState.lang)}
		>
			{#if profile.logo}
				<img src={withBase(profile.logo)} alt="Logo" class="nav-logo" />
			{/if}
			<span class="brand-text">{profile.name}</span>
		</button>
	</div>

	<div class="nav-right">
		{#if appState.mode === '3d'}
			<button
				type="button"
				class="nav-btn neon-amber"
				onclick={() => onSwitchMode('2d')}
			>
				<GitBranch size={15} />
				<span>{t('nav.to2d', appState.lang)}</span>
			</button>
		{:else if appState.mode === '2d'}
			<button
				type="button"
				class="nav-btn neon-cyan"
				onclick={() => onSwitchMode('3d')}
			>
				<Box size={15} />
				<span>{t('nav.to3d', appState.lang)}</span>
			</button>
		{/if}

		<div class="pdf-dropdown-wrap">
			<button
				type="button"
				class="nav-btn"
				onclick={() => {
					appState.pdfMenuOpen = !appState.pdfMenuOpen;
				}}
			>
				<FileDown size={15} />
				<span class="hide-xs">{t('nav.atsPdf', appState.lang)}</span>
				<ChevronDown size={13} />
			</button>

			{#if appState.pdfMenuOpen}
				<div class="pdf-menu">
					{#each appState.allPdfs as pdf}
						<a
							href={withBase(pdf.url)}
							target="_blank"
							rel="noopener noreferrer"
							class="pdf-menu-item"
							class:active-lang={pdf.lang === appState.lang}
							onclick={() => {
								appState.pdfMenuOpen = false;
							}}
						>
							<span>{pdf.label}</span>
							<span class="pdf-lang-tag">{pdf.lang.toUpperCase()}</span>
						</a>
					{/each}
				</div>
			{/if}
		</div>

		<button type="button" class="nav-btn" onclick={() => appState.toggleLang()}>
			<Globe size={15} />
			<span>{appState.lang.toUpperCase()}</span>
		</button>

		<button
			type="button"
			class="nav-btn help-btn"
			onclick={() => {
				appState.helpOpen = true;
				appState.pdfMenuOpen = false;
			}}
		>
			<HelpCircle size={15} />
			<span>{t('nav.help', appState.lang)}</span>
		</button>

		<button
			type="button"
			class="nav-btn icon-only"
			onclick={() => onSwitchMode('portal')}
			aria-label={t('nav.portal', appState.lang)}
			title={t('nav.portal', appState.lang)}
		>
			<Home size={15} />
		</button>
	</div>
</nav>

<style>
	.tron-nav {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		height: 56px;
		z-index: 600;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 0 14px;
		background: rgba(0, 6, 12, 0.84);
		border-bottom: 1px solid rgba(0, 240, 255, 0.32);
		backdrop-filter: blur(10px);
	}

	.nav-left,
	.nav-right {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.brand-btn {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		background: transparent;
		border: none;
		color: #fff;
		cursor: pointer;
		padding: 4px 6px;
		font-family: var(--font-display);
		font-size: 0.92rem;
		letter-spacing: 0.05em;
	}

	.nav-logo {
		width: 28px;
		height: 28px;
		object-fit: contain;
		filter: drop-shadow(0 0 6px rgba(0, 240, 255, 0.65));
	}

	@media (max-width: 640px) {
		.brand-text,
		.hide-xs {
			display: none;
		}
	}

	.nav-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 34px;
		padding: 0 10px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.35);
		background: rgba(0, 20, 34, 0.72);
		color: var(--neon-ice);
		font-family: var(--font-mono);
		font-size: 0.76rem;
		cursor: pointer;
		transition: 0.15s ease;
		white-space: nowrap;
	}

	.nav-btn:hover {
		background: rgba(0, 240, 255, 0.18);
		border-color: var(--neon-cyan);
		box-shadow: 0 0 12px rgba(0, 240, 255, 0.35);
	}

	.nav-btn.neon-amber {
		border-color: rgba(255, 158, 0, 0.7);
		color: #ffd38a;
		background: rgba(255, 158, 0, 0.12);
	}

	.nav-btn.neon-amber:hover {
		background: rgba(255, 158, 0, 0.25);
		box-shadow: 0 0 14px rgba(255, 158, 0, 0.45);
	}

	.nav-btn.neon-cyan {
		border-color: rgba(0, 240, 255, 0.75);
		color: var(--neon-cyan);
		background: rgba(0, 240, 255, 0.14);
	}

	.help-btn {
		border-color: rgba(180, 76, 255, 0.6);
		color: #e4baff;
	}

	.icon-only {
		padding: 0 8px;
	}

	.pdf-dropdown-wrap {
		position: relative;
	}

	.pdf-menu {
		position: absolute;
		top: 42px;
		right: 0;
		min-width: 255px;
		background: rgba(2, 10, 18, 0.97);
		border: 1px solid rgba(0, 240, 255, 0.55);
		border-radius: 10px;
		padding: 6px;
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.8), 0 0 22px rgba(0, 240, 255, 0.2);
		display: flex;
		flex-direction: column;
		gap: 4px;
		z-index: 650;
	}

	.pdf-menu-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 8px 10px;
		border-radius: 6px;
		color: var(--text-primary);
		text-decoration: none;
		font-size: 0.8rem;
		font-family: var(--font-mono);
	}

	.pdf-menu-item:hover {
		background: rgba(0, 240, 255, 0.16);
	}

	.pdf-menu-item.active-lang {
		border-left: 2px solid var(--neon-cyan);
	}

	.pdf-lang-tag {
		font-size: 0.68rem;
		padding: 2px 6px;
		border-radius: 4px;
		background: rgba(0, 240, 255, 0.15);
		color: var(--neon-cyan);
	}
</style>
