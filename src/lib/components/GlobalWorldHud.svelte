<script lang="ts">
	import { Shield } from 'lucide-svelte';
	import { SKILL_KITS } from '$lib/engine/ActorSkillKit';
	import { t } from '$lib/i18n';
	import { appState } from '$lib/stores/appState.svelte';

	const hud = $derived(appState.combatHud);
	const kitInfo = $derived(SKILL_KITS[appState.playerKit]);
	const showRuleBar = $derived(
		(appState.mode === '3d' || appState.mode === 'arcade') &&
			(hud.combatActive || hud.botCount > 0 || appState.playerKit !== 'disc' || hud.ruleTags.length > 0)
	);
</script>

{#if appState.mode === '3d' || appState.mode === 'arcade'}
	<!-- Universal DE-SYNCED glitch overlay rendered identically across Lobby, Arena, and custom worlds -->
	{#if hud.desynced}
		<div class="global-desync-overlay" role="status" aria-live="assertive">
			<div class="global-desync-card">
				<strong>{t('arena3d.desyncTitle', appState.lang)}</strong>
				{#if hud.lastKiller}
					<span>{t('arena3d.desyncBy', appState.lang)} {hud.lastKiller}</span>
				{/if}
				<p>{t('arena3d.respawnIn', appState.lang)} {hud.desyncTimer.toFixed(1)}s</p>
			</div>
		</div>
	{/if}

	<!-- Compact generic rule, kit, bot, and lobby combat indicator -->
	{#if showRuleBar && !hud.desynced}
		<div class="global-rule-strip" aria-live="polite">
			{#each hud.ruleTags as tag}
				<span class="rule-badge" class:combat={tag === 'COMBAT'} class:purge={tag === 'PURGE'}>{tag}</span>
			{/each}

			<span class="rule-badge kit" style:border-color={kitInfo.color} style:color={kitInfo.color}>
				KIT: {appState.playerKit.toUpperCase()}
			</span>

			{#if hud.botCount > 0}
				<span class="rule-badge">BOTS: {hud.botCount}</span>
			{/if}

			{#if hud.sceneId === '3d-lobby' && hud.combatActive}
				<span class="rule-badge parry" class:active={hud.parryActive} class:ready={hud.parryCooldownPct >= 0.99}>
					<Shield size={11} /> [Q]
				</span>
				<span class="rule-badge score">K/D {hud.score}/{hud.deaths}</span>
			{/if}
		</div>
	{/if}
{/if}

<style>
	.global-desync-overlay {
		position: fixed;
		inset: 0;
		z-index: 560;
		background: repeating-linear-gradient(
			to bottom,
			rgba(255, 51, 85, 0.24) 0px,
			rgba(0, 0, 0, 0.72) 4px
		);
		display: flex;
		align-items: center;
		justify-content: center;
		pointer-events: none;
	}

	.global-desync-card {
		padding: 20px 28px;
		border-radius: 12px;
		border: 2px solid #ff3355;
		background: rgba(10, 2, 6, 0.94);
		text-align: center;
		color: #fff;
		font-family: var(--font-mono);
		box-shadow: 0 0 40px rgba(255, 51, 85, 0.5);
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.global-desync-card strong {
		font-family: var(--font-display);
		color: #ff6680;
		font-size: 1.25rem;
	}

	.global-desync-card p {
		margin: 0;
		color: var(--neon-cyan);
	}

	.global-rule-strip {
		position: fixed;
		left: 14px;
		top: 62px;
		z-index: 410;
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
		max-width: 60vw;
		pointer-events: none;
	}

	.rule-badge {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 7px;
		border-radius: 6px;
		border: 1px solid rgba(0, 240, 255, 0.34);
		background: rgba(2, 10, 18, 0.78);
		font-family: var(--font-mono);
		font-size: 0.64rem;
		color: var(--neon-ice);
	}

	.rule-badge.combat {
		border-color: rgba(255, 158, 0, 0.6);
		color: #ffd38a;
	}

	.rule-badge.purge {
		border-color: rgba(255, 51, 85, 0.75);
		color: #ff8aa0;
	}

	.rule-badge.parry.active {
		border-color: var(--neon-green);
		color: var(--neon-green);
		box-shadow: 0 0 10px rgba(0, 255, 157, 0.5);
	}

	.rule-badge.parry:not(.ready) {
		opacity: 0.55;
	}

	@media (max-width: 640px) {
		.global-rule-strip {
			top: 56px;
			left: 8px;
			max-width: 90vw;
		}
	}
</style>
