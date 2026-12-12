"""The engine: the path of every request of every mode."""

import asyncio
import contextlib
import dis
import inspect
import io
import itertools
import logging
import sys

import pytest
from conftest import TOOL, config_of, new_tool

import example_tool
from svt_tool_kit import Level, Param, cli
from svt_tool_kit.engine import Engine, Request, interruption, resolve, run_steps, validate
from svt_tool_kit.events import MemorySink
from svt_tool_kit.modes.call import call
from svt_tool_kit.modes.run import run_file
from svt_tool_kit.modes.serve import serve
from svt_tool_kit.modes.shell import run_shell
from svt_tool_kit.replies import Reply, ToolError


def error_of(reply: Reply) -> tuple[int, str]:
    assert reply.status == "Error", reply
    return reply.error["code"], reply.error["message"]


def temp_tool(*commands, snapshot=None, shutdown=()):
    """A tool of one test with the given commands: (name, function, options) each."""
    tool = new_tool()
    for name, func, options in commands:
        options = {"summary": "A test", "level": Level.DEVELOPER, **options}
        tool.command(name=name, **options)(func)
    if snapshot is not None:
        tool.snapshot(snapshot)
    for hook in shutdown:
        tool.on_shutdown(hook)
    return tool


def engine_of(tool, sink=None):
    return Engine(tool, events=sink if sink is not None else MemorySink())


# 1. Not a command of the tool


def test_unknown_command(engine):
    assert error_of(engine.execute(Request(command="Nope"))) == (404, "Nope is not a command of example-tool")


def test_a_command_name_is_taken_as_given(engine):
    assert error_of(engine.execute(Request(command="showstatus")))[0] == 404
    assert error_of(engine.execute(Request(command=" ShowStatus")))[1] == " ShowStatus is not a command of example-tool"


def test_resolve_and_validate_need_no_engine():
    assert resolve(TOOL, "ShowStatus").name == "ShowStatus"
    with pytest.raises(ToolError) as e:
        validate(TOOL, Request(command="Sleep", params={"seconds": 1}))
    assert e.value.code == 404
    spec, params = validate(TOOL, Request(command="Greet", params={"who": "world"}))
    assert (spec.name, params) == ("Greet", {"who": "world", "times": 1})


# The context


def test_a_context_is_ignored_and_logged(engine, caplog):
    caplog.set_level(logging.DEBUG, logger="svt_tool_kit.engine")
    with_context = engine.execute(Request(id="7", command="_Echo", params={"count": 1}, context={"device": {"id": 5}}))
    without = engine.execute(Request(id="7", command="_Echo", params={"count": 1}))
    assert with_context == without
    assert any(r.levelno == logging.DEBUG and "context" in r.getMessage() and '"device"' in r.getMessage() for r in caplog.records)


# 2. Parameters and the precheck


def test_a_parameter_error_is_400(engine):
    assert error_of(engine.execute(Request(command="_Echo", params={"number": "far"}))) == (400, "Invalid type for 'number': expected number")
    assert error_of(engine.execute(Request(command="_Echo", params={"user": "someone"}))) == (400, "Unknown parameter 'user' for _Echo")


def test_the_precheck_refuses_with_its_code(engine):
    assert error_of(engine.execute(Request(command="Measure", params={"channel": 3, "volts": 6}))) == (400, "Channel 3 takes at most 5 V")
    with pytest.raises(ToolError) as e:
        validate(TOOL, Request(command="Measure", params={"channel": "3", "volts": "6"}))
    assert e.value.code == 400


@pytest.mark.parametrize("code", [400, 404, 409, 500, 503])
def test_a_tool_error_of_the_precheck_keeps_its_code(code):
    def precheck(text):
        raise ToolError(code, "Refused by the precheck")

    ran = []
    tool = temp_tool(("Checked", lambda ctx, text: ran.append(1) or {}, {"params": {"text": Param("string")}, "precheck": precheck}))
    assert error_of(engine_of(tool).execute(Request(command="Checked"))) == (code, "Refused by the precheck")
    assert ran == []


