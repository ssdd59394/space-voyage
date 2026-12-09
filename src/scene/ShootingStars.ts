import * as THREE from 'three';

const VERT = /* glsl */ `
attribute float aT;   // 0 at the head, 1 at the tail
attribute float aSide;
varying float vT;
varying float vSide;
void main(){
  vT = aT; vSide = aSide;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const FRAG = /* glsl */ `
uniform float uFade;
varying float vT;
varying float vSide;
void main(){
  float a = pow(clamp(1.0 - vT, 0.0, 1.0), 2.2) * (1.0 - vSide * vSide);
  vec3 col = mix(vec3(1.0, 0.95, 0.85) * 4.0, vec3(0.5, 0.7, 1.0), vT);
  gl_FragColor = vec4(col * a * uFade, 1.0);
}`;

interface Streak {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  head: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  length: number;
}

/** Occasional meteors streaking across the sky near the camera. */
export class ShootingStars {
  readonly group = new THREE.Group();
  private pool: Streak[] = [];
  private timer = 2;
  private tmp = new THREE.Vector3();
  private side = new THREE.Vector3();

  constructor(size = 4) {
    for (let i = 0; i < size; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
      geo.setAttribute('aT', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 1]), 1));
      geo.setAttribute('aSide', new THREE.BufferAttribute(new Float32Array([-1, 1, -1, 1]), 1));
      geo.setIndex([0, 2, 1, 1, 2, 3]);
      const mesh = new THREE.Mesh(
        geo,
        new THREE.ShaderMaterial({
          vertexShader: VERT,
          fragmentShader: FRAG,
          uniforms: { uFade: { value: 0 } },
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        }),
      );
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.group.add(mesh);
      this.pool.push({ mesh, head: new THREE.Vector3(), vel: new THREE.Vector3(), age: 0, life: 1, length: 1 });
    }
  }

  private spawn(camera: THREE.Camera) {
    const s = this.pool.find((p) => !p.mesh.visible);
    if (!s) return;
    const fwd = camera.getWorldDirection(new THREE.Vector3());
    const dir = fwd.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.6 - 0.1, Math.random() - 0.5).multiplyScalar(1.1)).normalize();
    const dist = 500 + Math.random() * 400;
    s.head.copy(camera.position).addScaledVector(dir, dist);
    const t = new THREE.Vector3().randomDirection().cross(dir).normalize();
    t.y -= 0.4; // mostly falling
    s.vel.copy(t.normalize()).multiplyScalar(dist * (0.7 + Math.random() * 0.6));
    s.age = 0;
    s.life = 0.6 + Math.random() * 0.7;
    s.length = dist * (0.12 + Math.random() * 0.1);
    s.mesh.visible = true;
  }

  update(dt: number, camera: THREE.Camera, enabled: boolean) {
    this.timer -= dt;
    if (enabled && this.timer <= 0) {
      this.spawn(camera);
      this.timer = 2.5 + Math.random() * 6;
    }
    for (const s of this.pool) {
      if (!s.mesh.visible) continue;
      s.age += dt;
      const k = s.age / s.life;
      if (k >= 1) {
        s.mesh.visible = false;
        continue;
      }
      s.head.addScaledVector(s.vel, dt);
      const dir = this.tmp.copy(s.vel).normalize();
      const toCam = new THREE.Vector3().subVectors(camera.position, s.head).normalize();
      this.side.crossVectors(dir, toCam).normalize();
      const width = s.length * 0.012;
      const tail = s.head.clone().addScaledVector(dir, -s.length * Math.min(1, k * 3));
      const p = s.mesh.geometry.attributes.position as THREE.BufferAttribute;
      p.setXYZ(0, s.head.x - this.side.x * width, s.head.y - this.side.y * width, s.head.z - this.side.z * width);
      p.setXYZ(1, s.head.x + this.side.x * width, s.head.y + this.side.y * width, s.head.z + this.side.z * width);
      p.setXYZ(2, tail.x, tail.y, tail.z);
      p.setXYZ(3, tail.x + this.side.x * 0.01, tail.y + this.side.y * 0.01, tail.z + this.side.z * 0.01);
      p.needsUpdate = true;
      s.mesh.material.uniforms.uFade.value = Math.sin(Math.PI * k);
    }
  }
}
