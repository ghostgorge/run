import { clamp, lerp, wrapAngle } from '../core/math';
import type { Road, RoadNetwork } from '../world/network';
import type { TrackDef } from './tracks';

const STEP = 4;
/** 车离路边至少留这么宽 */
const MARGIN = 1.55;
/** 冲线之后还有一段路可以收油 */
const RUNOUT = 120;

interface Ref { x: number; y: number; z: number; lo: number; hi: number; /** 路面左右边沿 */ el: number; er: number; road: Road | null; /** 路面抓地（土路小一些） */ grip: number }
export interface Bend { at: number; /** 弯心的下标 */ i: number; dir: 1 | -1; /** 总共转过多少弧度 */ sweep: number; x: number; y: number; z: number; tx: number; tz: number }
export interface Spot { x: number; y: number; z: number; yaw: number }

/** 一条赛道：参考中线、可用宽度、赛车线，以及“开到哪了”的查询 */
export class Course {
  readonly n: number;
  readonly closed: boolean;
  /** 参考中线 */
  readonly x: Float32Array; readonly y: Float32Array; readonly z: Float32Array;
  /** 向右的单位法线 */
  readonly nx: Float32Array; readonly nz: Float32Array;
  readonly lo: Float32Array; readonly hi: Float32Array;
  readonly el: Float32Array; readonly er: Float32Array;
  /** 赛车线相对中线的偏移，向右为正 */
  readonly line: Float32Array;
  readonly grip: Float32Array;
  /** 沿中线的里程 */
  readonly d: Float32Array;
  readonly length: number;
  /** 起跑线、终点线的里程；要跑的总长 */
  readonly start: number;
  readonly total: number;
  readonly bends: Bend[] = [];
  /** 路线经过的路 */
  readonly roads = new Set<Road>();
  /** 路线经过的路口，以及从哪条路进、哪条路出 */
  readonly gates: { node: string; from: Road; to: Road; s: number }[] = [];

  /** fixed：路边停着的车，赛车线要躲开 */
  constructor(readonly net: RoadNetwork, readonly track: TrackDef, fixed: readonly { x: number; z: number }[] = []) {
    this.closed = track.laps > 0;
    const pts = track.path[0] === 'ring' ? this.ring() : this.trace(track.path);
    // 均匀重排，去掉重叠的点
    const ref: Ref[] = [];
    for (const p of pts) { const q = ref[ref.length - 1]; if (!q || Math.hypot(p.x - q.x, p.z - q.z) > STEP * 0.62) ref.push(p); }
    if (this.closed) while (ref.length > 2 && Math.hypot(ref[0].x - ref[ref.length - 1].x, ref[0].z - ref[ref.length - 1].z) < STEP * 0.62) ref.pop();
    const n = (this.n = ref.length);
    const f = () => new Float32Array(n);
    this.x = f(); this.y = f(); this.z = f(); this.nx = f(); this.nz = f(); this.lo = f(); this.hi = f(); this.line = f(); this.grip = f(); this.el = f(); this.er = f(); this.d = f();
    ref.forEach((p, i) => { this.x[i] = p.x; this.y[i] = p.y; this.z[i] = p.z; this.lo[i] = p.lo; this.hi[i] = p.hi; this.grip[i] = p.grip; this.el[i] = p.el; this.er[i] = p.er; if (p.road) this.roads.add(p.road); });
    for (let i = 0; i < n; i++) {
      const a = this.at(i - 1); const b = this.at(i + 1);
      const tx = this.x[b] - this.x[a]; const tz = this.z[b] - this.z[a];
      const l = Math.hypot(tx, tz) || 1;
      this.nx[i] = -tz / l; this.nz[i] = tx / l;
      if (i) this.d[i] = this.d[i - 1] + Math.hypot(this.x[i] - this.x[i - 1], this.z[i] - this.z[i - 1]);
    }
    this.length = this.d[n - 1] + (this.closed ? Math.hypot(this.x[0] - this.x[n - 1], this.z[0] - this.z[n - 1]) : 0);
    this.start = track.start;
    this.total = this.closed ? this.length * track.laps : this.length - this.start - RUNOUT;
    for (const g of this.gates) { const o = net.node(g.node); g.s = this.d[this.locate(o.x, o.z, -1).i]; }
    for (const q of fixed) this.squeeze(q.x, q.z);
    this.findBends();
  }
  /** 圈数的里程；不分圈的就是全程 */
  get lap() { return this.closed ? this.length : this.total; }
  at(i: number) { const { n } = this; return this.closed ? ((i % n) + n) % n : clamp(i, 0, n - 1); }

