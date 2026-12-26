import { COND } from '../core/conditions';
import { Vector3 } from 'three';
import { clamp, clamp01, type Rng } from '../core/math';
import { GROUPS, type Physics } from '../core/physics';
import type { Suspect } from '../police/suspect';
import type { Wanted } from '../police/Wanted';
import { type Clip, type Cue, caption } from '../voice/script';
import { Chopper, Orbit } from './Chopper';

export interface AirEvents {
  /** 空中单位的电台 */
  say(text: string, cue: Cue): void;
  /** 空中狙击手开火 */
  fire?(from: Vector3, dir: Vector3): void;
}
/** 树冠：x、z 为中心，r 为半径，y 为树冠底部高度 */
export interface Canopy { x: number; z: number; r: number; y: number; h: number }
const CELL = 10;
/** 按格子索引树冠，返回某点四周的几棵 */
export function canopyIndex(list: readonly Canopy[]) {
  const key = (i: number, j: number) => (i + 512) * 2048 + j + 512;
  const map = new Map<number, Canopy[]>();
  for (const c of list) { const k = key(Math.floor(c.x / CELL), Math.floor(c.z / CELL)); const l = map.get(k); if (l) l.push(c); else map.set(k, [c]); }
  return (x: number, z: number): readonly Canopy[] => {
    const out: Canopy[] = [];
    const i = Math.floor(x / CELL);
    const j = Math.floor(z / CELL);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const l = map.get(key(i + a, j + b)); if (l) out.push(...l); }
    return out;
  };
}
export type AirState = 'base' | 'come' | 'track' | 'search' | 'home' | 'hurt';

/** 从几星开始派直升机；狙击手从几星开始开火 */
export const AIR_STARS = 3;
export const AIR_GUN = 5;
/** 能在空中看清目标的距离，以及一次能盯多久、回去加油多久 */
const SIGHT = 190;
const FUEL = 95;
const REFUEL = 42;
const HEALTH = 240;
/** 探照灯照亮的半径 */
export const SPOT = 13;
const _a = new Vector3();
const _b = new Vector3();

/** 警用直升机：跟踪、探照灯搜索、五星时的空中狙击 */
export class AirUnit {
  readonly body: Chopper;
  state: AirState = 'base';
  /** 看得见并认得出玩家 */
  sees = false;
  /** 视线没有被挡住（不管认不认得） */
  view = false;
  hp = HEALTH;
  fuel = FUEL;
  /** 探照灯照着的地面点 */
  readonly spot = new Vector3();
  /** 狙击手瞄准的进度 0..1 */
  aim = 0;
  /** 头顶有遮挡：树冠、桥、棚子 */
  covered = false;
  canopies: (x: number, z: number) => readonly Canopy[] = () => [];
  enabled = true;
  private readonly orbit: Orbit;
  private wait = 9;
  private lit = 0;
  private sweep = 0;
  private talk = 0;
  private lost = 0;
  private readonly look = new Vector3();
  private readonly still = new Vector3();

  constructor(private readonly physics: Physics, private readonly rand: Rng, private readonly on: AirEvents) {
    this.body = new Chopper(physics, 86, 18);
    this.orbit = new Orbit(46, 44, rand() * 6);
  }
  get out() { return this.state !== 'base'; }
  get active() { return this.state === 'track' || this.state === 'search' || this.state === 'come'; }

  reset() { this.state = 'base'; this.sees = this.view = this.covered = false; this.hp = HEALTH; this.fuel = FUEL; this.wait = 9; this.aim = this.lit = 0; this.body.pos.set(0, -200, 0); }
  /** 被玩家打中；返回是否被打退 */
  hit(damage: number) {
    if (!this.out || this.state === 'hurt') return false;
    this.hp -= damage;
    if (this.hp > 0) return false;
    this.leave('hurt');
    this.wait = 70;
    this.call('pHit');
    return true;
  }
  private call(c: Clip) { this.on.say(caption(c), c); }
  private leave(state: 'home' | 'hurt') {
    this.state = state;
    this.sees = this.view = false;
    this.aim = 0;
    // 往背离玩家的方向飞走
    const a = this.rand() * Math.PI * 2;
    this.still.set(this.body.pos.x + Math.sin(a) * 900, this.body.pos.y + 45, this.body.pos.z + Math.cos(a) * 900);
  }

