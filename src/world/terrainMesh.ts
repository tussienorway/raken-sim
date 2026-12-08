import * as THREE from 'three';
import {
  HELIPADS,
  RUNWAY_ENRK,
  getNaturalTerrainHeight,
  getRigMotion,
} from './worldData';
import { populateFjordScenery, upgradeTerrainMaterial } from './terrainShader';
import { upgradeWaterWithShader, type WaterShaderHandle } from './waterShader';
import type { WeatherPreset } from './skyShader';

export interface WorldVisualHandles {
  group: THREE.Group;
  rigDeckGroup: THREE.Group;
  windsockCone: THREE.Mesh;
  beaconGroup: THREE.Group;
  nightLights: THREE.Object3D[];
  terrainMaterial: THREE.Material;
  waterMesh: THREE.Mesh;
  waterShader: WaterShaderHandle;
  update: (
    timeSec: number,
    windFromDeg: number,
    windSpeedMs: number,
    preset: WeatherPreset,
    rotorWorldPos: THREE.Vector3,
    rotorThrustN: number,
    aglMeters: number,
    aircraftPos: THREE.Vector3
  ) => void;
}

export function buildBasicWorldScene(scene: THREE.Scene): WorldVisualHandles {
  const group = new THREE.Group();
  const nightLights: THREE.Object3D[] = [];

  // 1. High-resolution Terrain mesh (14 km x 14 km, 440 x 440 segments)
  const size = 14000;
  const segs = 440;
  const geom = new THREE.PlaneGeometry(size, size, segs, segs);
  geom.rotateX(-Math.PI / 2);

  const posAttr = geom.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const y = getNaturalTerrainHeight(x, z);
    posAttr.setY(i, y);

    // Compute subtle base biome vertex color (upgraded with tri-planar GLSL shader in Pass 1!)
    let r = 0.22, g = 0.34, b = 0.18;
    if (y < 1.2) {
      r = 0.42; g = 0.39; b = 0.32;
    } else if (y > 460) {
      r = 0.88; g = 0.91; b = 0.95;
    } else if (y > 230) {
      r = 0.36; g = 0.37; b = 0.39;
    }
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();

  const terrainMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.04,
  });
  upgradeTerrainMaterial(terrainMaterial);
  const terrainMesh = new THREE.Mesh(geom, terrainMaterial);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // 2. Fjord Ocean Mesh upgraded with custom GLSL wave + rotor downwash shader
  const waterGeom = new THREE.PlaneGeometry(24000, 24000, 128, 128);
  waterGeom.rotateX(-Math.PI / 2);
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x0f3b56 });
  const waterMesh = new THREE.Mesh(waterGeom, waterMat);
  waterMesh.position.y = 0;
  waterMesh.receiveShadow = true;
  const waterShader = upgradeWaterWithShader(waterMesh);
  group.add(waterMesh);

  // 3. ENRK Runway, Threshold Markings, Hangars & Control Tower
  const rwyMat = new THREE.MeshStandardMaterial({ color: 0x26292e, roughness: 0.85 });
  const rwy = new THREE.Mesh(new THREE.BoxGeometry(RUNWAY_ENRK.length, 0.2, RUNWAY_ENRK.width), rwyMat);
  rwy.position.set(0, RUNWAY_ENRK.elevation - 0.06, 0);
  rwy.receiveShadow = true;
  group.add(rwy);

  const lineMat = new THREE.MeshBasicMaterial({ color: 0xf1f5f9 });
  for (let x = -540; x <= 540; x += 36) {
    const dash = new THREE.Mesh(new THREE.BoxGeometry(16, 0.04, 0.9), lineMat);
    dash.position.set(x, RUNWAY_ENRK.elevation + 0.06, 0);
    group.add(dash);
  }
  // Runway edge lights & 4-lamp PAPI Glideslope Indicator beside RWY 09 threshold (-460, 4.5, -27)
  const edgeLightMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
  for (let x = -580; x <= 580; x += 60) {
    for (const z of [-19.5, 19.5]) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), edgeLightMat);
      lamp.position.set(x, RUNWAY_ENRK.elevation + 0.28, z);
      group.add(lamp);
      nightLights.push(lamp);
    }
  }

  const papiLamps: THREE.MeshBasicMaterial[] = [];
  for (let pi = 0; pi < 4; pi++) {
    const pMat = new THREE.MeshBasicMaterial({ color: pi < 2 ? 0xffffff : 0xef4444 });
    const pMesh = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.7, 1.1), pMat);
    pMesh.position.set(-460, RUNWAY_ENRK.elevation + 0.45, -26 - pi * 3.2);
    group.add(pMesh);
    papiLamps.push(pMat);
  }

  // Hangar & Tower at ENRK (positioned west/east so H1 faces open Norwegian fjord north!)
  const hangarMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.48, metalness: 0.38 });
  const hangar = new THREE.Mesh(new THREE.BoxGeometry(36, 11, 24), hangarMat);
  hangar.position.set(-220, RUNWAY_ENRK.elevation + 5.5, -130);
  hangar.castShadow = true;
  hangar.receiveShadow = true;
  group.add(hangar);

  const towerShaft = new THREE.Mesh(
    new THREE.BoxGeometry(7, 22, 7),
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.6 })
  );
  towerShaft.position.set(22, RUNWAY_ENRK.elevation + 11, -118);
  towerShaft.castShadow = true;
  group.add(towerShaft);

  const towerCab = new THREE.Mesh(
    new THREE.CylinderGeometry(5.8, 4.6, 4.5, 8),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.15, metalness: 0.7 })
  );
  towerCab.position.set(22, RUNWAY_ENRK.elevation + 23.5, -118);
  group.add(towerCab);

  // Rotating airport beacon
  const beaconGroup = new THREE.Group();
  beaconGroup.position.set(22, RUNWAY_ENRK.elevation + 26.8, -118);
  const bGreen = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 8), new THREE.MeshBasicMaterial({ color: 0x22c55e }));
  bGreen.position.x = 0.7;
  const bWhite = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  bWhite.position.x = -0.7;
  beaconGroup.add(bGreen, bWhite);
  group.add(beaconGroup);

  // Windsock near Helipad H1
  const sockPole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.14, 7.5, 8),
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0 })
  );
  sockPole.position.set(-55, RUNWAY_ENRK.elevation + 3.75, -52);
  group.add(sockPole);
  const windsockCone = new THREE.Mesh(
    new THREE.ConeGeometry(0.45, 2.8, 10, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xf97316, side: THREE.DoubleSide, roughness: 0.7 })
  );
  windsockCone.rotation.x = Math.PI / 2;
  windsockCone.position.set(-55, RUNWAY_ENRK.elevation + 7.2, -52);
  group.add(windsockCone);

  // 4. Helipads & Hospital / Alpine / Offshore Rig
  const rigDeckGroup = new THREE.Group();
  const padConcreteMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 });
  const hYellowMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
  const padLedMat = new THREE.MeshBasicMaterial({ color: 0x4ade80 });

  for (const pad of HELIPADS) {
    const targetParent = pad.isMovingRig ? rigDeckGroup : group;
    const baseY = pad.isMovingRig ? 0 : pad.y;
    const padDisk = new THREE.Mesh(new THREE.CylinderGeometry(pad.radius, pad.radius + 0.4, 0.45, 28), padConcreteMat);
    padDisk.position.set(pad.isMovingRig ? 0 : pad.x, baseY - 0.22, pad.isMovingRig ? 0 : pad.z);
    padDisk.receiveShadow = true;
    targetParent.add(padDisk);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(pad.radius * 0.68, pad.radius * 0.76, 32),
      hYellowMat
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pad.isMovingRig ? 0 : pad.x, baseY + 0.03, pad.isMovingRig ? 0 : pad.z);
    targetParent.add(ring);

    // Big 'H' marking
    for (const sx of [-2.4, 2.4]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.04, 6.2), hYellowMat);
      bar.position.set((pad.isMovingRig ? 0 : pad.x) + sx, baseY + 0.03, pad.isMovingRig ? 0 : pad.z);
      targetParent.add(bar);
    }
    const crossBar = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.04, 0.95), hYellowMat);
    crossBar.position.set(pad.isMovingRig ? 0 : pad.x, baseY + 0.03, pad.isMovingRig ? 0 : pad.z);
    targetParent.add(crossBar);

    // Perimeter green LED lights
    for (let li = 0; li < 12; li++) {
      const ang = (li / 12) * Math.PI * 2;
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 8), padLedMat);
      led.position.set(
        (pad.isMovingRig ? 0 : pad.x) + Math.cos(ang) * (pad.radius - 0.5),
        baseY + 0.14,
        (pad.isMovingRig ? 0 : pad.z) + Math.sin(ang) * (pad.radius - 0.5)
      );
      targetParent.add(led);
      nightLights.push(led);
    }

    if (pad.id === 'HOSP') {
      const hospBldg = new THREE.Mesh(
        new THREE.BoxGeometry(32, 36.2, 28),
        new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.7 })
      );
      hospBldg.position.set(pad.x, pad.y - 18.2, pad.z);
      hospBldg.castShadow = true;
      hospBldg.receiveShadow = true;
      group.add(hospBldg);
    }

    if (pad.isMovingRig) {
      rigDeckGroup.position.set(pad.x, pad.y, pad.z);
      const hullMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.5, metalness: 0.5 });
      const legMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.5, metalness: 0.4 });
      const mainHull = new THREE.Mesh(new THREE.BoxGeometry(44, 10, 44), hullMat);
      mainHull.position.set(0, -8, 12);
      rigDeckGroup.add(mainHull);
      for (const lx of [-16, 16]) {
        for (const lz of [-4, 28]) {
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.5, 48, 12), legMat);
          leg.position.set(lx, -24, lz);
          rigDeckGroup.add(leg);
        }
      }
      const derrick = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 3.6, 36, 4), legMat);
      derrick.position.set(0, 12, 22);
      rigDeckGroup.add(derrick);
      group.add(rigDeckGroup);
    }
  }

  const scenery = populateFjordScenery(group);
  scene.add(group);

  const rigBase = HELIPADS.find((p) => p.isMovingRig)!;

  return {
    group,
    rigDeckGroup,
    windsockCone,
    beaconGroup,
    nightLights,
    terrainMaterial,
    waterMesh,
    waterShader,
    update(timeSec, windFromDeg, windSpeedMs, preset, rotorWorldPos, rotorThrustN, aglMeters, aircraftPos) {
      beaconGroup.rotation.y = timeSec * 2.2;
      const mot = getRigMotion(timeSec);
      rigDeckGroup.position.y = rigBase.y + mot.dy;
      rigDeckGroup.rotation.x = mot.pitch;
      rigDeckGroup.rotation.z = -mot.roll;

      // Windsock points downwind
      const downRad = ((windFromDeg + 180) * Math.PI) / 180;
      windsockCone.rotation.y = downRad;
      const droop = THREE.MathUtils.lerp(0.95, 0.08, Math.min(1, windSpeedMs / 10));
      windsockCone.rotation.x = Math.PI / 2 - droop + Math.sin(timeSec * 6) * 0.05;

      for (const nl of nightLights) {
        nl.visible = preset.nightFactor > 0.25 || nl.position.y < 100;
      }

      // Live 4-lamp PAPI glideslope colors relative to RWY 09 aiming point (-460, 4.5, 0)
      const dxRwy = Math.max(20, Math.abs(aircraftPos.x + 460));
      const slopeDeg = (Math.atan2(Math.max(0, aircraftPos.y - RUNWAY_ENRK.elevation), dxRwy) * 180) / Math.PI;
      const thresholds = [2.5, 2.85, 3.15, 3.5];
      for (let pi = 0; pi < 4; pi++) {
        papiLamps[pi].color.setHex(slopeDeg > thresholds[pi] ? 0xffffff : 0xef4444);
      }

      waterShader.update(timeSec, rotorWorldPos, rotorThrustN, aglMeters, preset);
      scenery.update(timeSec);
    },
  };
}
