import { Vector3 } from 'three';
import { Arsenal } from '../combat/weapons';
import type { Weapon } from '../combat/weapons';
import { approach, clamp, clamp01, wrapAngle } from '../core/math';
import { GROUPS, type Physics, STEP_DT } from '../core/physics';
import type { Suspect } from '../police/suspect';
import { type Cover, findCover, settle } from './cover';
import { stance } from './animate';
import { type CarBox, SHORT, TALL, Walker } from './Walker';

/** 步行时的操作。x、z 为世界坐标里想走的方向，长度不超过 1 */
export interface FootInput { x: number; z: number; sprint: boolean; aim: boolean; fire: boolean; yaw: number; pitch: number; target: Vector3 | null }
export const REST_INPUT: FootInput = { x: 0, z: 0, sprint: false, aim: false, fire: false, yaw: 0, pitch: 0, target: null };
export const SPEED = { jog: 3.9, sprint: 6.5, crouch: 2, aim: 2.1, cover: 2, swim: 1.9, swimFast: 2.7 };
export const HEALTH = 100;
/** 躲多久开始回血、每秒回多少 */
const REGEN_WAIT = 4.5;
const REGEN = 9;

export interface PlayerEvents {
  shoot(w: Weapon, from: Vector3, dir: Vector3, spread: number): void;
  empty(): void;
  reload(start: boolean): void;
  /** 落脚：音量 0..1 */
  step(loud: number): void;
  hurt(amount: number, from: Vector3 | null): void;
  dead(): void;
  push(): void;
  splash(): void;
}
/** 躲藏处：树丛 */
export interface Hideout { x: number; z: number; r: number }

/** 下车后的玩家：移动、掩体、举枪、受伤 */
export class Player implements Suspect {
  readonly walker: Walker;
  readonly arsenal = new Arsenal();
  readonly fwd = new Vector3(0, 0, 1);
  readonly spec = { length: 0.6, width: 0.6 };
  readonly throttle = 0;
  readonly onFoot = true;
  readonly stance = stance();
  hp = HEALTH;
  dead = false;
  cover: Cover | null = null;
  /** 举枪程度 0..1，aiming 为按住瞄准 */
  raise = 0;
  aiming = false;
  /** 第一人称：身体一直朝着镜头方向 */
  facing = false;
  crouched = false;
  /** 正被几名警察抓着 */
  grabbed = 0;
  /** 躲在树丛里 */
  hidden = false;
  /** 混在路人中间 */
  blended = false;
  /** 附近的树丛（由游戏按位置提供） */
  hideouts: (x: number, z: number) => Hideout | null = () => null;
  private hip = 0;
  private side: 1 | -1 = 1;
  private leave = 0;
  private quiet = 99;
  private foot = 0;
  private pushing = 0;
  private wet = false;
  private kick = 0;
  /** 夜色和雨雾让人更难被看见（倍率） */
  shade = 1;
  /** 沿墙边探身的方向：1 左 -1 右 0 不探 */
  peek = 0;

  constructor(readonly physics: Physics, private readonly on: PlayerEvents, x = 0, y = -50, z = 0) { this.walker = new Walker(physics, x, y, z); }

  get pos() { return this.walker.pos; }
  get vel() { return this.walker.vel; }
  get grounded() { return this.walker.grounded ? 4 : 0; }
  get swimming() { return this.walker.swimming; }
  get tall() { return this.walker.tall; }
  get chest() { return this.walker.down > 0 ? 0.25 : this.walker.tall * 0.66; }
  get noise() { const v = this.walker.speed; return this.walker.crouch > 0.5 || v < 0.5 ? 0 : v > 5 ? 11 : v > 3 ? 6 : 3; }
  get exposure() {
    const w = this.walker;
    const v = w.speed;
    let e = w.crouch > 0.5 ? (v < 0.4 ? 0.42 : 0.56) : v < 0.4 ? 0.85 : v > 5 ? 1.2 : 1;
    if (w.swimming) e = 0.32;
    // 树丛里：走到跟前才看得见
    if (this.hidden) e *= 0.14;
    else if (this.blended && v < 4.5 && this.raise < 0.2) e *= 0.5;
    if (this.raise > 0.5) e = Math.max(e, 0.9);
    return e * this.shade;
  }