  /** 从 from 看目标：墙、桥面、树冠都会挡 */
  private clear(from: Vector3, p: Suspect) {
    const y = p.pos.y + (p.onFoot ? 1.2 : 1);
    return this.physics.between(from.x, from.y - 0.8, from.z, p.pos.x, y, p.pos.z, GROUPS.ray) === null;
  }
  /** 视线穿过几层树冠 */
  private shade(from: Vector3, p: Suspect) {
    const dx = from.x - p.pos.x; const dy = from.y - p.pos.y; const dz = from.z - p.pos.z;
    for (const c of this.canopies(p.pos.x, p.pos.z)) {
      for (const h of [c.y + c.h * 0.25, c.y + c.h * 0.6]) {
        const t = (h - p.pos.y) / dy;
        if (t > 0 && t < 1 && Math.hypot(p.pos.x + dx * t - c.x, p.pos.z + dz * t - c.z) < c.r) return true;
      }
    }
    return false;
  }

  /** 约 10 次每秒：看得见吗、认得出吗 */
  sense(p: Suspect, known: boolean, wanted: Wanted, dt: number) {
    this.sees = this.view = false;
    if (!this.active) return;
    const { pos } = this.body;
    const flat = Math.hypot(pos.x - p.pos.x, pos.z - p.pos.z);
    const open = flat < SIGHT * COND.haze && this.clear(pos, p);
    const v = p.vel.length();
    const shade = open && this.shade(pos, p);
    this.covered = flat < 130 && (!open || shade);
    // 树荫底下慢慢走很难发现，车开快了还是藏不住
    this.view = open && !(shade && v < (p.onFoot ? 5.5 : 7));
    if (!this.view) { this.lit = Math.max(0, this.lit - dt * 0.6); return; }
    if (this.state === 'track') { this.sees = known; return; }
    // 搜索：被探照灯扫到，或在开阔地里跑得显眼
    const beam = Math.hypot(this.spot.x - p.pos.x, this.spot.z - p.pos.z) < SPOT ? 1.9 : 0;
    const wild = (p.onFoot ? v > 5 : v > 15) ? 0.55 : 0;
    const near = flat < 75 ? 0.16 : 0;
    this.lit = clamp01(this.lit + dt * (beam + wild + near) * (p.exposure ?? 1) * (known ? 1 : 0.3) * (wanted.state === 'chase' ? 3 : 1));
    if (this.lit >= 1) this.sees = known || beam > 0;
  }

