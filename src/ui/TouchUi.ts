import { frame, toUi } from '../core/frame';
import type { Action, Input } from '../core/input';
import { t } from '../core/lang';
import { settings } from '../core/settings';
import { h, show } from './dom';
import { icon, type IconName } from './icons';

/** 可以放到屏幕上当快捷键的功能 */
export const QUICK = ['view', 'back', 'horn', 'lights', 'reset', 'live'] as const;
export type Quick = (typeof QUICK)[number];
const LOOKS: Record<Quick, [IconName, string]> = { view: ['view', '视角'], back: ['back', '看后面'], horn: ['horn', '喇叭'], lights: ['lights', '车灯'], reset: ['reset', '回到路上'], live: ['live', '直播'] };
export const quickName = (q: Quick) => LOOKS[q][1];

/** 按住才有效的键 */
type Hold = 'throttle' | 'brake' | 'handbrake' | 'nitro' | 'back' | 'horn' | 'fire' | 'left' | 'right';
interface Key { el: HTMLElement; hold?: Hold; tap?: () => void; /** 抬手才算：会打开别的界面的键，免得手指还按着就点到下面 */ late?: boolean }
interface Finger { kind: 'stick' | 'look' | 'hold' | 'late'; x: number; y: number; keys: Set<Key> }
export interface PadState { walk: boolean; boat: boolean; nitro: boolean; race: boolean; siren: boolean; lit: boolean; live: boolean; aiming: boolean; paint: boolean; cover: boolean; crouched: boolean }

/** 推杆推到头的距离，界面像素 */
const REACH = 58;
/** 手指划过 1 个界面像素，相当于鼠标移动多少 */
const LOOK = 2.7;

/** 推杆的横向位置换成方向盘：中间细、两头快 */
export function curve(v: number) {
  const a = Math.min(1, Math.max(0, (Math.abs(v) - 0.06) / 0.94));
  return Math.sign(v) * a ** 1.35;
}

/**
 * 触屏按键。常用的一直在屏幕上：左手转向，右手油门、刹车、漂移；
 * 只在某些时候用得到的（下车、接单、躲掩体）到时候才出现；其余收进“更多”。
 */
export class TouchUi {
  readonly root = h('div', { class: 'pads wheel', role: 'group', 'aria-label': t('触屏按键') });
  readonly more = h('section', { class: 'more', hidden: true, 'aria-label': t('更多') });
  private readonly keys = new Map<Element, Key>();
  private readonly fingers = new Map<number, Finger>();
  private readonly stick = h('div', { class: 'stick' }, h('i', { class: 'l' }, icon('left')), h('i', { class: 'r' }, icon('right')), h('u'));
  private readonly quick = [h('div', { class: 'key small q1' }), h('div', { class: 'key small q2' })];
  private state: PadState = { walk: false, boat: false, nitro: false, race: false, siren: false, lit: false, live: false, aiming: false, paint: false, cover: false, crouched: false };
  private seen = '';
  private shut = 0;

