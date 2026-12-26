import { desktop, onFullscreen, setFullscreen } from '../core/screen';
import { saveSettings, settings, type Quality } from '../core/settings';
import { VEHICLES, type VehicleSpec } from '../vehicle/specs';
import { SKY_KINDS, TIMES, WEATHER } from '../world/climate';
import { SPAWNS, WORLD_HALF } from '../world/layout';
import { css, h, show } from './dom';
import { drawBigMap, type Intel, MiniMap } from './map';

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
  teleport(i: number): void;
  settings(): void;
  /** 出发的时刻或天气换了 */
  climate(): void;
  sound(high?: boolean): void;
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
const clock = (t: number) => `${Math.floor(t / 60)} 分 ${String(Math.floor(t % 60)).padStart(2, '0')} 秒`;
const START_HINT = ['自由驾驶，不惹事就没人管', '两辆巡逻车跟着你', '三辆巡逻车，前方有检查站', '追击车加入，路上有地刺', '特警封路，会主动撞你', '全城封锁，装甲车出动'];
export interface ChaseStats { time: number; top: number; distance: number; wrecked: number; downed: number }
export type Pursued = 'clean' | 'chase' | 'search';

type Help = [string[], string][];
const KEY_HELP: Help = [
  [['W', 'S'], '油门 / 刹车、倒车'], [['A', 'D'], '转向'], [['空格'], '手刹甩尾'], [['F'], '下车'], [['V'], '切换视角'], [['C'], '看后面'], [['R'], '回到路上、修车'], [['M'], '地图'], [['H'], '喇叭、警笛'], [['N'], '新闻直播：小窗、全屏、关'], [['L'], '车灯（夜里关灯不容易被发现）'],
];
const FOOT_HELP: Help = [
  [['W', 'A', 'S', 'D'], '走动'], [['Shift'], '冲刺'], [['F'], '上车、抢车'], [['右键'], '瞄准'], [['左键'], '开火'], [['Q'], '贴住掩体'], [['C'], '蹲下'], [['空格'], '跳、翻越'], [['R'], '换弹'], [['滚轮'], '换枪'], [['E'], '推开'], [['V'], '换肩、拉远'],
];
const PAD_HELP = '开车：RT 油门，LT 刹车，左摇杆转向，A 手刹，Y 下车，B 视角，X 回到路上，方向键下切换直播。';
const PAD_FOOT = '步行：LT 瞄准，RT 开火，按下左摇杆冲刺，A 跳，B 蹲，X 换弹，Y 上车，LB 掩体，RB 换枪，方向键上推开。';
const kbd = (k: string) => h('kbd', {}, k);
const pct = (v: number) => `${((v + WORLD_HALF) / (WORLD_HALF * 2)) * 100}%`;

