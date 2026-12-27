// Deterministic page logic, written once and kept free of the DOM so Node can test it.
// Everything here works on plain objects: the schema JSON and the project object.

import { msg, joinList, section } from "./text.js";
import { DEFAULT_LANGUAGE, normalizeLanguage } from "./lang.js";

// A value counts as filled when the writer has put something in it.
export function isFilled(value) {
  if (value === undefined || value === null || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

// visible_if is {siblingKey: "filled" | optionValue | [optionValues]}. Every entry must hold.
// A field without visible_if is always shown. `values` holds the sibling values.
export function isVisible(field, values) {
  const cond = field.visible_if;
  if (!cond) return true;
  return Object.entries(cond).every(([key, want]) => {
    const have = values[key];
    if (want === "filled") return isFilled(have);
    if (Array.isArray(want)) return want.includes(have);
    return have === want;
  });
}

// ---- Ids ----------------------------------------------------------------

// Eight hex characters, like the ids the schema makes. `taken` is a list of ids already in use.
export function newId(taken = [], random = Math.random) {
  const used = new Set(taken);
  for (;;) {
    let id = "";
    for (let i = 0; i < 8; i++) id += Math.floor(random() * 16).toString(16);
    if (!used.has(id)) return id;
  }
}

// ---- Blank values -------------------------------------------------------

// The empty value a field starts with when a project has nothing for it yet.
export function blankValue(field) {
  if (field.repeat) return [];
  switch (field.input) {
    case "select-multiple": return [];
    case "checkbox": return field.default ?? false;
    case "number": return null;
    default: return field.default ?? "";
  }
}

function blankFields(fields) {
  const values = {};
  for (const field of fields) values[field.key] = blankValue(field);
  return values;
}

export function blankCard(card) {
  return blankFields(card.fields);
}

export function blankItem(field, taken = []) {
  return { id: newId(taken), ...blankFields(field.item_fields || []) };
}

// ---- Layout -------------------------------------------------------------

// Fields grouped in the card's group order. A field whose group is missing from the card is kept
// in a trailing group with `group: null`, so nothing silently disappears.
export function groupedFields(card) {
  const known = new Set(card.groups.map((g) => g.id));
  const out = card.groups.map((group) => ({
    group,
    fields: card.fields.filter((f) => f.group === group.id),
  }));
  const loose = card.fields.filter((f) => !known.has(f.group));
  if (loose.length) out.push({ group: null, fields: loose });
  return out.filter((entry) => entry.fields.length > 0);
}

export function optionByValue(field, value) {
  return (field.options || []).find((o) => o.value === value);
}

// ---- Repeating lists ----------------------------------------------------

// Lists are capped unless the field says `uncapped`. A field with no max_items has no cap.
export function canAdd(field, list) {
  if (field.uncapped) return true;
  if (field.max_items === undefined || field.max_items === null) return true;
  return list.length < field.max_items;
}

export function addItem(field, list) {
  if (!canAdd(field, list)) return null;
  const item = blankItem(field, list.map((i) => i.id));
  // A beat added by hand takes the next chapter number, so the system-set number is never left empty.
  if ((field.item_fields || []).some((f) => f.key === "chapter" && f.filled_by === "code")) {
    item.chapter = Math.max(0, ...list.map((i) => Number(i.chapter) || 0)) + 1;
  }
  list.push(item);
  return item;
}

export function removeItem(list, id) {
  const index = list.findIndex((item) => item.id === id);
  if (index >= 0) list.splice(index, 1);
  return list;
}

// True when nothing has been typed into the item, so deleting it needs no confirmation.
export function isItemEmpty(item) {
  return Object.entries(item).every(([key, value]) => key === "id" || !isFilled(value));
}

// Fill "{token}" slots from a values object. `resolve(value, key)` turns a stored value into text
// (it is how a link id becomes a name). Returns "" when no slot had a value, so the caller can
// show a fallback; a slot that is empty while others are filled shows as "…" unless it is in `skip`.
export function fillTemplate(template, values, resolve = (value) => String(value), skip = []) {
  let any = false;
  const text = template.replace(/\{(\w+)\}/g, (_, key) => {
    if (skip.includes(key)) return "";
    const value = values[key];
    if (!isFilled(value)) return "…";
    any = true;
    return Array.isArray(value) ? joinList(value.map((v) => resolve(v, key))) : resolve(value, key);
  });
  return any ? text : "";
}

// ---- The plan's four acts -------------------------------------------------------
// A beat's plan is stored as one text, "Act 1: ... Act 2: ... Act 3: ... Act 4: ..." (the planner writes it that way and the plan check
// looks for the labels, which stay in English in every language). The Outline form shows it as four boxes and these two turn the one
// text into four and back, so the stored value does not change shape.
export const PLAN_ACT_COUNT = 4;
const ACT_LABEL = /\bAct\s*([1-4])\s*[:：]/g;

// The plan as four texts, one per act. Text before "Act 1:" (or a whole plan with no labels) goes into the first box, so nothing is lost; a
// label that comes up twice adds to the same box.
export function splitActs(text) {
  const acts = Array(PLAN_ACT_COUNT).fill("");
  const value = typeof text === "string" ? text : "";
  const marks = [...value.matchAll(ACT_LABEL)];
  const put = (n, part) => { if (part) acts[n - 1] = acts[n - 1] ? `${acts[n - 1]} ${part}` : part; };
  if (!marks.length) { put(1, value.trim()); return acts; }
  put(1, value.slice(0, marks[0].index).trim());
  marks.forEach((mark, i) => put(Number(mark[1]), value.slice(mark.index + mark[0].length, i + 1 < marks.length ? marks[i + 1].index : value.length).trim()));
  return acts;
}

// Four act texts as the stored plan: every act labelled in order, an act left empty keeps its label (so the plan check names it), and
// nothing at all when all four are empty.
export function joinActs(acts) {
  const parts = Array.from({ length: PLAN_ACT_COUNT }, (_, i) => String(acts?.[i] ?? "").trim());
  if (parts.every((part) => !part)) return "";
  const label = (n) => `Act ${n}:`;       // the planner's own label, which the plan check looks for: not a word the page shows
  return parts.map((part, i) => (part ? `${label(i + 1)} ${part}` : label(i + 1))).join(" ");
}

// `lookup(itemField, value)` turns a stored value into words (see lookupLabel); without it values show as stored.
export function itemTitle(field, item, lookup) {
  if (!field.item_title) return "";
  const resolve = lookup
    ? (value, key) => lookup((field.item_fields || []).find((f) => f.key === key), value)
    : (value) => String(value);
  // In an either-or pair, a half with nothing in it is left out of the title instead of showing as "…".
  const skip = [];
  for (const group of field.one_of ?? []) {
    skip.push(...group.fields.filter((key) => !isFilled(item[key])));
  }
  return fillTemplate(field.item_title, item, resolve, skip).trim();
}

// ---- Cards held once or many times per project --------------------------

// Fill in any key the saved values do not have yet. Never overwrites a value that is there.
function fillBlanks(fields, current) {
  const merged = { ...blankFields(fields), ...current };
  for (const field of fields) {
    if (field.repeat && field.item_fields) {
      merged[field.key] = (merged[field.key] || []).map((item) => ({ ...blankFields(field.item_fields), ...item }));
    }
  }
  return merged;
}

// A card the project holds once lives at project[cardId]; a card held many times is a list there.
export function ensureCard(project, card) {
  if (card.many_per_project) {
    project[card.id] = (project[card.id] ?? []).map((instance) => fillBlanks(card.fields, instance));
    return project[card.id];
  }
  project[card.id] = fillBlanks(card.fields, project[card.id] ?? {});
  return project[card.id];
}

export function addInstance(project, card) {
  const list = project[card.id] ?? (project[card.id] = []);
  const instance = { id: newId(list.map((i) => i.id)), ...blankCard(card) };
  list.push(instance);
  return instance;
}

export function removeInstance(project, card, id) {
  // A note about a character goes with the character, so no note is left pointing at someone who is gone.
  if (card.id === "characters" && project.card_notes) {
    project.card_notes = project.card_notes.filter((n) => !(n.card === "characters" && n.character === id));
    if (!project.card_notes.length) delete project.card_notes;
  }
  if (card.id === "characters" && project.fill_sources) {
    project.fill_sources = project.fill_sources.filter((s) => !(s.card === "characters" && s.character === id));
    if (!project.fill_sources.length) delete project.fill_sources;
  }
  return removeItem(project[card.id] ?? [], id);
}

// ---- The writer's notes for the model -------------------------------------
// A note describes one card (for Characters, one character) in the writer's own words, and the example chapter is
// shared by every card. Both are kept on the project, and both are left out of it when blank, so an untouched box
// is not a change.

export function noteFor(project, cardId, instanceId = null) {
  const note = (project.card_notes ?? []).find((n) => n.card === cardId && (cardId !== "characters" || n.character === instanceId));
  return note?.text ?? "";
}

export function setNote(project, cardId, instanceId, text) {
  const notes = project.card_notes ?? [];
  const same = (n) => n.card === cardId && (cardId !== "characters" || n.character === instanceId);
  const kept = notes.filter((n) => !same(n));
  if (String(text ?? "").trim()) {
    const existing = notes.find(same);
    const note = existing ?? { id: newId(notes.map((n) => n.id)), card: cardId, ...(cardId === "characters" ? { character: instanceId } : {}) };
    kept.push({ ...note, text });
  }
  if (kept.length) project.card_notes = kept;
  else delete project.card_notes;
}

// Whether the model may use the example chapter and this card's note when it fills the card (for Characters, this
// character). Both are on unless the writer switched one off, so only a card with something off has an entry.
export function fillUse(project, cardId, instanceId = null) {
  const entry = (project.fill_sources ?? []).find((s) => s.card === cardId && (cardId !== "characters" || s.character === instanceId));
  return { example: entry?.example !== false, note: entry?.note !== false };
}

export function setFillUse(project, cardId, instanceId, which, on) {
  const same = (s) => s.card === cardId && (cardId !== "characters" || s.character === instanceId);
  const sources = project.fill_sources ?? [];
  const kept = sources.filter((s) => !same(s));
  const use = { ...fillUse(project, cardId, instanceId), [which]: on };
  if (!use.example || !use.note) {
    const existing = sources.find(same);
    const entry = existing ?? { id: newId(sources.map((s) => s.id)), card: cardId, ...(cardId === "characters" ? { character: instanceId } : {}) };
    kept.push({ ...entry, example: use.example, note: use.note });
  }
  if (kept.length) project.fill_sources = kept;
  else delete project.fill_sources;
}

export function setExample(project, text) {
  if (String(text ?? "").trim()) project.example_chapter = text;
  else delete project.example_chapter;
}

export function findInstance(project, card, id) {
  return (project[card.id] ?? []).find((i) => i.id === id);
}

// What to call one instance in a list of them: its name, or nothing if it has none yet.
export function instanceName(instance) {
  return typeof instance.name === "string" ? instance.name.trim() : "";
}

// A blank project: a title, the schema version and the language it is in (the page's language and the story's, one setting).
// The cards fill themselves in as they are shown.
export function newProject(schema, language = DEFAULT_LANGUAGE) {
  return { title: "", schema_version: schema.schema_version, output_language: normalizeLanguage(language) };
}

// ---- Saving, opening and the recovery copy -------------------------------
// The saved file is the project itself, with nothing wrapped around it, so the backend reads the same thing.
// This section has no page code: it only turns a project into text and text back into a project.
const copyOf = (value) => JSON.parse(JSON.stringify(value));

// The project with every card filled out to its full shape. Visiting a card fills in blank fields, so two
// projects that differ only in blanks the page has not drawn yet are the same project once settled.
export function settledProject(schema, project) {
  const settled = copyOf(project);
  for (const id of schema.order) ensureCard(settled, schema.cards[id]);
  return settled;
}

// The text of a project, used both to compare ("has anything changed since the last save?") and to save.
export function projectSnapshot(schema, project) {
  return JSON.stringify(settledProject(schema, project), null, 2) + "\n";
}

export function hasUnsavedChanges(schema, project, savedSnapshot) {
  return projectSnapshot(schema, project) !== savedSnapshot;
}

// The file name to offer when saving: the project's title, or a plain default when it has none yet.
export function projectFileName(project, fallback = msg("files.project")) {
  const slug = String(project.title ?? "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/g, "");
  return `${slug || fallback}.json`;
}

// Turn the text of a file into a project, or say why not. The reasons are codes; the page words them.
//   unreadable   not JSON at all
//   not_project  JSON, but not a Pulpermill project (no schema_version)
//   version      saved in another version of the format than this page speaks: refused, with one plain message (P0, A4)
//   damaged      a card holds the wrong kind of thing (`card` names it)
// Nothing is migrated: only a file of the current version opens.
export function readProject(text, schema) {
  let data;
  try {
    data = JSON.parse(String(text).replace(/^\ufeff/, ""));
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  if (!data || typeof data !== "object" || Array.isArray(data) || !Number.isInteger(data.schema_version)) {
    return { ok: false, reason: "not_project" };
  }
  if (data.schema_version !== schema.schema_version) {
    return { ok: false, reason: "version", message: msg("files.wrongVersion", { found: data.schema_version, expected: schema.schema_version }) };
  }
  for (const id of schema.order) {
    const card = schema.cards[id];
    const held = data[id];
    if (held === undefined || held === null) continue;
    const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
    const fine = card.many_per_project ? Array.isArray(held) && held.every(isObject) : isObject(held);
    if (!fine) return { ok: false, reason: "damaged", card: id };
  }
  delete data.after_story;     // a save from before the next project replaced the after-story copy still opens; the copy is dropped
  delete data.end_note;
  data.output_language = normalizeLanguage(data.output_language);     // an older file has none; a stray code becomes the default
  return { ok: true, project: data };
}

// The safety copy kept in the browser while the writer works. The file stays the real save.
export const RECOVERY_KEY = "pulpermill-recovery";

export function recoveryRecord(schema, project, now = new Date()) {
  return JSON.stringify({
    schema_version: schema.schema_version,
    saved_at: now.toISOString(),
    project: settledProject(schema, project),
  });
}

// What the browser kept, or null if it is missing, damaged or from a newer page.
export function readRecovery(text, schema) {
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    return null;
  }
  if (!record || typeof record.saved_at !== "string" || !record.project) return null;
  const read = readProject(JSON.stringify(record.project), schema);
  if (!read.ok) return null;
  return {
    project: read.project,
    savedAt: record.saved_at,
    title: typeof read.project.title === "string" ? read.project.title : "",
    characters: (read.project.characters ?? []).length,
  };
}

// A project with nothing in it: the same as a blank one in its own language.
export function isBlankProject(schema, project) {
  return projectSnapshot(schema, project) === projectSnapshot(schema, newProject(schema, project.output_language));
}

// Only offer the copy back if it holds something. A copy of a blank project is not worth interrupting for, and it is compared with a
// blank project in its own language, so a language chosen on an empty project never counts as work.
export function worthRecovering(schema, recovered) {
  return Boolean(recovered) &&
    projectSnapshot(schema, recovered.project) !== projectSnapshot(schema, newProject(schema, recovered.project.output_language));
}

// ---- Links to other cards ------------------------------------------------
// A field with `ref` picks from lists elsewhere in the project. A source is "characters" or "<card>.<list>".
const NAME_KEYS = ["name", "statement", "term"];

function sourceList(project, source) {
  if (source === "characters") return project.characters ?? [];
  const [cardId, key] = source.split(".");
  return project[cardId]?.[key] ?? [];
}

// A tie's ends: a tie runs between characters and groups (world.powers). Both lookups are by id.
const endName = (project, id, unnamed) => {
  const hit = [...(project.characters ?? []), ...(project.world?.powers ?? [])].find((x) => x.id === id);
  return hit ? entryLabel(hit, unnamed) : unnamed;
};

// A tie in words: "{from} and {to}: {bond} (edge: {edge})", with no edge part when it has none. The one source of these words:
// the link pickers, the plan panel and the chapter panel all read it. Returns {from, to, bond, edge, text}.
export function tieWords(project, tie, unnamed = msg("common.unnamed")) {
  const out = { from: endName(project, tie.tie_from, unnamed), to: endName(project, tie.tie_to, unnamed), bond: tie.bond ?? "", edge: tie.edge ?? "" };
  return { ...out, text: msg(out.edge ? "plan.tieWords" : "plan.tieWordsNoEdge", out) };
}

// A tie that may be a chapter's spotlight: at least one end is a character, and the other is a character or a group.
export function isSpotlightTie(project, tie) {
  const people = new Set((project.characters ?? []).map((c) => c.id));
  const groups = new Set((project.world?.powers ?? []).map((g) => g.id));
  const ends = [tie?.tie_from, tie?.tie_to];
  return ends.some((id) => people.has(id)) && ends.every((id) => people.has(id) || groups.has(id));
}

function entryLabel(item, unnamed) {
  for (const key of NAME_KEYS) {
    if (typeof item[key] === "string" && item[key].trim()) return item[key].trim();
  }
  return unnamed;
}

// Every entry of the given sources as {value: id, label, source}. `unnamed` is shown for entries with no name yet.
// `options.where` ({key: [values]}) keeps only entries whose key holds one of the values (ref_where).
// `options.keep` lists ids that stay in the list even when the filters would drop them, so a saved choice is not lost.
// `options.spotlightOnly` drops ties that cannot be a spotlight (the spotlight picker); a tie is always listed in words.
export function refOptions(project, sources, unnamed = msg("common.unnamed"), options = {}) {
  const { where, keep = [], spotlightOnly = false } = options;
  const out = [];
  for (const source of sources) {
    for (const item of sourceList(project, source)) {
      if (!keep.includes(item.id) && where && !Object.entries(where).every(([key, allowed]) => allowed.includes(item[key]))) continue;
      const isTie = source === "entanglements.ties";
      if (isTie && spotlightOnly && !keep.includes(item.id) && !isSpotlightTie(project, item)) continue;
      out.push({ value: item.id, label: isTie ? tieWords(project, item, unnamed).text : entryLabel(item, unnamed), source });
    }
  }
  return out;
}

export function sourceOfId(project, sources, id) {
  return sources.find((source) => sourceList(project, source).some((item) => item.id === id)) ?? null;
}

// The sources a picker may list right now. A filtered picker (ref_filter_by) follows another field in the
// same item: what may hold a thing depends on what kind of thing it is (the card's holding_pairs table).
export function pickerSources(field, values, siblings, project, card) {
  if (!field.ref_filter_by) return field.ref;
  const other = siblings.find((f) => f.key === field.ref_filter_by);
  const kind = other ? sourceOfId(project, other.ref ?? [], values[other.key]) : null;
  if (!kind) return field.ref;
  const allowed = card.holding_pairs?.[kind] ?? [];
  return field.ref.filter((source) => allowed.includes(source));
}

// Values a picker must not offer because a "fields_differ" rule needs them to be different from a sibling.
// Example: a tie may not point at itself, so each end disables the other end's choice.
export function blockedValues(card, listField, field, values) {
  const blocked = [];
  for (const rule of card.rules ?? []) {
    if (rule.check !== "fields_differ") continue;
    if (!(rule.fields ?? []).includes(listField?.key)) continue;
    const pair = rule.params?.fields ?? [];
    if (!pair.includes(field.key)) continue;
    for (const key of pair) if (key !== field.key && isFilled(values[key])) blocked.push(values[key]);
  }
  return blocked;
}

// The words for a stored value, for titles: an option's label, a linked entry's name, or the value itself.
export function lookupLabel(project, itemField, value, unnamed = msg("common.unnamed")) {
  if (itemField?.options) return itemField.options.find((o) => o.value === value)?.label ?? String(value);
  if (itemField?.ref) return refOptions(project, itemField.ref, unnamed).find((o) => o.value === value)?.label ?? String(value);
  return String(value);
}

// ---- Either-or fields ----------------------------------------------------
// A list can declare `one_of: [{fields: [a, b], label, options: {a, b}}]`: exactly one of the two is filled in.
// The choice is the field that has a value, or, before anything is typed, what the writer last picked.
export function oneOfChoice(group, index, values, memory) {
  return group.fields.find((key) => isFilled(values[key])) ?? memory[index] ?? null;
}

// Switching clears the other field, so only one of them ever holds a value.
export function chooseOneOf(group, index, values, memory, key) {
  for (const other of group.fields) if (other !== key) values[other] = "";
  memory[index] = key;
}

export function fieldShown(owner, field, values, memory) {
  if (!isVisible(field, values)) return false;
  for (const [index, group] of (owner?.one_of ?? []).entries()) {
    if (group.fields.includes(field.key)) return oneOfChoice(group, index, values, memory) === field.key;
  }
  return true;
}

export function inOneOf(owner, field) {
  return (owner?.one_of ?? []).some((group) => group.fields.includes(field.key));
}

// "Optional" is only honest for a field that is never required: not part of an either-or, not shown only
// under a condition (those are required whenever they show).
export function showsOptionalTag(owner, field) {
  return field.required === false && !field.visible_if && !inOneOf(owner, field);
}

// ---- Validation ----------------------------------------------------------
// Two kinds of rule come with every card. A "code" rule has a named `check` that the page can run itself, the
// moment the writer leaves a field. A "model" rule (needs_model) is a judgement the page cannot make; those run
// only when the writer presses Validate, through the backend. This file runs the code rules and the common
// field checks (empty, not a listed choice, too many); it never judges wording.
//
// A problem is {rule, kind, severity, field, item, key, message, fix}:
//   field  the card's own field (a list's key, for a problem inside one of its items)
//   item   the id of the list item, or null
//   key    the field inside that item, or null
// Blocking problems only stop generating; the writer can always keep editing and saving a draft.

export function ruleKind(rule) {
  return rule.needs_model ? "model" : "code";
}

export function modelRules(card) {
  return (card.rules ?? []).filter((rule) => ruleKind(rule) === "model");
}

// check name -> function({rule, card, values, project}) returning the places that break the rule:
//   [{field, item?, key?, tokens?}].
export const CHECKS = {};

// Checks named in the schema that this page does not run yet. Empty means every code rule is written. A test keeps
// this honest: every named check has a function in CHECKS or is listed here, so a new rule cannot be forgotten.
export const PENDING_CHECKS = [];

function fillTokens(text, tokens) {
  return (text ?? "").replace(/\{(\w+)\}/g, (whole, key) => (key in tokens ? String(tokens[key]) : whole));
}

function problem(card, rule, hit, extra = {}) {
  return {
    rule: rule.id,
    kind: ruleKind(rule),
    severity: rule.severity,
    field: hit.field,
    item: hit.item ?? null,
    key: hit.key ?? null,
    message: fillTokens(rule.message, { ...extra, ...(hit.tokens ?? {}) }),
    fix: fillTokens(rule.fix, { ...extra, ...(hit.tokens ?? {}) }),
  };
}

function commonProblem(common, kind, hit, label, extra = {}) {
  const text = common?.[kind] ?? {};
  const tokens = { label, ...extra };
  return {
    rule: kind, kind: "code", severity: "block", field: hit.field, item: hit.item ?? null, key: hit.key ?? null,
    message: fillTokens(text.message, tokens), fix: fillTokens(text.fix, tokens),
  };
}

// The checks every field gets without a rule: required and empty, a value that is not one of the options, too many.
function fieldProblems(field, values, scope, common, out) {
  const hit = scope.item ? { field: scope.field, item: scope.item, key: field.key } : { field: field.key, item: null, key: null };
  const value = values[field.key];
  if (!isVisible(field, values)) return;
  if (field.repeat) {
    if (field.required && !isFilled(value)) out.push(commonProblem(common, "missing", { field: field.key }, field.label));
    if (!field.uncapped && field.max_items != null && (value ?? []).length > field.max_items) {
      out.push(commonProblem(common, "too_many", { field: field.key }, field.label, { max: field.max_items }));
    }
    for (const item of value ?? []) {
      for (const sub of field.item_fields ?? []) {
        fieldProblems(sub, item, { field: field.key, item: item.id, group: field }, common, out);
      }
    }
    return;
  }
  const inOne = (scope.group?.one_of ?? []).some((g) => g.fields.includes(field.key));
  if (field.required && !isFilled(value) && !inOne) out.push(commonProblem(common, "missing", hit, field.label));
  if (isFilled(value) && (value < field.min || value > field.max)) {      // both comparisons are false for a field with no range
    out.push(commonProblem(common, "out_of_range", hit, field.label, { min: field.min, max: field.max }));
  }
  if (field.options && isFilled(value)) {
    const wanted = Array.isArray(value) ? value : [value];
    if (wanted.some((v) => !field.options.some((o) => o.value === v))) out.push(commonProblem(common, "not_allowed", hit, field.label));
  }
  if (field.max_selected && Array.isArray(value) && value.length > field.max_selected) {
    out.push(commonProblem(common, "too_many", hit, field.label, { max: field.max_selected }));
  }
}

// All code problems for one card. `values` is the card's values (one instance for a card held many times).
// Returns {problems, unchecked}: unchecked names the code rules this page cannot run yet.
export function validate(card, values, project, common = {}) {
  const problems = [];
  const unchecked = [];
  for (const field of card.fields) fieldProblems(field, values, { field: null, item: null }, common, problems);
  for (const rule of card.rules ?? []) {
    if (ruleKind(rule) !== "code") continue;
    const check = CHECKS[rule.check];
    if (!check) { unchecked.push(rule.id); continue; }
    for (const hit of check({ rule, card, values, project })) problems.push(problem(card, rule, hit));
  }
  return { problems, unchecked };
}

// The problems that belong to one field (or one field of one item), for showing under it.
export function problemsFor(problems, field, item = null, key = null) {
  return problems.filter((p) => p.field === field && p.item === item && p.key === key);
}

// ---- Showing problems ----------------------------------------------------------
// A problem is shown under its field only once the writer has been there: they left the field, or it already had
// something in it when the card was drawn (a saved project). A blank, untouched card shows nothing. Pressing Validate
// shows everything. Nothing here ever stops editing; blocking problems only stop generating.

// Where a problem sits on the page: "protagonist", "beats" (a whole list), "beats.<item>" or "beats.<item>.<key>".
export function problemPath(p) {
  if (p.item && p.key) return `${p.field}.${p.item}.${p.key}`;
  if (p.item) return `${p.field}.${p.item}`;
  return p.field;
}

// An unticked box is not "something typed".
const hasContent = (value) => isFilled(value) && value !== false;

// The paths of everything that has something in it: fields, lists, list items and the fields inside them.
export function filledPaths(card, values) {
  const out = new Set();
  for (const field of card.fields) {
    const value = values[field.key];
    if (!hasContent(value)) continue;
    out.add(field.key);
    if (!field.repeat) continue;
    for (const item of value) {
      const subs = (field.item_fields ?? []).filter((sub) => hasContent(item[sub.key]));
      if (!subs.length) continue;
      out.add(`${field.key}.${item.id}`);
      for (const sub of subs) out.add(`${field.key}.${item.id}.${sub.key}`);
    }
  }
  return out;
}

// The places the writer may have been when a problem should appear: the field it sits on, and the other fields its
// rule looks at. "Pushed by: someone" filled in but "next move" empty is shown once the writer leaves "someone".
export function problemTriggers(card, p) {
  const out = [problemPath(p)];
  const rule = (card.rules ?? []).find((r) => r.id === p.rule);
  if (!rule) return out;
  const params = rule.params ?? {};
  const keys = [...(params.fields ?? []), params.field, params.when_present].filter((key) => typeof key === "string");
  const prefix = p.item ? `${p.field}.${p.item}.` : "";
  for (const key of keys) out.push(prefix + key);
  return out;
}

// `review` is {touched: Set of paths, validated: boolean}.
export function shownProblems(card, problems, review) {
  if (review.validated) return problems;
  return problems.filter((p) => problemTriggers(card, p).some((path) => review.touched.has(path)));
}

export function problemCounts(problems) {
  const block = problems.filter((p) => p.severity === "block").length;
  return { block, warn: problems.length - block };
}

// ---- What a tab or a dropdown entry says about a card ---------------------------
// One status per card (or per character):
//   started  something is written in it
//   ready    started, and nothing in it blocks generating. This looks at every problem, shown or not, so a tick
//            is never given to a card that still has a required field the writer has not reached.
//   block, warn  the problems the writer has already been shown (the same rule as under the fields), so a tab never
//                nags about a part of the card the writer has not touched.
export function cardStatus(card, values, project, common, review) {
  const filled = filledPaths(card, values);
  const { problems } = validate(card, values, project, common);
  const seen = { validated: review.validated, touched: new Set([...review.touched, ...filled]) };
  const counts = problemCounts(shownProblems(card, problems, seen));
  const started = filled.size > 0;
  return { started, ready: started && !problems.some((p) => p.severity === "block"), ...counts };
}

// Several statuses (every character) as one. A card held many times is ready only when each one is.
export function combineStatus(list) {
  return {
    started: list.some((s) => s.started),
    ready: list.length > 0 && list.every((s) => s.ready),
    block: list.reduce((sum, s) => sum + s.block, 0),
    warn: list.reduce((sum, s) => sum + s.warn, 0),
  };
}

// The status of every card, and of every character. `reviewOf(key)` gives the review state kept for
// "<card id>:<instance id or empty>", as the page does.
export function projectStatus(schema, project, reviewOf) {
  const settled = settledProject(schema, project);
  const cards = {};
  const instances = {};
  for (const id of schema.order) {
    const card = schema.cards[id];
    const list = card.many_per_project ? settled[id] : [settled[id]];
    const each = list.map((values) => ({
      id: values.id ?? null,
      status: cardStatus(card, values, settled, schema.common, reviewOf(`${id}:${values.id ?? ""}`)),
    }));
    if (card.many_per_project) instances[id] = each;
    cards[id] = combineStatus(each.map((e) => e.status));
  }
  return { cards, instances };
}

// ---- Fixed and live fields ---------------------------------------------------------
// The schema flags some fields: `fixed` (always sent to the model exactly as written, never changed in the story) and
// `changes` (a live field: what the writer enters is the starting point, and the model updates it chapter by chapter).
// The page tags those fields, and explains the tags only on a card that actually has them.
export function flagsUsed(card) {
  const used = { fixed: false, changes: false };
  const walk = (fields) => {
    for (const field of fields) {
      if (field.fixed) used.fixed = true;
      if (field.changes) used.changes = true;
      walk(field.item_fields ?? []);
    }
  };
  walk(card.fields);
  return used;
}

// ---- The backend contract ---------------------------------------------------
// What the page sends to the backend and what it accepts back. Pure: nothing here sends anything, so the mock,
// the real backend and the tests all speak the same shapes.
//
// Two rules the page keeps, whatever the call:
//   1. A model is only ever asked after the writer presses a button. Never on typing, never on leaving a field.
//   2. Code checks run when the writer leaves a field (or presses Validate). Never per keystroke.
//
// Transport: GET {base}/status, and POST {base}/{call} with a JSON body for the others. The backend is stateless,
// so every request carries everything the call needs.
//   Every request: {call, schema_version, language, ...}. `language` is the project's output language.
//   Every reply:   {ok: true, ...} or {ok: false, error: {kind, detail?}}.
//
//   status     GET. Reply {ok, state: "idle" | "busy"}.
//   fill       Fill one card from the writer's note and/or the example chapter.
//              Request {card, instance, note, example_chapter, values, related}. Reply {ok, values}. `values` is
//              the card's fields by key. A field that links to another card's entry is named in words; the page
//              turns the words into ids.
//   judge      The model-judged rules for one card. Request {card, instance, rules: [{id, fields}], values,
//              related}. Reply {ok, results: [{rule, hits: [{field, item?, key?}]}]}. A rule with no hits passed.
//   style_fit  Does the protagonist's personality allow the chosen person, tense and voice? Request {style,
//              protagonist}. Reply {ok, fits, message}.
//
//   route      Pick, for every chapter from `chapter` to `chapter_count`, the tie it is about, the rule or object it puts to work and its role
//              in the story's arc. Request {chapter, chapter_count, style, setup, protagonist, cast, world, ties, holdings, earlier_beats,
//              earlier_events, pressure_options, origin_history?}. Reply {ok, picks: [{chapter, spotlight, pressure, role, note}]}, ids as sent.
//
//   plan       Fill the beat's planner fields (where, when_time, aim, plan) for the spotlight tie. Request {chapter,
//              chapter_count, style, setup, protagonist, cast, world, ties, holdings, spotlight, earlier_beats,
//              earlier_events, retry?, choose?, pressure_options?}. Reply {ok, beat, picked?}. The beat is by field key, links
//              in words. With `choose` the planner may pick the tie and the pressure itself from the ties sent and the
//              `pressure_options` (every rule and object, in words with ids) and `pressure_used` (the pressure id of each earlier chapter); `picked` {spotlight, pressure} names its choice
//              by id, and `spotlight` and `pressure` are then only the page's default pair.
//   generate   Write the chapter, say what happened, and propose the shifts. Request as plan, without the top-level spotlight
//              and with previous_ending and the beat. The spotlight tie's id is sent inside the beat (beat.spotlight), one of the
//              ties sent. Reply {ok, chapter_text, events, shifts}. All or nothing: the page
//              commits the chapter and its records as one unit.
//   finish     After the last chapter: who is each person now? Request {setup, protagonist, characters, events}. Reply
//              {ok, characters: [{id, changes}], failed: [ids]}: a changed field's new value, a changed list whole and without ids.
//   The page works out everything deterministic (the effective cards, the spotlight, the cast, what is in play, the
//   seeded random picks) and sends it; the backend renders prose and runs the model, and keeps nothing between calls.
//   Progress is not streamed: while a long call runs the page asks `status`, which may name the stage
//   ({state: "busy", stage: {name: "write", index: 1, of: 3}}).
//
//   `related` holds the cards this card reads (schema `reads`), by card id: the few cards that matter to it,
//   never the whole project.

export const FILLABLE = ["style", "characters", "world", "entanglements", "setup"];

// How much the writer may give a fill, in tokens: a card's note, and the example chapter. The same numbers as `fill_note` and `fill_chapter` in
// pulpermill/prompts/budgets.yaml (a test keeps them equal); the backend refuses what is over (too_long).
export const FILL_LIMITS = { note: 2000, chapter: 8000 };

// An estimate, a little high on purpose (the backend's copy is pulpermill/prompts/tokens.py): a Latin letter costs about 0.21-0.24 tokens, a Chinese or Japanese
// character about 0.7, a Korean one about 0.6 (measured on the Gemma 3 tokenizer); any other script is guessed at 0.5.
export function estimateTokens(text) {
  let total = 0;
  for (const ch of String(text ?? "")) {
    const c = ch.codePointAt(0);
    total += c < 0x250 ? 0.25 : (c >= 0x1100 && c <= 0x11ff) || (c >= 0x2e80 && c <= 0x9fff) || (c >= 0xa960 && c <= 0xa97f) || (c >= 0xac00 && c <= 0xd7ff) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xffef) || c >= 0x20000 ? 0.75 : 0.5;
  }
  return Math.ceil(total);
}

// {pct, over}: how much of `limit` (tokens) the text uses, as a whole percent, and whether it is past it.
export function fillSize(text, limit) {
  const used = estimateTokens(text);
  return { pct: Math.round((used / limit) * 100), over: used > limit };
}

// The limit in words a reader can picture: English words (about 1.3 tokens each) and Chinese characters (about 0.72 each), to the nearest 100.
export function limitInWords(limit) {
  const round = (n) => Math.round(n / 100) * 100;
  return { words: round(limit / 1.3), chars: round(limit / 0.72) };
}

// Errors from the backend: busy (try again when idle), bad_request (the page sent something wrong),
// bad_output (the model's answer did not fit the shape; the backend already retried), too_long (the context does
// not fit the model), stopped (the writer pressed Stop), server (anything else), unauthorized (the token is missing or wrong).
// Made by the page itself: unreachable (nothing answered), timeout (no answer in time).
export const ERROR_KINDS = ["busy", "bad_request", "bad_output", "too_long", "stopped", "server", "unauthorized", "unreachable", "timeout"];

// The calls that take long enough to show progress for. A busy backend may name the stage it is in (see readStage).
export const STORY_CALLS = ["route", "plan", "generate", "finish"];

export function envelope(schema, project, call) {
  return { call, schema_version: schema.schema_version, language: project.output_language || schema.lang };
}

// The cards `card` reads, copied, by card id. A card held many times is a list.
export function relatedCards(schema, project, card) {
  const related = {};
  for (const id of card.reads ?? []) {
    if (schema.cards[id] && project[id] !== undefined) related[id] = copyOf(project[id]);
  }
  return related;
}

// A reply that failed: the same shape whether the backend sent it or the page made it.
export function failure(kind, detail = "") {
  return { ok: false, error: { kind: ERROR_KINDS.includes(kind) ? kind : "server", detail: String(detail ?? "") } };
}

// The envelope check shared by every reply. Returns the reply when it is {ok: true}, else a failure.
export function readReply(reply) {
  if (reply === null || typeof reply !== "object" || Array.isArray(reply)) return failure("bad_output", "The reply is not an object.");
  if (reply.ok === false) return failure(reply.error?.kind, reply.error?.detail);
  if (reply.ok !== true) return failure("bad_output", "The reply does not say whether it worked.");
  return reply;
}

// What a busy backend says it is doing: {name, index, of}. `name` is any short word, `index` counts from 1, `of` is how many steps
// there are or null when that is not known. Anything else is not a stage. Returns the stage, null when there is none, or
// undefined when what came is not a stage.
export function readStage(stage) {
  if (stage === undefined || stage === null) return null;
  if (!isObject(stage) || Object.keys(stage).some((k) => !["name", "index", "of"].includes(k))) return undefined;
  const { name, index } = stage;
  const of = stage.of ?? null;
  if (typeof name !== "string" || !/^[A-Za-z0-9_-]{1,32}$/.test(name)) return undefined;
  if (!Number.isInteger(index) || index < 1) return undefined;
  if (of !== null && (!Number.isInteger(of) || of < 1 || index > of)) return undefined;
  return { name, index, of };
}

export function readStatus(reply) {
  const checked = readReply(reply);
  if (!checked.ok) return checked;
  if (checked.state !== "idle" && checked.state !== "busy") return failure("bad_output", "the state is neither idle nor busy.");
  const stage = readStage(checked.stage);
  if (stage === undefined) return failure("bad_output", "the stage is not a name with a step number.");
  const base = stage && checked.state === "busy" ? { ok: true, state: checked.state, stage } : { ok: true, state: checked.state };
  const calls = readCalls(checked.calls);
  return calls.length ? { ...base, calls } : base;
}

// The named calls a status answer lists: only well-formed ones are kept, so a page never trips over what a newer backend adds.
const CALL_STATES = ["running", "done", "failed"];
const textOf = (value, max) => (typeof value === "string" && value.length <= max ? value : null);
export function readCalls(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    const job_id = textOf(raw?.job_id, 64);
    const call = textOf(raw?.call, 32);
    if (!job_id || !call || !CALL_STATES.includes(raw.state)) continue;
    const entry = { job_id, call, state: raw.state, project: null, tag: textOf(raw.tag, 32), error: textOf(raw.error, 40) };
    const id = textOf(raw.project?.id, 64);
    if (id) entry.project = { id, title: textOf(raw.project.title, 120) ?? "" };
    out.push(entry);
  }
  return out;
}

// The answer to `job`: the call is still running, or the backend never heard of it (it restarted). A running job may name its stage.
export function readJobReply(reply) {
  const checked = readReply(reply);
  if (!checked.ok) return checked;
  if (Object.keys(checked).some((k) => !["ok", "state", "stage"].includes(k))) return failure("bad_output", "the job answer has a field nobody knows.");
  if (checked.state !== "running" && checked.state !== "unknown") return failure("bad_output", "the job is neither running nor unknown.");
  const stage = readStage(checked.stage);
  if (stage === undefined) return failure("bad_output", "the stage is not a name with a step number.");
  return stage && checked.state === "running" ? { ok: true, state: checked.state, stage } : { ok: true, state: checked.state };
}

// The answer to `cancel`: the call was cancelled, or the backend did not know it.
export function readCancelReply(reply) {
  const checked = readReply(reply);
  if (!checked.ok) return checked;
  if (Object.keys(checked).some((k) => !["ok", "state"].includes(k)) || !["cancelled", "unknown"].includes(checked.state)) return failure("bad_output", "the cancel answer is neither cancelled nor unknown.");
  return { ok: true, state: checked.state };
}

// Fill: {ok: true, request} or {ok: false, reason}. The model may only fill a card when there is something to fill it
// from: the example chapter, or a note for that card (for a character, a note about that character), and only a text
// the writer left ticked for that card counts.
export function fillRequest(schema, project, cardId, instanceId = null) {
  const card = schema.cards[cardId];
  if (!card) return { ok: false, reason: "unknown_card" };
  if (!FILLABLE.includes(cardId)) return { ok: false, reason: "not_fillable" };
  let values;
  if (card.many_per_project) {
    values = findInstance(project, card, instanceId);
    if (!values) return { ok: false, reason: "no_instance" };
  } else {
    values = project[cardId] ?? blankCard(card);
  }
  const note = (project.card_notes ?? []).find((n) => n.card === cardId && (!card.many_per_project || n.character === instanceId));
  const use = fillUse(project, cardId, instanceId);
  const noteText = use.note && isFilled(note?.text?.trim()) ? note.text : null;
  const example = use.example && isFilled(project.example_chapter?.trim()) ? project.example_chapter : null;
  if (!noteText && !example) return { ok: false, reason: "no_source" };
  if (estimateTokens(noteText) > FILL_LIMITS.note || estimateTokens(example) > FILL_LIMITS.chapter) return { ok: false, reason: "too_long" };
  return {
    ok: true,
    request: {
      ...envelope(schema, project, "fill"),
      card: cardId, instance: card.many_per_project ? instanceId : null,
      note: noteText, example_chapter: example,
      values: copyOf(values), related: relatedCards(schema, project, card),
    },
  };
}

// Fill reply: the card's fields by key. Keys the card does not have are set aside and named, not kept.
// A value of the wrong kind (a list where text goes, text where a list goes) is a shape failure.
export function readFillReply(card, reply) {
  const checked = readReply(reply);
  if (!checked.ok) return checked;
  const given = checked.values;
  if (given === null || typeof given !== "object" || Array.isArray(given)) return failure("bad_output", "The reply has no values.");
  const known = new Map(card.fields.map((f) => [f.key, f]));
  const values = {};
  const ignored = [];
  for (const [key, value] of Object.entries(given)) {
    const field = known.get(key);
    if (!field) {
      ignored.push(key);
    } else if (!rightKind(field, value)) {
      return failure("bad_output", `The value for ${key} is the wrong kind of thing.`);
    } else {
      values[key] = field.repeat ? oneEach(field, value) : value;
    }
  }
  return { ok: true, values, ignored };
}

// An either-or pair ("a world rule or a fact of your own") holds one value. The model is asked for one, but if it gives both,
// the first of the pair as the card declares it is kept and the other is dropped, so the page never holds a hidden second value.
export function oneEach(field, items) {
  const groups = field.one_of ?? [];
  if (!groups.length) return items;
  return items.map((item) => {
    const out = { ...item };
    for (const group of groups) {
      const first = group.fields.find((key) => isFilled(out[key]));
      if (first) for (const key of group.fields) if (key !== first) delete out[key];
    }
    return out;
  });
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isPlain = (v) => v === null || ["string", "number", "boolean"].includes(typeof v);

// A single value (not a list of items) is the right kind when it is text, a number or a tick box, or, for a
// multiple choice, a list of those. A list field holds objects whose own values follow the same rule.
function rightValue(field, value) {
  return field.input === "select-multiple" ? Array.isArray(value) && value.every(isPlain) : isPlain(value);
}

function rightKind(field, value) {
  if (!field.repeat) return rightValue(field, value);
  if (!Array.isArray(value)) return false;
  const defs = new Map((field.item_fields ?? []).map((f) => [f.key, f]));
  return value.every((item) => isObject(item) && Object.entries(item).every(([key, v]) => !defs.has(key) || rightValue(defs.get(key), v)));
}

// ---- Landing a fill ------------------------------------------------------
// The model names what a link points at in words ("Suvi", "the Salt Guild"). The page turns the words into ids here,
// once, so the same code runs in the page and in Node. Words that match nothing, or match two entries, are left empty
// and reported, never guessed.

const squash = (text) => String(text ?? "").trim().replace(/\s+/g, " ").toLowerCase();

// One word or phrase -> an id: {id} when exactly one entry has that name (or the text already is an id),
// {none: true} or {several: true} otherwise.
export function wordsToId(project, sources, words) {
  const options = refOptions(project, sources, "");
  const text = String(words ?? "").trim();
  const byId = options.find((o) => o.value === text);
  if (byId) return { id: byId.value };
  const want = squash(text);
  const hits = options.filter((o) => o.label && squash(o.label) === want);
  if (hits.length === 1) return { id: hits[0].value };
  return hits.length ? { several: true } : { none: true };
}

function resolveValue(project, field, value, where, unresolved) {
  if (!field.ref || !isFilled(value)) return value;
  const one = (words) => {
    const found = wordsToId(project, field.ref, words);
    if (found.id) return found.id;
    unresolved.push({ ...where, words: String(words), why: found.several ? "several" : "none" });
    return null;
  };
  if (Array.isArray(value)) return value.map(one).filter((id) => id !== null);
  return one(value) ?? "";
}

// The fill's values with every link turned into an id. Returns {values, unresolved: [{field, item?, key?, words, why}]}.
export function resolveFillLinks(card, values, project) {
  const unresolved = [];
  const out = {};
  for (const field of card.fields) {
    if (!(field.key in values)) continue;
    const value = values[field.key];
    if (field.repeat) {
      out[field.key] = (value ?? []).map((item, index) => {
        const resolved = { ...item };
        for (const def of field.item_fields ?? []) {
          if (def.key in item) resolved[def.key] = resolveValue(project, def, item[def.key], { field: field.key, index, key: def.key }, unresolved);
        }
        return resolved;
      });
    } else {
      out[field.key] = resolveValue(project, field, value, { field: field.key }, unresolved);
    }
  }
  return { values: out, unresolved };
}

const withoutIds = (list) => JSON.stringify((list ?? []).map(({ id, ...rest }) => rest));
export const sameValue = (field, a, b) => (field.repeat ? withoutIds(a) === withoutIds(b) : JSON.stringify(a) === JSON.stringify(b));

// What the card holds right now that a fill could replace: the keys of the fields with something in them.
export function filledFieldKeys(card, values) {
  return card.fields.filter((field) => isFilled(values[field.key])).map((field) => field.key);
}

// Work out what a fill would do to a card, without doing it.
//   current  the card's values now (one character's, for Characters)
//   reply    the values from readFillReply
// Only a field the model gave something for can change; an empty answer never wipes what the writer wrote.
// Every new list item gets a fresh id. Returns
//   {ok, next, before, filled, replaced, unchanged, unresolved, ignored}
//   next       the card's values as they would be after the fill (a copy)
//   before     a copy of the values as they are now, kept so Undo can put them back
//   filled     keys that were empty and now have the model's words
//   replaced   keys that had the writer's words and would change (the page asks before this happens)
//   unchanged  keys the model gave back exactly as they were
//   unresolved links the model named that match nothing here (see resolveFillLinks)
export function planFill(card, current, reply, project) {
  const before = copyOf(current);
  const next = copyOf(current);
  const { values, unresolved } = resolveFillLinks(card, reply.values, project);
  const filled = [];
  const replaced = [];
  const unchanged = [];
  const taken = [];
  for (const field of card.fields) {
    if (!(field.key in values) || !isFilled(values[field.key])) continue;
    let value = values[field.key];
    if (field.repeat) {
      value = value.map((item) => {
        const fresh = { ...blankFields(field.item_fields ?? []), id: newId(taken) };
        taken.push(fresh.id);
        for (const def of field.item_fields ?? []) if (def.key in item) fresh[def.key] = item[def.key];
        return fresh;
      });
    }
    if (sameValue(field, current[field.key], value)) unchanged.push(field.key);
    else {
      (isFilled(current[field.key]) ? replaced : filled).push(field.key);
      next[field.key] = value;
    }
  }
  return { ok: true, next, before, filled, replaced, unchanged, unresolved, ignored: reply.ignored ?? [] };
}

// Put values into a card's values object in place, so whatever holds that object sees the change (used for the fill
// and for Undo). Only the keys the card has are written; the instance id is never touched.
export function setCardValues(card, target, values) {
  for (const field of card.fields) if (field.key in values) target[field.key] = copyOf(values[field.key]);
  return target;
}

// The model-judged rules for one card. `ruleIds` narrows which to ask about (all of them when left out).
export function judgeRequest(schema, project, cardId, values, ruleIds = null) {
  const card = schema.cards[cardId];
  const rules = modelRules(card).filter((rule) => !ruleIds || ruleIds.includes(rule.id));
  return {
    ...envelope(schema, project, "judge"),
    card: cardId, instance: values.id ?? null,
    rules: rules.map((rule) => ({ id: rule.id, fields: rule.fields ?? [] })),
    values: copyOf(values), related: relatedCards(schema, project, card),
  };
}

// Judge reply -> {ok, problems, answered, missing}. Each hit becomes a problem like the code checks make, so the page
// shows it the same way. A rule the model did not answer is `missing`, never counted as passed. A hit that names a
// field the card does not have is a shape failure. A hit on a list item that is gone falls back to the whole field.
export function readJudgeReply(card, values, sentRuleIds, reply) {
  const checked = readReply(reply);
  if (!checked.ok) return checked;
  if (!Array.isArray(checked.results)) return failure("bad_output", "The reply has no results.");
  const problems = [];
  const answered = [];
  for (const result of checked.results) {
    const rule = modelRules(card).find((r) => r.id === result?.rule);
    if (!rule || !sentRuleIds.includes(rule.id) || answered.includes(rule.id)) continue;
    if (!Array.isArray(result.hits)) return failure("bad_output", `The answer for ${rule.id} has no hits list.`);
    for (const hit of result.hits) {
      const field = card.fields.find((f) => f.key === hit?.field);
      if (!field) return failure("bad_output", `The answer for ${rule.id} names a field the card does not have.`);
      const there = hit.item && (values[field.key] ?? []).some((i) => i.id === hit.item);
      problems.push(problem(card, rule, there ? { field: field.key, item: hit.item, key: hit.key ?? null } : { field: field.key }));
    }
    answered.push(rule.id);
  }
  return { ok: true, problems, answered, missing: sentRuleIds.filter((id) => !answered.includes(id)) };
}

// Style fit: the style card against the protagonist Setup chose. Needs both.
export function styleFitRequest(schema, project) {
  const protagonistId = project.setup?.protagonist;
  const protagonist = findInstance(project, schema.cards.characters, protagonistId);
  if (!protagonist) return { ok: false, reason: "no_protagonist" };
  return {
    ok: true,
    request: { ...envelope(schema, project, "style_fit"), style: copyOf(project.style ?? {}), protagonist: copyOf(protagonist) },
  };
}

export function readStyleFitReply(reply) {
  const checked = readReply(reply);
  if (!checked.ok) return checked;
  if (typeof checked.fits !== "boolean") return failure("bad_output", "The reply does not say whether the style fits.");
  return { ok: true, fits: checked.fits, message: typeof checked.message === "string" ? checked.message : "" };
}

// ---- The story calls: replies -----------------------------------------------
// Shape only. Links in these replies are words (names, or the wording the page sent); the steps that use each reply
// turn them into ids, the way the fill does. A reply whose shape is wrong is a bad_output and changes nothing.

const isText = (value) => typeof value === "string";
const bad = (detail) => failure("bad_output", detail);
const onlyKeys = (object, keys) => Object.keys(object).every((k) => keys.includes(k));
const CHAPTER_SHIFT_CARD_IDS = ["entanglements"];      // what a chapter's own shifts may change: the edge of ties
const OP_KINDS = ["add", "replace", "remove"];

// The plan's reply: the beat's planner fields by key (where, when_time, aim, plan). Links are words; landBeat turns them into ids.
export function readPlanReply(reply) {
  const checked = readReply(reply);
  if (!checked.ok) return checked;
  if (!onlyKeys(checked, ["ok", "beat", "picked", "outcome"])) return bad("the plan has a field nobody knows.");
  if (!isObject(checked.beat)) return bad("the plan has no beat.");
  if (checked.outcome !== undefined && checked.outcome !== null && (!isText(checked.outcome) || !checked.outcome)) return bad("the plan's ending is not a word.");
  const ending = isText(checked.outcome) ? { outcome: checked.outcome } : {};      // how the plan ends the chapter; landBeat checks it against the schema's options
  if (checked.picked === undefined || checked.picked === null) return { ok: true, beat: checked.beat, ...ending };
  // `picked` is the tie and the pressure the planner chose, as ids of the request: landBeat checks them against the project.
  const { picked } = checked;
  if (!isObject(picked) || !onlyKeys(picked, ["spotlight", "pressure"])) return bad("the plan's choice is not an object of spotlight and pressure.");
  if (!isText(picked.spotlight) || !picked.spotlight) return bad("the plan's choice names no tie.");
  if (picked.pressure !== undefined && picked.pressure !== null && (!isText(picked.pressure) || !picked.pressure)) return bad("the plan's pressure is not an id.");
  return { ok: true, beat: checked.beat, picked: { spotlight: picked.spotlight, pressure: picked.pressure ?? null }, ...ending };
}

// What a chapter may be for in the story's arc, in the order the route lists them (the contract's ROUTE_ROLES).
export const ROUTE_ROLES = ["setup", "escalate", "turn", "payoff", "climax"];

// The route's reply: one pick for each chapter, {chapter, spotlight, pressure, role, note}, the ids as the request sent them.
// landRoute (route.js) checks them against the project and the range.
export function readRouteReply(reply) {
  const checked = readReply(reply);
  if (!checked.ok) return checked;
  if (!onlyKeys(checked, ["ok", "picks"])) return bad("the route has a field nobody knows.");
  if (!Array.isArray(checked.picks) || !checked.picks.length) return bad("the route has no picks.");
  const picks = [];
  for (const pick of checked.picks) {
    if (!isObject(pick) || !onlyKeys(pick, ["chapter", "spotlight", "pressure", "role", "note"])) return bad("a pick of the route is not an object of chapter, spotlight, pressure, role and note.");
    if (!Number.isInteger(pick.chapter) || pick.chapter < 1) return bad("a pick of the route names no chapter.");
    if (!isText(pick.spotlight) || !pick.spotlight) return bad("a pick of the route names no tie.");
    if (pick.pressure !== undefined && pick.pressure !== null && (!isText(pick.pressure) || !pick.pressure)) return bad("a pick's pressure is not an id.");
    if (!ROUTE_ROLES.includes(pick.role)) return bad("a pick of the route has a role nobody knows.");
    if (pick.note !== undefined && !isText(pick.note)) return bad("a pick's note is not text.");
    picks.push({ chapter: pick.chapter, spotlight: pick.spotlight, pressure: pick.pressure ?? null, role: pick.role, note: (pick.note ?? "").trim() });
  }
  return { ok: true, picks };
}

// One operation on a list field, as the contract's ListOp says: add names no id and has values, replace names an id and has
// values, remove names an id and has no values.
function operationProblem(op) {
  if (!isObject(op) || !onlyKeys(op, ["op", "id", "values"])) return "an operation is not an object of op, id and values.";
  if (!OP_KINDS.includes(op.op)) return "an operation is not an add, a replace or a remove.";
  const named = op.id !== undefined && op.id !== null;
  if (named && (!isText(op.id) || !op.id)) return "an operation names an id that is not text.";
  const hasValues = op.values !== undefined && op.values !== null;
  if (hasValues && !isObject(op.values)) return "an operation's values are not an object.";
  if (op.op === "add" && (named || !hasValues || !Object.keys(op.values).length)) return "an add names no id and needs values.";
  if (op.op === "replace" && (!named || !hasValues || !Object.keys(op.values).length)) return "A replace needs the id of an item and values.";
  if (op.op === "remove" && (!named || hasValues)) return "A remove needs the id of an item and no values.";
  return null;
}

const isScalar = (v) => v === null || ["string", "number", "boolean"].includes(typeof v);

// The chapter's reply: its text, what happened (and what changed) and the shifts, each a sparse copy of one card.
export function readGenerateReply(reply) {
  const checked = readReply(reply);
  if (!checked.ok) return checked;
  if (!onlyKeys(checked, ["ok", "chapter_text", "events", "shifts"])) return bad("the chapter has a field nobody knows.");
  if (!isText(checked.chapter_text) || !checked.chapter_text.trim()) return bad("the chapter text is empty.");
  const e = checked.events;
  if (!isObject(e) || !onlyKeys(e, ["happened", "changed"]) || !isText(e.happened) || !e.happened.trim()) return bad("the chapter's events are missing.");
  if (e.changed !== undefined && e.changed !== null && !isText(e.changed)) return bad("the chapter's events have text of the wrong kind.");
  if (!Array.isArray(checked.shifts)) return bad("the chapter's shifts are missing.");
  const shifts = [];
  for (const shift of checked.shifts) {
    if (!isObject(shift) || !onlyKeys(shift, ["card", "target", "patch"])) return bad("A shift is not a card, a target and a patch.");
    if (!CHAPTER_SHIFT_CARD_IDS.includes(shift.card)) return bad("A chapter's shift is for a card that a chapter cannot shift.");
    const target = shift.target ?? null;
    if (target !== null) return bad("A chapter's shift names no character.");
    if (!isObject(shift.patch) || !Object.keys(shift.patch).length) return bad("A shift's patch holds nothing.");
    for (const value of Object.values(shift.patch)) {
      if (Array.isArray(value)) {
        for (const op of value) { const why = operationProblem(op); if (why) return bad(why); }
      } else if (!isScalar(value)) return bad("A patch holds a value that is neither a scalar nor a list of operations.");
    }
    shifts.push({ card: shift.card, target, patch: shift.patch });
  }
  return { ok: true, chapter_text: checked.chapter_text, events: { happened: e.happened.trim(), changed: e.changed?.trim() || null }, shifts };
}

// ---- The code checks -------------------------------------------------------
// Each takes {rule, card, values, project} and returns where the rule is broken: [{field, item?, key?, tokens?}].

// Every item of the list fields a rule names, as {field, item (the object), fields (its field definitions)}.
// A rule that names a plain field (not a list) gets the card's own values.
function targets(card, rule, values) {
  const out = [];
  for (const key of rule.fields ?? []) {
    const field = card.fields.find((f) => f.key === key);
    if (!field) continue;
    if (field.repeat) for (const item of values[key] ?? []) out.push({ field: key, item, defs: field.item_fields ?? [], list: values[key] });
    else out.push({ field: key, item: null, defs: [field], list: null, own: values });
  }
  return out;
}

const place = (target, key) => (target.item ? { field: target.field, item: target.item.id, key } : { field: key, item: null, key: null });
const valueOf = (target, key) => (target.item ?? target.own)[key];
const asList = (value) => (Array.isArray(value) ? value : isFilled(value) ? [value] : []);

// {key: value | [values] | "filled"} holds for these values (the same meaning as visible_if).
function conditionHolds(cond, values) {
  return isVisible({ visible_if: cond }, values);
}

// A link must still point at something that exists. Which fields hold links is read from each field's `ref`.
CHECKS.ref_exists = ({ card, rule, values, project }) => {
  const hits = [];
  for (const target of targets(card, rule, values)) {
    for (const def of target.defs) {
      if (!def.ref || (rule.params?.skip ?? []).includes(def.key)) continue;
      const have = new Set(refOptions(project, def.ref).map((o) => o.value));
      if (asList(valueOf(target, def.key)).some((id) => !have.has(id))) hits.push(place(target, def.key));
    }
  }
  return hits;
};

CHECKS.fields_differ = ({ card, rule, values }) => {
  const [a, b] = rule.params.fields;
  const hits = [];
  for (const target of targets(card, rule, values)) {
    const x = valueOf(target, a);
    if (isFilled(x) && x === valueOf(target, b)) hits.push(place(target, b));
  }
  return hits;
};

// A holder must be a kind the held thing allows (the card's holding_pairs table).
CHECKS.holding_pairs_allowed = ({ card, rule, values, project }) => {
  const hits = [];
  for (const target of targets(card, rule, values)) {
    const thing = target.defs.find((d) => d.ref_filter_by == null && d.ref && d.key === "holdee");
    const holder = target.defs.find((d) => d.ref_filter_by);
    if (!thing || !holder) continue;
    const kind = sourceOfId(project, thing.ref, target.item[thing.key]);
    // The holder may be a kind the picker would not offer (a thing), so look it up across every kind of holdable thing too.
    const holderKind = sourceOfId(project, [...new Set([...holder.ref, ...Object.keys(card.holding_pairs ?? {})])], target.item[holder.key]);
    if (kind && holderKind && !(card.holding_pairs?.[kind] ?? []).includes(holderKind)) hits.push(place(target, holder.key));
  }
  return hits;
};

// A list is too short or too long. Items with nothing typed do not count, and neither does an item that holds every value of
// params.skip ({field: value}).
CHECKS.item_count = ({ card, rule, values }) => {
  const { min, max, skip } = rule.params;
  const skipped = (item) => Boolean(skip) && Object.entries(skip).every(([k, v]) => item?.[k] === v);
  const hits = [];
  for (const key of rule.fields ?? []) {
    const count = (values[key] ?? []).filter((item) => !isItemEmpty(item) && !skipped(item)).length;
    if ((min != null && count < min) || (max != null && count > max)) hits.push({ field: key });
  }
  return hits;
};

// The protagonist from Setup is on stage in every beat that has a cast. With no protagonist yet, nothing to check.
CHECKS.includes_value = ({ card, rule, values, project }) => {
  const [cardId, key] = rule.params.value_from.split(".");
  const wanted = project[cardId]?.[key];
  if (!isFilled(wanted)) return [];
  return targets(card, rule, values)
    .filter((t) => t.item && isFilled(t.item[rule.params.field]) && !asList(t.item[rule.params.field]).includes(wanted))
    .map((t) => place(t, rule.params.field));
};

// Both characters of the spotlight tie are on stage. An end that is a group is not a character and is ignored.
// A beat with no cast yet, or whose tie no longer exists (the link rule says so), is not checked.
CHECKS.tie_ends_in_cast = ({ card, rule, values, project }) => {
  const { field, cast } = rule.params;
  const ties = project.entanglements?.ties ?? [];
  const isCharacter = (id) => (project.characters ?? []).some((c) => c.id === id);
  return targets(card, rule, values)
    .filter((t) => {
      const tie = t.item && ties.find((x) => x.id === t.item[field]);
      const onStage = asList(t.item?.[cast]);
      if (!tie || !onStage.length) return false;
      return [tie.tie_from, tie.tie_to].filter(isFilled).some((id) => isCharacter(id) && !onStage.includes(id));
    })
    .map((t) => place(t, field));
};

// The person the rule's field names (the protagonist) is at one end of at least one tie. Advice only. With nobody chosen yet, nothing to check.
CHECKS.person_has_tie = ({ rule, values, project }) => {
  const key = rule.fields[0];
  const who = values[key];
  if (!isFilled(who)) return [];
  const ties = project.entanglements?.ties ?? [];
  return ties.some((t) => t.tie_from === who || t.tie_to === who) ? [] : [{ field: key }];
};

// Names of the characters and of the world's places, things and groups, to spot a card that names them when it should not.
function knownNames(project, sources, skipId) {
  return refOptions(project, sources, "")
    .filter((o) => o.label && o.label.length > 1 && o.value !== skipId)
    .map((o) => o.label);
}

function mentions(text, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (/[\u3040-\u30ff\u3400-\u9fff]/.test(name)) return text.toLowerCase().includes(name.toLowerCase());
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

// Which context names a rule looks for: character_names, world_names. A character's own name is not counted against it.
CHECKS.mentions_known_names = ({ card, rule, values, project }) => {
  const sources = [];
  if (rule.context?.includes("character_names")) sources.push("characters");
  if (rule.context?.includes("world_names")) sources.push("world.places", "world.objects", "world.powers");
  const names = knownNames(project, sources, card.many_per_project ? values.id : null);
  const hits = [];
  for (const target of targets(card, rule, values)) {
    for (const def of target.defs) {
      if (def.input !== "text" && def.input !== "textarea") continue;
      const text = valueOf(target, def.key);
      if (typeof text !== "string" || !text.trim()) continue;
      const found = names.filter((name) => mentions(text, name));
      if (found.length) hits.push({ ...place(target, def.key), tokens: { names: joinList([...new Set(found)]) } });
    }
  }
  return hits;
};

// Two lines are "too similar" when most of their meaningful words are shared. A rough measure, tuned by this one number.
export const SIMILARITY_LIMIT = 0.6;
// The little words that carry no meaning in the page's language ("the", "and"), read from the text bundle.
let stopSet = null;
function stopWords() {
  const text = msg("language.stopWords");
  if (stopSet?.text !== text) stopSet = { text, set: new Set(text.split(" ")) };
  return stopSet.set;
}

const HAN = /[\u3400-\u4dbf\u4e00-\u9fff]/;

// Chinese has no spaces, so a Han run is compared as character bigrams after the stop characters are removed.
function words(text) {
  const stop = stopWords();
  let lower = String(text).toLowerCase();
  if (!HAN.test(lower)) {
    return new Set((lower.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 2 && !stop.has(w)));
  }
  for (const w of stop) if (w && HAN.test(w)) lower = lower.split(w).join("");
  const set = new Set();
  for (const piece of lower.match(/[\u3400-\u4dbf\u4e00-\u9fff]+|[^\u3400-\u4dbf\u4e00-\u9fff]+/g) ?? []) {
    if (HAN.test(piece)) {
      for (let i = 0; i + 1 < piece.length; i++) set.add(piece.slice(i, i + 2));
    } else {
      for (const w of piece.match(/[\p{L}\p{N}]+/gu) ?? []) if (w.length > 2 && !stop.has(w)) set.add(w);
    }
  }
  return set;
}

export function similarity(a, b) {
  const x = words(a);
  const y = words(b);
  if (x.size < 3 || y.size < 3) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / Math.min(x.size, y.size);
}

// The aim (params.field) against the aims of earlier beats and against the "changed" lines of written chapters.
CHECKS.similar_to_earlier = ({ card, rule, values, project }) => {
  const key = rule.params?.field ?? "aim";
  const changed = (project.summary_events?.entries ?? []).filter((e) => isFilled(e.changed)).map((e) => ({ beat: e.beat, text: e.changed }));
  return targets(card, rule, values)
    .filter((t) => t.item && isFilled(t.item[key]))
    .filter((t) => {
      const earlier = t.list.filter((b) => b !== t.item && isFilled(b[key]) && Number(b.chapter) < Number(t.item.chapter)).map((b) => b[key]);
      const lines = changed.filter((c) => c.beat !== t.item.id).map((c) => c.text);
      return [...earlier, ...lines].some((text) => similarity(t.item[key], text) >= SIMILARITY_LIMIT);
    })
    .map((t) => place(t, key));
};

// The end of the story's reply: what it changed of each person, and who got no answer. A change is a new value for a field that is not
// fixed: text for a single-value field, the whole new list (items without ids) for a list field.
export function readFinishReply(schema, reply) {
  const checked = readReply(reply);
  if (!checked.ok) return checked;
  if (!onlyKeys(checked, ["ok", "characters", "failed"])) return bad("the characters reply has a field nobody knows.");
  const { characters, failed } = checked;
  if (!Array.isArray(characters) || !Array.isArray(failed) || !failed.every(isText)) return bad("the characters reply is missing its lists.");
  const fields = new Map(schema.cards.characters.fields.filter((f) => !f.fixed).map((f) => [f.key, f]));
  const fits = ([key, value]) => {
    const field = fields.get(key);
    if (!field) return false;
    if (!field.repeat) return isText(value);
    const parts = new Set(field.item_fields.map((f) => f.key));
    return Array.isArray(value) && value.every((item) => isObject(item) && Object.entries(item).every(([k, v]) => parts.has(k) && isText(v)));
  };
  const seen = new Set(failed);
  for (const person of characters) {
    if (!isObject(person) || !onlyKeys(person, ["id", "changes"]) || !isText(person.id) || seen.has(person.id)) return bad("a character is answered badly or twice.");
    seen.add(person.id);
    if (!isObject(person.changes) || !Object.keys(person.changes).length || !Object.entries(person.changes).every(fits)) return bad("a character's changes do not fit the card.");
  }
  return { ok: true, characters, failed };
}
