import { Color } from 'three';
import { Driver, type Obstacle, Path } from '../ai/Driver';
import { COND } from '../core/conditions';
import { clamp, clamp01 } from '../core/math';
import { type Physics, STEP_DT } from '../core/physics';
import type { FleetItem, WheelPose } from '../game/Fleet';
import type { VehicleSpec } from '../vehicle/specs';
import { type VariantId, VARIANTS } from '../vehicle/variants';
import { VehiclePhysics } from '../vehicle/VehiclePhysics';
import { WATER_Y } from '../world/layout';
import type { Course, Spot } from './Course';

export interface Entry { name: string; variant: VariantId; color: number; skill: number; rating: number; /** 榜上的人不太让着玩家 */ boss?: boolean }

const power = (s: VehicleSpec) => s.pull * s.powerSpeed;

/** 会赛车的驾驶员：按赛车线开，避车流、避彼此，直道上用氮气。对手用它，录像和冲线后的滑行也用它 */
export class Pilot {
  readonly driver: Driver;
  /** 氮气余量 0..1，正在喷 */
  tank = 1;
  burn = 0;
  private readonly bias: number;
  private readonly base: number;
  private timer: number;
  private lost = 0;
  /** 已经冲线，慢慢开走 */
  home = false;
  /** 被放回赛道的次数 */
  resets = 0;
  /** 发车反应时间 */
  private wait: number;

  constructor(readonly car: VehiclePhysics, readonly skill: number, private readonly boss: boolean, readonly id: number, readonly course: Course, against: VehicleSpec, rand: () => number) {
    const { spec } = car;
    this.driver = new Driver(this.car);
    this.driver.far = 32;
    // 不同的车都调到和玩家同一档：动力、抓地都看齐
    this.base = Math.sqrt(power(against) / power(spec));
    const grip = clamp(against.gripF / spec.gripF, 0.9, 1.28);
    for (const w of this.car.wheels) w.grip = grip * 1.03;
    this.bias = (rand() - 0.5) * 1.3;
    this.wait = 0.1 + rand() * 0.35;
    this.timer = (id % 6) / 60;
    const r = course.route(this.bias);
    const g = spec.gripF * grip * 9.81 * 0.8;
    const off = spec.offroad;
    const lat = r.grip.map((k) => g * (k < 0.9 ? (off + (1 - off) * 0.45) * 0.92 : 1));
    this.driver.follow(new Path(r.x, r.z, lat, 8.6, 9, (Math.max(spec.topSpeed, against.topSpeed) / 3.6) * 1.1));
  }

  /**
   * 约 10 次每秒：择线。把附近的车投影到赛道上，算出几秒后会在哪里碰到，
   * 在路宽里挑一条离赛车线最近、又没人挡着的线。
   */
  private think(obstacles: readonly Obstacle[], i: number) {
    const { car, driver, course } = this;
    const v = Math.max(4, car.speed);
    const hl = car.spec.length / 2; const hw = car.spec.width / 2;
    const reach = clamp(v * 3.4, 40, 190);
    const at0 = course.d[i];
    const here = (car.pos.x - course.x[i]) * course.nx[i] + (car.pos.z - course.z[i]) * course.nz[i];
    const seen = this.seen; seen.length = 0;
    for (const o of obstacles) {
      const dx = o.x - car.pos.x; const dz = o.z - car.pos.z;
      const near = dx * dx + dz * dz;
      if (near > reach * reach || near < 2 || Math.abs(o.y - car.pos.y) > 6) continue;
      const h = course.locate(o.x, o.z, i, 3, Math.ceil(reach / 4) + 4);
      if (h.off > 14) continue;
      const k = h.i;
      const { vx = 0, vz = 0 } = o;
      const nx = course.nx[k]; const nz = course.nz[k];
      let gap = course.d[k] - at0;
      if (course.closed && gap < -course.length / 2) gap += course.length;
      // 切线是 (nz, -nx)
      gap += (o.x - course.x[k]) * nz - (o.z - course.z[k]) * nx - ((car.pos.x - course.x[i]) * course.nz[i] - (car.pos.z - course.z[i]) * course.nx[i]);
      seen.push({ gap: gap - hl - (o.r > 0.8 ? 2.3 : o.r), lat: (o.x - course.x[k]) * nx + (o.z - course.z[k]) * nz, along: vx * nz - vz * nx, side: vx * nx + vz * nz, r: o.r });
    }
    // 看得最远处的赛车线与眼前的都要落在路里
    const j = course.at(i + Math.round((v * 0.8) / 4));
    const line = clamp(course.line[j] + this.bias, course.lo[j], course.hi[j]);
    const lo = Math.max(course.lo[i], course.lo[j]) + 0.1; const hi = Math.min(course.hi[i], course.hi[j]) - 0.1;
    let best = this.shift; let cost = Infinity; let cap = 99;
    for (let c = -9; c <= 9; c++) {
      const o = line + c * 0.95;
      if (c && (o < lo || o > hi)) continue;
      const shift = o - line;
      let q = Math.abs(shift) * 0.16 + Math.abs(shift - this.shift) * 0.22;
      let hold = 99;
      for (const b of seen) {
        const closing = v - b.along;
        // 已经并排：别往人身上靠
        if (b.gap < 0.5) {
          if (b.gap > -hl * 2 - 2.6) { const side = Math.sign(b.lat - here); const room = (b.lat - o) * side - hw - b.r - 0.3; if (room < 0) q += 3 - room * 2; }
          continue;
        }
        if (closing < 0.6) continue;
        const t = b.gap / closing;
        if (t > 3.4) continue;
        const room = Math.abs(o - (b.lat + clamp(b.side, -2, 2) * Math.min(t, 1.2))) - hw - b.r - 0.45;
        if (room > 0) continue;
        const w = 1.25 - t / 3.4;
        q += (1.6 - room * 2.2) * w * 4;
        if (room < -0.5) hold = Math.min(hold, Math.max(3, b.along) + Math.max(0, b.gap - 3) * 1.15);
      }
      if (q < cost) { cost = q; best = shift; cap = hold; }
    }
    // 横移的快慢有限，车速越高越要早动手
    const rate = clamp(0.95 - v * 0.004, 0.55, 0.95);
    this.shift = clamp(best, this.shift - rate, this.shift + rate);
    driver.steerOff(-this.shift, cap);
  }
  private shift = 0;
  private readonly seen: { gap: number; lat: number; along: number; side: number; r: number }[] = [];

