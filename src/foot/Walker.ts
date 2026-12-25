import { Vector3 } from 'three';
import { approach, clamp, damp, lerp, smoothstep, wrapAngle } from '../core/math';
import { GROUPS, type Physics, RAPIER, STEP_DT } from '../core/physics';
import { waterAt } from './water';

type Collider = InstanceType<typeof RAPIER.Collider>;
export const RADIUS = 0.3;
export const TALL = 1.78;
export const SHORT = 1.12;
const TOUCH = 0.1;
const GRAVITY = 9.81 * 1.6;
/** 游泳时脚底到水面的距离 */
const DRAFT = 1.32;
/** 一步能跨上的高度 */
const STEP = 0.42;
/** 再陡就站不住了 */
const STEEP = 0.62;
const _n = new Vector3();
const _ball = new RAPIER.Ball(0.16);
const _id = { x: 0, y: 0, z: 0, w: 1 };
const _down = { x: 0, y: -1, z: 0 };
const _ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, _down);

/** 会把人撞开的车：俯视矩形加速度 */
export interface CarBox { x: number; y: number; z: number; yaw: number; hw: number; hl: number; h: number; vx: number; vz: number }
export interface Bump { car: CarBox; speed: number; nx: number; nz: number }

/** 胶囊角色：玩家、下车的警察、被拉下车的司机共用。pos 是脚底位置 */
export class Walker {
  readonly pos = new Vector3();
  readonly prev = new Vector3();
  /** 实际速度（撞墙后会变小） */
  readonly vel = new Vector3();
  yaw = 0;
  prevYaw = 0;
  grounded = true;
  /** 0 站立 1 蹲下 */
  crouch = 0;
  wantCrouch = false;
  swimming = false;
  /** 倒地剩余时间；大于 0 时不受控制 */
  down = 0;
  /** 再也不会站起来 */
  out = false;
  airTime = 0;
  /** 落地瞬间的下落速度，供声音和摔伤使用 */
  landed = 0;
  /** 走过的距离，驱动步态 */
  stride = 0;
  private fall = 0;
  private height = TALL;
  private readonly collider: Collider;

  constructor(readonly physics: Physics, x: number, y: number, z: number, yaw = 0) {
    this.collider = physics.world.createCollider(RAPIER.ColliderDesc.capsule((TALL - STEP) / 2 - RADIUS, RADIUS).setCollisionGroups(GROUPS.person));
    this.place(x, y, z, yaw);
  }
  place(x: number, y: number, z: number, yaw = this.yaw) {
    this.pos.set(x, y, z);
    this.prev.copy(this.pos);
    this.yaw = this.prevYaw = yaw;
    this.vel.set(0, 0, 0);
    this.fall = this.airTime = this.down = this.landed = 0;
    this.out = this.swimming = false;
    this.climb = null;
    this.sync();
  }
  private sync() { this.collider.setTranslation({ x: this.pos.x, y: this.pos.y + (STEP + this.height) / 2, z: this.pos.z }); }
  /** 头顶高度（随下蹲变化） */
  get tall() { return this.down > 0 ? 0.4 : this.swimming ? DRAFT + 0.3 : TALL - (TALL - SHORT) * this.crouch; }
  get speed() { return Math.hypot(this.vel.x, this.vel.z); }

  jump(v = 5.1) {
    if (!this.grounded || this.swimming || this.down > 0) return false;
    this.fall = v;
    this.grounded = false;
    return true;
  }
  /** 被撞倒或扑倒 */
  knock(vx: number, vy: number, vz: number, seconds: number) {
    this.climb = null;
    this.vel.set(vx, 0, vz);
    this.fall = Math.max(this.fall, vy);
    if (vy > 0) this.grounded = false;
    this.down = Math.max(this.down, seconds);
  }
  turn(yaw: number, rate: number) { this.yaw = wrapAngle(this.yaw + clamp(wrapAngle(yaw - this.yaw), -rate * STEP_DT, rate * STEP_DT)); }

