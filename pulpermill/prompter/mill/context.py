"""What the planning prompts share: the names, the tie in words, the squeeze tiers, the route and the spotlight, and `build`, which renders every
section that comes before a task (tone, setup, cast, world, ties, spotlight, history, route). plan.py, select.py, decide.py, repeat.py and route.py
build their prompts from it, and generate.py reads the helpers at the top. Nothing here imports another planner module, so none of them has to
import another inside a function."""
import math
import re
from typing import Any

from pulpermill.prompts import render as r
from pulpermill.prompts import textfiles as tx

from . import advance, common


def language_name(code: str | None) -> str:
    names = common.load_text("plan")["languages"]
    code = str(code or "en")
    return names.get(code) or names.get(code.split("-")[0]) or code


def tiers(factor: float) -> tuple[float, float, float]:
    """The squeeze order, as three factors for one squeeze `factor`: oldest history is cut first (from 0.85 down), then world detail
    (below 0.85), then cast texture (below 0.7). The plan, the scene, the spotlight tie and the style rules are never cut."""
    return factor, (1.0 if factor >= 0.85 else factor), (1.0 if factor >= 0.7 else factor)


def pressure_of(request: dict, factor: float = 1.0) -> dict | None:
    """The pressure a prompt carries, in words: the request's `pressure`, unless a squeeze asks for room. The pressure sentence is the first
    thing a squeeze drops (before any history, world or cast text), and the element then stands in its world list again."""
    pressure = request.get("pressure")
    return pressure if isinstance(pressure, dict) and pressure and factor >= 1.0 else None


ROUTE_KEPT_FROM = 0.85      # the route block goes after the pressure sentence and the "already used" table, and before the oldest history is cut hard


def route_of(request: dict, factor: float = 1.0) -> list[dict]:
    """The route entries a prompt carries: this chapter and the next three, in chapter order. Empty with no route, and under a squeeze below
    `ROUTE_KEPT_FROM`; the prompt is then byte for byte what it was before the route existed."""
    if factor < ROUTE_KEPT_FROM:
        return []
    chapter = int(request["chapter"])
    entries = [e for e in request.get("route") or [] if isinstance(e, dict) and chapter <= int(e.get("chapter", 0)) <= chapter + 3]
    return sorted(entries, key=lambda e: int(e["chapter"]))


def route_text(request: dict, w: dict, factor: float = 1.0) -> str:
    """The "where the story is going" section body: one line for each routed chapter, this one first."""
    chapter = int(request["chapter"])
    lines = []
    for e in route_of(request, factor):
        n = int(e["chapter"])
        line = w["route_item"].format(chapter=n, now=w["route_now"] if n == chapter else "", role=w["route_roles"].get(e.get("role"), e.get("role")), tie=e.get("tie", ""))
        if e.get("pressure"):
            line += w["route_pressure"].format(pressure=str(e["pressure"]).strip().rstrip("."))
        line += "."
        if r.s(e.get("note")):
            line += " " + r.sentence(r.s(e["note"]))
        lines.append(line)
    return (w["route_lead"] + "\n" + "\n".join(lines)) if lines else ""


def route_here(request: dict, w: dict, factor: float = 1.0, note: bool = True) -> str:
    """The route's line for this chapter alone: its role, and the note when it has one. "" with no route entry for this chapter, so a prompt
    without a route is unchanged. The brainstorm and the decider add it to their task with the note; the plan has the note in its route block already, so it takes the role alone."""
    here = next((e for e in route_of(request, factor) if int(e["chapter"]) == int(request["chapter"])), None)
    if not here:
        return ""
    line = w["route_role_line"].format(role=w["route_roles"].get(here.get("role"), here.get("role")))
    return line + (" " + w["route_note_line"].format(note=r.sentence(r.s(here["note"]))) if note and r.s(here.get("note")) else "")


def squeeze_cuts(request: dict, factor: float, table: bool = False) -> list[str]:
    """What a squeeze at `factor` takes out of a prompt built on `tiers`, in short words, for the trace. `table`: the prompt carries the "already
    used" table, which goes with the driver lines and the pressure sentence before any history, world or cast text."""
    history_ratio, world_f, cast_f = tiers(factor)
    chapter = int(request["chapter"])
    earlier = len(cut_events(request.get("earlier_events"), chapter, 1.0))
    kept = len(cut_events(request.get("earlier_events"), chapter, history_ratio))
    cuts = []
    if pressure_of(request):
        cuts.append("pressure sentence")
    if table:
        cuts.append("already-used table and driver lines")
    if request.get("route") and factor < ROUTE_KEPT_FROM:
        cuts.append("where the story is going")
    if kept < earlier:
        cuts.append(f"history: newest {kept} of {earlier} chapters")
    if world_f < 1.0:
        cuts.append(f"world detail at {world_f:.0%}")
    if cast_f < 1.0:
        cuts.append(f"cast detail at {cast_f:.0%}")
    return cuts


