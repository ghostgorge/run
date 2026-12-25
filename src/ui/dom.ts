type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** 极简 DOM 构造器 */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') e.className = String(v);
    else if (k === 'style') Object.entries(v as Record<string, string>).forEach(([a, b]) => e.style.setProperty(a, b));
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c) e.append(c);
  return e;
}
export const show = (e: HTMLElement, on: boolean) => { e.hidden = !on; };
export const css = (hex: number) => `#${hex.toString(16).padStart(6, '0')}`;
