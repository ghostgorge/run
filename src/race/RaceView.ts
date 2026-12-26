import { BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace } from 'three';
import { rightOf } from '../world/network';
import type { Course } from './Course';

const FONT = '"Barlow Condensed","Arial Narrow",Arial,sans-serif';

/** 指向 +u 的箭头，一格一个，横向可以无限接下去 */
function chevron() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(16,14,10,.62)';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#ffb21e';
  g.beginPath();
  g.moveTo(22, 10); g.lineTo(66, 10); g.lineTo(108, 64); g.lineTo(66, 118); g.lineTo(22, 118); g.lineTo(64, 64);
  g.closePath(); g.fill();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
function banner(text: string) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#14181b';
  g.fillRect(0, 0, 1024, 128);
  for (let x = 0; x < 6; x++) for (let y = 0; y < 4; y++) for (const s of [0, 1024 - 192]) { g.fillStyle = (x + y) % 2 ? '#f5f4ef' : '#14181b'; g.fillRect(s + x * 32, y * 32, 32, 32); }
  g.fillStyle = '#ffb21e';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `700 112px ${FONT}`;
  g.fillText(text, 512, 70, 600);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function checker() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  for (let x = 0; x < 2; x++) for (let y = 0; y < 2; y++) { g.fillStyle = (x + y) % 2 ? '#e9e7e2' : '#1a1d20'; g.fillRect(x * 16, y * 16, 16, 16); }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}

/** 一堆四边形拼成的网格 */
class Quads {
  private readonly p: number[] = [];
  private readonly t: number[] = [];
  private readonly i: number[] = [];
  /** 四个角按左下、右下、右上、左上给出 */
  add(a: number[], b: number[], c: number[], d: number[], u0: number, u1: number, v0 = 0, v1 = 1) {
    const n = this.p.length / 3;
    this.p.push(...a, ...b, ...c, ...d);
    this.t.push(u0, v0, u1, v0, u1, v1, u0, v1);
    this.i.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.t), 2));
    g.setIndex(this.i);
    g.computeVertexNormals();
    return g;
  }
}

/** 赛道上的立体标识：路口的发光箭头挡板、弯道外侧的箭头牌、起点和终点的龙门架 */
export class RaceView {
  readonly group = new Group();
  private readonly arrows: CanvasTexture;
  private readonly trash: { dispose(): void }[] = [];
  private readonly glow: MeshBasicMaterial;

