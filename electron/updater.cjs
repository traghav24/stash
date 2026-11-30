// Updates itself from GitHub Releases (traghav24/stash).
// Checks a little after launch and every 6 hours. When a newer release is out it quietly
// downloads the DMG for this Mac's chip, copies Stash.app out of it, and gets it ready.
// The dog then offers a restart; if you ignore it, the new version goes in when Stash quits.
// Only the app is swapped. ~/Stash (your saves) is never touched.
const { app, net } = require("electron");
const { execFile, spawn } = require("child_process");
const { pipeline } = require("stream/promises");
const { Readable } = require("stream");
const path = require("path");
const fs = require("fs");

const REPO = "traghav24/stash";
const APP_ID = "in.tanisharaghav.stash";
const EVERY = 6 * 60 * 60 * 1000;

let state = { status: "idle", version: app.getVersion(), latest: null, error: null }; // idle | checking | downloading | ready | current | error
let ready = null; // { version, appPath }
let onChange = () => {};
let installing = false;

const set = (patch) => {
  state = { ...state, ...patch };
  onChange(state);
  return state;
};

const run = (cmd, args) =>
  new Promise((res, rej) => execFile(cmd, args, { maxBuffer: 1 << 20 }, (err, out) => (err ? rej(err) : res(String(out)))));

// "0.10.1" > "0.9.3"
function newer(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

// /Applications/Stash.app (whatever this copy is actually running from)
const bundlePath = () => path.resolve(app.getPath("exe"), "..", "..", "..");
const canUpdate = () => {
  if (!app.isPackaged || process.env.STASH_DIR) return false; // never while developing or testing
  try {
    fs.accessSync(path.dirname(bundlePath()), fs.constants.W_OK);
    return bundlePath().endsWith(".app");
  } catch {
    return false;
  }
};

const plistValue = (appPath, key) => run("/usr/libexec/PlistBuddy", ["-c", `Print ${key}`, path.join(appPath, "Contents", "Info.plist")]).then((s) => s.trim());

async function check({ manual = false } = {}) {
  if (!canUpdate()) return set({ status: "unavailable" });
  if (["checking", "downloading", "ready"].includes(state.status)) return state;
  set({ status: "checking", error: null });
  try {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) throw new Error(`GitHub said ${res.status}`);
    const rel = await res.json();
    const latest = String(rel.tag_name || "").replace(/^v/, "");
    if (!/^\d+\.\d+\.\d+$/.test(latest)) throw new Error("couldn't read the latest version");
    if (!newer(latest, app.getVersion())) return set({ status: "current", latest });
    const arch = process.arch === "arm64" ? "arm64" : "x64";
    const asset = (rel.assets || []).find((a) => a.name === `Stash-${latest}-${arch}.dmg`);
    if (!asset) throw new Error(`no ${arch} download in ${latest} yet`);
    await download(asset, latest);
  } catch (e) {
    console.warn("[stash] update:", e.message);
    set({ status: manual ? "error" : "idle", error: e.message });
  }
  return state;
}

async function download(asset, version) {
  set({ status: "downloading", latest: version });
  const dir = path.join(app.getPath("temp"), "stash-update");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const dmg = path.join(dir, asset.name);
  // only ever GitHub's own download link for this repo's release
  if (!asset.browser_download_url.startsWith(`https://github.com/${REPO}/releases/download/`)) throw new Error("unexpected download link");
  const res = await net.fetch(asset.browser_download_url);
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dmg));
  if (fs.statSync(dmg).size !== asset.size) throw new Error("download was incomplete");

  const mnt = path.join(dir, "mnt");
  const out = path.join(dir, "Stash.app");
  fs.mkdirSync(mnt);
  await run("hdiutil", ["attach", dmg, "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mnt]);
  try {
    await run("ditto", [path.join(mnt, "Stash.app"), out]);
  } finally {
    await run("hdiutil", ["detach", mnt, "-force"]).catch(() => {});
  }
  fs.rmSync(dmg, { force: true });
  // make sure it really is Stash, at the version we expected
  if ((await plistValue(out, "CFBundleIdentifier")) !== APP_ID) throw new Error("the download isn't Stash");
  if ((await plistValue(out, "CFBundleShortVersionString")) !== version) throw new Error("the download is the wrong version");
  await run("xattr", ["-cr", out]).catch(() => {});
  ready = { version, appPath: out };
  set({ status: "ready", latest: version });
}

// Swap the app once this one has exited, then (optionally) open the new one.
function install({ relaunch }) {
  if (!ready || installing) return false;
  installing = true;
  const target = bundlePath();
  const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
  const script = [
    `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.2; done`,
    `rm -rf ${q(target + ".old")}`,
    `mv ${q(target)} ${q(target + ".old")} && mv ${q(ready.appPath)} ${q(target)} && rm -rf ${q(target + ".old")} || mv ${q(target + ".old")} ${q(target)}`,
    relaunch ? `open ${q(target)}` : "",
  ].join("\n");
  spawn("/bin/sh", ["-c", script], { detached: true, stdio: "ignore" }).unref();
  return true;
}

function start(notify, enabled = () => true) {
  onChange = notify;
  if (!canUpdate()) return set({ status: "unavailable" });
  setTimeout(() => enabled() && check(), 30 * 1000);
  setInterval(() => enabled() && check(), EVERY);
}

module.exports = { start, check, install, status: () => state, hasReady: () => !!ready };
