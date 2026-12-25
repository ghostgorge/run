import { Vector3 } from 'three';
import { clamp, makeRng, pick, wrapAngle } from '../core/math';
import type { Physics } from '../core/physics';
import type { Road, RoadNetwork } from '../world/network';
import { type Stance, stance } from './animate';
import type { Outfit } from './figure';
import { CIVIL } from './outfits';
import { type CarBox, Walker } from './Walker';

export interface Civilian {
  walker: Walker;
  outfit: Outfit;
  stance: Stance;
  mode: 'walk' | 'flee' | 'cower';
  road: Road | null;
  s: number;
  side: 1 | -1;
  dir: 1 | -1;
  pace: number;
  /** 离人行道中线多远 */
  lane: number;
  timer: number;
  stuck: number;
  fromX: number; fromZ: number;
  hits: number;
}

/** 路人：沿人行道走，听到枪声或看见车冲过来就跑 */
export class Crowd {
  readonly list: Civilian[] = [];
  target = 10;
  private readonly rand = makeRng(4711);
  private spawnTimer = 0;
  constructor(private readonly physics: Physics, private readonly net: RoadNetwork, private readonly onHit: (c: Civilian, speed: number, car: CarBox) => void) {}

  private add(x: number, y: number, z: number, yaw: number): Civilian {
    const c: Civilian = {
      walker: new Walker(this.physics, x, y, z, yaw), outfit: pick(this.rand, CIVIL), stance: stance(), mode: 'walk', road: null, s: 0, side: 1, dir: 1, pace: 1.15 + this.rand() * 0.5, lane: (this.rand() - 0.5) * 0.9, timer: 0, stuck: 0, fromX: x, fromZ: z, hits: 0,
    };
    this.list.push(c);
    return c;
  }
  remove(c: Civilian) { c.walker.dispose(); this.list.splice(this.list.indexOf(c), 1); }
  clear() { while (this.list.length) this.remove(this.list[0]); }

  /** 人行道上的一点 */
  private spot(road: Road, s: number, side: number, lane: number) {
    const p = this.net.sampleAt(road, s);
    const o = side * (road.spec.width / 2 + (road.spec.sidewalk || 2.4) * 0.55 + lane);
    return { x: p.x - p.tz * o, y: p.y + 0.15, z: p.z + p.tx * o, tx: p.tx, tz: p.tz };
  }
  /** 每帧：在附近人行道补人，收走走远的 */
  update(dt: number, near: Vector3, vel: Vector3, visible: (p: Vector3) => boolean) {
    for (const c of [...this.list]) {
      const d = c.walker.pos.distanceTo(near);
      if (d > 130 || (d > 60 && !visible(c.walker.pos) && (d > 95 || c.mode !== 'walk'))) this.remove(c);
    }
    if ((this.spawnTimer -= dt) > 0) return;
    this.spawnTimer = 0.18;
    if (this.list.length >= this.target) return;
    const v = Math.hypot(vel.x, vel.z);
    const a = this.rand() * Math.PI * 2;
    // 开得快时只在前方补人
    const r = 34 + this.rand() * 62;
    const x = near.x + (v > 8 ? (vel.x / v) * 75 + Math.sin(a) * 28 : Math.sin(a) * r);
    const z = near.z + (v > 8 ? (vel.z / v) * 75 + Math.cos(a) * 28 : Math.cos(a) * r);
    const h = this.net.nearest(x, z, 24, near.y);
    if (!h || !(h.road.spec.sidewalk || h.road.kind === 'village') || h.s < 12 || h.s > h.road.length - 12) return;
    const side = this.rand() < 0.5 ? 1 : -1;
    const lane = (this.rand() - 0.5) * 0.9;
    const p = this.spot(h.road, h.s, side, lane);
    _p.set(p.x, p.y, p.z);
    const d = _p.distanceTo(near);
    if (d < 22 || d > 120 || (d < 80 && visible(_p)) || this.list.some((c) => c.walker.pos.distanceTo(_p) < 3)) return;
    const y = this.physics.groundY(p.x, p.y + 1.2, p.z);
    if (y === null || Math.abs(y - p.y) > 0.7 || this.physics.between(p.x, p.y + 1, p.z, p.x + 0.5, p.y + 1, p.z + 0.5) !== null) return;
    const dir = this.rand() < 0.5 ? 1 : -1;
    const c = this.add(p.x, y + 0.02, p.z, Math.atan2(p.tx * dir, p.tz * dir));
    Object.assign(c, { road: h.road, s: h.s, side, dir, lane });
  }
  /** 从车里被拉下来的司机 */
  eject(x: number, y: number, z: number, yaw: number, vx: number, vz: number) {
    const c = this.add(x, y, z, yaw);
    c.walker.knock(vx, 1.2, vz, 1.5);
    this.scare(c, x - vx, z - vz, 14);
    return c;
  }
  private scare(c: Civilian, x: number, z: number, seconds: number) { c.mode = 'flee'; c.fromX = x; c.fromZ = z; c.timer = Math.max(c.timer, seconds + this.rand() * 4); }
  /** 枪声、撞车 */
  panic(x: number, z: number, r: number) {
    for (const c of this.list) {
      const d = Math.hypot(c.walker.pos.x - x, c.walker.pos.z - z);
      if (d > r) continue;
      // 离得很近的人吓得蹲下
      if (c.mode === 'walk' && d < 14 && this.rand() < 0.3) { c.mode = 'cower'; c.timer = 5 + this.rand() * 4; } else if (c.mode !== 'cower') this.scare(c, x, z, 9);
    }
  }
  /** 中弹：倒下，过一会儿爬起来逃走 */
  drop(c: Civilian, dir: Vector3) { c.walker.knock(dir.x * 2, 0.4, dir.z * 2, 5 + this.rand() * 3); this.scare(c, c.walker.pos.x - dir.x * 5, c.walker.pos.z - dir.z * 5, 16); }

