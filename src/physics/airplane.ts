import type { NormalizedControls } from '../input/calibration';
import { sampleAtmosphere } from './atmosphere';
import {
  add3,
  clamp,
  cross3,
  dot3,
  eulerFromQuat,
  lerp,
  quatFromEulerYXZ,
  quatIntegrateBodyOmega,
  quatInvRotateVec,
  quatRotateVec,
  scale3,
  sub3,
  vec3,
  type Quat,
  type Vec3,
} from './math3d';
import { evaluateWind, type SurfaceSampler, type WindConfig } from './wind';

export interface AirplaneState {
  pos: Vec3;
  vel: Vec3;
  quat: Quat;
  omegaBody: Vec3;

  throttle: number;
  propRpm: number;
  propThrustN: number;
  flapsNorm: number; // 0..1 (rotary knob)
  aoaDeg: number;
  betaDeg: number;
  iasMs: number;
  tasMs: number;
  groundSpeedMs: number;
  vsiMs: number;
  aglMeters: number;
  aslMeters: number;
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
  gLoad: number;
  lateralG: number;

  stallSeverity: number;
  igeFactor: number;
  onGround: boolean;
  crashed: boolean;
  crashReason: string;
  gearCompression: [number, number, number];
  aeroLiftWorld: Vec3;
  aeroDragWorld: Vec3;
  aeroThrustWorld: Vec3;
  windWorld: Vec3;
}

export const PLANE_SPECS = {
  massKg: 1150,
  inertiaBody: { x: 1850, y: 2700, z: 1280 },
  wingArea: 16.8,
  wingSpan: 11.2,
  chord: 1.5,
  maxThrustN: 7200, // STOL Turboprop Bush Plane (~480 shp PT6A class)
  gravity: 9.80665,
} as const;

interface WingPanel {
  name: string;
  posBody: Vec3;
  area: number;
  spanArmX: number;
  aileronSign: number;
  flapWeight: number;
  dihedralRad: number;
}

const WING_PANELS: WingPanel[] = [
  { name: 'L_Inner', posBody: vec3(-1.85, 0.78, 0.05), area: 4.3, spanArmX: -1.85, aileronSign: 0, flapWeight: 1, dihedralRad: 0.035 },
  { name: 'R_Inner', posBody: vec3(1.85, 0.78, 0.05), area: 4.3, spanArmX: 1.85, aileronSign: 0, flapWeight: 1, dihedralRad: 0.035 },
  { name: 'L_Outer', posBody: vec3(-4.2, 0.86, 0.08), area: 4.1, spanArmX: -4.2, aileronSign: 1, flapWeight: 0, dihedralRad: 0.035 },
  { name: 'R_Outer', posBody: vec3(4.2, 0.86, 0.08), area: 4.1, spanArmX: 4.2, aileronSign: -1, flapWeight: 0, dihedralRad: 0.035 },
];

function wingPolar(alphaRad: number, flapNorm: number, aileronDeflRad: number): { cl: number; cd: number } {
  const zeroLiftRad = (-4.5 * Math.PI) / 180 - flapNorm * 0.16 - aileronDeflRad * 0.42;
  const effAlpha = alphaRad - zeroLiftRad;
  const stallRad = (16.5 * Math.PI) / 180 - flapNorm * 0.03;
  const aAbs = Math.abs(effAlpha);

  let cl: number;
  let cd: number;
  if (aAbs <= stallRad) {
    cl = 5.45 * effAlpha;
    cd = 0.022 + flapNorm * 0.045 + (cl * cl) / (Math.PI * 7.4 * 0.84);
  } else {
    const over = clamp((aAbs - stallRad) / 0.35, 0, 1);
    const peakCl = 5.45 * stallRad;
    cl = Math.sign(effAlpha) * lerp(peakCl, 0.85, over);
    cd = 0.12 + flapNorm * 0.05 + 1.45 * Math.sin(effAlpha) * Math.sin(effAlpha);
  }
  return { cl, cd };
}

