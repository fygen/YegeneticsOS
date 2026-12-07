import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeMvtTile } from '../src/lib/engine/osm/MvtTileDecoder.ts';
import {
	OSM_DEFAULT_ZOOM,
	OSM_DEM_ZOOM,
	OSM_PRESET_LOCATIONS,
	buildOsmMapId,
	computePolygonBounds2D,
	computeSeaDatumElevation,
	decodeTerrariumPixel,
	ensureRingWinding,
	estimateBuildingHeight,
	latLonToLocalMeters,
	latLonToTile,
	localMetersToLatLon,
	metersPerDegLat,
	metersPerDegLon,
	pointInPolygon2D,
	sampleHeightGridBilinear,
	signedPolygonArea2D,
	tilePixelToLatLon
} from '../src/lib/engine/osm/OsmGeoMath.ts';
import { classifyOsmPoi } from '../src/lib/engine/osm/OsmPoiCatalog.ts';
import { validateWorldMap } from '../src/lib/engine/WorldMapSchema.ts';

function encodeVarint(n: number): number[] {
	const out: number[] = [];
	let v = n >>> 0;
	while (v >= 0x80) {
		out.push((v & 0x7f) | 0x80);
		v >>>= 7;
	}
	out.push(v);
	return out;
}

function zigzag32(n: number): number {
	return ((n << 1) ^ (n >> 31)) >>> 0;
}

function ldField(fieldNum: number, payload: number[]): number[] {
	return [...encodeVarint((fieldNum << 3) | 2), ...encodeVarint(payload.length), ...payload];
}

function strBytes(s: string): number[] {
	return Array.from(new TextEncoder().encode(s));
}

function packGeomPolygon(rings: Array<Array<[number, number]>>): number[] {
	const cmds: number[] = [];
	let cx = 0;
	let cy = 0;
	for (const ring of rings) {
		cmds.push((1 & 0x7) | (1 << 3));
		cmds.push(zigzag32(ring[0][0] - cx), zigzag32(ring[0][1] - cy));
		cx = ring[0][0];
		cy = ring[0][1];
		cmds.push((2 & 0x7) | ((ring.length - 1) << 3));
		for (let i = 1; i < ring.length; i++) {
			cmds.push(zigzag32(ring[i][0] - cx), zigzag32(ring[i][1] - cy));
			cx = ring[i][0];
			cy = ring[i][1];
		}
		cmds.push((7 & 0x7) | (1 << 3));
	}
	return cmds.flatMap(encodeVarint);
}

function packGeomLine(pts: Array<[number, number]>): number[] {
	const cmds: number[] = [];
	let cx = pts[0][0];
	let cy = pts[0][1];
	cmds.push((1 & 0x7) | (1 << 3), zigzag32(cx), zigzag32(cy));
	cmds.push((2 & 0x7) | ((pts.length - 1) << 3));
	for (let i = 1; i < pts.length; i++) {
		cmds.push(zigzag32(pts[i][0] - cx), zigzag32(pts[i][1] - cy));
		cx = pts[i][0];
		cy = pts[i][1];
	}
	return cmds.flatMap(encodeVarint);
}

function f64Val(v: number): number[] {
	const buf = new ArrayBuffer(8);
	new DataView(buf).setFloat64(0, v, true);
	return [...encodeVarint((3 << 3) | 1), ...Array.from(new Uint8Array(buf))];
}

