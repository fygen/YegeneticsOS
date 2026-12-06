import * as THREE from 'three';

interface AerialGlider {
	group: THREE.Group;
	orbitR: number;
	orbitY: number;
	speed: number;
	phase: number;
	dir: number;
}

/**
 * Cinematic Neo-Noir Digital Metropolis & Outlands Atmosphere:
 * - Procedural studio reflection EnvMap (PMREMGenerator) so dark obsidian & smoked glass gleam
 * - Three-point directional + hemisphere architectural lighting (ice-cyan + amber rim)
 * - Storm-slate GLSL sky dome (520m radius) with subtle distant cloud lightning shimmer
 * - Monumental north horizon Portal Light Spire piercing the storm clouds
 * - Distant foggy skyline silhouettes + high-altitude aerial light-traffic gliders
 */
export class ArchAtmosphere {
	readonly group = new THREE.Group();
	private scene: THREE.Scene;
	private horizonAnchor = new THREE.Group();
	private envRT: THREE.WebGLRenderTarget | null = null;
	private skyMat: THREE.ShaderMaterial;
	private spireRing: THREE.Mesh;
	private gliders: AerialGlider[] = [];
	private disposables: Array<{ dispose: () => void }> = [];
	private elapsed = 0;

	constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
		this.scene = scene;
		this.group.name = 'ArchAtmosphereGroup';
		this.group.visible = false;
		this.scene.add(this.group);
		this.group.add(this.horizonAnchor);

		// 1. Cinematic Three-Point Architectural Lighting
		const hemi = new THREE.HemisphereLight(0x52a8d8, 0x050b14, 1.05);
		const keyLight = new THREE.DirectionalLight(0xc2f2ff, 1.55);
		keyLight.position.set(-70, 140, -90);
		const rimLight = new THREE.DirectionalLight(0xff8a1e, 0.58);
		rimLight.position.set(90, 50, 80);
		this.group.add(hemi, keyLight, rimLight);

		// 2. Procedural Reflection EnvMap via PMREMGenerator (with safe fallback)
		try {
			const pmrem = new THREE.PMREMGenerator(renderer);
			pmrem.compileEquirectangularShader();
			const envScene = new THREE.Scene();
			envScene.background = new THREE.Color(0x040b16);

			const roomGeo = new THREE.BoxGeometry(28, 16, 28);
			const roomMat = new THREE.MeshBasicMaterial({ color: 0x06101f, side: THREE.BackSide });
			const roomMesh = new THREE.Mesh(roomGeo, roomMat);
			envScene.add(roomMesh);

			const stripGeo = new THREE.BoxGeometry(22, 0.5, 1.2);
			const iceMat = new THREE.MeshBasicMaterial({ color: 0xccf8ff });
			const amberMat = new THREE.MeshBasicMaterial({ color: 0xff8822 });

			const s1 = new THREE.Mesh(stripGeo, iceMat);
			s1.position.set(0, 7.2, -6);
			const s2 = new THREE.Mesh(stripGeo, iceMat);
			s2.position.set(0, 7.2, 6);
			const s3 = new THREE.Mesh(stripGeo, amberMat);
			s3.position.set(10, 2.5, 0);
			s3.rotation.y = Math.PI / 2;
			envScene.add(s1, s2, s3);

			this.envRT = pmrem.fromScene(envScene, 0.04);
			roomGeo.dispose();
			roomMat.dispose();
			stripGeo.dispose();
			iceMat.dispose();
			amberMat.dispose();
			pmrem.dispose();
		} catch {
			this.envRT = null;
		}

