import { WIRES } from '../world/wires';
import { Euler, Quaternion, Vector3 } from 'three';
import { clamp, damp, dampAngle, wrapAngle } from '../core/math';
import type { Physics } from '../core/physics';
import { WORLD_HALF } from '../world/layout';

/** 再往外是看不见的边界墙，墙顶不能当成楼顶 */
const EDGE = WORLD_HALF - 18;
const _w = new Vector3();
const _e = new Euler();

/** 直升机的飞行：给出想去的位置和想看的点，自己带着惯性飞过去，并躲开楼顶与山头 */
export class Chopper {
  readonly pos = new Vector3(0, -200, 0);
  readonly prev = new Vector3();
  readonly vel = new Vector3();
  readonly acc = new Vector3();
  yaw = 0;
  private yawRate = 0;
  private pitch = 0;
  private bank = 0;
  private readonly q0 = new Quaternion();
  private readonly q1 = new Quaternion();
  /** 前方最高的障碍物 */
  floor = 0;
  /** 正下方的高度 */
  private under = 0;
  private probe = 0;
  private time = Math.random() * 10;
  /** 受损后机身乱晃 */
  shake = 0;

  constructor(private readonly physics: Physics, readonly speed = 84, readonly power = 17) {}

  place(x: number, y: number, z: number, yaw: number) {
    this.pos.set(x, y, z);
    this.prev.copy(this.pos);
    this.vel.set(Math.sin(yaw) * 40, 0, Math.cos(yaw) * 40);
    this.acc.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = this.bank = this.yawRate = this.shake = 0;
    this.probe = 0;
    this.survey();
    this.pose();
    this.q0.copy(this.q1);
  }
  /** 地面、楼顶、树梢、斜拉索的高度 */
  roof(x: number, z: number) {
    let top = this.physics.groundY(clamp(x, -EDGE, EDGE), 380, clamp(z, -EDGE, EDGE)) ?? 0;
    for (const w of WIRES) {
      const dx = x - w.x; const dz = z - w.z;
      const along = Math.abs(dx * w.tx + dz * w.tz);
      if (along < w.span && Math.abs(dx * w.tz - dz * w.tx) < w.half) top = Math.max(top, w.top - (w.top - w.deck) * (along / w.span));
    }
    return top;
  }
  private survey() {
    let top = -99;
    for (const t of [0, 0.5, 1.2, 2.2, 3.4]) {
      const x = this.pos.x + this.vel.x * t;
      const z = this.pos.z + this.vel.z * t;
      // 旋翼有宽度，左右各探一点
      const l = Math.hypot(this.vel.x, this.vel.z) || 1;
      const sx = (-this.vel.z / l) * 7;
      const sz = (this.vel.x / l) * 7;
      for (const k of [-1, 0, 1]) top = Math.max(top, this.roof(x + sx * k, z + sz * k));
      if (!t) this.under = top;
    }
    this.floor = top;
  }

