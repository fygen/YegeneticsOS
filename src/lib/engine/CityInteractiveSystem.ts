import * as THREE from 'three';
import type { EcosystemBiome } from '$lib/types';
import {
	createCodeRepairChallenge,
	runCodeRepairTests,
	type CodeRepairChallengeState
} from './CodeRepairChallenge';
import {
	createCircuitPuzzle,
	createWorldConduitChain,
	rotatePuzzleCell,
	rotateWorldConduitNode,
	type CircuitPuzzleState,
	type WorldConduitChainState
} from './PowerGridPuzzle';
import {
	getChunkInteractiveSpecs,
	hashChunkCoords,
	type ChunkInteractiveSpec,
	type ElevatorFloorStop
} from './ProceduralChunkMath';

export interface ActiveElevatorShaftInfo {
	id: string;
	buildingName: string;
	x: number;
	z: number;
	maxUnlockedY: number;
	floors: Array<ElevatorFloorStop & { locked: boolean }>;
	chunkKey: string;
}

export interface CityInteractPrompt {
	id: string;
	kind: ChunkInteractiveSpec['kind'];
	label: string;
	energyCost: number;
	canAfford: boolean;
}

export type CityInteractOutcome =
	| { type: 'none' }
	| { type: 'insufficient-energy'; required: number }
	| { type: 'open-elevator'; shaft: ActiveElevatorShaftInfo }
	| { type: 'open-puzzle'; puzzle: CircuitPuzzleState; chunkKey: string; unlocksElevator: boolean }
	| {
			type: 'conduit-rotated';
			chainId: string;
			poweredCount: number;
			totalCount: number;
			completed: boolean;
			chunkKey: string;
			rewardCredits: number;
			rewardEnergy: number;
	  }
	| {
			type: 'repaired-circuit';
			id: string;
			chunkKey: string;
			energyCost: number;
			rewardCredits: number;
			x: number;
			y: number;
			z: number;
	  }
	| {
			type: 'aligned-antenna';
			id: string;
			chunkKey: string;
			rewardCredits: number;
			rewardEnergy: number;
			x: number;
			y: number;
			z: number;
	  }
	| {
			type: 'built-well-antenna';
			id: string;
			chunkKey: string;
			rewardCredits: number;
			rewardEnergy: number;
			x: number;
			y: number;
			z: number;
	  }
	| {
			type: 'lit-lamp';
			id: string;
			chunkKey: string;
			energyCost: number;
			rewardCredits: number;
			x: number;
			y: number;
			z: number;
	  }
	| {
			type: 'open-code-terminal';
			challenge: CodeRepairChallengeState;
			chunkKey: string;
	  };

interface ChunkVisualBundle {
	chunkKey: string;
	group: THREE.Group;
	specs: ChunkInteractiveSpec[];
	shaftVisuals: Array<{
		spec: Extract<ChunkInteractiveSpec, { kind: 'elevator-shaft' }>;
		beamMat: THREE.MeshBasicMaterial;
		ringMesh: THREE.Mesh;
		ringMat: THREE.MeshBasicMaterial;
		topY: number;
	}>;
	conduitVisuals: Array<{
		chainId: string;
		nodeIndex: number;
		x: number;
		y: number;
		z: number;
		barGroup: THREE.Group;
		barMat: THREE.MeshBasicMaterial;
		wireMat: THREE.MeshBasicMaterial;
	}>;
	reactorVisuals: Array<{
		spec: Extract<ChunkInteractiveSpec, { kind: 'reactor-puzzle' }>;
		coreMesh: THREE.Mesh;
		coreMat: THREE.MeshBasicMaterial;
	}>;
	circuitVisuals: Array<{
		spec: Extract<ChunkInteractiveSpec, { kind: 'broken-circuit' }>;
		mat: THREE.MeshBasicMaterial;
		haloMat: THREE.MeshBasicMaterial;
	}>;
	antennaVisuals: Array<{
		spec: Extract<ChunkInteractiveSpec, { kind: 'rooftop-antenna' }>;
		dishGroup: THREE.Group;
		mat: THREE.MeshBasicMaterial;
		signalBeam: THREE.Mesh;
	}>;
	wellVisuals: Array<{
		spec: Extract<ChunkInteractiveSpec, { kind: 'energy-well' }>;
		towerGroup: THREE.Group;
		ringMesh: THREE.Mesh;
		mat: THREE.MeshBasicMaterial;
	}>;
	lampVisuals: Array<{
		spec: Extract<ChunkInteractiveSpec, { kind: 'street-lamp' }>;
		bulbMat: THREE.MeshBasicMaterial;
		coneMesh: THREE.Mesh;
	}>;
	terminalVisuals: Array<{
		spec: Extract<ChunkInteractiveSpec, { kind: 'code-terminal' }>;
		screenMat: THREE.MeshBasicMaterial;
		screenMesh: THREE.Mesh;
	}>;
	disposables: Array<{ dispose: () => void }>;
}

