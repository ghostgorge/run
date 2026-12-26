import {
  Bone, BufferAttribute, BufferGeometry, CanvasTexture, Group, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, Skeleton, SkinnedMesh, SRGBColorSpace,
} from 'three';
import { Geo, rgb, type RGB } from '../core/geo';
import { SUN_DIR } from '../world/sun';
import { B, type Face, type Hat, type Hold, sculptBody, type Shape } from './body';
import { type Bodywork, S } from './sculpt';

/**
 * 人物模型：由 body.ts 雕出的部件拼成，绑在 13 根骨头上。
 * 静止姿态双臂下垂，脚底 y=0，面朝 +Z，左手在 +X。
 */
export { B };
export type { Hat };
export interface Outfit {
  skin: number; hair: number; top: number; under?: number; pants: number; shoes: number; sole?: number; hat: Hat; hatColor?: number;
  face?: Face;
  /** 防弹背心颜色 */
  vest?: number;
  /** 背上的字 */
  label?: string;
  /** 短袖 */
  bare?: boolean;
  bag?: number;
  belt?: number;
}
/** 各骨头在静止姿态下的位置与父骨头 */
export const REST: [number, number, number, number][] = [
  [0, 0.93, 0, -1], [0, 1.05, 0, 0], [0, 1.5, 0, 1],
  [0.2, 1.42, 0, 1], [0.2, 1.14, 0, 3], [-0.2, 1.42, 0, 1], [-0.2, 1.14, 0, 5],
  [0.095, 0.91, 0, 0], [0.095, 0.5, 0, 7], [0.095, 0.09, 0, 8], [-0.095, 0.91, 0, 0], [-0.095, 0.5, 0, 10], [-0.095, 0.09, 0, 11],
];
export const LEG = 0.41;
export const ARM = 0.28;
export const FORE = 0.29;

const mix = (a: RGB, b: RGB, k: number): RGB => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
/** 颜色槽对应的颜色 */
export function palette(o: Outfit): Record<number, RGB> {
  const skin = rgb(o.skin); const hair = rgb(o.hair); const police = o.belt !== undefined;
  return {
    [S.skin]: skin, [S.lip]: mix(skin, rgb(0xa8443c), o.face === 'f' ? 0.52 : 0.3), [S.hair]: hair, [S.brow]: mix(hair, rgb(0x100c0a), 0.4),
    [S.top]: rgb(o.top), [S.under]: rgb(o.under ?? 0xe9e6de), [S.pants]: rgb(o.pants), [S.shoes]: rgb(o.shoes), [S.sole]: rgb(o.sole ?? 0xe8e4da),
    [S.belt]: rgb(o.belt ?? 0x241c17), [S.hat]: rgb(o.hatColor ?? 0x20262c), [S.vest]: rgb(o.vest ?? 0x20262c), [S.bag]: rgb(o.bag ?? 0x333333),
    [S.eye]: rgb(0xe9e4dc), [S.iris]: police ? rgb(0x3a2417) : rgb(0x4a2c18), [S.metal]: rgb(0xc9cdd0), [S.dark]: rgb(0x181a1c),
  };
}
const shape = (o: Outfit): Shape => ({
  hat: o.hat, face: o.face ?? 'a', bare: !!o.bare, zip: o.under !== undefined, vest: o.vest !== undefined, bag: o.bag !== undefined,
  gear: o.hat === 'helmet', boots: o.belt !== undefined, duty: o.belt !== undefined,
});
export function pack(g: Bodywork, colors: Record<number, RGB>, skinned = true) {
  const { col, kind } = g.tint(colors);
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(new Float32Array(g.pos), 3));
  out.setAttribute('normal', new BufferAttribute(new Float32Array(g.nor), 3));
  out.setAttribute('color', new BufferAttribute(col, 3));
  out.setAttribute('kind', new BufferAttribute(kind, 1));
  if (skinned) {
    out.setAttribute('skinIndex', new BufferAttribute(new Uint8Array(g.bi), 4));
    out.setAttribute('skinWeight', new BufferAttribute(new Float32Array(g.bw), 4));
  }
  out.setIndex(g.idx);
  return out;
}
/** 远近两级的网格粗细 */
const COARSE = 3;
function build(key: string, o: Outfit, hold: Hold, far: boolean) {
  const k = `${key}|${far ? 'far' : hold}`;
  let g = cache.get(k);
  if (!g) cache.set(k, (g = pack(sculptBody(shape(o), far ? 'open' : hold, far ? COARSE : 1), palette(o))));
  return g;
}
/** 开局前先把常见的人雕好，免得出场时卡一下 */
export function* warmFigures(list: Outfit[]) {
  for (const o of list) for (const far of [true, false]) { build(JSON.stringify(o), o, o.belt !== undefined ? 'pistol' : 'open', far); yield; }
}

