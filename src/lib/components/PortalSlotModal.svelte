<script lang="ts">
	import {
		X,
		Play,
		Pencil,
		Download,
		Upload,
		Trash2,
		Layers,
		Plus,
		Sparkles,
		Users,
		Wifi,
		LogIn
	} from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { soundEngine } from '$lib/audio/SoundEngine';
	import {
		mapSlotStore,
		createStarterMap,
		PORTAL_SLOT_COUNT,
		type StarterTemplateKind
	} from '$lib/engine/MapSlotStore';
	import {
		PEER_PORTAL_SLOTS,
		buildPeerPortalSlots,
		type PeerPortalSlot
	} from '$lib/engine/PortalHubMath';
	import type { WorldMapSchema } from '$lib/engine/WorldMapSchema';
	import type { WorldPresetId } from '$lib/types';

	let slots = $state<Array<WorldMapSchema | null>>(mapSlotStore.getSlots());
	let statusMsg = $state<string | null>(null);
	let uploadTargetSlot = $state<number>(0);
	let fileInputEl = $state<HTMLInputElement | null>(null);
	let slotPlayMode = $state<Record<number, WorldPresetId>>({});
	let slotTrailLife = $state<Record<number, number>>({});
	const peerSlots = $derived(buildPeerPortalSlots(appState.netPeers, PEER_PORTAL_SLOTS));
	const livePeerWorldCount = $derived(peerSlots.filter(Boolean).length);

	function getTrailLife(idx: number, map: WorldMapSchema): number {
		if (slotTrailLife[idx] !== undefined) return slotTrailLife[idx];
		return map.rules?.trailLifeSec ?? 8;
	}

	const PLAY_PRESETS: Array<{ id: WorldPresetId; label: string }> = [
		{ id: 'sandbox', label: 'SANDBOX' },
		{ id: 'arena', label: 'ARENA' },
		{ id: 'coop', label: 'CO-OP' },
		{ id: 'moto', label: 'MOTO' },
		{ id: 'purge', label: 'PURGE' }
	];

	function getPlayPreset(idx: number, map: WorldMapSchema): WorldPresetId {
		if (slotPlayMode[idx]) return slotPlayMode[idx];
		if (map.mode === 'disc') return 'arena';
		if (map.mode === 'moto') return 'moto';
		if (map.mode === 'purge') return 'purge';
		return 'sandbox';
	}

	$effect(() => {
		// Re-read whenever modal opens or slot version bumps
		void appState.portalSlotsVersion;
		if (appState.portalModalOpen) {
			slots = mapSlotStore.getSlots();
			statusMsg = null;
		}
	});

	function refresh() {
		slots = mapSlotStore.getSlots();
		appState.notifyPortalSlotsChanged();
	}

	function close() {
		soundEngine.playUiClick();
		appState.portalModalOpen = false;
	}

	function playSlot(idx: number) {
		const map = slots[idx];
		if (!map) return;
		const rulePreset = getPlayPreset(idx, map);
		const trailLifeSec = rulePreset === 'moto' || map.rules?.trails ? getTrailLife(idx, map) : undefined;
		soundEngine.playUiClick();
		appState.portalModalOpen = false;
		appState.openCustomMap(map, {
			slotIndex: idx,
			builder: false,
			rulePreset,
			trailLifeSec,
			isHost: true,
			allowGuestBuild: rulePreset === 'sandbox' || rulePreset === 'coop'
		});
	}

	function joinPeerSlot(slot: PeerPortalSlot) {
		soundEngine.playUiClick();
		appState.requestJoinPeerWorld(slot);
	}

	function openNetworkHub() {
		soundEngine.playUiClick();
		appState.portalModalOpen = false;
		appState.netDrawerOpen = true;
	}

	function editSlot(idx: number) {
		const map = slots[idx] ?? createStarterMap('empty', String(idx + 1));
		if (!slots[idx]) {
			mapSlotStore.setSlot(idx, map);
			refresh();
		}
		soundEngine.playUiClick();
		appState.portalModalOpen = false;
		appState.openCustomMap(map, { slotIndex: idx, builder: true, isHost: true });
	}

	function assignTemplate(idx: number, template: StarterTemplateKind) {
		soundEngine.playUiClick();
		const map = createStarterMap(template, String(idx + 1));
		const res = mapSlotStore.setSlot(idx, map);
		if (res.ok) {
			statusMsg = `${t('portals.assigned', appState.lang)}: SLOT ${idx + 1}`;
			refresh();
		} else {
			statusMsg = res.error ?? 'Error';
		}
	}

	function clearSlot(idx: number) {
		soundEngine.playUiClick();
		mapSlotStore.clearSlot(idx);
		statusMsg = `${t('portals.cleared', appState.lang)}: SLOT ${idx + 1}`;
		refresh();
	}

	function downloadSlot(idx: number) {
		soundEngine.playUiClick();
		const json = mapSlotStore.exportSlotJson(idx);
		if (!json) return;
		const map = slots[idx];
		const safeName = (map?.name || `slot-${idx + 1}`)
			.toLowerCase()
			.replace(/[^a-z0-9-_]+/g, '-');
		const blob = new Blob([json], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${safeName}.json`;
		a.click();
		URL.revokeObjectURL(url);
	}

	function triggerUpload(idx: number) {
		soundEngine.playUiClick();
		uploadTargetSlot = idx;
		fileInputEl?.click();
	}

	async function onFileSelected(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		try {
			const text = await file.text();
			const parsed = JSON.parse(text);
			const res = mapSlotStore.setSlot(uploadTargetSlot, parsed);
			if (res.ok) {
				statusMsg = `${t('portals.imported', appState.lang)}: SLOT ${uploadTargetSlot + 1}`;
				refresh();
			} else {
				statusMsg = `${t('portals.invalidJson', appState.lang)}: ${res.error}`;
			}
		} catch (err) {
			statusMsg = `${t('portals.invalidJson', appState.lang)}: ${(err as Error).message}`;
		}
	}

	function openFreshBuilder() {
		const rawIdx = mapSlotStore.findFirstEmptySlot();
		const target = rawIdx >= 0 ? rawIdx : 0;
		editSlot(target);
	}
</script>

<input
	bind:this={fileInputEl}
	type="file"
	accept=".json,application/json"
	style="display:none"
	onchange={onFileSelected}
/>

{#if appState.portalModalOpen}
	<div
		class="portal-backdrop"
		role="dialog"
		aria-modal="true"
		aria-label={t('portals.title', appState.lang)}
	>
		<div class="portal-panel">
			<header class="portal-header">
				<div class="title-row">
					<Layers size={18} />
					<span>{t('portals.title', appState.lang)}</span>
				</div>
				<button type="button" class="close-btn" onclick={close} aria-label="Close">
					<X size={16} />
				</button>
			</header>

			<div class="portal-subbar">
				<p class="sub-desc">{t('portals.subtitle', appState.lang)}</p>
				<button type="button" class="new-builder-btn" onclick={openFreshBuilder}>
					<Plus size={14} />
					<span>{t('portals.newMap', appState.lang)}</span>
				</button>
			</div>

			{#if statusMsg}
				<div class="status-banner">{statusMsg}</div>
			{/if}

			<div class="hub-grid">
				<section class="hub-column">
					<div class="col-header">
						<Layers size={14} />
						<span>{t('portals.yourSlotsTitle', appState.lang)}</span>
					</div>
					<div class="slots-list">
						{#each Array.from({ length: PORTAL_SLOT_COUNT }, (_, i) => i) as idx}
							{@const slotMap = slots[idx]}
							{@const focused = appState.portalModalFocusSlot === idx}
							<div class="slot-card" class:focused class:filled={Boolean(slotMap)}>
								<div class="slot-head">
									<div class="slot-id">
										<span class="slot-badge">SLOT {idx + 1}</span>
										{#if slotMap}
											<strong class="slot-name">{slotMap.name}</strong>
											<span class="mode-tag">{slotMap.mode.toUpperCase()}</span>
											<span class="obj-tag">{slotMap.objects.length} {t('portals.objects', appState.lang)}</span>
										{:else}
											<span class="empty-label">{t('portals.emptySlot', appState.lang)}</span>
										{/if}
									</div>
								</div>

								<div class="slot-actions">
									{#if slotMap}
										{@const selectedPreset = getPlayPreset(idx, slotMap)}
										<div class="slot-mode-bar" role="group" aria-label={t('builder.launchMode', appState.lang)}>
											{#each PLAY_PRESETS as mp}
												<button
													type="button"
													class="mode-chip"
													class:active={selectedPreset === mp.id}
													onclick={() => {
														soundEngine.playUiClick();
														slotPlayMode = { ...slotPlayMode, [idx]: mp.id };
													}}
												>
													{mp.label}
												</button>
											{/each}
										</div>
										{#if selectedPreset === 'moto' || slotMap.rules?.trails}
											{@const tLife = getTrailLife(idx, slotMap)}
											<div class="slot-mode-bar" role="group" aria-label={t('builder.trailLife', appState.lang)}>
												{#each [8, 15, 0] as sec}
													<button
														type="button"
														class="mode-chip"
														class:active={tLife === sec}
														onclick={() => {
															soundEngine.playUiClick();
															slotTrailLife = { ...slotTrailLife, [idx]: sec };
														}}
													>
														{sec === 0 ? '∞' : `${sec}s`}
													</button>
												{/each}
											</div>
										{/if}
										<button type="button" class="act-btn play" onclick={() => playSlot(idx)}>
											<Play size={13} />
											<span>{t('portals.play', appState.lang)}</span>
										</button>
										<button type="button" class="act-btn edit" onclick={() => editSlot(idx)}>
											<Pencil size={13} />
											<span>{t('portals.edit', appState.lang)}</span>
										</button>
										<button type="button" class="act-btn" onclick={() => downloadSlot(idx)}>
											<Download size={13} />
											<span>{t('portals.downloadJson', appState.lang)}</span>
										</button>
										<button type="button" class="act-btn" onclick={() => triggerUpload(idx)}>
											<Upload size={13} />
											<span>{t('portals.loadJson', appState.lang)}</span>
										</button>
										<button type="button" class="act-btn danger" onclick={() => clearSlot(idx)}>
											<Trash2 size={13} />
											<span>{t('portals.clear', appState.lang)}</span>
										</button>
									{:else}
										<button type="button" class="act-btn edit" onclick={() => editSlot(idx)}>
											<Pencil size={13} />
											<span>{t('portals.createInBuilder', appState.lang)}</span>
										</button>
										<button type="button" class="act-btn" onclick={() => triggerUpload(idx)}>
											<Upload size={13} />
											<span>{t('portals.loadJson', appState.lang)}</span>
										</button>
										<button type="button" class="act-btn tpl" onclick={() => assignTemplate(idx, 'stunt')}>
											<Sparkles size={13} />
											<span>{t('portals.tplStunt', appState.lang)}</span>
										</button>
										<button type="button" class="act-btn tpl" onclick={() => assignTemplate(idx, 'arena')}>
											<Sparkles size={13} />
											<span>{t('portals.tplArena', appState.lang)}</span>
										</button>
										<button type="button" class="act-btn tpl" onclick={() => assignTemplate(idx, 'moto')}>
											<Sparkles size={13} />
											<span>{t('portals.tplMoto', appState.lang)}</span>
										</button>
										<button type="button" class="act-btn tpl" onclick={() => assignTemplate(idx, 'purge-glitch')}>
											<Sparkles size={13} />
											<span>{t('portals.tplPurgeGlitch', appState.lang)}</span>
										</button>
										<button type="button" class="act-btn tpl" onclick={() => assignTemplate(idx, 'purge-run')}>
											<Sparkles size={13} />
											<span>{t('portals.tplPurgeRun', appState.lang)}</span>
										</button>
										<button type="button" class="act-btn tpl" onclick={() => assignTemplate(idx, 'purge-dino')}>
											<Sparkles size={13} />
											<span>{t('portals.tplPurgeDino', appState.lang)}</span>
										</button>
										<button type="button" class="act-btn tpl" onclick={() => assignTemplate(idx, 'cyber-city')}>
											<Sparkles size={13} />
											<span>{t('portals.tplCyberCity', appState.lang)}</span>
										</button>
										<button type="button" class="act-btn tpl" onclick={() => assignTemplate(idx, 'corrupted-frontier')}>
											<Sparkles size={13} />
											<span>{t('portals.tplFrontier', appState.lang)}</span>
										</button>
									{/if}
								</div>
							</div>
						{/each}
					</div>
				</section>

				<section class="hub-column peer-column">
					<div class="col-header peer">
						<div class="col-title-left">
							<Users size={14} />
							<span>{t('portals.peerSlotsTitle', appState.lang)}</span>
							<span class="live-count-pill">{livePeerWorldCount}/5</span>
						</div>
						<button type="button" class="net-pill-btn" onclick={openNetworkHub}>
							<Wifi size={12} />
							<span>{appState.netRoomLabel || 'OFFLINE'}</span>
						</button>
					</div>

					<div class="slots-list">
						{#if appState.netPeerCount === 0}
							<div class="peer-empty-banner">{t('portals.noPeersHint', appState.lang)}</div>
						{/if}
						{#each peerSlots as pSlot, pIdx}
							{#if pSlot}
								{@const isJoining = appState.pendingJoinPeerId === pSlot.peerId}
								<div class="slot-card filled peer-card">
									<div class="slot-head">
										<div class="slot-id">
											<span class="peer-dot" style:background={pSlot.color}></span>
											<strong class="slot-name">{pSlot.nickname}</strong>
											{#if pSlot.pingMs > 0}
												<span class="ping-pill">{pSlot.pingMs}ms</span>
											{/if}
											<span class="mode-tag">{pSlot.mapMode.toUpperCase()}</span>
										</div>
										<div class="peer-meta-row">
											<span class="peer-map-name">{pSlot.mapName}</span>
											<span class="obj-tag">{pSlot.objectCount} {t('portals.objects', appState.lang)}</span>
											<span class="coop-tag" class:open={pSlot.allowGuestBuild}>
												{pSlot.allowGuestBuild ? t('portals.coopOpen', appState.lang) : t('portals.coopLocked', appState.lang)}
											</span>
										</div>
									</div>

									<div class="slot-actions">
										<button
											type="button"
											class="act-btn play"
											disabled={isJoining}
											onclick={() => joinPeerSlot(pSlot)}
										>
											<LogIn size={13} />
											<span>
												{isJoining ? t('portals.joiningPeer', appState.lang) : t('portals.joinBeside', appState.lang)}
											</span>
										</button>
									</div>
								</div>
							{:else}
								<div class="slot-card peer-standby">
									<div class="slot-id">
										<span class="slot-badge muted">P2P #{pIdx + 1}</span>
										<span class="empty-label">{t('portals.peerStandby', appState.lang)}</span>
									</div>
								</div>
							{/if}
						{/each}
					</div>
				</section>
			</div>
		</div>
	</div>
{/if}

<style>
	.portal-backdrop {
		position: fixed;
		inset: 0;
		z-index: 940;
		background: rgba(0, 6, 14, 0.78);
		backdrop-filter: blur(8px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}

	.portal-panel {
		width: min(1040px, 100%);
		max-height: 92vh;
		display: flex;
		flex-direction: column;
		background: rgba(3, 13, 24, 0.97);
		border: 1px solid rgba(0, 240, 255, 0.45);
		border-radius: 14px;
		box-shadow: 0 22px 60px rgba(0, 0, 0, 0.85), 0 0 28px rgba(0, 240, 255, 0.16);
		font-family: var(--font-mono);
		color: #e4f6ff;
		overflow: hidden;
	}

	.hub-grid {
		display: grid;
		grid-template-columns: 1fr;
		overflow-y: auto;
		flex: 1;
	}

	@media (min-width: 780px) {
		.hub-grid {
			grid-template-columns: 1.12fr 0.88fr;
		}
	}

	.hub-column {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.peer-column {
		border-top: 1px solid rgba(0, 240, 255, 0.2);
		background: rgba(0, 12, 22, 0.45);
	}

	@media (min-width: 780px) {
		.peer-column {
			border-top: none;
			border-left: 1px solid rgba(0, 240, 255, 0.2);
		}
	}

	.col-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 10px 18px;
		font-size: 0.74rem;
		font-weight: 700;
		letter-spacing: 0.05em;
		color: var(--neon-cyan);
		background: rgba(0, 20, 34, 0.72);
		border-bottom: 1px solid rgba(0, 240, 255, 0.16);
	}

	.col-header.peer {
		color: #00ff9d;
	}

	.col-title-left {
		display: flex;
		align-items: center;
		gap: 7px;
	}

	.live-count-pill {
		padding: 1px 6px;
		border-radius: 999px;
		background: rgba(0, 255, 157, 0.18);
		border: 1px solid rgba(0, 255, 157, 0.5);
		font-size: 0.66rem;
	}

	.net-pill-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 4px 8px;
		border-radius: 999px;
		border: 1px solid rgba(0, 240, 255, 0.45);
		background: rgba(0, 24, 40, 0.85);
		color: #9ff7ff;
		font-family: var(--font-mono);
		font-size: 0.66rem;
		cursor: pointer;
	}

	.peer-empty-banner {
		padding: 8px 10px;
		border-radius: 8px;
		border: 1px dashed rgba(0, 240, 255, 0.35);
		background: rgba(0, 24, 40, 0.45);
		color: #8cc2d8;
		font-size: 0.72rem;
	}

	.peer-card {
		border-color: rgba(0, 255, 157, 0.42);
	}

	.peer-standby {
		opacity: 0.65;
	}

	.peer-dot {
		width: 10px;
		height: 10px;
		border-radius: 999px;
		flex-shrink: 0;
	}

	.ping-pill {
		font-size: 0.66rem;
		color: #00ff9d;
	}

	.peer-meta-row {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		margin-top: 5px;
	}

	.peer-map-name {
		font-size: 0.78rem;
		color: #bfefff;
	}

	.coop-tag {
		font-size: 0.65rem;
		padding: 1px 6px;
		border-radius: 4px;
		border: 1px solid rgba(255, 158, 0, 0.45);
		color: #ffd38a;
	}

	.coop-tag.open {
		border-color: rgba(0, 255, 157, 0.6);
		color: #00ff9d;
	}

	.slot-badge.muted {
		border-color: rgba(140, 194, 216, 0.35);
		color: #88b5c9;
		background: rgba(10, 24, 38, 0.6);
	}

	.portal-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 14px 18px;
		background: rgba(0, 22, 38, 0.85);
		border-bottom: 1px solid rgba(0, 240, 255, 0.25);
	}

	.title-row {
		display: flex;
		align-items: center;
		gap: 9px;
		font-family: var(--font-display);
		font-size: 1rem;
		color: var(--neon-cyan);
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

	.portal-subbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
		padding: 10px 18px;
		border-bottom: 1px solid rgba(0, 240, 255, 0.15);
	}

	.sub-desc {
		margin: 0;
		font-size: 0.76rem;
		color: #93bed1;
	}

	.new-builder-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 7px 12px;
		border-radius: 7px;
		border: 1px solid rgba(0, 255, 157, 0.65);
		background: rgba(0, 255, 157, 0.15);
		color: #a9ffdc;
		font-family: var(--font-mono);
		font-size: 0.76rem;
		cursor: pointer;
	}

	.status-banner {
		margin: 10px 18px 0;
		padding: 8px 12px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.45);
		background: rgba(0, 240, 255, 0.12);
		color: #baf4ff;
		font-size: 0.76rem;
	}

	.slots-list {
		padding: 12px 16px 16px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.slot-card {
		padding: 12px 14px;
		border-radius: 10px;
		border: 1px solid rgba(0, 240, 255, 0.22);
		background: rgba(0, 18, 32, 0.72);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.slot-card.filled {
		border-color: rgba(0, 240, 255, 0.45);
		background: rgba(0, 28, 46, 0.72);
	}

	.slot-card.focused {
		border-color: #00ff9d;
		box-shadow: 0 0 18px rgba(0, 255, 157, 0.22);
	}

	.slot-id {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}

	.slot-badge {
		font-size: 0.7rem;
		padding: 2px 8px;
		border-radius: 5px;
		background: rgba(0, 240, 255, 0.18);
		border: 1px solid rgba(0, 240, 255, 0.4);
		color: var(--neon-cyan);
	}

	.slot-name {
		font-size: 0.88rem;
		color: #ffffff;
	}

	.mode-tag {
		font-size: 0.68rem;
		padding: 2px 7px;
		border-radius: 999px;
		background: rgba(168, 85, 247, 0.22);
		border: 1px solid rgba(168, 85, 247, 0.5);
		color: #e4bfff;
	}

	.obj-tag,
	.empty-label {
		font-size: 0.74rem;
		color: #88b5c9;
	}

	.slot-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.act-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 6px 10px;
		border-radius: 6px;
		border: 1px solid rgba(0, 240, 255, 0.35);
		background: rgba(0, 22, 38, 0.85);
		color: #ccefff;
		font-family: var(--font-mono);
		font-size: 0.74rem;
		cursor: pointer;
	}

	.act-btn.play {
		border-color: rgba(0, 255, 157, 0.75);
		background: rgba(0, 255, 157, 0.16);
		color: #b5ffe1;
	}

	.act-btn.edit {
		border-color: rgba(0, 240, 255, 0.7);
		background: rgba(0, 240, 255, 0.16);
		color: var(--neon-cyan);
	}

	.act-btn.tpl {
		border-color: rgba(255, 190, 60, 0.55);
		color: #ffd88a;
	}

	.act-btn.danger {
		border-color: rgba(255, 100, 100, 0.45);
		color: #ffb0b0;
	}

	.slot-mode-bar {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 2px;
		border-radius: 6px;
		background: rgba(0, 14, 28, 0.9);
		border: 1px solid rgba(0, 240, 255, 0.25);
	}

	.mode-chip {
		padding: 4px 7px;
		border-radius: 4px;
		border: 1px solid transparent;
		background: transparent;
		color: #8cc2d8;
		font-family: var(--font-mono);
		font-size: 0.66rem;
		cursor: pointer;
	}

	.mode-chip.active {
		border-color: rgba(0, 255, 157, 0.7);
		background: rgba(0, 255, 157, 0.16);
		color: #b5ffe1;
	}
</style>
