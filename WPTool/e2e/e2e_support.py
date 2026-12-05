"""The parts of the end-to-end tests that the test files share: the settings, the record of the run, the tool in
`serve` mode (`Tool.step`), the other modes as programs (`run_wptool`), and the person at the machine (`Operator`).

How to run the tests and the plan of the test cases: WPTool/docs/e2e-tests.md.
"""

from __future__ import annotations

import datetime
import importlib.metadata
import ipaddress
import json
import os
import platform
import re
import socket
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

import pytest

from wptool import __version__ as TOOL_VERSION
from wptool.checks.contact import CONTACT_AREAS
from wptool.checks.separation import ALLOWED, ANY_AREA
from wptool.data import DataFileError, load_data_file

E2E_DIR = Path(__file__).resolve().parent
WPTOOL_DIR = E2E_DIR.parent
FLOWS_DIR = WPTOOL_DIR / "examples" / "flows"
RECORDS_DIR = E2E_DIR / "records"

# The address that replaces the real one in everything of the record that may be posted (the repository is public).
EXAMPLE_ADDRESS = "192.0.2.10"
# The machine when the settings name none: SENTIO's port brought to this computer by the SSH tunnel of
# WPTool/docs/e2e-tests.md ("Through an SSH tunnel").
DEFAULT_MACHINE = ("localhost", 35555)
# The wait of the client for one reply: above the 900 s that the tool itself waits for an answer of SENTIO
# (ANSWER_TIMEOUT_S of wptool/connection.py), so that the tool's own 503 comes first.
CALL_TIMEOUT_S = 1000.0
# The wait for a `wptool call`, `shell` or `run` of a few queries.
MODE_TIMEOUT_S = 300.0
# The wait for a whole flow file (25 to 43 steps, InitProbing and RunPTPA take minutes).
FLOW_TIMEOUT_S = 3 * 3600.0
# The drift of one XY move of the stage, µm (WPAgent's comment, WPAgent/actions/WPImagingActions.py lines 103-106:
# X -5.6 µm, Y -10.4 µm), plus 2 µm: what the checklist of the run on WPMIT allows for a move.
DRIFT_UM = (6.0 + 2.0, 11.0 + 2.0)
# The flows that run on the simulator when the settings list none.
REHEARSAL_FLOWS = ("ER2-BAM-PTPA-TopRight", "ITS3-order-WPMIT")
ORIENTATIONS = ("North", "East", "South", "West")
SETTINGS_KEYS = {
    "mock", "machine", "mounted", "project", "alignmentProject", "die", "alignDie", "otherProject",
    "contact", "flows", "safePosition", "overtravelGap",
}
# The run of a pytest process in `config.stash` (conftest.py): its settings, record and folder.
RUN = pytest.StashKey["Run"]()
# The variables of the test seam of the tool (tests/conftest.py): never in a run on the machine.
TEST_VARIABLES = ("WPTOOL_TESTING", "WPTOOL_TEST_MACHINE", "WPTOOL_TEST_LOCK_DIR")


class SettingsError(Exception):
    """A settings file that cannot be used: the message names the key."""


@dataclass(frozen=True)
class Settings:
    source: Path
    mock: bool
    address: str | None
    port: int | None
    wafer_orientation: str
    probe_card_orientation: str
    project: str
    alignment_project: str
    die: str
    align_die: tuple[int, int]
    other_project: str
    contact: bool
    flows: tuple[str, ...]
    safe_position: bool
    overtravel_gap: float | None

    @property
    def target(self) -> str:
        if self.mock:
            return "the simulator (mock)"
        if loopback(self.address):
            return f"the machine at {self.address}:{self.port} (an SSH tunnel, or SENTIO on this computer)"
        return f"the machine {EXAMPLE_ADDRESS}:{self.port} (address replaced)"

    def orientations(self) -> dict:
        """The orientation parameters of OpenProject and InitProbing: what is mounted."""
        return {"waferOrientation": self.wafer_orientation, "probeCardOrientation": self.probe_card_orientation}


