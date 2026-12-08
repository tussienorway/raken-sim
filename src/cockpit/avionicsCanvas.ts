import * as THREE from 'three';
import type { AirplaneState } from '../physics/airplane';
import type { HelicopterState } from '../physics/helicopter';

export type AircraftKind = 'helicopter' | 'airplane';

export interface AvionicsTelemetry {
  kind: AircraftKind;
  heli?: HelicopterState;
  plane?: AirplaneState;
  flightModeLabel: string;
  nightMode: boolean;
}

/**
 * Renders a crisp, high-contrast glass cockpit PFD/EFIS & Engine Telemetry canvas (1024x512)
 * mapped directly onto the 3D cockpit glareshield InstrumentScreen.
 */
export class AvionicsCanvas {
  public readonly canvas: HTMLCanvasElement;
  public readonly texture: THREE.CanvasTexture;
  private ctx: CanvasRenderingContext2D;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1024;
    this.canvas.height = 512;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D avionics canvas');
    this.ctx = ctx;

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.flipY = false;
    this.texture.anisotropy = 8;
  }

  public update(tel: AvionicsTelemetry): void {
    const ctx = this.ctx;
    const W = 1024;
    const H = 512;

    ctx.fillStyle = '#070b12';
    ctx.fillRect(0, 0, W, H);

    // Subtle panel dividers
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, W - 8, H - 8);

    const state = tel.kind === 'helicopter' ? tel.heli! : tel.plane!;
    const iasKt = state.iasMs * 1.94384;
    const altFt = state.aslMeters * 3.28084;
    const aglM = state.aglMeters;
    const vsiFpm = state.vsiMs * 196.85;

    // 1. Left PFD Artificial Horizon + Slip/Skid Ball (x: 20..420, y: 20..420)
    this.drawAttitudeIndicator(
      ctx,
      220,
      212,
      168,
      state.pitchDeg,
      state.rollDeg,
      state.lateralG,
      iasKt,
      altFt,
      aglM,
      vsiFpm
    );

    // 2. Center Compass / HSI or Hover Drift Pad-Radar (x: 435..735, y: 20..300)
    if (tel.kind === 'helicopter' && tel.heli) {
      this.drawHeliHoverRadar(ctx, 585, 165, 118, tel.heli);
    } else if (tel.plane) {
      this.drawPlaneCompass(ctx, 585, 165, 118, tel.plane);
    }

    // 3. Right Engine / Rotor Dual Tachometer + Torque / Throttle (x: 750..1004)
    if (tel.kind === 'helicopter' && tel.heli) {
      this.drawHeliEngineGauges(ctx, tel.heli);
    } else if (tel.plane) {
      this.drawPlaneEngineGauges(ctx, tel.plane);
    }

    // 4. Bottom Annunciator / Warning Strip (y: 432..496)
    this.drawAnnunciators(ctx, tel);

    this.texture.needsUpdate = true;
  }

  private drawAttitudeIndicator(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    pitchDeg: number,
    rollDeg: number,
    lateralG: number,
    iasKt: number,
    altFt: number,
    aglM: number,
    vsiFpm: number
  ): void {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(cx - r - 18, cy - r - 10, (r + 18) * 2, (r + 10) * 2, 14);
    ctx.clip();

    // Horizon rotation
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((-rollDeg * Math.PI) / 180);
    const pitchPx = (pitchDeg * r) / 38;
    ctx.translate(0, pitchPx);

    ctx.fillStyle = '#0284c7';
    ctx.fillRect(-r * 2, -r * 3, r * 4, r * 3);
    ctx.fillStyle = '#78350f';
    ctx.fillRect(-r * 2, 0, r * 4, r * 3);

    // Horizon line & pitch ladder
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-r * 2, 0);
    ctx.lineTo(r * 2, 0);
    ctx.stroke();

    ctx.font = 'bold 15px monospace';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    for (let deg = -30; deg <= 30; deg += 10) {
      if (deg === 0) continue;
      const py = -(deg * r) / 38;
      const w = deg % 20 === 0 ? 48 : 26;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-w, py);
      ctx.lineTo(w, py);
      ctx.stroke();
      ctx.fillText(String(Math.abs(deg)), -w - 20, py + 5);
      ctx.fillText(String(Math.abs(deg)), w + 20, py + 5);
    }
    ctx.restore();

    // Fixed Yellow Aircraft Waterline Symbol
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx - 46, cy);
    ctx.lineTo(cx - 14, cy);
    ctx.lineTo(cx - 8, cy + 10);
    ctx.moveTo(cx + 46, cy);
    ctx.lineTo(cx + 14, cy);
    ctx.lineTo(cx + 8, cy + 10);
    ctx.stroke();
    ctx.fillStyle = '#facc15';
    ctx.fillRect(cx - 4, cy - 4, 8, 8);

    // IAS & ALT Readouts on side tapes
    ctx.fillStyle = 'rgba(15,23,42,0.88)';
    ctx.fillRect(cx - r - 16, cy - 28, 86, 56);
    ctx.fillRect(cx + r - 70, cy - 28, 86, 56);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - r - 16, cy - 28, 86, 56);
    ctx.strokeRect(cx + r - 70, cy - 28, 86, 56);

    ctx.fillStyle = '#e0f2fe';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'left';
    ctx.fillText('IAS KT', cx - r - 10, cy - 10);
    ctx.font = 'bold 24px monospace';
    ctx.fillText(Math.round(iasKt).toString().padStart(3, ' '), cx - r - 8, cy + 18);

    ctx.fillStyle = '#e0f2fe';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'right';
    ctx.fillText('ALT FT', cx + r + 10, cy - 10);
    ctx.font = 'bold 24px monospace';
    ctx.fillText(Math.round(altFt).toString(), cx + r + 10, cy + 18);

    // Radar AGL & VSI pill at bottom of PFD
    ctx.fillStyle = 'rgba(15,23,42,0.92)';
    ctx.fillRect(cx - 140, cy + r - 34, 280, 32);
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = aglM < 15 ? '#4ade80' : '#f8fafc';
    ctx.fillText(`AGL ${aglM.toFixed(1)}m   VSI ${Math.round(vsiFpm)} fpm`, cx, cy + r - 12);

    ctx.restore();

    // Slip/Skid Inclinometer Ball ("Step on the ball") directly below Attitude Indicator
    const bx = cx;
    const by = cy + r + 24;
    ctx.save();
    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(bx - 76, by - 12, 152, 24, 12);
    ctx.fill();
    ctx.stroke();

    // Center cage lines
    ctx.strokeStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(bx - 12, by - 12);
    ctx.lineTo(bx - 12, by + 12);
    ctx.moveTo(bx + 12, by - 12);
    ctx.lineTo(bx + 12, by + 12);
    ctx.stroke();

    const ballOffset = Math.max(-58, Math.min(58, -lateralG * 185));
    ctx.fillStyle = Math.abs(ballOffset) > 14 ? '#facc15' : '#f8fafc';
    ctx.beginPath();
    ctx.arc(bx + ballOffset, by, 8.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawHeliHoverRadar(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    heli: HelicopterState
  ): void {
    ctx.save();
    ctx.fillStyle = '#0b1322';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Inner range rings (5 kt, 15 kt)
    ctx.strokeStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.45, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    // Transform world velocity into helicopter body lateral/forward drift vector
    const hdgRad = (heli.headingDeg * Math.PI) / 180;
    const sinH = Math.sin(hdgRad);
    const cosH = Math.cos(hdgRad);
    // Forward is (sinH, -cosH), Right is (cosH, sinH)
    const vFwd = heli.vel.x * sinH - heli.vel.z * cosH;
    const vRight = heli.vel.x * cosH + heli.vel.z * sinH;

    const scale = r / 13; // full ring = 13 m/s (~25 kt)
    const vx = Math.max(-r + 8, Math.min(r - 8, vRight * scale));
    const vy = Math.max(-r + 8, Math.min(r - 8, -vFwd * scale));

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + vx, cy + vy);
    ctx.stroke();
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.arc(cx + vx, cy + vy, 7, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 17px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`HDG ${Math.round(heli.headingDeg).toString().padStart(3, '0')}°`, cx, cy - r - 12);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '14px monospace';
    ctx.fillText(`HOVER DRIFT (${(heli.groundSpeedMs * 1.94384).toFixed(1)} kt)`, cx, cy + r + 24);
    ctx.restore();
  }

  private drawPlaneCompass(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    plane: AirplaneState
  ): void {
    ctx.save();
    ctx.fillStyle = '#0b1322';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 26px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`HDG ${Math.round(plane.headingDeg).toString().padStart(3, '0')}°`, cx, cy - 18);
    ctx.fillStyle = plane.aoaDeg > 14 ? '#ef4444' : '#38bdf8';
    ctx.font = 'bold 20px monospace';
    ctx.fillText(`AoA ${plane.aoaDeg.toFixed(1)}°`, cx, cy + 16);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '16px monospace';
    ctx.fillText(`FLAPS ${Math.round(plane.flapsNorm * 100)}%   G ${plane.gLoad.toFixed(1)}`, cx, cy + 48);
    ctx.restore();
  }

  private drawHeliEngineGauges(ctx: CanvasRenderingContext2D, heli: HelicopterState): void {
    const x = 745;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x, 22, 255, 390);
    ctx.strokeStyle = '#334155';
    ctx.strokeRect(x, 22, 255, 390);

    const nrPct = heli.nrNorm * 100;
    const ngPct = heli.ngNorm * 100;

    // Circular Dual-Needle NR (Rotor) / NG (Turbine) Tachometer
    const gcx = x + 128;
    const gcy = 122;
    const gr = 78;
    ctx.save();
    ctx.fillStyle = '#070c16';
    ctx.beginPath();
    ctx.arc(gcx, gcy, gr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Scale 0..120% spans from 135 deg to 405 deg (270 deg sweep)
    const valToAng = (pct: number) =>
      ((135 + (Math.max(0, Math.min(120, pct)) / 120) * 270) * Math.PI) / 180;

    // Red low arc (0..90%), Green arc (95..105%), Red overspeed (108..120%)
    const drawArc = (p0: number, p1: number, col: string) => {
      ctx.strokeStyle = col;
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(gcx, gcy, gr - 8, valToAng(p0), valToAng(p1));
      ctx.stroke();
    };
    drawArc(0, 90, '#b91c1c');
    drawArc(90, 95, '#eab308');
    drawArc(95, 105, '#22c55e');
    drawArc(105, 108, '#eab308');
    drawArc(108, 120, '#ef4444');

    // NG inner cyan needle
    const ngAng = valToAng(ngPct);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(gcx, gcy);
    ctx.lineTo(gcx + Math.cos(ngAng) * (gr - 28), gcy + Math.sin(ngAng) * (gr - 28));
    ctx.stroke();

    // NR outer crisp white needle
    const nrAng = valToAng(nrPct);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(gcx, gcy);
    ctx.lineTo(gcx + Math.cos(nrAng) * (gr - 12), gcy + Math.sin(nrAng) * (gr - 12));
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.arc(gcx, gcy, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = nrPct < 90 || nrPct > 108 ? '#f87171' : '#ffffff';
    ctx.fillText(`NR ${Math.round(nrPct)}%`, gcx, gcy + 42);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`NG ${Math.round(ngPct)}%`, gcx, gcy + 58);
    ctx.restore();

    this.drawBarGauge(ctx, x + 20, 224, 215, 26, 'TORQUE %', heli.torquePct, 130, heli.torquePct > 105 ? '#ef4444' : '#a855f7');

    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`COLLECTIVE: ${heli.collectiveDeg.toFixed(1)}°`, x + 20, 296);
    ctx.fillText(`IGE PUTE:   ${Math.round(heli.igeFactor * 100)}%`, x + 20, 325);
    ctx.fillText(`ETL LØFT:   ${Math.round(heli.etlFactor * 100)}%`, x + 20, 354);
    ctx.fillText(`G-LOAD:     ${heli.gLoad.toFixed(2)} g`, x + 20, 383);
  }

  private drawPlaneEngineGauges(ctx: CanvasRenderingContext2D, plane: AirplaneState): void {
    const x = 745;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x, 22, 255, 390);
    ctx.strokeStyle = '#334155';
    ctx.strokeRect(x, 22, 255, 390);

    this.drawBarGauge(ctx, x + 20, 48, 215, 32, 'PROP RPM', plane.propRpm, 2800, '#22c55e');
    this.drawBarGauge(ctx, x + 20, 125, 215, 32, 'THROTTLE %', plane.throttle * 100, 100, '#38bdf8');
    this.drawBarGauge(ctx, x + 20, 202, 215, 32, 'STALL MARGIN', (1 - plane.stallSeverity) * 100, 100, plane.stallSeverity > 0.3 ? '#ef4444' : '#facc15');
  }

  private drawBarGauge(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    val: number,
    maxVal: number,
    color: string
  ): void {
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 15px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(label, x, y);
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'right';
    ctx.fillText(Math.round(val).toString(), x + w, y);

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x, y + 8, w, h);
    const frac = Math.max(0, Math.min(1, val / maxVal));
    ctx.fillStyle = color;
    ctx.fillRect(x, y + 8, w * frac, h);
  }

  private drawAnnunciators(ctx: CanvasRenderingContext2D, tel: AvionicsTelemetry): void {
    const warnings: Array<{ text: string; bg: string; fg: string }> = [];
    if (tel.kind === 'helicopter' && tel.heli) {
      const h = tel.heli;
      if (h.vrsSeverity > 0.25) warnings.push({ text: 'VRS SINK!', bg: '#dc2626', fg: '#ffffff' });
      if (h.autorotating || h.engineCut) warnings.push({ text: 'AUTOROTASJON', bg: '#ea580c', fg: '#ffffff' });
      if (h.nrNorm < 0.90) warnings.push({ text: 'LOW NR RPM', bg: '#b91c1c', fg: '#ffffff' });
      if (h.retreatingStallSeverity > 0.25) warnings.push({ text: 'RBS STALL', bg: '#ca8a04', fg: '#000000' });
      if (h.dynamicRolloverRisk > 0.35) warnings.push({ text: 'ROLLOVER!', bg: '#dc2626', fg: '#ffffff' });
      if (h.igeFactor > 0.2) warnings.push({ text: 'IGE', bg: '#15803d', fg: '#ffffff' });
      if (h.etlFactor > 0.6) warnings.push({ text: 'ETL', bg: '#0369a1', fg: '#ffffff' });
    } else if (tel.plane) {
      if (tel.plane.stallSeverity > 0.25) warnings.push({ text: 'STALL WARNING', bg: '#dc2626', fg: '#ffffff' });
      if (tel.plane.igeFactor > 0.2) warnings.push({ text: 'GROUND EFFECT', bg: '#15803d', fg: '#ffffff' });
    }

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(20, 434, 984, 58);

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(tel.flightModeLabel, 34, 470);

    let bx = 360;
    for (const w of warnings.slice(0, 4)) {
      ctx.fillStyle = w.bg;
      ctx.fillRect(bx, 443, 148, 40);
      ctx.fillStyle = w.fg;
      ctx.font = 'bold 16px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(w.text, bx + 74, 469);
      bx += 158;
    }
  }
}
