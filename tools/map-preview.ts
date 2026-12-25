// 输出俯视图，检查路网与地形：npx vite-node 不可用时由 vitest 调用
import { writeFileSync } from 'node:fs';
import { RoadNetwork } from '../src/world/network';
import { Terrain } from '../src/world/terrain';

export function mapSvg() {
  const t0 = performance.now();
  const net = new RoadNetwork();
  const t1 = performance.now();
  const ter = new Terrain(net);
  const t2 = performance.now();
  const col: Record<string, string> = { highway: '#e8a33d', ramp: '#d4772a', avenue: '#fff', street: '#ddd', lane: '#c9b6e4', country: '#f3e3a1', mountain: '#ff8d7a', village: '#b5e8b0', dirt: '#b98d5a' };
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1120 -1120 2240 2240" width="1400" height="1400"><rect x="-1120" y="-1120" width="2240" height="2240" fill="#243"/>`;
  for (let z = -1120; z < 1120; z += 16) for (let x = -1120; x < 1120; x += 16) {
    const h = ter.height(x + 8, z + 8);
    const c = h < 0 ? '#2b6cb0' : `hsl(${110 - h * 0.7},30%,${22 + h * 0.4}%)`;
    s += `<rect x="${x}" y="${z}" width="16.5" height="16.5" fill="${c}"/>`;
  }
  for (const b of net.blocks) s += `<polygon points="${b.polygon.map((p) => `${p.x.toFixed(1)},${p.z.toFixed(1)}`).join(' ')}" fill="#0f0" fill-opacity=".25"/>`;
  for (const r of net.roads) {
    s += `<polyline points="${r.samples.map((p) => `${p.x.toFixed(1)},${p.z.toFixed(1)}`).join(' ')}" fill="none" stroke="${col[r.kind]}" stroke-width="${r.spec.width}" stroke-linejoin="round"/>`;
  }
  for (const n of net.nodes) s += `<circle cx="${n.x}" cy="${n.z}" r="5" fill="red"/><text x="${n.x + 8}" y="${n.z - 8}" font-size="20" fill="#fff">${n.id}</text>`;
  s += '</svg>';
  const rows = net.roads.map((r) => {
    let g = 0; let minR = Infinity; let maxY = -99;
    const p = r.samples;
    for (let i = 1; i < p.length; i++) {
      g = Math.max(g, Math.abs(p[i].y - p[i - 1].y) / (p[i].s - p[i - 1].s));
      const da = Math.abs(Math.asin(Math.max(-1, Math.min(1, p[i - 1].tx * p[i].tz - p[i - 1].tz * p[i].tx))));
      if (da > 1e-4) minR = Math.min(minR, (p[i].s - p[i - 1].s) / da);
      maxY = Math.max(maxY, p[i].y);
    }
    return { id: r.id, len: Math.round(r.length), grade: +(g * 100).toFixed(1), minR: Math.round(minR), maxY: Math.round(maxY), trimA: +r.trimA.toFixed(1), trimB: +r.trimB.toFixed(1) };
  });
  return { svg: s, rows, ms: [t1 - t0, t2 - t1], blocks: net.blocks.length, total: rows.reduce((a, r) => a + r.len, 0) };
}
if (process.env.MAP_OUT) {
  const r = mapSvg();
  writeFileSync(process.env.MAP_OUT, r.svg);
  console.table(r.rows.filter((x) => x.grade > 5 || x.minR < 25 || x.trimA > 22 || x.trimB > 22));
  console.log(r.ms, 'blocks', r.blocks, 'total m', r.total);
}
