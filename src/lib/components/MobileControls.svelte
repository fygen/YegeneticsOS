<script lang="ts">
	import { ArrowUp, ArrowDown, Maximize2, Zap, Smartphone, Disc, Compass, Bike, Camera } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import type { VehicleKind } from '$lib/types';

	interface Props {
		onJoystick: (x: number, y: number) => void;
		onLookDelta: (dx: number, dy: number) => void;
		onTap: (clientX: number, clientY: number) => void;
		onJump: () => void;
		onSprintToggle: (active: boolean) => void;
		onCrouchToggle: (active: boolean) => void;
		onInteract: () => void;
		onLandscape: () => void;
		onPracticeStart?: () => void;
		onPracticeSwipe?: (dx: number, dy: number) => void;
		onPracticeRelease?: () => void;
		onToggleGyro?: () => void;
		onToggleMount?: () => void;
		onToggleVehicleCam?: () => void;
		mountedVehicle?: VehicleKind;
		nearVehicle?: boolean;
		gyroActive?: boolean;
		gyroSupported?: boolean;
		hasNearest: boolean;
	}

	let {
		onJoystick,
		onLookDelta,
		onTap,
		onJump,
		onSprintToggle,
		onCrouchToggle,
		onInteract,
		onLandscape,
		onPracticeStart,
		onPracticeSwipe,
		onPracticeRelease,
		onToggleGyro,
		onToggleMount,
		onToggleVehicleCam,
		mountedVehicle = 'none',
		nearVehicle = false,
		gyroActive = false,
		gyroSupported = false,
		hasNearest
	}: Props = $props();

	let joyTouchId = $state<number | null>(null);
	let joyCenter = { x: 0, y: 0 };
	let knobX = $state(0);
	let knobY = $state(0);
	let joyOuterSprint = $state(false);
	let sprintOn = $state(false);
	let crouchOn = $state(false);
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
		const touch = e.changedTouches[0];
		if (!touch) return;
		throwTouchId = touch.identifier;
		throwLastX = touch.clientX;
		throwLastY = touch.clientY;
		onPracticeStart?.();
	}

	function onThrowMove(e: TouchEvent) {
		if (throwTouchId === null) return;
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
		if (throwTouchId === null) return;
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

	function onJoyStart(e: TouchEvent) {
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

	function onJoyMove(e: TouchEvent) {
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

	function onJoyEnd(e: TouchEvent) {
		if (joyTouchId === null) return;
		for (const touch of Array.from(e.changedTouches)) {
			if (touch.identifier === joyTouchId) {
				joyTouchId = null;
				knobX = 0;
				knobY = 0;
				joyOuterSprint = false;
				onJoystick(0, 0);
				break;
			}
		}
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

	function onLookStart(e: TouchEvent) {
		if (lookTouchId !== null) return;
		const touch = e.changedTouches[0];
		if (!touch) return;
		lookTouchId = touch.identifier;
		lookStart = { x: touch.clientX, y: touch.clientY, time: performance.now() };
		lastLook = { x: touch.clientX, y: touch.clientY };
		lookMoved = 0;
	}

	function onLookMove(e: TouchEvent) {
		if (lookTouchId === null) return;
		for (const touch of Array.from(e.changedTouches)) {
			if (touch.identifier === lookTouchId) {
				const dx = touch.clientX - lastLook.x;
				const dy = touch.clientY - lastLook.y;
				lookMoved += Math.hypot(dx, dy);
				lastLook = { x: touch.clientX, y: touch.clientY };
				onLookDelta(dx * 1.45, dy * 1.45);
				break;
			}
		}
	}

	function onLookEnd(e: TouchEvent) {
		for (const touch of Array.from(e.changedTouches)) {
			if (touch.identifier === lookTouchId) {
				const elapsed = performance.now() - lookStart.time;
				if (lookMoved < 10 && elapsed < 280) {
					onTap(touch.clientX, touch.clientY);
				}
				lookTouchId = null;
				break;
			}
		}
	}

	function toggleSprint() {
		sprintOn = !sprintOn;
		if (sprintOn && crouchOn) {
			crouchOn = false;
			onCrouchToggle(false);
		}
		onSprintToggle(sprintOn);
	}

	function toggleCrouch() {
		crouchOn = !crouchOn;
		if (crouchOn && sprintOn) {
			sprintOn = false;
			onSprintToggle(false);
		}
		onCrouchToggle(crouchOn);
	}
</script>

<!-- Full-screen transparent touch-look + tap-to-raycast layer -->
<div
	class="look-pad"
	role="application"
	aria-label="Touch Camera Look"
	ontouchstart={onLookStart}
	ontouchmove={onLookMove}
	ontouchend={onLookEnd}
	ontouchcancel={onLookEnd}
></div>

<!-- Left virtual analog joystick with outer sprint ring -->
<div
	class="joy-base"
	class:sprinting={joyOuterSprint || sprintOn}
	ontouchstart={onJoyStart}
	ontouchmove={onJoyMove}
	ontouchend={onJoyEnd}
	ontouchcancel={onJoyEnd}
	role="application"
	aria-label="Movement Joystick"
>
	<div class="joy-knob" style={`transform: translate(${knobX}px, ${knobY}px)`}></div>
</div>

<!-- Right multi-touch action pad (ontouchstart guarantees instant trigger while running with left thumb!) -->
<div class="action-cluster">
	{#if gyroSupported && onToggleGyro}
		<button
			type="button"
			class="touch-act land"
			class:gyro-active={gyroActive}
			ontouchstart={(e) => handleMultiTouchAction(e, onToggleGyro)}
			onclick={() => handleClickFallback(onToggleGyro)}
		>
			<Compass size={15} />
			<span>{gyroActive ? t('hud.gyroOn', appState.lang) : t('hud.gyroOff', appState.lang)}</span>
		</button>
	{/if}

	<button
		type="button"
		class="touch-act land"
		ontouchstart={(e) => handleMultiTouchAction(e, onLandscape)}
		onclick={() => handleClickFallback(onLandscape)}
	>
		<Smartphone size={15} />
		<span>{t('hud.landscape', appState.lang)}</span>
	</button>

	{#if onPracticeStart}
		<button
			type="button"
			class="touch-act throw-pad"
			class:charging={throwTouchId !== null}
			ontouchstart={onThrowStart}
			ontouchmove={onThrowMove}
			ontouchend={onThrowEnd}
			ontouchcancel={onThrowEnd}
		>
			<Disc size={16} />
			<span>{t('hud.practiceThrow', appState.lang)}</span>
		</button>
	{/if}

	{#if (nearVehicle || mountedVehicle !== 'none') && onToggleMount}
		<button
			type="button"
			class="touch-act interact"
			ontouchstart={(e) => handleMultiTouchAction(e, onToggleMount)}
			onclick={() => handleClickFallback(onToggleMount)}
		>
			<Bike size={16} />
			<span>{mountedVehicle !== 'none' ? t('hud.dismountBtn', appState.lang) : t('hud.mountBtn', appState.lang)}</span>
		</button>
	{/if}

	{#if mountedVehicle !== 'none' && onToggleVehicleCam}
		<button
			type="button"
			class="touch-act land"
			ontouchstart={(e) => handleMultiTouchAction(e, onToggleVehicleCam)}
			onclick={() => handleClickFallback(onToggleVehicleCam)}
		>
			<Camera size={15} />
			<span>{t('hud.camBtn', appState.lang)}</span>
		</button>
	{/if}

	{#if hasNearest && mountedVehicle === 'none'}
		<button
			type="button"
			class="touch-act interact"
			ontouchstart={(e) => handleMultiTouchAction(e, onInteract)}
			onclick={() => handleClickFallback(onInteract)}
		>
			<Maximize2 size={16} />
			<span>{t('hud.interact', appState.lang)}</span>
		</button>
	{/if}

	<button
		type="button"
		class="touch-act"
		class:sprint-active={sprintOn}
		ontouchstart={(e) => handleMultiTouchAction(e, toggleSprint)}
		onclick={() => handleClickFallback(toggleSprint)}
	>
		<Zap size={16} />
		<span>{t('hud.sprint', appState.lang)}</span>
	</button>

	<button
		type="button"
		class="touch-act"
		class:crouch-active={crouchOn}
		ontouchstart={(e) => handleMultiTouchAction(e, toggleCrouch)}
		onclick={() => handleClickFallback(toggleCrouch)}
	>
		<ArrowDown size={16} />
		<span>{t('hud.crouch', appState.lang)}</span>
	</button>

	<button
		type="button"
		class="touch-act jump"
		ontouchstart={(e) => handleMultiTouchAction(e, onJump)}
		onclick={() => handleClickFallback(onJump)}
	>
		<ArrowUp size={18} />
		<span>{t('hud.jump', appState.lang)}</span>
	</button>
</div>

<style>
	.look-pad {
		position: fixed;
		inset: 0;
		top: 56px;
		z-index: 410;
		touch-action: none;
	}

	.joy-base {
		position: fixed;
		left: max(18px, env(safe-area-inset-left));
		bottom: max(20px, env(safe-area-inset-bottom));
		width: 112px;
		height: 112px;
		border-radius: 50%;
		border: 2px solid rgba(0, 240, 255, 0.55);
		background: rgba(0, 14, 24, 0.55);
		box-shadow: 0 0 22px rgba(0, 240, 255, 0.2);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 450;
		touch-action: none;
	}

	.joy-base.sprinting {
		border-color: var(--neon-amber);
		box-shadow: 0 0 26px rgba(255, 158, 0, 0.45);
	}

	.joy-knob {
		width: 46px;
		height: 46px;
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

	.action-cluster {
		position: fixed;
		right: max(14px, env(safe-area-inset-right));
		bottom: max(20px, env(safe-area-inset-bottom));
		display: flex;
		flex-direction: column;
		gap: 8px;
		z-index: 450;
	}

	.touch-act {
		min-width: 78px;
		height: 44px;
		padding: 0 12px;
		border-radius: 12px;
		border: 1.5px solid var(--neon-cyan);
		background: rgba(0, 16, 28, 0.84);
		color: #fff;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
	}

	.touch-act.interact {
		border-color: var(--neon-amber);
		color: #ffd38a;
	}

	.touch-act.sprint-active {
		border-color: var(--neon-amber);
		background: rgba(255, 158, 0, 0.28);
		color: #fff;
	}

	.touch-act.crouch-active {
		border-color: var(--neon-violet);
		background: rgba(180, 76, 255, 0.28);
		color: #fff;
	}

	.touch-act.land {
		border-color: rgba(180, 76, 255, 0.7);
		color: #e4baff;
		height: 36px;
		font-size: 0.66rem;
	}

	.touch-act.gyro-active {
		border-color: var(--neon-green);
		background: rgba(0, 255, 157, 0.22);
		color: #b5ffe1;
	}

	.touch-act.throw-pad {
		border-color: var(--neon-amber);
		background: rgba(255, 158, 0, 0.16);
		color: #ffd38a;
	}

	.touch-act.throw-pad.charging {
		background: rgba(255, 158, 0, 0.36);
		box-shadow: 0 0 18px rgba(255, 158, 0, 0.6);
	}

	@media (orientation: landscape) and (max-height: 540px) {
		.look-pad {
			top: 44px;
		}
		.joy-base {
			width: 92px;
			height: 92px;
			bottom: 12px;
			left: max(16px, env(safe-area-inset-left));
		}
		.joy-knob {
			width: 38px;
			height: 38px;
		}
		.action-cluster {
			bottom: 12px;
			display: grid;
			grid-template-columns: repeat(2, auto);
			gap: 6px;
			align-items: end;
		}
		.touch-act {
			height: 38px;
			min-width: 68px;
			padding: 0 10px;
		}
		.touch-act.land {
			height: 38px;
		}
	}
</style>
