<script lang="ts">
	import { appState } from '$lib/stores/appState.svelte';
	import type { TronWorld } from '$lib/three/TronWorld';
	import ModePortal from '$lib/components/ModePortal.svelte';
	import TopNavbar from '$lib/components/TopNavbar.svelte';
	import TronScene from '$lib/components/TronScene.svelte';
	import Timeline2D from '$lib/components/Timeline2D.svelte';
	import FullscreenReader from '$lib/components/FullscreenReader.svelte';
	import HelpModal from '$lib/components/HelpModal.svelte';
	import ModeTransition from '$lib/components/ModeTransition.svelte';

	let worldRef: TronWorld | null = null;
	let entering2dFrom3d = $state(false);
	let entering3dFrom2d = $state(false);
	let exiting2dTo3d = $state(false);

	function prefersReducedMotion(): boolean {
		return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	}

	async function switchMode(target: '3d' | '2d' | 'portal') {
		if (target === appState.mode || appState.transition !== 'idle') return;
		appState.pdfMenuOpen = false;

		if (target === 'portal') {
			appState.mode = 'portal';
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
				await worldRef.animateToTopDown(520);
			}
			entering2dFrom3d = true;
			entering3dFrom2d = false;
			appState.mode = '2d';
			setTimeout(() => {
				appState.transition = 'idle';
			}, 450);
			return;
		}

		// 2D -> 3D animated spatial morph
		if (appState.mode === '2d' && target === '3d') {
			appState.transition = 'to-3d';
			exiting2dTo3d = true;
			await new Promise((r) => setTimeout(r, 420));
			exiting2dTo3d = false;
			entering2dFrom3d = false;
			entering3dFrom2d = true;
			appState.mode = '3d';
			setTimeout(() => {
				appState.transition = 'idle';
			}, 550);
			return;
		}

		// Portal -> 3D / 2D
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
		<TronScene
			animateEntrance={entering3dFrom2d}
			onReady={(w) => {
				worldRef = w;
			}}
		/>
	{:else if appState.mode === '2d'}
		<Timeline2D enteringFrom3d={entering2dFrom3d} exitingTo3d={exiting2dTo3d} />
	{/if}
{/if}

<ModeTransition />
<FullscreenReader />
<HelpModal />
