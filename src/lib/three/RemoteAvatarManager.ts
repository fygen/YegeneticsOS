import * as THREE from 'three';
import type { RemotePeerState } from '$lib/types';

export interface AvatarHitCapsule {
	id: string;
	name: string;
	centerX: number;
	centerY: number;
	centerZ: number;
	radius: number;
	halfHeight: number;
	parryActive: boolean;
	desynced: boolean;
}

interface AvatarRig {
	id: string;
	root: THREE.Group;
	bodyGroup: THREE.Group;
	torsoEdgeMat: THREE.LineBasicMaterial;
	visorMat: THREE.MeshBasicMaterial;
	discMesh: THREE.Mesh;
	discMat: THREE.MeshBasicMaterial;
	shieldMesh: THREE.Mesh;
	shieldMat: THREE.MeshBasicMaterial;
	cycleGroup: THREE.Group;
	cycleMat: THREE.MeshBasicMaterial;
	copterGroup: THREE.Group;
	copterRotor: THREE.Mesh;
	gliderGroup: THREE.Group;
	gliderMat: THREE.MeshBasicMaterial;
	labelSprite: THREE.Sprite;
	labelMat: THREE.SpriteMaterial;
	labelTex: THREE.CanvasTexture | null;
	lastLabelKey: string;
	curX: number;
	curY: number;
	curZ: number;
	curYaw: number;
	curCrouch: number;
	spinAngle: number;
	lastHeight: number;
	parryActive: boolean;
	desynced: boolean;
	name: string;
}

function createNameplateTexture(name: string, pingMs: number, colorHex: string): THREE.CanvasTexture {
	const canvas = document.createElement('canvas');
	canvas.width = 256;
	canvas.height = 56;
	const ctx = canvas.getContext('2d');
	if (ctx) {
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.fillStyle = 'rgba(2, 10, 20, 0.84)';
		ctx.strokeStyle = colorHex;
		ctx.lineWidth = 3;
		ctx.beginPath();
		ctx.roundRect(6, 6, 244, 44, 10);
		ctx.fill();
		ctx.stroke();

		ctx.font = 'bold 21px "JetBrains Mono", monospace';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillStyle = '#ffffff';
		const suffix = pingMs > 0 ? ` · ${pingMs}ms` : '';
		ctx.fillText(`${name.slice(0, 12)}${suffix}`, 128, 28);
	}
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.generateMipmaps = false;
	tex.minFilter = THREE.LinearFilter;
	return tex;
}

function shortestAngleDiff(current: number, target: number): number {
	let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
	if (diff < -Math.PI) diff += Math.PI * 2;
	return diff;
}

/**
 * Renders low draw-call Neon Cyber Avatars for remote peers and AI bots across
 * both the 3D Timeline Safe Lobby and 1st-Person 3D Disc Arena.
 */
export class RemoteAvatarManager {
	private scene: THREE.Scene;
	private avatars = new Map<string, AvatarRig>();

