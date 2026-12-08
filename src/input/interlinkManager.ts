import {
  applyForceTrim,
  autoTareFromSnapshot,
  captureForceTrim,
  cloneCalibration,
  createDefaultCalibration,
  createEmptyForceTrim,
  decodeFlightModeFromButtons,
  expandDynamicStops,
  mapAxisValue,
  resetForceTrim,
  type FlightMode,
  type ForceTrimState,
  type InterlinkCalibration,
  type LogicalAxisName,
  type NormalizedControls,
} from './calibration';

export interface HardwareStatus {
  connected: boolean;
  source: 'evdev' | 'gamepad' | 'keyboard';
  name: string;
  vidPid: string;
  device: string;
  packetCount: number;
  rawAxes: Record<string, number>;
  rawButtons: Record<string, boolean>;
}

export class InterlinkManager {
  private calibration: InterlinkCalibration = createDefaultCalibration();
  private userHasSavedCalibration = false;
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private prevButtons: Record<string, boolean> = {};
  private snapshotPrimed = false;
  private initialModeSwitchSignature = '';
  private manualFlightModeOverride: FlightMode | null = null;
  private manualEngineCutOverride: boolean | null = null;
  private initialAuthSwitchValue: boolean | null = null;

  private hardware: HardwareStatus = {
    connected: false,
    source: 'keyboard',
    name: 'Tastatur / Mus (venter på InterLink)',
    vidPid: '',
    device: '',
    packetCount: 0,
    rawAxes: {},
    rawButtons: {},
  };

  private keysDown = new Set<string>();
  private kbCollective = 0.0;
  private kbRotary = 0.0;
  private pendingReset = false;
  private pendingCamera = false;
  private forceTrim: ForceTrimState = createEmptyForceTrim();
  private lastTrimmedOut = { roll: 0, pitch: 0, yaw: 0 };
  private testControlsOverride: Partial<NormalizedControls> | null = null;
  private onUpdateCallbacks = new Set<() => void>();
  private gamepadIndex: number | null = null;
  private destroyed = false;

  constructor() {
    this.setupKeyboard();
    this.setupGamepadFallback();
  }

  public async init(): Promise<void> {
    await this.loadSavedCalibration();
    this.connectWebSocket();
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  public onUpdate(cb: () => void): () => void {
    this.onUpdateCallbacks.add(cb);
    return () => this.onUpdateCallbacks.delete(cb);
  }

  private notifyUpdate(): void {
    for (const cb of this.onUpdateCallbacks) cb();
  }

  public getCalibration(): InterlinkCalibration {
    return this.calibration;
  }

  public getHardwareStatus(): HardwareStatus {
    return this.hardware;
  }

  public async loadSavedCalibration(): Promise<void> {
    try {
      const res = await fetch('/api/calibration');
      if (!res.ok) return;
      const data = (await res.json()) as { calibration?: InterlinkCalibration | null };
      if (data.calibration && data.calibration.axes) {
        this.calibration = data.calibration;
        this.userHasSavedCalibration = true;
      }
    } catch {
      // Ignore offline/unit test fetch failure
    }
  }

  public async saveCalibration(cal: InterlinkCalibration): Promise<boolean> {
    this.calibration = cloneCalibration(cal);
    this.userHasSavedCalibration = true;
    try {
      const res = await fetch('/api/calibration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.calibration),
      });
      this.notifyUpdate();
      return res.ok;
    } catch {
      return false;
    }
  }

  public async resetCalibrationToDefaults(): Promise<void> {
    this.calibration = createDefaultCalibration();
    this.userHasSavedCalibration = false;
    if (this.hardware.connected && Object.keys(this.hardware.rawAxes).length > 0) {
      this.calibration = autoTareFromSnapshot(this.calibration, this.hardware.rawAxes);
    }
    try {
      await fetch('/api/calibration', { method: 'DELETE' });
    } catch {
      // ignore
    }
    this.notifyUpdate();
  }

