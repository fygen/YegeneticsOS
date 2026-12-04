import * as THREE from 'three';
import type { CvItem, LangCode, PdfEntry, ProfileData } from '$lib/types';
import { t } from '$lib/i18n';
import { withBase } from '$lib/utils/markdown';

export interface FaceTextureSet {
	textures: THREE.CanvasTexture[]; // [front, right, left, back]
	dispose: () => void;
}

interface ParsedLine {
	kind: 'h1' | 'h2' | 'bullet' | 'body';
	text: string;
}

function createCanvasTexture(width: number, height: number): {
	canvas: HTMLCanvasElement;
	ctx: CanvasRenderingContext2D;
	texture: THREE.CanvasTexture;
} {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d')!;
	const texture = new THREE.CanvasTexture(canvas);
	texture.generateMipmaps = false;
	texture.minFilter = THREE.LinearFilter;
	texture.magFilter = THREE.LinearFilter;
	texture.colorSpace = THREE.SRGBColorSpace;
	return { canvas, ctx, texture };
}

function drawFrame(
	ctx: CanvasRenderingContext2D,
	w: number,
	h: number,
	accent: string,
	badge: string,
	rightLabel: string
) {
	// Dark obsidian panel background
	const grad = ctx.createLinearGradient(0, 0, 0, h);
	grad.addColorStop(0, '#04101c');
	grad.addColorStop(1, '#02070e');
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, w, h);

	// Subtle grid overlay
	ctx.strokeStyle = 'rgba(0, 240, 255, 0.05)';
	ctx.lineWidth = 1;
	const step = Math.round(w / 12);
	for (let x = step; x < w; x += step) {
		ctx.beginPath();
		ctx.moveTo(x, 0);
		ctx.lineTo(x, h);
		ctx.stroke();
	}
	for (let y = step; y < h; y += step) {
		ctx.beginPath();
		ctx.moveTo(0, y);
		ctx.lineTo(w, y);
		ctx.stroke();
	}

	// Outer neon border
	const pad = Math.round(w * 0.024);
	ctx.strokeStyle = accent;
	ctx.lineWidth = Math.max(2, Math.round(w * 0.006));
	ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);

	// Header strip
	const headH = Math.round(h * 0.095);
	ctx.fillStyle = 'rgba(0, 20, 34, 0.9)';
	ctx.fillRect(pad + 2, pad + 2, w - pad * 2 - 4, headH);
	ctx.strokeStyle = accent;
	ctx.lineWidth = 1.5;
	ctx.beginPath();
	ctx.moveTo(pad + 2, pad + headH + 2);
	ctx.lineTo(w - pad - 2, pad + headH + 2);
	ctx.stroke();

	// Category / Face badge
	const fontPx = Math.round(w * 0.032);
	ctx.font = `700 ${fontPx}px ui-monospace, Menlo, monospace`;
	ctx.fillStyle = accent;
	ctx.textBaseline = 'middle';
	ctx.textAlign = 'left';
	ctx.fillText(badge.toUpperCase(), pad * 1.9, pad + headH * 0.52);

	if (rightLabel) {
		ctx.fillStyle = '#d4f3ff';
		ctx.textAlign = 'right';
		ctx.fillText(rightLabel.toUpperCase(), w - pad * 1.9, pad + headH * 0.52);
		ctx.textAlign = 'left';
	}
}

function drawFooterButton(
	ctx: CanvasRenderingContext2D,
	w: number,
	h: number,
	accent: string,
	label: string
) {
	const pad = Math.round(w * 0.05);
	const btnH = Math.round(h * 0.085);
	const btnY = h - pad * 0.7 - btnH;
	ctx.fillStyle = 'rgba(0, 32, 52, 0.92)';
	ctx.fillRect(pad, btnY, w - pad * 2, btnH);
	ctx.strokeStyle = accent;
	ctx.lineWidth = 2;
	ctx.strokeRect(pad, btnY, w - pad * 2, btnH);

	ctx.fillStyle = '#ffffff';
	ctx.font = `700 ${Math.round(w * 0.036)}px ui-monospace, Menlo, monospace`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(`⛶  ${label.toUpperCase()}`, w / 2, btnY + btnH / 2);
	ctx.textAlign = 'left';
}

