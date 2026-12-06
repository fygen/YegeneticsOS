import { fbm2D, noise2D, ridge2D } from '../voxel/VoxelNoise.ts';

export const ARCH_SECTOR_SIZE = 32;
export const ARCH_GRID_STEP = 2; // 17x17 smooth vertices per 32x32m sector

export type ArchBiomeId = 'ram-plains' | 'core-monoliths' | 'heap-waste' | 'quarantine';

export type ArchModuleKind =
	| 'light-bridge'
	| 'firewall-dome'
	| 'energy-pillar'
	| 'glass-deck'
	| 'arch-ramp'
	| 'relay-tower'
	| 'data-arch'
	| 'vault-tunnel'
	| 'corrupt-prism'
	| 'skyscraper-spire'
	| 'skyway-span'
	| 'glass-safehouse';

export interface ArchModuleDef {
	id: string;
	kind: ArchModuleKind;
	x: number;
	y: number;
	z: number;
	ry: number;
	color?: string;
	procedural?: boolean;
}

export interface ArchTerrainSample {
	y: number;
	biome: ArchBiomeId;
	load: number;
	entropy: number;
	roadWeight: number;
	glassWeight: number;
	trenchWeight: number;
	subnet: number;
}

export interface ArchSectorSockets {
	north: boolean;
	south: boolean;
	west: boolean;
	east: boolean;
}

