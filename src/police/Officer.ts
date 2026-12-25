import { Vector3 } from 'three';
import { scatter } from '../combat/Ballistics';
import { type WeaponId, WEAPONS } from '../combat/weapons';
import { approach, clamp, clamp01, wrapAngle } from '../core/math';
import { GROUPS, STEP_DT } from '../core/physics';
import { type Stance, stance } from '../foot/animate';
import type { Field } from '../foot/Field';
import { Runner } from '../foot/Runner';
import { type CarBox, Walker } from '../foot/Walker';
import type { Rank } from './crew';
import type { PoliceUnit } from './PoliceUnit';
import type { Suspect } from './suspect';
import type { Wanted } from './Wanted';

/** 体力、武器、奔跑速度、开枪准头（越小越准） */
export const RANKS: Record<Rank, { hp: number; weapon: WeaponId; run: number; aim: number; hurt: number; burst: number }> = {
  patrol: { hp: 100, weapon: 'pistol', run: 6.1, aim: 1.3, hurt: 7, burst: 3 },
  pursuit: { hp: 125, weapon: 'shotgun', run: 6.2, aim: 1.15, hurt: 2.7, burst: 1 },
  swat: { hp: 190, weapon: 'smg', run: 5.7, aim: 1.05, hurt: 4.2, burst: 5 },
};
/** 警察之间共用的情况 */
export interface Brief {
  field: Field;
  player: Suspect;
  wanted: Wanted;
  /** 可以开枪；否则只抓人 */
  lethal: boolean;
  /** 看得多远、玩家有多不显眼 */
  sight: number;
  exposure: number;
  /** 警察认不认得玩家现在的样子 */
  known: boolean;
  cars: readonly CarBox[];
  officers: readonly Officer[];
  /** 同时允许几个人开火 */
  shooters: number;
  rand: () => number;
  shoot(o: Officer, from: Vector3, dir: Vector3): void;
  shout(o: Officer): void;
}
export type Duty = 'chase' | 'fight' | 'search' | 'board' | 'wait';
type Place = { x: number; y: number; z: number };
const _v = new Vector3();

/** 下车的警察 */
export class Officer {
  readonly body: Walker;
  readonly legs: Runner;
  readonly stance: Stance = stance();
  duty: Duty = 'wait';
  hp: number;
  dead = false;
  /** 认出并看着玩家 */
  sees = false;
  /** 看得到（但可能还没认出来） */
  view = false;
  /** 警觉 0..1，满了就发现 */
  aware = 0;
  dist = 999;
  /** 离开视线多久了 */
  unseen = 0;
  /** 正抓着玩家 */
  grabbing = false;
  age = 0;
  aim = 0;
  aimYaw = 0;
  aimPitch = 0;
  kick = 0;
  /** 选定的掩体位置 */
  spot: Place | null = null;
  /** 正探身或站着开火 */
  hot = false;
  private timer: number;
  private wait = 0;
  private shots = 0;
  /** 连续看住玩家多久：刚探头的目标打不准 */
  private bead = 0;
  private cool = 0;
  private breath = 5;
  private press = 0;
  private flinch = 0;
  private look = 0;
  private repath = 0;
  private side: 1 | -1;

  constructor(readonly id: number, readonly rank: Rank, field: Field, body: Walker, public home: PoliceUnit | null) {
    this.body = body;
    this.legs = new Runner(body, field);
    this.hp = RANKS[rank].hp;
    this.timer = (id % 6) / 60;
    this.side = id % 2 ? 1 : -1;
    this.aimYaw = body.yaw;
  }
  get pos() { return this.body.pos; }
  get able() { return !this.dead && this.body.down <= 0; }
  /** 拔枪了没有 */
  get armed() { return this.aim > 0.05 || this.duty === 'fight'; }

