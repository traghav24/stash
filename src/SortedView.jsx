import ItemCard from "./ItemCard.jsx";
import { kindOf } from "./search.js";

const TYPE_ORDER = ["Plans", "Notes", "Images", "Links", "Songs", "Code", "PDFs", "Files"];

// A tidy read of the same saves: grouped by theme (what it's about) or by type (what
// it is). Read-only; your free-form board keeps its own arrangement.
export default function SortedView({ items, by, onOpen, query }) {
  const groups = new Map();
  for (const it of items) {
    const key = by === "types" ? kindOf(it) : it.cluster || "Unsorted";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  const sections = [...groups.entries()]
    .map(([name, list]) => ({ name, list: list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)) }))
    .sort((a, b) => (by === "types" ? TYPE_ORDER.indexOf(a.name) - TYPE_ORDER.indexOf(b.name) : b.list.length - a.list.length || a.name.localeCompare(b.name)));

  if (!items.length) {
    return (
      <div className="sorted empty-search">
        <p>{query ? `Nothing matches "${query}".` : "Nothing here yet."}</p>
      </div>
    );
  }

  return (
    <div className="sorted">
      {sections.map((sec) => (
        <section key={sec.name} className="ssec">
          <h2 className="ssec-head">
            {sec.name} <span className="ccount">{sec.list.length}</span>
          </h2>
          <div className="sgrid">
            {sec.list.map((it) => (
              <button key={it.id} className="scell" onClick={() => onOpen(it.id)} aria-label={`Open ${it.title || it.content || "card"}`}>
                <ItemCard item={it} />
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
