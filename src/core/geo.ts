import { PHONE } from './device';
import { BufferAttribute, BufferGeometry, Color, FrontSide, Group, type Material, Mesh, MeshBasicMaterial, Quaternion, Vector3 } from 'three';

const _c = new Color();
const cache = new Map<number, [number, number, number]>();
/** 十六进制颜色 → 线性空间 rgb */
export function rgb(hex: number): [number, number, number] {
  let v = cache.get(hex);
  if (!v) {
    _c.setHex(hex);
    cache.set(hex, (v = [_c.r, _c.g, _c.b]));
  }
  return v;
}
export type RGB = readonly [number, number, number];
const WHITE: RGB = [1, 1, 1];
type V3 = readonly [number, number, number];

/** 只往后加的数字表。普通数组每个数占 8 字节还要留扩容余量，全城的模型攒在一起时太费内存 */
class Nums<T extends Float32Array | Uint32Array> {
  length = 0;
  constructor(private data: T) {}
  push(...v: number[]) {
    const n = this.length + v.length;
    if (n > this.data.length) {
      const more = new (this.data.constructor as new (n: number) => T)(Math.max(n, Math.ceil(this.data.length * 1.5)));
      more.set(this.data);
      this.data = more;
    }
    for (let i = 0; i < v.length; i++) this.data[this.length + i] = v[i];
    this.length = n;
  }
  /** 已经写入的部分，和内部共用存储 */
  get view() { return this.data.subarray(0, this.length) as T; }
}
const floats = () => new Nums(new Float32Array(48));

