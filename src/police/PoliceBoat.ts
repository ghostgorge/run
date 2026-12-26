import { Vector3 } from 'three';
import { clamp, wrapAngle } from '../core/math';
import { GROUPS, type Physics, RAPIER, STEP_DT } from '../core/physics';
import { policeboat } from '../vehicle/boats';
import { type DriveInput, VehiclePhysics } from '../vehicle/VehiclePhysics';
import { riverMask, riverX, WATER_Y } from '../world/layout';
import { clear, type Role, type Scene } from './PoliceUnit';
import type { Suspect } from './suspect';

const _a = new Vector3(); const _f = new Vector3(); const _l = new Vector3();
const _ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
/** 河上巡逻艇能开到哪 */
export const RIVER_END = 1030;
/** 人或船是不是在河面上 */
export const afloat = (p: Vector3) => p.y < WATER_Y + 1.6 && riverMask(p.x, p.z) > 0.35;

/** 警用巡逻艇：沿河追，绕开桥墩和码头，贴上去把人截停 */
export class PoliceBoat {
  readonly car: VehiclePhysics;
  readonly input: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  readonly max = 60;
  hp = 60;
  role: Role = 'chase';
  sees = false;
  siren = true;
  dist = 999;
  age = 0;
  far = 0;
  rank = 0;
  blame = 0;
  direct = false;
  private timer: number;
  private cool = 0;
  private yaw = 0;
  private want = 0;
  private roam: number | null = null;
  /** 被桥墩、河岸卡住多久；倒船还剩几秒 */
  private jam = 0;
  private back = 0;
  private readonly side: 1 | -1;

  constructor(private readonly physics: Physics, readonly id: number, p: { x: number; z: number; yaw: number }, speed = 0) {
    this.car = new VehiclePhysics(physics, policeboat);
    this.car.place(p.x, WATER_Y, p.z, p.yaw);
    if (speed) this.car.launch(speed);
    this.yaw = p.yaw;
    this.side = id % 2 ? 1 : -1;
    this.timer = (id % 6) / 60;
  }
  get active() { return this.role === 'chase'; }

  private look(s: Scene) {
    const { car } = this;
    const p = s.player;
    this.dist = car.pos.distanceTo(p.pos);
    const hide = p.exposure ?? 1;
    if (!this.active || this.dist > (s.resp.sight + 20) * hide) return false;
    _a.copy(p.pos).sub(car.pos);
    if (this.dist > 34 * hide && _a.dot(car.fwd) / this.dist < 0.1) return false;
    return clear(this.physics, car.pos.x, car.pos.y + 2, car.pos.z, p.pos.x, p.pos.y + (p.onFoot ? (p.tall ?? 1.7) - 0.15 : 1), p.pos.z);
  }
  /** 沿河道往某个 z 走 */
  private along(z: number, speed: number, off = this.side * 7) {
    const { pos } = this.car;
    const dz = clamp(z - pos.z, -36, 36);
    const tz = clamp(pos.z + dz, -RIVER_END, RIVER_END);
    this.toward(riverX(tz) + off, tz, Math.abs(z - pos.z) < 12 ? 2 : speed);
  }
  private toward(x: number, z: number, speed: number) {
    const { pos } = this.car;
    if (Math.hypot(x - pos.x, z - pos.z) > 0.5) this.yaw = Math.atan2(x - pos.x, z - pos.z);
    this.want = speed;
  }

  private plan(s: Scene) {
    const { car } = this;
    const p = s.player;
    this.sees = this.look(s);
    this.direct = false;
    if (this.role === 'dead') return;
    if (this.role === 'leave') { this.along(car.pos.z + (car.fwd.z > 0 ? 1 : -1) * 60, 15); return; }
    if (s.wanted.state === 'search') {
      // 在最后看见的地方上下来回找
      const l = s.wanted.last;
      if (this.roam === null || Math.abs(this.roam - car.pos.z) < 14) this.roam = clamp(l.z + (s.rand() * 2 - 1) * Math.max(50, s.wanted.radius), -RIVER_END + 20, RIVER_END - 20);
      this.along(this.roam, 14);
      return;
    }
    this.roam = null;
    if (!afloat(p.pos)) { this.along(p.pos.z, 24, clamp(p.pos.x - riverX(p.pos.z), -20, 20)); return; }
    this.direct = this.dist < 110 && clear(this.physics, car.pos.x, 0.75, car.pos.z, p.pos.x, Math.max(0.75, p.pos.y + 0.75), p.pos.z);
    if (this.direct) this.pursue(s, p); else this.along(p.pos.z, 40);
  }
  private pursue(s: Scene, p: Suspect) {
    const { car } = this;
    if (p.onFoot) {
      // 水里的人：慢慢靠过去，停在旁边把人拉上来
      this.toward(p.pos.x, p.pos.z, clamp((this.dist - 4.6) * 0.75, 0, 15));
      return;
    }
    const v = p.vel.length();
    const f = v > 3 ? _f.copy(p.vel).setY(0).normalize() : _f.copy(p.fwd).setY(0).normalize();
    const l = _l.set(f.z, 0, -f.x);
    const rx = car.pos.x - p.pos.x; const rz = car.pos.z - p.pos.z;
    const ahead = rx * f.x + rz * f.z; const lat = rx * l.x + rz * l.z;
    const wide = (p.spec.width + car.spec.width) / 2;
    const q = Math.abs(lat) > 0.8 ? Math.sign(lat) : this.side;
    if (v < 5) {
      // 停住了：横着靠上去
      const tx = p.pos.x + l.x * q * (wide + 0.5) - f.x * this.rank * 2; const tz = p.pos.z + l.z * q * (wide + 0.5) - f.z * this.rank * 2;
      const d = Math.hypot(tx - car.pos.x, tz - car.pos.z);
      this.toward(tx, tz, this.dist < wide + 2.6 ? 0 : clamp(d * 0.75, 1.5, 16));
      return;
    }
    const lead = clamp(this.dist / 28, 0.1, 1.2);
    const x = p.pos.x + p.vel.x * lead; const z = p.pos.z + p.vel.z * lead;
    const { ram } = s.resp;
    if (ahead > 6 && this.dist > 18 && car.fwd.dot(f) < 0) { this.toward(x + l.x * q * 1.5, z + l.z * q * 1.5, 24); return; }
    if (this.cool > 0 || this.rank > 1 || ram < 0.3) { const e = -ahead - 9 - this.rank * 6; this.toward(x + l.x * this.side * 4 - f.x * 5, z + l.z * this.side * 4 - f.z * 5, clamp(v + e * 0.6, 3, 40)); return; }
    // 追到侧后方，往里一别
    this.toward(x - f.x * 1.6 + l.x * q * 0.5, z - f.z * 1.6 + l.z * q * 0.5, v + 4 + ram * 5 + Math.max(0, this.dist - 25) * 0.15);
  }

