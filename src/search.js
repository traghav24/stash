// Search across everything a save carries: its words, your note, its theme and tags,
// the site it came from, and file names. Every word you type has to match somewhere.

const domainOf = (u) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

// The kind of thing a save is, in words people actually search for.
export function kindOf(it) {
  if (it.isTask) return "Plans";
  return { note: "Notes", text: "Notes", image: "Images", link: "Links", music: "Songs", code: "Code", file: /\.pdf$/i.test(it.file || it.title || "") ? "PDFs" : "Files" }[it.type] || "Notes";
}

const haystack = (it) =>
  [it.title, it.content, it.note, it.cluster, ...(it.tags || []), domainOf(it.source), it.source, (it.file || "").split("/").pop(), kindOf(it), it.firstStep]
    .filter(Boolean)
    .join(" \n ")
    .toLowerCase();

// Returns matching saves, best first (title hits above body hits, then newest).
export function searchItems(items, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  const scored = [];
  for (const it of items) {
    const hay = haystack(it);
    if (!words.every((w) => hay.includes(w))) continue;
    const title = (it.title || it.content || "").toLowerCase();
    const score = words.reduce((s, w) => s + (title.includes(w) ? 3 : 0) + ((it.cluster || "").toLowerCase().includes(w) ? 2 : 0) + 1, 0);
    scored.push({ it, score });
  }
  return scored.sort((a, b) => b.score - a.score || (a.it.createdAt < b.it.createdAt ? 1 : -1)).map((x) => x.it);
}
