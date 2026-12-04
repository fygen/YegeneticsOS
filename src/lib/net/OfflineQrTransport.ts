import { decodeCompactSdp, encodeCompactSdp, waitForIceGathering } from './sdpCodec';

export interface QrSlotSummary {
	slotId: string;
	state: 'waiting-answer' | 'connecting' | 'open' | 'closed';
	offerCode: string;
}

export type QrPacketHandler = (fromId: string, packet: Record<string, unknown>) => void;

const MAX_GUESTS = 5; // Host + 5 guests = 6 total offline players

/**
 * 100% Offline Star-Hub WebRTC transport (zero internet, zero STUN/TURN).
 * Host creates one lightweight peer slot per guest QR and relays packets
 * over the local Wi-Fi LAN between all 2-6 connected devices.
 */
export class OfflineQrTransport {
	private role: 'host' | 'guest' | null = null;
	private hostSlots = new Map<
		string,
		{
			slotId: string;
			pc: RTCPeerConnection;
			dc: RTCDataChannel;
			offerCode: string;
			state: 'waiting-answer' | 'connecting' | 'open' | 'closed';
		}
	>();
	private guestPc: RTCPeerConnection | null = null;
	private guestDc: RTCDataChannel | null = null;
	private slotCounter = 0;

	private onPacketCb: QrPacketHandler | null = null;
	private onPeerChangeCb: (() => void) | null = null;

	setHandlers(onPacket: QrPacketHandler, onPeerChange: () => void) {
		this.onPacketCb = onPacket;
		this.onPeerChangeCb = onPeerChange;
	}

	getRole(): 'host' | 'guest' | null {
		return this.role;
	}

	getSlotsSummary(): QrSlotSummary[] {
		return Array.from(this.hostSlots.values()).map((s) => ({
			slotId: s.slotId,
			state: s.state,
			offerCode: s.offerCode
		}));
	}

	getConnectedPeerIds(): string[] {
		if (this.role === 'host') {
			return Array.from(this.hostSlots.values())
				.filter((s) => s.state === 'open')
				.map((s) => s.slotId);
		}
		if (this.role === 'guest' && this.guestDc?.readyState === 'open') {
			return ['qr-host'];
		}
		return [];
	}

	/**
	 * Host creates a new invite slot (up to MAX_GUESTS) and returns its compact QR Offer.
	 */
	async createHostOfferSlot(): Promise<{ slotId: string; offerCode: string }> {
		if (this.role === 'guest') {
			this.dispose();
		}
		this.role = 'host';

		const activeCount = Array.from(this.hostSlots.values()).filter((s) => s.state !== 'closed').length;
		if (activeCount >= MAX_GUESTS) {
			throw new Error(`Maximum ${MAX_GUESTS} offline guests reached`);
		}

		this.slotCounter += 1;
		const slotId = `qr-g${this.slotCounter}`;
		const pc = new RTCPeerConnection({ iceServers: [] });
		const dc = pc.createDataChannel('yg-net', {
			ordered: false,
			maxRetransmits: 0
		});

		const entry = {
			slotId,
			pc,
			dc,
			offerCode: '',
			state: 'waiting-answer' as 'waiting-answer' | 'connecting' | 'open' | 'closed'
		};
		this.hostSlots.set(slotId, entry);

		dc.onopen = () => {
			entry.state = 'open';
			this.onPeerChangeCb?.();
		};
		dc.onclose = () => {
			entry.state = 'closed';
			this.onPeerChangeCb?.();
		};
		dc.onmessage = (ev) => {
			if (typeof ev.data !== 'string') return;
			try {
				const parsed = JSON.parse(ev.data) as Record<string, unknown>;
				const senderId = typeof parsed.from === 'string' ? parsed.from : slotId;
				const relayed = { ...parsed, from: senderId };
				this.onPacketCb?.(senderId, relayed);

				// Star-Hub LAN relay to other connected guests
				const encoded = JSON.stringify(relayed);
				for (const other of this.hostSlots.values()) {
					if (other.slotId !== slotId && other.state === 'open' && other.dc.readyState === 'open') {
						try {
							other.dc.send(encoded);
						} catch {
							// Ignore transient send drop on unordered channel
						}
					}
				}
			} catch {
				// Ignore malformed JSON packet
			}
		};

		pc.onconnectionstatechange = () => {
			if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected' || pc.connectionState === 'closed') {
				if (entry.state !== 'waiting-answer') {
					entry.state = 'closed';
					this.onPeerChangeCb?.();
				}
			}
		};

