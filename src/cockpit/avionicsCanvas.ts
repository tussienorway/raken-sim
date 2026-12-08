import * as THREE from 'three';
import type { AirplaneState } from '../physics/airplane';
import type { HelicopterState } from '../physics/helicopter';
import { getShipPose, HELIPADS, RUNWAY_ENRK } from '../world/worldData';

export type AircraftKind = 'helicopter' | 'airplane';
export type MfdMode = 'auto' | 'map' | 'hover';

export interface AvionicsTelemetry {
  kind: AircraftKind;
  heli?: HelicopterState;
  plane?: AirplaneState;
  flightModeLabel: string;
  nightMode: boolean;
  trimActive: boolean;
  mfdMode: MfdMode;
  timeSec: number;
  windFromDeg: number;
  windSpeedMs: number;
  targetPos?: { x: number; y: number; z: number };
}

/**
 * Renders a crisp 1280x512 Dual PFD/MFD + EICAS glass cockpit display:
 * - Left PFD: Artificial Horizon, Flight Path Vector (velocity bird), IAS/ALT/AGL/VSI & Slip/Skid Ball
 * - Center MFD: Tactical Moving Map (coastline, ENRK, helipads, live KV Nordkapp ship, course line) or Hover Drift Pad-Radar (Tab)
 * - Right EICAS: Dual-Needle NR/NG Tachometer, Torque %, TOT °C, Collective/IGE/ETL & Force Trim status
 */
/** Projects world velocity into aircraft forward (+vFwd) and starboard (+vRight) components. */
function projectHorizontalBodyVel(
  vel: { x: number; z: number },
  headingDeg: number
): { vFwd: number; vRight: number } {
  const hdgRad = (headingDeg * Math.PI) / 180;
  const sinH = Math.sin(hdgRad);
  const cosH = Math.cos(hdgRad);
  return {
    vFwd: vel.x * sinH - vel.z * cosH,
    vRight: vel.x * cosH + vel.z * sinH,
  };
}

export class AvionicsCanvas {
  public readonly canvas: HTMLCanvasElement;
  public readonly texture: THREE.CanvasTexture;
  private ctx: CanvasRenderingContext2D;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1280;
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
    const W = 1280;
    const H = 512;

