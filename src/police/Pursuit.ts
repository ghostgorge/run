import { Vector3 } from 'three';
import type { Obstacle } from '../ai/Driver';
import type { LaneGraph, Spot } from '../ai/LaneGraph';
import { clamp, clamp01, makeRng, pick, type Rng } from '../core/math';
import { type Physics, STEP_DT } from '../core/physics';
import type { Parked } from '../game/ParkedCars';
import type { TrafficCar, Traffic } from '../traffic/Traffic';
import type { VariantId } from '../vehicle/variants';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';
import type { RoadNetwork } from '../world/network';
import { Blockade } from './Blockade';
import { findSpot, planBlock } from './layout';
import { clear, PoliceUnit, type Scene } from './PoliceUnit';
import { type BlockKind, RESPONSE } from './response';
import { Trail } from './Trail';
import { type Crime, Wanted } from './Wanted';

export interface PursuitEvents {
  /** 警用电台字幕 */
  radio(text: string): void;
  stars(now: number, before: number): void;
  lost(): void;
  spotted(): void;
  escaped(stats: Wanted['stats']): void;
  busted(stats: Wanted['stats']): void;
  /** 玩家轮胎被扎破 */
  popped(n: number): void;
  unitHit(u: PoliceUnit, strength: number): void;
  unitWrecked(u: PoliceUnit): void;
  block(kind: BlockKind): void;
}
export const BLOCK_NAME: Record<BlockKind, string> = { check: '检查站', spikes: '地刺', wall: '路障', fortress: '封锁线' };
const DIRS = ['南', '东南', '东', '东北', '北', '西北', '西', '西南'];
export const heading = (x: number, z: number) => DIRS[Math.round((((Math.atan2(x, z) / Math.PI) * 4) + 8)) % 8];
/** 围住多久算被捕 */
const ARREST = 3.2;

/** 警方总调度：派车、设卡、搜索、抓捕 */
export class Pursuit {
  readonly wanted = new Wanted();
  readonly units: PoliceUnit[] = [];
  readonly blocks: Blockade[] = [];
  readonly trail = new Trail();
  readonly rand: Rng;
  /** 被围住的进度 0..1 */
  arrest = 0;
  seen = false;
  /** 玩家的车怎么称呼，用于电台 */
  suspect = '一辆车';
  /** 测试时可关掉设卡 */
  allowBlocks = true;
  private readonly scene: Scene;
  private ids = 0;
  private spawnTimer = 0;
  private blockTimer = 0;
  private slow = 0;
  private radioTimer = 8;
  private watch = 0;
  private road = '';
  private busted = false;
  private readonly at = new Vector3();

  constructor(
    readonly physics: Physics, readonly graph: LaneGraph, readonly net: RoadNetwork, readonly traffic: Traffic, private readonly parked: Parked[],
    private readonly on: PursuitEvents, private readonly visible: (p: Vector3) => boolean, seed = Date.now() & 0xffff,
  ) {
    this.rand = makeRng(seed);
    this.scene = { physics, graph, player: null as unknown as VehiclePhysics, wanted: this.wanted, trail: this.trail, resp: RESPONSE[0], spots: [], lane: null, obstacles: [], rand: this.rand };
    const w = this.wanted;
    w.onStars = (now, before) => {
      if (now > before) {
        if (!before) { this.spawnTimer = 1.2; this.trail.clear(); this.blockTimer = 9; this.convert(); }
        else this.spawnTimer = Math.min(this.spawnTimer, 1.5);
        this.blockTimer = Math.min(this.blockTimer || 99, RESPONSE[now].blocks ? 8 : 99);
      }
      on.stars(now, before);
    };
    w.onLost = () => { on.lost(); on.radio('指挥中心：目标丢失，各单位在最后目击点周围展开搜索。'); };
    w.onSpotted = () => { this.trail.clear(); on.spotted(); on.radio(`巡逻单位：发现目标，正在${this.road ? this.road : '野外'}，继续追。`); };
    w.onClear = () => { on.escaped({ ...w.stats }); this.dismiss(); on.radio('指挥中心：搜索结束，各单位恢复巡逻。'); };
  }