def load_settings(path: Path) -> Settings:
    """The settings file of a run (e2e/config-e2e.example.yaml). On the simulator every opt-in part is on."""
    try:
        data = load_data_file(path)
    except DataFileError as e:
        raise SettingsError(str(e)) from None
    if not isinstance(data, dict):
        raise SettingsError(f"{path}: the settings are a map of keys (see e2e/config-e2e.example.yaml)")
    unknown = sorted(set(data) - SETTINGS_KEYS)
    if unknown:
        raise SettingsError(f"{path}: unknown key(s) {', '.join(unknown)}")

    def text(key: str, default: str | None = None) -> str:
        value = data.get(key, default)
        if not isinstance(value, str) or not value.strip():
            raise SettingsError(f"{path}: {key} must be a text")
        return value.strip()

    def flag(key: str) -> bool:
        value = data.get(key, False)
        if not isinstance(value, bool):
            raise SettingsError(f"{path}: {key} must be true or false")
        return value

    mock = flag("mock")
    address = port = None
    machine = data.get("machine", {})
    if not mock:
        if not isinstance(machine, dict) or not set(machine) <= {"address", "port"}:
            raise SettingsError(f"{path}: machine has only address and port")
        address = machine.get("address", DEFAULT_MACHINE[0])
        if not isinstance(address, str) or not address.strip():
            raise SettingsError(f"{path}: machine.address must be a host name or an address")
        address = address.strip()
        port = machine.get("port", DEFAULT_MACHINE[1])
        if isinstance(port, bool) or not isinstance(port, int) or not 1 <= port <= 65535:
            raise SettingsError(f"{path}: machine.port must be an integer from 1 to 65535")
        if address == EXAMPLE_ADDRESS:
            raise SettingsError(f"{path}: machine.address is still the example address {EXAMPLE_ADDRESS}: put the real one in your copy")

    mounted = data.get("mounted")
    if not isinstance(mounted, dict) or set(mounted) != {"wafer", "probeCard"}:
        raise SettingsError(f"{path}: mounted needs wafer and probeCard (what is mounted on the prober now)")
    orientations = []
    for key in ("wafer", "probeCard"):
        value = mounted[key]
        found = [o for o in ORIENTATIONS if isinstance(value, str) and o.lower() == value.strip().lower()]
        if not found:
            raise SettingsError(f"{path}: mounted.{key} must be one of {', '.join(ORIENTATIONS)}")
        orientations.append(found[0])

    align = data.get("alignDie", {"col": -1, "row": 1})
    if not isinstance(align, dict) or set(align) != {"col", "row"} or not all(type(v) is int for v in align.values()):
        raise SettingsError(f"{path}: alignDie needs col and row, both integers")

    flows = data.get("flows") or []
    if not isinstance(flows, list) or not all(isinstance(f, str) and f.strip() for f in flows):
        raise SettingsError(f"{path}: flows is a list of flow file names (without .yaml)")
    flows = [f.strip().removesuffix(".yaml") for f in flows]
    for name in flows:
        if not (FLOWS_DIR / f"{name}.yaml").is_file():
            raise SettingsError(f"{path}: flows: there is no examples/flows/{name}.yaml")

    gap = data.get("overtravelGap")
    if gap is not None and (isinstance(gap, bool) or not isinstance(gap, (int, float)) or gap < 0):
        raise SettingsError(f"{path}: overtravelGap is a number of µm (0 or more), or null")

    contact = flag("contact")
    if flows and not contact and not mock:
        raise SettingsError(f"{path}: the flows make contact: they need contact: true")
    if mock:
        # On the simulator every part runs: the opt-in keys guard the machine.
        contact = True
        flows = flows or list(REHEARSAL_FLOWS)
        gap = 50.0 if gap is None else gap
    return Settings(
        source=path,
        mock=mock,
        address=address,
        port=port,
        wafer_orientation=orientations[0],
        probe_card_orientation=orientations[1],
        project=text("project"),
        alignment_project=text("alignmentProject", data.get("project")),
        die=text("die"),
        align_die=(align["col"], align["row"]),
        other_project=text("otherProject"),
        contact=contact,
        flows=tuple(flows),
        safe_position=flag("safePosition") or mock,
        overtravel_gap=None if gap is None else float(gap),
    )


