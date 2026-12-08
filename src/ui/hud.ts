import type { AircraftKind } from '../cockpit/avionicsCanvas';
import type { FlightMode, NormalizedControls } from '../input/calibration';
import type { InterlinkManager } from '../input/interlinkManager';
import type { AirplaneState } from '../physics/airplane';
import type { HelicopterState } from '../physics/helicopter';

export interface HudCallbacks {
  onSelectAircraft: (kind: AircraftKind) => void;
  onSelectScenario: (id: string) => void;
  onSelectWeather: (id: string) => void;
  onCycleFlightMode: () => void;
  onToggleEngineCut: () => void;
  onCaptureTrim: (reset: boolean) => void;
  onColdStart: () => void;
  onCycleCamera: () => void;
  onToggleAeroVectors: () => void;
  onToggleLights: () => void;
  onToggleMute: () => void;
  onToggleReplay: () => void;
  onReplayPauseToggle: () => void;
  onReplaySeek: (sec: number) => void;
  onReplaySpeedToggle: () => void;
  onReset: () => void;
  onOpenCalibration: () => void;
}

export class HudOverlay {
  private root: HTMLDivElement;
  private stickBoxVisible = true;
  private crashBanner: HTMLDivElement;
  private scenarioBanner: HTMLDivElement;

