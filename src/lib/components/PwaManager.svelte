<script lang="ts">
	import { onMount } from 'svelte';
	import { RefreshCw, Share, X } from 'lucide-svelte';
	import { appState, type BeforeInstallPromptEvent } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';

	onMount(() => {
		const onBeforeInstall = (e: Event) => {
			e.preventDefault();
			appState.setInstallPrompt(e as BeforeInstallPromptEvent);
		};
		const onInstalled = () => {
			appState.setInstallPrompt(null);
			appState.isStandalone = true;
		};
		window.addEventListener('beforeinstallprompt', onBeforeInstall);
		window.addEventListener('appinstalled', onInstalled);

		// Listen for Service Worker updates cleanly
		if ('serviceWorker' in navigator) {
			navigator.serviceWorker.getRegistration().then((reg) => {
				if (!reg) return;
				if (reg.waiting) {
					const waiting = reg.waiting;
					appState.setSwUpdateHandler(() => {
						waiting.postMessage({ type: 'SKIP_WAITING' });
						window.location.reload();
					});
				}
				reg.addEventListener('updatefound', () => {
					const installing = reg.installing;
					if (!installing) return;
					installing.addEventListener('statechange', () => {
						if (installing.state === 'installed' && navigator.serviceWorker.controller) {
							appState.setSwUpdateHandler(() => {
								installing.postMessage({ type: 'SKIP_WAITING' });
								window.location.reload();
							});
						}
					});
				});
			});
		}

		return () => {
			window.removeEventListener('beforeinstallprompt', onBeforeInstall);
			window.removeEventListener('appinstalled', onInstalled);
		};
	});
</script>

{#if appState.swUpdateAvailable}
	<div class="sw-banner" role="status">
		<span>{t('pwa.updateReady', appState.lang)}</span>
		<button type="button" class="sw-btn" onclick={() => appState.applySwUpdate()}>
			<RefreshCw size={14} />
			<span>{t('pwa.reload', appState.lang)}</span>
		</button>
	</div>
{/if}

{#if appState.iosInstallGuideOpen}
	<div
		class="ios-backdrop"
		role="dialog"
		aria-modal="true"
		aria-label={t('pwa.iosTitle', appState.lang)}
		tabindex="-1"
		onclick={(e) => {
			if (e.target === e.currentTarget) appState.iosInstallGuideOpen = false;
		}}
		onkeydown={(e) => {
			if (e.key === 'Escape') appState.iosInstallGuideOpen = false;
		}}
	>
		<div class="ios-card">
			<header>
				<h3><Share size={17} /> {t('pwa.iosTitle', appState.lang)}</h3>
				<button type="button" onclick={() => (appState.iosInstallGuideOpen = false)} aria-label="Close">
					<X size={17} />
				</button>
			</header>
			<p>{t('pwa.iosStep1', appState.lang)}</p>
			<p>{t('pwa.iosStep2', appState.lang)}</p>
			<p>{t('pwa.iosStep3', appState.lang)}</p>
			<button type="button" class="ok-btn" onclick={() => (appState.iosInstallGuideOpen = false)}>
				{t('help.gotIt', appState.lang)}
			</button>
		</div>
	</div>
{/if}

<style>
	.sw-banner {
		position: fixed;
		left: 50%;
		bottom: 18px;
		transform: translateX(-50%);
		z-index: 970;
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 16px;
		border-radius: 999px;
		background: rgba(2, 12, 22, 0.96);
		border: 1.5px solid var(--neon-green);
		color: #d6ffef;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		box-shadow: 0 0 24px rgba(0, 255, 157, 0.3);
	}

	.sw-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		background: rgba(0, 255, 157, 0.2);
		border: 1px solid var(--neon-green);
		color: #fff;
		border-radius: 999px;
		padding: 4px 10px;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		cursor: pointer;
	}

	.ios-backdrop {
		position: fixed;
		inset: 0;
		z-index: 940;
		background: rgba(0, 0, 0, 0.84);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}

	.ios-card {
		width: min(440px, 100%);
		background: rgba(3, 10, 18, 0.98);
		border: 1.5px solid var(--neon-cyan);
		border-radius: 14px;
		padding: 20px;
		color: var(--text-primary);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.ios-card header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		border-bottom: 1px solid rgba(0, 240, 255, 0.22);
		padding-bottom: 10px;
	}

	.ios-card h3 {
		margin: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--neon-cyan);
		font-family: var(--font-display);
		font-size: 1rem;
	}

	.ios-card header button {
		background: transparent;
		border: none;
		color: #fff;
		cursor: pointer;
	}

	.ios-card p {
		margin: 0;
		font-size: 0.9rem;
		line-height: 1.5;
	}

	.ok-btn {
		margin-top: 8px;
		align-self: flex-end;
		background: rgba(0, 240, 255, 0.18);
		border: 1px solid var(--neon-cyan);
		color: #fff;
		border-radius: 8px;
		padding: 8px 18px;
		font-family: var(--font-mono);
		cursor: pointer;
	}
</style>
