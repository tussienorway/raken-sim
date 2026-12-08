import * as THREE from 'three';

export interface WeatherPreset {
  id: 'day' | 'sunset' | 'fog' | 'night' | 'storm';
  sunDir: THREE.Vector3;
  zenithColor: THREE.Color;
  horizonColor: THREE.Color;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiIntensity: number;
  fogDensity: number;
  nightFactor: number;
  windSpeedMs: number;
  windFromDeg: number;
  turbulence: number;
}

export const WEATHER_PRESETS: Record<string, WeatherPreset> = {
  day: {
    id: 'day',
    sunDir: new THREE.Vector3(0.55, 0.62, 0.35).normalize(),
    zenithColor: new THREE.Color(0x1a569e),
    horizonColor: new THREE.Color(0x9ed0f2),
    sunColor: new THREE.Color(0xfff6e0),
    sunIntensity: 2.7,
    hemiIntensity: 0.9,
    fogDensity: 0.00014,
    nightFactor: 0,
    windSpeedMs: 3.5,
    windFromDeg: 290,
    turbulence: 0.2,
  },
  sunset: {
    id: 'sunset',
    sunDir: new THREE.Vector3(0.75, 0.14, -0.45).normalize(),
    zenithColor: new THREE.Color(0x1f2d5a),
    horizonColor: new THREE.Color(0xe98957),
    sunColor: new THREE.Color(0xff9b54),
    sunIntensity: 2.3,
    hemiIntensity: 0.6,
    fogDensity: 0.00019,
    nightFactor: 0.2,
    windSpeedMs: 5.5,
    windFromDeg: 260,
    turbulence: 0.35,
  },
  fog: {
    id: 'fog',
    sunDir: new THREE.Vector3(0.35, 0.45, 0.35).normalize(),
    zenithColor: new THREE.Color(0x6b7f91),
    horizonColor: new THREE.Color(0xa6b5c2),
    sunColor: new THREE.Color(0xd9e4ec),
    sunIntensity: 1.25,
    hemiIntensity: 0.85,
    fogDensity: 0.00085,
    nightFactor: 0.1,
    windSpeedMs: 9.0,
    windFromDeg: 310,
    turbulence: 0.6,
  },
  night: {
    id: 'night',
    sunDir: new THREE.Vector3(-0.3, 0.42, -0.5).normalize(),
    zenithColor: new THREE.Color(0x030712),
    horizonColor: new THREE.Color(0x0c1a33),
    sunColor: new THREE.Color(0x7aa4d6),
    sunIntensity: 0.38,
    hemiIntensity: 0.28,
    fogDensity: 0.00024,
    nightFactor: 1.0,
    windSpeedMs: 4.5,
    windFromDeg: 270,
    turbulence: 0.25,
  },
  storm: {
    id: 'storm',
    sunDir: new THREE.Vector3(0.2, 0.35, 0.4).normalize(),
    zenithColor: new THREE.Color(0x3a4a5e),
    horizonColor: new THREE.Color(0x7c8b9b),
    sunColor: new THREE.Color(0xb8c7d9),
    sunIntensity: 0.95,
    hemiIntensity: 0.72,
    fogDensity: 0.0011,
    nightFactor: 0.28,
    windSpeedMs: 9.5,
    windFromDeg: 325,
    turbulence: 0.78,
  },
};

export interface SkyDomeHandle {
  mesh: THREE.Mesh;
  applyPreset: (preset: WeatherPreset) => void;
  update: (cameraPos: THREE.Vector3, timeSec: number) => void;
}

export function createSkyDome(scene: THREE.Scene): SkyDomeHandle {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: WEATHER_PRESETS.day.sunDir.clone() },
    uZenith: { value: WEATHER_PRESETS.day.zenithColor.clone() },
    uHorizon: { value: WEATHER_PRESETS.day.horizonColor.clone() },
    uSunColor: { value: WEATHER_PRESETS.day.sunColor.clone() },
    uNightFactor: { value: 0 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uSunColor;
      uniform float uNightFactor;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      float fbm(vec2 p) {
        float s = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          s += a * noise(p);
          p *= 2.07;
          a *= 0.48;
        }
        return s;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float elev = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uZenith, pow(elev, 0.58));

        // Mie forward scattering & sun disc
        float sunCos = max(0.0, dot(dir, normalize(uSunDir)));
        float mieGlow = pow(sunCos, 10.0) * 0.42 + pow(sunCos, 96.0) * 0.55;
        float sunDisc = smoothstep(0.9992, 0.9997, sunCos) * (1.0 - 0.8 * uNightFactor);
        col += uSunColor * (mieGlow * (1.0 - 0.65 * uNightFactor) + sunDisc * 2.4);

        // High-altitude Nordic cloud layer
        if (dir.y > 0.03) {
          vec2 cloudUv = dir.xz / (dir.y + 0.14) * 1.4 + vec2(uTime * 0.008, uTime * 0.004);
          float c = fbm(cloudUv);
          float cloudAlpha = smoothstep(0.48, 0.80, c) * smoothstep(0.03, 0.25, dir.y) * 0.55;
          vec3 cloudCol = mix(uHorizon * 1.15, vec3(1.0), 0.5) * (1.0 - 0.78 * uNightFactor);
          col = mix(col, cloudCol, cloudAlpha);
        }

        // Subtle starfield at night
        if (uNightFactor > 0.4 && dir.y > 0.08) {
          float s = hash(floor(dir.xz / max(0.1, dir.y) * 280.0));
          if (s > 0.9965) {
            col += vec3(0.85, 0.9, 1.0) * uNightFactor * smoothstep(0.08, 0.35, dir.y);
          }
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(14000, 32, 24), mat);
  mesh.frustumCulled = false;
  scene.add(mesh);

  return {
    mesh,
    applyPreset(preset: WeatherPreset) {
      uniforms.uSunDir.value.copy(preset.sunDir);
      uniforms.uZenith.value.copy(preset.zenithColor);
      uniforms.uHorizon.value.copy(preset.horizonColor);
      uniforms.uSunColor.value.copy(preset.sunColor);
      uniforms.uNightFactor.value = preset.nightFactor;
    },
    update(cameraPos: THREE.Vector3, timeSec: number) {
      mesh.position.copy(cameraPos);
      uniforms.uTime.value = timeSec;
    },
  };
}
