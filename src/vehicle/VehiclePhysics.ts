import { COND } from '../core/conditions';
import { Quaternion, Vector3 } from 'three';
import { approach, clamp, clamp01, damp, lerp, smoothstep } from '../core/math';
import { GROUPS, type Physics, RAPIER, STEP_DT, type Surface } from '../core/physics';
import { Damage } from './damage';
import { Hull } from './Hull';
import type { VehicleSpec } from './specs';

/**
 * 射线悬挂 + 滑移角轮胎模型。
 * 车身局部坐标：+Z 向前，+Y 向上，+X 向左；原点在静止时的地面高度，与车模一致。
 */

export interface DriveInput { throttle: number; brake: number; steer: number; handbrake: boolean }
export interface Wheel {
  front: boolean;
  left: boolean;
  /** 悬挂固定点（局部） */
  hard: Vector3;
  contact: boolean;
  /** 当前悬挂长度 */
  length: number;
  compression: number;
  point: Vector3;
  normal: Vector3;
  surface: Surface;
  load: number;
  spin: number;
  spinRate: number;
  steer: number;
  /** 打滑程度 0..1，用于胎痕、烟和声音 */
  slip: number;
  /** 抓地系数（警车按级别略有加成） */
  grip: number;
  /** 爆胎：抓地下降、半径变小、滚动阻力变大 */
  flat: boolean;
}

const FWD = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);
const LEFT = new Vector3(1, 0, 0);
const SURFACE_GRIP: Record<Surface, number> = { asphalt: 1, dirt: 0, grass: 0, hard: 0.9 };

const _q = new Quaternion();
const FLAT_RADIUS = 0.84;
const FLAT_GRIP = 0.6;

const v = { a: new Vector3(), b: new Vector3(), c: new Vector3(), r: new Vector3(), vel: new Vector3(), wf: new Vector3(), ws: new Vector3(), f: new Vector3(), p: new Vector3() };

export class VehiclePhysics {
  readonly body: InstanceType<typeof RAPIER.RigidBody>;
  /** 在警察眼里有多显眼（倍率）：夜里关灯、雨雾天会低一些 */
  exposure = 1;
  readonly wheels: Wheel[] = [];
  readonly pos = new Vector3();
  readonly rot = new Quaternion();
  readonly prevPos = new Vector3();
  readonly prevRot = new Quaternion();
  readonly vel = new Vector3();
  readonly ang = new Vector3();
  readonly fwd = new Vector3(0, 0, 1);
  readonly up = new Vector3(0, 1, 0);
  readonly left = new Vector3(1, 0, 0);

  /** 沿车头方向的速度 m/s */
  speed = 0;
  /** 车身侧偏角 */
  sideslip = 0;
  steerInput = 0;
  /** 当前车速下方向打满对应的前轮转角 */
  steerLimit = 0.5;
  steer = 0;
  throttle = 0;
  braking = 0;
  handbrake = false;
  reversing = false;
  gear = 1;
  rpm = 0.12;
  shifting = 0;
  grounded = 0;
  airTime = 0;
  /** 本步撞击强度（速度突变 m/s） */
  impact = 0;
  readonly impactDir = new Vector3();
  latAccel = 0;
  longAccel = 0;
  /** 摩托倾角（只影响画面） */
  lean = 0;
  /** 动力倍率：警车追赶时使用 */
  boost = 1;
  /** 损坏带来的动力折扣与跑偏（只有玩家的车会用到） */
  health = 1;
  pull = 0;
  readonly damage: Damage;
  /** 船才有：浮力、水阻和推力 */
  readonly hull: Hull | null;
  /** 最近一次撞击在车身上的位置（局部） */
  readonly hitAt = new Vector3();

  private readonly k: number;
  private readonly c: number;
  private readonly rest: number;
  readonly inertia: Vector3;
  readonly drag: number;
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private readonly expected = new Vector3();
  readonly gravity: number;

  constructor(readonly physics: Physics, readonly spec: VehicleSpec) {
    const s = spec;
    this.damage = new Damage(spec);
    this.hull = spec.boat ? new Hull(this) : null;
    this.gravity = -physics.world.gravity.y;
    const desc = RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true).setCanSleep(false).setLinearDamping(0).setAngularDamping(0.35);
    const k = s.bike ? 1.5 : 1;
    this.inertia = new Vector3(
      (s.mass / 12) * (s.height ** 2 + s.length ** 2) * k,
      (s.mass / 12) * (s.width ** 2 + s.length ** 2) * (s.bike ? 1.8 : 1.05),
      (s.mass / 12) * (s.width ** 2 + s.height ** 2) * (s.bike ? 3 : 1.7),
    );
    desc.setAdditionalMassProperties(s.mass, { x: 0, y: s.comY, z: 0 }, this.inertia, { x: 0, y: 0, z: 0, w: 1 });
    this.body = physics.world.createRigidBody(desc);
    this.colliders();

