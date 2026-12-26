import { Color, Quaternion, Vector3 } from 'three';
import { end, type LaneGraph, type Link, type Pose } from '../ai/LaneGraph';
import { yawQuat } from '../core/geo';
import { approach, clamp, makeRng, pick, wrapAngle } from '../core/math';
import { type Physics, RAPIER, STEP_DT } from '../core/physics';
import { type Body, type Box2, carBody, overlaps } from '../game/carBody';
import type { Fleet, FleetItem } from '../game/Fleet';
import type { VehicleSpec } from '../vehicle/specs';
import { type VariantId, VARIANTS } from '../vehicle/variants';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';

export interface TrafficCar extends FleetItem {
  id: number;
  spec: VehicleSpec;
  body: Body;
  link: Link;
  s: number;
  v: number;
  /** 后续路段 */
  plan: Link[];
  /** drive 沿车道行驶；free 被撞后由物理接管 */
  mode: 'drive' | 'free';
  /** 被撞坏，不会再开走 */
  wrecked: boolean;
  still: number;
  /** 前方障碍物距离（低频更新） */
  block: number;
  /** 等得不耐烦 */
  wait: number;
  shift: number;
  err: { x: number; y: number; z: number; yaw: number };
  held: { node: number; link: Link } | null;
  prevPos: Vector3; prevRot: Quaternion; nowPos: Vector3; nowRot: Quaternion;
}
const MIX: VariantId[] = ['sedan', 'sedan', 'sedan', 'wagon', 'wagon', 'hatch', 'hatch', 'suv', 'suv', 'suv', 'van', 'van', 'taxi', 'taxi', 'pickup', 'truck', 'muscle', 'coupe', 'sport'];
const DENSITY: Record<string, number> = { highway: 1, avenue: 1, street: 0.75, country: 0.5, lane: 0.35, village: 0.3, mountain: 0.3, dirt: 0.05, ramp: 0 };
const ACC = 2.4;
const DEC = 4.2;
const _pose: Pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
const _e = new Quaternion();
const X = new Vector3(1, 0, 0);

/**
 * 普通车流。平时沿车道图运动（只占一个运动学刚体），
 * 即将被撞到时换成动力学刚体，之后完全由物理决定。
 */
export class Traffic {
  readonly cars: TrafficCar[] = [];
  /** 目标数量 */
  target = 24;
  /** 车流中巡逻警车的目标数量 */
  patrols = 1;
  /** 被某辆车撞到；by 为玩家或警车 */
  onHit: (car: TrafficCar, by: VehiclePhysics | null, speed: number) => void = () => undefined;
  private readonly rng = makeRng(20260101);
  private readonly holds = new Map<number, Map<TrafficCar, Link>>();
  /** 在路口排队的车 */
  private readonly queue = new Map<number, Map<TrafficCar, Link>>();
  private readonly conflicts = new Map<number, Set<number>>();
  private ids = 0;
  private tick = 0;
  private spawnTimer = 0;

  constructor(private readonly physics: Physics, private readonly graph: LaneGraph) {}

  // ───────── 生成与回收 ─────────
  private create(variant: VariantId, link: Link, s: number): TrafficCar {
    const spec = VARIANTS[variant];
    this.graph.at(link, s, _pose);
    const pos = new Vector3(_pose.x, _pose.y, _pose.z);
    const rot = new Quaternion().copy(yawQuat(_pose.yaw) as Quaternion);
    const c: TrafficCar = {
      id: this.ids++, variant, spec, color: new Color(pick(this.rng, spec.colors)), body: carBody(this.physics, spec, _pose, true), link, s, v: Math.min(this.graph.speedAt(link, s) * 0.8, Math.sqrt(4 * Math.max(0, link.length - s - 9))), plan: [],
      mode: 'drive', wrecked: false, still: 0, block: Infinity, wait: 0, shift: 0, err: { x: 0, y: 0, z: 0, yaw: 0 }, held: null,
      pos, rot, prevPos: pos.clone(), prevRot: rot.clone(), nowPos: pos.clone(), nowRot: rot.clone(), spin: 0,
    };
    if (variant === 'patrol') c.beacon = 0;
    this.extend(c);
    this.cars.push(c);
    return c;
  }
  remove(c: TrafficCar) {
    this.release(c);
    this.physics.world.removeRigidBody(c.body);
    this.cars.splice(this.cars.indexOf(c), 1);
  }
  clear() { while (this.cars.length) this.remove(this.cars[0]); }
  /** 把某点附近腾空（出发、复位、设路障时用） */
  clearAround(x: number, z: number, r: number) {
    for (const c of [...this.cars]) if (Math.hypot(c.nowPos.x - x, c.nowPos.z - z) < r) this.remove(c);
  }