  /** 翻越身前的栏杆、矮墙、车头；没有能翻的返回 false */
  vault(yaw: number) {
    if (this.climb || this.down > 0 || (!this.grounded && !this.swimming)) return false;
    const { pos, physics } = this;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    let d: number | null = null;
    for (const h of [0.55, 0.95, 1.35]) {
      const q = physics.between(pos.x, pos.y + h, pos.z, pos.x + fx * 1.15, pos.y + h, pos.z + fz * 1.15, GROUPS.walk);
      if (q !== null && (d === null || q < d)) d = q;
    }
    if (d === null) return false;
    const over = (l: number, from: number) => {
      const t = physics.between(pos.x + fx * l, pos.y + from, pos.z + fz * l, pos.x + fx * l, pos.y - 2, pos.z + fz * l, GROUPS.walk);
      return t === null ? null : pos.y + from - t;
    };
    const top = over(d + 0.12, 2.35);
    if (top === null || top - pos.y < 0.45 || top - pos.y > 2.1) return false;
    // 上面要容得下人
    if (physics.between(pos.x, top + 0.35, pos.z, pos.x + fx * (d + 0.5), top + 0.35, pos.z + fz * (d + 0.5), GROUPS.walk) !== null) return false;
    if (physics.between(pos.x, pos.y + 1, pos.z, pos.x, top + 0.9, pos.z, GROUPS.walk) !== null) return false;
    // 薄的翻过去，厚的爬上去
    const far = over(d + 0.95, top - pos.y + 0.6);
    let thin = far === null || far < top - 0.3;
    let l = d + (thin ? 0.95 : 0.55);
    let land = far;
    // 车头这种齐腰高、不太厚的东西：直接翻到另一侧
    if (!thin && top - pos.y < 1.3) {
      for (let k = d + 1.3; k < d + 2.7; k += 0.2) {
        const g = over(k, top - pos.y + 0.6);
        if (g === null || g > top - 0.45) continue;
        if (physics.between(pos.x, top + 0.45, pos.z, pos.x + fx * (k + 0.5), top + 0.45, pos.z + fz * (k + 0.5), GROUPS.walk) !== null) break;
        thin = true;
        l = k + 0.35;
        land = g;
        break;
      }
    }
    this.climb = { t: 0, time: Math.max(0.34 + (top - pos.y) * 0.24, l / 3.6), x: pos.x, y: pos.y, z: pos.z, ex: pos.x + fx * d, ez: pos.z + fz * d, top, tx: pos.x + fx * l, ty: thin ? Math.max(top - 0.5, land ?? -99) : top, tz: pos.z + fz * l };
    this.yaw = yaw;
    return true;
  }
  climb: { t: number; time: number; x: number; y: number; z: number; ex: number; ez: number; top: number; tx: number; ty: number; tz: number } | null = null;
  private climbing(dt: number) {
    const c = this.climb!;
    c.t = Math.min(1, c.t + dt / c.time);
    // 先上到顶，再过去
    const a = smoothstep(0, 0.55, c.t);
    const b = smoothstep(0.42, 1, c.t);
    const x = lerp(lerp(c.x, c.ex, a * 0.7), c.tx, b);
    const z = lerp(lerp(c.z, c.ez, a * 0.7), c.tz, b);
    const y = lerp(lerp(c.y, c.top, a), c.ty, b ** 4);
    this.vel.set((x - this.pos.x) / dt, (y - this.pos.y) / dt, (z - this.pos.z) / dt);
    this.pos.set(x, y, z);
    this.sync();
    if (c.t < 1) return;
    this.climb = null;
    this.vel.set((c.tx - c.x) / c.time, 0, (c.tz - c.z) / c.time);
    this.fall = 0;
    this.grounded = true;
  }

