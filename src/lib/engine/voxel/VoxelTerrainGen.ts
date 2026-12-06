import { fbm2D, noise2D, noise3D, ridge2D, worley3D } from './VoxelNoise.ts';
import {
	localCoordFromWorld,
	packVoxel,
	SECTOR_MAX_Y,
	SECTOR_MIN_Y,
	SECTOR_SX,
	SECTOR_SY,
	SECTOR_SZ,
	SECTOR_VOLUME,
	unpackBlockId,
	VOXEL_FLAG_FLUID,
	VOXEL_FLAG_TRANSPARENT,
	VOXEL_FLAG_UNBREAKABLE,
	VoxelBlockId,
	voxelIndex,
	VoxelSubnet,
	type VoxelDeltaTuple
} from './VoxelTypes.ts';

export type VoxelBiomeId = 'ram-plains' | 'heap-waste' | 'core-monoliths' | 'quarantine';

export interface BiomeSample {
	biome: VoxelBiomeId;
	load: number;
	entropy: number;
	subnet: number;
}

export interface SectorSockets {
	north: boolean;
	south: boolean;
	west: boolean;
	east: boolean;
}

function edgeHash(seed: number, ex: number, ez: number, axis: number): number {
	let h = (seed | 0) ^ Math.imul(ex | 0, 73856093) ^ Math.imul(ez | 0, 19349663) ^ Math.imul(axis + 1, 83492791);
	h = Math.imul(h ^ (h >>> 15), 0x45d9f3b);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * 2x2 Biome Matrix driven by Compute Load x System Entropy rather than temperature/humidity.
 */
export function sampleBiome(wx: number, wz: number, seed: number): BiomeSample {
	// Guarantee RAM Plains around origin plaza
	if (Math.hypot(wx - 8, wz - 8) < 22) {
		return { biome: 'ram-plains', load: -0.6, entropy: -0.7, subnet: VoxelSubnet.SYSTEM };
	}
	const load = fbm2D(wx * 0.0085, wz * 0.0085, seed + 101, 2);
	const entropy = fbm2D(wx * 0.0085, wz * 0.0085, seed + 307, 2);

	if (load < 0 && entropy < 0) {
		return { biome: 'ram-plains', load, entropy, subnet: VoxelSubnet.SYSTEM };
	}
	if (load < 0 && entropy >= 0) {
		return { biome: 'heap-waste', load, entropy, subnet: VoxelSubnet.ARCHIVE };
	}
	if (load >= 0 && entropy < 0) {
		return { biome: 'core-monoliths', load, entropy, subnet: VoxelSubnet.ARCHIVE };
	}
	return { biome: 'quarantine', load, entropy, subnet: VoxelSubnet.QUARANTINE };
}

/**
 * Computes domain-warped, quantized terrace surface height & Data Trench flag at world (wx, wz).
 */
export function sampleSurfaceHeight(
	wx: number,
	wz: number,
	seed: number
): { y: number; inTrench: boolean; biome: BiomeSample } {
	const biome = sampleBiome(wx, wz, seed);

	// Keep spawn sector (0,0) clean and navigable
	if (wx >= 0 && wx < 16 && wz >= 0 && wz < 16) {
		return { y: 0, inTrench: false, biome };
	}

	// Domain warping for angular server/motherboard displacements
	const warpX = noise2D(wx * 0.024, wz * 0.024, seed + 17) * 9.5;
	const warpZ = noise2D(wx * 0.024, wz * 0.024, seed + 53) * 9.5;
	const n = fbm2D((wx + warpX) * 0.022, (wz + warpZ) * 0.022, seed + 71, 3);
	const norm01 = Math.max(0, Math.min(1, n * 0.5 + 0.5));

	let hMax = 4;
	let deltaS = 2;
	if (biome.biome === 'core-monoliths') {
		hMax = 21;
		deltaS = 3;
	} else if (biome.biome === 'heap-waste') {
		hMax = 8;
		deltaS = 2;
	} else if (biome.biome === 'quarantine') {
		hMax = 12;
		deltaS = 3;
	}

	let h = Math.floor((norm01 * hMax) / deltaS) * deltaS;

	// Ridge Noise Data Trenches cutting sharp canyons between monoliths
	const ridge = ridge2D(wx * 0.017, wz * 0.017, seed + 193);
	let inTrench = false;
	if (ridge > 0.89 && Math.hypot(wx - 8, wz - 8) > 18) {
		h = Math.min(h, -4);
		inTrench = true;
	}

	return {
		y: Math.max(SECTOR_MIN_Y + 3, Math.min(SECTOR_MAX_Y - 5, h)),
		inTrench,
		biome
	};
}

/**
 * Shared border socket mask for adjacent 16x16 sectors so PCB streets connect without dead ends.
 */
export function getSectorEdgeSockets(cx: number, cz: number, seed: number): SectorSockets {
	return {
		north: (cx === 0 && cz === 0) || edgeHash(seed, cx, cz, 0) > 0.34,
		south: (cx === 0 && cz === 0) || edgeHash(seed, cx, cz + 1, 0) > 0.34,
		west: (cx === 0 && cz === 0) || edgeHash(seed, cx, cz, 1) > 0.34,
		east: (cx === 0 && cz === 0) || edgeHash(seed, cx + 1, cz, 1) > 0.34
	};
}

function setV(voxels: Uint32Array, lx: number, wy: number, lz: number, packed: number): void {
	if (lx < 0 || lx >= SECTOR_SX || lz < 0 || lz >= SECTOR_SZ) return;
	const ly = wy - SECTOR_MIN_Y;
	if (ly < 0 || ly >= SECTOR_SY) return;
	voxels[voxelIndex(lx, ly, lz)] = packed >>> 0;
}

function getV(voxels: Uint32Array, lx: number, wy: number, lz: number): number {
	if (lx < 0 || lx >= SECTOR_SX || lz < 0 || lz >= SECTOR_SZ) return 0;
	const ly = wy - SECTOR_MIN_Y;
	if (ly < 0 || ly >= SECTOR_SY) return 0;
	return voxels[voxelIndex(lx, ly, lz)];
}

/**
 * Generates a full 16x48x16 bit-packed Memory Sector (`Y: -16..+31`) with
 * monolith terraces, data trenches, spaghetti + Voronoi deep caves,
 * RAM glass floor windows, WFC street sockets & delta diffs.
 */
export function generateVoxelSector(
	cx: number,
	cz: number,
	seed: number,
	deltas?: readonly VoxelDeltaTuple[]
): Uint32Array {
	const voxels = new Uint32Array(SECTOR_VOLUME);
	const originX = cx * SECTOR_SX;
	const originZ = cz * SECTOR_SZ;
	const heightMap = new Int8Array(SECTOR_SX * SECTOR_SZ);
	const centerBiome = sampleBiome(originX + 8, originZ + 8, seed);

	// 1. Columns + Underground Spaghetti/Voronoi Caves + Root Bedrock
	for (let lz = 0; lz < SECTOR_SZ; lz++) {
		const wz = originZ + lz;
		for (let lx = 0; lx < SECTOR_SX; lx++) {
			const wx = originX + lx;
			const surf = sampleSurfaceHeight(wx, wz, seed);
			heightMap[lz * SECTOR_SX + lx] = surf.y;

			// Unbreakable Root Bedrock at Y = -16
			setV(
				voxels,
				lx,
				SECTOR_MIN_Y,
				lz,
				packVoxel(VoxelBlockId.ANTHRACITE, 0, 15, 0, surf.biome.subnet, VOXEL_FLAG_UNBREAKABLE)
			);

			for (let wy = SECTOR_MIN_Y + 1; wy <= surf.y; wy++) {
				// Deep Memory Cave carving (Y: -14..-2)
				if (wy <= -2 && wy >= -14 && wy <= surf.y - 2) {
					const sp1 = noise3D(wx * 0.055, wy * 0.09, wz * 0.055, seed + 211);
					const sp2 = noise3D(wx * 0.055 + 31.4, wy * 0.09, wz * 0.055 - 19.7, seed + 503);
					const isSpaghetti = Math.abs(sp1) < 0.092 && Math.abs(sp2) < 0.092;
					const isVoronoiHall = worley3D(wx * 0.068, wy * 0.11, wz * 0.068, seed + 401) < 0.34;
					if (isSpaghetti || isVoronoiHall) {
						if (wy === -14) {
							// Glowing liquid data river at deepest cave floor
							setV(
								voxels,
								lx,
								wy,
								lz,
								packVoxel(VoxelBlockId.DATA_FLUID, 11, 15, 0, VoxelSubnet.SYSTEM, VOXEL_FLAG_FLUID | VOXEL_FLAG_TRANSPARENT)
							);
						}
						continue;
					}
				}

				// Subsurface bedrock/anthracite vs surface biome top layer
				let blockId: number = VoxelBlockId.ANTHRACITE;
				let signal = 0;
				let flags = 0;
				const sub = surf.biome.subnet;

				if (wy === surf.y) {
					if (surf.inTrench) {
						blockId = VoxelBlockId.DATA_FLUID;
						signal = 12;
						flags = VOXEL_FLAG_FLUID | VOXEL_FLAG_TRANSPARENT;
					} else if (surf.biome.biome === 'ram-plains') {
						// Translucent Dark Glass floor windows letting player glimpse cave streams below
						const win = (Math.abs(lx - 4) <= 1 || Math.abs(lx - 11) <= 1) && lz >= 2 && lz <= 13 && Math.abs(wy) <= 1;
						if (win) {
							blockId = VoxelBlockId.DARK_GLASS;
							signal = 3;
							flags = VOXEL_FLAG_TRANSPARENT;
						}
					} else if (surf.biome.biome === 'core-monoliths') {
						blockId = wy >= 6 ? VoxelBlockId.ARCHIVE_MONOLITH : VoxelBlockId.ANTHRACITE;
						signal = wy >= 9 ? 5 : 1;
					} else if (surf.biome.biome === 'heap-waste') {
						blockId = ((wx + wz) & 3) === 0 ? VoxelBlockId.ARCHIVE_MONOLITH : VoxelBlockId.ANTHRACITE;
						signal = 3;
					} else if (surf.biome.biome === 'quarantine') {
						blockId = ((wx ^ wz) & 3) === 0 ? VoxelBlockId.CORRUPT_VOXEL : VoxelBlockId.ANTHRACITE;
						signal = blockId === VoxelBlockId.CORRUPT_VOXEL ? 9 : 2;
					}
				} else if (wy < -2 && ((wx + wy + wz) & 7) === 0 && surf.biome.biome === 'quarantine') {
					blockId = VoxelBlockId.CORRUPT_VOXEL;
					signal = 7;
				}

				setV(voxels, lx, wy, lz, packVoxel(blockId, signal, 15, 0, sub, flags));
			}

			// Quarantine floating sky shards above surface
			if (surf.biome.biome === 'quarantine') {
				const fVal = noise3D(wx * 0.14, 7.5, wz * 0.14, seed + 881);
				if (fVal > 0.56) {
					const floatY = Math.min(SECTOR_MAX_Y - 2, surf.y + 6 + Math.floor((fVal - 0.56) * 14));
					setV(
						voxels,
						lx,
						floatY,
						lz,
						packVoxel(
							lx === 8 && lz === 8 ? VoxelBlockId.CORRUPT_CORE : VoxelBlockId.CORRUPT_VOXEL,
							12,
							12,
							0,
							VoxelSubnet.QUARANTINE,
							0
						)
					);
				}
			}
		}
	}

	// 2. Socket-Based WFC PCB Street Routing (connects active N/E/S/W sector sockets seamlessly)
	const sockets = getSectorEdgeSockets(cx, cz, seed);
	const streetSubnet = centerBiome.subnet;
	const layTraceTile = (lx: number, lz: number) => {
		const sy = heightMap[lz * SECTOR_SX + lx];
		if (sy < -2 || sy > 18) return;
		const existing = getV(voxels, lx, sy, lz);
		if (unpackBlockId(existing) === VoxelBlockId.DATA_FLUID) return;
		setV(voxels, lx, sy, lz, packVoxel(VoxelBlockId.PCB_TRACE, 12, 15, 0, streetSubnet, 0));
	};

	const hasAnySocket = sockets.north || sockets.south || sockets.west || sockets.east;
	if (hasAnySocket) {
		if (sockets.north) {
			for (let lz = 0; lz <= 8; lz++) {
				layTraceTile(7, lz);
				layTraceTile(8, lz);
			}
		}
		if (sockets.south) {
			for (let lz = 7; lz < SECTOR_SZ; lz++) {
				layTraceTile(7, lz);
				layTraceTile(8, lz);
			}
		}
		if (sockets.west) {
			for (let lx = 0; lx <= 8; lx++) {
				layTraceTile(lx, 7);
				layTraceTile(lx, 8);
			}
		}
		if (sockets.east) {
			for (let lx = 7; lx < SECTOR_SX; lx++) {
				layTraceTile(lx, 7);
				layTraceTile(lx, 8);
			}
		}
	}

	// 3. Modular WFC Structures on Flat Sector Corners (never overlapping central streets 7..8)
	const buildSeed = edgeHash(seed, cx, cz, 7);
	if ((cx === 0 && cz === 0) || (centerBiome.biome !== 'core-monoliths' && buildSeed > 0.42)) {
		const cornerY = heightMap[2 * SECTOR_SX + 2];
		if (cornerY >= 0 && cornerY <= 12) {
			// Hollow Firewall Shelter booth (open door facing +Z street)
			for (let dx = 1; dx <= 5; dx++) {
				for (let dz = 1; dz <= 5; dz++) {
					for (let dy = 1; dy <= 4; dy++) {
						const isEdgeX = dx === 1 || dx === 5;
						const isEdgeZ = dz === 1 || dz === 5;
						const isRoof = dy === 4;
						const isDoor = dz === 5 && dx >= 2 && dx <= 4 && dy <= 3;
						if (isDoor) continue;
						if (isEdgeX || isEdgeZ || isRoof) {
							const bId =
								isRoof && dx === 3 && dz === 3
									? VoxelBlockId.ENERGY_COLUMN
									: !isRoof && (dx === 1 || dx === 5) && dz === 3 && dy === 2
										? VoxelBlockId.DARK_GLASS
										: VoxelBlockId.FIREWALL_SHELL;
							const flg = bId === VoxelBlockId.DARK_GLASS ? VOXEL_FLAG_TRANSPARENT : 0;
							setV(
								voxels,
								dx,
								cornerY + dy,
								dz,
								packVoxel(bId, bId === VoxelBlockId.ENERGY_COLUMN ? 15 : 6, 15, 0, VoxelSubnet.SYSTEM, flg)
							);
						}
					}
				}
			}
		}
	}

	if ((cx === 0 && cz === 0) || buildSeed < 0.65) {
		const colY = heightMap[12 * SECTOR_SX + 12];
		if (colY >= 0 && colY <= 18) {
			// Garbage-Collector Energy Column Pillar at SE quadrant
			for (let dy = 1; dy <= 5; dy++) {
				setV(voxels, 12, colY + dy, 12, packVoxel(VoxelBlockId.ENERGY_COLUMN, 15, 15, 0, VoxelSubnet.USER, 0));
			}
			for (const [bx, bz] of [
				[11, 12],
				[13, 12],
				[12, 11],
				[12, 13]
			]) {
				setV(voxels, bx, colY + 5, bz, packVoxel(VoxelBlockId.PCB_TRACE, 12, 15, 0, VoxelSubnet.USER, 0));
			}
		}
	}

	// 4. Apply Delta Modifications inside this Sector
	if (deltas && deltas.length > 0) {
		for (let i = 0; i < deltas.length; i++) {
			const [dx, dy, dz, val] = deltas[i];
			const lc = localCoordFromWorld(dx, dy, dz);
			if (lc.cx === cx && lc.cz === cz && lc.ly >= 0 && lc.ly < SECTOR_SY) {
				voxels[voxelIndex(lc.lx, lc.ly, lc.lz)] = val >>> 0;
			}
		}
	}

	// 5. Compute 4-way PCB TopologyMask so connected traces carry topology bits
	for (let ly = 0; ly < SECTOR_SY; ly++) {
		for (let lz = 0; lz < SECTOR_SZ; lz++) {
			for (let lx = 0; lx < SECTOR_SX; lx++) {
				const idx = voxelIndex(lx, ly, lz);
				const v = voxels[idx];
				if ((v & 0xff) !== VoxelBlockId.PCB_TRACE) continue;
				let mask = 0;
				if (lz > 0 && (voxels[voxelIndex(lx, ly, lz - 1)] & 0xff) === VoxelBlockId.PCB_TRACE) mask |= 1;
				if (lx < SECTOR_SX - 1 && (voxels[voxelIndex(lx + 1, ly, lz)] & 0xff) === VoxelBlockId.PCB_TRACE) mask |= 2;
				if (lz < SECTOR_SZ - 1 && (voxels[voxelIndex(lx, ly, lz + 1)] & 0xff) === VoxelBlockId.PCB_TRACE) mask |= 4;
				if (lx > 0 && (voxels[voxelIndex(lx - 1, ly, lz)] & 0xff) === VoxelBlockId.PCB_TRACE) mask |= 8;
				voxels[idx] = ((v & ~(0x0f << 16)) | ((mask & 0x0f) << 16)) >>> 0;
			}
		}
	}

	return voxels;
}
