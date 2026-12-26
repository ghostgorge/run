// 把上一级打包好的网页（npm run build 的 dist）放进桌面版
import { cpSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
if (!existsSync(here('../dist/index.html'))) { console.error('先在上一级目录运行 npm run build'); process.exit(1); }
rmSync(here('web'), { recursive: true, force: true });
cpSync(here('../dist'), here('web'), { recursive: true });
