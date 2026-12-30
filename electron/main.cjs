const { app, BrowserWindow, ipcMain, globalShortcut, clipboard, screen, shell, protocol, net, desktopCapturer, systemPreferences, nativeImage } = require("electron");
const { execFile } = require("child_process");
const { pathToFileURL } = require("url");
const path = require("path");
const fs = require("fs");
const http = require("http");
const store = require("./store.cjs");
const { enrich, sortAll, resetAi, dogComment, aiAvailable } = require("./enrich.cjs");
const pins = require("./pins.cjs");
const updater = require("./updater.cjs");

// Keep the quote board fresh: on start, twice a day, and when you change the link.
async function syncPins(force = false) {
  try {
    const before = pins.readPins().fetchedAt;
    const data = await pins.sync(force);
    if (data.fetchedAt !== before) broadcast("pins:changed");
  } catch (e) {
    console.warn("[stash] quote board:", e.message);
  }
}

const DEV = !!process.env.STASH_DEV;
const PORT = 47123; // the Dia extension posts captures here
const PET = { small: { w: 140, h: 150 } }; // the window then resizes itself to fit what is showing

// Saved images are served to the windows as stash-media://m/<file>
protocol.registerSchemesAsPrivileged([{ scheme: "stash-media", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let mainWin = null;
let petWin = null;
let panelWin = null;
let panelLayout = null;
let nextPanelId = 0;
let quoteWin = null;
let hoverQuote = null;
let nextQuoteId = 0;
let pendingPetBounds = null;
let pendingPetPosition = null;
let nextPetPositionId = 0;
let petDragPosition = null;
let petWindowShift = { x: 0, y: 0 };
let dogOffsetX = 0;

function load(win, page, query = {}) {
  if (DEV) {
    const url = new URL(page, "http://localhost:5173/");
    url.search = new URLSearchParams(query);
    win.loadURL(url.href);
  } else win.loadFile(path.join(__dirname, "..", "dist", page), { query });
}

function broadcast(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, payload);
}

// Surface errors from the windows in the terminal, so bugs aren't silent.
function pipeErrors(win, name) {
  win.webContents.on("console-message", (e) => {
    if (e.level === "error") console.error(`[${name}] ${e.message}`);
  });
  win.webContents.on("render-process-gone", (_e, d) => console.error(`[${name}] renderer gone: ${d.reason}`));
  win.webContents.on("did-fail-load", (_e, code, desc) => console.error(`[${name}] failed to load: ${desc} (${code})`));
}

function createMain() {
  mainWin = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 520,
    titleBarStyle: "hiddenInset",
    backgroundColor: "#f4efe6",
    webPreferences: { preload: path.join(__dirname, "preload.cjs") },
  });
  pipeErrors(mainWin, "main");
  load(mainWin, "index.html");
  mainWin.on("closed", () => (mainWin = null));
}

function createPet() {
  const { workArea } = screen.getPrimaryDisplay();
  pendingPetBounds = null;
  pendingPetPosition = null;
  petDragPosition = null;
  petWindowShift = { x: 0, y: 0 };
  dogOffsetX = 0;
  petWin = new BrowserWindow({
    width: PET.small.w,
    height: PET.small.h,
    x: workArea.x + workArea.width - PET.small.w - 24,
    y: workArea.y + workArea.height - PET.small.h - 8, // starts on the bottom edge, where it walks
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    show: false, // shown once ready, then pinned to every desktop
    webPreferences: { preload: path.join(__dirname, "preload.cjs") },
  });
  petWin.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (url !== "about:blank" || frameName !== "stash-pet-panel") return { action: "deny" };
    return { action: "allow", overrideBrowserWindowOptions: {
      width: 1, height: 1, frame: false, transparent: true, resizable: false, alwaysOnTop: true,
      acceptFirstMouse: true, hasShadow: false, show: false, skipTaskbar: true, fullscreenable: false,
      webPreferences: { backgroundThrottling: false },
    } };
  });
  petWin.webContents.on("did-create-window", (win) => {
    panelWin = win;
    win.on("closed", () => {
      if (panelWin !== win) return;
      panelWin = null;
      panelLayout = null;
    });
    win.on("blur", () => setImmediate(() => {
      if (panelWin !== win || !petIsOpen || !panelLayout?.ready || !win.isVisible() || win.isFocused()) return;
      if (petWin.isFocused() && cursorOnDog(screen.getCursorScreenPoint(), petBoundsForLayout())) return;
      petWin.webContents.send("pet:panelBlur");
    }));
    pipeErrors(win, "pet panel");
  });
  petWin.once("ready-to-show", () => {
    pinToAllDesktops();
    petWin.showInactive(); // appear without stealing focus from what you're doing
    pinToAllDesktops();
  });
  pipeErrors(petWin, "pet");
  load(petWin, "pet.html");
}

// The dog lives on every normal desktop (Space), but stays out of full-screen ones, so
// it disappears while you watch something full screen and comes back when you leave.
// macOS only honours this once the window is on screen, so it's applied after showing
// and then checked every few seconds in case anything resets it.
function pinToAllDesktops(win = petWin) {
  if (!win || win.isDestroyed()) return;
  win.setAlwaysOnTop(true, "floating");
  // skipTransformProcessType: don't briefly hide and restore the Dock icon, which can undo the pin
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false, skipTransformProcessType: true });
}

// The panel holds the editor and speech bubbles without changing the dog's native surface.
function panelPlacement(width, height, b = petBoundsForLayout()) {
  const area = screen.getDisplayMatching(b).workArea;
  const top = b.y + 16;
  const bottom = b.y + b.height - 4;
  const roomAbove = top - area.y;
  const roomBelow = area.y + area.height - bottom;
  const maxWidth = Math.min(area.width, 600);
  const maxHeight = Math.min(area.height, 600, Math.max(roomAbove, roomBelow, 60));
  width = Math.min(maxWidth, Math.ceil(width));
  height = Math.min(maxHeight, Math.ceil(height));
  const x = petEdge === "left" ? b.x : b.x + b.width - width;
  const y = height <= roomAbove ? top - height : bottom;
  return { bounds: { ...positionInWorkArea(x, y, width, height, area), width, height }, maxWidth, maxHeight };
}