  /** wx、wz：想要的水平速度；accel：加速度 */
  step(wx: number, wz: number, accel = 26) {
    const dt = STEP_DT;
    const { pos, vel } = this;
    this.prev.copy(pos);
    this.prevYaw = this.yaw;
    this.landed = 0;
    if (this.climb) { this.climbing(dt); return; }
    if (this.down > 0) {
      if (!this.out) this.down = Math.max(0, this.down - dt);
      else this.down = 1;
      wx = wz = 0;
      accel = this.grounded ? 9 : 0.5;
    } else if (!this.grounded && !this.swimming) accel *= 0.28;
    this.resize(dt);
    vel.x = approach(vel.x, wx, accel * dt);
    vel.z = approach(vel.z, wz, accel * dt);
    const level = waterAt(pos.x, pos.z);
    this.swimming = level !== null && pos.y < level - (this.swimming ? DRAFT - 0.25 : DRAFT - 0.05);
    if (this.swimming) {
      this.fall = damp(this.fall, (level! - DRAFT - pos.y) * 3, 6, dt);
      const k = Math.exp(-2.2 * dt);
      if (this.speed > 2.2) { vel.x *= k; vel.z *= k; }
    } else if (this.grounded && this.fall <= 0) this.fall = 0;
    else this.fall = Math.max(-38, this.fall - GRAVITY * dt);

    // 水平：离地 STEP 高的胶囊沿墙滑动，低矮的路缘自然跨过去
    const ctrl = this.physics.walker;
    ctrl.computeColliderMovement(this.collider, { x: vel.x * dt, y: 0, z: vel.z * dt }, undefined, GROUPS.walk);
    const m = ctrl.computedMovement();
    let mx = m.x;
    let mz = m.z;
    const was = this.grounded;
    let floor = this.ground(pos.x + mx, pos.z + mz);
    // 太陡的坡上不去；站在陡坡上会往下滑
    if (floor && _n.y < STEEP && !this.swimming) {
      const up = -(mx * _n.x + mz * _n.z);
      const l = Math.hypot(_n.x, _n.z);
      if (up > 0) { mx += (_n.x / (l * l)) * up; mz += (_n.z / (l * l)) * up; }
      if (was) { mx += (_n.x / l) * 3 * dt; mz += (_n.z / l) * 3 * dt; }
      floor = this.ground(pos.x + mx, pos.z + mz);
    }
    let y = pos.y + this.fall * dt;
    if (this.swimming) {
      if (floor && floor.y > y) y = Math.min(floor.y, pos.y + 2.4 * dt);
      this.grounded = false;
    } else if (this.fall > 0) {
      const top = pos.y + this.tall;
      if (this.physics.between(pos.x + mx, top - 0.3, pos.z + mz, pos.x + mx, top + this.fall * dt + 0.05, pos.z + mz, GROUPS.walk) !== null) { this.fall = 0; y = pos.y; }
      this.grounded = false;
    } else {
      const reach = was ? floor && floor.y > pos.y - STEP : floor && y <= floor.y;
      if (reach) {
        if (!was) this.landed = -this.fall;
        this.grounded = true;
        // 上台阶时平滑抬高，画面不会一顿一顿
        y = floor!.y > pos.y ? Math.max(floor!.y - 0.16, Math.min(floor!.y, pos.y + Math.max(2.6, this.speed * 1.5) * dt)) : floor!.y;
      } else {
        if (was) this.fall = 0;
        this.grounded = false;
      }
    }
    this.airTime = this.grounded || this.swimming ? 0 : this.airTime + dt;
    vel.y = (y - pos.y) / dt;
    pos.x += mx; pos.y = y; pos.z += mz;
    // 被墙挡住时丢掉那部分速度
    if (Math.hypot(m.x, m.z) / dt < this.speed) { vel.x = m.x / dt; vel.z = m.z / dt; }
    this.stride += Math.hypot(mx, mz);
    this.sync();
  }
  /** 脚下的地面：先用小球探，站在窄边上也稳；法线取正下方 */
  private ground(x: number, z: number) {
    const w = this.physics.world;
    const top = this.pos.y + STEP + 0.24;
    const len = STEP + STEP + 0.3;
    _ball.radius = 0.16;
    const h = w.castShape({ x, y: top, z }, _id, _down, _ball, 0, len, true, undefined, GROUPS.walk);
    if (!h) return null;
    _ray.origin = { x, y: top, z };
    const r = w.castRayAndGetNormal(_ray, len + 0.3, true, undefined, GROUPS.walk);
    if (r && r.normal.y > 0.1) _n.set(r.normal.x, r.normal.y, r.normal.z); else _n.set(0, 1, 0);
    const y = top - h.time_of_impact - 0.16;
    // 斜坡上小球会先碰到上坡一侧，用射线的结果更准
    return { y: r && _n.y < 0.99 ? Math.min(y, top - r.timeOfImpact) : y };
  }
  /** 下蹲与起身；头顶有东西时站不起来 */
  private resize(dt: number) {
    let want = this.wantCrouch && !this.swimming ? 1 : 0;
    if (!want && this.crouch > 0.5 && this.blockedAbove()) want = 1;
    this.crouch = approach(this.crouch, want, dt * 6);
    const h = TALL - (TALL - SHORT) * this.crouch;
    if (Math.abs(h - this.height) < 0.004) return;
    this.height = h;
    this.collider.setHalfHeight((h - STEP) / 2 - RADIUS);
  }
  private blockedAbove() { const p = this.pos; return this.physics.between(p.x, p.y + SHORT - 0.1, p.z, p.x, p.y + TALL + 0.05, p.z, GROUPS.walk) !== null; }