  private populate(near: Vector3, visible: (p: Vector3) => boolean, first: boolean) {
    for (const c of [...this.cars]) {
      const d = c.nowPos.distanceTo(near);
      if (d > 285 || c.nowPos.y < -5 || ((c.mode === 'free' || c.wait > 14) && d > 90 && !visible(c.nowPos))) this.remove(c);
    }
    const patrols = this.cars.filter((c) => c.variant === 'patrol').length;
    const n = first ? this.target : 2;
    const p = new Vector3();
    for (let k = 0; k < n && this.cars.length < this.target; k++) {
      for (const q of this.graph.sample(near.x, near.z, first ? 28 : 120, first ? 230 : 250, 5, this.rng)) {
        const road = q.link.road!;
        if (this.rng() > DENSITY[road.kind] || q.link === this.closed) continue;
        p.set(q.x, q.y, q.z);
        if (!first && p.distanceTo(near) < 205 && visible(p)) continue;
        if (this.cars.some((c) => c.nowPos.distanceToSquared(p) < (c.link === q.link ? 42 * 42 : 16 * 16)) || this.occupied(p)) continue;
        const patrol = patrols + k < this.patrols && road.kind !== 'dirt';
        let kind = patrol ? 'patrol' as const : pick(this.rng, MIX);
        if ((road.kind === 'lane' || road.kind === 'village') && kind === 'truck') kind = 'van';
        this.create(kind, q.link, q.s);
        break;
      }
    }
  }
  /** 暂时不让车流进入的车道（选车时玩家的车停在那里） */
  closed: Link | null = null;
  /** 该位置附近是否已有其他车（玩家、警车） */
  occupied: (p: Vector3) => boolean = () => false;

  // ───────── 路线 ─────────
  private extend(c: TrafficCar) {
    while (c.plan.length < 3) {
      const from = c.plan[c.plan.length - 1] ?? c.link;
      if (!from.next.length) return;
      const options = from.next.map((i) => this.graph.links[i]);
      const w = options.map((l) => {
        const to = l.kind === 'turn' && l.next.length ? this.graph.links[l.next[0]] : l;
        const k = to.road?.kind ?? 'street';
        const straight = l.turn === 'straight' ? 2.2 : 1;
        const same = l.lane === from.lane ? 2.5 : 1;
        if (this.closed && (l === this.closed || l.next[0] === this.closed.id)) return 1e-6;
        return straight * same * (k === 'ramp' ? 0.3 : 0.15 + (DENSITY[k] ?? 0.4)) * (c.variant === 'truck' && (k === 'lane' || k === 'dirt') ? 0.05 : 1);
      });
      let r = this.rng() * w.reduce((a, b) => a + b, 0);
      let k = 0;
      while (k < options.length - 1 && (r -= w[k]) > 0) k++;
      c.plan.push(options[k]);
    }
  }
  private clash(a: Link, b: Link) {
    if (a === b) return false;
    let set = this.conflicts.get(a.id);
    if (!set) {
      set = new Set();
      const p = this.graph.links;
      for (const o of p) {
        if (o.node !== a.node || o.kind !== 'turn' || o === a) continue;
        // 同一车道出发的不算冲突，由跟车处理
        if (Math.hypot(o.x[0] - a.x[0], o.z[0] - a.z[0]) < 1) continue;
const box = (l: Link, i: number) => ({ x: l.x[i], z: l.z[i], yaw: l.yaw[i], hw: 1.02, hl: 2.7 });
        outer: for (let i = 0; i < a.x.length; i += 2) for (let j = 0; j < o.x.length; j += 2) {
          if ((a.x[i] - o.x[j]) ** 2 + (a.z[i] - o.z[j]) ** 2 < 36 && overlaps(box(a, i), box(o, j), 0.3)) { set.add(o.id); break outer; }
        }
      }
      this.conflicts.set(a.id, set);
    }
    return set.has(b.id);
  }
  private reserve(c: TrafficCar, turn: Link) {
    if (turn.node < 0) return true;
    if (c.held?.link === turn) return true;
    let h = this.holds.get(turn.node);
    if (!h) this.holds.set(turn.node, (h = new Map()));
    let q = this.queue.get(turn.node);
    if (!q) this.queue.set(turn.node, (q = new Map()));
    let ok = true;
    for (const [o, l] of h) if (o !== c && this.clash(turn, l)) ok = false;
    // 等得久的先走，免得小路上的车永远插不进主路
    for (const [o, l] of q) if (o !== c && o.wait > 5 && o.wait > c.wait && this.clash(turn, l)) ok = false;
    if (!ok) { q.set(c, turn); return false; }
    this.release(c);
    h.set(c, turn);
    c.held = { node: turn.node, link: turn };
    return true;
  }
  private release(c: TrafficCar) {
    if (c.held) this.holds.get(c.held.node)?.delete(c);
    for (const q of this.queue.values()) q.delete(c);
    c.held = null;
  }

