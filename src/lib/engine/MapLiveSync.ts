import type { ArchModuleDef } from './arch/ArchTerrainMath.ts';
import { MAX_MAP_OBJECTS, validateWorldMap, type MapObjectDef, type WorldMapSchema } from './WorldMapSchema.ts';

export type MapLiveOp =
	| { op: 'add-obj'; obj: MapObjectDef }
	| { op: 'del-obj'; index: number }
	| { op: 'set-snapshot'; map: WorldMapSchema }
	| { op: 'coop-perm'; allowGuestBuild: boolean }
	| { op: 'voxel-set'; x: number; y: number; z: number; val: number }
	| { op: 'arch-add'; module: ArchModuleDef }
	| { op: 'arch-del'; id: string; isProcedural?: boolean }
	| { op: 'chunk-power'; cx: number; cz: number; powered: boolean; solvedId?: string }
	| { op: 'osm-floor'; buildingKey: string; floors: number }
	| { op: 'zone-liberated'; zoneId: string };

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
	if (opts.op === 'chunk-power' || opts.op === 'osm-floor' || opts.op === 'zone-liberated') return true;
	if (opts.isSenderHost) return true;
	return opts.allowGuestBuild;
}

/**
 * Applies a live P2P map operation cleanly onto `map` with schema & budget enforcement.
 */
export function applyMapLiveOp(
	map: WorldMapSchema,
	op: MapLiveOp
): {
	changed: boolean;
	map: WorldMapSchema;
	coopBuildChanged?: boolean;
	poweredChunkOp?: { cx: number; cz: number; powered: boolean; solvedId?: string };
	osmFloorOp?: { buildingKey: string; floors: number };
	liberatedZoneId?: string;
} {
	if (op.op === 'zone-liberated') {
		const zoneId = typeof op.zoneId === 'string' ? op.zoneId.trim().slice(0, 64) : '';
		if (!zoneId) return { changed: false, map };
		return { changed: false, map, liberatedZoneId: zoneId };
	}
	if (op.op === 'osm-floor') {
		const key = typeof op.buildingKey === 'string' ? op.buildingKey.trim().slice(0, 120) : '';
		const floors = Math.max(1, Math.min(80, Math.round(Number(op.floors) || 0)));
		if (!key || !Number.isFinite(op.floors)) {
			return { changed: false, map };
		}
		return {
			changed: false,
			map,
			osmFloorOp: { buildingKey: key, floors }
		};
	}
	if (op.op === 'coop-perm') {
		return { changed: false, map, coopBuildChanged: op.allowGuestBuild };
	}
	if (op.op === 'chunk-power') {
		if (!Number.isInteger(op.cx) || !Number.isInteger(op.cz)) {
			return { changed: false, map };
		}
		return {
			changed: false,
			map,
			poweredChunkOp: {
				cx: op.cx,
				cz: op.cz,
				powered: Boolean(op.powered),
				solvedId: op.solvedId
			}
		};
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

	if (op.op === 'voxel-set') {
		if (!Number.isFinite(op.x) || !Number.isFinite(op.y) || !Number.isFinite(op.z) || !Number.isFinite(op.val)) {
			return { changed: false, map };
		}
		const ix = Math.floor(op.x);
		const iy = Math.floor(op.y);
		const iz = Math.floor(op.z);
		const iv = op.val >>> 0;
		const existing = map.voxelDeltas ? map.voxelDeltas.slice() : [];
		const filtered = existing.filter((d) => d[0] !== ix || d[1] !== iy || d[2] !== iz);
		if (filtered.length >= 8000) filtered.shift();
		filtered.push([ix, iy, iz, iv]);
		return {
			changed: false,
			map: {
				...map,
				voxelDeltas: filtered
			}
		};
	}

	if (op.op === 'arch-add') {
		const list = map.archModules ? map.archModules.filter((m) => m.id !== op.module.id) : [];
		if (list.length >= 1500) list.shift();
		list.push({ ...op.module, procedural: false });
		return {
			changed: false,
			map: {
				...map,
				archModules: list
			}
		};
	}

	if (op.op === 'arch-del') {
		const archModules = map.archModules ? map.archModules.filter((m) => m.id !== op.id) : undefined;
		const removed = map.removedArchIds ? map.removedArchIds.slice() : [];
		if (op.isProcedural && !removed.includes(op.id)) {
			if (removed.length >= 1500) removed.shift();
			removed.push(op.id);
		}
		return {
			changed: false,
			map: {
				...map,
				...(archModules ? { archModules } : {}),
				...(removed.length ? { removedArchIds: removed } : {})
			}
		};
	}

	return { changed: false, map };
}
