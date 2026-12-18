import "./text-setup.mjs";
// The route on the page: the gate, the request, picks landing as skeleton beats, the undo, and the whole call against the mock.
import test from "node:test";
import { chapterInfo } from "../../web/plan.js";
import assert from "node:assert/strict";
import { schema, readyProject } from "./helpers.mjs";
import { story } from "./fixture.mjs";
import { createMock } from "../../web/mock.js";
import { createClient, routeStory } from "../../web/client.js";
import { lockStaticCards } from "../../web/gate.js";
import { firstToRoute, routeGate, routeRequest, landRoute, commitRoute, ROUTE_ROLES, NOTE_MAX } from "../../web/route.js";
import { beatForChapter, earlierBeats, pressureUsed, planInputsHash, commitPlan, castProblem } from "../../web/plan.js";
import { effectiveProject } from "../../web/effective.js";

// The fixture story: chapter 1 written, chapter 2 planned, eight chapters in all, so the route starts at chapter 3.
function started() { return story(); }
const picks = (from, to, tie = "t1000001", pressure = "r0000001") =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ chapter: from + i, spotlight: tie, pressure, role: from + i === to ? "payoff" : "setup", note: `Note ${from + i}.` }));

test("the route starts at the first chapter that has no plan, and says why when it cannot", () => {
  const p = started();
  assert.equal(firstToRoute(p), 3);
  assert.deepEqual(routeGate(p), { ok: true, chapter: 3 });
  p.outline.beats = p.outline.beats.filter((b) => b.chapter === 1);
  assert.equal(firstToRoute(p), 2, "a chapter with no beat is unplanned");
  p.outline.beats.push({ id: "b0000009", chapter: 2, cast: [], spotlight: "t1000001", plan: "" });
  assert.equal(firstToRoute(p), 2, "a skeleton beat is unplanned");
  const planned = started();
  for (let n = 3; n <= 8; n++) planned.outline.beats.push({ ...planned.outline.beats[1], id: `b00000${n}`, chapter: n });
  assert.equal(firstToRoute(planned), null);
  assert.deepEqual(routeGate(planned), { ok: false, reason: "nothing_to_route" });
  const unstarted = started(); unstarted.locks = [];
  assert.equal(routeGate(unstarted).reason, "not_started");
  const locked = started(); locked.locks.push({ id: "l9", card: "outline" });
  assert.equal(routeGate(locked).reason, "outline_locked");
  const done = started(); done.setup.chapter_count = 1;
  assert.equal(routeGate(done).reason, "done");
  const noTie = started(); noTie.entanglements.ties = [];
  assert.equal(routeGate(noTie).reason, "no_tie");
});

test("the request carries the story going into the first chapter, every spotlight tie and every rule and object, and no later chapter", () => {
  const p = started();
  p.outline.beats.push({ id: "b0000003", chapter: 3, cast: ["c0000001"], spotlight: "t1000001", pressure: "r0000001", aim: "Later aim.", plan: "" });
  const request = routeRequest(schema, p);
  assert.deepEqual([request.call, request.chapter, request.chapter_count, request.protagonist], ["route", 3, 8, "c0000001"]);
  assert.deepEqual(request.cast.map((c) => c.id), ["c0000001", "c0000002"]);
  assert.deepEqual(request.ties.map((t) => t.id), ["t1000001", "t1000002"]);
  assert.deepEqual(request.pressure_options.map((o) => [o.id, o.kind]), [["r0000001", "rule"], ["o0000001", "object"]]);
  assert.deepEqual(request.earlier_beats.map((b) => b.chapter), [1, 2], "the route's own range and later chapters are not shown as earlier");
  assert.equal(JSON.stringify(request.earlier_beats).includes("Later aim"), false);
  assert.deepEqual(request.earlier_events.map((e) => e.chapter), [1]);
  assert.equal("spotlight" in request || "pressure" in request || "choose" in request, false);
});