  // ───────── 感知 ─────────
  private sense(b: Brief, dt: number) {
    const { pos } = this;
    const p = b.player;
    _v.copy(p.pos).sub(pos);
    this.dist = _v.length();
    this.view = this.able && this.visible(b);
    if (this.view) {
      this.unseen = 0;
      const near = 1 - this.dist / (b.sight * b.exposure);
      // 追捕中盯着的人一眼就能认出来；搜索时要多看一会儿，离得越近越快
      const rate = b.wanted.state === 'chase' && b.known ? 9 : (b.known ? 0.55 + near * 2.6 : 0.2 + near * 1.1) * clamp(b.exposure * 1.3, 0.35, 1.3);
      this.aware = Math.min(1, this.aware + rate * dt);
    } else {
      this.unseen += dt;
      // 听到身后的脚步
      const loud = p.noise ?? 0;
      if (b.wanted.stars && this.able && this.dist < loud) { this.aware = Math.min(0.85, this.aware + dt * 1.4); this.look = Math.atan2(_v.x, _v.z); this.body.turn(this.look, 40); }
      this.aware = Math.max(0, this.aware - dt * (this.unseen > 1 ? 0.4 : 0));
    }
    this.sees = this.view && this.aware >= 1;
  }
  private visible(b: Brief) {
    const range = b.sight * b.exposure;
    if (this.dist > range) return false;
    const { body } = this;
    const close = 3.5 + 5 * b.exposure;
    const f = this.dist > 0.1 ? (_v.x * Math.sin(this.facing) + _v.z * Math.cos(this.facing)) / this.dist : 1;
    if (this.dist > close && f < (b.wanted.state === 'chase' ? 0 : 0.34)) return false;
    return this.line(b, body.pos.x, body.pos.y + body.tall - 0.14, body.pos.z);
  }
  private get facing() { return this.aim > 0.3 ? this.aimYaw : this.body.yaw; }
  /** 从某处看得到玩家的头或胸口 */
  private line(b: Brief, x: number, y: number, z: number) {
    const p = b.player;
    const g = p.onFoot ? GROUPS.walk : GROUPS.ray;
    const { physics } = this.body;
    const q = p.pos;
    if (p.onFoot && physics.between(x, y, z, q.x, q.y + (p.tall ?? 1.7) - 0.16, q.z, g) === null) return true;
    return physics.between(x, y, z, q.x, q.y + (p.chest ?? 0.95), q.z, g) === null;
  }

  // ───────── 决策（每秒约 10 次） ─────────
  think(b: Brief) {
    const dt = 0.1;
    this.sense(b, dt);
    if (!this.able) { this.grabbing = false; this.hot = false; return; }
    const { wanted, player } = b;
    const was = this.duty;
    const riding = !player.onFoot;
    const home = this.home;
    const back = home && home.role !== 'dead' && home.dist < 220 && Math.hypot(home.car.pos.x - this.pos.x, home.car.pos.z - this.pos.z) < 60;
    if (!wanted.stars) this.duty = back ? 'board' : 'wait';
    // 玩家开着车：追得上就回车上，守着路障的留在原地
    else if (riding && (player.vel.length() > 5 || this.dist > 28)) this.duty = back && home!.role !== 'hold' ? 'board' : b.lethal && wanted.state === 'chase' && this.dist < 70 ? 'fight' : 'wait';
    else if (wanted.state === 'search') this.duty = 'search';
    else if (b.lethal) this.duty = 'fight';
    else this.duty = 'chase';
    if (was !== this.duty) { this.legs.stop(); this.spot = null; this.hot = false; this.wait = 0; this.repath = 0; if (this.duty === 'fight' && was !== 'fight') this.wait = 0.2 + b.rand() * 0.5; }
    this.repath -= dt;
    this.wait -= dt;
    if (this.duty === 'fight') this.tactics(b);
    else if (this.duty === 'search') this.patrol(b);
    else if (this.duty === 'board' && this.repath <= 0) {
      this.repath = 1.2;
      const d = home!.door(this.id);
      if (!this.legs.to(d, 700)) this.legs.stop();
    }
    this.grabbing = this.duty === 'chase' && !riding && this.dist < 1.35 && Math.abs(player.pos.y - this.pos.y) < 1.2 && this.sees && this.flinch <= 0;
  }

