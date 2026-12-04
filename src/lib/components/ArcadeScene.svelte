<script lang="ts">
	import { onMount } from 'svelte';
	import { Pause, Play, RotateCcw, Trophy, ArrowLeft, Sparkles, Radio } from 'lucide-svelte';
	import { appState, THEME_HEX } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { ArcadeHost } from '$lib/arcade/ArcadeHost';
	import { NeonRicochetGame } from '$lib/arcade/games/NeonRicochetGame';
	import type { ArcadeDifficulty, ArcadeHudState } from '$lib/types';

	interface Props {
		onExitTo3d: () => void;
	}

	let { onExitTo3d }: Props = $props();

	let viewportEl: HTMLDivElement | undefined = $state();
	let host: ArcadeHost | null = null;
	let game: NeonRicochetGame | null = null;
	let manualPaused = $state(false);

	let hud = $state<ArcadeHudState>({
		scorePlayer: 0,
		scoreAi: 0,
		rally: 0,
		discSpeed: 0,
		status: 'serving',
		unlockedIds: [],
		countdown: 0
	});

	const unlockedItems = $derived(
		appState.arcadeUnlockedIds
			.map((id) => appState.getItemById(id))
			.filter((x): x is NonNullable<typeof x> => Boolean(x))
	);

	const difficulties: ArcadeDifficulty[] = ['easy', 'normal', 'pro'];

	onMount(() => {
		if (!viewportEl) return;

		let h: ArcadeHost;
		try {
			h = new ArcadeHost(viewportEl, {
				items: appState.allItems,
				themeHex: THEME_HEX[appState.themePreset],
				difficulty: appState.arcadeDifficulty,
				quality: appState.quality,
				isTouch: appState.isTouchDevice,
				onHudUpdate: (nextHud) => {
					hud = nextHud;
				},
				onUnlockItem: (item) => {
					appState.unlockArcadeItem(item.id);
					appState.showToast(`★ ${item.title}`, 2000);
				},
				onTelemetry: (stats) => {
					appState.telemetry = stats;
				},
				onWebGLError: (err) => {
					const msg = err instanceof Error ? err.message : String(err);
					appState.webglDiagnostic = msg;
					appState.webglSupported = false;
					appState.pushDebugLog(`Arcade WebGL Err: ${msg}`);
					appState.showToast(t('hud.webglFallback', appState.lang), 3200);
					appState.mode = '2d';
				}
			});
		} catch {
			return;
		}

		const ricochet = new NeonRicochetGame();
		h.loadGame(ricochet);
		host = h;
		game = ricochet;

		return () => {
			h.dispose();
			host = null;
			game = null;
		};
	});

	// Pause game cleanly when any modal (FullscreenReader, Help, Terminal) opens
	$effect(() => {
		const modalOpen = Boolean(appState.readerItemId || appState.helpOpen || appState.terminalOpen || appState.pdfMenuOpen);
		if (game) {
			game.setPaused(manualPaused || modalOpen);
		}
	});

	$effect(() => {
		const q = appState.quality;
		if (host) host.setQuality(q);
	});

	$effect(() => {
		const hex = THEME_HEX[appState.themePreset];
		if (host) host.setThemeColor(hex);
	});

	$effect(() => {
		const diff = appState.arcadeDifficulty;
		if (host) host.setDifficulty(diff);
	});

	function togglePause() {
		manualPaused = !manualPaused;
		game?.setPaused(manualPaused);
	}

	function handleRestart() {
		manualPaused = false;
		game?.setPaused(false);
		game?.restart();
	}

	function stopTouch(e: TouchEvent) {
		e.stopPropagation();
	}
</script>