function wrapText(
	ctx: CanvasRenderingContext2D,
	text: string,
	x: number,
	y: number,
	maxW: number,
	lineH: number,
	maxLines: number
): number {
	const words = text.split(/\s+/).filter(Boolean);
	let line = '';
	let drawn = 0;
	for (let i = 0; i < words.length; i++) {
		const test = line ? `${line} ${words[i]}` : words[i];
		if (ctx.measureText(test).width > maxW && line) {
			drawn++;
			if (drawn >= maxLines) {
				ctx.fillText(`${line.slice(0, Math.max(0, line.length - 3))}...`, x, y);
				return y + lineH;
			}
			ctx.fillText(line, x, y);
			y += lineH;
			line = words[i];
		} else {
			line = test;
		}
	}
	if (line && drawn < maxLines) {
		ctx.fillText(line, x, y);
		y += lineH;
	}
	return y;
}

function markdownToLines(md: string): ParsedLine[] {
	const cleaned = md
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/!\[[^\]]*\]\([^)]+\)/g, '')
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
		.replace(/`([^`]+)`/g, '$1')
		.replace(/\*\*([^*]+)\*\*/g, '$1')
		.replace(/\*([^*]+)\*/g, '$1');

	const out: ParsedLine[] = [];
	for (const raw of cleaned.split('\n')) {
		const line = raw.trim();
		if (!line) continue;
		if (line.startsWith('## ')) {
			out.push({ kind: 'h1', text: line.slice(3).trim() });
		} else if (line.startsWith('### ') || line.startsWith('# ')) {
			out.push({ kind: 'h2', text: line.replace(/^#+\s*/, '').trim() });
		} else if (line.startsWith('- ') || line.startsWith('* ')) {
			out.push({ kind: 'bullet', text: `• ${line.slice(2).trim()}` });
		} else {
			out.push({ kind: 'body', text: line });
		}
	}
	return out;
}

function drawStyledLines(
	ctx: CanvasRenderingContext2D,
	lines: ParsedLine[],
	w: number,
	h: number,
	startY: number,
	accent: string
) {
	const padX = Math.round(w * 0.055);
	const maxW = w - padX * 2;
	const maxY = h - Math.round(h * 0.14);
	let y = startY;

	for (const item of lines) {
		if (y >= maxY) break;
		if (item.kind === 'h1') {
			ctx.font = `700 ${Math.round(w * 0.044)}px system-ui, sans-serif`;
			ctx.fillStyle = '#ffffff';
			y = wrapText(ctx, item.text, padX, y, maxW, Math.round(w * 0.058), 2) + 6;
		} else if (item.kind === 'h2') {
			ctx.font = `700 ${Math.round(w * 0.038)}px system-ui, sans-serif`;
			ctx.fillStyle = accent;
			y = wrapText(ctx, item.text, padX, y, maxW, Math.round(w * 0.052), 2) + 4;
		} else if (item.kind === 'bullet') {
			ctx.font = `400 ${Math.round(w * 0.032)}px system-ui, sans-serif`;
			ctx.fillStyle = '#d8eefc';
			y = wrapText(ctx, item.text, padX, y, maxW, Math.round(w * 0.044), 4) + 5;
		} else {
			ctx.font = `400 ${Math.round(w * 0.032)}px system-ui, sans-serif`;
			ctx.fillStyle = '#b9d6e8';
			y = wrapText(ctx, item.text, padX, y, maxW, Math.round(w * 0.044), 4) + 6;
		}
	}
}

function drawImageIntoBox(
	ctx: CanvasRenderingContext2D,
	img: HTMLImageElement,
	x: number,
	y: number,
	boxW: number,
	boxH: number,
	accent: string
) {
	ctx.fillStyle = '#01050a';
	ctx.fillRect(x, y, boxW, boxH);
	const scale = Math.max(boxW / img.width, boxH / img.height);
	const drawW = img.width * scale;
	const drawH = img.height * scale;
	const dx = x + (boxW - drawW) / 2;
	const dy = y + (boxH - drawH) / 2;

	ctx.save();
	ctx.beginPath();
	ctx.rect(x, y, boxW, boxH);
	ctx.clip();
	ctx.drawImage(img, dx, dy, drawW, drawH);
	ctx.restore();

	ctx.strokeStyle = accent;
	ctx.lineWidth = 1.5;
	ctx.strokeRect(x, y, boxW, boxH);
}

export function createItemFaceTextures(
	item: CvItem,
	accent: string,
	lang: LangCode,
	width: number,
	height: number
): FaceTextureSet {
	let disposed = false;
	const padX = Math.round(width * 0.055);
	const maxW = width - padX * 2;
	const contentTop = Math.round(height * 0.145);
	const fsLabel = t('faces.fullscreen', lang);

	// 1. FRONT FACE
	const front = createCanvasTexture(width, height);
	drawFrame(front.ctx, width, height, accent, t(`categories.${item.type}`, lang), item.dateLabel);
	let fy = contentTop;
	front.ctx.fillStyle = '#ffffff';
	front.ctx.font = `700 ${Math.round(width * 0.054)}px system-ui, sans-serif`;
	fy = wrapText(front.ctx, item.title, padX, fy, maxW, Math.round(width * 0.068), 3);

	if (item.organization) {
		front.ctx.fillStyle = accent;
		front.ctx.font = `600 ${Math.round(width * 0.036)}px system-ui, sans-serif`;
		fy = wrapText(front.ctx, item.organization, padX, fy + 4, maxW, Math.round(width * 0.048), 2);
	}

	const coverBoxY = fy + Math.round(height * 0.02);
	const coverBoxH = item.cover ? Math.round(height * 0.28) : 0;
	if (item.cover) {
		front.ctx.fillStyle = 'rgba(0, 20, 35, 0.7)';
		front.ctx.fillRect(padX, coverBoxY, maxW, coverBoxH);
		front.ctx.strokeStyle = accent;
		front.ctx.strokeRect(padX, coverBoxY, maxW, coverBoxH);
		fy = coverBoxY + coverBoxH + Math.round(height * 0.03);

		const img = new Image();
		img.crossOrigin = 'anonymous';
		img.onload = () => {
			if (disposed) return;
			drawImageIntoBox(front.ctx, img, padX, coverBoxY, maxW, coverBoxH, accent);
			front.texture.needsUpdate = true;
		};
		img.src = withBase(item.cover);
	} else {
		fy += Math.round(height * 0.03);
	}

	front.ctx.fillStyle = '#cfe7f5';
	front.ctx.font = `400 ${Math.round(width * 0.035)}px system-ui, sans-serif`;
	wrapText(front.ctx, item.summary, padX, fy, maxW, Math.round(width * 0.048), 6);
	drawFooterButton(front.ctx, width, height, accent, fsLabel);
	front.texture.needsUpdate = true;

	// 2. RIGHT FACE (Markdown Details)
	const right = createCanvasTexture(width, height);
	drawFrame(right.ctx, width, height, accent, t('faces.right', lang), item.dateLabel);
	drawStyledLines(right.ctx, markdownToLines(item.faces.right || item.markdown), width, height, contentTop, accent);
	drawFooterButton(right.ctx, width, height, accent, fsLabel);
	right.texture.needsUpdate = true;

	// 3. LEFT FACE (Media & Live Video Hotspot)
	const left = createCanvasTexture(width, height);
	drawFrame(left.ctx, width, height, accent, t('faces.left', lang), item.dateLabel);
	if (item.videos.length > 0) {
		const vid = item.videos[0];
		const vBoxY = Math.round(height * 0.16);
		const vBoxH = Math.round(height * 0.36);

		const drawVideoCard = (thumb?: HTMLImageElement) => {
			if (thumb) {
				drawImageIntoBox(left.ctx, thumb, padX, vBoxY, maxW, vBoxH, '#ff9e00');
			} else {
				left.ctx.fillStyle = '#070b12';
				left.ctx.fillRect(padX, vBoxY, maxW, vBoxH);
				left.ctx.strokeStyle = '#ff9e00';
				left.ctx.lineWidth = 2;
				left.ctx.strokeRect(padX, vBoxY, maxW, vBoxH);
			}
			// Dark overlay + amber play badge
			left.ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
			left.ctx.fillRect(padX, vBoxY, maxW, vBoxH);

			const badgeW = Math.round(width * 0.36);
			const badgeH = Math.round(height * 0.09);
			const bx = width / 2 - badgeW / 2;
			const by = vBoxY + vBoxH / 2 - badgeH / 2;
			left.ctx.fillStyle = 'rgba(255, 158, 0, 0.28)';
			left.ctx.fillRect(bx, by, badgeW, badgeH);
			left.ctx.strokeStyle = '#ff9e00';
			left.ctx.lineWidth = 2.5;
			left.ctx.strokeRect(bx, by, badgeW, badgeH);

			left.ctx.fillStyle = '#ffffff';
			left.ctx.font = `700 ${Math.round(width * 0.036)}px ui-monospace, Menlo, monospace`;
			left.ctx.textAlign = 'center';
			left.ctx.textBaseline = 'middle';
			left.ctx.fillText(`▶  ${t('faces.playVideo', lang)}`, width / 2, by + badgeH / 2);
			left.ctx.textAlign = 'left';

			left.ctx.fillStyle = '#ffd38a';
			left.ctx.font = `600 ${Math.round(width * 0.034)}px system-ui, sans-serif`;
			wrapText(left.ctx, vid.title, padX, vBoxY + vBoxH + 22, maxW, Math.round(width * 0.046), 3);
		};

		drawVideoCard();
		const ytImg = new Image();
		ytImg.crossOrigin = 'anonymous';
		ytImg.onload = () => {
			if (disposed) return;
			drawVideoCard(ytImg);
			drawFooterButton(left.ctx, width, height, accent, fsLabel);
			left.texture.needsUpdate = true;
		};
		ytImg.src = `https://i.ytimg.com/vi/${vid.id}/hqdefault.jpg`;
	} else if (item.images.length > 0) {
		const imgY = Math.round(height * 0.16);
		const imgH = Math.round(height * 0.38);
		left.ctx.fillStyle = 'rgba(0, 20, 34, 0.7)';
		left.ctx.fillRect(padX, imgY, maxW, imgH);
		left.ctx.strokeStyle = accent;
		left.ctx.strokeRect(padX, imgY, maxW, imgH);

		const galImg = new Image();
		galImg.crossOrigin = 'anonymous';
		galImg.onload = () => {
			if (disposed) return;
			drawImageIntoBox(left.ctx, galImg, padX, imgY, maxW, imgH, accent);
			left.texture.needsUpdate = true;
		};
		galImg.src = withBase(item.images[0]);

		drawStyledLines(left.ctx, markdownToLines(item.summary), width, height, imgY + imgH + 24, accent);
	} else {
		drawStyledLines(left.ctx, markdownToLines(item.faces.left), width, height, contentTop, accent);
	}
	drawFooterButton(left.ctx, width, height, accent, fsLabel);
	left.texture.needsUpdate = true;

	// 4. BACK FACE (Tech Stack & Highlights)
	const back = createCanvasTexture(width, height);
	drawFrame(back.ctx, width, height, accent, t('faces.back', lang), item.dateLabel);
	let by = contentTop;
	if (item.tags.length > 0) {
		back.ctx.font = `700 ${Math.round(width * 0.032)}px ui-monospace, Menlo, monospace`;
		let px = padX;
		const pillH = Math.round(height * 0.042);
		for (const tag of item.tags.slice(0, 12)) {
			const tw = back.ctx.measureText(tag).width + 20;
			if (px + tw > width - padX) {
				px = padX;
				by += pillH + 8;
			}
			if (by > height * 0.45) break;
			back.ctx.fillStyle = 'rgba(0, 240, 255, 0.12)';
			back.ctx.fillRect(px, by, tw, pillH);
			back.ctx.strokeStyle = accent;
			back.ctx.lineWidth = 1;
			back.ctx.strokeRect(px, by, tw, pillH);
			back.ctx.fillStyle = '#e8f7ff';
			back.ctx.textBaseline = 'middle';
			back.ctx.fillText(tag, px + 10, by + pillH / 2);
			px += tw + 8;
		}
		by += pillH + 22;
	}
	drawStyledLines(back.ctx, markdownToLines(item.faces.back), width, height, by, accent);
	drawFooterButton(back.ctx, width, height, accent, fsLabel);
	back.texture.needsUpdate = true;

	const textures = [front.texture, right.texture, left.texture, back.texture];
	return {
		textures,
		dispose: () => {
			disposed = true;
			for (const tex of textures) tex.dispose();
		}
	};
}