def loopback(address: str | None) -> bool:
    """True for this computer (`localhost`, 127.x.x.x, ::1): the end of an SSH tunnel, never the name of a machine."""
    if not address:
        return False
    try:
        return ipaddress.ip_address(socket.gethostbyname(address)).is_loopback
    except (OSError, ValueError):
        return False


# ---------------------------------------------------------------------------------------------- the facts of a reply


def facts_of(reply: dict) -> dict | None:
    data = reply.get("data") or {}
    facts = data.get("facts")
    return facts if isinstance(facts, dict) else None


def hint(facts: dict | None) -> str | None:
    return (facts or {}).get("chuckZPositionState")


def area(facts: dict | None) -> str | None:
    """The work area as SENTIO gives it (`cameraMountPoint`): what the checks of the tool compare."""
    return (facts or {}).get("cameraMountPoint")


def allowed_to_move(facts: dict | None) -> bool:
    """True when the separation check of the tool allows a move in this state (ALLOWED of wptool/checks/separation.py)."""
    return (hint(facts), ANY_AREA) in ALLOWED or (hint(facts), area(facts)) in ALLOWED


def contact_area(facts: dict | None) -> bool:
    """True when the contact check of the tool allows a contact in this area (CONTACT_AREAS of wptool/checks/contact.py)."""
    return area(facts) in CONTACT_AREAS


def message(reply: dict) -> str:
    if reply.get("status") == "Success":
        return (reply.get("data") or {}).get("message", "")
    error = reply.get("error") or {}
    return f"{error.get('code')}: {error.get('message')}"


def code(reply: dict) -> int | None:
    return (reply.get("error") or {}).get("code")


def only_if(condition: bool, reason: str, record: Record | None = None) -> None:
    """A step that the checklist sends only when the state before it is seen: skip the test when it is not."""
    if not condition:
        if record is not None:
            record.note(f"Not sent: {reason}")
        pytest.skip(reason)


def current_test() -> str:
    """The node id of the running test, without the phase (`e2e/test_03_moves.py::test_x`)."""
    value = os.environ.get("PYTEST_CURRENT_TEST", "")
    return value.rsplit(" ", 1)[0] if value else "(outside a test)"


# ---------------------------------------------------------------------------------------------- the record of the run


class Redactor:
    """Replaces the real address of the machine (and the address it resolves to), the name of this computer and the
    home folder in every text of the record that may be posted."""

    def __init__(self, settings: Settings):
        pairs: list[tuple[str, str]] = []
        # localhost names no machine: it stays, so that "localhost:35555 is not reachable" (no tunnel) reads as it is.
        if settings.address and not loopback(settings.address):
            names = {settings.address}
            try:
                names.add(socket.gethostbyname(settings.address))
            except OSError:
                pass
            try:
                names.add(socket.getfqdn(settings.address))
            except OSError:
                pass
            pairs += [(name, EXAMPLE_ADDRESS) for name in names if name and name != EXAMPLE_ADDRESS]
        home = str(Path.home())
        pairs += [(home, "~"), (home.replace("\\", "/"), "~"), (home.replace("\\", "\\\\"), "~")]
        host = socket.gethostname()
        if host:
            pairs.append((host, "this-computer"))
        pairs.sort(key=lambda p: len(p[0]), reverse=True)
        # A name is replaced only as a whole name: "wpmit:35555", not "ITS3-order-WPMIT.yaml".
        self._patterns = [(re.compile(rf"(?<![\w.-]){re.escape(old)}(?![\w-])", re.IGNORECASE), new) for old, new in pairs]

    def __call__(self, text: str) -> str:
        for pattern, new in self._patterns:
            text = pattern.sub(new, text)
        return text


@dataclass
class Section:
    title: str
    items: list = field(default_factory=list)
    outcome: str = ""


