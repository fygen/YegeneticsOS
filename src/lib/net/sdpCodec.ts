export interface CompactSdpPayload {
	t: 'o' | 'a';
	u: string;
	p: string;
	f: string; // colon-separated uppercase SHA-256 fingerprint
	c: string[]; // compact candidate tokens
}

function hexFingerprintToB64u(fpColonHex: string): string {
	const bytes = fpColonHex
		.split(':')
		.filter(Boolean)
		.map((h) => parseInt(h, 16));
	let bin = '';
	for (let i = 0; i < bytes.length; i++) {
		bin += String.fromCharCode(bytes[i]);
	}
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64uToHexFingerprint(b64u: string): string {
	let b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
	while (b64.length % 4 !== 0) b64 += '=';
	const bin = atob(b64);
	const hex: string[] = [];
	for (let i = 0; i < bin.length; i++) {
		hex.push(bin.charCodeAt(i).toString(16).toUpperCase().padStart(2, '0'));
	}
	return hex.join(':');
}

function candidatePriorityRank(ip: string, typ: string): number {
	const lowerIp = ip.toLowerCase();
	if (typ === 'host' && (lowerIp.startsWith('192.168.') || lowerIp.startsWith('10.') || /^172\.(1[6-9]|2\d|3[01])\./.test(lowerIp))) {
		return 0; // Private LAN IPv4 highest priority
	}
	if (typ === 'host' && lowerIp.endsWith('.local')) {
		return 1; // mDNS .local host candidate (Safari/Chrome privacy mode)
	}
	if (typ === 'host' && !ip.includes(':')) {
		return 2; // Other IPv4 host
	}
	if (typ === 'srflx') {
		return 3; // STUN reflexive fallback
	}
	if (typ === 'host') {
		return 4; // IPv6 host
	}
	return 5;
}

/**
 * Extracts only the fields needed for an unordered WebRTC DataChannel
 * and prioritizes local LAN / mDNS ICE candidates to keep QR codes crisp.
 */
export function extractCompactSdp(desc: RTCSessionDescriptionInit): CompactSdpPayload {
	const sdp = desc.sdp || '';
	const lines = sdp.split(/\r?\n/);

	let u = '';
	let p = '';
	let f = '';
	const rawCandidates: Array<{ rank: number; compact: string }> = [];
	const seenIps = new Set<string>();

	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (line.startsWith('a=ice-ufrag:')) {
			u = line.slice('a=ice-ufrag:'.length).trim();
		} else if (line.startsWith('a=ice-pwd:')) {
			p = line.slice('a=ice-pwd:'.length).trim();
		} else if (line.startsWith('a=fingerprint:sha-256 ')) {
			f = line.slice('a=fingerprint:sha-256 '.length).trim().toUpperCase();
		} else if (line.startsWith('a=candidate:')) {
			// Format: a=candidate:<foundation> <component> <proto> <priority> <ip> <port> typ <type> ...
			const parts = line.slice('a=candidate:'.length).trim().split(/\s+/);
			if (parts.length < 8) continue;
			const [foundation, component, proto, priority, ip, port, typKw, typ] = parts;
			if (component !== '1' || proto.toLowerCase() !== 'udp' || typKw !== 'typ') continue;
			if (typ === 'relay') continue;

			const dedupeKey = `${ip}:${port}:${typ}`;
			if (seenIps.has(dedupeKey)) continue;
			seenIps.add(dedupeKey);

			let compact = `${foundation},${priority},${ip},${port},${typ}`;
			// Include raddr/rport if srflx
			const raddrIdx = parts.indexOf('raddr');
			const rportIdx = parts.indexOf('rport');
			if (raddrIdx >= 0 && rportIdx >= 0 && parts[raddrIdx + 1] && parts[rportIdx + 1]) {
				compact += `,${parts[raddrIdx + 1]},${parts[rportIdx + 1]}`;
			}
			rawCandidates.push({
				rank: candidatePriorityRank(ip, typ),
				compact
			});
		}
	}

	rawCandidates.sort((a, b) => a.rank - b.rank);
	const c = rawCandidates.slice(0, 3).map((x) => x.compact);

	return {
		t: desc.type === 'answer' ? 'a' : 'o',
		u,
		p,
		f,
		c
	};
}

