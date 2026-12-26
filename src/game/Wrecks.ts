import { t } from '../core/lang';
import { Color, Vector3 } from 'three';
import { clamp01, makeRng } from '../core/math';
import { STEP_DT } from '../core/physics';
import type { PoliceUnit } from '../police/PoliceUnit';
import type { TrafficCar } from '../traffic/Traffic';
import { Dents } from '../vehicle/damage';
import type { VehicleSpec } from '../vehicle/specs';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';
import type { Body } from './carBody';
import type { Game } from './Game';
import type { Parked } from './ParkedCars';
import type { Ride } from './Rides';

/** 起火到爆炸的秒数 */
const FUSE = 7;
const CHAR = new Color(0x0d0c0b);
const RADIUS = 9;
interface Fire { pos: Vector3; body: Body; spec: VehicleSpec; t: number; fuse: number; blame: boolean; live: () => boolean; char: () => void; car?: VehiclePhysics; mine?: Ride }

const _v = new Vector3();
const _d = new Vector3();
const _u = new Vector3();
const UP = new Vector3(0, 1, 0);
const ZERO = new Vector3();

/** 车辆损坏的后果：冒烟、起火、爆炸，以及被波及的车和人 */
export class Wrecks {
  readonly fires: Fire[] = [];
  private readonly rng = makeRng(404);
  private puff = 0;
  /** 有车正在烧：离得最近的有多近，给声音用 */
  near = 0;
  constructor(private readonly g: Game) {}
  clear() { this.fires.length = 0; }

  private burning(body: Body) { return this.fires.some((f) => f.body === body); }
  private light(f: Omit<Fire, 't'>) { if (!this.burning(f.body)) this.fires.push({ ...f, t: 0 }); }
  /** 开着的或丢下的车起火 */
  ride(r: Ride, fuse = FUSE) {
    const { car } = r;
    this.light({ pos: car.pos, body: car.body, spec: car.spec, fuse, blame: true, car, mine: r, live: () => !car.damage.dead && car.damage.hp <= 0 && (r === this.g.ride || this.g.rides.left.includes(r)), char: () => { car.damage.dead = true; car.damage.dents.burnt = 1; r.view.model.setColor(CHAR.getHex()); r.siren = false; } });
  }
  unit(u: PoliceUnit, blame: boolean, fuse = 3 + this.rng() * 3) {
    const { car } = u;
    this.light({ pos: car.pos, body: car.body, spec: car.spec, fuse, blame, car, live: () => this.g.pursuit.units.includes(u) && !car.damage.dead, char: () => { car.damage.dead = true; car.damage.dents.burnt = 1; u.item.color.copy(CHAR); if (u.role !== 'dead') { u.hp = 0; this.g.pursuit.shot(u, 1, this.g.me); } } });
  }
  civil(c: TrafficCar | Parked, blame: boolean, fuse = 3 + this.rng() * 3) {
    c.dents ??= new Dents();
    this.light({ pos: c.pos, body: c.body, spec: c.spec, fuse, blame, live: () => (this.g.traffic.cars.includes(c as TrafficCar) || this.g.parked.cars.includes(c as Parked)) && !c.dents?.burnt, char: () => { c.dents!.burnt = 1; c.color.copy(CHAR); c.dark = true; } });
  }

  /** 别人的车（车流、停放）挨了撞击或子弹；at 为世界坐标，dir 为受力方向 */
  strike(c: TrafficCar | Parked, at: Vector3, dir: Vector3, k: number, blame: boolean) {
    const q = c.rot.clone().invert();
    c.dents ??= new Dents();
    c.dents.hit(c.spec, _v.copy(at).sub(c.pos).applyQuaternion(q), _d.copy(dir).applyQuaternion(q), k);
    this.wear(c, Math.max(0, k - 7) * 3.4, blame);
  }
  wear(c: TrafficCar | Parked, loss: number, blame: boolean) {
    if (c.dents?.burnt) return;
    c.hp = (c.hp ?? 100) - loss;
    if (c.hp > 0) return;
    if ('mode' in c) { if (c.mode === 'drive') this.g.traffic.blast(c); c.wrecked = true; }
    this.civil(c, blame);
  }
  /** 撞上来时，把旁边的车也撞瘪 */
  rub(car: VehiclePhysics, blame: boolean) {
    if (car.impact < 2.4) return;
    const at = _u.copy(car.hitAt).applyQuaternion(car.rot).add(car.pos);
    const push = car.impactDir.clone().negate();
    const pick = (list: readonly (TrafficCar | Parked)[]) => {
      for (const c of list) {
        if (Math.abs(c.pos.x - at.x) + Math.abs(c.pos.z - at.z) > 7) continue;
        const q = c.rot.clone().invert();
        const l = _v.copy(at).sub(c.pos).applyQuaternion(q);
        if (Math.abs(l.x) < c.spec.width / 2 + 0.45 && Math.abs(l.z) < c.spec.length / 2 + 0.45 && Math.abs(l.y) < 3) this.strike(c, at.clone(), push, car.impact * Math.min(1.6, car.spec.mass / c.spec.mass) * 1.1, blame);
      }
    };
    pick(this.g.traffic.cars);
    pick(this.g.parked.cars);
  }