function hidePetPanel() {
  panelLayout = null;
  if (panelWin?.isVisible()) panelWin.hide();
}

function followPetWithPanel() {
  if (!panelLayout || !panelWin?.isVisible()) return;
  const { width, height } = panelWin.getBounds();
  const next = panelPlacement(width, height).bounds;
  panelWin.setPosition(next.x, next.y);
}

ipcMain.on("pet:panelHide", (e) => {
  if (e.sender === petWin?.webContents) hidePetPanel();
});

ipcMain.on("pet:panelFit", (e, width, height, capture) => {
  if (e.sender !== petWin?.webContents || !panelWin || !petWin.isVisible()) return;
  if (![width, height].every(Number.isFinite) || width <= 0 || height <= 0) return;
  capture = !!capture;
  const next = panelPlacement(width, height);
  if (panelLayout?.capture !== capture && panelWin.isVisible()) panelWin.hide();
  if (!panelLayout || panelLayout.capture !== capture || !sameBounds(panelLayout.bounds, next.bounds)) {
    const ready = panelLayout?.capture === capture && panelLayout.ready;
    panelLayout = { id: ++nextPanelId, capture, ready, ...next };
  }
  if (!sameBounds(panelWin.getBounds(), next.bounds)) panelWin.setBounds(next.bounds);
  // A hidden native surface can defer its viewport update. Show it transparent and
  // noninteractive until the renderer has fit the card or bubble into that viewport.
  if (!panelWin.isVisible()) {
    panelLayout.ready = false;
    panelWin.setFocusable(false);
    panelWin.setIgnoreMouseEvents(true);
    panelWin.showInactive();
    pinToAllDesktops(panelWin);
  }
  petWin.webContents.send("pet:panelLayout", { ...panelLayout, maxWidth: next.maxWidth, maxHeight: next.maxHeight });
});

ipcMain.on("pet:panelReady", (e, id) => {
  if (e.sender !== petWin?.webContents || id !== panelLayout?.id || !panelWin || !petWin.isVisible()) return;
  if (panelLayout.ready) return;
  if (panelLayout.capture && !petWin.isFocused() && !panelWin.isFocused()) {
    // Focus moved elsewhere while the capture panel was opening.
    hidePetPanel();
    petWin.webContents.send("pet:panelBlur", { opening: true });
    return;
  }
  panelLayout.ready = true;
  panelWin.setIgnoreMouseEvents(false);
  panelWin.setFocusable(panelLayout.capture);
  if (panelLayout.capture) panelWin.focus();
});

// Hover quotes have their own surface so the dog's window never moves or resizes to display one.
function createQuoteWindow() {
  quoteWin = new BrowserWindow({
    width: 1,
    height: 1,
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    alwaysOnTop: true,
    focusable: false,
    acceptFirstMouse: true,
    skipTaskbar: true,
    fullscreenable: false,
    show: false,
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), backgroundThrottling: false },
  });
  quoteWin.once("closed", () => { quoteWin = null; });
  pipeErrors(quoteWin, "hover quote");
  load(quoteWin, "pet.html", { hoverQuote: "1" });
}

function hideHoverQuote() {
  if (!hoverQuote) return;
  hoverQuote = null;
  if (quoteWin && !quoteWin.isDestroyed()) {
    quoteWin.hide();
    quoteWin.webContents.send("quote:content", null);
  }
}

ipcMain.on("pet:showQuote", (e, quote) => {
  if (e.sender !== petWin?.webContents) return;
  if (!quote || !petHover || petIsOpen || !petWin.isVisible()) return hideHoverQuote();
  hoverQuote = { id: ++nextQuoteId, quote };
  if (quoteWin) quoteWin.webContents.send("quote:content", hoverQuote);
  else createQuoteWindow();
});

ipcMain.handle("quote:initial", (e) => e.sender === quoteWin?.webContents ? hoverQuote : null);
ipcMain.on("quote:fit", (e, id, width, height) => {
  if (e.sender !== quoteWin?.webContents || id !== hoverQuote?.id || !petWin?.isVisible()) return;
  if (![width, height].every(Number.isFinite) || width <= 0 || height <= 0) return;
  const b = petBoundsForLayout();
  const area = screen.getDisplayMatching(b).workArea;
  width = Math.min(area.width, Math.ceil(width));
  height = Math.min(area.height, Math.ceil(height));
  const preferredX = petEdge === "left" ? b.x : b.x + b.width - width - 22;
  const above = b.y + 18 - height;
  const below = b.y + b.height - 4;
  const preferredY = above >= area.y || below + height > area.y + area.height ? above : below;
  const x = Math.max(area.x, Math.min(preferredX, area.x + area.width - width));
  const y = Math.max(area.y, Math.min(preferredY, area.y + area.height - height));
  const bounds = { x, y, width, height };
  hoverQuote.bounds = bounds;
  if (!sameBounds(quoteWin.getBounds(), bounds)) quoteWin.setBounds(bounds);
  quoteWin.webContents.send("pet:layout", { id, width, height });
});

ipcMain.on("quote:display", (e, id, width, height) => {
  if (e.sender !== quoteWin?.webContents || id !== hoverQuote?.id || !petWin?.isVisible()) return;
  const bounds = hoverQuote.bounds;
  if (!bounds || bounds.width !== width || bounds.height !== height || !sameBounds(quoteWin.getBounds(), bounds)) return;
  if (!quoteWin.isVisible()) {
    quoteWin.showInactive();
    pinToAllDesktops(quoteWin);
  }
});
// ---- hide while a video plays --------------------------------------------------
// Apps playing video ask macOS to keep the display awake (Dia/Chrome: "Video Wake Lock",
// Safari: "WebKit Media Playback", QuickTime, IINA, VLC, TV…). Music and podcasts don't.
// While any app holds that, the dog steps out of view; it's back when the video stops.
let hiddenForVideo = false;
const KEEP_AWAKE_TOOLS = /^(caffeinate|Amphetamine|KeepingYouAwake|Lungo|Theine|Caffeine|powerd|WindowServer|Stash)$/i;
// Lock names that mean "something is actually playing", as opposed to an app's idle timer.
const MEDIA_LOCK = /video|media|playback|playing|movie|coremedia|webkit|avfoundation/i;
const IDLE_TIMER = /idle ?timer|idletimer|keep ?awake|user activity/i;
// Players whose lock alone is enough, even if they aren't the app in front.
const VIDEO_APPS = /^(TV|IINA|VLC|QuickTime Player|Infuse|Netflix|Prime Video|Disney\+|Plex|mpv|Movist)/i;

