import { fbm, noise2, smoothstep } from '../core/math';

/**
 * 地图的“设计图”。坐标：x 向东，z 向南，y 向上，单位米。
 * 西岸是城区和老城，东岸是村庄、农田和云岭，外围一圈是环城高速。
 */

/** 可玩区域半边长 */
export const WORLD_HALF = 1120;
export const CITY_Y = 9;
export const WATER_Y = 0;

export type RoadKind =
  | 'highway' | 'ramp' | 'avenue' | 'street' | 'lane' | 'country' | 'mountain' | 'village' | 'dirt';

export interface RoadSpec {
  width: number;
  sidewalk: number;
  /** 每方向车道数 */
  lanes: number;
  /** 参考车速 km/h，供 AI 与测试使用 */
  speed: number;
  grip: number;
}

export const ROAD_SPECS: Record<RoadKind, RoadSpec> = {
  highway: { width: 27, sidewalk: 0, lanes: 3, speed: 130, grip: 1 },
  ramp: { width: 7.5, sidewalk: 0, lanes: 1, speed: 60, grip: 1 },
  avenue: { width: 16, sidewalk: 4.5, lanes: 2, speed: 60, grip: 1 },
  street: { width: 10.5, sidewalk: 3.5, lanes: 1, speed: 50, grip: 1 },
  lane: { width: 8, sidewalk: 2.2, lanes: 1, speed: 35, grip: 0.96 },
  country: { width: 9, sidewalk: 0, lanes: 1, speed: 80, grip: 1 },
  mountain: { width: 8.6, sidewalk: 0, lanes: 1, speed: 55, grip: 1 },
  village: { width: 7.2, sidewalk: 0, lanes: 1, speed: 35, grip: 0.96 },
  dirt: { width: 6, sidewalk: 0, lanes: 1, speed: 45, grip: 0.8 },
};

// ───────────────────────── 河流 ─────────────────────────

export const riverX = (z: number) => 40 + 75 * Math.sin(z / 250 + 0.6) + 25 * Math.sin(z / 97);
const riverSlope = (z: number) => 0.3 * Math.cos(z / 250 + 0.6) + 0.2577 * Math.cos(z / 97);
export const riverHalf = (z: number) => 42 + 6 * Math.sin(z / 190);
/** 到河中心线的近似垂直距离 */
export function riverDistance(x: number, z: number) {
  const s = riverSlope(z);
  return Math.abs(x - riverX(z)) / Math.sqrt(1 + s * s);
}
/** 1 = 河道中央，0 = 岸上 */
export function riverMask(x: number, z: number) {
  const h = riverHalf(z);
  return 1 - smoothstep(h - 14, h + 20, riverDistance(x, z));
}

/** 河边的码头：side 为 -1 西岸、1 东岸 */
export interface Dock { id: string; name: string; z: number; side: 1 | -1; /** 河心到岸的方向 */ mx: number; mz: number; /** 沿河方向 */ tx: number; tz: number; cx: number; cz: number; half: number }
const dock = (id: string, name: string, z: number, side: 1 | -1): Dock => {
  const s = riverSlope(z);
  const l = Math.hypot(1, s);
  const mx = side / l; const mz = (-s * side) / l;
  return { id, name, z, side, mx, mz, tx: -mz * 1, tz: mx * 1, cx: riverX(z), cz: z, half: riverHalf(z) };
};
export const DOCKS: readonly Dock[] = [
  dock('north', '北码头', -205, -1), dock('west', '滨江码头', 128, -1), dock('south', '老城码头', 505, -1), dock('east', '河东码头', -118, 1), dock('farm', '麦田码头', 470, 1),
];
/** 栈桥离河心多远接到岸上，以及它沿河方向的位置 */
export const DOCK_GATE = { from: 73, at: -9, half: 1.7 };
/** 码头局部坐标 → 世界坐标：a 沿河，b 离河心 */
export const dockPoint = (d: Dock, a: number, b: number) => ({ x: d.cx + d.tx * a + d.mx * b, z: d.cz + d.tz * a + d.mz * b });
/** 世界坐标离哪个码头的栈桥口很近：护栏留口子，不种树 */
export function dockGate(x: number, z: number, margin = 0) {
  return DOCKS.some((d) => {
    const dx = x - d.cx; const dz = z - d.cz;
    const a = dx * d.tx + dz * d.tz; const b = dx * d.mx + dz * d.mz;
    return Math.abs(a - DOCK_GATE.at) < DOCK_GATE.half + margin && b > d.half - 12 && b < DOCK_GATE.from + 6;
  });
}

