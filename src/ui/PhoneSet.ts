import { t } from '../core/lang';
import { saveSettings, settings } from '../core/settings';
import { h, show } from './dom';
import { icon } from './icons';
import { QUICK, quickName } from './TouchUi';

export interface PhoneSetEvents {
  resume(): void; reset(): void; quitJob(): void; restart(): void; garage(): void; trial(): void; lang(): void; sound(high?: boolean): void;
  /** 改了画面、声音这些；按键的样子 */
  settings(): void; pads(): void; shown(): void;
}
type Bool = { [K in keyof typeof settings]: (typeof settings)[K] extends boolean ? K : never }[keyof typeof settings];

/** 手机上的暂停与设置：左边一列大按钮，右边分页，手指点得准，不用拖滑杆 */
export class PhoneSet {
  readonly sheet: HTMLElement;
  readonly drop: HTMLElement;
  readonly again: HTMLElement;
  private readonly title = h('h2');
  private readonly inGame: HTMLElement[];
  private readonly atHome: HTMLElement[];
  private readonly body = h('div', { class: 'rows' });
  private readonly tabs: HTMLElement[];
  private tab = 0;

  constructor(private readonly on: PhoneSetEvents) {
    const act = (name: string, fn: () => void, cls = '') => h('button', { class: cls, onclick: () => { on.sound(); fn(); } }, t(name));
    const back = act('回到路上', on.reset);
    const garage = act('换车、换地点', on.garage);
    this.drop = act('放弃委托', on.quitJob);
    this.again = act('重新开始比赛', on.restart);
    const trial = act('测流畅度，40 秒', () => { this.home(false); on.trial(); });
    this.inGame = [act('继续', on.resume, 'main'), back, garage];
    this.atHome = [act('完成', () => this.home(false), 'main'), trial];
    this.tabs = ['操作', '画面', '声音', '玩法'].map((name, i) => h('button', { role: 'tab', onclick: () => { this.tab = i; on.sound(); this.fill(); } }, t(name)));
    this.sheet = h('div', { class: 'sheet', hidden: true, role: 'dialog', 'aria-label': t('设置') }, h('div', { class: 'phone-set panel' },
      h('div', { class: 'acts' }, this.title, ...this.inGame, this.drop, this.again, ...this.atHome),
      h('div', { class: 'page' }, h('div', { class: 'seg', role: 'tablist' }, ...this.tabs), this.body)));
  }
  /** 从首页打开、关上 */
  home(on: boolean) { show(this.sheet, on); if (on) { this.mode(true); show(this.drop, false); show(this.again, false); } }
  /** 开车途中暂停时，左边的按钮不一样 */
  mode(home: boolean) {
    this.title.textContent = home ? t('设置') : t('暂停');
    for (const e of this.inGame) show(e, !home);
    for (const e of this.atHome) show(e, home);
    this.fill();
  }

  private readonly save = (pads = false) => { saveSettings(); this.on.sound(); if (pads) this.on.pads(); else this.on.settings(); this.fill(); };
  private row(name: string, ctl: HTMLElement, note = '', wide = false) { return h('div', { class: wide ? 'row wide' : 'row' }, h('span', {}, t(name), note ? h('small', {}, t(note)) : null), ctl); }
  private toggle(name: string, key: Bool, note = '', pads = false) {
    const e = h('button', { class: 'flip', role: 'switch', 'aria-checked': String(settings[key]), 'aria-label': t(name), onclick: () => { settings[key] = !settings[key]; this.save(pads); } }, h('i'));
    return this.row(name, e, note);
  }
  private pick<T extends string | number>(name: string, list: readonly (readonly [T, string])[], get: () => T, set: (v: T) => void, note = '', pads = false, wide = false) {
    return this.row(name, h('div', { class: 'seg', role: 'radiogroup', 'aria-label': t(name) }, ...list.map(([v, label]) => h('button', { role: 'radio', 'aria-checked': String(get() === v), onclick: () => { set(v); this.save(pads); } }, t(label)))), note, wide);
  }
  private step(name: string, min: number, max: number, by: number, get: () => number, set: (v: number) => void) {
    const go = (d: number) => () => { set(Math.round(Math.min(max, Math.max(min, get() + d * by)) * 100) / 100); this.save(); };
    return this.row(name, h('div', { class: 'step' }, h('button', { 'aria-label': t('减小'), onclick: go(-1) }, '−'), h('b', {}, `${Math.round(get() * 100)}%`), h('button', { 'aria-label': t('加大'), onclick: go(1) }, '+')));
  }

