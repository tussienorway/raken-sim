export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export const VEC_ZERO: Vec3 = { x: 0, y: 0, z: 0 };

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function add3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale3(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function lenSq3(v: Vec3): number {
  return v.x * v.x + v.y * v.y + v.z * v.z;
}

export function len3(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z);
  return l > 1e-8 ? { x: v.x / l, y: v.y / l, z: v.z / l } : { x: 0, y: 0, z: 0 };
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function quatIdentity(): Quat {
  return { x: 0, y: 0, z: 0, w: 1 };
}

export function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q.x, q.y, q.z, q.w);
  if (l < 1e-10) return { x: 0, y: 0, z: 0, w: 1 };
  return { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l };
}

export function quatConjugate(q: Quat): Quat {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

export function quatMul(a: Quat, b: Quat): Quat {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}

export function quatRotateVec(q: Quat, v: Vec3): Vec3 {
  const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
  const ix = qw * v.x + qy * v.z - qz * v.y;
  const iy = qw * v.y + qz * v.x - qx * v.z;
  const iz = qw * v.z + qx * v.y - qy * v.x;
  const iw = -qx * v.x - qy * v.y - qz * v.z;
  return {
    x: ix * qw + iw * -qx + iy * -qz - iz * -qy,
    y: iy * qw + iw * -qy + iz * -qx - ix * -qz,
    z: iz * qw + iw * -qz + ix * -qy - iy * -qx,
  };
}

export function quatInvRotateVec(q: Quat, v: Vec3): Vec3 {
  return quatRotateVec(quatConjugate(q), v);
}

/**
 * Exact exponential-map quaternion integration for body-frame angular velocity omegaBody.
 */
export function quatIntegrateBodyOmega(q: Quat, omegaBody: Vec3, dt: number): Quat {
  const ang = Math.hypot(omegaBody.x, omegaBody.y, omegaBody.z) * dt;
  if (ang < 1e-9) {
    return quatNormalize({
      x: q.x + 0.5 * dt * (q.w * omegaBody.x + q.y * omegaBody.z - q.z * omegaBody.y),
      y: q.y + 0.5 * dt * (q.w * omegaBody.y - q.x * omegaBody.z + q.z * omegaBody.x),
      z: q.z + 0.5 * dt * (q.w * omegaBody.z + q.x * omegaBody.y - q.y * omegaBody.x),
      w: q.w - 0.5 * dt * (q.x * omegaBody.x + q.y * omegaBody.y + q.z * omegaBody.z),
    });
  }
  const half = 0.5 * ang;
  const s = Math.sin(half) / (ang / dt);
  const dq: Quat = {
    x: omegaBody.x * s,
    y: omegaBody.y * s,
    z: omegaBody.z * s,
    w: Math.cos(half),
  };
  return quatNormalize(quatMul(q, dq));
}

export function quatFromEulerYXZ(yawRad: number, pitchRad: number, rollRad: number): Quat {
  const cy = Math.cos(yawRad * 0.5), sy = Math.sin(yawRad * 0.5);
  const cp = Math.cos(pitchRad * 0.5), sp = Math.sin(pitchRad * 0.5);
  const cr = Math.cos(rollRad * 0.5), sr = Math.sin(rollRad * 0.5);
  return quatNormalize({
    x: cy * sp * cr + sy * cp * sr,
    y: sy * cp * cr - cy * sp * sr,
    z: cy * cp * sr - sy * sp * cr,
    w: cy * cp * cr + sy * sp * sr,
  });
}

/**
 * Returns heading (0 = North/-Z, +90deg = East/+X), pitch (+ = nose up), roll (+ = right wing down) in radians.
 */
export function eulerFromQuat(q: Quat): { heading: number; pitch: number; roll: number } {
  const fwd = quatRotateVec(q, { x: 0, y: 0, z: -1 });
  const up = quatRotateVec(q, { x: 0, y: 1, z: 0 });
  const right = quatRotateVec(q, { x: 1, y: 0, z: 0 });

  const heading = Math.atan2(fwd.x, -fwd.z);
  const pitch = Math.asin(clamp(fwd.y, -1, 1));
  const worldUp = { x: 0, y: 1, z: 0 };
  const roll = Math.atan2(-dot3(right, worldUp), Math.max(1e-5, dot3(up, worldUp)));
  return { heading, pitch, roll };
}
