import { clamp, vec3 } from '../physics/math3d';
import type { SurfaceSample } from '../physics/wind';

export interface HelipadSite {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  isMovingRig?: boolean;
}

export const RUNWAY_ENRK = {
  icao: 'ENRK',
  name: 'Raken Fjord Flyplass',
  centerX: 0,
  centerZ: 0,
  elevation: 4.5,
  length: 1200,
  width: 38,
  headingDeg: 90, // East-West along X axis (-600..+600)
};

export const HELIPADS: HelipadSite[] = [
  { id: 'H1', name: 'ENRK Helipad H1 (Hovedplatt)', x: -80, y: 4.65, z: -72, radius: 13 },
  { id: 'H2', name: 'ENRK Helipad H2 (Vest)', x: -135, y: 4.65, z: -72, radius: 11 },
  { id: 'HOSP', name: 'Fjord Sykehus Tak-Helipad', x: 1450, y: 36.5, z: -980, radius: 13 },
  { id: 'ALPINE', name: 'Trolltind Fjelltopp (680m)', x: -1950, y: 680.0, z: -2350, radius: 15 },
  { id: 'RIG', name: 'Nordsjøplattform Ekofisk-Nord', x: 520, y: 24.5, z: -1850, radius: 16, isMovingRig: true },
];

function hash2(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbmTerrain(x: number, z: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    sum += amp * valueNoise2D(x * freq, z * freq);
    freq *= 2.04;
    amp *= 0.48;
  }
  return sum;
}

/**
 * Deterministic natural terrain height (excluding built airport / rig colliders).
 */
export function getNaturalTerrainHeight(x: number, z: number): number {
  // Fjord channel runs East-West / North-East around Z < -320, plus deep ocean bay to the North
  const fjordCurveZ = -480 + 260 * Math.sin(x * 0.0012);
  const distFromFjordCenter = Math.abs(z - fjordCurveZ);

  // Open fjord sea to the North-East (around offshore rig at 520, -1850 and its F3 approach corridor)
  const rigBayDist = Math.hypot((x - 360) * 0.58, (z + 1650) * 0.85);
  const bayCarve = Math.exp(-(rigBayDist * rigBayDist) / (1050 * 1050));

  // Airport flat valley basin around (0, 0)
  const airportDx = Math.max(0, Math.abs(x) - 720) / 360;
  const airportDz = Math.max(0, Math.abs(z) - 185) / 220;
  const airportBlend = Math.exp(-(airportDx * airportDx + airportDz * airportDz));

  // Mountain ridges to the South (z > 320) and West/North-West (-1950, -2350 alpine pinnacle)
  const n1 = fbmTerrain(x * 0.00055 + 11.3, z * 0.00055 - 4.7);
  const n2 = fbmTerrain(x * 0.0019 - 3.1, z * 0.0019 + 7.9);
  const n3 = fbmTerrain(x * 0.0042 + 1.9, z * 0.0042 - 6.3);
  const ridged = Math.pow(1.0 - Math.abs(n1 * 2.0 - 1.0), 1.65) * 660;
  const crags = Math.pow(1.0 - Math.abs(n2 * 2.0 - 1.0), 1.4) * 145 + n3 * 42;
  const ridge = ridged + crags;

  // Fjord channel depression
  const fjordMask = clamp((distFromFjordCenter - 190) / 420, 0, 1);
  let h = -22 + fjordMask * (32 + ridge);

  // Carve North fjord bay around offshore rig cleanly down to open sea
  if (bayCarve > 0.28) {
    const seaBlend = clamp((bayCarve - 0.28) / 0.35, 0, 1);
    h = h * (1 - seaBlend) - 35 * seaBlend;
  } else {
    h = h * (1 - 0.92 * bayCarve) - 35 * bayCarve;
  }

  // Alpine pinnacle peak centered at (-1950, -2350) rising cleanly to ~680 m
  const dAlp = Math.hypot(x + 1950, z + 2350);
  if (dAlp < 1400) {
    const tAlp = Math.exp(-(dAlp * dAlp) / (580 * 580));
    const flatTop = dAlp < 22 ? 1.0 : clamp(1 - (dAlp - 22) / 140, 0, 1);
    const targetAlp = 680.0 - 0.35 * Math.max(0, dAlp - 22);
    h = h * (1 - tAlp) + Math.max(h, targetAlp) * tAlp;
    if (dAlp < 26) h = h * (1 - flatTop) + 679.9 * flatTop;
  }

  // Hospital headland around (1450, -980)
  const dHosp = Math.hypot(x - 1450, z + 980);
  if (dHosp < 420) {
    const tH = Math.exp(-(dHosp * dHosp) / (190 * 190));
    h = h * (1 - tH) + 18.0 * tH;
  }

  // Smoothly blend flat airport plateau at 4.5 m
  h = h * (1 - airportBlend) + RUNWAY_ENRK.elevation * airportBlend;

  return h;
}

