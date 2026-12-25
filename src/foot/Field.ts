import type { Vector3 } from 'three';
import { GROUPS, type Physics, RAPIER } from '../core/physics';
import { WATER_Y } from '../world/layout';
import type { CarBox } from './Walker';

/** 步行网格的边长 */
const CELL = 1.2;
/** 每个物理步最多打多少条射线、展开多少个格子 */
const RAYS = 260;
const EXPAND = 460;

interface Cell {
  x: number; y: number; z: number; ix: number; iz: number;
  /** 四邻：undefined 未探测，null 走不通 */
  n: (Cell | null | undefined)[];
  cost: [number, number];
  to: [Cell | null, Cell | null];
  stamp: [number, number];
  /** 被停着的车占住的批次 */
  shut: number;
  g: number; f: number; from: Cell | null; seen: number;
}
/** 用来试探通道宽窄的小球 */
const BODY = new RAPIER.Ball(0.27);
const FLAT = { x: 0, y: 0, z: 0, w: 1 };
const DX = [1, 0, -1, 0];
const DZ = [0, 1, 0, -1];
const key = (ix: number, iz: number) => (ix + 1024) * 2048 + iz + 1024;

/**
 * 步行寻路：以目标为中心向外扩散的距离场，所有下车的警察共用。
 * 格子之间通不通由射线现场探测并缓存（地图不会变），所以不需要预先烘焙。
 */
export class Field {
  private readonly cells = new Map<number, Cell[]>();
  private count = 0;
  private live = 0;
  private stamps = 0;
  private ready = false;
  private queue: Cell[][] = [];
  private level = 0;
  private open = 0;
  private busy = false;
  private readonly at = { x: 0, y: 0, z: 0 };
  private batch = 0;
  private rays = 0;

  /** 扩散半径（米），按最远的警察调整 */
  reach = 85;

  constructor(private readonly physics: Physics) {}
  get size() { return this.count; }

  clear() { this.ready = this.busy = false; }

  /** 每个物理步调用：推进一轮扩散，完成后换上新结果 */
  tick(goal: Vector3, cars: readonly CarBox[]) {
    this.rays = RAYS;
    if (!this.busy) this.start(goal, cars);
    if (!this.busy) return;
    const w = 1 - this.live;
    const id = this.stamps;
    let left = EXPAND;
    while (this.open > 0 && left-- > 0 && this.rays > 0) {
      while (!this.queue[this.level]?.length) this.level++;
      const c = this.queue[this.level].pop()!;
      this.open--;
      if (c.cost[w] !== this.level) continue;
      if (Math.hypot(c.x - this.at.x, c.z - this.at.z) > this.reach) continue;
      const side = [0, 1, 2, 3].map((k) => this.link(c, k));
      const put = (q: Cell | null, add: number) => {
        if (!q) return;
        const cost = this.level + add + (q.shut === this.batch ? 60 : 0);
        if (q.stamp[w] === id && q.cost[w] <= cost) return;
        q.stamp[w] = id;
        q.cost[w] = cost;
        q.to[w] = c;
        (this.queue[cost] ??= []).push(q);
        this.open++;
      };
      for (let k = 0; k < 4; k++) {
        put(side[k], 5);
        const a = side[k];
        const b = side[(k + 1) % 4];
        if (!a || !b || a.shut === this.batch || b.shut === this.batch) continue;
        const d = this.link(a, (k + 1) % 4);
        if (d && d === this.link(b, k)) put(d, 7);
      }
    }
    if (this.open <= 0) { this.live = w; this.ready = true; this.busy = false; }
  }
  private start(goal: Vector3, cars: readonly CarBox[]) {
    if (this.count > 60000) { this.cells.clear(); this.count = 0; this.ready = false; }
    const c = this.locate(goal.x, goal.y, goal.z);
    if (!c) return;
    this.batch++;
    for (const q of cars) if (Math.hypot(q.vx, q.vz) < 1.5) this.block(q);
    this.stamps++;
    const w = 1 - this.live;
    this.queue = [[c]];
    this.level = 0;
    this.open = 1;
    this.at.x = goal.x; this.at.y = goal.y; this.at.z = goal.z;
    c.stamp[w] = this.stamps;
    c.cost[w] = 0;
    c.to[w] = null;
    this.busy = true;
  }
  /** 停着的车占住的格子绕着走 */
  private block(q: CarBox) {
    const s = Math.sin(q.yaw);
    const k = Math.cos(q.yaw);
    const r = q.hl + 0.4;
    for (let ix = Math.floor((q.x - r) / CELL); ix <= Math.ceil((q.x + r) / CELL); ix++) for (let iz = Math.floor((q.z - r) / CELL); iz <= Math.ceil((q.z + r) / CELL); iz++) {
      const dx = ix * CELL - q.x;
      const dz = iz * CELL - q.z;
      if (Math.abs(dx * s + dz * k) > q.hl + 0.4 || Math.abs(dx * k - dz * s) > q.hw + 0.4) continue;
      for (const c of this.cells.get(key(ix, iz)) ?? []) if (Math.abs(c.y - q.y) < 1.2) c.shut = this.batch;
    }
  }