const cache = new Map<string, BufferGeometry>();
/** 一种材质画全身：布料有织纹和绒边，皮肤透光，眼睛湿润，皮革与金属有高光 */
export function bodyMaterial() {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0 });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float kind;\nvarying float vKind;\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvKind = kind; vRest = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vKind;\nvarying vec3 vRest;')
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        float isSkin = step(0.5, vKind) * step(vKind, 1.5);
        float isHair = step(1.5, vKind) * step(vKind, 2.5);
        float isEye = step(2.5, vKind) * step(vKind, 3.5);
        float isHard = step(3.5, vKind);
        float isCloth = step(vKind, 0.5);
        float closeK = smoothstep(2.2, 0.5, length(vViewPosition));
        diffuseColor.rgb *= 1.0 + isCloth * closeK * 0.22 * (sin(vRest.x * 900.0 + vRest.z * 900.0) * sin(vRest.y * 1100.0));`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `#include <roughnessmap_fragment>
        roughnessFactor = isEye > 0.5 ? 0.12 : isHard > 0.5 ? 0.46 : isSkin > 0.5 ? 0.56 : isHair > 0.5 ? 0.5 : 0.88;`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
        {
          vec3 sv = (viewMatrix * vec4(${SUN_DIR.x.toFixed(4)}, ${SUN_DIR.y.toFixed(4)}, ${SUN_DIR.z.toFixed(4)}, 0.0)).xyz;
          float nl = dot(normal, sv);
          float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
          // 皮肤：明暗交界处泛红，布料：边缘一层绒光
          totalEmissiveRadiance += diffuseColor.rgb * isSkin * vec3(0.5, 0.13, 0.07) * smoothstep(-0.45, 0.05, nl) * smoothstep(0.5, 0.0, nl);
          totalEmissiveRadiance += diffuseColor.rgb * rim * (isCloth * 0.22 + isSkin * 0.12 + isHair * 0.3);
        }`);
  };
  return m;
}
const cloth = bodyMaterial();
const gunMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.55 });
const labels = new Map<string, MeshStandardMaterial>();
function label(text: string) {
  let m = labels.get(text);
  if (!m) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 96;
    const g = c.getContext('2d')!;
    g.fillStyle = '#f2f4f2';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '900 84px "PingFang SC","Microsoft YaHei","Noto Sans SC","WenQuanYi Zen Hei",sans-serif';
    g.fillText(text, 128, 50, 240);
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    m = new MeshStandardMaterial({ map: t, transparent: true, alphaTest: 0.3, roughness: 0.6 });
    labels.set(text, m);
  }
  return m;
}
export type GunShape = 'pistol' | 'smg' | 'shotgun';
const guns = new Map<GunShape, BufferGeometry>();
/** 枪口朝 +Z，握把在原点 */
function gunGeometry(k: GunShape) {
  let g = guns.get(k);
  if (g) return g;
  const o = new Geo();
  const steel = rgb(0x2a2d31); const dark = rgb(0x17191b); const wood = rgb(0x6b4022);
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, c: RGB) => o.box(x, y - h / 2, z, w, h, d, 0, c, { bottom: true });
  if (k === 'pistol') { box(0, 0.045, 0.06, 0.028, 0.036, 0.19, steel); box(0, 0.02, 0.05, 0.024, 0.02, 0.13, dark); box(0, -0.03, -0.012, 0.027, 0.105, 0.045, dark); box(0, 0.068, -0.02, 0.006, 0.01, 0.012, dark); box(0, 0.068, 0.145, 0.005, 0.01, 0.008, dark); }
  if (k === 'smg') { box(0, 0.05, 0.08, 0.04, 0.062, 0.3, steel); box(0, 0.052, 0.28, 0.02, 0.02, 0.12, dark); box(0, -0.035, 0.0, 0.03, 0.11, 0.045, dark); box(0, -0.06, 0.13, 0.026, 0.17, 0.04, dark); box(0, 0.045, -0.15, 0.028, 0.05, 0.18, dark); box(0, 0.095, 0.08, 0.016, 0.024, 0.09, dark); }
  if (k === 'shotgun') { box(0, 0.05, 0.05, 0.036, 0.055, 0.22, steel); box(0, 0.058, 0.4, 0.024, 0.024, 0.5, dark); box(0, 0.026, 0.36, 0.034, 0.034, 0.2, wood); box(0, 0.02, -0.17, 0.034, 0.07, 0.26, wood); box(0, -0.02, -0.03, 0.03, 0.07, 0.05, wood); }
  guns.set(k, (g = o.geometry()));
  return g;
}
/** 掉在地上的枪 */
export const gunMesh = (k: GunShape) => new Mesh(gunGeometry(k), gunMat);
/** 枪口到握把的距离 */
export const MUZZLE: Record<GunShape, number> = { pistol: 0.17, smg: 0.35, shotgun: 0.66 };

