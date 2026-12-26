import { type BufferGeometry, CylinderGeometry, ExtrudeGeometry, Matrix4, Mesh, Path, Shape, TorusGeometry } from 'three';
import { rgb, type RGB } from '../core/geo';
import { cloth, pack } from './figure';
import { Bodywork, S } from './sculpt';

/** 枪模。枪口朝 +Z、上为 +Y，握把在原点附近，枪管轴线高 0.048 */
export type GunShape = 'pistol' | 'smg' | 'shotgun';
/** 枪口到握把的距离 */
export const MUZZLE: Record<GunShape, number> = { pistol: 0.17, smg: 0.36, shotgun: 0.66 };
/** 瞄具高度：举枪瞄准时眼睛要落在这条线上 */
export const SIGHT: Record<GunShape, number> = { pistol: 0.079, smg: 0.121, shotgun: 0.083 };
/** 左手托的位置 */
export const FOREND: Record<GunShape, number> = { pistol: 0, smg: 0.2, shotgun: 0.285 };

type V2 = [number, number];
/** 侧面轮廓（z, y）拉出厚度 w，边缘倒角 */
function side(pts: V2[], w: number, bevel = 0.0025, x = 0, holes: V2[][] = []) {
  const s = new Shape();
  pts.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
  s.closePath();
  for (const h of holes) { const p = new Path(); h.forEach(([z, y], i) => (i ? p.lineTo(z, y) : p.moveTo(z, y))); p.closePath(); s.holes.push(p); }
  const d = Math.max(0.0005, w - bevel * 2);
  const g = new ExtrudeGeometry(s, { depth: d, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 1 });
  // 轮廓的 x 轴对准枪口方向
  return g.translate(0, 0, -d / 2).applyMatrix4(new Matrix4().set(0, 0, -1, x, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1));
}
const slab = (z0: number, z1: number, y0: number, y1: number, c = 0.003): V2[] => [[z0 + c, y0], [z1 - c, y0], [z1, y0 + c], [z1, y1 - c], [z1 - c, y1], [z0 + c, y1], [z0, y1 - c], [z0, y0 + c]];
const pipe = (z0: number, z1: number, y: number, r: number, n = 14, x = 0) => new CylinderGeometry(r, r, z1 - z0, n).rotateX(Math.PI / 2).translate(x, y, (z0 + z1) / 2);
const NONE: [number, number, number] = [0, 0, 0];

const COLORS: Record<number, RGB> = { [S.metal]: rgb(0x4a4f55), [S.dark]: rgb(0x1e2023), [S.belt]: rgb(0x34383c), [S.bag]: rgb(0x7a4a28), [S.lip]: rgb(0xd8321f), [S.eye]: rgb(0xe9ecec) };