  private make(ix: number, iz: number, y: number) {
    const k = key(ix, iz);
    let l = this.cells.get(k);
    if (!l) this.cells.set(k, (l = []));
    for (const c of l) if (Math.abs(c.y - y) < 0.9) return c;
    const c: Cell = { x: ix * CELL, y, z: iz * CELL, ix, iz, n: [undefined, undefined, undefined, undefined], cost: [0, 0], to: [null, null], stamp: [0, 0], shut: 0, g: 0, f: 0, from: null, seen: 0 };
    l.push(c);
    this.count++;
    return c;
  }
  /** 离某点最近、站得住的格子 */
  locate(x: number, y: number, z: number): Cell | null {
    let best: Cell | null = null;
    let top = Infinity;
    const cx = Math.round(x / CELL);
    const cz = Math.round(z / CELL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const px = (cx + i) * CELL;
      const pz = (cz + j) * CELL;
      const d = Math.hypot(px - x, pz - z);
      if (d >= top) continue;
      let c = this.cells.get(key(cx + i, cz + j))?.find((q) => Math.abs(q.y - y) < 1.1) ?? null;
      if (!c) {
        const g = this.floor(px, y + 1, pz);
        if (g === null || Math.abs(g - y) > 1.1 || this.wall(x, y, z, px, g, pz)) continue;
        c = this.make(cx + i, cz + j, g);
      }
      best = c;
      top = d;
    }
    return best;
  }
  private floor(x: number, y: number, z: number) {
    this.rays--;
    const t = this.physics.between(x, y, z, x, y - 3.2, z);
    return t === null ? null : y - t;
  }
  /** 中间有墙、栏杆，或者窄得过不去 */
  private wall(ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
    this.rays -= 2;
    return !!this.physics.world.castShape({ x: ax, y: ay + 0.78, z: az }, FLAT, { x: bx - ax, y: by - ay, z: bz - az }, BODY, 0, 1, true, undefined, GROUPS.ray);
  }
  private link(c: Cell, k: number): Cell | null {
    const had = c.n[k];
    if (had !== undefined) return had;
    const x = c.x + DX[k] * CELL;
    const z = c.z + DZ[k] * CELL;
    const y = this.floor(x, c.y + 1.6, z);
    let to: Cell | null = null;
    if (y !== null && y > WATER_Y - 0.6 && Math.abs(y - c.y) < 1.35) {
      let ok = true;
      if (Math.abs(y - c.y) > 0.42) {
        // 高差大：中点也在斜线上才是坡，否则是台阶或矮墙
        const m = this.floor((x + c.x) / 2, Math.max(y, c.y) + 1, (z + c.z) / 2);
        ok = m !== null && Math.abs(m - (y + c.y) / 2) < 0.28;
      }
      if (ok && !this.wall(c.x, c.y, c.z, x, y, z)) to = this.make(c.ix + DX[k], c.iz + DZ[k], y);
    }
    c.n[k] = to;
    if (to) to.n[(k + 2) % 4] = c;
    return to;
  }

