"""The plan prompt with a story route (2026-12-18): byte-identical without one, and with one it says where the story is going."""
import copy
import json
from pathlib import Path

from pulpermill.prompter.mill import plan, context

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
    assert "where the story is going" in context.squeeze_cuts(request, 0.7)
    assert "where the story is going" not in context.squeeze_cuts(request, 0.85)


def test_the_brainstorm_and_the_decider_read_this_chapters_role_and_note():
    from pulpermill.prompter.mill import decide
    request = base()
    chapter = request["chapter"]
    routed = {**request, "route": [entry(chapter, "turn")]}
    brainstorm = plan.build_brainstorm_prompt(routed)
    assert "This chapter's part in the story is turn" in brainstorm and "The route's note for it: The ledger turns up." in brainstorm
    options = [(1, "One."), (2, "Two."), (3, "Three.")]
    order = [0, 1, 2]
    decider = decide.build_decide_prompt(routed, options, order)
    assert "This chapter's part in the story is turn" in decider and "The route's note for it: The ledger turns up." in decider
    assert "prefer the one that does that work" in decider
    # the plan itself names the role once and the note once (in the route block)
    assert plan.build_prompt(routed).count("The ledger turns up.") == 1
    # no route, or no entry for this chapter: nothing changes
    for other in ({**request, "route": []}, {**request, "route": [entry(chapter + 1)]}):
        assert plan.build_brainstorm_prompt(other).count("This chapter's part in the story") == 0
        assert decide.build_decide_prompt(other, options, order) == decide.build_decide_prompt(request, options, order)
