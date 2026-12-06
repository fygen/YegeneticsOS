import {
	isVoxelOpaque,
	isVoxelSolid,
	isVoxelTranslucent,
	SECTOR_MIN_Y,
	SECTOR_SX,
	SECTOR_SY,
	SECTOR_SZ,
	unpackBlockId,
	unpackSignal,
	unpackSubnet,
	VoxelBlockId,
	voxelIndex,
	VoxelSubnet
} from './VoxelTypes.ts';

export interface VoxelMeshBuffers {
	positions: Float32Array;
	normals: Float32Array;
	colors: Float32Array;
	meta: Float32Array; // vec4(aoNorm, emissive, blockId, signalNorm)
	indices: Uint32Array;
}

export interface SectorMeshOutput {
	opaque: VoxelMeshBuffers;
	translucent: VoxelMeshBuffers;
}

export interface SectorNeighbors {
	nx?: Uint32Array;
	px?: Uint32Array;
	nz?: Uint32Array;
	pz?: Uint32Array;
}

function sampleVoxel(
	voxels: Uint32Array,
	x: number,
	y: number,
	z: number,
	neighbors?: SectorNeighbors
): number {
	if (y < 0 || y >= SECTOR_SY) return 0;
	if (x < 0) return neighbors?.nx ? neighbors.nx[voxelIndex(x + SECTOR_SX, y, z)] : 0;
	if (x >= SECTOR_SX) return neighbors?.px ? neighbors.px[voxelIndex(x - SECTOR_SX, y, z)] : 0;
	if (z < 0) return neighbors?.nz ? neighbors.nz[voxelIndex(x, y, z + SECTOR_SZ)] : 0;
	if (z >= SECTOR_SZ) return neighbors?.pz ? neighbors.pz[voxelIndex(x, y, z - SECTOR_SZ)] : 0;
	return voxels[voxelIndex(x, y, z)];
}

function getBlockAppearance(
	v: number,
	normalY: number
): { r: number; g: number; b: number; emissive: number } {
	const id = unpackBlockId(v);
	const subnet = unpackSubnet(v);
	const sig = unpackSignal(v) / 15;

	// Subnet tint
	let sr = 0.0;
	let sg = 0.94;
	let sb = 1.0;
	if (subnet === VoxelSubnet.ARCHIVE) {
		sr = 1.0;
		sg = 0.67;
		sb = 0.0;
	} else if (subnet === VoxelSubnet.QUARANTINE) {
		sr = 1.0;
		sg = 0.2;
		sb = 0.4;
	} else if (subnet === VoxelSubnet.USER) {
		sr = 0.0;
		sg = 1.0;
		sb = 0.62;
	}

	if (id === VoxelBlockId.ANTHRACITE) {
		// 80% dark matte obsidian/anthracite surface
		return { r: 0.055, g: 0.078, b: 0.115, emissive: 0.08 + sig * 0.12 };
	}
	if (id === VoxelBlockId.PCB_TRACE) {
		const isTop = normalY > 0.5;
		return {
			r: isTop ? sr * 0.65 + 0.05 : 0.07,
			g: isTop ? sg * 0.65 + 0.07 : 0.09,
			b: isTop ? sb * 0.65 + 0.1 : 0.13,
			emissive: (isTop ? 0.85 : 0.35) + sig * 0.45
		};
	}
	if (id === VoxelBlockId.DARK_GLASS) {
		return { r: 0.04, g: 0.32, b: 0.45, emissive: 0.22 + sig * 0.2 };
	}
	if (id === VoxelBlockId.DATA_FLUID) {
		return { r: 0.0, g: 0.92, b: 0.88, emissive: 1.05 };
	}
	if (id === VoxelBlockId.ARCHIVE_MONOLITH) {
		return { r: 0.14, g: 0.11, b: 0.07, emissive: 0.25 + sig * 0.35 };
	}
	if (id === VoxelBlockId.FIREWALL_SHELL) {
		return { r: 0.04, g: 0.16, b: 0.26, emissive: 0.42 + sig * 0.3 };
	}
	if (id === VoxelBlockId.ENERGY_COLUMN) {
		return { r: sr * 0.8, g: sg * 0.95, b: sb * 0.85, emissive: 1.15 };
	}
	if (id === VoxelBlockId.CORRUPT_VOXEL || id === VoxelBlockId.CORRUPT_CORE) {
		return { r: 0.92, g: 0.12, b: 0.34, emissive: id === VoxelBlockId.CORRUPT_CORE ? 1.3 : 0.72 };
	}
	return { r: sr * 0.55, g: sg * 0.55, b: sb * 0.55, emissive: 0.6 + sig * 0.4 };
}

