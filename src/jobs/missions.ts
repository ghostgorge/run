import { t } from '../core/lang';
import { clamp, clamp01 } from '../core/math';
import type { Game } from '../game/Game';
import { colorName } from '../game/names';
import type { Ride } from '../game/Rides';
import { specOf } from '../vehicle/specs';
import { PONTOON } from '../world/docks';
import { dockPoint, DOCKS, riverX } from '../world/layout';
import type { Crew } from './Crew';
import type { CourierJob, Job, PickupJob, SmuggleJob, TheftJob } from './list';
import type { Place } from './places';

export interface Goal { x: number; y: number; z: number; r: number }
/** 委托执行时能用到的东西 */
export interface Host {
  g: Game;
  crew: Crew;
  say(text: string): void;
  /** 就近找一处能停车的路边 */
  place(at: readonly [number, number], front?: boolean): Place;
  /** 两点之间沿路多远 */
  far(from: Goal, to: Goal): number;
  sign(p: Place, text: string): void;
  /** 摆一辆等人来偷的车 */
  plant(job: TheftJob): Ride;
  /** 漂在河上的箱子 */
  crates(at: { x: number; z: number }[]): void;
  shop(): Goal;
  /** 交出这辆车，换回自己的 */
  hand(r: Ride): void;
}
const stopAt = (p: Place, r = 5.5): Goal => ({ x: p.stop.x, y: p.stop.y, z: p.stop.z, r });
/** 离开货、离开人多久算丢下 */
const STRAY = 15;

export abstract class Mission<J extends Job = Job> {
  /** 要去的地方；第一个用来带路 */
  goals: Goal[] = [];
  /** 地图上的搜索圈 */
  zone: { x: number; z: number; r: number } | null = null;
  text = '';
  /** 补充提醒，标红 */
  note = '';
  bar: { label: string; v: number } | null = null;
  count: [number, number] | null = null;
  /** 剩余时间；没有时限为 null */
  left: number | null = null;
  state: 'run' | 'done' | 'failed' = 'run';
  why = '';
  /** 报酬的几成 */
  share = 1;
  /** 要去喷漆：委托人付钱 */
  treat = false;
  private away = 0;
  constructor(protected readonly h: Host, readonly job: J) {}
  abstract start(from: Place): void;
  protected abstract step(dt: number): void;
  tick(dt: number) {
    if (this.state !== 'run') return;
    this.note = '';
    if (this.left !== null && (this.left -= dt) <= 0) { this.left = 0; this.fail(t('时间到了')); return; }
    this.step(dt);
  }
  /** 收尾：成功、失败、放弃都会走这里 */
  stop() {}
  /** 刚喷好漆 */
  painted() {}
  /** 算不算任务里该有的车船，开走不算偷 */
  owns(_r: Ride) { return false; }
  protected fail(why: string) { if (this.state === 'run') { this.state = 'failed'; this.why = why; } }
  protected done() { if (this.state === 'run') this.state = 'done'; }
  protected get g() { return this.h.g; }
  protected get stars() { return this.g.pursuit.wanted.stars; }
  protected near(q: Goal, more = 0) { const { pos } = this.g.me; return Math.hypot(pos.x - q.x, pos.z - q.z) < q.r + more && Math.abs(pos.y - q.y) < 4; }
  /** 到了，而且停稳了 */
  protected arrived(q: Goal) { return this.near(q) && this.g.me.vel.length() < 2.4; }
  /** 人离车太远：倒数，时间到就算丢下了 */
  protected strays(r: Ride, dt: number, lost: string) {
    const d = r.car.pos.distanceTo(this.g.me.pos);
    if (d < 70) { this.away = 0; return; }
    this.away += dt;
    this.note = t('离得太远了，{0} 秒内回去', Math.max(0, Math.ceil(STRAY - this.away)));
    if (this.away > STRAY) this.fail(lost);
  }
  /** 被警察追着时先甩掉；返回是否干净 */
  protected clean() {
    if (!this.stars) return true;
    this.text = t('甩掉警察');
    this.goals = [];
    return false;
  }
}

