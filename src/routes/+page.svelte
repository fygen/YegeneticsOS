<script lang="ts">
	import { onMount } from 'svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { commandBus, initCommandNetworkBridge } from '$lib/engine/commandRegistry';
	import { networkManager } from '$lib/net/NetworkManager';
	import type { YegeneticsWorld } from '$lib/three/YegeneticsWorld';
	import ModePortal from '$lib/components/ModePortal.svelte';
	import TopNavbar from '$lib/components/TopNavbar.svelte';
	import YegeneticsScene from '$lib/components/YegeneticsScene.svelte';
	import Timeline2D from '$lib/components/Timeline2D.svelte';
	import ArcadeScene from '$lib/components/ArcadeScene.svelte';
	import FullscreenReader from '$lib/components/FullscreenReader.svelte';
	import HelpModal from '$lib/components/HelpModal.svelte';
	import ModeTransition from '$lib/components/ModeTransition.svelte';
	import DebugOverlay from '$lib/components/DebugOverlay.svelte';
	import TerminalOverlay from '$lib/components/TerminalOverlay.svelte';
	import PwaManager from '$lib/components/PwaManager.svelte';
	import NetworkDrawer from '$lib/components/NetworkDrawer.svelte';
	import GlobalWorldHud from '$lib/components/GlobalWorldHud.svelte';
	import SaveProfileModal from '$lib/components/SaveProfileModal.svelte';

	let worldRef: YegeneticsWorld | null = null;
	let entering2dFrom3d = $state(false);
	let entering3dFrom2d = $state(false);
	let exiting2dTo3d = $state(false);

	onMount(() => {
		void networkManager.bootstrapFromUrlOrAutoWifi();
		if (appState.saveTamperDetected) {
			appState.showToast('Signed save integrity check failed — reset to sealed defaults.', 4200);
		}
		return initCommandNetworkBridge();
	});

	$effect(() => {
		const speedMul = appState.effectiveSpeedMul;
		const jumpMul = appState.effectiveJumpMul;
		commandBus.getActiveScene()?.setBuffMultipliers(speedMul, jumpMul);
	});

	$effect(() => {
		networkManager.setCurrentScene(appState.mode);
	});

	function prefersReducedMotion(): boolean {
		return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	}

	async function switchMode(target: '3d' | '2d' | 'arcade' | 'portal') {
		if (target === appState.mode || appState.transition !== 'idle') return;
		appState.pdfMenuOpen = false;

		if (target === 'portal' || target === 'arcade') {
			entering2dFrom3d = false;
			entering3dFrom2d = false;
			exiting2dTo3d = false;
			appState.mode = target;
			return;
		}

		if (prefersReducedMotion()) {
			entering2dFrom3d = false;
			entering3dFrom2d = false;
			exiting2dTo3d = false;
			appState.mode = target;
			return;
		}

		// 3D -> 2D animated spatial morph
		if (appState.mode === '3d' && target === '2d') {
			appState.transition = 'to-2d';
			if (worldRef) {
				await worldRef.animateToTopDown(500);
			}
			entering2dFrom3d = true;
			entering3dFrom2d = false;
			appState.mode = '2d';
			setTimeout(() => {
				appState.transition = 'idle';
			}, 420);
			return;
		}

		// 2D -> 3D animated spatial morph
		if (appState.mode === '2d' && target === '3d') {
			appState.transition = 'to-3d';
			exiting2dTo3d = true;
			await new Promise((r) => setTimeout(r, 400));
			exiting2dTo3d = false;
			entering2dFrom3d = false;
			entering3dFrom2d = true;
			appState.mode = '3d';
			setTimeout(() => {
				appState.transition = 'idle';
			}, 520);
			return;
		}

		entering2dFrom3d = false;
		entering3dFrom2d = target === '3d';
		appState.mode = target;
	}
</script>

{#if appState.mode === 'portal'}
	<ModePortal onSelectMode={(m) => switchMode(m)} />
{:else}
	<TopNavbar onSwitchMode={switchMode} />

	{#if appState.mode === '3d'}
		<YegeneticsScene
			animateEntrance={entering3dFrom2d}
			onReady={(w) => {
				worldRef = w;
			}}
			onEnterArcade={() => switchMode('arcade')}
		/>
	{:else if appState.mode === '2d'}
		<Timeline2D enteringFrom3d={entering2dFrom3d} exitingTo3d={exiting2dTo3d} />
	{:else if appState.mode === 'arcade'}
		<ArcadeScene onExitTo3d={() => switchMode('3d')} />
	{/if}
{/if}

{#if appState.toastMessage}
	<div class="yg-toast" role="status">{appState.toastMessage}</div>
{/if}

<ModeTransition />
<FullscreenReader />
<GlobalWorldHud />
<SaveProfileModal />
<HelpModal />
<TerminalOverlay />
<PwaManager />
<NetworkDrawer />
<DebugOverlay />

<style>
	.yg-toast {
		position: fixed;
		left: 50%;
		top: 66px;
		transform: translateX(-50%);
		z-index: 960;
		padding: 9px 16px;
		border-radius: 999px;
		background: rgba(4, 14, 24, 0.96);
		border: 1.5px solid var(--neon-amber);
		color: #ffe0a3;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		max-width: 92vw;
		text-align: center;
		box-shadow: 0 0 22px rgba(255, 158, 0, 0.35);
	}
</style>