  /** goal 是想停的位置，lead 是目标的速度；look 是机头想朝的点 */
  step(dt: number, goal: Vector3, lead: Vector3, look: Vector3, clearance = 14) {
    this.time += dt;
    this.prev.copy(this.pos);
    this.q0.copy(this.q1);
    if ((this.probe -= dt) <= 0) { this.probe = 0.12; this.survey(); }
    const { pos, vel, acc } = this;
    // 离得越远飞得越快，到位后与目标同速
    _w.copy(goal).sub(pos);
    const low = this.floor + clearance - pos.y;
    _w.y = Math.max(_w.y, low);
    _w.multiplyScalar(0.62);
    _w.x += lead.x; _w.z += lead.z;
    const flat = Math.hypot(_w.x, _w.z);
    // 眼看要撞上高楼时先收油拉高
    const cap = low > 4 ? Math.max(12, this.speed * clamp(1 - low / 45, 0.12, 1)) : this.speed;
    if (flat > cap) { _w.x *= cap / flat; _w.z *= cap / flat; }
    _w.y = clamp(_w.y, -13, low > 0 ? 34 : 17);
    _w.sub(vel).multiplyScalar(1.7);
    const a = _w.length();
    const most = low > 0 ? this.power * 1.8 : this.power;
    if (a > most) _w.multiplyScalar(most / a);
    acc.lerp(_w, 1 - Math.exp(-6 * dt));
    vel.addScaledVector(acc, dt);
    pos.addScaledVector(vel, dt);
    pos.y += Math.sin(this.time * 0.9) * 0.12 * dt;
    // 绝不钻进楼里
    if (pos.y < this.under + 3) { pos.y = damp(pos.y, this.under + 3, 6, dt); vel.y += Math.max(0, 6 - vel.y) * Math.min(1, dt * 5); }

    const v = Math.hypot(vel.x, vel.z);
    const course = Math.atan2(vel.x, vel.z);
    const aim = Math.atan2(look.x - pos.x, look.z - pos.z);
    // 飞得快时机头顺着航向，慢下来再转向目标
    const k = clamp((v - 16) / 26, 0, 1);
    const want = aim + wrapAngle(course - aim) * k;
    const was = this.yaw;
    this.yaw = dampAngle(this.yaw, want, 1.5, dt);
    this.yawRate = damp(this.yawRate, wrapAngle(this.yaw - was) / dt, 5, dt);
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const ahead = acc.x * s + acc.z * c;
    const side = acc.x * c - acc.z * s;
    const drag = (vel.x * s + vel.z * c) * 0.0035;
    this.pitch = damp(this.pitch, clamp(ahead * 0.026 + drag, -0.32, 0.42), 3.2, dt);
    this.bank = damp(this.bank, clamp(-side * 0.032 - this.yawRate * v * 0.004, -0.55, 0.55), 3.2, dt);
    this.pose();
  }
  private pose() {
    const t = this.time;
    const w = 0.012 + this.shake * 0.12;
    this.q1.setFromEuler(_e.set(this.pitch + Math.sin(t * 1.7) * w, this.yaw + Math.sin(t * (2 + this.shake * 5)) * this.shake * 0.3, this.bank + Math.sin(t * 1.3 + 1) * w, 'YXZ'));
  }
  /** 插值后的姿态，给画面用 */
  read(alpha: number, pos: Vector3, rot: Quaternion) {
    pos.lerpVectors(this.prev, this.pos, alpha);
    rot.slerpQuaternions(this.q0, this.q1, alpha);
  }
}

/** 在目标周围挑一个盘旋点：看得见目标、离现在的位置近、不撞楼 */
export class Orbit {
  angle: number;
  readonly goal = new Vector3();
  /** 这个点看得到目标 */
  open = true;
  private wait = 0;
  private drift: number;
  constructor(readonly radius: number, readonly height: number, seed: number) { this.angle = seed; this.drift = seed % 2 > 1 ? 1 : -1; }

  /** see 判断从某点能否看见目标 */
  step(dt: number, c: Chopper, at: Vector3, vel: Vector3, see: (from: Vector3) => boolean) {
    const v = Math.hypot(vel.x, vel.z);
    // 目标跑得快就跟在侧后方，慢下来就绕着它转
    if (v > 9) {
      const back = Math.atan2(-vel.x, -vel.z);
      const side = wrapAngle(this.angle - back);
      this.angle = dampAngle(this.angle, back + clamp(side, -1.05, 1.05), 0.7, dt);
    } else this.angle += this.drift * dt * 0.13;
    if ((this.wait -= dt) <= 0) {
      this.wait = 0.45;
      this.open = see(this.spot(this.angle, 1, at, c));
      if (!this.open) {
        // 被楼挡住：试试别的角度，实在不行就飞到头顶
        let best = -Infinity;
        for (let i = 0; i < 10; i++) for (const r of [1, 0.45]) {
          const a = this.angle + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.63;
          const p = this.spot(a, r, at, c);
          if (!see(p)) continue;
          const score = -Math.abs(wrapAngle(a - this.angle)) - (r < 1 ? 0.8 : 0) - p.distanceTo(c.pos) * 0.004;
          if (score > best) { best = score; this.pick.a = a; this.pick.r = r; }
        }
        if (best > -Infinity) { this.angle = this.pick.a; this.near = this.pick.r; this.open = true; } else this.near = 0.2;
      } else this.near = 1;
    }
    this.squeeze = damp(this.squeeze, this.near, 1.2, dt);
    this.goal.copy(this.spot(this.angle, this.squeeze, at, c));
    return this.goal;
  }
  private readonly pick = { a: 0, r: 1 };
  private near = 1;
  private squeeze = 1;
  private readonly tmp = new Vector3();
  private spot(a: number, r: number, at: Vector3, c: Chopper) {
    const x = at.x + Math.sin(a) * this.radius * r;
    const z = at.z + Math.cos(a) * this.radius * r;
    return this.tmp.set(x, Math.max(at.y + this.height, c.roof(x, z) + 15), z);
  }
}
