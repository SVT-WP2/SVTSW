"""The same request gives the same reply in serve, call, run and the shell (tool contract, rule 4 of a tool).

serve runs the example tool in its own process (`ServeSession`), call too; run and the shell run in this process. The
replies are compared without their id. The shell prints a reply for people: its lines must be those of the reply of
serve.
"""

import json

import pytest
from conftest import TOOL

from svt_tool_kit.modes import reply_lines
from svt_tool_kit.modes.run import run_file
from svt_tool_kit.modes.shell import run_shell
from svt_tool_kit.replies import Reply

# A request in its forms: the typed params (serve, and a step of run as a map), the words of call, and the line of
# the shell and of a step of run.
CASES = [
    ("ShowStatus", {}, [], "ShowStatus"),
    ("Greet", {"who": "the bench", "times": 2}, ["who=the bench", "times=2"], 'Greet who="the bench" times=2'),
    (
        "_Echo",
        {"text": "a b", "number": 1.5, "count": 3, "flag": True, "options": {"k": [1, 2]}, "items": [1, "x"], "colour": "red", "file": "C:\\data\\flow.yaml"},
        ["text=a b", "number=1.5", "count=3", "flag=true", 'options={"k": [1, 2]}', 'items=[1, "x"]', "colour=red", "file=C:\\data\\flow.yaml"],
        '_Echo text="a b" number=1.5 count=3 flag=true options=\'{"k": [1, 2]}\' items=\'[1, "x"]\' colour=red file=C:\\data\\flow.yaml',
    ),
    ("_Echo", {"number": 100, "count": 4.0, "level": 10, "mode": "fast"}, ["number=100", "count=4.0", "level=10", "mode=fast"], "_Echo number=100 count=4.0 level=10 mode=fast"),
    ("_Echo", {"name": "a test", "text": "Ωµ✅"}, ['{"name": "a test", "text": "Ωµ✅"}'], '_Echo {"name": "a test", "text": "Ωµ✅"}'),
    ("_Progress", {}, [], "_Progress"),
    ("_Print", {"text": "x"}, ["text=x"], "_Print text=x"),
    ("_Fail", {}, [], "_Fail"),
    ("_Fail", {"code": 409}, ["code=409"], "_Fail code=409"),
    ("Greet", {"who": "nobody"}, ["who=nobody"], "Greet who=nobody"),
    ("Measure", {"channel": 2}, ["channel=2"], "Measure channel=2"),
]

# Not through run: run checks every step first and does not start (exit code 2).
NOT_IN_RUN = [
    ("_Echo", {"number": "far"}, ["number=far"], "_Echo number=far"),
    ("_Echo", {"colour": "purple"}, ["colour=purple"], "_Echo colour=purple"),
    ("_Echo", {"items": "[1"}, ["items=[1"], "_Echo items=[1"),
    ("_Wait", {}, [], "_Wait"),
    ("Measure", {"channel": 3, "volts": 6}, ["channel=3", "volts=6"], "Measure channel=3 volts=6"),
    ("Nope", {}, [], "Nope"),
]


def without_id(reply: dict) -> dict:
    return {key: value for key, value in reply.items() if key != "id"}


@pytest.fixture
def serve_replies(serve_session):
    session = serve_session()

    def replies(requests):
        return [without_id(session.request(command, params)[0]) for command, params in requests]

    return replies


def call_reply(call_tool, command, words):
    result = call_tool(command, *words)
    assert result.returncode in (0, 1), result.stderr
    return json.loads(result.stdout.decode("utf-8"))


def run_replies(tmp_path, config, step):
    path = tmp_path / "step.json"
    path.write_text(json.dumps([step]), encoding="utf-8")
    replies = []
    run_file(TOOL, path, config, on_reply=lambda number, request, reply: replies.append(reply.to_dict()))
    assert len(replies) == 1
    return replies[0]


def shell_lines(config, line):
    """The lines of the shell for one line: between the banner and the reply of exit, without the progress lines."""
    out = []
    lines = iter([line, "exit"])
    run_shell(TOOL, config, read_line=lambda prompt: next(lines), write=out.append)
    assert out[-1] == "OK Shutting down"
    return [text for text in out[1:-1] if not text.startswith("progress: ")]


def as_lines(reply: dict) -> list[str]:
    return reply_lines(Reply(id=None, status=reply["status"], data=reply.get("data"), error=reply.get("error")))


def test_call_run_shell_and_serve_give_the_same_replies(tmp_path, config, call_tool, serve_replies):
    served = serve_replies([(command, params) for command, params, _, _ in CASES])
    for (command, params, words, line), from_serve in zip(CASES, served):
        from_call = call_reply(call_tool, command, words)
        from_line = run_replies(tmp_path, config, line)
        from_map = run_replies(tmp_path, config, {"command": command, "params": params})
        assert from_call == from_line == from_map == from_serve, command
        assert shell_lines(config, line) == as_lines(from_serve), command
    # The cases cover both results.
    assert {reply["status"] for reply in served} == {"Success", "Error"}


def test_call_shell_and_serve_give_the_same_errors(config, call_tool, serve_replies):
    served = serve_replies([(command, params) for command, params, _, _ in NOT_IN_RUN])
    for (command, params, words, line), from_serve in zip(NOT_IN_RUN, served):
        assert from_serve["error"]["code"] in (400, 404)
        assert shell_lines(config, line) == as_lines(from_serve), command
        if command == "Nope":
            # call refuses a command that the tool does not have before anything runs: exit code 2, no reply line.
            assert call_tool(command, *words).returncode == 2
            continue
        assert call_reply(call_tool, command, words) == from_serve
