"""The command line of a tool, with `<command>` the command of the tool:

    <command> [--config FILE] [--mock] describe
    <command> [--config FILE] [--mock] shell  [--config FILE] [--mock] [--log-level LEVEL] [--no-log-file]
    <command> [--config FILE] [--mock] run    FILE [--config FILE] [--mock] [--log-level LEVEL] [--no-log-file]
    <command> [--config FILE] [--mock] serve  [--config FILE] [--mock] [--log-level LEVEL] [--no-log-file]
                                              [--abort-at-end-of-input]
    <command> [--config FILE] [--mock] call   [--config FILE] [--mock] [--log-level LEVEL] [--no-log-file]
                                              <Command> [key=value ...]
    <command> --version

`--config` and `--mock` stand before the mode, after it, or in both places: a host that appends the mode to the
command of a tool (the agent of a setup appends `serve ...` and `describe`) gives the tool its config file and `--mock`
in the words of that command. Given in both places, the `--config` after the mode wins, and `--mock` is on when it
stands in either place. `describe` takes them only before the mode; with `--config` it reads and checks the file as
every mode does (a wrong one: exit code 2, and no command list), without it it reads no config.

The trap of argparse: the parser of a mode copies every value it has into the result after the main parser, also its
defaults, so a default of `--config` after the mode would undo a `--config` before it. The options after the mode have
no default (`argparse.SUPPRESS`): they set a value only when they are given. The main parser holds the defaults.

Exit codes: 0 a normal end (call: a Success reply); 2 a wrong command line, config or script file; 1 a failed step of
run, an Error reply of call, or any other failure; 130 Ctrl+C; 128 plus the signal number after SIGTERM (143), SIGHUP
(129) or SIGBREAK (149, Windows). After Ctrl+C and the signals the modes run the Shutdown path first: the shutdown
hooks of the tool leave the hardware safe (`svt_tool_kit.signals`).
"""

from __future__ import annotations

import argparse
import contextlib
import logging
import sys
import traceback
from typing import TYPE_CHECKING

from svt_tool_kit import CONTRACT_VERSION
from svt_tool_kit.config import ConfigError, ToolConfig, load_config
from svt_tool_kit.engine import interruption
from svt_tool_kit.logs import LEVELS, setup_logging, use_utf8
from svt_tool_kit.modes.call import call
from svt_tool_kit.modes.describe import write_describe
from svt_tool_kit.modes.run import run_mode
from svt_tool_kit.modes.serve import serve
from svt_tool_kit.modes.shell import run_shell
from svt_tool_kit.signals import handle_signals

if TYPE_CHECKING:
    from svt_tool_kit.tool import Tool

log = logging.getLogger("svt_tool_kit")


CONFIG_HELP = "the config file (YAML or JSON): the log file, and the settings of the tool"
MOCK_HELP = "run without hardware: what that means is the tool's business"


def build_parser(tool: Tool) -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog=tool.command_name, description=tool.description)
    parser.add_argument("--version", action="version", version=f"{tool.name} {tool.version} (tool contract {CONTRACT_VERSION})")
    # Before the mode: these hold the defaults (no config, no mock).
    parser.add_argument("--config", metavar="FILE", help=f"{CONFIG_HELP}; also after the mode, where it wins")
    parser.add_argument("--mock", action="store_true", help=f"{MOCK_HELP}; also after the mode")
    common = argparse.ArgumentParser(add_help=False)
    # After the mode: no default (SUPPRESS), so that a mode does not undo what stands before it (the docstring above).
    common.add_argument("--config", metavar="FILE", default=argparse.SUPPRESS, help=CONFIG_HELP)
    common.add_argument("--mock", action="store_true", default=argparse.SUPPRESS, help=MOCK_HELP)
    common.add_argument(
        "--log-level", metavar="LEVEL", type=str.upper, choices=LEVELS, default="INFO",
        help="the level of the log on the error output (the log file always gets DEBUG); default INFO",
    )
    common.add_argument(
        "--no-log-file", action="store_true",
        help="open no log file, also when the config names one: the log goes only to the error output (a service)",
    )
    modes = parser.add_subparsers(dest="mode", required=True, metavar="MODE")
    modes.add_parser(
        "describe",
        help="print the command list as JSON and end; --config and --mock only before the mode: with --config the file "
        "is read and checked first",
    )
    modes.add_parser("shell", parents=[common], help="read a command line, print the reply, repeat")
    run = modes.add_parser("run", parents=[common], help="run the steps of a script file and stop at the first error")
    run.add_argument("file", metavar="FILE", help="the script file (YAML or JSON): a list of steps")
    serve_mode = modes.add_parser("serve", parents=[common], help="the JSON mode: one JSON line in, one JSON line out")
    serve_mode.add_argument(
        "--abort-at-end-of-input", action="store_true",
        help="when the input ends (the host closed it or died), ask the running command to stop if it is "
        "interruptible, and run no request that still waits; for a host, not for a file piped in",
    )
    call_mode = modes.add_parser("call", parents=[common], help="run one command, print its reply as one JSON line, end")
    call_mode.add_argument("command", metavar="Command", help="the command; every word after it is a parameter")
    call_mode.add_argument("words", metavar="key=value", nargs=argparse.REMAINDER, help="the parameters, or one JSON object")
    return parser