class Record:
    """What the run did, step by step, in `<folder>/record.md` (rewritten after every entry, so that a run that
    stops still leaves it) and `<folder>/replies.jsonl` (every request and its whole reply). Both have the real address
    replaced: they are what may be posted on #405, after a look."""

    def __init__(self, folder: Path, settings: Settings, commands: list[str]):
        self.folder = folder
        self.settings = settings
        self.commands = commands
        self.redact = Redactor(settings)
        self.started = datetime.datetime.now().astimezone()
        self.sections: dict[str, Section] = {}
        self.findings: list[tuple[str, str]] = []
        self.answers: list[tuple[str, str]] = []
        self.sent: dict[str, dict[str, int]] = {}
        self.events: list[tuple[float, dict]] = []
        self.number = 0
        self.summary = ""
        self._lock = threading.Lock()
        self.md = folder / "record.md"
        self.jsonl = folder / "replies.jsonl"
        self.header = self._header()
        self.write()

    # -------------------------------------------------------------------------------------------- entries

    def section(self, title: str | None = None) -> Section:
        title = title or current_test()
        if title not in self.sections:
            self.sections[title] = Section(title)
        return self.sections[title]

    def event(self, event: dict) -> None:
        """`on_event` of the client (its reader thread): keep the progress events with their time."""
        with self._lock:
            self.events.append((time.monotonic(), event))

    def progress_of(self, request_id: str, started: float) -> list[str]:
        with self._lock:
            events = [(t, e) for t, e in self.events if e.get("event") == "progress" and e.get("id") == request_id]
        return [f"+{t - started:.1f} s: {e['data'].get('step')}/{e['data'].get('of')} {e['data'].get('what')}" for t, e in events]

    def step(self, section: str | None, command: str, params: dict | None, reply: dict, started: float, seconds: float) -> None:
        self.number += 1
        status = reply.get("status")
        outcome = "Success" if status == "Success" else str(code(reply))
        self.sent.setdefault(command, {})
        self.sent[command][outcome] = self.sent[command].get(outcome, 0) + 1
        progress = self.progress_of(reply.get("id", ""), started)
        self.section(section).items.append(("step", {
            "n": self.number, "command": command, "params": params, "reply": reply, "seconds": seconds, "progress": progress,
        }))
        line = {
            "n": self.number, "test": section or current_test(), "time": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
            "command": command, "params": params, "seconds": round(seconds, 2), "reply": reply, "progress": progress,
        }
        _write_file(self.jsonl, self.redact(json.dumps(line, ensure_ascii=False)) + "\n", append=True)
        facts = facts_of(reply)
        if facts and facts.get("errors"):
            self.finding(f"#{self.number} {command}: the read of the facts failed: {'; '.join(facts['errors'])}", section)
        self.write()

    def note(self, text: str, section: str | None = None) -> None:
        self.section(section).items.append(("note", text))
        self.write()

    def finding(self, text: str, section: str | None = None) -> None:
        """Something to look at after the run that did not stop it (a value off, an unexpected pair)."""
        title = section or current_test()
        self.findings.append((title, text))
        self.section(title).items.append(("finding", text))
        self.write()

    def answer(self, text: str, section: str | None = None) -> None:
        """What SENTIO answered to an open question of the plan (the values that the run on WPMIT is for)."""
        title = section or current_test()
        self.answers.append((title, text))
        self.section(title).items.append(("answer", text))
        self.write()

    def check(self, condition: bool, text: str) -> bool:
        if not condition:
            self.finding(text)
        return condition

    def output(self, title: str, args: list[str], exit_code: int | None, seconds: float, lines: list[str], file: Path | None) -> None:
        """The run of a mode of the tool as a program (call, shell, run): its exit code and the important lines."""
        self.section().items.append(("output", {"title": title, "args": args, "exit": exit_code, "seconds": seconds, "lines": lines, "file": file}))
        self.write()

    def outcome(self, title: str, outcome: str) -> None:
        self.section(title).outcome = outcome
        self.write()

    # -------------------------------------------------------------------------------------------- the file

    def _header(self) -> list[str]:
        def version(name: str) -> str:
            try:
                return importlib.metadata.version(name)
            except importlib.metadata.PackageNotFoundError:
                return "not installed"

        commit = _git("rev-parse", "--short", "HEAD") or "?"
        changed = _git("status", "--porcelain", "--", str(WPTOOL_DIR), str(WPTOOL_DIR.parent / "Shared" / "svt-wp-core"))
        s = self.settings
        return [
            "# WP tool: end-to-end run",
            "",
            f"- Started: {self.started.isoformat(timespec='seconds')}",
            f"- Target: {s.target}",
            f"- From: {platform.system()} {platform.release()}, Python {platform.python_version()}",
            f"- Tool: wp-tool {TOOL_VERSION}, svt-wp-core {version('svt-wp-core')}, sentio-prober-control {version('sentio-prober-control')}",
            f"- Code: commit {commit}{' with local changes in WPTool/ or Shared/svt-wp-core/' if changed else ''}",
            f"- Mounted (as the settings say): wafer {s.wafer_orientation}, probe card {s.probe_card_orientation}",
            f"- Project: {s.project}, aligned on {s.alignment_project}, die {s.die}, align die col={s.align_die[0]} row={s.align_die[1]}",
            f"- Opt-in parts: contact {'on' if s.contact else 'off'}, flows {', '.join(s.flows) or 'none'}, "
            f"MoveChuckSafePosition {'on' if s.safe_position else 'off'}, overtravel {'gap ' + str(s.overtravel_gap) + ' µm' if s.overtravel_gap is not None else 'off'}",
            "",
            "A real address of the machine (not localhost) is replaced with 192.0.2.10 in this file and in every `*.redacted.*` file and "
            "`replies.jsonl`. Look at them once more before you post them: no host name, no person's name.",
            "",
            "Columns: the reply (`OK` or the error code), the time of the request, and the facts of the reply: the Z hint "
            "(`chuckZPositionState`), the work area (`cameraMountPoint`), x, y, z (µm) and the open project. An empty fact: "
            "the reply has no facts (an error, a query).",
            "",
        ]

    def write(self) -> None:
        lines = list(self.header)
        for section in self.sections.values():
            lines += self._render(section)
        if self.summary:
            lines += ["", self.summary]
        _write_file(self.md, self.redact("\n".join(lines) + "\n"))

    def _render(self, section: Section) -> list[str]:
        title = section.title.split("::", 1)[-1] if "::" in section.title else section.title
        out = ["", f"## {title}", ""]
        if section.outcome:
            out += [f"_{section.outcome}_", ""]
        table = False
        for kind, item in section.items:
            if kind == "step":
                if not table:
                    if out[-1] != "":
                        out.append("")  # a table right after a list line would be read as part of the list
                    out += ["| # | Command | Params | Reply | s | Z hint | Area | x | y | z | Project |", "|---|---|---|---|---|---|---|---|---|---|---|"]
                    table = True
                out.append(_row(item))
                continue
            if table:
                out.append("")
                table = False
            if kind == "note":
                out.append(f"- {item}")
            elif kind == "finding":
                out.append(f"- **FINDING:** {item}")
            elif kind == "answer":
                out.append(f"- **ANSWER:** {item}")
            elif kind == "output":
                out += _render_output(item)
        progress = [item for kind, item in section.items if kind == "step" and item["progress"]]
        if table:
            out.append("")
        for item in progress:
            out.append(f"- Progress of #{item['n']} {item['command']}: " + "; ".join(item["progress"]))
        return out

    def finish(self, exit_status: int | str) -> None:
        """The summary at the end: what was sent, what was not, the findings, the precise move lines of the log."""
        lines = ["## Summary", "", f"- Ended: {datetime.datetime.now().astimezone().isoformat(timespec='seconds')}, pytest exit status {exit_status}"]
        outcomes = [(s.title, s.outcome) for s in self.sections.values() if s.outcome]
        failed = [t for t, o in outcomes if o.startswith("FAILED")]
        if failed:
            lines.append(f"- **Stopped at a failure:** {failed[0]}")
        lines += ["", "| Command | Sent | Replies |", "|---|---|---|"]
        for name in self.commands:
            counts = self.sent.get(name, {})
            replies = ", ".join(f"{k} x{v}" for k, v in sorted(counts.items())) or "**never sent**"
            lines.append(f"| {name} | {sum(counts.values())} | {replies} |")
        lines += ["", "### Answers to the open questions (what SENTIO reported)", ""]
        lines += [f"- {title.split('::')[-1]}: {text}" for title, text in self.answers] or ["- none"]
        lines += ["", "### Findings", ""]
        lines += [f"- {title.split('::')[-1]}: {text}" for title, text in self.findings] or ["- none"]
        log_file = self.folder / "wptool.log"
        if log_file.exists():
            text = log_file.read_text(encoding="utf-8", errors="replace")
            (self.folder / "wptool.redacted.log").write_text(self.redact(text), encoding="utf-8")
            precise = [line for line in text.splitlines() if "Precise move" in line]
            lines += ["", "### The lines `Precise move` of wptool.log", ""]
            lines += (["```text"] + precise + ["```"]) if precise else ["- none"]
        self.summary = "\n".join(lines)
        self.write()


