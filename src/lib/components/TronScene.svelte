<script lang="ts">
	import { onMount } from 'svelte';
	import { Crosshair, Maximize2 } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { TronWorld } from '$lib/three/TronWorld';
	import MobileControls from './MobileControls.svelte';

	interface Props {
		onReady?: (world: TronWorld) => void;
		animateEntrance?: boolean;
	}

	let { onReady, animateEntrance = false }: Props = $props();

	let viewportEl: HTMLDivElement | undefined = $state();
	let world: TronWorld | null = null;

	const nearestItem = $derived(appState.getItemById(appState.nearestItemId));
	const items = $derived(appState.allItems);

	onMount(() => {
		if (!viewportEl) return;

		const instance = new TronWorld(viewportEl, {
			onOpenFullscreen: (id) => {
				instance.getControls().exitPointerLock();
				appState.openReader(id);
			},
			onNearestChange: (id) => {
				appState.nearestItemId = id;
			},
			onFpsChange: (locked) => {
				appState.fpsLock = locked;
			},
			isModalOpen: () => Boolean(appState.readerItemId || appState.helpOpen || appState.pdfMenuOpen)
		});

		world = instance;
		instance.buildWorld(
			appState.localeBundle.profile,
			appState.allItems,
			appState.pdfsForCurrentLang,
			appState.lang
		);

		if (animateEntrance) {
			instance.animateFromTopDown(600);
		}
		onReady?.(instance);

		return () => {
			instance.dispose();
			world = null;
			appState.nearestItemId = null;
			appState.fpsLock = false;
		};
	});

	// Rebuild 3D wall HTML cleanly when language switches
	$effect(() => {
		const lang = appState.lang;
		const bundle = appState.localeBundle;
		const pdfs = appState.pdfsForCurrentLang;
		if (world) {
			world.buildWorld(bundle.profile, bundle.items, pdfs, lang);
		}
	});
</script>

<div class="scene-root">
	<div bind:this={viewportEl} class="viewport"></div>

	<!-- Proximity prompt to open Fullscreen Reader with [E] or click -->
	{#if nearestItem && !appState.readerItemId}
		<button
			type="button"
			class="proximity-banner"
			onclick={() => appState.openReader(nearestItem.id)}
		>
			<Maximize2 size={16} />
			<span>{t('hud.pressE', appState.lang)} — <strong>{nearestItem.title}</strong></span>
		</button>
	{/if}

	<!-- Quick Timeline Jump Rail -->
	<aside class="jump-rail" aria-label={t('hud.jumpTo', appState.lang)}>
		<button
			type="button"
			class="jump-dot about"
			onclick={() => world?.jumpToItem('__about__')}
			title={t('hud.aboutMonolith', appState.lang)}
		>
			START
		</button>
		{#each items as item}
			<button
				type="button"
				class="jump-dot"
				class:active={appState.nearestItemId === item.id}
				class:project={item.type === 'project'}
				class:education={item.type === 'education'}
				onclick={() => world?.jumpToItem(item.id)}
				title={`${item.dateLabel} — ${item.title}`}
			>
				{item.start_date.slice(0, 4) || item.date.slice(0, 4)}
			</button>
		{/each}
	</aside>

	<!-- Desktop Hybrid Look / FPS toggle hint -->
	{#if !appState.isTouchDevice}
		<div class="desktop-hint">
			<span class="hint-text">
				{appState.fpsLock ? t('hud.fpsHint', appState.lang) : t('hud.dragLook', appState.lang)}
			</span>
			<button
				type="button"
				class="fps-btn"
				onclick={() => world?.getControls().togglePointerLock()}
			>
				<Crosshair size={14} />
				<span>{appState.fpsLock ? t('hud.exitFps', appState.lang) : t('hud.enterFps', appState.lang)}</span>
			</button>
		</div>
	{:else}
		<MobileControls
			onJoystick={(x, y) => world?.getControls().setJoystickVector(x, y)}
			onLookDelta={(dx, dy) => world?.getControls().addLookDelta(dx, dy)}
			onJump={() => world?.getControls().triggerJump()}
			onInteract={() => {
				if (nearestItem) appState.openReader(nearestItem.id);
			}}
			hasNearest={Boolean(nearestItem)}
		/>
	{/if}
</div>

<style>
	.scene-root {
		position: fixed;
		inset: 0;
		background: #000;
		overflow: hidden;
	}

	.viewport {
		position: absolute;
		inset: 0;
		touch-action: none;
	}

	.proximity-banner {
		position: fixed;
		left: 50%;
		bottom: 24px;
		transform: translateX(-50%);
		z-index: 440;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 10px 18px;
		border-radius: 999px;
		background: rgba(2, 12, 22, 0.92);
		border: 1.5px solid var(--neon-cyan);
		color: var(--neon-ice);
		font-family: var(--font-mono);
		font-size: 0.8rem;
		cursor: pointer;
		box-shadow: 0 0 24px rgba(0, 240, 255, 0.35);
		max-width: 90vw;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	@media (max-width: 768px) {
		.proximity-banner {
			bottom: 148px;
			font-size: 0.72rem;
		}
	}

	.jump-rail {
		position: fixed;
		right: 12px;
		top: 72px;
		z-index: 430;
		display: flex;
		flex-direction: column;
		gap: 5px;
		max-height: calc(100vh - 220px);
		overflow-y: auto;
		padding: 4px;
	}

	.jump-dot {
		padding: 4px 7px;
		border-radius: 5px;
		background: rgba(0, 12, 22, 0.78);
		border: 1px solid rgba(0, 240, 255, 0.35);
		color: var(--neon-cyan);
		font-family: var(--font-mono);
		font-size: 0.66rem;
		cursor: pointer;
		transition: 0.15s ease;
	}

	.jump-dot.project {
		border-color: rgba(255, 158, 0, 0.45);
		color: var(--neon-amber);
	}

	.jump-dot.education {
		border-color: rgba(180, 76, 255, 0.45);
		color: #d69bff;
	}

	.jump-dot.about {
		color: #fff;
		border-color: rgba(224, 251, 255, 0.55);
	}

	.jump-dot.active,
	.jump-dot:hover {
		transform: scale(1.06);
		box-shadow: 0 0 12px currentColor;
	}

	.desktop-hint {
		position: fixed;
		left: 16px;
		bottom: 18px;
		z-index: 430;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 7px 12px;
		border-radius: 8px;
		background: rgba(0, 10, 18, 0.8);
		border: 1px solid rgba(0, 240, 255, 0.3);
	}

	.hint-text {
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: var(--text-muted);
	}

	.fps-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		background: rgba(0, 240, 255, 0.14);
		border: 1px solid rgba(0, 240, 255, 0.5);
		color: var(--neon-cyan);
		border-radius: 6px;
		padding: 4px 9px;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		cursor: pointer;
	}
</style>
