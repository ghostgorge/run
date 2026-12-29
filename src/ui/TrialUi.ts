import { t } from '../core/lang';
import type { TrialResult } from '../game/Trial';
import { h, show } from './dom';

/** 手机上的自动试驾：首页入口、行驶时的倒计时、成绩单 */
export class TrialUi {
  readonly entry: HTMLElement;
  readonly bar: HTMLElement;
  readonly sheet: HTMLElement;
  private readonly left = h('span');
  private readonly body = h('div', { class: 'trial panel' });

  constructor(private readonly on: (start: boolean) => void) {
    this.entry = h('div', { class: 'touch try' }, h('p', {}, t('手机触屏还不能开车。先看看这台手机跑不跑得动')), h('button', { onclick: () => on(true) }, t('自动试驾 40 秒')));
    this.bar = h('div', { class: 'trial-bar', hidden: true }, this.left, h('button', { onclick: () => on(false) }, t('结束')));
    this.sheet = h('div', { class: 'sheet', hidden: true, role: 'dialog', 'aria-label': t('试驾结果') }, this.body);
  }
  /** 还剩几秒；null 表示不在试驾 */
  going(left: number | null) {
    show(this.bar, left !== null);
    if (left !== null) this.left.textContent = t('自动试驾，还剩 {0} 秒', left);
  }
  private readonly close = () => show(this.sheet, false);
  private open(cls: string, title: string, text: string, rows: [string, string][], ...acts: HTMLElement[]) {
    this.body.className = `trial panel ${cls}`;
    this.body.replaceChildren(h('h2', {}, title), h('p', {}, text), h('dl', {}, ...rows.flatMap(([a, b]) => [h('dt', {}, a), h('dd', {}, b)])), h('div', { class: 'acts' }, ...acts));
    show(this.sheet, true);
  }
  private back(name: string) { return h('button', { onclick: this.close }, name); }
  private again() { return h('button', { class: 'main', onclick: () => { this.close(); this.on(true); } }, t('再测一次')); }

  result(r: TrialResult) {
    const [title, text] = {
      smooth: [t('流畅'), t('这台手机跑得动。')],
      ok: [t('勉强'), t('能跑，但画面会有点卡。')],
      slow: [t('太卡'), t('这台手机跑不动，请用电脑玩。')],
    }[r.verdict];
    this.open(r.verdict, title, r.software ? t('浏览器没有用上显卡，所以特别慢。请打开浏览器设置里的“硬件加速”，或换一个浏览器。') : text, [
      [t('平均'), t('每秒 {0} 帧', r.fps.toFixed(0))],
      [t('最卡的时候'), t('每秒 {0} 帧', r.low.toFixed(0))],
      [t('明显卡住'), t('{0} 次', r.hitches)],
      [t('画面分辨率'), r.size.join('×')],
      [t('屏幕分辨率'), r.screen.join('×')],
      [t('硬件加速'), r.software ? t('没有打开') : t('已打开')],
      [t('显卡'), r.gpu || '-'],
    ], this.again(), this.back(t('回到首页')));
  }
  /** 上一次打开时，网页中途被系统关掉了 */
  died(when: 'load' | 'drive') {
    this.open('slow', t('上次中途被关掉了'), when === 'load' ? t('游戏还没载入完，网页就被系统关掉了，多半是手机内存不够。') : t('试驾到一半，网页被系统关掉了，多半是手机内存不够。'), [], this.again(), this.back(t('知道了')));
  }
  /** 显卡被系统收回 */
  lost() {
    this.going(null);
    this.open('slow', t('画面中断了'), t('手机内存不够，系统收回了显卡。关掉别的 App，再重新载入。'), [], h('button', { class: 'main', onclick: () => location.reload() }, t('重新载入')));
  }
}
