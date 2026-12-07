<script lang="ts">
	import { onMount } from 'svelte';
	import { soundEngine } from '$lib/audio/SoundEngine';
	import {
		Box,
		GitBranch,
		FileDown,
		Globe,
		HelpCircle,
		Home,
		ChevronDown,
		ChevronUp,
		Gauge,
		Terminal,
		Volume2,
		VolumeX,
		Music,
		Download,
		Gamepad2,
		Wifi,
		QrCode,
		Maximize2,
		Minimize2,
		Save,
		Layers,
		Menu
	} from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { withBase } from '$lib/utils/markdown';

	interface Props {
		onSwitchMode: (target: '3d' | '2d' | 'arcade' | 'portal' | 'custom') => void;
	}

	let { onSwitchMode }: Props = $props();
	const profile = $derived(appState.localeBundle.profile);
	const showInstallBtn = $derived(
		!appState.isStandalone && (appState.canInstallPwa || appState.isIosBrowser)
	);
	const canCollapse = $derived(appState.mode === '3d' || appState.mode === 'arcade' || appState.mode === 'custom');
	const isHidden = $derived(canCollapse && appState.navbarCollapsed);
	let isFullscreen = $state(false);

	$effect(() => {
		if (typeof document === 'undefined') return;
		document.documentElement.style.setProperty('--hud-root-top', isHidden ? '0px' : '56px');
		document.documentElement.style.setProperty('--hud-nav-top', isHidden ? '6px' : '56px');
		document.documentElement.style.setProperty('--hud-rule-top', isHidden ? '32px' : '58px');
	});

	onMount(() => {
		const onFsChange = () => {
			isFullscreen = Boolean(document.fullscreenElement);
		};
		document.addEventListener('fullscreenchange', onFsChange);
		return () => document.removeEventListener('fullscreenchange', onFsChange);
	});

	async function toggleFullscreen() {
		soundEngine.playUiClick();
		try {
			if (document.fullscreenElement) {
				await document.exitFullscreen();
			} else {
				const docEl = document.documentElement as unknown as {
					requestFullscreen?: () => Promise<void>;
					webkitRequestFullscreen?: () => Promise<void>;
				};
				const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
				if (req) await req.call(docEl);
			}
		} catch {
			// Safe ignore if browser rejects fullscreen
		}
	}
</script>

