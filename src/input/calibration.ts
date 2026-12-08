export type LogicalAxisName = 'roll' | 'pitch' | 'collective' | 'yaw' | 'rotary';

export type FlightMode = 'helisas' | 'raw' | 'idleup3d';

export interface ForceTrimState {
  active: boolean;
  roll: number;
  pitch: number;
  yaw: number;
}

export function createEmptyForceTrim(): ForceTrimState {
  return { active: false, roll: 0, pitch: 0, yaw: 0 };
}

export function captureForceTrim(roll: number, pitch: number, yaw: number): ForceTrimState {
  return {
    active: true,
    roll: Math.max(-0.85, Math.min(0.85, roll)),
    pitch: Math.max(-0.85, Math.min(0.85, pitch)),
    yaw: Math.max(-0.85, Math.min(0.85, yaw)),
  };
}

export function resetForceTrim(): ForceTrimState {
  return createEmptyForceTrim();
}

export function applyForceTrim(
  raw: { roll: number; pitch: number; yaw: number },
  trim: ForceTrimState
): { roll: number; pitch: number; yaw: number } {
  if (!trim.active) return { ...raw };
  return {
    roll: Math.max(-1, Math.min(1, raw.roll + trim.roll)),
    pitch: Math.max(-1, Math.min(1, raw.pitch + trim.pitch)),
    yaw: Math.max(-1, Math.min(1, raw.yaw + trim.yaw)),
  };
}

export interface AxisCalibration {
  /** Evdev ABS axis code as string, e.g. '0', '1', '2', '3', '4' */
  code: string;
  min: number;
  center: number;
  max: number;
  invert: boolean;
  deadzone: number; // 0..0.15
  expo: number; // 0..0.6
  bipolar: boolean;
}

export interface ButtonMapping {
  resetButton: string; // default '290'
  modeSwitchLow: string; // default '291'
  modeSwitchHigh: string; // default '292'
  autorotationSwitch: string; // default '288'
  cameraButton: string; // default '289'
}

export interface InterlinkCalibration {
  version: number;
  autoTared: boolean;
  axes: Record<LogicalAxisName, AxisCalibration>;
  buttons: ButtonMapping;
}

export interface NormalizedControls {
  /** Cyclic Roll / Aileron [-1, +1] (+1 = right) */
  roll: number;
  /** Cyclic Pitch / Elevator [-1, +1] (+1 = pull back / nose up, -1 = push forward / nose down) */
  pitch: number;
  /** Collective / Throttle [0, 1] (0 = bottom/min, 1 = top/max) */
  collective: number;
  /** Anti-torque Pedals / Rudder [-1, +1] (+1 = right pedal / nose right) */
  yaw: number;
  /** Top rotary knob [0, 1] (Flaps / Trim / Governor) */
  rotary: number;
  /** Flight mode decoded from switch or manual override */
  flightMode: FlightMode;
  /** Engine cut / Autorotation switch */
  engineCut: boolean;
  /** True only on rising edge after initial snapshot */
  resetTriggered: boolean;
  /** True only on rising edge after initial snapshot */
  cameraTriggered: boolean;
}

export function createDefaultCalibration(): InterlinkCalibration {
  return {
    version: 1,
    autoTared: false,
    axes: {
      roll: {
        code: '0',
        min: 40,
        center: 127.5,
        max: 215,
        invert: false,
        deadzone: 0.015,
        expo: 0.22,
        bipolar: true,
      },
      pitch: {
        code: '1',
        min: 40,
        center: 127.5,
        max: 215,
        invert: false,
        deadzone: 0.015,
        expo: 0.22,
        bipolar: true,
      },
      collective: {
        code: '2',
        min: 38,
        center: 127.5,
        max: 218,
        invert: true,
        deadzone: 0.0,
        expo: 0.0,
        bipolar: false,
      },
      yaw: {
        code: '4',
        min: 40,
        center: 127.5,
        max: 215,
        invert: false,
        deadzone: 0.018,
        expo: 0.18,
        bipolar: true,
      },
      rotary: {
        code: '3',
        min: 20,
        center: 127.5,
        max: 235,
        invert: false,
        deadzone: 0.0,
        expo: 0.0,
        bipolar: false,
      },
    },
    buttons: {
      resetButton: '290',
      modeSwitchLow: '291',
      modeSwitchHigh: '292',
      autorotationSwitch: '288',
      cameraButton: '289',
    },
  };
}

