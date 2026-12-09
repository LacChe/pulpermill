"""The generic runner: runs a prompter's Flow, one model call per Step, and everything mechanical around it.

- Before the first token, every step the flow may run (flow.worst_case()) is measured and squeezed to the fullest factor at which all
  of them fit; a call that cannot fit is answered `too_long` at once, not after the first step has been written.
- Two attempts per step unless the step asks for another number (`Step.attempts`). Each retry carries one short line about what was
  wrong with the attempt before it (not that reply itself). Then the step's `fallback()` value when it has one (marked in the run
  record and the trace), else `bad_output`. A reply fails when it is not valid JSON in the step's grammar (a reply cut off at max_output is one of these),
  when the step's own check says so, or when it is not in the language asked for.
- Stop (Cancelled) passes straight through and is never retried.
- Progress is `{name, index, of}`; the run record gets the prompter's name and version, the squeeze, and every step's attempts.
- The flow's reply, in the model's handles, is turned into the contract's reply by assemble.py."""
import logging
import time
from dataclasses import dataclass, field, replace
from typing import Any

from pulpermill.prompter.base import Flow, Step
from pulpermill.prompts import budget, tokens

from . import assemble, debuglog, flowlog, language as lang, shape, trace as tracelog
from .errors import BackendError
from .handles import Unresolved
from .kit import Kit
from .pipelines.context import RunContext

log = logging.getLogger("pulpermill")

MAX_ATTEMPTS = 2            # the default number of attempts; a Step says its own (Step.attempts)
PROBLEM_CHARS = 300
RETRY_LINE = ("Your previous reply could not be used: {problem}\n"
              "Reply again from the start, in exactly the format asked for above.")


class Unusable(Exception):
    """A reply that cannot be used; the message says why, in a line a model can act on."""


@dataclass
class Attempt:
    number: int
    constrained: bool
    seconds: float
    problem: str | None = None          # None when this attempt's reply was used
    run: dict | None = None             # the engine's own record (tokens, prefill and generation seconds), when it keeps one


@dataclass
class Result:
    value: Any
    measure: budget.Measure
    attempts: list[Attempt] = field(default_factory=list)
    fallback: bool = False              # True when the value is the step's fallback, not a reply

    @property
    def retried(self) -> bool:
        return len(self.attempts) > 1


def measure(ctx: RunContext, item: budget.Sized) -> budget.Measure:
    """How much of the context the prompt takes. Uses the page's own tokenizer files when they are installed (what the tests and the
    budgets are written against) and the engine's count when they are not."""
    if tokens.available():
        return budget.measure(item)
    return budget.Measure(item.name, ctx.engine.count_tokens(item.text), budget.input_limit(item.max_output), item.max_output)


def too_long(e: budget.PromptTooLong) -> BackendError:
    return BackendError("too_long", str(e))


def check_n_ctx(engine) -> None:
    """The prompts are sized to budgets.yaml's n_ctx; an engine loaded with another would let a prompt through that does not fit."""
    wanted, loaded = budget.budgets()["n_ctx"], (engine.info() or {}).get("n_ctx")
    if isinstance(loaded, int) and loaded != wanted:
        raise RuntimeError(f"The engine was loaded with n_ctx {loaded} but pulpermill/prompts/budgets.yaml says {wanted}. "
                           "Change both, on purpose, after measuring.")


def short(problem: str) -> str:
    one = " ".join(str(problem).split())
    return one if len(one) <= PROBLEM_CHARS else one[:PROBLEM_CHARS - 1].rstrip() + "…"


def fit(ctx: RunContext, flow: Flow) -> tuple[float, int]:
    """The squeeze at which every step the flow may run fits, and how many steps that is. Costs no inference."""
    steps = flow.worst_case()
    if not steps:
        return 1.0, 0
    try:
        _, factor, _ = budget.fit(lambda f: [budget.Sized(s.name, s.text(f), s.max_output) for s in steps],
                                  measurer=lambda item: measure(ctx, item))
    except budget.PromptTooLong as e:
        raise too_long(e) from None
    return factor, len(steps)


