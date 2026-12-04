import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
	computeLaunchVectors,
	resolveDiscClashes,
	stepDiscPhysics,
	type ArenaBounds,
	type ArenaBox,
	type DiscState
} from '../src/lib/arcade/DiscPhysics.ts';
import { decodeCompactSdp, encodeCompactSdp } from '../src/lib/net/sdpCodec.ts';
import { gyroDeltaFromAngles } from '../src/lib/three/GyroManager.ts';

const BOUNDS: ArenaBounds = {
	minX: -14,
	maxX: 14,
	minY: 0,
	maxY: 9,
	minZ: -14,
	maxZ: 14
};

test('sdpCodec compresses realistic WebRTC SDP under 350 chars and preserves LAN/mDNS candidates', () => {
	const realisticSdp = [
		'v=0',
		'o=- 8129371829312 2 IN IP4 127.0.0.1',
		's=-',
		't=0 0',
		'a=group:BUNDLE 0',
		'a=extmap-allow-mixed',
		'a=msid-semantic: WMS',
		'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
		'c=IN IP4 0.0.0.0',
		'a=ice-ufrag:uF4g',
		'a=ice-pwd:superSecretIcePassword1234',
		'a=ice-options:trickle',
		'a=fingerprint:sha-256 12:34:56:78:9A:BC:DE:F0:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:12:34:56:78:9A:BC:DE:F0',
		'a=setup:actpass',
		'a=mid:0',
		'a=sctp-port:5000',
		'a=max-message-size:262144',
		'a=candidate:2837192 1 udp 2122260223 192.168.1.42 54321 typ host generation 0 network-id 1',
		'a=candidate:998877 1 tcp 1518280447 192.168.1.42 9 typ host tcptype active generation 0',
		'a=candidate:445566 1 udp 2122194687 abcdef12-3456-7890-abcd-ef1234567890.local 61000 typ host generation 0',
		'a=end-of-candidates',
		''
	].join('\r\n');

	const compact = encodeCompactSdp({ type: 'offer', sdp: realisticSdp });
	assert.ok(compact.startsWith('YG1|o|'), `Expected YG1|o| prefix, got ${compact.slice(0, 12)}`);
	assert.ok(compact.length < 350, `Compact SDP too large (${compact.length} chars) for crisp QR`);

	const restored = decodeCompactSdp(compact);
	assert.equal(restored.type, 'offer');
	assert.ok(restored.sdp?.includes('a=ice-ufrag:uF4g'));
	assert.ok(restored.sdp?.includes('a=ice-pwd:superSecretIcePassword1234'));
	assert.ok(restored.sdp?.includes('192.168.1.42 54321 typ host'));
	assert.ok(restored.sdp?.includes('.local 61000 typ host'));
	assert.ok(!restored.sdp?.includes('typ host tcptype active'), 'TCP candidates should be stripped');
});

test('DiscPhysics swept collision prevents high-speed tunneling through thin pillars', () => {
	const pillar: ArenaBox = { minX: -0.4, maxX: 0.4, minY: 0, maxY: 4, minZ: -5.4, maxZ: -4.6 };
	const disc: DiscState = {
		id: 'd1',
		ownerId: 'p1',
		ownerName: 'P1',
		color: '#00f0ff',
		pos: new THREE.Vector3(0, 1.5, -2.5),
		vel: new THREE.Vector3(0, 0, -40), // 40 m/s -> 2.0m per 0.05s frame (thicker than 0.8m pillar!)
		spin: new THREE.Vector3(0, 0, 0),
		style: 'straight',
		bouncesLeft: 4,
		maxBounces: 4,
		age: 0,
		maxAge: 2.5,
		returning: false,
		active: true,
		radius: 0.38
	};

	const res = stepDiscPhysics(disc, 0.05, [pillar], BOUNDS, new THREE.Vector3(0, 1.5, 10));
	assert.ok(res.bounces.length >= 1, 'Disc should bounce cleanly off pillar instead of tunneling');
	assert.ok(disc.vel.z > 0, `Disc Z velocity should reverse after hitting front of pillar, got ${disc.vel.z}`);
	assert.ok(disc.pos.z > pillar.minZ, `Disc must not tunnel past pillar back face (${disc.pos.z})`);
});