<div class="arcade-root">
	<div bind:this={viewportEl} class="arcade-viewport"></div>

	<!-- Top Scoreboard HUD -->
	<div class="arcade-hud-top" role="toolbar" tabindex="-1" aria-label="Arcade Scoreboard" ontouchstart={stopTouch}>
		<div class="score-pill">
			<span class="side-you">{t('arcade.you', appState.lang)}</span>
			<strong class="score-nums">{hud.scorePlayer} : {hud.scoreAi}</strong>
			<span class="side-ai">{t('arcade.ai', appState.lang)}</span>
			<span class="rally-tag">{t('arcade.rally', appState.lang)} {hud.rally}</span>
		</div>

		<div class="hud-actions">
			<div class="diff-group">
				{#each difficulties as diff}
					<button
						type="button"
						class="diff-btn"
						class:active={appState.arcadeDifficulty === diff}
						onclick={() => (appState.arcadeDifficulty = diff)}
					>
						{t(`arcade.${diff}`, appState.lang)}
					</button>
				{/each}
			</div>

			<button type="button" class="hud-icon-btn" onclick={togglePause} aria-label="Pause/Resume">
				{#if manualPaused}
					<Play size={15} />
				{:else}
					<Pause size={15} />
				{/if}
			</button>

			<button type="button" class="hud-icon-btn" onclick={handleRestart} aria-label={t('arcade.restart', appState.lang)}>
				<RotateCcw size={15} />
			</button>
		</div>
	</div>

	<!-- Serve Prompt -->
	{#if hud.status === 'serving' && !manualPaused}
		<div class="serve-banner" aria-live="polite">
			<strong>{t('arcade.servePrompt', appState.lang)}</strong>
			<span>{t('arcade.controlsHint', appState.lang)}</span>
		</div>
	{/if}

	<!-- Victory / Defeat Overlay -->
	{#if hud.status === 'won' || hud.status === 'lost'}
		<div class="match-overlay" role="dialog" tabindex="-1" aria-modal="true" aria-label="Match Result" ontouchstart={stopTouch}>
			<div class="match-card" class:won={hud.status === 'won'}>
				<Trophy size={34} />
				<h2>{hud.status === 'won' ? t('arcade.victory', appState.lang) : t('arcade.defeat', appState.lang)}</h2>
				<p class="final-score">{t('arcade.you', appState.lang)} {hud.scorePlayer} — {hud.scoreAi} {t('arcade.ai', appState.lang)}</p>

				<div class="match-btns">
					<button type="button" class="m-btn primary" onclick={handleRestart}>
						<RotateCcw size={15} />
						<span>{t('arcade.playAgain', appState.lang)}</span>
					</button>
					<button type="button" class="m-btn" onclick={onExitTo3d}>
						<ArrowLeft size={15} />
						<span>{t('arcade.backTo3d', appState.lang)}</span>
					</button>
				</div>

				<div class="p2p-soon">
					<Radio size={14} />
					<span>{t('arcade.multiplayerSoon', appState.lang)}</span>
				</div>
			</div>
		</div>
	{/if}

	<!-- Bottom Unlocked CV Intel Tray -->
	<div class="unlocked-tray" role="region" aria-label={t('arcade.unlockedTitle', appState.lang)} ontouchstart={stopTouch}>
		<span class="tray-title"><Sparkles size={13} /> {t('arcade.unlockedTitle', appState.lang)}:</span>
		{#if unlockedItems.length === 0}
			<span class="tray-empty">{t('arcade.unlockedEmpty', appState.lang)}</span>
		{:else}
			<div class="tray-chips">
				{#each unlockedItems as item}
					<button type="button" class="unlock-chip" onclick={() => appState.openReader(item.id)}>
						{item.title}
					</button>
				{/each}
			</div>
		{/if}
	</div>
</div>

<style>
	.arcade-root {
		position: fixed;
		inset: 0;
		height: 100dvh;
		background: #000;
		overflow: hidden;
		overscroll-behavior: none;
	}

	.arcade-viewport {
		position: absolute;
		inset: 0;
		touch-action: none;
	}

	.arcade-hud-top {
		position: fixed;
		top: 64px;
		left: 12px;
		right: 12px;
		z-index: 440;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		flex-wrap: wrap;
		pointer-events: none;
	}

	.score-pill,
	.hud-actions {
		pointer-events: auto;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 12px;
		border-radius: 10px;
		background: rgba(2, 10, 18, 0.9);
		border: 1px solid rgba(0, 240, 255, 0.45);
		font-family: var(--font-mono);
	}

	.side-you {
		color: var(--neon-cyan);
		font-size: 0.74rem;
		font-weight: 700;
	}

	.side-ai {
		color: var(--neon-amber);
		font-size: 0.74rem;
		font-weight: 700;
	}

	.score-nums {
		font-family: var(--font-display);
		font-size: 1.05rem;
		color: #fff;
		letter-spacing: 0.08em;
	}

	.rally-tag {
		font-size: 0.7rem;
		color: var(--text-muted);
		border-left: 1px solid rgba(0, 240, 255, 0.25);
		padding-left: 8px;
	}

	.diff-group {
		display: flex;
		gap: 4px;
	}

	.diff-btn {
		padding: 4px 8px;
		border-radius: 5px;
		border: 1px solid rgba(0, 240, 255, 0.3);
		background: transparent;
		color: var(--text-muted);
		font-family: var(--font-mono);
		font-size: 0.7rem;
		cursor: pointer;
	}

	.diff-btn.active {
		border-color: var(--neon-cyan);
		background: rgba(0, 240, 255, 0.2);
		color: #fff;
	}

	.hud-icon-btn {
		width: 30px;
		height: 30px;
		border-radius: 6px;
		border: 1px solid rgba(0, 240, 255, 0.45);
		background: rgba(0, 20, 34, 0.85);
		color: var(--neon-ice);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
	}

	.serve-banner {
		position: fixed;
		left: 50%;
		bottom: 72px;
		transform: translateX(-50%);
		z-index: 430;
		pointer-events: none;
		padding: 10px 16px;
		border-radius: 10px;
		background: rgba(2, 12, 22, 0.9);
		border: 1px solid var(--neon-cyan);
		text-align: center;
		display: flex;
		flex-direction: column;
		gap: 3px;
		max-width: 90vw;
	}

	.serve-banner strong {
		font-family: var(--font-mono);
		font-size: 0.8rem;
		color: var(--neon-ice);
	}

	.serve-banner span {
		font-size: 0.72rem;
		color: var(--text-muted);
	}

	.unlocked-tray {
		position: fixed;
		left: 12px;
		right: 12px;
		bottom: max(12px, env(safe-area-inset-bottom));
		z-index: 440;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 7px 12px;
		border-radius: 10px;
		background: rgba(2, 10, 18, 0.92);
		border: 1px solid rgba(255, 158, 0, 0.45);
		overflow-x: auto;
		font-family: var(--font-mono);
	}

	.tray-title {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: 0.72rem;
		color: var(--neon-amber);
		white-space: nowrap;
	}

	.tray-empty {
		font-size: 0.72rem;
		color: var(--text-muted);
		white-space: nowrap;
	}

	.tray-chips {
		display: flex;
		gap: 6px;
	}

	.unlock-chip {
		padding: 4px 10px;
		border-radius: 999px;
		border: 1px solid var(--neon-cyan);
		background: rgba(0, 240, 255, 0.14);
		color: #fff;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		cursor: pointer;
		white-space: nowrap;
	}

	.match-overlay {
		position: fixed;
		inset: 0;
		z-index: 520;
		background: rgba(0, 0, 0, 0.78);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}

	.match-card {
		width: min(460px, 100%);
		background: rgba(3, 10, 18, 0.97);
		border: 1.5px solid var(--neon-amber);
		border-radius: 14px;
		padding: 24px;
		text-align: center;
		color: #fff;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 12px;
	}

	.match-card.won {
		border-color: var(--neon-cyan);
		box-shadow: 0 0 38px rgba(0, 240, 255, 0.25);
	}

	.match-card h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.35rem;
	}

	.final-score {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 1rem;
		color: var(--neon-ice);
	}

	.match-btns {
		display: flex;
		gap: 10px;
		flex-wrap: wrap;
		justify-content: center;
		margin-top: 6px;
	}

	.m-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 9px 16px;
		border-radius: 8px;
		border: 1px solid rgba(0, 240, 255, 0.45);
		background: rgba(0, 20, 34, 0.85);
		color: #fff;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		cursor: pointer;
	}

	.m-btn.primary {
		border-color: var(--neon-cyan);
		background: rgba(0, 240, 255, 0.22);
	}

	.p2p-soon {
		margin-top: 6px;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 5px 10px;
		border-radius: 999px;
		border: 1px dashed rgba(180, 76, 255, 0.65);
		color: #e4baff;
		font-family: var(--font-mono);
		font-size: 0.7rem;
	}

	@media (orientation: landscape) and (max-height: 540px) {
		.arcade-hud-top {
			top: 48px;
		}
		.serve-banner {
			bottom: 54px;
			padding: 6px 12px;
		}
	}
</style>