/**
 * Renders & manages interactive Cyber-City Neon Light-Elevators (up to 20F), 3D rotating energy conduits,
 * tiered 3x3/4x4 reactor puzzles, 20F rooftop antennas, collector wells, broken circuits & street lamps.
 */
export class CityInteractiveSystem {
	readonly group = new THREE.Group();
	private scene: THREE.Scene;
	private bundles = new Map<string, ChunkVisualBundle>();

	// Persistent state across chunk streaming
	private conduitChains = new Map<string, WorldConduitChainState>();
	private puzzles = new Map<string, CircuitPuzzleState>();
	private codeChallenges = new Map<string, CodeRepairChallengeState>();
	private completedConduits = new Set<string>();
	private repairedCircuits = new Set<string>();
	private alignedAntennas = new Set<string>();
	private builtWells = new Set<string>();
	private litLamps = new Set<string>();
	private unlockedElevatorChunks = new Set<string>();
	private elapsed = 0;

	// Shared base geometries
	private pedGeo = new THREE.BoxGeometry(1.1, 0.8, 1.1);
	private barGeo = new THREE.BoxGeometry(1.4, 0.28, 0.34);
	private wireGeo = new THREE.BoxGeometry(0.28, 0.08, 2.8);
	private octGeo = new THREE.OctahedronGeometry(0.55, 0);
	private ringGeo = new THREE.TorusGeometry(1.15, 0.055, 6, 24);
	private boxGeo = new THREE.BoxGeometry(0.85, 1.15, 0.55);
	private poleGeo = new THREE.CylinderGeometry(0.12, 0.16, 4.6, 8);
	private bulbGeo = new THREE.SphereGeometry(0.32, 10, 8);
	private coneGeo = new THREE.ConeGeometry(1.8, 4.4, 12, 1, true);
	private mastGeo = new THREE.CylinderGeometry(0.14, 0.32, 8.8, 8);
	private dishGeo = new THREE.BoxGeometry(1.8, 0.18, 0.9);
	private darkMat = new THREE.MeshStandardMaterial({ color: 0x0a1424, roughness: 0.25, metalness: 0.85 });

	constructor(scene: THREE.Scene) {
		this.scene = scene;
		this.scene.add(this.group);
	}

	syncChunks(coords: Array<{ cx: number; cz: number }>, seed: number, biome: EcosystemBiome, active: boolean): void {
		if (!active || biome !== 'cyber-city') {
			this.clearAll();
			return;
		}
		const keep = new Set<string>();
		// Always ensure origin (0,0) plaza is populated cleanly
		const allCoords = [{ cx: 0, cz: 0 }, ...coords.filter((c) => !(c.cx === 0 && c.cz === 0))];
		for (let i = 0; i < allCoords.length; i++) {
			const { cx, cz } = allCoords[i];
			const key = `${cx},${cz}`;
			keep.add(key);
			if (!this.bundles.has(key)) {
				const specs = getChunkInteractiveSpecs(seed, cx, cz, biome);
				this.bundles.set(key, this.buildChunkBundle(key, cx, cz, seed, specs));
			}
		}
		for (const [k, b] of this.bundles.entries()) {
			if (!keep.has(k)) {
				this.group.remove(b.group);
				for (const d of b.disposables) d.dispose();
				this.bundles.delete(k);
			}
		}
	}