  constructor(private manager: InterlinkManager, private cb: HudCallbacks) {
    this.root = document.createElement('div');
    this.root.id = 'raken-hud';
    this.root.innerHTML = `
      <header class="hud-topbar">
        <div class="hud-group">
          <span class="hud-brand">RAKEN SIM</span>
          <button class="hud-pill active" id="btn-heli" title="Tast 1">Helikopter H125</button>
          <button class="hud-pill" id="btn-plane" title="Tast 2">STOL Bush-Fly</button>
        </div>

        <div class="hud-group">
          <select id="sel-scenario" class="hud-select" title="Treningsscenario (F1-F5)">
            <option value="free">F1: Fjord Flyplass (Fri Flyging)</option>
            <option value="hover">F2: Presisjons-Hover &amp; Piruett</option>
            <option value="rig">F3: Oljeplattform i Sidevind</option>
            <option value="alpine">F4: Alpin Fjelltopp (680m)</option>
            <option value="auto">F5: Autorotasjon (Motorstopp)</option>
            <option value="ship">F6: Kystvakt-Fregatt i Fart</option>
          </select>
          <select id="sel-weather" class="hud-select" title="Tid &amp; Vær (T)">
            <option value="day">Klar Fjorddag</option>
            <option value="sunset">Gyllen Kveldssol</option>
            <option value="fog">Fjordtåke &amp; Vind</option>
            <option value="night">Natt-Operasjon</option>
            <option value="storm">Nordnorsk Snøbyge</option>
          </select>
        </div>

        <div class="hud-group">
          <button class="hud-pill" id="btn-mode" title="Flymodus (F)">HeliSAS</button>
          <button class="hud-pill" id="btn-trim" title="Force Trim (B = sett, Alt+B / dobbelklikk = nullstill)">Trim</button>
          <button class="hud-pill" id="btn-cam" title="Kamera (C)">Cockpit [1P]</button>
          <button class="hud-pill" id="btn-aero" title="3D Krefter (V)">Aero</button>
          <button class="hud-pill" id="btn-light" title="Søkelys (L)">Lys</button>
          <button class="hud-pill" id="btn-auth" title="Motor kutt / Autorotasjon (X)">Motor PÅ</button>
          <button class="hud-pill" id="btn-cold" title="Kaldstart oppstart (G)">Kaldstart</button>
          <button class="hud-pill" id="btn-replay" title="Instant 3D Reprise (P)">Reprise</button>
          <button class="hud-pill" id="btn-mute" title="Lyd av/på (M)">Lyd</button>
          <button class="hud-pill" id="btn-reset" title="Reset (R)">Reset</button>
        </div>

        <div class="hud-group">
          <span class="hw-badge" id="hw-badge">Sjekker InterLink...</span>
          <span class="fps-badge" id="fps-badge">-- FPS</span>
        </div>
      </header>

      <div class="hud-scenario-card" id="hud-scenario-card"></div>

      <div class="replay-bar hidden" id="replay-bar">
        <span class="replay-tag">REPRISE</span>
        <button class="mini-btn" id="rep-pause">Pause</button>
        <button class="mini-btn" id="rep-back">-10s</button>
        <button class="mini-btn" id="rep-speed">1.0x</button>
        <input type="range" id="rep-slider" min="0" max="1000" value="0" />
        <span id="rep-time">0.0s / 0.0s</span>
        <button class="btn-primary" id="rep-exit">Avslutt (P)</button>
      </div>

      <div class="hud-crash-banner hidden" id="hud-crash-banner">
        <div class="crash-title" id="crash-title">KRASJ</div>
        <div class="crash-sub" id="crash-sub"></div>
        <button class="btn-primary" id="btn-crash-reset">Start på nytt (R)</button>
      </div>

      <aside class="stick-panel" id="stick-panel">
        <div class="stick-head">
          <span>InterLink Live</span>
          <div>
            <button class="mini-btn" id="btn-tare" title="Sentrer nå (Space)">Sentrer</button>
            <button class="mini-btn" id="btn-cal" title="Kalibrer (K)">Kalibrer</button>
          </div>
        </div>
        <div class="gimbals-row">
          <div class="col-track" title="Collective / Throttle">
            <div class="col-fill" id="bar-col"></div>
          </div>
          <div class="gimbal-box">
            <div class="gimbal-cross"></div>
            <div class="gimbal-dot" id="dot-left"></div>
          </div>
          <div class="gimbal-box">
            <div class="gimbal-cross"></div>
            <div class="gimbal-dot" id="dot-right"></div>
          </div>
        </div>
        <div class="mini-telemetry" id="mini-telemetry">IAS 0 kt | AGL 0.0m | NR 100%</div>
      </aside>
    `;
    document.body.appendChild(this.root);

    this.crashBanner = this.root.querySelector('#hud-crash-banner') as HTMLDivElement;
    this.scenarioBanner = this.root.querySelector('#hud-scenario-card') as HTMLDivElement;

    this.root.querySelector('#btn-heli')?.addEventListener('click', () => this.cb.onSelectAircraft('helicopter'));
    this.root.querySelector('#btn-plane')?.addEventListener('click', () => this.cb.onSelectAircraft('airplane'));
    this.root.querySelector('#sel-scenario')?.addEventListener('change', (e) => {
      this.cb.onSelectScenario((e.target as HTMLSelectElement).value);
    });
    this.root.querySelector('#sel-weather')?.addEventListener('change', (e) => {
      this.cb.onSelectWeather((e.target as HTMLSelectElement).value);
    });
    this.root.querySelector('#btn-mode')?.addEventListener('click', () => this.cb.onCycleFlightMode());
    this.root.querySelector('#btn-trim')?.addEventListener('click', (e) =>
      this.cb.onCaptureTrim((e as MouseEvent).altKey)
    );
    this.root.querySelector('#btn-trim')?.addEventListener('dblclick', () => this.cb.onCaptureTrim(true));
    this.root.querySelector('#btn-cam')?.addEventListener('click', () => this.cb.onCycleCamera());
    this.root.querySelector('#btn-aero')?.addEventListener('click', () => this.cb.onToggleAeroVectors());
    this.root.querySelector('#btn-light')?.addEventListener('click', () => this.cb.onToggleLights());
    this.root.querySelector('#btn-auth')?.addEventListener('click', () => this.cb.onToggleEngineCut());
    this.root.querySelector('#btn-cold')?.addEventListener('click', () => this.cb.onColdStart());
    this.root.querySelector('#btn-replay')?.addEventListener('click', () => this.cb.onToggleReplay());
    this.root.querySelector('#rep-exit')?.addEventListener('click', () => this.cb.onToggleReplay());
    this.root.querySelector('#rep-pause')?.addEventListener('click', () => this.cb.onReplayPauseToggle());
    this.root.querySelector('#rep-speed')?.addEventListener('click', () => this.cb.onReplaySpeedToggle());
    this.root.querySelector('#rep-back')?.addEventListener('click', () => {
      const sl = this.root.querySelector('#rep-slider') as HTMLInputElement | null;
      const cur = Number(sl?.dataset.curSec ?? 0);
      this.cb.onReplaySeek(Math.max(0, cur - 10));
    });
    this.root.querySelector('#rep-slider')?.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      const dur = Number(el.dataset.durSec ?? 1);
      this.cb.onReplaySeek((Number(el.value) / 1000) * dur);
    });
    this.root.querySelector('#btn-mute')?.addEventListener('click', () => this.cb.onToggleMute());
    this.root.querySelector('#btn-reset')?.addEventListener('click', () => this.cb.onReset());
    this.root.querySelector('#btn-crash-reset')?.addEventListener('click', () => this.cb.onReset());
    this.root.querySelector('#btn-tare')?.addEventListener('click', () => this.manager.tareCenterNow());
    this.root.querySelector('#btn-cal')?.addEventListener('click', () => this.cb.onOpenCalibration());
  }

  public toggleStickBox(): void {
    this.stickBoxVisible = !this.stickBoxVisible;
    const panel = this.root.querySelector('#stick-panel');
    panel?.classList.toggle('hidden', !this.stickBoxVisible);
  }

  public setScenarioSelect(id: string): void {
    const sel = this.root.querySelector('#sel-scenario') as HTMLSelectElement | null;
    if (sel) sel.value = id;
  }

  public setWeatherSelect(id: string): void {
    const sel = this.root.querySelector('#sel-weather') as HTMLSelectElement | null;
    if (sel) sel.value = id;
  }

  public update(params: {
    kind: AircraftKind;
    heli: HelicopterState;
    plane: AirplaneState;
    controls: NormalizedControls;
    flightMode: FlightMode;
    trimActive: boolean;
    cameraLabel: string;
    aeroVisible: boolean;
    lightOn: boolean;
    muted: boolean;
    fps: number;
    scenarioTitle: string;
    scenarioProgressHtml: string;
    replayActive: boolean;
    replayPaused: boolean;
    replaySpeed: number;
    replayCursorSec: number;
    replayDurationSec: number;
  }): void {
    const btnHeli = this.root.querySelector('#btn-heli');
    const btnPlane = this.root.querySelector('#btn-plane');
    btnHeli?.classList.toggle('active', params.kind === 'helicopter');
    btnPlane?.classList.toggle('active', params.kind === 'airplane');

    const modeMap: Record<FlightMode, string> = {
      helisas: 'HeliSAS',
      raw: 'Rå Mekanisk',
      idleup3d: '3D Idle-Up',
    };
    const btnMode = this.root.querySelector('#btn-mode');
    if (btnMode) btnMode.textContent = modeMap[params.flightMode];

    const btnCam = this.root.querySelector('#btn-cam');
    if (btnCam) btnCam.textContent = params.cameraLabel;

    this.root.querySelector('#btn-trim')?.classList.toggle('active', params.trimActive);
    this.root.querySelector('#btn-replay')?.classList.toggle('active', params.replayActive);
    this.root.querySelector('#btn-aero')?.classList.toggle('active', params.aeroVisible);

    const repBar = this.root.querySelector('#replay-bar');
    if (repBar) {
      repBar.classList.toggle('hidden', !params.replayActive);
      if (params.replayActive) {
        const repPause = this.root.querySelector('#rep-pause');
        if (repPause) repPause.textContent = params.replayPaused ? 'Spill' : 'Pause';
        const repSpd = this.root.querySelector('#rep-speed');
        if (repSpd) repSpd.textContent = `${params.replaySpeed.toFixed(1)}x`;
        const repTime = this.root.querySelector('#rep-time');
        if (repTime) {
          repTime.textContent = `${params.replayCursorSec.toFixed(1)}s / ${params.replayDurationSec.toFixed(1)}s`;
        }
        const sl = this.root.querySelector('#rep-slider') as HTMLInputElement | null;
        if (sl) {
          sl.dataset.curSec = String(params.replayCursorSec);
          sl.dataset.durSec = String(Math.max(0.1, params.replayDurationSec));
          const frac = params.replayDurationSec > 0 ? params.replayCursorSec / params.replayDurationSec : 0;
          sl.value = String(Math.round(frac * 1000));
        }
      }
    }
    this.root.querySelector('#btn-light')?.classList.toggle('active', params.lightOn);
    this.root.querySelector('#btn-mute')?.classList.toggle('active', !params.muted);

    const btnAuth = this.root.querySelector('#btn-auth');
    if (btnAuth) {
      btnAuth.textContent = params.controls.engineCut ? 'Motor KUTT' : 'Motor PÅ';
      btnAuth.classList.toggle('warn', params.controls.engineCut);
    }

    const hw = this.manager.getHardwareStatus();
    const hwBadge = this.root.querySelector('#hw-badge');
    if (hwBadge) {
      hwBadge.textContent = hw.connected ? `🟢 InterLink (${hw.source})` : '⚪ Tastatur';
      hwBadge.classList.toggle('connected', hw.connected);
    }

    const fpsBadge = this.root.querySelector('#fps-badge');
    if (fpsBadge) fpsBadge.textContent = `${Math.round(params.fps)} FPS`;

    // Live stick monitor dots
    const dotLeft = this.root.querySelector('#dot-left') as HTMLDivElement | null;
    const dotRight = this.root.querySelector('#dot-right') as HTMLDivElement | null;
    const barCol = this.root.querySelector('#bar-col') as HTMLDivElement | null;
    if (dotLeft) {
      const lx = 50 + params.controls.yaw * 42;
      const ly = 50 + (0.5 - params.controls.collective) * 84;
      dotLeft.style.left = `${lx}%`;
      dotLeft.style.top = `${ly}%`;
    }
    if (dotRight) {
      const rx = 50 + params.controls.roll * 42;
      const ry = 50 + params.controls.pitch * 42;
      dotRight.style.left = `${rx}%`;
      dotRight.style.top = `${ry}%`;
    }
    if (barCol) {
      barCol.style.height = `${Math.round(params.controls.collective * 100)}%`;
    }

    const activeState = params.kind === 'helicopter' ? params.heli : params.plane;
    const miniTel = this.root.querySelector('#mini-telemetry');
    if (miniTel) {
      const kt = Math.round(activeState.iasMs * 1.94384);
      const agl = activeState.aglMeters.toFixed(1);
      if (params.kind === 'helicopter') {
        miniTel.textContent = `IAS ${kt}kt | AGL ${agl}m | NR ${Math.round(params.heli.nrNorm * 100)}%`;
      } else {
        miniTel.textContent = `IAS ${kt}kt | AGL ${agl}m | AoA ${params.plane.aoaDeg.toFixed(1)}°`;
      }
    }

    this.scenarioBanner.innerHTML = `<div class="sc-title">${params.scenarioTitle}</div><div class="sc-body">${params.scenarioProgressHtml}</div>`;

    if (activeState.crashed) {
      this.crashBanner.classList.remove('hidden');
      const sub = this.crashBanner.querySelector('#crash-sub');
      if (sub) sub.textContent = activeState.crashReason;
    } else {
      this.crashBanner.classList.add('hidden');
    }
  }
}