def test_a_fault_of_the_precheck_is_500_in_every_mode(tmp_path, log_file, capsys, caplog):
    def broken(text):
        raise RuntimeError("a bug of the precheck")

    tool = temp_tool(("BrokenPrecheck", lambda ctx, text: {"message": "ran"}, {"params": {"text": Param("string")}, "precheck": broken}))
    caplog.set_level(logging.ERROR, logger="svt_tool_kit.engine")
    assert engine_of(tool).execute(Request(command="BrokenPrecheck")).error == {"code": 500, "message": "BrokenPrecheck failed: a bug of the precheck"}
    assert "Traceback" in caplog.text
    flow = tmp_path / "flow.json"
    flow.write_text('["BrokenPrecheck"]', encoding="utf-8")
    assert run_file(tool, flow, config_of(log_file, tool)) == 2
    assert "BrokenPrecheck failed: a bug of the precheck" in capsys.readouterr().err


def test_ctrl_c_in_a_precheck_is_ctrl_c():
    def interrupted(text):
        raise KeyboardInterrupt

    tool = temp_tool(("Interrupted", lambda ctx, text: {}, {"params": {"text": Param("string")}, "precheck": interrupted}))
    with pytest.raises(KeyboardInterrupt):
        engine_of(tool).execute(Request(command="Interrupted"))


def test_ctrl_c_behind_another_error_of_a_precheck_is_ctrl_c():
    """An interrupt that a lock of a library turns into another error is still Ctrl+C: not the 500 of a fault."""

    def precheck(text):
        try:
            raise KeyboardInterrupt
        except KeyboardInterrupt:
            raise RuntimeError("release unlocked lock")

    tool = temp_tool(("Behind", lambda ctx, text: {}, {"params": {"text": Param("string")}, "precheck": precheck}))
    with pytest.raises(KeyboardInterrupt):
        engine_of(tool).execute(Request(command="Behind"))
    with pytest.raises(KeyboardInterrupt):
        validate(tool, Request(command="Behind"))


# 3. and 4. The command and its data


def test_an_exception_gives_500_and_the_traceback_in_the_log(engine, caplog):
    caplog.set_level(logging.ERROR, logger="svt_tool_kit.engine")
    reply = engine.execute(Request(id="x", command="_Fail"))
    assert reply.id == "x"
    assert error_of(reply) == (500, "_Fail failed: failed on purpose")
    records = [r for r in caplog.records if r.exc_info]
    assert records and records[0].exc_info[0] is RuntimeError
    assert "Traceback" in caplog.text


@pytest.mark.parametrize("code", [400, 404, 409, 500, 503])
def test_a_tool_error_keeps_its_code(engine, code):
    assert error_of(engine.execute(Request(command="_Fail", params={"code": code}))) == (code, f"Refused on purpose with {code}")


def test_a_command_refuses_with_a_helper(engine):
    assert error_of(engine.execute(Request(command="Greet", params={"who": "nobody"}))) == (400, "Nobody is not a name")
    assert error_of(engine.execute(Request(command="Measure", params={"channel": 1}))) == (503, "There is no voltmeter: start the tool with --mock")


def test_mock_reaches_the_command(config, sink):
    engine = Engine(TOOL, settings=config.settings, mock=True, events=sink)
    assert engine.execute(Request(command="Measure", params={"channel": 2})).data == {"message": "Channel 2: 3 V", "channel": 2, "volts": 3.0}


def test_the_settings_reach_the_command(sink):
    engine = Engine(TOOL, settings=example_tool.Settings(greeting="Good day"), events=sink)
    assert engine.execute(Request(command="Greet", params={"who": "world"})).data == {"message": "Good day world."}


