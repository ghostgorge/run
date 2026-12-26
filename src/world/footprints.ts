/** 有向矩形占地表：防止建筑、树木、路灯互相重叠 */
export interface Foot { x: number; z: number; hw: number; hd: number; c: number; s: number }

export class Footprints {
  private cells = new Map<number, Foot[]>();
  private readonly size = 48;
  readonly all: Foot[] = [];
  /** 车道口：不放树、路灯、停车 */
  readonly gates: Foot[] = [];

  add(x: number, z: number, w: number, d: number, yaw: number) {
    const f: Foot = { x, z, hw: w / 2, hd: d / 2, c: Math.cos(yaw), s: Math.sin(yaw) };
    this.all.push(f);
    const r = Math.hypot(f.hw, f.hd);
    this.each(x, z, r, (k) => {
      let l = this.cells.get(k);
      if (!l) this.cells.set(k, (l = []));
      l.push(f);
    });
    return f;
  }
  overlaps(x: number, z: number, w: number, d: number, yaw: number, margin = 0) {
    const a: Foot = { x, z, hw: w / 2 + margin, hd: d / 2 + margin, c: Math.cos(yaw), s: Math.sin(yaw) };
    let hit = false;
    this.each(x, z, Math.hypot(a.hw, a.hd), (k) => {
      if (!hit) for (const b of this.cells.get(k) ?? []) if (sat(a, b)) { hit = true; break; }
    });
    return hit;
  }
  contains(x: number, z: number, margin = 0) {
    for (const f of this.cells.get(this.key(Math.floor(x / this.size), Math.floor(z / this.size))) ?? []) {
      const dx = x - f.x;
      const dz = z - f.z;
      if (Math.abs(dx * f.c - dz * f.s) < f.hw + margin && Math.abs(dx * f.s + dz * f.c) < f.hd + margin) return true;
    }
    return false;
  }
  /** 在不在车道口上 */
  gate(x: number, z: number, margin = 0) {
    return this.gates.some((f) => { const dx = x - f.x; const dz = z - f.z; return Math.abs(dx * f.c - dz * f.s) < f.hw + margin && Math.abs(dx * f.s + dz * f.c) < f.hd + margin; });
  }
  private key(cx: number, cz: number) { return (cx + 512) * 1024 + cz + 512; }
  private each(x: number, z: number, r: number, fn: (k: number) => void) {
    for (let i = Math.floor((x - r) / this.size); i <= Math.floor((x + r) / this.size); i++) {
      for (let j = Math.floor((z - r) / this.size); j <= Math.floor((z + r) / this.size); j++) fn(this.key(i, j));
    }
  }
}
// 局部 x 轴 = (c, -s)，局部 z 轴 = (s, c)
function sat(a: Foot, b: Foot) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  for (const [ax, az] of [[a.c, -a.s], [a.s, a.c], [b.c, -b.s], [b.s, b.c]]) {
    const pa = a.hw * Math.abs(a.c * ax - a.s * az) + a.hd * Math.abs(a.s * ax + a.c * az);
    const pb = b.hw * Math.abs(b.c * ax - b.s * az) + b.hd * Math.abs(b.s * ax + b.c * az);
    if (Math.abs(dx * ax + dz * az) > pa + pb) return false;
  }
  return true;
}