// ───────────────────────── 地形 ─────────────────────────

export const MOUNTAIN = { x: 500, z: -440, r: 335, h: 94 };

/** 不含河道的自然地面高度（道路据此定标高） */
export function baseHeight(x: number, z: number) {
  const east = x - riverX(z);
  let h = CITY_Y;
  const rural = smoothstep(90, 330, east);
  if (rural > 0) h += rural * ((fbm(x / 260 + 5, z / 260 + 3, 2) - 0.4) * 24);

  const md = Math.hypot(x - MOUNTAIN.x, z - MOUNTAIN.z) / MOUNTAIN.r;
  if (md < 1) {
    const m = 1 - smoothstep(0, 1, md);
    h += m * MOUNTAIN.h * (0.86 + 0.28 * fbm(x / 95, z / 95, 3)) + m * (1 - m) * 26 * (noise2(x / 34, z / 34) - 0.5);
  }

  // 地图边界的丘陵
  const edge = Math.max(Math.abs(x), Math.abs(z)) + 34 * (noise2(x / 120, z / 120) - 0.5);
  const e = smoothstep(985, 1120, edge);
  if (e > 0) h += e * (42 + 70 * fbm(x / 150 + 40, z / 150, 3)) * (1 - 0.92 * riverMaskWide(x, z));
  return Math.max(h, 4.5);
}
function riverMaskWide(x: number, z: number) {
  return 1 - smoothstep(60, 170, riverDistance(x, z));
}
/** 含河道的自然地面高度 */
export function naturalHeight(x: number, z: number) {
  const h = baseHeight(x, z);
  const m = riverMask(x, z);
  return m > 0 ? h + (-6.5 - h) * m : h;
}

// ───────────────────────── 路网 ─────────────────────────

export interface NodeDef { id: string; x: number; z: number }
export interface EdgeDef {
  a: string; b: string; kind: RoadKind; name: string;
  via?: [number, number][];
  /** 过河时桥面额外拱起的高度 */
  arch?: number;
  bridge?: 'cable' | 'truss';
}
export interface InterchangeDef { id: string; name: string; x: number; z: number }

const nodes: NodeDef[] = [];
const edges: EdgeDef[] = [];
const N = (id: string, x: number, z: number) => nodes.push({ id, x, z });
const E = (a: string, b: string, kind: RoadKind, name: string, via?: [number, number][], extra?: Partial<EdgeDef>) =>
  edges.push({ a, b, kind, name, via, ...extra });

// 环城高速（圆角矩形，附带缓和的起伏弯）
export const HIGHWAY = { hx: 880, hz: 800, radius: 300, name: '9 号环城高速' };
export const INTERCHANGES: InterchangeDef[] = [
  { id: 'W', name: '西门互通', x: -880, z: 0 },
  { id: 'N', name: '北郊互通', x: -460, z: -800 },
  { id: 'S', name: '南郊互通', x: -450, z: 800 },
  { id: 'SE', name: '麦田互通', x: 420, z: 800 },
  { id: 'E', name: '绿野互通', x: 880, z: 170 },
];

// 城区方格网
export const CITY_X = [-720, -590, -460, -330, -200];
export const CITY_Z = [-440, -300, -150, 0, 150, 300];
const V_NAMES = ['西环路', '学院路', '中央大道', '电台路', '联合路'];
const H_NAMES = ['北站街', '工业大道', '枫树街', '自由大道', '体育场街', '南门街'];
const V_KIND: RoadKind[] = ['street', 'street', 'avenue', 'street', 'street'];
const H_KIND: RoadKind[] = ['street', 'avenue', 'street', 'avenue', 'street', 'street'];
const RIVERSIDE = 84;

CITY_Z.forEach((z, j) => {
  CITY_X.forEach((x, i) => N(`c${i}${j}`, x, z));
  N(`r${j}`, riverX(z) - RIVERSIDE, z);
});
/** 去掉这一段，让两个街区合并成中央公园 */
const SKIP = new Set(['c14-c24']);
CITY_Z.forEach((_, j) => {
  for (let i = 0; i < 4; i++) E(`c${i}${j}`, `c${i + 1}${j}`, H_KIND[j], H_NAMES[j]);
  E(`c4${j}`, `r${j}`, H_KIND[j], H_NAMES[j]);
});
CITY_X.forEach((_, i) => {
  for (let j = 0; j < 5; j++) E(`c${i}${j}`, `c${i}${j + 1}`, V_KIND[i], V_NAMES[i]);
});
const alongRiver = (z0: number, z1: number, side: number): [number, number][] => {
  const n = Math.max(1, Math.round(Math.abs(z1 - z0) / 40));
  const out: [number, number][] = [];
  for (let k = 1; k < n; k++) {
    const z = z0 + ((z1 - z0) * k) / n;
    out.push([riverX(z) + side, z]);
  }
  return out;
};
for (let j = 0; j < 5; j++) E(`r${j}`, `r${j + 1}`, 'avenue', '滨江大道', alongRiver(CITY_Z[j], CITY_Z[j + 1], -RIVERSIDE));

