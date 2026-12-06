import type { MapInteractableDef } from './WorldMapSchema.ts';

export interface ParsedTeleporterTag {
	group: string;
	side: 'A' | 'B' | null;
	tag: string;
}

export interface TeleporterLinkVisual {
	from: MapInteractableDef;
	to: MapInteractableDef;
	label: string;
	color: string;
}

/**
 * Parses tags like "1A", "1B", "2A", "2B", "BOSS-A", or legacy "TP-1".
 */
export function parseTeleporterTag(raw?: string): ParsedTeleporterTag {
	const cleaned = (raw ?? '').trim().toUpperCase();
	if (!cleaned) return { group: '1', side: 'A', tag: '1A' };
	const match = cleaned.match(/^([A-Z0-9-]+?)[-_ ]*([AB])$/);
	if (match && match[1]) {
		const group = match[1].replace(/[-_]+$/, '') || '1';
		const side = match[2] as 'A' | 'B';
		return { group, side, tag: `${group}${side}` };
	}
	return { group: cleaned, side: null, tag: cleaned };
}

/**
 * Generates the next sequential teleporter tag: 1A -> 1B -> 2A -> 2B -> 3A -> 3B...
 */
export function getNextAutoTeleporterTag(interactables: readonly MapInteractableDef[]): string {
	const used = new Set<string>();
	for (let i = 0; i < interactables.length; i++) {
		const ia = interactables[i];
		if (ia.t !== 'teleporter') continue;
		const parsed = parseTeleporterTag(ia.pairId);
		used.add(parsed.tag);
	}
	for (let n = 1; n <= 99; n++) {
		const a = `${n}A`;
		if (!used.has(a)) return a;
		const b = `${n}B`;
		if (!used.has(b)) return b;
	}
	return '1A';
}

export function getDisplayTeleporterTag(
	ia: MapInteractableDef,
	interactables: readonly MapInteractableDef[]
): string {
	const parsed = parseTeleporterTag(ia.pairId);
	const matching = interactables.filter(
		(x) => x.t === 'teleporter' && parseTeleporterTag(x.pairId).tag === parsed.tag
	);
	if (matching.length <= 1) return parsed.tag;
	const idx = matching.findIndex((x) => x.id === ia.id);
	return `${parsed.tag}#${idx >= 0 ? idx + 1 : 1}`;
}

/**
 * Resolves destination portal for bidirectional (1A <-> 1B), asymmetric round-robin (1B -> 1A#1, 1A#2),
 * and full multi-pair ring sequences (1A#1 -> 1B#1 -> 1A#2 -> 1B#2 -> 1A#1).
 */
