import type { Vector3 } from 'three';
import type { Obstacle } from '../ai/Driver';
import { clamp, wrapAngle } from '../core/math';
import { type Physics, STEP_DT } from '../core/physics';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';
import { Course } from './Course';
import { type Entry, Racer } from './Racer';

export interface Runner {
  name: string;
  me: boolean;
  racer: Racer | null;
  /** 在赛道参考线上的下标、离它多远 */
  i: number; off: number;
  /** 从起跑线算起跑了多远 */
  s: number;
  lap: number;
  /** 本圈开始的时刻、最快圈 */
  lapAt: number; best: number;
  /** 冲线时间，0 为还没到 */
  time: number;
  place: number;
  entry: Entry | null;
}
export interface RaceEvents {
  count(n: number): void;
  lap(lap: number, time: number, best: boolean): void;
  passed(place: number, up: boolean, name: string): void;
  /** 有对手冲线 */
  home(r: Runner): void;
  finish(place: number): void;
}
/** 倒数几秒 */
export const COUNT = 3.6;
/** 离中线这么远算离开赛道 */
export const LOST = 34;

/** 一场比赛：发车、名次、圈数、冲线。不涉及画面，测试里也能跑 */
export class Race {
  readonly runners: Runner[] = [];
  readonly me: Runner;
  readonly order: Runner[] = [];
  /** 发车后的时间，倒数时为负 */
  time = -COUNT;
  over = false;
  /** 往回开了多久、离开赛道多久 */
  wrong = 0;
  strayed = 0;
  /** 对手让不让着玩家：0 完全不让 */
  ease = 1;
  private counted = 4;
  private settle = 0;
  /** 一个人跑：发车位靠近路中间，不贴着路边停的车 */
  private readonly alone: boolean;

  constructor(readonly physics: Physics, readonly course: Course, readonly car: VehiclePhysics, field: Entry[], slot: number, private readonly on: RaceEvents, readonly rand: () => number = Math.random) {
    course.prepare();
    this.alone = !field.length;
    const make = (me: boolean, racer: Racer | null, entry: Entry | null, k: number): Runner => {
      const p = this.slot(k);
      const { i } = course.locate(p.x, p.z, -1);
      return { name: entry?.name ?? '', me, racer, entry, i, off: 0, s: course.from(i), lap: 1, lapAt: 0, best: 0, time: 0, place: k + 1 };
    };
    this.me = make(true, null, null, slot);
    let k = 0;
    for (const e of field) {
      if (k === slot) k++;
      this.runners.push(make(false, new Racer(physics, e, k, course, this.ground(this.slot(k)), car.spec.stock ?? car.spec, rand), e, k));
      k++;
    }
    this.runners.push(this.me);
    this.order.push(...this.runners);
    this.rank();
  }
  /** 发车格离起跑线多远 */
  static back(k: number) { return 5 + k * 6.5; }
  /** 第 k 个发车格 */
  slot(k: number) {
    const { course } = this;
    const s = course.start - Race.back(k);
    const p = course.spot(s, 0);
    const i = course.locate(p.x, p.z, -1).i;
    const o = clamp(k % 2 ? Math.min(3, course.hi[i] - 0.2) : -Math.min(3, -course.lo[i] - 0.2), -3, 3) * (this.alone ? 0.35 : 1);
    return course.spot(s, o);
  }
  private ground<T extends { x: number; y: number; z: number }>(p: T) { p.y = this.physics.groundY(p.x, p.y + 2.5, p.z) ?? p.y; return p; }

  get going() { return this.time >= 0; }
  get lapNow() { return clamp(this.me.lap, 1, Math.max(1, this.course.track.laps)); }
  /** 离终点还有多远 */
  get left() { return Math.max(0, this.course.total - this.me.s); }

