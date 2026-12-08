import * as THREE from 'three';
import type { HelicopterState } from '../physics/helicopter';
import type { AirplaneState } from '../physics/airplane';
import { HELIPADS, RUNWAY_ENRK, getRigMotion, getShipPose } from '../world/worldData';
import type { AircraftKind } from '../cockpit/avionicsCanvas';

export interface ScenarioDefinition {
  id: 'free' | 'hover' | 'rig' | 'alpine' | 'auto' | 'ship';
  title: string;
  brief: string;
  targetPos?: { x: number; y: number; z: number };
  recommendedWeather?: 'day' | 'sunset' | 'fog' | 'night';
}

export const SCENARIOS: Record<ScenarioDefinition['id'], ScenarioDefinition> = {
  free: {
    id: 'free',
    title: 'F1: ENRK Fjord Flyplass',
    brief: 'Fri flyging langs norsk fjord, sykehustak, fjelltopp (680m), oljeplattform og KV Nordkapp.',
  },
  hover: {
    id: 'hover',
    title: 'F2: Presisjons-Hover & Piruett',
    brief: 'Hold stabil hover i porten (3–6 m AGL) i 12 sek, snu 360° med pedaler, og land mykt (< 1.2 m/s).',
    targetPos: { x: HELIPADS[0].x, y: HELIPADS[0].y + 4.5, z: HELIPADS[0].z },
  },
  rig: {
    id: 'rig',
    title: 'F3: Nordsjø Oljeplattform i Sidevind',
    brief: 'Fly inn i 16 kt sidevind og land på det rullende helidekket (Ekofisk-Nord).',
    targetPos: { x: HELIPADS[4].x, y: HELIPADS[4].y, z: HELIPADS[4].z },
  },
  alpine: {
    id: 'alpine',
    title: 'F4: Alpin Fjelltopp Redning (680 m)',
    brief: 'Pass på tynnere fjelluft og orografisk oppdrift — land kontrollert på Trolltind.',
    targetPos: { x: HELIPADS[3].x, y: HELIPADS[3].y, z: HELIPADS[3].z },
  },
  auto: {
    id: 'auto',
    title: 'F5: Autorotasjon (Motorstopp)',
    brief: 'Senk collective straks for grønn NR (92–107%), glid mot ENRK, flare og sett ned mykt (< 2.8 m/s)!',
    targetPos: { x: RUNWAY_ENRK.centerX, y: RUNWAY_ENRK.elevation, z: RUNWAY_ENRK.centerZ },
  },
  ship: {
    id: 'ship',
    title: 'F6: Kystvakt-Fregatt i Fart',
    brief: 'Match kurs & 15 kt fart på KV Nordkapp og land kontrollert på akterdekket!',
    targetPos: { x: 80, y: 5.4, z: -585 },
  },
};

export class ScenarioManager {
  public activeId: ScenarioDefinition['id'] = 'free';
  public hoverSeconds = 0;
  public yawTurnAccumDeg = 0;
  private lastHeading = 0;
  public completed = false;
  public score = 0;
  public statusText = '';

  private beaconRing: THREE.Mesh;
  private beaconBeam: THREE.Mesh;

