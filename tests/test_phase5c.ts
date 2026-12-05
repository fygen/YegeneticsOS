import assert from 'node:assert/strict';
import test from 'node:test';
import {
	ControlBindingsStore,
	DEFAULT_MOBILE_LAYOUT,
	MOBILE_BUTTON_ORDER,
	clampMobileSlot
} from '../src/lib/engine/ControlBindings.ts';
import { applyMapLiveOp, canPeerApplyLiveOp } from '../src/lib/engine/MapLiveSync.ts';
import { createStarterMap } from '../src/lib/engine/MapSlotStore.ts';
import { MAX_MAP_OBJECTS, validateWorldMap } from '../src/lib/engine/WorldMapSchema.ts';

test('ControlBindingsStore mobile HUD layout defaults, clamping, floating joystick, and reset', () => {
	const store = new ControlBindingsStore();
	const init = store.getConfig();
	assert.equal(init.floatingJoystick, true);
	assert.equal(init.mobileHudScale, 1.0);
	assert.equal(Object.keys(init.mobileLayout).length, MOBILE_BUTTON_ORDER.length);

	// Clamping prevents offscreen coordinates or extreme button scales
	const clamped = clampMobileSlot({ xPct: 200, yPct: -12, scale: 9.9 }, DEFAULT_MOBILE_LAYOUT.jump);
	assert.equal(clamped.xPct, 94);
	assert.equal(clamped.yPct, 14);
	assert.equal(clamped.scale, 1.35);

	store.setFloatingJoystick(false);
	store.setMobileHudScale(1.25);
	store.setMobileSlot('throw', { xPct: 77, yPct: 55, scale: 1.15 });
	const updated = store.getConfig();
	assert.equal(updated.floatingJoystick, false);
	assert.equal(updated.mobileHudScale, 1.25);
	assert.equal(updated.mobileLayout.throw.xPct, 77);
	assert.equal(updated.mobileLayout.throw.yPct, 55);
	assert.equal(updated.mobileLayout.throw.scale, 1.15);

	store.resetMobileLayout();
	const afterReset = store.getConfig();
	assert.equal(afterReset.floatingJoystick, true);
	assert.equal(afterReset.mobileHudScale, 1.0);
	assert.deepEqual(afterReset.mobileLayout, DEFAULT_MOBILE_LAYOUT);
});

test('MapLiveSync enforces host vs Co-op guest authorization and mutates map objects safely', () => {
	// Authorization checks
	assert.equal(
		canPeerApplyLiveOp({ isHost: true, allowGuestBuild: false, isSenderHost: false, op: 'add-obj' }),
		false
	);
	assert.equal(
		canPeerApplyLiveOp({ isHost: true, allowGuestBuild: true, isSenderHost: false, op: 'add-obj' }),
		true
	);
	// Only host may toggle Co-op build permission
	assert.equal(
		canPeerApplyLiveOp({ isHost: true, allowGuestBuild: true, isSenderHost: false, op: 'coop-perm' }),
		false
	);
	assert.equal(
		canPeerApplyLiveOp({ isHost: false, allowGuestBuild: false, isSenderHost: true, op: 'set-snapshot' }),
		true
	);

	const map = createStarterMap('empty', 'sync-test');
	const baseCount = map.objects.length;
	const permRes = applyMapLiveOp(map, { op: 'coop-perm', allowGuestBuild: true });
	assert.equal(permRes.changed, false);
	assert.equal(permRes.coopBuildChanged, true);

	const addRes = applyMapLiveOp(map, {
		op: 'add-obj',
		obj: { t: 'cube', x: 4, y: 0, z: -6, sx: 2, sy: 2, sz: 2, ry: 0, c: '#00f0ff' }
	});
	assert.equal(addRes.changed, true);
	assert.equal(addRes.map.objects.length, baseCount + 1);

	const delRes = applyMapLiveOp(addRes.map, { op: 'del-obj', index: baseCount });
	assert.equal(delRes.changed, true);
	assert.equal(delRes.map.objects.length, baseCount);

	// Out-of-bounds delete and budget overflow are rejected cleanly
	const badDel = applyMapLiveOp(delRes.map, { op: 'del-obj', index: baseCount + 5 });
	assert.equal(badDel.changed, false);

	const fullMap = createStarterMap('empty', 'full');
	while (fullMap.objects.length < MAX_MAP_OBJECTS) {
		const idx = fullMap.objects.length;
		fullMap.objects.push({ t: 'cube', x: idx % 10, y: 0, z: 0, sx: 1, sy: 1, sz: 1 });
	}
	const overflow = applyMapLiveOp(fullMap, {
		op: 'add-obj',
		obj: { t: 'cube', x: 0, y: 2, z: 0, sx: 1, sy: 1, sz: 1 }
	});
	assert.equal(overflow.changed, false);
});

test('WorldMapSchema validates NeoCopter vehicle definitions inside starter stunt map', () => {
	const stunt = createStarterMap('stunt', 'copter-check');
	const copters = (stunt.vehicles ?? []).filter((v) => v.t === 'copter');
	assert.ok(copters.length >= 1, 'Expected stunt starter template to include at least 1 NeoCopter');

	const check = validateWorldMap(stunt);
	assert.equal(check.ok, true);
	assert.ok(check.map);
	assert.ok((check.map.vehicles ?? []).some((v) => v.t === 'copter'));
});
