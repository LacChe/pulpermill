import "./text-setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { schema, readyProject } from "./helpers.mjs";
import { story } from "./fixture.mjs";
import { newProject, settledProject, addInstance, setNote, noteFor } from "../../web/logic.js";
import { lockStaticCards } from "../../web/gate.js";
import { cardFiles, readCardFile, fileKind, planImport, planBatchImport, applyImport, linksLost, relinkMap, CARD_FILE_KEY } from "../../web/exporting.js";

const characters = schema.cards.characters;
const filesOf = (project) => Object.fromEntries(cardFiles(schema, project).map((f) => [f.name.replace(/^.*?-(style|world|character-\d+)(-.*)?\.json$/, "$1"), f.text]));
const read = (text) => readCardFile(text, schema);
const blank = () => settledProject(schema, newProject(schema));

test("a file's kind is told apart, so each button can say where a wrong file belongs", async () => {
  const files = filesOf(await readyProject());
  assert.equal(fileKind(files.style), "card");
  assert.equal(fileKind(JSON.stringify({ title: "x", schema_version: 1 })), "project");
  assert.equal(fileKind("{}"), "other");
  assert.equal(fileKind("[1]"), "other");
  assert.equal(fileKind("nope"), "unreadable");
});

test("a choice that is not one of the options, and a part of an item that does not fit, are left out", () => {
  const sex = JSON.stringify({ [CARD_FILE_KEY]: "characters", schema_version: 1, values: { id: "aaaaaaaa", name: "Ola", sex: "dragon", age: 30 } });
  const got = read(sex);
  assert.deepEqual(got.values, { id: "aaaaaaaa", name: "Ola", age: 30 });
  assert.deepEqual(got.ignored, ["sex"]);
  const items = JSON.stringify({ [CARD_FILE_KEY]: "characters", schema_version: 1, values: { behaviors: [{ id: "b1", state: "nervous", tendency: "paces", extra: 1 }, { state: 5 }] } });
  const parts = read(items);
  assert.deepEqual(parts.values.behaviors, [{ id: "b1", state: "nervous", tendency: "paces" }, {}]);
  assert.deepEqual(parts.ignored, ["behaviors"]);
});

test("a character comes in as a new character and keeps its id when nobody here has it", async () => {
  const files = filesOf(await readyProject());
  const project = blank();
  const got = read(files["character-1"]);
  const plan = planImport(schema, project, got);
  assert.equal(plan.ok && plan.mode, "add");
  assert.equal(plan.id, got.values.id);
  assert.deepEqual(plan.replaced, []);
  assert.equal(project.characters?.length ?? 0, 0, "planning changes nothing");
  const done = applyImport(schema, project, plan);
  assert.equal(project.characters.length, 1);
  assert.equal(done.instanceId, got.values.id);
  assert.equal(project.characters[0].name, "Suvi");
  assert.deepEqual(project.characters[0].behaviors.map((b) => b.id), got.values.behaviors.map((b) => b.id));
});

test("a batch keeps valid files and reports invalid, duplicate, and conflicting files", async () => {
  const source = await readyProject();
  const files = filesOf(source);
  const project = blank();
  const duplicateStyle = { file: "style-copy.json", text: files.style };
  const result = planBatchImport(schema, project, [
    { file: "style.json", text: files.style },
    duplicateStyle,
    { file: "bad.json", text: "not json" },
  ]);
  assert.equal(result.accepted.length, 1);
  assert.equal(result.accepted[0].read.card, "style");
  assert.deepEqual(result.failed.map((failure) => failure.reason), ["duplicate_batch", "unreadable"]);

  applyImport(schema, project, result.accepted[0].plan);
  const conflict = planBatchImport(schema, project, [
    { file: "character.json", text: files["character-1"] },
    { file: "same-character.json", text: files["character-1"] },
  ]);
  assert.equal(conflict.accepted.length, 1);
  assert.equal(conflict.failed[0].reason, "conflicting_id");
});

