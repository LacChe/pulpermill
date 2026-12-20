"""Card renderers: one function per card or record, returning prose. Names, never ids. A fixed order (the schema's
RENDER_ORDER where it has one), a length cap per field (the schema's `cap`, plus limits.yaml), and any clause whose value is empty is left out
instead of printing an empty label. Nothing here calls a model.

Two scopes: "writer" (the chapter writer, and the extractors that read the same cast) and "planner"."""
import random
import re
from typing import Any, Iterable

from ..schema.style import RENDER_ORDER as STYLE_ORDER
from . import textfiles as tx

PLANNER_STYLE = ["genre", "lens", "humor", "attitude", "pacing"]
PRONOUNS = {
    "female": {"they": "she", "them": "her", "their": "her", "themselves": "herself", "tag": "she/her"},
    "male": {"they": "he", "them": "him", "their": "his", "themselves": "himself", "tag": "he/him"},
    "other": {"they": "they", "them": "them", "their": "their", "themselves": "themselves", "tag": "they/them"},
}
# What ends a sentence, with any closing quote or bracket after it. English and Chinese stops both count, so a Chinese value that ends
# in 。 never gets an English full stop after it.
_CLOSERS = "\"”’'»)」』）]"
_TERMINAL = re.compile(r"[.!?…。！？][" + re.escape(_CLOSERS) + r"]*$")


# ---- Small tools ----------------------------------------------------------------------------------------------------

class Report:
    """What the renderers cut. A clipped field is never silent: the backend logs these."""
    def __init__(self):
        self.clips: list[str] = []

    def __bool__(self):
        return bool(self.clips)


def s(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, (list, tuple)):
        return ", ".join(s(v) for v in value if s(v))
    return str(value).strip()


def clip(text: str, limit: int | None, where: str = "", report: Report | None = None) -> str:
    text = s(text)
    if not limit or len(text) <= limit:
        return text
    cut = text[:limit]
    ends = [m.end() for m in re.finditer(r"[.!?][\"”')]?(?=\s|$)|[。！？][”’」』）]?", cut)]
    space = cut.rfind(" ")
    out = cut[:ends[-1]].strip() if ends and ends[-1] >= limit * 0.5 else (cut[:space] if space > 0 else cut).strip() + "…"
    if report is not None:
        report.clips.append(f"{where}: {len(text)} -> {len(out)} characters")
    return out


def bare(text: str) -> str:
    """A value that sits inside a clause or a list ("when {state}, ...", "a; b; c") without its own final full stop, since the
    template supplies the stop or the separator. A question mark, an exclamation mark, an ellipsis and a Chinese stop stay."""
    text = s(text)
    return text[:-1].rstrip() if text.endswith(".") and not text.endswith("..") else text


def state_clause(text: str) -> str:
    """A behaviour's state as it sits after "when" in the template: no final stop of its own, and no "When" of its own either, since a writer
    often types the state as a clause that starts with it ("When cornered") and the template would say "when When cornered"."""
    return re.sub(r"^when\s+", "", bare(text), flags=re.I)


def join_names(names: Iterable[str]) -> str:
    names = [n for n in (s(x) for x in names) if n]
    if len(names) <= 1:
        return "".join(names)
    return ", ".join(names[:-1]) + " and " + names[-1]


def sentence(text: str) -> str:
    """Ends the text with a full stop when it has no terminal punctuation. A closing quote or bracket after a stop counts as the stop;
    a value that ends in a colon, a semicolon, a comma or a dash is left as it is."""
    text = s(text)
    return text if not text or _TERMINAL.search(text) or text[-1] in ":;,—–-" else text + "."


def tidy(text: str) -> str:
    """A value that already ends in a stop must not meet the template's own: no ".." and no "?." or "…." or '."."'."""
    text = re.sub(r"(?<![.\d])\.\.(?!\.)", ".", text)
    text = re.sub(r"([!?…。！？][" + re.escape(_CLOSERS) + r"]*)\.(?![.\d])", r"\1", text)
    return re.sub(r"(\.[" + re.escape(_CLOSERS) + r"]+)\.(?![.\d])", r"\1", text)


_SEGMENT = re.compile(r"(?<=\})\s+(?=[A-Z])|(?<=\.)\s+(?=[A-Z{])")
_TOKEN = re.compile(r"\{(\w+)\}")


def fill(template: str, tokens: dict[str, Any], *, drop_first: bool = False) -> str:
    """Fills {tokens}. The template is read as clauses; a clause after the first that holds an empty token is dropped,
    so an empty box leaves no label behind, and a clause that ends in a value gets its full stop when another clause follows. With `drop_first`, the first clause is dropped the same way (for a template
    whose every clause stands alone)."""
    kept = []
    for i, part in enumerate(_SEGMENT.split(template)):
        names = _TOKEN.findall(part)
        if (i > 0 or drop_first) and any(not s(tokens.get(n)) for n in names):
            continue
        kept.append(_TOKEN.sub(lambda m: s(tokens.get(m.group(1), "")), part))
    kept = [sentence(part) for part in kept[:-1]] + kept[-1:]          # a clause that is followed by another one ends its sentence
    return tidy(" ".join(kept)).strip()


