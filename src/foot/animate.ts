import { type Bone, Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { clamp, clamp01, damp, lerp, smoothstep, wrapAngle } from '../core/math';
import { ARM, B, type Figure, FORE, LEG, REST } from './figure';

/** 摆姿势需要的全部信息；由玩家、警察、路人各自填写 */
export interface Stance {
  /** 实际水平速度 */
  vx: number; vz: number; vy: number;
  yaw: number;
  crouch: number;
  /** 0..1 举枪 */
  aim: number;
  aimYaw: number;
  aimPitch: number;
  grounded: boolean;
  swimming: boolean;
  /** 翻越进度 0..1，没有则为 null */
  climb: number | null;
  /** 倒地剩余时间，0 为站着 */
  down: number;
  out: boolean;
  /** 双手抱头 */
  surrender: number;
  /** 伸手推、抓 0..1 */
  reach: number;
  /** 换弹 0..1 */
  reload: number;
  /** 开枪后坐 0..1 */
  kick: number;
  /** 掩体：-1 / 1 为贴墙时身体偏向 */
  hug: number;
}
export const stance = (): Stance => ({ vx: 0, vz: 0, vy: 0, yaw: 0, crouch: 0, aim: 0, aimYaw: 0, aimPitch: 0, grounded: true, swimming: false, climb: null, down: 0, out: false, surrender: 0, reach: 0, reload: 0, kick: 0, hug: 0 });

const V = () => new Vector3();
const _d = V(); const _p = V(); const _u = V(); const _x = V(); const _y = V(); const _z = V(); const _t = V(); const _s = V();
const _m = new Matrix4();
const _q1 = new Quaternion(); const _q2 = new Quaternion(); const _qi = new Quaternion(); const _qf = new Quaternion();
const _e = new Euler();
const X = new Vector3(1, 0, 0);

/** 两节肢体的逆运动学，全部在父骨头坐标里算。sign：膝盖向前弯为 1，手肘向后弯为 -1 */
function solve(upper: Bone, lower: Bone, from: Vector3, to: Vector3, pole: Vector3, l1: number, l2: number, sign: 1 | -1) {
  _d.copy(to).sub(from);
  const d = clamp(_d.length(), 0.12, l1 + l2 - 0.004);
  _d.normalize();
  _p.copy(pole).addScaledVector(_d, -pole.dot(_d));
  if (_p.lengthSq() < 1e-6) _p.set(0, 0, sign); 
  _p.normalize();
  const a = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
  _u.copy(_d).multiplyScalar(Math.cos(a)).addScaledVector(_p, Math.sin(a));
  _x.crossVectors(_p, _d).multiplyScalar(sign);
  basis(_u, _q1);
  upper.quaternion.copy(_q1);
  // 第二节指向目标
  _t.copy(from).addScaledVector(_d, d).sub(from).addScaledVector(_u, -l1).normalize();
  basis(_t, _q2);
  lower.quaternion.copy(_qi.copy(_q1).invert()).multiply(_q2);
}
function basis(dir: Vector3, out: Quaternion) {
  _y.copy(dir).negate();
  _z.crossVectors(_x, _y).normalize();
  _m.makeBasis(_x, _y, _z);
  out.setFromRotationMatrix(_m);
}
const HIP = [new Vector3(REST[B.thighL][0], REST[B.thighL][1] - REST[B.hips][1], 0), new Vector3(REST[B.thighR][0], REST[B.thighR][1] - REST[B.hips][1], 0)];
const SHOULDER = [new Vector3(0.2, REST[B.armL][1] - REST[B.spine][1], 0), new Vector3(-0.2, REST[B.armR][1] - REST[B.spine][1], 0)];
const KNEE = new Vector3(0, 0, 1);
const _foot = V(); const _hand = V(); const _pole = V(); const _hips = V();

/** 每个人一份：记住步态相位和各种平滑量 */
export class Animator {
  private phase = Math.random();
  private time = Math.random() * 20;
  private run = 0;
  private move = 0;
  private crouch = 0;
  private aim = 0;
  private air = 0;
  private swim = 0;
  private fall = 0;
  private hands = 0;
  private lean = 0;
  private twist = 0;
  private hug = 0;
  private dirX = 0;
  private dirZ = 1;

  /** 立即贴合目标姿态，出现时不会有过渡 */
  snap(s: Stance) { this.fall = s.down > 0 ? 1 : 0; this.crouch = s.crouch; this.aim = s.aim; this.swim = s.swimming ? 1 : 0; }

  update(fig: Figure, s: Stance, dt: number) {
    const b = fig.bones;
    const sin = Math.sin(s.yaw);
    const cos = Math.cos(s.yaw);
    // 相对身体朝向的速度：x 向左，z 向前
    const lx = s.vx * cos - s.vz * sin;
    const lz = s.vx * sin + s.vz * cos;
    const v = Math.hypot(lx, lz);
    this.time += dt;
    this.run = damp(this.run, smoothstep(2.2, 5.6, v), 9, dt);
    this.move = damp(this.move, smoothstep(0.12, 0.9, v), 12, dt);
    this.crouch = damp(this.crouch, s.crouch, 14, dt);
    this.aim = damp(this.aim, s.aim, 18, dt);
    this.air = damp(this.air, s.grounded || s.swimming || s.climb !== null ? 0 : 1, 12, dt);
    this.swim = damp(this.swim, s.swimming ? 1 : 0, 7, dt);
    this.hands = damp(this.hands, s.surrender, 8, dt);
    this.hug = damp(this.hug, s.hug, 10, dt);
    const rising = s.down > 0 && s.down < 0.7 && !s.out;
    this.fall = damp(this.fall, s.down > 0 && !rising ? 1 : 0, rising ? 5 : 11, dt);
    if (v > 0.2) { const k = 1 - Math.exp(-12 * dt); this.dirX += (lx / v - this.dirX) * k; this.dirZ += (lz / v - this.dirZ) * k; }
    const { run, move, crouch, aim, air, swim, fall } = this;
    // 一个完整步态循环走过的距离
    const cycle = lerp(1.15, 1.55, move) + 0.27 * Math.max(0, v - 1.4) - crouch * 0.25;
    this.phase = (this.phase + (v * dt) / cycle) % 1;

    // ── 盆骨 ──
    const bob = Math.cos(this.phase * Math.PI * 4) * lerp(0.012, 0.035, run) * move;
    const breath = Math.sin(this.time * 1.7) * 0.004;
    const hy = REST[B.hips][1] - 0.018 - crouch * 0.34 - run * 0.055 - move * 0.012 + bob - air * 0.02;
    const back = crouch * -0.07;
    _hips.set(0, hy, back);
    b[B.hips].position.copy(_hips);
    const tilt = crouch * 0.2 + run * 0.12 * this.dirZ;
    this.lean = damp(this.lean, clamp(lz * 0.012, -0.08, 0.1), 6, dt);
    b[B.hips].rotation.set(tilt + this.lean, 0, -this.dirX * run * 0.06);
    _qf.copy(b[B.hips].quaternion).invert();

    // ── 腿 ──
    const duty = lerp(0.62, 0.34, run);
    const amp = (cycle * duty) / 2;
    for (const i of [0, 1]) {
      const left = i === 0;
      const p = (this.phase + (left ? 0 : 0.5)) % 1;
      let along: number;
      let lift: number;
      let pitch: number;
      if (p < duty) {
        const u = p / duty;
        along = lerp(amp, -amp, u);
        lift = 0;
        pitch = lerp(-0.28, 0.62, smoothstep(0.45, 1, u)) * lerp(0.6, 1, run) + (u < 0.18 ? -0.1 : 0.12);
      } else {
        const u = (p - duty) / (1 - duty);
        const e = smoothstep(0, 1, u);
        along = lerp(-amp, amp, e);
        lift = Math.sin(Math.PI * Math.min(1, u * 1.12)) * lerp(0.075, 0.27, run);
        pitch = lerp(1, -0.35, smoothstep(0, 0.8, u)) * lerp(0.5, 1, run);
      }
      const side = left ? 1 : -1;
      // 站定时的脚位：举枪、下蹲时前后分开
      const wide = 0.1 + aim * 0.05 + crouch * 0.035;
      const split = aim * 0.13 + crouch * 0.15;
      const sx = side * wide;
      const sz = (left ? split : -split) + 0.0;
      const k = move;
      _foot.set(lerp(sx, side * lerp(0.085, 0.045, run) + this.dirX * along, k), 0.09 + lift * k, lerp(sz, this.dirZ * along + back * 0.5, k));
      let fp = pitch * k * Math.abs(this.dirZ) + (1 - k) * (left ? 0 : crouch * 0.75);
      if (!left && crouch > 0) _foot.y += crouch * 0.07 * (1 - k);
      // 腾空：一前一后收腿
      if (air > 0.01) { _foot.set(lerp(_foot.x, side * 0.1, air), lerp(_foot.y, left ? 0.34 : 0.2, air), lerp(_foot.z, left ? 0.24 : -0.26, air)); fp = lerp(fp, left ? 0.1 : 0.7, air); }
      if (s.climb !== null) { const c = Math.sin(s.climb * Math.PI); _foot.set(side * 0.12, 0.09 + c * (left ? 0.5 : 0.32), left ? 0.2 * c : 0.05 * c); fp = 0.3 * c; }
      if (swim > 0.01) { const w = Math.sin(this.time * 9 + i * Math.PI) * 0.16; _foot.set(side * 0.09, lerp(_foot.y, 0.13, swim), lerp(_foot.z, w, swim)); fp = lerp(fp, 0.9, swim); }
      if (fall > 0.01) { _foot.set(lerp(_foot.x, side * (left ? 0.16 : 0.1), fall), lerp(_foot.y, left ? 0.1 : 0.2, fall), lerp(_foot.z, left ? 0.03 : 0.16, fall)); fp = lerp(fp, 0.2, fall); }
      _s.copy(_foot).sub(_hips).applyQuaternion(_qf);
      _pole.copy(KNEE);
      _pole.x = side * (0.12 + crouch * 0.3 * (1 - k));
      solve(b[left ? B.thighL : B.thighR], b[left ? B.shinL : B.shinR], HIP[i], _s, _pole, LEG, LEG, 1);
      // 脚掌保持水平，再加抬脚跟的角度
      _q1.copy(b[B.hips].quaternion).multiply(b[left ? B.thighL : B.thighR].quaternion).multiply(b[left ? B.shinL : B.shinR].quaternion).invert();
      b[left ? B.footL : B.footR].quaternion.copy(_q1.multiply(_q2.setFromAxisAngle(X, fp)));
    }

    // ── 躯干 ──
    const swing = Math.sin(this.phase * Math.PI * 2) * move;
    const off = wrapAngle(s.aimYaw - s.yaw);
    this.twist = damp(this.twist, aim > 0.05 ? clamp(off, -1.2, 1.2) * aim : 0, 20, dt);
    const hunch = crouch * 0.28 + run * 0.1;
    const pitch = s.aimPitch * aim;
    // 盆骨前倾的部分在举枪时要抵消掉，枪口才指得准
    const lead = lerp(hunch, -(tilt + this.lean) + 0.06, aim);
    b[B.spine].rotation.set(lead - pitch * 0.35 + breath + s.reach * 0.22, this.twist + swing * lerp(-0.07, -0.18, run) * (1 - aim) + this.hug * 0.5, this.dirX * run * 0.04, 'YXZ');
    b[B.head].rotation.set(-(tilt + lead) * 0.75 * (1 - aim) - pitch * 0.5 + this.swim * -0.75, clamp(off - this.twist, -0.9, 0.9) * aim + this.hug * -0.55, 0);

    // ── 手臂 ──
    const armed = fig.weapon;
    const long = armed === 'smg' || armed === 'shotgun';
    for (const i of [0, 1]) {
      const left = i === 0;
      const side = left ? 1 : -1;
      const w = left ? -swing : swing;
      const bend = lerp(0.18, 1.55, run) + crouch * 0.4;
      // 自然摆臂
      const up = w * lerp(0.42, 0.74, run) + run * 0.24 + crouch * -0.25;
      const out = 0.1 + run * 0.08;
      _hand.set(0, -ARM, 0).applyAxisAngle(X, up);
      _t.set(0, -FORE, 0).applyAxisAngle(X, up - bend);
      _hand.add(_t);
      _hand.x += side * out * 0.55 - side * run * 0.12;
      _pole.set(side * 0.35, -0.2, -1);
      // 拿着长枪：双手端在身前
      const carry = long && !this.hands ? 1 - aim : 0;
      if (carry > 0) {
        const j = Math.sin(this.phase * Math.PI * 4) * 0.012 * move;
        _t.set(left ? -0.12 : 0.13, left ? -0.22 + j : -0.33 + j, left ? 0.36 : 0.13);
        _hand.lerp(_t, carry);
      }
      if (aim > 0.01) {
        // 手的位置：抬到眼前，随俯仰上下转
        const reach = long ? (left ? 0.5 : 0.2) : left ? 0.44 : 0.47;
        const drop = long ? (left ? -0.03 : -0.07) : left ? -0.005 : 0.02;
        const pc = Math.cos(pitch * 0.65); const ps = Math.sin(pitch * 0.65);
        const kick = s.kick * 0.05;
        _t.set(long ? (left ? -0.09 : 0.11) - (left ? 0 : 0.01) : left ? -0.18 : 0.185, drop * pc + (reach - kick) * ps + 0.05 + s.kick * 0.02, (reach - kick) * pc - drop * ps);
        _hand.lerp(_t, aim);
        _pole.set(side * 0.7, -1, -0.35);
      }
      if (s.reload > 0 && armed) {
        // 左手下去拿弹匣再装回去
        const r = Math.sin(clamp01(s.reload) * Math.PI);
        if (left) _hand.lerp(_t.set(-0.1, -0.42, 0.14), r); else _hand.lerp(_t.set(0.13, -0.16, 0.3), r * 0.9);
      }
      if (s.reach > 0) _hand.lerp(_t.set(-side * 0.06, 0.0, 0.52), s.reach);
      if (air > 0.01) _hand.lerp(_t.set(side * 0.22, -0.3, left ? -0.1 : 0.22), air * 0.7 * (1 - aim));
      if (s.climb !== null) { const c = Math.sin(clamp01(s.climb * 1.3) * Math.PI); _hand.lerp(_t.set(-side * 0.02, lerp(0.3, -0.35, s.climb), 0.36), c); }
      if (this.hands > 0.01) { _hand.lerp(_t.set(side * -0.05, 0.33, 0.0), this.hands); _pole.lerp(_t.set(side * 1, 0.1, 0.1), this.hands); }
      if (swim > 0.01) {
        const q = this.time * 4.2 + i * Math.PI;
        _hand.lerp(_t.set(side * 0.08, Math.cos(q) * 0.46, Math.sin(q) * 0.28 + 0.12), swim);
        _pole.set(side, 0, -0.4);
      }
      if (fall > 0.01) _hand.lerp(_t.set(side * (left ? 0.3 : 0.18), left ? -0.28 : 0.2, left ? 0.02 : 0.1), fall);
      _s.copy(SHOULDER[i]);
      _hand.add(_s);
      solve(b[left ? B.armL : B.armR], b[left ? B.foreL : B.foreR], _s, _hand, _pole, ARM, FORE, -1);
      if (!left && armed) this.point(fig, long ? 1 : aim, long ? carry : 0, pitch, s);
    }

    // ── 全身：倒地、游泳时放平 ──
    const root = fig.root;
    const lie = Math.max(fall, swim * 0.82);
    root.rotation.order = 'YXZ';
    root.rotation.set(fall > swim ? -fall * 1.5 : swim * 1.3, s.yaw, 0);
    // 放平时让身体贴住地面或水面
    this.sink = swim > 0.5 ? 1.02 * swim : lie * 0.12;
    this.shift = fall > swim ? fall * 0.8 : -swim * 0.85;
  }
  /** 整体抬高多少、沿朝向挪多少 */
  sink = 0;
  shift = 0;

  /** 枪握在右手里：举枪时指向前方，否则顺着小臂 */
  private point(fig: Figure, level: number, carry: number, pitch: number, s: Stance) {
    const g = fig.gun;
    const b = fig.bones;
    // 右手在胸腔坐标里的位置
    _q1.copy(b[B.armR].quaternion);
    _s.set(0, -ARM, 0).applyQuaternion(_q1).add(SHOULDER[1]);
    _q2.copy(_q1).multiply(b[B.foreR].quaternion);
    _t.set(0, -FORE - 0.01, 0.012).applyQuaternion(_q2);
    g.position.copy(_s).add(_t);
    // 顺着小臂：枪口沿 -Y
    _q2.multiply(_qi.setFromAxisAngle(X, Math.PI / 2));
    _e.set(-pitch * 0.65 - s.kick * 0.12 + carry * 0.35 - s.reload * 0.3, carry * 0.95, 0, 'YXZ');
    _q1.setFromEuler(_e);
    g.quaternion.slerpQuaternions(_q2, _q1, clamp01(level));
  }
}
