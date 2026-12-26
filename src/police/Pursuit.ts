import { t } from '../core/lang';
import { Vector3 } from 'three';
import { AirUnit } from '../air/AirUnit';
import type { Obstacle } from '../ai/Driver';
import type { LaneGraph, Spot } from '../ai/LaneGraph';
import { clamp, clamp01, makeRng, pick, type Rng } from '../core/math';
import { type Physics, STEP_DT } from '../core/physics';
import type { Parked } from '../game/ParkedCars';
import type { TrafficCar, Traffic } from '../traffic/Traffic';
import type { VariantId } from '../vehicle/variants';
import { type Clip, type Cue, caption } from '../voice/script';
import type { CarBox } from '../foot/Walker';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';
import { riverX } from '../world/layout';
import type { RoadNetwork } from '../world/network';
import { Blockade } from './Blockade';
import { findSpot, planBlock } from './layout';
import { afloat, PoliceBoat, RIVER_END } from './PoliceBoat';
import { clear, PoliceUnit, type Scene } from './PoliceUnit';
import type { Officer } from './Officer';
import { type BlockKind, RESPONSE } from './response';
import { Squad } from './Squad';
import type { Suspect } from './suspect';
import { Trail } from './Trail';
import { type Crime, Wanted } from './Wanted';

export interface PursuitEvents {
  /** 警用电台字幕 */
  /** 电台：字幕和要念的录音 */
  radio(text: string, cue: Cue): void;
  stars(now: number, before: number): void;
  lost(): void;
  spotted(): void;
  escaped(stats: Wanted['stats']): void;
  busted(stats: Wanted['stats']): void;
  /** 玩家轮胎被扎破 */
  popped(n: number): void;
  unitHit(u: PoliceUnit | PoliceBoat, strength: number): void;
  unitWrecked(u: PoliceUnit | PoliceBoat): void;
  block(kind: BlockKind): void;
  /** 玩家闯过关卡 */
  ranBlock?(): void;
  /** 下车的警察开枪、被车撞倒 */
  shoot?(o: Officer, from: Vector3, dir: Vector3): void;
  ran?(o: Officer, speed: number, car: CarBox): void;
  /** 直升机上的狙击手开枪 */
  snipe?(from: Vector3, dir: Vector3): void;
  /** 巡逻艇出动 */
  marine?(): void;
  /** 直升机的通话 */
  sky?(text: string, cue: Cue): void;
}
export const BLOCK_NAME: Record<BlockKind, string> = { check: '检查站', spikes: '地刺', wall: '路障', fortress: '封锁线' };
const DIRS = ['南', '东南', '东', '东北', '北', '西北', '西', '西南'];
export const heading = (x: number, z: number) => DIRS[Math.round((((Math.atan2(x, z) / Math.PI) * 4) + 8)) % 8];
/** 围住多久算被捕 */
const ARREST = 3.2;
/** 步行时被抓住多久算被捕 */
const GRAB = 1.9;

/** 警方总调度：派车、设卡、搜索、抓捕 */
export class Pursuit {
  readonly wanted = new Wanted();
  readonly units: PoliceUnit[] = [];
  /** 河上的巡逻艇 */
  readonly boats: PoliceBoat[] = [];
  readonly blocks: Blockade[] = [];
  readonly trail = new Trail();
  readonly rand: Rng;
  /** 被围住的进度 0..1 */
  arrest = 0;
  seen = false;
  /** 玩家的车怎么称呼，用于电台 */
  suspect = '一辆车';
  /** 警用直升机 */
  readonly air: AirUnit;
  /** 下车作战的警察 */
  readonly squad: Squad;
  /** 警察认不认得玩家现在的样子：没人看见时换了车、下了车，就认不出来 */
  known = true;
  /** 起疑程度 0..1，满了就暴露 */
  notice = 0;
  /** 玩家在这次追捕里开过枪 */
  armed = false;
  /** 几名警察正抓着玩家 */
  grabs = 0;
  private gunTimer = 0;
  /** 测试时可关掉设卡 */
  allowBlocks = true;
  /** 警察不管（赛车时可以关掉） */
  off = false;
  /** 别的车手：追捕时要绕开 */
  others: Obstacle[] = [];
  private readonly scene: Scene;
  private ids = 0;
  private spawnTimer = 0;
  private blockTimer = 0;
  private slow = 0;
  private radioTimer = 8;
  private watch = 0;
  private road = '';
  private busted = false;
  private adrift = 0;
  private boatTimer = 0;
  private readonly at = new Vector3();