def _row(item: dict) -> str:
    reply = item["reply"]
    facts = facts_of(reply) or {}
    data = reply.get("data") or {}
    if reply.get("status") == "Success":
        result = f"OK {data.get('message', '')}"
        extra = {k: v for k, v in data.items() if k not in ("message", "facts", "machine", "proberConnected")}
        if extra:
            result += " " + json.dumps(extra, ensure_ascii=False, separators=(",", ":"))
    else:
        result = f"**ERROR {message(reply)}**"
    params = json.dumps(item["params"], ensure_ascii=False, separators=(",", ":")) if item["params"] else ""

    def num(key: str) -> str:
        value = facts.get(key)
        return f"{value:.2f}" if isinstance(value, (int, float)) else ""

    cells = [
        str(item["n"]), item["command"], params, result, f"{item['seconds']:.1f}", facts.get("chuckZPositionState") or "",
        facts.get("cameraMountPoint") or "", num("x"), num("y"), num("z"), facts.get("projectName") or "",
    ]
    return "| " + " | ".join(c.replace("|", "\\|").replace("\n", " ") for c in cells) + " |"


def _render_output(item: dict) -> list[str]:
    out = [f"- `{item['title']}`: `wptool {' '.join(item['args'])}`: exit code {item['exit']}, {item['seconds']:.1f} s"]
    if item["file"] is not None:
        out[-1] += f", whole output in `{item['file'].name}`"
    if item["lines"]:
        out += ["", "```text"] + item["lines"] + ["```", ""]
    return out


