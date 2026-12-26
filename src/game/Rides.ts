import type { Color, Scene, Vector3 } from 'three';
import type { Physics } from '../core/physics';
import type { VehicleSpec } from '../vehicle/specs';
import type { VariantId } from '../vehicle/variants';
import { type DriveInput, VehiclePhysics } from '../vehicle/VehiclePhysics';
import { VehicleView } from '../vehicle/VehicleView';

/** 玩家开过的车 */
export interface Ride { car: VehiclePhysics; view: VehicleView; color: number; variant?: VariantId; /** 抢来的警车能开警灯 */ siren: boolean; /** 委托里要用的车：丢下了也不收走 */ keep?: boolean }
const PARKED: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };
const KEEP = 3;

/** 丢在路边的车：仍是真实物理，最多留三辆 */
export class Rides {
  readonly left: Ride[] = [];
  constructor(private readonly physics: Physics, private readonly scene: Scene) {}

  make(spec: VehicleSpec, color: number, variant?: VariantId, car = new VehiclePhysics(this.physics, spec)): Ride {
    const view = new VehicleView(car, color);
    this.scene.add(view.model.root);
    return { car, view, color, variant, siren: false };
  }
  leave(r: Ride) {
    r.siren = false;
    this.left.push(r);
    const spare = this.left.filter((q) => !q.keep);
    if (spare.length > KEEP) this.scrap(spare[0]);
  }
  take(r: Ride) { this.left.splice(this.left.indexOf(r), 1); return r; }
  drop(r: Ride) { this.scrap(r); }
  private scrap(r: Ride) { this.take(r); r.view.dispose(); r.car.dispose(); }
  clear() { while (this.left.length) this.scrap(this.left[0]); }
  pre() { for (const r of this.left) r.car.pre(PARKED); }
  post() { for (const r of this.left) r.car.post(); }
  update(alpha: number, dt: number, near: Vector3, visible: (p: Vector3) => boolean) {
    for (const r of [...this.left]) {
      if (!r.keep && r.car.pos.distanceTo(near) > 240 && !visible(r.car.pos)) { this.scrap(r); continue; }
      r.view.update(alpha, dt);
    }
  }
}
export const hex = (c: Color) => c.getHex();
export { PARKED };
