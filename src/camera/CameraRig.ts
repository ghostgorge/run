import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { PHONE } from '../core/device';
import { clamp, damp, dampAngle, lerp, smoothstep, wrapAngle } from '../core/math';
import { GROUPS, type Physics, RAPIER } from '../core/physics';
import { settings } from '../core/settings';
import type { VehicleModel } from '../vehicle/models';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';
import { WATER_Y } from '../world/layout';

export type ViewId = 'near' | 'far' | 'inside' | 'hood' | 'cinema' | 'aerial';
export const VIEWS: { id: ViewId; name: string }[] = [
  { id: 'near', name: '近追尾' }, { id: 'far', name: '远追尾' }, { id: 'inside', name: '车内' }, { id: 'hood', name: '引擎盖' }, { id: 'cinema', name: '电影' }, { id: 'aerial', name: '航拍' },
];

const _a = new Vector3();
const _b = new Vector3();
const _q = new Quaternion();
const _z = new Vector3(0, 0, 1);
const _flip = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);

/**
 * 手机屏幕又扁又宽：视角收窄一些、镜头退远一些，车占的地方小、前面的路看得多，两边也不会拉变形。
 * 三档远近：系数乘车长。
 */
const REACH = [1.42, 1.78, 2.2];

export class CameraRig {
  readonly camera = new PerspectiveCamera(62, 1, 0.3, 4000);
  view: ViewId = 'near';
  private yaw = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private idle = 9;
  private dist = 6;
  private height = 0;
  private shake = 0;
  /** 喷氮气：视野一下拉开 */
  kick = 0;
  private kicked = 0;
  private back = 0;
  private readonly focus = new Vector3();
  private readonly cineFrom = new Vector3();
  private cineTime = 0;
  private cineKind = 0;
  private readonly air = new Vector3();
  private time = 0;
  private boom = 0;

  constructor(private readonly physics: Physics) {}

  get inside() { return this.view === 'inside'; }
  /** 镜头的水平朝向 */
  get heading() { this.camera.getWorldDirection(_a); return Math.atan2(_a.x, _a.z); }
  cycle() {
    const i = VIEWS.findIndex((v) => v.id === this.view);
    this.setView(VIEWS[(i + 1) % VIEWS.length].id);
    return VIEWS.find((v) => v.id === this.view)!.name;
  }
  setView(v: ViewId) {
    this.view = v;
    this.lookYaw = this.lookPitch = 0;
    this.cineTime = 0;
    this.air.set(0, -1e4, 0);
  }
  /** 立即对齐到车后（出生、复位时） */
  snap(car: VehiclePhysics) {
    this.yaw = Math.atan2(car.fwd.x, car.fwd.z);
    this.focus.copy(car.pos);
    this.height = car.pos.y;
    this.lookYaw = this.lookPitch = 0;
    this.cineTime = 0;
    this.air.set(0, -1e4, 0);
  }
  /** 手指还按着在看：先别自动转回去 */
  hold() { this.idle = 0; }
  bump(strength: number) { if (settings.shake) this.shake = Math.min(1, this.shake + strength); }

  look(x: number, y: number) {
    if (!x && !y) return;
    this.idle = 0;
    const k = 0.0024 * settings.mouse;
    this.lookYaw = wrapAngle(this.lookYaw - x * k);
    this.lookPitch = clamp(this.lookPitch + y * k * (settings.invertY ? -1 : 1), -0.45, 1.1);
  }

