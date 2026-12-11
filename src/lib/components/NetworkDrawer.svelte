<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Wifi, KeyRound, QrCode, Globe, X, Copy, Check, Plus, Camera, Users, Unplug } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { NEON_PLAYER_COLORS, networkManager } from '$lib/net/NetworkManager';
	import type { QrSlotSummary } from '$lib/net/OfflineQrTransport';

	let activeTab = $state<'lobby' | 'wifi' | 'room' | 'qr'>('lobby');
	let nickInput = $state(appState.netNickname);
	let roomInput = $state(appState.netRoomCode || '');
	let edgeUrlInput = $state(appState.netEdgeHubUrl || '');
	let copiedFlag = $state<string | null>(null);

	// Offline QR state (2-6 player Star-Hub)
	let qrRole = $state<'host' | 'guest'>('host');
	let qrSlots = $state<QrSlotSummary[]>(networkManager.getSnapshot().qrSlots);
	let activeHostSlotId = $state<string | null>(null);
	let guestAnswerCode = $state<string>('');
	let pasteOfferInput = $state('');
	let pasteAnswerInput = $state('');
	let qrError = $state<string | null>(null);

	// Camera scanner state
	let scannerOpen = $state(false);
	let scanTarget = $state<'guest-offer' | 'host-answer'>('guest-offer');
	let videoEl: HTMLVideoElement | undefined = $state();
	let stream: MediaStream | null = null;
	let scanRaf = 0;

	let hostCanvasEl: HTMLCanvasElement | undefined = $state();
	let guestCanvasEl: HTMLCanvasElement | undefined = $state();

	const activeHostSlot = $derived(qrSlots.find((s) => s.slotId === activeHostSlotId) ?? null);

	$effect(() => {
		const unsub = networkManager.subscribe((snap) => {
			qrSlots = snap.qrSlots;
		});
		return unsub;
	});

	$effect(() => {
		if (!appState.netDrawerOpen) {
			stopScanner();
		} else {
			nickInput = appState.netNickname;
		}
	});

	$effect(() => {
		if (activeHostSlot?.offerCode && hostCanvasEl) {
			void drawQrToCanvas(hostCanvasEl, activeHostSlot.offerCode);
		}
	});

	$effect(() => {
		if (guestAnswerCode && guestCanvasEl) {
			void drawQrToCanvas(guestCanvasEl, guestAnswerCode);
		}
	});

	onDestroy(() => {
		stopScanner();
	});

	async function drawQrToCanvas(canvas: HTMLCanvasElement, text: string) {
		try {
			const QRCode = (await import('qrcode')).default;
			await QRCode.toCanvas(canvas, text, {
				width: 210,
				margin: 1,
				color: { dark: '#00f0ff', light: '#020810' }
			});
		} catch {
			// Ignore transient canvas unmount
		}
	}

	function saveNick() {
		networkManager.setIdentity(nickInput, appState.netColor);
	}

	function pickColor(hex: string) {
		networkManager.setIdentity(nickInput, hex);
	}

	async function copyText(text: string, key: string) {
		try {
			await navigator.clipboard.writeText(text);
			copiedFlag = key;
			setTimeout(() => {
				if (copiedFlag === key) copiedFlag = null;
			}, 1800);
		} catch {
			// Fallback ignored
		}
	}

	function buildInviteLink(): string {
		if (typeof window === 'undefined') return '';
		const code = appState.netRoomCode || roomInput;
		const url = new URL(window.location.href);
		url.searchParams.set('room', code.toUpperCase());
		return url.toString();
	}

	async function handleAddQrGuest() {
		qrError = null;
		try {
			const { slotId } = await networkManager.createQrHostInvite();
			activeHostSlotId = slotId;
			pasteAnswerInput = '';
		} catch (err) {
			qrError = err instanceof Error ? err.message : String(err);
		}
	}

	async function handleApplyAnswer(rawCode: string) {
		if (!activeHostSlotId || !rawCode.trim()) return;
		qrError = null;
		try {
			await networkManager.acceptQrGuestAnswer(activeHostSlotId, rawCode.trim());
			pasteAnswerInput = '';
			stopScanner();
			appState.showToast(t('net.qrConnected', appState.lang), 2200);
		} catch (err) {
			qrError = err instanceof Error ? err.message : String(err);
		}
	}

	async function handleAcceptHostOffer(rawCode: string) {
		if (!rawCode.trim()) return;
		qrError = null;
		try {
			const res = await networkManager.acceptQrHostOffer(rawCode.trim());
			guestAnswerCode = res.answerCode;
			pasteOfferInput = '';
			stopScanner();
		} catch (err) {
			qrError = err instanceof Error ? err.message : String(err);
		}
	}

	async function startScanner(target: 'guest-offer' | 'host-answer') {
		qrError = null;
		stopScanner();
		if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
			qrError = t('net.qrCameraBlocked', appState.lang);
			return;
		}
		scanTarget = target;
		scannerOpen = true;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				video: { facingMode: { ideal: 'environment' } },
				audio: false
			});
			if (videoEl) {
				videoEl.srcObject = stream;
				await videoEl.play();
			}
			const jsQR = (await import('jsqr')).default;
			const offscreen = document.createElement('canvas');
			const ctx = offscreen.getContext('2d', { willReadFrequently: true });

			const scanTick = () => {
				if (!scannerOpen || !videoEl || !ctx) return;
				if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
					offscreen.width = videoEl.videoWidth;
					offscreen.height = videoEl.videoHeight;
					ctx.drawImage(videoEl, 0, 0, offscreen.width, offscreen.height);
					const img = ctx.getImageData(0, 0, offscreen.width, offscreen.height);
					const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
					if (code && code.data.startsWith('YG1|')) {
						if (scanTarget === 'guest-offer') {
							void handleAcceptHostOffer(code.data);
						} else {
							void handleApplyAnswer(code.data);
						}
						return;
					}
				}
				scanRaf = requestAnimationFrame(scanTick);
			};
			scanRaf = requestAnimationFrame(scanTick);
		} catch {
			stopScanner();
			qrError = t('net.qrCameraBlocked', appState.lang);
		}
	}

	function stopScanner() {
		scannerOpen = false;
		if (scanRaf) {
			cancelAnimationFrame(scanRaf);
			scanRaf = 0;
		}
		if (stream) {
			for (const tr of stream.getTracks()) tr.stop();
			stream = null;
		}
		if (videoEl) {
			videoEl.srcObject = null;
		}
	}

	function closeDrawer() {
		stopScanner();
		appState.netDrawerOpen = false;
	}

	function sceneBadge(scene: string): string {
		if (scene === '3d') return t('net.scene3d', appState.lang);
		if (scene === 'arcade') return t('net.sceneArcade', appState.lang);
		return t('net.sceneOther', appState.lang);
	}
