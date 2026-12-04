import * as THREE from 'three';

export interface WebGLProbeResult {
	supported: boolean;
	webgl2: boolean;
	softwareRenderer: boolean;
	rendererInfo: string;
	reason: string | null;
}

export interface SafeRendererOptions {
	antialias: boolean;
	onContextLost?: () => void;
	onContextRestored?: () => void;
}

export type WebGLTier = 'high-performance' | 'default' | 'low-power-fallback';

export interface SafeRendererResult {
	renderer: THREE.WebGLRenderer;
	rendererLabel: string;
	tierUsed: WebGLTier;
	disposeContextListeners: () => void;
}

const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|software|basic render|microsoft basic/i;

function readRendererString(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
	try {
		const dbg = gl.getExtension('WEBGL_debug_renderer_info');
		if (dbg) {
			const unmasked = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
			if (unmasked) return String(unmasked);
		}
		const fallback = gl.getParameter(gl.RENDERER);
		return fallback ? String(fallback) : 'WebGL2';
	} catch {
		return 'WebGL2';
	}
}

function releaseProbeContext(gl: WebGLRenderingContext | WebGL2RenderingContext | RenderingContext | null) {
	if (!gl || typeof (gl as WebGLRenderingContext).getExtension !== 'function') return;
	try {
		const loseExt = (gl as WebGLRenderingContext).getExtension('WEBGL_lose_context');
		loseExt?.loseContext();
	} catch {
		// Ignore cleanup errors
	}
}

/**
 * Probes WebGL2 support using permissive attributes and immediately frees
 * the temporary probe context via WEBGL_lose_context to avoid leaking contexts.
 */
export function probeWebGL(): WebGLProbeResult {
	if (typeof window === 'undefined' || typeof document === 'undefined') {
		return {
			supported: false,
			webgl2: false,
			softwareRenderer: false,
			rendererInfo: '',
			reason: 'No browser environment'
		};
	}

	try {
		const canvas = document.createElement('canvas');
		const gl2 = canvas.getContext('webgl2', {
			failIfMajorPerformanceCaveat: false
		}) as WebGL2RenderingContext | null;

		if (gl2) {
			const rendererInfo = readRendererString(gl2);
			const softwareRenderer = SOFTWARE_RENDERER_RE.test(rendererInfo);
			releaseProbeContext(gl2);
			return {
				supported: true,
				webgl2: true,
				softwareRenderer,
				rendererInfo: rendererInfo.slice(0, 48),
				reason: null
			};
		}

		const gl1 =
			canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ||
			canvas.getContext('experimental-webgl');

		if (gl1) {
			releaseProbeContext(gl1);
			return {
				supported: false,
				webgl2: false,
				softwareRenderer: false,
				rendererInfo: '',
				reason: 'WebGL2 unavailable (only WebGL1 detected; Three.js requires WebGL2)'
			};
		}

		return {
			supported: false,
			webgl2: false,
			softwareRenderer: false,
			rendererInfo: '',
			reason: 'WebGL2 context could not be created (check browser Hardware Acceleration / GPU process)'
		};
	} catch (err) {
		return {
			supported: false,
			webgl2: false,
			softwareRenderer: false,
			rendererInfo: '',
			reason: err instanceof Error ? err.message : String(err)
		};
	}
}

/**
 * Creates a Three.js WebGLRenderer with a 3-tier fallback chain for hybrid-GPU
 * or constrained laptops, plus webglcontextlost / webglcontextrestored handlers.
 */
export function createSafeWebGLRenderer(opts: SafeRendererOptions): SafeRendererResult {
	const attempts: Array<{ tier: WebGLTier; params: THREE.WebGLRendererParameters }> = [
		{
			tier: 'high-performance',
			params: { antialias: opts.antialias, powerPreference: 'high-performance' }
		},
		{
			tier: 'default',
			params: { antialias: false, powerPreference: 'default' }
		},
		{
			tier: 'low-power-fallback',
			params: {
				antialias: false,
				powerPreference: 'low-power',
				failIfMajorPerformanceCaveat: false
			}
		}
	];

	let renderer: THREE.WebGLRenderer | null = null;
	let tierUsed: WebGLTier = 'high-performance';
	let lastError: unknown = new Error('WebGL2 initialization failed');

	for (const attempt of attempts) {
		try {
			renderer = new THREE.WebGLRenderer(attempt.params);
			tierUsed = attempt.tier;
			break;
		} catch (err) {
			lastError = err;
		}
	}

	if (!renderer) {
		throw lastError;
	}

	const gl = renderer.getContext();
	const rendererLabel = readRendererString(gl).slice(0, 42);

	const onLost = (ev: Event) => {
		ev.preventDefault();
		opts.onContextLost?.();
	};
	const onRestored = () => {
		opts.onContextRestored?.();
	};

	const dom = renderer.domElement;
	dom.addEventListener('webglcontextlost', onLost, false);
	dom.addEventListener('webglcontextrestored', onRestored, false);

	return {
		renderer,
		rendererLabel,
		tierUsed,
		disposeContextListeners: () => {
			dom.removeEventListener('webglcontextlost', onLost, false);
			dom.removeEventListener('webglcontextrestored', onRestored, false);
		}
	};
}

/**
 * Disposes a Three.js WebGLRenderer and releases its underlying GPU context
 * so mode switches (3D <-> Arcade <-> 2D) never exhaust browser WebGL limits.
 */
export function disposeWebGLRenderer(renderer: THREE.WebGLRenderer): void {
	renderer.dispose();
	try {
		renderer.forceContextLoss();
	} catch {
		// Safe fallback if context was already lost
	}
}