  constructor(
    readonly physics: Physics, readonly graph: LaneGraph, readonly net: RoadNetwork, readonly traffic: Traffic, private readonly parked: Parked[],
    private readonly on: PursuitEvents, private readonly visible: (p: Vector3) => boolean, seed = Date.now() & 0xffff,
  ) {
    this.rand = makeRng(seed);
    this.scene = { physics, graph, player: null as unknown as Suspect, wanted: this.wanted, trail: this.trail, resp: RESPONSE[0], spots: [], lane: null, obstacles: [], rand: this.rand };
    this.squad = new Squad(physics, this.wanted, this.rand, { shoot: (o, a, d) => on.shoot?.(o, a, d), ran: (o, v, c) => on.ran?.(o, v, c) });
    this.air = new AirUnit(physics, this.rand, { say: (t, c) => (on.sky ?? on.radio)(t, c), fire: (a, d) => on.snipe?.(a, d) });
    const w = this.wanted;
    w.onStars = (now, before) => {
      if (now > before) {
        if (!before) { this.known = true; this.spawnTimer = 1.2; this.trail.clear(); this.blockTimer = 9; this.convert(); }
        else this.spawnTimer = Math.min(this.spawnTimer, 1.5);
        this.blockTimer = Math.min(this.blockTimer || 99, RESPONSE[now].blocks ? 8 : 99);
      }
      on.stars(now, before);
    };
    w.onLost = () => { on.lost(); this.say(pick(this.rand, ['dLost1', 'dLost2'])); };
    w.onSpotted = () => { this.trail.clear(); on.spotted(); const c = pick(this.rand, ['uSpot1', 'uSpot2'] as const); on.radio(caption(c) + (this.road ? t('在{0}。', t(this.road)) : ''), c); };
    w.onClear = () => { on.escaped({ ...w.stats }); this.dismiss(); this.say('dClear'); };
  }

  private say(c: Clip) { this.on.radio(caption(c), c); }
  /** 警车和巡逻艇 */
  get fleet(): (PoliceUnit | PoliceBoat)[] { return this.boats.length ? [...this.units, ...this.boats] : this.units; }
  /** 有没有警车、巡逻艇正看着玩家 */
  get eyes() { return this.units.some((u) => u.sees) || this.boats.some((u) => u.sees); }
  /** 是否有警察看着玩家（巡逻车也算） */
  private witnessed(p: Suspect) {
    if (this.air.sees || this.eyes || this.squad.officers.some((o) => o.view)) return true;
    return this.traffic.cars.some((c) => c.variant === 'patrol' && c.mode === 'drive' && this.patrolSees(c, p, 85));
  }
  private patrolSees(c: TrafficCar, p: Suspect, range: number) {
    const a = c.nowPos;
    return a.distanceTo(p.pos) < range * (p.exposure ?? 1) && clear(this.physics, a.x, a.y + 1.3, a.z, p.pos.x, p.pos.y + 0.9, p.pos.z);
  }
  crime(kind: Crime, p: Suspect, scale = 1) {
    if (this.busted || this.off) return;
    const seen = this.witnessed(p);
    if (seen) this.known = true;
    this.wanted.crime(kind, p.pos, seen, scale);
  }
  /** 玩家开枪：惊动四周；连续开枪只按间隔计一次 */
  fired(p: Suspect, loud: number) {
    this.squad.hear(p.pos.x, p.pos.z, loud);
    if (this.gunTimer > 0) return;
    this.gunTimer = 2.2;
    this.crime('shoot', p);
    if (this.wanted.stars) this.armed = true;
  }
  /** 上下车、换车之后调用：有人看着就没用 */
  swapped(p: Suspect) {
    this.scene.player = p;
    this.at.copy(p.pos);
    if (!this.wanted.stars || this.air.view || this.eyes || this.squad.officers.some((o) => o.view)) return;
    this.known = false;
    this.notice = 0;
  }
  /** 能不能偷这辆警车 */
  stealable(u: PoliceUnit) { return u.role === 'empty' || (u.role !== 'dead' && u.out && u.crew === 0); }
  /** 警车被开走：交出车辆，警方不再管它 */
  take(u: PoliceUnit) {
    this.squad.orphan(u);
    this.units.splice(this.units.indexOf(u), 1);
    for (const b of this.blocks) { const i = b.units.indexOf(u); if (i >= 0) b.units.splice(i, 1); }
    return u.car;
  }
  /** 开局直接带星 */
  begin(stars: number, p: Suspect) {
    this.reset();
    if (!stars) return;
    this.scene.player = p;
    this.wanted.force(stars, p.pos);
    this.spawnTimer = 0.4;
  }
  /** 有人报了警：直接出动 */
  tip(stars: number, p: Suspect) {
    if (this.off || this.wanted.stars >= stars) return;
    this.scene.player = p;
    this.wanted.force(stars, p.pos);
    this.spawnTimer = Math.min(this.spawnTimer, 0.6);
  }
  reset() {
    this.wanted.clear();
    while (this.units.length) this.units.pop()!.dispose();
    while (this.boats.length) this.boats.pop()!.dispose();
    this.adrift = this.boatTimer = 0;
    for (const b of this.blocks) b.dispose();
    this.blocks.length = 0;
    this.trail.clear();
    this.squad.reset();
    this.air.reset();
    this.arrest = this.notice = this.grabs = this.gunTimer = 0;
    this.busted = this.armed = false;
    this.known = true;
    this.traffic.obstacles = [];
  }
  private dismiss() {
    for (const u of this.units) if (u.role !== 'dead' && u.role !== 'empty') { u.role = 'leave'; u.siren = false; u.driver.follow(null); }
    for (const u of this.boats) if (u.role !== 'dead') { u.role = 'leave'; u.siren = false; }
    this.arrest = this.notice = 0;
    this.armed = false;
    this.known = true;
  }