export function createAboutFaceTextures(
	profile: ProfileData,
	pdfs: PdfEntry[],
	lang: LangCode,
	width: number,
	height: number
): FaceTextureSet {
	let disposed = false;
	const accent = '#e0fbff';
	const padX = Math.round(width * 0.055);
	const maxW = width - padX * 2;
	const contentTop = Math.round(height * 0.145);
	const fsLabel = t('faces.fullscreen', lang);

	// 1. FRONT: Avatar + Name + Headline + Summary
	const front = createCanvasTexture(width, height);
	drawFrame(front.ctx, width, height, accent, t('hud.aboutMonolith', lang), 'START');
	const avSize = Math.round(width * 0.34);
	const avX = width / 2 - avSize / 2;
	const avY = contentTop;
	if (profile.photo) {
		const avImg = new Image();
		avImg.crossOrigin = 'anonymous';
		avImg.onload = () => {
			if (disposed) return;
			drawImageIntoBox(front.ctx, avImg, avX, avY, avSize, avSize, accent);
			front.texture.needsUpdate = true;
		};
		avImg.src = withBase(profile.photo);
	}
	let fy = avY + avSize + 20;
	front.ctx.fillStyle = '#ffffff';
	front.ctx.font = `700 ${Math.round(width * 0.058)}px system-ui, sans-serif`;
	fy = wrapText(front.ctx, profile.name, padX, fy, maxW, Math.round(width * 0.07), 2);
	front.ctx.fillStyle = '#00f0ff';
	front.ctx.font = `600 ${Math.round(width * 0.035)}px system-ui, sans-serif`;
	fy = wrapText(front.ctx, profile.headline, padX, fy + 4, maxW, Math.round(width * 0.048), 2);
	front.ctx.fillStyle = '#cde6f5';
	front.ctx.font = `400 ${Math.round(width * 0.032)}px system-ui, sans-serif`;
	wrapText(front.ctx, profile.summary, padX, fy + 8, maxW, Math.round(width * 0.044), 5);
	drawFooterButton(front.ctx, width, height, accent, fsLabel);
	front.texture.needsUpdate = true;

	// 2. RIGHT: Skills
	const right = createCanvasTexture(width, height);
	drawFrame(right.ctx, width, height, accent, t('timeline2d.skillsTitle', lang), 'STACK');
	const skillLines: ParsedLine[] = [];
	for (const sk of profile.skills) {
		skillLines.push({ kind: 'h2', text: sk.label });
		skillLines.push({ kind: 'body', text: sk.details });
	}
	drawStyledLines(right.ctx, skillLines, width, height, contentTop, '#00f0ff');
	drawFooterButton(right.ctx, width, height, accent, fsLabel);
	right.texture.needsUpdate = true;

	// 3. LEFT: Certificates
	const left = createCanvasTexture(width, height);
	drawFrame(left.ctx, width, height, accent, t('timeline2d.certsTitle', lang), 'CERTS');
	const certLines: ParsedLine[] = profile.certificates.map((c) => ({
		kind: 'bullet',
		text: `${c.name} — ${c.summary}`
	}));
	drawStyledLines(left.ctx, certLines, width, height, contentTop, '#ff9e00');
	drawFooterButton(left.ctx, width, height, accent, fsLabel);
	left.texture.needsUpdate = true;

	// 4. BACK: ATS PDFs & Socials
	const back = createCanvasTexture(width, height);
	drawFrame(back.ctx, width, height, accent, t('timeline2d.atsTitle', lang), 'PDF / LINKS');
	const backLines: ParsedLine[] = [];
	for (const p of pdfs) {
		backLines.push({ kind: 'bullet', text: `${p.label} (${p.lang.toUpperCase()})` });
	}
	backLines.push({ kind: 'h2', text: 'Social & Contact' });
	backLines.push({ kind: 'body', text: `${profile.email}  ·  ${profile.phone}` });
	for (const s of profile.social_networks) {
		backLines.push({ kind: 'bullet', text: `${s.network}: ${s.username}` });
	}
	drawStyledLines(back.ctx, backLines, width, height, contentTop, '#00f0ff');
	drawFooterButton(back.ctx, width, height, accent, fsLabel);
	back.texture.needsUpdate = true;

	const textures = [front.texture, right.texture, left.texture, back.texture];
	return {
		textures,
		dispose: () => {
			disposed = true;
			for (const tex of textures) tex.dispose();
		}
	};
}
