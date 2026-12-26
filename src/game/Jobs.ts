import { BoxGeometry, CanvasTexture, Color, Group, Mesh, MeshStandardMaterial, SRGBColorSpace } from 'three';
import { t } from '../core/lang';
import { Geo, rgb } from '../core/geo';
import { clamp } from '../core/math';
import { STEP_DT } from '../core/physics';
import { stance } from '../foot/animate';
import type { Outfit } from '../foot/figure';
import { CIVIL } from '../foot/outfits';
import { Walker } from '../foot/Walker';
import { Beacons } from '../fx/Beacons';
import { type Actor, Crew, pose } from '../jobs/Crew';
import { byRiver, byRoad, type Trail } from '../jobs/guide';
import { type Giver, GIVERS, nextJob, type TheftJob } from '../jobs/list';
import { begin, type Goal, type Host, type Mission } from '../jobs/missions';
import { findPlace, type Place, type Site } from '../jobs/places';
import { earn, keep, money, save } from '../race/store';
import { specOf } from '../vehicle/specs';
import { COND } from '../core/conditions';
import { dockTop } from '../world/docks';
import { dockGate, DOCKS } from '../world/layout';
import { SHOP, shopPoint } from '../world/sprayShops';
import type { Game } from './Game';
import type { Parked } from './ParkedCars';
import type { Ride } from './Rides';

const OUTFITS: Record<string, Outfit> = {
  mara: { ...CIVIL[4], top: 0xd2542c, pants: 0x2a3038, bag: 0xe0a02c },
  dex: { ...CIVIL[1], top: 0x2a2f36, pants: 0x3d4654, hatColor: 0xd9b24a },
  lou: { ...CIVIL[3], top: 0x4a3a2c, under: 0xd9d3c4, pants: 0x2b2d31 },
  skip: { ...CIVIL[5], top: 0xe8e4da, pants: 0x27415c, hatColor: 0x27415c },
};
const AMBER = new Color(1, 0.62, 0.1);
const PALE = new Color(0.95, 0.9, 0.78);
/** 离委托人多近能谈 */
const TALK = 5.5;
interface Post { giver: Giver; at: Place; actor: Actor | null }
/** 界面右边的任务卡 */
export interface JobCard { who: string; title: string; text: string; note: string; left: number | null; far: number | null; bar: { label: string; v: number } | null; count: [number, number] | null }
export interface OfferCard { who: string; trade: string; title: string; brief: string; pay: number; n: number; again: boolean }

/** 接单任务：委托人、任务进行、目标光圈、带路 */
export class Jobs {
  readonly group = new Group();
  readonly posts: Post[] = [];
  mission: Mission | null = null;
  private who: Post | null = null;
  private pay = 0;
  readonly crew: Crew;
  private readonly beacons = new Beacons();
  /** 地图上点了哪个委托人 */
  private tracked: Post | null = null;
  /** 刚失败的那一单，一会儿内能按 E 重来 */
  private again: { post: Post; time: number } | null = null;
  trail: Trail | null = null;
  private trailTimer = 0;
  private readonly boxes: Mesh[] = [];
  private readonly signs: Mesh[] = [];
  private readonly paint = new Map<string, MeshStandardMaterial>();
  private readonly crate = new MeshStandardMaterial({ color: 0x9a6a38, roughness: 0.85 });
  private readonly stone = new MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
  private readonly site: Site;
  private readonly host: Host;
  private taken: Parked | null = null;
  private planted: Ride | null = null;
  private beep = 0;
  private hinted = false;

  constructor(private readonly g: Game) {
    const { physics, world } = g;
    this.crew = new Crew(physics);
    this.crew.onDoor = () => g.audio.door();
    this.site = {
      net: world.net, ground: (x, y, z) => physics.groundY(x, y, z), ray: (...a) => physics.between(...a),
      solid: [...(world.props ?? []), ...(world.colliders?.cyls ?? [])], parked: world.parked ?? [], busy: (x, z) => dockGate(x, z, 2) || !!world.feet?.gate(x, z, 2),
    };
    this.host = {
      g, crew: this.crew,
      say: (s) => g.ui.radio(t('{0}：{1}', t(this.who!.giver.name), s)),
      place: (at, front) => this.place(at, front),
      far: (a, b) => byRoad(g.pursuit.graph, a, b).length,
      sign: (p, text) => this.hang(p, text),
      plant: (job) => this.plant(job),
      crates: (l) => this.float(l),
      shop: () => this.shop(),
      hand: (r) => { if (g.ride === r) g.own(); r.keep = false; if (g.rides.left.includes(r)) g.rides.drop(r); },
    };
    for (const giver of GIVERS) {
      const at = giver.dock === undefined ? this.place(giver.at) : this.pier(giver.dock);
      this.posts.push({ giver, at, actor: null });
    }
    this.group.add(this.beacons.mesh);
    g.booth.painted = () => this.mission?.painted();
  }
  get active() { return !!this.mission; }
  /** 任务里要喷的漆由委托人付钱 */
  get treat() { return !!this.mission?.treat; }
  owns(r: Ride) { return !!this.mission?.owns(r); }

