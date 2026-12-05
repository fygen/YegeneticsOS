/**
 * Procedural Web Audio API sound synthesizer (zero external audio files).
 * Safely unlocks on first user gesture for iOS Safari / Android Chrome compliance.
 */
class SoundEngine {
	private ctx: AudioContext | null = null;
	private sfxEnabled = true;
	private musicEnabled = false;
	private ambientNodes: {
		osc1: OscillatorNode;
		osc2: OscillatorNode;
		lfo: OscillatorNode;
		master: GainNode;
	} | null = null;

	constructor() {
		if (typeof window !== 'undefined') {
			const sfx = window.localStorage.getItem('yg_sfx');
			const mus = window.localStorage.getItem('yg_music');
			if (sfx === 'false') this.sfxEnabled = false;
			if (mus === 'true') this.musicEnabled = true;
		}
	}

	isSfxEnabled(): boolean {
		return this.sfxEnabled;
	}

	isMusicEnabled(): boolean {
		return this.musicEnabled;
	}

	setSfxEnabled(on: boolean) {
		this.sfxEnabled = on;
		if (typeof window !== 'undefined') {
			window.localStorage.setItem('yg_sfx', String(on));
		}
		if (on) this.unlock();
	}

	setMusicEnabled(on: boolean) {
		this.musicEnabled = on;
		if (typeof window !== 'undefined') {
			window.localStorage.setItem('yg_music', String(on));
		}
		if (on) {
			this.unlock();
			this.startAmbient();
		} else {
			this.stopAmbient();
		}
	}

	unlock() {
		if (typeof window === 'undefined') return;
		try {
			if (!this.ctx) {
				const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
				if (!AudioCtor) return;
				this.ctx = new AudioCtor();
			}
			if (this.ctx.state === 'suspended') {
				void this.ctx.resume();
			}
			if (this.musicEnabled && !this.ambientNodes) {
				this.startAmbient();
			}
		} catch {
			// Ignore if audio context blocked
		}
	}

	private ensureReady(): AudioContext | null {
		if (!this.sfxEnabled) return null;
		this.unlock();
		if (!this.ctx || this.ctx.state !== 'running') return null;
		return this.ctx;
	}

