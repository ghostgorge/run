import { clamp, lerp, type Rng, wrapAngle } from '../core/math';
import { lanePose } from '../world/lanes';
import type { Road, RoadNetwork } from '../world/network';

/**
 * 有方向的车道图：每条路的每个车道一段 lane，路口与匝道汇入处用 turn 相连。
 * 车流沿它行驶，警车用它找路。
 */
export type Turn = 'straight' | 'left' | 'right';
export interface Link {
  id: number;
  kind: 'lane' | 'turn';
  road: Road | null;
  dir: 1 | -1;
  lane: number;
  /** turn 所在路口；汇入汇出和变道为 -1 */
  node: number;
  turn: Turn;
  /** 等距采样点 */
  x: Float32Array; y: Float32Array; z: Float32Array; yaw: Float32Array;
  /** 该点允许的最高车速（按弯道半径与刹车距离倒推） */
  v: Float32Array;
  /** 该点弯道半径 */
  r: Float32Array;
  step: number;
  length: number;
  speed: number;
  next: number[];
  /** 对应道路里程（仅 lane） */
  s0: number; s1: number;
}
export interface Spot { link: Link; s: number; dist: number }
export interface Pose { x: number; y: number; z: number; yaw: number; pitch: number }
type P = { x: number; y: number; z: number; yaw: number };

const LANE_STEP = 3;
const TURN_STEP = 1.5;
const LAT = 3.2;
const BRAKE = 2.6;

export class LaneGraph {
  readonly links: Link[] = [];
  /** 每条路的车道段 */
  private readonly byRoad = new Map<Road, Link[]>();
  private readonly cost: Float32Array;
  private readonly from: Int32Array;
  private readonly stamp: Uint32Array;
  private run = 0;

  constructor(readonly net: RoadNetwork) {
    const arrive = net.nodes.map(() => [] as Link[]);
    const leave = net.nodes.map(() => [] as Link[]);
    for (const road of net.roads) {
      if (road.closed || road.kind === 'ramp') continue;
      const a = road.trimA;
      const b = road.length - road.trimB;
      for (let lane = 0; lane < road.spec.lanes; lane++) {
        const f = this.laneLink(road, 1, lane, a, b);
        const r = this.laneLink(road, -1, lane, b, a);
        leave[road.a].push(f); arrive[road.b].push(f);
        leave[road.b].push(r); arrive[road.a].push(r);
      }
    }
    this.buildHighway(arrive, leave);
    this.buildJunctions(arrive, leave);
    for (const l of this.links) this.limits(l);
    // 出口处的限速要考虑下一段开头
    for (let pass = 0; pass < 3; pass++) for (const l of this.links) this.brakeInto(l);
    this.cost = new Float32Array(this.links.length);
    this.from = new Int32Array(this.links.length);
    this.stamp = new Uint32Array(this.links.length);
  }

  /** 路口铺装有起伏（桥头尤其明显），把转弯线贴到真实路面上 */
  settle(ground: (x: number, y: number, z: number) => number | null) {
    for (const l of this.links) if (l.kind === 'turn') for (let i = 0; i < l.x.length; i++) {
      const y = ground(l.x[i], l.y[i] + 1.5, l.z[i]);
      if (y !== null && Math.abs(y - l.y[i]) < 1.4) l.y[i] = y;
    }
  }

