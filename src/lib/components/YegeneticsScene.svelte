<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { Crosshair, Maximize2, Zap, ArrowDown, Wind } from 'lucide-svelte';
	import { appState, THEME_HEX } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { GyroManager } from '$lib/three/GyroManager';
	import { YegeneticsWorld } from '$lib/three/YegeneticsWorld';
	import { mapSlotStore } from '$lib/engine/MapSlotStore';
	import type { LobbyDiscHudState } from '$lib/types';
	import MobileControls from './MobileControls.svelte';

	interface Props {
		onReady?: (world: YegeneticsWorld) => void;
		onEnterArcade?: () => void;
		animateEntrance?: boolean;
	}

	let { onReady, onEnterArcade, animateEntrance = false }: Props = $props();

	let viewportEl: HTMLDivElement | undefined = $state();
	let world: YegeneticsWorld | null = null;
	const gyro = new GyroManager();
	let gyroActive = $state(false);
	let gyroSupported = $state(gyro.isSupported());
	let lobbyDiscHud = $state<LobbyDiscHudState>({
		charging: false,
		chargeStyle: 'straight',
		chargePct: 0,
		discReady: true
	});

	const nearestItem = $derived(appState.getItemById(appState.nearestItemId));
	const nearestLabel = $derived(
		appState.nearestItemId === '__about__'
			? t('hud.aboutMonolith', appState.lang)
			: nearestItem?.title || ''
	);
	const items = $derived(appState.allItems);
	const peerWorldsSig = $derived(
		appState.netPeers
			.filter((p) => p.scene === 'custom' && p.activeMapId)
			.map((p) => `${p.id}:${p.activeMapId}`)
			.sort()
			.join('|')
	);

	onMount(() => {
		if (!viewportEl) return;

		let instance: YegeneticsWorld;
		try {
			instance = new YegeneticsWorld(
				viewportEl,
				{
					onOpenFullscreen: (id, opts) => {
						appState.openReader(id, opts);
					},
					onNearestChange: (id) => {
						appState.nearestItemId = id;
					},
					onAimChange: (target) => {
						appState.aimTarget = target;
					},
					onFpsChange: (locked) => {
						appState.fpsLock = locked;
					},
					onSprintChange: (s) => {
						appState.sprinting = s;
					},
					onCrouchChange: (c) => {
						appState.crouching = c;
					},
					onToggleTerminal: () => {
						appState.terminalOpen = !appState.terminalOpen;
					},
					onEnterArcade: () => {
						onEnterArcade?.();
					},
					onOpenPortalSlot: (slotIndex) => {
						appState.portalModalFocusSlot = slotIndex;
						appState.portalModalOpen = true;
					},
					onOpenOsmPortal: () => {
						appState.osmModalOpen = true;
					},
					onEnterCustomSlot: (slotIndex) => {
						const slotMap = mapSlotStore.getSlot(slotIndex);
						if (slotMap) {
							appState.openCustomMap(slotMap, { slotIndex, builder: false });
						} else {
							appState.portalModalFocusSlot = slotIndex;
							appState.portalModalOpen = true;
						}
					},
					onLobbyDiscHud: (next) => {
						lobbyDiscHud = next;
					},
					onVehicleHud: (vh) => {
						appState.mountedVehicle = vh.mounted ? vh.vehicleKind : 'none';
						appState.nearVehicle = vh.nearVehicle;
						appState.vehicleSpeedKmh = vh.speedKmh;
						appState.vehicleCamMode = vh.cameraMode;
					},
					onTelemetry: (stats) => {
						appState.telemetry = stats;
					},
					onWebGLError: (err) => {
						const msg = err instanceof Error ? err.message : String(err);
						appState.webglDiagnostic = msg;
						appState.pushDebugLog(`WebGL Init Error: ${msg}`);
						appState.webglSupported = false;
						appState.showToast(t('hud.webglFallback', appState.lang), 3400);
						appState.mode = '2d';
					},
					isModalOpen: () =>
						Boolean(
							appState.readerItemId ||
								appState.helpOpen ||
								appState.pdfMenuOpen ||
								appState.terminalOpen ||
								appState.saveModalOpen ||
								appState.netDrawerOpen ||
								appState.portalModalOpen ||
								appState.osmModalOpen ||
								appState.gameMenuOpen
						)
				},
				appState.quality,
				appState.isTouchDevice
			);
		} catch {
			return;
		}

		world = instance;
		appState.setFpsRestoreHandler(() => instance.getControls().requestPointerLock());

		instance.buildWorld(
			appState.localeBundle.profile,
			appState.allItems,
			appState.pdfsForCurrentLang,
			appState.lang
		);
		instance.setThemeColor(THEME_HEX[appState.themePreset]);
		instance.setGravityMode(appState.gravityMode);

		if (animateEntrance) {
			instance.animateFromTopDown(560);
		}
		onReady?.(instance);

		return () => {
			gyro.disable();
			gyroActive = false;
			appState.setFpsRestoreHandler(null);
			instance.dispose();
			world = null;
			appState.nearestItemId = null;
			appState.aimTarget = null;
			appState.fpsLock = false;
			appState.sprinting = false;
			appState.crouching = false;
			appState.mountedVehicle = 'none';
			appState.nearVehicle = false;
			appState.vehicleSpeedKmh = 0;
		};
	});

	onDestroy(() => {
		gyro.disable();
	});

	async function toggleGyro() {
		if (gyroActive) {
			gyro.disable();
			gyroActive = false;
			return;
		}
		const res = await gyro.enable((dx, dy) => world?.getControls().addLookDelta(dx, dy));
		if (res.ok) {
			gyroActive = true;
			if (!window.isSecureContext) {
				appState.showToast(t('hud.gyroHint', appState.lang), 3400);
			}
		} else {
			appState.showToast(t('hud.gyroHint', appState.lang), 3400);
		}
	}

	// Rebuild 3D wall textures cleanly when language changes
	$effect(() => {
		const lang = appState.lang;
		const bundle = appState.localeBundle;
		const pdfs = appState.pdfsForCurrentLang;
		if (world) {
			world.buildWorld(bundle.profile, bundle.items, pdfs, lang);
		}
	});

	$effect(() => {
		const q = appState.quality;
		if (world) world.setQuality(q);
	});

	$effect(() => {
		const hex = THEME_HEX[appState.themePreset];
		if (world) world.setThemeColor(hex);
	});

	$effect(() => {
		const grav = appState.gravityMode;
		if (world) world.setGravityMode(grav);
	});

	$effect(() => {
		void appState.portalSlotsVersion;
		void peerWorldsSig;
		if (world) world.refreshCustomPortals();
	});

	async function handleLandscapeToggle() {
		try {
			const docEl = document.documentElement as unknown as {
				requestFullscreen?: () => Promise<void>;
				webkitRequestFullscreen?: () => Promise<void>;
			};
			if (!document.fullscreenElement) {
				const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
				if (req) {
					await req.call(docEl);
				}
			}
			const orient = screen.orientation as unknown as { lock?: (mode: string) => Promise<void> };
			if (orient && typeof orient.lock === 'function') {
				await orient.lock('landscape');
				return;
			}
		} catch {
			// iOS Safari disallows programmatic orientation.lock
		}
		appState.showToast(t('hud.rotateHint', appState.lang), 3000);
	}
