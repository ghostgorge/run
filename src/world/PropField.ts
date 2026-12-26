import { BufferGeometry, DynamicDrawUsage, Group, InstancedMesh, Matrix4, Quaternion, Sphere, Vector3, type Material } from 'three';
import type { Prop, PropType } from './props';

const UP = new Vector3(0, 1, 0);
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3(1, 1, 1);
const _m = new Matrix4();
/** 走出这么远才重新挑一遍要画的道具 */
const STRIDE = 14;
/** 能投影的距离 */
const CAST = 130;

interface Kind { mesh: InstancedMesh; list: Prop[]; max: number; near: number; all: number; /** 画在第几个位置上的是谁 */ shown: Prop[] }

/**
 * 路灯、长椅、护柱这些小东西：每种只画一次。
 * 走动时把附近的挑出来排到实例缓冲的前面，近的在前，投影只取最前面那一段。
 */
export class PropField {
  readonly group = new Group();
  private readonly kinds = new Map<PropType, Kind>();
  private readonly slot = new Map<Prop, number>();
  /** 被撞动过的道具现在的姿态 */
  private readonly moved = new Map<Prop, Matrix4>();
  private readonly at = new Vector3(1e6, 0, 0);
  private reach = 1;

  constructor(props: Prop[], geometry: (t: PropType) => BufferGeometry, material: Material) {
    const by = new Map<PropType, Prop[]>();
    for (const p of props) { const l = by.get(p.type); if (l) l.push(p); else by.set(p.type, [p]); }
    for (const [type, list] of by) {
      const mesh = new InstancedMesh(geometry(type), material, list.length);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.count = 0;
      mesh.boundingSphere = new Sphere();
      mesh.name = `prop|${type}`;
      const k: Kind = { mesh, list, max: type === 'lamp' || type === 'signal' ? 520 : 250, near: 0, all: 0, shown: [] };
      mesh.onBeforeShadow = () => { mesh.count = k.near; };
      mesh.onAfterShadow = () => { mesh.count = k.all; };
      this.kinds.set(type, k);
      this.group.add(mesh);
    }
  }

  private place(p: Prop, out: Matrix4) {
    const m = this.moved.get(p);
    return m ? out.copy(m) : out.compose(_p.set(p.x, p.y, p.z), _q.setFromAxisAngle(UP, p.yaw), _s);
  }
  /** 道具被撞动；传 null 表示放回原处 */
  set(p: Prop, m: Matrix4 | null) {
    if (m) { const o = this.moved.get(p); if (o) o.copy(m); else this.moved.set(p, m.clone()); } else this.moved.delete(p);
    const i = this.slot.get(p);
    if (i === undefined) return;
    const { mesh } = this.kinds.get(p.type)!;
    mesh.setMatrixAt(i, this.place(p, _m));
    mesh.instanceMatrix.needsUpdate = true;
  }

  update(camera: Vector3, reach: number) {
    if (this.reach === reach && Math.hypot(camera.x - this.at.x, camera.z - this.at.z) < STRIDE) return;
    this.reach = reach;
    this.at.copy(camera);
    this.slot.clear();
    for (const k of this.kinds.values()) {
      const near: Prop[] = [];
      const far: Prop[] = [];
      const max = k.max * Math.min(1.15, 0.5 + reach * 0.5);
      for (const p of k.list) {
        const d = Math.hypot(p.x - camera.x, p.z - camera.z);
        if (d < CAST) near.push(p); else if (d < max) far.push(p);
      }
      k.near = near.length;
      k.shown = near.concat(far);
      k.all = k.shown.length;
      k.mesh.count = k.all;
      k.mesh.visible = k.all > 0;
      k.shown.forEach((p, i) => { this.slot.set(p, i); k.mesh.setMatrixAt(i, this.place(p, _m)); });
      k.mesh.instanceMatrix.clearUpdateRanges();
      k.mesh.instanceMatrix.addUpdateRange(0, k.all * 16);
      k.mesh.instanceMatrix.needsUpdate = true;
      k.mesh.boundingSphere!.set(_p.set(camera.x, camera.y, camera.z), max + 60);
    }
  }
}
