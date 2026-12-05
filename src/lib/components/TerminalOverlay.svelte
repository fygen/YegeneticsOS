<script lang="ts">
	import { onMount } from 'svelte';
	import { Terminal, X } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { soundEngine } from '$lib/audio/SoundEngine';
	import { commandBus } from '$lib/engine/commandRegistry';

	interface LogEntry {
		kind: 'cmd' | 'out' | 'err';
		text: string;
	}

	let inputVal = $state('');
	let history = $state<string[]>([]);
	let historyIdx = -1;
	let entries = $state<LogEntry[]>([{ kind: 'out', text: t('terminal.welcome', appState.lang) }]);
	let completionHints = $state<string[]>([]);
	let activeSceneId = $state<string>(commandBus.getActiveScene()?.sceneId || '');
	let activeSceneLabel = $state<string>(commandBus.getActiveScene()?.sceneLabel || '');
	let inputEl: HTMLInputElement | undefined = $state();
	let logEl: HTMLDivElement | undefined = $state();

	onMount(() => {
		const syncScene = () => {
			const s = commandBus.getActiveScene();
			activeSceneId = s?.sceneId || '';
			activeSceneLabel = s?.sceneLabel || '';
		};
		syncScene();
		return commandBus.subscribe(syncScene);
	});

	const quickChips = $derived.by(() => {
		const base = ['help', 'rules', 'kit blade', 'spawn cycle', 'spawn bot enemy Ares', 'spawn bot companion Nova kit=hacker', 'gravity low'];
		if (activeSceneId === 'arena3d') {
			base.push('rule combat off', 'preset lobby', 'bots');
		} else {
			base.push('rule combat on', 'preset arena', 'tp vertibird');
		}
		if (appState.isAdmin) {
			base.push('@all preset coop');
		}
		return base;
	});

	const badgeText = $derived(
		`${activeSceneLabel || appState.mode.toUpperCase()} · ${appState.effectiveRole.toUpperCase()}${appState.godMode ? ' · GOD' : ''}`
	);

	$effect(() => {
		if (appState.terminalOpen) {
			setTimeout(() => inputEl?.focus(), 40);
		}
	});

	function append(kind: LogEntry['kind'], text: string) {
		entries = [...entries, { kind, text }].slice(-90);
		setTimeout(() => {
			if (logEl) logEl.scrollTop = logEl.scrollHeight;
		}, 10);
	}

	function close() {
		soundEngine.playUiClick();
		completionHints = [];
		appState.terminalOpen = false;
	}

	async function runCommand(rawCmd: string) {
		const trimmed = rawCmd.trim();
		if (!trimmed) return;
		soundEngine.playUiClick();
		append('cmd', `> ${trimmed}`);
		history = [trimmed, ...history].slice(0, 30);
		historyIdx = -1;
		inputVal = '';
		completionHints = [];

		const res = await commandBus.execute(trimmed);
		if (res.clearTerminal) {
			entries = [];
			return;
		}
		if (res.output) append('out', res.output);
		if (res.error) append('err', res.error);
	}

	function handleTabComplete() {
		const comp = commandBus.getCompletions(inputVal);
		if (comp.replacement !== null) {
			inputVal = comp.replacement;
		}
		completionHints = comp.matches.length > 1 ? comp.matches.slice(0, 12) : [];
		soundEngine.playTerminalKey();
	}

	function applyHint(hint: string) {
		const lastSemi = inputVal.lastIndexOf(';');
		const head = lastSemi >= 0 ? `${inputVal.slice(0, lastSemi + 1)} ` : '';
		const seg = lastSemi >= 0 ? inputVal.slice(lastSemi + 1).replace(/^\s+/, '') : inputVal.replace(/^\s+/, '');
		const tokens = seg.split(/\s+/);
		if (tokens.length <= 1 && !/\s$/.test(seg)) {
			inputVal = `${head}${hint} `;
		} else {
			const kept = /\s$/.test(seg) ? tokens.filter(Boolean) : tokens.slice(0, -1);
			inputVal = `${head}${[...kept, hint].join(' ')} `;
		}
		completionHints = [];
		inputEl?.focus();
	}

	function onKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			close();
		} else if (e.key === 'Tab') {
			e.preventDefault();
			handleTabComplete();
		} else if (e.key === 'Enter') {
			e.preventDefault();
			void runCommand(inputVal);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			if (history.length > 0) {
				historyIdx = Math.min(history.length - 1, historyIdx + 1);
				inputVal = history[historyIdx];
			}
		} else if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (historyIdx > 0) {
				historyIdx--;
				inputVal = history[historyIdx];
			} else {
				historyIdx = -1;
				inputVal = '';
			}
		} else {
			completionHints = [];
			soundEngine.playTerminalKey();
		}
	}
</script>

