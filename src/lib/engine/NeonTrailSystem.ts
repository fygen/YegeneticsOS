import * as THREE from 'three';
import type { TrailSegmentPacket } from '$lib/types';
import {
	evaluateTrailInteraction,
	pruneTrailSegments,
	type TrailActorProbe,
	type TrailInteractionResult,
	type TrailSegment
} from './NeonTrailMath';

const MAX_TRAIL_SEGMENTS = 320;
const TRAIL_HEIGHT = 1.65;

interface TrailVisualEntry {
	seg: TrailSegment;
	fillMesh: THREE.Mesh;
	fillMat: THREE.MeshBasicMaterial;
	edgeLine: THREE.Line;
	edgeMat: THREE.LineBasicMaterial;
	geo: THREE.BufferGeometry;
}

/**
 * 3D banked neon energy ribbon system for MotoArena & universal `rule trails on`.
 * Renders leaning walls matching rider roll angles, supports riding sloped ribbons as ramps,
 * and broadcasts lightweight segments over P2P.
 */
export class NeonTrailSystem {
	private scene: THREE.Scene;
	private group = new THREE.Group();
	private entries: TrailVisualEntry[] = [];
	private anchors = new Map<string, { x: number; y: number; z: number }>();
	private seq = 0;

	constructor(scene: THREE.Scene) {
		this.scene = scene;
		this.scene.add(this.group);
	}

	resetRiderAnchor(ownerId: string): void {
		this.anchors.delete(ownerId);
	}

	recordRiderPoint(opts: {
		ownerId: string;
		ownerName: string;
		color: string;
		x: number;
		y: number;
		z: number;
		roll: number;
		maxAge: number;
		minStep?: number;
		yaw?: number;
		rearOffset?: number;
	}): TrailSegment | null {
		const offset = opts.rearOffset ?? 0;
		const px = opts.yaw !== undefined && offset !== 0 ? opts.x + Math.sin(opts.yaw) * offset : opts.x;
		const py = opts.y;
		const pz = opts.yaw !== undefined && offset !== 0 ? opts.z + Math.cos(opts.yaw) * offset : opts.z;

		const prev = this.anchors.get(opts.ownerId);
		if (!prev) {
			this.anchors.set(opts.ownerId, { x: px, y: py, z: pz });
			return null;
		}
		const dist = Math.hypot(px - prev.x, py - prev.y, pz - prev.z);
		const step = opts.minStep ?? 1.35;
		if (dist < step) return null;
		if (dist > 14) {
			this.anchors.set(opts.ownerId, { x: px, y: py, z: pz });
			return null;
		}

		this.seq += 1;
		const seg: TrailSegment = {
			id: `tr-${opts.ownerId}-${this.seq}`,
			ownerId: opts.ownerId,
			ownerName: opts.ownerName,
			color: opts.color,
			ax: prev.x,
			ay: prev.y + 0.04,
			az: prev.z,
			bx: px,
			by: py + 0.04,
			bz: pz,
			roll: opts.roll,
			height: TRAIL_HEIGHT,
			age: 0,
			maxAge: opts.maxAge
		};
		this.anchors.set(opts.ownerId, { x: px, y: py, z: pz });
		this.addSegmentVisual(seg);
		return seg;
	}

	addRemoteSegment(pkt: TrailSegmentPacket): void {
		if (this.entries.some((e) => e.seg.id === pkt.id)) return;
		this.addSegmentVisual({
			id: pkt.id,
			ownerId: pkt.ownerId,
			ownerName: pkt.ownerName,
			color: pkt.color,
			ax: pkt.ax,
			ay: pkt.ay,
			az: pkt.az,
			bx: pkt.bx,
			by: pkt.by,
			bz: pkt.bz,
			roll: pkt.roll,
			height: pkt.height,
			age: 0,
			maxAge: pkt.maxAge
		});
	}

