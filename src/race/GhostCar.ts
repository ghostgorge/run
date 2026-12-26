import { Color, Group, type Material, Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { clamp } from '../core/math';
import { createVehicleModel } from '../vehicle/models';
import { specOf } from '../vehicle/specs';
import { type Ghost, type Pose, poseAt } from './ghost';

const _x = new Vector3(1, 0, 0);

/** 半透明的影子车：没有碰撞，靠近时淡出，不挡视线 */
export class GhostCar {
  readonly group = new Group();
  readonly pos = new Vector3();
  readonly rot = new Quaternion();
  readonly height: number;
  private readonly skin: MeshStandardMaterial;
  private readonly depth: MeshBasicMaterial;
  private readonly model: ReturnType<typeof createVehicleModel>;
  private readonly pose = {} as Pose;
  private spin = 0;
  private readonly r: number;

  constructor(readonly ghost: Ghost) {
    const spec = { ...specOf(ghost.car), rim: ghost.rim, wing: ghost.wing };
    this.height = spec.height; this.r = spec.wheelR;
    this.model = createVehicleModel(spec, ghost.color);
    const tint = new Color(ghost.color).lerp(new Color(0x7fd0ff), 0.72);
    this.skin = new MeshStandardMaterial({ color: tint, emissive: new Color(0x2f9be0), emissiveIntensity: 0.75, roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.5 });
    this.depth = new MeshBasicMaterial({ colorWrite: false, transparent: true });
    const all: Mesh[] = [];
    this.model.root.traverse((o) => { if ((o as Mesh).isMesh) all.push(o as Mesh); });
    // 先只写深度再上色，就不会透出里面一层层的零件
    for (const m of all) {
      const hide = (m.material as Material).visible === false;
      m.castShadow = m.receiveShadow = false;
      m.customDepthMaterial = undefined;
      m.material = this.skin;
      m.renderOrder = 6;
      m.visible = !hide;
      const d = new Mesh(m.geometry, this.depth);
      d.renderOrder = 5;
      m.add(d);
    }
    this.model.wheels.forEach((w, i) => { if (spec.bike) w.position.set(0, spec.wheelR, i ? -spec.axleR : spec.axleF); else w.position.set((i % 2 ? -1 : 1) * spec.track / 2, spec.wheelR, i < 2 ? spec.axleF : -spec.axleR); });
    this.group.add(this.model.root);
  }
  /** time：发车后的秒数；near：玩家的车和镜头 */
  update(time: number, dt: number, me: Vector3, eye: Vector3) {
    const p = poseAt(this.ghost, time, this.pose);
    this.pos.set(p.x, p.y, p.z);
    this.rot.set(p.qx, p.qy, p.qz, p.qw);
    this.group.position.copy(this.pos);
    this.group.quaternion.copy(this.rot);
    this.spin += (p.speed * dt) / this.r;
    this.model.wheels.forEach((w) => { w.quaternion.setFromAxisAngle(_x, this.spin); });
    const d = Math.min(this.pos.distanceTo(me), this.pos.distanceTo(eye) - 1);
    const gone = clamp((this.ghost.time + 1.5 - time) / 1.5, 0, 1);
    this.skin.opacity = 0.58 * clamp((d - 2.4) / 7, 0, 1) * gone;
    this.group.visible = this.skin.opacity > 0.01;
  }
  dispose() {
    this.group.removeFromParent();
    this.group.traverse((o) => { if ((o as Mesh).isMesh) (o as Mesh).geometry.dispose(); });
    this.skin.dispose(); this.depth.dispose();
  }
}