def names_of(request: dict) -> dict[str, str]:
    return r.names_by_id({"world": request.get("world") or {}, "characters": request.get("cast") or []})


def in_names(items: list[dict], keys: tuple[str, ...], names: dict[str, str]) -> list[dict]:
    return r.in_words(items, {k: {"ref": True} for k in keys}, names)


def protagonist_name(request: dict, names: dict[str, str]) -> str:
    return names.get(request.get("protagonist") or "", "")


def spotlight_in_words(tie: dict, names: dict[str, str]) -> dict:
    return in_names([tie], ("tie_from", "tie_to"), names)[0]


def cut_events(events: list[dict], chapter: int, ratio: float) -> list[dict]:
    """The events before `chapter`, with the oldest dropped when `ratio` is below 1 (always at least the newest one)."""
    rows = sorted((e for e in events or [] if 0 < int(e.get("chapter") or 0) < chapter), key=lambda e: int(e["chapter"]))
    if ratio >= 1.0 or not rows:
        return rows
    return rows[-max(1, math.ceil(len(rows) * ratio)):]


def norm(text: Any) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", str(text or "").lower())).strip()


_FILLER = {"the", "and", "for"}


_HAN = re.compile(r"[\u3400-\u9fff]")


def mentions_part(text: str, name: str) -> bool:
    """True when any part of `name` stands in `text` as a whole word. A name splits at every character that is not a letter or digit, so "O'Brien"
    and "Smith-Jones" give parts, and parts of under 3 characters or the filler words ("the", "and", "for") are skipped: "O" or "The Baker's Guild"
    is then not met by every plan. A Chinese name has no spaces to mark a word, so it is found wherever it stands in the text, whole or by its
    given name (沈青岚 or 青岚), never by its surname alone, which other names share."""
    low = str(text or "").lower()
    parts = [w for w in re.split(r"[\W_]+", name.lower()) if w and w not in _FILLER]
    for w in parts:
        if _HAN.search(w):
            if w in low or (len(w) >= 3 and w[1:] in low):
                return True
        elif len(w) >= 3 and re.search(rf"(?<![^\W_]){re.escape(w)}(?![^\W_])", low):
            return True
    return False


def spotlight_of(request: dict) -> dict | None:
    """The spotlight tie of a `generate` request: the one tie whose id is `beat.spotlight`, which the page sends inside the beat. None when the
    key is missing or names a tie that is not among the request's ties (a legacy-shaped request): the caller then falls back to
    `spotlight_candidates`. The id is only used here, to pick the tie; it never reaches a prompt."""
    beat = request.get("beat")
    wanted = beat.get("spotlight") if isinstance(beat, dict) else None
    if not isinstance(wanted, str) or not wanted:
        return None
    return next((t for t in request.get("ties") or [] if t.get("id") == wanted), None)


def spotlight_candidates(request: dict, names: dict[str, str]) -> list[dict]:
    """The ties a `generate` request may mean by the spotlight when it does not say (see `spotlight_of`): the ties whose two ends are both
    named in the beat's plan or aim, which the planner is told to do. None named: no candidates, and the caller falls back to any tie."""
    beat = request.get("beat") or {}
    text = f"{beat.get('aim', '')} {beat.get('plan', '')}"
    out = []
    for tie in request.get("ties") or []:
        a, b = names.get(tie.get("tie_from"), ""), names.get(tie.get("tie_to"), "")
        if a and b and mentions_part(text, a) and mentions_part(text, b):
            out.append(tie)
    return out


def section(heading: str, body: str) -> str:
    return f"## {heading}\n{body}" if body else ""


def chain_text(request: dict, w: dict, factor: float = 1.0) -> str:
    """The running aim as the planner prompts carry it: each earlier chapter's aim and how that chapter ended (its `changed` line), oldest
    first, with the latest chapter marked and its ending given last as where the aim stands now. Empty in chapter 1, which has no chain."""
    links = advance.chain(request, factor)
    if not links:
        return ""
    lines = []
    for i, link in enumerate(links):
        latest = i == len(links) - 1
        line = w["chain_latest" if latest else "chain_item"].format(chapter=link["chapter"], aim=r.s(link["aim"]))
        if link["changed"] and not latest:
            line += w["chain_ended"].format(changed=link["changed"])
        lines.append(line)
    if links[-1]["changed"]:
        lines.append(w["chain_now"].format(chapter=links[-1]["chapter"], changed=links[-1]["changed"]))
    return w["chain_lead"] + "\n" + "\n".join(lines)