def _write_file(path: Path, text: str, append: bool = False) -> None:
    """Write a file of the record. It never stops the run: on Windows another program (an editor, the virus scanner)
    may hold the file for a moment, so it tries again; when it still cannot, the next write of the record catches up
    (record.md is written whole each time)."""
    for attempt in range(10):
        try:
            with open(path, "a" if append else "w", encoding="utf-8") as f:
                f.write(text)
            return
        except OSError as e:
            if attempt == 9:
                print(f"\nThe record cannot write {path.name}: {e}", file=sys.stderr)
                return
            time.sleep(0.1)


def _git(*args: str) -> str:
    try:
        done = subprocess.run(["git", *args], cwd=WPTOOL_DIR, capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.SubprocessError):
        return ""
    return done.stdout.strip() if done.returncode == 0 else ""


# ---------------------------------------------------------------------------------------------- the tool


def tool_env() -> dict:
    """The environment of every tool process: this one, without the variables of the test seam."""
    env = dict(os.environ)
    for name in TEST_VARIABLES:
        env.pop(name, None)
    return env


def describe_commands() -> list[str]:
    """The commands of the tool, from `wptool describe` (without the test-only ones)."""
    done = subprocess.run([sys.executable, "-m", "wptool", "describe"], capture_output=True, env=tool_env(), timeout=60, cwd=WPTOOL_DIR)
    if done.returncode != 0:
        raise SettingsError(f"wptool describe failed (exit code {done.returncode}): {done.stderr.decode('utf-8', 'replace')}")
    return sorted(c["name"] for c in json.loads(done.stdout.decode("utf-8"))["commands"])


