/** B 站 Toy 平台版（npm run build:toy）为 true，其余版本为 false */
declare const __TOY__: boolean;
export const TOY = typeof __TOY__ !== 'undefined' && __TOY__;

interface Container { safeArea?: { top: number; right: number; bottom: number; left: number } }
interface ToySdk { isSupport(name: string): Promise<boolean>; onContainerChange(fn: (s: Container) => void): () => void; getContainerState(): Promise<Container>; setContainerMode(o: { orientation: 'landscape' | 'portrait' | 'auto'; immersive?: boolean }): Promise<unknown> }

/** 在 B 站 App 里，页面顶部有平台自己的按钮：按 SDK 报的安全区把界面让开。网页端没有这项能力，保持原样 */
export async function fitToy(ui: HTMLElement) {
  const sdk = (globalThis as { toy?: ToySdk }).toy;
  if (!TOY || !sdk) return;
  try {
    if (!(await sdk.isSupport('onContainerChange'))) return;
    const apply = ({ safeArea: a }: Container) => { if (a) ui.style.inset = [a.top, a.right, a.bottom, a.left].map((v) => `${Math.max(0, Number(v) || 0)}px`).join(' '); };
    sdk.onContainerChange(apply);
    apply(await sdk.getContainerState());
  } catch { /* 旧版 App 或网页端 */ }
}

/** 在 B 站 App 里请它转成横屏；别处什么也不做 */
export async function landscape() {
  const sdk = (globalThis as { toy?: ToySdk }).toy;
  if (!TOY || !sdk) return;
  try { if (await sdk.isSupport('setContainerMode')) await sdk.setContainerMode({ orientation: 'landscape', immersive: true }); } catch { /* 旧版 App 或网页端 */ }
}
