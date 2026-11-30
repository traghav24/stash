import { useEffect, useState } from "react";
import { useDebouncedSave, GrowText, Folder, Row, Toggle, Slider } from "./Dial.jsx";
import { api, mediaUrl } from "./api.js";
import { relativeDay, hasTime, fmtDuration } from "./time.js";
import { domain } from "./ItemCard.jsx";

// A card's panel, after DialKit's floating control panel: compact rows (label left,
// value right), sliders that fill the row, and folders that fold away. Edits save as you go.

const toLocalInput = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

const KIND = { note: "Note", text: "Note", link: "Link", music: "Song", image: "Image", code: "Code", file: "File" };

// Quick "when" choices, so setting a date never means fiddling with a picker.
function whenOptions(now = new Date()) {
  const day = (n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
  const toSat = (6 - now.getDay() + 7) % 7 || 7;
  const toMon = (8 - now.getDay()) % 7 || 7;
  return [
    ["Today", day(0)],
    ["Tomorrow", day(1)],
    ["Weekend", day(toSat)],
    ["Next week", day(toMon)],
  ];
}

export default function ItemDetail({ item, onClose }) {
  const isNote = item.type === "note" || item.type === "text";
  const [body, setBody] = useState(isNote ? item.content || "" : item.title || "");
  const [note, setNote] = useState(item.note || "");
  const [showPicker, setShowPicker] = useState(false);
  const set = (patch) => api.update(item.id, patch);

  // The big text at the top: a note's own words, or a link/file/image's title.
  useDebouncedSave(body, isNote ? item.content || "" : item.title || "", (v) => {
    if (!isNote) return set({ title: v });
    const titleFollows = !item.title || item.title === item.content; // keep an auto title in step
    set(titleFollows ? { content: v, title: v.split("\n")[0].slice(0, 80) } : { content: v });
  });
  useDebouncedSave(note, item.note || "", (v) => set({ note: v }));

  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const setWhen = (date) => {
    // keep the time of day if one was set, otherwise it's an all-day plan
    if (item.due && hasTime(item.due)) {
      const o = new Date(item.due);
      date.setHours(o.getHours(), o.getMinutes(), 0, 0);
    }
    set({ due: date.toISOString() });
  };
  const activeWhen = item.due ? whenOptions().find(([, d]) => d.toDateString() === new Date(item.due).toDateString())?.[0] : null;
  const saved = new Date(item.createdAt);

  return (
    <div className="dkwrap" onClick={onClose}>
      <aside className="dk" onClick={(e) => e.stopPropagation()} aria-label="Card">
        <header className="dk-head">
          <span className="dk-kind">
            {item.isTask ? "Plan" : KIND[item.type] || "Note"}
            <span className="dk-sub"> · saved {relativeDay(saved).replace("still on your plate", saved.toLocaleDateString(undefined, { day: "numeric", month: "short" }))}</span>
          </span>
          <button className="dk-icon" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>

        {/* the card itself, editable */}
        <div className="dk-hero">
          {item.type === "image" && <img className="dk-img" src={mediaUrl(item.file)} alt="" />}
          {item.type === "code" ? (
            <pre className="dk-code">{item.content}</pre>
          ) : null}
          {item.type === "file" && (
            <div className="dk-file">
              <span className={`dk-ext ${/\.pdf$/i.test(item.file || "") ? "pdf" : ""}`}>{(item.file || "").split(".").pop().slice(0, 4).toUpperCase() || "FILE"}</span>
            </div>
          )}
          <GrowText
            className="dk-body"
            value={body}
            onChange={setBody}
            ariaLabel={isNote ? "Note text" : "Title"}
            placeholder={isNote ? "write something…" : "add a title…"}
          />
          {item.source && (
            <button className="dk-link" onClick={() => api.openExternal(item.source)}>
              ↗ {domain(item.source) || item.source}
            </button>
          )}
          {item.type === "file" && item.file && (
            <div className="dk-actions">
              <button className="dk-chip" onClick={() => api.openFile(item.file)}>
                Open
              </button>
              <button className="dk-chip" onClick={() => api.reveal(item.file)}>
                Show in Finder
              </button>
            </div>
          )}
        </div>

        <Folder id="note" title="Your note">
          <div className="dk-row dk-area">
            <GrowText className="dk-note" value={note} onChange={setNote} ariaLabel="Your note" placeholder="why you saved it, what it reminds you of…" />
          </div>
        </Folder>

        <Folder id="plan" title="Plan">
          <Toggle label="It's a plan" on={item.isTask} onChange={(on) => set({ isTask: on, estimateMin: item.estimateMin || 30 })} />
          {item.isTask && (
            <>
              <Row label="When" className="dk-when">
                <span className="dk-seg">
                  {whenOptions().map(([label, d]) => (
                    <button key={label} className={activeWhen === label ? "on" : ""} onClick={() => setWhen(d)}>
                      {label}
                    </button>
                  ))}
                  <button className={item.due && !activeWhen ? "on" : ""} onClick={() => setShowPicker(!showPicker)} aria-expanded={showPicker}>
                    {item.due && !activeWhen ? relativeDay(item.due) : "Pick…"}
                  </button>
                </span>
              </Row>
              {(showPicker || (item.due && hasTime(item.due))) && (
                <Row label="Exact time">
                  <input
                    className="dk-input"
                    type="datetime-local"
                    value={toLocalInput(item.due)}
                    onChange={(e) => set({ due: e.target.value ? new Date(e.target.value).toISOString() : null })}
                  />
                </Row>
              )}
              <Slider label="Takes" value={item.estimateMin || 30} min={5} max={240} step={5} format={(v) => `~${fmtDuration(v)}`} onChange={(v) => set({ estimateMin: v })} />
              <Toggle label="Done" on={item.done} onChange={(on) => set({ done: on, doneAt: on ? new Date().toISOString() : null, startedAt: null })} />
              {item.firstStep && (
                <Row label="First step">
                  <span className="dk-step">{item.firstStep}</span>
                </Row>
              )}
            </>
          )}
        </Folder>

        <Folder id="details" title="Details" defaultOpen={false}>
          <Row label="Topic">
            <input className="dk-input" defaultValue={item.cluster} onBlur={(e) => e.target.value && e.target.value !== item.cluster && set({ cluster: e.target.value })} aria-label="Topic" />
          </Row>
          <Row label="Saved">{saved.toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</Row>
          <Row label="Sorted by">
            {item.enrichedBy === "claude" ? "Claude" : "local rules"}
            <button className="dk-chip" onClick={() => api.reenrich(item.id)}>
              Re-sort
            </button>
          </Row>
        </Folder>

        <footer className="dk-foot">
          <button
            className="dk-archive"
            onClick={() => {
              api.archive(item.id);
              onClose();
            }}
          >
            Archive
          </button>
          <span className="dk-hint">edits save as you go · esc to close</span>
        </footer>
      </aside>
    </div>
  );
}
