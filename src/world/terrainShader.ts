import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getNaturalTerrainHeight, getShipPose, HELIPADS, RUNWAY_ENRK } from './worldData';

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

  // Coast Guard Frigate KV Nordkapp (90m naval hull + bridge + spinning radar + lit aft helideck)
  const frigate = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.48, metalness: 0.35 });
  const superMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.52, metalness: 0.25 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
  const stripeMat = new THREE.MeshBasicMaterial({ color: 0xea580c });

  const hull = new THREE.Mesh(new THREE.BoxGeometry(15.2, 6.2, 84), hullMat);
  hull.position.set(0, 2.3, 0);
  hull.castShadow = true;
  hull.receiveShadow = true;

  // Bow wedge & bridge superstructure forward (-Z)
  const bow = new THREE.Mesh(new THREE.ConeGeometry(7.6, 18, 4), hullMat);
  bow.rotation.x = -Math.PI / 2;
  bow.rotation.y = Math.PI / 4;
  bow.scale.set(1.0, 1.0, 0.42);
  bow.position.set(0, 2.5, -50);

  const bridge = new THREE.Mesh(new THREE.BoxGeometry(11.4, 9.5, 22), superMat);
  bridge.position.set(0, 9.5, -14);
  bridge.castShadow = true;

  const hangarDeck = new THREE.Mesh(new THREE.BoxGeometry(11.0, 5.2, 12), superMat);
  hangarDeck.position.set(0, 7.6, 4);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.9, 12, 8), superMat);
  mast.position.set(0, 19.5, -14);

  const radarBar = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.45, 0.6), new THREE.MeshBasicMaterial({ color: 0xe2e8f0 }));
  radarBar.position.set(0, 25.5, -14);

  // Coast Guard orange diagonal hull stripe
  for (const sx of [-7.65, 7.65]) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.15, 2.4, 14), stripeMat);
    stripe.position.set(sx, 3.1, -24);
    frigate.add(stripe);
  }

  // Aft Helideck centered at local Z = +24, Y = +5.4
  const flightDeck = new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.35, 21), deckMat);
  flightDeck.position.set(0, 5.24, 24);
  flightDeck.receiveShadow = true;

  const hMarkMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
  const hRing = new THREE.Mesh(new THREE.RingGeometry(5.2, 5.8, 28), hMarkMat);
  hRing.rotation.x = -Math.PI / 2;
  hRing.position.set(0, 5.44, 24);
  const hL = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.04, 4.4), hMarkMat);
  hL.position.set(-1.6, 5.44, 24);
  const hR = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.04, 4.4), hMarkMat);
  hR.position.set(1.6, 5.44, 24);
  const hC = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.04, 0.65), hMarkMat);
  hC.position.set(0, 5.44, 24);

  const deckLedMat = new THREE.MeshBasicMaterial({ color: 0x4ade80 });
  for (const lx of [-6.8, 6.8]) {
    for (const lz of [15, 20, 24, 28, 33]) {
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.24, 6, 6), deckLedMat);
      led.position.set(lx, 5.52, lz);
      frigate.add(led);
    }
  }

  const wake = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 34),
    new THREE.MeshBasicMaterial({ color: 0xdbeafe, transparent: true, opacity: 0.34, side: THREE.DoubleSide })
  );
  wake.rotation.x = -Math.PI / 2;
  wake.position.set(0, 0.14, 58);

  frigate.add(hull, bow, bridge, hangarDeck, mast, radarBar, flightDeck, hRing, hL, hR, hC, wake);
  group.add(frigate);

  return {
    update(timeSec: number) {
      const fScale = 0.85 + 0.25 * Math.sin(timeSec * 14.3);
      flareMesh.scale.set(fScale, 0.9 + 0.3 * Math.cos(timeSec * 17.1), fScale);
      flareLight.intensity = 28 + 14 * Math.sin(timeSec * 13.7);

      const sp = getShipPose(timeSec);
      frigate.position.set(sp.x, sp.y, sp.z);
      frigate.rotation.order = 'YXZ';
      frigate.rotation.y = -sp.headingRad;
      frigate.rotation.x = sp.pitch;
      frigate.rotation.z = -sp.roll;
      radarBar.rotation.y = timeSec * 4.2;
    },
  };
}
