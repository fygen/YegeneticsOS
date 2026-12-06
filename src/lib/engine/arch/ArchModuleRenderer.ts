import * as THREE from 'three';
import { createArchFacadeMaterial, createBacklitGlassMaterial } from './ArchFacadeMaterial';
import { getSkyscraperHeight } from './ArchModuleCatalog';
import type { ArchModuleDef, ArchModuleKind } from './ArchTerrainMath';

interface AnimatedRef {
	kind: ArchModuleKind;
	group: THREE.Group;
	spinner?: THREE.Object3D;
	baseY: number;
	phase: number;
}

/**
 * Monumental Smoked-Glass & Brushed-Obsidian 3D Architectural Renderer:
 * Builds 48-91m cantilevered skyscrapers with backlit white-cyan glass lobbies,
 * 26m twin-lane elevated skyways, minimalist Outlands Glass Safehouses,
 * and 7 cinema-grade playable modules sharing the strict ice-cyan / amber aesthetic.
 */
export class ArchModuleRenderer {
	readonly group = new THREE.Group();
	private rendered = new Map<string, { group: THREE.Group; mats: THREE.Material[] }>();
	private animated: AnimatedRef[] = [];

	// Shared reusable geometries
	private unitBox = new THREE.BoxGeometry(1, 1, 1);
	private hexCyl = new THREE.CylinderGeometry(1, 1, 1, 6);
	private prismGeo = new THREE.OctahedronGeometry(1.15, 0);
	private ringGeo = new THREE.TorusGeometry(1.5, 0.06, 6, 28);

	// Shared PBR & GLSL Cinematic Materials (reflective obsidian, smoked facade glass, backlit floor glass)
	private polishedObsidianMat = new THREE.MeshStandardMaterial({
		color: 0x0a1320,
		roughness: 0.16,
		metalness: 0.86
	});
	private smokedGlassWallMat = new THREE.MeshPhysicalMaterial({
		color: 0x091d32,
		roughness: 0.12,
		metalness: 0.35,
		transparent: true,
		opacity: 0.62
	});
	private facadeCyanMat = createArchFacadeMaterial('#00d8ff', false);
	private facadeAmberMat = createArchFacadeMaterial('#ff7b00', true);
	private backlitGlassMat = createBacklitGlassMaterial('#d8fbff');
	private hairlineWhiteCyanMat = new THREE.MeshBasicMaterial({ color: 0xd6fbff });
	private hairlineCyanMat = new THREE.MeshBasicMaterial({ color: 0x00d8ff });
	private hairlineAmberMat = new THREE.MeshBasicMaterial({ color: 0xff8400 });

	constructor(scene: THREE.Scene) {
		this.group.name = 'ArchModulesGroup';
		scene.add(this.group);
	}

