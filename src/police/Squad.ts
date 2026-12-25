import { Vector3 } from 'three';
import { GROUPS, type Physics, STEP_DT } from '../core/physics';
import { Field } from '../foot/Field';
import { type CarBox, Walker } from '../foot/Walker';
import { CREW, type Rank } from './crew';
import { type Brief, Officer } from './Officer';
import type { PoliceUnit } from './PoliceUnit';
import { RESPONSE } from './response';
import type { Suspect } from './suspect';
import type { Wanted } from './Wanted';

/** 掉在地上的枪 */
export interface Drop { x: number; y: number; z: number; weapon: 'pistol' | 'smg' | 'shotgun'; rounds: number; age: number }

export interface SquadEvents {
  shoot(o: Officer, from: Vector3, dir: Vector3): void;
  /** 警察被车撞倒 */
  ran(o: Officer, speed: number, car: CarBox): void;
}

/** 下车作战的警察：下车、回车、共用的寻路场 */
export class Squad {
  readonly officers: Officer[] = [];
  readonly drops: Drop[] = [];
  readonly field: Field;
  private ids = 0;
  private readonly goal = new Vector3();
  private readonly brief: Brief;

  constructor(private readonly physics: Physics, wanted: Wanted, rand: () => number, private readonly on: SquadEvents) {
    this.field = new Field(physics);
    this.brief = {
      field: this.field, player: null as unknown as Suspect, wanted, lethal: false, sight: 90, exposure: 1, known: true, cars: [], officers: this.officers, shooters: 2, rand,
      shoot: (o, a, d) => on.shoot(o, a, d), shout: () => undefined,
    };
  }
  get active() { return this.officers.filter((o) => !o.dead); }
  get seen() { return this.officers.some((o) => o.sees); }

  // ───────── 上下车 ─────────
  /** 一车人下来 */
  dismount(u: PoliceUnit) {
    const c = CREW[u.variant];
    if (!c || u.crew <= 0) return;
    const cap = RESPONSE[this.brief.wanted.stars].foot;
    const { car } = u;
    const n = Math.min(u.crew, Math.max(0, cap - this.active.length));
    if (!n) return;
    for (let i = 0; i < n; i++) {
      const p = u.door(i);
      const y = this.physics.groundY(p.x, car.pos.y + 1.6, p.z);
      if (y === null || Math.abs(y - car.pos.y) > 1.6) continue;
      const w = new Walker(this.physics, p.x, y + 0.02, p.z, Math.atan2(car.fwd.x, car.fwd.z));
      const o = new Officer(this.ids++, c.rank, this.field, w, u);
      o.aware = this.brief.wanted.state === 'chase' ? 1 : 0;
      this.officers.push(o);
      u.crew--;
    }
    u.out = true;
  }
  /** 检查站等处直接站着的警察 */
  post(rank: Rank, x: number, y: number, z: number, yaw: number, home: PoliceUnit) {
    const o = new Officer(this.ids++, rank, this.field, new Walker(this.physics, x, y, z, yaw), home);
    this.officers.push(o);
    return o;
  }
  /** 能不能在这里下车：离玩家够近，或者车已经开到最近的地方 */
  private wants(u: PoliceUnit, p: Suspect) {
    if (u.out || u.crew <= 0 || u.car.vel.length() > 2.6 || u.car.up.y < 0.6) return false;
    // 车被打坏了：里面的人下来接着追
    if (u.role === 'dead') return !!p.onFoot && u.dist < 45 && u.car.pos.y > 1;
    if (u.role !== 'chase') return false;
    if (this.brief.wanted.state === 'chase') return !!p.onFoot && (u.dist < 27 || (u.arrived && u.dist < 90));
    // 搜索：每两辆下来一车人，其余开车兜圈
    return this.brief.wanted.state === 'search' && u.arrived && u.id % 2 === 0;
  }

