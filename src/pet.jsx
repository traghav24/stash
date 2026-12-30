import { createRoot } from "react-dom/client";
import { createPortal, flushSync } from "react-dom";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { api, mediaUrl } from "./api.js";
import { readCaptureDraft, writeCaptureDraft } from "./capture-draft.js";
import Dog, { stageHeight } from "./Dog.jsx";
import { useStash, useNow, captureFromDataTransfer, attachmentsFromDataTransfer, filesToAttachments, saveAttachment } from "./useStash.js";
import { adjustedEstimate, fmtDuration, hasTime, isOpenTask, minutesLeftToday, dogPhase } from "./time.js";
let liveSettings = {}; // kept current by the Pet component, for helpers outside it
const dogPhaseNow = () => dogPhase(new Date(), liveSettings);
import { pickQuip, bedtimeLine, appLine, touchLine, dragLine, fedLine, leaveLine, byeLine } from "./quips.js";
import { nextQuote } from "./quotes.js";
import "./pet.css";

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const STAY_PUT_MS = 2 * 60 * 1000;

// Little things an awake dog does when nobody's looking.
const FIDGETS = ["hop", "tilt", "look", "wiggle", "stretch", "sniff"];
const IDLE_FACES = ["peek-tongue", "peek-smile", "peek-happy", "peek-tongue-wide", "sit-confused", "thinking", "glowing"];

// What's being dragged in, from what the drag tells us before the drop.
function dragKind(dt) {
  const items = [...(dt?.items || [])];
  const files = items.filter((i) => i.kind === "file");
  if (files.length > 1) return "many";
  if (files.length === 1) {
    const t = files[0].type || "";
    if (t.startsWith("image/")) return "image";
    if (t === "application/pdf") return "pdf";
    return "file";
  }
  const types = [...(dt?.types || [])];
  if (types.includes("text/html") && items.some((i) => (i.type || "").startsWith("image/"))) return "image";
  if (types.includes("text/uri-list")) return "link";
  return "text";
}

function QuoteBubble({ quote }) {
  if (quote.pin) return (
    <button className="bubble quote pin" onClick={() => api.viewPin(quote.pin, quote.link)} title="Click to enlarge">
      <img src={mediaUrl(quote.pin)} alt={quote.title || "a pin from your quote board"} draggable={false} />
      <span className="pin-zoom" aria-hidden="true">⤢</span>
      {quote.title && <span className="q-by">{quote.title}</span>}
    </button>
  );
  return (
    <div className="bubble quote">
      <span className="q-text">“{quote.text}”</span>
      <span className="q-by">— {quote.by}</span>
    </div>
  );
}

function HoverQuote() {
  const [entry, setEntry] = useState(null);
  const host = useRef(null);
  useEffect(() => {
    let receivedUpdate = false;
    const unsubscribe = api.onQuoteContent((next) => {
      receivedUpdate = true;
      setEntry(next);
    });
    api.initialQuote().then((initial) => { if (!receivedUpdate) setEntry(initial); });
    return () => { receivedUpdate = true; unsubscribe(); };
  }, []);
  useLayoutEffect(() => {
    if (!entry) return;
    const el = host.current;
    const bubble = el.querySelector(".bubble");
    const image = el.querySelector("img");
    let fit = null;
    let frame;
    const reveal = () => {
      if (!fit || fit.width !== window.innerWidth || fit.height !== window.innerHeight) return;
      if (el.offsetWidth > fit.width || el.offsetHeight > fit.height) return;
      const { width, height } = fit;
      bubble.dataset.fitted = "";
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => api.quoteDisplay(entry.id, width, height));
    };
    const measure = () => {
      if (image && !image.complete) return;
      const { width, height } = el.getBoundingClientRect();
      if (width > window.innerWidth || height > window.innerHeight) delete bubble.dataset.fitted;
      api.quoteFit(entry.id, width, height);
    };
    const unsubscribe = api.onPetLayout((layout) => {
      if (layout.id !== entry.id) return;
      fit = layout;
      reveal();
    });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", reveal);
    image?.addEventListener("load", measure);
    image?.addEventListener("error", measure);
    return () => {
      observer.disconnect();
      unsubscribe();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", reveal);
      image?.removeEventListener("load", measure);
      image?.removeEventListener("error", measure);
    };
  }, [entry]);
  return <div className="hover-quote-window" ref={host}>{entry && <QuoteBubble key={entry.id} quote={entry.quote} />}</div>;
}

const RESTING_POSES = new Set(["sleepy", "half-asleep", "peek-sleepy"]);

