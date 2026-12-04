export interface OrientationAngles {
	alpha: number;
	beta: number;
	gamma: number;
}

function shortestDegDelta(prevDeg: number, currDeg: number): number {
	return ((currDeg - prevDeg + 540) % 360) - 180;
}

/**
 * Converts consecutive DeviceOrientation Euler readings into pixel-equivalent
 * look deltas matching ControlsManager.addLookDelta (+dx = turn right, -dy = look up).
 */
export function gyroDeltaFromAngles(
	prev: OrientationAngles,
	curr: OrientationAngles,
	screenAngle: number
): { dx: number; dy: number } {
	const dAlpha = shortestDegDelta(prev.alpha, curr.alpha);
	const dBeta = shortestDegDelta(prev.beta, curr.beta);
	const dGamma = shortestDegDelta(prev.gamma, curr.gamma);

	const normAngle = ((screenAngle % 360) + 360) % 360;
	let yawDeg = dAlpha;
	let pitchDeg = dBeta;

	if (normAngle >= 45 && normAngle < 135) {
		// Landscape-left
		pitchDeg = -dGamma;
	} else if (normAngle >= 225 && normAngle < 315) {
		// Landscape-right
		pitchDeg = dGamma;
	} else if (normAngle >= 135 && normAngle < 225) {
		// Upside-down portrait
		pitchDeg = -dBeta;
	}

	// Deadzone removes micro-jitter; spike guard ignores gimbal flips
	const cleanYaw = Math.abs(yawDeg) < 0.08 || Math.abs(yawDeg) > 28 ? 0 : yawDeg;
	const cleanPitch = Math.abs(pitchDeg) < 0.08 || Math.abs(pitchDeg) > 28 ? 0 : pitchDeg;

	return {
		dx: cleanYaw === 0 ? 0 : -cleanYaw * 7.5,
		dy: cleanPitch === 0 ? 0 : -cleanPitch * 6.5
	};
}

/**
 * Hybrid mobile Gyro controller compatible with both Android Chrome & iOS 13+ Safari.
 * Emits incremental camera deltas so touch-drag remains active alongside motion aiming.
 */
export class GyroManager {
	private active = false;
	private lastAngles: OrientationAngles | null = null;
	private onDeltaCb: ((dx: number, dy: number) => void) | null = null;
	private receivedSample = false;

	isSupported(): boolean {
		return typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
	}

	isActive(): boolean {
		return this.active;
	}

	hasReceivedSample(): boolean {
		return this.receivedSample;
	}

	async enable(onDelta: (dx: number, dy: number) => void): Promise<{ ok: boolean; reason?: string }> {
		if (!this.isSupported()) {
			return { ok: false, reason: 'DeviceOrientationEvent unsupported' };
		}

		try {
			const devOrient = DeviceOrientationEvent as unknown as {
				requestPermission?: () => Promise<'granted' | 'denied'>;
			};
			if (typeof devOrient.requestPermission === 'function') {
				const perm = await devOrient.requestPermission();
				if (perm !== 'granted') {
					return { ok: false, reason: 'Sensor permission denied' };
				}
			}
		} catch (err) {
			return { ok: false, reason: err instanceof Error ? err.message : String(err) };
		}

		this.disable();
		this.onDeltaCb = onDelta;
		this.active = true;
		this.receivedSample = false;
		this.lastAngles = null;
		window.addEventListener('deviceorientation', this.onOrientation, false);
		return { ok: true };
	}

	disable(): void {
		this.active = false;
		this.onDeltaCb = null;
		this.lastAngles = null;
		if (typeof window !== 'undefined') {
			window.removeEventListener('deviceorientation', this.onOrientation, false);
		}
	}

	private onOrientation = (ev: DeviceOrientationEvent) => {
		if (!this.active || !this.onDeltaCb) return;
		if (ev.alpha === null || ev.beta === null || ev.gamma === null) return;

		this.receivedSample = true;
		const curr: OrientationAngles = {
			alpha: ev.alpha,
			beta: ev.beta,
			gamma: ev.gamma
		};

		if (!this.lastAngles) {
			this.lastAngles = curr;
			return;
		}

		const screenAngle =
			window.screen?.orientation?.angle ??
			(window as unknown as { orientation?: number }).orientation ??
			0;
		const { dx, dy } = gyroDeltaFromAngles(this.lastAngles, curr, screenAngle);
		this.lastAngles = curr;

		if (dx !== 0 || dy !== 0) {
			this.onDeltaCb(dx, dy);
		}
	};
}