function pistol(g: Bodywork) {
  // 套筒、抛壳口、防滑纹
  g.put(side([[-0.056, 0.03], [0.137, 0.03], [0.14, 0.034], [0.14, 0.055], [0.134, 0.063], [-0.052, 0.063], [-0.058, 0.057], [-0.058, 0.034]], 0.026, 0.0035), NONE, S.metal, 0.85);
  for (let i = 0; i < 6; i++) for (const k of [1, -1]) g.put(side(slab(-0.05 + i * 0.0062, -0.0472 + i * 0.0062, 0.035, 0.058, 0.0005), 0.0012, 0, k * 0.0133), NONE, S.dark, 0.6);
  g.put(side(slab(0.012, 0.05, 0.05, 0.0637, 0.001), 0.017, 0, -0.0052), NONE, S.metal, 0.5);
  g.put(pipe(0.12, 0.1435, 0.047, 0.0075), NONE, S.metal, 1.25);
  g.put(pipe(0.1385, 0.144, 0.047, 0.0048), NONE, S.dark, 0.2);
  // 套筒座与握把
  g.put(side([[-0.055, 0.014], [0.0, 0.01], [0.118, 0.01], [0.124, 0.016], [0.124, 0.029], [-0.052, 0.029], [-0.066, 0.026]], 0.0235, 0.003), NONE, S.dark);
  g.put(side([[-0.05, 0.02], [0.004, 0.018], [0.002, -0.004], [-0.014, -0.05], [-0.025, -0.086], [-0.073, -0.082], [-0.066, -0.05], [-0.052, -0.01], [-0.061, 0.012]], 0.029, 0.006), NONE, S.dark, 0.95);
  g.put(side([[-0.026, -0.086], [-0.022, -0.094], [-0.076, -0.09], [-0.073, -0.082]], 0.031, 0.002), NONE, S.dark, 0.7);
  for (const k of [1, -1]) for (let i = 0; i < 7; i++) g.put(side(slab(-0.052 - i * 0.0022, -0.016 - i * 0.0036, -0.014 - i * 0.0092, -0.0095 - i * 0.0092, 0.001), 0.0014, 0, k * 0.0146), NONE, S.dark, 1.5);
  // 护圈、扳机
  g.put(side([[-0.002, 0.012], [0.052, 0.012], [0.052, -0.004], [0.043, -0.022], [0.012, -0.024], [0.0, -0.012]], 0.011, 0.0015, 0, [[[0.005, 0.009], [0.004, -0.008], [0.014, -0.018], [0.04, -0.0165], [0.046, -0.003], [0.046, 0.009]]]), NONE, S.dark);
  g.put(side([[0.018, 0.012], [0.025, 0.012], [0.025, 0.0], [0.03, -0.011], [0.026, -0.012], [0.019, -0.001]], 0.007, 0.001), NONE, S.belt, 1.2);
  // 照门与准星
  for (const k of [1, -1]) { g.put(side([[-0.052, 0.062], [-0.042, 0.062], [-0.046, 0.0725], [-0.052, 0.0725]], 0.0062, 0.0008, k * 0.0068), NONE, S.dark); g.put(new CylinderGeometry(0.0013, 0.0013, 0.0008, 8).rotateX(Math.PI / 2).translate(k * 0.0068, 0.069, -0.0526), NONE, S.eye); }
  g.put(side([[0.122, 0.062], [0.131, 0.062], [0.129, 0.073], [0.125, 0.073]], 0.0044, 0.0006), NONE, S.dark);
  g.put(new CylinderGeometry(0.0016, 0.0016, 0.0008, 8).rotateX(Math.PI / 2).translate(0, 0.0695, 0.1236), NONE, S.lip, 2.2);
}
function smg(g: Bodywork) {
  g.put(side([[-0.06, 0.022], [0.2, 0.022], [0.206, 0.03], [0.206, 0.07], [0.198, 0.078], [-0.05, 0.078], [-0.064, 0.066], [-0.064, 0.028]], 0.038, 0.004), NONE, S.belt);
  g.put(side(slab(-0.045, 0.19, 0.079, 0.086, 0.001), 0.022, 0.001), NONE, S.metal, 0.7);
  for (let i = 0; i < 18; i++) g.put(side(slab(-0.04 + i * 0.0127, -0.0335 + i * 0.0127, 0.086, 0.0892, 0.0006), 0.022, 0), NONE, S.metal, 0.7);
  // 护木散热孔、枪管、消焰器
  g.put(side([[0.1, 0.018], [0.268, 0.026], [0.274, 0.034], [0.274, 0.068], [0.266, 0.075], [0.206, 0.077], [0.1, 0.05]], 0.042, 0.005), NONE, S.dark);
  for (let i = 0; i < 4; i++) for (const k of [1, -1]) g.put(side(slab(0.214 + i * 0.0145, 0.223 + i * 0.0145, 0.044, 0.064, 0.003), 0.0015, 0, k * 0.0212), NONE, S.dark, 0.3);
  g.put(pipe(0.27, 0.335, 0.05, 0.0085), NONE, S.metal, 0.8);
  g.put(pipe(0.318, 0.358, 0.05, 0.0135, 16), NONE, S.dark, 1.1);
  g.put(pipe(0.3575, 0.3585, 0.05, 0.007), NONE, S.dark, 0.2);
  // 握把、扳机、弹匣
  g.put(side([[-0.044, 0.026], [0.004, 0.024], [-0.004, -0.02], [-0.018, -0.078], [-0.062, -0.074], [-0.052, -0.03]], 0.03, 0.006), NONE, S.dark);
  g.put(side([[0.0, 0.024], [0.06, 0.024], [0.06, 0.004], [0.05, -0.012], [0.014, -0.014], [0.002, -0.004]], 0.011, 0.0015, 0, [[[0.006, 0.02], [0.007, 0.0], [0.017, -0.009], [0.047, -0.0075], [0.054, 0.005], [0.054, 0.02]]]), NONE, S.dark);
  g.put(side([[0.022, 0.024], [0.029, 0.024], [0.033, -0.002], [0.029, -0.003]], 0.007, 0.001), NONE, S.belt, 1.2);
  g.put(side([[0.075, 0.03], [0.112, 0.03], [0.114, -0.03], [0.124, -0.085], [0.14, -0.13], [0.104, -0.14], [0.086, -0.09], [0.077, -0.03]], 0.024, 0.003), NONE, S.metal, 0.55);
  g.put(side([[0.07, 0.03], [0.118, 0.03], [0.118, -0.006], [0.07, -0.008]], 0.033, 0.003), NONE, S.belt, 0.9);
  // 折叠托
  for (const k of [1, -1]) g.put(side([[-0.24, 0.05], [-0.06, 0.058], [-0.06, 0.066], [-0.24, 0.06]], 0.006, 0.0015, k * 0.015), NONE, S.metal, 0.8);
  g.put(side([[-0.252, 0.068], [-0.236, 0.07], [-0.236, -0.04], [-0.25, -0.052]], 0.036, 0.005), NONE, S.dark);
  // 红点镜
  g.put(side([[0.02, 0.088], [0.078, 0.088], [0.074, 0.1], [0.024, 0.1]], 0.026, 0.002), NONE, S.dark);
  g.put(new TorusGeometry(0.0195, 0.0032, 8, 28).translate(0, 0.121, 0.034), NONE, S.dark);
  g.put(new TorusGeometry(0.0195, 0.0032, 8, 28).translate(0, 0.121, 0.064), NONE, S.dark);
  g.put(new CylinderGeometry(0.0212, 0.0212, 0.03, 28, 1, true).rotateX(Math.PI / 2).translate(0, 0.121, 0.049), NONE, S.dark);
  g.put(new CylinderGeometry(0.0011, 0.0011, 0.0006, 8).rotateX(Math.PI / 2).translate(0, 0.121, 0.056), NONE, S.lip, 6);
}
function shotgun(g: Bodywork) {
  g.put(side([[-0.07, 0.024], [0.13, 0.024], [0.138, 0.032], [0.138, 0.066], [0.128, 0.074], [-0.05, 0.074], [-0.078, 0.06], [-0.082, 0.034]], 0.034, 0.005), NONE, S.metal, 0.72);
  g.put(side(slab(0.02, 0.092, 0.044, 0.064, 0.003), 0.0015, 0, -0.0172), NONE, S.metal, 0.3);
  g.put(pipe(0.13, 0.655, 0.058, 0.0112, 16), NONE, S.metal, 0.7);
  g.put(pipe(0.654, 0.6555, 0.058, 0.0085), NONE, S.dark, 0.2);
  g.put(pipe(0.13, 0.6, 0.032, 0.0125, 16), NONE, S.metal, 0.55);
  g.put(pipe(0.6, 0.612, 0.032, 0.0142, 16), NONE, S.metal, 0.9);
  g.put(side(slab(0.585, 0.602, 0.03, 0.062, 0.002), 0.012, 0.001), NONE, S.metal, 0.6);
  // 泵动护木：带防滑槽
  g.put(pipe(0.27, 0.45, 0.031, 0.0225, 18), NONE, S.bag);
  for (let i = 0; i < 9; i++) g.put(new TorusGeometry(0.0222, 0.0022, 6, 20).translate(0, 0.031, 0.288 + i * 0.018), NONE, S.bag, 0.55);
  // 枪托
  g.put(side([[-0.07, 0.064], [-0.03, 0.026], [-0.034, 0.004], [-0.075, -0.024], [-0.12, -0.02], [-0.2, -0.045], [-0.335, -0.084], [-0.342, 0.034], [-0.22, 0.04], [-0.12, 0.052]], 0.036, 0.009), NONE, S.bag);
  g.put(side([[-0.334, -0.084], [-0.352, -0.086], [-0.358, 0.03], [-0.341, 0.035]], 0.037, 0.004), NONE, S.dark);
  g.put(side([[-0.022, 0.026], [0.044, 0.026], [0.044, 0.006], [0.032, -0.012], [-0.006, -0.013], [-0.022, 0.0]], 0.012, 0.0015, 0, [[[-0.016, 0.021], [-0.016, 0.002], [-0.004, -0.007], [0.029, -0.006], [0.038, 0.007], [0.038, 0.021]]]), NONE, S.metal, 0.6);
  g.put(side([[0.006, 0.024], [0.013, 0.024], [0.016, 0.0], [0.012, -0.001]], 0.007, 0.001), NONE, S.belt, 1.2);
  g.put(new CylinderGeometry(0.0026, 0.0026, 0.007, 10).translate(0, 0.073, 0.642), NONE, S.lip, 1.4);
  // 侧挂的备弹
  for (let i = 0; i < 4; i++) { g.put(new CylinderGeometry(0.0098, 0.0098, 0.036, 12).translate(0.0275, 0.05, -0.028 + i * 0.0225), NONE, S.lip, 0.7); g.put(new CylinderGeometry(0.0101, 0.0101, 0.01, 12).translate(0.0275, 0.0285, -0.028 + i * 0.0225), NONE, S.metal, 1.8); }
}
const guns = new Map<GunShape, BufferGeometry>();
export function gunGeometry(k: GunShape) {
  let g = guns.get(k);
  if (!g) {
    const b = new Bodywork();
    ({ pistol, smg, shotgun })[k](b);
    guns.set(k, (g = pack(b, COLORS, false)));
  }
  return g;
}
/** 掉在地上的枪 */
export const gunMesh = (k: GunShape) => new Mesh(gunGeometry(k), cloth);
