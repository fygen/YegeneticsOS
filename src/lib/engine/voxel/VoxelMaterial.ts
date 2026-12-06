import * as THREE from 'three';

/**
 * Creates a single-pass GLSL material implementing the 80/15/5 material rule,
 * procedural faux micro-bevel & circuit bump shading, Vertex AO, height+distance fog,
 * system Clock Pulse wave, and vertical Compile Scanline solidification.
 */
export function createVoxelShaderMaterial(translucent: boolean): THREE.ShaderMaterial {
	return new THREE.ShaderMaterial({
		transparent: translucent,
		depthWrite: !translucent,
		side: translucent ? THREE.DoubleSide : THREE.FrontSide,
		uniforms: {
			uTime: { value: 0 },
			uCompileProgress: { value: 1 },
			uFogColor: { value: new THREE.Color(0x01040a) },
			uFogDensity: { value: 0.015 }
		},
		vertexShader: `
			attribute vec3 aColor;
			attribute vec4 aMeta; // x=aoNorm, y=emissive, z=blockId, w=signalNorm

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

			void main() {
				// 1. Vertical Compile Scanline transition (wireframe -> solid)
				vec3 f = abs(fract(vWorldPos + 0.0005) - 0.5);
				vec3 edgeMask = 1.0 - abs(vNormal);
				float edgeDist = max(max(f.x * edgeMask.x, f.y * edgeMask.y), f.z * edgeMask.z);
				float wireFrame = smoothstep(0.44, 0.49, edgeDist);

				if (uCompileProgress < 0.995) {
					float scanY = mix(-18.0, 34.0, uCompileProgress);
					if (vWorldPos.y > scanY) {
						discard;
					}
					if (vWorldPos.y > scanY - 2.4) {
						if (wireFrame < 0.3) discard;
						gl_FragColor = vec4(0.0, 0.95, 1.0, 0.95);
						return;
					}
				}

				float ao = 0.36 + 0.64 * vMeta.x;
				float emissive = vMeta.y;
				float blockId = vMeta.z;
				float sig = vMeta.w;

				// 2. Faux micro-bevel darkening right along block borders
				float bevelDark = 1.0 - smoothstep(0.45, 0.5, edgeDist) * 0.42;

				// 3. Procedural micro-circuit normal-like specular response
				float microGrid = step(0.91, fract(vWorldPos.x * 2.0 + vWorldPos.z * 2.0)) * 0.08;
				vec3 lightDir = normalize(vec3(0.45, 0.85, 0.32));
				float diff = max(0.22, dot(vNormal, lightDir) * 0.55 + 0.45);

				// 4. 80% dark matte / 15% reflective bevel / 5% active neon circuit traces
				float borderGlow = smoothstep(0.465, 0.495, edgeDist) * (0.14 + emissive * 0.72);
				float clockWave = pow(max(0.0, sin((vWorldPos.x + vWorldPos.z) * 0.09 - uTime * 1.6)), 10.0) * 0.14;

				vec3 viewDir = normalize(cameraPosition - vWorldPos);
				float fresnel = pow(1.0 - max(0.0, dot(vNormal, viewDir)), 2.5);

				vec3 litColor = vColor * diff * ao * bevelDark;
				litColor += vColor * (borderGlow + emissive * 0.48 + clockWave + microGrid * (0.3 + sig));

				float alpha = 1.0;
				if (${translucent ? 'true' : 'false'}) {
					// Translucent Dark Glass (id=3) vs glowing liquid Data Fluid (id=6)
					if (abs(blockId - 6.0) < 0.5) {
						float flow = sin(vWorldPos.z * 2.2 - uTime * 4.5 + vWorldPos.x * 0.7) * 0.18 + 0.82;
						litColor = vColor * (0.95 + borderGlow) * flow;
						alpha = 0.78;
					} else {
						litColor = mix(vColor * ao, vec3(0.0, 0.9, 1.0), fresnel * 0.55 + borderGlow * 0.6);
						alpha = clamp(0.32 + fresnel * 0.34 + borderGlow * 0.5, 0.25, 0.82);
					}
				} else {
					// Subtle Fresnel sheen for 15% dark glass/metal feel on edges
					litColor += vec3(0.0, 0.55, 0.75) * fresnel * 0.12;
				}

				// 5. Distance + Cave Height Fog
				float dist = length(cameraPosition - vWorldPos);
				float heightFactor = vWorldPos.y < -1.0 ? clamp((-vWorldPos.y) * 0.04, 0.0, 0.45) : 0.0;
				float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
				fogFactor = clamp(max(fogFactor, heightFactor * 0.72), 0.0, 0.96);

				vec3 finalColor = mix(litColor, uFogColor, fogFactor);
				gl_FragColor = vec4(finalColor, alpha);
			}
		`
	});
}
