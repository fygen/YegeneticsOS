<script lang="ts">
	import { Globe, Search, LocateFixed, Compass, Sun, Moon, Users, LogIn, X } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { soundEngine } from '$lib/audio/SoundEngine';
	import { osmDataClient, type OsmSearchResult } from '$lib/engine/osm/OsmDataClient';
	import { OSM_PRESET_LOCATIONS, type OsmVisualStyle } from '$lib/engine/osm/OsmGeoMath';

	let searchQuery = $state('');
	let searching = $state(false);
	let searchResults = $state<OsmSearchResult[]>([]);
	let searchError = $state<string | null>(null);
	let gpsLoading = $state(false);

	let latInput = $state(String(OSM_PRESET_LOCATIONS[0].lat));
	let lonInput = $state(String(OSM_PRESET_LOCATIONS[0].lon));
	let labelInput = $state(appState.lang === 'tr' ? OSM_PRESET_LOCATIONS[0].labelTr : OSM_PRESET_LOCATIONS[0].labelEn);
	let visualStyle = $state<OsmVisualStyle>('cyber');

	const osmFriends = $derived(
		appState.netPeers.filter((p) => p.scene === 'custom' && p.activeMapId?.startsWith('osm:'))
	);

	function close() {
		soundEngine.playUiClick();
		appState.osmModalOpen = false;
	}

	async function runSearch() {
		const q = searchQuery.trim();
		if (q.length < 2) return;
		soundEngine.playUiClick();
		searching = true;
		searchError = null;
		const res = await osmDataClient.searchOsmLocations(q);
		searching = false;
		searchResults = res;
		if (res.length === 0) {
			searchError = t('osm.noResults', appState.lang);
		}
	}

	async function detectGps() {
		soundEngine.playUiClick();
		gpsLoading = true;
		searchError = null;
		const res = await osmDataClient.detectBrowserLocation();
		gpsLoading = false;
		if (res.ok && typeof res.lat === 'number' && typeof res.lon === 'number') {
			latInput = res.lat.toFixed(5);
			lonInput = res.lon.toFixed(5);
			labelInput = t('osm.myGpsLabel', appState.lang);
			launchSelected();
		} else {
			searchError = res.error || t('osm.gpsFailed', appState.lang);
		}
	}

	function pickPreset(lat: number, lon: number, label: string) {
		soundEngine.playUiClick();
		latInput = lat.toFixed(5);
		lonInput = lon.toFixed(5);
		labelInput = label;
		appState.openOsmWorld({ lat, lon, label, style: visualStyle });
	}

	function pickSearchResult(item: OsmSearchResult) {
		soundEngine.playUiClick();
		latInput = item.lat.toFixed(5);
		lonInput = item.lon.toFixed(5);
		labelInput = item.label;
		appState.openOsmWorld({ lat: item.lat, lon: item.lon, label: item.label, style: visualStyle });
	}

	function launchSelected() {
		const lat = Number(latInput);
		const lon = Number(lonInput);
		if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -85 || lat > 85 || lon < -180 || lon > 180) {
			searchError = t('osm.invalidCoords', appState.lang);
			return;
		}
		soundEngine.playUiClick();
		appState.openOsmWorld({
			lat,
			lon,
			label: labelInput.trim() || `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
			style: visualStyle
		});
	}
</script>

{#if appState.osmModalOpen}
	<div class="osm-backdrop" role="dialog" aria-modal="true" aria-label={t('osm.title', appState.lang)}>
		<div class="osm-panel">
			<header class="osm-header">
				<div class="osm-title-row">
					<Globe size={18} />
					<span>{t('osm.title', appState.lang)}</span>
				</div>
				<button type="button" class="close-btn" onclick={close} aria-label="Close">
					<X size={16} />
				</button>
			</header>

			<div class="osm-body">
				<p class="osm-desc">{t('osm.subtitle', appState.lang)}</p>

				<!-- Visual Style Toggle -->
				<div class="style-row">
					<span class="field-lbl">{t('osm.styleLabel', appState.lang)}:</span>
					<div class="style-chips">
						<button
							type="button"
							class="style-chip"
							class:active={visualStyle === 'cyber'}
							onclick={() => {
								soundEngine.playUiClick();
								visualStyle = 'cyber';
							}}
						>
							<Moon size={13} />
							<span>{t('osm.styleCyber', appState.lang)}</span>
						</button>
						<button
							type="button"
							class="style-chip day"
							class:active={visualStyle === 'daylight'}
							onclick={() => {
								soundEngine.playUiClick();
								visualStyle = 'daylight';
							}}
						>
							<Sun size={13} />
							<span>{t('osm.styleDaylight', appState.lang)}</span>
						</button>
					</div>
				</div>

				<!-- Location Search + GPS -->
				<div class="search-row">
					<input
						type="text"
						class="osm-input"
						bind:value={searchQuery}
						placeholder={t('osm.searchPlaceholder', appState.lang)}
						onkeydown={(e) => e.key === 'Enter' && void runSearch()}
					/>
					<button type="button" class="act-btn cyan" disabled={searching} onclick={() => void runSearch()}>
						<Search size={14} />
						<span>{searching ? '...' : t('osm.searchBtn', appState.lang)}</span>
					</button>
					<button type="button" class="act-btn green" disabled={gpsLoading} onclick={() => void detectGps()}>
						<LocateFixed size={14} />
						<span>{gpsLoading ? '...' : t('osm.gpsBtn', appState.lang)}</span>
					</button>
				</div>

				{#if searchError}
					<div class="err-banner">{searchError}</div>
				{/if}

				{#if searchResults.length > 0}
					<div class="results-list">
						{#each searchResults as item (`${item.lat},${item.lon},${item.label}`)}
							<button type="button" class="result-item" onclick={() => pickSearchResult(item)}>
								<div class="res-main">
									<strong>{item.label}</strong>
									{#if item.subtitle}
										<small>{item.subtitle}</small>
									{/if}
								</div>
								<span class="res-coords">{item.lat.toFixed(4)}, {item.lon.toFixed(4)}</span>
							</button>
						{/each}
					</div>
				{/if}

				<!-- Quick Cities Grid -->
				<div class="section-lbl">{t('osm.presetsTitle', appState.lang)}</div>
				<div class="preset-grid">
					{#each OSM_PRESET_LOCATIONS as city (city.id)}
						{@const cityLabel = appState.lang === 'tr' ? city.labelTr : city.labelEn}
						{@const cityNote = appState.lang === 'tr' ? city.noteTr : city.noteEn}
						<button type="button" class="preset-card" onclick={() => pickPreset(city.lat, city.lon, cityLabel)}>
							<div class="preset-top">
								<strong>{cityLabel}</strong>
								<span>{city.lat.toFixed(3)}, {city.lon.toFixed(3)}</span>
							</div>
							<p>{cityNote}</p>
						</button>
					{/each}
				</div>

				<!-- Direct Lat / Lon Coordinates Launch -->
				<div class="section-lbl">{t('osm.manualCoords', appState.lang)}</div>
				<div class="manual-row">
					<input type="text" class="osm-input sm" bind:value={latInput} placeholder="Lat" aria-label="Latitude" />
					<input type="text" class="osm-input sm" bind:value={lonInput} placeholder="Lon" aria-label="Longitude" />
					<input type="text" class="osm-input" bind:value={labelInput} placeholder={t('osm.placeLabel', appState.lang)} aria-label="Label" />
					<button type="button" class="act-btn play" onclick={launchSelected}>
						<Compass size={14} />
						<span>{t('osm.enterWorld', appState.lang)}</span>
					</button>
				</div>

				<!-- Live OSM P2P Friends -->
				{#if osmFriends.length > 0}
					<div class="section-lbl">
						<Users size={13} />
						<span>{t('osm.liveFriends', appState.lang)} ({osmFriends.length})</span>
					</div>
					<div class="friends-list">
						{#each osmFriends as friend (friend.id)}
							<div class="friend-row">
								<span class="f-dot" style:background={friend.color}></span>
								<strong class="f-name">{friend.name}</strong>
								<span class="f-map">{friend.activeMapName || friend.activeMapId}</span>
								<button
									type="button"
									class="act-btn play"
									onclick={() => {
										soundEngine.playUiClick();
										appState.requestJoinPeerWorld({
											peerId: friend.id,
											nickname: friend.name,
											x: friend.x,
											y: friend.y,
											z: friend.z,
											yaw: friend.yaw
										});
									}}
								>
									<LogIn size={13} />
									<span>{t('portals.joinBeside', appState.lang)}</span>
								</button>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}

<style>
	.osm-backdrop {
		position: fixed;
		inset: 0;
		z-index: 945;
		background: rgba(1, 7, 15, 0.8);
		backdrop-filter: blur(8px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}

	.osm-panel {
		width: min(860px, 100%);
		max-height: 92vh;
		display: flex;
		flex-direction: column;
		background: rgba(3, 14, 24, 0.98);
		border: 1px solid rgba(0, 255, 157, 0.55);
		border-radius: 14px;
		box-shadow: 0 24px 64px rgba(0, 0, 0, 0.88), 0 0 30px rgba(0, 255, 157, 0.16);
		font-family: var(--font-mono);
		color: #e4f8ff;
		overflow: hidden;
	}

	.osm-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 13px 18px;
		background: rgba(0, 26, 36, 0.88);
		border-bottom: 1px solid rgba(0, 255, 157, 0.25);
	}

	.osm-title-row {
		display: flex;
		align-items: center;
		gap: 9px;
		font-family: var(--font-display);
		font-size: 1rem;
		color: #00ff9d;
	}

	.close-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		border-radius: 8px;
		border: 1px solid rgba(0, 255, 157, 0.35);
		background: rgba(0, 24, 34, 0.7);
		color: #b5ffe1;
		cursor: pointer;
	}

	.osm-body {
		padding: 14px 18px 18px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.osm-desc {
		margin: 0;
		font-size: 0.76rem;
		color: #93bed1;
	}

	.style-row {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}

	.field-lbl,
	.section-lbl {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		color: #7ee8ff;
		text-transform: uppercase;
	}

	.style-chips {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}

	.style-chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 11px;
		border-radius: 8px;
		border: 1px solid rgba(0, 240, 255, 0.35);
		background: rgba(0, 18, 34, 0.85);
		color: #bfefff;
		font-family: var(--font-mono);
		font-size: 0.74rem;
		cursor: pointer;
	}

	.style-chip.active {
		border-color: #00ff9d;
		background: rgba(0, 255, 157, 0.18);
		color: #b5ffe1;
	}

	.style-chip.day.active {
		border-color: #ffe600;
		background: rgba(255, 230, 0, 0.16);
		color: #fff4aa;
	}

	.search-row,
	.manual-row {
		display: flex;
		gap: 7px;
		flex-wrap: wrap;
	}

	.osm-input {
		flex: 1 1 180px;
		min-width: 0;
		padding: 8px 10px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.38);
		background: rgba(0, 12, 22, 0.9);
		color: #f0faff;
		font-family: var(--font-mono);
		font-size: 0.78rem;
	}

	.osm-input.sm {
		flex: 0 1 112px;
	}

	.act-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 7px 12px;
		border-radius: 7px;
		border: 1px solid rgba(0, 240, 255, 0.45);
		background: rgba(0, 22, 38, 0.9);
		color: #d6f4ff;
		font-family: var(--font-mono);
		font-size: 0.74rem;
		cursor: pointer;
	}

	.act-btn.green,
	.act-btn.play {
		border-color: rgba(0, 255, 157, 0.75);
		background: rgba(0, 255, 157, 0.18);
		color: #b5ffe1;
	}

	.act-btn.cyan {
		border-color: rgba(0, 240, 255, 0.75);
		background: rgba(0, 240, 255, 0.16);
		color: var(--neon-cyan);
	}

	.err-banner {
		padding: 7px 10px;
		border-radius: 7px;
		border: 1px solid rgba(255, 160, 60, 0.6);
		background: rgba(60, 30, 5, 0.55);
		color: #ffd399;
		font-size: 0.74rem;
	}

	.results-list,
	.friends-list {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.result-item,
	.friend-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 8px 11px;
		border-radius: 8px;
		border: 1px solid rgba(0, 240, 255, 0.28);
		background: rgba(0, 20, 34, 0.78);
		color: #e4f8ff;
		font-family: var(--font-mono);
		font-size: 0.74rem;
		text-align: left;
		cursor: pointer;
	}

	.result-item:hover {
		border-color: #00ff9d;
	}

	.res-main {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.res-main small {
		color: #8ab8ce;
		font-size: 0.68rem;
	}

	.res-coords {
		color: #00ff9d;
		font-size: 0.7rem;
		white-space: nowrap;
	}

	.preset-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: 8px;
	}

	.preset-card {
		padding: 9px 11px;
		border-radius: 9px;
		border: 1px solid rgba(0, 240, 255, 0.28);
		background: rgba(0, 18, 32, 0.75);
		color: #e6f8ff;
		font-family: var(--font-mono);
		text-align: left;
		cursor: pointer;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.preset-card:hover {
		border-color: #00ff9d;
		background: rgba(0, 34, 42, 0.85);
	}

	.preset-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		font-size: 0.78rem;
	}

	.preset-top span {
		font-size: 0.66rem;
		color: #00ff9d;
	}

	.preset-card p {
		margin: 0;
		font-size: 0.68rem;
		color: #88b5c9;
	}

	.f-dot {
		width: 10px;
		height: 10px;
		border-radius: 999px;
		flex-shrink: 0;
	}

	.f-name {
		flex: 1;
	}

	.f-map {
		color: #9ff7ff;
		font-size: 0.7rem;
	}
</style>
