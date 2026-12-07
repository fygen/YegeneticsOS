import type { LangCode, SkillKitId, ThemePreset } from '../types.ts';
import { sanitizeCityProgress, type CityProgressSnapshot } from './CityNavMath.ts';

export const SAVE_PREFIX = 'YGS1.';
export const SAVE_VERSION = 1;

const APP_SAVE_PEPPER = 'yg-os-save-seal-v1:';
const VALID_THEMES: ThemePreset[] = ['cyan', 'amber', 'violet', 'red', 'emerald'];
const VALID_KITS: SkillKitId[] = ['disc', 'blade', 'pulse', 'hacker'];
const B64_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export interface PlayerSaveStats {
	eliminations: number;
	desyncs: number;
	nodesCollected: number;
	bestPurgeSec?: number;
	bestPurgeAlt?: number;
	motoWins?: number;
}

export interface PlayerSaveProfile {
	v: 1;
	nickname: string;
	color: string;
	hp: number;
	maxHp: number;
	energy: number;
	maxEnergy: number;
	credits: number;
	kit: SkillKitId;
	unlockedIds: string[];
	stats: PlayerSaveStats;
	theme: ThemePreset;
	lang: LangCode;
	cityProgress?: CityProgressSnapshot;
	updatedAt: number;
}

const SHA256_K = new Uint32Array([
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
	0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
	0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
	0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
	0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
	0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
	0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
	0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

export function sha256Bytes(bytes: Uint8Array): Uint8Array {
	const l = bytes.length;
	const h = new Uint32Array([
		0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
		0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
	]);

	const paddedLen = Math.ceil((l + 9) / 64) * 64;
	const buf = new Uint8Array(paddedLen);
	buf.set(bytes);
	buf[l] = 0x80;
	const bitLen = l * 8;
	const view = new DataView(buf.buffer);
	view.setUint32(paddedLen - 4, bitLen >>> 0, false);
	view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);

	const w = new Uint32Array(64);
	const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));

	for (let offset = 0; offset < paddedLen; offset += 64) {
		for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
		for (let i = 16; i < 64; i++) {
			const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
			const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
			w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
		}
		let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
		for (let i = 0; i < 64; i++) {
			const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
			const ch = (e & f) ^ (~e & g);
			const t1 = (hh + S1 + ch + SHA256_K[i] + w[i]) | 0;
			const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
			const maj = (a & b) ^ (a & c) ^ (b & c);
			const t2 = (S0 + maj) | 0;
			hh = g;
			g = f;
			f = e;
			e = (d + t1) | 0;
			d = c;
			c = b;
			b = a;
			a = (t1 + t2) | 0;
		}
		h[0] = (h[0] + a) | 0;
		h[1] = (h[1] + b) | 0;
		h[2] = (h[2] + c) | 0;
		h[3] = (h[3] + d) | 0;
		h[4] = (h[4] + e) | 0;
		h[5] = (h[5] + f) | 0;
		h[6] = (h[6] + g) | 0;
		h[7] = (h[7] + hh) | 0;
	}

	const out = new Uint8Array(32);
	const outView = new DataView(out.buffer);
	for (let i = 0; i < 8; i++) outView.setUint32(i * 4, h[i] >>> 0, false);
	return out;
}

function bytesToHex(bytes: Uint8Array): string {
	let hex = '';
	for (let i = 0; i < bytes.length; i++) {
		hex += bytes[i].toString(16).padStart(2, '0');
	}
	return hex;
}

function base64UrlEncode(bytes: Uint8Array): string {
	let out = '';
	for (let i = 0; i < bytes.length; i += 3) {
		const b0 = bytes[i];
		const has1 = i + 1 < bytes.length;
		const has2 = i + 2 < bytes.length;
		const b1 = has1 ? bytes[i + 1] : 0;
		const b2 = has2 ? bytes[i + 2] : 0;

		out += B64_ALPHA[b0 >> 2];
		out += B64_ALPHA[((b0 & 0x03) << 4) | (b1 >> 4)];
		if (has1) out += B64_ALPHA[((b1 & 0x0f) << 2) | (b2 >> 6)];
		if (has2) out += B64_ALPHA[b2 & 0x3f];
	}
	return out;
}

