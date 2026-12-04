import type * as THREE from 'three';
import type { ArcadeDifficulty, ArcadeGameId, ArcadeHudState, CvItem } from '$lib/types';

export interface ArcadeHostContext {
	scene: THREE.Scene;
	camera: THREE.PerspectiveCamera;
	items: CvItem[];
	themeHex: string;
	difficulty: ArcadeDifficulty;
	onHudUpdate: (hud: ArcadeHudState) => void;
	onUnlockItem: (item: CvItem) => void;
}

export interface ArcadeGameModule {
	readonly id: ArcadeGameId;
	init(ctx: ArcadeHostContext): void;
	update(dt: number): void;
	onResize?(aspect: number): void;
	setDifficulty(diff: ArcadeDifficulty): void;
	setThemeColor(hex: string): void;
	setPaused(paused: boolean): void;
	restart(): void;
	handlePointerDown(nx: number, ny: number): void;
	handlePointerMove(nx: number, ny: number, vx: number, vy: number): void;
	handlePointerUp(vx: number, vy: number): void;
	handleKeyDown(code: string, key: string): void;
	handleKeyUp(code: string, key: string): void;
	// Phase 4 WebRTC / QR multiplayer hooks
	getSnapshot?(): Record<string, unknown>;
	applyRemoteInput?(payload: Record<string, unknown>): void;
	dispose(): void;
}
