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
