import { CatmullRomCurve3, Vector3 } from 'three';
import { clamp, lerp, smoothstep, TAU } from '../core/math';
import {
  baseHeight, EDGES, HIGHWAY, INTERCHANGES, naturalHeight, NODES, ROAD_SPECS, riverDistance, riverHalf,
  type RoadKind, type RoadSpec,
} from './layout';

/** 路网：全部道路的唯一数据源。路面网格、地形、碰撞、小地图和之后的警车导航都从这里取数。 */

export const STEP = 4;
const LIFT = 7.6;

export interface Sample {
  x: number; y: number; z: number;
  /** 单位切线（水平） */
  tx: number; tz: number;
  /** 沿路里程 */
  s: number;
  /** 路面下方是空的（跨河或跨路） */
  bridge: boolean;
  /** 高出自然地面的抬升（互通立交） */
  lift: number;
  /** 路面横向有效范围：匝道贴着高速时会被裁掉重叠的部分 */
  clipL: number; clipR: number;
}
export interface Road {
  id: string; name: string; kind: RoadKind; spec: RoadSpec;
  a: number; b: number;
  closed: boolean;
  samples: Sample[];
  length: number;
  trimA: number; trimB: number;
  bridgeStyle?: 'cable' | 'truss';
}
export interface Incident { road: Road; atStart: boolean; dx: number; dz: number; angle: number }
export interface Node {
  id: string; index: number; x: number; y: number; z: number;
  incidents: Incident[];
}
export interface RoadHit { road: Road; dist: number; lateral: number; y: number; s: number; index: number; t: number }
/** 路口相邻两条路之间的圆角：inner 是路缘，outer 是人行道外沿 */
export interface Corner { node: Node; from: Incident; to: Incident; inner: Pt[]; outer: Pt[]; sidewalk: boolean }
export interface Pt { x: number; y: number; z: number }
export interface Block { polygon: Pt[]; area: number; cx: number; cz: number; roads: Road[] }

/** 沿行进方向的右侧为正 */
export const rightOf = (tx: number, tz: number) => ({ x: -tz, z: tx });

export class RoadNetwork {
  nodes: Node[] = [];
  roads: Road[] = [];
  corners: Corner[] = [];
  blocks: Block[] = [];
  highway!: Road;
  private nodeById = new Map<string, Node>();
  private readonly cell = 32;
  private hash = new Map<number, number[]>();

  constructor() {
    this.buildHighway();
    for (const n of NODES) this.addNode(n.id, n.x, n.z, baseHeight(n.x, n.z));
    this.buildInterchanges();
    for (const e of EDGES) this.buildEdge(e);
    this.collectIncidents();
    this.computeTrims();
    this.buildCorners();
    this.buildHash();
    this.buildBlocks();
  }

  node(id: string) { return this.nodeById.get(id)!; }
  road(id: string) { return this.roads.find((r) => r.id === id)!; }

  private addNode(id: string, x: number, z: number, y: number) {
    const node: Node = { id, index: this.nodes.length, x, y, z, incidents: [] };
    this.nodes.push(node);
    this.nodeById.set(id, node);
    return node;
  }

