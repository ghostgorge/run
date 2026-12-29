import { type PerspectiveCamera, Vector3 } from 'three';
import { PHONE } from '../core/device';
import { clamp, damp, wrapAngle } from '../core/math';
import { GROUPS, type Physics, RAPIER } from '../core/physics';
import { settings } from '../core/settings';
import type { Player } from '../foot/Player';

const VIEWS = [{ name: '右肩', side: 1, back: 2.9, up: 0 }, { name: '左肩', side: -1, back: 2.9, up: 0 }, { name: '拉远', side: 0.55, back: 5.4, up: 0.25 }, { name: '第一人称', side: 0, back: 0, up: 0 }] as const;
const FIRST = 3;
const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const UP = new Vector3(0, 1, 0);
const SPRINT = 6.5;
const _probe = new RAPIER.Ball(0.17);
const _id = { x: 0, y: 0, z: 0, w: 1 };

/** 步行时的越肩镜头：鼠标直接控制朝向，举枪时拉近 */
export class FootCamera {
  yaw = 0;
  pitch = 0;
  private view = 0;
  private side = 1;
  private dist = 3;
  private height = 1.5;
  private zoom = 0;
  /** 越过身后矮东西时抬高的量 */
  private over = 0;
  private y = 0;
  private shake = 0;
  private time = 0;
  /** 后坐抬起的角度，会自己落回来 */
  private kick = 0;
  /** 离玩家太近时把人藏起来 */
  hidden = false;

  constructor(private readonly physics: Physics) {}
  /** 正在用第一人称（倒下后会自动退到身后） */
  first = false;
  /** 第一人称时枪前的空当，0 为贴墙 */
  blocked = 0;
  private roll = 0;
  private lean = 0;
  private readonly head = new Vector3(0, 1.64, 0.08);
  get wantsFirst() { return this.view === FIRST; }
  use(first: boolean) { if (first !== this.wantsFirst) this.view = first ? FIRST : 0; }
  cycle() { this.view = (this.view + 1) % VIEWS.length; return VIEWS[this.view].name; }
  snap(p: Player, yaw = p.walker.yaw) { this.yaw = yaw; this.pitch = -0.1; this.y = p.pos.y; this.dist = 2.4; this.zoom = 0; }
  bump(k: number) { if (settings.shake) this.shake = Math.min(1, this.shake + k); }
  recoil(up: number) { this.kick = Math.min(0.12, this.kick + up); this.yaw = wrapAngle(this.yaw + (Math.random() - 0.5) * up * 0.7); }

  look(x: number, y: number, slow = 1) {
    const k = 0.0021 * settings.mouse * (1 - this.zoom * 0.45) * slow;
    this.yaw = wrapAngle(this.yaw - x * k);
    this.pitch = clamp(this.pitch - y * k * (settings.invertY ? -1 : 1), -1.15, 0.95);
  }

  /** 辅助瞄准带过去的角度 */
  nudge(yaw: number, pitch: number) { this.yaw = wrapAngle(this.yaw + yaw); this.pitch = clamp(this.pitch + pitch, -1.15, 0.95); }