def main(tool: Tool, argv: list[str] | None = None) -> int:
    use_utf8()
    try:
        args = build_parser(tool).parse_args(argv)
    except SystemExit as e:
        # argparse ends a wrong command line with 2, and --help and --version with 0: main returns the code.
        return e.code if isinstance(e.code, int) else (0 if e.code is None else 2)
    try:
        tool.check_registration()
    except ValueError as e:
        # A mistake of the tool (a test tool without a test type): every mode refuses to start.
        print(f"{tool.command_name}: {e}", file=sys.stderr, flush=True)
        return 1
    if args.mode == "describe":
        # Without --config describe reads no config. With it, a wrong file ends describe as it ends every mode (exit
        # code 2, no command list): a host sees a tool with a wrong config as a tool that cannot run tests. describe
        # opens no log file.
        if args.config is not None and _config(tool, args) is None:
            return 2
        sys.stdout.flush()
        return write_describe(tool, sys.stdout.buffer)
    config = _config(tool, args)
    if config is None:
        return 2
    # --no-log-file wins over the config key log: no file is opened, whatever the config says.
    log_file = None if args.no_log_file else config.log
    try:
        logs = setup_logging(args.log_level, log_file)
    except OSError as e:
        print(f"config: log: cannot open {config.log}: {e.strerror or e}", file=sys.stderr, flush=True)
        return 2
    try:
        log.debug(
            "%s %s: mode %s, config %s, mock %s, log file %s",
            tool.name, tool.version, args.mode, config.path, config.mock, log_file or "none (--no-log-file)",
        )
        # SIGTERM, SIGHUP, SIGBREAK raise SystemExit(128 + number): the modes' finally blocks run the Shutdown path.
        with handle_signals():
            return _run_mode(tool, args, config)
    except KeyboardInterrupt:
        # Ctrl+C outside a command (the modes catch it inside): the modes ran the Shutdown path in their finally.
        return 130
    except Exception as e:
        cause = interruption(e)
        if isinstance(cause, KeyboardInterrupt):
            # Ctrl+C that a lock turned into another error on its way up: still Ctrl+C (svt_tool_kit.engine.interruption).
            log.warning("Ctrl+C came out as %s: the tool ends with 130", type(e).__name__)
            return 130
        if cause is not None:
            raise cause
        log.exception("%s failed", tool.name)
        return 1
    finally:
        logs.close()


def _config(tool: Tool, args: argparse.Namespace) -> ToolConfig | None:
    """The checked config of the command line, or None after its message on the error output (exit code 2).

    While the config hook of the tool runs, the standard output is the error output: what a hook prints must not stand
    in front of the command list of describe or the ready line of serve (their standard output carries only JSON)."""
    try:
        with contextlib.redirect_stdout(sys.stderr):
            return load_config(tool, args.config, args.mock)
    except ConfigError as e:
        print(e, file=sys.stderr, flush=True)
        if e.__cause__ is not None:
            # A fault of the config hook of the tool: its traceback after the line (the log is not set up yet).
            traceback.print_exception(e.__cause__, file=sys.stderr)
            sys.stderr.flush()
        return None


def _run_mode(tool: Tool, args: argparse.Namespace, config: ToolConfig) -> int:
    if args.mode == "shell":
        return run_shell(tool, config)
    if args.mode == "run":
        return run_mode(tool, args.file, config)
    # serve and call: the real standard output carries only the protocol lines (contract rule 4). Everything else
    # that prints (the code of the tool, a library) goes to the error output while the tool runs.
    sys.stdout.flush()
    protocol = sys.stdout.buffer
    with contextlib.redirect_stdout(sys.stderr):
        if args.mode == "serve":
            return serve(tool, config, sys.stdin.buffer, protocol, abort_at_end_of_input=args.abort_at_end_of_input)
        return call(tool, config, args.command, args.words, protocol)
