<script lang="ts">
	import { Check, Copy, Download, RotateCcw, Save, ShieldCheck, Upload, X } from 'lucide-svelte';
	import { soundEngine } from '$lib/audio/SoundEngine';
	import { SKILL_KIT_IDS, SKILL_KITS } from '$lib/engine/ActorSkillKit';
	import { commandBus } from '$lib/engine/commandRegistry';
	import { t } from '$lib/i18n';
	import { appState, THEME_HEX } from '$lib/stores/appState.svelte';
	import type { SkillKitId } from '$lib/types';

	let pasteToken = $state('');
	let statusMsg = $state<{ ok: boolean; text: string } | null>(null);
	let copied = $state(false);
	let fileInputEl: HTMLInputElement | undefined = $state();

	function close() {
		soundEngine.playUiClick();
		statusMsg = null;
		appState.saveModalOpen = false;
	}

	function syncActiveSceneAfterImport() {
		const scene = commandBus.getActiveScene();
		if (!scene) return;
		scene.setThemeColor(THEME_HEX[appState.themePreset]);
		scene.setBuffMultipliers(appState.effectiveSpeedMul, appState.effectiveJumpMul);
	}

	function selectKit(id: SkillKitId) {
		soundEngine.playUiClick();
		appState.setPlayerKit(id);
		syncActiveSceneAfterImport();
	}

	async function copySaveCode() {
		soundEngine.playUiClick();
		const token = appState.exportSaveToken();
		try {
			await navigator.clipboard.writeText(token);
			copied = true;
			statusMsg = { ok: true, text: t('save.copied', appState.lang) };
			setTimeout(() => (copied = false), 1600);
		} catch {
			pasteToken = token;
			statusMsg = { ok: true, text: t('save.tokenShown', appState.lang) };
		}
	}

	function handleDownload() {
		soundEngine.playUiClick();
		appState.downloadSaveFile();
		statusMsg = { ok: true, text: t('save.downloaded', appState.lang) };
	}

	function applyToken(raw: string) {
		const res = appState.importSaveToken(raw);
		if (res.ok) {
			soundEngine.playAdminChime();
			syncActiveSceneAfterImport();
			pasteToken = '';
			statusMsg = { ok: true, text: t('save.importOk', appState.lang) };
		} else {
			soundEngine.playUiClick();
			statusMsg = { ok: false, text: res.error || t('save.tamperWarn', appState.lang) };
		}
	}

	async function handleFileSelect(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		const text = await file.text();
		applyToken(text);
		input.value = '';
	}

	function handleReset() {
		soundEngine.playUiClick();
		appState.resetSaveProfile();
		syncActiveSceneAfterImport();
		statusMsg = { ok: true, text: t('save.resetDone', appState.lang) };
	}
</script>

