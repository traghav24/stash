import { useEffect, useState } from "react";
import { api } from "./api.js";
import { Folder, Row, Toggle, Slider } from "./Dial.jsx";

// Settings, as a DialKit-style panel: folders of compact rows, switches and sliders.
// Everything saves the moment you change it.

const fmtHour = (h) => {
  const hh = ((h % 24) + 24) % 24;
  return `${hh % 12 || 12}${hh < 12 ? "am" : "pm"}`;
};
const fmtMin = (m) => (m < 1 ? `${Math.round(m * 60)}s` : `${m % 1 ? m.toFixed(1) : m} min`);

function Seg({ value, options, onChange }) {
  return (
    <span className="dk-seg">
      {options.map(([v, label]) => (
        <button key={String(v)} className={String(value) === String(v) ? "on" : ""} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </span>
  );
}

function Hours({ value, from, to, onChange, label }) {
  const opts = [];
  for (let h = from; h <= to; h++) opts.push(h);
  return (
    <select className="dk-input" value={value} onChange={(e) => onChange(+e.target.value)} aria-label={label}>
      {opts.map((h) => (
        <option key={h} value={h}>
          {fmtHour(h)}
        </option>
      ))}
    </select>
  );
}

export default function Settings({ settings, onClose }) {
  const set = (patch) => api.setSettings(patch);
  const [key, setKey] = useState("");
  const [sorting, setSorting] = useState(null); // { done, total } while sorting everything
  const [sortResult, setSortResult] = useState(null);

  useEffect(() => api.onSortProgress((p) => setSorting(p)), []);
  const [upd, setUpd] = useState(null);
  useEffect(() => {
    api.updateStatus().then(setUpd);
    return api.onUpdate(setUpd);
  }, []);
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const sortAll = async () => {
    setSortResult(null);
    setSorting({ done: 0, total: 1 });
    const res = await api.sortAll();
    setSorting(null);
    setSortResult(res);
  };

  return (
    <div className="dkwrap" onClick={onClose}>
      <aside className="dk dk-settings" onClick={(e) => e.stopPropagation()} aria-label="Settings">
        <header className="dk-head">
          <span className="dk-kind">Settings</span>
          <button className="dk-icon" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>

        <Folder id="s-day" title="Your day">
          <Row label="Day starts">
            <Hours label="Day starts" value={settings.dayStart ?? 10} from={0} to={23} onChange={(v) => set({ dayStart: v })} />
          </Row>
          <Row label="Day ends">
            <Hours label="Day ends" value={settings.dayEnd ?? 19} from={0} to={23} onChange={(v) => set({ dayEnd: v })} />
          </Row>
        </Folder>

        <Folder id="s-dog" title="The dog">
          <Slider label="Size" value={settings.dogSize ?? 140} min={100} max={200} step={10} format={(v) => (v === 140 ? "normal" : v < 140 ? "smaller" : "bigger")} onChange={(v) => set({ dogSize: v })} />
          <Toggle label="Strolls around" on={settings.petWanders !== false} onChange={(on) => set({ petWanders: on })} />
          {settings.petWanders !== false && (
            <>
              <Slider label="Strolls every" value={settings.strollEvery ?? 2} min={0.5} max={10} step={0.5} format={(v) => `~${fmtMin(v)}`} onChange={(v) => set({ strollEvery: v })} />
              <Slider label="Walking pace" value={settings.walkSpeed ?? 1} min={0.5} max={2} step={0.1} format={(v) => (v < 0.85 ? "dawdle" : v > 1.25 ? "brisk" : "easy trot")} onChange={(v) => set({ walkSpeed: v })} />
              <Slider label="Zoomies" value={Math.round((settings.zoomies ?? 0.2) * 100)} min={0} max={60} step={5} format={(v) => (v ? `${v}% of strolls` : "never")} onChange={(v) => set({ zoomies: v / 100 })} />
              <Toggle label="Climbs the walls" on={settings.climbs !== false} onChange={(on) => set({ climbs: on })} />
            </>
          )}
          <Toggle label="Says little things" on={settings.petTalks !== false} onChange={(on) => set({ petTalks: on })} />
          {settings.petTalks !== false && (
            <Slider label="Talks every" value={settings.chatEvery ?? 2} min={1} max={15} step={1} format={(v) => `~${fmtMin(v)}`} onChange={(v) => set({ chatEvery: v })} />
          )}
          <Toggle label="Peeks at your screen" on={settings.petPeeks !== false} onChange={(on) => set({ petPeeks: on })} />
          <Toggle label="Hides during videos" on={settings.hideForVideo !== false} onChange={(on) => set({ hideForVideo: on })} />
        </Folder>

        <Folder id="s-sleep" title="Bedtime" defaultOpen={false}>
          <Row label="Falls asleep">
            <Hours label="Falls asleep" value={settings.bedtime ?? 22} from={19} to={26} onChange={(v) => set({ bedtime: v })} />
          </Row>
          <Row label="Wakes up">
            <Hours label="Wakes up" value={settings.wakeTime ?? 7} from={4} to={11} onChange={(v) => set({ wakeTime: v })} />
          </Row>
          <Toggle label="Afternoon nap (2–4:30)" on={settings.nap !== false} onChange={(on) => set({ nap: on })} />
        </Folder>

        <Folder id="s-hover" title="Hover quotes">
          <Row label="Show" className="dk-when">
            <Seg
              value={settings.quoteMix ?? 0.7}
              options={[
                [1, "my pins"],
                [0.7, "mostly pins"],
                [0.5, "half & half"],
                [0, "quotes"],
              ]}
              onChange={(v) => set({ quoteMix: v })}
            />
          </Row>
          <Slider label="Shows after" value={settings.hoverDelay ?? 0.35} min={0.15} max={1.5} step={0.05} format={(v) => `${v.toFixed(2)}s`} onChange={(v) => set({ hoverDelay: v })} />
          <Row label="Pinterest board">
            <input
              className="dk-input"
              defaultValue={settings.quoteBoard || ""}
              placeholder="pinterest.com/you/board"
              onBlur={(e) => e.target.value.trim() !== (settings.quoteBoard || "") && set({ quoteBoard: e.target.value.trim() })}
              aria-label="Pinterest board link"
            />
          </Row>
        </Folder>

        <Folder id="s-canvas" title="Canvas">
          <Row label="Opens as" className="dk-when">
            <Seg
              value={settings.canvasMode || "free"}
              options={[
                ["free", "free"],
                ["themes", "themes"],
                ["types", "types"],
              ]}
              onChange={(v) => {
                set({ canvasMode: v });
                try {
                  localStorage.removeItem("stash-canvas-mode"); // follow the new default
                } catch {}
              }}
            />
          </Row>
          <Toggle label="Tilted, hand-placed cards" on={settings.cardTilt !== false} onChange={(on) => set({ cardTilt: on })} />
        </Folder>

        <Folder id="s-claude" title="Claude">
          <Row label="Status">
            <span className={`dk-status ${settings.ai ? "ok" : ""}`}>{settings.ai ? "connected" : "not connected"}</span>
          </Row>
          <div className="dk-row dk-area">
            <div className="dk-keyrow">
              <input
                className="dk-input dk-key"
                type="password"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={settings.hasKey ? "key saved · paste a new one to replace" : "paste your Anthropic API key"}
                aria-label="Anthropic API key"
                autoComplete="off"
                spellCheck={false}
              />
              <button
                className="dk-chip"
                disabled={!key.trim()}
                onClick={() => {
                  set({ apiKey: key.trim() });
                  setKey("");
                }}
              >
                Save
              </button>
              {settings.hasKey && (
                <button className="dk-chip" onClick={() => set({ apiKey: "" })}>
                  Remove
                </button>
              )}
            </div>
            <p className="dk-help">Stored only on this Mac, in ~/Stash/settings.json. With it, Claude sorts every save into themes and tags, spots plans and dates, and lets the dog comment on your screen.</p>
          </div>
          <div className="dk-row dk-area">
            <div className="dk-keyrow">
              <button className="dk-chip" onClick={sortAll} disabled={!!sorting}>
                {sorting ? `Sorting… ${sorting.done}/${sorting.total}` : "Sort everything"}
              </button>
              <span className="dk-help">
                {sortResult
                  ? `${sortResult.total} saves into ${sortResult.themes.length} themes${sortResult.claude ? ` (${sortResult.claude} by Claude)` : " with local rules"}.`
                  : "Re-sorts themes and tags only. Dates and plans stay as they are."}
              </span>
            </div>
            {sorting && (
              <div className="dk-progress" aria-hidden="true">
                <i style={{ width: `${Math.round((sorting.done / Math.max(1, sorting.total)) * 100)}%` }} />
              </div>
            )}
          </div>
        </Folder>

        <Folder id="s-updates" title="Updates" defaultOpen={false}>
          <Toggle label="Update Stash by itself" on={settings.autoUpdate !== false} onChange={(on) => set({ autoUpdate: on })} />
          <Row label={`Version ${upd?.version || ""}`}>
            {upd?.status === "ready" ? (
              <button className="dk-chip" onClick={() => api.installUpdate()}>
                Restart for {upd.latest}
              </button>
            ) : upd?.status === "unavailable" ? (
              <span className="dk-help">only in the installed app</span>
            ) : (
              <button className="dk-chip" disabled={upd?.status === "checking" || upd?.status === "downloading"} onClick={() => api.checkUpdate().then(setUpd)}>
                {upd?.status === "checking" ? "Checking…" : upd?.status === "downloading" ? `Getting ${upd.latest}…` : "Check now"}
              </button>
            )}
          </Row>
          <div className="dk-row dk-area">
          <p className="dk-help">
            {upd?.status === "current"
              ? "You're on the latest version."
              : upd?.status === "error"
                ? `Couldn't update: ${upd.error}.`
                : upd?.status === "ready"
                  ? `${upd.latest} is downloaded. It goes in when you restart or quit Stash.`
                  : "New versions come from GitHub Releases. Your saves in ~/Stash are never touched."}
          </p>
          </div>
        </Folder>

        <Folder id="s-startup" title="Startup & data" defaultOpen={false}>
          <Toggle label="Open Stash when I log in" on={settings.openAtLogin !== false} onChange={(on) => set({ openAtLogin: on })} />
          <Row label="Your files">
            <button className="dk-chip" onClick={() => api.reveal(`${settings.root}/items.json`)}>
              Show in Finder
            </button>
          </Row>
        </Folder>

        <footer className="dk-foot">
          <span className="dk-hint">changes save as you go · esc to close</span>
        </footer>
      </aside>
    </div>
  );
}
