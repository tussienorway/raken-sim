import * as THREE from 'three';
import type { WeatherPreset } from './skyShader';

export interface WaterShaderHandle {
  update: (
    timeSec: number,
    rotorWorldPos: THREE.Vector3,
    rotorThrustN: number,
    aglMeters: number,
    preset: WeatherPreset
  ) => void;
}

/**
 * Replaces the basic water material on waterMesh with a custom GLSL ocean shader featuring
 * multi-wave Gerstner ripples, Fresnel sky reflection, sun specular path, and live
 * circular helicopter rotor downwash disturbance & spray ring!
 */
export function upgradeWaterWithShader(waterMesh: THREE.Mesh): WaterShaderHandle {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.55, 0.62, 0.35).normalize() },
    uSunColor: { value: new THREE.Color(0xfff6e0) },
    uSkyHorizon: { value: new THREE.Color(0x9ed0f2) },
    uSkyZenith: { value: new THREE.Color(0x1a569e) },
    uFogColor: { value: new THREE.Color(0x9ed0f2) },
    uFogDensity: { value: 0.00014 },
    uNightFactor: { value: 0 },
    uRotorPos: { value: new THREE.Vector3(0, 100, 0) },
    uRotorWashStrength: { value: 0 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyZenith;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uNightFactor;
      uniform vec3 uRotorPos;
      uniform float uRotorWashStrength;
      varying vec3 vWorldPos;

      void main() {
        vec2 p = vWorldPos.xz;

        // Multi-directional fjord swell + capillary waves
        float w1 = sin(p.x * 0.14 + uTime * 1.4 + p.y * 0.08);
        float w2 = cos(p.x * -0.09 + p.y * 0.19 - uTime * 1.9);
        float w3 = sin((p.x + p.y) * 0.45 + uTime * 3.1) * 0.35;

        float dx = 0.018 * cos(p.x * 0.14 + uTime * 1.4 + p.y * 0.08) + 0.012 * cos((p.x + p.y) * 0.45 + uTime * 3.1);
        float dz = 0.016 * sin(p.x * -0.09 + p.y * 0.19 - uTime * 1.9) + 0.012 * cos((p.x + p.y) * 0.45 + uTime * 3.1);

        // Live Helicopter Rotor Downwash Ripple Ring on Water
        float dRotor = length(p - uRotorPos.xz);
        float washFoam = 0.0;
        if (uRotorWashStrength > 0.01 && dRotor < 36.0) {
          float radialWave = sin(dRotor * 2.4 - uTime * 18.0);
          float ringMask = exp(-pow((dRotor - 6.5) / 8.0, 2.0)) * uRotorWashStrength;
          vec2 radDir = normalize(p - uRotorPos.xz + vec2(0.001));
          dx += radDir.x * radialWave * ringMask * 0.25;
          dz += radDir.y * radialWave * ringMask * 0.25;
          washFoam = smoothstep(0.15, 0.9, radialWave * 0.5 + 0.5) * ringMask * 0.72;
        }

        float dist = length(cameraPosition - vWorldPos);
        float waveAtten = 1.0 - smoothstep(140.0, 1800.0, dist);
        vec3 N = normalize(vec3(-dx * waveAtten, 1.0, -dz * waveAtten));
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 R = reflect(-V, N);

        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
        fresnel = clamp(0.12 + 0.88 * fresnel, 0.0, 1.0);

        vec3 deepWater = mix(vec3(0.02, 0.13, 0.21), vec3(0.01, 0.04, 0.09), uNightFactor);
        vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, clamp(R.y, 0.0, 1.0));

        vec3 L = normalize(uSunDir);
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 180.0) * (1.1 - 0.8 * uNightFactor);

        vec3 col = mix(deepWater, skyRefl, fresnel) + uSunColor * spec;
        // Wave crest shimmer + rotor spray whitewater
        float crest = smoothstep(1.25, 1.78, w1 + w2 + w3) * 0.10 * waveAtten;
        col = mix(col, vec3(0.86, 0.94, 0.99), clamp(washFoam + crest, 0.0, 0.85));

        // Exponential distance fog matching sky horizon
        float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, 0.93);
      }
    `,
  });

  waterMesh.material = mat;

  return {
    update(timeSec, rotorWorldPos, rotorThrustN, aglMeters, preset) {
      uniforms.uTime.value = timeSec;
      uniforms.uSunDir.value.copy(preset.sunDir);
      uniforms.uSunColor.value.copy(preset.sunColor);
      uniforms.uSkyHorizon.value.copy(preset.horizonColor);
      uniforms.uSkyZenith.value.copy(preset.zenithColor);
      uniforms.uFogColor.value.copy(preset.horizonColor);
      uniforms.uFogDensity.value = preset.fogDensity;
      uniforms.uNightFactor.value = preset.nightFactor;
      uniforms.uRotorPos.value.copy(rotorWorldPos);

      const overWaterWash =
        rotorWorldPos.y < 38 && rotorWorldPos.y > 0.5 && aglMeters < 38
          ? THREE.MathUtils.clamp((1 - rotorWorldPos.y / 38) * (rotorThrustN / 16000), 0, 1.2)
          : 0;
      uniforms.uRotorWashStrength.value = overWaterWash;
    },
  };
}
