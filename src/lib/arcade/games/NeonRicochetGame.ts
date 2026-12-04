import * as THREE from 'three';
import { soundEngine } from '$lib/audio/SoundEngine';
import type { ArcadeDifficulty, ArcadeHudState, CvItem } from '$lib/types';
import type { ArcadeGameModule, ArcadeHostContext } from '../types';

interface ProjectBumper {
	item: CvItem;
	x: number;
	z: number;
	radius: number;
	cooldown: number;
	mesh: THREE.Mesh;
	ring: THREE.Mesh;
	mat: THREE.MeshBasicMaterial;
}

const ARENA_HALF_W = 6.5;
const ARENA_HALF_L = 10.5;
const PADDLE_W = 2.85;
const PADDLE_HALF_W = PADDLE_W / 2;
const PADDLE_Z_PLAYER = 9.4;
const PADDLE_Z_AI = -9.4;
const DISC_RADIUS = 0.56;
const WIN_SCORE = 5;
const TRAIL_COUNT = 10;

export class NeonRicochetGame implements ArcadeGameModule {
	readonly id = 'ricochet' as const;

	private ctx!: ArcadeHostContext;
	private group = new THREE.Group();
	private disposables: Array<{ dispose: () => void }> = [];

	// Entities
	private discGroup = new THREE.Group();
	private discMat!: THREE.MeshBasicMaterial;
	private playerPaddle!: THREE.Mesh;
	private playerPaddleMat!: THREE.MeshBasicMaterial;
	private aiPaddle!: THREE.Mesh;
	private aiPaddleMat!: THREE.MeshBasicMaterial;
	private leftWallMat!: THREE.MeshBasicMaterial;
	private rightWallMat!: THREE.MeshBasicMaterial;
	private trailMesh!: THREE.InstancedMesh;
	private trailX = new Float32Array(TRAIL_COUNT);
	private trailZ = new Float32Array(TRAIL_COUNT);
	private readonly trailDummy = new THREE.Object3D();

	private bumpers: ProjectBumper[] = [];

	// Physics & Match State
	private difficulty: ArcadeDifficulty = 'normal';
	private status: ArcadeHudState['status'] = 'serving';
	private paused = false;
	private scorePlayer = 0;
	private scoreAi = 0;
	private rally = 0;
	private unlockedIds: string[] = [];

	private discX = 0;
	private discZ = 7.8;
	private discVx = 0;
	private discVz = 0;
	private discSpin = 0;

	private playerX = 0;
	private playerTargetX = 0;
	private playerVx = 0;
	private aiX = 0;
	private aiJitterOffset = 0;

	private keys = { left: false, right: false };
	private boostWindowTimer = 0;
	private leftWallFlash = 0;
	private rightWallFlash = 0;
	private playerFlash = 0;
	private aiFlash = 0;
	private trailSampleTimer = 0;
	private lastHudKey = '';

	private themeColor = new THREE.Color(0x00f0ff);
	private readonly whiteColor = new THREE.Color(0xffffff);
	private readonly cyanColor = new THREE.Color(0x00f0ff);
	private readonly amberColor = new THREE.Color(0xff9e00);

	init(ctx: ArcadeHostContext) {
		this.ctx = ctx;
		this.difficulty = ctx.difficulty;
		this.themeColor.set(ctx.themeHex);
		ctx.scene.add(this.group);

		this.buildArena();
		this.buildPaddlesAndDisc();
		this.buildProjectBumpers();
		this.resetMatch();
	}

	onResize(aspect: number) {
		if (!this.ctx) return;
		if (aspect < 0.85) {
			// Portrait mobile: pull back & raise slightly so full court width fits cleanly
			this.ctx.camera.fov = 64;
			this.ctx.camera.position.set(0, 19.5, 19.2);
			this.ctx.camera.lookAt(0, 0, 1.2);
		} else {
			this.ctx.camera.fov = 54;
			this.ctx.camera.position.set(0, 14.5, 16.5);
			this.ctx.camera.lookAt(0, 0, 0.6);
		}
		this.ctx.camera.updateProjectionMatrix();
	}

