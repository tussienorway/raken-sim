import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { NormalizedControls } from '../input/calibration';
import type { AirplaneState } from '../physics/airplane';
import type { HelicopterState } from '../physics/helicopter';
import type { AircraftKind, AvionicsCanvas } from './avionicsCanvas';

export class AircraftVisualController {
  public readonly container = new THREE.Group();
  private heliRoot: THREE.Object3D | null = null;
  private planeRoot: THREE.Object3D | null = null;

  private mainRotorHub: THREE.Object3D | null = null;
  private tailRotorHub: THREE.Object3D | null = null;
  private bladePivots: THREE.Object3D[] = [];
  private cockpitCyclic: THREE.Object3D | null = null;
  private cockpitCollective: THREE.Object3D | null = null;
  private heliPedalL: THREE.Object3D | null = null;
  private heliPedalR: THREE.Object3D | null = null;

  private propHub: THREE.Object3D | null = null;
  private planeStick: THREE.Object3D | null = null;
  private planeThrottle: THREE.Object3D | null = null;
  private planePedalL: THREE.Object3D | null = null;
  private planePedalR: THREE.Object3D | null = null;
  private aileronL: THREE.Object3D | null = null;
  private aileronR: THREE.Object3D | null = null;
  private flapL: THREE.Object3D | null = null;
  private flapR: THREE.Object3D | null = null;
  private elevator: THREE.Object3D | null = null;
  private rudder: THREE.Object3D | null = null;
  private heliStrobe: THREE.Object3D | null = null;
  private planeStrobe: THREE.Object3D | null = null;

  public landingLight: THREE.SpotLight;
  private rotorPhase = 0;
  private tailPhase = 0;
  private propPhase = 0;

  // Optional rotor disk blur mesh attached in Pass 1
  public rotorDiskHook: THREE.Object3D | null = null;

  constructor(scene: THREE.Scene) {
    this.landingLight = new THREE.SpotLight(0xfffbeb, 0, 260, Math.PI / 5, 0.45, 1.2);
    this.landingLight.position.set(0, -0.4, -1.8);
    const target = new THREE.Object3D();
    target.position.set(0, -14, -45);
    this.container.add(this.landingLight);
    this.container.add(target);
    this.landingLight.target = target;
    scene.add(this.container);
  }