<nav class="yg-nav" class:collapsed={isHidden} aria-label="Primary Navigation">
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
				class="nav-btn"
				onclick={() => appState.cycleQuality()}
				title={t('quality.label', appState.lang)}
			>
				<Gauge size={14} />
				<span class="hide-sm">{t(`quality.${appState.quality}`, appState.lang)}</span>
			</button>

			<button type="button" class="nav-btn neon-amber" onclick={() => onSwitchMode('2d')}>
				<GitBranch size={15} />
				<span>{t('nav.to2d', appState.lang)}</span>
			</button>

			<button type="button" class="nav-btn neon-violet" onclick={() => onSwitchMode('arcade')}>
				<Gamepad2 size={15} />
				<span>{t('nav.arcade', appState.lang)}</span>
			</button>
		{:else if appState.mode === '2d'}
			<button type="button" class="nav-btn neon-cyan" onclick={() => onSwitchMode('3d')}>
				<Box size={15} />
				<span>{t('nav.to3d', appState.lang)}</span>
			</button>

			<button type="button" class="nav-btn neon-violet" onclick={() => onSwitchMode('arcade')}>
				<Gamepad2 size={15} />
				<span>{t('nav.arcade', appState.lang)}</span>
			</button>
		{:else if appState.mode === 'arcade'}
			<button
				type="button"
				class="nav-btn"
				onclick={() => appState.cycleQuality()}
				title={t('quality.label', appState.lang)}
			>
				<Gauge size={14} />
				<span class="hide-sm">{t(`quality.${appState.quality}`, appState.lang)}</span>
			</button>

			<button type="button" class="nav-btn neon-cyan" onclick={() => onSwitchMode('3d')}>
				<Box size={15} />
				<span>{t('nav.to3d', appState.lang)}</span>
			</button>

			<button type="button" class="nav-btn neon-amber" onclick={() => onSwitchMode('2d')}>
				<GitBranch size={15} />
				<span>{t('nav.to2d', appState.lang)}</span>
			</button>
		{:else if appState.mode === 'custom'}
			<button
				type="button"
				class="nav-btn"
				onclick={() => appState.cycleQuality()}
				title={t('quality.label', appState.lang)}
			>
				<Gauge size={14} />
				<span class="hide-sm">{t(`quality.${appState.quality}`, appState.lang)}</span>
			</button>

			<button type="button" class="nav-btn neon-cyan" onclick={() => onSwitchMode('3d')}>
				<Box size={15} />
				<span>{t('nav.to3d', appState.lang)}</span>
			</button>

			<button type="button" class="nav-btn neon-violet" onclick={() => onSwitchMode('arcade')}>
				<Gamepad2 size={15} />
				<span>{t('nav.arcade', appState.lang)}</span>
			</button>
		{/if}

		<button
			type="button"
			class="nav-btn neon-cyan"
			onclick={() => {
				appState.portalModalFocusSlot = null;
				appState.portalModalOpen = true;
				appState.pdfMenuOpen = false;
			}}
			title={t('portals.navTitle', appState.lang)}
		>
			<Layers size={14} />
			<span class="hide-xs">{t('portals.navLabel', appState.lang)}</span>
		</button>

		<button
			type="button"
			class="nav-btn neon-green"
			onclick={() => {
				appState.osmModalOpen = true;
				appState.pdfMenuOpen = false;
			}}
			title={t('osm.title', appState.lang)}
		>
			<Globe size={14} />
			<span class="hide-xs">{t('osm.navLabel', appState.lang)}</span>
		</button>

		<button
			type="button"
			class="nav-btn icon-only"
			class:active-pill={appState.sfxEnabled}
			onclick={() => appState.toggleSfx()}
			title={appState.sfxEnabled ? t('nav.sfxOn', appState.lang) : t('nav.sfxOff', appState.lang)}
			aria-label="Toggle SFX"
		>
			{#if appState.sfxEnabled}
				<Volume2 size={14} />
			{:else}
				<VolumeX size={14} />
			{/if}
		</button>

		<button
			type="button"
			class="nav-btn icon-only"
			class:active-pill={appState.musicEnabled}
			onclick={() => appState.toggleMusic()}
			title={appState.musicEnabled ? t('nav.musicOn', appState.lang) : t('nav.musicOff', appState.lang)}
			aria-label="Toggle Ambient Synth"
		>
			<Music size={14} />
		</button>

		<button
			type="button"
			class="nav-btn icon-only"
			onclick={() => {
				appState.saveModalOpen = true;
				appState.pdfMenuOpen = false;
			}}
			title={t('save.title', appState.lang)}
			aria-label={t('save.title', appState.lang)}
		>
			<Save size={14} />
		</button>

		<button
			type="button"
			class="nav-btn icon-only"
			onclick={() => {
				appState.terminalOpen = !appState.terminalOpen;
				appState.pdfMenuOpen = false;
			}}
			title={t('nav.terminal', appState.lang)}
			aria-label={t('nav.terminal', appState.lang)}
		>
			<Terminal size={14} />
		</button>

		{#if showInstallBtn}
			<button
				type="button"
				class="nav-btn install-btn"
				onclick={() => appState.triggerInstall()}
				title={t('pwa.install', appState.lang)}
			>
				<Download size={14} />
				<span class="hide-xs">{t('pwa.installShort', appState.lang)}</span>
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
			class="nav-btn icon-only"
			onclick={toggleFullscreen}
			title={isFullscreen ? t('nav.exitFullscreen', appState.lang) : t('nav.fullscreen', appState.lang)}
			aria-label={t('nav.fullscreen', appState.lang)}
		>
			{#if isFullscreen}
				<Minimize2 size={14} />
			{:else}
				<Maximize2 size={14} />
			{/if}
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
			<span class="hide-sm">{t('nav.help', appState.lang)}</span>
		</button>

		<button
			type="button"
			class="nav-btn net-pill"
			class:net-online={appState.netPeerCount > 0}
			onclick={() => {
				appState.netDrawerOpen = true;
				appState.pdfMenuOpen = false;
			}}
			title={t('net.title', appState.lang)}
		>
			{#if appState.netMode === 'qr-host' || appState.netMode === 'qr-guest'}
				<QrCode size={14} />
			{:else}
				<Wifi size={14} />
			{/if}
			<span>
				{#if appState.netMode === 'offline'}
					{t('net.pillSolo', appState.lang)}
				{:else if appState.netPeerCount > 0}
					{appState.netRoomLabel || 'P2P'}: {appState.netPeerCount + 1}{appState.netAvgPing > 0 ? ` · ${appState.netAvgPing}ms` : ''}
				{:else}
					{appState.netRoomLabel || 'Wi-Fi'}
				{/if}
			</span>
		</button>

		<button
			type="button"
			class="nav-btn icon-only"
			onclick={() => {
				appState.gameMenuOpen = !appState.gameMenuOpen;
				appState.pdfMenuOpen = false;
			}}
			aria-label={t('menu.title', appState.lang)}
			title={`${t('menu.title', appState.lang)} [ESC]`}
		>
			<Menu size={15} />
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

		{#if canCollapse}
			<button
				type="button"
				class="nav-btn icon-only"
				onclick={() => appState.setNavbarCollapsed(true)}
				aria-label={t('city.nav.hideBar', appState.lang)}
				title={t('city.nav.hideBar', appState.lang)}
			>
				<ChevronUp size={15} />
			</button>
		{/if}
	</div>
</nav>

{#if isHidden}
	<button
		type="button"
		class="nav-reveal-tab"
		onclick={() => appState.setNavbarCollapsed(false)}
		aria-label={t('city.nav.showBar', appState.lang)}
	>
		<ChevronDown size={12} />
		<span>{t('city.nav.menuTab', appState.lang)}</span>
	</button>
{/if}

<style>
	.yg-nav {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		height: 56px;
		z-index: 600;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		padding: 0 12px;
		background: rgba(0, 6, 12, 0.9);
		border-bottom: 1px solid rgba(0, 240, 255, 0.32);
		backdrop-filter: blur(10px);
		transition: transform 0.2s ease, opacity 0.2s ease;
	}

	.yg-nav.collapsed {
		transform: translateY(-110%);
		opacity: 0;
		pointer-events: none;
	}

	.nav-reveal-tab {
		position: fixed;
		top: 4px;
		left: 10px;
		z-index: 605;
		height: 22px;
		padding: 0 8px;
		border-radius: 999px;
		border: 1px solid rgba(0, 240, 255, 0.45);
		background: rgba(2, 12, 24, 0.86);
		color: #9ff7ff;
		font-family: var(--font-mono);
		font-size: 0.62rem;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		cursor: pointer;
		backdrop-filter: blur(8px);
	}

	@media (orientation: landscape) and (max-height: 540px) {
		.yg-nav {
			height: 44px;
			padding: 0 10px;
		}
		.nav-btn {
			height: 30px;
			padding: 0 7px;
			font-size: 0.7rem;
		}
	}

	.nav-left {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-shrink: 0;
	}

	.nav-right {
		display: flex;
		align-items: center;
		gap: 6px;
		flex: 1 1 auto;
		justify-content: flex-start;
		min-width: 0;
		overflow-x: auto;
		overflow-y: hidden;
		touch-action: pan-x;
		scrollbar-width: none;
		-webkit-overflow-scrolling: touch;
	}

	.nav-right > :global(:first-child) {
		margin-left: auto;
	}

	.nav-right::-webkit-scrollbar {
		display: none;
	}

	.brand-btn {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		background: transparent;
		border: none;
		color: #fff;
		cursor: pointer;
		padding: 4px;
		font-family: var(--font-display);
		font-size: 0.9rem;
		letter-spacing: 0.05em;
	}

	.nav-logo {
		width: 26px;
		height: 26px;
		object-fit: contain;
		filter: drop-shadow(0 0 6px rgba(0, 240, 255, 0.65));
	}

	@media (max-width: 820px) {
		.brand-text,
		.hide-xs {
			display: none;
		}
	}

	@media (max-width: 520px) {
		.hide-sm {
			display: none;
		}
	}

	.nav-btn {
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
		gap: 5px;
		height: 34px;
		padding: 0 9px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.35);
		background: rgba(0, 20, 34, 0.78);
		color: var(--neon-ice);
		font-family: var(--font-mono);
		font-size: 0.74rem;
		cursor: pointer;
		transition: 0.15s ease;
		white-space: nowrap;
	}

	.nav-btn:hover {
		background: rgba(0, 240, 255, 0.18);
		border-color: var(--neon-cyan);
	}

	.nav-btn.active-pill {
		border-color: var(--neon-cyan);
		color: var(--neon-cyan);
	}

	.nav-btn.neon-amber {
		border-color: rgba(255, 158, 0, 0.7);
		color: #ffd38a;
		background: rgba(255, 158, 0, 0.12);
	}

	.nav-btn.neon-cyan {
		border-color: rgba(0, 240, 255, 0.75);
		color: var(--neon-cyan);
		background: rgba(0, 240, 255, 0.14);
	}

	.nav-btn.neon-violet {
		border-color: rgba(180, 76, 255, 0.72);
		color: #e4baff;
		background: rgba(180, 76, 255, 0.14);
	}

	.install-btn {
		border-color: rgba(0, 255, 157, 0.65);
		color: #b5ffe1;
		background: rgba(0, 255, 157, 0.12);
	}

	.help-btn {
		border-color: rgba(180, 76, 255, 0.6);
		color: #e4baff;
	}

	.net-pill {
		border-color: rgba(0, 240, 255, 0.45);
		color: var(--neon-ice);
	}

	.net-pill.net-online {
		border-color: var(--neon-green);
		background: rgba(0, 255, 157, 0.14);
		color: #b5ffe1;
		box-shadow: 0 0 10px rgba(0, 255, 157, 0.25);
	}

	.icon-only {
		padding: 0 8px;
	}

	.pdf-dropdown-wrap {
		position: relative;
		flex-shrink: 0;
	}

	.pdf-menu {
		position: fixed;
		top: 58px;
		right: 16px;
		min-width: 255px;
		background: rgba(2, 10, 18, 0.98);
		border: 1px solid rgba(0, 240, 255, 0.55);
		border-radius: 10px;
		padding: 6px;
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.85), 0 0 22px rgba(0, 240, 255, 0.2);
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
