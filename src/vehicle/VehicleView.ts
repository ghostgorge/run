import { Quaternion, Vector3 } from 'three';
import type { Glows } from '../fx/Glows';
import type { Lights } from '../fx/Lights';
import { clamp, damp } from '../core/math';
import { AIR } from '../world/air';
import { STEP_DT } from '../core/physics';
import type { Outfit } from '../foot/figure';
import { createVehicleModel, lampSpots, type VehicleModel } from './models';
import type { VehiclePhysics } from './VehiclePhysics';

/** 把物理状态映射到车模：插值姿态、车轮、灯光、仪表 */
export class VehicleView {
  readonly model: VehicleModel;
  readonly pos = new Vector3();
  readonly rot = new Quaternion();
  /** 车灯：null 为天黑自动开 */
  lights: boolean | null = null;
  /** 没人开的车不亮灯 */
  driven = true;
  /** 摩托：正在用第一人称 / 离镜头近 */
  first = false;
  near = true;
  private brake = 0;

  constructor(readonly car: VehiclePhysics, color: number, who?: Outfit) { this.model = createVehicleModel(car.spec, color, car.damage.dents, who); }

  update(alpha: number, dt: number) {
    const { car, model: m } = this;
    const s = car.spec;
    this.pos.lerpVectors(car.prevPos, car.pos, alpha);
    this.rot.slerpQuaternions(car.prevRot, car.rot, alpha);
    m.root.position.copy(this.pos);
    m.root.quaternion.copy(this.rot);
    const lag = (alpha - 1) * STEP_DT;
    if (s.boat) m.kit?.update(car, dt, this.first, this.near);
    else if (s.bike) {
      m.body.rotation.z = car.lean;
      for (const i of [0, 1]) {
        const a = car.wheels[i * 2];
        const b = car.wheels[i * 2 + 1];
        const len = (a.length + b.length) / 2;
        const w = m.wheels[i];
        w.position.set(0, a.hard.y - len, a.hard.z);
        w.rotation.set(0, 0, 0);
        if (i === 0) w.rotateY(car.steer * 0.7);
        w.rotateX(a.spin + a.spinRate * lag);
        w.scale.setScalar(a.flat ? 0.86 : 1);
      }
      m.kit?.update(car, dt, this.first, this.near);
    } else {
      car.wheels.forEach((w, i) => {
        const g = m.wheels[i];
        g.position.set(w.hard.x, w.hard.y - w.length, w.hard.z);
        g.rotation.set(0, 0, 0);
        g.rotateY(w.steer);
        g.rotateX(w.spin + w.spinRate * lag);
        // 右侧的轮子左右镜像，辐条才朝外
        g.scale.set((i % 2 ? -1 : 1) * (w.flat ? 1.22 : 1), w.flat ? 0.84 : 1, w.flat ? 0.84 : 1);
        const arm = m.arms[i];
        if (arm) arm.g.rotation.z = Math.asin(clamp((g.position.y - s.wheelR) / arm.len, -0.9, 0.9));
      });
    }
    this.brake = damp(this.brake, car.braking > 0.05 || car.handbrake ? 1 : 0, 24, dt);
    const on = this.lit;
    m.mats.tail.emissiveIntensity = (on ? 0.45 + AIR.t.z * 0.9 : 0.08) + this.brake * 4.2;
    m.mats.head.emissiveIntensity = on ? 2.2 + AIR.t.z * 2.6 : 0.12;
    const c = m.cockpit;
    if (c?.group.visible) { c.crack = car.damage.dents.side.w; c.update(car, dt); }
  }
  /** 车灯亮着没有 */
  get lit() { return this.driven && !this.car.damage.dead && (this.lights ?? AIR.t.z > 0.22); }
  /** 车灯照亮路面与灯头光晕；first 时不画自己灯头的光晕 */
  beams(glows: Glows, lights: Lights, cam: Vector3) {
    if (!this.lit) return;
    const k = 0.25 + AIR.t.z * 0.75;
    const { head, tail } = lampSpots(this.car.spec);
    const put = (x: number, y: number, z: number) => _g.set(x, y, z).applyQuaternion(this.rot).add(this.pos);
    _f.set(0, 0, 1).applyQuaternion(this.rot);
    const face = _f.dot(_t.copy(cam).sub(this.pos).normalize());
    const { dents } = this.car.damage;
    const ok = [dents.lamp(0), dents.lamp(1), dents.lamp(2), dents.lamp(3)];
    for (const s of head.x ? [1, -1] : [0]) {
      const i = s < 0 ? 1 : 0;
      if (face > 0 && ok[i]) { put(head.x * s, head.y, head.z + 0.03); glows.add(_g.x, _g.y, _g.z, 0.35 + 0.8 * face ** 6, 1.2 * face * k, 1.08 * face * k, 0.88 * face * k); }
      if (face < 0.2 && !this.first && ok[2 + i]) { put(tail.x * s, tail.y, tail.z - 0.03); const q = (0.5 + this.brake) * k * Math.min(1, 0.2 - face); glows.add(_g.x, _g.y, _g.z, 0.3 + this.brake * 0.14, 1.1 * q, 0.05 * q, 0.03 * q); }
    }
    if (AIR.t.z < 0.05) return;
    // 碎了一只灯，亮度减半、光偏到另一边
    const live = (ok[0] ? 1 : 0) + (ok[1] ? 1 : 0);
    put(live === 1 ? (ok[0] ? head.x : -head.x) : 0, head.y + 0.08, head.z + 0.12);
    _f.y -= 0.035;
    const n = AIR.t.z * live * 0.5;
    if (live) lights.cone(_g, _f.normalize(), 9.4 * n, 8.7 * n, 7.3 * n, 66, 0.79, 0.965, true, 100);
    if (this.brake > 0.3) { put(0, tail.y, tail.z - 0.25); lights.point(_g.x, _g.y, _g.z, 1.8 * n * this.brake, 0.07, 0.03, 8, 20); }
  }
  /** 警灯：左右交替，各闪两下 */
  flash(time: number, on: boolean, glows: Glows, lights: Lights) {
    const b = this.model.beacon;
    if (!b) return;
    const f = (time * 2.6) % 1;
    b.lamps.forEach((l, k) => {
      const lit = on && (k ? f >= 0.5 : f < 0.5) && f % 0.25 < 0.15;
      if (k) l.material.color.setRGB(lit ? 0.1 : 0.01, lit ? 0.5 : 0.03, lit ? 4.2 : 0.22); else l.material.color.setRGB(lit ? 3.4 : 0.2, lit ? 0.1 : 0.01, lit ? 0.08 : 0.01);
      if (!lit) return;
      _g.copy(l.position).applyQuaternion(this.rot).add(this.pos);
      if (k) glows.add(_g.x, _g.y + 0.05, _g.z, 1, 0.08, 0.26, 1.3); else glows.add(_g.x, _g.y + 0.05, _g.z, 1, 1.3, 0.1, 0.07);
      const n = AIR.t.z;
      if (n > 0.15) lights.point(_g.x, _g.y + 0.4, _g.z, k ? 0.1 : 2.1 * n, 0.2 * n, k ? 3.2 * n : 0.1, 22, 30);
    });
  }
  dispose() {
    this.model.root.removeFromParent();
    this.model.cockpit?.dispose();
    this.model.kit?.dispose();
    this.model.root.traverse((o) => { const m = o as unknown as { geometry?: { dispose(): void } }; m.geometry?.dispose(); });
  }
}
const _g = new Vector3();
const _f = new Vector3();
const _t = new Vector3();
