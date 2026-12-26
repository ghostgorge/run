/** 全屏与退出：网页和桌面版（Electron）用同一套接口 */
interface Desktop { quit(): void; setFullscreen(on: boolean): void; isFullscreen(): Promise<boolean>; onFullscreen(fn: (on: boolean) => void): void }
export const desktop = (globalThis as { desktop?: Desktop }).desktop ?? null;

export function setFullscreen(on: boolean) {
  if (desktop) { desktop.setFullscreen(on); return; }
  if (!on) { if (document.fullscreenElement) void document.exitFullscreen(); return; }
  // 全屏时把 Esc 留给游戏的暂停，长按才退出全屏（浏览器支持的话）
  document.documentElement.requestFullscreen?.().then(() => (navigator as unknown as { keyboard?: { lock(k: string[]): Promise<void> } }).keyboard?.lock(['Escape'])).catch(() => undefined);
}
export function onFullscreen(fn: (on: boolean) => void) {
  if (desktop) { void desktop.isFullscreen().then(fn); desktop.onFullscreen(fn); return; }
  document.addEventListener('fullscreenchange', () => fn(!!document.fullscreenElement));
}
