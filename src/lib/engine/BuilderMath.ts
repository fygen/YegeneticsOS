import type { MapObjectDef, MapObjectKind } from './WorldMapSchema.ts';

export interface BlockFootprint {
	x: number;
	y: number;
	z: number;
	sx: number;
	sy: number;
	sz: number;
	ry?: number;
}

export interface PrefabBlock {
	dx: number;
	dy: number;
	dz: number;
	t: MapObjectKind;
	sx: number;
	sy: number;
	sz: number;
	ry: number;
	c?: string;
}

function snapToStep(val: number, step: number): number {
	const safeStep = step > 0 ? step : 1;
	return Math.round(val / safeStep) * safeStep;
}

function getRotatedHalfExtents(sx: number, sz: number, ryRad: number): { hx: number; hz: number } {
	const c = Math.abs(Math.cos(ryRad));
	const s = Math.abs(Math.sin(ryRad));
	return {
		hx: (c * sx + s * sz) * 0.5,
		hz: (s * sx + c * sz) * 0.5
	};
}

/**
 * Computes exact 3D placement coordinates when snapping a new block onto any face
 * (±X side, ±Y top/bottom, ±Z side) of an existing block.
 */
export function computeFaceSnapPlacement(
	hit: BlockFootprint,
	normal: { x: number; y: number; z: number },
	newSize: { sx: number; sy: number; sz: number },
	rotDeg: number,
	gridStep = 1
): { x: number; y: number; z: number } {
	const ax = Math.abs(normal.x);
	const ay = Math.abs(normal.y);
	const az = Math.abs(normal.z);

	const hitHalf = getRotatedHalfExtents(hit.sx, hit.sz, hit.ry ?? 0);
	const newHalf = getRotatedHalfExtents(newSize.sx, newSize.sz, (rotDeg * Math.PI) / 180);

	if (ay >= ax && ay >= az) {
		const signY = normal.y >= 0 ? 1 : -1;
		const ny = signY > 0 ? hit.y + hit.sy : Math.max(0, hit.y - newSize.sy);
		return {
			x: snapToStep(hit.x, gridStep),
			y: Number(ny.toFixed(2)),
			z: snapToStep(hit.z, gridStep)
		};
	}

	if (ax >= az) {
		const signX = normal.x >= 0 ? 1 : -1;
		const nx = hit.x + signX * (hitHalf.hx + newHalf.hx);
		return {
			x: Number(nx.toFixed(2)),
			y: Number(Math.max(0, hit.y).toFixed(2)),
			z: snapToStep(hit.z, gridStep)
		};
	}

	const signZ = normal.z >= 0 ? 1 : -1;
	const nz = hit.z + signZ * (hitHalf.hz + newHalf.hz);
	return {
		x: snapToStep(hit.x, gridStep),
		y: Number(Math.max(0, hit.y).toFixed(2)),
		z: Number(nz.toFixed(2))
	};
}

/**
 * Extracts all map objects whose centers fall inside the 3D selection box
 * [cornerA, cornerB] into a portable prefab centered on the box bottom-center.
 */
