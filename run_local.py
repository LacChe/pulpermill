"""Runs the Pulpermill server on this computer, for this computer only.

    python run_local.py --fake     # canned replies: no model, no GPU
    python run_local.py            # the real model, from the model/ folder

The model file goes in model/ and the logs go to output/, both beside this script. Nothing is downloaded."""
import argparse
import importlib.util
import os
from pathlib import Path

from pulpermill.backend.config import ModelSettings
from pulpermill.backend.engine import FakeEngine, download
from pulpermill.backend.launch import launch
from pulpermill.backend.pipelines import run_canned

ROOT = Path(__file__).resolve().parent


def main(argv: list[str] | None = None, *, root: Path = ROOT, serve: bool = True) -> dict:
    parser = argparse.ArgumentParser(description="Run the Pulpermill server on this computer.")
    parser.add_argument("--fake", action="store_true", help="canned replies, with no model and no GPU")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--token", default=None, help="a shared secret the page must send; or set PULPERMILL_TOKEN")
    parser.add_argument("--debug", action="store_true", help="log refused replies (holds story text)")
    parser.add_argument("--trace", action="store_true", help="log every prompt and reply (holds story text)")
    parser.add_argument("--flow", action="store_true", help="log planner choices and prompt sizes (holds story text)")
    args = parser.parse_args(argv)

    model_dir, output_dir = root / "model", root / "output"
    output_dir.mkdir(exist_ok=True)
    overrides = {"directory": str(model_dir), "search_dirs": (str(model_dir),)}
    fake = {}
    if args.fake:
        fake = {"engine": FakeEngine(seconds_per_token=0.05, tokens_per_call=20), "run": run_canned}
    else:
        settings = ModelSettings(**overrides)
        if not download.find_existing(settings):
            parser.exit(1, f"No model file. Put {settings.file} in {model_dir}, or use --fake to run without a model.\n")
        if importlib.util.find_spec("llama_cpp") is None:
            parser.exit(1, "llama-cpp-python is not installed. Install a build that matches your GPU, or use --fake.\n")

    return launch(token=args.token or os.environ.get("PULPERMILL_TOKEN"), host="127.0.0.1", port=args.port, tunnel=None, serve=serve,
                  prompter="mill", overrides=overrides, log_path=str(output_dir / "pulpermill-runs.jsonl"),
                  debug=args.debug, trace=args.trace, flow=args.flow, **fake)


if __name__ == "__main__":
    main()