		// 3. Storm-Slate GLSL Sky Dome (520m radius anchored around player)
		const skyGeo = new THREE.SphereGeometry(520, 28, 18);
		this.skyMat = new THREE.ShaderMaterial({
			side: THREE.BackSide,
			depthWrite: false,
			uniforms: {
				uTime: { value: 0 }
			},
			vertexShader: `
				varying vec3 vLocalDir;
				void main() {
					vLocalDir = normalize(position);
					gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
				}
			`,
			fragmentShader: `
				precision highp float;
				uniform float uTime;
				varying vec3 vLocalDir;

				float hash(vec2 p) {
					return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
				}

				float vnoise(vec2 p) {
					vec2 i = floor(p);
					vec2 f = fract(p);
					vec2 u = f * f * (3.0 - 2.0 * f);
					return mix(
						mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
						mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
						u.y
					);
				}

				void main() {
					vec3 d = normalize(vLocalDir);
					float h = clamp(d.y, 0.0, 1.0);

					vec3 zenith = vec3(0.008, 0.02, 0.047);
					vec3 slateHorizon = vec3(0.032, 0.088, 0.165);
					vec3 col = mix(slateHorizon, zenith, pow(h, 0.55));

					// Drifting layered storm clouds above horizon
					vec2 cloudUV = d.xz / (h + 0.16);
					float c1 = vnoise(cloudUV * 0.6 + vec2(uTime * 0.012, -uTime * 0.008));
					float c2 = vnoise(cloudUV * 1.3 - vec2(uTime * 0.018, uTime * 0.01));
					float storm = smoothstep(0.42, 0.85, c1 * 0.65 + c2 * 0.35) * smoothstep(0.0, 0.35, h);
					col += vec3(0.02, 0.06, 0.12) * storm;

					// Distant subtle sheet lightning in storm banks
					float flashWindow = pow(max(0.0, sin(uTime * 0.41) * sin(uTime * 1.13 + 1.4)), 14.0);
					col += vec3(0.28, 0.68, 0.95) * flashWindow * storm * 0.35;

					// Radiant northern horizon glow behind towering Portal Spire (toward -Z)
					float northGlow = pow(max(0.0, dot(normalize(vec3(d.x, 0.0, d.z)), vec3(0.0, 0.0, -1.0))), 8.0);
					col += vec3(0.16, 0.62, 0.85) * northGlow * (1.0 - smoothstep(0.0, 0.45, h)) * 0.45;

					gl_FragColor = vec4(col, 1.0);
				}
			`
		});
		const skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
		this.horizonAnchor.add(skyMesh);
		this.disposables.push(skyGeo, this.skyMat);

		// 4. Towering North Horizon Portal Spire piercing the storm clouds
		const innerBeamGeo = new THREE.CylinderGeometry(2.6, 5.4, 380, 12, 1, true);
		const innerBeamMat = new THREE.MeshBasicMaterial({
			color: 0xeafcff,
			transparent: true,
			opacity: 0.72,
			blending: THREE.AdditiveBlending,
			depthWrite: false,
			side: THREE.DoubleSide
		});
		const innerBeam = new THREE.Mesh(innerBeamGeo, innerBeamMat);
		innerBeam.position.set(0, 170, -275);

		const outerSheathGeo = new THREE.CylinderGeometry(7.2, 15.0, 380, 16, 1, true);
		const outerSheathMat = new THREE.MeshBasicMaterial({
			color: 0x00d8ff,
			transparent: true,
			opacity: 0.22,
			blending: THREE.AdditiveBlending,
			depthWrite: false,
			side: THREE.DoubleSide
		});
		const outerSheath = new THREE.Mesh(outerSheathGeo, outerSheathMat);
		outerSheath.position.set(0, 170, -275);

		const ringGeo = new THREE.RingGeometry(14, 24, 32);
		const ringMat = new THREE.MeshBasicMaterial({
			color: 0xccf8ff,
			transparent: true,
			opacity: 0.38,
			blending: THREE.AdditiveBlending,
			side: THREE.DoubleSide,
			depthWrite: false
		});
		this.spireRing = new THREE.Mesh(ringGeo, ringMat);
		this.spireRing.rotation.x = -Math.PI / 2;
		this.spireRing.position.set(0, 1.5, -275);

		this.horizonAnchor.add(innerBeam, outerSheath, this.spireRing);
		this.disposables.push(innerBeamGeo, innerBeamMat, outerSheathGeo, outerSheathMat, ringGeo, ringMat);

		// 5. Distant Monumental Skyline Ring (20 towering obsidian monoliths in deep mist)
		const boxGeo = new THREE.BoxGeometry(1, 1, 1);
		const silBodyMat = new THREE.MeshBasicMaterial({ color: 0x040b15 });
		const silCyanMat = new THREE.MeshBasicMaterial({ color: 0x4de6ff, transparent: true, opacity: 0.55 });
		const silAmberMat = new THREE.MeshBasicMaterial({ color: 0xff8a1e, transparent: true, opacity: 0.48 });
		this.disposables.push(boxGeo, silBodyMat, silCyanMat, silAmberMat);

