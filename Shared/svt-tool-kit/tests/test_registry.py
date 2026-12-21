"""The registry of a tool: `Tool`, `@tool.command`, the hooks, and the checks of a registration at import time."""

import pytest
from conftest import TOOL, new_tool

from svt_tool_kit import CONTRACT_VERSION, Level, Param, Tool
from svt_tool_kit.harness import run_request
from svt_tool_kit.registry import DESCRIBE_FIELDS


def command_of(tool, name="Thing", **kwargs):
    """Register a command that returns {} under `name`, with the given options."""
    kwargs.setdefault("summary", "A test")
    kwargs.setdefault("level", Level.DEVELOPER)

    def thing(ctx, **params):
        return {"message": "ran", "params": params}

    tool.command(name=name, **kwargs)(thing)
    return tool.commands[name]


def test_every_tool_has_show_status_and_shutdown():
    tool = new_tool()
    assert sorted(tool.commands) == ["ShowStatus", "Shutdown"]
    assert tool.commands["ShowStatus"].level is Level.USER
    assert tool.commands["Shutdown"].params == {}


def test_two_tools_in_one_process_are_apart():
    first, second = new_tool(), new_tool(name="other-tool", command="othertool")
    command_of(first, "OnlyFirst")
    assert "OnlyFirst" in first.commands and "OnlyFirst" not in second.commands
    assert "OnlyFirst" not in TOOL.commands


def test_the_commands_are_read_only():
    with pytest.raises(TypeError):
        new_tool().commands["Mine"] = None


@pytest.mark.parametrize(
    "kwargs",
    [
        {"name": ""},
        {"name": " my-tool"},
        {"name": 5},
        {"version": ""},
        {"description": ""},
        {"command": ""},
        {"command": "my tool"},
        {"command": "my.tool"},
        {"command": "tools/mine"},
        {"command": "-tool"},
    ],
)
def test_a_wrong_tool_is_an_error(kwargs):
    with pytest.raises(ValueError):
        new_tool(**kwargs)


def test_the_command_of_the_tool_is_its_command_name():
    # `tool.command` is the decorator; the name on the command line is `tool.command_name`.
    assert TOOL.command_name == "exampletool"
    assert callable(TOOL.command)


def test_registering_a_name_twice_is_an_error():
    tool = new_tool()
    command_of(tool, "Thing")
    with pytest.raises(ValueError, match="Command Thing is registered twice"):
        command_of(tool, "Thing")


@pytest.mark.parametrize("name", ["ShowStatus", "Shutdown"])
def test_the_commands_of_every_tool_are_taken(name):
    with pytest.raises(ValueError, match=f"{name} is a command of every tool"):
        command_of(new_tool(), name)


@pytest.mark.parametrize("name", ["Greet", "_Echo", "Run2", "A", "_x", "Set_Value"])
def test_good_names(name):
    assert command_of(new_tool(), name).name == name


@pytest.mark.parametrize("name", ["", "2Run", "__Echo", "_", "Run Test", "Run-Test", "Run=1", "Ünit", 5, None])
def test_a_wrong_name_is_an_error(name):
    with pytest.raises(ValueError, match="starts with a letter"):
        command_of(new_tool(), name)


@pytest.mark.parametrize(
    "kwargs, text",
    [
        ({"summary": ""}, "the summary"),
        ({"level": "Boss"}, "Boss"),
        ({"long": "yes"}, "long is true or false"),
        ({"changes_hardware": 1}, "changes_hardware is true or false"),
        ({"params": {"x": "number"}}, "is not a Param"),
        ({"params": {"a b": Param("string")}}, "a name is a text without spaces"),
        ({"params": {"a=b": Param("string")}}, "a name is a text without spaces"),
    ],
)
def test_wrong_options_are_errors(kwargs, text):
    with pytest.raises(ValueError, match=text):
        command_of(new_tool(), **kwargs)


def test_the_function_takes_the_parameters_of_the_schema():
    tool = new_tool()
    with pytest.raises(ValueError, match="the function takes"):
        @tool.command(name="Mismatch", summary="A test", level=Level.USER, params={"x": Param("number")})
        def mismatch(ctx, y):
            return {}
    assert "Mismatch" not in tool.commands
    with pytest.raises(ValueError, match="the first argument of the function is the CommandContext"):
        @tool.command(name="NoContext", summary="A test", level=Level.USER)
        def no_context(*, x=None):
            return {}


def test_a_default_passes_its_own_check():
    with pytest.raises(ValueError, match="the default of 'm' does not pass its own check"):
        command_of(new_tool(), params={"m": Param("string", default="x", choices=["a"])})
    with pytest.raises(ValueError, match="the default of 'n'"):
        command_of(new_tool(), params={"n": Param("integer", default=2.5)})


def test_a_default_reaches_the_command_converted():
    tool = new_tool()

    @tool.command(
        name="Defaults",
        summary="A test",
        level=Level.USER,
        params={"z": Param("number", default=0), "name": Param("string", default=5), "n": Param("integer", default=2.0),
                "items": Param("array", default="[1]")},
    )
    def defaults(ctx, z, name, n, items):
        return {"message": "", "types": [type(v).__name__ for v in (z, name, n, items)], "values": [z, name, n, items]}

    omitted, _ = run_request(tool, "Defaults")
    given, _ = run_request(tool, "Defaults", {"z": 0, "name": 5, "n": 2.0, "items": [1]})
    # The same type whether the parameter was given or not.
    assert omitted.data == given.data == {"message": "", "types": ["float", "str", "int", "list"], "values": [0.0, "5", 2, [1]]}
    assert tool.commands["Defaults"].params["z"].default == 0.0
    assert tool.commands["Defaults"].params["items"].default == [1]


