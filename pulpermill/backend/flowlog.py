"""The opt-in flow log: one JSON line per call, saying what the planner's choosing came to and how full each prompt was.

    {at, call, chapter, result, squeeze, choices?, prompts: [{step, attempt, tokens, limit, percent, squeezed}]}

`choices` (plan calls) is PlanFlow.choices(): the combinations picked, the one used, how it was settled and whether that was by chance.
`squeezed` lists what the squeeze left out of that prompt (empty at squeeze 1.0).

Off by default (`Config.flow_path` is None). The choices are in the story's own words, so do not share or commit the file.
Writing it never fails a call."""
import json
import logging
import time

log = logging.getLogger("pulpermill")


def note_prompt(ctx, step, attempt: int, sent, factor: float) -> None:
    """Keeps the size of one attempt's prompt (`sent`, a budget.Measure) for the call's line."""
    if not ctx.config.flow_path:
        return
    try:
        cut = step.squeezed(factor) if factor < 1.0 and step.squeezed else []
        ctx.notes.setdefault("prompt_sizes", []).append({"step": step.name, "attempt": attempt, "tokens": sent.tokens, "limit": sent.limit,
                                                         "percent": round(100 * sent.tokens / sent.limit, 1), "squeezed": cut})
    except Exception as e:
        log.warning("the flow log could not size a prompt (%s)", type(e).__name__)


def write(path: str | None, call: str, result: str, notes: dict) -> None:
    """Appends the call's line. `result` is "ok" or an error kind; `notes` is ctx.notes."""
    if not path:
        return
    try:
        row = {"at": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z", "call": call, "chapter": notes.get("chapter"), "result": result,
               "squeeze": notes.get("squeeze")}
        if notes.get("choices"):
            row["choices"] = notes["choices"]
        row["prompts"] = notes.get("prompt_sizes", [])
        with open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
    except Exception as e:
        log.warning("the flow log %s could not be written (%s)", path, type(e).__name__)
