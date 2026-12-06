import * as THREE from 'three';
import type { PacketWeatherState } from '$lib/types';

export interface PacketWeatherTickResult {
	state: PacketWeatherState;
	shielded: boolean;
	speedMul: number;
	energyDelta: number;
	hpDelta: number;
	hudLabel: string | null;
}

const STREAK_COUNT = 120;

/**
 * Digital Packet Weather system (`clear`, `patch-rain`, `ddos-storm`).
 * Renders pooled Zero-GC falling data streaks around the player and rewards
 * sheltering inside Firewall Buildings during severe DDoS storms.
 */
export class PacketWeatherSystem {
	private scene: THREE.Scene;
	private state: PacketWeatherState = 'clear';
	private autoCycle = true;
	private cycleTimer = 0;

	private positions = new Float32Array(STREAK_COUNT * 6);
	private offsets = new Float32Array(STREAK_COUNT * 3);
	private geo: THREE.BufferGeometry;
	private mat: THREE.LineBasicMaterial;
	private lines: THREE.LineSegments;

	constructor(scene: THREE.Scene, autoCycle = true) {
		this.scene = scene;
		this.autoCycle = autoCycle;

		for (let i = 0; i < STREAK_COUNT; i++) {
			this.offsets[i * 3] = (Math.random() - 0.5) * 44;
			this.offsets[i * 3 + 1] = Math.random() * 26;
			this.offsets[i * 3 + 2] = (Math.random() - 0.5) * 44;
		}

		this.geo = new THREE.BufferGeometry();
		this.geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
		this.mat = new THREE.LineBasicMaterial({
			color: '#00f0ff',
			transparent: true,
			opacity: 0.58
		});
		this.lines = new THREE.LineSegments(this.geo, this.mat);
		this.lines.frustumCulled = false;
		this.lines.visible = false;
		this.scene.add(this.lines);
	}

	setWeather(state: PacketWeatherState, disableAutoCycle = true): void {
		this.state = state;
		this.cycleTimer = 0;
		if (disableAutoCycle) this.autoCycle = false;
	}

	setAutoCycle(enabled: boolean): void {
		this.autoCycle = enabled;
	}

	getWeather(): PacketWeatherState {
		return this.state;
	}

	update(dt: number, actorPos: { x: number; y: number; z: number }, inFirewall: boolean, enabled: boolean): PacketWeatherTickResult {
		if (!enabled) {
			this.lines.visible = false;
			return { state: 'clear', shielded: false, speedMul: 1, energyDelta: 0, hpDelta: 0, hudLabel: null };
		}

		if (this.autoCycle) {
			this.cycleTimer += dt;
			if (this.state === 'clear' && this.cycleTimer >= 38) {
				this.state = 'patch-rain';
				this.cycleTimer = 0;
			} else if (this.state === 'patch-rain' && this.cycleTimer >= 22) {
				this.state = 'ddos-storm';
				this.cycleTimer = 0;
			} else if (this.state === 'ddos-storm' && this.cycleTimer >= 20) {
				this.state = 'clear';
				this.cycleTimer = 0;
			}
		}

		if (this.state === 'clear') {
			this.lines.visible = false;
			return {
				state: 'clear',
				shielded: inFirewall,
				speedMul: 1,
				energyDelta: inFirewall ? 8 * dt : 0,
				hpDelta: inFirewall ? 4 * dt : 0,
				hudLabel: inFirewall ? 'FIREWALL SAFE ZONE' : null
			};
		}

		const isDdos = this.state === 'ddos-storm';
		this.lines.visible = true;
		this.mat.color.setHex(isDdos ? 0xff3344 : 0x00e5ff);
		this.mat.opacity = isDdos ? 0.78 : 0.45;
		const fallSpeed = isDdos ? 34 : 18;
		const streakLen = isDdos ? 2.8 : 1.5;

		for (let i = 0; i < STREAK_COUNT; i++) {
			let y = this.offsets[i * 3 + 1] - fallSpeed * dt;
			if (y < 0) y += 26;
			this.offsets[i * 3 + 1] = y;

			const wx = actorPos.x + this.offsets[i * 3];
			const wy = actorPos.y + y - 2;
			const wz = actorPos.z + this.offsets[i * 3 + 2];

			this.positions[i * 6] = wx;
			this.positions[i * 6 + 1] = wy;
			this.positions[i * 6 + 2] = wz;
			this.positions[i * 6 + 3] = wx;
			this.positions[i * 6 + 4] = wy + streakLen;
			this.positions[i * 6 + 5] = wz;
		}
		(this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

		if (this.state === 'patch-rain') {
			return {
				state: 'patch-rain',
				shielded: inFirewall,
				speedMul: 1.06,
				energyDelta: (inFirewall ? 10 : 3.5) * dt,
				hpDelta: inFirewall ? 4 * dt : 0,
				hudLabel: inFirewall ? 'PATCH RAIN · DEFRAG' : 'PATCH RAIN (+SYNC)'
			};
		}

		// Severe DDoS Packet Storm
		if (inFirewall) {
			return {
				state: 'ddos-storm',
				shielded: true,
				speedMul: 1,
				energyDelta: 14 * dt,
				hpDelta: 6 * dt,
				hudLabel: 'FIREWALL SHIELDED — DEFRAG'
			};
		}
		return {
			state: 'ddos-storm',
			shielded: false,
			speedMul: 0.84,
			energyDelta: -7 * dt,
			hpDelta: 0,
			hudLabel: 'DDOS STORM — SEEK FIREWALL'
		};
	}

	dispose(): void {
		this.scene.remove(this.lines);
		this.geo.dispose();
		this.mat.dispose();
	}
}