export function createInitialAirplaneState(
  pos = vec3(0, 1.38, 0),
  headingDeg = 90,
  startAirborne = false,
  forwardSpeedMs = 0
): AirplaneState {
  // Right-handed +Y up: +90 deg compass heading (East +X) is -90 deg rotation around +Y
  const quat = quatFromEulerYXZ((-headingDeg * Math.PI) / 180, startAirborne ? 0.02 : 0.08, 0);
  const vel = forwardSpeedMs > 0 ? quatRotateVec(quat, vec3(0, 0, -forwardSpeedMs)) : vec3(0, 0, 0);
  return {
    pos: { ...pos },
    vel,
    quat,
    omegaBody: vec3(0, 0, 0),
    throttle: startAirborne ? 0.62 : 0.0,
    propRpm: startAirborne ? 2400 : 750,
    propThrustN: startAirborne ? 1900 : 120,
    flapsNorm: 0,
    aoaDeg: startAirborne ? 2.5 : 4.5,
    betaDeg: 0,
    iasMs: forwardSpeedMs,
    tasMs: forwardSpeedMs,
    groundSpeedMs: forwardSpeedMs,
    vsiMs: 0,
    aglMeters: Math.max(0, pos.y - 1.35),
    aslMeters: pos.y,
    headingDeg,
    pitchDeg: 0,
    rollDeg: 0,
    gLoad: 1,
    lateralG: 0,
    stallSeverity: 0,
    igeFactor: startAirborne ? 0 : 1,
    onGround: !startAirborne,
    crashed: false,
    crashReason: '',
    gearCompression: [0, 0, 0],
    aeroLiftWorld: vec3(0, PLANE_SPECS.massKg * PLANE_SPECS.gravity, 0),
    aeroDragWorld: vec3(0, 0, 0),
    aeroThrustWorld: vec3(0, 0, 0),
    windWorld: vec3(0, 0, 0),
  };
}

export class AirplanePhysics {
  public state: AirplaneState;

  constructor(initial?: AirplaneState) {
    this.state = initial ?? createInitialAirplaneState();
  }

  public reset(next: AirplaneState): void {
    this.state = next;
  }

