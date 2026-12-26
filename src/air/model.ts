import {
  BoxGeometry, type BufferGeometry, CanvasTexture, CatmullRomCurve3, CircleGeometry, CylinderGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial, type Object3D, ShaderMaterial, SphereGeometry, SRGBColorSpace,
  TorusGeometry, TubeGeometry, Vector3,
} from 'three';
import { Geo, rgb, type RGB } from '../core/geo';
import { brick, cast, egg, mass, type Mold, rod, type Sdf } from '../foot/sculpt';

/**
 * 直升机：机身用隐式曲面雕出来，涂装从侧面投影一张图。
 * 机头朝 +Z，起落橇底部 y=0，旋翼轴在 z=-0.35。
 */
export type Livery = 'police' | 'news';
const Z0 = -7.5; const Z1 = 3.1; const Y1 = 4;
const HUB = [0, 3.28, -0.35] as const;
const TAIL = [0, 2.42, -6.62] as const;

const ring = (c: readonly [number, number, number], R: number, half: number, r: number): Sdf => (x, y, z) => Math.hypot(Math.max(0, Math.abs(Math.hypot(y - c[1], z - c[2]) - R) - 0.035), Math.max(0, Math.abs(x - c[0]) - half)) - r;
const bore = (c: readonly [number, number, number], R: number): Sdf => (_x, y, z) => Math.hypot(y - c[1], z - c[2]) - R;

let molds: [Mold, Mold] | null = null;
/** 机身与尾部只雕一次，两种涂装共用 */
function sculpt() {
  if (molds) return molds;
  const cabin = mass([
    [egg([0, 1.5, 1.2], [0.92, 0.94, 1.72], 0.06), 0.1],
    [brick([0, 1.5, -0.15], [0.9, 0.86, 1.25], 0.42), 0.55],
    [egg([0, 1.35, -1.35], [0.78, 0.7, 1.15]), 0.4],
    [brick([0, 2.45, -0.75], [0.52, 0.34, 1.5], 0.24, 0, -0.02), 0.34],
    [egg([0, 2.42, 0.55], [0.42, 0.26, 0.75]), 0.3],
    [rod([0, 1.98, -1.7], [0, 2.3, -6.2], 0.46, 0.18), 0.5],
  ]);
  const intake = (s: number): Sdf => egg([s * 0.5, 2.55, 0.32], [0.17, 0.13, 0.3]);
  const hull: Sdf = (x, y, z) => { const d = cabin(x, y, z); return z > -0.6 && y > 2.2 ? Math.max(d, -Math.min(intake(1)(x, y, z), intake(-1)(x, y, z))) : d; };
  const fin = mass([
    [ring(TAIL, 0.6, 0.13, 0.055), 0.1],
    [brick([0, 3.22, -6.95], [0.075, 0.62, 0.36], 0.07, 0, -0.36), 0.16],
    [brick([0, 1.72, -6.66], [0.06, 0.3, 0.26], 0.055, 0, 0.3), 0.12],
    [rod([0, 2.28, -5.6], [0, 2.33, -6.1], 0.22, 0.17), 0.14],
  ]);
  const hole = bore(TAIL, 0.565);
  const tail: Sdf = (x, y, z) => Math.max(fin(x, y, z), -hole(x, y, z));
  molds = [cast(hull, [-1.3, 0.2, -5.95], [1.3, 3.1, 3.2], 0.074), cast(tail, [-0.32, 1.3, -7.5], [0.32, 4, -5.8], 0.05)];
  return molds;
}

/** 按左右两侧拆开并写入投影坐标：上半张图是左侧，下半张是右侧，两边的字都正着 */
function hullGeometry() {
  const g = new Geo();
  for (const m of sculpt()) {
    const seen = new Map<number, number>();
    const at = (i: number, left: boolean) => {
      const k = i * 2 + (left ? 1 : 0);
      let q = seen.get(k);
      if (q === undefined) {
        const x = m.pos[i * 3]; const y = m.pos[i * 3 + 1]; const z = m.pos[i * 3 + 2];
        const u = left ? (Z1 - z) / (Z1 - Z0) : (z - Z0) / (Z1 - Z0);
        const a = 0.55 + 0.45 * m.ao[i];
        q = g.v(x, y, z, m.nor[i * 3], m.nor[i * 3 + 1], m.nor[i * 3 + 2], u, (left ? 0.5 : 0) + (y / Y1) * 0.5, [a, a, a]);
        seen.set(k, q);
      }
      return q;
    };
    for (let i = 0; i < m.idx.length; i += 3) {
      const [a, b, c] = [m.idx[i], m.idx[i + 1], m.idx[i + 2]];
      const left = m.pos[a * 3] + m.pos[b * 3] + m.pos[c * 3] > 0;
      g.tri(at(a, left), at(b, left), at(c, left));
    }
  }
  return g.geometry();
}

