import { lang, t } from '../core/lang';
import { pick, type Rng } from '../core/math';
import { type Clip, words } from '../voice/script';
import { seconds } from '../voice/times';

/** 导播台需要知道的现场情况 */
export interface Facts {
  /** “一辆红色跑车”“一名穿红夹克的人” */
  who: string;
  road: string;
  area: string;
  /** 行进方向：南、东北…… */
  dir: string;
  kmh: number;
  stars: number;
  /** 在追的警车数 */
  units: number;
  foot: boolean;
  /** 新闻机镜头里看得见 */
  onCam: boolean;
  /** 这次追捕持续的秒数 */
  time: number;
  search: boolean;
  /** 警用直升机在不在 */
  air: boolean;
}
export type Beat =
  | 'open' | 'stars' | 'check' | 'spikes' | 'wall' | 'fortress' | 'runBlock' | 'popped' | 'foot' | 'swap' | 'shots' | 'downed' | 'wreck' | 'crash' | 'lost' | 'found' | 'escaped' | 'busted' | 'dropped' | 'water' | 'air' | 'airHit' | 'usHit' | 'fast' | 'jump' | 'blast' | 'burning';

export interface Story { head: string; sub: string; clip: Clip; say: string; weight: number }

interface Line { head: string; clip: Clip }
type Write = (f: Facts, n: number) => Line[];
const at = (f: Facts) => (f.road && f.road !== '野地' ? f.road : f.area || '城外');
const CN = ['零', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'];
export const count = (n: number) => (lang() === 'zh' && n <= 10 ? CN[n] : String(n));
/** 分量：越大越优先，能打断正在念的稿子 */
const WEIGHT: Record<Beat, number> = {
  open: 9, busted: 10, dropped: 10, escaped: 10, airHit: 8, usHit: 8, stars: 7, fortress: 6, foot: 7, swap: 7, lost: 7, found: 7, runBlock: 7, popped: 6, downed: 6, shots: 5, water: 7, wreck: 5, spikes: 5, wall: 5, check: 4, crash: 3, air: 6, fast: 3, jump: 3, blast: 8, burning: 7,
};
/** 同一类事隔多久才再报一次（秒） */
const REST: Partial<Record<Beat, number>> = { shots: 40, downed: 25, wreck: 16, crash: 22, spikes: 20, check: 20, wall: 20, fortress: 20, fast: 45, popped: 12, swap: 8, foot: 8, lost: 6, found: 6, jump: 20, usHit: 20, airHit: 20, blast: 14, burning: 20 };

/** 开场白按出事的地方挑，念出来才对得上 */
const OPENING: Record<string, Clip> = { 滨江: 'openRiver', 中央区: 'openCenter', 老城: 'openOld', 北站工业区: 'openNorth', 云岭: 'openHill', 河东: 'openField', 绿野镇: 'openField', 麦田: 'openField', 环城高速: 'openRing' };
const SCRIPT: Record<Beat, Write> = {
  open: (f) => [
    { head: t('警方正在追截{0}', f.who), clip: 'open2' },
    { head: t('{0}发生警匪追逐', t(f.area)), clip: OPENING[f.area] ?? 'open1' },
    { head: t('{0}发生警匪追逐', t(f.area)), clip: 'open1' },
  ],
  stars: (f) => [
    ([
      { head: t('检查站已设立'), clip: 'stars2' }, { head: t('追击车加入，路面放地刺'), clip: 'stars3' }, { head: t('特警出动封路'), clip: 'stars4' }, { head: t('全城封锁，装甲车上路'), clip: 'stars5' },
    ] as const)[Math.max(0, Math.min(3, f.stars - 2))],
  ],
  check: (f) => [{ head: t('{0}前方有检查站', t(at(f))), clip: 'check1' }, { head: t('检查站就在前方'), clip: 'check2' }],
  spikes: () => [{ head: t('前方路面有地刺'), clip: 'spikes1' }, { head: t('警方放下地刺'), clip: 'spikes2' }],
  wall: () => [{ head: t('警车横在路中间'), clip: 'wall' }],
  fortress: () => [{ head: t('装甲车封死路面'), clip: 'fortress' }],
  runBlock: (f) => [{ head: t('{0}冲过警方关卡', f.foot ? t('嫌疑人') : t('车辆')), clip: 'through1' }, { head: t('关卡被冲破'), clip: 'through2' }],
  popped: () => [{ head: t('轮胎被扎破，车还在跑'), clip: 'popped1' }, { head: t('目标车辆爆胎'), clip: 'popped2' }],
  foot: () => [{ head: t('嫌疑人弃车逃跑'), clip: 'foot1' }, { head: t('嫌疑人下车步行'), clip: 'foot2' }],
  swap: (f) => (/警|police/i.test(f.who) ? [{ head: t('嫌疑人抢走{0}', f.who), clip: 'swapCop' }] : [{ head: t('嫌疑人换乘{0}', f.who), clip: 'swap1' }, { head: t('嫌疑人抢车再逃'), clip: 'swap2' }]),
  shots: (f) => [{ head: t('{0}附近传出枪声', t(at(f))), clip: 'shots1' }, { head: t('现场发生交火'), clip: 'shots2' }],
  downed: () => [{ head: t('有警察受伤'), clip: 'downed' }],
  blast: (f) => [{ head: t('{0}发生爆炸', t(at(f))), clip: 'blast1' }, { head: t('现场有车辆爆炸起火'), clip: 'blast2' }],
  burning: () => [{ head: t('目标车辆起火'), clip: 'burning' }],
  wreck: () => [{ head: t('一辆警车报废'), clip: 'wreck1' }, { head: t('警车退出追捕'), clip: 'wreck2' }],
  crash: (f) => [{ head: t('{0}发生碰撞', t(at(f))), clip: 'crash1' }, { head: t('目标车辆发生剧烈碰撞'), clip: 'crash2' }],
  lost: (f) => [{ head: t('警方失去目标'), clip: 'lost1' }, { head: t('警方在{0}搜索', t(f.area)), clip: 'lost2' }],
  found: () => [{ head: t('警方重新发现目标'), clip: 'found' }],
  escaped: () => [{ head: t('嫌疑人成功脱身'), clip: 'escaped' }],
  busted: () => [{ head: t('嫌疑人被捕'), clip: 'busted' }],
  dropped: () => [{ head: t('嫌疑人中弹倒地'), clip: 'dropped' }],
  water: () => [{ head: t('车辆冲进银水河'), clip: 'water' }],
  air: () => [{ head: t('警用直升机加入追捕'), clip: 'air' }],
  airHit: () => [{ head: t('警用直升机中弹撤离'), clip: 'airHit' }],
  usHit: () => [{ head: t('本台直升机遭到射击'), clip: 'usHit' }],
  fast: (f) => [{ head: t('时速超过{0}公里', Math.floor(f.kmh / 10) * 10), clip: f.kmh >= 250 ? 'fast250' : f.kmh >= 220 ? 'fast220' : 'fast180' }],
  jump: () => [{ head: t('车辆腾空飞起'), clip: 'jump1' }, { head: t('车辆飞离路面'), clip: 'jump2' }],
};

/** 没有大事时，隔一阵子介绍一下现场 */
const FILL: ((f: Facts) => Line | null)[] = [
  (f) => (f.search || f.foot || f.kmh < 45 ? null : { head: t('目标沿{0}向{1}行驶', t(at(f)), t(f.dir)), clip: f.units > 1 ? 'fillMove2' : 'fillMove1' }),
  (f) => (f.search || f.units < 3 ? null : { head: t('{0}辆警车紧追不放', count(f.units)), clip: 'fillUnits' }),
  (f) => (f.time < 180 || f.search ? null : { head: t('追逐已持续{0}分钟', Math.floor(f.time / 60)), clip: 'fillTime' }),
  (f) => (!f.search ? null : { head: t('警方在{0}搜索', t(f.area)), clip: 'fillSearch' }),
  (f) => (!f.foot || f.search ? null : { head: t('嫌疑人在{0}附近步行', t(at(f))), clip: 'fillWalk' }),
  (f) => (f.search || f.kmh > 12 || f.foot ? null : { head: t('目标车辆停下来了'), clip: 'fillStill' }),
  (f) => (f.onCam ? null : { head: t('目标暂时离开镜头'), clip: 'fillHidden' }),
  (f) => (f.stars < 3 || f.search ? null : { head: t('警方提醒市民避让'), clip: 'fillWarn' }),
];

const CRAWL = [
  '环城高速北郊互通出口车流缓慢，请提前变道', '绿野镇小麦开镰，今年产量比去年多一成', '自由大桥今晚例行检修，双向各留一条车道', '云岭盘山路多急弯，司机请减速', '北站工业区明天上午停水检修',
  '滨江大道夜跑活动报名截止到周五', '老城啤酒节周末开幕，三条街步行', '银水河水位平稳，渡轮正常开行', '麦田互通新增两台测速仪', '中央公园湖边栈道修好，今天开放',
];

export class Desk {
  /** 直播中 */
  on = false;
  story: Story | null = null;
  /** 新稿子出来时叫播音员念；cut 为真时打断正在念的 */
  onStory: (s: Story, cut: boolean) => void = () => undefined;
  private queue: { beat: Beat; s: Story; age: number }[] = [];
  private readonly rest = new Map<Beat, number>();
  private hold = 0;
  private quiet = 0;
  private last = '';
  private clock = 0;
  private top = 0;

  constructor(private readonly rand: Rng = Math.random) {}

  start(f: Facts) {
    if (this.on) return;
    this.on = true;
    this.queue = [];
    this.rest.clear();
    this.clock = this.top = 0;
    this.put('open', f);
  }
  stop() { this.on = false; this.story = null; this.queue = []; this.last = ''; }

  /** 报告一件事 */
  put(beat: Beat, f: Facts, n = 0) {
    if (!this.on) return;
    const until = this.rest.get(beat) ?? -1;
    if (this.clock < until) return;
    this.rest.set(beat, this.clock + (REST[beat] ?? 2));
    const options = SCRIPT[beat](f, n);
    const l = options.length > 1 ? (options.find((o) => o.head !== this.last && this.rand() < 0.6) ?? pick(this.rand, options)) : options[0];
    const s: Story = { ...l, say: words(l.clip), sub: this.sub(f), weight: WEIGHT[beat] };
    // 同类旧稿作废，只留最新的
    this.queue = this.queue.filter((q) => q.beat !== beat && !(beat === 'found' && q.beat === 'lost') && !(beat === 'lost' && q.beat === 'found'));
    this.queue.push({ beat, s, age: 0 });
  }
  private sub(f: Facts) { const road = at(f); return road === f.area ? t(road) : `${t(road)}　${t(f.area)}`; }

  update(dt: number, f: Facts) {
    if (!this.on) return;
    this.clock += dt;
    this.hold -= dt;
    this.quiet += dt;
    if (f.kmh > 180 && !f.foot && f.kmh > this.top + 15) { this.top = f.kmh; this.put('fast', f); }
    for (const q of this.queue) q.age += dt;
    // 过了时效的小事不再报
    this.queue = this.queue.filter((q) => q.age < (q.s.weight >= 7 ? 12 : 4.5));
    if (this.queue.length) {
      const q = this.queue.reduce((a, b) => (b.s.weight > a.s.weight ? b : a));
      const now = this.story?.weight ?? 0;
      // 垫场的介绍随时可以被现场的事打断
      const cut = this.hold > 0 && now < q.s.weight && (q.s.weight >= 7 || now <= 1);
      if (this.hold <= 0 || cut) { this.queue.splice(this.queue.indexOf(q), 1); this.air(q.s, cut); return; }
    }
    if (this.hold > 0 || this.quiet < 9) return;
    const lines = FILL.map((w) => w(f)).filter((l): l is Line => !!l && l.head !== this.last);
    if (lines.length) { const l = pick(this.rand, lines); this.air({ ...l, say: words(l.clip), sub: this.sub(f), weight: 1 }, false); }
  }
  private air(s: Story, cut: boolean) {
    this.story = s;
    this.last = s.head;
    this.quiet = 0;
    this.hold = Math.max(3.2, seconds(s.clip) + 0.9);
    this.onStory(s, cut);
  }
  /** 底部滚动的消息，现场消息排在最前 */
  crawl(f: Facts) {
    const list = [...CRAWL];
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(this.rand() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    return [t('{0}突发警匪追逐，警方提醒市民避让', t(f.area)), ...list.slice(0, 5).map((q) => t(q))];
  }
}