  // ───────── 推进 ─────────
  /**
   * 物理步之前调用。
   * movers：玩家与警车；sirens：正在鸣笛或狂飙、需要避让的车
   */
  pre(movers: VehiclePhysics[], sirens: Vector3[]) {
    this.tick++;
    const on = new Map<number, TrafficCar[]>();
    for (const c of this.cars) if (c.mode === 'drive') { let l = on.get(c.link.id); if (!l) on.set(c.link.id, (l = [])); l.push(c); }
    for (const c of [...this.cars]) {
      if (c.mode === 'free') { this.settle(c); continue; }
      if ((this.tick + c.id) % 5 === 0) this.look(c, movers, sirens);
      this.move(c, on);
    }
    this.collide(movers);
  }

  private move(c: TrafficCar, on: Map<number, TrafficCar[]>) {
    const dt = STEP_DT;
    if (c.stop) {
      c.stop = Math.max(0, c.stop - dt);
      c.v = Math.max(0, c.v - 14 * dt);
      c.s = Math.min(c.link.length, c.s + c.v * dt);
      c.brake = true;
      this.pose(c);
      return;
    }
    const g = this.graph;
    const half = c.spec.length / 2;
    let gap = c.block;
    let lead = 0;
    const near = (o: TrafficCar, d: number) => { const e = d - half - o.spec.length / 2; if (e < gap) { gap = e; lead = o.v; } };
    // 跟车：沿自己的路线向前找
    let dist = -c.s;
    const range = 14 + c.v * 2.4;
    const chain = [c.link, ...c.plan];
    for (const l of chain) {
      for (const o of on.get(l.id) ?? []) if (o !== c && dist + o.s > (l === c.link ? 0.01 : -1)) near(o, dist + o.s);
      // 并入同一车道的其他连接线
      if (l.kind === 'turn') {
        const { merge, split } = this.around(l);
        const mine = dist + l.length;
        const yieldTo = (o: TrafficCar, theirs: number) => { if (o !== c && (theirs < mine || (theirs === mine && o.id < c.id))) near(o, mine - theirs); };
        for (const m of merge) {
          for (const o of on.get(m.id) ?? []) yieldTo(o, m.length - o.s);
          // 高速汇入：还没进连接线、但马上要并过来的车（路口由占位规则处理）
          if (l.node < 0) for (const src of m.from) for (const o of on.get(src) ?? []) if (o.plan[0]?.id === m.id && o.link.length - o.s < 30) yieldTo(o, o.link.length - o.s + m.length);
        }
        // 同一车道分流出去、车身还没让开的车
        for (const q of split) for (const o of on.get(q.id) ?? []) if (o !== c && o.s < q.clear + o.spec.length / 2 && dist + o.s > 0.01) near(o, dist + o.s);
      }
      dist += l.length;
      if (dist > range) break;
    }
    // 路口：先占位再通过
    let stop = Infinity;
    const next = c.plan[0];
    if (c.link.kind === 'lane' && next?.kind === 'turn' && next.node >= 0) {
      const left = c.link.length - c.s;
      if (left < 5 + (c.v * c.v) / (2 * 2.4)) {
        const exit = this.graph.links[next.next[0]];
        const jam = (on.get(exit.id) ?? []).some((o) => o.s < 9 && o.v < 1.5);
        if (jam || !this.reserve(c, next)) stop = left - half * 0.4;
      }
    }
    const limit = Math.min(g.speedAt(c.link, c.s), g.speedAt(c.link, c.s + 4)) * (c.want ?? 1);
    // IDM 跟车模型
    const v = c.v;
    let a = ACC * (1 - (v / Math.max(1, limit)) ** 4);
    const brake = (d: number, u: number) => {
      const s = 2.4 + Math.max(0, v * 1.15 + (v * (v - u)) / (2 * Math.sqrt(ACC * DEC)));
      return ACC * (s / Math.max(0.25, d)) ** 2;
    };
    if (gap < range) a -= brake(gap, lead);
    if (stop < 60) a -= brake(stop + 1.6, 0);
    c.v = Math.max(0, v + clamp(a, -9.5, ACC) * dt);
    if (gap < 0.8 || stop < 0.2) c.v = Math.max(0, Math.min(c.v, v - 9 * dt));
    c.wait = c.v < 0.5 ? c.wait + dt : 0;
    c.brake = a < -1.2 || c.v < 0.4;
    c.s += c.v * dt;
    c.spin = (c.spin ?? 0) + (c.v / c.spec.wheelR) * dt;
    while (c.s > c.link.length && c.plan.length) {
      c.s -= c.link.length;
      const next = c.plan.shift()!;
      c.link = next.kind === 'turn' && next.node < 0 && next.lane !== c.link.lane ? this.change(c, next) : next;
    }
    if (c.held && c.link.kind === 'lane' && c.link.id === c.held.link.next[0] && c.s > half + 3) this.release(c);
    this.extend(c);
    this.pose(c);
  }
  /** 高速变道：旁边有车就留在原车道 */
  private change(c: TrafficCar, to: Link) {
    c.fromLane = c.link.lane;
    const p = c.nowPos;
    const busy = this.cars.some((o) => o !== c && o.nowPos.distanceToSquared(p) < 20 * 20 && Math.abs(o.nowPos.y - p.y) < 3 && (o.link.lane === to.lane || (o.link.kind === 'turn' && o.fromLane === to.lane)));
    if (!busy) return to;
    const stay = c.link.next.map((i) => this.graph.links[i]).find((l) => l.lane === c.link.lane && l.road === c.link.road);
    if (!stay) return to;
    c.plan = [];
    return stay;
  }

