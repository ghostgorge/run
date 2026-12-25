import { Quaternion, Vector3 } from 'three';
import type { Glows } from '../fx/Glows';
import { damp } from '../core/math';
import { STEP_DT } from '../core/physics';
import { createVehicleModel, type VehicleModel } from './models';
import type { VehiclePhysics } from './VehiclePhysics';

/** 把物理状态映射到车模：插值姿态、车轮、灯光、仪表 */
export class VehicleView {
  readonly model: VehicleModel;
  readonly pos = new Vector3();
  readonly rot = new Quaternion();
  lights = true;
  private brake = 0;

  constructor(readonly car: VehiclePhysics, color: number) { this.model = createVehicleModel(car.spec, color); }

  update(alpha: number, dt: number) {
    const { car, model: m } = this;
    const s = car.spec;
    this.pos.lerpVectors(car.prevPos, car.pos, alpha);
    this.rot.slerpQuaternions(car.prevRot, car.rot, alpha);
    m.root.position.copy(this.pos);
    m.root.quaternion.copy(this.rot);
    const lag = (alpha - 1) * STEP_DT;
    if (s.bike) {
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
      if (m.fork) m.fork.rotation.y = 0;
      if (m.rider) { m.rider.rotation.z = car.lean * 0.12; m.rider.position.z = 0; }
    } else {
      car.wheels.forEach((w, i) => {
        const g = m.wheels[i];
        g.position.set(w.hard.x, w.hard.y - w.length, w.hard.z);
        g.rotation.set(0, 0, 0);
        g.rotateY(w.steer);
        g.rotateX(w.spin + w.spinRate * lag);
        g.scale.set(w.flat ? 1.22 : 1, w.flat ? 0.84 : 1, w.flat ? 0.84 : 1);
      });
    }
    this.brake = damp(this.brake, car.braking > 0.05 || car.handbrake ? 1 : 0, 24, dt);
    m.mats.tail.emissiveIntensity = (this.lights ? 0.45 : 0.08) + this.brake * 4.2;
    m.mats.head.emissiveIntensity = this.lights ? 2.2 : 0.12;
    const c = m.cockpit;
    if (c?.group.visible) {
      c.wheel.rotation.z = -car.steer * 5.2;
      const A = (Math.PI * 3) / 4;
      c.speed.rotation.z = -A + Math.min(1, car.kmh / (s.topSpeed * 1.08)) * A * 2;
      c.rpm.rotation.z = -A + Math.min(1, car.rpm) * A * 2;
    }
  }
  /** 警灯：左右交替，各闪两下 */
  flash(time: number, on: boolean, glows: Glows) {
    const b = this.model.beacon;
    if (!b) return;
    const f = (time * 2.6) % 1;
    b.lamps.forEach((l, k) => {
      const lit = on && (k ? f >= 0.5 : f < 0.5) && f % 0.25 < 0.15;
      if (k) l.material.color.setRGB(lit ? 0.1 : 0.01, lit ? 0.5 : 0.03, lit ? 4.2 : 0.22); else l.material.color.setRGB(lit ? 3.4 : 0.2, lit ? 0.1 : 0.01, lit ? 0.08 : 0.01);
      if (!lit) return;
      _g.copy(l.position).applyQuaternion(this.rot).add(this.pos);
      if (k) glows.add(_g.x, _g.y + 0.05, _g.z, 1, 0.08, 0.26, 1.3); else glows.add(_g.x, _g.y + 0.05, _g.z, 1, 1.3, 0.1, 0.07);
    });
  }
  dispose() {
    this.model.root.removeFromParent();
    this.model.root.traverse((o) => { const m = o as unknown as { geometry?: { dispose(): void } }; m.geometry?.dispose(); });
  }
}
const _g = new Vector3();
