<script lang="ts">
	import { onDestroy } from 'svelte';
	import {
		X,
		Play,
		Box,
		Gamepad2,
		Layers,
		GitBranch,
		Home,
		Terminal,
		Save,
		Wifi,
		Volume2,
		VolumeX,
		Music,
		Gauge,
		Globe,
		HelpCircle,
		Keyboard,
		RotateCcw,
		Sliders,
		Radio,
		Cpu
	} from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { soundEngine } from '$lib/audio/SoundEngine';
	import {
		controlBindings,
		CONTROL_ACTION_ORDER,
		formatKeyLabel,
		type ControlAction,
		type ControlConfig
	} from '$lib/engine/ControlBindings';

	interface Props {
		onSwitchMode: (target: '3d' | '2d' | 'arcade' | 'portal' | 'custom') => void;
	}

	let { onSwitchMode }: Props = $props();

	let cfg = $state<ControlConfig>(controlBindings.getConfig());
	let capturingAction = $state<ControlAction | null>(null);

	const unsub = controlBindings.subscribe((next) => {
		cfg = next;
	});

	onDestroy(() => {
		unsub();
		detachKeyCapture();
	});

	function closeMenu() {
		soundEngine.playUiClick();
		capturingAction = null;
		detachKeyCapture();
		appState.gameMenuOpen = false;
	}

	function jumpTo(target: '3d' | '2d' | 'arcade' | 'portal' | 'custom') {
		closeMenu();
		onSwitchMode(target);
	}

	function onKeyCapture(e: KeyboardEvent) {
		if (!capturingAction) return;
		e.preventDefault();
		e.stopPropagation();
		if (e.code === 'Escape') {
			capturingAction = null;
			detachKeyCapture();
			return;
		}
		controlBindings.setKey(capturingAction, e.code);
		soundEngine.playUiClick();
		capturingAction = null;
		detachKeyCapture();
	}

	function detachKeyCapture() {
		if (typeof window !== 'undefined') {
			window.removeEventListener('keydown', onKeyCapture, true);
		}
	}

	function startCapture(action: ControlAction) {
		soundEngine.playUiClick();
		if (capturingAction === action) {
			capturingAction = null;
			detachKeyCapture();
			return;
		}
		capturingAction = action;
		if (typeof window !== 'undefined') {
			window.addEventListener('keydown', onKeyCapture, true);
		}
	}

	const isMultiplayer = $derived(appState.netPeerCount > 0);
	const isInWorld = $derived(
		appState.mode === '3d' || appState.mode === 'arcade' || appState.mode === 'custom'
	);
</script>