def lead(card: str, key: str, scope: str | None = None, **tokens) -> str:
    return fill(tx.field(card, key, scope)["lead_in"], tokens)


def _items_block(card: str, key: str, items: list[str], one: bool = False, scope: str | None = None, **tokens) -> str:
    """`one`: the list was cut to a single item, so the singular lead-in (`lead_in_one`) is used when the field has one."""
    items = [i for i in items if i]
    if not items:
        return ""
    field = tx.field(card, key, scope)
    lead_in = field.get("lead_in_one") if one and field.get("lead_in_one") else field["lead_in"]
    join = field.get("item_join") or "\n"
    if join.strip():                                     # a list in one line: each item is a phrase, and the list ends with a stop
        return sentence(fill_lead(lead_in, join.join(bare(i) for i in items), tokens))
    return fill_lead(lead_in, join.join(sentence(i) for i in items), tokens)   # one sentence per line


def fill_lead(lead_in: str, items: str, tokens: dict[str, Any]) -> str:
    """A lead-in with {items} filled with already-rendered lines. The lines are not re-read as templates."""
    marker = "\u0000ITEMS\u0000"
    text = _TOKEN.sub(lambda m: marker if m.group(1) == "items" else s(tokens.get(m.group(1), "")), lead_in)
    return tidy(text.replace(marker, items)).strip()


# ---- Style ----------------------------------------------------------------------------------------------------------

def render_style(style: dict, *, scope: str = "writer", report: Report | None = None) -> str:
    """The Style card as instructions. Writer: both paragraphs of RENDER_ORDER. Planner: tone only."""
    directives = tx.prompt_text("style_directives")
    texts = tx.schema_text("style")["fields"]
    paragraphs = []
    order = [PLANNER_STYLE] if scope == "planner" else STYLE_ORDER
    for group in order:
        pieces = []
        for key in group:
            if scope == "planner" and key not in PLANNER_STYLE:
                continue
            value = s(style.get(key))
            if not value:
                continue                                     # an empty axis means the model decides
            spec = texts[key]
            if key in directives["notes"]:
                pieces.append(fill(directives["notes"][key], {"value": value}))
            elif "options" in spec:
                if value not in spec["options"]:
                    continue
                piece = spec["options"][value]["expand"]
                extra = directives["directives"].get(key, {}).get(value)
                if scope == "writer" and value in directives["restated"].get(key, ()):
                    extra = None                                   # the writer reads the expansion alone; the style-fit check ("fit") reads both
                pieces.append(f"{piece} {extra}" if extra and scope != "planner" else piece)
            else:                                            # lens and genre: a lead-in, then one sentence of use
                extra = directives["lead_in_extra"].get(key, "")
                pieces.append(f"{fill(spec['lead_in'], {'value': value.rstrip('.')})} {extra}".strip())
        if pieces:
            paragraphs.append(" ".join(sentence(p) for p in pieces))
    return "\n\n".join(paragraphs)


def render_baseline(style: dict, *, scope: str = "writer") -> str:
    """The standing stance a Style option sets for the whole story, for the writer or the planner, or an empty string. Only an option that
    changes how the story works as a whole has one (explicitness `shown`); every other value, `implied` included, renders nothing."""
    entries = tx.prompt_text("style_directives").get("baseline") or {}
    for key, options in entries.items():
        line = (options.get(s(style.get(key))) or {}).get(scope)
        if line:
            return sentence(line)
    return ""


# ---- Characters -----------------------------------------------------------------------------------------------------

def _list_items(person: dict, key: str, text_key: str, cap: int, report) -> list[str]:
    return [clip(i.get(text_key), cap, f"{person.get('name')}.{key}", report) for i in person.get(key) or []]


def _picked(items: list[str], pick: str | None, scope: str, name: str, key: str) -> tuple[list[str], bool]:
    """(the items, whether the list was cut to one). With a `pick` seed and the planner scope a list of two or more is cut to one item,
    chosen by the seed, the person and the field, so the same seed always shows the same item. Anything else is returned as it is."""
    kept = [i for i in items if i]
    if pick is None or scope != "planner" or len(kept) < 2:
        return items, False
    return [random.Random(f"{pick}\n{name}\n{key}").choice(kept)], True


SUPPORTING_FIELDS = ("sketch", "wants", "flaw", "speech")           # what the writer reads of a person who is not an end of the spotlight tie


