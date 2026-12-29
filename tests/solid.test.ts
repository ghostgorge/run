import { MeshBasicMaterial } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { Batcher, type Geo } from '../src/core/geo';
import { GROUPS, Physics } from '../src/core/physics';
import { buildBuildings } from '../src/world/buildings';
import { makeFields } from '../src/world/fields';
import { WORLD_HALF } from '../src/world/layout';
import { RoadNetwork } from '../src/world/network';
import { buildProps } from '../src/world/props';
import { buildRoadMeshes } from '../src/world/roadMesh';
import { Terrain } from '../src/world/terrain';

let net: RoadNetwork; let terrain: Terrain; let batch: Batcher; let p: Physics;
beforeAll(async () => {
  net = new RoadNetwork();
  terrain = new Terrain(net);
  batch = new Batcher();
  const roads = buildRoadMeshes(net, terrain, batch);
  const b = buildBuildings(net, terrain, batch);
  const mat = new MeshBasicMaterial();
  const props = buildProps(net, terrain, b.feet, makeFields(net, terrain), batch, new Proxy({}, { get: () => mat }) as Record<string, MeshBasicMaterial>);
  p = await Physics.create();
  p.addTerrain(terrain);
  p.addSoup(roads.asphalt, 'asphalt');
  p.addSoup(roads.dirt, 'dirt');
  p.addBoxes([...roads.boxes, ...b.boxes, ...props.boxes]);
  p.addCylinders([...b.cyls, ...props.trees]);
  p.world.step();
}, 60000);

