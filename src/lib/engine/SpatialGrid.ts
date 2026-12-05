import * as THREE from 'three';

/**
 * O(1) 2D Spatial Hash Grid for collision & proximity lookups without
 * scanning every obstacle in large custom / OSM city maps.
 */
export class SpatialGrid<T> {
	private readonly cellSize: number;
	private cells = new Map<string, T[]>();
	private readonly seen = new Set<T>();

	constructor(cellSize = 16) {
		this.cellSize = Math.max(4, cellSize);
	}

	clear(): void {
		this.cells.clear();
	}

	private cellIndex(coord: number): number {
		return Math.floor(coord / this.cellSize);
	}

	insertBox(item: T, minX: number, maxX: number, minZ: number, maxZ: number): void {
		const ix0 = this.cellIndex(minX);
		const ix1 = this.cellIndex(maxX);
		const iz0 = this.cellIndex(minZ);
		const iz1 = this.cellIndex(maxZ);

		for (let ix = ix0; ix <= ix1; ix++) {
			for (let iz = iz0; iz <= iz1; iz++) {
				const key = `${ix}:${iz}`;
				let bucket = this.cells.get(key);
				if (!bucket) {
					bucket = [];
					this.cells.set(key, bucket);
				}
				bucket.push(item);
			}
		}
	}

	/**
	 * Queries unique items overlapping [x - radius, x + radius] x [z - radius, z + radius].
	 * Reuses caller-provided `out` array when supplied to minimize GC allocations.
	 */
	queryNearby(x: number, z: number, radius: number, out: T[] = []): T[] {
		out.length = 0;
		this.seen.clear();

		const ix0 = this.cellIndex(x - radius);
		const ix1 = this.cellIndex(x + radius);
		const iz0 = this.cellIndex(z - radius);
		const iz1 = this.cellIndex(z + radius);

		for (let ix = ix0; ix <= ix1; ix++) {
			for (let iz = iz0; iz <= iz1; iz++) {
				const bucket = this.cells.get(`${ix}:${iz}`);
				if (!bucket) continue;
				for (let i = 0; i < bucket.length; i++) {
					const item = bucket[i];
					if (!this.seen.has(item)) {
						this.seen.add(item);
						out.push(item);
					}
				}
			}
		}
		this.seen.clear();
		return out;
	}

	getCellCount(): number {
		return this.cells.size;
	}
}

export interface CullableChunk {
	object: THREE.Object3D;
	sphere: THREE.Sphere;
}

/**
 * Zero-GC camera frustum + fog-horizon chunk culler.
 */
export class ChunkFrustumCuller {
	private readonly frustum = new THREE.Frustum();
	private readonly projScreenMatrix = new THREE.Matrix4();

	update(chunks: CullableChunk[], camera: THREE.PerspectiveCamera, maxFogDist = 96): number {
		camera.updateMatrixWorld();
		this.projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
		this.frustum.setFromProjectionMatrix(this.projScreenMatrix);

		const camPos = camera.position;
		let visibleCount = 0;

		for (let i = 0; i < chunks.length; i++) {
			const c = chunks[i];
			const dx = c.sphere.center.x - camPos.x;
			const dy = c.sphere.center.y - camPos.y;
			const dz = c.sphere.center.z - camPos.z;
			const maxDist = maxFogDist + c.sphere.radius;
			const distSq = dx * dx + dy * dy + dz * dz;

			const visible = distSq <= maxDist * maxDist && this.frustum.intersectsSphere(c.sphere);
			c.object.visible = visible;
			if (visible) visibleCount++;
		}
		return visibleCount;
	}
}