	private buildCompositeMesh(mod: ArchModuleDef): { meshGroup: THREE.Group; mats: THREE.Material[]; anim?: AnimatedRef } {
		const g = new THREE.Group();
		g.position.set(mod.x, mod.y, mod.z);
		g.rotation.y = mod.ry;

		const isAmber = mod.color === '#ff8400' || mod.color === '#ff5500' || mod.color === '#ff8a00';
		const facadeMat = isAmber ? this.facadeAmberMat : this.facadeCyanMat;
		const edgeMat = isAmber ? this.hairlineAmberMat : this.hairlineCyanMat;
		const mats: THREE.Material[] = [];
		let anim: AnimatedRef | undefined;

		if (mod.kind === 'skyscraper-spire') {
			const h = getSkyscraperHeight(mod);
			// 1. Backlit White-Cyan Frosted Glass Lobby Floor + Open Gallery Ceiling
			const lobbyFloor = new THREE.Mesh(this.unitBox, this.backlitGlassMat);
			lobbyFloor.scale.set(11.6, 0.18, 11.6);
			lobbyFloor.position.y = 0.09;

			const wingL = new THREE.Mesh(this.unitBox, facadeMat);
			wingL.scale.set(2.4, 5.5, 11.6);
			wingL.position.set(-4.6, 2.75, 0);
			const wingR = wingL.clone();
			wingR.position.x = 4.6;

			const lobbyTrimL = new THREE.Mesh(this.unitBox, this.hairlineWhiteCyanMat);
			lobbyTrimL.scale.set(0.14, 5.5, 11.65);
			lobbyTrimL.position.set(-3.36, 2.75, 0);
			const lobbyTrimR = lobbyTrimL.clone();
			lobbyTrimR.position.x = 3.36;

			const podium = new THREE.Mesh(this.unitBox, this.polishedObsidianMat);
			podium.scale.set(12.2, 0.75, 12.2);
			podium.position.y = 5.85;

			// 2. Towering Smoked-Glass Monolith Shaft + Architectural Crown
			const shaftH = h - 10.6;
			const shaft = new THREE.Mesh(this.unitBox, facadeMat);
			shaft.scale.set(10.8, shaftH, 10.8);
			shaft.position.y = 6.2 + shaftH * 0.5;

			const crown = new THREE.Mesh(this.unitBox, this.polishedObsidianMat);
			crown.scale.set(12.4, 4.4, 12.4);
			crown.position.y = h - 2.2;

			const crownGlass = new THREE.Mesh(this.unitBox, this.backlitGlassMat);
			crownGlass.scale.set(11.4, 0.14, 11.4);
			crownGlass.position.y = h + 0.05;

			// Four vertical razor-sharp corner edge lights along entire skyscraper height
			g.add(lobbyFloor, wingL, wingR, lobbyTrimL, lobbyTrimR, podium, shaft, crown, crownGlass);
			for (const [cx, cz] of [
				[-5.45, -5.45],
				[5.45, -5.45],
				[-5.45, 5.45],
				[5.45, 5.45]
			]) {
				const rail = new THREE.Mesh(this.unitBox, edgeMat);
				rail.scale.set(0.16, h - 0.8, 0.16);
				rail.position.set(cx, h * 0.5, cz);
				g.add(rail);
			}
		} else if (mod.kind === 'skyway-span') {
			// Twin-lane 26m Obsidian & Smoked-Glass Elevated Highway
			const deck = new THREE.Mesh(this.unitBox, this.polishedObsidianMat);
			deck.scale.set(6.4, 0.55, 26.0);
			deck.position.y = 0.275;

			const centerStrip = new THREE.Mesh(this.unitBox, this.hairlineWhiteCyanMat);
			centerStrip.scale.set(0.28, 0.04, 25.8);
			centerStrip.position.y = 0.57;

			const curbL = new THREE.Mesh(this.unitBox, this.smokedGlassWallMat);
			curbL.scale.set(0.22, 0.55, 26.0);
			curbL.position.set(-3.08, 0.8, 0);
			const curbR = curbL.clone();
			curbR.position.x = 3.08;

			const railL = new THREE.Mesh(this.unitBox, edgeMat);
			railL.scale.set(0.14, 0.14, 26.0);
			railL.position.set(-3.08, 1.12, 0);
			const railR = railL.clone();
			railR.position.x = 3.08;

			const spine = new THREE.Mesh(this.unitBox, this.polishedObsidianMat);
			spine.scale.set(1.8, 0.9, 25.4);
			spine.position.y = -0.45;

			g.add(deck, centerStrip, curbL, curbR, railL, railR, spine);
			for (let z = -10; z <= 10; z += 5) {
				const rib = new THREE.Mesh(this.unitBox, edgeMat);
				rib.scale.set(6.6, 0.12, 0.2);
				rib.position.set(0, -0.05, z);
				g.add(rib);
			}
		} else if (mod.kind === 'glass-safehouse') {
			// Minimalist Outlands Backlit White-Glass Sanctuary
			const floor = new THREE.Mesh(this.unitBox, this.backlitGlassMat);
			floor.scale.set(11.0, 0.22, 9.0);
			floor.position.y = 0.11;

			const plinth = new THREE.Mesh(this.unitBox, this.polishedObsidianMat);
			plinth.scale.set(11.6, 0.35, 9.6);
			plinth.position.y = -0.15;

			const wallL = new THREE.Mesh(this.unitBox, this.smokedGlassWallMat);
			wallL.scale.set(0.24, 4.3, 8.8);
			wallL.position.set(-5.25, 2.3, 0);
			const wallR = wallL.clone();
			wallR.position.x = 5.25;
			const wallBack = new THREE.Mesh(this.unitBox, this.smokedGlassWallMat);
			wallBack.scale.set(10.6, 4.3, 0.24);
			wallBack.position.set(0, 2.3, -4.25);

			const roof = new THREE.Mesh(this.unitBox, this.polishedObsidianMat);
			roof.scale.set(12.6, 0.65, 10.6);
			roof.position.y = 4.78;

			const roofTrim = new THREE.Mesh(this.unitBox, this.hairlineWhiteCyanMat);
			roofTrim.scale.set(12.68, 0.1, 10.68);
			roofTrim.position.y = 4.44;

			g.add(plinth, floor, wallL, wallR, wallBack, roof, roofTrim);
			for (const [px, pz] of [
				[-5.2, -4.2],
				[5.2, -4.2],
				[-5.2, 4.2],
				[5.2, 4.2]
			]) {
				const post = new THREE.Mesh(this.unitBox, this.hairlineWhiteCyanMat);
				post.scale.set(0.16, 4.4, 0.16);
				post.position.set(px, 2.25, pz);
				g.add(post);
			}
		} else if (mod.kind === 'light-bridge') {
			const deck = new THREE.Mesh(this.unitBox, this.backlitGlassMat);
			deck.scale.set(4.1, 0.26, 12.0);
			deck.position.y = 0.28;

			const beamL = new THREE.Mesh(this.unitBox, this.polishedObsidianMat);
			beamL.scale.set(0.28, 0.56, 12.0);
			beamL.position.set(-2.08, 0.35, 0);
			const beamR = beamL.clone();
			beamR.position.x = 2.08;

			const railL = new THREE.Mesh(this.unitBox, edgeMat);
			railL.scale.set(0.1, 0.12, 12.0);
			railL.position.set(-2.08, 0.68, 0);
			const railR = railL.clone();
			railR.position.x = 2.08;

			g.add(deck, beamL, beamR, railL, railR);
		} else if (mod.kind === 'glass-deck') {
			const frame = new THREE.Mesh(this.unitBox, this.polishedObsidianMat);
			frame.scale.set(7.0, 0.26, 7.0);
			frame.position.y = 0.15;

			const glass = new THREE.Mesh(this.unitBox, this.backlitGlassMat);
			glass.scale.set(6.4, 0.22, 6.4);
			glass.position.y = 0.34;

			const rim = new THREE.Mesh(this.unitBox, this.hairlineWhiteCyanMat);
			rim.scale.set(7.06, 0.08, 7.06);
			rim.position.y = 0.3;

			g.add(frame, rim, glass);
		} else if (mod.kind === 'arch-ramp') {
			const hyp = Math.hypot(9.0, 3.8);
			const angle = Math.atan2(3.8, 9.0);
			const rampDeck = new THREE.Mesh(this.unitBox, this.polishedObsidianMat);
			rampDeck.scale.set(4.3, 0.34, hyp);
			rampDeck.position.set(0, 1.9, 0);
			rampDeck.rotation.x = angle;

			const glassStrip = new THREE.Mesh(this.unitBox, this.backlitGlassMat);
			glassStrip.scale.set(1.6, 0.08, hyp * 0.94);
			glassStrip.position.set(0, 2.08, 0);
			glassStrip.rotation.x = angle;

			const railL = new THREE.Mesh(this.unitBox, this.hairlineAmberMat);
			railL.scale.set(0.14, 0.24, hyp);
			railL.position.set(-2.12, 2.12, 0);
			railL.rotation.x = angle;
			const railR = railL.clone();
			railR.position.x = 2.12;

			const strut = new THREE.Mesh(this.unitBox, facadeMat);
			strut.scale.set(4.1, 3.5, 0.6);
			strut.position.set(0, 1.75, -4.15);

			g.add(rampDeck, glassStrip, railL, railR, strut);
		} else if (mod.kind === 'firewall-dome') {
			const floor = new THREE.Mesh(this.unitBox, this.backlitGlassMat);
			floor.scale.set(7.6, 0.2, 7.6);
			floor.position.y = 0.1;

			const wallL = new THREE.Mesh(this.unitBox, this.smokedGlassWallMat);
			wallL.scale.set(0.24, 4.4, 7.6);
			wallL.position.set(-3.55, 2.3, 0);
			const wallR = wallL.clone();
			wallR.position.x = 3.55;
			const wallB = new THREE.Mesh(this.unitBox, this.smokedGlassWallMat);
			wallB.scale.set(7.4, 4.4, 0.24);
			wallB.position.set(0, 2.3, -3.55);

			const roof = new THREE.Mesh(this.unitBox, this.polishedObsidianMat);
			roof.scale.set(8.2, 0.55, 8.2);
			roof.position.y = 4.85;

			const halo = new THREE.Mesh(this.ringGeo, this.hairlineWhiteCyanMat);
			halo.rotation.x = Math.PI / 2;
			halo.scale.set(2.3, 2.3, 1.0);
			halo.position.y = 5.25;

			g.add(floor, wallL, wallR, wallB, roof, halo);
			anim = { kind: mod.kind, group: g, spinner: halo, baseY: mod.y, phase: (mod.x + mod.z) * 0.2 };
		} else if (mod.kind === 'energy-pillar') {
			// Sleek Brushed Obsidian Monolith Pylon with Recessed Ice-Cyan Core Channel
			const basePed = new THREE.Mesh(this.unitBox, this.polishedObsidianMat);
			basePed.scale.set(2.2, 0.6, 2.2);
			basePed.position.y = 0.3;

			const body = new THREE.Mesh(this.unitBox, facadeMat);
			body.scale.set(1.35, 9.2, 1.35);
			body.position.y = 4.9;

			const core = new THREE.Mesh(this.unitBox, this.hairlineWhiteCyanMat);
			core.scale.set(0.22, 9.6, 1.42);
			core.position.y = 5.0;

			const capRing = new THREE.Mesh(this.ringGeo, edgeMat);
			capRing.rotation.x = Math.PI / 2;
			capRing.scale.set(0.95, 0.95, 1.0);
			capRing.position.y = 9.9;

			g.add(basePed, body, core, capRing);
			anim = { kind: mod.kind, group: g, spinner: capRing, baseY: mod.y, phase: mod.x * 0.31 };
		} else if (mod.kind === 'relay-tower') {
			// Cantilevered Obsidian Spire + Elevated Glider/Copter Landing Pad
			const base = new THREE.Mesh(this.unitBox, facadeMat);
			base.scale.set(4.2, 17.4, 4.2);
			base.position.y = 8.7;

			const pad = new THREE.Mesh(this.unitBox, this.polishedObsidianMat);
			pad.scale.set(6.4, 0.55, 6.4);
			pad.position.y = 17.7;

			const padDeck = new THREE.Mesh(this.unitBox, this.backlitGlassMat);
			padDeck.scale.set(5.8, 0.1, 5.8);
			padDeck.position.y = 18.02;

			const halo = new THREE.Mesh(this.ringGeo, edgeMat);
			halo.rotation.x = Math.PI / 2;
			halo.scale.set(2.4, 2.4, 1.0);
			halo.position.y = 18.8;

			g.add(base, pad, padDeck, halo);
			anim = { kind: mod.kind, group: g, spinner: halo, baseY: mod.y, phase: mod.z * 0.19 };
		} else if (mod.kind === 'data-arch') {
			const legL = new THREE.Mesh(this.unitBox, facadeMat);
			legL.scale.set(0.95, 5.8, 2.2);
			legL.position.set(-2.7, 2.9, 0);
			const legR = legL.clone();
			legR.position.x = 2.7;

			const lintel = new THREE.Mesh(this.unitBox, this.polishedObsidianMat);
			lintel.scale.set(6.8, 0.95, 2.4);
			lintel.position.set(0, 5.35, 0);

			const innerL = new THREE.Mesh(this.unitBox, this.hairlineWhiteCyanMat);
			innerL.scale.set(0.14, 4.9, 2.28);
			innerL.position.set(-2.2, 2.45, 0);
			const innerR = innerL.clone();
			innerR.position.x = 2.2;

			const innerTop = new THREE.Mesh(this.unitBox, this.hairlineWhiteCyanMat);
			innerTop.scale.set(4.5, 0.14, 2.28);
			innerTop.position.set(0, 4.86, 0);

			g.add(legL, legR, lintel, innerL, innerR, innerTop);
		} else if (mod.kind === 'vault-tunnel') {
			const roof = new THREE.Mesh(this.unitBox, this.polishedObsidianMat);
			roof.scale.set(7.6, 0.85, 13.0);
			roof.position.y = 5.45;

			const wallL = new THREE.Mesh(this.unitBox, facadeMat);
			wallL.scale.set(0.85, 5.3, 13.0);
			wallL.position.set(-3.35, 2.65, 0);
			const wallR = wallL.clone();
			wallR.position.x = 3.35;

			const railL = new THREE.Mesh(this.unitBox, this.hairlineCyanMat);
			railL.scale.set(0.16, 0.24, 13.0);
			railL.position.set(-2.88, 3.85, 0);
			const railR = railL.clone();
			railR.position.x = 2.88;

			g.add(roof, wallL, wallR, railL, railR);
		} else {
			// Outlands Floating Corrupt Amber/Crimson Prism Shard
			const core = new THREE.Mesh(this.prismGeo, this.polishedObsidianMat);
			core.scale.set(1.0, 1.75, 1.0);
			const wireMat = new THREE.MeshBasicMaterial({ color: '#ff5500', wireframe: true });
			const cageWire = new THREE.Mesh(this.prismGeo, wireMat);
			cageWire.scale.set(1.36, 2.15, 1.36);
			mats.push(wireMat);
			g.add(core, cageWire);
			anim = { kind: mod.kind, group: g, spinner: cageWire, baseY: mod.y, phase: (mod.x + mod.z) * 0.4 };
		}

		return { meshGroup: g, mats, anim };
	}

