import type {
	AdminRoomCommand,
	BotFaction,
	BotSyncPacket,
	DiscThrowEvent,
	EntitySpawnPacket,
	NetMode,
	NetStatus,
	PurgeCollapseStyle,
	PurgeSyncPacket,
	PurgeVariant,
	RemoteCommandPacket,
	RemotePeerState,
	SkillKitId,
	SpawnableEntityKind,
	SwingStyle,
	TrailSegmentPacket,
	VehicleKind,
	ViewMode,
	WorldPresetId,
	WorldRulePacket
} from '$lib/types';
import type { MapLiveOp, MapLiveOpPacket } from '$lib/engine/MapLiveSync';
import type { PeerWorldPresence } from '$lib/engine/PortalHubMath';
import { MapTransferAssembler, splitMapIntoChunks } from '$lib/engine/MapTransferCodec';
import type { WorldMapSchema } from '$lib/engine/WorldMapSchema';
import { OfflineQrTransport, type QrSlotSummary } from './OfflineQrTransport';
import { edgeHubClient, type EdgeHubState } from './EdgeHubClient';
import {
	buildGlobalLobbyRoomId,
	computeOsmGridRoomDecision,
	detectLobbyRegion,
	shouldCascadeRedirect,
	type LobbyRegion
} from './GeohashMath';
import { resolveAutoWifiRoomId, TrysteroTransport } from './TrysteroTransport';

export const NEON_PLAYER_COLORS = [
	'#00f0ff',
	'#ff9e00',
	'#ff3366',
	'#00ff9d',
	'#b44cff',
	'#ffe600'
] as const;

export interface PlayerPoseInput {
	x: number;
	y: number;
	z: number;
	yaw: number;
	pitch: number;
	crouching: boolean;
	sprinting: boolean;
	hasDisc?: boolean;
	parryActive?: boolean;
	desynced?: boolean;
	gliding?: boolean;
	vehicle?: VehicleKind;
	score?: number;
}

export interface NetworkSnapshot {
	mode: NetMode;
	status: NetStatus;
	roomLabel: string;
	roomCode: string;
	peerCount: number;
	avgPing: number;
	peers: RemotePeerState[];
	qrSlots: QrSlotSummary[];
	nickname: string;
	color: string;
	autoWifiEnabled: boolean;
	lobbyRegion: LobbyRegion;
	lobbyChannel: number;
	osmCell: string | null;
	transportTag: 'OFFLINE' | 'P2P-STUN' | 'P2P-TURN' | 'LAN-QR';
	edgeHub: EdgeHubState;
}

export type ParryEvent = { ownerId: string; ownerColor: string; px: number; py: number; pz: number };
export type HitEvent = { targetId: string; targetName: string; attackerId: string; attackerName: string };
export type ClashEvent = { x: number; y: number; z: number };

function randomToken(len: number): string {
	const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
	let out = '';
	for (let i = 0; i < len; i++) {
		out += chars[Math.floor(Math.random() * chars.length)];
	}
	return out;
}

class NetworkManager {
	private localId = '';
	private nickname = '';
	private color = NEON_PLAYER_COLORS[0] as string;
	private autoWifiEnabled = true;

	private mode: NetMode = 'offline';
	private status: NetStatus = 'idle';
	private roomLabel = '';
	private roomCode = '';
	private currentScene: ViewMode = 'portal';
	private localScore = 0;

	private trystero = new TrysteroTransport();
	private neighborTrystero = new TrysteroTransport();
	private qr = new OfflineQrTransport();
	private peers = new Map<string, RemotePeerState>();

	private lobbyRegion: LobbyRegion = detectLobbyRegion();
	private lobbyChannel = 1;
	private lobbyRedirectCount = 0;
	private osmCell: string | null = null;
	private osmNeighborRoomId: string | null = null;
	private osmLastSwitchAt = 0;
	private customIceServers: RTCIceServer[] | null = null;
	private turnEscalating = false;
	private currentTrysteroRoomId = '';
	private iceFailureListeners = new Set<(info: { roomId: string; reason: string }) => void>();
	private lobbyOverflowListeners = new Set<(info: { region: LobbyRegion; redirectCount: number }) => void>();

	private lastPoseSentAt = 0;
	private pingTimer: ReturnType<typeof setInterval> | null = null;
	private bootstrapped = false;

	private stateListeners = new Set<(snap: NetworkSnapshot) => void>();
	private throwListeners = new Set<(ev: DiscThrowEvent) => void>();
	private parryListeners = new Set<(ev: ParryEvent) => void>();
	private hitListeners = new Set<(ev: HitEvent) => void>();
	private clashListeners = new Set<(ev: ClashEvent) => void>();
	private adminListeners = new Set<(cmd: AdminRoomCommand) => void>();
	private remoteCmdListeners = new Set<(pkt: RemoteCommandPacket) => void>();
	private entitySpawnListeners = new Set<(pkt: EntitySpawnPacket) => void>();
	private ruleListeners = new Set<(pkt: WorldRulePacket) => void>();
	private botListeners = new Set<(pkt: BotSyncPacket) => void>();
	private customMapListeners = new Set<
		(ev: { fromId: string; fromName: string; map: WorldMapSchema; autoPull: boolean }) => void
	>();
	private mapOpListeners = new Set<(pkt: MapLiveOpPacket) => void>();
	private mapReqListeners = new Set<(fromId: string, targetPeerId?: string) => void>();
	private trailListeners = new Set<(pkt: TrailSegmentPacket) => void>();
	private purgeListeners = new Set<(pkt: PurgeSyncPacket) => void>();
	private mapAssembler = new MapTransferAssembler();
	private activeWorldMeta: PeerWorldPresence | null = null;

