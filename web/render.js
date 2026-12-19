// Draws one card as a form. Only this file touches the DOM. The wording of the cards comes from the schema JSON, and the
// page's own labels from the text bundle (web/data/text.en.json), through STRINGS below.
import {
  FILLABLE, FILL_LIMITS, addItem, blockedValues, canAdd, chooseOneOf, fieldShown, filledFieldKeys, filledPaths, flagsUsed, groupedFields,
  fillSize, isFilled, isItemEmpty, itemTitle, limitInWords, lookupLabel, modelRules, oneOfChoice, pickerSources, problemCounts,
  problemPath, refOptions, removeItem, showsOptionalTag, shownProblems, validate, splitActs, joinActs,
} from "./logic.js";
import { section, fill, joinList } from "./text.js";
import { effectiveProject } from "./effective.js";
import { ask } from "./dialog.js";
import { stopwatch } from "./elapsed.js";
import { foldedItems, remember } from "./folds.js";

export const STRINGS = section("card");

// The words for a failed call: what happened, and that nothing was changed.
export function errorText(error) {
  const base = STRINGS.errors[error?.kind] ?? STRINGS.errors.server;
  return error?.detail && ["server", "bad_request"].includes(error.kind) ? fill(STRINGS.withDetail, { text: base, detail: error.detail }) : base;
}

const TEXT_INPUTS = new Set(["text", "textarea", "number"]);

// Input types the renderer can draw. The Node test checks that every field on a finished card passes.
export function isSupported(field) {
  if (field.repeat) return (field.item_fields || []).every(isSupported);
  return field.input === "select" || field.input === "select-multiple" || field.input === "checkbox" || TEXT_INPUTS.has(field.input);
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === false || value === undefined || value === null) continue;
    if (name === "class") node.className = value;
    else if (name === "text") node.textContent = value;
    else node.setAttribute(name, value === true ? "" : value);
  }
  for (const child of children) if (child) node.append(child);
  return node;
}

function examplesBlock(examples) {
  const box = el("div", { class: "examples" });
  for (const [kind, label] of [["good", STRINGS.good], ["avoid", STRINGS.avoid]]) {
    const lines = examples[kind];
    if (!lines || !lines.length) continue;
    const list = el("ul");
    for (const line of lines) list.append(el("li", { text: line }));
    box.append(el("div", { class: `examples-${kind}` }, el("strong", { text: label }), list));
  }
  return box;
}

function examplesDisclosure(examples) {
  return el("details", { class: "examples-disclosure" },
    el("summary", { text: STRINGS.examples }),
    examplesBlock(examples));
}

// "Why this matters" is a small ? beside the label. The words show on hover or focus (CSS) and Escape closes them.
let whyCount = 0;
function whyTip(why) {
  const id = `why-tip-${++whyCount}`;
  const button = el("button", { type: "button", class: "why-button", text: "?", "aria-label": STRINGS.why, "aria-describedby": id });
  button.addEventListener("keydown", (event) => { if (event.key === "Escape") button.blur(); });
  const tip = el("span", { class: "why-tip", id, role: "tooltip", text: why });
  const wrap = el("span", { class: "why" }, button, tip);
  // The tip is fixed to the window, not to the column it is in, so the column's edge cannot cut it off. It sits under the
  // button, goes above it when there is no room below, and slides sideways to stay inside the window.
  const place = () => {
    const at = button.getBoundingClientRect();
    const gap = 6, edge = 8;
    const left = Math.max(edge, Math.min(at.left, window.innerWidth - tip.offsetWidth - edge));
    const roomBelow = window.innerHeight - at.bottom - gap - edge;
    const top = tip.offsetHeight > roomBelow && at.top - gap - tip.offsetHeight >= edge ? at.top - gap - tip.offsetHeight : at.bottom + gap;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };
  let hovered = false;
  let focused = false;
  const sync = () => {
    const on = hovered || focused;
    wrap.classList.toggle("open", on);
    if (on) { place(); window.addEventListener("scroll", place, true); } else window.removeEventListener("scroll", place, true);
  };
  wrap.addEventListener("mouseenter", () => { hovered = true; sync(); });
  wrap.addEventListener("mouseleave", () => { hovered = false; sync(); });
  wrap.addEventListener("focusin", () => { focused = true; sync(); });
  wrap.addEventListener("focusout", () => { focused = false; sync(); });
  return wrap;
}

// ---- Problems ----------------------------------------------------------------

// The empty place under a field (or a list item, or a whole list) where its problems are written. It is found again
// by its path, the same one logic.js gives each problem. It stays hidden while there is nothing in it.
function problemBox(path, ctx) {
  const box = el("div", { class: "problems", "data-problems": path, "aria-live": "polite", hidden: true });
  ctx.boxes?.set(path, box);
  return box;
}

function problemLine(p) {
  const label = p.kind === "model" ? STRINGS.modelOpinion : p.severity === "block" ? STRINGS.blocks : STRINGS.warns;
  return el("div", { class: `problem problem-${p.severity === "block" ? "block" : "warn"}` },
    el("span", { class: "problem-kind", text: label }),
    el("span", { class: "problem-text", text: p.message }),
    p.fix ? el("span", { class: "problem-fix", text: p.fix }) : null);
}

