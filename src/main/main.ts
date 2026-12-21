import { BrowserWindow, app, dialog, ipcMain, shell } from "electron";
import path from "node:path";
import { CHANNELS, type OpenResult, type SaveRequest, type SaveResult } from "../shared/ipc";
import { findGlobalConfigs, readConfigFile, suggestOutputPath, writeWithBackup } from "./files";

let mainWindow: BrowserWindow | null = null;

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 600,
    title: "OpenCode config migrator",
    show: false,
    backgroundColor: "#eef0f4",
    webPreferences: {
      preload: path.join(__dirname, "../preload/preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  win.once("ready-to-show", () => win.show());

  // The renderer is a single local page: never navigate away or open new windows in-app.
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  void win.loadFile(path.join(__dirname, "../renderer/index.html"));
  win.on("closed", () => {
    mainWindow = null;
  });
  mainWindow = win;
}

function registerIpc() {
  ipcMain.handle(CHANNELS.open, async (): Promise<OpenResult> => {
    const options = {
      title: "Open opencode.json",
      properties: ["openFile" as const],
      filters: [{ name: "OpenCode config", extensions: ["json", "jsonc"] }],
    };
    const res = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
    const picked = res.filePaths[0];
    if (res.canceled || !picked) return { ok: true, canceled: true };
    try {
      return { ok: true, file: await readConfigFile(picked) };
    } catch (err) {
      return { ok: false, error: message(err) };
    }
  });

  ipcMain.handle(CHANNELS.read, async (_e, filePath: unknown): Promise<OpenResult> => {
    try {
      return { ok: true, file: await readConfigFile(filePath) };
    } catch (err) {
      return { ok: false, error: message(err) };
    }
  });

  ipcMain.handle(CHANNELS.global, () => findGlobalConfigs());

  ipcMain.handle(CHANNELS.save, async (_e, request: SaveRequest): Promise<SaveResult> => {
    if (!request || typeof request.content !== "string") return { ok: false, error: "Nothing to save." };
    const sourcePath = typeof request.sourcePath === "string" ? request.sourcePath : undefined;
    const options = {
      title: "Save migrated config",
      defaultPath: suggestOutputPath(sourcePath),
      filters: [{ name: "OpenCode config", extensions: ["json", "jsonc"] }],
    };
    const res = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
    if (res.canceled || !res.filePath) return { ok: true, canceled: true };
    try {
      const { backupPath } = await writeWithBackup(res.filePath, request.content);
      return { ok: true, path: res.filePath, backupPath };
    } catch (err) {
      return { ok: false, error: message(err) };
    }
  });
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
