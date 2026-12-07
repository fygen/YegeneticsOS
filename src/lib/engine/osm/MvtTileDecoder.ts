export type MvtGeomType = 'point' | 'linestring' | 'polygon';

export interface MvtPolygonPart {
	outer: Array<[number, number]>;
	holes: Array<Array<[number, number]>>;
}

export interface MvtFeature {
	id: number;
	type: MvtGeomType;
	properties: Record<string, string | number | boolean>;
	rings: Array<Array<[number, number]>>;
	polygons?: MvtPolygonPart[];
}

export interface MvtLayer {
	name: string;
	extent: number;
	features: MvtFeature[];
}

export interface MvtTile {
	layers: Record<string, MvtLayer>;
}

const DEFAULT_OSM_LAYERS = new Set([
	'building',
	'transportation',
	'transportation_name',
	'water',
	'park',
	'landcover',
	'poi',
	'place'
]);

class PbfReader {
	readonly buf: Uint8Array;
	readonly view: DataView;
	pos: number;
	readonly end: number;

	constructor(buf: Uint8Array, pos = 0, end = buf.length) {
		this.buf = buf;
		this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
		this.pos = pos;
		this.end = end;
	}

	readVarint(): number {
		let result = 0;
		let shift = 0;
		while (this.pos < this.end) {
			const b = this.buf[this.pos++];
			result += (b & 0x7f) * 2 ** shift;
			if ((b & 0x80) === 0) return result;
			shift += 7;
			if (shift > 56) break;
		}
		return result;
	}

	readSVarint(): number {
		const raw = this.readVarint();
		const big = BigInt(Math.trunc(raw));
		const signed = (big >> 1n) ^ -(big & 1n);
		return Number(signed);
	}

	readInt64Varint(): number {
		let lo = 0n;
		let shift = 0n;
		while (this.pos < this.end) {
			const b = BigInt(this.buf[this.pos++]);
			lo |= (b & 0x7fn) << shift;
			if ((b & 0x80n) === 0n) {
				if (lo >= (1n << 63n)) {
					lo -= 1n << 64n;
				}
				return Number(lo);
			}
			shift += 7n;
			if (shift > 64n) break;
		}
		return Number(lo);
	}

	readFloat(): number {
		if (this.pos + 4 > this.end) {
			this.pos = this.end;
			return 0;
		}
		const v = this.view.getFloat32(this.pos, true);
		this.pos += 4;
		return v;
	}

	readDouble(): number {
		if (this.pos + 8 > this.end) {
			this.pos = this.end;
			return 0;
		}
		const v = this.view.getFloat64(this.pos, true);
		this.pos += 8;
		return v;
	}

	readString(): string {
		const len = this.readVarint();
		const end = Math.min(this.end, this.pos + len);
		const slice = this.buf.subarray(this.pos, end);
		this.pos = end;
		return new TextDecoder().decode(slice);
	}

	readSubEnd(): number {
		const len = this.readVarint();
		return Math.min(this.end, this.pos + len);
	}

	readPackedUint32(): number[] {
		const subEnd = this.readSubEnd();
		const out: number[] = [];
		while (this.pos < subEnd) {
			out.push(this.readVarint() >>> 0);
		}
		return out;
	}

	skip(wireType: number): void {
		if (wireType === 0) {
			this.readVarint();
		} else if (wireType === 1) {
			this.pos = Math.min(this.end, this.pos + 8);
		} else if (wireType === 2) {
			const subEnd = this.readSubEnd();
			this.pos = subEnd;
		} else if (wireType === 5) {
			this.pos = Math.min(this.end, this.pos + 4);
		} else {
			this.pos = this.end;
		}
	}
}

function unzigzag32(n: number): number {
	return (n >>> 1) ^ -(n & 1);
}

function ringSignedAreaTile(ring: Array<[number, number]>): number {
	let sum = 0;
	for (let i = 0; i < ring.length; i++) {
		const a = ring[i];
		const b = ring[(i + 1) % ring.length];
		sum += a[0] * b[1] - b[0] * a[1];
	}
	return sum * 0.5;
}

function decodeGeometry(commands: number[], geomType: MvtGeomType): {
	rings: Array<Array<[number, number]>>;
	polygons?: MvtPolygonPart[];
} {
	const rings: Array<Array<[number, number]>> = [];
	let current: Array<[number, number]> = [];
	let x = 0;
	let y = 0;
	let i = 0;

	while (i < commands.length) {
		const header = commands[i++] >>> 0;
		const cmd = header & 0x7;
		const count = header >>> 3;

		if (cmd === 1 || cmd === 2) {
			for (let k = 0; k < count && i + 1 < commands.length; k++) {
				x += unzigzag32(commands[i++] >>> 0);
				y += unzigzag32(commands[i++] >>> 0);
				if (cmd === 1) {
					if (current.length > 0) {
						rings.push(current);
					}
					current = [[x, y]];
				} else {
					current.push([x, y]);
				}
			}
		} else if (cmd === 7) {
			if (current.length > 0) {
				rings.push(current);
				current = [];
			}
		} else {
			break;
		}
	}

	if (current.length > 0) {
		rings.push(current);
	}

	if (geomType !== 'polygon') {
		return { rings };
	}

	const polygons: MvtPolygonPart[] = [];
	for (const r of rings) {
		if (r.length < 3) continue;
		const area = ringSignedAreaTile(r);
		if (Math.abs(area) < 0.5) continue;
		if (area > 0 || polygons.length === 0) {
			polygons.push({ outer: r, holes: [] });
		} else {
			polygons[polygons.length - 1].holes.push(r);
		}
	}

	return { rings, polygons };
}