// The value a problem is about, as text: its list item, or its field. A model opinion remembers this, so it can tell
// when the writer has changed that part since the model looked.
function snapshotOf(values, p) {
  if (p.item) return JSON.stringify((values[p.field] ?? []).find((i) => i.id === p.item) ?? null);
  return JSON.stringify(values[p.field] ?? null);
}

const countText = (one, many, n) => (n === 1 ? one : many.replace("{n}", String(n)));

// ---- Controls --------------------------------------------------------------

// Radio cards. `options` is [{value, label, description?}].
function radioCards(name, label, options, current, onPick) {
  const wrap = el("div", { class: "options", role: "radiogroup", "aria-label": label });
  const inputs = [];
  for (const option of options) {
    const input = el("input", { type: "radio", name, value: option.value });
    input.addEventListener("change", () => onPick(option.value));
    wrap.append(el("label", { class: "option" }, input,
      el("span", { class: "option-label", text: option.label }),
      option.description ? el("span", { class: "option-description", text: option.description }) : null));
    inputs.push([input, option.value]);
  }
  for (const [input, value] of inputs) {
    input.checked = current === value;
    input.dataset.initialChecked = String(input.checked);
  }
  return wrap;
}

// A value only the system sets (a chapter number, a fingerprint): shown, not edited. A code-filled box that is also
// a picker (the spotlight) stays editable, because the writer may change what the system chose.
function isCodeFilled(field) {
  return field.filled_by === "code" && !field.ref && !field.options;
}

// The route's note on a beat is set by code but the writer may edit it. It shows only while it has text, so a beat the route did not
// make looks as it always did.
function isRouteNote(field, ctx) {
  return field.key === "note" && field.input === "textarea" && field.filled_by === "code" && ctx.card?.id === "outline";
}

function checkControl(field, values, scope, ctx) {
  const box = el("input", { type: "checkbox", disabled: isCodeFilled(field) });
  box.checked = Boolean(values[field.key]);
  box.addEventListener("change", () => { values[field.key] = box.checked; ctx.changed(); });
  scope.live.push(() => { box.checked = Boolean(values[field.key]); });
  return el("label", { class: "check" }, box, el("span", { text: field.label }));
}

let typing = false;       // true while a keystroke is being recorded; nothing is checked then

function textControl(field, value, onInput) {
  const isArea = field.input === "textarea";
  const control = el(isArea ? "textarea" : "input", {
    class: "text-control",
    placeholder: field.placeholder,
    rows: isArea ? 3 : false,
    type: isArea ? false : field.input === "number" ? "number" : "text",
    step: field.input === "number" ? "1" : false,
    min: field.min ?? false,
    max: field.max ?? false,
    "aria-label": field.label,
    readonly: isCodeFilled(field),
  });
  control.value = value ?? "";
  control.addEventListener("input", () => {
    // Typing records the value but checks nothing: code checks run when the writer leaves the field.
    typing = true;
    try {
      onInput(field.input === "number" ? (control.value === "" ? null : Number(control.value)) : control.value);
    } finally {
      typing = false;
    }
  });
  return control;
}

// The Outline beat's plan is one stored text ("Act 1: ... Act 4: ..."); the form shows it as four boxes, one per act, and writes the
// text back in the same shape (splitActs and joinActs, in logic.js). The box titles are the page's words; the stored labels stay "Act 1" to "Act 4".
const isPlanField = (field, ctx) => ctx.card?.id === "outline" && field.key === "plan" && field.input === "textarea";

function actsControl(field, values, onInput, scope) {
  const wrap = el("div", { class: "acts" });
  const boxes = splitActs(values[field.key]).map((text, i) => {
    const label = fill(STRINGS.actLabel, { n: i + 1 });
    const box = el("textarea", { class: "text-control", rows: 3, placeholder: i === 0 ? field.placeholder : false, "aria-label": `${field.label}: ${label}` });
    box.value = text;
    wrap.append(el("label", { class: "act" }, el("span", { class: "act-label", text: label }), box));
    return box;
  });
  const stored = () => joinActs(boxes.map((box) => box.value));
  for (const box of boxes) {
    box.addEventListener("input", () => {
      typing = true;     // like any box: typing records the value and checks nothing
      try { onInput(stored()); } finally { typing = false; }
    });
  }
  // A plan changed elsewhere (planned again, undone, an either-or switch) shows in the boxes; what the boxes themselves wrote is left alone.
  scope.live.push(() => {
    const now = values[field.key] ?? "";
    if (stored() === now) return;
    splitActs(now).forEach((text, i) => { if (boxes[i].value !== text) boxes[i].value = text; });
  });
  return wrap;
}

function groupLabel(source, ctx) {
  if (source === "characters") return STRINGS.characters;
  const [cardId, key] = source.split(".");
  return ctx.schema?.cards?.[cardId]?.fields?.find((f) => f.key === key)?.label ?? source;
}

