import { t } from '../core/lang';
import { Group, Vector3 } from 'three';
import { FootCamera } from '../camera/FootCamera';
import { type Hit, scatter, trace } from '../combat/Ballistics';
import { type WeaponId, type Weapon, WEAPONS } from '../combat/weapons';
import { PHONE } from '../core/device';
import { clamp, clamp01, wrapAngle } from '../core/math';
import { settings } from '../core/settings';
import { GROUPS } from '../core/physics';
import { findCover } from '../foot/cover';
import { type Civilian, Crowd } from '../foot/Crowd';
import { gunMesh, MUZZLE } from '../foot/guns';
import { PLAYER, POLICE } from '../foot/outfits';
import { People } from '../foot/People';
import type { Figure } from '../foot/figure';
import { type FootInput, Player, REST_INPUT } from '../foot/Player';
import type { CarBox, Walker } from '../foot/Walker';
import { waterAt } from '../foot/water';
import { Tracers } from '../fx/Tracers';
import { type Officer, RANKS } from '../police/Officer';
import { PoliceUnit } from '../police/PoliceUnit';
import { type TrafficCar, yawOf } from '../traffic/Traffic';
import { VARIANTS } from '../vehicle/variants';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';
import { Dents } from '../vehicle/damage';
import { caption } from '../voice/script';
import type { Game } from './Game';
import type { Parked } from './ParkedCars';
import type { Ride } from './Rides';

type Target =
  | { kind: 'own'; box: CarBox }
  | { kind: 'left'; box: CarBox; ride: Ride }
  | { kind: 'parked'; box: CarBox; c: Parked }
  | { kind: 'traffic'; box: CarBox; c: TrafficCar }
  | { kind: 'police'; box: CarBox; u: PoliceUnit };
const _v = new Vector3();
const _f = new Vector3();
const _eye = new Vector3();
const CELL = 8;

/** 步行玩法的总控：玩家、上下车与抢车、开枪结算、路人，以及所有人物的绘制 */
export class Street {
  readonly group = new Group();
  readonly player: Player;
  readonly cam: FootCamera;
  readonly crowd: Crowd;
  /** 正在步行 */
  on = false;
  /** 本帧的操作，物理步直接取用 */
  input: FootInput = { ...REST_INPUT };
  /** 测试直接写操作 */
  override: Partial<FootInput> | null = null;
  boarding: { target: Target; t: number; total: number } | null = null;
  /** 准星指着敌人 */
  hot = false;
  boxes: CarBox[] = [];
  private readonly people: People;
  /** 玩家的身体模型 */
  figure: Figure | null = null;
  private readonly tracers = new Tracers();
  private readonly flashes: { w: Walker; reach: number; t: number }[] = [];
  private readonly guns = new Map<WeaponId, ReturnType<typeof gunMesh>[]>();
  private readonly bushes = new Map<number, { x: number; z: number; r: number }[]>();
  private promptTimer = 0;
  private nearCover = false;
  private whiz = 0;
  private fleeing = 0;

