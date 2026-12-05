import assert from 'node:assert/strict';
import test from 'node:test';
import {
	ControlBindingsStore,
	DEFAULT_CONTROL_KEYS,
	formatKeyLabel
} from '../src/lib/engine/ControlBindings.ts';
import {
	createStarterMap,
	MapSlotStore,
	PORTAL_SLOT_COUNT
} from '../src/lib/engine/MapSlotStore.ts';
import {
	MapTransferAssembler,
	splitMapIntoChunks
} from '../src/lib/engine/MapTransferCodec.ts';
import { computeObstacleSurfaceY, type BoxObstacle } from '../src/lib/engine/SlopeMath.ts';
import { MAX_MAP_OBJECTS } from '../src/lib/engine/WorldMapSchema.ts';

function createMemoryStorage() {
	const map = new Map<string, string>();
	return {
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => {
			map.set(k, v);
		}
	};
}

test('ControlBindingsStore persists per-device keybinds, sensitivity & invertY', () => {
	const mem = createMemoryStorage();
	const storeA = new ControlBindingsStore(mem);
	assert.equal(storeA.getKey('forward'), DEFAULT_CONTROL_KEYS.forward);

	storeA.setKey('jump', 'KeyX');
	storeA.setKey('parry', 'KeyE');
	storeA.setSensitivity(1.65, 1.4);
	storeA.setInvertY(true);

	const storeB = new ControlBindingsStore(mem);
	assert.equal(storeB.getKey('jump'), 'KeyX');
	assert.equal(storeB.getKey('parry'), 'KeyE');
	assert.equal(storeB.getConfig().mouseSensitivity, 1.65);
	assert.equal(storeB.getConfig().touchSensitivity, 1.4);
	assert.equal(storeB.getConfig().invertY, true);
	assert.equal(storeB.matchesAction('jump', { code: 'KeyX', key: 'x' }), true);
	assert.equal(storeB.matchesAction('jump', { code: 'Space', key: ' ' }), false);
	assert.equal(formatKeyLabel('KeyX'), 'X');

	storeB.resetDefaults();
	assert.equal(storeB.getKey('jump'), 'Space');
	assert.equal(storeB.getConfig().invertY, false);
});

test('SlopeMath computeObstacleSurfaceY interpolates smooth ramp elevation accurately', () => {
	const flat: BoxObstacle = { minX: -2, maxX: 2, minZ: -2, maxZ: 2, topY: 3.5 };
	assert.equal(computeObstacleSurfaceY(0, 0, flat), 3.5);

	// Wedge rising toward -Z (slopeDirZ = -1): high edge at z = -5, base edge at z = +5
	const slopeNorth: BoxObstacle = {
		minX: -3,
		maxX: 3,
		minZ: -5,
		maxZ: 5,
		baseY: 0,
		topY: 4.0,
		slopeDirX: 0,
		slopeDirZ: -1
	};
	assert.ok(Math.abs(computeObstacleSurfaceY(0, 5, slopeNorth) - 0) < 1e-6);
	assert.ok(Math.abs(computeObstacleSurfaceY(0, 0, slopeNorth) - 2.0) < 1e-6);
	assert.ok(Math.abs(computeObstacleSurfaceY(0, -5, slopeNorth) - 4.0) < 1e-6);
});

test('MapSlotStore manages 5 persistent portal slots with validation & templates', () => {
	const mem = createMemoryStorage();
	const slotsA = new MapSlotStore(mem);
	assert.equal(slotsA.getSlots().length, PORTAL_SLOT_COUNT);
	assert.equal(slotsA.findFirstEmptySlot(), 0);

	const stunt = createStarterMap('stunt', '1');
	const resOk = slotsA.setSlot(0, stunt);
	assert.equal(resOk.ok, true);
	assert.equal(slotsA.findFirstEmptySlot(), 1);

	const arena = createStarterMap('arena', '2');
	slotsA.setSlot(1, arena);

	// Reload from persisted memory storage
	const slotsB = new MapSlotStore(mem);
	assert.equal(slotsB.getSlot(0)?.name, 'Neon Stunt Park');
	assert.equal(slotsB.getSlot(1)?.mode, 'disc');

	// Reject malformed JSON or invalid schema
	const badJson = slotsB.setSlot(2, '{not valid json');
	assert.equal(badJson.ok, false);
	const badSchema = slotsB.setSlot(2, { ygMapVersion: 99, objects: [] });
	assert.equal(badSchema.ok, false);
	assert.equal(slotsB.getSlot(2), null);

	const exported = slotsB.exportSlotJson(0);
	assert.ok(exported && exported.includes('Neon Stunt Park'));

	slotsB.clearSlot(0);
	assert.equal(slotsB.getSlot(0), null);
	assert.equal(slotsB.findFirstEmptySlot(), 0);
});

test('MapTransferCodec splits 1,500-object map cleanly and detects corruption', () => {
	const bigMap = createStarterMap('empty', '9');
	bigMap.objects = [];
	for (let i = 0; i < 1500; i++) {
		bigMap.objects.push({
			t: i % 3 === 0 ? 'slope' : 'cube',
			x: (i % 40) * 2 - 40,
			y: 0,
			z: Math.floor(i / 40) * 2 - 40,
			sx: 2,
			sy: 2,
			sz: 2,
			ry: 0
		});
	}
	assert.ok(bigMap.objects.length <= MAX_MAP_OBJECTS);

	const packets = splitMapIntoChunks(bigMap, 'HostPlayer', true, 'tx-test-1');
	assert.ok(packets.length > 5);

	const assembler = new MapTransferAssembler();
	let finalRes = null;
	// Push in reverse order to verify out-of-order robustness
	for (let i = packets.length - 1; i >= 0; i--) {
		finalRes = assembler.pushChunk(packets[i]);
		if (i > 0) assert.equal(finalRes.status, 'incomplete');
	}
	assert.ok(finalRes && finalRes.status === 'ready');
	if (finalRes && finalRes.status === 'ready') {
		assert.equal(finalRes.map.objects.length, 1500);
		assert.equal(finalRes.fromName, 'HostPlayer');
		assert.equal(finalRes.autoPull, true);
	}

	// Corrupt chunk data -> checksum failure
	const corruptPackets = splitMapIntoChunks(createStarterMap('stunt'), 'PeerX', false, 'tx-bad');
	corruptPackets[0].data = corruptPackets[0].data.replace('Neon', 'Xyz!');
	const badRes = assembler.pushChunk(corruptPackets[0]);
	assert.equal(badRes.status, 'error');
});
