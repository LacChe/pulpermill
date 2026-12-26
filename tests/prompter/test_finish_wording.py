"""The finish call (the end of the story): the prompt, the check, the fallback, and the whole call through the real server and runner on a scripted
fake engine (no model)."""
import copy
import json
import sys
from pathlib import Path

import pytest

pytest.importorskip("starlette")
pytest.importorskip("uvicorn")
pytest.importorskip("requests")

ROOT = Path(__file__).resolve().parents[2]
for sub in ("backend", "prompts"):
    sys.path.insert(0, str(ROOT / "tests" / sub))

from pulpermill import contract  # noqa: E402
from pulpermill.backend.config import Config  # noqa: E402
from pulpermill.backend.engine import FakeEngine  # noqa: E402
from pulpermill.backend.kit import Kit  # noqa: E402
from pulpermill.prompter import load_prompter  # noqa: E402
from pulpermill.prompter.mill import finish as fin  # noqa: E402
from pulpermill.prompts import budget, tokens  # noqa: E402
from server_harness import post, running, wait_idle  # noqa: E402

VECTORS = json.loads((ROOT / "tests/shared/contract-vectors.json").read_text())["requests"]
FINISHES = [v for v in VECTORS if v["valid"] and v["data"]["call"] == "finish"]
BASE = next(v["data"] for v in FINISHES if v["name"] == "a finish request carries the summaries and the base characters")


def request(**over) -> dict:
    return {**copy.deepcopy(BASE), **over}


def test_the_prompt_reads_the_summaries_and_one_card_by_name_and_not_by_id():
    r = request()
    text = fin.build_prompt(r, r["characters"][0], Kit(r))
    for needed in ("The story follows Suvi.", "Suvi kept the Archive and kept her counsel.", "A ledger went missing on the quay.",
                   "Chapter 1. Suvi hid the ledger in the quay stores and Marit found her there.", "By its end: Suvi now owes her mother an answer.",
                   "Chapter 2. Suvi told Marit where the ledger was", "By its end: Suvi has let her mother in.",
                   "Suvi (31, female)", "sketch: An archivist who keeps score.", "- text: To be left alone with the records",
                   "- state: When cornered; tendency: she goes quiet and counts", "fear: Being found out",
                   "sketch, wants, fear, flaw, values, behaviors, competence, vulnerability, speech, history",
                   "A field the story did not change is left out", "Write every value in English"):
        assert needed in text, needed
    for hidden in ("c0000001", "c0000002", "w0000001", "h0000001", "Ink on her cuffs", "appearance:", "Marit (58"):
        assert hidden not in text, hidden


def test_every_chapter_is_in_order_and_nothing_but_the_records_is_read():
    events = [{"chapter": n, "happened": f"Event number {n} took place.", "changed": f"Change number {n} stood."} for n in (3, 1, 2)]
    r = request(events=events)
    text = fin.build_prompt(r, r["characters"][0], Kit(r))
    assert text.index("Chapter 1.") < text.index("Chapter 2.") < text.index("Chapter 3.")
    assert "chapter_text" not in text and "Dusk came early" not in text


@pytest.mark.parametrize("language,name", [("zh", "Simplified Chinese"), ("de", "German")])
def test_the_values_are_asked_for_in_the_storys_language(language, name):
    r = request(language=language)
    assert f"Write every value in {name}" in fin.build_prompt(r, r["characters"][0], Kit(r))


def test_a_long_story_is_squeezed_but_the_task_stays_and_no_chapter_is_dropped():
    r = request(events=[{"chapter": n, "happened": "A long happening. " * 80, "changed": "A long change. " * 40} for n in range(1, 11)])
    big, small = fin.build_prompt(r, r["characters"][0], Kit(r), 1.0), fin.build_prompt(r, r["characters"][0], Kit(r), 0.3)
    assert len(small) < len(big)
    assert all(f"Chapter {n}." in small for n in range(1, 11)) and "A field the story did not change is left out" in small