  private readonly aroundOf = new Map<number, { merge: { id: number; length: number; from: number[] }[]; split: { id: number; clear: number }[] }>();
  /** 与某条连接线汇合、分叉的其他连接线 */
  private around(l: Link) {
    let r = this.aroundOf.get(l.id);
    if (!r) {
      r = { merge: [], split: [] };
      for (const o of this.graph.links) {
        if (o === l || o.kind !== 'turn') continue;
        const same = Math.hypot(o.x[0] - l.x[0], o.z[0] - l.z[0]) < 1;
        if (same) {
          let k = 0;
          while (k < o.x.length - 1 && k < l.x.length - 1 && Math.hypot(o.x[k] - l.x[k], o.z[k] - l.z[k]) < 2.8) k++;
          r.split.push({ id: o.id, clear: k * o.step + 1.6 });
        } else if (o.next[0] === l.next[0]) r.merge.push({ id: o.id, length: o.length, from: this.graph.links.filter((q) => q.next.includes(o.id)).map((q) => q.id) });
      }
      this.aroundOf.set(l.id, r);
    }
    return r;
  }

  private pose(c: TrafficCar) {
    const p = this.graph.at(c.link, c.s, _pose);
    const k = 1 - STEP_DT * 1.6;
    c.err.x *= k; c.err.y *= k; c.err.z *= k; c.err.yaw *= k;
    c.prevPos.copy(c.nowPos);
    c.prevRot.copy(c.nowRot);
    // 避让时向右靠
    c.nowPos.set(p.x - Math.cos(p.yaw) * c.shift + c.err.x, p.y + 0.01 + c.err.y, p.z + Math.sin(p.yaw) * c.shift + c.err.z);
    c.nowRot.copy(yawQuat(p.yaw + c.err.yaw) as Quaternion).multiply(_e.setFromAxisAngle(X, -p.pitch));
    c.body.setNextKinematicTranslation(c.nowPos);
    c.body.setNextKinematicRotation(c.nowRot);
  }