def test_the_context_of_a_command():
    seen = {}

    def look(ctx):
        seen.update(tool=ctx.tool, settings=ctx.settings, mock=ctx.mock, log=ctx.log.name, shutdown=ctx.shutdown)
        return {}

    tool = temp_tool(("Look", look, {}))
    engine = Engine(tool, settings="the settings", mock=True)
    engine.execute(Request(command="Look"))
    assert seen["tool"] is tool
    assert (seen["settings"], seen["mock"], seen["log"]) == ("the settings", True, "testtool.commands.Look")
    assert seen["shutdown"] == engine.shutdown


def test_keyboard_interrupt_goes_up_to_the_mode(engine):
    # Catch Exception, never BaseException: Ctrl+C and the signals end the tool.
    with pytest.raises(KeyboardInterrupt):
        engine.execute(Request(command="_Interrupt"))


def _broken_by_ctrl_c(ctx):
    # What a lock in Python code does when Ctrl+C lands in its middle: the interrupt comes out as another error.
    try:
        raise KeyboardInterrupt
    finally:
        raise RuntimeError("release unlocked lock")


def test_ctrl_c_that_came_out_as_another_error_is_still_ctrl_c():
    with pytest.raises(KeyboardInterrupt):
        engine_of(temp_tool(("Broken", _broken_by_ctrl_c, {}))).execute(Request(command="Broken"))


def test_a_signal_exit_that_came_out_as_another_error_keeps_its_code():
    def broken(ctx):
        try:
            raise SystemExit(143)
        finally:
            raise RuntimeError("release unlocked lock")

    with pytest.raises(SystemExit) as e:
        engine_of(temp_tool(("BrokenSignal", broken, {}))).execute(Request(command="BrokenSignal"))
    assert e.value.code == 143


def test_interruption():
    try:
        try:
            raise KeyboardInterrupt
        finally:
            raise RuntimeError("release unlocked lock")
    except RuntimeError as e:
        assert isinstance(interruption(e), KeyboardInterrupt)
    try:
        try:
            raise ValueError("x")
        except ValueError as inner:
            raise RuntimeError("y") from inner
    except RuntimeError as e:
        assert interruption(e) is None
    assert interruption(None) is None
    assert isinstance(interruption(SystemExit(129)), SystemExit)


@pytest.mark.parametrize("mode", ["run", "call"])
def test_the_modes_end_with_130_for_it(tmp_path, log_file, mode):
    calls = []
    tool = temp_tool(("Broken", _broken_by_ctrl_c, {}), shutdown=[lambda: calls.append("shutdown")])
    config = config_of(log_file, tool)
    if mode == "run":
        path = tmp_path / "flow.json"
        path.write_text('["ShowStatus", "Broken", "ShowStatus"]', encoding="utf-8")
        assert run_file(tool, path, config) == 130
    else:
        assert call(tool, config, "Broken", [], io.BytesIO()) == 130
    assert calls == ["shutdown"]


@pytest.mark.parametrize("mode", ["run", "call", "serve", "shell"])
def test_ctrl_c_at_the_start_of_shutdown_still_runs_the_hooks(tmp_path, log_file, monkeypatch, mode):
    """Ctrl+C or a signal at the first instruction of Engine.shutdown: a check point of CPython outside every try of
    it, while `stopped` is still False. The finally of the mode calls it again, and raises the first interrupt after
    the hooks. (#467, a small fix of the #466 frame)"""
    calls = []
    tool = temp_tool(("Broken", _broken_by_ctrl_c, {}), shutdown=[lambda: calls.append("first"), lambda: calls.append("second")])
    config = config_of(log_file, tool)
    real = Engine.shutdown
    interrupt = KeyboardInterrupt("at the start of shutdown")
    starts = []

    def shutdown(self):
        starts.append(self.stopped)
        if len(starts) == 1:
            raise interrupt
        real(self)

    monkeypatch.setattr(Engine, "shutdown", shutdown)
    with pytest.raises(KeyboardInterrupt) as e:
        if mode == "run":
            path = tmp_path / "flow.json"
            path.write_text('["ShowStatus"]', encoding="utf-8")
            run_file(tool, path, config)
        elif mode == "call":
            call(tool, config, "ShowStatus", [], io.BytesIO())
        elif mode == "serve":
            serve(tool, config, io.BytesIO(b'{"id": "1", "command": "ShowStatus"}\n'), io.BytesIO())
        else:
            # Every other way out of the shell runs the command Shutdown first: Ctrl+C in a command does not.
            run_shell(tool, config, read_line=lambda prompt: "Broken", write=lambda line: None)
    assert e.value is interrupt
    assert calls == ["first", "second"]
    assert starts == [False, False]