  /** 附近的巡逻车就地加入追捕 */
  private convert() {
    const p = this.scene.player;
    if (!p) return;
    for (const c of [...this.traffic.cars]) {
      if (c.variant !== 'patrol' || c.mode !== 'drive' || c.nowPos.distanceTo(p.pos) > 170) continue;
      const yaw = Math.atan2(...forward(c));
      this.traffic.remove(c);
      this.units.push(new PoliceUnit(this.physics, 'patrol', this.ids++, { x: c.nowPos.x, y: c.nowPos.y, z: c.nowPos.z, yaw }, c.v));
    }
  }

  // ───────── 物理步 ─────────
  pre(player: Suspect, cars: readonly CarBox[] = []) {
    const s = this.scene;
    s.player = player;
    s.resp = RESPONSE[this.wanted.stars];
    if (--this.slow <= 0) { this.slow = 6; this.sense(player); }
    for (const u of this.units) u.drive(s);
    for (const u of this.boats) u.drive(s);
    this.squad.step(cars);
    this.air.step(STEP_DT, player, this.wanted, this.road);
    if (!player.onFoot) for (const b of this.blocks) {
      const n = b.puncture(player as VehiclePhysics);
      if (n) this.on.popped(n);
    }
  }
  /** 约 10 次每秒：视野、星级、排位、障碍物 */
  private sense(p: Suspect) {
    const dt = 6 * STEP_DT;
    const { wanted, scene } = this;
    // 位置突变（复位、传送）时，上一刻的目击作废
    if (this.at.distanceTo(p.pos) > 60) { this.air.sees = this.air.view = false; for (const u of this.fleet) u.sees = false; }
    this.at.copy(p.pos);
    this.gunTimer -= dt;
    this.squad.sense(this.units, p, { lethal: wanted.stars >= 3 || this.armed, sight: Math.min(75, scene.resp.sight * 0.6), exposure: p.exposure ?? 1, known: this.known });
    this.air.sense(p, this.known, wanted, dt);
    this.seen = this.recognize(p, dt);
    wanted.update(dt, this.seen, p.pos, p.vel.length());
    if (wanted.state === 'chase') {
      if (p.grounded && !p.onFoot) this.trail.push(p.pos);
      const yaw = p.vel.length() > 3 ? Math.atan2(p.vel.x, p.vel.z) : Math.atan2(p.fwd.x, p.fwd.z);
      const all: Spot[] = [];
      const lane = this.graph.locate(p.pos.x, p.pos.z, p.pos.y, yaw, all);
      if (lane) { scene.lane = lane; scene.spots = all; this.road = lane.link.road!.name; }
    }
    // 离得近的排前面
    this.units.filter((u) => u.role === 'chase').sort((a, b) => a.dist - b.dist).forEach((u, i) => { u.rank = i; });
    this.boats.filter((u) => u.role === 'chase').sort((a, b) => a.dist - b.dist).forEach((u, i) => { u.rank = i; });
    const o: Obstacle[] = (scene.obstacles = []);
    const near = (q: Vector3) => Math.abs(q.x - p.pos.x) < 260 && Math.abs(q.z - p.pos.z) < 260;
    for (const c of this.parked) if (near(c.pos)) o.push({ x: c.pos.x, y: c.pos.y, z: c.pos.z, r: 1.1 });
    for (const c of this.traffic.cars) { const [fx, fz] = forward(c); o.push({ x: c.nowPos.x, y: c.nowPos.y, z: c.nowPos.z, r: 1.2, vx: fx * c.v, vz: fz * c.v }); }
    for (const u of this.units) o.push({ x: u.car.pos.x, y: u.car.pos.y, z: u.car.pos.z, r: 1, vx: u.car.vel.x, vz: u.car.vel.z });
    this.traffic.obstacles = this.blocks.flatMap((b) => b.obstacles);
    for (const q of this.squad.officers) o.push({ x: q.pos.x, y: q.pos.y, z: q.pos.z, r: 0.45, vx: q.body.vel.x, vz: q.body.vel.z, live: true });
    o.push(...this.traffic.obstacles.filter((q) => q.r < 2), ...this.others);
    if (!wanted.stars && !this.off) this.patrolWatch(p, dt);
    this.arresting(p, dt);
    for (const b of this.blocks) this.guard(b, p, dt);
  }
  /** 有没有人看见并认出玩家 */
  private recognize(p: Suspect, dt: number) {
    const { wanted, squad } = this;
    const near = this.fleet.reduce((d, u) => (u.sees ? Math.min(d, u.dist) : d), Infinity);
    const spotted = squad.seen;
    if (spotted || this.air.sees) this.known = true;
    const aware = squad.officers.reduce((a, o) => (o.dead ? a : Math.max(a, o.aware)), 0);
    if (this.known && (spotted || this.air.sees || (near < Infinity && (!p.onFoot || wanted.state === 'chase')))) { this.notice = 1; return true; }
    if (near < Infinity) {
      // 坐在车里的警察：认得的人很快看出来，不认得的要多打量几眼；开得太快、举着枪都会惹眼
      const close = Math.max(0, 1 - near / 70);
      const wild = p.vel.length() > 22 ? 0.35 : 0;
      this.notice += dt * (this.known ? 0.5 + close * 2.2 : 0.06 + close ** 2 * 0.55 + wild) * clamp((p.exposure ?? 1) * 1.2, 0.4, 1.2);
      if (this.notice >= 1) { this.known = true; return true; }
    } else this.notice = Math.max(0, this.notice - dt * 0.35);
    this.notice = Math.max(this.notice, Math.min(0.98, aware));
    return false;
  }
  /** 巡逻车抓超速 */
  private patrolWatch(p: Suspect, dt: number) {
    if ((this.watch -= dt) > 0) return;
    this.watch = 0.5;
    const v = p.vel.length();
    if (v < 24) return;
    const road = this.net.nearest(p.pos.x, p.pos.z, 20, p.pos.y)?.road;
    if (v < ((road?.spec.speed ?? 60) / 3.6) * 1.35) return;
    if (this.traffic.cars.some((c) => c.variant === 'patrol' && c.mode === 'drive' && this.patrolSees(c, p, 48))) this.wanted.crime('speeding', p.pos, true, 0.4);
  }
  private arresting(p: Suspect, dt: number) {
    if (!this.wanted.stars || this.busted) { this.arrest = this.grabs = 0; return; }
    if (p.onFoot) {
      this.grabs = this.squad.officers.filter((o) => o.grabbing).length;
      // 泡在水里，被巡逻艇靠上来
      if (p.swimming && this.boats.some((u) => u.active && u.dist < 6.5)) this.grabs = Math.max(1, this.grabs);
      this.arrest = clamp01(this.arrest + (this.grabs ? (dt / GRAB) * (this.grabs > 1 ? 1.4 : 1) : -dt / 1.1));
      if (this.arrest >= 1) { this.busted = true; this.on.busted({ ...this.wanted.stats }); }
      return;
    }
    this.grabs = 0;
    const v = p.vel.length();
    // 停下来，或者没踩油门、被警车贴着慢慢挪，都算被控制住
    const held = v < 2.2 || (v < 7 && p.throttle < 0.1);
    const close = this.fleet.filter((u) => u.active && u.dist < 8.5 && u.car.vel.distanceTo(p.vel) < 6).length;
    if (held && close) this.arrest += (dt / ARREST) * (close > 2 ? 1.4 : close > 1 ? 1.15 : 0.8);
    else this.arrest -= dt / (v > 5 ? 0.6 : 1.6);
    this.arrest = clamp01(this.arrest);
    if (this.arrest >= 1) { this.busted = true; this.on.busted({ ...this.wanted.stats }); }
  }
  get isBusted() { return this.busted; }

