<script lang="ts">
	import { onMount, onDestroy, untrack } from 'svelte';
	import {
		Play,
		Hammer,
		Eye,
		RotateCw,
		Undo2,
		Save,
		Download,
		Share2,
		ZoomIn,
		ZoomOut,
		Trash2,
		DoorOpen
	} from 'lucide-svelte';
	import { appState, THEME_HEX } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { soundEngine } from '$lib/audio/SoundEngine';
	import {
		CustomMapWorld,
		BUILDER_TOOL_ORDER,
		type BuilderHudState,
		type BuilderToolKind
	} from '$lib/engine/CustomMapWorld';
	import {
		createStarterMap,
		mapSlotStore,
		PORTAL_SLOT_COUNT
	} from '$lib/engine/MapSlotStore';
	import { networkManager } from '$lib/net/NetworkManager';
	import MobileControls from './MobileControls.svelte';

	interface Props {
		onExitTo3d: () => void;
	}

	let { onExitTo3d }: Props = $props();

	let viewportEl: HTMLDivElement | undefined = $state();
	let world: CustomMapWorld | null = null;
	let fpsLocked = $state(false);
	let saveSlotChoice = $state<number>(appState.activeCustomSlotIndex ?? 0);
	let mapNameDraft = $state(appState.activeCustomMap?.name || 'Neon Stunt Park');

	let hud = $state<BuilderHudState>({
		buildMode: appState.customStartInBuilder,
		skyCamera: false,
		skyHeight: 32,
		tool: 'cube',
		rotationDeg: 0,
		objectCount: 0,
		maxObjects: 2000,
		canUndo: false,
		ghostPos: { x: 0, y: 0, z: 0 },
		mapName: 'Neon Stunt Park',
		mapMode: 'sandbox',
		themeColor: '#00f0ff',
		charging: false,
		chargeStyle: 'straight',
		chargePct: 0,
		discReady: true
	});

	onMount(() => {
		if (!viewportEl) return;
		const initialMap = appState.activeCustomMap ?? createStarterMap('stunt');
		mapNameDraft = initialMap.name;
		const emptyIdx = mapSlotStore.findFirstEmptySlot();
		saveSlotChoice = appState.activeCustomSlotIndex ?? (emptyIdx >= 0 ? emptyIdx : 0);

		let instance: CustomMapWorld;
		try {
			instance = new CustomMapWorld(
				viewportEl,
				initialMap,
				{
					onToggleTerminal: () => {
						appState.terminalOpen = !appState.terminalOpen;
					},
					onBuilderHud: (next) => {
						hud = next;
					},
					onFpsChange: (locked) => {
						fpsLocked = locked;
						appState.fpsLock = locked;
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
						appState.pushDebugLog(`CustomWorld WebGL Err: ${msg}`);
						appState.showToast(t('hud.webglFallback', appState.lang), 3200);
						onExitTo3d();
					},
					isModalOpen: () =>
						Boolean(
							appState.readerItemId ||
								appState.helpOpen ||
								appState.terminalOpen ||
								appState.pdfMenuOpen ||
								appState.netDrawerOpen ||
								appState.saveModalOpen ||
								appState.portalModalOpen ||
								appState.gameMenuOpen
						)
				},
				{
					startInBuilder: untrack(() => appState.customStartInBuilder),
					quality: untrack(() => appState.quality),
					isTouch: untrack(() => appState.isTouchDevice)
				}
			);
		} catch {
			return;
		}

		world = instance;
		appState.setFpsRestoreHandler(() => instance.getControls().requestPointerLock());
		instance.setGravityMode(appState.gravityMode);

		return () => {
			appState.setFpsRestoreHandler(null);
			instance.dispose();
			world = null;
			appState.fpsLock = false;
			appState.mountedVehicle = 'none';
			appState.nearVehicle = false;
			appState.vehicleSpeedKmh = 0;
		};
	});

	onDestroy(() => {
		world?.dispose();
		world = null;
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

	function saveToSelectedSlot() {
		if (!world) return;
		soundEngine.playUiClick();
		world.setMapName(mapNameDraft);
		const snap = world.getMapSnapshot();
		const res = mapSlotStore.setSlot(saveSlotChoice, snap);
		if (res.ok) {
			appState.activeCustomSlotIndex = saveSlotChoice;
			appState.activeCustomMap = snap;
			appState.notifyPortalSlotsChanged();
			appState.showToast(`${t('builder.savedSlot', appState.lang)} SLOT ${saveSlotChoice + 1}`, 2400);
		} else {
			appState.showToast(res.error || 'Error', 2800);
		}
	}

	function downloadJson() {
		if (!world) return;
		soundEngine.playUiClick();
		world.setMapName(mapNameDraft);
		const snap = world.getMapSnapshot();
		const safeName = snap.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'custom-map';
		const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${safeName}.json`;
		a.click();
		URL.revokeObjectURL(url);
	}

	function broadcastP2p() {
		if (!world) return;
		soundEngine.playUiClick();
		if (appState.netPeerCount === 0) {
			appState.netDrawerOpen = true;
			appState.showToast(t('builder.connectPeersFirst', appState.lang), 2600);
			return;
		}
		world.setMapName(mapNameDraft);
		const snap = world.getMapSnapshot();
		const ok = networkManager.broadcastCustomMap(snap, true);
		if (ok) {
			appState.showToast(t('builder.broadcasted', appState.lang), 2400);
		}
	}

	const toolKeys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
</script>

<div class="custom-root">
	<div bind:this={viewportEl} class="viewport"></div>

	<!-- Top Builder / Play Controls Bar -->
	<div class="builder-hud top-bar">
		<div class="bar-left">
			<button
				type="button"
				class="mode-toggle"
				class:active={!hud.buildMode}
				onclick={() => world?.toggleBuildMode()}
			>
				{#if hud.buildMode}
					<Play size={14} />
					<span>{t('builder.playNow', appState.lang)} [B]</span>
				{:else}
					<Hammer size={14} />
					<span>{t('builder.backToBuild', appState.lang)} [B]</span>
				{/if}
			</button>

			{#if hud.buildMode}
				<button
					type="button"
					class="hud-btn"
					class:lit={hud.skyCamera}
					onclick={() => world?.toggleSkyCamera()}
				>
					<Eye size={14} />
					<span>{t('builder.skyCam', appState.lang)} [G]</span>
				</button>

				{#if hud.skyCamera}
					<button type="button" class="hud-btn icon" onclick={() => world?.zoomSky(-5)} title="Zoom In">
						<ZoomIn size={14} />
					</button>
					<button type="button" class="hud-btn icon" onclick={() => world?.zoomSky(5)} title="Zoom Out">
						<ZoomOut size={14} />
					</button>
				{/if}

				<input
					type="text"
					class="map-name-input"
					bind:value={mapNameDraft}
					onblur={() => world?.setMapName(mapNameDraft)}
					aria-label="Map Name"
				/>

				<select
					class="mode-select"
					value={hud.mapMode}
					onchange={(e) => world?.setMapMode((e.currentTarget as HTMLSelectElement).value as typeof hud.mapMode)}
					aria-label="Map Mode"
				>
					<option value="sandbox">SANDBOX</option>
					<option value="disc">DISC ARENA</option>
					<option value="moto">MOTO STUNT</option>
					<option value="purge">NEON PURGE</option>
				</select>
			{/if}
		</div>

		<div class="bar-right">
			<span class="counter-chip">{hud.objectCount} / {hud.maxObjects} OBJ</span>

			<div class="slot-save-group">
				<select bind:value={saveSlotChoice} class="slot-select" aria-label="Portal Slot">
					{#each Array.from({ length: PORTAL_SLOT_COUNT }, (_, i) => i) as idx}
						<option value={idx}>SLOT {idx + 1}</option>
					{/each}
				</select>
				<button type="button" class="hud-btn cyan" onclick={saveToSelectedSlot}>
					<Save size={14} />
					<span>{t('builder.saveSlot', appState.lang)}</span>
				</button>
			</div>

			<button type="button" class="hud-btn" onclick={downloadJson}>
				<Download size={14} />
				<span>.JSON</span>
			</button>

			<button type="button" class="hud-btn green" onclick={broadcastP2p}>
				<Share2 size={14} />
				<span>{t('builder.shareP2p', appState.lang)}</span>
			</button>

			<button type="button" class="hud-btn exit" onclick={onExitTo3d}>
				<DoorOpen size={14} />
				<span>{t('builder.exitLobby', appState.lang)}</span>
			</button>
		</div>
	</div>

	{#if hud.buildMode}
		<!-- Bottom Palette Dock -->
		<div class="builder-hud palette-dock">
			<div class="palette-tools">
				{#each BUILDER_TOOL_ORDER as tool, idx}
					<button
						type="button"
						class="tool-btn"
						class:selected={hud.tool === tool}
						onclick={() => world?.setTool(tool)}
					>
						<span class="tool-key">{toolKeys[idx]}</span>
						<span>{t(`builder.tools.${tool}`, appState.lang)}</span>
					</button>
				{/each}
			</div>

			<div class="palette-actions">
				<button type="button" class="hud-btn cyan" onclick={() => world?.placeAtGhost()}>
					<span>+ {t('builder.place', appState.lang)}</span>
				</button>
				<button type="button" class="hud-btn danger" onclick={() => world?.deleteAtGhost()}>
					<Trash2 size={14} />
					<span>{t('builder.delete', appState.lang)}</span>
				</button>
				<button type="button" class="hud-btn" onclick={() => world?.rotateSelection()}>
					<RotateCw size={14} />
					<span>{hud.rotationDeg}° [R]</span>
				</button>
				<button
					type="button"
					class="hud-btn"
					disabled={!hud.canUndo}
					onclick={() => world?.undoLast()}
				>
					<Undo2 size={14} />
					<span>[Z]</span>
				</button>
			</div>

			<div class="hint-line">
				{hud.skyCamera ? t('builder.skyHint', appState.lang) : t('builder.fpsHint', appState.lang)}
				· GRID ({hud.ghostPos.x}, {hud.ghostPos.y}, {hud.ghostPos.z})
			</div>
		</div>
	{:else if (fpsLocked || hud.charging) && !appState.gameMenuOpen && !appState.portalModalOpen}
		<div class="crosshair-wrap" aria-hidden="true">
			<div class="crosshair-dot"></div>
		</div>
	{/if}

	{#if appState.nearVehicle && !hud.buildMode && appState.mountedVehicle === 'none'}
		<div class="vehicle-hint">[E] {t('hud.mountCycle', appState.lang)}</div>
	{/if}

	{#if appState.mountedVehicle !== 'none' && !hud.buildMode}
		<div class="vehicle-hud">
			<span class="vh-speed">{Math.round(appState.vehicleSpeedKmh)} KM/H</span>
			<span class="vh-cam">[V] {appState.vehicleCamMode.toUpperCase()}</span>
		</div>
	{/if}

	{#if appState.isTouchDevice && !hud.buildMode}
		<MobileControls
			onJoystick={(x, y) => world?.getControls().setJoystickVector(x, y)}
			onLookDelta={(dx, dy) => world?.getControls().addLookDelta(dx, dy)}
			onTap={() => {}}
			onJump={() => world?.getControls().triggerJump()}
			onSprintToggle={(active) => world?.getControls().setSprintToggle(active)}
			onCrouchToggle={(active) => world?.getControls().setCrouchToggle(active)}
			onInteract={() => world?.toggleMountCycle()}
			onLandscape={() => {}}
			mountedVehicle={appState.mountedVehicle}
			nearVehicle={appState.nearVehicle}
			onToggleMount={() => world?.toggleMountCycle()}
			hasNearest={false}
		/>
	{/if}
</div>

<style>
	.custom-root {
		position: fixed;
		inset: 0;
		top: 56px;
		background: #010409;
		overflow: hidden;
		font-family: var(--font-mono);
	}

	.viewport {
		position: absolute;
		inset: 0;
	}

	.builder-hud {
		position: absolute;
		left: 12px;
		right: 12px;
		z-index: 40;
		pointer-events: auto;
	}

	.top-bar {
		top: 10px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
		pointer-events: none;
	}

	.bar-left,
	.bar-right {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
		pointer-events: auto;
	}

	.mode-toggle,
	.hud-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 32px;
		padding: 0 10px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.4);
		background: rgba(2, 12, 24, 0.88);
		color: #d7f2ff;
		font-family: var(--font-mono);
		font-size: 0.74rem;
		cursor: pointer;
	}

	.mode-toggle {
		border-color: rgba(0, 255, 157, 0.75);
		background: rgba(0, 255, 157, 0.16);
		color: #b5ffe1;
		font-weight: 700;
	}

	.mode-toggle.active {
		border-color: rgba(255, 190, 60, 0.8);
		background: rgba(255, 190, 60, 0.18);
		color: #ffe3a3;
	}

	.hud-btn.lit,
	.hud-btn.cyan {
		border-color: var(--neon-cyan);
		color: var(--neon-cyan);
		background: rgba(0, 240, 255, 0.14);
	}

	.hud-btn.green {
		border-color: rgba(0, 255, 157, 0.7);
		color: #a9ffdc;
	}

	.hud-btn.danger {
		border-color: rgba(255, 90, 90, 0.6);
		color: #ffb0b0;
	}

	.hud-btn.exit {
		border-color: rgba(255, 158, 0, 0.6);
		color: #ffd591;
	}

	.hud-btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.map-name-input,
	.mode-select,
	.slot-select {
		height: 32px;
		padding: 0 8px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.35);
		background: rgba(2, 12, 24, 0.9);
		color: #eef9ff;
		font-family: var(--font-mono);
		font-size: 0.74rem;
	}

	.map-name-input {
		width: 150px;
	}

	.slot-save-group {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}

	.counter-chip {
		font-size: 0.72rem;
		padding: 4px 8px;
		border-radius: 6px;
		background: rgba(0, 14, 26, 0.85);
		border: 1px solid rgba(0, 240, 255, 0.25);
		color: #8fd2e8;
	}

	.palette-dock {
		bottom: 12px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 7px;
		pointer-events: none;
	}

	.palette-tools,
	.palette-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 5px;
		padding: 6px 8px;
		border-radius: 10px;
		background: rgba(2, 10, 20, 0.88);
		border: 1px solid rgba(0, 240, 255, 0.32);
		backdrop-filter: blur(8px);
		pointer-events: auto;
	}

	.tool-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 5px 9px;
		border-radius: 6px;
		border: 1px solid rgba(0, 240, 255, 0.25);
		background: rgba(0, 20, 36, 0.85);
		color: #bfe8f7;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		cursor: pointer;
	}

	.tool-btn.selected {
		border-color: #ffe600;
		background: rgba(255, 230, 0, 0.16);
		color: #fff6a8;
	}

	.tool-key {
		font-size: 0.65rem;
		padding: 1px 4px;
		border-radius: 4px;
		background: rgba(0, 240, 255, 0.16);
		color: var(--neon-cyan);
	}

	.hint-line {
		font-size: 0.7rem;
		padding: 4px 10px;
		border-radius: 999px;
		background: rgba(2, 10, 18, 0.82);
		border: 1px solid rgba(0, 240, 255, 0.2);
		color: #93c4d6;
	}

	.crosshair-wrap {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		pointer-events: none;
		z-index: 30;
	}

	.crosshair-dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		border: 1.5px solid #00f0ff;
		background: rgba(0, 240, 255, 0.5);
	}

	.vehicle-hint,
	.vehicle-hud {
		position: absolute;
		left: 50%;
		transform: translateX(-50%);
		bottom: 76px;
		padding: 6px 14px;
		border-radius: 999px;
		background: rgba(2, 12, 22, 0.88);
		border: 1px solid rgba(0, 240, 255, 0.5);
		color: var(--neon-cyan);
		font-size: 0.78rem;
		display: flex;
		gap: 12px;
		pointer-events: none;
		z-index: 35;
	}
</style>
