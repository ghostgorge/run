import { VEHICLES } from '../src/vehicle/specs';
import { flat, GAS, IDLE, run, spawn } from '../tests/helpers';
const rows = [];
for (const spec of VEHICLES) {
  const r: Record<string, number | string> = { id: spec.id };
  {
    const p = await flat(); const c = spawn(p, spec);
    run(p, c, 1.5, IDLE);
    r.rideY = +c.pos.y.toFixed(3); r.drift0 = +Math.hypot(c.pos.x, c.pos.z).toFixed(3);
    r.t100 = +run(p, c, 30, GAS, () => c.kmh >= 100).toFixed(2);
    run(p, c, 60, GAS); r.top = Math.round(c.kmh); r.x = +c.pos.x.toFixed(2);
  }
  {
    const p = await flat(); const c = spawn(p, spec);
    run(p, c, 1, IDLE); run(p, c, 30, GAS, () => c.kmh >= 100);
    const z = c.pos.z; run(p, c, 10, { ...IDLE, brake: 1 }, () => c.speed < 0.5); r.stop100 = +(c.pos.z - z).toFixed(1);
  }
  for (const kmh of [40, 90, 150]) {
    const p = await flat(); const c = spawn(p, spec);
    run(p, c, 1, IDLE); run(p, c, 40, GAS, () => c.kmh >= kmh);
    let ay = 0; let minUp = 1; let n = 0; let ss = 0; let v = 0;
    run(p, c, 4, () => ({ ...IDLE, steer: 1, throttle: c.kmh < kmh ? 0.7 : 0.1 }), (t) => { minUp = Math.min(minUp, c.up.y); if (t > 1.5) { ay += Math.abs(c.speed * c.ang.y); ss = Math.max(ss, Math.abs(c.sideslip)); v += Math.abs(c.speed); n++; } });
    const R = (v / n) ** 2 / (ay / n);
    r[`turn${kmh}`] = `R${R.toFixed(0)} ${(ay / n / 9.81).toFixed(2)}g ss${(ss * 57.3).toFixed(0)} up${minUp.toFixed(2)} v${(v / n * 3.6).toFixed(0)}`;
  }
  {
    // 高速快速左右打方向，应能自行稳定
    const p = await flat(); const c = spawn(p, spec);
    run(p, c, 1, IDLE); run(p, c, 40, GAS, () => c.kmh >= 140);
    let ss = 0; let up = 1;
    run(p, c, 5, (t) => ({ ...IDLE, throttle: 0.5, steer: t < 0.6 ? 1 : t < 1.2 ? -1 : t < 1.8 ? 1 : 0 }), () => { ss = Math.max(ss, Math.abs(c.sideslip)); up = Math.min(up, c.up.y); });
    r.slalom = `ss${(ss * 57.3).toFixed(0)} end${(c.sideslip * 57.3).toFixed(1)} up${up.toFixed(2)}`;
  }
  {
    // 手刹掉头
    const p = await flat(); const c = spawn(p, spec);
    run(p, c, 1, IDLE); run(p, c, 40, GAS, () => c.kmh >= 75);
    const h0 = Math.atan2(c.fwd.x, c.fwd.z); let acc = 0; let prev = h0; let up = 1;
    const t = run(p, c, 4, { ...IDLE, steer: 1, handbrake: true }, () => { const h = Math.atan2(c.fwd.x, c.fwd.z); let d = h - prev; if (d > 3) d -= 6.2832; if (d < -3) d += 6.2832; acc += d; prev = h; up = Math.min(up, c.up.y); return Math.abs(acc) > Math.PI * 0.95; });
    r.hb180 = `${(acc * 57.3).toFixed(0)}° ${t.toFixed(2)}s v${c.vel.length().toFixed(0)} up${up.toFixed(2)}`;
  }
  rows.push(r);
}
console.table(rows);