def render_person(person: dict, *, scope: str = "writer", report: Report | None = None, pick: str | None = None, fields: tuple[str, ...] | None = None,
                  wording: str | None = None) -> str:
    """`wording` names the labels to use when they differ from the scope's own (`fill` keeps the long ones). `fields` (a step that reads less of a person) keeps the identity line and those fields, and nothing else; without it, every field."""
    look = wording or scope
    c = tx.limits()["characters"]
    keep = lambda key: fields is None or key in fields
    name = s(person.get("name"))
    writer = scope == "writer"
    speaks = scope in ("writer", "fit")                      # the style-fit check also needs how the person speaks
    chars = tx.schema_text("characters")["fields"]
    sex = s(person.get("sex"))
    pro = PRONOUNS.get(sex, PRONOUNS["other"])
    lines: list[str] = []

    def put(para: list[str]):
        para = [sentence(p) for p in para if p]
        if para:
            lines.append(("\n" if writer else " ").join(para))          # the writer reads one labelled line a field

    # who they are
    if writer:
        first = [", ".join(x for x in (name, s(person.get("age")), pro["tag"] if sex in chars["sex"]["options"] else "") if x)]
    else:
        first = [lead("characters", "name", value=name)]
        if sex in chars["sex"]["options"]:
            first.append(fill(chars["sex"]["options"][sex]["expand"], {"name": name}))
    if writer and keep("appearance") and s(person.get("appearance")):
        first.append(lead("characters", "appearance", look, name=name, value=s(person.get("appearance"))))   # fixed: sent in full
    if s(person.get("sketch")):
        first.append(lead("characters", "sketch", look, name=name, value=clip(person["sketch"], c["sketch"], f"{name}.sketch", report)))
    put(first)

    # what drives them
    drive = []
    wants, one_want = _picked(_list_items(person, "wants", "text", c["want_item"], report), pick, scope, name, "wants")
    if wants:
        drive.append(_items_block("characters", "wants", wants, one_want, look, name=name))
    if keep("fear") and s(person.get("fear")):
        drive.append(lead("characters", "fear", look, name=name, themselves=pro["themselves"], value=clip(person["fear"], c["fear"], f"{name}.fear", report)))
    if keep("flaw") and s(person.get("flaw")):
        drive.append(lead("characters", "flaw", look, name=name, their=pro["their"], value=clip(person["flaw"], c["flaw"], f"{name}.flaw", report)))
    values, one_value = _picked(_list_items(person, "values", "text", c["value_item"], report), pick, scope, name, "values")
    if keep("values") and values:
        drive.append(_items_block("characters", "values", values, one_value, look, name=name))
    if writer and keep("behaviors"):
        template = tx.field("characters", "behaviors", look)["item_template"]
        behaviors = [fill(template, {"state": state_clause(clip(b.get("state"), c["behavior_state"], f"{name}.behavior", report)),
                                     "tendency": bare(clip(b.get("tendency"), c["behavior_tendency"], f"{name}.behavior", report))})
                     for b in (person.get("behaviors") or [])[: c["max_behaviors"]]]
        if behaviors:
            drive.append(_items_block("characters", "behaviors", behaviors, scope=look, name=name))
    put(drive)

    # texture and past
    texture = []
    for key in ("competence", "vulnerability") + (("speech",) if speaks else ()) + ("history",):
        if keep(key) and s(person.get(key)):
            texture.append(lead("characters", key, look, name=name, value=clip(person[key], c[key], f"{name}.{key}", report)))
    put(texture)
    return "\n".join(lines)


def render_cast(cast: list[dict], *, scope: str = "writer", report: Report | None = None, pick: str | None = None, ends: set[str] | None = None,
                fields: tuple[str, ...] | None = None, wording: str | None = None) -> str:
    """`ends` (the writer's): the names at the ends of the spotlight tie. They are shown in full and every other person as SUPPORTING_FIELDS; without it,
    every person gets `fields` (all, when none are given)."""
    ends = ends if ends and any(s(p.get("name")) in ends for p in cast) else None
    people = [render_person(p, scope=scope, report=report, pick=pick, fields=SUPPORTING_FIELDS if ends is not None and s(p.get("name")) not in ends else fields,
                           wording=wording) for p in cast]
    note = tx.prompt_text("frames")["portraits_note"] if scope == "writer" else ""
    return "\n\n".join(x for x in [note, *people] if x)


# ---- World ----------------------------------------------------------------------------------------------------------

def groups_in_play(entanglements: dict) -> set[str]:
    """Names of the people and groups the on-stage ties mention. A group in this set is shown in full."""
    names: set[str] = set()
    for tie in entanglements.get("ties", []):
        names.update([s(tie.get("tie_from")), s(tie.get("tie_to"))])
    return {n for n in names if n}


def _uses(item: dict) -> str:
    if "uses" not in item:
        return ""
    n = int(item.get("uses") or 0)
    frames = tx.prompt_text("frames")
    return frames["uses_none"] if n == 0 else fill(frames["uses_some"], {"n": n, "s": "" if n == 1 else "s"})


