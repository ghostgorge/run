import { Vector3, Vector4 } from 'three';
import { clamp, clamp01 } from '../core/math';
import type { VehicleSpec } from './specs';

/** 车身凹陷：八个部位各记一个 0..1 的程度，由着色器据此变形 */
export class Dents {
  /** 左前、右前、左后、右后 */
  readonly corner = new Vector4(0, 0, 0, 0);
  /** 左侧、右侧、车顶、玻璃 */
  readonly side = new Vector4(0, 0, 0, 0);
  /** 烧焦程度 */
  burnt = 0;
  get any() { const { corner: a, side: b } = this; return a.x + a.y + a.z + a.w + b.x + b.y + b.z + b.w > 0.001; }
  get worst() { const { corner: a, side: b } = this; return Math.max(a.x, a.y, a.z, a.w, b.x, b.y, b.z); }
  clear() { this.corner.set(0, 0, 0, 0); this.side.set(0, 0, 0, 0); this.burnt = 0; }
  copy(d: Dents) { this.corner.copy(d.corner); this.side.copy(d.side); this.burnt = d.burnt; return this; }

  /** 局部坐标 p 处被推向局部方向 d，k 为速度突变（m/s） */
  hit(spec: VehicleSpec, p: Vector3, d: Vector3, k: number) {
    const amt = clamp((k - 2) / 21, 0, 0.9);
    if (amt <= 0) return;
    const { corner: a, side: b } = this;
    const x = clamp(p.x / (spec.width / 2), -1, 1);
    const z = clamp(p.z / (spec.length / 2), -1, 1);
    const add = (v: number, n: number) => Math.min(1, v + n * (1 - v * 0.55));
    const left = clamp01(0.5 + x * 0.75);
    const up = Math.abs(d.y);
    const lengthwise = Math.abs(d.z) + Math.max(0, Math.abs(z) - 0.8) * 1.5;
    if (d.y < -0.6 || (up > 0.7 && p.y > spec.height * 0.6)) { b.z = add(b.z, amt); b.w = add(b.w, amt * 0.9); return; }
    if (lengthwise >= Math.abs(d.x) * 0.9) {
      const l = amt * clamp01(left * 1.6);
      const r = amt * clamp01((1 - left) * 1.6);
      if (z >= 0) { a.x = add(a.x, l); a.y = add(a.y, r); } else { a.z = add(a.z, l); a.w = add(a.w, r); }
    } else {
      if (x > 0) b.x = add(b.x, amt); else b.y = add(b.y, amt);
      // 侧面靠前靠后的撞击也会带到车角
      const c = amt * clamp01((Math.abs(z) - 0.45) * 1.8);
      if (c > 0) { if (z > 0) { if (x > 0) a.x = add(a.x, c); else a.y = add(a.y, c); } else if (x > 0) a.z = add(a.z, c); else a.w = add(a.w, c); }
    }
    b.w = add(b.w, amt * amt * 0.75);
  }
  /** 车灯还亮不亮：左前、右前、左后、右后 */
  lamp(i: 0 | 1 | 2 | 3) { return this.burnt < 0.5 && this.corner.getComponent(i) < BROKEN; }
}
/** 车角凹到这个程度灯就碎了（着色器里用同一个数） */
export const BROKEN = 0.38;

/** 一辆车的耐久。100 为完好，到 0 起火，烧完爆炸 */
export class Damage {
  hp = 100;
  /** 车况不会低于这个数：比赛时撞得再狠也能开完 */
  floor = 0;
  readonly dents = new Dents();
  /** 起火多久了；0 为没着火 */
  fire = 0;
  /** 已经炸毁 */
  dead = false;
  constructor(private readonly spec: VehicleSpec) {}

  /** 撞击；返回掉了多少耐久 */
  hit(p: Vector3, d: Vector3, k: number) {
    if (k < 1.8) return 0;
    if (!this.spec.bike) this.dents.hit(this.spec, p, d, k);
    if (this.dead || k < 3.2) return 0;
    const loss = Math.min(42, ((k - 3.2) * 1.55) / (0.5 + this.spec.rating.tough));
    this.hp = Math.max(Math.min(this.floor, this.hp), this.hp - loss);
    return loss;
  }
  /** 挨了一枪 */
  shot(n: number, glass = false) {
    if (this.dead) return;
    this.hp = Math.max(Math.min(this.floor, this.hp), this.hp - n / (0.5 + this.spec.rating.tough));
    if (glass) this.dents.side.w = Math.min(1, this.dents.side.w + 0.14);
  }
  repair() { this.hp = 100; this.fire = 0; this.dead = false; this.dents.clear(); }

  /** 发动机还剩多少力气 */
  get power() { return this.dead ? 0 : this.fire > 0 ? 0.5 : this.hp > 55 ? 1 : 0.62 + (this.hp / 55) * 0.38; }
  /** 车头撞歪后跑偏：正为向左 */
  get pull() { const { corner: a } = this.dents; return clamp((a.x - a.y) * 0.05, -0.035, 0.035); }
}
