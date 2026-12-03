import * as THREE from 'three';
import { CSS3DObject, CSS3DRenderer } from 'three/examples/jsm/renderers/CSS3DRenderer.js';
import type { CvItem, LangCode, PdfEntry, ProfileData } from '$lib/types';
import { t } from '$lib/i18n';
import { handleEmbeddedYouTubeAction, renderMarkdown, withBase } from '$lib/utils/markdown';
import { ControlsManager, type BoxObstacle } from './ControlsManager';

export interface ColumnNode {
	id: string;
	title: string;
	dateLabel: string;
	category: string;
	position: THREE.Vector3;
	accent: string;
	group: THREE.Group;
	cssObjects: CSS3DObject[];
}

export interface WorldCallbacks {
	onOpenFullscreen: (itemId: string) => void;
	onNearestChange: (itemId: string | null) => void;
	onFpsChange: (locked: boolean) => void;
	isModalOpen: () => boolean;
}

const PRISM_W = 3.2;
const PRISM_H = 4.25;
const PRISM_D = 3.2;
const FACE_PX_W = 720;
const FACE_PX_H = 960;
const FACE_SCALE = 0.00425; // ~3.06m x 4.08m fitting cleanly inside prism walls
const FACE_OFFSET = PRISM_W / 2 + 0.035;

export class TronWorld {
	private container: HTMLElement;
	private callbacks: WorldCallbacks;

	private scene = new THREE.Scene();
	private cssScene = new THREE.Scene();
	private camera: THREE.PerspectiveCamera;
	private webglRenderer: THREE.WebGLRenderer;
	private cssRenderer: CSS3DRenderer;
	private controls: ControlsManager;

	private columns: ColumnNode[] = [];
	private pointLights: THREE.PointLight[] = [];
	private disposables: Array<{ dispose: () => void }> = [];
	private rafId = 0;
	private clock = new THREE.Clock();
	private resizeObserver: ResizeObserver;
	private currentNearest: string | null = null;
	private cameraAnim: {
		startTime: number;
		duration: number;
		fromPos: THREE.Vector3;
		toPos: THREE.Vector3;
		fromYaw: number;
		toYaw: number;
		fromPitch: number;
		toPitch: number;
		onDone?: () => void;
	} | null = null;

	constructor(container: HTMLElement, callbacks: WorldCallbacks) {
		this.container = container;
		this.callbacks = callbacks;

		const width = container.clientWidth || window.innerWidth;
		const height = container.clientHeight || window.innerHeight;

		this.scene.background = new THREE.Color(0x000000);
		this.scene.fog = new THREE.FogExp2(0x000000, 0.017);

		this.camera = new THREE.PerspectiveCamera(65, width / height, 0.1, 220);

		this.webglRenderer = new THREE.WebGLRenderer({
			antialias: true,
			powerPreference: 'high-performance'
		});
		this.webglRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
		this.webglRenderer.setSize(width, height);
		this.webglRenderer.domElement.style.position = 'absolute';
		this.webglRenderer.domElement.style.inset = '0';
		this.webglRenderer.domElement.style.zIndex = '1';
		container.appendChild(this.webglRenderer.domElement);

		this.cssRenderer = new CSS3DRenderer();
		this.cssRenderer.setSize(width, height);
		this.cssRenderer.domElement.style.position = 'absolute';
		this.cssRenderer.domElement.style.inset = '0';
		this.cssRenderer.domElement.style.zIndex = '2';
		this.cssRenderer.domElement.style.pointerEvents = 'none';
		container.appendChild(this.cssRenderer.domElement);

		this.controls = new ControlsManager(this.camera, container, {
			onInteract: () => {
				if (this.currentNearest && this.currentNearest !== '__about__') {
					this.callbacks.onOpenFullscreen(this.currentNearest);
				}
			},
			onFpsChange: (locked) => this.callbacks.onFpsChange(locked),
			isPaused: () => this.callbacks.isModalOpen() || this.cameraAnim !== null
		});

		this.controls.setPose(0, 1.75, 7.6, 0, -0.03);
		this.setupLightsAndFloor();

		this.resizeObserver = new ResizeObserver(() => this.handleResize());
		this.resizeObserver.observe(container);
		this.startLoop();
	}