</script>

<div class="scene-root">
	<div bind:this={viewportEl} class="viewport"></div>

	<!-- FPS Crosshair Center Reticle & Aim / M&B Practice Prompt -->
	{#if (appState.fpsLock || lobbyDiscHud.charging) && !appState.readerItemId && !appState.terminalOpen}
		<div class="crosshair-wrap" aria-hidden="true">
			{#if lobbyDiscHud.charging}
				<div class="lobby-mb-arcs">
					<span class="arc top" class:lit={lobbyDiscHud.chargeStyle === 'vertical'}></span>
					<span class="arc left" class:lit={lobbyDiscHud.chargeStyle === 'backhand'}></span>
					<span class="arc right" class:lit={lobbyDiscHud.chargeStyle === 'forehand'}></span>
					<span class="arc bottom" class:lit={lobbyDiscHud.chargeStyle === 'straight'}></span>
				</div>
			{/if}
			<div class="crosshair-dot" class:locked={Boolean(appState.aimTarget)} class:video={Boolean(appState.aimTarget?.isVideo)}></div>
			{#if appState.aimTarget && !lobbyDiscHud.charging}
				<div class="aim-label" class:video={appState.aimTarget.isVideo}>
					{appState.aimTarget.isVideo ? t('hud.aimVideo', appState.lang) : t('hud.aimOpen', appState.lang)}:
					<strong>{appState.aimTarget.title}</strong>
				</div>
			{/if}
		</div>
	{/if}

	<!-- Sprint / Crouch state badges -->
	{#if (appState.sprinting || appState.crouching) && !appState.readerItemId}
		<div class="state-badges">
			{#if appState.sprinting}
				<div class="state-badge amber"><Zap size={13} /> {t('hud.sprint', appState.lang)}</div>
			{/if}
			{#if appState.crouching}
				<div class="state-badge violet"><ArrowDown size={13} /> {t('hud.crouch', appState.lang)}</div>
			{/if}
		</div>
	{/if}

	<!-- Vitals Bar + Role Badge -->
	<div class="vitals-pill" aria-label="Player Vitals">
		<span class="v-item">HP <strong>{Math.round(appState.vitals.hp)}</strong></span>
		<span class="v-bar-wrap">
			<i class="v-bar-fill" style:width="{Math.round((appState.vitals.energy / appState.vitals.maxEnergy) * 100)}%"></i>
		</span>
		<span class="v-item">EN <strong>{appState.hasInfiniteEnergy() ? '∞' : Math.round(appState.vitals.energy)}</strong></span>
		<span class="v-item cr">{appState.vitals.credits} CR</span>
		{#if appState.isAdmin}
			<span class="role-tag admin">ADMIN</span>
		{:else if appState.buffs.vipConsole}
			<span class="role-tag vip">VIP</span>
		{/if}
	</div>

	<!-- Vehicle Mount / Speed HUD -->
	{#if appState.mountedVehicle !== 'none'}
		<button type="button" class="vehicle-banner riding" onclick={() => world?.toggleMountCycle()}>
			<strong>{appState.vehicleSpeedKmh} km/h</strong>
			<span>· {t('hud.dismountCycle', appState.lang)} ({appState.vehicleCamMode === 'first' ? '1P' : '3P'})</span>
		</button>
	{:else if appState.nearVehicle && !appState.readerItemId}
		<button type="button" class="vehicle-banner" onclick={() => world?.toggleMountCycle()}>
			<span>{t('hud.mountCycle', appState.lang)}</span>
		</button>
	{/if}

	<!-- Proximity prompt to open Fullscreen Reader with [E] or click -->
	{#if appState.nearestItemId && !appState.readerItemId && !appState.aimTarget}
		<button
			type="button"
			class="proximity-banner"
			onclick={() => {
				if (appState.nearestItemId) {
					const fromFps = appState.fpsLock;
					if (fromFps) world?.getControls().exitPointerLock();
					appState.openReader(appState.nearestItemId, { fromFps });
				}
			}}
		>
			<Maximize2 size={15} />
			<span>{t('hud.pressE', appState.lang)} — <strong>{nearestLabel}</strong></span>
		</button>
	{/if}

	<!-- Quick Timeline Jump Rail -->
	<aside class="jump-rail" aria-label={t('hud.jumpTo', appState.lang)}>
		<button
			type="button"
			class="jump-dot about"
			class:active={appState.nearestItemId === '__about__'}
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

	{#if appState.gliding}
		<div class="glide-pill">
			<Wind size={13} />
			<span>{t('hud.gliding', appState.lang)}</span>
		</div>
	{/if}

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
	{:else if !appState.mobileHudEditorOpen}
		<MobileControls
			onJoystick={(x, y) => world?.getControls().setJoystickVector(x, y)}
			onLookDelta={(dx, dy) => world?.getControls().addLookDelta(dx, dy)}
			onTap={(cx, cy) => world?.pickAtClientPoint(cx, cy)}
			onJump={() => world?.getControls().triggerJump()}
			onJumpHold={(held) => world?.getControls().setTouchJumpHeld(held)}
			onSprintToggle={(active) => world?.getControls().setSprintToggle(active)}
			onCrouchToggle={(active) => world?.getControls().setCrouchToggle(active)}
			onCrouchHold={(held) => world?.getControls().setTouchCrouchHeld(held)}
			onInteract={() => {
				if (appState.nearestItemId) {
					appState.openReader(appState.nearestItemId);
				}
			}}
			onLandscape={handleLandscapeToggle}
			onPracticeStart={() => world?.startPracticeCharge()}
			onPracticeSwipe={(dx, dy) => world?.updatePracticeSwipe(dx, dy)}
			onPracticeRelease={() => world?.releasePracticeCharge()}
			onParry={() => world?.triggerLobbyParry()}
			onToggleGyro={toggleGyro}
			onToggleMount={() => world?.toggleMountCycle()}
			onToggleVehicleCam={() => world?.toggleVehicleCamera()}
			mountedVehicle={appState.mountedVehicle}
			nearVehicle={appState.nearVehicle}
			{gyroActive}
			{gyroSupported}
			hasNearest={Boolean(appState.nearestItemId)}
		/>
	{/if}
</div>

<style>
	.scene-root {
		position: fixed;
		inset: 0;
		height: 100dvh;
		background: #000;
		overflow: hidden;
		overscroll-behavior: none;
	}

	.viewport {
		position: absolute;
		inset: 0;
		touch-action: none;
	}

	.crosshair-wrap {
		position: fixed;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		z-index: 460;
		pointer-events: none;
		display: flex;
		flex-direction: column;
		align-items: center;
	}

	.crosshair-dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: rgba(0, 240, 255, 0.85);
		box-shadow: 0 0 8px rgba(0, 240, 255, 0.9);
		transition: transform 0.12s ease, border 0.12s ease, background 0.12s ease;
	}

	.crosshair-dot.locked {
		width: 18px;
		height: 18px;
		background: rgba(0, 240, 255, 0.25);
		border: 2px solid var(--neon-cyan);
		transform: scale(1.1);
	}

	.crosshair-dot.video {
		border-color: var(--neon-amber);
		background: rgba(255, 158, 0, 0.3);
		box-shadow: 0 0 12px var(--neon-amber);
	}

	.aim-label {
		margin-top: 10px;
		padding: 5px 12px;
		border-radius: 999px;
		background: rgba(2, 12, 22, 0.92);
		border: 1px solid var(--neon-cyan);
		color: var(--neon-ice);
		font-family: var(--font-mono);
		font-size: 0.75rem;
		white-space: nowrap;
	}

	.aim-label.video {
		border-color: var(--neon-amber);
		color: #ffd38a;
	}

	.state-badges {
		position: fixed;
		left: 50%;
		top: 66px;
		transform: translateX(-50%);
		z-index: 440;
		display: flex;
		gap: 8px;
		pointer-events: none;
	}

	.state-badge {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 3px 10px;
		border-radius: 999px;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		letter-spacing: 0.08em;
	}

	.state-badge.amber {
		background: rgba(255, 158, 0, 0.18);
		border: 1px solid var(--neon-amber);
		color: #ffd38a;
	}

	.state-badge.violet {
		background: rgba(180, 76, 255, 0.22);
		border: 1px solid var(--neon-violet);
		color: #ecd0ff;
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
		background: rgba(2, 12, 22, 0.94);
		border: 1.5px solid var(--neon-cyan);
		color: var(--neon-ice);
		font-family: var(--font-mono);
		font-size: 0.8rem;
		cursor: pointer;
		box-shadow: 0 0 22px rgba(0, 240, 255, 0.35);
		max-width: 88vw;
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

	@media (orientation: landscape) and (max-height: 540px) {
		.proximity-banner {
			bottom: 14px;
			padding: 6px 14px;
			font-size: 0.7rem;
		}
		.state-badges {
			top: 50px;
		}
	}

	.jump-rail {
		position: fixed;
		right: 12px;
		top: 68px;
		z-index: 430;
		display: flex;
		flex-direction: column;
		gap: 5px;
		max-height: calc(100dvh - 230px);
		overflow-y: auto;
		padding: 4px;
	}

	@media (orientation: landscape) and (max-height: 540px) {
		.jump-rail {
			top: 50px;
			max-height: calc(100dvh - 120px);
			right: 168px;
		}
	}

	.jump-dot {
		padding: 4px 7px;
		border-radius: 5px;
		background: rgba(0, 12, 22, 0.82);
		border: 1px solid rgba(0, 240, 255, 0.35);
		color: var(--neon-cyan);
		font-family: var(--font-mono);
		font-size: 0.66rem;
		cursor: pointer;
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
		background: rgba(0, 10, 18, 0.84);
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

	.lobby-mb-arcs {
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		width: 52px;
		height: 52px;
		pointer-events: none;
	}

	.lobby-mb-arcs .arc {
		position: absolute;
		border: 2px solid rgba(0, 240, 255, 0.25);
		border-radius: 999px;
	}

	.lobby-mb-arcs .arc.top {
		left: 14px;
		right: 14px;
		top: 0;
		height: 7px;
	}

	.lobby-mb-arcs .arc.bottom {
		left: 14px;
		right: 14px;
		bottom: 0;
		height: 7px;
	}

	.lobby-mb-arcs .arc.left {
		top: 14px;
		bottom: 14px;
		left: 0;
		width: 7px;
	}

	.lobby-mb-arcs .arc.right {
		top: 14px;
		bottom: 14px;
		right: 0;
		width: 7px;
	}

	.lobby-mb-arcs .arc.lit {
		border-color: var(--neon-amber);
		background: rgba(255, 158, 0, 0.45);
		box-shadow: 0 0 10px var(--neon-amber);
	}

	.vitals-pill {
		position: fixed;
		top: 64px;
		left: 14px;
		z-index: 440;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 5px 10px;
		border-radius: 9px;
		background: rgba(2, 10, 18, 0.88);
		border: 1px solid rgba(0, 240, 255, 0.4);
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: var(--neon-ice);
		pointer-events: none;
	}

	.v-bar-wrap {
		width: 46px;
		height: 6px;
		border-radius: 999px;
		background: rgba(0, 240, 255, 0.16);
		overflow: hidden;
		display: inline-block;
	}

	.v-bar-fill {
		display: block;
		height: 100%;
		background: var(--neon-green);
	}

	.v-item.cr {
		color: #ffd38a;
	}

	.role-tag {
		padding: 1px 6px;
		border-radius: 4px;
		font-size: 0.64rem;
		font-weight: 700;
	}

	.role-tag.admin {
		background: rgba(255, 51, 85, 0.25);
		border: 1px solid #ff3355;
		color: #ff99ab;
	}

	.role-tag.vip {
		background: rgba(180, 76, 255, 0.25);
		border: 1px solid var(--neon-violet);
		color: #e4baff;
	}

	.vehicle-banner {
		position: fixed;
		left: 50%;
		bottom: 122px;
		transform: translateX(-50%);
		z-index: 445;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 7px 14px;
		border-radius: 999px;
		border: 1.5px solid var(--neon-cyan);
		background: rgba(2, 12, 22, 0.92);
		color: #fff;
		font-family: var(--font-mono);
		font-size: 0.76rem;
		cursor: pointer;
	}

	.vehicle-banner.riding {
		border-color: var(--neon-green);
		color: #b5ffe1;
		bottom: 66px;
	}

	.glide-pill {
		position: fixed;
		top: 66px;
		left: 50%;
		transform: translateX(-50%);
		z-index: 440;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 5px 12px;
		border-radius: 999px;
		background: rgba(0, 22, 38, 0.88);
		border: 1px solid rgba(0, 240, 255, 0.65);
		color: #9ff7ff;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		pointer-events: none;
	}

	@media (orientation: landscape) and (max-height: 540px) {
		.vitals-pill {
			top: 50px;
		}
	}
</style>