	private buildChunkBundle(
		key: string,
		cx: number,
		cz: number,
		seed: number,
		specs: ChunkInteractiveSpec[]
	): ChunkVisualBundle {
		const bGroup = new THREE.Group();
		this.group.add(bGroup);
		const disposables: Array<{ dispose: () => void }> = [];

		const bundle: ChunkVisualBundle = {
			chunkKey: key,
			group: bGroup,
			specs,
			shaftVisuals: [],
			conduitVisuals: [],
			reactorVisuals: [],
			circuitVisuals: [],
			antennaVisuals: [],
			wellVisuals: [],
			lampVisuals: [],
			terminalVisuals: [],
			disposables
		};

		for (const sp of specs) {
			if (sp.kind === 'elevator-shaft') {
				const topY = sp.floors[sp.floors.length - 1]?.y ?? 20;
				const height = topY + 2.2;
				const locked = sp.lockedAboveY !== undefined && !this.unlockedElevatorChunks.has(key);
				const beamGeo = new THREE.CylinderGeometry(1.05, 1.05, height, 14, 1, true);
				const beamMat = new THREE.MeshBasicMaterial({
					color: locked ? 0xff7733 : 0x00e5ff,
					transparent: true,
					opacity: 0.16,
					blending: THREE.AdditiveBlending,
					side: THREE.DoubleSide,
					depthWrite: false
				});
				const beamMesh = new THREE.Mesh(beamGeo, beamMat);
				beamMesh.position.set(sp.x, sp.baseY + height * 0.5, sp.z);

				const ringMat = new THREE.MeshBasicMaterial({
					color: locked ? 0xff9e00 : 0x00ff9d,
					transparent: true,
					opacity: 0.85
				});
				const ringMesh = new THREE.Mesh(this.ringGeo, ringMat);
				ringMesh.rotation.x = Math.PI / 2;
				ringMesh.position.set(sp.x, sp.baseY + 0.35, sp.z);

				// Floor landing rings at each floor elevation
				for (const fl of sp.floors) {
					const padRing = new THREE.Mesh(this.ringGeo, ringMat);
					padRing.rotation.x = Math.PI / 2;
					padRing.scale.setScalar(1.06);
					padRing.position.set(sp.x, fl.y + 0.08, sp.z);
					bGroup.add(padRing);
				}

				bGroup.add(beamMesh, ringMesh);
				disposables.push(beamGeo, beamMat, ringMat);
				bundle.shaftVisuals.push({ spec: sp, beamMat, ringMesh, ringMat, topY });
			} else if (sp.kind === 'conduit-chain') {
				if (!this.conduitChains.has(sp.id)) {
					this.conduitChains.set(sp.id, createWorldConduitChain(sp.id, hashChunkCoords(seed + 911, cx, cz)));
				}
				const chain = this.conduitChains.get(sp.id)!;
				for (let nIdx = 0; nIdx < sp.nodes.length; nIdx++) {
					const pt = sp.nodes[nIdx];
					const nodeState = chain.nodes[nIdx];
					const ped = new THREE.Mesh(this.pedGeo, this.darkMat);
					ped.position.set(pt.x, pt.y + 0.4, pt.z);

					const barMat = new THREE.MeshBasicMaterial({
						color: nodeState?.powered ? 0x00ff9d : 0xff9e00
					});
					const barGroup = new THREE.Group();
					barGroup.position.set(pt.x, pt.y + 0.98, pt.z);
					barGroup.rotation.y = (nodeState?.rot ?? 0) * (Math.PI * 0.5);
					const barMesh = new THREE.Mesh(this.barGeo, barMat);
					barGroup.add(barMesh);

					const wireMat = new THREE.MeshBasicMaterial({
						color: nodeState?.powered ? 0x00ff9d : 0x24364a
					});
					const wireMesh = new THREE.Mesh(this.wireGeo, wireMat);
					wireMesh.position.set(pt.x, pt.y + 0.06, pt.z - 1.1);
					wireMesh.rotation.y = -Math.PI * 0.25;

					bGroup.add(ped, barGroup, wireMesh);
					disposables.push(barMat, wireMat);
					bundle.conduitVisuals.push({
						chainId: sp.id,
						nodeIndex: nIdx,
						x: pt.x,
						y: pt.y,
						z: pt.z,
						barGroup,
						barMat,
						wireMat
					});
				}
			} else if (sp.kind === 'reactor-puzzle') {
				if (!this.puzzles.has(sp.id)) {
					this.puzzles.set(
						sp.id,
						createCircuitPuzzle(sp.id, hashChunkCoords(seed + 517, cx, cz), sp.tier, sp.label)
					);
				}
				const puzzle = this.puzzles.get(sp.id)!;
				const ped = new THREE.Mesh(this.pedGeo, this.darkMat);
				ped.position.set(sp.x, sp.y + 0.45, sp.z);
				ped.scale.set(1.3, 1.1, 1.3);

				const coreMat = new THREE.MeshBasicMaterial({
					color: puzzle.solved ? 0x00ff9d : sp.tier === 2 ? 0xffaa00 : 0x00e5ff,
					wireframe: true
				});
				const coreMesh = new THREE.Mesh(this.octGeo, coreMat);
				coreMesh.position.set(sp.x, sp.y + 1.55, sp.z);

				bGroup.add(ped, coreMesh);
				disposables.push(coreMat);
				bundle.reactorVisuals.push({ spec: sp, coreMesh, coreMat });
			} else if (sp.kind === 'broken-circuit') {
				const fixed = this.repairedCircuits.has(sp.id);
				const mat = new THREE.MeshBasicMaterial({
					color: fixed ? 0x00ff9d : 0xff4422
				});
				const box = new THREE.Mesh(this.boxGeo, mat);
				box.position.set(sp.x, sp.y + 0.65, sp.z);

				const haloMat = new THREE.MeshBasicMaterial({
					color: fixed ? 0x00ff9d : 0xff8800,
					transparent: true,
					opacity: fixed ? 0.55 : 0.7
				});
				const halo = new THREE.Mesh(this.ringGeo, haloMat);
				halo.rotation.x = Math.PI / 2;
				halo.position.set(sp.x, sp.y + 0.08, sp.z);

				bGroup.add(box, halo);
				disposables.push(mat, haloMat);
				bundle.circuitVisuals.push({ spec: sp, mat, haloMat });
			} else if (sp.kind === 'rooftop-antenna') {
				const aligned = this.alignedAntennas.has(sp.id);
				const mat = new THREE.MeshBasicMaterial({
					color: aligned ? 0x00ff9d : 0xff5522
				});
				const mast = new THREE.Mesh(this.mastGeo, this.darkMat);
				mast.scale.set(0.6, 0.45, 0.6);
				mast.position.set(sp.x, sp.y + 2.0, sp.z);

				const dishGroup = new THREE.Group();
				dishGroup.position.set(sp.x, sp.y + 4.1, sp.z);
				dishGroup.rotation.z = aligned ? 0 : 0.48;
				const dish = new THREE.Mesh(this.dishGeo, mat);
				dishGroup.add(dish);

				const beamGeo = new THREE.CylinderGeometry(0.18, 0.35, 36, 8, 1, true);
				const beamMat = new THREE.MeshBasicMaterial({
					color: 0x00f0ff,
					transparent: true,
					opacity: 0.45,
					blending: THREE.AdditiveBlending,
					depthWrite: false
				});
				const signalBeam = new THREE.Mesh(beamGeo, beamMat);
				signalBeam.position.set(sp.x, sp.y + 22, sp.z);
				signalBeam.visible = aligned;

				bGroup.add(mast, dishGroup, signalBeam);
				disposables.push(mat, beamGeo, beamMat);
				bundle.antennaVisuals.push({ spec: sp, dishGroup, mat, signalBeam });
			} else if (sp.kind === 'energy-well') {
				const built = this.builtWells.has(sp.id);
				const mat = new THREE.MeshBasicMaterial({
					color: built ? 0x00ff9d : 0x00e5ff,
					transparent: true,
					opacity: 0.82
				});
				const ringMesh = new THREE.Mesh(this.ringGeo, mat);
				ringMesh.rotation.x = Math.PI / 2;
				ringMesh.scale.setScalar(1.4);
				ringMesh.position.set(sp.x, sp.y + 0.12, sp.z);

				const towerGroup = new THREE.Group();
				towerGroup.position.set(sp.x, sp.y, sp.z);
				const mast = new THREE.Mesh(this.mastGeo, this.darkMat);
				mast.position.y = 4.4;
				const tip = new THREE.Mesh(this.octGeo, mat);
				tip.position.y = 9.2;
				towerGroup.add(mast, tip);
				towerGroup.visible = built;

				bGroup.add(ringMesh, towerGroup);
				disposables.push(mat);
				bundle.wellVisuals.push({ spec: sp, towerGroup, ringMesh, mat });
			} else if (sp.kind === 'street-lamp') {
				const lit = this.litLamps.has(sp.id);
				const pole = new THREE.Mesh(this.poleGeo, this.darkMat);
				pole.position.set(sp.x, sp.y + 2.3, sp.z);
				const bulbMat = new THREE.MeshBasicMaterial({
					color: lit ? 0x88f7ff : 0x1b2738
				});
				const bulb = new THREE.Mesh(this.bulbGeo, bulbMat);
				bulb.position.set(sp.x, sp.y + 4.7, sp.z);

				const coneMat = new THREE.MeshBasicMaterial({
					color: 0x00e5ff,
					transparent: true,
					opacity: 0.16,
					blending: THREE.AdditiveBlending,
					side: THREE.DoubleSide,
					depthWrite: false
				});
				const coneMesh = new THREE.Mesh(this.coneGeo, coneMat);
				coneMesh.position.set(sp.x, sp.y + 2.3, sp.z);
				coneMesh.visible = lit;

				bGroup.add(pole, bulb, coneMesh);
				disposables.push(bulbMat, coneMat);
				bundle.lampVisuals.push({ spec: sp, bulbMat, coneMesh });
			} else if (sp.kind === 'code-terminal') {
				if (!this.codeChallenges.has(sp.id)) {
					this.codeChallenges.set(
						sp.id,
						createCodeRepairChallenge(sp.id, hashChunkCoords(seed + 1301, cx, cz), sp.chunkKey)
					);
				}
				const chal = this.codeChallenges.get(sp.id)!;
				const desk = new THREE.Mesh(this.pedGeo, this.darkMat);
				desk.position.set(sp.x, sp.y + 0.5, sp.z);
				desk.scale.set(1.25, 1.25, 0.9);

				const screenMat = new THREE.MeshBasicMaterial({
					color: chal.solved ? 0x00ff9d : 0xffaa00
				});
				const screenMesh = new THREE.Mesh(this.dishGeo, screenMat);
				screenMesh.position.set(sp.x, sp.y + 1.45, sp.z);
				screenMesh.scale.set(0.68, 3.6, 0.14);
				screenMesh.rotation.x = -0.35;

				bGroup.add(desk, screenMesh);
				disposables.push(screenMat);
				bundle.terminalVisuals.push({ spec: sp, screenMat, screenMesh });
			}
		}

		return bundle;
	}