const IDENTITY = new Matrix4();
/** 一个可以摆姿势的人 */
export class Figure {
  readonly root = new Group();
  readonly bones: Bone[];
  readonly gun = new Mesh(undefined, gunMat);
  private held: GunShape | null = null;
  private readonly key: string;
  readonly near: SkinnedMesh;
  readonly far: SkinnedMesh;

  constructor(readonly outfit: Outfit) {
    this.key = JSON.stringify(outfit);
    this.bones = REST.map(() => new Bone());
    REST.forEach(([x, y, z, p], i) => {
      const b = this.bones[i];
      const q = p < 0 ? [0, 0, 0] : REST[p];
      b.position.set(x - q[0], y - q[1], z - q[2]);
      if (p >= 0) this.bones[p].add(b);
    });
    this.root.add(this.bones[0]);
    this.root.updateMatrixWorld(true);
    const skeleton = new Skeleton(this.bones);
    const make = (far: boolean) => {
      const m = new SkinnedMesh(build(this.key, outfit, 'open', far), cloth);
      m.bind(skeleton, IDENTITY);
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      m.visible = far;
      this.root.add(m);
      return m;
    };
    this.far = make(true);
    this.near = make(false);
    if (outfit.label) {
      const t = new Mesh(new PlaneGeometry(0.24, 0.09), label(outfit.label));
      t.position.set(0, 1.305 - REST[B.spine][1], -(outfit.vest !== undefined ? 0.157 : 0.134));
      t.rotation.y = Math.PI;
      this.bones[B.spine].add(t);
    }
    this.gun.castShadow = true;
    this.gun.visible = false;
    this.bones[B.spine].add(this.gun);
  }
  hold(k: GunShape | null) {
    if (k === this.held) return;
    this.held = k;
    this.gun.visible = !!k;
    if (k) this.gun.geometry = gunGeometry(k);
    this.near.geometry = build(this.key, this.outfit, !k ? 'open' : k === 'pistol' ? 'pistol' : 'long', false);
  }
  /** 按离镜头的距离换精细或粗略的身体 */
  detail(near: boolean) { this.near.visible = near; this.far.visible = !near; }
  get weapon() { return this.held; }
  dispose() { this.root.removeFromParent(); }
}