def _parser(step: Step, language: str | None):
    def parse(text: str):
        if step.kind == "text":
            if not text.strip():
                raise Unusable("the reply was empty")
            value, strings = text, text
        else:
            try:
                value = shape.parse_json(text)
            except ValueError as e:
                raise Unusable(str(e)) from None
            found = shape.problems(value, step.grammar)
            if found:
                raise Unusable(found[0])
            strings = None
        own = step.check(value) if step.check else None
        if own:
            raise Unusable(own)
        if step.language and language:
            wrong = lang.check(strings, language) if strings is not None else lang.check_value(value, language)
            if wrong:
                raise Unusable(f"{wrong}; write in the language the story is told in")
        return value
    return parse


def run_step(ctx: RunContext, step: Step, factor: float, language: str | None, progress: dict | None = None) -> Result:
    """One step through the two-attempt rule at the squeeze the call was fitted to."""
    prompt = step.text(factor)
    item = budget.Sized(step.name, prompt, step.max_output)
    m = measure(ctx, item)
    if not m.ok:
        raise too_long(budget.PromptTooLong(m))
    parse = _parser(step, language)
    result = Result(None, m)
    entry = {"step": step.name, "prompt_tokens": m.tokens, "attempts": []}
    ctx.notes.setdefault("passes", []).append(entry)       # the run's record: what ran, in order, and how each attempt went
    constrain_first = step.kind == "json" and ctx.config.constrain == "always"
    problem = None
    debug = debuglog.for_config(ctx.config)        # None unless the opt-in debug capture is on
    trace = tracelog.for_config(ctx.config)        # None unless the opt-in trace is on
    refused = 0
    for number in range(1, step.attempts + 1):
        ctx.cancel.raise_if_cancelled()
        current, sent = prompt, m
        if problem is not None:
            noted = prompt.rstrip() + "\n\n" + RETRY_LINE.format(problem=short(problem))
            with_note = measure(ctx, budget.Sized(step.name, noted, step.max_output))
            if with_note.ok:                                                         # a note that does not fit is left out
                current, sent = noted, with_note
        constrained = step.kind == "json" and (constrain_first or number > 1)
        flowlog.note_prompt(ctx, step, number, sent, factor)
        if progress:
            ctx.set_stage(progress)
        started = time.monotonic()
        text = ctx.engine.generate(current, step.max_output, constraint=step.grammar if constrained else None, cancel=ctx.cancel,
                                   params=ctx.config.sampling(step.sampling, language))
        attempt = Attempt(number, constrained, time.monotonic() - started, run=dict(getattr(ctx.engine, "last_run", None) or {}) or None)
        result.attempts.append(attempt)
        entry["attempts"].append({"constrained": constrained, "seconds": round(attempt.seconds, 2), "run": attempt.run})
        soft: list[str] = []
        if number == step.attempts and step.last_check:
            parse = _parser(replace(step, check=step.last_check), language)
        try:
            if trace is None:
                result.value = parse(text)
            else:
                with trace.capture() as soft:
                    result.value = parse(text)
            _trace(ctx, trace, step, attempt, current, text, None, soft, sent, factor)
            return result
        except Unusable as e:
            problem = attempt.problem = short(e)
            entry["attempts"][-1]["problem"] = problem
            refused += 1
            _trace(ctx, trace, step, attempt, current, text, str(e), [], sent, factor)
            if debug is not None:
                _capture(ctx, debug, step, attempt, str(e), text, current if refused == 1 else None)
    if step.fallback is None:
        raise BackendError("bad_output", problem or "")
    return _fallback(ctx, trace, step, result, entry, prompt, problem)


def _fallback(ctx: RunContext, trace: "tracelog.Trace | None", step: Step, result: Result, entry: dict, prompt: str, problem: str | None) -> Result:
    """Every attempt was refused and the step has a last resort: its value stands in. Marked in the run record (`fallback`) and as one more
    line in the trace (`fallback: true`, the next attempt number, no reply). A fallback that itself fails is a `bad_output` like any other."""
    try:
        result.value = step.fallback()
    except Exception as e:
        log.error("call=%s step=%s the fallback failed (%s)", ctx.notes.get("call"), step.name, type(e).__name__)
        raise BackendError("bad_output", problem or "") from None
    result.fallback = True
    entry["fallback"] = True
    log.warning("call=%s step=%s no reply could be used after %d attempts (%s); the step's fallback was used", ctx.notes.get("call"), step.name,
                len(result.attempts), problem)
    if trace is not None:
        try:
            trace.record(call=ctx.notes.get("call"), step=step.name, attempt=len(result.attempts) + 1, constrained=False, prompt=prompt, reply="",
                         used=True, problem=None, tokens=None, seconds=0.0, fallback=True)
        except Exception as e:
            log.warning("the trace could not record a fallback (%s)", type(e).__name__)
    return result


