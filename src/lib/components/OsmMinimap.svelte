<script lang="ts">
	import { ZoomIn, ZoomOut, MapPin, Navigation } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';
	import { soundEngine } from '$lib/audio/SoundEngine';
	import {
		latLonToTileFloat,
		tilePixelToLatLon,
		type OsmVisualStyle
	} from '$lib/engine/osm/OsmGeoMath';

	interface Props {
		lat: number;
		lon: number;
		playerYaw: number;
		style: OsmVisualStyle;
		anomalies?: Array<{ id: string; lat: number; lon: number; liberated: boolean }>;
		expanded: boolean;
		onToggleExpand: () => void;
		onDropWaypoint: (lat: number, lon: number) => void;
		onTeleport: (lat: number, lon: number) => void;
	}

	let {
		lat,
		lon,
		playerYaw,
		style,
		anomalies = [],
		expanded,
		onToggleExpand,
		onDropWaypoint,
		onTeleport
	}: Props = $props();

	let mapZoom = $state(16);
	let pickedCoords = $state<{ lat: number; lon: number } | null>(null);

	const miniGrid = $derived.by(() => {
		const f = latLonToTileFloat(lat, lon, 16);
		const cx = Math.floor(f.tx);
		const cy = Math.floor(f.ty);
		const fx = f.tx - cx;
		const fy = f.ty - cy;
		const px = 256 + fx * 256;
		const py = 256 + fy * 256;
		const tiles: Array<{ x: number; y: number; dx: number; dy: number }> = [];
		const n = 2 ** 16;
		for (let dy = -1; dy <= 1; dy++) {
			for (let dx = -1; dx <= 1; dx++) {
				const wx = ((cx + dx) % n + n) % n;
				const wy = Math.max(0, Math.min(n - 1, cy + dy));
				tiles.push({ x: wx, y: wy, dx, dy });
			}
		}
		return { tiles, tx: 71 - px, ty: 71 - py, playerTile: f };
	});

	const bigGrid = $derived.by(() => {
		const f = latLonToTileFloat(lat, lon, mapZoom);
		const cx = Math.floor(f.tx);
		const cy = Math.floor(f.ty);
		const fx = f.tx - cx;
		const fy = f.ty - cy;
		const px = 256 + fx * 256;
		const py = 256 + fy * 256;
		const tiles: Array<{ x: number; y: number; dx: number; dy: number }> = [];
		const n = 2 ** mapZoom;
		for (let dy = -1; dy <= 1; dy++) {
			for (let dx = -1; dx <= 1; dx++) {
				const wx = ((cx + dx) % n + n) % n;
				const wy = Math.max(0, Math.min(n - 1, cy + dy));
				tiles.push({ x: wx, y: wy, dx, dy });
			}
		}
		return { f, cx, cy, tiles, tx: 190 - px, ty: 155 - py };
	});

	const miniAnomalyPins = $derived.by(() =>
		anomalies.map((a) => {
			const af = latLonToTileFloat(a.lat, a.lon, 16);
			const dxPx = (af.tx - miniGrid.playerTile.tx) * 256;
			const dyPx = (af.ty - miniGrid.playerTile.ty) * 256;
			return { ...a, xPct: 50 + (dxPx / 142) * 100, yPct: 50 + (dyPx / 142) * 100 };
		})
	);

	const bigAnomalyPins = $derived.by(() =>
		anomalies.map((a) => {
			const af = latLonToTileFloat(a.lat, a.lon, mapZoom);
			const dxPx = (af.tx - bigGrid.f.tx) * 256;
			const dyPx = (af.ty - bigGrid.f.ty) * 256;
			return { ...a, xPct: 50 + (dxPx / 380) * 100, yPct: 50 + (dyPx / 310) * 100 };
		})
	);

	function handleBigMapClick(e: MouseEvent) {
		const el = e.currentTarget as HTMLElement;
		const rect = el.getBoundingClientRect();
		const dxPx = e.clientX - (rect.left + rect.width * 0.5);
		const dyPx = e.clientY - (rect.top + rect.height * 0.5);
		const targetTx = bigGrid.f.tx + dxPx / 256;
		const targetTy = bigGrid.f.ty + dyPx / 256;
		const ll = tilePixelToLatLon(mapZoom, 0, 0, targetTx * 256, targetTy * 256, 256);
		pickedCoords = ll;
		soundEngine.playUiClick();
	}
</script>

<!-- Compact Live OpenStreetMap Top-Right Minimap -->
<button
	type="button"
	class="osm-minimap"
	class:cyber={style === 'cyber'}
	onclick={() => {
		pickedCoords = null;
		onToggleExpand();
	}}
	title={`${t('osm.mapModalTitle', appState.lang)} [M]`}
