import { clamp, clamp01, lerp, wrapAngle } from '../core/math';
import type { DriveInput, VehiclePhysics } from '../vehicle/VehiclePhysics';
import type { Link } from './LaneGraph';

/** 一条可行驶的折线，附带每个点的建议车速 */
export class Path {
  readonly v: Float32Array;
  readonly d: Float32Array;
  /** lat：横向加速度上限，可以逐点给（土路小一些） */
  constructor(readonly x: Float32Array, readonly z: Float32Array, lat: number | Float32Array = 9, brake = 6.5, readonly end = 60, top = 75) {
    const n = x.length;
    this.v = new Float32Array(n);
    this.d = new Float32Array(n);
    for (let i = 1; i < n; i++) this.d[i] = this.d[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]);
    const W = 3;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - W);
      const b = Math.min(n - 1, i + W);
      let r = 9999;
      if (b - i > 0 && i - a > 0) {
        const bend = Math.abs(wrapAngle(Math.atan2(x[b] - x[i], z[b] - z[i]) - Math.atan2(x[i] - x[a], z[i] - z[a])));
        if (bend > 1e-3) r = (this.d[b] - this.d[a]) / 2 / bend;
      }
      this.v[i] = Math.min(top, Math.sqrt((typeof lat === 'number' ? lat : lat[i]) * r));
    }
    this.v[n - 1] = Math.min(this.v[n - 1], end);
    for (let i = n - 2; i >= 0; i--) this.v[i] = Math.min(this.v[i], Math.sqrt(this.v[i + 1] ** 2 + 2 * brake * (this.d[i + 1] - this.d[i])));
  }
  get length() { return this.d[this.d.length - 1]; }

  /** 由车道段连成，并把弯道内切一些，更像人开的线 */
  static fromLinks(links: Link[], from: number, to: number, lat: number, end = 60, max = 620) {
    const px: number[] = [];
    const pz: number[] = [];
    let total = 0;
    links.forEach((l, k) => {
      if (total > max) return;
      const a = k === 0 ? from : 0;
      const b = k === links.length - 1 ? to : l.length;
      for (let i = Math.ceil(a / l.step); i * l.step <= b && i < l.x.length; i++) {
        const n = px.length;
        const d = n ? Math.hypot(l.x[i] - px[n - 1], l.z[i] - pz[n - 1]) : 9;
        if (d < 1.2) continue;
        px.push(l.x[i]); pz.push(l.z[i]);
        if (n) total += d;
      }
    });
    if (px.length < 2) return null;
    return new Path(...smooth(px, pz, 8, 1.8), lat, 6.5, total > max ? 60 : end);
  }
}
function smooth(px: number[], pz: number[], passes: number, limit: number): [Float32Array, Float32Array] {
  const x = Float32Array.from(px);
  const z = Float32Array.from(pz);
  for (let p = 0; p < passes; p++) for (let i = 1; i < x.length - 1; i++) {
    const nx = (x[i - 1] + 2 * x[i] + x[i + 1]) / 4;
    const nz = (z[i - 1] + 2 * z[i] + z[i + 1]) / 4;
    const dx = nx - px[i];
    const dz = nz - pz[i];
    const k = Math.min(1, limit / Math.max(1e-6, Math.hypot(dx, dz)));
    x[i] = px[i] + dx * k;
    z[i] = pz[i] + dz * k;
  }
  return [x, z];
}

/** vx/vz：障碍物自己的速度，静止的可以不填 */
export interface Obstacle { x: number; y: number; z: number; r: number; vx?: number; vz?: number; /** 人：要慢到不伤人 */ live?: boolean }

/** 把“去哪里、开多快”变成方向盘和油门 */
export class Driver {
  path: Path | null = null;
  at = 0;
  readonly input: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  /** 避障产生的横向偏移（+左）与限速 */
  private dodge = 0;
  private slow = 99;
  private stuck = 0;
  private reverse = 0;
  private reverseSteer = 0;
  /** 连续卡住的次数 */
  jams = 0;
  /** 比路线建议的车速快多少（倍率） */
  pace = 1;

  constructor(readonly car: VehiclePhysics) {}

  follow(p: Path | null) { this.path = p; this.at = 0; if (p) this.advance(true); }

  private advance(full = false) {
    const p = this.path!;
    const { x, z } = this.car.pos;
    let best = Infinity;
    const end = full ? p.x.length : Math.min(p.x.length, this.at + 24);
    let k = this.at;
    for (let i = this.at; i < end; i++) {
      const d = (p.x[i] - x) ** 2 + (p.z[i] - z) ** 2;
      if (d < best) { best = d; k = i; }
    }
    this.at = k;
    return Math.sqrt(best);
  }
  get remaining() { return this.path ? this.path.length - this.path.d[this.at] : 0; }

