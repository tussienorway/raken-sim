import {
  cloneCalibration,
  type InterlinkCalibration,
  type LogicalAxisName,
} from '../input/calibration';
import type { InterlinkManager } from '../input/interlinkManager';

const AXIS_LABELS: Array<{ key: LogicalAxisName; title: string; prompt: string }> = [
  {
    key: 'roll',
    title: 'Syklisk Roll / Balanseror (Høyre stikke Venstre/Høyre)',
    prompt: 'Beveg høyre stikke HELT til VENSTRE og HELT til HØYRE.',
  },
  {
    key: 'pitch',
    title: 'Syklisk Pitch / Høyderor (Høyre stikke Frem/Bak)',
    prompt: 'Skyv høyre stikke HELT FREMOVER og trekk HELT BAKOVER.',
  },
  {
    key: 'collective',
    title: 'Collective / Gass (Venstre stikke Ned/Opp)',
    prompt: 'Skyv venstre stikke HELT NED og HELT OPP (ikke fjærbelastet).',
  },
  {
    key: 'yaw',
    title: 'Halepedaler / Sideror (Venstre stikke Venstre/Høyre)',
    prompt: 'Beveg venstre stikke HELT til VENSTRE og HELT til HØYRE.',
  },
];

export interface CalibrationWizardCallbacks {
  getWindKnots: () => number;
  setWindKnots: (kt: number) => void;
}

export class CalibrationWizard {
  private modal: HTMLDivElement;
  private draft: InterlinkCalibration;
  private isOpen = false;
  private activeStep = 0; // 0: overview/center, 1..4: axes
  private minObserved: Record<string, number> = {};
  private maxObserved: Record<string, number> = {};

  constructor(private manager: InterlinkManager, private cb?: CalibrationWizardCallbacks) {
    this.draft = cloneCalibration(manager.getCalibration());
    this.modal = document.createElement('div');
    this.modal.id = 'calibration-modal';
    this.modal.className = 'cal-modal hidden';
    document.body.appendChild(this.modal);
  }

  public open(): void {
    this.draft = cloneCalibration(this.manager.getCalibration());
    this.isOpen = true;
    this.activeStep = 0;
    this.minObserved = {};
    this.maxObserved = {};
    this.modal.classList.remove('hidden');
    this.render();
  }

  public close(): void {
    this.isOpen = false;
    this.modal.classList.add('hidden');
  }

  public toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  public tick(): void {
    if (!this.isOpen) return;
    const raw = this.manager.getHardwareStatus().rawAxes;
    for (const [k, v] of Object.entries(raw)) {
      if (this.minObserved[k] === undefined || v < this.minObserved[k]) this.minObserved[k] = v;
      if (this.maxObserved[k] === undefined || v > this.maxObserved[k]) this.maxObserved[k] = v;
    }

    // Update live axis bars inside modal without destroying DOM focus
    const barsEl = this.modal.querySelector('#cal-live-bars');
    if (barsEl) {
      barsEl.innerHTML = Object.entries(raw)
        .map(([code, val]) => {
          const pct = Math.max(0, Math.min(100, (val / 255) * 100));
          return `<div class="cal-bar-row"><span>Akse ${code}</span><div class="cal-bar-track"><div class="cal-bar-fill" style="width:${pct.toFixed(1)}%"></div></div><span class="cal-val">${val}</span></div>`;
        })
        .join('');
    }
  }

  private captureMostMovedAxis(logical: LogicalAxisName): void {
    const raw = this.manager.getHardwareStatus().rawAxes;
    let bestCode = this.draft.axes[logical].code;
    let bestSpan = 0;
    for (const code of Object.keys(raw)) {
      const lo = this.minObserved[code] ?? raw[code];
      const hi = this.maxObserved[code] ?? raw[code];
      const span = hi - lo;
      if (span > bestSpan && span > 25) {
        bestSpan = span;
        bestCode = code;
      }
    }
    const cfg = this.draft.axes[logical];
    cfg.code = bestCode;
    if (this.minObserved[bestCode] !== undefined) cfg.min = this.minObserved[bestCode];
    if (this.maxObserved[bestCode] !== undefined) cfg.max = this.maxObserved[bestCode];
    if (cfg.bipolar && typeof raw[bestCode] === 'number') {
      cfg.center = raw[bestCode];
    }
  }

