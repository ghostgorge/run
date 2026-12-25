import { clamp } from './math';

export type Action = 'star0' | 'star1' | 'star2' | 'star3' | 'star4' | 'star5' | 'view' | 'reset' | 'map' | 'pause' | 'confirm' | 'left' | 'right' | 'up' | 'down' | 'lights';

const KEYS: Record<string, Action> = {
  KeyV: 'view', KeyR: 'reset', KeyM: 'map', Escape: 'pause', KeyP: 'pause', Enter: 'confirm', ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', KeyL: 'lights',
  Digit0: 'star0', Digit1: 'star1', Digit2: 'star2', Digit3: 'star3', Digit4: 'star4', Digit5: 'star5',
};
/** 标准手柄布局 */
const PAD: [number, Action][] = [[3, 'view'], [2, 'reset'], [8, 'map'], [9, 'pause'], [0, 'confirm'], [14, 'left'], [15, 'right'], [12, 'up'], [13, 'down'], [11, 'lights']];

export class Input {
  readonly held = new Set<string>();
  private readonly listeners: ((a: Action) => void)[] = [];
  private padPrev: boolean[] = [];
  private pad: Gamepad | null = null;
  usingPad = false;
  mouseX = 0;
  mouseY = 0;
  private dragging = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    addEventListener('keydown', (e) => {
      const el = e.target as HTMLElement;
      if (e.code !== 'Escape' && el.closest?.('input,select')) return;
      if ((e.code === 'Enter' || e.code === 'Space') && el.closest?.('button')) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.usingPad = false;
      this.held.add(e.code);
      const a = KEYS[e.code];
      if (a) this.emit(a);
    });
    addEventListener('keyup', (e) => this.held.delete(e.code));
    addEventListener('blur', () => this.held.clear());
    canvas.addEventListener('mousedown', () => { this.dragging = true; });
    addEventListener('mouseup', () => { this.dragging = false; });
    addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvas && !this.dragging) return;
      this.mouseX += clamp(e.movementX, -160, 160);
      this.mouseY += clamp(e.movementY, -160, 160);
    });
  }
  on(fn: (a: Action) => void) { this.listeners.push(fn); }
  private emit(a: Action) { for (const f of this.listeners) f(a); }

  /** 锁定鼠标；被浏览器或内嵌页面拒绝时退回到按住拖动 */
  lock() {
    try {
      const p = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      p?.catch?.(() => undefined);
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
    for (const [i, a] of PAD) if (now[i] && !this.padPrev[i]) this.emit(a);
    this.padPrev = now;
  }
  private key(...codes: string[]) { return codes.some((c) => this.held.has(c)); }
  private axis(i: number) {
    const v = this.pad?.axes[i] ?? 0;
    const d = 0.12;
    return Math.abs(v) < d ? 0 : Math.sign(v) * ((Math.abs(v) - d) / (1 - d));
  }
  private btn(i: number) { return this.pad?.buttons[i]?.value ?? 0; }

  get throttle() { return Math.max(this.key('KeyW', 'ArrowUp') ? 1 : 0, this.btn(7)); }
  get brake() { return Math.max(this.key('KeyS', 'ArrowDown') ? 1 : 0, this.btn(6)); }
  /** 正值向左 */
  get steer() {
    const k = (this.key('KeyA', 'ArrowLeft') ? 1 : 0) - (this.key('KeyD', 'ArrowRight') ? 1 : 0);
    const a = this.axis(0);
    return k || -Math.sign(a) * Math.abs(a) ** 1.5;
  }
  get handbrake() { return this.key('Space') || this.btn(0) > 0.5 || this.btn(5) > 0.5; }
  get horn() { return this.key('KeyH') || this.btn(10) > 0.5; }
  get lookBack() { return this.key('KeyC') || this.btn(4) > 0.5; }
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