export function resolveTeleporterDestination(
	sourceId: string,
	interactables: readonly MapInteractableDef[],
	rrState: Map<string, number>
): { dest: MapInteractableDef | null; fromLabel: string; toLabel: string } {
	const tps = interactables.filter((x) => x.t === 'teleporter');
	const src = tps.find((x) => x.id === sourceId);
	if (!src) return { dest: null, fromLabel: '', toLabel: '' };

	const fromLabel = getDisplayTeleporterTag(src, tps);
	const parsed = parseTeleporterTag(src.pairId);

	// Legacy fallback when tags don't end with A/B (e.g. old 'TP-1' pair)
	if (parsed.side === null) {
		const peers = tps.filter((x) => x.id !== src.id && parseTeleporterTag(x.pairId).tag === parsed.tag);
		const pool = peers.length > 0 ? peers : tps.filter((x) => x.id !== src.id);
		if (pool.length === 0) return { dest: null, fromLabel, toLabel: '' };
		const rr = rrState.get(src.id) ?? 0;
		const dest = pool[rr % pool.length];
		rrState.set(src.id, (rr + 1) % pool.length);
		return { dest, fromLabel, toLabel: getDisplayTeleporterTag(dest, tps) };
	}

	const groupTps = tps.filter((x) => parseTeleporterTag(x.pairId).group === parsed.group);
	const sideA = groupTps.filter((x) => parseTeleporterTag(x.pairId).side === 'A');
	const sideB = groupTps.filter((x) => parseTeleporterTag(x.pairId).side === 'B');
	const myList = parsed.side === 'A' ? sideA : sideB;
	const oppList = parsed.side === 'A' ? sideB : sideA;

	if (oppList.length === 0) {
		if (myList.length <= 1) return { dest: null, fromLabel, toLabel: '' };
		const myIdx = Math.max(0, myList.findIndex((x) => x.id === src.id));
		const dest = myList[(myIdx + 1) % myList.length];
		return { dest, fromLabel, toLabel: getDisplayTeleporterTag(dest, tps) };
	}

	let dest: MapInteractableDef;
	if (myList.length === 1) {
		const rr = rrState.get(src.id) ?? 0;
		dest = oppList[rr % oppList.length];
		rrState.set(src.id, (rr + 1) % oppList.length);
	} else if (oppList.length === 1) {
		dest = oppList[0];
	} else {
		const myIdx = Math.max(0, myList.findIndex((x) => x.id === src.id));
		if (parsed.side === 'A') {
			dest = oppList[myIdx % oppList.length];
		} else {
			dest = oppList[(myIdx + 1) % oppList.length];
		}
	}

	return {
		dest,
		fromLabel,
		toLabel: getDisplayTeleporterTag(dest, tps)
	};
}

/**
 * Computes deterministic visual link edges between teleporters for Build-mode preview arcs.
 */
export function buildTeleporterLinks(interactables: readonly MapInteractableDef[]): TeleporterLinkVisual[] {
	const tps = interactables.filter((x) => x.t === 'teleporter');
	const links: TeleporterLinkVisual[] = [];
	for (let i = 0; i < tps.length; i++) {
		const src = tps[i];
		const parsed = parseTeleporterTag(src.pairId);
		const fromLabel = getDisplayTeleporterTag(src, tps);

		if (parsed.side === null) {
			const next = tps.find((x, idx) => idx !== i && parseTeleporterTag(x.pairId).tag === parsed.tag);
			if (next) {
				links.push({
					from: src,
					to: next,
					label: `${fromLabel} → ${getDisplayTeleporterTag(next, tps)}`,
					color: src.color || '#00f0ff'
				});
			}
			continue;
		}

		const groupTps = tps.filter((x) => parseTeleporterTag(x.pairId).group === parsed.group);
		const sideA = groupTps.filter((x) => parseTeleporterTag(x.pairId).side === 'A');
		const sideB = groupTps.filter((x) => parseTeleporterTag(x.pairId).side === 'B');
		const myList = parsed.side === 'A' ? sideA : sideB;
		const oppList = parsed.side === 'A' ? sideB : sideA;

		if (oppList.length === 0) continue;

		if (myList.length === 1) {
			for (let k = 0; k < oppList.length; k++) {
				const dest = oppList[k];
				links.push({
					from: src,
					to: dest,
					label: `${fromLabel} → ${getDisplayTeleporterTag(dest, tps)}`,
					color: src.color || '#00f0ff'
				});
			}
		} else if (oppList.length === 1) {
			const dest = oppList[0];
			links.push({
				from: src,
				to: dest,
				label: `${fromLabel} → ${getDisplayTeleporterTag(dest, tps)}`,
				color: src.color || '#00f0ff'
			});
		} else {
			const myIdx = Math.max(0, myList.findIndex((x) => x.id === src.id));
			const dest =
				parsed.side === 'A'
					? oppList[myIdx % oppList.length]
					: oppList[(myIdx + 1) % oppList.length];
			links.push({
				from: src,
				to: dest,
				label: `${fromLabel} → ${getDisplayTeleporterTag(dest, tps)}`,
				color: src.color || '#00f0ff'
			});
		}
	}
	return links;
}
