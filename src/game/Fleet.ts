import {
  BoxGeometry, Color, DynamicDrawUsage, Euler, Frustum, Group, InstancedBufferAttribute, InstancedMesh, type Material, Matrix4, MeshBasicMaterial, MeshStandardMaterial, Quaternion, Sphere, Vector3,
} from 'three';
import { PHONE } from '../core/device';
import type { Blobs } from '../fx/Blobs';
import type { Glows } from '../fx/Glows';
import type { Lights } from '../fx/Lights';
import { AIR } from '../world/air';
import { lit } from '../world/materials';
import { decalTexture } from '../vehicle/decals';
import type { Dents } from '../vehicle/damage';
import { dented, dentShadow } from '../vehicle/dentShader';
import { fleetGeometry } from '../vehicle/models';
import { type VariantId, VARIANTS } from '../vehicle/variants';

export interface WheelPose { y: number; steer: number; spin: number; flat: boolean }
export interface FleetItem {
  variant: VariantId;
  pos: Vector3;
  rot: Quaternion;
  color: Color;
  brake?: boolean;
  /** 车轮转角（弧度），没有单独车轮姿态时使用 */
  spin?: number;
  wheels?: WheelPose[];
  /** 警灯：0 关，否则为闪烁相位 */
  beacon?: number;
  /** 天黑也不开灯：停着的、报废的 */
  dark?: boolean;
  dents?: Dents;
  /** 停放车与车流的耐久，没填就是完好 */
  hp?: number;
}
interface Set { under: InstancedMesh; low: [InstancedBufferAttribute, InstancedBufferAttribute]; u: number; paint: InstancedMesh; tail: InstancedMesh; wheel: InstancedMesh; body: InstancedMesh[]; on: InstancedBufferAttribute; hurt: [InstancedBufferAttribute, InstancedBufferAttribute]; n: number; w: number; cap: number; geo: ReturnType<typeof fleetGeometry> }

const _m = new Matrix4();
const _b = new Matrix4();
const _q = new Quaternion();
const _e = new Euler();
const _p = new Vector3();
const _s = new Vector3(1, 1, 1);
const _one = new Vector3(1, 1, 1);
const DIM = new Color(0.34, 0.02, 0.015);
const BRIGHT = new Color(2.6, 0.12, 0.06);
const NIGHT = new Color(1.25, 0.05, 0.03);
const RED = new Color(3.4, 0.1, 0.08);
const BLUE = new Color(0.1, 0.5, 4.2);
const OFF_R = new Color(0.2, 0.01, 0.01);
const OFF_B = new Color(0.01, 0.03, 0.22);
const BEACONS = 48;
/** 多近才画底盘（米）；侧翻的车放宽 */
const UNDER = 36;

/** 路上所有“别人的车”：停放、车流、警车。同车型合成一批绘制 */
export class Fleet {
  readonly group = new Group();
  /** 视野内开着灯的车由它照亮路面 */
  lights: Lights | null = null;
  private readonly sets = new Map<VariantId, Set>();
  private readonly beacons: InstancedMesh;
  private nBeacon = 0;
  private readonly frustum = new Frustum();
  private readonly sphere = new Sphere();
  private readonly camera = new Vector3();
  private readonly mats: { paint: Material; detail: Material; glass: Material; tail: Material; wheel: Material; decal: Material };
  private time = 0;
  range = PHONE ? 170 : 240;
  /** 手机上代替影子的暗斑 */
  blobs: Blobs | null = null;