  public async loadModels(avionics: AvionicsCanvas): Promise<void> {
    const loader = new GLTFLoader();
    const [heliGltf, planeGltf] = await Promise.all([
      loader.loadAsync('/assets/heli_h125.glb'),
      loader.loadAsync('/assets/plane_bush.glb'),
    ]);

    this.heliRoot = heliGltf.scene;
    this.planeRoot = planeGltf.scene;
    this.planeRoot.visible = false;

    const bindModel = (root: THREE.Object3D) => {
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (obj.name === 'InstrumentScreen') {
            obj.material = new THREE.MeshBasicMaterial({
              map: avionics.texture,
              toneMapped: false,
            });
          } else {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        }
      });
    };

    bindModel(this.heliRoot);
    bindModel(this.planeRoot);

    this.mainRotorHub = this.heliRoot.getObjectByName('MainRotorHub') ?? null;
    this.tailRotorHub = this.heliRoot.getObjectByName('TailRotorHub') ?? null;
    this.bladePivots = [0, 1, 2]
      .map((i) => this.heliRoot!.getObjectByName(`BladePivot_${i}`))
      .filter((o): o is THREE.Object3D => Boolean(o));

    this.cockpitCyclic = this.heliRoot.getObjectByName('CockpitCyclic') ?? null;
    this.cockpitCollective = this.heliRoot.getObjectByName('CockpitCollective') ?? null;
    this.heliPedalL = this.heliRoot.getObjectByName('CockpitPedalL') ?? null;
    this.heliPedalR = this.heliRoot.getObjectByName('CockpitPedalR') ?? null;
    this.heliStrobe = this.heliRoot.getObjectByName('StrobeBeacon') ?? null;

    this.propHub = this.planeRoot.getObjectByName('PropHub') ?? null;
    this.planeStick = this.planeRoot.getObjectByName('CockpitStick') ?? null;
    this.planeThrottle = this.planeRoot.getObjectByName('CockpitThrottle') ?? null;
    this.planePedalL = this.planeRoot.getObjectByName('CockpitPedalL') ?? null;
    this.planePedalR = this.planeRoot.getObjectByName('CockpitPedalR') ?? null;
    this.aileronL = this.planeRoot.getObjectByName('AileronL') ?? null;
    this.aileronR = this.planeRoot.getObjectByName('AileronR') ?? null;
    this.flapL = this.planeRoot.getObjectByName('FlapL') ?? null;
    this.flapR = this.planeRoot.getObjectByName('FlapR') ?? null;
    this.elevator = this.planeRoot.getObjectByName('Elevator') ?? null;
    this.rudder = this.planeRoot.getObjectByName('Rudder') ?? null;
    this.planeStrobe = this.planeRoot.getObjectByName('StrobeBeacon') ?? null;

    this.container.add(this.heliRoot);
    this.container.add(this.planeRoot);
  }

  public getMainRotorWorldPos(): THREE.Vector3 {
    const out = new THREE.Vector3(0, 1.85, 0);
    if (this.mainRotorHub) {
      this.mainRotorHub.getWorldPosition(out);
    }
    return out;
  }

  public update(
    kind: AircraftKind,
    heli: HelicopterState,
    plane: AirplaneState,
    controls: NormalizedControls,
    dt: number,
    landingLightOn: boolean,
    timeSec: number
  ): void {
    const isHeli = kind === 'helicopter';
    if (this.heliRoot) this.heliRoot.visible = isHeli;
    if (this.planeRoot) this.planeRoot.visible = !isHeli;

    this.landingLight.intensity = landingLightOn ? 180 : 0;

    // Aviation double-flash strobe cadence (~1.2 Hz)
    const phase = (timeSec * 1.2) % 1.0;
    const strobeOn = phase < 0.08 || (phase > 0.16 && phase < 0.24);
    if (this.heliStrobe) this.heliStrobe.visible = strobeOn;
    if (this.planeStrobe) this.planeStrobe.visible = strobeOn;

    if (isHeli) {
      this.container.position.set(heli.pos.x, heli.pos.y, heli.pos.z);
      this.container.quaternion.set(heli.quat.x, heli.quat.y, heli.quat.z, heli.quat.w);

      // Main rotor spin + Tip-Path-Plane tilt + blade coning
      this.rotorPhase = (this.rotorPhase + heli.nrNorm * 41.2 * dt) % (Math.PI * 2);
      this.tailPhase = (this.tailPhase + heli.nrNorm * 195 * dt) % (Math.PI * 2);

      if (this.mainRotorHub) {
        this.mainRotorHub.rotation.order = 'XZY';
        this.mainRotorHub.rotation.x = -heli.beta1c;
        this.mainRotorHub.rotation.z = -heli.beta1s;
        this.mainRotorHub.rotation.y = this.rotorPhase;
      }
      for (const bp of this.bladePivots) {
        bp.rotation.x = heli.beta0;
      }
      if (this.tailRotorHub) {
        this.tailRotorHub.rotation.x = this.tailPhase;
      }

      // 1:1 Cockpit Flight Controls moving with physical InterLink Plus!
      if (this.cockpitCyclic) {
        this.cockpitCyclic.rotation.z = -controls.roll * 0.28;
        this.cockpitCyclic.rotation.x = controls.pitch * 0.26;
      }
      if (this.cockpitCollective) {
        this.cockpitCollective.rotation.x = -0.15 + controls.collective * 0.55;
      }
      if (this.heliPedalL && this.heliPedalR) {
        this.heliPedalL.position.z = -1.48 + controls.yaw * 0.08;
        this.heliPedalR.position.z = -1.48 - controls.yaw * 0.08;
      }
    } else {
      this.container.position.set(plane.pos.x, plane.pos.y, plane.pos.z);
      this.container.quaternion.set(plane.quat.x, plane.quat.y, plane.quat.z, plane.quat.w);

      this.propPhase = (this.propPhase + (plane.propRpm / 60) * Math.PI * 2 * dt) % (Math.PI * 2);
      if (this.propHub) this.propHub.rotation.z = this.propPhase;

      if (this.planeStick) {
        this.planeStick.rotation.z = -controls.roll * 0.28;
        this.planeStick.rotation.x = controls.pitch * 0.26;
      }
      if (this.planeThrottle) {
        this.planeThrottle.rotation.x = 0.2 - controls.collective * 0.65;
      }
      if (this.planePedalL && this.planePedalR) {
        this.planePedalL.position.z = -0.92 + controls.yaw * 0.08;
        this.planePedalR.position.z = -0.92 - controls.yaw * 0.08;
      }
      if (this.aileronL && this.aileronR) {
        this.aileronL.rotation.x = controls.roll * 0.42;
        this.aileronR.rotation.x = -controls.roll * 0.42;
      }
      if (this.flapL && this.flapR) {
        this.flapL.rotation.x = -plane.flapsNorm * 0.58;
        this.flapR.rotation.x = -plane.flapsNorm * 0.58;
      }
      if (this.elevator) this.elevator.rotation.x = -controls.pitch * 0.4;
      if (this.rudder) this.rudder.rotation.y = -controls.yaw * 0.42;
    }
  }
}