  /** 下车或出生：放到某处 */
  place(x: number, y: number, z: number, yaw: number) {
    this.walker.place(x, y, z, yaw);
    this.walker.crouch = 0;
    this.walker.wantCrouch = this.crouched = false;
    this.cover = null;
    this.raise = this.hip = this.kick = this.peek = this.grabbed = 0;
    this.sync();
  }
  revive() { this.hp = HEALTH; this.dead = false; this.quiet = 99; this.arsenal.reset(); }
  private sync() { this.fwd.set(Math.sin(this.walker.yaw), 0, Math.cos(this.walker.yaw)); }

  // ───────── 动作 ─────────
  crouch() {
    if (this.cover) { this.cover = null; this.crouched = true; return; }
    this.crouched = !this.crouched;
  }
  /** 空格：能翻就翻，否则跳 */
  jump(input: FootInput) {
    const w = this.walker;
    if (this.dead || w.down > 0) return false;
    const yaw = Math.hypot(input.x, input.z) > 0.2 ? Math.atan2(input.x, input.z) : this.cover ? Math.atan2(-this.cover.nx, -this.cover.nz) : w.yaw;
    this.cover = null;
    if (w.vault(yaw)) { this.crouched = false; return true; }
    if (this.crouched) { this.crouched = false; return true; }
    return w.jump();
  }
  /** 靠上掩体，或离开；身边没有掩体时返回 false */
  hug(yaw: number) {
    if (this.cover) { this.cover = null; this.crouched = false; return true; }
    const w = this.walker;
    if (this.dead || w.down > 0 || w.swimming || w.climb) return false;
    const c = findCover(this.physics, w.pos, yaw);
    if (!c) return false;
    this.cover = c;
    this.leave = 0;
    // 面朝镜头正看着的那一侧
    this.side = Math.sin(yaw) * c.nz - Math.cos(yaw) * c.nx >= 0 ? 1 : -1;
    return true;
  }
  /** 推开抓住自己的人 */
  shoveOff() {
    if (this.pushing > 0 || this.dead || this.walker.down > 0) return false;
    this.pushing = 0.5;
    this.on.push();
    return true;
  }
  reload() { if (!this.dead && this.arsenal.reload()) this.on.reload(true); }

  hurt(amount: number, from: Vector3 | null) {
    if (this.dead) return;
    this.quiet = 0;
    this.hp = Math.max(0, this.hp - amount);
    this.on.hurt(amount, from);
    if (this.hp > 0) return;
    this.dead = true;
    this.cover = null;
    this.walker.knock(this.vel.x * 0.4, 0, this.vel.z * 0.4, 1);
    this.walker.out = true;
    this.on.dead();
  }
  /** 只推进回血（坐在车里时） */
  rest(dt: number) {
    this.quiet += dt;
    // 缩在掩体后恢复得快些
    const safe = this.cover && !this.aiming ? 1.6 : 1;
    if (!this.dead && this.quiet > REGEN_WAIT / safe) this.hp = Math.min(HEALTH, this.hp + REGEN * safe * dt);
  }

