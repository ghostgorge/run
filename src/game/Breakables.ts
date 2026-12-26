import { Matrix4, Quaternion, Vector3 } from 'three';
import { GROUPS, type Physics, RAPIER, STEP_DT } from '../core/physics';
import { yawQuat } from '../core/geo';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';
import { type Prop, PROP_DEFS } from '../world/props';

const CELL = 16;
const MAX_LOOSE = 70;
const key = (x: number, z: number) => (Math.floor(x / CELL) + 512) * 1024 + Math.floor(z / CELL) + 512;
const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3(1, 1, 1);
const _v = new Vector3();

type Body = InstanceType<typeof RAPIER.RigidBody>;
type Collider = InstanceType<typeof RAPIER.Collider>;
interface Loose { prop: Prop; body: Body; age: number; asleep: boolean }

/** 路灯、长椅、锥桶等：平时不占物理开销，被车撞到时才变成刚体飞出去，远离后悄悄复原 */
export class Breakables {
  private readonly cells = new Map<number, Prop[]>();
  private readonly loose = new Map<Prop, Loose>();
  private readonly blockers = new Map<Prop, Collider>();
  private timer = 0;
  onBreak: (prop: Prop, speed: number, at: Vector3, by: VehiclePhysics) => void = () => undefined;
  onRestore: (prop: Prop) => void = () => undefined;

  constructor(private readonly physics: Physics, props: Prop[]) {
    for (const p of props) {
      const k = key(p.x, p.z);
      let l = this.cells.get(k);
      if (!l) this.cells.set(k, (l = []));
      l.push(p);
    }
  }
  get looseCount() { return this.loose.size; }