	update(
		dt: number,
		feetPos: { x: number; y: number; z: number },
		playerEnergy: number
	): { activeShaft: ActiveElevatorShaftInfo | null; nearestPrompt: CityInteractPrompt | null } {
		this.elapsed += dt;
		let activeShaft: ActiveElevatorShaftInfo | null = null;
		let nearestPrompt: CityInteractPrompt | null = null;
		let bestDistSq = Infinity;

		for (const bundle of this.bundles.values()) {
			const unlocked = this.unlockedElevatorChunks.has(bundle.chunkKey);

			for (const sv of bundle.shaftVisuals) {
				const span = Math.max(4, sv.topY);
				sv.ringMesh.position.y = sv.spec.baseY + ((this.elapsed * 7.5) % span);
				const dx = feetPos.x - sv.spec.x;
				const dz = feetPos.z - sv.spec.z;
				const dSq = dx * dx + dz * dz;
				const maxUnlockedY =
					sv.spec.lockedAboveY !== undefined && !unlocked ? sv.spec.lockedAboveY : sv.topY;

				if (dSq < 2.2 * 2.2) {
					activeShaft = {
						id: sv.spec.id,
						buildingName: sv.spec.buildingName,
						x: sv.spec.x,
						z: sv.spec.z,
						maxUnlockedY,
						floors: sv.spec.floors.map((fl) => ({ ...fl, locked: fl.y > maxUnlockedY + 0.1 })),
						chunkKey: sv.spec.chunkKey
					};
					if (dSq < bestDistSq) {
						bestDistSq = dSq;
						nearestPrompt = {
							id: sv.spec.id,
							kind: 'elevator-shaft',
							label: `[E] ${sv.spec.buildingName} · SPACE ↑`,
							energyCost: 0,
							canAfford: true
						};
					}
				}
			}

			for (const cv of bundle.conduitVisuals) {
				if (this.completedConduits.has(cv.chainId)) continue;
				const dSq = (feetPos.x - cv.x) ** 2 + (feetPos.z - cv.z) ** 2;
				if (dSq < 14 && Math.abs(feetPos.y - cv.y) < 3.5 && dSq < bestDistSq) {
					bestDistSq = dSq;
					nearestPrompt = {
						id: `${cv.chainId}:${cv.nodeIndex}`,
						kind: 'conduit-chain',
						label: `[E] ENERJİ İLETİM BLOĞUNU ÇEVİR (${cv.nodeIndex + 1}/3)`,
						energyCost: 0,
						canAfford: true
					};
				}
			}

			for (const rv of bundle.reactorVisuals) {
				rv.coreMesh.rotation.y += dt * 1.6;
				rv.coreMesh.rotation.x += dt * 0.8;
				const pState = this.puzzles.get(rv.spec.id);
				if (pState?.solved) continue;
				const dSq = (feetPos.x - rv.spec.x) ** 2 + (feetPos.z - rv.spec.z) ** 2;
				if (dSq < 15 && Math.abs(feetPos.y - rv.spec.y) < 3.5 && dSq < bestDistSq) {
					bestDistSq = dSq;
					nearestPrompt = {
						id: rv.spec.id,
						kind: 'reactor-puzzle',
						label: `[E] ${rv.spec.label}`,
						energyCost: 0,
						canAfford: true
					};
				}
			}

			for (const bcv of bundle.circuitVisuals) {
				const repaired = this.repairedCircuits.has(bcv.spec.id);
				if (!repaired) {
					const flick = Math.sin(this.elapsed * 14) > 0 ? 0xff4422 : 0xffaa00;
					bcv.mat.color.setHex(flick);
					const dSq = (feetPos.x - bcv.spec.x) ** 2 + (feetPos.z - bcv.spec.z) ** 2;
					if (dSq < 15 && Math.abs(feetPos.y - bcv.spec.y) < 3.5 && dSq < bestDistSq) {
						bestDistSq = dSq;
						nearestPrompt = {
							id: bcv.spec.id,
							kind: 'broken-circuit',
							label: `[E] DEVREYİ ONAR (-${bcv.spec.energyCost} EN)`,
							energyCost: bcv.spec.energyCost,
							canAfford: playerEnergy >= bcv.spec.energyCost
						};
					}
				}
			}

			for (const av of bundle.antennaVisuals) {
				if (this.alignedAntennas.has(av.spec.id)) continue;
				const dSq = (feetPos.x - av.spec.x) ** 2 + (feetPos.z - av.spec.z) ** 2;
				if (dSq < 18 && Math.abs(feetPos.y - av.spec.y) < 4.0 && dSq < bestDistSq) {
					bestDistSq = dSq;
					nearestPrompt = {
						id: av.spec.id,
						kind: 'rooftop-antenna',
						label: '[E] 20F ÇATI ANTENİNİ HİZALA',
						energyCost: 0,
						canAfford: true
					};
				}
			}

			for (const wv of bundle.wellVisuals) {
				if (!this.builtWells.has(wv.spec.id)) {
					const s = 1.25 + Math.sin(this.elapsed * 3.2) * 0.2;
					wv.ringMesh.scale.setScalar(s);
					const dSq = (feetPos.x - wv.spec.x) ** 2 + (feetPos.z - wv.spec.z) ** 2;
					if (dSq < 18 && Math.abs(feetPos.y - wv.spec.y) < 3.5 && dSq < bestDistSq) {
						bestDistSq = dSq;
						nearestPrompt = {
							id: wv.spec.id,
							kind: 'energy-well',
							label: '[E] ENERJİ TOPLAYICI ANTEN KUR',
							energyCost: 0,
							canAfford: true
						};
					}
				}
			}

			for (const lv of bundle.lampVisuals) {
				if (this.litLamps.has(lv.spec.id)) continue;
				const dSq = (feetPos.x - lv.spec.x) ** 2 + (feetPos.z - lv.spec.z) ** 2;
				if (dSq < 15 && Math.abs(feetPos.y - lv.spec.y) < 3.5 && dSq < bestDistSq) {
					bestDistSq = dSq;
					nearestPrompt = {
						id: lv.spec.id,
						kind: 'street-lamp',
						label: `[E] SOKAK LAMBASINI YAK (-${lv.spec.energyCost} EN)`,
						energyCost: lv.spec.energyCost,
						canAfford: playerEnergy >= lv.spec.energyCost
					};
				}
			}

			for (const tv of bundle.terminalVisuals) {
				const chal = this.codeChallenges.get(tv.spec.id);
				if (chal?.solved) continue;
				const dSq = (feetPos.x - tv.spec.x) ** 2 + (feetPos.z - tv.spec.z) ** 2;
				if (dSq < 15 && Math.abs(feetPos.y - tv.spec.y) < 3.5 && dSq < bestDistSq) {
					bestDistSq = dSq;
					nearestPrompt = {
						id: tv.spec.id,
						kind: 'code-terminal',
						label: `[E] ${tv.spec.label} · TEST ÇALIŞTIR`,
						energyCost: 0,
						canAfford: true
					};
				}
			}
		}

		return { activeShaft, nearestPrompt };
	}