  /** 枪战：找掩体、探身、压上去 */
  private tactics(b: Brief) {
    const p = b.player;
    if (this.spot) {
      // 掩体失效：玩家绕到侧面，或离得太近
      const s = this.spot;
      const d = Math.hypot(p.pos.x - s.x, p.pos.z - s.z);
      const bare = this.legs.arrived && !this.hot && this.body.crouch > 0.8 && this.view && this.dist < 40;
      if (d < 4.5 || d > 38 || (bare && this.wait < 0.6)) { this.spot = null; this.hot = false; }
    }
    if (!this.spot) {
      if (this.repath <= 0) {
        this.repath = 1.1 + b.rand() * 0.6;
        const s = this.shelter(b);
        if (s && this.legs.to(s, 380)) { this.spot = s; this.hot = false; this.wait = 0.5 + b.rand() * 0.6; return; }
      }
      // 没有掩体：看得见就站着打，看不见就压过去
      this.hot = this.sees && this.dist < 45 && this.token(b);
      return;
    }
    if (!this.legs.arrived) { this.hot = this.sees && this.dist < 14 && this.token(b); return; }
    if (this.wait > 0) return;
    if (this.hot) {
      this.hot = false;
      this.wait = 0.9 + b.rand() * 1.5;
      if (++this.press > 2 + (this.id % 3)) { this.press = 0; this.spot = null; this.repath = 0; }
      return;
    }
    // 站起来看得到人才探身；一直看不到就往前压
    const { pos } = this;
    if (this.line(b, pos.x, pos.y + 1.6, pos.z)) { if (this.token(b)) { this.hot = true; this.shots = 0; this.cool = 0.3 + b.rand() * 0.3; this.wait = 1.3 + b.rand() * 1.1; } else this.wait = 0.4; } else { this.press++; this.wait = 0.5; if (this.press > 3) { this.press = 0; this.spot = null; this.repath = 0; } }
  }
  private token(b: Brief) { return this.hot || b.officers.filter((o) => o.hot && !o.dead).length < b.shooters; }

  /** 挑一个能挡住玩家射线、又离得不远的位置 */
  private shelter(b: Brief): Place | null {
    const p = b.player.pos;
    const { pos, body } = this;
    const { physics } = body;
    const eye = p.y + 1.5;
    const list: Place[] = [];
    for (const c of b.cars) {
      if (Math.hypot(c.vx, c.vz) > 1 || Math.hypot(c.x - pos.x, c.z - pos.z) > 24 || Math.abs(c.y - pos.y) > 2.5) continue;
      const dx = c.x - p.x;
      const dz = c.z - p.z;
      const l = Math.hypot(dx, dz);
      if (l < 5) continue;
      const s = Math.sin(c.yaw);
      const k = Math.cos(c.yaw);
      const along = (dx * s + dz * k) / l;
      const side = (dx * k - dz * s) / l;
      // 车身背对玩家的那一面，左右再各偏一点
      for (const o of [-1, 0, 1]) {
        const u = Math.abs(side) > Math.abs(along) * 0.6 ? [o * c.hl * 0.55, Math.sign(side) * (c.hw + 0.55)] : [Math.sign(along) * (c.hl + 0.55), o * c.hw * 0.5];
        list.push({ x: c.x + s * u[0] + k * u[1], y: c.y, z: c.z + k * u[0] - s * u[1] });
      }
    }
    for (let i = 0; i < 7; i++) { const q = b.field.random(pos, 3 + Math.floor(b.rand() * 8), b.rand); if (q) list.push(q); }
    // 其他人都在哪个方向：尽量散开，形成夹击
    const others = b.officers.filter((o) => o !== this && !o.dead && o.duty === 'fight');
    let best: Place | null = null;
    let top = -Infinity;
    const ideal = Math.max(8, 17 - this.age * 0.12);
    for (const q of list) {
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      const mine = Math.hypot(q.x - pos.x, q.z - pos.z);
      if (d < 6.5 || d > 36 || others.some((o) => o.spot && Math.hypot(o.spot.x - q.x, o.spot.z - q.z) < 1.5)) continue;
      let score = -mine * 0.42 - Math.abs(d - ideal) * 0.32;
      const a = Math.atan2(q.x - p.x, q.z - p.z);
      for (const o of others) score -= Math.max(0, 0.55 - Math.abs(wrapAngle(a - Math.atan2(o.pos.x - p.x, o.pos.z - p.z)))) * 2.2;
      if (score <= top) continue;
      // 蹲下藏得住、站起来打得到
      if (physics.between(p.x, eye, p.z, q.x, q.y + 0.75, q.z, GROUPS.walk) === null) continue;
      if (physics.between(p.x, eye, p.z, q.x, q.y + 1.6, q.z, GROUPS.walk) !== null) score -= 2.5;
      if (score > top) { top = score; best = q; }
    }
    return best;
  }
  /** 搜索：先去最后目击点，再在附近转悠 */
  private patrol(b: Brief) {
    if (!this.legs.arrived || this.wait > 0) return;
    const l = b.wanted.last;
    const far = Math.hypot(l.x - this.pos.x, l.z - this.pos.z);
    this.wait = 0.6 + b.rand() * 1.8;
    this.look = this.body.yaw + (b.rand() - 0.5) * 2.6;
    if (far > 9 && this.press === 0) { this.press = 1; if (this.legs.to(l, 900)) return; }
    this.press = 1;
    const from = far > 30 ? _v.set(l.x, l.y, l.z) : this.pos;
    const q = b.field.random(from, 8 + Math.floor(b.rand() * 16), b.rand);
    if (q) this.legs.to(q, 600);
  }