	sync(modules: readonly ArchModuleDef[]): void {
		const desiredIds = new Set<string>();
		for (let i = 0; i < modules.length; i++) {
			desiredIds.add(modules[i].id);
		}

		for (const [id, entry] of this.rendered.entries()) {
			if (!desiredIds.has(id)) {
				this.group.remove(entry.group);
				for (const m of entry.mats) m.dispose();
				this.rendered.delete(id);
				this.animated = this.animated.filter((a) => a.group !== entry.group);
			}
		}

		for (let i = 0; i < modules.length; i++) {
			const mod = modules[i];
			if (this.rendered.has(mod.id)) continue;
			const built = this.buildCompositeMesh(mod);
			this.group.add(built.meshGroup);
			this.rendered.set(mod.id, { group: built.meshGroup, mats: built.mats });
			if (built.anim) this.animated.push(built.anim);
		}
	}

	update(dt: number, elapsedSec: number): void {
		this.facadeCyanMat.uniforms.uTime.value = elapsedSec;
		this.facadeAmberMat.uniforms.uTime.value = elapsedSec;
		for (let i = 0; i < this.animated.length; i++) {
			const a = this.animated[i];
			if (a.spinner) {
				a.spinner.rotation.y += dt * (a.kind === 'corrupt-prism' ? 1.45 : 0.65);
			}
			if (a.kind === 'corrupt-prism') {
				a.group.position.y = a.baseY + Math.sin(elapsedSec * 2.1 + a.phase) * 0.34;
			}
		}
	}

