import { t } from '../core/lang';
import { buy, keep, money, save } from '../race/store';
import type { VehicleSpec, WingId } from '../vehicle/specs';
import { rimOf } from '../vehicle/models';
import { type Kit, level, LEVELS, PARTS, price, RIM_NAMES, RIM_PAINTS, WING_NAMES, wingsOf } from '../vehicle/tuning';
import { css, h } from './dom';

/** 改装车库：右侧面板，买零件、换轮毂和尾翼，车就停在旁边实时变样 */
export class TuneUi {
  readonly panel = h('section', { class: 'place tune', hidden: true });
  /** 底部车型格子里的入口 */
  readonly tab: HTMLButtonElement;
  private readonly purse = h('span');
  private spec: VehicleSpec | null = null;

  constructor(toggle: () => void, private readonly changed: () => void, private readonly sound: (high?: boolean) => void) {
    this.tab = h('button', { class: 'tune-tab', 'aria-pressed': 'false', onclick: toggle }, h('b', {}, t('改装')), this.purse);
  }
  private kit(): Kit { return save.kits[this.spec!.id] ?? {}; }
  /** 只刷新奖金数字 */
  cash() { this.purse.textContent = money(save.cash); }
  /** spec 为原厂规格 */
  show(spec: VehicleSpec) {
    this.spec = spec;
    const kit = this.kit();
    const set = (f: (k: Kit) => void) => { f((save.kits[spec.id] ??= {})); keep(); this.sound(); this.changed(); };
    this.cash();
    const rows = PARTS.map((p) => {
      const n = level(kit, p.id); const cost = price(kit, p);
      const poor = cost !== null && cost > save.cash;
      const act = h('button', { class: 'buy', disabled: cost === null || poor, 'aria-label': cost === null ? t('{0}，已满级', t(p.name)) : t('升级{0}，{1}', t(p.name), money(cost)), onclick: () => { if (buy(spec.id, p.id)) { this.sound(true); this.changed(); } } }, cost === null ? t('满级') : money(cost));
      return h('li', { class: poor ? 'poor' : '' }, h('div', {}, h('b', {}, t(p.name)), h('span', {}, t(p.what))), h('i', { 'aria-hidden': 'true' }, ...Array.from({ length: LEVELS }, (_, i) => h('u', { class: i < n ? 'on' : '' }))), act);
    });
    const looks: Node[] = [];
    if (!spec.bike) {
      const dots = h('div', { class: 'dots', role: 'radiogroup', 'aria-label': t('轮毂颜色') }, ...RIM_PAINTS.map((c, i) => h('button', { role: 'radio', 'aria-label': t('颜色 {0}', i + 1), 'aria-checked': String(kit.rimColor === c), style: { '--c': css(c) }, onclick: () => set((k) => { if (k.rimColor === c) delete k.rimColor; else k.rimColor = c; }) })));
      looks.push(h('h3', {}, t('轮毂'), dots), h('div', { class: 'chips', role: 'radiogroup', 'aria-label': t('轮毂') }, ...RIM_NAMES.map(([id, name]) => h('button', { role: 'radio', 'aria-checked': String((kit.rim ?? rimOf(spec)) === id), onclick: () => set((k) => { if (id === rimOf(spec)) delete k.rim; else k.rim = id; }) }, t(name)))));
      const wings = wingsOf(spec);
      if (wings.length) looks.push(h('h3', {}, t('尾翼')), h('div', { class: 'chips', role: 'radiogroup', 'aria-label': t('尾翼') }, ...wings.map((w: WingId) => h('button', { role: 'radio', 'aria-checked': String((kit.wing ?? 'stock') === w), onclick: () => set((k) => { if (w === 'stock') delete k.wing; else k.wing = w; }) }, t(WING_NAMES[w])))));
    }
    this.panel.replaceChildren(h('h2', {}, t('改装车库'), h('em', {}, money(save.cash))), h('ul', { class: 'parts' }, ...rows), ...looks, h('p', { class: 'hint' }, t('奖金来自比赛、破影子纪录和甩掉警察。外观随便换，不花钱')));
  }
}
