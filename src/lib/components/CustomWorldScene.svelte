<script lang="ts">
	import { onMount, onDestroy, untrack } from 'svelte';
	import {
		Play,
		Hammer,
		Eye,
		RotateCw,
		Undo2,
		Redo2,
		Save,
		Download,
		Share2,
		ZoomIn,
		ZoomOut,
		Trash2,
		DoorOpen,
		Pipette,
		Copy,
		Stamp,
		Sliders,
		Layers,
		Paintbrush,
		Timer,
		ChevronDown,
		Wrench,
		Users,
		Wind,
		Compass,
		Map as MapIcon,
		MapPin,
		Globe,
		Sun,
		Moon,
		Cpu
	} from 'lucide-svelte';
	import { appState, THEME_HEX } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { VOXEL_PALETTE_BLOCKS } from '$lib/engine/voxel/VoxelTypes';
	import { PLAYABLE_ARCH_MODULES } from '$lib/engine/arch/ArchModuleCatalog';
	import { soundEngine } from '$lib/audio/SoundEngine';
	import {
		CustomMapWorld,
		BUILDER_NEON_PALETTE,
		BUILDER_TOOL_ORDER,
		type BuilderHudState,
		type BuilderToolKind
	} from '$lib/engine/CustomMapWorld';
	import {
		BIOME_MAP_COLORS,
		buildTacticalGrid,
		computeCompassCardinals,
		computeCompassOffset
	} from '$lib/engine/CityNavMath';
	import { BOT_SCRIPT_PRESETS } from '$lib/engine/BotScriptEngine';
	import {
		createStarterMap,
		mapSlotStore,
		PORTAL_SLOT_COUNT
	} from '$lib/engine/MapSlotStore';
	import { createWorldRules } from '$lib/engine/WorldRules';
	import { networkManager } from '$lib/net/NetworkManager';
	import type {
		BotFaction,
		DaemonClass,
		MapBlockBehavior,
		PacketWeatherState,
		SkillKitId,
		WorldPresetId
	} from '$lib/types';
	import MobileControls from './MobileControls.svelte';
	import OsmMinimap from './OsmMinimap.svelte';

	interface Props {
		onExitTo3d: () => void;
	}

	let { onExitTo3d }: Props = $props();

	let viewportEl: HTMLDivElement | undefined = $state();
	let world: CustomMapWorld | null = null;
	let fpsLocked = $state(false);
	let settingsOpen = $state(false);
	let mobileDrawerOpen = $state(false);
	let launchMenuOpen = $state(false);
	let lastLoadedMapVersion = untrack(() => appState.activeCustomMapVersion);
	let saveSlotChoice = $state<number>(appState.activeCustomSlotIndex ?? 0);
	let mapNameDraft = $state(appState.activeCustomMap?.name || 'Neon Stunt Park');
	let codeDraftLine = $state('');
	let lastCodeTermId = $state<string | null>(null);
	let botScriptDrawerOpen = $state(false);
	let botScriptDraft = $state('patrol 10; scan; wait 2; loop');
	let lastBotCardId = $state<string | null>(null);
	let navHudMode = $state<'compass' | 'radar' | 'hidden'>(
		untrack(() => (appState.isTouchDevice ? 'compass' : 'radar'))
	);
	let tacticalMapOpen = $state(false);
	let osmMapExpanded = $state(false);

	function cycleNavHudMode() {
		soundEngine.playUiClick();
		navHudMode = navHudMode === 'compass' ? 'radar' : navHudMode === 'radar' ? 'hidden' : 'compass';
	}

	function toggleTacticalMap() {
		soundEngine.playUiClick();
		tacticalMapOpen = !tacticalMapOpen;
		if (tacticalMapOpen && typeof document !== 'undefined') {
			document.exitPointerLock?.();
		}
	}

	function toggleOsmMap() {
		soundEngine.playUiClick();
		osmMapExpanded = !osmMapExpanded;
		if (osmMapExpanded && typeof document !== 'undefined') {
			document.exitPointerLock?.();
		}
	}

	function markerIcon(kind: string): string {
		if (kind === 'elevator-shaft') return '▲';
		if (kind === 'reactor-puzzle') return '⚡';
		if (kind === 'code-terminal') return '>_';
		if (kind === 'rooftop-antenna') return '📡';
		if (kind === 'energy-well') return '✦';
		if (kind === 'broken-circuit') return '⚙';
		return '●';
	}

	let hud = $state<BuilderHudState>({
		buildMode: appState.customStartInBuilder,
		skyCamera: false,
		skyHeight: 32,
		tool: 'cube',
		rotationDeg: 0,
		gridStep: 2,
		layerLockEnabled: false,
		layerLockY: 0,
		dragFillEnabled: false,
		brushSize: { sx: 2, sy: 2, sz: 2 },
		brushColor: '#00f0ff',
		botFaction: 'friendly',
		botKit: 'disc',
		botImmortal: false,
		regionMode: 'off',
		regionCount: 0,
		copiedCount: 0,
		hasHoverTarget: false,
		hoverLabel: '',
		objectCount: 0,
		maxObjects: 2000,
		playerSpawnCount: 0,
		botCount: 0,
		canUndo: false,
		canRedo: false,
		ghostPos: { x: 0, y: 0, z: 0 },
		mapName: 'Neon Stunt Park',
		mapMode: 'sandbox',
		mapHalfSize: 48,
		rules: createWorldRules('sandbox'),
		themeColor: '#00f0ff',
		charging: false,
		chargeStyle: 'straight',
		chargePct: 0,
		discReady: true,
		raceActive: false,
		raceElapsedSec: 0,
		checkpointsPassed: 0,
		totalCheckpoints: 0,
		hasFinish: false,
		bestRaceSec: null,
		isHost: appState.activeCustomIsHost,
		allowGuestBuild: appState.customCoopBuild,
		gliding: false,
		blockBehavior: 'static',
		blockMoveAxis: 'x',
		teleporterTagMode: 'auto',
		teleporterGroup: '1',
		teleporterSide: 'A',
		nextAutoTeleporterTag: '1A',
		infiniteWorld: false,
		weatherState: 'clear',
		daemonClass: 'none',
		voxelWorld: false,
		selectedVoxelBlock: 2,
		voxelBufferCount: 0,
		voxelBiomeLabel: 'RAM-PLAINS',
		archWorld: false,
		selectedArchKind: 'light-bridge',
		archRotationDeg: 0,
		nearBotLabel: null,
		activeBotCard: null,
		activeQuest: null,
		cityPrompt: null,
		activeElevator: null,
		activeCircuitPuzzle: null,
		activeCodeTerminal: null,
		navHud: null,
		osmHud: null,
		activeOsmInspect: null,
		osmAnomalyMarkers: [],
		activeCorruptedHud: null
	});

	const compassCardinals = $derived(
		hud.navHud ? computeCompassCardinals(hud.navHud.playerYaw, appState.lang) : []
	);
	const compassMarkers = $derived.by(() => {
		const nh = hud.navHud;
		if (!nh) return [];
		const out: Array<{ id: string; icon: string; offset: number; distM: number; isWaypoint: boolean }> = [];
		for (const m of nh.markers) {
			if (m.solved && m.kind !== 'elevator-shaft') continue;
			const c = computeCompassOffset(nh.playerX, nh.playerZ, nh.playerYaw, m.x, m.z);
			if (c.visible) {
				out.push({ id: m.id, icon: markerIcon(m.kind), offset: c.offset, distM: c.distM, isWaypoint: false });
			}
		}
		if (nh.waypoint) {
			const cw = computeCompassOffset(nh.playerX, nh.playerZ, nh.playerYaw, nh.waypoint.x, nh.waypoint.z);
			if (cw.visible) {
				out.push({ id: 'waypoint', icon: '◆', offset: cw.offset, distM: cw.distM, isWaypoint: true });
			}
		}
		return out;
	});
	const radarCells = $derived(
		hud.navHud && navHudMode === 'radar'
			? buildTacticalGrid(hud.navHud.playerX, hud.navHud.playerZ, hud.navHud.seed, new Set(hud.navHud.poweredChunks), 2)
			: []
	);
	const tacticalCells = $derived(
		hud.navHud && tacticalMapOpen
			? buildTacticalGrid(hud.navHud.playerX, hud.navHud.playerZ, hud.navHud.seed, new Set(hud.navHud.poweredChunks), 5)
			: []
	);

	$effect(() => {
		const ct = hud.activeCodeTerminal;
		const nextId = ct?.id ?? null;
		if (nextId !== lastCodeTermId) {
			lastCodeTermId = nextId;
			if (ct) codeDraftLine = ct.currentLine;
		}
	});

	$effect(() => {
		const bc = hud.activeBotCard;
		const nextBotId = bc?.id ?? null;
		if (nextBotId !== lastBotCardId) {
			lastBotCardId = nextBotId;
			if (bc?.scriptRaw) botScriptDraft = bc.scriptRaw;
		}
	});

	const daemonClassChoices: Array<{ id: DaemonClass | 'none'; label: string }> = [
		{ id: 'none', label: 'COMBAT AI' },
		{ id: 'crawler-guide', label: 'CRAWLER' },
		{ id: 'garbage-collector', label: 'GC-BOT' },
		{ id: 'firewall-guard', label: 'FIREWALL' },
		{ id: 'data-runner', label: 'RUNNER' },
		{ id: 'cron-swarm', label: 'CRON' }
	];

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
								appState.osmModalOpen ||
								appState.gameMenuOpen ||
								appState.mobileHudEditorOpen
						)
				},
				{
					startInBuilder: untrack(() => appState.customStartInBuilder),
					quality: untrack(() => appState.quality),
					isTouch: untrack(() => appState.isTouchDevice),
					isHost: untrack(() => appState.activeCustomIsHost),
					allowGuestBuild: untrack(() => appState.customCoopBuild),
					hostPeerId: untrack(() => appState.activeCustomHostPeerId),
					spawnBesidePeer: untrack(() => appState.pendingJoinTargetPose)
				}
			);
		} catch {
			return;
		}

		world = instance;
		appState.setFpsRestoreHandler(() => instance.getControls().requestPointerLock());
		instance.setGravityMode(appState.gravityMode);

		const onMapShortcut = (e: KeyboardEvent) => {
			if (e.code !== 'KeyM') return;
			const tag = document.activeElement?.tagName;
			if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
			if (appState.isInputBlocked() || hud.buildMode) return;
			if (hud.osmHud) {
				e.preventDefault();
				toggleOsmMap();
				return;
			}
			if (!hud.navHud) return;
			e.preventDefault();
			toggleTacticalMap();
		};
		window.addEventListener('keydown', onMapShortcut);

		return () => {
			window.removeEventListener('keydown', onMapShortcut);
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
		const d = appState.botDensity;
		if (world) world.setBotDensity(d);
	});

	$effect(() => {
		const on = appState.osmAnomaliesEnabled;
		if (world) world.setOsmAnomaliesEnabled(on);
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
		const ver = appState.activeCustomMapVersion;
		const nextMap = appState.activeCustomMap;
		if (world && nextMap && ver !== lastLoadedMapVersion) {
			lastLoadedMapVersion = ver;
			mapNameDraft = nextMap.name;
			world.loadMap(nextMap, {
				builder: appState.customStartInBuilder,
				isHost: appState.activeCustomIsHost,
				allowGuestBuild: appState.customCoopBuild,
				hostPeerId: appState.activeCustomHostPeerId,
				spawnBesidePeer: appState.pendingJoinTargetPose
			});
		}
	});

	function launchPreset(preset: WorldPresetId) {
		launchMenuOpen = false;
		mobileDrawerOpen = false;
		world?.launchPlayInPreset(preset);
	}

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

	const structuralTools = new Set(['cube', 'pillar', 'wall', 'platform', 'ramp', 'slope', 'jump-pad']);
	const mobileQuickTools: BuilderToolKind[] = ['cube', 'platform', 'ramp', 'slope', 'pillar', 'jump-pad', 'cycle', 'bot'];
	const factionChoices: BotFaction[] = ['enemy', 'friendly', 'companion', 'neutral'];
	const kitChoices: SkillKitId[] = ['disc', 'blade', 'pulse', 'hacker'];
	const behaviorChoices: MapBlockBehavior[] = ['static', 'crumble', 'moving', 'falling'];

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

