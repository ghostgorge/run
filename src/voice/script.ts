import { t } from '../core/lang';

/** 谁在说话 */
export type Cast = 'anchor' | 'dispatch' | 'unit' | 'swat' | 'pilot' | 'copA' | 'copB' | 'woman' | 'man';

/**
 * 全部台词：编号 → [角色, 台词]。
 * 改完运行 `npm run voice`，只会重新生成改动过的句子。
 */
export const SCRIPT = {
  // ───────── 新闻主播 ─────────
  open1: ['anchor', '插播一条突发消息！河湾市正在发生警匪追逐，我们的直升机已经到了现场上空。'],
  open2: ['anchor', '各位观众，这里是河湾新闻直升机。警方正在追截一名嫌疑人，您看到的是现场直播画面。'],
  openRiver: ['anchor', '突发消息！滨江一带正在发生警匪追逐，请附近的市民注意安全。'],
  openCenter: ['anchor', '突发消息！中央区正在发生警匪追逐，请附近的市民注意安全。'],
  openOld: ['anchor', '突发消息！老城的街巷里正在发生警匪追逐，请附近的市民注意安全。'],
  openNorth: ['anchor', '突发消息！北站工业区正在发生警匪追逐，请附近的市民注意安全。'],
  openHill: ['anchor', '突发消息！云岭的盘山路上正在发生警匪追逐，请过往司机注意避让。'],
  openField: ['anchor', '突发消息！河东乡间正在发生警匪追逐，请附近的村民注意安全。'],
  openRing: ['anchor', '突发消息！环城高速上正在发生警匪追逐，请过往司机注意避让。'],
  stars2: ['anchor', '警方增派了警力，前方路口已经设起检查站。'],
  stars3: ['anchor', '追捕升级了！专门的追击车加入进来，警方还在路面放了地刺。'],
  stars4: ['anchor', '特警到了！他们开始封路，随时会主动撞停目标。'],
  stars5: ['anchor', '现在是全城封锁！装甲车已经上路，请市民尽量留在室内。'],
  check1: ['anchor', '前面就是检查站，看看这次能不能拦下来。'],
  check2: ['anchor', '警察在前方路口设好了卡，他要硬闯吗？'],
  spikes1: ['anchor', '前方路面铺了地刺，压上去轮胎就完了！'],
  spikes2: ['anchor', '注意看画面前方，警察刚把地刺拉开。'],
  wall: ['anchor', '警车已经把路横着堵死了！'],
  fortress: ['anchor', '前面全是装甲车，硬冲恐怕不行。'],
  through1: ['anchor', '[excited] 冲过去了！关卡没能拦住他，警车正在掉头！'],
  through2: ['anchor', '[gasps] 天哪，他直接冲过去了！现场的警察都在往两边躲！'],
  popped1: ['anchor', '压到地刺了！轮胎已经瘪了，可是车还在往前开！'],
  popped2: ['anchor', '爆胎了！车身明显在往一边偏。'],
  foot1: ['anchor', '车门开了，人跑下来了！嫌疑人正在步行逃跑！'],
  foot2: ['anchor', '他把车丢在路上，正往路边跑，警察也跟着下了车。'],
  swap1: ['anchor', '换车了！他又抢了一辆车，继续跑！'],
  swap2: ['anchor', '等等，他上了另一辆车，地面警力得重新辨认。'],
  swapCop: ['anchor', '[surprised] 他抢了一辆警车！对，您没看错，是警车！'],
  shots1: ['anchor', '我们听到了枪声！请附近的市民马上躲进室内，远离窗户。'],
  shots2: ['anchor', '现场正在交火，我们把高度再拉高一些。'],
  downed: ['anchor', '有警察倒地了，救护人员正在赶来。'],
  blast1: ['anchor', '[shocked] 爆炸了！火光冲天，请附近的市民马上远离！'],
  blast2: ['anchor', '又是一声巨响！现场浓烟滚滚，消防车正在赶来。'],
  burning: ['anchor', '车头冒火了！里面的人得赶快出来，它随时可能爆炸！'],
  wreck1: ['anchor', '一辆警车撞坏了，停在路边冒烟，后面的还在追。'],
  wreck2: ['anchor', '又少了一辆警车，这场追逐的代价不小。'],
  crash1: ['anchor', '撞上了！碎片飞了一地，车居然还能动！'],
  crash2: ['anchor', '哎哟，这一下撞得不轻，不过车没有停。'],
  lost1: ['anchor', '警方好像跟丢了，各单位正在附近展开搜索。'],
  lost2: ['anchor', '目标不见了！警察正在一条街一条街地找。'],
  found: ['anchor', '找到了！警车又跟上去了！'],
  escaped: ['anchor', '警方结束了搜索，嫌疑人就这样从包围圈里消失了。以上由河湾新闻从空中为您报道。'],
  busted: ['anchor', '追逐结束了，警察已经控制住嫌疑人。感谢您收看河湾新闻现场直播。'],
  dropped: ['anchor', '嫌疑人中弹倒下了，警察正在靠近，现场的情况我们稍后再报道。'],
  water: ['anchor', '车掉进江里了！等等，好像有人游出来了！'],
  air: ['anchor', '警方的直升机也到了，现在天上有两架飞机。'],
  airHit: ['anchor', '警用直升机中弹冒烟，正在往回飞！'],
  usHit: ['anchor', '[panicked] 有人在朝我们开枪！我们先拉高，画面可能会晃动！'],
  fast180: ['anchor', '时速超过一百八十公里！这个速度非常危险。'],
  fast220: ['anchor', '两百二十公里！他还在加速！'],
  fast250: ['anchor', '超过两百五十公里了！这简直是在玩命！'],
  jump1: ['anchor', '飞起来了！落地居然还稳住了！'],
  jump2: ['anchor', '整台车都腾空了！太疯狂了！'],
  fillMove1: ['anchor', '从空中可以看到，他正沿着大路一路狂奔。'],
  fillMove2: ['anchor', '目标还在高速逃窜，警车咬得很紧。'],
  fillUnits: ['anchor', '后面跟着一长串警车，警灯连成了一片。'],
  fillTime: ['anchor', '这场追逐已经持续了好几分钟，还看不出谁会先松手。'],
  fillSearch: ['anchor', '警察还在找，请住在附近的观众锁好门窗。'],
  fillWalk: ['anchor', '嫌疑人还在步行，看样子在找能躲的地方。'],
  fillStill: ['anchor', '车停下来了！警察正在围上去。'],
  fillHidden: ['anchor', '目标被楼挡住了，我们换个角度。'],
  fillWarn: ['anchor', '警方提醒，听到警笛请靠边停车，不要尾随拍摄。'],

  // ───────── 警用电台 ─────────
  dStar1: ['dispatch', '有车辆拒绝停车，附近单位去看一下。'],
  dRace: ['dispatch', '有人在街上飙车！附近单位马上拦截！'],
  dStar2: ['dispatch', '请求增援，前方路口准备设检查站。'],
  dStar3: ['dispatch', '追击车出动，准许主动撞停。'],
  dStar4: ['dispatch', '特警上路，准备封锁路口。'],
  dStar5: ['dispatch', '全城封锁！装甲车出动，务必把人拦下！'],
  dLost1: ['dispatch', '目标丢失。各单位，在最后目击点周围展开搜索。'],
  dLost2: ['dispatch', '跟丢了？把周边几条街全部排查一遍。'],
  dClear: ['dispatch', '搜索结束，各单位恢复巡逻。'],
  dAir: ['dispatch', '空警一号已起飞，赶往现场。'],
  dCheck: ['dispatch', '设检查站，把车拦下来。'],
  dWall: ['dispatch', '路障就位，不要放过去。'],
  uSpot1: ['unit', '发现目标！继续追！'],
  uSpot2: ['unit', '看到他了！就在前面！'],
  uSpikes: ['unit', '地刺铺好了，把他往这边赶！'],
  uThrough: ['unit', '他冲过去了！关卡没拦住！'],
  uWreck: ['unit', '我们撞车了，动不了，请求支援！'],
  uDown: ['unit', '有人中枪！快叫救护车！'],
  sWall: ['swat', '全线封锁，装甲车给我顶住！'],
  pSearch: ['pilot', '目标从视野里消失，打开探照灯搜索。'],
  pFoot: ['pilot', '目标在步行，灯光已经锁住他了。'],
  pStop: ['pilot', '目标停下了，地面单位可以靠上去。'],
  pTrack1: ['pilot', '目标就在我正下方，地面单位跟紧。'],
  pTrack2: ['pilot', '他车速很快，前面的单位准备拦截。'],
  pHit: ['pilot', '机身中弹！液压报警，我们先撤！'],
  pFuel: ['pilot', '油量不足，返航加油，地面单位继续跟。'],

  // ───────── 警车喇叭喊话 ─────────
  paStop: ['swat', '[shouting] 前面的车，马上靠边停车！'],
  paOut: ['swat', '[shouting] 熄火！下车！'],
  paRam: ['swat', '[shouting] 再不停车，我们就撞了！'],

  // ───────── 街上 ─────────
  aHalt: ['copA', '[shouting] 站住！警察！'], bHalt: ['copB', '[shouting] 站住！别跑！'],
  aHands: ['copA', '[shouting] 举起手来！'], bHands: ['copB', '[shouting] 趴下！马上趴下！'],
  aGun: ['copA', '[shouting] 他有枪！找掩护！'], bGun: ['copB', '[shouting] 放下武器！'],
  aCover: ['copA', '[shouting] 掩护我，我上去！'], bCover: ['copB', '[shouting] 压住他，别让他露头！'],
  aGrab: ['copA', '[shouting] 抓住他了！'], bGrab: ['copB', '[shouting] 别动！别动！'],
  aSeek: ['copA', '人呢？分头找。'], bSeek: ['copB', '出来吧，我们知道你在这儿。'],
  aHurt: ['copA', '[in pain] 啊！我中弹了！'], bHurt: ['copB', '[in pain] 呃！我中弹了！'],
  aBust: ['copA', '[shouting] 不许动！你被捕了！'],
  wScream: ['woman', '[screaming] 啊！他有枪！'], mScream: ['man', '[shouting] 快跑！快跑啊！'],
  wHelp: ['woman', '[screaming] 救命啊！'], mHelp: ['man', '[scared] 别开枪！别开枪！'],
  wCar: ['woman', '[shouting] 我的车！抢车啦！'], mCar: ['man', '[scared] 别打我，车给你！车给你！'],
  wRude: ['woman', '[angry] 你会不会开车啊！'], mRude: ['man', '[angry] 有病吧你！看着点路！'],
} as const satisfies Record<string, readonly [Cast, string]>;
export type Clip = keyof typeof SCRIPT;