	constructor() {
		if (typeof window !== 'undefined') {
			let sid = window.sessionStorage.getItem('yg_peer_id');
			if (!sid) {
				sid = `N${randomToken(6)}`;
				window.sessionStorage.setItem('yg_peer_id', sid);
			}
			this.localId = sid;

			const storedNick = window.localStorage.getItem('yg_nick');
			this.nickname = storedNick && storedNick.trim() ? storedNick.trim().slice(0, 14) : `NODE-${sid.slice(1, 5)}`;

			const storedColor = window.localStorage.getItem('yg_color');
			this.color =
				storedColor && (NEON_PLAYER_COLORS as readonly string[]).includes(storedColor)
					? storedColor
					: NEON_PLAYER_COLORS[Math.floor(Math.random() * NEON_PLAYER_COLORS.length)];

			const autoPref = window.localStorage.getItem('yg_autowifi');
			this.autoWifiEnabled = autoPref !== 'false';
		} else {
			this.localId = 'N000000';
			this.nickname = 'NODE-0000';
		}

		this.qr.setHandlers(
			(fromId, packet) => this.handleIncomingPacket(fromId, packet),
			() => this.syncQrPeersAndEmit()
		);

		this.onIceFailure(async ({ roomId }) => {
			if (this.turnEscalating || !edgeHubClient.isAvailable() || !this.isTrysteroMode()) return;
			this.turnEscalating = true;
			try {
				const servers = await edgeHubClient.requestTurnCredentials();
				if (servers && servers.length > 0 && this.isTrysteroMode() && this.currentTrysteroRoomId === roomId) {
					this.setCustomIceServers(servers);
					await this.connectTrysteroRoom(roomId);
				}
			} finally {
				this.turnEscalating = false;
				this.emitState();
			}
		});

		this.onLobbyOverflow(async ({ region }) => {
			if (!edgeHubClient.isAvailable() || this.mode !== 'global-lobby') return;
			const mm = await edgeHubClient.requestMatchmake(region, this.lobbyChannel);
			if (mm && mm.channel !== this.lobbyChannel && this.mode === 'global-lobby') {
				await this.connectGlobalLobby(mm.channel, region);
			} else {
				this.emitState();
			}
		});
	}

	getLocalId(): string {
		return this.localId;
	}

	getNickname(): string {
		return this.nickname;
	}

	getColor(): string {
		return this.color;
	}

	isAutoWifiEnabled(): boolean {
		return this.autoWifiEnabled;
	}

	setIdentity(nickname: string, color?: string) {
		const clean = nickname.trim().slice(0, 14);
		if (clean) {
			this.nickname = clean;
			if (typeof window !== 'undefined') {
				window.localStorage.setItem('yg_nick', clean);
			}
		}
		if (color && (NEON_PLAYER_COLORS as readonly string[]).includes(color)) {
			this.color = color;
			if (typeof window !== 'undefined') {
				window.localStorage.setItem('yg_color', color);
			}
		}
		this.broadcastHello();
		this.emitState();
	}

	setAutoWifiEnabled(on: boolean) {
		this.autoWifiEnabled = on;
		if (typeof window !== 'undefined') {
			window.localStorage.setItem('yg_autowifi', String(on));
		}
		if (on && this.mode === 'offline') {
			void this.connectAutoWifi();
		} else if (!on && this.mode === 'wifi-auto') {
			this.disconnect();
		} else {
			this.emitState();
		}
	}

	setCurrentScene(scene: ViewMode) {
		if (scene !== 'custom') {
			this.activeWorldMeta = null;
		}
		if (this.currentScene === scene) return;
		this.currentScene = scene;
		this.broadcastHello();
	}

	setActiveWorldMeta(meta: PeerWorldPresence | null) {
		const prev = this.activeWorldMeta;
		const unchanged =
			prev === meta ||
			(prev !== null &&
				meta !== null &&
				prev.mapId === meta.mapId &&
				prev.mapName === meta.mapName &&
				prev.mapMode === meta.mapMode &&
				prev.objectCount === meta.objectCount &&
				prev.allowGuestBuild === meta.allowGuestBuild);
		if (unchanged) return;
		this.activeWorldMeta = meta ? { ...meta } : null;
		this.broadcastHello();
	}

	setLocalScore(score: number) {
		this.localScore = score;
	}

	subscribe(cb: (snap: NetworkSnapshot) => void): () => void {
		this.stateListeners.add(cb);
		cb(this.getSnapshot());
		return () => {
			this.stateListeners.delete(cb);
		};
	}

	onThrow(cb: (ev: DiscThrowEvent) => void): () => void {
		this.throwListeners.add(cb);
		return () => this.throwListeners.delete(cb);
	}

	onParry(cb: (ev: ParryEvent) => void): () => void {
		this.parryListeners.add(cb);
		return () => this.parryListeners.delete(cb);
	}

	onHit(cb: (ev: HitEvent) => void): () => void {
		this.hitListeners.add(cb);
		return () => this.hitListeners.delete(cb);
	}

	onClash(cb: (ev: ClashEvent) => void): () => void {
		this.clashListeners.add(cb);
		return () => this.clashListeners.delete(cb);
	}

	onAdminCommand(cb: (cmd: AdminRoomCommand) => void): () => void {
		this.adminListeners.add(cb);
		return () => this.adminListeners.delete(cb);
	}

	onRemoteCommand(cb: (pkt: RemoteCommandPacket) => void): () => void {
		this.remoteCmdListeners.add(cb);
		return () => this.remoteCmdListeners.delete(cb);
	}

	onEntitySpawn(cb: (pkt: EntitySpawnPacket) => void): () => void {
		this.entitySpawnListeners.add(cb);
		return () => this.entitySpawnListeners.delete(cb);
	}

	onWorldRule(cb: (pkt: WorldRulePacket) => void): () => void {
		this.ruleListeners.add(cb);
		return () => this.ruleListeners.delete(cb);
	}

	onBotSync(cb: (pkt: BotSyncPacket) => void): () => void {
		this.botListeners.add(cb);
		return () => this.botListeners.delete(cb);
	}

	onCustomMapReceived(
		cb: (ev: { fromId: string; fromName: string; map: WorldMapSchema; autoPull: boolean }) => void
	): () => void {
		this.customMapListeners.add(cb);
		return () => this.customMapListeners.delete(cb);
	}

	onMapOp(cb: (pkt: MapLiveOpPacket) => void): () => void {
		this.mapOpListeners.add(cb);
		return () => this.mapOpListeners.delete(cb);
	}

	onMapSyncRequest(cb: (fromId: string, targetPeerId?: string) => void): () => void {
		this.mapReqListeners.add(cb);
		return () => this.mapReqListeners.delete(cb);
	}

	onTrailSegment(cb: (pkt: TrailSegmentPacket) => void): () => void {
		this.trailListeners.add(cb);
		return () => this.trailListeners.delete(cb);
	}