export function extractRegionPrefab(
	objects: MapObjectDef[],
	cornerA: { x: number; y: number; z: number },
	cornerB: { x: number; y: number; z: number }
): { blocks: PrefabBlock[]; indices: number[] } {
	const minX = Math.min(cornerA.x, cornerB.x) - 0.5;
	const maxX = Math.max(cornerA.x, cornerB.x) + 0.5;
	const minY = Math.min(cornerA.y, cornerB.y) - 0.5;
	const maxY = Math.max(cornerA.y, cornerB.y) + 0.5;
	const minZ = Math.min(cornerA.z, cornerB.z) - 0.5;
	const maxZ = Math.max(cornerA.z, cornerB.z) + 0.5;

	const selectedIndices: number[] = [];
	const selectedObjs: MapObjectDef[] = [];

	for (let i = 0; i < objects.length; i++) {
		const o = objects[i];
		const cy = o.y + o.sy * 0.5;
		if (
			o.x >= minX &&
			o.x <= maxX &&
			o.z >= minZ &&
			o.z <= maxZ &&
			((o.y >= minY && o.y <= maxY) || (cy >= minY && cy <= maxY))
		) {
			selectedIndices.push(i);
			selectedObjs.push(o);
		}
	}

	if (selectedObjs.length === 0) {
		return { blocks: [], indices: [] };
	}

	let anchorX = 0;
	let anchorZ = 0;
	let minBaseY = Infinity;
	for (let i = 0; i < selectedObjs.length; i++) {
		anchorX += selectedObjs[i].x;
		anchorZ += selectedObjs[i].z;
		if (selectedObjs[i].y < minBaseY) minBaseY = selectedObjs[i].y;
	}
	anchorX = snapToStep(anchorX / selectedObjs.length, 1);
	anchorZ = snapToStep(anchorZ / selectedObjs.length, 1);
	if (!Number.isFinite(minBaseY)) minBaseY = 0;

	const blocks: PrefabBlock[] = selectedObjs.map((o) => ({
		dx: Number((o.x - anchorX).toFixed(2)),
		dy: Number((o.y - minBaseY).toFixed(2)),
		dz: Number((o.z - anchorZ).toFixed(2)),
		t: o.t,
		sx: o.sx,
		sy: o.sy,
		sz: o.sz,
		ry: o.ry ?? 0,
		c: o.c
	}));

	return { blocks, indices: selectedIndices };
}

/**
 * Stamps a copied prefab anchored at `anchor`, rotated clockwise/CCW around Y by `rotDeg`,
 * clamping coordinates to map bounds and enforcing object budget.
 */
export function stampRegionPrefab(
	blocks: PrefabBlock[],
	anchor: { x: number; y: number; z: number },
	rotDeg: number,
	bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
	remainingBudget: number
): MapObjectDef[] {
	if (remainingBudget <= 0 || blocks.length === 0) return [];
	const rad = (rotDeg * Math.PI) / 180;
	const cos = Math.cos(rad);
	const sin = Math.sin(rad);
	const out: MapObjectDef[] = [];

	const limit = Math.min(blocks.length, remainingBudget);
	for (let i = 0; i < limit; i++) {
		const b = blocks[i];
		// Three.js Y rotation convention: x' = x*cos + z*sin, z' = -x*sin + z*cos
		const rx = b.dx * cos + b.dz * sin;
		const rz = -b.dx * sin + b.dz * cos;
		const px = Math.max(bounds.minX + 1, Math.min(bounds.maxX - 1, Number((anchor.x + rx).toFixed(2))));
		const py = Number(Math.max(0, anchor.y + b.dy).toFixed(2));
		const pz = Math.max(bounds.minZ + 1, Math.min(bounds.maxZ - 1, Number((anchor.z + rz).toFixed(2))));
		out.push({
			t: b.t,
			x: px,
			y: py,
			z: pz,
			sx: b.sx,
			sy: b.sy,
			sz: b.sz,
			ry: b.ry + rad,
			c: b.c
		});
	}
	return out;
}

/**
 * Generates snapped coordinates along a straight line for Sky Camera Drag-Fill wall/floor brushing.
 */
export function generateDragFillLine(
	start: { x: number; y: number; z: number },
	end: { x: number; y: number; z: number },
	stepX: number,
	stepZ: number,
	maxCount = 32
): Array<{ x: number; y: number; z: number }> {
	const sx = Math.max(0.5, stepX);
	const sz = Math.max(0.5, stepZ);
	const dx = end.x - start.x;
	const dz = end.z - start.z;
	const stepsX = Math.abs(dx) / sx;
	const stepsZ = Math.abs(dz) / sz;
	const n = Math.min(maxCount - 1, Math.max(0, Math.round(Math.max(stepsX, stepsZ))));
	const points: Array<{ x: number; y: number; z: number }> = [];
	const seen = new Set<string>();

	for (let i = 0; i <= n; i++) {
		const t = n === 0 ? 0 : i / n;
		const px = snapToStep(start.x + dx * t, sx);
		const pz = snapToStep(start.z + dz * t, sz);
		const py = Number(Math.max(0, start.y).toFixed(2));
		const key = `${px}:${py}:${pz}`;
		if (!seen.has(key)) {
			seen.add(key);
			points.push({ x: px, y: py, z: pz });
		}
	}
	return points;
}
