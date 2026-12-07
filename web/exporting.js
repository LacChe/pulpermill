// Getting the story out: the chapters as one markdown file, and each portable card as its own JSON file. No DOM, so Node can
// test it. (The project file is the Save button's.)
//
// A card file looks like this, and readCardFile reads it back:
//   { "pulpermill_card": "characters", "schema_version": 1, "values": { ...the card's fields, ids included... } }
// The cards that go out are Style, each Character, World and Entanglements; Setup and the Outline belong to one story only.
// A card that links to other cards (Entanglements) holds their ids, so in another story a link to a person, group, thing or place
// that is not there comes in blank, as if it had not been filled in, and the rest of the card comes in. When the story has
// an after-story copy, the cards it changed go out too, named "after-story".
//
// Bringing a card file in (planImport, applyImport) is the other way round, and only into a card that is not locked. A
// character comes in as a new character or in place of one the writer already has; Style and World replace the card.
// planImport changes nothing: it says what would happen, so the page can show it first. applyImport does it and hands back an undo.

import {
  refOptions, blankValue, settledProject, instanceName, blankCard, blankItem, newId, isFilled, sameValue, ensureCard, findInstance, removeInstance, setCardValues,
} from "./logic.js";
import { cardLocked } from "./gate.js";
import { msg } from "./text.js";
import { sameValue as sameJson, untouched } from "./undo.js";
import { chapterInfo } from "./plan.js";

export const CARD_FILE_KEY = "pulpermill_card";

const slug = (text, fallback) => String(text ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "") || fallback;

// The story: the title, then every written chapter in order.
export function storyMarkdown(project) {
  const beats = project.outline?.beats ?? [];
  const number = (c) => Number(beats.find((b) => b.id === c.beat)?.chapter) || 0;
  const chapters = [...(project.chapters ?? [])].sort((a, b) => number(a) - number(b));
  const title = String(project.title ?? "").trim() || msg("files.untitledStory");
  return `${[`# ${title}`, ...chapters.map((c) => `## ${msg("files.chapterHeading", { n: number(c) })}\n\n${c.text.trim()}`)].join("\n\n")}\n`;
}

export function storyFileName(project) {
  return `${slug(project.title, msg("files.untitled"))}${msg("files.storySuffix")}.md`;
}

export function cardsZipName(project) {
  return `${slug(project.title, msg("files.untitled"))}${msg("files.cardsSuffix")}.zip`;
}

// One card as the text of a file.
export function cardFileText(schema, cardId, values) {
  return `${JSON.stringify({ [CARD_FILE_KEY]: cardId, schema_version: schema.schema_version, values }, null, 2)}\n`;
}

// Content, not the order of keys, decides whether two cards are the same.
const canon = (value) => JSON.stringify(value, (key, v) => (isObject(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x.localeCompare(y))) : v));

// Every card file the project can give: [{name, label, text}]: Style, each character, the world and the entanglements. Once the story has ended, a card that the story left as it was is given once, under its plain name. A card the story changed (in a
// story the model wrote, that is the Entanglements card: a chapter changes the edge of a tie) is given twice, as it was before the story
// and as it is after it, and the names and labels say which is which.
export function cardFiles(schema, project) {
  const settled = settledProject(schema, project);
  const after = project.after_story
    ? settledProject(schema, { ...project, style: project.after_story.style, characters: project.after_story.characters, world: project.after_story.world, entanglements: project.after_story.entanglements })
    : null;
  const base = slug(project.title, msg("files.untitled"));
  const files = [];
  const add = (prefix, label, cardId, values, part) => files.push({
    name: `${base}${prefix ? `-${prefix}` : ""}${part}.json`, label, text: cardFileText(schema, cardId, values),
  });
  const BEFORE = [msg("files.beforeStory"), msg("files.beforeStoryLabel")];
  const AFTER = [msg("files.afterStory"), msg("files.afterStoryLabel")];
  // One card: its plain file, or, when the story changed it, the before and the after.
  const give = (cardId, label, was, now, part) => {
    if (!now || canon(was) === canon(now)) { add("", label, cardId, was, part); return; }
    add(BEFORE[0], `${BEFORE[1]}${label}`, cardId, was, part);
    add(AFTER[0], `${AFTER[1]}${label}`, cardId, now, part);
  };
  const characterFile = (c, at) => {
    const name = instanceName(c);
    return [name || msg("files.characterLabel", { n: at + 1 }), msg("files.characterPart", { n: at + 1, name: slug(name, msg("files.unnamed")) })];
  };
  give("style", schema.cards.style.label, settled.style, after?.style, msg("files.stylePart"));
  settled.characters.forEach((c, at) => {
    const [label, part] = characterFile(c, at);
    give("characters", label, c, after?.characters.find((x) => x.id === c.id), part);
  });
  (after?.characters ?? []).forEach((c, at) => {       // a person the story added exists only after it
    if (settled.characters.some((x) => x.id === c.id)) return;
    const [label, part] = characterFile(c, at);
    add(AFTER[0], `${AFTER[1]}${label}`, "characters", c, part);
  });
  give("world", schema.cards.world.label, settled.world, after?.world, msg("files.worldPart"));
  give("entanglements", schema.cards.entanglements.label, settled.entanglements, after?.entanglements, msg("files.entanglementsPart"));
  return files;
}

