import { type BufferGeometry, type Color, DynamicDrawUsage, Group, InstancedMesh, type Material, Matrix4, Quaternion, Sphere, Vector3 } from 'three';
import { PHONE, VIEW } from '../core/device';
import { SHADE_LAYER } from '../core/geo';
import type { TreeType } from './foliage';

export interface TreeSpot { type: TreeType; x: number; y: number; z: number; s: number; yaw: number; c: Color }

const UP = new Vector3(0, 1, 0);
/** 近处换精细模型的距离、投影的距离、远处一大片的边长 */
const NEAR = 74;
const CAST = 235;
const AREA = PHONE ? 260 : 460;
const STRIDE = 9;
const ZERO = new Matrix4().makeScale(0, 0, 0);
const _p = new Vector3();

interface Area { mesh: InstancedMesh; x: number; z: number; r: number }
interface Kind { spots: TreeSpot[]; mats: Matrix4[]; close: InstancedMesh; shade: InstancedMesh; areas: Area[]; /** 属于哪一大片、第几棵 */ home: [Area, number][]; hidden: Set<number> }

/**
 * 树：近处的合成一份精细模型，远处按大片画简化模型，投影另用一份只给阴影相机看的。
 * 走进近处的树在大片里缩成零，不会重影。
 */
export class TreeField {
  readonly group = new Group();
  private readonly kinds: Kind[] = [];
  private readonly at = new Vector3(1e6, 0, 0);

  constructor(list: TreeSpot[], geometry: (t: TreeType, lod: number) => BufferGeometry, material: Material) {
    const by = new Map<TreeType, TreeSpot[]>();
    for (const q of list) { const l = by.get(q.type); if (l) l.push(q); else by.set(q.type, [q]); }
    const quat = new Quaternion();
    const one = new Vector3();
    for (const [type, spots] of by) {
      const fine = geometry(type, 0);
      const plain = geometry(type, 1);
      const mats = spots.map((q) => new Matrix4().compose(_p.set(q.x, q.y, q.z), quat.setFromAxisAngle(UP, q.yaw), one.setScalar(q.s)));
      const pack = (g: BufferGeometry, r: number) => {
        // 半径内最多会有多少棵
        const m = new InstancedMesh(g, material, Math.min(spots.length, this.most(spots, r)));
        m.instanceMatrix.setUsage(DynamicDrawUsage);
        m.setColorAt(0, spots[0].c);
        m.instanceColor!.setUsage(DynamicDrawUsage);
        m.boundingSphere = new Sphere();
        m.castShadow = true;
        m.receiveShadow = true;
        m.name = `tree|${type}`;
        this.group.add(m);
        return m;
      };
      const close = pack(fine, NEAR);
      const shade = pack(plain, CAST);
      shade.layers.set(SHADE_LAYER);
      const cells = new Map<string, number[]>();
      spots.forEach((q, i) => { const k = `${Math.floor(q.x / AREA)}|${Math.floor(q.z / AREA)}`; const l = cells.get(k); if (l) l.push(i); else cells.set(k, [i]); });
      const home: [Area, number][] = [];
      const areas: Area[] = [];
      for (const ids of cells.values()) {
        const mesh = new InstancedMesh(plain, material, ids.length);
        mesh.name = `woods|${type}`;
        mesh.receiveShadow = true;
        ids.forEach((id, i) => { mesh.setMatrixAt(i, mats[id]); mesh.setColorAt(i, spots[id].c); });
        mesh.computeBoundingSphere();
        const c = mesh.boundingSphere!;
        const area: Area = { mesh, x: c.center.x, z: c.center.z, r: c.radius };
        ids.forEach((id, i) => { home[id] = [area, i]; });
        areas.push(area);
        this.group.add(mesh);
      }
      this.kinds.push({ spots, mats, close, shade, areas, home, hidden: new Set() });
    }
  }

  /** 以任意一棵为中心、比半径再大一圈的范围里，最多有几棵 */
  private most(spots: TreeSpot[], r: number) {
    const R = r + STRIDE;
    const C = R / 2;
    const n = new Map<number, number>();
    for (const q of spots) { const k = Math.floor(q.x / C) * 4096 + Math.floor(q.z / C); n.set(k, (n.get(k) ?? 0) + 1); }
    let best = 0;
    // 用格子数个上界：中心格子周围 5×5 格一定盖住整个圆
    for (const k of n.keys()) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      let sum = 0;
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) sum += n.get(k + (a + i) * 4096 + b + j) ?? 0;
      best = Math.max(best, sum);
    }
    return best;
  }

  update(camera: Vector3) {
    if (PHONE) for (const k of this.kinds) for (const a of k.areas) a.mesh.visible = Math.hypot(a.x - camera.x, a.z - camera.z) - a.r < VIEW.woods;
    if (Math.hypot(camera.x - this.at.x, camera.z - this.at.z) < STRIDE) return;
    this.at.copy(camera);
    for (const k of this.kinds) {
      let a = 0; let b = 0;
      const dirty = new Set<InstancedMesh>();
      const show = (i: number, on: boolean) => {
        if (on !== k.hidden.has(i)) return;
        const [area, n] = k.home[i];
        area.mesh.setMatrixAt(n, on ? k.mats[i] : ZERO);
        dirty.add(area.mesh);
        if (on) k.hidden.delete(i); else k.hidden.add(i);
      };
      k.spots.forEach((q, i) => {
        const d = Math.hypot(q.x - camera.x, q.z - camera.z);
        if (d < NEAR && a < k.close.instanceMatrix.count) { k.close.setMatrixAt(a, k.mats[i]); k.close.setColorAt(a++, q.c); show(i, false); return; }
        show(i, true);
        if (d < CAST && b < k.shade.instanceMatrix.count) k.shade.setMatrixAt(b++, k.mats[i]);
      });
      for (const [m, n, r] of [[k.close, a, NEAR], [k.shade, b, CAST]] as const) {
        m.count = n;
        m.visible = n > 0;
        m.instanceMatrix.clearUpdateRanges();
        m.instanceMatrix.addUpdateRange(0, n * 16);
        m.instanceMatrix.needsUpdate = true;
        if (m === k.close) m.instanceColor!.needsUpdate = true;
        m.boundingSphere!.set(_p.set(camera.x, camera.y, camera.z), r + STRIDE + 20);
      }
      for (const m of dirty) m.instanceMatrix.needsUpdate = true;
    }
  }
}