  private render(): void {
    const hw = this.manager.getHardwareStatus();
    const stepInfo = this.activeStep > 0 && this.activeStep <= 4 ? AXIS_LABELS[this.activeStep - 1] : null;

    this.modal.innerHTML = `
      <div class="cal-card">
        <div class="cal-head">
          <div>
            <h2>RealFlight InterLink Plus — Kalibrering</h2>
            <p class="cal-sub">${hw.connected ? `🟢 ${hw.name} (${hw.vidPid}) via rå ${hw.source}` : '⚪ Ingen fysisk InterLink tilkoblet — tastaturmodus aktiv'}</p>
          </div>
          <button class="btn-ghost" id="cal-close">Lukk (K)</button>
        </div>

        <div class="cal-grid">
          <div class="cal-section">
            <h3>${stepInfo ? `Steg ${this.activeStep}/4: ${stepInfo.title}` : 'Hurtigoppsett & Invertering'}</h3>
            <p class="cal-desc">${
              stepInfo
                ? `${stepInfo.prompt} Slipp stikken i nøytral posisjon (gjelder ikke Collective) og trykk «Registrer akse».`
                : 'Slipp høyre og venstre stikke i nøytral posisjon og trykk «Sentrer stikker nå», eller kjør 4-stegs veiviser for full aksedeteksjon.'
            }</p>

            ${
              !stepInfo
                ? `<div class="cal-axis-table">
                    ${(['roll', 'pitch', 'collective', 'yaw'] as LogicalAxisName[])
                      .map((ax) => {
                        const c = this.draft.axes[ax];
                        return `
                          <div class="cal-ax-row">
                            <strong>${ax.toUpperCase()}</strong>
                            <span>Akse ${c.code} [${Math.round(c.min)}..${Math.round(c.center)}..${Math.round(c.max)}]</span>
                            <label><input type="checkbox" data-inv="${ax}" ${c.invert ? 'checked' : ''} /> Inverter</label>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>`
                : ''
            }

            ${
              !stepInfo
                ? `<div class="cal-sliders" style="margin-top:10px;border-top:1px solid #334155;padding-top:8px;">
                    <div class="cal-ax-row">
                      <span>Stikke-Expo (Roll/Pitch): <strong id="cal-expo-val">${Math.round(this.draft.axes.roll.expo * 100)}%</strong></span>
                      <input type="range" id="cal-expo-slider" min="0" max="50" value="${Math.round(this.draft.axes.roll.expo * 100)}" />
                    </div>
                    <div class="cal-ax-row">
                      <span>Vindstyrke: <strong id="cal-wind-val">${Math.round(this.cb?.getWindKnots() ?? 7)} kt</strong></span>
                      <input type="range" id="cal-wind-slider" min="0" max="30" value="${Math.round(this.cb?.getWindKnots() ?? 7)}" />
                    </div>
                  </div>`
                : ''
            }

            <div class="cal-actions">
              ${
                stepInfo
                  ? `<button class="btn-primary" id="cal-capture">Registrer akse &amp; Neste</button>
                     <button class="btn-ghost" id="cal-skip">Hopp over</button>`
                  : `<button class="btn-primary" id="cal-tare">Sentrer stikker nå</button>
                     <button class="btn-accent" id="cal-wizard-start">Start 4-stegs veiviser</button>
                     <button class="btn-ghost" id="cal-save">Lagre oppsett</button>
                     <button class="btn-danger" id="cal-reset-def">Tilbakestill</button>`
              }
            </div>
          </div>

          <div class="cal-section">
            <h3>Rå evdev-verdier (0–255, 0% maskinvare-dødsone)</h3>
            <div id="cal-live-bars" class="cal-live-bars"></div>
          </div>
        </div>
      </div>
    `;

    this.modal.querySelector('#cal-close')?.addEventListener('click', () => this.close());
    this.modal.querySelectorAll<HTMLInputElement>('input[data-inv]').forEach((el) => {
      el.addEventListener('change', () => {
        const ax = el.dataset.inv as LogicalAxisName;
        this.draft.axes[ax].invert = el.checked;
      });
    });

    this.modal.querySelector<HTMLInputElement>('#cal-expo-slider')?.addEventListener('input', (e) => {
      const pct = Number((e.target as HTMLInputElement).value);
      const valEl = this.modal.querySelector('#cal-expo-val');
      if (valEl) valEl.textContent = `${pct}%`;
      this.draft.axes.roll.expo = pct / 100;
      this.draft.axes.pitch.expo = pct / 100;
      this.draft.axes.yaw.expo = Math.max(0, (pct - 4) / 100);
    });

    this.modal.querySelector<HTMLInputElement>('#cal-wind-slider')?.addEventListener('input', (e) => {
      const kt = Number((e.target as HTMLInputElement).value);
      const valEl = this.modal.querySelector('#cal-wind-val');
      if (valEl) valEl.textContent = `${kt} kt`;
      this.cb?.setWindKnots(kt);
    });

    this.modal.querySelector('#cal-tare')?.addEventListener('click', () => {
      const raw = this.manager.getHardwareStatus().rawAxes;
      for (const ax of ['roll', 'pitch', 'yaw'] as LogicalAxisName[]) {
        const code = this.draft.axes[ax].code;
        if (typeof raw[code] === 'number') this.draft.axes[ax].center = raw[code];
      }
      this.draft.autoTared = true;
      void this.manager.saveCalibration(this.draft);
      this.render();
    });

    this.modal.querySelector('#cal-wizard-start')?.addEventListener('click', () => {
      this.activeStep = 1;
      this.minObserved = { ...this.manager.getHardwareStatus().rawAxes };
      this.maxObserved = { ...this.manager.getHardwareStatus().rawAxes };
      this.render();
    });

    this.modal.querySelector('#cal-capture')?.addEventListener('click', () => {
      if (stepInfo) this.captureMostMovedAxis(stepInfo.key);
      if (this.activeStep < 4) {
        this.activeStep++;
        this.minObserved = { ...this.manager.getHardwareStatus().rawAxes };
        this.maxObserved = { ...this.manager.getHardwareStatus().rawAxes };
      } else {
        this.activeStep = 0;
        void this.manager.saveCalibration(this.draft);
      }
      this.render();
    });

    this.modal.querySelector('#cal-skip')?.addEventListener('click', () => {
      this.activeStep = this.activeStep < 4 ? this.activeStep + 1 : 0;
      this.minObserved = { ...this.manager.getHardwareStatus().rawAxes };
      this.maxObserved = { ...this.manager.getHardwareStatus().rawAxes };
      this.render();
    });

    this.modal.querySelector('#cal-save')?.addEventListener('click', () => {
      void this.manager.saveCalibration(this.draft);
      this.close();
    });

    this.modal.querySelector('#cal-reset-def')?.addEventListener('click', async () => {
      await this.manager.resetCalibrationToDefaults();
      this.draft = cloneCalibration(this.manager.getCalibration());
      this.render();
    });

    this.tick();
  }
}