	private addSegmentVisual(seg: TrailSegment): void {
		while (this.entries.length >= MAX_TRAIL_SEGMENTS) {
			const oldest = this.entries.shift();
			if (oldest) this.disposeEntry(oldest);
		}

		const dx = seg.bx - seg.ax;
		const dz = seg.bz - seg.az;
		const len = Math.max(0.01, Math.hypot(dx, dz));
		const nx = -dz / len;
		const nz = dx / len;

		// Top edge banks horizontally along normal when leaning (|roll| > 0), carving slanted rideable ramps
		const effH = Math.max(0.65, Math.cos(Math.min(1.2, Math.abs(seg.roll))) * seg.height);
		const leanOffset = Math.sin(seg.roll) * seg.height * 1.45;
		const txA = seg.ax + nx * leanOffset;
		const tzA = seg.az + nz * leanOffset;
		const txB = seg.bx + nx * leanOffset;
		const tzB = seg.bz + nz * leanOffset;

		const positions = new Float32Array([
			seg.ax, seg.ay, seg.az,
			seg.bx, seg.by, seg.bz,
			txB, seg.by + effH, tzB,
			seg.ax, seg.ay, seg.az,
			txB, seg.by + effH, tzB,
			txA, seg.ay + effH, tzA
		]);

		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
		geo.computeVertexNormals();

		const fillMat = new THREE.MeshBasicMaterial({
			color: seg.color,
			transparent: true,
			opacity: 0.48,
			side: THREE.DoubleSide
		});
		const fillMesh = new THREE.Mesh(geo, fillMat);

		const edgeGeo = new THREE.BufferGeometry();
		edgeGeo.setAttribute(
			'position',
			new THREE.BufferAttribute(
				new Float32Array([
					txA, seg.ay + effH + 0.02, tzA,
					txB, seg.by + effH + 0.02, tzB
				]),
				3
			)
		);
		const edgeMat = new THREE.LineBasicMaterial({
			color: seg.color,
			transparent: true,
			opacity: 0.95
		});
		const edgeLine = new THREE.Line(edgeGeo, edgeMat);

		this.group.add(fillMesh, edgeLine);
		this.entries.push({ seg, fillMesh, fillMat, edgeLine, edgeMat, geo });
	}

	update(dt: number): void {
		if (this.entries.length === 0) return;
		const aliveSet = new Set(
			pruneTrailSegments(
				this.entries.map((e) => e.seg),
				dt
			)
		);
		for (let i = this.entries.length - 1; i >= 0; i--) {
			const e = this.entries[i];
			if (!aliveSet.has(e.seg)) {
				this.disposeEntry(e);
				this.entries.splice(i, 1);
				continue;
			}
			if (e.seg.maxAge > 0) {
				const rem = e.seg.maxAge - e.seg.age;
				if (rem < 1.2) {
					const fade = Math.max(0.05, rem / 1.2);
					e.fillMat.opacity = 0.48 * fade;
					e.edgeMat.opacity = 0.95 * fade;
				}
			}
		}
	}

	evaluateActor(
		actor: TrailActorProbe,
		opts?: { selfGraceSec?: number; crashSpeedMin?: number }
	): TrailInteractionResult {
		if (this.entries.length === 0) return { kind: 'none' };
		return evaluateTrailInteraction(actor, this.getSegments(), opts);
	}

	getSegments(): TrailSegment[] {
		return this.entries.map((e) => e.seg);
	}

	getLatestRemainingSec(ownerId?: string): number | null {
		for (let i = this.entries.length - 1; i >= 0; i--) {
			const seg = this.entries[i].seg;
			if (ownerId && seg.ownerId !== ownerId) continue;
			if (seg.maxAge <= 0) return null;
			return Math.max(0, Number((seg.maxAge - seg.age).toFixed(1)));
		}
		return null;
	}

	clear(): void {
		for (const e of this.entries) this.disposeEntry(e);
		this.entries = [];
		this.anchors.clear();
	}

	dispose(): void {
		this.clear();
		this.scene.remove(this.group);
	}

	private disposeEntry(e: TrailVisualEntry): void {
		this.group.remove(e.fillMesh, e.edgeLine);
		e.geo.dispose();
		e.fillMat.dispose();
		e.edgeLine.geometry.dispose();
		e.edgeMat.dispose();
	}
}
