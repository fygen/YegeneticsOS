<script lang="ts">
	import { onMount } from 'svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { commandBus, initCommandNetworkBridge } from '$lib/engine/commandRegistry';
	import { createStarterMap, mapSlotStore } from '$lib/engine/MapSlotStore';
	import { networkManager } from '$lib/net/NetworkManager';
	import { t } from '$lib/i18n';
	import type { YegeneticsWorld } from '$lib/three/YegeneticsWorld';
	import ModePortal from '$lib/components/ModePortal.svelte';
	import TopNavbar from '$lib/components/TopNavbar.svelte';
	import YegeneticsScene from '$lib/components/YegeneticsScene.svelte';
	import Timeline2D from '$lib/components/Timeline2D.svelte';
	import ArcadeScene from '$lib/components/ArcadeScene.svelte';
	import CustomWorldScene from '$lib/components/CustomWorldScene.svelte';
	import FullscreenReader from '$lib/components/FullscreenReader.svelte';
	import HelpModal from '$lib/components/HelpModal.svelte';
	import ModeTransition from '$lib/components/ModeTransition.svelte';
	import DebugOverlay from '$lib/components/DebugOverlay.svelte';
	import TerminalOverlay from '$lib/components/TerminalOverlay.svelte';
	import PwaManager from '$lib/components/PwaManager.svelte';
	import NetworkDrawer from '$lib/components/NetworkDrawer.svelte';
	import GlobalWorldHud from '$lib/components/GlobalWorldHud.svelte';
	import SaveProfileModal from '$lib/components/SaveProfileModal.svelte';
	import PortalSlotModal from '$lib/components/PortalSlotModal.svelte';
	import OsmPortalModal from '$lib/components/OsmPortalModal.svelte';
	import GameMenuModal from '$lib/components/GameMenuModal.svelte';
	import MobileHudEditor from '$lib/components/MobileHudEditor.svelte';

	let worldRef: YegeneticsWorld | null = null;
	let entering2dFrom3d = $state(false);
	let entering3dFrom2d = $state(false);
	let exiting2dTo3d = $state(false);

	onMount(() => {
		void networkManager.bootstrapFromUrlOrAutoWifi();
		if (appState.saveTamperDetected) {
			appState.showToast('Signed save integrity check failed — reset to sealed defaults.', 4200);
		}
		const unsubBridge = initCommandNetworkBridge();
		const unsubMap = networkManager.onCustomMapReceived((ev) => {
			if (appState.pendingJoinPeerId && ev.fromId === appState.pendingJoinPeerId) {
				appState.clearPendingJoin();
				const livePeer = appState.netPeers.find((p) => p.id === ev.fromId);
				const targetPose = livePeer
					? {
							peerId: livePeer.id,
							name: livePeer.name,
							x: livePeer.x,
							y: livePeer.y,
							z: livePeer.z,
							yaw: livePeer.yaw
						}
					: appState.pendingJoinTargetPose;
				appState.netDrawerOpen = false;
				appState.portalModalOpen = false;
				appState.osmModalOpen = false;
				appState.openCustomMap(ev.map, {
					slotIndex: null,
					builder: false,
					isHost: false,
					hostPeerId: ev.fromId,
					allowGuestBuild: livePeer?.allowGuestBuild ?? true,
					spawnBesidePeer: targetPose
				});
				appState.showToast(`⚡ ${ev.fromName} — ${ev.map.name}`, 2400);
				return;
			}
			if (appState.mode === 'custom' && !ev.autoPull && !appState.activeCustomIsHost) {
				appState.openCustomMap(ev.map, {
					slotIndex: appState.activeCustomSlotIndex,
					builder: false,
					isHost: false,
					hostPeerId: ev.fromId,
					allowGuestBuild: appState.customCoopBuild
				});
				appState.showToast(`[${ev.fromName}] ${ev.map.name} (SYNC)`, 2200);
				return;
			}
			appState.pendingP2pMap = {
				fromId: ev.fromId,
				fromName: ev.fromName,
				map: ev.map,
				receivedAt: Date.now()
			};
			appState.showToast(`[${ev.fromName}] ${ev.map.name} (.json)`, 3400);
		});

		const onGlobalKeyDown = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			if (typeof document !== 'undefined' && document.pointerLockElement) return;
			if (appState.readerItemId) return;
			if (appState.mobileHudEditorOpen) {
				appState.mobileHudEditorOpen = false;
				return;
			}
			if (appState.terminalOpen) {
				appState.terminalOpen = false;
				return;
			}
			if (appState.helpOpen) {
				appState.helpOpen = false;
				return;
			}
			if (appState.saveModalOpen) {
				appState.saveModalOpen = false;
				return;
			}
			if (appState.portalModalOpen) {
				appState.portalModalOpen = false;
				return;
			}
			if (appState.osmModalOpen) {
				appState.osmModalOpen = false;
				return;
			}
			if (appState.netDrawerOpen) {
				appState.netDrawerOpen = false;
				return;
			}
			if (appState.pdfMenuOpen) {
				appState.pdfMenuOpen = false;
				return;
			}
			if (appState.gameMenuOpen) {
				appState.gameMenuOpen = false;
				return;
			}
			if (appState.mode !== 'portal') {
				appState.gameMenuTab = 'system';
				appState.gameMenuOpen = true;
			}
		};

		window.addEventListener('keydown', onGlobalKeyDown);
		return () => {
			unsubBridge();
			unsubMap();
			window.removeEventListener('keydown', onGlobalKeyDown);
		};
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

	async function switchMode(target: '3d' | '2d' | 'arcade' | 'portal' | 'custom') {
		if (target === appState.mode || appState.transition !== 'idle') return;
		appState.pdfMenuOpen = false;

		if (target === 'custom' && !appState.activeCustomMap) {
			appState.activeCustomMap = createStarterMap('stunt');
			appState.customStartInBuilder = true;
		}

		if (target === 'portal' || target === 'arcade' || target === 'custom') {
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
	{:else if appState.mode === 'custom'}
		<CustomWorldScene onExitTo3d={() => switchMode('3d')} />
	{/if}
{/if}

{#if appState.pendingP2pMap}
	{@const invite = appState.pendingP2pMap}
	<div class="p2p-map-banner" role="dialog" aria-label={t('builder.p2pInviteTitle', appState.lang)}>
		<div class="invite-info">
			<strong>{t('builder.p2pInviteTitle', appState.lang)}</strong>
			<span>[{invite.fromName}] → {invite.map.name} ({invite.map.objects.length} OBJ)</span>
		</div>
		<div class="invite-actions">
			<button
				type="button"
				class="inv-btn join"
				onclick={() => {
					const livePeer = invite.fromId ? appState.netPeers.find((p) => p.id === invite.fromId) : undefined;
					appState.pendingP2pMap = null;
					appState.openCustomMap(invite.map, {
						slotIndex: null,
						builder: false,
						isHost: false,
						hostPeerId: invite.fromId ?? null,
						allowGuestBuild: livePeer?.allowGuestBuild ?? false,
						spawnBesidePeer: livePeer
							? {
									peerId: livePeer.id,
									name: livePeer.name,
									x: livePeer.x,
									y: livePeer.y,
									z: livePeer.z,
									yaw: livePeer.yaw
								}
							: null
					});
				}}
			>
				{t('builder.joinNow', appState.lang)}
			</button>
			<button
				type="button"
				class="inv-btn save"
				onclick={() => {
					const livePeer = invite.fromId ? appState.netPeers.find((p) => p.id === invite.fromId) : undefined;
					const rawEmpty = mapSlotStore.findFirstEmptySlot();
					const emptyIdx = rawEmpty >= 0 ? rawEmpty : 0;
					mapSlotStore.setSlot(emptyIdx, invite.map);
					appState.notifyPortalSlotsChanged();
					appState.pendingP2pMap = null;
					appState.openCustomMap(invite.map, {
						slotIndex: emptyIdx,
						builder: false,
						isHost: false,
						hostPeerId: invite.fromId ?? null,
						allowGuestBuild: livePeer?.allowGuestBuild ?? false,
						spawnBesidePeer: livePeer
							? {
									peerId: livePeer.id,
									name: livePeer.name,
									x: livePeer.x,
									y: livePeer.y,
									z: livePeer.z,
									yaw: livePeer.yaw
								}
							: null
					});
				}}
			>
				{t('builder.saveAndJoin', appState.lang)}
			</button>
			<button
				type="button"
				class="inv-btn"
				onclick={() => {
					appState.pendingP2pMap = null;
				}}
			>
				{t('builder.dismiss', appState.lang)}
			</button>
		</div>
	</div>
{/if}

{#if appState.toastMessage}
	<div class="yg-toast" role="status">{appState.toastMessage}</div>
{/if}

<ModeTransition />
<FullscreenReader />
<GlobalWorldHud />
<SaveProfileModal />
<PortalSlotModal />
<OsmPortalModal />
<GameMenuModal onSwitchMode={switchMode} />
<MobileHudEditor />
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

	.p2p-map-banner {
		position: fixed;
		right: 16px;
		bottom: 18px;
		z-index: 920;
		max-width: min(400px, 92vw);
		padding: 12px 14px;
		border-radius: 12px;
		background: rgba(3, 15, 26, 0.96);
		border: 1px solid rgba(0, 255, 157, 0.65);
		box-shadow: 0 12px 32px rgba(0, 0, 0, 0.8), 0 0 20px rgba(0, 255, 157, 0.22);
		display: flex;
		flex-direction: column;
		gap: 8px;
		font-family: var(--font-mono);
		color: #d8fff0;
	}

	.invite-info {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 0.78rem;
	}

	.invite-info strong {
		color: #00ff9d;
	}

	.invite-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.inv-btn {
		padding: 6px 10px;
		border-radius: 6px;
		border: 1px solid rgba(0, 240, 255, 0.4);
		background: rgba(0, 24, 38, 0.85);
		color: #cdefff;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		cursor: pointer;
	}

	.inv-btn.join {
		border-color: rgba(0, 255, 157, 0.75);
		background: rgba(0, 255, 157, 0.16);
		color: #b5ffe1;
	}

	.inv-btn.save {
		border-color: rgba(0, 240, 255, 0.75);
		color: var(--neon-cyan);
	}
</style>
