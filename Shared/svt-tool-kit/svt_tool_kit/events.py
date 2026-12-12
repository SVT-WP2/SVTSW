"""The events of the tool: `ready`, `status` and `progress` (tool contract). Each mode gives its own sink."""

from __future__ import annotations

import json
import sys
from typing import Callable

from svt_tool_kit import CONTRACT_VERSION


def ready_event(name: str, version: str, profiles: tuple[str, ...] | list[str] = ()) -> dict:
    """The first line of `serve`. `profiles` (a test tool: `["test/0.1"]`) is left out when the tool has none."""
    event = {"event": "ready", "tool": name, "version": version, "contract": CONTRACT_VERSION}
    if profiles:
        event["profiles"] = list(profiles)
    return event


def status_event(snapshot: dict) -> dict:
    return {"event": "status", "data": snapshot}


def progress_event(request_id: str | None, data: dict) -> dict:
    event: dict = {}
    if request_id is not None:
        event["id"] = request_id
    event["event"] = "progress"
    event["data"] = data
    return event


def json_object(value: object, what: str) -> dict:
    """A copy of `value` through JSON, or `TypeError` when it is not a JSON object (strict JSON: no NaN).

    The copy has the form that every mode writes (a tuple is a list), and it does not change when the tool changes
    its own object later."""
    if not isinstance(value, dict):
        raise TypeError(f"{what} is {type(value).__name__}, not a dict")
    try:
        return json.loads(json.dumps(value, allow_nan=False))
    except (TypeError, ValueError) as e:
        raise TypeError(f"{what} is not JSON: {e}") from None


class EventSink:
    """Gets the events of the engine. This base class drops them all."""

    def ready(self, name: str, version: str, profiles: tuple[str, ...] = ()) -> None:
        pass

    def status(self, snapshot: dict) -> None:
        pass

    def progress(self, request_id: str | None, data: dict) -> None:
        pass


class RequestEvents:
    """The events of one request, for its command: `ctx.events.progress({...})` carries the id of the request."""

    def __init__(self, sink: EventSink, request_id: str | None):
        self._sink = sink
        self._request_id = request_id

    def progress(self, data: dict) -> None:
        """One `progress` event. `data` is a JSON object: else `TypeError`, so that the command fails (500) the same
        way in every mode, also in those that write no JSON."""
        self._sink.progress(self._request_id, json_object(data, "the data of a progress event"))


class JsonLineSink(EventSink):
    """serve: one JSON line per event, through the protocol writer."""

    def __init__(self, write: Callable[[dict], None]):
        self._write = write

    def ready(self, name: str, version: str, profiles: tuple[str, ...] = ()) -> None:
        self._write(ready_event(name, version, profiles))

    def status(self, snapshot: dict) -> None:
        self._write(status_event(snapshot))

    def progress(self, request_id: str | None, data: dict) -> None:
        self._write(progress_event(request_id, data))


class TextSink(EventSink):
    """shell and run: one short line for people."""

    def __init__(self, write: Callable[[str], None]):
        self._write = write

    def status(self, snapshot: dict) -> None:
        self._write(f"status: {json.dumps(snapshot, ensure_ascii=False)}")

    def progress(self, request_id: str | None, data: dict) -> None:
        self._write(f"progress: {json.dumps(data, ensure_ascii=False)}")


class ErrorOutputSink(EventSink):
    """call: no ready and no status events; progress events go to the error output as JSON lines."""

    def progress(self, request_id: str | None, data: dict) -> None:
        sys.stderr.write(json.dumps(progress_event(request_id, data), ensure_ascii=False) + "\n")
        sys.stderr.flush()


class MemorySink(EventSink):
    """Tests: every event in a list, in order, as the JSON object of the tool contract."""

    def __init__(self):
        self.events: list[dict] = []

    def ready(self, name: str, version: str, profiles: tuple[str, ...] = ()) -> None:
        self.events.append(ready_event(name, version, profiles))

    def status(self, snapshot: dict) -> None:
        self.events.append(status_event(snapshot))

    def progress(self, request_id: str | None, data: dict) -> None:
        self.events.append(progress_event(request_id, data))