	private setupLightsAndFloor() {
		const ambient = new THREE.AmbientLight(0x0b1622, 0.55);
		this.scene.add(ambient);

		// Pool of 6 point lights assigned dynamically to nearest prisms so blocks genuinely illuminate the black floor
		for (let i = 0; i < 6; i++) {
			const light = new THREE.PointLight(0x00f0ff, 18, 16, 1.5);
			light.position.set(0, 3.4, 0);
			this.scene.add(light);
			this.pointLights.push(light);
		}

		// Pitch-black floor with subtle reactive grid canvas texture illuminated by prism lights
		const floorTex = this.createGridTexture();
		this.disposables.push(floorTex);
		const floorGeo = new THREE.PlaneGeometry(90, 360);
		const floorMat = new THREE.MeshStandardMaterial({
			color: 0x05090e,
			map: floorTex,
			roughness: 0.42,
			metalness: 0.65
		});
		const floor = new THREE.Mesh(floorGeo, floorMat);
		floor.rotation.x = -Math.PI / 2;
		floor.position.set(0, 0, -140);
		this.scene.add(floor);
		this.disposables.push(floorGeo, floorMat);
	}

	private createGridTexture(): THREE.CanvasTexture {
		const canvas = document.createElement('canvas');
		canvas.width = 512;
		canvas.height = 512;
		const ctx = canvas.getContext('2d')!;
		ctx.fillStyle = '#020408';
		ctx.fillRect(0, 0, 512, 512);
		ctx.strokeStyle = 'rgba(0, 240, 255, 0.16)';
		ctx.lineWidth = 2;
		const step = 64;
		for (let i = 0; i <= 512; i += step) {
			ctx.beginPath();
			ctx.moveTo(i, 0);
			ctx.lineTo(i, 512);
			ctx.stroke();
			ctx.beginPath();
			ctx.moveTo(0, i);
			ctx.lineTo(512, i);
			ctx.stroke();
		}
		const tex = new THREE.CanvasTexture(canvas);
		tex.wrapS = THREE.RepeatWrapping;
		tex.wrapT = THREE.RepeatWrapping;
		tex.repeat.set(22, 88);
		return tex;
	}

	buildWorld(profile: ProfileData, items: CvItem[], pdfs: PdfEntry[], lang: LangCode) {
		this.clearColumns();

		const obstacles: BoxObstacle[] = [];
		const pathPoints: THREE.Vector3[] = [];

		// 1. Start Monolith (About / Profile) at (0, 0, 0)
		const aboutPos = new THREE.Vector3(0, 0, 0);
		pathPoints.push(new THREE.Vector3(0, 0.04, 0));
		const aboutCol = this.createAboutMonolith(profile, pdfs, lang, aboutPos);
		this.columns.push(aboutCol);
		obstacles.push(this.makeObstacle(aboutPos));

		// 2. Chronological Zigzag Columns (Newest -> Oldest): Right (+X) -> Left (-X) -> Right (+X)
		const zSpacing = 11.5;
		const xOffset = 4.9;

		items.forEach((item, idx) => {
			const side = idx % 2 === 0 ? 1 : -1; // right-diagonal first, then left-diagonal, then right-diagonal
			const pos = new THREE.Vector3(side * xOffset, 0, -(idx + 1) * zSpacing);
			const accent = this.colorForItem(item);

			const col = this.createItemMonolith(item, pos, side, accent, lang);
			this.columns.push(col);
			obstacles.push(this.makeObstacle(pos));

			// Ground neon circuit node near the column + glowing ground date plaque beside it
			pathPoints.push(new THREE.Vector3(pos.x * 0.65, 0.04, pos.z));
			this.createGroundDateMarker(item.dateLabel, pos, side, accent);
		});

		this.createGroundNeonCircuit(pathPoints);
		const minZ = -(items.length + 2) * zSpacing;
		this.controls.setObstacles(obstacles, minZ);
	}

	private colorForItem(item: CvItem): string {
		if (item.accentColor) return item.accentColor;
		if (item.type === 'project') return '#ff9e00';
		if (item.type === 'education') return '#b44cff';
		return '#00f0ff';
	}

	private makeObstacle(pos: THREE.Vector3): BoxObstacle {
		const half = PRISM_W / 2 + 0.35;
		return {
			minX: pos.x - half,
			maxX: pos.x + half,
			minZ: pos.z - half,
			maxZ: pos.z + half
		};
	}

