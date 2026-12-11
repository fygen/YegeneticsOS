import type { Room } from '@trystero-p2p/core/types';
import { DEFAULT_PUBLIC_STUN_SERVERS } from './GeohashMath';

export type TrysteroPacketHandler = (fromPeerId: string, packet: Record<string, unknown>) => void;

const APP_ID = 'yegenetics-os-cv-2027';

function fnv1aHex(input: string): string {
	let h1 = 0x811c9dc5;
	let h2 = 0x9e3779b9;
	for (let i = 0; i < input.length; i++) {
		const c = input.charCodeAt(i);
		h1 ^= c;
		h1 = Math.imul(h1, 0x01000193);
		h2 ^= c + i;
		h2 = Math.imul(h2, 0x85ebca6b);
	}
	return (
		(h1 >>> 0).toString(16).padStart(8, '0') +
		(h2 >>> 0).toString(16).padStart(8, '0')
	);
}

/**
 * Resolves a privacy-preserving room ID for devices sharing the same public Wi-Fi gateway.
 * The raw IP is hashed locally with SHA-256 (or FNV fallback on plain HTTP) and never transmitted.
 */
export async function resolveAutoWifiRoomId(): Promise<{ roomId: string; ok: boolean }> {
	if (typeof window === 'undefined' || navigator.onLine === false) {
		return { roomId: '', ok: false };
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 3000);

	try {
		const res = await fetch('https://api.ipify.org?format=json', {
			signal: controller.signal,
			cache: 'no-store'
		});
		if (!res.ok) return { roomId: '', ok: false };
		const data = (await res.json()) as { ip?: string };
		const ip = (data.ip || '').trim();
		if (!ip) return { roomId: '', ok: false };

		const salted = `yg-os-wifi-v1:${ip}`;
		let hex = '';
		if (window.crypto?.subtle) {
			const buf = await window.crypto.subtle.digest(
				'SHA-256',
				new TextEncoder().encode(salted)
			);
			const bytes = new Uint8Array(buf);
			hex = Array.from(bytes.slice(0, 6))
				.map((b) => b.toString(16).padStart(2, '0'))
				.join('');
		} else {
			hex = fnv1aHex(salted).slice(0, 12);
		}
		return { roomId: `yg-wifi-${hex}`, ok: true };
	} catch {
		return { roomId: '', ok: false };
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Serverless WebRTC room transport powered by Trystero (Nostr relays for
 * 1-2s initial handshake only; actual gameplay streams peer-to-peer over LAN/ICE).
 */
export class TrysteroTransport {
	private room: Room | null = null;
	private sendPoseFn: ((data: Record<string, unknown>, target?: string | string[] | null) => void) | null = null;
	private sendEvtFn: ((data: Record<string, unknown>, target?: string | string[] | null) => void) | null = null;
	private peers = new Set<string>();
	private roomId = '';

	async connect(
		roomId: string,
		handlers: {
			onPeerJoin: (peerId: string) => void;
			onPeerLeave: (peerId: string) => void;
			onPose: TrysteroPacketHandler;
			onEvent: TrysteroPacketHandler;
			onOverflowPeer?: (peerId: string) => void;
			onIceError?: (err: unknown) => void;
		},
		opts?: {
			iceServers?: RTCIceServer[];
			maxPeers?: number;
		}
	): Promise<void> {
		this.leave();
		this.roomId = roomId;

		const { joinRoom } = await import('trystero');
		const iceServers = opts?.iceServers && opts.iceServers.length > 0
			? opts.iceServers
			: DEFAULT_PUBLIC_STUN_SERVERS;
		const maxPeers = Math.max(1, Math.min(12, opts?.maxPeers ?? 5));
		const room = joinRoom({ appId: APP_ID, rtcConfig: { iceServers } }, roomId);
		this.room = room;

		type FlatPacket = Record<string, string | number | boolean | null>;
		const poseAction = room.makeAction<FlatPacket>('pose');
		const evtAction = room.makeAction<FlatPacket>('evt');

		this.sendPoseFn = (d, t) => void poseAction.send(d as FlatPacket, t ? { target: t } : undefined);
		this.sendEvtFn = (d, t) => void evtAction.send(d as FlatPacket, t ? { target: t } : undefined);

		poseAction.onMessage((data, ctx) => {
			handlers.onPose(ctx.peerId, data as Record<string, unknown>);
		});
		evtAction.onMessage((data, ctx) => {
			handlers.onEvent(ctx.peerId, data as Record<string, unknown>);
		});

		room.onError?.((err) => {
			handlers.onIceError?.(err);
		});

		room.onPeerJoin((ctx) => {
			if (this.peers.size >= maxPeers) {
				handlers.onOverflowPeer?.(ctx.peerId);
				return;
			}
			this.peers.add(ctx.peerId);
			handlers.onPeerJoin(ctx.peerId);
		});

		room.onPeerLeave((ctx) => {
			this.peers.delete(ctx.peerId);
			handlers.onPeerLeave(ctx.peerId);
		});
	}

	getRoomId(): string {
		return this.roomId;
	}

	getConnectedPeerIds(): string[] {
		return Array.from(this.peers);
	}

	broadcastPose(packet: Record<string, unknown>): void {
		if (!this.sendPoseFn || this.peers.size === 0) return;
		try {
			this.sendPoseFn(packet);
		} catch {
			// Safe ignore
		}
	}

	broadcastEvent(packet: Record<string, unknown>, targetPeerId?: string): void {
		if (!this.sendEvtFn || (!targetPeerId && this.peers.size === 0)) return;
		try {
			this.sendEvtFn(packet, targetPeerId ?? null);
		} catch {
			// Safe ignore
		}
	}

	leave(): void {
		if (this.room) {
			try {
				void this.room.leave();
			} catch {
				// Ignore
			}
			this.room = null;
		}
		this.sendPoseFn = null;
		this.sendEvtFn = null;
		this.peers.clear();
		this.roomId = '';
	}
}
