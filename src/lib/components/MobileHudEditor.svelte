<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Check, RotateCcw, Move } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { soundEngine } from '$lib/audio/SoundEngine';
	import {
		controlBindings,
		MOBILE_BUTTON_ORDER,
		type ControlConfig,
		type MobileButtonId
	} from '$lib/engine/ControlBindings';

	let cfg = $state<ControlConfig>(controlBindings.getConfig());
	let activeDragId = $state<MobileButtonId | null>(null);
	let selectedId = $state<MobileButtonId>('jump');

	const unsub = controlBindings.subscribe((next) => {
		cfg = next;
	});

	onDestroy(() => {
		unsub();
	});

	function close() {
		soundEngine.playUiClick();
		appState.mobileHudEditorOpen = false;
	}

	function onPointerDownSlot(e: PointerEvent, id: MobileButtonId) {
		e.preventDefault();
		e.stopPropagation();
		selectedId = id;
		activeDragId = id;
		(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
	}

	function onPointerMoveCanvas(e: PointerEvent) {
		if (!activeDragId) return;
		const w = window.innerWidth || 1;
		const h = window.innerHeight || 1;
		const xPct = (e.clientX / w) * 100;
		const yPct = (e.clientY / h) * 100;
		controlBindings.setMobileSlot(activeDragId, { xPct, yPct });
	}

	function onPointerUpCanvas() {
		activeDragId = null;
	}

	function labelFor(id: MobileButtonId): string {
		if (id === 'jump') return t('hud.jump', appState.lang);
		if (id === 'crouch') return t('hud.crouch', appState.lang);
		if (id === 'sprint') return t('hud.sprint', appState.lang);
		if (id === 'interact') return t('hud.interact', appState.lang);
		if (id === 'throw') return t('hud.practiceThrow', appState.lang);
		return t('arena3d.blockBtn', appState.lang);
	}
</script>

{#if appState.mobileHudEditorOpen}
	<div
		class="hud-editor-backdrop"
		role="dialog"
		aria-modal="true"
		tabindex="-1"
		aria-label={t('controls.editMobileHud', appState.lang)}
		onpointermove={onPointerMoveCanvas}
		onpointerup={onPointerUpCanvas}
		onpointercancel={onPointerUpCanvas}
	>
		<div class="editor-topbar">
			<div class="tb-title">
				<Move size={15} />
				<span>{t('controls.hudEditorTitle', appState.lang)}</span>
			</div>

			<label class="tb-toggle">
				<input
					type="checkbox"
					checked={cfg.floatingJoystick}
					onchange={(e) =>
						controlBindings.setFloatingJoystick((e.currentTarget as HTMLInputElement).checked)}
				/>
				<span>{t('controls.floatingJoystick', appState.lang)}</span>
			</label>

			<label class="tb-slider">
				<span>{labelFor(selectedId)} {Math.round(cfg.mobileLayout[selectedId].scale * 100)}%</span>
				<input
					type="range"
					min="0.75"
					max="1.35"
					step="0.05"
					value={cfg.mobileLayout[selectedId].scale}
					oninput={(e) =>
						controlBindings.setMobileSlot(selectedId, {
							scale: Number((e.currentTarget as HTMLInputElement).value)
						})}
				/>
			</label>

			<div class="tb-actions">
				<button
					type="button"
					class="tb-btn reset"
					onclick={() => {
						soundEngine.playUiClick();
						controlBindings.resetMobileLayout();
					}}
				>
					<RotateCcw size={13} />
					<span>{t('controls.reset', appState.lang)}</span>
				</button>
				<button type="button" class="tb-btn save" onclick={close}>
					<Check size={14} />
					<span>{t('controls.saveClose', appState.lang)}</span>
				</button>
			</div>
		</div>

		<div class="left-zone-guide">
			{cfg.floatingJoystick
				? t('controls.floatZoneHint', appState.lang)
				: t('controls.fixedJoyHint', appState.lang)}
		</div>

		{#each MOBILE_BUTTON_ORDER as id}
			{@const slot = cfg.mobileLayout[id]}
			{@const combinedScale = Number((slot.scale * cfg.mobileHudScale).toFixed(2))}
			<button
				type="button"
				class="drag-slot"
				class:selected={selectedId === id}
				style={`left: ${slot.xPct}%; top: ${slot.yPct}%; transform: translate(-50%, -50%) scale(${combinedScale});`}
				onpointerdown={(e) => onPointerDownSlot(e, id)}
			>
				<span class="ds-name">{labelFor(id)}</span>
				<span class="ds-coord">{Math.round(slot.xPct)}%, {Math.round(slot.yPct)}%</span>
			</button>
		{/each}
	</div>
{/if}

<style>
	.hud-editor-backdrop {
		position: fixed;
		inset: 0;
		z-index: 980;
		background: rgba(1, 8, 16, 0.86);
		backdrop-filter: blur(6px);
		touch-action: none;
		user-select: none;
		font-family: var(--font-mono);
		color: #e4f6ff;
	}

	.editor-topbar {
		position: fixed;
		top: 10px;
		left: 12px;
		right: 12px;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 10px 14px;
		border-radius: 12px;
		background: rgba(4, 16, 28, 0.96);
		border: 1px solid rgba(0, 240, 255, 0.45);
		z-index: 990;
	}

	.tb-title {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-family: var(--font-display);
		font-size: 0.86rem;
		color: var(--neon-cyan);
	}

	.tb-toggle,
	.tb-slider {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 0.72rem;
		color: #cdeeff;
	}

	.tb-slider input[type='range'] {
		width: 100px;
		accent-color: #00f0ff;
	}

	.tb-actions {
		display: flex;
		gap: 6px;
	}

	.tb-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 6px 10px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.4);
		background: rgba(0, 22, 38, 0.88);
		color: #d8f2ff;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		cursor: pointer;
	}

	.tb-btn.save {
		border-color: rgba(0, 255, 157, 0.75);
		background: rgba(0, 255, 157, 0.16);
		color: #b5ffe1;
	}

	.tb-btn.reset {
		border-color: rgba(255, 110, 110, 0.55);
		color: #ffb8b8;
	}

	.left-zone-guide {
		position: fixed;
		left: 16px;
		top: 86px;
		bottom: 18px;
		width: min(40vw, 320px);
		border: 1.5px dashed rgba(0, 240, 255, 0.25);
		border-radius: 14px;
		display: flex;
		align-items: center;
		justify-content: center;
		text-align: center;
		padding: 16px;
		font-size: 0.74rem;
		color: rgba(0, 240, 255, 0.55);
		pointer-events: none;
	}

	.drag-slot {
		position: fixed;
		width: 78px;
		height: 60px;
		border-radius: 14px;
		border: 2px solid rgba(0, 240, 255, 0.7);
		background: rgba(0, 24, 42, 0.9);
		color: #f0fbff;
		font-family: var(--font-mono);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 3px;
		cursor: grab;
		touch-action: none;
	}

	.drag-slot.selected {
		border-color: #ffe600;
		box-shadow: 0 0 20px rgba(255, 230, 0, 0.45);
	}

	.ds-name {
		font-size: 0.7rem;
		font-weight: 700;
	}

	.ds-coord {
		font-size: 0.58rem;
		color: #8fd2e8;
	}
</style>