/** 限时送货 */
export class Courier extends Mission<CourierJob> {
  private stops!: Place[];
  private i = 0;
  private cargo = 1;
  private bumped = 0;
  start(from: Place) {
    this.stops = this.job.drops.map((d) => this.h.place(d));
    this.left = 0;
    this.leg(stopAt(from));
  }
  private leg(from: Goal) {
    const to = stopAt(this.stops[this.i]);
    this.goals = [to];
    this.left! += this.h.far(from, to) / this.job.pace + 14;
    this.text = t('送到{0}', t(this.stops[this.i].road));
    if (this.stops.length > 1) this.count = [this.i, this.stops.length];
    if (this.job.fragile) this.bar = { label: t('酒瓶'), v: this.cargo };
  }
  protected step(dt: number) {
    const { g } = this;
    this.bumped = Math.max(0, this.bumped - dt);
    // 磕碰越重，碎得越多
    if (this.job.fragile && !g.street.on && !this.bumped && g.car.impact > 2.6) {
      this.bumped = 0.5;
      this.cargo = clamp01(this.cargo - clamp((g.car.impact - 1.6) * 0.045, 0.03, 0.45));
      this.bar = { label: t('酒瓶'), v: this.cargo };
      g.audio.glass();
      if (this.cargo < 0.12) { this.fail(t('酒瓶全碎了')); return; }
    }
    if (!this.arrived(this.goals[0])) return;
    this.i++;
    if (this.i >= this.stops.length) { this.share = this.job.fragile ? 0.4 + 0.6 * this.cargo : 1; this.done(); return; }
    this.leg(this.goals[0]);
    g.audio.tick(true);
    this.h.say(t('下一单，{0}。', t(this.stops[this.i].road)));
  }
}

/** 偷指定的车 */
export class Theft extends Mission<TheftJob> {
  private car!: Ride;
  private to!: Place;
  private phase: 'search' | 'take' | 'drive' = 'search';
  private coat = false;
  private what = '';
  start() {
    const { job, h } = this;
    this.car = h.plant(job);
    this.to = h.place(job.to);
    this.what = t('{0}{1}', t(colorName(job.color)), t(specOf(job.car).kind).toLowerCase());
    const { pos } = this.car.car;
    const a = (Math.round(pos.x * 3 + pos.z) % 7) * 0.9;
    this.zone = { x: pos.x + Math.sin(a) * 42, z: pos.z + Math.cos(a) * 42, r: 92 };
    this.goals = [];
    this.left = job.time ?? null;
    this.text = t('在圈里找一辆{0}', this.what);
  }
  override owns(r: Ride) { return r === this.car; }
  override painted() { if (this.g.ride === this.car) { this.coat = true; this.treat = false; } }
  protected step(dt: number) {
    const { g, car, job, h } = this;
    const { pos } = car.car;
    if (car.car.damage.dead || (car.car.damage.fire > 0 && g.ride !== car)) { this.fail(t('那辆车毁了')); return; }
    if (g.ride === car && this.phase !== 'drive') {
      this.phase = 'drive'; this.zone = null;
      g.pursuit.tip(job.stars, g.me);
      h.say(job.paint ? t('到手了。先去喷漆，钱算我的。') : t('到手了。甩掉尾巴再开过来。'));
      this.treat = !!job.paint;
    }
    if (this.phase === 'search' && this.near({ ...pos, r: 46 }, 0)) { this.phase = 'take'; this.zone = null; g.audio.tick(true); h.say(t('就是那辆，动手。')); }
    if (this.phase === 'take') { this.goals = [{ x: pos.x, y: pos.y, z: pos.z, r: 3.4 }]; this.text = t('就是这辆，上车'); if (!this.near({ ...pos, r: 140 })) { this.phase = 'search'; this.zone = { x: pos.x, z: pos.z, r: 60 }; this.goals = []; this.text = t('在圈里找一辆{0}', this.what); } return; }
    if (this.phase !== 'drive') return;
    this.bar = { label: t('车况'), v: clamp01(car.car.damage.hp / 100) };
    if (g.ride !== car || g.street.on) this.strays(car, dt, t('车丢了'));
    if (this.state !== 'run') return;
    if (job.paint && !this.coat) { this.text = t('去喷漆店换个颜色'); this.goals = [h.shop()]; return; }
    const to = stopAt(this.to);
    if (!this.clean()) { if (this.near(to, 12)) this.note = t('别把警察带过来'); return; }
    this.text = t('把车开到{0}', t(this.to.road));
    this.goals = [to];
    if (g.ride === car && !g.street.on && this.arrived(to)) { this.share = 0.4 + 0.6 * clamp01(car.car.damage.hp / 100); this.done(); }
  }
  /** 交了车，换回自己的 */
  override stop() { if (this.state === 'done') this.h.hand(this.car); else this.car.keep = false; }
}