  constructor(private readonly glows: Glows) {
    this.mats = {
      paint: dented(new MeshStandardMaterial({ metalness: 0.2, roughness: 0.34, envMapIntensity: 1.2 }), 'paint'),
      detail: dented(lit(new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.25 }), 0, true), 'trim'),
      glass: dented(new MeshStandardMaterial({ color: 0x141c22, roughness: 0.06, metalness: 0.6, envMapIntensity: 1.8 }), 'glass'),
      tail: dented(new MeshStandardMaterial({ emissive: 0xffffff, roughness: 0.4 }), 'tail'),
      wheel: new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 }),
      decal: dented(new MeshStandardMaterial({ map: decalTexture(), transparent: true, alphaTest: 0.3, roughness: 0.5 }), 'paint'),
    };
    this.beacons = new InstancedMesh(new BoxGeometry(1, 0.11, 0.26), new MeshBasicMaterial(), BEACONS);
    this.beacons.setColorAt(0, RED);
    this.beacons.frustumCulled = false;
    this.beacons.count = 0;
    this.group.add(this.beacons);
  }
  /** 首次用到某车型时才建模 */
  private set(id: VariantId): Set {
    let s = this.sets.get(id);
    if (s) return s;
    const geo = fleetGeometry(VARIANTS[id]);
    const cap = 48;
    const make = (g: typeof geo.paint, m: Material, n: number, shadow: boolean) => {
      const o = new InstancedMesh(g, m, n);
      o.instanceMatrix.setUsage(DynamicDrawUsage);
      o.castShadow = shadow;
      o.receiveShadow = true;
      o.frustumCulled = false;
      o.count = 0;
      this.group.add(o);
      return o;
    };
    const on = new InstancedBufferAttribute(new Float32Array(cap), 1).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
    geo.detail.setAttribute('aOn', on);
    const vec = (k: number) => new InstancedBufferAttribute(new Float32Array(cap * k), k).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
    const hurt: Set['hurt'] = [vec(4), vec(4)];
    const half = vec(3);
    const v = VARIANTS[id];
    for (let i = 0; i < cap; i++) half.setXYZ(i, v.width / 2, v.height, v.length / 2);
    for (const g of [geo.paint, geo.detail, geo.glass, geo.tail, geo.decal]) if (g) { g.setAttribute('aDentA', hurt[0]); g.setAttribute('aDentB', hurt[1]); g.setAttribute('aHalf', half); }
    const low: Set['low'] = [vec(4), vec(4)];
    geo.under.setAttribute('aDentA', low[0]); geo.under.setAttribute('aDentB', low[1]); geo.under.setAttribute('aHalf', half);
    geo.under.setAttribute('aOn', new InstancedBufferAttribute(new Float32Array(cap), 1));
    const under = make(geo.under, this.mats.detail, cap, false);
    const paint = make(geo.paint, this.mats.paint, cap, true);
    const tail = make(geo.tail, this.mats.tail, cap, false);
    for (const o of [paint, tail]) for (let i = 0; i < cap; i++) o.setColorAt(i, _white);
    const body = [paint, tail, make(geo.detail, this.mats.detail, cap, true), make(geo.glass, this.mats.glass, cap, false)];
    if (geo.decal) body.push(make(geo.decal, this.mats.decal, cap, false));
    s = { under, low, u: 0, paint, tail, wheel: make(geo.wheel, this.mats.wheel, cap * 4, true), body, on, hurt, n: 0, w: 0, cap, geo };
    for (const o of [paint, body[2]]) dentShadow(o);
    this.sets.set(id, s);
    return s;
  }
  /** 提前建好警车模型，避免第一次出警时卡顿 */
  warm(ids: VariantId[]) { for (const id of ids) this.set(id); }

  private readonly extra = [new Frustum(), new Frustum()];
  private more = 0;
  /** also：后视镜或直播画面的视野，里面的车也要画 */
  begin(camera: Vector3, viewProj: Matrix4, dt: number, also: readonly Matrix4[] = []) {
    this.more = Math.min(also.length, this.extra.length);
    for (let i = 0; i < this.more; i++) this.extra[i].setFromProjectionMatrix(also[i]);
    this.camera.copy(camera);
    this.frustum.setFromProjectionMatrix(viewProj);
    this.time += dt;
    this.nBeacon = 0;
    for (const s of this.sets.values()) s.n = s.w = s.u = 0;
  }
  visible(pos: Vector3, r = 6) { this.sphere.set(pos, r); return this.frustum.intersectsSphere(this.sphere) || (this.more > 0 && this.extra[0].intersectsSphere(this.sphere)) || (this.more > 1 && this.extra[1].intersectsSphere(this.sphere)); }

  add(it: FleetItem) {
    const d = it.pos.distanceTo(this.camera);
    if (d > this.range) return;
    // 稍微放大包围球，保留画面外投进来的影子
    const dusk = AIR.t.z;
    const seen = this.visible(it.pos, d < 60 ? 13 : 7);
    if (!seen && !it.beacon) return;
    const set = this.set(it.variant);
    const spec = VARIANTS[it.variant];
    _b.compose(it.pos, it.rot, _one);
    if (seen && d < 80) this.blobs?.add(it.pos, it.rot, spec.width, spec.length);
    if (seen && set.n < set.cap) {
      const i = set.n++;
      for (const m of set.body) m.setMatrixAt(i, _b);
      set.paint.setColorAt(i, it.color);
      const dn = it.dents;
      const [ha, hb] = set.hurt;
      if (dn) { const { corner: a, side: b } = dn; ha.setXYZW(i, a.x, a.y, a.z, a.w); hb.setXYZW(i, b.x, b.y, b.z, b.w); } else { ha.setXYZW(i, 0, 0, 0, 0); hb.setXYZW(i, 0, 0, 0, 0); }
      if (d < UNDER || (d < 110 && _f.set(0, 1, 0).applyQuaternion(it.rot).y < 0.8)) {
        const j = set.u++;
        set.under.setMatrixAt(j, _b);
        const [la, lb] = set.low;
        if (dn) { const { corner: a, side: b } = dn; la.setXYZW(j, a.x, a.y, a.z, a.w); lb.setXYZW(j, b.x, b.y, b.z, b.w); } else { la.setXYZW(j, 0, 0, 0, 0); lb.setXYZW(j, 0, 0, 0, 0); }
      }
      const shine = dusk > 0.2 && !it.dark;
      set.on.setX(i, shine ? 1 : 0);
      set.tail.setColorAt(i, it.brake ? BRIGHT : shine ? NIGHT : DIM);
      if (d < 150) for (let k = 0; k < 4; k++) {
        const left = k % 2 === 0;
        const front = k < 2;
        const w = it.wheels?.[k];
        // 右侧车轮转 180 度，保持外侧朝外
        _e.set(0, (w ? w.steer : 0) + (left ? 0 : Math.PI), 0);
        _q.setFromEuler(_e);
        _q.multiply(_spin.setFromAxisAngle(_x, (w ? w.spin : it.spin ?? 0) * (left ? 1 : -1)));
        const f = w?.flat ? 0.84 : 1;
        _s.set(w?.flat ? 1.25 : 1, f, f);
        _p.set((left ? 1 : -1) * spec.track * 0.5, w ? w.y : spec.wheelR, front ? spec.axleF : -spec.axleR);
        set.wheel.setMatrixAt(set.w++, _m.compose(_p, _q, _s).premultiply(_b));
      }
    }
    if (dusk > 0.2 && !it.dark && seen) this.lamps(it, set, d);
    if (it.beacon !== undefined && set.geo.decal && this.nBeacon < BEACONS - 1) {
      const b = set.geo.beacon;
      const t = this.time * 2.6 + it.beacon;
      const f = t % 1;
      // 左右交替，各闪两下
      const on = [it.beacon > 0 && f < 0.5 && f % 0.25 < 0.15, it.beacon > 0 && f >= 0.5 && f % 0.25 < 0.15];
      for (const k of [0, 1]) {
        _p.set((k ? -1 : 1) * b.x, b.y, b.z);
        _s.set(b.x * 1.72, 1, 1);
        if (seen) {
          this.beacons.setMatrixAt(this.nBeacon, _m.compose(_p, _id, _s).premultiply(_b));
          this.beacons.setColorAt(this.nBeacon++, k ? (on[1] ? BLUE : OFF_B) : on[0] ? RED : OFF_R);
        }
        if (on[k]) {
          _p.applyMatrix4(_b);
          const size = 0.9 + Math.min(2.6, d * 0.022);
          if (k) this.glows.add(_p.x, _p.y + 0.05, _p.z, size, 0.08, 0.26, 1.3); else this.glows.add(_p.x, _p.y + 0.05, _p.z, size, 1.3, 0.1, 0.07);
          if (dusk > 0.15 && d < 90) this.lights?.point(_p.x, _p.y + 0.4, _p.z, k ? 0.1 : 2.1 * dusk, 0.2 * dusk, k ? 3.2 * dusk : 0.1, 22);
        }
      }
    }
  }
  /** 车灯：灯头的光晕，近处的车还要照亮路面 */
  private lamps(it: FleetItem, set: Set, d: number) {
    const { head, tail } = set.geo.lamps;
    const k = AIR.t.z;
    _f.set(0, 0, 1).applyQuaternion(it.rot);
    _t.copy(this.camera).sub(it.pos).normalize();
    const face = _f.dot(_t);
    const far = 1 + d * 0.012;
    const dn = it.dents;
    for (const s of [1, -1]) {
      if (face > -0.1 && (!dn || dn.lamp(s > 0 ? 0 : 1))) {
        _p.set(head.x * s, head.y, head.z + 0.03).applyMatrix4(_b);
        const q = Math.min(1, face + 0.1);
        this.glows.add(_p.x, _p.y, _p.z, (0.32 + 0.62 * q ** 6) * far, 1.25 * q * k, 1.12 * q * k, 0.9 * q * k);
      }
      if (face < 0.25 && (!dn || dn.lamp(s > 0 ? 2 : 3))) { _p.set(tail.x * s, tail.y, tail.z - 0.03).applyMatrix4(_b); const q = (it.brake ? 1.5 : 0.75) * k * Math.min(1, 0.25 - face); this.glows.add(_p.x, _p.y, _p.z, (it.brake ? 0.42 : 0.28) * far, 1.1 * q, 0.05 * q, 0.03 * q); }
    }
    if (d < 110 && this.lights && (!dn || dn.lamp(0) || dn.lamp(1))) {
      _p.set(0, head.y + 0.05, head.z + 0.1).applyMatrix4(_b);
      _f.y -= 0.045;
      this.lights.cone(_p, _f.normalize(), 5.2 * k, 4.8 * k, 4 * k, 40, 0.8, 0.965, true);
      if (it.brake && d < 40) { _p.set(0, tail.y, tail.z - 0.2).applyMatrix4(_b); this.lights.point(_p.x, _p.y, _p.z, 1.6 * k, 0.06 * k, 0.03 * k, 8); }
    }
  }
  end() {
    for (const s of this.sets.values()) {
      s.on.needsUpdate = s.hurt[0].needsUpdate = s.hurt[1].needsUpdate = true;
      for (const m of s.body) { m.count = s.n; m.visible = s.n > 0; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
      s.low[0].needsUpdate = s.low[1].needsUpdate = true;
      s.under.count = s.u; s.under.visible = s.u > 0; s.under.instanceMatrix.needsUpdate = true;
      s.wheel.count = s.w;
      s.wheel.visible = s.w > 0;
      s.wheel.instanceMatrix.needsUpdate = true;
    }
    this.beacons.count = this.nBeacon;
    this.beacons.visible = this.nBeacon > 0;
    this.beacons.instanceMatrix.needsUpdate = true;
    if (this.beacons.instanceColor) this.beacons.instanceColor.needsUpdate = true;
  }
}
const _white = new Color(1, 1, 1);
const _f = new Vector3();
const _t = new Vector3();
const _spin = new Quaternion();
const _x = new Vector3(1, 0, 0);
const _id = new Quaternion();
