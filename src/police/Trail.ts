import type { Vector3 } from 'three';

const STEP = 4;
const MAX = 170;
/** 玩家走过的轨迹。警车跟着它走，小巷、田野、公园都追得进去 */
export class Trail {
  private pts: { x: number; y: number; z: number }[] = [];
  push(p: Vector3) {
    const l = this.pts[this.pts.length - 1];
    const d = l ? Math.hypot(p.x - l.x, p.z - l.z) : Infinity;
    if (d < STEP) return;
    // 传送或复位：旧轨迹作废
    if (l && d > 25) this.pts = [];
    this.pts.push({ x: p.x, y: p.y, z: p.z });
    if (this.pts.length > MAX) this.pts.shift();
  }
  clear() { this.pts = []; }
  get size() { return this.pts.length; }
  /** 从离 p 不远、且最靠近玩家的那一点开始的剩余轨迹 */
  from(p: Vector3, reach = 13) {
    const { pts } = this;
    let k = -1;
    for (let i = pts.length - 1; i >= 0; i--) {
      const q = pts[i];
      if (Math.abs(q.y - p.y) < 4 && Math.hypot(q.x - p.x, q.z - p.z) < reach) { k = i; break; }
    }
    if (k < 0 || pts.length - k < 3) return null;
    const list = pts.slice(k);
    return { x: Float32Array.from(list, (q) => q.x), z: Float32Array.from(list, (q) => q.z) };
  }
}
