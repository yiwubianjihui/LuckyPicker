// YBH幸运摇人器 Linux 桌面应用（Electron 壳）
const { app, BrowserWindow, shell } = require('electron');
const path = require('path');

function openExternal(url) {
  if (!/^https?:\/\//i.test(url)) return;
  shell.openExternal(url).catch(error => console.error('无法打开外部链接', error.message));
}

function createWindow() {
  const win = new BrowserWindow({
    width: 920,
    height: 860,
    minWidth: 640,
    minHeight: 700,
    autoHideMenuBar: true,
    title: 'YBH幸运摇人器',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    openExternal(url);
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}

app.commandLine.appendSwitch('class', 'lucky-picker');
app.whenReady().then(createWindow);

app.on('window-all-closed', function () {
  app.quit();
});