  // ───────── 每个物理步 ─────────
  step(input: FootInput, cars: readonly CarBox[]) {
    const dt = STEP_DT;
    const w = this.walker;
    this.rest(dt);
    this.pushing = Math.max(0, this.pushing - dt);
    this.kick = Math.max(0, this.kick - dt * 9);
    const free = !this.dead && w.down <= 0;
    let len = Math.min(1, Math.hypot(input.x, input.z));
    if (!free) len = 0;
    const armed = free && !w.swimming && !w.climb && this.grabbed === 0 && this.pushing <= 0;
    this.hip = input.fire && armed ? 0.9 : Math.max(0, this.hip - dt);
    this.aiming = armed && input.aim;
    const up = armed && (this.aiming || this.hip > 0);
    this.raise = approach(this.raise, up ? 1 : 0, dt * (up ? 7 : 4.5));

    const h = this.hideouts(w.pos.x, w.pos.z);
    this.hidden = !!h && w.crouch > 0.5 && !w.swimming && Math.hypot(w.pos.x - h.x, w.pos.z - h.z) < h.r;

    if (this.cover && free) this.covered(input, len, up);
    else {
      this.peek = 0;
      const sprint = input.sprint && !up && len > 0.5;
      if (sprint && this.crouched) this.crouched = false;
      w.wantCrouch = this.crouched;
      let v = w.swimming ? (input.sprint ? SPEED.swimFast : SPEED.swim) : up ? SPEED.aim : w.crouch > 0.4 ? SPEED.crouch : sprint ? SPEED.sprint : SPEED.jog;
      if (this.grabbed) v *= 0.3;
      if (this.arsenal.reloading > 0) v *= 0.85;
      // 慢推摇杆就慢走
      v *= len;
      const k = len > 0.01 ? v / Math.hypot(input.x, input.z) : 0;
      if (free) {
        if (up || this.facing) w.turn(input.yaw, this.facing ? 26 : 16);
        else if (len > 0.05) w.turn(Math.atan2(input.x, input.z), w.swimming ? 4 : 11);
      }
      w.step(input.x * k, input.z * k, w.swimming ? 7 : len > 0.05 ? 26 : 34);
    }
    const bump = w.shove(cars);
    if (bump && bump.speed > 3.4 && !w.climb) this.struck(bump.speed, bump.nx, bump.nz);
    if (w.landed > 11.5) this.hurt((w.landed - 11) * 7, null);
    if (w.swimming && !this.wet) { this.on.splash(); this.crouched = false; }
    this.wet = w.swimming;
    if (w.grounded && w.speed > 0.6 && (this.foot += w.speed * dt) > (w.speed > 5 ? 1.55 : 0.95)) { this.foot = 0; this.on.step(w.crouch > 0.5 ? 0.12 : clamp01(w.speed / 6.5)); }

    this.shooting(input, up);
    this.sync();
  }
  private struck(speed: number, nx: number, nz: number) {
    if (this.walker.down > 0.4) return;
    this.cover = null;
    this.walker.knock(nx * speed * 0.85, Math.min(5, 1 + speed * 0.16), nz * speed * 0.85, 1.1 + Math.min(1.4, speed * 0.06));
    this.hurt(Math.max(0, (speed - 3) * 4.2), null);
  }

  /** 贴着掩体：只能沿墙挪；举枪时从上方或边缘探出去 */
  private covered(input: FootInput, len: number, up: boolean) {
    const w = this.walker;
    const c = this.cover!;
    const tx = c.nz;
    const tz = -c.nx;
    const along = input.x * tx + input.z * tz;
    const away = input.x * c.nx + input.z * c.nz;
    this.leave = away > 0.72 && len > 0.5 && !up ? this.leave + STEP_DT : 0;
    if (this.leave > 0.18 || (input.sprint && len > 0.5 && away > -0.3) || !w.grounded) { this.cover = null; this.crouched = c.low; return; }
    const toward = -(Math.sin(input.yaw) * c.nx + Math.cos(input.yaw) * c.nz);
    let tx1 = c.x;
    let tz1 = c.z;
    this.peek = 0;
    if (up) {
      // 朝墙外打不需要探身
      if (toward > -0.25 && !c.low) {
        const want = Math.sin(input.yaw) * tx + Math.cos(input.yaw) * tz;
        const edge = c.left && (want >= 0 || !c.right) ? 1 : c.right ? -1 : 0;
        if (!edge) { this.cover = null; this.crouched = false; return; }
        this.peek = edge;
        tx1 += tx * edge * 0.72;
        tz1 += tz * edge * 0.72;
      }
      w.turn(input.yaw, 16);
    } else {
      if (Math.abs(along) > 0.3 && len > 0.2) {
        const s = Math.sign(along) as 1 | -1;
        this.side = s;
        const d = SPEED.cover * STEP_DT * Math.min(1, Math.abs(along) * 1.4);
        const open = s > 0 ? c.left : c.right;
        // 走到边缘就停住
        const next = open ? null : settle(this.physics, c.x + tx * s * d, w.pos.y, c.z + tz * s * d, c.nx, c.nz);
        if (next) this.cover = next;
        tx1 = this.cover!.x;
        tz1 = this.cover!.z;
      } else {
        const same = settle(this.physics, c.x, w.pos.y, c.z, c.nx, c.nz);
        // 掩体被撞走了
        if (!same) { this.cover = null; this.crouched = c.low; return; }
        this.cover = same;
      }
      if (this.facing) w.turn(input.yaw, 20); else w.turn(Math.atan2(tx * this.side, tz * this.side), 9);
    }
    w.wantCrouch = c.low && !up;
    const dx = tx1 - w.pos.x;
    const dz = tz1 - w.pos.z;
    const d = Math.hypot(dx, dz);
    const v = clamp(d * 9, 0, 4.2);
    w.step(d > 0.02 ? (dx / d) * v : 0, d > 0.02 ? (dz / d) * v : 0, 60);
    if (d > 1.4) this.cover = null;
  }