  /** 路障状态：提示、越过后追击 */
  private guard(b: Blockade, p: Suspect, dt: number) {
    b.age += dt;
    const { along, across } = b.local(p.pos);
    const d = b.center.distanceTo(p.pos);
    if (!b.warned && d < 240) { b.warned = true; this.on.block(b.plan.kind); }
    if (!b.passed && along > 7 && along < 60 && Math.abs(across) < 45) {
      b.passed = true;
      if (b.plan.kind !== 'spikes' && Math.abs(across) < b.plan.road.spec.width / 2 + 7) { this.crime('runBlock', p); this.on.ranBlock?.(); }
    }
    if (b.passed) for (const u of b.units) {
      if (u.role !== 'hold') continue;
      u.holdTime += dt;
      if (u.holdTime > 0.8 + (u.id % 4) * 0.6) { u.role = 'chase'; u.age = 0; }
    }
  }

  post(player: Suspect) {
    for (const u of [...this.fleet]) {
      const alive = u.role !== 'dead';
      const hit = u.post();
      if (!alive) continue;
      if (hit > 2) {
        this.on.unitHit(u, hit);
        // 谁冲向谁：主动撞上去的才算袭警
        _d.copy(u.car.pos).sub(player.pos);
        const d = _d.length();
        if (d < 8 && u.blame <= 0 && !player.onFoot) {
          _d.divideScalar(d);
          const mine = player.vel.dot(_d);
          const theirs = -u.car.vel.dot(_d);
          if (mine > 5 && mine > theirs + 2) { u.blame = 1.4; this.crime('hitPolice', player, clamp(hit / 7, 0.5, 1.5)); }
        }
      }
      if ((u.role as string) === 'dead') {
        this.on.unitWrecked(u);
        if (this.wanted.stars) { this.wanted.stats.wrecked++; if (u.dist < 40) this.crime('wreckPolice', player); }
      }
    }
  }

