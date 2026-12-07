import "./text-setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { schema, readyProject, writeNext } from "./helpers.mjs";
import { createMock } from "../../web/mock.js";
import { createClient } from "../../web/client.js";
import { makeAfterStory } from "../../web/endstory.js";
import { lockStaticCards } from "../../web/gate.js";
import { story as fixtureStory } from "./fixture.mjs";
import { storyMarkdown, storyFileName, cardFiles, readCardFile, CARD_FILE_KEY } from "../../web/exporting.js";

async function story(chapters, withEnd = false) {
  const project = await readyProject();
  project.title = "The Salt Coast!";
  project.setup.chapter_count = chapters;
  lockStaticCards(project);
  const mock = createMock(schema, { delay: 0 });
  const client = createClient({ setting: { ok: true, kind: "mock" }, mock, pollEvery: 5 });
  for (let n = 1; n <= chapters; n++) {
    await writeNext(client, project);
  }
  if (withEnd) project.after_story = makeAfterStory(project).after;
  return project;
}

test("the story is the title and every written chapter in order, in one markdown file", async () => {
  const project = await story(3);
  project.chapters.reverse();                       // the order in the file does not depend on how they are stored
  const text = storyMarkdown(project);
  assert.match(text, /^# The Salt Coast!\n\n## Chapter 1\n\nMock chapter 1 of 3\./);
  assert.ok(text.indexOf("## Chapter 1") < text.indexOf("## Chapter 2") && text.indexOf("## Chapter 2") < text.indexOf("## Chapter 3"));
  assert.equal(storyFileName(project), "the-salt-coast-story.md");
  assert.equal(storyMarkdown({ chapters: [] }), "# Untitled story\n");
});

test("each card is its own file: the portable ones, and the entanglements for the writer's records", async () => {
  const project = await story(1);
  const files = cardFiles(schema, project);
  assert.deepEqual(files.map((f) => f.name), [
    "the-salt-coast-style.json", "the-salt-coast-character-1-suvi.json", "the-salt-coast-character-2-ola.json", "the-salt-coast-world.json",
    "the-salt-coast-entanglements.json",
  ]);
  assert.deepEqual(files.map((f) => JSON.parse(f.text)[CARD_FILE_KEY]), ["style", "characters", "characters", "world", "entanglements"]);
  assert.equal(new Set(files.map((f) => f.name)).size, files.length);
  assert.equal(readCardFile(files[4].text, schema).reason, "not_portable", "it can be kept, but not brought into another story");
});

// A finished story whose chapter changed the edge of one tie, as the model's chapters do.
const finished = () => {
  const p = fixtureStory();
  p.setup.chapter_count = 1;
  p.shifts.entries.push({ id: "s1", beat: "b0000001", card: "entanglements", target: null, patch: { ties: [{ op: "replace", id: "t1000001", values: { edge: "to bring her daughter home, whatever it costs" } }] } });
  p.after_story = makeAfterStory(p).after;
  return p;
};
const edgeOf = (file) => JSON.parse(file.text).values.ties.find((t) => t.id === "t1000001").edge;

test("after the story, the cards it left alone are given once and the one it changed twice, named for before and after", () => {
  const files = cardFiles(schema, finished());
  assert.deepEqual(files.map((f) => f.name), [
    "the-salt-coast-style.json", "the-salt-coast-character-1-suvi.json", "the-salt-coast-character-2-marit.json", "the-salt-coast-world.json",
    "the-salt-coast-before-story-entanglements.json", "the-salt-coast-after-story-entanglements.json",
  ]);
  assert.deepEqual(files.map((f) => f.label), ["Style", "Suvi", "Marit", "World", "Before the story: Entanglements", "After the story: Entanglements"]);
  const [before, after] = files.slice(4);
  assert.equal(edgeOf(before), "to bring her daughter home");
  assert.equal(edgeOf(after), "to bring her daughter home, whatever it costs", "the latest entanglements are the ones that have the story's changes");
  assert.equal(new Set(files.map((f) => f.name)).size, files.length);
});

test("a story that changed nothing gives every card once, and one a chapter did change a person in gives that person twice", () => {
  const quiet = fixtureStory();
  quiet.setup.chapter_count = 1;
  quiet.after_story = makeAfterStory(quiet).after;
  assert.deepEqual(cardFiles(schema, quiet).map((f) => f.name.replace("the-salt-coast-", "")),
    ["style.json", "character-1-suvi.json", "character-2-marit.json", "world.json", "entanglements.json"]);
  const moved = finished();
  moved.shifts.entries.push({ id: "s2", beat: "b0000001", card: "characters", target: "c0000001", patch: { fear: "Her mother" } });
  moved.after_story = makeAfterStory(moved).after;
  const names = cardFiles(schema, moved).map((f) => f.name.replace("the-salt-coast-", ""));
  assert.ok(names.includes("before-story-character-1-suvi.json") && names.includes("after-story-character-1-suvi.json"));
  assert.ok(names.includes("character-2-marit.json"), "the person it left alone is still given once");
});

test("a card file reads back as the same card", async () => {
  const project = await story(1);
  for (const f of cardFiles(schema, project).filter((file) => JSON.parse(file.text)[CARD_FILE_KEY] !== "entanglements")) {      // that one is kept, not brought in
    const read = readCardFile(f.text, schema);
    assert.equal(read.ok, true, f.name);
    assert.deepEqual(read.ignored, [], f.name);
    assert.deepEqual(read.values, JSON.parse(f.text).values);
  }
});

test("a bad card file is refused with a reason, and strangers are ignored", async () => {
  assert.equal(readCardFile("nope", schema).reason, "unreadable");
  assert.equal(readCardFile("{}", schema).reason, "not_card_file");
  assert.equal(readCardFile(JSON.stringify({ [CARD_FILE_KEY]: "dragons", values: {} }), schema).reason, "unknown_card");
  assert.equal(readCardFile(JSON.stringify({ [CARD_FILE_KEY]: "setup", values: {} }), schema).reason, "not_portable");
  assert.equal(readCardFile(JSON.stringify({ [CARD_FILE_KEY]: "world", schema_version: 99, values: {} }), schema).reason, "newer");
  const read = readCardFile(JSON.stringify({ [CARD_FILE_KEY]: "world", schema_version: 1, values: { name: "Salt", extra: 1, everyday_life: 7, places: "no" } }), schema);
  assert.deepEqual(read.values, { name: "Salt" });
  assert.deepEqual(read.ignored.sort(), ["everyday_life", "extra", "places"]);
});