{#if appState.terminalOpen}
	<div
		class="term-backdrop"
		role="dialog"
		aria-modal="true"
		aria-label={t('terminal.title', appState.lang)}
		tabindex="-1"
		onclick={(e) => {
			if (e.target === e.currentTarget) close();
		}}
		onkeydown={(e) => {
			if (e.key === 'Escape') close();
		}}
	>
		<div class="term-window">
			<header class="term-head">
				<span class="term-title"><Terminal size={15} /> {t('terminal.title', appState.lang)}</span>
				<div class="term-head-right">
					<span class="scene-badge" class:admin={appState.isAdmin}>{badgeText}</span>
					<button type="button" class="term-close" onclick={close} aria-label="Close">
						<X size={16} />
					</button>
				</div>
			</header>

			<div bind:this={logEl} class="term-body">
				{#each entries as entry}
					<pre class={`term-line ${entry.kind}`}>{entry.text}</pre>
				{/each}
			</div>

			{#if completionHints.length > 0}
				<div class="term-completions" aria-label="Autocomplete suggestions">
					{#each completionHints as hint}
						<button type="button" class="hint-btn" onclick={() => applyHint(hint)}>{hint}</button>
					{/each}
				</div>
			{/if}

			<div class="term-chips">
				<span class="chips-lbl">{t('terminal.hint', appState.lang)}</span>
				{#each quickChips as chip}
					<button type="button" class="chip-btn" onclick={() => void runCommand(chip)}>{chip}</button>
				{/each}
			</div>

			<div class="term-input-row">
				<span class="prompt">$</span>
				<input
					bind:this={inputEl}
					type="text"
					bind:value={inputVal}
					placeholder={t('terminal.placeholder', appState.lang)}
					onkeydown={onKeyDown}
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
				/>
			</div>
		</div>
	</div>
{/if}

<style>
	.term-backdrop {
		position: fixed;
		inset: 0;
		z-index: 880;
		background: rgba(0, 0, 0, 0.72);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}

	.term-window {
		width: min(760px, 100%);
		height: min(520px, 82dvh);
		display: flex;
		flex-direction: column;
		background: rgba(2, 8, 15, 0.97);
		border: 1.5px solid var(--neon-cyan);
		border-radius: 12px;
		box-shadow: 0 0 36px rgba(0, 240, 255, 0.25);
		overflow: hidden;
		font-family: var(--font-mono);
	}

	.term-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 10px 14px;
		background: rgba(0, 18, 30, 0.96);
		border-bottom: 1px solid rgba(0, 240, 255, 0.28);
	}

	.term-head-right {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.scene-badge {
		padding: 2px 8px;
		border-radius: 999px;
		font-size: 0.66rem;
		border: 1px solid rgba(0, 240, 255, 0.4);
		color: var(--neon-ice);
		background: rgba(0, 240, 255, 0.08);
	}

	.scene-badge.admin {
		border-color: var(--neon-amber);
		color: var(--neon-amber);
		background: rgba(255, 158, 0, 0.12);
	}

	.term-title {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 0.8rem;
		color: var(--neon-cyan);
	}

	.term-close {
		background: transparent;
		border: 1px solid rgba(0, 240, 255, 0.35);
		border-radius: 6px;
		color: #fff;
		padding: 4px;
		cursor: pointer;
	}

	.term-body {
		flex: 1;
		overflow-y: auto;
		padding: 12px 14px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.term-line {
		margin: 0;
		white-space: pre-wrap;
		word-break: break-word;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		line-height: 1.48;
	}

	.term-line.cmd {
		color: var(--neon-amber);
	}

	.term-line.out {
		color: var(--neon-ice);
	}

	.term-line.err {
		color: #ff6e88;
	}

	.term-completions {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
		padding: 5px 12px;
		border-top: 1px solid rgba(255, 158, 0, 0.24);
		background: rgba(16, 10, 2, 0.88);
	}

	.hint-btn {
		background: rgba(255, 158, 0, 0.12);
		border: 1px solid rgba(255, 158, 0, 0.4);
		color: #ffd38a;
		border-radius: 4px;
		padding: 2px 7px;
		font-family: var(--font-mono);
		font-size: 0.68rem;
		cursor: pointer;
	}

	.term-chips {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		overflow-x: auto;
		border-top: 1px solid rgba(0, 240, 255, 0.16);
		background: rgba(0, 12, 22, 0.9);
	}

	.chips-lbl {
		font-size: 0.68rem;
		color: var(--text-muted);
		white-space: nowrap;
	}

	.chip-btn {
		background: rgba(0, 240, 255, 0.1);
		border: 1px solid rgba(0, 240, 255, 0.35);
		color: var(--neon-cyan);
		border-radius: 5px;
		padding: 3px 8px;
		font-family: var(--font-mono);
		font-size: 0.68rem;
		cursor: pointer;
		white-space: nowrap;
	}

	.term-input-row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 14px;
		border-top: 1px solid rgba(0, 240, 255, 0.28);
		background: #01050a;
	}

	.prompt {
		color: var(--neon-cyan);
		font-weight: 700;
	}

	input {
		flex: 1;
		background: transparent;
		border: none;
		outline: none;
		color: #fff;
		font-family: var(--font-mono);
		font-size: 0.84rem;
	}
</style>