// Is a video playing in the app you're looking at (or in a dedicated player)? Background
// apps holding the lock, like WhatsApp's idle timer, don't count.
function videoPlaying() {
  return new Promise((resolve) => {
    execFile("pmset", ["-g", "assertions"], { timeout: 4000 }, async (err, out) => {
      if (err || !out) return resolve(false);
      const holders = [];
      for (const line of out.split("\n")) {
        const m = /pid \d+\(([^)]+)\):.*\bPreventUserIdleDisplaySleep\b.*?named: "([^"]*)"/.exec(line);
        if (!m) continue;
        const proc = m[1].trim();
        const name = m[2];
        if (KEEP_AWAKE_TOOLS.test(proc) && !(process.env.STASH_DEBUG_VIDEO && proc === "caffeinate")) continue;
        if (IDLE_TIMER.test(name)) continue;
        if (!MEDIA_LOCK.test(name) && !VIDEO_APPS.test(proc) && !(process.env.STASH_DEBUG_VIDEO && proc === "caffeinate")) continue;
        holders.push(proc);
      }
      if (!holders.length) return resolve(false);
      const front = (await frontApp()) || "";
      const base = (s) => s.toLowerCase().replace(/ helper.*$| \(.*\)$/, "").trim();
      for (const proc of holders) {
        if (VIDEO_APPS.test(proc)) return resolve(proc);
        // Safari plays through WebKit's own processes; browsers through helpers named after them
        if (front && (base(proc) === base(front) || base(proc).startsWith(base(front)) || base(front).startsWith(base(proc)))) return resolve(proc);
        if (/safari/i.test(front) && /webkit/i.test(proc)) return resolve(proc);
        if (process.env.STASH_DEBUG_VIDEO && proc === "caffeinate") return resolve(proc);
      }
      resolve(false);
    });
  });
}
function watchForVideo() {
  const check = async () => {
    if (!petWin || petWin.isDestroyed()) return;
    const on = store.getSettings().hideForVideo !== false && !petIsOpen ? await videoPlaying() : false;
    if (on && !hiddenForVideo) {
      hiddenForVideo = true;
      stopWalk();
      hideHoverQuote();
      hidePetPanel();
      petWin.hide();
      if (process.env.STASH_DEBUG) console.log(`[stash] video playing in ${on}: dog hidden`);
    } else if (!on && hiddenForVideo) {
      hiddenForVideo = false;
      petWin.showInactive();
      pinToAllDesktops();
      if (process.env.STASH_DEBUG) console.log("[stash] video stopped: dog back");
    }
  };
  check();
  setInterval(check, 2500);
}

setInterval(() => {
  if (petWin && !petWin.isDestroyed() && petWin.isVisible() && !petWin.isVisibleOnAllWorkspaces()) pinToAllDesktops();
}, 3000);

// ---- capture ---------------------------------------------------------------

async function downloadImage(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`image download ${res.status}`);
  const type = res.headers.get("content-type") || "";
  const ext = (type.split("/")[1] || "png").split(";")[0].replace("jpeg", "jpg").replace("svg+xml", "svg");
  return store.saveMedia(Buffer.from(await res.arrayBuffer()), ext);
}