  // ───────── 高速主线 ─────────
  private buildHighway() {
    const { hx, hz, radius: r, name } = HIGHWAY;
    const pts: Vector3[] = [];
    const arc = (cx: number, cz: number, a0: number) => {
      for (let i = 0; i <= 8; i++) {
        const a = a0 + (i / 8) * (Math.PI / 2);
        pts.push(new Vector3(cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r));
      }
    };
    const line = (x0: number, z0: number, x1: number, z1: number, wob: number) => {
      const n = 10;
      const len = Math.hypot(x1 - x0, z1 - z0);
      const nx = -(z1 - z0) / len;
      const nz = (x1 - x0) / len;
      for (let i = 1; i < n; i++) {
        const t = i / n;
        const o = wob * Math.sin(t * TAU) * Math.sin(t * Math.PI);
        pts.push(new Vector3(lerp(x0, x1, t) + nx * o, 0, lerp(z0, z1, t) + nz * o));
      }
    };
    // 顺时针：右侧朝向地图中心
    arc(hx - r, -hz + r, -Math.PI / 2);
    line(hx, -hz + r, hx, hz - r, 24);
    arc(hx - r, hz - r, 0);
    line(hx - r, hz, -hx + r, hz, 26);
    arc(-hx + r, hz - r, Math.PI / 2);
    line(-hx, hz - r, -hx, -hz + r, 24);
    arc(-hx + r, -hz + r, Math.PI);
    line(-hx + r, -hz, hx - r, -hz, 26);
    const road = this.makeRoad('highway', name, 'highway', pts, true, -1, -1);
    const s = road.samples;
    let ys = s.map((p) => baseHeight(p.x, p.z) + 0.9);
    ys = relax(ys, 420, true);
    s.forEach((p, i) => { p.y = ys[i]; });
    this.highway = road;
    for (const ic of INTERCHANGES) {
      const i0 = nearestSample(s, ic.x, ic.z);
      for (let i = 0; i < s.length; i++) {
        let d = Math.abs(s[i].s - s[i0].s);
        d = Math.min(d, road.length - d);
        if (d < 320) s[i].lift = Math.max(s[i].lift, LIFT * smoothstep(300, 45, d));
        if (d < 24) s[i].bridge = true;
      }
    }
    for (const p of s) {
      p.y += p.lift;
      if (overRiver(p.x, p.z)) p.bridge = true;
    }
  }

  // ───────── 菱形互通 ─────────
  private buildInterchanges() {
    const hw = this.highway;
    const half = hw.spec.width / 2;
    const rh = ROAD_SPECS.ramp.width / 2;
    for (const ic of INTERCHANGES) {
      const i0 = nearestSample(hw.samples, ic.x, ic.z);
      const c = hw.samples[i0];
      const r = rightOf(c.tx, c.tz);
      const ground = c.y - c.lift - 0.4;
      const inner = this.addNode(`${ic.id}:in`, c.x + r.x * 50, c.z + r.z * 50, ground);
      const outer = this.addNode(`${ic.id}:out`, c.x - r.x * 50, c.z - r.z * 50, ground);
      const under = this.makeRoad(`${ic.id}:under`, ic.name, 'country',
        [new Vector3(inner.x, 0, inner.z), new Vector3(outer.x, 0, outer.z)], false, inner.index, outer.index);
      for (const p of under.samples) p.y = ground;

      for (const side of [1, -1]) {
        const node = side > 0 ? inner : outer;
        // 右侧车流方向与里程一致，左侧相反；dir 为匝道离开互通中心的方向
        for (const dir of [1, -1]) {
          const at = (d: number, off: number) => {
            const p = this.sampleAt(hw, c.s + dir * d);
            const q = rightOf(p.tx, p.tz);
            return new Vector3(p.x + q.x * off * side, 0, p.z + q.z * off * side);
          };
          const pts = [
            new Vector3(node.x, 0, node.z), at(26, 50), at(62, 47), at(105, 36), at(150, half + rh + 4.5),
            at(190, half + rh + 0.6), at(225, half + 1), at(262, half - rh - 0.2),
          ];
          const ramp = this.makeRoad(`${ic.id}:${side > 0 ? 'in' : 'out'}${dir > 0 ? '+' : '-'}`,
            `${ic.name}匝道`, 'ramp', pts, false, node.index, -1);
          const ys: number[] = [];
          const pinned: boolean[] = [];
          for (const p of ramp.samples) {
            const h = this.projectOn(hw, p.x, p.z);
            const over = half - (Math.abs(h.lateral) - rh);
            // 与主线重叠的一侧裁掉，形成自然的加减速车道
            if (over > 0) {
              const q = rightOf(p.tx, p.tz);
              const hp = hw.samples[h.index];
              const hq = rightOf(hp.tx, hp.tz);
              const towardHw = (q.x * hq.x + q.z * hq.z) * -side;
              if (towardHw > 0) p.clipR = rh - over; else p.clipL = -rh + over;
            }
            const near = smoothstep(half + rh + 12, half + rh + 1, Math.abs(h.lateral));
            ys.push(lerp(ground, h.y, near));
            pinned.push(over > -0.6);
          }
          relax(ys, 26, false, pinned).forEach((y, i) => { ramp.samples[i].y = y; });
          // 末端完全并入主线后截断
          const cut = ramp.samples.findIndex((p) => p.clipR - p.clipL < 0.15);
          if (cut > 0) {
            ramp.samples.length = cut + 1;
            ramp.length = ramp.samples[cut].s;
          }
        }
      }
    }
  }

