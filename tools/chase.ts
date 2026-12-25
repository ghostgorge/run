/** 无画面追逐模拟，用来调警车强度：npx tsx tools/chase.ts sport,c11-c21,3,34,70（车,道路,星级,机器人车速 m/s,秒数） */
import { Chase, buildCity } from '../tests/city';
import type { VehicleId } from '../src/vehicle/specs';

const city = await buildCity();
const jobs = process.argv.slice(2).map((a) => a.split(','));
for (const [car, road, stars, speed, secs, fix] of jobs) {
  const c = new Chase(city, car as VehicleId, road, 0.5, 1, 24);
  c.botSpeed = Number(speed);
  if (Number(stars)) c.pursuit.begin(Number(stars), c.player);
  let seen = 0; let near = 0; let n = 0; let max = 0; let first = -1; let nan = 0; let jam = 0; let water = 0; let dist = 0;
  const t0 = performance.now();
  c.run(Number(secs), null, () => {
    n++;
    if (fix) c.pursuit.wanted.heat = Number(stars);
    const u = c.pursuit.units.filter((q) => q.role === 'chase');
    max = Math.max(max, c.pursuit.units.length);
    if (c.pursuit.seen) { seen++; if (first < 0) first = c.time; }
    const d = Math.min(999, ...u.map((q) => q.dist));
    if (d < 25) near++;
    dist += c.player.vel.length() / 60;
    if (u.some((q) => q.driver.jams > 1)) jam++;
    if (u.some((q) => q.car.pos.y < 0)) water++;
    if (!Number.isFinite(c.player.pos.x)) nan++;
    return c.count.busted > 0 || c.count.escaped > 0;
  });
  const ms = (performance.now() - t0) / n;
  const tr = c.traffic.cars;
  console.log(`${car} ${road} ★${stars}→${c.pursuit.wanted.stars} ${c.time.toFixed(0)}s 均速${(dist / c.time * 3.6).toFixed(0)} 首见${first.toFixed(1)}s 被看见${(seen / n * 100).toFixed(0)}% 贴身${(near / n * 100).toFixed(0)}% 最多${max}辆 卡住${(jam / n * 100).toFixed(0)}% 落水${water} NaN${nan} ${ms.toFixed(2)}ms/步`);
  console.log('  ', JSON.stringify(c.count), `车流${tr.length} 被撞${tr.filter((q) => q.mode === 'free').length} 停等${tr.filter((q) => q.wait > 5).length}`);
  if (process.env.LOG) console.log('  ', c.log.join('\n   '));
  c.dispose();
}