def render_world(world: dict, *, scope: str = "writer", place: str | None = None, in_play: set[str] | None = None,
                 in_hand: set[str] | None = None, report: Report | None = None, without: dict | None = None,
                 fields: set[str] | None = None, wording: str | None = None) -> str:
    """Writer: the World the page sent (hidden truths included) less the rules, which only the pressure line shows; the beat's place in full, other
    places by name; the things in `in_hand` (held by someone on stage) in full, other things by name.
    Planner: every place and object with its use count, and no history or terms. `without` is a pressure (in words): the object it
    names is left out of its list, because the pressure line shows it once. `fields` (a step that reads less) names the parts shown, from
    era_and_technology, everyday_life, places, objects, powers and rules; without it, all. `in_play` shows the other groups by their felt line."""
    look = wording or scope
    skip_object = _pressure_key(without, "object")
    c = tx.limits()["world"]
    fr = tx.prompt_text("frames")
    spec = {key: tx.field("world", key, look) for key in ("places", "objects", "powers", "rules", "terms")}
    name = clip(world.get("name"), c["name"], "world.name", report)
    writer = scope == "writer"
    keep = lambda key: fields is None or key in fields
    paras: list[str] = []

    head = []
    if name:
        head.append(lead("world", "name", look, value=name))
    for key in ("era_and_technology", "everyday_life") + (("history",) if writer else ()):
        if keep(key) and s(world.get(key)):
            head.append(lead("world", key, look, name=name or "this world", value=clip(world[key], c[key], f"world.{key}", report)))
    if head:
        paras.append(("\n" if writer else " ").join(sentence(h) for h in head))

    # places
    places = (world.get("places") or []) if keep("places") else []
    shown, others = [], []
    for p in places:
        full = (not writer) or (place and s(p.get("name")) == place)
        if not full:
            others.append(s(p.get("name")))
            continue
        line = fill(spec["places"]["item_template"], {
            "name": s(p.get("name")), "description": clip(p.get("description"), c["place_description"], "place", report),
            "effect": clip(p.get("effect"), c["place_effect"], "place", report)})
        line = sentence(line)
        shown.append(f"{line} {_uses(p)}".strip() if not writer else line)
    block = _items_block("world", "places", shown, scope=look, name=name or "this world")
    if writer and others:
        block = (block + "\n" if block else "") + fill(fr["places_other"], {"name": name or "this world", "items": join_names(others)})
    if block:
        paras.append(block)

    # things
    things, other_things = [], []
    for o in (world.get("objects") or []) if keep("objects") else []:
        if skip_object is not None and s(o.get("name")) == skip_object:
            skip_object = None                      # only the first match: a second item of the same name is a different thing
            continue
        if writer and in_hand is not None and s(o.get("name")) not in in_hand:
            other_things.append(s(o.get("name")))
            continue
        line = fill(spec["objects"]["item_template"], {
            "name": s(o.get("name")), "description": clip(o.get("description"), c["object_description"], "object", report),
            "significance": clip(o.get("significance"), c["object_significance"], "object", report)})
        line = sentence(line)
        extras = [fill(fr["object_held"], {"held_by": o.get("held_by")}) if s(o.get("held_by")) else ""]
        if not writer:
            extras.append(_uses(o))
        things.append(" ".join(x for x in [line, *extras] if x))
    block = _items_block("world", "objects", things, scope=look, name=name or "this world")
    if other_things:
        block = (block + "\n" if block else "") + fill(fr["objects_other"], {"name": name or "this world", "items": join_names(other_things)})
    if block:
        paras.append(block)

    # groups
    powers = []
    for g in (world.get("powers") or []) if keep("powers") else []:
        gname = s(g.get("name"))
        tokens = {"name": gname, "nature": clip(g.get("nature"), c["power_nature"], "power", report),
                  "hold": clip(g.get("hold"), c["power_hold"], "power", report),
                  "felt": clip(g.get("felt"), c["power_felt"], "power", report)}
        if in_play is not None and gname not in in_play:
            powers.append(fill(fr["power_felt_only"], tokens))       # the felt line always; the rest only when in play
        else:
            powers.append(fill(spec["powers"]["item_template"], tokens))
    block = _items_block("world", "powers", powers, scope=look, name=name or "this world")
    if block:
        paras.append(block)

    # rules: the writer reads none, because its pressure line shows the chapter's rule
    if not writer and keep("rules"):
        rules = []
        for r in world.get("rules") or []:
            rules.append(fill(spec["rules"]["item_template"], {
                "statement": clip(r.get("statement"), c["rule_statement"], "rule", report),
                "cost": clip(r.get("cost"), c["rule_cost"], "rule", report),
                "when_broken": clip(r.get("when_broken"), c["rule_when_broken"], "rule", report)}))
        block = _items_block("world", "rules", rules, scope=look, name=name or "this world")
        if block:
            paras.append(block)

    if writer:
        terms = [fill(spec["terms"]["item_template"], {"term": s(t.get("term")), "meaning": clip(t.get("meaning"), c["term_meaning"], "term", report)})
                 for t in world.get("terms") or []]
        block = _items_block("world", "terms", terms, scope=scope, name=name or "this world")
        if block:
            paras.append(block)
    return "\n\n".join(paras)


