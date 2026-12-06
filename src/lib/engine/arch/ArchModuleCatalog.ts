import type { BoxObstacle } from '../SlopeMath.ts';
import type { ArchModuleDef, ArchModuleKind } from './ArchTerrainMath.ts';

export interface PlayableArchModuleSpec {
	kind: ArchModuleKind;
	labelKey: string;
	shortKey: string;
	color: string;
	sx: number;
	sy: number;
	sz: number;
}

export const PLAYABLE_ARCH_MODULES: PlayableArchModuleSpec[] = [
	{
		kind: 'light-bridge',
		labelKey: 'arch.modules.lightBridge',
		shortKey: 'arch.short.lightBridge',
		color: '#00d8ff',
		sx: 4.4,
		sy: 0.55,
		sz: 12.0
	},
	{
		kind: 'firewall-dome',
		labelKey: 'arch.modules.firewallDome',
		shortKey: 'arch.short.firewallDome',
		color: '#d6fbff',
		sx: 8.0,
		sy: 5.2,
		sz: 8.0
	},
	{
		kind: 'energy-pillar',
		labelKey: 'arch.modules.energyPillar',
		shortKey: 'arch.short.energyPillar',
		color: '#00e5ff',
		sx: 2.6,
		sy: 10.0,
		sz: 2.6
	},
	{
		kind: 'glass-deck',
		labelKey: 'arch.modules.glassDeck',
		shortKey: 'arch.short.glassDeck',
		color: '#88e8ff',
		sx: 7.0,
		sy: 0.45,
		sz: 7.0
	},
	{
		kind: 'arch-ramp',
		labelKey: 'arch.modules.archRamp',
		shortKey: 'arch.short.archRamp',
		color: '#ff8a00',
		sx: 4.4,
		sy: 3.8,
		sz: 9.0
	},
	{
		kind: 'relay-tower',
		labelKey: 'arch.modules.relayTower',
		shortKey: 'arch.short.relayTower',
		color: '#00d8ff',
		sx: 6.4,
		sy: 18.0,
		sz: 6.4
	},
	{
		kind: 'data-arch',
		labelKey: 'arch.modules.dataArch',
		shortKey: 'arch.short.dataArch',
		color: '#d6fbff',
		sx: 6.4,
		sy: 5.8,
		sz: 2.4
	}
];

export function getSkyscraperHeight(mod: Pick<ArchModuleDef, 'x' | 'z'>): number {
	const h = Math.abs(Math.imul(Math.round(mod.x) * 73856093 ^ Math.round(mod.z) * 19349663, 1)) % 44;
	return 48 + h; // 48m..91m towering dark-glass spires
}

function rotatedBox(
	mod: ArchModuleDef,
	lx: number,
	lz: number,
	hx: number,
	hz: number,
	baseY: number,
	topY: number
): BoxObstacle {
	const c = Math.cos(mod.ry);
	const s = Math.sin(mod.ry);
	const wx = mod.x + lx * c + lz * s;
	const wz = mod.z - lx * s + lz * c;
	const extX = Math.abs(hx * c) + Math.abs(hz * s);
	const extZ = Math.abs(hx * s) + Math.abs(hz * c);
	return {
		minX: wx - extX,
		maxX: wx + extX,
		minZ: wz - extZ,
		maxZ: wz + extZ,
		baseY,
		topY
	};
}

/**
 * Generates accurate 3D BoxObstacle physics (enterable skyscraper glass lobbies,
 * driveable skyways, Outlands glass safehouses, sloped ramps, and rooftop helipads).
 */