  public tareCenterNow(): void {
    if (Object.keys(this.hardware.rawAxes).length > 0) {
      const next = cloneCalibration(this.calibration);
      const centered: LogicalAxisName[] = ['roll', 'pitch', 'yaw'];
      for (const name of centered) {
        const cfg = next.axes[name];
        const raw = this.hardware.rawAxes[cfg.code];
        if (typeof raw === 'number') {
          cfg.center = raw;
          cfg.min = Math.min(cfg.min, raw - 65);
          cfg.max = Math.max(cfg.max, raw + 65);
        }
      }
      next.autoTared = true;
      void this.saveCalibration(next);
    }
  }

  public setManualFlightMode(mode: FlightMode): void {
    this.manualFlightModeOverride = mode;
    this.notifyUpdate();
  }

  public cycleFlightMode(): FlightMode {
    const order: FlightMode[] = ['helisas', 'raw', 'idleup3d'];
    const current = this.getActiveFlightMode();
    const next = order[(order.indexOf(current) + 1) % order.length];
    this.manualFlightModeOverride = next;
    this.notifyUpdate();
    return next;
  }

  public setEngineCut(cut: boolean): void {
    this.manualEngineCutOverride = cut;
    this.notifyUpdate();
  }

  public toggleEngineCut(): boolean {
    const next = !this.isEngineCut();
    this.manualEngineCutOverride = next;
    this.notifyUpdate();
    return next;
  }

  public setKeyboardCollective(val: number): void {
    this.kbCollective = Math.max(0, Math.min(1, val));
  }

  public getForceTrim(): ForceTrimState {
    return this.forceTrim;
  }

  public toggleOrCaptureForceTrim(resetOnly = false): ForceTrimState {
    if (resetOnly) {
      this.forceTrim = resetForceTrim();
    } else {
      this.forceTrim = captureForceTrim(
        this.lastTrimmedOut.roll,
        this.lastTrimmedOut.pitch,
        this.lastTrimmedOut.yaw
      );
    }
    this.notifyUpdate();
    return this.forceTrim;
  }

  public setTestControlsOverride(override: Partial<NormalizedControls> | null): void {
    this.testControlsOverride = override;
  }

  private getActiveFlightMode(): FlightMode {
    if (this.manualFlightModeOverride) return this.manualFlightModeOverride;
    if (this.hardware.connected) {
      return decodeFlightModeFromButtons(this.hardware.rawButtons, this.calibration.buttons);
    }
    return 'helisas';
  }

  private isEngineCut(): boolean {
    if (this.manualEngineCutOverride !== null) return this.manualEngineCutOverride;
    // Note: Only respect physical switch after user toggles it from initial state OR if explicitly mapped
    const swVal = Boolean(this.hardware.rawButtons[this.calibration.buttons.autorotationSwitch]);
    if (this.initialAuthSwitchValue !== null && swVal === this.initialAuthSwitchValue) {
      return false;
    }
    return swVal;
  }

