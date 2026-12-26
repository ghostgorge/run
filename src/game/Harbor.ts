import { type Object3D, type Scene, Vector3 } from 'three';
import type { Glows } from '../fx/Glows';
import type { Lights } from '../fx/Lights';
import { POLICE } from '../foot/outfits';
import type { PoliceBoat } from '../police/PoliceBoat';
import { VehicleView } from '../vehicle/VehicleView';
import { clamp, wrapAngle } from '../core/math';
import { GROUPS, type Physics, RAPIER, STEP_DT } from '../core/physics';
import { speedboat } from '../vehicle/boats';
import { type Berth, berths } from '../world/docks';
import { DOCKS } from '../world/layout';
import { PARKED, type Ride, type Rides } from './Rides';

const NEAR = 230;
const FAR = 300;
interface Slot { b: Berth; ride: Ride | null; color: number; /** 被开走了 */ gone: boolean }

/** 码头：停着的快艇走近了才真正存在；河上的渔船也在这里有了实体 */
export class Harbor {
  readonly slots: Slot[];
  private readonly patrol = new Map<PoliceBoat, VehicleView>();
  private readonly hulls: { mesh: Object3D; body: InstanceType<typeof RAPIER.RigidBody> }[] = [];

  constructor(physics: Physics, private readonly rides: Rides, private readonly scene: Scene, barges: readonly Object3D[] = []) {
    this.slots = DOCKS.flatMap((d, i) => berths(d, i)).map((b, i) => ({ b, ride: null, color: speedboat.colors[(i * 5 + (i >> 1)) % speedboat.colors.length], gone: false }));
    for (const mesh of barges) {
      const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
      for (const [x, y, z, hx, hy, hz] of [[0, 0.3, -1.6, 2.9, 1.1, 9.4], [0, 0.3, 9.4, 1.5, 1.1, 1.8], [0, 2.4, -6, 2, 1.6, 2.5]]) physics.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setFriction(0.2).setCollisionGroups(GROUPS.world), body);
      this.hulls.push({ mesh, body });
    }
  }
  get boats() { const out: Ride[] = []; for (const s of this.slots) if (s.ride) out.push(s.ride); return out; }
  slotOf(r: Ride) { return this.slots.find((s) => s.ride === r) ?? null; }
  /** 解缆开走 */
  take(r: Ride) { const s = this.slotOf(r)!; s.ride = null; s.gone = true; return r; }
  private spawn(s: Slot) {
    const r = this.rides.make(speedboat, s.color);
    r.car.place(s.b.x, s.b.y, s.b.z, s.b.yaw);
    if (r.view.model.rider) r.view.model.rider.visible = false;
    r.view.driven = false;
    s.ride = r;
    s.gone = false;
    return r;
  }
  /** 立刻备好某个码头的船（任务用）；第一条已经被开走就再摆一条 */
  ready(dock: number) { const list = this.slots.filter((q) => q.b.dock === dock); const s = list.find((q) => q.ride && !q.ride.car.damage.dead) ?? list[0]; return s.ride ?? this.spawn(s); }
  private drop(s: Slot) { s.ride?.view.dispose(); s.ride?.car.dispose(); s.ride = null; }
  clear() { for (const s of this.slots) { this.drop(s); s.gone = false; } }

  pre() {
    for (const { mesh, body } of this.hulls) { body.setNextKinematicTranslation(mesh.position); body.setNextKinematicRotation(mesh.quaternion); }
    for (const { ride, b } of this.slots) {
      if (!ride) continue;
      const { car } = ride;
      car.pre(PARKED);
      if (car.damage.dead) continue;
      // 缆绳：拉回泊位，船头摆正
      const m = car.spec.mass * STEP_DT;
      const pull = (d: number, v: number) => clamp(d * 5 - v * 3.2, -9, 9) * m;
      car.push(_v(pull(b.x - car.pos.x, car.vel.x), 0, pull(b.z - car.pos.z, car.vel.z)), car.pos);
      car.twist(car.up, (wrapAngle(b.yaw - Math.atan2(car.fwd.x, car.fwd.z)) * 6 - car.ang.y * 4) * car.inertia.y * STEP_DT);
    }
  }
  post() { for (const { ride } of this.slots) ride?.car.post(); }
  update(alpha: number, dt: number, near: Vector3, visible: (p: Vector3) => boolean) {
    for (const s of this.slots) {
      const d = Math.hypot(s.b.x - near.x, s.b.z - near.z);
      if (!s.ride) { if (d < NEAR && (!s.gone || (d > 90 && !visible(_at.set(s.b.x, 1, s.b.z))))) this.spawn(s); else if (d > FAR) s.gone = false; continue; }
      if (d > FAR || (s.ride.car.damage.dead && s.ride.car.pos.y < -4)) { const dead = s.ride.car.damage.dead; this.drop(s); s.gone = dead; continue; }
      s.ride.view.near = d < 40;
      s.ride.view.update(alpha, dt);
    }
  }
  /** 巡逻艇的船身、驾驶员和警灯 */
  police(boats: readonly PoliceBoat[], alpha: number, dt: number, time: number, near: Vector3, glows: Glows, lights: Lights) {
    for (const [b, v] of this.patrol) if (!boats.includes(b)) { v.dispose(); this.patrol.delete(b); }
    for (const b of boats) {
      let v = this.patrol.get(b);
      if (!v) { v = new VehicleView(b.car, b.car.spec.colors[0], POLICE.patrol[b.id % POLICE.patrol.length]); this.scene.add(v.model.root); this.patrol.set(b, v); }
      const d = b.car.pos.distanceTo(near);
      v.near = d < 60;
      v.update(alpha, dt);
      v.flash(time + b.id * 0.37, b.siren, glows, lights);
      if (d < 160) v.beams(glows, lights, near);
    }
  }
}
const _p = new Vector3(); const _at = new Vector3();
const _v = (x: number, y: number, z: number) => _p.set(x, y, z);