export function buildModuleObstacles(mod: ArchModuleDef): BoxObstacle[] {
	const y = mod.y;
	switch (mod.kind) {
		case 'light-bridge':
			return [rotatedBox(mod, 0, 0, 2.2, 6.0, y, y + 0.55)];
		case 'glass-deck':
			return [rotatedBox(mod, 0, 0, 3.5, 3.5, y, y + 0.45)];
		case 'arch-ramp': {
			const box = rotatedBox(mod, 0, 0, 2.2, 4.5, y, y + 3.8);
			box.slopeDirX = -Math.sin(mod.ry);
			box.slopeDirZ = -Math.cos(mod.ry);
			return [box];
		}
		case 'firewall-dome':
			return [
				rotatedBox(mod, 0, 0, 3.8, 3.8, y - 0.1, y + 0.2),
				rotatedBox(mod, -3.45, 0, 0.35, 3.8, y, y + 4.7),
				rotatedBox(mod, 3.45, 0, 0.35, 3.8, y, y + 4.7),
				rotatedBox(mod, 0, -3.45, 3.8, 0.35, y, y + 4.7),
				rotatedBox(mod, 0, 0, 4.0, 4.0, y + 4.5, y + 5.2)
			];
		case 'relay-tower':
			return [
				rotatedBox(mod, 0, 0, 2.2, 2.2, y, y + 17.4),
				rotatedBox(mod, 0, 0, 3.2, 3.2, y + 17.4, y + 18.0)
			];
		case 'energy-pillar':
			return [rotatedBox(mod, 0, 0, 0.85, 0.85, y, y + 9.5)];
		case 'data-arch':
			return [
				rotatedBox(mod, -2.7, 0, 0.5, 1.2, y, y + 5.8),
				rotatedBox(mod, 2.7, 0, 0.5, 1.2, y, y + 5.8),
				rotatedBox(mod, 0, 0, 3.2, 1.2, y + 4.8, y + 5.8)
			];
		case 'vault-tunnel':
			return [
				rotatedBox(mod, -3.3, 0, 0.5, 6.5, y, y + 5.4),
				rotatedBox(mod, 3.3, 0, 0.5, 6.5, y, y + 5.4),
				rotatedBox(mod, 0, 0, 3.8, 6.5, y + 4.9, y + 5.9)
			];
		case 'corrupt-prism':
			return [rotatedBox(mod, 0, 0, 1.25, 1.25, y - 1.2, y + 1.6)];
		case 'skyscraper-spire': {
			const h = getSkyscraperHeight(mod);
			return [
				// Enterable backlit glass lobby + central pass-through gallery + rooftop pad
				rotatedBox(mod, 0, 0, 5.8, 5.8, y - 0.1, y + 0.18),
				rotatedBox(mod, -4.6, 0, 1.2, 5.8, y, y + 5.6),
				rotatedBox(mod, 4.6, 0, 1.2, 5.8, y, y + 5.6),
				rotatedBox(mod, 0, 0, 6.0, 6.0, y + 5.5, y + 6.2),
				rotatedBox(mod, 0, 0, 5.4, 5.4, y + 6.2, y + h - 0.6),
				rotatedBox(mod, 0, 0, 6.2, 6.2, y + h - 0.6, y + h)
			];
		}
		case 'skyway-span':
			// Driveable 26m twin-lane elevated highway deck + low curb barriers
			return [
				rotatedBox(mod, 0, 0, 3.2, 13.0, y, y + 0.55),
				rotatedBox(mod, -3.05, 0, 0.2, 13.0, y + 0.55, y + 1.05),
				rotatedBox(mod, 3.05, 0, 0.2, 13.0, y + 0.55, y + 1.05)
			];
		case 'glass-safehouse':
			// Outlands minimalist illuminated white-glass shelter (enterable from +Z)
			return [
				rotatedBox(mod, 0, 0, 5.5, 4.5, y - 0.1, y + 0.22),
				rotatedBox(mod, -5.2, 0, 0.3, 4.5, y, y + 4.5),
				rotatedBox(mod, 5.2, 0, 0.3, 4.5, y, y + 4.5),
				rotatedBox(mod, 0, -4.2, 5.5, 0.3, y, y + 4.5),
				rotatedBox(mod, 0, 0, 6.2, 5.2, y + 4.4, y + 5.1)
			];
	}
}

/**
 * Returns outer AABB for fast raycast Decompile targeting.
 */
export function getModulePickBounds(mod: ArchModuleDef): {
	minX: number;
	maxX: number;
	minY: number;
	maxY: number;
	minZ: number;
	maxZ: number;
} {
	const spireH = mod.kind === 'skyscraper-spire' ? getSkyscraperHeight(mod) : 10;
	const dims: Record<ArchModuleKind, { hx: number; minY: number; maxY: number; hz: number }> = {
		'light-bridge': { hx: 2.3, minY: 0, maxY: 1.2, hz: 6.1 },
		'firewall-dome': { hx: 4.1, minY: 0, maxY: 5.4, hz: 4.1 },
		'energy-pillar': { hx: 1.5, minY: 0, maxY: 10.2, hz: 1.5 },
		'glass-deck': { hx: 3.6, minY: 0, maxY: 0.7, hz: 3.6 },
		'arch-ramp': { hx: 2.3, minY: 0, maxY: 4.0, hz: 4.6 },
		'relay-tower': { hx: 3.3, minY: 0, maxY: 18.5, hz: 3.3 },
		'data-arch': { hx: 3.3, minY: 0, maxY: 6.0, hz: 1.3 },
		'vault-tunnel': { hx: 3.9, minY: 0, maxY: 6.1, hz: 6.6 },
		'corrupt-prism': { hx: 1.5, minY: -1.5, maxY: 1.9, hz: 1.5 },
		'skyscraper-spire': { hx: 6.3, minY: 0, maxY: spireH + 1.0, hz: 6.3 },
		'skyway-span': { hx: 3.4, minY: -0.6, maxY: 1.2, hz: 13.1 },
		'glass-safehouse': { hx: 6.3, minY: 0, maxY: 5.2, hz: 5.3 }
	};
	const d = dims[mod.kind];
	const c = Math.abs(Math.cos(mod.ry));
	const s = Math.abs(Math.sin(mod.ry));
	const extX = d.hx * c + d.hz * s;
	const extZ = d.hx * s + d.hz * c;
	return {
		minX: mod.x - extX,
		maxX: mod.x + extX,
		minY: mod.y + d.minY,
		maxY: mod.y + d.maxY,
		minZ: mod.z - extZ,
		maxZ: mod.z + extZ
	};
}