def test_main_ends_with_130_for_it(monkeypatch, config_file):
    def broken_mode(tool, args, config):
        _broken_by_ctrl_c(None)

    monkeypatch.setattr(cli, "_run_mode", broken_mode)
    assert cli.main(TOOL, ["shell", "--config", str(config_file)]) == 130


def test_an_exception_without_text_names_its_type():
    def bare(ctx):
        raise ValueError

    assert error_of(engine_of(temp_tool(("Bare", bare, {}))).execute(Request(command="Bare"))) == (500, "Bare failed: ValueError")


def test_data_that_is_not_a_dict_is_500():
    code, message = error_of(engine_of(temp_tool(("NotADict", lambda ctx: "done", {}))).execute(Request(command="NotADict")))
    assert code == 500
    assert message == "NotADict failed: the command returned str, not a dict"


@pytest.mark.parametrize("data", [{"x": float("nan")}, {"x": object()}, {"x": float("inf")}])
def test_data_that_is_not_json_is_500(data):
    code, message = error_of(engine_of(temp_tool(("NotJson", lambda ctx: data, {}))).execute(Request(command="NotJson")))
    assert code == 500
    assert message.startswith("NotJson failed: the data of the reply is not JSON")


@pytest.mark.parametrize("data", [[1], {"x": float("nan")}])
def test_progress_data_that_is_not_a_json_object_is_500(data):
    def bad_progress(ctx):
        ctx.events.progress(data)
        return {}

    sink = MemorySink()
    code, message = error_of(engine_of(temp_tool(("BadProgress", bad_progress, {})), sink).execute(Request(command="BadProgress")))
    assert code == 500
    assert message.startswith("BadProgress failed: the data of a progress event ")
    assert sink.events == []


# 5. The reply and the events


def test_progress_events_carry_the_id_and_come_before_the_reply(engine, sink):
    order = []
    reply = engine.execute(Request(id="p1", command="_Progress"), on_reply=lambda r: order.append(("reply", len(sink.events))))
    assert reply.ok
    assert sink.events == [
        {"id": "p1", "event": "progress", "data": {"step": 1, "of": 2}},
        {"id": "p1", "event": "progress", "data": {"step": 2, "of": 2}},
    ]
    assert order == [("reply", 2)]


def test_progress_without_an_id(engine, sink):
    engine.execute(Request(command="_Progress"))
    assert sink.events[0] == {"event": "progress", "data": {"step": 1, "of": 2}}


def test_a_progress_event_is_a_copy(sink):
    data = {"step": 1}

    def progress(ctx):
        ctx.events.progress(data)
        data["step"] = 2
        return {}

    engine_of(temp_tool(("Copied", progress, {})), sink).execute(Request(command="Copied"))
    assert sink.events == [{"event": "progress", "data": {"step": 1}}]