/** 接应劫匪 */
export class Pickup extends Mission<PickupJob> {
  private from!: Place;
  private to!: Place;
  private phase: 'go' | 'board' | 'run' = 'go';
  private ride: Ride | null = null;
  private hot = false;
  private coat = false;
  start(start: Place) {
    const { job, h } = this;
    this.from = h.place(job.at, true);
    this.to = h.place(job.to);
    h.sign(this.from, job.sign);
    this.goals = [stopAt(this.from, 6)];
    this.text = t('把车停到{0}门口', t(job.where));
    if (job.pace) this.left = h.far(stopAt(start), this.goals[0]) / job.pace + 18;
  }
  override painted() { if (this.ride && this.g.ride === this.ride) { this.coat = true; this.treat = false; } }
  private fits() {
    const { spec } = this.g.car;
    if (!spec.bike && !spec.boat) return true;
    this.note = t('这辆坐不下，换一辆四个轮子的');
    return false;
  }
  protected step(dt: number) {
    const { g, h, job } = this;
    const { crew } = h;
    if (this.phase === 'go') {
      const q = this.goals[0];
      if (!this.near(q)) return;
      if (g.street.on) { this.note = t('得开着车来接'); return; }
      if (!this.fits()) return;
      if (this.stars) { this.note = t('别把警察带过来'); return; }
      if (g.me.vel.length() > 1.6) return;
      const w = this.from.wall ?? this.from.spot;
      const n = { x: Math.sin(w.yaw), z: Math.cos(w.yaw) };
      for (let i = 0; i < job.people; i++) h.crew.add(w.x + n.x * (0.7 + i * 0.75), w.y, w.z + n.z * (0.7 + i * 0.75), w.yaw, h.crew.list.length % 2 ? ROBBERS[1] : ROBBERS[h.crew.list.length ? 2 : 0]);
      this.ride = g.ride;
      crew.board(g.car);
      this.phase = 'board'; this.left = null; this.goals = [];
      g.audio.alarm();
      h.say(t('出来了，出来了！车停稳！'));
      return;
    }
    const r = this.ride!;
    if (r.car.damage.dead) { this.fail(t('车炸了，人没接到')); return; }
    if (this.phase === 'board') {
      this.text = t('等他们上车');
      this.count = [job.people - crew.out, job.people];
      if (g.ride === r && !g.street.on && g.car.vel.length() > 3) this.note = t('停一下，人还没上来');
      this.strays(r, dt, t('你把人丢下了'));
      if (r.car.pos.distanceTo(crew.seen[0]?.walker.pos ?? r.car.pos) > 90) this.fail(t('你把人丢下了'));
      if (!crew.aboard) return;
      this.phase = 'run'; this.count = null;
      if (!this.hot) { this.hot = true; g.pursuit.tip(job.stars, g.me); h.say(job.paint ? t('都上来了，走！先去把车喷了！') : t('都上来了，走走走！')); }
      this.treat = !!job.paint && !this.coat;
    }
    // 换车：靠近原来那辆停下，他们会跟过来
    if (g.ride !== r && !g.street.on) {
      const d = g.car.pos.distanceTo(r.car.pos);
      if (d < 26 && this.fits()) {
        this.note = t('停一下，让他们换过来');
        if (g.car.vel.length() < 1.6) { crew.shift(r.car, g.car); r.keep = false; this.ride = g.ride; this.phase = 'board'; return; }
      }
    }
    r.keep = g.ride !== r;
    this.strays(r, dt, t('你把人丢下了'));
    if (this.state !== 'run') return;
    if (job.paint && !this.coat) { this.text = t('去喷漆店换个颜色'); this.goals = [h.shop()]; return; }
    const to = stopAt(this.to);
    if (!this.clean()) { if (this.near(to, 12)) this.note = t('别把警察带过来'); return; }
    this.text = t('把他们送到{0}', t(this.to.road));
    this.goals = [to];
    if (g.ride === r && !g.street.on && this.arrived(to)) { crew.leave(r.car, { x: this.to.spot.x - Math.sin(this.to.spot.yaw) * 1.2 + Math.cos(this.to.spot.yaw) * 9, z: this.to.spot.z - Math.cos(this.to.spot.yaw) * 1.2 - Math.sin(this.to.spot.yaw) * 9 }); this.done(); }
  }
  override stop() { if (this.ride) this.ride.keep = false; if (this.state !== 'done') this.h.crew.clear(); }
}
const DARK = { skin: 0xd8a27c, hair: 0x15110f, pants: 0x1f2226, shoes: 0x101214, sole: 0x15171a, gloves: true, hat: 'beanie' } as const;
export const ROBBERS = [
  { ...DARK, top: 0x24272c, hatColor: 0x14161a, face: 'b', bag: 0x4a5a3a },
  { ...DARK, skin: 0x9a6a48, top: 0x3a2b2b, hatColor: 0x2c1a1a, bag: 0x3d3a36 },
  { ...DARK, skin: 0xe2b48f, top: 0x2b3440, hatColor: 0x1c2530, face: 'f', bag: 0x50443a },
] as const;