	// Shared geometry across all avatars (low GPU memory & fast instanced-like reuse)
	private torsoGeo = new THREE.BoxGeometry(0.68, 1.02, 0.38);
	private torsoEdgesGeo = new THREE.EdgesGeometry(this.torsoGeo);
	private headGeo = new THREE.BoxGeometry(0.42, 0.42, 0.42);
	private headEdgesGeo = new THREE.EdgesGeometry(this.headGeo);
	private visorGeo = new THREE.BoxGeometry(0.36, 0.11, 0.08);
	private discGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.05, 6);
	private shieldGeo = new THREE.CircleGeometry(0.95, 6);
	private cycleHullGeo = new THREE.BoxGeometry(0.7, 0.42, 2.1);
	private cycleWheelGeo = new THREE.TorusGeometry(0.35, 0.09, 6, 14);
	private copterHullGeo = new THREE.BoxGeometry(1.05, 0.72, 1.9);
	private copterRotorGeo = new THREE.BoxGeometry(2.9, 0.04, 0.16);
	private gliderWingGeo = new THREE.BoxGeometry(2.2, 0.05, 0.56);
	private darkBodyMat = new THREE.MeshBasicMaterial({ color: 0x050d16 });

	constructor(scene: THREE.Scene) {
		this.scene = scene;
	}

	private createRig(peer: RemotePeerState): AvatarRig {
		const root = new THREE.Group();
		root.position.set(peer.x, peer.y, peer.z);

		const bodyGroup = new THREE.Group();
		root.add(bodyGroup);

		const torsoEdgeMat = new THREE.LineBasicMaterial({ color: peer.color });
		const visorMat = new THREE.MeshBasicMaterial({ color: peer.color });
		const discMat = new THREE.MeshBasicMaterial({ color: peer.color, wireframe: true });
		const shieldMat = new THREE.MeshBasicMaterial({
			color: peer.color,
			transparent: true,
			opacity: 0.32,
			side: THREE.DoubleSide
		});

		// Torso block + neon wireframe trim (standing center at y = 0.92 above feet)
		const torso = new THREE.Mesh(this.torsoGeo, this.darkBodyMat);
		torso.position.y = 0.88;
		bodyGroup.add(torso);

		const torsoLines = new THREE.LineSegments(this.torsoEdgesGeo, torsoEdgeMat);
		torsoLines.position.copy(torso.position);
		bodyGroup.add(torsoLines);

		// Head block + forward neon visor (-Z is local forward)
		const head = new THREE.Mesh(this.headGeo, this.darkBodyMat);
		head.position.y = 1.62;
		bodyGroup.add(head);

		const headLines = new THREE.LineSegments(this.headEdgesGeo, torsoEdgeMat);
		headLines.position.copy(head.position);
		bodyGroup.add(headLines);

		const visor = new THREE.Mesh(this.visorGeo, visorMat);
		visor.position.set(0, 1.64, -0.2);
		bodyGroup.add(visor);

		// Held Energy Disc in right hand
		const discMesh = new THREE.Mesh(this.discGeo, discMat);
		discMesh.rotation.x = Math.PI / 2;
		discMesh.position.set(0.46, 1.15, -0.24);
		bodyGroup.add(discMesh);

		// Front hexagonal Parry shield
		const shieldMesh = new THREE.Mesh(this.shieldGeo, shieldMat);
		shieldMesh.position.set(0, 1.25, -0.68);
		shieldMesh.visible = false;
		bodyGroup.add(shieldMesh);

		// Compact Neon Motor rig shown while peer is riding a PulseCycle
		const cycleGroup = new THREE.Group();
		const cycleMat = new THREE.MeshBasicMaterial({ color: peer.color, wireframe: true });
		const cyHull = new THREE.Mesh(this.cycleHullGeo, cycleMat);
		cyHull.position.y = 0.48;
		const cyW1 = new THREE.Mesh(this.cycleWheelGeo, visorMat);
		cyW1.rotation.y = Math.PI / 2;
		cyW1.position.set(0, 0.36, -0.86);
		const cyW2 = new THREE.Mesh(this.cycleWheelGeo, visorMat);
		cyW2.rotation.y = Math.PI / 2;
		cyW2.position.set(0, 0.36, 0.86);
		cycleGroup.add(cyHull, cyW1, cyW2);
		cycleGroup.visible = peer.vehicle === 'cycle';
		bodyGroup.add(cycleGroup);

		// Compact NeoCopter rig shown while peer flies a NeoCopter
		const copterGroup = new THREE.Group();
		const cpHull = new THREE.Mesh(this.copterHullGeo, cycleMat);
		cpHull.position.y = 0.68;
		const copterRotor = new THREE.Mesh(this.copterRotorGeo, visorMat);
		copterRotor.position.set(0, 1.25, 0);
		copterGroup.add(cpHull, copterRotor);
		copterGroup.visible = peer.vehicle === 'copter';
		bodyGroup.add(copterGroup);

		// Energy Glider wings strapped above shoulders when peer is gliding
		const gliderGroup = new THREE.Group();
		const gliderMat = new THREE.MeshBasicMaterial({
			color: peer.color,
			transparent: true,
			opacity: 0.55
		});
		const wingMesh = new THREE.Mesh(this.gliderWingGeo, gliderMat);
		wingMesh.position.set(0, 1.98, 0.1);
		wingMesh.rotation.x = 0.12;
		gliderGroup.add(wingMesh);
		gliderGroup.visible = Boolean(peer.gliding);
		bodyGroup.add(gliderGroup);

		// Nameplate sprite above head
		const labelTex = createNameplateTexture(peer.name, peer.pingMs, peer.color);
		const labelMat = new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthTest: false });
		const labelSprite = new THREE.Sprite(labelMat);
		labelSprite.position.set(0, 2.22, 0);
		labelSprite.scale.set(1.85, 0.42, 1);
		root.add(labelSprite);

		this.scene.add(root);

		return {
			id: peer.id,
			root,
			bodyGroup,
			torsoEdgeMat,
			visorMat,
			discMesh,
			discMat,
			shieldMesh,
			shieldMat,
			cycleGroup,
			cycleMat,
			copterGroup,
			copterRotor,
			gliderGroup,
			gliderMat,
			labelSprite,
			labelMat,
			labelTex,
			lastLabelKey: `${peer.name}|${peer.pingMs}|${peer.color}`,
			curX: peer.x,
			curY: peer.y,
			curZ: peer.z,
			curYaw: peer.yaw,
			curCrouch: peer.crouching ? 1 : 0,
			spinAngle: 0,
			lastHeight: 1.85,
			parryActive: peer.parryActive,
			desynced: peer.desynced,
			name: peer.name
		};
	}

	update(dt: number, peers: RemotePeerState[]): void {
		const activeIds = new Set<string>();
		const alpha = 1 - Math.exp(-Math.min(dt, 0.05) * 14);

		for (let i = 0; i < peers.length; i++) {
			const peer = peers[i];
			activeIds.add(peer.id);

			let rig = this.avatars.get(peer.id);
			if (!rig) {
				rig = this.createRig(peer);
				this.avatars.set(peer.id, rig);
			}

			rig.name = peer.name;
			rig.parryActive = peer.parryActive;
			rig.desynced = peer.desynced;

			// Smooth 60 FPS spatial & angular interpolation
			rig.curX += (peer.x - rig.curX) * alpha;
			rig.curY += (peer.y - rig.curY) * alpha;
			rig.curZ += (peer.z - rig.curZ) * alpha;
			rig.curYaw += shortestAngleDiff(rig.curYaw, peer.yaw) * alpha;
			rig.curCrouch += ((peer.crouching ? 1 : 0) - rig.curCrouch) * alpha;
			rig.spinAngle += dt * 4.5;

			rig.root.position.set(rig.curX, rig.curY, rig.curZ);
			rig.bodyGroup.rotation.y = rig.curYaw;
			rig.bodyGroup.rotation.x = peer.sprinting && !peer.crouching ? -0.14 : 0;

			// Crouch squash or DE-SYNCED glitch scale
			const crouchScaleY = 1 - rig.curCrouch * 0.36;
			if (peer.desynced) {
				const pulse = 0.25 + Math.abs(Math.sin(rig.spinAngle * 4)) * 0.45;
				rig.bodyGroup.scale.set(pulse, crouchScaleY * 0.75, pulse);
				rig.bodyGroup.visible = Math.sin(rig.spinAngle * 11) > -0.35;
			} else {
				rig.bodyGroup.scale.set(1, crouchScaleY, 1);
				rig.bodyGroup.visible = true;
			}
			rig.lastHeight = 1.85 * crouchScaleY;

			// Color sync + disc / parry visuals
			rig.torsoEdgeMat.color.set(peer.color);
			rig.visorMat.color.set(peer.color);
			rig.discMat.color.set(peer.color);
			rig.shieldMat.color.set(peer.color);

			rig.discMesh.visible = peer.hasDisc && !peer.desynced;
			rig.discMesh.rotation.z = rig.spinAngle;
			rig.shieldMesh.visible = peer.parryActive && !peer.desynced;
			rig.shieldMesh.rotation.z = -rig.spinAngle * 0.8;
			rig.cycleMat.color.set(peer.color);
			rig.cycleGroup.visible = peer.vehicle === 'cycle' && !peer.desynced;
			rig.copterGroup.visible = peer.vehicle === 'copter' && !peer.desynced;
			if (rig.copterGroup.visible) {
				rig.copterRotor.rotation.y += dt * 26;
			}
			rig.gliderMat.color.set(peer.color);
			rig.gliderGroup.visible = Boolean(peer.gliding) && !peer.desynced;

			// Refresh nameplate texture only when metadata changes
			const labelKey = `${peer.name}|${peer.pingMs}|${peer.color}`;
			if (labelKey !== rig.lastLabelKey) {
				rig.lastLabelKey = labelKey;
				const nextTex = createNameplateTexture(peer.name, peer.pingMs, peer.color);
				rig.labelMat.map = nextTex;
				rig.labelMat.needsUpdate = true;
				rig.labelTex?.dispose();
				rig.labelTex = nextTex;
			}
			rig.labelSprite.position.y = peer.crouching ? 1.65 : 2.22;
		}

		// Prune avatars that left
		for (const [id, rig] of this.avatars.entries()) {
			if (!activeIds.has(id)) {
				this.removeRig(id, rig);
			}
		}
	}

	getAvatarHitCapsules(): AvatarHitCapsule[] {
		const list: AvatarHitCapsule[] = [];
		for (const rig of this.avatars.values()) {
			const halfH = rig.lastHeight * 0.5;
			list.push({
				id: rig.id,
				name: rig.name,
				centerX: rig.curX,
				centerY: rig.curY + halfH,
				centerZ: rig.curZ,
				radius: 0.62,
				halfHeight: halfH,
				parryActive: rig.parryActive,
				desynced: rig.desynced
			});
		}
		return list;
	}

	private removeRig(id: string, rig: AvatarRig) {
		this.scene.remove(rig.root);
		rig.torsoEdgeMat.dispose();
		rig.visorMat.dispose();
		rig.discMat.dispose();
		rig.shieldMat.dispose();
		rig.cycleMat.dispose();
		rig.gliderMat.dispose();
		rig.labelTex?.dispose();
		rig.labelMat.dispose();
		this.avatars.delete(id);
	}

	dispose(): void {
		for (const [id, rig] of this.avatars.entries()) {
			this.removeRig(id, rig);
		}
		this.torsoGeo.dispose();
		this.torsoEdgesGeo.dispose();
		this.headGeo.dispose();
		this.headEdgesGeo.dispose();
		this.visorGeo.dispose();
		this.discGeo.dispose();
		this.shieldGeo.dispose();
		this.cycleHullGeo.dispose();
		this.cycleWheelGeo.dispose();
		this.copterHullGeo.dispose();
		this.copterRotorGeo.dispose();
		this.gliderWingGeo.dispose();
		this.darkBodyMat.dispose();
	}
}
