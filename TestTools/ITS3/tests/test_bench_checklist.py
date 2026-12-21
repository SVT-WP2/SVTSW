"""The checklist of the first run at the bench (docs/bench-checklist.md, #500).

It must name every item of the list "To confirm at the bench" of docs/poc/progress.md, and every item of the list of
the kit ("What only a run at a real setup can show, from #494", in Documentation/Tools/test-tools/progress.md), in its
table "Every item, and its step": an item that a later ticket adds to either list fails this test until the checklist
says where it is checked. Every link of the table leads to a step of the checklist, and every step says what to do, what
to look at, what to write down, what to do when it fails, and whether it may be repeated. Its first two steps run here
against the stand-in, with --mock: the Ctrl+C of T1 (the lines of the log and the fields of result.json that T1 names),
and the few lines of Python of T2 (the abort as the agent sends it).
"""

from __future__ import annotations

import json
import os
import re
import signal
import subprocess
import sys
import time
from pathlib import Path

import yaml

from conftest import EXAMPLES, TIMEOUT_S, TOOL_ROOT

CHECKLIST = TOOL_ROOT / "docs" / "bench-checklist.md"
PROGRESS = TOOL_ROOT / "docs" / "poc" / "progress.md"
KIT_PROGRESS = TOOL_ROOT.parent.parent / "Documentation" / "Tools" / "test-tools" / "progress.md"
KIT_LIST = "### What only a run at a real setup can show, from #494"
LABELS = ("**Do**", "**Look at**", "**Write down**", "**When it fails**", "**Repeat**")
ROW = re.compile(r"^\| (\d+|K\d+) \| ([^|]+) \| (.+) \|$", re.MULTILINE)
LINK = re.compile(r"\]\(#([^)]+)\)")


def section(text: str, heading: str) -> str:
    """The text under a heading (a whole line), up to the next heading of the same level or higher. A line in a block of
    code is never a heading (the comments of the Python of T2 start with #)."""
    level = len(heading) - len(heading.lstrip("#"))
    lines = text.split("\n")
    start = lines.index(heading) + 1
    fenced = False
    for end in range(start, len(lines)):
        if lines[end].startswith("```"):
            fenced = not fenced
        elif not fenced and re.match(rf"#{{1,{level}}} ", lines[end]):
            return "\n".join(lines[start:end])
    return "\n".join(lines[start:])


def anchor(heading: str) -> str:
    """The anchor that GitHub gives a heading: lower case, without punctuation but `-` and `_`, spaces as `-`."""
    return re.sub(r"[^\w\- ]", "", heading.strip().lower()).replace(" ", "-")


def bench_items() -> list[str]:
    return re.findall(r"^(\d+)\. \*\*", section(PROGRESS.read_text(encoding="utf-8"), "## To confirm at the bench"), re.MULTILINE)


def kit_items() -> list[str]:
    return re.findall(r"^- ", section(KIT_PROGRESS.read_text(encoding="utf-8"), KIT_LIST), re.MULTILINE)


def rows() -> dict[str, tuple[str, str]]:
    text = section(CHECKLIST.read_text(encoding="utf-8"), "## Every item, and its step")
    found = ROW.findall(text)
    table = {item: (what, where) for item, what, where in found}
    assert len(table) == len(found), "an item has two rows"
    return table


def steps() -> dict[str, str]:
    """Every step of the checklist (a heading `### <letter><number>. <name>`): its anchor and its text."""
    text = CHECKLIST.read_text(encoding="utf-8")
    headings = re.findall(r"^### ([A-Z]\d+\. .+)$", text, re.MULTILINE)
    return {anchor(heading): section(text, f"### {heading}") for heading in headings}


def test_the_list_to_confirm_at_the_bench_is_numbered_without_a_gap():
    items = bench_items()
    assert items == [str(number) for number in range(1, len(items) + 1)]
    assert len(items) >= 59  # 53 of #495 to #498, 6 of #500


def test_every_item_of_the_list_has_its_row_in_the_checklist():
    table = rows()
    assert sorted(item for item in table if not item.startswith("K")) == sorted(bench_items()), \
        "the table of docs/bench-checklist.md must name every item of 'To confirm at the bench' of docs/poc/progress.md"


def test_every_item_of_the_list_of_the_kit_has_its_row_in_the_checklist():
    table = rows()
    assert len(kit_items()) >= 8
    assert sorted(item for item in table if item.startswith("K")) == sorted(f"K{n}" for n in range(1, len(kit_items()) + 1)), \
        f"the table of docs/bench-checklist.md must name every item of '{KIT_LIST}' of the progress page of the kit, K1 to Kn"


def test_every_row_leads_to_a_step_of_the_checklist():
    known = steps()
    for item, (what, where) in rows().items():
        links = LINK.findall(where)
        if not links:
            assert where.startswith("does not apply"), item
            continue
        for link in links:
            assert link in known, f"item {item}: #{link} is no step of the checklist"
    # Every link of the whole checklist leads somewhere.
    text = CHECKLIST.read_text(encoding="utf-8")
    headings = {anchor(heading) for heading in re.findall(r"^#+ (.+)$", text, re.MULTILINE)}
    assert set(LINK.findall(text)) <= headings


def test_every_step_says_what_to_do_look_at_write_down_when_it_fails_and_whether_to_repeat_it():
    found = steps()
    assert len(found) >= 25
    for name, text in found.items():
        if name.startswith("r"):
            continue  # what to bring back: a list
        assert [label for label in LABELS if label not in text] == [], name


def test_the_tool_alone_starts_with_the_abort_on_a_short_sequence_with_a_person_watching():
    names = [name for name in steps() if name.startswith("t")]
    assert names[0].startswith("t1-the-abort-first")
    first = steps()[names[0]]
    assert "a person watches the setup" in first and "the primary" in first and "Ctrl+C" in first