/** 水上走私 */
export class Smuggle extends Mission<SmuggleJob> {
  private boat: Ride | null = null;
  private got = 0;
  /** 还漂着的箱子 */
  loose: { x: number; z: number }[] = [];
  start() {
    const { h, job } = this;
    this.loose = job.crates.map((z, i) => this.clear(z, i));
    h.crates(this.loose);
    this.g.harbor.ready(job.from);
  }
  /** 河中间稍偏一点，避开桥墩和船 */
  private clear(z: number, i: number) {
    const { g } = this;
    for (let k = 0; k < 14; k++) {
      const off = ((i % 2 ? 1 : -1) * (9 + (i * 5) % 8)) + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 4;
      const x = riverX(z) + off;
      if ([0, 1, 2, 3, 4, 5].every((a) => g.physics.between(x, 0.7, z, x + Math.sin(a * 1.05) * 6, 0.7, z + Math.cos(a * 1.05) * 6) === null)) return { x, z };
    }
    return { x: riverX(z), z };
  }
  override owns(r: Ride) { return this.g.harbor.slotOf(r)?.b.dock === this.job.from; }
  private get pier(): Goal { const d = DOCKS[this.job.to]; const p = dockPoint(d, 0, d.half - PONTOON.far - 3.2); return { x: p.x, y: 0, z: p.z, r: 9 }; }
  protected step(dt: number) {
    const { g, h, job } = this;
    if (!this.boat) {
      if (g.car.hull && !g.street.on) { this.boat = g.ride; h.say(t('坐稳了。箱子漂在河心，开过去就能捞。')); if (job.pace) { const q = this.pier; this.left = (this.route(q) / job.pace) + 25; } } else {
        const r = g.harbor.ready(job.from);
        const { pos } = r.car;
        this.text = t('去{0}上船', t(DOCKS[job.from].name));
        this.goals = [{ x: pos.x, y: pos.y, z: pos.z, r: 4.2 }];
        return;
      }
    }
    const { car } = this.boat;
    if (car.damage.dead || car.hull!.flood > 0.7) { this.fail(t('船没了，货也沉了')); return; }
    if (g.ride !== this.boat || g.street.on) this.strays(this.boat, dt, t('船和货都丢下了'));
    this.boat.keep = g.ride !== this.boat;
    if (this.state !== 'run') return;
    const n = job.crates.length;
    this.count = [this.got, n];
    if (this.loose.length) {
      for (const q of this.loose) {
        if (Math.hypot(q.x - car.pos.x, q.z - car.pos.z) > 5.4) continue;
        this.loose.splice(this.loose.indexOf(q), 1);
        this.got++;
        g.audio.crate(); g.fx.splash(car.pos, 3);
        if (this.got === job.alarm) { g.pursuit.tip(job.stars, g.me); h.say(t('巡逻艇盯上你了，别停！')); }
        break;
      }
      this.text = t('捞起漂着的箱子');
      const { pos } = car;
      this.goals = this.loose.map((q) => ({ x: q.x, y: 0, z: q.z, r: 3.2 })).sort((a, b) => Math.hypot(a.x - pos.x, a.z - pos.z) - Math.hypot(b.x - pos.x, b.z - pos.z));
      if (this.loose.length) return;
    }
    const q = this.pier;
    this.text = t('把船靠到{0}', t(DOCKS[job.to].name));
    this.goals = [q];
    if (g.ride !== this.boat || g.street.on || !this.near(q)) return;
    if (this.stars && g.pursuit.watched) { this.note = t('警察正看着，先甩开再靠岸'); return; }
    if (this.arrived(q)) this.done();
  }
  /** 捞完所有箱子再到码头要走多远 */
  private route(q: Goal) { let z = this.g.me.pos.z; let l = 0; const list = this.loose.map((c) => c.z); while (list.length) { list.sort((a, b) => Math.abs(a - z) - Math.abs(b - z)); const k = list.shift()!; l += Math.abs(k - z); z = k; } return l + Math.abs(q.z - z); }
  override stop() { if (this.boat) this.boat.keep = false; this.loose.length = 0; }
}

export function begin(h: Host, job: Job, from: Place): Mission {
  const m = job.kind === 'courier' ? new Courier(h, job) : job.kind === 'theft' ? new Theft(h, job) : job.kind === 'pickup' ? new Pickup(h, job) : new Smuggle(h, job);
  m.start(from);
  return m;
}
