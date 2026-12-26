export type VehicleId = 'sport' | 'sedan' | 'suv' | 'bike' | 'pickup' | 'hyper' | 'muscle' | 'hatch' | 'coupe' | 'boat';
/** 车身外形：除了玩家能开的，还有车流和警车专用的 */
export type ShapeId = VehicleId | 'wagon' | 'van' | 'truck' | 'armor';
/** 轮毂样式 */
export type RimId = 'five' | 'twin' | 'ten' | 'mesh' | 'dish' | 'blade';
/** 尾翼：原厂的、拆掉、赛道大尾翼 */
export type WingId = 'stock' | 'none' | 'track';
export type Livery = 'police' | 'swat' | 'taxi';

export interface VehicleSpec {
  id: VehicleId;
  /** 外形与 id 不同时填写 */
  shape?: ShapeId;
  livery?: Livery;
  name: string;
  kind: string;
  blurb: string;
  /** 车库里的四项评分 0..1 */
  rating: { speed: number; accel: number; handling: number; tough: number };
  colors: number[];

  length: number; width: number; height: number;
  /** 前后轴到车身中心的距离 */
  axleF: number; axleR: number;
  track: number; wheelR: number; wheelW: number;
  clearance: number;

  mass: number;
  comY: number;
  /** 悬挂频率与阻尼比、行程 */
  suspHz: number; suspDamp: number; travel: number;

  topSpeed: number; // km/h
  /** 低速最大牵引加速度 m/s² */
  pull: number;
  /** 从恒牵引力转为恒功率的车速 m/s */
  powerSpeed: number;
  drive: 'rwd' | 'awd' | 'fwd';
  brake: number; // m/s²
  gripF: number; gripR: number;
  /** 非铺装路面的抓地系数 */
  offroad: number;
  /** 侧倾程度，0 为完全不侧倾 */
  roll: number;
  steerMax: number; // 度
  /** 手刹甩尾时后轮保留的抓地 */
  slide: number;
  gears: number;
  bike?: boolean;
  /** 船：在水上走，原点在静止时的水面 */
  boat?: boolean;
  /** 轮毂样式，不填用车型默认的 */
  rim?: RimId;
  rimColor?: number;
  wing?: WingId;
  /** 氮气改装等级 */
  nitro?: number;
  /** 改装前的规格 */
  stock?: VehicleSpec;
  sound: { base: number; cyl: number; growl: number; bright: number };
}

