import { MAX_MAP_OBJECTS, validateWorldMap, type MapObjectDef, type WorldMapSchema } from './WorldMapSchema.ts';

export type MapLiveOp =
	| { op: 'add-obj'; obj: MapObjectDef }
	| { op: 'del-obj'; index: number }
	| { op: 'set-snapshot'; map: WorldMapSchema }
	| { op: 'coop-perm'; allowGuestBuild: boolean };

export interface MapLiveOpPacket {
	mapId: string;
	rev: number;
	fromId: string;
	fromName: string;
	payload: MapLiveOp;
}

/**
 * Pure authorization guard for P2P live map edits (`mop`).
 * Host can always push map ops; guests can apply structural edits only when Co-op Build is unlocked.
 */
export function canPeerApplyLiveOp(opts: {
	isHost: boolean;
	allowGuestBuild: boolean;
	isSenderHost: boolean;
	op: MapLiveOp['op'];
}): boolean {
	if (opts.op === 'coop-perm') return opts.isSenderHost;
	if (opts.isSenderHost) return true;
	return opts.allowGuestBuild;
}

/**
 * Applies a live P2P map operation cleanly onto `map` with schema & budget enforcement.
 */
export function applyMapLiveOp(
	map: WorldMapSchema,
	op: MapLiveOp
): { changed: boolean; map: WorldMapSchema; coopBuildChanged?: boolean } {
	if (op.op === 'coop-perm') {
		return { changed: false, map, coopBuildChanged: op.allowGuestBuild };
	}

	if (op.op === 'set-snapshot') {
		const check = validateWorldMap(op.map);
		if (!check.ok || !check.map) {
			return { changed: false, map };
		}
		return { changed: true, map: check.map };
	}

	if (op.op === 'add-obj') {
		if (map.objects.length >= MAX_MAP_OBJECTS) {
			return { changed: false, map };
		}
		const candidate: WorldMapSchema = {
			...map,
			objects: [...map.objects, op.obj]
		};
		const check = validateWorldMap(candidate);
		if (!check.ok || !check.map) {
			return { changed: false, map };
		}
		return { changed: true, map: check.map };
	}

	if (op.op === 'del-obj') {
		if (!Number.isInteger(op.index) || op.index < 0 || op.index >= map.objects.length) {
			return { changed: false, map };
		}
		const nextObjs = map.objects.slice();
		nextObjs.splice(op.index, 1);
		return {
			changed: true,
			map: {
				...map,
				objects: nextObjs
			}
		};
	}

	return { changed: false, map };
}
