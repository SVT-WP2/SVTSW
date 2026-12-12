"""The check and conversion of the parameters of a request (the engine, step 2).

The same in every mode: the shell and `call` give text, YAML and JSON give typed values, and both reach the command
as the type of its schema. `check_params` needs no engine: the mode `run` uses it to check a whole file first.

A tool ignores no key: a key that the schema of the command does not have is 400.

`check_document` checks a document of a test type (`testConfig`, `setupConfig` of `RunTest`) against its schema, with
the same rules and its own messages: they name a key of the document, not a parameter of a command.
"""

from __future__ import annotations

import copy
import math
from typing import TYPE_CHECKING, Any

from svt_tool_kit.data import DuplicateKeyError, loads_json
from svt_tool_kit.replies import ToolError, bad_request

if TYPE_CHECKING:
    from svt_tool_kit.registry import CommandSpec, Param

_TRUE = ("true", "1", "yes")
_FALSE = ("false", "0", "no")


class _WrongType(Exception):
    """The value cannot be read as the type of its parameter."""


class _KeyTwice(Exception):
    """A text of an object or an array is JSON with a key given twice."""

    def __init__(self, key: Any):
        super().__init__(key)
        self.key = key


def check_params(spec: CommandSpec, params: dict) -> dict:
    """Check `params` against the schema of `spec` and convert them.

    Returns every parameter of the schema: the converted value, else its default, else None.
    Raises `ToolError` 400 for an unknown key, a missing required parameter, a wrong type, a value that is not
    allowed, or a value out of its limits.
    """
    for key in params:
        if key not in spec.params:
            raise bad_request(f"Unknown parameter '{key}' for {spec.name}")
    out = {}
    for name, param in spec.params.items():
        value = params.get(name)
        if value is None:
            # A missing optional parameter, or one that is null, counts as not given: it gets its default.
            if param.required:
                raise bad_request(f"Missing required parameter '{name}' for {spec.name}")
            # A copy: a command that changes a default of the type object or array changes it only for itself.
            out[name] = copy.deepcopy(param.default)
            continue
        out[name] = check_value(name, param, value)
    return out


def check_value(name: str, param: Param, value: Any) -> Any:
    """Convert one value to the type of `param` and check its choices and limits. Raises `ToolError` 400."""
    try:
        converted = convert(param.type, value)
    except _WrongType:
        raise bad_request(f"Invalid type for '{name}': expected {param.type}") from None
    except _KeyTwice as e:
        # The same rule as for every other form of a request: nothing takes "the last one".
        raise bad_request(f"Invalid value for '{name}': the key '{e.key}' is given twice") from None
    if param.choices is not None:
        converted = _choose(name, param, converted)
    if param.minimum is not None and converted < param.minimum:
        raise bad_request(f"Invalid value for '{name}': {_show(converted)} is below the minimum {_show(param.minimum)}")
    if param.maximum is not None and converted > param.maximum:
        raise bad_request(f"Invalid value for '{name}': {_show(converted)} is above the maximum {_show(param.maximum)}")
    return converted


def convert(type_name: str, value: Any) -> Any:
    """Convert `value` to `type_name`, or raise `_WrongType`."""
    return _CONVERTERS[type_name](value)


def _number(value: Any) -> float:
    # bool is an int in Python: never accept True or False as a number.
    if isinstance(value, bool):
        raise _WrongType
    if isinstance(value, (int, float)):
        number = _to_float(value)
    elif isinstance(value, str):
        try:
            number = float(value)
        except ValueError:
            raise _WrongType from None
    else:
        raise _WrongType
    if not math.isfinite(number):
        raise _WrongType
    # Always a float, so that 100 (JSON) and "100" (the shell) give the same reply.
    return number


def _integer(value: Any) -> int:
    if isinstance(value, bool):
        raise _WrongType
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return _whole(value)
    if isinstance(value, str):
        try:
            return int(value)
        except ValueError:
            pass
        # "3.0" is the text of the float 3.0, which JSON and YAML accept: accept the text too, the same in every mode.
        try:
            number = float(value)
        except ValueError:
            raise _WrongType from None
        return _whole(number)
    raise _WrongType