  private *near(x: number, z: number, r: number) {
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) {
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
        const l = this.cells.get((i + 512) * 1024 + j + 512);
        if (l) yield* l;
      }
    }
  }

  /** 物理步之前：预测这一步会碰到的道具。main 为玩家的车，低速时会被杆子挡住 */
  pre(car: VehiclePhysics, main = true) {
    const s = car.spec;
    const v = car.vel.length();
    const reach = s.length / 2 + v * STEP_DT * 1.5 + 0.4;
    for (const p of this.near(car.pos.x, car.pos.z, reach + 1)) {
      if (this.loose.has(p)) continue;
      const d = PROP_DEFS[p.type];
      _v.set(p.x - car.pos.x, p.y + Math.min(d.hy, 0.6) - car.pos.y, p.z - car.pos.z);
      const r = Math.min(Math.max(d.hx, d.hz), 0.6);
      const f = _v.dot(car.fwd);
      const l = Math.abs(_v.dot(car.left));
      const y = _v.dot(car.up);
      const ahead = car.speed * STEP_DT * 1.5;
      if (l > s.width / 2 + r || y > s.height || y < -1.2) continue;
      if (f > s.length / 2 + r + Math.max(0, ahead) || f < -s.length / 2 - r + Math.min(0, ahead)) continue;
      if (v < (d.soft ? 0.8 : 3.5)) continue;
      this.release(p, car, v);
    }
    if (main) this.guard(car.pos, v);
  }
  /** 走路或慢速开车时，给附近的立杆加上碰撞体 */
  guard(pos: Vector3, speed: number) { if (--this.timer <= 0) { this.timer = 12; this.refreshBlockers(pos, speed); } }

  private release(p: Prop, car: VehiclePhysics, v: number) {
    const d = PROP_DEFS[p.type];
    const old = this.blockers.get(p);
    if (old) { this.physics.world.removeCollider(old, false); this.blockers.delete(p); }
    const w = this.physics.world;
    // 立杆倒向车辆前进方向，小件直接飞起
    const tall = d.hy > 1.2;
    const out = _v.set(p.x - car.pos.x, 0, p.z - car.pos.z).addScaledVector(car.fwd, -_v.dot(car.fwd)).normalize();
    const body = w.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y + d.hy, p.z).setRotation(yawQuat(p.yaw)).setAngularDamping(tall ? 0.9 : 0.5).setLinearDamping(0.12)
        .setLinvel(car.vel.x * (tall ? 0.72 : 1.02) + out.x * v * 0.16, Math.min(7, v * (tall ? 0.1 : 0.19) + 0.6), car.vel.z * (tall ? 0.72 : 1.02) + out.z * v * 0.16),
    );
    w.createCollider(RAPIER.ColliderDesc.cuboid(d.hx, d.hy, d.hz).setMass(d.mass).setFriction(0.6).setRestitution(0.25).setCollisionGroups(GROUPS.debris), body);
    const dir = _p.copy(car.vel).normalize();
    const spin = Math.min(tall ? 2.6 : 11, v * (tall ? 0.16 : 0.55));
    body.setAngvel({ x: dir.z * spin + (Math.random() - 0.5) * 2, y: (Math.random() - 0.5) * spin, z: -dir.x * spin + (Math.random() - 0.5) * 2 }, true);
    this.loose.set(p, { prop: p, body, age: 0, asleep: false });
    // 动量交换：越重的东西让车慢得越多，但不会一下撞停
    const loss = Math.min(0.32, (d.mass / (d.mass + car.spec.mass)) * (d.soft ? 0.5 : 1.5));
    const lv = car.body.linvel();
    car.body.setLinvel({ x: lv.x * (1 - loss), y: lv.y, z: lv.z * (1 - loss) }, true);
    car.vel.multiplyScalar(1 - loss);
    this.onBreak(p, v, _p.set(p.x, p.y + Math.min(d.hy, 0.7), p.z), car);
    if (this.loose.size > MAX_LOOSE) {
      let first: Loose | null = null;
      for (const l of this.loose.values()) if (!first || l.age > first.age) first = l;
      if (first) this.restore(first);
    }
  }

  private refreshBlockers(at: Vector3, speed: number) {
    const w = this.physics.world;
    const want = new Set<Prop>();
    if (speed < 9) {
      for (const p of this.near(at.x, at.z, 9)) if (!PROP_DEFS[p.type].soft && !this.loose.has(p) && Math.hypot(p.x - at.x, p.z - at.z) < 9) want.add(p);
    }
    for (const [p, c] of this.blockers) if (!want.has(p)) { w.removeCollider(c, false); this.blockers.delete(p); }
    for (const p of want) {
      if (this.blockers.has(p)) continue;
      const d = PROP_DEFS[p.type];
      this.blockers.set(p, w.createCollider(RAPIER.ColliderDesc.cuboid(d.hx, d.hy, d.hz).setTranslation(p.x, p.y + d.hy, p.z).setRotation(yawQuat(p.yaw)).setFriction(0.2).setCollisionGroups(GROUPS.prop)));
    }
  }

  private write(p: Prop, x: number, y: number, z: number) {
    if (!p.mesh) return;
    p.mesh.setMatrixAt(p.index, _m.compose(_p.set(x, y, z), _q, _s));
    p.mesh.instanceMatrix.needsUpdate = true;
  }
  private restore(l: Loose) {
    const p = l.prop;
    this.physics.world.removeRigidBody(l.body);
    this.loose.delete(p);
    const q = yawQuat(p.yaw);
    _q.set(q.x, q.y, q.z, q.w);
    this.write(p, p.x, p.y, p.z);
    this.onRestore(p);
  }

  /** 每帧：把刚体姿态写回实例矩阵 */
  update(dt: number, camera: Vector3) {
    for (const l of this.loose.values()) {
      l.age += dt;
      const t = l.body.translation();
      const far = Math.hypot(l.prop.x - camera.x, l.prop.z - camera.z);
      if ((l.age > 25 && far > 170) || t.y < -20) { this.restore(l); continue; }
      const asleep = l.body.isSleeping();
      if (asleep && l.asleep) continue;
      l.asleep = asleep;
      const r = l.body.rotation();
      _q.set(r.x, r.y, r.z, r.w);
      const off = _v.set(0, -PROP_DEFS[l.prop.type].hy, 0).applyQuaternion(_q);
      this.write(l.prop, t.x + off.x, t.y + off.y, t.z + off.z);
    }
  }
}