  /** 低频感知：路线上的障碍、身后的警笛 */
  private look(c: TrafficCar, movers: VehiclePhysics[], sirens: Vector3[]) {
    c.block = Infinity;
    const reach = 10 + c.v * 2;
    const hits: { x: number; y: number; z: number; r: number }[] = [];
    const add = (x: number, y: number, z: number, r: number) => { if (Math.abs(y - c.nowPos.y) < 4 && (x - c.nowPos.x) ** 2 + (z - c.nowPos.z) ** 2 < (reach + 6) ** 2) hits.push({ x, y, z, r }); };
    for (const m of movers) for (const k of [-0.32, 0.32]) add(m.pos.x + m.fwd.x * m.spec.length * k, m.pos.y, m.pos.z + m.fwd.z * m.spec.length * k, m.spec.width / 2);
    for (const o of this.cars) if (o.mode === 'free') add(o.nowPos.x, o.nowPos.y, o.nowPos.z, o.spec.width * 0.75);
    for (const o of this.obstacles) add(o.x, o.y, o.z, o.r);
    for (const o of this.people) add(o.pos.x, o.pos.y, o.pos.z, 0.35);
    if (hits.length) {
      let l = c.link;
      let s = c.s + 2;
      let k = 0;
      for (let d = 2; d < reach && c.block === Infinity; d += 2) {
        const p = this.graph.at(l, s, _pose);
        for (const h of hits) {
          const ahead = (h.x - c.nowPos.x) * Math.sin(p.yaw) + (h.z - c.nowPos.z) * Math.cos(p.yaw);
          if (ahead > 0 && Math.hypot(h.x - p.x, h.z - p.z) < h.r + c.spec.width / 2 + 0.25) { c.block = Math.max(0.1, d - c.spec.length / 2 - h.r - 0.4); break; }
        }
        s += 2;
        while (s > l.length && k < c.plan.length) { s -= l.length; l = c.plan[k++]; }
      }
    }
    // 听到警笛：减速并向右让
    const kind = c.link.road?.kind;
    const wide = kind === 'avenue' || kind === 'highway' || kind === 'country';
    let yieldTo = false;
    const p = this.graph.at(c.link, c.s, _pose);
    for (const q of sirens) {
      const dx = q.x - c.nowPos.x;
      const dz = q.z - c.nowPos.z;
      if (Math.hypot(dx, dz) < 55 && Math.abs(q.y - c.nowPos.y) < 5 && dx * Math.sin(p.yaw) + dz * Math.cos(p.yaw) < 8) yieldTo = true;
    }
    c.want = yieldTo ? 0.45 : 1;
    c.shift = approach(c.shift, yieldTo && wide && c.link.kind === 'lane' ? 0.9 : 0, 0.09);
  }
  /** 路障等静态障碍 */
  obstacles: { x: number; y: number; z: number; r: number }[] = [];
  /** 路上的行人，车会停下来让 */
  people: readonly { pos: Vector3 }[] = [];