	onPurgeSync(cb: (pkt: PurgeSyncPacket) => void): () => void {
		this.purgeListeners.add(cb);
		return () => this.purgeListeners.delete(cb);
	}

	onIceFailure(cb: (info: { roomId: string; reason: string }) => void): () => void {
		this.iceFailureListeners.add(cb);
		return () => this.iceFailureListeners.delete(cb);
	}

	onLobbyOverflow(cb: (info: { region: LobbyRegion; redirectCount: number }) => void): () => void {
		this.lobbyOverflowListeners.add(cb);
		return () => this.lobbyOverflowListeners.delete(cb);
	}

	setCustomIceServers(servers: RTCIceServer[] | null): void {
		this.customIceServers = servers && servers.length > 0 ? servers.slice() : null;
		this.emitState();
	}

	setEdgeHubUrl(url: string): void {
		edgeHubClient.configureUrl(url);
		if (!edgeHubClient.getState().baseUrl) {
			this.customIceServers = null;
		}
		this.emitState();
	}

	getLobbyRegion(): LobbyRegion {
		return this.lobbyRegion;
	}

	setLobbyRegion(region: LobbyRegion): void {
		this.lobbyRegion = region;
		this.emitState();
	}

	private isTrysteroMode(): boolean {
		return (
			this.mode === 'wifi-auto' ||
			this.mode === 'room-code' ||
			this.mode === 'global-lobby' ||
			this.mode === 'osm-geohash'
		);
	}

	private computeTransportTag(): 'OFFLINE' | 'P2P-STUN' | 'P2P-TURN' | 'LAN-QR' {
		if (this.mode === 'offline') return 'OFFLINE';
		if (this.mode === 'qr-host' || this.mode === 'qr-guest') return 'LAN-QR';
		const hasTurn = Boolean(
			this.customIceServers?.some((s) => {
				const u = Array.isArray(s.urls) ? s.urls.join(',') : s.urls;
				return /^turns?:/i.test(u);
			})
		);
		return hasTurn ? 'P2P-TURN' : 'P2P-STUN';
	}

	broadcastTrailSegment(pkt: Omit<TrailSegmentPacket, 'ownerId' | 'ownerName'> & { ownerId?: string; ownerName?: string }): boolean {
		if (this.mode === 'offline' || this.peers.size === 0) return false;
		this.sendPacket(
			{
				k: 'trl',
				id: this.localId,
				ti: pkt.id,
				oi: pkt.ownerId || this.localId,
				on: pkt.ownerName || this.nickname,
				cl: pkt.color,
				sc: pkt.scene,
				ax: Math.round(pkt.ax * 100) / 100,
				ay: Math.round(pkt.ay * 100) / 100,
				az: Math.round(pkt.az * 100) / 100,
				bx: Math.round(pkt.bx * 100) / 100,
				by: Math.round(pkt.by * 100) / 100,
				bz: Math.round(pkt.bz * 100) / 100,
				rl: Math.round(pkt.roll * 1000) / 1000,
				ht: Math.round(pkt.height * 100) / 100,
				ma: pkt.maxAge
			},
			false
		);
		return true;
	}

	broadcastPurgeSync(pkt: PurgeSyncPacket): boolean {
		if (this.mode === 'offline' || this.peers.size === 0) return false;
		this.sendPacket(
			{
				k: 'prg',
				id: this.localId,
				sc: pkt.sceneId,
				sd: pkt.seed,
				vr: pkt.variant,
				cs: pkt.collapseStyle,
				en: pkt.endless ? 1 : 0,
				hc: pkt.hardcore ? 1 : 0,
				st: pkt.startedAt
			},
			false
		);
		return true;
	}

	broadcastMapOp(pkt: Omit<MapLiveOpPacket, 'fromId' | 'fromName'>): boolean {
		if (this.mode === 'offline' || this.peers.size === 0) return false;
		this.sendPacket(
			{
				k: 'mop',
				id: this.localId,
				fn: this.nickname,
				mi: pkt.mapId,
				rv: pkt.rev,
				pl: JSON.stringify(pkt.payload)
			},
			false
		);
		return true;
	}

	requestActiveMapSync(targetPeerId?: string): void {
		if (this.mode === 'offline' || this.peers.size === 0) return;
		this.sendPacket(
			{
				k: 'mreq',
				id: this.localId,
				...(targetPeerId ? { to: targetPeerId } : {})
			},
			false
		);
	}

	broadcastCustomMap(map: WorldMapSchema, autoPull = false, targetPeerId?: string): boolean {
		if (this.mode === 'offline' || this.peers.size === 0) return false;
		const chunks = splitMapIntoChunks(map, this.nickname, autoPull);
		chunks.forEach((c, idx) => {
			setTimeout(() => {
				if (this.mode === 'offline') return;
				this.sendPacket(
					{
						k: 'mchunk',
						id: this.localId,
						...(targetPeerId ? { to: targetPeerId } : {}),
						fn: c.fromName,
						tx: c.txId,
						ci: c.chunkIndex,
						ct: c.totalChunks,
						mn: c.mapName,
						mm: c.mapMode,
						ap: c.autoPull ? 1 : 0,
						cs: c.checksum,
						d: c.data
					},
					false
				);
			}, idx * 14);
		});
		return true;
	}

	broadcastWorldRule(pkt: Omit<WorldRulePacket, 'fromName'>): void {
		if (this.mode === 'offline' || this.peers.size === 0) return;
		this.sendPacket(
			{
				k: 'wrule',
				id: this.localId,
				fn: this.nickname,
				sc: pkt.sceneId,
				pr: pkt.preset || '',
				pt: pkt.patch ? JSON.stringify(pkt.patch) : ''
			},
			false
		);
	}

	broadcastBotSync(pkt: Omit<BotSyncPacket, 'fromName'>): void {
		if (this.mode === 'offline' || this.peers.size === 0) return;
		this.sendPacket(
			{
				k: 'ebot',
				id: this.localId,
				fn: this.nickname,
				sc: pkt.sceneId,
				act: pkt.action,
				nm: pkt.name || '',
				fc: pkt.faction || '',
				kt: pkt.kit || '',
				im: pkt.immortal,
				at: pkt.autoTask,
				ow: pkt.ownerId || '',
				x: pkt.x,
				y: pkt.y,
				z: pkt.z,
				cl: pkt.color || ''
			},
			false
		);
	}