	interactNearest(
		feetPos: { x: number; y: number; z: number },
		playerEnergy: number
	): CityInteractOutcome {
		const { activeShaft, nearestPrompt } = this.update(0, feetPos, playerEnergy);
		if (!nearestPrompt) return { type: 'none' };

		if (!nearestPrompt.canAfford) {
			return { type: 'insufficient-energy', required: nearestPrompt.energyCost };
		}

		if (nearestPrompt.kind === 'elevator-shaft' && activeShaft) {
			return { type: 'open-elevator', shaft: activeShaft };
		}

		for (const bundle of this.bundles.values()) {
			if (nearestPrompt.kind === 'conduit-chain') {
				const [chainId, idxStr] = nearestPrompt.id.split(':');
				const nodeIdx = Number(idxStr);
				const prev = this.conduitChains.get(chainId);
				if (prev) {
					const next = rotateWorldConduitNode(prev, nodeIdx);
					this.conduitChains.set(chainId, next);
					for (const cv of bundle.conduitVisuals) {
						if (cv.chainId !== chainId) continue;
						const ns = next.nodes[cv.nodeIndex];
						cv.barGroup.rotation.y = ns.rot * (Math.PI * 0.5);
						cv.barMat.color.setHex(ns.powered ? 0x00ff9d : 0xff9e00);
						cv.wireMat.color.setHex(ns.powered ? 0x00ff9d : 0x24364a);
					}
					if (next.completed) {
						this.completedConduits.add(chainId);
						this.unlockChunkVisuals(bundle.chunkKey);
					}
					return {
						type: 'conduit-rotated',
						chainId,
						poweredCount: next.poweredCount,
						totalCount: next.nodes.length,
						completed: next.completed,
						chunkKey: bundle.chunkKey,
						rewardCredits: next.completed ? 95 : 10,
						rewardEnergy: next.completed ? 45 : 0
					};
				}
			}

			if (nearestPrompt.kind === 'reactor-puzzle') {
				const rv = bundle.reactorVisuals.find((x) => x.spec.id === nearestPrompt.id);
				const pState = this.puzzles.get(nearestPrompt.id);
				if (rv && pState) {
					return {
						type: 'open-puzzle',
						puzzle: pState,
						chunkKey: rv.spec.chunkKey,
						unlocksElevator: rv.spec.unlocksElevator
					};
				}
			}

			if (nearestPrompt.kind === 'broken-circuit') {
				const bcv = bundle.circuitVisuals.find((x) => x.spec.id === nearestPrompt.id);
				if (bcv) {
					this.repairedCircuits.add(bcv.spec.id);
					bcv.mat.color.setHex(0x00ff9d);
					bcv.haloMat.color.setHex(0x00ff9d);
					// Also ignite nearby street lamps in the same chunk!
					for (const lv of bundle.lampVisuals) {
						this.litLamps.add(lv.spec.id);
						lv.bulbMat.color.setHex(0x88f7ff);
						lv.coneMesh.visible = true;
					}
					return {
						type: 'repaired-circuit',
						id: bcv.spec.id,
						chunkKey: bcv.spec.chunkKey,
						energyCost: bcv.spec.energyCost,
						rewardCredits: 45,
						x: bcv.spec.x,
						y: bcv.spec.y,
						z: bcv.spec.z
					};
				}
			}

			if (nearestPrompt.kind === 'rooftop-antenna') {
				const av = bundle.antennaVisuals.find((x) => x.spec.id === nearestPrompt.id);
				if (av) {
					this.alignedAntennas.add(av.spec.id);
					av.dishGroup.rotation.z = 0;
					av.mat.color.setHex(0x00ff9d);
					av.signalBeam.visible = true;
					return {
						type: 'aligned-antenna',
						id: av.spec.id,
						chunkKey: av.spec.chunkKey,
						rewardCredits: 85,
						rewardEnergy: 35,
						x: av.spec.x,
						y: av.spec.y,
						z: av.spec.z
					};
				}
			}

			if (nearestPrompt.kind === 'energy-well') {
				const wv = bundle.wellVisuals.find((x) => x.spec.id === nearestPrompt.id);
				if (wv) {
					this.builtWells.add(wv.spec.id);
					wv.towerGroup.visible = true;
					wv.mat.color.setHex(0x00ff9d);
					return {
						type: 'built-well-antenna',
						id: wv.spec.id,
						chunkKey: wv.spec.chunkKey,
						rewardCredits: 55,
						rewardEnergy: 60,
						x: wv.spec.x,
						y: wv.spec.y,
						z: wv.spec.z
					};
				}
			}

			if (nearestPrompt.kind === 'street-lamp') {
				const lv = bundle.lampVisuals.find((x) => x.spec.id === nearestPrompt.id);
				if (lv) {
					this.litLamps.add(lv.spec.id);
					lv.bulbMat.color.setHex(0x88f7ff);
					lv.coneMesh.visible = true;
					return {
						type: 'lit-lamp',
						id: lv.spec.id,
						chunkKey: lv.spec.chunkKey,
						energyCost: lv.spec.energyCost,
						rewardCredits: 30,
						x: lv.spec.x,
						y: lv.spec.y,
						z: lv.spec.z
					};
				}
			}

			if (nearestPrompt.kind === 'code-terminal') {
				const tv = bundle.terminalVisuals.find((x) => x.spec.id === nearestPrompt.id);
				const chal = this.codeChallenges.get(nearestPrompt.id);
				if (tv && chal) {
					return {
						type: 'open-code-terminal',
						challenge: chal,
						chunkKey: tv.spec.chunkKey
					};
				}
			}
		}

		return { type: 'none' };
	}

