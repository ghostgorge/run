import { Quaternion, Vector3 } from 'three';
import type { Obstacle } from '../ai/Driver';
import { yawQuat } from '../core/geo';
import { GROUPS, type Physics, RAPIER, STEP_DT } from '../core/physics';
import type { Body } from '../game/carBody';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';
import type { BlockPlan, Placed } from './layout';
import type { PoliceUnit } from './PoliceUnit';

export type GearType = 'cone' | 'barrier' | 'sign';
const GEAR: Record<GearType, { hx: number; hy: number; hz: number; mass: number }> = {
  cone: { hx: 0.2, hy: 0.35, hz: 0.2, mass: 4 }, barrier: { hx: 1.1, hy: 0.5, hz: 0.3, mass: 42 }, sign: { hx: 0.45, hy: 0.7, hz: 0.25, mass: 12 },
};
export interface Gear { type: GearType; body: Body; pos: Vector3; rot: Quaternion; hy: number }

/** 一处已经布置好的检查站、路障或地刺 */
export class Blockade {
  readonly units: PoliceUnit[] = [];
  readonly gear: Gear[] = [];
  readonly obstacles: Obstacle[] = [];
  readonly center: Vector3;
  passed = false;
  age = 0;
  /** 已经提示过玩家 */
  warned = false;
  private readonly tx: number;
  private readonly tz: number;

  constructor(private readonly physics: Physics, readonly plan: BlockPlan) {
    const c = plan.center;
    this.center = new Vector3(c.x, c.y, c.z);
    this.tx = Math.sin(c.yaw);
    this.tz = Math.cos(c.yaw);
    const put = (type: GearType, p: Placed) => {
      const g = GEAR[type];
      const y = physics.groundY(p.x, p.y + 2.5, p.z) ?? p.y;
      const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, y + g.hy + 0.01, p.z).setRotation(yawQuat(p.yaw)).setLinearDamping(0.2).setAngularDamping(0.6).setSleeping(true));
      physics.world.createCollider(RAPIER.ColliderDesc.cuboid(g.hx, g.hy, g.hz).setMass(g.mass).setFriction(0.6).setRestitution(0.2).setCollisionGroups(GROUPS.vehicle), body);
      this.gear.push({ type, body, hy: g.hy, pos: new Vector3(p.x, y + g.hy, p.z), rot: new Quaternion().copy(yawQuat(p.yaw) as Quaternion) });
      if (type !== 'sign') this.obstacles.push({ x: p.x, y, z: p.z, r: g.hx });
    };
    plan.cones.forEach((p) => put('cone', p));
    plan.barriers.forEach((p) => put('barrier', p));
    plan.signs.forEach((p) => put('sign', p));
    for (const p of plan.cars) this.obstacles.push({ x: p.x, y: p.y, z: p.z, r: 2.2 });
    for (const s of plan.strips) for (let u = -s.half + 0.6; u <= s.half; u += 1.6) this.obstacles.push({ x: s.x - Math.cos(s.yaw) * u, y: s.y, z: s.z + Math.sin(s.yaw) * u, r: 0.7 });
  }
  /** 玩家在路障坐标系里的位置：along 为正表示已经越过 */
  local(p: Vector3) {
    const dx = p.x - this.center.x;
    const dz = p.z - this.center.z;
    return { along: dx * this.tx + dz * this.tz, across: -dx * this.tz + dz * this.tx };
  }
  /** 车轮压过地刺：返回这一步扎破的轮胎数 */
  puncture(car: VehiclePhysics) {
    let n = 0;
    for (const s of this.plan.strips) {
      if (Math.abs(car.pos.x - s.x) + Math.abs(car.pos.z - s.z) > 30 || Math.abs(car.pos.y - s.y) > 2) continue;
      const tx = Math.sin(s.yaw);
      const tz = Math.cos(s.yaw);
      const swept = Math.abs(car.vel.x * tx + car.vel.z * tz) * STEP_DT * 0.5 + 0.28;
      car.wheels.forEach((w, i) => {
        if (!w.contact || w.flat) return;
        const dx = w.point.x - s.x;
        const dz = w.point.z - s.z;
        if (Math.abs(dx * tx + dz * tz) < swept && Math.abs(-dx * tz + dz * tx) < s.half + 0.1 && car.puncture(i)) n++;
      });
    }
    return n;
  }
  update() {
    for (const g of this.gear) {
      if (g.body.isSleeping()) continue;
      const t = g.body.translation();
      const q = g.body.rotation();
      g.pos.set(t.x, t.y, t.z);
      g.rot.set(q.x, q.y, q.z, q.w);
    }
  }
  dispose() { for (const g of this.gear) this.physics.world.removeRigidBody(g.body); this.gear.length = 0; }
}
