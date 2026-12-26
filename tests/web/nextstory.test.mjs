import "./text-setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { story, schema } from "./fixture.mjs";
import { finishRequest, nextProject } from "../../web/nextstory.js";
import { exportNext } from "../../web/exportmenu.js";
import { createClient } from "../../web/client.js";
import { createMock } from "../../web/mock.js";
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

test("the model is asked about the characters only once every chapter is written", () => {
  assert.equal(finishRequest(schema, story()), null);
  const request = finishRequest(schema, finished());
  assert.deepEqual([request.call, request.protagonist, request.events.length], ["finish", "c0000001", 1]);
  assert.equal(request.characters.find((c) => c.id === "c0000001").fear, "Being left");
});

test("the model's changes replace a field or a whole list, whose items get new ids", () => {
  const p = finished();
  const next = nextProject(schema, p, [{ id: "c0000001", changes: { flaw: "Trusts too fast", wants: [{ text: "To stay" }, { text: "To be found" }] } }]);
  const suvi = next.characters.find((c) => c.id === "c0000001");
  assert.equal(suvi.flaw, "Trusts too fast");
  assert.deepEqual(suvi.wants.map((w) => w.text), ["To stay", "To be found"]);
  assert.equal(new Set(suvi.wants.map((w) => w.id)).size, 2);
  assert.equal(suvi.name, p.characters[0].name);
  assert.equal(readProject(projectSnapshot(schema, next), schema).ok, true);
});

// Export → Next project against a client that answers `reply`.
const exportWith = async (reply) => {
  const p = finished();
  const saved = [], notices = [];
  const client = { start: () => ({ done: Promise.resolve(reply), stop() {} }) };
  await exportNext({ schema: () => schema, getProject: () => p, client: () => client, errorText: (e) => e.kind, notice: (text) => notices.push(text) },
    p, (name, data) => saved.push(JSON.parse(data)));
  return { saved, notices };
};

test("the download holds the new characters, and the notice names anyone who could not be updated", async () => {
  const { saved, notices } = await exportWith({ ok: true, characters: [{ id: "c0000001", changes: { fear: "New" } }], failed: ["c0000002"] });
  assert.equal(saved[0].characters[0].fear, "New");
  assert.match(notices[0], /could not be updated.*Marit/);
});

test("a call that fails, is stopped or answers badly downloads nothing and says why", async () => {
  for (const [reply, kind] of [[{ ok: false, error: { kind: "stopped" } }, "stopped"], [{ ok: true, shifts: [] }, "bad_output"]]) {
    const { saved, notices } = await exportWith(reply);
    assert.deepEqual([saved, notices], [[], [kind]]);
  }
});

test("the sample model answers for every character", async () => {
  const client = createClient({ setting: { kind: "mock" }, mock: createMock(schema, { delay: 0 }) });
  const reply = await client.start(finishRequest(schema, finished())).done;
  assert.equal(reply.characters.length, finished().characters.length);
});