	rotatePuzzleCell(puzzleId: string, row: number, col: number): { puzzle: CircuitPuzzleState | null; newlySolved: boolean; chunkKey?: string } {
		const prev = this.puzzles.get(puzzleId);
		if (!prev || prev.solved) return { puzzle: prev ?? null, newlySolved: false };
		const next = rotatePuzzleCell(prev, row, col);
		this.puzzles.set(puzzleId, next);
		if (next.solved) {
			for (const b of this.bundles.values()) {
				const rv = b.reactorVisuals.find((x) => x.spec.id === puzzleId);
				if (rv) {
					rv.coreMat.color.setHex(0x00ff9d);
					this.unlockChunkVisuals(b.chunkKey);
					return { puzzle: next, newlySolved: true, chunkKey: b.chunkKey };
				}
			}
		}
		return { puzzle: next, newlySolved: false };
	}

	runCodeTerminalTests(
		terminalId: string,
		submittedLine: string
	): { challenge: CodeRepairChallengeState | null; newlySolved: boolean; chunkKey?: string } {
		const prev = this.codeChallenges.get(terminalId);
		if (!prev) return { challenge: null, newlySolved: false };
		const wasSolved = prev.solved;
		const next = runCodeRepairTests(prev, submittedLine);
		this.codeChallenges.set(terminalId, next);
		if (!wasSolved && next.allPassed) {
			for (const b of this.bundles.values()) {
				const tv = b.terminalVisuals.find((x) => x.spec.id === terminalId);
				if (tv) {
					tv.screenMat.color.setHex(0x00ff9d);
					this.unlockChunkVisuals(b.chunkKey);
					return { challenge: next, newlySolved: true, chunkKey: b.chunkKey };
				}
			}
		}
		return { challenge: next, newlySolved: false };
	}