	private createPrismGeometryGroup(pos: THREE.Vector3, rotY: number, accentHex: string): THREE.Group {
		const group = new THREE.Group();
		group.position.copy(pos);
		group.rotation.y = rotY;

		const coreGeo = new THREE.BoxGeometry(PRISM_W, PRISM_H, PRISM_D);
		const coreMat = new THREE.MeshStandardMaterial({
			color: 0x030911,
			emissive: new THREE.Color(accentHex),
			emissiveIntensity: 0.07,
			roughness: 0.35,
			metalness: 0.7
		});
		const mesh = new THREE.Mesh(coreGeo, coreMat);
		mesh.position.y = PRISM_H / 2;
		group.add(mesh);

		// Bright neon prism edges
		const edgesGeo = new THREE.EdgesGeometry(coreGeo);
		const edgesMat = new THREE.LineBasicMaterial({ color: new THREE.Color(accentHex) });
		const edges = new THREE.LineSegments(edgesGeo, edgesMat);
		edges.position.y = PRISM_H / 2;
		edges.scale.set(1.006, 1.004, 1.006);
		group.add(edges);

		// Neon base halo ring on the floor around prism
		const baseGeo = new THREE.RingGeometry(2.2, 2.42, 4);
		const baseMat = new THREE.MeshBasicMaterial({
			color: new THREE.Color(accentHex),
			side: THREE.DoubleSide,
			transparent: true,
			opacity: 0.72
		});
		const baseRing = new THREE.Mesh(baseGeo, baseMat);
		baseRing.rotation.x = -Math.PI / 2;
		baseRing.rotation.z = Math.PI / 4;
		baseRing.position.y = 0.03;
		group.add(baseRing);

		this.scene.add(group);
		this.disposables.push(coreGeo, coreMat, edgesGeo, edgesMat, baseGeo, baseMat);
		return group;
	}

	private createAboutMonolith(
		profile: ProfileData,
		pdfs: PdfEntry[],
		lang: LangCode,
		pos: THREE.Vector3
	): ColumnNode {
		const accent = '#e0fbff';
		const group = this.createPrismGeometryGroup(pos, 0, accent);

		const skillsHtml = profile.skills
			.map((s) => `<div class="face-skill"><strong>${s.label}</strong><span>${s.details}</span></div>`)
			.join('');
		const certsHtml = profile.certificates
			.map((c) => `<li><a href="${withBase(c.url)}" target="_blank" rel="noopener noreferrer">${c.name}</a> — ${c.summary}</li>`)
			.join('');
		const pdfsHtml = pdfs
			.map(
				(p) =>
					`<a class="face-pill-link" href="${withBase(p.url)}" target="_blank" rel="noopener noreferrer">⬇ ${p.label}</a>`
			)
			.join('');
		const socialsHtml = profile.social_networks
			.map(
				(s) =>
					`<a class="face-pill-link" href="${withBase(s.url)}" target="_blank" rel="noopener noreferrer">${s.network}</a>`
			)
			.join('');

		const facesHtml = [
			`<div class="face-badge">${t('hud.aboutMonolith', lang)}</div>
			 ${profile.photo ? `<img class="face-avatar" src="${withBase(profile.photo)}" alt="${profile.name}" />` : ''}
			 <h2 class="face-title">${profile.name}</h2>
			 <p class="face-sub">${profile.headline}</p>
			 <p class="face-summary">${profile.summary}</p>`,
			`<div class="face-badge">${t('timeline2d.skillsTitle', lang)}</div>
			 <div class="face-scroll-body">${skillsHtml}</div>`,
			`<div class="face-badge">${t('timeline2d.certsTitle', lang)}</div>
			 <div class="face-scroll-body tron-md"><ul>${certsHtml}</ul></div>`,
			`<div class="face-badge">${t('timeline2d.atsTitle', lang)}</div>
			 <div class="face-links-col">${pdfsHtml}</div>
			 <div class="face-badge" style="margin-top:16px">SOCIAL</div>
			 <div class="face-links-col">${socialsHtml}</div>`
		];

		const cssObjects = this.attachFourFaces(pos, 0, accent, facesHtml, null, lang);
		return {
			id: '__about__',
			title: profile.name,
			dateLabel: 'START',
			category: 'about',
			position: pos,
			accent,
			group,
			cssObjects
		};
	}