  constructor(course: Course, ground: (x: number, y: number, z: number) => number) {
    const { net } = course;
    this.arrows = chevron();
    const q = new Quads();
    const steel = new Quads();
    for (const gate of course.gates) {
      const node = net.node(gate.node);
      const out = node.incidents.find((i) => i.road === gate.to);
      if (!out) continue;
      for (const it of node.incidents) {
        if (it.road === gate.from || it.road === gate.to) continue;
        const half = it.road.spec.width / 2 + 0.4;
        const l = net.edgePoint(it, -1, half); const r = net.edgePoint(it, 1, half);
        // 放在路口外一点，不挡住人行横道
        const k = 3.2;
        const right = rightOf(l.dx, l.dz);
        const dir = out.dx * right.x + out.dz * right.z >= 0 ? 1 : -1;
        const n = Math.max(2, Math.round((half * 2) / 1.5));
        const y = l.y;
        const at = (p: typeof l, h: number) => [p.x + p.dx * k, y + h, p.z + p.dz * k];
        q.add(at(l, 0.45), at(r, 0.45), at(r, 1.85), at(l, 1.85), dir > 0 ? 0 : n, dir > 0 ? n : 0);
      }
    }
    for (const b of course.bends) {
      if (b.sweep < 0.8 || course.gates.some((g) => { const o = net.node(g.node); return Math.hypot(o.x - b.x, o.z - b.z) < 42; })) continue;
      const side = b.dir > 0 ? 1 : -1; // 左弯立在右侧
      const count = b.sweep > 2 ? 7 : 5;
      for (let k = 0; k < count; k++) {
        const i = course.at(b.i + (k - (count - 1) / 2) * 2);
        const e = (side > 0 ? course.er[i] : course.el[i]) + side * 1.15;
        const x = course.x[i] + course.nx[i] * e; const z = course.z[i] + course.nz[i] * e;
        const y = ground(x, course.y[i], z);
        if (Math.abs(y - course.y[i]) > 2.5) continue;
        // 牌面迎着来车：来车方向取弯前 6 个点的切线
        const j = course.at(i - 5);
        const tx = course.nz[j]; const tz = -course.nx[j];
        const r = rightOf(tx, tz);
        const w = 0.62;
        const at = (s: number, h: number) => [x + r.x * w * s, y + h, z + r.z * w * s];
        const flip = b.dir > 0 ? -1 : 1;
        q.add(at(-1, 0.95), at(1, 0.95), at(1, 2.15), at(-1, 2.15), flip > 0 ? 0 : 1, flip > 0 ? 1 : 0);
        const p = (s: number, h: number) => [x + r.x * 0.05 * s + tx * 0.03, y + h, z + r.z * 0.05 * s + tz * 0.03];
        steel.add(p(-1, -0.3), p(1, -0.3), p(1, 1.9), p(-1, 1.9), 0, 0.01);
      }
    }
    this.glow = this.keep(new MeshBasicMaterial({ map: this.arrows, transparent: true, side: DoubleSide, depthWrite: false }));
    this.glow.color.setScalar(1.7);
    const mesh = new Mesh(this.keep(q.geometry()), this.glow);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    this.trash.push(this.arrows);
    const metal = this.keep(new MeshStandardMaterial({ color: 0x3b4247, roughness: 0.55, metalness: 0.4, side: DoubleSide }));

    // 起终点
    const lines: [number, string][] = course.closed ? [[course.start, 'START / FINISH']] : [[course.start, 'START'], [course.start + course.total, 'FINISH']];
    const strip = new Quads();
    for (const [s, text] of lines) {
      const c = course.spot(s, 0);
      const i = course.locate(c.x, c.z, -1).i;
      const tx = Math.sin(c.yaw); const tz = Math.cos(c.yaw);
      const r = rightOf(tx, tz);
      const l0 = course.el[i] - 0.75; const r0 = course.er[i] + 0.75;
      const base = (o: number) => ground(c.x + r.x * o, course.y[i], c.z + r.z * o);
      const top = course.y[i] + 6.1;
      const at = (o: number, h: number, f = 0) => [c.x + r.x * o + tx * f, h, c.z + r.z * o + tz * f];
      const sign = new Quads();
      sign.add(at(l0, top - 0.95, -0.24), at(r0, top - 0.95, -0.24), at(r0, top + 0.95, -0.24), at(l0, top + 0.95, -0.24), 0, 1);
      sign.add(at(r0, top - 0.95, 0.24), at(l0, top - 0.95, 0.24), at(l0, top + 0.95, 0.24), at(r0, top + 0.95, 0.24), 0, 1);
      const tex = this.keep(banner(text));
      const m = this.keep(new MeshBasicMaterial({ map: tex }));
      m.color.setScalar(1.15);
      this.group.add(new Mesh(this.keep(sign.geometry()), m));
      for (const [o, d] of [[l0, 1], [r0, -1]] as const) {
        const y0 = base(o) - 0.3;
        for (const [a, b] of [[-0.24, -0.24], [0.24, 0.24]]) {
          steel.add(at(o, y0, a), at(o + 0.34 * d, y0, a), at(o + 0.34 * d, top + 0.95, b), at(o, top + 0.95, b), 0, 1);
        }
        steel.add(at(o, y0, -0.24), at(o, y0, 0.24), at(o, top + 0.95, 0.24), at(o, top + 0.95, -0.24), 0, 1);
        steel.add(at(o + 0.34 * d, y0, -0.24), at(o + 0.34 * d, y0, 0.24), at(o + 0.34 * d, top + 0.95, 0.24), at(o + 0.34 * d, top + 0.95, -0.24), 0, 1);
      }
      steel.add(at(l0, top - 0.95, -0.24), at(r0, top - 0.95, -0.24), at(r0, top - 0.95, 0.24), at(l0, top - 0.95, 0.24), 0, 1);
      // 路面上的黑白格
      const wide = course.er[i] - course.el[i];
      for (let k = 0; k < 6; k++) {
        const a = course.el[i] + (wide * k) / 6; const b = course.el[i] + (wide * (k + 1)) / 6;
        const y = (o: number, f: number) => ground(c.x + r.x * o + tx * f, course.y[i], c.z + r.z * o + tz * f) + 0.025;
        strip.add(at(a, y(a, -0.7), -0.7), at(b, y(b, -0.7), -0.7), at(b, y(b, 0.7), 0.7), at(a, y(a, 0.7), 0.7), a / 1.4, b / 1.4);
      }
    }
    const post = new Mesh(this.keep(steel.geometry()), metal);
    post.castShadow = true;
    const check = this.keep(checker());
    const line = new Mesh(this.keep(strip.geometry()), this.keep(new MeshStandardMaterial({ map: check, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })));
    line.receiveShadow = true;
    this.group.add(mesh, post, line);
  }
  private keep<T extends { dispose(): void }>(o: T) { this.trash.push(o); return o; }
  update(time: number) {
    // 箭头朝着要去的方向流动
    this.arrows.offset.x = -((time * 0.9) % 1);
    this.glow.color.setScalar(1.5 + 0.35 * Math.sin(time * 5));
  }
  dispose() { for (const q of this.trash) q.dispose(); this.group.removeFromParent(); }
}