export const VEHICLES: VehicleSpec[] = [
  {
    id: 'sport', name: '赤隼 GT', kind: '跑车', blurb: '前置后驱，长车头大马力。甩尾容易，收得住就飞快。',
    rating: { speed: 0.92, accel: 0.92, handling: 0.88, tough: 0.42 },
    colors: [0xd4241c, 0xf2b807, 0x12324a, 0xe9e7e2, 0x16181b, 0x1d7f6e],
    length: 4.56, width: 1.96, height: 1.25, axleF: 1.36, axleR: 1.3, track: 1.64, wheelR: 0.345, wheelW: 0.29, clearance: 0.17,
    mass: 1380, comY: 0.4, suspHz: 2.5, suspDamp: 0.55, travel: 0.16,
    topSpeed: 285, pull: 11.2, powerSpeed: 24, drive: 'rwd', brake: 16.5, gripF: 1.5, gripR: 1.52, offroad: 0.6, roll: 0.3, steerMax: 35, slide: 0.42, gears: 7,
    sound: { base: 46, cyl: 8, growl: 0.75, bright: 1 },
  },
  {
    id: 'hyper', name: '余晖 X', kind: '超跑', blurb: '中置发动机，贴地飞行。极速比谁都高，撞一下也比谁都疼。',
    rating: { speed: 1, accel: 1, handling: 0.94, tough: 0.3 },
    colors: [0xf08a1c, 0x1b1d20, 0xe9e7e2, 0x1f6fd0, 0x9fd01c, 0x7a1420],
    length: 4.6, width: 2.02, height: 1.16, axleF: 1.36, axleR: 1.34, track: 1.68, wheelR: 0.35, wheelW: 0.31, clearance: 0.15,
    mass: 1290, comY: 0.36, suspHz: 2.8, suspDamp: 0.6, travel: 0.14,
    topSpeed: 312, pull: 12, powerSpeed: 26, drive: 'awd', brake: 17.5, gripF: 1.55, gripR: 1.62, offroad: 0.5, roll: 0.22, steerMax: 33, slide: 0.5, gears: 7,
    sound: { base: 52, cyl: 10, growl: 0.6, bright: 1.15 },
  },
  {
    id: 'coupe', name: '夜鹭 RS', kind: '改装轿跑', blurb: '宽体后驱，生来就是侧着走的，漂移最好上手。',
    rating: { speed: 0.88, accel: 0.84, handling: 0.92, tough: 0.5 },
    colors: [0x2456c4, 0xe9e7e2, 0x6a34b8, 0xd4241c, 0x1b1d20, 0xc9d02a],
    length: 4.4, width: 1.9, height: 1.31, axleF: 1.32, axleR: 1.26, track: 1.6, wheelR: 0.34, wheelW: 0.28, clearance: 0.17,
    mass: 1330, comY: 0.41, suspHz: 2.35, suspDamp: 0.55, travel: 0.17,
    topSpeed: 258, pull: 9.8, powerSpeed: 22, drive: 'rwd', brake: 15.8, gripF: 1.47, gripR: 1.42, offroad: 0.6, roll: 0.32, steerMax: 41, slide: 0.46, gears: 6,
    sound: { base: 44, cyl: 6, growl: 0.7, bright: 0.95 },
  },
  {
    id: 'muscle', name: '雷鬃 70', kind: '肌肉车', blurb: '老派后驱大马力，直线凶猛，弯里全靠手感。',
    rating: { speed: 0.84, accel: 0.88, handling: 0.56, tough: 0.7 },
    colors: [0x1c1e20, 0xb8230f, 0x1f4e8c, 0xe0a81c, 0x2f6b3a, 0xe4e0d5],
    length: 4.84, width: 1.94, height: 1.36, axleF: 1.45, axleR: 1.4, track: 1.62, wheelR: 0.355, wheelW: 0.28, clearance: 0.22,
    mass: 1690, comY: 0.45, suspHz: 1.75, suspDamp: 0.4, travel: 0.21,
    topSpeed: 246, pull: 10.4, powerSpeed: 21, drive: 'rwd', brake: 13.2, gripF: 1.24, gripR: 1.26, offroad: 0.64, roll: 0.55, steerMax: 37, slide: 0.36, gears: 5,
    sound: { base: 32, cyl: 8, growl: 1.1, bright: 0.5 },
  },
  {
    id: 'hatch', name: '松貂 R', kind: '小钢炮', blurb: '前驱小车，轻巧灵活，窄巷里谁也追不上。',
    rating: { speed: 0.68, accel: 0.72, handling: 0.9, tough: 0.46 },
    colors: [0xe9e7e2, 0xd4241c, 0xf2b807, 0x2f77c8, 0x3a3f44, 0x3f8f5a],
    length: 3.98, width: 1.8, height: 1.47, axleF: 1.25, axleR: 1.25, track: 1.55, wheelR: 0.335, wheelW: 0.24, clearance: 0.18,
    mass: 1180, comY: 0.42, suspHz: 2.3, suspDamp: 0.52, travel: 0.18,
    topSpeed: 226, pull: 8.6, powerSpeed: 18, drive: 'fwd', brake: 15.4, gripF: 1.42, gripR: 1.44, offroad: 0.66, roll: 0.36, steerMax: 38, slide: 0.36, gears: 6,
    sound: { base: 48, cyl: 4, growl: 0.6, bright: 0.85 },
  },
  {
    id: 'sedan', name: '云雀 L', kind: '轿车', blurb: '四驱，稳当顺手，混进车流里不显眼。',
    rating: { speed: 0.72, accel: 0.62, handling: 0.74, tough: 0.55 },
    colors: [0x2f5d86, 0xdedbd2, 0x23262a, 0x7f1d1d, 0x8b8f8a, 0x4a5d43],
    length: 4.75, width: 1.86, height: 1.45, axleF: 1.42, axleR: 1.4, track: 1.58, wheelR: 0.335, wheelW: 0.23, clearance: 0.2,
    mass: 1520, comY: 0.45, suspHz: 1.9, suspDamp: 0.48, travel: 0.2,
    topSpeed: 218, pull: 7, powerSpeed: 19, drive: 'awd', brake: 14, gripF: 1.27, gripR: 1.34, offroad: 0.68, roll: 0.45, steerMax: 36, slide: 0.42, gears: 6,
    sound: { base: 40, cyl: 4, growl: 0.45, bright: 0.6 },
  },
  {
    id: 'suv', name: '野牛 X4', kind: '越野车', blurb: '四驱长行程悬挂，离开公路照样跑。',
    rating: { speed: 0.6, accel: 0.55, handling: 0.6, tough: 0.86 },
    colors: [0x4d5a3a, 0xc8a24a, 0x25282b, 0xd9d6cc, 0x8a3420, 0x2b5168],
    length: 4.65, width: 2, height: 1.92, axleF: 1.42, axleR: 1.4, track: 1.7, wheelR: 0.43, wheelW: 0.29, clearance: 0.36,
    mass: 2080, comY: 0.62, suspHz: 1.65, suspDamp: 0.45, travel: 0.32,
    topSpeed: 192, pull: 6.9, powerSpeed: 17, drive: 'awd', brake: 13, gripF: 1.16, gripR: 1.24, offroad: 0.95, roll: 0.42, steerMax: 37, slide: 0.38, gears: 6,
    sound: { base: 34, cyl: 6, growl: 0.65, bright: 0.45 },
  },
  {
    id: 'pickup', name: '铁牛 V8', kind: '皮卡', blurb: '后驱大排量，最重也最耐撞，适合硬闯路障。',
    rating: { speed: 0.55, accel: 0.55, handling: 0.48, tough: 1 },
    colors: [0xb8401c, 0x2c3a48, 0xe4e0d5, 0x1c1e20, 0x5b6a4a, 0x7a5a34],
    length: 5.4, width: 2.04, height: 1.86, axleF: 1.72, axleR: 1.62, track: 1.72, wheelR: 0.42, wheelW: 0.29, clearance: 0.33,
    mass: 2280, comY: 0.6, suspHz: 1.7, suspDamp: 0.42, travel: 0.3,
    topSpeed: 186, pull: 7.2, powerSpeed: 16, drive: 'rwd', brake: 12.5, gripF: 1.15, gripR: 1.2, offroad: 0.86, roll: 0.42, steerMax: 38, slide: 0.36, gears: 5,
    sound: { base: 30, cyl: 8, growl: 1, bright: 0.35 },
  },
  {
    id: 'bike', name: '疾风 650', kind: '摩托', blurb: '车身窄、起步快，能钻进汽车进不去的缝。',
    rating: { speed: 0.9, accel: 1, handling: 0.82, tough: 0.16 },
    colors: [0x0f6fb3, 0xd4241c, 0x1b1d20, 0xf2f0ea, 0x4f9a2c, 0xf08a1c],
    length: 2.1, width: 0.72, height: 1.15, axleF: 0.72, axleR: 0.7, track: 0.42, wheelR: 0.32, wheelW: 0.16, clearance: 0.2,
    mass: 290, comY: 0.5, suspHz: 2.2, suspDamp: 0.6, travel: 0.2,
    topSpeed: 252, pull: 11.5, powerSpeed: 22, drive: 'rwd', brake: 14.5, gripF: 1.36, gripR: 1.42, offroad: 0.66, roll: 0, steerMax: 36, slide: 0.5, gears: 6, bike: true,
    sound: { base: 74, cyl: 4, growl: 0.55, bright: 1 },
  },
];
export const specOf = (id: VehicleId) => VEHICLES.find((v) => v.id === id)!;
