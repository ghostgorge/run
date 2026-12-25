import { Color, DynamicDrawUsage, Frustum, Group, InstancedMesh, type Material, Matrix4, MeshStandardMaterial, Quaternion, Sphere, Vector3 } from 'three';
import { yawQuat } from '../core/geo';
import { makeRng, pick } from '../core/math';
import { GROUPS, type Physics, RAPIER } from '../core/physics';
import { parkedGeometry } from '../vehicle/models';
import { VEHICLES, type VehicleSpec } from '../vehicle/specs';
import type { ParkedSpot } from '../world/props';

interface Parked { spec: VehicleSpec; body: InstanceType<typeof RAPIER.RigidBody>; color: Color; home: ParkedSpot; pos: Vector3; rot: Quaternion; moved: boolean }
const _m = new Matrix4();
const _one = new Vector3(1, 1, 1);
const VISIBLE = 230;

/** 路边停放的车：真实刚体，可以被撞开；画面上按距离和视锥筛选后实例化绘制 */
export class ParkedCars {
  readonly group = new Group();
  readonly cars: Parked[] = [];
  private readonly sets = new Map<string, InstancedMesh[]>();
  private readonly frustum = new Frustum();
  private readonly sphere = new Sphere();
  private timer = 0;

  constructor(physics: Physics, spots: ParkedSpot[]) {
    const r = makeRng(77);
    const kinds = VEHICLES.filter((v) => !v.bike);
    const mix = ['sedan', 'sedan', 'sedan', 'sedan', 'suv', 'suv', 'pickup', 'sport'];
    const counts = new Map<string, number>();
    for (const s of spots) {
      const id = pick(r, mix);
      const spec = kinds.find((k) => k.id === id)!;
      const body = physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(s.x, s.y + 0.01, s.z).setRotation(yawQuat(s.yaw)).setLinearDamping(0.25).setAngularDamping(0.7).setSleeping(true),
      );
      const box = (hx: number, hy: number, hz: number, y: number, z: number, mass: number) => physics.world.createCollider(
        RAPIER.ColliderDesc.roundCuboid(hx - 0.1, hy - 0.1, hz - 0.1, 0.1).setTranslation(0, y, z).setMass(mass).setFriction(0.55).setRestitution(0.1).setCollisionGroups(GROUPS.vehicle), body);
      const h = spec.height;
      box(spec.width / 2, h * 0.29, spec.length / 2, h * 0.29, 0, spec.mass * 0.86);
      box(spec.width * 0.39, h * 0.24, spec.length * 0.22, h * 0.76, -spec.length * 0.04, spec.mass * 0.14);
      this.cars.push({ spec, body, color: new Color(pick(r, spec.colors)), home: s, pos: new Vector3(s.x, s.y, s.z), rot: new Quaternion().copy(yawQuat(s.yaw) as Quaternion), moved: false });
      counts.set(spec.id, (counts.get(spec.id) ?? 0) + 1);
    }
    const paint = new MeshStandardMaterial({ metalness: 0.2, roughness: 0.34, envMapIntensity: 1.2 });
    const detail = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.25 });
    const glass = new MeshStandardMaterial({ color: 0x141c22, roughness: 0.06, metalness: 0.6, envMapIntensity: 1.8 });
    for (const spec of kinds) {
      const n = counts.get(spec.id);
      if (!n) continue;
      const g = parkedGeometry(spec);
      this.sets.set(spec.id, ([[g.paint, paint], [g.detail, detail], [g.glass, glass]] as const).map(([geo, mat], i) => {
        const m = new InstancedMesh(geo, mat as Material, n);
        m.instanceMatrix.setUsage(DynamicDrawUsage);
        m.castShadow = i < 2;
        m.receiveShadow = true;
        m.frustumCulled = false;
        m.count = 0;
        if (i === 0) for (let k = 0; k < n; k++) m.setColorAt(k, new Color(1, 1, 1));
        this.group.add(m);
        return m;
      }));
    }
  }

  update(dt: number, camera: Vector3, viewProj: Matrix4, near: Vector3) {
    this.timer -= dt;
    let dirty = this.timer <= 0;
    for (const c of this.cars) {
      if (c.body.isSleeping() && !c.moved) continue;
      const t = c.body.translation();
      const q = c.body.rotation();
      c.pos.set(t.x, t.y, t.z);
      c.rot.set(q.x, q.y, q.z, q.w);
      c.moved = !c.body.isSleeping();
      dirty = true;
      // 被撞进河里或远离玩家后回到原位
      if (t.y < -6) this.home(c);
    }
    if (!dirty) return;
    if (this.timer <= 0) {
      this.timer = 0.12;
      for (const c of this.cars) if (c.pos.distanceToSquared(near) > 260 ** 2 && Math.hypot(c.pos.x - c.home.x, c.pos.z - c.home.z) > 0.6 && Math.hypot(c.home.x - near.x, c.home.z - near.z) > 260) this.home(c);
    }
    this.frustum.setFromProjectionMatrix(viewProj);
    const fill = new Map<string, number>();
    for (const c of this.cars) {
      const d = c.pos.distanceTo(camera);
      if (d > VISIBLE) continue;
      // 稍微放大包围球，保留画面外投进来的影子
      this.sphere.set(c.pos, d < 60 ? 12 : 6);
      if (!this.frustum.intersectsSphere(this.sphere)) continue;
      const set = this.sets.get(c.spec.id)!;
      const i = fill.get(c.spec.id) ?? 0;
      fill.set(c.spec.id, i + 1);
      _m.compose(c.pos, c.rot, _one);
      for (const m of set) m.setMatrixAt(i, _m);
      set[0].setColorAt(i, c.color);
    }
    for (const [id, set] of this.sets) for (const m of set) {
      m.count = fill.get(id) ?? 0;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }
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
  }
}