test("a tie to a group is a spotlight tie and a tie between two groups is not", () => {
  const p = started();
  p.world.powers.push({ id: "g0000002", name: "The Guild" });
  p.entanglements.ties.push({ id: "t1000009", tie_from: "g0000001", tie_to: "g0000002", bond: "feud", edge: "e" });
  assert.deepEqual(routeRequest(schema, p).ties.map((t) => t.id), ["t1000001", "t1000002"]);
});

test("picks land as skeleton beats: the pair, the cast for it, the role and the note, and no plan text", () => {
  const p = started();
  const reply = { picks: [
    { chapter: 3, spotlight: "t1000002", pressure: "o0000001", role: "turn", note: "  The ledger moves.  " },
    { chapter: 4, spotlight: "t1000001", pressure: "r0000001", role: "payoff", note: "" },
  ] };
  const landed = landRoute(schema, p, reply, 3);
  assert.equal(landed.ok, true);
  assert.deepEqual(landed.kept, []);
  const [a, b] = landed.beats;
  assert.deepEqual([a.chapter, a.spotlight, a.pressure, a.role, a.note], [3, "t1000002", "o0000001", "turn", "The ledger moves."]);
  assert.equal(b.note, "", "an empty note stays blank, as every optional field of a new beat does");
  assert.equal(new Set(landed.beats.map((x) => x.id)).size, 2);
  assert.equal(p.outline.beats.some((x) => x.id === a.id), false, "nothing is changed until it is committed");
  for (const beat of landed.beats) {
    assert.equal(beat.aim, "");
    assert.equal(beat.plan, "");
    assert.equal(beat.planned_from, null);
    assert.equal(castProblem(effectiveProject(p, beat.chapter), beat.cast, beat.spotlight), null, "the cast holds the protagonist and the tie's two ends");
  }
});

test("a long note is cut, a planned beat is left alone and a skeleton from an earlier route is replaced in place", () => {
  const p = started();
  const first = landRoute(schema, p, { picks: picks(3, 5) }, 3);
  commitRoute(p, first.beats);
  const ids = first.beats.map((b) => b.id);
  const again = landRoute(schema, p, { picks: [{ ...picks(3, 3)[0], note: "x".repeat(NOTE_MAX + 50) }, ...picks(4, 5)] }, 3);
  assert.deepEqual(again.beats.map((b) => b.id), ids, "the same beats, in place");
  assert.equal(again.beats[0].note.length, NOTE_MAX);
  p.outline.beats.find((b) => b.id === ids[1]).plan = "The writer planned this one.";
  const third = landRoute(schema, p, { picks: picks(3, 5) }, 3);
  assert.deepEqual(third.kept, [4]);
  assert.deepEqual(third.beats.map((b) => b.chapter), [3, 5]);
  commitRoute(p, third.beats);
  assert.equal(p.outline.beats.find((b) => b.id === ids[1]).plan, "The writer planned this one.");
  assert.equal(p.outline.beats.filter((b) => b.chapter === 4).length, 1);
});

test("picks that name something outside the story or the range are refused whole", () => {
  const p = started();
  const refused = (change) => landRoute(schema, p, { picks: [{ ...picks(3, 3)[0], ...change }] }, 3);
  for (const change of [{ spotlight: "t9999999" }, { pressure: "r9999999" }, { pressure: null }, { role: "finale" }, { chapter: 2 }, { chapter: 9 }]) {
    assert.deepEqual(refused(change), { ok: false, reason: "bad_picks" }, JSON.stringify(change));
  }
  const bare = started();
  bare.world.rules = []; bare.world.objects = []; bare.entanglements.holdings = [];
  assert.equal(landRoute(schema, bare, { picks: [{ ...picks(3, 3)[0], pressure: null }] }, 3).ok, true, "a world with no rule or object takes none");
  assert.equal(landRoute(schema, bare, { picks: picks(3, 3) }, 3).ok, false);
  const none = landRoute(schema, bare, { picks: [{ ...picks(3, 3)[0], pressure: null }] }, 3);
  assert.equal("pressure" in none.beats[0], false);
});