  // ───────── 碰撞切换 ─────────
  private box(c: TrafficCar): Box2 { return { x: c.nowPos.x, z: c.nowPos.z, yaw: yawOf(c.nowRot), hw: c.spec.width / 2, hl: c.spec.length / 2 }; }
  private collide(movers: VehiclePhysics[]) {
    for (const c of this.cars) {
      if (c.mode !== 'drive') continue;
      let box: Box2 | null = null;
      for (const m of movers) {
        const dx = m.pos.x - c.nowPos.x;
        const dz = m.pos.z - c.nowPos.z;
        if (dx * dx + dz * dz > 144 || Math.abs(m.pos.y - c.nowPos.y) > 3) continue;
        box ??= this.box(c);
        const t = STEP_DT * 2;
        const yaw = Math.atan2(m.fwd.x, m.fwd.z);
        const a = { x: m.pos.x + m.vel.x * t, z: m.pos.z + m.vel.z * t, yaw, hw: m.spec.width / 2, hl: m.spec.length / 2 };
        const b = { ...box, x: box.x + Math.sin(box.yaw) * c.v * t, z: box.z + Math.cos(box.yaw) * c.v * t };
        if (!overlaps(a, b, 0.04) && !overlaps({ ...a, x: m.pos.x, z: m.pos.z }, box, 0.04)) continue;
        const rel = Math.hypot(m.vel.x - Math.sin(box.yaw) * c.v, m.vel.z - Math.cos(box.yaw) * c.v);
        this.free(c, rel);
        this.onHit(c, m, rel);
        break;
      }
      if (c.mode !== 'drive') continue;
      for (const o of this.cars) {
        if (o.mode !== 'free' || o.still > 0.2) continue;
        if (o.nowPos.distanceToSquared(c.nowPos) > 100 || !overlaps(this.box(o), (box ??= this.box(c)), 0.25)) continue;
        this.free(c, 4);
        break;
      }
    }
  }
  /** 被爆炸掀到：交给物理，不再开走 */
  blast(c: TrafficCar) { if (c.mode === 'drive') this.free(c, 20); c.wrecked = true; }
  private free(c: TrafficCar, speed: number) {
    this.release(c);
    c.mode = 'free';
    c.still = 0;
    c.wrecked ||= speed > 9;
    c.brake = true;
    const yaw = yawOf(c.nowRot);
    c.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    c.body.setLinvel({ x: Math.sin(yaw) * c.v, y: 0, z: Math.cos(yaw) * c.v }, true);
    c.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }
  /** 被撞后的车：停稳且没坏、还在车道上，司机会缓过来继续开 */
  private settle(c: TrafficCar) {
    const v = c.body.linvel();
    const sp = Math.hypot(v.x, v.y, v.z);
    c.v = 0;
    c.still = sp < 0.3 ? c.still + STEP_DT : 0;
    c.brake = c.wrecked ? Math.floor(this.tick / 24) % 2 === 0 : true;
    if (c.wrecked || c.still < 2.2 || (this.tick + c.id) % 20) return;
    const up = new Vector3(0, 1, 0).applyQuaternion(c.nowRot).y;
    const yaw = yawOf(c.nowRot);
    const spot = this.graph.locate(c.nowPos.x, c.nowPos.z, c.nowPos.y, yaw);
    if (up < 0.97 || !spot || spot.dist > 2.2) { if (c.still > 9) c.wrecked = true; return; }
    const p = this.graph.at(spot.link, spot.s, _pose);
    if (Math.abs(wrapAngle(p.yaw - yaw)) > 0.6) { if (c.still > 9) c.wrecked = true; return; }
    c.link = spot.link;
    c.s = spot.s;
    c.plan = [];
    c.shift = 0;
    this.extend(c);
    c.err = { x: c.nowPos.x - p.x, y: c.nowPos.y - p.y - 0.01, z: c.nowPos.z - p.z, yaw: wrapAngle(yaw - p.yaw) };
    c.mode = 'drive';
    c.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
  }
  /** 物理步之后调用 */
  post() {
    for (const c of this.cars) {
      if (c.mode !== 'free') continue;
      const t = c.body.translation();
      const q = c.body.rotation();
      c.prevPos.copy(c.nowPos);
      c.prevRot.copy(c.nowRot);
      c.nowPos.set(t.x, t.y, t.z);
      c.nowRot.set(q.x, q.y, q.z, q.w);
    }
  }

  /** 每帧：补充和回收车辆 */
  update(dt: number, near: Vector3, visible: (p: Vector3) => boolean) {
    this.spawnTimer -= dt;
    if (this.spawnTimer > 0) return;
    this.spawnTimer = 0.35;
    this.populate(near, visible, false);
  }
  /** 换地点后重新铺满 */
  refill(near: Vector3) { this.clear(); this.populate(near, () => false, true); }

  draw(fleet: Fleet, alpha: number) {
    for (const c of this.cars) {
      c.pos.lerpVectors(c.prevPos, c.nowPos, alpha);
      c.rot.slerpQuaternions(c.prevRot, c.nowRot, alpha);
      fleet.add(c);
    }
  }
}
export interface TrafficCar { want?: number; fromLane?: number; /** 被人拦住，剩余秒数 */ stop?: number }

const _f = new Vector3();
export function yawOf(q: Quaternion) { _f.set(0, 0, 1).applyQuaternion(q); return Math.atan2(_f.x, _f.z); }
export { end };