  constructor(private readonly input: Input, private readonly press: (a: Action) => void) {
    const { root } = this;
    const add = (cls: string, name: IconName, label: string, k: Omit<Key, 'el'>) => {
      const el = h('div', { class: `key ${cls}`, role: 'button', 'aria-label': t(label) }, icon(name), h('b', {}, t(label)));
      this.keys.set(el, { el, ...k });
      root.append(el);
      return el;
    };
    root.append(this.stick);
    // 开车
    add('on-car turn-l', 'left', '左', { hold: 'left' });
    add('on-car turn-r', 'right', '右', { hold: 'right' });
    add('on-car gas', 'jump', '油门', { hold: 'throttle' });
    add('on-car stop', 'crouch', '刹车', { hold: 'brake' });
    add('on-car drift', 'drift', '漂移', { hold: 'handbrake' });
    add('on-car n2', 'nitro', '氮气', { hold: 'nitro' });
    // 步行
    add('on-foot fire', 'fire', '开火', { hold: 'fire' });
    this.aimKey = add('on-foot aim', 'aim', '瞄准', { tap: () => { input.touch.aim = !input.touch.aim; } });
    add('on-foot jump', 'jump', '跳', { tap: () => press('jump') });
    this.lowKey = add('on-foot crouch', 'crouch', '蹲', { tap: () => press('crouch') });
    add('on-foot reload', 'reload', '换弹', { tap: () => press('reset') });
    // 右上角一小排
    add('small pause-key', 'pause', '暂停', { late: true, tap: () => press('pause') });
    add('small more-key', 'more', '更多', { late: true, tap: () => this.open(!!this.more.hidden) });
    root.append(...this.quick);
    this.dress();
    for (const [e, fn] of [['pointerdown', this.down], ['pointermove', this.move], ['pointerup', this.up], ['pointercancel', this.up], ['lostpointercapture', this.up]] as const) root.addEventListener(e, fn as EventListener);
    // 不让系统把触摸再补成一次鼠标点击，也不触发双击放大、长按选字
    for (const e of ['touchstart', 'touchmove', 'touchend'] as const) root.addEventListener(e, (q) => { if (q.cancelable) q.preventDefault(); }, { passive: false });
    root.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  private readonly aimKey: HTMLElement;
  private readonly lowKey: HTMLElement;

  /** 按设置里的选择摆好：转向方式、大小、深浅、两个快捷键 */
  dress() {
    const { root } = this;
    root.classList.toggle('two', settings.padSteer === 'keys');
    root.classList.toggle('auto', settings.autoGas);
    root.style.setProperty('--pz', String(settings.padSize));
    root.style.setProperty('--pa', String(settings.padAlpha));
    [settings.quick1, settings.quick2].forEach((q, i) => {
      const el = this.quick[i];
      const id = (QUICK as readonly string[]).includes(q) ? q as Quick : QUICK[i];
      const [name, label] = LOOKS[id];
      el.replaceChildren(icon(name), h('b', {}, t(label)));
      el.setAttribute('aria-label', t(label));
      el.dataset.id = id;
      this.keys.set(el, id === 'back' ? { el, hold: 'back' } : id === 'horn' ? { el, hold: 'horn', tap: () => { if (this.state.siren) this.press('horn'); } } : { el, tap: () => this.press(id) });
    });
    this.seen = '';
    this.sync(this.state);
  }

  /** 每帧：根据眼下在做什么，换上对应的按键 */
  sync(s: PadState) {
    const { input } = this;
    const key = Object.values(s).join() + input.usingPad + input.usingKeys + frame.uw;
    if (settings.autoGas) input.touch.throttle = !s.walk && !s.paint && !input.touch.brake ? 1 : 0;
    if (key === this.seen) return;
    this.seen = key;
    const was = this.state;
    this.state = s;
    const { root } = this;
    root.classList.toggle('wheel', !s.walk);
    root.classList.toggle('legs', s.walk);
    root.classList.toggle('boat', s.boat);
    root.classList.toggle('jets', s.nitro);
    root.classList.toggle('racing', s.race);
    root.classList.toggle('away', input.usingPad || input.usingKeys || s.paint);
    this.aimKey.classList.toggle('lit', s.aiming);
    this.lowKey.classList.toggle('lit', s.crouched);
    for (const q of this.quick) q.classList.toggle('lit', q.dataset.id === 'lights' ? s.lit : q.dataset.id === 'live' && s.live);
    if (was.walk !== s.walk || was.paint !== s.paint) this.letGo();
    if (!this.more.hidden) this.fill();
  }

  /** 松开所有手指 */
  letGo() {
    for (const f of this.fingers.values()) for (const k of f.keys) k.el.classList.remove('down');
    this.fingers.clear();
    this.input.letGo();
    this.rest();
  }
  private rest() { this.stick.classList.remove('on'); this.stick.style.cssText = ''; }

  // ───────── 更多 ─────────
  open(on: boolean) {
    clearTimeout(this.shut);
    show(this.more, on);
    if (!on) return;
    this.fill();
    this.linger();
  }
  /** 打开后一直没点，自己收起来，不挡路 */
  private linger() { clearTimeout(this.shut); this.shut = window.setTimeout(() => this.open(false), 7000); }
  private fill() {
    const s = this.state;
    const tile = (name: IconName, label: string, fn: () => void, lit = false, stay = false) => h('button', { class: lit ? 'lit' : '', 'aria-pressed': String(lit), onclick: () => { fn(); if (stay) this.linger(); else this.open(false); } }, icon(name), h('b', {}, t(label)));
    const go = (a: Action) => () => this.press(a);
    const { touch } = this.input;
    const honk = () => { if (s.siren) { this.press('horn'); return; } touch.horn = true; setTimeout(() => { touch.horn = false; }, 600); };
    const live = s.race ? [] : [tile('live', s.live ? '直播：关' : '直播：开', go('live'), s.live)];
    const list = s.walk
      ? [tile('map', '地图', go('map')), tile('view', '换视角', go('view'), false, true), tile('cover', s.cover ? '离开掩体' : '躲到掩体后', go('cover'), s.cover), tile('swap', '换枪', go('nextGun'), false, true), tile('push', '推开', go('shove')), ...live, tile('set', '设置', go('pause'))]
      : [tile('map', '地图', go('map')), tile('view', '换视角', go('view'), false, true), tile('back', '看后面', () => { touch.back = !touch.back; this.fill(); }, touch.back, true), tile('reset', s.race ? '回到赛道' : '回到路上', go('reset')),
        ...(s.race ? [] : [tile('door', s.boat ? '下船' : '下车', go('door'))]), tile('horn', s.siren ? '警笛' : '喇叭', honk, false, true), tile('lights', '车灯', go('lights'), s.lit, true), ...live, tile('set', '设置', go('pause'))];
    this.more.replaceChildren(h('button', { class: 'x', 'aria-label': t('收起'), onclick: () => this.open(false) }, icon('close')), h('div', { class: 'tiles' }, ...list));
  }

  // ───────── 手指 ─────────
  private readonly down = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const { input } = this;
    input.usingPad = input.usingKeys = false;
    input.touch.on = true;
    try { this.root.setPointerCapture(e.pointerId); } catch { /* 手指已经抬起 */ }
    const [x, y] = toUi(e.clientX, e.clientY);
    const el = (e.target as Element).closest('.key');
    const key = el && this.keys.get(el);
    const f: Finger = { kind: 'look', x, y, keys: new Set() };
    if (key?.hold) { f.kind = 'hold'; key.tap?.(); this.fingers.set(e.pointerId, f); this.grab(f, x, y, key); return; }
    if (key) {
      key.el.classList.add('down');
      f.keys.add(key);
      f.kind = 'late';
      if (!key.late) key.tap?.();
    } else if (settings.padSteer === 'slide' || this.state.walk) {
      const taken = [...this.fingers.values()].some((q) => q.kind === 'stick');
      if (!taken && x < frame.uw * 0.42 && y > frame.uh * 0.36) { f.kind = 'stick'; this.lean(f, x, y); }
    }
    this.fingers.set(e.pointerId, f);
  };
  private readonly move = (e: PointerEvent) => {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    const [x, y] = toUi(e.clientX, e.clientY);
    if (f.kind === 'stick') { this.lean(f, x, y); return; }
    if (f.kind === 'look' || (f.kind === 'hold' && [...f.keys][0]?.hold === 'fire')) {
      // 按着开火键也能拖动瞄准
      this.input.drag((x - f.x) * LOOK, (y - f.y) * LOOK);
      f.x = x; f.y = y;
      return;
    }
    if (f.kind === 'hold') this.grab(f, x, y);
  };
  private readonly up = (e: PointerEvent) => {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    this.fingers.delete(e.pointerId);
    for (const k of f.keys) k.el.classList.remove('down');
    if (f.kind === 'stick') { Object.assign(this.input.touch, { steer: 0, x: 0, y: 0, sprint: false }); this.rest(); }
    if (f.kind === 'hold') this.apply();
    if (f.kind === 'late' && e.type === 'pointerup') { const [k] = f.keys; if (k?.late) k.tap?.(); }
  };
  /** 有手指在拖动视角 */
  get looking() { for (const f of this.fingers.values()) if (f.kind === 'look') return true; return false; }

