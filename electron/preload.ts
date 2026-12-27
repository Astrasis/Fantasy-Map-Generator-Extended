import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("electron", {
  isElectron: true,
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node
  },
  getMcpEnabled: (): Promise<boolean> => ipcRenderer.invoke("fmg:mcp-status"),
  onMcpStateChange: (listener: (enabled: boolean) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, enabled: boolean) => listener(Boolean(enabled));
    ipcRenderer.on("fmg:mcp-state", handler);
    return () => ipcRenderer.off("fmg:mcp-state", handler);
  }
});