</script>

{#if appState.netDrawerOpen}
	<div
		class="net-backdrop"
		role="presentation"
		onclick={(e) => e.target === e.currentTarget && closeDrawer()}
	>
		<div class="net-modal" role="dialog" tabindex="-1" aria-modal="true" aria-label={t('net.title', appState.lang)}>
			<header class="net-header">
				<div class="net-title-wrap">
					<Users size={18} />
					<h2>{t('net.title', appState.lang)}</h2>
				</div>
				<button type="button" class="close-btn" onclick={closeDrawer} aria-label="Close">
					<X size={18} />
				</button>
			</header>

			<!-- Player Identity & Color -->
			<section class="identity-box">
				<label class="field-label" for="yg-nick-input">{t('net.identity', appState.lang)}</label>
				<div class="identity-row">
					<input
						id="yg-nick-input"
						type="text"
						class="neon-input"
						maxlength="14"
						placeholder={t('net.nickPlaceholder', appState.lang)}
						bind:value={nickInput}
						onblur={saveNick}
						onkeydown={(e) => e.key === 'Enter' && saveNick()}
					/>
					<div class="color-dots">
						{#each NEON_PLAYER_COLORS as hex}
							<button
								type="button"
								class="color-dot"
								class:selected={appState.netColor === hex}
								style:background={hex}
								onclick={() => pickColor(hex)}
								aria-label={hex}
							></button>
						{/each}
					</div>
				</div>
			</section>

			<!-- Mode Tabs -->
			<div class="tab-bar" role="tablist">
				<button
					type="button"
					role="tab"
					aria-selected={activeTab === 'lobby'}
					class="tab-btn"
					class:active={activeTab === 'lobby'}
					onclick={() => (activeTab = 'lobby')}
				>
					<Globe size={14} />
					<span>{t('net.tabLobby', appState.lang)}</span>
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={activeTab === 'wifi'}
					class="tab-btn"
					class:active={activeTab === 'wifi'}
					onclick={() => (activeTab = 'wifi')}
				>
					<Wifi size={14} />
					<span>{t('net.tabWifi', appState.lang)}</span>
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={activeTab === 'room'}
					class="tab-btn"
					class:active={activeTab === 'room'}
					onclick={() => (activeTab = 'room')}
				>
					<KeyRound size={14} />
					<span>{t('net.tabRoom', appState.lang)}</span>
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={activeTab === 'qr'}
					class="tab-btn"
					class:active={activeTab === 'qr'}
					onclick={() => (activeTab = 'qr')}
				>
					<QrCode size={14} />
					<span>{t('net.tabQr', appState.lang)}</span>
				</button>
			</div>

			{#if activeTab === 'lobby'}
				<div class="tab-panel">
					<div class="lobby-meta-row">
						<span class="lobby-badge">{appState.netLobbyRegion.toUpperCase()}</span>
						<span class="lobby-badge transport">{appState.netTransportTag}</span>
						{#if appState.netOsmCell}
							<span class="lobby-badge osm">G7:{appState.netOsmCell}</span>
						{/if}
					</div>
					<div class="channel-grid">
						{#each [1, 2, 3, 4, 5] as ch}
							<button
								type="button"
								class="action-btn"
								class:cyan={appState.netMode === 'global-lobby' && appState.netLobbyChannel === ch}
								onclick={() => void networkManager.connectGlobalLobby(ch)}
							>
								#{ch}
							</button>
						{/each}
					</div>
					{#if appState.activeCustomMap?.osmWorld}
						<button
							type="button"
							class="action-btn cyan full"
							onclick={() => {
								const ow = appState.activeCustomMap?.osmWorld;
								if (ow) void networkManager.connectOsmGeohash(ow.lat, ow.lon);
							}}
						>
							<Globe size={14} />
							<span>{t('net.osmGeohashBtn', appState.lang)}</span>
						</button>
					{/if}
					<p class="panel-note">{t('net.lobbyDesc', appState.lang)}</p>
					<div class="edge-hub-box">
						<div class="edge-hub-head">
							<span>{t('net.edgeTitle', appState.lang)}</span>
							<span class="edge-pill" class:tripped={appState.netEdgeHubStatus === 'tripped'} class:active={appState.netEdgeHubStatus === 'active-turn'}>
								{t(`net.edgeStatus.${appState.netEdgeHubStatus}`, appState.lang)}
							</span>
						</div>
						<div class="room-row">
							<input
								type="url"
								class="neon-input"
								placeholder={t('net.edgePlaceholder', appState.lang)}
								bind:value={edgeUrlInput}
							/>
							<button
								type="button"
								class="action-btn cyan"
								onclick={() => {
									networkManager.setEdgeHubUrl(edgeUrlInput);
									appState.showToast(t(`net.edgeStatus.${appState.netEdgeHubStatus}`, appState.lang), 1800);
								}}
							>
								{t('net.edgeSave', appState.lang)}
							</button>
						</div>
						<p class="panel-note">{t('net.edgeNote', appState.lang)}</p>
					</div>
				</div>
			{:else if activeTab === 'wifi'}
				<div class="tab-panel">
					<div class="toggle-row">
						<span>{t('net.wifiAutoLabel', appState.lang)}</span>
						<button
							type="button"
							class="pill-toggle"
							class:on={appState.autoWifiEnabled}
							onclick={() => networkManager.setAutoWifiEnabled(!appState.autoWifiEnabled)}
						>
							{appState.autoWifiEnabled ? 'ON' : 'OFF'}
						</button>
					</div>
					<p class="panel-note">{t('net.wifiDesc', appState.lang)}</p>
				</div>
			{:else if activeTab === 'room'}
				<div class="tab-panel">
					<div class="room-row">
						<input
							type="text"
							class="neon-input upper"
							maxlength="8"
							placeholder={t('net.roomInput', appState.lang)}
							bind:value={roomInput}
							onkeydown={(e) => e.key === 'Enter' && void networkManager.joinRoomCode(roomInput)}
						/>
						<button type="button" class="action-btn cyan" onclick={() => void networkManager.joinRoomCode(roomInput)}>
							{t('net.join', appState.lang)}
						</button>
						<button
							type="button"
							class="action-btn amber"
							onclick={async () => {
								roomInput = await networkManager.createNewRoomCode();
							}}
						>
							{t('net.createRoom', appState.lang)}
						</button>
					</div>
					{#if appState.netRoomCode}
						<button
							type="button"
							class="action-btn full"
							onclick={() => void copyText(buildInviteLink(), 'invite')}
						>
							{#if copiedFlag === 'invite'}
								<Check size={14} />
								<span>{t('net.copied', appState.lang)}</span>
							{:else}
								<Copy size={14} />
								<span>{t('net.copyInvite', appState.lang)} ({appState.netRoomCode})</span>
							{/if}
						</button>
					{/if}
				</div>
			{:else}
				<div class="tab-panel">
					<div class="role-switch">
						<button
							type="button"
							class="role-btn"
							class:active={qrRole === 'host'}
							onclick={() => {
								qrRole = 'host';
								stopScanner();
							}}
						>
							{t('net.qrHost', appState.lang)}
						</button>
						<button
							type="button"
							class="role-btn"
							class:active={qrRole === 'guest'}
							onclick={() => {
								qrRole = 'guest';
								stopScanner();
							}}
						>
							{t('net.qrGuest', appState.lang)}
						</button>
					</div>

					{#if qrError}
						<p class="qr-err">{qrError}</p>
					{/if}

					{#if scannerOpen}
						<div class="scanner-box">
							<video bind:this={videoEl} playsinline muted class="scan-video"></video>
							<button type="button" class="action-btn" onclick={stopScanner}>
								<X size={14} /> Cancel
							</button>
						</div>
					{/if}

					{#if qrRole === 'host'}
						<button type="button" class="action-btn cyan full" onclick={handleAddQrGuest}>
							<Plus size={15} />
							<span>{t('net.qrAddPlayer', appState.lang)} ({qrSlots.length}/5)</span>
						</button>

						{#if qrSlots.length > 0}
							<div class="slot-chips">
								{#each qrSlots as slot}
									<button
										type="button"
										class="slot-chip"
										class:active={slot.slotId === activeHostSlotId}
										onclick={() => (activeHostSlotId = slot.slotId)}
									>
										{slot.slotId} · {slot.state === 'open' ? 'OK' : '...'}
									</button>
								{/each}
							</div>
						{/if}

						{#if activeHostSlot}
							<div class="qr-exchange">
								<canvas bind:this={hostCanvasEl} class="qr-canvas"></canvas>
								<div class="qr-controls">
									<button
										type="button"
										class="action-btn"
										onclick={() => void copyText(activeHostSlot.offerCode, 'offer')}
									>
										{#if copiedFlag === 'offer'}<Check size={14} />{:else}<Copy size={14} />{/if}
										<span>{t('net.qrCopyCode', appState.lang)}</span>
									</button>
									<button type="button" class="action-btn amber" onclick={() => void startScanner('host-answer')}>
										<Camera size={14} />
										<span>{t('net.qrScanAnswer', appState.lang)}</span>
									</button>
									<div class="paste-row">
										<input
											type="text"
											class="neon-input"
											placeholder={t('net.qrPasteAnswer', appState.lang)}
											bind:value={pasteAnswerInput}
										/>
										<button
											type="button"
											class="action-btn cyan"
											onclick={() => void handleApplyAnswer(pasteAnswerInput)}
										>
											{t('net.qrApply', appState.lang)}
										</button>
									</div>
								</div>
							</div>
						{/if}
					{:else}
						<button type="button" class="action-btn cyan full" onclick={() => void startScanner('guest-offer')}>
							<Camera size={15} />
							<span>{t('net.qrScanHost', appState.lang)}</span>
						</button>
						<div class="paste-row">
							<input
								type="text"
								class="neon-input"
								placeholder={t('net.qrPasteOffer', appState.lang)}
								bind:value={pasteOfferInput}
							/>
							<button
								type="button"
								class="action-btn cyan"
								onclick={() => void handleAcceptHostOffer(pasteOfferInput)}
							>
								{t('net.qrApply', appState.lang)}
							</button>
						</div>
						{#if guestAnswerCode}
							<div class="qr-exchange">
								<canvas bind:this={guestCanvasEl} class="qr-canvas"></canvas>
								<button
									type="button"
									class="action-btn"
									onclick={() => void copyText(guestAnswerCode, 'answer')}
								>
									{#if copiedFlag === 'answer'}<Check size={14} />{:else}<Copy size={14} />{/if}
									<span>{t('net.qrCopyCode', appState.lang)}</span>
								</button>
							</div>
						{/if}
					{/if}
				</div>
			{/if}

			<!-- Connected Peers List -->
			<section class="peers-section">
				<div class="peers-header">
					<span>{t('net.peersTitle', appState.lang)} ({appState.netPeerCount})</span>
					{#if appState.netMode !== 'offline'}
						<button type="button" class="disconnect-btn" onclick={() => networkManager.disconnect()}>
							<Unplug size={13} />
							<span>{t('net.disconnect', appState.lang)}</span>
						</button>
					{/if}
				</div>
				{#if appState.netPeers.length === 0}
					<p class="no-peers">{t('net.noPeers', appState.lang)}</p>
				{:else}
					<ul class="peer-list">
						{#each appState.netPeers as peer}
							<li class="peer-row">
								<span class="peer-dot" style:background={peer.color}></span>
								<strong class="peer-name">{peer.name}</strong>
								{#if peer.scene === 'custom' && peer.activeMapId}
									<span class="peer-map-tag">{peer.activeMapName || peer.activeMapId}</span>
									<button
										type="button"
										class="peer-join-btn"
										onclick={() =>
											appState.requestJoinPeerWorld({
												peerId: peer.id,
												nickname: peer.name,
												x: peer.x,
												y: peer.y,
												z: peer.z,
												yaw: peer.yaw
											})}
									>
										{t('portals.joinBeside', appState.lang)}
									</button>
								{:else}
									<span class="peer-scene">{sceneBadge(peer.scene)}</span>
								{/if}
								{#if peer.pingMs > 0}
									<span class="peer-ping">{peer.pingMs}ms</span>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		</div>
	</div>
{/if}

<style>
	.net-backdrop {
		position: fixed;
		inset: 0;
		z-index: 880;
		background: rgba(0, 0, 0, 0.78);
		backdrop-filter: blur(6px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}

	.net-modal {
		width: min(540px, 100%);
		max-height: 90dvh;
		overflow-y: auto;
		background: rgba(2, 10, 18, 0.98);
		border: 1.5px solid rgba(0, 240, 255, 0.55);
		border-radius: 14px;
		padding: 18px;
		box-shadow: 0 0 42px rgba(0, 240, 255, 0.2);
		display: flex;
		flex-direction: column;
		gap: 14px;
		color: #fff;
	}

	.net-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		border-bottom: 1px solid rgba(0, 240, 255, 0.22);
		padding-bottom: 10px;
	}

	.net-title-wrap {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--neon-cyan);
	}

	.net-title-wrap h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1rem;
		color: #fff;
	}

	.close-btn {
		width: 32px;
		height: 32px;
		border-radius: 8px;
		border: 1px solid rgba(0, 240, 255, 0.4);
		background: rgba(0, 20, 34, 0.8);
		color: #fff;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
	}

	.identity-box {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.field-label {
		font-family: var(--font-mono);
		font-size: 0.74rem;
		color: var(--neon-ice);
	}

	.identity-row {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}

	.neon-input {
		flex: 1 1 150px;
		height: 34px;
		padding: 0 10px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.45);
		background: rgba(0, 14, 24, 0.9);
		color: #fff;
		font-family: var(--font-mono);
		font-size: 0.8rem;
	}

	.neon-input.upper {
		text-transform: uppercase;
	}

	.color-dots {
		display: flex;
		gap: 6px;
	}

	.color-dot {
		width: 22px;
		height: 22px;
		border-radius: 999px;
		border: 2px solid transparent;
		cursor: pointer;
	}

	.color-dot.selected {
		border-color: #fff;
		box-shadow: 0 0 10px rgba(255, 255, 255, 0.75);
	}

	.tab-bar {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 6px;
	}

	.lobby-meta-row {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
	}

	.lobby-badge {
		padding: 3px 8px;
		border-radius: 999px;
		border: 1px solid rgba(0, 240, 255, 0.45);
		background: rgba(0, 240, 255, 0.14);
		color: #9ff7ff;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		font-weight: 700;
	}

	.lobby-badge.transport {
		border-color: rgba(0, 255, 157, 0.5);
		background: rgba(0, 255, 157, 0.14);
		color: #9effd8;
	}

	.lobby-badge.osm {
		border-color: rgba(255, 224, 130, 0.5);
		background: rgba(255, 196, 0, 0.14);
		color: #ffe082;
	}

	.channel-grid {
		display: grid;
		grid-template-columns: repeat(5, minmax(0, 1fr));
		gap: 6px;
	}

	.edge-hub-box {
		margin-top: 4px;
		padding-top: 10px;
		border-top: 1px solid rgba(0, 240, 255, 0.2);
		display: flex;
		flex-direction: column;
		gap: 7px;
	}

	.edge-hub-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: #cdeeff;
	}

	.edge-pill {
		padding: 2px 8px;
		border-radius: 999px;
		border: 1px solid rgba(0, 240, 255, 0.35);
		background: rgba(0, 24, 38, 0.8);
		color: #8ceeff;
		font-size: 0.65rem;
		font-weight: 700;
	}

	.edge-pill.active {
		border-color: rgba(0, 255, 157, 0.65);
		background: rgba(0, 255, 157, 0.16);
		color: #a3ffe0;
	}

	.edge-pill.tripped {
		border-color: rgba(255, 158, 0, 0.65);
		background: rgba(255, 158, 0, 0.16);
		color: #ffd38a;
	}

	.tab-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		padding: 8px 6px;
		border-radius: 8px;
		border: 1px solid rgba(0, 240, 255, 0.28);
		background: rgba(0, 18, 30, 0.7);
		color: var(--text-muted);
		font-family: var(--font-mono);
		font-size: 0.72rem;
		cursor: pointer;
	}

	.tab-btn.active {
		border-color: var(--neon-cyan);
		background: rgba(0, 240, 255, 0.16);
		color: #fff;
	}

	.tab-panel {
		padding: 12px;
		border-radius: 10px;
		border: 1px solid rgba(0, 240, 255, 0.25);
		background: rgba(0, 14, 24, 0.65);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.toggle-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		font-family: var(--font-mono);
		font-size: 0.8rem;
	}

	.pill-toggle {
		padding: 4px 12px;
		border-radius: 999px;
		border: 1px solid rgba(255, 158, 0, 0.6);
		background: rgba(255, 158, 0, 0.15);
		color: #ffd38a;
		font-family: var(--font-mono);
		font-size: 0.74rem;
		cursor: pointer;
	}

	.pill-toggle.on {
		border-color: var(--neon-green);
		background: rgba(0, 255, 157, 0.22);
		color: #b5ffe1;
	}

	.panel-note {
		margin: 0;
		font-size: 0.78rem;
		color: var(--text-muted);
		line-height: 1.45;
	}

	.room-row,
	.paste-row {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}

	.role-switch {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 6px;
	}

	.role-btn {
		padding: 7px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.3);
		background: rgba(0, 18, 30, 0.7);
		color: var(--text-muted);
		font-family: var(--font-mono);
		font-size: 0.73rem;
		cursor: pointer;
	}

	.role-btn.active {
		border-color: var(--neon-cyan);
		background: rgba(0, 240, 255, 0.16);
		color: #fff;
	}

	.action-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		padding: 7px 12px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.45);
		background: rgba(0, 22, 38, 0.9);
		color: #fff;
		font-family: var(--font-mono);
		font-size: 0.74rem;
		cursor: pointer;
	}

	.action-btn.cyan {
		border-color: var(--neon-cyan);
		background: rgba(0, 240, 255, 0.2);
	}

	.action-btn.amber {
		border-color: var(--neon-amber);
		background: rgba(255, 158, 0, 0.18);
		color: #ffd38a;
	}

	.action-btn.full {
		width: 100%;
	}

	.slot-chips {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}

	.slot-chip {
		padding: 4px 8px;
		border-radius: 6px;
		border: 1px solid rgba(0, 240, 255, 0.35);
		background: transparent;
		color: var(--neon-ice);
		font-family: var(--font-mono);
		font-size: 0.7rem;
		cursor: pointer;
	}

	.slot-chip.active {
		border-color: var(--neon-cyan);
		background: rgba(0, 240, 255, 0.2);
	}

	.qr-exchange {
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
		justify-content: center;
	}

	.qr-canvas {
		border-radius: 8px;
		border: 1px solid rgba(0, 240, 255, 0.55);
	}

	.qr-controls {
		flex: 1 1 200px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.scanner-box {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
	}

	.scan-video {
		width: min(260px, 100%);
		border-radius: 8px;
		border: 1.5px solid var(--neon-cyan);
		background: #000;
	}

	.qr-err {
		margin: 0;
		font-size: 0.76rem;
		color: #ffb85c;
		font-family: var(--font-mono);
	}

	.peers-section {
		border-top: 1px solid rgba(0, 240, 255, 0.22);
		padding-top: 10px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.peers-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		font-family: var(--font-mono);
		font-size: 0.76rem;
		color: var(--neon-ice);
	}

	.disconnect-btn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 4px 8px;
		border-radius: 6px;
		border: 1px solid rgba(255, 51, 85, 0.6);
		background: rgba(255, 51, 85, 0.14);
		color: #ff99ab;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		cursor: pointer;
	}

	.no-peers {
		margin: 0;
		font-size: 0.76rem;
		color: var(--text-muted);
	}

	.peer-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.peer-row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 10px;
		border-radius: 7px;
		background: rgba(0, 20, 34, 0.7);
		border: 1px solid rgba(0, 240, 255, 0.25);
		font-family: var(--font-mono);
		font-size: 0.76rem;
	}

	.peer-dot {
		width: 10px;
		height: 10px;
		border-radius: 999px;
	}

	.peer-name {
		flex: 1;
	}

	.peer-scene {
		font-size: 0.68rem;
		padding: 2px 6px;
		border-radius: 4px;
		background: rgba(0, 240, 255, 0.15);
		color: var(--neon-cyan);
	}

	.peer-ping {
		color: var(--neon-green);
		font-size: 0.72rem;
	}

	.peer-map-tag {
		font-size: 0.66rem;
		padding: 2px 6px;
		border-radius: 4px;
		background: rgba(0, 255, 157, 0.12);
		border: 1px solid rgba(0, 255, 157, 0.4);
		color: #b5ffe1;
		max-width: 110px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.peer-join-btn {
		padding: 3px 8px;
		border-radius: 5px;
		border: 1px solid rgba(0, 255, 157, 0.75);
		background: rgba(0, 255, 157, 0.18);
		color: #b5ffe1;
		font-family: var(--font-mono);
		font-size: 0.68rem;
		cursor: pointer;
	}
</style>
