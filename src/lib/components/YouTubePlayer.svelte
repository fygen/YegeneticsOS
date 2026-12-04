<script lang="ts">
	import { Play, Pause, Maximize2, Minimize2 } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';
	import { t } from '$lib/i18n';

	interface Props {
		videoId: string;
		title?: string;
		autoStart?: boolean;
	}

	let { videoId, title = 'YouTube Demo', autoStart = false }: Props = $props();

	let loaded = $state(false);
	let playing = $state(false);
	let expanded = $state(false);
	let containerEl: HTMLDivElement | undefined = $state();
	let iframeEl: HTMLIFrameElement | undefined = $state();

	$effect(() => {
		if (autoStart && !loaded) {
			loaded = true;
			playing = true;
		}
	});

	function togglePlay() {
		if (!loaded) {
			loaded = true;
			playing = true;
			return;
		}
		const cmd = playing ? 'pauseVideo' : 'playVideo';
		iframeEl?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: cmd, args: [] }), '*');
		playing = !playing;
	}

	function toggleFullscreen() {
		if (!containerEl) return;
		if (document.fullscreenElement === containerEl) {
			document.exitFullscreen?.();
			expanded = false;
			return;
		}
		const req =
			containerEl.requestFullscreen ||
			(containerEl as any).webkitRequestFullscreen ||
			(containerEl as any).mozRequestFullScreen;
		if (req) {
			Promise.resolve(req.call(containerEl))
				.then(() => {
					expanded = true;
				})
				.catch(() => {
					expanded = !expanded;
				});
		} else {
			expanded = !expanded;
		}
	}
</script>

<div bind:this={containerEl} class="yt-card" class:yt-expanded={expanded}>
	<div
		class="yt-stage"
		role="button"
		tabindex="0"
		aria-label={title}
		onclick={togglePlay}
		onkeydown={(e) => {
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault();
				togglePlay();
			}
		}}
	>
		{#if !loaded}
			<img
				class="yt-thumb"
				src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`}
				alt={title}
				loading="lazy"
			/>
			<div class="yt-overlay">
				<span class="yt-badge"><Play size={22} /></span>
				<span class="yt-prompt">{t('youtube.loadPrompt', appState.lang)}</span>
			</div>
		{:else}
			<iframe
				bind:this={iframeEl}
				src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&enablejsapi=1&playsinline=1&rel=0`}
				{title}
				allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
				allowfullscreen
			></iframe>
		{/if}
	</div>

	<div class="yt-controls">
		<span class="yt-title">{title}</span>
		<div class="yt-btns">
			<button type="button" class="yt-btn" onclick={togglePlay}>
				{#if playing}
					<Pause size={14} /> <span>{t('youtube.pause', appState.lang)}</span>
				{:else}
					<Play size={14} /> <span>{t('youtube.play', appState.lang)}</span>
				{/if}
			</button>
			<button type="button" class="yt-btn" onclick={toggleFullscreen}>
				{#if expanded}
					<Minimize2 size={14} />
				{:else}
					<Maximize2 size={14} />
				{/if}
				<span>{t('youtube.fullscreen', appState.lang)}</span>
			</button>
		</div>
	</div>
</div>

<style>
	.yt-card {
		border: 1px solid rgba(255, 158, 0, 0.65);
		border-radius: 10px;
		overflow: hidden;
		background: #020810;
		box-shadow: 0 0 22px rgba(255, 158, 0, 0.16);
	}

	.yt-expanded {
		position: fixed;
		inset: 0;
		z-index: 9999;
		border-radius: 0;
		display: flex;
		flex-direction: column;
	}

	.yt-stage {
		position: relative;
		width: 100%;
		aspect-ratio: 16 / 9;
		background: #000;
		cursor: pointer;
	}

	.yt-expanded .yt-stage {
		flex: 1;
		aspect-ratio: auto;
	}

	.yt-thumb {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
		opacity: 0.88;
	}

	.yt-overlay {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 10px;
		background: radial-gradient(circle, rgba(0, 0, 0, 0.3), rgba(0, 0, 0, 0.78));
	}

	.yt-badge {
		width: 62px;
		height: 44px;
		border-radius: 10px;
		border: 1.5px solid var(--neon-amber);
		background: rgba(255, 158, 0, 0.24);
		color: #fff;
		display: flex;
		align-items: center;
		justify-content: center;
		box-shadow: 0 0 20px rgba(255, 158, 0, 0.6);
	}

	.yt-prompt {
		font-family: var(--font-mono);
		font-size: 0.78rem;
		color: var(--neon-ice);
		letter-spacing: 0.06em;
	}

	iframe {
		width: 100%;
		height: 100%;
		border: 0;
		display: block;
	}

	.yt-controls {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 8px 12px;
		background: rgba(4, 12, 22, 0.96);
		border-top: 1px solid rgba(255, 158, 0, 0.32);
		flex-wrap: wrap;
	}

	.yt-title {
		font-family: var(--font-mono);
		font-size: 0.78rem;
		color: #ffd38a;
	}

	.yt-btns {
		display: flex;
		gap: 8px;
	}

	.yt-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		background: rgba(0, 240, 255, 0.12);
		color: var(--neon-ice);
		border: 1px solid rgba(0, 240, 255, 0.45);
		border-radius: 6px;
		padding: 5px 10px;
		font-family: var(--font-mono);
		font-size: 0.74rem;
		cursor: pointer;
		transition: 0.15s ease;
	}

	.yt-btn:hover {
		background: rgba(0, 240, 255, 0.26);
		box-shadow: 0 0 12px rgba(0, 240, 255, 0.4);
	}
</style>