const MUSIC = /(open\.spotify\.com|music\.apple\.com|soundcloud\.com|youtube\.com\/watch|youtu\.be|music\.youtube\.com|bandcamp\.com)/i;
const URL_ONLY = /^https?:\/\/\S+$/i;
const IMG_URL = /\.(png|jpe?g|gif|webp|avif)(\?|$)/i;
const CODEISH = /[{};]\s*$|^\s*(const|let|function|def|import|class|<\w+|SELECT|#include)/m;

// Turns whatever arrived (drop, paste, extension) into a stored item.
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|heic|bmp|tiff?|svg)$/i;
const extOf = (name, fallback = "bin") => {
  const m = /\.([a-z0-9]{1,8})$/i.exec(name || "");
  return m ? m[1].toLowerCase() : fallback;
};
const extFromMime = (mime, fallback) =>
  ({ "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "application/pdf": "pdf" })[mime] || fallback;

// Keep a copy inside ~/Stash/media, so saves survive the original being moved or deleted.
function adoptFile(p) {
  if (!p) return null;
  if (path.dirname(p) === store.MEDIA) return p;
  return store.saveMedia(fs.readFileSync(p), extOf(p));
}

// Turns whatever arrived (paste, drop, file picker, extension) into a stored item.
async function capture(input) {
  let { type, content = "", note = "", source = null, filePath = null, imageUrl = null, title = "", dataUrl = null, bytes = null, fileName = null, mime = null } = input;
  content = (content || "").trim();
  note = (note || "").trim();

  // raw image or file data (pasted screenshots, files with no path on disk)
  if (dataUrl && !filePath) {
    const m = /^data:([^;]+);base64,(.*)$/s.exec(dataUrl);
    if (m) {
      filePath = store.saveMedia(Buffer.from(m[2], "base64"), extFromMime(m[1], "png"));
      type = type || "image";
    }
  }
  if (bytes && !filePath) {
    filePath = store.saveMedia(Buffer.from(bytes), extOf(fileName, extFromMime(mime, "bin")));
  }
  if (filePath) {
    fileName = fileName || path.basename(filePath); // remember the real name before copying
    try {
      filePath = adoptFile(filePath);
    } catch (e) {
      throw new Error(`couldn't read ${path.basename(filePath)}: ${e.message}`);
    }
    if (!type || type === "file" || type === "image") type = IMAGE_EXT.test(filePath) ? "image" : "file";
    if (type === "file" && !title) title = fileName;
  }

  // "check this out https://…" → a link, with the words as its note
  if (!type && !URL_ONLY.test(content)) {
    const m = content.match(/https?:\/\/\S+/);
    if (m && content.replace(m[0], "").trim().length <= 280) {
      const words = content.replace(m[0], " ").replace(/\s+/g, " ").trim();
      note = [words, note].filter(Boolean).join(" · ");
      content = m[0];
    }
  }

  if (!type) {
    if (imageUrl) type = "image";
    else if (URL_ONLY.test(content)) type = MUSIC.test(content) ? "music" : IMG_URL.test(content) ? "image" : "link";
    else if (CODEISH.test(content) && content.includes("\n")) type = "code";
    else type = "note";
  }
  if (type === "image" && !filePath) {
    const url = imageUrl || content;
    try {
      filePath = await downloadImage(url);
      source = source || url;
      content = "";
    } catch (e) {
      type = "link"; // keep the link rather than lose the save
    }
  }
  if ((type === "link" || type === "music") && !source) source = content;

  const item = store.add({ type, content, note, source, file: filePath, title, mime: mime || undefined });
  broadcast("items:changed");
  enrich(item).then(() => broadcast("items:changed")).catch(() => {});
  return item;
}

// Electron 45's clipboard is async (W3C style): read() gives ClipboardItems, getType() gives Blobs.
async function clipboardImage() {
  try {
    for (const item of await clipboard.read()) {
      const mime = item.types.find((t) => t.startsWith("image/"));
      if (mime) return { mime, buffer: Buffer.from(await (await item.getType(mime)).arrayBuffer()) };
    }
  } catch (e) {
    console.warn("[stash] clipboard read failed:", e.message);
  }
  return null;
}

// A file copied in Finder (⌘C on a PDF, say). Checked before images, because Finder
// also puts the file's icon on the clipboard as a picture.
async function clipboardFile() {
  try {
    for (const item of await clipboard.read()) {
      const t = item.types.find((x) => /public\.file-url|text\/uri-list/.test(x));
      if (!t) continue;
      const blob = await item.getType(t);
      const raw = (typeof blob === "string" ? blob : await blob.text()).split(/\r?\n/).find((l) => l.startsWith("file://"));
      if (!raw) continue;
      const p = require("url").fileURLToPath(raw.trim());
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return { path: p, name: path.basename(p) };
    }
  } catch (e) {
    console.warn("[stash] clipboard file read failed:", e.message);
  }
  return null;
}

async function readClipboard() {
  const file = await clipboardFile();
  if (file) return { kind: "file", ...file };
  const img = await clipboardImage();
  if (img) return { kind: "image", dataUrl: `data:${img.mime};base64,${img.buffer.toString("base64")}` };
  let text = "";
  try {
    text = await clipboard.readText();
  } catch {}
  return { kind: "text", text };
}

// ---- local server for the Dia / Chromium extension ---------------------------

function startServer() {
  const server = http.createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "content-type");
    if (req.method === "OPTIONS") return res.end();
    if (req.method === "GET" && req.url === "/ping") return res.end("stash");
    if (req.method !== "POST" || req.url !== "/capture") {
      res.statusCode = 404;
      return res.end();
    }
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      try {
        const p = JSON.parse(body || "{}");
        const item = await capture({
          type: p.kind === "image" ? "image" : p.kind === "selection" ? undefined : undefined,
          content: p.selection || p.linkUrl || p.pageUrl || "",
          imageUrl: p.srcUrl || null,
          source: p.pageUrl || null,
          title: p.kind === "page" ? p.pageTitle || "" : "",
          note: p.note || "",
        });
        if (petWin) petWin.webContents.send("pet:fed");
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, id: item.id }));
      } catch (e) {
        res.statusCode = 500;
        res.end(JSON.stringify({ ok: false, error: String(e.message || e) }));
      }
    });
  });
  server.on("error", (e) => console.warn("[stash] capture server:", e.message));
  server.listen(PORT, "127.0.0.1");
}

// ---- IPC -------------------------------------------------------------------

ipcMain.handle("items:list", () => store.list());
ipcMain.handle("items:capture", (_e, input) => capture(input));
ipcMain.handle("items:captureClipboardImage", async (_e, note) => {
  const img = await clipboardImage();
  if (!img) return null;
  const ext = (img.mime.split("/")[1] || "png").replace("jpeg", "jpg").replace("svg+xml", "svg");
  const filePath = store.saveMedia(img.buffer, ext);
  return capture({ type: "image", filePath, note });
});
ipcMain.handle("items:update", (_e, id, patch) => {
  const it = store.update(id, patch);
  broadcast("items:changed");
  return it;
});
ipcMain.handle("items:archive", (_e, id) => {
  store.archive(id);
  broadcast("items:changed");
});
// Settings ▸ Claude ▸ Sort everything: themes and tags for every save, with progress.
ipcMain.handle("items:sortAll", async () => {
  const res = await sortAll((p) => broadcast("sort:progress", p));
  broadcast("items:changed");
  return res;
});
ipcMain.handle("items:reenrich", async (_e, id) => {
  const it = store.get(id);
  if (it) await enrich(it);
  broadcast("items:changed");
});
ipcMain.handle("pins:list", () => pins.readPins().pins);