  private fill() {
    this.tabs.forEach((b, i) => b.setAttribute('aria-selected', String(i === this.tab)));
    const s = settings;
    const quick = QUICK.map((q) => [q, quickName(q)] as const);
    const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Language / 语言' }, ...([['zh', '中文'], ['en', 'English']] as const).map(([k, name]) => h('button', { role: 'radio', lang: k, 'aria-checked': String(s.lang === k), onclick: () => { if (s.lang !== k) this.on.lang(); } }, name)));
    const pages = [
      () => [
        this.pick('转向方式', [['slide', '滑动'], ['keys', '左右按键']], () => s.padSteer, (v) => { s.padSteer = v; }, '', true),
        this.toggle('自动踩油门', 'autoGas', '只管转向和刹车', true),
        this.pick('按键大小', [[0.88, '小'], [1, '中'], [1.14, '大']], () => s.padSize, (v) => { s.padSize = v; }, '', true),
        this.pick('按键深浅', [[0.3, '淡'], [0.5, '中'], [0.78, '深']], () => s.padAlpha, (v) => { s.padAlpha = v; }, '', true),
        this.pick('快捷键一', quick, () => s.quick1, (v) => { if (v === s.quick2) s.quick2 = s.quick1; s.quick1 = v; }, '', true, true),
        this.pick('快捷键二', quick, () => s.quick2, (v) => { if (v === s.quick1) s.quick1 = s.quick2; s.quick2 = v; }, '', true, true),
        this.step('视角灵敏度', 0.3, 2.5, 0.1, () => s.mouse, (v) => { s.mouse = v; }),
        this.toggle('上下反转', 'invertY'),
        this.toggle('辅助瞄准', 'assist', '准星靠近警察时会慢下来'),
      ],
      () => [
        this.pick('画面', [[0, '流畅'], [1, '均衡'], [2, '清晰']], () => s.tier, (v) => { s.tier = v; }, '卡的话选流畅'),
        this.toggle('自动调节清晰度', 'autoScale', '卡顿时降低分辨率'),
        this.pick('镜头远近', [[0, '近'], [1, '中'], [2, '远']], () => s.reach, (v) => { s.reach = v; }),
        this.toggle('镜头震动', 'shake'),
        this.toggle('新闻直播', 'live', '2 星起有新闻直升机跟拍，按 N 放大'),
        this.toggle('时间和天气会变', 'flow', '关掉就一直停在出发时的样子'),
        this.toggle('显示帧率', 'fps'),
        this.row('语言', seg),
      ],
      () => [
        this.step('音量', 0, 1, 0.1, () => s.volume, (v) => { s.volume = v; }),
        this.toggle('人声配音', 'voice', '播音员、电台、警察和路人的说话声'),
      ],
      () => ([
        ['view', '开车', '左手在屏幕左下滑动转向，右手踩油门、刹车，按“漂移”甩尾'],
        ['back', '看四周', '在右边空白处滑动转视角，松手后自动转回车后'],
        ['door', '下车', '车停下来，“下车”就会出现；着火、翻车时也会出现'],
        ['aim', '步行', '左手推杆走路，推到头是跑；按着“开火”拖动可以边打边瞄'],
        ['live', '直播', '点小窗看直升机画面，全屏时照样能开车'],
        ['map', '地图', '点小地图打开全图，点地名过去，点黄牌带路接单'],
        ['more', '更多', '不常用的键都在“更多”里，常用的可以放到快捷键'],
      ] as const).map(([i, a, b]) => h('div', { class: 'row tip' }, icon(i), h('span', {}, t(a), h('small', {}, t(b))))),
    ];
    this.body.replaceChildren(...pages[this.tab]());
    this.on.shown();
  }
}
