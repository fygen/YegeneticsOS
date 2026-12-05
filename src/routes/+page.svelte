<script lang="ts">
	import { onMount } from 'svelte';
	import { appState, THEME_HEX } from '$lib/stores/appState.svelte';
	import { soundEngine } from '$lib/audio/SoundEngine';
	import { networkManager } from '$lib/net/NetworkManager';
	import type { DiscArena3D } from '$lib/arcade/DiscArena3D';
	import type { GravityMode } from '$lib/types';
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

	let worldRef: YegeneticsWorld | null = null;
	let arenaRef: DiscArena3D | null = null;
	let entering2dFrom3d = $state(false);
	let entering3dFrom2d = $state(false);
	let exiting2dTo3d = $state(false);

	onMount(() => {
		void networkManager.bootstrapFromUrlOrAutoWifi();
		const unsubAdmin = networkManager.onAdminCommand((cmd) => {
			const targetLow = cmd.target.trim().toLowerCase();
			const selfLow = appState.netNickname.trim().toLowerCase();
			if (targetLow !== 'all' && targetLow !== selfLow) return;

			if (cmd.action === 'gravity' && cmd.value) {
				const gm = cmd.value as GravityMode;
				appState.setGravity(gm);
				worldRef?.setGravityMode(gm);
				arenaRef?.setGravityMode(gm);
				appState.showToast(`[ADMIN] Gravity -> ${gm.toUpperCase()}`, 2600);
			} else if (cmd.action === 'summon' && typeof cmd.x === 'number' && typeof cmd.z === 'number') {
				worldRef?.teleportToCoords(cmd.x, cmd.y ?? 1.75, cmd.z);
				arenaRef?.teleportToCoords(cmd.x, cmd.y ?? 1.75, cmd.z);
				soundEngine.playRespawn();
				appState.showToast(`[ADMIN ${cmd.fromName}] Summoned`, 2400);
			} else if (cmd.action === 'gift') {
				const amt = cmd.amount ?? 100;
				appState.addCredits(amt);
				appState.addEnergy(100);
				soundEngine.playEnergyPickup();
				appState.showToast(`[ADMIN ${cmd.fromName}] +${amt} CR · Full Energy`, 3000);
			} else if (cmd.action === 'grant' && cmd.value) {
				const key = cmd.value as 'speed' | 'jump' | 'energy' | 'vip';
				appState.setBuff(key, true);
				soundEngine.playAdminChime();
				appState.showToast(`[ADMIN ${cmd.fromName}] Buff -> ${key.toUpperCase()}`, 3000);
			} else if (cmd.action === 'revoke') {
				appState.clearBuffs();
				appState.showToast(`[ADMIN ${cmd.fromName}] Buffs cleared`, 2400);
			} else if (cmd.action === 'say' && cmd.value) {
				soundEngine.playAdminChime();
				appState.showToast(`[ADMIN ${cmd.fromName}] ${cmd.value}`, 4200);
			}
		});
		return () => unsubAdmin();
	});

	$effect(() => {
		const speedMul = appState.buffs.speedBoost ? 1.55 : 1;
		const jumpMul = appState.buffs.superJump ? 1.45 : 1;
		worldRef?.setBuffMultipliers(speedMul, jumpMul);
		arenaRef?.setBuffMultipliers(speedMul, jumpMul);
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
		<ArcadeScene
			onExitTo3d={() => switchMode('3d')}
			onArenaReady={(a) => {
				arenaRef = a;
			}}
		/>
	{/if}
{/if}

{#if appState.toastMessage}
	<div class="yg-toast" role="status">{appState.toastMessage}</div>
{/if}

<ModeTransition />
<FullscreenReader />
<HelpModal />
<TerminalOverlay
	onTeleport={(q) => worldRef?.teleportToQuery(q) ?? null}
	onThemeChange={(preset) => {
		worldRef?.setThemeColor(THEME_HEX[preset]);
		arenaRef?.setThemeColor(THEME_HEX[preset]);
	}}
	onGravityChange={(mode) => {
		worldRef?.setGravityMode(mode);
		arenaRef?.setGravityMode(mode);
	}}
	onSpawnCycle={() => worldRef?.spawnCycleNearPlayer() ?? false}
	onDismount={() => {
		if (appState.mountedVehicle !== 'none') worldRef?.toggleMountCycle();
	}}
	onGetPlayerPos={() =>
		appState.mode === '3d'
			? (worldRef?.getPlayerPosition() ?? null)
			: appState.mode === 'arcade'
				? (arenaRef?.getPlayerPosition() ?? null)
				: null}
/>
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
