// The plan panel: shown at the top of the Outline card. The chapter is about one tie (the spotlight) and one rule or object (the
// pressure): the route has chosen them for a routed chapter, and the planner chooses them for any other (its select step); the beat's own pair is only the stand-in until then.
// The cast is a draft until then (the protagonist, the two ends of the placeholder pair, the rest drawn at random); it is shown with the
// ties that will be sent in the write panel once there is a plan. One button asks the model to plan the chapter; the beat lands in the Outline below, where it can be edited like any other. Nothing here calls the
// model except that one button. The rules and the picks are worked out in plan.js; this file only draws them.
import { storyStarted, cardLocked } from "./gate.js";
import { planChapter, routeStory } from "./client.js";
import {
  CAST_MAX, castKey, chapterInfo, beatForChapter, newBeat, castProblem,
  planIsStale, commitPlan,
} from "./plan.js";
import { commitRoute, firstToRoute } from "./route.js";
import { effectiveProject } from "./effective.js";
import { section, fill, msg, joinList } from "./text.js";
import { ask } from "./dialog.js";
import { elapsedTag } from "./elapsed.js";
import { STRINGS as RUN } from "./runall.js";
import { callsModel } from "./busy.js";

export const STRINGS = section("plan");
const ROUTE = section("route");

// The Outline rule whose wording explains each way a cast can be wrong (P1 wrote them; the panel does not word them again).
const CAST_RULES = { no_protagonist: "cast_has_protagonist", spotlight_pair: "spotlight_pair_in_cast" };

function node(tag, props = {}, ...children) {
  const made = Object.assign(document.createElement(tag), props);
  made.append(...children);
  return made;
}