// Options for a link field, in the order of its sources, with a heading per source when there are several.
export function pickerOptions(field, values, scope, ctx) {
  const sources = pickerSources(field, values, scope.fields, ctx.project, ctx.card);
  const chosen = values[field.key];
  const keep = Array.isArray(chosen) ? chosen : isFilled(chosen) ? [chosen] : [];
  // A spotlight tie shows the edge it had going into the beat's own chapter, not the base one.
  const chapter = values.chapter;
  const project = field.key === "spotlight" && typeof chapter === "number" && Number.isFinite(chapter) ? effectiveProject(ctx.project, chapter) : ctx.project;
  return { sources, entries: refOptions(project, sources, STRINGS.unnamed, { where: field.ref_where, keep, spotlightOnly: field.key === "spotlight" }) };
}

// A dropdown over entries of other cards. Rebuilds itself when a sibling changes.
function pickerControl(field, values, path, ctx, scope) {
  const wrap = el("div", { class: "picker" });
  const select = el("select", { class: "text-control", "aria-label": field.label });
  const none = el("p", { class: "empty", text: field.no_options });
  const note = el("p", { class: "note" });
  const filtered = field.ref_filter_by && field.filtered_note ? el("p", { class: "note", text: field.filtered_note }) : null;
  select.addEventListener("change", () => { values[field.key] = select.value; ctx.changed(); });

  function refresh() {
    const { sources, entries } = pickerOptions(field, values, scope, ctx);
    const blocked = new Set(blockedValues(ctx.card, scope.owner, field, values));
    // A holder that stopped being allowed after the thing changed is cleared, so the box never holds a wrong value.
    if (field.ref_filter_by && isFilled(values[field.key]) && !entries.some((e) => e.value === values[field.key])) {
      values[field.key] = "";
    }
    select.replaceChildren(el("option", { value: "", disabled: field.required !== false, text: field.placeholder || "" }));
    const bySource = new Map();
    for (const entry of entries) {
      if (!bySource.has(entry.source)) bySource.set(entry.source, []);
      bySource.get(entry.source).push(entry);
    }
    for (const [source, group] of bySource) {
      const parent = sources.length > 1 ? el("optgroup", { label: groupLabel(source, ctx) }) : select;
      for (const entry of group) {
        parent.append(el("option", { value: entry.value, text: entry.label, disabled: blocked.has(entry.value) }));
      }
      if (parent !== select) select.append(parent);
    }
    const current = values[field.key];
    if (isFilled(current) && !entries.some((e) => e.value === current)) {
      select.append(el("option", { value: current, text: STRINGS.missing, disabled: true }));
    }
    select.value = isFilled(current) ? current : "";
    select.hidden = entries.length === 0;
    none.hidden = entries.length > 0;
    const anyBlocked = entries.some((e) => blocked.has(e.value));
    // The reason for a greyed-out choice is only worth showing while the writer is looking at the picker.
    note.textContent = anyBlocked && field.disabled_reason ? field.disabled_reason : "";
    note.hidden = !note.textContent || document.activeElement !== select;
  }
  select.addEventListener("focus", () => { note.hidden = !note.textContent; });
  select.addEventListener("blur", () => { note.hidden = true; });
  scope.live.push(refresh);
  wrap.append(select, none, note);
  if (filtered) wrap.append(filtered);
  return wrap;
}

// Checkboxes over entries of other cards, for fields that take several. max_selected limits how many.
function multiPickerControl(field, values, path, ctx, scope) {
  const wrap = el("div", { class: "picker" });
  const hint = field.placeholder ? el("p", { class: "note", text: field.placeholder }) : null;
  const list = el("div", { class: "checks" });
  const none = el("p", { class: "empty", text: field.no_options });
  if (!Array.isArray(values[field.key])) values[field.key] = [];

  function refresh() {
    const { sources, entries } = pickerOptions(field, values, scope, ctx);
    const chosen = values[field.key];
    const full = field.max_selected && chosen.length >= field.max_selected;
    list.replaceChildren();
    const bySource = new Map();
    for (const entry of entries) {
      if (!bySource.has(entry.source)) bySource.set(entry.source, []);
      bySource.get(entry.source).push(entry);
    }
    for (const [source, group] of bySource) {
      if (sources.length > 1) list.append(el("div", { class: "check-group", text: groupLabel(source, ctx) }));
      for (const entry of group) {
        const box = el("input", { type: "checkbox", value: entry.value });
        box.checked = chosen.includes(entry.value);
        box.disabled = !box.checked && Boolean(full);
        box.addEventListener("change", () => {
          const next = chosen.filter((id) => id !== entry.value);
          if (box.checked) next.push(entry.value);
          values[field.key] = next;
          ctx.changed();
        });
        list.append(el("label", { class: "check" }, box, el("span", { text: entry.label })));
      }
    }
    list.hidden = entries.length === 0;
    none.hidden = entries.length > 0;
    if (hint) hint.hidden = entries.length === 0;
  }
  scope.live.push(refresh);
  wrap.append(...[hint, list, none].filter(Boolean));
  return wrap;
}

