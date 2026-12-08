import type { AircraftKind } from '../cockpit/avionicsCanvas';
import type { AirplaneState } from '../physics/airplane';
import type { HelicopterState } from '../physics/helicopter';

/**
 * Procedural zero-asset WebAudio aviation acoustics engine:
 * - Main Rotor blade-pass pulse (NR * 3 / 60 Hz = ~19.7 Hz) + harmonic thump
 * - Blade-Vortex Interaction (BVI) blade slap during flares/VRS/high-G turns
 * - Turboshaft NG whine & Tail Rotor buzz
 * - Fixed-wing turboprop roar + aerodynamic slipstream hiss
 * - Cockpit low-RPM / VRS / stall alerts & landing skid/wheel thump
 */
export class FlightSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private rotorOsc: OscillatorNode | null = null;
  private rotorGain: GainNode | null = null;
  private bviOsc: OscillatorNode | null = null;
  private bviGain: GainNode | null = null;
  private turbineOsc: OscillatorNode | null = null;
  private turbineGain: GainNode | null = null;
  private tailOsc: OscillatorNode | null = null;
  private tailGain: GainNode | null = null;
  private windNoiseGain: GainNode | null = null;
  private alertOsc: OscillatorNode | null = null;
  private alertGain: GainNode | null = null;

  private muted = false;
  private initialized = false;
  private wasOnGround = true;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.28;
      master.connect(ctx.destination);
      this.masterGain = master;

      // 1. Main Rotor low-frequency blade-pass thump
      const rFilter = ctx.createBiquadFilter();
      rFilter.type = 'lowpass';
      rFilter.frequency.value = 145;
      this.rotorOsc = ctx.createOscillator();
      this.rotorOsc.type = 'sawtooth';
      this.rotorOsc.frequency.value = 19.7;
      this.rotorGain = ctx.createGain();
      this.rotorGain.gain.value = 0;
      this.rotorOsc.connect(rFilter).connect(this.rotorGain).connect(master);
      this.rotorOsc.start();

      // 2. BVI blade slap (mid-low pulse)
      const bFilter = ctx.createBiquadFilter();
      bFilter.type = 'bandpass';
      bFilter.frequency.value = 180;
      bFilter.Q.value = 2.2;
      this.bviOsc = ctx.createOscillator();
      this.bviOsc.type = 'triangle';
      this.bviOsc.frequency.value = 39.4;
      this.bviGain = ctx.createGain();
      this.bviGain.gain.value = 0;
      this.bviOsc.connect(bFilter).connect(this.bviGain).connect(master);
      this.bviOsc.start();

      // 3. Turboshaft NG whine
      this.turbineOsc = ctx.createOscillator();
      this.turbineOsc.type = 'sine';
      this.turbineOsc.frequency.value = 980;
      this.turbineGain = ctx.createGain();
      this.turbineGain.gain.value = 0;
      this.turbineOsc.connect(this.turbineGain).connect(master);
      this.turbineOsc.start();

      // 4. Tail Rotor buzz
      const tFilter = ctx.createBiquadFilter();
      tFilter.type = 'bandpass';
      tFilter.frequency.value = 240;
      this.tailOsc = ctx.createOscillator();
      this.tailOsc.type = 'sawtooth';
      this.tailOsc.frequency.value = 98;
      this.tailGain = ctx.createGain();
      this.tailGain.gain.value = 0;
      this.tailOsc.connect(tFilter).connect(this.tailGain).connect(master);
      this.tailOsc.start();

      // 5. Filtered aerodynamic wind / rotor rush noise
      const bufSize = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuf;
      noiseSrc.loop = true;
      const nFilter = ctx.createBiquadFilter();
      nFilter.type = 'bandpass';
      nFilter.frequency.value = 520;
      nFilter.Q.value = 0.7;
      this.windNoiseGain = ctx.createGain();
      this.windNoiseGain.gain.value = 0;
      noiseSrc.connect(nFilter).connect(this.windNoiseGain).connect(master);
      noiseSrc.start();

      // 6. Cockpit Warning Horn (Low NR / VRS / Stall)
      this.alertOsc = ctx.createOscillator();
      this.alertOsc.type = 'square';
      this.alertOsc.frequency.value = 780;
      this.alertGain = ctx.createGain();
      this.alertGain.gain.value = 0;
      this.alertOsc.connect(this.alertGain).connect(master);
      this.alertOsc.start();

      this.initialized = true;
    } catch {
      // Ignore WebAudio restrictions in headless tests
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 0.28, this.ctx.currentTime, 0.04);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public update(
    kind: AircraftKind,
    heli: HelicopterState,
    plane: AirplaneState,
    timeSec: number
  ): void {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;

    if (kind === 'helicopter') {
      const bladePassHz = Math.max(4, (heli.nrNorm * 393.4 * 3) / 60);
      const thrustNorm = Math.min(1.4, Math.abs(heli.rotorThrustN) / 16500);
      this.rotorOsc?.frequency.setTargetAtTime(bladePassHz, t, 0.05);
      this.rotorGain?.gain.setTargetAtTime(0.18 + thrustNorm * 0.24, t, 0.06);

      // BVI slap during VRS, high G load, or fast descent flare
      const bviFactor = Math.min(
        1,
        heli.vrsSeverity * 1.1 + Math.max(0, heli.gLoad - 1.25) * 0.6 + heli.retreatingStallSeverity * 0.8
      );
      this.bviOsc?.frequency.setTargetAtTime(bladePassHz * 2.0, t, 0.05);
      this.bviGain?.gain.setTargetAtTime(bviFactor * 0.22, t, 0.05);

      this.turbineOsc?.frequency.setTargetAtTime(340 + heli.ngNorm * 740, t, 0.08);
      this.turbineGain?.gain.setTargetAtTime(heli.ngNorm * 0.045, t, 0.08);

      const tailLoad = Math.min(1, Math.abs(heli.tailThrustN) / 2200);
      this.tailOsc?.frequency.setTargetAtTime(75 + heli.nrNorm * 36, t, 0.05);
      this.tailGain?.gain.setTargetAtTime((0.03 + tailLoad * 0.07) * heli.nrNorm, t, 0.05);

      const rush = Math.min(0.24, (heli.iasMs / 65) * 0.14 + thrustNorm * 0.08);
      this.windNoiseGain?.gain.setTargetAtTime(rush, t, 0.06);

      // Cockpit horn on Low NR (<90%) or severe VRS
      const lowNr = !heli.onGround && heli.nrNorm < 0.90;
      const vrsBeep = heli.vrsSeverity > 0.35;
      const beepPulse = Math.sin(timeSec * 14) > 0 ? 1 : 0;
      const alertVol = (lowNr || vrsBeep) ? beepPulse * 0.07 : 0;
      this.alertOsc?.frequency.setTargetAtTime(lowNr ? 860 : 620, t, 0.02);
      this.alertGain?.gain.setTargetAtTime(alertVol, t, 0.02);

      // Skid touchdown thump
      if (!this.wasOnGround && heli.onGround) {
        this.playTouchdownThump(Math.min(1, heli.touchdownSpeedMs / 4));
      }
      this.wasOnGround = heli.onGround;
    } else {
      const propHz = Math.max(18, (plane.propRpm * 3) / 60);
      this.rotorOsc?.frequency.setTargetAtTime(propHz, t, 0.05);
      this.rotorGain?.gain.setTargetAtTime(0.14 + plane.throttle * 0.22, t, 0.06);
      this.bviGain?.gain.setTargetAtTime(0, t, 0.05);

      this.turbineOsc?.frequency.setTargetAtTime(280 + plane.throttle * 420, t, 0.08);
      this.turbineGain?.gain.setTargetAtTime(0.02 + plane.throttle * 0.03, t, 0.08);
      this.tailGain?.gain.setTargetAtTime(0, t, 0.05);

      this.windNoiseGain?.gain.setTargetAtTime(Math.min(0.28, (plane.iasMs / 75) * 0.22), t, 0.06);

      const stallBeep = !plane.onGround && plane.stallSeverity > 0.35 && Math.sin(timeSec * 18) > 0;
      this.alertOsc?.frequency.setTargetAtTime(920, t, 0.02);
      this.alertGain?.gain.setTargetAtTime(stallBeep ? 0.075 : 0, t, 0.02);

      if (!this.wasOnGround && plane.onGround) {
        this.playTouchdownThump(0.5);
      }
      this.wasOnGround = plane.onGround;
    }
  }

  private playTouchdownThump(strength: number): void {
    if (!this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, t);
    osc.frequency.exponentialRampToValueAtTime(34, t + 0.16);
    g.gain.setValueAtTime(0.25 * Math.max(0.2, strength), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(g).connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.19);
  }
}
