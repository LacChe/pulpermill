"""The `route` call: one model call that decides the shape of the rest of the story. For every chapter from `chapter` to `chapter_count` it picks
the tie the chapter is built on, the rule or object it puts to work and its role in the arc (setup, escalate, turn, payoff, climax), with a
short note on how the chapter carries its thread. The page stores the picks on skeleton beats, and `plan` and `generate` read them (plan.py, generate.py).

The model answers by number from two numbered lists, never by id: the ids stay here, in code, and come back in the reply. The overuse filter of
`select` is not applied: a tie or a rule may come back, the note says how it is different each time. Wording lives in text/en/route.yaml (the
lines of the two lists come from plan.yaml, as they do for `select`); the reply's shape is plain JSON Schema, written here because a prompter
never imports the backend. The roles are those of the contract's ROUTE_ROLES, and a test keeps the two lists the same."""
import json
from typing import Any

from pulpermill.prompts import render as r
from pulpermill.prompter.base import Flow, Step

from . import common, context, select

VERSION = "route-1"
ROLES = ("setup", "escalate", "turn", "payoff", "climax")
ENDING_ROLES = ("payoff", "climax")      # what the last chapter's role must be
NOTE_MAX = 300                           # the most characters of a note (about 200 are asked for; a retry costs a whole generation)
ATTEMPTS = 2                             # then the call fails: a thin route would be inherited by every chapter, so there is no stand-in
BASE_OUTPUT = 80                         # tokens for the JSON around the picks
PER_CHAPTER = 140                        # tokens a pick may take: a note of NOTE_MAX characters (up to twice the tokens in Chinese) and its numbers


def chapters_of(request: dict) -> range:
    """The chapters to pick for, first to last."""
    return range(int(request["chapter"]), int(request["chapter_count"]) + 1)


def max_output(request: dict) -> int:
    return BASE_OUTPUT + PER_CHAPTER * len(chapters_of(request))


def lists_of(request: dict) -> tuple[list[dict], list[dict]]:
    """(the ties, the pressure options) in the request's order, which the numbers in the prompt follow. Every tie the page sent can be a spotlight
    and every rule and object may be used again, so nothing is filtered."""
    ties = [t for t in request.get("ties") or [] if isinstance(t, dict) and t.get("id")]
    options = [o for o in request.get("pressure_options") or [] if isinstance(o, dict) and o.get("id")]
    return ties, options


# ---- The prompt ---------------------------------------------------------------------------------------------------------------

def build_prompt(request: dict, factor: float = 1.0) -> str:
    """The route prompt: the same cards and history as the planner prompts, with no single pair shown, then two numbered lists (the ties, and the
    rules and objects, in words), the roles and the task."""
    w, pw = common.load_text("route"), common.load_text("plan")
    c = context.build(select.without_pair(request), factor, "route")
    names, heads = c["names"], c["heads"]
    first, last = chapters_of(request)[0], chapters_of(request)[-1]
    ties, options = lists_of(request)
    role = (w["role_one"].format(chapter=first) if first == last else w["role"].format(first=first, total=last))
    lists = [pw["select_ties_lead"] + "\n" + "\n".join(select._tie_text(t, names, pw, n) for n, t in enumerate(ties, 1))]
    if options:
        lists.append(pw["select_pressures_lead"] + "\n" + "\n".join(
            pw["pressure_item"].format(n=n, kind=r.pressure_kind(select._words_of(o)), element=select._element(o)) for n, o in enumerate(options, 1)))
    roles = w["roles_lead"] + "\n" + "\n".join(w["role_item"].format(role=name, meaning=w["roles"][name]) for name in ROLES)
    count, language = len(chapters_of(request)), context.language_name(request.get("language"))
    task = [w["task" if options else "task_no_pressure"], w["task_current"], w["task_last"].format(last=last)]
    task.append((w["output" if options else "output_no_pressure"]).format(count=count, first=first, last=last, language=language, note_chars=200))
    blocks = [role, *c["blocks"], context.section(w["headings"]["choices"], "\n\n".join(lists)), context.section(w["headings"]["roles"], roles),
              context.section(heads["task"], "\n\n".join(x for x in task if x))]
    return "\n\n".join(b for b in blocks if b)


# ---- The reply ------------------------------------------------------------------------------------------------------------------

def grammar(request: dict) -> dict:
    """One pick for each chapter, exactly: `chapter`, then the role and the note (so that the model thinks before it chooses), then the numbers of
    the tie and of the rule or object, each within its list. With no options a pick has no `pressure`."""
    ties, options = lists_of(request)
    chapters = list(chapters_of(request))
    pick: dict[str, Any] = {"chapter": {"type": "integer", "enum": chapters}, "role": {"type": "string", "enum": list(ROLES)}, "note": {"type": "string"},
                            "tie": {"type": "integer", "enum": list(range(1, len(ties) + 1))}}
    if options:
        pick["pressure"] = {"type": "integer", "enum": list(range(1, len(options) + 1))}
    item = {"type": "object", "properties": pick, "required": list(pick), "additionalProperties": False}
    return {"type": "object", "properties": {"picks": {"type": "array", "items": item, "minItems": len(chapters), "maxItems": len(chapters)}},
            "required": ["picks"], "additionalProperties": False}