test('Mount & Blade forehand vs backhand curves oppositely and alters ricochet bounce angle', () => {
	const fwd = new THREE.Vector3(0, 0, -1);
	const right = new THREE.Vector3(1, 0, 0);
	const up = new THREE.Vector3(0, 1, 0);

	const fh = computeLaunchVectors(fwd, right, up, 'forehand', 0.8);
	const bh = computeLaunchVectors(fwd, right, up, 'backhand', 0.8);

	const discF: DiscState = {
		id: 'fh',
		ownerId: 'p1',
		ownerName: 'P1',
		color: '#00f0ff',
		pos: new THREE.Vector3(0, 1.5, 4),
		vel: fh.vel,
		spin: fh.spin,
		style: 'forehand',
		bouncesLeft: 4,
		maxBounces: 4,
		age: 0,
		maxAge: 3,
		returning: false,
		active: true,
		radius: 0.38
	};
	const discB: DiscState = {
		...discF,
		id: 'bh',
		pos: new THREE.Vector3(0, 1.5, 4),
		vel: bh.vel,
		spin: bh.spin,
		style: 'backhand'
	};

	const owner = new THREE.Vector3(0, 1.5, 10);
	for (let i = 0; i < 40; i++) {
		stepDiscPhysics(discF, 0.025, [], BOUNDS, owner);
		stepDiscPhysics(discB, 0.025, [], BOUNDS, owner);
	}

	assert.ok(discF.vel.x !== discB.vel.x, 'Forehand & Backhand must diverge due to Magnus curve & spin kick');
	assert.ok(discF.pos.x > discB.pos.x, `Forehand should finish further right (${discF.pos.x}) than Backhand (${discB.pos.x})`);
});

test('resolveDiscClashes detects head-on opposing discs and reflects both', () => {
	const d1: DiscState = {
		id: 'a',
		ownerId: 'p1',
		ownerName: 'P1',
		color: '#00f0ff',
		pos: new THREE.Vector3(0, 1.5, 0.2),
		vel: new THREE.Vector3(0, 0, -30),
		spin: new THREE.Vector3(),
		style: 'straight',
		bouncesLeft: 4,
		maxBounces: 4,
		age: 0.2,
		maxAge: 2,
		returning: false,
		active: true,
		radius: 0.38
	};
	const d2: DiscState = {
		...d1,
		id: 'b',
		ownerId: 'p2',
		ownerName: 'P2',
		pos: new THREE.Vector3(0, 1.5, -0.2),
		vel: new THREE.Vector3(0, 0, 30)
	};

	const clashes = resolveDiscClashes([d1, d2]);
	assert.equal(clashes.length, 1);
	assert.ok(d1.vel.z > 0, 'Disc A should bounce back toward +Z');
	assert.ok(d2.vel.z < 0, 'Disc B should bounce back toward -Z');
});

test('gyroDeltaFromAngles handles 360-deg wrap-around, portrait/landscape axes, deadzone and spike rejection', () => {
	// 359 -> 1 deg alpha delta is +2 deg (not -358 deg)
	const wrap = gyroDeltaFromAngles(
		{ alpha: 359, beta: 45, gamma: 0 },
		{ alpha: 1, beta: 45, gamma: 0 },
		0
	);
	assert.equal(wrap.dx, -15);
	assert.equal(wrap.dy, 0);

	// Landscape 90 uses gamma for pitch
	const land = gyroDeltaFromAngles(
		{ alpha: 10, beta: 0, gamma: 10 },
		{ alpha: 10, beta: 0, gamma: 14 },
		90
	);
	assert.equal(land.dy, 26);

	// Deadzone (<0.08 deg) -> 0, Spike (>28 deg) -> 0
	const noise = gyroDeltaFromAngles(
		{ alpha: 10, beta: 10, gamma: 0 },
		{ alpha: 10.02, beta: 45, gamma: 0 },
		0
	);
	assert.equal(noise.dx, 0);
	assert.equal(noise.dy, 0);
});