test("the route is one commit that can be undone, until the Outline is edited", () => {
  const p = started();
  const before = JSON.stringify(p.outline);
  const placed = commitRoute(p, landRoute(schema, p, { picks: picks(3, 4) }, 3).beats);
  assert.equal(p.outline.beats.length, 4);
  assert.equal(placed.undo(), true);
  assert.equal(JSON.stringify(p.outline), before);
  const again = commitRoute(p, landRoute(schema, p, { picks: picks(3, 4) }, 3).beats);
  p.outline.beats[3].aim = "Edited since.";
  assert.equal(again.undo(), false);
  assert.equal(p.outline.beats.length, 4, "nothing was put back");
});

test("skeleton beats do not leak into an earlier chapter's plan, mark nothing stale and keep a planned beat's hash", () => {
  const p = started();
  const hash = planInputsHash(p, p.outline.beats[1]);
  commitRoute(p, landRoute(schema, p, { picks: picks(3, 8) }, 3).beats);
  assert.deepEqual(earlierBeats(p, 4).map((b) => b.chapter), [1, 2, 3], "chapter 4's plan sees chapters before it only");
  assert.deepEqual(pressureUsed(p, 4).length, 3);
  assert.equal(planInputsHash(p, p.outline.beats[1]), hash, "the planned beat is not marked stale by a route");
  assert.equal(beatForChapter(p, 8).role, "payoff");
});

test("a plan that lands keeps the beat's role and note", async () => {
  const { landBeat } = await import("../../web/plan.js");
  const p = started();
  const [skeleton] = landRoute(schema, p, { picks: picks(3, 3) }, 3).beats;
  const landed = landBeat(schema, p, skeleton, { ok: true, beat: { where: "The Quay", when_time: "Dawn", aim: "Suvi wants the key.", plan: "Act 1. Act 2. Act 3. Act 4." } });
  assert.deepEqual([landed.beat.role, landed.beat.note], ["payoff", "Note 3."]);
  commitPlan(p, landed.beat);
  assert.equal(beatForChapter(p, 3).role, "payoff");
});

test("the whole call against the mock: the routed range, the picks as beats and the roles of the contract", async () => {
  const p = lockStaticCards(await readyProject());
  p.setup.chapter_count = 6;
  const mock = createMock(schema, { delay: 0 });
  const seen = [];
  const client = createClient({ setting: { kind: "mock" }, mock: { ...mock, send: (r) => { seen.push(r); return mock.send(r); } }, pollEvery: 5, sleep: () => Promise.resolve() });
  const result = await routeStory(client, schema, p).done;
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(seen.map((r) => r.call), ["route"]);
  assert.deepEqual([seen[0].chapter, seen[0].chapter_count], [1, 6]);
  assert.deepEqual(result.beats.map((b) => b.chapter), [1, 2, 3, 4, 5, 6]);
  assert.ok(result.beats.every((b) => ROUTE_ROLES.includes(b.role) && b.note));
  assert.equal(result.beats.at(-1).role, "payoff");
  commitRoute(p, result.beats);
  assert.equal(p.outline.beats.length, 6);
});

test("a call the page cannot make says why and sends nothing", async () => {
  const p = started();
  p.locks = [];
  const mock = createMock(schema, { delay: 0 });
  const client = createClient({ setting: { kind: "mock" }, mock, pollEvery: 5, sleep: () => Promise.resolve() });
  assert.deepEqual(await routeStory(client, schema, p).done, { ok: false, reason: "not_started" });
});

test("a reply the page cannot read is refused as a bad reply", async () => {
  const p = lockStaticCards(await readyProject());
  p.setup.chapter_count = 4;
  const mock = createMock(schema, { delay: 0 });
  const client = createClient({ setting: { kind: "mock" }, mock: { ...mock, send: async () => ({ ok: true, picks: "none" }) }, pollEvery: 5, sleep: () => Promise.resolve() });
  const result = await routeStory(client, schema, p).done;
  assert.equal(result.ok, false);
  assert.equal(result.error.kind, "bad_output");
});