# ---- Entanglements --------------------------------------------------------------------------------------------------

def render_entanglements(ent: dict, cast_names: Iterable[str] = (), *, scope: str = "writer",
                         report: Report | None = None) -> str:
    """Ties and holdings. Writer: anyone or any group not on stage is marked offstage (a name only). Planner: no marks."""
    c = tx.limits()["entanglements"]
    fr = tx.prompt_text("frames")
    spec = tx.schema_text("entanglements")["fields"]
    cast = {s(n) for n in cast_names}
    writer = scope == "writer"
    marked = [False]

    def who(name: str) -> str:
        name = s(name)
        if writer and name and name not in cast:
            marked[0] = True
            return f"{name} {fr['offstage_marker']}"
        return name

    paras = []
    ties = [fill(spec["ties"]["item_template"], {
        "tie_from": who(t.get("tie_from")), "tie_to": who(t.get("tie_to")),
        "bond": clip(t.get("bond"), c["bond"], "tie.bond", report), "edge": clip(t.get("edge"), c["edge"], "tie.edge", report)})
        for t in ent.get("ties") or []]
    block = _items_block("entanglements", "ties", ties)
    if block:
        paras.append(block)

    holdings = [sentence(fill(spec["holdings"]["item_template"], {"held_by": who(h.get("held_by")), "holdee": s(h.get("holdee"))}))
                for h in ent.get("holdings") or []]
    block = _items_block("entanglements", "holdings", holdings)
    if block:
        paras.append(block)

    if marked[0]:
        paras.insert(0, fr["offstage_note"])
    return "\n\n".join(paras)


# ---- Setup, the story so far ------------------------------------------------------------------------------

def render_setup(setup: dict, chapter: int, chapter_count: int | None, *, protagonist_name: str | None = None,
                 report: Report | None = None, origin: str = "", scope: str = "planner") -> str:
    """Who the story follows, the opening (chapter 1 only: the normal and what broke it) and where this chapter sits in the
    story. The Setup card holds the protagonist as an id; pass `protagonist_name` so the model reads the name. `origin` (see
    `render_origin_history`) goes between the protagonist line and the chapter line; empty adds nothing. The writer's role line already
    names the protagonist and the chapter, so the writer's setup is the opening and the closing instruction alone."""
    c = tx.limits()["setup"]
    fr = tx.prompt_text("frames")
    lines = []
    who = s(protagonist_name) or s(setup.get("protagonist"))
    if who and scope != "writer":
        lines.append(lead("setup", "protagonist", value=who))
    if chapter == 1:
        if s(setup.get("normal")):
            lines.append(sentence(fr["chapter_one_normal"].format(value=clip(setup["normal"], c["normal"], "setup.normal", report))))
        if s(setup.get("disruption")):
            lines.append(sentence(fr["chapter_one_break"].format(value=clip(setup["disruption"], c["disruption"], "setup.disruption", report))))
    if origin:
        lines.append(origin)
    total = int(chapter_count or 0)
    if scope != "writer":
        lines.append(fr["chapter_of"].format(n=chapter, total=total) if total else fr["chapter_of_unknown"].format(n=chapter))
    if total and chapter >= total:
        lines.append(fr["chapter_last"])
    return "\n".join(lines)


def render_origin_history(setup: dict, chapter: int, *, report: Report | None = None) -> str:
    """For chapters after the first: where the story began, from the disruption alone, framed as origin history that the story so far
    extends from. The normal is left out on purpose (it is the opening scene and would pull a plan back to the start). Empty for chapter 1,
    which already carries the whole opening, and when the Setup has no disruption."""
    if chapter < 2 or not s(setup.get("disruption")):
        return ""
    c = tx.limits()["setup"]
    fr = tx.prompt_text("frames")
    lead = sentence(fr["origin_history_lead"].format(value=clip(setup["disruption"], c["disruption"], "setup.disruption", report)))
    return "\n".join([lead, fr["origin_history_note"]])


def _first_sentence(text: str) -> str:
    m = re.match(r"(.+?(?:[.!?](?=\s|$)|[。！？]))", s(text))
    return m.group(1) if m else s(text)


def _history(events: list[dict], chapter: int, keep_full: int, lead_in: str, report: Report | None) -> str:
    c = tx.limits()["events"]
    fr = tx.prompt_text("frames")
    rows = sorted((e for e in events or [] if 0 < int(e.get("chapter") or 0) < chapter), key=lambda e: int(e["chapter"]))
    if not rows:
        return ""
    recent = rows[-keep_full:] if keep_full else rows
    older = rows[: len(rows) - len(recent)]
    out = [lead_in]
    if older:
        out.append(fr["story_older_lead"])
        for e in older:
            text = clip(e.get("changed") or _first_sentence(e.get("happened")), c["changed"], f"events.{e['chapter']}", report)
            out.append(fr["story_older"].format(chapter=e["chapter"], text=sentence(text)))
    for e in recent:
        para = fr["story_chapter"].format(chapter=e["chapter"], happened=sentence(clip(e.get("happened"), c["happened"], f"events.{e['chapter']}", report)))
        if s(e.get("aim")):
            para += " " + fr["story_aim"].format(aim=sentence(e["aim"]))
        if s(e.get("changed")):
            para += " " + fr["story_changed"].format(changed=sentence(clip(e["changed"], c["changed"], f"events.{e['chapter']}.changed", report)))
        out.append(para)
    return "\n".join(out)


