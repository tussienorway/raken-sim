import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getNaturalTerrainHeight, HELIPADS, RUNWAY_ENRK } from './worldData';

/**
 * Injects procedural tri-planar rock strata, alpine meadow variation, wet fjord shoreline,
 * and snowpack sparkle into the Three.js Standard terrain material via onBeforeCompile.
 */
export function upgradeTerrainMaterial(mat: THREE.MeshStandardMaterial): void {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vTerrainWorldPos;
         varying vec3 vTerrainWorldNorm;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
         vTerrainWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vTerrainWorldPos;
         varying vec3 vTerrainWorldNorm;
         float tHash(vec2 p) {
           return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
         }
         float tNoise(vec2 p) {
           vec2 i = floor(p);
           vec2 f = fract(p);
           f = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x),
             mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x),
             f.y
           );
         }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float alt = vTerrainWorldPos.y;
         float slope = 1.0 - clamp(vTerrainWorldNorm.y, 0.0, 1.0);
         float macro = tNoise(vTerrainWorldPos.xz * 0.018);
         float micro = tNoise(vTerrainWorldPos.xz * 0.25);

         vec3 grassCol = mix(vec3(0.14, 0.27, 0.11), vec3(0.24, 0.36, 0.15), macro);
         vec3 rockCol = mix(vec3(0.24, 0.25, 0.27), vec3(0.38, 0.37, 0.35), tNoise(vec2(vTerrainWorldPos.y * 0.14, vTerrainWorldPos.x * 0.03)));
         vec3 sandCol = vec3(0.36, 0.33, 0.26);
         vec3 snowCol = vec3(0.90, 0.94, 0.98) * (0.94 + 0.06 * micro);

         vec3 biome = grassCol;
         float shoreMask = 1.0 - smoothstep(0.0, 4.5, alt);
         biome = mix(biome, sandCol, shoreMask);

         float rockMask = smoothstep(0.18, 0.44, slope) + smoothstep(240.0, 380.0, alt) * 0.65;
         biome = mix(biome, rockCol, clamp(rockMask, 0.0, 1.0));

         float snowMask = smoothstep(420.0, 530.0, alt) * (1.0 - smoothstep(0.38, 0.65, slope));
         biome = mix(biome, snowCol, clamp(snowMask, 0.0, 1.0));

         diffuseColor.rgb = biome * (0.86 + 0.24 * micro);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         float rockBump = tNoise(vTerrainWorldPos.xz * 0.35 + vec2(vTerrainWorldPos.y * 0.12)) * 0.5 + tNoise(vTerrainWorldPos.xz * 1.15) * 0.5;
         float slopeMask = smoothstep(0.14, 0.45, 1.0 - clamp(vTerrainWorldNorm.y, 0.0, 1.0));
         vec3 dPdx = dFdx(vTerrainWorldPos);
         vec3 dPdy = dFdy(vTerrainWorldPos);
         float dHdx = dFdx(rockBump);
         float dHdy = dFdy(rockBump);
         vec3 bumpOffset = normalize(cross(normal, dPdy) * dHdx + cross(dPdx, normal) * dHdy);
         if (length(bumpOffset) > 0.0001) {
           normal = normalize(normal + bumpOffset * (0.04 + 0.14 * slopeMask));
         }`
      );
  };
  mat.needsUpdate = true;
}

/**
 * Adds 3,000+ instanced Nordic spruce trees, fjord boats, and offshore flare detail
 * keeping clear of the runway, helipads, and steep cliffs.
 */
export function populateFjordScenery(group: THREE.Group): {
  update: (timeSec: number) => void;
} {
  const maxTrees = 3200;
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.32, 3.0, 6);

  // 3-tier layered Nordic spruce crown merged cleanly into one InstancedMesh geometry
  const tier1 = new THREE.ConeGeometry(2.35, 4.4, 7);
  tier1.translate(0, 3.8, 0);
  const tier2 = new THREE.ConeGeometry(1.85, 4.0, 7);
  tier2.translate(0, 6.1, 0);
  const tier3 = new THREE.ConeGeometry(1.25, 3.6, 7);
  tier3.translate(0, 8.2, 0);
  const crownGeo = mergeGeometries([tier1, tier2, tier3]);

  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3b2618, roughness: 0.95 });
  const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 });

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxTrees);
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, maxTrees);
  trunks.castShadow = false;
  crowns.castShadow = true;
  crowns.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const cVar = new THREE.Color();
  let placed = 0;

  // Deterministic pseudo-random forest scattering
  let seed = 4219;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let attempt = 0; attempt < 18000 && placed < maxTrees; attempt++) {
    const x = (rand() - 0.5) * 6800;
    const z = (rand() - 0.5) * 6800;

    // Keep ENRK airport & helipad approaches clear
    if (Math.abs(x) < RUNWAY_ENRK.length * 0.5 + 140 && Math.abs(z) < 220) continue;

    let nearPad = false;
    for (const p of HELIPADS) {
      if (Math.hypot(x - p.x, z - p.z) < 42) {
        nearPad = true;
        break;
      }
    }
    if (nearPad) continue;

    const h = getNaturalTerrainHeight(x, z);
    if (h < 3.5 || h > 340) continue;

    // Check slope via finite difference
    const dhx = Math.abs(getNaturalTerrainHeight(x + 3, z) - h);
    const dhz = Math.abs(getNaturalTerrainHeight(x, z + 3) - h);
    if (dhx > 1.8 || dhz > 1.8) continue;

    const sc = 0.75 + rand() * 0.85;
    dummy.position.set(x, h + 1.4 * sc, z);
    dummy.rotation.y = rand() * Math.PI * 2;
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();

    trunks.setMatrixAt(placed, dummy.matrix);
    crowns.setMatrixAt(placed, dummy.matrix);
    cVar.setRGB(0.06 + rand() * 0.05, 0.18 + rand() * 0.10, 0.08 + rand() * 0.05);
    crowns.setColorAt(placed, cVar);
    placed++;
  }

  trunks.count = placed;
  crowns.count = placed;
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  group.add(trunks, crowns);

  // Offshore Oil Rig Flare Flame + Coastal Fjord Vessel
  const rigPad = HELIPADS.find((p) => p.isMovingRig)!;
  const flareLight = new THREE.PointLight(0xff7b29, 35, 160);
  flareLight.position.set(rigPad.x + 18, rigPad.y + 34, rigPad.z + 24);
  const flareMesh = new THREE.Mesh(
    new THREE.ConeGeometry(2.1, 7.5, 10),
    new THREE.MeshBasicMaterial({ color: 0xff8c1a })
  );
  flareMesh.position.copy(flareLight.position);
  group.add(flareLight, flareMesh);

  // Fjord patrol boat cruising in the bay
  const boat = new THREE.Group();
  const hull = new THREE.Mesh(
    new THREE.BoxGeometry(4.4, 2.2, 16),
    new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.45 })
  );
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 2.4, 5.2),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 })
  );
  cabin.position.set(0, 2.0, -1.5);
  boat.add(hull, cabin);
  boat.position.set(-120, 0.5, -560);
  group.add(boat);

  return {
    update(timeSec: number) {
      const fScale = 0.85 + 0.25 * Math.sin(timeSec * 14.3);
      flareMesh.scale.set(fScale, 0.9 + 0.3 * Math.cos(timeSec * 17.1), fScale);
      flareLight.intensity = 28 + 14 * Math.sin(timeSec * 13.7);

      // Gentle fjord vessel patrol path
      boat.position.x = -120 + Math.sin(timeSec * 0.03) * 380;
      boat.position.z = -560 + Math.cos(timeSec * 0.03) * 90;
      boat.rotation.y = Math.atan2(
        Math.cos(timeSec * 0.03) * 380,
        -Math.sin(timeSec * 0.03) * 90
      );
      boat.rotation.z = Math.sin(timeSec * 1.4) * 0.03;
    },
  };
}
