"""The opt-in flow log: choices and prompt sizes, one line per call."""
import json

from pulpermill.backend import flowlog, runner
from pulpermill.backend.config import Config
from pulpermill.backend.engine.fake import FakeEngine
from pulpermill.prompter.mill import plan
from tests.prompter.test_select import choose_request, Kit, RunContext, CancelFlag


def test_a_plan_call_whose_select_fails_records_the_default_pair_and_every_prompt(tmp_path):
    path = tmp_path / "flow.jsonl"
    request = choose_request()
    engine = FakeEngine()
    engine.script("no", "no")                   # select fails twice
    ctx = RunContext(engine, CancelFlag(), [].append, Config(flow_path=str(path)))
    flow = plan.build_flow(request, Kit(request))
    try:
        runner.run_flow(ctx, flow, "en")
    except Exception:
        pass                                    # the script ends here: a failed call is logged too
    flowlog.write(str(path), "plan", "bad_output", ctx.notes)
    row = json.loads(path.read_text(encoding="utf-8"))
    assert row["choices"]["how"] == "page_default" and row["choices"]["random"] and row["choices"]["used"]["tie_id"] == request["spotlight"]
    assert [p["step"] for p in row["prompts"]][:2] == ["select", "select"]
    assert all(0 < p["tokens"] <= p["limit"] for p in row["prompts"])


def test_it_is_off_by_default_and_a_bad_path_does_not_raise(tmp_path):
    assert Config().flow_path is None
    flowlog.write(None, "plan", "ok", {})
    flowlog.write(str(tmp_path / "missing" / "flow.jsonl"), "plan", "ok", {})