  // ───────── 每个物理步 ─────────
  step(b: Brief) {
    const dt = STEP_DT;
    const { body, legs } = this;
    this.age += dt;
    this.kick = Math.max(0, this.kick - dt * 9);
    this.flinch = Math.max(0, this.flinch - dt);
    if ((this.timer -= dt) <= 0) { this.timer += 0.1; this.think(b); }
    if (!this.able) { this.aim = 0; body.step(0, 0); return; }
    const p = b.player;
    const info = RANKS[this.rank];
    let want = 0;
    body.wantCrouch = false;
    if (this.duty === 'chase') {
      // 冲刺几秒就要喘口气：直线跑得过玩家，但追不久
      const near = this.dist < 14;
      this.breath = clamp(this.breath + dt * (near && this.breath > 0 ? -1 : 0.55), -2, 4);
      const v = this.breath > 0 && near ? info.run + 0.75 : info.run - 0.75;
      if (this.grabbing) { body.turn(Math.atan2(p.pos.x - this.pos.x, p.pos.z - this.pos.z), 14); body.step(p.vel.x, p.vel.z); } else if (this.dist < 4 && this.sees && Math.abs(p.pos.y - this.pos.y) < 1) legs.move((p.pos.x - this.pos.x) / this.dist, (p.pos.z - this.pos.z) / this.dist, v);
      else if (!legs.chase(v)) { this.watch(p); want = this.sees && !p.swimming && this.dist < 25 && b.lethal ? 1 : 0; }
    } else if (this.duty === 'fight') {
      const firing = this.hot && this.flinch <= 0;
      if (this.spot && !legs.arrived) legs.follow(firing ? 2.4 : info.run - 0.4);
      else if (this.spot) { body.wantCrouch = !this.hot; legs.rest(); } else if (this.sees && this.dist < 24) {
        // 开阔地：一边横移一边打
        const a = Math.atan2(p.pos.x - this.pos.x, p.pos.z - this.pos.z) + this.side * 1.35;
        if (Math.floor(this.age / 1.7) % 2) legs.rest(); else this.strafe(Math.sin(a), Math.cos(a));
      } else if (!legs.chase(this.sees ? 3.2 : 4.4)) legs.rest();
      want = firing || (this.sees && !this.spot) ? 1 : 0;
      if (want || (this.spot && legs.arrived)) this.face(p, firing ? 9 : 6);
    } else if (this.duty === 'search') {
      if (legs.follow(this.press ? 2.3 : 4.2)) body.turn(this.look, 2.2);
      if (this.aware > 0.25) { this.face(p, 4); legs.stop(); }
      want = b.lethal ? 0.35 : 0;
    } else if (this.duty === 'board') legs.follow(info.run - 0.6);
    else { legs.rest(); if (this.sees) this.watch(p); }
    this.aim = approach(this.aim, want, dt * (want > this.aim ? 4.5 : 3.5));
    if (this.aim > 0.5) body.turn(this.aimYaw, 12);
    this.trigger(b, info);
  }
  /** 沿某方向横移，身体仍朝着玩家 */
  private strafe(x: number, z: number) { this.body.step(x * 1.9, z * 1.9); }
  private watch(p: Suspect) { this.legs.rest(); this.body.turn(Math.atan2(p.pos.x - this.pos.x, p.pos.z - this.pos.z), 6); }
  private face(p: Suspect, rate: number) {
    const dx = p.pos.x - this.pos.x;
    const dz = p.pos.z - this.pos.z;
    const yaw = Math.atan2(dx, dz);
    this.aimYaw = wrapAngle(this.aimYaw + clamp(wrapAngle(yaw - this.aimYaw), -rate * STEP_DT, rate * STEP_DT));
    this.aimPitch = Math.atan2(p.pos.y + (p.chest ?? 0.95) - this.pos.y - 1.4, Math.hypot(dx, dz));
    if (this.legs.arrived) this.body.turn(yaw, rate);
  }

