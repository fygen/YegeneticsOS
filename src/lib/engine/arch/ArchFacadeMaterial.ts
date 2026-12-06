import * as THREE from 'three';

/**
 * Creates a custom GLSL Smoked-Glass & Brushed Obsidian Skyscraper Facade material:
 * - Strong Fresnel specular sky reflection on smoked obsidian glass panels
 * - 4.0m recessed architectural floor bays & 3.0m vertical structural mullions
 * - Razor-thin illuminated ice-cyan or molten amber floor-trim hairline slits
 * - Misty #050e1c horizon atmospheric fog blending
 */
export function createArchFacadeMaterial(accentHex = '#00d8ff', isAmber = false): THREE.ShaderMaterial {
	return new THREE.ShaderMaterial({
		uniforms: {
			uTime: { value: 0 },
			uAccent: { value: new THREE.Color(accentHex) },
			uIsAmber: { value: isAmber ? 1.0 : 0.0 },
			uFogColor: { value: new THREE.Color(0x050e1c) },
			uFogDensity: { value: 0.0046 }
		},
		vertexShader: `
			varying vec3 vWorldPos;
			varying vec3 vNormal;

			void main() {
				vec4 wp = modelMatrix * vec4(position, 1.0);
				vWorldPos = wp.xyz;
				vNormal = normalize(mat3(modelMatrix) * normal);
				gl_Position = projectionMatrix * viewMatrix * wp;
			}
		`,
		fragmentShader: `
			precision highp float;

			uniform float uTime;
			uniform vec3 uAccent;
			uniform float uIsAmber;
			uniform vec3 uFogColor;
			uniform float uFogDensity;

			varying vec3 vWorldPos;
			varying vec3 vNormal;

			float cellHash(vec2 p) {
				return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
			}

			void main() {
				vec3 lightDir = normalize(vec3(-0.4, 0.82, -0.45));
				float ndl = max(0.2, dot(vNormal, lightDir) * 0.55 + 0.45);
				vec3 viewDir = normalize(cameraPosition - vWorldPos);
				float fresnel = pow(1.0 - max(0.0, dot(vNormal, viewDir)), 2.5);

				// Smoked obsidian glass base + slate reflection sheen
				vec3 smokedGlass = vec3(0.022, 0.04, 0.072) * ndl + vec3(0.14, 0.42, 0.68) * fresnel * 0.88;

				float isSideWall = 1.0 - smoothstep(0.65, 0.92, abs(vNormal.y));
				if (isSideWall > 0.1) {
					float horiz = abs(vNormal.x) > abs(vNormal.z) ? vWorldPos.z : vWorldPos.x;

					// 4.0m architectural floor slabs & 3.0m vertical mullions
					float floorIdx = floor(vWorldPos.y / 4.0);
					float bayIdx = floor(horiz / 3.0);
					float fFrac = fract(vWorldPos.y / 4.0);
					float bFrac = fract(horiz / 3.0);

					float spandrelBeam = 1.0 - smoothstep(0.08, 0.16, fFrac);
					float mullion = smoothstep(0.45, 0.495, abs(bFrac - 0.5));
					float frameDark = mix(1.0, 0.36, max(spandrelBeam, mullion));
					smokedGlass *= frameDark;

					// Subtle interior office illumination on scattered smoked bays
					float bayVal = cellHash(vec2(bayIdx, floorIdx + floor(vWorldPos.x * 0.07)));
					float bayMask = (1.0 - spandrelBeam) * (1.0 - mullion);
					if (bayVal > 0.78) {
						smokedGlass += uAccent * bayMask * (0.06 + (bayVal - 0.78) * 0.42);
					}

					// Razor-sharp horizontal luminous floor hairline every 3rd story
					float modStory = mod(floorIdx, 3.0);
					float hairline = smoothstep(0.05, 0.0, abs(fFrac - 0.04));
					if (modStory < 0.5) {
						smokedGlass += mix(vec3(0.84, 0.98, 1.0), uAccent, 0.65) * hairline * 0.78;
					}

					// Subtle architectural crown beacon pulse near high elevations
					if (vWorldPos.y > 42.0) {
						float rimPulse = 0.75 + 0.25 * sin(uTime * 1.8 + floorIdx);
						smokedGlass += uAccent * fresnel * 0.25 * rimPulse;
					}
				} else {
					// Rooftop smoked glass & subtle 4m tile grid
					vec2 tile = abs(fract(vWorldPos.xz * 0.25) - 0.5);
					float seam = smoothstep(0.47, 0.495, max(tile.x, tile.y));
					smokedGlass += uAccent * seam * 0.28;
				}

				float dist = length(cameraPosition - vWorldPos);
				float fogFactor = clamp(1.0 - exp(-pow(dist * uFogDensity, 2.0)), 0.0, 0.94);
				gl_FragColor = vec4(mix(smokedGlass, uFogColor, fogFactor), 1.0);
			}
		`
	});
}

/**
 * Iconic Backlit Frosted Ice-White-Cyan Glass material for skyscraper lobbies,
 * Outlands Glass Safehouse floors, and translucent structural decks.
 */
export function createBacklitGlassMaterial(tintHex = '#d8fbff'): THREE.ShaderMaterial {
	return new THREE.ShaderMaterial({
		transparent: true,
		uniforms: {
			uTint: { value: new THREE.Color(tintHex) },
			uFogColor: { value: new THREE.Color(0x050e1c) },
			uFogDensity: { value: 0.0046 }
		},
		vertexShader: `
			varying vec3 vWorldPos;
			varying vec3 vNormal;

			void main() {
				vec4 wp = modelMatrix * vec4(position, 1.0);
				vWorldPos = wp.xyz;
				vNormal = normalize(mat3(modelMatrix) * normal);
				gl_Position = projectionMatrix * viewMatrix * wp;
			}
		`,
		fragmentShader: `
			precision highp float;

			uniform vec3 uTint;
			uniform vec3 uFogColor;
			uniform float uFogDensity;

			varying vec3 vWorldPos;
			varying vec3 vNormal;

			void main() {
				vec3 viewDir = normalize(cameraPosition - vWorldPos);
				float fresnel = pow(1.0 - max(0.0, dot(vNormal, viewDir)), 2.2);

				vec2 gridUV = abs(fract(vWorldPos.xz * 0.5) - 0.5);
				float joint = smoothstep(0.46, 0.495, max(gridUV.x, gridUV.y));

				// Luminous frosted backlit diffuser core + crisp architectural tile borders
				vec3 glow = mix(uTint * 0.72, vec3(0.06, 0.22, 0.34), joint * 0.75);
				glow += vec3(0.85, 0.99, 1.0) * fresnel * 0.35;

				float dist = length(cameraPosition - vWorldPos);
				float fogFactor = clamp(1.0 - exp(-pow(dist * uFogDensity, 2.0)), 0.0, 0.92);
				gl_FragColor = vec4(mix(glow, uFogColor, fogFactor), 0.86);
			}
		`
	});
}