{#if appState.gameMenuOpen}
	<div
		class="menu-backdrop"
		role="dialog"
		aria-modal="true"
		aria-label={t('menu.title', appState.lang)}
	>
		<div class="menu-panel">
			<header class="menu-header">
				<div class="menu-title-wrap">
					<span class="menu-title">{t('menu.title', appState.lang)}</span>
					{#if isInWorld}
						<span class="pause-badge" class:live={isMultiplayer}>
							<Radio size={12} />
							{isMultiplayer
								? t('menu.badgeLiveMp', appState.lang)
								: t('menu.badgePausedSolo', appState.lang)}
						</span>
					{/if}
				</div>
				<button type="button" class="close-btn" onclick={closeMenu} aria-label="Close">
					<X size={16} />
				</button>
			</header>

			<div class="tab-bar">
				<button
					type="button"
					class="tab-btn"
					class:active={appState.gameMenuTab === 'system'}
					onclick={() => {
						soundEngine.playUiClick();
						capturingAction = null;
						detachKeyCapture();
						appState.gameMenuTab = 'system';
					}}
				>
					<Sliders size={14} />
					<span>{t('menu.tabSystem', appState.lang)}</span>
				</button>
				<button
					type="button"
					class="tab-btn"
					class:active={appState.gameMenuTab === 'controls'}
					onclick={() => {
						soundEngine.playUiClick();
						appState.gameMenuTab = 'controls';
					}}
				>
					<Keyboard size={14} />
					<span>{t('menu.tabControls', appState.lang)}</span>
				</button>
			</div>

			{#if appState.gameMenuTab === 'system'}
				<div class="menu-body">
					{#if isInWorld}
						<button type="button" class="primary-resume-btn" onclick={closeMenu}>
							<Play size={16} />
							<span>{t('menu.resume', appState.lang)}</span>
						</button>
					{/if}

					<div class="section-label">{t('menu.worldsSection', appState.lang)}</div>
					<div class="menu-grid">
						<button type="button" class="menu-card" onclick={() => jumpTo('3d')}>
							<Box size={16} />
							<span>{t('nav.to3d', appState.lang)}</span>
						</button>
						<button type="button" class="menu-card" onclick={() => jumpTo('arcade')}>
							<Gamepad2 size={16} />
							<span>{t('nav.arcade', appState.lang)}</span>
						</button>
						<button
							type="button"
							class="menu-card cyan"
							onclick={() => {
								closeMenu();
								appState.portalModalFocusSlot = null;
								appState.portalModalOpen = true;
							}}
						>
							<Layers size={16} />
							<span>{t('portals.title', appState.lang)}</span>
						</button>
						<button
							type="button"
							class="menu-card green"
							onclick={() => {
								closeMenu();
								appState.osmModalOpen = true;
							}}
						>
							<Globe size={16} />
							<span>{t('osm.title', appState.lang)}</span>
						</button>
						<button type="button" class="menu-card" onclick={() => jumpTo('2d')}>
							<GitBranch size={16} />
							<span>{t('nav.to2d', appState.lang)}</span>
						</button>
						<button type="button" class="menu-card" onclick={() => jumpTo('portal')}>
							<Home size={16} />
							<span>{t('nav.portal', appState.lang)}</span>
						</button>
					</div>

					<div class="section-label">{t('menu.toolsSection', appState.lang)}</div>
					<div class="menu-grid">
						<button type="button" class="menu-card" onclick={() => appState.cycleQuality()}>
							<Gauge size={16} />
							<span>{t('quality.label', appState.lang)}: {t(`quality.${appState.quality}`, appState.lang)}</span>
						</button>
						<button type="button" class="menu-card" onclick={() => appState.cycleBotDensity()}>
							<Cpu size={16} />
							<span>{t('bots.density.label', appState.lang)}: {t(`bots.density.${appState.botDensity}`, appState.lang)}</span>
						</button>
						<button type="button" class="menu-card" onclick={() => appState.toggleOsmAnomalies()}>
							<Globe size={16} />
							<span>
								{t('zones.anomaliesLabel', appState.lang)}:
								{appState.osmAnomaliesEnabled ? t('zones.anomaliesOn', appState.lang) : t('zones.anomaliesOff', appState.lang)}
							</span>
						</button>
						<button type="button" class="menu-card" onclick={() => appState.toggleSfx()}>
							{#if appState.sfxEnabled}
								<Volume2 size={16} />
								<span>{t('nav.sfxOn', appState.lang)}</span>
							{:else}
								<VolumeX size={16} />
								<span>{t('nav.sfxOff', appState.lang)}</span>
							{/if}
						</button>
						<button type="button" class="menu-card" onclick={() => appState.toggleMusic()}>
							<Music size={16} />
							<span>{appState.musicEnabled ? t('nav.musicOn', appState.lang) : t('nav.musicOff', appState.lang)}</span>
						</button>
						<button type="button" class="menu-card" onclick={() => appState.toggleLang()}>
							<Globe size={16} />
							<span>{t('menu.language', appState.lang)}: {appState.lang.toUpperCase()}</span>
						</button>
						<button
							type="button"
							class="menu-card"
							onclick={() => {
								closeMenu();
								appState.netDrawerOpen = true;
							}}
						>
							<Wifi size={16} />
							<span>{t('net.title', appState.lang)}</span>
						</button>
						<button
							type="button"
							class="menu-card"
							onclick={() => {
								closeMenu();
								appState.saveModalOpen = true;
							}}
						>
							<Save size={16} />
							<span>{t('save.title', appState.lang)}</span>
						</button>
						<button
							type="button"
							class="menu-card"
							onclick={() => {
								closeMenu();
								appState.terminalOpen = true;
							}}
						>
							<Terminal size={16} />
							<span>{t('nav.terminal', appState.lang)}</span>
						</button>
						<button
							type="button"
							class="menu-card"
							onclick={() => {
								closeMenu();
								appState.helpOpen = true;
							}}
						>
							<HelpCircle size={16} />
							<span>{t('nav.help', appState.lang)}</span>
						</button>
					</div>
				</div>
			{:else}
				<div class="menu-body">
					<p class="controls-hint">{t('controls.hint', appState.lang)}</p>

					<div class="sliders-box">
						<label class="slider-row">
							<span>{t('controls.mouseSens', appState.lang)} ({cfg.mouseSensitivity.toFixed(2)}x)</span>
							<input
								type="range"
								min="0.3"
								max="2.5"
								step="0.05"
								value={cfg.mouseSensitivity}
								oninput={(e) =>
									controlBindings.setSensitivity(
										Number((e.currentTarget as HTMLInputElement).value),
										cfg.touchSensitivity
									)}
							/>
						</label>

						<label class="slider-row">
							<span>{t('controls.touchSens', appState.lang)} ({cfg.touchSensitivity.toFixed(2)}x)</span>
							<input
								type="range"
								min="0.3"
								max="2.5"
								step="0.05"
								value={cfg.touchSensitivity}
								oninput={(e) =>
									controlBindings.setSensitivity(
										cfg.mouseSensitivity,
										Number((e.currentTarget as HTMLInputElement).value)
									)}
							/>
						</label>

						<label class="toggle-row">
							<span>{t('controls.invertY', appState.lang)}</span>
							<input
								type="checkbox"
								checked={cfg.invertY}
								onchange={(e) =>
									controlBindings.setInvertY((e.currentTarget as HTMLInputElement).checked)}
							/>
						</label>

						<label class="toggle-row">
							<span>{t('controls.floatingJoystick', appState.lang)}</span>
							<input
								type="checkbox"
								checked={cfg.floatingJoystick}
								onchange={(e) =>
									controlBindings.setFloatingJoystick((e.currentTarget as HTMLInputElement).checked)}
							/>
						</label>

						<label class="slider-row">
							<span>{t('controls.mobileScale', appState.lang)} ({cfg.mobileHudScale.toFixed(2)}x)</span>
							<input
								type="range"
								min="0.75"
								max="1.35"
								step="0.05"
								value={cfg.mobileHudScale}
								oninput={(e) =>
									controlBindings.setMobileHudScale(
										Number((e.currentTarget as HTMLInputElement).value)
									)}
							/>
						</label>

						<button
							type="button"
							class="menu-card cyan"
							onclick={() => {
								closeMenu();
								appState.mobileHudEditorOpen = true;
							}}
						>
							<Sliders size={15} />
							<span>{t('controls.editMobileHud', appState.lang)}</span>
						</button>
					</div>

					<div class="bindings-list">
						{#each CONTROL_ACTION_ORDER as action}
							<div class="binding-row">
								<span class="binding-name">{t(`controls.actions.${action}`, appState.lang)}</span>
								<button
									type="button"
									class="key-btn"
									class:capturing={capturingAction === action}
									onclick={() => startCapture(action)}
								>
									{#if capturingAction === action}
										{t('controls.pressAnyKey', appState.lang)}
									{:else}
										{formatKeyLabel(cfg.keys[action])}
									{/if}
								</button>
							</div>
						{/each}
					</div>

					<div class="controls-footer">
						<button
							type="button"
							class="reset-btn"
							onclick={() => {
								soundEngine.playUiClick();
								capturingAction = null;
								detachKeyCapture();
								controlBindings.resetDefaults();
							}}
						>
							<RotateCcw size={14} />
							<span>{t('controls.reset', appState.lang)}</span>
						</button>
					</div>
				</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	.menu-backdrop {
		position: fixed;
		inset: 0;
		z-index: 950;
		background: rgba(0, 6, 12, 0.78);
		backdrop-filter: blur(8px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}

	.menu-panel {
		width: min(640px, 100%);
		max-height: 90vh;
		display: flex;
		flex-direction: column;
		background: rgba(4, 14, 24, 0.96);
		border: 1px solid rgba(0, 240, 255, 0.45);
		border-radius: 14px;
		box-shadow: 0 20px 55px rgba(0, 0, 0, 0.85), 0 0 30px rgba(0, 240, 255, 0.16);
		overflow: hidden;
		font-family: var(--font-mono);
		color: #e2f5ff;
	}

	.menu-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 14px 18px;
		border-bottom: 1px solid rgba(0, 240, 255, 0.25);
		background: rgba(0, 20, 35, 0.85);
	}

	.menu-title-wrap {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}

	.menu-title {
		font-family: var(--font-display);
		font-size: 1rem;
		letter-spacing: 0.08em;
		color: var(--neon-cyan);
	}

	.pause-badge {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: 0.7rem;
		padding: 3px 8px;
		border-radius: 999px;
		border: 1px solid rgba(255, 190, 60, 0.65);
		background: rgba(255, 190, 60, 0.14);
		color: #ffd88a;
	}

	.pause-badge.live {
		border-color: rgba(0, 255, 157, 0.7);
		background: rgba(0, 255, 157, 0.14);
		color: #a4ffda;
	}

	.close-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		border-radius: 8px;
		border: 1px solid rgba(0, 240, 255, 0.35);
		background: rgba(0, 24, 40, 0.7);
		color: #bfefff;
		cursor: pointer;
	}

	.tab-bar {
		display: flex;
		gap: 8px;
		padding: 10px 18px 0;
		border-bottom: 1px solid rgba(0, 240, 255, 0.18);
	}

	.tab-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 8px 14px;
		background: transparent;
		border: 1px solid transparent;
		border-bottom: none;
		border-radius: 8px 8px 0 0;
		color: #9dc9db;
		font-family: var(--font-mono);
		font-size: 0.8rem;
		cursor: pointer;
	}

	.tab-btn.active {
		background: rgba(0, 240, 255, 0.12);
		border-color: rgba(0, 240, 255, 0.38);
		color: var(--neon-cyan);
	}

	.menu-body {
		padding: 16px 18px 20px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.primary-resume-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		width: 100%;
		padding: 11px 16px;
		border-radius: 9px;
		border: 1px solid rgba(0, 240, 255, 0.8);
		background: rgba(0, 240, 255, 0.18);
		color: #ffffff;
		font-family: var(--font-display);
		font-size: 0.9rem;
		letter-spacing: 0.06em;
		cursor: pointer;
	}

	.section-label {
		font-size: 0.72rem;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: #7eb8cf;
		margin-top: 4px;
	}

	.menu-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
		gap: 8px;
	}

	.menu-card {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 12px;
		border-radius: 8px;
		border: 1px solid rgba(0, 240, 255, 0.28);
		background: rgba(0, 22, 38, 0.75);
		color: #d6f1ff;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		text-align: left;
		cursor: pointer;
		transition: 0.15s ease;
	}

	.menu-card:hover {
		border-color: var(--neon-cyan);
		background: rgba(0, 240, 255, 0.15);
	}

	.menu-card.cyan {
		border-color: rgba(0, 240, 255, 0.65);
		color: var(--neon-cyan);
	}

	.menu-card.green {
		border-color: rgba(0, 255, 157, 0.65);
		color: #00ff9d;
	}

	.controls-hint {
		margin: 0;
		font-size: 0.76rem;
		color: #93bed1;
	}

	.sliders-box {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 10px 12px;
		border-radius: 9px;
		border: 1px solid rgba(0, 240, 255, 0.22);
		background: rgba(0, 18, 30, 0.65);
	}

	.slider-row,
	.toggle-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		font-size: 0.78rem;
		color: #cde9f7;
	}

	.slider-row input[type='range'] {
		width: 170px;
		accent-color: #00f0ff;
	}

	.bindings-list {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
		gap: 6px;
	}

	.binding-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 10px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.18);
		background: rgba(0, 18, 32, 0.65);
	}

	.binding-name {
		font-size: 0.76rem;
		color: #cde9f7;
	}

	.key-btn {
		min-width: 84px;
		padding: 5px 10px;
		border-radius: 6px;
		border: 1px solid rgba(0, 240, 255, 0.48);
		background: rgba(0, 32, 52, 0.85);
		color: var(--neon-cyan);
		font-family: var(--font-mono);
		font-size: 0.74rem;
		cursor: pointer;
	}

	.key-btn.capturing {
		border-color: #ffbe3c;
		color: #ffe29e;
		background: rgba(255, 190, 60, 0.18);
	}

	.controls-footer {
		display: flex;
		justify-content: flex-end;
		padding-top: 4px;
	}

	.reset-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 8px 12px;
		border-radius: 7px;
		border: 1px solid rgba(255, 120, 120, 0.45);
		background: rgba(120, 20, 30, 0.25);
		color: #ffb8b8;
		font-family: var(--font-mono);
		font-size: 0.76rem;
		cursor: pointer;
	}
</style>