  /** 是否有警察看着玩家（巡逻车也算） */
  private witnessed(p: VehiclePhysics) {
    if (this.units.some((u) => u.sees)) return true;
    return this.traffic.cars.some((c) => c.variant === 'patrol' && c.mode === 'drive' && this.patrolSees(c, p, 85));
  }
  private patrolSees(c: TrafficCar, p: VehiclePhysics, range: number) {
    const a = c.nowPos;
    return a.distanceTo(p.pos) < range && clear(this.physics, a.x, a.y + 1.3, a.z, p.pos.x, p.pos.y + 0.9, p.pos.z);
  }
  crime(kind: Crime, p: VehiclePhysics, scale = 1) { if (!this.busted) this.wanted.crime(kind, p.pos, this.witnessed(p), scale); }
  /** 开局直接带星 */
  begin(stars: number, p: VehiclePhysics) {
    this.reset();
    if (!stars) return;
    this.scene.player = p;
    this.wanted.force(stars, p.pos);
    this.spawnTimer = 0.4;
  }
  reset() {
    this.wanted.clear();
    while (this.units.length) this.units.pop()!.dispose();
    for (const b of this.blocks) b.dispose();
    this.blocks.length = 0;
    this.trail.clear();
    this.arrest = 0;
    this.busted = false;
    this.traffic.obstacles = [];
  }
  private dismiss() {
    for (const u of this.units) if (u.role !== 'dead') { u.role = 'leave'; u.siren = false; u.driver.follow(null); }
    this.arrest = 0;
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
  pre(player: VehiclePhysics) {
    const s = this.scene;
    s.player = player;
    s.resp = RESPONSE[this.wanted.stars];
    if (--this.slow <= 0) { this.slow = 6; this.sense(player); }
    for (const u of this.units) u.drive(s);
    for (const b of this.blocks) {
      const n = b.puncture(player);
      if (n) this.on.popped(n);
    }
  }
  /** 约 10 次每秒：视野、星级、排位、障碍物 */
  private sense(p: VehiclePhysics) {
    const dt = 6 * STEP_DT;
    const { wanted, scene } = this;
    // 位置突变（复位、传送）时，上一刻的目击作废
    if (this.at.distanceTo(p.pos) > 60) for (const u of this.units) u.sees = false;
    this.at.copy(p.pos);
    this.seen = this.units.some((u) => u.sees);
    wanted.update(dt, this.seen, p.pos, p.vel.length());
    if (wanted.state === 'chase') {
      if (p.grounded) this.trail.push(p.pos);
      const yaw = p.vel.length() > 3 ? Math.atan2(p.vel.x, p.vel.z) : Math.atan2(p.fwd.x, p.fwd.z);
      const all: Spot[] = [];
      const lane = this.graph.locate(p.pos.x, p.pos.z, p.pos.y, yaw, all);
      if (lane) { scene.lane = lane; scene.spots = all; this.road = lane.link.road!.name; }
    }
    // 离得近的排前面
    this.units.filter((u) => u.role === 'chase').sort((a, b) => a.dist - b.dist).forEach((u, i) => { u.rank = i; });
    const o: Obstacle[] = (scene.obstacles = []);
    const near = (q: Vector3) => Math.abs(q.x - p.pos.x) < 260 && Math.abs(q.z - p.pos.z) < 260;
    for (const c of this.parked) if (near(c.pos)) o.push({ x: c.pos.x, y: c.pos.y, z: c.pos.z, r: 1.1 });
    for (const c of this.traffic.cars) { const [fx, fz] = forward(c); o.push({ x: c.nowPos.x, y: c.nowPos.y, z: c.nowPos.z, r: 1.2, vx: fx * c.v, vz: fz * c.v }); }
    for (const u of this.units) o.push({ x: u.car.pos.x, y: u.car.pos.y, z: u.car.pos.z, r: 1, vx: u.car.vel.x, vz: u.car.vel.z });
    this.traffic.obstacles = this.blocks.flatMap((b) => b.obstacles);
    o.push(...this.traffic.obstacles.filter((q) => q.r < 2));
    if (!wanted.stars) this.patrolWatch(p, dt);
    this.arresting(p, dt);
    for (const b of this.blocks) this.guard(b, p, dt);
  }
  /** 巡逻车抓超速 */
  private patrolWatch(p: VehiclePhysics, dt: number) {
    if ((this.watch -= dt) > 0) return;
    this.watch = 0.5;
    const v = p.vel.length();
    if (v < 24) return;
    const road = this.net.nearest(p.pos.x, p.pos.z, 20, p.pos.y)?.road;
    if (v < ((road?.spec.speed ?? 60) / 3.6) * 1.35) return;
    if (this.traffic.cars.some((c) => c.variant === 'patrol' && c.mode === 'drive' && this.patrolSees(c, p, 48))) this.wanted.crime('speeding', p.pos, true, 0.4);
  }
  private arresting(p: VehiclePhysics, dt: number) {
    if (!this.wanted.stars || this.busted) { this.arrest = 0; return; }
    const v = p.vel.length();
    // 停下来，或者没踩油门、被警车贴着慢慢挪，都算被控制住
    const held = v < 2.2 || (v < 7 && p.throttle < 0.1);
    const close = this.units.filter((u) => u.active && u.dist < 8.5 && u.car.vel.distanceTo(p.vel) < 6).length;
    if (held && close) this.arrest += (dt / ARREST) * (close > 2 ? 1.4 : close > 1 ? 1.15 : 0.8);
    else this.arrest -= dt / (v > 5 ? 0.6 : 1.6);
    this.arrest = clamp01(this.arrest);
    if (this.arrest >= 1) { this.busted = true; this.on.busted({ ...this.wanted.stats }); }
  }
  get isBusted() { return this.busted; }

  /** 路障状态：提示、越过后追击 */
  private guard(b: Blockade, p: VehiclePhysics, dt: number) {
    b.age += dt;
    const { along, across } = b.local(p.pos);
    const d = b.center.distanceTo(p.pos);
    if (!b.warned && d < 240) { b.warned = true; this.on.block(b.plan.kind); }
    if (!b.passed && along > 7 && along < 60 && Math.abs(across) < 45) {
      b.passed = true;
      if (b.plan.kind !== 'spikes' && Math.abs(across) < b.plan.road.spec.width / 2 + 7) this.crime('runBlock', p);
    }
    if (b.passed) for (const u of b.units) {
      if (u.role !== 'hold') continue;
      u.holdTime += dt;
      if (u.holdTime > 0.8 + (u.id % 4) * 0.6) { u.role = 'chase'; u.age = 0; }
    }
  }

  post(player: VehiclePhysics) {
    for (const u of [...this.units]) {
      const alive = u.role !== 'dead';
      const hit = u.post();
      if (!alive) continue;
      if (hit > 2) {
        this.on.unitHit(u, hit);
        // 谁冲向谁：主动撞上去的才算袭警
        _d.copy(u.car.pos).sub(player.pos);
        const d = _d.length();
        if (d < 8 && u.blame <= 0) {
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
  update(dt: number, player: VehiclePhysics) {
    this.scene.player = player;
    const { wanted } = this;
    this.traffic.patrols = wanted.stars ? 0 : 2;
    for (const u of [...this.units]) {
      const d = u.car.pos.distanceTo(player.pos);
      const shown = this.visible(u.car.pos);
      // 玩家开得快、这辆越落越远：收回，让前面的单位接手
      const gain = d > 1 ? _d.copy(player.pos).sub(u.car.pos).dot(_t.copy(u.car.vel).sub(player.vel)) / d : 0;
      const behind = wanted.state === 'chase' && d > 120 && gain < -7;
      const lost = u.role === 'chase' && !shown && (d > 270 || behind || (d > 60 && u.driver.jams > 2));
      u.far = lost ? u.far + dt : 0;
      if (u.far > (behind ? 2 : 4) || d > 620 || (!shown && ((u.role === 'dead' && d > 70 && u.age > 4) || (u.role === 'leave' && d > 80))) || (u.role === 'hold' && !wanted.stars && !shown)) this.drop(u);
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
    if (!wanted.stars || this.busted) return;
    const resp = RESPONSE[wanted.stars];
    if ((this.spawnTimer -= dt) <= 0) this.spawnTimer = this.dispatch(player, wanted.stars) ? resp.interval * (this.units.length < 2 ? 0.5 : 1) : 0.4;
    if (this.allowBlocks && resp.blocks && wanted.state === 'chase' && player.vel.length() > 9 && (this.blockTimer -= dt) <= 0) {
      this.blockTimer = this.blockade(player, pick(this.rand, resp.kinds)) ? resp.blocks * (0.8 + this.rand() * 0.5) : 0.8;
    }
    if ((this.radioTimer -= dt) <= 0) {
      this.radioTimer = 13 + this.rand() * 7;
      if (wanted.state === 'chase' && this.seen && player.vel.length() > 6) this.on.radio(`指挥中心：${this.suspect}${this.road ? `沿${this.road}` : ''}向${heading(player.vel.x, player.vel.z)}逃窜。`);
    }
  }
  private drop(u: PoliceUnit) {
    u.dispose();
    this.units.splice(this.units.indexOf(u), 1);
    for (const b of this.blocks) { const i = b.units.indexOf(u); if (i >= 0) b.units.splice(i, 1); }
  }

  /** 补一辆警车：在视线外、离玩家不远的路上出现 */
  private dispatch(p: VehiclePhysics, stars: number) {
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

  /** 在玩家前方设卡。成功返回 true */
  blockade(p: VehiclePhysics, kind: BlockKind, near?: number) {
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
    const road = plan.road.name;
    this.on.radio({
      check: `指挥中心：${road}设检查站，拦下${this.suspect}。`, spikes: `机动单位：${road}已铺好地刺，把他往这边赶。`,
      wall: `指挥中心：${road}路障就位，不要放过去。`, fortress: `特警指挥：${road}全线封锁，装甲车顶住。`,
    }[kind]);
    return true;
  }
}
const idx = (q: Spot) => clamp(Math.round(q.s / q.link.step), 0, q.link.x.length - 1);
const _d = new Vector3();
const _t = new Vector3();
function forward(c: TrafficCar): [number, number] { _t.set(0, 0, 1).applyQuaternion(c.nowRot); return [_t.x, _t.z]; }