class Tool:
    """One `wptool serve` (through `wptool.client.WpToolClient`) for one test module. `step()` sends a request, writes
    it into the record and checks the reply against what the test expects."""

    def __init__(self, client, record: Record, settings: Settings):
        self.client = client
        self.record = record
        self.settings = settings
        self.facts: dict | None = None  # the facts of the last reply that had some
        self.clean = True  # False while a request runs: a test cut off there (Ctrl+C) leaves it False

    def step(self, command: str, params: dict | None = None, *, expect: str | int | None = "Success", section: str | None = None) -> dict:
        """Send one request. `expect`: "Success", an error code (the reply must be that error), or None (any reply)."""
        self.clean = False
        started = time.monotonic()
        reply = self.client.call(command, params, timeout=CALL_TIMEOUT_S)
        seconds = time.monotonic() - started
        self.record.step(section, command, params, reply, started, seconds)
        facts = facts_of(reply)
        if facts is not None:
            self.facts = facts
        self.clean = True
        if expect == "Success":
            assert reply.get("status") == "Success", f"{command} {params or ''}: expected Success, got {message(reply)}"
        elif isinstance(expect, int):
            assert reply.get("status") == "Error" and code(reply) == expect, (
                f"{command} {params or ''}: expected the error {expect}, got {reply.get('status')} {message(reply)}"
            )
        return reply

    def status(self) -> dict:
        """ShowStatus with the facts: the facts of this moment."""
        reply = self.step("ShowStatus")
        facts = facts_of(reply)
        assert facts is not None, f"ShowStatus has no facts: {message(reply)}"
        return facts

    def xy(self) -> tuple[float, float]:
        """GetChuckXY: the position of the chuck, µm (the Zero reference)."""
        data = self.step("GetChuckXY")["data"]
        return data["x"], data["y"]

    def connected(self, section: str | None = None) -> bool:
        """`ShowStatus {facts: false}`: whether the tool is connected now. It sends nothing to SENTIO (#426)."""
        reply = self.step("ShowStatus", {"facts": False}, section=section)
        return bool(reply["data"].get("proberConnected"))

    def note(self, text: str) -> None:
        self.record.note(text)

    def answer(self, text: str) -> None:
        self.record.answer(text)

    def check(self, condition: bool, text: str) -> bool:
        return self.record.check(condition, text)

    def check_move(self, before: tuple[float, float], after: tuple[float, float], expected: tuple[float, float], what: str) -> None:
        """A finding when an XY move is off by more than the drift of the stage."""
        dx, dy = after[0] - before[0], after[1] - before[1]
        self.note(f"{what}: moved by dx={dx:+.2f} dy={dy:+.2f} µm (expected {expected[0]:+.1f}, {expected[1]:+.1f})")
        self.check(
            abs(dx - expected[0]) <= DRIFT_UM[0] and abs(dy - expected[1]) <= DRIFT_UM[1],
            f"{what}: moved by dx={dx:+.2f} dy={dy:+.2f} µm, expected {expected[0]:+.1f}, {expected[1]:+.1f} within "
            f"{DRIFT_UM[0]:.0f}, {DRIFT_UM[1]:.0f} µm (the drift of one move)",
        )

    def move(self, command: str, params: dict | None = None) -> dict:
        """A move as the checklist sends it: when the separation check refuses it (409), write down the state that
        SENTIO reports (a finding: the simulator or ALLOWED may be wrong), send MoveChuckSeparation, and send it again."""
        reply = self.step(command, params, expect=None)
        if reply.get("status") == "Success":
            return reply
        if code(reply) == 409 and "not in separation" in message(reply):
            self.record.finding(f"{command} was refused by the separation check ({message(reply)}); sent MoveChuckSeparation and {command} again")
            self.step("MoveChuckSeparation")
            return self.step(command, params)
        raise AssertionError(f"{command} {params or ''}: expected Success, got {message(reply)}")


