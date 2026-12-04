// Her notes per slide, kept in D.slideNotes (v7, several per slide since v10, see migrate in store.js):
//   { [src]: { [page]: [{ text, at: "YYYY-MM-DD" }, …] } }
// `src` is the quiz source of the PDF (a lecture id, or "fiche:<id>" for an uploaded fiche; see
// sources.js), `page` the PDF page, from 1. Pure functions: the PDF viewer (viewer.js) and the
// views call them with D.slideNotes. Also read by the export (pdf-export.js) and "Use my notes" (mynotes-core.js).

/** The notes of one PDF, `{}` when it has none. */
export const notesOf = (all, src) => (all && src && all[src]) || {};

/** The notes of a page's entry as a list; an entry from before v10 is a single note. */
export const noteItems = entry => (Array.isArray(entry) ? entry : [entry]).filter(n => n && typeof n === "object");

/** The notes of a page, [] when there are none: [{ text, at }]. */
export const notesAt = (all, src, page) => noteItems(notesOf(all, src)[page]);

/** How many notes a PDF carries, over all its slides. */
export const noteCount = (all, src) => Object.values(notesOf(all, src)).reduce((n, e) => n + noteItems(e).length, 0);

/** v10: the single note of each slide becomes a list of one. Lists are left as they are. */
export function migrateNotes(all) {
  for (const pages of Object.values(all))
    for (const [page, entry] of Object.entries(pages || {})) if (!Array.isArray(entry)) pages[page] = noteItems(entry);
}

/**
 * Writes the notes of a page into `all` (D.slideNotes): `texts`, in order, replace those it had. A
 * text with nothing but spaces is dropped, a note whose text did not change keeps its date, and a
 * page or PDF left without notes loses its entry. Returns whether anything changed.
 */
export function setNotes(all, src, page, texts, day) {
  const key = String(page);
  const had = notesAt(all, src, key);
  const now = texts.filter(t => String(t ?? "").trim()).map(text => ({ text, at: had.find(n => n.text === text)?.at ?? day }));
  if (now.length === had.length && now.every((n, i) => n.text === had[i].text)) return false;
  if (now.length) (all[src] ??= {})[key] = now;
  else {
    delete all[src][key];
    if (!Object.keys(all[src]).length) delete all[src];
  }
  return true;
}

/** The first line of a note, cut to `max` characters, for lists. */
export function firstLine(text, max = 70) {
  const line = String(text ?? "").split("\n").map(s => s.trim()).find(Boolean) || "";
  return line.length > max ? line.slice(0, max - 1).trimEnd() + "…" : line;
}

/** The notes of one PDF as a list in page order, one entry per note: [{ page, first, at }]. */
export const noteList = (all, src) =>
  Object.entries(notesOf(all, src))
    .flatMap(([page, e]) => noteItems(e).map(n => ({ page: Number(page), first: firstLine(n.text), at: n.at })))
    .filter(n => n.page > 0)
    .sort((a, b) => a.page - b.page);

/**
 * The page that shows most within the visible band [top, bottom] of a scrolled list of pages.
 * `boxes` are [{ page, top, bottom }] in the same coordinates, in page order. On a tie the
 * earlier page wins; with nothing visible, the page nearest the band.
 */
export function mostVisible(boxes, top, bottom) {
  let best = null, bestSeen = 0, near = null, nearGap = Infinity;
  for (const b of boxes) {
    const seen = Math.min(b.bottom, bottom) - Math.max(b.top, top);
    if (seen > bestSeen) { best = b.page; bestSeen = seen; }
    const gap = Math.min(Math.abs(b.top - bottom), Math.abs(b.bottom - top));
    if (gap < nearGap) { near = b.page; nearGap = gap; }
  }
  return best ?? near;
}

/** Keeps a page number inside 1..count; anything that is not a number gives `fallback`. */
export function clampPage(value, count, fallback = 1) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || !count) return fallback;
  return Math.min(count, Math.max(1, n));
}
