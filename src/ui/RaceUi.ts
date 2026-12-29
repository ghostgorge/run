import { settings } from '../core/settings';
import { t } from '../core/lang';
import { TOY } from '../core/device';
import { addFriend, cleanName, dropFriend, encode, friends, type Ghost, mine } from '../race/ghost';
import type { Entry } from '../race/Racer';
import { EIGHT } from '../race/rivals';
import { keep, money, save, standing, unlocked } from '../race/store';
import { trackOf, TRACKS } from '../race/tracks';
import { specOf } from '../vehicle/specs';
import { VARIANTS } from '../vehicle/variants';
import { css, h, show } from './dom';
import { drawRoute, type Route } from './map';

export interface RaceEventsUi {
  /** 选了赛道或榜上的车手 */
  track(id: string): void;
  foe(id: string | null): void;
  /** 影子赛：和谁比 */
  ghost(o: Opponent): void;
  toast(text: string): void;
  begin(): void;
  cancel(): void;
  again(): void;
  garage(): void;
  sound(high?: boolean): void;
}
export interface Line { place: number; name: string; me: boolean; gap: string; burn: boolean }
export interface Result { place: number; name: string; car: string; me: boolean; time: string }

/** 影子赛的对手：自己的最好成绩，或朋友发来的影子 */
export type Opponent = 'mine' | Ghost;
/** 名次：中文“第 3 名”，英文“3rd place” */
export const nth = (n: number) => (settings.lang === 'en' ? `${n}${['', 'st', 'nd', 'rd'][n] ?? 'th'}` : String(n));
/** 先归到毫秒再取一位小数，同一个成绩在哪里显示都一样 */
export const lapTime = (s: number) => { const n = Math.round(Math.round(s * 1000) / 100); return `${Math.floor(n / 600)}:${((n % 600) / 10).toFixed(1).padStart(4, '0')}`; };
/** 分差：带正负号，两位小数 */
export const exact = (d: number) => `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}`;

/** 赛车模式的界面：选赛道、匹配、比赛中的名次与氮气、成绩单 */
export class RaceUi {
  /** 选车画面右侧的面板 */
  readonly panel: HTMLElement;
  /** 选车画面底部、开局星级的位置 */
  readonly side: HTMLElement;
  readonly match = h('div', { class: 'sheet match', hidden: true, role: 'dialog' });
  readonly sheet = h('div', { class: 'sheet over race-over', hidden: true, role: 'dialog' });
  /** 比赛中 */
  readonly hud = h('div', { class: 'race', hidden: true });
  readonly nitro = h('div', { class: 'n2o', hidden: true });
  readonly tags = h('div', { class: 'tags', hidden: true });
  readonly sign = h('div', { class: 'turn', hidden: true });
  readonly count = h('div', { class: 'count', hidden: true });
  private readonly canvas = h('canvas', { width: '524', height: '340', role: 'img' });
  private readonly list = h('ul', { role: 'radiogroup' });
  private readonly hint = h('p', { class: 'hint' });
  private readonly rating = h('span', { class: 'note' });
  private readonly tabs: HTMLElement[];
  private readonly place = h('b'); private readonly of = h('span'); private readonly lap = h('div'); private readonly clock = h('div', { class: 'clock' }); private readonly rows = h('ol');
  private readonly bar = h('i');
  private tab = 0;
  private get eight() { return this.tab === 1; }
  private get solo() { return this.tab === 2; }
  private versusId = 'mine';
  onGo: (label: string) => void = () => undefined;
  get goLabel() { return this.solo ? t('出发') : t('匹配'); }
  private readonly ghosts = h('div', { class: 'ghosts', hidden: true });
  private readonly police: HTMLElement;
  private readonly purse = h('span', { class: 'note' });
  private foe: string | null = null;
  private readonly tagEls: HTMLElement[] = [];
  private routeOf: (id: string) => Route = () => ({ x: [], z: [], closed: false, length: 0 });

