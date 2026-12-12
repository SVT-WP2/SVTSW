"""The check and conversion of the parameters (the engine, step 2): the same in every mode."""

import pytest
from conftest import TOOL

from svt_tool_kit.params import TYPES, check_params, check_value
from svt_tool_kit.registry import CommandSpec, Level, Param
from svt_tool_kit.replies import BAD_REQUEST, ToolError

ACCEPTED = [
    # type, value, result
    ("number", 1, 1.0),
    ("number", -2.5, -2.5),
    ("number", "2.5", 2.5),
    ("number", "-3", -3.0),
    ("number", " 7 ", 7.0),
    ("number", "1e3", 1000.0),
    ("integer", 3, 3),
    ("integer", -3, -3),
    ("integer", 3.0, 3),
    ("integer", "3", 3),
    ("integer", "-4", -4),
    # The text of the float 3.0: accepted as the float is (JSON and YAML give 3.0).
    ("integer", "3.0", 3),
    ("boolean", True, True),
    ("boolean", False, False),
    # bool("false") is True in Python: never that.
    ("boolean", "false", False),
    ("boolean", "False", False),
    ("boolean", "TRUE", True),
    ("boolean", "1", True),
    ("boolean", "0", False),
    ("boolean", "yes", True),
    ("boolean", "No", False),
    ("string", "abc", "abc"),
    ("string", "", ""),
    ("string", 5, "5"),
    ("string", 2.5, "2.5"),
    ("object", {"a": 1}, {"a": 1}),
    ("object", {}, {}),
    ("object", '{"a": [1, 2]}', {"a": [1, 2]}),
    # array: a JSON list, from a typed value or from a text.
    ("array", [1, "a", None], [1, "a", None]),
    ("array", [], []),
    ("array", (1, 2), [1, 2]),
    ("array", "[1, 2]", [1, 2]),
    ("array", '[{"a": 1}, [2]]', [{"a": 1}, [2]]),
    ("array", " [] ", []),
]

REFUSED = [
    # type, value
    ("number", True),
    ("number", False),
    ("number", "nan"),
    ("number", "NaN"),
    ("number", "inf"),
    ("number", "-Infinity"),
    ("number", float("nan")),
    ("number", float("inf")),
    ("number", 10**400),
    ("number", "far"),
    ("number", ""),
    ("number", [1]),
    ("number", {"x": 1}),
    ("integer", True),
    ("integer", 3.5),
    ("integer", "3.5"),
    ("integer", "three"),
    ("integer", "nan"),
    ("integer", float("inf")),
    ("integer", [3]),
    ("boolean", "maybe"),
    ("boolean", "on"),
    ("boolean", ""),
    ("boolean", 1),
    ("boolean", 0),
    ("boolean", 1.0),
    ("string", True),
    ("string", ["a"]),
    ("string", {"a": 1}),
    ("object", "[1, 2]"),
    ("object", "not json"),
    ("object", '{"x": NaN}'),
    ("object", [1]),
    ("object", 5),
    ("object", True),
    ("array", '{"a": 1}'),
    ("array", "1, 2"),
    ("array", "not json"),
    ("array", "[NaN]"),
    ("array", ""),
    ("array", {"a": 1}),
    ("array", 5),
    ("array", True),
]


def test_the_types_of_the_contract():
    assert TYPES == ("string", "number", "integer", "boolean", "object", "array", "document")


@pytest.mark.parametrize("type_name, value, result", ACCEPTED)
def test_accepted(type_name, value, result):
    converted = check_value("v", Param(type_name), value)
    assert converted == result
    assert type(converted) is type(result)


@pytest.mark.parametrize("type_name, value", REFUSED)
def test_refused(type_name, value):
    with pytest.raises(ToolError) as e:
        check_value("v", Param(type_name), value)
    assert e.value.code == BAD_REQUEST
    assert e.value.message == f"Invalid type for 'v': expected {type_name}"


@pytest.mark.parametrize("type_name, text", [("object", '{"a": 1, "a": 2}'), ("array", '[{"a": 1, "a": 2}]')])
def test_a_key_given_twice_in_a_text_is_refused(type_name, text):
    # Nothing takes "the last one", also in the JSON text of a value.
    with pytest.raises(ToolError) as e:
        check_value("v", Param(type_name), text)
    assert e.value.code == BAD_REQUEST
    assert e.value.message == "Invalid value for 'v': the key 'a' is given twice"


def test_number_is_always_a_float():
    # So that 100 (JSON) and "100" (the shell) give the same reply.
    assert repr(check_value("x", Param("number"), 100)) == repr(check_value("x", Param("number"), "100")) == "100.0"


SIDE = Param("string", choices=["West", "East", "North", "South"], ignore_case=True)


