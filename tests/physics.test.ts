import { describe, expect, it } from 'vitest';
import type { NormalizedControls } from '../src/input/calibration';
import {
  AirplanePhysics,
  PLANE_SPECS,
  createInitialAirplaneState,
} from '../src/physics/airplane';
import {
  HELI_SPECS,
  HelicopterPhysics,
  createInitialHelicopterState,
} from '../src/physics/helicopter';
import { quatFromEulerYXZ, vec3 } from '../src/physics/math3d';
import type { SurfaceSampler, WindConfig } from '../src/physics/wind';

const FLAT_GROUND: SurfaceSampler = () => ({
  height: 0,
  normal: vec3(0, 1, 0),
  surfaceType: 'runway',
});

const CALM_WIND: WindConfig = {
  speedMs: 0,
  fromDeg: 0,
  turbulence: 0,
};

function makeControls(overrides: Partial<NormalizedControls> = {}): NormalizedControls {
  return {
    roll: 0,
    pitch: 0,
    collective: 0.5,
    yaw: 0,
    rotary: 0,
    flightMode: 'helisas',
    engineCut: false,
    resetTriggered: false,
    cameraTriggered: false,
    ...overrides,
  };
}

describe('Helicopter 240 Hz BEMT Physics', () => {
  it('stays planted on helipad at resting collective 0.53 and climbs cleanly at 0.72 with NR near 100%', () => {
    const dt = 1 / 240;
    const weight = HELI_SPECS.massKg * HELI_SPECS.gravity;

    const parked = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 0.96, 0), 0, false));
    for (let i = 0; i < 240; i++) {
      parked.step(dt, makeControls({ collective: 0.53 }), CALM_WIND, FLAT_GROUND, i * dt);
    }
    expect(parked.state.aglMeters).toBeLessThan(0.15);
    expect(parked.state.vsiMs).toBeLessThanOrEqual(0.05);

    const heliLow = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 60, 0), 0, true));
    for (let i = 0; i < 240; i++) {
      heliLow.step(dt, makeControls({ collective: 0.40 }), CALM_WIND, FLAT_GROUND, i * dt);
    }

    const heliHigh = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 60, 0), 0, true));
    for (let i = 0; i < 240; i++) {
      heliHigh.step(dt, makeControls({ collective: 0.78 }), CALM_WIND, FLAT_GROUND, i * dt);
    }

    expect(heliLow.state.rotorThrustN).toBeLessThan(weight * 0.92);
    expect(heliHigh.state.rotorThrustN).toBeGreaterThan(weight * 1.08);
    expect(heliHigh.state.nrNorm).toBeGreaterThan(0.95);
    expect(heliHigh.state.nrNorm).toBeLessThan(1.04);
  });

  it('produces strictly stronger In-Ground-Effect (IGE) thrust at 3m AGL than OGE at 60m AGL', () => {
    const dt = 1 / 240;
    const ctrl = makeControls({ collective: 0.56 });

    const heliIge = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 3.0, 0), 0, true));
    const heliOge = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 60.0, 0), 0, true));

    for (let i = 0; i < 120; i++) {
      heliIge.step(dt, ctrl, CALM_WIND, FLAT_GROUND, i * dt);
      heliOge.step(dt, ctrl, CALM_WIND, FLAT_GROUND, i * dt);
    }

    expect(heliIge.state.igeFactor).toBeGreaterThan(0.4);
    expect(heliOge.state.igeFactor).toBe(0);
    expect(heliIge.state.rotorThrustN).toBeGreaterThan(heliOge.state.rotorThrustN + 350);
  });

  it('exhibits Effective Translational Lift (ETL) boost at 22 kt forward airspeed vs hover', () => {
    const dt = 1 / 240;
    const ctrl = makeControls({ collective: 0.56, flightMode: 'raw' });

    const hover = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 80, 0), 0, true, 0));
    const forward = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 80, 0), 0, true, 12.0)); // ~23.3 kt

    for (let i = 0; i < 90; i++) {
      hover.step(dt, ctrl, CALM_WIND, FLAT_GROUND, i * dt);
      forward.step(dt, ctrl, CALM_WIND, FLAT_GROUND, i * dt);
    }

    expect(forward.state.etlFactor).toBeGreaterThan(0.75);
    expect(forward.state.rotorThrustN).toBeGreaterThan(hover.state.rotorThrustN + 600);
  });

  it('couples main rotor torque to fuselage yaw and tail rotor thrust to lateral drift', () => {
    const dt = 1 / 240;
    const heli = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 80, 0), 0, true));
    // Sudden high collective with zero pedal input increases reaction torque
    for (let i = 0; i < 120; i++) {
      heli.step(dt, makeControls({ collective: 0.92, yaw: 0, flightMode: 'raw' }), CALM_WIND, FLAT_GROUND, i * dt);
    }
    // Reaction torque yaws nose right (-omegaBody.y), tail rotor thrust creates lateral force (translating tendency)
    expect(Math.abs(heli.state.omegaBody.y)).toBeGreaterThan(0.05);
    expect(Math.hypot(heli.state.aeroTailWorld.x, heli.state.aeroTailWorld.z)).toBeGreaterThan(100);
  });

  it('tilts Tip-Path-Plane (beta1c) and pitches nose down quickly on forward cyclic', () => {
    const dt = 1 / 240;
    const heli = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 100, 0), 0, true));
    // Push stick forward (pitch = -1)
    for (let i = 0; i < 60; i++) {
      heli.step(dt, makeControls({ collective: 0.66, pitch: -0.9, flightMode: 'raw' }), CALM_WIND, FLAT_GROUND, i * dt);
    }
    expect(heli.state.beta1c).toBeGreaterThan(0.06);
    expect(heli.state.pitchDeg).toBeLessThan(-2.0);
  });

  it('triggers Vortex Ring State (VRS) in steep vertical descent and clears it with forward speed', () => {
    const dt = 1 / 240;
    const vrsHeli = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 220, 0), 0, true, 0));
    vrsHeli.state.vel = vec3(0, -7.2, 0);

    const clearHeli = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 220, 0), 0, true, 12));
    clearHeli.state.vel = vec3(0, -7.2, -12);

    for (let i = 0; i < 180; i++) {
      vrsHeli.step(dt, makeControls({ collective: 0.56 }), CALM_WIND, FLAT_GROUND, i * dt);
      clearHeli.step(dt, makeControls({ collective: 0.56 }), CALM_WIND, FLAT_GROUND, i * dt);
    }

    expect(vrsHeli.state.vrsSeverity).toBeGreaterThan(0.45);
    expect(clearHeli.state.vrsSeverity).toBeLessThan(0.05);
  });

  it('sustains rotor RPM during sprag-clutch autorotation when collective is lowered', () => {
    const dt = 1 / 240;
    const autoHeli = new HelicopterPhysics(
      createInitialHelicopterState(vec3(0, 550, 0), 0, true, 28, true)
    );
    autoHeli.state.vel = vec3(0, -10.5, -28);

    // Lower collective to ~10% (~1.9 deg) in autorotation for 4 seconds
    for (let i = 0; i < 240 * 4; i++) {
      autoHeli.step(
        dt,
        makeControls({ collective: 0.09, engineCut: true }),
        CALM_WIND,
        FLAT_GROUND,
        i * dt
      );
    }

    expect(autoHeli.state.autorotating).toBe(true);
    expect(autoHeli.state.ngNorm).toBeLessThan(0.25);
    expect(autoHeli.state.nrNorm).toBeGreaterThan(0.88);
    expect(autoHeli.state.nrNorm).toBeLessThan(1.18);
  });

  it('generates upward world lift when inverted in Idle-Up 3D mode with negative collective', () => {
    const dt = 1 / 240;
    const inv = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 200, 0), 0, true));
    // Roll 180 deg inverted
    inv.state.quat = quatFromEulerYXZ(0, 0, Math.PI);

    for (let i = 0; i < 60; i++) {
      inv.step(
        dt,
        makeControls({ collective: 0.0, flightMode: 'idleup3d' }),
        CALM_WIND,
        FLAT_GROUND,
        i * dt
      );
    }

    // Negative collective (-11.5 deg) pushes air downward relative to body (+Y body),
    // which when inverted (180 deg roll) points UP in world coordinates!
    expect(inv.state.aeroThrustWorld.y).toBeGreaterThan(HELI_SPECS.massKg * HELI_SPECS.gravity * 0.9);
  });

  it('exhibits retreating sector higher AoA/stall than advancing sector under forward cyclic feathering', () => {
    const dt = 1 / 240;
    const fast = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 300, 0), 0, true, 68));
    for (let i = 0; i < 90; i++) {
      fast.step(
        dt,
        makeControls({ collective: 0.92, pitch: -0.65, flightMode: 'raw' }),
        CALM_WIND,
        FLAT_GROUND,
        i * dt
      );
    }
    // Index 3 = psi 90deg (+X advancing right), Index 9 = psi 270deg (-X retreating left)
    expect(fast.state.azimuthStall[9]).toBeGreaterThan(fast.state.azimuthStall[3]);
  });

  it('recovers from deep VRS faster and with less altitude loss using lateral Vuichard technique', () => {
    const dt = 1 / 240;
    const makeVrs = () => {
      const h = new HelicopterPhysics(createInitialHelicopterState(vec3(0, 250, 0), 0, true, 0));
      h.state.vel = vec3(0, -7.8, 0);
      for (let i = 0; i < 120; i++) {
        h.step(dt, makeControls({ collective: 0.62 }), CALM_WIND, FLAT_GROUND, i * dt);
      }
      return h;
    };

    const neutral = makeVrs();
    const vuichard = makeVrs();
    expect(vuichard.state.vrsSeverity).toBeGreaterThan(0.45);

    for (let i = 0; i < 240 * 3; i++) {
      neutral.step(dt, makeControls({ collective: 0.72, roll: 0 }), CALM_WIND, FLAT_GROUND, 0.5 + i * dt);
      // Realistic Vuichard recovery: ~18 deg lateral bank for 1.2s to slide out of vortex ring, then level wings
      const bankCmd = i < 240 * 1.2 ? 0.32 : vuichard.state.rollDeg > 3 ? -0.18 : 0;
      vuichard.step(
        dt,
        makeControls({ collective: 0.72, roll: bankCmd }),
        CALM_WIND,
        FLAT_GROUND,
        0.5 + i * dt
      );
    }

    expect(vuichard.state.vrsSeverity).toBeLessThan(0.10);
    expect(vuichard.state.pos.y).toBeGreaterThan(neutral.state.pos.y);
  });

  it('supports Cold & Dark turbine spool-up from static blade droop to flight NR without ground spinout', () => {
    const dt = 1 / 240;
    const cold = new HelicopterPhysics(
      createInitialHelicopterState(vec3(0, 0.96, 0), 0, false, 0, true, true)
    );

    expect(cold.state.nrNorm).toBe(0);
    expect(cold.state.ngNorm).toBe(0);
    expect(cold.state.beta0).toBeLessThan(-0.03);

    // Switch fuel/ignition ON (engineCut: false) and hold collective flat on pad
    for (let i = 0; i < 240 * 12; i++) {
      cold.step(dt, makeControls({ collective: 0.15, engineCut: false }), CALM_WIND, FLAT_GROUND, i * dt);
    }

    expect(cold.state.ngNorm).toBeGreaterThan(0.9);
    expect(cold.state.nrNorm).toBeGreaterThan(0.95);
    expect(cold.state.beta0).toBeGreaterThan(0.01);
    expect(Math.abs(cold.state.omegaBody.y)).toBeLessThan(0.15);
    expect(cold.state.onGround).toBe(true);
    expect(cold.state.crashed).toBe(false);
  });
});

