<script lang="ts">
	import { Shield } from 'lucide-svelte';
	import { SKILL_KITS } from '$lib/engine/ActorSkillKit';
	import { t } from '$lib/i18n';
	import { appState } from '$lib/stores/appState.svelte';

	const hud = $derived(appState.combatHud);
	const kitInfo = $derived(SKILL_KITS[appState.playerKit]);
	const purgeHud = $derived(hud.purgeHud);
	const showRuleBar = $derived(
		appState.mode === '3d' || appState.mode === 'arcade'
			? hud.combatActive || hud.botCount > 0 || appState.playerKit !== 'disc' || hud.ruleTags.length > 0 || Boolean(hud.trailsActive)
			: appState.mode === 'custom' && (hud.combatActive || Boolean(hud.purgeHud?.active) || Boolean(hud.trailsActive) || Boolean(hud.weatherLabel))
	);

	let ruleStripEl: HTMLDivElement | null = $state(null);

	$effect(() => {
		if (typeof document === 'undefined') return;
		void appState.navbarCollapsed;
		const el = ruleStripEl;
		const visible = showRuleBar && !hud.desynced && el !== null;
		const syncOffset = () => {
			const baseTop = appState.navbarCollapsed ? 34 : 64;
			if (!el || !visible) {
				document.documentElement.style.setProperty('--hud-rule-bottom', `${baseTop}px`);
				return;
			}
			const rect = el.getBoundingClientRect();
			const bottom = Math.max(baseTop, Math.ceil(rect.bottom + 8));
			document.documentElement.style.setProperty('--hud-rule-bottom', `${bottom}px`);
		};
		syncOffset();
		const raf = typeof requestAnimationFrame !== 'undefined' ? requestAnimationFrame(syncOffset) : 0;
		if (!el || !visible) {
			return () => {
				if (raf) cancelAnimationFrame(raf);
			};
		}
		const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncOffset) : null;
		ro?.observe(el);
		window.addEventListener('resize', syncOffset);
		return () => {
			if (raf) cancelAnimationFrame(raf);
			ro?.disconnect();
			window.removeEventListener('resize', syncOffset);
		};
	});

	function setTrailLife(sec: number) {
		appState.applySceneRulePatch({ trailLifeSec: sec });
	}
</script>