	broadcastRemoteCommand(target: string, rawCommand: string): void {
		if (this.mode === 'offline' || this.peers.size === 0) return;
		this.sendPacket(
			{
				k: 'rcmd',
				id: this.localId,
				fn: this.nickname,
				tg: target,
				cmd: rawCommand
			},
			false
		);
	}

	broadcastEntitySpawn(pkt: Omit<EntitySpawnPacket, 'fromName'>): void {
		if (this.mode === 'offline' || this.peers.size === 0) return;
		this.sendPacket(
			{
				k: 'espawn',
				id: this.localId,
				fn: this.nickname,
				sc: pkt.sceneId,
				act: pkt.action,
				ek: pkt.entityKind || '',
				x: typeof pkt.x === 'number' ? Math.round(pkt.x * 100) / 100 : 0,
				y: typeof pkt.y === 'number' ? Math.round(pkt.y * 100) / 100 : 0,
				z: typeof pkt.z === 'number' ? Math.round(pkt.z * 100) / 100 : 0,
				yw: typeof pkt.yaw === 'number' ? Math.round(pkt.yaw * 1000) / 1000 : 0,
				cl: pkt.color || '#00f0ff'
			},
			false
		);
	}

	broadcastAdminCommand(cmd: Omit<AdminRoomCommand, 'fromName'>): void {
		if (this.mode === 'offline' || this.peers.size === 0) return;
		this.sendPacket(
			{
				k: 'admin',
				id: this.localId,
				fn: this.nickname,
				act: cmd.action,
				tg: cmd.target,
				vl: cmd.value || '',
				am: cmd.amount ?? 0,
				ax: cmd.x ?? 0,
				ay: cmd.y ?? 1.75,
				az: cmd.z ?? 0
			},
			false
		);
	}

	getSnapshot(): NetworkSnapshot {
		const peerList = Array.from(this.peers.values());
		const pings = peerList.filter((p) => p.pingMs > 0).map((p) => p.pingMs);
		const avgPing = pings.length > 0 ? Math.round(pings.reduce((a, b) => a + b, 0) / pings.length) : 0;
		return {
			mode: this.mode,
			status: this.status,
			roomLabel: this.roomLabel,
			roomCode: this.roomCode,
			peerCount: peerList.length,
			avgPing,
			peers: peerList,
			qrSlots: this.qr.getSlotsSummary(),
			nickname: this.nickname,
			color: this.color,
			autoWifiEnabled: this.autoWifiEnabled,
			lobbyRegion: this.lobbyRegion,
			lobbyChannel: this.lobbyChannel,
			osmCell: this.osmCell,
			transportTag: this.computeTransportTag(),
			edgeHub: edgeHubClient.getState()
		};
	}

	getPeersForScene(scene: ViewMode): RemotePeerState[] {
		const out: RemotePeerState[] = [];
		for (const p of this.peers.values()) {
			if (p.scene === scene) out.push(p);
		}
		return out;
	}

	async bootstrapFromUrlOrAutoWifi(): Promise<void> {
		if (this.bootstrapped || typeof window === 'undefined') return;
		this.bootstrapped = true;

		const params = new URLSearchParams(window.location.search);
		const urlRoom = (params.get('room') || '').trim().toUpperCase();
		if (urlRoom.length >= 3 && urlRoom.length <= 12) {
			await this.joinRoomCode(urlRoom);
			return;
		}
		const urlLobbyRaw = params.get('lobby');
		if (urlLobbyRaw) {
			const parsedCh = Math.max(1, Math.min(99, Math.floor(Number(urlLobbyRaw) || 1)));
			await this.connectGlobalLobby(parsedCh);
			return;
		}
		if (this.autoWifiEnabled) {
			await this.connectAutoWifi();
		}
	}

	async connectGlobalLobby(channel = 1, region?: LobbyRegion): Promise<boolean> {
		this.teardownTransports();
		if (region) this.lobbyRegion = region;
		this.lobbyChannel = Math.max(1, Math.min(99, Math.floor(channel || 1)));
		this.lobbyRedirectCount = 0;
		this.mode = 'global-lobby';
		this.status = 'connecting';
		this.roomLabel = `${this.lobbyRegion.toUpperCase()} #${this.lobbyChannel}`;
		this.roomCode = '';
		this.emitState();

		try {
			const roomId = buildGlobalLobbyRoomId(this.lobbyRegion, this.lobbyChannel);
			await this.connectTrysteroRoom(roomId);
			this.status = 'connected';
			this.startPingLoop();
			this.emitState();
			return true;
		} catch {
			this.mode = 'offline';
			this.status = 'error';
			this.roomLabel = '';
			this.emitState();
			return false;
		}
	}

	async connectOsmGeohash(lat: number, lon: number): Promise<boolean> {
		this.teardownTransports();
		this.mode = 'osm-geohash';
		this.status = 'connecting';
		this.roomCode = '';
		this.osmCell = null;
		this.osmNeighborRoomId = null;
		this.osmLastSwitchAt = 0;
		this.updateOsmGeohashPosition(lat, lon, 0);
		this.status = 'connected';
		this.startPingLoop();
		this.emitState();
		return true;
	}

	updateOsmGeohashPosition(lat: number, lon: number, speedMs = 0): void {
		if (this.mode !== 'osm-geohash') return;
		const nowMs = Date.now();
		const decision = computeOsmGridRoomDecision({
			lat,
			lon,
			speedMs,
			currentCell: this.osmCell,
			lastSwitchAtMs: this.osmLastSwitchAt,
			nowMs
		});

		if (decision.shouldSwitch) {
			this.osmCell = decision.primaryCell;
			this.osmLastSwitchAt = nowMs;
			this.roomLabel = `OSM ${decision.primaryCell}`;
			void this.connectTrysteroRoom(decision.roomId);
			this.emitState();
		}

		if (decision.neighborRoomId !== this.osmNeighborRoomId) {
			this.osmNeighborRoomId = decision.neighborRoomId;
			if (decision.neighborRoomId) {
				void this.neighborTrystero.connect(
					decision.neighborRoomId,
					{
						onPeerJoin: () => {},
						onPeerLeave: (peerId) => {
							if (!this.trystero.getConnectedPeerIds().includes(peerId)) {
								this.peers.delete(peerId);
								this.emitState();
							}
						},
						onPose: (peerId, data) => this.handleIncomingPacket(peerId, data),
						onEvent: (peerId, data) => this.handleIncomingPacket(peerId, data)
					},
					{
						iceServers: this.customIceServers ?? undefined,
						maxPeers: 5
					}
				);
			} else {
				this.neighborTrystero.leave();
			}
		}
	}

