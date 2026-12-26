import { COND } from '../core/conditions';
import { Color, Quaternion, Vector3 } from 'three';
import type { LaneGraph, Spot } from '../ai/LaneGraph';
import { Driver, type Obstacle, Path } from '../ai/Driver';
import { clamp, lerp, smoothstep } from '../core/math';
import { GROUPS, type Physics, RAPIER, STEP_DT } from '../core/physics';
import type { FleetItem, WheelPose } from '../game/Fleet';
import { type VariantId, VARIANTS } from '../vehicle/variants';
import { VehiclePhysics } from '../vehicle/VehiclePhysics';
import { riverMask, WATER_Y } from '../world/layout';
import { type Response, TOUGH } from './response';
import { crewOf } from './crew';
import type { Suspect } from './suspect';
import type { Trail } from './Trail';
import type { Wanted } from './Wanted';

/** empty：车上的人都没了，警灯还闪着，可以偷 */
export type Role = 'chase' | 'hold' | 'leave' | 'dead' | 'empty';
export interface Scene {
  physics: Physics;
  graph: LaneGraph;
  player: Suspect;
  wanted: Wanted;
  trail: Trail;
  resp: Response;
  /** 玩家所在车道（低频更新），追捕时才有 */
  spots: Spot[];
  lane: Spot | null;
  obstacles: Obstacle[];
  rand: () => number;
}
const _a = new Vector3();
const _ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });

/** 两点之间有没有被建筑、地形挡住 */
export function clear(p: Physics, ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
  const dx = bx - ax; const dy = by - ay; const dz = bz - az;
  const d = Math.hypot(dx, dy, dz);
  if (d < 0.1) return true;
  _ray.origin = { x: ax, y: ay, z: az };
  _ray.dir = { x: dx / d, y: dy / d, z: dz / d };
  return !p.world.castRay(_ray, d, true, undefined, GROUPS.ray);
}

export class PoliceUnit {
  readonly car: VehiclePhysics;
  readonly driver: Driver;
  readonly item: FleetItem;
  role: Role = 'chase';
  hp: number;
  readonly max: number;
  /** 能看见玩家 */
  sees = false;
  /** 正在直接追击（而不是沿路赶来） */
  direct = false;
  /** 在玩家前方同向慢行，等玩家追上来 */
  private rolling = false;
  rank = 0;
  dist = 999;
  far = 0;
  age = 0;
  siren = true;
  holdTime = 0;
  private timer: number;
  private reroute = 0;
  private cool = 0;
  private wander: { x: number; z: number } | null = null;
  private readonly side: 1 | -1;
  /** 最近一次被玩家撞的冷却 */
  blame = 0;
  /** 车上还有几个人；out 表示人已经下来，车停在原地等 */
  crew: number;
  out = false;
  private still = 0;

  constructor(physics: Physics, readonly variant: VariantId, readonly id: number, p: { x: number; y: number; z: number; yaw: number }, speed = 0) {
    const spec = VARIANTS[variant];
    this.car = new VehiclePhysics(physics, spec);
    this.car.place(p.x, p.y + 0.05, p.z, p.yaw);
    if (speed) this.car.launch(speed);
    this.driver = new Driver(this.car);
    this.hp = this.max = TOUGH[variant] ?? 30;
    this.crew = crewOf(variant);
    this.side = id % 2 ? 1 : -1;
    this.timer = (id % 6) / 60;
    this.item = {
      variant, dents: this.car.damage.dents, pos: this.car.pos.clone(), rot: this.car.rot.clone(), color: new Color(spec.colors[0]), beacon: 0.01 + (id * 0.37) % 1,
      wheels: this.car.wheels.map((): WheelPose => ({ y: spec.wheelR, steer: 0, spin: 0, flat: false })),
    };
  }
  get active() { return this.role === 'chase' || this.role === 'hold'; }
  /** 已经停下来，而且没法再靠近了 */
  get arrived() { return this.still > 1 && (this.driver.remaining < 14 || this.direct || this.driver.jams > 0 || this.still > 4); }
  /** 第 i 个人下车的位置：先左前（驾驶位），再右前、左后、右后 */
  door(i: number) {
    const { car } = this;
    const side = (i % 2 ? -1 : 1) * (car.spec.width / 2 + 0.5);
    const along = (i % 4) < 2 ? car.spec.length * 0.08 : -car.spec.length * 0.16;
    return { x: car.pos.x + car.left.x * side + car.fwd.x * along, y: car.pos.y, z: car.pos.z + car.left.z * side + car.fwd.z * along };
  }