// Click a pin in the dog's bubble: see it big. One viewer at a time; Esc, a click,
// or clicking elsewhere closes it.
let viewerWin = null;
ipcMain.handle("pin:view", (_e, file, link) => {
  const name = path.basename(String(file || ""));
  const full = path.join(store.MEDIA, name);
  if (!name.startsWith("pin-") || !fs.existsSync(full)) return;
  const size = nativeImage.createFromPath(full).getSize();
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const maxW = area.width * 0.7;
  const maxH = area.height * 0.85;
  const scale = Math.min(maxW / (size.width || 1), maxH / (size.height || 1), 2.2); // big, but not blown up past 2.2x
  const w = Math.round((size.width || 474) * scale) + 24;
  const h = Math.round((size.height || 474) * scale) + 24 + 30;
  if (viewerWin && !viewerWin.isDestroyed()) viewerWin.close();
  viewerWin = new BrowserWindow({
    width: w,
    height: h,
    x: Math.round(area.x + (area.width - w) / 2),
    y: Math.round(area.y + (area.height - h) / 2),
    frame: false,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: "#fffaf1",
    roundedCorners: true,
    webPreferences: { preload: path.join(__dirname, "preload.cjs") },
  });
  viewerWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  const q = `?src=${encodeURIComponent(name)}${link ? `&link=${encodeURIComponent(link)}` : ""}`;
  if (DEV) viewerWin.loadURL(`http://localhost:5173/viewer.html${q}`);
  else viewerWin.loadFile(path.join(__dirname, "..", "dist", "viewer.html"), { search: q.slice(1) });
  viewerWin.on("blur", () => viewerWin && !viewerWin.isDestroyed() && viewerWin.close());
  viewerWin.on("closed", () => (viewerWin = null));
});
ipcMain.on("pin:closeViewer", () => viewerWin && !viewerWin.isDestroyed() && viewerWin.close());
ipcMain.handle("settings:get", () => ({ ...store.getSettings(), apiKey: undefined, hasKey: !!store.getSettings().apiKey, ai: aiAvailable(), root: store.ROOT }));
ipcMain.handle("settings:set", (_e, patch) => {
  store.setSettings(patch);
  if ("openAtLogin" in patch) applyLoginItem();
  if ("quoteBoard" in patch) syncPins(true);
  if ("apiKey" in patch) resetAi();
  broadcast("settings:changed");
});
ipcMain.handle("clipboard:read", () => readClipboard());
ipcMain.handle("update:status", () => updater.status());
ipcMain.handle("update:check", () => updater.check({ manual: true }));
ipcMain.handle("update:install", () => updater.install({ relaunch: true }) && app.quit());
ipcMain.handle("app:openMain", (_e, nav) => {
  const fresh = !mainWin;
  if (fresh) createMain();
  else mainWin.show();
  mainWin.focus();
  if (nav) {
    const send = () => mainWin && mainWin.webContents.send("ui:navigate", nav);
    fresh ? mainWin.webContents.once("did-finish-load", () => setTimeout(send, 200)) : send();
  }
});
ipcMain.handle("app:openExternal", (_e, url) => /^https?:\/\//.test(url) && shell.openExternal(url));
ipcMain.handle("app:reveal", (_e, p) => shell.showItemInFolder(p));
// Only opens files Stash itself saved, never arbitrary paths.
ipcMain.handle("app:openFile", (_e, p) => path.dirname(path.resolve(p)) === store.MEDIA && shell.openPath(p));

// The pet moves itself (a CSS drag region would swallow drops).
// ---- the dog wanders along whatever height you left it at --------------------
let walkTimer = null;
let petIsOpen = false;
let restartWalk = null;
let resumeAfterCard = false;

function pauseWalk() {
  if (!walkTimer) return;
  clearInterval(walkTimer);
  walkTimer = null;
  if (petWin && !petWin.isDestroyed()) petWin.webContents.send("pet:walk", { walking: false });
}

function stopWalk() {
  pauseWalk();
  restartWalk = null;
  resumeAfterCard = false;
}

const BOTTOM_GAP = 8; // how far above the Dock / screen edge the dog walks
const WALL_GAP = 4; // how close to the screen's sides it climbs
const WALK_SPEED = 1.1; // px per frame (~70px a second): an easy trot
const RUN_SPEED = 3.4; // px per frame (~200px a second): zoomies
const bottomYFor = (b, area) => area.y + area.height - b.height - BOTTOM_GAP;
const leftXFor = (b, area) => area.x + WALL_GAP;
const rightXFor = (b, area) => area.x + area.width - b.width - WALL_GAP;

function sameBounds(a, b) {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function petBoundsForLayout() {
  const actual = petWin.getBounds();
  if (pendingPetBounds && sameBounds(actual, pendingPetBounds)) pendingPetBounds = null;
  return pendingPetBounds ?? actual;
}

function positionInWorkArea(x, y, width, height, area) {
  return {
    x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
  };
}

function positionWhileCarrying(x, y, width, height, area) {
  // Keep the same edge spacing while carrying as when the dog settles.
  const sideInset = Math.min(WALL_GAP, Math.max(0, Math.floor((area.width - width) / 2)));
  const bottomInset = Math.min(BOTTOM_GAP, Math.max(0, area.height - height));
  return positionInWorkArea(x, y, width, height, {
    x: area.x + sideInset,
    y: area.y,
    width: area.width - 2 * sideInset,
    height: area.height - bottomInset,
  });
}

function positionPet(x, y, area) {
  const b = petWin.getBounds();
  const next = positionInWorkArea(x, y, b.width, b.height, area);
  const pending = pendingPetPosition;
  if (pending) {
    pending.bounds = { ...pending.bounds, ...next };
    pendingPetBounds = pending.bounds;
  } else pendingPetBounds = null;
  const safe = pending ? positionInWorkArea(next.x, next.y, pending.surfaceWidth, pending.surfaceHeight, area) : next;
  if (b.x !== safe.x || b.y !== safe.y) petWin.setPosition(safe.x, safe.y);
  followPetWithPanel();
}

// Which surface the dog is on: the bottom edge, the left or right wall, or "free"
// (somewhere you dropped it). The dog's page turns the drawing to match.
let petEdge = "bottom";
function setEdge(edge) {
  if (edge === petEdge) return;
  petEdge = edge;
  if (petWin && !petWin.isDestroyed()) petWin.webContents.send("pet:edge", edge);
}
function edgeAt(b, area, slack = 40) {
  if (Math.abs(b.x - leftXFor(b, area)) <= slack && b.y < bottomYFor(b, area) - slack) return "left";
  if (Math.abs(b.x - rightXFor(b, area)) <= slack && b.y < bottomYFor(b, area) - slack) return "right";
  if (Math.abs(b.y - bottomYFor(b, area)) <= slack) return "bottom";
  return "free";
}

// Plan a stroll as a few straight legs: along the bottom, around a corner, up or
// down a wall. Sometimes it climbs a side, sometimes it comes back down.
function planRoute(b, area) {
  const edge = edgeAt(b, area);
  const minX = area.x + 8;
  const maxX = rightXFor(b, area) - 4;
  const top = area.y + 40;
  const wallY = () => Math.round(top + Math.random() * Math.max(60, bottomYFor(b, area) - 160 - top)); // somewhere up the wall
  const legs = [];
  if (edge === "free") legs.push({ edge: "bottom", fall: true });
  if (edge === "bottom" || edge === "free") {
    const r = Math.random();
    const zoomies = store.getSettings().zoomies ?? 0.2; // Settings ▸ The dog ▸ Zoomies
    const climbs = store.getSettings().climbs !== false; // Settings ▸ The dog ▸ Climbs the walls
    if (r < zoomies && climbs) {
      // zoomies: sprint to a corner, race up the wall and down, across to the other
      // corner, up and down that wall too, then trot back towards where it started
      const startX = Math.max(minX, Math.min(maxX, b.x));
      const first = startX - minX < maxX - startX ? "left" : "right";
      const second = first === "left" ? "right" : "left";
      const cornerX = (side) => (side === "left" ? minX : maxX);
      const high = top + 20;
      legs.push({ edge: "bottom", axis: "x", to: cornerX(first), run: true });
      legs.push({ edge: first, axis: "y", to: high, run: true });
      legs.push({ edge: first, axis: "y", to: "floor", run: true });
      legs.push({ edge: "bottom", axis: "x", to: cornerX(second), run: true });
      legs.push({ edge: second, axis: "y", to: high, run: true });
      legs.push({ edge: second, axis: "y", to: "floor", run: true });
      legs.push({ edge: "bottom", axis: "x", to: startX }); // cool-down trot home
    } else if (climbs && r < zoomies + 0.2) {
      // run to a corner and climb that side
      const side = Math.random() < 0.5 ? "left" : "right";
      legs.push({ edge: "bottom", axis: "x", to: side === "left" ? minX : maxX });
      legs.push({ edge: side, axis: "y", to: wallY() });
    } else if (r < zoomies + 0.45) {
      // trot all the way to the far end
      const toLeft = b.x - minX > maxX - b.x;
      legs.push({ edge: "bottom", axis: "x", to: toLeft ? minX : maxX });
    } else {
      // a wander of 200-700px
      const dist = 200 + Math.random() * 500;
      let dir = Math.random() < 0.5 ? -1 : 1;
      if (b.x + dir * dist > maxX || b.x + dir * dist < minX) dir = -dir;
      legs.push({ edge: "bottom", axis: "x", to: Math.max(minX, Math.min(maxX, b.x + dir * dist)) });
    }
  } else {
    // on a wall: wander up or down it, or come back down and head along the bottom
    if (Math.random() < 0.45 && store.getSettings().climbs !== false) legs.push({ edge, axis: "y", to: wallY() }); // otherwise come straight down
    else {
      legs.push({ edge, axis: "y", to: "floor" });
      const dist = 200 + Math.random() * 500;
      legs.push({ edge: "bottom", axis: "x", to: edge === "left" ? Math.min(maxX, minX + dist) : Math.max(minX, maxX - dist) });
    }
  }
  return legs;
}

function wander() {
  if (!petWin || petWin.isDestroyed() || walkTimer || petDragPosition || petIsOpen || hiddenForVideo || petHover) return;
  const b = petBoundsForLayout();
  if (cursorOnDog(screen.getCursorScreenPoint(), b)) return;
  const area = screen.getDisplayMatching(b).workArea;
  const edge = edgeAt(b, area);
  if (area.width < 300) return;
  const legs = planRoute(b, area);
  if (process.env.STASH_DEBUG) console.log(`[stash] dog ${legs.some((l) => l.run) ? "RUNS" : "walks"} from ${edge} (${b.x},${b.y}): ${legs.map((l) => (l.fall ? "hop down" : `${l.edge} ${l.axis}→${Math.round(l.to) || l.to}`)).join(", ")}`);
  let i = 0;
  let pos = null; // exact position, kept as decimals between frames
  let fall = 2;
  let started = Date.now();
  let announced = -1;
  function stepWalk() {
    if (!petWin || petWin.isDestroyed()) return stopWalk();
    const leg = legs[i];
    if (!leg) return stopWalk();
    const nb = petWin.getBounds();
    const a = screen.getDisplayMatching(nb).workArea;
    const floor = bottomYFor(nb, a);
    if (leg.fall) {
      // a little hop down to the bottom edge, speeding up as it drops
      if (nb.y < floor - 1) {
        fall = Math.min(fall * 1.18, 28);
        return positionPet(nb.x, Math.round(Math.min(floor, nb.y + fall)), a);
      }
      i++;
      pos = null;
      return;
    }
    if (pos === null) pos = { x: nb.x, y: nb.y };
    const target = leg.to === "floor" ? floor : leg.to;
    const cur = leg.axis === "x" ? pos.x : pos.y;
    const d = target - cur;
    if (announced !== i) {
      // tell the page which way the dog faces for this leg
      announced = i;
      started = Date.now();
      setEdge(leg.edge);
      petWin.webContents.send("pet:walk", { walking: true, dir: Math.sign(d) || 1, edge: leg.edge, run: !!leg.run });
    }
    const pace = store.getSettings().walkSpeed ?? 1; // Settings ▸ The dog ▸ Walking pace
    const speed = (leg.run ? RUN_SPEED : WALK_SPEED) * pace;
    const limit = (Math.abs(d) / (speed * 60)) * 1000 + 8000;
    if (Math.abs(d) < 1 || Date.now() - started > limit) {
      i++;
      pos = null;
      if (i >= legs.length) return stopWalk();
      return;
    }
    const step = Math.sign(d) * Math.min(speed, Math.abs(d)); // sub-pixel steps, so slow still looks smooth
    if (leg.axis === "x") {
      pos.x += step;
      positionPet(Math.round(pos.x), floor, a);
    } else {
      pos.y += step;
      const x = leg.edge === "left" ? leftXFor(nb, a) : rightXFor(nb, a); // stuck to its wall
      positionPet(x, Math.round(pos.y), a);
    }
  }
  restartWalk = () => {
    pos = null;
    announced = -1;
    walkTimer = setInterval(stepWalk, 16);
  };
  restartWalk();
}

// When you put the dog down near an edge or a bottom corner, it settles there.
ipcMain.on("pet:dropped", () => {
  if (!petWin) return;
  petDragPosition = null;
  const b = petWin.getBounds();
  const area = screen.getDisplayMatching(b).workArea;
  const snapDistance = 60;
  const edge = edgeAt(b, area, snapDistance);
  if (edge === "left") positionPet(leftXFor(b, area), b.y, area);
  else if (edge === "right") positionPet(rightXFor(b, area), b.y, area);
  else if (edge === "bottom") {
    const left = leftXFor(b, area);
    const right = rightXFor(b, area);
    const corner = Math.abs(b.x - left) <= Math.abs(b.x - right) ? left : right;
    const x = Math.abs(b.x - corner) <= snapDistance ? corner : b.x;
    positionPet(x, bottomYFor(b, area), area);
  }
  setEdge(edge);
});

// Hover is decided here from the real cursor position. Mouse enter/leave events are
// unreliable on a window that resizes itself (macOS reports a false "leave" on every resize).
let petHover = false;
function cursorOnDog(p, b) {
  const size = store.getSettings().dogSize ?? 140; // the zone grows and shrinks with the dog
  const flat = { w: Math.round(size + 16), h: Math.round(size * 0.77 + 16) };
  const z = petEdge === "left" || petEdge === "right" ? { w: flat.h, h: flat.w + 4 } : flat;
  const zx = (petEdge === "left" ? b.x : b.x + b.width - z.w) + dogOffsetX;
  return p.x >= zx && p.x <= zx + z.w && p.y >= b.y + b.height - z.h && p.y <= b.y + b.height;
}

setInterval(() => {
  if (!petWin || petWin.isDestroyed()) return;
  const p = screen.getCursorScreenPoint();
  const b = petBoundsForLayout();
  const visible = petWin.isVisible();
  const onDog = visible && cursorOnDog(p, b);
  // Let the renderer settle out of its walking state before it handles the hover.
  if (onDog) pauseWalk();
  // once you're hovering, moving up onto the bubble itself (a pin you might click) keeps
  // it open; the rest of the window doesn't, so moving away closes it straight away
  const r = panelLayout?.ready && panelWin?.isVisible() && panelWin.getBounds();
  const onBubble = !!r && p.x >= r.x - 6 && p.x <= r.x + r.width + 6 && p.y >= r.y - 24 && p.y <= r.y + r.height + 24;
  const q = quoteWin?.isVisible() && quoteWin.getBounds();
  const onQuote = !!q && p.x >= q.x - 6 && p.x <= q.x + q.width + 6 && p.y >= q.y - 24 && p.y <= q.y + q.height + 24;
  const inside = onDog || (visible && petHover && (onQuote || (!hoverQuote && onBubble)));
  if (inside !== petHover) {
    petHover = inside;
    if (!inside) hideHoverQuote();
    else if (!quoteWin && !petIsOpen) createQuoteWindow();
    petWin.webContents.send("pet:hover", inside);
    if (process.env.STASH_DEBUG) console.log(`[stash] ${process.uptime().toFixed(1)}s hover ${inside}`);
  }
  if (!inside && !petIsOpen && !panelLayout?.capture && !pendingPetBounds && !walkTimer && restartWalk) {
    if (resumeAfterCard && !hiddenForVideo && store.getSettings().petWanders !== false) {
      resumeAfterCard = false;
      restartWalk?.();
    } else stopWalk();
  }
}, 50); // ~20 checks a second, so hover starts and ends without a noticeable delay

// ---- the dog peeks at your screen ------------------------------------------
// Which app is in front. macOS's lsappinfo needs no extra permission.
function frontApp() {
  return new Promise((resolve) => {
    execFile("lsappinfo", ["front"], (e1, asn) => {
      if (e1 || !asn.trim()) return resolve(null);
      execFile("lsappinfo", ["info", "-only", "name", asn.trim()], (e2, out) => {
        const m = !e2 && /"([^"]+)"/.exec(out || "");
        resolve(m ? m[1] : null);
      });
    });
  });
}

