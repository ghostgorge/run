import { t } from './core/lang';
import '@fontsource/zcool-qingke-huangyou/400.css';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import './ui/style.css';
import { Game } from './game/Game';
import { fitToy } from './core/toy';

const canvas = document.getElementById('stage') as HTMLCanvasElement;
void fitToy(document.getElementById('ui')!);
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