  /** 每个物理步 */
  step() {
    const { g } = this;
    const { car } = g;
    const { damage } = car;
    car.health = damage.power;
    car.pull = damage.pull;
    if (!damage.dead && damage.hp <= 0 && !this.burning(car.body)) {
      this.ride(g.ride);
      if (g.pursuit.wanted.stars) g.sky.beat('burning');
      if (!g.street.on) { g.ui.alert(car.hull ? t('船着火了') : t('车着火了'), car.hull ? t('按 F 跳船，{0} 秒后会爆炸', FUSE) : t('按 F 下车跑开，{0} 秒后会爆炸', FUSE)); g.audio.ignite(); }
    }
    for (const r of g.rides.left) if (!r.car.damage.dead && r.car.damage.hp <= 0) this.ride(r);
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      if (!f.live()) { if (f.car && f.car.damage.hp > 0) f.car.damage.fire = 0; this.fires.splice(i, 1); continue; }
      // 掉进水里火就灭了
      if (f.pos.y < -0.4) { this.fires.splice(i, 1); if (f.car) { f.car.damage.fire = 0; f.car.damage.hp = Math.max(f.car.damage.hp, 4); } continue; }
      f.t += STEP_DT;
      if (f.car) f.car.damage.fire = f.t;
      if (f.t >= f.fuse) { this.fires.splice(i, 1); f.char(); this.explode(f.pos.clone(), f.blame, f); }
    }
  }

  /** 每帧：烟和火 */
  update(dt: number) {
    const { g } = this;
    this.near = 0;
    const flicker = 0.75 + Math.random() * 0.5;
    for (const f of this.fires) {
      const d = f.pos.distanceTo(g.me.pos);
      this.near = Math.max(this.near, 1 - d / 45);
      const k = Math.min(1, 0.4 + f.t / f.fuse);
      if (d < 130) g.lights.point(f.pos.x, f.pos.y + 1.4, f.pos.z, 4.6 * k * flicker, 2 * k * flicker, 0.55 * k, 15, 12);
    }
    if ((this.puff += dt) < 0.06) return;
    this.puff = 0;
    const nose = (pos: Vector3, rot: { x: number; y: number; z: number; w: number }, s: VehicleSpec) => _v.set((Math.random() - 0.5) * s.width * 0.4, s.height * (s.bike ? 0.5 : 0.6), s.bike ? 0.1 : s.axleF).applyQuaternion(rot as never).add(pos);
    for (const f of this.fires) {
      if (f.pos.distanceTo(g.me.pos) > 150) continue;
      const r = f.body.rotation();
      g.fx.flame(nose(f.pos, r, f.spec), f.car?.vel ?? ZERO, 0.5 + (0.6 * f.t) / f.fuse);
    }
    const wisp = (car: VehiclePhysics, left: number) => {
      if (left > 45 || car.damage.fire > 0 || Math.random() > 0.9 - left * 0.012) return;
      const at = nose(car.pos, car.rot, car.spec);
      if (left > 22) g.fx.steam(at, car.vel); else g.fx.smolder(at, 0.75);
    };
    if (!g.car.damage.dead) wisp(g.car, g.car.damage.hp);
    for (const r of g.rides.left) if (!r.car.damage.dead) wisp(r.car, r.car.damage.hp);
    for (const u of g.pursuit.units) if (u.dist < 110 && u.role !== 'dead') wisp(u.car, (u.hp / u.max) * 100);
    // 烧完的壳子还在冒烟
    for (const r of [g.ride, ...g.rides.left]) if (r.car.damage.dead && Math.random() < 0.6) g.fx.smolder(nose(r.car.pos, r.car.rot, r.car.spec));
    for (const c of [...g.parked.cars, ...g.traffic.cars]) if (c.dents?.burnt && Math.random() < 0.5 && c.pos.distanceTo(g.me.pos) < 130) g.fx.smolder(nose(c.pos, c.rot, c.spec));
  }

  explode(at: Vector3, blame: boolean, from?: Fire) {
    const { g } = this;
    const p = at.clone().setY(at.y + 0.6);
    const far = p.distanceTo(g.me.pos);
    g.fx.explode(p);
    g.lights.flash(p.x, p.y + 1.6, p.z, 26, 13, 4.5, 38, 0.55);
    g.audio.boom(far);
    g.rig.bump(Math.max(0, 1.1 - far / 45));
    g.input.rumble(Math.max(0, 1 - far / 40), 0.8, 420);
    if (from) this.toss(from.body, p, 0.2, 5.2);
    const reach = (q: Vector3) => clamp01(1 - q.distanceTo(p) / RADIUS);
    for (const u of [...g.pursuit.units]) {
      const k = reach(u.car.pos);
      if (k <= 0 || u.car === from?.car) continue;
      this.toss(u.car.body, p, k, 6);
      this.scar(u.car.damage.dents, u.car, p, k);
      const was = u.role;
      if (blame) g.pursuit.shot(u, 62 * k, g.me); else u.hp -= 62 * k;
      if (u.hp <= 0 && was !== 'dead') this.unit(u, blame, 1 + this.rng() * 2.5);
    }
    for (const c of [...g.traffic.cars]) {
      const k = reach(c.pos);
      if (k <= 0 || c.body === from?.body) continue;
      g.traffic.blast(c);
      this.toss(c.body, p, k, 6);
      this.strike(c, p, _d.copy(c.pos).sub(p).normalize().clone(), 5 + k * 16, blame);
      this.wear(c, 45 * k, blame);
    }
    for (const c of g.parked.cars) {
      const k = reach(c.pos);
      if (k <= 0 || c.body === from?.body) continue;
      this.toss(c.body, p, k, 5);
      this.strike(c, p, _d.copy(c.pos).sub(p).normalize().clone(), 5 + k * 16, blame);
      this.wear(c, 45 * k, blame);
    }
    for (const r of [g.ride, ...g.rides.left]) {
      const k = reach(r.car.pos);
      if (k <= 0 || r === from?.mine) continue;
      this.toss(r.car.body, p, k, 5);
      this.scar(r.car.damage.dents, r.car, p, k);
      r.car.damage.shot(34 * k);
    }
    // 人
    if (g.street.on) {
      const k = reach(g.street.player.pos);
      if (k > 0) {
        _d.copy(g.street.player.pos).sub(p).setY(0).normalize();
        g.street.player.walker.knock(_d.x * 9 * k, 2 + 3 * k, _d.z * 9 * k, 1.2 + k);
        g.street.player.hurt(150 * k * k + 12 * k, p);
      }
    } else if (from?.car === g.car) g.street.burnUp();
    for (const o of [...g.pursuit.squad.officers]) {
      const k = reach(o.pos);
      if (k > 0 && !o.dead) g.pursuit.wound(o, 230 * k, _d.copy(o.pos).sub(p).setY(0.3).normalize(), g.me);
    }
    for (const c of g.street.crowd.list) if (reach(c.walker.pos) > 0.15 && c.walker.down <= 0) g.street.crowd.drop(c, _d.copy(c.walker.pos).sub(p).setY(0.3).normalize());
    g.street.crowd.panic(p.x, p.z, 90);
    g.pursuit.squad.hear(p.x, p.z, 140);
    if (blame) g.pursuit.crime('blast', g.me);
    g.sky.beat('blast');
  }
  private scar(d: Dents, car: VehiclePhysics, p: Vector3, k: number) {
    if (car.spec.bike) return;
    const q = car.rot.clone().invert();
    const l = _v.copy(p).sub(car.pos).applyQuaternion(q);
    d.hit(car.spec, l, _d.copy(l).negate().normalize(), 4 + k * 18);
    d.side.w = Math.min(1, d.side.w + k * 0.9);
  }
  private toss(body: Body, p: Vector3, k: number, v: number) {
    if (!body.isDynamic()) return;
    const t = body.translation();
    const m = body.mass();
    _d.set(t.x - p.x, 0, t.z - p.z);
    if (_d.lengthSq() < 0.05) _d.set(this.rng() - 0.5, 0, this.rng() - 0.5);
    _d.normalize().multiplyScalar(v * 0.7 * k).addScaledVector(UP, v * (k > 0.21 ? 0.6 * k : 1));
    body.applyImpulseAtPoint({ x: _d.x * m, y: _d.y * m, z: _d.z * m }, { x: t.x + (this.rng() - 0.5) * 0.9, y: t.y + 0.4, z: t.z + (this.rng() - 0.5) * 1.6 }, true);
  }
}