  constructor(private readonly base: HTMLCanvasElement, private readonly on: RaceEventsUi, extras: (Node | null)[]) {
    this.tabs = [t('匹配赛'), t('八人榜'), t('影子赛')].map((name, i) => h('button', { role: 'radio', onclick: () => { this.tab = i; on.sound(); this.pick(i === 1 ? this.next() : null, save.track); } }, name));
    this.panel = h('section', { class: 'place tracks', hidden: true }, h('div', { class: 'seg', role: 'radiogroup', 'aria-label': t('比赛类型') }, ...this.tabs), h('div', { class: 'map' }, this.canvas), this.list, this.hint, this.ghosts, ...extras.filter((e) => e !== null));
    const police = h('input', { type: 'checkbox', id: 'r-police', checked: save.police });
    police.addEventListener('change', () => { save.police = police.checked; keep(); on.sound(); });
    this.side = h('div', { class: 'heat score', hidden: true }, h('b', {}, t('车手积分')), this.rating, this.purse, (this.police = h('label', { for: 'r-police' }, police, t('警察会来抓人'))));
    this.hud.append(h('div', { class: 'pos' }, this.place, this.of), h('div', { class: 'info' }, this.lap, this.clock), this.rows);
    this.nitro.append(h('kbd', {}, 'Shift'), h('div', {}, this.bar), h('span', {}, t('氮气')));
  }
  bind(route: (id: string) => Route) { this.routeOf = route; }
  /** 榜上下一个该挑战的人 */
  private next() { for (let i = EIGHT.length - 1; i >= 0; i--) if (!save.beaten.includes(EIGHT[i].id)) return EIGHT[i].id; return EIGHT[0].id; }

  // ───────── 影子 ─────────
  private rival(track: string): Opponent { return friends(track)[Number(this.versusId.slice(1))] && this.versusId[0] === 'f' ? friends(track)[Number(this.versusId.slice(1))] : 'mine'; }
  private spirits(track: string) {
    const own = mine(track); const others = friends(track);
    const who = this.rival(track);
    const pick = h('select', { id: 'g-who' }, h('option', { value: 'mine' }, own ? t('自己的最好成绩 {0}', lapTime(own.time)) : t('还没有自己的影子，先跑一次')), ...others.map((g, i) => h('option', { value: `f${i}`, selected: who === g }, `${g.name || t('朋友的影子')}  ${lapTime(g.time)}  ${t(specOf(g.car).name)}`)));
    pick.addEventListener('change', () => { this.versusId = pick.value; this.on.ghost(this.rival(track)); this.on.sound(); this.refresh(); });
    const versus = [h('label', { for: 'g-who' }, t('和谁比')), h('div', {}, pick, who !== 'mine' && h('button', { title: t('删掉这个影子'), 'aria-label': t('删掉这个影子'), onclick: () => { dropFriend(who); this.versusId = 'mine'; this.pick(null, track); this.on.sound(); } }, '×'))];
    // Toy 平台要求玩家输入的文字都过审，所以那里只和自己的影子比，不放输入框
    if (TOY) { this.ghosts.replaceChildren(...versus); return; }
    const name = h('input', { type: 'text', id: 'g-name', maxlength: '12', placeholder: t('你的名字'), value: save.name, autocomplete: 'off', spellcheck: 'false' });
    name.addEventListener('change', () => { save.name = name.value = cleanName(name.value); keep(); });
    const code = h('input', { type: 'text', id: 'g-code', placeholder: t('把朋友的影子代码粘贴到这里'), autocomplete: 'off', spellcheck: 'false' });
    code.addEventListener('input', () => {
      if (code.value.length < 20) return;
      const g = addFriend(code.value);
      code.value = '';
      if (!g) { this.on.toast(t('这段代码不完整，请让朋友重新复制')); return; }
      this.on.toast(t('收到{0}的影子：{1} {2}', g.name || t('朋友'), t(trackOf(g.track).name), lapTime(g.time)));
      const i = friends(g.track).findIndex((q) => q.time === g.time && q.name === g.name);
      save.track = g.track;
      this.versusId = i < 0 ? 'mine' : `f${i}`;
      this.pick(null, g.track);
    });
    this.ghosts.replaceChildren(
      ...versus,
      h('label', { for: 'g-name' }, t('名字')), h('div', {}, name, h('button', { disabled: !own, onclick: () => { save.name = cleanName(name.value); keep(); if (own) this.copy({ ...own, name: save.name || own.name }); } }, t('复制我的影子'))),
      code);
  }
  /** 把影子代码放进剪贴板；放不进去就显示出来让人自己复制 */
  copy(g: Ghost) {
    const text = `RUN ${t('影子赛')} · ${t(trackOf(g.track).name)} ${lapTime(g.time)} · ${t(specOf(g.car).name)}\n${encode(g)}`;
    const manual = () => {
      const box = h('textarea', { readonly: true, rows: '7' }); box.value = text;
      const panel = h('div', { class: 'sheet copy', role: 'dialog', 'aria-label': t('复制影子代码') }, h('div', { class: 'lobby' }, h('p', {}, t('按 Ctrl+C 复制下面的代码，发给朋友')), box, h('div', { class: 'acts' }, h('button', { onclick: () => panel.remove() }, t('关闭')))));
      this.match.parentElement?.append(panel);
      box.focus(); box.select();
    };
    const said = () => this.on.toast(t('影子代码已复制，发给朋友粘贴就能比'));
    try { navigator.clipboard.writeText(text).then(said, manual); } catch { manual(); }
  }

