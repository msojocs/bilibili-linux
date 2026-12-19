import { app } from "electron";
import { createBilibiliServer } from "./common/bilibili";
import { electronOverwrite, hookIsPackaged, initializeGlobalData, nodeJsOverWrite, parseElectronFlag, registerExtension, registerIpcHandle, registerProtocol, replaceBrowserWindow } from "./common/electron-tool";
import { registerGithubUpdater } from "./common/update";
import { createLogger, Logger } from "../common/log";
(() => {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }

  const log = createLogger('Index')
  Logger.moduleName = 'Index'
  parseElectronFlag()
  hookIsPackaged()
  initializeGlobalData()
  createBilibiliServer()
  replaceBrowserWindow()
  electronOverwrite()
  nodeJsOverWrite()
  registerIpcHandle()
  // 接管检查更新（数据源换成 GitHub Release），必须在官方主代码 require electron-updater 之前
  registerGithubUpdater()
  // 加载主代码
  module.require("./main/app.js")
  // 启动app
  app.whenReady().then(() => {
    registerProtocol()
    registerExtension()
    global.bootstrapBiliApp();
  });
  // https://github.com/msojocs/bilibili-linux/issues/147
  process.on("uncaughtException", (err) => {
    log.error("uncaughtException", err);
  });
})()