	private createItemMonolith(
		item: CvItem,
		pos: THREE.Vector3,
		side: number,
		accent: string,
		lang: LangCode
	): ColumnNode {
		// Slight inward rotation towards center corridor so front face greets the walker
		const rotY = side > 0 ? -0.32 : 0.32;
		const group = this.createPrismGeometryGroup(pos, rotY, accent);

		const coverImg = item.cover
			? `<img class="face-cover" src="${withBase(item.cover)}" alt="${item.title}" loading="lazy" />`
			: '';

		const frontHtml = `
			<div class="face-head-row">
				<span class="face-badge">${t(`categories.${item.type}`, lang)}</span>
				<span class="face-date">${item.dateLabel}</span>
			</div>
			<h2 class="face-title">${item.title}</h2>
			${item.organization ? `<p class="face-org">${item.organization}</p>` : ''}
			${coverImg}
			<p class="face-summary">${item.summary}</p>
			<div class="face-footer">
				<button type="button" class="face-fs-btn face-interactive" data-open-reader="${item.id}">
					⛶ ${t('faces.fullscreen', lang)}
				</button>
			</div>`;

		const rightHtml = `
			<div class="face-head-row">
				<span class="face-badge">${t('faces.right', lang)}</span>
				<button type="button" class="face-fs-btn face-interactive" data-open-reader="${item.id}">
					⛶ ${t('faces.fullscreen', lang)}
				</button>
			</div>
			<div class="face-scroll-body tron-face-scroll tron-md">
				${renderMarkdown(item.faces.right || item.markdown)}
			</div>`;

		const leftHtml = `
			<div class="face-head-row">
				<span class="face-badge">${t('faces.left', lang)}</span>
				<button type="button" class="face-fs-btn face-interactive" data-open-reader="${item.id}">
					⛶ ${t('faces.fullscreen', lang)}
				</button>
			</div>
			<div class="face-scroll-body tron-face-scroll tron-md">
				${renderMarkdown(item.faces.left)}
			</div>`;

		const backHtml = `
			<div class="face-head-row">
				<span class="face-badge">${t('faces.back', lang)}</span>
				<button type="button" class="face-fs-btn face-interactive" data-open-reader="${item.id}">
					⛶ ${t('faces.fullscreen', lang)}
				</button>
			</div>
			<div class="face-scroll-body tron-face-scroll tron-md">
				${renderMarkdown(item.faces.back)}
			</div>`;

		const cssObjects = this.attachFourFaces(pos, rotY, accent, [frontHtml, rightHtml, leftHtml, backHtml], item.id, lang);

		return {
			id: item.id,
			title: item.title,
			dateLabel: item.dateLabel,
			category: item.type,
			position: pos,
			accent,
			group,
			cssObjects
		};
	}

	private attachFourFaces(
		pos: THREE.Vector3,
		rotY: number,
		accent: string,
		htmlFaces: string[],
		itemId: string | null,
		_lang: LangCode
	): CSS3DObject[] {
		// Face orientations in local space: Front (+Z), Right (+X), Left (-X), Back (-Z)
		const defs = [
			{ localPos: new THREE.Vector3(0, PRISM_H / 2, FACE_OFFSET), localRotY: 0 },
			{ localPos: new THREE.Vector3(FACE_OFFSET, PRISM_H / 2, 0), localRotY: Math.PI / 2 },
			{ localPos: new THREE.Vector3(-FACE_OFFSET, PRISM_H / 2, 0), localRotY: -Math.PI / 2 },
			{ localPos: new THREE.Vector3(0, PRISM_H / 2, -FACE_OFFSET), localRotY: Math.PI }
		];

		const pivot = new THREE.Group();
		pivot.position.copy(pos);
		pivot.rotation.y = rotY;
		this.cssScene.add(pivot);

		const created: CSS3DObject[] = [];
		defs.forEach((def, idx) => {
			const el = document.createElement('div');
			el.className = 'tron-face-panel';
			el.style.width = `${FACE_PX_W}px`;
			el.style.height = `${FACE_PX_H}px`;
			el.style.setProperty('--face-accent', accent);
			el.innerHTML = htmlFaces[idx] || '';

			el.addEventListener('click', (e) => {
				if (handleEmbeddedYouTubeAction(e)) return;
				const target = e.target as HTMLElement | null;
				const btn = target?.closest('[data-open-reader]') as HTMLElement | null;
				if (btn?.dataset.openReader) {
					e.stopPropagation();
					this.callbacks.onOpenFullscreen(btn.dataset.openReader);
				} else if (target?.tagName === 'IMG' && !target.classList.contains('tron-yt-thumb') && itemId) {
					e.stopPropagation();
					this.callbacks.onOpenFullscreen(itemId);
				}
			});

			const obj = new CSS3DObject(el);
			obj.position.copy(def.localPos);
			obj.rotation.y = def.localRotY;
			obj.scale.setScalar(FACE_SCALE);
			pivot.add(obj);
			created.push(obj);
		});

		return created;
	}