  // ───────── 每帧：派车与回收 ─────────
  update(dt: number, player: Suspect) {
    this.scene.player = player;
    const { wanted } = this;
    this.traffic.patrols = wanted.stars || this.off ? 0 : 2;
    if (player.pos) this.squad.update(player, this.visible);
    for (const u of [...this.units]) {
      const d = u.car.pos.distanceTo(player.pos);
      const shown = this.visible(u.car.pos);
      // 玩家开得快、这辆越落越远：收回，让前面的单位接手
      const gain = d > 1 ? _d.copy(player.pos).sub(u.car.pos).dot(_t.copy(u.car.vel).sub(player.vel)) / d : 0;
      const behind = wanted.state === 'chase' && d > 120 && gain < -7;
      const lost = u.role === 'chase' && !shown && (d > 270 || behind || (d > 60 && u.driver.jams > 2));
      u.far = lost ? u.far + dt : 0;
      if (u.far > (behind ? 2 : 4) || d > 620 || (!shown && (((u.role === 'dead' || u.role === 'empty') && d > 70 && u.age > 4) || (u.role === 'leave' && d > 80))) || (u.role === 'hold' && !wanted.stars && !shown)) this.drop(u);
    }
    for (const b of [...this.blocks]) {
      b.update();
      const d = b.center.distanceTo(player.pos);
      const shown = this.visible(b.center);
      if ((d > 460 || (!shown && ((b.passed && d > 130) || !wanted.stars || (b.age > 45 && d > 200)))) || (b.passed && d > 300)) {
        for (const u of [...b.units]) if (u.role === 'hold') this.drop(u);
        b.dispose();
        this.blocks.splice(this.blocks.indexOf(b), 1);
      }
    }
    this.marine(dt, player);
    if (!wanted.stars || this.busted) return;
    const resp = RESPONSE[wanted.stars];
    if ((this.spawnTimer -= dt) <= 0) this.spawnTimer = this.dispatch(player, wanted.stars) ? resp.interval * (this.units.length < 2 ? 0.5 : 1) : 0.4;
    if (this.allowBlocks && resp.blocks && wanted.state === 'chase' && player.vel.length() > 9 && (this.blockTimer -= dt) <= 0) {
      this.blockTimer = this.blockade(player, pick(this.rand, resp.kinds)) ? resp.blocks * (0.8 + this.rand() * 0.5) : 0.8;
    }
    if ((this.radioTimer -= dt) <= 0) {
      this.radioTimer = 13 + this.rand() * 7;
      if (wanted.state === 'chase' && this.seen && this.known && !this.air.sees && player.vel.length() > (player.onFoot ? 3 : 6)) { const dir = heading(player.vel.x, player.vel.z); this.on.radio(this.road ? t('指挥中心：{0}沿{1}向{2}逃窜。', this.suspect, t(this.road), t(dir)) : t('指挥中心：{0}向{1}逃窜。', this.suspect, t(dir)), { road: this.road, dir }); }
    }
  }
  /** 河上：玩家下了水一会儿，巡逻艇就会赶来 */
  private marine(dt: number, p: Suspect) {
    const { wanted } = this;
    const wet = afloat(p.pos);
    this.adrift = wet ? this.adrift + dt : Math.max(0, this.adrift - dt * 0.7);
    for (const u of [...this.boats]) {
      const d = u.car.pos.distanceTo(p.pos);
      const shown = this.visible(u.car.pos);
      const idle = (u.role === 'dead' && u.car.pos.y < -3.5) || (u.role === 'leave' && d > 90) || (u.role === 'chase' && (d > 260 || (!wet && this.adrift <= 0 && d > 90)));
      u.far = idle && !shown ? u.far + dt : 0;
      if (u.far > 2 || d > 420) { this.boats.splice(this.boats.indexOf(u), 1); u.dispose(); }
    }
    const want = wanted.stars && !this.busted ? RESPONSE[wanted.stars].boats : 0;
    if (!want || (this.boatTimer -= dt) > 0 || this.adrift < (p.onFoot ? 11 : 5) || !wet) return;
    if (this.boats.filter((u) => u.role === 'chase').length >= want) return;
    this.boatTimer = this.sail(p) ? 10 : 0.8;
  }
  private sail(p: Suspect) {
    const v = p.vel.length();
    const way = Math.sign(p.vel.z) || 1;
    // 玩家开得快：多半从前面迎上来
    const dir = v > 8 && this.rand() < 0.75 ? way : this.rand() < 0.5 ? 1 : -1;
    for (const k of [dir, -dir]) {
      const z = p.pos.z + k * (185 + this.rand() * 60);
      if (Math.abs(z) > RIVER_END - 30) continue;
      _d.set(riverX(z), 1, z);
      if (this.visible(_d) && _d.distanceTo(p.pos) < 230) continue;
      if (this.boats.some((u) => u.car.pos.distanceToSquared(_d) < 400)) continue;
      const slope = (riverX(z + 2) - riverX(z - 2)) / 4;
      const u = new PoliceBoat(this.physics, this.ids++, { x: _d.x, z, yaw: Math.atan2(-k * slope, -k) }, k === way && v > 8 ? 14 : 24);
      this.boats.push(u);
      if (this.boats.length === 1) this.on.marine?.();
      return true;
    }
    return false;
  }
  private drop(u: PoliceUnit) {
    this.squad.orphan(u);
    u.dispose();
    this.units.splice(this.units.indexOf(u), 1);
    for (const b of this.blocks) { const i = b.units.indexOf(u); if (i >= 0) b.units.splice(i, 1); }
  }