function base64UrlDecode(str: string): Uint8Array | null {
	if (!str || /[^A-Za-z0-9\-_]/.test(str)) return null;
	const rem = str.length % 4;
	if (rem === 1) return null;
	const outLen = Math.floor((str.length * 3) / 4);
	const out = new Uint8Array(outLen);
	let oIdx = 0;
	for (let i = 0; i < str.length; i += 4) {
		const c0 = B64_ALPHA.indexOf(str[i]);
		const c1 = B64_ALPHA.indexOf(str[i + 1]);
		const c2 = i + 2 < str.length ? B64_ALPHA.indexOf(str[i + 2]) : -1;
		const c3 = i + 3 < str.length ? B64_ALPHA.indexOf(str[i + 3]) : -1;
		if (c0 < 0 || c1 < 0) return null;
		out[oIdx++] = (c0 << 2) | (c1 >> 4);
		if (c2 >= 0) out[oIdx++] = ((c1 & 0x0f) << 4) | (c2 >> 2);
		if (c3 >= 0) out[oIdx++] = ((c2 & 0x03) << 6) | c3;
	}
	return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
	let total = 0;
	for (const a of arrays) total += a.length;
	const res = new Uint8Array(total);
	let offset = 0;
	for (const a of arrays) {
		res.set(a, offset);
		offset += a.length;
	}
	return res;
}

function deriveSealKeys(secretOverride?: string): { encKey: Uint8Array; macKey: Uint8Array } {
	const enc = new TextEncoder();
	const base = `${APP_SAVE_PEPPER}${secretOverride ?? 'default'}`;
	const encKey = sha256Bytes(enc.encode(`${base}:enc`));
	const macKey = sha256Bytes(enc.encode(`${base}:mac`));
	return { encKey, macKey };
}

function xorCtrStream(data: Uint8Array, nonce: Uint8Array, encKey: Uint8Array): Uint8Array {
	const out = new Uint8Array(data.length);
	const counterBuf = new Uint8Array(4);
	const counterView = new DataView(counterBuf.buffer);
	let pos = 0;
	let blockIdx = 0;
	while (pos < data.length) {
		counterView.setUint32(0, blockIdx, false);
		const keystream = sha256Bytes(concatBytes(encKey, nonce, counterBuf));
		for (let i = 0; i < 32 && pos < data.length; i++, pos++) {
			out[pos] = data[pos] ^ keystream[i];
		}
		blockIdx++;
	}
	return out;
}

function constantTimeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) {
		diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return diff === 0;
}

function generateNonce(length = 8): Uint8Array {
	const nonce = new Uint8Array(length);
	if (typeof globalThis.crypto?.getRandomValues === 'function') {
		globalThis.crypto.getRandomValues(nonce);
		return nonce;
	}
	for (let i = 0; i < length; i++) {
		nonce[i] = Math.floor(Math.random() * 256);
	}
	return nonce;
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
	const n = Number(val);
	if (!Number.isFinite(n)) return fallback;
	return Math.max(min, Math.min(max, Math.round(n)));
}

export function createDefaultSaveProfile(): PlayerSaveProfile {
	return {
		v: 1,
		nickname: '',
		color: '#00f0ff',
		hp: 100,
		maxHp: 100,
		energy: 100,
		maxEnergy: 100,
		credits: 50,
		kit: 'disc',
		unlockedIds: [],
		stats: {
			eliminations: 0,
			desyncs: 0,
			nodesCollected: 0,
			bestPurgeSec: 0,
			bestPurgeAlt: 0,
			motoWins: 0
		},
		theme: 'cyan',
		lang: 'en',
		updatedAt: Date.now()
	};
}

