import { sha256Bytes } from './SaveProfileCodec.ts';
import { validateWorldMap, type WorldMapSchema } from './WorldMapSchema.ts';

export const MAP_CHUNK_SIZE = 7500;
const MAX_ACTIVE_TRANSFERS = 4;

export interface MapChunkPacket {
	txId: string;
	fromName: string;
	chunkIndex: number;
	totalChunks: number;
	mapName: string;
	mapMode: string;
	autoPull: boolean;
	data: string;
	checksum: string;
}

function sha256Hex(text: string): string {
	const bytes = sha256Bytes(new TextEncoder().encode(text));
	let hex = '';
	for (let i = 0; i < bytes.length; i++) {
		hex += bytes[i].toString(16).padStart(2, '0');
	}
	return hex;
}

export function splitMapIntoChunks(
	map: WorldMapSchema,
	fromName: string,
	autoPull = false,
	txIdOverride?: string
): MapChunkPacket[] {
	const json = JSON.stringify(map);
	const checksum = sha256Hex(json).slice(0, 24);
	const txId = txIdOverride || `tx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
	const totalChunks = Math.max(1, Math.ceil(json.length / MAP_CHUNK_SIZE));
	const packets: MapChunkPacket[] = [];

	for (let i = 0; i < totalChunks; i++) {
		packets.push({
			txId,
			fromName,
			chunkIndex: i,
			totalChunks,
			mapName: map.name,
			mapMode: map.mode,
			autoPull,
			data: json.slice(i * MAP_CHUNK_SIZE, (i + 1) * MAP_CHUNK_SIZE),
			checksum
		});
	}
	return packets;
}

interface TransferBucket {
	fromName: string;
	totalChunks: number;
	autoPull: boolean;
	checksum: string;
	receivedCount: number;
	chunks: string[];
	createdAt: number;
}

export type MapAssembleResult =
	| { status: 'incomplete'; received: number; total: number }
	| { status: 'ready'; map: WorldMapSchema; fromName: string; autoPull: boolean }
	| { status: 'error'; reason: string };

export class MapTransferAssembler {
	private transfers = new Map<string, TransferBucket>();

	pushChunk(pkt: MapChunkPacket): MapAssembleResult {
		if (!pkt.txId || pkt.totalChunks <= 0 || pkt.totalChunks > 256 || pkt.chunkIndex < 0 || pkt.chunkIndex >= pkt.totalChunks) {
			return { status: 'error', reason: 'Invalid map chunk metadata' };
		}

		const now = Date.now();
		if (!this.transfers.has(pkt.txId)) {
			if (this.transfers.size >= MAX_ACTIVE_TRANSFERS) {
				const oldestKey = this.transfers.keys().next().value;
				if (oldestKey) this.transfers.delete(oldestKey);
			}
			this.transfers.set(pkt.txId, {
				fromName: pkt.fromName,
				totalChunks: pkt.totalChunks,
				autoPull: pkt.autoPull,
				checksum: pkt.checksum,
				receivedCount: 0,
				chunks: new Array<string>(pkt.totalChunks).fill(''),
				createdAt: now
			});
		}

		const bucket = this.transfers.get(pkt.txId)!;
		if (bucket.totalChunks !== pkt.totalChunks || bucket.checksum !== pkt.checksum) {
			this.transfers.delete(pkt.txId);
			return { status: 'error', reason: 'Map transfer header mismatch' };
		}

		if (bucket.chunks[pkt.chunkIndex] === '') {
			bucket.chunks[pkt.chunkIndex] = pkt.data;
			bucket.receivedCount++;
		}

		if (bucket.receivedCount < bucket.totalChunks) {
			return { status: 'incomplete', received: bucket.receivedCount, total: bucket.totalChunks };
		}

		const fullJson = bucket.chunks.join('');
		this.transfers.delete(pkt.txId);

		const actualChecksum = sha256Hex(fullJson).slice(0, 24);
		if (actualChecksum !== bucket.checksum) {
			return { status: 'error', reason: 'Map transfer checksum verification failed' };
		}

		try {
			const parsed = JSON.parse(fullJson);
			const check = validateWorldMap(parsed);
			if (!check.ok || !check.map) {
				return { status: 'error', reason: check.error || 'Invalid received WorldMapSchema' };
			}
			return {
				status: 'ready',
				map: check.map,
				fromName: bucket.fromName,
				autoPull: bucket.autoPull
			};
		} catch {
			return { status: 'error', reason: 'Corrupted JSON in map transfer' };
		}
	}
}
