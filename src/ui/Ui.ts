import { desktop, onFullscreen, setFullscreen } from '../core/screen';
import { t } from '../core/lang';
import { saveSettings, settings, type Quality } from '../core/settings';
import { VEHICLES, type VehicleSpec } from '../vehicle/specs';
import { SKY_KINDS, TIMES, WEATHER } from '../world/climate';
import { SPAWNS, WORLD_HALF } from '../world/layout';
import { css, h, show } from './dom';
import { money } from '../race/store';
import type { JobCard, OfferCard } from '../game/Jobs';
import { TrialUi } from './TrialUi';
import { TuneUi } from './TuneUi';
import { PHONE } from '../core/device';
import { frame, toUi } from '../core/frame';
import type { Action, Input } from '../core/input';
import { icon } from './icons';
import { PhoneSet } from './PhoneSet';
import { TouchUi } from './TouchUi';
import { RaceUi, type RaceEventsUi } from './RaceUi';
import { drawBigMap, type Intel, LABELS, MiniMap, SIZE, toMap } from './map';

export interface UiEvents {
  vehicle(i: number): void;
  color(i: number): void;
  spawn(i: number): void;
  stars(n: number): void;
  retry(): void;
  start(): void;
  resume(): void;
  garage(): void;
  reset(): void;
  closeMap(): void;
  /** 地图上点了委托人；暂停菜单里放弃委托 */
  track(i: number): void;
  quitJob(): void;
  teleport(i: number): void;
  settings(): void;
  /** 出发的时刻或天气换了 */
  climate(): void;
  sound(high?: boolean): void;
  /** 切换中文 / English */
  lang(): void;
  /** 追逐 / 赛车 */
  race(on: boolean): void;
  /** 手机上开始、结束自动试驾 */
  trial(on: boolean): void;
  /** 比赛重新开始 */
  restart(): void;
  /** 打开或关上改装车库；买了零件、换了外观 */
  tuning(on: boolean): void;
  tuned(): void;
  /** 触屏：点了屏幕上的按钮、喷漆店里点了颜色、直播窗口放大缩小 */
  press(a: Action): void;
  can(i: number | null): void;
  air(mode: 'pip' | 'full' | null): void;
}

const STAR = 'M12 1.8l3.05 6.6 7.2.85-5.33 4.93 1.42 7.12L12 17.75 5.66 21.3l1.42-7.12L1.75 9.25l7.2-.85z';
function star() {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', STAR);
  s.append(p);
  return s;
}
const clock = (s: number) => t('{0} 分 {1} 秒', Math.floor(s / 60), String(Math.floor(s % 60)).padStart(2, '0'));
const START_HINT = ['没人管你，可以到处接单', '两辆巡逻车跟着你', '三辆巡逻车，前方有检查站', '追击车加入，路上有地刺', '特警封路，会主动撞你', '全城封锁，装甲车出动'];
export interface ChaseStats { time: number; top: number; distance: number; wrecked: number; downed: number }
export type Pursued = 'clean' | 'chase' | 'search';

type Help = [string[], string][];
const KEY_HELP: Help = [
  [['W', 'S'], '油门 / 刹车、倒车'], [['A', 'D'], '转向'], [['空格'], '手刹甩尾'], [['Shift'], '氮气（赛车时，或装了氮气）'], [['F'], '下车'], [['V'], '切换视角'], [['C'], '看后面'], [['R'], '回到路上、修车'], [['M'], '地图'], [['H'], '喇叭、警笛'], [['N'], '新闻直播：小窗、全屏、关'], [['L'], '车灯（夜里关灯不容易被发现）'], [['E'], '接单、付喷漆钱'],
];
const FOOT_HELP: Help = [
  [['W', 'A', 'S', 'D'], '走动'], [['Shift'], '冲刺'], [['F'], '上车、抢车'], [['右键'], '瞄准'], [['左键'], '开火'], [['Q'], '贴住掩体'], [['C'], '蹲下'], [['空格'], '跳、翻越'], [['R'], '换弹'], [['滚轮'], '换枪'], [['E'], '接单、推开警察'], [['V'], '换肩、拉远'],
];
const PAD_HELP = '开车：RT 油门，LT 刹车，左摇杆转向，A 手刹，RB 氮气，Y 下车，B 视角，X 回到路上，方向键上接单，方向键下切换直播。';
const PAD_FOOT = '步行：LT 瞄准，RT 开火，按下左摇杆冲刺，A 跳，B 蹲，X 换弹，Y 上车，LB 掩体，RB 换枪，方向键上接单或推开警察。';
const kbd = (k: string) => h('kbd', {}, t(k));
const pct = (v: number) => `${((v + WORLD_HALF) / (WORLD_HALF * 2)) * 100}%`;

export class Ui {
  private readonly root = document.getElementById('ui')!;
  private readonly loading: HTMLElement;
  private readonly bar = h('i');
  private readonly label = h('p', { role: 'status' }, t('准备中'));
  private garage!: HTMLElement;
  private hud!: HTMLElement;
  private pause!: HTMLElement;
  private map!: HTMLElement;
  private mapCanvas!: HTMLCanvasElement;
  private readonly fadeEl = h('div', { class: 'fade' });
  private readonly toastEl = h('div', { class: 'toast', role: 'status' });
  private base!: HTMLCanvasElement;
  mini!: MiniMap;
  private toastTimer = 0;