  // ───────── 普通道路 ─────────
  private buildEdge(e: (typeof EDGES)[number]) {
    const a = this.node(e.a);
    const b = this.node(e.b);
    const pts = [new Vector3(a.x, 0, a.z), ...(e.via ?? []).map(([x, z]) => new Vector3(x, 0, z)), new Vector3(b.x, 0, b.z)];
    const road = this.makeRoad(`${e.a}-${e.b}`, e.name, e.kind, pts, false, a.index, b.index);
    road.bridgeStyle = e.bridge;
    const s = road.samples;
    const n = s.length;
    const ys = s.map((p) => {
      const river = smoothstep(riverHalf(p.z) + 52, riverHalf(p.z) + 6, riverDistance(p.x, p.z));
      return baseHeight(p.x, p.z) + (e.arch ?? 0) * river;
    });
    const flat = e.kind === 'mountain' || e.kind === 'country' || e.kind === 'dirt' || e.kind === 'village' ? 16 : 10;
    const pin = s.map((p, i) => i === 0 || i === n - 1 || p.s < flat || road.length - p.s < flat);
    ys.forEach((_, i) => { if (pin[i]) ys[i] = s[i].s < road.length / 2 ? a.y : b.y; });
    const smooth = relax(ys, e.kind === 'mountain' ? 4000 : 420, false, pin);
    s.forEach((p, i) => {
      p.y = smooth[i];
      p.bridge = overRiver(p.x, p.z);
    });
  }

  private makeRoad(id: string, name: string, kind: RoadKind, pts: Vector3[], closed: boolean, a: number, b: number): Road {
    const spec = ROAD_SPECS[kind];
    const curve = new CatmullRomCurve3(pts, closed, 'centripetal');
    curve.arcLengthDivisions = Math.max(200, pts.length * 60);
    const length = curve.getLength();
    const n = Math.max(2, Math.round(length / STEP));
    const samples: Sample[] = [];
    const count = closed ? n : n + 1;
    for (let i = 0; i < count; i++) {
      const u = i / n;
      const p = curve.getPointAt(u);
      const t = curve.getTangentAt(u);
      const l = Math.hypot(t.x, t.z) || 1;
      samples.push({
        x: p.x, y: 0, z: p.z, tx: t.x / l, tz: t.z / l, s: u * length, bridge: false, lift: 0,
        clipL: -spec.width / 2, clipR: spec.width / 2,
      });
    }
    const road: Road = { id, name, kind, spec, a, b, closed, samples, length, trimA: 0, trimB: 0 };
    this.roads.push(road);
    return road;
  }

  // ───────── 路口 ─────────
  private collectIncidents() {
    for (const road of this.roads) {
      if (road.closed) continue;
      const s = road.samples;
      const look = Math.min(4, s.length - 1);
      if (road.a >= 0) {
        const d = norm(s[look].x - s[0].x, s[look].z - s[0].z);
        this.nodes[road.a].incidents.push({ road, atStart: true, dx: d.x, dz: d.z, angle: Math.atan2(d.z, d.x) });
      }
      if (road.b >= 0) {
        const e = s.length - 1;
        const d = norm(s[e - look].x - s[e].x, s[e - look].z - s[e].z);
        this.nodes[road.b].incidents.push({ road, atStart: false, dx: d.x, dz: d.z, angle: Math.atan2(d.z, d.x) });
      }
    }
    for (const n of this.nodes) n.incidents.sort((p, q) => p.angle - q.angle);
  }