	igniteNearestLampAt(x: number, z: number, maxRange = 24): { lit: boolean; x?: number; z?: number } {
		let best: { id: string; x: number; z: number; mat: THREE.MeshBasicMaterial; cone: THREE.Mesh } | null = null;
		let bestDSq = maxRange * maxRange;
		for (const b of this.bundles.values()) {
			for (const lv of b.lampVisuals) {
				if (this.litLamps.has(lv.spec.id)) continue;
				const dSq = (lv.spec.x - x) ** 2 + (lv.spec.z - z) ** 2;
				if (dSq < bestDSq) {
					bestDSq = dSq;
					best = { id: lv.spec.id, x: lv.spec.x, z: lv.spec.z, mat: lv.bulbMat, cone: lv.coneMesh };
				}
			}
		}
		if (!best) return { lit: false };
		this.litLamps.add(best.id);
		best.mat.color.setHex(0x88f7ff);
		best.cone.visible = true;
		return { lit: true, x: best.x, z: best.z };
	}

	hydrateProgress(poweredChunkKeys: readonly string[], solvedIds: readonly string[]): void {
		for (const ck of poweredChunkKeys) {
			this.unlockedElevatorChunks.add(ck);
		}
		for (const id of solvedIds) {
			if (id.startsWith('brk_')) this.repairedCircuits.add(id);
			else if (id.startsWith('ant_')) this.alignedAntennas.add(id);
			else if (id.startsWith('well_')) this.builtWells.add(id);
			else if (id.startsWith('lamp_')) this.litLamps.add(id);
			else if (id.startsWith('conduit_')) this.completedConduits.add(id);

			const chal = this.codeChallenges.get(id);
			if (chal && !chal.solved) {
				this.codeChallenges.set(id, { ...chal, allPassed: true, solved: true });
			}
			const puz = this.puzzles.get(id);
			if (puz && !puz.solved) {
				this.puzzles.set(id, { ...puz, solved: true });
			}
		}
		for (const ck of poweredChunkKeys) {
			this.unlockChunkVisuals(ck);
		}
	}

