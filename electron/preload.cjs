// PDO Viewer — Electron 预加载
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pdoDesktop', {
  isElectron: true,
  // 打开文件对话框 → 返回路径
  chooseFile: () => ipcRenderer.invoke('dialog-open-pdo'),
  // 读取文件 → {name, data(Uint8Array), error}
  readFile: async (filePath) => {
    const r = await ipcRenderer.invoke('read-file', filePath);
    if (r.error) return r;
    return { name: r.name, data: r.data };
  },
  // 主进程推送「打开某个 pdo」（命令行/文件关联）
  onOpenPdo: (cb) => ipcRenderer.on('open-pdo', (_e, p) => cb(p)),
  // 菜单「打开」
  onMenuOpen: (cb) => ipcRenderer.on('menu-open', () => cb()),
});
