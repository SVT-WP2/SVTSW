"""The end-to-end tests of the WP tool: every command against a real prober (SENTIO), run by hand by a person at the
machine. How to run them, and the plan of the test cases: WPTool/docs/e2e-tests.md.

Not part of CI: CI runs `tests/` (the simulator, no network). These tests run only with `--e2e-config FILE`, a copy of
`e2e/config-e2e.example.yaml`; without it every test here is skipped. With `mock: true` in that file they run on the
simulator: a rehearsal of the run, with no machine.

Safety, in this file:

- The first failed test stops the run, as with `-x` (a `--maxfail` given on the command line wins).
- When a test module ends after a failure, or after a request that was cut off (Ctrl+C), or with the chuck in a state
  that the separation check would refuse, and the tool is still connected, it sends `MoveChuckSeparation` first (step 1
  of the checklist of the run on WPMIT). Then the tool ends, and gives the machine back (D16).
- A step that the checklist sends "only if" a state is seen is skipped when that state is not seen (`only_if`).

Each run writes its record into `e2e/records/<date>-<machine|mock>/` (ignored by git): `record.md`, `replies.jsonl`,
the tool's log, and the output of the modes and flows.
"""

from __future__ import annotations

import datetime
from pathlib import Path

import pytest
import yaml

from e2e_support import RECORDS_DIR, RUN, Modes, Operator, Record, SettingsError, Tool, allowed_to_move, describe_commands, load_settings, tool_env

_failed_modules: set[str] = set()
_runs: list[Run] = []  # the run of this pytest process, for the hooks that get no config


class Run:
    """Everything of one run: the settings, the record and its folder, and the config file of the tool."""

    def __init__(self, config: pytest.Config, settings_file: Path, records: Path):
        try:
            self.settings = load_settings(settings_file)
            commands = describe_commands()
        except SettingsError as e:
            raise pytest.UsageError(f"--e2e-config: {e}") from None
        stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
        self.folder = records / f"{stamp}-{'mock' if self.settings.mock else 'machine'}"
        self.folder.mkdir(parents=True, exist_ok=False)
        # The config of the tool: the machine of the settings and the log of this run. Its name matches the
        # `config-*.yaml` of WPTool/.gitignore: it has the real address.
        self.tool_config = self.folder / "config-e2e-tool.yaml"
        tool_config = {"log": str(self.folder / "wptool.log")}
        if not self.settings.mock:
            tool_config["machine"] = {"address": self.settings.address, "port": self.settings.port}
        self.tool_config.write_text(yaml.safe_dump(tool_config, sort_keys=False), encoding="utf-8")
        self.record = Record(self.folder, self.settings, commands)
        self.live = config.getoption("capture") == "no"


def pytest_addoption(parser):
    group = parser.getgroup("wptool-e2e", "the end-to-end tests of the WP tool (e2e/)")
    group.addoption("--e2e-config", metavar="FILE", help="the settings of the run: a copy of e2e/config-e2e.example.yaml")
    group.addoption("--e2e-records", metavar="FOLDER", default=str(RECORDS_DIR), help="where the record of the run goes (default: e2e/records)")


def pytest_configure(config):
    config.addinivalue_line("markers", "machine_only: not run on the simulator (it needs a real address or the lock)")
    settings_file = config.getoption("--e2e-config")
    if not settings_file:
        return
    config.stash[RUN] = Run(config, Path(settings_file), Path(config.getoption("--e2e-records")))
    _runs.append(config.stash[RUN])
    if config.option.maxfail == 0:
        config.option.maxfail = 1


def pytest_collection_modifyitems(config, items):
    run = config.stash.get(RUN, None)
    for item in items:
        if run is None:
            item.add_marker(pytest.mark.skip(reason="the e2e tests need --e2e-config FILE (WPTool/docs/e2e-tests.md)"))
        elif run.settings.mock and item.get_closest_marker("machine_only"):
            item.add_marker(pytest.mark.skip(reason="only on the machine (not on the simulator)"))


@pytest.hookimpl(wrapper=True)
def pytest_runtest_makereport(item, call):
    report = yield
    if report.failed:
        _failed_modules.add(item.nodeid.split("::")[0])
    return report


def pytest_runtest_logreport(report):
    if not _runs:
        return
    run = _runs[-1]
    if report.when == "call" or (report.when == "setup" and (report.failed or report.skipped)) or (report.when == "teardown" and report.failed):
        if report.passed:
            outcome = "passed"
        elif report.skipped:
            reason = report.longrepr[2] if isinstance(report.longrepr, tuple) else str(report.longrepr)
            outcome = f"skipped: {reason.removeprefix('Skipped: ')}"
        else:
            last = str(report.longrepr).strip().splitlines()
            outcome = f"FAILED ({report.when}): {last[-1] if last else ''}"
        run.record.outcome(report.nodeid, outcome)


@pytest.hookimpl(trylast=True)
def pytest_sessionfinish(session, exitstatus):
    # trylast: after the runner's own pytest_sessionfinish, which tears down the fixtures still set up (after a stop at
    # a failure), so that the safety MoveChuckSeparation of a module is in the record too.
    run = session.config.stash.get(RUN, None)
    if run is not None:
        run.record.finish(exitstatus)


def pytest_terminal_summary(terminalreporter, exitstatus, config):
    run = config.stash.get(RUN, None)
    if run is None:
        return
    terminalreporter.section("WP tool e2e")
    terminalreporter.write_line(f"Target: {run.settings.target}")
    terminalreporter.write_line(f"Record: {run.record.md}")
    for title, text in run.record.findings:
        terminalreporter.write_line(f"FINDING {title.split('::')[-1]}: {text}")
    if not run.record.findings:
        terminalreporter.write_line("No findings.")


# ---------------------------------------------------------------------------------------------- fixtures


@pytest.fixture(scope="session")
def run(request) -> Run:
    return request.config.stash[RUN]


@pytest.fixture(scope="session")
def settings(run):
    return run.settings


@pytest.fixture(scope="session")
def record(run) -> Record:
    return run.record


@pytest.fixture(scope="session")
def operator(run) -> Operator:
    return Operator(run.record, interactive=run.live, mock=run.settings.mock)


@pytest.fixture(scope="session")
def modes(run) -> Modes:
    return Modes(run.record, run.settings, run.folder, run.tool_config, run.live)


@pytest.fixture(scope="module")
def tool(request, run):
    """One `wptool serve` for the whole test module, not connected at its start. At its end: the safety
    MoveChuckSeparation when needed (see the top of this file), then the tool ends (Shutdown)."""
    from wptool.client import WpToolClient

    module = request.node.nodeid
    stderr = open(run.folder / "tool-stderr.log", "ab")
    client = WpToolClient(
        config=run.tool_config, mock=run.settings.mock, cwd=run.folder, env=tool_env(), stderr=stderr, on_event=run.record.event, log_level="INFO",
    )
    session = Tool(client, run.record, run.settings)
    try:
        yield session
    finally:
        try:
            unsafe = module in _failed_modules or not session.clean or (session.facts is not None and not allowed_to_move(session.facts))
            end = f"{module} (end of the module)"
            if client.alive and unsafe and session.connected(section=end):
                run.record.note("Safety: the module ended after a failure, a cut-off request or in a state that the separation check "
                                "refuses: MoveChuckSeparation first (step 1 of the checklist), then ShowStatus.", end)
                session.step("MoveChuckSeparation", expect=None, section=end)
                session.step("ShowStatus", expect=None, section=end)
        finally:
            client.close()
            stderr.close()