def _whole(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def route_problem(request: dict, value: Any) -> str | None:
    """None when the picks may be accepted, else one plain line saying what to fix: not one pick for each chapter in order, a number outside its
    list, a note missing or too long, the same tie and rule or object in two chapters in a row (when the lists allow any other pair), or a last
    chapter that is neither a payoff nor the climax."""
    p = common.load_text("route")["problems"]
    ties, options = lists_of(request)
    chapters = list(chapters_of(request))
    picks = value.get("picks") if isinstance(value, dict) else None
    if not isinstance(picks, list) or len(picks) != len(chapters) or not all(isinstance(x, dict) for x in picks):
        return p["count"].format(count=len(chapters), first=chapters[0], last=chapters[-1])
    pairs = []
    for chapter, pick in zip(chapters, picks):
        if pick.get("chapter") != chapter:
            return p["order"].format(first=chapters[0], last=chapters[-1])
        tie, rule = pick.get("tie"), pick.get("pressure")
        if not (_whole(tie) and 1 <= tie <= len(ties) and ((_whole(rule) and 1 <= rule <= len(options)) if options else rule in (None, 0))):
            return p["range"].format(chapter=chapter, n_ties=len(ties), rules=p["range_rules"].format(n_pressures=len(options)) if options else "")
        if pick.get("role") not in ROLES:
            return p["role"].format(chapter=chapter, roles=", ".join(ROLES))
        note = r.s(pick.get("note"))
        if not note or len(note) > NOTE_MAX:
            return p["note"].format(chapter=chapter, max=NOTE_MAX)
        pairs.append((tie, rule if options else None))
    if len(ties) * max(1, len(options)) >= 2:           # with one pair only, nothing else can be picked
        for i in range(1, len(pairs)):
            if pairs[i] == pairs[i - 1]:
                return p["repeat"].format(a=chapters[i - 1], b=chapters[i])
    if picks[-1].get("role") not in ENDING_ROLES:
        return p["ending"].format(chapter=chapters[-1])
    return None


def picks_of(request: dict, value: dict) -> list[dict]:
    """The reply's picks from a checked result: the numbers turned into the request's ids, the notes stripped and cut."""
    ties, options = lists_of(request)
    out = []
    for chapter, pick in zip(chapters_of(request), value["picks"]):
        out.append({"chapter": chapter, "spotlight": ties[pick["tie"] - 1]["id"], "pressure": options[pick["pressure"] - 1]["id"] if options else None,
                    "role": pick["role"], "note": r.s(pick.get("note"))[:NOTE_MAX]})
    return out


# ---- The flow -------------------------------------------------------------------------------------------------------------------

class RouteFlow(Flow):
    def __init__(self, request: dict, kit: Any):
        self.request, self.kit = request, kit
        self.notes = {"route_chapters": len(chapters_of(request))}

    def _step(self) -> Step:
        request = self.request
        return Step("route", lambda f: build_prompt(request, f), "json", max_output(request), grammar(request), lambda v: route_problem(request, v),
                    "thinking", False, attempts=ATTEMPTS, squeezed=lambda f: context.squeeze_cuts(select.without_pair(request), f))

    def next(self, results: list[Any]) -> Step | None:
        return None if results else self._step()

    def reply(self, results: list[Any]) -> dict:
        picks = picks_of(self.request, results[0])
        self.notes["route_ties"] = len({p["spotlight"] for p in picks})
        self.notes["route_pressures"] = len({p["pressure"] for p in picks if p["pressure"]})
        return {"picks": picks}


def build_flow(request, kit) -> Flow:
    return RouteFlow(request, kit)


def script(request: dict, kit: Any) -> list[str]:
    """What a fake engine must return for a valid reply: the ties and the rules and objects in turn, so that no two chapters in a row share a pair,
    the roles in the order of an arc and the last chapter a payoff."""
    ties, options = lists_of(request)
    chapters = list(chapters_of(request))
    picks = []
    for i, chapter in enumerate(chapters):
        pick = {"chapter": chapter, "role": "payoff" if i == len(chapters) - 1 else ROLES[min(i, 2)], "note": f"Chapter {chapter} carries its thread a step further.",
                "tie": i % len(ties) + 1}
        if options:
            pick["pressure"] = i % len(options) + 1
        picks.append(pick)
    return [json.dumps({"picks": picks})]
