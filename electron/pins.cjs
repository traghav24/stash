// Your Pinterest quote board, for the dog's hover quotes. Reads the board's public RSS
// feed (no login), keeps a copy of each pin image in ~/Stash/media, and refreshes twice a day.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const store = require("./store.cjs");

const PINS = path.join(store.ROOT, "pins.json");
const REFRESH_MS = 12 * 60 * 60 * 1000;
const VERSION = 2; // v2: pins are saved at Pinterest's sharper 736px size, for zooming

const readPins = () => {
  try {
    return JSON.parse(fs.readFileSync(PINS, "utf8"));
  } catch {
    return { board: null, fetchedAt: 0, pins: [] };
  }
};

// https://www.pinterest.com/<user>/<board>/?invite_code=… → https://www.pinterest.com/<user>/<board>.rss
function feedUrl(boardUrl) {
  try {
    const u = new URL(boardUrl.trim());
    if (!/(^|\.)pinterest\./.test(u.hostname)) return null;
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    return `https://www.pinterest.com/${parts[0]}/${parts[1]}.rss`;
  } catch {
    return null;
  }
}

const unescape = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

async function download(url) {
  const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 Stash" } });
  if (!res.ok) throw new Error(`pin image ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function sync(force = false) {
  const board = store.getSettings().quoteBoard;
  const feed = board && feedUrl(board);
  const current = readPins();
  if (!feed) return current;
  if (!force && current.v === VERSION && current.board === board && Date.now() - current.fetchedAt < REFRESH_MS) return current;

  const res = await fetch(feed, { headers: { "user-agent": "Mozilla/5.0 Stash" } });
  if (!res.ok) throw new Error(`board feed ${res.status} (is the board public?)`);
  const xml = await res.text();
  const pins = [];
  for (const item of xml.split("<item>").slice(1)) {
    const link = (/<link>([^<]+)<\/link>/.exec(item) || [])[1];
    const desc = unescape((/<description>([\s\S]*?)<\/description>/.exec(item) || [])[1] || "");
    const img = (/<img src="([^"]+)"/.exec(desc) || [])[1];
    const title = ((/<title>([\s\S]*?)<\/title>/.exec(item) || [])[1] || "").trim();
    if (!img) continue;
    const name = `pin-${crypto.createHash("sha1").update(img).digest("hex").slice(0, 12)}-736.jpg`;
    const file = path.join(store.MEDIA, name);
    if (!fs.existsSync(file)) {
      try {
        // the sharpest size Pinterest serves publicly (736), then smaller ones if that fails
        let buf = null;
        for (const size of ["/736x/", "/474x/", "/236x/"]) {
          try {
            buf = await download(img.replace("/236x/", size));
            break;
          } catch {}
        }
        if (!buf) throw new Error("no size available");
        fs.writeFileSync(file, buf);
      } catch (e) {
        console.warn("[stash] couldn't save a pin:", e.message);
        continue;
      }
    }
    pins.push({ id: name, file: name, link: link || null, title: unescape(title) });
  }
  // tidy away images from older syncs that this board no longer uses
  const keepNames = new Set(pins.map((p) => p.file));
  // (only pin images Stash itself saved, and never if the feed came back empty)
  if (pins.length) for (const f of fs.readdirSync(store.MEDIA)) if (/^pin-[0-9a-f]{12}(-736)?\.jpg$/.test(f) && !keepNames.has(f)) fs.rmSync(path.join(store.MEDIA, f), { force: true });
  if (!pins.length) return current; // keep what we had rather than going blank
  const data = { v: VERSION, board, fetchedAt: Date.now(), pins };
  fs.writeFileSync(PINS, JSON.stringify(data, null, 2));
  return data;
}

module.exports = { sync, readPins, feedUrl };