function decodeValue(r: PbfReader): string | number | boolean | null {
	let out: string | number | boolean | null = null;
	while (r.pos < r.end) {
		const tag = r.readVarint();
		const field = tag >>> 3;
		const wire = tag & 0x7;
		if (field === 1 && wire === 2) out = r.readString();
		else if (field === 2 && wire === 5) out = r.readFloat();
		else if (field === 3 && wire === 1) out = r.readDouble();
		else if (field === 4 && wire === 0) out = r.readInt64Varint();
		else if (field === 5 && wire === 0) out = r.readVarint();
		else if (field === 6 && wire === 0) out = r.readSVarint();
		else if (field === 7 && wire === 0) out = r.readVarint() !== 0;
		else r.skip(wire);
	}
	return out;
}

interface RawFeature {
	id: number;
	tags: number[];
	typeNum: number;
	geom: number[];
}

function decodeFeature(r: PbfReader): RawFeature {
	const raw: RawFeature = { id: 0, tags: [], typeNum: 0, geom: [] };
	while (r.pos < r.end) {
		const tag = r.readVarint();
		const field = tag >>> 3;
		const wire = tag & 0x7;
		if (field === 1 && wire === 0) {
			raw.id = r.readVarint();
		} else if (field === 2) {
			if (wire === 2) {
				raw.tags.push(...r.readPackedUint32());
			} else if (wire === 0) {
				raw.tags.push(r.readVarint() >>> 0);
			} else {
				r.skip(wire);
			}
		} else if (field === 3 && wire === 0) {
			raw.typeNum = r.readVarint();
		} else if (field === 4) {
			if (wire === 2) {
				raw.geom.push(...r.readPackedUint32());
			} else if (wire === 0) {
				raw.geom.push(r.readVarint() >>> 0);
			} else {
				r.skip(wire);
			}
		} else {
			r.skip(wire);
		}
	}
	return raw;
}

function decodeLayer(r: PbfReader, filterLayers?: Set<string>): MvtLayer | null {
	let name = '';
	let extent = 4096;
	const keys: string[] = [];
	const values: Array<string | number | boolean | null> = [];
	const rawFeatures: RawFeature[] = [];

	while (r.pos < r.end) {
		const tag = r.readVarint();
		const field = tag >>> 3;
		const wire = tag & 0x7;
		if (field === 1 && wire === 2) {
			name = r.readString();
			if (filterLayers && !filterLayers.has(name)) {
				r.pos = r.end;
				return null;
			}
		} else if (field === 2 && wire === 2) {
			const subEnd = r.readSubEnd();
			const fr = new PbfReader(r.buf, r.pos, subEnd);
			rawFeatures.push(decodeFeature(fr));
			r.pos = subEnd;
		} else if (field === 3 && wire === 2) {
			keys.push(r.readString());
		} else if (field === 4 && wire === 2) {
			const subEnd = r.readSubEnd();
			const vr = new PbfReader(r.buf, r.pos, subEnd);
			values.push(decodeValue(vr));
			r.pos = subEnd;
		} else if (field === 5 && wire === 0) {
			extent = Math.max(1, r.readVarint());
		} else {
			r.skip(wire);
		}
	}

	if (!name || (filterLayers && !filterLayers.has(name))) return null;

	const features: MvtFeature[] = [];
	for (const rf of rawFeatures) {
		const geomType: MvtGeomType =
			rf.typeNum === 3 ? 'polygon' : rf.typeNum === 2 ? 'linestring' : 'point';
		const props: Record<string, string | number | boolean> = {};
		for (let i = 0; i + 1 < rf.tags.length; i += 2) {
			const k = keys[rf.tags[i]];
			const v = values[rf.tags[i + 1]];
			if (k !== undefined && v !== null && v !== undefined) {
				props[k] = v;
			}
		}
		const decoded = decodeGeometry(rf.geom, geomType);
		if (decoded.rings.length === 0) continue;
		features.push({
			id: rf.id,
			type: geomType,
			properties: props,
			rings: decoded.rings,
			...(decoded.polygons ? { polygons: decoded.polygons } : {})
		});
	}

	return { name, extent, features };
}

export function decodeMvtTile(
	bytes: Uint8Array,
	filterLayers: Set<string> = DEFAULT_OSM_LAYERS
): MvtTile {
	const reader = new PbfReader(bytes);
	const layers: Record<string, MvtLayer> = {};

	while (reader.pos < reader.end) {
		const tag = reader.readVarint();
		const field = tag >>> 3;
		const wire = tag & 0x7;
		if (field === 3 && wire === 2) {
			const subEnd = reader.readSubEnd();
			const layerReader = new PbfReader(bytes, reader.pos, subEnd);
			const layer = decodeLayer(layerReader, filterLayers);
			if (layer) {
				layers[layer.name] = layer;
			}
			reader.pos = subEnd;
		} else {
			reader.skip(wire);
		}
	}

	return { layers };
}