		for (let i = 0; i < 20; i++) {
			const ang = (i / 20) * Math.PI * 2 + 0.14;
			const dist = 230 + (i % 3) * 26;
			const h = 76 + ((i * 37) % 98);
			const w = 18 + ((i * 11) % 14);
			const px = Math.cos(ang) * dist;
			const pz = Math.sin(ang) * dist;

			// Leave narrow northern channel clear right in front of Portal Spire
			if (Math.abs(px) < 26 && pz < -180) continue;

			const tower = new THREE.Mesh(boxGeo, silBodyMat);
			tower.scale.set(w, h, w);
			tower.position.set(px, h * 0.44 - 8, pz);
			tower.rotation.y = ang;
			this.horizonAnchor.add(tower);

			const edgeStrip = new THREE.Mesh(boxGeo, i % 4 === 0 ? silAmberMat : silCyanMat);
			edgeStrip.scale.set(0.55, h * 0.88, 0.55);
			edgeStrip.position.set(
				px - Math.cos(ang) * (w * 0.48),
				h * 0.42 - 8,
				pz - Math.sin(ang) * (w * 0.48)
			);
			this.horizonAnchor.add(edgeStrip);
		}

		// 6. High-Altitude Aerial Light-Traffic Gliders
		const craftMat = new THREE.MeshBasicMaterial({ color: 0x0b1628 });
		const trailCyanMat = new THREE.MeshBasicMaterial({
			color: 0x00e5ff,
			transparent: true,
			opacity: 0.45,
			blending: THREE.AdditiveBlending,
			depthWrite: false
		});
		const trailAmberMat = new THREE.MeshBasicMaterial({
			color: 0xff8400,
			transparent: true,
			opacity: 0.42,
			blending: THREE.AdditiveBlending,
			depthWrite: false
		});
		this.disposables.push(craftMat, trailCyanMat, trailAmberMat);

		for (let i = 0; i < 8; i++) {
			const cg = new THREE.Group();
			const hull = new THREE.Mesh(boxGeo, craftMat);
			hull.scale.set(2.2, 0.65, 4.8);
			const wing = new THREE.Mesh(boxGeo, i % 3 === 0 ? trailAmberMat : trailCyanMat);
			wing.scale.set(5.4, 0.18, 0.9);
			const trail = new THREE.Mesh(boxGeo, i % 3 === 0 ? trailAmberMat : trailCyanMat);
			trail.scale.set(0.24, 0.22, 26.0);
			trail.position.set(0, 0, 15.2);
			cg.add(hull, wing, trail);
			this.horizonAnchor.add(cg);

			this.gliders.push({
				group: cg,
				orbitR: 88 + (i % 4) * 38,
				orbitY: 62 + (i % 3) * 20,
				speed: 0.08 + (i % 3) * 0.035,
				phase: (i / 8) * Math.PI * 2,
				dir: i % 2 === 0 ? 1 : -1
			});
		}
	}

	getEnvMap(): THREE.Texture | null {
		return this.envRT ? this.envRT.texture : null;
	}

	setActive(active: boolean): void {
		this.group.visible = active;
	}

	update(dt: number, playerX: number, playerZ: number): void {
		if (!this.group.visible) return;
		this.elapsed += dt;
		this.skyMat.uniforms.uTime.value = this.elapsed;

		// Anchor infinite horizon elements softly around player
		this.horizonAnchor.position.set(playerX, 0, playerZ);
		const ringPulse = 1 + Math.sin(this.elapsed * 2.2) * 0.08;
		this.spireRing.scale.set(ringPulse, ringPulse, 1);

		for (let i = 0; i < this.gliders.length; i++) {
			const g = this.gliders[i];
			const ang = g.phase + this.elapsed * g.speed * g.dir;
			const gx = Math.cos(ang) * g.orbitR;
			const gz = Math.sin(ang) * g.orbitR;
			g.group.position.set(gx, g.orbitY, gz);
			// Face along tangent flight direction (-Z forward)
			g.group.rotation.y = -ang + (g.dir > 0 ? 0 : Math.PI);
		}
	}

	dispose(): void {
		for (let i = 0; i < this.disposables.length; i++) {
			this.disposables[i].dispose();
		}
		this.disposables = [];
		this.envRT?.dispose();
		this.envRT = null;
		this.group.parent?.remove(this.group);
	}
}
