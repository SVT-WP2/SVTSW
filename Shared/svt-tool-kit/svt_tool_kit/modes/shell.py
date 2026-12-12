"""shell: reads a command line, prints the reply, waits for the next one. For a person at the bench.

The words of the shell itself: `help`, `help <Command>`, `status` (ShowStatus), `exit` and `quit` (Shutdown).
The end of the input (Ctrl+D, or Ctrl+Z then Enter on Windows) and Ctrl+C at the prompt run Shutdown.
Ctrl+C while a command runs: the Shutdown path, and exit code 130 (it stops the tool, not only the command).
No readline (Windows has none): `input()` is enough.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Callable

from svt_tool_kit.config import ToolConfig
from svt_tool_kit.engine import Engine, Request, resolve
from svt_tool_kit.events import TextSink
from svt_tool_kit.lines import parse_line
from svt_tool_kit.modes import CTRL_C_TEXT, log, print_line, reply_lines
from svt_tool_kit.registry import CommandSpec
from svt_tool_kit.replies import ToolError

if TYPE_CHECKING:
    from svt_tool_kit.tool import Tool


def prompt_of(tool: Tool) -> str:
    return f"{tool.command_name}> "


def run_shell(
    tool: Tool,
    config: ToolConfig,
    read_line: Callable[[str], str] = input,
    write: Callable[[str], None] = print_line,
) -> int:
    """Run the shell until exit, quit, Shutdown, the end of the input or Ctrl+C. Returns the exit code.

    `read_line(prompt)` gives one line and raises EOFError at the end of the input; `write(line)` prints one line.
    """
    engine = Engine(tool, settings=config.settings, mock=config.mock, events=TextSink(write))
    prompt = prompt_of(tool)
    write(f"{tool.name} {tool.version}: type help for the commands, exit to end.")
    try:
        while not engine.stopped:
            try:
                line = read_line(prompt)
            except (EOFError, KeyboardInterrupt):
                # The end of the input, or Ctrl+C at the prompt: Shutdown, as exit does.
                write("")
                _execute(engine, Request(command="Shutdown"), write)
                break
            handle_line(engine, line, write)
        return 0
    except KeyboardInterrupt:
        write("")
        log.warning(CTRL_C_TEXT)
        return 130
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


def handle_line(engine: Engine, line: str, write: Callable[[str], None]) -> None:
    """One line of the shell: a word of the shell, or a command line."""
    text = line.strip()
    if not text:
        return
    words = text.split()
    if words[0] == "help":
        if len(words) == 1:
            for out in help_lines(engine.tool):
                write(out)
        elif len(words) == 2:
            for out in help_command_lines(engine.tool, words[1]):
                write(out)
        else:
            write("ERROR 400: help takes one command name at most")
        return
    if words[0] in ("status", "exit", "quit"):
        if len(words) > 1:
            write(f"ERROR 400: {words[0]} takes no parameters")
            return
        _execute(engine, Request(command="ShowStatus" if words[0] == "status" else "Shutdown"), write)
        return
    try:
        command, params = parse_line(text)
    except ToolError as e:
        write(f"ERROR {e.code}: {e.message}")
        return
    _execute(engine, Request(command=command, params=params), write)


def _execute(engine: Engine, request: Request, write: Callable[[str], None]) -> None:
    def on_reply(reply):
        for out in reply_lines(reply):
            write(out)

    engine.execute(request, on_reply=on_reply)


def help_lines(tool: Tool) -> list[str]:
    """The commands in one group, sorted by name, with their summary; then the words of the shell."""
    specs = sorted(tool.commands.values(), key=lambda spec: spec.name)
    width = max((len(spec.name) for spec in specs), default=0)
    lines = ["Commands:"]
    for spec in specs:
        lines.append(f"  {spec.name.ljust(width)}  {spec.summary}")
    lines.append("Words of the shell: help, help <Command>, status, exit, quit.")
    lines.append("A line: <Command> key=value ... or <Command> {JSON object}. Quote a value with spaces: name=\"a b\".")
    return lines


def help_command_lines(tool: Tool, name: str) -> list[str]:
    """One command: summary, level, what it does to the hardware, and the parameters with type and default."""
    try:
        spec = resolve(tool, name)
    except ToolError as e:
        return [f"ERROR {e.code}: {e.message}"]
    lines = [f"{spec.name}: {spec.summary}", f"  level: {spec.level.value}"]
    flags = _flags(spec)
    if flags:
        lines.append(f"  {flags}")
    if not spec.params:
        lines.append("  parameters: none")
    else:
        lines.append("  parameters:")
        for param_name, param in spec.params.items():
            parts = [param.type, "required" if param.required else "optional"]
            if param.default is not None:
                parts.append(f"default {param.default}")
            if param.choices is not None:
                case = " (any case)" if param.ignore_case else ""
                parts.append("one of " + ", ".join(str(choice) for choice in param.choices) + case)
            if param.minimum is not None:
                parts.append(f"minimum {param.minimum}")
            if param.maximum is not None:
                parts.append(f"maximum {param.maximum}")
            text = f"    {param_name}: {', '.join(parts)}"
            if param.description:
                text += f": {param.description}"
            lines.append(text)
    return lines


def _flags(spec: CommandSpec) -> str:
    flags = []
    if spec.changes_hardware:
        flags.append("changes the hardware")
    if spec.long:
        flags.append("can take more than 30 s")
    if spec.interruptible:
        flags.append("the host can abort it (serve)")
    return ", ".join(flags)