	private createGroundDateMarker(dateLabel: string, colPos: THREE.Vector3, side: number, accent: string) {
		const canvas = document.createElement('canvas');
		canvas.width = 512;
		canvas.height = 128;
		const ctx = canvas.getContext('2d')!;
		ctx.clearRect(0, 0, 512, 128);

		ctx.strokeStyle = accent;
		ctx.lineWidth = 4;
		ctx.fillStyle = 'rgba(0, 10, 18, 0.85)';
		ctx.fillRect(8, 12, 496, 104);
		ctx.strokeRect(8, 12, 496, 104);

		ctx.fillStyle = accent;
		ctx.font = 'bold 40px monospace';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.shadowColor = accent;
		ctx.shadowBlur = 14;
		ctx.fillText(dateLabel.toUpperCase(), 256, 64);

		const tex = new THREE.CanvasTexture(canvas);
		const geo = new THREE.PlaneGeometry(3.6, 0.9);
		const mat = new THREE.MeshBasicMaterial({
			map: tex,
			transparent: true,
			side: THREE.DoubleSide
		});
		const plaque = new THREE.Mesh(geo, mat);
		plaque.rotation.x = -Math.PI / 2;
		// Position on the floor right beside the column facing the corridor
		plaque.position.set(colPos.x - side * 2.5, 0.045, colPos.z + 1.5);
		this.scene.add(plaque);
		this.disposables.push(tex, geo, mat);
	}

	private createGroundNeonCircuit(points: THREE.Vector3[]) {
		if (points.length < 2) return;
		const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.15);
		const tubeGeo = new THREE.TubeGeometry(curve, points.length * 18, 0.08, 6, false);
		const tubeMat = new THREE.MeshBasicMaterial({
			color: 0x00f0ff,
			transparent: true,
			opacity: 0.92
		});
		const line = new THREE.Mesh(tubeGeo, tubeMat);
		this.scene.add(line);

		// Outer glow ribbon
		const glowGeo = new THREE.TubeGeometry(curve, points.length * 18, 0.22, 6, false);
		const glowMat = new THREE.MeshBasicMaterial({
			color: 0x00f0ff,
			transparent: true,
			opacity: 0.2
		});
		const glow = new THREE.Mesh(glowGeo, glowMat);
		this.scene.add(glow);