test("a card with malformed World fields is rejected as incorrectly formatted", async () => {
  const project = blank();
  const oldWorld = {
    [CARD_FILE_KEY]: "world",
    schema_version: schema.schema_version,
    values: {
      name: "Thimble Hollow",
      era_and_technology: "A small village.",
      everyday_life: "The village makes bread.",
      history: "It has been making bread for 200 years.",
      places: [{ name: "the bakery", description: "Warm.", effect: 42, id: "7fae5dab" }],
      objects: [{ name: "the Weather Oven", description: "A black oven.", significance: "It determines weather.", id: "e3bcb97e" }],
      powers: [{ name: "The Parish Council", nature: "organisation", hold: "belief", felt: "Notices.", id: "15385843" }],
      rules: [{ statement: "Only applewood works.", cost: "Expensive.", status: "false_belief", when_broken: "Punished", truth: "Pearwood works.", id: "8af35c43" }],
      terms: [{ term: "loafcast", meaning: "A forecast in bread.", id: "c8a6a1a3" }],
    },
  };
  const result = planBatchImport(schema, project, [{ file: "old-world.json", text: JSON.stringify(oldWorld) }]);
  assert.equal(result.accepted.length, 0);
  assert.equal(result.failed[0].reason, "wrong_format");
  assert.equal(project.world.name, "");
});

// A story's entanglements, written out as a card file, and an empty project of the kind it will be brought into.
const entanglementsFile = () => {
  const p = story();
  return cardFiles(schema, p).find((f) => JSON.parse(f.text)[CARD_FILE_KEY] === "entanglements");
};
const withPeople = (ids) => {
  const project = blank();
  for (const id of ids) { const c = addInstance(project, schema.cards.characters); c.id = id; c.name = `Person ${id}`; }
  return project;
};
const tiesOf = (plan) => plan.next.ties.map((t) => [t.tie_from, t.tie_to, t.bond]);

test("entanglements come in like any card, and a link to someone this story does not have comes in blank", () => {
  const file = entanglementsFile();
  const original = JSON.parse(file.text).values.ties;
  const [a, b] = [original[0].tie_from, original[0].tie_to];
  const read = readCardFile(file.text, schema, { strict: true });
  assert.equal(read.ok, true);
  const none = planImport(schema, blank(), read);
  assert.equal(none.ok, true);
  assert.ok(none.next.ties.length === original.length, "the ties come in, with their words");
  assert.ok(none.next.ties.every((t) => t.tie_from === "" && t.tie_to === ""), "no one is here, so every end is blank");
  assert.equal(none.next.ties[0].bond, original[0].bond);
  assert.equal(none.next.ties[0].edge, original[0].edge);
  assert.ok(none.next.holdings.every((h) => h.holdee === "" && h.held_by === ""), "so are a holding's thing and holder");
  assert.ok(none.unlinked >= original.length * 2);
  const some = planImport(schema, withPeople([a]), read);
  assert.deepEqual(tiesOf(some)[0].slice(0, 2), [a, ""], "the end that is here stays, the one that is not is blank");
  const both = planImport(schema, withPeople([a, b]), read);
  assert.deepEqual(tiesOf(both)[0].slice(0, 2), [a, b]);
});

test("in a group import the entanglements come in after the people and the world they link to, whatever the order of the files", () => {
  const source = story();
  const files = cardFiles(schema, source);
  const people = files.filter((f) => JSON.parse(f.text)[CARD_FILE_KEY] === "characters");
  const ent = files.find((f) => JSON.parse(f.text)[CARD_FILE_KEY] === "entanglements");
  const entries = [ent, ...people].map((f) => ({ file: f.name, text: f.text }));      // the entanglements first
  const result = planBatchImport(schema, blank(), entries);
  assert.equal(result.failed.length, 0);
  assert.equal(result.accepted.at(-1).plan.card, "entanglements");
  const ids = new Set(people.map((f) => JSON.parse(f.text).values.id));
  const ties = result.accepted.at(-1).plan.next.ties;
  assert.ok(ties.some((t) => ids.has(t.tie_from) && ids.has(t.tie_to)), "the links to the people brought in the same time are kept");
});

const oldWorldFile = (version) => ({
  [CARD_FILE_KEY]: "world", schema_version: version,
  values: { name: "Thimble Hollow", era_and_technology: "A small village.", everyday_life: "Bread.", history: "",
    rules: [{ statement: "Only applewood works.", cost: "Expensive.", status: "false_belief", when_broken: "Punished", truth: "Pearwood works.", id: "8af35c43" }] },
});