  /** 补一辆警车：在视线外、离玩家不远的路上出现 */
  private dispatch(p: Suspect, stars: number) {
    const want = RESPONSE[stars].units;
    const have = new Map<VariantId, number>();
    let total = 0;
    for (const u of this.units) if (u.role === 'chase') { have.set(u.variant, (have.get(u.variant) ?? 0) + 1); total++; }
    const size = Object.values(want).reduce((a, b) => a + b, 0);
    if (total >= size) return true;
    const variant = (Object.keys(want) as VariantId[]).filter((k) => (have.get(k) ?? 0) < want[k]!).sort((a, b) => want[b]! - (have.get(b) ?? 0) - want[a]! + (have.get(a) ?? 0))[0];
    if (!variant) return true;
    const target = _t.set(this.wanted.last.x, this.wanted.last.y, this.wanted.last.z);
    const v = p.vel.length();
    const fast = clamp01((v - 16) / 20);
    let best: { x: number; y: number; z: number; yaw: number; v: number } | null = null;
    let top = -Infinity;
    const express = this.scene.lane?.link.road?.kind === 'highway';
    const spots = this.graph.sample(target.x, target.z, 85, 235, 26, this.rand);
    // 高速上从后面追太慢，多半在前方远处并入，等玩家撞上来
    if (express && fast > 0.3 && this.wanted.state === 'chase' && this.rand() < 0.65) for (let i = 0; i < 5; i++) {
      const q = this.graph.ahead(this.scene.lane!, 200 + this.rand() * 70);
      if (q) spots.push({ x: q.link.x[idx(q)], y: q.link.y[idx(q)], z: q.link.z[idx(q)], yaw: q.link.yaw[idx(q)], link: q.link, s: q.s });
    }
    for (const q of spots) {
      const kind = q.link.road!.kind;
      if (kind === 'dirt') continue;
      _d.set(q.x, q.y, q.z);
      const d = _d.distanceTo(p.pos);
      if (d < 80 || (d < 190 && this.visible(_d))) continue;
      if (this.units.some((u) => u.car.pos.distanceToSquared(_d) < 144) || this.traffic.cars.some((c) => c.nowPos.distanceToSquared(_d) < 100)) continue;
      const dx = (p.pos.x - q.x) / d;
      const dz = (p.pos.z - q.z) / d;
      const toward = dx * Math.sin(q.yaw) + dz * Math.cos(q.yaw);
      const ahead = v > 3 ? -(dx * p.vel.x + dz * p.vel.z) / v : 0;
      const same = v > 3 ? (Math.sin(q.yaw) * p.vel.x + Math.cos(q.yaw) * p.vel.z) / v : 0;
      // 高速有中央护栏，派到对向车道等于没派
      const mine = this.scene.lane?.link;
      if (express && kind === 'highway' && (q.link.road === mine!.road ? q.link.dir !== mine!.dir : same < 0)) continue;
      let score = toward * (1 - fast * 0.6) - Math.abs(d - 130) * 0.006 - Math.abs(q.y - p.pos.y) * 0.03;
      // 玩家很快时从前方切入，不然永远追不上
      score += fast * (ahead * 1.2 + same * 0.9);
      if (kind === 'highway') score += express ? 1.4 : -1.2;
      if (kind === 'ramp') score -= 0.6;
      if (score > top) {
        top = score;
        const launch = same > 0.5 && (ahead > 0.2 || kind === 'highway') ? clamp(v * (ahead > 0.2 ? 0.65 : 1.05), 14, 48) : 16;
        best = { x: q.x, y: q.y, z: q.z, yaw: q.yaw, v: Math.min(launch, this.graph.speedAt(q.link, q.s) * 1.3 + 4) };
      }
    }
    if (!best) return false;
    const y = this.physics.groundY(best.x, best.y + 2.5, best.z) ?? best.y;
    this.units.push(new PoliceUnit(this.physics, variant, this.ids++, { ...best, y }, best.v));
    return true;
  }