  step(dt: number, p: Suspect, wanted: Wanted, road: string) {
    const { body } = this;
    if (!this.enabled) return;
    if (this.state === 'base') {
      this.fuel = FUEL;
      if (wanted.stars < AIR_STARS) { this.wait = Math.min(this.wait, 7); return; }
      if ((this.wait -= dt) > 0) return;
      // 从远处飞来，不在眼前冒出来
      const a = this.rand() * Math.PI * 2;
      const x = clamp(wanted.last.x + Math.sin(a) * 420, -1070, 1070);
      const z = clamp(wanted.last.z + Math.cos(a) * 420, -1070, 1070);
      body.place(x, Math.max(body.roof(x, z), wanted.last.y) + 70, z, Math.atan2(wanted.last.x - x, wanted.last.z - z));
      body.shake = 0;
      this.hp = HEALTH;
      this.state = 'come';
      this.spot.copy(p.pos);
      this.call('dAir');
      return;
    }
    if (this.state === 'home' || this.state === 'hurt') {
      body.shake = this.state === 'hurt' ? 1 : 0;
      body.step(dt, this.still, _a.set(0, 0, 0), this.still, 22);
      if (body.pos.distanceTo(p.pos) > 520) { this.state = 'base'; body.pos.set(0, -200, 0); }
      return;
    }
    if (!wanted.stars) { this.leave('home'); return; }
    this.fuel -= dt;
    if (this.fuel <= 0 && this.aim === 0) { this.leave('home'); this.wait = REFUEL; this.call('pFuel'); return; }
    const last = _b.set(wanted.last.x, wanted.last.y, wanted.last.z);
    const chase = wanted.state === 'chase';
    const target = chase ? p.pos : last;
    const flat = Math.hypot(body.pos.x - target.x, body.pos.z - target.z);
    if (this.state === 'come' && flat < 110) { this.state = chase ? 'track' : 'search'; this.talk = 2; }
    if (this.state !== 'come') {
      const now = chase ? 'track' : 'search';
      if (now !== this.state) { this.state = now; this.sweep = 0; this.lit = 0; if (now === 'search') this.call('pSearch'); }
    }
    // 追捕时绕着目标盘旋；搜索时在搜索圈里兜圈
    if (this.state === 'search') {
      this.sweep += dt;
      const r = Math.min(wanted.radius * 0.72, 18 + this.sweep * 4.2);
      const a = this.sweep * Math.min(0.55, 15 / r) + 1;
      _a.set(last.x + Math.sin(a) * r, 0, last.z + Math.cos(a) * r);
      // 灯在机身前方左右扫
      const w = Math.sin(this.sweep * 1.3) * 20;
      this.spot.x += (_a.x + Math.cos(a) * w - this.spot.x) * (1 - Math.exp(-2.4 * dt));
      this.spot.z += (_a.z - Math.sin(a) * w - this.spot.z) * (1 - Math.exp(-2.4 * dt));
      const back = Math.max(0, r - 34);
      this.look.set(last.x + Math.sin(a - 0.25) * back, 0, last.z + Math.cos(a - 0.25) * back);
      this.look.y = Math.max(last.y, body.floor) + 44;
      body.step(dt, this.look, _a.set(0, 0, 0), this.spot, 16);
    } else {
      const g = this.orbit.step(dt, body, target, p.vel, (from) => this.clear(from, p));
      body.step(dt, g, chase ? p.vel : _a.set(0, 0, 0), target, 13);
      const k = 1 - Math.exp(-(this.view ? 7 : 1.4) * dt);
      this.spot.x += (target.x - this.spot.x) * k;
      this.spot.z += (target.z - this.spot.z) * k;
    }
    this.spot.y = this.physics.groundY(this.spot.x, Math.min(body.pos.y - 1, target.y + 40), this.spot.z) ?? target.y;
    this.gun(dt, p, wanted);
    // 播报：看见时报位置，丢了也说一声
    this.lost = this.sees ? 0 : this.lost + dt;
    if ((this.talk -= dt) <= 0 && this.state === 'track' && this.sees) {
      this.talk = 15 + this.rand() * 9;
      const v = p.vel.length();
      const c: Clip = p.onFoot ? 'pFoot' : v < 3 ? 'pStop' : v > 33 ? 'pTrack2' : 'pTrack1';
      this.on.say(road ? caption(c).replace('：', `：${road}，`) : caption(c), c);
    }
  }
  /** 五星时机上狙击手压制：先用红点瞄准，给玩家躲开的时间 */
  private gun(dt: number, p: Suspect, wanted: Wanted) {
    const flat = Math.hypot(this.body.pos.x - p.pos.x, this.body.pos.z - p.pos.z);
    if (wanted.stars < AIR_GUN || !this.sees || flat > 95) { this.aim = Math.max(0, this.aim - dt * 1.5); return; }
    this.aim += dt / 2.1;
    if (this.aim < 1) return;
    this.aim = -0.9;
    const from = _a.copy(this.body.pos).add(_b.set(0, 1.1, 0));
    const t = from.distanceTo(p.pos) / 420;
    // 瞄的是提前量，急转弯就打不中
    const dir = _b.set(p.pos.x + p.vel.x * t, p.pos.y + (p.onFoot ? p.chest ?? 1.1 : 0.55), p.pos.z + p.vel.z * t).sub(from).normalize();
    const k = 0.006 + Math.min(0.02, p.vel.length() * 0.0005);
    dir.x += (this.rand() - 0.5) * k * 2; dir.y += (this.rand() - 0.5) * k * 2; dir.z += (this.rand() - 0.5) * k * 2;
    this.on.fire?.(from.clone(), dir.normalize().clone());
  }
}