test("the plan request carries this chapter and the next three from the route, in words, and nothing without a role", async () => {
  const { planRequest } = await import("../../web/plan.js");
  const p = started();
  const beat = (n, role) => ({ id: `b000000${n}`, chapter: n, cast: ["c0000001"], spotlight: "t1000001", pressure: "r0000001", aim: "", plan: "", role, note: `Note ${n}.` });
  p.outline.beats.push(beat(3, "turn"), beat(4, "escalate"), beat(5, ""), beat(7, "payoff"));
  const request = planRequest(schema, p, p.outline.beats.find((b) => b.chapter === 3));
  assert.deepEqual(request.route.map((e) => [e.chapter, e.role]), [[3, "turn"], [4, "escalate"]], "no role, or past the next three: not shown");
  assert.equal(typeof request.route[0].tie, "string");
  assert.equal(JSON.stringify(request.route).includes("t1000001"), false, "words, never ids");
  const plain = planRequest(schema, started(), started().outline.beats[1]);
  assert.equal("route" in plain, false, "no route, no field");
});

test("the generate request names the next chapter's route, and the last chapter has none", async () => {
  const { generateRequest } = await import("../../web/generate.js");
  const p = started();
  p.outline.beats.push({ id: "b0000003", chapter: 3, cast: ["c0000001"], spotlight: "t1000001", pressure: "r0000001", aim: "", plan: "", role: "turn", note: "N." });
  const two = p.outline.beats.find((b) => b.chapter === 2);
  const request = generateRequest(schema, p, two);
  assert.deepEqual([request.next_route.chapter, request.next_route.role], [3, "turn"]);
  assert.equal("next_route" in generateRequest(schema, p, p.outline.beats.find((b) => b.chapter === 1)), false, "chapter 2 has no role");
});

test("a routed run completes against the mock: routed chapters are planned without choosing, and the route stays on the beats", async () => {
  const { createRunAll } = await import("../../web/runall.js");
  const { errorText } = await import("../../web/render.js");
  const p = lockStaticCards(await readyProject());
  p.setup.chapter_count = 4;
  const mock = createMock(schema, { delay: 0 });
  const seen = [];
  const send = mock.send.bind(mock);
  mock.send = async (request) => { seen.push(request); return send(request); };
  const client = createClient({ setting: { kind: "mock" }, mock, pollEvery: 5, sleep: () => Promise.resolve() });
  const routed = await routeStory(client, schema, p).done;
  assert.equal(routed.ok, true);
  commitRoute(p, routed.beats);
  seen.length = 0;
  const runAll = createRunAll({ schema, client, getProject: () => p, errorText, changed() {}, redraw() {}, notice() {} });
  const result = await runAll.start(p);
  assert.deepEqual([result.ok, result.written], [true, 4]);
  const plans = seen.filter((r) => r.call === "plan");
  assert.ok(plans.length >= 4 && plans.every((r) => !r.choose), "every chapter had a route role");
  assert.ok(p.outline.beats.every((b) => b.role && b.plan));
});

test("a skeleton beat cannot be written, and writing an earlier chapter again marks only planned later beats stale", async () => {
  const { generateGate, commitRegenerated } = await import("../../web/generate.js");
  const p = started();
  p.outline.beats.push({ id: "b0000003", chapter: 3, cast: ["c0000001"], spotlight: "t1000001", pressure: "r0000001", aim: "", plan: "", role: "setup", note: "N." });
  p.outline.beats.push({ id: "b0000004", chapter: 4, cast: ["c0000001"], spotlight: "t1000001", aim: "A.", plan: "P.", role: "turn", note: "N." });
  const next = chapterInfo(p).next;
  p.outline.beats.find((b) => b.chapter === next).plan = "";
  assert.deepEqual(generateGate(schema, p), { ok: false, reason: "no_plan" });
  const beat = p.outline.beats.find((b) => b.chapter === 1);
  const chapter = p.chapters[0];
  commitRegenerated(p, { chapter, events: p.summary_events.entries[0], shifts: [] });
  assert.equal(p.outline.beats.find((b) => b.chapter === 3).stale, undefined, "a skeleton beat has no plan to go stale");
  assert.equal(p.outline.beats.find((b) => b.chapter === 4).stale, true);
  assert.ok(beat);
});
