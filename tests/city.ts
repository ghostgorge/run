import { MeshBasicMaterial, Vector3 } from 'three';
import { Driver, Path } from '../src/ai/Driver';
import { LaneGraph } from '../src/ai/LaneGraph';
import { Batcher } from '../src/core/geo';
import { makeRng, type Rng } from '../src/core/math';
import { Physics } from '../src/core/physics';
import { ParkedCars } from '../src/game/ParkedCars';
import { Pursuit, type PursuitEvents } from '../src/police/Pursuit';
import { Traffic } from '../src/traffic/Traffic';
import { specOf, type VehicleId } from '../src/vehicle/specs';
import { type DriveInput, VehiclePhysics } from '../src/vehicle/VehiclePhysics';
import { buildBuildings } from '../src/world/buildings';
import { buildDocks } from '../src/world/docks';
import { buildShops, findShops } from '../src/world/sprayShops';
import { makeFields } from '../src/world/fields';
import { lanePose } from '../src/world/lanes';
import { RoadNetwork } from '../src/world/network';
import { buildProps } from '../src/world/props';
import { buildRoadMeshes } from '../src/world/roadMesh';
import { Terrain } from '../src/world/terrain';

/** 完整城市，不含画面 */
export async function buildCity() {
  const net = new RoadNetwork();
  const terrain = new Terrain(net);
  const batch = new Batcher();
  const roads = buildRoadMeshes(net, terrain, batch);
  const b = buildBuildings(net, terrain, batch);
  const docks = buildDocks(terrain, batch, b.feet);
  const shops = findShops(net, b.feet);
  const spray = buildShops(shops, batch);
  const mat = new MeshBasicMaterial();
  const mats = new Proxy({}, { get: () => mat }) as Record<string, MeshBasicMaterial>;
  const props = buildProps(net, terrain, b.feet, makeFields(net, terrain), batch, mats);
  const physics = await Physics.create();
  physics.addTerrain(terrain);
  physics.addSoup(roads.asphalt, 'asphalt');
  physics.addSoup(roads.dirt, 'dirt');
  physics.addBoxes([...roads.boxes, ...b.boxes, ...props.boxes, ...docks.boxes, ...spray.boxes]);
  physics.addCylinders([...b.cyls, ...props.trees, ...docks.cyls]);
  const parked = new ParkedCars(physics, props.parked);
  physics.world.step();
  const graph = new LaneGraph(net);
  graph.settle((x, y, z) => physics.groundY(x, y, z));
  return { net, physics, parked, graph, bushes: props.bushes, crowns: props.crowns, boxes: props.boxes, feet: b.feet, shops, props: props.props, trees: props.trees, spots: props.parked };
}
export type City = Awaited<ReturnType<typeof buildCity>>;

/** 一场无画面的追逐：玩家可以是机器人，也可以直接给操作 */
export class Chase {
  readonly traffic: Traffic;
  readonly pursuit: Pursuit;
  readonly player: VehiclePhysics;
  readonly bot: Driver;
  readonly log: string[] = [];
  readonly count = { popped: 0, busted: 0, escaped: 0, wrecked: 0, blocks: 0, hits: 0, spotted: 0, lost: 0, traffic: 0 };
  time = 0;
  botSpeed = 30;
  private readonly rand: Rng;
  private replan = 0;

  constructor(readonly city: City, vehicle: VehicleId, road: string, t = 0.5, dir: 1 | -1 = 1, traffic = 24, seed = 7) {
    this.rand = makeRng(seed);
    const { net, physics, graph } = city;
    this.traffic = new Traffic(physics, graph);
    this.traffic.target = traffic;
    this.player = new VehiclePhysics(physics, specOf(vehicle));
    const r = net.road(road);
    const p = lanePose(net, r, r.length * t, 0, dir);
    this.player.place(p.x, p.y + 0.05, p.z, p.yaw);
    this.bot = new Driver(this.player);
    const c = this.count;
    const on: PursuitEvents = {
      radio: (s) => this.log.push(`${this.time.toFixed(0)}s ${s}`), stars: (n) => this.log.push(`${this.time.toFixed(0)}s ★${n}`), lost: () => c.lost++, spotted: () => c.spotted++, escaped: () => c.escaped++, busted: () => c.busted++,
      popped: (n) => { c.popped += n; }, unitHit: () => c.hits++, unitWrecked: () => c.wrecked++, block: () => c.blocks++,
    };
    const see = new Vector3();
    this.pursuit = new Pursuit(physics, graph, net, this.traffic, city.parked.cars, on, (q) => { see.copy(q).sub(this.player.pos); return see.dot(this.player.fwd) > see.length() * 0.68; }, seed);
    this.traffic.onHit = (_c, by, v) => { if (by === this.player) { c.traffic++; if (v > 4) this.pursuit.crime('hitCar', this.player, Math.min(1.6, v / 12)); } };
    this.traffic.refill(this.player.pos);
  }
  /** 机器人司机：在路网上随机找目的地 */
  drive(): DriveInput {
    const { graph } = this.city;
    const p = this.player;
    if ((this.replan -= 1 / 60) <= 0 || this.bot.remaining < 25) {
      this.replan = 60;
      const yaw = Math.atan2(p.fwd.x, p.fwd.z);
      const s = graph.locate(p.pos.x, p.pos.z, p.pos.y, yaw);
      for (const q of graph.sample(p.pos.x, p.pos.z, 250, 700, 6, this.rand)) {
        const r = s && graph.route([{ spot: s, extra: 0 }], [{ link: q.link, s: q.s, dist: 0 }]);
        const path = r && Path.fromLinks(r.links, r.from, r.to, 10, 30, 2000);
        if (path) { this.bot.follow(path); break; }
      }
    }
    if (Math.round(this.time * 60) % 6 === 0) {
      const o = this.traffic.cars.map((c) => ({ x: c.nowPos.x, y: c.nowPos.y, z: c.nowPos.z, r: 1.2 })).concat(this.pursuit.units.map((u) => ({ x: u.car.pos.x, y: u.car.pos.y, z: u.car.pos.z, r: 1 })));
      this.bot.avoid(o);
    }
    this.bot.onPath(this.botSpeed);
    return this.bot.input;
  }
  step(input: DriveInput | null = null) {
    const { physics, parked } = this.city;
    const u = this.pursuit.units;
    this.pursuit.pre(this.player);
    this.traffic.pre([this.player, ...u.map((q) => q.car)], u.filter((q) => q.siren).map((q) => q.car.pos));
    this.player.pre(input ?? this.drive());
    physics.world.step();
    this.player.post();
    this.traffic.post();
    this.pursuit.post(this.player);
    parked.update(1 / 60, this.player.pos);
    this.traffic.update(1 / 60, this.player.pos, (q) => { const d = q.clone().sub(this.player.pos); return d.dot(this.player.fwd) > d.length() * 0.68; });
    this.pursuit.update(1 / 60, this.player);
    this.time += 1 / 60;
  }
  run(seconds: number, input: DriveInput | null = null, each?: () => boolean | void) {
    for (let i = 0; i < seconds * 60; i++) { this.step(input); if (each?.()) return true; }
    return false;
  }
  dispose() { this.pursuit.reset(); this.traffic.clear(); this.player.dispose(); }
}