  public step(
    dt: number,
    controls: NormalizedControls,
    windCfg: WindConfig,
    sampleSurface: SurfaceSampler,
    simTimeSec: number
  ): AirplaneState {
    const s = this.state;
    if (s.crashed) return s;

    const atmo = sampleAtmosphere(s.pos.y);
    const rho = atmo.densityKgM3;
    const windWorld = evaluateWind(s.pos, simTimeSec, windCfg, sampleSurface);
    s.windWorld = windWorld;

    const surf = sampleSurface(s.pos.x, s.pos.z, simTimeSec);
    const agl = Math.max(0, s.pos.y - 1.35 - surf.height);
    s.aglMeters = agl;
    s.aslMeters = s.pos.y;

    const vAirWorld = sub3(s.vel, windWorld);
    const vAirBody = quatInvRotateVec(s.quat, vAirWorld);
    const tas = Math.hypot(vAirBody.x, vAirBody.y, vAirBody.z);
    s.tasMs = tas;
    s.iasMs = tas * Math.sqrt(rho / 1.225);
    s.groundSpeedMs = Math.hypot(s.vel.x, s.vel.z);
    s.vsiMs = s.vel.y;

    const euler = eulerFromQuat(s.quat);
    s.headingDeg = ((euler.heading * 180) / Math.PI + 360) % 360;
    s.pitchDeg = (euler.pitch * 180) / Math.PI;
    s.rollDeg = (euler.roll * 180) / Math.PI;

    // Ground Effect for fixed wing (reduces induced drag within 1 wingspan)
    s.igeFactor = agl < PLANE_SPECS.wingSpan ? clamp(1 - agl / PLANE_SPECS.wingSpan, 0, 1) : 0;

    // Propeller thrust & propwash
    const throttleCmd = controls.engineCut ? 0 : clamp(controls.collective, 0, 1);
    s.throttle = lerp(s.throttle, throttleCmd, Math.min(1, dt * 4));
    s.propRpm = lerp(s.propRpm, 700 + s.throttle * 1950, Math.min(1, dt * 3.5));

    const fwdAir = -vAirBody.z;
    // Static thrust drops slightly as airspeed climbs
    const speedDrop = clamp(1 - Math.max(0, fwdAir) / 145, 0.35, 1.0);
    const propThrust = PLANE_SPECS.maxThrustN * s.throttle * (rho / 1.225) * speedDrop - Math.max(0, fwdAir) * 6.5 * (1 - s.throttle);
    s.propThrustN = propThrust;
    const propWashMs = 18 * Math.sqrt(Math.max(0, s.throttle));

    s.flapsNorm = clamp(controls.rotary, 0, 1);

    // Control surfaces
    const aileronCmd = controls.roll; // + = roll right (left wing down aileron, right wing up aileron)
    const elevatorCmd = controls.pitch; // + = pull back (nose up)
    const rudderCmd = controls.yaw; // + = right rudder (nose right)

    let totalForceBody = vec3(0, 0, -propThrust);
    let totalTorqueBody = vec3(0, 0, -propThrust * 0.08); // Propeller roll torque

    let maxStall = 0;
    let totalLiftBody = vec3(0, 0, 0);
    let totalDragBody = vec3(0, 0, 0);

    // 4 Main Wing Panels
    for (const panel of WING_PANELS) {
      const vLocal = add3(vAirBody, cross3(s.omegaBody, panel.posBody));
      const vFwd = -vLocal.z + (panel.flapWeight > 0 ? propWashMs * 0.45 : 0);
      const vUp = vLocal.y + panel.dihedralRad * Math.sign(panel.spanArmX) * vLocal.x;
      const vSq = vFwd * vFwd + vUp * vUp;
      if (vSq < 0.01) continue;

      const alpha = Math.atan2(-vUp, Math.max(0.2, Math.abs(vFwd)));
      const aileronRad = panel.aileronSign * aileronCmd * 0.36;
      const { cl, cd } = wingPolar(alpha, panel.flapWeight * s.flapsNorm, aileronRad);
      const cdWithIge = cd * (1 - 0.32 * s.igeFactor);

      const qDyn = 0.5 * rho * vSq * panel.area;
      const dL = qDyn * cl * (vFwd >= 0 ? 1 : -0.3);
      const dD = qDyn * cdWithIge;

      const sinA = Math.sin(alpha);
      const cosA = Math.cos(alpha);
      const fy = dL * cosA + dD * sinA;
      const fz = dD * cosA - dL * sinA; // +Z = aft drag

      const fPanel = vec3(0, fy, fz);
      totalForceBody = add3(totalForceBody, fPanel);
      totalTorqueBody = add3(totalTorqueBody, cross3(panel.posBody, fPanel));
      totalLiftBody = add3(totalLiftBody, vec3(0, fy, 0));
      totalDragBody = add3(totalDragBody, vec3(0, 0, fz));

      const stallDeg = (alpha * 180) / Math.PI;
      if (stallDeg > 14.5) {
        maxStall = Math.max(maxStall, clamp((stallDeg - 14.5) / 8, 0, 1));
      }
    }

    // Horizontal Stabilizer + Elevator (in propwash)
    const hTailPos = vec3(0, 0.25, 4.95);
    const vHTail = add3(vAirBody, cross3(s.omegaBody, hTailPos));
    const vTailFwd = -vHTail.z + propWashMs * 0.72;
    const vTailSq = vTailFwd * vTailFwd + vHTail.y * vHTail.y;
    if (vTailSq > 0.01) {
      const alphaTail = Math.atan2(-vHTail.y, Math.max(0.5, vTailFwd)) - elevatorCmd * 0.38 - 0.025;
      const qTail = 0.5 * rho * vTailSq * 3.1;
      const fTailY = qTail * clamp(4.2 * alphaTail, -1.6, 1.6);
      const fTailZ = qTail * (0.025 + 0.3 * alphaTail * alphaTail);
      const fTail = vec3(0, fTailY, fTailZ);
      totalForceBody = add3(totalForceBody, fTail);
      totalTorqueBody = add3(totalTorqueBody, cross3(hTailPos, fTail));
    }

    // Vertical Stabilizer + Rudder (in propwash)
    const vTailPos = vec3(0, 0.85, 4.95);
    const vVTail = add3(vAirBody, cross3(s.omegaBody, vTailPos));
    const vVTailSq = vTailFwd * vTailFwd + vVTail.x * vVTail.x;
    if (vVTailSq > 0.01) {
      const betaTail = Math.atan2(-vVTail.x, Math.max(0.5, vTailFwd)) - rudderCmd * 0.42;
      const qVTail = 0.5 * rho * vVTailSq * 2.15;
      const fVTailX = qVTail * clamp(3.9 * betaTail, -1.5, 1.5);
      const fVTail = vec3(fVTailX, 0, qVTail * 0.02);
      totalForceBody = add3(totalForceBody, fVTail);
      totalTorqueBody = add3(totalTorqueBody, cross3(vTailPos, fVTail));
    }

    // Fuselage parasitic drag
    const fFuseDrag = vec3(
      -0.5 * rho * 2.2 * vAirBody.x * Math.abs(vAirBody.x) - 18 * vAirBody.x,
      -0.5 * rho * 2.8 * vAirBody.y * Math.abs(vAirBody.y) - 16 * vAirBody.y,
      -0.5 * rho * 0.48 * vAirBody.z * Math.abs(vAirBody.z) - 8 * vAirBody.z
    );
    totalForceBody = add3(totalForceBody, fFuseDrag);
    totalDragBody = add3(totalDragBody, fFuseDrag);

    // Overall AoA & Sideslip telemetry
    s.aoaDeg = (Math.atan2(-vAirBody.y, Math.max(1.0, fwdAir)) * 180) / Math.PI;
    s.betaDeg = (Math.atan2(vAirBody.x, Math.max(1.0, fwdAir)) * 180) / Math.PI;
    s.stallSeverity = lerp(s.stallSeverity, maxStall, Math.min(1, dt * 8));

    // 3-Point Bush Taildragger Landing Gear (2 Main Tundra Wheels + 1 Steerable Tailwheel)
    const gearPoints: Vec3[] = [
      vec3(-1.12, -1.35, -0.58), // Left Main
      vec3(1.12, -1.35, -0.58),  // Right Main
      vec3(0.0, -0.78, 4.65),    // Tailwheel
    ];

    let groundForceWorld = vec3(0, 0, 0);
    let groundTorqueBody = vec3(0, 0, 0);
    let touching = 0;
    let maxImpact = 0;

    for (let i = 0; i < 3; i++) {
      const gp = gearPoints[i];
      const gpWorldOff = quatRotateVec(s.quat, gp);
      const gpWorld = add3(s.pos, gpWorldOff);
      const gSurf = sampleSurface(gpWorld.x, gpWorld.z, simTimeSec);
      const pen = gSurf.height - gpWorld.y;

      if (pen > 0) {
        touching++;
        s.gearCompression[i] = clamp(pen / 0.28, 0, 1);

        const omegaWorld = quatRotateVec(s.quat, s.omegaBody);
        const pVel = add3(s.vel, cross3(omegaWorld, gpWorldOff));
        const vn = dot3(pVel, gSurf.normal);
        if (-vn > maxImpact) maxImpact = -vn;

        const k = i === 2 ? 22_000 : 38_000;
        const c = i === 2 ? 3_800 : 5_600;
        const fnMag = Math.max(0, k * pen - c * vn);
        const fn = scale3(gSurf.normal, fnMag);

        const vTan = sub3(pVel, scale3(gSurf.normal, vn));
        const rightW = quatRotateVec(s.quat, vec3(1, 0, 0));
        const fwdW = quatRotateVec(s.quat, vec3(0, 0, -1));
        const vLat = dot3(vTan, rightW);
        const vLong = dot3(vTan, fwdW);

        // Steerable tailwheel & wheel rolling resistance
        const steerAngle = i === 2 ? rudderCmd * 0.35 : 0;
        const latSteerVel = vLat - steerAngle * vLong;
        const fLat = clamp(-latSteerVel * 4800, -0.9 * fnMag, 0.9 * fnMag);
        const brakeFactor = controls.collective < 0.04 && Math.abs(vLong) < 35 ? 1600 : 6;
        const fLong = clamp(-vLong * brakeFactor, -0.5 * fnMag, 0.5 * fnMag);

        const fPtW = add3(fn, add3(scale3(rightW, fLat), scale3(fwdW, fLong)));
        groundForceWorld = add3(groundForceWorld, fPtW);
        groundTorqueBody = add3(groundTorqueBody, cross3(gp, quatInvRotateVec(s.quat, fPtW)));
      } else {
        s.gearCompression[i] = 0;
      }
    }

    s.onGround = touching > 0;

    // Integrate World State
    const aeroWorld = quatRotateVec(s.quat, totalForceBody);
    const gravityW = vec3(0, -PLANE_SPECS.massKg * PLANE_SPECS.gravity, 0);
    const totalF = add3(add3(aeroWorld, groundForceWorld), gravityW);
    const accelW = scale3(totalF, 1 / PLANE_SPECS.massKg);
    s.gLoad = (accelW.y + PLANE_SPECS.gravity) / PLANE_SPECS.gravity;
    const groundForceBody = quatInvRotateVec(s.quat, groundForceWorld);
    const rawLatG = (totalForceBody.x + groundForceBody.x) / (PLANE_SPECS.massKg * PLANE_SPECS.gravity);
    s.lateralG = lerp(s.lateralG, clamp(rawLatG, -0.6, 0.6), Math.min(1, dt * 12));

    s.vel = add3(s.vel, scale3(accelW, dt));
    s.pos = add3(s.pos, scale3(s.vel, dt));

    s.aeroLiftWorld = quatRotateVec(s.quat, totalLiftBody);
    s.aeroDragWorld = quatRotateVec(s.quat, totalDragBody);
    s.aeroThrustWorld = quatRotateVec(s.quat, vec3(0, 0, -propThrust));

    // Rotational integration with aerodynamic damping
    const totalT = add3(totalTorqueBody, groundTorqueBody);
    const I = PLANE_SPECS.inertiaBody;
    const Iomega = vec3(I.x * s.omegaBody.x, I.y * s.omegaBody.y, I.z * s.omegaBody.z);
    const gyro = cross3(s.omegaBody, Iomega);
    const alphaB = vec3(
      (totalT.x - gyro.x) / I.x,
      (totalT.y - gyro.y) / I.y,
      (totalT.z - gyro.z) / I.z
    );

    s.omegaBody = add3(s.omegaBody, scale3(alphaB, dt));
    s.omegaBody.x = clamp(s.omegaBody.x, -7, 7);
    s.omegaBody.y = clamp(s.omegaBody.y, -7, 7);
    s.omegaBody.z = clamp(s.omegaBody.z, -7, 7);
    s.quat = quatIntegrateBodyOmega(s.quat, s.omegaBody, dt);

    const surfNow = sampleSurface(s.pos.x, s.pos.z, simTimeSec);
    if (surfNow.surfaceType === 'water' && s.pos.y < surfNow.height + 0.4) {
      s.crashed = true;
      s.crashReason = 'Vannslag (krasj i fjorden)';
    } else if (s.pos.y < surfNow.height + 0.12) {
      s.crashed = true;
      s.crashReason = 'Hardt sammenstøt med bakken';
    } else if (touching > 0 && maxImpact > 8.5) {
      s.crashed = true;
      s.crashReason = 'Understellskollaps ved hard landing';
    }

    return s;
  }
}