// The either-or switch for a pair like "Pushed by: Someone / A circumstance". Shown before the first field of the pair.
function toggleBlock(group, index, values, path, ctx, scope) {
  const memory = scope.memory;
  const options = group.fields.map((key) => ({ value: key, label: group.options[key] ?? key }));
  const block = el("div", { class: "field toggle" },
    el("div", { class: "field-heading" }, el("span", { class: "field-label", text: group.label })));
  block.append(radioCards(`${path}.oneof${index}`, group.label, options, oneOfChoice(group, index, values, memory), (key) => {
    chooseOneOf(group, index, values, memory, key);
    ctx.changed();
  }));
  return block;
}

// ---- Fields ----------------------------------------------------------------

// One field of one object (a card, or one item in a list). `values` is that object; it is changed in place.
function fieldBlock(field, values, path, ctx, scope) {
  const routeNote = isRouteNote(field, ctx);
  if (routeNote) field = { ...field, filled_by: "planner" };          // editable like the plan text; only its visibility follows the value
  const block = el("div", { class: isCodeFilled(field) ? "field field-system" : "field", "data-path": path });
  // A plain value only the system sets (a chapter number, a fingerprint) has nothing for the writer to read or edit.
  // The "may no longer fit" flag is a checkbox and stays: it shows when it is on.
  if (isCodeFilled(field) && field.input !== "checkbox") { block.hidden = true; return block; }
  const parentGuidance = ctx.parentGuidance && ctx.card?.id !== "outline";
  const heading = el("div", { class: "field-heading" }, el("span", { class: "field-label", text: field.label }));
  if (showsOptionalTag(scope.owner, field)) heading.append(el("span", { class: "tag", text: STRINGS.optional }));
  if (field.changes) heading.append(el("span", { class: "tag tag-live", text: STRINGS.tagLive, title: STRINGS.tagLiveHelp }));
  if (field.fixed) heading.append(el("span", { class: "tag tag-fixed", text: STRINGS.tagFixed, title: STRINGS.tagFixedHelp }));
  // A field the model just wrote stays marked until the writer edits it, anywhere inside it.
  if (ctx.drafts && path === field.key) {
    let tag = ctx.drafts.has(field.key) ? el("span", { class: "tag tag-draft", text: STRINGS.tagDraft, title: STRINGS.tagDraftHelp }) : null;
    if (tag) heading.append(tag);
    const inherited = ctx.changed;
    ctx = { ...ctx, changed: () => { tag?.remove(); tag = null; ctx.drafts.delete(field.key); inherited(); } };
  }
  block.append(heading);
  if (field.help && !parentGuidance) block.append(el("p", { class: "help", text: field.help }));

  if (field.repeat) {
    block.append(listControl(field, values, path, ctx), problemBox(path, ctx));
    if (field.why) heading.append(whyTip(field.why));
    return block;
  }
  if (!isSupported(field)) {
    block.append(el("p", { class: "unsupported", text: STRINGS.unsupported }));
    return block;
  }

  const onInput = (next) => { values[field.key] = next; ctx.changed(); };
  if (routeNote) {
    const sync = () => { block.hidden = !isFilled(values[field.key]) && !block.contains(document.activeElement); };
    scope.live.push(sync);
    sync();
  }
  if (field.input === "select" && field.ref) block.append(pickerControl(field, values, path, ctx, scope));
  else if (field.input === "select-multiple") block.append(multiPickerControl(field, values, path, ctx, scope));
  else if (field.input === "checkbox") {
    heading.hidden = true;
    block.append(checkControl(field, values, scope, ctx));
    // A flag the system sets is only worth showing when it is on.
    if (isCodeFilled(field)) scope.live.push(() => { if (!values[field.key]) block.hidden = true; });
  } else if (field.input === "select") {
    let sync = () => {};
    const cards = radioCards(path, field.label, field.options || [], values[field.key], (next) => { onInput(next); sync(); });
    block.append(cards);
    if (field.required === false) {
      const clear = el("button", { type: "button", class: "clear", text: STRINGS.clear });
      sync = () => { clear.hidden = !isFilled(values[field.key]); };
      clear.addEventListener("click", () => {
        for (const input of cards.querySelectorAll("input")) input.checked = false;
        onInput("");
        sync();
      });
      sync();
      block.append(clear);
    }
  }
  else if (isPlanField(field, ctx)) block.append(actsControl(field, values, onInput, scope));
  else {
    const control = textControl(field, values[field.key], onInput);
    // A value cleared elsewhere (an either-or switch) must show as cleared if the box comes back.
    scope.live.push(() => { const v = values[field.key] ?? ""; if (control.value !== String(v)) control.value = v; });
    block.append(control);
  }
  block.append(problemBox(path, ctx));
  if (field.examples && !parentGuidance) block.append(examplesBlock(field.examples));
  if (field.why) heading.append(whyTip(field.why));
  return block;
}