test("a card file made by an earlier version comes in with what no longer fits left out, and a newer or unversioned one does not", () => {
  const project = blank();
  const older = planBatchImport(schema, project, [{ file: "old-world.json", text: JSON.stringify(oldWorldFile(schema.schema_version - 1)) }]);
  assert.equal(older.failed.length, 0);
  assert.equal(older.accepted.length, 1);
  assert.ok(older.accepted[0].read.ignored.includes("rules"), "the part that no longer fits is named, so the review can say so");
  assert.equal(older.accepted[0].read.values.name, "Thimble Hollow");
  const newer = planBatchImport(schema, project, [{ file: "new.json", text: JSON.stringify(oldWorldFile(schema.schema_version + 1)) }]);
  assert.equal(newer.failed[0].reason, "newer");
  const bare = oldWorldFile(1); delete bare.schema_version;
  assert.equal(planBatchImport(schema, project, [{ file: "bare.json", text: JSON.stringify(bare) }]).failed[0].reason, "wrong_format");
});

test("a file of this version with parts that do not fit is refused, and says which parts", () => {
  const result = planBatchImport(schema, blank(), [{ file: "world.json", text: JSON.stringify(oldWorldFile(schema.schema_version)) }]);
  assert.equal(result.failed[0].reason, "wrong_format");
  assert.deepEqual(result.failed[0].fields, ["rules"]);
});

// "New project" gives a project that has drawn no card yet (no world, no entanglements). Every card file comes into it.
test("every card file comes into a brand-new project, the world included, and each can be undone", async () => {
  const files = cardFiles(schema, await readyProject());
  assert.ok(files.length >= 4);
  const project = newProject(schema);
  const result = planBatchImport(schema, project, files.map((f) => ({ file: f.name, text: f.text })));
  assert.deepEqual(result.failed, []);
  assert.equal(result.accepted.length, files.length);
  const dones = result.accepted.map(({ plan }) => applyImport(schema, project, plan));
  assert.equal(project.world.name, JSON.parse(files.find((f) => JSON.parse(f.text)[CARD_FILE_KEY] === "world").text).values.name);
  for (const done of dones.reverse()) assert.equal(done.undo().done, true);
});

test("a world file comes into a project that has nothing in it yet, on its own", async () => {
  const world = cardFiles(schema, await readyProject()).find((f) => JSON.parse(f.text)[CARD_FILE_KEY] === "world");
  const project = newProject(schema);
  const plan = planImport(schema, project, readCardFile(world.text, schema, { strict: true }));
  assert.equal(plan.ok, true);
  const done = applyImport(schema, project, plan);
  assert.ok(project.world.name);
  assert.equal(done.undo().done, true);
});

test("the same character brought in twice gets a new id the second time", async () => {
  const files = filesOf(await readyProject());
  const project = blank();
  const got = read(files["character-1"]);
  applyImport(schema, project, planImport(schema, project, got));
  const second = planImport(schema, project, got);
  assert.notEqual(second.id, got.values.id);
  assert.match(second.id, /^[0-9a-f]{8}$/);
  applyImport(schema, project, second);
  assert.equal(new Set(project.characters.map((c) => c.id)).size, 2);
});

test("a character can replace one of the writer's own, which keeps its id, its notes and its place in Setup", async () => {
  const files = filesOf(await readyProject());
  const project = await readyProject();
  const mine = project.characters[1];
  setNote(project, "characters", mine.id, "Ola is the harbour clerk.");
  const before = settledProject(schema, project);
  const got = read(files["character-1"]);
  const plan = planImport(schema, project, got, { mode: "replace", id: mine.id });
  assert.equal(plan.mode, "replace");
  assert.ok(plan.replaced.includes("Name"), "the writer is told which of their words change");
  const done = applyImport(schema, project, plan);
  assert.equal(done.instanceId, mine.id);
  assert.equal(project.characters[1].name, "Suvi");
  assert.equal(project.characters[1].id, mine.id);
  assert.equal(noteFor(project, "characters", mine.id), "Ola is the harbour clerk.");
  assert.equal(project.setup.protagonist, before.setup.protagonist);
  done.undo();
  assert.deepEqual(settledProject(schema, project), before);
});

test("undoing a new character takes it out again", async () => {
  const files = filesOf(await readyProject());
  const project = await readyProject();
  const before = settledProject(schema, project);
  const done = applyImport(schema, project, planImport(schema, project, read(files["character-1"])));
  assert.equal(project.characters.length, 3);
  done.undo();
  assert.deepEqual(settledProject(schema, project), before);
});

test("replacing a character that is not there is refused", async () => {
  const files = filesOf(await readyProject());
  assert.equal(planImport(schema, blank(), read(files["character-1"]), { mode: "replace", id: "nope" }).reason, "no_target");
});