  private trigger(b: Brief, info: (typeof RANKS)[Rank]) {
    this.cool -= STEP_DT;
    this.bead = clamp(this.bead + STEP_DT * (this.view ? 1 : -2.5), 0, 1.8);
    if (!this.hot || this.aim < 0.92 || this.cool > 0 || this.flinch > 0 || !this.sees) return;
    const p = b.player;
    if (Math.abs(wrapAngle(Math.atan2(p.pos.x - this.pos.x, p.pos.z - this.pos.z) - this.aimYaw)) > 0.2) return;
    const w = WEAPONS[info.weapon];
    this.shots++;
    const rest = this.shots % info.burst === 0;
    this.cool = rest ? 0.55 + b.rand() * 0.6 : Math.max(60 / w.rate, 0.13) * (1 + b.rand() * 0.4);
    this.kick = 1;
    const from = new Vector3(this.pos.x + Math.sin(this.aimYaw) * 0.6, this.pos.y + this.body.tall - 0.24, this.pos.z + Math.cos(this.aimYaw) * 0.6);
    const dir = new Vector3(p.pos.x, p.pos.y + (p.chest ?? 0.95), p.pos.z).sub(from);
    const d = dir.length();
    dir.divideScalar(d);
    // 离得远、目标跑得快就打不准
    const miss = (0.3 + d * 0.021) * (1 + clamp01(p.vel.length() / 7) * 0.9) * info.aim * (2.1 - this.bead * 0.61);
    scatter(dir, miss / Math.max(4, d), b.rand, dir);
    b.shoot(this, from, dir);
  }

  // ───────── 受击 ─────────
  /** 返回 true 表示被放倒 */
  hurt(n: number, dir: Vector3) {
    if (this.dead) return false;
    this.hp -= n;
    this.flinch = 0.35;
    this.aware = 1;
    if (this.hp > 0) return false;
    this.dead = true;
    this.hot = this.grabbing = false;
    this.legs.stop();
    this.body.knock(dir.x * 2.2, 0.4, dir.z * 2.2, 1);
    this.body.out = true;
    return true;
  }
  /** 听到动静：转过去看 */
  alarm(x: number, z: number) { this.aware = Math.max(this.aware, 0.9); this.look = Math.atan2(x - this.pos.x, z - this.pos.z); if (this.duty === 'search' || this.duty === 'wait') { this.legs.stop(); this.wait = 1.2; this.body.turn(this.look, 60); } }
  /** 被推开或撞倒 */
  topple(vx: number, vz: number, seconds: number, up = 1) { this.grabbing = this.hot = false; this.body.knock(vx, up, vz, seconds); this.flinch = 0.5; }

  pose() {
    const w = this.body;
    return Object.assign(this.stance, {
      vx: w.vel.x, vz: w.vel.z, vy: w.vel.y, crouch: w.crouch, aim: this.aim, aimYaw: this.aimYaw, aimPitch: this.aimPitch, grounded: w.grounded || w.airTime < 0.08, swimming: w.swimming,
      climb: null, down: w.down, out: w.out, reach: this.grabbing ? 0.9 : 0, kick: this.kick,
    });
  }
}