  /** 物理步之前。obstacles：车流、警车、路障等 */
  pre(obstacles: readonly Obstacle[]) {
    this.time += STEP_DT;
    if (this.time < 0) {
      const n = Math.ceil(-this.time);
      if (n < this.counted && n <= 3) { this.counted = n; this.on.count(n); }
    } else if (this.counted > 0) { this.counted = 0; this.on.count(0); }
    const all: Obstacle[] = [...obstacles];
    for (const r of this.runners) { const c = r.racer?.car ?? this.car; all.push({ x: c.pos.x, y: c.pos.y, z: c.pos.z, r: c.spec.width / 2 - 0.05, vx: c.vel.x, vz: c.vel.z }); }
    for (const r of this.runners) if (r.racer) r.racer.drive(this.going, this.me.time ? 0 : r.s - this.me.s, r.i, r.off, all, this.ease);
  }
  /** 物理步之后。seen：玩家看不看得见某处；返回撞击 */
  post(seen: (p: Vector3) => boolean, hit?: (r: Racer, k: number) => void) {
    for (const r of this.runners) {
      if (r.racer) {
        const k = r.racer.post();
        if (k > 2.5) hit?.(r.racer, k);
        if (this.going && r.racer.stranded(seen(r.racer.car.pos))) this.rescue(r);
      }
      this.track(r);
    }
    if ((this.settle -= STEP_DT) <= 0) { this.settle = 0.1; this.rank(); }
    this.heading();
  }
  private rescue(r: Runner) {
    const { course } = this;
    // 前面有人时退后一点再放
    let s = course.start + r.s;
    for (let k = 0; k < 6; k++) {
      const p = course.spot(s, course.line[course.at(r.i)]);
      if (this.runners.every((q) => { const c = q.racer?.car ?? this.car; return q === r || Math.hypot(c.pos.x - p.x, c.pos.z - p.z) > 9; })) break;
      s -= 10;
    }
    const p = this.ground(course.spot(s, course.line[course.at(r.i)]));
    r.racer!.rescue(p, p.y);
  }
  /** 玩家回到赛道：放在自己跑到的地方 */
  back() { const { course, me } = this; return this.ground(course.spot(course.start + me.s, 0)); }

  private track(r: Runner) {
    if (!this.going) return;
    const { course } = this;
    const c = r.racer?.car ?? this.car;
    const h = course.locate(c.pos.x, c.pos.z, r.i);
    r.off = h.off;
    if (h.off > LOST || h.i === r.i) return;
    let d = course.d[h.i] - course.d[r.i];
    if (course.closed) { if (d > course.length / 2) d -= course.length; else if (d < -course.length / 2) d += course.length; }
    r.i = h.i;
    r.s += d;
    if (r.time) return;
    if (course.closed) {
      const lap = Math.floor(r.s / course.length) + 1;
      if (lap > r.lap) {
        const t = this.time - r.lapAt;
        const best = !r.best || t < r.best;
        if (best) r.best = t;
        r.lapAt = this.time;
        r.lap = lap;
        if (r.me && lap <= course.track.laps) this.on.lap(lap, t, best);
      }
    }
    if (r.s >= course.total) {
      r.time = this.time;
      this.rank();
      if (r.me) { this.over = true; this.on.finish(r.place); } else { r.racer!.home = true; this.on.home(r); }
    }
  }
  /** 已冲线的按时间排，其余按里程 */
  private rank() {
    const was = this.me.place;
    this.order.sort((a, b) => (a.time && b.time ? a.time - b.time : a.time ? -1 : b.time ? 1 : b.s - a.s));
    this.order.forEach((r, k) => { r.place = k + 1; });
    if (this.time > 2 && !this.me.time && was !== this.me.place) {
      const up = this.me.place < was;
      const other = this.order[this.me.place - 1 + (up ? 1 : -1)];
      if (other) this.on.passed(this.me.place, up, other.name);
    }
  }
  private heading() {
    const { car, course, me } = this;
    const v = car.vel.length();
    const yaw = Math.atan2(course.nz[me.i], -course.nx[me.i]);
    const back = v > 5 && Math.abs(wrapAngle(Math.atan2(car.vel.x, car.vel.z) - yaw)) > 2.1 && me.off < 20;
    this.wrong = back ? this.wrong + STEP_DT : 0;
    this.strayed = this.going && me.off > LOST ? this.strayed + STEP_DT : 0;
  }
  /** 收尾：没到的按剩余路程估算时间 */
  results() {
    return this.order.map((r) => {
      const pace = Math.max(12, (r.s / Math.max(1, this.time)) || 12);
      return { name: r.name, me: r.me, entry: r.entry, place: r.place, time: r.time || (r.me ? 0 : this.time + Math.max(0, this.course.total - r.s) / pace), done: !!r.time };
    });
  }
  /** 小地图上的点 */
  dots() { return this.runners.filter((r) => !r.me).map((r) => ({ x: r.racer!.car.pos.x, z: r.racer!.car.pos.z })); }
  dispose() { for (const r of this.runners) r.racer?.dispose(); this.runners.length = 0; }
}