export class Ui {
  private readonly root = document.getElementById('ui')!;
  private readonly loading: HTMLElement;
  private readonly bar = h('i');
  private readonly label = h('p', { role: 'status' }, '准备中');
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
    kind: h('div', { class: 'kind' }), name: h('h1'), blurb: h('p', { class: 'blurb' }), bars: [h('i'), h('i'), h('i'), h('i')], swatches: h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': '车身颜色' }),
    tabs: [] as HTMLElement[], pins: [] as HTMLElement[], places: [] as HTMLElement[], hint: h('p', { class: 'hint' }), stars: [] as HTMLElement[], starHint: h('span', { class: 'note' }), go: h('button', { class: 'go' }),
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
    footKeys: h('div', { class: 'keys off' }), arrestText: h('b'),
  };
  // 新闻直播
  private readonly tv = {
    box: h('section', { class: 'live', hidden: true, 'aria-label': '澜江新闻直播' }), time: h('span', { class: 'clock' }), key: h('span', { class: 'swap' }),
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

  constructor(private readonly on: UiEvents) {
    this.loading = h('div', { class: 'loading' }, h('div', { class: 'logo' }, 'RUN'), h('div', { class: 'bar' }, this.bar), this.label);
    this.root.append(this.loading, this.fadeEl);
  }

  progress(p: number, label: string) { this.bar.style.width = `${Math.round(p * 100)}%`; this.label.textContent = label; }
  fail(message: string) { this.label.className = 'fail'; this.label.textContent = message; }

  ready(base: HTMLCanvasElement) {
    this.base = base;
    this.buildGarage();
    this.buildHud();
    this.buildPause();
    this.buildMap();
    this.buildOver();
    this.root.append(this.garage, this.hud, this.pause, this.map, this.over, this.toastEl, this.fadeEl, this.loading);
    this.loading.classList.add('done');
    setTimeout(() => this.loading.remove(), 600);
  }

  // ───────── 选车 ─────────
  private buildGarage() {
    const { el, on } = this;
    const thumb = h('canvas', { width: '524', height: '524', role: 'img', 'aria-label': '全图' });
    drawBigMap(thumb, this.base, null, false);
    const map = h('div', { class: 'map' }, thumb);
    const list = h('ul', { role: 'radiogroup', 'aria-label': '出发地点' });
    SPAWNS.forEach((s, i) => {
      const pin = h('button', { class: 'pin', title: s.name, 'aria-label': s.name, role: 'radio', onclick: () => on.spawn(i) });
      el.pins.push(pin);
      map.append(pin);
      const b = h('button', { role: 'radio', onclick: () => on.spawn(i) }, s.name);
      el.places.push(b);
      list.append(h('li', {}, b));
    });
    const tabs = h('div', { class: 'tabs', role: 'radiogroup', 'aria-label': '选择载具' });
    VEHICLES.forEach((v, i) => {
      const b = h('button', { role: 'radio', onclick: () => on.vehicle(i) }, h('b', {}, v.name), h('span', {}, v.kind));
      el.tabs.push(b);
      tabs.append(b);
    });
    el.go.append('开车', kbd('Enter'));
    el.go.addEventListener('click', () => on.start());
    const names = ['极速', '加速', '操控', '耐撞'];
    const stats = h('dl', { class: 'stats' });
    names.forEach((n, i) => stats.append(h('dt', {}, n), h('dd', {}, el.bars[i])));
    const touch = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
    const pickOne = <T,>(label: string, list: readonly (readonly [T, string])[], get: () => T, set: (v: T) => void) => {
      const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label });
      for (const [v, t] of list) seg.append(h('button', { role: 'radio', 'aria-checked': String(get() === v), onclick: (e: Event) => {
        set(v); saveSettings();
        seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b === e.currentTarget)));
        on.sound(); on.climate();
      } }, t));
      return h('div', { class: 'when' }, h('b', {}, label), seg);
    };
    this.garage = h('div', { class: 'garage' },
      h('div', { class: 'brand' }, 'RUN'),
      desktop && h('button', { class: 'quit', onclick: () => desktop!.quit() }, '退出游戏'),
      touch && h('div', { class: 'touch' }, '目前需要键盘或手柄，手机触屏还不能开车'),
      h('section', { class: 'car' }, el.kind, el.name, el.blurb, stats, el.swatches),
      h('section', { class: 'place' }, h('h2', {}, '从哪里出发'), map, list, el.hint,
        pickOne('时间', TIMES.map((t, i) => [i, t.name] as const), () => settings.time, (v) => { settings.time = v; }),
        pickOne('天气', SKY_KINDS.map((k) => [k as string, WEATHER[k].name] as const), () => settings.sky, (v) => { settings.sky = v; })),
      h('div', { class: 'dock' }, tabs, this.starPicker(), el.go),
    );
  }
  private starPicker() {
    const { el, on } = this;
    const row = h('div', { class: 'row', role: 'radiogroup', 'aria-label': '开局星级' });
    for (let i = 1; i <= 5; i++) {
      const b = h('button', { role: 'radio', 'aria-label': `${i} 星`, onclick: () => on.stars(b.getAttribute('aria-checked') === 'true' ? 0 : i) });
      b.append(star());
      el.stars.push(b);
      row.append(b);
    }
    return h('div', { class: 'heat' }, h('b', {}, '开局星级'), row, el.starHint);
  }
  showStars(n: number) {
    this.el.stars.forEach((e, i) => { e.classList.toggle('on', i < n); e.setAttribute('aria-checked', String(i + 1 === n)); });
    this.el.starHint.textContent = START_HINT[n];
  }
  /** 地点图钉的位置由游戏给出（取自路网） */
  setSpawnPoints(points: { x: number; z: number }[]) {
    points.forEach((p, i) => { this.el.pins[i].style.left = pct(p.x); this.el.pins[i].style.top = pct(p.z); });
    this.map.querySelectorAll<HTMLElement>('.pin').forEach((e, i) => { e.style.left = pct(points[i].x); e.style.top = pct(points[i].z); });
  }
  showVehicle(spec: VehicleSpec, index: number, color: number) {
    const { el } = this;
    el.kind.textContent = spec.kind;
    el.name.textContent = spec.name;
    el.blurb.textContent = spec.blurb;
    const r = spec.rating;
    [r.speed, r.accel, r.handling, r.tough].forEach((v, i) => { el.bars[i].style.width = `${v * 100}%`; });
    el.tabs.forEach((t, i) => t.setAttribute('aria-checked', String(i === index)));
    el.swatches.replaceChildren(...spec.colors.map((c, i) => h('button', { role: 'radio', 'aria-label': `颜色 ${i + 1}`, 'aria-checked': String(i === color), style: { '--c': css(c) }, onclick: () => this.on.color(i) })));
  }
  showSpawn(i: number) {
    [this.el.pins, this.el.places].forEach((l) => l.forEach((e, k) => e.setAttribute('aria-checked', String(k === i))));
    this.el.hint.textContent = SPAWNS[i].hint;
  }

  // ───────── 行车 ─────────
  private buildHud() {
    const { d } = this;
    this.mini = new MiniMap(this.base);
    d.rpmBox.append(d.rpm);
    for (const [k, t] of KEY_HELP.slice(0, 8)) d.keys.append(h('div', {}, ...k.map(kbd)), h('div', {}, t));
    for (const [k, t] of FOOT_HELP.slice(0, 10)) d.footKeys.append(h('div', {}, ...k.map(kbd)), h('div', {}, t));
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
    d.dash.append(d.tires, d.speed, h('div', { class: 'row' }, d.rpmBox, d.gear, h('span', { class: 'unit' }, 'km/h')));
    for (const c of ['fl', 'fr', 'rl', 'rr']) d.tires.append(h('i', { class: c }));
    d.tires.append(h('b', {}, d.body), d.bodyText);
    this.hud = h('div', { class: 'hud', hidden: true },
      d.radar,
      d.street, d.wanted, d.radio, d.alert, d.arrest, d.banner,
      d.dash, d.gun, d.cross, d.mark, d.prompt, d.keys, d.footKeys, d.fps);
    const { tv } = this;
    tv.lower.append(tv.head, tv.sub);
    tv.crawl.append(tv.run);
    tv.box.append(h('header', {}, h('b', {}, '澜江新闻'), h('em', {}, '直播'), tv.time, tv.key), h('div', { class: 'screen' }), tv.lower, tv.crawl);
    this.hud.prepend(d.pain, d.wedge, tv.box);
    this.layout();
    show(d.fps, settings.fps);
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
    d.road.textContent = road;
    d.area.textContent = area;
    d.clock.textContent = clock;
    if (road && road !== this.lastStreet) {
      this.lastStreet = road;
      d.street.replaceChildren(road, h('small', {}, area));
      d.street.classList.add('on');
      clearTimeout(this.streetTimer);
      this.streetTimer = window.setTimeout(() => d.street.classList.remove('on'), 3200);
    }
  }
  // ───────── 新闻直播 ─────────
  /** 按窗口大小定好小窗位置；画面由画布绘制，这里只有边框和字幕 */
  layout() {
    const w = Math.round(Math.max(200, Math.min(352, innerWidth * 0.26)));
    this.liveBox = { x: 28, y: 28 + 32, w, h: Math.round((w * 9) / 16) };
    this.tv.box.style.setProperty('--w', `${w}px`);
    this.tv.box.style.setProperty('--h', `${this.liveBox.h}px`);
  }
  live(mode: 'pip' | 'full' | null) {
    const { tv } = this;
    show(tv.box, !!mode);
    tv.box.classList.toggle('full', mode === 'full');
    this.hud?.classList.toggle('airing', !!mode);
    this.hud?.classList.toggle('onair', mode === 'full');
    tv.key.replaceChildren(kbd('N'), mode === 'full' ? '关掉' : '全屏');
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
    this.tv.run.replaceChildren(...[...items, ...items].map((t) => h('span', {}, t)));
  }
  private tick = -1;
  liveClock(t: number) {
    const s = Math.floor(t);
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
    d.state.textContent = state === 'search' ? (!known ? '警察认不出你现在的样子' : inside ? '警察在找你，离开红圈更快脱身' : '已出搜索圈，别被看见') : above ? '直升机盯着你，躲到桥下或树荫里' : '警察盯上你了';
    show(d.hideBox, state === 'search');
  }
  starPop() { const { wanted } = this.d; wanted.classList.remove('pop'); void wanted.offsetWidth; wanted.classList.add('pop'); }
  arrest(v: number) { if (this.d.arrest.classList.contains('fix')) return; show(this.d.arrest, v > 0.04); this.d.arrestText.textContent = this.walking ? '被抓住了，按 E 推开' : '被围住了，快冲出去'; this.d.arrestBar.style.transform = `scaleX(${v.toFixed(3)})`; }
  /** 车况：耐久、哪个轮胎爆了、是否着火 */
  condition(flat: boolean[], hp = 100, fire = false) {
    const { tires, body, bodyText } = this.d;
    const burst = flat.some(Boolean);
    show(tires, burst || hp < 99 || fire);
    flat.forEach((f, i) => tires.children[i].classList.toggle('flat', f));
    body.style.transform = `scaleY(${(Math.max(0, hp) / 100).toFixed(2)})`;
    tires.classList.toggle('bad', hp < 30);
    tires.classList.toggle('fire', fire);
    bodyText.textContent = fire ? '着火' : burst ? '爆胎' : `${Math.ceil(hp)}%`;
  }
  /** 快修点的进度 */
  fixing(v: number) {
    const { arrest } = this.d;
    if (v <= 0) { if (arrest.classList.contains('fix')) { arrest.classList.remove('fix'); show(arrest, false); } return; }
    arrest.classList.add('fix');
    show(arrest, true);
    this.d.arrestText.textContent = '正在修车、换漆';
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
  hush() { for (const e of [this.d.radio, this.d.alert, this.d.banner, this.toastEl]) e.classList.remove('on'); this.arrest(0); this.condition([false, false, false, false]); this.fixing(0); this.prompt(null); this.stealth(null, ''); this.aim(false, 0, false); this.d.pain.classList.remove('on', 'low'); this.d.wedge.classList.remove('on'); }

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
    d.gunName.textContent = reloading ? '换弹中' : name;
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
  prompt(key: string | null, text = '') {
    const k = key ? key + text : '';
    if (k === this.promptKey) return;
    this.promptKey = k;
    show(this.d.prompt, !!key);
    if (key) this.d.prompt.replaceChildren(kbd(key), text);
  }
  /** 潜行：notice 为警察的起疑程度，null 表示不需要显示 */
  stealth(notice: number | null, how: string) {
    const { d } = this;
    if (notice !== null) d.eyeBar.style.transform = `scaleX(${notice.toFixed(3)})`;
    const text = notice === null ? '' : notice > 0.12 ? '有警察起疑，快躲开' : how;
    if (text === this.eyeKey) return;
    this.eyeKey = text;
    show(d.eye, !!text);
    d.eye.classList.toggle('hot', (notice ?? 0) > 0.12);
    d.eyeText.textContent = text;
  }
  static summary(s: ChaseStats) { return `逃了 ${clock(s.time)}，${(s.distance / 1000).toFixed(1)} 公里，最高 ${s.top} 星`; }
  private buildOver() {
    const { on } = this;
    this.over = h('div', { class: 'sheet over', hidden: true, role: 'dialog', 'aria-label': '这一局结束' }, h('div', { class: 'result' },
      this.overTitle, this.overBody,
      h('div', { class: 'acts' }, h('button', { class: 'main', onclick: () => on.retry() }, '再来一次', kbd('Enter')), h('button', { onclick: () => on.garage() }, '换车、换地点'))));
  }
  busted(s: ChaseStats, caught = true) {
    this.overTitle.textContent = caught ? '被捕' : '倒下了';
    const rows: [string, string][] = [['逃了多久', clock(s.time)], ['跑了多远', `${(s.distance / 1000).toFixed(1)} 公里`], ['最高星级', `${s.top} 星`], ['报废警车', `${s.wrecked} 辆`], ['放倒警察', `${s.downed} 人`]];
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
    const act = (t: string, fn: () => void, cls = '') => h('button', { class: cls, onclick: () => { on.sound(); fn(); } }, t);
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
    const q: [Quality, string][] = [['low', '低'], ['medium', '中'], ['high', '高']];
    const seg = (this.qualitySeg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '画质' }));
    for (const [k, t] of q) {
      seg.append(h('button', { role: 'radio', 'aria-checked': String(settings.quality === k), 'data-q': k, onclick: () => {
        settings.quality = k;
        settings.chosen = true;
        this.showQuality();
        saveSettings(); on.settings(); on.sound();
      } }, t));
    }
    const full = h('input', { type: 'checkbox', id: 's-full' });
    full.addEventListener('change', () => setFullscreen(full.checked));
    onFullscreen((on) => { full.checked = on; });
    const row = (id: string, t: string, ctl: HTMLElement, note?: string) => [h('label', { for: id }, t, note ? h('small', {}, note) : null), ctl];
    const keys = (list: Help) => { const e = h('dl'); for (const [k, t] of list) e.append(h('dt', {}, ...k.map(kbd)), h('dd', {}, t)); return e; };
    const pad = (t: string) => h('p', { class: 'pad' }, t);
    this.pause = h('div', { class: 'sheet', hidden: true, role: 'dialog', 'aria-label': '暂停' }, h('div', { class: 'pause panel' },
      h('div', { class: 'acts' }, h('h2', {}, '暂停'), act('继续', on.resume, 'main'), act('回到路上', on.reset), act('换车、换地点', on.garage), desktop ? act('退出游戏', () => desktop!.quit()) : null),
      h('div', {}, h('h3', {}, '设置'), h('div', { class: 'set' },
        h('span', {}, '画质'), seg,
        ...row('s-full', '全屏', full, 'F11 也可以'),
        ...row('s-auto', '自动调节清晰度', check('s-auto', () => settings.autoScale, (v) => { settings.autoScale = v; }), '卡顿时降低分辨率，还不够就换低一档画质'),
        ...row('s-vol', '音量', range('s-vol', 0, 1, 0.05, () => settings.volume, (v) => { settings.volume = v; })),
        ...row('s-mouse', '鼠标灵敏度', range('s-mouse', 0.3, 2.5, 0.1, () => settings.mouse, (v) => { settings.mouse = v; })),
        ...row('s-inv', '上下反转', check('s-inv', () => settings.invertY, (v) => { settings.invertY = v; })),
        ...row('s-shake', '镜头震动', check('s-shake', () => settings.shake, (v) => { settings.shake = v; })),
        ...row('s-flow', '时间和天气会变', check('s-flow', () => settings.flow, (v) => { settings.flow = v; }), '关掉就一直停在出发时的样子'),
        ...row('s-live', '新闻直播', check('s-live', () => settings.live, (v) => { settings.live = v; }), '2 星起有新闻直升机跟拍，按 N 放大'),
        ...row('s-voice', '人声配音', check('s-voice', () => settings.voice, (v) => { settings.voice = v; }), '播音员、电台、警察和路人的说话声'),
        ...row('s-fps', '显示帧率', check('s-fps', () => settings.fps, (v) => { settings.fps = v; show(this.d.fps, v); })))),
      h('div', {}, h('h3', {}, '开车'), keys(KEY_HELP), pad(PAD_HELP)),
      h('div', {}, h('h3', {}, '步行'), keys(FOOT_HELP), pad(PAD_FOOT))));
  }

  private qualitySeg!: HTMLElement;
  showQuality() { this.qualitySeg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.q === settings.quality))); }

  // ───────── 地图 ─────────
  private buildMap() {
    this.mapCanvas = h('canvas', { width: '1600', height: '1600', role: 'img', 'aria-label': '全图' });
    const box = h('div', { class: 'map' }, this.mapCanvas);
    SPAWNS.forEach((s, i) => box.append(h('button', { class: 'pin', onclick: () => this.on.teleport(i) }, s.name)));
    this.map = h('div', { class: 'sheet', hidden: true, role: 'dialog', 'aria-label': '地图' }, h('div', { class: 'bigmap panel' }, h('header', {}, h('h2', {}, '地图'), this.mapNote), box));
    this.map.addEventListener('click', (e) => { if (e.target === this.map) this.on.closeMap(); });
    this.map.style.pointerEvents = 'auto';
  }
  private readonly mapNote = h('p');
  openMap(me: { x: number; z: number; yaw: number }, intel: Intel | null) {
    show(this.map, true);
    this.map.classList.toggle('locked', !!intel);
    this.mapNote.textContent = intel ? '被追捕时不能传送，按 M 关闭' : '点红色地名直接过去，按 M 关闭';
    drawBigMap(this.mapCanvas, this.base, me, true, intel);
  }

  screen(s: 'garage' | 'drive' | 'pause' | 'map' | 'busted') {
    show(this.garage, s === 'garage');
    show(this.hud, s !== 'garage');
    show(this.pause, s === 'pause');
    show(this.map, s === 'map');
    show(this.over, s === 'busted');
    this.hud.classList.toggle('dim', s === 'busted');
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (s === 'garage') this.lastStreet = '';
  }
}
