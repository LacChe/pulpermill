"""run_local.py: the server on the writer's own computer, with the model in model/ and the logs in output/."""
import sys
from pathlib import Path

import pytest

try:
    import uvicorn  # noqa: F401
    import requests
except ImportError:
    pytest.skip("uvicorn and requests are needed", allow_module_level=True)

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

import run_local  # noqa: E402
from pulpermill.backend.config import ModelSettings  # noqa: E402
from server_harness import free_port  # noqa: E402


def test_the_folders_are_in_the_repository():
    assert (ROOT / "model" / "for model").is_file() and (ROOT / "output" / "for output").is_file()


def test_fake_mode_answers_on_this_computer_only_and_logs_to_output(tmp_path):
    port = free_port()
    out = run_local.main(["--fake", "--port", str(port), "--token", "s3cret"], root=tmp_path, serve=False)
    try:
        assert out["config"].host == "127.0.0.1" and out["url"] is None
        url, headers = f"http://127.0.0.1:{port}/api", {"x-pulpermill-token": "s3cret"}
        assert requests.post(url, json={"call": "status"}, headers=headers).json() == {"ok": True, "state": "idle"}
        assert Path(out["config"].log_path) == tmp_path / "output" / "pulpermill-runs.jsonl"
        assert Path(out["config"].log_path).is_file()
    finally:
        out["server"].should_exit = True


def test_a_real_run_without_a_model_stops_and_downloads_nothing(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(run_local, "launch", lambda **kwargs: pytest.fail("nothing may start without a model"))
    with pytest.raises(SystemExit) as stop:
        run_local.main([], root=tmp_path)
    assert stop.value.code == 1
    message = capsys.readouterr().err
    assert ModelSettings().file in message and str(tmp_path / "model") in message


def test_a_real_run_uses_the_model_folder(tmp_path, monkeypatch):
    (tmp_path / "model").mkdir()
    (tmp_path / "model" / ModelSettings().file).write_bytes(b"model")
    given = {}
    monkeypatch.setattr(run_local.importlib.util, "find_spec", lambda name: object())
    monkeypatch.setattr(run_local, "launch", lambda **kwargs: given.update(kwargs) or {})
    run_local.main([], root=tmp_path)
    folder = str(tmp_path / "model")
    assert given["overrides"] == {"directory": folder, "search_dirs": (folder,)}
    assert given["host"] == "127.0.0.1" and given["tunnel"] is None and "engine" not in given
