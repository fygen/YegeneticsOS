import test from 'node:test';
import assert from 'node:assert/strict';
import {
	isVoxelOpaque,
	isVoxelSolid,
	isVoxelTranslucent,
	localCoordFromWorld,
	packVoxel,
	SECTOR_MIN_Y,
	SECTOR_VOLUME,
	unpackBlockId,
	unpackFlags,
	unpackIntegrity,
	unpackSignal,
	unpackSubnet,
	unpackTopo,
	VOXEL_FLAG_TRANSPARENT,
	VOXEL_FLAG_UNBREAKABLE,
	VoxelBlockId,
	voxelIndex,
	VoxelSubnet
} from '../src/lib/engine/voxel/VoxelTypes.ts';
import {
	generateVoxelSector,
	getSectorEdgeSockets,
	sampleBiome,
	type VoxelBiomeId
} from '../src/lib/engine/voxel/VoxelTerrainGen.ts';
import { buildSectorGreedyMesh } from '../src/lib/engine/voxel/VoxelGreedyMesher.ts';
import { applyMapLiveOp } from '../src/lib/engine/MapLiveSync.ts';
import { createStarterMap } from '../src/lib/engine/MapSlotStore.ts';
import { validateWorldMap } from '../src/lib/engine/WorldMapSchema.ts';

test('Phase 7A VoxelTypes bit-packing & negative coordinate mapping', () => {
	const packed = packVoxel(VoxelBlockId.SHIELD_PYLON, 13, 11, 9, VoxelSubnet.QUARANTINE, 5);
	assert.equal(unpackBlockId(packed), VoxelBlockId.SHIELD_PYLON);
	assert.equal(unpackSignal(packed), 13);
	assert.equal(unpackIntegrity(packed), 11);
	assert.equal(unpackTopo(packed), 9);
	assert.equal(unpackSubnet(packed), VoxelSubnet.QUARANTINE);
	assert.equal(unpackFlags(packed), 5);

	const air = packVoxel(VoxelBlockId.AIR);
	const anth = packVoxel(VoxelBlockId.ANTHRACITE);
	const glass = packVoxel(VoxelBlockId.DARK_GLASS, 3, 15, 0, VoxelSubnet.SYSTEM, VOXEL_FLAG_TRANSPARENT);
	const fluid = packVoxel(VoxelBlockId.DATA_FLUID);

	assert.equal(isVoxelSolid(air), false);
	assert.equal(isVoxelSolid(fluid), false);
	assert.equal(isVoxelSolid(anth), true);
	assert.equal(isVoxelSolid(glass), true);

	assert.equal(isVoxelTranslucent(glass), true);
	assert.equal(isVoxelTranslucent(fluid), true);
	assert.equal(isVoxelTranslucent(anth), false);

	assert.equal(isVoxelOpaque(anth), true);
	assert.equal(isVoxelOpaque(glass), false);
	assert.equal(isVoxelOpaque(air), false);

	const neg = localCoordFromWorld(-1, -16, 17);
	assert.deepEqual(neg, { cx: -1, cz: 1, lx: 15, ly: 0, lz: 1 });
});