  // ───────── 选赛道 ─────────
  pick(foe: string | null, track: string) {
    this.foe = foe;
    if (track !== save.track) this.versusId = 'mine';
    const boss = EIGHT.find((b) => b.id === foe) ?? null;
    if (!boss) { save.track = trackOf(track).id; keep(); }
    if (this.solo) this.on.ghost(this.rival(track)); else this.on.foe(foe);
    this.on.track(boss ? boss.track : track);
    this.refresh();
  }
  /** 键盘上下切换 */
  step(d: number) {
    if (this.eight) {
      const open = EIGHT.filter((_, i) => unlocked(i));
      const i = open.findIndex((b) => b.id === this.foe);
      this.pick(open[(i + d + open.length) % open.length].id, save.track);
    } else {
      const i = TRACKS.findIndex((q) => q.id === save.track);
      this.pick(null, TRACKS[(i + d + TRACKS.length) % TRACKS.length].id);
    }
    this.on.sound();
  }
  refresh() {
    const boss = EIGHT.find((b) => b.id === this.foe) ?? null;
    const track = trackOf(boss ? boss.track : save.track);
    this.tabs.forEach((b, i) => b.setAttribute('aria-checked', String(i === this.tab)));
    const r = this.routeOf(track.id);
    drawRoute(this.canvas, this.base, r);
    this.canvas.setAttribute('aria-label', t(track.name));
    const km = (id: string) => { const q = this.routeOf(id); const n = trackOf(id).laps || 1; return t('{0} 公里', ((q.length * n) / 1000).toFixed(1)); };
    const item = (on: boolean, off: boolean, fn: () => void, name: string, note: string) => h('li', {}, h('button', { role: 'radio', 'aria-checked': String(on), disabled: off, onclick: () => { fn(); this.on.sound(); } }, name, h('span', {}, note)));
    if (this.eight) {
      this.list.replaceChildren(...EIGHT.map((b, i) => {
        const open = unlocked(i);
        return item(b.id === this.foe, !open, () => this.pick(b.id, save.track), `${i + 1}  ${open ? t(b.name) : '———'}`, save.beaten.includes(b.id) ? t('赢过') : open ? t(trackOf(b.track).name) : t('未解锁'));
      }).reverse());
    } else this.list.replaceChildren(...TRACKS.map((q) => item(q.id === track.id, false, () => this.pick(null, q.id), t(q.name), this.solo ? (mine(q.id) ? lapTime(mine(q.id)!.time) : '—') : q.laps > 1 ? t('{0} 圈，{1}', q.laps, km(q.id)) : km(q.id))));
    const best = save.best[track.id];
    this.hint.replaceChildren(boss ? t('“{0}”', t(boss.line)) : t(track.hint), h('br'), boss ? t('赢了送“{0}”车漆', t(boss.paint)) : best ? t('最好成绩 {0}', lapTime(best.time)) : t('还没有成绩'));
    show(this.hint, !this.solo);
    this.panel.classList.toggle('solo', this.solo);
    this.onGo(this.goLabel);
    show(this.ghosts, this.solo);
    if (this.solo) this.spirits(track.id);
    show(this.police, !this.solo);
    this.purse.textContent = this.solo ? t('奖金 {0}，路上没有车和警察', money(save.cash)) : t('奖金 {0}', money(save.cash));
    const n = standing();
    this.rating.replaceChildren(h('b', {}, String(save.rating)), n > 8 ? t('未上榜') : t('八人榜第 {0}', n));
  }
  mode(on: boolean) { show(this.panel, on); show(this.side, on); if (on) this.refresh(); }