  private add(pts: P[], step: number, rest: Partial<Link>): Link {
    const n = pts.length;
    const l: Link = {
      id: this.links.length, kind: 'lane', road: null, dir: 1, lane: 0, node: -1, turn: 'straight', speed: 14, next: [], s0: 0, s1: 0,
      x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), yaw: new Float32Array(n), v: new Float32Array(n), r: new Float32Array(n), step, length: step * (n - 1), ...rest,
    };
    pts.forEach((p, i) => { l.x[i] = p.x; l.y[i] = p.y; l.z[i] = p.z; l.yaw[i] = p.yaw; });
    this.links.push(l);
    return l;
  }
  private laneLink(road: Road, dir: 1 | -1, lane: number, s0: number, s1: number, speed = road.spec.speed) {
    const span = Math.max(1, Math.abs(s1 - s0));
    const n = Math.max(2, Math.round(span / LANE_STEP) + 1);
    const pts: P[] = [];
    for (let i = 0; i < n; i++) pts.push(lanePose(this.net, road, lerp(s0, s1, i / (n - 1)), lane, dir));
    const l = this.add(pts, polyLength(pts) / (n - 1), { road, dir, lane, s0, s1, speed: speed / 3.6 });
    let list = this.byRoad.get(road);
    if (!list) this.byRoad.set(road, (list = []));
    list.push(l);
    return l;
  }
  private connect(a: Link, b: Link, node: number, turn: Turn) {
    const p = end(a);
    const q = start(b);
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    if (d < 0.4) { a.next.push(b.id); return; }
    const bend = Math.abs(wrapAngle(q.yaw - p.yaw));
    const k = d * (0.36 + 0.1 * Math.min(1, bend));
    const c1 = { x: p.x + Math.sin(p.yaw) * k, z: p.z + Math.cos(p.yaw) * k };
    const c2 = { x: q.x - Math.sin(q.yaw) * k, z: q.z - Math.cos(q.yaw) * k };
    const n = Math.max(3, Math.round((d * (1 + bend * 0.12)) / TURN_STEP) + 1);
    const raw: P[] = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      const u = 1 - t;
      const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      raw.push({ x: w[0] * p.x + w[1] * c1.x + w[2] * c2.x + w[3] * q.x, y: lerp(p.y, q.y, t), z: w[0] * p.z + w[1] * c1.z + w[2] * c2.z + w[3] * q.z, yaw: 0 });
    }
    const pts = resample(raw, n);
    pts.forEach((o, i) => {
      if (i === 0) { o.yaw = p.yaw; return; }
      if (i === pts.length - 1) { o.yaw = q.yaw; return; }
      o.yaw = Math.atan2(pts[i + 1].x - pts[i - 1].x, pts[i + 1].z - pts[i - 1].z);
    });
    const l = this.add(pts, polyLength(pts) / (n - 1), { kind: 'turn', road: b.road, dir: b.dir, lane: b.lane, node, turn, speed: Math.min(a.speed, b.speed) });
    a.next.push(l.id);
    l.next.push(b.id);
  }

  private buildHighway(arrive: Link[][], leave: Link[][]) {
    const hw = this.net.highway;
    const L = hw.length;
    const ramps = this.net.roads.filter((r) => r.kind === 'ramp');
    for (const dir of [1, -1] as const) {
      const lanes = hw.spec.lanes;
      const events = ramps.flatMap((ramp) => {
        // 匝道贴近主线后与最外侧车道重叠：在重叠之前就开始并线
        let k = ramp.samples.length - 1;
        let h = this.net.query(ramp.samples[k].x, ramp.samples[k].z, 40).find((q) => q.road === hw)!;
        if (Math.sign(h.lateral) !== dir) return [];
        while (k > 4 && Math.abs(h.lateral) < hw.spec.width / 2 + 1.5) { k--; h = this.net.query(ramp.samples[k].x, ramp.samples[k].z, 60).find((q) => q.road === hw) ?? h; }
        const e = ramp.samples[k];
        // 匝道从互通中心向外延伸：与车流同向的是入口，反向的是出口
        const along = e.tx * hw.samples[h.index].tx + e.tz * hw.samples[h.index].tz;
        return [{ ramp, end: e.s, s: h.s, on: Math.sign(along) === dir }];
      }).sort((p, q) => (p.s - q.s) * dir);
      const GAP = 26;
      const segs = events.map((e, i) => {
        const n = events[(i + 1) % events.length];
        const a = e.s + dir * GAP;
        let b = n.s - dir * GAP;
        while ((b - a) * dir < 0) b += dir * L;
        return Array.from({ length: lanes }, (_, lane) => this.laneLink(hw, dir, lane, a, b, 100 - lane * 8));
      });
      events.forEach((e, i) => {
        const before = segs[(i + segs.length - 1) % segs.length];
        const after = segs[i];
        for (let a = 0; a < lanes; a++) for (let b = 0; b < lanes; b++) if (Math.abs(a - b) <= 1) this.connect(before[a], after[b], -1, 'straight');
        const { ramp } = e;
        if (e.on) {
          const r = this.laneLink(ramp, 1, 0, ramp.trimA, e.end);
          leave[ramp.a].push(r);
          this.connect(r, after[lanes - 1], -1, 'straight');
        } else {
          const r = this.laneLink(ramp, -1, 0, e.end, ramp.trimA);
          arrive[ramp.a].push(r);
          this.connect(before[lanes - 1], r, -1, 'straight');
        }
      });
    }
  }

  private buildJunctions(arrive: Link[][], leave: Link[][]) {
    this.net.nodes.forEach((_, n) => {
      const outs = new Map<Road, Link[]>();
      for (const l of leave[n]) outs.set(l.road!, [...(outs.get(l.road!) ?? []), l]);
      for (const a of arrive[n]) {
        const L = a.road!.spec.lanes;
        const options: [Link[], Turn][] = [];
        for (const [road, list] of outs) {
          if (road === a.road && outs.size > 1) continue;
          const d = wrapAngle(start(list[0]).yaw - end(a).yaw);
          options.push([list, Math.abs(d) < 0.55 ? 'straight' : d > 0 ? 'left' : 'right']);
        }
        const pickLane = (list: Link[], lane: number) => list.find((q) => q.lane === Math.min(lane, list.length - 1))!;
        const add = (o: [Link[], Turn]) => this.connect(a, pickLane(o[0], o[1] === 'left' ? 0 : o[1] === 'right' ? 9 : a.lane), n, o[1]);
        const fit = options.filter(([, t]) => t === 'straight' || L === 1 || (t === 'left' ? a.lane === 0 : a.lane === L - 1));
        (fit.length ? fit : options).forEach(add);
      }
    });
  }

  private limits(l: Link) {
    const n = l.x.length;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 2);
      const b = Math.min(n - 1, i + 2);
      const bend = Math.abs(wrapAngle(l.yaw[b] - l.yaw[a]));
      l.r[i] = bend > 1e-3 ? ((b - a) * l.step) / bend : 9999;
      l.v[i] = Math.min(l.speed, Math.sqrt(LAT * l.r[i]));
    }
    for (let i = n - 2; i >= 0; i--) l.v[i] = Math.min(l.v[i], Math.sqrt(l.v[i + 1] ** 2 + 2 * BRAKE * l.step));
  }
  private brakeInto(l: Link) {
    const n = l.v.length;
    if (!l.next.length) return;
    const lead = Math.max(...l.next.map((k) => this.links[k].v[0]));
    if (l.v[n - 1] <= lead) return;
    l.v[n - 1] = lead;
    for (let i = n - 2; i >= 0; i--) l.v[i] = Math.min(l.v[i], Math.sqrt(l.v[i + 1] ** 2 + 2 * BRAKE * l.step));
  }

  // ───────── 随机取点 ─────────
  private cells: Map<number, { link: Link; s: number; x: number; y: number; z: number; yaw: number }[]> | null = null;
  /** 在圆环内随机取若干车道点，用于生成车流和警车 */
  sample(x: number, z: number, r0: number, r1: number, count: number, rand: Rng) {
    const C = 64;
    const key = (i: number, j: number) => (i + 64) * 256 + j + 64;
    if (!this.cells) {
      this.cells = new Map();
      for (const l of this.links) {
        if (l.kind !== 'lane' || l.length < 14) continue;
        for (let s = 6; s < l.length - 6; s += 9) {
          const k = Math.round(s / l.step);
          const c = key(Math.floor(l.x[k] / C), Math.floor(l.z[k] / C));
          let list = this.cells.get(c);
          if (!list) this.cells.set(c, (list = []));
          list.push({ link: l, s: k * l.step, x: l.x[k], y: l.y[k], z: l.z[k], yaw: l.yaw[k] });
        }
      }
    }
    const out: { link: Link; s: number; x: number; y: number; z: number; yaw: number }[] = [];
    for (let t = 0; t < count * 4 && out.length < count; t++) {
      const a = rand() * Math.PI * 2;
      const d = Math.sqrt(lerp(r0 * r0, r1 * r1, rand()));
      const list = this.cells.get(key(Math.floor((x + Math.cos(a) * d) / C), Math.floor((z + Math.sin(a) * d) / C)));
      if (!list) continue;
      const p = list[Math.floor(rand() * list.length)];
      const e = Math.hypot(p.x - x, p.z - z);
      if (e >= r0 && e <= r1) out.push(p);
    }
    return out;
  }

  // ───────── 查询 ─────────
  at(l: Link, s: number, out: Pose): Pose {
    const n = l.x.length;
    const f = clamp(s / l.step, 0, n - 1);
    const i = Math.min(Math.floor(f), n - 2);
    const t = f - i;
    out.x = lerp(l.x[i], l.x[i + 1], t);
    out.y = lerp(l.y[i], l.y[i + 1], t);
    out.z = lerp(l.z[i], l.z[i + 1], t);
    out.yaw = l.yaw[i] + wrapAngle(l.yaw[i + 1] - l.yaw[i]) * t;
    out.pitch = Math.atan2(l.y[i + 1] - l.y[i], l.step);
    return out;
  }
  speedAt(l: Link, s: number) { return l.v[clamp(Math.round(s / l.step), 0, l.v.length - 1)]; }

  /** 离某点最近的车道；给出 yaw 时优先同向车道 */
  locate(x: number, z: number, y: number, yaw?: number, all?: Spot[]): Spot | null {
    let best: Spot | null = null;
    let score = Infinity;
    for (const h of this.net.query(x, z, 30)) {
      if (Math.abs(h.y - y) > 5) continue;
      for (const l of this.byRoad.get(h.road) ?? []) {
        const s = this.project(l, h.s);
        if (s === null) continue;
        const i = clamp(Math.round(s / l.step), 0, l.x.length - 1);
        const d = Math.hypot(l.x[i] - x, l.z[i] - z);
        const turn = yaw === undefined ? 0 : Math.abs(wrapAngle(l.yaw[i] - yaw));
        const spot = { link: l, s, dist: d };
        all?.push(spot);
        const sc = d + turn * 3.2 + Math.abs(h.y - y) * 2;
        if (sc < score) { score = sc; best = spot; }
      }
    }
    return best;
  }
  /** 道路里程 → 车道段上的距离 */
  private project(l: Link, s: number): number | null {
    const L = l.road!.length;
    let t = s;
    if (l.road!.closed) {
      const mid = (l.s0 + l.s1) / 2;
      t += Math.round((mid - s) / L) * L;
      const lo = Math.min(l.s0, l.s1) - 28;
      const hi = Math.max(l.s0, l.s1) + 28;
      if (t < lo || t > hi) return null;
    }
    return clamp((t - l.s0) / (l.s1 - l.s0), 0, 1) * l.length;
  }

  /** 从 start 到任意一个 goal 的最快路线，返回经过的车道段 */
  route(starts: { spot: Spot; extra: number }[], goals: Spot[]): { links: Link[]; from: number; to: number; time: number } | null {
    if (!starts.length || !goals.length) return null;
    const run = ++this.run;
    const heap: [number, number][] = [];
    const push = (c: number, id: number) => {
      heap.push([c, id]);
      for (let i = heap.length - 1; i > 0;) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          let m = i;
          for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    const t = (l: Link, d: number) => d / Math.max(5, l.speed);
    // 同一段内、目标在前方：直接到达
    let best: { links: Link[]; from: number; to: number; time: number } | null = null;
    for (const { spot, extra } of starts) for (const g of goals) {
      if (g.link === spot.link && g.s >= spot.s - 1) {
        const time = extra + t(g.link, g.s - spot.s);
        if (!best || time < best.time) best = { links: [g.link], from: spot.s, to: g.s, time };
      }
    }
    const first = new Map<number, number>();
    // cost[id] 表示到达该段起点的用时
    for (const { spot, extra } of starts) {
      const c = extra + t(spot.link, spot.link.length - spot.s);
      for (const n of spot.link.next) {
        if (this.stamp[n] === run && this.cost[n] <= c) continue;
        this.stamp[n] = run; this.cost[n] = c; this.from[n] = -1 - spot.link.id;
        first.set(spot.link.id, spot.s);
        push(c, n);
      }
    }
    const goalOf = new Map<number, number>();
    for (const g of goals) goalOf.set(g.link.id, g.s);
    while (heap.length) {
      const [c, id] = pop();
      if (c > this.cost[id] + 1e-4) continue;
      if (best && c >= best.time) break;
      const l = this.links[id];
      const gs = goalOf.get(id);
      if (gs !== undefined) {
        const time = c + t(l, gs);
        if (!best || time < best.time) {
          const chain = [l];
          let k = id;
          while (this.from[k] >= 0) { k = this.from[k]; chain.push(this.links[k]); if (chain.length > 400) break; }
          const s = this.links[-1 - this.from[k]];
          chain.push(s);
          best = { links: chain.reverse(), from: first.get(s.id)!, to: gs, time };
        }
      }
      const nc = c + t(l, l.length) + (l.turn === 'straight' ? 0 : 0.8);
      for (const n of l.next) {
        if (this.stamp[n] === run && this.cost[n] <= nc) continue;
        this.stamp[n] = run; this.cost[n] = nc; this.from[n] = id;
        push(nc, n);
      }
    }
    return best;
  }

  /** 沿车道向前走一段距离，路口尽量直行 */
  ahead(spot: Spot, distance: number): Spot | null {
    let { link, s } = spot;
    let left = distance;
    for (let guard = 0; guard < 60; guard++) {
      if (s + left <= link.length) return { link, s: s + left, dist: 0 };
      left -= link.length - s;
      s = 0;
      if (!link.next.length) return null;
      const a = end(link).yaw;
      let best = this.links[link.next[0]];
      let bend = Infinity;
      for (const n of link.next) {
        const l = this.links[n];
        const d = Math.abs(wrapAngle(end(l).yaw - a)) + (l.road?.kind === 'ramp' ? 0.6 : 0) + Math.abs(l.lane - link.lane) * 0.05;
        if (d < bend) { bend = d; best = l; }
      }
      link = best;
    }
    return null;
  }
}

export const start = (l: Link): P => ({ x: l.x[0], y: l.y[0], z: l.z[0], yaw: l.yaw[0] });
export const end = (l: Link): P => { const n = l.x.length - 1; return { x: l.x[n], y: l.y[n], z: l.z[n], yaw: l.yaw[n] }; };
function polyLength(p: P[]) {
  let d = 0;
  for (let i = 1; i < p.length; i++) d += Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z);
  return d;
}
function resample(p: P[], n: number): P[] {
  const acc = [0];
  for (let i = 1; i < p.length; i++) acc.push(acc[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z));
  const out: P[] = [];
  let k = 0;
  for (let i = 0; i < n; i++) {
    const d = (acc[acc.length - 1] * i) / (n - 1);
    while (k < p.length - 2 && acc[k + 1] < d) k++;
    const t = clamp((d - acc[k]) / (acc[k + 1] - acc[k] || 1), 0, 1);
    out.push({ x: lerp(p[k].x, p[k + 1].x, t), y: lerp(p[k].y, p[k + 1].y, t), z: lerp(p[k].z, p[k + 1].z, t), yaw: 0 });
  }
  return out;
}