// What the story export offers right now: {chapters, total}.
export function storyCounts(project) {
  const info = chapterInfo(project);
  return { chapters: info.written, total: info.count };
}

// ---- Reading a card file back ------------------------------------------------------------------
const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);

// What kind of file this is, so each button can say where a wrong file belongs: "card", "project", "other" or "unreadable".
export function fileKind(text) {
  let data;
  try { data = JSON.parse(String(text).replace(/^\uFEFF/, "")); } catch { return "unreadable"; }
  if (!isObject(data)) return "other";
  if (typeof data[CARD_FILE_KEY] === "string") return "card";
  return Number.isInteger(data.schema_version) ? "project" : "other";
}

// Is this one value the right kind for its field? A choice must be one of the field's options when the field lists them
// (a choice that points at other cards has no fixed list, so only its kind is checked).
function fits(field, value) {
  const options = (field.options ?? []).map((o) => o.value);
  switch (field.input) {
    case "select-multiple": return Array.isArray(value) && value.every((v) => typeof v === "string" && (!options.length || options.includes(v)));
    case "number": return value === null || (typeof value === "number" && Number.isFinite(value));
    case "checkbox": return typeof value === "boolean";
    case "select": return typeof value === "string" && (value === "" || !options.length || options.includes(value));
    default: return typeof value === "string";
  }
}

// One list item with only the parts that fit; `bad` names the parts left out.
function cleanItem(field, item) {
  const defs = new Map((field.item_fields ?? []).map((f) => [f.key, f]));
  const out = {};
  const bad = [];
  for (const [key, value] of Object.entries(item)) {
    if (key === "id") { if (typeof value === "string" && value) out.id = value; continue; }
    if (defs.has(key) && fits(defs.get(key), value)) out[key] = value; else bad.push(key);
  }
  return { out, bad };
}

// {ok: true, card, values, ignored: [keys]} or {ok: false, reason}: unreadable, not_card_file, unknown_card, not_portable (Setup, Outline), newer, damaged, and in a strict read
// wrong_format (no version, or a file of this version with parts that do not fit, named in `fields`; a file of an older version is read, minus those parts).
// Only keys the card has are kept (ignored lists the rest); a value of the wrong kind is ignored too, and so is a part of a
// list item that does not fit (the rest of the item stays). A character file gives one character.
export function readCardFile(text, schema, { strict = false } = {}) {
  let data;
  try { data = JSON.parse(String(text).replace(/^\uFEFF/, "")); } catch { return { ok: false, reason: "unreadable" }; }
  if (!isObject(data) || typeof data[CARD_FILE_KEY] !== "string" || !isObject(data.values)) return { ok: false, reason: "not_card_file" };
  const card = schema.cards[data[CARD_FILE_KEY]];
  if (!card) return { ok: false, reason: "unknown_card" };
  if (!card.portable) return { ok: false, reason: "not_portable" };
  const version = Number.isInteger(data.schema_version) ? data.schema_version : null;
  if (version !== null && version > schema.schema_version) return { ok: false, reason: "newer" };
  if (strict && version === null) return { ok: false, reason: "wrong_format", card: card.id };
  const older = version !== null && version < schema.schema_version;      // made by an earlier version: what no longer fits is left out, and the review says so
  if (!card.fields.length) return { ok: false, reason: "damaged" };
  const values = {};
  const ignored = [];
  for (const [key, value] of Object.entries(data.values)) {
    if (key === "id") { if (typeof value === "string" && value) values.id = value; continue; }
    const field = card.fields.find((f) => f.key === key);
    if (!field) { ignored.push(key); continue; }
    if (field.repeat) {
      if (!Array.isArray(value) || !value.every(isObject)) { ignored.push(key); continue; }
      const items = value.map((item) => cleanItem(field, item));
      values[key] = items.map((i) => i.out);
      if (items.some((i) => i.bad.length)) ignored.push(key);
    } else if (fits(field, value)) values[key] = value;
    else ignored.push(key);
  }
  if (strict && ignored.length && !older) return { ok: false, reason: "wrong_format", card: card.id, fields: ignored };      // this version's own file that does not fit is damaged or edited, so a group is not brought in on trust
  return { ok: true, card: card.id, values, ignored };
}