export function sanitizeSaveProfile(raw: Partial<PlayerSaveProfile>): PlayerSaveProfile {
	const def = createDefaultSaveProfile();
	const rawStats = (raw.stats ?? {}) as Partial<PlayerSaveStats>;
	const rawKit = String(raw.kit || 'disc').toLowerCase() as SkillKitId;
	const rawTheme = String(raw.theme || 'cyan').toLowerCase() as ThemePreset;
	const rawLang: LangCode = raw.lang === 'tr' ? 'tr' : 'en';

	const unlockedSet = new Set<string>();
	if (Array.isArray(raw.unlockedIds)) {
		for (const id of raw.unlockedIds) {
			if (typeof id === 'string' && id.trim()) {
				unlockedSet.add(id.trim().slice(0, 64));
				if (unlockedSet.size >= 120) break;
			}
		}
	}

	const cleanNick = typeof raw.nickname === 'string' ? raw.nickname.trim().slice(0, 14) : '';
	const cleanColor =
		typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color) ? raw.color : def.color;

	return {
		v: 1,
		nickname: cleanNick,
		color: cleanColor,
		hp: clampInt(raw.hp, 1, 100, def.hp),
		maxHp: 100,
		energy: clampInt(raw.energy, 0, 100, def.energy),
		maxEnergy: 100,
		credits: clampInt(raw.credits, 0, 99999, def.credits),
		kit: VALID_KITS.includes(rawKit) ? rawKit : 'disc',
		unlockedIds: Array.from(unlockedSet),
		stats: {
			eliminations: clampInt(rawStats.eliminations, 0, 999999, 0),
			desyncs: clampInt(rawStats.desyncs, 0, 999999, 0),
			nodesCollected: clampInt(rawStats.nodesCollected, 0, 999999, 0),
			bestPurgeSec: clampInt(rawStats.bestPurgeSec, 0, 999999, 0),
			bestPurgeAlt: clampInt(rawStats.bestPurgeAlt, 0, 999999, 0),
			motoWins: clampInt(rawStats.motoWins, 0, 999999, 0)
		},
		theme: VALID_THEMES.includes(rawTheme) ? rawTheme : 'cyan',
		lang: rawLang,
		...(raw.cityProgress ? { cityProgress: sanitizeCityProgress(raw.cityProgress) } : {}),
		updatedAt: clampInt(raw.updatedAt, 0, 9999999999999, Date.now())
	};
}

/**
 * Encrypts and integrity-seals a PlayerSaveProfile into an opaque YGS1.<payload>.<mac> token.
 * No plaintext JSON keys/numbers are exposed in localStorage or downloaded .ygsave files.
 */
export function encodeSignedSave(profile: PlayerSaveProfile, secretOverride?: string): string {
	const clean = sanitizeSaveProfile(profile);
	const jsonBytes = new TextEncoder().encode(JSON.stringify(clean));
	const nonce = generateNonce(8);
	const { encKey, macKey } = deriveSealKeys(secretOverride);
	const ciphertext = xorCtrStream(jsonBytes, nonce, encKey);
	const body = concatBytes(nonce, ciphertext);
	const mac = bytesToHex(sha256Bytes(concatBytes(macKey, body))).slice(0, 32);
	return `${SAVE_PREFIX}${base64UrlEncode(body)}.${mac}`;
}

/**
 * Verifies the SHA-256 MAC signature before decrypting and sanitizing the profile.
 * Any manual edit to payload or MAC fails verification cleanly with tampered=true.
 */
export function decodeSignedSave(
	rawToken: string,
	secretOverride?: string
): { ok: true; profile: PlayerSaveProfile } | { ok: false; tampered: boolean; reason: string } {
	const trimmed = rawToken.trim();
	if (!trimmed.startsWith(SAVE_PREFIX)) {
		return { ok: false, tampered: true, reason: 'Invalid save format: expected signed YGS1 token.' };
	}

	const parts = trimmed.split('.');
	if (parts.length !== 3 || parts[0] !== 'YGS1') {
		return { ok: false, tampered: true, reason: 'Malformed YGS1 save envelope.' };
	}

	const [, payloadB64, givenMac] = parts;
	if (!/^[0-9a-f]{32}$/.test(givenMac)) {
		return { ok: false, tampered: true, reason: 'Invalid integrity signature format.' };
	}

	const body = base64UrlDecode(payloadB64);
	if (!body || body.length < 10) {
		return { ok: false, tampered: true, reason: 'Corrupted save payload.' };
	}

	const { encKey, macKey } = deriveSealKeys(secretOverride);
	const expectedMac = bytesToHex(sha256Bytes(concatBytes(macKey, body))).slice(0, 32);
	if (!constantTimeEqual(givenMac, expectedMac)) {
		return { ok: false, tampered: true, reason: 'Integrity signature mismatch — save file was modified or corrupted.' };
	}

	const nonce = body.slice(0, 8);
	const ciphertext = body.slice(8);
	const plainBytes = xorCtrStream(ciphertext, nonce, encKey);

	try {
		const decodedText = new TextDecoder('utf-8', { fatal: true }).decode(plainBytes);
		const parsed = JSON.parse(decodedText) as Partial<PlayerSaveProfile>;
		if (!parsed || typeof parsed !== 'object' || parsed.v !== SAVE_VERSION) {
			return { ok: false, tampered: true, reason: 'Unsupported or corrupted save version.' };
		}
		return { ok: true, profile: sanitizeSaveProfile(parsed) };
	} catch {
		return { ok: false, tampered: true, reason: 'Decrypted save payload is invalid JSON.' };
	}
}