  step(cars: readonly CarBox[]) {
    for (const c of this.list) {
      const w = c.walker;
      this.act(c, cars);
      const hit = w.shove(cars);
      if (hit && hit.speed > 3.2 && w.down < 0.3) {
        w.knock(hit.nx * hit.speed * 0.8, Math.min(5, 1 + hit.speed * 0.17), hit.nz * hit.speed * 0.8, 3 + this.rand() * 2.5);
        this.scare(c, hit.car.x, hit.car.z, 14);
        this.onHit(c, hit.speed, hit.car);
      }
    }
  }
  private act(c: Civilian, cars: readonly CarBox[]) {
    const w = c.walker;
    const { pos } = w;
    if (w.down > 0) { w.step(0, 0); return; }
    if (c.mode !== 'cower') {
      // 有车冲过来：往旁边跳
      for (const q of cars) {
        const v = Math.hypot(q.vx, q.vz);
        if (v < 7) continue;
        const dx = pos.x - q.x;
        const dz = pos.z - q.z;
        const ahead = (dx * q.vx + dz * q.vz) / v;
        const off = (dx * q.vz - dz * q.vx) / v;
        if (ahead < 0 || ahead > 4 + v * 0.9 || Math.abs(off) > q.hw + 1.1 || Math.abs(q.y - pos.y) > 2) continue;
        const s = Math.sign(off) || 1;
        w.step((s * q.vz / v) * 5.6, (-s * q.vx / v) * 5.6, 40);
        if (c.mode === 'walk') this.scare(c, q.x, q.z, 3);
        return;
      }
    }
    w.wantCrouch = c.mode === 'cower';
    if (c.mode !== 'walk' && (c.timer -= 1 / 60) <= 0) {
      if (c.mode === 'cower') this.scare(c, pos.x + Math.sin(w.yaw), pos.z + Math.cos(w.yaw), 6);
      else {
        const h = this.net.nearest(pos.x, pos.z, 30, pos.y);
        if (h) { c.mode = 'walk'; c.road = h.road; c.s = h.s; const p = this.net.sampleAt(h.road, h.s); c.side = -(pos.x - p.x) * p.tz + (pos.z - p.z) * p.tx >= 0 ? 1 : -1; } else c.timer = 4;
      }
    }
    if (c.mode === 'cower') { w.step(0, 0); return; }
    let yaw = w.yaw;
    let speed = c.pace;
    if (c.mode === 'flee') {
      yaw = Math.atan2(pos.x - c.fromX, pos.z - c.fromZ) + Math.sin(c.lane * 40) * 0.5 + c.stuck * 1.3;
      speed = 5.2;
    } else if (c.road) {
      c.s = clamp(c.s + c.dir * w.speed * (1 / 60), 0, c.road.length);
      if (c.s < 9 || c.s > c.road.length - 9) c.dir = c.s < 9 ? 1 : -1;
      const q = this.spot(c.road, clamp(c.s + c.dir * 2.4, 0, c.road.length), c.side, c.lane);
      // 落后太多：重新对齐到最近的位置
      if (Math.hypot(q.x - pos.x, q.z - pos.z) > 9) { const h = this.net.nearest(pos.x, pos.z, 30, pos.y); if (h) { c.road = h.road; c.s = h.s; } }
      yaw = Math.atan2(q.x - pos.x, q.z - pos.z);
      if (c.stuck) yaw += c.stuck * 1.2;
    }
    if (!w.swimming && w.grounded && w.speed < speed * 0.25) { if ((c.hits += 1) > 50) { c.hits = 0; if (c.stuck && c.mode === 'walk' && this.rand() < 0.5) c.dir = -c.dir as 1 | -1; c.stuck = c.stuck ? 0 : this.rand() < 0.5 ? 1 : -1; } } else if (c.stuck && (c.hits += 1) > 90) { c.stuck = 0; c.hits = 0; }
    w.turn(yaw, c.mode === 'flee' ? 9 : 5);
    const k = Math.max(0, Math.cos(wrapAngle(yaw - w.yaw)));
    w.step(Math.sin(w.yaw) * speed * k, Math.cos(w.yaw) * speed * k, 14);
  }
  pose(c: Civilian) {
    const w = c.walker;
    return Object.assign(c.stance, { vx: w.vel.x, vz: w.vel.z, vy: w.vel.y, crouch: w.crouch, grounded: w.grounded || w.airTime < 0.08, swimming: w.swimming, down: w.down, out: w.out, surrender: c.mode === 'cower' ? 1 : 0 });
  }
}
const _p = new Vector3();