// hooks: {schema, client, getProject, backendWhere, changed(), redraw(), notice(text, kind, action), errorText(error)}
export function createPlanPanel(hooks) {
  let draft = null;                     // {project, chapter, beat}: the beat for the next chapter until it is planned (nothing is added to the Outline before)
  let button = null;
  let mine = false;                     // this panel pressed the button and is waiting
  let tag = null;                       // the seconds beside the button
  let routeButton = null;               // the route buttons: Route, and Route then run all
  let routeRunButton = null;
  let runButton = null;                 // the run-all button, its Stop and its progress line
  let runStop = null;
  let runLine = null;
  let shownIn = null;                   // the card the panel was last drawn into, so it can be drawn again alone
  let shownKey = null;                  // what the panel was drawn from, so a change made in the Outline form is noticed

  // The beat the panel works on: the planned one in the Outline, or a draft made when there is none yet.
  function working(project, chapter) {
    const existing = beatForChapter(project, chapter);
    if (existing) return { beat: existing, existing };
    if (!draft || draft.project !== project || draft.chapter !== chapter) draft = { project, chapter, beat: newBeat(hooks.schema, project, chapter) };
    return { beat: draft.beat, existing: null };
  }

  const keyOf = (beat, stale) => `${beat.spotlight}|${castKey(beat.cast)}|${stale}|${beat.pressure ?? ""}`;

  // Run when the writer leaves a field: if the beat's Spotlight or Cast was changed in the Outline form, draws the panel again
  // (the panel only, so the form keeps its place).
  function sync() {
    const project = hooks.getProject();
    const panel = shownIn?.querySelector(".plan-panel");
    if (!project || !panel || shownKey === null) return;
    const info = chapterInfo(project);
    const existing = beatForChapter(project, info.next);
    if (!existing || keyOf(existing, planIsStale(project, existing)) === shownKey) return;
    panel.remove();
    draw(shownIn);
  }

  function refresh() {
    const running = Boolean(hooks.runAll?.running);
    if (button) button.disabled = button.dataset.blocked === "true";
    for (const b of [routeButton, routeRunButton]) if (b) b.disabled = false;
    if (runButton) runButton.disabled = runButton.dataset.blocked === "true";
    if (runStop) runStop.hidden = !running;
    if (runLine) runLine.textContent = running ? hooks.runAll.progressText() : "";
    tag?.update();
  }

  async function press(project, chapter) {
    const { beat, existing } = working(project, chapter);
    if (existing?.plan && !(await ask(STRINGS.confirmReplan))) return;
    hooks.notice(STRINGS.working);
    const call = planChapter(hooks.client, hooks.schema, project, beat);
    mine = true;
    refresh();
    const result = await call.done;
    mine = false;
    refresh();
    land(project, result);
  }

  // Route the story, and with `thenRun` run all from the next chapter once the route is in the Outline. A route made before (skeleton beats with
  // a role and no plan) is replaced after a question.
  async function pressRoute(project, thenRun) {
    const first = firstToRoute(project);
    const skeleton = (project.outline?.beats ?? []).some((b) => b.role && !b.plan && Number(b.chapter) >= (first ?? Infinity));
    if (skeleton && !(await ask(ROUTE.confirmAgain))) return;
    hooks.notice(ROUTE.working);
    const call = routeStory(hooks.client, hooks.schema, project);
    mine = true;
    refresh();
    const result = await call.done;
    mine = false;
    refresh();
    if (!landRoute(project, result) || !thenRun) return;
    hooks.runAll.start(project, beatForChapter(project, chapterInfo(project).next));
  }

  // What a route call's result does to the page: the failure said in words, or the skeleton beats placed, with a notice that can undo it.
  // True when the beats were placed.
  function landRoute(project, result) {
    if (hooks.getProject() !== project) return false;          // another project was opened while the model worked
    if (result.reason) { hooks.notice(ROUTE.reasons[result.reason] ?? result.reason, "notice-bad"); return false; }
    if (!result.ok) { hooks.notice(hooks.errorText(result.error), result.error.kind === "stopped" ? "" : "notice-bad"); return false; }
    const placed = commitRoute(project, result.beats);
    const last = Math.max(...result.beats.map((b) => Number(b.chapter)));
    const parts = [fill(ROUTE.routed, { from: result.chapter, to: last })];
    if (result.kept.length) parts.push(fill(ROUTE.keptPlanned, { k: result.kept.length }));
    hooks.notice(joinList(parts, "sentence"), "", {
      label: ROUTE.undo,
      run: () => {
        if (hooks.getProject() !== project) return;
        if (!placed.undo()) { hooks.notice(ROUTE.undoBlocked, "notice-bad"); return; }   // the Outline was changed since
        hooks.changed();
        hooks.redraw();
        hooks.notice(ROUTE.undone);
      },
    });
    draft = null;
    hooks.changed();
    hooks.redraw();
    return true;
  }

  // What a plan call's result does to the page: the failure said in words, or the beat placed with its notice. Also how a plan collected
  // after a reload lands (collect.js), so the two read the same.
  function land(project, result) {
    if (hooks.getProject() !== project) return;          // another project was opened while the model worked
    if (result.reason) {
      const text = STRINGS.reasons[result.reason] ?? result.reason;
      hooks.notice(fill(text, { max: CAST_MAX }), "notice-bad");
      return;
    }
    if (!result.ok) { hooks.notice(hooks.errorText(result.error), result.error.kind === "stopped" ? "" : "notice-bad"); return; }

    const placed = commitPlan(project, result.beat);
    draft = null;
    const parts = [fill(STRINGS.planned, { n: result.beat.chapter })];
    if (result.retried) parts.push(STRINGS.retried);
    if (result.blockers.length) parts.push(fill(STRINGS.stillBlocks, { n: result.blockers.length }));
    const words = [...new Set(result.unresolved.map((u) => u.words))];
    if (words.length) parts.push(fill(STRINGS.unmatched, { names: joinList(words.map((w) => msg("common.quoted", { text: w }))) }));
    if (result.dropped.length) parts.push(fill(STRINGS.dropped, { fields: joinList(result.dropped) }));
    for (const warning of result.warnings ?? []) parts.push(warning);
    hooks.notice(joinList(parts, "sentence"), result.blockers.length ? "notice-bad" : "", {
      label: STRINGS.undo,
      run: () => {
        if (hooks.getProject() !== project) return;
        if (!placed.undo()) { hooks.notice(STRINGS.undoBlocked, "notice-bad"); return; }   // the plan was changed since
        hooks.changed();
        hooks.redraw();
        hooks.notice(STRINGS.undone);
      },
    });
    hooks.changed();
    hooks.redraw();
  }

  // Draws the panel into the planning column.
  function draw(container) {
    const project = hooks.getProject();
    button = null;
    runButton = null;
    routeButton = null;
    routeRunButton = null;
    runStop = null;
    runLine = null;
    tag = null;
    shownIn = container;
    shownKey = null;
    if (!project) return;
    const panel = node("section", { className: "plan-panel" }, node("h3", { textContent: STRINGS.title }));
    container.append(panel);
    if (!storyStarted(project)) { panel.append(node("p", { className: "help", textContent: STRINGS.notStarted })); return; }
    const info = chapterInfo(project);
    if (info.done) { panel.append(node("p", { className: "help", textContent: STRINGS.allDone })); return; }
    if (cardLocked(project, "outline")) { panel.append(node("p", { className: "help", textContent: STRINGS.reasons.outline_locked })); return; }
    const chapter = info.next;
    const eff = effectiveProject(project, chapter);
    if (!(eff.entanglements?.ties ?? []).length) { panel.append(node("p", { className: "help", textContent: STRINGS.noTies })); return; }

    const { beat, existing } = working(project, chapter);
    const stale = Boolean(existing && planIsStale(project, existing));
    shownKey = keyOf(beat, stale);
    panel.append(node("p", { className: "plan-chapter", textContent: fill(info.count ? STRINGS.chapterOf : STRINGS.chapterOnly, { n: chapter, total: info.count }) }));
    if (stale) panel.append(node("p", { className: "plan-stale", textContent: STRINGS.stale }));

    // Before the chapter is planned there is nothing to choose here: the cast is a draft and the spotlight is the planner's to pick. What
    // will be sent for writing is shown once there is a plan, in the write panel (generatepanel.js). A cast that cannot be used is still
    // said here, because it is what blocks the button.
    const problem = castProblem(eff, beat.cast, beat.spotlight);
    const status = node("p", { className: "problem-count has-block", hidden: !problem });
    if (problem) {
      const rule = hooks.schema.cards.outline.rules.find((r) => r.id === CAST_RULES[problem]);
      status.textContent = rule ? joinList([rule.message, rule.fix], "sentence") : fill(STRINGS.reasons[`cast_${problem}`], { max: CAST_MAX });
    }
    panel.append(status);

    if (hooks.runAll && info.count && chapter < info.count) {          // the route is for a story with more than the one chapter left
      const first = firstToRoute(project) ?? chapter;
      routeButton = callsModel(node("button", { type: "button", className: "validate", textContent: fill(ROUTE.button, { from: first, to: info.count }) }));
      routeButton.addEventListener("click", () => pressRoute(project, false));
      routeRunButton = callsModel(node("button", { type: "button", className: "validate", textContent: fill(ROUTE.buttonRun, { from: chapter, to: info.count }) }));
      routeRunButton.addEventListener("click", () => pressRoute(project, true));
      panel.append(node("div", { className: "plan-actions" }, routeButton, routeRunButton),
        node("p", { className: "note", textContent: fill(ROUTE.help, { where: hooks.backendWhere() }) }));
    }

    button = callsModel(node("button", { type: "button", className: "validate", textContent: fill(existing?.plan ? STRINGS.again : STRINGS.button, { n: chapter }) }));
    button.dataset.blocked = String(Boolean(problem));
    button.addEventListener("click", () => press(project, chapter));
    tag = elapsedTag(hooks.client, () => mine);
    panel.append(node("div", { className: "plan-actions" }, button, tag.node),
      node("p", { className: "note", textContent: fill(STRINGS.sends, { where: hooks.backendWhere() }) }));
    if (hooks.runAll && info.count) {
      runButton = callsModel(node("button", { type: "button", className: "validate", textContent: fill(chapter >= info.count ? RUN.buttonOne : RUN.button, { n: chapter, from: chapter, to: info.count }) }));
      runButton.dataset.blocked = String(Boolean(problem));
      runButton.addEventListener("click", () => hooks.runAll.start(project, beat));
      runStop = node("button", { type: "button", className: "validate", textContent: RUN.stop, hidden: true });
      runStop.addEventListener("click", () => hooks.runAll.stop());
      runLine = node("span", { className: "note", textContent: "" });
      panel.append(node("div", { className: "plan-actions" }, runButton, runStop, runLine),
        node("p", { className: "note", textContent: fill(RUN.help, { where: hooks.backendWhere() }) }));
    }
    refresh();
  }

  return { draw, refresh, sync, land, reset() { draft = null; button = null; runButton = null; runStop = null; runLine = null; routeButton = null; routeRunButton = null; tag = null; mine = false; shownIn = null; shownKey = null; } };
}