def render_story_so_far(events: list[dict], chapter: int, *, keep_full: int, report: Report | None = None) -> str:
    """Earlier chapters as short plain paragraphs. The latest `keep_full` are told in full; older ones shrink to their
    'changed' line (or the first sentence of what happened)."""
    return _history(events, chapter, keep_full, tx.prompt_text("frames")["story_lead"], report)


def render_history(events: list[dict], chapter: int, *, scope: str, keep_full: int, report: Report | None = None) -> str:
    """What happened and what changed in the chapters before `chapter`, in prose. The requests carry no separate shift list
    (the cards the page sends already include the shifts), so this record is the whole history. The writer is told the story so far;
    the planner is told what each chapter changed, since a plan moves forward from there, and the aim of a chapter whose event carries one."""
    _check_scope(scope)
    return _history(events, chapter, keep_full, tx.prompt_text("frames")[f"history_lead_{scope}"], report)


def render_earlier_beats(beats: list[dict]) -> str:
    fr = tx.prompt_text("frames")
    def row(b: dict) -> str:
        """One earlier chapter: where and when, then (when the beat has them) the tie and the rule or object it was about."""
        parts = [fr["planner_beat_item"].format(chapter=b.get("chapter"), where=bare(b.get("where")), when=bare(b.get("when_time")))]
        if bare(b.get("tie")):
            parts.append(fr["planner_beat_tie"].format(tie=bare(b.get("tie"))))
        if bare(b.get("pressure")):
            parts.append(fr["planner_beat_pressure"].format(pressure=bare(b.get("pressure"))))
        return " ".join(parts)

    rows = [row(b) for b in sorted(beats or [], key=lambda b: int(b.get("chapter") or 0))]
    if not rows:
        return ""
    return fr["planner_beats_lead"] + "\n" + "\n".join(rows)


# ---- The spotlight tie, the scene, a recorded change ----------------------------------------------------------------

def _check_scope(scope: str) -> None:
    if scope not in ("writer", "planner"):
        raise ValueError(f"scope must be 'writer' or 'planner', not {scope!r}")


def _brief(person: dict, *, report: Report | None, pick: str | None = None) -> str:
    """Who a person is and what drives them, in a few sentences of prose (the planner's wording)."""
    scope = "planner"
    c = tx.limits()["characters"]
    name = s(person.get("name"))
    pro = PRONOUNS.get(s(person.get("sex")), PRONOUNS["other"])
    parts = []
    if s(person.get("sketch")):
        parts.append(lead("characters", "sketch", scope, name=name, value=clip(person["sketch"], c["sketch"], f"{name}.sketch", report)))
    wants, one = _picked(_list_items(person, "wants", "text", c["want_item"], report), pick, scope, name, "wants")      # the same pick as the cast block shows
    if wants:
        spec = tx.field("characters", "wants", scope)
        parts.append(fill_lead(spec["lead_in_one"] if one and spec.get("lead_in_one") else spec["lead_in"], "; ".join(wants), {"name": name}))
    if s(person.get("fear")):
        parts.append(lead("characters", "fear", scope, name=name, themselves=pro["themselves"], value=clip(person["fear"], c["fear"], f"{name}.fear", report)))
    if s(person.get("flaw")):
        parts.append(lead("characters", "flaw", scope, name=name, their=pro["their"], value=clip(person["flaw"], c["flaw"], f"{name}.flaw", report)))
    return tidy(" ".join(sentence(p) for p in parts))


