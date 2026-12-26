"""The `finish` call: after the last chapter, how the story left each person, one step per character. A step reads only what the chapters'
Events records say (never a chapter's text) and that one person's card, and answers with the fields the story changed: a single-value field as
its new value, a list field as the whole new list, so items can be added or dropped. Wording lives in text/en/finish.yaml.

A step has two attempts and then gives that person up: they are named in the reply's `failed` and the others still go through. Names, never
ids, reach the prompt, and the model never says who it is answering about: the step knows."""
import json
from typing import Any

from pulpermill.prompts import render as r
from pulpermill.prompts import textfiles as tx
from pulpermill.prompter.base import Flow, Step

from . import common

VERSION = "finish-2"
MAX_OUTPUT = 3000        # a whole card rewritten, every field at its cap, with room to spare
ATTEMPTS = 2             # then this person is reported as failed


def _lang(request: dict) -> str:
    names = common.load_text("finish")["languages"]
    code = str(request.get("language") or "en")
    return names.get(code) or names.get(code.split("-")[0]) or code


def _item(item: dict) -> dict:
    """A list item's words, without its id."""
    return {k: v for k, v in item.items() if k != "id" and r.s(v)}


def _sheet(person: dict, fields: list[str], factor: float) -> str:
    """The person's card: every field that may change and holds something, a list one item to a line."""
    w = common.load_text("finish")
    lines = [w["person_head"].format(name=r.s(person.get("name")), age=r.s(person.get("age")), sex=r.s(person.get("sex")))]
    for key in fields:
        value = person.get(key)
        if isinstance(value, list):
            items = [w["item_line"].format(text="; ".join(w["field_line"].format(key=k, value=common.clip(r.s(v), factor))
                                                          for k, v in _item(i).items())) for i in value if isinstance(i, dict)]
            if items:
                lines += [w["list_head"].format(key=key), *items]
        elif r.s(value):
            lines.append(w["field_line"].format(key=key, value=common.clip(r.s(value), factor)))
    return "\n".join(lines)


def _chapters(request: dict, factor: float) -> str:
    """Every chapter's events in order, as the writer's history frames tell them. A squeeze shortens each; none is dropped."""
    c = tx.limits()["events"]
    fr = tx.prompt_text("frames")
    out = []
    for e in sorted((e for e in request.get("events") or [] if isinstance(e, dict)), key=lambda e: int(e.get("chapter") or 0)):
        happened = common.clip(r.clip(e.get("happened"), c["happened"]), factor)
        para = fr["story_chapter"].format(chapter=e.get("chapter"), happened=r.sentence(happened))
        if r.s(e.get("changed")):
            para += " " + fr["story_changed"].format(changed=r.sentence(common.clip(r.clip(e["changed"], c["changed"]), factor)))
        out.append(para)
    return "\n".join(out)


def build_prompt(request: dict, person: dict, kit: Any, factor: float = 1.0) -> str:
    w = common.load_text("finish")
    setup = request.get("setup") or {}
    names = r.names_by_id({"characters": request.get("characters") or []})
    opening = [w["protagonist"].format(name=names.get(request.get("protagonist") or "", ""))]
    for key, line in (("normal", "opening_normal"), ("disruption", "opening_break")):
        if r.s(setup.get(key)):
            opening.append(r.sentence(w[line].format(value=common.clip(r.s(setup[key]), factor))))
    fields = list(kit.grammar.finish()["properties"])
    return "\n\n".join([
        w["role"],
        "\n".join(opening),
        w["chapters_lead"] + "\n" + _chapters(request, factor),
        w["person_lead"] + "\n\n" + _sheet(person, fields, factor),
        w["task"].format(name=r.s(person.get("name"))),
        w["rules"].format(fields=", ".join(fields)),
        w["finish_example"],
        w["format"].format(language=_lang(request)),
    ])


def changes(person: dict, value: dict) -> dict:
    """What the reply really changes: a field left blank, or returned as it already is, is not a change."""
    out = {}
    for key, new in value.items():
        old = person.get(key)
        if isinstance(new, list):
            new = [_item(i) for i in new if _item(i)]
            old = [_item(i) for i in old or []]
        if r.s(new) if isinstance(new, str) else new:
            if new != old:
                out[key] = new
    return out


class FinishFlow(Flow):
    def __init__(self, request: dict, kit: Any):
        self.request, self.kit = request, kit
        self.people = request.get("characters") or []
        self.notes = {"finish_failed": 0}

    def _step(self, person: dict) -> Step:
        def give_up():
            self.notes["finish_failed"] += 1
            return None
        return Step("finish", lambda f: build_prompt(self.request, person, self.kit, f), "json", MAX_OUTPUT, self.kit.grammar.finish(),
                    None, "structured", True, ATTEMPTS, give_up, squeezed=common.clip_cuts)

    def next(self, results):
        return self._step(self.people[len(results)]) if len(results) < len(self.people) else None

    def worst_case(self):
        return [self._step(person) for person in self.people]

    def reply(self, results):
        done = [(person, changes(person, value)) for person, value in zip(self.people, results) if value is not None]
        return {"characters": [{"id": person["id"], "changes": new} for person, new in done if new],
                "failed": [person["id"] for person, value in zip(self.people, results) if value is None]}


def build_flow(request, kit) -> Flow:
    return FinishFlow(request, kit)


def script(request: dict, kit: Any) -> list[str]:
    """What a fake engine must return for a valid reply: a new fear for the first person, nothing for the others."""
    return [json.dumps({"fear": "Now afraid of being the one who stays behind."} if n == 0 else {})
            for n, _ in enumerate(request.get("characters") or [])]
