import { clamp, lerp, quatNormalize, type Quat, type Vec3 } from '../physics/math3d';

export interface ReplayFrame {
  timeSec: number;
  kind: 'helicopter' | 'airplane';
  pos: Vec3;
  vel: Vec3;
  quat: Quat;
  nrNorm: number;
  ngNorm: number;
  torquePct: number;
  beta0: number;
  beta1c: number;
  beta1s: number;
  rotorThrustN: number;
  aglMeters: number;
  iasMs: number;
  vsiMs: number;
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
  propRpm: number;
  flapsNorm: number;
  roll: number;
  pitch: number;
  collective: number;
  yaw: number;
}

const MIN_SAMPLE_INTERVAL_SEC = 1 / 60; // Guarantees >= 45s ring buffer regardless of monitor refresh rate

function slerpQuat(qa: Quat, qb: Quat, t: number): Quat {
  let bx = qb.x, by = qb.y, bz = qb.z, bw = qb.w;
  let cosHalf = qa.x * bx + qa.y * by + qa.z * bz + qa.w * bw;
  if (cosHalf < 0) {
    cosHalf = -cosHalf;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  if (cosHalf >= 0.9995) {
    return quatNormalize({
      x: lerp(qa.x, bx, t),
      y: lerp(qa.y, by, t),
      z: lerp(qa.z, bz, t),
      w: lerp(qa.w, bw, t),
    });
  }
  const halfTheta = Math.acos(clamp(cosHalf, -1, 1));
  const sinHalf = Math.sqrt(1 - cosHalf * cosHalf);
  const ratioA = Math.sin((1 - t) * halfTheta) / sinHalf;
  const ratioB = Math.sin(t * halfTheta) / sinHalf;
  return {
    x: qa.x * ratioA + bx * ratioB,
    y: qa.y * ratioA + by * ratioB,
    z: qa.z * ratioA + bz * ratioB,
    w: qa.w * ratioA + bw * ratioB,
  };
}

function lerpAngleDeg(a: number, b: number, t: number): number {
  let diff = ((b - a + 540) % 360) - 180;
  return (a + diff * t + 360) % 360;
}

/**
 * Pure Black-Box Flight Data Recorder supporting a 60 Hz rate-limited 2,700-frame ring buffer (45s)
 * and smooth linear/SLERP replay sampling without mutating recorded history.
 */
export class FlightRecorder {
  private frames: ReplayFrame[] = [];
  private replaying = false;
  private cursorSec = 0;
  private paused = false;
  private speed = 1.0;

  constructor(private readonly maxFrames = 2700) {}

  public clear(): void {
    this.frames = [];
    this.replaying = false;
    this.cursorSec = 0;
    this.paused = false;
  }

  public recordFrame(frame: ReplayFrame): void {
    if (this.replaying) return;
    const prev = this.frames[this.frames.length - 1];
    if (prev && frame.timeSec - prev.timeSec < MIN_SAMPLE_INTERVAL_SEC - 1e-4) {
      return;
    }
    this.frames.push({
      ...frame,
      pos: { ...frame.pos },
      vel: { ...frame.vel },
      quat: { ...frame.quat },
    });
    if (this.frames.length > this.maxFrames) {
      this.frames.shift();
    }
  }

  public getFrameCount(): number {
    return this.frames.length;
  }

  public getDuration(): number {
    if (this.frames.length < 2) return 0;
    return Math.max(0, this.frames[this.frames.length - 1].timeSec - this.frames[0].timeSec);
  }

  public isReplaying(): boolean {
    return this.replaying;
  }

  public getCursorSec(): number {
    return this.cursorSec;
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public getSpeed(): number {
    return this.speed;
  }

  public setPaused(p: boolean): void {
    this.paused = p;
  }

  public setSpeed(s: number): void {
    this.speed = clamp(s, 0.25, 2.0);
  }

  public seek(offsetSec: number): void {
    this.cursorSec = clamp(offsetSec, 0, this.getDuration());
  }

  public enterReplay(): boolean {
    if (this.frames.length < 2) return false;
    this.replaying = true;
    this.paused = false;
    this.cursorSec = 0;
    return true;
  }

  public exitReplay(): void {
    this.replaying = false;
    this.paused = false;
  }

  public stepReplay(dt: number): ReplayFrame | null {
    if (!this.replaying) return null;
    const dur = this.getDuration();
    if (!this.paused) {
      this.cursorSec += dt * this.speed;
      if (this.cursorSec > dur) {
        this.cursorSec = 0;
      }
    }
    return this.sampleAt(this.cursorSec);
  }

  public sampleAt(offsetSec: number): ReplayFrame | null {
    if (this.frames.length === 0) return null;
    if (this.frames.length === 1) return this.frames[0];

    const tStart = this.frames[0].timeSec;
    const tQuery = clamp(tStart + offsetSec, tStart, this.frames[this.frames.length - 1].timeSec);

    let lo = 0;
    let hi = this.frames.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (this.frames[mid].timeSec <= tQuery) lo = mid;
      else hi = mid;
    }

    const a = this.frames[lo];
    const b = this.frames[hi];
    const span = Math.max(1e-6, b.timeSec - a.timeSec);
    const alpha = clamp((tQuery - a.timeSec) / span, 0, 1);

    return {
      timeSec: tQuery,
      kind: alpha < 0.5 ? a.kind : b.kind,
      pos: {
        x: lerp(a.pos.x, b.pos.x, alpha),
        y: lerp(a.pos.y, b.pos.y, alpha),
        z: lerp(a.pos.z, b.pos.z, alpha),
      },
      vel: {
        x: lerp(a.vel.x, b.vel.x, alpha),
        y: lerp(a.vel.y, b.vel.y, alpha),
        z: lerp(a.vel.z, b.vel.z, alpha),
      },
      quat: slerpQuat(a.quat, b.quat, alpha),
      nrNorm: lerp(a.nrNorm, b.nrNorm, alpha),
      ngNorm: lerp(a.ngNorm, b.ngNorm, alpha),
      torquePct: lerp(a.torquePct, b.torquePct, alpha),
      beta0: lerp(a.beta0, b.beta0, alpha),
      beta1c: lerp(a.beta1c, b.beta1c, alpha),
      beta1s: lerp(a.beta1s, b.beta1s, alpha),
      rotorThrustN: lerp(a.rotorThrustN, b.rotorThrustN, alpha),
      aglMeters: lerp(a.aglMeters, b.aglMeters, alpha),
      iasMs: lerp(a.iasMs, b.iasMs, alpha),
      vsiMs: lerp(a.vsiMs, b.vsiMs, alpha),
      headingDeg: lerpAngleDeg(a.headingDeg, b.headingDeg, alpha),
      pitchDeg: lerp(a.pitchDeg, b.pitchDeg, alpha),
      rollDeg: lerp(a.rollDeg, b.rollDeg, alpha),
      propRpm: lerp(a.propRpm, b.propRpm, alpha),
      flapsNorm: lerp(a.flapsNorm, b.flapsNorm, alpha),
      roll: lerp(a.roll, b.roll, alpha),
      pitch: lerp(a.pitch, b.pitch, alpha),
      collective: lerp(a.collective, b.collective, alpha),
      yaw: lerp(a.yaw, b.yaw, alpha),
    };
  }
}