  /** 从某点走到目标的下一步方向；返回剩余路程（米），走不到返回 null */
  toward(p: Vector3, out: { x: number; z: number }): number | null {
    if (!this.ready) return null;
    const w = this.live;
    const id = this.stamps - (this.busy ? 1 : 0);
    const c = this.locate(p.x, p.y, p.z);
    if (!c) return null;
    let q = c.stamp[w] === id ? c : null;
    if (!q) for (const n of c.n) if (n && n.stamp[w] === id && (!q || n.cost[w] < q.cost[w])) q = n;
    if (!q) return null;
    const left = (q.cost[w] / 5) * CELL;
    // 顺着场往前看，挑能直接走到的最远一格，走起来不会贴着格子拐弯
    let aim = q.to[w] ?? q;
    let k = 0;
    for (let n: Cell | null = aim; n && k < 9; n = n.to[w], k++) {
      if (k === 2 || k === 5 || k === 8) { if (this.wall(p.x, p.y, p.z, n.x, n.y, n.z) || Math.abs(n.y - p.y) > 2.2) break; aim = n; }
      else if (k < 2) aim = n;
    }
    out.x = aim.x - p.x;
    out.z = aim.z - p.z;
    const l = Math.hypot(out.x, out.z) || 1;
    out.x /= l;
    out.z /= l;
    return left;
  }

  private marks = 0;
  /** 到任意地点的路径（找掩体、回车上时用），limit 为最多展开的格子数 */
  path(from: Vector3, to: { x: number; y: number; z: number }, limit = 500): { x: number; y: number; z: number }[] | null {
    const a = this.locate(from.x, from.y, from.z);
    const b = this.locate(to.x, to.y, to.z);
    if (!a || !b) return null;
    if (a === b) return [{ x: to.x, y: to.y, z: to.z }];
    const id = ++this.marks;
    const heap: Cell[] = [a];
    const h = (c: Cell) => Math.hypot(c.x - b.x, c.z - b.z);
    a.g = 0; a.f = h(a); a.from = null; a.seen = id;
    const list = { push: (c: Cell) => { let i = heap.length; while (i > 0 && heap[i - 1].f < c.f) i--; heap.splice(i, 0, c); } };
    let end: Cell | null = null;
    while (heap.length && limit-- > 0) {
      const c = heap.pop()!;
      if (c === b) { end = c; break; }
      const side = [0, 1, 2, 3].map((k) => this.link(c, k));
      const put = (q: Cell | null, d: number) => {
        if (!q) return;
        const g = c.g + d + (q.shut === this.batch && q !== b ? 9 : 0);
        if (q.seen === id && q.g <= g) return;
        q.seen = id; q.g = g; q.f = g + h(q); q.from = c;
        list.push(q);
      };
      for (let k = 0; k < 4; k++) {
        put(side[k], CELL);
        const s = side[k]; const t = side[(k + 1) % 4];
        if (s && t) { const d = this.link(s, (k + 1) % 4); if (d && d === this.link(t, k)) put(d, CELL * 1.414); }
      }
    }
    if (!end) return null;
    const pts: { x: number; y: number; z: number }[] = [{ x: to.x, y: to.y, z: to.z }];
    for (let c: Cell | null = end.from; c && c !== a; c = c.from) pts.push({ x: c.x, y: c.y, z: c.z });
    pts.reverse();
    // 拉直
    const out = [];
    let p: { x: number; y: number; z: number } = from;
    for (let i = 0; i < pts.length;) {
      let k = i;
      for (let j = Math.min(pts.length - 1, i + 10); j > i; j--) if (!this.wall(p.x, p.y, p.z, pts[j].x, pts[j].y, pts[j].z) && Math.abs(pts[j].y - p.y) < 1.6) { k = j; break; }
      out.push((p = pts[k]));
      i = k + 1;
    }
    return out;
  }
  /** 附近随便挑一个走得到的地方 */
  random(from: Vector3, steps: number, rand: () => number) {
    let c = this.locate(from.x, from.y, from.z);
    if (!c) return null;
    let k = Math.floor(rand() * 4);
    for (let i = 0; i < steps; i++) {
      if (rand() < 0.14) k = Math.floor(rand() * 4);
      let n = this.link(c, k);
      for (let t = 0; !n && t < 3; t++) { k = (k + 1 + Math.floor(rand() * 2)) % 4; n = this.link(c, k); }
      if (!n) break;
      c = n;
    }
    return { x: c.x, y: c.y, z: c.z };
  }
}
