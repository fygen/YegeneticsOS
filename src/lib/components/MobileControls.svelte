<script lang="ts">
	import { ArrowUp, Maximize2 } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';

	interface Props {
		onJoystick: (x: number, y: number) => void;
		onLookDelta: (dx: number, dy: number) => void;
		onJump: () => void;
		onInteract: () => void;
		hasNearest: boolean;
	}

	let { onJoystick, onLookDelta, onJump, onInteract, hasNearest }: Props = $props();

	let joyTouchId = $state<number | null>(null);
	let joyCenter = { x: 0, y: 0 };
	let knobX = $state(0);
	let knobY = $state(0);
	const maxRadius = 42;

	let lookTouchId = $state<number | null>(null);
	let lastLook = { x: 0, y: 0 };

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
		// Screen Y up is negative dy, which maps to forward (+Y joystick vector)
		onJoystick(dx / maxRadius, -dy / maxRadius);
	}

	function onLookStart(e: TouchEvent) {
		if (lookTouchId !== null) return;
		const touch = e.changedTouches[0];
		if (!touch) return;
		lookTouchId = touch.identifier;
		lastLook = { x: touch.clientX, y: touch.clientY };
	}

	function onLookMove(e: TouchEvent) {
		if (lookTouchId === null) return;
		for (const touch of Array.from(e.changedTouches)) {
			if (touch.identifier === lookTouchId) {
				const dx = touch.clientX - lastLook.x;
				const dy = touch.clientY - lastLook.y;
				lastLook = { x: touch.clientX, y: touch.clientY };
				onLookDelta(dx * 1.4, dy * 1.4);
				break;
			}
		}
	}

	function onLookEnd(e: TouchEvent) {
		for (const touch of Array.from(e.changedTouches)) {
			if (touch.identifier === lookTouchId) {
				lookTouchId = null;
				break;
			}
		}
	}
</script>

<!-- Right-side invisible touch-look pad (leaves center/left interactive for direct video/wall taps) -->
<div
	class="look-pad"
	role="application"
	aria-label="Touch Camera Look"
	ontouchstart={onLookStart}
	ontouchmove={onLookMove}
	ontouchend={onLookEnd}
	ontouchcancel={onLookEnd}
></div>

<!-- Left virtual analog joystick -->
<div
	class="joy-base"
	ontouchstart={onJoyStart}
	ontouchmove={onJoyMove}
	ontouchend={onJoyEnd}
	ontouchcancel={onJoyEnd}
	role="application"
	aria-label="Movement Joystick"
>
	<div class="joy-knob" style={`transform: translate(${knobX}px, ${knobY}px)`}></div>
</div>

<!-- Right action buttons: Jump + Open Fullscreen -->
<div class="action-cluster">
	{#if hasNearest}
		<button type="button" class="touch-act interact" onclick={onInteract}>
			<Maximize2 size={18} />
			<span>{t('hud.interact', appState.lang)}</span>
		</button>
	{/if}
	<button type="button" class="touch-act jump" onclick={onJump}>
		<ArrowUp size={20} />
		<span>{t('hud.jump', appState.lang)}</span>
	</button>
</div>

<style>
	.look-pad {
		position: fixed;
		right: 0;
		top: 60px;
		bottom: 130px;
		width: 34vw;
		z-index: 410;
		touch-action: none;
	}

	.joy-base {
		position: fixed;
		left: 20px;
		bottom: max(22px, env(safe-area-inset-bottom));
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

	.joy-knob {
		width: 46px;
		height: 46px;
		border-radius: 50%;
		background: rgba(0, 240, 255, 0.38);
		border: 1.5px solid var(--neon-cyan);
		box-shadow: 0 0 14px var(--neon-cyan);
		pointer-events: none;
	}

	.action-cluster {
		position: fixed;
		right: 18px;
		bottom: max(24px, env(safe-area-inset-bottom));
		display: flex;
		flex-direction: column;
		gap: 10px;
		z-index: 450;
	}

	.touch-act {
		min-width: 76px;
		height: 52px;
		padding: 0 14px;
		border-radius: 12px;
		border: 1.5px solid var(--neon-cyan);
		background: rgba(0, 16, 28, 0.78);
		color: #fff;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		box-shadow: 0 0 16px rgba(0, 240, 255, 0.25);
		touch-action: manipulation;
	}

	.touch-act.interact {
		border-color: var(--neon-amber);
		color: #ffd38a;
		box-shadow: 0 0 18px rgba(255, 158, 0, 0.35);
	}
</style>
