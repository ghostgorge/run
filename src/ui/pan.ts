import { frame, toUi } from '../core/frame';

const SLOP = 7;
/**
 * 竖着拿手机、画面自己转过来时，浏览器分不清手指在往哪边划，列表和地图会滑不动。
 * 这时由这里接手：跟着手指滚，松手后再滑一小段。横着拿时仍用系统自带的滚动。
 */
export function pan(ui: HTMLElement) {
  let id = -1; let box: HTMLElement | null = null;
  let x = 0; let y = 0; let at = 0; let vx = 0; let vy = 0;
  let moved = false; let coast = 0;
  const room = (e: HTMLElement) => {
    const s = getComputedStyle(e);
    const can = (o: string) => o === 'auto' || o === 'scroll';
    return (can(s.overflowY) && e.scrollHeight > e.clientHeight + 1) || (can(s.overflowX) && e.scrollWidth > e.clientWidth + 1);
  };
  ui.addEventListener('pointerdown', (e) => {
    if (!frame.turned || id !== -1 || (e.pointerType === 'mouse' && e.button !== 0)) return;
    cancelAnimationFrame(coast);
    moved = false;
    box = e.target as HTMLElement;
    while (box && box !== ui && !(box instanceof HTMLElement && room(box))) box = box.parentElement;
    if (!box || box === ui) { box = null; return; }
    id = e.pointerId;
    [x, y] = toUi(e.clientX, e.clientY);
    at = e.timeStamp; vx = vy = 0;
  }, true);
  ui.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id || !box) return;
    const [a, b] = toUi(e.clientX, e.clientY);
    const dx = a - x; const dy = b - y;
    if (!moved && Math.hypot(dx, dy) < SLOP) return;
    moved = true;
    box.scrollLeft -= dx; box.scrollTop -= dy;
    const dt = Math.max(1, e.timeStamp - at);
    vx += (dx / dt - vx) * 0.5; vy += (dy / dt - vy) * 0.5;
    x = a; y = b; at = e.timeStamp;
  }, true);
  const end = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    id = -1;
    const o = box;
    if (!o || !moved || e.timeStamp - at > 90) return;
    let last = performance.now();
    const roll = (now: number) => {
      const dt = Math.min(40, now - last); last = now;
      o.scrollLeft -= vx * dt; o.scrollTop -= vy * dt;
      const k = Math.exp(-dt / 260); vx *= k; vy *= k;
      if (Math.hypot(vx, vy) > 0.03) coast = requestAnimationFrame(roll);
    };
    coast = requestAnimationFrame(roll);
  };
  ui.addEventListener('pointerup', end, true);
  ui.addEventListener('pointercancel', end, true);
  // 划过以后抬手，不算点了手指下面的按钮
  ui.addEventListener('click', (e) => { if (!moved || !frame.turned) return; moved = false; e.stopPropagation(); e.preventDefault(); }, true);
}
