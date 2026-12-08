import { describe, expect, it } from 'vitest';
import {
  applyDeadzoneAndExpo,
  applyForceTrim,
  autoTareFromSnapshot,
  captureForceTrim,
  createDefaultCalibration,
  createEmptyForceTrim,
  decodeFlightModeFromButtons,
  expandDynamicStops,
  mapAxisValue,
  resetForceTrim,
} from '../src/input/calibration';

describe('RealFlight InterLink Plus Calibration & Mapping', () => {
  it('auto-tares spring-centered axes (roll, pitch, yaw) without centering collective', () => {
    const def = createDefaultCalibration();
    const tared = autoTareFromSnapshot(def, {
      '0': 109,
      '1': 150,
      '2': 123,
      '3': 92,
      '4': 124,
    });

    expect(tared.autoTared).toBe(true);
    expect(tared.axes.roll.center).toBe(109);
    expect(tared.axes.pitch.center).toBe(150);
    expect(tared.axes.yaw.center).toBe(124);
    // Collective and rotary must NEVER be auto-centered to a resting stick snapshot
    expect(tared.axes.collective.center).toBe(127.5);
    expect(mapAxisValue(109, tared.axes.roll)).toBe(0);
    expect(mapAxisValue(150, tared.axes.pitch)).toBe(0);
    expect(mapAxisValue(124, tared.axes.yaw)).toBe(0);
  });

  it('bypasses joydev flat=15 deadzone and preserves fine cyclic resolution near center', () => {
    const def = createDefaultCalibration();
    const tared = autoTareFromSnapshot(def, { '0': 109, '1': 150, '4': 124 });
    // +4 raw counts away from 109 would be dead in joydev (flat=15), must produce non-zero output here
    const fineInput = mapAxisValue(113, tared.axes.roll);
    expect(fineInput).toBeGreaterThan(0.01);
    expect(fineInput).toBeLessThan(0.15);
  });

  it('dynamically expands soft stops when physical stick reaches mechanical limits', () => {
    const def = createDefaultCalibration();
    const tared = autoTareFromSnapshot(def, { '0': 109, '1': 150, '2': 123, '4': 124 });
    expect(tared.axes.roll.min).toBe(40);
    expandDynamicStops(tared, { '0': 12, '1': 244, '2': 18 });
    expect(tared.axes.roll.min).toBe(12);
    expect(tared.axes.pitch.max).toBe(244);
    expect(tared.axes.collective.min).toBe(18);
    expect(mapAxisValue(12, tared.axes.roll)).toBe(-1);
    expect(mapAxisValue(244, tared.axes.pitch)).toBe(1);
  });

  it('applies smooth expo curve preserving sign and monotonicity', () => {
    const a = applyDeadzoneAndExpo(0.3, 0.015, 0.22);
    const b = applyDeadzoneAndExpo(0.7, 0.015, 0.22);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(applyDeadzoneAndExpo(-0.5, 0.015, 0.22)).toBeLessThan(0);
  });

  it('decodes 3-position flight mode switch accurately', () => {
    const { buttons } = createDefaultCalibration();
    expect(decodeFlightModeFromButtons({ '291': false, '292': true }, buttons)).toBe('helisas');
    expect(decodeFlightModeFromButtons({ '291': false, '292': false }, buttons)).toBe('raw');
    expect(decodeFlightModeFromButtons({ '291': true, '292': false }, buttons)).toBe('idleup3d');
  });

  it('captures, applies, clamps, and resets helicopter Force Trim cleanly', () => {
    const empty = createEmptyForceTrim();
    expect(empty.active).toBe(false);

    const captured = captureForceTrim(0.12, -0.25, 0.08);
    expect(captured.active).toBe(true);

    // Neutral stick outputs captured trim offset
    const neutralOut = applyForceTrim({ roll: 0, pitch: 0, yaw: 0 }, captured);
    expect(neutralOut.roll).toBeCloseTo(0.12, 4);
    expect(neutralOut.pitch).toBeCloseTo(-0.25, 4);
    expect(neutralOut.yaw).toBeCloseTo(0.08, 4);

    // Full stick deflection still reaches [-1, +1] bounds cleanly
    const fullDeflect = applyForceTrim({ roll: 1, pitch: -1, yaw: 1 }, captured);
    expect(fullDeflect.roll).toBe(1);
    expect(fullDeflect.pitch).toBe(-1);
    expect(fullDeflect.yaw).toBe(1);

    const cleared = resetForceTrim();
    expect(cleared.active).toBe(false);
    expect(applyForceTrim({ roll: 0, pitch: 0, yaw: 0 }, cleared)).toEqual({
      roll: 0,
      pitch: 0,
      yaw: 0,
    });
  });
});