  /** 被车碰到：挤开；返回最猛的一次撞击 */
  shove(cars: readonly CarBox[]): Bump | null {
    let worst: Bump | null = null;
    // 正翻过去呢，别往回推
    if (this.climb) return null;
    const { pos } = this;
    for (const c of cars) {
      // 车身位置是这一步开始时的，车已经又往前走了一步
      const dx = pos.x - c.x - c.vx * STEP_DT;
      const dz = pos.z - c.z - c.vz * STEP_DT;
      const reach = c.hl + 1;
      if (dx * dx + dz * dz > reach * reach || pos.y > c.y + c.h * 0.72 || pos.y + this.tall < c.y + 0.1) continue;
      const s = Math.sin(c.yaw);
      const k = Math.cos(c.yaw);
      const along = dx * s + dz * k;
      const side = dx * k - dz * s;
      const ox = c.hl + RADIUS - Math.abs(along);
      const oz = c.hw + RADIUS - Math.abs(side);
      // 贴上就算碰到：走路那一步可能已经先把人挤开了
      if (ox <= -TOUCH || oz <= -TOUCH) continue;
      const front = ox < oz;
      const q = Math.sign(front ? along : side) || 1;
      const nx = front ? s * q : k * q;
      const nz = front ? k * q : -s * q;
      // 自己跑过去撞上停着的车不算被撞
      const own = c.vx * nx + c.vz * nz;
      const speed = own > 1.5 ? own - Math.min(0, this.vel.x * nx + this.vel.z * nz) : 0;
      if (!worst || speed > worst.speed) worst = { car: c, speed, nx, nz };
      const push = Math.min(front ? ox : oz, 0.25) + 0.002;
      if (push <= 0) continue;
      const ctrl = this.physics.walker;
      ctrl.computeColliderMovement(this.collider, { x: nx * push, y: 0, z: nz * push }, undefined, GROUPS.ray);
      const m = ctrl.computedMovement();
      pos.x += m.x; pos.z += m.z;
      this.sync();
    }
    return worst;
  }
  dispose() { this.physics.world.removeCollider(this.collider, false); }
}