  /** 约 10 次每秒 */
  sense(units: readonly PoliceUnit[], player: Suspect, opts: { lethal: boolean; sight: number; exposure: number; known: boolean }) {
    const b = this.brief;
    Object.assign(b, opts);
    b.player = player;
    b.shooters = RESPONSE[b.wanted.stars].shooters;
    for (const u of units) {
      if (this.wants(u, player)) this.dismount(u);
      if (!u.out) continue;
      const mine = this.officers.filter((o) => o.home === u && !o.dead);
      if (!mine.length) { if (u.crew > 0) u.out = false; else if (u.role === 'chase' || u.role === 'leave') u.role = 'empty'; continue; }
      // 还在回车的路上：等他们；都上来了再开
      if (u.crew > 0 && !mine.some((o) => o.duty === 'board' && Math.hypot(o.pos.x - u.car.pos.x, o.pos.z - u.car.pos.z) < 40) && !player.onFoot && player.vel.length() > 8) u.out = false;
    }
    for (const o of [...this.officers]) {
      const u = o.home;
      if (o.duty !== 'board' || !u || o.dead) continue;
      const d = Math.hypot(o.pos.x - u.car.pos.x, o.pos.z - u.car.pos.z);
      if (d < u.car.spec.width / 2 + 1.5 || (o.legs.arrived && d < 5)) { u.crew++; this.remove(o); }
    }
  }

  // ───────── 每个物理步 ─────────
  step(cars: readonly CarBox[]) {
    const b = this.brief;
    b.cars = cars;
    if (this.active.length && b.player) {
      const l = b.wanted.last;
      if (b.wanted.state === 'chase' && b.player.onFoot && !b.player.swimming) this.goal.copy(b.player.pos); else this.goal.set(l.x, l.y, l.z);
      this.field.tick(this.goal, cars);
    }
    for (const o of this.officers) {
      o.step(b);
      if (o.body.climb) continue;
      const hit = o.body.shove(cars);
      if (hit && hit.speed > 5 && o.body.down < 0.3) {
        o.topple(hit.nx * hit.speed * 0.9, hit.nz * hit.speed * 0.9, 1.3 + Math.min(1.5, hit.speed * 0.07), Math.min(5, 1 + hit.speed * 0.17));
        this.on.ran(o, hit.speed, hit.car);
      }
    }
    // 互相别挤成一团
    const list = this.officers;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const p = list[i].pos; const q = list[j].pos;
      const dx = q.x - p.x; const dz = q.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.62 || d < 1e-3 || Math.abs(p.y - q.y) > 1 || list[i].dead || list[j].dead) continue;
      const k = ((0.62 - d) / d) * 0.12;
      if (this.physics.between(q.x, q.y + 0.8, q.z, q.x + dx, q.y + 0.8, q.z + dz, GROUPS.walk) === null) { q.x += dx * k; q.z += dz * k; }
      if (this.physics.between(p.x, p.y + 0.8, p.z, p.x - dx, p.y + 0.8, p.z - dz, GROUPS.walk) === null) { p.x -= dx * k; p.z -= dz * k; }
    }
    for (const d of this.drops) d.age += STEP_DT;
  }

  /** 放倒后掉枪 */
  loot(o: Officer) {
    const r = o.rank === 'swat' ? ['smg', 48] as const : o.rank === 'pursuit' ? ['shotgun', 10] as const : ['pistol', 24] as const;
    this.drops.push({ x: o.pos.x + Math.sin(o.body.yaw) * 0.7, y: o.pos.y, z: o.pos.z + Math.cos(o.body.yaw) * 0.7, weapon: r[0], rounds: r[1], age: 0 });
    if (this.drops.length > 14) this.drops.shift();
  }
  /** 每帧：收走看不见的人 */
  update(player: Suspect, visible: (p: Vector3) => boolean) {
    for (const o of [...this.officers]) {
      const d = o.pos.distanceTo(player.pos);
      if (visible(o.pos) && d < 160) continue;
      const idle = o.duty === 'wait' && d > 40;
      const useless = !o.dead && !player.onFoot && d > 70 && o.duty !== 'board' && o.home?.role !== 'hold';
      if (d > 150 || (o.dead && d > 45 && o.age > 8) || idle || useless) {
        if (!o.dead && o.home) o.home.crew++;
        this.remove(o);
      }
    }
    for (const d of [...this.drops]) if (d.age > 90) this.drops.splice(this.drops.indexOf(d), 1);
  }
  private remove(o: Officer) { o.body.dispose(); this.officers.splice(this.officers.indexOf(o), 1); }
  /** 警车没了或被偷走：车上下来的人不再回去 */
  orphan(u: PoliceUnit) { for (const o of this.officers) if (o.home === u) o.home = null; }
  /** 枪声、撞击声惊动附近的警察 */
  hear(x: number, z: number, loud: number) { for (const o of this.officers) if (!o.dead && Math.hypot(o.pos.x - x, o.pos.z - z) < loud) o.alarm(x, z); }
  reset() {
    for (const o of this.officers) o.body.dispose();
    this.officers.length = 0;
    this.drops.length = 0;
    this.field.clear();
  }
}
