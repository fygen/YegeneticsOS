function hash2(ix: number, iz: number, seed: number): number {
	let h = (seed | 0) ^ Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function hash3(ix: number, iy: number, iz: number, seed: number): number {
	let h =
		(seed | 0) ^
		Math.imul(ix | 0, 374761393) ^
		Math.imul(iy | 0, 668265263) ^
		Math.imul(iz | 0, 2147483647);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t: number): number {
	return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

/**
 * Deterministic seeded 2D value noise returning [-1, 1].
 */
export function noise2D(x: number, z: number, seed: number): number {
	const ix = Math.floor(x);
	const iz = Math.floor(z);
	const fx = smooth(x - ix);
	const fz = smooth(z - iz);

	const v00 = hash2(ix, iz, seed);
	const v10 = hash2(ix + 1, iz, seed);
	const v01 = hash2(ix, iz + 1, seed);
	const v11 = hash2(ix + 1, iz + 1, seed);

	const n = lerp(lerp(v00, v10, fx), lerp(v01, v11, fx), fz);
	return n * 2 - 1;
}

/**
 * Deterministic seeded 3D smooth value noise returning [-1, 1].
 */
export function noise3D(x: number, y: number, z: number, seed: number): number {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	const iz = Math.floor(z);
	const fx = smooth(x - ix);
	const fy = smooth(y - iy);
	const fz = smooth(z - iz);

	const c000 = hash3(ix, iy, iz, seed);
	const c100 = hash3(ix + 1, iy, iz, seed);
	const c010 = hash3(ix, iy + 1, iz, seed);
	const c110 = hash3(ix + 1, iy + 1, iz, seed);
	const c001 = hash3(ix, iy, iz + 1, seed);
	const c101 = hash3(ix + 1, iy, iz + 1, seed);
	const c011 = hash3(ix, iy + 1, iz + 1, seed);
	const c111 = hash3(ix + 1, iy + 1, iz + 1, seed);

	const x00 = lerp(c000, c100, fx);
	const x10 = lerp(c010, c110, fx);
	const x01 = lerp(c001, c101, fx);
	const x11 = lerp(c011, c111, fx);

	const y0 = lerp(x00, x10, fy);
	const y1 = lerp(x01, x11, fy);
	return lerp(y0, y1, fz) * 2 - 1;
}

export function fbm2D(x: number, z: number, seed: number, octaves = 3): number {
	let sum = 0;
	let amp = 0.55;
	let freq = 1;
	let norm = 0;
	for (let i = 0; i < octaves; i++) {
		sum += noise2D(x * freq, z * freq, seed + i * 71) * amp;
		norm += amp;
		amp *= 0.5;
		freq *= 2.02;
	}
	return norm > 0 ? sum / norm : 0;
}

/**
 * Inverted Ridge Noise (`1 - |n|`) in [0, 1]; sharp ridges near 1.0 carve Data Trenches.
 */
export function ridge2D(x: number, z: number, seed: number): number {
	return 1 - Math.abs(noise2D(x, z, seed));
}

/**
 * 3D Worley/Voronoi cellular distance returning [0, ~1.2] for angular subterranean Archive Halls.
 */
export function worley3D(x: number, y: number, z: number, seed: number): number {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	const iz = Math.floor(z);
	let minDistSq = 99;

	for (let dx = -1; dx <= 1; dx++) {
		for (let dy = -1; dy <= 1; dy++) {
			for (let dz = -1; dz <= 1; dz++) {
				const cx = ix + dx;
				const cy = iy + dy;
				const cz = iz + dz;
				const px = cx + hash3(cx, cy, cz, seed);
				const py = cy + hash3(cx, cy, cz, seed + 19);
				const pz = cz + hash3(cx, cy, cz, seed + 47);
				const distSq = (px - x) * (px - x) + (py - y) * (py - y) + (pz - z) * (pz - z);
				if (distSq < minDistSq) minDistSq = distSq;
			}
		}
	}
	return Math.sqrt(minDistSq);
}
