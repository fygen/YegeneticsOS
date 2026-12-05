export type ControlAction =
	| 'forward'
	| 'backward'
	| 'left'
	| 'right'
	| 'jump'
	| 'sprint'
	| 'crouch'
	| 'interact'
	| 'parry'
	| 'camera'
	| 'fpsLock'
	| 'terminal'
	| 'buildToggle'
	| 'skyCam'
	| 'rotate'
	| 'undo';

export const CONTROL_ACTION_ORDER: ControlAction[] = [
	'forward',
	'backward',
	'left',
	'right',
	'jump',
	'sprint',
	'crouch',
	'interact',
	'parry',
	'camera',
	'fpsLock',
	'terminal',
	'buildToggle',
	'skyCam',
	'rotate',
	'undo'
];

export type MobileButtonId = 'jump' | 'crouch' | 'sprint' | 'interact' | 'throw' | 'parry';

export const MOBILE_BUTTON_ORDER: MobileButtonId[] = [
	'jump',
	'crouch',
	'sprint',
	'interact',
	'throw',
	'parry'
];

export interface MobileSlotPos {
	xPct: number;
	yPct: number;
	scale: number;
}

export const DEFAULT_MOBILE_LAYOUT: Record<MobileButtonId, MobileSlotPos> = {
	jump: { xPct: 88, yPct: 81, scale: 1.08 },
	crouch: { xPct: 74, yPct: 85, scale: 0.96 },
	sprint: { xPct: 90, yPct: 64, scale: 0.96 },
	interact: { xPct: 75, yPct: 68, scale: 0.98 },
	throw: { xPct: 87, yPct: 48, scale: 1.0 },
	parry: { xPct: 73, yPct: 52, scale: 0.94 }
};

export function clampMobileSlot(slot: Partial<MobileSlotPos>, fallback: MobileSlotPos): MobileSlotPos {
	const x = Number(slot.xPct);
	const y = Number(slot.yPct);
	const s = Number(slot.scale);
	return {
		xPct: Number.isFinite(x) ? Math.max(6, Math.min(94, Math.round(x * 10) / 10)) : fallback.xPct,
		yPct: Number.isFinite(y) ? Math.max(14, Math.min(92, Math.round(y * 10) / 10)) : fallback.yPct,
		scale: Number.isFinite(s) ? Math.max(0.75, Math.min(1.35, Math.round(s * 100) / 100)) : fallback.scale
	};
}

export interface ControlConfig {
	keys: Record<ControlAction, string>;
	mouseSensitivity: number;
	touchSensitivity: number;
	invertY: boolean;
	floatingJoystick: boolean;
	mobileHudScale: number;
	mobileLayout: Record<MobileButtonId, MobileSlotPos>;
}

export const DEFAULT_CONTROL_KEYS: Record<ControlAction, string> = {
	forward: 'KeyW',
	backward: 'KeyS',
	left: 'KeyA',
	right: 'KeyD',
	jump: 'Space',
	sprint: 'ShiftLeft',
	crouch: 'KeyC',
	interact: 'KeyE',
	parry: 'KeyQ',
	camera: 'KeyV',
	fpsLock: 'KeyF',
	terminal: 'Backquote',
	buildToggle: 'KeyB',
	skyCam: 'KeyG',
	rotate: 'KeyR',
	undo: 'KeyZ'
};

export interface ControlStorageAdapter {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

const STORAGE_KEY = 'yg_controls_v1';

function cloneMobileLayout(
	raw?: Partial<Record<MobileButtonId, Partial<MobileSlotPos>>>
): Record<MobileButtonId, MobileSlotPos> {
	const out = {} as Record<MobileButtonId, MobileSlotPos>;
	for (const id of MOBILE_BUTTON_ORDER) {
		const def = DEFAULT_MOBILE_LAYOUT[id];
		out[id] = raw && raw[id] ? clampMobileSlot(raw[id]!, def) : { ...def };
	}
	return out;
}

function createDefaultConfig(): ControlConfig {
	return {
		keys: { ...DEFAULT_CONTROL_KEYS },
		mouseSensitivity: 1.0,
		touchSensitivity: 1.0,
		invertY: false,
		floatingJoystick: true,
		mobileHudScale: 1.0,
		mobileLayout: cloneMobileLayout()
	};
}

function clampHudScale(v: unknown): number {
	const n = Number(v);
	if (!Number.isFinite(n)) return 1.0;
	return Math.max(0.75, Math.min(1.35, Math.round(n * 100) / 100));
}

function clampSens(v: unknown): number {
	const n = Number(v);
	if (!Number.isFinite(n)) return 1.0;
	return Math.max(0.3, Math.min(3.0, Math.round(n * 100) / 100));
}

export function formatKeyLabel(code: string): string {
	if (!code) return '?';
	if (code.startsWith('Key')) return code.slice(3);
	if (code.startsWith('Digit')) return code.slice(5);
	if (code === 'Space') return 'SPACE';
	if (code === 'ShiftLeft' || code === 'ShiftRight') return 'SHIFT';
	if (code === 'ControlLeft' || code === 'ControlRight') return 'CTRL';
	if (code === 'Backquote') return '~ / `';
	if (code === 'ArrowUp') return '↑';
	if (code === 'ArrowDown') return '↓';
	if (code === 'ArrowLeft') return '←';
	if (code === 'ArrowRight') return '→';
	return code.toUpperCase();
}

export class ControlBindingsStore {
	private config: ControlConfig = createDefaultConfig();
	private listeners = new Set<(cfg: ControlConfig) => void>();
	private storage: ControlStorageAdapter | null;

