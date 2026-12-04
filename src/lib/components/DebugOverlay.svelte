<script lang="ts">
	import { onMount } from 'svelte';
	import { Bug, X } from 'lucide-svelte';
	import { appState } from '$lib/stores/appState.svelte';

	let open = $state(false);

	onMount(() => {
		if (!appState.debugEnabled) return;
		const onErr = (e: ErrorEvent) => {
			appState.pushDebugLog(`ERR: ${e.message} @ ${e.filename}:${e.lineno}`);
		};
		const onRej = (e: PromiseRejectionEvent) => {
			appState.pushDebugLog(`PROMISE: ${String(e.reason)}`);
		};
		window.addEventListener('error', onErr);
		window.addEventListener('unhandledrejection', onRej);
		appState.pushDebugLog(`UA: ${navigator.userAgent.slice(0, 72)}`);
		return () => {
			window.removeEventListener('error', onErr);
			window.removeEventListener('unhandledrejection', onRej);
		};
	});
</script>

{#if appState.debugEnabled}
	<div class="debug-wrap">
		<button type="button" class="debug-pill" onclick={() => (open = !open)}>
			<Bug size={13} />
			<span>{appState.telemetry.fps} FPS · {appState.telemetry.drawCalls} DC · DPR {appState.telemetry.dpr}</span>
		</button>

		{#if open}
			<div class="debug-drawer">
				<header>
					<strong>?debug=1 Telemetry</strong>
					<button type="button" onclick={() => (open = false)} aria-label="Close">
						<X size={14} />
					</button>
				</header>
				<div class="stats-grid">
					<span>Frame: {appState.telemetry.frameMs} ms</span>
					<span>Textures: {appState.telemetry.textures}</span>
					<span>Quality: {appState.quality}</span>
					<span>GPU: {appState.telemetry.rendererInfo}</span>
				</div>
				<div class="logs-box">
					{#if appState.debugLogs.length === 0}
						<p>No runtime errors recorded.</p>
					{:else}
						{#each appState.debugLogs as line}
							<p>{line}</p>
						{/each}
					{/if}
				</div>
			</div>
		{/if}
	</div>
{/if}

<style>
	.debug-wrap {
		position: fixed;
		left: 10px;
		top: 62px;
		z-index: 950;
		font-family: var(--font-mono);
	}

	.debug-pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 10px;
		border-radius: 999px;
		background: rgba(20, 4, 8, 0.9);
		border: 1px solid #ff5a79;
		color: #ffb8c6;
		font-size: 0.7rem;
		cursor: pointer;
	}

	.debug-drawer {
		margin-top: 6px;
		width: min(340px, 92vw);
		background: rgba(8, 8, 12, 0.96);
		border: 1px solid #ff5a79;
		border-radius: 8px;
		padding: 10px;
		color: #ffdce3;
		font-size: 0.72rem;
	}

	.debug-drawer header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin-bottom: 6px;
	}

	.debug-drawer header button {
		background: transparent;
		border: none;
		color: #fff;
		cursor: pointer;
	}

	.stats-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 4px;
		padding-bottom: 6px;
		border-bottom: 1px solid rgba(255, 90, 121, 0.3);
	}

	.logs-box {
		max-height: 150px;
		overflow-y: auto;
		margin-top: 6px;
	}

	.logs-box p {
		margin: 3px 0;
		word-break: break-word;
	}
</style>