  /** 路障后面站几个人守着 */
  private garrison(b: Blockade) {
    const { kind } = b.plan;
    if (kind === 'spikes') return;
    const spare = b.units.filter((u) => u.crew > 1);
    const room = RESPONSE[this.wanted.stars].foot - this.squad.active.length;
    for (let i = 0; i < Math.min(kind === 'fortress' ? 4 : 2, room, spare.length * 2); i++) {
      const u = spare[i % spare.length];
      if (u.crew < 2) continue;
      // 站在车后，朝着来车方向
      const side = i % 2 ? 1 : -1;
      const { x, z } = u.car.pos;
      const px = x + b.tx * 2 - b.tz * side * 1.4;
      const pz = z + b.tz * 2 + b.tx * side * 1.4;
      const y = this.physics.groundY(px, u.car.pos.y + 1.5, pz);
      if (y === null || Math.abs(y - u.car.pos.y) > 1) continue;
      u.crew--;
      this.squad.post(u.variant === 'swat' || u.variant === 'armor' ? 'swat' : 'patrol', px, y + 0.02, pz, Math.atan2(-b.tx, -b.tz), u);
    }
  }
  /** 换了颜色：只要没被当场看见，警察就认不出来 */
  repainted(p: Suspect) { this.swapped(p); return !this.known; }
  get watched() { return this.air.view || this.eyes || this.squad.officers.some((o) => o.view); }
  /** 警车挨了一枪 */
  shot(u: PoliceUnit | PoliceBoat, damage: number, p: Suspect) {
    const was = u.role;
    if (was === 'dead') return;
    u.hp -= damage;
    if (u.hp > 0) return;
    if (u instanceof PoliceBoat) u.kill(); else { u.role = 'dead'; u.siren = u.sees = false; }
    this.on.unitWrecked(u);
    if (this.wanted.stars && was !== 'empty') { this.wanted.stats.wrecked++; this.crime('wreckPolice', p); }
  }
  /** 警察中弹；返回是否被放倒 */
  wound(o: Officer, damage: number, dir: Vector3, p: Suspect) {
    if (o.dead) return false;
    const fell = o.hurt(damage, dir);
    this.squad.hear(o.pos.x, o.pos.z, 25);
    if (fell) { this.squad.loot(o); this.wanted.stats.downed++; }
    this.crime(fell ? 'downPolice' : 'hurtPolice', p, fell ? 1 : damage / 34);
    if (this.wanted.stars) this.armed = true;
    return fell;
  }

