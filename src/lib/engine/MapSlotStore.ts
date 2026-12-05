import { validateWorldMap, type WorldMapSchema } from './WorldMapSchema.ts';

export const PORTAL_SLOT_COUNT = 5;
const MAP_SLOTS_KEY = 'yg_map_slots_v1';

export type StarterTemplateKind = 'empty' | 'stunt' | 'arena';

export interface SlotStorageAdapter {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

export function createStarterMap(template: StarterTemplateKind, suffix = ''): WorldMapSchema {
	const tag = suffix ? `-${suffix}` : `-${Math.floor(Math.random() * 900 + 100)}`;

	if (template === 'stunt') {
		return {
			ygMapVersion: 1,
			id: `stunt${tag}`,
			name: 'Neon Stunt Park',
			mode: 'sandbox',
			theme: '#00f0ff',
			bounds: { minX: -56, maxX: 56, minZ: -56, maxZ: 56, maxY: 28 },
			objects: [
				// South-to-North Motor Launch Slope + High Deck + Stairs + Opposite Landing Slope
				{ t: 'slope', x: 0, y: 0, z: -4, sx: 6, sy: 4, sz: 10, ry: 0, c: '#ffe600' },
				{ t: 'platform', x: 0, y: 0, z: -20, sx: 10, sy: 4, sz: 10, c: '#b44cff' },
				{ t: 'slope', x: 0, y: 0, z: -30, sx: 6, sy: 4, sz: 10, ry: Math.PI, c: '#00ff9d' },
				// Side stairs & parkour cubes
				{ t: 'ramp', x: -8, y: 0, z: -20, sx: 4, sy: 4, sz: 6, ry: Math.PI / 2, c: '#00ff9d' },
				{ t: 'jump-pad', x: 10, y: 0, z: -12, sx: 2, sy: 0.3, sz: 2, c: '#ff3366' },
				{ t: 'cube', x: 14, y: 0, z: -12, sx: 4, sy: 6, sz: 4, c: '#00f0ff' },
				{ t: 'pillar', x: -16, y: 0, z: -8, sx: 2, sy: 8, sz: 2, c: '#ff9e00' },
				{ t: 'pillar', x: 16, y: 0, z: -32, sx: 2, sy: 8, sz: 2, c: '#ff9e00' }
			],
			playerSpawns: [{ x: 0, y: 0, z: 16, ry: 0 }],
			vehicles: [
				{ t: 'cycle', x: -2, y: 0, z: 8, ry: 0, c: '#00f0ff' },
				{ t: 'cycle', x: 2, y: 0, z: 8, ry: 0, c: '#ff9e00' },
				{ t: 'copter', x: -8, y: 0, z: 10, ry: 0, c: '#00ff9d' }
			],
			energyNodes: [
				{ x: 0, y: 5.2, z: -20, energy: 45, credits: 20 },
				{ x: 14, y: 7.2, z: -12, energy: 45, credits: 25 }
			],
			interactables: [
				{ id: 'tp-a1', t: 'teleporter', x: -14, y: 0, z: 6, pairId: 'TP-1', color: '#00f0ff' },
				{ id: 'tp-a2', t: 'teleporter', x: 0, y: 4, z: -20, pairId: 'TP-1', color: '#00f0ff' },
				{ id: 'cp-1', t: 'checkpoint', x: 0, y: 4.5, z: -18, order: 1 },
				{ id: 'fin-1', t: 'finish', x: 0, y: 0, z: -40 }
			],
			rules: { combat: false, pvp: false, vehicles: true, discs: true, gravity: 'normal' },
			bots: []
		};
	}

	if (template === 'arena') {
		return {
			ygMapVersion: 1,
			id: `arena${tag}`,
			name: 'Custom Cyber Arena',
			mode: 'disc',
			theme: '#ff9e00',
			bounds: { minX: -24, maxX: 24, minZ: -24, maxZ: 24, maxY: 14 },
			objects: [
				{ t: 'platform', x: 0, y: 0, z: 0, sx: 6, sy: 2, sz: 6, c: '#b44cff' },
				{ t: 'slope', x: 0, y: 0, z: 8, sx: 4, sy: 2, sz: 6, ry: 0, c: '#ffe600' },
				{ t: 'ramp', x: 0, y: 0, z: -8, sx: 4, sy: 2, sz: 6, ry: Math.PI, c: '#00ff9d' },
				{ t: 'pillar', x: -10, y: 0, z: -10, sx: 2, sy: 5, sz: 2, c: '#00f0ff' },
				{ t: 'pillar', x: 10, y: 0, z: -10, sx: 2, sy: 5, sz: 2, c: '#ff9e00' },
				{ t: 'pillar', x: -10, y: 0, z: 10, sx: 2, sy: 5, sz: 2, c: '#ff9e00' },
				{ t: 'pillar', x: 10, y: 0, z: 10, sx: 2, sy: 5, sz: 2, c: '#00f0ff' },
				{ t: 'jump-pad', x: -14, y: 0, z: 0, sx: 2, sy: 0.3, sz: 2, c: '#ff3366' },
				{ t: 'jump-pad', x: 14, y: 0, z: 0, sx: 2, sy: 0.3, sz: 2, c: '#ff3366' }
			],
			playerSpawns: [
				{ x: 0, y: 0, z: 18, ry: 0 },
				{ x: -18, y: 0, z: 0, ry: -Math.PI / 2 }
			],
			vehicles: [],
			energyNodes: [{ x: 0, y: 3.2, z: 0, energy: 40, credits: 20 }],
			interactables: [],
			rules: { combat: true, pvp: true, vehicles: true, discs: true, gravity: 'normal' },
			bots: [{ name: 'ARES-X', faction: 'enemy', kit: 'disc', x: 0, y: 0, z: -16 }]
		};
	}

	return {
		ygMapVersion: 1,
		id: `custom${tag}`,
		name: 'Neon Sandbox',
		mode: 'sandbox',
		theme: '#00f0ff',
		bounds: { minX: -48, maxX: 48, minZ: -48, maxZ: 48, maxY: 24 },
		objects: [
			{ t: 'cube', x: 0, y: 0, z: -8, sx: 2, sy: 2, sz: 2, c: '#00f0ff' },
			{ t: 'slope', x: 6, y: 0, z: -8, sx: 4, sy: 2, sz: 6, ry: 0, c: '#ffe600' }
		],
		playerSpawns: [{ x: 0, y: 0, z: 16, ry: 0 }],
		vehicles: [{ t: 'cycle', x: -4, y: 0, z: 4, ry: 0, c: '#00f0ff' }],
		energyNodes: [{ x: 0, y: 1.2, z: -14, energy: 35, credits: 15 }],
		interactables: [],
		rules: { combat: false, pvp: false, vehicles: true, discs: true, gravity: 'normal' },
		bots: []
	};
}

export class MapSlotStore {
	private slots: Array<WorldMapSchema | null> = Array.from({ length: PORTAL_SLOT_COUNT }, () => null);
	private storage: SlotStorageAdapter | null;