	applyRemoteChunkPower(chunkKey: string, solvedId?: string): void {
		if (solvedId) {
			this.hydrateProgress([chunkKey], [solvedId]);
		} else {
			this.unlockChunkVisuals(chunkKey);
		}
		const b = this.bundles.get(chunkKey);
		if (!b || !solvedId) return;
		for (const tv of b.terminalVisuals) {
			if (tv.spec.id === solvedId) tv.screenMat.color.setHex(0x00ff9d);
		}
		for (const rv of b.reactorVisuals) {
			if (rv.spec.id === solvedId) rv.coreMat.color.setHex(0x00ff9d);
		}
		for (const bcv of b.circuitVisuals) {
			if (bcv.spec.id === solvedId) {
				bcv.mat.color.setHex(0x00ff9d);
				bcv.haloMat.color.setHex(0x00ff9d);
			}
		}
		for (const av of b.antennaVisuals) {
			if (av.spec.id === solvedId) {
				av.dishGroup.rotation.z = 0;
				av.mat.color.setHex(0x00ff9d);
				av.signalBeam.visible = true;
			}
		}
		for (const wv of b.wellVisuals) {
			if (wv.spec.id === solvedId) {
				wv.towerGroup.visible = true;
				wv.mat.color.setHex(0x00ff9d);
			}
		}
	}

	getNavMarkers(
		playerX: number,
		playerZ: number,
		maxRange = 140
	): Array<{ id: string; kind: ChunkInteractiveSpec['kind']; x: number; z: number; solved: boolean }> {
		const r2 = maxRange * maxRange;
		const out: Array<{ id: string; kind: ChunkInteractiveSpec['kind']; x: number; z: number; solved: boolean }> = [];
		for (const b of this.bundles.values()) {
			for (const sp of b.specs) {
				if (sp.kind === 'street-lamp') continue;
				const sx = sp.kind === 'conduit-chain' ? sp.nodes[0].x : sp.x;
				const sz = sp.kind === 'conduit-chain' ? sp.nodes[0].z : sp.z;
				if ((sx - playerX) ** 2 + (sz - playerZ) ** 2 > r2) continue;
				let solved = false;
				if (sp.kind === 'elevator-shaft') solved = sp.lockedAboveY === undefined || this.unlockedElevatorChunks.has(b.chunkKey);
				else if (sp.kind === 'reactor-puzzle') solved = Boolean(this.puzzles.get(sp.id)?.solved);
				else if (sp.kind === 'code-terminal') solved = Boolean(this.codeChallenges.get(sp.id)?.solved);
				else if (sp.kind === 'broken-circuit') solved = this.repairedCircuits.has(sp.id);
				else if (sp.kind === 'rooftop-antenna') solved = this.alignedAntennas.has(sp.id);
				else if (sp.kind === 'energy-well') solved = this.builtWells.has(sp.id);
				else if (sp.kind === 'conduit-chain') solved = this.completedConduits.has(sp.id);
				out.push({ id: sp.id, kind: sp.kind, x: sx, z: sz, solved });
			}
		}
		return out;
	}

	private unlockChunkVisuals(chunkKey: string): void {
		this.unlockedElevatorChunks.add(chunkKey);
		const bundle = this.bundles.get(chunkKey);
		if (!bundle) return;
		for (const sv of bundle.shaftVisuals) {
			sv.beamMat.color.setHex(0x00e5ff);
			sv.ringMat.color.setHex(0x00ff9d);
		}
		for (const lv of bundle.lampVisuals) {
			this.litLamps.add(lv.spec.id);
			lv.bulbMat.color.setHex(0x88f7ff);
			lv.coneMesh.visible = true;
		}
	}

	clearAll(): void {
		for (const b of this.bundles.values()) {
			this.group.remove(b.group);
			for (const d of b.disposables) d.dispose();
		}
		this.bundles.clear();
	}

	dispose(): void {
		this.clearAll();
		this.pedGeo.dispose();
		this.barGeo.dispose();
		this.wireGeo.dispose();
		this.octGeo.dispose();
		this.ringGeo.dispose();
		this.boxGeo.dispose();
		this.poleGeo.dispose();
		this.bulbGeo.dispose();
		this.coneGeo.dispose();
		this.mastGeo.dispose();
		this.dishGeo.dispose();
		this.darkMat.dispose();
		this.scene.remove(this.group);
	}
}