	dispose(): void {
		for (const entry of this.rendered.values()) {
			this.group.remove(entry.group);
			for (const m of entry.mats) m.dispose();
		}
		this.rendered.clear();
		this.animated = [];
		this.unitBox.dispose();
		this.hexCyl.dispose();
		this.prismGeo.dispose();
		this.ringGeo.dispose();
		this.polishedObsidianMat.dispose();
		this.smokedGlassWallMat.dispose();
		this.facadeCyanMat.dispose();
		this.facadeAmberMat.dispose();
		this.backlitGlassMat.dispose();
		this.hairlineWhiteCyanMat.dispose();
		this.hairlineCyanMat.dispose();
		this.hairlineAmberMat.dispose();
		this.group.parent?.remove(this.group);
	}
}

export function createModuleHologramGhost(kind: ArchModuleKind, colorHex: string): THREE.Group {
	const g = new THREE.Group();
	const wire = new THREE.MeshBasicMaterial({ color: colorHex, wireframe: true, transparent: true, opacity: 0.72 });
	const dims: Record<ArchModuleKind, [number, number, number]> = {
		'light-bridge': [4.4, 0.55, 12.0],
		'firewall-dome': [8.0, 5.2, 8.0],
		'energy-pillar': [2.4, 10.0, 2.4],
		'glass-deck': [7.0, 0.45, 7.0],
		'arch-ramp': [4.4, 3.8, 9.0],
		'relay-tower': [6.4, 18.0, 6.4],
		'data-arch': [6.4, 5.8, 2.4],
		'vault-tunnel': [7.6, 5.8, 13.0],
		'corrupt-prism': [2.2, 3.2, 2.2],
		'skyscraper-spire': [12.0, 52.0, 12.0],
		'skyway-span': [6.4, 1.1, 26.0],
		'glass-safehouse': [11.6, 5.1, 9.6]
	};
	const [sx, sy, sz] = dims[kind];
	const geo = new THREE.BoxGeometry(sx, sy, sz);
	const mesh = new THREE.Mesh(geo, wire);
	mesh.position.y = sy * 0.5;
	g.add(mesh);
	g.userData.disposeGhost = () => {
		geo.dispose();
		wire.dispose();
	};
	return g;
}
