// 桌面版外壳：把打包好的网页放进独立窗口
const { app, BrowserWindow, Menu, ipcMain, net, powerSaveBlocker, protocol, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, 'web');
const HOME = 'game://run/index.html';

// 双显卡的笔记本优先用独立显卡；声音不必等第一次点击
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
protocol.registerSchemesAsPrivileged([{ scheme: 'game', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

/** 记住窗口大小和是否全屏 */
const store = () => path.join(app.getPath('userData'), 'window.json');
function load() {
  try {
    const s = JSON.parse(fs.readFileSync(store(), 'utf8'));
    if (Number.isFinite(s.width) && Number.isFinite(s.height)) return { width: Math.max(960, Math.round(s.width)), height: Math.max(600, Math.round(s.height)), full: s.full === true, max: s.max === true };
  } catch { /* 第一次打开 */ }
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  return { width: Math.min(1600, Math.round(width * 0.86)), height: Math.min(900, Math.round(height * 0.86)), full: false, max: false };
}

let win = null;
function open() {
  const s = load();
  win = new BrowserWindow({
    width: s.width, height: s.height, minWidth: 960, minHeight: 600, useContentSize: true,
    title: 'RUN', backgroundColor: '#12161a', show: false, fullscreen: s.full, autoHideMenuBar: true,
    icon: process.platform === 'linux' ? path.join(__dirname, 'icon.png') : undefined,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: true, spellcheck: false },
  });
  if (s.max && !s.full) win.maximize();
  win.once('ready-to-show', () => win.show());
  const tell = () => win?.webContents.send('fullscreen', win.isFullScreen());
  win.on('enter-full-screen', tell);
  win.on('leave-full-screen', tell);
  win.on('close', () => {
    const { width, height } = win.getNormalBounds();
    try { fs.writeFileSync(store(), JSON.stringify({ width, height, full: win.isFullScreen(), max: win.isMaximized() })); } catch { /* 存不下就算了 */ }
  });
  win.on('closed', () => { win = null; });
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e, url) => { if (!url.startsWith('game://run/')) e.preventDefault(); });
  wc.on('before-input-event', (e, k) => {
    if (k.type !== 'keyDown' || k.isAutoRepeat) return;
    if (k.key === 'F11' || (k.key === 'Enter' && k.alt)) { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
  });
  // 只允许游戏用得到的权限：锁定鼠标、全屏
  const ok = new Set(['pointerLock', 'fullscreen', 'keyboardLock']);
  wc.session.setPermissionRequestHandler((_w, p, done) => done(ok.has(p)));
  wc.session.setPermissionCheckHandler((_w, p) => ok.has(p));
  win.loadURL(HOME);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  Menu.setApplicationMenu(null);
  ipcMain.on('quit', () => app.quit());
  ipcMain.on('fullscreen', (_e, on) => win?.setFullScreen(!!on));
  ipcMain.handle('is-fullscreen', () => !!win?.isFullScreen());
  app.whenReady().then(() => {
    protocol.handle('game', async (req) => {
      const file = path.normalize(path.join(ROOT, decodeURIComponent(new URL(req.url).pathname)));
      if (file !== ROOT && !file.startsWith(ROOT + path.sep)) return new Response('', { status: 403 });
      try { return await net.fetch(pathToFileURL(file).toString()); } catch { return new Response('', { status: 404 }); }
    });
    // 用手柄玩时别让屏幕自己熄灭
    powerSaveBlocker.start('prevent-display-sleep');
    open();
  });
  app.on('window-all-closed', () => app.quit());
}
