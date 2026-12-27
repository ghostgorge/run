import { t } from './core/lang';
import '@fontsource/zcool-qingke-huangyou/400.css';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import './ui/style.css';
import { SPOKEN } from './core/edition';
import { settings } from './core/settings';
import { Game } from './game/Game';

// 没带人声的包，等同于在设置里关掉配音：电台只响提示音，字幕照常
if (!SPOKEN) settings.voice = false;

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const label = () => document.querySelector('.loading p');
try {
  const game = new Game(canvas);
  Object.assign(window, { __run: game });
  await game.load();
} catch (e) {
  console.error(e);
  const p = label();
  if (p) {
    p.className = 'fail';
    p.textContent = e instanceof Error && /webgl/i.test(e.message)
      ? t('这个浏览器打不开 3D 画面。请换用最新版 Chrome 或 Edge，并在浏览器设置里打开“硬件加速”。')
      : t('启动失败：{0}', e instanceof Error ? e.message : String(e));
  }
}
