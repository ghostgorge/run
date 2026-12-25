import { yawQuat } from '../core/geo';
import { GROUPS, type Physics, RAPIER } from '../core/physics';
import type { VehicleSpec } from '../vehicle/specs';

export type Body = InstanceType<typeof RAPIER.RigidBody>;

/** 简化的车身刚体（没有悬挂）：停放车和车流使用 */
export function carBody(physics: Physics, spec: VehicleSpec, p: { x: number; y: number; z: number; yaw: number }, kinematic = false): Body {
  const d = kinematic ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.dynamic().setSleeping(true);
  const body = physics.world.createRigidBody(d.setTranslation(p.x, p.y + 0.01, p.z).setRotation(yawQuat(p.yaw)).setLinearDamping(0.25).setAngularDamping(0.7));
  const box = (hx: number, hy: number, hz: number, y: number, z: number, mass: number) => physics.world.createCollider(
    RAPIER.ColliderDesc.roundCuboid(hx - 0.1, hy - 0.1, hz - 0.1, 0.1).setTranslation(0, y, z).setMass(mass).setFriction(0.55).setRestitution(0.1).setCollisionGroups(GROUPS.vehicle), body);
  const h = spec.height;
  box(spec.width / 2, h * 0.29, spec.length / 2, h * 0.29, 0, spec.mass * 0.86);
  box(spec.width * 0.39, h * 0.24, spec.length * 0.22, h * 0.76, -spec.length * 0.04, spec.mass * 0.14);
  return body;
}

export interface Box2 { x: number; z: number; yaw: number; hw: number; hl: number }
/** 俯视平面上两个车身是否重叠（分离轴），margin 为额外间距 */
export function overlaps(a: Box2, b: Box2, margin = 0) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const as = Math.sin(a.yaw); const ac = Math.cos(a.yaw);
  const bs = Math.sin(b.yaw); const bc = Math.cos(b.yaw);
  const c = Math.abs(as * bs + ac * bc);
  const s = Math.abs(as * bc - ac * bs);
  if (Math.abs(dx * as + dz * ac) > a.hl + b.hl * c + b.hw * s + margin) return false;
  if (Math.abs(dx * ac - dz * as) > a.hw + b.hl * s + b.hw * c + margin) return false;
  if (Math.abs(dx * bs + dz * bc) > b.hl + a.hl * c + a.hw * s + margin) return false;
  if (Math.abs(dx * bc - dz * bs) > b.hw + a.hl * s + a.hw * c + margin) return false;
  return true;
}