export function getRigMotion(timeSec: number): { dy: number; pitch: number; roll: number; vy: number } {
  const dy = 0.38 * Math.sin(timeSec * 0.85) + 0.18 * Math.cos(timeSec * 1.35);
  const vy = 0.38 * 0.85 * Math.cos(timeSec * 0.85) - 0.18 * 1.35 * Math.sin(timeSec * 1.35);
  const pitch = 0.022 * Math.sin(timeSec * 0.72);
  const roll = 0.028 * Math.cos(timeSec * 0.91);
  return { dy, pitch, roll, vy };
}

export interface ShipPose {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  headingRad: number;
  headingDeg: number;
  pitch: number;
  roll: number;
  deckX: number;
  deckY: number;
  deckZ: number;
}

/**
 * Computes steaming pose & aft helideck coordinates for Coast Guard Frigate KV Nordkapp
 * patrolling the deep fjord channel at ~7.5 m/s (14.6 kt).
 */
// Coast Guard Frigate KV Nordkapp geometric & sea-state constants
const SHIP_DECK_LENGTH_HALF_M = 10.5;
const SHIP_DECK_WIDTH_HALF_M = 7.8;
const SHIP_DECK_RADIUS_BOUND_M = 13.5;
const SHIP_DECK_HEIGHT_M = 5.4;
const SHIP_PATROL_OMEGA = 0.0105; // rad/s (~7.87 m/s = 15.3 kt cruise)
const SHIP_HEAVE_AMP_M = 0.24;
const SHIP_PITCH_AMP_RAD = 0.016;
const SHIP_ROLL_AMP_RAD = 0.024;

export function getShipPose(timeSec: number): ShipPose {
  const w = SHIP_PATROL_OMEGA;
  const ax = 750;
  const az = 70;
  const cx = 80;
  const cz = -585;

  const x = cx + ax * Math.sin(w * timeSec);
  const z = cz + az * Math.cos(w * timeSec);
  const vx = ax * w * Math.cos(w * timeSec);
  const vz = -az * w * Math.sin(w * timeSec);

  const headingRad = Math.atan2(vx, -vz); // 0 = North (-Z), +90deg = East (+X)
  const headingDeg = ((headingRad * 180) / Math.PI + 360) % 360;

  const dy = SHIP_HEAVE_AMP_M * Math.sin(timeSec * 1.05);
  const vy = SHIP_HEAVE_AMP_M * 1.05 * Math.cos(timeSec * 1.05);
  const pitch = SHIP_PITCH_AMP_RAD * Math.sin(timeSec * 0.88);
  const roll = SHIP_ROLL_AMP_RAD * Math.cos(timeSec * 1.12);

  // Aft flight deck center sits 24 m astern of ship center
  const fwdX = Math.sin(headingRad);
  const fwdZ = -Math.cos(headingRad);
  const deckX = x - fwdX * 24;
  const deckZ = z - fwdZ * 24;
  const deckY = SHIP_DECK_HEIGHT_M + dy;

  return { x, y: dy, z, vx, vy, vz, headingRad, headingDeg, pitch, roll, deckX, deckY, deckZ };
}