  /** 决定这一步的操作（写进 driver.input），返回动力倍率。gap：领先玩家多少米（落后为负）；go：已经发车 */
  steer(go: boolean, gap: number, i: number, off: number, obstacles: readonly Obstacle[], ease: number) {
    const { car, driver, skill } = this;
    if (!go || (this.wait -= STEP_DT) > 0) { driver.halt(); return 1; }
    if ((this.timer -= STEP_DT) <= 0) { this.timer += 0.1; this.think(obstacles, i); }
    // 领先太多就悠着点，落后就拼一点
    const k = ease * (this.boss ? 0.6 : 1);
    const lead = clamp((gap - 18) / 220, 0, 1);
    const trail = clamp((-gap - 18) / 260, 0, 1);
    driver.pace = skill * Math.sqrt(COND.grip) * (1 - 0.15 * lead * k + 0.07 * trail * k);
    this.nitro(gap, trail);
    const boost = this.base * (0.9 + 0.1 * skill) * (1 - 0.12 * lead * k + 0.12 * trail * k) * (this.burn > 0 ? 1.22 : 1);
    driver.onPath(this.home ? 15 : 120);
    // 卡死、掉沟里、翻车：过几秒放回赛道
    const o = (car.pos.x - this.course.x[i]) * this.course.nx[i] + (car.pos.z - this.course.z[i]) * this.course.nz[i];
    const bad = off > 26 || o < this.course.lo[i] - 3.2 || o > this.course.hi[i] + 3.2 || car.up.y < 0.3 || car.pos.y < WATER_Y || driver.jams > 2 || car.vel.length() < 1.5;
    this.lost = bad ? this.lost + STEP_DT : Math.max(0, this.lost - STEP_DT * 2);
    return boost;
  }
  drive(go: boolean, gap: number, i: number, off: number, obstacles: readonly Obstacle[], ease: number) {
    this.car.boost = this.steer(go, gap, i, off, obstacles, ease);
    this.car.pre(this.driver.input);
  }
  private nitro(gap: number, trail: number) {
    const { car, driver } = this;
    const p = driver.path!;
    if (this.burn > 0) {
      this.burn -= STEP_DT;
      this.tank = Math.max(0, this.tank - STEP_DT / 3.2);
      if (this.tank <= 0 || driver.input.throttle < 0.5) this.burn = 0;
      return;
    }
    this.tank = Math.min(1, this.tank + STEP_DT * 0.045);
    const v = car.speed;
    if (this.tank < 0.45 || v < 12 || driver.cap < v + 10) return;
    // 前面有一段足够长的直路
    let far = driver.at;
    while (far < p.v.length - 1 && p.v[far] * driver.pace > v + 9 && p.d[far] - p.d[driver.at] < 130) far++;
    if (p.d[far] - p.d[driver.at] > 110 && (gap < 6 || trail > 0 || this.tank > 0.98)) this.burn = 1 + this.tank * 1.6;
  }
  /** 该放回赛道了；看得见的时候多忍一会儿 */
  stranded(seen: boolean) { return !this.home && this.lost > (seen ? 4.5 : 2.4); }
  rescue(at: Spot, y: number) {
    this.lost = 0;
    this.resets++;
    this.driver.jams = 0;
    this.car.repair();
    this.car.place(at.x, y + 0.06, at.z, at.yaw);
    this.car.launch(9);
    this.driver.follow(this.driver.path);
  }
  get flame() { return clamp01(this.burn * 4); }
}

const make = (physics: Physics, v: VariantId, at: Spot) => { const c = new VehiclePhysics(physics, VARIANTS[v]); c.place(at.x, at.y + 0.06, at.z, at.yaw); return c; };
/** 一名电脑对手：车、驾驶员，加上画面用的姿态 */
export class Racer extends Pilot {
  readonly item: FleetItem;
  constructor(physics: Physics, readonly entry: Entry, id: number, course: Course, at: Spot, against: VehicleSpec, rand: () => number) {
    super(make(physics, entry.variant, at), entry.skill, !!entry.boss, id, course, against, rand);
    const { car } = this;
    this.item = {
      variant: entry.variant, dents: car.damage.dents, pos: car.pos.clone(), rot: car.rot.clone(), color: new Color(entry.color),
      wheels: car.wheels.map((): WheelPose => ({ y: car.spec.wheelR, steer: 0, spin: 0, flat: false })),
    };
  }
  post() {
    this.car.post();
    return this.car.impactDir.y > 0.8 ? this.car.impact * 0.3 : this.car.impact;
  }
  pose(alpha: number) {
    const { car, item } = this;
    item.pos.lerpVectors(car.prevPos, car.pos, alpha);
    item.rot.slerpQuaternions(car.prevRot, car.rot, alpha);
    item.brake = car.braking > 0.05;
    car.wheels.forEach((w, i) => { const q = item.wheels![i]; q.y = w.hard.y - w.length; q.steer = w.steer; q.spin = w.spin; q.flat = w.flat; });
    return item;
  }
  dispose() { this.car.dispose(); }
}
