import type { VehicleId } from '../vehicle/specs';

export type Kind = 'courier' | 'theft' | 'pickup' | 'smuggle';
interface Base { id: string; title: string; brief: string; done: string; pay: number }
/** 地点都是“在这附近找一处”，[x, z] */
type At = readonly [number, number];
export interface CourierJob extends Base { kind: 'courier'; drops: readonly At[]; /** 每段路按这个均速（米/秒）给时间 */ pace: number; /** 怕磕碰的货 */ fragile?: boolean }
export interface TheftJob extends Base { kind: 'theft'; car: VehicleId; color: number; at: At; stars: number; /** 要先喷一次漆 */ paint?: boolean; to: At; /** 总时间 */ time?: number }
export interface PickupJob extends Base { kind: 'pickup'; at: At; /** 去哪儿接 */ where: string; sign: string; people: number; stars: number; to: At; pace?: number; paint?: boolean }
export interface SmuggleJob extends Base { kind: 'smuggle'; from: number; to: number; crates: readonly number[]; /** 捞到第几个时被盯上 */ alarm: number; stars: number; pace?: number }
export type Job = CourierJob | TheftJob | PickupJob | SmuggleJob;
export interface Giver { id: string; name: string; trade: string; letter: string; at: At; /** 在哪个码头的岸上 */ dock?: number; jobs: readonly [Job, Job, Job] }

/** 四位委托人，每人三单，一单比一单难 */
export const GIVERS: readonly Giver[] = [
  {
    id: 'mara', name: '玛拉', trade: '送货', letter: 'M', at: [-215, -34],
    jobs: [
      { kind: 'courier', id: 'soup', title: '趁热送到', brief: '有人点了一大锅热汤，趁还冒着热气送过去。', done: '汤还烫嘴，客人多给了小费。', pay: 900, drops: [[-540, 290]], pace: 16 },
      { kind: 'courier', id: 'three', title: '三个包裹', brief: '三个包裹，三个地址，都等着签收。', done: '三单全部签收，手脚真快。', pay: 1900, drops: [[-345, -350], [-600, -160], [-300, 400]], pace: 19 },
      { kind: 'courier', id: 'glass', title: '轻拿轻放', brief: '一箱老酒，瓶子比你我都老。跑快点，但是别撞。', done: '酒到了，那边很高兴。', pay: 3400, drops: [[230, 130], [420, 160]], pace: 20, fragile: true },
    ],
  },
  {
    id: 'dex', name: '德克斯', trade: '找车', letter: 'D', at: [-440, -300],
    jobs: [
      { kind: 'theft', id: 'muscle', title: '欠债的肌肉车', brief: '有人拿一辆肌肉车抵债，又赖着不给。去街上找到它，开回来。', done: '就是这辆，发动机声音还是那么好听。', pay: 1300, car: 'muscle', color: 0x2f8f4e, at: [-240, 170], stars: 2, to: [-640, -430] },
      { kind: 'theft', id: 'sport', title: '换个颜色再来', brief: '买家要一辆跑车，但不要原来的颜色。到手以后先去喷漆店。', done: '新颜色，新主人，干净利落。', pay: 2600, car: 'sport', color: 0xf2c21a, at: [-560, 270], stars: 3, paint: true, to: [-640, -430] },
      { kind: 'theft', id: 'hyper', title: '全城只有一辆', brief: '全城就这一辆超跑，车主还有警察朋友。八分钟内送到，过时不候。', done: '我以为你会半路把它留给自己。', pay: 4800, car: 'hyper', color: 0xe9e7e1, at: [-150, -390], stars: 4, to: [240, 120], time: 480 },
    ],
  },
  {
    id: 'lou', name: '老卢', trade: '接人', letter: 'L', at: [-330, 340],
    jobs: [
      { kind: 'pickup', id: 'bank', title: '银行门口', brief: '我有两个朋友在银行“取钱”。去门口等着，车别熄火。', done: '两个人都到了，钱也到了。', pay: 1800, at: [-345, -60], where: '银行', sign: 'FIRST CITY BANK', people: 2, stars: 3, to: [-540, 420] },
      { kind: 'pickup', id: 'jewel', title: '珠宝店打烊', brief: '珠宝店，三个人。他们数着时间出来，你得先到。然后过河。', done: '过了河就没人问了，漂亮。', pay: 3000, at: [-240, 290], where: '珠宝店', sign: 'HALE JEWELERS', people: 3, stars: 3, to: [215, 150], pace: 15 },
      { kind: 'pickup', id: 'vault', title: '最后一票', brief: '金库一开，全城的警察都会来。人上车以后，先换个颜色再跑。', done: '最后一票，我说话算话。', pay: 5200, at: [-460, -200], where: '金库', sign: 'MIDTOWN VAULT', people: 3, stars: 4, to: [420, 170], paint: true },
    ],
  },
  {
    id: 'skip', name: '斯基普', trade: '跑船', letter: 'S', at: [30, 128], dock: 1,
    jobs: [
      { kind: 'smuggle', id: 'drift', title: '漂着的箱子', brief: '有几个箱子“不小心”掉进了河里。开我的船捞上来，送到下游。', done: '箱子还是干的，这钱花得值。', pay: 1500, from: 1, to: 2, crates: [190, 290, 400], alarm: 3, stars: 2 },
      { kind: 'smuggle', id: 'night', title: '巡逻艇出勤', brief: '四个箱子，上游那边。巡逻艇今天出勤，捞到第二个就会盯上你。', done: '他们追了半条河，什么也没捞着。', pay: 2800, from: 1, to: 3, crates: [30, -60, -190, -290], alarm: 2, stars: 3 },
      { kind: 'smuggle', id: 'tide', title: '涨潮之前', brief: '五个箱子，涨潮前全要上岸。这回他们早就在等了。', done: '一个不少，潮水也没你快。', pay: 4600, from: 1, to: 4, crates: [60, -40, 230, 330, 560], alarm: 1, stars: 4, pace: 15 },
    ],
  },
];
/** 重复接同一单，报酬打折 */
export const REPEAT = 0.6;
/** 委托人眼下给哪一单：先按次序做完三单，之后轮着来 */
export const nextJob = (g: Giver, done: number) => ({ job: g.jobs[done < 3 ? done : done % 3], n: (done < 3 ? done : done % 3) + 1, pay: Math.round((g.jobs[done < 3 ? done : done % 3].pay * (done < 3 ? 1 : REPEAT)) / 10) * 10 });
