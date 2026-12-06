import * as THREE from 'three';

/**
 * Single-pass Neo-Noir Digital Metropolis & Obsidian Outlands GLSL Shader:
 * - Strict ice-white/cyan (#d6fbff / #00d8ff) + surgical amber (#ff7b00) palette
 * - Wet mirror-obsidian avenues reflecting skyscraper vertical light streaks
 * - Sharp sculpted obsidian mountain facets in the Outlands
 * - Sub-grid parallax frosted-glass skylights & flowing data canyons
 * - Deep storm-slate #050e1c horizon mist fog
 */
export function createArchTerrainMaterial(): THREE.ShaderMaterial {
	return new THREE.ShaderMaterial({
		side: THREE.FrontSide,
		uniforms: {
			uTime: { value: 0 },
			uCompileProgress: { value: 1 },
			uFogColor: { value: new THREE.Color(0x050e1c) },
			uFogDensity: { value: 0.0046 }
		},
		vertexShader: `
			attribute vec3 aColor;
			attribute vec4 aMeta; // x=roadWeight, y=glassWeight, z=trenchWeight, w=subnetId

			varying vec3 vWorldPos;
			varying vec3 vNormal;
			varying vec3 vColor;
			varying vec4 vMeta;

			void main() {
				vec4 wp = modelMatrix * vec4(position, 1.0);
				vWorldPos = wp.xyz;
				vNormal = normalize(mat3(modelMatrix) * normal);
				vColor = aColor;
				vMeta = aMeta;
				gl_Position = projectionMatrix * viewMatrix * wp;
			}
		`,
		fragmentShader: `
			precision highp float;

			uniform float uTime;
			uniform float uCompileProgress;
			uniform vec3 uFogColor;
			uniform float uFogDensity;

			varying vec3 vWorldPos;
			varying vec3 vNormal;
			varying vec3 vColor;
			varying vec4 vMeta;

			float ridgeNoise(vec2 p) {
				return abs(sin(p.x * 0.41 + sin(p.y * 0.37)) * cos(p.y * 0.43));
			}

			void main() {
				float roadW = vMeta.x;
				float glassW = vMeta.y;
				float trenchW = vMeta.z;
				float subnetId = vMeta.w;

				// Large 8m architectural stone/obsidian joint seams
				vec2 macroCell = abs(fract(vWorldPos.xz * 0.125) - 0.5);
				float macroEdge = max(macroCell.x, macroCell.y);
				float seamGroove = 1.0 - smoothstep(0.478, 0.496, macroEdge) * 0.5;

				// Graceful compile scanline emergence
				if (uCompileProgress < 0.995) {
					float scanY = mix(-14.0, 26.0, uCompileProgress);
					if (vWorldPos.y > scanY) {
						float contour = smoothstep(0.46, 0.495, macroEdge);
						if (contour < 0.25) discard;
						gl_FragColor = vec4(0.75, 0.95, 1.0, 0.9);
						return;
					}
				}

				// Strict cinema color discipline: Ice-White / Electric Cyan + Surgical Molten Amber
				vec3 iceCyan = vec3(0.0, 0.85, 1.0);
				vec3 iceWhite = vec3(0.84, 0.98, 1.0);
				vec3 moltenAmber = vec3(1.0, 0.48, 0.0);
				vec3 accent = iceCyan;
				if (abs(subnetId - 1.0) < 0.4) {
					accent = mix(iceCyan, moltenAmber, 0.35);
				} else if (abs(subnetId - 2.0) < 0.4) {
					accent = moltenAmber; // Obsidian Outlands surgical amber accents
				} else if (abs(subnetId - 3.0) < 0.4) {
					accent = vec3(0.55, 0.92, 1.0); // Sub-grid cool ice blue
				}

				// Sharpened basalt normals in Outlands cliffs without WebGL1 extension dependency
				vec3 n = normalize(vNormal);
				if (abs(subnetId - 2.0) < 0.4) {
					float facet = ridgeNoise(vWorldPos.xz * 0.55);
					n = normalize(vec3(n.x * (0.7 + facet * 0.8), n.y, n.z * (0.7 + facet * 0.8)));
				}

				vec3 lightDir = normalize(vec3(-0.42, 0.84, -0.38));
				float ndl = max(0.22, dot(n, lightDir) * 0.58 + 0.42);
				vec3 viewDir = normalize(cameraPosition - vWorldPos);
				float fresnel = pow(1.0 - max(0.0, dot(n, viewDir)), 2.6);

				// Dark reflective obsidian/basalt base (80%)
				vec3 obsidian = vec3(0.018, 0.032, 0.056) * ndl * seamGroove;
				vec3 lit = obsidian + mix(iceCyan, accent, 0.5) * fresnel * 0.26;

				// Fluted architectural monolith ribs & datum hairlines on steep slopes
				float slopeMask = clamp((0.86 - abs(n.y)) * 3.4, 0.0, 1.0);
				float verticalFlute = smoothstep(0.38, 0.5, abs(fract((vWorldPos.x + vWorldPos.z) * 0.3) - 0.5));
				float datumBand = smoothstep(0.475, 0.495, abs(fract(vWorldPos.y * 0.25) - 0.5));
				lit += accent * slopeMask * (verticalFlute * 0.1 + datumBand * 0.38);

				// Wet Mirror-Obsidian Boulevard reflections & crisp ice-white curb strips
				if (roadW > 0.06) {
					float curbMask = smoothstep(0.28, 0.08, roadW);
					float centerHairline = smoothstep(0.92, 0.99, roadW);

					// Anisotropic wet reflection streaks echoing overhead skyscrapers
					vec2 reflCoord = vWorldPos.xz * 0.22 - viewDir.xz * 3.2;
					float skyReflA = pow(max(0.0, sin(reflCoord.x * 2.1 + cos(reflCoord.y * 1.4))), 6.0);
					float skyReflB = pow(max(0.0, cos(reflCoord.y * 2.6 - sin(reflCoord.x * 1.2))), 7.0);
					vec3 mirrorSheen = vec3(0.008, 0.014, 0.024) + iceCyan * skyReflA * 0.22 + moltenAmber * skyReflB * 0.11;

					lit = mix(lit, mirrorSheen, clamp(roadW * 1.15, 0.0, 0.92));
					lit += iceWhite * (curbMask * 0.55 + centerHairline * 0.34);
				}

				// Frosted Translucent Sub-Grid Skylight Corridors
				if (glassW > 0.15) {
					vec2 paraUV = vWorldPos.xz - viewDir.xz * 2.6;
					float subTraceA = smoothstep(0.46, 0.495, abs(fract(paraUV.x * 0.35) - 0.5));
					float subTraceB = smoothstep(0.46, 0.495, abs(fract(paraUV.y * 0.35) - 0.5));
					float flowPulse = 0.6 + 0.4 * sin(paraUV.x * 0.45 - uTime * 2.2);
					vec3 subGridGlow = mix(iceWhite, iceCyan, 0.55) * max(subTraceA, subTraceB) * flowPulse * 0.68;
					lit = mix(lit, vec3(0.015, 0.042, 0.078) + subGridGlow + iceWhite * fresnel * 0.38, glassW * 0.8);
				}

				// Glowing Data Canyon trenches & underground stream channels
				if (trenchW > 0.2) {
					float stream = 0.65 + 0.35 * sin(vWorldPos.x * 0.6 + vWorldPos.z * 0.4 - uTime * 3.2);
					lit = mix(lit, accent * (0.45 + stream * 0.55), trenchW * 0.78);
				}

				// Subtle travelling horizontal system pulse
				float pulse = pow(max(0.0, sin((vWorldPos.x - vWorldPos.z) * 0.032 - uTime * 1.1)), 16.0);
				lit += iceCyan * pulse * 0.16;

				// Deep atmospheric horizon & subterranean fog (#050e1c)
				float dist = length(cameraPosition - vWorldPos);
				float depthFog = vWorldPos.y < -1.5 ? clamp((-vWorldPos.y - 1.5) * 0.04, 0.0, 0.42) : 0.0;
				float fogFactor = clamp(max(1.0 - exp(-pow(dist * uFogDensity, 2.0)), depthFog), 0.0, 0.94);

				gl_FragColor = vec4(mix(lit, uFogColor, fogFactor), 1.0);
			}
		`
	});
}