// ---- Bringing a card in ------------------------------------------------------------------------
const copy = (value) => JSON.parse(JSON.stringify(value));

const WORLD_LISTS = { places: "name", objects: "name", powers: "name", rules: "statement" };
const nameKey = (text) => String(text ?? "").trim().replace(/\s+/g, " ").toLowerCase();

// Calls visit(cardId, def, container, key) for every link from another card into the world: a field or a list item's field
// that names a place, thing, group or rule. `container[key]` holds the id (or a list of ids).
function walkWorldLinks(schema, project, visit) {
  for (const cardId of Object.keys(schema.cards)) {
    if (cardId === "world") continue;
    const card = schema.cards[cardId];
    for (const holder of card.many_per_project ? project[cardId] ?? [] : [project[cardId] ?? {}]) {
      for (const field of card.fields) {
        if (field.repeat) {
          for (const item of holder[field.key] ?? []) for (const def of field.item_fields ?? []) if (def.ref) visit(cardId, def, item, def.key);
        } else if (field.ref) visit(cardId, field, holder, field.key);
      }
    }
  }
}

// For a replaced world whose ids differ: what each thing the new world dropped (by id) is called in the new one. The match is
// by name (ignoring case and spacing) and only when it is unambiguous on both sides. {places: {oldId: newId}, ...}
export function relinkMap(project, nextWorld) {
  const maps = {};
  for (const [key, nameField] of Object.entries(WORLD_LISTS)) {
    const before = project.world?.[key] ?? [];
    const after = nextWorld[key] ?? [];
    const kept = new Set(after.map((i) => i.id));
    const held = new Set(before.map((i) => i.id));
    const gone = before.filter((i) => !kept.has(i.id) && nameKey(i[nameField]));
    const fresh = after.filter((i) => !held.has(i.id) && nameKey(i[nameField]));
    const count = (list, name) => list.filter((i) => nameKey(i[nameField]) === name).length;
    maps[key] = {};
    for (const old of gone) {
      const name = nameKey(old[nameField]);
      if (count(gone, name) !== 1 || count(fresh, name) !== 1) continue;
      maps[key][old.id] = fresh.find((i) => nameKey(i[nameField]) === name).id;
    }
  }
  return maps;
}

// Links from other cards into the world's places, things, groups and rules that a replaced world would leave pointing at
// nothing: {count, cards: [labels]}, or null when none. A link to something the new world also holds (same id) stays good,
// and so does one the new world's same-named thing can take over (see relinkMap).
export function linksLost(schema, project, nextWorld) {
  const gone = new Map();
  const maps = relinkMap(project, nextWorld);
  for (const key of Object.keys(WORLD_LISTS)) {
    const after = new Set((nextWorld[key] ?? []).map((i) => i.id));
    gone.set(`world.${key}`, new Set((project.world?.[key] ?? []).map((i) => i.id).filter((id) => !after.has(id) && !(id in maps[key]))));
  }
  let count = 0;
  const cards = new Set();
  walkWorldLinks(schema, project, (cardId, def, container, key) => {
    for (const one of Array.isArray(container[key]) ? container[key] : [container[key]]) {
      if (isFilled(one) && def.ref.some((source) => gone.get(source)?.has(one))) { count += 1; cards.add(schema.cards[cardId].label); }
    }
  });
  return count ? { count, cards: [...cards] } : null;
}

// How many links from other cards a replaced world would re-point to a same-named thing.
export function linksRelinked(schema, project, nextWorld) {
  const maps = relinkMap(project, nextWorld);
  let count = 0;
  walkWorldLinks(schema, project, (cardId, def, container, key) => {
    for (const one of Array.isArray(container[key]) ? container[key] : [container[key]]) {
      if (isFilled(one) && def.ref.some((source) => maps[source.replace("world.", "")]?.[one])) count += 1;
    }
  });
  return count;
}

// Re-points the links by `maps`; returns an undo that puts back each link still holding what this wrote.
function relinkLinks(schema, project, maps) {
  const changes = [];
  walkWorldLinks(schema, project, (cardId, def, container, key) => {
    if (container[key] === undefined) return;      // a card the project has not drawn yet (a new project) holds no link to re-point
    const swap = (one) => {
      for (const source of def.ref) { const to = maps[source.replace("world.", "")]?.[one]; if (to) return to; }
      return one;
    };
    const before = copy(container[key]);
    const after = Array.isArray(before) ? before.map(swap) : swap(before);
    if (sameJson(before, after)) return;
    container[key] = after;
    changes.push({ container, key, before, after: copy(after) });
  });
  return () => {
    for (const c of changes) if (sameJson(c.container[c.key], c.after)) c.container[c.key] = c.before;
  };
}