    ctx.fillStyle = '#070b12';
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, W - 8, H - 8);

    const state = tel.kind === 'helicopter' ? tel.heli! : tel.plane!;
    const iasKt = state.iasMs * 1.94384;
    const altFt = state.aslMeters * 3.28084;
    const aglM = state.aglMeters;
    const vsiFpm = state.vsiMs * 196.85;

    // Flight Path Vector angles in pitch/yaw relative to aircraft nose
    const fpv = this.computeFlightPathAngles(state.vel, state.headingDeg, state.pitchDeg);

    // 1. Left PFD Artificial Horizon + Flight Path Vector + Slip/Skid Ball (x: 20..440)
    this.drawAttitudeIndicator(
      ctx,
      230,
      212,
      168,
      state.pitchDeg,
      state.rollDeg,
      state.lateralG,
      iasKt,
      altFt,
      aglM,
      vsiFpm,
      fpv
    );

    // 2. Center MFD: Moving Map or Hover Drift Radar (x: 470..890)
    const showMap =
      tel.mfdMode === 'map' ||
      (tel.mfdMode === 'auto' && (tel.kind === 'airplane' || state.groundSpeedMs > 9.0));

    if (showMap) {
      this.drawMovingMap(ctx, 680, 212, 178, state, tel);
    } else if (tel.heli) {
      this.drawHeliHoverRadar(ctx, 680, 200, 146, tel.heli);
    }

    // 3. Right EICAS / Engine Gauges (x: 920..1260)
    if (tel.kind === 'helicopter' && tel.heli) {
      this.drawHeliEngineGauges(ctx, tel.heli);
    } else if (tel.plane) {
      this.drawPlaneEngineGauges(ctx, tel.plane);
    }

    // 4. Bottom Annunciator / Warning Strip (y: 436..498)
    this.drawAnnunciators(ctx, tel, showMap);

    this.texture.needsUpdate = true;
  }

  private computeFlightPathAngles(
    vel: { x: number; y: number; z: number },
    headingDeg: number,
    pitchDeg: number
  ): { active: boolean; dPitchDeg: number; dYawDeg: number } {
    const speed = Math.hypot(vel.x, vel.y, vel.z);
    if (speed < 2.6) return { active: false, dPitchDeg: 0, dYawDeg: 0 };

    const { vFwd, vRight } = projectHorizontalBodyVel(vel, headingDeg);

    const flightPathPitch = (Math.atan2(vel.y, Math.max(0.5, vFwd)) * 180) / Math.PI;
    const flightPathYaw = (Math.atan2(vRight, Math.max(0.5, vFwd)) * 180) / Math.PI;

    return {
      active: vFwd > 1.5,
      dPitchDeg: flightPathPitch - pitchDeg,
      dYawDeg: flightPathYaw,
    };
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
    vsiFpm: number,
    fpv: { active: boolean; dPitchDeg: number; dYawDeg: number }
  ): void {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(cx - r - 22, cy - r - 10, (r + 22) * 2, (r + 10) * 2, 14);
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

    // Flight Path Vector (green velocity bird)
    if (fpv.active) {
      const fx = cx + Math.max(-r + 24, Math.min(r - 24, (fpv.dYawDeg * r) / 38));
      const fy = cy - Math.max(-r + 24, Math.min(r - 24, (fpv.dPitchDeg * r) / 38));
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(fx, fy, 9, 0, Math.PI * 2);
      ctx.moveTo(fx - 18, fy);
      ctx.lineTo(fx - 9, fy);
      ctx.moveTo(fx + 9, fy);
      ctx.lineTo(fx + 18, fy);
      ctx.moveTo(fx, fy - 16);
      ctx.lineTo(fx, fy - 9);
      ctx.stroke();
    }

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
    ctx.fillRect(cx - r - 20, cy - 28, 86, 56);
    ctx.fillRect(cx + r - 66, cy - 28, 86, 56);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - r - 20, cy - 28, 86, 56);
    ctx.strokeRect(cx + r - 66, cy - 28, 86, 56);

    ctx.fillStyle = '#e0f2fe';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'left';
    ctx.fillText('IAS KT', cx - r - 14, cy - 10);
    ctx.font = 'bold 24px monospace';
    ctx.fillText(Math.round(iasKt).toString().padStart(3, ' '), cx - r - 12, cy + 18);

    ctx.fillStyle = '#e0f2fe';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'right';
    ctx.fillText('ALT FT', cx + r + 14, cy - 10);
    ctx.font = 'bold 24px monospace';
    ctx.fillText(Math.round(altFt).toString(), cx + r + 14, cy + 18);

    // Radar AGL & VSI pill at bottom of PFD
    ctx.fillStyle = 'rgba(15,23,42,0.92)';
    ctx.fillRect(cx - 140, cy + r - 34, 280, 32);
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = aglM < 15 ? '#4ade80' : '#f8fafc';
    ctx.fillText(`AGL ${aglM.toFixed(1)}m   VSI ${Math.round(vsiFpm)} fpm`, cx, cy + r - 12);

    ctx.restore();

    // Slip/Skid Inclinometer Ball ("Step on the ball")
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

  private drawMovingMap(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    halfSize: number,
    state: HelicopterState | AirplaneState,
    tel: AvionicsTelemetry
  ): void {
    const x0 = cx - halfSize - 24;
    const y0 = cy - halfSize - 10;
    const w = (halfSize + 24) * 2;
    const h = (halfSize + 10) * 2;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x0, y0, w, h, 14);
    ctx.clip();

    ctx.fillStyle = '#06111e';
    ctx.fillRect(x0, y0, w, h);

    // Map scale: 180 pixels = 2,600 meters radius
    const pxPerMeter = halfSize / 2600;
    const hdgRad = (state.headingDeg * Math.PI) / 180;
    const toScreen = (wx: number, wz: number) => {
      const dx = wx - state.pos.x;
      const dz = wz - state.pos.z;
      // Rotate into Heading-Up display (forward = up on MFD)
      const cosH = Math.cos(hdgRad);
      const sinH = Math.sin(hdgRad);
      const sx = dx * cosH + dz * sinH;
      const sy = dx * sinH - dz * cosH;
      return {
        x: cx + sx * pxPerMeter,
        y: cy - sy * pxPerMeter,
      };
    };

    // Range rings (1 km & 2 km)
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.5;
    for (const rKm of [1000, 2000]) {
      ctx.beginPath();
      ctx.arc(cx, cy, rKm * pxPerMeter, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Fjord channel blue band
    ctx.strokeStyle = 'rgba(14, 116, 144, 0.45)';
    ctx.lineWidth = 34;
    ctx.beginPath();
    for (let wx = -2600; wx <= 2600; wx += 400) {
      const wz = -480 + 260 * Math.sin(wx * 0.0012);
      const pt = toScreen(wx, wz);
      if (wx === -2600) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();

    // ENRK Runway strip
    const rwyA = toScreen(-RUNWAY_ENRK.length * 0.5, 0);
    const rwyB = toScreen(RUNWAY_ENRK.length * 0.5, 0);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(rwyA.x, rwyA.y);
    ctx.lineTo(rwyB.x, rwyB.y);
    ctx.stroke();

    // All Helipads
    for (const pad of HELIPADS) {
      const pt = toScreen(pad.x, pad.z);
      ctx.fillStyle = pad.isMovingRig ? '#f97316' : '#facc15';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = 'bold 12px monospace';
      ctx.textAlign = 'left';
      ctx.fillText(pad.id, pt.x + 7, pt.y + 4);
    }

    // Live KV Nordkapp Coast Guard Frigate
    const ship = getShipPose(tel.timeSec);
    const sPt = toScreen(ship.deckX, ship.deckZ);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(sPt.x - 5, sPt.y - 5, 10, 10);
    ctx.font = 'bold 12px monospace';
    ctx.fillText('KV-NORD', sPt.x + 8, sPt.y + 4);

    // Course line to active target
    if (tel.targetPos) {
      const tPt = toScreen(tel.targetPos.x, tel.targetPos.z);
      ctx.strokeStyle = '#22d3ee';
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(tPt.x, tPt.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Center own-aircraft triangle
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx - 7, cy + 8);
    ctx.lineTo(cx + 7, cy + 8);
    ctx.closePath();
    ctx.fill();

    // Header & wind info
    ctx.fillStyle = 'rgba(15,23,42,0.85)';
    ctx.fillRect(x0, y0, w, 30);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`MAP HDG ${Math.round(state.headingDeg).toString().padStart(3, '0')}°`, x0 + 12, y0 + 20);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`WIND ${Math.round(tel.windFromDeg)}°/${Math.round(tel.windSpeedMs * 1.94384)}KT`, x0 + w - 12, y0 + 20);

    ctx.restore();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x0, y0, w, h, 14);
    ctx.stroke();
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

    const { vFwd, vRight } = projectHorizontalBodyVel(heli.vel, heli.headingDeg);

    const scale = r / 13;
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
    ctx.fillText(`HDG ${Math.round(heli.headingDeg).toString().padStart(3, '0')}°`, cx, cy - r - 14);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '14px monospace';
    ctx.fillText(`HOVER DRIFT (${(heli.groundSpeedMs * 1.94384).toFixed(1)} kt)`, cx, cy + r + 26);
    ctx.restore();
  }

  private drawHeliEngineGauges(ctx: CanvasRenderingContext2D, heli: HelicopterState): void {
    const x = 925;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x, 22, 335, 392);
    ctx.strokeStyle = '#334155';
    ctx.strokeRect(x, 22, 335, 392);

    const nrPct = heli.nrNorm * 100;
    const ngPct = heli.ngNorm * 100;
    const totC = Math.round(140 + heli.ngNorm * 420 + heli.torquePct * 2.1);

    // Circular Dual-Needle NR / NG Tachometer
    const gcx = x + 168;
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

    const valToAng = (pct: number) =>
      ((135 + (Math.max(0, Math.min(120, pct)) / 120) * 270) * Math.PI) / 180;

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

    const ngAng = valToAng(ngPct);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(gcx, gcy);
    ctx.lineTo(gcx + Math.cos(ngAng) * (gr - 28), gcy + Math.sin(ngAng) * (gr - 28));
    ctx.stroke();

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

    this.drawBarGauge(ctx, x + 22, 224, 290, 26, 'TORQUE %', heli.torquePct, 130, heli.torquePct > 105 ? '#ef4444' : '#a855f7');

    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`COLL: ${heli.collectiveDeg.toFixed(1)}°   TOT: ${totC}°C`, x + 22, 296);
    ctx.fillText(`IGE PUTE:   ${Math.round(heli.igeFactor * 100)}%`, x + 22, 326);
    ctx.fillText(`ETL LØFT:   ${Math.round(heli.etlFactor * 100)}%`, x + 22, 356);
    ctx.fillText(`G-LOAD:     ${heli.gLoad.toFixed(2)} g`, x + 22, 386);
  }

  private drawPlaneEngineGauges(ctx: CanvasRenderingContext2D, plane: AirplaneState): void {
    const x = 925;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x, 22, 335, 392);
    ctx.strokeStyle = '#334155';
    ctx.strokeRect(x, 22, 335, 392);

    this.drawBarGauge(ctx, x + 22, 52, 290, 32, 'PROP RPM', plane.propRpm, 2800, '#22c55e');
    this.drawBarGauge(ctx, x + 22, 132, 290, 32, 'THROTTLE %', plane.throttle * 100, 100, '#38bdf8');
    this.drawBarGauge(ctx, x + 22, 212, 290, 32, 'STALL MARGIN', (1 - plane.stallSeverity) * 100, 100, plane.stallSeverity > 0.3 ? '#ef4444' : '#facc15');

    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 17px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`HDG:  ${Math.round(plane.headingDeg).toString().padStart(3, '0')}°`, x + 22, 302);
    ctx.fillText(`AoA:  ${plane.aoaDeg.toFixed(1)}°   FLAPS: ${Math.round(plane.flapsNorm * 100)}%`, x + 22, 336);
    ctx.fillText(`G:    ${plane.gLoad.toFixed(2)} g`, x + 22, 370);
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

  private drawAnnunciators(ctx: CanvasRenderingContext2D, tel: AvionicsTelemetry, showMap: boolean): void {
    const warnings: Array<{ text: string; bg: string; fg: string }> = [];
    if (tel.trimActive) warnings.push({ text: 'FORCE TRIM', bg: '#0284c7', fg: '#ffffff' });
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
    ctx.fillRect(20, 434, 1240, 58);

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${tel.flightModeLabel}  |  MFD:${showMap ? 'MAP' : 'HVR'}`, 34, 470);

    let bx = 450;
    for (const w of warnings.slice(0, 5)) {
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
