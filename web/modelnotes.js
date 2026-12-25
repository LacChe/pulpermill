// What the model said, kept in the project so the writer can read it again after reopening the file: what the page showed after a chapter was made (chapter notes). No
// DOM, so Node can test it. The shape is the Pydantic model ChapterNote in pulpermill/schema/project.py, and tests/shared/contract-vectors.json holds an example both sides check.
//
// These are display records. They are never sent to a model, and nobody edits them. A note is replaced as a whole when the
// thing it is about is made again, and is dropped when that thing is gone (pruneNotes). A project with no notes has none
// of these keys. A note that does not look right is ignored rather than trusted.
import { newId } from "./logic.js";

const copy = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const KINDS = { chapter: { key: "chapter_notes", link: "chapter" } };
const listOf = (project, key) => (Array.isArray(project[key]) ? project[key].filter(isObject) : []);
const lines = (value) => (Array.isArray(value) ? value.filter(isObject) : []);

// Put `note` (a raw stored note, or null to remove) in place of whatever the project holds for that target.
function put(project, kind, targetId, note) {
  const { key, link } = KINDS[kind];
  const kept = listOf(project, key).filter((n) => n[link] !== targetId);
  if (note) kept.push(note);
  if (kept.length) project[key] = kept; else delete project[key];
}

const raw = (project, kind, targetId) => listOf(project, KINDS[kind].key).find((n) => n[KINDS[kind].link] === targetId) ?? null;
const taken = (project, kind) => listOf(project, KINDS[kind].key).map((n) => n.id);

// For Undo: a copy of the stored note as it is now (or null), and putting it back.
export function copyNote(project, kind, targetId) { return copy(raw(project, kind, targetId)); }
export function putNote(project, kind, targetId, note) { put(project, kind, targetId, copy(note)); }
export function removeNote(project, kind, targetId) { put(project, kind, targetId, null); }

// ---- Chapter notes: {changes: [{label, before, after}], warnings: [{text}], before?} ----------------------------------------
export function setChapterNote(project, chapterId, { changes = [], warnings = [], before }) {
  const ids = [];
  const next = () => { const id = newId(ids); ids.push(id); return id; };
  const note = { id: newId(taken(project, "chapter")), chapter: chapterId };
  note.changes = changes.map((c) => ({ id: next(), label: String(c.label ?? ""), before: String(c.before ?? ""), after: String(c.after ?? "") }));
  note.warnings = warnings.map((w) => ({ id: next(), text: String(w.text ?? "") }));
  if (typeof before === "string") note.before = before;
  put(project, "chapter", chapterId, note);
}

export function chapterNoteFor(project, chapterId) {
  const note = raw(project, "chapter", chapterId);
  if (!note) return null;
  const out = {
    changes: lines(note.changes).map((c) => ({ label: String(c.label ?? ""), before: String(c.before ?? ""), after: String(c.after ?? "") })),
    warnings: lines(note.warnings).map((w) => ({ text: String(w.text ?? "") })),
  };
  if (typeof note.before === "string") out.before = note.before;
  return out;
}

// ---- Tidying ------------------------------------------------------------------------------------------------------
// Drops notes about a chapter that does not exist. Returns true when it removed anything.
export function pruneNotes(project) {
  let changed = false;
  const chapters = new Set((project.chapters ?? []).map((c) => c.id));
  for (const [kind, ids] of [["chapter", chapters]]) {
    const { key, link } = KINDS[kind];
    if (!(key in project)) continue;
    const all = listOf(project, key);
    const kept = all.filter((n) => ids.has(n[link]));
    if (kept.length !== (Array.isArray(project[key]) ? project[key].length : 0)) changed = true;
    if (kept.length) project[key] = kept; else delete project[key];
  }
  return changed;
}