// Never look at these, whatever the setting says.
const PRIVATE_APPS = /1password|bitwarden|dashlane|lastpass|keychain|passwords|keepass|bank|wallet|coinbase|robinhood|zerodha|groww|health|signal/i;

async function peek() {
  const name = await frontApp();
  const settings = store.getSettings();
  if (settings.petPeeks === false || (name && PRIVATE_APPS.test(name))) return { app: name, text: null };
  if (!aiAvailable()) return { app: name, text: null, reason: "no-claude" };
  if (process.platform === "darwin" && systemPreferences.getMediaAccessStatus("screen") === "denied") return { app: name, text: null, reason: "no-permission" };
  try {
    const d = screen.getDisplayMatching(petWin ? petWin.getBounds() : screen.getPrimaryDisplay().bounds);
    const scale = Math.min(1, 1280 / d.size.width);
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: Math.round(d.size.width * scale), height: Math.round(d.size.height * scale) } });
    const src = sources.find((s) => String(s.display_id) === String(d.id)) || sources[0];
    if (!src || src.thumbnail.isEmpty()) return { app: name, text: null, reason: "no-permission" };
    const jpeg = src.thumbnail.toJPEG(70).toString("base64"); // in memory only, never saved
    return { app: name, text: await dogComment(jpeg, name) };
  } catch (e) {
    console.warn("[stash] peek failed:", e.message);
    return { app: name, text: null };
  }
}
ipcMain.handle("pet:peek", () => peek());

