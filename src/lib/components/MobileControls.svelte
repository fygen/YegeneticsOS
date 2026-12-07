<script lang="ts">
	import { onDestroy } from 'svelte';
	import {
		ArrowUp,
		ArrowDown,
		Maximize2,
		Zap,
		Smartphone,
		Disc,
		Compass,
		Bike,
		Camera,
		Shield,
		Plus,
		Trash2,
		RotateCw
	} from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { controlBindings, type ControlConfig } from '$lib/engine/ControlBindings';
	import type { VehicleKind } from '$lib/types';

	interface Props {
		onJoystick: (x: number, y: number) => void;
		onLookDelta: (dx: number, dy: number) => void;
		onTap: (clientX: number, clientY: number) => void;
		onJump: () => void;
		onJumpHold?: (held: boolean) => void;
		onSprintToggle: (active: boolean) => void;
		onCrouchToggle: (active: boolean) => void;
		onCrouchHold?: (held: boolean) => void;
		onInteract: () => void;
		onLandscape: () => void;
		onPracticeStart?: () => void;
		onPracticeSwipe?: (dx: number, dy: number) => void;
		onPracticeRelease?: () => void;
		onParry?: () => void;
		onToggleGyro?: () => void;
		onToggleMount?: () => void;
		onToggleVehicleCam?: () => void;
		mountedVehicle?: VehicleKind;
		nearVehicle?: boolean;
		gyroActive?: boolean;
		gyroSupported?: boolean;
		hasNearest: boolean;
		nearBot?: boolean;
		builderMode?: boolean;
		onBuildPlace?: () => void;
		onBuildDelete?: () => void;
		onBuildRotate?: () => void;
		voxelMode?: boolean;
		onVoxelCompile?: () => void;
		onVoxelDecompile?: () => void;
	}

	let {
		onJoystick,
		onLookDelta,
		onTap,
		onJump,
		onJumpHold,
		onSprintToggle,
		onCrouchToggle,
		onCrouchHold,
		onInteract,
		onLandscape,
		onPracticeStart,
		onPracticeSwipe,
		onPracticeRelease,
		onParry,
		onToggleGyro,
		onToggleMount,
		onToggleVehicleCam,
		mountedVehicle = 'none',
		nearVehicle = false,
		gyroActive = false,
		gyroSupported = false,
		hasNearest,
		nearBot = false,
		builderMode = false,
		onBuildPlace,
		onBuildDelete,
		onBuildRotate,
		voxelMode = false,
		onVoxelCompile,
		onVoxelDecompile
	}: Props = $props();

	let cfg = $state<ControlConfig>(controlBindings.getConfig());
	const unsubCfg = controlBindings.subscribe((next) => {
		cfg = next;
	});
	onDestroy(() => {
		unsubCfg();
	});

	let joyTouchId = $state<number | null>(null);
	let joyCenter = $state({ x: 0, y: 0 });
	let joyAnchor = $state({ x: 80, y: 320 });
	let knobX = $state(0);
	let knobY = $state(0);
	let joyOuterSprint = $state(false);
	let sprintOn = $state(false);
	let crouchOn = $state(false);
	let jumpPressed = $state(false);
	let crouchPressed = $state(false);
	const maxRadius = 42;

	let lookTouchId = $state<number | null>(null);
	let lookStart = { x: 0, y: 0, time: 0 };
	let lastLook = { x: 0, y: 0 };
	let lookMoved = 0;

	let lastTouchActionTime = 0;
	let throwTouchId = $state<number | null>(null);
	let throwLastX = 0;
	let throwLastY = 0;

	function onThrowStart(e: TouchEvent) {
		e.stopPropagation();
		e.preventDefault();
		if (builderMode) {
			onBuildPlace?.();
			return;
		}
		if (voxelMode) {
			onVoxelCompile?.();
			return;
		}
		const touch = e.changedTouches[0];
		if (!touch) return;
		throwTouchId = touch.identifier;
		throwLastX = touch.clientX;
		throwLastY = touch.clientY;
		onPracticeStart?.();
	}

	function onThrowMove(e: TouchEvent) {
		if (builderMode || voxelMode || throwTouchId === null) return;
		e.stopPropagation();
		e.preventDefault();
		for (const touch of Array.from(e.changedTouches)) {
			if (touch.identifier === throwTouchId) {
				const dx = touch.clientX - throwLastX;
				const dy = touch.clientY - throwLastY;
				throwLastX = touch.clientX;
				throwLastY = touch.clientY;
				onPracticeSwipe?.(dx * 1.4, dy * 1.4);
				break;
			}
		}
	}

	function onThrowEnd(e: TouchEvent) {
		if (builderMode || voxelMode || throwTouchId === null) return;
		e.stopPropagation();
		for (const touch of Array.from(e.changedTouches)) {
			if (touch.identifier === throwTouchId) {
				throwTouchId = null;
				onPracticeRelease?.();
				break;
			}
		}
	}

	function handleMultiTouchAction(e: TouchEvent, action: () => void) {
		e.stopPropagation();
		e.preventDefault();
		lastTouchActionTime = performance.now();
		action();
	}

	function handleClickFallback(action: () => void) {
		if (performance.now() - lastTouchActionTime < 420) return;
		action();
	}

	function onFixedJoyStart(e: TouchEvent) {
		if (joyTouchId !== null) return;
		const touch = e.changedTouches[0];
		if (!touch) return;
		e.stopPropagation();
		e.preventDefault();
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		joyTouchId = touch.identifier;
		joyCenter = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
		updateJoy(touch.clientX, touch.clientY);
	}

	function onPadTouchStart(e: TouchEvent) {
		const w = window.innerWidth || 800;
		for (const touch of Array.from(e.changedTouches)) {
			if (cfg.floatingJoystick && touch.clientX < w * 0.45 && joyTouchId === null) {
				joyTouchId = touch.identifier;
				joyAnchor = { x: touch.clientX, y: touch.clientY };
				joyCenter = { x: touch.clientX, y: touch.clientY };
				knobX = 0;
				knobY = 0;
				joyOuterSprint = false;
			} else if (lookTouchId === null) {
				lookTouchId = touch.identifier;
				lookStart = { x: touch.clientX, y: touch.clientY, time: performance.now() };
				lastLook = { x: touch.clientX, y: touch.clientY };
				lookMoved = 0;
			}
		}
	}

	function onPadTouchMove(e: TouchEvent) {
		for (const touch of Array.from(e.changedTouches)) {
			if (touch.identifier === joyTouchId && cfg.floatingJoystick) {
				e.preventDefault();
				updateJoy(touch.clientX, touch.clientY);
			} else if (touch.identifier === lookTouchId) {
				const dx = touch.clientX - lastLook.x;
				const dy = touch.clientY - lastLook.y;
				lookMoved += Math.hypot(dx, dy);
				lastLook = { x: touch.clientX, y: touch.clientY };
				onLookDelta(dx * 1.45, dy * 1.45);
			}
		}
	}

	function onPadTouchEnd(e: TouchEvent) {
		for (const touch of Array.from(e.changedTouches)) {
			if (touch.identifier === joyTouchId && cfg.floatingJoystick) {
				resetJoy();
			} else if (touch.identifier === lookTouchId) {
				const elapsed = performance.now() - lookStart.time;
				if (lookMoved < 10 && elapsed < 280) {
					onTap(touch.clientX, touch.clientY);
				}
				lookTouchId = null;
			}
		}
	}

	function onFixedJoyMove(e: TouchEvent) {
		if (joyTouchId === null) return;
		for (const touch of Array.from(e.changedTouches)) {
			if (touch.identifier === joyTouchId) {
				e.stopPropagation();
				e.preventDefault();
				updateJoy(touch.clientX, touch.clientY);
				break;
			}
		}
	}

	function onFixedJoyEnd(e: TouchEvent) {
		if (joyTouchId === null) return;
		for (const touch of Array.from(e.changedTouches)) {
			if (touch.identifier === joyTouchId) {
				resetJoy();
				break;
			}
		}
	}

	function resetJoy() {
		joyTouchId = null;
		knobX = 0;
		knobY = 0;
		joyOuterSprint = false;
		onJoystick(0, 0);
	}

	function updateJoy(clientX: number, clientY: number) {
		let dx = clientX - joyCenter.x;
		let dy = clientY - joyCenter.y;
		const dist = Math.hypot(dx, dy);
		if (dist > maxRadius) {
			dx = (dx / dist) * maxRadius;
			dy = (dy / dist) * maxRadius;
		}
		knobX = dx;
		knobY = dy;
		joyOuterSprint = dist / maxRadius > 0.86;
		onJoystick(dx / maxRadius, -dy / maxRadius);
	}

	function toggleSprint() {
		sprintOn = !sprintOn;
		if (sprintOn && crouchOn) {
			crouchOn = false;
			onCrouchToggle(false);
		}
		onSprintToggle(sprintOn);
	}

	function handleInteractSlot() {
		if (builderMode) {
			onBuildRotate?.();
			return;
		}
		if (nearBot) {
			onInteract();
			return;
		}
		if ((nearVehicle || mountedVehicle !== 'none') && onToggleMount) {
			onToggleMount();
			return;
		}
		onInteract();
	}

	function handleParrySlot() {
		if (builderMode) {
			onBuildDelete?.();
			return;
		}
		if (voxelMode) {
			onVoxelDecompile?.();
			return;
		}
		onParry?.();
	}

	function onJumpSlotStart(e: TouchEvent) {
		e.stopPropagation();
		e.preventDefault();
		lastTouchActionTime = performance.now();
		jumpPressed = true;
		onJumpHold?.(true);
		onJump();
	}

	function onJumpSlotEnd(e: TouchEvent) {
		e.stopPropagation();
		jumpPressed = false;
		onJumpHold?.(false);
	}

	function onCrouchSlotStart(e: TouchEvent) {
		e.stopPropagation();
		e.preventDefault();
		lastTouchActionTime = performance.now();
		crouchPressed = true;
		onCrouchHold?.(true);
		if (!builderMode && mountedVehicle !== 'copter') {
			crouchOn = !crouchOn;
			if (crouchOn && sprintOn) {
				sprintOn = false;
				onSprintToggle(false);
			}
			onCrouchToggle(crouchOn);
		}
	}

	function onCrouchSlotEnd(e: TouchEvent) {
		e.stopPropagation();
		crouchPressed = false;
		onCrouchHold?.(false);
	}

	function slotStyle(id: keyof ControlConfig['mobileLayout']): string {
		const slot = cfg.mobileLayout[id];
		const combinedScale = Number((slot.scale * cfg.mobileHudScale).toFixed(2));
		return `left: ${slot.xPct}%; top: ${slot.yPct}%; transform: translate(-50%, -50%) scale(${combinedScale});`;
	}

	const canInteract = $derived(builderMode || nearBot || nearVehicle || mountedVehicle !== 'none' || hasNearest);
	const interactLabel = $derived(
		builderMode
			? t('hud.rotateShort', appState.lang)
			: nearBot
				? t('bots.interact', appState.lang)
				: mountedVehicle !== 'none'
					? t('hud.dismountBtn', appState.lang)
					: nearVehicle
						? t('hud.mountBtn', appState.lang)
						: t('hud.interact', appState.lang)
	);
