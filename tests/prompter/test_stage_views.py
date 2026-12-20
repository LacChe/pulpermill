"""Each planning step gets a card value only if its own task reads it (the `stages` table of plan.yaml). The select and route steps choose a tie
and a rule or object, so they read the protagonist and the story so far; the decider reads the setup and the story so far; the brainstorm and
the plan read every section."""
import copy
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import pytest  # noqa: E402

from pulpermill.prompter.mill import decide, plan, route, select  # noqa: E402
from test_coverage_support import PLAN, asking_to_choose, routing, sections  # noqa: E402
from test_decide_flow import OPTIONS  # noqa: E402

ALL = ["The tone of the story", "Who the story follows", "The people", "The world", "The tie in the spotlight", "The story so far",
       "Where the story is going", "Your task"]
CHOOSING = ["Who the story follows", "The protagonist", "The story so far"]


def whole_story() -> dict:
    """The plan request with a tone and a route, so that every section has something to show."""
    request = copy.deepcopy(PLAN)
    request["style"] = {**request["style"], "genre": "cozy mystery"}
    request["route"] = [{"chapter": 4, "tie": "Suvi and Marit", "pressure": None, "role": "escalate", "note": "The ledger turns up."}]
    return request


def headings(prompt: str) -> list[str]:
    return list(sections(prompt))[:-1]               # without the last, which is the task (select and route add their lists before it)


def test_select_reads_the_protagonist_and_the_story_so_far_only():
    prompt = select.build_select_prompt(asking_to_choose(whole_story()))
    assert headings(prompt) == [*CHOOSING, "The combinations you may choose from"]


def test_route_reads_the_protagonist_and_the_story_so_far_only():
    prompt = route.build_prompt(routing(whole_story()))
    assert headings(prompt)[:3] == CHOOSING
    assert "The people" not in headings(prompt) and "The world" not in headings(prompt)


def test_the_decider_reads_the_setup_and_the_story_so_far_only():
    prompt = decide.build_decide_prompt(whole_story(), OPTIONS, [0, 1, 2])
    assert headings(prompt)[:2] == ["Who the story follows", "The story so far"]
    assert headings(prompt)[2:] == ["The options to judge"]


@pytest.mark.parametrize("build", [plan.build_brainstorm_prompt, plan.build_prompt])
def test_the_brainstorm_and_the_plan_read_every_section(build):
    assert headings(build(whole_story())) == ALL[:-1]


def test_select_and_route_show_the_protagonist_card_and_no_other_person():
    protagonist, other = (PLAN["cast"][i]["sketch"] for i in (0, 1))
    for prompt in (select.build_select_prompt(asking_to_choose(whole_story())), route.build_prompt(routing(whole_story()))):
        assert protagonist in prompt and other not in prompt


def story_with_a_bystander() -> dict:
    """The whole story with a third person who is at no end of the spotlight tie, and texture on everyone."""
    request = whole_story()
    texture = {"competence": "Reads a ledger upside down.", "vulnerability": "Cannot refuse a favour.", "history": "Left the harbour at nineteen."}
    request["cast"] = [{**p, **texture} for p in request["cast"]]
    request["cast"].append({"id": "c0000003", "name": "Pekka", "sex": "male", "sketch": "The ferryman.", **texture})
    return request


def test_the_brainstorm_reads_the_protagonist_and_the_tie_ends_without_texture_and_the_plan_reads_everyone_with_it():
    request = story_with_a_bystander()
    brainstorm, chosen = plan.build_brainstorm_prompt(request), plan.build_prompt(request)
    assert "Suvi" in brainstorm and "Marit" in brainstorm and "The ferryman." not in brainstorm
    assert "Good at:" not in brainstorm and "Background:" not in brainstorm and "Vulnerable to:" not in brainstorm
    assert "The ferryman." in chosen and "Good at:" in chosen and "Background:" in chosen and "Vulnerable to:" in chosen


def test_the_world_lists_no_rules_or_things_and_only_the_plan_reads_the_era_and_daily_life():
    request = story_with_a_bystander()
    world = request["world"]
    brainstorm, chosen = plan.build_brainstorm_prompt(request), plan.build_prompt(request)
    for prompt in (brainstorm, chosen):
        assert world["rules"][0]["statement"] not in prompt and world["objects"][0]["description"] not in prompt
        assert world["places"][0]["name"] in prompt
    assert world["era_and_technology"] not in brainstorm and world["everyday_life"] not in brainstorm
    assert world["era_and_technology"] in chosen and world["everyday_life"] in chosen


def test_the_tie_list_is_left_to_the_spotlight_and_only_the_holdings_that_touch_an_end_stay():
    request = story_with_a_bystander()
    prompt = plan.build_prompt(request)
    assert request["ties"][0]["bond"] in prompt and prompt.count(request["ties"][0]["edge"]) == 1      # the tie shows once, in the spotlight
    assert "Ties and holdings" not in sections(prompt)                                                    # the holding is the board's, and the board is no end of this tie
    on_board = {**request, "spotlight": request["ties"][1]["id"]}
    assert "Ties and holdings" in sections(plan.build_prompt(on_board))
