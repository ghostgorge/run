import { Color, Quaternion, Vector3 } from 'three';
import { yawQuat } from '../core/geo';
import { makeRng, pick } from '../core/math';
import type { Physics } from '../core/physics';
import type { VehicleSpec } from '../vehicle/specs';
import { type VariantId, VARIANTS } from '../vehicle/variants';
import type { ParkedSpot } from '../world/props';
import { type Body, carBody } from './carBody';
import type { Fleet, FleetItem } from './Fleet';

export interface Parked extends FleetItem { spec: VehicleSpec; body: Body; home: ParkedSpot; moved: boolean }
const MIX: VariantId[] = ['sedan', 'sedan', 'sedan', 'wagon', 'hatch', 'hatch', 'suv', 'suv', 'pickup', 'muscle', 'coupe', 'sport'];

/** 路边停放的车：真实刚体，可以被撞开 */
export class ParkedCars {
  readonly cars: Parked[] = [];
  private timer = 0;
  /** 被开走的车：玩家离开后在原位补一辆 */
  private readonly gone: Parked[] = [];

  constructor(private readonly physics: Physics, spots: ParkedSpot[]) {
    const r = makeRng(77);
    for (const s of spots) {
      const variant = pick(r, MIX);
      const spec = VARIANTS[variant];
      this.cars.push({
        variant, spec, dark: true, body: carBody(this.physics, spec, s), color: new Color(pick(r, spec.colors)), home: s, moved: false,
        pos: new Vector3(s.x, s.y, s.z), rot: new Quaternion().copy(yawQuat(s.yaw) as Quaternion),
      });
    }
  }

  update(dt: number, near: Vector3) {
    this.timer -= dt;
    for (const c of this.cars) {
      if (c.body.isSleeping() && !c.moved) continue;
      const t = c.body.translation();
      const q = c.body.rotation();
      c.pos.set(t.x, t.y, t.z);
      c.rot.set(q.x, q.y, q.z, q.w);
      c.moved = !c.body.isSleeping();
      // 被撞进河里
      if (t.y < -6) this.home(c);
    }
    if (this.timer > 0) return;
    this.timer = 0.4;
    for (const c of [...this.gone]) {
      if (Math.hypot(c.home.x - near.x, c.home.z - near.z) < 280) continue;
      this.gone.splice(this.gone.indexOf(c), 1);
      c.body = carBody(this.physics, c.spec, c.home);
      this.cars.push(c);
      this.home(c);
    }
    // 玩家走远后回到原位
    for (const c of this.cars) {
      if (c.pos.distanceToSquared(near) > 260 ** 2 && Math.hypot(c.pos.x - c.home.x, c.pos.z - c.home.z) > 0.6 && Math.hypot(c.home.x - near.x, c.home.z - near.z) > 260) this.home(c);
    }
  }
  /** 被玩家开走 */
  take(c: Parked) {
    this.physics.world.removeRigidBody(c.body);
    this.cars.splice(this.cars.indexOf(c), 1);
    this.gone.push(c);
  }
  /** 委托借走这个车位；returned 之后，等玩家走远了再补上 */
  borrow(c: Parked) { this.physics.world.removeRigidBody(c.body); this.cars.splice(this.cars.indexOf(c), 1); }
  returned(c: Parked) { this.gone.push(c); }
  draw(fleet: Fleet) { for (const c of this.cars) fleet.add(c); }

  private home(c: Parked) {
    const h = c.home;
    c.body.setTranslation({ x: h.x, y: h.y + 0.01, z: h.z }, false);
    c.body.setRotation(yawQuat(h.yaw), false);
    c.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
    c.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
    c.body.sleep();
    c.pos.set(h.x, h.y, h.z);
    c.rot.copy(yawQuat(h.yaw) as Quaternion);
    c.moved = false;
    // 换成一辆完好的
    if (c.dents) { if (c.dents.burnt) c.color.set(pick(Math.random, c.spec.colors)); c.dents = undefined; c.hp = undefined; }
  }
}
