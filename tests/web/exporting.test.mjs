import "./text-setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { schema, readyProject, writeNext } from "./helpers.mjs";
import { createMock } from "../../web/mock.js";
import { createClient } from "../../web/client.js";
import { lockStaticCards } from "../../web/gate.js";
import { story as fixtureStory } from "./fixture.mjs";
import { storyMarkdown, storyFileName, cardFiles, nextFileName, readCardFile, CARD_FILE_KEY } from "../../web/exporting.js";

async function story(chapters) {
  const project = await readyProject();
  project.title = "The Salt Coast!";
  project.setup.chapter_count = chapters;
  lockStaticCards(project);
  const mock = createMock(schema, { delay: 0 });
  const client = createClient({ setting: { ok: true, kind: "mock" }, mock, pollEvery: 5 });
  for (let n = 1; n <= chapters; n++) {
    await writeNext(client, project);
  }
  return project;
}

test("the story is the title and every written chapter in order, in one markdown file", async () => {
  const project = await story(3);
  project.chapters.reverse();                       // the order in the file does not depend on how they are stored
  const text = storyMarkdown(project);
  assert.match(text, /^# The Salt Coast!\n\n## Chapter 1\n\nMock chapter 1 of 3\./);
  assert.ok(text.indexOf("## Chapter 1") < text.indexOf("## Chapter 2") && text.indexOf("## Chapter 2") < text.indexOf("## Chapter 3"));
  assert.equal(storyFileName(project), "the-salt-coast-story.md");
  assert.equal(nextFileName(project), "the-salt-coast-next.json");
  assert.equal(storyMarkdown({ chapters: [] }), "# Untitled story\n");
});

test("each card is its own file: style, each person, the world and the entanglements", async () => {
  const project = await story(1);
  const files = cardFiles(schema, project);
  assert.deepEqual(files.map((f) => f.name), [
    "the-salt-coast-style.json", "the-salt-coast-character-1-suvi.json", "the-salt-coast-character-2-ola.json", "the-salt-coast-world.json",
    "the-salt-coast-entanglements.json",
  ]);
  assert.deepEqual(files.map((f) => JSON.parse(f.text)[CARD_FILE_KEY]), ["style", "characters", "characters", "world", "entanglements"]);
  assert.equal(new Set(files.map((f) => f.name)).size, files.length);
  assert.equal(readCardFile(files[4].text, schema).ok, true, "the entanglements can be brought in like any other card file");
  assert.equal(readCardFile(JSON.stringify({ [CARD_FILE_KEY]: "setup", values: {} }), schema).reason, "not_portable");
});

test("the card files are the cards as they were before the story, whatever its chapters changed", () => {
  const p = fixtureStory();
  p.shifts.entries.push({ id: "s1", beat: "b0000001", card: "entanglements", target: null, patch: { ties: [{ op: "replace", id: "t1000001", values: { edge: "something new" } }] } });
  const files = cardFiles(schema, p);
  assert.equal(files.length, 5);
  assert.equal(JSON.parse(files[4].text).values.ties.find((t) => t.id === "t1000001").edge, "to bring her daughter home");
});

test("a card file reads back as the same card", async () => {
  const project = await story(1);
  for (const f of cardFiles(schema, project)) {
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
