<script lang="ts">
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
</script>

{#if appState.transition !== 'idle'}
	<div class="morph-overlay" aria-live="polite">
		<div class="morph-grid"></div>
		<div class="morph-pill">
			{appState.transition === 'to-2d'
				? t('hud.morphTo2d', appState.lang)
				: t('hud.morphTo3d', appState.lang)}
		</div>
	</div>
{/if}

<style>
	.morph-overlay {
		position: fixed;
		inset: 0;
		z-index: 750;
		pointer-events: none;
		display: flex;
		align-items: center;
		justify-content: center;
		background: radial-gradient(circle at center, rgba(0, 240, 255, 0.08), rgba(0, 0, 0, 0.55));
		animation: fadePulse 0.58s ease forwards;
	}

	.morph-grid {
		position: absolute;
		inset: 0;
		background-image:
			linear-gradient(to right, rgba(0, 240, 255, 0.16) 1px, transparent 1px),
			linear-gradient(to bottom, rgba(0, 240, 255, 0.16) 1px, transparent 1px);
		background-size: 64px 64px;
		transform: perspective(600px) rotateX(45deg);
		opacity: 0.45;
	}

	.morph-pill {
		position: relative;
		padding: 10px 20px;
		border-radius: 999px;
		border: 1.5px solid var(--neon-cyan);
		background: rgba(0, 10, 18, 0.92);
		color: var(--neon-cyan);
		font-family: var(--font-mono);
		font-size: 0.8rem;
		letter-spacing: 0.12em;
		box-shadow: 0 0 28px rgba(0, 240, 255, 0.45);
	}

	@keyframes fadePulse {
		0% {
			opacity: 0;
		}
		25% {
			opacity: 1;
		}
		80% {
			opacity: 1;
		}
		100% {
			opacity: 0;
		}
	}
</style>
