import { DEFAULT_PUBLIC_STUN_SERVERS, type LobbyRegion } from './GeohashMath.ts';

export const EDGE_HUB_TIMEOUT_MS = 1500;
export const EDGE_HUB_CIRCUIT_COOLDOWN_MS = 15 * 60 * 1000;
export const EDGE_HUB_STORAGE_KEY = 'yg_edge_hub_url';

export type EdgeHubStatus = 'unconfigured' | 'standby' | 'active-turn' | 'tripped';

export interface EdgeHubState {
	status: EdgeHubStatus;
	baseUrl: string;
	trippedUntilMs: number;
	lastReason: string | null;
}

export interface EdgeTurnResponse {
	iceServers: RTCIceServer[];
	ttlSec: number;
}

export interface EdgeMatchmakeResponse {
	channel: number;
	roomId: string;
	activeCount?: number;
}

function normalizeWorkerUrl(rawUrl: string): string {
	const clean = rawUrl.trim().replace(/\/+$/, '');
	if (!clean) return '';
	if (clean.startsWith('https://')) return clean;
	if (clean.startsWith('http://localhost') || clean.startsWith('http://127.0.0.1')) return clean;
	return '';
}

function detectInitialEdgeHubUrl(): string {
	if (typeof window !== 'undefined' && window.localStorage) {
		const stored = window.localStorage.getItem(EDGE_HUB_STORAGE_KEY) || '';
		const norm = normalizeWorkerUrl(stored);
		if (norm) return norm;
	}
	try {
		const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.PUBLIC_EDGE_HUB_URL;
		if (typeof envUrl === 'string') return normalizeWorkerUrl(envUrl);
	} catch {
		// Node test context without Vite env
	}
	return '';
}

export class EdgeHubClient {
	private baseUrl = '';
	private trippedUntilMs = 0;
	private lastReason: string | null = null;
	private cachedTurnServers: RTCIceServer[] | null = null;
	private cachedTurnUntilMs = 0;
	private fetchImpl: typeof fetch;
	private nowImpl: () => number;

	constructor(opts?: { fetchImpl?: typeof fetch; nowImpl?: () => number; initialUrl?: string }) {
		this.fetchImpl = opts?.fetchImpl ?? ((...args) => fetch(...args));
		this.nowImpl = opts?.nowImpl ?? (() => Date.now());
		this.baseUrl = opts?.initialUrl !== undefined ? normalizeWorkerUrl(opts.initialUrl) : detectInitialEdgeHubUrl();
	}

	configureUrl(rawUrl: string): void {
		const next = normalizeWorkerUrl(rawUrl);
		if (next !== this.baseUrl) {
			this.trippedUntilMs = 0;
			this.lastReason = null;
			this.cachedTurnServers = null;
			this.cachedTurnUntilMs = 0;
		}
		this.baseUrl = next;
		if (typeof window !== 'undefined' && window.localStorage) {
			if (next) window.localStorage.setItem(EDGE_HUB_STORAGE_KEY, next);
			else window.localStorage.removeItem(EDGE_HUB_STORAGE_KEY);
		}
	}

	resetCircuit(): void {
		this.trippedUntilMs = 0;
		this.lastReason = null;
	}

	isAvailable(): boolean {
		return Boolean(this.baseUrl) && this.nowImpl() >= this.trippedUntilMs;
	}

	getState(): EdgeHubState {
		const now = this.nowImpl();
		let status: EdgeHubStatus;
		if (!this.baseUrl) {
			status = 'unconfigured';
		} else if (now < this.trippedUntilMs) {
			status = 'tripped';
		} else if (this.cachedTurnServers && now < this.cachedTurnUntilMs) {
			status = 'active-turn';
		} else {
			status = 'standby';
		}
		return {
			status,
			baseUrl: this.baseUrl,
			trippedUntilMs: this.trippedUntilMs,
			lastReason: this.lastReason
		};
	}

	private tripCircuit(reason: string): void {
		this.trippedUntilMs = this.nowImpl() + EDGE_HUB_CIRCUIT_COOLDOWN_MS;
		this.lastReason = reason;
		this.cachedTurnServers = null;
		this.cachedTurnUntilMs = 0;
	}

	private async postJson<T>(path: string, body: Record<string, unknown>): Promise<T | null> {
		if (!this.isAvailable()) return null;
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), EDGE_HUB_TIMEOUT_MS);
		try {
			const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body),
				signal: controller.signal
			});
			if (res.status === 429) {
				this.tripCircuit('quota-429');
				return null;
			}
			if (res.status >= 500 || !res.ok) {
				this.tripCircuit(`http-${res.status}`);
				return null;
			}
			return (await res.json()) as T;
		} catch (err) {
			const msg = err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'network-error';
			this.tripCircuit(msg);
			return null;
		} finally {
			clearTimeout(timer);
		}
	}

	/**
	 * Lazily requests ephemeral 4.5G/CGNAT TURN credentials only when public STUN fails.
	 */
	async requestTurnCredentials(): Promise<RTCIceServer[] | null> {
		const now = this.nowImpl();
		if (this.cachedTurnServers && now + 30_000 < this.cachedTurnUntilMs) {
			return this.cachedTurnServers;
		}
		const payload = await this.postJson<EdgeTurnResponse>('/turn-credentials', { client: 'cvauto' });
		if (!payload || !Array.isArray(payload.iceServers)) return null;
		const validTurn = payload.iceServers.filter(
			(s) => s && (typeof s.urls === 'string' || (Array.isArray(s.urls) && s.urls.length > 0))
		);
		if (validTurn.length === 0) return null;

		const ttlSec = Math.min(3600, Math.max(60, Number(payload.ttlSec) || 3600));
		const merged: RTCIceServer[] = [...DEFAULT_PUBLIC_STUN_SERVERS, ...validTurn];
		this.cachedTurnServers = merged;
		this.cachedTurnUntilMs = this.nowImpl() + ttlSec * 1000;
		return merged;
	}

	/**
	 * Lazily requests a free regional lobby channel only after 2+ full-room cascade hops.
	 */
	async requestMatchmake(region: LobbyRegion, currentChannel: number): Promise<EdgeMatchmakeResponse | null> {
		const payload = await this.postJson<EdgeMatchmakeResponse>('/matchmake', {
			region,
			currentChannel
		});
		if (!payload) return null;
		const ch = Math.max(1, Math.min(99, Math.floor(Number(payload.channel) || 0)));
		if (!ch || !payload.roomId) return null;
		return {
			channel: ch,
			roomId: String(payload.roomId),
			activeCount: typeof payload.activeCount === 'number' ? payload.activeCount : undefined
		};
	}
}

export const edgeHubClient = new EdgeHubClient();