/** 调度员单独念的路名和方向，拼进“目标沿 × × 向 × 逃窜” */
export const ROADS = ['环城高速', '云岭盘山路', '西门互通', '绿野互通', '麦田互通', '南郊互通', '北郊互通', '滨江大道', '麦田路', '农场小道', '绿野路', '南门街', '西环路', '学院路', '中央大道', '电台路', '联合路', '自由大道', '码头街', '河东路', '枫树街', '体育场街', '工业大道', '北站街', '老城南街', '果园路', '酒坊街', '钟楼街', '北郊路', '石桥巷', '南郊路', '自由大桥', '工业大桥', '老铁桥', '桶匠巷', '教堂路', '镇东街', '镇南街', '染坊巷', '谷仓路'] as const;
export const HEADINGS = ['南', '东南', '东', '东北', '北', '西北', '西', '西南'] as const;
/** 地图上的叫法 → 念的路名 */
export const roadIndex = (name: string) => ROADS.findIndex((r) => name.includes(r) || (r === '自由大道' && name.startsWith('自由大道')));

/** 字幕：去掉给配音演员看的方括号提示 */
export const words = (c: Clip) => SCRIPT[c][1].replace(/\[[^\]]*\]\s*/g, '');

/** 电台里念什么：固定的一句，或者“目标沿某路向某方向逃窜” */
export type Cue = Clip | { road: string; dir: string };
const CALLSIGN: Partial<Record<Cast, string>> = { dispatch: '指挥中心', unit: '巡逻单位', swat: '特警指挥', pilot: '空警一号' };
/** 电台字幕：“指挥中心：……” */
export const caption = (c: Clip, road = '') => t('{0}：{1}', t(CALLSIGN[SCRIPT[c][0]] ?? ''), (road ? t('{0}，', t(road)) : '') + t(words(c)));
/** 要抢话的电台消息 */
export const URGENT: ReadonlySet<Clip> = new Set<Clip>(['dStar2', 'dStar3', 'dStar4', 'dStar5', 'dLost1', 'dLost2', 'uSpot1', 'uSpot2', 'pHit', 'uDown', 'uThrough']);