</script>

<!-- Full-screen transparent touch-look + floating-joystick layer -->
<div
	class="look-pad"
	role="application"
	aria-label="Touch Camera Look"
	ontouchstart={onPadTouchStart}
	ontouchmove={onPadTouchMove}
	ontouchend={onPadTouchEnd}
	ontouchcancel={onPadTouchEnd}
></div>

<!-- Virtual Analog Joystick: Floating (spawns under left thumb) or Fixed -->
{#if cfg.floatingJoystick}
	{#if joyTouchId !== null}
		<div
			class="joy-base floating"
			class:sprinting={joyOuterSprint || sprintOn}
			style={`left: ${joyAnchor.x}px; top: ${joyAnchor.y}px; transform: translate(-50%, -50%);`}
			aria-hidden="true"
		>
			<div class="joy-knob" style={`transform: translate(${knobX}px, ${knobY}px)`}></div>
		</div>
	{:else}
		<div class="joy-float-hint" aria-hidden="true"></div>
	{/if}
{:else}
	<div
		class="joy-base fixed"
		class:sprinting={joyOuterSprint || sprintOn}
		ontouchstart={onFixedJoyStart}
		ontouchmove={onFixedJoyMove}
		ontouchend={onFixedJoyEnd}
		ontouchcancel={onFixedJoyEnd}
		role="application"
		aria-label="Movement Joystick"
	>
		<div class="joy-knob" style={`transform: translate(${knobX}px, ${knobY}px)`}></div>
	</div>
{/if}

<!-- Top-right compact utility pills (separated from thumb action slots) -->
<div class="utility-strip" class:builder-offset={builderMode}>
	{#if gyroSupported && onToggleGyro}
		<button
			type="button"
			class="util-pill"
			class:gyro-active={gyroActive}
			ontouchstart={(e) => handleMultiTouchAction(e, onToggleGyro)}
			onclick={() => handleClickFallback(onToggleGyro)}
		>
			<Compass size={14} />
			<span>{gyroActive ? t('hud.gyroOn', appState.lang) : t('hud.gyroOff', appState.lang)}</span>
		</button>
	{/if}

	{#if mountedVehicle !== 'none' && onToggleVehicleCam}
		<button
			type="button"
			class="util-pill"
			ontouchstart={(e) => handleMultiTouchAction(e, onToggleVehicleCam)}
			onclick={() => handleClickFallback(onToggleVehicleCam)}
		>
			<Camera size={14} />
			<span>{t('hud.camBtn', appState.lang)}</span>
		</button>
	{/if}

	<button
		type="button"
		class="util-pill"
		ontouchstart={(e) => handleMultiTouchAction(e, onLandscape)}
		onclick={() => handleClickFallback(onLandscape)}
	>
		<Smartphone size={14} />
		<span>{t('hud.landscape', appState.lang)}</span>
	</button>
</div>

<!-- Zero-Shift Draggable Action Slots (never shift coordinates across worlds/vehicles) -->
<button
	type="button"
	class="slot-btn jump"
	class:lit={jumpPressed}
	style={slotStyle('jump')}
	ontouchstart={onJumpSlotStart}
	ontouchend={onJumpSlotEnd}
	ontouchcancel={onJumpSlotEnd}
	onclick={() => handleClickFallback(onJump)}
>
	<ArrowUp size={17} />
	<span>{builderMode || mountedVehicle === 'copter' ? t('hud.climbUp', appState.lang) : t('hud.jump', appState.lang)}</span>
</button>

<button
	type="button"
	class="slot-btn"
	class:crouch-active={crouchOn || crouchPressed}
	style={slotStyle('crouch')}
	ontouchstart={onCrouchSlotStart}
	ontouchend={onCrouchSlotEnd}
	ontouchcancel={onCrouchSlotEnd}
	onclick={() =>
		handleClickFallback(() => {
			if (!builderMode) {
				crouchOn = !crouchOn;
				onCrouchToggle(crouchOn);
			}
		})}
>
	<ArrowDown size={16} />
	<span>{builderMode || mountedVehicle === 'copter' ? t('hud.climbDown', appState.lang) : t('hud.crouch', appState.lang)}</span>
</button>

<button
	type="button"
	class="slot-btn"
	class:sprint-active={sprintOn}
	style={slotStyle('sprint')}
	ontouchstart={(e) => handleMultiTouchAction(e, toggleSprint)}
	onclick={() => handleClickFallback(toggleSprint)}
>
	<Zap size={16} />
	<span>{t('hud.sprint', appState.lang)}</span>
</button>

<button
	type="button"
	class="slot-btn interact"
	class:dimmed={!canInteract}
	style={slotStyle('interact')}
	ontouchstart={(e) => handleMultiTouchAction(e, handleInteractSlot)}
	onclick={() => handleClickFallback(handleInteractSlot)}
>
	{#if builderMode}
		<RotateCw size={16} />
	{:else if nearVehicle || mountedVehicle !== 'none'}
		<Bike size={16} />
	{:else}
		<Maximize2 size={16} />
	{/if}
	<span>{interactLabel}</span>
</button>

<button
	type="button"
	class="slot-btn throw-pad"
	class:charging={throwTouchId !== null}
	class:dimmed={!builderMode && !voxelMode && !onPracticeStart}
	style={slotStyle('throw')}
	ontouchstart={onThrowStart}
	ontouchmove={onThrowMove}
	ontouchend={onThrowEnd}
	ontouchcancel={onThrowEnd}
	onclick={() => {
		if (builderMode) handleClickFallback(() => onBuildPlace?.());
		else if (voxelMode) handleClickFallback(() => onVoxelCompile?.());
	}}
>
	{#if builderMode}
		<Plus size={17} />
		<span>{t('builder.place', appState.lang)}</span>
	{:else if voxelMode}
		<Plus size={17} />
		<span>{t('voxel.compile', appState.lang)}</span>
	{:else}
		<Disc size={16} />
		<span>{t('hud.practiceThrow', appState.lang)}</span>
	{/if}
</button>

<button
	type="button"
	class="slot-btn parry"
	class:danger={builderMode || voxelMode}
	class:dimmed={!builderMode && !voxelMode && !onParry}
	style={slotStyle('parry')}
	ontouchstart={(e) => handleMultiTouchAction(e, handleParrySlot)}
	onclick={() => handleClickFallback(handleParrySlot)}
>
	{#if builderMode}
		<Trash2 size={16} />
		<span>{t('builder.delete', appState.lang)}</span>
	{:else if voxelMode}
		<Trash2 size={16} />
		<span>{t('voxel.decompile', appState.lang)}</span>
	{:else}
		<Shield size={16} />
		<span>{t('arena3d.blockBtn', appState.lang)}</span>
	{/if}
</button>

<style>
	.look-pad {
		position: fixed;
		inset: 0;
		top: var(--hud-root-top, 56px);
		z-index: 410;
		touch-action: none;
	}

	.joy-base {
		position: fixed;
		width: 110px;
		height: 110px;
		border-radius: 50%;
		border: 2px solid rgba(0, 240, 255, 0.58);
		background: rgba(0, 14, 24, 0.52);
		box-shadow: 0 0 22px rgba(0, 240, 255, 0.2);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 445;
		touch-action: none;
	}

	.joy-base.fixed {
		left: max(18px, env(safe-area-inset-left));
		bottom: max(22px, env(safe-area-inset-bottom));
	}

	.joy-base.floating {
		pointer-events: none;
	}

	.joy-float-hint {
		position: fixed;
		left: max(24px, env(safe-area-inset-left));
		bottom: max(28px, env(safe-area-inset-bottom));
		width: 82px;
		height: 82px;
		border-radius: 50%;
		border: 1.5px dashed rgba(0, 240, 255, 0.32);
		pointer-events: none;
		z-index: 420;
	}

	.joy-base.sprinting {
		border-color: var(--neon-amber);
		box-shadow: 0 0 26px rgba(255, 158, 0, 0.45);
	}

	.joy-knob {
		width: 44px;
		height: 44px;
		border-radius: 50%;
		background: rgba(0, 240, 255, 0.38);
		border: 1.5px solid var(--neon-cyan);
		box-shadow: 0 0 14px var(--neon-cyan);
		pointer-events: none;
	}

	.joy-base.sprinting .joy-knob {
		background: rgba(255, 158, 0, 0.45);
		border-color: var(--neon-amber);
	}

	.utility-strip {
		position: fixed;
		top: calc(var(--hud-root-top, 56px) + 10px);
		right: max(12px, env(safe-area-inset-right));
		display: flex;
		align-items: center;
		gap: 6px;
		z-index: 455;
		transition: top 0.2s ease;
	}

	.utility-strip.builder-offset {
		top: calc(var(--hud-root-top, 56px) + 96px);
	}

	.util-pill {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 30px;
		padding: 0 9px;
		border-radius: 999px;
		border: 1px solid rgba(180, 76, 255, 0.65);
		background: rgba(2, 12, 24, 0.86);
		color: #e4baff;
		font-family: var(--font-mono);
		font-size: 0.66rem;
		touch-action: none;
	}

	.util-pill.gyro-active {
		border-color: var(--neon-green);
		background: rgba(0, 255, 157, 0.22);
		color: #b5ffe1;
	}

	.slot-btn {
		position: fixed;
		z-index: 452;
		width: 68px;
		height: 54px;
		border-radius: 14px;
		border: 1.5px solid rgba(0, 240, 255, 0.72);
		background: rgba(0, 16, 28, 0.82);
		color: #f0faff;
		font-family: var(--font-mono);
		font-size: 0.65rem;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 2px;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
		backdrop-filter: blur(4px);
	}

	.slot-btn.jump {
		border-color: var(--neon-cyan);
		box-shadow: 0 0 14px rgba(0, 240, 255, 0.26);
	}

	.slot-btn.lit {
		background: rgba(0, 240, 255, 0.28);
	}

	.slot-btn.interact {
		border-color: var(--neon-amber);
		color: #ffd38a;
	}

	.slot-btn.sprint-active {
		border-color: var(--neon-amber);
		background: rgba(255, 158, 0, 0.28);
	}

	.slot-btn.crouch-active {
		border-color: var(--neon-violet);
		background: rgba(180, 76, 255, 0.28);
	}

	.slot-btn.throw-pad {
		border-color: var(--neon-amber);
		background: rgba(255, 158, 0, 0.18);
		color: #ffd38a;
	}

	.slot-btn.throw-pad.charging {
		background: rgba(255, 158, 0, 0.42);
		box-shadow: 0 0 18px rgba(255, 158, 0, 0.65);
	}

	.slot-btn.parry {
		border-color: rgba(0, 255, 157, 0.75);
		color: #b5ffe1;
	}

	.slot-btn.danger {
		border-color: rgba(255, 70, 95, 0.85);
		background: rgba(110, 18, 30, 0.55);
		color: #ffc2cc;
	}

	.slot-btn.dimmed {
		opacity: 0.38;
	}
</style>
