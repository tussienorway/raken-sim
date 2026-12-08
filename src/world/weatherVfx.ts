import * as THREE from 'three';

/**
 * Camera-centered 3D Nordic snow/sleet precipitation particle box for the `storm` weather preset.
 */
export class WeatherVfxSystem {
  private points: THREE.Points;
  private positions: Float32Array;
  private count = 900;
  private boxRadius = 42;

  constructor(scene: THREE.Scene) {
    this.positions = new Float32Array(this.count * 3);
    for (let i = 0; i < this.count; i++) {
      this.positions[i * 3] = (Math.random() - 0.5) * this.boxRadius * 2;
      this.positions[i * 3 + 1] = (Math.random() - 0.5) * this.boxRadius * 2;
      this.positions[i * 3 + 2] = (Math.random() - 0.5) * this.boxRadius * 2;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));

    const mat = new THREE.PointsMaterial({
      color: 0xe2e8f0,
      size: 0.24,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });

    this.points = new THREE.Points(geom, mat);
    this.points.frustumCulled = false;
    this.points.visible = false;
    scene.add(this.points);
  }

  public update(
    active: boolean,
    cameraPos: THREE.Vector3,
    windWorld: { x: number; y: number; z: number },
    dt: number
  ): void {
    this.points.visible = active;
    if (!active) return;

    const r = this.boxRadius;
    const vx = windWorld.x * 1.15;
    const vy = -7.8 + windWorld.y * 0.4;
    const vz = windWorld.z * 1.15;

    for (let i = 0; i < this.count; i++) {
      const idx = i * 3;
      let px = this.positions[idx] + vx * dt;
      let py = this.positions[idx + 1] + vy * dt;
      let pz = this.positions[idx + 2] + vz * dt;

      if (px - cameraPos.x > r) px -= r * 2;
      if (px - cameraPos.x < -r) px += r * 2;
      if (py - cameraPos.y > r) py -= r * 2;
      if (py - cameraPos.y < -r) py += r * 2;
      if (pz - cameraPos.z > r) pz -= r * 2;
      if (pz - cameraPos.z < -r) pz += r * 2;

      this.positions[idx] = px;
      this.positions[idx + 1] = py;
      this.positions[idx + 2] = pz;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}