  private computeTrims() {
    for (const node of this.nodes) {
      const inc = node.incidents;
      const trims = inc.map(() => 0.5);
      if (inc.length >= 2) {
        for (let i = 0; i < inc.length; i++) {
          const j = (i + 1) % inc.length;
          let theta = inc[j].angle - inc[i].angle;
          if (theta <= 0) theta += TAU;
          const hi = inc[i].road.spec.width / 2 + inc[i].road.spec.sidewalk;
          const hj = inc[j].road.spec.width / 2 + inc[j].road.spec.sidewalk;
          if (theta > 2.95) continue;
          const sin = Math.sin(theta);
          const cos = Math.cos(theta);
          const r = Math.min(5, 3 + hi * 0.2);
          trims[i] = Math.max(trims[i], (hj + hi * cos) / sin + r);
          trims[j] = Math.max(trims[j], (hi + hj * cos) / sin + r);
        }
      }
      inc.forEach((it, i) => {
        const t = clamp(trims[i], 0.5, Math.min(46, it.road.length * 0.42));
        if (it.atStart) it.road.trimA = t; else it.road.trimB = t;
      });
    }
  }

  /** 路口处某条路裁剪端的边缘点。side：站在路口向外看，右侧为 +1 */
  edgePoint(it: Incident, side: number, offset: number): Pt & { dx: number; dz: number } {
    const { road } = it;
    const s = it.atStart ? road.trimA : road.length - road.trimB;
    const p = this.sampleAt(road, s);
    const k = it.atStart ? 1 : -1;
    const dx = p.tx * k;
    const dz = p.tz * k;
    const r = rightOf(dx, dz);
    return { x: p.x + r.x * offset * side, y: p.y, z: p.z + r.z * offset * side, dx, dz };
  }

  private buildCorners() {
    for (const node of this.nodes) {
      const inc = node.incidents;
      for (let i = 0; i < inc.length; i++) {
        const from = inc[i];
        const to = inc[(i + 1) % inc.length];
        const fs = from.road.spec;
        const ts = to.road.spec;
        const sidewalk = fs.sidewalk > 0 && ts.sidewalk > 0;
        this.corners.push({
          node, from, to, sidewalk,
          inner: fillet(this.edgePoint(from, 1, fs.width / 2), this.edgePoint(to, -1, ts.width / 2)),
          outer: fillet(this.edgePoint(from, 1, fs.width / 2 + fs.sidewalk), this.edgePoint(to, -1, ts.width / 2 + ts.sidewalk)),
        });
      }
    }
  }