  // ───────── 匹配 ─────────
  /** 对手逐个到齐，凑满后发车 */
  matching(field: Entry[], mine: { name: string; car: string }, trackId: string, done: () => void) {
    const track = trackOf(trackId);
    const boss = field.length === 1 && field[0].boss ? EIGHT.find((b) => t(b.name) === field[0].name) : null;
    const slot = () => h('li', { class: 'wait' }, h('i'), h('b', {}, '…'), h('span'));
    const slots = field.map(slot);
    const me = h('li', { class: 'me' }, h('i'), h('b', {}, mine.name), h('span', {}, mine.car), h('em', {}, String(save.rating)));
    const note = h('p', { role: 'status' });
    const box = h('div', { class: 'lobby' }, h('h2', {}, t(track.name)), h('p', { class: 'sub' }, boss ? t('一对一') : t(track.hint)), h('ol', {}, me, ...slots), boss ? h('blockquote', {}, t('“{0}”', t(boss.line))) : null, note, h('div', { class: 'acts' }, h('button', { onclick: () => { clearTimeout(this.timer); this.on.cancel(); } }, t('取消'), h('kbd', {}, 'Esc'))));
    this.match.setAttribute('aria-label', t('匹配对手'));
    this.match.replaceChildren(box);
    show(this.match, true);
    let k = 0;
    const say = () => { note.textContent = k < field.length ? (boss ? t('正在联系对方') : t('正在找电脑车手，{0} / {1}', k + 1, field.length + 1)) : t('人齐了，准备发车'); };
    say();
    const next = () => {
      if (k < field.length) {
        const e = field[k];
        slots[k].className = 'in';
        slots[k].style.setProperty('--c', css(e.color));
        slots[k].replaceChildren(h('i'), h('b', {}, e.name), h('span', {}, t(VARIANTS[e.variant].name)), h('em', {}, String(e.rating)));
        k++;
        this.on.sound(k === field.length);
        say();
        this.timer = window.setTimeout(next, k === field.length ? 1100 : 260 + Math.random() * 520);
      } else { show(this.match, false); done(); }
    };
    this.timer = window.setTimeout(next, boss ? 1100 : 700);
  }
  private timer = 0;
  cancel() { clearTimeout(this.timer); show(this.match, false); }