/** 可增量写入的三角网格 */
export class Geo {
  readonly pos = floats();
  readonly nor = floats();
  readonly uv = floats();
  readonly col = floats();
  readonly idx = new Nums(new Uint32Array(48));
  get count() { return this.pos.length / 3; }

  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u = 0, v = 0, c: RGB = WHITE) {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.uv.push(u, v);
    this.col.push(c[0], c[1], c[2]);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number) { this.idx.push(a, b, c); }

  /** 四点按逆时针给出（从正面看），法线自动计算 */
  quad(a: V3, b: V3, c: V3, d: V3, uv: readonly number[] = [0, 0, 1, 0, 1, 1, 0, 1], col: RGB = WHITE, col2: RGB = col) {
    const ux = b[0] - a[0]; const uy = b[1] - a[1]; const uz = b[2] - a[2];
    const vx = d[0] - a[0]; const vy = d[1] - a[1]; const vz = d[2] - a[2];
    let nx = uy * vz - uz * vy; let ny = uz * vx - ux * vz; let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const i = this.v(a[0], a[1], a[2], nx, ny, nz, uv[0], uv[1], col);
    this.v(b[0], b[1], b[2], nx, ny, nz, uv[2], uv[3], col);
    this.v(c[0], c[1], c[2], nx, ny, nz, uv[4], uv[5], col2);
    this.v(d[0], d[1], d[2], nx, ny, nz, uv[6], uv[7], col2);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /** 绕 y 轴转 yaw 的长方体，(x,y,z) 为底面中心 */
  box(x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0, col: RGB = WHITE, opts: { bottom?: boolean; top?: boolean; uvScale?: number; dark?: number } = {}) {
    const c = Math.cos(yaw); const s = Math.sin(yaw);
    const p = (lx: number, ly: number, lz: number): V3 => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
    const a = w / 2; const b = d / 2;
    const k = opts.uvScale ?? 0;
    const uv = (uu: number, vv: number) => (k ? [0, 0, uu * k, 0, uu * k, vv * k, 0, vv * k] : undefined);
    const base: RGB = opts.dark ? [col[0] * opts.dark, col[1] * opts.dark, col[2] * opts.dark] : col;
    this.quad(p(-a, 0, b), p(a, 0, b), p(a, h, b), p(-a, h, b), uv(w, h), base, col);
    this.quad(p(a, 0, -b), p(-a, 0, -b), p(-a, h, -b), p(a, h, -b), uv(w, h), base, col);
    this.quad(p(a, 0, b), p(a, 0, -b), p(a, h, -b), p(a, h, b), uv(d, h), base, col);
    this.quad(p(-a, 0, -b), p(-a, 0, b), p(-a, h, b), p(-a, h, -b), uv(d, h), base, col);
    if (opts.top !== false) this.quad(p(-a, h, b), p(a, h, b), p(a, h, -b), p(-a, h, -b), uv(w, d), col);
    if (opts.bottom) this.quad(p(-a, 0, -b), p(a, 0, -b), p(a, 0, b), p(-a, 0, b), uv(w, d), base);
  }

  /** 两点之间的方杆，用于拉索、桁架、栏杆 */
  beam(a: V3, b: V3, w: number, h: number, col: RGB = WHITE) {
    const dir = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = dir.length();
    if (len < 1e-4) return;
    dir.divideScalar(len);
    const side = new Vector3(dir.z, 0, -dir.x);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize().multiplyScalar(w / 2);
    const up = new Vector3().crossVectors(dir, side).normalize().multiplyScalar(h / 2);
    const q = (o: V3, sx: number, su: number): V3 => [o[0] + side.x * sx + up.x * su, o[1] + side.y * sx + up.y * su, o[2] + side.z * sx + up.z * su];
    this.quad(q(a, 1, -1), q(a, 1, 1), q(b, 1, 1), q(b, 1, -1), undefined, col);
    this.quad(q(a, -1, 1), q(a, -1, -1), q(b, -1, -1), q(b, -1, 1), undefined, col);
    this.quad(q(a, 1, 1), q(a, -1, 1), q(b, -1, 1), q(b, 1, 1), undefined, col);
    this.quad(q(a, -1, -1), q(a, 1, -1), q(b, 1, -1), q(b, -1, -1), undefined, col);
  }

  /** 竖直圆柱 / 圆台 */
  cyl(x: number, y: number, z: number, r0: number, r1: number, h: number, seg = 8, col: RGB = WHITE, cap = true) {
    const base = this.count;
    const ny = (r0 - r1) / h;
    const l = Math.hypot(1, ny);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const c = Math.cos(a); const s = Math.sin(a);
      this.v(x + c * r0, y, z + s * r0, c / l, ny / l, s / l, i / seg, 0, col);
      this.v(x + c * r1, y + h, z + s * r1, c / l, ny / l, s / l, i / seg, 1, col);
    }
    for (let i = 0; i < seg; i++) {
      const a = base + i * 2;
      this.idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
    if (cap && r1 > 0.01) {
      const c0 = this.v(x, y + h, z, 0, 1, 0, 0.5, 0.5, col);
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        this.v(x + Math.cos(a) * r1, y + h, z + Math.sin(a) * r1, 0, 1, 0, 0, 0, col);
      }
      for (let i = 0; i < seg; i++) this.idx.push(c0, c0 + i + 2, c0 + i + 1);
    }
  }

  add(g: BufferGeometry, col?: RGB) {
    const base = this.count;
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const t = g.getAttribute('uv');
    const c = g.getAttribute('color');
    for (let i = 0; i < p.count; i++) {
      this.v(p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i), t ? t.getX(i) : 0, t ? t.getY(i) : 0,
        col ?? (c ? [c.getX(i), c.getY(i), c.getZ(i)] : WHITE));
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(base + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    return this;
  }

  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos.view.slice(), 3));
    g.setAttribute('normal', new BufferAttribute(this.nor.view.slice(), 3));
    g.setAttribute('uv', new BufferAttribute(this.uv.view.slice(), 2));
    g.setAttribute('color', new BufferAttribute(this.col.view.slice(), 3));
    g.setIndex(this.count > 65535 ? new BufferAttribute(this.idx.view.slice(), 1) : new BufferAttribute(new Uint16Array(this.idx.view), 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** 手机内存紧：静态模型传给显卡以后，内存里那份就不留了 */
export function slim(g: BufferGeometry) {
  if (PHONE) for (const a of [g.index, ...Object.values(g.attributes)]) if (a instanceof BufferAttribute) a.onUpload(function (this: BufferAttribute) { (this as { array: unknown }).array = null; });
  return g;
}

/** 按“材质 + 区块”归并静态几何，减少绘制次数，同时保留视锥剔除 */
/** 只给阴影相机看的图层 */
export const SHADE_LAYER = 1;
const SHADE = new MeshBasicMaterial();
export class Batcher {
  private map = new Map<string, Geo>();
  constructor(private readonly chunk = 280) {}

  get(material: string, x: number, z: number): Geo {
    const k = `${material}|${Math.floor(x / this.chunk)}|${Math.floor(z / this.chunk)}`;
    let g = this.map.get(k);
    if (!g) this.map.set(k, (g = new Geo()));
    return g;
  }
  /**
   * 投影另外合并：同一片区里所有材质只留顶点位置，拼成一两个网格，
   * 放在 SHADE_LAYER 上，只有太阳的阴影相机看得见。
   */
  build(materials: Record<string, Material>, noCast: ReadonlySet<string>, shade?: Group) {
    const group = new Group();
    const casts = new Map<string, Geo[]>();

    for (const [k, geo] of this.map) {
      if (!geo.idx.length) continue;
      const name = k.split('|')[0];
      const mat = materials[name];
      if (!mat) throw new Error(`缺少材质 ${name}`);
      const mesh = new Mesh(slim(geo.geometry()), mat);
      mesh.name = k;
      // 用不着再拼投影的话，原始数据马上可以回收，载入时的内存高峰低很多
      if (!shade) this.map.delete(k);
      // 树叶要按贴图镂空，单独投影
      const solid = !noCast.has(name) && mat.side === FrontSide && !mat.alphaTest;
      mesh.castShadow = !noCast.has(name) && !(shade && solid);
      if (shade && solid) { const c = k.slice(name.length + 1); const l = casts.get(c); if (l) l.push(geo); else casts.set(c, [geo]); }
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
    for (const list of casts.values()) {
      const n = list.reduce((a, g) => a + g.pos.length, 0);
      const pos = new Float32Array(n);
      const idx = new Uint32Array(list.reduce((a, g) => a + g.idx.length, 0));
      let v = 0; let e = 0;
      for (const g of list) { pos.set(g.pos.view, v); const o = v / 3; const q = g.idx.view; for (let i = 0; i < q.length; i++) idx[e + i] = q[i] + o; v += g.pos.length; e += g.idx.length; }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(pos, 3));
      g.setIndex(new BufferAttribute(idx, 1));
      g.computeBoundingSphere();
      const mesh = new Mesh(g, SHADE);
      mesh.castShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.layers.set(SHADE_LAYER);
      shade!.add(mesh);
    }
    this.map.clear();
    return group;
  }
}

/** 静态碰撞体，由物理层统一创建 */
export interface BoxCollider {
  x: number; y: number; z: number;
  hx: number; hy: number; hz: number;
  q: { x: number; y: number; z: number; w: number };
  kind: 'rail' | 'building' | 'prop';
}
export interface CylCollider { x: number; y: number; z: number; r: number; hh: number }
const UP = new Vector3(0, 1, 0);
export const yawQuat = (yaw: number) => {
  const q = new Quaternion().setFromAxisAngle(UP, yaw);
  return { x: q.x, y: q.y, z: q.z, w: q.w };
};
const _m = new Vector3();
const FWD = new Vector3(0, 0, 1);
export const dirQuat = (dx: number, dy: number, dz: number) => {
  const yaw = new Quaternion().setFromAxisAngle(UP, Math.atan2(dx, dz));
  _m.set(dx, dy, dz).normalize();
  const pitch = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.asin(_m.y));
  const q = yaw.multiply(pitch);
  void FWD;
  return { x: q.x, y: q.y, z: q.z, w: q.w };
};

export class TriSoup {
  pos: number[] = [];
  idx: number[] = [];
  quad(a: V3, b: V3, c: V3, d: V3) {
    const i = this.pos.length / 3;
    this.pos.push(...a, ...b, ...c, ...d);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  tri(a: V3, b: V3, c: V3) {
    const i = this.pos.length / 3;
    this.pos.push(...a, ...b, ...c);
    this.idx.push(i, i + 1, i + 2);
  }
}