# The precheck


def test_the_registry_refuses_a_precheck_that_takes_the_context():
    with pytest.raises(ValueError, match="the precheck takes"):
        command_of(new_tool(), params={"text": Param("string")}, precheck=lambda ctx, text: None)
    with pytest.raises(ValueError, match="takes nothing else"):
        command_of(new_tool(), params={"text": Param("string")}, precheck=lambda ctx, **params: None)


def test_the_registry_refuses_a_precheck_with_positional_parameters():
    with pytest.raises(ValueError, match="the precheck takes the parameters as keywords only"):
        command_of(new_tool(), params={"text": Param("string")}, precheck=lambda text, /: None)
    with pytest.raises(ValueError, match="the precheck takes the parameters as keywords only"):
        command_of(new_tool(), params={"text": Param("string")}, precheck=lambda *args, text: None)


def test_a_precheck_that_is_not_callable():
    with pytest.raises(ValueError, match="the precheck is not callable"):
        command_of(new_tool(), precheck="no")


def test_a_precheck_with_keyword_arguments_only():
    seen = []
    tool = new_tool()
    command_of(tool, "Prechecked", params={"text": Param("string", default="x")}, precheck=lambda **params: seen.append(params))
    assert run_request(tool, "Prechecked")[0].ok
    assert seen == [{"text": "x"}]


def test_a_precheck_may_be_a_bound_method():
    # A tool that keeps its rules in an object (a later profile of the kit does) passes a method.
    class Rules:
        def check(self, text):
            self.seen = text

    rules = Rules()
    tool = new_tool()
    command_of(tool, "Prechecked", params={"text": Param("string")}, precheck=rules.check)
    assert run_request(tool, "Prechecked", {"text": "a"})[0].ok
    assert rules.seen == "a"


# extra


def test_extra_is_kept_as_json():
    spec = command_of(new_tool(), extra={"unit": "V", "ranges": (1, 2)})
    assert spec.extra == {"unit": "V", "ranges": [1, 2]}


@pytest.mark.parametrize("key", DESCRIBE_FIELDS)
def test_a_key_of_extra_that_describe_writes_itself_is_refused(key):
    with pytest.raises(ValueError, match=f"the key '{key}' of extra is a field that describe writes itself"):
        command_of(new_tool(), extra={key: 1})


@pytest.mark.parametrize("extra, text", [({"x": float("nan")}, "extra is not JSON"), ({"x": object()}, "extra is not JSON"),
                                         ({1: "a"}, "a key of extra is a text"), (["unit"], "extra is a dict")])
def test_extra_that_is_not_json_is_refused(extra, text):
    with pytest.raises(ValueError, match=text):
        command_of(new_tool(), extra=extra)


def test_the_fields_that_describe_writes():
    assert DESCRIBE_FIELDS == ("name", "summary", "level", "changesMachine", "context", "params", "long", "interruptible")
    with pytest.raises(ValueError, match="the key 'interruptible' of extra is a field that describe writes itself"):
        command_of(new_tool(), extra={"interruptible": True})


# The hooks


def test_one_config_hook_and_one_snapshot_hook():
    tool = new_tool()
    tool.on_config(lambda raw: None)
    tool.snapshot(lambda: {})
    with pytest.raises(ValueError, match="config hook already"):
        tool.on_config(lambda raw: None)
    with pytest.raises(ValueError, match="snapshot hook already"):
        tool.snapshot(lambda: {})


def test_shutdown_hooks_are_kept_in_order():
    tool = new_tool()

    def first():
        pass

    def second():
        pass

    assert tool.on_shutdown(first) is first
    tool.on_shutdown(second)
    assert tool.shutdown_hooks == (first, second)


@pytest.mark.parametrize("hook", ["on_config", "on_shutdown", "snapshot"])
def test_a_hook_is_a_function(hook):
    with pytest.raises(ValueError, match="is not a function"):
        getattr(new_tool(), hook)("not a function")


def test_the_state_without_a_snapshot_hook_is_empty():
    assert new_tool().state() == {}


def test_the_state_is_a_copy_through_json():
    tool = new_tool()
    inner = {"items": (1, 2), "nested": {"a": 1}}
    tool.snapshot(lambda: inner)
    state = tool.state()
    assert state == {"items": [1, 2], "nested": {"a": 1}}
    state["nested"]["a"] = 2
    assert inner["nested"]["a"] == 1


@pytest.mark.parametrize(
    "snapshot, error, text",
    [
        ([1], TypeError, "is list, not a dict"),
        ({"x": float("nan")}, TypeError, "is not JSON"),
        ({"message": "mine"}, ValueError, "has the key 'message', which ShowStatus writes itself"),
        ({"tool": "mine"}, ValueError, "has the key 'tool'"),
        ({"version": 2}, ValueError, "has the key 'version'"),
    ],
)
def test_a_wrong_snapshot_is_an_error(snapshot, error, text):
    tool = new_tool()
    tool.snapshot(lambda: snapshot)
    with pytest.raises(error, match=text):
        tool.state()


def test_the_public_names():
    import svt_tool_kit

    assert CONTRACT_VERSION == "0.2"
    assert svt_tool_kit.__version__ == "0.2.0"
    assert set(svt_tool_kit.__all__) == {
        "Tool", "Param", "Level", "CommandContext", "Request", "Reply", "ToolError", "bad_request", "not_found",
        "conflict", "failed", "unavailable", "ConfigError", "CONTRACT_VERSION", "__version__", "Aborted", "AbortFlag",
        "run_program", "ProgramError", "ProgramResult",
    }
    for name in svt_tool_kit.__all__:
        assert hasattr(svt_tool_kit, name), name
    assert Tool is svt_tool_kit.tool.Tool