const FONT = '"Barlow Condensed","Arial Narrow","Helvetica Neue",Arial,sans-serif';
/** 涂装：颜色一张，粗糙度与金属度一张 */
function paint(kind: Livery) {
  const W = 2048; const H = 512;
  const make = () => { const c = document.createElement('canvas'); c.width = W; c.height = H * 2; return c; };
  const cc = make(); const cr = make();
  const g = cc.getContext('2d')!; const r = cr.getContext('2d')!;
  const police = kind === 'police';
  const base = police ? '#1d2d4a' : '#f1efe8';
  const second = police ? '#eef0ee' : '#d9291d';
  for (const half of [0, 1]) {
    const px = (z: number) => (half === 0 ? (Z1 - z) : (z - Z0)) / (Z1 - Z0) * W;
    const py = (y: number) => H - (y / Y1) * H;
    const shape = (pts: readonly (readonly [number, number])[], round = 0) => {
      const p = new Path2D();
      if (!round) pts.forEach(([z, y], i) => (i ? p.lineTo(px(z), py(y)) : p.moveTo(px(z), py(y))));
      else {
        const n = pts.length;
        const mid = (a: readonly [number, number], b: readonly [number, number]) => [px((a[0] + b[0]) / 2), py((a[1] + b[1]) / 2)] as const;
        p.moveTo(...mid(pts[n - 1], pts[0]));
        pts.forEach((q, i) => { const nx = pts[(i + 1) % n]; p.arcTo(px(q[0]), py(q[1]), px(nx[0]), py(nx[1]), round); p.lineTo(...mid(q, nx)); });
      }
      p.closePath();
      return p;
    };
    for (const c of [g, r]) { c.save(); c.setTransform(1, 0, 0, 1, 0, half * H); c.beginPath(); c.rect(0, 0, W, H); c.clip(); }
    g.fillStyle = base; g.fillRect(0, 0, W, H);
    r.fillStyle = 'rgb(255,78,36)'; r.fillRect(0, 0, W, H);
    // 腰线与尾梁的色带
    g.fillStyle = second;
    if (police) {
      g.fill(shape([[3.2, 1.12], [1.2, 1.12], [-0.9, 1.5], [-6.2, 2.24], [-6.2, 2.42], [-1.2, 1.86], [0.4, 1.4], [3.2, 1.34]]));
      g.fillStyle = '#d8b13c';
      g.fill(shape([[3.2, 1.06], [1.2, 1.06], [-0.9, 1.44], [-6.2, 2.19], [-6.2, 2.24], [-0.9, 1.5], [1.2, 1.12], [3.2, 1.12]]));
      g.fillStyle = second; g.fill(shape([[-6.4, 4.1], [-7.6, 4.1], [-7.6, 3.05], [-6.4, 2.95]]));
    } else {
      g.fill(shape([[3.2, 0.3], [3.2, 1.14], [0.8, 1.1], [-1.4, 1.62], [-6, 2.26], [-6, 2.02], [-2, 0.3]]));
      g.fill(shape([[-6.1, 4.1], [-7.6, 4.1], [-7.6, 1.2], [-6.1, 1.2]]));
      g.fillStyle = '#1c2124'; g.fill(shape([[3.2, 1.14], [0.8, 1.1], [-1.4, 1.62], [-6, 2.26], [-6, 2.31], [-1.4, 1.69], [0.8, 1.17], [3.2, 1.21]]));
    }
    // 玻璃
    const glass = (pts: readonly (readonly [number, number])[], round: number) => {
      const p = shape(pts, round);
      const s = g.createLinearGradient(0, py(2.3), 0, py(1.2));
      s.addColorStop(0, '#26343d'); s.addColorStop(0.45, '#121a1f'); s.addColorStop(1, '#0a0f12');
      g.fillStyle = s; g.fill(p);
      g.lineWidth = 7; g.strokeStyle = police ? '#0f1829' : '#1c2124'; g.stroke(p);
      r.fillStyle = 'rgb(255,14,120)'; r.fill(p);
    };
    glass([[3.4, 2.7], [1.62, 2.5], [1.38, 1.42], [3.4, 1.42]], 26);
    glass([[1.36, 2.22], [0.62, 2.24], [0.62, 1.4], [1.2, 1.4]], 24);
    glass([[0.42, 2.2], [-0.42, 2.18], [-0.42, 1.52], [0.42, 1.46]], 24);
    glass([[-0.6, 2.14], [-1.2, 1.98], [-1.2, 1.66], [-0.6, 1.56]], 22);
    glass([[3.2, 1.12], [2.1, 1.02], [1.95, 0.82], [3.2, 0.78]], 14);
    // 舱门缝、铆钉线、检修口
    g.strokeStyle = police ? 'rgba(4,9,18,.75)' : 'rgba(30,34,36,.6)'; g.lineWidth = 3.5;
    g.stroke(shape([[1.5, 2.3], [0.53, 2.31], [0.53, 0.86], [1.32, 0.86]], 22));
    g.stroke(shape([[0.51, 2.3], [-0.5, 2.27], [-0.5, 0.84], [0.51, 0.84]], 22));
    g.lineWidth = 2;
    for (const z of [-1.8, -2.9, -4, -5.1]) { g.beginPath(); g.moveTo(px(z), py(1)); g.lineTo(px(z), py(3)); g.stroke(); }
    g.strokeRect(Math.min(px(0.1), px(-0.9)), py(2.72), Math.abs(px(0.1) - px(-0.9)), py(2.36) - py(2.72));
    g.fillStyle = 'rgba(12,15,17,.85)';
    for (let i = 0; i < 6; i++) { const z = -1.15 - i * 0.12; g.fillRect(Math.min(px(z), px(z - 0.06)), py(2.62), Math.abs(px(z) - px(z - 0.06)), py(2.38) - py(2.62)); }
    // 门把手
    for (const z of [0.7, -0.32]) { g.fillStyle = '#9aa1a4'; g.fillRect(Math.min(px(z), px(z + 0.16)), py(1.3), Math.abs(px(z) - px(z + 0.16)), 7); }
    // 字
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const text = (s: string, z: number, y: number, size: number, color: string, tilt = 0, width?: number) => {
      g.save(); g.translate(px(z), py(y)); g.rotate(half === 0 ? -tilt : tilt); g.font = `900 ${size}px ${FONT}`; g.fillStyle = color; g.scale(1.42, 1); g.fillText(s, 0, 0, width); g.restore();
    };
    if (police) { text('POLICE', -3.2, 2.08, 56, '#ffffff', 0.09); text('POLICE', -0.02, 1.12, 54, '#ffffff'); text('01', -6.98, 3.4, 60, '#1d2d4a'); } else { text('NEWS 8', -3.1, 2.12, 56, '#c71f14', 0.09); text('NEWS 8', 0.02, 1.0, 54, '#ffffff'); text('8', -7, 3.38, 66, '#ffffff'); }
    // 使用痕迹
    g.fillStyle = 'rgba(10,12,14,.22)'; g.fill(shape([[-1.6, 2.6], [-3.6, 2.5], [-3.6, 2.36], [-1.6, 2.3]], 20));
    for (const c of [g, r]) c.restore();
  }
  const tex = (c: HTMLCanvasElement, color: boolean) => { const t = new CanvasTexture(c); if (color) t.colorSpace = SRGBColorSpace; t.anisotropy = 8; return t; };
  return { map: tex(cc, true), orm: tex(cr, false) };
}

