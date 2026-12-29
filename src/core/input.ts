import { PHONE } from './device';
import { toUi } from './frame';
import { clamp } from './math';

/** 当前场景：决定同一个键、手柄按钮做什么 */
export type InputScene = 'menu' | 'car' | 'foot';
export type Action = 'door' | 'jump' | 'crouch' | 'cover' | 'shove' | 'horn' | 'nextGun' | 'prevGun' | 'star0' | 'star1' | 'star2' | 'star3' | 'star4' | 'star5' | 'view' | 'reset' | 'map' | 'pause' | 'confirm' | 'left' | 'right' | 'up' | 'down' | 'lights' | 'live';

const KEYS: Record<string, Action> = {
  KeyF: 'door', Space: 'jump', KeyC: 'crouch', KeyQ: 'cover', KeyE: 'shove', KeyH: 'horn', KeyV: 'view', KeyR: 'reset', KeyM: 'map', Escape: 'pause', KeyP: 'pause', Enter: 'confirm', ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', KeyL: 'lights', KeyN: 'live',
  Digit0: 'star0', Digit1: 'star1', Digit2: 'star2', Digit3: 'star3', Digit4: 'star4', Digit5: 'star5',
};
/** 标准手柄布局，各场景不同 */
const PAD: Record<InputScene, [number, Action][]> = {
  menu: [[3, 'view'], [8, 'map'], [9, 'pause'], [0, 'confirm'], [14, 'left'], [15, 'right'], [12, 'up'], [13, 'down']],
  car: [[3, 'door'], [1, 'view'], [2, 'reset'], [8, 'map'], [9, 'pause'], [11, 'lights'], [10, 'horn'], [12, 'shove'], [13, 'live']],
  foot: [[3, 'door'], [0, 'jump'], [1, 'crouch'], [2, 'reset'], [4, 'cover'], [5, 'nextGun'], [11, 'view'], [8, 'map'], [9, 'pause'], [15, 'nextGun'], [14, 'prevGun'], [12, 'shove'], [13, 'live']],
};

export class Input {
  readonly held = new Set<string>();
  private readonly listeners: ((a: Action) => void)[] = [];
  private padPrev: boolean[] = [];
  private pad: Gamepad | null = null;
  usingPad = false;
  /** 接了键盘在玩：把触屏按键收起来 */
  usingKeys = false;
  scene: InputScene = 'menu';
  private left = false;
  private right = false;
  mouseX = 0;
  mouseY = 0;
  private dragging = false;
  /** 触屏按键写在这里，和键盘、手柄一样算数。steer 正值向左；x 向右、y 向前 */
  readonly touch = { on: false, steer: 0, throttle: 0, brake: 0, handbrake: false, nitro: false, horn: false, back: false, x: 0, y: 0, sprint: false, aim: false, fire: false };