def build(request: dict, factor: float, stage: str, combos: list[dict] | None = None, table: str = "") -> dict:
    """What the planning prompts share: the names, the tie, the chapter's place in the story, and the sections that come before the task. `stage`
    (brainstorm, plan, select, route or decide) picks which sections the prompt gets and in what order, from the `stages` table of plan.yaml; the
    protagonist section is the cast cut to the protagonist. The running aim (`chain_text`) closes the story so far. `combos`
    (choose mode) puts the three combinations in the place of the spotlight section; `request` is then one with no spotlight and no pressure.
    `table` (the "already used" table, from repeat.used_text) goes after the running aim."""
    w = common.load_text("plan")
    names = names_of(request)
    chapter, total = int(request["chapter"]), int(request.get("chapter_count") or 0)
    history_ratio, world_f, cast_f = tiers(factor)
    heads = w["headings"]
    cast = request.get("cast") or []
    tie = next((t for t in request["ties"] if t["id"] == request["spotlight"]), None) or {}
    tie_words = spotlight_in_words(tie, names) if tie else {}
    ties = in_names(request.get("ties") or [], ("tie_from", "tie_to"), names)
    holdings = in_names(request.get("holdings") or [], ("holdee", "held_by"), names)

    with tx.squeeze(cast_f):
        cast_text = r.render_cast(cast, scope="planner", pick=str(request.get("chapter")))      # one want and one value a person, the same for every planning step of this chapter
    pressure = pressure_of(request, factor)
    with tx.squeeze(world_f):
        world_text = r.render_world(request.get("world") or {}, scope="planner", without=pressure)
    spotlight_text = r.render_spotlight(tie_words, cast, names=names, pick=str(request.get("chapter"))) if tie else ""
    spotlight_text = "\n".join(x for x in (spotlight_text, r.render_pressure(pressure)) if x)       # one sentence inside the spotlight section
    spotlight_head = heads["spotlight"]
    if combos is not None:
        spotlight_head, spotlight_text = heads["combination" if len(combos) == 1 else "combinations"], combos_text(combos, w)

    events = cut_events(request.get("earlier_events"), chapter, history_ratio)
    keep = max(1, round(tx.limits()["events"]["full_chapters_planner"] * min(1.0, history_ratio)))
    history = r.render_history(events, chapter, scope="planner", keep_full=keep)
    beats = [{**b, "when_time": b.get("when_time") or b.get("when")} for b in request.get("earlier_beats") or []]
    timeline = r.render_earlier_beats(beats)
    chain = chain_text(request, w, history_ratio)

    origin = r.render_origin_history(request.get("setup") or {}, chapter) if request.get("origin_history", True) else ""      # chapters 2+ only, and only when the page asks
    setup = r.render_setup(request.get("setup") or {}, chapter, total or None, protagonist_name=protagonist_name(request, names), origin=origin)
    protagonist = [p for p in cast if p.get("id") == request.get("protagonist")]
    with tx.squeeze(cast_f):
        protagonist_text = r.render_cast(protagonist, scope="planner", pick=str(request.get("chapter")))
    named = {
        "tone": section(heads["tone"], "\n".join(x for x in (r.render_style(request.get("style") or {}, scope="planner"),
                                                              r.render_baseline(request.get("style") or {}, scope="planner")) if x)),       # the baseline only for a story that has one (explicitness `shown`)
        "setup": section(heads["setup"], setup),
        "protagonist": section(heads["protagonist"], protagonist_text),
        "cast": section(heads["cast"], cast_text),
        "world": section(heads["world"], world_text),
        "entanglements": section(heads["entanglements"], r.render_entanglements({"ties": ties, "holdings": holdings}, scope="planner")),
        "spotlight": section(spotlight_head, spotlight_text),
        "history": section(heads["history"], "\n\n".join(x for x in (history, timeline, chain, table) if x)),
        "route": section(heads["route"], route_text(request, w, factor)),
    }
    return {"w": w, "names": names, "chain": chain, "table": table, "chapter": chapter, "total": total, "heads": heads, "tie": tie,
            "blocks": [named[key] for key in w["stages"][stage]]}


def combos_text(combos: list[dict], w: dict | None = None) -> str:
    """The combinations block of the brainstorm and plan prompts: a lead line, then each combination's tie, rule or object and reason, in words."""
    w = w or common.load_text("plan")
    parts = [w["combos_lead"]]
    for n, c in enumerate(combos, 1):
        lines = [w["combo_head"].format(n=n), w["combo_tie"].format(tie=c["tie_words"])]
        if c.get("pressure"):
            lines.append(w["combo_pressure"].format(kind=r.pressure_kind(c["pressure"]), element=c["pressure_words"]))
        lines.append(w["combo_reason"].format(reason=c["reason"]))
        parts.append("\n".join(lines))
    return "\n\n".join(parts)