// The links in a card's values that point at nothing in this project (a person, group, thing or place that is not here), blanked as
// if they had not been filled in; the rest of the card stays. `next` is changed in place; returns how many links were blanked.
// A link to something the project has (same id) stays. Which fields are links is read from each field's `ref`.
function blankUnknownLinks(card, project, next) {
  const known = (def) => new Set(refOptions(project, def.ref, "").map((o) => o.value));
  let count = 0;
  const clean = (def, holder) => {
    const have = known(def);
    const value = holder[def.key];
    if (Array.isArray(value)) {
      const kept = value.filter((one) => !isFilled(one) || have.has(one));
      count += value.length - kept.length;
      holder[def.key] = kept;
    } else if (isFilled(value) && !have.has(value)) {
      count += 1;
      holder[def.key] = blankValue(def);
    }
  };
  for (const field of card.fields) {
    if (field.repeat) {
      for (const item of next[field.key] ?? []) for (const def of field.item_fields ?? []) if (def.ref) clean(def, item);
    } else if (field.ref) clean(field, next);
  }
  return count;
}

// What bringing this card file in would do, without doing it. `read` is what readCardFile gave.
// choice (Characters only): {mode: "add"} (the default) or {mode: "replace", id} for one of the writer's characters.
// {ok: false, reason: "locked" | "no_target"} or
//   {ok: true, card, mode, targetId, id, name, next, replaced, filled, ignored, unlinked, lost}
//   next      the card's values as they would be (a copy); for a new character it carries the id it would get
//   replaced  labels of the fields where the writer has words that would change (including ones the file leaves blank)
//   filled    labels of the fields that are empty now and would get words
//   ignored   labels of what in the file did not fit and was left out
//   unlinked  how many links in the file pointed at a person, group, thing or place this story does not have, and came in blank
//   lost      for a replaced World: {count, cards} of links that would point at nothing, else null
//   relinked  for a replaced World: how many links would be re-pointed to a same-named thing in the new World (relink: the map)
// A character's id from the file is kept unless someone here already has it; list items keep their ids unless two share one.
export function planImport(schema, project, read, choice = {}) {
  const card = schema.cards[read.card];
  if (cardLocked(project, card.id)) return { ok: false, reason: "locked", card: card.id };
  const label = (key) => card.fields.find((f) => f.key === key)?.label ?? key;
  let mode = "replace";
  let target = null;
  let id = null;
  let current;
  if (card.many_per_project) {
    const list = project[card.id] ?? [];
    if (choice.mode === "replace") {
      target = list.find((i) => i.id === choice.id);
      if (!target) return { ok: false, reason: "no_target", card: card.id };
      current = target;
    } else {
      mode = "add";
      current = blankCard(card);
      const taken = list.map((i) => i.id);
      id = read.values.id && !taken.includes(read.values.id) ? read.values.id : newId(taken);
    }
  } else {
    current = { ...blankCard(card), ...(project[card.id] ?? {}) };
  }
  const next = copy(current);
  for (const field of card.fields) {
    if (!(field.key in read.values)) continue;
    next[field.key] = field.repeat
      ? read.values[field.key].reduce((items, item) => {
        const keep = typeof item.id === "string" && item.id && !items.some((i) => i.id === item.id);
        items.push({ ...blankItem(field), ...item, id: keep ? item.id : newId(items.map((i) => i.id)) });
        return items;
      }, [])
      : read.values[field.key];
  }
  if (mode === "add") next.id = id;
  const unlinked = blankUnknownLinks(card, project, next);       // links to what this story does not have come in blank
  const replaced = card.fields.filter((f) => isFilled(current[f.key]) && !sameValue(f, current[f.key], next[f.key])).map((f) => f.label);
  const filled = card.fields.filter((f) => !isFilled(current[f.key]) && isFilled(next[f.key])).map((f) => f.label);
  return {
    ok: true, card: card.id, mode, targetId: target?.id ?? null, id, name: card.many_per_project ? instanceName(next) : "",
    next, replaced, filled, ignored: [...new Set(read.ignored.map(label))], unlinked,
    lost: card.id === "world" ? linksLost(schema, project, next) : null,
    relinked: card.id === "world" ? linksRelinked(schema, project, next) : 0,
    relink: card.id === "world" ? relinkMap(project, next) : null,
  };
}

