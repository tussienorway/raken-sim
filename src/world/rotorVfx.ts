import * as THREE from 'three';
import type { HelicopterState } from '../physics/helicopter';
import type { SurfaceSample } from '../physics/wind';

/**
 * Photorealistic helicopter rotor motion-blur disk shader, blade tip-vortex trails,
 * and ground-effect dust / snow / sea-spray radial particle ring.
 */
export class RotorVfxSystem {
  public readonly diskMesh: THREE.Mesh;
  private diskUniforms: {
    uOpacity: { value: number };
    uPhase: { value: number };
    uConing: { value: number };
  };

  private particles: THREE.Points;
  private particlePositions: Float32Array;
  private particleVels: Float32Array;
  private particleColors: Float32Array;
  private particleCount = 260;

  constructor(scene: THREE.Scene) {
    // 1. Anisotropic radial rotor blur disk (attached to helicopter container in aircraftView or updated to hub)
    this.diskUniforms = {
      uOpacity: { value: 0 },
      uPhase: { value: 0 },
      uConing: { value: 0.04 },
    };

    const diskGeom = new THREE.RingGeometry(0.4, 5.34, 48, 4);
    diskGeom.rotateX(-Math.PI / 2);

    const diskMat = new THREE.ShaderMaterial({
      uniforms: this.diskUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        uniform float uConing;
        varying vec2 vLocalXZ;
        void main() {
          vec3 pos = position;
          float r = length(pos.xz);
          pos.y += r * uConing;
          vLocalXZ = pos.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        uniform float uPhase;
        varying vec2 vLocalXZ;
        void main() {
          float r = length(vLocalXZ) / 5.34;
          float ang = atan(vLocalXZ.y, vLocalXZ.x) - uPhase;
          float bladeStreak = pow(abs(cos(ang * 1.5)), 6.0) * 0.45 + 0.55;
          float tipBand = smoothstep(0.86, 0.94, r) * (1.0 - smoothstep(0.97, 1.0, r));
          float diskBody = smoothstep(0.10, 0.25, r) * (1.0 - smoothstep(0.95, 1.0, r));

          vec3 baseCol = mix(vec3(0.14, 0.16, 0.18), vec3(0.95, 0.72, 0.08), tipBand * 0.85);
          float alpha = uOpacity * diskBody * (0.22 + 0.35 * bladeStreak + 0.22 * tipBand);
          gl_FragColor = vec4(baseCol, alpha);
        }
      `,
    });

    this.diskMesh = new THREE.Mesh(diskGeom, diskMat);
    scene.add(this.diskMesh);

    // 2. Radial Ground-Effect Downwash Particles (Dust / Snow / Sea-Spray)
    this.particlePositions = new Float32Array(this.particleCount * 3);
    this.particleVels = new Float32Array(this.particleCount * 3);
    this.particleColors = new Float32Array(this.particleCount * 3);

    for (let i = 0; i < this.particleCount; i++) {
      this.particlePositions[i * 3 + 1] = -9999;
      this.particleColors[i * 3] = 0.8;
      this.particleColors[i * 3 + 1] = 0.85;
      this.particleColors[i * 3 + 2] = 0.9;
    }

    const pTexCanvas = document.createElement('canvas');
    pTexCanvas.width = 64;
    pTexCanvas.height = 64;
    const pCtx = pTexCanvas.getContext('2d');
    if (pCtx) {
      const grad = pCtx.createRadialGradient(32, 32, 2, 32, 32, 31);
      grad.addColorStop(0, 'rgba(255,255,255,0.85)');
      grad.addColorStop(0.45, 'rgba(255,255,255,0.35)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      pCtx.fillStyle = grad;
      pCtx.fillRect(0, 0, 64, 64);
    }
    const pTex = new THREE.CanvasTexture(pTexCanvas);

    const pGeom = new THREE.BufferGeometry();
    pGeom.setAttribute('position', new THREE.BufferAttribute(this.particlePositions, 3));
    pGeom.setAttribute('color', new THREE.BufferAttribute(this.particleColors, 3));
    const pMat = new THREE.PointsMaterial({
      size: 1.35,
      map: pTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });
    this.particles = new THREE.Points(pGeom, pMat);
    this.particles.frustumCulled = false;
    scene.add(this.particles);
  }

  public update(
    visible: boolean,
    heli: HelicopterState,
    rotorWorldPos: THREE.Vector3,
    aircraftQuat: THREE.Quaternion,
    surfaceUnder: SurfaceSample,
    dt: number,
    timeSec: number
  ): void {
    this.diskMesh.visible = visible && heli.nrNorm > 0.25;
    if (this.diskMesh.visible) {
      this.diskMesh.position.copy(rotorWorldPos);
      const tppQuat = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(-heli.beta1c, 0, -heli.beta1s, 'XZY')
      );
      this.diskMesh.quaternion.copy(aircraftQuat).multiply(tppQuat);
      this.diskUniforms.uOpacity.value = THREE.MathUtils.clamp((heli.nrNorm - 0.25) / 0.55, 0, 1);
      this.diskUniforms.uPhase.value = (timeSec * heli.nrNorm * 41.2) % (Math.PI * 2);
      this.diskUniforms.uConing.value = heli.beta0;
    }

    // Update radial downwash particle ring when hovering low (< 15m AGL) and thrust is meaningful
    const activeWash = visible && heli.aglMeters < 15 && heli.rotorThrustN > 9000;
    const thrustFrac = THREE.MathUtils.clamp((heli.rotorThrustN - 9000) / 8000, 0, 1);
    const washGain = activeWash ? THREE.MathUtils.clamp(1 - heli.aglMeters / 15, 0, 1) * (0.25 + 0.75 * thrustFrac) : 0;

    let colR = 0.72, colG = 0.66, colB = 0.56; // dry dust
    if (surfaceUnder.surfaceType === 'water') {
      colR = 0.82; colG = 0.92; colB = 0.98;
    } else if (surfaceUnder.surfaceType === 'snow') {
      colR = 0.95; colG = 0.97; colB = 1.0;
    } else if (surfaceUnder.surfaceType === 'helipad' || surfaceUnder.surfaceType === 'runway') {
      colR = 0.78; colG = 0.80; colB = 0.82;
    }

    for (let i = 0; i < this.particleCount; i++) {
      const idx = i * 3;
      this.particlePositions[idx] += this.particleVels[idx] * dt;
      this.particlePositions[idx + 1] += this.particleVels[idx + 1] * dt;
      this.particlePositions[idx + 2] += this.particleVels[idx + 2] * dt;
      this.particleVels[idx + 1] -= 2.2 * dt;

      // Respawn particles around rotor wash ring when below surface or too far
      const dist = Math.hypot(
        this.particlePositions[idx] - heli.pos.x,
        this.particlePositions[idx + 2] - heli.pos.z
      );
      if (this.particlePositions[idx + 1] < surfaceUnder.height - 0.5 || dist > 22) {
        if (washGain > 0.05 && Math.random() < washGain * 0.45) {
          const ang = Math.random() * Math.PI * 2;
          const rStart = 2.0 + Math.random() * 4.5;
          const speed = (6.0 + Math.random() * 8.0) * washGain;
          this.particlePositions[idx] = heli.pos.x + Math.cos(ang) * rStart;
          this.particlePositions[idx + 1] = surfaceUnder.height + 0.15;
          this.particlePositions[idx + 2] = heli.pos.z + Math.sin(ang) * rStart;
          this.particleVels[idx] = Math.cos(ang) * speed;
          this.particleVels[idx + 1] = (0.35 + Math.random() * 0.85) * washGain;
          this.particleVels[idx + 2] = Math.sin(ang) * speed;
          this.particleColors[idx] = colR;
          this.particleColors[idx + 1] = colG;
          this.particleColors[idx + 2] = colB;
        } else {
          this.particlePositions[idx + 1] = -9999;
        }
      }
    }
    this.particles.geometry.attributes.position.needsUpdate = true;
    this.particles.geometry.attributes.color.needsUpdate = true;
    (this.particles.material as THREE.PointsMaterial).opacity = 0.28 * Math.max(0.15, washGain);
  }
}