// Draws the fields of one object into `body`. Conditional fields, either-or fields and pickers that depend on
// a sibling are brought up to date after every change in this object.
function fieldsInto(body, fields, values, prefix, ctx, owner) {
  const scope = { fields, owner, live: [], memory: memoryFor(values) };
  const blocks = new Map();
  const refresh = () => {
    for (const field of fields) {
      const block = blocks.get(field.key);
      if (block) block.hidden = !fieldShown(owner, field, values, scope.memory);
    }
    for (const fn of scope.live) fn();
  };
  const inner = {
    ...ctx,
    changed: () => { refresh(); ctx.changed(); },
  };
  const groups = owner?.one_of ?? [];
  for (const field of fields) {
    const index = groups.findIndex((g) => g.fields[0] === field.key);
    if (index >= 0) body.append(toggleBlock(groups[index], index, values, prefix + "oneof", inner, scope));
    const block = fieldBlock(field, values, prefix + field.key, inner, scope);
    blocks.set(field.key, block);
    body.append(block);
  }
  refresh();
}

const memories = new WeakMap();
function memoryFor(values) {
  if (!memories.has(values)) memories.set(values, {});
  return memories.get(values);
}

// ---- Lists -----------------------------------------------------------------

// Only the Outline's beats are deleted last-first and folded; `folded` remembers which beats the writer has folded, per list.
const isBeats = (field, ctx) => field.key === "beats" && ctx.card?.id === "outline";

function itemRow(field, item, list, ctx, redraw) {
  const compact = field.item_fields.length === 1;
  const itemPath = `${field.key}.${item.id}`;
  const row = el("div", { class: compact ? "item item-compact" : "item", "data-id": item.id, "data-path": itemPath });
  const remove = el("button", { type: "button", class: "remove", text: "×", "aria-label": STRINGS.remove, title: STRINGS.remove });
  remove.addEventListener("click", async () => {
    if (!isItemEmpty(item) && field.delete_confirm && !(await ask(field.delete_confirm))) return;
    removeItem(list, item.id);
    redraw();
    ctx.changed();
  });
  const beats = isBeats(field, ctx);
  if (beats && list[list.length - 1]?.id !== item.id) {
    remove.disabled = true;   // makeReadOnly only ever switches controls off, so it cannot turn this one on
    remove.title = STRINGS.removeLastOnly;
  }

  if (compact) {
    const inner = { ...field.item_fields[0], examples: undefined, help: undefined };
    const control = textControl(inner, item[inner.key], (next) => { item[inner.key] = next; ctx.changed(); });
    control.setAttribute("data-path", `${itemPath}.${inner.key}`);   // so leaving the box counts as visiting that field
    row.append(control, remove);
    return row;
  }

  const title = el("span", { class: "item-title" });
  const setTitle = () => { title.textContent = itemTitle(field, item, ctx.lookup) || STRINGS.newItem; };
  setTitle();
  const head = el("div", { class: "item-head" }, title, remove);
  const body = el("div", { class: "item-body" });
  {
    const foldKey = `${ctx.card?.id ?? ""}:${field.key}:${item.id}`;
    const toggle = el("button", { type: "button", class: "fold" });
    const show = () => {
      const shut = foldedItems.has(foldKey);
      body.hidden = shut;
      row.classList.toggle("folded", shut);
      toggle.textContent = shut ? "▸" : "▾";
      toggle.setAttribute("aria-expanded", String(!shut));
      toggle.title = toggle.ariaLabel = shut ? STRINGS.expand : STRINGS.collapse;
    };
    toggle.addEventListener("click", () => { if (foldedItems.has(foldKey)) foldedItems.delete(foldKey); else foldedItems.add(foldKey); show(); });
    show();
    head.prepend(toggle);
  }
  row.append(head, problemBox(itemPath, ctx));
  row.append(body);
  fieldsInto(body, field.item_fields, item, `${field.key}.${item.id}.`, {
    ...ctx, list, parentGuidance: ctx.card?.id !== "outline",
    changed: () => { setTitle(); for (const fn of ctx.siblings ?? []) fn(); ctx.changed(); },
  }, field);
  return row;
}

function listControl(field, values, path, ctx) {
  const list = values[field.key];
  const wrap = el("div", { class: "list" });
  const guidance = el("div", { class: "list-guidance" });
  const rows = el("div", { class: "items" });
  const empty = el("p", { class: "empty", text: field.empty });
  const add = el("button", { type: "button", class: "add", text: field.add });
  const limit = el("p", { class: "limit" });

  const siblings = new Set();
  const rowCtx = { ...ctx, siblings };
  function redraw() {
    siblings.clear();
    rows.replaceChildren(...list.map((item) => itemRow(field, item, list, rowCtx, redraw)));
    for (const fn of siblings) fn();
    empty.hidden = list.length > 0;
    const full = !canAdd(field, list);
    add.disabled = full;
    limit.hidden = !full;
    limit.textContent = full && ctx.common?.too_many
      ? ctx.common.too_many.message.replace("{label}", field.label).replace("{max}", String(field.max_items))
      : "";
  }
  add.addEventListener("click", () => { if (addItem(field, list)) { redraw(); ctx.changed(); } });

  if (ctx.card?.id !== "outline") {
    for (const itemField of field.item_fields) {
      if (!itemField.help && !itemField.examples) continue;
      const itemGuidance = el("div", { class: "list-guidance-field" },
        el("strong", { class: "field-label", text: itemField.label }),
        itemField.help ? el("p", { class: "help", text: itemField.help }) : null,
        itemField.examples ? examplesDisclosure(itemField.examples) : null);
      guidance.append(itemGuidance);
    }
  }
  wrap.append(...(ctx.card?.id === "outline" ? [rows] : [guidance, rows]), empty, add, limit);
  redraw();
  return wrap;
}

