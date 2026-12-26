import { PerspectiveCamera, Scene, Vector3 } from 'three';
import { makeRng } from '../src/core/math';
import type { FootInput } from '../src/foot/Player';
import { REST_INPUT } from '../src/foot/Player';
import type { Game } from '../src/game/Game';
import { PARKED, type Ride, Rides } from '../src/game/Rides';
import { Street } from '../src/game/Street';
import { Pursuit, type PursuitEvents } from '../src/police/Pursuit';
import { Traffic } from '../src/traffic/Traffic';
import { specOf, type VehicleId } from '../src/vehicle/specs';
import type { DriveInput } from '../src/vehicle/VehiclePhysics';
import { lanePose } from '../src/world/lanes';
import type { City } from './city';
import { IDLE } from './helpers';

/** 什么方法都接得住，什么都不做 */
const mute = <T>(seen?: string[]) => new Proxy({}, { get: (_t, k) => (...a: unknown[]) => { seen?.push([String(k), ...a.filter((v) => typeof v === 'string')].join(' ')); } }) as T;
const pen = new Proxy({}, { get: () => () => ({ addColorStop() {}, width: 10 }), set: () => true });
Object.assign(globalThis, { document: { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => pen }) } });

/** 一场无画面的街头戏：真实的城市、警察、车流，玩家由测试操作 */
export class Scenario {
  readonly street: Street;
  readonly pursuit: Pursuit;
  readonly traffic: Traffic;
  readonly rides: Rides;
  readonly ui: string[] = [];
  readonly log: string[] = [];
  readonly g: Game;
  /** 'caught' | 'down' */
  over: string | null = null;
  time = 0;
  shots = 0;
  drive: DriveInput = { ...IDLE };
  private ride: Ride;

  constructor(readonly city: City, road: string, t = 0.5, traffic = 0, seed = 7, vehicle: VehicleId = 'sedan') {
    const { physics, graph, net, parked } = city;
    const rand = makeRng(seed);
    // 步行部分有几处用 Math.random，测试里固定下来
    Math.random = makeRng(seed + 100);
    this.traffic = new Traffic(physics, graph);
    this.traffic.target = traffic;
    this.rides = new Rides(physics, new Scene());
    const spec = specOf(vehicle);
    this.ride = this.rides.make(spec, spec.colors[0]);
    const r = net.road(road);
    const p = lanePose(net, r, r.length * t, 0, 1);
    this.car.place(p.x, p.y + 0.05, p.z, p.yaw);
    void rand;
    const on: PursuitEvents = {
      radio: (s) => this.log.push(s), stars: (n) => this.log.push(`★${n}`), lost: () => undefined, spotted: () => undefined, escaped: () => this.log.push('escaped'),
      busted: () => { this.over = 'caught'; }, popped: () => undefined, unitHit: () => undefined, unitWrecked: () => undefined, block: () => undefined,
      shoot: (o, a, d) => { this.shots++; this.street.enemyFire(o, a, d); },
    };
    this.pursuit = new Pursuit(physics, graph, net, this.traffic, parked.cars, on, (q) => this.visible(q), seed);
    const self = this;
    this.g = {
      physics, net, parked, traffic: this.traffic, pursuit: this.pursuit, rides: this.rides, world: { net, bushes: city.bushes },
      chatter: mute(), radio: (s: string) => this.log.push(s), audio: mute(), fx: mute(), ui: mute(this.ui), glows: mute(), breakables: mute(), fleet: { visible: (q: Vector3) => self.visible(q) },
      input: { rumble() {}, takeLook: () => ({ x: 0, y: 0 }), moveX: 0, moveY: 0, sprint: false, aim: false, fire: false, usingPad: false },
      rig: { camera: new PerspectiveCamera(64, 1.6), get heading() { return Math.atan2(self.car.fwd.x, self.car.fwd.z); }, snap() {}, bump() {}, inside: false, setView() {} },
      get car() { return self.car; },
      get me() { return self.me; },
      setRide: (q: Ride) => { this.rides.leave(this.ride); this.ride = q; },
      blendFrom() {},
      fail: (caught: boolean) => { this.over = caught ? 'caught' : 'down'; },
    } as unknown as Game;
    this.street = new Street(this.g);
    if (traffic) this.traffic.refill(this.car.pos);
    this.step();
  }
  get car() { return this.ride.car; }
  get player() { return this.street.player; }
  get me() { return this.street?.on ? this.street.player : this.car; }
  get officers() { return this.pursuit.squad.officers; }
  private visible(q: Vector3) {
    const { pos, fwd } = this.me;
    const d = q.clone().sub(pos);
    return d.dot(fwd) > d.length() * 0.68;
  }
  /** 步行操作；不写的项为松开 */
  hold(o: Partial<FootInput> = {}) { this.street.override = { ...REST_INPUT, yaw: this.street.cam.yaw, target: undefined, ...o }; if (!('target' in o)) delete this.street.override.target; }
  step() {
    const dt = 1 / 60;
    const { street, pursuit, traffic, rides, car } = this;
    const { physics, parked } = this.city;
    if (street.on) { street.controls(dt, !this.over); street.camera(dt, 1); }
    street.pre();
    pursuit.pre(this.me, street.boxes);
    traffic.pre([car, ...pursuit.units.map((u) => u.car), ...rides.left.map((r) => r.car)], []);
    car.pre(street.on ? PARKED : this.drive);
    rides.pre();
    physics.world.step();
    this.car.post();
    rides.post();
    traffic.post();
    pursuit.post(this.me);
    street.step(!this.over);
    parked.update(dt, this.me.pos);
    traffic.update(dt, this.me.pos, (q) => this.visible(q));
    pursuit.update(dt, this.me);
    if (street.on) street.crowd.update(dt, this.me.pos, this.me.vel, (q) => this.visible(q));
    this.time += dt;
  }
  run(seconds: number, each?: () => boolean | void) {
    for (let i = 0; i < seconds * 60; i++) { this.step(); if (each?.()) return true; }
    return false;
  }
  /** 直接把人放到某处 */
  put(x: number, z: number, yaw = 0, y = 12) {
    const g = this.city.physics.groundY(x, y, z);
    if (g === null) throw new Error('脚下没有地面');
    if (!this.street.on) this.street.door();
    this.player.place(x, g, z, yaw);
    this.street.cam.snap(this.player, yaw);
    this.hold({ yaw });
  }
  /** 朝某点走，返回是否走到 */
  walk(x: number, z: number, seconds: number, sprint = true) {
    return this.run(seconds, () => {
      const dx = x - this.player.pos.x;
      const dz = z - this.player.pos.z;
      const l = Math.hypot(dx, dz);
      if (l < 0.4) { this.hold(); return true; }
      this.hold({ x: dx / l, z: dz / l, yaw: Math.atan2(dx, dz), sprint: sprint && l > 3 });
      return false;
    });
  }
  /** 镜头对准某点 */
  aimAt(at: Vector3, fire = false) {
    const c = this.g.rig.camera.position;
    const dx = at.x - c.x;
    const dz = at.z - c.z;
    this.hold({ yaw: Math.atan2(dx, dz), pitch: Math.atan2(at.y - c.y, Math.hypot(dx, dz)), aim: true, fire });
  }
  dispose() {
    this.pursuit.reset();
    this.traffic.clear();
    this.street.reset();
    this.street.player.walker.dispose();
    this.rides.clear();
    this.ride.view.dispose();
    this.ride.car.dispose();
  }
}
