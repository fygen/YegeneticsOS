import * as THREE from 'three';
import { ECOSYSTEM_KINDS, type MapObjectDef } from './WorldMapSchema';

interface FireWallZone {
	x: number;
	y: number;
	z: number;
	hx: number;
	hy: number;
	hz: number;
	ry: number;
}

interface DataBusZone {
	x: number;
	y: number;
	z: number;
	hx: number;
	hz: number;
	ry: number;
}

interface SpotZone {
	x: number;
	y: number;
	z: number;
	radius: number;
}

export interface EcosystemEffectResult {
	inFirewall: boolean;
	onDataBus: boolean;
	nearGcTree: boolean;
	onCacheBench: boolean;
	nearNullUnit: boolean;
}

/**
 * Renders functional Cyber-OS digital ecosystem structures (Garbage Collector Energy Trees,
 * Hexagonal Faraday Firewall Shelters, Liquid-Light Data Buses, Sync Ping Beacons, 45/90 PCB Traces,
 * Null Deallocator Units, and Cache Benches) and evaluates live player proximity buffs/shelters.
 */
export class EcosystemPropSystem {
	readonly group = new THREE.Group();
	private scene: THREE.Scene;

	private animVoxels: Array<{ mesh: THREE.Object3D; baseY: number; phase: number; mat: THREE.MeshBasicMaterial }> = [];
	private beaconRings: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number }> = [];
	private dataStrips: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number }> = [];

	private firewallZones: FireWallZone[] = [];
	private dataBusZones: DataBusZone[] = [];
	private gcTreeSpots: SpotZone[] = [];
	private cacheBenchSpots: SpotZone[] = [];
	private nullUnitSpots: SpotZone[] = [];

	private propMeshes: THREE.Object3D[] = [];
	private ownDisposables: Array<{ dispose: () => void }> = [];
	private clock = 0;

	// Shared unit geometries (disposed on system dispose)
	private unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
	private unitBoxEdges = new THREE.EdgesGeometry(this.unitBoxGeo);
	private cylGeo = new THREE.CylinderGeometry(0.45, 0.55, 1, 8);
	private octGeo = new THREE.OctahedronGeometry(0.7, 0);
	private ringGeo = new THREE.RingGeometry(0.55, 0.85, 20);
	private voxelGeo = new THREE.BoxGeometry(0.28, 0.28, 0.28);

	constructor(scene: THREE.Scene) {
		this.scene = scene;
		this.scene.add(this.group);
	}

	syncObjects(objects: readonly MapObjectDef[]): void {
		this.clearProps();

		for (let i = 0; i < objects.length; i++) {
			const o = objects[i];
			if (!ECOSYSTEM_KINDS.has(o.t)) continue;

			const root = new THREE.Group();
			root.position.set(o.x, o.y, o.z);
			root.rotation.y = o.ry ?? 0;
			const baseColor = o.c || '#00f0ff';

			if (o.t === 'gc-tree') {
				// Fiber-optic collector trunk + ground PCB root cross + fractal angled light branches + cleaning voxel canopy
				const trunkMat = new THREE.MeshBasicMaterial({
					color: baseColor,
					transparent: true,
					opacity: 0.42
				});
				const trunk = new THREE.Mesh(this.cylGeo, trunkMat);
				trunk.scale.set(o.sx * 0.28, o.sy * 0.68, o.sz * 0.28);
				trunk.position.y = o.sy * 0.34;
				root.add(trunk);
				this.ownDisposables.push(trunkMat);

				const lineMat = new THREE.LineBasicMaterial({ color: '#00ff9d' });
				this.ownDisposables.push(lineMat);
				for (let b = 0; b < 4; b++) {
					const angle = (b * Math.PI) / 2 + Math.PI / 4;
					const pts = [
						new THREE.Vector3(0, 0.06, 0),
						new THREE.Vector3(Math.cos(angle) * o.sx * 0.65, 0.06, Math.sin(angle) * o.sz * 0.65),
						new THREE.Vector3(0, o.sy * 0.58, 0),
						new THREE.Vector3(Math.cos(angle) * o.sx * 0.48, o.sy * 0.92, Math.sin(angle) * o.sz * 0.48)
					];
					const g = new THREE.BufferGeometry().setFromPoints(pts);
					this.ownDisposables.push(g);
					root.add(new THREE.Line(g, lineMat));

					const voxMat = new THREE.MeshBasicMaterial({ color: '#00f0ff' });
					const vox = new THREE.Mesh(this.voxelGeo, voxMat);
					const baseY = o.sy * (0.76 + (b % 2) * 0.14);
					vox.position.set(Math.cos(angle) * o.sx * 0.46, baseY, Math.sin(angle) * o.sz * 0.46);
					root.add(vox);
					this.ownDisposables.push(voxMat);
					this.animVoxels.push({ mesh: vox, baseY, phase: i * 0.7 + b * 1.4, mat: voxMat });
				}
				this.gcTreeSpots.push({ x: o.x, y: o.y, z: o.z, radius: Math.max(4.5, o.sx * 1.4) });
			} else if (o.t === 'firewall-bldg') {
				// Monolithic hexagonal Faraday shelter: side walls, back wall, roof, corner grounding rods, open +Z doorway
				const wallMat = new THREE.MeshStandardMaterial({
					color: 0x05101d,
					roughness: 0.35,
					metalness: 0.75,
					transparent: true,
					opacity: 0.88
				});
				const faradayMat = new THREE.LineBasicMaterial({ color: baseColor });
				const rodMat = new THREE.MeshBasicMaterial({ color: '#ff9e00' });
				const winMat = new THREE.MeshBasicMaterial({
					color: '#00f0ff',
					transparent: true,
					opacity: 0.25,
					side: THREE.DoubleSide
				});
				this.ownDisposables.push(wallMat, faradayMat, rodMat, winMat);

				const wt = 0.55;
				const parts: Array<[number, number, number, number, number, number]> = [
					[-o.sx * 0.5 + wt * 0.5, o.sy * 0.5, 0, wt, o.sy, o.sz],
					[o.sx * 0.5 - wt * 0.5, o.sy * 0.5, 0, wt, o.sy, o.sz],
					[0, o.sy * 0.5, -o.sz * 0.5 + wt * 0.5, o.sx, o.sy, wt],
					[0, o.sy - 0.25, 0, o.sx, 0.5, o.sz]
				];
				for (const [px, py, pz, sx, sy, sz] of parts) {
					const m = new THREE.Mesh(this.unitBoxGeo, wallMat);
					m.scale.set(sx, sy, sz);
					m.position.set(px, py, pz);
					const e = new THREE.LineSegments(this.unitBoxEdges, faradayMat);
					e.scale.set(sx + 0.02, sy + 0.02, sz + 0.02);
					e.position.copy(m.position);
					root.add(m, e);
				}

				// 4 corner grounding lightning rods
				for (const sxSign of [-1, 1]) {
					for (const szSign of [-1, 1]) {
						const rod = new THREE.Mesh(this.unitBoxGeo, rodMat);
						rod.scale.set(0.18, o.sy + 1.4, 0.18);
						rod.position.set(sxSign * (o.sx * 0.5 - 0.15), (o.sy + 1.4) * 0.5, szSign * (o.sz * 0.5 - 0.15));
						root.add(rod);
					}
				}

				// Encrypted doorway portal header (+Z)
				const lintel = new THREE.Mesh(this.unitBoxGeo, winMat);
				lintel.scale.set(o.sx * 0.65, 0.45, 0.22);
				lintel.position.set(0, Math.min(o.sy - 0.7, 3.6), o.sz * 0.5 - 0.12);
				root.add(lintel);

				this.firewallZones.push({
					x: o.x,
					y: o.y,
					z: o.z,
					hx: o.sx * 0.5 - 0.35,
					hy: o.sy,
					hz: o.sz * 0.5 - 0.35,
					ry: o.ry ?? 0
				});
			} else if (o.t === 'data-bus') {
				const baseMat = new THREE.MeshBasicMaterial({ color: '#031d19' });
				const flowMat = new THREE.MeshBasicMaterial({
					color: o.c || '#00ff9d',
					transparent: true,
					opacity: 0.72
				});
				this.ownDisposables.push(baseMat, flowMat);
				const bed = new THREE.Mesh(this.unitBoxGeo, baseMat);
				bed.scale.set(o.sx, o.sy, o.sz);
				bed.position.y = o.sy * 0.5;
				const core = new THREE.Mesh(this.unitBoxGeo, flowMat);
				core.scale.set(o.sx * 0.45, o.sy + 0.05, o.sz * 0.92);
				core.position.y = o.sy * 0.5 + 0.03;
				root.add(bed, core);
				this.dataStrips.push({ mesh: core, mat: flowMat, phase: i * 0.9 });
				this.dataBusZones.push({
					x: o.x,
					y: o.y,
					z: o.z,
					hx: o.sx * 0.5 + 0.6,
					hz: o.sz * 0.5 + 0.4,
					ry: o.ry ?? 0
				});
			} else if (o.t === 'ping-beacon') {
				const poleMat = new THREE.MeshBasicMaterial({ color: '#0a1622' });
				const tipMat = new THREE.MeshBasicMaterial({ color: o.c || '#ffe600' });
				const ringMat = new THREE.MeshBasicMaterial({
					color: o.c || '#ffe600',
					transparent: true,
					opacity: 0.75,
					side: THREE.DoubleSide
				});
				this.ownDisposables.push(poleMat, tipMat, ringMat);
				const pole = new THREE.Mesh(this.unitBoxGeo, poleMat);
				pole.scale.set(0.32, o.sy, 0.32);
				pole.position.y = o.sy * 0.5;
				const orb = new THREE.Mesh(this.octGeo, tipMat);
				orb.scale.setScalar(0.55);
				orb.position.y = o.sy + 0.4;
				const ring = new THREE.Mesh(this.ringGeo, ringMat);
				ring.rotation.x = -Math.PI / 2;
				ring.position.y = o.sy + 0.25;
				root.add(pole, orb, ring);
				this.beaconRings.push({ mesh: ring, mat: ringMat, phase: i * 1.1 });
			} else if (o.t === 'pcb-trace') {
				const traceMat = new THREE.MeshBasicMaterial({
					color: baseColor,
					transparent: true,
					opacity: 0.48
				});
				const wireMat = new THREE.LineBasicMaterial({ color: baseColor });
				this.ownDisposables.push(traceMat, wireMat);
				const strip = new THREE.Mesh(this.unitBoxGeo, traceMat);
				strip.scale.set(o.sx, Math.max(0.08, o.sy), o.sz);
				strip.position.y = Math.max(0.04, o.sy * 0.5);
				const edge = new THREE.LineSegments(this.unitBoxEdges, wireMat);
				edge.scale.set(o.sx + 0.02, Math.max(0.1, o.sy + 0.02), o.sz + 0.02);
				edge.position.copy(strip.position);
				root.add(strip, edge);
			} else if (o.t === 'null-unit') {
				const hullMat = new THREE.MeshStandardMaterial({ color: 0x06040a, roughness: 0.2, metalness: 0.9 });
				const slitMat = new THREE.LineBasicMaterial({ color: o.c || '#b44cff' });
				this.ownDisposables.push(hullMat, slitMat);
				const box = new THREE.Mesh(this.unitBoxGeo, hullMat);
				box.scale.set(o.sx * 0.65, o.sy, o.sz * 0.65);
				box.position.y = o.sy * 0.5;
				const edge = new THREE.LineSegments(this.unitBoxEdges, slitMat);
				edge.scale.set(o.sx * 0.68, o.sy + 0.04, o.sz * 0.68);
				edge.position.copy(box.position);
				root.add(box, edge);
				this.nullUnitSpots.push({ x: o.x, y: o.y, z: o.z, radius: Math.max(3.6, o.sx * 1.8) });
			} else if (o.t === 'cache-bench') {
				const deckMat = new THREE.MeshStandardMaterial({ color: 0x071a26, roughness: 0.3, metalness: 0.7 });
				const trimMat = new THREE.LineBasicMaterial({ color: o.c || '#00ff9d' });
				this.ownDisposables.push(deckMat, trimMat);
				const deck = new THREE.Mesh(this.unitBoxGeo, deckMat);
				deck.scale.set(o.sx, o.sy, o.sz);
				deck.position.y = o.sy * 0.5;
				const edge = new THREE.LineSegments(this.unitBoxEdges, trimMat);
				edge.scale.set(o.sx + 0.02, o.sy + 0.02, o.sz + 0.02);
				edge.position.copy(deck.position);
				root.add(deck, edge);
				this.cacheBenchSpots.push({ x: o.x, y: o.y + o.sy, z: o.z, radius: Math.max(2.6, Math.max(o.sx, o.sz) * 0.55) });
			}

			this.group.add(root);
			this.propMeshes.push(root);
		}
	}

	isPointInsideFirewall(x: number, y: number, z: number): boolean {
		for (let i = 0; i < this.firewallZones.length; i++) {
			const f = this.firewallZones[i];
			if (y < f.y - 0.5 || y > f.y + f.hy + 1.0) continue;
			const dx = x - f.x;
			const dz = z - f.z;
			const cos = Math.cos(-f.ry);
			const sin = Math.sin(-f.ry);
			const lx = dx * cos - dz * sin;
			const lz = dx * sin + dz * cos;
			if (Math.abs(lx) <= f.hx && Math.abs(lz) <= f.hz) {
				return true;
			}
		}
		return false;
	}

	update(dt: number, actorPos: { x: number; y: number; z: number }): EcosystemEffectResult {
		this.clock += dt;

		// Animate floating garbage-collector tree voxels (cycle amber <-> cyan)
		for (let i = 0; i < this.animVoxels.length; i++) {
			const v = this.animVoxels[i];
			const s = Math.sin(this.clock * 2.2 + v.phase);
			v.mesh.position.y = v.baseY + s * 0.35;
			v.mesh.rotation.y += dt * 1.4;
			v.mat.color.setHex(s > 0.65 ? 0xff9e00 : 0x00f0ff);
		}

		// Animate ping beacon expanding rings
		for (let i = 0; i < this.beaconRings.length; i++) {
			const b = this.beaconRings[i];
			const cycle = (this.clock * 0.75 + b.phase) % 1;
			const sc = 0.8 + cycle * 4.5;
			b.mesh.scale.set(sc, sc, 1);
			b.mat.opacity = 0.82 * (1 - cycle);
		}

		// Pulse liquid-light Data Bus strips
		for (let i = 0; i < this.dataStrips.length; i++) {
			const d = this.dataStrips[i];
			d.mat.opacity = 0.55 + 0.3 * Math.sin(this.clock * 6 + d.phase);
		}

		const inFirewall = this.isPointInsideFirewall(actorPos.x, actorPos.y, actorPos.z);

		let onDataBus = false;
		for (let i = 0; i < this.dataBusZones.length; i++) {
			const db = this.dataBusZones[i];
			if (Math.abs(actorPos.y - db.y) > 2.2) continue;
			const dx = actorPos.x - db.x;
			const dz = actorPos.z - db.z;
			const cos = Math.cos(-db.ry);
			const sin = Math.sin(-db.ry);
			const lx = dx * cos - dz * sin;
			const lz = dx * sin + dz * cos;
			if (Math.abs(lx) <= db.hx && Math.abs(lz) <= db.hz) {
				onDataBus = true;
				break;
			}
		}

		let nearGcTree = false;
		for (let i = 0; i < this.gcTreeSpots.length; i++) {
			const t = this.gcTreeSpots[i];
			if (Math.hypot(actorPos.x - t.x, actorPos.z - t.z) <= t.radius && Math.abs(actorPos.y - t.y) <= 5.5) {
				nearGcTree = true;
				break;
			}
		}

		let onCacheBench = false;
		for (let i = 0; i < this.cacheBenchSpots.length; i++) {
			const c = this.cacheBenchSpots[i];
			if (Math.hypot(actorPos.x - c.x, actorPos.z - c.z) <= c.radius && Math.abs(actorPos.y - c.y) <= 2.4) {
				onCacheBench = true;
				break;
			}
		}

		let nearNullUnit = false;
		for (let i = 0; i < this.nullUnitSpots.length; i++) {
			const n = this.nullUnitSpots[i];
			if (Math.hypot(actorPos.x - n.x, actorPos.z - n.z) <= n.radius && Math.abs(actorPos.y - n.y) <= 3.5) {
				nearNullUnit = true;
				break;
			}
		}

		return { inFirewall, onDataBus, nearGcTree, onCacheBench, nearNullUnit };
	}

	clearProps(): void {
		for (let i = 0; i < this.propMeshes.length; i++) {
			this.group.remove(this.propMeshes[i]);
		}
		this.propMeshes = [];
		for (let i = 0; i < this.ownDisposables.length; i++) {
			this.ownDisposables[i].dispose();
		}
		this.ownDisposables = [];
		this.animVoxels = [];
		this.beaconRings = [];
		this.dataStrips = [];
		this.firewallZones = [];
		this.dataBusZones = [];
		this.gcTreeSpots = [];
		this.cacheBenchSpots = [];
		this.nullUnitSpots = [];
	}

	dispose(): void {
		this.clearProps();
		this.unitBoxGeo.dispose();
		this.unitBoxEdges.dispose();
		this.cylGeo.dispose();
		this.octGeo.dispose();
		this.ringGeo.dispose();
		this.voxelGeo.dispose();
		this.scene.remove(this.group);
	}
}