  // ───────── 比赛中 ─────────
  racing(on: boolean, solo = false) {
    for (const e of [this.hud, this.nitro, this.tags]) show(e, on);
    this.hud.classList.toggle('solo', solo);
    this.place.className = '';
    if (!on) { show(this.sign, false); show(this.count, false); this.key = ''; }
  }
  private key = '';
  status(place: number, total: number, lap: string, time: number, lines: Line[]) {
    this.clock.textContent = lapTime(Math.max(0, time));
    const key = `${place}|${lap}|${lines.map((l) => l.name + l.gap + l.burn).join()}`;
    if (key === this.key) return;
    this.key = key;
    this.place.textContent = String(place);
    this.of.textContent = `/${total}`;
    this.lap.textContent = lap;
    this.rows.replaceChildren(...lines.map((l) => h('li', { class: l.me ? 'me' : l.burn ? 'burn' : '' }, h('i', {}, String(l.place)), h('b', {}, l.name), h('span', {}, l.gap))));
  }
  /** 影子赛：大字显示分差，绿快红慢 */
  versus(delta: number | null, lap: string, time: number, ghost: { name: string; time: string } | null) {
    this.clock.textContent = lapTime(Math.max(0, time));
    const text = delta === null ? '' : exact(delta);
    if (this.place.textContent !== text) { this.place.textContent = text; this.place.className = delta !== null && delta < 0 ? 'ahead' : 'behind'; }
    const key = `${lap}|${ghost?.name}|${ghost?.time}`;
    if (key === this.key) return;
    this.key = key;
    this.of.textContent = '';
    this.lap.textContent = lap;
    this.rows.replaceChildren(...(ghost ? [h('li', {}, h('i', {}, '◆'), h('b', {}, ghost.name), h('span', {}, ghost.time))] : []));
  }
  /** 追逐时：装了氮气才显示罐子 */
  boost(on: boolean) { show(this.nitro, on); }
  tank(v: number, on: boolean) {
    this.bar.style.transform = `scaleX(${v.toFixed(3)})`;
    this.nitro.classList.toggle('on', on);
    this.nitro.classList.toggle('low', v < 0.12);
  }
  /** 对手头顶的名牌 */
  tag(list: { x: number; y: number; name: string; place: number; k: number }[]) {
    while (this.tagEls.length < list.length) { const e = h('div', {}, h('i'), h('b')); this.tagEls.push(e); this.tags.append(e); }
    this.tagEls.forEach((e, i) => {
      const q = list[i];
      show(e, !!q);
      if (!q) return;
      e.style.transform = `translate(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px) translate(-50%, -100%)`;
      e.style.opacity = q.k.toFixed(2);
      const [a, b] = e.children;
      const no = q.place ? String(q.place) : '◆';
      if (a.textContent !== no) a.textContent = no;
      if (b.textContent !== q.name) b.textContent = q.name;
    });
  }
  /** 前方转弯：dir 正为左 */
  turn(dir: number, sweep: number, gap: number) {
    show(this.sign, dir !== 0);
    if (!dir) return;
    this.sign.classList.toggle('left', dir > 0);
    this.sign.classList.toggle('hair', sweep > 2);
    if (!this.sign.firstChild) this.sign.append(h('i'), h('b'));
    this.sign.lastElementChild!.textContent = `${Math.max(0, Math.round(gap / 10) * 10)} m`;
  }
  countdown(n: number) {
    const { count } = this;
    show(count, true);
    count.textContent = n ? String(n) : 'GO';
    count.classList.remove('hit');
    void count.offsetWidth;
    count.classList.add('hit');
    clearTimeout(this.countTimer);
    if (!n) this.countTimer = window.setTimeout(() => show(count, false), 1000);
  }
  private countTimer = 0;

  // ───────── 成绩单 ─────────
  results(title: string, note: string, rows: Result[], gain: number | null, extra: string, taped: Ghost | null = null) {
    const list = h('ol', { class: 'board' }, ...rows.map((r) => h('li', { class: r.me ? 'me' : '' }, h('i', {}, String(r.place)), h('b', {}, r.name), h('span', {}, r.car), h('em', {}, r.time))));
    this.sheet.setAttribute('aria-label', t('成绩'));
    this.sheet.replaceChildren(h('div', { class: 'result' }, h('h2', {}, title), h('p', { class: 'sub' }, note), list,
      h('p', { class: 'gain' }, gain === null ? '' : t('积分 {0}（{1}）', save.rating, (gain >= 0 ? '+' : '') + gain), extra ? h('b', {}, extra) : null),
      h('div', { class: 'acts' }, h('button', { class: 'main', onclick: () => this.on.again() }, t('再来一次'), h('kbd', {}, 'Enter')), !TOY && taped && h('button', { onclick: () => this.copy({ ...taped, name: save.name }) }, t('复制这次的影子')), h('button', { onclick: () => this.on.garage() }, t('换车、换赛道')))));
    show(this.sheet, true);
  }
  closeResults() { show(this.sheet, false); }
}
