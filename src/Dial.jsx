import { useEffect, useLayoutEffect, useRef, useState } from "react";

// Building blocks for Stash's panels, after DialKit: folders that fold away, compact rows
// (label left, value right), switches, and sliders that fill the row. Used by the card
// panel and Settings.

// Saves a text field a moment after you stop typing.
export function useDebouncedSave(value, saved, save, ms = 400) {
  useEffect(() => {
    if (value === saved) return;
    const t = setTimeout(() => save(value), ms);
    return () => clearTimeout(t);
  }, [value]);
}

// A textarea that grows with its text, so nothing is ever cut off.
export function GrowText({ value, onChange, className, placeholder, ariaLabel }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = el.scrollHeight + "px";
  }, [value]);
  return <textarea ref={ref} rows={1} className={className} value={value} placeholder={placeholder} aria-label={ariaLabel} onChange={(e) => onChange(e.target.value)} />;
}

export function Folder({ id, title, defaultOpen = true, children }) {
  const key = `stash-folder-${id}`;
  const [open, setOpen] = useState(() => {
    try {
      const v = localStorage.getItem(key);
      return v === null ? defaultOpen : v === "1";
    } catch {
      return defaultOpen;
    }
  });
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(key, open ? "0" : "1");
    } catch {}
  };
  return (
    <section className={`dk-folder ${open ? "open" : ""}`}>
      <button className="dk-folderhead" onClick={toggle} aria-expanded={open}>
        <span>{title}</span>
        <span className="dk-chev" aria-hidden="true">⌄</span>
      </button>
      {open && <div className="dk-rows">{children}</div>}
    </section>
  );
}

export const Row = ({ label, children, className = "" }) => (
  <div className={`dk-row ${className}`}>
    <span className="dk-label">{label}</span>
    <span className="dk-value">{children}</span>
  </div>
);

export function Toggle({ label, on, onChange }) {
  return (
    <button className="dk-row dk-toggle" role="switch" aria-checked={!!on} onClick={() => onChange(!on)}>
      <span className="dk-label">{label}</span>
      <span className={`dk-switch ${on ? "on" : ""}`} aria-hidden="true">
        <i />
      </span>
    </button>
  );
}

// A row that is its own slider: drag across it (or use arrow keys) to set the value.
export function Slider({ label, value, min, max, step, format, onChange }) {
  const [v, setV] = useState(value);
  const ref = useRef(null);
  const dragging = useRef(false);
  useEffect(() => setV(value), [value]);
  const fromX = (clientX) => {
    const r = ref.current.getBoundingClientRect();
    const t = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    return Math.round((min + t * (max - min)) / step) * step;
  };
  const pct = ((v - min) / (max - min)) * 100;
  return (
    <div
      ref={ref}
      className="dk-row dk-slider"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={v}
      aria-valuetext={format(v)}
      onPointerDown={(e) => {
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        setV(fromX(e.clientX));
      }}
      onPointerMove={(e) => dragging.current && setV(fromX(e.clientX))}
      onPointerUp={() => {
        dragging.current = false;
        onChange(v);
      }}
      onKeyDown={(e) => {
        const d = e.key === "ArrowRight" || e.key === "ArrowUp" ? step : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -step : 0;
        if (!d) return;
        e.preventDefault();
        const n = Math.min(max, Math.max(min, v + d));
        setV(n);
        onChange(n);
      }}
    >
      <span className="dk-fill" style={{ width: `${pct}%` }} />
      <span className="dk-label">{label}</span>
      <span className="dk-value">{format(v)}</span>
    </div>
  );
}

