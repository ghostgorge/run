import { AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, MeshBasicMaterial, Vector3 } from 'three';

const MAX = 48;
const LIFE = 0.075;
interface Streak { a: Vector3; b: Vector3; age: number; warm: boolean }
const _d = new Vector3();
const _s = new Vector3();
const _p = new Vector3();
const _q = new Vector3();

/** 弹道曳光：始终面向镜头的细长条 */
export class Tracers {
  readonly mesh: Mesh;
  private readonly list: Streak[] = [];
  private readonly pos = new Float32Array(MAX * 12);
  private readonly col = new Float32Array(MAX * 12);
  private readonly geo = new BufferGeometry();
  constructor() {
    this.geo.setAttribute('position', new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    this.geo.setAttribute('color', new BufferAttribute(this.col, 3).setUsage(DynamicDrawUsage));
    this.geo.setIndex(Array.from({ length: MAX }, (_, i) => [0, 1, 2, 2, 1, 3].map((k) => i * 4 + k)).flat());
    this.mesh = new Mesh(this.geo, new MeshBasicMaterial({ vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, toneMapped: false }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
  }
  add(a: Vector3, b: Vector3, warm = true) { if (this.list.length >= MAX) this.list.shift(); this.list.push({ a: a.clone(), b: b.clone(), age: 0, warm }); }
  update(dt: number, cam: Vector3) {
    let n = 0;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const t = this.list[i];
      t.age += dt;
      if (t.age > LIFE) { this.list.splice(i, 1); continue; }
      const k = t.age / LIFE;
      _d.copy(t.b).sub(t.a);
      const len = _d.length();
      // 光条从枪口向落点飞，尾巴逐渐变短
      const head = Math.min(1, k * 1.5 + 12 / Math.max(12, len));
      const tail = Math.min(head, k * 1.2);
      _p.copy(t.a).addScaledVector(_d, tail);
      _q.copy(t.a).addScaledVector(_d, head);
      const f = 1 - k * 0.6;
      let o = n * 12;
      for (const [p, b] of [[_p, 0.12], [_q, 1]] as const) {
        _s.copy(p).sub(cam).cross(_d).normalize().multiplyScalar(0.006 + p.distanceTo(cam) * 0.0011);
        for (const s of [1, -1]) {
          this.pos[o] = p.x + _s.x * s; this.pos[o + 1] = p.y + _s.y * s; this.pos[o + 2] = p.z + _s.z * s;
          this.col[o] = 1.5 * f * b; this.col[o + 1] = (t.warm ? 1.05 : 0.95) * f * b; this.col[o + 2] = (t.warm ? 0.55 : 0.8) * f * b;
          o += 3;
        }
      }
      n++;
    }
    this.geo.setDrawRange(0, n * 6);
    this.mesh.visible = n > 0;
    (this.geo.attributes.position as BufferAttribute).needsUpdate = true;
    (this.geo.attributes.color as BufferAttribute).needsUpdate = true;
  }
}