  /** 低频：观察前方障碍，决定往哪边绕 */
  avoid(list: Obstacle[]) {
    const { car } = this;
    const v = Math.max(0, car.speed);
    const hw = car.spec.width / 2;
    let dodge = 0;
    let slow = 99;
    for (const o of list) {
      const dx = o.x - car.pos.x;
      const dz = o.z - car.pos.z;
      const { vx = 0, vz = 0 } = o;
      // 只看相对速度：同向行驶的车不必急刹，对向来车要早点让
      const away = vx * car.fwd.x + vz * car.fwd.z;
      const closing = v - away;
      const range = 7 + Math.max(0, closing) * 1.1;
      if (dx * dx + dz * dz > range * range || Math.abs(o.y - car.pos.y) > 3) continue;
      const f = dx * car.fwd.x + dz * car.fwd.z - car.spec.length / 2;
      if (f < -1 || f > range) continue;
      const eta = clamp(f / Math.max(4, closing), 0, 1.2);
      const l = dx * car.left.x + dz * car.left.z + (vx * car.left.x + vz * car.left.z) * eta;
      const need = hw + o.r + 0.5 - Math.abs(l);
      if (need <= 0) continue;
      const w = 1 - clamp01(f / range) * 0.7;
      dodge += (l > 0 ? -1 : 1) * (need + 0.4) * w;
      if (need > 0.7) slow = Math.min(slow, Math.max(o.live ? 1.5 : 5, Math.max(0, away) + f * 1.5));
    }
    this.dodge = clamp(dodge, -4, 4);
    this.slow = slow;
  }

  /** 直接指定绕行量（+左）与限速，由上层自己择线时用 */
  steerOff(left: number, cap: number) { this.dodge = left; this.slow = cap; }
  /** 最远看到前方多少米 */
  far = 24;
  /** 眼下避障给出的限速 */
  get cap() { return this.slow; }

  /** 沿路径行驶；返回离路径的距离 */
  onPath(limit: number) {
    if (!this.path) { this.halt(); return 0; }
    const p = this.path;
    const off = this.advance();
    const v = Math.max(0, this.car.speed);
    const look = clamp(4.5 + v * 0.42, 5, this.far);
    let i = this.at;
    while (i < p.x.length - 1 && p.d[i] - p.d[this.at] < look) i++;
    // 路线走完了还没有新路线：直行减速，不要回头去够终点
    if (i === p.x.length - 1 && (p.x[i] - this.car.pos.x) * this.car.fwd.x + (p.z[i] - this.car.pos.z) * this.car.fwd.z < 1) {
      const n = this.input;
      n.steer = 0; n.throttle = 0; n.handbrake = false; n.brake = v > 8 ? 0.35 : 0;
      if (v > 8) return off;
    }
    const slowFor = Math.min(p.v[this.at], p.v[Math.min(p.v.length - 1, this.at + 2)]) * this.pace;
    this.toward(p.x[i], p.z[i], Math.min(limit, slowFor), true);
    return off;
  }

  /** 朝一个点开 */
  toward(tx: number, tz: number, speed: number, dodge = true) {
    const { car, input } = this;
    const dt = 1 / 60;
    let dx = tx - car.pos.x;
    let dz = tz - car.pos.z;
    if (dodge) { dx += car.left.x * this.dodge; dz += car.left.z * this.dodge; speed = Math.min(speed, this.slow); }
    const f = dx * car.fwd.x + dz * car.fwd.z;
    const l = dx * car.left.x + dz * car.left.z;
    const d = Math.max(2, Math.hypot(f, l));
    const a = Math.atan2(l, f);
    const L = car.spec.axleF + car.spec.axleR;
    const v = car.speed;
    input.handbrake = false;

    // 卡住：倒车，方向反打
    if (this.reverse > 0) {
      this.reverse -= dt;
      input.throttle = 0;
      input.brake = 1;
      input.steer = this.reverseSteer;
      if (this.reverse <= 0) this.stuck = 0;
      return;
    }
    if (speed > 3 && Math.abs(v) < 1) this.stuck += dt; else this.stuck = Math.max(0, this.stuck - dt * 2);
    if (this.stuck > 1.1) { this.reverse = 1.3; this.reverseSteer = -Math.sign(l || 1); this.jams++; }
    if (v > 9) this.jams = 0;

    // 目标在身后：低速时倒着调头，高速时手刹甩头
    if (Math.abs(a) > 2.1 && Math.abs(v) < 7 && speed > 2) {
      if (d > 9) { input.throttle = 0.75; input.brake = 0; input.steer = Math.sign(a); if (v > 4) input.handbrake = true; return; }
    }
    // 高速时轮胎侧滑，实际转得比方向盘给的少：按“想转多弯”与“正在转多弯”的差补方向，否则会慢慢漂出弯道
    const bend = (2 * Math.sin(clamp(a, -1.5, 1.5))) / clamp(d, 4, 40);
    const now = v > 8 ? car.body.angvel().y / v : bend;
    const want = Math.atan(L * (bend + clamp(bend - now, -0.03, 0.03) * 3 * clamp01((v - 12) / 20)));
    input.steer = clamp((want / Math.max(0.05, car.steerLimit)) * 1.15, -1, 1);
    if (v < -0.5) input.steer = -input.steer;
    // 转角很大时收油
    const target = Math.min(speed, lerp(speed, 9, clamp01((Math.abs(a) - 0.5) / 0.9)));
    const e = target - v;
    input.throttle = e > 0 ? clamp(0.25 + e * 0.3, 0, 1) : 0;
    input.brake = e < -1 ? clamp((-e - 0.5) * 0.22, 0, 1) : 0;
    // 刹停后不要变成倒车
    if (v < 1.4) input.brake = 0;
    if (target < 0.6) { input.throttle = 0; input.brake = v > 1.4 ? 0.8 : 0; input.handbrake = v < 3; }
    if (Math.abs(a) > 1 && v > 11 && v < 22 && speed > 8) input.handbrake = true;
  }
  halt() { const i = this.input; i.throttle = 0; i.steer = 0; i.brake = this.car.speed > 1.4 ? 0.9 : 0; i.handbrake = Math.abs(this.car.speed) < 4; }
}