	async connectAutoWifi(): Promise<boolean> {
		this.teardownTransports();
		this.mode = 'wifi-auto';
		this.status = 'connecting';
		this.roomLabel = 'Wi-Fi';
		this.roomCode = '';
		this.emitState();

		const resolved = await resolveAutoWifiRoomId();
		if (!resolved.ok) {
			this.mode = 'offline';
			this.status = 'idle';
			this.roomLabel = '';
			this.emitState();
			return false;
		}

		// User may have switched mode while ipify was resolving
		if (this.mode !== 'wifi-auto') return false;

		try {
			await this.connectTrysteroRoom(resolved.roomId);
			this.status = 'connected';
			this.startPingLoop();
			this.emitState();
			return true;
		} catch {
			this.mode = 'offline';
			this.status = 'error';
			this.roomLabel = '';
			this.emitState();
			return false;
		}
	}

	async joinRoomCode(rawCode: string): Promise<boolean> {
		const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
		if (code.length < 3) return false;

		this.teardownTransports();
		this.mode = 'room-code';
		this.status = 'connecting';
		this.roomCode = code;
		this.roomLabel = code;
		this.emitState();

		try {
			await this.connectTrysteroRoom(`yg-room-${code}`);
			this.status = 'connected';
			this.startPingLoop();
			this.emitState();
			return true;
		} catch {
			this.mode = 'offline';
			this.status = 'error';
			this.emitState();
			return false;
		}
	}

	async createNewRoomCode(): Promise<string> {
		const code = randomToken(4);
		await this.joinRoomCode(code);
		return code;
	}

	/**
	 * 2-6 Player Star-Hub Offline QR: Host opens a fresh invite slot.
	 */
	async createQrHostInvite(): Promise<{ slotId: string; offerCode: string }> {
		if (this.mode !== 'qr-host') {
			this.teardownTransports();
			this.mode = 'qr-host';
			this.status = 'connecting';
			this.roomLabel = 'QR-HOST';
			this.roomCode = '';
		}
		const res = await this.qr.createHostOfferSlot();
		this.startPingLoop();
		this.emitState();
		return res;
	}

	async acceptQrGuestAnswer(slotId: string, answerCode: string): Promise<void> {
		await this.qr.acceptGuestAnswer(slotId, answerCode);
		this.emitState();
	}

	async acceptQrHostOffer(offerCode: string): Promise<{ answerCode: string }> {
		this.teardownTransports();
		this.mode = 'qr-guest';
		this.status = 'connecting';
		this.roomLabel = 'QR-LAN';
		this.roomCode = '';
		this.emitState();

		const res = await this.qr.acceptHostOffer(offerCode);
		this.startPingLoop();
		this.emitState();
		return res;
	}

	removeQrSlot(slotId: string): void {
		this.qr.removeSlot(slotId);
		this.peers.delete(slotId);
		this.emitState();
	}

	disconnect(): void {
		this.teardownTransports();
		this.mode = 'offline';
		this.status = 'idle';
		this.roomLabel = '';
		this.roomCode = '';
		this.emitState();
	}

	publishPose(scene: ViewMode, pose: PlayerPoseInput): void {
		this.currentScene = scene;
		if (typeof pose.score === 'number') this.localScore = pose.score;
		if (this.mode === 'offline' || this.peers.size === 0) return;

		const now = performance.now();
		if (now - this.lastPoseSentAt < 50) return; // 20Hz throttle
		this.lastPoseSentAt = now;

		const packet: Record<string, string | number | boolean> = {
			k: 'pose',
			id: this.localId,
			n: this.nickname,
			cl: this.color,
			sc: scene,
			x: Math.round(pose.x * 100) / 100,
			y: Math.round(pose.y * 100) / 100,
			z: Math.round(pose.z * 100) / 100,
			yw: Math.round(pose.yaw * 1000) / 1000,
			pt: Math.round(pose.pitch * 1000) / 1000,
			cr: pose.crouching ? 1 : 0,
			sp: pose.sprinting ? 1 : 0,
			hd: pose.hasDisc === false ? 0 : 1,
			pa: pose.parryActive ? 1 : 0,
			dz: pose.desynced ? 1 : 0,
			gl: pose.gliding ? 1 : 0,
			vh: pose.vehicle || 'none',
			sr: this.localScore,
			...(scene === 'custom' && this.activeWorldMeta
				? {
						mid: this.activeWorldMeta.mapId,
						mnm: this.activeWorldMeta.mapName.slice(0, 28),
						mmd: this.activeWorldMeta.mapMode,
						mob: this.activeWorldMeta.objectCount,
						mgb: this.activeWorldMeta.allowGuestBuild ? 1 : 0
					}
				: {})
		};

		this.sendPacket(packet, true);
	}

	broadcastThrow(ev: Omit<DiscThrowEvent, 'ownerId' | 'ownerColor'> & { ownerColor?: string }): void {
		if (this.mode === 'offline' || this.peers.size === 0) return;
		this.sendPacket(
			{
				k: 'throw',
				id: this.localId,
				did: ev.discId,
				cl: ev.ownerColor || this.color,
				sc: ev.scene || 'arcade',
				px: Math.round(ev.px * 100) / 100,
				py: Math.round(ev.py * 100) / 100,
				pz: Math.round(ev.pz * 100) / 100,
				vx: Math.round(ev.vx * 100) / 100,
				vy: Math.round(ev.vy * 100) / 100,
				vz: Math.round(ev.vz * 100) / 100,
				sx: Math.round(ev.sx * 100) / 100,
				sy: Math.round(ev.sy * 100) / 100,
				sz: Math.round(ev.sz * 100) / 100,
				st: ev.style
			},
			false
		);
	}

	broadcastParry(px: number, py: number, pz: number): void {
		if (this.mode === 'offline' || this.peers.size === 0) return;
		this.sendPacket(
			{
				k: 'parry',
				id: this.localId,
				cl: this.color,
				px: Math.round(px * 100) / 100,
				py: Math.round(py * 100) / 100,
				pz: Math.round(pz * 100) / 100
			},
			false
		);
	}

