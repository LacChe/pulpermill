"""The route call: the prompt, the checks, the grammar, the ids in the reply and the flow on the fake engine. No model."""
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
from pulpermill.backend import runner  # noqa: E402
from pulpermill.backend.config import Config  # noqa: E402
from pulpermill.backend.engine import FakeEngine  # noqa: E402
from pulpermill.backend.engine.base import CancelFlag  # noqa: E402
from pulpermill.backend.kit import Kit  # noqa: E402
from pulpermill.backend.pipelines import RunContext  # noqa: E402
from pulpermill.prompter.mill import route  # noqa: E402
from pulpermill.prompter.mill.common import load_text  # noqa: E402

VECTORS = json.loads((ROOT / "tests/shared/contract-vectors.json").read_text())["requests"]


def request_of(**changes) -> dict:
    data = copy.deepcopy(next(v["data"] for v in VECTORS if v["valid"] and v["name"].startswith("a route request picks the tie")))
    data.update(changes)
    return data


def three_ties(request: dict) -> dict:
    first, second = request["cast"][0]["id"], request["cast"][1]["id"]
    request["cast"].append({**copy.deepcopy(request["cast"][0]), "id": "c0000003", "name": "Orin"})
    request["ties"] += [{"id": "t3000001", "tie_from": first, "tie_to": "c0000003", "bond": "rival", "edge": "to out-trade her"},
                        {"id": "t3000002", "tie_from": second, "tie_to": "c0000003", "bond": "neighbour", "edge": "to borrow a lamp"}]
    return request


def one_pair(request: dict) -> dict:
    """A world with one tie and no rule or object: the only pair there is."""
    request["ties"] = request["ties"][:1]
    request["pressure_options"] = []
    return request


def pick(chapter, tie=1, pressure=1, role="escalate", note="A step further."):
    out = {"chapter": chapter, "role": role, "note": note, "tie": tie}
    if pressure is not None:
        out["pressure"] = pressure
    return out


def run(request, *texts):
    kit = Kit(request)
    engine = FakeEngine()
    engine.script(*texts)
    ctx = RunContext(engine, CancelFlag(), [].append, Config())
    ctx.notes["call"] = "route"
    flow = route.build_flow(request, kit)
    return flow, flow.reply(runner.run_flow(ctx, flow, "en")), ctx, engine


def test_the_roles_are_the_contracts():
    assert route.ROLES == contract.ROUTE_ROLES


def test_the_request_asks_for_every_chapter_from_the_first_to_the_last():
    request = request_of(chapter=2, chapter_count=5)
    assert list(route.chapters_of(request)) == [2, 3, 4, 5]
    assert route.max_output(request) == route.BASE_OUTPUT + 4 * route.PER_CHAPTER


def test_the_prompt_lists_the_ties_and_the_rules_by_number_and_carries_no_id():
    request = three_ties(request_of(chapter=2, chapter_count=5))
    text = route.build_prompt(request)
    w = load_text("route")
    assert "1. " in text and "3. " in text
    assert "chapters 2 to 5" in text and "chapter 5" in text
    for role in route.ROLES:
        assert f"{role}: " in text
    assert "pressure (the number of the rule or object)" in text
    for ident in {t["id"] for t in request["ties"]} | {o["id"] for o in request["pressure_options"]} | {c["id"] for c in request["cast"]}:
        assert ident not in text
    assert w["task_last"].format(last=5) in text


def test_a_world_with_no_options_asks_for_ties_only():
    request = request_of(pressure_options=[])
    text = route.build_prompt(request)
    assert "(the number of the rule or object)" not in text and "tie (the number of the tie)." in text
    assert "pressure" not in route.grammar(request)["properties"]["picks"]["items"]["properties"]


def test_the_last_chapter_alone_gets_its_own_role_line():
    request = request_of(chapter=8, chapter_count=8)
    assert "the last one" in route.build_prompt(request)


def test_the_grammar_asks_for_one_pick_for_each_chapter_with_numbers_inside_the_lists():
    request = three_ties(request_of(chapter=2, chapter_count=4))
    g = route.grammar(request)
    assert g["properties"]["picks"]["minItems"] == g["properties"]["picks"]["maxItems"] == 3
    props = g["properties"]["picks"]["items"]["properties"]
    assert list(props)[:3] == ["chapter", "role", "note"]
    assert props["chapter"]["enum"] == [2, 3, 4] and props["tie"]["enum"] == [1, 2, 3, 4] and props["role"]["enum"] == list(route.ROLES)
    assert props["pressure"]["enum"] == list(range(1, len(request["pressure_options"]) + 1))