	constructor(storage?: SlotStorageAdapter | null) {
		this.storage =
			storage !== undefined
				? storage
				: typeof window !== 'undefined' && window.localStorage
					? window.localStorage
					: null;
		this.load();
	}

	private load(): void {
		if (!this.storage) return;
		const raw = this.storage.getItem(MAP_SLOTS_KEY);
		if (!raw) return;
		try {
			const parsed = JSON.parse(raw);
			if (!Array.isArray(parsed)) return;
			for (let i = 0; i < PORTAL_SLOT_COUNT; i++) {
				if (!parsed[i]) {
					this.slots[i] = null;
					continue;
				}
				const check = validateWorldMap(parsed[i]);
				this.slots[i] = check.ok && check.map ? check.map : null;
			}
		} catch {
			// Keep clean empty slots on corrupt storage
		}
	}

	private save(): void {
		if (!this.storage) return;
		this.storage.setItem(MAP_SLOTS_KEY, JSON.stringify(this.slots));
	}

	getSlots(): Array<WorldMapSchema | null> {
		return [...this.slots];
	}

	getSlot(index: number): WorldMapSchema | null {
		if (index < 0 || index >= PORTAL_SLOT_COUNT) return null;
		return this.slots[index];
	}

	setSlot(index: number, raw: unknown): { ok: boolean; map?: WorldMapSchema; error?: string } {
		if (index < 0 || index >= PORTAL_SLOT_COUNT) {
			return { ok: false, error: `Invalid slot index ${index}` };
		}
		let obj = raw;
		if (typeof raw === 'string') {
			try {
				obj = JSON.parse(raw);
			} catch {
				return { ok: false, error: 'Invalid JSON syntax' };
			}
		}
		const check = validateWorldMap(obj);
		if (!check.ok || !check.map) {
			return { ok: false, error: check.error || 'Invalid WorldMapSchema JSON' };
		}
		this.slots[index] = check.map;
		this.save();
		return { ok: true, map: check.map };
	}

	clearSlot(index: number): void {
		if (index < 0 || index >= PORTAL_SLOT_COUNT) return;
		this.slots[index] = null;
		this.save();
	}

	findFirstEmptySlot(): number {
		return this.slots.findIndex((s) => s === null);
	}

	exportSlotJson(index: number): string | null {
		const map = this.getSlot(index);
		if (!map) return null;
		return JSON.stringify(map, null, 2);
	}
}

export const mapSlotStore = new MapSlotStore();