  // ───────── 参考线 ─────────
  private ref(road: Road, s: number, half?: [number, number]): Ref {
    const p = this.net.sampleAt(road, s);
    const w = road.spec.width / 2 - MARGIN - (road.kind === 'avenue' ? 0.35 : 0);
    const [a, b] = half ?? [-w, w];
    // 分向行驶的高速：参考线放在自己这半边的中间
    const mid = half ? (a + b) / 2 : 0;
    const e = road.spec.width / 2;
    return { x: p.x - p.tz * mid, y: p.y, z: p.z + p.tx * mid, lo: a - mid, hi: b - mid, el: (half ? 0 : -e) - mid, er: e - mid, road, grip: road.spec.grip };
  }
  private along(road: Road, s0: number, s1: number, half?: [number, number]) {
    const m = Math.max(1, Math.round(Math.abs(s1 - s0) / STEP));
    return Array.from({ length: m + 1 }, (_, i) => this.ref(road, lerp(s0, s1, i / m), half));
  }
  private readonly right: [number, number] = [3.1, 27 / 2 - 2.7];
  private ring() { const { highway: h } = this.net; return this.along(h, h.length * 0.33, h.length * 1.33 - STEP, this.right); }
  private between(a: string, b: string) {
    const i = this.net.node(a).index; const j = this.net.node(b).index;
    const list = this.net.roads.filter((r) => (r.a === i && r.b === j) || (r.a === j && r.b === i));
    if (!list.length) throw new Error(`no road ${a} → ${b}`);
    return list.reduce((p, q) => (q.length < p.length ? q : p));
  }
  private trace(path: string[]) {
    const legs: Ref[][] = [];
    let from = path[0];
    let last: Road | null = null;
    const enter = (road: Road, node: string) => { if (last && last !== road) this.gates.push({ node, from: last, to: road, s: 0 }); last = road; };
    for (const step of path.slice(1)) {
      if (step[0] === '>') {
        const to = step.slice(1);
        const on = this.net.road(`${from}+`); const off = this.net.road(`${to}-`); const hw = this.net.highway;
        const near = (r: Road) => { const e = r.samples[r.samples.length - 1]; return this.net.query(e.x, e.z, 30).find((h) => h.road === hw)!.s; };
        const s0 = near(on); let s1 = near(off);
        if (s1 < s0) s1 += hw.length;
        enter(on, from);
        legs.push(this.along(on, on.trimA, on.length - 24), this.along(hw, s0 + 60, s1 - 60, this.right), this.along(off, off.length - 24, off.trimA));
        last = off; from = to;
        continue;
      }
      const road = this.between(from, step);
      enter(road, from);
      const fwd = road.a === this.net.node(from).index;
      legs.push(fwd ? this.along(road, road.trimA, road.length - road.trimB) : this.along(road, road.length - road.trimB, road.trimA));
      from = step;
    }
    if (this.closed) { const first = this.between(path[0], path[1]); if (last !== first) this.gates.push({ node: path[0], from: last!, to: first, s: 0 }); }
    const out: Ref[] = [];
    legs.forEach((leg, k) => {
      out.push(...leg);
      const next = legs[k + 1] ?? (this.closed ? legs[0] : null);
      if (next) out.push(...bridge(leg, next));
    });
    return out;
  }

  private ready = false;
  /** 算赛车线，比较费时，发车前才做 */
  prepare() { if (!this.ready) { this.ready = true; this.relax(); } }