  /** 在玩家前方设卡。成功返回 true */
  blockade(p: Suspect, kind: BlockKind, near?: number) {
    const s = this.scene;
    const v = p.vel.length();
    if (this.blocks.filter((b) => !b.passed).length >= RESPONSE[this.wanted.stars].maxBlocks || !s.lane || s.lane.dist > 14) return false;
    const from = near ?? clamp(v * 6.5, 150, 330);
    const spot = findSpot(this.graph, s.lane, from, from + 140);
    if (!spot) return false;
    const l = spot.link;
    const at = l.s0 + ((l.s1 - l.s0) * spot.s) / l.length;
    const plan = planBlock(this.net, kind, l.road!, at, l.dir, this.rand);
    _d.set(plan.center.x, plan.center.y, plan.center.z);
    if (_d.distanceTo(p.pos) < 110 || (_d.distanceTo(p.pos) < 175 && this.visible(_d)) || this.blocks.some((b) => b.center.distanceTo(_d) < 160)) return false;
    this.traffic.clearAround(_d.x, _d.z, 34);
    const b = new Blockade(this.physics, plan);
    for (const c of plan.cars) {
      const y = this.physics.groundY(c.x, c.y + 2.5, c.z) ?? c.y;
      const u = new PoliceUnit(this.physics, c.variant, this.ids++, { ...c, y });
      u.role = 'hold';
      this.units.push(u);
      b.units.push(u);
    }
    this.blocks.push(b);
    this.garrison(b);
    const road = plan.road.name;
    const cue = ({ check: 'dCheck', spikes: 'uSpikes', wall: 'dWall', fortress: 'sWall' } as const)[kind];
    this.on.radio(caption(cue, road), cue);
    return true;
  }
}
const idx = (q: Spot) => clamp(Math.round(q.s / q.link.step), 0, q.link.x.length - 1);
const _d = new Vector3();
const _t = new Vector3();
function forward(c: TrafficCar): [number, number] { _t.set(0, 0, 1).applyQuaternion(c.nowRot); return [_t.x, _t.z]; }