export function cloneCalibration(cal: InterlinkCalibration): InterlinkCalibration {
  return JSON.parse(JSON.stringify(cal)) as InterlinkCalibration;
}

/**
 * Auto-tares ONLY spring-centered bipolar axes (roll, pitch, yaw) from an initial
 * resting hardware snapshot if resting values lie within the plausible stick center window [70, 185].
 * Never auto-centers non-spring collective/throttle or rotary knob.
 */
export function autoTareFromSnapshot(
  cal: InterlinkCalibration,
  rawAxes: Record<string, number>
): InterlinkCalibration {
  const next = cloneCalibration(cal);
  const centeredAxes: LogicalAxisName[] = ['roll', 'pitch', 'yaw'];
  for (const name of centeredAxes) {
    const cfg = next.axes[name];
    const raw = rawAxes[cfg.code];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 70 && raw <= 185) {
      cfg.center = raw;
      cfg.min = Math.min(cfg.min, raw - 68, 48);
      cfg.max = Math.max(cfg.max, raw + 68, 208);
    }
  }
  next.autoTared = true;
  return next;
}

/**
 * Dynamically expands soft min/max stops whenever a physical gimbal moves beyond
 * the current estimated stops, preserving full resolution without clipping.
 */
export function expandDynamicStops(
  cal: InterlinkCalibration,
  rawAxes: Record<string, number>
): void {
  const names: LogicalAxisName[] = ['roll', 'pitch', 'collective', 'yaw', 'rotary'];
  for (const name of names) {
    const cfg = cal.axes[name];
    const raw = rawAxes[cfg.code];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    if (raw < cfg.min) cfg.min = raw;
    if (raw > cfg.max) cfg.max = raw;
  }
}

export function applyDeadzoneAndExpo(value: number, deadzone: number, expo: number): number {
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  if (abs <= deadzone) return 0;
  const scaled = Math.min(1, (abs - deadzone) / Math.max(1e-4, 1 - deadzone));
  const curved = (1 - expo) * scaled + expo * scaled * scaled * scaled;
  return sign * curved;
}

export function mapAxisValue(raw: number | undefined, cfg: AxisCalibration): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return cfg.bipolar ? 0 : 0.5;
  }
  if (cfg.bipolar) {
    let norm: number;
    if (raw >= cfg.center) {
      const span = Math.max(8, cfg.max - cfg.center);
      norm = (raw - cfg.center) / span;
    } else {
      const span = Math.max(8, cfg.center - cfg.min);
      norm = (raw - cfg.center) / span;
    }
    norm = Math.max(-1, Math.min(1, norm));
    if (cfg.invert) norm = -norm;
    return applyDeadzoneAndExpo(norm, cfg.deadzone, cfg.expo);
  } else {
    const span = Math.max(8, cfg.max - cfg.min);
    let norm = (raw - cfg.min) / span;
    norm = Math.max(0, Math.min(1, norm));
    if (cfg.invert) norm = 1 - norm;
    return norm;
  }
}

export function decodeFlightModeFromButtons(
  buttons: Record<string, boolean>,
  mapping: ButtonMapping
): FlightMode {
  const low = Boolean(buttons[mapping.modeSwitchLow]);
  const high = Boolean(buttons[mapping.modeSwitchHigh]);
  if (high && !low) return 'helisas';
  if (!low && !high) return 'raw';
  return 'idleup3d';
}
