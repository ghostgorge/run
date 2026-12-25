import { clamp, lerp, smoothstep } from '../core/math';
import { naturalHeight, WORLD_HALF } from './layout';
import type { RoadNetwork } from './network';

export const CELL = 4;
export const GRID = (WORLD_HALF * 2) / CELL;
/** 地形比路面低这么多，路肩斜坡会盖住落差 */
export const ROAD_CLEARANCE = 0.35;

/** 规则网格高度场，道路两侧自动填挖方 */
export class Terrain {
  readonly n = GRID + 1;
  readonly heights = new Float32Array(this.n * this.n);

  constructor(net: RoadNetwork) {
    const { n, heights } = this;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = -WORLD_HALF + i * CELL;
        const z = -WORLD_HALF + j * CELL;
        let h = naturalHeight(x, z);
        const hits = net.query(x, z, 52);
        if (hits.length) {
          let sw = 0;
          let st = 0;
          let mw = 0;
          for (const r of hits) {
            const sp = r.road.samples[r.index];
            if (sp.bridge) continue;
            const inner = r.road.spec.width / 2 + r.road.spec.sidewalk + 6;
            const outer = inner + (r.road.kind === 'highway' ? 30 : r.road.kind === 'mountain' ? 13 : 20);
            const w = 1 - smoothstep(inner, outer, r.dist);
            if (w <= 0) continue;
            const w2 = w * w;
            sw += w2;
            st += w2 * (r.y - sp.lift - ROAD_CLEARANCE);
            mw = Math.max(mw, w);
          }
          if (mw > 0) h = lerp(h, st / sw, mw);
          for (const r of hits) {
            const inner = r.road.spec.width / 2 + r.road.spec.sidewalk + 6;
            if (r.dist < inner) h = Math.min(h, r.y - (r.road.samples[r.index].bridge ? 1.7 : ROAD_CLEARANCE));
          }
        }
        heights[j * n + i] = h;
      }
    }
  }

  at(i: number, j: number) {
    return this.heights[clamp(j, 0, GRID) * this.n + clamp(i, 0, GRID)];
  }
  /** 与渲染网格、物理高度场使用同一条对角线 */
  height(x: number, z: number) {
    const fx = clamp((x + WORLD_HALF) / CELL, 0, GRID - 1e-4);
    const fz = clamp((z + WORLD_HALF) / CELL, 0, GRID - 1e-4);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const u = fx - i;
    const v = fz - j;
    const a = this.at(i, j);
    const b = this.at(i + 1, j);
    const c = this.at(i, j + 1);
    const d = this.at(i + 1, j + 1);
    // 对角线 (i,j+1)-(i+1,j)
    return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }
  slope(x: number, z: number) {
    const e = CELL;
    return Math.hypot(this.height(x + e, z) - this.height(x - e, z), this.height(x, z + e) - this.height(x, z - e)) / (2 * e);
  }
  /** 物理引擎要求的列主序高度矩阵 */
  columnMajor() {
    const { n } = this;
    const out = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) out[i * n + j] = this.heights[j * n + i];
    return out;
  }
}
