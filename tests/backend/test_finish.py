"""The end-of-story call's backend half: what the grammar lets a model write, and what assemble turns into the contract's reply. Driven with
the vectors' finish request and its characters."""
import json
from pathlib import Path

import pytest

from pulpermill.backend import assemble
from pulpermill.backend.handles import Handles
from pulpermill.backend.kit import Kit
from pulpermill.backend.shape import problems
from pulpermill.schema.shifts import shiftable_fields

REPO = Path(__file__).resolve().parents[2]
VECTORS = json.loads((REPO / "tests" / "shared" / "contract-vectors.json").read_text(encoding="utf-8"))["requests"]
REQUEST = next(r["data"] for r in VECTORS if r["name"] == "a finish request carries the summaries and the base characters")


def test_the_grammar_offers_every_field_that_may_change_and_requires_none():
    schema = Kit(REQUEST).grammar.finish()
    assert schema["type"] == "object" and schema["required"] == [] and schema["additionalProperties"] is False
    assert set(schema["properties"]) == {f["key"] for f in shiftable_fields("characters")}
    assert not {"name", "age", "sex", "appearance", "id"} & set(schema["properties"])


def test_a_list_is_written_whole_with_its_items_words_and_no_ids():
    schema = Kit(REQUEST).grammar.finish()
    wants = schema["properties"]["wants"]
    assert wants["minItems"] == 1 and set(wants["items"]["properties"]) == {"text"} and wants["items"]["required"] == ["text"]
    assert set(schema["properties"]["behaviors"]["items"]["required"]) == {"state", "tendency"}


def test_a_new_list_and_an_empty_answer_both_fit_the_grammar():
    schema = Kit(REQUEST).grammar.finish()
    assert problems({"wants": [{"text": "x"}, {"text": "y"}], "fear": "z"}, schema) == []
    assert problems({}, schema) == []
    assert problems({"name": "Suvi Two"}, schema)


def test_the_reply_is_built_by_call_name():
    person = {"id": "c0000001", "changes": {"fear": "x"}}
    reply = assemble.reply("finish", {"characters": [person], "failed": ["c0000002"]}, Handles(REQUEST))
    assert reply == {"ok": True, "characters": [person], "failed": ["c0000002"]}
