"""The project (save-and-load) file: coverage of every card, a full save/load round trip, and its integrity rules."""
import json
import pytest
from pydantic import ValidationError
from helpers import *
from typing import get_args
from pulpermill.schema.project import (
    FillSource,
    Project, Chapter, CardNote, Lock, UserCard, CARD_FIELDS, PROJECT_RULES, SCHEMA_VERSION,
    ChangeLine, ChapterNote,
)
from pulpermill.schema.common import MAX_ITEMS

PROJECT_CHECKS = {"chapter_sequence", "chapter_markers", "links_resolve",
                  "required_if", "unique_across_items", "lock_target_exists"}
PROJECT_UNCAPPED = {"characters", "chapters", "card_notes", "fill_sources", "chapter_notes", "locks"}   # any number of characters, notes and locks


def sample(model):
    """Builds one valid instance by filling every required field with a plausible value."""
    return model(**{n: sample_value(f) for n, f in fields_of(model).items() if f.is_required()})


def sample_value(f):
    meta = f.json_schema_extra
    if meta["kind"] == "patch":
        return {"fear": "being left behind"}
    if is_list_field(f):
        return [sample(item_model(f))]
    if meta["kind"] in ("card", "snapshot"):
        return sample(f.annotation)
    if meta["input"] == "select-multiple":
        return ["x"]
    if options_of(f):
        return options_of(f)[0]
    return {"number": 1, "checkbox": False}.get(meta["input"], "x")


def test_every_registered_card_has_a_home_in_the_project():
    assert set(CARD_FIELDS) == set(CARDS)
    fields = fields_of(Project)
    for cid, name in CARD_FIELDS.items():
        meta = fields[name].json_schema_extra
        assert meta["kind"] == "card" and meta["card_of"] == cid, cid
        model = item_model(fields[name]) if is_list_field(fields[name]) else fields[name].annotation
        assert model is CARDS[cid][0], cid
    extra = set(fields) - set(CARD_FIELDS.values())
    assert extra == {"title", "schema_version", "output_language", "example_chapter", "card_notes", "fill_sources", "chapters", "locks",
                     "chapter_notes"}


def test_markers_and_links_know_the_shifts_record():
    rules = {r.id: r for r in PROJECT_RULES}
    assert rules["chapter_markers"].fields == ["chapters", "summary_events"]       # a written chapter needs its Events entry; shifts are optional
    assert "shifts" not in rules["chapter_markers"].fields and "optional" in rules["chapter_markers"].when
    assert "shifts" in rules["links_resolve"].fields
    assert fields_of(Project)["shifts"].json_schema_extra["card_of"] == "shifts"


def test_only_characters_chapters_notes_and_locks_are_uncapped_in_the_project():
    uncapped = {n for n, f in fields_of(Project).items() if is_list_field(f) and f.json_schema_extra.get("uncapped")}
    assert uncapped == PROJECT_UNCAPPED


def test_full_project_round_trips_through_json_with_ids_intact():
    p = sample(Project)
    p.schema_version = SCHEMA_VERSION
    back = Project.model_validate_json(p.model_dump_json())
    assert back == p
    assert back.id == p.id and back.characters[0].id == p.characters[0].id
    assert back.shifts.entries[0].id == p.shifts.entries[0].id and back.shifts.entries[0].patch == {"fear": "being left behind"}


@pytest.mark.parametrize("language", ["en", "zh"])
def test_the_output_language_is_saved_and_loaded_unchanged(language):
    p = sample(Project)
    p.output_language = language
    back = Project.model_validate_json(p.model_dump_json())
    assert back.output_language == language


def test_a_project_missing_a_card_is_rejected():
    data = sample(Project).model_dump()
    del data["world"]
    with pytest.raises(ValidationError):
        Project(**data)


def test_json_schema_can_be_exported_for_the_pipeline():
    schema = Project.model_json_schema()
    assert {"title", "style", "characters", "chapters"} <= set(schema["properties"])


def test_project_rules_are_well_formed():
    names = set(fields_of(Project))
    assert len({r.id for r in PROJECT_RULES}) == len(PROJECT_RULES)
    for r in PROJECT_RULES:
        assert r.severity == "block" and r.check in PROJECT_CHECKS and not r.needs_model, r.id
        assert set(r.fields) <= names and r.when, r.id
    assert {r.check for r in PROJECT_RULES} == PROJECT_CHECKS