ipcMain.on("pet:wander", wander);
ipcMain.on("pet:pauseWalk", pauseWalk);
ipcMain.on("pet:stopWalk", stopWalk);

ipcMain.on("pet:moveBy", (e, dx, dy) => {
  if (e.sender !== petWin?.webContents || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
  const b = petWin.getBounds();
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const width = pendingPetPosition?.surfaceWidth ?? b.width;
  const height = pendingPetPosition?.surfaceHeight ?? b.height;
  if (workArea.width < width || workArea.height < height) return;
  const x = Math.round(b.x + dx);
  const y = Math.round(b.y + dy);
  petDragPosition = { x, y, workArea };
  petWindowShift = { x: 0, y: 0 };
  stopWalk();
  hideHoverQuote();
  setEdge("free"); // held in the air while you carry it
  const next = positionWhileCarrying(x, y, b.width, b.height, workArea);
  positionPet(next.x, next.y, workArea);
});
ipcMain.on("pet:setOpen", (_e, open, resume) => {
  if (!petWin) return;
  petIsOpen = open;
  if (open) {
    hideHoverQuote();
    resumeAfterCard = false;
    pauseWalk();
    if (panelLayout?.capture && panelLayout.ready && panelWin?.isVisible()) panelWin.focus();
  } else if (resume && restartWalk) resumeAfterCard = true;
  else stopWalk();
});

// Fit the card or bubble inside the display while retaining the dog's resting anchor.
ipcMain.on("pet:fit", (_e, contentWidth, contentHeight, dogWidthWithPadding) => {
  if (!petWin || ![contentWidth, contentHeight, dogWidthWithPadding].every(Number.isFinite)) return;
  const b = petBoundsForLayout();
  const area = petDragPosition?.workArea ?? screen.getDisplayMatching(b).workArea;
  const w = Math.min(area.width, Math.max(60, Math.min(600, Math.ceil(contentWidth))));
  const h = Math.min(area.height, Math.max(60, Math.min(600, Math.ceil(contentHeight))));
  const onLeft = petEdge === "left";
  // Undo the previous clamp before resizing so closing the card restores the spot.
  const preferredX = petDragPosition?.x ?? b.x - petWindowShift.x + (onLeft ? 0 : b.width - w);
  const preferredY = petDragPosition?.y ?? b.y - petWindowShift.y + b.height - h;
  const { x, y } = petDragPosition
    ? positionWhileCarrying(preferredX, preferredY, w, h, area)
    : positionInWorkArea(preferredX, preferredY, w, h, area);
  petWindowShift = petDragPosition ? { x: 0, y: 0 } : { x: x - preferredX, y: y - preferredY };
  const next = { x, y, width: w, height: h };

  // The card can move sideways without moving the dog along with it.
  const room = Math.max(0, w - dogWidthWithPadding);
  dogOffsetX = onLeft
    ? Math.min(room, Math.max(0, -petWindowShift.x))
    : Math.max(-room, Math.min(0, -petWindowShift.x));
  if (sameBounds(b, next)) {
    petWin.webContents.send("pet:layout", { width: w, height: h, dogOffsetX, positionId: pendingPetPosition?.id });
    return;
  }
  const actual = petWin.getBounds();
  const surfaceWidth = Math.max(w, actual.width, pendingPetPosition?.surfaceWidth ?? 0);
  const surfaceHeight = Math.max(h, actual.height, pendingPetPosition?.surfaceHeight ?? 0);
  // macOS can move the old rendered surface before it paints the new size.
  const safe = positionInWorkArea(x, y, surfaceWidth, surfaceHeight, area);
  pendingPetPosition = surfaceWidth > w || surfaceHeight > h
    ? { id: ++nextPetPositionId, bounds: next, surfaceWidth, surfaceHeight }
    : null;
  pendingPetBounds = next;
  petWin.webContents.send("pet:layout", { width: w, height: h, dogOffsetX, positionId: pendingPetPosition?.id });
  if (process.env.STASH_DEBUG) console.log(`[stash] ${(process.uptime()).toFixed(1)}s dog window ${b.width}x${b.height} -> ${w}x${h}`);
  petWin.setBounds({ ...next, ...safe });
  if (sameBounds(petWin.getBounds(), next)) pendingPetBounds = null;
  followPetWithPanel();
});

ipcMain.on("pet:positionReady", (e, id) => {
  const pending = pendingPetPosition;
  if (e.sender !== petWin?.webContents || !pending || pending.id !== id) return;
  const actual = petWin.getBounds();
  const { x, y, width, height } = pending.bounds;
  if (actual.width !== width || actual.height !== height) return;
  pendingPetPosition = null;
  if (actual.x !== x || actual.y !== y) petWin.setPosition(x, y);
  followPetWithPanel();
});

async function quickCapture() {
  if (!petWin) createPet();
  petWin.show();
  petWin.webContents.send("pet:quickCapture", await readClipboard());
}

// Only one Stash at a time: opening it again just brings the window forward.
// A test copy (with its own STASH_DIR) gets its own app folder, so it never collides
// with the real, installed Stash.
if (process.env.STASH_DIR) app.setPath("userData", path.join(process.env.STASH_DIR, ".electron"));
if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => {
  if (!mainWin) createMain();
  else mainWin.show();
  mainWin.focus();
});

