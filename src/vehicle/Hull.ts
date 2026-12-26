import { Vector3 } from 'three';
import { approach, clamp, clamp01, damp, lerp, smoothstep } from '../core/math';
import { RAPIER, STEP_DT } from '../core/physics';
import { waterAt } from '../foot/water';
import type { DriveInput, VehiclePhysics } from './VehiclePhysics';

/** 五个浮力点：占多少重量、横向纵向在哪（船长、船宽的倍数）、船底有多深 */
const FLOATS = [
  { w: 0.14, x: 0, z: 0.42, y: -0.18 },
  { w: 0.22, x: 0.33, z: 0.14, y: -0.34 }, { w: 0.22, x: -0.33, z: 0.14, y: -0.34 },
  { w: 0.21, x: 0.36, z: -0.29, y: -0.34 }, { w: 0.21, x: -0.36, z: -0.29, y: -0.34 },
];
/** 静止时船底入水多深 */
const DRAFT = 0.34;
const _p = new Vector3(); const _r = new Vector3(); const _v = new Vector3(); const _f = new Vector3(); const _c = new Vector3(); const _side = new Vector3(); const _ahead = new Vector3();
const UP = new Vector3(0, 1, 0);

let clock = 0;
/** 水面的小波浪：画面上只有波纹，这里让船跟着颠 */
export const swell = (x: number, z: number, t = clock) => 0.05 * Math.sin(x * 0.31 + z * 0.23 + t * 1.5) + 0.035 * Math.sin(z * 0.52 - x * 0.17 + t * 2.1);
/** 每个物理步推进一次 */
export const tide = () => { clock += STEP_DT; };

/** 船体：浮力、滑行、水阻、舵 */
export class Hull {
  /** 入水的程度 0..1，离开水面为 0 */
  wet = 1;
  /** 船底擦着河床或岸坡 */
  aground = false;
  /** 船已经滑行起来的程度 */
  plane = 0;
  /** 进了多少水：炸坏的船会慢慢沉 */
  flood = 0;
  /** 刚刚拍回水面的力度，供水花和声音使用 */
  slap = 0;
  private air = 0;
  private bottom = 0;
  private look = 0;

  constructor(private readonly car: VehiclePhysics) {}

  /** 船壳的碰撞体：尖头、平尾 */
  shapes() {
    const { spec: s } = this.car;
    const w = s.width / 2; const l = s.length / 2;
    const pts: number[] = [];
    for (const [y, k, n] of [[-0.36, 0.55, 0.62], [0, 0.9, 0.86], [0.62, 0.98, 1]] as const) {
      for (const sx of [1, -1]) pts.push(sx * w * k, y, -l, sx * w * k, y, l * 0.2, sx * w * k * 0.72, y, l * 0.62 * n, sx * 0.12, y, l * n);
    }
    return [
      RAPIER.ColliderDesc.convexHull(new Float32Array(pts))!,
      RAPIER.ColliderDesc.roundCuboid(w * 0.6, (s.height - 0.7) / 2, l * 0.3, 0.08).setTranslation(0, (s.height + 0.5) / 2, -l * 0.1),
    ];
  }