// Plans a group without changing the real project. Invalid files, duplicate singleton cards, and
// character ids already present in the project or repeated in the group are rejected.
export function planBatchImport(schema, project, entries) {
  const failed = [];
  const candidates = [];
  const seenCards = new Set();
  const seenIds = new Set();
  const existingIds = new Set((project.characters ?? []).map((character) => character.id));
  for (const entry of entries) {
    const kind = fileKind(entry.text);
    if (kind === "project") { failed.push({ ...entry, reason: "project" }); continue; }
    const read = readCardFile(entry.text, schema, { strict: true });
    if (!read.ok) { failed.push({ ...entry, reason: read.reason, ...(read.fields ? { fields: read.fields } : {}) }); continue; }
    const card = schema.cards[read.card];
    if (!card.many_per_project && seenCards.has(read.card)) {
      failed.push({ ...entry, reason: "duplicate_batch", card: read.card });
      continue;
    }
    if (card.many_per_project && read.values.id && (existingIds.has(read.values.id) || seenIds.has(read.values.id))) {
      failed.push({ ...entry, reason: "conflicting_id", card: read.card });
      continue;
    }
    seenCards.add(read.card);
    if (card.many_per_project && read.values.id) seenIds.add(read.values.id);
    candidates.push({ ...entry, read });
  }

  const working = copy(project);
  const accepted = [];
  // A card that holds links comes in after the cards it links to, whatever the order of the files, so a link to a character or
  // a world thing that is in the same selection is kept.
  const holdsLinks = (entry) => schema.cards[entry.read.card].fields.some((f) => f.ref || f.item_fields?.some((g) => g.ref));
  candidates.sort((a, b) => holdsLinks(a) - holdsLinks(b));
  for (const entry of candidates) {
    let plan;
    try {
      plan = planImport(schema, working, entry.read);
      if (!plan.ok) {
        failed.push({ ...entry, reason: plan.reason, card: plan.card });
        continue;
      }
      applyImport(schema, working, plan);
    } catch {
      failed.push({ ...entry, reason: "import_failed", card: entry.read.card });      // not the file's fault: the page could not bring it in
      continue;
    }
    accepted.push({ ...entry, plan });
  }
  return { accepted, failed };
}

// Does what planImport said. Returns {instanceId, keys, undo}: instanceId is the character it landed on (null for Style and
// World), keys are the fields it wrote, and undo puts back exactly what this import changed (for a new character, takes it out again).
export function applyImport(schema, project, plan) {
  const card = schema.cards[plan.card];
  if (plan.mode === "add") {
    const list = ensureCard(project, card);
    list.push(copy(plan.next));
    const wrote = copy(list[list.length - 1]);
    return {
      instanceId: plan.id, keys: card.fields.map((f) => f.key),
      // Takes the new character out again, unless it was edited since: then it stays, and the answer is {done: false}.
      undo: () => {
        const now = findInstance(project, card, plan.id);
        if (now && !sameJson(now, wrote)) return { done: false, skipped: [] };
        if (now) removeInstance(project, card, plan.id);
        return { done: true, skipped: [] };
      },
    };
  }
  const held = ensureCard(project, card);   // fills any field the project has not drawn yet, so every value can be compared and put back
  const target = card.many_per_project ? findInstance(project, card, plan.targetId) : held;
  const keys = card.fields.filter((f) => !sameValue(f, target[f.key], plan.next[f.key])).map((f) => f.key);
  const before = Object.fromEntries(keys.map((key) => [key, copy(target[key])]));
  setCardValues(card, target, Object.fromEntries(keys.map((key) => [key, plan.next[key]])));
  const unlink = plan.relink ? relinkLinks(schema, project, plan.relink) : () => {};
  const wrote = Object.fromEntries(keys.map((key) => [key, copy(target[key])]));
  const where = () => (card.many_per_project ? findInstance(project, card, plan.targetId) : project[card.id]);
  return {
    instanceId: card.many_per_project ? plan.targetId : null, keys,
    // Puts back the fields still holding what the import wrote; a field edited since keeps the edit, and is named in `skipped`.
    undo: () => {
      const now = where();
      if (!now) return { done: true, skipped: [] };
      const back = untouched(now, wrote, keys);
      if (back.length === keys.length) unlink();   // the links go back only with the whole world; a world edited since keeps the new ones
      setCardValues(card, now, Object.fromEntries(back.map((key) => [key, before[key]])));
      const skipped = keys.filter((key) => !back.includes(key));
      return { done: !keys.length || back.length > 0, skipped };
    },
  };
}
