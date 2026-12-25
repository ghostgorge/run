import { saveSettings, settings, type Quality } from '../core/settings';
import { VEHICLES, type VehicleSpec } from '../vehicle/specs';
import { SPAWNS, WORLD_HALF } from '../world/layout';
import { css, h, show } from './dom';
import { drawBigMap, MiniMap } from './map';

export interface UiEvents {
  vehicle(i: number): void;
  color(i: number): void;
  spawn(i: number): void;
  start(): void;
  resume(): void;
  garage(): void;
  reset(): void;
  closeMap(): void;
  teleport(i: number): void;
  settings(): void;
  sound(high?: boolean): void;
}

const KEY_HELP: [string[], string][] = [
  [['W', 'S'], '油门 / 刹车、倒车'], [['A', 'D'], '转向'], [['空格'], '手刹甩尾'], [['V'], '切换视角'], [['C'], '看后面'], [['R'], '回到路上'], [['M'], '地图'], [['H'], '喇叭'], [['L'], '车灯'], [['鼠标'], '环顾四周'], [['Esc'], '暂停'],
];
const PAD_HELP = '手柄：RT 油门，LT 刹车，左摇杆转向，A 手刹，Y 视角，X 回到路上。';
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
    tabs: [] as HTMLElement[], pins: [] as HTMLElement[], places: [] as HTMLElement[], hint: h('p', { class: 'hint' }), go: h('button', { class: 'go' }),
  };
  // 行车
  private readonly d = {
    speed: h('div', { class: 'speed' }, '0'), gear: h('span', { class: 'gear' }, 'N'), rpm: h('i'), rpmBox: h('div', { class: 'rpm' }), road: h('b'), area: h('span'), street: h('div', { class: 'street' }), keys: h('div', { class: 'keys' }), fps: h('div', { class: 'fps' }),
  };
  private lastStreet = '';
  private streetTimer = 0;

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
    this.root.append(this.garage, this.hud, this.pause, this.map, this.toastEl, this.fadeEl, this.loading);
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
    this.garage = h('div', { class: 'garage' },
      h('div', { class: 'brand' }, 'RUN'),
      touch && h('div', { class: 'touch' }, '目前需要键盘或手柄，手机触屏还不能开车'),
      h('section', { class: 'car' }, el.kind, el.name, el.blurb, stats, el.swatches),
      h('section', { class: 'place' }, h('h2', {}, '从哪里出发'), map, list, el.hint),
      h('div', { class: 'dock' }, tabs, el.go),
    );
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
    for (const [k, t] of KEY_HELP.slice(0, 7)) d.keys.append(h('div', {}, ...k.map(kbd)), h('div', {}, t));
    this.hud = h('div', { class: 'hud', hidden: true },
      h('div', { class: 'radar' }, this.mini.canvas, h('div', { class: 'where' }, d.road, d.area)),
      d.street,
      h('div', { class: 'dash' }, d.speed, h('div', { class: 'row' }, d.rpmBox, d.gear, h('span', { class: 'unit' }, 'km/h'))),
      d.keys, d.fps);
    show(d.fps, settings.fps);
  }
  drive(kmh: number, gear: string, rpm: number) {
    const { d } = this;
    d.speed.textContent = String(Math.round(kmh));
    d.gear.textContent = gear;
    d.rpm.style.transform = `scaleX(${Math.min(1, rpm).toFixed(3)})`;
    d.rpmBox.classList.toggle('hot', rpm > 0.93);
  }
  where(road: string, area: string) {
    const { d } = this;
    d.road.textContent = road;
    d.area.textContent = area;
    if (road && road !== this.lastStreet) {
      this.lastStreet = road;
      d.street.replaceChildren(road, h('small', {}, area));
      d.street.classList.add('on');
      clearTimeout(this.streetTimer);
      this.streetTimer = window.setTimeout(() => d.street.classList.remove('on'), 3200);
    }
  }
  showKeys(on: boolean) { this.d.keys.classList.toggle('off', !on); }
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
    const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '画质' });
    for (const [k, t] of q) {
      seg.append(h('button', { role: 'radio', 'aria-checked': String(settings.quality === k), onclick: (e: Event) => {
        settings.quality = k;
        seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b === e.currentTarget)));
        saveSettings(); on.settings(); on.sound();
      } }, t));
    }
    const row = (id: string, t: string, ctl: HTMLElement, note?: string) => [h('label', { for: id }, t, note ? h('small', {}, note) : null), ctl];
    const keys = h('dl');
    for (const [k, t] of KEY_HELP) keys.append(h('dt', {}, ...k.map(kbd)), h('dd', {}, t));
    this.pause = h('div', { class: 'sheet', hidden: true, role: 'dialog', 'aria-label': '暂停' }, h('div', { class: 'pause panel' },
      h('div', { class: 'acts' }, h('h2', {}, '暂停'), act('继续', on.resume, 'main'), act('回到路上', on.reset), act('换车、换地点', on.garage)),
      h('div', {}, h('h3', {}, '设置'), h('div', { class: 'set' },
        h('span', {}, '画质'), seg,
        ...row('s-auto', '自动调节清晰度', check('s-auto', () => settings.autoScale, (v) => { settings.autoScale = v; }), '卡顿时降低分辨率保持流畅'),
        ...row('s-vol', '音量', range('s-vol', 0, 1, 0.05, () => settings.volume, (v) => { settings.volume = v; })),
        ...row('s-mouse', '鼠标灵敏度', range('s-mouse', 0.3, 2.5, 0.1, () => settings.mouse, (v) => { settings.mouse = v; })),
        ...row('s-inv', '上下反转', check('s-inv', () => settings.invertY, (v) => { settings.invertY = v; })),
        ...row('s-shake', '镜头震动', check('s-shake', () => settings.shake, (v) => { settings.shake = v; })),
        ...row('s-fps', '显示帧率', check('s-fps', () => settings.fps, (v) => { settings.fps = v; show(this.d.fps, v); })))),
      h('div', {}, h('h3', {}, '操作'), keys, h('p', { style: { color: 'var(--dim)', 'font-size': '13.5px', margin: '16px 0 0' } }, PAD_HELP))));
  }

  // ───────── 地图 ─────────
  private buildMap() {
    this.mapCanvas = h('canvas', { width: '1600', height: '1600', role: 'img', 'aria-label': '全图' });
    const box = h('div', { class: 'map' }, this.mapCanvas);
    SPAWNS.forEach((s, i) => box.append(h('button', { class: 'pin', onclick: () => this.on.teleport(i) }, s.name)));
    this.map = h('div', { class: 'sheet', hidden: true, role: 'dialog', 'aria-label': '地图' }, h('div', { class: 'bigmap panel' }, h('header', {}, h('h2', {}, '地图'), h('p', {}, '点红色地名直接过去，按 M 关闭')), box));
    this.map.addEventListener('click', (e) => { if (e.target === this.map) this.on.closeMap(); });
    this.map.style.pointerEvents = 'auto';
  }
  openMap(me: { x: number; z: number; yaw: number }) { show(this.map, true); drawBigMap(this.mapCanvas, this.base, me); }

  screen(s: 'garage' | 'drive' | 'pause' | 'map') {
    show(this.garage, s === 'garage');
    show(this.hud, s !== 'garage');
    show(this.pause, s === 'pause');
    show(this.map, s === 'map');
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (s === 'garage') this.lastStreet = '';
  }
}