const DARK = rgb(0x1b1e21); const STEEL = rgb(0x767d80); const BLACK = rgb(0x0b0d0f);
const tube = (pts: [number, number, number][], r: number, n = 18) => new TubeGeometry(new CatmullRomCurve3(pts.map((p) => new Vector3(...p))), n, r, 8);
function put(g: Geo, geo: BufferGeometry, col: RGB, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  geo.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
  g.add(geo, col);
  geo.dispose();
}

/** 起落橇、桨毂、平尾、天线这些硬件 */
function hardware(kind: Livery) {
  const g = new Geo();
  const trim = rgb(kind === 'police' ? 0x22304a : 0xc9241a);
  for (const s of [1, -1]) {
    put(g, tube([[s * 1.12, 0.36, 2.28], [s * 1.14, 0.13, 1.98], [s * 1.14, 0.06, 1.55], [s * 1.14, 0.06, -1.5], [s * 1.14, 0.06, -1.85]], 0.055, 26), STEEL);
    for (const z of [1.15, -0.95]) put(g, tube([[s * 1.14, 0.08, z], [s * 1.02, 0.46, z], [s * 0.6, 0.72, z], [0, 0.78, z]], 0.05, 14), DARK);
    put(g, new BoxGeometry(0.16, 0.03, 0.42), DARK, s * 1.02, 0.42, 0.95);
    // 平尾与端板
    put(g, new BoxGeometry(1.25, 0.05, 0.42), trim, s * 0.72, 2.3, -5.25);
    put(g, new BoxGeometry(0.05, 0.56, 0.5), trim, s * 1.36, 2.4, -5.32, 0.12);
    // 排气管
    put(g, new CylinderGeometry(0.13, 0.16, 0.5, 14, 1, true), STEEL, s * 0.3, 2.5, -2.28, Math.PI / 2 - 0.12);
    put(g, new CircleGeometry(0.125, 14), BLACK, s * 0.3, 2.5, -2.34, Math.PI);
  }
  // 桅杆、桨毂与变距拉杆
  put(g, new CylinderGeometry(0.075, 0.1, 0.62, 12), STEEL, HUB[0], HUB[1] - 0.33, HUB[2]);
  put(g, new CylinderGeometry(0.24, 0.3, 0.09, 20), DARK, HUB[0], HUB[1] - 0.46, HUB[2]);
  // 尾桨罩里的支架
  put(g, new BoxGeometry(0.03, 1.12, 0.06), DARK, -0.1, TAIL[1], TAIL[2], 0.5);
  put(g, new BoxGeometry(0.03, 1.12, 0.06), DARK, -0.1, TAIL[1], TAIL[2], -1);
  put(g, new CylinderGeometry(0.1, 0.1, 0.24, 14), DARK, 0, TAIL[1], TAIL[2], 0, 0, Math.PI / 2);
  // 风挡中柱、天线、空速管
  put(g, tube([[0, 2.33, 1.62], [0, 2.06, 2.36], [0, 1.6, 2.84], [0, 1.16, 2.86]], 0.026, 16), DARK);
  put(g, new BoxGeometry(0.025, 0.34, 0.2), DARK, 0, 2.78, -2.6, 0.4);
  put(g, tube([[0, 0.62, -1], [0, 0.4, -1.1], [0, 0.34, -1.9]], 0.014, 10), DARK);
  put(g, tube([[0.36, 1.16, 2.7], [0.38, 1.1, 3.2]], 0.013, 6), STEEL);
  if (kind === 'news') { put(g, new CylinderGeometry(0.2, 0.2, 0.09, 18), rgb(0xe8e6de), 0, 0.6, -0.3); put(g, tube([[0.7, 0.8, -0.9], [0.95, 0.6, -1.2], [0.98, 0.55, -2.6]], 0.03, 12), DARK); }
  return g.geometry();
}
/** 云台：police 是探照灯加红外球，news 是摄影球 */
function lamp(kind: Livery) {
  const g = new Geo();
  if (kind === 'police') {
    put(g, new CylinderGeometry(0.2, 0.15, 0.36, 22), DARK, 0, 0, 0.02, Math.PI / 2);
    put(g, new TorusGeometry(0.195, 0.022, 8, 24), STEEL, 0, 0, 0.2);
    put(g, new CircleGeometry(0.18, 24), rgb(0xfff4dc), 0, 0, 0.205);
  } else {
    put(g, new SphereGeometry(0.24, 24, 18), rgb(0xe8e6de));
    put(g, new CylinderGeometry(0.1, 0.115, 0.1, 20), DARK, 0, 0.02, 0.21, Math.PI / 2);
    put(g, new CircleGeometry(0.09, 20), BLACK, 0, 0.02, 0.262);
  }
  return g.geometry();
}
function blades(tip: RGB) {
  const g = new Geo();
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    put(g, new BoxGeometry(0.09, 0.07, 0.72), DARK, Math.sin(a) * 0.42, 0, Math.cos(a) * 0.42, 0, a);
    // 桨叶：根部窄、中段宽、尖端后掠，带一点下垂
    const b = new BoxGeometry(0.31, 0.028, 4.55, 1, 1, 9);
    const p = b.getAttribute('position');
    for (let k = 0; k < p.count; k++) {
      const z = p.getZ(k) + 3.05;
      const w = Math.min(1, 0.55 + (z - 0.78) * 0.5) * (z > 4.8 ? 0.62 : 1);
      p.setXYZ(k, p.getX(k) * w + (z > 4.7 ? -0.05 : 0), p.getY(k) * (p.getX(k) > 0 ? 1 : 0.4) - ((z / 5.3) ** 2) * 0.05 + p.getX(k) * 0.12, z);
    }
    b.computeVertexNormals();
    b.rotateY(a);
    g.add(b, DARK);
    b.dispose();
    put(g, new BoxGeometry(0.2, 0.034, 0.34), tip, Math.sin(a) * 5.2 - 0.05 * Math.cos(a), -0.05, Math.cos(a) * 5.2 + 0.05 * Math.sin(a), 0, a);
  }
  put(g, new CylinderGeometry(0.13, 0.19, 0.16, 18), STEEL, 0, 0.02, 0);
  put(g, new SphereGeometry(0.13, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), DARK, 0, 0.09, 0);
  return g.geometry();
}
function fan() {
  const g = new Geo();
  for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; put(g, new BoxGeometry(0.02, 0.46, 0.085), DARK, 0, Math.cos(a) * 0.31, Math.sin(a) * 0.31, a, 0, 0); }
  return g.geometry();
}

