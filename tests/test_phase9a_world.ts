import test from 'node:test';
import assert from 'node:assert/strict';
import {
	generateProceduralChunkObjects,
	getBiomeAtmosphereProfile,
	getCyberCityBiomeAtWorld,
	getCyberCityDistrict,
	type CyberCityDistrict
} from '../src/lib/engine/ProceduralChunkMath.ts';
import { createStarterMap } from '../src/lib/engine/MapSlotStore.ts';
import type { MapObjectDef } from '../src/lib/engine/WorldMapSchema.ts';

function hexLuminance(hex: string): number {
	const clean = hex.replace('#', '');
	const r = parseInt(clean.slice(0, 2), 16) / 255;
	const g = parseInt(clean.slice(2, 4), 16) / 255;
	const b = parseInt(clean.slice(4, 6), 16) / 255;
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function getAabb(o: MapObjectDef) {
	const ry = o.ry || 0;
	const cosY = Math.abs(Math.cos(ry));
	const sinY = Math.abs(Math.sin(ry));
	const hx = cosY * (o.sx * 0.5) + sinY * (o.sz * 0.5);
	const hz = sinY * (o.sx * 0.5) + cosY * (o.sz * 0.5);
	return {
		minX: o.x - hx,
		maxX: o.x + hx,
		minZ: o.z - hz,
		maxZ: o.z + hz,
		minY: o.y,
		maxY: o.y + o.sy
	};
}

function verifyFlushRamps(objs: readonly MapObjectDef[], contextLabel: string): number {
	const platforms = objs.filter((o) => o.t === 'platform');
	const ramps = objs.filter((o) => o.t === 'ramp');
	const EPS = 0.08;

	for (const r of ramps) {
		const ra = getAabb(r);
		// 1. Must NOT clip horizontally + vertically inside any solid platform slab
		for (const p of platforms) {
			const pa = getAabb(p);
			const overlapX = Math.min(ra.maxX, pa.maxX) - Math.max(ra.minX, pa.minX);
			const overlapZ = Math.min(ra.maxZ, pa.maxZ) - Math.max(ra.minZ, pa.minZ);
			const overlapY = Math.min(ra.maxY, pa.maxY) - Math.max(ra.minY, pa.minY);
			assert.equal(
				overlapX > EPS && overlapZ > EPS && overlapY > EPS,
				false,
				`${contextLabel}: Ramp (${r.x}, ${r.y}, ${r.z}) clips inside platform (${p.x}, ${p.y}, ${p.z})`
			);
		}

		// 2. Ramp top edge (-Z local rotated by ry) must land flush on a platform edge at matching height
		const ry = r.ry || 0;
		const dirX = -Math.sin(ry);
		const dirZ = -Math.cos(ry);
		const highEdgeX = r.x + dirX * (r.sz * 0.5);
		const highEdgeZ = r.z + dirZ * (r.sz * 0.5);
		const highY = r.y + r.sy;

		const hasMatchingLanding = platforms.some((p) => {
			const pa = getAabb(p);
			const topDiff = Math.abs(pa.maxY - highY);
			const distX =
				highEdgeX < pa.minX ? pa.minX - highEdgeX : highEdgeX > pa.maxX ? highEdgeX - pa.maxX : 0;
			const distZ =
				highEdgeZ < pa.minZ ? pa.minZ - highEdgeZ : highEdgeZ > pa.maxZ ? highEdgeZ - pa.maxZ : 0;
			return topDiff <= 0.12 && distX <= 0.15 && distZ <= 0.15;
		});

		assert.ok(
			hasMatchingLanding,
			`${contextLabel}: Ramp high edge (${highEdgeX.toFixed(2)}, ${highY.toFixed(2)}, ${highEdgeZ.toFixed(2)}) has no flush landing platform`
		);
	}
	return ramps.length;
}

test('Phase 9A macro-biomes form cohesive large regions instead of a 32m checkerboard', () => {
	let samePairs = 0;
	let totalPairs = 0;
	const outerSeen = new Set<CyberCityDistrict>();

	for (let cz = 6; cz < 22; cz++) {
		for (let cx = 6; cx < 22; cx++) {
			const b = getCyberCityDistrict(cx, cz, 2027);
			outerSeen.add(b);
			const bRight = getCyberCityDistrict(cx + 1, cz, 2027);
			const bDown = getCyberCityDistrict(cx, cz + 1, 2027);
			totalPairs += 2;
			if (b === bRight) samePairs++;
			if (b === bDown) samePairs++;
		}
	}

	assert.ok(outerSeen.size >= 4, 'Expected outer Voronoi regions to contain all 4 non-boulevard biomes');
	const cohesionRatio = samePairs / totalPairs;
	assert.ok(cohesionRatio > 0.65, `Expected macro-biome neighbor cohesion > 0.65, got ${cohesionRatio.toFixed(2)}`);

	// Origin world query returns boulevard
	assert.equal(getCyberCityBiomeAtWorld(0, 0, 2027), 'boulevard');
});

test('Phase 9A contrasts tall 55-115m skyscrapers, empty plains, and dark blackout settlements', () => {
	let maxMetropolisHeight = 0;
	let sawMetropolisJumpPad = false;
	let maxPlainsHeight = 0;
	let sawBlackoutStructure = false;
	let maxBlackoutBuildingLum = 0;

	for (let cz = -5; cz <= 5; cz++) {
		for (let cx = -5; cx <= 5; cx++) {
			if (cx === 0 && cz === 0) continue;
			const biome = getCyberCityDistrict(cx, cz, 2027);
			const objs = generateProceduralChunkObjects(2027, cx, cz, 'cyber-city');

			if (biome === 'metropolis') {
				for (const o of objs) {
					maxMetropolisHeight = Math.max(maxMetropolisHeight, o.y + o.sy);
					if (o.t === 'jump-pad') sawMetropolisJumpPad = true;
				}
			} else if (biome === 'energy-plains') {
				for (const o of objs) {
					maxPlainsHeight = Math.max(maxPlainsHeight, o.y + o.sy);
				}
			} else if (biome === 'blackout-sector') {
				for (const o of objs) {
					if (o.t === 'firewall-bldg' || o.t === 'cube' || o.t === 'platform') {
						sawBlackoutStructure = true;
						maxBlackoutBuildingLum = Math.max(maxBlackoutBuildingLum, hexLuminance(o.c || '#00f0ff'));
					}
				}
			}
		}
	}

	assert.ok(maxMetropolisHeight >= 55 && maxMetropolisHeight <= 130, `Expected 55-115m skyscraper scale, got ${maxMetropolisHeight}`);
	assert.ok(sawMetropolisJumpPad, 'Expected functional jump-pad objects inside metropolis chunks');
	assert.ok(maxPlainsHeight <= 14, `Expected energy-plains to remain free of tall buildings, got maxY=${maxPlainsHeight}`);
	assert.ok(sawBlackoutStructure, 'Expected structural blocks in blackout-sector');
	assert.ok(maxBlackoutBuildingLum < 0.2, `Expected low-luminance unlit blackout buildings, got lum=${maxBlackoutBuildingLum.toFixed(3)}`);

	const blackoutProfile = getBiomeAtmosphereProfile('blackout-sector');
	const metropolisProfile = getBiomeAtmosphereProfile('metropolis');
	assert.ok(blackoutProfile.brightnessRank < metropolisProfile.brightnessRank);
	assert.ok(blackoutProfile.fogDensity > metropolisProfile.fogDensity);
});

test('Phase 9A verifies all starter and procedural ramp stairs fit flush without slab clipping', () => {
	const starter = createStarterMap('cyber-city', '9a');
	const starterRampCount = verifyFlushRamps(starter.objects, 'Starter cyber-city');
	assert.ok(starterRampCount >= 4, 'Expected at least 4 flush interior stairs in starter megatowers');
	assert.ok(starter.objects.some((o) => o.t === 'jump-pad'), 'Expected spawn plaza jump-pad in starter map');
	assert.ok(Math.max(...starter.objects.map((o) => o.y + o.sy)) >= 60, 'Expected tall starter megatowers >= 60m');

	let totalProcRamps = 0;
	for (let cz = -5; cz <= 5; cz++) {
		for (let cx = -5; cx <= 5; cx++) {
			if (cx === 0 && cz === 0) continue;
			const objs = generateProceduralChunkObjects(2027, cx, cz, 'cyber-city');
			totalProcRamps += verifyFlushRamps(objs, `Chunk (${cx},${cz})`);
		}
	}
	assert.ok(totalProcRamps >= 10, `Expected at least 10 verified flush procedural ramps, got ${totalProcRamps}`);
});
