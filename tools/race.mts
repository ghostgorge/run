import { buildCity } from '../tests/city';
import { Traffic } from '../src/traffic/Traffic';
import { Course } from '../src/race/Course';
import { Race } from '../src/race/Race';
import { TRACKS } from '../src/race/tracks';
import { VehiclePhysics } from '../src/vehicle/VehiclePhysics';
import { specOf } from '../src/vehicle/specs';
import { makeRng } from '../src/core/math';
import { Vector3 } from 'three';
const ids = (process.argv[2] ?? '').split(',').filter(Boolean);
const density = Number(process.argv[3] ?? 10);
const city = await buildCity();
for (const t of TRACKS) {
  if (ids.length && !ids.includes(t.id)) continue;
  const course = new Course(city.net, t, city.parked.cars.map((c) => c.pos));
  const traffic = new Traffic(city.physics, city.graph);
  traffic.target = density;
  const me = new VehiclePhysics(city.physics, specOf('sport'));
  me.place(0, 300, 0, 0);
  const cars = ['sport', 'sedan', 'sport', 'suv', 'pickup'] as const;
  const field = cars.map((variant, i) => ({ name: 'R' + i, variant, color: 0, skill: 1 - i * 0.035, rating: 1000 }));
  const race = new Race(city.physics, course, me, field, 5, { count() {}, lap() {}, passed() {}, home(r) { console.log('   ', r.name, r.entry!.variant, r.time.toFixed(1), 's  avg', ((course.total / r.time) * 3.6).toFixed(0), 'km/h  resets', r.racer!.resets); }, finish() {} }, makeRng(5));
  race.ease = 0;
  console.log(t.id, course.total | 0, 'm');
  const lead = new Vector3();
  traffic.refill(lead.set(course.x[race.me.i], 9, course.z[race.me.i]));
  const top: number[] = race.runners.map(() => 0); const crash: number[] = race.runners.map(() => 0);
  let last = race.runners.map(() => 0);
  const t0 = Date.now();
  for (let k = 0; k < 60 * 400; k++) {
    me.place(0, 300, 0, 0);
    const cs = race.runners.filter((r) => r.racer).map((r) => r.racer!.car);
    const first = race.order.find((r) => r.racer && !r.time) ?? race.runners[0];
    lead.copy(first.racer!.car.pos);
    const obs = traffic.cars.map((c) => ({ x: c.nowPos.x, y: c.nowPos.y, z: c.nowPos.z, r: 1.1, vx: c.mode === 'drive' ? Math.sin(2 * Math.atan2(c.nowRot.y, c.nowRot.w)) * c.v : 0, vz: c.mode === 'drive' ? Math.cos(2 * Math.atan2(c.nowRot.y, c.nowRot.w)) * c.v : 0 })).concat(city.parked.cars.filter((c) => c.pos.distanceTo(lead) < 300).map((c) => ({ x: c.pos.x, y: c.pos.y, z: c.pos.z, r: 0.95, vx: 0, vz: 0 })));
    race.pre(obs);
    traffic.pre(cs, process.env.HORN ? cs.map((c) => c.pos) : []);
    city.physics.world.step();
    traffic.post();
    race.post(() => false, (r, n) => { if (n > 4) { crash[r.id]++; if (process.env.V) console.log('  crash', r.entry.name, n.toFixed(1), 'at', r.car.pos.x | 0, r.car.pos.z | 0, 't', race.time.toFixed(1)); } });
    traffic.update(1 / 60, lead, () => false);
    race.runners.forEach((r, i) => { if (r.racer) { top[i] = Math.max(top[i], r.racer.car.kmh); if (r.racer.resets !== last[i]) { last[i] = r.racer.resets; if (process.env.V) console.log('  reset', r.name, 's', r.s | 0, 't', race.time.toFixed(1)); } } });
    if (race.runners.every((r) => r.me || r.time)) break;
  }
  console.log('  top', top.map((v) => v | 0).join(' '), ' crashes', crash.join(' '), ' unfinished', race.runners.filter((r) => !r.me && !r.time).map((r) => `${r.name}@${r.s | 0}`).join(' '), ((Date.now() - t0) / 1000).toFixed(0), 's');
  race.dispose(); traffic.clear(); me.dispose();
}
process.exit(0);