function usePetPose(pose, moving) {
  const layer = useRef(null);
  const shown = useRef(pose);
  const [drawing, setDrawing] = useState(pose);

  useLayoutEffect(() => {
    const el = layer.current;
    const from = shown.current;
    if (reducedMotion() || moving) {
      el.style.transform = "";
      shown.current = pose;
      setDrawing(pose);
      return;
    }
    if (from === pose && !el.style.transform) return;

    const waking = from === "sleepy" && !RESTING_POSES.has(pose);
    const dozing = pose === "sleepy" && !RESTING_POSES.has(from);
    const steps = from === pose ? [] : waking || dozing ? ["half-asleep", pose] : [pose];
    let current = true;
    let motion;
    const play = (start, end, duration, easing) => {
      const next = el.animate([{ transform: start }, { transform: end }], { duration, easing, fill: "forwards" });
      motion?.cancel();
      motion = next;
      return next.finished;
    };

    async function settle() {
      for (const next of steps) {
        const sittingUp = shown.current === "half-asleep" && next === "thinking";
        const lyingDown = shown.current === "thinking" && next === "half-asleep";
        const tuck = "scale(.98, .94)";
        const startTuck = sittingUp ? "scale(.88, .97)" : lyingDown ? "scale(1, .65)" : tuck;
        const endTuck = sittingUp ? "scale(1, .65)" : lyingDown ? "scale(.88, .97)" : tuck;
        await play(getComputedStyle(el).transform, startTuck, lyingDown ? 125 : 65, "ease-in");
        if (!current) return;

        // Swap the one drawing at the bend in the motion, keeping its feet planted.
        flushSync(() => {
          shown.current = next;
          setDrawing(next);
        });
        if (!current) return;
        await play(endTuck, "none", sittingUp ? 155 : 105, "ease-out");
        if (!current) return;
      }
      if (!steps.length) await play(getComputedStyle(el).transform, "none", 95, "ease-out");
      if (!current) return;
      el.style.transform = "";
      motion?.cancel();
      motion = null;
    }

    settle().catch((error) => { if (current) console.error("Dog pose animation:", error); });
    return () => {
      current = false;
      if (motion) {
        el.style.transform = getComputedStyle(el).transform;
        motion.cancel();
      }
    };
  }, [pose, moving]);

  return [layer, drawing];
}

function usePetPanel(show, textarea) {
  const [panel, setPanel] = useState(null);
  const [limits, setLimits] = useState(undefined);
  const panelWindow = useRef(null);
  const content = useRef(null);

  useLayoutEffect(() => {
    if (!show || (panelWindow.current && !panelWindow.current.closed)) return;
    // An empty URL reuses the child without navigating it during a renderer reload.
    const child = window.open("", "stash-pet-panel");
    if (!child) return;
    panelWindow.current = child;
    const doc = child.document;
    doc.head.replaceChildren();
    doc.body.replaceChildren();
    doc.title = "Stash capture";
    doc.body.classList.add("pet-panel-page");
    const base = doc.createElement("base");
    base.href = document.baseURI;
    doc.head.append(base);
    const pendingStyles = [];
    for (const style of document.head.querySelectorAll("style, link[rel='stylesheet']")) {
      const copy = style.cloneNode(true);
      if (style.tagName === "LINK" && new URL(style.href).origin === window.location.origin) {
        pendingStyles.push(new Promise((resolve) => {
          copy.addEventListener("load", resolve, { once: true });
          copy.addEventListener("error", resolve, { once: true });
        }));
      }
      doc.head.append(copy);
    }
    Promise.all(pendingStyles).then(() => {
      if (panelWindow.current === child && !child.closed) setPanel(child);
    });
  }, [show]);

  useEffect(() => () => {
    panelWindow.current?.close();
    panelWindow.current = null;
  }, []);

  useLayoutEffect(() => {
    if (!api.isElectron) return;
    if (!show) {
      api.panelHide();
      return;
    }
    const el = content.current;
    if (!panel || !el) return;
    let fit;
    let frame;
    let measureFrame;
    let focusFrame;
    let editorNeedsFocus = false;
    const focusEditor = () => {
      if (!editorNeedsFocus) return;
      cancelAnimationFrame(focusFrame);
      focusFrame = requestAnimationFrame(() => {
        if (!panel.document.hasFocus() || !textarea.current) return;
        editorNeedsFocus = false;
        textarea.current.focus({ preventScroll: true });
      });
    };
    const reveal = () => {
      const { width, height } = el.getBoundingClientRect();
      if (!fit || width > panel.innerWidth || height > panel.innerHeight) return;
      for (const part of el.querySelectorAll(".petcard:not([data-fitted]), .bubble:not([data-fitted])")) {
        part.dataset.fitted = "";
        if (part.classList.contains("petcard")) {
          editorNeedsFocus = true;
          focusEditor();
        }
      }
      cancelAnimationFrame(frame);
      const id = fit.id;
      frame = requestAnimationFrame(() => api.panelReady(id));
    };
    const measure = () => {
      measureFrame = undefined;
      const { width, height } = el.getBoundingClientRect();
      api.panelFit(width, height, !!el.querySelector(".petcard"));
    };
    const scheduleMeasure = () => { measureFrame ??= requestAnimationFrame(measure); };
    const unsubscribe = api.onPanelLayout((layout) => {
      fit = layout;
      const { maxWidth, maxHeight } = layout;
      setLimits((previous) => previous?.maxWidth === maxWidth && previous.maxHeight === maxHeight ? previous : { maxWidth, maxHeight });
      reveal();
    });
    const sizes = new ResizeObserver(scheduleMeasure);
    const children = new MutationObserver(scheduleMeasure);
    sizes.observe(el);
    children.observe(el, { childList: true });
    panel.addEventListener("resize", reveal);
    panel.addEventListener("focus", focusEditor);
    return () => {
      unsubscribe();
      sizes.disconnect();
      children.disconnect();
      cancelAnimationFrame(measureFrame);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(focusFrame);
      panel.removeEventListener("resize", reveal);
      panel.removeEventListener("focus", focusEditor);
    };
  }, [show, panel, textarea]);

  return { panel, content, limits };
}