test("Style and World fill an empty card and say what they would replace in a filled one", async () => {
  const files = filesOf(await readyProject());
  const empty = blank();
  const first = planImport(schema, empty, read(files.world));
  assert.deepEqual(first.replaced, []);
  assert.ok(first.filled.includes("Name"));
  applyImport(schema, empty, first);
  assert.equal(empty.world.name, (await readyProject()).world.name);

  const filled = await readyProject();
  filled.world.name = "My own coast";
  const plan = planImport(schema, filled, read(files.world));
  assert.ok(plan.replaced.includes("Name"));
  const before = settledProject(schema, filled);
  const done = applyImport(schema, filled, plan);
  assert.notEqual(filled.world.name, "My own coast");
  done.undo();
  assert.deepEqual(settledProject(schema, filled), before);
});

test("a card that is locked takes nothing in", async () => {
  const files = filesOf(await readyProject());
  const project = await readyProject();
  lockStaticCards(project);
  for (const kind of ["style", "character-1", "world"]) assert.equal(planImport(schema, project, read(files[kind])).reason, "locked", kind);
});

test("replacing the World counts the links it would leave pointing at nothing, and its own file leaves none", async () => {
  const project = await readyProject();
  const files = filesOf(project);
  assert.equal(planImport(schema, project, read(files.world)).lost, null, "the same world keeps every link");

  const stranger = JSON.parse(files.world);
  stranger.values.objects = stranger.values.objects.map((o, i) => ({ ...o, id: `ffffff0${i}`, name: `Other ${i}` }));
  const plan = planImport(schema, project, read(JSON.stringify(stranger)));
  assert.ok(plan.lost.count >= 1);
  assert.deepEqual(plan.lost.cards, ["Entanglements"]);
  assert.equal(linksLost(schema, project, project.world), null);
});

test("a replaced World with new ids but the same names keeps the links by re-pointing them, and Undo puts them back", async () => {
  const project = await readyProject();
  const files = filesOf(project);
  const before = JSON.stringify(project);
  const swapped = JSON.parse(files.world);
  for (const key of ["places", "objects", "powers", "rules"]) swapped.values[key] = swapped.values[key].map((o, i) => ({ ...o, id: `ee${key[0]}00${i}` }));
  const plan = planImport(schema, project, read(JSON.stringify(swapped)));
  assert.equal(plan.lost, null, "every link has a same-named match");
  assert.ok(plan.relinked >= 1);
  const done = applyImport(schema, project, plan);
  const ids = new Set(Object.values({ ...swapped.values }).flat().filter((x) => x && x.id).map((x) => x.id));
  assert.equal(linksLost(schema, project, project.world), null);
  assert.notEqual(JSON.stringify(project), before);
  assert.ok(JSON.stringify(project).includes("ee"), [...ids].length ? "links now name the new ids" : "");
  assert.equal(done.undo().done, true);
  assert.equal(JSON.stringify(project), before);
});

test("names that match more than one thing, or none, are not relinked", async () => {
  const project = await readyProject();
  const world = JSON.parse(filesOf(project).world).values;
  const twin = { ...world.objects[0], id: "twin0001" };
  const next = { ...world, objects: [{ ...world.objects[0], id: "twin0000" }, twin] };
  assert.deepEqual(relinkMap(project, next).objects, {}, "two same-named newcomers are ambiguous");
  assert.deepEqual(relinkMap(project, { ...world, objects: [{ ...world.objects[0], id: "x0000001", name: "Nothing alike" }] }).objects, {});
});

test("what the writer exported comes back the same in a new project", async () => {
  const project = await readyProject();
  const files = filesOf(project);
  const fresh = blank();
  for (const kind of ["style", "character-1", "character-2", "world"]) applyImport(schema, fresh, planImport(schema, fresh, read(files[kind])));
  const was = settledProject(schema, project);
  const now = settledProject(schema, fresh);
  assert.deepEqual(now.style, was.style);
  assert.deepEqual(now.world, was.world);
  assert.deepEqual(now.characters, was.characters);
});

test("unrelated cards and the character list are not touched by a replace", async () => {
  const files = filesOf(await readyProject());
  const project = await readyProject();
  const person = addInstance(project, characters);
  const before = settledProject(schema, project);
  applyImport(schema, project, planImport(schema, project, read(files.style)));
  const after = settledProject(schema, project);
  assert.deepEqual(after.entanglements, before.entanglements);
  assert.deepEqual(after.characters, before.characters);
  assert.ok(after.characters.some((c) => c.id === person.id));
});