  // ───────── 街区（由人行道围成的多边形）─────────
  private buildBlocks() {
    const seen = new Set<string>();
    const cornerOf = new Map<string, Corner>();
    const key = (it: Incident) => `${it.road.id}|${it.atStart}`;
    for (const c of this.corners) cornerOf.set(key(c.from), c);
    for (const node of this.nodes) {
      for (const start of node.incidents) {
        if (seen.has(key(start))) continue;
        const polygon: Pt[] = [];
        const roads: Road[] = [];
        let it = start;
        let at = node;
        let ok = true;
        for (let guard = 0; guard < 64; guard++) {
          seen.add(key(it));
          const { road } = it;
          if (road.spec.sidewalk === 0) ok = false;
          roads.push(road);
          const next = it.atStart ? road.b : road.a;
          if (next < 0) { ok = false; break; }
          // 沿行进方向右侧的人行道外沿
          const off = road.spec.width / 2 + road.spec.sidewalk;
          const s0 = it.atStart ? road.trimA : road.length - road.trimB;
          const s1 = it.atStart ? road.length - road.trimB : road.trimA;
          const m = Math.max(1, Math.round(Math.abs(s1 - s0) / STEP));
          for (let i = 0; i <= m; i++) {
            const p = this.sampleAt(road, lerp(s0, s1, i / m));
            const k = it.atStart ? 1 : -1;
            const r = rightOf(p.tx * k, p.tz * k);
            polygon.push({ x: p.x + r.x * off, y: p.y, z: p.z + r.z * off });
          }
          at = this.nodes[next];
          const arrive = at.incidents.findIndex((q) => q.road === road && q.atStart !== it.atStart);
          const leave = at.incidents[(arrive - 1 + at.incidents.length) % at.incidents.length];
          const corner = cornerOf.get(key(leave))!;
          for (let i = corner.outer.length - 2; i > 0; i--) polygon.push(corner.outer[i]);
          it = leave;
          if (it === start) break;
        }
        if (!ok || polygon.length < 3) continue;
        let area = 0;
        let cx = 0;
        let cz = 0;
        polygon.forEach((p, i) => {
          const q = polygon[(i + 1) % polygon.length];
          const c = p.x * q.z - q.x * p.z;
          area += c / 2;
          cx += (p.x + q.x) * c;
          cz += (p.z + q.z) * c;
        });
        if (area > 60) this.blocks.push({ polygon, area, cx: cx / (6 * area), cz: cz / (6 * area), roads });
      }
    }
  }

  // ───────── 查询 ─────────
  sampleAt(road: Road, s: number): Sample {
    const list = road.samples;
    const n = list.length;
    if (road.closed) {
      s = ((s % road.length) + road.length) % road.length;
      const f = (s / road.length) * n;
      const i = Math.floor(f) % n;
      return mix(list[i], list[(i + 1) % n], f - Math.floor(f), s);
    }
    const step = list[1].s - list[0].s;
    const f = clamp(s / step, 0, n - 1);
    const i = Math.min(Math.floor(f), n - 2);
    return mix(list[i], list[i + 1], f - i, clamp(s, 0, road.length));
  }

  private projectOn(road: Road, x: number, z: number): RoadHit {
    let best: RoadHit | null = null;
    const n = road.samples.length;
    for (let i = 0; i < (road.closed ? n : n - 1); i++) {
      const h = segHit(road, i, x, z);
      if (!best || h.dist < best.dist) best = h;
    }
    return best!;
  }

  private buildHash() {
    this.roads.forEach((road, ri) => {
      const n = road.samples.length;
      for (let i = 0; i < (road.closed ? n : n - 1); i++) {
        const p = road.samples[i];
        const q = road.samples[(i + 1) % n];
        const k = this.key(Math.floor((p.x + q.x) / 2 / this.cell), Math.floor((p.z + q.z) / 2 / this.cell));
        let list = this.hash.get(k);
        if (!list) this.hash.set(k, (list = []));
        list.push(ri * 65536 + i);
      }
    });
  }
  private key(cx: number, cz: number) { return (cx + 512) * 1024 + (cz + 512); }

  private readonly bestSeg = new Map<number, RoadHit>();
  /** 返回 maxDist 以内每条路上最近的点 */
  query(x: number, z: number, maxDist: number): RoadHit[] {
    const best = this.bestSeg;
    best.clear();
    const m = maxDist + STEP;
    const x0 = Math.floor((x - m) / this.cell);
    const x1 = Math.floor((x + m) / this.cell);
    const z0 = Math.floor((z - m) / this.cell);
    const z1 = Math.floor((z + m) / this.cell);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const list = this.hash.get(this.key(cx, cz));
        if (!list) continue;
        for (const ref of list) {
          const ri = Math.floor(ref / 65536);
          const h = segHit(this.roads[ri], ref % 65536, x, z);
          if (h.dist > maxDist) continue;
          const prev = best.get(ri);
          if (!prev || h.dist < prev.dist) best.set(ri, h);
        }
      }
    }
    return [...best.values()];
  }

  /** 离得最近的道路，用于街名、复位和导航 */
  nearest(x: number, z: number, maxDist = 60, y?: number): RoadHit | null {
    let best: RoadHit | null = null;
    let score = Infinity;
    for (const h of this.query(x, z, maxDist)) {
      const sc = Math.max(0, h.dist - h.road.spec.width / 2) + (y === undefined ? 0 : Math.abs(h.y - y) * 2) + h.dist * 0.01;
      if (sc < score) { score = sc; best = h; }
    }
    return best;
  }
}

