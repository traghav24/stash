const { contextBridge, ipcRenderer, webUtils } = require("electron");

const on = (channel) => (fn) => {
  const handler = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld("stash", {
  list: () => ipcRenderer.invoke("items:list"),
  capture: (input) => ipcRenderer.invoke("items:capture", input),
  captureClipboardImage: (note) => ipcRenderer.invoke("items:captureClipboardImage", note),
  update: (id, patch) => ipcRenderer.invoke("items:update", id, patch),
  archive: (id) => ipcRenderer.invoke("items:archive", id),
  reenrich: (id) => ipcRenderer.invoke("items:reenrich", id),
  sortAll: () => ipcRenderer.invoke("items:sortAll"),
  onSortProgress: on("sort:progress"),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSettings: (patch) => ipcRenderer.invoke("settings:set", patch),
  readClipboard: () => ipcRenderer.invoke("clipboard:read"),
  openMain: (nav) => ipcRenderer.invoke("app:openMain", nav),
  petPeek: () => ipcRenderer.invoke("pet:peek"),
  pinsList: () => ipcRenderer.invoke("pins:list"),
  viewPin: (file, link) => ipcRenderer.invoke("pin:view", file, link),
  closeViewer: () => ipcRenderer.send("pin:closeViewer"),
  onPinsChanged: on("pins:changed"),
  onNavigate: on("ui:navigate"),
  openExternal: (url) => ipcRenderer.invoke("app:openExternal", url),
  reveal: (p) => ipcRenderer.invoke("app:reveal", p),
  openFile: (p) => ipcRenderer.invoke("app:openFile", p),
  filePath: (file) => webUtils.getPathForFile(file),
  petMoveBy: (dx, dy) => ipcRenderer.send("pet:moveBy", dx, dy),
  petSetOpen: (open, resume) => ipcRenderer.send("pet:setOpen", open, resume),
  petWander: () => ipcRenderer.send("pet:wander"),
  petFit: (w, h, dogWidthWithPadding, hasCard) => ipcRenderer.send("pet:fit", w, h, dogWidthWithPadding, hasCard),
  petBubble: (r) => ipcRenderer.send("pet:bubble", r),
  petPauseWalk: () => ipcRenderer.send("pet:pauseWalk"),
  petStopWalk: () => ipcRenderer.send("pet:stopWalk"),
  onWalk: on("pet:walk"),
  onEdge: on("pet:edge"),
  onDogOffset: on("pet:dogOffset"),
  petDropped: () => ipcRenderer.send("pet:dropped"),
  onHover: on("pet:hover"),
  onItemsChanged: on("items:changed"),
  onSettingsChanged: on("settings:changed"),
  onQuickCapture: on("pet:quickCapture"),
  onFed: on("pet:fed"),
  updateStatus: () => ipcRenderer.invoke("update:status"),
  checkUpdate: () => ipcRenderer.invoke("update:check"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  onUpdate: on("update:status"),
  isElectron: true,
});
