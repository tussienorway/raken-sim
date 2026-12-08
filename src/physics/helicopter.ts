import type { FlightMode, NormalizedControls } from '../input/calibration';
import { sampleAtmosphere } from './atmosphere';
import {
  add3,
  clamp,
  cross3,
  dot3,
  eulerFromQuat,
  lerp,
  norm3,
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

export interface HelicopterState {
  pos: Vec3;
  vel: Vec3;
  quat: Quat;
  omegaBody: Vec3;

  // Rotor & engine dynamics
  nrNorm: number; // Main rotor RPM normalized (1.0 = 100% = 393 RPM)
  ngNorm: number; // Gas generator / turbine % (1.0 = 100%)
  torquePct: number; // Shaft torque % (0..130)
  collectiveDeg: number; // Current collective blade pitch in degrees
  beta0: number; // Coning angle (rad)
  beta1c: number; // Longitudinal TPP flap (rad, + = tilt forward/-Z)
  beta1s: number; // Lateral TPP flap (rad, + = tilt right/+X)
  inducedVel: number; // Dynamic induced velocity v_i (m/s)
  rotorThrustN: number;
  tailThrustN: number;

  // Aero & regime telemetry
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
  vibrationLevel: number;

  // Phenomena flags/intensities (0..1)
  igeFactor: number;
  etlFactor: number;
  vrsSeverity: number;
  retreatingStallSeverity: number;
  lteSeverity: number;
  autorotating: boolean;
  engineCut: boolean;
  onGround: boolean;
  dynamicRolloverRisk: number;
  skidCompression: [number, number, number, number];
  crashed: boolean;
  crashReason: string;
  touchdownSpeedMs: number;

  // Live 12-sector rotor azimuth telemetry for 3D aero visualizer & BVI audio
  azimuthLoad: number[];
  azimuthStall: number[];
  aeroThrustWorld: Vec3;
  aeroTailWorld: Vec3;
  aeroDragWorld: Vec3;
  windWorld: Vec3;
  platformId: string;
}

export const HELI_SPECS = {
  massKg: 1650,
  inertiaBody: { x: 2450, y: 4600, z: 1420 }, // Ixx (pitch), Iyy (yaw), Izz (roll)
  rotorRadius: 5.34,
  numBlades: 3,
  bladeChord: 0.22,
  nominalOmega: 41.2, // rad/s (~393.4 RPM)
  rotorInertia: 980, // kg·m^2 combined main rotor + transmission inertia
  hubOffsetBody: vec3(0, 1.85, 0),
  tailArmZ: 6.15,
  tailHubY: 0.45,
  tailRadius: 0.96,
  maxEnginePowerW: 632_000, // ~847 shp Turbomeca Arriel 2D
  gravity: 9.80665,
} as const;

const NUM_AZIMUTH = 12;
const RADIAL_STATIONS = [0.28, 0.46, 0.64, 0.80, 0.93];
const RADIAL_WEIGHT = (0.98 - 0.20) / RADIAL_STATIONS.length;

/**
 * Full 360-degree blade element airfoil polar with stall and Mach compressibility drag.
 */
function rotorAirfoilPolar(alphaRad: number, mach: number): { cl: number; cd: number } {
  const stallDeg = 14.5;
  const stallRad = (stallDeg * Math.PI) / 180;
  const aAbs = Math.abs(alphaRad);
  let cl: number;
  let cd: number;

  if (aAbs <= stallRad) {
    // Linear unstalled lift slope ~ 5.73/rad
    cl = 5.73 * alphaRad;
    cd = 0.0095 + 0.045 * alphaRad * alphaRad * 18;
  } else if (aAbs <= 0.55) {
    // Stall drop-off & rapid pressure drag climb
    const over = (aAbs - stallRad) / (0.55 - stallRad);
    const peakCl = 5.73 * stallRad;
    cl = Math.sign(alphaRad) * lerp(peakCl, 0.72, over * over);
    cd = 0.038 + 0.95 * over * over;
  } else {
    // Deep post-stall flat plate approximation
    cl = 0.95 * Math.sin(2 * alphaRad);
    cd = 0.08 + 1.55 * Math.sin(alphaRad) * Math.sin(alphaRad);
  }

  // Advancing tip compressibility rise above M = 0.76
  if (mach > 0.76) {
    const dm = mach - 0.76;
    cd += 1.8 * dm * dm;
    cl *= 1 - 0.25 * clamp(dm / 0.2, 0, 1);
  }

  return { cl, cd };
}

export function createInitialHelicopterState(
  pos = vec3(0, 0.95, 0),
  headingDeg = 0,
  startAirborne = false,
  forwardSpeedMs = 0,
  engineCut = false,
  coldAndDark = false
): HelicopterState {
  // Right-handed +Y up: +90 deg compass heading (East +X) is -90 deg rotation around +Y
  const quat = quatFromEulerYXZ((-headingDeg * Math.PI) / 180, 0, 0);
  const vel =
    forwardSpeedMs > 0
      ? quatRotateVec(quat, vec3(0, 0, -forwardSpeedMs))
      : vec3(0, 0, 0);

  const off = coldAndDark;
  return {
    pos: { ...pos },
    vel,
    quat,
    omegaBody: vec3(0, 0, 0),
    nrNorm: off ? 0.0 : 1.0,
    ngNorm: off || engineCut ? 0.0 : 1.0,
    torquePct: off ? 0 : startAirborne ? 68 : 24,
    collectiveDeg: startAirborne ? 7.8 : 2.0,
    beta0: off ? -0.048 : startAirborne ? 0.045 : 0.015,
    beta1c: 0,
    beta1s: 0,
    inducedVel: off ? 0.0 : startAirborne ? 8.5 : 4.2,
    rotorThrustN: off ? 0 : startAirborne ? HELI_SPECS.massKg * HELI_SPECS.gravity : 3000,
    tailThrustN: 0,
    iasMs: forwardSpeedMs,
    tasMs: forwardSpeedMs,
    groundSpeedMs: forwardSpeedMs,
    vsiMs: 0,
    aglMeters: Math.max(0, pos.y - 0.92),
    aslMeters: pos.y,
    headingDeg,
    pitchDeg: 0,
    rollDeg: 0,
    gLoad: 1,
    lateralG: 0,
    vibrationLevel: 0,
    igeFactor: startAirborne ? 0 : 1,
    etlFactor: clamp(forwardSpeedMs / 11, 0, 1),
    vrsSeverity: 0,
    retreatingStallSeverity: 0,
    lteSeverity: 0,
    autorotating: engineCut && !off,
    engineCut: engineCut || off,
    onGround: !startAirborne,
    dynamicRolloverRisk: 0,
    skidCompression: [0, 0, 0, 0],
    crashed: false,
    crashReason: '',
    touchdownSpeedMs: 0,
    azimuthLoad: new Array(NUM_AZIMUTH).fill(0),
    azimuthStall: new Array(NUM_AZIMUTH).fill(0),
    aeroThrustWorld: vec3(0, HELI_SPECS.massKg * HELI_SPECS.gravity, 0),
    aeroTailWorld: vec3(0, 0, 0),
    aeroDragWorld: vec3(0, 0, 0),
    windWorld: vec3(0, 0, 0),
    platformId: '',
  };
}

export class HelicopterPhysics {
  public state: HelicopterState;
  private govIntegral = 0.58;
  private engineTorqueFiltered = 14000;

  constructor(initial?: HelicopterState) {
    this.state = initial ?? createInitialHelicopterState();
  }

  public reset(next: HelicopterState): void {
    this.state = next;
    this.govIntegral = next.engineCut ? 0 : 0.58;
    this.engineTorqueFiltered = next.engineCut ? 0 : 14000;
  }

  /**
   * Advances the helicopter simulation by one 240 Hz sub-step (dt <= 1/200).
   */
  public step(
    dt: number,
    controls: NormalizedControls,
    windCfg: WindConfig,
    sampleSurface: SurfaceSampler,
    simTimeSec: number
  ): HelicopterState {
    const s = this.state;
    if (s.crashed) return s;

    const atmo = sampleAtmosphere(s.pos.y);
    const rho = atmo.densityKgM3;
    const windWorld = evaluateWind(s.pos, simTimeSec, windCfg, sampleSurface);
    s.windWorld = windWorld;

    const surface = sampleSurface(s.pos.x, s.pos.z, simTimeSec);
    const skidOffsetFromCg = 0.92;
    const agl = Math.max(0, s.pos.y - skidOffsetFromCg - surface.height);
    s.aglMeters = agl;
    s.aslMeters = s.pos.y;
    s.platformId = surface.platformId || '';

    // Relative air velocity in World and Body coordinates
    const vAirWorld = sub3(s.vel, windWorld);
    const vAirBody = quatInvRotateVec(s.quat, vAirWorld);
    const tas = Math.hypot(vAirBody.x, vAirBody.y, vAirBody.z);
    const ias = tas * Math.sqrt(rho / 1.225);
    s.tasMs = tas;
    s.iasMs = ias;
    s.groundSpeedMs = Math.hypot(s.vel.x, s.vel.z);
    s.vsiMs = s.vel.y;

    const euler = eulerFromQuat(s.quat);
    s.headingDeg = ((euler.heading * 180) / Math.PI + 360) % 360;
    s.pitchDeg = (euler.pitch * 180) / Math.PI;
    s.rollDeg = (euler.roll * 180) / Math.PI;

    const mode: FlightMode = controls.flightMode;
    s.engineCut = controls.engineCut;

    // 1. Collective pitch mapping (deg -> rad)
    let minColDeg = -2.2;
    let maxColDeg = 14.8;
    if (mode === 'idleup3d') {
      minColDeg = -12.0;
      maxColDeg = 13.5;
    }
    const colDeg = lerp(minColDeg, maxColDeg, clamp(controls.collective, 0, 1));
    s.collectiveDeg = colDeg;
    const theta0 = (colDeg * Math.PI) / 180;

    // 2. Tip-Path-Plane (TPP) Flapping + Flight Mode SAS / Raw blending
    let cmdRoll = controls.roll;
    let cmdPitch = controls.pitch;
    let cmdYaw = controls.yaw;

    if (mode === 'helisas' && !s.onGround) {
      // Realistic rate damping + light attitude stabilization (pilots keep full authority)
      const rateDampRoll = clamp(-s.omegaBody.z * 0.28, -0.32, 0.32);
      const rateDampPitch = clamp(-s.omegaBody.x * 0.30, -0.32, 0.32);
      const attHoldRoll =
        Math.abs(controls.roll) < 0.08 ? clamp(-euler.roll * 0.45, -0.22, 0.22) : 0;
      const attHoldPitch =
        Math.abs(controls.pitch) < 0.08 ? clamp(-euler.pitch * 0.42, -0.22, 0.22) : 0;
      cmdRoll = clamp(cmdRoll + rateDampRoll + attHoldRoll, -1.15, 1.15);
      cmdPitch = clamp(cmdPitch + rateDampPitch + attHoldPitch, -1.15, 1.15);
      cmdYaw = clamp(cmdYaw - s.omegaBody.y * 0.35, -1.2, 1.2);
    } else if (mode === 'idleup3d') {
      cmdRoll = clamp(cmdRoll * 1.35 - s.omegaBody.z * 0.08, -1.35, 1.35);
      cmdPitch = clamp(cmdPitch * 1.35 - s.omegaBody.x * 0.08, -1.35, 1.35);
      cmdYaw = clamp(cmdYaw * 1.3 - s.omegaBody.y * 0.14, -1.3, 1.3);
    }

    // Cyclic flapping targets:
    // Forward speed causes translational flapback (nose-up blowback: negative beta1c)
    // and transverse flow effect around 12-22 kt (slight right roll tendency)
    const fwdAir = -vAirBody.z; // + when moving forward
    const latAir = vAirBody.x; // + when moving right
    const mu = Math.hypot(fwdAir, latAir) / Math.max(20, HELI_SPECS.nominalOmega * s.nrNorm * HELI_SPECS.rotorRadius);

    const cyclicMaxRad = mode === 'idleup3d' ? 0.22 : 0.155;
    // Note: pitch control +1 = pull back (tilt TPP aft -> negative beta1c); -1 = push forward (positive beta1c)
    const flapbackRad = -0.14 * clamp(fwdAir / 60, -0.4, 1.0);
    const transverseFlowRad = 0.025 * Math.sin(clamp(Math.abs(fwdAir) / 14, 0, Math.PI));

    const targetBeta1c =
      -cmdPitch * cyclicMaxRad + flapbackRad - s.omegaBody.x * 0.085;
    const targetBeta1s =
      cmdRoll * cyclicMaxRad + transverseFlowRad - 0.11 * clamp(latAir / 40, -1, 1) + s.omegaBody.z * 0.085;

    const tauFlap = 0.085;
    const flapBlend = Math.min(1, dt / tauFlap);
    s.beta1c = lerp(s.beta1c, targetBeta1c, flapBlend);
    s.beta1s = lerp(s.beta1s, targetBeta1s, flapBlend);

    // 3. Glauert Induced Inflow, ETL, Cheeseman-Bennett IGE & Vortex Ring State (VRS)
    const omega = Math.max(0.0, HELI_SPECS.nominalOmega * s.nrNorm);
    const omegaSafe = Math.max(2.0, omega);
    const R = HELI_SPECS.rotorRadius;
    const diskArea = Math.PI * R * R;
    const hoverThrust = HELI_SPECS.massKg * HELI_SPECS.gravity;
    const vh = Math.sqrt(hoverThrust / (2 * rho * diskArea)); // ~9.5 m/s for H125

    // In-Ground-Effect (Cheeseman-Bennett): within z < 2.2*R, reduces required induced inflow
    const zRotor = Math.max(1.8, agl + 2.77);
    let igeK = 1.0;
    if (zRotor < 2.2 * R) {
      const ratio = R / (2.5 * zRotor);
      const cb = 1 / Math.max(0.50, 1 - ratio * ratio);
      const fade = clamp(1 - (zRotor - 2.0) / (2.2 * R - 2.0), 0, 1);
      igeK = lerp(1.0, cb, fade);
      s.igeFactor = clamp((1 - (zRotor - 2.5) / (2.0 * R - 2.5)) * 0.95, 0, 1);
    } else {
      s.igeFactor = 0;
    }

    // Horizontal speed reduces induced inflow (Effective Translational Lift + Vuichard lateral recovery)
    const vHorizAir = Math.hypot(vAirBody.x, vAirBody.z);
    s.etlFactor = clamp((vHorizAir - 4.0) / 8.5, 0, 1);

    // Axial climb/descent relative to rotor disk (+ = climbing / air flowing down through disk)
    const vClimbAir = vAirBody.y;
    const thrustEst = Math.max(0, s.rotorThrustN);
    const vHoverLocal = Math.sqrt(thrustEst / (2 * rho * diskArea));

    // Vortex Ring State (VRS): descending into own downwash (0.28*vh .. 1.65*vh) at low horizontal speed (< 0.72*vh)
    const descentRatio = -vClimbAir / Math.max(2.0, vh);
    const horizRatio = vHorizAir / Math.max(2.0, vh);
    let vrsSeverity = 0;
    if (!s.onGround && !s.engineCut && s.rotorThrustN > 3500 && descentRatio > 0.28 && descentRatio < 1.65 && horizRatio < 0.72) {
      const vertBell = Math.sin(clamp((descentRatio - 0.28) / 1.37, 0, 1) * Math.PI);
      const horizMask = clamp(1 - horizRatio / 0.72, 0, 1);
      vrsSeverity = clamp(vertBell * horizMask * 1.45, 0, 1);
    }
    s.vrsSeverity = lerp(s.vrsSeverity, vrsSeverity, Math.min(1, dt * 10));

    // Glauert / Windmill-Brake induced inflow solver
    let targetVi: number;
    if (s.nrNorm < 0.15) {
      targetVi = 0;
    } else if (colDeg < 0 && mode === 'idleup3d') {
      targetVi = -Math.sqrt(Math.abs(s.rotorThrustN) / (2 * rho * diskArea)) * (1 - 0.35 * s.etlFactor);
    } else if (vClimbAir < -1.5 * vh) {
      // Windmill brake / autorotation upward flow regime: induced velocity opposes upward stream slightly
      targetVi = clamp((vHoverLocal * vHoverLocal) / Math.max(4, -vClimbAir), 1.0, vHoverLocal * 0.65);
    } else {
      const vTotalSq = vHorizAir * vHorizAir + Math.pow(Math.max(1.0, vClimbAir + s.inducedVel), 2);
      const vTotalMag = Math.max(1.5, Math.sqrt(vTotalSq));
      targetVi = (vHoverLocal * vHoverLocal) / (vTotalMag * igeK);
    }
    if (vClimbAir < -0.22 * vh && s.vrsSeverity > 0.04) {
      // VRS recirculation: pulling collective feeds vortex energy and causes severe downward sink!
      targetVi += s.vrsSeverity * (11.5 + 0.85 * Math.max(0, colDeg));
    }
    s.inducedVel = lerp(s.inducedVel, targetVi, Math.min(1, dt / 0.10));

    // 4. 12-Azimuth × 5-Radial Blade Element Momentum Integration (BEMT)
    // psi = 0 at tail (+Z), 90deg advancing right (+X), 180deg nose (-Z), 270deg retreating left (-X)
    // Top-down rotation: CCW in standard US/Eurocopter H125 (clockwise from top? Actually H125 Eurocopter rotor turns CLOCKWISE from top: advancing on LEFT, retreating on RIGHT! Wait: let's match standard CCW or CW consistently with reaction yaw!)
    // Let's use CCW from above (Bell/Robinson/Sikorsky convention): advancing blade is on RIGHT (+X, psi=pi/2), reaction torque pushes fuselage RIGHT (+yaw when viewed from cockpit? Wait: CCW rotor pushes fuselage CW = nose RIGHT (+yaw), requiring LEFT pedal (-yaw)!).
    // Wait: let's make it crisp and physical:
    // Rotor spins CCW from above -> reaction torque on fuselage is CW from above (nose turns RIGHT = negative Y rotation in RH Y-up? Wait: in RH +X right, +Y up, -Z forward: thumb up (+Y) = CCW! Wait: curl right hand around +Y thumb: fingers curl from +Z -> +X -> -Z -> -X = CCW from above! Wait: +Z to +X is CCW? Let's check: X=right, Z=back. Angle from +Z toward +X: (0,0,1) -> (1,0,0) -> (0,0,-1) -> (-1,0,0). Looking down from +Y onto XZ plane (+X right, +Z down): +Z(down) -> +X(right) -> -Z(up) -> -X(left) IS COUNTER-CLOCKWISE!
    // Yes! So +Y angular velocity = turning LEFT (nose -Z turns toward -X)!
    // Wait: if rotor turns +Y (CCW from above), reaction torque on fuselage is -Y (CW from above = nose turns RIGHT, toward +X)!
    // Let's double check! Cross product of forward(-Z) and right(+X): (-Z) x (+X) = - (Z x X) = -Y. Turning nose(-Z) toward right(+X) is -Y rotation!
    // And tail rotor thrust pushing tail (+Z) to the RIGHT (+X) creates torque r x F = (0,0,+6.15) x (+F,0,0) = +6.15*F * (Z x X) = +6.15*F (+Y), turning nose LEFT (-X)!
    // That is 100% mathematically consistent in Right-Handed Y-up coordinates!

    let totalThrust = 0;
    let totalAeroTorque = 0;
    let totalHForceX = 0;
    let totalHForceZ = 0;
    let totalHubMomentPitch = 0;
    let totalHubMomentRoll = 0;
    let maxStallFraction = 0;

    // Cyclic blade pitch contributions at azimuth psi:
    // At psi=0 (tail +Z), psi=pi (nose -Z), psi=pi/2 (right +X), psi=3pi/2 (left -X)
    // Wait: due to 90deg gyroscopic phase lag, cyclic pitch theta_1c*cos(psi) + theta_1s*sin(psi) produces flapping 90deg later.
    // We already solved TPP tilt (beta1c, beta1s) directly, so we evaluate BEMT in the TPP-aligned rotor frame!
    // In TPP frame, air velocity is rotated by (beta1c around X? Wait: tilting TPP forward(-Z) rotates +Y normal toward -Z -> -beta1c around +X! Tilting TPP right(+X) rotates +Y normal toward +X -> -beta1s around +Z).
    const tppNormalBody = norm3({
      x: Math.sin(s.beta1s),
      y: Math.cos(s.beta1c) * Math.cos(s.beta1s),
      z: -Math.sin(s.beta1c),
    });

    // Velocity of hub relative to air in body frame:
    const vHubAirBody = add3(vAirBody, cross3(s.omegaBody, HELI_SPECS.hubOffsetBody));
    const vAxialThroughDisk = dot3(vHubAirBody, tppNormalBody) + s.inducedVel;
    // In-plane components in body frame:
    const vxAir = vHubAirBody.x; // + = air moving right (so helicopter moving left)
    const vzAir = vHubAirBody.z; // + = air moving aft (so helicopter moving forward!)

    const bladeFactor = (HELI_SPECS.numBlades * HELI_SPECS.bladeChord) / NUM_AZIMUTH;

    // Azimuthal cyclic feathering trims lift asymmetry in forward flight:
    // Advancing sector (psi=pi/2) feathers DOWN while retreating sector (psi=3pi/2) feathers UP,
    // causing retreating blade stall at high advance ratio mu!
    const trimCyclicLat = clamp(mu * 0.28, 0, 0.16) + cmdPitch * 0.035;
    const trimCyclicLong = -cmdRoll * 0.045;

    for (let ai = 0; ai < NUM_AZIMUTH; ai++) {
      const psi = (ai / NUM_AZIMUTH) * Math.PI * 2;
      const cosP = Math.cos(psi);
      const sinP = Math.sin(psi);
      const tanX = cosP;
      const tanZ = -sinP;
      // vAirBody is aircraft velocity relative to air, so oncoming air opposing blade tangent is +dot(vAirBody, tanDir)
      const vAirAlongTan = vxAir * tanX + vzAir * tanZ;
      const cyclicFeather = -trimCyclicLat * sinP + trimCyclicLong * cosP;

      let secLift = 0;
      let secStall = 0;

      for (let ri = 0; ri < RADIAL_STATIONS.length; ri++) {
        const rNorm = RADIAL_STATIONS[ri];
        const r = rNorm * R;
        const dr = RADIAL_WEIGHT * R;

        // Blade local tangential speed U_T and perpendicular inflow U_P
        const uT = omega * r + vAirAlongTan;
        // Include body roll/pitch angular rate inflow contribution at blade element
        const bladeBodyX = sinP * r;
        const bladeBodyZ = cosP * r;
        const rotVelY = s.omegaBody.z * bladeBodyX - s.omegaBody.x * bladeBodyZ;
        const uP = vAxialThroughDisk - rotVelY;

        const uSq = uT * uT + uP * uP;
        const uMag = Math.sqrt(uSq);
        const phi = Math.atan2(uP, Math.max(0.5, Math.abs(uT)));
        // Effective twist (-4 deg root-to-tip washout) + azimuthal cyclic pitch feathering
        const twist = ((-4.0 * (rNorm - 0.55)) * Math.PI) / 180;
        const pitchBlade = theta0 + twist + cyclicFeather;
        const alpha = (uT >= 0 ? pitchBlade - phi : -pitchBlade + phi);
        const mach = uMag / atmo.speedOfSoundMs;

        const { cl, cd } = rotorAirfoilPolar(alpha, mach);
        const qDyn = 0.5 * rho * uSq * bladeFactor * dr;

        const dL = qDyn * cl * (uT >= 0 ? 1 : -0.35);
        const dD = qDyn * cd;

        const sinPhi = Math.sin(phi);
        const cosPhi = Math.cos(phi);
        const dThrust = dL * cosPhi - dD * sinPhi;
        const dDragTan = dL * sinPhi + dD * cosPhi;

        totalThrust += dThrust;
        totalAeroTorque += dDragTan * r;

        // Small rotor in-plane H-force (drag in blade tangential direction)
        totalHForceX -= dDragTan * tanX;
        totalHForceZ -= dDragTan * tanZ;

        // Hub moments from TPP tilt + direct Starflex composite flapping hinge stiffness
        const hingeStiff = 0.06;
        totalHubMomentPitch += -dThrust * bladeBodyZ * hingeStiff;
        totalHubMomentRoll += -dThrust * bladeBodyX * hingeStiff;

        secLift += dThrust;
        if (Math.abs(alpha) > 0.253) {
          secStall = Math.max(secStall, clamp((Math.abs(alpha) - 0.253) / 0.22, 0, 1));
        }
      }

      s.azimuthLoad[ai] = secLift / (hoverThrust / NUM_AZIMUTH);
      s.azimuthStall[ai] = secStall;
      if (secStall > maxStallFraction) maxStallFraction = secStall;
    }

    // VRS recirculation thrust degradation: in deep VRS rotor stalls into turbulent ring
    if (s.vrsSeverity > 0.05) {
      totalThrust *= 1 - 0.44 * s.vrsSeverity;
    }

    s.retreatingStallSeverity = lerp(
      s.retreatingStallSeverity,
      clamp(maxStallFraction * clamp(mu / 0.18, 0, 1), 0, 1),
      Math.min(1, dt * 10)
    );
    s.rotorThrustN = totalThrust;

    // 5. Main Rotor Thrust Vector & Hub Moments (Thrust offset + Starflex composite hub stiffness)
    const thrustBody = scale3(tppNormalBody, totalThrust);
    const starflexSpring = 6000; // N·m/rad elastomeric Starflex hub moment
    const aeroHubMoment = vec3(
      dot3(cross3(HELI_SPECS.hubOffsetBody, thrustBody), vec3(1, 0, 0)) +
        totalHubMomentPitch -
        s.beta1c * starflexSpring,
      0,
      dot3(cross3(HELI_SPECS.hubOffsetBody, thrustBody), vec3(0, 0, 1)) +
        totalHubMomentRoll -
        s.beta1s * starflexSpring
    );

    // Coning angle beta0: negative static blade droop (-0.048 rad) when NR=0, rising with centrifugal lift
    const centStiff = s.nrNorm * s.nrNorm;
    const droop = -0.048 * (1 - clamp(centStiff / 0.25, 0, 1));
    const aeroCone = 0.055 * (totalThrust / hoverThrust) * clamp(centStiff / 0.5, 0, 1);
    const targetBeta0 = clamp(droop + 0.020 * clamp(centStiff / 0.3, 0, 1) + aeroCone, -0.06, 0.14);
    s.beta0 = lerp(s.beta0, targetBeta0, Math.min(1, dt * 18));

    // 6. Turboshaft Engine (NG), Starter Spool-Up, Governor & Sprag Freewheeling Clutch
    const targetNr = mode === 'idleup3d' ? 1.05 : 1.0;
    const targetNg = s.engineCut ? 0.0 : clamp(0.68 + 0.34 * targetNr, 0, 1.05);
    const ngTau = s.engineCut ? 2.4 : s.ngNorm < 0.5 ? 1.35 : 0.70;
    s.ngNorm = lerp(s.ngNorm, targetNg, Math.min(1, dt / ngTau));

    let clutchTorque = 0;
    const isAuto = s.engineCut || (s.nrNorm > 0.35 && s.ngNorm < s.nrNorm - 0.06);
    s.autorotating = isAuto && !s.onGround;

    if (!s.engineCut && s.ngNorm > 0.12) {
      const nrErr = targetNr - s.nrNorm;
      this.govIntegral = clamp(this.govIntegral + nrErr * dt * 4.5, 0.02, 1.25);
      const govCmd = clamp(this.govIntegral + nrErr * 8.5, 0.02, 1.30);
      const maxTorqueAtOmega = HELI_SPECS.maxEnginePowerW / omegaSafe;
      const ngPowerFactor = clamp((s.ngNorm - 0.10) / 0.65, 0.08, 1.05);
      const desiredEngTorque = govCmd * maxTorqueAtOmega * ngPowerFactor;
      this.engineTorqueFiltered = lerp(this.engineTorqueFiltered, desiredEngTorque, Math.min(1, dt / 0.06));

      // Sprag freewheeling clutch ONLY transmits positive drive torque from engine to rotor
      if (s.ngNorm >= s.nrNorm - 0.025 && this.engineTorqueFiltered > 0) {
        clutchTorque = this.engineTorqueFiltered;
      }
    } else {
      this.engineTorqueFiltered = lerp(this.engineTorqueFiltered, 0, Math.min(1, dt / 0.15));
    }

    // Rotor RPM integration: J_r * dOmega/dt = clutchTorque - totalAeroTorque - bearingFriction
    const bearingFriction = 220 * s.nrNorm;
    const netRotorTorque = clutchTorque - totalAeroTorque - bearingFriction;
    const dOmega = netRotorTorque / HELI_SPECS.rotorInertia;
    const nextOmega = clamp(omega + dOmega * dt, 0, HELI_SPECS.nominalOmega * 1.28);
    s.nrNorm = nextOmega / HELI_SPECS.nominalOmega;

    // Torque % gauge (100% = ~15,300 Nm continuous rating)
    s.torquePct = clamp((clutchTorque / 15300) * 100, 0, 135);

    // 7. Tail Rotor Anti-Torque & Loss of Tail-Rotor Effectiveness (LTE)
    // Positive tail thrust (+X on +Z tail arm) creates +Y yaw torque opposing -Y main rotor reaction torque
    const trimBias = s.engineCut ? 0.0 : 0.34;
    // LTE sensitivity: quartering right/aft wind at low speed reduces tail rotor effectiveness
    const lteWindFactor = clamp((windWorld.x * 0.4 + Math.abs(vAirBody.x) * 0.3) / 14, 0, 0.45);
    const ltePenalty = 1.0 - lteWindFactor * clamp(1 - vHorizAir / 15, 0, 1);
    s.lteSeverity = clamp((1 - ltePenalty) * 2.2, 0, 1);

    const tailCollectiveCmd = clamp(cmdYaw * 0.85 + trimBias, -1.0, 1.0);
    // Tail rotor max thrust ~2750 N at 100% NR
    const tailThrustMax = 2850 * s.nrNorm * s.nrNorm * (rho / 1.225) * ltePenalty;
    const tailThrust = tailCollectiveCmd * tailThrustMax - vAirBody.x * 38 * s.nrNorm - s.omegaBody.y * 420 * s.nrNorm;
    s.tailThrustN = tailThrust;

    // Tail rotor pushes +X on tail (+6.15m aft) -> torque around Y = +tailArmZ * tailThrust (+yaw = nose left)
    // Main rotor reaction torque on fuselage opposes rotor spin (+Y rotor -> -Y fuselage reaction)
    const reactionYawTorque = -clutchTorque * 0.92;
    const tailYawTorque = HELI_SPECS.tailArmZ * tailThrust;
    // Note: tailThrust also causes Translating Tendency lateral force (+X)!
    const tailForceBody = vec3(tailThrust, 0, 0);
    const tailRollTorque = HELI_SPECS.tailHubY * (-tailThrust);

    // 8. Fuselage Parasite Drag & Weathercock Fin Stability
    const dragX = -0.5 * rho * 3.6 * vAirBody.x * Math.abs(vAirBody.x) - 18 * vAirBody.x;
    const dragY = -0.5 * rho * 4.2 * vAirBody.y * Math.abs(vAirBody.y) - 20 * vAirBody.y;
    const dragZ = -0.5 * rho * 1.15 * vAirBody.z * Math.abs(vAirBody.z) - 10 * vAirBody.z;
    const fuselageDragBody = vec3(dragX + totalHForceX, dragY, dragZ + totalHForceZ);

    // Vertical fin weathercock stability in forward flight
    const finSideTorque = -vAirBody.x * Math.max(0, -vAirBody.z) * 14.5;
    // Horizontal stabilizer pitch damping in forward flight
    const hStabPitchTorque = (vAirBody.y * Math.max(0, -vAirBody.z) * 8.0) - s.omegaBody.x * (650 + 38 * Math.abs(vAirBody.z));
    const aeroRotDampBody = vec3(
      hStabPitchTorque,
      finSideTorque - s.omegaBody.y * (420 + 25 * Math.abs(vAirBody.z)),
      -s.omegaBody.z * (520 + 22 * Math.abs(vAirBody.z))
    );

    // VRS & Retreating Blade Stall aerodynamic buffeting
    let buffetTorque = vec3(0, 0, 0);
    if (s.vrsSeverity > 0.05 || s.retreatingStallSeverity > 0.05) {
      const bAmp = 1400 * Math.max(s.vrsSeverity, s.retreatingStallSeverity * 1.2);
      buffetTorque = vec3(
        bAmp * Math.sin(simTimeSec * 23.0),
        bAmp * 0.4 * Math.cos(simTimeSec * 19.0),
        bAmp * 1.1 * Math.cos(simTimeSec * 27.0)
      );
    }

    // 9. 4-Point Spring-Damper Landing Skids + Dynamic Rollover
    const skidPoints: Vec3[] = [
      vec3(-1.05, -0.92, -1.35), // Front-Left
      vec3(1.05, -0.92, -1.35),  // Front-Right
      vec3(-1.05, -0.92, 1.45),  // Aft-Left
      vec3(1.05, -0.92, 1.45),   // Aft-Right
    ];

    let groundForceWorld = vec3(0, 0, 0);
    let groundTorqueBody = vec3(0, 0, 0);
    let maxSkidComp = 0;
    let touchingCount = 0;
    let leftTouch = false;
    let rightTouch = false;
    let maxImpactVel = 0;

    for (let i = 0; i < 4; i++) {
      const spBody = skidPoints[i];
      const spWorldOffset = quatRotateVec(s.quat, spBody);
      const spWorld = add3(s.pos, spWorldOffset);
      const surf = sampleSurface(spWorld.x, spWorld.z, simTimeSec);
      const pen = surf.height - spWorld.y;

      if (pen > 0) {
        touchingCount++;
        if (spBody.x < 0) leftTouch = true;
        else rightTouch = true;

        s.skidCompression[i] = clamp(pen / 0.25, 0, 1);
        if (pen > maxSkidComp) maxSkidComp = pen;

        const omegaWorld = quatRotateVec(s.quat, s.omegaBody);
        const pointVelWorld = add3(s.vel, cross3(omegaWorld, spWorldOffset));
        const platVel = surf.platformVelocity ?? vec3(0, 0, 0);
        const relVel = sub3(pointVelWorld, platVel);

        const vn = dot3(relVel, surf.normal);
        if (-vn > maxImpactVel) maxImpactVel = -vn;

        const kSpring = 46_000;
        const cDamp = 6_800;
        const fNormalMag = Math.max(0, kSpring * pen - cDamp * vn);
        const fNormal = scale3(surf.normal, fNormalMag);

        // Tangential friction (higher lateral skid snag resistance -> authentic Dynamic Rollover!)
        const vTan = sub3(relVel, scale3(surf.normal, vn));
        const rightWorld = quatRotateVec(s.quat, vec3(1, 0, 0));
        const fwdWorld = quatRotateVec(s.quat, vec3(0, 0, -1));
        const vLat = dot3(vTan, rightWorld);
        const vLong = dot3(vTan, fwdWorld);

        const muLat = surf.surfaceType === 'water' ? 0.25 : 1.15;
        const muLong = surf.surfaceType === 'water' ? 0.15 : surf.surfaceType === 'rig' ? 0.95 : 0.55;
        const fLat = clamp(-vLat * 5500, -muLat * fNormalMag, muLat * fNormalMag);
        const fLong = clamp(-vLong * 3800, -muLong * fNormalMag, muLong * fNormalMag);

        const fPointWorld = add3(fNormal, add3(scale3(rightWorld, fLat), scale3(fwdWorld, fLong)));
        groundForceWorld = add3(groundForceWorld, fPointWorld);

        const fPointBody = quatInvRotateVec(s.quat, fPointWorld);
        groundTorqueBody = add3(groundTorqueBody, cross3(spBody, fPointBody));
      } else {
        s.skidCompression[i] = 0;
      }
    }

    const wasOnGround = s.onGround;
    s.onGround = touchingCount > 0;
    if (!wasOnGround && s.onGround) {
      s.touchdownSpeedMs = maxImpactVel;
    }

    // Dynamic rollover risk indicator when one skid is pinned while rolling/lifting
    const oneSidePinned = leftTouch !== rightTouch;
    s.dynamicRolloverRisk = oneSidePinned
      ? clamp((Math.abs(euler.roll) / 0.24) * 0.7 + Math.abs(s.omegaBody.z) * 0.4, 0, 1)
      : 0;

    // 10. Sum World Forces & Body Torques -> Symplectic Euler Integration
    const totalAeroBody = add3(add3(thrustBody, tailForceBody), fuselageDragBody);
    const totalAeroWorld = quatRotateVec(s.quat, totalAeroBody);
    const gravityWorld = vec3(0, -HELI_SPECS.massKg * HELI_SPECS.gravity, 0);
    const totalForceWorld = add3(add3(totalAeroWorld, groundForceWorld), gravityWorld);

    const accelWorld = scale3(totalForceWorld, 1 / HELI_SPECS.massKg);
    s.gLoad = (accelWorld.y + HELI_SPECS.gravity) / HELI_SPECS.gravity;

    const groundForceBody = quatInvRotateVec(s.quat, groundForceWorld);
    const rawLatG = (totalAeroBody.x + groundForceBody.x) / (HELI_SPECS.massKg * HELI_SPECS.gravity);
    s.lateralG = lerp(s.lateralG, clamp(rawLatG, -0.6, 0.6), Math.min(1, dt * 12));

    // 3-per-rev ETL shudder (10-22 kt) + BVI flare / VRS / RBS vibration
    const etlShudder =
      s.etlFactor > 0.12 && s.etlFactor < 0.85
        ? Math.sin(clamp((s.etlFactor - 0.12) / 0.73, 0, 1) * Math.PI) * 0.32
        : 0;
    s.vibrationLevel = clamp(
      Math.max(s.vrsSeverity, s.retreatingStallSeverity * 1.1, etlShudder),
      0,
      1
    );

    s.vel = add3(s.vel, scale3(accelWorld, dt));
    s.pos = add3(s.pos, scale3(s.vel, dt));

    // Export aero force vectors for 3D aero visualizer
    s.aeroThrustWorld = quatRotateVec(s.quat, thrustBody);
    s.aeroTailWorld = quatRotateVec(s.quat, tailForceBody);
    s.aeroDragWorld = quatRotateVec(s.quat, fuselageDragBody);

    // Total body torque
    const totalTorqueBody = vec3(
      aeroHubMoment.x + aeroRotDampBody.x + groundTorqueBody.x + buffetTorque.x,
      reactionYawTorque + tailYawTorque + aeroRotDampBody.y + groundTorqueBody.y + buffetTorque.y,
      aeroHubMoment.z + tailRollTorque + aeroRotDampBody.z + groundTorqueBody.z + buffetTorque.z
    );

    const I = HELI_SPECS.inertiaBody;
    const Iomega = vec3(I.x * s.omegaBody.x, I.y * s.omegaBody.y, I.z * s.omegaBody.z);
    const gyro = cross3(s.omegaBody, Iomega);
    const alphaBody = vec3(
      (totalTorqueBody.x - gyro.x) / I.x,
      (totalTorqueBody.y - gyro.y) / I.y,
      (totalTorqueBody.z - gyro.z) / I.z
    );

    s.omegaBody = add3(s.omegaBody, scale3(alphaBody, dt));
    s.omegaBody.x = clamp(s.omegaBody.x, -8, 8);
    s.omegaBody.y = clamp(s.omegaBody.y, -8, 8);
    s.omegaBody.z = clamp(s.omegaBody.z, -8, 8);
    s.quat = quatIntegrateBodyOmega(s.quat, s.omegaBody, dt);

    // Crash / hard impact detection
    const surfNow = sampleSurface(s.pos.x, s.pos.z, simTimeSec);
    if (surfNow.surfaceType === 'water' && s.pos.y < surfNow.height + 0.35) {
      s.crashed = true;
      s.crashReason = 'Vannslag (krasj i fjorden)';
    } else if (s.pos.y < surfNow.height + 0.15) {
      s.crashed = true;
      s.crashReason = 'Hardt sammenstøt med terreng / rotorstrike';
    } else if (touchingCount > 0 && maxImpactVel > 6.8 && Math.abs(euler.roll) > 0.38) {
      s.crashed = true;
      s.crashReason = 'Dynamic Rollover / Hard landing';
    }

    return s;
  }
}
