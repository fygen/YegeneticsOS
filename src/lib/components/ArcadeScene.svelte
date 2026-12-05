<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Pause, Play, RotateCcw, Trophy, ArrowLeft, Sparkles, Radio, Shield, Disc, ArrowUp, ArrowDown, Compass } from 'lucide-svelte';
	import { appState, THEME_HEX } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { GyroManager } from '$lib/three/GyroManager';
	import { ArcadeHost } from '$lib/arcade/ArcadeHost';
	import { NeonRicochetGame } from '$lib/arcade/games/NeonRicochetGame';
	import { DiscArena3D } from '$lib/arcade/DiscArena3D';
	import type { ArcadeDifficulty, ArcadeHudState, Arena3DHudState } from '$lib/types';

	interface Props {
		onExitTo3d: () => void;
		onArenaReady?: (arena: DiscArena3D | null) => void;
	}

	let { onExitTo3d, onArenaReady }: Props = $props();

	let viewportEl: HTMLDivElement | undefined = $state();
	let arena3d: DiscArena3D | null = null;
	let host: ArcadeHost | null = null;
	let classicGame: NeonRicochetGame | null = null;
	let manualPaused = $state(false);

	let hud3d = $state<Arena3DHudState>({
		score: 0,
		deaths: 0,
		combo: 0,
		discReady: true,
		discReturning: false,
		parryCooldownPct: 1,
		parryActive: false,
		charging: false,
		chargeStyle: 'straight',
		chargePct: 0,
		desynced: false,
		desyncTimer: 0,
		lastKiller: '',
		botActive: true,
		peerScores: [],
		incomingParryPrompt: null,
		unlockedIds: []
	});

	let hudClassic = $state<ArcadeHudState>({
		scorePlayer: 0,
		scoreAi: 0,
		rally: 0,
		discSpeed: 0,
		status: 'serving',
		unlockedIds: [],
		countdown: 0
	});

	// Mobile Arena joystick + swipe-throw state
	let joyEl: HTMLDivElement | undefined = $state();
	let joyTouchId: number | null = null;
	let knobX = $state(0);
	let knobY = $state(0);

	let throwTouchId: number | null = null;
	let throwStartX = 0;
	let throwStartY = 0;

	// Mobile multi-touch damped look + Gyro
	let lookTouchId: number | null = null;
	let lastLookX = 0;
	let lastLookY = 0;
	let lookMoved = 0;
	let lookStartTime = 0;
	const gyro = new GyroManager();
	let gyroActive = $state(false);
	let gyroSupported = $state(gyro.isSupported());

	const unlockedItems = $derived(
		appState.arcadeUnlockedIds
			.map((id) => appState.getItemById(id))
			.filter((x): x is NonNullable<typeof x> => Boolean(x))
	);

	const difficulties: ArcadeDifficulty[] = ['easy', 'normal', 'pro'];

	const activeStyleLabel = $derived.by(() => {
		if (!hud3d.charging) return '';
		if (hud3d.chargeStyle === 'forehand') return t('arena3d.styleForehand', appState.lang);
		if (hud3d.chargeStyle === 'backhand') return t('arena3d.styleBackhand', appState.lang);
		if (hud3d.chargeStyle === 'vertical') return t('arena3d.styleVertical', appState.lang);
		return t('arena3d.styleStraight', appState.lang);
	});

	function teardownEngines() {
		if (arena3d) {
			arena3d.dispose();
			arena3d = null;
			onArenaReady?.(null);
		}
		if (host) {
			host.dispose();
			host = null;
			classicGame = null;
		}
	}

	// Mount appropriate engine reactively when viewport or arcadeGame changes
	$effect(() => {
		const gameMode = appState.arcadeGame;
		const el = viewportEl;
		if (!el) return;

		teardownEngines();
		manualPaused = false;

		if (gameMode === 'arena3d') {
			try {
				arena3d = new DiscArena3D(el, {
					items: appState.allItems,
					themeHex: THEME_HEX[appState.themePreset],
					difficulty: appState.arcadeDifficulty,
					quality: appState.quality,
					isTouch: appState.isTouchDevice,
					onHudUpdate: (next) => {
						hud3d = next;
					},
					onUnlockItem: (item) => {
						appState.unlockArcadeItem(item.id);
						appState.showToast(`★ ${item.title}`, 2000);
					},
					onTelemetry: (stats) => {
						appState.telemetry = stats;
					},
					onToggleTerminal: () => {
						appState.terminalOpen = !appState.terminalOpen;
					},
					onVehicleHud: (vh) => {
						appState.mountedVehicle = vh.mounted ? vh.vehicleKind : 'none';
						appState.nearVehicle = vh.nearVehicle;
						appState.vehicleSpeedKmh = vh.speedKmh;
						appState.vehicleCamMode = vh.cameraMode;
					},
					onWebGLError: (err) => {
						const msg = err instanceof Error ? err.message : String(err);
						appState.webglDiagnostic = msg;
						appState.webglSupported = false;
						appState.pushDebugLog(`Arena3D WebGL Err: ${msg}`);
						appState.showToast(t('hud.webglFallback', appState.lang), 3200);
						appState.mode = '2d';
					},
					isModalOpen: () =>
						Boolean(
							appState.readerItemId ||
								appState.helpOpen ||
								appState.terminalOpen ||
								appState.pdfMenuOpen ||
								appState.netDrawerOpen
						)
				});
				arena3d.setGravityMode(appState.gravityMode);
				arena3d.setBuffMultipliers(appState.effectiveSpeedMul, appState.effectiveJumpMul);
				onArenaReady?.(arena3d);
			} catch {
				// Error already handled in onWebGLError
			}
		} else {
			try {
				const h = new ArcadeHost(el, {
					items: appState.allItems,
					themeHex: THEME_HEX[appState.themePreset],
					difficulty: appState.arcadeDifficulty,
					quality: appState.quality,
					isTouch: appState.isTouchDevice,
					onHudUpdate: (nextHud) => {
						hudClassic = nextHud;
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
				const ricochet = new NeonRicochetGame();
				h.loadGame(ricochet);
				host = h;
				classicGame = ricochet;
			} catch {
				// Handled above
			}
		}

		return () => {
			gyro.disable();
			gyroActive = false;
			teardownEngines();
		};
	});

	onDestroy(() => {
		gyro.disable();
		teardownEngines();
	});

	async function toggleGyro() {
		if (gyroActive) {
			gyro.disable();
			gyroActive = false;
			return;
		}
		const res = await gyro.enable((dx, dy) => arena3d?.addLookDelta(dx, dy));
		if (res.ok) {
			gyroActive = true;
			if (!window.isSecureContext) {
				appState.showToast(t('hud.gyroHint', appState.lang), 3400);
			}
		} else {
			appState.showToast(t('hud.gyroHint', appState.lang), 3400);
		}
	}

	$effect(() => {
		const modalOpen = Boolean(
			appState.readerItemId ||
				appState.helpOpen ||
				appState.terminalOpen ||
				appState.pdfMenuOpen ||
				appState.netDrawerOpen
		);
		arena3d?.setPaused(manualPaused || modalOpen);
		classicGame?.setPaused(manualPaused || modalOpen);
	});

	$effect(() => {
		const q = appState.quality;
		arena3d?.setQuality(q);
		host?.setQuality(q);
	});

	$effect(() => {
		const hex = THEME_HEX[appState.themePreset];
		arena3d?.setThemeColor(hex);
		host?.setThemeColor(hex);
	});

	$effect(() => {
		const diff = appState.arcadeDifficulty;
		arena3d?.setDifficulty(diff);
		host?.setDifficulty(diff);
	});

	$effect(() => {
		const grav = appState.gravityMode;
		arena3d?.setGravityMode(grav);
	});

	$effect(() => {
		const s = appState.buffs.speedBoost ? 1.55 : 1;
		const j = appState.buffs.superJump ? 1.45 : 1;
		arena3d?.setBuffMultipliers(s, j);
	});

	function togglePause() {
		manualPaused = !manualPaused;
		arena3d?.setPaused(manualPaused);
		classicGame?.setPaused(manualPaused);
	}

	function handleRestart() {
		manualPaused = false;
		arena3d?.setPaused(false);
		arena3d?.restart();
		classicGame?.setPaused(false);
		classicGame?.restart();
	}

	function stopTouch(e: TouchEvent) {
		e.stopPropagation();
	}

	// Mobile Virtual Joystick for 3D Arena
	function onJoyStart(e: TouchEvent) {
		e.stopPropagation();
		e.preventDefault();
		if (joyTouchId !== null) return;
		const touch = e.changedTouches[0];
		joyTouchId = touch.identifier;
		updateJoy(touch.clientX, touch.clientY);
	}

	function onJoyMove(e: TouchEvent) {
		e.stopPropagation();
		e.preventDefault();
		for (let i = 0; i < e.changedTouches.length; i++) {
			const tc = e.changedTouches[i];
			if (tc.identifier === joyTouchId) {
				updateJoy(tc.clientX, tc.clientY);
				break;
			}
		}
	}

	function onJoyEnd(e: TouchEvent) {
		e.stopPropagation();
		for (let i = 0; i < e.changedTouches.length; i++) {
			if (e.changedTouches[i].identifier === joyTouchId) {
				joyTouchId = null;
				knobX = 0;
				knobY = 0;
				arena3d?.setJoystick(0, 0);
				arena3d?.setSprint(false);
				break;
			}
		}
	}

	function updateJoy(cx: number, cy: number) {
		if (!joyEl) return;
		const rect = joyEl.getBoundingClientRect();
		const r = rect.width * 0.42;
		const dx = cx - (rect.left + rect.width / 2);
		const dy = cy - (rect.top + rect.height / 2);
		const dist = Math.hypot(dx, dy);
		const cl = Math.min(dist, r);
		const ang = Math.atan2(dy, dx);
		knobX = Math.cos(ang) * cl;
		knobY = Math.sin(ang) * cl;
		const nx = Math.cos(ang) * (cl / r);
		const ny = -Math.sin(ang) * (cl / r);
		arena3d?.setJoystick(nx, ny);
		arena3d?.setSprint(cl / r > 0.85);
	}

	// Mobile Mount & Blade Throw Button (Hold & swipe -> release)
	function onThrowTouchStart(e: TouchEvent) {
		e.stopPropagation();
		e.preventDefault();
		const touch = e.changedTouches[0];
		throwTouchId = touch.identifier;
		throwStartX = touch.clientX;
		throwStartY = touch.clientY;
		arena3d?.startMobileCharge();
	}

	function onThrowTouchMove(e: TouchEvent) {
		e.stopPropagation();
		e.preventDefault();
		for (let i = 0; i < e.changedTouches.length; i++) {
			const tc = e.changedTouches[i];
			if (tc.identifier === throwTouchId) {
				const dx = tc.clientX - throwStartX;
				const dy = tc.clientY - throwStartY;
				throwStartX = tc.clientX;
				throwStartY = tc.clientY;
				arena3d?.updateMobileSwipe(dx * 1.4, dy * 1.4);
				break;
			}
		}
	}

	function onThrowTouchEnd(e: TouchEvent) {
		e.stopPropagation();
		for (let i = 0; i < e.changedTouches.length; i++) {
			if (e.changedTouches[i].identifier === throwTouchId) {
				throwTouchId = null;
				arena3d?.releaseMobileCharge();
				break;
			}
		}
	}

	// Multi-touch damped camera look + quick tap-on-incoming-disc Parry for mobile 3D Arena
	function onViewportTouchStart(e: TouchEvent) {
		if (
			appState.arcadeGame !== 'arena3d' ||
			appState.readerItemId ||
			appState.netDrawerOpen ||
			appState.helpOpen ||
			appState.terminalOpen
		) {
			return;
		}
		if (lookTouchId !== null) return;
		const touch = e.changedTouches[0];
		if (!touch) return;
		lookTouchId = touch.identifier;
		lastLookX = touch.clientX;
		lastLookY = touch.clientY;
		lookMoved = 0;
		lookStartTime = performance.now();
	}

	function onViewportTouchMove(e: TouchEvent) {
		if (appState.arcadeGame !== 'arena3d' || lookTouchId === null) return;
		for (let i = 0; i < e.changedTouches.length; i++) {
			const tc = e.changedTouches[i];
			if (tc.identifier === lookTouchId) {
				const dx = tc.clientX - lastLookX;
				const dy = tc.clientY - lastLookY;
				lookMoved += Math.hypot(dx, dy);
				lastLookX = tc.clientX;
				lastLookY = tc.clientY;
				arena3d?.addLookDelta(dx * 1.45, dy * 1.35);
				break;
			}
		}
	}

	function onViewportTouchEnd(e: TouchEvent) {
		if (lookTouchId === null) return;
		for (let i = 0; i < e.changedTouches.length; i++) {
			const tc = e.changedTouches[i];
			if (tc.identifier === lookTouchId) {
				lookTouchId = null;
				const dur = performance.now() - lookStartTime;
				if (lookMoved < 16 && dur < 260 && hud3d.incomingParryPrompt?.active) {
					const targetX = (hud3d.incomingParryPrompt.screenX / 100) * window.innerWidth;
					const targetY = (hud3d.incomingParryPrompt.screenY / 100) * window.innerHeight;
					if (Math.hypot(tc.clientX - targetX, tc.clientY - targetY) < 96) {
						arena3d?.triggerParry();
					}
				}
				break;
			}
		}
	}
</script>

<div
	class="arcade-root"
	role="application"
	tabindex="-1"
	aria-label="3D Disc Arena"
	ontouchstart={onViewportTouchStart}
	ontouchmove={onViewportTouchMove}
	ontouchend={onViewportTouchEnd}
	ontouchcancel={onViewportTouchEnd}
>
	<div bind:this={viewportEl} class="arcade-viewport"></div>

	<!-- Top Scoreboard + Mode Switch HUD -->
	<div class="arcade-hud-top" role="toolbar" tabindex="-1" aria-label="Arcade Scoreboard" ontouchstart={stopTouch}>
		<div class="hud-left-cluster">
			<div class="mode-switch">
				<button
					type="button"
					class="mode-tab"
					class:active={appState.arcadeGame === 'arena3d'}
					onclick={() => (appState.arcadeGame = 'arena3d')}
				>
					{t('arena3d.mode3d', appState.lang)}
				</button>
				<button
					type="button"
					class="mode-tab"
					class:active={appState.arcadeGame === 'ricochet'}
					onclick={() => (appState.arcadeGame = 'ricochet')}
				>
					{t('arena3d.modeClassic', appState.lang)}
				</button>
			</div>

			{#if appState.arcadeGame === 'arena3d'}
				<div class="score-pill">
					{#each hud3d.peerScores as p}
						<span class="peer-score" class:self={p.isSelf}>
							<i class="dot" style:background={p.color}></i>
							{p.name.slice(0, 8)}: <strong>{p.score}</strong>
						</span>
					{/each}
					<span class="rally-tag">{hud3d.botActive ? t('arena3d.vsBot', appState.lang) : t('arena3d.pvpLive', appState.lang)}</span>
				</div>
			{:else}
				<div class="score-pill">
					<span class="side-you">{t('arcade.you', appState.lang)}</span>
					<strong class="score-nums">{hudClassic.scorePlayer} : {hudClassic.scoreAi}</strong>
					<span class="side-ai">{t('arcade.ai', appState.lang)}</span>
					<span class="rally-tag">{t('arcade.rally', appState.lang)} {hudClassic.rally}</span>
				</div>
			{/if}
		</div>

		<div class="hud-actions">
			{#if appState.arcadeGame === 'ricochet' || hud3d.botActive}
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
			{/if}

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

			<button type="button" class="hud-back-btn" onclick={onExitTo3d}>
				<ArrowLeft size={14} />
				<span class="hide-sm">{t('arcade.backTo3d', appState.lang)}</span>
			</button>
		</div>
	</div>

	{#if appState.arcadeGame === 'arena3d'}
		<!-- Mount & Blade 4-Way Neon Crosshair Overlay -->
		{#if !hud3d.desynced}
			<div class="mb-crosshair" aria-hidden="true">
				<div class="mb-dot" class:charging={hud3d.charging} class:parry={hud3d.parryActive}></div>
				<div class="mb-arc top" class:lit={hud3d.charging && hud3d.chargeStyle === 'vertical'}></div>
				<div class="mb-arc left" class:lit={hud3d.charging && hud3d.chargeStyle === 'backhand'}></div>
				<div class="mb-arc right" class:lit={hud3d.charging && hud3d.chargeStyle === 'forehand'}></div>
				<div class="mb-arc bottom" class:lit={hud3d.charging && hud3d.chargeStyle === 'straight'}></div>
				{#if hud3d.charging && activeStyleLabel}
					<span class="mb-style-tag">{activeStyleLabel} · {Math.round(hud3d.chargePct * 100)}%</span>
				{/if}
			</div>
		{/if}

		<!-- Incoming Disc Parry Target Ring (Tap directly on mobile or Right-Click / Q on desktop!) -->
		{#if hud3d.incomingParryPrompt?.active}
			<button
				type="button"
				class="parry-target-ring"
				style:left="{hud3d.incomingParryPrompt.screenX}%"
				style:top="{hud3d.incomingParryPrompt.screenY}%"
				ontouchstart={(e) => {
					e.stopPropagation();
					e.preventDefault();
					arena3d?.triggerParry();
				}}
				onclick={() => arena3d?.triggerParry()}
			>
				<span>{t('arena3d.parryTag', appState.lang)}</span>
			</button>
		{/if}

		<!-- DE-SYNCED Respawn Glitch Overlay (Preserves WebRTC / Offline QR connection!) -->
		{#if hud3d.desynced}
			<div class="desync-overlay" role="status" aria-live="assertive">
				<div class="desync-card">
					<strong>{t('arena3d.desyncTitle', appState.lang)}</strong>
					{#if hud3d.lastKiller}
						<span>{t('arena3d.desyncBy', appState.lang)} {hud3d.lastKiller}</span>
					{/if}
					<p>{t('arena3d.respawnIn', appState.lang)} {hud3d.desyncTimer}s</p>
				</div>
			</div>
		{/if}

		<!-- Arena Vehicle Pill (if Neon Motor spawned inside Arena) -->
		{#if appState.mountedVehicle !== 'none' || appState.nearVehicle}
			<div class="arena-vehicle-pill" role="status" ontouchstart={stopTouch}>
				{#if appState.mountedVehicle !== 'none'}
					<span>⚡ {appState.vehicleSpeedKmh} km/h</span>
					<button type="button" class="veh-mini-btn" onclick={() => arena3d?.toggleVehicleCamera()}>
						[V] {appState.vehicleCamMode === 'third' ? '3P' : '1P'}
					</button>
					<button type="button" class="veh-mini-btn" onclick={() => arena3d?.toggleMountCycle()}>[E]</button>
				{:else}
					<button type="button" class="veh-mini-btn" onclick={() => arena3d?.toggleMountCycle()}>
						{t('hud.mountCycle', appState.lang)}
					</button>
				{/if}
			</div>
		{/if}

		<!-- Controls hint strip -->
		{#if !hud3d.desynced}
			<div class="controls-strip" aria-hidden="true">
				{appState.isTouchDevice ? t('arena3d.mobileControls', appState.lang) : t('arena3d.desktopControls', appState.lang)}
			</div>
		{/if}

		<!-- Mobile Multi-Touch Controls for 3D Disc Arena -->
		{#if appState.isTouchDevice}
			<div
				bind:this={joyEl}
				class="arena-joy"
				role="application"
				aria-label="Movement Joystick"
				ontouchstart={onJoyStart}
				ontouchmove={onJoyMove}
				ontouchend={onJoyEnd}
				ontouchcancel={onJoyEnd}
			>
				<div class="joy-knob" style:transform="translate({knobX}px, {knobY}px)"></div>
			</div>

			<div class="arena-mob-btns" role="toolbar" tabindex="-1" aria-label="Mobile Arena Controls" ontouchstart={stopTouch}>
				{#if gyroSupported}
					<button
						type="button"
						class="mob-small mob-gyro"
						class:active={gyroActive}
						ontouchstart={(e) => {
							e.stopPropagation();
							e.preventDefault();
							void toggleGyro();
						}}
						aria-label={gyroActive ? t('hud.gyroOn', appState.lang) : t('hud.gyroOff', appState.lang)}
					>
						<Compass size={16} />
					</button>
				{/if}

				<button
					type="button"
					class="mob-circle parry-btn"
					class:ready={hud3d.parryCooldownPct >= 0.99}
					ontouchstart={(e) => {
						e.stopPropagation();
						e.preventDefault();
						arena3d?.triggerParry();
					}}
				>
					<Shield size={18} />
					<span>{t('arena3d.blockBtn', appState.lang)}</span>
				</button>

				<button
					type="button"
					class="mob-circle throw-btn"
					class:charging={hud3d.charging}
					ontouchstart={onThrowTouchStart}
					ontouchmove={onThrowTouchMove}
					ontouchend={onThrowTouchEnd}
					ontouchcancel={onThrowTouchEnd}
				>
					<Disc size={22} />
					<span>{t('arena3d.throwBtn', appState.lang)}</span>
				</button>

				<div class="mob-parkour-col">
					<button
						type="button"
						class="mob-small"
						ontouchstart={(e) => {
							e.stopPropagation();
							e.preventDefault();
							arena3d?.triggerJump();
						}}
						aria-label={t('hud.jump', appState.lang)}
					>
						<ArrowUp size={16} />
					</button>
					<button
						type="button"
						class="mob-small"
						ontouchstart={(e) => {
							e.stopPropagation();
							e.preventDefault();
							arena3d?.setCrouch(true);
						}}
						ontouchend={(e) => {
							e.stopPropagation();
							arena3d?.setCrouch(false);
						}}
						aria-label={t('hud.crouch', appState.lang)}
					>
						<ArrowDown size={16} />
					</button>
				</div>
			</div>
		{/if}
	{:else}
		<!-- Classic Neon Ricochet Prompts & Victory Overlay -->
		{#if hudClassic.status === 'serving' && !manualPaused}
			<div class="serve-banner" aria-live="polite">
				<strong>{t('arcade.servePrompt', appState.lang)}</strong>
				<span>{t('arcade.controlsHint', appState.lang)}</span>
			</div>
		{/if}

		{#if hudClassic.status === 'won' || hudClassic.status === 'lost'}
			<div class="match-overlay" role="dialog" tabindex="-1" aria-modal="true" aria-label="Match Result" ontouchstart={stopTouch}>
				<div class="match-card" class:won={hudClassic.status === 'won'}>
					<Trophy size={34} />
					<h2>{hudClassic.status === 'won' ? t('arcade.victory', appState.lang) : t('arcade.defeat', appState.lang)}</h2>
					<p class="final-score">{t('arcade.you', appState.lang)} {hudClassic.scorePlayer} — {hudClassic.scoreAi} {t('arcade.ai', appState.lang)}</p>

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
		gap: 8px;
		flex-wrap: wrap;
		pointer-events: none;
	}

	.hud-left-cluster {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		pointer-events: auto;
	}

	.mode-switch {
		display: flex;
		border-radius: 9px;
		overflow: hidden;
		border: 1px solid rgba(0, 240, 255, 0.45);
		background: rgba(2, 10, 18, 0.9);
	}

	.mode-tab {
		padding: 6px 10px;
		border: none;
		background: transparent;
		color: var(--text-muted);
		font-family: var(--font-mono);
		font-size: 0.72rem;
		cursor: pointer;
	}

	.mode-tab.active {
		background: rgba(0, 240, 255, 0.22);
		color: #fff;
	}

	.score-pill,
	.hud-actions {
		pointer-events: auto;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 10px;
		border-radius: 10px;
		background: rgba(2, 10, 18, 0.9);
		border: 1px solid rgba(0, 240, 255, 0.45);
		font-family: var(--font-mono);
		flex-wrap: wrap;
	}

	.peer-score {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 0.72rem;
		color: var(--text-muted);
	}

	.peer-score.self {
		color: #fff;
	}

	.peer-score .dot {
		width: 8px;
		height: 8px;
		border-radius: 999px;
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
	}

	.rally-tag {
		font-size: 0.68rem;
		color: var(--neon-ice);
		border-left: 1px solid rgba(0, 240, 255, 0.25);
		padding-left: 8px;
	}

	.diff-group {
		display: flex;
		gap: 4px;
	}

	.diff-btn {
		padding: 4px 7px;
		border-radius: 5px;
		border: 1px solid rgba(0, 240, 255, 0.3);
		background: transparent;
		color: var(--text-muted);
		font-family: var(--font-mono);
		font-size: 0.68rem;
		cursor: pointer;
	}

	.diff-btn.active {
		border-color: var(--neon-cyan);
		background: rgba(0, 240, 255, 0.2);
		color: #fff;
	}

	.hud-icon-btn,
	.hud-back-btn {
		height: 30px;
		padding: 0 8px;
		border-radius: 6px;
		border: 1px solid rgba(0, 240, 255, 0.45);
		background: rgba(0, 20, 34, 0.85);
		color: var(--neon-ice);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		cursor: pointer;
	}

	/* Mount & Blade 4-way Neon Crosshair */
	.mb-crosshair {
		position: fixed;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		width: 58px;
		height: 58px;
		z-index: 410;
		pointer-events: none;
	}

	.mb-dot {
		position: absolute;
		left: 50%;
		top: 50%;
		width: 6px;
		height: 6px;
		transform: translate(-50%, -50%);
		border-radius: 999px;
		background: var(--neon-cyan);
		box-shadow: 0 0 8px var(--neon-cyan);
	}

	.mb-dot.charging {
		width: 9px;
		height: 9px;
		background: #fff;
	}

	.mb-dot.parry {
		background: var(--neon-green);
		box-shadow: 0 0 18px var(--neon-green);
	}

	.mb-arc {
		position: absolute;
		border: 2px solid rgba(0, 240, 255, 0.22);
		border-radius: 999px;
		transition: 0.08s ease;
	}

	.mb-arc.top {
		left: 16px;
		right: 16px;
		top: 0;
		height: 8px;
	}

	.mb-arc.bottom {
		left: 16px;
		right: 16px;
		bottom: 0;
		height: 8px;
	}

	.mb-arc.left {
		top: 16px;
		bottom: 16px;
		left: 0;
		width: 8px;
	}

	.mb-arc.right {
		top: 16px;
		bottom: 16px;
		right: 0;
		width: 8px;
	}

	.mb-arc.lit {
		border-color: var(--neon-amber);
		background: rgba(255, 158, 0, 0.45);
		box-shadow: 0 0 12px var(--neon-amber);
	}

	.mb-style-tag {
		position: absolute;
		top: 62px;
		left: 50%;
		transform: translateX(-50%);
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: 0.68rem;
		color: #ffd38a;
		background: rgba(2, 10, 18, 0.85);
		padding: 2px 7px;
		border-radius: 4px;
		border: 1px solid rgba(255, 158, 0, 0.55);
	}

	.parry-target-ring {
		position: fixed;
		transform: translate(-50%, -50%);
		z-index: 430;
		width: 66px;
		height: 66px;
		border-radius: 999px;
		border: 2.5px solid var(--neon-green);
		background: rgba(0, 255, 157, 0.14);
		color: #b5ffe1;
		font-family: var(--font-mono);
		font-size: 0.68rem;
		font-weight: 700;
		cursor: pointer;
		box-shadow: 0 0 22px rgba(0, 255, 157, 0.5);
		animation: parryPulse 0.45s ease-in-out infinite alternate;
	}

	@keyframes parryPulse {
		from {
			transform: translate(-50%, -50%) scale(0.92);
		}
		to {
			transform: translate(-50%, -50%) scale(1.1);
		}
	}

	.desync-overlay {
		position: fixed;
		inset: 0;
		z-index: 510;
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

	.desync-card {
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

	.desync-card strong {
		font-family: var(--font-display);
		color: #ff6680;
		font-size: 1.25rem;
	}

	.desync-card p {
		margin: 0;
		color: var(--neon-cyan);
	}

	.controls-strip {
		position: fixed;
		left: 50%;
		bottom: 58px;
		transform: translateX(-50%);
		z-index: 420;
		pointer-events: none;
		padding: 4px 12px;
		border-radius: 999px;
		background: rgba(2, 10, 18, 0.8);
		border: 1px solid rgba(0, 240, 255, 0.28);
		font-family: var(--font-mono);
		font-size: 0.68rem;
		color: var(--text-muted);
		white-space: nowrap;
		max-width: 92vw;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.arena-vehicle-pill {
		position: fixed;
		left: 50%;
		bottom: 88px;
		transform: translateX(-50%);
		z-index: 430;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 5px 12px;
		border-radius: 999px;
		background: rgba(2, 14, 24, 0.9);
		border: 1px solid rgba(0, 240, 255, 0.45);
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: var(--neon-cyan);
	}

	.veh-mini-btn {
		padding: 3px 8px;
		border-radius: 6px;
		background: rgba(0, 240, 255, 0.14);
		border: 1px solid rgba(0, 240, 255, 0.45);
		color: #fff;
		font-family: var(--font-mono);
		font-size: 0.68rem;
		cursor: pointer;
	}

	/* Mobile 3D Arena Controls */
	.arena-joy {
		position: fixed;
		left: max(18px, env(safe-area-inset-left));
		bottom: max(68px, calc(env(safe-area-inset-bottom) + 56px));
		width: 112px;
		height: 112px;
		border-radius: 999px;
		border: 1.5px solid rgba(0, 240, 255, 0.5);
		background: rgba(0, 18, 30, 0.45);
		z-index: 450;
		display: flex;
		align-items: center;
		justify-content: center;
		touch-action: none;
	}

	.joy-knob {
		width: 44px;
		height: 44px;
		border-radius: 999px;
		background: rgba(0, 240, 255, 0.45);
		border: 1.5px solid var(--neon-cyan);
	}

	.arena-mob-btns {
		position: fixed;
		right: max(14px, env(safe-area-inset-right));
		bottom: max(68px, calc(env(safe-area-inset-bottom) + 56px));
		z-index: 450;
		display: flex;
		align-items: flex-end;
		gap: 10px;
	}

	.mob-circle {
		border-radius: 999px;
		border: 1.5px solid var(--neon-cyan);
		background: rgba(0, 20, 34, 0.8);
		color: #fff;
		font-family: var(--font-mono);
		font-size: 0.68rem;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 2px;
		touch-action: none;
	}

	.throw-btn {
		width: 72px;
		height: 72px;
		border-color: var(--neon-amber);
		background: rgba(255, 158, 0, 0.22);
	}

	.throw-btn.charging {
		transform: scale(1.08);
		box-shadow: 0 0 24px rgba(255, 158, 0, 0.7);
	}

	.parry-btn {
		width: 56px;
		height: 56px;
		opacity: 0.55;
	}

	.parry-btn.ready {
		opacity: 1;
		border-color: var(--neon-green);
		background: rgba(0, 255, 157, 0.18);
	}

	.mob-parkour-col {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.mob-small {
		width: 44px;
		height: 44px;
		border-radius: 10px;
		border: 1px solid rgba(0, 240, 255, 0.5);
		background: rgba(0, 20, 34, 0.8);
		color: #fff;
		display: flex;
		align-items: center;
		justify-content: center;
		touch-action: none;
	}

	.mob-gyro.active {
		border-color: var(--neon-green);
		background: rgba(0, 255, 157, 0.22);
		color: #b5ffe1;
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
		bottom: max(10px, env(safe-area-inset-bottom));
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

	@media (max-width: 640px) {
		.hide-sm {
			display: none;
		}
		.controls-strip {
			display: none;
		}
	}

	@media (orientation: landscape) and (max-height: 540px) {
		.arcade-hud-top {
			top: 48px;
		}
		.arena-joy {
			width: 94px;
			height: 94px;
			bottom: 52px;
		}
		.arena-mob-btns {
			bottom: 52px;
		}
	}
</style>