  /** 视野：正前方约 150 度，近处全向 */
  private look(s: Scene) {
    const { car } = this;
    const p = s.player.pos;
    _a.copy(p).sub(car.pos);
    this.dist = _a.length();
    const hide = s.player.exposure ?? 1;
    if (this.dist > s.resp.sight * hide || !this.active || (this.out && this.crew === 0)) return false;
    if (this.dist > (this.rolling ? 75 : 26 * hide) && _a.dot(car.fwd) / this.dist < 0.24) return false;
    // 步行的人可以躲在车后、灯杆后
    if (s.player.onFoot) return s.physics.between(car.pos.x, car.pos.y + 1.25, car.pos.z, p.x, p.y + (s.player.tall ?? 1.7) - 0.16, p.z, GROUPS.walk, car.body) === null;
    return clear(s.physics, car.pos.x, car.pos.y + 1.25, car.pos.z, p.x, p.y + 0.85, p.z);
  }
  /** 直线开过去行不行：没有护栏、墙和水 */
  private drivable(s: Scene) {
    const a = this.car.pos;
    const b = s.player.pos;
    if (Math.abs(a.y - b.y) > 7) return false;
    if (!clear(s.physics, a.x, a.y + 0.55, a.z, b.x, b.y + 0.55, b.z)) return false;
    const n = Math.ceil(this.dist / 14);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const x = lerp(a.x, b.x, t);
      const z = lerp(a.z, b.z, t);
      if (riverMask(x, z) < 0.2) continue;
      const y = s.physics.groundY(x, lerp(a.y, b.y, t) + 1, z);
      if (y === null || y < WATER_Y + 1) return false;
    }
    return true;
  }

  think(s: Scene) {
    this.plan(s);
    // 没有可走的路线：先沿当前车道往前开，下一轮再找
    if (!this.direct && this.role === 'chase' && this.driver.remaining < 12 && this.car.vel.length() > 6) this.carryOn(s, 160);
  }
  private carryOn(s: Scene, distance: number) {
    const { car } = this;
    const lane = s.graph.locate(car.pos.x, car.pos.z, car.pos.y, Math.atan2(car.fwd.x, car.fwd.z));
    const next = lane && lane.dist < 14 && s.graph.ahead(lane, distance);
    return !!next && this.route(s, next, 30);
  }
  private plan(s: Scene) {
    const { car, driver } = this;
    this.sees = this.look(s);
    if (this.role === 'dead' || this.role === 'hold' || this.role === 'empty' || this.out) return;
    driver.avoid(s.obstacles.filter((o) => Math.abs(o.x - car.pos.x) < 45 && Math.abs(o.z - car.pos.z) < 45 && Math.hypot(o.x - car.pos.x, o.z - car.pos.z) > 1.5));
    // 高速时离得远就沿路追，直线抄过去会切进弯道内侧的护栏
    const near = car.vel.length() > 24 ? 42 : 90;
    this.direct = this.role === 'chase' && s.wanted.state === 'chase' && this.dist < (this.sees ? near : 30) && this.drivable(s);
    if (this.direct) return;
    if (s.wanted.state !== 'chase' || this.role !== 'chase') this.rolling = false;
    this.reroute -= 0.1;
    if (this.role === 'leave') { if (this.reroute <= 0 || driver.remaining < 15) { this.reroute = 20; this.roam(s, 320); } return; }
    if (s.wanted.state === 'search') {
      // 先到最后目击点，再在搜索圈里到处看
      const l = s.wanted.last;
      if (!this.wander) {
        this.wander = { x: l.x, z: l.z };
        this.reroute = 9;
        // 先沿逃跑方向追一段，各车查的远近不同
        const guess = s.lane && s.graph.ahead(s.lane, 40 + (this.rank % 4) * 70);
        if (guess && this.route(s, guess, 14)) return;
        this.reroute = 0;
      }
      if (driver.remaining < 14 || this.reroute <= 0) {
        this.reroute = 9;
        if (Math.hypot(car.pos.x - l.x, car.pos.z - l.z) > s.wanted.radius * 0.8 && this.age > 1) this.route(s, s.graph.locate(l.x, l.z, l.y), 16);
        else this.roam(s, s.wanted.radius);
      }
      return;
    }
    this.wander = null;
    this.rolling = this.leading(s.player);
    if (this.rolling) {
      if (driver.remaining > 80 && this.reroute > 0) return;
      this.reroute = 3;
      if (this.carryOn(s, 240)) return;
    }
    // 附近有玩家走过的轨迹：跟着开，绝不会撞墙
    const crumbs = s.player.onFoot ? null : s.trail.from(car.pos);
    if (crumbs) { driver.follow(new Path(crumbs.x, crumbs.z, this.grip(), 6.5, Math.max(14, s.player.vel.length() + 6))); this.reroute = 0; return; }
    if (this.reroute > 0 && driver.path && driver.remaining > 10) return;
    this.reroute = 1.4 + (this.id % 5) * 0.12;
    // 后备单位绕到前面去堵
    let goal: Spot | null = null;
    const v = s.player.vel.length();
    if (s.lane && this.rank >= 2 && v > 9) goal = s.graph.ahead(s.lane, clamp(v * (3 + (this.rank % 3) * 1.6), 60, 260));
    this.route(s, goal ?? s.spots, s.player.onFoot ? 5 : 60);
  }
  /** 已经在玩家前方，而且朝同一方向 */
  private leading(p: Suspect) {
    const v = p.vel.length();
    if (v < 14) return false;
    const { car } = this;
    const along = ((car.pos.x - p.pos.x) * p.vel.x + (car.pos.z - p.pos.z) * p.vel.z) / v;
    return along > 18 && along > this.dist * 0.6 && (car.fwd.x * p.vel.x + car.fwd.z * p.vel.z) / v > 0.4;
  }
  private grip() { return 8.4 * this.car.spec.gripF * COND.grip; }
  private route(s: Scene, goal: Spot | Spot[] | null, end: number) {
    const goals = Array.isArray(goal) ? goal : goal ? [goal] : [];
    const { car } = this;
    const yaw = Math.atan2(car.fwd.x, car.fwd.z);
    const near: Spot[] = [];
    s.graph.locate(car.pos.x, car.pos.z, car.pos.y, yaw, near);
    const starts = near.filter((q) => q.dist < 26).map((spot) => {
      const i = clamp(Math.round(spot.s / spot.link.step), 0, spot.link.yaw.length - 1);
      const back = Math.cos(spot.link.yaw[i] - yaw) < 0.2;
      return { spot, extra: spot.dist * 0.15 + (back ? 3.5 : 0) };
    });
    const r = s.graph.route(starts, goals);
    if (!r) return false;
    const path = Path.fromLinks(r.links, r.from, r.to, this.grip(), end);
    if (path) this.driver.follow(path);
    return !!path;
  }
  private roam(s: Scene, radius: number) {
    const l = this.role === 'leave' ? { x: this.car.pos.x, z: this.car.pos.z } : s.wanted.last;
    for (const q of s.graph.sample(l.x, l.z, this.role === 'leave' ? 160 : 10, radius, 4, s.rand)) if (this.route(s, { link: q.link, s: q.s, dist: 0 }, 12)) return;
  }

  /** 每个物理步：决定方向盘和油门 */
  drive(s: Scene) {
    const { car, driver } = this;
    this.age += STEP_DT;
    this.blame = Math.max(0, this.blame - STEP_DT);
    this.cool = Math.max(0, this.cool - STEP_DT);
    if ((this.timer -= STEP_DT) <= 0) { this.timer += 0.1; this.think(s); }
    const boost = s.resp.boost;
    car.boost = this.role === 'chase' ? 1 + (boost - 1) * (0.3 + 0.7 * smoothstep(18, 90, this.dist)) + smoothstep(90, 220, this.dist) * 0.25 : 1;
    this.still = car.vel.length() < 1.4 ? this.still + STEP_DT : 0;
    if (this.role === 'dead' || this.role === 'hold' || this.role === 'empty' || this.out) driver.halt();
    else if (this.role === 'leave') driver.onPath(14);
    else if (this.direct) this.pursue(s);
    else if (s.wanted.state === 'search') driver.onPath(s.wanted.hidden < 0.35 ? (s.lane?.link.road?.kind === 'highway' ? 50 : 26) : 16);
    else if (this.rolling) driver.onPath(clamp(s.player.vel.length() * 0.6, 12, s.resp.speed));
    else driver.onPath(s.resp.speed);
    car.pre(driver.input);
  }

  /** 看得见玩家时的战术：贴尾、夹击、撞尾、围停 */
  private pursue(s: Scene) {
    const { car, driver } = this;
    const p = s.player;
    const v = p.vel.length();
    const fwd = v > 4 ? _f.copy(p.vel).setY(0).normalize() : _f.copy(p.fwd).setY(0).normalize();
    const left = _l.set(fwd.z, 0, -fwd.x);
    const rx = car.pos.x - p.pos.x;
    const rz = car.pos.z - p.pos.z;
    const along = rx * fwd.x + rz * fwd.z;
    const lat = rx * left.x + rz * left.z;
    const size = (p.spec.length + car.spec.length) / 2;
    const wide = (p.spec.width + car.spec.width) / 2;
    const { ram } = s.resp;
    const cap = s.resp.speed;
    if (p.onFoot) { this.closeIn(p); return; }
    if (v < 5) {
      // 围停：各占一个方位，靠近后停住
      const k = this.rank % 6;
      const spot = [[size + 0.9, 0.2], [0.6, wide + 0.9], [0.6, -wide - 0.9], [-size - 0.9, 0], [size + 0.6, wide + 1.6], [-size, -wide - 1.6]][k];
      const tx = p.pos.x + fwd.x * spot[0] + left.x * spot[1];
      const tz = p.pos.z + fwd.z * spot[0] + left.z * spot[1];
      const d = Math.hypot(tx - car.pos.x, tz - car.pos.z);
      // 已经贴着玩家，或离自己的位置很近：停
      if (d < 1.6 || (this.dist < size + 0.7 && k > 0) || (this.dist < size * 0.9 && d > 4)) { driver.halt(); return; }
      driver.toward(tx, tz, clamp(d * 1.5, 3, 22), d > 9);
      return;
    }
    // 玩家已经慢下来：后车别再顶着跑，前车压得更慢，把人逼停
    const crawl = v < 13;
    if (along > size * 0.9 && v > (ram > 0 ? 5 : 8)) {
      // 已经在前面：不掉头，压住速度挡在前头；一星或排位靠后的让到旁边
      const block = ram > 0 && this.rank < 3;
      const aim = block ? 0 : this.side * 3;
      const shift = clamp((aim - lat) * 0.8, -3.5, 3.5);
      driver.toward(car.pos.x + fwd.x * 24 + left.x * shift, car.pos.z + fwd.z * 24 + left.z * shift, Math.min(cap, v * (along > 28 ? 0.62 : block ? (crawl ? 0.45 : 0.92 - ram * 0.14) : 0.8)), !block);
      return;
    }
    if (ram === 0 || this.cool > 0 || this.rank > 2 || (crawl && along < -size * 0.6 && this.rank === 0)) {
      // 贴尾：保持距离
      const gap = crawl ? 3 + this.rank * 3 : this.cool > 0 ? 7 : 6 + this.rank * 4.5;
      const off = this.rank === 0 ? 0 : this.side * 2.6;
      const e = -along - size - gap;
      const lead = clamp(this.dist / 30, 0.1, 0.8);
      driver.toward(p.pos.x + p.vel.x * lead + left.x * off - fwd.x * 2, p.pos.z + p.vel.z * lead + left.z * off - fwd.z * 2, clamp(v + e * 0.7, 2, cap));
      return;
    }
    if (this.rank === 0) {
      // 撞后侧方，让车打转
      const q = Math.abs(lat) > 0.6 ? Math.sign(lat) : this.side;
      const lead = clamp(this.dist / 26, 0.06, 0.9);
      const over = this.dist < 16 ? 3 + ram * 6 : 12;
      driver.toward(p.pos.x + p.vel.x * lead - fwd.x * 1.3 + left.x * q * 0.6, p.pos.z + p.vel.z * lead - fwd.z * 1.3 + left.z * q * 0.6, Math.min(cap, v + over), this.dist > 14);
      return;
    }
    // 左右夹击：超到前侧方再往里挤
    const q = this.rank === 1 ? this.side : -this.side;
    const beside = along > -1.5;
    const off = q * (wide + (beside ? 0.15 - ram * 0.5 : 1.3));
    const lead = clamp(this.dist / 28, 0.15, 0.8);
    driver.toward(p.pos.x + p.vel.x * lead + fwd.x * 6 + left.x * off, p.pos.z + p.vel.z * lead + fwd.z * 6 + left.z * off, Math.min(cap, v + 7), !beside);
  }

  /** 目标在步行：开到近处停下，各自占一个方向，给下车的人当掩体 */
  private closeIn(p: Suspect) {
    const { car, driver } = this;
    const stop = 9.5 + (this.rank % 3) * 2.6;
    const v = car.vel.length();
    // 已经够近，或者刹车距离到了
    if (this.dist < stop + 1.5 + (v * v) / 17) { driver.halt(); if (v > 3) { driver.input.brake = 1; driver.input.steer = this.side * 0.35; } return; }
    driver.toward(p.pos.x + p.vel.x * 0.5, p.pos.z + p.vel.z * 0.5, clamp((this.dist - stop) * 1.1, 4, 24), true);
  }

  /** 物理步之后：结算撞击，返回本步伤害 */
  post() {
    const { car } = this;
    car.post();
    if (this.role === 'dead') return 0;
    const hard = car.impactDir.y > 0.8 ? car.impact * 0.3 : car.impact;
    if (hard > 2.5) {
      if (this.dist < 9 && this.cool <= 0) this.cool = 1.8;
      const dmg = Math.max(0, hard - 3.5);
      this.hp -= dmg;
    }
    if (car.pos.y < WATER_Y - 0.5) this.hp = 0;
    if (car.up.y < 0.3 && car.vel.length() < 2) this.hp -= STEP_DT * 20;
    if (this.hp <= 0 && this.role === 'empty') { this.role = 'dead'; this.siren = false; }
    else if (this.hp <= 0) { this.role = 'dead'; this.siren = false; this.sees = false; }
    return hard;
  }

  pose(alpha: number) {
    const { car, item } = this;
    item.pos.lerpVectors(car.prevPos, car.pos, alpha);
    item.rot.slerpQuaternions(car.prevRot, car.rot, alpha);
    item.brake = car.braking > 0.05 || car.handbrake;
    item.dark = this.role === 'dead';
    item.beacon = this.role === 'dead' || this.role === 'leave' ? 0 : 0.01 + (this.id * 0.37) % 1;
    car.wheels.forEach((w, i) => { const q = item.wheels![i]; q.y = w.hard.y - w.length; q.steer = w.steer; q.spin = w.spin; q.flat = w.flat; });
    return item;
  }
  dispose() { this.car.dispose(); }
}
const _f = new Vector3();
const _l = new Vector3();
export { Quaternion };