def test_status_event_only_when_the_state_changed_and_after_the_reply(engine, sink):
    seen = []

    def on_reply(reply):
        seen.append(("reply", list(sink.events)))

    engine.execute(Request(command="ShowStatus"), on_reply=on_reply)
    assert sink.events == []
    engine.execute(Request(command="SwitchLamp", params={"on": True}), on_reply=on_reply)
    status = {"event": "status", "data": {"lamp": "on"}}
    assert sink.events == [status]
    # The status event was not there yet when the reply was written.
    assert seen[1] == ("reply", [])
    engine.execute(Request(command="SwitchLamp", params={"on": True}))
    engine.execute(Request(command="ShowStatus"))
    assert sink.events == [status]
    engine.execute(Request(command="SwitchLamp", params={"on": "false"}))
    assert sink.events == [status, {"event": "status", "data": {"lamp": "off"}}]


def test_a_failed_request_that_changed_the_state_also_gets_a_status_event(sink):
    state = {"connected": False}

    def drop(ctx):
        state["connected"] = True
        raise ToolError(503, "The hardware went away")

    engine = engine_of(temp_tool(("Drop", drop, {}), snapshot=lambda: dict(state)), sink)
    assert not engine.execute(Request(command="Drop")).ok
    assert sink.events == [{"event": "status", "data": {"connected": True}}]


def test_no_status_event_after_shutdown_although_the_state_changed(engine, sink):
    engine.execute(Request(command="SwitchLamp", params={"on": True}))
    sink.events.clear()
    # The shutdown hook of the example switches the lamp off: the state changed, but the end of the tool is the news.
    reply = engine.execute(Request(command="Shutdown"))
    assert reply.data == {"message": "Shutting down"}
    assert example_tool.LAMP["on"] is False
    assert sink.events == []


def test_a_snapshot_that_fails_gives_no_status_event_and_the_reply_stays(sink, caplog):
    def broken():
        raise RuntimeError("the snapshot is broken")

    engine = engine_of(temp_tool(("Thing", lambda ctx: {"message": "done"}, {}), snapshot=broken), sink)
    caplog.set_level(logging.ERROR, logger="svt_tool_kit.engine")
    assert engine.execute(Request(command="Thing")).data == {"message": "done"}
    assert sink.events == []
    assert "The snapshot of test-tool failed" in caplog.text
    # ShowStatus reads it: the fault of the hook is its 500.
    assert error_of(engine.execute(Request(command="ShowStatus"))) == (500, "ShowStatus failed: the snapshot is broken")


def test_show_status_has_the_tool_and_the_snapshot(engine):
    assert engine.execute(Request(command="ShowStatus")).data == {
        "message": "Tool: example-tool 0.1.0", "tool": "example-tool", "version": "0.1.0", "lamp": "off",
    }
    assert engine_of(new_tool()).execute(Request(command="ShowStatus")).data == {
        "message": "Tool: test-tool 1.2.3", "tool": "test-tool", "version": "1.2.3",
    }


def test_a_snapshot_with_a_key_of_show_status_is_500():
    engine = engine_of(temp_tool(snapshot=lambda: {"version": "mine"}))
    code, message = error_of(engine.execute(Request(command="ShowStatus")))
    assert code == 500
    assert message == "ShowStatus failed: the snapshot of test-tool has the key 'version', which ShowStatus writes itself"


def test_reply_fields_of_the_tool_contract():
    assert Reply.success(None, {"message": "m"}).to_dict() == {"status": "Success", "data": {"message": "m"}}
    assert Reply.success("1", {"message": "m"}).to_dict() == {"id": "1", "status": "Success", "data": {"message": "m"}}
    assert Reply.failure("2", 400, "bad").to_dict() == {"id": "2", "status": "Error", "error": {"code": 400, "message": "bad"}}
    assert list(Reply.failure("2", 400, "bad").to_dict()) == ["id", "status", "error"]
    assert Reply.success(None, {"message": "µ ✅"}).to_json() == '{"status": "Success", "data": {"message": "µ ✅"}}'


def test_tool_error_codes_are_those_of_the_contract():
    for code in (401, 403, 423, 200):
        with pytest.raises(ValueError):
            ToolError(code, "the host's code")


# 6. The log line


