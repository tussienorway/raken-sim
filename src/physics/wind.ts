import { clamp, vec3, type Vec3 } from './math3d';

export interface WindConfig {
  /** Base horizontal wind speed in m/s */
  speedMs: number;
  /** Direction wind is blowing FROM in degrees (0 = North/-Z, 90 = East/+X) */
  fromDeg: number;
  /** Turbulence / gust intensity 0..1 */
  turbulence: number;
}

export interface SurfaceSample {
  height: number;
  normal: Vec3;
  surfaceType: 'water' | 'runway' | 'helipad' | 'rig' | 'terrain' | 'snow';
  platformVelocity?: Vec3;
  platformId?: string;
}

export type SurfaceSampler = (x: number, z: number, timeSec: number) => SurfaceSample;

/**
 * Evaluates 3D atmospheric wind at (x, y, z, time), combining steady boundary-layer wind,
 * continuous multi-harmonic Dryden gusts, and terrain-following orographic slope lift.
 */
export function evaluateWind(
  pos: Vec3,
  timeSec: number,
  cfg: WindConfig,
  sampleSurface?: SurfaceSampler
): Vec3 {
  if (cfg.speedMs <= 0.01 && cfg.turbulence <= 0.01) {
    return vec3(0, 0, 0);
  }

  // Wind FROM fromDeg blows TOWARD (fromDeg + 180)
  const rad = ((cfg.fromDeg + 180) * Math.PI) / 180;
  const dirX = Math.sin(rad);
  const dirZ = -Math.cos(rad);

  const surface = sampleSurface ? sampleSurface(pos.x, pos.z, timeSec) : { height: 0, normal: vec3(0, 1, 0), surfaceType: 'terrain' as const };
  const agl = Math.max(0, pos.y - surface.height);

  // Logarithmic boundary layer attenuation near ground
  const blFactor = clamp(0.45 + 0.55 * Math.log1p(agl * 0.15) / Math.log1p(50 * 0.15), 0.35, 1.15);
  let wx = dirX * cfg.speedMs * blFactor;
  let wz = dirZ * cfg.speedMs * blFactor;
  let wy = 0;

  // Orographic ridge lift: flow forced upward/downward along terrain slope
  if (sampleSurface && surface.surfaceType !== 'water') {
    const nx = surface.normal.x;
    const ny = Math.max(0.25, surface.normal.y);
    const nz = surface.normal.z;
    // Terrain height gradient dh/dx = -nx/ny, dh/dz = -nz/ny
    const slopeVert = (wx * (-nx / ny) + wz * (-nz / ny)) * 0.72;
    const heightAtten = Math.exp(-agl / 140);
    wy += clamp(slopeVert, -8, 8) * heightAtten;
  }

  // Continuous deterministic Dryden-inspired multi-sine turbulence
  if (cfg.turbulence > 0.001) {
    const amp = (0.4 + cfg.speedMs * 0.28) * cfg.turbulence;
    const px = pos.x * 0.023 + timeSec * 0.71;
    const py = pos.y * 0.031 + timeSec * 0.53;
    const pz = pos.z * 0.019 + timeSec * 0.67;
    wx += amp * (0.55 * Math.sin(px + pz) + 0.30 * Math.cos(2.3 * px - 1.7 * py) + 0.15 * Math.sin(4.1 * pz));
    wz += amp * (0.55 * Math.cos(pz - px) + 0.30 * Math.sin(2.1 * pz + 1.5 * py) + 0.15 * Math.cos(3.7 * px));
    wy += amp * 0.55 * (0.6 * Math.sin(1.9 * px + 1.4 * pz + timeSec * 1.1) + 0.4 * Math.cos(3.2 * py));
  }

  return vec3(wx, wy, wz);
}