// 老城：弯曲的街巷
N('o1', -655, 408); N('o2', -530, 452); N('o3', -392, 398); N('o4', -248, 452);
N('o5', -612, 560); N('o6', -452, 585); N('o7', -318, 548); N('o8', -168, 588);
N('r6', riverX(585) - RIVERSIDE, 585);
E('c05', 'o1', 'lane', '染坊巷', [[-705, 350]]);
E('c25', 'o2', 'lane', '钟楼街', [[-468, 352], [-505, 398]]);
E('c35', 'o3', 'lane', '石桥巷', [[-352, 342]]);
E('c45', 'o4', 'lane', '酒坊街', [[-188, 352], [-222, 402]]);
E('o1', 'o2', 'lane', '老城南街', [[-618, 448], [-572, 434]]);
E('o2', 'o3', 'lane', '老城南街', [[-492, 486], [-440, 446]]);
E('o3', 'o4', 'lane', '老城南街', [[-346, 384], [-300, 428]]);
E('o1', 'o5', 'lane', '桶匠巷', [[-668, 462], [-628, 510]]);
E('o2', 'o6', 'lane', '钟楼街', [[-520, 510], [-470, 536]]);
E('o3', 'o7', 'lane', '石桥巷', [[-380, 456], [-332, 496]]);
E('o4', 'o8', 'lane', '酒坊街', [[-236, 508], [-188, 536]]);
E('o5', 'o6', 'lane', '码头街', [[-568, 604], [-508, 566]]);
E('o6', 'o7', 'lane', '码头街', [[-410, 612], [-360, 566]]);
E('o7', 'o8', 'lane', '码头街', [[-270, 532], [-216, 580]]);
E('o8', 'r6', 'lane', '码头街', [[-118, 572]]);
E('r5', 'r6', 'avenue', '滨江大道', alongRiver(300, 585, -RIVERSIDE));

// 跨河：三座城市桥
N('e1', riverX(0) + 98, 0); N('e2', riverX(-300) + 98, -300); N('e3', riverX(300) + 98, 300);
E('r3', 'e1', 'avenue', '自由大桥', undefined, { arch: 4, bridge: 'cable' });
E('r1', 'e2', 'avenue', '工业大桥', undefined, { arch: 1.5 });
E('r5', 'e3', 'street', '老铁桥', undefined, { arch: 1, bridge: 'truss' });

// 东岸乡道与绿野镇
N('v1', 402, 52); N('v2', 525, 92); N('v3', 505, 212); N('v4', 380, 196); N('v5', 640, 172);
E('e2', 'e1', 'country', '河东路', [[118, -228], [112, -150], [142, -72]]);
E('e1', 'e3', 'country', '河东路', [[238, 70], [226, 150], [262, 226]]);
E('e1', 'v1', 'country', '绿野路', [[250, -28], [325, 12]]);
E('v1', 'v2', 'village', '镇东街', [[460, 58]]);
E('v2', 'v3', 'village', '谷仓路', [[534, 152]]);
E('v3', 'v4', 'village', '镇南街', [[442, 222]]);
E('v4', 'v1', 'village', '教堂路', [[374, 124]]);
E('v2', 'v5', 'country', '绿野路', [[586, 116]]);
E('v3', 'v5', 'village', '果园路', [[570, 214]]);
E('v4', 'e3', 'country', '绿野路', [[318, 236], [268, 292]]);
// 农田
N('f1', 318, 452); N('f2', 520, 418); N('f3', 716, 392); N('f4', 640, 596); N('f5', 418, 628);
E('e3', 'f1', 'country', '麦田路', [[238, 380]]);
E('f1', 'f2', 'dirt', '农场小道', [[420, 462]]);
E('v3', 'f2', 'country', '麦田路', [[486, 310]]);
E('f2', 'f3', 'dirt', '农场小道', [[620, 430]]);
E('f3', 'v5', 'country', '果园路', [[738, 300], [700, 226]]);
E('f2', 'f4', 'country', '麦田路', [[556, 512]]);
E('f4', 'f3', 'dirt', '农场小道', [[722, 510]]);
E('f4', 'f5', 'country', '麦田路', [[530, 640]]);
E('f5', 'f1', 'dirt', '农场小道', [[340, 550]]);