>
	<div
		class="osm-tile-sheet"
		style:transform={`translate(${miniGrid.tx.toFixed(1)}px, ${miniGrid.ty.toFixed(1)}px)`}
	>
		{#each miniGrid.tiles as tile (`m-${tile.x}-${tile.y}`)}
			<img
				src={`https://tile.openstreetmap.org/16/${tile.x}/${tile.y}.png`}
				alt=""
				class="osm-tile"
				draggable="false"
				style:left={`${(tile.dx + 1) * 256}px`}
				style:top={`${(tile.dy + 1) * 256}px`}
			/>
		{/each}
	</div>
	{#each miniAnomalyPins as ap (ap.id)}
		{#if ap.xPct >= 4 && ap.xPct <= 96 && ap.yPct >= 4 && ap.yPct <= 96}
			<span class="osm-anom-dot" class:safe={ap.liberated} style:left={`${ap.xPct}%`} style:top={`${ap.yPct}%`}></span>
		{/if}
	{/each}
	<span class="osm-player-arrow" style:transform={`translate(-50%, -50%) rotate(${-playerYaw}rad)`}>▲</span>
	<span class="osm-mini-badge">OSM [M]</span>
</button>

<!-- Expanded Interactive Real OSM Map ([M]) -->
{#if expanded}
	<div class="osm-map-overlay" role="dialog" aria-label={t('osm.mapModalTitle', appState.lang)}>
		<div class="osm-map-card">
			<div class="osm-map-head">
				<div>
					<div class="osm-map-title">
						<MapPin size={14} />
						<span>{t('osm.mapModalTitle', appState.lang)} (Z{mapZoom})</span>
					</div>
					<div class="osm-map-sub">{t('osm.minimapHint', appState.lang)}</div>
				</div>
				<div class="osm-head-btns">
					<button
						type="button"
						class="osm-sm-btn"
						onclick={() => (mapZoom = Math.min(18, mapZoom + 1))}
						aria-label="Zoom In"
					>
						<ZoomIn size={13} />
					</button>
					<button
						type="button"
						class="osm-sm-btn"
						onclick={() => (mapZoom = Math.max(14, mapZoom - 1))}
						aria-label="Zoom Out"
					>
						<ZoomOut size={13} />
					</button>
					<button type="button" class="osm-sm-btn" onclick={onToggleExpand}>×</button>
				</div>
			</div>

			<div
				class="osm-big-viewport"
				class:cyber={style === 'cyber'}
				role="button"
				tabindex="0"
				onclick={handleBigMapClick}
				onkeydown={(e) => e.key === 'Escape' && onToggleExpand()}
			>
				<div
					class="osm-tile-sheet"
					style:transform={`translate(${bigGrid.tx.toFixed(1)}px, ${bigGrid.ty.toFixed(1)}px)`}
				>
					{#each bigGrid.tiles as tile (`b-${mapZoom}-${tile.x}-${tile.y}`)}
						<img
							src={`https://tile.openstreetmap.org/${mapZoom}/${tile.x}/${tile.y}.png`}
							alt=""
							class="osm-tile"
							draggable="false"
							style:left={`${(tile.dx + 1) * 256}px`}
							style:top={`${(tile.dy + 1) * 256}px`}
						/>
					{/each}
				</div>
				{#each bigAnomalyPins as ap (ap.id)}
					{#if ap.xPct >= 2 && ap.xPct <= 98 && ap.yPct >= 2 && ap.yPct <= 98}
						<span class="osm-anom-dot big" class:safe={ap.liberated} style:left={`${ap.xPct}%`} style:top={`${ap.yPct}%`}></span>
					{/if}
				{/each}
				<span class="osm-player-arrow big" style:transform={`translate(-50%, -50%) rotate(${-playerYaw}rad)`}>▲</span>
			</div>

			{#if pickedCoords}
				<div class="osm-pick-bar">
					<span class="pick-ll">{pickedCoords.lat.toFixed(5)}, {pickedCoords.lon.toFixed(5)}</span>
					<div class="pick-actions">
						<button
							type="button"
							class="osm-act-btn cyan"
							onclick={() => pickedCoords && onDropWaypoint(pickedCoords.lat, pickedCoords.lon)}
						>
							<MapPin size={13} />
							<span>{t('osm.dropWaypoint', appState.lang)}</span>
						</button>
						<button
							type="button"
							class="osm-act-btn green"
							onclick={() => {
								if (pickedCoords) {
									onTeleport(pickedCoords.lat, pickedCoords.lon);
									onToggleExpand();
								}
							}}
						>
							<Navigation size={13} />
							<span>{t('osm.teleportHere', appState.lang)}</span>
						</button>
					</div>
				</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	.osm-minimap {
		position: absolute;
		top: 52px;
		right: 12px;
		z-index: 430;
		width: 142px;
		height: 142px;
		padding: 0;
		border-radius: 10px;
		border: 1.5px solid rgba(0, 255, 157, 0.7);
		background: #04101a;
		overflow: hidden;
		cursor: pointer;
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.65);
	}

	.osm-tile-sheet {
		position: absolute;
		left: 0;
		top: 0;
		width: 768px;
		height: 768px;
		pointer-events: none;
	}

	.osm-tile {
		position: absolute;
		width: 256px;
		height: 256px;
		display: block;
		user-select: none;
	}

	.osm-minimap.cyber .osm-tile-sheet,
	.osm-big-viewport.cyber .osm-tile-sheet {
		filter: invert(0.92) hue-rotate(180deg) saturate(1.35) contrast(1.08);
	}

	.osm-player-arrow {
		position: absolute;
		left: 50%;
		top: 50%;
		font-size: 0.9rem;
		color: #ff3366;
		text-shadow: 0 0 6px #ffffff, 0 0 10px #00f0ff;
		pointer-events: none;
		z-index: 2;
	}

	.osm-player-arrow.big {
		font-size: 1.05rem;
	}

	.osm-anom-dot {
		position: absolute;
		width: 12px;
		height: 12px;
		transform: translate(-50%, -50%);
		border-radius: 50%;
		border: 2px solid #ff3366;
		background: rgba(255, 34, 68, 0.32);
		box-shadow: 0 0 8px rgba(255, 34, 68, 0.9);
		pointer-events: none;
		z-index: 2;
	}

	.osm-anom-dot.big {
		width: 18px;
		height: 18px;
	}

	.osm-anom-dot.safe {
		border-color: #00ff9d;
		background: rgba(0, 255, 157, 0.25);
		box-shadow: 0 0 8px rgba(0, 255, 157, 0.7);
	}

	.osm-mini-badge {
		position: absolute;
		left: 4px;
		bottom: 4px;
		padding: 1px 5px;
		border-radius: 4px;
		background: rgba(2, 12, 22, 0.85);
		border: 1px solid rgba(0, 255, 157, 0.45);
		color: #b5ffe1;
		font-family: var(--font-mono);
		font-size: 0.56rem;
		z-index: 3;
	}

	.osm-map-overlay {
		position: fixed;
		inset: 0;
		z-index: 620;
		background: rgba(1, 6, 14, 0.78);
		backdrop-filter: blur(6px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 14px;
	}

	.osm-map-card {
		width: min(410px, 100%);
		padding: 12px;
		border-radius: 12px;
		border: 1px solid rgba(0, 255, 157, 0.65);
		background: rgba(3, 12, 22, 0.97);
		box-shadow: 0 18px 48px rgba(0, 0, 0, 0.86);
		display: flex;
		flex-direction: column;
		gap: 9px;
		font-family: var(--font-mono);
		color: #e6f9ff;
	}

	.osm-map-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.osm-map-title {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 0.8rem;
		font-weight: 700;
		color: #00ff9d;
	}

	.osm-map-sub {
		font-size: 0.66rem;
		color: #8ab8ce;
	}

	.osm-head-btns {
		display: flex;
		align-items: center;
		gap: 4px;
	}

	.osm-sm-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 26px;
		height: 26px;
		border-radius: 6px;
		border: 1px solid rgba(0, 240, 255, 0.4);
		background: rgba(0, 20, 36, 0.85);
		color: #cdefff;
		cursor: pointer;
	}

	.osm-big-viewport {
		position: relative;
		width: 380px;
		max-width: 100%;
		height: 310px;
		margin: 0 auto;
		border-radius: 9px;
		border: 1px solid rgba(0, 240, 255, 0.45);
		overflow: hidden;
		cursor: crosshair;
		background: #04101a;
	}

	.osm-pick-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
		padding-top: 4px;
	}

	.pick-ll {
		font-size: 0.7rem;
		color: #ffe600;
	}

	.pick-actions {
		display: flex;
		gap: 6px;
	}

	.osm-act-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 5px 10px;
		border-radius: 6px;
		border: 1px solid;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		cursor: pointer;
	}

	.osm-act-btn.cyan {
		border-color: rgba(0, 240, 255, 0.65);
		background: rgba(0, 240, 255, 0.16);
		color: var(--neon-cyan);
	}

	.osm-act-btn.green {
		border-color: rgba(0, 255, 157, 0.75);
		background: rgba(0, 255, 157, 0.18);
		color: #b5ffe1;
	}

	@media (max-width: 640px) {
		.osm-minimap {
			width: 112px;
			height: 112px;
			top: 50px;
			right: 8px;
		}
	}
</style>