	playJump() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'triangle';
		osc.frequency.setValueAtTime(210, now);
		osc.frequency.exponentialRampToValueAtTime(490, now + 0.12);
		gain.gain.setValueAtTime(0.08, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.14);
	}

	playDoubleJump() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'sine';
		osc.frequency.setValueAtTime(380, now);
		osc.frequency.exponentialRampToValueAtTime(840, now + 0.14);
		gain.gain.setValueAtTime(0.09, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.17);
	}

	playMantle() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'square';
		osc.frequency.setValueAtTime(290, now);
		osc.frequency.exponentialRampToValueAtTime(580, now + 0.1);
		gain.gain.setValueAtTime(0.04, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.12);
	}

	playLand(intensity = 1) {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'sine';
		osc.frequency.setValueAtTime(110, now);
		osc.frequency.exponentialRampToValueAtTime(42, now + 0.09);
		const vol = Math.min(0.11, Math.max(0.03, 0.055 * intensity));
		gain.gain.setValueAtTime(vol, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.11);
	}

	playSlide() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const bufferSize = Math.floor(ctx.sampleRate * 0.34);
		const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
		const data = buffer.getChannelData(0);
		for (let i = 0; i < bufferSize; i++) {
			data[i] = Math.random() * 2 - 1;
		}
		const noise = ctx.createBufferSource();
		noise.buffer = buffer;

		const filter = ctx.createBiquadFilter();
		filter.type = 'bandpass';
		filter.frequency.setValueAtTime(1350, now);
		filter.frequency.exponentialRampToValueAtTime(340, now + 0.34);
		filter.Q.value = 1.8;

		const gain = ctx.createGain();
		gain.gain.setValueAtTime(0.08, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

		noise.connect(filter).connect(gain).connect(ctx.destination);
		noise.start(now);
		noise.stop(now + 0.35);
	}

	playUiClick() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'sine';
		osc.frequency.setValueAtTime(680, now);
		gain.gain.setValueAtTime(0.035, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.05);
	}

	playModalOpen() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'triangle';
		osc.frequency.setValueAtTime(440, now);
		osc.frequency.setValueAtTime(660, now + 0.05);
		gain.gain.setValueAtTime(0.045, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.14);
	}

	playTerminalKey() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'square';
		osc.frequency.setValueAtTime(920, now);
		gain.gain.setValueAtTime(0.018, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.022);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.025);
	}

	playRicochet(speedRatio = 1) {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'triangle';
		const baseFreq = 320 + Math.min(2, Math.max(0.6, speedRatio)) * 180;
		osc.frequency.setValueAtTime(baseFreq, now);
		osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.72, now + 0.08);
		gain.gain.setValueAtTime(0.06, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.09);
	}

	playPaddleHit(boosted = false) {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = boosted ? 'sawtooth' : 'sine';
		osc.frequency.setValueAtTime(boosted ? 480 : 280, now);
		osc.frequency.exponentialRampToValueAtTime(boosted ? 820 : 420, now + 0.11);
		gain.gain.setValueAtTime(boosted ? 0.085 : 0.07, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.13);
	}

	playTargetUnlock() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const notes = [523.25, 659.25, 783.99];
		notes.forEach((freq, idx) => {
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();
			osc.type = 'triangle';
			const t0 = now + idx * 0.055;
			osc.frequency.setValueAtTime(freq, t0);
			gain.gain.setValueAtTime(0.06, t0);
			gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.11);
			osc.connect(gain).connect(ctx.destination);
			osc.start(t0);
			osc.stop(t0 + 0.12);
		});
	}

	playGoal(scoredByPlayer: boolean) {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'triangle';
		if (scoredByPlayer) {
			osc.frequency.setValueAtTime(392, now);
			osc.frequency.setValueAtTime(523.25, now + 0.09);
			osc.frequency.setValueAtTime(783.99, now + 0.18);
		} else {
			osc.frequency.setValueAtTime(260, now);
			osc.frequency.exponentialRampToValueAtTime(88, now + 0.3);
		}
		gain.gain.setValueAtTime(0.09, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.35);
	}

	playDiscCharge() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'sine';
		osc.frequency.setValueAtTime(220, now);
		osc.frequency.exponentialRampToValueAtTime(440, now + 0.14);
		gain.gain.setValueAtTime(0.045, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.16);
	}

	playDiscThrow(curved: boolean) {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = curved ? 'sawtooth' : 'triangle';
		osc.frequency.setValueAtTime(curved ? 680 : 540, now);
		osc.frequency.exponentialRampToValueAtTime(curved ? 240 : 190, now + 0.18);
		gain.gain.setValueAtTime(0.085, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.2);
	}

	playDiscClash() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const freqs = [1180, 1760];
		for (const f of freqs) {
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();
			osc.type = 'square';
			osc.frequency.setValueAtTime(f, now);
			osc.frequency.exponentialRampToValueAtTime(f * 0.45, now + 0.16);
			gain.gain.setValueAtTime(0.06, now);
			gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
			osc.connect(gain).connect(ctx.destination);
			osc.start(now);
			osc.stop(now + 0.18);
		}
	}

	playParryDeflect() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'triangle';
		osc.frequency.setValueAtTime(880, now);
		osc.frequency.exponentialRampToValueAtTime(1760, now + 0.11);
		gain.gain.setValueAtTime(0.11, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.15);
	}

	playDesyncShatter() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'sawtooth';
		osc.frequency.setValueAtTime(420, now);
		osc.frequency.exponentialRampToValueAtTime(52, now + 0.45);
		gain.gain.setValueAtTime(0.12, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.47);
	}

	playRespawn() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const notes = [330, 440, 659.25];
		notes.forEach((freq, idx) => {
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();
			osc.type = 'sine';
			const t0 = now + idx * 0.06;
			osc.frequency.setValueAtTime(freq, t0);
			gain.gain.setValueAtTime(0.06, t0);
			gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.15);
			osc.connect(gain).connect(ctx.destination);
			osc.start(t0);
			osc.stop(t0 + 0.16);
		});
	}

	playVehicleMount(mounted: boolean) {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'sawtooth';
		osc.frequency.setValueAtTime(mounted ? 90 : 280, now);
		osc.frequency.exponentialRampToValueAtTime(mounted ? 320 : 85, now + 0.22);
		gain.gain.setValueAtTime(0.08, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.25);
	}

	playEnergyPickup() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const freqs = [587.33, 880];
		freqs.forEach((f, idx) => {
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();
			osc.type = 'sine';
			const t0 = now + idx * 0.05;
			osc.frequency.setValueAtTime(f, t0);
			gain.gain.setValueAtTime(0.065, t0);
			gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.12);
			osc.connect(gain).connect(ctx.destination);
			osc.start(t0);
			osc.stop(t0 + 0.13);
		});
	}

	playBoostPulse() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'triangle';
		osc.frequency.setValueAtTime(160, now);
		osc.frequency.exponentialRampToValueAtTime(420, now + 0.14);
		gain.gain.setValueAtTime(0.055, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
		osc.connect(gain).connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.16);
	}

	playAdminChime() {
		const ctx = this.ensureReady();
		if (!ctx) return;
		const now = ctx.currentTime;
		const freqs = [440, 659.25, 880, 1174.66];
		freqs.forEach((f, idx) => {
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();
			osc.type = 'triangle';
			const t0 = now + idx * 0.05;
			osc.frequency.setValueAtTime(f, t0);
			gain.gain.setValueAtTime(0.06, t0);
			gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.14);
			osc.connect(gain).connect(ctx.destination);
			osc.start(t0);
			osc.stop(t0 + 0.15);
		});
	}

	private startAmbient() {
		if (!this.ctx || this.ctx.state !== 'running' || this.ambientNodes) return;
		try {
			const now = this.ctx.currentTime;
			const osc1 = this.ctx.createOscillator();
			const osc2 = this.ctx.createOscillator();
			const lfo = this.ctx.createOscillator();
			const lfoGain = this.ctx.createGain();
			const filter = this.ctx.createBiquadFilter();
			const master = this.ctx.createGain();

			osc1.type = 'sawtooth';
			osc1.frequency.value = 55; // A1 drone
			osc2.type = 'triangle';
			osc2.frequency.value = 82.41; // E2 fifth

			filter.type = 'lowpass';
			filter.frequency.value = 260;
			filter.Q.value = 2.4;

			lfo.type = 'sine';
			lfo.frequency.value = 0.18;
			lfoGain.gain.value = 110;
			lfo.connect(lfoGain).connect(filter.frequency);

			master.gain.setValueAtTime(0.0001, now);
			master.gain.linearRampToValueAtTime(0.04, now + 1.2);

			osc1.connect(filter);
			osc2.connect(filter);
			filter.connect(master).connect(this.ctx.destination);

			osc1.start();
			osc2.start();
			lfo.start();

			this.ambientNodes = { osc1, osc2, lfo, master };
		} catch {
			// Ignore ambient failures
		}
	}

	private stopAmbient() {
		if (!this.ambientNodes || !this.ctx) return;
		const { osc1, osc2, lfo, master } = this.ambientNodes;
		this.ambientNodes = null;
		try {
			const now = this.ctx.currentTime;
			master.gain.cancelScheduledValues(now);
			master.gain.linearRampToValueAtTime(0.0001, now + 0.35);
			setTimeout(() => {
				try {
					osc1.stop();
					osc2.stop();
					lfo.stop();
				} catch {
					// Already stopped
				}
			}, 400);
		} catch {
			// Ignore
		}
	}
}

export const soundEngine = new SoundEngine();