  // ───────── 赛车线 ─────────
  /** 在路宽以内把弯道拉得尽量直：由粗到细，逐点朝“前后几点的连线外插”靠拢 */
  private relax() {
    const { n, line, x, z, nx, nz, lo, hi } = this;
    for (const k of [16, 8, 4, 2, 1]) {
      for (let pass = 0; pass < (k > 2 ? 90 : 60); pass++) {
        for (let i = 0; i < n; i++) {
          const px = (j: number) => { const q = this.at(j); return x[q] + nx[q] * line[q]; };
          const pz = (j: number) => { const q = this.at(j); return z[q] + nz[q] * line[q]; };
          // 曲率均匀：p(i) = [4(p-1 + p+1) - (p-2 + p+2)] / 6
          const wx = (4 * (px(i - k) + px(i + k)) - px(i - 2 * k) - px(i + 2 * k)) / 6;
          const wz = (4 * (pz(i - k) + pz(i + k)) - pz(i - 2 * k) - pz(i + 2 * k)) / 6;
          const o = (wx - x[i]) * nx[i] + (wz - z[i]) * nz[i];
          line[i] = clamp(line[i] + (o - line[i]) * 0.55, lo[i], hi[i]);
        }
      }
    }
  }
  private squeeze(px: number, pz: number) {
    for (let i = 0; i < this.n; i++) {
      const dx = px - this.x[i]; const dz = pz - this.z[i];
      if (dx * dx + dz * dz > 100) continue;
      const side = dx * this.nx[i] + dz * this.nz[i];
      const along = Math.abs(dx * this.nz[i] - dz * this.nx[i]);
      if (along > 6.5) continue;
      // 对方半宽 + 自己半宽 + 一点余量
      if (side > 0) this.hi[i] = Math.max(0, Math.min(this.hi[i], side - 2.35)); else this.lo[i] = Math.min(0, Math.max(this.lo[i], side + 2.35));
    }
  }
  private findBends() {
    const { n } = this;
    const yaw = (i: number) => { const a = this.at(i - 2); const b = this.at(i + 2); return Math.atan2(this.x[b] - this.x[a], this.z[b] - this.z[a]); };
    let open: { i: number; sum: number } | null = null;
    const turn: number[] = [];
    for (let i = 0; i < n; i++) turn.push(wrapAngle(yaw(i + 1) - yaw(i)));
    const close = (j: number) => {
      if (open && Math.abs(open.sum) > 0.62) {
        const m = this.at(Math.round((open.i + j) / 2));
        this.bends.push({ at: this.d[open.i], i: m, dir: open.sum > 0 ? 1 : -1, sweep: Math.abs(open.sum), x: this.x[m], y: this.y[m], z: this.z[m], tx: this.nz[open.i], tz: -this.nx[open.i] });
      }
      open = null;
    };
    for (let i = 0; i < n; i++) {
      const v = turn[i];
      // 每米转过 0.6 度以上算弯
      if (Math.abs(v) / STEP < 0.0105) { close(i); continue; }
      if (open && Math.sign(open.sum) !== Math.sign(v)) close(i);
      if (!open) open = { i, sum: 0 };
      open.sum += v;
    }
    close(n - 1);
  }