function clamp01(t: number): number {
	return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

function smooth01(t: number): number {
	const c = clamp01(t);
	return c * c * (3 - 2 * c);
}

function edgeHash(seed: number, ex: number, ez: number, axis: number): number {
	let h = (seed | 0) ^ Math.imul(ex | 0, 73856093) ^ Math.imul(ez | 0, 19349663) ^ Math.imul(axis + 1, 83492791);
	h = Math.imul(h ^ (h >>> 15), 0x45d9f3b);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function worldToArchSector(wx: number, wz: number): { cx: number; cz: number } {
	return {
		cx: Math.floor((wx + ARCH_SECTOR_SIZE * 0.5) / ARCH_SECTOR_SIZE),
		cz: Math.floor((wz + ARCH_SECTOR_SIZE * 0.5) / ARCH_SECTOR_SIZE)
	};
}

/**
 * Symmetric WFC edge sockets so highway traces connect seamlessly across 32x32m borders.
 */
function isEdgeOpen(seed: number, ex: number, ez: number, axis: number): boolean {
	if (axis === 0 && ex === 0 && (ez === 0 || ez === 1)) return true;
	if (axis === 1 && ez === 0 && (ex === 0 || ex === 1)) return true;
	return edgeHash(seed, ex, ez, axis) > 0.36;
}

export function getArchSectorSockets(cx: number, cz: number, seed: number): ArchSectorSockets {
	return {
		north: isEdgeOpen(seed, cx, cz, 0),
		south: isEdgeOpen(seed, cx, cz + 1, 0),
		west: isEdgeOpen(seed, cx, cz, 1),
		east: isEdgeOpen(seed, cx + 1, cz, 1)
	};
}

/**
 * 2x2 Spatial Biome Matrix (Compute Load x System Entropy).
 */
export function sampleArchBiome(
	wx: number,
	wz: number,
	seed: number
): { biome: ArchBiomeId; load: number; entropy: number; subnet: number } {
	if (Math.hypot(wx, wz) < 26) {
		return { biome: 'ram-plains', load: -0.6, entropy: -0.6, subnet: 0 };
	}
	const load = fbm2D(wx * 0.0055, wz * 0.0055, seed + 101, 2);
	const entropy = fbm2D(wx * 0.0055, wz * 0.0055, seed + 307, 2);

	if (load < 0 && entropy < 0) return { biome: 'ram-plains', load, entropy, subnet: 0 };
	if (load >= 0 && entropy < 0) return { biome: 'core-monoliths', load, entropy, subnet: 1 };
	if (load < 0 && entropy >= 0) return { biome: 'heap-waste', load, entropy, subnet: 3 };
	return { biome: 'quarantine', load, entropy, subnet: 2 };
}

/**
 * Continuous sculpted heightfield & shader attribute weights at world (wx, wz).
 * Shared by terrain geometry, O(1) walking/driving physics, module placement, and bots.
 */
export function sampleArchTerrain(wx: number, wz: number, seed: number): ArchTerrainSample {
	const bio = sampleArchBiome(wx, wz, seed);
	const distOrigin = Math.hypot(wx, wz);

	// Smooth 2x2 biome weights so borders never tear into vertical cliffs
	const wCore = smooth01((bio.load + 0.14) / 0.28);
	const wEntropy = smooth01((bio.entropy + 0.14) / 0.28);
	const wRam = (1 - wCore) * (1 - wEntropy);
	const wCoreMon = wCore * (1 - wEntropy);
	const wHeap = (1 - wCore) * wEntropy;
	const wQuar = wCore * wEntropy;

	// Domain warp for angular motherboard-like slopes
	const warpX = noise2D(wx * 0.018, wz * 0.018, seed + 19) * 8.0;
	const warpZ = noise2D(wx * 0.018, wz * 0.018, seed + 53) * 8.0;
	const sx = wx + warpX;
	const sz = wz + warpZ;

	// 1. RAM Plains + smooth Data Canyon rivers
	const plainBase = fbm2D(sx * 0.012, sz * 0.012, seed + 71, 2) * 1.1;
	const canyonRidge = ridge2D(sx * 0.017, sz * 0.017, seed + 613);
	const canyonCut = smooth01((canyonRidge - 0.8) / 0.16);
	const hRam = plainBase - canyonCut * 3.8;

	// 2. Core Monoliths: beveled architectural plateaus (smooth terrace curves, no cube stairs)
	const monoN = fbm2D(sx * 0.015, sz * 0.015, seed + 197, 3) * 0.5 + 0.5;
	const terraceLevels = 4.0;
	const scaled = clamp01(monoN) * terraceLevels;
	const tier = Math.floor(scaled);
	const frac = scaled - tier;
	const beveled = tier + smooth01((frac - 0.62) / 0.38);
	const hMonolith = (beveled / terraceLevels) * 16.5;

	// 3. Heap Waste / Deep Memory: smooth sub-grid ramp basins (-8m vaults)
	const vaultRidge = ridge2D(sx * 0.014, sz * 0.014, seed + 409);
	const vaultDepth = smooth01((vaultRidge - 0.66) / 0.24);
	const hHeap = fbm2D(wx * 0.016, wz * 0.016, seed + 229, 2) * 1.6 - vaultDepth * 8.0;

	// 4. Obsidian Outlands (quarantine biome): sharp basalt peaks up to +14m & jagged fracture valleys
	const outPeak = ridge2D(sx * 0.024, sz * 0.024, seed + 773);
	const outSec = ridge2D(sx * 0.048, sz * 0.048, seed + 887);
	const quarCut = smooth01((outSec - 0.84) / 0.14);
	const hQuar = Math.pow(outPeak, 1.35) * 14.0 - quarCut * 4.8;

	let rawY = wRam * hRam + wCoreMon * hMonolith + wHeap * hHeap + wQuar * hQuar;

	// Cardinal WFC Highway trace weight within current sector
	const { cx, cz } = worldToArchSector(wx, wz);
	const sockets = getArchSectorSockets(cx, cz, seed);
	const localX = wx - cx * ARCH_SECTOR_SIZE;
	const localZ = wz - cz * ARCH_SECTOR_SIZE;

	let roadWeight = 0;
	const onCenterCross = Math.abs(localX) < 2.3 && Math.abs(localZ) < 2.3;
	const onNorth = sockets.north && localZ <= 0 && Math.abs(localX) < 2.1;
	const onSouth = sockets.south && localZ >= 0 && Math.abs(localX) < 2.1;
	const onWest = sockets.west && localX <= 0 && Math.abs(localZ) < 2.1;
	const onEast = sockets.east && localX >= 0 && Math.abs(localZ) < 2.1;
	if (onCenterCross || onNorth || onSouth || onWest || onEast) {
		const distAxis = Math.min(Math.abs(localX), Math.abs(localZ));
		roadWeight = clamp01(1 - distAxis / 2.2);
	}

	// Sub-Grid Dark Glass skylight bands alongside RAM Plains highways
	let glassWeight = 0;
	if (wRam > 0.35 && canyonCut < 0.25 && roadWeight < 0.2) {
		const inGlassSide =
			(Math.abs(localX) > 4.2 && Math.abs(localX) < 7.8 && Math.abs(localZ) < 12) ||
			(Math.abs(localZ) > 4.2 && Math.abs(localZ) < 7.8 && Math.abs(localX) < 12);
		if (inGlassSide) {
			glassWeight = smooth01((wRam - 0.35) / 0.4) * 0.9;
		}
	}

	const trenchWeight = clamp01(wRam * canyonCut + wQuar * quarCut * 0.9 + wHeap * vaultDepth * 0.65);

	// Guarantee flat, crisp welcoming Plaza at origin (dist < 22m)
	const originBlend = smooth01((distOrigin - 17.0) / 10.0);
	rawY *= originBlend;

	// Gently level highways where slopes aren't extreme
	if (roadWeight > 0.25 && wCoreMon < 0.6) {
		const centerH = Math.round(rawY / 2.5) * 2.5;
		rawY = rawY * (1 - roadWeight * 0.35) + centerH * (roadWeight * 0.35);
	}

	return {
		y: Math.round(rawY * 1000) / 1000 || 0,
		biome: bio.biome,
		load: bio.load,
		entropy: bio.entropy,
		roadWeight,
		glassWeight,
		trenchWeight,
		subnet: bio.subnet
	};
}

/**
 * Generates deterministic bespoke 3D architectural structures for a 32x32m sector.
 */
export function generateSectorArchModules(cx: number, cz: number, seed: number): ArchModuleDef[] {
	const out: ArchModuleDef[] = [];
	const centerX = cx * ARCH_SECTOR_SIZE;
	const centerZ = cz * ARCH_SECTOR_SIZE;

	if (cx === 0 && cz === 0) {
		// Curated Cinematic Metropolis Plaza: monumental skyscrapers + overhead skyway + open boulevard
		out.push(
			{ id: 'proc:0:0:spire-w', kind: 'skyscraper-spire', x: -15, y: 0, z: -10, ry: Math.PI * 0.5, procedural: true },
			{ id: 'proc:0:0:spire-e', kind: 'skyscraper-spire', x: 15, y: 0, z: -10, ry: -Math.PI * 0.5, procedural: true },
			{ id: 'proc:0:0:skyway-n', kind: 'skyway-span', x: 0, y: 13.5, z: -15, ry: Math.PI * 0.5, procedural: true },
			{ id: 'proc:0:0:0', kind: 'firewall-dome', x: -12, y: 0, z: 8, ry: Math.PI * 0.5, procedural: true },
			{ id: 'proc:0:0:1', kind: 'energy-pillar', x: 11, y: 0, z: -2, ry: 0, procedural: true },
			{ id: 'proc:0:0:2', kind: 'energy-pillar', x: -10, y: 0, z: 14, ry: Math.PI * 0.25, procedural: true },
			{ id: 'proc:0:0:3', kind: 'data-arch', x: 0, y: 0, z: -10, ry: 0, procedural: true },
			{ id: 'proc:0:0:4', kind: 'arch-ramp', x: 11, y: 0, z: 9, ry: 0, procedural: true },
			{ id: 'proc:0:0:5', kind: 'glass-deck', x: 11, y: 3.6, z: 2, ry: 0, procedural: true }
		);
		return out;
	}

	const h1 = edgeHash(seed, cx, cz, 11);
	const h2 = edgeHash(seed, cx, cz, 23);
	const h3 = edgeHash(seed, cx, cz, 37);
	const centerSample = sampleArchTerrain(centerX, centerZ, seed);
	const sockets = getArchSectorSockets(cx, cz, seed);

	// Highway Portal Arch across open northern avenue
	if (sockets.north && h1 > 0.48) {
		const ay = sampleArchTerrain(centerX, centerZ - 11, seed).y;
		out.push({
			id: `proc:${cx}:${cz}:arch`,
			kind: 'data-arch',
			x: centerX,
			y: ay,
			z: centerZ - 11,
			ry: 0,
			procedural: true
		});
	}

	if (centerSample.biome === 'ram-plains') {
		// Metropolis Core: towering smoked-glass skyscrapers flanking mirror boulevards + 13.5m skyways
		const sideSign = h1 > 0.5 ? 1 : -1;
		const sx = centerX + sideSign * 13;
		const sz = centerZ - 8;
		out.push({
			id: `proc:${cx}:${cz}:spire`,
			kind: 'skyscraper-spire',
			x: sx,
			y: sampleArchTerrain(sx, sz, seed).y,
			z: sz,
			ry: sideSign > 0 ? -Math.PI * 0.5 : Math.PI * 0.5,
			procedural: true
		});
		if (h2 > 0.38) {
			out.push({
				id: `proc:${cx}:${cz}:skyway`,
				kind: 'skyway-span',
				x: centerX,
				y: centerSample.y + 13.5,
				z: centerZ + (h3 > 0.5 ? 6 : -6),
				ry: h1 > 0.5 ? Math.PI * 0.5 : 0,
				procedural: true
			});
		}
		if (h3 > 0.5) {
			const fx = centerX - sideSign * 11;
			const fz = centerZ + 9;
			out.push({
				id: `proc:${cx}:${cz}:fw`,
				kind: 'firewall-dome',
				x: fx,
				y: sampleArchTerrain(fx, fz, seed).y,
				z: fz,
				ry: Math.floor(h2 * 4) * (Math.PI * 0.5),
				procedural: true
			});
		}
	} else if (centerSample.biome === 'core-monoliths') {
		// Spire District: ultra-tall amber/cyan monolith skyscrapers + high sky bridges + rooftop landing pads
		const tx = centerX + (h1 > 0.5 ? 10 : -10);
		const tz = centerZ - 8;
		const ty = sampleArchTerrain(tx, tz, seed).y;
		out.push({
			id: `proc:${cx}:${cz}:spire`,
			kind: 'skyscraper-spire',
			x: tx,
			y: ty,
			z: tz,
			ry: h1 > 0.5 ? -Math.PI * 0.5 : Math.PI * 0.5,
			color: '#ff8400',
			procedural: true
		});
		const tx2 = centerX - (h1 > 0.5 ? 10 : -10);
		const ty2 = sampleArchTerrain(tx2, centerZ + 8, seed).y;
		out.push({
			id: `proc:${cx}:${cz}:tw1`,
			kind: 'relay-tower',
			x: tx2,
			y: ty2,
			z: centerZ + 8,
			ry: 0,
			procedural: true
		});
		if (h2 > 0.3) {
			out.push({
				id: `proc:${cx}:${cz}:br`,
				kind: 'light-bridge',
				x: tx2,
				y: ty2 + 11.5,
				z: centerZ,
				ry: 0,
				procedural: true
			});
			const gy = sampleArchTerrain(tx2, centerZ - 8, seed).y;
			out.push({
				id: `proc:${cx}:${cz}:deck`,
				kind: 'glass-deck',
				x: tx2,
				y: Math.max(ty2 + 11.5, gy + 0.5),
				z: centerZ - 8,
				ry: 0,
				procedural: true
			});
		}
	} else if (centerSample.biome === 'heap-waste') {
		// Sub-Grid Transit: sleek subterranean arched vault tunnels + monolith pylons
		const vy = sampleArchTerrain(centerX, centerZ + 4, seed).y;
		out.push({
			id: `proc:${cx}:${cz}:vault`,
			kind: 'vault-tunnel',
			x: centerX,
			y: vy,
			z: centerZ + 4,
			ry: h1 > 0.5 ? 0 : Math.PI * 0.5,
			procedural: true
		});
		if (h2 > 0.38) {
			const py = sampleArchTerrain(centerX - 11, centerZ - 9, seed).y;
			out.push({
				id: `proc:${cx}:${cz}:ep`,
				kind: 'energy-pillar',
				x: centerX - 11,
				y: py,
				z: centerZ - 9,
				ry: 0,
				procedural: true
			});
		}
	} else {
		// Obsidian Outlands: enterable minimalist backlit white-glass Safehouse + floating Amber/Crimson Prisms
		const sx = centerX + (h1 > 0.5 ? 9 : -9);
		const sz = centerZ - 8;
		out.push({
			id: `proc:${cx}:${cz}:safe`,
			kind: 'glass-safehouse',
			x: sx,
			y: sampleArchTerrain(sx, sz, seed).y,
			z: sz,
			ry: Math.floor(h2 * 4) * (Math.PI * 0.5),
			procedural: true
		});

		const px1 = centerX + (h1 - 0.5) * 14;
		const pz1 = centerZ + (h2 - 0.5) * 14;
		const py1 = sampleArchTerrain(px1, pz1, seed).y;
		out.push({
			id: `proc:${cx}:${cz}:prism1`,
			kind: 'corrupt-prism',
			x: px1,
			y: py1 + 2.8,
			z: pz1,
			ry: h3 * Math.PI,
			color: '#ff5500',
			procedural: true
		});
		if (h3 > 0.35) {
			const px2 = centerX - (h2 - 0.5) * 14;
			const pz2 = centerZ + 8;
			const py2 = sampleArchTerrain(px2, pz2, seed).y;
			out.push({
				id: `proc:${cx}:${cz}:prism2`,
				kind: 'corrupt-prism',
				x: px2,
				y: py2 + 3.4,
				z: pz2,
				ry: h1 * Math.PI,
				color: '#ff5500',
				procedural: true
			});
		}
	}

	return out;
}