function buildSyntheticMvtPbf(): Uint8Array {
	// Polygon 1: Trapezoid outer (CW in Y-down) + inner courtyard hole (CCW in Y-down)
	const outer: Array<[number, number]> = [
		[100, 100],
		[220, 110],
		[200, 200],
		[90, 190]
	];
	const hole: Array<[number, number]> = [
		[130, 130],
		[130, 170],
		[170, 170],
		[170, 130]
	];
	const bldFeature = [
		...encodeVarint((1 << 3) | 0),
		...encodeVarint(101),
		...ldField(2, [0, 0].flatMap(encodeVarint)), // render_height: 18.5
		...encodeVarint((3 << 3) | 0),
		...encodeVarint(3), // Polygon
		...ldField(4, packGeomPolygon([outer, hole]))
	];
	const bldLayer = [
		...ldField(1, strBytes('building')),
		...ldField(2, bldFeature),
		...ldField(3, strBytes('render_height')),
		...ldField(4, f64Val(18.5)),
		...encodeVarint((5 << 3) | 0),
		...encodeVarint(4096)
	];

	const roadFeature = [
		...encodeVarint((1 << 3) | 0),
		...encodeVarint(202),
		...ldField(2, [0, 0].flatMap(encodeVarint)),
		...encodeVarint((3 << 3) | 0),
		...encodeVarint(2), // LineString
		...ldField(4, packGeomLine([[50, 300], [450, 320], [800, 360]]))
	];
	const roadLayer = [
		...ldField(1, strBytes('transportation')),
		...ldField(2, roadFeature),
		...ldField(3, strBytes('class')),
		...ldField(4, ldField(1, strBytes('primary'))),
		...encodeVarint((5 << 3) | 0),
		...encodeVarint(4096)
	];

	return new Uint8Array([...ldField(3, bldLayer), ...ldField(3, roadLayer)]);
}

test('MvtTileDecoder decodes trapezoid building polygons with courtyard holes and road linestrings', () => {
	const tile = decodeMvtTile(buildSyntheticMvtPbf());
	assert.ok(tile.layers.building);
	assert.ok(tile.layers.transportation);

	const b = tile.layers.building.features[0];
	assert.equal(b.type, 'polygon');
	assert.equal(b.properties.render_height, 18.5);
	assert.equal(b.polygons?.length, 1);
	assert.equal(b.polygons?.[0].outer.length, 4);
	assert.equal(b.polygons?.[0].holes.length, 1);

	const rd = tile.layers.transportation.features[0];
	assert.equal(rd.type, 'linestring');
	assert.equal(rd.properties.class, 'primary');
	assert.equal(rd.rings[0].length, 3);
	assert.deepEqual(rd.rings[0][2], [800, 360]);
});

test('OsmGeoMath converts Mercator/Terrarium/Bilinear DEM accurately and supports Uskudar preset', () => {
	assert.equal(OSM_PRESET_LOCATIONS[0].id, 'uskudar');
	const { lat, lon } = OSM_PRESET_LOCATIONS[0];
	const tile = latLonToTile(lat, lon, OSM_DEFAULT_ZOOM);
	assert.equal(tile.z, 14);
	assert.ok(tile.x > 9000 && tile.y > 5000);

	const meters = latLonToLocalMeters(lat + 0.001, lon + 0.0015, lat, lon);
	assert.ok(meters.x > 90 && meters.x < 160); // East is +X
	assert.ok(meters.z < -80 && meters.z > -140); // North is -Z
	const back = localMetersToLatLon(meters.x, meters.z, lat, lon);
	assert.ok(Math.abs(back.lat - (lat + 0.001)) < 1e-6);
	assert.ok(Math.abs(back.lon - (lon + 0.0015)) < 1e-6);

	const corner = tilePixelToLatLon(tile.z, tile.x, tile.y, 2048, 2048);
	assert.ok(Math.abs(corner.lat - lat) < 0.03);
	assert.ok(Math.abs(corner.lon - lon) < 0.03);

	assert.equal(decodeTerrariumPixel(128, 0, 0), 0);
	assert.ok(Math.abs(decodeTerrariumPixel(128, 42, 128) - 42.5) < 0.01);

	const grid = new Float32Array([0, 10, 20, 30]); // 2x2
	assert.ok(Math.abs(sampleHeightGridBilinear(grid, 2, 0.5, 0.5) - 15) < 1e-5);
	assert.equal(buildOsmMapId(41.02564, 29.01561), 'osm:41.026:29.016');
});