  private connectWebSocket(): void {
    if (this.destroyed) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws/interlink`;
    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === 'snapshot' || msg.type === 'frame' || msg.type === 'status') {
            this.handleHardwareMessage(msg);
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        this.ws = null;
        if (!this.destroyed) {
          this.reconnectTimer = window.setTimeout(() => this.connectWebSocket(), 1500);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch {
      if (!this.destroyed) {
        this.reconnectTimer = window.setTimeout(() => this.connectWebSocket(), 2000);
      }
    }
  }

  private handleHardwareMessage(msg: Record<string, unknown>): void {
    const connected = msg.type === 'frame' ? true : Boolean(msg.connected);
    const axes = (msg.axes as Record<string, number>) || this.hardware.rawAxes;
    const buttons = (msg.buttons as Record<string, boolean>) || this.hardware.rawButtons;

    if (connected) {
      this.hardware = {
        connected: true,
        source: 'evdev',
        name: String(msg.name || this.hardware.name || 'GREAT PLANES InterLink'),
        vidPid: String(msg.vidPid || this.hardware.vidPid || '061c:0010'),
        device: String(msg.device || this.hardware.device || ''),
        packetCount: Number(msg.packetCount || this.hardware.packetCount + 1),
        rawAxes: { ...axes },
        rawButtons: { ...buttons },
      };

      if (!this.snapshotPrimed) {
        this.snapshotPrimed = true;
        this.prevButtons = { ...buttons };
        this.initialModeSwitchSignature = `${Boolean(buttons[this.calibration.buttons.modeSwitchLow])}:${Boolean(buttons[this.calibration.buttons.modeSwitchHigh])}`;
        this.initialAuthSwitchValue = Boolean(buttons[this.calibration.buttons.autorotationSwitch]);
        if (!this.userHasSavedCalibration && !this.calibration.autoTared) {
          this.calibration = autoTareFromSnapshot(this.calibration, axes);
        }
      } else {
        expandDynamicStops(this.calibration, axes);

        // Edge-only triggers (NEVER fire on latched initial state!)
        const resetBtn = this.calibration.buttons.resetButton;
        if (buttons[resetBtn] && !this.prevButtons[resetBtn]) {
          this.pendingReset = true;
        }
        const camBtn = this.calibration.buttons.cameraButton;
        if (buttons[camBtn] && !this.prevButtons[camBtn]) {
          this.pendingCamera = true;
        }

        const sig = `${Boolean(buttons[this.calibration.buttons.modeSwitchLow])}:${Boolean(buttons[this.calibration.buttons.modeSwitchHigh])}`;
        if (sig !== this.initialModeSwitchSignature) {
          this.manualFlightModeOverride = null;
          this.initialModeSwitchSignature = sig;
        }

        const authVal = Boolean(buttons[this.calibration.buttons.autorotationSwitch]);
        if (this.initialAuthSwitchValue !== null && authVal !== this.initialAuthSwitchValue) {
          this.manualEngineCutOverride = null;
          this.initialAuthSwitchValue = null;
        }

        this.prevButtons = { ...buttons };
      }
    } else {
      this.hardware = {
        ...this.hardware,
        connected: false,
        source: 'keyboard',
        name: 'InterLink frakoblet — Tastatur aktiv',
      };
      this.snapshotPrimed = false;
    }

    this.notifyUpdate();
  }

  private setupKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      this.keysDown.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      this.keysDown.delete(e.code);
    });
    window.addEventListener('blur', () => {
      this.keysDown.clear();
    });
  }

  private setupGamepadFallback(): void {
    window.addEventListener('gamepadconnected', (e) => {
      if (this.gamepadIndex === null) this.gamepadIndex = e.gamepad.index;
    });
    window.addEventListener('gamepaddisconnected', (e) => {
      if (this.gamepadIndex === e.gamepad.index) this.gamepadIndex = null;
    });
  }

  public sampleControls(dt: number): NormalizedControls {
    // Update keyboard collective ramp smoothly
    if (this.keysDown.has('ShiftLeft') || this.keysDown.has('KeyE')) {
      this.kbCollective = Math.min(1, this.kbCollective + 0.42 * dt);
    }
    if (this.keysDown.has('ControlLeft') || this.keysDown.has('KeyQ')) {
      this.kbCollective = Math.max(0, this.kbCollective - 0.42 * dt);
    }
    if (this.keysDown.has('BracketRight')) {
      this.kbRotary = Math.min(1, this.kbRotary + 0.4 * dt);
    }
    if (this.keysDown.has('BracketLeft')) {
      this.kbRotary = Math.max(0, this.kbRotary - 0.4 * dt);
    }

    let kbRoll = 0;
    let kbPitch = 0;
    let kbYaw = 0;
    if (this.keysDown.has('ArrowRight') || this.keysDown.has('KeyD')) kbRoll += 0.75;
    if (this.keysDown.has('ArrowLeft') || this.keysDown.has('KeyA')) kbRoll -= 0.75;
    if (this.keysDown.has('ArrowDown') || this.keysDown.has('KeyS')) kbPitch += 0.75;
    if (this.keysDown.has('ArrowUp') || this.keysDown.has('KeyW')) kbPitch -= 0.75;
    if (this.keysDown.has('KeyZ')) kbYaw -= 0.75;
    if (this.keysDown.has('KeyX')) {
      // Reserve KeyX for autorotation toggle in main, use KeyC/R? Let's use Q/E or A/D? No: A/D yaw vs roll:
      // Let's keep Z / V? Wait: V is aero vectors. Use KeyN / KeyM or Comma/Period for yaw if needed, plus A/D or Arrow keys.
    }
    if (this.keysDown.has('Comma')) kbYaw -= 0.75;
    if (this.keysDown.has('Period')) kbYaw += 0.75;

    let roll = kbRoll;
    let pitch = kbPitch;
    let collective = this.kbCollective;
    let yaw = kbYaw;
    let rotary = this.kbRotary;

    if (this.hardware.connected && this.hardware.source === 'evdev') {
      const rAxes = this.hardware.rawAxes;
      const hwRoll = mapAxisValue(rAxes[this.calibration.axes.roll.code], this.calibration.axes.roll);
      const hwPitch = mapAxisValue(rAxes[this.calibration.axes.pitch.code], this.calibration.axes.pitch);
      const hwCol = mapAxisValue(
        rAxes[this.calibration.axes.collective.code],
        this.calibration.axes.collective
      );
      const hwYaw = mapAxisValue(rAxes[this.calibration.axes.yaw.code], this.calibration.axes.yaw);
      const hwRot = mapAxisValue(rAxes[this.calibration.axes.rotary.code], this.calibration.axes.rotary);

      roll = Math.abs(kbRoll) > 0.01 ? kbRoll : hwRoll;
      pitch = Math.abs(kbPitch) > 0.01 ? kbPitch : hwPitch;
      collective =
        this.keysDown.has('ShiftLeft') || this.keysDown.has('ControlLeft') ? this.kbCollective : hwCol;
      yaw = Math.abs(kbYaw) > 0.01 ? kbYaw : hwYaw;
      rotary = hwRot;
    } else if (this.gamepadIndex !== null && typeof navigator !== 'undefined' && navigator.getGamepads) {
      const gp = navigator.getGamepads()[this.gamepadIndex];
      if (gp) {
        roll = Math.abs(kbRoll) > 0.01 ? kbRoll : gp.axes[0] ?? 0;
        pitch = Math.abs(kbPitch) > 0.01 ? kbPitch : gp.axes[1] ?? 0;
        collective = (-(gp.axes[2] ?? 0) + 1) * 0.5;
        yaw = Math.abs(kbYaw) > 0.01 ? kbYaw : gp.axes[3] ?? 0;
      }
    }

    const trimmed = applyForceTrim({ roll, pitch, yaw }, this.forceTrim);
    this.lastTrimmedOut = trimmed;

    const resetTriggered = this.pendingReset;
    const cameraTriggered = this.pendingCamera;
    this.pendingReset = false;
    this.pendingCamera = false;

    const result: NormalizedControls = {
      roll: trimmed.roll,
      pitch: trimmed.pitch,
      collective: Math.max(0, Math.min(1, collective)),
      yaw: trimmed.yaw,
      rotary: Math.max(0, Math.min(1, rotary)),
      flightMode: this.getActiveFlightMode(),
      engineCut: this.isEngineCut(),
      resetTriggered,
      cameraTriggered,
    };

    if (this.testControlsOverride) {
      return { ...result, ...this.testControlsOverride };
    }
    return result;
  }
}