// The notes and Fill button on a card the model can fill. All the work is the page's (ctx.onFill); this only draws it.
function fillPanel(card, values, ctx) {
  const where = `${card.id}:${values.id ?? ""}:fill`;
  if (!FILLABLE.includes(card.id) || !ctx.onFill) return null;
  // Each text shows how much of its limit it uses; the button waits while either text is over (nothing is cut off while the writer types).
  let sync = () => {};
  const meters = [];
  const area = (label, placeholder, rows, get, set, limit, used = () => true) => {
    const box = el("textarea", { class: "text-control", rows, placeholder, "aria-label": label });
    box.value = get() ?? "";
    const { words, chars } = limitInWords(limit);
    const size = el("p", { class: "fill-size" });
    const update = () => {
      const { pct, over } = fillSize(box.value, limit);
      size.textContent = fill(over ? STRINGS.fillSizeOver : STRINGS.fillSize, { pct: over ? pct - 100 : pct, words: words.toLocaleString("en"), chars: chars.toLocaleString("en") });
      size.classList.toggle("over", over);
      return over && used();   // a text left unticked for this card is not sent, so its size cannot stop the fill
    };
    meters.push(update);
    update();
    box.addEventListener("input", () => { set(box.value); sync(); });
    box.setAttribute("aria-label", label);
    return el("div", { class: "fill-field" }, box, size);
  };
  // A tick for whether the model may use this text when it fills this card. Both are ticked unless the writer says otherwise.
  const useBox = (which, label) => {
    const box = el("input", { type: "checkbox" });
    box.checked = ctx.fillUse.get(which);
    box.addEventListener("change", () => { ctx.fillUse.set(which, box.checked); sync(); });
    return el("label", { class: "fill-use" }, box, el("span", { text: label }));
  };
  // Each text sits in a fold of its own, open to start with.
  const section = (title, body) => {
    const made = el("details", { class: "fill-section" }, el("summary", {}, el("span", { class: "field-label", text: title })), body);
    remember(made, `${where}:${title}`, true);
    return made;
  };
  const button = el("button", { type: "button", class: "fill-button", text: STRINGS.fillButton, "data-calls": true });
  const timer = stopwatch();
  button.addEventListener("click", async () => {
    button.disabled = true;
    button.textContent = STRINGS.fillWorking;
    timer.start();
    try { await ctx.onFill(); } finally { timer.stop(); button.textContent = STRINGS.fillButton; sync(); }
  });
  sync = () => { button.disabled = meters.map((update) => update()).some(Boolean); };
  sync();
  const backend = ctx.backendWhere?.() ?? "";
  const panel = el("details", { class: "fill-panel" },
    el("summary", {}, el("span", { class: "group-label", text: STRINGS.fillTitle })),
    el("div", { class: "fill-body" },
      el("p", { class: "help", text: STRINGS.fillHelp }),
      section(STRINGS.exampleLabel, el("div", {}, useBox("example", STRINGS.useExample), area(STRINGS.exampleLabel, STRINGS.examplePlaceholder, 6, ctx.example.get, ctx.example.set, FILL_LIMITS.chapter, () => ctx.fillUse.get("example")))),
      section(card.many_per_project ? STRINGS.noteLabelPerson : STRINGS.noteLabel, el("div", {}, useBox("note", card.many_per_project ? STRINGS.useNotePerson : STRINGS.useNote), area(card.many_per_project ? STRINGS.noteLabelPerson : STRINGS.noteLabel, STRINGS.notePlaceholder, 4, ctx.notes.get, ctx.notes.set, FILL_LIMITS.note, () => ctx.fillUse.get("note")))),
      el("div", { class: "fill-actions" }, button, timer.node),
      el("p", { class: "note", text: STRINGS.fillSends.replace("{where}", backend) })));
  remember(panel, where, filledFieldKeys(card, values).length === 0);
  return panel;
}