    const w = 2 * Math.PI * s.suspHz;
    const m = s.mass / 4;
    this.k = m * w * w;
    this.c = 2 * s.suspDamp * m * w;
    const sag = (m * this.gravity) / this.k;
    this.rest = s.travel * 0.55 + sag;
    for (const front of [true, false]) for (const left of [true, false]) {
      this.wheels.push({
        front, left,
        hard: new Vector3((left ? 1 : -1) * (s.track / 2), s.wheelR + this.rest - sag, front ? s.axleF : -s.axleR),
        contact: false, length: this.rest - sag, compression: sag, point: new Vector3(), normal: new Vector3(0, 1, 0), surface: 'asphalt',
        load: 0, spin: 0, spinRate: 0, steer: 0, slip: 0, grip: 1, flat: false,
      });
    }
    // 由极速反推空气阻力
    const vm = s.topSpeed / 3.6;
    const f = (s.mass * s.pull * s.powerSpeed) / vm;
    this.drag = Math.max(0.05, (f - s.mass * 0.16) / (vm * vm));
  }

  private colliders() {
    const { spec: s } = this;
    const add = (d: InstanceType<typeof RAPIER.ColliderDesc>) => {
      d.setDensity(0).setFriction(0.18).setRestitution(0.12).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min).setCollisionGroups(GROUPS.vehicle);
      this.physics.world.createCollider(d, this.body);
    };
    if (this.hull) { this.hull.shapes().forEach(add); return; }
    const hw = s.width / 2;
    const hl = s.length / 2;
    const y0 = s.clearance + (s.bike ? 0.1 : 0.06);
    const y1 = s.bike ? 0.85 : s.clearance + (s.height - s.clearance) * 0.56;
    // 俯视为切角矩形：蹭护栏时会滑开而不是卡死
    const cut = s.bike ? 0.24 : 0.42;
    const pts: number[] = [];
    for (const [y, k] of [[y0, 0.94], [(y0 + y1) / 2, 1], [y1, 0.96]] as const) {
      for (const sx of [1, -1]) for (const sz of [1, -1]) {
        pts.push(sx * hw * k, y, sz * (hl - cut * 1.6), sx * (hw - cut) * k, y, sz * hl * (y === y0 ? 0.965 : 1));
      }
    }
    add(RAPIER.ColliderDesc.convexHull(new Float32Array(pts))!);
    const top = s.bike ? 1.5 : s.height;
    const cw = s.bike ? 0.2 : hw * 0.78;
    const cl = s.bike ? 0.35 : hl * 0.42;
    add(RAPIER.ColliderDesc.roundCuboid(cw - 0.08, (top - y1) / 2 - 0.02, cl - 0.08, 0.08).setTranslation(0, (top + y1) / 2 - 0.06, s.bike ? -0.1 : -hl * 0.08));
  }

  /** 扎破一个轮胎；摩托前后各算一个 */
  puncture(i: number) {
    if (this.spec.boat) return false;
    const list = this.spec.bike ? [i & 2, (i & 2) + 1] : [i];
    let hit = false;
    for (const k of list) if (!this.wheels[k].flat) { this.wheels[k].flat = true; hit = true; }
    return hit;
  }
  repair() { for (const w of this.wheels) w.flat = false; this.damage.repair(); }
  get flats() { return this.wheels.filter((w) => w.flat).length / (this.spec.bike ? 2 : 1); }
  /** 爆胎后车轮的有效半径 */
  radius(w: Wheel) { return this.spec.wheelR * (w.flat ? FLAT_RADIUS : 1); }

  place(x: number, y: number, z: number, yaw: number) {
    const q = this.rot.setFromAxisAngle(UP, yaw);
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steer = this.steerInput = this.lean = 0;
    this.gear = 1;
    this.sync();
    this.prevPos.copy(this.pos);
    this.prevRot.copy(this.rot);
    this.expected.set(0, 0, 0);
  }

  /** 放好之后以某个速度出发 */
  launch(speed: number) {
    this.body.setLinvel({ x: this.fwd.x * speed, y: 0, z: this.fwd.z * speed }, true);
    this.sync();
  }

  private sync() {
    const t = this.body.translation();
    const r = this.body.rotation();
    const l = this.body.linvel();
    const a = this.body.angvel();
    this.pos.set(t.x, t.y, t.z);
    this.rot.set(r.x, r.y, r.z, r.w);
    this.vel.set(l.x, l.y, l.z);
    this.ang.set(a.x, a.y, a.z);
    this.fwd.copy(FWD).applyQuaternion(this.rot);
    this.up.copy(UP).applyQuaternion(this.rot);
    this.left.copy(LEFT).applyQuaternion(this.rot);
    this.speed = this.vel.dot(this.fwd);
  }

  /** 物理步之前调用：计算并施加所有力 */
  pre(input: DriveInput) {
    const dt = STEP_DT;
    const { spec: s } = this;
    this.prevPos.copy(this.pos);
    this.prevRot.copy(this.rot);
    this.sync();
    const speed = this.speed;
    const abs = Math.abs(speed);
    const lat = this.vel.dot(this.left);
    this.sideslip = abs > 2 ? Math.atan2(lat, abs) : 0;

    if (this.hull) { this.expected.set(0, -this.gravity * dt, 0); this.hull.pre(input); return; }

    // ── 油门 / 刹车 / 倒车 ──
    let drive = input.throttle;
    let brake = input.brake;
    if (brake > 0.05 && speed < 1.2 && input.throttle < 0.05) this.reversing = true;
    if (input.throttle > 0.05 || speed > 1.6) this.reversing = false;
    if (this.reversing) {
      drive = -brake * clamp01(1 - abs / 11) * 0.62;
      brake = 0;
    } else if (input.throttle > 0.05 && speed < -0.8) {
      brake = input.throttle;
      drive = 0;
    }
    this.throttle = damp(this.throttle, Math.abs(drive), 14, dt);
    this.braking = brake;
    this.handbrake = input.handbrake;

    // ── 转向：按车速限制转角，并在侧滑时自动回正一部分 ──
    const target = clamp(input.steer, -1, 1);
    const fast = smoothstep(8, 45, abs);
    const same = target !== 0 && Math.sign(target) === Math.sign(this.steerInput || target);
    this.steerInput = approach(this.steerInput, target, dt * (same ? lerp(6.5, 3.6, fast) : lerp(11, 8, fast)));
    const L = s.axleF + s.axleR;
    const max = (s.steerMax * Math.PI) / 180;
    const limit = Math.min(max, Math.atan((L * s.gripF * this.gravity * 0.92) / Math.max(1, speed * speed)) + 0.115);
    this.steerLimit = limit;
    const yawRate = this.ang.dot(this.up);
    const align = abs > 4 && speed > 0 ? Math.atan2(lat + yawRate * s.axleF, abs) : 0;
    const drifting = smoothstep(0.12, 0.3, Math.abs(this.sideslip));
    const want = clamp(this.steerInput * limit + align * lerp(0.28, 0.72, drifting) + this.pull * smoothstep(3, 12, abs), -max, max);
    this.steer = damp(this.steer, want, 22, dt);

    // ── 变速箱（决定声浪与换挡顿挫）──
    this.gearbox(abs, drive, dt);

    // ── 悬挂 ──
    const com = v.c.set(0, s.comY, 0).applyQuaternion(this.rot).add(this.pos);
    this.grounded = 0;
    let frontC = 0;
    let rearC = 0;
    for (const w of this.wheels) {
      const o = v.a.copy(w.hard).applyQuaternion(this.rot).add(this.pos);
      this.ray.origin = { x: o.x, y: o.y, z: o.z };
      this.ray.dir = { x: -this.up.x, y: -this.up.y, z: -this.up.z };
      const radius = this.radius(w);
      const reach = this.rest + radius;
      const hit = this.physics.world.castRayAndGetNormal(this.ray, reach, false, undefined, GROUPS.ray);
      const was = w.length;
      w.contact = false;
      if (hit) {
        w.normal.set(hit.normal.x, hit.normal.y, hit.normal.z);
        if (w.normal.dot(this.up) > 0.35) {
          w.contact = true;
          w.length = hit.timeOfImpact - radius;
          w.point.copy(o).addScaledVector(this.up, -hit.timeOfImpact);
          w.surface = this.physics.surface(hit.collider.handle);
        }
      }
      if (!w.contact) {
        w.length = approach(w.length, this.rest, dt * 3.5);
        w.compression = 0;
        w.load = 0;
        continue;
      }
      this.grounded++;
      if (w.front) frontC++; else rearC++;
      w.compression = this.rest - w.length;
      const rate = clamp((was - w.length) / dt, -5, 5);
      let f = this.k * w.compression + this.c * rate * (rate > 0 ? 0.8 : 1.15);
      const over = w.compression - s.travel;
      if (over > 0) f += this.k * 4 * over;
      w.load = clamp(f, 0, s.mass * this.gravity * 1.6);
    }
    this.airTime = this.grounded ? 0 : this.airTime + dt;

    // 防倾杆
    const anti = this.k * 0.4;
    for (const i of [0, 2]) {
      const a = this.wheels[i];
      const b = this.wheels[i + 1];
      if (!a.contact || !b.contact) continue;
      const d = (a.compression - b.compression) * anti;
      a.load = Math.max(0, a.load + d);
      b.load = Math.max(0, b.load - d);
    }

    // ── 轮胎力 ──
    const driven = s.drive === 'awd' ? 4 : 2;
    const engine = this.engineForce(abs) * drive * (this.shifting > 0 ? 0.35 : 1);
    this.expected.set(0, -this.gravity * dt, 0);
    for (const w of this.wheels) {
      w.steer = w.front ? this.steer : 0;
      const isDriven = s.drive === 'awd' || (s.drive === 'fwd') === w.front;
      const locked = input.handbrake && !w.front;
      if (!w.contact) {
        w.slip = damp(w.slip, 0, 8, dt);
        const free = locked ? 0 : isDriven && drive ? (Math.sign(drive) * Math.max(abs, 25)) / s.wheelR : w.spinRate;
        w.spinRate = damp(w.spinRate, free, 3, dt);
        w.spin += w.spinRate * dt;
        continue;
      }
      const n = w.normal;
      const wf = v.wf.copy(this.fwd).applyAxisAngle(this.up, w.steer);
      wf.addScaledVector(n, -wf.dot(n)).normalize();
      const ws = v.ws.crossVectors(n, wf);
      const r = v.r.copy(w.point).sub(com);
      const vel = v.vel.copy(this.ang).cross(r).add(this.vel);
      const vF = vel.dot(wf);
      const vS = vel.dot(ws);

      const off = SURFACE_GRIP[w.surface] || (w.surface === 'dirt' ? lerp(s.offroad, 1, 0.45) : s.offroad);
      const mu = (w.front ? s.gripF : s.gripR) * off * w.grip * (w.flat ? FLAT_GRIP : 1) * COND.grip;
      const N = w.load;
      const peak = mu * N;

      // 侧向：滑移角曲线，峰值后缓慢下降
      const alpha = Math.atan2(vS, Math.max(Math.abs(vF), 2.2));
      const x = Math.abs(alpha) / (w.surface === 'asphalt' ? 0.135 : 0.21);
      const curve = x < 1 ? x * (1.5 - 0.5 * x * x) : Math.max(0.78, 1 - 0.09 * (x - 1));
      const meff = 1 / (1 / s.mass + r.clone().cross(ws).lengthSq() / this.inertia.y);
      const capS = (Math.abs(vS) * meff * 0.42) / dt;
      // 后驱车大油门出弯时后轮会让出一部分侧向抓地，可以带出动力滑移
      const power = s.drive === 'rwd' && !w.front && !s.bike
        ? 1 - 0.3 * clamp01(drive) * Math.abs(this.steerInput) * (1 - smoothstep(20, 42, abs)) : 1;
      let fS = -Math.sign(vS) * Math.min(curve * peak * (locked ? s.slide : power), capS);

      // 纵向
      let fL = 0;
      let slip = 0;
      const capF = (Math.abs(vF) * s.mass * 0.3) / dt;
      if (locked) {
        fL = -Math.sign(vF) * Math.min(peak * 0.62, capF);
        slip = clamp01(abs / 8);
      } else {
        if (isDriven) {
          const e = engine / driven;
          const room = Math.sqrt(Math.max(peak * peak - fS * fS * 0.72, (peak * 0.3) ** 2));
          if (Math.abs(e) > room) slip = clamp01((Math.abs(e) - room) / (peak * 0.35 + 1)) * 0.9;
          fL += clamp(e, -room, room);
        }
        if (brake > 0) {
          const b = (s.brake * s.mass * brake * (w.front ? 0.3 : 0.2));
          const room = Math.sqrt(Math.max(peak * peak - fS * fS * 0.8, (peak * 0.25) ** 2));
          if (b > room && abs > 6) slip = Math.max(slip, clamp01((b - room) / (peak * 0.5)));
          fL -= Math.sign(vF) * Math.min(b, room, capF);
        } else if (Math.abs(drive) < 0.03) {
          // 松油门的发动机制动；几乎停住时驻车
          const coast = abs < 1 ? s.mass * 0.25 * 1.6 : s.mass * 0.25 * 0.75;
          fL -= Math.sign(vF) * Math.min(coast, capF);
        }
        // 草地与土路的滚动阻力
        const soft = w.surface === 'grass' ? (1.02 - s.offroad) * 3.2 : w.surface === 'dirt' ? (1.02 - s.offroad) * 1.1 : 0.05;
        // 爆胎后轮圈拖地：越快阻力越大
        const drag = w.flat ? 1.1 + abs * 0.085 : 0;
        fL -= Math.sign(vF) * Math.min(s.mass * 0.25 * (soft + drag), capF);
      }
      const total = Math.hypot(fS, fL);
      if (total > peak * 1.04) { const q = (peak * 1.04) / total; fS *= q; fL *= q; }
      if (!Number.isFinite(fS + fL)) { fS = 0; fL = 0; }

      const sideSlip = abs > 3 ? smoothstep(0.17, 0.5, Math.abs(alpha)) : 0;
      w.slip = damp(w.slip, Math.max(slip, sideSlip), 16, dt);
      const roll = locked ? 0 : vF / s.wheelR + Math.sign(drive) * slip * 40;
      w.spinRate = damp(w.spinRate, roll, 30, dt);
      w.spin += w.spinRate * dt;

      // 悬挂力沿法线作用在接地点；轮胎力的作用点抬高，减少侧倾
      this.push(v.f.copy(n).multiplyScalar(N * dt), v.p.copy(w.point));
      const h = com.clone().sub(w.point).dot(this.up);
      this.push(v.f.copy(ws).multiplyScalar(fS * dt), v.p.copy(w.point).addScaledVector(this.up, h * (1 - s.roll)));
      this.push(v.f.copy(wf).multiplyScalar(fL * dt), v.p.copy(w.point).addScaledVector(this.up, h * 0.62));
    }

    // ── 空气阻力与下压力 ──
    const vv = this.vel.length();
    this.push(v.f.copy(this.vel).multiplyScalar(-this.drag * vv * dt), v.p.copy(com));
    if (this.grounded > 2) this.push(v.f.copy(this.up).multiplyScalar(-s.mass * 0.0011 * speed * speed * dt), v.p.copy(com));

    // ── 车身稳定 ──
    if (this.grounded >= 2) {
      const cap = (((frontC && rearC ? 1 : 0.4) * s.gripF * this.gravity) / Math.max(4, abs)) * 0.98;
      const wantYaw = clamp((speed * Math.tan(this.steer)) / L, -cap, cap);
      const assist = input.handbrake ? 0.15 : lerp(3.4, 1.0, drifting);
      const t = (wantYaw - yawRate) * this.inertia.y * assist * dt * smoothstep(1.5, 7, abs);
      this.twist(this.up, t);
      if (s.bike) this.upright(26, 9, dt);
    } else if (this.grounded === 0) {
      // 腾空时缓慢放平，并允许少量空中修正
      this.upright(s.bike ? 9 : 2.6, s.bike ? 4 : 1.1, dt);
      this.twist(this.up, this.steerInput * this.inertia.y * 0.7 * dt);
    } else if (s.bike) this.upright(18, 7, dt);

    // 摩托按侧向加速度压弯
    if (s.bike) {
      const g = clamp((speed * yawRate) / this.gravity, -1.35, 1.35);
      this.lean = damp(this.lean, -Math.atan(g) * 0.92, 7, dt);
    }
  }

  private engineForce(abs: number) {
    const s = this.spec;
    return s.mass * s.pull * this.boost * this.health * Math.min(1, (s.powerSpeed * this.boost) / Math.max(abs, 0.1));
  }
  push(impulse: Vector3, at: Vector3) {
    this.body.applyImpulseAtPoint(impulse, at, true);
    this.expected.addScaledVector(impulse, 1 / this.spec.mass);
  }
  twist(axis: Vector3, amount: number) {
    this.body.applyTorqueImpulse({ x: axis.x * amount, y: axis.y * amount, z: axis.z * amount }, true);
  }
  /** 把车身向上方向拉回竖直（摩托全程使用，汽车仅腾空时） */
  upright(gain: number, damping: number, dt: number) {
    const tilt = v.b.copy(this.up).cross(UP);
    // 只修正侧倾和俯仰，不影响航向
    const w = v.a.copy(this.ang).addScaledVector(this.up, -this.ang.dot(this.up));
    const pitchOnly = this.spec.bike && this.grounded > 0;
    const t = tilt.multiplyScalar(gain).addScaledVector(w, -damping);
    if (pitchOnly) {
      // 着地时俯仰交给悬挂，只扶正侧倾
      const roll = t.dot(this.fwd);
      this.twist(this.fwd, roll * this.inertia.z * dt);
    } else this.twist(t, this.inertia.z * dt * (this.spec.bike ? 1.2 : 1.6));
  }

  private gearbox(abs: number, drive: number, dt: number) {
    const s = this.spec;
    const vm = s.topSpeed / 3.6;
    const top = (g: number) => vm * 1.04 * ((g / s.gears) ** 1.25 * 0.86 + 0.14 * (g / s.gears));
    if (this.shifting > 0) this.shifting -= dt;
    else if (!this.reversing) {
      if (this.gear < s.gears && abs > top(this.gear) * 0.965 && drive > 0) { this.gear++; this.shifting = 0.16; }
      else if (this.gear > 1 && abs < top(this.gear - 1) * (drive > 0.8 ? 0.8 : 0.62)) this.gear--;
    }
    const rear = this.wheels.length ? Math.max(this.wheels[2].slip, this.wheels[3].slip) : 0;
    const base = this.reversing ? abs / 11 : abs / top(this.gear);
    const flare = rear * clamp01(drive) * 0.5 * (1 - clamp01(base));
    const free = this.grounded ? 0 : clamp01(drive) * 0.4;
    const target = clamp(0.14 + 0.86 * base + flare + free + (abs < 3 ? clamp01(drive) * 0.22 : 0), 0.12, 1.03);
    this.rpm = damp(this.rpm, this.shifting > 0 ? target * 0.86 : target, this.shifting > 0 ? 26 : 15, dt);
  }

  /** 物理步之后调用：同步状态并检测撞击 */
  post() {
    const px = this.vel.x; const py = this.vel.y; const pz = this.vel.z;
    const before = this.speed;
    this.sync();
    const d = v.a.set(this.vel.x - px, this.vel.y - py, this.vel.z - pz);
    this.longAccel = (this.speed - before) / STEP_DT;
    this.latAccel = d.dot(this.left) / STEP_DT;
    d.sub(this.expected);
    this.impact = d.length();
    this.impactDir.copy(d).multiplyScalar(this.impact > 0 ? 1 / this.impact : 0);
    if (this.impact > 1.8) this.crumple();
  }

  /** 找出撞在哪里，记到车身上 */
  private crumple() {
    const { spec: s, impactDir: d } = this;
    const q = _q.copy(this.rot).invert();
    const dir = v.b.copy(d).applyQuaternion(q);
    // 落地时力从轮子来，不算撞车
    if (dir.y > 0.8 && this.up.y > 0.5) return;
    const { world } = this.physics;
    let n = 0;
    const at = this.hitAt.set(0, 0, 0);
    for (let i = 0; i < this.body.numColliders(); i++) {
      const c = this.body.collider(i);
      world.contactPairsWith(c, (o) => world.contactPair(c, o, (m) => {
        for (let k = 0; k < m.numSolverContacts(); k++) { const p = m.solverContactPoint(k); if (p) { at.x += p.x; at.y += p.y; at.z += p.z; n++; } }
      }));
    }
    if (n) at.multiplyScalar(1 / n).sub(this.pos).applyQuaternion(q);
    // 查不到接触点时，按受力方向推算
    else at.set(clamp(-dir.x * 2, -1, 1) * s.width * 0.5, s.height * 0.4, clamp(-dir.z * 2, -1, 1) * s.length * 0.5);
    this.damage.hit(at, dir, this.impact);
  }

  get kmh() { return Math.abs(this.speed) * 3.6; }
  get upsideDown() { return this.up.y < 0.25; }
  dispose() { this.physics.world.removeRigidBody(this.body); }
}