  // ───────── 地点 ─────────
  private readonly found = new Map<string, Place>();
  private place(at: readonly [number, number], front = false): Place {
    const k = `${at[0]},${at[1]},${front}`;
    let p = this.found.get(k);
    if (!p) {
      for (const reach of [70, 140, 260]) if ((p = findPlace(this.site, at[0], at[1], front, reach) ?? undefined)) break;
      p ??= findPlace(this.site, at[0], at[1], false, 300)!;
      this.found.set(k, p);
    }
    return p;
  }
  /** 码头岸上：人站在栈桥口边上，车停在旁边的路边 */
  private pier(i: number): Place {
    const d = DOCKS[i];
    const p = dockTop(d, 1.5);
    const { net } = this.g.world;
    const h = net.nearest(p.x, p.z, 60)!;
    const s = net.sampleAt(h.road, h.s);
    // 靠码头这一侧的路边
    const side = Math.sign((p.x - s.x) * -s.tz + (p.z - s.z) * s.tx) || 1;
    const o = side * (h.road.spec.width / 2 - 1.5);
    const q = { x: s.x - s.tz * o, z: s.z + s.tx * o };
    const x = p.x + d.tx * 3.1; const z = p.z + d.tz * 3.1;
    const y = this.g.physics.groundY(x, 13, z) ?? s.y;
    return { road: h.road.name, stop: { ...q, y: s.y, yaw: Math.atan2(s.tx * side, s.tz * side) }, spot: { x, y, z, yaw: Math.atan2(d.mx, d.mz) } };
  }
  private shop(): Goal {
    const { pos } = this.g.me;
    const s = this.g.world.shops.reduce((a, b) => (Math.hypot(b.x - pos.x, b.z - pos.z) < Math.hypot(a.x - pos.x, a.z - pos.z) ? b : a));
    const p = shopPoint(s, SHOP.door, SHOP.d / 2 - 2.6);
    return { x: p.x, y: s.y, z: p.z, r: 2.6 };
  }
  /** 把要偷的车停在街边：借用离得最近的那个停车位 */
  private plant(job: TheftJob): Ride {
    const { g } = this;
    const c = g.parked.cars.reduce((a, b) => (Math.hypot(b.home.x - job.at[0], b.home.z - job.at[1]) < Math.hypot(a.home.x - job.at[0], a.home.z - job.at[1]) ? b : a));
    g.parked.borrow(c);
    this.taken = c;
    const r = g.rides.make(specOf(job.car), job.color);
    r.car.place(c.home.x, c.home.y + 0.04, c.home.z, c.home.yaw);
    r.keep = true;
    g.rides.left.push(r);
    return (this.planted = r);
  }
  private float(list: { x: number; z: number }[]) {
    for (const q of list) {
      const m = new Mesh(new BoxGeometry(1.5, 1.05, 1.5), this.crate);
      m.position.set(q.x, 0.1, q.z); m.castShadow = m.receiveShadow = true;
      m.userData.at = q;
      this.group.add(m); this.boxes.push(m);
    }
  }
  /** 门口的招牌 */
  private hang(p: Place, text: string) {
    if (!p.wall) return;
    let mat = this.paint.get(text);
    if (!mat) {
      const c = document.createElement('canvas'); c.width = 1024; c.height = 192;
      const x = c.getContext('2d')!;
      x.fillStyle = '#17231f'; x.fillRect(0, 0, 1024, 192);
      x.strokeStyle = '#d9b45a'; x.lineWidth = 9; x.strokeRect(16, 16, 992, 160);
      x.fillStyle = '#f3e6c0'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = '700 118px "Barlow Condensed","Arial Narrow",Arial,sans-serif';
      x.fillText(text, 512, 102, 930);
      const map = new CanvasTexture(c); map.colorSpace = SRGBColorSpace; map.anisotropy = 8;
      this.paint.set(text, (mat = new MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.1, roughness: 0.5 })));
    }
    const { x, y, z, yaw } = p.wall;
    const c = Math.cos(yaw); const n = Math.sin(yaw);
    const m = new Mesh(new BoxGeometry(7.7, 1.16, 0.62), mat);
    m.position.set(x + n * 0.31, y + 3.55, z + c * 0.31);
    m.rotation.y = yaw; m.castShadow = true;
    // 石头门脸：两边立柱，中间两扇深色的门
    const f = new Geo();
    const box = (a: number, up: number, w: number, h: number, d: number, hex: number) => f.box(x + a * c + n * d * 0.5, y + up, z - a * n + c * d * 0.5, w, h, d, yaw, rgb(hex), { bottom: up > 0.1 });
    for (const k of [-1, 1]) { box(k * 2.55, 0, 2.6, 2.98, 0.3, 0xcfc6b2); box(k * 3.62, 0, 0.44, 2.98, 0.56, 0xe6ddc8); box(k * 1.42, 0, 0.44, 2.98, 0.56, 0xe6ddc8); box(k * 0.6, 0.06, 1.12, 2.36, 0.16, 0x23302b); box(k * 0.6, 0.5, 0.72, 1.6, 0.19, 0x5d7a78); box(k * 0.16, 1, 0.05, 0.5, 0.24, 0xd9b45a); box(k * 2.55, 1.1, 1.3, 1.2, 0.34, 0x39504c); }
    box(0, 2.44, 2.44, 0.54, 0.3, 0xcfc6b2); box(0, 0, 3.3, 0.06, 0.9, 0xb9b1a0);
    const o = new Mesh(f.geometry(), this.stone);
    o.castShadow = o.receiveShadow = true;
    this.group.add(m, o); this.signs.push(m, o);
  }
  private tidy() {
    for (const m of [...this.boxes, ...this.signs]) { m.removeFromParent(); m.geometry.dispose(); }
    this.boxes.length = this.signs.length = 0;
    if (this.planted) this.planted.keep = false;
    this.planted = null;
    if (this.taken) { this.g.parked.returned(this.taken); this.taken = null; }
  }

  // ───────── 接单、结束 ─────────
  private offer(p: Post) { const { job, n, pay } = nextJob(p.giver, save.jobs[p.giver.id] ?? 0); return { job, n, pay }; }
  /** 站在谁跟前 */
  private get talking(): Post | null {
    const { g } = this;
    if (this.mission || g.racing.race || g.me.vel.length() > 5 || g.booth.open) return null;
    const { pos } = g.me;
    return this.posts.find(({ at }) => Math.abs(pos.y - at.spot.y) < 3 && (Math.hypot(pos.x - at.spot.x, pos.z - at.spot.z) < TALK || Math.hypot(pos.x - at.stop.x, pos.z - at.stop.z) < TALK)) ?? null;
  }
  /** 按 E：接单，或者把刚失败的那单重来；返回按键是不是用掉了 */
  press() {
    if (this.mission) return false;
    const p = this.talking;
    if (p) { if (this.g.pursuit.wanted.stars) { this.g.ui.toast(t('先甩掉警察再来谈'), 2200); return true; } this.accept(p); return true; }
    const a = this.again;
    if (!a) return false;
    this.again = null;
    this.g.cut(() => { this.g.pursuit.reset(); this.g.placeAt(a.post.at.stop); this.accept(a.post); });
    return true;
  }
  accept(p: Post) {
    const { g } = this;
    this.again = null; this.tracked = null;
    this.crew.clear();
    this.who = p;
    const { job, pay } = this.offer(p);
    this.pay = pay;
    this.mission = begin(this.host, job, p.at);
    this.trailTimer = 0;
    g.ui.offer(null);
    g.ui.radio(t('{0}：{1}', t(p.giver.name), t(job.brief)));
    g.ui.showKeys(false);
    g.audio.tick(true);
  }
  /** 每个物理步 */
  step() {
    const { g } = this;
    this.populate();
    const boxes = g.street.boxes;
    this.crew.step(STEP_DT, boxes);
    for (const { actor, at } of this.posts) {
      if (!actor) continue;
      const w = actor.walker;
      w.shove(boxes);
      const dx = at.spot.x - w.pos.x; const dz = at.spot.z - w.pos.z; const l = Math.hypot(dx, dz);
      if (w.down > 0) { w.step(0, 0); continue; }
      if (l > 0.7) { w.turn(Math.atan2(dx, dz), 6); w.step((dx / l) * 1.4, (dz / l) * 1.4); continue; }
      const me = g.me.pos;
      w.turn(Math.hypot(me.x - w.pos.x, me.z - w.pos.z) < 14 ? Math.atan2(me.x - w.pos.x, me.z - w.pos.z) : at.spot.yaw, 3.5);
      w.step(0, 0);
    }
    if (this.again && (this.again.time -= STEP_DT) <= 0) this.again = null;
    const m = this.mission;
    if (!m) {
      if (this.tracked && this.talking === this.tracked) this.tracked = null;
      if (!this.hinted && !g.racing.race && !g.pursuit.wanted.stars && g.car.vel.length() > 6) { this.hinted = true; g.ui.toast(t('地图上带字母的圆牌是委托人，开过去按 E 接单'), 5200); }
      return;
    }
    m.tick(STEP_DT);
    if (m.left !== null && m.left < 10 && Math.ceil(m.left) !== this.beep) { this.beep = Math.ceil(m.left); g.audio.tick(); }
    for (let i = this.boxes.length - 1; i >= 0; i--) {
      const b = this.boxes[i];
      if ((m as unknown as { loose?: unknown[] }).loose?.includes(b.userData.at)) continue;
      b.removeFromParent(); b.geometry.dispose(); this.boxes.splice(i, 1);
    }
    if (m.state === 'done') this.win(m);
    else if (m.state === 'failed') this.lose(m.why);
  }
  private win(m: Mission) {
    const { g } = this;
    const { giver } = this.who!;
    const n = Math.round((this.pay * m.share) / 10) * 10;
    const first = (save.jobs[giver.id] ?? 0) < 3;
    save.jobs[giver.id] = (save.jobs[giver.id] ?? 0) + 1;
    earn(n);
    g.audio.cash();
    const end = () => { m.stop(); this.tidy(); };
    // 交车要换人，用黑场遮一下
    if (m.job.kind === 'theft') g.cut(end); else end();
    this.mission = null; this.trail = null;
    g.ui.banner(t('搞定'), t('{0}：{1}', t(giver.name), t(m.job.done)) + '　' + `+${money(n)}`);
    if (first && save.jobs[giver.id] === 3) g.ui.toast(t('{0}的三单都做完了，以后还能重复接，报酬少一些', t(giver.name)), 4200);
    keep();
  }
  private lose(why: string) {
    const { g } = this;
    const post = this.who!;
    this.quit();
    this.again = { post, time: 14 };
    g.audio.alert(false);
    g.ui.alert(t('委托失败'), why);
  }
  /** 放弃，或者被捕、换场时收掉 */
  quit() {
    this.mission?.stop();
    this.mission = null; this.trail = null;
    this.crew.clear();
    this.tidy();
    this.g.ui.job(null);
  }
  /** 被捕、倒下：这一单没了，回来还能重来 */
  busted() { if (!this.mission) return; const post = this.who!; this.quit(); this.again = { post, time: 20 }; }
  /** 离开这一局 */
  reset() { this.quit(); this.tracked = null; for (const p of this.posts) { p.actor?.walker.dispose(); p.actor = null; } }
  forget() { this.reset(); this.again = null; }
  /** 在地图上点了某位委托人：带路过去 */
  track(i: number) { this.tracked = this.posts[i]; this.trailTimer = 0; }

  /** 走近了委托人才真正站在那里 */
  private populate() {
    const { pos } = this.g.me;
    for (const p of this.posts) {
      const { x, y, z, yaw } = p.at.spot;
      const d = Math.hypot(pos.x - x, pos.z - z);
      if (!p.actor && d < 150) p.actor = { walker: new Walker(this.g.physics, x, y + 0.02, z, yaw), outfit: OUTFITS[p.giver.id], stance: stance() };
      else if (p.actor && d > 180) { p.actor.walker.dispose(); p.actor = null; }
    }
  }
  /** 要画出来的人 */
  *cast(): Generator<Actor> {
    for (const p of this.posts) if (p.actor) { pose(p.actor); yield p.actor; }
    for (const m of this.crew.seen) { pose(m); yield m; }
  }

  // ───────── 画面、界面 ─────────
  frame(time: number, on: boolean) {
    const { beacons, g } = this;
    beacons.begin(time);
    if (on && !g.racing.race) {
      const { pos } = g.me;
      const lit = 1 + 0.6 * COND.dark;
      if (!this.mission) for (const p of this.posts) { const { x, y, z } = p.at.spot; const d = Math.hypot(pos.x - x, pos.z - z); if (d < 420) beacons.add(x, y, z, 1.25, 5.5, AMBER, lit * clamp((d - 5) / 16, 0.25, 1)); }
      else if (!g.booth.open) for (const q of this.mission.goals) if (Math.hypot(pos.x - q.x, pos.z - q.z) < 700) beacons.add(q.x, q.y, q.z, q.r, q.r > 7 ? 11 : 8 + Math.min(16, Math.hypot(pos.x - q.x, pos.z - q.z) * 0.05), q.r < 3 ? PALE : AMBER, lit);
    }
    beacons.end();
    this.boxes.forEach((b, i) => { b.position.y = 0.12 + Math.sin(time * 1.3 + i * 1.7) * 0.13; b.rotation.set(Math.sin(time * 0.9 + i) * 0.09, i * 1.3 + time * 0.07, Math.cos(time * 1.1 + i * 2) * 0.09); });
    for (const m of this.paint.values()) m.emissiveIntensity = 0.08 + COND.dark * 0.9;
  }
  /** 眼下带路去哪 */
  private get aim(): Goal | null {
    const m = this.mission;
    if (m) return m.goals[0] ?? (m.zone ? { x: m.zone.x, y: this.g.world.net.nearest(m.zone.x, m.zone.z, 90)?.y ?? 9, z: m.zone.z, r: m.zone.r } : null);
    const s = this.tracked?.at.stop;
    return s ? { ...s, r: TALK } : null;
  }
  hud(dt: number) {
    const { g, mission: m } = this;
    const { ui } = g;
    const aim = g.racing.race ? null : this.aim;
    if ((this.trailTimer -= dt) <= 0) {
      this.trailTimer = 0.5;
      const { me } = g;
      const from = { x: me.pos.x, y: me.pos.y, z: me.pos.z, yaw: Math.atan2(me.fwd.x, me.fwd.z) };
      this.trail = !aim ? null : g.car.hull && !g.street.on && Math.abs(aim.y) < 3 ? byRiver(from, aim) : byRoad(g.pursuit.graph, from, aim);
    }
    if (!aim) this.trail = null;
    const talk = m || g.racing.race ? null : this.talking;
    if (talk) {
      const { job, n, pay } = this.offer(talk);
      ui.offer({ who: t(talk.giver.name), trade: t(talk.giver.trade), title: t(job.title), brief: t(job.brief), pay, n, again: (save.jobs[talk.giver.id] ?? 0) >= 3 });
    } else ui.offer(null, this.again && !m && !g.street.boarding ? t(this.offer(this.again.post).job.title) : '');
    if (!m) { ui.job(null); return; }
    ui.job({ who: t(this.who!.giver.name), title: t(m.job.title), text: m.text, note: m.note, left: m.left, far: this.trail && !(m.zone && this.trail.length < 90) ? this.trail.length : null, bar: m.bar, count: m.count });
  }
  /** 地图上要画的东西 */
  intel() {
    const m = this.mission;
    if (this.g.racing.race) return null;
    return {
      path: this.trail, zone: m?.zone ?? null, goals: m ? m.goals.map(({ x, z }) => ({ x, z })) : [],
      offers: m ? [] : this.posts.map((p) => ({ x: p.at.spot.x, z: p.at.spot.z, letter: p.giver.letter, on: p === this.tracked })),
    };
  }
  /** 大地图上的委托人按钮 */
  get board() { return this.posts.map((p) => ({ x: p.at.spot.x, z: p.at.spot.z, name: p.giver.name, trade: p.giver.trade, letter: p.giver.letter, title: this.offer(p).job.title, pay: this.offer(p).pay })); }
}