  // ───────── 查询 ─────────
  /** 离 hint 不远处最近的点；返回下标和离中线的距离 */
  locate(px: number, pz: number, hint: number, back = 14, ahead = 34) {
    let best = Infinity; let k = hint;
    const full = hint < 0;
    const a = full ? 0 : hint - back; const b = full ? this.n - 1 : hint + ahead;
    for (let j = a; j <= b; j++) {
      const i = this.at(j);
      const d = (this.x[i] - px) ** 2 + (this.z[i] - pz) ** 2;
      if (d < best) { best = d; k = i; }
    }
    return { i: k, off: Math.sqrt(best) };
  }
  /** 第 i 个点离起跑线多远，起跑线之前为负 */
  from(i: number) { const s = this.d[i] - this.start; return this.closed && s > this.length / 2 ? s - this.length : this.closed && s < -this.length / 2 ? s + this.length : s; }
  /** 离第 i 个点还差（或已经过了）几米，用来把一格一格的里程补成连续的 */
  slack(px: number, pz: number, i: number) { return clamp((px - this.x[i]) * this.nz[i] - (pz - this.z[i]) * this.nx[i], -STEP, STEP); }
  /** 里程 s（可以超过一圈）处，偏右 o 米 */
  spot(s: number, o = 0): Spot {
    const { length: L, d } = this;
    s = this.closed ? ((s % L) + L) % L : clamp(s, 0, L);
    let a = 0; let b = this.n - 1;
    while (a < b) { const m = (a + b + 1) >> 1; if (d[m] <= s) a = m; else b = m - 1; }
    const j = this.at(a + 1);
    const seg = j > a ? d[j] - d[a] : L - d[a];
    const k = seg > 0 ? clamp((s - d[a]) / seg, 0, 1) : 0;
    const off = clamp(o, Math.min(this.lo[a], 0), Math.max(this.hi[a], 0));
    const nx = lerp(this.nx[a], this.nx[j], k); const nz = lerp(this.nz[a], this.nz[j], k);
    return { x: lerp(this.x[a], this.x[j], k) + nx * off, y: lerp(this.y[a], this.y[j], k), z: lerp(this.z[a], this.z[j], k) + nz * off, yaw: Math.atan2(nz, -nx) };
  }
  /** 从起跑线到冲线后滑行段的整条行驶路线；bias 让每个人走的线不完全一样 */
  route(bias: number, from = -40) {
    const x: number[] = []; const z: number[] = []; const grip: number[] = [];
    const s0 = this.start + from; const s1 = this.start + this.total + RUNOUT * 0.9;
    let i = this.at(this.index(s0));
    let s = this.d[i] - (s0 < 0 ? this.length : 0);
    for (let guard = 0; guard < 20000 && s <= s1; guard++) {
      const o = clamp(this.line[i] + bias, this.lo[i], this.hi[i]);
      x.push(this.x[i] + this.nx[i] * o); z.push(this.z[i] + this.nz[i] * o); grip.push(this.grip[i]);
      const j = this.at(i + 1);
      if (j === i) break;
      s += j > i ? this.d[j] - this.d[i] : this.length - this.d[i];
      i = j;
    }
    return { x: Float32Array.from(x), z: Float32Array.from(z), grip: Float32Array.from(grip) };
  }
  private index(s: number) {
    const L = this.length;
    s = this.closed ? ((s % L) + L) % L : clamp(s, 0, L);
    let a = 0; let b = this.n - 1;
    while (a < b) { const m = (a + b + 1) >> 1; if (this.d[m] <= s) a = m; else b = m - 1; }
    return a;
  }
  /** 前方第一个弯 */
  nextBend(s: number, within = 260) {
    const L = this.length;
    let best: Bend | null = null; let gap = within;
    for (const b of this.bends) {
      let g = b.at - s;
      if (this.closed) g = ((g % L) + L) % L;
      if (g > -6 && g < gap) { gap = g; best = b; }
    }
    return best && { bend: best, gap };
  }
}

/** 两段路之间在路口里的圆滑过渡 */
function bridge(a: Ref[], b: Ref[]): Ref[] {
  const p = a[a.length - 1]; const p0 = a[Math.max(0, a.length - 3)];
  const q = b[0]; const q1 = b[Math.min(b.length - 1, 2)];
  const gap = Math.hypot(q.x - p.x, q.z - p.z);
  if (gap < STEP) return [];
  const u = unit(p.x - p0.x, p.z - p0.z); const v = unit(q1.x - q.x, q1.z - q.z);
  const h = gap * 0.4;
  const m = Math.max(2, Math.round((gap * 1.08) / STEP));
  const out: Ref[] = [];
  for (let i = 1; i < m; i++) {
    const t = i / m; const r = 1 - t;
    const c0 = r * r * r; const c1 = 3 * r * r * t; const c2 = 3 * r * t * t; const c3 = t * t * t;
    out.push({
      x: p.x * c0 + (p.x + u.x * h) * c1 + (q.x - v.x * h) * c2 + q.x * c3, z: p.z * c0 + (p.z + u.z * h) * c1 + (q.z - v.z * h) * c2 + q.z * c3,
      y: lerp(p.y, q.y, t), lo: lerp(p.lo, q.lo, t), hi: lerp(p.hi, q.hi, t), el: lerp(p.el, q.el, t), er: lerp(p.er, q.er, t), road: null, grip: Math.min(p.grip, q.grip),
    });
  }
  return out;
}
const unit = (x: number, z: number) => { const l = Math.hypot(x, z) || 1; return { x: x / l, z: z / l }; };
