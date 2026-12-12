"""call: runs one command, prints its reply as one JSON line, and ends. For a script in any language.

    <command> call [options] <Command> [key=value ...]

The options come before <Command>; every word after it is the command's. The shell of the system has already split
the words and removed the quotes, so each word is one `key=value` pair, split at its first `=`. A single word that
starts with `{` is the JSON form of the parameters.

After the command the Shutdown path runs, as at the end of every mode. `call Shutdown` makes no sense, and is refused
with exit code 2: call ends by itself. A reply that cannot be written (the reader of the standard output has gone, a
closed pipe) ends call with exit code 1 and one log line, as in serve.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, BinaryIO

from svt_tool_kit.config import ToolConfig
from svt_tool_kit.engine import Engine, Request, resolve
from svt_tool_kit.events import ErrorOutputSink
from svt_tool_kit.lines import parse_words
from svt_tool_kit.modes import CTRL_C_TEXT, OutputClosed, ProtocolWriter, log, print_error, to_null
from svt_tool_kit.replies import Reply, ToolError

if TYPE_CHECKING:
    from svt_tool_kit.tool import Tool

ENDS_BY_ITSELF = "Shutdown"


def call(tool: Tool, config: ToolConfig, command: str, words: list[str], stdout: BinaryIO) -> int:
    """Run one command. 0: a Success reply; 1: an Error reply, or a reply that cannot be written; 2: not a command of
    the tool, Shutdown, or bad words; 130: Ctrl+C.

    Nothing runs for exit code 2: the reason goes to the error output, and there is no reply line.
    """
    if command == ENDS_BY_ITSELF:
        print_error(f"{command}: call ends by itself")
        return 2
    try:
        resolve(tool, command)
        params = parse_words(words)
    except ToolError as e:
        print_error(e.message)
        return 2
    writer = ProtocolWriter(stdout)

    def write_reply(reply: Reply) -> None:
        try:
            writer.write_reply(reply)
        except OSError as e:
            raise OutputClosed(str(e) or type(e).__name__) from None

    engine = Engine(tool, settings=config.settings, mock=config.mock, events=ErrorOutputSink())
    try:
        reply = engine.execute(Request(command=command, params=params), on_reply=write_reply)
        return 0 if reply.ok else 1
    except KeyboardInterrupt:
        log.warning(CTRL_C_TEXT)
        return 130
    except OutputClosed as e:
        # The command ran; only its reply is lost. The rest of the buffer goes to the null device, so that Python does
        # not end with exit code 120 when it flushes the output at its exit.
        log.warning("The reply cannot be written (%s): the reader of the output has gone", e)
        to_null(stdout)
        return 1
    finally:
        # The Shutdown path, also after Ctrl+C or a signal at the start of shutdown() (see Engine.shutdown). Not in a
        # helper function: its start would be a check point outside the try. The first interrupt is raised after it.
        first = None
        while not engine.stopped:
            try:
                engine.shutdown()
            except BaseException as e:
                first = first or e
        if first is not None:
            raise first