{#if appState.saveModalOpen}
	<div
		class="save-backdrop"
		role="dialog"
		aria-modal="true"
		aria-label={t('save.title', appState.lang)}
		tabindex="-1"
		onclick={(e) => {
			if (e.target === e.currentTarget) close();
		}}
		onkeydown={(e) => {
			if (e.key === 'Escape') close();
		}}
	>
		<div class="save-modal">
			<header class="save-head">
				<span class="save-title"><Save size={15} /> {t('save.title', appState.lang)}</span>
				<div class="head-right">
					<span class="seal-pill"><ShieldCheck size={12} /> {t('save.sealedBadge', appState.lang)}</span>
					<button type="button" class="close-btn" onclick={close} aria-label="Close">
						<X size={16} />
					</button>
				</div>
			</header>

			<div class="save-body">
				<div class="vitals-grid">
					<div class="stat-card">
						<span>{t('save.credits', appState.lang)}</span>
						<strong>{appState.vitals.credits} CR</strong>
					</div>
					<div class="stat-card">
						<span>{t('save.energy', appState.lang)}</span>
						<strong>{Math.round(appState.vitals.energy)}/{appState.vitals.maxEnergy}</strong>
					</div>
					<div class="stat-card">
						<span>{t('save.eliminations', appState.lang)}</span>
						<strong>{appState.saveStats.eliminations}</strong>
					</div>
					<div class="stat-card">
						<span>{t('save.nodes', appState.lang)}</span>
						<strong>{appState.saveStats.nodesCollected}</strong>
					</div>
					<div class="stat-card">
						<span>{t('save.bestPurgeSec', appState.lang)}</span>
						<strong>{appState.saveStats.bestPurgeSec}s / {appState.saveStats.bestPurgeAlt}m</strong>
					</div>
					<div class="stat-card">
						<span>{t('save.motoWins', appState.lang)}</span>
						<strong>{appState.saveStats.motoWins}</strong>
					</div>
				</div>

				<div class="kit-section">
					<span class="section-lbl">{t('save.activeKit', appState.lang)}</span>
					<div class="kit-row">
						{#each SKILL_KIT_IDS as kid}
							{@const kit = SKILL_KITS[kid]}
							<button
								type="button"
								class="kit-btn"
								class:active={appState.playerKit === kid}
								style:--kit-color={kit.color}
								onclick={() => selectKit(kid)}
							>
								<strong>{kid.toUpperCase()}</strong>
								<small>{kit.skills.join(' · ')}</small>
							</button>
						{/each}
					</div>
				</div>

				<div class="actions-row">
					<button type="button" class="act-btn primary" onclick={handleDownload}>
						<Download size={14} /> {t('save.download', appState.lang)}
					</button>
					<button type="button" class="act-btn" onclick={() => fileInputEl?.click()}>
						<Upload size={14} /> {t('save.upload', appState.lang)}
					</button>
					<button type="button" class="act-btn" onclick={() => void copySaveCode()}>
						{#if copied}<Check size={14} />{:else}<Copy size={14} />{/if}
						{t('save.copyCode', appState.lang)}
					</button>
					<button type="button" class="act-btn danger" onclick={handleReset}>
						<RotateCcw size={14} /> {t('save.reset', appState.lang)}
					</button>
					<input
						bind:this={fileInputEl}
						type="file"
						accept=".ygsave,.txt"
						class="hidden-file"
						onchange={(e) => void handleFileSelect(e)}
					/>
				</div>

				<div class="paste-row">
					<input
						type="text"
						bind:value={pasteToken}
						placeholder={t('save.pastePlaceholder', appState.lang)}
						spellcheck="false"
						autocomplete="off"
					/>
					<button type="button" class="act-btn primary" onclick={() => applyToken(pasteToken)} disabled={!pasteToken.trim()}>
						{t('save.apply', appState.lang)}
					</button>
				</div>

				{#if statusMsg}
					<div class="save-status" class:ok={statusMsg.ok} class:err={!statusMsg.ok}>
						{statusMsg.text}
					</div>
				{/if}

				<p class="save-note">{t('save.securityNote', appState.lang)}</p>
			</div>
		</div>
	</div>
{/if}

<style>
	.save-backdrop {
		position: fixed;
		inset: 0;
		z-index: 890;
		background: rgba(0, 0, 0, 0.76);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 14px;
	}

	.save-modal {
		width: min(620px, 100%);
		max-height: 88dvh;
		display: flex;
		flex-direction: column;
		background: rgba(2, 10, 18, 0.98);
		border: 1.5px solid var(--neon-cyan);
		border-radius: 12px;
		box-shadow: 0 0 36px rgba(0, 240, 255, 0.28);
		overflow: hidden;
		font-family: var(--font-mono);
	}

	.save-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 10px 14px;
		background: rgba(0, 20, 34, 0.95);
		border-bottom: 1px solid rgba(0, 240, 255, 0.28);
	}

	.save-title {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 0.84rem;
		color: var(--neon-cyan);
	}

	.head-right {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.seal-pill {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 8px;
		border-radius: 999px;
		border: 1px solid rgba(0, 255, 157, 0.55);
		color: var(--neon-green);
		background: rgba(0, 255, 157, 0.1);
		font-size: 0.66rem;
	}

	.close-btn {
		background: transparent;
		border: 1px solid rgba(0, 240, 255, 0.35);
		border-radius: 6px;
		color: #fff;
		padding: 4px;
		cursor: pointer;
	}

	.save-body {
		padding: 14px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.vitals-grid {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 8px;
	}

	.stat-card {
		padding: 8px 10px;
		border-radius: 8px;
		border: 1px solid rgba(0, 240, 255, 0.25);
		background: rgba(0, 18, 30, 0.72);
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.stat-card span {
		font-size: 0.65rem;
		color: var(--text-muted);
	}

	.stat-card strong {
		font-size: 0.92rem;
		color: #fff;
	}

	.kit-section {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.section-lbl {
		font-size: 0.72rem;
		color: var(--neon-ice);
	}

	.kit-row {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: 7px;
	}

	.kit-btn {
		text-align: left;
		padding: 7px 10px;
		border-radius: 8px;
		border: 1px solid rgba(0, 240, 255, 0.25);
		background: rgba(0, 14, 24, 0.78);
		color: var(--neon-ice);
		display: flex;
		flex-direction: column;
		gap: 2px;
		cursor: pointer;
		font-family: var(--font-mono);
	}

	.kit-btn.active {
		border-color: var(--kit-color);
		box-shadow: 0 0 12px color-mix(in srgb, var(--kit-color) 40%, transparent);
		color: #fff;
	}

	.kit-btn strong {
		font-size: 0.76rem;
		color: var(--kit-color);
	}

	.kit-btn small {
		font-size: 0.64rem;
		color: var(--text-muted);
	}

	.actions-row {
		display: flex;
		flex-wrap: wrap;
		gap: 7px;
	}

	.act-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 6px 11px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.35);
		background: rgba(0, 20, 34, 0.85);
		color: var(--neon-ice);
		font-family: var(--font-mono);
		font-size: 0.72rem;
		cursor: pointer;
	}

	.act-btn.primary {
		border-color: var(--neon-cyan);
		color: var(--neon-cyan);
		background: rgba(0, 240, 255, 0.12);
	}

	.act-btn.danger {
		border-color: rgba(255, 51, 85, 0.55);
		color: #ff8aa0;
	}

	.act-btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.hidden-file {
		display: none;
	}

	.paste-row {
		display: flex;
		gap: 7px;
	}

	.paste-row input {
		flex: 1;
		padding: 7px 10px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.3);
		background: rgba(0, 8, 16, 0.9);
		color: #fff;
		font-family: var(--font-mono);
		font-size: 0.74rem;
	}

	.save-status {
		padding: 7px 10px;
		border-radius: 7px;
		font-size: 0.74rem;
	}

	.save-status.ok {
		background: rgba(0, 255, 157, 0.12);
		border: 1px solid rgba(0, 255, 157, 0.45);
		color: var(--neon-green);
	}

	.save-status.err {
		background: rgba(255, 51, 85, 0.14);
		border: 1px solid rgba(255, 51, 85, 0.55);
		color: #ff8aa0;
	}

	.save-note {
		margin: 0;
		font-size: 0.66rem;
		color: var(--text-muted);
		line-height: 1.4;
	}

	@media (max-width: 540px) {
		.vitals-grid {
			grid-template-columns: repeat(2, 1fr);
		}
		.kit-row {
			grid-template-columns: 1fr;
		}
	}
</style>