/**
 * Shared deterministic surface collider for BOTH 240 Hz skids/gear/IGE physics AND 3D terrain mesh!
 */
export function sampleWorldSurface(x: number, z: number, timeSec: number): SurfaceSample {
  // 0. Check steaming Coast Guard Frigate KV Nordkapp aft flight deck
  const ship = getShipPose(timeSec);
  const dxS = x - ship.deckX;
  const dzS = z - ship.deckZ;
  if (Math.hypot(dxS, dzS) <= SHIP_DECK_RADIUS_BOUND_M) {
    // Rotate horizontal offset into ship local deck frame to test rectangular flight deck
    const sinH = Math.sin(ship.headingRad);
    const cosH = Math.cos(ship.headingRad);
    const localLong = dxS * sinH - dzS * cosH; // + along bow
    const localLat = dxS * cosH + dzS * sinH; // + along starboard
    if (Math.abs(localLong) <= SHIP_DECK_LENGTH_HALF_M && Math.abs(localLat) <= SHIP_DECK_WIDTH_HALF_M) {
      const deckH = ship.deckY + localLat * Math.sin(ship.roll) - localLong * Math.sin(ship.pitch);
      const normal = vec3(-Math.sin(ship.roll) * cosH, 1, Math.sin(ship.pitch) * cosH);
      const len = Math.hypot(normal.x, normal.y, normal.z);
      return {
        height: deckH,
        normal: { x: normal.x / len, y: normal.y / len, z: normal.z / len },
        surfaceType: 'rig',
        platformVelocity: vec3(ship.vx, ship.vy, ship.vz),
        platformId: 'SHIP',
      };
    }
  }

  // 1. Check elevated / built helipads
  for (const pad of HELIPADS) {
    const dx = x - pad.x;
    const dz = z - pad.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= pad.radius) {
      if (pad.isMovingRig) {
        const mot = getRigMotion(timeSec);
        const deckY = pad.y + mot.dy + dx * Math.sin(mot.roll) - dz * Math.sin(mot.pitch);
        const normal = vec3(-Math.sin(mot.roll), 1, Math.sin(mot.pitch));
        const len = Math.hypot(normal.x, normal.y, normal.z);
        return {
          height: deckY,
          normal: { x: normal.x / len, y: normal.y / len, z: normal.z / len },
          surfaceType: 'rig',
          platformVelocity: vec3(0, mot.vy, 0),
          platformId: pad.id,
        };
      }
      return {
        height: pad.y,
        normal: vec3(0, 1, 0),
        surfaceType: 'helipad',
        platformId: pad.id,
      };
    }
  }

  // 2. Check ENRK runway & apron
  if (Math.abs(x) <= RUNWAY_ENRK.length * 0.5 + 30 && Math.abs(z) <= 105) {
    return {
      height: RUNWAY_ENRK.elevation,
      normal: vec3(0, 1, 0),
      surfaceType: 'runway',
      platformId: 'ENRK',
    };
  }

  // 3. Natural terrain vs fjord sea level (y = 0)
  const h = getNaturalTerrainHeight(x, z);
  if (h <= 0.0) {
    return {
      height: 0.0,
      normal: vec3(0, 1, 0),
      surfaceType: 'water',
    };
  }

  // Finite-difference terrain normal
  const eps = 1.5;
  const hx1 = getNaturalTerrainHeight(x + eps, z);
  const hx0 = getNaturalTerrainHeight(x - eps, z);
  const hz1 = getNaturalTerrainHeight(x, z + eps);
  const hz0 = getNaturalTerrainHeight(x, z - eps);
  const nx = (hx0 - hx1) / (2 * eps);
  const nz = (hz0 - hz1) / (2 * eps);
  const len = Math.hypot(nx, 1, nz);
  return {
    height: h,
    normal: { x: nx / len, y: 1 / len, z: nz / len },
    surfaceType: h > 420 ? 'snow' : 'terrain',
  };
}