	broadcastHit(attackerId: string, attackerName: string): void {
		if (this.mode === 'offline' || this.peers.size === 0) return;
		this.sendPacket(
			{
				k: 'hit',
				tid: this.localId,
				tn: this.nickname,
				aid: attackerId,
				an: attackerName
			},
			false
		);
	}

	broadcastClash(x: number, y: number, z: number): void {
		if (this.mode === 'offline' || this.peers.size === 0) return;
		this.sendPacket(
			{
				k: 'clash',
				x: Math.round(x * 100) / 100,
				y: Math.round(y * 100) / 100,
				z: Math.round(z * 100) / 100
			},
			false
		);
	}

	private broadcastHello(): void {
		if (this.mode === 'offline') return;
		this.sendPacket(
			{
				k: 'hello',
				id: this.localId,
				n: this.nickname,
				cl: this.color,
				sc: this.currentScene,
				sr: this.localScore,
				...(this.currentScene === 'custom' && this.activeWorldMeta
					? {
							mid: this.activeWorldMeta.mapId,
							mnm: this.activeWorldMeta.mapName.slice(0, 28),
							mmd: this.activeWorldMeta.mapMode,
							mob: this.activeWorldMeta.objectCount,
							mgb: this.activeWorldMeta.allowGuestBuild ? 1 : 0
						}
					: {})
			},
			false
		);
	}

	private sendPacket(packet: Record<string, unknown>, isPose: boolean): void {
		if (this.isTrysteroMode()) {
			if (isPose) {
				this.trystero.broadcastPose(packet);
				if (this.mode === 'osm-geohash' && this.osmNeighborRoomId) {
					this.neighborTrystero.broadcastPose(packet);
				}
			} else {
				this.trystero.broadcastEvent(packet);
				if (this.mode === 'osm-geohash' && this.osmNeighborRoomId) {
					this.neighborTrystero.broadcastEvent(packet);
				}
			}
		} else if (this.mode === 'qr-host' || this.mode === 'qr-guest') {
			this.qr.broadcast({ ...packet, from: this.localId });
		}
	}

	private async connectTrysteroRoom(roomId: string): Promise<void> {
		this.currentTrysteroRoomId = roomId;
		await this.trystero.connect(
			roomId,
			{
				onPeerJoin: (transportPeerId) => {
					if (!this.peers.has(transportPeerId)) {
						this.peers.set(transportPeerId, this.makeDefaultPeer(transportPeerId));
					}
					this.broadcastHello();
					this.emitState();
				},
				onPeerLeave: (transportPeerId) => {
					// Remove any peer mapped to this transportPeerId or direct ID
					this.peers.delete(transportPeerId);
					for (const [key, peer] of this.peers.entries()) {
						if (key === transportPeerId || peer.id === transportPeerId) {
							this.peers.delete(key);
						}
					}
					this.emitState();
				},
				onPose: (peerId, data) => this.handleIncomingPacket(peerId, data),
				onEvent: (peerId, data) => this.handleIncomingPacket(peerId, data),
				onOverflowPeer: (peerId) => {
					if (this.mode !== 'global-lobby') return;
					const peerIds = Array.from(this.peers.keys());
					if (shouldCascadeRedirect({ localId: this.localId, peerIds, maxPlayers: 6 })) {
						this.trystero.broadcastEvent(
							{ k: 'lred', id: this.localId, ch: this.lobbyChannel + 1 },
							peerId
						);
					}
				},
				onIceError: (err) => {
					const reason = err instanceof Error ? err.message : String(err ?? 'ICE error');
					for (const cb of this.iceFailureListeners) cb({ roomId, reason });
				}
			},
			{
				iceServers: this.customIceServers ?? undefined,
				maxPeers: 5
			}
		);
	}