  constructor(scene: THREE.Scene) {
    this.beaconRing = new THREE.Mesh(
      new THREE.TorusGeometry(6.5, 0.25, 10, 32),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72 })
    );
    this.beaconRing.rotation.x = Math.PI / 2;

    this.beaconBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.6, 6.2, 42, 16, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.beaconBeam.position.y = 21;

    this.beaconRing.add(this.beaconBeam);
    this.beaconRing.visible = false;
    scene.add(this.beaconRing);
  }

  public startScenario(id: ScenarioDefinition['id'], headingDeg: number): void {
    this.activeId = id;
    this.hoverSeconds = 0;
    this.yawTurnAccumDeg = 0;
    this.lastHeading = headingDeg;
    this.completed = false;
    this.score = 0;
    this.statusText = SCENARIOS[id].brief;
  }

  public getTargetPos(timeSec: number): { x: number; y: number; z: number } {
    if (this.activeId === 'ship') {
      const sp = getShipPose(timeSec);
      return { x: sp.deckX, y: sp.deckY + 0.6, z: sp.deckZ };
    }
    if (this.activeId === 'rig') {
      return {
        x: HELIPADS[4].x,
        y: HELIPADS[4].y + getRigMotion(timeSec).dy + 0.6,
        z: HELIPADS[4].z,
      };
    }
    const def = SCENARIOS[this.activeId];
    return def.targetPos ?? { x: HELIPADS[0].x, y: HELIPADS[0].y, z: HELIPADS[0].z };
  }

  public update(
    kind: AircraftKind,
    heli: HelicopterState,
    plane: AirplaneState,
    dt: number,
    timeSec: number
  ): { title: string; html: string } {
    const def = SCENARIOS[this.activeId];
    const state = kind === 'helicopter' ? heli : plane;

    if (!def.targetPos || this.activeId === 'free') {
      this.beaconRing.visible = false;
      const padDist = Math.round(Math.hypot(state.pos.x - HELIPADS[0].x, state.pos.z - HELIPADS[0].z));
      return {
        title: def.title,
        html: `${def.brief}<br><span style="color:#94a3b8">Avstand ENRK H1: ${padDist}m | Dra mus i cockpit for utsikt</span>`,
      };
    }

    this.beaconRing.visible = true;
    let targetX = def.targetPos.x;
    let targetY = def.targetPos.y;
    let targetZ = def.targetPos.z;
    if (this.activeId === 'rig') {
      targetY += getRigMotion(timeSec).dy + 0.6;
    } else if (this.activeId === 'ship') {
      const sp = getShipPose(timeSec);
      targetX = sp.deckX;
      targetY = sp.deckY + 0.6;
      targetZ = sp.deckZ;
    }
    this.beaconRing.position.set(targetX, targetY, targetZ);

    const distHoriz = Math.hypot(state.pos.x - targetX, state.pos.z - targetZ);
    const mat = this.beaconRing.material as THREE.MeshBasicMaterial;

    if (this.activeId === 'hover' && kind === 'helicopter') {
      const inBox = distHoriz < 5.0 && heli.aglMeters >= 2.2 && heli.aglMeters <= 7.5;
      if (inBox) {
        this.hoverSeconds += dt;
        let dh = heli.headingDeg - this.lastHeading;
        if (dh > 180) dh -= 360;
        if (dh < -180) dh += 360;
        this.yawTurnAccumDeg += Math.abs(dh);
      }
      this.lastHeading = heli.headingDeg;
      mat.color.setHex(inBox ? 0x22c55e : 0x38bdf8);

      if (this.hoverSeconds >= 10 && heli.onGround && distHoriz < 9 && !heli.crashed) {
        this.completed = true;
        this.score = Math.round(Math.max(60, 100 - heli.touchdownSpeedMs * 15));
      }

      return {
        title: def.title,
        html: this.completed
          ? `<strong style="color:#4ade80">BESTÅTT (${this.score} poeng)!</strong> Myk landing etter hover.`
          : `Hover i port: <b>${this.hoverSeconds.toFixed(1)} / 10.0s</b> | Piruett: <b>${Math.min(360, Math.round(this.yawTurnAccumDeg))}°</b> | Avstand: ${distHoriz.toFixed(1)}m`,
      };
    }

    if (this.activeId === 'auto' && kind === 'helicopter') {
      mat.color.setHex(heli.nrNorm >= 0.90 ? 0x22c55e : 0xef4444);
      if (heli.onGround && !heli.crashed && heli.aglMeters < 1.2) {
        this.completed = true;
        this.score = heli.touchdownSpeedMs <= 2.8 ? 100 : 75;
      }
      return {
        title: def.title,
        html: this.completed
          ? `<strong style="color:#4ade80">AUTOROTASJON BESTÅTT!</strong> Touchdown ${heli.touchdownSpeedMs.toFixed(2)} m/s (${this.score}p)`
          : `NR: <b>${Math.round(heli.nrNorm * 100)}%</b> | AGL: <b>${heli.aglMeters.toFixed(0)}m</b> | Avstand ENRK: ${Math.round(distHoriz)}m`,
      };
    }

    // Rig & Alpine landing scenarios
    const landedOnTarget =
      state.onGround &&
      !state.crashed &&
      distHoriz <= 16 &&
      Math.abs(state.pos.y - targetY) < 4.5;
    if (landedOnTarget) {
      this.completed = true;
      this.score = 100;
    }
    mat.color.setHex(distHoriz < 30 ? 0x4ade80 : 0xfacc15);

    return {
      title: def.title,
      html: this.completed
        ? `<strong style="color:#4ade80">LANDING FULLFØRT!</strong> Sikret på plattform (${this.score}p).`
        : `${def.brief}<br>Avstand mål: <b>${Math.round(distHoriz)}m</b> | AGL: ${state.aglMeters.toFixed(1)}m`,
    };
  }
}