def _whole(number: float) -> int:
    if not math.isfinite(number) or not number.is_integer():
        raise _WrongType
    return int(number)


def _to_float(value: int | float) -> float:
    try:
        return float(value)
    except OverflowError:
        raise _WrongType from None


def _boolean(value: Any) -> bool:
    # Never bool("false"), which is True.
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        text = value.strip().lower()
        if text in _TRUE:
            return True
        if text in _FALSE:
            return False
    raise _WrongType


def _string(value: Any) -> str:
    if isinstance(value, str):
        return value
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    raise _WrongType


def _from_text(value: str) -> Any:
    """The JSON of a text value (the shell and `call` give text): strict, as every other JSON that the tool reads."""
    try:
        return loads_json(value)
    except DuplicateKeyError as e:
        raise _KeyTwice(e.key) from None
    except ValueError:
        raise _WrongType from None


def _object(value: Any) -> dict:
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        loaded = _from_text(value)
        if isinstance(loaded, dict):
            return loaded
    raise _WrongType


def _document(value: Any) -> dict | str:
    # A JSON object, or a text that stays a text here: the command parses it (JSON or JSON5), so that a key=value word
    # of the shell is a text too.
    if isinstance(value, (dict, str)):
        return value
    raise _WrongType


def _array(value: Any) -> list:
    # A JSON list. A tuple comes only from Python code (the test helpers): it is the same list.
    if isinstance(value, (list, tuple)):
        return list(value)
    if isinstance(value, str):
        loaded = _from_text(value)
        if isinstance(loaded, list):
            return loaded
    raise _WrongType


_CONVERTERS = {
    "string": _string,
    "number": _number,
    "integer": _integer,
    "boolean": _boolean,
    "object": _object,
    "array": _array,
    "document": _document,
}

TYPES = tuple(_CONVERTERS)


def check_document(label: str, schema: dict[str, Param], document: dict, *, allow_unknown: bool) -> dict:
    """Check the keys of `document` that `schema` names, and convert them, as `check_params` does for a command.

    Returns the keys in the order of the document, then the keys of the schema that it does not have, with their
    default (else None). A key whose value is null counts as not given. With `allow_unknown`, a key that the schema
    does not name is kept as it is; else it is 400. Raises `ToolError` 400, with `label` at the start of the message:
    `testConfig: unknown key 'x'`, `testConfig: missing required key 'x'`, `testConfig: invalid type for 'x': expected
    number`, `testConfig: invalid value for 'x': ...`.
    """
    if not allow_unknown:
        for key in document:
            if key not in schema:
                raise bad_request(f"{label}: unknown key '{key}'")
    for name, param in schema.items():
        if document.get(name) is None and param.required:
            raise bad_request(f"{label}: missing required key '{name}'")
    out: dict = {}
    for key, value in document.items():
        param = schema.get(key)
        if param is None:
            out[key] = copy.deepcopy(value)
        elif value is not None:
            try:
                out[key] = check_value(key, param, value)
            except ToolError as e:
                raise bad_request(f"{label}: {e.message[:1].lower()}{e.message[1:]}") from None
    for name, param in schema.items():
        if out.get(name) is None:
            # A copy: a test that changes a default of the type object or array changes it only for itself.
            out[name] = copy.deepcopy(param.default)
    return out


def _choose(name: str, param: Param, value: Any) -> Any:
    """The value of the list of choices that `value` names. With `ignore_case`, the form of the list."""
    for choice in param.choices:
        if value == choice:
            return choice
        if param.ignore_case and isinstance(value, str) and value.casefold() == choice.casefold():
            return choice
    allowed = ", ".join(_show(choice) for choice in param.choices)
    raise bad_request(f"Invalid value for '{name}': {_show(value)} (allowed: {allowed})")


def _show(value: Any) -> str:
    """A value for a message: 5.0 is shown as 5."""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)