function Pet({ initialDraft }) {
  const { items, settings } = useStash();
  const now = useNow(15000);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(initialDraft?.text ?? "");
  const [atts, setAtts] = useState(initialDraft?.atts ?? []); // images, PDFs and files waiting to be saved with the note
  const [mood, setMood] = useState(null); // a short reaction pose
  const [hover, setHover] = useState(false);
  const [petting, setPetting] = useState(false); // hovered long enough to count as a pat
  const [over, setOver] = useState(false);
  const [carried, setCarried] = useState(false);
  const [walk, setWalk] = useState(null); // { dir } while strolling
  const [fidget, setFidget] = useState(null);
  const [face, setFace] = useState(null); // a passing idle expression
  const [heldPose, setHeldPose] = useState(null); // the shape kept while you hover
  const [say, setSay] = useState(null); // something the dog is saying: { text, action }
  const [touch, setTouch] = useState(null); // a quick reaction to being patted, picked up or put down
  const touchRecent = useRef([]);
  const lastClick = useRef(0); // for telling a double-click apart
  const dragDepth = useRef(0); // drag enter/leave fire for every child, so count them
  const touchTimer = useRef(null);
  // React to a touch sometimes, not every time, so it stays a little surprising.
  const blurt = (kind, chance) => {
    if (Math.random() > chance) return;
    clearTimeout(touchTimer.current);
    setTouch({ text: touchLine(kind, touchRecent.current) });
    touchTimer.current = setTimeout(() => setTouch(null), 2800);
  };
  const drag = useRef(null);
  const [lastPlaced, setLastPlaced] = useState(0);
  const ta = useRef(null);
  const cardExit = useRef(null);
  const picker = useRef(null);
  const pickingFile = useRef(false);
  const pendingAttachments = useRef(0);
  const inner = useRef(null);
  const timers = useRef([]);

  // Keep the new content hidden until the window can actually display its layout.
  useLayoutEffect(() => {
    const el = inner.current;
    let fit = null;
    let positionFrame;
    let scheduledPositionId;
    const reveal = () => {
      const { innerWidth, innerHeight } = window;
      if (api.isElectron && (!fit || fit.width !== innerWidth || fit.height !== innerHeight)) return;
      el.style.setProperty("--dog-offset-x", `${fit?.dogOffsetX ?? 0}px`);
      for (const part of el.querySelectorAll(".petcard:not([data-fitted]), .bubble:not([data-fitted])")) {
        const r = part.getBoundingClientRect();
        if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) continue;
        part.dataset.fitted = "";
        if (part.classList.contains("petcard")) ta.current?.focus({ preventScroll: true });
      }
      if (fit?.positionId && fit.positionId !== scheduledPositionId) {
        scheduledPositionId = fit.positionId;
        cancelAnimationFrame(positionFrame);
        const id = fit.positionId;
        positionFrame = requestAnimationFrame(() => {
          positionFrame = requestAnimationFrame(() => api.petPositionReady(id));
        });
      }
    };
    const measure = () => {
      const r = el.getBoundingClientRect();
      const dog = el.querySelector(".dogwrap");
      const { paddingLeft, paddingRight } = getComputedStyle(el);
      const dogWidthWithPadding = dog.offsetWidth + parseFloat(paddingLeft) + parseFloat(paddingRight);
      el.style.setProperty("--dog-width-with-padding", `${dogWidthWithPadding}px`);
      api.petFit(r.width, r.height, dogWidthWithPadding);
      if (!api.isElectron) reveal();
    };
    const unsubscribe = api.onPetLayout((layout) => {
      fit = layout;
      reveal();
    });
    const observer = new ResizeObserver(measure);
    const children = new MutationObserver(measure);
    observer.observe(el);
    children.observe(el, { childList: true });
    window.addEventListener("resize", reveal);
    return () => {
      observer.disconnect();
      children.disconnect();
      unsubscribe();
      cancelAnimationFrame(positionFrame);
      window.removeEventListener("resize", reveal);
    };
  }, []);

  // The text box grows with what you type (CSS caps it, then it scrolls).
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + 2 + "px";
  }, [text, open, atts.length]);

  const later = (fn, ms) => timers.current.push(setTimeout(fn, ms));
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const finishDrag = (pointerId) => {
    const active = drag.current;
    if (!active || active.pointerId !== pointerId) return;
    drag.current = null;
    if (active.target.hasPointerCapture(pointerId)) active.target.releasePointerCapture(pointerId);
    if (active.moved) {
      setLastPlaced(Date.now());
      setCarried(false);
      api.petDropped();
      blurt("drop", 0.45);
      setFidget("land");
      later(() => setFidget(null), 500);
    }
    return active;
  };
  const cancelDragOnBlur = useEffectEvent(() => finishDrag(drag.current?.pointerId));
  useEffect(() => {
    window.addEventListener("blur", cancelDragOnBlur);
    return () => window.removeEventListener("blur", cancelDragOnBlur);
  }, []);

  // A reaction is a little sequence of poses, e.g. glowing, then a satisfied tongue.
  const react = (seq = [["glowing", 1400], ["peek-tongue", 1400]]) => {
    let t = 0;
    seq.forEach(([pose, ms]) => {
      later(() => setMood(pose), t);
      t += ms;
    });
    later(() => setMood(null), t);
    setFidget("hop");
    later(() => setFidget(null), 700);
  };

  // Fed: a chomp, a glow, a little heart, and a line about what it ate.
  const feed = (n = 1, line = null) => {
    react([["peek-tongue", 650], ["glowing", 1200], ["peek-love", 900]]);
    setFidget("chomp");
    later(() => setFidget("hop"), 450);
    later(() => setFidget(null), 1100);
    clearTimeout(touchTimer.current);
    setTouch({ text: line || fedLine(n) });
    touchTimer.current = setTimeout(() => setTouch(null), 3200);
  };
  // Something landed in the open card: the same chomp, with an "attached" line.
  const kindOfAtts = (list) => (list.length > 1 ? "many" : list[0]?.kind === "image" ? "image" : /\.pdf$/i.test(list[0]?.name || "") ? "pdf" : "file");
  // With the card open, stay quiet: one small chomp, no words, while you're writing.
  const ateIntoCard = (list) => {
    if (!list.length) return;
    setFidget("chomp");
    later(() => setFidget(null), 450);
  };
  // Saved from the card: a little hop and one short line, nothing more.
  const savedNod = (n) => {
    setFidget("hop");
    later(() => setFidget(null), 600);
    clearTimeout(touchTimer.current);
    setTouch({ text: fedLine(n) });
    touchTimer.current = setTimeout(() => setTouch(null), 2200);
  };
  useEffect(() => api.onFed(() => feed(1)), []); // saves from the Dia extension count too
  useEffect(() => api.onHover((h) => setHover(!!h)), []);
  useEffect(() => api.onWalk((w) => setWalk(w.walking ? { dir: w.dir, edge: w.edge || "bottom", run: !!w.run } : null)), []);
  // which surface the dog is on when resting: the bottom, a side wall, or wherever you put it
  const [edge, setEdge] = useState("bottom");
  useEffect(() => api.onEdge((e) => setEdge(e || "bottom")), []);
  const quickCapture = useEffectEvent((clip) => {
    openCard();
    if (text || atts.length) return;
    if (clip?.kind === "image") {
      setAtts([{ id: "clip", kind: "image", name: "clipboard image", preview: clip.dataUrl, dataUrl: clip.dataUrl }]);
    } else if (clip?.kind === "file") {
      setAtts([{ id: "clip", kind: "file", name: clip.name, path: clip.path }]);
    } else setText(clip?.text || "");
  });
  useEffect(() => api.onQuickCapture(quickCapture), []);

  const openCard = () => {
    if (cardExit.current) {
      const card = ta.current?.closest(".petcard");
      const opacity = card && getComputedStyle(card).opacity;
      cardExit.current.cancel();
      cardExit.current = null;
      if (card) {
        card.inert = false;
        card.animate([{ opacity }, { opacity: 1 }], { duration: 100, easing: "ease-out" });
      }
    }
    setOpen(true);
    api.petSetOpen(true);
    ta.current?.focus();
  };
  const close = useCallback(({ resume = false, animate = true, onClosed } = {}) => {
    if (cardExit.current) {
      if (animate) return;
      cardExit.current.cancel();
      cardExit.current = null;
    }
    const finish = () => {
      cardExit.current = null;
      setOpen(false);
      api.petSetOpen(false, resume);
      onClosed?.();
    };
    const card = ta.current?.closest(".petcard");
    if (!animate || reducedMotion() || !card?.hasAttribute("data-fitted")) return finish();
    card.inert = true;
    cardExit.current = card.animate([{ opacity: getComputedStyle(card).opacity }, { opacity: 0 }], {
      duration: 110, easing: "ease-in", fill: "forwards",
    });
    cardExit.current.onfinish = finish;
  }, []);
  useEffect(() => () => cardExit.current?.cancel(), []);

  useEffect(() => {
    if (!open) writeCaptureDraft(text, atts).catch((error) => console.error("Capture draft:", error));
  }, [open, text, atts]);

  useEffect(() => {
    if (!open) return;
    const closeOnBlur = ({ opening = false } = {}) => {
      if (!pickingFile.current && !pendingAttachments.current && !drag.current?.moved) {
        close({ resume: true, animate: !opening });
      }
    };
    if (api.isElectron) return api.onPanelBlur(closeOnBlur);
    window.addEventListener("blur", closeOnBlur);
    return () => window.removeEventListener("blur", closeOnBlur);
  }, [open, close]);

  // Closed without saving: a little goodbye (most of the time), and a promise to keep
  // anything you typed (always). Saving has its own reaction, so it doesn't use this.
  const dismiss = () => {
    const hadDraft = !!text.trim() || atts.length > 0;
    close({ onClosed: () => {
      if (!hadDraft && Math.random() > 0.7) return;
      setFidget("hop");
      later(() => setFidget(null), 600);
      clearTimeout(touchTimer.current);
      setTouch({ text: byeLine({ draft: hadDraft, asleep: dogPhaseNow().asleep }) });
      touchTimer.current = setTimeout(() => setTouch(null), 2400);
    } });
  };

  const attach = async (files) => {
    pendingAttachments.current++;
    try {
      const more = await files;
      if (more.length) {
        setAtts((current) => [...current, ...more]);
        ateIntoCard(more);
      }
      return more.length;
    } finally {
      pendingAttachments.current--;
    }
  };
  const save = async () => {
    // with attachments, the text becomes their note; on its own it's a note, link or to-do
    if (atts.length) for (const a of atts) await saveAttachment(a, text.trim());
    else if (text.trim()) await api.capture({ content: text });
    else return dismiss(); // Enter on an empty card just closes it
    const n = Math.max(1, atts.length);
    setText("");
    setAtts([]);
    close({ animate: false });
    savedNod(n);
  };

  // ---- what the dog is doing right now --------------------------------------
  const running = items.find((i) => isOpenTask(i) && i.startedAt);
  const runningEl = running ? (running.elapsedMin || 0) + (now - new Date(running.startedAt)) / 60000 : 0;
  const nextTimed = items
    .filter((i) => isOpenTask(i) && i.due && hasTime(i.due))
    .map((i) => ({ i, mins: (new Date(i.due) - now) / 60000 }))
    .filter((x) => x.mins > 0 && x.mins <= 60)
    .sort((a, b) => a.mins - b.mins)[0];
  liveSettings = settings;
  const { pose: timeOfDay, asleep } = dogPhase(now, settings);

  // Priority: carried > walking > something dragged over > reaction > typing > working > heads-up > being petted > hover > passing face > time of day
  const pose = carried
    ? "peek-surprised"
    : walk
      ? "running"
      : say && !open && !over
        ? say.pose || "peek-smile"
      : over
        ? "peek-starry"
        : mood ||
          (open
            ? "thinking"
            : running
              ? runningEl > adjustedEstimate(running, settings)
                ? "peek-surprised"
                : "holding"
              : nextTimed
                ? "peek-alert"
                : hover && heldPose
                  ? heldPose // hovering and pats change the words, never the shape
                  : face || timeOfDay);

  const idle = !open && !hover && !over && !carried && !walk && !mood && !say;

  const [poseLayer, shownPose] = usePetPose(pose, !!walk || carried);

  // Freeze whatever shape the dog has when your cursor arrives, until it leaves.
  useEffect(() => {
    setHeldPose(hover ? face || timeOfDay : null);
  }, [hover]);
  const wanders = settings.petWanders !== false && !reducedMotion();

  // Idle life: fidgets and passing faces every few seconds while awake.
  useEffect(() => {
    if (!idle || reducedMotion()) return;
    const t = setTimeout(
      () => {
        if (asleep) return; // a sleeping dog just sleeps
        if (!running && Math.random() < 0.35) {
          setFace(pick(IDLE_FACES));
          later(() => setFace(null), rand(2200, 4200));
        } else {
          setFidget(pick(FIDGETS));
          later(() => setFidget(null), 1100);
        }
      },
      rand(60000, 120000) // the odd fidget, every minute or two
    );
    return () => clearTimeout(t);
  }, [idle, asleep, running, face, fidget]);

  // Strolls: left alone for a bit, the dog walks along the bottom of the screen.
  // Depend on the settings and activity values that affect when the next stroll starts.
  const isWorking = !!running;
  const headsUp = !!nextTimed;
  const strollEvery = settings.strollEvery ?? 2;
  useEffect(() => {
    if (!idle || !wanders || isWorking || headsUp) return;
    // awake: a stroll every 1-3 minutes; asleep: the odd sleepy wander every 6-12 minutes
    // roughly every `strollEvery` minutes (Settings ▸ The dog); four times rarer asleep
    const every = strollEvery * 60000 * (asleep ? 4 : 1);
    const settleFor = lastPlaced + STAY_PUT_MS - Date.now();
    const t = setTimeout(() => api.petWander(), Math.max(settleFor, rand(every * 0.6, every * 1.4)));
    return () => clearTimeout(t);
  }, [idle, wanders, asleep, isWorking, headsUp, strollEvery, lastPlaced]);

  // ---- talking: little remarks, plan nudges, and the odd peek at your screen ----
  const live = useRef({});
  live.current = { items, settings, open, hover, walk, asleep, say, over };
  useEffect(() => {
    let timer;
    let lastPeek = Date.now() - 20 * 60 * 1000 + rand(3, 6) * 60 * 1000; // first peek a few minutes in
    let peekGap = rand(12, 30) * 60 * 1000;
    const recentKey = "stash-recent-quips";
    const recent = () => {
      try {
        return JSON.parse(localStorage.getItem(recentKey)) || [];
      } catch {
        return [];
      }
    };
    const remember = (text) => {
      try {
        localStorage.setItem(recentKey, JSON.stringify([text, ...recent()].slice(0, 25)));
      } catch {}
    };
    const show = (q) => {
      if (!q || !q.text) return;
      remember(q.text);
      setSay(q);
      setTimeout(() => setSay((cur) => (cur === q ? null : cur)), Math.max(6500, q.text.length * 95));
    };
    const tick = async () => {
      const st = live.current;
      const talks = st.settings.petTalks !== false && !reducedMotion();
      if (!talks) return schedule(60000);
      if (st.open || st.hover || st.over || st.walk || st.say) return schedule(rand(15000, 30000)); // busy, try again soon
      // 1am bedtime nudge wins over everything else, asleep or not.
      const bedKey = "stash-bedtime-last";
      let bedLast = 0;
      try { bedLast = Number(localStorage.getItem(bedKey)) || 0; } catch {}
      const bed = bedtimeLine(new Date(), bedLast);
      if (bed) {
        try { localStorage.setItem(bedKey, String(Date.now())); } catch {}
        show(bed);
        return schedule(rand(60000, 120000));
      }
      const peekOn = st.settings.petPeeks !== false && !st.asleep;
      if (peekOn && Date.now() - lastPeek > peekGap) {
        lastPeek = Date.now();
        peekGap = rand(12, 30) * 60 * 1000;
        setMood("sit-confused"); // a curious little look before it says anything
        const res = await api.petPeek();
        setMood(null);
        const line = res?.text || appLine(res?.app);
        if (line) show({ text: line, pose: "peek-happy" });
        else show(pickQuip({ items: st.items, settings: st.settings, asleep: st.asleep, recent: recent() }));
      } else {
        show(pickQuip({ items: st.items, settings: st.settings, asleep: st.asleep, recent: recent() }));
      }
      // roughly every `chatEvery` minutes (Settings ▸ The dog); much quieter asleep
      const every = (st.settings.chatEvery ?? 2) * 60000;
      schedule(st.asleep ? rand(6, 12) * 60000 : rand(every * 0.6, every * 1.5));
    };
    const schedule = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(tick, ms);
    };
    schedule(rand(20000, 35000)); // first remark shortly after you start
    return () => clearTimeout(timer);
  }, []);

  // Every hover: a quote you haven't seen recently. It stays while your cursor does,
  // so there's time to read it.
  const [quote, setQuote] = useState(null);
  const [boardPins, setBoardPins] = useState([]);
  useEffect(() => {
    const load = () =>
      api.pinsList().then((p) => {
        setBoardPins(p || []);
        // decode every pin ahead of time, so one is never waiting on its image
        for (const pin of p || []) {
          const im = new Image();
          im.src = mediaUrl(pin.file);
          im.decode?.().catch(() => {});
        }
      });
    load();
    return api.onPinsChanged(load);
  }, []);
  // The quote is the quietest thing the dog does. It waits for a still, deliberate
  // hover, and steps aside for anything else going on: a drag, a drop, a reaction,
  // a walk, the card. After an interruption it waits until your cursor leaves and returns.
  const quoteBlocked = useRef(false);
  const busy = over || carried || !!walk || !!touch || !!mood || open;
  useEffect(() => {
    if (!hover) {
      quoteBlocked.current = false;
      setQuote(null);
    }
  }, [hover]);
  useEffect(() => {
    if (busy && hover) {
      quoteBlocked.current = true;
      setQuote(null);
    }
  }, [busy, hover]);
  useEffect(() => {
    if (!hover || busy || quote || quoteBlocked.current) return;
    const t = setTimeout(() => {
      if (!quoteBlocked.current) setQuote(nextQuote(boardPins, settings.quoteMix ?? 0.7));
    }, (settings.hoverDelay ?? 0.35) * 1000); // long enough to ignore a brush-past (Settings ▸ Hover quotes)
    return () => clearTimeout(t);
  }, [hover, busy, quote]);

  // A new version downloaded in the background: the dog mentions it once, when it's free.
  // Click the bubble to restart into it; otherwise it goes in next time Stash quits.
  const [update, setUpdate] = useState(null);
  useEffect(() => {
    const take = (st) => setUpdate(st?.status === "ready" ? st.latest : null);
    api.updateStatus().then(take);
    return api.onUpdate(take);
  }, []);
  useEffect(() => {
    if (!update || busy || say || walk || hover) return;
    const key = "stash-update-told";
    try {
      if (localStorage.getItem(key) === update) return;
    } catch {}
    const t = setTimeout(() => {
      try {
        localStorage.setItem(key, update);
      } catch {}
      const q = { text: `psst, I learned new tricks (v${update}). restart to see?`, update: true };
      setSay(q);
      setTimeout(() => setSay((cur) => (cur === q ? null : cur)), 25000);
    }, 4000);
    return () => clearTimeout(t);
  }, [update, busy, say, walk, hover]);

  // Hovering for a moment counts as a pat.
  useEffect(() => {
    if (!hover) return setPetting(false);
    const t = setTimeout(() => setPetting(true), 1600);
    return () => clearTimeout(t);
  }, [hover]);

  // ---- the speech bubble ---------------------------------------------------
  let bubble = null;
  const showQuote = hover && !!quote && !busy;
  const showInlineQuote = showQuote && !api.isElectron;
  useEffect(() => {
    if (api.isElectron) api.petShowQuote(showQuote ? quote : null);
  }, [showQuote, quote]);
  if (touch) bubble = touch.text; // a reaction always comes first
  else if (showInlineQuote) bubble = quote.pin ? `pin:${quote.pin}` : quote.text;
  else if (running) {
    bubble = `${fmtDuration(runningEl) || "0 min"} in${runningEl > adjustedEstimate(running, settings) ? " · past your guess" : ""}`;
  } else if (nextTimed) bubble = `${nextTimed.i.title.slice(0, 22)} in ${Math.round(nextTimed.mins)} min`;
  else if (say) bubble = say.text;

  const shown = carried ? null : open ? touch?.text : bubble;

  // On a wall the dog turns 90°, feet against the wall, head the way it's going (up when resting).
  const side = carried ? "free" : walk?.edge || edge;
  const onWall = side === "left" || side === "right";
  const forward = (walk?.dir ?? 0) > 0;
  const rotation = side === "left" ? "90deg" : side === "right" ? "-90deg" : "0deg";
  // The drawings face left. The right wall reverses which way is head-up.
  const mirror = side === "right" ? !forward : forward;
  const facing = mirror ? -1 : 1;
  const DOG_W = settings.dogSize ?? 140; // Settings ▸ The dog ▸ Size
  const DOG_H = stageHeight(DOG_W);
  const cardWindowLimits = open ? {
    maxWidth: Math.min(600, window.screen.availWidth),
    maxHeight: Math.min(600, window.screen.availHeight),
  } : undefined;

  const showPanel = api.isElectron && (open || (!!shown && !walk && !showQuote));
  const { panel, content, limits } = usePetPanel(showPanel, ta);
  const panelContents = (
    <>
      {open && (
        <div className="petcard">
          {atts.length > 0 && (
            <div className="atts">
              {atts.map((a) => (
                <div key={a.id} className={`att att-${a.kind}`} title={a.name}>
                  {a.kind === "image" ? (
                    <img src={a.preview} alt={a.name} />
                  ) : (
                    <>
                      <span className="fileglyph">{(a.name.split(".").pop() || "file").slice(0, 4).toUpperCase()}</span>
                      <span className="filename">{a.name}</span>
                    </>
                  )}
                  <button className="attx" aria-label={`Remove ${a.name}`} onClick={() => setAtts((x) => x.filter((y) => y.id !== a.id))}>×</button>
                </div>
              ))}
            </div>
          )}
          <textarea
            ref={ta}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={atts.length ? "add a note (optional)…" : "dump anything… paste an image, link or PDF"}
            onPaste={(e) => {
              const hasFiles = [...(e.clipboardData?.items || [])].some((i) => i.kind === "file");
              if (!hasFiles) return; // plain text and links paste normally
              e.preventDefault();
              attach(attachmentsFromDataTransfer(e.clipboardData));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                save();
              }
              if (e.key === "Escape") dismiss();
              if (e.key === "Backspace" && !text && atts.length) setAtts((x) => x.slice(0, -1));
            }}
          />
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onCancel={() => { pickingFile.current = false; }}
            onChange={async (e) => {
              try {
                await attach(filesToAttachments(e.target.files));
              } finally {
                pickingFile.current = false;
                e.target.value = "";
              }
              ta.current?.focus();
            }}
          />
          <div className="petrow">
            <button className="link" onClick={() => {
              pickingFile.current = true;
              picker.current.click();
            }}>+ add file</button>
            <button className="link" onClick={() => api.openMain()}>open stash</button>
            <span className="hint">↵ save · esc</span>
          </div>
        </div>
      )}
      {shown && !walk &&
        (!open && say && shown === say.text ? (
          <button
            className={`bubble talk ${say.action || say.update ? "act" : ""}`}
            key={shown}
            onClick={() => {
              if (say.update) api.installUpdate(); // quits, swaps in the new version, opens it again
              else if (say.action) api.openMain(say.action); // e.g. open that card, or the Plans view
              setSay(null);
            }}
          >
            {shown}
            {(say.action || say.update) && <span className="bubble-go" aria-hidden="true"> {say.update ? "↻" : "↗"}</span>}
          </button>
        ) : (
          showInlineQuote ? (
            <QuoteBubble key={shown} quote={quote} />
          ) : (
            <div className="bubble" key={shown}>
              {shown}
            </div>
          )
        ))}
    </>
  );

  return (
    <div
      className={`pet ${open ? "open" : ""} ${over ? "over" : ""} edge-${side} ${onWall ? "on-wall" : ""} ${api.isElectron && showQuote ? "quote-active" : ""}`}
      onDragEnter={(e) => {
        e.preventDefault();
        dragDepth.current += 1;
        if (dragDepth.current > 1) return; // moving between the dog's own parts
        api.petStopWalk();
        setOver(true);
        // it notices what you're bringing and gets excited about it (quietly if you're writing)
        clearTimeout(touchTimer.current);
        if (!open) setTouch({ text: dragLine(dragKind(e.dataTransfer)), drag: true });
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current > 0) return;
        setOver(false);
        // took it away? sometimes it's a little disappointed
        clearTimeout(touchTimer.current);
        if (!open && Math.random() < 0.4) {
          setTouch({ text: leaveLine() });
          touchTimer.current = setTimeout(() => setTouch(null), 2200);
        } else setTouch(null);
      }}
      onDrop={async (e) => {
        e.preventDefault();
        dragDepth.current = 0;
        setOver(false);
        const count = Math.max(1, [...(e.dataTransfer.items || [])].filter((i) => i.kind === "file").length);
        if (open) {
          // card is open: attach it, so it gets saved together with the note
          const t = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain"); // read before any await
          if (await attach(attachmentsFromDataTransfer(e.dataTransfer))) return;
          if (t) {
            setText((x) => (x ? x + " " : "") + t.trim());
            ateIntoCard([{}]);
          } else setTouch(null);
          return;
        }
        if (await captureFromDataTransfer(e.dataTransfer, "")) feed(count);
        else setTouch(null);
      }}
    >
      <div className="petinner" ref={inner} style={api.isElectron ? undefined : cardWindowLimits}>
        {!api.isElectron && panelContents}
      <div
        className={`dogwrap ${walk ? "walking" : ""} ${walk?.run ? "sprinting" : ""} ${fidget ? `fidget-${fidget}` : ""} ${carried ? "carried" : ""}`}
        style={{ "--facing": facing }}
        // In the app, hover comes from the real cursor position (see onHover). In a browser, use mouse events.
        onMouseEnter={() => !api.isElectron && setHover(true)}
        onMouseLeave={() => !api.isElectron && setHover(false)}
        onPointerDown={(e) => {
          if (e.button !== 0 || drag.current) return;
          api.petPauseWalk();
          drag.current = { pointerId: e.pointerId, target: e.currentTarget, x: e.screenX, y: e.screenY, moved: false };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const active = drag.current;
          if (!active || active.pointerId !== e.pointerId) return;
          // A moving native window can miss pointerup. Never move after the button is released.
          if (!(e.buttons & 1)) {
            finishDrag(e.pointerId);
            return;
          }
          const dx = e.screenX - active.x;
          const dy = e.screenY - active.y;
          if (!active.moved && Math.abs(dx) + Math.abs(dy) <= 3) return;
          if (!active.moved) {
            setCarried(true);
          }
          active.moved = true;
          active.x = e.screenX;
          active.y = e.screenY;
          api.petMoveBy(dx, dy);
        }}
        onPointerCancel={(e) => finishDrag(e.pointerId)}
        onLostPointerCapture={(e) => finishDrag(e.pointerId)}
        onPointerUp={(e) => {
          const finished = finishDrag(e.pointerId);
          if (!finished || finished.moved) return;
          // one click: the card, right away. a quick second click: the Stash window.
          const now = Date.now();
          if (now - lastClick.current < 300) {
            lastClick.current = 0;
            close({ animate: false });
            api.openMain();
            return;
          }
          lastClick.current = now;
          if (open && !cardExit.current) dismiss();
          else openCard();
        }}
      >
        {/* the box swaps width and height on a wall, so the window fits the turned dog */}
        <div className="orient" style={{ width: onWall ? DOG_H : DOG_W, height: onWall ? DOG_W : DOG_H }}>
        <div className="flip" style={{ width: DOG_W, height: DOG_H, rotate: rotation }}>
          <div className="pose-motion" ref={poseLayer}>
            <Dog pose={shownPose} size={DOG_W} />
          </div>
          {walk && (
            // little dust puffs kicked up behind the running dog
            <span className="dust" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
        </div>
        </div>
      </div>
      </div>
      {showPanel && panel && createPortal(
        <div className="pet-panel" ref={content} style={limits}>{panelContents}</div>,
        panel.document.body,
      )}
    </div>
  );
}

const hoverQuoteWindow = api.isElectron && new URLSearchParams(window.location.search).has("hoverQuote");
const root = createRoot(document.getElementById("root"));
if (hoverQuoteWindow) root.render(<HoverQuote />);
else readCaptureDraft().catch((error) => console.error("Capture draft:", error))
  .then((initialDraft) => root.render(<Pet initialDraft={initialDraft} />));
