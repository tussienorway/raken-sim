import { describe, expect, it } from 'vitest';
import type { NormalizedControls } from '../src/input/calibration';
import { HelicopterPhysics, createInitialHelicopterState } from '../src/physics/helicopter';
import { vec3 } from '../src/physics/math3d';
import { evaluateWind } from '../src/physics/wind';
import { HELIPADS, sampleWorldSurface } from '../src/world/worldData';

function ctrl(overrides: Partial<NormalizedControls> = {}): NormalizedControls {
  return {
    roll: 0,
    pitch: 0,
    collective: 0.56,
    yaw: 0,
    rotary: 0,
    flightMode: 'helisas',
    engineCut: false,
    resetTriggered: false,
    cameraTriggered: false,
    ...overrides,
  };
}

describe('World Colliders, Moving Offshore Rig, Orographic Wind & Edge Aerodynamics', () => {
  it('models moving offshore oil rig helideck height/velocity and supports stable skid landing', () => {
    const rig = HELIPADS.find((p) => p.id === 'RIG')!;
    const s0 = sampleWorldSurface(rig.x, rig.z, 0.0);
    const s1 = sampleWorldSurface(rig.x, rig.z, 1.8);
    expect(s0.surfaceType).toBe('rig');
    expect(s0.height).not.toBeCloseTo(s1.height, 2);

    const heli = new HelicopterPhysics(
      createInitialHelicopterState(vec3(rig.x, s0.height + 1.0, rig.z), 0, false)
    );
    const dt = 1 / 240;
    for (let i = 0; i < 240; i++) {
      heli.step(dt, ctrl({ collective: 0.1 }), { speedMs: 4, fromDeg: 270, turbulence: 0.1 }, sampleWorldSurface, i * dt);
    }
    expect(heli.state.onGround).toBe(true);
    expect(heli.state.crashed).toBe(false);
    expect(heli.state.platformId).toBe('RIG');
  });

  it('produces terrain-following orographic updraft/downdraft on alpine slopes', () => {
    const alp = HELIPADS.find((p) => p.id === 'ALPINE')!;
    // Sample slope slightly west of alpine peak with wind from west (270 deg -> blowing East +X)
    const windSlope = evaluateWind(
      vec3(alp.x - 120, 660, alp.z),
      1.0,
      { speedMs: 12, fromDeg: 270, turbulence: 0 },
      sampleWorldSurface
    );
    expect(Math.abs(windSlope.y)).toBeGreaterThan(0.5);
  });

  it('exhibits retreating blade stall warning and LTE sensitivity under edge conditions', () => {
    const dt = 1 / 240;
    // Extreme high speed + high collective triggers retreating sector high AoA / stall
    const fastHeli = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 300, 0), 0, true, 78));
    for (let i = 0; i < 90; i++) {
      fastHeli.step(dt, ctrl({ collective: 0.96, pitch: -0.4, flightMode: 'raw' }), { speedMs: 0, fromDeg: 0, turbulence: 0 }, sampleWorldSurface, i * dt);
    }
    expect(fastHeli.state.retreatingStallSeverity).toBeGreaterThan(0.05);

    // Quartering wind at low hover triggers LTE severity
    const lteHeli = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 40, 0), 0, true, 0));
    lteHeli.step(dt, ctrl({ collective: 0.6 }), { speedMs: 12, fromDeg: 270, turbulence: 0 }, sampleWorldSurface, 0);
    expect(lteHeli.state.lteSeverity).toBeGreaterThan(0.2);
  });
});