def render_spotlight(tie: dict, cast: list[dict], *, report: Report | None = None,
                     names: dict[str, str] | None = None, pick: str | None = None) -> str:
    """The spotlight tie in prose, for the planner: who stands toward whom, the bond, and the edge as what drives the person at the `from` end,
    then a short brief of each end that is in the cast. The ends are names (a tie from the page is turned into words first; or pass
    `names`, an id-to-name map, and any end given as an id is read through it). The writer has the tie in its plan line and its ties list,
    and the full portraits in its cast block."""
    c = tx.limits()["entanglements"]
    fr = tx.prompt_text("frames")
    names = names or {}
    cast_by_key = {}
    for person in cast or []:
        for key in (s(person.get("name")), s(person.get("id"))):
            if key:
                cast_by_key[key] = person

    def end(value) -> tuple[str, dict | None]:
        value = s(value)
        person = cast_by_key.get(value)
        shown = names.get(value) or (s(person.get("name")) if person else "") or value
        return shown, person

    tie_from, from_person = end(tie.get("tie_from"))
    tie_to, to_person = end(tie.get("tie_to"))
    bond = sentence(clip(tie.get("bond"), c["bond"], "tie.bond", report))
    edge = sentence(clip(tie.get("edge"), c["edge"], "tie.edge", report))
    tokens = {"tie_from": tie_from, "tie_to": tie_to, "bond": bond, "edge": edge}
    lines = [fill(fr["spotlight_tie"] if bond else fr["spotlight_tie_bare"], tokens)]
    if edge:
        lines[0] += " " + fill(fr["spotlight_drive"], tokens)
    briefs = []
    for person in (from_person, to_person):
        if person is not None and person not in [b[0] for b in briefs]:
            text = _brief(person, report=report, pick=pick)
            if text:
                briefs.append((person, text))
    if briefs:
        lines.append(fr["spotlight_brief_lead"])
        lines.extend(text for _, text in briefs)
    return "\n".join(lines)


def _names_of(people) -> list[str]:
    out = []
    for p in people or []:
        out.append(s(p.get("name")) if isinstance(p, dict) else s(p))
    return [n for n in out if n]


def _pressure_key(pressure: dict | None, kind: str) -> str | None:
    """What identifies a pressure of this `kind` among the world's items (a rule's statement, an object's name), or None for any other."""
    if not isinstance(pressure, dict) or pressure.get("kind") != kind:
        return None
    return s(pressure.get("statement" if kind == "rule" else "name")) or None


def pressure_element(pressure: dict | None, *, report: Report | None = None) -> str:
    """The pressure's rule or object in words and nothing else: a rule by its statement, cost and what follows its breaking, an object by its name, what it is and why it
    matters, clipped as one text. Empty when there is no pressure."""
    if not isinstance(pressure, dict) or pressure.get("kind") not in ("rule", "object"):
        return ""
    fr = tx.prompt_text("frames")
    w = tx.limits()["world"]
    if pressure["kind"] == "rule":
        element = fill(fr["pressure_rule"], {"statement": clip(pressure.get("statement"), w["rule_statement"], "pressure.statement", report),
                                            "cost": clip(pressure.get("cost"), w["rule_cost"], "pressure.cost", report),
                                            "when_broken": clip(pressure.get("when_broken"), w["rule_when_broken"], "pressure.when_broken", report)}, drop_first=True)
    else:
        element = fill(fr["pressure_object"], {"name": s(pressure.get("name")),
                                              "description": clip(pressure.get("description"), w["object_description"], "pressure.description", report),
                                              "significance": clip(pressure.get("significance"), w["object_significance"], "pressure.significance", report)},
                       drop_first=True)
    return clip(element, tx.limits()["pressure"]["element"], "pressure", report)


def pressure_kind(pressure: dict | None) -> str:
    """\"rule\" or \"object\" as the prompts say it, or \"\" when there is no pressure."""
    kind = pressure.get("kind") if isinstance(pressure, dict) else None
    return tx.prompt_text("frames")[f"pressure_kind_{kind}"] if kind in ("rule", "object") else ""


def render_pressure(pressure: dict | None, *, report: Report | None = None, scope: str = "planner") -> str:
    """The chapter's pressure: one sentence that makes the rule or object a part of the collision (by its kind; the writer's is a short one), then
    the element once, in words. Empty when there is no pressure."""
    element = pressure_element(pressure, report=report)
    if not element:
        return ""
    return tx.prompt_text("frames")[f"pressure_{'writer' if scope == 'writer' else 'line'}_{pressure['kind']}"] + "\n" + sentence(element)


def render_scene(beat: dict, *, scope: str, report: Report | None = None) -> str:
    """A beat in prose: the place, the time, who is on stage by name, the spotlight tie, the aim and the plan. Names, never ids:
    `cast` is a list of names (or of cards with a name) and `spotlight` is a sentence or a tie whose ends are names. The cast are the
    only people on stage; anyone else is a role. Writer: also told to begin mid-scene and to tell the plan as a living scene."""
    _check_scope(scope)
    c = tx.limits()["scene"]
    e = tx.limits()["entanglements"]
    fr = tx.prompt_text("frames")
    spot = beat.get("spotlight")
    if isinstance(spot, dict):
        spot = fill(fr["scene_spotlight_line"], {"tie_from": s(spot.get("tie_from")), "tie_to": s(spot.get("tie_to")),
                                                  "bond": clip(spot.get("bond"), e["bond"], "tie.bond", report)})
    cast = _names_of(beat.get("cast"))
    tokens = {
        "where": clip(beat.get("where"), c["where"], "beat.where", report),
        "when_time": clip(beat.get("when_time"), c["when_time"], "beat.when_time", report),
        "cast": join_names(cast),
        "spotlight": sentence(s(spot)),
        "aim": sentence(clip(beat.get("aim"), c["aim"], "beat.aim", report)),
        "plan": sentence(clip(beat.get("plan"), c["plan"], "beat.plan", report)),
    }
    parts = [fill(tx.field("outline", "beats")["item_template"], tokens, drop_first=True), render_pressure(beat.get("pressure"), report=report, scope=scope)]
    if cast:
        parts.append(fr["scene_minor_roles"])
    if scope == "writer":
        parts.append(fr["scene_writer_note"])
    return "\n".join(p for p in parts if p)