  constructor(private readonly g: Game) {
    this.player = new Player(g.physics, {
      shoot: (w, from, dir, spread) => this.fire(w, from, dir, spread),
      empty: () => { g.audio.click(); g.ui.toast(t('没子弹了，去捡警察掉的枪')); },
      reload: (start) => g.audio.reload(start),
      step: (k) => g.audio.footstep(k),
      hurt: (n, from) => {
        g.audio.hurt(n);
        g.ui.hurt(n, from ? Math.atan2(from.x - this.player.pos.x, from.z - this.player.pos.z) - this.viewYaw : null);
        if (this.on) this.cam.bump(Math.min(0.5, n / 30)); else g.rig.bump(0.2);
        g.input.rumble(0.5, 0.6, 140);
      },
      dead: () => g.fail(false),
      push: () => this.push(),
      splash: () => { g.audio.splash(); g.fx.splash(this.player.pos, 2); },
    });
    this.cam = new FootCamera(g.physics);
    this.people = new People(this.group);
    this.crowd = new Crowd(g.physics, g.world.net, (c, speed, car) => {
      if (this.ours(car)) g.pursuit.crime('runOver', g.me, clamp(speed / 12, 0.4, 1.3));
      g.audio.thud(clamp01(speed / 16) * this.near(c.walker.pos, 60));
    });
    this.group.add(this.tracers.mesh);
    for (const b of g.world.bushes) {
      const k = this.key(b.x, b.z);
      const l = this.bushes.get(k);
      if (l) l.push(b); else this.bushes.set(k, [b]);
    }
    this.player.hideouts = (x, z) => {
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const b of this.bushes.get(this.key(x + i * CELL, z + j * CELL)) ?? []) if (Math.hypot(b.x - x, b.z - z) < b.r) return b;
      return null;
    };
  }
  private key(x: number, z: number) { return (Math.floor(x / CELL) + 1024) * 4096 + Math.floor(z / CELL) + 1024; }
  private get viewYaw() { return this.on ? this.cam.yaw : Math.atan2(this.g.car.fwd.x, this.g.car.fwd.z); }
  /** 声音随距离变小 */
  private near(p: Vector3, range: number) { return Math.max(0, 1 - p.distanceTo(this.g.me.pos) / range); }
  private ours(b: CarBox) { return !this.on && Math.hypot(b.x - this.g.car.pos.x, b.z - this.g.car.pos.z) < 0.6; }

  /** 新开一局 */
  reset() {
    this.on = false;
    this.boarding = null;
    this.player.revive();
    this.player.place(0, -60, 0, 0);
    this.crowd.clear();
    this.flashes.length = 0;
    this.g.ui.onFoot(false);
  }

  // ───────── 上下车 ─────────
  /** F：下车、上车、抢车 */
  door() {
    if (this.player.dead || this.boarding) return;
    if (!this.on) { this.getOut(); return; }
    const { walker } = this.player;
    if (walker.down > 0 || walker.climb) return;
    const target = this.reach();
    if (!target) return;
    this.player.cover = null;
    this.player.crouched = false;
    if (target.kind === 'traffic') target.c.stop = 2.5;
    this.boarding = { target, t: 0, total: target.kind === 'traffic' ? 0.95 : 0.55 };
    this.g.audio.door();
  }
  /** 身边能上的车 */
  reach(): Target | null {
    const { g } = this;
    const { pos } = this.player;
    let best: Target | null = null;
    let top = 1.7;
    const f = this.player.fwd;
    const look = (box: CarBox, make: () => Target) => {
      const dx = pos.x - box.x;
      const dz = pos.z - box.z;
      if (Math.abs(dx) + Math.abs(dz) > 12 || Math.abs(pos.y - box.y) > 1.6 || Math.hypot(box.vx, box.vz) > 5) return;
      const s = Math.sin(box.yaw);
      const c = Math.cos(box.yaw);
      const d = Math.hypot(Math.max(0, Math.abs(dx * s + dz * c) - box.hl), Math.max(0, Math.abs(dx * c - dz * s) - box.hw));
      const l = Math.hypot(dx, dz) || 1;
      const score = d + (1 + (f.x * dx + f.z * dz) / l) * 0.35;
      if (d < 1.55 && score < top) { top = score; best = make(); }
    };
    if (g.car.up.y > 0.3 && this.sunk(g.car) < 0.5 && !g.car.damage.dead) { const box = boxOf(g.car); look(box, () => ({ kind: 'own', box })); }
    for (const ride of [...g.rides.left, ...(g.harbor?.boats ?? [])]) if (ride.car.up.y > 0.3 && this.sunk(ride.car) < 0.5 && !ride.car.damage.dead) { const box = boxOf(ride.car); look(box, () => ({ kind: 'left', box, ride })); }
    for (const c of g.parked.cars) if (!c.dents?.burnt && (c.hp ?? 100) > 0) { const box = parkedBox(c); look(box, () => ({ kind: 'parked', box, c })); }
    for (const c of g.traffic.cars) if (c.variant !== 'patrol' && !c.dents?.burnt && (c.hp ?? 100) > 0) { const box = trafficBox(c); look(box, () => ({ kind: 'traffic', box, c })); }
    for (const u of g.pursuit.units) if (g.pursuit.stealable(u) && u.car.up.y > 0.5) { const box = boxOf(u.car); look(box, () => ({ kind: 'police', box, u })); }
    return best;
  }
  private sunk(c: VehiclePhysics) { const w = waterAt(c.pos.x, c.pos.z); return w === null ? 0 : Math.max(0, w - c.pos.y); }

  private sit(t: Target) {
    const { g, player } = this;
    if (t.kind !== 'own') {
      let ride: Ride;
      if (t.kind === 'left') {
        // 码头上的船是别人的
        const moored = g.harbor?.boats.includes(t.ride);
        const free = moored && g.jobs?.owns(t.ride);
        ride = moored ? g.harbor.take(t.ride) : g.rides.take(t.ride);
        if (moored && !free) g.pursuit.crime('theft', player);
      }
      else if (t.kind === 'police') {
        const { u } = t;
        const color = VARIANTS[u.variant].colors[0];
        ride = g.rides.make(VARIANTS[u.variant], color, u.variant, g.pursuit.take(u));
        g.pursuit.crime('stealPolice', player);
      } else {
        const { c } = t;
        const pose = t.kind === 'traffic' ? { p: t.c.nowPos, yaw: yawOf(t.c.nowRot) } : { p: t.c.pos, yaw: yawOf(t.c.rot) };
        const { x, y, z } = pose.p;
        if (t.kind === 'traffic') g.traffic.remove(t.c); else g.parked.take(t.c);
        ride = g.rides.make(c.spec, c.color.getHex(), c.variant);
        ride.car.place(x, y + 0.04, z, pose.yaw);
        // 原来撞成什么样，开走还是什么样
        if (c.dents) ride.car.damage.dents.copy(c.dents);
        ride.car.damage.hp = c.hp ?? 100;
        if (t.kind === 'traffic') this.evict(ride.car);
        else g.pursuit.crime('theft', player);
      }
      g.setRide(ride);
    }
    this.on = false;
    player.walker.place(0, -60, 0, 0);
    player.raise = 0;
    g.ui.onFoot(false);
    g.audio.door();
    if (this.cam.wantsFirst !== g.rig.inside) g.rig.setView(this.cam.wantsFirst ? 'inside' : 'near');
    g.rig.snap(g.car);
    g.blendFrom(0.55);
    g.pursuit.swapped(g.car);
    if (t.kind !== 'own' && g.sky) { g.pursuit.suspect = g.describe(); g.sky.beat('swap'); }
  }
  /** 把司机拉下来 */
  private evict(car: VehiclePhysics) {
    const { g } = this;
    const p = this.exitSpot(car, [1, -1]) ?? { x: car.pos.x, y: car.pos.y, z: car.pos.z };
    const s = Math.sign((p.x - car.pos.x) * car.left.x + (p.z - car.pos.z) * car.left.z) || 1;
    g.chatter.robbed(this.crowd.eject(p.x, p.y, p.z, Math.atan2(car.left.x * s, car.left.z * s), car.left.x * s * 2.4, car.left.z * s * 2.4));
    g.pursuit.crime('carjack', this.player);
    this.crowd.panic(p.x, p.z, 25);
  }
  /** 车边能站人的位置 */
  private exitSpot(car: VehiclePhysics, sides: readonly number[]): { x: number; y: number; z: number; wet?: boolean } | null {
    const { physics } = this.g;
    const { pos, left, fwd, spec } = car;
    if (spec.boat) return this.ashore(car);
    const l = _v.set(left.x, 0, left.z);
    if (l.lengthSq() < 0.2) l.set(-fwd.z, 0, fwd.x);
    l.normalize();
    const list: [number, number][] = sides.flatMap((s): [number, number][] => [[s * (spec.width / 2 + 0.55), 0.2], [s * (spec.width / 2 + 0.55), -0.9]]);
    list.push([0, -spec.length / 2 - 0.7], [0, spec.length / 2 + 0.7]);
    for (const [a, b] of list) {
      const x = pos.x + l.x * a + fwd.x * b;
      const z = pos.z + l.z * a + fwd.z * b;
      if (physics.between(pos.x, pos.y + 1, pos.z, x, pos.y + 1, z, GROUPS.walk, car.body) !== null) continue;
      const y = physics.groundY(x, pos.y + 1.6, z);
      const w = waterAt(x, z);
      if (y === null || (Math.abs(y - pos.y) > 1.8 && !(w !== null && y < w))) continue;
      return { x, y: Math.max(y, w === null ? -99 : w - 1.3), z };
    }
    return null;
  }
  /** 下船：先找码头或岸，够不着才下水 */
  private ashore(car: VehiclePhysics) {
    const { physics } = this.g;
    const { pos, spec } = car;
    const f = _v.copy(car.fwd).setY(0).normalize();
    let wet: { x: number; y: number; z: number; wet?: boolean } | null = null;
    const w = spec.width / 2; const n = spec.length / 2;
    const list: [number, number][] = [];
    for (const out of [0.45, 1, 1.6]) for (const b of [-0.6, 0.8, -2, 2.2]) for (const s of [1, -1]) list.push([s * (w + out), b]);
    list.push([0, n + 0.4], [0, n + 1.2], [0, n + 2], [0, -n - 1.2]);
    for (const [a, b] of list) {
      const x = pos.x + f.z * a + f.x * b; const z = pos.z - f.x * a + f.z * b;
      if (physics.between(pos.x, pos.y + 1.7, pos.z, x, pos.y + 1.7, z, GROUPS.walk, car.body) !== null) continue;
      const y = physics.groundY(x, pos.y + 2.1, z);
      if (y === null) continue;
      const level = waterAt(x, z);
      if (level === null || y > level - 0.5) { if (y < pos.y + 1.9) return { x, y, z }; } else if (!wet || Math.abs(a) < w + 0.8) wet ??= { x, y: Math.max(y, level - 1.3), z, wet: true };
    }
    return wet;
  }
  private getOut() {
    const { g, player } = this;
    const { car } = g;
    const v = car.vel.length();
    const p = this.exitSpot(car, [1, -1]);
    if (!p) { g.ui.toast(t('这里开不了车门')); return; }
    const yaw = Math.atan2(car.fwd.x, car.fwd.z);
    player.place(p.x, p.y, p.z, v > 5 ? Math.atan2(car.vel.x, car.vel.z) : yaw);
    this.arrive(g.rig.heading, 0.45);
    g.sky?.beat('foot');
    g.audio.door();
    if (v > 5) {
      // 跳车：翻滚着地，越快越疼
      if (p.wet) { g.audio.splash(); g.fx.splash(player.pos, v * 0.5); return; }
      player.walker.knock(car.vel.x * 0.8 + (p.x - car.pos.x), 1.6, car.vel.z * 0.8 + (p.z - car.pos.z), 1 + Math.min(1, v * 0.03));
      player.hurt(Math.min(70, (v - 4) * 2.1), null);
    }
  }
  /** 没来得及下车，和车一起炸了 */
  burnUp() { this.player.hurt(999, null); }
  /** 车沉了：人从水面冒出来 */
  swimOut() {
    const { car } = this.g;
    const w = waterAt(car.pos.x, car.pos.z) ?? 0;
    this.player.place(car.pos.x, w - 1.3, car.pos.z, Math.atan2(car.fwd.x, car.fwd.z));
    this.arrive(this.g.rig.heading, 0.8);
  }
  private arrive(yaw: number, blend: number) {
    const { g } = this;
    this.on = true;
    this.cam.snap(this.player, yaw);
    // 车里是第一人称，下车也接着用第一人称
    this.cam.use(g.rig.inside);
    this.input = { ...REST_INPUT, yaw };
    g.blendFrom(blend);
    g.ui.onFoot(true);
    g.pursuit.swapped(this.player);
  }

  // ───────── 动作键 ─────────
  action(a: string) {
    const { player, g } = this;
    if (player.dead) return;
    if (a === 'jump') { if (!this.boarding) player.jump(this.input); } else if (a === 'crouch') player.crouch();
    else if (a === 'cover') { if (!player.hug(this.cam.yaw)) g.ui.toast(t('身边没有能躲的东西')); } else if (a === 'reset') player.reload();
    else if (a === 'shove') { if (g.pursuit.grabs || !g.jobs?.press()) player.shoveOff(); }
    else if (a === 'view') g.ui.toast(t('视角：{0}', t(this.cam.cycle())));
    else if (a === 'nextGun' || a === 'prevGun') this.gunUp(player.arsenal.next(a === 'nextGun' ? 1 : -1));
    else if (a === 'star1' || a === 'star2' || a === 'star3') this.gunUp(player.arsenal.select((['pistol', 'smg', 'shotgun'] as const)[Number(a[4]) - 1]));
  }
  private gunUp(changed: boolean) { if (changed) { this.g.audio.click(); this.g.ui.toast(this.player.arsenal.weapon.name, 900); } }
  /** 推开身边的警察 */
  private push() {
    const { player, g } = this;
    const { pos } = player;
    let n = 0;
    for (const o of g.pursuit.squad.officers) {
      if (o.dead || o.body.down > 0) continue;
      const dx = o.pos.x - pos.x;
      const dz = o.pos.z - pos.z;
      const d = Math.hypot(dx, dz) || 1;
      if (d > 1.9 || Math.abs(o.pos.y - pos.y) > 1.2) continue;
      if (!o.grabbing && (dx * player.fwd.x + dz * player.fwd.z) / d < 0.1) continue;
      o.topple((dx / d) * 4.2, (dz / d) * 4.2, 1.5, 1.4);
      n++;
    }
    for (const c of this.crowd.list) {
      const d = Math.hypot(c.walker.pos.x - pos.x, c.walker.pos.z - pos.z);
      if (d > 1.4 || c.walker.down > 0) continue;
      c.walker.knock(((c.walker.pos.x - pos.x) / d) * 3, 1, ((c.walker.pos.z - pos.z) / d) * 3, 2);
      this.crowd.panic(pos.x, pos.z, 12);
    }
    g.audio.thud(n ? 0.6 : 0.2);
    if (n) g.pursuit.crime('shove', player);
  }

  // ───────── 开枪 ─────────
  private *targets(): Generator<Walker> {
    for (const o of this.g.pursuit.squad.officers) if (!o.dead) yield o.body;
    for (const c of this.crowd.list) yield c.walker;
  }
  private fire(w: Weapon, from: Vector3, dir: Vector3, spread: number) {
    const { g, player } = this;
    this.flashes.push({ w: player.walker, reach: MUZZLE[w.shape], t: 0.045 });
    let struck: 'none' | 'hit' | 'down' = 'none';
    for (let i = 0; i < w.pellets; i++) {
      const d = scatter(dir, spread, Math.random, new Vector3());
      const h = trace(g.physics, from, d, w.range, this.targets(), { person: player.walker });
      const sky = g.sky?.strike(from, d, Math.min(w.range, h.distance), w.damage) ?? null;
      if (sky !== null) { struck = struck === 'down' ? struck : 'hit'; if (i < 4) this.tracers.add(from, _v.copy(from).addScaledVector(d, sky)); continue; }
      const fade = 1 - clamp01((h.distance / w.range - 0.35) / 0.65) * 0.6;
      const r = this.resolve(h, w.damage * fade, d);
      if (r !== 'none' && struck !== 'down') struck = r;
      if (i < 4) this.tracers.add(from, h.at);
      if (i === 0 && h.kind !== 'none') g.audio.impact(h.kind === 'world' ? 'wall' : h.kind === 'body' ? 'metal' : 'body', this.near(h.at, 60));
    }
    if (struck !== 'none') g.ui.hit(struck === 'down');
    g.audio.shot(w.sound, 1, 0);
    this.cam.recoil(w.recoil);
    this.cam.bump(w.recoil * 6);
    g.input.rumble(0.3 + w.recoil * 10, 0.4, 70);
    g.pursuit.fired(player, w.loud);
    g.sky?.beat('shots');
    this.crowd.panic(player.pos.x, player.pos.z, 48);
    g.chatter.scare(this.crowd.list);
  }
  /** 玩家的子弹打中了什么 */
  private resolve(h: Hit, damage: number, dir: Vector3): 'none' | 'hit' | 'down' {
    const { g, player } = this;
    if (h.kind === 'none') return 'none';
    if (h.kind === 'person') {
      g.fx.puff(h.at, 0.5);
      const o = g.pursuit.squad.officers.find((q) => q.body === h.person);
      if (o) { const fell = g.pursuit.wound(o, damage * (h.head ? 2.7 : 1), dir, player); g.chatter.hurt(o); if (fell) { g.sky?.beat('downed'); g.radio(caption('uDown'), 'uDown'); } return fell ? 'down' : 'hit'; }
      const c = this.crowd.list.find((q) => q.walker === h.person);
      if (c && c.walker.down <= 0) { this.crowd.drop(c, dir); g.pursuit.crime('runOver', player, 0.8); return 'hit'; }
      return 'none';
    }
    if (h.kind === 'world') { g.fx.chips(h.at, h.normal); return 'none'; }
    g.fx.sparks(h.at, _v.set(0, 0, 0), 1.5);
    const id = h.body!.handle;
    const u = g.pursuit.fleet.find((q) => q.car.body.handle === id);
    const car = u?.car ?? (g.car.body.handle === id ? g.car : [...g.rides.left, ...(g.harbor?.boats ?? [])].find((r) => r.car.body.handle === id)?.car);
    if (car) this.tire(car, h.at, 1);
    const glass = h.at.y - h.body!.translation().y > 0.95;
    if (glass) g.fx.glass(h.at, _v.set(0, 0, 0), 6);
    if (u) {
      if (glass) u.car.damage.dents.side.w = Math.min(1, u.car.damage.dents.side.w + 0.2);
      const was = u.role;
      g.pursuit.shot(u, damage * 0.16, player);
      // 打爆发动机的警车会起火
      if (u.hp <= 0 && was !== 'dead' && u instanceof PoliceUnit && !u.car.damage.dead) g.wrecks.unit(u, true);
      return 'hit';
    }
    if (car) { car.damage.shot(damage * 0.22, glass); return 'none'; }
    const c = g.traffic.cars.find((q) => q.body.handle === id) ?? g.parked.cars.find((q) => q.body.handle === id);
    if (c) { c.dents ??= new Dents(); if (glass) c.dents.side.w = Math.min(1, c.dents.side.w + 0.2); g.wrecks.wear(c, damage * 0.42, true); return 'none'; }
    if (!car && h.body!.isDynamic() && h.body!.mass() < 300) h.body!.applyImpulseAtPoint({ x: dir.x * damage * 0.7, y: dir.y * damage * 0.7 + damage * 0.2, z: dir.z * damage * 0.7 }, h.at, true);
    return 'none';
  }
  private tire(car: VehiclePhysics, at: Vector3, chance: number) {
    for (let i = 0; i < car.wheels.length; i++) {
      const w = car.wheels[i];
      _v.copy(w.hard).setY(w.hard.y - w.length).applyQuaternion(car.rot).add(car.pos);
      if (_v.distanceTo(at) < car.spec.wheelR + 0.16 && Math.random() < chance && car.puncture(i)) { this.g.audio.pop(); return true; }
    }
    return false;
  }
  /** 警察开枪 */
  enemyFire(o: Officer, from: Vector3, dir: Vector3) {
    const { g, player } = this;
    const r = RANKS[o.rank];
    const w = WEAPONS[r.weapon];
    this.flashes.push({ w: o.body, reach: MUZZLE[w.shape], t: 0.05 });
    const dist = o.pos.distanceTo(g.me.pos);
    _f.set(o.pos.x - g.me.pos.x, 0, o.pos.z - g.me.pos.z).normalize();
    g.audio.shot(w.sound, Math.max(0.12, 1 - dist / 110), clamp(-_f.x * Math.cos(this.viewYaw) + _f.z * Math.sin(this.viewYaw), -1, 1));
    this.crowd.panic(o.pos.x, o.pos.z, 40);
    const who = this.on ? [player.walker] : [];
    for (let i = 0; i < (w.pellets > 1 ? 6 : 1); i++) {
      const d = i ? scatter(dir, 0.03, Math.random, new Vector3()) : dir;
      const h = trace(g.physics, from, d, 90, who, { person: o.body, body: o.home?.car.body });
      if (i < 3) this.tracers.add(from, h.at, false);
      if (h.kind === 'person') { player.hurt(r.hurt * (h.head ? 1.3 : 1), o.pos); g.fx.puff(h.at, 0.4); } else if (h.kind === 'world') g.fx.chips(h.at, h.normal);
      else if (h.kind === 'body') {
        g.fx.sparks(h.at, _v.set(0, 0, 0), 1.2);
        if (!this.on && h.body!.handle === g.car.body.handle) {
          if (i === 0) g.audio.impact('metal', 1);
          const glass = h.at.y - g.car.pos.y > 0.9;
          g.car.damage.shot(1.3, glass);
          if (glass) g.fx.glass(h.at, g.car.vel, 6);
          if (this.tire(g.car, h.at, 0.3)) g.ui.alert(t('爆胎'), t('轮胎被打穿，车会跑偏'));
          else if (Math.random() < 0.3) player.hurt(r.hurt * 0.7, o.pos);
        }
      }
      if (i === 0 && this.on && h.kind !== 'person' && this.whiz <= 0) {
        // 子弹从身边飞过
        const t = clamp(_v.copy(player.pos).setY(player.pos.y + 1.2).sub(from).dot(d), 0, h.distance);
        if (_v.copy(from).addScaledVector(d, t).distanceTo(_f.copy(player.pos).setY(player.pos.y + 1.2)) < 1.6) { this.whiz = 0.12; g.audio.whiz(); }
      }
    }
  }

  /** 直升机上的狙击手开枪 */
  snipe(from: Vector3, dir: Vector3) {
    const { g, player } = this;
    const h = trace(g.physics, from, dir, 160, this.on ? [player.walker] : [], {});
    this.tracers.add(from, h.at, false);
    g.glows.add(from.x, from.y, from.z, 1.2, 2.2, 1.35, 0.5);
    g.lights.flash(from.x, from.y, from.z, 5, 3.2, 1.3, 14, 0.07);
    g.audio.shot(WEAPONS.shotgun.sound, 0.5, 0);
    if (h.kind === 'person') { player.hurt(h.head ? 46 : 32, from); g.fx.puff(h.at, 0.5); } else if (h.kind === 'world') { g.fx.chips(h.at, h.normal); if (this.on && h.at.distanceTo(player.pos) < 3) g.audio.whiz(); } else if (h.kind === 'body') {
      g.fx.sparks(h.at, _v.set(0, 0, 0), 2);
      if (!this.on && h.body!.handle === g.car.body.handle) {
        g.audio.impact('metal', 1);
        g.rig.bump(0.25);
        // 打轮胎；打不中轮胎就可能伤到人
        if (Math.random() < 0.55 && this.nearest(g.car, h.at)) g.ui.alert(t('爆胎'), t('狙击手打穿了轮胎，按 R 之前先甩开他们'));
        else if (Math.random() < 0.5) player.hurt(16, from);
      }
    }
  }
  /** 打爆离弹着点最近的轮胎 */
  private nearest(car: VehiclePhysics, at: Vector3) {
    let best = -1;
    let d = 2.2;
    car.wheels.forEach((w, i) => { const q = _v.copy(w.hard).applyQuaternion(car.rot).add(car.pos).distanceTo(at); if (!w.flat && q < d) { d = q; best = i; } });
    if (best < 0 || !car.puncture(best)) return false;
    this.g.audio.pop();
    return true;
  }

  // ───────── 物理步 ─────────
  /** 附近所有车的俯视外框 */
  private collect() {
    const { g } = this;
    const at = g.me.pos;
    const out: CarBox[] = (this.boxes = []);
    const close = (p: Vector3, r: number) => Math.abs(p.x - at.x) < r && Math.abs(p.z - at.z) < r;
    out.push(boxOf(g.car));
    for (const r of g.rides.left) if (close(r.car.pos, 90)) out.push(boxOf(r.car));
    for (const r of g.harbor?.boats ?? []) if (close(r.car.pos, 40)) out.push(boxOf(r.car));
    for (const u of g.pursuit.boats) if (close(u.car.pos, 90)) out.push(boxOf(u.car));
    for (const u of g.pursuit.units) if (close(u.car.pos, 110)) out.push(boxOf(u.car));
    for (const c of g.traffic.cars) if (close(c.nowPos, 90)) out.push(trafficBox(c));
    for (const c of g.parked.cars) if (close(c.pos, 70)) out.push(parkedBox(c));
    return out;
  }
  /** 警方行动之前 */
  pre() {
    const { g } = this;
    this.collect();
    g.traffic.people = [...(this.on ? [this.player] : []), ...this.crowd.list.map((c) => c.walker), ...g.pursuit.squad.officers.map((o) => o.body)];
    this.player.grabbed = this.on ? g.pursuit.grabs : 0;
  }
  step(driving: boolean) {
    const { g, player } = this;
    this.crowd.step(this.boxes);
    this.whiz -= 1 / 60;
    if (!this.on) { player.rest(1 / 60); return; }
    g.breakables.guard(player.pos, 0);
    const b = this.boarding;
    if (b) {
      // 走到车门边、拉开车门
      const w = player.walker;
      b.t += 1 / 60;
      w.turn(Math.atan2(b.target.box.x - w.pos.x, b.target.box.z - w.pos.z), 14);
      player.stance.reach = 1;
      if (w.down > 0 || player.dead || player.grabbed || Math.hypot(b.target.box.x - w.pos.x, b.target.box.z - w.pos.z) > 7) this.boarding = null;
      else if (b.t >= b.total) { this.boarding = null; this.sit(b.target); return; }
    }
    player.facing = this.cam.wantsFirst;
    player.step(driving && !this.boarding ? this.input : { ...this.input, x: 0, z: 0, aim: false, fire: false }, this.boxes);
    // 捡枪
    for (const d of [...g.pursuit.squad.drops]) {
      if (Math.hypot(d.x - player.pos.x, d.z - player.pos.z) > 1.15 || Math.abs(d.y - player.pos.y) > 1.2 || player.dead) continue;
      const had = player.arsenal.has(d.weapon);
      if (!player.arsenal.give(d.weapon, d.rounds)) continue;
      g.pursuit.squad.drops.splice(g.pursuit.squad.drops.indexOf(d), 1);
      const w = WEAPONS[d.weapon];
      g.ui.toast(had ? t('{0}子弹 +{1}', t(w.name), d.rounds) : t('捡到{0}，滚轮切换', t(w.name)));
      g.audio.reload(false);
      if (!had && w.damage * w.pellets * w.rate > player.arsenal.weapon.damage * player.arsenal.weapon.pellets * player.arsenal.weapon.rate) player.arsenal.select(d.weapon);
    }
  }

  // ───────── 每帧 ─────────
  /** 读取操作 */
  controls(dt: number, live: boolean) {
    const { g, input } = this;
    const i = g.input;
    const look = i.takeLook(dt);
    if (!live) { this.input = { ...input, x: 0, z: 0, aim: false, fire: false }; return; }
    this.cam.look(look.x, look.y, i.usingPad && this.hot ? 0.55 : PHONE ? this.assist(dt, Math.abs(look.x) + Math.abs(look.y) > 1.5) : 1);
    const { yaw } = this.cam;
    const mx = i.moveX;
    const my = i.moveY;
    const l = Math.max(1, Math.hypot(mx, my));
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    this.input = { x: (s * my - c * mx) / l, z: (c * my + s * mx) / l, sprint: i.sprint, aim: i.aim, fire: i.fire, yaw, pitch: this.cam.pitch, target: input.target, ...this.override };
    if (this.override?.yaw !== undefined) this.cam.yaw = this.override.yaw;
    if (this.override?.pitch !== undefined) this.cam.pitch = this.override.pitch;
  }
  /** 准星正对着的点 */
  private aimAt() {
    const { g, player } = this;
    const cam = g.rig.camera;
    cam.updateMatrixWorld();
    const dir = cam.getWorldDirection(_f).clone();
    const skip = Math.max(0, _v.copy(player.pos).setY(player.pos.y + 1.4).sub(cam.position).dot(dir)) + 0.25;
    const from = cam.position.clone().addScaledVector(dir, skip);
    const h = trace(g.physics, from, dir, 160, this.targets(), { person: player.walker });
    this.input.target = h.at;
    this.hot = h.kind === 'person' && g.pursuit.squad.officers.some((o) => o.body === h.person);
  }
  camera(dt: number, alpha: number) {
    const { player, g } = this;
    const { walker } = player;
    this.cam.update(dt, g.rig.camera, player, _v.lerpVectors(walker.prev, walker.pos, alpha));
    this.aimAt();
  }

  draw(dt: number, alpha: number, live: boolean) {
    const { g, people, player } = this;
    const see = (p: Vector3) => g.fleet.visible(p, 1.6) || p.distanceTo(g.rig.camera.position) < 9;
    if (live) {
      this.crowd.update(dt, g.me.pos, g.me.vel, (p) => g.fleet.visible(p, 1.2));
      let n = 0;
      for (const c of this.crowd.list) if (c.mode === 'walk' && this.on && c.walker.pos.distanceTo(player.pos) < 5.5) n++;
      player.blended = n >= 2;
    }
    people.eye.copy(g.rig.camera.position);
    people.begin();
    if (this.on) {
      const s = player.pose(this.input, g.pursuit.isBusted);
      if (this.boarding) s.reach = 1;
      const watched = !!g.sky?.full;
      const first = this.cam.first && !watched;
      // 第一人称：枪始终在手里，按镜头摆放
      s.eye = first ? _eye.copy(g.rig.camera.position) : null;
      s.sight = this.cam.aimK;
      s.blocked = this.cam.blocked;
      if (first) { g.rig.camera.getWorldDirection(_f); s.aimYaw = Math.atan2(_f.x, _f.z); s.aimPitch = Math.asin(clamp(_f.y, -1, 1)); }
      const armed = player.raise > 0.02 || player.arsenal.reloading > 0 || (first && !this.boarding && !player.swimming && !player.grabbed);
      this.figure = people.draw(player.walker, PLAYER, armed ? player.arsenal.weapon.shape : null, s, alpha, dt, !this.cam.hidden || player.dead || watched, first);
      const dip = people.dip(player.walker);
      if (dip) {
        const w = player.walker; const k = clamp(w.speed / 2.4, 0.5, 1.2);
        const sn = Math.sin(w.yaw); const cs = Math.cos(w.yaw); const y = w.pos.y + 1.33;
        const put = (f: number, l: number, q: number) => g.fx.paddle(w.pos.x + sn * f + cs * l, y, w.pos.z + cs * f - sn * l, q);
        put(1.2, dip * 0.22, k);
        if (w.speed > 2.2) put(-0.85, dip * -0.1, 0.9);
        g.audio.paddle(k);
      }
    } else this.figure = null;
    for (const o of g.pursuit.squad.officers) {
      const list = POLICE[o.rank];
      people.draw(o.body, list[o.id % list.length], o.armed || o.dead ? WEAPONS[RANKS[o.rank].weapon].shape : null, o.pose(), alpha, dt, see(o.pos) && o.pos.distanceTo(g.rig.camera.position) < 150);
    }
    if (g.jobs) for (const a of g.jobs.cast()) people.draw(a.walker, a.outfit, null, a.stance, alpha, dt, see(a.walker.pos));
    for (const c of this.crowd.list) people.draw(c.walker, c.outfit, null, this.crowd.pose(c), alpha, dt, see(c.walker.pos));
    people.end();
    for (const f of [...this.flashes]) {
      if (people.muzzle(f.w, f.reach, _v)) { g.glows.add(_v.x, _v.y, _v.z, 0.42 + Math.random() * 0.2, 2.2, 1.35, 0.5); g.lights.point(_v.x, _v.y, _v.z, 5, 3.2, 1.3, 13, 15); }
      if ((f.t -= dt) <= 0) this.flashes.splice(this.flashes.indexOf(f), 1);
    }
    this.drops();
    this.tracers.update(dt, g.rig.camera.position);
  }
  private drops() {
    const used = new Map<WeaponId, number>();
    for (const d of this.g.pursuit.squad.drops) {
      const n = used.get(d.weapon) ?? 0;
      used.set(d.weapon, n + 1);
      let l = this.guns.get(d.weapon);
      if (!l) this.guns.set(d.weapon, (l = []));
      if (!l[n]) { l[n] = gunMesh(WEAPONS[d.weapon].shape); l[n].scale.setScalar(1.25); this.group.add(l[n]); }
      const m = l[n];
      m.visible = true;
      const t = performance.now() / 1000;
      m.position.set(d.x, d.y + 0.42 + Math.sin(t * 2.4) * 0.05, d.z);
      m.rotation.set(0, t * 1.6, 0.25);
      this.g.glows.add(d.x, d.y + 0.45, d.z, 0.75, 0.34, 0.36, 0.38);
    }
    for (const [k, l] of this.guns) for (let i = used.get(k) ?? 0; i < l.length; i++) l[i].visible = false;
  }

  hud(dt: number) {
    const { g, player } = this;
    const { ui, pursuit } = g;
    ui.health(player.hp);
    if (!this.on) { if (PHONE) this.exit(); else ui.prompt(null); return; }
    const a = player.arsenal;
    const w = player.walker;
    ui.gun(a.weapon.name, a.mag, a.spare, a.reloading > 0);
    ui.aim(player.raise > 0.3 || player.aiming, a.weapon.spread * (player.aiming ? 1 : 2.2) * (1 + w.speed * 0.22) + a.bloom, this.hot);
    const stars = pursuit.wanted.stars;
    ui.stealth(stars && pursuit.wanted.state === 'search' ? pursuit.notice : null, player.hidden ? t('藏在树丛里') : player.blended ? t('混在路人里') : w.swimming ? t('在水里') : player.cover && player.exposure < 0.6 ? t('躲在掩体后') : w.crouch > 0.5 ? t('压低身子') : '');
    if ((this.promptTimer -= dt) > 0) return;
    this.promptTimer = 0.12;
    if (this.boarding || player.dead || w.down > 0 || (player.aiming && !pursuit.grabs)) { ui.prompt(null); return; }
    if (pursuit.grabs) { ui.prompt('E', t('推开警察')); return; }
    const near = this.reach();
    if (near) { ui.prompt('F', near.kind === 'left' && g.harbor?.boats.includes(near.ride) ? t('开走这艘快艇') : near.kind === 'own' || near.kind === 'left' ? (near.kind === 'left' ? near.ride.car : g.car).hull ? t('上船') : t('上车') : near.kind === 'police' ? t('开走{0}', t(VARIANTS[near.u.variant].name)) : near.kind === 'traffic' ? t('抢这辆{0}', t(near.c.spec.kind)) : t('偷这辆{0}', t(near.c.spec.kind))); return; }
    if (player.cover) { ui.prompt('Q', t('离开掩体')); return; }
    if (stars && w.crouch < 0.5 && player.hideouts(w.pos.x, w.pos.z)) { ui.prompt('C', t('蹲进树丛躲起来')); return; }
    if (stars && pursuit.wanted.state === 'chase' && !w.swimming) {
      this.fleeing += 0.12;
      if (Math.floor(this.fleeing / 0.12) % 3 === 0) this.nearCover = !!findCover(g.physics, player.pos, this.cam.yaw, 1.3);
      if (this.nearCover && pursuit.squad.active.some((o) => o.hot || o.duty === 'fight')) { ui.prompt('Q', t('躲到掩体后')); return; }
    }
    ui.prompt(null);
  }
  private leave = false;
  /** 触屏上的“下车”：车慢下来、着火、翻了才出现，平时不占地方 */
  private exit() {
    const { g } = this;
    const { car, ui } = g;
    const v = car.vel.length();
    const over = car.up.y < 0.35;
    const fire = car.damage.fire > 0 || car.damage.dead;
    this.leave = !g.racing.race && !g.booth.open && (fire || v < (this.leave ? 4.5 : 2.2));
    if (this.leave) ui.prompt('F', car.hull ? (fire ? t('跳船') : t('下船')) : over ? t('爬出来') : t('下车')); else ui.prompt(null);
  }
  /** 辅助瞄准：准星旁边有警察时轻轻带过去；正对着时转得慢一些 */
  private assist(dt: number, moving: boolean) {
    const { g, cam, player } = this;
    if (!settings.assist || !g.input.touch.on || g.input.usingPad || !(player.raise > 0.3 || player.aiming)) return 1;
    const eye = g.rig.camera.position;
    let best = 0.13; let yaw = 0; let pitch = 0;
    for (const o of g.pursuit.squad.active) {
      const p = o.body.pos;
      const dx = p.x - eye.x; const dy = p.y + 1.25 - 0.45 * o.body.crouch - eye.y; const dz = p.z - eye.z;
      const flat = Math.hypot(dx, dz);
      if (flat < 2 || flat > 55) continue;
      const a = wrapAngle(Math.atan2(dx, dz) - cam.yaw); const b = Math.atan2(dy, flat) - cam.pitch;
      const off = Math.hypot(a, b);
      if (off < best) { best = off; yaw = a; pitch = b; }
    }
    if (best >= 0.13) return 1;
    // 自己在拖的时候只减速，手停下来才带
    if (!moving) { const k = 1 - Math.exp(-(g.input.fire ? 5 : 3) * dt); cam.nudge(yaw * k, pitch * k); }
    return 0.5;
  }
  /** 小地图上的下车警察 */
  dots() { return this.g.pursuit.squad.active.map((o) => ({ x: o.pos.x, z: o.pos.z, yaw: o.body.yaw, alert: o.sees })); }
}

export type { Civilian };
export function boxOf(c: VehiclePhysics): CarBox { return { x: c.pos.x, y: c.pos.y, z: c.pos.z, yaw: Math.atan2(c.fwd.x, c.fwd.z), hw: c.spec.width / 2, hl: c.spec.length / 2, h: c.spec.height, vx: c.vel.x, vz: c.vel.z }; }
function trafficBox(c: TrafficCar): CarBox {
  const yaw = yawOf(c.nowRot);
  const v = c.mode === 'free' ? c.body.linvel() : { x: Math.sin(yaw) * c.v, z: Math.cos(yaw) * c.v };
  return { x: c.nowPos.x, y: c.nowPos.y, z: c.nowPos.z, yaw, hw: c.spec.width / 2, hl: c.spec.length / 2, h: c.spec.height, vx: v.x, vz: v.z };
}
function parkedBox(c: Parked): CarBox {
  const v = c.moved ? c.body.linvel() : { x: 0, z: 0 };
  return { x: c.pos.x, y: c.pos.y, z: c.pos.z, yaw: yawOf(c.rot), hw: c.spec.width / 2, hl: c.spec.length / 2, h: c.spec.height, vx: v.x, vz: v.z };
}
