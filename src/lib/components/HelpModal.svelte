<script lang="ts">
	import { X, Monitor, Smartphone } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';

	function close() {
		appState.helpOpen = false;
	}
</script>

{#if appState.helpOpen}
	<div
		class="modal-backdrop"
		role="dialog"
		aria-modal="true"
		aria-label={t('help.title', appState.lang)}
		tabindex="-1"
		onclick={(e) => {
			if (e.target === e.currentTarget) close();
		}}
		onkeydown={(e) => {
			if (e.key === 'Escape') close();
		}}
	>
		<div class="help-card">
			<header class="help-header">
				<h2>{t('help.title', appState.lang)}</h2>
				<button type="button" class="close-btn" onclick={close} aria-label="Close">
					<X size={18} />
				</button>
			</header>

			<div class="help-grid">
				<section class="help-panel">
					<h3><Monitor size={18} /> {t('help.desktopTitle', appState.lang)}</h3>
					<ul class="key-list">
						<li>
							<span class="keys"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / <kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd></span>
							<span>{t('help.desktopWalk', appState.lang)}</span>
						</li>
						<li>
							<span class="keys"><kbd>SHIFT</kbd> / <kbd>W×2</kbd></span>
							<span>{t('help.desktopSprint', appState.lang)}</span>
						</li>
						<li>
							<span class="keys"><kbd>C</kbd> / <kbd>CTRL</kbd></span>
							<span>{t('help.desktopCrouch', appState.lang)}</span>
						</li>
						<li>
							<span class="keys"><kbd>SPACE</kbd> × 2</span>
							<span>{t('help.desktopDoubleJump', appState.lang)}</span>
						</li>
						<li>
							<span class="keys"><kbd>E</kbd></span>
							<span>{t('help.desktopInteract', appState.lang)}</span>
						</li>
						<li>
							<span class="keys"><kbd>`</kbd></span>
							<span>{t('help.desktopTerminal', appState.lang)}</span>
						</li>
					</ul>
					<p class="help-note">{t('help.desktopCrosshair', appState.lang)}</p>
					<p class="help-note">{t('help.desktopLook', appState.lang)}</p>
				</section>

				<section class="help-panel amber">
					<h3><Smartphone size={18} /> {t('help.mobileTitle', appState.lang)}</h3>
					<ul class="mobile-list">
						<li>{t('help.mobileJoy', appState.lang)}</li>
						<li>{t('help.mobileLook', appState.lang)}</li>
						<li>{t('help.mobileButtons', appState.lang)}</li>
						<li>{t('help.mobileVideo', appState.lang)}</li>
					</ul>
				</section>
			</div>

			<footer class="help-footer">
				<button type="button" class="confirm-btn" onclick={close}>
					{t('help.gotIt', appState.lang)}
				</button>
			</footer>
		</div>
	</div>
{/if}

<style>
	.modal-backdrop {
		position: fixed;
		inset: 0;
		z-index: 900;
		background: rgba(0, 0, 0, 0.84);
		backdrop-filter: blur(8px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}

	.help-card {
		width: min(860px, 100%);
		max-height: 90dvh;
		overflow-y: auto;
		background: rgba(3, 10, 18, 0.96);
		border: 1.5px solid var(--neon-cyan);
		border-radius: 14px;
		padding: 22px;
		box-shadow: 0 0 40px rgba(0, 240, 255, 0.28);
	}

	.help-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		border-bottom: 1px solid rgba(0, 240, 255, 0.25);
		padding-bottom: 12px;
		margin-bottom: 16px;
	}

	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.2rem;
		color: var(--neon-cyan);
		letter-spacing: 0.05em;
	}

	.close-btn {
		background: rgba(0, 240, 255, 0.1);
		border: 1px solid rgba(0, 240, 255, 0.4);
		color: #fff;
		border-radius: 8px;
		padding: 6px;
		cursor: pointer;
	}

	.help-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 16px;
	}

	@media (max-width: 700px) {
		.help-grid {
			grid-template-columns: 1fr;
		}
	}

	.help-panel {
		border: 1px solid rgba(0, 240, 255, 0.35);
		border-radius: 10px;
		padding: 16px;
		background: rgba(0, 18, 30, 0.55);
	}

	.help-panel.amber {
		border-color: rgba(255, 158, 0, 0.45);
		background: rgba(24, 14, 2, 0.45);
	}

	h3 {
		margin: 0 0 12px;
		display: flex;
		align-items: center;
		gap: 8px;
		font-family: var(--font-display);
		font-size: 0.98rem;
		color: var(--neon-ice);
	}

	.key-list,
	.mobile-list {
		list-style: none;
		padding: 0;
		margin: 0 0 12px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		font-size: 0.85rem;
		line-height: 1.45;
	}

	.key-list li {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.keys {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		align-items: center;
	}

	kbd {
		font-family: var(--font-mono);
		font-size: 0.74rem;
		padding: 2px 7px;
		border-radius: 4px;
		background: rgba(0, 240, 255, 0.14);
		border: 1px solid rgba(0, 240, 255, 0.55);
		color: var(--neon-cyan);
	}

	.help-note {
		margin: 8px 0 0;
		font-size: 0.83rem;
		color: var(--text-muted);
		line-height: 1.5;
	}

	.help-footer {
		margin-top: 18px;
		display: flex;
		justify-content: flex-end;
	}

	.confirm-btn {
		background: rgba(0, 240, 255, 0.18);
		border: 1px solid var(--neon-cyan);
		color: #fff;
		border-radius: 8px;
		padding: 9px 20px;
		font-family: var(--font-mono);
		cursor: pointer;
	}
</style>