def test_one_log_line_per_request(engine, caplog):
    caplog.set_level(logging.INFO, logger="svt_tool_kit.engine")
    engine.execute(Request(id="9", command="_Echo", params={"count": "2"}))
    engine.execute(Request(command="_Fail", params={"code": 409}))
    lines = [r.getMessage() for r in caplog.records if r.name == "svt_tool_kit.engine" and r.levelno == logging.INFO]
    assert len(lines) == 2
    assert lines[0].startswith('id=9 command=_Echo params={"count": "2"} status=Success code=- duration_ms=')
    assert lines[1].startswith('id=None command=_Fail params={"code": 409} status=Error code=409 duration_ms=')


# The Shutdown path


def test_shutdown_runs_the_hooks_once():
    calls = []
    engine = engine_of(temp_tool(shutdown=[lambda: calls.append("first"), lambda: calls.append("second")]))
    reply = engine.execute(Request(command="Shutdown"))
    assert reply.data == {"message": "Shutting down"}
    assert engine.stopped and calls == ["first", "second"]
    engine.shutdown()
    assert calls == ["first", "second"]


def test_an_exception_of_a_hook_is_only_logged(caplog):
    calls = []

    def broken():
        raise RuntimeError("the hook is broken")

    engine = engine_of(temp_tool(shutdown=[broken, lambda: calls.append("second")]))
    caplog.set_level(logging.ERROR, logger="svt_tool_kit.engine")
    reply = engine.execute(Request(command="Shutdown"))
    # Contract rule 6: the reply of Shutdown is a Success, and the tool ends with 0.
    assert reply.ok and reply.data == {"message": "Shutting down"}
    assert calls == ["second"]
    assert "The shutdown hook" in caplog.text and "the hook is broken" in caplog.text and "Traceback" in caplog.text


@pytest.mark.parametrize("interrupt", [KeyboardInterrupt(), SystemExit(143)])
def test_an_interrupt_during_a_hook_lets_the_others_run_and_comes_out_after_them(interrupt):
    calls = []

    def interrupted():
        calls.append("interrupted")
        raise interrupt

    engine = engine_of(temp_tool(shutdown=[interrupted, lambda: calls.append("second")]))
    with pytest.raises(type(interrupt)):
        engine.shutdown()
    assert calls == ["interrupted", "second"]
    assert engine.stopped
    engine.shutdown()
    assert calls == ["interrupted", "second"]


def test_an_interrupt_behind_another_error_of_a_hook_is_an_interrupt():
    calls = []
    engine = engine_of(temp_tool(shutdown=[lambda: _broken_by_ctrl_c(None), lambda: calls.append("second")]))
    with pytest.raises(KeyboardInterrupt):
        engine.shutdown()
    assert calls == ["second"]


@contextlib.contextmanager
def ctrl_c_at_the_loop_of_the_steps(when):
    """KeyboardInterrupt at the line of the loop of `run_steps` when `when()` says so: where CPython runs a signal handler
    at the jump back of the loop, between two hooks, outside the `try` of a hook. Once: a trace function that raises is
    removed. (#467)"""
    lines, first = inspect.getsourcelines(run_steps)
    line = first + next(n for n, text in enumerate(lines) if text.strip().startswith("for what, step, retry in steps"))

    def local(frame, event, arg):
        if event == "line" and frame.f_lineno == line and when():
            raise KeyboardInterrupt
        return local

    sys.settrace(lambda frame, event, arg: local if frame.f_code is run_steps.__code__ else None)
    try:
        yield
    finally:
        sys.settrace(None)


@pytest.mark.parametrize("turn", [1, 2, 3, 4])
def test_ctrl_c_between_two_hooks_lets_the_others_run(turn):
    # Turn 1 is before the first hook, 4 after the last one.
    calls = []
    engine = engine_of(temp_tool(shutdown=[lambda: calls.append("first"), lambda: calls.append("second"), lambda: calls.append("third")]))
    turns = itertools.count(1)
    with ctrl_c_at_the_loop_of_the_steps(lambda: next(turns) == turn), pytest.raises(KeyboardInterrupt):
        engine.shutdown()
    assert calls == ["first", "second", "third"]
    assert engine.stopped


