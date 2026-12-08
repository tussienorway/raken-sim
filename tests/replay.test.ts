import { describe, expect, it } from 'vitest';
import { FlightRecorder, type ReplayFrame } from '../src/replay/flightRecorder';
import { quatFromEulerYXZ, vec3 } from '../src/physics/math3d';

function makeFrame(t: number, x: number, yawDeg: number, nrNorm = 1.0): ReplayFrame {
  return {
    timeSec: t,
    kind: 'helicopter',
    pos: vec3(x, 10 + t, 0),
    vel: vec3(10, 1, 0),
    quat: quatFromEulerYXZ((-yawDeg * Math.PI) / 180, 0, 0),
    nrNorm,
    ngNorm: 1.0,
    torquePct: 55,
    beta0: 0.04,
    beta1c: 0.02,
    beta1s: -0.01,
    rotorThrustN: 16200,
    aglMeters: 5.5 + t,
    iasMs: 12,
    vsiMs: 1.0,
    headingDeg: yawDeg,
    pitchDeg: 0,
    rollDeg: 0,
    propRpm: 0,
    flapsNorm: 0,
    roll: 0.1,
    pitch: -0.2,
    collective: 0.65,
    yaw: 0.05,
  };
}

describe('Black-Box Flight Data Recorder & Interpolated Replay', () => {
  it('enforces bounded ring buffer capacity (maxFrames) while preserving newest frames', () => {
    const rec = new FlightRecorder(10);
    for (let i = 0; i < 15; i++) {
      rec.recordFrame(makeFrame(i * 0.1, i, 0));
    }
    expect(rec.getFrameCount()).toBe(10);
    expect(rec.getDuration()).toBeCloseTo(0.9, 5);
    const first = rec.sampleAt(0);
    expect(first?.pos.x).toBeCloseTo(5, 4);
  });

  it('rate-limits sampling to 60 Hz so 2,700 frames cover at least 45 seconds regardless of FPS', () => {
    const rec = new FlightRecorder(2700);
    for (let i = 0; i < 144; i++) {
      rec.recordFrame(makeFrame(i / 144, i, 0));
    }
    expect(rec.getFrameCount()).toBeLessThanOrEqual(61);
  });

  it('linearly interpolates position and slerps quaternion smoothly at midpoints', () => {
    const rec = new FlightRecorder(100);
    rec.recordFrame(makeFrame(0.0, 0, 0, 0.96));
    rec.recordFrame(makeFrame(1.0, 100, 90, 1.04));

    const mid = rec.sampleAt(0.5);
    expect(mid).not.toBeNull();
    expect(mid!.pos.x).toBeCloseTo(50, 2);
    expect(mid!.nrNorm).toBeCloseTo(1.0, 4);
    expect(mid!.headingDeg).toBeCloseTo(45, 2);
    expect(Math.abs(mid!.quat.y)).toBeCloseTo(Math.sin(Math.PI / 8), 3);
  });

  it('tracks replay playback cursor, speed, pause, and exit state cleanly', () => {
    const rec = new FlightRecorder(100);
    rec.recordFrame(makeFrame(0.0, 0, 0));
    rec.recordFrame(makeFrame(2.0, 20, 0));

    expect(rec.isReplaying()).toBe(false);
    rec.enterReplay();
    expect(rec.isReplaying()).toBe(true);
    expect(rec.getCursorSec()).toBeCloseTo(0, 4);

    rec.stepReplay(1.0);
    expect(rec.getCursorSec()).toBeCloseTo(1.0, 4);
    rec.setPaused(true);
    rec.stepReplay(0.5);
    expect(rec.getCursorSec()).toBeCloseTo(1.0, 4);

    rec.exitReplay();
    expect(rec.isReplaying()).toBe(false);
  });
});
