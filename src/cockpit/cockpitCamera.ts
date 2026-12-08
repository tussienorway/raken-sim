import * as THREE from 'three';
import type { AircraftKind } from './avionicsCanvas';
import type { Quat, Vec3 } from '../physics/math3d';

export type CameraMode = 'cockpit' | 'chase' | 'spot';

export class CockpitCameraController {
  public mode: CameraMode = 'cockpit';
  private lookYaw = 0;
  private lookPitch = -0.08;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private smoothAccelLag = new THREE.Vector3();

  constructor(domElement: HTMLElement) {
    domElement.addEventListener('mousedown', (e) => {
      if (e.button === 2 || e.button === 0) {
        this.dragging = true;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
      }
    });
    window.addEventListener('mouseup', () => {
      this.dragging = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.lookYaw = THREE.MathUtils.clamp(this.lookYaw - dx * 0.0045, -2.1, 2.1);
      this.lookPitch = THREE.MathUtils.clamp(this.lookPitch - dy * 0.0045, -1.1, 0.9);
    });
    domElement.addEventListener('contextmenu', (e) => e.preventDefault());
    domElement.addEventListener('dblclick', () => this.resetLook());
  }

  public cycleMode(): CameraMode {
    const order: CameraMode[] = ['cockpit', 'chase', 'spot'];
    this.mode = order[(order.indexOf(this.mode) + 1) % order.length];
    return this.mode;
  }

  public resetLook(): void {
    this.lookYaw = 0;
    this.lookPitch = -0.08;
  }

  public getModeLabel(): string {
    if (this.mode === 'cockpit') return 'Cockpit [1P]';
    if (this.mode === 'chase') return 'Følgekamera [3P]';
    return 'Spotter-tårn';
  }

  public update(
    camera: THREE.PerspectiveCamera,
    pos: Vec3,
    quat: Quat,
    kind: AircraftKind,
    gLoad: number,
    shakeIntensity: number,
    timeSec: number,
    dt: number
  ): void {
    const p = new THREE.Vector3(pos.x, pos.y, pos.z);
    const q = new THREE.Quaternion(quat.x, quat.y, quat.z, quat.w);

    if (this.mode === 'cockpit') {
      // Pilot eye inside 3D cockpit: angled slightly down toward EFIS + Cyclic + Chin Window
      const baseEye =
        kind === 'helicopter'
          ? new THREE.Vector3(0.34, 0.56, -0.32)
          : new THREE.Vector3(0.0, 0.48, -0.05);

      const targetLag = new THREE.Vector3(0, THREE.MathUtils.clamp((1 - gLoad) * 0.025, -0.05, 0.05), 0);
      this.smoothAccelLag.lerp(targetLag, Math.min(1, dt * 8));

      // Subtle 3-per-rev rotor harmonic vibration in ETL / VRS / RBS
      const shake = new THREE.Vector3(
        Math.sin(timeSec * 124) * shakeIntensity * 0.008,
        Math.cos(timeSec * 155) * shakeIntensity * 0.010,
        0
      );

      const eyeLocal = baseEye.clone().add(this.smoothAccelLag).add(shake);
      const eyeWorld = eyeLocal.applyQuaternion(q).add(p);

      const lookEuler = new THREE.Euler(this.lookPitch, this.lookYaw, 0, 'YXZ');
      const lookQuat = new THREE.Quaternion().setFromEuler(lookEuler);
      const worldQuat = q.clone().multiply(lookQuat);

      camera.position.copy(eyeWorld);
      camera.quaternion.copy(worldQuat);
      if (camera.fov !== 72) {
        camera.fov = 72;
        camera.updateProjectionMatrix();
      }
    } else if (this.mode === 'chase') {
      const offsetLocal = new THREE.Vector3(
        Math.sin(this.lookYaw) * 12.5,
        3.4 - Math.sin(this.lookPitch) * 4.0,
        Math.cos(this.lookYaw) * 12.5
      );
      const desiredPos = offsetLocal.applyQuaternion(q).add(p);
      camera.position.lerp(desiredPos, Math.min(1, dt * 7));
      const lookTarget = p.clone().add(new THREE.Vector3(0, 0.8, 0));
      camera.lookAt(lookTarget);
      if (camera.fov !== 62) {
        camera.fov = 62;
        camera.updateProjectionMatrix();
      }
    } else {
      // Spotter camera looking from offset vantage point
      const spotPos = new THREE.Vector3(p.x - 24, Math.max(p.y + 4, 8), p.z + 24);
      camera.position.lerp(spotPos, Math.min(1, dt * 2.5));
      camera.lookAt(p);
      if (camera.fov !== 55) {
        camera.fov = 55;
        camera.updateProjectionMatrix();
      }
    }
  }
}
