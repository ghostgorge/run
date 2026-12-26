import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Matrix4, ShaderMaterial } from 'three';

const MAX = 12;
const _m = new Matrix4();
/** 目标处的光圈：贴地一道亮边，往上是渐隐的光幕 */
export class Beacons {
  readonly mesh: InstancedMesh;
  private readonly tint = new InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
  private readonly mat: ShaderMaterial;
  private n = 0;
  constructor() {
    const pos: number[] = []; const k: number[] = []; const idx: number[] = [];
    const N = 48;
    const quad = (a: number[], b: number[], ka: number, kb: number, i: number) => {
      const p = (i / N) * Math.PI * 2; const q = ((i + 1) / N) * Math.PI * 2; const v = pos.length / 3;
      for (const [r, s] of [[a, p], [a, q], [b, q], [b, p]] as const) pos.push(Math.sin(s) * r[0], r[1], Math.cos(s) * r[0]);
      k.push(ka, ka, kb, kb); idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    };
    for (let i = 0; i < N; i++) {
      quad([1, 0], [1, 1], 0, 1, i);
      quad([0.93, 0.004], [1, 0.004], -1, -1, i);
      quad([0.62, 0.004], [0.93, 0.004], -3, -2, i);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('k', new Float32BufferAttribute(k, 1));
    geo.setIndex(idx);
    geo.setAttribute('tint', this.tint);
    this.mat = new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, uniforms: { time: { value: 0 } },
      vertexShader: `attribute float k; attribute vec3 tint; varying float vK; varying vec3 vC; varying float vD;
        void main() { vK = k; vC = tint; vec4 p = viewMatrix * instanceMatrix * vec4(position, 1.0); vD = -p.z; gl_Position = projectionMatrix * p; }`,
      fragmentShader: `uniform float time; varying float vK; varying vec3 vC; varying float vD;
        void main() {
          float a;
          if (vK < -1.5) a = 0.3 * (vK + 3.0);
          else if (vK < -0.9) a = 0.95;
          else { a = 0.62 * pow(1.0 - vK, 2.4); float w = fract(vK * 1.6 - time * 0.45); a += 0.16 * smoothstep(0.86, 1.0, w) * (1.0 - vK); }
          a *= smoothstep(0.6, 3.2, vD);
          gl_FragColor = vec4(vC, min(a, 1.0));
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new InstancedMesh(geo, this.mat, MAX);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }
  begin(time: number) { this.n = 0; this.mat.uniforms.time.value = time; }
  add(x: number, y: number, z: number, r: number, h: number, color: Color, k = 1) {
    if (this.n >= MAX) return;
    this.mesh.setMatrixAt(this.n, _m.makeScale(r, h, r).setPosition(x, y + 0.05, z));
    this.tint.setXYZ(this.n, color.r * k, color.g * k, color.b * k);
    this.n++;
  }
  end() { this.mesh.count = this.n; this.mesh.visible = this.n > 0; this.mesh.instanceMatrix.needsUpdate = true; this.tint.needsUpdate = true; }
}