// Open at login (only for the installed app, not while developing).
function applyLoginItem() {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: store.getSettings().openAtLogin !== false });
}

app.whenReady().then(() => {
  applyLoginItem();
  protocol.handle("stash-media", (req) => {
    const name = path.basename(decodeURIComponent(new URL(req.url).pathname));
    return net.fetch(pathToFileURL(path.join(store.MEDIA, name)).toString());
  });
  // At login, just the dog wakes up; the Stash window opens when you ask for it.
  const atLogin = app.isPackaged && app.getLoginItemSettings().wasOpenedAtLogin;
  if (!atLogin) createMain();
  createPet();
  startServer();
  syncPins();
  watchForVideo();
  updater.start((st) => broadcast("update:status", st), () => store.getSettings().autoUpdate !== false);
  setInterval(() => syncPins(), 60 * 60 * 1000); // checks hourly; only refetches every 12h
  const key = store.getSettings().hotkey || "Alt+Tab";
  if (!globalShortcut.register(key, quickCapture)) console.warn(`[stash] could not register hotkey ${key}`);
  app.on("activate", () => !mainWin && createMain());
});

app.on("window-all-closed", (e) => e.preventDefault()); // keep the pet alive
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  // a downloaded update goes in quietly when you quit (it opens again next time you start Stash)
  if (updater.hasReady() && store.getSettings().autoUpdate !== false) updater.install({ relaunch: false });
});