  /** 手指按在哪些键上：滑到旁边的键就换过去，按在两个键中间时两个都算 */
  private grab(f: Finger, x: number, y: number, first?: Key) {
    const hit = new Set<Key>();
    const same = first ?? [...f.keys][0];
    if (same?.hold === 'fire') hit.add(same); else for (const k of this.keys.values()) {
      if (!k.hold || k.hold === 'fire' || !k.el.offsetWidth) continue;
      // 只在同一组里滑动：踏板一组，方向一组
      if ((k.hold === 'left' || k.hold === 'right') !== (same?.hold === 'left' || same?.hold === 'right')) continue;
      if ((k.hold === 'back' || k.hold === 'horn') && k !== same) continue;
      const { offsetLeft: a, offsetTop: b, offsetWidth: w, offsetHeight: z } = k.el;
      if (Math.hypot(Math.max(a - x, 0, x - a - w), Math.max(b - y, 0, y - b - z)) <= 9) hit.add(k);
    }
    // 滑出去了也不松，免得开着开着没了油门
    if (!hit.size) { if (!first) return; hit.add(first); }
    // 油门和刹车不会同时想踩，留离手指近的那个
    const gas = [...hit].find((k) => k.hold === 'throttle'); const stop = [...hit].find((k) => k.hold === 'brake');
    if (gas && stop) { const mid = (k: Key) => Math.abs(x - k.el.offsetLeft - k.el.offsetWidth / 2) / k.el.offsetWidth; hit.delete(mid(gas) < mid(stop) ? stop : gas); }
    for (const k of f.keys) if (!hit.has(k)) k.el.classList.remove('down');
    for (const k of hit) k.el.classList.add('down');
    f.keys = hit;
    this.apply();
  }
  private apply() {
    const on = new Set<Hold>();
    for (const f of this.fingers.values()) if (f.kind === 'hold') for (const k of f.keys) if (k.hold) on.add(k.hold);
    const { touch } = this.input;
    if (!settings.autoGas) touch.throttle = on.has('throttle') ? 1 : 0;
    touch.brake = on.has('brake') ? 1 : 0;
    touch.handbrake = on.has('handbrake');
    touch.nitro = on.has('nitro');
    touch.fire = on.has('fire');
    if (on.has('back') || !this.input.touch.back || this.more.hidden) touch.back = on.has('back');
    touch.horn = on.has('horn') && !this.state.siren;
    if (settings.padSteer === 'keys' && !this.state.walk) touch.steer = (on.has('left') ? 1 : 0) - (on.has('right') ? 1 : 0);
  }
  /** 推杆：按在哪里就以哪里为中心；推过头时中心跟着走，往回打立刻有反应 */
  private lean(f: Finger, x: number, y: number) {
    const { walk } = this.state;
    let dx = x - f.x; let dy = walk ? y - f.y : 0;
    const d = Math.hypot(dx, dy);
    const far = REACH * 1.12;
    if (d > far) { const k = (d - far) / d; f.x += dx * k; dx *= 1 - k; if (walk) { f.y += dy * k; dy *= 1 - k; } }
    const s = this.stick;
    s.classList.add('on');
    s.style.left = `${f.x}px`; s.style.top = `${f.y}px`;
    const n = Math.min(1, REACH / Math.max(1, Math.hypot(dx, dy)));
    s.style.setProperty('--x', `${(dx * n).toFixed(1)}px`);
    s.style.setProperty('--y', `${(dy * n).toFixed(1)}px`);
    const { touch } = this.input;
    if (!walk) { touch.steer = -curve(Math.max(-1, Math.min(1, dx / REACH))); return; }
    const push = Math.hypot(dx, dy);
    const v = Math.min(1, push / REACH);
    // 轻推慢走，推满就跑
    const go = v < 0.14 ? 0 : v > 0.9 ? 1 : 0.35 + v * 0.6;
    touch.x = push ? (dx / push) * go : 0;
    touch.y = push ? (-dy / push) * go : 0;
    touch.sprint = v > 0.9;
  }
}