@pytest.mark.parametrize("value", ["west", "WEST", "West", "wEsT"])
def test_choice_in_any_case_gives_the_form_of_the_list(value):
    assert check_value("side", SIDE, value) == "West"


def test_choice_that_is_not_allowed():
    with pytest.raises(ToolError) as e:
        check_value("side", SIDE, "up")
    assert e.value.code == BAD_REQUEST
    assert e.value.message == "Invalid value for 'side': up (allowed: West, East, North, South)"


def test_choice_without_ignore_case_is_exact():
    param = Param("string", choices=["Zero", "Relative", "Center"])
    assert check_value("position", param, "Relative") == "Relative"
    with pytest.raises(ToolError) as e:
        check_value("position", param, "relative")
    assert "allowed: Zero, Relative, Center" in e.value.message


def test_choice_of_numbers_after_the_conversion():
    param = Param("integer", choices=[1, 2])
    assert check_value("n", param, "2") == 2
    with pytest.raises(ToolError):
        check_value("n", param, 3)


@pytest.mark.parametrize("value, result", [(0, 0.0), ("10", 10.0), (5.5, 5.5)])
def test_limits_keep_their_ends(value, result):
    assert check_value("z", Param("number", minimum=0, maximum=10), value) == result


def test_below_the_minimum():
    with pytest.raises(ToolError) as e:
        check_value("z", Param("number", minimum=0, maximum=10), "-0.5")
    assert e.value.code == BAD_REQUEST
    assert e.value.message == "Invalid value for 'z': -0.5 is below the minimum 0"


def test_above_the_maximum():
    with pytest.raises(ToolError) as e:
        check_value("count", Param("integer", minimum=0, maximum=10), 11)
    assert e.value.message == "Invalid value for 'count': 11 is above the maximum 10"


SPEC = CommandSpec(
    name="Example",
    summary="An example",
    level=Level.USER,
    func=lambda ctx, **params: {},
    params={
        "x": Param("number", required=True),
        "mode": Param("string", default="normal", choices=["normal", "fast"]),
        "label": Param("string"),
        "items": Param("array", default=[1]),
    },
)


def test_every_parameter_of_the_schema_is_passed():
    assert check_params(SPEC, {"x": "1"}) == {"x": 1.0, "mode": "normal", "label": None, "items": [1]}


def test_null_for_an_optional_parameter_gives_its_default():
    assert check_params(SPEC, {"x": 1, "mode": None, "label": None}) == {"x": 1.0, "mode": "normal", "label": None, "items": [1]}


def test_a_given_value_wins_over_the_default():
    assert check_params(SPEC, {"x": 1, "mode": "fast"})["mode"] == "fast"


def test_a_default_is_a_new_copy_for_each_request():
    # A command that changes a default list changes it only for itself.
    first = check_params(SPEC, {"x": 1})
    first["items"].append(2)
    assert check_params(SPEC, {"x": 1})["items"] == [1]
    assert SPEC.params["items"].default == [1]


@pytest.mark.parametrize("key", ["y", "user", "waferAgentName"])
def test_an_unknown_key_is_400(key):
    # A kit tool ignores no key: the keys that the WP tool ignores are unknown keys here.
    with pytest.raises(ToolError) as e:
        check_params(SPEC, {"x": 1, key: 2})
    assert e.value.code == BAD_REQUEST
    assert e.value.message == f"Unknown parameter '{key}' for Example"


@pytest.mark.parametrize("params", [{}, {"x": None}, {"mode": "fast"}])
def test_missing_required(params):
    with pytest.raises(ToolError) as e:
        check_params(SPEC, params)
    assert e.value.code == BAD_REQUEST
    assert e.value.message == "Missing required parameter 'x' for Example"


def test_check_params_does_not_change_its_input():
    params = {"x": "1"}
    check_params(SPEC, params)
    assert params == {"x": "1"}


def test_the_test_command_echo_uses_the_same_check():
    params = check_params(TOOL.commands["_Echo"], {"colour": "blue", "count": "2", "items": '["a"]'})
    assert (params["colour"], params["count"], params["items"]) == ("Blue", 2, ["a"])


@pytest.mark.parametrize(
    "kwargs",
    [
        {"type": "float"},
        {"type": "list"},
        {"type": "string", "ignore_case": True},
        {"type": "string", "choices": [1], "ignore_case": True},
        {"type": "number", "choices": []},
        {"type": "string", "minimum": 1},
        {"type": "array", "maximum": 1},
        {"type": "number", "minimum": 2, "maximum": 1},
        {"type": "number", "required": True, "default": 1},
    ],
)
def test_a_wrong_param_is_an_error_at_import_time(kwargs):
    with pytest.raises(ValueError):
        Param(**kwargs)
