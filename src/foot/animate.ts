import { type Bone, Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { clamp, clamp01, damp, lerp, smoothstep, wrapAngle } from '../core/math';
import { ARM, B, type Figure, FORE, LEG, REST, WRIST } from './figure';
import { FOREND, SIGHT } from './guns';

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
  /** 第一人称：镜头在脚底坐标系（已去掉朝向）里的位置；枪跟着镜头走 */
  eye: Vector3 | null;
  /** 第一人称举枪瞄准 0..1 */
  sight: number;
  /** 枪前面有墙 0..1：收枪 */
  blocked: number;
}
export const stance = (): Stance => ({ vx: 0, vz: 0, vy: 0, yaw: 0, crouch: 0, aim: 0, aimYaw: 0, aimPitch: 0, grounded: true, swimming: false, climb: null, down: 0, out: false, surrender: 0, reach: 0, reload: 0, kick: 0, hug: 0, eye: null, sight: 0, blocked: 0 });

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

/** 手的朝向：指尖朝 fingers、掌心朝 palm。side 为 1 是左手 */
export function palmFacing(side: 1 | -1, fingers: Vector3, palm: Vector3, out: Quaternion) {
  _y.copy(fingers).negate().normalize();
  _x.copy(palm).multiplyScalar(-side).addScaledVector(_y, palm.dot(_y) * side).normalize();
  _z.crossVectors(_x, _y);
  return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}
/** 握住东西时，圆柱中心在手骨坐标里的位置 */
export const gripPoint = (side: 1 | -1, out: Vector3) => out.set(-0.025 * side, -0.082, 0.004);
const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
/** 右手握枪、左手托枪，在枪的坐标里 */
const HOLD_R = palmFacing(-1, v(0, -0.24, 0.97), v(1, 0, 0), new Quaternion());
const HOLD_L = palmFacing(1, v(-0.32, -0.34, 0.88), v(-1, 0.1, -0.2), new Quaternion());
const HOLD_LONG = palmFacing(1, v(-0.72, 0.18, 0.62), v(0.05, 1, 0.1), new Quaternion());
const AT_R = v(0, -0.032, -0.031);
const AT_L = v(0.02, -0.044, -0.004);
const _g = V(); const _gq = new Quaternion(); const _w = V(); const _h = new Quaternion(); const _f = new Quaternion(); const _c = V();
const _foot = V(); const _hand = V(); const _pole = V(); const _hips = V();