// `values` is the one object the card edits (a card held once, or one character). It is changed in place.
// ctx: { project, schema, card, common, changed, review?, judge?, onFill?, notes?, example?, drafts?, backendWhere? }
//   review      {touched: Set of paths, validated: boolean, model: [...]}. The page keeps one per card, so coming back
//               to a card still shows what was found. Without one, the card starts fresh.
//   judge       called when the writer presses Validate; returns {done, stop} like the client's calls. The model's
//               answer is kept in review.model and shown under the fields it is about.
//   onFill      called when the writer presses the Fill button. The page does the rest (see app.js).
//   notes, example  {get(), set(text)}: the writer's note for this card, and the example chapter shared by all.
//   fillUse     {get(which), set(which, on)}: whether the model may use the example chapter ("example") and this card's note ("note") to fill this card.
//   drafts      Set of field keys the model just wrote; each is tagged until edited.
//   backendWhere  words for where a model call goes, shown under the Fill button.
//   reviewChanged  called whenever what the card shows may have changed (an edit, leaving a field, Validate), so
//               the page can bring the tabs up to date.
// Problems never stop editing: nothing here disables a control.
// Makes a drawn card read-only: every control is switched off and a line at the top says why. Validate stays on, since
// it changes nothing in the card. Called after renderCard for a card that is locked.
export function makeReadOnly(root, banner) {
  root.classList.add("locked");
  root.prepend(el("p", { class: "locked-banner", role: "note", text: banner }));
  const checkedRadios = [...root.querySelectorAll('input[type="radio"]:checked')]
    .map((input) => [input.name, input.value]);
  for (const control of root.querySelectorAll("input, select, textarea, button")) {
    if (!control.classList.contains("validate") && !control.classList.contains("fold")) control.disabled = true;   // folding changes nothing, so a locked card still folds
  }
  for (const [name, value] of checkedRadios) {
    const input = [...root.querySelectorAll('input[type="radio"]')]
      .find((candidate) => candidate.name === name && candidate.value === value);
    if (input) input.checked = true;
  }
}

export function restoreRadioSelections(root) {
  for (const input of root.querySelectorAll('input[type="radio"][data-initial-checked="true"]')) input.checked = true;
}

// A small status badge in a list item's head, with the explanation behind a ? tooltip (stated once per item, not as a paragraph).
function stateBadge(row, kind, label, note) {
  const head = row.querySelector(":scope > .item-head");
  if (!head) return;
  const badge = el("span", { class: `tag tag-${kind}`, text: label });
  head.insertBefore(badge, head.querySelector(".remove"));
  head.insertBefore(whyTip(note), head.querySelector(".remove"));
}

// Freezes the list items with the given ids (a written chapter's beat): their controls are switched off and a badge says why.
export function freezeItems(root, ids, note, label) {
  for (const row of root.querySelectorAll(".item[data-id]")) {
    if (!ids.has(row.dataset.id)) continue;
    row.classList.add("frozen");
    stateBadge(row, "written", label, note);
    for (const control of row.querySelectorAll("input, select, textarea, button")) if (!control.classList.contains("fold") && !control.classList.contains("why-button")) control.disabled = true;
  }
}

// Marks the list items with the given ids (a beat that may no longer fit): each is outlined and badged in its head.
export function flagItems(root, ids, note, label) {
  for (const row of root.querySelectorAll(".item[data-id]")) {
    if (!ids.has(row.dataset.id)) continue;
    row.classList.add("flagged");
    stateBadge(row, "stale", label, note);
  }
}