  // 选车
  private readonly el = {
    kind: h('div', { class: 'kind' }), name: h('h1'), blurb: h('p', { class: 'blurb' }), bars: [h('i'), h('i'), h('i'), h('i')], swatches: h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': t('车身颜色') }),
    tabs: [] as HTMLElement[], pins: [] as HTMLElement[], places: [] as HTMLElement[], hint: h('p', { class: 'hint' }), stars: [] as HTMLElement[], starHint: h('span', { class: 'note' }), go: h('button', { class: 'go' }), goText: h('span'),
  };
  // 行车
  private readonly d = {
    speed: h('div', { class: 'speed' }, '0'), gear: h('span', { class: 'gear' }, 'N'), rpm: h('i'), rpmBox: h('div', { class: 'rpm' }), road: h('b'), area: h('span'), clock: h('time'), street: h('div', { class: 'street' }), keys: h('div', { class: 'keys' }), fps: h('div', { class: 'fps' }),
    stars: [] as HTMLElement[], wanted: h('div', { class: 'wanted', role: 'status', hidden: true }), state: h('span', { class: 'state' }), hide: h('i'), hideBox: h('div', { class: 'hide' }),
    radio: h('div', { class: 'radio' }), alert: h('div', { class: 'alert', role: 'status' }), arrest: h('div', { class: 'arrest', hidden: true }), arrestBar: h('i'), tires: h('div', { class: 'tires', hidden: true }), body: h('u'), bodyText: h('span'), radar: h('div', { class: 'radar' }),
    banner: h('div', { class: 'banner', role: 'status' }), dash: h('div', { class: 'dash' }),
    hp: h('i'), hpBox: h('div', { class: 'hp' }), gun: h('div', { class: 'gun', hidden: true }), gunName: h('span'), mag: h('b'), spare: h('span', { class: 'spare' }),
    cross: h('div', { class: 'cross', hidden: true }), mark: h('div', { class: 'mark' }), pain: h('div', { class: 'pain' }), wedge: h('div', { class: 'wedge' }),
    prompt: h('div', { class: 'prompt', role: 'status', hidden: true }), eye: h('div', { class: 'eye', hidden: true }), eyeText: h('span'), eyeBar: h('i'),
    footKeys: h('div', { class: 'keys off' }), arrestText: h('b'), paint: h('section', { class: 'paint', hidden: true, 'aria-label': t('喷漆店') }),
    offer: h('section', { class: 'offer', hidden: true, role: 'status' }), job: h('section', { class: 'job', hidden: true, 'aria-label': t('委托') }),
  };
  // 新闻直播
  private readonly tv = {
    box: h('section', { class: 'live', hidden: true, 'aria-label': t('河湾新闻直播') }), time: h('span', { class: 'clock' }), key: h('span', { class: 'swap' }),
    head: h('b'), sub: h('span'), lower: h('div', { class: 'lower', role: 'status' }), crawl: h('div', { class: 'crawl' }), run: h('p'),
  };
  /** 直播小窗画面在屏幕上的位置 */
  liveBox = { x: 0, y: 0, w: 0, h: 0 };
  private over!: HTMLElement;
  private readonly overBody = h('dl');
  private readonly overTitle = h('h2');
  private radioTimer = 0;
  private alertTimer = 0;
  private bannerTimer = 0;
  private wantedKey = '';
  private lastStreet = '';
  private streetTimer = 0;
  private footTimer = 0;
  private promptKey = '';
  private gunKey = '';
  private eyeKey = '';
  private walking = false;
  private taught = false;

  race!: RaceUi;
  /** 触屏按键；电脑上没有 */
  pads: TouchUi | null = null;
  private set: PhoneSet | null = null;
  constructor(private readonly on: UiEvents, private readonly onRace: RaceEventsUi, private readonly input: Input | null = null) {
    document.documentElement.lang = settings.lang === 'en' ? 'en' : 'zh-CN';
    this.loading = h('div', { class: 'loading' }, h('div', { class: 'logo' }, 'RUN'), h('div', { class: 'bar' }, this.bar), this.label);
    this.root.append(this.loading, this.fadeEl);
  }

  /** 换语言前拆掉旧界面 */
  dispose() { for (const n of [this.radioTimer, this.alertTimer, this.bannerTimer, this.streetTimer, this.footTimer, this.toastTimer]) clearTimeout(n); this.pads?.letGo(); this.root.replaceChildren(); }
  progress(p: number, label: string) { this.bar.style.width = `${Math.round(p * 100)}%`; this.label.textContent = t(label); }
  fail(message: string) { this.label.className = 'fail'; this.label.textContent = message; }

  ready(base: HTMLCanvasElement) {
    this.base = base;
    this.buildGarage();
    this.buildHud();
    this.buildPause();
    this.buildMap();
    this.buildOver();
    this.root.append(this.garage, this.hud, this.pause, this.map, this.over, this.race.sheet, this.race.match, this.trial.bar, this.trial.sheet, this.toastEl, this.fadeEl, this.loading);
    this.loading.classList.add('done');
    setTimeout(() => this.loading.remove(), 600);
  }