def _capture(ctx: RunContext, debug: "debuglog.DebugLog", step: Step, attempt: Attempt, problem: str, text: str, prompt: str | None) -> None:
    """One refused attempt into the debug file: the full problem line (not the shortened one), the raw reply and the output tokens.
    Never raises, whatever the engine or the disk does."""
    try:
        tokens = (attempt.run or {}).get("output_tokens")
        if tokens is None and isinstance(text, str):
            tokens = ctx.engine.count_tokens(text)
        debug.refused(call=ctx.notes.get("call"), step=step.name, attempt=attempt.number, constrained=attempt.constrained, problem=problem,
                      reply=text, tokens=tokens, prompt=prompt, first_of_step=prompt is not None)
    except Exception as e:
        log.warning("the debug capture could not record an attempt (%s)", type(e).__name__)


def _trace(ctx: RunContext, trace: "tracelog.Trace | None", step: Step, attempt: Attempt, prompt: str, text: str, problem: str | None,
           soft: list[str], sent: budget.Measure, factor: float) -> None:
    """One attempt, used (`problem` None) or refused, into the trace file, with the room its prompt took (`sent`) and, below squeeze 1.0, what the
    prompter says the squeeze cut. Never raises, whatever the engine, the prompter or the disk does."""
    if trace is None:
        return
    try:
        tokens = (attempt.run or {}).get("output_tokens")
        if tokens is None and isinstance(text, str):
            tokens = ctx.engine.count_tokens(text)
        room = {"tokens": sent.tokens, "limit": sent.limit, "headroom": sent.headroom, "squeeze": factor}
        if factor < 1.0 and step.squeezed:
            room["squeezed"] = step.squeezed(factor)
        trace.record(call=ctx.notes.get("call"), step=step.name, attempt=attempt.number, constrained=attempt.constrained, prompt=prompt,
                     reply=text, used=problem is None, problem=problem, tokens=tokens, seconds=attempt.seconds, soft=soft, room=room)
    except Exception as e:
        log.warning("the trace could not record an attempt (%s)", type(e).__name__)


def run_flow(ctx: RunContext, flow: Flow, language: str | None) -> list[Any]:
    """Fits the whole call, then runs the flow's steps in order. Returns the results, one per step."""
    factor, planned = fit(ctx, flow)
    ctx.notes["squeeze"] = factor
    results: list[Any] = []
    index = 1
    try:
        while (step := flow.next(results)) is not None:
            progress = {"name": step.name, "index": index, "of": planned if index <= planned else None}
            results.append(run_step(ctx, step, factor, language, progress).value)
            index += 1
    finally:                                                # for the flow log, a failed call's too
        if ctx.config.flow_path and hasattr(flow, "choices"):
            ctx.notes["choices"] = flow.choices()
    if getattr(flow, "notes", None):
        ctx.notes["flow"] = dict(flow.notes)
    return results


def run_call(request, ctx: RunContext) -> dict:
    """The contract's reply for one request, through the configured prompter."""
    req = request.model_dump()
    kit = Kit(req)
    ctx.notes["prompter"] = {"name": ctx.prompter.name, "version": ctx.prompter.version}
    ctx.notes["call"] = request.call            # kept for the debug capture; the run log's record builder does not read it
    ctx.notes["chapter"] = req.get("chapter")
    flow = ctx.prompter.flow(request.call, req, kit)
    results = run_flow(ctx, flow, request.language)
    try:
        return assemble.reply(request.call, flow.reply(results), kit.handles)
    except Unresolved as e:
        log.error("call=%s the prompter's reply could not be assembled: %s", request.call, e)
        raise BackendError("bad_output", "") from None