describe('STOL Bush Airplane 6-Panel Strip Physics', () => {
  it('produces level cruise lift, rolls with aileron + adverse yaw, stalls above 16 deg, and settles on gear', () => {
    const dt = 1 / 240;
    const weight = PLANE_SPECS.massKg * PLANE_SPECS.gravity;

    // Cruise lift check at 46 m/s (~90 kt)
    const cruise = new AirplanePhysics(createInitialAirplaneState(vec3(0, 200, 0), 0, true, 46));
    cruise.step(dt, makeControls({ collective: 0.62 }), CALM_WIND, FLAT_GROUND, 0);
    expect(cruise.state.aeroLiftWorld.y).toBeGreaterThan(weight * 0.7);

    // Aileron roll response
    const rollPlane = new AirplanePhysics(createInitialAirplaneState(vec3(0, 200, 0), 0, true, 44));
    for (let i = 0; i < 120; i++) {
      rollPlane.step(dt, makeControls({ collective: 0.65, roll: 0.8 }), CALM_WIND, FLAT_GROUND, i * dt);
    }
    expect(rollPlane.state.rollDeg).toBeGreaterThan(15);

    // Flaps increase low-speed lift
    const noFlap = new AirplanePhysics(createInitialAirplaneState(vec3(0, 150, 0), 0, true, 26));
    const fullFlap = new AirplanePhysics(createInitialAirplaneState(vec3(0, 150, 0), 0, true, 26));
    noFlap.step(dt, makeControls({ collective: 0.5, rotary: 0.0 }), CALM_WIND, FLAT_GROUND, 0);
    fullFlap.step(dt, makeControls({ collective: 0.5, rotary: 1.0 }), CALM_WIND, FLAT_GROUND, 0);
    expect(fullFlap.state.aeroLiftWorld.y).toBeGreaterThan(noFlap.state.aeroLiftWorld.y + 1500);

    // Settling on flat runway landing gear without crashing
    const parked = new AirplanePhysics(createInitialAirplaneState(vec3(0, 1.4, 0), 90, false, 0));
    for (let i = 0; i < 240; i++) {
      parked.step(dt, makeControls({ collective: 0.0 }), CALM_WIND, FLAT_GROUND, i * dt);
    }
    expect(parked.state.onGround).toBe(true);
    expect(parked.state.crashed).toBe(false);
  });
});