		this.disposables.push(tubeGeo, tubeMat, glowGeo, glowMat);
	}

	private clearColumns() {
		for (const col of this.columns) {
			this.scene.remove(col.group);
			for (const cssObj of col.cssObjects) {
				cssObj.parent?.remove(cssObj);
				cssObj.element.remove();
			}
		}
		this.columns = [];
		// Keep ambient + pointLights + floor; remove old path/plaque meshes by clearing non-persistent objects
		const keep = new Set<THREE.Object3D>(this.pointLights);
		for (let i = this.scene.children.length - 1; i >= 0; i--) {
			const child = this.scene.children[i];
			if (!keep.has(child) && !(child instanceof THREE.AmbientLight) && !(child instanceof THREE.Mesh && (child.geometry as any)?.type === 'PlaneGeometry' && child.position.y === 0)) {
				this.scene.remove(child);
			}
		}
	}

	jumpToItem(itemId: string) {
		const target = this.columns.find((c) => c.id === itemId);
		if (!target) return;
		const sideSign = target.position.x >= 0 ? 1 : -1;
		const destX = target.id === '__about__' ? 0 : target.position.x - sideSign * 2.1;
		const destZ = target.position.z + 5.6;
		const destYaw = target.id === '__about__' ? 0 : Math.atan2(destX - target.position.x, destZ - target.position.z);

		this.cameraAnim = {
			startTime: performance.now(),
			duration: 520,
			fromPos: this.camera.position.clone(),
			toPos: new THREE.Vector3(destX, 1.75, destZ),
			fromYaw: this.controls.getYaw(),
			toYaw: destYaw,
			fromPitch: this.controls.getPitch(),
			toPitch: -0.02
		};
	}

	animateToTopDown(durationMs = 520): Promise<void> {
		return new Promise((resolve) => {
			this.cameraAnim = {
				startTime: performance.now(),
				duration: durationMs,
				fromPos: this.camera.position.clone(),
				toPos: new THREE.Vector3(0, 26, this.camera.position.z - 8),
				fromYaw: this.controls.getYaw(),
				toYaw: 0,
				fromPitch: this.controls.getPitch(),
				toPitch: -1.18,
				onDone: resolve
			};
		});
	}

	animateFromTopDown(durationMs = 580): Promise<void> {
		this.controls.setPose(0, 26, -12, 0, -1.18);
		return new Promise((resolve) => {
			this.cameraAnim = {
				startTime: performance.now(),
				duration: durationMs,
				fromPos: this.camera.position.clone(),
				toPos: new THREE.Vector3(0, 1.75, 7.6),
				fromYaw: 0,
				toYaw: 0,
				fromPitch: -1.18,
				toPitch: -0.03,
				onDone: resolve
			};
		});
	}

	getControls(): ControlsManager {
		return this.controls;
	}

	private handleResize() {
		const w = this.container.clientWidth || window.innerWidth;
		const h = this.container.clientHeight || window.innerHeight;
		if (w <= 0 || h <= 0) return;
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		this.webglRenderer.setSize(w, h);
		this.cssRenderer.setSize(w, h);
	}

	private startLoop() {
		const tick = () => {
			this.rafId = requestAnimationFrame(tick);
			const dt = this.clock.getDelta();

			if (this.cameraAnim) {
				const elapsed = performance.now() - this.cameraAnim.startTime;
				const rawT = Math.min(1, elapsed / this.cameraAnim.duration);
				const ease = 1 - Math.pow(1 - rawT, 3);
				this.camera.position.lerpVectors(this.cameraAnim.fromPos, this.cameraAnim.toPos, ease);
				const yaw = THREE.MathUtils.lerp(this.cameraAnim.fromYaw, this.cameraAnim.toYaw, ease);
				const pitch = THREE.MathUtils.lerp(this.cameraAnim.fromPitch, this.cameraAnim.toPitch, ease);
				this.controls.setPose(this.camera.position.x, this.camera.position.y, this.camera.position.z, yaw, pitch);
				if (rawT >= 1) {
					const done = this.cameraAnim.onDone;
					this.cameraAnim = null;
					done?.();
				}
			} else {
				this.controls.update(dt);
			}

			this.updateProximityAndLights();
			this.webglRenderer.render(this.scene, this.camera);
			this.cssRenderer.render(this.cssScene, this.camera);
		};
		tick();
	}

	private updateProximityAndLights() {
		if (this.columns.length === 0) return;

		const px = this.camera.position.x;
		const pz = this.camera.position.z;

		const sorted = this.columns
			.map((col) => ({
				col,
				dist: Math.hypot(col.position.x - px, col.position.z - pz)
			}))
			.sort((a, b) => a.dist - b.dist);

		// Assign dynamic point lights to nearest 6 prisms
		for (let i = 0; i < this.pointLights.length; i++) {
			const entry = sorted[i];
			if (entry) {
				this.pointLights[i].position.set(entry.col.position.x, 3.3, entry.col.position.z);
				this.pointLights[i].color.set(entry.col.accent);
				this.pointLights[i].intensity = 22;
			} else {
				this.pointLights[i].intensity = 0;
			}
		}

		// Cull distant CSS3D faces (> 44m) for mobile performance
		for (const { col, dist } of sorted) {
			const visible = dist < 44;
			for (const cssObj of col.cssObjects) {
				cssObj.element.style.display = visible ? 'flex' : 'none';
			}
		}

		const nearest = sorted[0];
		const nextNearest = nearest && nearest.dist < 7.2 && nearest.col.id !== '__about__' ? nearest.col.id : null;
		if (nextNearest !== this.currentNearest) {
			this.currentNearest = nextNearest;
			this.callbacks.onNearestChange(nextNearest);
		}
	}

	dispose() {
		cancelAnimationFrame(this.rafId);
		this.resizeObserver.disconnect();
		this.controls.dispose();
		this.clearColumns();
		for (const d of this.disposables) {
			d.dispose();
		}
		this.webglRenderer.dispose();
		this.webglRenderer.domElement.remove();
		this.cssRenderer.domElement.remove();
	}
}
