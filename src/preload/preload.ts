import { contextBridge, ipcRenderer, webUtils } from "electron";
import { CHANNELS, type MigratorApi } from "../shared/ipc";

const api: MigratorApi = {
  openFile: () => ipcRenderer.invoke(CHANNELS.open),
  readFile: (path) => ipcRenderer.invoke(CHANNELS.read, path),
  globalConfigs: () => ipcRenderer.invoke(CHANNELS.global),
  saveFile: (request) => ipcRenderer.invoke(CHANNELS.save, request),
  pathForFile: (file) => webUtils.getPathForFile(file),
  platform: process.platform,
};

contextBridge.exposeInMainWorld("migrator", api);