/** 高速旋转时的桨盘：半透明，带几道转动的明暗 */
const discMaterial = () => new ShaderMaterial({
  transparent: true, depthWrite: false, side: DoubleSide, uniforms: { uA: { value: 0 }, uK: { value: 1 } },
  vertexShader: 'varying vec2 vP; void main() { vP = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `varying vec2 vP; uniform float uA, uK;
    void main() {
      float r = length(vP); if (r > 1.0) discard;
      float a = atan(vP.y, vP.x) + uA;
      float s = pow(0.5 + 0.5 * cos(a * 4.0), 5.0);
      float edge = smoothstep(1.0, 0.985, r) * smoothstep(0.03, 0.12, r);
      float tip = smoothstep(0.945, 0.955, r) * smoothstep(0.985, 0.975, r);
      gl_FragColor = vec4(mix(vec3(0.035, 0.038, 0.042), vec3(0.62, 0.6, 0.5), tip * 0.7), edge * (0.13 + 0.2 * s * (1.0 - r * 0.45) + tip * 0.12) * uK);
      #include <colorspace_fragment>
    }`,
});

export interface ChopperModel {
  root: Group;
  /** 旋翼转过 dt 秒；k 为转速 0..1 */
  spin(dt: number, k: number): void;
  /** 云台（探照灯或摄影球），局部坐标系里指向目标 */
  gimbal: Object3D;
  dispose(): void;
}
let hull: BufferGeometry | null = null;
export function buildChopper(kind: Livery): ChopperModel {
  hull ??= hullGeometry();
  const root = new Group();
  const { map, orm } = paint(kind);
  const skin = new MeshStandardMaterial({ map, roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1, vertexColors: true, envMapIntensity: 1.35 });
  const hard = new MeshStandardMaterial({ vertexColors: true, roughness: 0.46, metalness: 0.35, side: DoubleSide });
  const add = (o: Mesh, shadow = true) => { o.castShadow = shadow; o.receiveShadow = shadow; o.frustumCulled = false; return o; };
  root.add(add(new Mesh(hull, skin)), add(new Mesh(hardware(kind), hard)));
  const rotor = new Group();
  rotor.position.set(...HUB);
  const blade = add(new Mesh(blades(rgb(kind === 'police' ? 0xe0b93f : 0xf0efe9)), hard));
  const disc = new Mesh(new CircleGeometry(5.38, 56), discMaterial());
  disc.rotation.x = -Math.PI / 2;
  disc.renderOrder = 4;
  rotor.add(blade, disc);
  const tail = add(new Mesh(fan(), hard), false);
  tail.position.set(...TAIL);
  const gimbal = new Group();
  gimbal.position.set(kind === 'police' ? -0.5 : 0, 0.62, kind === 'police' ? 1.35 : 2.05);
  gimbal.add(add(new Mesh(lamp(kind), hard)));
  root.add(rotor, tail, gimbal);
  if (kind === 'police') {
    // 红外球固定在另一侧
    const g = new Geo();
    put(g, new SphereGeometry(0.2, 20, 14), DARK, 0.5, 0.6, 1.5);
    put(g, new CircleGeometry(0.07, 16), rgb(0x3b5a66), 0.5, 0.58, 1.705);
    root.add(add(new Mesh(g.geometry(), hard)));
  }
  let a = 0;
  return {
    root, gimbal,
    spin(dt, k) {
      a = (a + dt * k * 38) % (Math.PI * 2);
      blade.rotation.y = a;
      tail.rotation.x = a * 3.1;
      const m = disc.material as ShaderMaterial;
      m.uniforms.uA.value = -a * 0.31;
      m.uniforms.uK.value = Math.max(0, k * 1.4 - 0.4);
    },
    dispose() { for (const t of [map, orm]) t.dispose(); skin.dispose(); hard.dispose(); },
  };
}