  private shooting(input: FootInput, up: boolean) {
    const a = this.arsenal;
    const ready = up && this.raise > 0.85 && Math.abs(wrapAngle(input.yaw - this.walker.yaw)) < 0.5;
    const r = a.step(STEP_DT, input.fire && ready);
    if (r === 'loaded') this.on.reload(false);
    if (r === 'empty') { if (a.spare > 0) this.reload(); else this.on.empty(); }
    if (r !== 'fire') return;
    this.kick = 1;
    const { from, dir } = this.muzzle(input);
    const v = this.walker.speed;
    const spread = a.weapon.spread * (this.aiming ? 1 : 2.2) * (this.walker.crouch > 0.5 || this.cover ? 0.75 : 1) * (1 + v * 0.22) + a.bloom * (a.weapon.pellets > 1 ? 0.3 : 1);
    this.on.shoot(a.weapon, from, dir, spread);
    if (a.mag <= 0 && a.spare > 0) this.reload();
  }
  /** 枪口位置与射向；枪口顶到墙里时从胸口算起，免得隔墙开枪 */
  muzzle(input: FootInput) {
    const { pos } = this.walker;
    // 从眼睛的高度算弹道：准星越过车顶，子弹就要能越过车顶
    let eye = pos.y + (this.walker.crouch > 0.5 ? SHORT - 0.14 : TALL - 0.2);
    const cp = Math.cos(input.pitch);
    const dir = new Vector3(Math.sin(input.yaw) * cp, Math.sin(input.pitch), Math.cos(input.yaw) * cp);
    const from = new Vector3(pos.x - dir.z * 0.12 + dir.x * 0.55, eye + dir.y * 0.5, pos.z + dir.x * 0.12 + dir.z * 0.55);
    if (this.physics.between(pos.x, eye, pos.z, from.x, from.y, from.z, GROUPS.walk) !== null) from.set(pos.x, eye, pos.z);
    if (input.target) {
      // 枪口前就有矮东西挡着：抬高一点越过去
      const { target: q } = input;
      const near = this.physics.between(from.x, from.y, from.z, q.x, q.y, q.z, GROUPS.walk);
      if (near !== null && near < 2.4 && from.distanceTo(q) > near + 0.6) {
        eye += 0.16;
        if (this.physics.between(pos.x, eye, pos.z, from.x, eye, from.z, GROUPS.walk) === null) from.y = eye;
      }
      const t = input.target.clone().sub(from);
      if (t.dot(dir) > 0.6) dir.copy(t).normalize();
    }
    return { from, dir };
  }

  /** 填写动作姿态 */
  pose(input: FootInput, busted = false) {
    const s = this.stance;
    const w = this.walker;
    Object.assign(s, {
      vx: w.vel.x, vz: w.vel.z, vy: w.vel.y, crouch: w.crouch, aim: this.raise, aimYaw: input.yaw, aimPitch: input.pitch, grounded: w.grounded || w.airTime < 0.08, swimming: w.swimming,
      climb: w.climb ? w.climb.t : null, down: w.down, out: w.out, surrender: busted ? 1 : 0, reach: this.pushing > 0.12 ? 1 : 0, kick: this.kick, hug: this.cover && !this.cover.low && this.raise < 0.3 && !this.facing ? 0.35 * this.side : 0,
      reload: this.arsenal.reloading > 0 ? 1 - this.arsenal.reloading / this.arsenal.weapon.reload : 0,
    });
    return s;
  }
}
