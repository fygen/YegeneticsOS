<script lang="ts">
	import { Terminal, X } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { soundEngine } from '$lib/audio/SoundEngine';
	import { withBase } from '$lib/utils/markdown';
	import type { GravityMode, QualityLevel, ThemePreset } from '$lib/types';

	interface Props {
		onTeleport?: (query: string) => string | null;
		onThemeChange?: (preset: ThemePreset) => void;
		onGravityChange?: (mode: GravityMode) => void;
	}

	let { onTeleport, onThemeChange, onGravityChange }: Props = $props();

	interface LogEntry {
		kind: 'cmd' | 'out' | 'err';
		text: string;
	}

	let inputVal = $state('');
	let history = $state<string[]>([]);
	let historyIdx = -1;
	let entries = $state<LogEntry[]>([{ kind: 'out', text: t('terminal.welcome', appState.lang) }]);
	let inputEl: HTMLInputElement | undefined = $state();
	let logEl: HTMLDivElement | undefined = $state();

	const quickChips = ['help', 'play ricochet', 'theme amber', 'gravity low', 'gravity 0', 'tp vertibird', 'cv'];

	$effect(() => {
		if (appState.terminalOpen) {
			setTimeout(() => inputEl?.focus(), 40);
		}
	});

	function append(kind: LogEntry['kind'], text: string) {
		entries = [...entries, { kind, text }].slice(-80);
		setTimeout(() => {
			if (logEl) logEl.scrollTop = logEl.scrollHeight;
		}, 10);
	}

	function close() {
		soundEngine.playUiClick();
		appState.terminalOpen = false;
	}

	function runCommand(rawCmd: string) {
		const trimmed = rawCmd.trim();
		if (!trimmed) return;
		soundEngine.playUiClick();
		append('cmd', `> ${trimmed}`);
		history = [trimmed, ...history].slice(0, 30);
		historyIdx = -1;
		inputVal = '';

		const parts = trimmed.split(/\s+/);
		const cmd = parts[0].toLowerCase();
		const arg = parts.slice(1).join(' ').trim();
		const argLow = arg.toLowerCase();

		if (cmd === 'clear' || cmd === 'cls') {
			entries = [];
			return;
		}

		if (cmd === 'help' || cmd === '?') {
			append(
				'out',
				[
					'Commands:',
					'  help                          Show commands',
					'  whoami                        Profile summary',
					'  skills                        List technical skills',
					'  theme cyan|amber|violet|red|emerald',
					'  gravity normal|low|zero       (or 1 | 0)',
					'  tp <start|keyword>            Teleport in 3D (e.g. tp vertibird, tp kuka)',
					'  play ricochet | arcade        Launch Neon Ricochet 3D Arcade',
					'  cv [all|web|deep]             List or open ATS RenderCV PDF',
					'  lang tr|en                    Switch language',
					'  quality auto|low|medium|high  3D render quality',
					'  sound on|off|music            Audio controls',
					'  debug on|off                  Toggle ?debug=1 overlay',
					'  clear                         Clear terminal'
				].join('\n')
			);
			return;
		}

		if (cmd === 'whoami') {
			const p = appState.localeBundle.profile;
			append('out', `${p.name}\n${p.headline}\n${p.location} · ${p.email}`);
			return;
		}

		if (cmd === 'skills') {
			const lines = appState.localeBundle.profile.skills.map((s) => `• ${s.label}: ${s.details}`);
			append('out', lines.join('\n'));
			return;
		}

		if (cmd === 'theme') {
			const valid: ThemePreset[] = ['cyan', 'amber', 'violet', 'red', 'emerald'];
			if (valid.includes(argLow as ThemePreset)) {
				const preset = argLow as ThemePreset;
				appState.setTheme(preset);
				onThemeChange?.(preset);
				append('out', `Theme updated -> ${preset}`);
			} else {
				append('err', `Usage: theme ${valid.join(' | ')}`);
			}
			return;
		}

		if (cmd === 'gravity') {
			let mode: GravityMode | null = null;
			if (argLow === 'normal' || argLow === '1') mode = 'normal';
			else if (argLow === 'low') mode = 'low';
			else if (argLow === 'zero' || argLow === '0') mode = 'zero';

			if (mode) {
				appState.setGravity(mode);
				onGravityChange?.(mode);
				append('out', `Gravity mode -> ${mode}`);
			} else {
				append('err', 'Usage: gravity normal | low | zero (or 0 / 1)');
			}
			return;
		}

		if (cmd === 'arcade' || cmd === 'play') {
			appState.mode = 'arcade';
			appState.terminalOpen = false;
			append('out', 'Launching Neon Ricochet Arena...');
			return;
		}

		if (cmd === 'tp' || cmd === 'goto') {
			if (appState.mode !== '3d') {
				appState.mode = '3d';
				append('out', 'Switching to 3D mode...');
			}
			const matched = onTeleport?.(arg || 'start');
			if (matched) {
				append('out', `Teleported -> ${matched}`);
			} else {
				append('err', `No monolith matched '${arg}'. Try: tp start, tp vertibird, tp kuka, tp 42`);
			}
			return;
		}

		if (cmd === 'cv' || cmd === 'pdf') {
			const pdfs = appState.pdfsForCurrentLang;
			if (!argLow) {
				append('out', pdfs.map((p) => `• ${p.id}: ${p.label} (${p.url})`).join('\n'));
				return;
			}
			const hit = pdfs.find((p) => p.id.includes(argLow));
			if (hit) {
				window.open(withBase(hit.url), '_blank', 'noopener,noreferrer');
				append('out', `Opening ${hit.filename}...`);
			} else {
				append('err', 'Try: cv all | cv web | cv deep');
			}
			return;
		}

		if (cmd === 'lang') {
			if (argLow === 'tr' || argLow === 'en') {
				appState.setLang(argLow);
				append('out', `Language -> ${argLow.toUpperCase()}`);
			} else {
				append('err', 'Usage: lang tr | en');
			}
			return;
		}

		if (cmd === 'quality') {
			const valid: QualityLevel[] = ['auto', 'low', 'medium', 'high'];
			if (valid.includes(argLow as QualityLevel)) {
				appState.setQuality(argLow as QualityLevel);
				append('out', `3D Quality -> ${argLow}`);
			} else {
				append('err', 'Usage: quality auto | low | medium | high');
			}
			return;
		}

		if (cmd === 'sound') {
			if (argLow === 'on') {
				if (!appState.sfxEnabled) appState.toggleSfx();
				append('out', 'SFX: ON');
			} else if (argLow === 'off') {
				if (appState.sfxEnabled) appState.toggleSfx();
				if (appState.musicEnabled) appState.toggleMusic();
				append('out', 'Audio: OFF');
			} else if (argLow === 'music') {
				appState.toggleMusic();
				append('out', `Ambient Synth: ${appState.musicEnabled ? 'ON' : 'OFF'}`);
			} else {
				append('err', 'Usage: sound on | off | music');
			}
			return;
		}

		if (cmd === 'debug') {
			if (argLow === 'on' || !argLow) {
				appState.debugEnabled = true;
				append('out', 'Debug overlay: ON');
			} else if (argLow === 'off') {
				appState.debugEnabled = false;
				append('out', 'Debug overlay: OFF');
			}
			return;
		}

		append('err', `Unknown command '${cmd}'. Type 'help'.`);
	}

	function onKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			close();
		} else if (e.key === 'Enter') {
			e.preventDefault();
			runCommand(inputVal);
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
				<button type="button" class="term-close" onclick={close} aria-label="Close">
					<X size={16} />
				</button>
			</header>

			<div bind:this={logEl} class="term-body">
				{#each entries as entry}
					<pre class={`term-line ${entry.kind}`}>{entry.text}</pre>
				{/each}
			</div>

			<div class="term-chips">
				<span class="chips-lbl">{t('terminal.hint', appState.lang)}</span>
				{#each quickChips as chip}
					<button type="button" class="chip-btn" onclick={() => runCommand(chip)}>{chip}</button>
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
		padding: 10px 14px;
		background: rgba(0, 18, 30, 0.96);
		border-bottom: 1px solid rgba(0, 240, 255, 0.28);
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
