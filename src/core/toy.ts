import { PHONE, TOY } from './device';
import { setSafe } from './frame';

export { TOY };

interface Container { safeArea?: { top?: number; right?: number; bottom?: number; left?: number }; immersive?: boolean; orientation?: string }
interface ToySdk { isSupport?(name: string): Promise<boolean>; onContainerChange?(fn: (s: Container) => void): (() => void) | void; getContainerState?(): Promise<Container>; setContainerMode?(o: { orientation?: 'landscape' | 'portrait' | 'auto'; immersive?: boolean }): Promise<unknown> }
const sdk = () => (globalThis as { toy?: ToySdk }).toy;

/** 平台报的容器状态：安全区变了就重新排版 */
const use = (s: Container | null | undefined) => {
  const a = s?.safeArea;
  // 没有沉浸、上面也没有东西要让：平台已经把内容整个放在按钮下面了
  if (a) setSafe(a, s.immersive === false && !(Number(a.top) > 0));
};

/** 创作者后台的手机预览：外壳画了状态栏和胶囊，但 SDK 不报容器状态 */
function preview() {
  const q = new URLSearchParams(location.search);
  if (PHONE && q.get('preview') === '1' && q.get('mobile') === '1' && innerHeight / innerWidth >= 1.8) setSafe({ top: 88 });
}

function connect() {
  const toy = sdk();
  if (!toy) return;
  try { toy.onContainerChange?.(use); } catch { /* 网页端没有这项能力 */ }
  try { toy.getContainerState?.().then(use, () => undefined); } catch { /* 同上 */ }
  void landscape();
}

/** 接上 B 站的 SDK：App 里靠它知道安全区。SDK 没加载到或者不在 App 里，页面照常可用 */
export function fitToy() {
  if (!TOY) return;
  preview();
  if (sdk()) { connect(); return; }
  document.querySelector('script[src*="toy-sdk"]')?.addEventListener('load', connect, { once: true });
}

/** 在 B 站 App 里请它转成横屏；不成功也没关系，画面会自己转过来 */
export async function landscape() {
  const toy = sdk();
  if (!TOY || !PHONE || !toy?.setContainerMode) return;
  try {
    if (toy.isSupport && !(await toy.isSupport('setContainerMode'))) return;
    await toy.setContainerMode({ orientation: 'landscape', immersive: true });
    use(await toy.getContainerState?.());
  } catch { /* 旧版 App 或网页端 */ }
}