def flat(text: str) -> str:
    """A text of the page as one line: the line breaks of Markdown, and the indent of a list, are one space."""
    return " ".join(text.split())


def script_file(path: Path, sequence: str) -> None:
    """A script file of `run` with one test of a sequence of the stand-in, and the example setup configuration."""
    path.write_text(yaml.safe_dump([{"command": "RunTest", "params": {
        "testType": "Sequence",
        "testConfig": json.dumps({"sequence": f"Configs/SequenceConfigs/{sequence}.json5", "timeoutMinutes": 1}),
        "setupConfig": (EXAMPLES / "setup-config.json5").read_text(encoding="utf-8"),
        "dut": {"name": "CHIP-0001"},
        "outputDir": "out/abort",
    }}]), encoding="utf-8")


def test_the_ctrl_c_of_step_t1_shows_the_lines_that_t1_names(tmp_path):
    """T1 as a person does it, against the stand-in: `its3tool run` in a session of its own (the foreground group of a
    terminal), and SIGINT to that group once the program runs, as Ctrl+C sends it. The program of the stand-in ignores
    the interrupt, so the stop goes on to the terminate (1 s in the local file of the test). The lines of `its3tool.log`
    and the fields of `result.json` that T1 tells a person to read are there, and T1 names each of them. The stop fields
    of the summary stay null after a Ctrl+C: T1 says so."""
    t1 = flat(steps()["t1-the-abort-first-ctrlc-on-a-short-sequence"])
    local = tmp_path / "short-stop.yaml"
    local.write_text("stop: {interruptSeconds: 1, terminateSeconds: 1}\n", encoding="utf-8")
    script_file(tmp_path / "try-ctrl-c.yaml", "standin_ignores_interrupt")
    log = tmp_path / "its3tool.log"
    tool = subprocess.Popen([sys.executable, "-m", "its3tool", "--config", str(local), "--mock", "run", "try-ctrl-c.yaml"], cwd=tmp_path,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    try:
        deadline = time.monotonic() + TIMEOUT_S / 2
        while "RunSequence: start" not in (log.read_text(encoding="utf-8") if log.exists() else ""):
            assert time.monotonic() < deadline, "RunSequence did not start"
            time.sleep(0.1)
        time.sleep(0.5)
        os.killpg(tool.pid, signal.SIGINT)
        assert tool.wait(timeout=TIMEOUT_S / 2) == 130
    finally:
        if tool.poll() is None:
            os.killpg(tool.pid, signal.SIGKILL)
            tool.wait()

    text = log.read_text(encoding="utf-8")
    lines = [
        "RunSequence: Ctrl+C: SIGINT to its process group",
        "RunSequence: it still runs 1 s after the interrupt: SIGTERM to its process group",
        "Sequence: KeyboardInterrupt; the clean-up runs and result.json is written, then the tool ends",
        "The test did not end in the normal way: the safe state step runs",
        "The setup is in its safe state (",
    ]
    for line in lines:
        assert line in text, line
        assert re.sub(r"runs 1 s after", "runs 10 s after", line) in t1, f"T1 does not name: {line}"
    assert text.index(lines[0]) < text.index(lines[1]) < text.index(lines[2]) < text.index(lines[3])
    data = json.loads((tmp_path / "out" / "abort" / "result.json").read_text(encoding="utf-8"))
    summary = data["summary"]
    assert (data["resultStatus"], data["message"], summary["safeState"]) == ("CANCELLED", "Sequence CANCELLED: the tool was stopped", "done")
    assert [summary[key] for key in ("stoppedWith", "stopSeconds", "exitCode", "signal")] == [None] * 4
    assert "`Sequence CANCELLED: the tool was stopped`" in t1 and "stay `null` after a Ctrl+C" in t1


def test_the_abort_like_the_agent_of_step_t2_runs_against_the_stand_in(tmp_path):
    """The script of T2, as a person saves it, with `its3tool --mock`: a sequence of the stand-in that waits for ever,
    aborted after 3 s. The reply is CANCELLED, the program was ended by the interrupt, the safe state of the stand-in ran,
    and the log of the tool (printed at the end) shows the interrupt step of the stop."""
    text = steps()["t2-the-abort-as-the-agent-does-it-serve-and-its-control-line"]
    [code] = re.findall(r"```python\n(.*?)```", text, re.DOTALL)
    assert code.startswith("# abort-like-the-agent.py")
    script = tmp_path / "abort-like-the-agent.py"
    script.write_text(code, encoding="utf-8")
    run_file = tmp_path / "try-hangs.yaml"
    script_file(run_file, "standin_hangs")

    result = subprocess.run([sys.executable, str(script), run_file.name, "3", sys.executable, "-m", "its3tool", "--mock"], cwd=tmp_path,
                            capture_output=True, text=True, encoding="utf-8", timeout=TIMEOUT_S)

    assert result.returncode == 0, result.stdout + result.stderr
    lines = result.stdout.splitlines()
    assert any(line.startswith("the abort, 3.") for line in lines), result.stdout
    [reply] = [json.loads(line) for line in lines if line.startswith("{") and "event" not in json.loads(line)
               and json.loads(line).get("id") == "bench"]
    assert (reply["status"], reply["data"]["resultStatus"], reply["data"]["message"]) == \
        ("Success", "CANCELLED", "Sequence CANCELLED: RunSequence was ended")
    summary = reply["data"]["summary"]
    assert (summary["stoppedWith"], summary["exitCode"], summary["safeState"]) == ("interrupt", 130, "done")
    assert "RunSequence: the abort: SIGINT to its process group" in result.stderr
    assert (tmp_path / "out" / "abort" / "result.json").is_file()