/**
 * Compresses an RTCSessionDescriptionInit (~1.5–3 KB raw SDP) into a ~160–260 char
 * URL/QR-friendly token prefixed with `YG1|`.
 */
export function encodeCompactSdp(desc: RTCSessionDescriptionInit): string {
	const payload = extractCompactSdp(desc);
	if (!payload.u || !payload.p || !payload.f) {
		throw new Error('Incomplete WebRTC SDP fields (missing ufrag/pwd/fingerprint)');
	}
	const fpCompact = hexFingerprintToB64u(payload.f);
	const cands = payload.c.join(';');
	return `YG1|${payload.t}|${payload.u}|${payload.p}|${fpCompact}|${cands}`;
}

/**
 * Reconstructs a full, spec-compliant RTCSessionDescriptionInit from a `YG1|` compact token.
 */
export function decodeCompactSdp(code: string): RTCSessionDescriptionInit {
	const cleaned = code.trim();
	const parts = cleaned.split('|');
	if (parts.length < 5 || parts[0] !== 'YG1') {
		throw new Error('Invalid compact WebRTC token (expected YG1|...)');
	}

	const typeTag = parts[1];
	const ufrag = parts[2];
	const pwd = parts[3];
	const fpB64u = parts[4];
	const candStr = parts[5] || '';

	if ((typeTag !== 'o' && typeTag !== 'a') || !ufrag || !pwd || !fpB64u) {
		throw new Error('Malformed compact WebRTC payload');
	}

	const type: RTCSdpType = typeTag === 'a' ? 'answer' : 'offer';
	const setup = type === 'offer' ? 'actpass' : 'active';
	const fingerprint = b64uToHexFingerprint(fpB64u);

	const candLines: string[] = [];
	if (candStr) {
		for (const item of candStr.split(';').filter(Boolean)) {
			const c = item.split(',');
			if (c.length < 5) continue;
			const [foundation, priority, ip, port, typ, raddr, rport] = c;
			let line = `a=candidate:${foundation} 1 udp ${priority} ${ip} ${port} typ ${typ}`;
			if (raddr && rport) {
				line += ` raddr ${raddr} rport ${rport}`;
			}
			line += ' generation 0';
			candLines.push(line);
		}
	}

	const lines = [
		'v=0',
		`o=- 42424242 2 IN IP4 127.0.0.1`,
		's=-',
		't=0 0',
		'a=group:BUNDLE 0',
		'a=extmap-allow-mixed',
		'a=msid-semantic: WMS',
		'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
		'c=IN IP4 0.0.0.0',
		`a=ice-ufrag:${ufrag}`,
		`a=ice-pwd:${pwd}`,
		'a=ice-options:trickle',
		`a=fingerprint:sha-256 ${fingerprint}`,
		`a=setup:${setup}`,
		'a=mid:0',
		'a=sctp-port:5000',
		'a=max-message-size:262144',
		...candLines,
		'a=end-of-candidates',
		''
	];

	return {
		type,
		sdp: lines.join('\r\n')
	};
}

/**
 * Waits until ICE gathering completes or timeoutMs elapses.
 */
export function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 2400): Promise<void> {
	if (pc.iceGatheringState === 'complete') {
		return Promise.resolve();
	}
	return new Promise((resolve) => {
		let done = false;
		const finish = () => {
			if (done) return;
			done = true;
			pc.removeEventListener('icegatheringstatechange', onChange);
			clearTimeout(timer);
			resolve();
		};
		const onChange = () => {
			if (pc.iceGatheringState === 'complete') finish();
		};
		const timer = setTimeout(finish, timeoutMs);
		pc.addEventListener('icegatheringstatechange', onChange);
	});
}