  /** pos / rot 为插值后的车身姿态 */
  update(dt: number, car: VehiclePhysics, model: VehicleModel, pos: Vector3, rot: Quaternion, lookBack: boolean) {
    this.time += dt;
    this.idle += dt;
    const cam = this.camera;
    const speed = Math.abs(car.speed);
    const fast = smoothstep(8, 70, speed);
    // 不动鼠标一会儿后，镜头自动回到车后
    if (this.idle > (PHONE ? 0.45 : 1.1) && speed > 3) {
      const back = PHONE ? 4.5 : 3;
      this.lookYaw = dampAngle(this.lookYaw, 0, back, dt);
      this.lookPitch = damp(this.lookPitch, 0, back, dt);
    }
    this.back = lookBack ? 1 : 0;
    const spec = car.spec;
    const heading = Math.atan2(car.fwd.x, car.fwd.z);

    let fov = 62;
    let near = 0.3;
    model.cabin.visible = model.under.visible = this.view !== 'inside';
    if (this.view === 'inside') model.enter?.();
    if (model.cockpit) model.cockpit.group.visible = this.view === 'inside';

    if (this.view === 'near' || this.view === 'far') {
      const far = this.view === 'far';
      // 甩尾时镜头跟随实际运动方向，能看见要去的地方
      const slide = car.speed > 4 ? clamp(car.sideslip, -0.7, 0.7) * 0.55 : 0;
      this.yaw = dampAngle(this.yaw, heading + slide, lerp(5.2, 7.5, fast), dt);
      this.height = damp(this.height, pos.y, 14, dt);
      const base = (PHONE ? (REACH[settings.reach] ?? REACH[1]) * (far ? 1.45 : 1) : far ? 1.75 : 1.22) * spec.length * (spec.bike ? 1.75 : spec.boat ? 0.92 : 1) + (far ? 1.6 : 0.6);
      this.boom = damp(this.boom, clamp(car.longAccel * 0.035, -0.5, 0.75), 4, dt);
      const want = base + this.boom + fast * 0.9;
      const yaw = this.yaw + this.lookYaw + this.back * Math.PI;
      const pitch = (far ? 0.25 : 0.19) + (PHONE ? 0.02 : 0) + this.lookPitch;
      const eye = spec.boat ? (far ? 2 : 1.55) : spec.height * (far ? 0.95 : 0.86);
      const head = _a.set(pos.x, this.height + eye, pos.z);
      const cp = Math.cos(pitch);
      const dir = _b.set(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
      this.dist = Math.min(this.dist + dt * 9, this.clear(head, dir, want));
      cam.position.copy(head).addScaledVector(dir, this.dist);
      const floor = this.physics.groundY(cam.position.x, cam.position.y + 2.5, cam.position.z);
      if (floor !== null && cam.position.y < floor + 0.45) cam.position.y = floor + 0.45;
      if (spec.boat) cam.position.y = Math.max(cam.position.y, WATER_Y + 0.5);
      cam.up.set(0, 1, 0);
      cam.lookAt(head.addScaledVector(dir, -4));
      // 车往上挪一点，别被底下的车速和按键挡住
      if (PHONE) cam.rotateX(-0.055);
      fov = PHONE ? lerp(52, 68, fast) : lerp(60, 78, fast);
    } else if (this.view === 'inside' || this.view === 'hood') {
      if (this.view === 'inside') { _a.copy(model.eye); if (spec.bike) _a.applyAxisAngle(_z, car.lean); }
      else _a.set(0, spec.bike ? 1.24 : spec.boat ? 1.35 : spec.height * 0.66 + (spec.height > 1.7 ? 0.24 : 0.34), spec.bike ? 0.6 : spec.boat ? spec.length * 0.16 : spec.length * 0.2);
      cam.position.copy(_a).applyQuaternion(rot).add(pos);
      _q.copy(rot).multiply(_flip);
      if (spec.bike) _q.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -car.lean * 0.55));
      _q.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), this.lookYaw + this.back * Math.PI));
      _q.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -this.lookPitch - (this.view === 'inside' ? (spec.bike ? 0.26 : spec.boat ? 0.18 : 0.07) : 0.03)));
      cam.quaternion.copy(_q);
      fov = lerp(this.view === 'inside' ? (spec.bike || spec.boat ? 74 : 68) : 64, 82, fast) - (PHONE ? 9 : 0);
      near = 0.06;
    } else if (this.view === 'cinema') {
      this.cinema(dt, car, pos);
      fov = cam.fov;
    } else {
      // 直升机式航拍：缓慢跟随，略带摇晃
      const want = _a.set(pos.x - car.fwd.x * 34 + Math.sin(this.time * 0.13) * 22, pos.y + 46, pos.z - car.fwd.z * 34 + Math.cos(this.time * 0.13) * 22);
      if (this.air.y < -999) this.air.copy(want);
      this.air.lerp(want, 1 - Math.exp(-1.1 * dt));
      const min = this.physics.groundY(this.air.x, 400, this.air.z);
      if (min !== null) this.air.y = Math.max(this.air.y, min + 16);
      cam.position.copy(this.air);
      this.focus.lerp(_b.copy(pos).addScaledVector(car.vel, 0.35), 1 - Math.exp(-3.5 * dt));
      cam.up.set(0, 1, 0);
      cam.lookAt(this.focus);
      cam.rotateZ(Math.sin(this.time * 0.7) * 0.012);
      cam.rotateX(Math.sin(this.time * 1.1) * 0.004);
      fov = 44;
    }

    this.kicked = damp(this.kicked, this.kick, this.kick ? 7 : 3, dt);
    if (this.view !== 'aerial' && this.view !== 'cinema') fov += this.kicked * 9;
    // 震动：高速路感 + 撞击
    this.shake = damp(this.shake, 0, 5, dt);
    if (settings.shake && this.view !== 'aerial' && this.view !== 'cinema') {
      const s = this.shake * 0.05 + fast * fast * 0.0016;
      cam.rotateX((Math.sin(this.time * 47) + Math.sin(this.time * 31)) * s * 0.5);
      cam.rotateY(Math.sin(this.time * 39) * s * 0.5);
    }
    if (this.view !== 'cinema') cam.fov = damp(cam.fov, fov, 5, dt);
    if (this.view === 'inside' || this.view === 'hood') cam.fov = fov;
    cam.near = near;
    cam.updateProjectionMatrix();
  }

  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  /** 沿 dir 方向最多能退多远而不穿墙 */
  reach(from: Vector3, dir: Vector3, max: number) { return this.clear(from, dir, max); }
  private clear(from: Vector3, dir: Vector3, max: number) {
    this.ray.origin = { x: from.x, y: from.y, z: from.z };
    this.ray.dir = { x: dir.x, y: dir.y, z: dir.z };
    const h = this.physics.world.castRay(this.ray, max + 0.5, true, undefined, GROUPS.ray);
    return h ? Math.max(1.6, h.timeOfImpact - 0.45) : max;
  }
  private visible(a: Vector3, b: Vector3) {
    const d = _b.copy(b).sub(a);
    const l = d.length();
    d.divideScalar(l);
    this.ray.origin = { x: a.x, y: a.y, z: a.z };
    this.ray.dir = { x: d.x, y: d.y, z: d.z };
    return !this.physics.world.castRay(this.ray, l - 0.5, true, undefined, GROUPS.ray);
  }

  /** 路边机位轮换；看不见车或车走远就换下一个 */
  private cinema(dt: number, car: VehiclePhysics, pos: Vector3) {
    const cam = this.camera;
    this.cineTime -= dt;
    const target = _a.set(pos.x, pos.y + car.spec.height * 0.5, pos.z).clone();
    const d = this.cineFrom.distanceTo(target);
    const lost = this.cineKind !== 1 && (d > 85 || (this.cineTime < 5 && !this.visible(this.cineFrom, target)));
    if (this.cineTime <= 0 || lost) {
      this.cineKind = (this.cineKind + 1) % 3;
      this.cineTime = this.cineKind === 1 ? 4 : 7;
      const dir = car.vel.lengthSq() > 9 ? car.vel.clone().setY(0).normalize() : car.fwd.clone().setY(0).normalize();
      const right = new Vector3(-dir.z, 0, dir.x);
      for (let i = 0; i < 10; i++) {
        const ahead = clamp(car.vel.length() * 1.5, 7, 46) * (1 - i * 0.07);
        const side = (i % 2 ? -1 : 1) * (4.5 + Math.random() * 6);
        const p = target.clone().addScaledVector(dir, ahead).addScaledVector(right, side);
        const g = this.physics.groundY(p.x, target.y + 12, p.z);
        if (g === null) continue;
        p.y = Math.max(g, WATER_Y) + (this.cineKind === 0 ? 0.7 + Math.random() * 1.2 : 4 + Math.random() * 5);
        this.cineFrom.copy(p);
        if (this.visible(p, target)) break;
      }
      this.focus.copy(target);
    }
    cam.up.set(0, 1, 0);
    if (this.cineKind === 1) {
      // 贴着前轮的低机位
      cam.position.copy(car.left).multiplyScalar(car.spec.width * 0.5 + 1.1).addScaledVector(car.fwd, -car.spec.length * 0.62).addScaledVector(car.up, 0.55).add(pos);
      cam.lookAt(_b.copy(pos).addScaledVector(car.fwd, 5).addScaledVector(car.up, 0.65));
      cam.fov = 58;
      this.cineFrom.copy(cam.position);
    } else {
      cam.position.copy(this.cineFrom);
      this.focus.lerp(target, 1 - Math.exp(-9 * dt));
      cam.lookAt(this.focus);
      cam.fov = damp(cam.fov, clamp(640 / Math.max(d, 8), 15, 52), 3, dt);
    }
  }
}
