import { BufferAttribute, BufferGeometry, Color, DataTexture, DynamicDrawUsage, Group, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial, RepeatWrapping, Vector3 } from 'three';
import { clamp01, smoothstep } from '../core/math';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';
import { AIR } from '../world/air';
import { WATER_Y } from '../world/layout';

const N = 110;
/** 横截面：两道浪尖、中间一片白沫 */
const ACROSS = [[-1, 0], [-0.8, 1], [-0.52, 0.32], [0, 0.62], [0.52, 0.32], [0.8, 1], [1, 0]] as const;
const M = ACROSS.length;
/** 尾迹能留几秒 */
const LIFE = 7;

/** 白沫：碎碎的、沿船尾拉长的斑点 */
function foamTexture() {
  const n = 128;
  const d = new Uint8Array(n * n * 4);
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const layers = [8, 16, 32].map((c) => ({ c, v: Array.from({ length: c * c }, rnd) }));
  const at = (l: (typeof layers)[number], x: number, y: number) => {
    const fx = (x / n) * l.c; const fy = (y / n) * l.c; const i = Math.floor(fx); const j = Math.floor(fy); const u = fx - i; const w = fy - j;
    const q = (a: number, b: number) => l.v[(((b % l.c) + l.c) % l.c) * l.c + (((a % l.c) + l.c) % l.c)];
    const s = u * u * (3 - 2 * u); const r = w * w * (3 - 2 * w);
    return (q(i, j) * (1 - s) + q(i + 1, j) * s) * (1 - r) + (q(i, j + 1) * (1 - s) + q(i + 1, j + 1) * s) * r;
  };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const k = at(layers[0], x, y) * 0.45 + at(layers[1], x, y) * 0.33 + at(layers[2], x, y) * 0.3;
    d.set([255, 255, 255, clamp01((k - 0.36) * 2.7) * 255], (y * n + x) * 4);
  }
  const t = new DataTexture(d, n, n);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

interface Mark { x: number; z: number; sx: number; sz: number; k: number; age: number; w: number; d: number }
/** 一条船身后的白浪：越往后越宽、越淡 */
class Trail {
  readonly mesh: Mesh;
  readonly marks: Mark[] = [];
  private readonly pos = new Float32Array(N * M * 3);
  private readonly col = new Float32Array(N * M * 4);
  private readonly uv = new Float32Array(N * M * 2);
  private readonly geo = new BufferGeometry();
  far = 0;
  idle = 0;
  constructor(mat: MeshBasicMaterial) {
    const idx: number[] = [];
    for (let i = 0; i < N - 1; i++) for (let j = 0; j < M - 1; j++) { const a = i * M + j; idx.push(a, a + 1, a + M, a + 1, a + M + 1, a + M); }
    this.geo.setAttribute('position', new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    this.geo.setAttribute('color', new BufferAttribute(this.col, 4).setUsage(DynamicDrawUsage));
    this.geo.setAttribute('uv', new BufferAttribute(this.uv, 2).setUsage(DynamicDrawUsage));
    this.geo.setIndex(idx);
    this.mesh = new Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
  build() {
    const n = this.marks.length;
    for (let i = 0; i < n; i++) {
      const m = this.marks[n - 1 - i];
      const w = m.w + m.age * 1.15 * (0.4 + m.k * 0.6);
      const a = m.k * (1 - m.age / LIFE) ** 1.5;
      ACROSS.forEach(([u, q], j) => {
        const o = i * M + j;
        this.pos[o * 3] = m.x + m.sx * u * w; this.pos[o * 3 + 1] = WATER_Y + 0.045 + (Math.abs(u) === 0.8 ? 0.06 * a : 0); this.pos[o * 3 + 2] = m.z + m.sz * u * w;
        // 浪尖留得久，中间的白沫散得快
        const f = Math.abs(u) < 0.6 ? Math.max(0, 1 - m.age / (LIFE * 0.55)) : 1;
        this.col[o * 4] = this.col[o * 4 + 1] = this.col[o * 4 + 2] = 1; this.col[o * 4 + 3] = a * q * f * (i === 0 ? 0.6 : 1);
        this.uv[o * 2] = u * w * 0.3; this.uv[o * 2 + 1] = m.d * 0.13;
      });
    }
    for (const k of ['position', 'color', 'uv']) (this.geo.attributes[k] as BufferAttribute).needsUpdate = true;
    this.geo.setDrawRange(0, Math.max(0, n - 1) * (M - 1) * 6);
    this.mesh.visible = n > 1;
  }
}

export class Wakes {
  readonly group = new Group();
  private readonly mat = new MeshBasicMaterial({ map: foamTexture(), vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, side: 2 });
  private readonly live = new Map<VehiclePhysics, Trail>();
  private readonly spare: Trail[] = [];

  update(dt: number, boats: readonly VehiclePhysics[]) {
    for (const b of boats) if (!this.live.has(b)) {
      if (b.speed < 1.5) continue;
      const t = this.spare.pop() ?? new Trail(this.mat);
      this.group.add(t.mesh);
      this.live.set(b, t);
    }
    const c = AIR.sky; const s = AIR.beam;
    this.mat.color.copy(_c.setRGB(0.5 * c.x + 0.42 * s.x + AIR.t.z * 0.05, 0.52 * c.y + 0.42 * s.y + AIR.t.z * 0.06, 0.54 * c.z + 0.42 * s.z + AIR.t.z * 0.08));
    for (const [b, t] of this.live) {
      const on = boats.includes(b);
      for (const m of t.marks) m.age += dt;
      while (t.marks.length && t.marks[0].age > LIFE) t.marks.shift();
      if (on && b.hull) {
        const { spec: q } = b;
        const x = b.pos.x - b.fwd.x * q.length * 0.42; const z = b.pos.z - b.fwd.z * q.length * 0.42;
        const v = b.vel.length();
        const k = smoothstep(1.2, 11, v) * clamp01(b.hull.wet * 3) * 0.95;
        const last = t.marks[t.marks.length - 1];
        const d = last ? Math.hypot(x - last.x, z - last.z) : 9;
        const l = Math.hypot(b.vel.x, b.vel.z) || 1;
        const side = v > 1 ? _s.set(b.vel.z / l, 0, -b.vel.x / l) : _s.set(b.fwd.z, 0, -b.fwd.x);
        if (d > 40) t.marks.length = 0;
        // 最新一格跟着船尾走，够远了才定下来
        if (d > 1.5 + v * 0.03 || !last) { t.far += d; t.marks.push({ x, z, sx: side.x, sz: side.z, k, age: 0, w: q.width * 0.52, d: t.far }); if (t.marks.length > N) t.marks.shift(); }
      }
      t.build();
      if (!t.marks.length && !on) { t.mesh.removeFromParent(); this.live.delete(b); this.spare.push(t); }
    }
  }
  clear() { for (const t of this.live.values()) { t.marks.length = 0; t.build(); } }
}
const _s = new Vector3();
const _c = new Color();