def good(request) -> dict:
    return json.loads(route.script(request, Kit(request))[0])


def test_the_script_is_a_valid_route_for_one_pair_two_pairs_and_many():
    for request in (request_of(), three_ties(request_of()), request_of(pressure_options=[]), one_pair(request_of()), request_of(chapter=5, chapter_count=5)):
        assert route.route_problem(request, good(request)) is None


def test_the_check_names_what_to_fix():
    request = three_ties(request_of(chapter=2, chapter_count=4))
    ok = {"picks": [pick(2, 1, 1, "setup"), pick(3, 2, 1, "turn"), pick(4, 3, 2, "payoff")]}  # four ties, two rules
    assert route.route_problem(request, ok) is None
    check = lambda picks: route.route_problem(request, {"picks": picks})
    assert "exactly 3 picks" in check(ok["picks"][:2])
    assert "in order" in check([ok["picks"][1], ok["picks"][0], ok["picks"][2]])
    assert "number from the lists" in check([*ok["picks"][:2], pick(4, 9, 1, "payoff")])
    assert "number from the lists" in check([*ok["picks"][:2], pick(4, 1, None, "payoff")])
    assert "one role" in check([*ok["picks"][:2], pick(4, 1, 2, "finale")])
    assert "note" in check([pick(2, 1, 1, "setup", note="  "), *ok["picks"][1:]])
    assert "note" in check([pick(2, 1, 1, "setup", note="x" * (route.NOTE_MAX + 1)), *ok["picks"][1:]])
    assert "Chapters 2 and 3 use the same" in check([pick(2, 1, 1), pick(3, 1, 1), ok["picks"][2]])
    assert "payoff or the climax" in check([*ok["picks"][:2], pick(4, 3, 2, "turn")])
    assert route.route_problem(request, "no") and route.route_problem(request, {"picks": "no"})


def test_a_pair_may_come_back_when_it_is_not_in_the_next_chapter_and_a_single_pair_world_may_repeat():
    request = three_ties(request_of(chapter=1, chapter_count=3))
    assert route.route_problem(request, {"picks": [pick(1, 1, 1, "setup"), pick(2, 2, 1, "turn"), pick(3, 1, 1, "climax")]}) is None
    one = one_pair(request_of(chapter=1, chapter_count=3))
    assert route.route_problem(one, {"picks": [pick(1, 1, None, "setup"), pick(2, 1, None), pick(3, 1, None, "payoff")]}) is None


def test_the_flow_turns_numbers_into_the_requests_ids_and_notes_the_counts():
    request = three_ties(request_of(chapter=2, chapter_count=4))
    options = request["pressure_options"]
    text = json.dumps({"picks": [pick(2, 4, 2, "setup", " Orin owes a lamp. "), pick(3, 1, 1, "turn"), pick(4, 1, 2, "payoff")]})
    flow, reply, ctx, engine = run(request, text)
    assert [p["chapter"] for p in reply["picks"]] == [2, 3, 4]
    assert reply["picks"][0] == {"chapter": 2, "spotlight": request["ties"][3]["id"], "pressure": options[1]["id"], "role": "setup", "note": "Orin owes a lamp."}
    assert reply["picks"][1]["spotlight"] == request["ties"][0]["id"]
    assert flow.notes == {"route_chapters": 3, "route_ties": 2, "route_pressures": 2}
    assert [p["step"] for p in ctx.notes["passes"]] == ["route"]


def test_a_refused_first_attempt_is_retried_once_and_a_second_refusal_fails_the_call():
    request = three_ties(request_of(chapter=2, chapter_count=3))
    bad = json.dumps({"picks": [pick(2, 1, 1), pick(3, 1, 1)]})                       # the same pair twice in a row, and no ending
    fine = json.dumps({"picks": [pick(2, 1, 1, "setup"), pick(3, 2, 1, "climax")]})
    _, reply, ctx, _ = run(request, bad, fine)
    assert len(reply["picks"]) == 2 and len(ctx.notes["passes"][0]["attempts"]) == 2
    with pytest.raises(Exception):
        run(request, bad, bad)


def test_the_replies_ids_are_the_requests_own_for_a_real_run_through_the_contract():
    request = three_ties(request_of(chapter=1, chapter_count=4))
    _, reply, _, _ = run(request, *route.script(request, Kit(request)))
    parsed = contract.REPLIES["route"].model_validate({"ok": True, **reply})
    ids = {t["id"] for t in request["ties"]}
    assert all(p.spotlight in ids for p in parsed.picks) and parsed.picks[-1].role == "payoff"