	private handleIncomingPacket(transportPeerId: string, packet: Record<string, unknown>): void {
		const kind = packet.k;
		const senderId = typeof packet.id === 'string' && packet.id ? packet.id : transportPeerId;
		if (senderId === this.localId) return;

		if (kind === 'lred' && this.mode === 'global-lobby') {
			const nextCh = Math.max(1, Math.min(99, Math.floor(Number(packet.ch || this.lobbyChannel + 1))));
			if (nextCh !== this.lobbyChannel && this.lobbyRedirectCount < 6) {
				this.lobbyRedirectCount += 1;
				if (this.lobbyRedirectCount >= 2) {
					for (const cb of this.lobbyOverflowListeners) {
						cb({ region: this.lobbyRegion, redirectCount: this.lobbyRedirectCount });
					}
				}
				const hops = this.lobbyRedirectCount;
				this.lobbyChannel = nextCh;
				this.roomLabel = `${this.lobbyRegion.toUpperCase()} #${nextCh}`;
				this.emitState();
				void this.connectTrysteroRoom(buildGlobalLobbyRoomId(this.lobbyRegion, nextCh)).then(() => {
					this.lobbyRedirectCount = hops;
				});
			}
			return;
		}

		if (kind === 'ping') {
			const ts = Number(packet.ts || 0);
			this.sendPacket({ k: 'pong', id: this.localId, to: senderId, ts }, false);
			return;
		}
		if (kind === 'pong') {
			if (packet.to === this.localId) {
				const rtt = Math.max(1, Math.min(999, Math.round(Date.now() - Number(packet.ts || 0))));
				const existing = this.peers.get(senderId) || this.peers.get(transportPeerId);
				if (existing) {
					existing.pingMs = rtt;
					this.emitState();
				}
			}
			return;
		}

		// Clean placeholder transport key if app-level localId differs
		if (senderId !== transportPeerId && this.peers.has(transportPeerId)) {
			this.peers.delete(transportPeerId);
		}

		const now = Date.now();

		if (kind === 'hello' || kind === 'pose') {
			const existing = this.peers.get(senderId) || this.makeDefaultPeer(senderId);
			const prevMapId = existing.activeMapId;
			const prevMapName = existing.activeMapName;
			const prevMapMode = existing.activeMapMode;
			const prevGuestBuild = existing.allowGuestBuild;
			existing.id = senderId;
			if (typeof packet.n === 'string' && packet.n) existing.name = packet.n.slice(0, 14);
			if (typeof packet.cl === 'string' && packet.cl) existing.color = packet.cl;
			if (typeof packet.sc === 'string') existing.scene = packet.sc as ViewMode;
			if (typeof packet.sr === 'number') existing.score = packet.sr;
			if (existing.scene !== 'custom') {
				delete existing.activeMapId;
				delete existing.activeMapName;
				delete existing.activeMapMode;
				delete existing.activeMapObjects;
				delete existing.allowGuestBuild;
			} else if (typeof packet.mid === 'string' && packet.mid) {
				existing.activeMapId = packet.mid.slice(0, 64);
				existing.activeMapName =
					typeof packet.mnm === 'string' && packet.mnm ? packet.mnm.slice(0, 28) : existing.activeMapId;
				existing.activeMapMode = typeof packet.mmd === 'string' ? packet.mmd.slice(0, 16) : 'sandbox';
				existing.activeMapObjects = typeof packet.mob === 'number' ? packet.mob : 0;
				existing.allowGuestBuild = Boolean(packet.mgb);
			}
			if (kind === 'pose') {
				existing.x = Number(packet.x ?? existing.x);
				existing.y = Number(packet.y ?? existing.y);
				existing.z = Number(packet.z ?? existing.z);
				existing.yaw = Number(packet.yw ?? existing.yaw);
				existing.pitch = Number(packet.pt ?? existing.pitch);
				existing.crouching = Boolean(packet.cr);
				existing.sprinting = Boolean(packet.sp);
				existing.hasDisc = packet.hd !== 0 && packet.hd !== false;
				existing.parryActive = Boolean(packet.pa);
				existing.desynced = Boolean(packet.dz);
				existing.gliding = Boolean(packet.gl);
				existing.vehicle = (packet.vh as VehicleKind) || 'none';
			}
			existing.lastSeen = now;
			const isNew = !this.peers.has(senderId);
			const presenceChanged =
				prevMapId !== existing.activeMapId ||
				prevMapName !== existing.activeMapName ||
				prevMapMode !== existing.activeMapMode ||
				prevGuestBuild !== existing.allowGuestBuild;
			this.peers.set(senderId, existing);
			if (isNew || kind === 'hello' || presenceChanged) this.emitState();
			return;
		}

		if (kind === 'throw') {
			const ev: DiscThrowEvent = {
				discId: String(packet.did || `${senderId}-${now}`),
				ownerId: senderId,
				ownerColor: String(packet.cl || '#ff9e00'),
				scene: packet.sc === '3d' ? '3d' : packet.sc === 'custom' ? 'custom' : 'arcade',
				px: Number(packet.px || 0),
				py: Number(packet.py || 1.5),
				pz: Number(packet.pz || 0),
				vx: Number(packet.vx || 0),
				vy: Number(packet.vy || 0),
				vz: Number(packet.vz || 0),
				sx: Number(packet.sx || 0),
				sy: Number(packet.sy || 0),
				sz: Number(packet.sz || 0),
				style: (packet.st as SwingStyle) || 'straight'
			};
			for (const cb of this.throwListeners) cb(ev);
			return;
		}

		if (kind === 'parry') {
			const ev: ParryEvent = {
				ownerId: senderId,
				ownerColor: String(packet.cl || '#00f0ff'),
				px: Number(packet.px || 0),
				py: Number(packet.py || 1.5),
				pz: Number(packet.pz || 0)
			};
			for (const cb of this.parryListeners) cb(ev);
			return;
		}

		if (kind === 'hit') {
			const ev: HitEvent = {
				targetId: String(packet.tid || senderId),
				targetName: String(packet.tn || 'Node'),
				attackerId: String(packet.aid || ''),
				attackerName: String(packet.an || 'Node')
			};
			for (const cb of this.hitListeners) cb(ev);
			return;
		}

		if (kind === 'clash') {
			const ev: ClashEvent = {
				x: Number(packet.x || 0),
				y: Number(packet.y || 1.5),
				z: Number(packet.z || 0)
			};
			for (const cb of this.clashListeners) cb(ev);
			return;
		}

		if (kind === 'admin') {
			const cmd: AdminRoomCommand = {
				action: packet.act as AdminRoomCommand['action'],
				fromName: String(packet.fn || 'Admin'),
				target: String(packet.tg || 'all'),
				value: typeof packet.vl === 'string' && packet.vl ? packet.vl : undefined,
				amount: typeof packet.am === 'number' ? packet.am : undefined,
				x: typeof packet.ax === 'number' ? packet.ax : undefined,
				y: typeof packet.ay === 'number' ? packet.ay : undefined,
				z: typeof packet.az === 'number' ? packet.az : undefined
			};
			for (const cb of this.adminListeners) cb(cmd);
			return;
		}

		if (kind === 'rcmd') {
			const pkt: RemoteCommandPacket = {
				id: senderId,
				fromName: String(packet.fn || 'Admin'),
				target: String(packet.tg || 'all'),
				rawCommand: String(packet.cmd || '')
			};
			if (pkt.rawCommand) {
				for (const cb of this.remoteCmdListeners) cb(pkt);
			}
			return;
		}

		if (kind === 'espawn') {
			const act = packet.act === 'clear' ? 'clear' : 'spawn';
			const pkt: EntitySpawnPacket = {
				sceneId: String(packet.sc || ''),
				fromName: String(packet.fn || 'Admin'),
				action: act,
				entityKind: typeof packet.ek === 'string' && packet.ek ? (packet.ek as SpawnableEntityKind) : undefined,
				x: typeof packet.x === 'number' ? packet.x : undefined,
				y: typeof packet.y === 'number' ? packet.y : undefined,
				z: typeof packet.z === 'number' ? packet.z : undefined,
				yaw: typeof packet.yw === 'number' ? packet.yw : undefined,
				color: typeof packet.cl === 'string' && packet.cl ? packet.cl : undefined
			};
			for (const cb of this.entitySpawnListeners) cb(pkt);
			return;
		}

		if (kind === 'wrule') {
			let patch: Record<string, string | number | boolean> | undefined;
			if (typeof packet.pt === 'string' && packet.pt) {
				try {
					patch = JSON.parse(packet.pt) as Record<string, string | number | boolean>;
				} catch {
					patch = undefined;
				}
			}
			const pkt: WorldRulePacket = {
				sceneId: String(packet.sc || ''),
				fromName: String(packet.fn || 'Admin'),
				preset: typeof packet.pr === 'string' && packet.pr ? (packet.pr as WorldPresetId) : undefined,
				patch
			};
			for (const cb of this.ruleListeners) cb(pkt);
			return;
		}

		if (kind === 'ebot') {
			const act =
				packet.act === 'update' || packet.act === 'remove' || packet.act === 'clear' ? packet.act : 'spawn';
			const pkt: BotSyncPacket = {
				sceneId: String(packet.sc || ''),
				fromName: String(packet.fn || 'Admin'),
				action: act,
				name: typeof packet.nm === 'string' && packet.nm ? packet.nm : undefined,
				faction: typeof packet.fc === 'string' && packet.fc ? (packet.fc as BotFaction) : undefined,
				kit: typeof packet.kt === 'string' && packet.kt ? (packet.kt as SkillKitId) : undefined,
				immortal: typeof packet.im === 'boolean' ? packet.im : undefined,
				autoTask: typeof packet.at === 'boolean' ? packet.at : undefined,
				ownerId: typeof packet.ow === 'string' && packet.ow ? packet.ow : undefined,
				x: typeof packet.x === 'number' ? packet.x : undefined,
				y: typeof packet.y === 'number' ? packet.y : undefined,
				z: typeof packet.z === 'number' ? packet.z : undefined,
				color: typeof packet.cl === 'string' && packet.cl ? packet.cl : undefined
			};
			for (const cb of this.botListeners) cb(pkt);
			return;
		}

		if (kind === 'mchunk') {
			if (typeof packet.to === 'string' && packet.to && packet.to !== this.localId) {
				return;
			}
			const res = this.mapAssembler.pushChunk({
				txId: String(packet.tx || ''),
				fromName: String(packet.fn || 'Peer'),
				chunkIndex: Number(packet.ci ?? -1),
				totalChunks: Number(packet.ct ?? 0),
				mapName: String(packet.mn || 'Custom Map'),
				mapMode: String(packet.mm || 'sandbox'),
				autoPull: Boolean(packet.ap),
				data: String(packet.d || ''),
				checksum: String(packet.cs || '')
			});
			if (res.status === 'ready') {
				for (const cb of this.customMapListeners) {
					cb({ fromId: senderId, fromName: res.fromName, map: res.map, autoPull: res.autoPull });
				}
			}
			return;
		}

		if (kind === 'mop') {
			let payload: MapLiveOp | null = null;
			try {
				if (typeof packet.pl === 'string') payload = JSON.parse(packet.pl) as MapLiveOp;
			} catch {
				payload = null;
			}
			if (!payload) return;
			const pkt: MapLiveOpPacket = {
				mapId: String(packet.mi || ''),
				rev: Number(packet.rv || 0),
				fromId: senderId,
				fromName: String(packet.fn || 'Peer'),
				payload
			};
			for (const cb of this.mapOpListeners) cb(pkt);
			return;
		}

		if (kind === 'mreq') {
			const targetPeerId = typeof packet.to === 'string' && packet.to ? packet.to : undefined;
			for (const cb of this.mapReqListeners) cb(senderId, targetPeerId);
			return;
		}

		if (kind === 'trl') {
			const pkt: TrailSegmentPacket = {
				id: String(packet.ti || `${senderId}-${now}`),
				ownerId: String(packet.oi || senderId),
				ownerName: String(packet.on || 'Peer'),
				color: String(packet.cl || '#00f0ff'),
				scene: (packet.sc as ViewMode) || 'custom',
				ax: Number(packet.ax || 0),
				ay: Number(packet.ay || 0),
				az: Number(packet.az || 0),
				bx: Number(packet.bx || 0),
				by: Number(packet.by || 0),
				bz: Number(packet.bz || 0),
				roll: Number(packet.rl || 0),
				height: Number(packet.ht || 1.6),
				maxAge: Number(packet.ma ?? 8)
			};
			for (const cb of this.trailListeners) cb(pkt);
			return;
		}

		if (kind === 'prg') {
			const pkt: PurgeSyncPacket = {
				sceneId: String(packet.sc || 'custom-world'),
				seed: Number(packet.sd || 1337),
				variant: packet.vr === 'escape' ? 'escape' : 'glitch',
				collapseStyle:
					packet.cs === 'ring' || packet.cs === 'sectors' || packet.cs === 'both'
						? (packet.cs as PurgeCollapseStyle)
						: 'both',
				endless: Boolean(packet.en),
				hardcore: Boolean(packet.hc),
				startedAt: Number(packet.st || now)
			};
			for (const cb of this.purgeListeners) cb(pkt);
		}
	}

