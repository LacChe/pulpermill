// The route: one call that picks, for every chapter that is not planned yet, the tie it is about, the rule or object it puts to work and its
// role in the story's arc, and the page that applies it. The picks become skeleton beats (spotlight, pressure, cast, role and note set, no plan
// text), which the writer may edit in the Outline card before anything is planned; plan.js then plans each one on its pair, and its prompt shows
// where the story is going. No DOM, so Node can test it.
//
// The route replaces only beats that have no plan text and no written chapter. A planned beat is left alone and the route is not told about it.

import { envelope, isFilled } from "./logic.js";
import { effectiveProject } from "./effective.js";
import { storyStarted, cardLocked } from "./gate.js";
import { watch } from "./undo.js";
import {
  chapterInfo, beatForChapter, newBeat, placeBeat, withSpotlight, spotlightTies, pressureElements, pressureOptions, scene, earlierBeats, eventsInWords,
} from "./plan.js";

export const ROUTE_ROLES = ["setup", "escalate", "turn", "payoff", "climax"];
export const NOTE_MAX = 300;               // the contract's cut: a longer note is cut on landing

const copyOf = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const beatsOf = (project) => project.outline?.beats ?? [];

// ---- Where the route starts --------------------------------------------------------

// The first chapter the route may pick for: the first chapter, from the next one to write on, whose beat has no plan text (or has no beat).
// Null when every chapter that is left is planned.
export function firstToRoute(project) {
  const info = chapterInfo(project);
  for (let n = info.next; info.count && n <= info.count; n++) if (!beatForChapter(project, n)?.plan) return n;
  return null;
}

// {ok, chapter} or {ok: false, reason}: not_started, outline_locked, done, nothing_to_route, no_tie. The checks planning makes, and one more for
// a story whose remaining chapters are all planned already.
export function routeGate(project) {
  if (!storyStarted(project)) return { ok: false, reason: "not_started" };
  if (cardLocked(project, "outline")) return { ok: false, reason: "outline_locked" };      // the route writes into the Outline card
  if (chapterInfo(project).done) return { ok: false, reason: "done" };
  const chapter = firstToRoute(project);
  if (chapter === null) return { ok: false, reason: "nothing_to_route" };
  if (!spotlightTies(effectiveProject(project, chapter)).length) return { ok: false, reason: "no_tie" };
  return { ok: true, chapter };
}

// ---- What the model is sent --------------------------------------------------------

// The route request: the story as it stands going into the first chapter to route, every character, every tie that may be a spotlight (with its
// id) and every rule and object in words with its id. The beats and events are those of the chapters before it, in words.
export function routeRequest(schema, project, first = firstToRoute(project)) {
  const eff = effectiveProject(project, first);
  const everyone = (eff.characters ?? []).map((c) => c.id);
  const { cast, world, holdings } = scene(eff, first, everyone);
  return {
    ...envelope(schema, project, "route"),
    chapter: first, chapter_count: chapterInfo(project).count,
    style: copyOf(eff.style ?? {}),
    setup: copyOf(eff.setup ?? {}),
    protagonist: eff.setup?.protagonist ?? "",
    cast, world, holdings,
    ties: spotlightTies(eff).map(copyOf),
    pressure_options: pressureOptions(eff),
    earlier_beats: earlierBeats(eff, first),
    earlier_events: eventsInWords(eff, first - 1),
  };
}

// ---- Landing the picks -------------------------------------------------------------

// The route's picks as skeleton beats: {ok, beats, kept} or {ok: false, reason: "bad_picks"} when a pick names a tie or a rule or object that is
// not in the story, a role nobody knows, or a chapter outside the range. Nothing is changed. `beats` are the beats to place, one for each routed
// chapter; `kept` lists the chapters left alone because their beat is already planned.
//   A new beat comes from newBeat (so its fields are the same ones a planned beat starts with), then withSpotlight sets the pick's tie and
//   fills the cast for it. A skeleton the route made before keeps its id, so a second route replaces it in place.
export function landRoute(schema, project, reply, first = firstToRoute(project)) {
  const total = chapterInfo(project).count;
  const eff = effectiveProject(project, first);
  const ties = new Set(spotlightTies(eff).map((t) => t.id));
  const elements = new Set(pressureElements(eff).map((e) => e.id));
  const picks = reply.picks ?? [];
  for (const pick of picks) {
    const chapter = Number(pick.chapter);
    if (!Number.isInteger(chapter) || chapter < first || chapter > total) return { ok: false, reason: "bad_picks" };
    if (!ties.has(pick.spotlight) || !ROUTE_ROLES.includes(pick.role)) return { ok: false, reason: "bad_picks" };
    if (elements.size ? !elements.has(pick.pressure) : isFilled(pick.pressure)) return { ok: false, reason: "bad_picks" };
  }
  const trial = { ...project, outline: { ...(project.outline ?? {}), beats: beatsOf(project).map(copyOf) } };      // so that each new beat gets an id of its own
  const beats = [];
  const kept = [];
  for (const pick of picks) {
    const chapter = Number(pick.chapter);
    const old = beatForChapter(project, chapter);
    if (old?.plan) { kept.push(chapter); continue; }
    if (old) trial.outline.beats = trial.outline.beats.filter((b) => b.id !== old.id);
    const base = newBeat(schema, trial, chapter);
    const beat = { ...base, ...withSpotlight(trial, base, pick.spotlight), role: pick.role };
    if (old) beat.id = old.id;
    if (elements.size) beat.pressure = pick.pressure; else delete beat.pressure;
    const note = typeof pick.note === "string" ? pick.note.trim().slice(0, NOTE_MAX) : "";
    if (note) beat.note = note;
    placeBeat(trial, beat);
    beats.push(beat);
  }
  return { ok: true, beats, kept };
}

// Puts the skeleton beats in the Outline as one commit, replacing the unplanned beats they stand for. Returns {undo}: it puts the Outline back
// as it was and answers true, or answers false and changes nothing when the Outline was edited since.
export function commitRoute(project, beats) {
  const undo = watch(project, ["outline"]);
  for (const beat of beats) placeBeat(project, beat);
  undo.settle();
  return { undo: () => undo.undo() };
}