def test_chapter_is_just_a_beat_link_and_text():
    assert set(fields_of(Chapter)) == {"beat", "text"}


def test_example_chapter_notes_and_locks_are_optional_so_a_bare_project_is_valid():
    p = sample(Project)
    assert p.example_chapter is None and p.card_notes == [] and p.locks == []
    fields = fields_of(Project)
    assert not any(fields[n].is_required() for n in ("example_chapter", "card_notes", "locks"))


def test_notes_and_locks_round_trip_with_ids_intact():
    p = sample(Project)
    char_id = p.characters[0].id
    p.example_chapter = "A whole chapter pasted in."
    p.card_notes = [CardNote(card="style", text="dry, noir"), CardNote(card="characters", character=char_id, text="a bee-keeping enforcer")]
    p.locks = [Lock(card="style"), Lock(card="characters", owner=char_id, field="wants", item="w1", part="text")]
    back = Project.model_validate_json(p.model_dump_json())
    assert back == p and back.card_notes[1].character == char_id and back.locks[1].part == "text"


def test_fill_choices_are_optional_default_on_and_round_trip():
    p = sample(Project)
    assert p.fill_sources == [] and not fields_of(Project)["fill_sources"].is_required()
    char_id = p.characters[0].id
    assert FillSource(card="style").example is True and FillSource(card="style").note is True
    p.fill_sources = [FillSource(card="world", example=False), FillSource(card="characters", character=char_id, note=False)]
    back = Project.model_validate_json(p.model_dump_json())
    assert back == p and back.fill_sources[1].character == char_id and back.fill_sources[0].note is True


def test_notes_and_locks_point_only_at_cards_the_user_fills_in():
    user_cards = {cid for cid, c in CARDS.items() if not c[4].get("hidden")}
    assert set(get_args(UserCard)) == user_cards
    assert fields_of(CardNote)["card"].json_schema_extra["input"] == "select"
    assert fields_of(Lock)["owner"].json_schema_extra["ref"] == ["characters"]
    assert fields_of(CardNote)["character"].json_schema_extra["ref"] == ["characters"]


def test_a_lock_reads_outside_in_and_only_the_card_is_required():
    required = {n for n, f in fields_of(Lock).items() if f.is_required()}
    assert required == {"card"}
    assert list(fields_of(Lock)) == ["card", "owner", "field", "item", "part", "by"]


# ---- What the model said ------------------------------------------------------------------------------------
VECTORS = json.loads((REPO / "tests" / "shared" / "contract-vectors.json").read_text(encoding="utf-8"))["project_notes"]
NOTE_MODELS = {"chapter_notes": ChapterNote}


def test_the_model_notes_are_optional_so_older_projects_still_load():
    p = sample(Project)
    assert p.chapter_notes == []
    fields = fields_of(Project)
    assert not any(fields[n].is_required() for n in NOTE_MODELS)


def test_notes_point_at_chapters_and_are_kept_one_per_target():
    assert fields_of(ChapterNote)["chapter"].json_schema_extra["ref"] == ["chapters"]
    rules = {r.id: r for r in PROJECT_RULES}
    assert "plan_note_unique" not in rules
    assert rules["chapter_note_unique"].params == {"fields": ["chapter"]}
    assert "chapter_notes" in rules["links_resolve"].fields and "plan_notes" not in rules["links_resolve"].fields


def test_the_notes_the_page_writes_are_valid_and_use_exactly_the_fields_the_schema_has():
    """The golden notes are also built by the page's own code (tests/web/modelnotes.test.mjs), so both sides agree on the shape."""
    def check(model, data):
        assert set(data) <= set(model.model_fields), (model.__name__, set(data) - set(model.model_fields))
        return model(**data)
    for entry in VECTORS["chapter_notes"]:
        note = check(ChapterNote, entry)
        for line in entry.get("changes", []):
            check(ChangeLine, line)
        assert len(note.warnings) == len(entry.get("warnings", []))


def test_notes_round_trip_inside_a_project_with_ids_intact():
    p = sample(Project)
    p.chapter_notes = [ChapterNote(**e) for e in VECTORS["chapter_notes"]]
    back = Project.model_validate_json(p.model_dump_json())
    assert back == p and back.chapter_notes[0].id == VECTORS["chapter_notes"][0]["id"]