  /** 前方多远会撞上桥墩、码头或河岸 */
  private gap(yaw: number, max: number) {
    const { pos, spec } = this.car;
    const sx = Math.sin(yaw); const sz = Math.cos(yaw);
    let d = max;
    for (const w of [spec.width * 0.6, -spec.width * 0.6]) {
      _ray.origin = { x: pos.x + sz * w, y: WATER_Y + 0.6, z: pos.z - sx * w };
      _ray.dir = { x: sx, y: 0, z: sz };
      const h = this.physics.world.castRay(_ray, max, true, undefined, GROUPS.ray);
      if (h) d = Math.min(d, h.timeOfImpact);
    }
    return d;
  }
  private steerClear() {
    const { car } = this;
    const v = car.vel.length();
    const max = clamp(v * 1.7, 16, 46);
    const reach = this.direct ? Math.min(max, Math.max(8, this.dist - 3)) : max;
    let best = this.yaw; let top = -9; let room = max;
    for (const k of [0, 0.18, -0.18, 0.4, -0.4, 0.75, -0.75, 1.2, -1.2]) {
      const g = this.gap(this.yaw + k, reach);
      const score = g / reach - Math.abs(k) * 0.42;
      if (score > top) { top = score; best = this.yaw + k; room = g; }
      if (k === 0 && g >= reach) break;
    }
    this.yaw = best;
    // 正前方很近就有东西：先收油
    if (Math.min(room, this.gap(Math.atan2(car.fwd.x, car.fwd.z), max)) < v * 0.85) this.want = Math.min(this.want, 9);
  }

  drive(s: Scene) {
    const { car, input } = this;
    this.age += STEP_DT;
    this.blame = Math.max(0, this.blame - STEP_DT);
    this.cool = Math.max(0, this.cool - STEP_DT);
    if ((this.timer -= STEP_DT) <= 0) { this.timer += 0.1; this.plan(s); if (this.role !== 'dead' && this.want > 3) this.steerClear(); }
    const v = car.vel.dot(car.fwd);
    this.back = Math.max(0, this.back - STEP_DT);
    this.jam = this.want > 3 && this.back <= 0 && Math.abs(v) < 1.2 ? this.jam + STEP_DT : 0;
    if (this.jam > 0.9) { this.jam = 0; this.back = 1.7; }
    if (this.role !== 'dead' && this.back > 0) {
      // 倒出来，船头甩向要去的方向
      const err = wrapAngle(this.yaw - Math.atan2(car.fwd.x, car.fwd.z));
      input.throttle = 0; input.brake = 1; input.handbrake = false; input.steer = clamp(-(err || this.side) * 2, -1, 1);
    } else if (this.role === 'dead') { input.throttle = input.brake = input.steer = 0; } else {
      const err = wrapAngle(this.yaw - Math.atan2(car.fwd.x, car.fwd.z));
      input.steer = this.want < 0.3 && Math.abs(v) < 1 ? 0 : clamp(err * 2.4 - car.ang.y * 0.35, -1, 1);
      // 要掉头就慢一点，转得过来
      const cap = Math.abs(err) > 1.1 ? Math.min(this.want, 10) : this.want;
      const e = cap - v;
      input.throttle = e > 0.3 ? clamp(e * 0.35, 0.15, 1) : 0;
      input.brake = e < -2.5 ? clamp(-e * 0.14, 0, 1) : 0;
      input.handbrake = Math.abs(err) > 1.4 && v > 9;
    }
    car.boost = this.role === 'chase' ? s.resp.boost : 1;
    car.pre(input);
  }
  post() {
    const { car } = this;
    car.post();
    if (this.role === 'dead') return 0;
    const hard = car.impactDir.y > 0.8 ? 0 : car.impact;
    if (hard > 2.5) { if (this.dist < 10 && this.cool <= 0) this.cool = 2.4; this.hp -= Math.max(0, hard - 3.5) * 1.2; }
    if (this.hp <= 0) this.kill();
    return hard;
  }
  /** 打沉了 */
  kill() { this.hp = 0; this.role = 'dead'; this.siren = this.sees = false; this.car.damage.dead = true; }
  dispose() { this.car.dispose(); }
}