/** 自由泳一个来回里手掌的位置，胸腔坐标、相对肩膀：x 向外，y 向头顶，z 向胸前（趴着时朝下）。依次是入水、抓水、拉水、推水、出水、空中前移 */
const CRAWL = [[0.04, 0.5, -0.02], [0.05, 0.47, 0.18], [0.03, 0.24, 0.4], [0.01, -0.08, 0.42], [0.06, -0.36, 0.28], [0.13, -0.46, -0.02], [0.3, -0.16, -0.24], [0.22, 0.28, -0.2]] as const;
/** 空中移臂的正中间 */
const OVER = 0.81;
function crawl(q: number, side: number, out: Vector3) {
  const n = CRAWL.length; const u = (q - Math.floor(q)) * n; const i = Math.floor(u); const f = u - i;
  const c = (k: 0 | 1 | 2) => {
    const a = CRAWL[(i + n - 1) % n][k]; const b = CRAWL[i % n][k]; const d = CRAWL[(i + 1) % n][k]; const e = CRAWL[(i + 2) % n][k];
    return b + 0.5 * f * (d - a + f * (2 * a - 5 * b + 4 * d - e + f * (3 * (b - d) + e - a)));
  };
  return out.set(side * c(0), c(1), c(2));
}
/** 脚底到水面的距离，和 Walker 里的吃水一致 */
const SURFACE = 1.32;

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
  /** 0 立着漂浮，1 放平了游 */
  private flat = 0;
  /** 划水的力度，停下就是 0 */
  private pull = 0;
  /** 划了几个来回；按游过的距离走，不动就不划 */
  private stroke = 0;
  /** 刚入水的那只手：1 左手，-1 右手，0 没有 */
  dip: 1 | -1 | 0 = 0;
  private fall = 0;
  private hands = 0;
  private lean = 0;
  private twist = 0;
  private hug = 0;
  private dirX = 0;
  private dirZ = 1;
  private fpv = 0;
  private sway = 0;
  private swayUp = 0;
  private lastYaw = 0;
  private lastPitch = 0;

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
    const land = s.swimming ? 0 : 1;
    this.run = damp(this.run, land * smoothstep(2.2, 5.6, v), 9, dt);
    this.move = damp(this.move, land * smoothstep(0.12, 0.9, v), 12, dt);
    this.crouch = damp(this.crouch, s.crouch, 14, dt);
    this.aim = damp(this.aim, s.aim, 18, dt);
    this.air = damp(this.air, s.grounded || s.swimming || s.climb !== null ? 0 : 1, 12, dt);
    this.swim = damp(this.swim, s.swimming ? 1 : 0, 7, dt);
    const going = s.swimming ? smoothstep(0.25, 1, v) : 0;
    this.flat = damp(this.flat, going, going > this.flat ? 3.6 : 2.4, dt);
    this.pull = damp(this.pull, going, 6, dt);
    if (s.swimming && going > 0) {
      const was = Math.floor(this.stroke * 2);
      this.stroke += (v * dt) / (1.55 + 0.28 * v);
      const now = Math.floor(this.stroke * 2);
      if (now !== was && this.pull > 0.5) this.dip = now % 2 ? -1 : 1;
    }
    this.hands = damp(this.hands, s.surrender, 8, dt);
    this.hug = damp(this.hug, s.hug, 10, dt);
    const rising = s.down > 0 && s.down < 0.7 && !s.out;
    this.fall = damp(this.fall, s.down > 0 && !rising ? 1 : 0, rising ? 5 : 11, dt);
    if (v > 0.2) { const k = 1 - Math.exp(-12 * dt); this.dirX += (lx / v - this.dirX) * k; this.dirZ += (lz / v - this.dirZ) * k; }
    const { run, move, crouch, aim, air, swim, fall, flat } = this;
    // 游起来身体左右转：哪只手在水面上往前移，哪边的肩膀就抬起来
    const turn = Math.cos((this.stroke - OVER) * Math.PI * 2) * this.pull * swim;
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
    b[B.hips].rotation.set(tilt + this.lean * (1 - swim), turn * 0.16, -this.dirX * run * 0.06);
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
      if (swim > 0.01) {
        // 漂着时两腿自然垂下、微微弯着不动；游起来上下交替打水，一个来回打六下
        const beat = Math.sin(this.stroke * Math.PI * 6 + i * Math.PI) * 0.12 * this.pull;
        _foot.x = lerp(_foot.x, side * lerp(0.13, 0.085, flat), swim);
        _foot.y = lerp(_foot.y, lerp(left ? 0.24 : 0.17, 0.1, flat), swim);
        _foot.z = lerp(_foot.z, lerp(left ? 0.16 : 0.3, -0.03, flat) + beat, swim);
        fp = lerp(fp, lerp(0.7, 1.05, flat), swim);
      }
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
    b[B.spine].rotation.set(lead - pitch * 0.35 + breath + s.reach * 0.22 - swim * flat * 0.14, this.twist + swing * lerp(-0.07, -0.18, run) * (1 - aim) + this.hug * 0.5 + turn * 0.38, this.dirX * run * 0.04, 'YXZ');
    b[B.head].rotation.set(-(tilt + lead) * 0.75 * (1 - aim) - pitch * 0.5 - swim * lerp(0.56, 0.86, flat), clamp(off - this.twist, -0.9, 0.9) * aim + this.hug * -0.55 - turn * 0.5, 0);

    // ── 手臂 ──
    const armed = fig.weapon;
    const long = armed === 'smg' || armed === 'shotgun';
    const free = s.eye && armed && !s.surrender && !swim && s.climb === null && fall < 0.2 && s.reach < 0.1 ? 1 : 0;
    this.fpv = s.eye ? damp(this.fpv, free, 12, dt) : 0;
    const carry = long && !this.hands ? (1 - aim) * (1 - this.fpv) : 0;
    // 双手应该离开枪的程度
    const loose = Math.max(this.hands, swim, fall, s.climb !== null ? 1 : 0, s.reach);
    /** 枪由手臂姿势摆到位的程度 */
    const level = armed ? Math.max(long ? 1 : aim, this.fpv) * (1 - loose) : 0;
    if (armed) this.gunPose(s, long, aim, carry, pitch, dt, fig);
    for (const i of [1, 0]) {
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
      if (s.reach > 0) _hand.lerp(_t.set(-side * 0.06, 0.0, 0.52), s.reach);
      if (air > 0.01) _hand.lerp(_t.set(side * 0.22, -0.3, left ? -0.1 : 0.22), air * 0.7 * (1 - aim));
      if (s.climb !== null) { const c = Math.sin(clamp01(s.climb * 1.3) * Math.PI); _hand.lerp(_t.set(-side * 0.02, lerp(0.3, -0.35, s.climb), 0.36), c); }
      if (this.hands > 0.01) { _hand.lerp(_t.set(side * -0.05, 0.33, 0.0), this.hands); _pole.lerp(_t.set(side * 1, 0.1, 0.1), this.hands); }
      if (swim > 0.01) {
        // 漂着：两臂松松地摊在水面上；游动：自由泳，两只手差半个来回
        const q = this.stroke + (left ? 0 : 0.5);
        const high = Math.max(0, Math.cos((q - OVER) * Math.PI * 2)) * this.pull;
        crawl(q, side, _w).lerp(_t.set(side * (left ? 0.46 : 0.44), left ? 0.14 : 0.1, left ? 0.2 : 0.25), 1 - this.pull);
        _hand.lerp(_w, swim);
        _pole.lerp(_t.set(side * lerp(0.35, 0.85, this.pull), lerp(-0.7, 0.3 - high * 0.25, this.pull), lerp(-0.6, -0.25 - high, this.pull)), swim);
      }
      if (fall > 0.01) _hand.lerp(_t.set(side * (left ? 0.3 : 0.18), left ? -0.28 : 0.2, left ? 0.02 : 0.1), fall);
      _s.copy(SHOULDER[i]);
      _hand.add(_s);
      const armB = b[left ? B.armL : B.armR]; const foreB = b[left ? B.foreL : B.foreR]; const handB = b[left ? B.handL : B.handR];
      solve(armB, foreB, _s, _hand, _pole, ARM, FORE, -1);
      handB.quaternion.identity();
      if (!armed) continue;
      // 先按自然摆臂算出手的朝向，再和“握住枪”的位置混合
      _f.copy(armB.quaternion).multiply(foreB.quaternion);
      let k = level;
      if (left) {
        if (!long) k *= smoothstep(0.35, 0.9, Math.max(aim, this.fpv));
        _h.copy(_gq).multiply(long ? HOLD_LONG : HOLD_L);
        _c.copy(long ? _t.set(0, armed === 'shotgun' ? 0.006 : 0.014, FOREND[armed!]) : AT_L);
      } else {
        // 手枪没举起来时垂在手里：枪口顺着小臂
        _h.copy(_f).multiply(_q2.copy(HOLD_R).invert());
        _gq.slerp(_h, 1 - k);
        _h.copy(_gq).multiply(HOLD_R);
        _c.copy(AT_R);
      }
      _c.applyQuaternion(_gq);
      gripPoint(side, _t).applyQuaternion(_h);
      _w.copy(_g).add(_c).sub(_t);
      if (left && s.reload > 0) {
        // 左手下去拿弹匣再装回去
        const r = Math.sin(clamp01(s.reload) * Math.PI);
        _w.lerp(_t.set(0.08, -0.2, 0.2), smoothstep(0, 0.75, r));
        _h.slerp(_f, smoothstep(0.2, 0.9, r) * 0.7);
      }
      if (k > 0.001) {
        // 手腕的自然位置
        _t.set(0, -WRIST, 0).applyQuaternion(_f).add(_u.set(0, -ARM, 0).applyQuaternion(armB.quaternion)).add(_s);
        _w.lerpVectors(_t, _w, k);
        _h.slerp(_f, 1 - k);
        _pole.set(side * 0.7, -1, -0.35);
        if (this.fpv > 0.01) _pole.lerp(_u.set(side * 0.55, -1 - s.aimPitch * 1.1, -0.1 + Math.min(0, s.aimPitch) * 0.7), this.fpv);
        solve(armB, foreB, _s, _w, _pole, ARM, WRIST, -1);
        _f.copy(armB.quaternion).multiply(foreB.quaternion).invert();
        handB.quaternion.copy(_f).multiply(_h);
      }
      if (!left) {
        // 枪跟着右手走
        const g = fig.gun;
        _f.copy(armB.quaternion).multiply(foreB.quaternion);
        _t.set(0, -WRIST, 0).applyQuaternion(_f).add(_u.set(0, -ARM, 0).applyQuaternion(armB.quaternion)).add(_s);
        _f.multiply(handB.quaternion);
        gripPoint(-1, _u).applyQuaternion(_f);
        _gq.copy(_f).multiply(_q2.copy(HOLD_R).invert());
        _g.copy(_t).add(_u).sub(_c.copy(AT_R).applyQuaternion(_gq));
        g.position.copy(_g);
        g.quaternion.copy(_gq);
      }
    }

    // ── 全身：倒地、游泳时放平 ──
    const root = fig.root;
    root.rotation.order = 'YXZ';
    // 水面轻轻托着人起伏；游起来就不明显了
    const calm = swim * (1 - flat * 0.75);
    const wave = Math.sin(this.time * 1.25) * calm; const rock = Math.sin(this.time * 0.83 + 1) * calm;
    const wet = swim * (1 - fall);
    const lean = lerp(0.66, 1.43, flat);
    root.rotation.set(wet * (lean + wave * 0.018) - fall * 1.5, s.yaw, wet * rock * 0.03);
    // 放平时让身体贴住地面或水面；漂着、游动时肩膀始终在水面附近
    this.sink = wet * (SURFACE + lerp(0.05, -0.03, flat) - lerp(1.42, 1.3, flat) * Math.cos(lean) + wave * 0.022) + fall * lerp(0.12, 1.2, swim);
    this.shift = fall * 0.8 - wet * (s.eye ? lerp(0.95, 1.52, flat) : lerp(0.72, 0.85, flat));
  }
  /** 整体抬高多少、沿朝向挪多少 */
  sink = 0;
  shift = 0;

  /** 枪应该在的位置与朝向（胸腔坐标），写进 _g、_gq */
  private gunPose(s: Stance, long: boolean, aim: number, carry: number, pitch: number, dt: number, fig: Figure) {
    const b = fig.bones;
    const pc = Math.cos(pitch * 0.65); const ps = Math.sin(pitch * 0.65);
    const reach = (long ? 0.2 : 0.47) - s.kick * 0.05;
    const drop = long ? -0.05 : 0.02;
    _g.set(long ? 0.1 : 0.185, drop * pc + reach * ps + 0.05 + s.kick * 0.02, reach * pc - drop * ps);
    if (carry > 0) {
      const j = Math.sin(this.phase * Math.PI * 4) * 0.012 * this.move;
      _g.lerp(_t.set(0.12, -0.28 + j, 0.16), carry);
    }
    if (s.reload > 0) _g.lerp(_t.set(0.12, -0.12, long ? 0.2 : 0.34), Math.sin(clamp01(s.reload) * Math.PI) * 0.8);
    _g.add(SHOULDER[1]);
    _e.set(-pitch * 0.65 - s.kick * 0.12 + carry * 0.35 - s.reload * (1 - s.reload) * 1.4, carry * 0.95, 0, 'YXZ');
    _gq.setFromEuler(_e);
    const k = this.fpv;
    if (k <= 0 || !s.eye) return;
    // 第一人称：在镜头坐标里摆枪，再换算到胸腔坐标
    const shape = fig.weapon!;
    const off = wrapAngle(s.aimYaw - s.yaw);
    const dy = clamp(wrapAngle(s.aimYaw - this.lastYaw) / Math.max(dt, 1e-3), -6, 6);
    const dp = clamp((s.aimPitch - this.lastPitch) / Math.max(dt, 1e-3), -5, 5);
    this.lastYaw = s.aimYaw; this.lastPitch = s.aimPitch;
    this.sway = damp(this.sway, dy, 8, dt); this.swayUp = damp(this.swayUp, dp, 8, dt);
    const a = smoothstep(0, 1, s.sight);
    const still = 1 - a * 0.85;
    const p2 = this.phase * Math.PI * 2;
    const run = this.run * (1 - a) * (s.aim > 0.5 ? 0.2 : 1);
    const bobX = Math.sin(p2) * this.move * lerp(0.007, 0.024, run) * still;
    const bobY = -Math.abs(Math.cos(p2)) * this.move * lerp(0.007, 0.022, run) * still + Math.sin(this.time * 1.7) * 0.0022 * still;
    const r = s.reload > 0 ? Math.sin(clamp01(s.reload) * Math.PI) : 0;
    const wall = s.blocked * (1 - a * 0.3);
    // 左肩方向为 +x，枪在右下
    _w.set(lerp(long ? -0.118 : -0.125, 0, a), lerp(long ? -0.185 : -0.165, -SIGHT[shape], a), lerp(long ? (shape === 'shotgun' ? 0.19 : 0.25) : 0.44, long ? 0.19 : 0.43, a));
    _w.x += bobX + this.sway * 0.0042 * still + run * 0.05 + r * 0.03;
    _w.y += bobY - this.swayUp * 0.004 * still - run * 0.05 - r * 0.045 - wall * 0.03 + s.kick * lerp(0.012, 0.004, a);
    _w.z += -s.kick * lerp(0.05, 0.035, a) - wall * 0.2 - r * 0.05;
    _e.set(-s.kick * lerp(0.11, 0.03, a) + run * 0.35 - r * 0.42 - wall * 0.95 + this.swayUp * 0.012 * still, this.sway * -0.012 * still + run * 0.62 + r * 0.22 + (1 - a) * 0.035, this.sway * 0.016 * still + r * -0.4 + bobX * 1.2, 'YXZ');
    _q1.setFromEuler(_e);
    _e.set(-s.aimPitch, off, 0, 'YXZ');
    _q2.setFromEuler(_e);
    _w.applyQuaternion(_q2).add(s.eye);
    _q2.multiply(_q1);
    _q1.copy(b[B.hips].quaternion).multiply(b[B.spine].quaternion).invert();
    _t.set(0, REST[B.spine][1] - REST[B.hips][1], 0).applyQuaternion(b[B.hips].quaternion).add(b[B.hips].position);
    _w.sub(_t).applyQuaternion(_q1);
    _q2.premultiply(_q1);
    _g.lerp(_w, k);
    _gq.slerp(_q2, k);
  }

  /** 坐着开车或骑车：髋、手、脚各就各位，单位都在车身坐标里（人的朝向与车相同） */
  sit(fig: Figure, seat: Seat) {
    const b = fig.bones;
    fig.root.position.set(0, 0, 0);
    fig.root.rotation.set(0, 0, 0);
    b[B.hips].position.copy(seat.hip);
    b[B.hips].rotation.set(seat.recline * 0.6, 0, 0);
    b[B.spine].rotation.set(seat.recline * 0.4 + (seat.curl ?? 0), 0, seat.lean);
    b[B.head].rotation.set(-seat.recline - (seat.curl ?? 0) + (seat.nod ?? 0), seat.look, 0, 'YXZ');
    _qf.copy(b[B.hips].quaternion).invert();
    for (const i of [0, 1]) {
      const left = i === 0;
      const side = left ? 1 : -1;
      _s.copy(seat.feet[i]).sub(seat.hip).applyQuaternion(_qf);
      _pole.set(side * seat.knees, 0.75, 0.6).applyQuaternion(_qf);
      const th = b[left ? B.thighL : B.thighR]; const sh = b[left ? B.shinL : B.shinR];
      solve(th, sh, HIP[i], _s, _pole, LEG, LEG, 1);
      _q1.copy(b[B.hips].quaternion).multiply(th.quaternion).multiply(sh.quaternion).invert();
      b[left ? B.footL : B.footR].quaternion.copy(_q1.multiply(_q2.setFromAxisAngle(X, seat.toe[i])));
      // 手
      _q1.copy(b[B.hips].quaternion).multiply(b[B.spine].quaternion).invert();
      _t.set(0, REST[B.spine][1] - REST[B.hips][1], 0).applyQuaternion(b[B.hips].quaternion).add(seat.hip);
      const h = seat.hands[i];
      _h.copy(_q1).multiply(h.q);
      gripPoint(side, _c).applyQuaternion(_h);
      _w.copy(h.at).sub(_t).applyQuaternion(_q1).sub(_c);
      _pole.set(side * seat.elbows, -1, -0.45).applyQuaternion(_q1);
      const ar = b[left ? B.armL : B.armR]; const fo = b[left ? B.foreL : B.foreR];
      solve(ar, fo, SHOULDER[i], _w, _pole, ARM, WRIST, -1);
      b[left ? B.handL : B.handR].quaternion.copy(_f.copy(ar.quaternion).multiply(fo.quaternion).invert()).multiply(_h);
    }
  }
}
/** 坐姿 */
export interface Seat {
  hip: Vector3;
  /** 后仰为负、前倾为正 */
  recline: number; curl?: number; nod?: number;
  lean: number; look: number;
  knees: number; elbows: number;
  feet: [Vector3, Vector3]; toe: [number, number];
  /** 手握的圆柱中心与手的朝向 */
  hands: [{ at: Vector3; q: Quaternion }, { at: Vector3; q: Quaternion }];
}