class Operator:
    """The person at the machine, for the steps that need eyes on SENTIO's screen or a hand on it."""

    def __init__(self, record: Record, interactive: bool, mock: bool):
        self.record = record
        self.interactive = interactive
        self.mock = mock

    def confirm(self, question: str) -> bool:
        """Ask a yes/no question. On the simulator the answer is yes; without `-s` the test is skipped."""
        if self.mock:
            self.record.note(f"Operator (the simulator: answered yes): {question}")
            return True
        if not self.interactive:
            pytest.skip("needs a person at the machine: run pytest with -s")
        print()
        answer = input(f">>> {question} [y/N] ")
        self.record.note(f"Operator: {question} -> {answer.strip()!r}")
        return answer.strip().lower() in ("y", "yes")

    def write_down(self, question: str) -> str:
        """Ask for a value seen on SENTIO's screen; it goes into the record."""
        if self.mock:
            return ""
        if not self.interactive:
            pytest.skip("needs a person at the machine: run pytest with -s")
        print()
        answer = input(f">>> {question} ")
        self.record.note(f"Operator: {question} -> {answer.strip()!r}")
        return answer.strip()


# ---------------------------------------------------------------------------------------------- the other modes


@dataclass
class ModeRun:
    exit_code: int | None
    stdout: str
    stderr: str


class Modes:
    """The modes `call`, `shell` and `run` as programs: `python -m wptool <mode> ...` with the config of the run."""

    def __init__(self, record: Record, settings: Settings, folder: Path, tool_config: Path, live: bool):
        self.record = record
        self.settings = settings
        self.folder = folder
        self.tool_config = tool_config
        self.live = live

    def options(self) -> list[str]:
        return ["--config", str(self.tool_config)] + (["--mock"] if self.settings.mock else [])

    def run(self, title: str, args: list[str], *, stdin: str | None = None, timeout: float = MODE_TIMEOUT_S, keep: str | None = None) -> ModeRun:
        """Run `wptool <args>`. Its standard output goes to the terminal too when pytest runs with -s (`live`), and
        whole into `<keep>.redacted.txt` of the record folder when `keep` is given."""
        shown = [a.replace(str(self.tool_config), "<the config of the run>").replace(str(self.folder), "<record>") for a in args]
        if self.live:
            print(f"\n--- wptool {' '.join(shown)}", flush=True)
        started = time.monotonic()
        slug = keep or re.sub(r"[^A-Za-z0-9]+", "-", title).strip("-").lower()
        stderr_file = self.folder / f"{slug}.stderr.log"
        with open(stderr_file, "wb") as err:
            proc = subprocess.Popen(
                [sys.executable, "-m", "wptool", *args], cwd=self.folder, env=tool_env(),
                stdin=subprocess.PIPE if stdin is not None else subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=err,
            )
            if stdin is not None:
                proc.stdin.write(stdin.encode("utf-8"))
                proc.stdin.close()
            lines: list[str] = []
            timer = threading.Timer(timeout, proc.kill)
            timer.start()
            try:
                for raw in iter(proc.stdout.readline, b""):
                    line = raw.decode("utf-8", "replace").rstrip("\r\n")
                    lines.append(line)
                    if self.live:
                        print(f"  | {line}", flush=True)
                exit_code = proc.wait()
            finally:
                timer.cancel()
        seconds = time.monotonic() - started
        stdout = "\n".join(lines)
        file = None
        if keep:
            file = self.folder / f"{keep}.redacted.txt"
            file.write_text(self.record.redact(stdout + "\n"), encoding="utf-8")
        # The lines of the steps and replies; not the lines of the pretty JSON after a reply (a lone "{" or "[").
        marks = ("[", "OK ", "ERROR ", "run:", "{\"", "status:", "wptool> OK", "wptool> ERROR")
        important = [line for line in lines if line.startswith(marks) and line.strip() not in ("{", "[")]
        self.record.output(title, shown, exit_code, seconds, important[-60:], file)
        stderr = stderr_file.read_text(encoding="utf-8", errors="replace")
        return ModeRun(exit_code, stdout, stderr)
