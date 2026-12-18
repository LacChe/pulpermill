"""The plan prompt with a story route (2026-12-18): byte-identical without one, and with one it says where the story is going."""
import copy
import json
from pathlib import Path

from pulpermill.prompter.mill import plan

ROOT = Path(__file__).resolve().parents[2]
VECTORS = json.loads((ROOT / "tests/shared/contract-vectors.json").read_text())["requests"]


def base() -> dict:
    request = copy.deepcopy(next(v["data"] for v in VECTORS if v["valid"] and v["name"] == "a plan request"))
    request["earlier_events"] = []
    return request


def entry(chapter, role="escalate", pressure="Debts are written, never spoken"):
    return {"chapter": chapter, "tie": "Suvi and Marit", "pressure": pressure, "role": role, "note": "The ledger turns up."}


def test_the_prompts_are_identical_without_a_route():
    request = base()
    plain = plan.build_prompt(request)
    assert plan.build_prompt({**request, "route": []}) == plain
    assert "Where the story is going" not in plain and "The next chapter is about" not in plain
    assert plan.build_brainstorm_prompt({**request, "route": []}) == plan.build_brainstorm_prompt(request)


def test_a_route_adds_the_block_the_role_and_the_next_chapter():
    request = base()
    chapter = request["chapter"]
    routed = {**request, "route": [entry(chapter, "turn"), entry(chapter + 1, "payoff", None), entry(chapter + 9)]}
    text = plan.build_prompt(routed)
    assert "## Where the story is going" in text
    assert "(this chapter): turn" in text and f"Chapter {chapter + 1}: payoff" in text
    assert f"Chapter {chapter + 9}" not in text                        # only this chapter and the next three
    assert "The next chapter is about Suvi and Marit." in text
    assert "This chapter's part in the story is turn" in text


def test_a_squeeze_drops_the_route_after_the_pressure_sentence():
    request = {**base(), "route": [entry(base()["chapter"])]}
    assert "Where the story is going" in plan.build_prompt(request, 1.0)
    assert "Where the story is going" in plan.build_prompt(request, 0.85)
    assert "Where the story is going" not in plan.build_prompt(request, 0.7)
    assert "where the story is going" in plan.squeeze_cuts(request, 0.7)
    assert "where the story is going" not in plan.squeeze_cuts(request, 0.85)
