import * as THREE from 'three';
import type { AircraftKind } from '../cockpit/avionicsCanvas';
import type { AirplaneState } from '../physics/airplane';
import type { HelicopterState } from '../physics/helicopter';

/**
 * Live 3D Engineering Aerodynamic Vector & Rotor Azimuth Blade-Loading Inspector (V key):
 * - 12 color-coded azimuth wedges around the main rotor disk showing live local blade lift
 *   & retreating blade stall (green = nominal, amber = high load, red = retreating stall!)
 * - 3D Force Arrows for Main Rotor Thrust (tilting with TPP), Tail Anti-Torque Thrust,
 *   Parasite Drag, and Local Wind/Orographic Updraft.
 */
export class AeroVectorVisualizer {
  public readonly group = new THREE.Group();
  private sectors: THREE.Mesh[] = [];
  private arrowThrust: THREE.ArrowHelper;
  private arrowTail: THREE.ArrowHelper;
  private arrowDrag: THREE.ArrowHelper;
  private arrowWind: THREE.ArrowHelper;

  constructor(scene: THREE.Scene) {
    this.group.visible = false;

    const numSec = 12;
    for (let i = 0; i < numSec; i++) {
      const startAng = ((i - 0.5) / numSec) * Math.PI * 2;
      const sweep = (Math.PI * 2) / numSec - 0.04;
      const geom = new THREE.RingGeometry(2.1, 5.25, 6, 1, startAng, sweep);
      geom.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: 0x22c55e,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geom, mat);
      this.sectors.push(mesh);
      this.group.add(mesh);
    }

    this.arrowThrust = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 4, 0x22c55e, 0.7, 0.45);
    this.arrowTail = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 2, 0x38bdf8, 0.5, 0.35);
    this.arrowDrag = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(), 2, 0xf59e0b, 0.5, 0.35);
    this.arrowWind = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 2, 0xa855f7, 0.5, 0.35);

    this.group.add(this.arrowThrust, this.arrowTail, this.arrowDrag, this.arrowWind);
    scene.add(this.group);
  }

  public setVisible(v: boolean): void {
    this.group.visible = v;
  }

  public update(
    kind: AircraftKind,
    heli: HelicopterState,
    plane: AirplaneState,
    rotorWorldPos: THREE.Vector3,
    aircraftQuat: THREE.Quaternion
  ): void {
    if (!this.group.visible) return;

    if (kind === 'helicopter') {
      const tppQuat = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(-heli.beta1c, 0, -heli.beta1s, 'XZY')
      );
      const diskQuat = aircraftQuat.clone().multiply(tppQuat);

      for (let i = 0; i < this.sectors.length; i++) {
        const m = this.sectors[i];
        m.visible = true;
        m.position.copy(rotorWorldPos);
        m.quaternion.copy(diskQuat);

        const load = heli.azimuthLoad[i] ?? 1.0;
        const stall = heli.azimuthStall[i] ?? 0;
        const mat = m.material as THREE.MeshBasicMaterial;
        if (stall > 0.15) {
          mat.color.setHex(0xef4444);
          mat.opacity = 0.68;
        } else if (load > 1.35) {
          mat.color.setHex(0xfacc15);
          mat.opacity = 0.55;
        } else {
          mat.color.setHex(0x22c55e);
          mat.opacity = 0.35 + Math.min(0.25, Math.abs(load) * 0.15);
        }
      }

      this.updateArrow(this.arrowThrust, rotorWorldPos, heli.aeroThrustWorld, 1 / 4200, 7.5);
      const tailPos = new THREE.Vector3(0, 0.45, 6.15)
        .applyQuaternion(aircraftQuat)
        .add(new THREE.Vector3(heli.pos.x, heli.pos.y, heli.pos.z));
      this.updateArrow(this.arrowTail, tailPos, heli.aeroTailWorld, 1 / 600, 4.5);
      const cgPos = new THREE.Vector3(heli.pos.x, heli.pos.y, heli.pos.z);
      this.updateArrow(this.arrowDrag, cgPos, heli.aeroDragWorld, 1 / 500, 5.0);
      this.updateArrow(this.arrowWind, rotorWorldPos.clone().add(new THREE.Vector3(0, 1.5, 0)), heli.windWorld, 0.35, 5.0);
    } else {
      for (const m of this.sectors) m.visible = false;
      const cgPos = new THREE.Vector3(plane.pos.x, plane.pos.y + 0.8, plane.pos.z);
      this.updateArrow(this.arrowThrust, cgPos, plane.aeroLiftWorld, 1 / 3200, 7.0);
      this.updateArrow(this.arrowTail, cgPos, plane.aeroThrustWorld, 1 / 1200, 5.0);
      this.updateArrow(this.arrowDrag, cgPos, plane.aeroDragWorld, 1 / 600, 5.0);
      this.updateArrow(this.arrowWind, cgPos.clone().add(new THREE.Vector3(0, 1.5, 0)), plane.windWorld, 0.35, 5.0);
    }
  }

  private updateArrow(
    arrow: THREE.ArrowHelper,
    origin: THREE.Vector3,
    vec: { x: number; y: number; z: number },
    scale: number,
    maxLen: number
  ): void {
    const mag = Math.hypot(vec.x, vec.y, vec.z);
    if (mag * scale < 0.25) {
      arrow.visible = false;
      return;
    }
    arrow.visible = true;
    arrow.position.copy(origin);
    arrow.setDirection(new THREE.Vector3(vec.x / mag, vec.y / mag, vec.z / mag));
    const len = Math.min(maxLen, mag * scale);
    arrow.setLength(len, Math.min(0.8, len * 0.28), Math.min(0.45, len * 0.16));
  }
}
