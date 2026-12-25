import "./text-setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { schema } from "./helpers.mjs";
import { newProject, projectSnapshot, readProject } from "../../web/logic.js";
import {
  setChapterNote, chapterNoteFor, copyNote, putNote, removeNote, pruneNotes,
} from "../../web/modelnotes.js";

const golden = JSON.parse(readFileSync(new URL("../shared/contract-vectors.json", import.meta.url), "utf8")).project_notes;
const stripIds = (value) => JSON.parse(JSON.stringify(value, (key, v) => (key === "id" ? undefined : v)));

test("the notes the page writes have exactly the fields of the shared example, which the Pydantic models also accept", () => {
  const project = newProject(schema);
  setChapterNote(project, "c0000001", {
    changes: [{ label: "Status", before: "suspects", after: "knows" }],
    warnings: [{ text: golden.chapter_notes[0].warnings[0].text }],
    before: "The first version of the chapter.",
  });
  setChapterNote(project, "c0000002", {});
  assert.deepEqual(stripIds(project.chapter_notes), stripIds(golden.chapter_notes));
  for (const n of project.chapter_notes) assert.match(n.id, /^[0-9a-f]{8}$/);
  assert.equal("plan_notes" in project, false, "the model's thinking is not kept");
});

test("notes read back the way the panels show them", () => {
  const project = newProject(schema);
  setChapterNote(project, "c1", { changes: [{ label: "Status", before: "", after: "knows" }], warnings: [{ text: "Careful." }], before: "Old." });
  assert.deepEqual(chapterNoteFor(project, "c1"), { changes: [{ label: "Status", before: "", after: "knows" }], warnings: [{ text: "Careful." }], before: "Old." });
  assert.equal(chapterNoteFor(project, "nope"), null);
});
test("a note is replaced as a whole, one per chapter, and the key goes when the last note does", () => {
  const project = newProject(schema);
  assert.equal("chapter_notes" in project, false, "a project with no notes has no keys");
  setChapterNote(project, "c1", { warnings: [{ text: "one" }] });
  setChapterNote(project, "c2", { warnings: [{ text: "two" }] });
  setChapterNote(project, "c1", { warnings: [{ text: "again" }] });
  assert.equal(project.chapter_notes.length, 2);
  assert.deepEqual(chapterNoteFor(project, "c1").warnings, [{ text: "again" }]);
  removeNote(project, "chapter", "c1");
  removeNote(project, "chapter", "c2");
  assert.equal("chapter_notes" in project, false);
});

test("Undo can put a note back exactly, or take it away again", () => {
  const project = newProject(schema);
  setChapterNote(project, "c1", { changes: [{ label: "A", before: "x", after: "y" }], warnings: [] });
  const was = copyNote(project, "chapter", "c1");
  setChapterNote(project, "c1", { changes: [], warnings: [{ text: "new" }], before: "old text" });
  putNote(project, "chapter", "c1", was);
  assert.deepEqual(project.chapter_notes, [was], "same ids, same words");
  const none = copyNote(project, "chapter", "c2");
  assert.equal(none, null);
  setChapterNote(project, "c2", {});
  putNote(project, "chapter", "c2", none);
  assert.equal(project.chapter_notes.length, 1);
});
test("notes about something that is gone are dropped, and the rest are kept", () => {
  const project = { ...newProject(schema), chapters: [{ id: "c1", beat: "b1" }] };
  setChapterNote(project, "c1", {});
  setChapterNote(project, "c9", {});
  assert.equal(pruneNotes(project), true);
  assert.deepEqual(project.chapter_notes.map((n) => n.chapter), ["c1"]);
  assert.equal(pruneNotes(project), false);
});
test("notes that do not look right are ignored, never trusted", () => {
  const project = { ...newProject(schema), chapter_notes: [1, null, { chapter: "c1", changes: "x", warnings: [5, { text: "ok" }] }] };
  assert.deepEqual(chapterNoteFor(project, "c1"), { changes: [], warnings: [{ text: "ok" }] });
});

test("notes are saved with the project and come back when it is opened", () => {
  const project = newProject(schema);
  setChapterNote(project, "c1", { warnings: [{ text: "Careful." }] });
  const read = readProject(projectSnapshot(schema, project), schema);
  assert.equal(read.ok, true);
  assert.deepEqual(chapterNoteFor(read.project, "c1"), { changes: [], warnings: [{ text: "Careful." }] });
  assert.equal("chapter_notes" in JSON.parse(projectSnapshot(schema, newProject(schema))), false, "a project without notes is unchanged");
});
