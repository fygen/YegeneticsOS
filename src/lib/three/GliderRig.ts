import * as THREE from 'three';

/**
 * First-person 3D Energy Glider Wing rig attached to the camera.
 * Unfolds smoothly in upper-peripheral space whenever the player glides mid-air.
 */
export class GliderRig {
	readonly group = new THREE.Group();
	private leftWingPivot = new THREE.Group();
	private rightWingPivot = new THREE.Group();
	private frameGeo: THREE.BoxGeometry;
	private edgeGeo: THREE.EdgesGeometry;
	private membraneGeo: THREE.PlaneGeometry;
	private spineGeo: THREE.BoxGeometry;
	private lineMat: THREE.LineBasicMaterial;
	private membraneMat: THREE.MeshBasicMaterial;
	private darkMat = new THREE.MeshBasicMaterial({ color: 0x05101c });
	private openFactor = 0;

	constructor(colorHex = '#00f0ff') {
		this.frameGeo = new THREE.BoxGeometry(0.95, 0.04, 0.42);
		this.edgeGeo = new THREE.EdgesGeometry(this.frameGeo);
		this.membraneGeo = new THREE.PlaneGeometry(0.88, 0.34);
		this.spineGeo = new THREE.BoxGeometry(0.28, 0.06, 0.36);

		this.lineMat = new THREE.LineBasicMaterial({ color: colorHex });
		this.membraneMat = new THREE.MeshBasicMaterial({
			color: colorHex,
			transparent: true,
			opacity: 0.28,
			side: THREE.DoubleSide
		});

		const spineMesh = new THREE.Mesh(this.spineGeo, this.darkMat);
		const spineEdges = new THREE.LineSegments(new THREE.EdgesGeometry(this.spineGeo), this.lineMat);
		this.group.add(spineMesh, spineEdges);

		// Left Wing (-X)
		const lwMesh = new THREE.Mesh(this.frameGeo, this.darkMat);
		lwMesh.position.set(-0.52, 0, 0.06);
		lwMesh.rotation.y = 0.24;
		const lwEdge = new THREE.LineSegments(this.edgeGeo, this.lineMat);
		lwEdge.position.copy(lwMesh.position);
		lwEdge.rotation.copy(lwMesh.rotation);
		const lwMem = new THREE.Mesh(this.membraneGeo, this.membraneMat);
		lwMem.rotation.x = Math.PI / 2;
		lwMem.rotation.z = -0.24;
		lwMem.position.set(-0.52, -0.025, 0.06);
		this.leftWingPivot.add(lwMesh, lwEdge, lwMem);
		this.leftWingPivot.position.set(-0.08, 0, 0);

		// Right Wing (+X)
		const rwMesh = new THREE.Mesh(this.frameGeo, this.darkMat);
		rwMesh.position.set(0.52, 0, 0.06);
		rwMesh.rotation.y = -0.24;
		const rwEdge = new THREE.LineSegments(this.edgeGeo, this.lineMat);
		rwEdge.position.copy(rwMesh.position);
		rwEdge.rotation.copy(rwMesh.rotation);
		const rwMem = new THREE.Mesh(this.membraneGeo, this.membraneMat);
		rwMem.rotation.x = Math.PI / 2;
		rwMem.rotation.z = 0.24;
		rwMem.position.set(0.52, -0.025, 0.06);
		this.rightWingPivot.add(rwMesh, rwEdge, rwMem);
		this.rightWingPivot.position.set(0.08, 0, 0);

		this.group.add(this.leftWingPivot, this.rightWingPivot);
		// Mounted just above & ahead of 1P view so player clearly sees wingtips without blocking crosshair
		this.group.position.set(0, 0.56, -0.82);
		this.group.rotation.x = 0.12;
		this.group.visible = false;
	}

	setColor(colorHex: string) {
		this.lineMat.color.set(colorHex);
		this.membraneMat.color.set(colorHex);
	}

	update(dt: number, active: boolean, turnTilt = 0) {
		const target = active ? 1 : 0;
		this.openFactor += (target - this.openFactor) * Math.min(1, dt * 11);
		if (this.openFactor < 0.03 && !active) {
			this.group.visible = false;
			return;
		}
		this.group.visible = true;
		const s = Math.max(0.05, this.openFactor);
		this.leftWingPivot.scale.set(s, 1, s);
		this.rightWingPivot.scale.set(s, 1, s);
		this.leftWingPivot.rotation.z = 0.14 * (1 - s) + 0.04;
		this.rightWingPivot.rotation.z = -0.14 * (1 - s) - 0.04;
		this.membraneMat.opacity = 0.3 * this.openFactor;
		this.group.rotation.z = turnTilt * 0.25;
	}

	dispose() {
		this.frameGeo.dispose();
		this.edgeGeo.dispose();
		this.membraneGeo.dispose();
		this.spineGeo.dispose();
		this.lineMat.dispose();
		this.membraneMat.dispose();
		this.darkMat.dispose();
	}
}