		const offer = await pc.createOffer();
		await pc.setLocalDescription(offer);
		await waitForIceGathering(pc, 2400);

		const localDesc = pc.localDescription;
		if (!localDesc) throw new Error('Failed to gather local WebRTC offer');

		const offerCode = encodeCompactSdp(localDesc);
		entry.offerCode = offerCode;
		this.onPeerChangeCb?.();
		return { slotId, offerCode };
	}

	/**
	 * Host applies the Guest's compact QR Answer to complete the LAN handshake.
	 */
	async acceptGuestAnswer(slotId: string, answerCode: string): Promise<void> {
		const entry = this.hostSlots.get(slotId);
		if (!entry) throw new Error('Unknown QR invite slot');
		const desc = decodeCompactSdp(answerCode);
		entry.state = 'connecting';
		await entry.pc.setRemoteDescription(desc);
		this.onPeerChangeCb?.();
	}

	/**
	 * Guest scans/pastes Host Offer QR and returns compact Answer QR for Host to scan.
	 */
	async acceptHostOffer(offerCode: string): Promise<{ answerCode: string }> {
		this.dispose();
		this.role = 'guest';

		const pc = new RTCPeerConnection({ iceServers: [] });
		this.guestPc = pc;

		pc.ondatachannel = (ev) => {
			const dc = ev.channel;
			this.guestDc = dc;
			dc.onopen = () => {
				this.onPeerChangeCb?.();
			};
			dc.onclose = () => {
				this.onPeerChangeCb?.();
			};
			dc.onmessage = (msgEv) => {
				if (typeof msgEv.data !== 'string') return;
				try {
					const parsed = JSON.parse(msgEv.data) as Record<string, unknown>;
					const senderId = typeof parsed.from === 'string' ? parsed.from : 'qr-host';
					this.onPacketCb?.(senderId, parsed);
				} catch {
					// Ignore malformed JSON
				}
			};
		};

		pc.onconnectionstatechange = () => {
			if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
				this.onPeerChangeCb?.();
			}
		};

		const offerDesc = decodeCompactSdp(offerCode);
		await pc.setRemoteDescription(offerDesc);
		const answer = await pc.createAnswer();
		await pc.setLocalDescription(answer);
		await waitForIceGathering(pc, 2400);

		const localDesc = pc.localDescription;
		if (!localDesc) throw new Error('Failed to gather local WebRTC answer');

		const answerCode = encodeCompactSdp(localDesc);
		this.onPeerChangeCb?.();
		return { answerCode };
	}

	broadcast(packet: Record<string, unknown>): void {
		const raw = JSON.stringify(packet);
		if (this.role === 'host') {
			for (const slot of this.hostSlots.values()) {
				if (slot.state === 'open' && slot.dc.readyState === 'open') {
					try {
						slot.dc.send(raw);
					} catch {
						// Safe ignore on unordered channel
					}
				}
			}
		} else if (this.role === 'guest' && this.guestDc?.readyState === 'open') {
			try {
				this.guestDc.send(raw);
			} catch {
				// Safe ignore
			}
		}
	}

	removeSlot(slotId: string): void {
		const entry = this.hostSlots.get(slotId);
		if (!entry) return;
		try {
			entry.dc.close();
			entry.pc.close();
		} catch {
			// Ignore close errors
		}
		this.hostSlots.delete(slotId);
		this.onPeerChangeCb?.();
	}

	dispose(): void {
		for (const slot of this.hostSlots.values()) {
			try {
				slot.dc.close();
				slot.pc.close();
			} catch {
				// Ignore
			}
		}
		this.hostSlots.clear();
		if (this.guestDc) {
			try {
				this.guestDc.close();
			} catch {
				// Ignore
			}
			this.guestDc = null;
		}
		if (this.guestPc) {
			try {
				this.guestPc.close();
			} catch {
				// Ignore
			}
			this.guestPc = null;
		}
		this.role = null;
	}
}