def _humanize(key: str) -> str:
    return s(key).replace("_", " ")


def _value_words(card: str, field: str, item_key: str | None, value: Any, names: dict) -> str:
    """One value of a patch as words: a list joined, an option turned into its explanatory sentence, an id turned into a name."""
    if isinstance(value, (list, tuple)):
        return ", ".join(x for x in (_value_words(card, field, item_key, v, names) for v in value) if x)
    text = s(value)
    spec = tx.schema_text(card)["fields"].get(field, {})
    if item_key:
        spec = spec.get("item_fields", {}).get(item_key, {})
    options = spec.get("options") or {}
    if text in options:
        return s(options[text].get("expand")) or text
    return s(names.get(text, text))


def render_shift(entry: dict, handles_or_names: dict[str, str] | None = None) -> str:
    """One shift entry (chapter, card, target, patch) as a sentence or two, per the template in shifts.yaml. `handles_or_names` maps
    ids to names, for the character and for items a list operation points at. A standalone helper: nothing calls it yet, because the
    requests carry the effective cards, with the shifts already folded in."""
    names = handles_or_names or {}
    card = s(entry.get("card"))
    fields_spec = tx.field("shifts", "entries")["item_fields"]
    fr = tx.prompt_text("frames")
    pieces = []
    for key, value in (entry.get("patch") or {}).items():
        field = _humanize(key)
        if isinstance(value, list) and all(isinstance(op, dict) and "op" in op for op in value):
            for op in value:
                values = "; ".join(bare(x) for x in (_value_words(card, key, k, v, names) for k, v in (op.get("values") or {}).items()) if x)
                old = bare(names.get(s(op.get("id")))) or fr["shift_unknown_item"]
                frame = {"add": "shift_add", "replace": "shift_replace", "remove": "shift_remove"}[op["op"]]
                pieces.append(sentence(fill(fr[frame], {"field": field, "values": values, "old": old}, drop_first=True) or field))
        else:
            pieces.append(sentence(fill(fr["shift_set"], {"field": field, "value": _value_words(card, key, None, value, names)}, drop_first=True)))
    target = s(entry.get("target"))
    tokens = {"beat": s(entry.get("beat", entry.get("chapter"))),
              "card": fields_spec["card"]["options"][card]["expand"] if card in fields_spec["card"]["options"] else card,
              "target": s(names.get(target, target)), "patch": " ".join(pieces)}
    return re.sub(r"\s+", " ", tidy(fill(tx.field("shifts", "entries")["item_template"], tokens))).strip()


# ---- Short forms and id-to-name helpers --------------------------------------------------------------

def render_person_brief(person: dict, *, report: Report | None = None) -> str:
    """One short paragraph: who, and what drives them."""
    c = tx.limits()["characters"]
    name = s(person.get("name"))
    she = PRONOUNS.get(s(person.get("sex")), PRONOUNS["other"])["tag"]
    wants = [clip(w.get("text"), c["want_item"], f"{name}.wants", report) for w in person.get("wants") or []]
    parts = [f"{name} ({she})."]
    if wants:
        parts.append(sentence("Wants: " + "; ".join(bare(w) for w in wants)))
    for key, label in (("fear", "Fear"), ("flaw", "Flaw")):
        if s(person.get(key)):
            parts.append(f"{label}: {sentence(clip(person[key], c[key], f'{name}.{key}', report))}")
    return " ".join(parts)


def names_by_id(related: dict) -> dict[str, str]:
    """Id to name for everything a card can link to, from the cards a fill or judge request carries."""
    world = related.get("world") or {}
    characters = related.get("characters") or []
    if isinstance(characters, dict):
        characters = [characters]
    out = {c["id"]: s(c.get("name")) for c in characters if c.get("id")}
    for key, label in (("places", "name"), ("objects", "name"), ("powers", "name"), ("rules", "statement")):
        out.update({i["id"]: s(i.get(label)) for i in world.get(key) or [] if i.get("id")})
    return out


def in_words(items: list[dict], extras: dict[str, dict], names: dict[str, str]) -> list[dict]:
    """Items whose link fields hold ids, with each id turned into the name it stands for."""
    out = []
    for item in items or []:
        row = dict(item)
        for key, spec in extras.items():
            if spec.get("ref") and key in row:
                value = row[key]
                row[key] = [names.get(v, v) for v in value] if isinstance(value, list) else names.get(value, value) if value else value
        out.append(row)
    return out
