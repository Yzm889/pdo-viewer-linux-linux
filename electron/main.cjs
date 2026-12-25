// PDO Viewer — Electron 主进程
const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');   // 前端文件在上一级目录

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#1b1b1f',
    title: 'PDO Viewer',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.loadFile(path.join(ROOT, 'index.html'));
  win.on('closed', () => { win = null; });
}

// 命令行传入的 .pdo 文件（渲染进程启动后主动来取）
let startupFile = null;
function openFromArgv(argv) {
  const file = argv.find(a => a.toLowerCase().endsWith('.pdo') && fs.existsSync(a));
  if (file) startupFile = file;
}
// 渲染进程启动后调用：取待打开的启动文件（取一次就清掉）
ipcMain.handle('get-startup-file', async () => {
  const f = startupFile;
  startupFile = null;
  return f;
});

// IPC：选文件
ipcMain.handle('dialog-open-pdo', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: '打开 PDO 文件',
    filters: [{ name: 'Pepakura PDO', extensions: ['pdo'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

// IPC：读取文件（返回 ArrayBuffer）
ipcMain.handle('read-file', async (_e, filePath) => {
  try {
    const buf = fs.readFileSync(filePath);
    return { name: path.basename(filePath), data: buf };
  } catch (err) {
    return { error: err.message };
  }
});

const menu = Menu.buildFromTemplate([
  {
    label: '文件',
    submenu: [
      { label: '打开…', accelerator: 'CmdOrCtrl+O', click: () => win && win.webContents.send('menu-open') },
      { type: 'separator' },
      { role: 'quit', label: '退出' },
    ],
  },
  {
    label: '视图',
    submenu: [
      { role: 'reload', label: '刷新' },
      { role: 'toggleDevTools', label: '开发者工具' },
      { type: 'separator' },
      { role: 'resetZoom', label: '重置缩放' },
      { role: 'zoomIn', label: '放大' },
      { role: 'zoomOut', label: '缩小' },
      { role: 'togglefullscreen', label: '全屏' },
    ],
  },
]);
Menu.setApplicationMenu(menu);

app.whenReady().then(() => {
  createWindow();
  openFromArgv(process.argv);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// 支持「用此应用打开」系统集成（文件关联）
app.on('open-file', (e, filePath) => {
  e.preventDefault();
  if (win) win.webContents.send('open-pdo', filePath);
});