def test_a_step_with_retry_runs_at_most_twice():
    """Ctrl+C at every run of a step that may run again: it runs twice, not again and again, and the next step runs.
    (#467)"""
    calls, errors = [], []

    def interrupted():
        calls.append("interrupted")
        if len(calls) > 3:
            raise RuntimeError("again and again")  # a guard: without it a bug would hang the test
        raise KeyboardInterrupt

    def on_error(what, error):
        errors.append((what, type(error).__name__))
        return isinstance(error, KeyboardInterrupt)

    run_steps(iter([("the step", interrupted, True), ("the next step", lambda: calls.append("next"), True)]), on_error)
    assert calls == ["interrupted", "interrupted", "next"]
    assert errors == [("the step", "KeyboardInterrupt"), ("the step", "KeyboardInterrupt")]


def test_no_check_point_between_the_step_taken_and_its_try():
    """CPython runs a signal handler only at a check point of its eval loop: an instruction CALL... (also the start of
    the Python function it calls) and JUMP_BACKWARD. One between FOR_ITER, which takes a step from the iterator, and
    the `try` of the step would lose the step: the interrupt comes out of `run_steps` with the step taken, and the next
    round of the caller goes on with the next step (no clean-up function, and result.json without cleanupErrors).

    A trace function cannot show it: it raises at lines, also where CPython never checks. So the bytecode is checked,
    from the first FOR_ITER to the first instruction that the exception table covers (the start of the `try`). Only
    the instructions that are there today pass; any other one may be a check point too (a `with`, a property, a dict
    with a Python `__hash__`), so a change there makes someone look. Opnames are matched by their start, not by
    offsets, for Python 3.12 and later. (#467)"""
    code = dis.Bytecode(run_steps)
    instructions = list(code)

    def covered(instruction):
        return any(entry.start <= instruction.offset < entry.end for entry in code.exception_entries)

    start = next(n for n, i in enumerate(instructions) if i.opname.startswith("FOR_ITER"))
    end = next(n for n in range(start, len(instructions)) if covered(instructions[n]))
    window = [i.opname for i in instructions[start:end]]
    allowed = ("FOR_ITER", "UNPACK_SEQUENCE", "STORE_FAST", "NOP", "EXTENDED_ARG", "CACHE")
    others = [name for name in window if not name.startswith(allowed)]
    assert not others, (
        f"{others} between the step taken from the iterator and its try: it may be a check point of CPython, where an "
        f"interrupt would lose the step (see run_steps). The whole window: {window}"
    )
    # The try that starts there is the try of the step: the call of the step is the first call after the window.
    first_call = next(i for i in instructions[end:] if i.opname.startswith("CALL"))
    assert covered(first_call), window


def test_an_exception_that_is_not_an_exception_of_a_hook_is_only_logged(caplog):
    calls = []

    def cancelled():
        raise asyncio.CancelledError("cancelled")

    engine = engine_of(temp_tool(shutdown=[cancelled, lambda: calls.append("second")]))
    assert engine.execute(Request(command="Shutdown")).ok
    assert calls == ["second"]
    assert "The shutdown hook" in caplog.text and "CancelledError: cancelled" in caplog.text


def test_an_exception_that_is_not_an_exception_of_a_command_is_500():
    # asyncio.CancelledError of a library is a BaseException: a fault of the command, and the tool goes on. (#467)
    def cancelled(ctx):
        raise asyncio.CancelledError("the task was cancelled")

    engine = engine_of(temp_tool(("Cancelled", cancelled, {})))
    assert error_of(engine.execute(Request(command="Cancelled"))) == (500, "Cancelled failed: the task was cancelled")
    assert engine.execute(Request(command="ShowStatus")).ok