<div class="custom-root">
	<div bind:this={viewportEl} class="viewport"></div>

	{#if !hud.buildMode}
		<!-- Minimal Clean Play Mode Controls -->
		<div class="play-minibar">
			{#if hud.osmHud}
				<button
					type="button"
					class="hud-btn cyan"
					onclick={() => {
						soundEngine.playUiClick();
						world?.toggleOsmVisualStyle();
					}}
					title={t('osm.toggleStyle', appState.lang)}
				>
					{#if hud.osmHud.style === 'daylight'}
						<Moon size={13} />
						<span class="hide-sm">{t('osm.shortCyber', appState.lang)}</span>
					{:else}
						<Sun size={13} />
						<span class="hide-sm">{t('osm.shortDay', appState.lang)}</span>
					{/if}
				</button>
				<button
					type="button"
					class="hud-btn green"
					onclick={() => {
						soundEngine.playUiClick();
						appState.osmModalOpen = true;
					}}
					title={t('osm.changeLocation', appState.lang)}
				>
					<Globe size={13} />
					<span class="hide-sm">{t('osm.shortLoc', appState.lang)}</span>
				</button>
				<button
					type="button"
					class="hud-btn cyan"
					class:lit={osmMapExpanded}
					onclick={toggleOsmMap}
					title={`${t('osm.mapModalTitle', appState.lang)} [M]`}
				>
					<MapIcon size={13} />
					<span>[M]</span>
				</button>
				<button
					type="button"
					class="hud-btn cyan"
					class:lit={Boolean(hud.activeBotCard)}
					onclick={() => {
						soundEngine.playUiClick();
						world?.toggleOsmHelperDrone();
					}}
					title={t('bots.actions.osmDrone', appState.lang)}
				>
					<Cpu size={13} />
					<span class="hide-sm">{t('bots.actions.osmDrone', appState.lang)}</span>
				</button>
				<button
					type="button"
					class="hud-btn"
					class:lit={appState.osmAnomaliesEnabled}
					onclick={() => appState.toggleOsmAnomalies()}
					title={t('zones.anomaliesLabel', appState.lang)}
				>
					<span>{appState.osmAnomaliesEnabled ? '🔴' : '🕊️'}</span>
					<span class="hide-sm">{appState.osmAnomaliesEnabled ? t('zones.anomaliesOn', appState.lang) : t('zones.anomaliesOff', appState.lang)}</span>
				</button>
			{/if}
			{#if hud.navHud}
				<button
					type="button"
					class="hud-btn"
					onclick={cycleNavHudMode}
					title={t('city.nav.cycleMode', appState.lang)}
				>
					<Compass size={13} />
					<span class="hide-sm">{t(`city.nav.modes.${navHudMode}`, appState.lang)}</span>
				</button>
				<button
					type="button"
					class="hud-btn cyan"
					class:lit={tacticalMapOpen}
					onclick={toggleTacticalMap}
					title={`${t('city.nav.mapTitle', appState.lang)} [M]`}
				>
					<MapIcon size={13} />
					<span>[M]</span>
				</button>
			{/if}
			{#if hud.isHost && appState.netPeerCount > 0}
				<button
					type="button"
					class="hud-btn green"
					class:lit={hud.allowGuestBuild}
					onclick={() => {
						soundEngine.playUiClick();
						world?.setAllowGuestBuild(!hud.allowGuestBuild);
					}}
				>
					<Users size={14} />
					<span class="hide-sm">{t('builder.coopBuild', appState.lang)}</span>
				</button>
			{/if}
			{#if hud.isHost || hud.allowGuestBuild}
				<button type="button" class="hud-btn cyan" onclick={() => world?.setBuildMode(true)}>
					<Hammer size={14} />
					<span>{t('builder.backToBuild', appState.lang)} [B]</span>
				</button>
			{/if}
			<button type="button" class="hud-btn exit" onclick={onExitTo3d}>
				<DoorOpen size={14} />
				<span>{t('builder.exitLobby', appState.lang)}</span>
			</button>
		</div>

		{#if hud.navHud && navHudMode === 'compass'}
			<div class="skyrim-compass" aria-label="Compass">
				<div class="compass-center-tick"></div>
				{#each compassCardinals as tk (tk.label)}
					<span class="compass-cardinal" style:left={`${50 + tk.offset * 46}%`}>{tk.label}</span>
				{/each}
				{#each compassMarkers as mk (mk.id)}
					<span
						class="compass-blip"
						class:wp={mk.isWaypoint}
						style:left={`${50 + mk.offset * 46}%`}
						title={`${mk.distM}m`}
					>
						{mk.icon}
					</span>
				{/each}
			</div>
		{/if}

		{#if hud.osmHud && !hud.buildMode}
			<OsmMinimap
				lat={hud.osmHud.lat}
				lon={hud.osmHud.lon}
				playerYaw={hud.osmHud.playerYaw}
				style={hud.osmHud.style}
				anomalies={hud.osmAnomalyMarkers ?? []}
				expanded={osmMapExpanded}
				onToggleExpand={toggleOsmMap}
				onDropWaypoint={(lat, lon) => world?.dropOsmWaypointAtLatLon(lat, lon)}
				onTeleport={(lat, lon) => world?.teleportToOsmLatLon(lat, lon)}
			/>
		{/if}

		{#if hud.navHud && navHudMode === 'radar' && !hud.osmHud}
			<button
				type="button"
				class="city-radar"
				onclick={toggleTacticalMap}
				title={`${t('city.nav.mapTitle', appState.lang)} [M]`}
			>
				<div class="radar-grid">
					{#each radarCells as cell (`${cell.cx},${cell.cz}`)}
						{@const bCol = BIOME_MAP_COLORS[cell.biome]}
						<div
							class="radar-cell"
							class:powered={cell.powered}
							style:background={cell.powered && cell.biome === 'blackout-sector' ? '#0f4c46' : bCol.fill}
							style:border-color={cell.powered ? '#00ff9d' : bCol.stroke}
						></div>
					{/each}
				</div>
				{#if hud.navHud}
					{#each hud.navHud.markers as mk (mk.id)}
						{@const rx = Math.max(6, Math.min(94, 50 + ((mk.x - hud.navHud.playerX) / 160) * 100))}
						{@const rz = Math.max(6, Math.min(94, 50 + ((mk.z - hud.navHud.playerZ) / 160) * 100))}
						<span class="radar-dot" class:solved={mk.solved} style:left={`${rx}%`} style:top={`${rz}%`}></span>
					{/each}
					{#if hud.navHud.waypoint}
						{@const wx = Math.max(6, Math.min(94, 50 + ((hud.navHud.waypoint.x - hud.navHud.playerX) / 160) * 100))}
						{@const wz = Math.max(6, Math.min(94, 50 + ((hud.navHud.waypoint.z - hud.navHud.playerZ) / 160) * 100))}
						<span class="radar-wp" style:left={`${wx}%`} style:top={`${wz}%`}>◆</span>
					{/if}
					<span
						class="radar-player"
						style:transform={`translate(-50%, -50%) rotate(${-hud.navHud.playerYaw}rad)`}
					>▲</span>
				{/if}
			</button>
		{/if}

		{#if tacticalMapOpen && hud.navHud}
			<div class="tactical-map-overlay" role="dialog" aria-label="City Tactical Map">
				<div class="tactical-map-card">
					<div class="bot-card-head">
						<div>
							<div class="bot-card-title">
								<MapPin size={14} />
								<span>{t('city.nav.mapTitle', appState.lang)}</span>
							</div>
							<div class="bot-card-sub">{t('city.nav.mapHint', appState.lang)}</div>
						</div>
						<button type="button" class="bot-close-btn" onclick={() => (tacticalMapOpen = false)}>×</button>
					</div>

					<div class="tactical-stats">
						<span>⚡ {t('city.nav.powered', appState.lang)}: {hud.navHud.progress.powered}</span>
						<span>💻 {t('city.nav.terminals', appState.lang)}: {hud.navHud.progress.terminals}</span>
						<span>📡 {t('city.nav.antennas', appState.lang)}: {hud.navHud.progress.antennas}</span>
						<span>💡 {t('city.nav.lamps', appState.lang)}: {hud.navHud.progress.lamps}</span>
					</div>

					<div class="tactical-grid">
						{#each tacticalCells as cell (`${cell.cx},${cell.cz}`)}
							{@const bCol = BIOME_MAP_COLORS[cell.biome]}
							<button
								type="button"
								class="tactical-cell"
								class:player={cell.isPlayerChunk}
								class:powered={cell.powered}
								style:background={cell.powered && cell.biome === 'blackout-sector' ? '#0f4c46' : bCol.fill}
								style:border-color={cell.isPlayerChunk ? '#ffe600' : cell.powered ? '#00ff9d' : bCol.stroke}
								onclick={() => world?.setManualWaypoint(cell.worldX, cell.worldZ)}
								title={`${cell.biome.toUpperCase()} (${cell.worldX}, ${cell.worldZ})`}
							>
								<span>{cell.isPlayerChunk ? '▲' : appState.lang === 'tr' ? bCol.shortTr : bCol.shortEn}</span>
							</button>
						{/each}
					</div>
				</div>
			</div>
		{/if}
	{:else}
		<!-- Top Builder Controls Bar -->
		<div class="builder-hud top-bar">
			<div class="bar-left">
				<button
					type="button"
					class="mode-toggle"
					onclick={() => {
						launchMenuOpen = false;
						world?.toggleBuildMode();
					}}
				>
					<Play size={14} />
					<span>{t('builder.playNow', appState.lang)} [B]</span>
				</button>

				<div class="launch-wrap">
					<button
						type="button"
						class="hud-btn cyan"
						class:lit={launchMenuOpen}
						onclick={() => {
							soundEngine.playUiClick();
							launchMenuOpen = !launchMenuOpen;
						}}
					>
						<span>{t('builder.launchMode', appState.lang)}</span>
						<ChevronDown size={13} />
					</button>
					{#if launchMenuOpen}
						<div class="launch-popover">
							<button type="button" class="sp-chip" onclick={() => launchPreset('sandbox')}>SANDBOX</button>
							<button type="button" class="sp-chip" onclick={() => launchPreset('arena')}>ARENA</button>
							<button type="button" class="sp-chip" onclick={() => launchPreset('coop')}>CO-OP</button>
							<button type="button" class="sp-chip" onclick={() => launchPreset('moto')}>MOTO</button>
							<button type="button" class="sp-chip" onclick={() => launchPreset('purge')}>PURGE</button>
						</div>
					{/if}
				</div>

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

				{#if appState.isTouchDevice}
					<button
						type="button"
						class="hud-btn cyan"
						class:lit={mobileDrawerOpen}
						onclick={() => {
							soundEngine.playUiClick();
							mobileDrawerOpen = !mobileDrawerOpen;
						}}
					>
						<Wrench size={14} />
						<span>{t('builder.toolsDrawer', appState.lang)}</span>
					</button>
				{/if}

				{#if !appState.isTouchDevice || mobileDrawerOpen}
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

					<button
						type="button"
						class="hud-btn"
						class:lit={settingsOpen}
						onclick={() => {
							soundEngine.playUiClick();
							settingsOpen = !settingsOpen;
						}}
					>
						<Sliders size={14} />
						<span>{t('builder.mapSettings', appState.lang)}</span>
					</button>
				{/if}
			</div>

			<div class="bar-right">
				{#if hud.isHost}
					<button
						type="button"
						class="hud-btn green"
						class:lit={hud.allowGuestBuild}
						onclick={() => {
							soundEngine.playUiClick();
							world?.setAllowGuestBuild(!hud.allowGuestBuild);
						}}
					>
						<Users size={14} />
						<span>{t('builder.coopBuild', appState.lang)}</span>
					</button>
				{/if}

				{#if !appState.isTouchDevice || mobileDrawerOpen}
					<span class="counter-chip">{hud.objectCount}/{hud.maxObjects}</span>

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
				{/if}

				<button type="button" class="hud-btn exit" onclick={onExitTo3d}>
					<DoorOpen size={14} />
					<span>{t('builder.exitLobby', appState.lang)}</span>
				</button>
			</div>
		</div>
		<!-- Always-available compact mobile quick-build bar (never traps movement/look) -->
		{#if appState.isTouchDevice && !mobileDrawerOpen}
			<div class="mobile-quick-build-bar">
				{#each mobileQuickTools as qTool}
					<button
						type="button"
						class="mq-btn"
						class:selected={hud.tool === qTool}
						onclick={() => {
							soundEngine.playUiClick();
							world?.setTool(qTool);
						}}
					>
						{t(`builder.tools.${qTool}`, appState.lang)}
					</button>
				{/each}
				<button
					type="button"
					class="mq-btn"
					class:lit={hud.layerLockEnabled}
					onclick={() => world?.toggleLayerLock()}
				>
					Y:{hud.layerLockY}
				</button>
				<button
					type="button"
					class="mq-btn"
					disabled={!hud.canUndo}
					onclick={() => world?.undoLast()}
					aria-label="Undo"
				>
					<Undo2 size={12} />
				</button>
			</div>
		{/if}
	{/if}

	{#if hud.buildMode && settingsOpen}
		<div class="settings-popover">
			<div class="sp-row">
				<span>{t('builder.boundsSize', appState.lang)} ({hud.mapHalfSize * 2}m):</span>
				<div class="sp-btns">
					{#each [24, 40, 60, 80] as half}
						<button
							type="button"
							class="sp-chip"
							class:active={hud.mapHalfSize === half}
							onclick={() => world?.setMapBoundsHalfSize(half)}
						>
							{half * 2}m
						</button>
					{/each}
				</div>
			</div>

			<div class="sp-row">
				<span>{t('builder.rulesLabel', appState.lang)}:</span>
				<div class="sp-btns">
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.combat}
						onclick={() => world?.applyRules({ combat: !hud.rules.combat })}
					>
						COMBAT
					</button>
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.pvp}
						onclick={() => world?.applyRules({ pvp: !hud.rules.pvp })}
					>
						PVP
					</button>
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.vehicles}
						onclick={() => world?.applyRules({ vehicles: !hud.rules.vehicles })}
					>
						MOTOR
					</button>
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.discs}
						onclick={() => world?.applyRules({ discs: !hud.rules.discs })}
					>
						DISCS
					</button>
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.trails}
						onclick={() => world?.applyRules({ trails: !hud.rules.trails })}
					>
						TRAILS
					</button>
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.purge}
						onclick={() => world?.applyRules({ purge: !hud.rules.purge })}
					>
						PURGE
					</button>
				</div>
			</div>

			<div class="sp-row">
				<span>{t('builder.trailLifeLabel', appState.lang)}:</span>
				<div class="sp-btns">
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.trailLifeSec > 0 && hud.rules.trailLifeSec <= 8}
						onclick={() => world?.applyRules({ trailLifeSec: 8 })}
					>
						8s
					</button>
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.trailLifeSec >= 12}
						onclick={() => world?.applyRules({ trailLifeSec: 15 })}
					>
						15s
					</button>
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.trailLifeSec === 0}
						onclick={() => world?.applyRules({ trailLifeSec: 0 })}
					>
						∞
					</button>
				</div>
			</div>

			<div class="sp-row">
				<span>{t('builder.purgeSettings', appState.lang)}:</span>
				<div class="sp-btns">
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.purgeVariant === 'glitch'}
						onclick={() => world?.applyRules({ purge: true, purgeVariant: 'glitch' })}
					>
						GLITCH
					</button>
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.purgeVariant === 'escape'}
						onclick={() => world?.applyRules({ purge: true, purgeVariant: 'escape' })}
					>
						ESCAPE
					</button>
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.purgeVariant === 'dino-run'}
						onclick={() => world?.applyRules({ purge: true, purgeVariant: 'dino-run', purgeEndless: true })}
					>
						DINO-RUN
					</button>
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.purgeCollapseStyle === 'ring'}
						onclick={() => world?.applyRules({ purgeCollapseStyle: 'ring' })}
					>
						RING
					</button>
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.purgeCollapseStyle === 'sectors'}
						onclick={() => world?.applyRules({ purgeCollapseStyle: 'sectors' })}
					>
						SECTORS
					</button>
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.purgeCollapseStyle === 'both'}
						onclick={() => world?.applyRules({ purgeCollapseStyle: 'both' })}
					>
						BOTH
					</button>
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.purgeEndless}
						onclick={() => world?.applyRules({ purgeEndless: !hud.rules.purgeEndless })}
					>
						ENDLESS
					</button>
					<button
						type="button"
						class="sp-chip"
						class:active={hud.rules.purgeHardcore}
						onclick={() => world?.applyRules({ purgeHardcore: !hud.rules.purgeHardcore })}
					>
						HARDCORE
					</button>
				</div>
			</div>

			<div class="sp-row">
				<span>{t('builder.gravityLabel', appState.lang)}:</span>
				<div class="sp-btns">
					{#each ['normal', 'low', 'zero'] as const as g}
						<button
							type="button"
							class="sp-chip"
							class:active={hud.rules.gravity === g}
							onclick={() => world?.applyRules({ gravity: g })}
						>
							{g.toUpperCase()}
						</button>
					{/each}
				</div>
			</div>

			<div class="sp-row">
				<span>{t('builder.infiniteWorld', appState.lang)}:</span>
				<div class="sp-btns">
					<button
						type="button"
						class="sp-chip"
						class:active={hud.infiniteWorld}
						onclick={() => world?.toggleInfiniteWorld()}
					>
						{hud.infiniteWorld ? '∞ ON' : 'FIXED'}
					</button>
				</div>
			</div>

			<div class="sp-row">
				<span>{t('builder.weatherLabel', appState.lang)}:</span>
				<div class="sp-btns">
					{#each ['auto', 'clear', 'patch-rain', 'ddos-storm'] as const as wm}
						<button
							type="button"
							class="sp-chip"
							class:active={wm !== 'auto' && hud.weatherState === wm}
							onclick={() => world?.setWeather(wm as PacketWeatherState | 'auto')}
						>
							{wm === 'patch-rain' ? 'PATCH' : wm === 'ddos-storm' ? 'DDOS' : wm.toUpperCase()}
						</button>
					{/each}
				</div>
			</div>
		</div>
	{/if}

	{#if hud.buildMode && (!appState.isTouchDevice || mobileDrawerOpen)}
		<!-- Inspector Strip (Dimensions, Colors, Layer Lock, Bot Config, Region Copy) -->
		<div class="builder-hud inspector-strip">
			<div class="insp-group">
				<button
					type="button"
					class="mini-btn"
					class:lit={hud.gridStep === 1}
					onclick={() => world?.setGridStep(hud.gridStep === 2 ? 1 : 2)}
				>
					GRID {hud.gridStep}m
				</button>

				<button
					type="button"
					class="mini-btn"
					class:lit={hud.layerLockEnabled}
					onclick={() => world?.toggleLayerLock()}
				>
					<Layers size={12} />
					<span>Y:{hud.layerLockY}m</span>
				</button>
				<button type="button" class="mini-btn" onclick={() => world?.nudgeLayerY(-1)}>-</button>
				<button type="button" class="mini-btn" onclick={() => world?.nudgeLayerY(1)}>+</button>

				{#if hud.skyCamera}
					<button
						type="button"
						class="mini-btn"
						class:lit={hud.dragFillEnabled}
						onclick={() => world?.toggleDragFill()}
					>
						<Paintbrush size={12} />
						<span>{t('builder.dragFill', appState.lang)}</span>
					</button>
				{/if}

				<button type="button" class="mini-btn" onclick={() => world?.eyedropHovered()} title="Eyedropper [I]">
					<Pipette size={12} />
					<span>[I]</span>
				</button>
			</div>

			{#if structuralTools.has(hud.tool)}
				<div class="insp-group">
					<span class="dim-label">W:{hud.brushSize.sx}</span>
					<button type="button" class="mini-btn" onclick={() => world?.adjustBrushSize('sx', -1)}>-</button>
					<button type="button" class="mini-btn" onclick={() => world?.adjustBrushSize('sx', 1)}>+</button>
					<span class="dim-label">H:{hud.brushSize.sy}</span>
					<button type="button" class="mini-btn" onclick={() => world?.adjustBrushSize('sy', -1)}>-</button>
					<button type="button" class="mini-btn" onclick={() => world?.adjustBrushSize('sy', 1)}>+</button>
					<span class="dim-label">D:{hud.brushSize.sz}</span>
					<button type="button" class="mini-btn" onclick={() => world?.adjustBrushSize('sz', -1)}>-</button>
					<button type="button" class="mini-btn" onclick={() => world?.adjustBrushSize('sz', 1)}>+</button>
				</div>
				<div class="insp-group">
					{#each behaviorChoices as beh}
						<button
							type="button"
							class="mini-btn"
							class:lit={hud.blockBehavior === beh}
							onclick={() => world?.setBlockBehavior(beh)}
						>
							{t(`builder.behaviors.${beh}`, appState.lang)}
						</button>
					{/each}
					{#if hud.blockBehavior === 'moving'}
						{#each ['x', 'y', 'z'] as const as ax}
							<button
								type="button"
								class="mini-btn"
								class:lit={hud.blockMoveAxis === ax}
								onclick={() => world?.setBlockMoveAxis(ax)}
							>
								{ax.toUpperCase()}
							</button>
						{/each}
					{/if}
				</div>
			{:else if hud.tool === 'bot'}
				<div class="insp-group">
					{#each factionChoices as f}
						<button
							type="button"
							class="mini-btn"
							class:lit={hud.botFaction === f}
							onclick={() => world?.setBotConfig({ faction: f })}
						>
							{t(`builder.factions.${f}`, appState.lang)}
						</button>
					{/each}
					<select
						class="mini-select"
						value={hud.botKit}
						onchange={(e) => world?.setBotConfig({ kit: (e.currentTarget as HTMLSelectElement).value as SkillKitId })}
					>
						{#each kitChoices as k}
							<option value={k}>{k.toUpperCase()}</option>
						{/each}
					</select>
					<button
						type="button"
						class="mini-btn"
						class:lit={hud.botImmortal}
						onclick={() => world?.setBotConfig({ immortal: !hud.botImmortal })}
					>
						IMMORTAL
					</button>
					<select
						class="mini-select"
						value={hud.daemonClass}
						onchange={(e) =>
							world?.setBotConfig({ daemonClass: (e.currentTarget as HTMLSelectElement).value as DaemonClass | 'none' })}
					>
						{#each daemonClassChoices as dc}
							<option value={dc.id}>{dc.label}</option>
						{/each}
					</select>
				</div>
			{:else if hud.tool === 'bot-spawner'}
				<div class="insp-group">
					<button
						type="button"
						class="mini-btn"
						class:lit={hud.botFaction === 'enemy'}
						style="border-color: rgba(255, 34, 68, 0.55); color: #ff4466;"
						onclick={() => world?.setBotConfig({ faction: 'enemy' })}
					>
						ENEMY
					</button>
					<button
						type="button"
						class="mini-btn"
						class:lit={hud.botFaction === 'friendly'}
						style="border-color: rgba(0, 255, 157, 0.55); color: #00ff9d;"
						onclick={() => world?.setBotConfig({ faction: 'friendly' })}
					>
						FRIENDLY
					</button>
				</div>
			{:else if hud.tool === 'teleporter'}
				<div class="insp-group">
					<button
						type="button"
						class="mini-btn"
						class:lit={hud.teleporterTagMode === 'auto'}
						onclick={() => world?.setTeleporterConfig({ mode: hud.teleporterTagMode === 'auto' ? 'manual' : 'auto' })}
					>
						{hud.teleporterTagMode === 'auto' ? `OTO:${hud.nextAutoTeleporterTag}` : 'MANUEL'}
					</button>
					{#each ['1', '2', '3', '4'] as grp}
						<button
							type="button"
							class="mini-btn"
							class:lit={hud.teleporterTagMode === 'manual' && hud.teleporterGroup === grp}
							onclick={() => world?.setTeleporterConfig({ mode: 'manual', group: grp })}
						>
							#{grp}
						</button>
					{/each}
					{#each ['A', 'B'] as const as sd}
						<button
							type="button"
							class="mini-btn cyan"
							class:lit={hud.teleporterTagMode === 'manual' && hud.teleporterSide === sd}
							onclick={() => world?.setTeleporterConfig({ mode: 'manual', side: sd })}
						>
							{sd}
						</button>
					{/each}
					{#if hud.hasHoverTarget && hud.hoverLabel.startsWith('TELEPORTER')}
						<button type="button" class="mini-btn green" onclick={() => world?.cycleHoveredTeleporterTag()}>
							[E] {hud.hoverLabel.replace('TELEPORTER ', '')}
						</button>
					{/if}
				</div>
			{/if}

			<div class="insp-group">
				{#each BUILDER_NEON_PALETTE as hex}
					<button
						type="button"
						class="swatch-btn"
						class:selected={hud.brushColor.toLowerCase() === hex.toLowerCase()}
						style={`background:${hex}`}
						onclick={() => world?.setBrushColor(hex)}
						aria-label={`Color ${hex}`}
					></button>
				{/each}
			</div>

			<!-- 3D Box Region Copy / Rotate / Stamp -->
			<div class="insp-group">
				<button
					type="button"
					class="mini-btn"
					class:lit={hud.regionMode !== 'off'}
					onclick={() => world?.startRegionSelect()}
				>
					<Copy size={12} />
					<span>{t('builder.regionSelect', appState.lang)}</span>
				</button>
				{#if hud.regionMode === 'cornerB' && hud.regionCount > 0}
					<button type="button" class="mini-btn green" onclick={() => world?.copySelectedRegion()}>
						<span>{t('builder.copyCount', appState.lang)} ({hud.regionCount})</span>
					</button>
					<button type="button" class="mini-btn danger" onclick={() => world?.deleteSelectedRegion()}>
						<Trash2 size={12} />
					</button>
				{/if}
				{#if hud.copiedCount > 0 && hud.regionMode !== 'stamp'}
					<button type="button" class="mini-btn cyan" onclick={() => world?.enterStampMode()}>
						<Stamp size={12} />
						<span>{t('builder.stamp', appState.lang)} ({hud.copiedCount})</span>
					</button>
				{/if}
			</div>
		</div>

		<!-- Bottom Palette Dock -->
		<div class="builder-hud palette-dock" class:mobile-drawer={appState.isTouchDevice}>
			<div class="palette-tools">
				{#each BUILDER_TOOL_ORDER as tool, idx}
					<button
						type="button"
						class="tool-btn"
						class:selected={hud.tool === tool}
						onclick={() => {
							world?.setTool(tool);
							if (appState.isTouchDevice) mobileDrawerOpen = false;
						}}
					>
						{#if idx < 10}
							<span class="tool-key">{idx === 9 ? '0' : idx + 1}</span>
						{/if}
						<span>{t(`builder.tools.${tool}`, appState.lang)}</span>
					</button>
				{/each}
			</div>

			<div class="palette-actions">
				<button type="button" class="hud-btn cyan" onclick={() => world?.placeAtGhost()}>
					<span>+ {t('builder.place', appState.lang)}</span>
				</button>
				<button
					type="button"
					class="hud-btn danger"
					onclick={() => world?.deleteAtGhost()}
				>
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
					title="Undo [Z]"
				>
					<Undo2 size={14} />
					<span>[Z]</span>
				</button>
				<button
					type="button"
					class="hud-btn"
					disabled={!hud.canRedo}
					onclick={() => world?.redoLast()}
					title="Redo [Y]"
				>
					<Redo2 size={14} />
					<span>[Y]</span>
				</button>
				{#if appState.isTouchDevice}
					<button
						type="button"
						class="hud-btn green"
						onclick={() => {
							soundEngine.playUiClick();
							mobileDrawerOpen = false;
						}}
					>
						<span>OK</span>
					</button>
				{/if}
			</div>

			<div class="hint-line">
				{#if hud.hasHoverTarget}
					<span class="hover-tag">{hud.hoverLabel} · RMB {t('builder.delete', appState.lang)} ·</span>
				{/if}
				{hud.skyCamera ? t('builder.skyHint', appState.lang) : t('builder.fpsHint', appState.lang)}
				· ({hud.ghostPos.x}, {hud.ghostPos.y}, {hud.ghostPos.z})
			</div>
		</div>
	{/if}

	{#if !hud.buildMode}
		{#if (fpsLocked || hud.charging || hud.voxelWorld || hud.archWorld) && !appState.gameMenuOpen && !appState.portalModalOpen && !appState.osmModalOpen}
			<div class="crosshair-wrap" aria-hidden="true">
				<div class="crosshair-dot"></div>
			</div>
		{/if}

		{#if appState.gliding || hud.gliding || hud.hasFinish || hud.totalCheckpoints > 0}
			<div class="hud-rail-top-center">
				{#if appState.gliding || hud.gliding}
					<div class="glide-pill">
						<Wind size={13} />
						<span>{t('hud.gliding', appState.lang)}</span>
					</div>
				{/if}

				{#if hud.hasFinish || hud.totalCheckpoints > 0}
					<div class="race-hud">
						<Timer size={14} />
						<span>{hud.raceActive ? `${hud.raceElapsedSec.toFixed(2)}s` : 'READY'}</span>
						{#if hud.totalCheckpoints > 0}
							<span>CP {hud.checkpointsPassed}/{hud.totalCheckpoints}</span>
						{/if}
						{#if hud.bestRaceSec !== null}
							<span class="best-lap">BEST {hud.bestRaceSec.toFixed(2)}s</span>
						{/if}
					</div>
				{/if}
			</div>
		{/if}

		{#if hud.voxelWorld || hud.archWorld || hud.infiniteWorld || hud.osmHud || hud.activeQuest || hud.activeBotCard || hud.activeElevator || hud.activeCircuitPuzzle || hud.activeCodeTerminal || hud.activeOsmInspect || hud.activeCorruptedHud}
			<div class="hud-rail-left-stack">
				{#if hud.activeCorruptedHud}
					{@const cz = hud.activeCorruptedHud}
					<div class="city-card corrupted-zone-card" class:liberated={cz.liberated} role="region" aria-label={cz.label}>
						<div class="bot-card-head">
							<div>
								<div class="bot-card-title">{cz.liberated ? '🛡️' : '⚠️'} {cz.label}</div>
								<div class="bot-card-sub">
									{cz.liberated ? t('zones.liberated', appState.lang) : t('zones.active', appState.lang)}
								</div>
							</div>
						</div>
						{#if !cz.liberated}
							<div class="zone-stats-row">
								<span>{t('zones.relays', appState.lang)}: {cz.relaysDisabled}/{cz.relaysTotal}</span>
								<span>{t('zones.core', appState.lang)}: %{cz.corePct}</span>
								<span>{t('zones.hostiles', appState.lang)}: {cz.corruptedRemaining}</span>
								<span>{t('zones.gates', appState.lang)}: {cz.enemyDoorsOpen}</span>
							</div>
						{/if}
					</div>
				{/if}
				{#if hud.osmHud}
					<div class="voxel-status-strip" aria-live="polite">
						<span class="voxel-biome-chip">
							🌍 {hud.osmHud.currentDistrict ? `${hud.osmHud.currentDistrict} · ${hud.osmHud.label}` : hud.osmHud.label}
						</span>
						{#if hud.osmHud.currentStreet}
							<span class="osm-street-chip">🛣️ {hud.osmHud.currentStreet}</span>
						{/if}
						<span class="voxel-buffer-chip">
							{hud.osmHud.lat.toFixed(4)}, {hud.osmHud.lon.toFixed(4)} · {hud.osmHud.elevM}m
						</span>
						{#if hud.osmHud.underwater}
							<span class="osm-underwater-chip">
								🌊 {t('osm.underwater', appState.lang)}: -{hud.osmHud.waterDepthM.toFixed(1)}m
							</span>
						{/if}
						{#if hud.osmHud.loading}
							<span class="quest-pill">{t('osm.streaming', appState.lang)}</span>
						{:else if hud.osmHud.offlineFallback}
							<span class="quest-pill">{t('osm.offlineFallback', appState.lang)}</span>
						{/if}
					</div>
				{/if}

				{#if hud.activeOsmInspect}
					{@const oi = hud.activeOsmInspect}
					<div class="city-card osm-inspect-card" role="region" aria-label={t('osm.inspectTitle', appState.lang)}>
						<div class="bot-card-head">
							<div>
								<div class="bot-card-title">{oi.icon} {oi.name}</div>
								<div class="bot-card-sub">
									{appState.lang === 'tr' ? oi.categoryLabelTr : oi.categoryLabelEn}
									{#if oi.street}
										· {oi.street}{oi.houseNumber ? ` No:${oi.houseNumber}` : ''}
									{/if}
								</div>
							</div>
							<button type="button" class="bot-close-btn" onclick={() => world?.closeOsmInspect()}>×</button>
						</div>
						{#if oi.floors !== undefined && oi.heightM !== undefined}
							<div class="osm-floor-row">
								<div class="osm-floor-meta">
									<strong>{oi.floors} {t('osm.floorsUnit', appState.lang)}</strong>
									<span>({oi.heightM.toFixed(1)}m)</span>
									{#if oi.source}
										<span class="osm-source-badge">{t(`osm.source.${oi.source}`, appState.lang)}</span>
									{/if}
								</div>
								{#if oi.canCalibrateFloors && oi.buildingKey}
									<div class="osm-floor-btns">
										<button
											type="button"
											class="osm-floor-btn"
											onclick={() => {
												soundEngine.playUiClick();
												world?.calibrateOsmBuildingFloors(oi.buildingKey!, -1);
											}}
											aria-label={t('osm.floorDown', appState.lang)}
										>
											-1
										</button>
										<button
											type="button"
											class="osm-floor-btn"
											onclick={() => {
												soundEngine.playUiClick();
												world?.calibrateOsmBuildingFloors(oi.buildingKey!, 1);
											}}
											aria-label={t('osm.floorUp', appState.lang)}
										>
											+1
										</button>
									</div>
								{/if}
							</div>
						{/if}
						<div class="osm-inspect-coords">
							{oi.lat.toFixed(5)}, {oi.lon.toFixed(5)}
						</div>
					</div>
				{/if}
				{#if hud.voxelWorld || hud.archWorld || (hud.infiniteWorld && !hud.osmHud) || hud.activeQuest}
					<div class="voxel-status-strip" aria-live="polite">
						{#if hud.voxelWorld || hud.archWorld || (hud.infiniteWorld && !hud.osmHud)}
							<span class="voxel-biome-chip">{t(`voxel.biomes.${hud.voxelBiomeLabel.toLowerCase()}`, appState.lang)}</span>
						{/if}
						{#if hud.voxelWorld || hud.archWorld}
							<span class="voxel-buffer-chip">{t('voxel.buffer', appState.lang)}: {hud.voxelBufferCount}</span>
						{/if}
						{#if hud.activeQuest}
							<span class="quest-pill">
								{t(hud.activeQuest.titleKey, appState.lang)}
								{#if hud.activeQuest.targetBiome}
									({t(`voxel.biomes.${hud.activeQuest.targetBiome}`, appState.lang)})
								{:else}
									{hud.activeQuest.progress}/{hud.activeQuest.target}
								{/if}
								{#if hud.activeQuest.distM !== null}
									· {hud.activeQuest.distM}m
								{/if}
							</span>
						{/if}
					</div>
				{/if}

				{#if hud.activeElevator}
					<div class="city-card elevator-card" role="region" aria-label="Neon Light Elevator">
						<div class="bot-card-head">
							<div>
								<div class="bot-card-title">{hud.activeElevator.buildingName}</div>
								<div class="bot-card-sub">{t('city.elevatorHint', appState.lang)} · Y:{hud.activeElevator.currentY}m</div>
							</div>
							<button type="button" class="bot-close-btn" onclick={() => world?.closeElevatorPanel()}>×</button>
						</div>
						<div class="elev-floor-grid">
							{#each [...hud.activeElevator.floors].reverse() as fl}
								<button
									type="button"
									class="elev-floor-btn"
									class:locked={fl.locked}
									class:current={Math.abs(hud.activeElevator.currentY - fl.y) < 1.8}
									onclick={() => world?.selectElevatorFloor(fl.y)}
								>
									<span>{fl.label}</span>
									<span class="elev-m">{fl.locked ? '🔒' : `${fl.y}m`}</span>
								</button>
							{/each}
						</div>
					</div>
				{/if}

				{#if hud.activeCircuitPuzzle}
					<div class="city-card circuit-card" role="region" aria-label="Energy Circuit Puzzle">
						<div class="bot-card-head">
							<div>
								<div class="bot-card-title">{hud.activeCircuitPuzzle.label}</div>
								<div class="bot-card-sub">
									{#if hud.activeCircuitPuzzle.solved}
										✓ {t('city.circuitSolved', appState.lang)} (+{hud.activeCircuitPuzzle.rewardCredits} CR)
									{:else}
										{t('city.circuitHint', appState.lang)} (+{hud.activeCircuitPuzzle.rewardCredits} CR)
									{/if}
								</div>
							</div>
							<button type="button" class="bot-close-btn" onclick={() => world?.closeCircuitPuzzle()}>×</button>
						</div>
						<div
							class="circuit-grid"
							style:grid-template-columns={`repeat(${hud.activeCircuitPuzzle.size}, minmax(0, 1fr))`}
						>
							{#each hud.activeCircuitPuzzle.cells as cell (cell.row * 10 + cell.col)}
								<button
									type="button"
									class="circuit-tile"
									class:powered={cell.powered}
									class:solved={hud.activeCircuitPuzzle.solved}
									onclick={() => world?.rotateCircuitPuzzleCell(cell.row, cell.col)}
									aria-label={`Rotate conduit ${cell.row},${cell.col}`}
								>
									{#if cell.isStart}<span class="port-tag in">IN</span>{/if}
									{#if cell.isEnd}<span class="port-tag out">OUT</span>{/if}
									<svg viewBox="0 0 40 40" class="pipe-svg" aria-hidden="true">
										<circle cx="20" cy="20" r="4.5" fill="currentColor" />
										{#if (cell.mask & 1) !== 0}
											<line x1="20" y1="20" x2="20" y2="2" stroke="currentColor" stroke-width="5.5" stroke-linecap="round" />
										{/if}
										{#if (cell.mask & 2) !== 0}
											<line x1="20" y1="20" x2="38" y2="20" stroke="currentColor" stroke-width="5.5" stroke-linecap="round" />
										{/if}
										{#if (cell.mask & 4) !== 0}
											<line x1="20" y1="20" x2="20" y2="38" stroke="currentColor" stroke-width="5.5" stroke-linecap="round" />
										{/if}
										{#if (cell.mask & 8) !== 0}
											<line x1="20" y1="20" x2="2" y2="20" stroke="currentColor" stroke-width="5.5" stroke-linecap="round" />
										{/if}
									</svg>
								</button>
							{/each}
						</div>
					</div>
				{/if}

				{#if hud.activeCodeTerminal}
					<div class="city-card code-card" role="region" aria-label="Software Code Repair Terminal">
						<div class="bot-card-head">
							<div>
								<div class="bot-card-title">{hud.activeCodeTerminal.title}</div>
								<div class="bot-card-sub">{hud.activeCodeTerminal.description}</div>
							</div>
							<button type="button" class="bot-close-btn" onclick={() => world?.closeCodeTerminal()}>×</button>
						</div>
						<div class="code-editor-box">
							{#each hud.activeCodeTerminal.prefixLines as ln}
								<div class="code-ro-line">{ln}</div>
							{/each}
							<input
								type="text"
								class="code-line-input"
								bind:value={codeDraftLine}
								spellcheck={false}
								onkeydown={(e) => {
									e.stopPropagation();
									if (e.key === 'Enter') world?.runCodeTerminalTests(codeDraftLine);
								}}
								onkeyup={(e) => e.stopPropagation()}
							/>
							{#each hud.activeCodeTerminal.suffixLines as ln}
								<div class="code-ro-line">{ln}</div>
							{/each}
						</div>
						<div class="code-patch-label">{t('city.code.quickPatch', appState.lang)}</div>
						<div class="code-patch-list">
							{#each hud.activeCodeTerminal.quickPatches as patchLine}
								<button
									type="button"
									class="code-patch-chip"
									class:selected={codeDraftLine.trim() === patchLine.trim()}
									onclick={() => {
										codeDraftLine = patchLine;
									}}
								>
									<code>{patchLine.trim()}</code>
								</button>
							{/each}
						</div>
						<button
							type="button"
							class="code-run-btn"
							class:passed={hud.activeCodeTerminal.allPassed}
							onclick={() => world?.runCodeTerminalTests(codeDraftLine)}
						>
							{hud.activeCodeTerminal.allPassed
								? `✓ ${t('city.code.allPassed', appState.lang)} (+${hud.activeCodeTerminal.rewardCredits} CR)`
								: `▶ ${t('city.code.runTests', appState.lang)}`}
						</button>
						<div class="code-test-results">
							{#each hud.activeCodeTerminal.testResults as tr}
								<div class="test-row" class:pass={tr.passed} class:fail={!tr.passed}>
									<span>{tr.passed ? '✓' : '✗'} {tr.name}</span>
									<span class="test-io">({tr.input}) → {tr.actual} / {tr.expected}</span>
								</div>
							{/each}
						</div>
					</div>
				{/if}

				{#if hud.activeBotCard}
					<div class="bot-card" role="region" aria-label="Daemon Interaction">
						<div class="bot-card-head">
							<div>
								<div class="bot-card-title">
									{t(`bots.roles.${hud.activeBotCard.daemonClass}`, appState.lang)}
									<span class="bot-pid">PID:{hud.activeBotCard.pid}</span>
								</div>
								<div class="bot-card-sub">{t(hud.activeBotCard.quickSummary, appState.lang)}</div>
							</div>
							<button type="button" class="bot-close-btn" onclick={() => world?.closeActiveBotCard()}>×</button>
						</div>
						<div class="bot-card-actions">
							{#if hud.activeBotCard.canFollow}
								<button
									type="button"
									class="bot-act-btn"
									class:active={hud.activeBotCard.following}
									onclick={() => world?.toggleActiveBotFollow()}
								>
									{hud.activeBotCard.following ? t('bots.unfollow', appState.lang) : t('bots.follow', appState.lang)}
								</button>
							{/if}
							<button type="button" class="bot-act-btn accent" onclick={() => world?.dispatchBotGuide()}>
								{t('bots.actions.guide', appState.lang)}
							</button>
							<button type="button" class="bot-act-btn" onclick={() => world?.dispatchBotRepair()}>
								{t('bots.actions.repair', appState.lang)}
							</button>
							<button type="button" class="bot-act-btn" onclick={() => world?.dispatchBotSummonVehicle()}>
								{t('bots.actions.summonVehicle', appState.lang)}
							</button>
							<button type="button" class="bot-act-btn" onclick={() => world?.triggerActiveBotScan()}>
								{t('bots.scan', appState.lang)}
							</button>
							<button type="button" class="bot-act-btn accent" onclick={() => world?.acceptBotQuest('next')}>
								{t('bots.quest', appState.lang)}
							</button>
							<button type="button" class="bot-act-btn" onclick={() => world?.tradeBotBuffer()}>
								{t('bots.trade', appState.lang)}
							</button>
							<button
								type="button"
								class="bot-act-btn"
								class:active={botScriptDrawerOpen || hud.activeBotCard.scriptRunning}
								onclick={() => (botScriptDrawerOpen = !botScriptDrawerOpen)}
							>
								{t('bots.script.toggle', appState.lang)}
							</button>
						</div>
						{#if hud.activeBotCard.scriptStatus}
							<div class="bot-script-status">{hud.activeBotCard.scriptStatus}</div>
						{/if}
						{#if botScriptDrawerOpen}
							<div class="bot-script-drawer">
								<div class="bot-preset-row">
									{#each BOT_SCRIPT_PRESETS as preset (preset.id)}
										<button
											type="button"
											class="bot-preset-btn"
											onclick={() => {
												botScriptDraft = preset.script;
												world?.programActiveBot(preset.script);
											}}
										>
											{t(preset.labelKey, appState.lang)}
										</button>
									{/each}
								</div>
								<input
									type="text"
									class="bot-script-input"
									bind:value={botScriptDraft}
									placeholder="goto 10 -6; scan; harvest; loop"
									spellcheck={false}
									onkeydown={(e) => {
										e.stopPropagation();
										if (e.key === 'Enter') world?.programActiveBot(botScriptDraft);
									}}
									onkeyup={(e) => e.stopPropagation()}
								/>
								<div class="bot-script-btns">
									<button type="button" class="bot-act-btn active" onclick={() => world?.programActiveBot(botScriptDraft)}>
										▶ {t('bots.script.run', appState.lang)}
									</button>
									<button type="button" class="bot-act-btn" onclick={() => world?.stopActiveBotScript()}>
										■ {t('bots.script.stop', appState.lang)}
									</button>
								</div>
							</div>
						{/if}
					</div>
				{/if}
			</div>
		{/if}

		{#if hud.voxelWorld || hud.archWorld}
			{#if hud.archWorld}
				<div class="voxel-hotbar" role="toolbar" aria-label="Architectural Modules">
					{#each PLAYABLE_ARCH_MODULES as mod, idx (mod.kind)}
						<button
							type="button"
							class="arch-slot"
							class:active={hud.selectedArchKind === mod.kind}
							title={`${idx + 1}: ${t(mod.labelKey, appState.lang)}`}
							onclick={() => world?.setSelectedArchKind(mod.kind)}
						>
							<span class="voxel-swatch" style:background={mod.color}></span>
							<span class="arch-short">{t(mod.shortKey, appState.lang)}</span>
							<span class="voxel-key">{idx + 1}</span>
						</button>
					{/each}
					<button
						type="button"
						class="arch-rot-btn"
						title="Rotate 90° [R]"
						onclick={() => world?.rotateArchModule()}
					>
						<RotateCw size={13} />
						<span>{hud.archRotationDeg}°</span>
					</button>
				</div>
			{:else}
				<div class="voxel-hotbar" role="toolbar" aria-label="Voxel Blocks">
					{#each VOXEL_PALETTE_BLOCKS as blk, idx (blk.id)}
						<button
							type="button"
							class="voxel-slot"
							class:active={hud.selectedVoxelBlock === blk.id}
							title={`${idx + 1}: ${t(blk.nameKey, appState.lang)}`}
							onclick={() => world?.setSelectedVoxelBlock(blk.id)}
						>
							<span class="voxel-swatch" style:background={blk.color}></span>
							<span class="voxel-key">{idx + 1}</span>
						</button>
					{/each}
				</div>
			{/if}
		{/if}
	{/if}

	{#if hud.cityPrompt && !hud.buildMode}
		<div class="city-interact-hint" role="status" aria-live="polite">{hud.cityPrompt}</div>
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

	{#if appState.isTouchDevice && !appState.mobileHudEditorOpen && !tacticalMapOpen && !osmMapExpanded}
		<MobileControls
			onJoystick={(x, y) => world?.getControls().setJoystickVector(x, y)}
			onLookDelta={(dx, dy) => world?.getControls().addLookDelta(dx, dy)}
			onTap={() => {
				if (!hud.buildMode && (hud.nearBotLabel || hud.cityPrompt)) {
					world?.triggerInteract();
				}
			}}
			onJump={() => world?.getControls().triggerJump()}
			onJumpHold={(held) => world?.setTouchJumpHeld(held)}
			onSprintToggle={(active) => world?.getControls().setSprintToggle(active)}
			onCrouchToggle={(active) => world?.getControls().setCrouchToggle(active)}
			onCrouchHold={(held) => world?.setTouchCrouchHeld(held)}
			onInteract={() => {
				if (hud.buildMode) world?.handlePrimaryBuildAction();
				else world?.triggerInteract();
			}}
			onLandscape={handleLandscapeToggle}
			onPracticeStart={() => world?.startTouchCharge()}
			onPracticeSwipe={(dx, dy) => world?.updateTouchSwipe(dx, dy)}
			onPracticeRelease={() => world?.releaseTouchCharge()}
			onParry={() => world?.triggerParry()}
			onToggleVehicleCam={() => world?.toggleVehicleCamera()}
			mountedVehicle={appState.mountedVehicle}
			nearVehicle={appState.nearVehicle}
			nearBot={Boolean(hud.nearBotLabel)}
			onToggleMount={() => world?.toggleMountCycle()}
			hasNearest={false}
			builderMode={hud.buildMode}
			onBuildPlace={() => world?.handlePrimaryBuildAction()}
			onBuildDelete={() => world?.deleteAtGhost()}
			onBuildRotate={() => world?.rotateSelection()}
			voxelMode={(hud.voxelWorld || hud.archWorld) && !hud.buildMode}
			onVoxelCompile={() => (hud.archWorld ? world?.compileAimedArchModule() : world?.compileAimedVoxel())}
			onVoxelDecompile={() => (hud.archWorld ? world?.decompileAimedArchModule() : world?.decompileAimedVoxel())}
		/>
	{/if}
</div>

<style>
	.custom-root {
		position: fixed;
		inset: 0;
		top: var(--hud-root-top, 56px);
		background: #010409;
		overflow: hidden;
		font-family: var(--font-mono);
		transition: top 0.2s ease;
	}

	.viewport {
		position: absolute;
		inset: 0;
	}

	.builder-hud {
		position: absolute;
		left: 12px;
		right: 12px;
		z-index: 465;
		pointer-events: auto;
	}

	.mobile-quick-build-bar {
		position: absolute;
		top: 52px;
		left: 10px;
		right: 10px;
		z-index: 465;
		display: flex;
		align-items: center;
		gap: 5px;
		overflow-x: auto;
		scrollbar-width: none;
		padding: 5px 7px;
		border-radius: 9px;
		background: rgba(2, 11, 22, 0.88);
		border: 1px solid rgba(0, 240, 255, 0.35);
		backdrop-filter: blur(8px);
		pointer-events: auto;
	}

	.mobile-quick-build-bar::-webkit-scrollbar {
		display: none;
	}

	.mq-btn {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 5px 9px;
		border-radius: 6px;
		border: 1px solid rgba(0, 240, 255, 0.32);
		background: rgba(0, 20, 36, 0.88);
		color: #cdefff;
		font-family: var(--font-mono);
		font-size: 0.68rem;
		white-space: nowrap;
		cursor: pointer;
	}

	.mq-btn.selected {
		border-color: #ffe600;
		background: rgba(255, 230, 0, 0.18);
		color: #fff6a8;
	}

	.mq-btn.lit {
		border-color: #00ff9d;
		color: #b5ffe1;
	}

	.mq-btn:disabled {
		opacity: 0.4;
	}

	.top-bar {
		top: 8px;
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

	.inspector-strip {
		top: 48px;
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		padding: 6px 10px;
		border-radius: 9px;
		background: rgba(2, 11, 22, 0.86);
		border: 1px solid rgba(0, 240, 255, 0.28);
		backdrop-filter: blur(8px);
	}

	.insp-group {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding-right: 6px;
		border-right: 1px solid rgba(0, 240, 255, 0.16);
	}

	.insp-group:last-child {
		border-right: none;
	}

	.dim-label {
		font-size: 0.7rem;
		color: #9be0f7;
		margin-left: 3px;
	}

	.mini-btn,
	.mini-select {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 24px;
		padding: 0 7px;
		border-radius: 5px;
		border: 1px solid rgba(0, 240, 255, 0.34);
		background: rgba(0, 20, 36, 0.85);
		color: #cdeeff;
		font-family: var(--font-mono);
		font-size: 0.68rem;
		cursor: pointer;
	}

	.mini-btn.lit,
	.mini-btn.cyan {
		border-color: var(--neon-cyan);
		background: rgba(0, 240, 255, 0.18);
		color: var(--neon-cyan);
	}

	.mini-btn.green {
		border-color: #00ff9d;
		background: rgba(0, 255, 157, 0.16);
		color: #b5ffe1;
	}

	.mini-btn.danger {
		border-color: rgba(255, 90, 90, 0.65);
		color: #ffb0b0;
	}

	.swatch-btn {
		width: 18px;
		height: 18px;
		border-radius: 50%;
		border: 2px solid transparent;
		cursor: pointer;
	}

	.swatch-btn.selected {
		border-color: #ffffff;
		transform: scale(1.15);
	}

	.settings-popover {
		position: absolute;
		top: 90px;
		left: 12px;
		z-index: 480;
		width: min(420px, 92vw);
		padding: 12px 14px;
		border-radius: 10px;
		background: rgba(3, 14, 26, 0.96);
		border: 1px solid rgba(0, 240, 255, 0.55);
		box-shadow: 0 14px 35px rgba(0, 0, 0, 0.85);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.sp-row {
		display: flex;
		flex-direction: column;
		gap: 5px;
		font-size: 0.72rem;
		color: #a9d9eb;
	}

	.sp-btns {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
	}

	.sp-chip {
		padding: 4px 8px;
		border-radius: 5px;
		border: 1px solid rgba(0, 240, 255, 0.3);
		background: rgba(0, 22, 38, 0.8);
		color: #bfe8f7;
		font-family: var(--font-mono);
		font-size: 0.68rem;
		cursor: pointer;
	}

	.sp-chip.active {
		border-color: #00ff9d;
		background: rgba(0, 255, 157, 0.16);
		color: #b5ffe1;
	}

	.mode-toggle,
	.hud-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 30px;
		padding: 0 9px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.4);
		background: rgba(2, 12, 24, 0.88);
		color: #d7f2ff;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		cursor: pointer;
	}

	.mode-toggle {
		border-color: rgba(0, 255, 157, 0.75);
		background: rgba(0, 255, 157, 0.16);
		color: #b5ffe1;
		font-weight: 700;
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
		height: 30px;
		padding: 0 8px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.35);
		background: rgba(2, 12, 24, 0.9);
		color: #eef9ff;
		font-family: var(--font-mono);
		font-size: 0.72rem;
	}

	.map-name-input {
		width: 136px;
	}

	.slot-save-group {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}

	.counter-chip {
		font-size: 0.7rem;
		padding: 4px 8px;
		border-radius: 6px;
		background: rgba(0, 14, 26, 0.85);
		border: 1px solid rgba(0, 240, 255, 0.25);
		color: #8fd2e8;
	}

	.palette-dock {
		bottom: 10px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		pointer-events: none;
	}

	.palette-tools {
		max-width: 100%;
		overflow-x: auto;
		display: flex;
		flex-wrap: nowrap;
		gap: 5px;
		padding: 6px 8px;
		border-radius: 10px;
		background: rgba(2, 10, 20, 0.9);
		border: 1px solid rgba(0, 240, 255, 0.32);
		backdrop-filter: blur(8px);
		pointer-events: auto;
		scrollbar-width: none;
	}

	.palette-tools::-webkit-scrollbar {
		display: none;
	}

	.palette-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 5px;
		padding: 5px 8px;
		border-radius: 10px;
		background: rgba(2, 10, 20, 0.88);
		border: 1px solid rgba(0, 240, 255, 0.28);
		pointer-events: auto;
	}

	.tool-btn {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 5px 9px;
		border-radius: 6px;
		border: 1px solid rgba(0, 240, 255, 0.25);
		background: rgba(0, 20, 36, 0.85);
		color: #bfe8f7;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		cursor: pointer;
		white-space: nowrap;
	}

	.tool-btn.selected {
		border-color: #ffe600;
		background: rgba(255, 230, 0, 0.16);
		color: #fff6a8;
	}

	.tool-key {
		font-size: 0.64rem;
		padding: 1px 4px;
		border-radius: 4px;
		background: rgba(0, 240, 255, 0.16);
		color: var(--neon-cyan);
	}

	.hint-line {
		font-size: 0.69rem;
		padding: 4px 10px;
		border-radius: 999px;
		background: rgba(2, 10, 18, 0.84);
		border: 1px solid rgba(0, 240, 255, 0.22);
		color: #93c4d6;
	}

	.hover-tag {
		color: #ff8ca1;
		font-weight: 700;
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

	.hud-rail-top-center {
		position: absolute;
		top: 56px;
		left: 50%;
		transform: translateX(-50%);
		z-index: 415;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		pointer-events: none;
		max-width: min(520px, calc(100vw - 24px));
	}

	.hud-rail-left-stack {
		position: fixed;
		top: var(--hud-rule-bottom, 96px);
		left: 14px;
		z-index: 445;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
		width: min(336px, calc(100vw - 28px));
		max-height: calc(100vh - var(--hud-rule-bottom, 96px) - 160px);
		overflow-y: auto;
		pointer-events: none;
	}

	.race-hud {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		padding: 6px 14px;
		border-radius: 999px;
		background: rgba(2, 12, 24, 0.9);
		border: 1px solid rgba(0, 255, 157, 0.65);
		color: #b5ffe1;
		font-size: 0.76rem;
	}

	.best-lap {
		color: #ffe600;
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

	.play-minibar {
		position: absolute;
		top: 10px;
		right: 12px;
		z-index: 465;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		pointer-events: auto;
	}

	.launch-wrap {
		position: relative;
		display: inline-flex;
	}

	.launch-popover {
		position: absolute;
		top: 36px;
		left: 0;
		z-index: 480;
		display: flex;
		gap: 4px;
		padding: 6px;
		border-radius: 8px;
		background: rgba(2, 12, 24, 0.96);
		border: 1px solid rgba(0, 240, 255, 0.5);
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
	}

	.glide-pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 5px 12px;
		border-radius: 999px;
		background: rgba(0, 22, 38, 0.88);
		border: 1px solid rgba(0, 240, 255, 0.65);
		color: #9ff7ff;
		font-size: 0.72rem;
		pointer-events: none;
	}

	.palette-dock.mobile-drawer {
		bottom: 14px;
		z-index: 472;
		max-height: 44vh;
	}

	@media (pointer: coarse), (max-width: 768px) {
		.inspector-strip {
			top: 90px;
			max-height: 30vh;
			overflow-y: auto;
			z-index: 470;
		}
	}

	.voxel-status-strip {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		pointer-events: none;
	}

	.voxel-biome-chip,
	.voxel-buffer-chip {
		padding: 4px 10px;
		border-radius: 999px;
		background: rgba(2, 12, 24, 0.85);
		border: 1px solid rgba(0, 240, 255, 0.45);
		color: #9ff7ff;
		font-size: 0.7rem;
		letter-spacing: 0.04em;
	}

	.voxel-hotbar {
		position: absolute;
		bottom: 12px;
		left: 50%;
		transform: translateX(-50%);
		z-index: 440;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 5px 8px;
		border-radius: 10px;
		background: rgba(2, 10, 20, 0.88);
		border: 1px solid rgba(0, 240, 255, 0.35);
		box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
	}

	.voxel-slot {
		position: relative;
		width: 34px;
		height: 34px;
		border-radius: 6px;
		border: 1px solid rgba(255, 255, 255, 0.16);
		background: rgba(12, 22, 36, 0.9);
		display: grid;
		place-items: center;
		cursor: pointer;
		padding: 0;
		transition: border-color 0.12s, transform 0.12s, box-shadow 0.12s;
	}

	.voxel-slot.active {
		border-color: #00f0ff;
		box-shadow: 0 0 10px rgba(0, 240, 255, 0.55);
		transform: translateY(-2px);
	}

	.voxel-swatch {
		width: 18px;
		height: 18px;
		border-radius: 3px;
		border: 1px solid rgba(255, 255, 255, 0.25);
	}

	.voxel-key {
		position: absolute;
		bottom: 1px;
		right: 3px;
		font-size: 0.56rem;
		color: rgba(255, 255, 255, 0.7);
		line-height: 1;
	}

	.quest-pill {
		padding: 4px 10px;
		border-radius: 999px;
		background: rgba(0, 36, 28, 0.88);
		border: 1px solid rgba(0, 255, 157, 0.55);
		color: #9effd8;
		font-size: 0.7rem;
	}

	.bot-card {
		width: 100%;
		box-sizing: border-box;
		pointer-events: auto;
		padding: 10px 12px;
		border-radius: 10px;
		background: rgba(2, 12, 24, 0.92);
		border: 1px solid rgba(0, 240, 255, 0.5);
		box-shadow: 0 8px 28px rgba(0, 0, 0, 0.65);
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	@media (max-width: 640px) {
		.hud-rail-left-stack {
			left: 10px;
			width: min(320px, calc(100vw - 20px));
			max-height: calc(100vh - var(--hud-rule-bottom, 86px) - 180px);
		}
	}

	.city-card {
		width: 100%;
		box-sizing: border-box;
		pointer-events: auto;
		padding: 10px 12px;
		border-radius: 10px;
		background: rgba(2, 10, 22, 0.94);
		border: 1px solid rgba(0, 240, 255, 0.55);
		box-shadow: 0 10px 28px rgba(0, 0, 0, 0.72);
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.elev-floor-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 5px;
	}

	.elev-floor-btn {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 6px 8px;
		border-radius: 6px;
		border: 1px solid rgba(0, 240, 255, 0.35);
		background: rgba(6, 24, 42, 0.86);
		color: #d7f6ff;
		font-family: var(--font-mono);
		font-size: 0.68rem;
		cursor: pointer;
	}

	.elev-floor-btn.current {
		border-color: #00ff9d;
		background: rgba(0, 56, 38, 0.85);
		color: #a8ffe0;
	}

	.elev-floor-btn.locked {
		border-color: rgba(255, 110, 64, 0.45);
		color: #ff9f80;
		opacity: 0.72;
	}

	.elev-m {
		font-size: 0.62rem;
		opacity: 0.85;
	}

	.circuit-grid {
		display: grid;
		gap: 5px;
	}

	.circuit-tile {
		position: relative;
		aspect-ratio: 1;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.25);
		background: rgba(5, 16, 30, 0.92);
		color: #3b5875;
		padding: 4px;
		display: grid;
		place-items: center;
		cursor: pointer;
		transition: border-color 0.14s, color 0.14s, background 0.14s;
	}

	.circuit-tile.powered {
		color: #00f0ff;
		border-color: rgba(0, 240, 255, 0.68);
		background: rgba(0, 38, 56, 0.92);
	}

	.circuit-tile.solved {
		color: #00ff9d;
		border-color: #00ff9d;
		background: rgba(0, 52, 34, 0.92);
	}

	.pipe-svg {
		width: 100%;
		height: 100%;
	}

	.port-tag {
		position: absolute;
		top: 2px;
		font-size: 0.5rem;
		font-weight: 800;
		padding: 0 3px;
		border-radius: 3px;
		background: rgba(0, 0, 0, 0.75);
		color: #ffe600;
	}

	.port-tag.in {
		left: 2px;
	}

	.port-tag.out {
		right: 2px;
		color: #00ff9d;
	}

	.city-interact-hint {
		position: absolute;
		left: 50%;
		bottom: 112px;
		transform: translateX(-50%);
		z-index: 416;
		padding: 6px 14px;
		border-radius: 999px;
		background: rgba(2, 14, 28, 0.92);
		border: 1px solid rgba(0, 255, 157, 0.68);
		color: #9effd8;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		white-space: nowrap;
		pointer-events: none;
		box-shadow: 0 0 18px rgba(0, 255, 157, 0.28);
	}

	.bot-card-head {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 8px;
	}

	.bot-card-title {
		color: #9ff7ff;
		font-size: 0.78rem;
		font-weight: 700;
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.bot-pid {
		font-size: 0.66rem;
		color: rgba(159, 247, 255, 0.65);
	}

	.bot-card-sub {
		font-size: 0.7rem;
		color: #00ff9d;
		margin-top: 2px;
	}

	.bot-close-btn {
		border: 1px solid rgba(255, 255, 255, 0.2);
		background: rgba(255, 255, 255, 0.06);
		color: #d8f8ff;
		width: 24px;
		height: 24px;
		border-radius: 6px;
		cursor: pointer;
		line-height: 1;
	}

	.bot-card-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
	}

	.bot-act-btn {
		border: 1px solid rgba(0, 240, 255, 0.35);
		background: rgba(6, 24, 42, 0.85);
		color: #cfefff;
		border-radius: 6px;
		padding: 5px 8px;
		font-size: 0.68rem;
		cursor: pointer;
	}

	.bot-act-btn.active {
		border-color: #00ff9d;
		color: #9effd8;
		background: rgba(0, 48, 36, 0.85);
	}

	.bot-act-btn.accent {
		border-color: #ffaa00;
		color: #ffd88a;
	}

	.arch-slot {
		position: relative;
		min-width: 44px;
		height: 36px;
		border-radius: 6px;
		border: 1px solid rgba(255, 255, 255, 0.16);
		background: rgba(10, 20, 34, 0.9);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 2px;
		cursor: pointer;
		padding: 2px 6px;
	}

	.arch-slot.active {
		border-color: #00f0ff;
		box-shadow: 0 0 10px rgba(0, 240, 255, 0.55);
		transform: translateY(-2px);
	}

	.arch-short {
		font-size: 0.58rem;
		color: #cfefff;
		line-height: 1;
	}

	.arch-rot-btn {
		height: 36px;
		border-radius: 6px;
		border: 1px solid rgba(255, 230, 0, 0.45);
		background: rgba(34, 30, 6, 0.88);
		color: #ffe875;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 0 8px;
		font-size: 0.66rem;
		cursor: pointer;
	}

	.code-editor-box {
		display: flex;
		flex-direction: column;
		gap: 3px;
		padding: 7px 8px;
		border-radius: 7px;
		background: rgba(1, 6, 14, 0.92);
		border: 1px solid rgba(0, 240, 255, 0.28);
		font-family: var(--font-mono);
		font-size: 0.68rem;
	}

	.code-ro-line {
		color: #7ea8c2;
		white-space: pre;
	}

	.code-line-input,
	.bot-script-input {
		width: 100%;
		box-sizing: border-box;
		padding: 5px 7px;
		border-radius: 5px;
		border: 1px solid rgba(0, 240, 255, 0.55);
		background: rgba(6, 22, 38, 0.95);
		color: #fff2a6;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		outline: none;
	}

	.code-patch-label {
		font-size: 0.62rem;
		color: #84b6cc;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.code-patch-list {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.code-patch-chip {
		text-align: left;
		padding: 5px 8px;
		border-radius: 6px;
		border: 1px solid rgba(0, 240, 255, 0.25);
		background: rgba(5, 18, 34, 0.9);
		color: #bfe8f7;
		font-family: var(--font-mono);
		font-size: 0.64rem;
		cursor: pointer;
	}

	.code-patch-chip.selected {
		border-color: #ffe600;
		background: rgba(42, 36, 4, 0.85);
		color: #fff6a8;
	}

	.code-run-btn {
		padding: 7px 10px;
		border-radius: 7px;
		border: 1px solid #00f0ff;
		background: rgba(0, 44, 62, 0.9);
		color: #a9f8ff;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		font-weight: 700;
		cursor: pointer;
	}

	.code-run-btn.passed {
		border-color: #00ff9d;
		background: rgba(0, 62, 42, 0.92);
		color: #a8ffe0;
	}

	.code-test-results {
		display: flex;
		flex-direction: column;
		gap: 3px;
		font-family: var(--font-mono);
		font-size: 0.63rem;
	}

	.test-row {
		display: flex;
		justify-content: space-between;
		gap: 6px;
		padding: 3px 6px;
		border-radius: 4px;
	}

	.test-row.pass {
		background: rgba(0, 56, 36, 0.55);
		color: #8effd0;
	}

	.test-row.fail {
		background: rgba(64, 12, 22, 0.55);
		color: #ff99ac;
	}

	.test-io {
		opacity: 0.85;
	}

	.bot-script-status {
		font-family: var(--font-mono);
		font-size: 0.63rem;
		color: #7ee8ff;
		opacity: 0.9;
	}

	.bot-script-drawer {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding-top: 6px;
		border-top: 1px solid rgba(0, 240, 255, 0.22);
	}

	.bot-preset-row,
	.bot-script-btns {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}

	.bot-preset-btn {
		padding: 4px 7px;
		border-radius: 5px;
		border: 1px solid rgba(0, 255, 157, 0.35);
		background: rgba(2, 26, 22, 0.85);
		color: #a8ffe0;
		font-size: 0.62rem;
		cursor: pointer;
	}

	.skyrim-compass {
		position: absolute;
		top: 4px;
		left: 50%;
		transform: translateX(-50%);
		z-index: 430;
		width: min(360px, calc(100vw - 190px));
		height: 24px;
		border-radius: 999px;
		background: rgba(2, 10, 20, 0.82);
		border: 1px solid rgba(0, 240, 255, 0.38);
		overflow: hidden;
		pointer-events: none;
	}

	.compass-center-tick {
		position: absolute;
		left: 50%;
		top: 0;
		bottom: 0;
		width: 1px;
		background: rgba(0, 240, 255, 0.45);
	}

	.compass-cardinal {
		position: absolute;
		top: 50%;
		transform: translate(-50%, -50%);
		font-size: 0.62rem;
		font-weight: 700;
		color: #8cc9e0;
		letter-spacing: 0.04em;
	}

	.compass-blip {
		position: absolute;
		top: 50%;
		transform: translate(-50%, -50%);
		font-size: 0.72rem;
		color: #00ff9d;
		text-shadow: 0 0 6px rgba(0, 255, 157, 0.85);
	}

	.compass-blip.wp {
		color: #ffe600;
		text-shadow: 0 0 8px rgba(255, 230, 0, 0.9);
	}

	.city-radar {
		position: absolute;
		top: 48px;
		right: 12px;
		z-index: 425;
		width: 120px;
		height: 120px;
		padding: 3px;
		border-radius: 10px;
		border: 1px solid rgba(0, 240, 255, 0.55);
		background: rgba(2, 8, 18, 0.9);
		box-shadow: 0 6px 20px rgba(0, 0, 0, 0.65);
		cursor: pointer;
		overflow: hidden;
	}

	.radar-grid {
		width: 100%;
		height: 100%;
		display: grid;
		grid-template-columns: repeat(5, 1fr);
		gap: 1px;
	}

	.radar-cell {
		border: 1px solid;
		border-radius: 2px;
		opacity: 0.88;
	}

	.radar-cell.powered {
		box-shadow: inset 0 0 4px rgba(0, 255, 157, 0.7);
	}

	.radar-dot {
		position: absolute;
		width: 5px;
		height: 5px;
		border-radius: 50%;
		transform: translate(-50%, -50%);
		background: #ffaa00;
		box-shadow: 0 0 6px #ffaa00;
	}

	.radar-dot.solved {
		background: #00ff9d;
		box-shadow: 0 0 5px #00ff9d;
	}

	.radar-wp {
		position: absolute;
		transform: translate(-50%, -50%);
		font-size: 0.68rem;
		color: #ffe600;
	}

	.radar-player {
		position: absolute;
		left: 50%;
		top: 50%;
		font-size: 0.78rem;
		color: #ffffff;
		text-shadow: 0 0 6px #00f0ff;
		pointer-events: none;
	}

	.tactical-map-overlay {
		position: fixed;
		inset: 0;
		z-index: 620;
		background: rgba(1, 5, 12, 0.76);
		backdrop-filter: blur(6px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}

	.tactical-map-card {
		width: min(440px, 100%);
		padding: 14px;
		border-radius: 12px;
		border: 1px solid rgba(0, 240, 255, 0.6);
		background: rgba(2, 10, 22, 0.96);
		box-shadow: 0 16px 48px rgba(0, 0, 0, 0.85);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.tactical-stats {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		font-size: 0.68rem;
		color: #9ff7ff;
	}

	.tactical-grid {
		display: grid;
		grid-template-columns: repeat(11, minmax(0, 1fr));
		gap: 3px;
	}

	.tactical-cell {
		aspect-ratio: 1;
		border-radius: 4px;
		border: 1px solid;
		color: #d8f6ff;
		font-family: var(--font-mono);
		font-size: 0.54rem;
		font-weight: 700;
		display: grid;
		place-items: center;
		padding: 0;
		cursor: pointer;
	}

	.tactical-cell.player {
		color: #ffe600;
		box-shadow: 0 0 10px rgba(255, 230, 0, 0.65);
	}

	.osm-street-chip {
		padding: 3px 8px;
		border-radius: 999px;
		border: 1px solid rgba(255, 224, 130, 0.55);
		background: rgba(34, 24, 6, 0.86);
		color: #ffe082;
		font-size: 0.67rem;
		font-weight: 700;
	}

	.osm-underwater-chip {
		padding: 3px 8px;
		border-radius: 999px;
		border: 1px solid rgba(56, 189, 248, 0.72);
		background: rgba(5, 36, 58, 0.9);
		color: #7dd3fc;
		font-size: 0.67rem;
		font-weight: 700;
	}

	.osm-inspect-card {
		border-color: rgba(56, 189, 248, 0.55);
		gap: 8px;
	}

	.osm-floor-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 8px;
		border-radius: 6px;
		background: rgba(0, 20, 38, 0.72);
		border: 1px solid rgba(0, 240, 255, 0.22);
	}

	.osm-floor-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		font-size: 0.72rem;
		color: #e0f2fe;
	}

	.osm-source-badge {
		padding: 2px 6px;
		border-radius: 999px;
		background: rgba(0, 240, 255, 0.14);
		border: 1px solid rgba(0, 240, 255, 0.35);
		color: #67e8f9;
		font-size: 0.62rem;
		font-weight: 700;
	}

	.osm-floor-btns {
		display: flex;
		gap: 4px;
	}

	.osm-floor-btn {
		padding: 3px 8px;
		border-radius: 5px;
		border: 1px solid rgba(0, 240, 255, 0.45);
		background: rgba(4, 28, 48, 0.92);
		color: #67e8f9;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		font-weight: 700;
		cursor: pointer;
	}

	.osm-floor-btn:hover {
		background: rgba(0, 240, 255, 0.2);
	}

	.osm-inspect-coords {
		font-family: var(--font-mono);
		font-size: 0.65rem;
		color: #93c5fd;
		opacity: 0.85;
	}

	.corrupted-zone-card {
		border-color: rgba(255, 51, 102, 0.72);
		background: rgba(34, 4, 14, 0.92);
	}

	.corrupted-zone-card.liberated {
		border-color: rgba(0, 255, 157, 0.72);
		background: rgba(4, 30, 22, 0.92);
	}

	.zone-stats-row {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		font-family: var(--font-mono);
		font-size: 0.68rem;
		color: #ffc2d4;
	}

	@media (max-width: 640px) {
		.hide-sm {
			display: none;
		}
		.skyrim-compass {
			top: 32px;
			width: calc(100vw - 24px);
		}
	}
</style>