// ───────────────────────── 工具 ─────────────────────────

const overRiver = (x: number, z: number) => riverDistance(x, z) < riverHalf(z) + 13 && naturalHeight(x, z) < 7;

function norm(x: number, z: number) {
  const l = Math.hypot(x, z) || 1;
  return { x: x / l, z: z / l };
}
function mix(a: Sample, b: Sample, t: number, s: number): Sample {
  const d = norm(lerp(a.tx, b.tx, t), lerp(a.tz, b.tz, t));
  return {
    x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), tx: d.x, tz: d.z, s,
    bridge: t < 0.5 ? a.bridge : b.bridge, lift: lerp(a.lift, b.lift, t),
    clipL: lerp(a.clipL, b.clipL, t), clipR: lerp(a.clipR, b.clipR, t),
  };
}
function segHit(road: Road, i: number, x: number, z: number): RoadHit {
  const p = road.samples[i];
  const q = road.samples[(i + 1) % road.samples.length];
  const dx = q.x - p.x;
  const dz = q.z - p.z;
  const l2 = dx * dx + dz * dz || 1;
  const t = clamp(((x - p.x) * dx + (z - p.z) * dz) / l2, 0, 1);
  const ox = x - (p.x + dx * t);
  const oz = z - (p.z + dz * t);
  const l = Math.sqrt(l2);
  return {
    road, dist: Math.hypot(ox, oz), lateral: (-dz * ox + dx * oz) / l, y: lerp(p.y, q.y, t), s: p.s + l * t, index: i, t,
  };
}
function nearestSample(s: Sample[], x: number, z: number) {
  let bi = 0;
  let bd = Infinity;
  s.forEach((p, i) => {
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < bd) { bd = d; bi = i; }
  });
  return bi;
}
/** 反复取邻点平均，得到平顺的纵坡 */
function relax(ys: number[], iterations: number, closed: boolean, pinned?: boolean[]) {
  let a = ys.slice();
  let b = ys.slice();
  const n = a.length;
  for (let k = 0; k < iterations; k++) {
    for (let i = 0; i < n; i++) {
      if (pinned?.[i] || (!closed && (i === 0 || i === n - 1))) { b[i] = a[i]; continue; }
      b[i] = a[i] * 0.4 + (a[(i - 1 + n) % n] + a[(i + 1) % n]) * 0.3;
    }
    [a, b] = [b, a];
  }
  return a;
}
type EdgePt = Pt & { dx: number; dz: number };
/** 两段路缘之间的二次贝塞尔圆角。dx/dz 指向路口外 */
function fillet(p: EdgePt, q: EdgePt): Pt[] {
  let cx = (p.x + q.x) / 2;
  let cz = (p.z + q.z) / 2;
  const det = p.dx * q.dz - p.dz * q.dx;
  if (Math.abs(det) > 0.12) {
    const wx = q.x - p.x;
    const wz = q.z - p.z;
    const t = (wx * q.dz - wz * q.dx) / det;
    const u = (wx * p.dz - wz * p.dx) / det;
    const span = Math.hypot(wx, wz);
    if (t < 0.5 && u < 0.5 && t > -span * 2 && u > -span * 2) {
      cx = p.x + p.dx * t;
      cz = p.z + p.dz * t;
    }
  }
  const out: Pt[] = [];
  const n = 8;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = (1 - t) * (1 - t);
    const b = 2 * t * (1 - t);
    const c = t * t;
    out.push({ x: a * p.x + b * cx + c * q.x, y: lerp(p.y, q.y, t), z: a * p.z + b * cz + c * q.z });
  }
  return out;
}