	private buildArena() {
		// Side bounce rails
		const wallGeo = new THREE.BoxGeometry(0.28, 0.55, ARENA_HALF_L * 2);
		this.leftWallMat = new THREE.MeshBasicMaterial({ color: this.themeColor });
		this.rightWallMat = new THREE.MeshBasicMaterial({ color: this.themeColor });

		const leftWall = new THREE.Mesh(wallGeo, this.leftWallMat);
		leftWall.position.set(-ARENA_HALF_W - 0.14, 0.27, 0);
		const rightWall = new THREE.Mesh(wallGeo, this.rightWallMat);
		rightWall.position.set(ARENA_HALF_W + 0.14, 0.27, 0);

		// Goal lines (Player cyan, AI amber)
		const goalGeo = new THREE.PlaneGeometry(ARENA_HALF_W * 2, 0.18);
		const pGoalMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff, side: THREE.DoubleSide });
		const aiGoalMat = new THREE.MeshBasicMaterial({ color: 0xff9e00, side: THREE.DoubleSide });

		const pGoal = new THREE.Mesh(goalGeo, pGoalMat);
		pGoal.rotation.x = -Math.PI / 2;
		pGoal.position.set(0, 0.02, ARENA_HALF_L);

		const aiGoal = new THREE.Mesh(goalGeo, aiGoalMat);
		aiGoal.rotation.x = -Math.PI / 2;
		aiGoal.position.set(0, 0.02, -ARENA_HALF_L);

		// Center court line & circle
		const centerGeo = new THREE.PlaneGeometry(ARENA_HALF_W * 2, 0.08);
		const centerMat = new THREE.MeshBasicMaterial({ color: 0x1e4d66, side: THREE.DoubleSide });
		const centerLine = new THREE.Mesh(centerGeo, centerMat);
		centerLine.rotation.x = -Math.PI / 2;
		centerLine.position.set(0, 0.015, 0);

		const circleGeo = new THREE.RingGeometry(2.1, 2.22, 32);
		const circleLine = new THREE.Mesh(circleGeo, centerMat);
		circleLine.rotation.x = -Math.PI / 2;
		circleLine.position.set(0, 0.015, 0);

		this.group.add(leftWall, rightWall, pGoal, aiGoal, centerLine, circleLine);
		this.disposables.push(
			wallGeo,
			this.leftWallMat,
			this.rightWallMat,
			goalGeo,
			pGoalMat,
			aiGoalMat,
			centerGeo,
			centerMat,
			circleGeo
		);
	}

	private buildPaddlesAndDisc() {
		const paddleGeo = new THREE.BoxGeometry(PADDLE_W, 0.34, 0.44);
		this.playerPaddleMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
		this.aiPaddleMat = new THREE.MeshBasicMaterial({ color: 0xff9e00 });

		this.playerPaddle = new THREE.Mesh(paddleGeo, this.playerPaddleMat);
		this.playerPaddle.position.set(0, 0.18, PADDLE_Z_PLAYER);

		this.aiPaddle = new THREE.Mesh(paddleGeo, this.aiPaddleMat);
		this.aiPaddle.position.set(0, 0.18, PADDLE_Z_AI);

		// Geometric hexagonal Energy Disc
		const discOuterGeo = new THREE.CylinderGeometry(DISC_RADIUS, DISC_RADIUS, 0.14, 6);
		this.discMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
		const discOuter = new THREE.Mesh(discOuterGeo, this.discMat);

		const discRingGeo = new THREE.RingGeometry(DISC_RADIUS * 0.62, DISC_RADIUS * 0.96, 6);
		const discRingMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff, side: THREE.DoubleSide });
		const discRing = new THREE.Mesh(discRingGeo, discRingMat);
		discRing.rotation.x = -Math.PI / 2;
		discRing.position.y = 0.085;

		this.discGroup.add(discOuter, discRing);
		this.discGroup.position.set(0, 0.18, 7.8);

		// Instanced neon disc trail (0 GC allocations)
		const trailGeo = new THREE.CylinderGeometry(DISC_RADIUS * 0.65, DISC_RADIUS * 0.65, 0.06, 6);
		const trailMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.34 });
		this.trailMesh = new THREE.InstancedMesh(trailGeo, trailMat, TRAIL_COUNT);

		this.group.add(this.playerPaddle, this.aiPaddle, this.discGroup, this.trailMesh);
		this.disposables.push(
			paddleGeo,
			this.playerPaddleMat,
			this.aiPaddleMat,
			discOuterGeo,
			this.discMat,
			discRingGeo,
			discRingMat,
			trailGeo,
			trailMat
		);
	}

	private buildProjectBumpers() {
		// Prioritize rich items (with videos or featured projects) for the 4 arena targets
		const sortedPool = [...this.ctx.items].sort((a, b) => (b.videos.length > 0 ? 1 : 0) - (a.videos.length > 0 ? 1 : 0));
		const chosen = sortedPool.slice(0, 4);
		const coords: Array<[number, number]> = [
			[-4.6, -3.5],
			[4.6, -3.5],
			[-4.6, 3.5],
			[4.6, 3.5]
		];

		const hexGeo = new THREE.CylinderGeometry(0.85, 0.85, 0.28, 6);
		const ringGeo = new THREE.RingGeometry(0.95, 1.12, 6);
		this.disposables.push(hexGeo, ringGeo);

		chosen.forEach((item, idx) => {
			const [x, z] = coords[idx];
			const accent = item.type === 'project' ? '#ff9e00' : item.type === 'education' ? '#b44cff' : '#00f0ff';

			const canvas = document.createElement('canvas');
			canvas.width = 256;
			canvas.height = 256;
			const c2d = canvas.getContext('2d')!;
			c2d.fillStyle = '#030d18';
			c2d.fillRect(0, 0, 256, 256);
			c2d.strokeStyle = accent;
			c2d.lineWidth = 10;
			c2d.strokeRect(10, 10, 236, 236);
			c2d.fillStyle = accent;
			c2d.font = 'bold 28px ui-monospace, Menlo, monospace';
			c2d.textAlign = 'center';
			c2d.textBaseline = 'middle';
			const shortName = item.title.slice(0, 13).toUpperCase();
			c2d.fillText(shortName, 128, 114);
			c2d.fillStyle = '#ffffff';
			c2d.font = 'bold 20px ui-monospace, Menlo, monospace';
			c2d.fillText(item.dateLabel.slice(0, 10), 128, 156);

			const tex = new THREE.CanvasTexture(canvas);
			tex.generateMipmaps = false;
			tex.minFilter = THREE.LinearFilter;
			tex.colorSpace = THREE.SRGBColorSpace;

			const mat = new THREE.MeshBasicMaterial({ map: tex });
			const mesh = new THREE.Mesh(hexGeo, mat);
			mesh.position.set(x, 0.22, z);

			const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(accent), side: THREE.DoubleSide });
			const ring = new THREE.Mesh(ringGeo, ringMat);
			ring.rotation.x = -Math.PI / 2;
			ring.position.set(x, 0.03, z);

			this.group.add(mesh, ring);
			this.disposables.push(tex, mat, ringMat);
			this.bumpers.push({ item, x, z, radius: 1.0, cooldown: 0, mesh, ring, mat });
		});
	}

	setDifficulty(diff: ArcadeDifficulty) {
		this.difficulty = diff;
	}

	setThemeColor(hex: string) {
		this.themeColor.set(hex);
		if (this.leftWallFlash <= 0) this.leftWallMat.color.copy(this.themeColor);
		if (this.rightWallFlash <= 0) this.rightWallMat.color.copy(this.themeColor);
	}

	setPaused(paused: boolean) {
		this.paused = paused;
		this.emitHud();
	}

	restart() {
		this.resetMatch();
	}

	private resetMatch() {
		this.scorePlayer = 0;
		this.scoreAi = 0;
		this.rally = 0;
		this.playerX = 0;
		this.playerTargetX = 0;
		this.aiX = 0;
		for (const b of this.bumpers) {
			b.cooldown = 0;
			b.mesh.visible = true;
			b.ring.visible = true;
		}
		this.prepareServe('player');
	}

	private prepareServe(_server: 'player' | 'ai') {
		this.status = 'serving';
		this.rally = 0;
		this.discX = this.playerX;
		this.discZ = PADDLE_Z_PLAYER - 1.15;
		this.discVx = 0;
		this.discVz = 0;
		this.discSpin = 0;
		this.resetTrail();
		this.emitHud();
	}

	private resetTrail() {
		for (let i = 0; i < TRAIL_COUNT; i++) {
			this.trailX[i] = this.discX;
			this.trailZ[i] = this.discZ;
		}
	}

	private launchServe(boosted = false) {
		if (this.status !== 'serving' || this.paused) return;
		this.status = 'playing';
		const baseSpeed = this.difficulty === 'easy' ? 11.5 : this.difficulty === 'pro' ? 15.2 : 13.4;
		const speed = boosted ? baseSpeed * 1.25 : baseSpeed;
		const angle = (Math.random() - 0.5) * 0.55 + this.playerVx * 0.03;
		this.discVx = Math.sin(angle) * speed;
		this.discVz = -Math.cos(angle) * speed;
		this.discSpin = this.playerVx * 0.14;
		soundEngine.playPaddleHit(boosted);
		this.emitHud();
	}

	handlePointerDown(nx: number, _ny: number) {
		if (this.paused) return;
		const maxX = ARENA_HALF_W - PADDLE_HALF_W - 0.15;
		this.playerTargetX = Math.max(-maxX, Math.min(maxX, nx * (ARENA_HALF_W - 0.6)));
		if (this.status === 'serving') {
			this.launchServe(false);
		}
	}

	handlePointerMove(nx: number, _ny: number, _vx: number, vy: number) {
		if (this.paused) return;
		const maxX = ARENA_HALF_W - PADDLE_HALF_W - 0.15;
		this.playerTargetX = Math.max(-maxX, Math.min(maxX, nx * (ARENA_HALF_W - 0.6)));
		// Upward swipe triggers boost serve or power-deflect window
		if (vy < -0.55) {
			if (this.status === 'serving') {
				this.launchServe(true);
			} else {
				this.boostWindowTimer = 0.24;
			}
		}
	}

	handlePointerUp(vx: number, vy: number) {
		if (this.paused) return;
		if (vy < -0.45 && this.status === 'serving') {
			this.playerVx = vx * 5;
			this.launchServe(true);
		}
	}

	handleKeyDown(code: string, key: string) {
		const k = key.toLowerCase();
		if (code === 'KeyA' || k === 'a' || code === 'ArrowLeft') this.keys.left = true;
		if (code === 'KeyD' || k === 'd' || code === 'ArrowRight') this.keys.right = true;
		if (code === 'Space' || key === ' ' || code === 'KeyW' || k === 'w' || code === 'ArrowUp') {
			if (this.status === 'serving') {
				this.launchServe(true);
			} else if (this.status === 'won' || this.status === 'lost') {
				this.restart();
			} else {
				this.boostWindowTimer = 0.24;
			}
		}
	}

	handleKeyUp(code: string, key: string) {
		const k = key.toLowerCase();
		if (code === 'KeyA' || k === 'a' || code === 'ArrowLeft') this.keys.left = false;
		if (code === 'KeyD' || k === 'd' || code === 'ArrowRight') this.keys.right = false;
	}

	update(dt: number) {
		if (this.paused) return;

		if (this.boostWindowTimer > 0) this.boostWindowTimer -= dt;

		// Keyboard paddle steering
		const maxX = ARENA_HALF_W - PADDLE_HALF_W - 0.15;
		const keyDir = (this.keys.right ? 1 : 0) - (this.keys.left ? 1 : 0);
		if (keyDir !== 0) {
			this.playerTargetX = Math.max(-maxX, Math.min(maxX, this.playerTargetX + keyDir * 15.5 * dt));
		}

		const prevPlayerX = this.playerX;
		this.playerX += (this.playerTargetX - this.playerX) * Math.min(1, dt * 26);
		this.playerVx = (this.playerX - prevPlayerX) / Math.max(0.001, dt);
		this.playerPaddle.position.x = this.playerX;

		// AI steering
		const aiSpeed = this.difficulty === 'easy' ? 6.4 : this.difficulty === 'pro' ? 14.4 : 10.2;
		const aiTarget = this.discVz < 0 ? this.discX + this.aiJitterOffset : 0;
		const aiDiff = Math.max(-maxX, Math.min(maxX, aiTarget)) - this.aiX;
		const aiStep = Math.sign(aiDiff) * Math.min(Math.abs(aiDiff), aiSpeed * dt);
		this.aiX += aiStep;
		this.aiPaddle.position.x = this.aiX;

		if (this.status === 'serving') {
			this.discX = this.playerX;
			this.discZ = PADDLE_Z_PLAYER - 1.15;
		} else if (this.status === 'playing') {
			// Sub-stepping prevents tunneling on fast rallies
			const steps = Math.max(1, Math.ceil(dt / 0.006));
			const subDt = dt / steps;
			for (let s = 0; s < steps; s++) {
				this.stepPhysics(subDt);
				if (this.status !== 'playing') break;
			}
		}

		// Update bumper cooldowns & spin
		for (let i = 0; i < this.bumpers.length; i++) {
			const b = this.bumpers[i];
			if (b.cooldown > 0) {
				b.cooldown -= dt;
				if (b.cooldown <= 0) {
					b.cooldown = 0;
					b.mesh.visible = true;
					b.ring.visible = true;
				}
			} else {
				b.mesh.rotation.y += dt * 1.4;
			}
		}

		// Disc spin & trail update (zero GC)
		this.discGroup.position.set(this.discX, 0.18, this.discZ);
		this.discGroup.rotation.y += dt * (4 + Math.hypot(this.discVx, this.discVz) * 0.4);

		this.trailSampleTimer += dt;
		if (this.trailSampleTimer >= 0.018) {
			this.trailSampleTimer = 0;
			for (let i = TRAIL_COUNT - 1; i > 0; i--) {
				this.trailX[i] = this.trailX[i - 1];
				this.trailZ[i] = this.trailZ[i - 1];
			}
			this.trailX[0] = this.discX;
			this.trailZ[0] = this.discZ;
		}
		for (let i = 0; i < TRAIL_COUNT; i++) {
			const scale = (1 - i / TRAIL_COUNT) * (this.status === 'playing' ? 0.9 : 0.01);
			this.trailDummy.position.set(this.trailX[i], 0.11, this.trailZ[i]);
			this.trailDummy.scale.set(scale, 1, scale);
			this.trailDummy.updateMatrix();
			this.trailMesh.setMatrixAt(i, this.trailDummy.matrix);
		}
		this.trailMesh.instanceMatrix.needsUpdate = true;

		// Visual wall/paddle impact flashes
		this.updateFlashes(dt);
		this.emitHud();
	}

	private stepPhysics(dt: number) {
		// Subtle curve spin
		this.discVx += this.discSpin * dt * 2.2;
		this.discX += this.discVx * dt;
		this.discZ += this.discVz * dt;

		// Left / Right side rails
		const wallLimit = ARENA_HALF_W - DISC_RADIUS;
		if (this.discX <= -wallLimit) {
			this.discX = -wallLimit;
			this.discVx = Math.abs(this.discVx);
			this.leftWallFlash = 1;
			soundEngine.playRicochet(Math.hypot(this.discVx, this.discVz) / 14);
		} else if (this.discX >= wallLimit) {
			this.discX = wallLimit;
			this.discVx = -Math.abs(this.discVx);
			this.rightWallFlash = 1;
			soundEngine.playRicochet(Math.hypot(this.discVx, this.discVz) / 14);
		}

		// Player paddle collision (moving downward +Z)
		if (
			this.discVz > 0 &&
			this.discZ + DISC_RADIUS >= PADDLE_Z_PLAYER - 0.24 &&
			this.discZ - DISC_RADIUS <= PADDLE_Z_PLAYER + 0.24 &&
			Math.abs(this.discX - this.playerX) <= PADDLE_HALF_W + DISC_RADIUS * 0.65
		) {
			this.discZ = PADDLE_Z_PLAYER - 0.24 - DISC_RADIUS;
			const offset = Math.max(-1, Math.min(1, (this.discX - this.playerX) / PADDLE_HALF_W));
			const boosted = this.boostWindowTimer > 0;
			const currentSpeed = Math.hypot(this.discVx, this.discVz);
			const nextSpeed = Math.min(26.5, currentSpeed * (boosted ? 1.18 : 1.04) + 0.35);
			const bounceAngle = offset * 0.92;
			this.discVx = Math.sin(bounceAngle) * nextSpeed + this.playerVx * 0.18;
			this.discVz = -Math.cos(bounceAngle) * nextSpeed;
			this.discSpin = this.playerVx * 0.12;
			this.rally++;
			this.playerFlash = 1;
			this.aiJitterOffset = this.difficulty === 'easy' ? (Math.random() - 0.5) * 1.8 : this.difficulty === 'normal' ? (Math.random() - 0.5) * 0.85 : 0;
			soundEngine.playPaddleHit(boosted);
		}

		// AI paddle collision (moving upward -Z)
		if (
			this.discVz < 0 &&
			this.discZ - DISC_RADIUS <= PADDLE_Z_AI + 0.24 &&
			this.discZ + DISC_RADIUS >= PADDLE_Z_AI - 0.24 &&
			Math.abs(this.discX - this.aiX) <= PADDLE_HALF_W + DISC_RADIUS * 0.65
		) {
			this.discZ = PADDLE_Z_AI + 0.24 + DISC_RADIUS;
			const offset = Math.max(-1, Math.min(1, (this.discX - this.aiX) / PADDLE_HALF_W));
			const currentSpeed = Math.hypot(this.discVx, this.discVz);
			const nextSpeed = Math.min(25.5, currentSpeed * 1.03 + 0.25);
			const bounceAngle = offset * 0.85;
			this.discVx = Math.sin(bounceAngle) * nextSpeed;
			this.discVz = Math.cos(bounceAngle) * nextSpeed;
			this.discSpin *= 0.4;
			this.rally++;
			this.aiFlash = 1;
			soundEngine.playPaddleHit(false);
		}

		// Project Target Bumper collisions
		for (let i = 0; i < this.bumpers.length; i++) {
			const b = this.bumpers[i];
			if (b.cooldown > 0) continue;
			const dx = this.discX - b.x;
			const dz = this.discZ - b.z;
			const minD = DISC_RADIUS + b.radius * 0.85;
			const distSq = dx * dx + dz * dz;
			if (distSq <= minD * minD && distSq > 0.0001) {
				const dist = Math.sqrt(distSq);
				const nx = dx / dist;
				const nz = dz / dist;
				const dot = this.discVx * nx + this.discVz * nz;
				if (dot < 0) {
					this.discVx -= 2 * dot * nx;
					this.discVz -= 2 * dot * nz;
				}
				this.discX = b.x + nx * (minD + 0.05);
				this.discZ = b.z + nz * (minD + 0.05);
				b.cooldown = 6.0;
				b.mesh.visible = false;
				b.ring.visible = false;

				if (!this.unlockedIds.includes(b.item.id)) {
					this.unlockedIds = [...this.unlockedIds, b.item.id];
				}
				soundEngine.playTargetUnlock();
				this.ctx.onUnlockItem(b.item);
			}
		}

		// Goal checks
		if (this.discZ < -ARENA_HALF_L - DISC_RADIUS) {
			this.scorePlayer++;
			soundEngine.playGoal(true);
			if (this.scorePlayer >= WIN_SCORE) {
				this.status = 'won';
				this.emitHud();
			} else {
				this.prepareServe('player');
			}
		} else if (this.discZ > ARENA_HALF_L + DISC_RADIUS) {
			this.scoreAi++;
			soundEngine.playGoal(false);
			if (this.scoreAi >= WIN_SCORE) {
				this.status = 'lost';
				this.emitHud();
			} else {
				this.prepareServe('player');
			}
		}
	}

	private updateFlashes(dt: number) {
		if (this.leftWallFlash > 0) {
			this.leftWallFlash = Math.max(0, this.leftWallFlash - dt * 5);
			this.leftWallMat.color.copy(this.themeColor).lerp(this.whiteColor, this.leftWallFlash);
		}
		if (this.rightWallFlash > 0) {
			this.rightWallFlash = Math.max(0, this.rightWallFlash - dt * 5);
			this.rightWallMat.color.copy(this.themeColor).lerp(this.whiteColor, this.rightWallFlash);
		}
		if (this.playerFlash > 0) {
			this.playerFlash = Math.max(0, this.playerFlash - dt * 6);
			this.playerPaddleMat.color.copy(this.cyanColor).lerp(this.whiteColor, this.playerFlash);
		}
		if (this.aiFlash > 0) {
			this.aiFlash = Math.max(0, this.aiFlash - dt * 6);
			this.aiPaddleMat.color.copy(this.amberColor).lerp(this.whiteColor, this.aiFlash);
		}
	}

	private emitHud() {
		const speed = Math.round(Math.hypot(this.discVx, this.discVz));
		const stateStatus = this.paused ? 'paused' : this.status;
		const key = `${this.scorePlayer}:${this.scoreAi}:${this.rally}:${speed}:${stateStatus}:${this.unlockedIds.length}`;
		if (key === this.lastHudKey) return;
		this.lastHudKey = key;
		this.ctx.onHudUpdate({
			scorePlayer: this.scorePlayer,
			scoreAi: this.scoreAi,
			rally: this.rally,
			discSpeed: speed,
			status: stateStatus,
			unlockedIds: this.unlockedIds,
			countdown: 0
		});
	}

	getSnapshot(): Record<string, unknown> {
		return {
			x: this.discX,
			z: this.discZ,
			vx: this.discVx,
			vz: this.discVz,
			p1: this.playerX,
			p2: this.aiX,
			s1: this.scorePlayer,
			s2: this.scoreAi
		};
	}

	dispose() {
		this.ctx?.scene.remove(this.group);
		for (const d of this.disposables) d.dispose();
		this.disposables = [];
		this.bumpers = [];
	}
}