  update(dt: number, cam: PerspectiveCamera, p: Player, pos: Vector3) {
    this.time += dt;
    const v = VIEWS[this.view];
    this.zoom = damp(this.zoom, p.aiming ? 1 : 0, 13, dt);
    this.kick = damp(this.kick, 0, 7, dt);
    const w = p.walker;
    this.first = this.wantsFirst && !p.dead;
    if (this.first) { this.inside(dt, cam, p, pos); return; }
    // 贴着掩体探身时，镜头换到探出去的那一侧
    const side = p.peek ? -p.peek : v.side;
    this.side = damp(this.side, side, 9, dt);
    const low = w.down > 0 ? 0.7 : w.swimming ? 1.62 : 1.56 - 0.5 * w.crouch;
    this.height = damp(this.height, low, 10, dt);
    // 上下台阶时不要跟着抖
    this.y = Math.abs(this.y - pos.y) > 3 ? pos.y : damp(this.y, pos.y, 18, dt);
    const pitch = clamp(this.pitch + this.kick, -1.2, 1.1);
    const cp = Math.cos(pitch);
    const fx = Math.sin(this.yaw) * cp;
    const fy = Math.sin(pitch);
    const fz = Math.cos(this.yaw) * cp;
    const head = _a.set(pos.x, this.y + this.height + v.up, pos.z);
    // 先从头顶挪到肩侧，再往后退，两段都不能穿墙
    const out = 0.52 + this.zoom * 0.12;
    const rx = -Math.cos(this.yaw) * this.side;
    const rz = Math.sin(this.yaw) * this.side;
    const s = this.sweep(head, _b.set(rx, 0, rz).normalize(), out * Math.hypot(rx, rz));
    head.addScaledVector(_b, s);
    const want = v.back * (1 - this.zoom) + 1.85 * this.zoom + (w.speed > 5 ? 0.35 : 0);
    let free = this.clear(head, _b.set(-fx, -fy, -fz), want);
    // 身后只是矮东西：把镜头抬起来越过去
    let over = 0;
    if (free < 1.4 && this.height < 1.4) {
      const lift = 1.62 - this.height;
      const up = this.sweep(head, UP, lift);
      if (up > lift - 0.05) {
        _c.copy(head).addScaledVector(UP, up);
        const f = this.clear(_c, _b, want);
        if (f > free + 0.5) { over = up; free = f; }
      }
    }
    this.over = damp(this.over, over, 9, dt);
    head.y += this.over;
    this.dist = free < this.dist ? free : damp(this.dist, free, 9, dt);
    cam.position.copy(head).addScaledVector(_b, this.dist);
    this.hidden = cam.position.distanceTo(_a.set(pos.x, this.y + this.height, pos.z)) < 0.62;
    cam.up.set(0, 1, 0);
    cam.lookAt(cam.position.x + fx, cam.position.y + fy, cam.position.z + fz);
    this.shake = damp(this.shake, 0, 6, dt);
    if (this.shake > 0.002) { cam.rotateX(Math.sin(this.time * 51) * this.shake * 0.025); cam.rotateY(Math.sin(this.time * 43) * this.shake * 0.025); }
    const fov = (PHONE ? 56 - 14 * this.zoom : 64 - 18 * this.zoom) + (w.speed > 5.4 ? 4 : 0);
    cam.fov = damp(cam.fov, fov, 12, dt);
    cam.near = 0.12;
    cam.updateProjectionMatrix();
  }
  /** 第一人称：镜头在眼睛的位置，随头部轻微起伏 */
  private inside(dt: number, cam: PerspectiveCamera, p: Player, pos: Vector3) {
    const w = p.walker;
    this.y = Math.abs(this.y - pos.y) > 3 ? pos.y : damp(this.y, pos.y, 22, dt);
    const s = Math.sin(this.yaw); const c = Math.cos(this.yaw);
    const down = w.down > 0;
    const up = down ? 0.42 : w.swimming ? 1.5 : w.climb ? 1.35 : 1.655 - 0.5 * w.crouch;
    this.head.y = damp(this.head.y, up, 11, dt);
    // 跑动时上下左右的摆动
    const v = Math.min(1, w.speed / SPRINT);
    this.stride += w.grounded ? w.speed * dt : 0;
    const on = settings.shake ? v * (1 - this.zoom * 0.8) : 0;
    const bob = -Math.abs(Math.sin(this.stride * 2.05)) * 0.034 * on;
    const swing = Math.cos(this.stride * 2.05) * 0.017 * on;
    // 探身：沿墙边挪出去；镜头前移量不能穿墙
    this.lean = damp(this.lean, p.peek, 10, dt);
    const fwd = 0.1 + v * 0.05;
    const base = _a.set(pos.x, this.y + this.head.y + bob, pos.z);
    const f = this.sweep(base, _b.set(s, 0, c), fwd);
    base.addScaledVector(_b, f);
    _b.set(c * Math.sign(this.lean || 1), 0, -s * Math.sign(this.lean || 1));
    base.addScaledVector(_b, this.sweep(base, _b, Math.abs(this.lean) * 0.3));
    base.x += c * swing; base.z -= s * swing;
    const pitch = clamp(this.pitch + this.kick, -1.35, 1.2);
    const cp = Math.cos(pitch);
    cam.position.copy(base);
    cam.up.set(0, 1, 0);
    cam.lookAt(base.x + s * cp, base.y + Math.sin(pitch), base.z + c * cp);
    this.roll = damp(this.roll, (down ? 0.75 : 0) - this.lean * 0.13 - (p.vel.x * c - p.vel.z * s) * 0.006, 8, dt);
    cam.rotateZ(-this.roll + swing * 0.25);
    this.shake = damp(this.shake, 0, 6, dt);
    if (this.shake > 0.002) { cam.rotateX(Math.sin(this.time * 51) * this.shake * 0.02); cam.rotateY(Math.sin(this.time * 43) * this.shake * 0.02); }
    // 面前有墙就把枪收起来
    const room = this.reach(base, _b.set(s * cp, Math.sin(pitch), c * cp), 1);
    this.blocked = damp(this.blocked, clamp((0.88 - room) / 0.45, 0, 1), 12, dt);
    this.hidden = false;
    this.dist = 0.4;
    const gun = p.arsenal.weapon.shape;
    cam.fov = damp(cam.fov, 72 - (gun === 'smg' ? 26 : 20) * this.zoom + (w.speed > 5.4 ? 5 : 0), 12, dt);
    cam.near = 0.045;
    cam.updateProjectionMatrix();
  }
  private stride = 0;
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  private reach(from: Vector3, dir: Vector3, max: number) {
    this.ray.origin = { x: from.x, y: from.y, z: from.z };
    this.ray.dir = { x: dir.x, y: dir.y, z: dir.z };
    return this.physics.world.castRay(this.ray, max, true, undefined, GROUPS.ray)?.timeOfImpact ?? max;
  }
  get aimK() { return this.zoom; }
  /** 小球扫一段，返回能走多远 */
  /** 往后退的空当：除了墙，也不钻进停着的车里；开过去的车不理会，免得镜头乱跳 */
  private clear(from: Vector3, dir: Vector3, max: number) {
    const free = this.sweep(from, dir, max);
    if (free < 0.3) return free;
    const h = this.physics.world.castShape(from, _id, dir, _probe, 0, free, false, undefined, GROUPS.cars);
    if (!h) return free;
    const v = h.collider.parent()?.linvel();
    return v && Math.hypot(v.x, v.z) < 3 ? Math.max(0.3, h.time_of_impact - 0.05) : free;
  }
  private sweep(from: Vector3, dir: Vector3, max: number) {
    if (max < 0.01) return 0;
    const h = this.physics.world.castShape(from, _id, dir, _probe, 0, max, true, undefined, GROUPS.ray);
    return h ? Math.max(0, h.time_of_impact - 0.02) : max;
  }
}
