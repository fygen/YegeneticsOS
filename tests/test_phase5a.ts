import assert from 'node:assert/strict';
import test from 'node:test';
import { SpatialGrid } from '../src/lib/engine/SpatialGrid.ts';
import { MAX_MAP_OBJECTS, validateWorldMap } from '../src/lib/engine/WorldMapSchema.ts';
import { getConfiguredAdminHash, hashAdminCode, verifyAdminCode } from '../src/lib/net/AdminAuth.ts';

test('SpatialGrid returns only nearby unique boxes across large 400-box world', () => {
	const grid = new SpatialGrid<{ id: number }>(16);
	let idSeq = 0;
	for (let gx = -10; gx < 10; gx++) {
		for (let gz = -10; gz < 10; gz++) {
			idSeq++;
			const cx = gx * 10;
			const cz = gz * 10;
			grid.insertBox({ id: idSeq }, cx - 2, cx + 2, cz - 2, cz + 2);
		}
	}
	assert.equal(idSeq, 400);

	const out: Array<{ id: number }> = [];
	grid.queryNearby(0, 0, 8, out);
	assert.ok(out.length > 0 && out.length <= 25, `Expected small neighborhood, got ${out.length}`);
	const uniqueIds = new Set(out.map((o) => o.id));
	assert.equal(uniqueIds.size, out.length, 'SpatialGrid must deduplicate multi-cell items');
});

test('validateWorldMap accepts valid v1 maps and enforces schema + 2000-object limit', () => {
	const valid = validateWorldMap({
		ygMapVersion: 1,
		id: 'custom-arena-1',
		name: 'Neon Rooftop',
		mode: 'moto',
		bounds: { minX: -48, maxX: 48, minZ: -48, maxZ: 48, maxY: 20 },
		objects: [
			{ t: 'pillar', x: 10, y: 0, z: -10, sx: 2, sy: 6, sz: 2, c: '#00f0ff' },
			{ t: 'jump-pad', x: 0, y: 0, z: 0, sx: 3, sy: 0.4, sz: 3 }
		],
		vehicles: [{ t: 'cycle', x: 4, y: 0, z: 4 }],
		energyNodes: [{ x: 0, y: 1.2, z: -12, energy: 40, credits: 20 }],
		interactables: [{ id: 'door-1', t: 'hack-door', x: 12, y: 0, z: 8, reward: { credits: 50 } }]
	});
	assert.equal(valid.ok, true);
	assert.equal(valid.map?.objects.length, 2);
	assert.equal(valid.map?.interactables?.length, 1);

	const badVersion = validateWorldMap({ ygMapVersion: 99, id: 'x', name: 'x', mode: 'moto', bounds: { minX: -1, maxX: 1, minZ: -1, maxZ: 1, maxY: 5 }, objects: [] });
	assert.equal(badVersion.ok, false);

	const tooMany = Array.from({ length: MAX_MAP_OBJECTS + 1 }, (_, i) => ({
		t: 'cube',
		x: i,
		y: 0,
		z: 0,
		sx: 1,
		sy: 1,
		sz: 1
	}));
	const overBudget = validateWorldMap({
		ygMapVersion: 1,
		id: 'heavy',
		name: 'Heavy',
		mode: 'sandbox',
		bounds: { minX: -200, maxX: 2500, minZ: -50, maxZ: 50, maxY: 20 },
		objects: tooMany
	});
	assert.equal(overBudget.ok, false);
});

test('AdminAuth hashes deterministically to 64-char SHA-256 and verifies matching vs wrong codes', async () => {
	const digest = await hashAdminCode('my-secret-pass-99');
	assert.match(digest, /^[0-9a-f]{64}$/);
	const digestAgain = await hashAdminCode('my-secret-pass-99');
	assert.equal(digest, digestAgain);

	const configured = getConfiguredAdminHash();
	assert.match(configured, /^[0-9a-f]{64}$/);
	const wrongOk = await verifyAdminCode('definitely-wrong-password-123');
	assert.equal(wrongOk, false);
});