	private syncQrPeersAndEmit() {
		const openIds = this.qr.getConnectedPeerIds();
		if (openIds.length > 0) {
			this.status = 'connected';
			this.broadcastHello();
		} else if (this.mode === 'qr-host' || this.mode === 'qr-guest') {
			this.status = 'connecting';
		}
		this.emitState();
	}

	private makeDefaultPeer(id: string): RemotePeerState {
		return {
			id,
			name: `NODE-${id.slice(0, 4).toUpperCase()}`,
			color: '#ff9e00',
			scene: '3d',
			x: 0,
			y: 1.75,
			z: 8,
			yaw: 0,
			pitch: 0,
			crouching: false,
			sprinting: false,
			hasDisc: true,
			parryActive: false,
			desynced: false,
			score: 0,
			pingMs: 0,
			lastSeen: Date.now()
		};
	}

	private startPingLoop() {
		if (this.pingTimer) clearInterval(this.pingTimer);
		this.pingTimer = setInterval(() => {
			const now = Date.now();
			let changed = false;
			for (const [id, peer] of this.peers.entries()) {
				if (now - peer.lastSeen > 12000) {
					this.peers.delete(id);
					changed = true;
				}
			}
			if (this.peers.size > 0) {
				this.sendPacket({ k: 'ping', id: this.localId, ts: now }, false);
			}
			if (changed) this.emitState();
		}, 2000);
	}

	private teardownTransports() {
		if (this.pingTimer) {
			clearInterval(this.pingTimer);
			this.pingTimer = null;
		}
		this.trystero.leave();
		this.neighborTrystero.leave();
		this.qr.dispose();
		this.peers.clear();
		this.osmCell = null;
		this.osmNeighborRoomId = null;
	}

	private emitState() {
		const snap = this.getSnapshot();
		for (const cb of this.stateListeners) cb(snap);
	}
}

export const networkManager = new NetworkManager();