test('Phase 7A VoxelTerrainGen determinism, bedrock, WFC sockets, caves & deltas', () => {
	const s1 = generateVoxelSector(0, 0, 1337);
	const s2 = generateVoxelSector(0, 0, 1337);
	assert.equal(s1.length, SECTOR_VOLUME);
	assert.deepEqual(s1, s2);

	// Origin sector has RAM Plains biome & unbreakable Root Bedrock at Y = -16
	assert.equal(sampleBiome(8, 8, 1337).biome, 'ram-plains');
	const rootVoxel = s1[voxelIndex(8, 0, 8)]; // ly = 0 -> wy = -16
	assert.notEqual(unpackFlags(rootVoxel) & VOXEL_FLAG_UNBREAKABLE, 0);

	// Surface ground exists at Y = 0 in spawn plaza
	const groundVoxel = s1[voxelIndex(8, 0 - SECTOR_MIN_Y, 8)];
	assert.equal(isVoxelSolid(groundVoxel), true);

	// Adjacent WFC street sockets match across shared borders
	for (let cz = -2; cz <= 2; cz++) {
		for (let cx = -2; cx <= 2; cx++) {
			const cur = getSectorEdgeSockets(cx, cz, 1337);
			const east = getSectorEdgeSockets(cx + 1, cz, 1337);
			const south = getSectorEdgeSockets(cx, cz + 1, 1337);
			assert.equal(cur.east, east.west);
			assert.equal(cur.south, south.north);
		}
	}

	// Caves carve underground pockets & multiple biomes exist across wider grid
	let caveAirCount = 0;
	const seenBiomes = new Set<VoxelBiomeId>();
	for (let cz = -3; cz <= 4; cz++) {
		for (let cx = -3; cx <= 4; cx++) {
			seenBiomes.add(sampleBiome(cx * 16 + 8, cz * 16 + 8, 1337).biome);
			if (cx >= 0 && cx <= 1 && cz >= 0 && cz <= 1) {
				const sec = generateVoxelSector(cx, cz, 1337);
				for (let wy = -12; wy <= -3; wy++) {
					const ly = wy - SECTOR_MIN_Y;
					for (let z = 0; z < 16; z += 2) {
						for (let x = 0; x < 16; x += 2) {
							if (unpackBlockId(sec[voxelIndex(x, ly, z)]) === VoxelBlockId.AIR) {
								caveAirCount++;
							}
						}
					}
				}
			}
		}
	}
	assert.ok(caveAirCount > 0, 'Expected underground spaghetti/Voronoi caves to carve air');
	assert.ok(seenBiomes.size >= 2, 'Expected multiple Load x Entropy biomes');

	// Delta diff overlay mutates exact world coordinate
	const targetPacked = packVoxel(VoxelBlockId.ENERGY_COLUMN, 15, 15, 0, VoxelSubnet.USER, 0);
	const withDelta = generateVoxelSector(0, 0, 1337, [[3, 2, 3, targetPacked]]);
	assert.equal(withDelta[voxelIndex(3, 2 - SECTOR_MIN_Y, 3)], targetPacked >>> 0);
});

test('Phase 7A VoxelGreedyMesher compresses faces and splits opaque/translucent passes', () => {
	const voxels = new Uint32Array(SECTOR_VOLUME);
	const ly = 0 - SECTOR_MIN_Y;
	const anth = packVoxel(VoxelBlockId.ANTHRACITE, 0, 15, 0, VoxelSubnet.SYSTEM, 0);

	// Build a uniform 4x1x4 slab -> greedy mesher should fuse it into exactly 6 quads (36 indices)
	for (let z = 2; z < 6; z++) {
		for (let x = 2; x < 6; x++) {
			voxels[voxelIndex(x, ly, z)] = anth;
		}
	}

	const slabMesh = buildSectorGreedyMesh(voxels, 0, 0);
	assert.equal(slabMesh.opaque.indices.length, 36);
	assert.equal(slabMesh.translucent.indices.length, 0);
	assert.equal(slabMesh.opaque.positions.length, slabMesh.opaque.normals.length);
	assert.equal(slabMesh.opaque.positions.length, slabMesh.opaque.colors.length);
	assert.equal((slabMesh.opaque.positions.length / 3) * 4, slabMesh.opaque.meta.length);

	// Place translucent Dark Glass beside the slab -> translucent mesh becomes non-empty
	voxels[voxelIndex(8, ly, 8)] = packVoxel(
		VoxelBlockId.DARK_GLASS,
		3,
		15,
		0,
		VoxelSubnet.SYSTEM,
		VOXEL_FLAG_TRANSPARENT
	);
	const dualMesh = buildSectorGreedyMesh(voxels, 0, 0);
	assert.ok(dualMesh.opaque.indices.length > 0);
	assert.equal(dualMesh.translucent.indices.length, 36);
});

test('Phase 7A Cyber City template, voxelWorld schema & P2P voxel-set delta sync', () => {
	const starter = createStarterMap('cyber-city');
	assert.equal(starter.infinite, true);
	assert.equal(starter.biome, 'cyber-city');
	const voxelCandidate = { ...starter, voxelWorld: true };
	const validated = validateWorldMap(voxelCandidate);
	assert.equal(validated.ok, true);
	assert.equal(validated.map?.voxelWorld, true);

	const op1 = applyMapLiveOp(voxelCandidate, { op: 'voxel-set', x: 5.9, y: 2.2, z: 6.1, val: 42 });
	assert.equal(op1.changed, false); // incremental mesh update without full world reload
	assert.deepEqual(op1.map.voxelDeltas, [[5, 2, 6, 42]]);

	const op2 = applyMapLiveOp(op1.map, { op: 'voxel-set', x: 5, y: 2, z: 6, val: 99 });
	assert.deepEqual(op2.map.voxelDeltas, [[5, 2, 6, 99]]);
});