describe('路基与桥', () => {
  it('车钻不进高架路的路基里：从地面能走到的地方，头顶上不会是实心路段', () => {
    const G = 3;
    const n = Math.floor((WORLD_HALF * 2) / G);
    const xy = (i: number) => -WORLD_HALF + (i + 0.5) * G;
    const seen = new Uint8Array(n * n);
    const key = (x: number, z: number) => Math.floor((z + WORLD_HALF) / G) * n + Math.floor((x + WORLD_HALF) / G);
    // 从各个互通的桥洞底下出发，贴着地面往四处走
    const queue: number[] = [];
    const from = new Map<number, number>();
    /** 站在每一格时脚下的高度 */
    const level = new Map<number, number>();
    for (const r of net.roads) if (r.id.endsWith(':under')) for (const s of r.samples) { const k = key(s.x, s.z); if (!seen[k]) { seen[k] = 1; level.set(k, s.y); queue.push(k); } }
    const bad: string[] = [];
    let visited = 0;
    while (queue.length) {
      const k = queue.pop()!;
      visited++;
      const i = k % n; const j = (k - i) / n;
      const x = xy(i); const z = xy(j);
      const y = level.get(k)!;
      for (const h of net.query(x, z, 30)) {
        const s = h.road.samples[h.index];
        if (s.bridge || h.y - y < 1.5 || h.dist - Math.abs(h.lateral) > 0.6) continue;
        const lat = h.lateral;
        if (lat > s.clipL + 0.4 && lat < s.clipR - 0.4) { if (!bad.length) { let q: number | undefined = k; const path: string[] = []; for (let c = 0; c < 14 && q !== undefined; c++) { path.push(`${xy(q % n).toFixed(0)},${xy(Math.floor(q / n)).toFixed(0)}`); q = from.get(q); } bad.push(`进来的路：${path.join(' ← ')}`); } bad.push(`${h.road.name} s=${h.s.toFixed(0)} 偏${lat.toFixed(1)} 高${(h.y - y).toFixed(1)} @${x.toFixed(0)},${z.toFixed(0)}`); break; }
      }
      if (bad.length > 30) break;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + a; const jj = j + b;
        if (ii < 0 || jj < 0 || ii >= n || jj >= n || seen[jj * n + ii]) continue;
        const X = xy(ii); const Z = xy(jj); const Y = p.groundY(X, y + 1.6, Z);
        // 只在引桥附近走，别跑遍全图
        if (!net.query(X, Z, 34).some((h) => h.road.kind === 'highway' || h.road.kind === 'ramp')) continue;
        if (Y === null || Math.abs(Y - y) > 2.4 || p.between(x, y + 0.7, z, X, Y + 0.7, Z, GROUPS.ray) !== null) continue;
        seen[jj * n + ii] = 1;
        from.set(jj * n + ii, k);
        level.set(jj * n + ii, Y);
        queue.push(jj * n + ii);
      }
    }
    expect(visited).toBeGreaterThan(3000);
    expect(bad).toEqual([]);
  }, 60000);

  it('路面和路口上方没有拉索、横梁或其他模型挡着', () => {
    // 只看车高以内（0.45 – 4.2 米）的三角形，按 4 米一格索引
    const C = 4;
    const tris = new Map<number, number[][]>();
    const id = (a: number, b: number) => (a + 4096) * 8192 + b + 4096;
    for (const [name, g] of (batch as unknown as { map: Map<string, Geo> }).map) {
      const pos = g.pos.view; const idx = g.idx.view;
      for (let i = 0; i < idx.length; i += 3) {
        const t = [0, 1, 2].flatMap((k) => [...pos.subarray(idx[i + k] * 3, idx[i + k] * 3 + 3)]);
        const [x0, x1] = [Math.min(t[0], t[3], t[6]), Math.max(t[0], t[3], t[6])];
        const [z0, z1] = [Math.min(t[2], t[5], t[8]), Math.max(t[2], t[5], t[8])];
        if (x1 - x0 > 120 || z1 - z0 > 120) continue;
        for (let a = Math.floor(x0 / C); a <= Math.floor(x1 / C); a++) for (let b = Math.floor(z0 / C); b <= Math.floor(z1 / C); b++) { const k = id(a, b); const l = tris.get(k); if (l) l.push([...t, name as unknown as number]); else tris.set(k, [[...t, name as unknown as number]]); }
      }
    }
    const over = (x: number, y: number, z: number) => {
      for (const t of tris.get(id(Math.floor(x / C), Math.floor(z / C))) ?? []) {
        const d = (t[5] - t[8]) * (t[0] - t[6]) + (t[6] - t[3]) * (t[2] - t[8]);
        if (Math.abs(d) < 1e-7) continue;
        const u = ((t[5] - t[8]) * (x - t[6]) + (t[6] - t[3]) * (z - t[8])) / d;
        const v = ((t[8] - t[2]) * (x - t[6]) + (t[0] - t[6]) * (z - t[8])) / d;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const h = u * t[1] + v * t[4] + (1 - u - v) * t[7] - y;
        if (h > 0.45 && h < 4.2) return `${String(t[9]).split('|')[0]} 高${h.toFixed(1)}`;
      }
      return null;
    };
    const bad = new Map<string, string>();
    let n = 0;
    const probe = (x: number, y: number, z: number, where: string) => { n++; const o = over(x, y, z); const k = `${where}${o?.split(' ')[0]}${Math.round(x / 12)},${Math.round(z / 12)}`; if (o && !bad.has(k)) bad.set(k, `${where} ${o} @${x.toFixed(1)},${z.toFixed(1)}`); };
    for (const r of net.roads) for (let s = 0.5; s < r.length; s += 0.6) {
      const q = net.sampleAt(r, s);
      const w = r.spec.width / 2 - 0.7;
      for (let l = -w; l <= w; l += 0.5) { if (r.kind === 'highway' && Math.abs(l) < 0.8) continue; if (l > q.clipL && l < q.clipR) probe(q.x - q.tz * l, q.y, q.z + q.tx * l, r.name || r.id); }
    }
    for (const c of net.nodes) for (let a = -13; a <= 13; a += 0.6) for (let b = -13; b <= 13; b += 0.6) {
      const near = net.nearest(c.x + a, c.z + b, 20, c.y);
      if (near && near.dist < near.road.spec.width / 2 - 0.4 && Math.abs(near.y - c.y) < 1.5) probe(c.x + a, near.y, c.z + b, `路口${c.id}`);
    }
    expect(n).toBeGreaterThan(200000);
    expect([...bad.values()].slice(0, 40)).toEqual([]);
  }, 90000);
});