{#if appState.mode === '3d' || appState.mode === 'arcade' || appState.mode === 'custom'}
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
		<div class="global-rule-strip" bind:this={ruleStripEl} aria-live="polite">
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

			{#if hud.trailsActive}
				<span class="trail-life-group" role="group" aria-label={t('builder.trailLife', appState.lang)}>
					<span class="tl-label">{hud.trailRemainingSec != null ? `${hud.trailRemainingSec.toFixed(1)}s` : (hud.trailLifeSec === 0 ? '∞' : `${hud.trailLifeSec ?? 8}s`)}</span>
					<button type="button" class="tl-btn" class:active={(hud.trailLifeSec ?? 8) > 0 && (hud.trailLifeSec ?? 8) <= 8} onclick={() => setTrailLife(8)}>8s</button>
					<button type="button" class="tl-btn" class:active={(hud.trailLifeSec ?? 8) >= 12} onclick={() => setTrailLife(15)}>15s</button>
					<button type="button" class="tl-btn" class:active={hud.trailLifeSec === 0} onclick={() => setTrailLife(0)}>∞</button>
				</span>
			{/if}

			{#if hud.weatherLabel}
				<span class="rule-badge" class:shielded={hud.weatherShielded} class:storm={!hud.weatherShielded && hud.weatherLabel.includes('DDOS')}>
					{hud.weatherLabel}
				</span>
			{/if}
		</div>
	{/if}

	{#if hud.hoveredDaemonLabel && !hud.desynced}
		<div class="daemon-hover-pill" role="status" aria-live="polite">
			{hud.hoveredDaemonLabel} · [E]
		</div>
	{/if}

	{#if purgeHud?.active && !hud.desynced}
		<div class="purge-hud-bar" role="status" aria-live="polite">
			<span class="ph-mode">{purgeHud.variant === 'dino-run' ? 'DINO-RUN' : purgeHud.variant === 'escape' ? 'ESCAPE' : 'GLITCH'}</span>
			<span class="ph-stat">W{purgeHud.wave}</span>
			<span class="ph-stat">{purgeHud.elapsedSec.toFixed(1)}s</span>
			{#if purgeHud.variant === 'dino-run'}
				<span class="ph-stat">DIST:{(purgeHud.distanceM ?? 0).toFixed(0)}m</span>
				<span class="ph-stat">WALL:{(purgeHud.wallDistM ?? 0).toFixed(0)}m</span>
			{:else}
				<span class="ph-stat">Y:{purgeHud.altitudeM.toFixed(0)}m (MAX {purgeHud.bestAltitudeM.toFixed(0)}m)</span>
				{#if purgeHud.variant === 'glitch'}
					<span class="ph-stat">R:{purgeHud.safeRadius.toFixed(0)}m</span>
				{:else}
					<span class="ph-stat">VOID:{purgeHud.voidY.toFixed(0)}m</span>
				{/if}
			{/if}
			{#if purgeHud.endless}<span class="ph-tag">∞</span>{/if}
			{#if purgeHud.hardcore}<span class="ph-tag">HC</span>{/if}
			{#if purgeHud.warningText}
				<span class="ph-warn">{purgeHud.warningText}</span>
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
		top: var(--hud-rule-top, 56px);
		z-index: 410;
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
		max-width: min(52vw, 520px);
		pointer-events: none;
		transition: top 0.2s ease;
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

	.rule-badge.shielded {
		border-color: var(--neon-green);
		color: var(--neon-green);
		box-shadow: 0 0 8px rgba(0, 255, 157, 0.35);
	}

	.rule-badge.storm {
		border-color: rgba(255, 51, 85, 0.85);
		color: #ff8aa0;
		animation: phBlink 0.7s ease-in-out infinite alternate;
	}

	.trail-life-group {
		pointer-events: auto;
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 1px 5px;
		border-radius: 6px;
		border: 1px solid rgba(255, 158, 0, 0.55);
		background: rgba(14, 8, 2, 0.85);
		font-family: var(--font-mono);
		font-size: 0.62rem;
		color: #ffd38a;
	}

	.tl-label {
		min-width: 28px;
		text-align: center;
		font-weight: 700;
	}

	.tl-btn {
		border: 1px solid rgba(255, 158, 0, 0.35);
		background: rgba(0, 0, 0, 0.35);
		color: #ffd38a;
		font-family: var(--font-mono);
		font-size: 0.6rem;
		padding: 1px 5px;
		border-radius: 4px;
		cursor: pointer;
	}

	.tl-btn.active {
		background: rgba(255, 158, 0, 0.28);
		border-color: #ff9e00;
		color: #fff;
		font-weight: 800;
	}

	.daemon-hover-pill {
		position: fixed;
		left: 50%;
		bottom: 84px;
		transform: translateX(-50%);
		z-index: 411;
		padding: 4px 12px;
		border-radius: 999px;
		border: 1px solid rgba(0, 240, 255, 0.7);
		background: rgba(2, 12, 22, 0.9);
		color: var(--neon-cyan);
		font-family: var(--font-mono);
		font-size: 0.68rem;
		pointer-events: none;
		box-shadow: 0 0 12px rgba(0, 240, 255, 0.3);
	}

	@media (max-width: 640px) {
		.global-rule-strip {
			top: var(--hud-rule-top, 52px);
			left: 10px;
			max-width: calc(100vw - 130px);
		}
	}

	.purge-hud-bar {
		position: fixed;
		left: 50%;
		top: 62px;
		transform: translateX(-50%);
		z-index: 412;
		display: inline-flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
		padding: 5px 12px;
		border-radius: 999px;
		background: rgba(24, 4, 12, 0.92);
		border: 1.5px solid rgba(255, 51, 85, 0.85);
		color: #ffd5de;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		pointer-events: none;
		box-shadow: 0 0 18px rgba(255, 34, 85, 0.35);
	}

	.ph-mode {
		font-weight: 800;
		color: #ff6685;
	}

	.ph-tag {
		padding: 1px 5px;
		border-radius: 4px;
		background: rgba(255, 51, 85, 0.28);
		color: #fff;
		font-weight: 700;
	}

	.ph-warn {
		color: #ffe600;
		font-weight: 800;
		animation: phBlink 0.7s ease-in-out infinite alternate;
	}

	@keyframes phBlink {
		from { opacity: 0.55; }
		to { opacity: 1; }
	}
</style>
