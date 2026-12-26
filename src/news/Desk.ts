import { pick, type Rng } from '../core/math';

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

export interface Story { head: string; sub: string; say: string; weight: number }

interface Line { head: string; say: string }
type Write = (f: Facts, n: number) => Line[];
const at = (f: Facts) => (f.road && f.road !== '野地' ? f.road : f.area || '城外');
const CN = ['零', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'];
export const count = (n: number) => (n <= 10 ? CN[n] : String(n));
/** 分量：越大越优先，能打断正在念的稿子 */
const WEIGHT: Record<Beat, number> = {
  open: 9, busted: 10, dropped: 10, escaped: 10, airHit: 8, usHit: 8, stars: 7, fortress: 6, foot: 7, swap: 7, lost: 7, found: 7, runBlock: 7, popped: 6, downed: 6, shots: 5, water: 7, wreck: 5, spikes: 5, wall: 5, check: 4, crash: 3, air: 6, fast: 3, jump: 3, blast: 8, burning: 7,
};
/** 同一类事隔多久才再报一次（秒） */
const REST: Partial<Record<Beat, number>> = { shots: 40, downed: 25, wreck: 16, crash: 22, spikes: 20, check: 20, wall: 20, fortress: 20, fast: 45, popped: 12, swap: 8, foot: 8, lost: 6, found: 6, jump: 20, usHit: 20, airHit: 20, blast: 14, burning: 20 };

const SCRIPT: Record<Beat, Write> = {
  open: (f) => [
    { head: `警方正在追截${f.who}`, say: `各位观众，这里是澜江新闻直升机。警方正在${f.area}追截${f.who}，画面是现场直播。` },
    { head: `${f.area}发生警匪追逐`, say: `插播一条突发消息。${at(f)}发生警匪追逐，我们的直升机已经到了现场上空。` },
  ],
  stars: (f) => [
    { head: ['', '警方展开追捕', '检查站已设立', '追击车加入，路面放地刺', '特警出动封路', '全城封锁，装甲车上路'][f.stars] ?? '追捕升级', say: ['', '警方已经展开追捕。', '警方增派了警力，前方路口设了检查站。', '追捕升级了。专门的追击车加入进来，警方还在路面放了地刺。', '特警到了。他们开始封路，会主动撞停目标。', '现在是全城封锁，装甲车已经上路。请市民尽量留在室内。'][f.stars] ?? '追捕升级了。' },
  ],
  check: (f) => [{ head: `${at(f)}前方有检查站`, say: '前面就是检查站，看看这次能不能拦下来。' }, { head: '检查站就在前方', say: '我们看到警察在前方路口设好了检查站。' }],
  spikes: () => [{ head: '前方路面有地刺', say: '前方路面铺了地刺，压上去轮胎就完了。' }, { head: '警方放下地刺', say: '注意看画面前方，警察刚把地刺拉开。' }],
  wall: () => [{ head: '警车横在路中间', say: '警车已经把路横着堵上了。' }],
  fortress: () => [{ head: '装甲车封死路面', say: '前面是装甲车组成的封锁线，硬冲恐怕不行。' }],
  runBlock: (f) => [
    { head: `${f.foot ? '嫌疑人' : '车辆'}冲过警方关卡`, say: '冲过去了！关卡没能拦住，警车正在掉头。' },
    { head: '关卡被冲破', say: '天哪，直接冲过去了！现场的警察都在往两边躲。' },
  ],
  popped: () => [{ head: '轮胎被扎破，车还在跑', say: '压到地刺了！轮胎已经瘪了，不过车还在往前开。' }, { head: '目标车辆爆胎', say: '爆胎了，车身明显在往一边偏。' }],
  foot: (f) => [
    { head: '嫌疑人弃车逃跑', say: `车门开了，人跑下来了！嫌疑人现在在${at(f)}附近步行逃跑。` },
    { head: '嫌疑人下车步行', say: '车丢在了路上，人正往路边跑，警察也跟着下了车。' },
  ],
  swap: (f) => [
    { head: `嫌疑人换乘${f.who}`, say: `换车了！现在开的是${f.who}。` },
    { head: '嫌疑人抢车再逃', say: `又上了一辆车，这次是${f.who}，地面警力得重新辨认。` },
  ],
  shots: (f) => [{ head: `${at(f)}附近传出枪声`, say: '我们听到了枪声。请附近的市民马上躲进室内，远离窗户。' }, { head: '现场发生交火', say: '现场正在交火，我们把高度再拉高一些。' }],
  downed: () => [{ head: '有警察受伤', say: '有警察倒地了，救护人员正在赶来。' }],
  blast: (f) => [
    { head: `${at(f)}发生爆炸`, say: '爆炸了！有车辆爆炸，火光冲天，请附近的市民马上远离。' },
    { head: '现场有车辆爆炸起火', say: '又是一声巨响，现场浓烟滚滚，消防车正在赶来。' },
  ],
  burning: () => [{ head: '目标车辆起火', say: '那辆车冒火了！车里的人得赶快出来，它随时可能爆炸。' }],
  wreck: (f) => [
    { head: '一辆警车报废', say: `一辆警车撞坏了，停在路边冒烟。${f.units > 1 ? `后面还有${count(f.units)}辆在追。` : ''}` },
    { head: '警车退出追捕', say: '又少了一辆警车，这场追逐的代价不小。' },
  ],
  crash: (f) => [{ head: `${at(f)}发生碰撞`, say: '撞上了！碎片飞了一地，车还能动。' }, { head: '目标车辆发生剧烈碰撞', say: '这一下撞得不轻，不过车没有停。' }],
  lost: (f) => [
    { head: '警方失去目标', say: `警方好像跟丢了。各单位正在${f.area}展开搜索。` },
    { head: `警方在${f.area}搜索`, say: '目标不见了，警察在附近一条街一条街地找。' },
  ],
  found: () => [{ head: '警方重新发现目标', say: '找到了！警车又跟上去了。' }],
  escaped: (f) => [{ head: '嫌疑人成功脱身', say: `警方结束了搜索，${f.who}从包围圈里消失了。以上由澜江新闻从空中为您报道。` }],
  busted: (f) => [{ head: '嫌疑人被捕', say: `追逐结束了，警察控制住了嫌疑人。整个过程持续了${Math.max(1, Math.round(f.time / 60))}分钟左右。` }],
  dropped: () => [{ head: '嫌疑人中弹倒地', say: '嫌疑人倒下了，警察正在靠近。现场的情况我们稍后再报道。' }],
  water: () => [{ head: '车辆冲进澜江', say: '车掉进水里了！等等，好像有人游出来了。' }],
  air: () => [{ head: '警用直升机加入追捕', say: '警方的直升机也到了，现在天上有两架飞机。' }],
  airHit: () => [{ head: '警用直升机中弹撤离', say: '警用直升机中弹冒烟，正在往回飞！' }],
  usHit: () => [{ head: '本台直升机遭到射击', say: '有人在朝我们开枪！我们先拉高，画面可能会有些晃动。' }],
  fast: (f) => [{ head: `时速超过${Math.floor(f.kmh / 10) * 10}公里`, say: `现在时速超过了${Math.floor(f.kmh / 10) * 10}公里，这个速度非常危险。` }],
  jump: () => [{ head: '车辆腾空飞起', say: '飞起来了！落地居然还稳住了。' }],
};

/** 没有大事时，隔一阵子介绍一下现场 */
const FILL: ((f: Facts) => Line | null)[] = [
  (f) => (f.search || f.foot || f.kmh < 25 ? null : { head: `目标沿${at(f)}向${f.dir}行驶`, say: `目标现在沿${at(f)}往${f.dir}开，时速大约${Math.round(f.kmh / 10) * 10}公里。` }),
  (f) => (f.search || f.units < 2 ? null : { head: `${count(f.units)}辆警车紧追不放`, say: `从空中可以看到，后面跟着${count(f.units)}辆警车。` }),
  (f) => (f.time < 60 || f.search ? null : { head: `追逐已持续${Math.floor(f.time / 60)}分钟`, say: `这场追逐已经持续了${count(Math.floor(f.time / 60))}分钟。` }),
  (f) => (!f.search ? null : { head: `警方在${f.area}搜索`, say: '警察还在找，请住在附近的观众锁好门窗。' }),
  (f) => (!f.foot || f.search ? null : { head: `嫌疑人在${at(f)}附近步行`, say: '嫌疑人还在步行，看样子在找能躲的地方。' }),
  (f) => (f.search || f.kmh > 12 || f.foot ? null : { head: '目标车辆停下来了', say: '车停下来了，警察正在围上去。' }),
  (f) => (f.onCam ? null : { head: '目标暂时离开镜头', say: '目标被楼挡住了，我们换个角度。' }),
  (f) => (f.stars < 3 || f.search ? null : { head: '警方提醒市民避让', say: '警方提醒，听到警笛请靠边停车，不要尾随拍摄。' }),
];

const CRAWL = [
  '环城高速北郊互通出口车流缓慢，请提前变道', '青禾村小麦开镰，今年产量比去年多一成', '解放大桥今晚例行检修，双向各留一条车道', '云岭盘山路多急弯，司机请减速', '北站工业区明天上午停水检修',
  '滨江大道夜跑活动报名截止到周五', '老城豆腐节周末开幕，三条街步行', '澜江水位平稳，渡轮正常开行', '麦田互通新增两台测速仪', '中央公园湖边栈道修好，今天开放',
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
    const s: Story = { ...l, sub: this.sub(f), weight: WEIGHT[beat] };
    // 同类旧稿作废，只留最新的
    this.queue = this.queue.filter((q) => q.beat !== beat && !(beat === 'found' && q.beat === 'lost') && !(beat === 'lost' && q.beat === 'found'));
    this.queue.push({ beat, s, age: 0 });
  }
  private sub(f: Facts) { return `${at(f)}　${f.area}`.replace(/^(.+)　\1$/, '$1'); }

  update(dt: number, f: Facts) {
    if (!this.on) return;
    this.clock += dt;
    this.hold -= dt;
    this.quiet += dt;
    if (f.kmh > 180 && !f.foot && f.kmh > this.top + 15) { this.top = f.kmh; this.put('fast', f); }
    for (const q of this.queue) q.age += dt;
    // 过了时效的小事不再报
    this.queue = this.queue.filter((q) => q.age < (q.s.weight >= 7 ? 14 : 6));
    if (this.queue.length) {
      const q = this.queue.reduce((a, b) => (b.s.weight > a.s.weight ? b : a));
      const now = this.story?.weight ?? 0;
      // 垫场的介绍随时可以被现场的事打断
      const cut = this.hold > 0 && now < q.s.weight && (q.s.weight >= 7 || now <= 1);
      if (this.hold <= 0 || cut) { this.queue.splice(this.queue.indexOf(q), 1); this.air(q.s, cut); return; }
    }
    if (this.hold > 0 || this.quiet < 9) return;
    const lines = FILL.map((w) => w(f)).filter((l): l is Line => !!l && l.head !== this.last);
    if (lines.length) this.air({ ...pick(this.rand, lines), sub: this.sub(f), weight: 1 }, false);
  }
  private air(s: Story, cut: boolean) {
    this.story = s;
    this.last = s.head;
    this.quiet = 0;
    // 按念稿的长度留出时间，中文约每秒 5 个字
    this.hold = Math.max(3.2, s.say.length / 5.2 + 0.8);
    this.onStory(s, cut);
  }
  /** 底部滚动的消息，现场消息排在最前 */
  crawl(f: Facts) {
    const list = [...CRAWL];
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(this.rand() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    return [`${f.area}突发警匪追逐，警方提醒市民避让`, ...list.slice(0, 5)];
  }
}
