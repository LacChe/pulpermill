import "./text-setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { story, schema } from "./fixture.mjs";
import { nextProject } from "../../web/nextstory.js";
import { projectSnapshot, readProject, settledProject } from "../../web/logic.js";
import { storyStarted } from "../../web/gate.js";

const finished = () => {
  const p = story();
  p.setup.chapter_count = 1;
  p.card_notes = [{ id: "n1", card: "world", text: "Make it wetter" }];
  p.example_chapter = "An old chapter.";
  p.shifts.entries.push(
    { id: "s1", beat: "b0000001", card: "entanglements", target: null, patch: { ties: [{ op: "replace", id: "t1000001", values: { edge: "to let her go" } }] } },
    { id: "s2", beat: "b0000001", card: "characters", target: "c0000001", patch: { fear: "Being left" } },
  );
  return p;
};

test("there is no next project until every chapter is written", () => {
  assert.equal(nextProject(schema, story()), null);
});

test("the next project holds the cards as the story left them, with the same ids", () => {
  const p = finished();
  const next = nextProject(schema, p);
  assert.equal(next.entanglements.ties.find((t) => t.id === "t1000001").edge, "to let her go");
  assert.equal(next.characters.find((c) => c.id === "c0000001").fear, "Being left");
  assert.deepEqual(next.style, p.style);
  assert.deepEqual(next.world, p.world);
  assert.deepEqual([next.title, next.output_language], [p.title, "en"]);
});

test("everything that belonged to the finished story is left blank, and it opens unlocked", () => {
  const next = nextProject(schema, finished());
  assert.deepEqual(Object.keys(next).sort(), ["characters", "entanglements", "output_language", "schema_version", "style", "title", "world"]);
  const opened = settledProject(schema, next);
  assert.equal(opened.setup.protagonist, "");
  assert.deepEqual(opened.outline.beats, []);
  assert.equal(storyStarted(next), false);
  assert.equal(readProject(projectSnapshot(schema, next), schema).ok, true);
});

test("the finished project is not changed, and the two share nothing", () => {
  const p = finished();
  const before = JSON.stringify(p);
  const next = nextProject(schema, p);
  next.characters[0].name = "Someone else";
  next.world.places.length = 0;
  assert.equal(JSON.stringify(p), before);
});

test("a save that still holds an after-story copy opens without it", () => {
  const old = { ...story(), after_story: { style: {}, characters: [], world: {}, entanglements: {} }, end_note: { id: "e1", problems: 0 } };
  const read = readProject(JSON.stringify(old), schema);
  assert.equal(read.ok, true);
  assert.deepEqual(["after_story" in read.project, "end_note" in read.project], [false, false]);
});