// 云岭盘山公路：西南坡是连续发卡弯，东坡一路盘下
const polar = (deg: number, r: number): [number, number] => {
  const a = (deg * Math.PI) / 180;
  return [MOUNTAIN.x + Math.cos(a) * r, MOUNTAIN.z + Math.sin(a) * r];
};
{
  /** 发卡弯：在角度 deg 处从半径 r1 掉头到 r2，dir 为掉头前的角度变化方向 */
  const hairpin = (deg: number, r1: number, r2: number, dir: number): [number, number][] => {
    const a = (deg * Math.PI) / 180;
    const [cx, cz] = polar(deg, (r1 + r2) / 2);
    const R = (r1 - r2) / 2;
    return [0, 45, 90, 135, 180].map((d) => {
      const f = (d * Math.PI) / 180;
      const u = R * Math.cos(f);
      const t = R * Math.sin(f) * dir;
      return [cx + Math.cos(a) * u - Math.sin(a) * t, cz + Math.sin(a) * u + Math.cos(a) * t];
    });
  };
  const [tx, tz] = polar(248, 60);
  N('m1', tx, tz);
  E('e2', 'm1', 'mountain', '云岭盘山路', [
    [160, -318], polar(159, 312), polar(140, 292), polar(120, 290), polar(100, 286),
    ...hairpin(84, 282, 232, -1), polar(104, 230), polar(124, 236), polar(144, 230),
    ...hairpin(158, 228, 178, 1), polar(138, 176), polar(116, 182), polar(98, 176),
    ...hairpin(82, 174, 124, -1), polar(108, 122), polar(136, 126), polar(164, 114), polar(194, 96), polar(222, 74),
  ]);
  E('m1', 'v5', 'mountain', '云岭盘山路', [
    polar(276, 72), polar(304, 92), polar(330, 116), polar(352, 140), polar(12, 160), polar(28, 174),
    ...hairpin(43, 182, 234, -1), polar(26, 238), polar(8, 240),
    ...hairpin(352, 242, 292, 1), polar(8, 296), polar(26, 300), polar(42, 310), polar(54, 338), [690, -56], [652, 52],
  ]);
}

// 连接互通
E('c03', 'W:in', 'country', '自由大道西', undefined);
E('c20', 'N:in', 'country', '北郊路', [[-452, -540], [-486, -640]]);
E('o6', 'S:in', 'country', '南郊路', [[-470, 640], [-430, 696]]);
E('f5', 'SE:in', 'country', '麦田路', [[404, 690]]);
E('v5', 'E:in', 'country', '绿野路', [[730, 178]]);

export const NODES = nodes;
export const EDGES = edges.filter((e) => !SKIP.has(`${e.a}-${e.b}`));

// ───────────────────────── 区域名称 ─────────────────────────

export function districtAt(x: number, z: number): string {
  if (riverMask(x, z) > 0.5) return '银水河';
  if (Math.abs(x) > 830 || Math.abs(z) > 745) return '环城高速';
  if (x < riverX(z)) {
    if (z > 320) return '老城';
    if (x > -240) return '滨江';
    if (z < -230) return '北站工业区';
    return '中央区';
  }
  if (Math.hypot(x - MOUNTAIN.x, z - MOUNTAIN.z) < MOUNTAIN.r) return '云岭';
  if (Math.hypot(x - 460, z - 130) < 170) return '绿野镇';
  return z > 280 ? '麦田' : '河东';
}

// ───────────────────────── 出发点 ─────────────────────────

export interface SpawnDef { id: string; name: string; hint: string; road: string; t: number; lane: number; reverse?: boolean }
export const SPAWNS: SpawnDef[] = [
  { id: 'river', name: '滨江大道', hint: '宽阔的沿江大道，旁边就是自由大桥', road: 'r2-r3', t: 0.45, lane: 1 },
  { id: 'highway', name: '环城高速', hint: '三车道，适合拉极速', road: 'highway', t: 0.12, lane: 1 },
  { id: 'oldtown', name: '老城', hint: '窄巷和急弯', road: 'o2-o3', t: 0.4, lane: 0 },
  { id: 'mountain', name: '云岭', hint: '连续发卡弯的盘山路', road: 'e2-m1', t: 0.22, lane: 0 },
  { id: 'village', name: '绿野镇', hint: '乡道、农场小道和农田', road: 'e1-v1', t: 0.6, lane: 0 },
];