export function renderCard(root, card, values, ctx) {
  root.replaceChildren();
  const project = ctx.project ?? {};
  const review = ctx.review ?? { touched: new Set(), validated: false };
  // Whatever is already written counts as visited, so a saved project shows its problems at once.
  for (const path of filledPaths(card, values)) review.touched.add(path);

  const boxes = new Map();          // path -> the place under that field where its problems are written
  const groupViews = new Map();     // group id -> {details, badge}
  const groupOf = (p) => card.fields.find((f) => f.key === p.field)?.group;
  const count = el("p", { class: "problem-count", role: "status", hidden: true });
  const status = el("p", { class: "note validate-status", role: "status" });
  let warned = false;

  // The box a problem is written into: its own field, else its list item, else its list. A field that is hidden
  // (the other half of an either-or) hands its problem to the item, so a problem is never left unseen.
  function boxFor(p) {
    for (const path of [problemPath(p), p.item ? `${p.field}.${p.item}` : null, p.item ? p.field : null]) {
      const box = path && boxes.get(path);
      if (box && box.isConnected && !box.parentElement.closest("[hidden]")) return box;
    }
    return null;
  }

  // Writes every problem that may be shown into its place, and updates the counts. Returns [{p, box}].
  function update() {
    const { problems, unchecked } = validate(card, values, project, ctx.common);
    if (unchecked.length && !warned) { warned = true; console.warn("Rules this page cannot run yet:", unchecked); }
    for (const box of boxes.values()) if (!box.hidden) { box.replaceChildren(); box.hidden = true; }
    const placed = [];
    // The model's opinions stay while the thing they were about is as it was, and go once the writer edits it.
    const opinions = (review.model ?? []).filter((m) => snapshotOf(values, m) === m.at);
    for (const p of [...shownProblems(card, problems, review), ...opinions]) {
      const box = boxFor(p);
      if (!box) continue;
      box.append(problemLine(p));
      box.hidden = false;
      placed.push({ p, box });
    }
    const { block, warn } = problemCounts(placed.map((x) => x.p));
    const parts = [];
    if (block) parts.push(countText(STRINGS.blockOne, STRINGS.blockMany, block));
    if (warn) parts.push(countText(STRINGS.warnOne, STRINGS.warnMany, warn));
    count.textContent = parts.length ? joinList(parts, "dotted") : review.validated ? STRINGS.clean : "";
    count.hidden = !count.textContent;
    count.className = `problem-count${block ? " has-block" : warn ? " has-warn" : ""}`;
    for (const [id, view] of groupViews) {
      const mine = placed.filter((x) => groupOf(x.p) === id).map((x) => x.p);
      view.badge.textContent = mine.length ? STRINGS.groupCount.replace("{n}", String(mine.length)) : "";
      view.badge.hidden = mine.length === 0;
      view.badge.className = `group-count ${mine.some((p) => p.severity === "block") ? "has-block" : "has-warn"}`;
    }
    ctx.reviewChanged?.();
    return placed;
  }

  const inner = {
    ...ctx,
    card,
    project,
    boxes,
    changed: () => { ctx.changed?.(); if (!typing) update(); },
    lookup: (itemField, value) => lookupLabel(project, itemField, value, STRINGS.unnamed),
  };

  // One line saying what the "changes" and "never changes" tags mean, only on a card that has them.
  const used = flagsUsed(card);
  const noteText = joinList([
    used.changes ? STRINGS.noteLive.replace("{tag}", STRINGS.tagLive) : "",
    used.fixed ? STRINGS.noteFixed.replace("{tag}", STRINGS.tagFixed) : "",
  ].filter(Boolean), "sentence");

  const section = el("section", { class: "card", "data-card": card.id },
    el("div", { class: "card-heading" }, el("div", { class: "card-title-row" }, el("h2", { text: card.label }))),
    el("p", { class: "summary", text: card.summary }),
    noteText ? el("p", { class: "flag-note", text: noteText }) : null,
    fillPanel(card, values, inner),
    count);

  for (const { group, fields } of groupedFields(card)) {
    const body = el("div", { class: "group-body" });
    fieldsInto(body, fields, values, "", inner, null);
    if (!group) { section.append(body); continue; }
    const badge = el("span", { class: "group-count", hidden: true });
    const details = el("details", { class: "group" },
      el("summary", {}, el("span", { class: "group-label", text: group.label }),
        group.help ? el("span", { class: "group-help", text: group.help }) : null, badge),
      body);
    remember(details, `${card.id}:${values.id ?? ""}:group:${group.id}`, !group.collapsed);
    groupViews.set(group.id, { details, badge });
    section.append(details);
  }

  // Validate: show everything the page can check at once, then ask the model about its own rules. The model is only
  // asked here, on the button, never while the writer types or leaves a field.
  const validateButton = el("button", { type: "button", class: "validate", text: STRINGS.validate, "data-calls": true });
  validateButton.addEventListener("click", async () => {
    review.validated = true;
    const placed = update();
    for (const [id, view] of groupViews) if (placed.some((x) => groupOf(x.p) === id)) view.details.open = true;
    placed[0]?.box.scrollIntoView({ block: "center", behavior: "smooth" });
    status.textContent = "";
    if (!ctx.judge || !modelRules(card).length) return;
    status.textContent = STRINGS.modelChecking;
    validateButton.disabled = true;
    let result;
    try { result = await ctx.judge().done; } finally { validateButton.disabled = false; }
    if (!result.ok) { status.textContent = errorText(result.error); return; }
    review.model = result.problems.map((p) => ({ ...p, at: snapshotOf(values, p) }));
    const seen = update().filter((x) => x.p.kind === "model").length;
    status.textContent = joinList([
      seen ? countText(STRINGS.modelOne, STRINGS.modelMany, seen) : STRINGS.modelNone,
      result.missing.length ? STRINGS.modelUnanswered.replace("{n}", String(result.missing.length)) : "",
    ].filter(Boolean), "sentence");
  });
  section.querySelector(".card-heading").append(el("div", { class: "validate-bar" }, validateButton, status));

  // A problem appears when the writer leaves a field. Leaving a box can shift the page under the mouse, so while a
  // pointer is still down the update waits for it to be released, or the click that caused the move could miss.
  let pointerDown = false;
  let deferred = false;
  section.addEventListener("pointerdown", () => {
    pointerDown = true;
    document.addEventListener("pointerup", () => {
      pointerDown = false;
      if (deferred) { deferred = false; setTimeout(update, 0); }
    }, { once: true, capture: true });
  }, true);
  section.addEventListener("focusout", (event) => {
    for (let node = event.target.closest?.("[data-path]"); node; node = node.parentElement?.closest("[data-path]")) {
      review.touched.add(node.dataset.path);
    }
    // Leaving a field always rechecks, so a problem shown earlier clears once the writer has fixed it and moved on.
    if (pointerDown) deferred = true;
    else update();
  });

  root.append(section);
  update();
}