  // ───────── 选车 ─────────
  private buildGarage() {
    const { el, on } = this;
    const thumb = h('canvas', { width: '524', height: '524', role: 'img', 'aria-label': t('全图') });
    drawBigMap(thumb, this.base, null, false);
    const map = h('div', { class: 'map' }, thumb);
    const list = h('ul', { role: 'radiogroup', 'aria-label': t('出发地点') });
    SPAWNS.forEach((s, i) => {
      const pin = h('button', { class: 'pin', title: t(s.name), 'aria-label': t(s.name), role: 'radio', onclick: () => on.spawn(i) });
      el.pins.push(pin);
      map.append(pin);
      const b = h('button', { role: 'radio', onclick: () => on.spawn(i) }, t(s.name));
      el.places.push(b);
      list.append(h('li', {}, b));
    });
    const tabs = h('div', { class: 'tabs', role: 'radiogroup', 'aria-label': t('选择载具') });
    VEHICLES.forEach((v, i) => {
      const b = h('button', { role: 'radio', onclick: () => on.vehicle(i) }, h('b', {}, t(v.name)), h('span', {}, t(v.kind)));
      el.tabs.push(b);
      tabs.append(b);
    });
    this.tune = new TuneUi(() => this.setTune(!this.tuning), () => on.tuned(), (high) => on.sound(high));
    tabs.append(this.tune.tab);
    el.go.append(el.goText, kbd('Enter'));
    el.go.addEventListener('click', () => on.start());
    const names = [t('极速'), t('加速'), t('操控'), t('耐撞')];
    const stats = h('dl', { class: 'stats' });
    names.forEach((n, i) => stats.append(h('dt', {}, n), h('dd', {}, el.bars[i])));
    const touch = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
    const pickOne = <T,>(label: string, list: readonly (readonly [T, string])[], get: () => T, set: (v: T) => void) => {
      const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label });
      for (const [v, name] of list) seg.append(h('button', { role: 'radio', 'aria-checked': String(get() === v), onclick: (e: Event) => {
        set(v); saveSettings();
        seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b === e.currentTarget)));
        on.sound(); on.climate();
      } }, name));
      return h('div', { class: 'when' }, h('b', {}, label), seg);
    };
    const when = () => [pickOne(t('时间'), TIMES.map((q, i) => [i, t(q.name)] as const), () => settings.time, (v) => { settings.time = v; }),
      pickOne(t('天气'), SKY_KINDS.map((k) => [k as string, t(WEATHER[k].name)] as const), () => settings.sky, (v) => { settings.sky = v; })];
    this.when = h('div', {}, ...when());
    this.race = new RaceUi(this.base, this.onRace, []);
    this.race.onGo = (label) => { if (this.racer) el.goText.textContent = label; };
    this.modes = [t('追逐'), t('赛车')].map((name, i) => h('button', { role: 'radio', onclick: () => on.race(!!i) }, name));
    this.place = h('section', { class: 'place' }, h('h2', {}, t('从哪里出发')), map, list, el.hint);
    this.heat = this.starPicker();
    this.garage = h('div', { class: 'garage' },
      h('div', { class: 'brand' }, 'RUN', h('div', { class: 'modes', role: 'radiogroup', 'aria-label': t('玩法') }, ...this.modes)),
      PHONE ? h('button', { class: 'gear', onclick: () => { on.sound(); this.set?.home(true); } }, icon('set'), t('设置')) : this.langButton('langs'),
      desktop && h('button', { class: 'quit', onclick: () => desktop!.quit() }, t('退出游戏')),
      !PHONE && touch && h('div', { class: 'touch' }, t('这台设备要用键盘或手柄开车，触屏按键在手机和平板上才有')),
      h('section', { class: 'car' }, el.kind, el.name, el.blurb, stats, el.swatches),
      this.place, this.race.panel, this.tune.panel,
      h('div', { class: 'dock' }, tabs, this.heat, this.race.side, el.go),
    );
  }
  private when!: HTMLElement;
  private place!: HTMLElement;
  readonly trial = new TrialUi((on) => this.on.trial(on));
  private heat!: HTMLElement;
  private modes: HTMLElement[] = [];
  /** 语言按钮：写着要换成的那种语言，两种界面都认得出来 */
  private langButton(cls: string) {
    const seg = h('div', { class: `seg ${cls}`, role: 'radiogroup', 'aria-label': 'Language / 语言' });
    for (const [k, name] of [['zh', '中文'], ['en', 'English']] as const) seg.append(h('button', { role: 'radio', lang: k, 'aria-checked': String(settings.lang === k), onclick: () => { if (settings.lang !== k) this.on.lang(); } }, name));
    return seg;
  }
  private tune!: TuneUi;
  tuning = false;
  private racer = false;
  /** 打开、关上改装车库：占用右侧面板的位置 */
  setTune(on: boolean) {
    if (this.tuning !== on) this.on.sound(on);
    this.tuning = on;
    this.tune.tab.setAttribute('aria-pressed', String(on));
    show(this.tune.panel, on);
    show(this.place, !on && !this.racer);
    show(this.race.panel, !on && this.racer);
    this.garage.classList.toggle('tuning', on);
    this.on.tuning(on);
  }
  /** 首页在“追逐”和“赛车”之间切换 */
  setMode(race: boolean) {
    this.racer = race;
    this.modes.forEach((b, i) => b.setAttribute('aria-checked', String(!!i === race)));
    show(this.place, !race);
    show(this.heat, !race);
    (race ? this.race.panel : this.place).append(this.when);
    this.race.mode(race);
    if (this.tuning) this.setTune(false);
    this.el.goText.textContent = race ? this.race.goLabel : t('开车');
  }
  private starPicker() {
    const { el, on } = this;
    const row = h('div', { class: 'row', role: 'radiogroup', 'aria-label': t('开局星级') });
    for (let i = 1; i <= 5; i++) {
      const b = h('button', { role: 'radio', 'aria-label': t('{0} 星', i), onclick: () => on.stars(b.getAttribute('aria-checked') === 'true' ? 0 : i) });
      b.append(star());
      el.stars.push(b);
      row.append(b);
    }
    return h('div', { class: 'heat' }, h('b', {}, t('开局星级')), row, el.starHint);
  }
  showStars(n: number) {
    this.el.stars.forEach((e, i) => { e.classList.toggle('on', i < n); e.setAttribute('aria-checked', String(i + 1 === n)); });
    this.el.starHint.textContent = t(START_HINT[n]);
  }
  /** 地点图钉的位置由游戏给出（取自路网） */
  setSpawnPoints(points: { x: number; z: number }[]) {
    points.forEach((p, i) => { this.el.pins[i].style.left = pct(p.x); this.el.pins[i].style.top = pct(p.z); });
    this.map.querySelectorAll<HTMLElement>('.pin').forEach((e, i) => { e.style.left = pct(points[i].x); e.style.top = pct(points[i].z); });
  }
  showVehicle(spec: VehicleSpec, index: number, color: number, palette: readonly number[] = spec.colors) {
    const { el } = this;
    el.kind.textContent = t(spec.kind);
    el.name.textContent = t(spec.name);
    el.blurb.textContent = t(spec.blurb);
    // 白色是原厂，黄色是改装加上去的；留两成给改装
    const r = spec.rating; const o = (spec.stock ?? spec).rating;
    ([[r.speed, o.speed], [r.accel, o.accel], [r.handling, o.handling], [r.tough, o.tough]] as const).forEach(([v, w], i) => { const b = el.bars[i]; b.style.width = `${Math.min(1, v * 0.82) * 100}%`; b.style.setProperty('--own', `${Math.min(1, w / v) * 100}%`); });
    this.tune.show(spec.stock ?? spec);
    el.tabs.forEach((t, i) => t.setAttribute('aria-checked', String(i === index)));
    if (PHONE) this.center(el.tabs[index]);
    el.swatches.replaceChildren(...palette.map((c, i) => h('button', { role: 'radio', 'aria-label': t('颜色 {0}', i + 1), 'aria-checked': String(i === color), style: { '--c': css(c) }, onclick: () => this.on.color(i) })));
  }
  /** 横着一排放不下时，把选中的滑到中间 */
  private center(e: HTMLElement) { const box = e.parentElement!; box.scrollTo({ left: e.offsetLeft - (box.clientWidth - e.offsetWidth) / 2, behavior: 'smooth' }); }
  showSpawn(i: number) {
    [this.el.pins, this.el.places].forEach((l) => l.forEach((e, k) => e.setAttribute('aria-checked', String(k === i))));
    this.el.hint.textContent = t(SPAWNS[i].hint);
  }

  // ───────── 行车 ─────────
  private buildHud() {
    const { d } = this;
    this.mini = PHONE ? new MiniMap(this.base, 132, 92, 0.8) : new MiniMap(this.base);
    d.rpmBox.append(d.rpm);
    for (const [k, what] of KEY_HELP.slice(0, 9)) { const only = k[0] === 'F' ? 'chase' : k[0] === 'Shift' ? 'jets' : ''; d.keys.append(h('div', { class: only }, ...k.map(kbd)), h('div', { class: only }, t(only === 'jets' ? '氮气' : what))); }
    for (const [k, what] of FOOT_HELP.slice(0, 10)) d.footKeys.append(h('div', {}, ...k.map(kbd)), h('div', {}, t(what)));
    d.hpBox.append(d.hp);
    d.radar.append(this.mini.canvas, d.hpBox, h('div', { class: 'where' }, d.road, d.area, d.clock));
    const row = h('div', { class: 'row' });
    for (let i = 0; i < 5; i++) { const s = h('span'); s.append(star()); d.stars.push(s); row.append(s); }
    d.hideBox.append(d.hide);
    d.eye.append(d.eyeText, h('div', {}, d.eyeBar));
    d.wanted.append(row, d.state, d.hideBox, d.eye);
    d.arrest.append(d.arrestText, h('div', {}, d.arrestBar));
    d.gun.append(d.gunName, h('div', {}, d.mag, d.spare));
    for (let i = 0; i < 4; i++) d.cross.append(h('i'));
    d.cross.append(h('u'));
    d.dash.append(d.tires, d.speed, h('div', { class: 'row' }, d.rpmBox, d.gear, h('span', { class: 'unit' }, 'km/h')), this.race.nitro);
    for (const c of ['fl', 'fr', 'rl', 'rr']) d.tires.append(h('i', { class: c }));
    d.tires.append(h('b', {}, d.body), d.bodyText);
    this.hud = h('div', { class: 'hud', hidden: true },
      this.race.tags, d.radar, this.race.hud, this.race.sign, this.race.count,
      d.street, d.wanted, d.radio, d.alert, d.arrest, d.banner,
      d.dash, d.gun, d.cross, d.mark, d.prompt, d.offer, d.paint, d.job, d.keys, d.footKeys, d.fps);
    const { tv } = this;
    tv.lower.append(tv.head, tv.sub);
    tv.crawl.append(tv.run);
    tv.box.append(h('header', {}, h('b', {}, t('河湾新闻')), h('em', {}, t('直播')), tv.time, tv.key), h('div', { class: 'screen' }), tv.lower, tv.crawl);
    this.hud.prepend(d.pain, d.wedge, tv.box);
    if (PHONE) this.touchable();
    this.layout();
    show(d.fps, settings.fps);
  }
  /** 手机上：按键层放在最底下，上面的牌子可以直接点 */
  private touchable() {
    const { d, tv, on } = this;
    this.pads = new TouchUi(this.input!, (a) => on.press(a));
    d.pain.before(this.pads.root);
    this.hud.append(this.pads.more);
    const tap = (e: HTMLElement, name: string, fn: () => void) => { e.classList.add('tap'); e.setAttribute('aria-label', name); e.addEventListener('click', (q) => { q.stopPropagation(); fn(); }); };
    tap(d.radar, t('地图'), () => on.press('map'));
    tap(d.gun, t('换枪'), () => on.press('nextGun'));
    // 躲开、上车都很急，按下就算
    d.prompt.classList.add('tap');
    d.prompt.addEventListener('pointerdown', () => { const a = ({ F: 'door', E: 'shove', Q: 'cover', C: 'crouch' } as Record<string, Action>)[this.promptKey[0]]; if (a) on.press(a); });
    tap(d.offer, t('接单'), () => on.press('shove'));
    tap(tv.box, t('直播'), () => on.air('full'));
    const small = h('button', { class: 'tv-small', onclick: (e: Event) => { e.stopPropagation(); on.air('pip'); } }, icon('shrink'), t('缩小'));
    const off = h('button', { class: 'tv-off', 'aria-label': t('关掉直播'), onclick: (e: Event) => { e.stopPropagation(); on.air(null); } }, icon('close'));
    tv.key.replaceWith(small, off);
  }
  drive(kmh: number, gear: string, rpm: number) {
    const { d } = this;
    d.speed.textContent = String(Math.round(kmh));
    d.gear.textContent = gear;
    d.rpm.style.transform = `scaleX(${Math.min(1, rpm).toFixed(3)})`;
    d.rpmBox.classList.toggle('hot', rpm > 0.93);
  }
  where(road: string, area: string, clock = '') {
    const { d } = this;
    d.road.textContent = t(road);
    d.area.textContent = t(area);
    d.clock.textContent = clock;
    if (road && road !== this.lastStreet) {
      this.lastStreet = road;
      d.street.replaceChildren(t(road), h('small', {}, t(area)));
      d.street.classList.add('on');
      clearTimeout(this.streetTimer);
      this.streetTimer = window.setTimeout(() => d.street.classList.remove('on'), 3200);
    }
  }
  // ───────── 新闻直播 ─────────
  /** 按窗口大小定好小窗位置；画面由画布绘制，这里只有边框和字幕 */
  layout() {
    const { k, uw, safe, cap } = frame;
    let x = 28; let y = 28; let head = 32;
    let w = Math.round(Math.max(200, Math.min(352, uw * 0.26)));
    // 手机上紧挨着小地图右边，窄屏放到小地图下面
    if (PHONE) { const slim = uw < 640; head = 0; w = slim ? 124 : uw > 900 ? 184 : 160; x = safe.left + (cap.corner === 'tl' ? cap.w : 0) + (slim ? 10 : 156); y = safe.top + (slim ? 129 : 8); }
    const z = Math.round((w * 9) / 16);
    this.liveBox = { x: x * k, y: (y + head) * k, w: w * k, h: z * k };
    const { style } = this.tv.box;
    style.setProperty('--w', `${w}px`);
    style.setProperty('--h', `${z}px`);
    if (PHONE) { style.setProperty('--x', `${x}px`); style.setProperty('--y', `${y}px`); }
  }
  live(mode: 'pip' | 'full' | null) {
    const { tv } = this;
    show(tv.box, !!mode);
    tv.box.classList.toggle('full', mode === 'full');
    this.hud?.classList.toggle('airing', !!mode);
    this.hud?.classList.toggle('onair', mode === 'full');
    if (!PHONE) tv.key.replaceChildren(kbd('N'), mode === 'full' ? t('关掉') : t('全屏'));
  }
  headline(head: string, sub: string) {
    const { tv } = this;
    tv.head.textContent = head;
    tv.sub.textContent = sub;
    tv.lower.classList.remove('new');
    void tv.lower.offsetWidth;
    tv.lower.classList.add('new');
  }
  crawl(items: string[]) {
    // 内容排两遍，滚到一半正好接上
    this.tv.run.replaceChildren(...[...items, ...items].map((q) => h('span', {}, q)));
  }
  private tick = -1;
  liveClock(at: number) {
    const s = Math.floor(at);
    if (s === this.tick) return;
    this.tick = s;
    this.tv.time.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  // ───────── 警情 ─────────
  /** above：只有直升机看得见你 */
  wanted(stars: number, state: Pursued, hidden: number, inside: boolean, known = true, above = false) {
    const { d } = this;
    d.hide.style.transform = `scaleX(${hidden.toFixed(3)})`;
    const key = `${stars}|${state}|${inside}|${known}|${above}`;
    if (key === this.wantedKey) return;
    this.wantedKey = key;
    show(d.wanted, stars > 0);
    d.wanted.classList.toggle('search', state === 'search');
    d.radar.classList.toggle('hot', state === 'chase' && stars > 0);
    d.stars.forEach((e, i) => e.classList.toggle('on', i < stars));
    d.state.textContent = state === 'search' ? (!known ? t('警察认不出你现在的样子') : inside ? t('警察在找你，离开红圈更快脱身') : t('已出搜索圈，别被看见')) : above ? t('直升机盯着你，躲到桥下或树荫里') : t('警察盯上你了');
    show(d.hideBox, state === 'search');
  }
  starPop() { const { wanted } = this.d; wanted.classList.remove('pop'); void wanted.offsetWidth; wanted.classList.add('pop'); }
  arrest(v: number) { if (this.d.arrest.classList.contains('fix')) return; show(this.d.arrest, v > 0.04); this.d.arrestText.textContent = this.walking ? t('被抓住了，按 E 推开') : t('被围住了，快冲出去'); this.d.arrestBar.style.transform = `scaleX(${v.toFixed(3)})`; }
  /** 车况：耐久、哪个轮胎爆了、是否着火 */
  condition(flat: boolean[], hp = 100, fire = false, boat = false) {
    const { tires, body, bodyText } = this.d;
    tires.classList.toggle('boat', boat);
    const burst = flat.some(Boolean);
    show(tires, burst || hp < 99 || fire);
    flat.forEach((f, i) => tires.children[i].classList.toggle('flat', f));
    body.style.transform = `scaleY(${(Math.max(0, hp) / 100).toFixed(2)})`;
    tires.classList.toggle('bad', hp < 30);
    tires.classList.toggle('fire', fire);
    bodyText.textContent = fire ? t('着火') : burst ? t('爆胎') : `${Math.ceil(hp)}%`;
  }
  /** 快修点的进度 */
  fixing(v: number) {
    const { arrest } = this.d;
    if (v <= 0) { if (arrest.classList.contains('fix')) { arrest.classList.remove('fix'); show(arrest, false); } return; }
    arrest.classList.add('fix');
    show(arrest, true);
    this.d.arrestText.textContent = t('正在修车');
    this.d.arrestBar.style.transform = `scaleX(${v.toFixed(3)})`;
  }
  radio(text: string) {
    const { radio } = this.d;
    radio.textContent = text;
    radio.classList.add('on');
    clearTimeout(this.radioTimer);
    this.radioTimer = window.setTimeout(() => radio.classList.remove('on'), 5200);
  }
  alert(title: string, text: string) {
    const { alert } = this.d;
    alert.replaceChildren(h('b', {}, title), text);
    alert.classList.add('on');
    clearTimeout(this.alertTimer);
    this.alertTimer = window.setTimeout(() => alert.classList.remove('on'), 3000);
  }
  banner(title: string, text: string) {
    const { banner } = this.d;
    banner.replaceChildren(h('b', {}, title), h('span', {}, text));
    banner.classList.add('on');
    clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => banner.classList.remove('on'), 5000);
  }
  /** 新开一局时清掉旧的提示 */
  hush() { for (const e of [this.d.radio, this.d.alert, this.d.banner, this.toastEl]) e.classList.remove('on'); this.arrest(0); this.condition([false, false, false, false]); this.fixing(0); this.paint(null); this.prompt(null); this.stealth(null, ''); this.aim(false, 0, false); this.d.pain.classList.remove('on', 'low'); this.d.wedge.classList.remove('on'); }

  // ───────── 步行 ─────────
  onFoot(on: boolean) {
    this.walking = on;
    show(this.d.dash, !on);
    show(this.d.gun, on);
    if (!on) { this.aim(false, 0, false); this.prompt(null); }
    clearTimeout(this.footTimer);
    if (on) this.d.keys.classList.add('off');
    // 头一回下车，把按键列出来
    this.d.footKeys.classList.toggle('off', !on || this.taught);
    if (on && !this.taught) this.footTimer = window.setTimeout(() => { this.taught = true; this.d.footKeys.classList.add('off'); }, 14000);
  }
  health(hp: number) {
    const { d } = this;
    d.hp.style.transform = `scaleX(${(hp / 100).toFixed(3)})`;
    d.hpBox.classList.toggle('low', hp < 35);
    d.pain.classList.toggle('low', hp < 35);
  }
  gun(name: string, mag: number, spare: number, reloading: boolean) {
    const key = `${name}|${mag}|${spare}|${reloading}`;
    if (key === this.gunKey) return;
    this.gunKey = key;
    const { d } = this;
    d.gunName.textContent = reloading ? t('换弹中') : t(name);
    d.mag.textContent = String(mag);
    d.spare.textContent = `/ ${spare}`;
    d.gun.classList.toggle('dry', mag === 0);
  }
  /** 准星：spread 为散布角，hot 表示指着敌人 */
  aim(on: boolean, spread: number, hot: boolean) {
    const { cross } = this.d;
    show(cross, on);
    if (!on) return;
    cross.style.setProperty('--gap', `${(5 + spread * 620).toFixed(1)}px`);
    cross.classList.toggle('hot', hot);
  }
  hit(down: boolean) { const { mark } = this.d; mark.classList.remove('on', 'down'); void mark.offsetWidth; mark.classList.add('on'); mark.classList.toggle('down', down); }
  /** 受伤：屏幕边缘发红，指出子弹从哪来 */
  hurt(n: number, from: number | null) {
    const { pain, wedge } = this.d;
    pain.style.setProperty('--k', String(Math.min(1, 0.35 + n / 40)));
    pain.classList.remove('on');
    void pain.offsetWidth;
    pain.classList.add('on');
    if (from === null) return;
    wedge.style.setProperty('--turn', `${(-from).toFixed(2)}rad`);
    wedge.classList.remove('on');
    void wedge.offsetWidth;
    wedge.classList.add('on');
  }
  private offerKey = '';
  /** 委托人开出的条件；o 为 null 而 retry 有值时，提示可以重来 */
  offer(o: OfferCard | null, retry = '') {
    const key = o ? `${o.who}|${o.title}|${o.pay}` : retry;
    if (key === this.offerKey) return;
    this.offerKey = key;
    const { offer } = this.d;
    show(offer, !!key);
    if (!o) { offer.replaceChildren(...(retry ? [h('footer', {}, kbd('E'), t('重来：{0}', retry))] : [])); return; }
    offer.replaceChildren(
      h('header', {}, h('b', {}, o.who), h('span', {}, o.again ? t('{0}，再来一单', o.trade) : t('{0}，第 {1} 单', o.trade, o.n)), h('em', {}, money(o.pay))),
      h('h2', {}, o.title), h('p', {}, o.brief), h('footer', {}, kbd('E'), t('接单')));
  }
  private jobKey = '';
  private readonly j = { who: h('b'), title: h('span'), left: h('time'), text: h('p'), note: h('strong'), far: h('span', { class: 'far' }), count: h('span', { class: 'count-of' }), bar: h('div', { class: 'load' }, h('span'), h('div', {}, h('i'))) };
  /** 进行中的委托 */
  job(c: JobCard | null) {
    const { job } = this.d; const { j } = this;
    this.hud?.classList.toggle('jobbing', !!c);
    if (!c) { if (this.jobKey) { this.jobKey = ''; show(job, false); } return; }
    const secs = Math.ceil(c.left ?? 0);
    const left = c.left === null ? '' : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    const far = c.far === null ? '' : c.far < 995 ? t('{0} 米', Math.round(c.far / 10) * 10) : t('{0} 公里', (c.far / 1000).toFixed(1));
    const key = [c.title, c.text, c.note, left, far, c.bar?.label, c.bar?.v.toFixed(2), c.count].join('|');
    if (key === this.jobKey) return;
    if (!this.jobKey) { job.replaceChildren(h('header', {}, j.who, j.title, j.left), j.text, j.note, h('footer', {}, j.far, j.count), j.bar); show(job, true); }
    this.jobKey = key;
    j.who.textContent = c.who; j.title.textContent = c.title; j.text.textContent = c.text; j.note.textContent = c.note; j.left.textContent = left; j.far.textContent = far;
    j.count.textContent = c.count ? `${c.count[0]} / ${c.count[1]}` : '';
    show(j.note, !!c.note); show(j.left, !!left); j.left.classList.toggle('hurry', c.left !== null && c.left < 15);
    show(j.bar, !!c.bar);
    if (c.bar) { (j.bar.children[0] as HTMLElement).textContent = c.bar.label; const i = j.bar.children[1].children[0] as HTMLElement; i.style.transform = `scaleX(${c.bar.v.toFixed(3)})`; i.classList.toggle('low', c.bar.v < 0.4); }
  }
  /** 有委托在做：暂停菜单里多一项“放弃委托” */
  working(on: boolean) { show(this.drop, on); }
  private drop!: HTMLElement;
  /** 喷漆店里选颜色；null 收起 */
  paint(p: { colors: number[]; i: number; was: number; cash: number; price: number } | null) {
    const { paint } = this.d;
    show(paint, !!p);
    this.hud?.classList.toggle('painting', !!p);
    if (!p) { paint.replaceChildren(); return; }
    const old = p.colors[p.i] === p.was;
    paint.replaceChildren(
      h('header', {}, h('h2', {}, t('换个颜色')), h('span', {}, t('奖金'), h('b', { class: p.cash < p.price ? 'short' : '' }, money(p.cash)))),
      h('div', { class: 'cans', role: 'radiogroup', 'aria-label': t('车身颜色') }, ...p.colors.map((c, k) => h('i', { role: 'radio', 'aria-checked': String(k === p.i), class: c === p.was ? 'was' : '', style: { '--c': css(c) }, onclick: PHONE && (() => this.on.can(k)) }))),
      PHONE ? h('footer', {}, h('button', { onclick: () => this.on.can(null) }, t('不喷了')), h('button', { class: old ? 'no' : 'main', onclick: () => this.on.press('shove') }, old ? t('现在就是这个颜色') : p.price ? t('喷漆 {0}', money(p.price)) : t('喷漆，委托人付钱')))
        : h('footer', {}, h('span', {}, kbd('A'), kbd('D'), t('选颜色')), h('span', { class: old ? 'no' : 'pay' }, kbd('E'), old ? t('现在就是这个颜色') : p.price ? t('喷漆 {0}', money(p.price)) : t('喷漆，委托人付钱')), h('span', {}, kbd('S'), t('不喷了'))));
  }
  prompt(key: string | null, text = '') {
    const k = key ? key + text : '';
    if (k === this.promptKey) return;
    this.promptKey = k;
    show(this.d.prompt, !!key);
    if (key) this.d.prompt.replaceChildren(PHONE ? icon(({ F: this.walking ? 'car' : 'door', E: 'push', Q: 'cover', C: 'crouch' } as const)[key as 'F'] ?? 'ok') : kbd(key), text);
  }
  /** 潜行：notice 为警察的起疑程度，null 表示不需要显示 */
  stealth(notice: number | null, how: string) {
    const { d } = this;
    if (notice !== null) d.eyeBar.style.transform = `scaleX(${notice.toFixed(3)})`;
    const text = notice === null ? '' : notice > 0.12 ? t('有警察起疑，快躲开') : how;
    if (text === this.eyeKey) return;
    this.eyeKey = text;
    show(d.eye, !!text);
    d.eye.classList.toggle('hot', (notice ?? 0) > 0.12);
    d.eyeText.textContent = text;
  }
  static summary(s: ChaseStats) { return t('逃了 {0}，{1} 公里，最高 {2} 星', clock(s.time), (s.distance / 1000).toFixed(1), s.top); }
  private buildOver() {
    const { on } = this;
    this.over = h('div', { class: 'sheet over', hidden: true, role: 'dialog', 'aria-label': t('这一局结束') }, h('div', { class: 'result' },
      this.overTitle, this.overBody,
      h('div', { class: 'acts' }, h('button', { class: 'main', onclick: () => on.retry() }, t('再来一次'), kbd('Enter')), h('button', { onclick: () => on.garage() }, t('换车、换地点')))));
  }
  busted(s: ChaseStats, caught = true) {
    this.overTitle.textContent = caught ? t('被捕') : t('倒下了');
    const rows: [string, string][] = [[t('逃了多久'), clock(s.time)], [t('跑了多远'), t('{0} 公里', (s.distance / 1000).toFixed(1))], [t('最高星级'), t('{0} 星', s.top)], [t('报废警车'), t('{0} 辆', s.wrecked)], [t('放倒警察'), t('{0} 人', s.downed)]];
    this.overBody.replaceChildren(...rows.flatMap(([a, b]) => [h('dt', {}, a), h('dd', {}, b)]));
  }

  showKeys(on: boolean) { this.d.keys.classList.toggle('off', !on || this.walking); }
  fps(text: string) { this.d.fps.textContent = text; }
  toast(text: string, ms = 1600) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('on'), ms);
  }
  fade(on: boolean) { this.fadeEl.classList.toggle('on', on); }

  // ───────── 暂停 ─────────
  private buildPause() {
    const { on } = this;
    if (PHONE) {
      this.set = new PhoneSet({ resume: on.resume, reset: on.reset, quitJob: on.quitJob, restart: on.restart, garage: on.garage, trial: () => on.trial(true), lang: on.lang, sound: on.sound, settings: () => { on.settings(); show(this.d.fps, settings.fps); }, pads: () => this.pads?.dress(), shown: () => undefined });
      this.pause = this.set.sheet; this.drop = this.set.drop; this.again = this.set.again;
      return;
    }
    const act = (name: string, fn: () => void, cls = '') => h('button', { class: cls, onclick: () => { on.sound(); fn(); } }, name);
    const range = (id: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void) => {
      const e = h('input', { type: 'range', id, min, max, step, value: get() });
      e.addEventListener('input', () => { set(Number(e.value)); saveSettings(); on.settings(); });
      return e;
    };
    const check = (id: string, get: () => boolean, set: (v: boolean) => void) => {
      const e = h('input', { type: 'checkbox', id, checked: get() });
      e.addEventListener('change', () => { set(e.checked); saveSettings(); on.settings(); });
      return e;
    };
    const q: [Quality, string][] = [['low', t('低')], ['medium', t('中')], ['high', t('高')]];
    const seg = (this.qualitySeg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': t('画质') }));
    for (const [k, name] of q) {
      seg.append(h('button', { role: 'radio', 'aria-checked': String(settings.quality === k), 'data-q': k, onclick: () => {
        settings.quality = k;
        settings.chosen = true;
        this.showQuality();
        saveSettings(); on.settings(); on.sound();
      } }, name));
    }
    const full = h('input', { type: 'checkbox', id: 's-full' });
    full.addEventListener('change', () => setFullscreen(full.checked));
    onFullscreen((on) => { full.checked = on; });
    const row = (id: string, name: string, ctl: HTMLElement, note?: string) => [h('label', { for: id }, name, note ? h('small', {}, note) : null), ctl];
    const keys = (list: Help) => { const e = h('dl'); for (const [k, what] of list) e.append(h('dt', {}, ...k.map(kbd)), h('dd', {}, t(what))); return e; };
    const pad = (text: string) => h('p', { class: 'pad' }, t(text));
    this.pause = h('div', { class: 'sheet', hidden: true, role: 'dialog', 'aria-label': t('暂停') }, h('div', { class: 'pause panel' },
      h('div', { class: 'acts' }, h('h2', {}, t('暂停')), act(t('继续'), on.resume, 'main'), act(t('回到路上'), on.reset), (this.drop = act(t('放弃委托'), on.quitJob)), (this.again = act(t('重新开始比赛'), on.restart)), act(t('换车、换地点'), on.garage), desktop ? act(t('退出游戏'), () => desktop!.quit()) : null),
      h('div', {}, h('h3', {}, t('设置')), h('div', { class: 'set' },
        h('span', {}, t('语言')), this.langButton(''),
        ...(PHONE ? [] : [h('span', {}, t('画质')), seg]),
        ...row('s-full', t('全屏'), full, t('F11 也可以')),
        ...row('s-auto', t('自动调节清晰度'), check('s-auto', () => settings.autoScale, (v) => { settings.autoScale = v; }), t('卡顿时降低分辨率，还不够就换低一档画质')),
        ...row('s-vol', t('音量'), range('s-vol', 0, 1, 0.05, () => settings.volume, (v) => { settings.volume = v; })),
        ...row('s-mouse', t('鼠标灵敏度'), range('s-mouse', 0.3, 2.5, 0.1, () => settings.mouse, (v) => { settings.mouse = v; })),
        ...row('s-inv', t('上下反转'), check('s-inv', () => settings.invertY, (v) => { settings.invertY = v; })),
        ...row('s-shake', t('镜头震动'), check('s-shake', () => settings.shake, (v) => { settings.shake = v; })),
        ...row('s-flow', t('时间和天气会变'), check('s-flow', () => settings.flow, (v) => { settings.flow = v; }), t('关掉就一直停在出发时的样子')),
        ...row('s-tone', t('琥珀色调'), check('s-tone', () => settings.amber, (v) => { settings.amber = v; }), t('像老式街头赛车片，偏暖、反差大')),
        ...row('s-live', t('新闻直播'), check('s-live', () => settings.live, (v) => { settings.live = v; }), t('2 星起有新闻直升机跟拍，按 N 放大')),
        ...row('s-voice', t('人声配音'), check('s-voice', () => settings.voice, (v) => { settings.voice = v; }), t('播音员、电台、警察和路人的说话声')),
        ...row('s-fps', t('显示帧率'), check('s-fps', () => settings.fps, (v) => { settings.fps = v; show(this.d.fps, v); })))),
      h('div', {}, h('h3', {}, t('开车')), keys(KEY_HELP), pad(PAD_HELP)),
      h('div', {}, h('h3', {}, t('步行')), keys(FOOT_HELP), pad(PAD_FOOT))));
  }

  private again!: HTMLElement;
  private qualitySeg?: HTMLElement;
  showQuality() { this.qualitySeg?.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.q === settings.quality))); }

  // ───────── 地图 ─────────
  private buildMap() {
    this.mapCanvas = h('canvas', { width: '1600', height: '1600', role: 'img', 'aria-label': t('全图') });
    const box = h('div', { class: 'map' }, this.mapCanvas);
    SPAWNS.forEach((s, i) => box.append(h('button', { class: 'pin', onclick: () => this.on.teleport(i) }, t(s.name))));
    box.append(this.givers);
    this.map = h('div', { class: 'sheet', hidden: true, role: 'dialog', 'aria-label': t('地图') }, h('div', { class: 'bigmap panel' }, h('header', {}, h('h2', {}, t('地图')), this.mapNote), PHONE ? h('div', { class: 'view' }, box) : box));
    if (PHONE) {
      // 地图可以拖着看，右边两个键放大缩小
      this.map.classList.add('pan');
      this.map.firstElementChild!.append(h('div', { class: 'tools' }, h('button', { 'aria-label': t('关闭'), onclick: () => this.on.closeMap() }, icon('close')), h('button', { 'aria-label': t('放大'), onclick: () => this.zoomMap(1.45) }, '+'), h('button', { 'aria-label': t('缩小'), onclick: () => this.zoomMap(1 / 1.45) }, '−')));
    }
    this.map.addEventListener('click', (e) => { if (e.target === this.map) this.on.closeMap(); });
    this.map.style.pointerEvents = 'auto';
  }
  private mapSize = 0;
  private redraw: () => void = () => undefined;
  /** 手机上的地图：换大小时，原来在中间的地方还在中间 */
  private zoomMap(by: number, at?: { x: number; z: number }) {
    const box = this.mapCanvas.parentElement!; const view = box.parentElement!;
    const least = Math.max(view.clientHeight, view.clientWidth * 0.62);
    const was = this.mapSize || least;
    const fx = at ? (at.x + WORLD_HALF) / (WORLD_HALF * 2) : (view.scrollLeft + view.clientWidth / 2) / was;
    const fy = at ? (at.z + WORLD_HALF) / (WORLD_HALF * 2) : (view.scrollTop + view.clientHeight / 2) / was;
    this.mapSize = Math.round(Math.min(least * 3.1, Math.max(least, was * by)));
    box.style.width = box.style.height = `${this.mapSize}px`;
    this.redraw();
    view.scrollTo(fx * this.mapSize - view.clientWidth / 2, fy * this.mapSize - view.clientHeight / 2);
  }
  private readonly mapNote = h('p');
  private readonly givers = h('div');
  openMap(me: { x: number; z: number; yaw: number }, intel: Intel | null, board: { x: number; z: number; name: string; trade: string; letter: string; title: string; pay: number }[] = []) {
    show(this.map, true);
    const locked = !!intel && !intel.free;
    this.map.classList.toggle('locked', locked);
    this.givers.replaceChildren(...board.map((b, i) => h('button', { class: 'pin giver', style: { left: pct(b.x), top: pct(b.z) }, onclick: () => this.on.track(i) }, h('b', {}, b.letter), h('span', {}, t(b.name), h('small', {}, `${t(b.title)} ${money(b.pay)}`)))));
    if (!locked && !PHONE) this.spread();
    if (intel?.jobs && board.length && !locked) intel = { ...intel, jobs: { ...intel.jobs, offers: [] } };
    this.mapNote.textContent = intel?.route ? t('比赛路线，按 M 关闭') : intel?.jobs?.goals.length || intel?.jobs?.zone ? t('委托进行中，不能传送，按 M 关闭') : locked ? t('被追捕时不能传送，按 M 关闭') : t('点红色地名直接过去，点黄牌给你带路，按 M 关闭');
    if (PHONE) {
      const free = !locked;
      this.redraw = () => { if (free) this.spread(); drawBigMap(this.mapCanvas, this.base, me, true, intel); };
      const view = this.mapCanvas.parentElement!.parentElement!;
      this.mapSize = Math.max(view.clientHeight * 1.7, view.clientWidth * 0.95);
      this.zoomMap(1, me);
      return;
    }
    drawBigMap(this.mapCanvas, this.base, me, true, intel);
  }

  /** 委托人的牌子往空的一边展开，不压住红色地名 */
  private spread() {
    // 换算成界面坐标：手机上整个界面缩放过、转过
    const rect = (e: Element) => { const r = e.getBoundingClientRect(); const [a, b] = toUi(r.left, r.top); const [c, q] = toUi(r.right, r.bottom); return { left: Math.min(a, c), right: Math.max(a, c), top: Math.min(b, q), bottom: Math.max(b, q), width: Math.abs(c - a), height: Math.abs(q - b) }; };
    const taken: { left: number; right: number; top: number; bottom: number }[] = [...this.map.querySelectorAll('.pin:not(.giver)')].map(rect);
    const m = rect(this.mapCanvas);
    for (const [s, x, z, px] of LABELS) { const cx = m.left + toMap(x) / SIZE * m.width; const cy = m.top + toMap(z) / SIZE * m.height; const w = t(s).length * px * 0.3; taken.push({ left: cx - w, right: cx + w, top: cy - 9, bottom: cy + 9 }); }
    for (const pin of this.givers.children) {
      let best = ''; let least = Infinity;
      for (const side of ['', 'west', 'north', 'south', 'north west', 'south west']) {
        pin.className = `pin giver ${side}`;
        const a = rect(pin);
        const over = taken.reduce((n, b) => n + Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left) + 4) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) + 4), 0);
        if (over < least) { least = over; best = side; }
      }
      pin.className = `pin giver ${best}`;
      taken.push(rect(pin));
    }
  }

  screen(s: 'garage' | 'drive' | 'pause' | 'map' | 'busted' | 'result') {
    show(this.garage, s === 'garage');
    if (s === 'garage') this.tune.cash();
    show(this.hud, s !== 'garage');
    if (s === 'pause') this.set?.mode(false);
    show(this.pause, s === 'pause');
    this.pads?.letGo(); this.pads?.open(false);
    // 手机上小窗和菜单挤在一起，先收起来
    this.tv.box.classList.toggle('off', PHONE && (s === 'pause' || s === 'map'));
    show(this.map, s === 'map');
    show(this.over, s === 'busted');
    const racing = !this.race.hud.hidden;
    show(this.again, racing);
    this.hud.classList.toggle('racing', racing);
    if (s !== 'result') this.race.closeResults();
    this.hud.classList.toggle('dim', s === 'busted' || s === 'result');
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (s === 'garage') this.lastStreet = '';
  }
}
