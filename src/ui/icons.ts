/** 触屏按键上的图标：24 × 24，线条为主；以 * 开头的是实心 */
const PATHS = {
  more: '*M4 10h4v4H4zM10 10h4v4h-4zM16 10h4v4h-4z',
  pause: '*M6 5h4v14H6zM14 5h4v14h-4z',
  close: 'M6 6l12 12M18 6L6 18',
  map: 'M3 6.5l6-2.5 6 2.5 6-2.5v13.5L15 20l-6-2.5L3 20zM9 4v13.5M15 6.5V20',
  view: 'M3 7h11v10H3zM14 11l7-4v10l-7-4',
  back: 'M3 8h18v5a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4zM12 8V4M9.5 12l2.5 2.5 2.5-2.5',
  reset: 'M4.5 12a7.5 7.5 0 1 0 2.4-5.5M4.5 4v4.5H9',
  door: 'M12 4H5v16h7M10 12h11M17 8l4 4-4 4',
  car: 'M3 16.5V12l2.5-5.5h13L21 12v4.5zM3 12h18M6.5 16.5V19M17.5 16.5V19',
  horn: 'M4 10v4h4l6 4V6l-6 4zM17.5 9.5a4 4 0 0 1 0 5M19.8 7a8 8 0 0 1 0 10',
  lights: 'M10 5C5 5 4 9 4 12s1 7 6 7zM14 7h6M14 12h7M14 17h6',
  live: 'M3 8h18v11H3zM8 3l4 5 4-5',
  jump: 'M12 17V5M6.5 10.5L12 5l5.5 5.5M5 21h14',
  crouch: 'M12 4v12M6.5 10.5L12 16l5.5-5.5M5 21h14',
  cover: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  reload: 'M4 12a8 8 0 0 1 13.5-5.8M18 2.5v4.2h-4.2M20 12a8 8 0 0 1-13.5 5.8M6 21.5v-4.2h4.2',
  swap: 'M4 8h15l-4-4M20 16H5l4 4',
  aim: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14M12 2v6M12 16v6M2 12h6M16 12h6',
  fire: '*M8 21V10.5C8 7 10 4 12 2.5 14 4 16 7 16 10.5V21zM8 16.2v1.6h8v-1.6z',
  drift: 'M4 20c0-6 3-8 6-9s5-3 5-7M10 20c0-4 2-6 5-7s5-4 5-9',
  nitro: '*M12.5 2c.6 4 5.5 5.5 5.5 11a6 6 0 0 1-12 0c0-2.6 1.400-4 2.6-5.2 0 2 .9 3 2 3 .8-2.8-.8-5 1.900-8.8z',
  set: 'M4 7h9M19 7h1M16 4.5v5M4 17h1M11 17h9M8 14.5v5',
  ok: 'M4.5 12.5l5 5 10-11',
  push: 'M4 12h11M11 7l5 5-5 5M20 5v14',
  left: '*M16 4v16L5 12z',
  right: '*M8 4v16l11-8z',
  shrink: 'M10 4v6H4M14 20v-6h6M10 10L4 4M14 14l6 6',
} as const;
export type IconName = keyof typeof PATHS;

export function icon(name: IconName) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  const d: string = PATHS[name];
  const solid = d[0] === '*';
  p.setAttribute('d', solid ? d.slice(1) : d);
  s.setAttribute('class', solid ? 'ic solid' : 'ic');
  s.append(p);
  return s;
}