test('OsmGeoMath polygon collision handles trapezoids, L-shapes, courtyard holes & building heights', () => {
	const lShape: Array<[number, number]> = [
		[0, 0],
		[12, 0],
		[12, 4],
		[4, 4],
		[4, 10],
		[0, 10]
	];
	const hole: Array<[number, number]> = [
		[1, 1],
		[3, 1],
		[3, 3],
		[1, 3]
	];
	assert.equal(pointInPolygon2D(2, 6, lShape), true);
	assert.equal(pointInPolygon2D(9, 2, lShape), true);
	assert.equal(pointInPolygon2D(9, 8, lShape), false); // Concave notch
	assert.equal(pointInPolygon2D(2, 2, lShape, [hole]), false); // Inner courtyard hole
	assert.equal(pointInPolygon2D(10, 2, lShape, [hole]), true);

	const ccw = ensureRingWinding(lShape, true);
	assert.ok(signedPolygonArea2D(ccw) > 0);
	const bounds = computePolygonBounds2D(lShape);
	assert.deepEqual(bounds, { minX: 0, maxX: 12, minZ: 0, maxZ: 10 });

	assert.equal(OSM_DEM_ZOOM, 15);
	assert.ok(metersPerDegLat(41.0256) > 110900 && metersPerDegLat(41.0256) < 111200);
	assert.ok(metersPerDegLon(41.0256) > 83000 && metersPerDegLon(41.0256) < 85000);
	assert.equal(computeSeaDatumElevation(35), 0);
	assert.ok(computeSeaDatumElevation(850) > 800);

	assert.equal(estimateBuildingHeight({ render_height: 24.5 }).height, 24.5);
	const sixFloor = estimateBuildingHeight({ 'building:levels': 6 });
	assert.equal(sixFloor.floors, 6);
	assert.equal(sixFloor.height, 20);

	// OpenFreeMap 5m default placeholder on an urban apartment footprint should upscale to 4-7 floors
	const urbanApt = estimateBuildingHeight(
		{ render_height: 5 },
		2,
		{ footprintAreaM2: 185, urbanDensityHint: 0.7 }
	);
	assert.ok(urbanApt.floors >= 4 && urbanApt.floors <= 7);
	assert.equal(urbanApt.source, 'estimated');

	// Overpass 7-story real building tag & user calibration override
	const ovp7 = estimateBuildingHeight({ render_height: 5 }, 0, {
		footprintAreaM2: 180,
		overpassedLevels: 7,
		urbanDensityHint: 0.8
	});
	assert.equal(ovp7.floors, 7);
	assert.equal(ovp7.height, 23.1);
	assert.equal(ovp7.source, 'osm');

	const userCal = estimateBuildingHeight({ 'building:levels': 4 }, 0, { userOverrideLevels: 9 });
	assert.equal(userCal.floors, 9);
	assert.equal(userCal.source, 'override');

	assert.equal(classifyOsmPoi({ amenity: 'cafe' }).category, 'cafe');
	assert.equal(classifyOsmPoi({ amenity: 'place_of_worship' }).category, 'mosque');
	assert.equal(classifyOsmPoi({ amenity: 'pharmacy' }).category, 'medical');
	assert.equal(classifyOsmPoi({ railway: 'subway' }).category, 'transit');
	assert.equal(classifyOsmPoi({ shop: 'supermarket' }).category, 'shop');
	assert.equal(classifyOsmPoi({ leisure: 'park' }).category, 'park');
});

test('WorldMapSchema validates osmWorld metadata safely', () => {
	const valid = validateWorldMap({
		ygMapVersion: 1,
		id: 'osm:41.026:29.016',
		name: 'Üsküdar',
		mode: 'sandbox',
		infinite: true,
		osmWorld: { lat: 41.0256, lon: 29.0156, label: 'İstanbul · Üsküdar', style: 'daylight' },
		bounds: { minX: -2000, maxX: 2000, minZ: -2000, maxZ: 2000, maxY: 260 },
		objects: []
	});
	assert.equal(valid.ok, true);
	assert.equal(valid.map?.osmWorld?.style, 'daylight');
	assert.equal(valid.map?.osmWorld?.lat, 41.0256);

	const badLat = validateWorldMap({
		ygMapVersion: 1,
		id: 'osm:bad',
		name: 'Invalid',
		mode: 'sandbox',
		osmWorld: { lat: 999, lon: 29, label: 'Bad' },
		bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100, maxY: 100 },
		objects: []
	});
	assert.equal(badLat.ok, true);
	assert.equal(badLat.map?.osmWorld, undefined);
});
