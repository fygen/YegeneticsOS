import type { RemotePeerState } from '../types.ts';

export const PLAYER_PORTAL_SLOTS = 5;
export const PEER_PORTAL_SLOTS = 5;

export interface PeerWorldPresence {
	mapId: string;
	mapName: string;
	mapMode: string;
	objectCount: number;
	allowGuestBuild: boolean;
}

export interface PeerPortalSlot {
	slotIndex: number;
	peerId: string;
	nickname: string;
	color: string;
	mapId: string;
	mapName: string;
	mapMode: string;
	objectCount: number;
	allowGuestBuild: boolean;
	pingMs: number;
	x: number;
	y: number;
	z: number;
	yaw: number;
}

function clamp(v: number, min: number, max: number): number {
	return min > max ? (min + max) * 0.5 : Math.max(min, Math.min(max, v));
}

export function buildPeerPortalSlots(
	peers: RemotePeerState[],
	maxSlots = PEER_PORTAL_SLOTS
): Array<PeerPortalSlot | null> {
	const deduped = new Map<string, RemotePeerState>();
	for (const p of peers) {
		if (p.scene !== 'custom' || typeof p.activeMapId !== 'string' || p.activeMapId.length === 0) {
			continue;
		}
		const prev = deduped.get(p.id);
		if (!prev || p.lastSeen >= prev.lastSeen) {
			deduped.set(p.id, p);
		}
	}

	const sorted = Array.from(deduped.values()).sort(
		(a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id)
	);

	const out: Array<PeerPortalSlot | null> = [];
	const limit = Math.max(0, Math.floor(maxSlots));
	for (let i = 0; i < limit; i++) {
		const p = sorted[i];
		if (!p || !p.activeMapId) {
			out.push(null);
			continue;
		}
		out.push({
			slotIndex: i,
			peerId: p.id,
			nickname: p.name,
			color: p.color,
			mapId: p.activeMapId,
			mapName: p.activeMapName || p.activeMapId,
			mapMode: p.activeMapMode || 'sandbox',
			objectCount: p.activeMapObjects ?? 0,
			allowGuestBuild: Boolean(p.allowGuestBuild),
			pingMs: p.pingMs ?? 0,
			x: p.x,
			y: p.y,
			z: p.z,
			yaw: p.yaw
		});
	}
	return out;
}

export function computeSpawnBesidePeer(
	peerPose: { x: number; y: number; z: number; yaw: number },
	bounds?: { minX: number; maxX: number; minZ: number; maxZ: number },
	infinite = false
): { x: number; y: number; z: number; ry: number } {
	const rightX = Math.cos(peerPose.yaw);
	const rightZ = -Math.sin(peerPose.yaw);
	let sx = peerPose.x + rightX * 2.6;
	let sz = peerPose.z + rightZ * 2.6;

	if (!infinite && bounds) {
		sx = clamp(sx, bounds.minX + 1.5, bounds.maxX - 1.5);
		sz = clamp(sz, bounds.minZ + 1.5, bounds.maxZ - 1.5);
		if (Math.hypot(sx - peerPose.x, sz - peerPose.z) < 1.0) {
			sx = clamp(peerPose.x - rightX * 2.6, bounds.minX + 1.5, bounds.maxX - 1.5);
			sz = clamp(peerPose.z - rightZ * 2.6, bounds.minZ + 1.5, bounds.maxZ - 1.5);
		}
	}

	const ry = Math.atan2(sx - peerPose.x, sz - peerPose.z);
	return {
		x: Number(sx.toFixed(2)),
		y: Math.max(0, Number(peerPose.y.toFixed(2))),
		z: Number(sz.toFixed(2)),
		ry
	};
}

export function isSameWorldPeer(localMapId: string | null | undefined, peer: RemotePeerState): boolean {
	return peer.scene === 'custom' && (!peer.activeMapId || !localMapId || peer.activeMapId === localMapId);
}

export function shouldRespondToMapSync(opts: {
	isHost: boolean;
	localPeerId: string;
	targetPeerId?: string;
}): boolean {
	if (opts.targetPeerId) {
		return opts.targetPeerId === opts.localPeerId;
	}
	return opts.isHost;
}