	constructor(storage?: ControlStorageAdapter | null) {
		this.storage =
			storage !== undefined
				? storage
				: typeof window !== 'undefined' && window.localStorage
					? window.localStorage
					: null;
		this.load();
	}

	private load(): void {
		if (!this.storage) return;
		const raw = this.storage.getItem(STORAGE_KEY);
		if (!raw) return;
		try {
			const parsed = JSON.parse(raw) as Partial<ControlConfig>;
			if (parsed.keys && typeof parsed.keys === 'object') {
				for (const act of CONTROL_ACTION_ORDER) {
					const k = parsed.keys[act];
					if (typeof k === 'string' && k.trim()) {
						this.config.keys[act] = k.trim();
					}
				}
			}
			this.config.mouseSensitivity = clampSens(parsed.mouseSensitivity);
			this.config.touchSensitivity = clampSens(parsed.touchSensitivity);
			this.config.invertY = Boolean(parsed.invertY);
			this.config.floatingJoystick = parsed.floatingJoystick !== false;
			this.config.mobileHudScale = clampHudScale(parsed.mobileHudScale);
			this.config.mobileLayout = cloneMobileLayout(parsed.mobileLayout);
		} catch {
			// Ignore invalid stored config
		}
	}

	private save(): void {
		if (this.storage) {
			this.storage.setItem(STORAGE_KEY, JSON.stringify(this.config));
		}
		const snap = this.getConfig();
		for (const cb of this.listeners) cb(snap);
	}

	subscribe(cb: (cfg: ControlConfig) => void): () => void {
		this.listeners.add(cb);
		cb(this.getConfig());
		return () => this.listeners.delete(cb);
	}

	getConfig(): ControlConfig {
		return {
			keys: { ...this.config.keys },
			mouseSensitivity: this.config.mouseSensitivity,
			touchSensitivity: this.config.touchSensitivity,
			invertY: this.config.invertY,
			floatingJoystick: this.config.floatingJoystick,
			mobileHudScale: this.config.mobileHudScale,
			mobileLayout: cloneMobileLayout(this.config.mobileLayout)
		};
	}

	setFloatingJoystick(on: boolean): void {
		this.config.floatingJoystick = Boolean(on);
		this.save();
	}

	setMobileHudScale(scale: number): void {
		this.config.mobileHudScale = clampHudScale(scale);
		this.save();
	}

	setMobileSlot(id: MobileButtonId, pos: Partial<MobileSlotPos>): void {
		const cur = this.config.mobileLayout[id] ?? DEFAULT_MOBILE_LAYOUT[id];
		this.config.mobileLayout[id] = clampMobileSlot(pos, cur);
		this.save();
	}

	resetMobileLayout(): void {
		this.config.mobileLayout = cloneMobileLayout();
		this.config.mobileHudScale = 1.0;
		this.config.floatingJoystick = true;
		this.save();
	}

	getKey(action: ControlAction): string {
		return this.config.keys[action] || DEFAULT_CONTROL_KEYS[action];
	}

	setKey(action: ControlAction, code: string): void {
		const clean = code.trim();
		if (!clean || clean === 'Escape') return;
		this.config.keys[action] = clean;
		this.save();
	}

	setSensitivity(mouse: number, touch: number): void {
		this.config.mouseSensitivity = clampSens(mouse);
		this.config.touchSensitivity = clampSens(touch);
		this.save();
	}

	setInvertY(invert: boolean): void {
		this.config.invertY = Boolean(invert);
		this.save();
	}

	resetDefaults(): void {
		this.config = createDefaultConfig();
		this.save();
	}

	matchesAction(action: ControlAction, ev: { code?: string; key?: string }): boolean {
		const bound = this.config.keys[action];
		const code = ev.code || '';
		const keyLow = (ev.key || '').toLowerCase();

		if (code && code === bound) return true;

		// Preserve intuitive secondary bindings when using defaults
		if (action === 'forward' && bound === 'KeyW' && (code === 'ArrowUp' || keyLow === 'w')) return true;
		if (action === 'backward' && bound === 'KeyS' && (code === 'ArrowDown' || keyLow === 's')) return true;
		if (action === 'left' && bound === 'KeyA' && (code === 'ArrowLeft' || keyLow === 'a')) return true;
		if (action === 'right' && bound === 'KeyD' && (code === 'ArrowRight' || keyLow === 'd')) return true;
		if (action === 'sprint' && bound === 'ShiftLeft' && code === 'ShiftRight') return true;
		if (action === 'crouch' && bound === 'KeyC' && (code === 'ControlLeft' || code === 'ControlRight' || keyLow === 'c')) return true;
		if (action === 'terminal' && bound === 'Backquote' && (ev.key === '`' || ev.key === '~')) return true;

		if (bound.startsWith('Key') && keyLow === bound.slice(3).toLowerCase()) return true;
		return false;
	}
}

export const controlBindings = new ControlBindingsStore();