def test_one_step_for_each_person_and_each_reads_only_that_persons_card():
    r = request()
    flow = fin.build_flow(r, Kit(r))
    steps = flow.worst_case()
    assert len(steps) == len(r["characters"]) == 2
    step = flow.next([])
    assert step.name == "finish" and step.kind == "json" and step.sampling == "structured" and step.language and step.attempts == 2
    first, second = (s.text(1.0) for s in steps)
    assert "Suvi (31, female)" in first and "Marit (" not in first and "Marit (" in second
    assert flow.next([{}, {}]) is None


def test_the_reply_holds_only_real_changes_and_names_who_failed():
    r = request()
    suvi = r["characters"][0]
    flow = fin.build_flow(r, Kit(r))
    same = {"fear": suvi["fear"], "wants": [{"text": w["text"]} for w in suvi["wants"]], "flaw": ""}
    assert flow.reply([same, {}]) == {"characters": [], "failed": []}
    wants = [{"text": suvi["wants"][0]["text"]}, {"text": "To be found"}]
    assert flow.reply([{**same, "wants": wants}, None]) == {"characters": [{"id": "c0000001", "changes": {"wants": wants}}], "failed": ["c0000002"]}


@pytest.mark.parametrize("vector", FINISHES, ids=lambda v: v["name"])
def test_every_finish_vector_is_answered_through_the_real_server_on_the_mill_prompter(vector):
    r = vector["data"]
    engine = FakeEngine()
    engine.script(*fin.script(r, Kit(r)))
    with running(config=Config(prompter="mill"), engine=engine, run=None) as (base_url, _):
        body = post(base_url, r).json()
        assert body["ok"] is True, body
        reply = contract.parse_reply("finish", body)
        assert [c.id for c in reply.characters] == ["c0000001"] and reply.failed == []
        assert wait_idle(base_url)
    assert engine.calls == len(r["characters"]) and engine.prompts[0].startswith("A story has been told from its first chapter to its last.")


def test_one_person_without_a_usable_reply_is_reported_and_the_others_go_through():
    r = request()
    engine = FakeEngine()
    engine.script("not json", "still not json", json.dumps({"fear": "x"}))
    with running(config=Config(prompter="mill"), engine=engine, run=None) as (base_url, _):
        body = post(base_url, r).json()
        assert body == {"ok": True, "characters": [{"id": "c0000002", "changes": {"fear": "x"}}], "failed": ["c0000001"]}
        assert wait_idle(base_url)
    assert engine.calls == 3


def test_the_version_follows_the_wording():
    assert "+finish:finish-2:" in load_prompter("mill").version


def test_the_largest_story_fits_the_budget():
    """Twelve chapters of long records and a big cast, every text at its cap: the prompt fits at some squeeze, as the runner needs."""
    if not tokens.available():
        pytest.skip("the Gemma tokenizer files are not installed")
    import story_sizes as cases
    big = request(characters=cases.inflate({"cast": copy.deepcopy(BASE["characters"])}, cast=12, chapters=1)["cast"],
                  events=[{"chapter": n, "happened": cases.prose(2400, n), "changed": cases.prose(2400, n + 3)} for n in range(1, 13)])
    big["protagonist"] = big["characters"][0]["id"]
    flow = fin.build_flow(big, Kit(big))
    steps = flow.worst_case()
    assert len(steps) == 12
    _, factor, _ = budget.fit(lambda f: [budget.Sized(s.name, s.text(f), s.max_output) for s in steps])
    assert 0 < factor <= 1.0
    assert budget.measure(budget.Sized("finish", steps[0].text(factor), steps[0].max_output)).ok
    ten = request(events=[{"chapter": n, "happened": cases.prose(1100, n), "changed": cases.prose(600, n)} for n in range(1, 11)])
    assert budget.measure(budget.Sized("finish", fin.build_prompt(ten, ten["characters"][0], Kit(ten)), fin.MAX_OUTPUT)).ok       # ten chapters at their caps fit as they are