  pre(input: DriveInput) {
    const { car } = this;
    const { spec: s } = car;
    const dt = STEP_DT;
    const m = s.mass;
    const g = car.gravity;
    const { speed } = car;
    const abs = Math.abs(speed);
    const lat = car.vel.dot(car.left);

    let drive = input.throttle;
    if (input.brake > 0.05 && input.throttle < 0.05) drive = -input.brake;
    car.reversing = drive < 0 && speed < 1;
    car.throttle = damp(car.throttle, Math.abs(drive), 9, dt);
    car.braking = drive < 0 && speed > 1 ? input.brake : 0;
    car.handbrake = input.handbrake;
    const target = clamp(input.steer, -1, 1);
    car.steerInput = approach(car.steerInput, target, dt * (target !== 0 && Math.sign(target) === Math.sign(car.steerInput || target) ? 3.4 : 6));
    car.steerLimit = 0.6;
    car.steer = car.steerInput * 0.6;

    // ── 浮力：每个点按入水深度往上托 ──
    this.flood = car.damage.dead ? Math.min(1.2, this.flood + dt * 0.14) : 0;
    const com = _c.set(0, s.comY, 0).applyQuaternion(car.rot).add(car.pos);
    const lift = (m * g) / DRAFT;
    let wet = 0;
    let rear = 0;
    car.grounded = 0;
    for (const f of FLOATS) {
      _p.set(f.x * s.width, f.y, f.z * s.length).applyQuaternion(car.rot).add(car.pos);
      const level = waterAt(_p.x, _p.z);
      const deep = level === null ? -1 : level + swell(_p.x, _p.z) - _p.y;
      if (deep <= 0) continue;
      car.grounded++;
      const k = clamp01(deep / DRAFT);
      wet += f.w * k;
      if (f.z < 0) rear += k * 0.5;
      const vy = _v.copy(car.ang).cross(_r.copy(_p).sub(com)).add(car.vel).y;
      // 拍下去时阻力大，抬起来时小；砸得再狠也有上限
      const n = clamp(lift * f.w * Math.min(deep, 1.15) * (1 - this.flood) - vy * f.w * m * (vy < 0 ? 5.4 : 3.6), 0, m * g * 2.4 * f.w * 2);
      car.push(_f.set(0, n * dt, 0), _p);
    }
    this.slap = 0;
    if (wet < 0.02) this.air += dt; else { if (this.air > 0.22) this.slap = clamp(-car.vel.y, 0, 12); this.air = 0; }
    car.airTime = this.air;
    this.wet = damp(this.wet, wet, 20, dt);
    const inWater = clamp01(wet * 2.4);

    // ── 离岸太近时才去量河床 ──
    if (--this.look <= 0) {
      this.look = 4;
      const y = car.physics.groundY(car.pos.x + car.fwd.x * s.length * 0.3, car.pos.y + 1.2, car.pos.z + car.fwd.z * s.length * 0.3);
      const y2 = car.physics.groundY(car.pos.x - car.fwd.x * s.length * 0.3, car.pos.y + 1.2, car.pos.z - car.fwd.z * s.length * 0.3);
      this.bottom = Math.max(y ?? -9, y2 ?? -9);
    }
    this.aground = this.bottom > car.pos.y - 0.55;
    if (this.aground) {
      // 冲上岸坡：越快刹得越狠，停下后还能慢慢滑回去
      const v = car.vel.length();
      const k = Math.min(v * 0.5, 17 * smoothstep(0.8, 6, v) * dt);
      if (v > 0.1) car.push(_f.copy(car.vel).multiplyScalar((-k * m) / v), com);
      if (!car.grounded) car.grounded = 1;
    }

    // ── 推力：螺旋桨在船尾水下 ──
    const prop = clamp01(rear * 1.6);
    const power = m * s.pull * car.boost * car.health * Math.min(1, (s.powerSpeed * car.boost) / Math.max(abs, 0.1));
    const turn = car.steerInput;
    const push = (drive >= 0 ? drive * power : drive * power * (speed > 1 ? 0.75 : 0.42) * (speed > 1 ? 1 : 1 - smoothstep(4, 8, abs))) * prop;
    const ahead = _ahead.copy(car.fwd).setY(0).normalize();
    const side = _side.set(ahead.z, 0, -ahead.x);
    _p.set(0, -0.3, -s.length * 0.47).applyQuaternion(car.rot).add(car.pos);
    car.push(_f.copy(ahead).multiplyScalar(push * dt), _p);

    // ── 滑行：速度起来后船头抬起、吃水变浅 ──
    this.plane = smoothstep(5, 17, speed) * inWater;
    const hump = Math.exp(-(((speed - 7) / 4) ** 2)) * clamp01(drive);
    car.push(_f.copy(UP).multiplyScalar(m * g * 0.52 * this.plane * dt), _p.set(0, 0, 0.55 + hump * 0.8).applyQuaternion(car.rot).add(car.pos));
    if (hump > 0.02 && inWater > 0) car.twist(car.left, -m * 2.1 * hump * inWater * dt);

    // ── 水阻：顺着船身小，横着大 ──
    if (inWater > 0) {
      const drag = car.drag * speed * abs + m * lerp(0.42, 0.1, this.plane) * speed * (Math.abs(drive) < 0.05 || speed * drive < 0 ? 1.15 : 0.12);
      const maxF = (abs * m * 0.4) / dt;
      car.push(_f.copy(ahead).multiplyScalar(-Math.sign(speed) * Math.min(Math.abs(drag), maxF) * inWater * dt), com);
      // 急转（空格）时船尾甩开，平时船底咬着水
      const bite = lerp(2.5, 2.1, this.plane) * (input.handbrake ? 0.5 : 1);
      const slide = clamp(lat * bite, -19, 19);
      car.push(_f.copy(side).multiplyScalar(-slide * m * inWater * dt), com);
      if (input.handbrake) car.push(_f.copy(ahead).multiplyScalar(-Math.sign(speed) * Math.min(4.2, abs * 2) * m * inWater * dt), com);
    }

    // ── 舵：有水流或有推力才管用 ──
    const flow = clamp(speed / 5, -1, 1);
    const jet = drive > 0 ? 0.5 * drive * (1 - this.plane) : 0;
    const top = Math.min(1.1, 18 / Math.max(6, abs)) * (input.handbrake && abs > 5 ? 1.45 : 1);
    const wantYaw = turn * clamp(flow * top + jet, -1.05, 1.5) * clamp01(prop * 1.4);
    const yawRate = car.ang.dot(car.up);
    car.twist(car.up, (wantYaw - yawRate) * car.inertia.y * (3.2 * inWater) * dt);

    // ── 压弯与扶正 ──
    if (inWater > 0) {
      // 转弯时船往里侧压
      const want = -turn * 0.32 * smoothstep(5, 16, abs);
      const roll = Math.asin(clamp(car.left.y, -1, 1));
      const rate = car.ang.dot(car.fwd);
      car.twist(car.fwd, ((want - roll) * 22 - rate * 5) * car.inertia.z * inWater * dt);
      car.twist(car.left, -car.ang.dot(car.left) * 1.8 * car.inertia.x * inWater * dt);
    }
    // 翻了的船自己会正回来
    if (car.up.y < 0.6) car.upright(7, 2.4, dt); else if (this.air > 0) car.upright(1.6, 1.2, dt);

    // ── 空气阻力 ──
    car.push(_f.copy(car.vel).multiplyScalar(-m * 0.0002 * car.vel.length() * dt), com);

    // ── 声浪：离开水面时发动机会空转 ──
    const vm = s.topSpeed / 3.6;
    const rev = 0.13 + Math.abs(drive) * 0.34 + 0.5 * clamp01(abs / vm) + (prop < 0.3 ? Math.abs(drive) * 0.3 : 0);
    car.rpm = damp(car.rpm, clamp(rev, 0.12, 1.03), 7, dt);
    car.gear = 1;
    car.lean = 0;
    for (const w of car.wheels) { w.contact = false; w.slip = 0; w.spinRate = damp(w.spinRate, drive * 40 + speed, 6, dt); w.spin += w.spinRate * dt; }
  }
}
