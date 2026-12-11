import { validateWorldMap, type WorldMapSchema } from './WorldMapSchema.ts';
import { createWorldRules } from './WorldRules.ts';

export const PORTAL_SLOT_COUNT = 5;
const MAP_SLOTS_KEY = 'yg_map_slots_v1';

export type StarterTemplateKind =
	| 'empty'
	| 'stunt'
	| 'arena'
	| 'moto'
	| 'purge-glitch'
	| 'purge-run'
	| 'purge-dino'
	| 'cyber-city'
	| 'corrupted-frontier';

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

	if (template === 'moto') {
		return {
			ygMapVersion: 1,
			id: `moto${tag}`,
			name: 'MotoArena Grid',
			mode: 'moto',
			theme: '#00f0ff',
			bounds: { minX: -60, maxX: 60, minZ: -60, maxZ: 60, maxY: 32 },
			objects: [
				{ t: 'slope', x: 0, y: 0, z: 10, sx: 6, sy: 3.5, sz: 9, ry: 0, c: '#ffe600' },
				{ t: 'slope', x: 0, y: 0, z: -10, sx: 6, sy: 3.5, sz: 9, ry: Math.PI, c: '#00ff9d' },
				{ t: 'platform', x: 0, y: 4, z: 0, sx: 10, sy: 1, sz: 8, c: '#b44cff' },
				{ t: 'pillar', x: -24, y: 0, z: -24, sx: 3, sy: 10, sz: 3, c: '#00f0ff' },
				{ t: 'pillar', x: 24, y: 0, z: -24, sx: 3, sy: 10, sz: 3, c: '#ff9e00' },
				{ t: 'pillar', x: -24, y: 0, z: 24, sx: 3, sy: 10, sz: 3, c: '#ff9e00' },
				{ t: 'pillar', x: 24, y: 0, z: 24, sx: 3, sy: 10, sz: 3, c: '#00f0ff' }
			],
			playerSpawns: [{ x: 0, y: 0, z: 28, ry: 0 }],
			vehicles: [
				{ t: 'cycle', x: -3, y: 0, z: 24, ry: 0, c: '#00f0ff' },
				{ t: 'cycle', x: 3, y: 0, z: 24, ry: 0, c: '#00ff9d' },
				{ t: 'copter', x: 14, y: 0, z: 24, ry: 0, c: '#b44cff' }
			],
			energyNodes: [
				{ x: 0, y: 5.5, z: 0, energy: 60, credits: 25 },
				{ x: -18, y: 1.2, z: 0, energy: 50, credits: 15 },
				{ x: 18, y: 1.2, z: 0, energy: 50, credits: 15 }
			],
			interactables: [],
			rules: createWorldRules('moto'),
			bots: [
				{ name: 'ARES-M1', faction: 'enemy', kit: 'pulse', x: -14, y: 0, z: -26, color: '#ff3366' },
				{ name: 'ARES-M2', faction: 'enemy', kit: 'blade', x: 14, y: 0, z: -26, color: '#ff9e00' }
			]
		};
	}

	if (template === 'purge-glitch') {
		return {
			ygMapVersion: 1,
			id: `pglitch${tag}`,
			name: 'Glitch Kıyamet',
			mode: 'purge',
			theme: '#ff3366',
			bounds: { minX: -48, maxX: 48, minZ: -48, maxZ: 48, maxY: 36 },
			objects: [
				{ t: 'platform', x: 0, y: 0, z: 0, sx: 14, sy: 1, sz: 14, c: '#00f0ff' },
				{ t: 'cube', x: -12, y: 0, z: -12, sx: 6, sy: 5, sz: 6, c: '#ff9e00' },
				{ t: 'cube', x: 12, y: 0, z: -12, sx: 6, sy: 7, sz: 6, c: '#b44cff' },
				{ t: 'cube', x: -12, y: 0, z: 12, sx: 6, sy: 4, sz: 6, c: '#00ff9d' },
				{ t: 'cube', x: 12, y: 0, z: 12, sx: 6, sy: 6, sz: 6, c: '#ff3366' },
				{ t: 'platform', x: 0, y: 5, z: -12, sx: 16, sy: 1, sz: 4, behavior: 'crumble', c: '#ff9e00' },
				{ t: 'platform', x: 0, y: 6, z: 12, sx: 12, sy: 1, sz: 4, behavior: 'moving', moveAxis: 'x', moveAmp: 6, moveSpeed: 1.4, c: '#00f0ff' },
				{ t: 'ramp', x: -8, y: 0, z: 0, sx: 4, sy: 5, sz: 8, ry: Math.PI / 2, c: '#00ff9d' },
				{ t: 'jump-pad', x: 10, y: 0, z: 0, sx: 2.2, sy: 0.3, sz: 2.2, c: '#ff3366' }
			],
			playerSpawns: [{ x: 0, y: 1, z: 4, ry: 0 }],
			vehicles: [
				{ t: 'cycle', x: -5, y: 1, z: 4, ry: 0, c: '#00f0ff' },
				{ t: 'copter', x: 5, y: 1, z: 4, ry: 0, c: '#ff3366' }
			],
			energyNodes: [
				{ x: -12, y: 6.2, z: -12, energy: 55, credits: 25 },
				{ x: 12, y: 7.2, z: 12, energy: 55, credits: 25 }
			],
			interactables: [],
			rules: createWorldRules('purge', { purgeVariant: 'glitch', purgeCollapseStyle: 'both' }),
			bots: [{ name: 'GLITCH-1', faction: 'enemy', kit: 'pulse', x: 0, y: 1, z: -20 }]
		};
	}

	if (template === 'purge-run') {
		return {
			ygMapVersion: 1,
			id: `prun${tag}`,
			name: 'Kıyamet Kaçışı',
			mode: 'purge',
			theme: '#ff3366',
			bounds: { minX: -48, maxX: 48, minZ: -64, maxZ: 64, maxY: 96 },
			objects: [
				// Act 1: City Streets & Rooftops (Z: +42 -> +8, Y: 0 -> 8)
				{ t: 'cube', x: 0, y: 0, z: 42, sx: 10, sy: 2, sz: 10, c: '#00f0ff' },
				{ t: 'ramp', x: 0, y: 2, z: 32, sx: 4, sy: 3, sz: 6, ry: 0, c: '#00ff9d' },
				{ t: 'platform', x: 0, y: 5, z: 24, sx: 8, sy: 1, sz: 8, c: '#00f0ff' },
				{ t: 'platform', x: 0, y: 5, z: 16, sx: 5, sy: 1, sz: 6, behavior: 'crumble', c: '#ff9e00' },
				{ t: 'cube', x: 0, y: 0, z: 8, sx: 10, sy: 7, sz: 8, c: '#b44cff' },
				// Act 2: Mountain Canyon & Moving Bridges (Z: 0 -> -26, Y: 8 -> 18)
				{ t: 'slope', x: 0, y: 7, z: -1, sx: 5, sy: 4, sz: 8, ry: 0, c: '#ffe600' },
				{ t: 'platform', x: 0, y: 11, z: -10, sx: 8, sy: 1, sz: 6, behavior: 'moving', moveAxis: 'x', moveAmp: 5, moveSpeed: 1.5, c: '#00f0ff' },
				{ t: 'ramp', x: 0, y: 11, z: -18, sx: 4, sy: 6, sz: 8, ry: 0, c: '#00ff9d' },
				{ t: 'platform', x: 0, y: 17, z: -26, sx: 10, sy: 1, sz: 8, c: '#00ff9d' },
				// Act 3: Sky Collapse (Falling & Crumbling Clusters, Y: 18 -> 34)
				{ t: 'jump-pad', x: 0, y: 18, z: -28, sx: 2.5, sy: 0.3, sz: 2.5, c: '#ff3366' },
				{ t: 'cube', x: -6, y: 23, z: -34, sx: 5, sy: 1.2, sz: 5, behavior: 'falling', c: '#ff3366' },
				{ t: 'platform', x: 4, y: 26, z: -38, sx: 6, sy: 1, sz: 6, behavior: 'crumble', c: '#ff9e00' },
				{ t: 'platform', x: 0, y: 29, z: -44, sx: 6, sy: 1, sz: 6, behavior: 'moving', moveAxis: 'z', moveAmp: 4, moveSpeed: 1.7, c: '#00f0ff' },
				{ t: 'cube', x: 0, y: 32, z: -52, sx: 5, sy: 1.2, sz: 5, behavior: 'falling', c: '#ff3366' },
				{ t: 'platform', x: 0, y: 34, z: -58, sx: 12, sy: 1.5, sz: 10, c: '#00ff9d' }
			],
			playerSpawns: [{ x: 0, y: 2, z: 42, ry: 0 }],
			vehicles: [{ t: 'cycle', x: -3, y: 2, z: 42, ry: 0, c: '#00f0ff' }],
			energyNodes: [
				{ x: 0, y: 8.5, z: 8, energy: 60, credits: 25 },
				{ x: 0, y: 19.2, z: -26, energy: 60, credits: 35 }
			],
			interactables: [
				{ id: 'cp-act1', t: 'checkpoint', x: 0, y: 7, z: 8, order: 1 },
				{ id: 'cp-act2', t: 'checkpoint', x: 0, y: 18, z: -25, order: 2 },
				{ id: 'fin-summit', t: 'finish', x: 0, y: 35.5, z: -58 }
			],
			rules: createWorldRules('purge', { purgeVariant: 'escape', purgeEndless: false, purgeHardcore: false }),
			bots: []
		};
	}

	if (template === 'purge-dino') {
		return {
			ygMapVersion: 1,
			id: `pdino${tag}`,
			name: 'Dino-Run Kıyamet',
			mode: 'purge',
			theme: '#ff3300',
			biome: 'apocalypse',
			seed: 4040,
			bounds: { minX: -48, maxX: 48, minZ: -260, maxZ: 72, maxY: 80 },
			objects: [
				{ t: 'cube', x: 0, y: 0, z: 42, sx: 14, sy: 1.4, sz: 18, c: '#ff9e00' },
				{ t: 'ramp', x: 0, y: 1.4, z: 24, sx: 8, sy: 3.2, sz: 8, ry: 0, c: '#ffe600' },
				{ t: 'platform', x: 0, y: 4.5, z: 12, sx: 10, sy: 0.9, sz: 10, behavior: 'crumble', c: '#ff9e00' },
				{ t: 'platform', x: 0, y: 4.5, z: -2, sx: 10, sy: 0.9, sz: 8, behavior: 'moving', moveAxis: 'x', moveAmp: 5, moveSpeed: 1.7, c: '#00f0ff' },
				{ t: 'jump-pad', x: 0, y: 0.2, z: -14, sx: 3, sy: 0.4, sz: 3, c: '#ff3366' },
				{ t: 'cube', x: 0, y: 3, z: -28, sx: 12, sy: 1.2, sz: 12, behavior: 'crumble', c: '#ff3366' }
			],
			playerSpawns: [{ x: 0, y: 2, z: 46, ry: 0 }],
			vehicles: [{ t: 'cycle', x: -3.5, y: 2, z: 46, ry: 0, c: '#ff9e00' }],
			energyNodes: [
				{ x: 0, y: 6.2, z: 12, energy: 65, credits: 25 },
				{ x: 0, y: 5.0, z: -28, energy: 75, credits: 35 }
			],
			interactables: [
				{ id: 'tp-dino-1a', t: 'teleporter', x: 5.5, y: 1.5, z: 38, pairId: '1A', color: '#ff9e00' },
				{ id: 'tp-dino-1b', t: 'teleporter', x: 0, y: 4.4, z: -26, pairId: '1B', color: '#00f0ff' },
				{ id: 'cp-dino-1', t: 'checkpoint', x: 0, y: 4.4, z: -28, order: 1 }
			],
			rules: createWorldRules('purge', {
				purgeVariant: 'dino-run',
				purgeEndless: true,
				purgeHardcore: false,
				vehicles: true
			}),
			bots: []
		};
	}

	if (template === 'cyber-city') {
		return {
			ygMapVersion: 1,
			id: `city${tag}`,
			name: 'Sonsuz Dijital Şehir',
			mode: 'sandbox',
			theme: '#00f0ff',
			infinite: true,
			seed: 2027,
			biome: 'cyber-city',
			bounds: { minX: -256, maxX: 256, minZ: -256, maxZ: 256, maxY: 160 },
			objects: [
				// Open Legacy Boulevard Spine
				{ t: 'pcb-trace', x: 0, y: 0, z: -2, sx: 4.2, sy: 0.1, sz: 28, ry: 0, c: '#00d8ff' },
				// West 20-Story Ascendable Megatower (84m) with Split-Slab Lower Stairs & 5F/10F/15F/20F Skydecks
				{ t: 'pillar', x: -16.6, y: 0, z: -10.8, sx: 1.1, sy: 84, sz: 1.1, ry: 0, c: '#00f0ff' },
				{ t: 'pillar', x: -7.4, y: 0, z: -10.8, sx: 1.1, sy: 84, sz: 1.1, ry: 0, c: '#00f0ff' },
				{ t: 'pillar', x: -16.6, y: 0, z: -1.2, sx: 1.1, sy: 84, sz: 1.1, ry: 0, c: '#00f0ff' },
				{ t: 'pillar', x: -7.4, y: 0, z: -1.2, sx: 1.1, sy: 84, sz: 1.1, ry: 0, c: '#00f0ff' },
				{ t: 'wall', x: -16.8, y: 0, z: -6, sx: 0.55, sy: 76.0, sz: 8.6, ry: 0, c: '#00d8ff' },
				// West 2F (yTop=4.2): East Gallery + North Landing flush at Z=-7.5
				{ t: 'platform', x: -10.45, y: 3.75, z: -6, sx: 6.5, sy: 0.45, sz: 10.0, ry: 0, c: '#00d8ff' },
				{ t: 'platform', x: -15.25, y: 3.75, z: -9.25, sx: 3.1, sy: 0.45, sz: 3.5, ry: 0, c: '#00d8ff' },
				{ t: 'ramp', x: -15.2, y: 0, z: -4.4, sx: 2.6, sy: 4.2, sz: 6.2, ry: 0, c: '#00f0ff' },
				// West 3F (yTop=8.4): West Gallery + South Landing flush at Z=-4.5
				{ t: 'platform', x: -13.55, y: 7.95, z: -6, sx: 6.5, sy: 0.45, sz: 10.0, ry: 0, c: '#00f0ff' },
				{ t: 'platform', x: -8.75, y: 7.95, z: -2.75, sx: 3.1, sy: 0.45, sz: 3.5, ry: 0, c: '#00f0ff' },
				{ t: 'ramp', x: -8.8, y: 4.2, z: -7.5, sx: 2.6, sy: 4.2, sz: 6.0, ry: Math.PI, c: '#00ff9d' },
				// West Upper Floors (5F=20m, 10F=40m, 15F=60m, 20F Roof=76m)
				{ t: 'platform', x: -12, y: 19.55, z: -6, sx: 9.6, sy: 0.45, sz: 10.0, ry: 0, c: '#00d8ff' },
				{ t: 'platform', x: -12, y: 39.55, z: -6, sx: 9.6, sy: 0.45, sz: 10.0, ry: 0, c: '#00f0ff' },
				{ t: 'platform', x: -12, y: 59.55, z: -6, sx: 9.6, sy: 0.45, sz: 10.0, ry: 0, c: '#00d8ff' },
				{ t: 'platform', x: -12, y: 75.55, z: -6, sx: 9.6, sy: 0.45, sz: 10.0, ry: 0, c: '#00ff9d' },
				// East 20-Story Ascendable Megatower (92m) with Split-Slab Lower Stairs + Motor Slope + 5F/10F/15F/20F Skydecks
				{ t: 'pillar', x: 7.4, y: 0, z: -10.8, sx: 1.1, sy: 92, sz: 1.1, ry: 0, c: '#ff9e00' },
				{ t: 'pillar', x: 16.6, y: 0, z: -10.8, sx: 1.1, sy: 92, sz: 1.1, ry: 0, c: '#ff9e00' },
				{ t: 'pillar', x: 7.4, y: 0, z: -1.2, sx: 1.1, sy: 92, sz: 1.1, ry: 0, c: '#00f0ff' },
				{ t: 'pillar', x: 16.6, y: 0, z: -1.2, sx: 1.1, sy: 92, sz: 1.1, ry: 0, c: '#00f0ff' },
				{ t: 'cube', x: 12, y: 76.0, z: -6, sx: 4.8, sy: 16.0, sz: 4.8, ry: 0, c: '#ff9e00' },
				{ t: 'wall', x: 16.8, y: 0, z: -6, sx: 0.55, sy: 76.0, sz: 8.6, ry: 0, c: '#ff9e00' },
				// East 2F (yTop=4.2): East Gallery + North Landing flush at Z=-7.5
				{ t: 'platform', x: 13.55, y: 3.75, z: -6, sx: 6.5, sy: 0.45, sz: 10.0, ry: 0, c: '#00d8ff' },
				{ t: 'platform', x: 8.75, y: 3.75, z: -9.25, sx: 3.1, sy: 0.45, sz: 3.5, ry: 0, c: '#00d8ff' },
				{ t: 'ramp', x: 8.8, y: 0, z: -4.4, sx: 2.6, sy: 4.2, sz: 6.2, ry: 0, c: '#00f0ff' },
				// East 3F (yTop=8.4): West Gallery + South Landing flush at Z=-4.5
				{ t: 'platform', x: 10.45, y: 7.95, z: -6, sx: 6.5, sy: 0.45, sz: 10.0, ry: 0, c: '#ff9e00' },
				{ t: 'platform', x: 15.25, y: 7.95, z: -2.75, sx: 3.1, sy: 0.45, sz: 3.5, ry: 0, c: '#ff9e00' },
				{ t: 'ramp', x: 15.2, y: 4.2, z: -7.5, sx: 2.6, sy: 4.2, sz: 6.0, ry: Math.PI, c: '#00ff9d' },
				// East Upper Floors (5F=20m, 10F=40m, 15F=60m, 20F Roof=76m)
				{ t: 'platform', x: 12, y: 19.55, z: -6, sx: 9.6, sy: 0.45, sz: 10.0, ry: 0, c: '#00d8ff' },
				{ t: 'platform', x: 12, y: 39.55, z: -6, sx: 9.6, sy: 0.45, sz: 10.0, ry: 0, c: '#ff9e00' },
				{ t: 'platform', x: 12, y: 59.55, z: -6, sx: 9.6, sy: 0.45, sz: 10.0, ry: 0, c: '#00d8ff' },
				{ t: 'platform', x: 12, y: 75.55, z: -6, sx: 9.6, sy: 0.45, sz: 10.0, ry: 0, c: '#ff9e00' },
				// Motor Slope rising flush to East 2F South Edge (Z = -1.0, Y = 4.2)
				{ t: 'slope', x: 13.5, y: 0, z: 3.2, sx: 4.6, sy: 4.2, sz: 8.4, ry: 0, c: '#ffe600' },
				// Plaza Jump Pad (active immediately at spawn)
				{ t: 'jump-pad', x: 5.2, y: 0, z: 1.5, sx: 2.8, sy: 0.35, sz: 2.8, ry: 0, c: '#ff3366' },
				// Overhead 3rd-Floor & 20th-Floor Skybridges linking West & East Towers flush across the boulevard
				{ t: 'platform', x: 0, y: 7.95, z: -2.75, sx: 14.4, sy: 0.45, sz: 3.5, ry: 0, c: '#00d8ff' },
				{ t: 'platform', x: 0, y: 75.55, z: -2.75, sx: 14.4, sy: 0.45, sz: 3.5, ry: 0, c: '#00ff9d' },
				// South-West Enterable Firewall Sanctuary + South-East Energy Column + Speed Bus
				{ t: 'firewall-bldg', x: -12, y: 0, z: 8.5, sx: 8.6, sy: 6.2, sz: 8.6, ry: Math.PI * 0.5, c: '#00d8ff' },
				{ t: 'gc-tree', x: 12, y: 0, z: 12.5, sx: 3.4, sy: 7.5, sz: 3.4, ry: 0, c: '#00f0ff' },
				{ t: 'data-bus', x: 0, y: 0, z: 15.5, sx: 3.0, sy: 0.2, sz: 12, ry: 0, c: '#00ff9d' }
			],
			playerSpawns: [{ x: 0, y: 0.1, z: 12, ry: 0 }],
			vehicles: [
				{ t: 'cycle', x: -4.2, y: 0.05, z: 8.5, ry: 0, c: '#00f0ff' },
				{ t: 'copter', x: 4.2, y: 0.05, z: 8.5, ry: 0, c: '#ffe600' }
			],
			energyNodes: [
				{ x: 0, y: 9.4, z: -2.75, energy: 65, credits: 30 },
				{ x: 0, y: 1.4, z: -1, energy: 45, credits: 20 }
			],
			interactables: [
				{ id: 'tp-city-1a', t: 'teleporter', x: -5.5, y: 0.05, z: 2, pairId: '1A', color: '#00f0ff' },
				{ id: 'tp-city-1b', t: 'teleporter', x: 10.45, y: 8.4, z: -6, pairId: '1B', color: '#00ff9d' }
			],
			rules: createWorldRules('sandbox', { combat: false, vehicles: true, trails: true, trailLifeSec: 8 }),
			bots: [
				{ name: 'CRAWLER-01', faction: 'friendly', kit: 'pulse', daemonClass: 'crawler-guide', x: 2.4, y: 1.8, z: 5 },
				{ name: 'GC-DAEMON', faction: 'friendly', kit: 'hacker', daemonClass: 'garbage-collector', x: -3.2, y: 0, z: 4 },
				{ name: 'FW-GUARD', faction: 'neutral', kit: 'blade', daemonClass: 'firewall-guard', x: -6.5, y: 0, z: -1 },
				{ name: 'RUNNER-09', faction: 'friendly', kit: 'disc', daemonClass: 'data-runner', x: 5.5, y: 0, z: 0 },
				{ name: 'CRON-SWARM', faction: 'friendly', kit: 'pulse', daemonClass: 'cron-swarm', x: 0, y: 2.4, z: -3 }
			]
		};
	}

	if (template === 'corrupted-frontier') {
		return {
			ygMapVersion: 1,
			id: `frontier${tag}`,
			name: 'Karantina Sınırı // Red Sector',
			mode: 'sandbox',
			theme: '#ff3366',
			biome: 'apocalypse',
			corruptedFrontier: true,
			seed: 2027,
			bounds: { minX: -72, maxX: 72, minZ: -72, maxZ: 72, maxY: 32 },
			objects: [
				// Safe Forward Outpost (South)
				{ t: 'platform', x: 0, y: 0, z: 26, sx: 16, sy: 0.6, sz: 12, c: '#00ff9d' },
				{ t: 'cube', x: -7, y: 0.6, z: 19, sx: 3, sy: 2.2, sz: 1.5, c: '#00f0ff' },
				{ t: 'cube', x: 7, y: 0.6, z: 19, sx: 3, sy: 2.2, sz: 1.5, c: '#00f0ff' },
				{ t: 'ramp', x: 0, y: 0.6, z: 17, sx: 4, sy: 2.4, sz: 5, ry: Math.PI, c: '#00ff9d' },
				// Red Sector Alpha Ruins (North)
				{ t: 'pillar', x: -12, y: 0, z: -26, sx: 2.5, sy: 10, sz: 2.5, c: '#ff2244' },
				{ t: 'pillar', x: 12, y: 0, z: -26, sx: 2.5, sy: 10, sz: 2.5, c: '#ff2244' },
				{ t: 'platform', x: 0, y: 0, z: -34, sx: 10, sy: 0.8, sz: 10, c: '#ff2244' },
				// Red Sector Beta Outpost (East)
				{ t: 'pillar', x: 28, y: 0, z: -6, sx: 2.2, sy: 8, sz: 2.2, c: '#ff3366' },
				{ t: 'platform', x: 34, y: 0, z: -12, sx: 8, sy: 0.8, sz: 8, c: '#ff3366' }
			],
			playerSpawns: [{ x: 0, y: 0.7, z: 28, ry: 0 }],
			vehicles: [
				{ t: 'cycle', x: -5, y: 0.7, z: 24, ry: 0, c: '#00ff9d' },
				{ t: 'copter', x: 5, y: 0.7, z: 24, ry: 0, c: '#00f0ff' }
			],
			energyNodes: [
				{ x: 0, y: 1.8, z: 10, energy: 50, credits: 25 },
				{ x: 16, y: 1.8, z: -18, energy: 60, credits: 35 }
			],
			interactables: [
				{ id: 'sp-friendly-base', t: 'bot-spawner', faction: 'friendly', x: 0, y: 0.6, z: 20, ry: Math.PI, color: '#00ff9d' }
			],
			rules: createWorldRules('coop', { combat: true, pvp: false, vehicles: true, discs: true, gravity: 'normal' }),
			bots: [
				{ name: 'SAVUNMA-01', faction: 'friendly', kit: 'disc', x: -4, y: 0.7, z: 8, maxHp: 3, spawnerId: 'sp-friendly-base' },
				{ name: 'SAVUNMA-02', faction: 'friendly', kit: 'pulse', x: 4, y: 0.7, z: 8, maxHp: 3, spawnerId: 'sp-friendly-base' },
				{ name: 'BOZUK-A1', faction: 'enemy', kit: 'disc', x: -6, y: 0.8, z: -28, maxHp: 3 },
				{ name: 'BOZUK-A2', faction: 'enemy', kit: 'pulse', x: 6, y: 0.8, z: -28, maxHp: 3 },
				{ name: 'BOZUK-A3', faction: 'enemy', kit: 'disc', x: 0, y: 0.8, z: -42, maxHp: 3 },
				{ name: 'BOZUK-B1', faction: 'enemy', kit: 'blade', x: 32, y: 0.8, z: -14, maxHp: 3 },
				{ name: 'BOZUK-B2', faction: 'enemy', kit: 'disc', x: 38, y: 0.8, z: -8, maxHp: 3 }
			]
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