  constructor(private readonly canvas: HTMLCanvasElement) {
    addEventListener('keydown', (e) => {
      const el = e.target as HTMLElement;
      if (e.code !== 'Escape' && el.closest?.('input,select')) return;
      if ((e.code === 'Enter' || e.code === 'Space') && el.closest?.('button')) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.usingPad = false;
      this.usingKeys = true;
      this.held.add(e.code);
      const a = KEYS[e.code];
      if (a) this.emit(a);
    });
    addEventListener('keyup', (e) => this.held.delete(e.code));
    addEventListener('blur', () => { this.held.clear(); this.left = this.right = false; this.letGo(); });
    canvas.addEventListener('mousedown', (e) => {
      this.dragging = true;
      this.usingPad = false;
      // 第一下点击只用来锁定鼠标，不开枪
      if (e.button === 0 && (document.pointerLockElement === canvas || this.refused)) this.left = true;
      if (e.button === 2) this.right = true;
    });
    if (PHONE) this.swipe(canvas);
    addEventListener('mouseup', (e) => { this.dragging = false; if (e.button === 0) this.left = false; if (e.button === 2) this.right = false; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => { if (this.scene === 'foot' && Math.abs(e.deltaY) > 1 && performance.now() - this.wheelAt > 130) { this.wheelAt = performance.now(); this.emit(e.deltaY > 0 ? 'nextGun' : 'prevGun'); } }, { passive: true });
    document.addEventListener('pointerlockerror', () => { this.refused = true; });
    document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement) this.refused = false; else this.left = this.right = false; });
    addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvas && !this.dragging && !(this.scene === 'foot' && this.refused)) return;
      this.mouseX += clamp(e.movementX, -160, 160);
      this.mouseY += clamp(e.movementY, -160, 160);
    });
  }
  /** 首页上用手指拨着车转 */
  private swipe(canvas: HTMLCanvasElement) {
    let id = -1; let x = 0; let y = 0;
    canvas.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse' && this.scene !== 'menu') return; this.usingKeys = this.usingPad = false; id = e.pointerId; [x, y] = toUi(e.clientX, e.clientY); try { canvas.setPointerCapture(id); } catch { /* 手指已经抬起 */ } });
    canvas.addEventListener('pointermove', (e) => { if (e.pointerId !== id) return; const [a, b] = toUi(e.clientX, e.clientY); this.drag((a - x) * 1.6, (b - y) * 1.6); x = a; y = b; });
    for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, () => { id = -1; });
  }
  private wheelAt = 0;
  /** 浏览器或内嵌页面不让锁定鼠标 */
  private refused = false;
  /** 内嵌页面不许锁鼠标：试过一次就不再试，按住拖动代替 */
  private barred = false;
  on(fn: (a: Action) => void) { this.listeners.push(fn); }
  /** 点了屏幕上的按钮 */
  press(a: Action) { this.usingPad = this.usingKeys = false; this.emit(a); }
  /** 手指在画面上划过，单位是界面像素 */
  drag(x: number, y: number) { this.mouseX += x; this.mouseY += y; }
  /** 松开所有触屏按键；瞄准是点一下切换的，也一起关掉 */
  letGo() { Object.assign(this.touch, { steer: 0, throttle: 0, brake: 0, handbrake: false, nitro: false, horn: false, back: false, x: 0, y: 0, sprint: false, aim: false, fire: false }); }
  private emit(a: Action) { for (const f of this.listeners) f(a); }

  /** 锁定鼠标；被浏览器或内嵌页面拒绝时退回到按住拖动 */
  lock() {
    if (PHONE || this.barred) return;
    try {
      const p = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      p?.catch?.((e: DOMException) => { this.refused = true; if (e?.name === 'SecurityError') this.barred = true; });
    } catch { /* 不支持 */ }
  }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }

  poll() {
    let pads: (Gamepad | null)[] = [];
    try { pads = navigator.getGamepads?.() ?? []; } catch { /* 内嵌页面可能禁用手柄 */ }
    this.pad = pads.find((p) => p?.connected && p.mapping === 'standard') ?? null;
    if (!this.pad) return;
    const now = this.pad.buttons.map((b) => b.pressed);
    if (now.some(Boolean) || this.pad.axes.some((a) => Math.abs(a) > 0.3)) this.usingPad = true;
    for (const [i, a] of PAD[this.scene]) if (now[i] && !this.padPrev[i]) this.emit(a);
    this.padPrev = now;
  }
  private key(...codes: string[]) { return codes.some((c) => this.held.has(c)); }
  private axis(i: number) {
    const v = this.pad?.axes[i] ?? 0;
    const d = 0.12;
    return Math.abs(v) < d ? 0 : Math.sign(v) * ((Math.abs(v) - d) / (1 - d));
  }
  private btn(i: number) { return this.pad?.buttons[i]?.value ?? 0; }

  get throttle() { return Math.max(this.key('KeyW', 'ArrowUp') ? 1 : 0, this.btn(7), this.touch.throttle); }
  get brake() { return Math.max(this.key('KeyS', 'ArrowDown') ? 1 : 0, this.btn(6), this.touch.brake); }
  /** 正值向左 */
  get steer() {
    const k = (this.key('KeyA', 'ArrowLeft') ? 1 : 0) - (this.key('KeyD', 'ArrowRight') ? 1 : 0);
    const a = this.axis(0);
    return k || this.touch.steer || -Math.sign(a) * Math.abs(a) ** 1.5;
  }
  get handbrake() { return this.touch.handbrake || this.key('Space') || this.btn(0) > 0.5; }
  get nitro() { return this.touch.nitro || this.key('ShiftLeft', 'ShiftRight') || this.btn(5) > 0.5; }
  get horn() { return this.touch.horn || this.key('KeyH') || this.btn(10) > 0.5; }
  // 步行
  /** 向右为正 */
  get moveX() { return clamp((this.key('KeyD', 'ArrowRight') ? 1 : 0) - (this.key('KeyA', 'ArrowLeft') ? 1 : 0) + this.axis(0) + this.touch.x, -1, 1); }
  /** 向前为正 */
  get moveY() { return clamp((this.key('KeyW', 'ArrowUp') ? 1 : 0) - (this.key('KeyS', 'ArrowDown') ? 1 : 0) - this.axis(1) + this.touch.y, -1, 1); }
  get sprint() { return this.touch.sprint || this.key('ShiftLeft', 'ShiftRight') || this.btn(10) > 0.5; }
  get aim() { return this.touch.aim || this.right || this.btn(6) > 0.35; }
  get fire() { return this.touch.fire || this.left || this.btn(7) > 0.35; }
  get lookBack() { return this.touch.back || this.key('KeyC') || this.btn(4) > 0.5; }
  takeLook(dt: number) {
    const x = this.mouseX + this.axis(2) * 1500 * dt;
    const y = this.mouseY + this.axis(3) * 900 * dt;
    this.mouseX = this.mouseY = 0;
    return { x, y };
  }
  rumble(strong: number, weak: number, ms: number) {
    if (!this.usingPad) return;
    const act = (this.pad as unknown as { vibrationActuator?: { playEffect?: (t: string, o: object) => Promise<unknown> } } | null)?.vibrationActuator;
    act?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) })?.catch?.(() => undefined);
  }
}