function cornerAO(side1: boolean, side2: boolean, corner: boolean): number {
	if (side1 && side2) return 0;
	return 3 - ((side1 ? 1 : 0) + (side2 ? 1 : 0) + (corner ? 1 : 0));
}

function greedyPass(
	voxels: Uint32Array,
	cx: number,
	cz: number,
	translucentPass: boolean,
	neighbors?: SectorNeighbors
): VoxelMeshBuffers {
	const dims = [SECTOR_SX, SECTOR_SY, SECTOR_SZ];
	const originX = cx * SECTOR_SX;
	const originZ = cz * SECTOR_SZ;

	const positions: number[] = [];
	const normals: number[] = [];
	const colors: number[] = [];
	const meta: number[] = [];
	const indices: number[] = [];
	let vertCount = 0;

	const belongs = (v: number) => (translucentPass ? isVoxelTranslucent(v) : isVoxelOpaque(v));
	const occludesAO = (v: number) => isVoxelSolid(v) && !isVoxelTranslucent(v);

	for (let d = 0; d < 3; d++) {
		const u = (d + 1) % 3;
		const vAxis = (d + 2) % 3;
		const x = [0, 0, 0];
		const q = [0, 0, 0];
		q[d] = 1;

		const maskSize = dims[u] * dims[vAxis];
		const maskVal = new Uint32Array(maskSize);
		const maskAo = new Uint16Array(maskSize);
		const maskDir = new Int8Array(maskSize);

		for (x[d] = -1; x[d] < dims[d]; ) {
			let n = 0;
			for (x[vAxis] = 0; x[vAxis] < dims[vAxis]; x[vAxis]++) {
				for (x[u] = 0; x[u] < dims[u]; x[u]++) {
					const a = x[d] >= 0 ? sampleVoxel(voxels, x[0], x[1], x[2], neighbors) : 0;
					const b = x[d] < dims[d] - 1 ? sampleVoxel(voxels, x[0] + q[0], x[1] + q[1], x[2] + q[2], neighbors) : 0;

					const aIn = belongs(a);
					const bIn = belongs(b);

					let dir = 0;
					let faceVoxel = 0;

					if (aIn && !bIn && (translucentPass ? (b & 0xff) === 0 || isVoxelOpaque(b) : true)) {
						// Check true neighbor behind boundary if x[d] === dims[d] - 1
						const trueB =
							x[d] === dims[d] - 1 ? sampleVoxel(voxels, x[0] + q[0], x[1] + q[1], x[2] + q[2], neighbors) : b;
						if (!belongs(trueB) && !(translucentPass && (trueB & 0xff) === (a & 0xff))) {
							dir = 1;
							faceVoxel = a;
						}
					} else if (!aIn && bIn) {
						const trueA = x[d] === -1 ? sampleVoxel(voxels, x[0], x[1], x[2], neighbors) : a;
						if (!belongs(trueA) && !(translucentPass && (trueA & 0xff) === (b & 0xff))) {
							dir = -1;
							faceVoxel = b;
						}
					}

					if (dir !== 0) {
						const sliceCoord = dir === 1 ? x[d] + 1 : x[d];
						const c = [x[0], x[1], x[2]];
						c[d] = sliceCoord;

						const isSolidAt = (du: number, dv: number) => {
							const p = [c[0], c[1], c[2]];
							p[u] += du;
							p[vAxis] += dv;
							return occludesAO(sampleVoxel(voxels, p[0], p[1], p[2], neighbors));
						};

						let aoPack = 0;
						if (!translucentPass) {
							const sU0 = isSolidAt(-1, 0);
							const sU1 = isSolidAt(1, 0);
							const sV0 = isSolidAt(0, -1);
							const sV1 = isSolidAt(0, 1);
							const ao0 = cornerAO(sU0, sV0, isSolidAt(-1, -1));
							const ao1 = cornerAO(sU1, sV0, isSolidAt(1, -1));
							const ao2 = cornerAO(sU1, sV1, isSolidAt(1, 1));
							const ao3 = cornerAO(sU0, sV1, isSolidAt(-1, 1));
							aoPack = ao0 | (ao1 << 2) | (ao2 << 4) | (ao3 << 6);
						} else {
							aoPack = 3 | (3 << 2) | (3 << 4) | (3 << 6);
						}
						maskVal[n] = faceVoxel;
						maskAo[n] = aoPack;
						maskDir[n] = dir;
					} else {
						maskVal[n] = 0;
						maskAo[n] = 0;
						maskDir[n] = 0;
					}
					n++;
				}
			}

			x[d]++;
			n = 0;
			for (let j = 0; j < dims[vAxis]; j++) {
				for (let i = 0; i < dims[u]; ) {
					const dir = maskDir[n];
					if (dir !== 0) {
						const mv = maskVal[n];
						const ma = maskAo[n];
						let w = 1;
						while (
							i + w < dims[u] &&
							maskDir[n + w] === dir &&
							maskVal[n + w] === mv &&
							maskAo[n + w] === ma
						) {
							w++;
						}
						let h = 1;
						outer: while (j + h < dims[vAxis]) {
							for (let k = 0; k < w; k++) {
								const idx = n + k + h * dims[u];
								if (maskDir[idx] !== dir || maskVal[idx] !== mv || maskAo[idx] !== ma) {
									break outer;
								}
							}
							h++;
						}

						x[u] = i;
						x[vAxis] = j;
						const du = [0, 0, 0];
						const dv = [0, 0, 0];
						du[u] = w;
						dv[vAxis] = h;

						const nx = d === 0 ? dir : 0;
						const ny = d === 1 ? dir : 0;
						const nz = d === 2 ? dir : 0;

						const app = getBlockAppearance(mv, ny);
						const blockId = unpackBlockId(mv);
						const sigNorm = unpackSignal(mv) / 15;

						const p0x = originX + x[0];
						const p0y = SECTOR_MIN_Y + x[1];
						const p0z = originZ + x[2];

						const v0 = [p0x, p0y, p0z];
						const v1 = [p0x + du[0], p0y + du[1], p0z + du[2]];
						const v2 = [p0x + du[0] + dv[0], p0y + du[1] + dv[1], p0z + du[2] + dv[2]];
						const v3 = [p0x + dv[0], p0y + dv[1], p0z + dv[2]];

						const ao0 = (ma & 3) / 3;
						const ao1 = ((ma >> 2) & 3) / 3;
						const ao2 = ((ma >> 4) & 3) / 3;
						const ao3 = ((ma >> 6) & 3) / 3;

						const pushV = (pos: number[], aoNorm: number) => {
							positions.push(pos[0], pos[1], pos[2]);
							normals.push(nx, ny, nz);
							colors.push(app.r, app.g, app.b);
							meta.push(aoNorm, app.emissive, blockId, sigNorm);
						};

						pushV(v0, ao0);
						pushV(v1, ao1);
						pushV(v2, ao2);
						pushV(v3, ao3);

						// Flip quad diagonal to eliminate AO interpolation bias
						const flip = ao0 + ao2 < ao1 + ao3;
						if (dir > 0) {
							if (flip) {
								indices.push(vertCount + 1, vertCount + 2, vertCount + 3, vertCount + 1, vertCount + 3, vertCount);
							} else {
								indices.push(vertCount, vertCount + 1, vertCount + 2, vertCount, vertCount + 2, vertCount + 3);
							}
						} else {
							if (flip) {
								indices.push(vertCount + 1, vertCount + 3, vertCount + 2, vertCount + 1, vertCount, vertCount + 3);
							} else {
								indices.push(vertCount, vertCount + 2, vertCount + 1, vertCount, vertCount + 3, vertCount + 2);
							}
						}
						vertCount += 4;

						for (let l = 0; l < h; l++) {
							for (let k = 0; k < w; k++) {
								maskDir[n + k + l * dims[u]] = 0;
							}
						}
						i += w;
						n += w;
					} else {
						i++;
						n++;
					}
				}
			}
		}
	}

	return {
		positions: new Float32Array(positions),
		normals: new Float32Array(normals),
		colors: new Float32Array(colors),
		meta: new Float32Array(meta),
		indices: new Uint32Array(indices)
	};
}

/**
 * Generates dual-pass Greedy Meshes (Opaque + Translucent Glass/Fluid) with 4-corner Vertex AO
 * ready for Zero-Copy Transferable transfer from Web Worker.
 */
export function buildSectorGreedyMesh(
	voxels: Uint32Array,
	cx: number,
	cz: number,
	neighbors?: SectorNeighbors
): SectorMeshOutput {
	return {
		opaque: greedyPass(voxels, cx, cz, false, neighbors),
		translucent: greedyPass(voxels, cx, cz, true, neighbors)
	};
}
