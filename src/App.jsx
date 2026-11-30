import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api.js";
import { useStash, captureFromDataTransfer } from "./useStash.js";
import Canvas from "./Canvas.jsx";
import Plans from "./Plans.jsx";
import ItemDetail from "./ItemDetail.jsx";
import Settings from "./Settings.jsx";
import SortedView from "./SortedView.jsx";
import { searchItems } from "./search.js";

const VIEW_KEY = "stash-view";
const MODE_KEY = "stash-canvas-mode";
const recall = (k, d) => {
  try {
    return localStorage.getItem(k) || d;
  } catch {
    return d;
  }
};

export default function App() {
  const { items, settings } = useStash();
  const [view, setView] = useState(() => {
    try {
      return localStorage.getItem(VIEW_KEY) || "canvas";
    } catch {
      return "canvas";
    }
  });
  const [openId, setOpenId] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef(null);
  // canvas: free-form board, or a tidy view by theme / by type; plus search
  const [mode, setMode] = useState(() => recall(MODE_KEY, null));
  const canvasMode = mode || settings.canvasMode || "free";
  const [query, setQuery] = useState("");
  const [hit, setHit] = useState(0);
  const searchRef = useRef(null);
  const results = useMemo(() => (query.trim() ? searchItems(items, query) : null), [items, query]);
  const matchIds = useMemo(() => (results ? new Set(results.map((i) => i.id)) : null), [results]);
  useEffect(() => setHit(0), [query]);
  const chooseMode = (m) => {
    setMode(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {}
  };
  const step = (d) => results && results.length && setHit((h) => (h + d + results.length) % results.length);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {}
  }, [view]);

  // The dog can send you somewhere: a card it mentioned, or the Plans view.
  useEffect(
    () =>
      api.onNavigate((nav) => {
        if (nav?.view) setView(nav.view);
        if (nav?.open) setOpenId(nav.open);
      }),
    []
  );

  // Paste anywhere (outside a text field) drops it straight in.
  useEffect(() => {
    const onPaste = async (e) => {
      if (e.target.closest("input, textarea")) return;
      e.preventDefault();
      // screenshots, copied images, PDFs and files arrive as files; text and links as text
      if (!(await captureFromDataTransfer(e.clipboardData))) await api.captureClipboardImage("");
    };
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        // ⌘F: search the canvas
        e.preventDefault();
        setView("canvas");
        setTimeout(() => searchRef.current?.focus(), 0);
        return;
      }
      if (e.target.closest("input, textarea")) return;
      if (e.key === "/" || (e.key === "n" && !e.metaKey)) {
        e.preventDefault();
        inputRef.current?.focus();
      }
      if (e.key === "Tab") {
        e.preventDefault();
        setView((v) => (v === "canvas" ? "plans" : "canvas"));
      }
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    if (!draft.trim()) return;
    await api.capture({ content: draft });
    setDraft("");
  };

  const open = items.find((i) => i.id === openId);

  return (
    <div
      className={`app ${dragging ? "is-dragging" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => e.relatedTarget == null && setDragging(false)}
      onDrop={async (e) => {
        e.preventDefault();
        setDragging(false);
        await captureFromDataTransfer(e.dataTransfer);
      }}
    >
      <header className="topbar">
        <div className="brand">stash</div>
        <div className="toggle" role="tablist" aria-label="View">
          <button role="tab" aria-selected={view === "canvas"} className={view === "canvas" ? "on" : ""} onClick={() => setView("canvas")}>
            Canvas
          </button>
          <button role="tab" aria-selected={view === "plans"} className={view === "plans" ? "on" : ""} onClick={() => setView("plans")}>
            Plans
          </button>
        </div>
        <form className="dump" onSubmit={submit}>
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Dump anything… “call mum thursday 6pm”, a link, a thought"
            aria-label="Dump anything"
          />
        </form>
        <button className="ghost" onClick={() => setShowSettings(true)} aria-label="Settings">
          ⚙︎
        </button>
      </header>

      <main className="stage">
        {view === "canvas" ? (
          <>
            <div className="canvasbar">
              <div className={`searchbox ${query ? "active" : ""}`}>
                <span className="searchicon" aria-hidden="true">⌕</span>
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search your stash  ⌘F"
                  aria-label="Search your stash"
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setQuery("");
                      e.currentTarget.blur();
                    } else if (e.key === "Enter" || e.key === "ArrowDown") {
                      e.preventDefault();
                      e.shiftKey ? step(-1) : step(1);
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      step(-1);
                    }
                  }}
                />
                {query && (
                  <>
                    <span className="scount">{results.length ? (canvasMode === "free" ? `${hit + 1} of ${results.length}` : `${results.length} found`) : "nothing yet"}</span>
                    {canvasMode === "free" && results.length > 1 && (
                      <>
                        <button className="snav" onClick={() => step(-1)} aria-label="Previous match">↑</button>
                        <button className="snav" onClick={() => step(1)} aria-label="Next match">↓</button>
                      </>
                    )}
                    <button className="snav" onClick={() => setQuery("")} aria-label="Clear search">✕</button>
                  </>
                )}
              </div>
              <div className="toggle sm" role="tablist" aria-label="Canvas layout">
                {[
                  ["free", "Free"],
                  ["themes", "Themes"],
                  ["types", "Types"],
                ].map(([k, label]) => (
                  <button key={k} role="tab" aria-selected={canvasMode === k} className={canvasMode === k ? "on" : ""} onClick={() => chooseMode(k)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {canvasMode === "free" ? (
              <Canvas items={items} onOpen={setOpenId} matches={matchIds} focusId={results && results.length ? results[hit]?.id : null} tilt={settings.cardTilt !== false} />
            ) : (
              <SortedView items={results || items} by={canvasMode} onOpen={setOpenId} query={query} />
            )}
          </>
        ) : (
          <Plans items={items} settings={settings} onOpen={setOpenId} />
        )}
      </main>

      {dragging && <div className="dropveil">drop it, I'll sort it</div>}
      {open && <ItemDetail item={open} items={items} onClose={() => setOpenId(null)} />}
      {showSettings && <Settings settings={settings} onClose={() => setShowSettings(false)} />}
    </div>
  );
}
