import type { Physics } from '../core/physics';
import { clamp, wrapAngle } from '../core/math';
import { type Stance, stance } from '../foot/animate';
import type { Outfit } from '../foot/figure';
import { type CarBox, Walker } from '../foot/Walker';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';

export interface Actor { walker: Walker; outfit: Outfit; stance: Stance }
interface Member extends Actor { mode: 'wait' | 'board' | 'in' | 'leave'; time: number; to: { x: number; z: number } | null }

/** 接应的那几个人：从门口跑出来上车，到了地方再下车走人 */
export class Crew {
  readonly list: Member[] = [];
  /** 有人刚坐进来或刚下车 */
  onDoor: (() => void) | null = null;
  private car: VehiclePhysics | null = null;
  constructor(private readonly physics: Physics) {}

  add(x: number, y: number, z: number, yaw: number, outfit: Outfit) { this.list.push({ walker: new Walker(this.physics, x, y, z, yaw), outfit, stance: stance(), mode: 'wait', time: 0, to: null }); }
  /** 一个接一个推门出来 */
  /** 都坐在车里 */
  get aboard() { return this.list.length > 0 && this.list.every((m) => m.mode === 'in'); }
  get out() { return this.list.filter((m) => m.mode === 'board').length; }
  board(car: VehiclePhysics) { this.car = car; this.list.forEach((m, i) => { if (m.mode === 'wait') { m.mode = 'board'; m.time = -0.9 - i * 0.75; } }); }
  /** 换车：从原来的车里出来，跑向新的车 */
  shift(from: VehiclePhysics, to: VehiclePhysics) { this.alight(from, to.pos); this.car = to; for (const m of this.list) { m.mode = 'board'; m.time = 0; } }
  leave(car: VehiclePhysics, to: { x: number; z: number }) { this.alight(car, to); for (const m of this.list) { m.mode = 'leave'; m.time = 0; m.to = to; } }
  private alight(car: VehiclePhysics, to: { x: number; z: number }) {
    this.list.forEach((m, i) => {
      if (m.mode !== 'in') return;
      const p = door(car, i, to);
      const y = this.physics.groundY(p.x, car.pos.y + 1.6, p.z) ?? car.pos.y;
      m.walker.place(p.x, y + 0.02, p.z, Math.atan2(to.x - p.x, to.z - p.z));
    });
    this.onDoor?.();
  }
  clear() { for (const m of this.list) m.walker.dispose(); this.list.length = 0; this.car = null; }

  step(dt: number, boxes: readonly CarBox[]) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const m = this.list[i]; const w = m.walker;
      if (m.mode === 'in') continue;
      m.time += dt;
      if (m.time < 0) continue;
      w.shove(boxes);
      if (m.mode === 'wait' || w.down > 0) { w.step(0, 0); continue; }
      let to = m.to; let pace = 3;
      if (m.mode === 'board' && this.car) {
        const { car } = this;
        to = door(car, i, w.pos); pace = 4.8;
        const d = Math.hypot(car.pos.x - w.pos.x, car.pos.z - w.pos.z);
        const slow = car.vel.length() < 2.4;
        if (slow && (Math.hypot(to.x - w.pos.x, to.z - w.pos.z) < 0.75 || (m.time > 9 && d < 16) || (d < car.spec.length * 0.62 && m.time > 2.2))) { m.mode = 'in'; w.place(0, -60 - i * 3, 0, 0); this.onDoor?.(); continue; }
      }
      if (!to) { w.step(0, 0); continue; }
      const dx = to.x - w.pos.x; const dz = to.z - w.pos.z; const l = Math.hypot(dx, dz);
      if (m.mode === 'leave' && (l < 0.9 || m.time > 11)) { w.dispose(); this.list.splice(i, 1); continue; }
      const yaw = Math.atan2(dx, dz);
      w.turn(yaw, 11);
      const k = Math.max(0, Math.cos(wrapAngle(yaw - w.yaw))) * clamp(l / 0.8, 0.35, 1);
      w.step(Math.sin(w.yaw) * pace * k, Math.cos(w.yaw) * pace * k, 18);
    }
  }
  get seen(): Actor[] { return this.list.filter((m) => m.mode !== 'in' && m.time >= 0); }
}
export function pose(a: Actor) { const w = a.walker; return Object.assign(a.stance, { vx: w.vel.x, vz: w.vel.z, vy: w.vel.y, crouch: w.crouch, grounded: w.grounded || w.airTime < 0.08, swimming: w.swimming, down: w.down, out: w.out }); }

/** 离人近的那一侧的车门边 */
function door(car: VehiclePhysics, i: number, near: { x: number; z: number }) {
  const { pos, left, fwd, spec } = car;
  const s = Math.sign((near.x - pos.x) * left.x + (near.z - pos.z) * left.z) || 1;
  const a = s * (spec.width / 2 + 0.5); const b = [0.35, -0.75, -0.2, -1.1][i % 4];
  return { x: pos.x + left.x * a + fwd.x * b, z: pos.z + left.z * a + fwd.z * b };
}
