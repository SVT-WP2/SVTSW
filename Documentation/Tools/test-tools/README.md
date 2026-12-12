# Test tools: start here

The start page for anyone, person or AI agent, who works on a ticket of the test tools: feature
[#465](https://github.com/SVT-WP2/SVTSW/issues/465) and its sub-issues. The tickets are written to be done one per
session, by somebody who has not seen the discussion behind them. This page and [progress.md](progress.md) carry what
one session must pass to the next.

## Read, in this order

1. **The ticket.** It names what to read for it, what to build, the tests, and when it is done.
2. **This page**, then **[progress.md](progress.md)**: what earlier tickets did differently from their text, and what
   they found. It wins over a ticket where they differ, because it is newer.
3. **The plan**: [2026-12-test-tools-poc](../../decisions/2026-12-test-tools-poc.md), the same text as #465. Above all
   the decisions D1 to D12 that the ticket names.
4. **The tool contract**: [tool-contract.md](../tool-contract.md).
5. **The code of the earlier tickets**: the kit, `Shared/svt-tool-kit/` (its [README](../../../Shared/svt-tool-kit/README.md)
   first), and the tool of the family, `TestTools/<Family>/`.

**A team that writes the test tool of its family** starts at [TestTools/README.md](../../../TestTools/README.md): what a
test tool is, and how to write one by copying the Dummy tool ([TestTools/Dummy/](../../../TestTools/Dummy/README.md)).

The kit is a copy of the frame of the WP tool. When a comment of the kit is not enough, the WP tool
([its start page](../wp-tool/README.md)) tells why the frame is as it is.

## The tickets

| # | Ticket | Branch | Needs |
|---|---|---|---|
| [#466](https://github.com/SVT-WP2/SVTSW/issues/466) | T1: Shared :: Tool Kit :: Frame of a Tool (Modes, Engine, JSON Lines) | `466-tool-kit-frame` | the feature branch |
| [#467](https://github.com/SVT-WP2/SVTSW/issues/467) | T2: Shared :: Tool Kit :: Abort and the Test Profile (RunTest) | `467-tool-kit-test-profile` | #466 |
| [#468](https://github.com/SVT-WP2/SVTSW/issues/468) | T3: Test Tools :: Dummy :: Simulated Test Family | `468-dummy-test-tool` | #467 |

The feature branch `465-dummy-test-tool` is cut from `425-wp-agent-next`: it has the newest `WPTool/`, which #466
copies from. A ticket never creates the feature branch; if it does not exist, stop and ask the owner (or the
session that runs the tickets for the owner).

## Branches and pull requests

- **One commit per ticket** on the feature branch `465-dummy-test-tool`. Each ticket is done on its own branch, with
  the name of the table, cut from the tip of `465-dummy-test-tool`. Commit on it as often as you like. The session
  that runs the tickets for the owner has the work reviewed, and squashes it into one commit on the feature branch.
- **No pull request per ticket, and nothing is pushed** while a ticket is done. When the three tickets are in, the
  owner opens **one pull request of the whole feature** into `425-wp-agent-next`. CI runs on Linux and Windows there.
- Commit messages: `#<issue> :: <what the commit does>`, as in the rest of the repository. No AI attribution lines in
  commit messages.
- What a ticket did differently from its text, and what the later tickets must know, goes into
  [progress.md](progress.md), in the same commit as the work.
- Before a ticket is done, the checks below pass with Python 3.12 on Linux. Windows runs in CI of the feature pull
  request; a ticket says in its notes what it could not run on Windows.

## How to run the checks

From the folder of the kit, with Python 3.12, in a virtual environment `.venv` (git ignores it). The tools must
work on Linux and Windows, and in production they run on a server with RHEL 9.

Linux. On RHEL 9 there is no `python` and no `pip` outside a virtual environment, and `python3` is 3.9: install the
package `python3.12` (AppStream) first.

```sh
cd Shared/svt-tool-kit
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -e ".[dev]"
python -m flake8
python -m pytest -q -rs
python tests/example_tool.py describe
python tests/example_test_tool.py describe
```

Windows (PowerShell):

```powershell
cd Shared\svt-tool-kit
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
python -m flake8
python -m pytest -q -rs
python tests\example_tool.py describe
python tests\example_test_tool.py describe
```

The local checks of a ticket run on Linux in two containers, each as a normal user: `python:3.12-slim` (Debian) and
Red Hat UBI 9 (`registry.access.redhat.com/ubi9/python-312`), with the system `/usr/bin/python3.12` of RHEL 9 in a
virtual environment of its own, as on the server.

`-rs` names every skipped test and why. A test that can run only on Windows is skipped on Linux, and the other way
round; every other test runs.

The kit is installed from its folder, never by its name from PyPI. A tool installs it the same way, in its
`requirements.txt`: `-e ../../Shared/svt-tool-kit[json5]`.

The checks of the Dummy tool (#468), from its folder, in a virtual environment `.venv` of its own (git ignores it):

```sh
cd TestTools/Dummy
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m flake8 dummytool tests
python -m pytest tests -q -rs
dummytool describe
dummytool run examples/run-voltage-sweep.yaml
```

Windows (PowerShell):

```powershell
cd TestTools\Dummy
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m flake8 dummytool tests
python -m pytest tests -q -rs
dummytool describe
dummytool run examples\run-voltage-sweep.yaml
```

If PowerShell refuses to run `Activate.ps1` (the default policy of a Windows client does), allow scripts for this
window only with `Set-ExecutionPolicy -Scope Process Bypass`, or skip the activation and run
`.venv\Scripts\python.exe -m ...` and `.venv\Scripts\dummytool.exe ...` directly.

The last check runs the sweep of the plan (about 4 s) and writes `out/voltage-sweep` into the working directory (git
ignores `out/`; remove it before the next run: every run needs its own folder). CI runs the first four on Linux and
Windows (`.github/workflows/test-tools-dummy.yml`). The local checks run all of them in the two containers, the last
one in a new working directory outside the repository.

## Rules for every ticket

- **Side by side.** Nothing of `WPTool/`, `WPAgent/`, `WPAgentNext/`, `TestAgent/` and `ITS3TestAgent/` changes. The
  kit and the test tools import nothing from them.
- **No Kafka, no database, no users** in a tool or in the kit. A tool does not know who sent a command, and it knows
  no DB id.
- **The contract page is the authority** (`Documentation/Tools/tool-contract.md`). A change of the behaviour of the
  lines changes the page in the same commit.
- **A tool leaves its hardware safe when it ends**, on every way out.
- **The repository is public.** No real address, host name, password, token or person's name in code, tests, logs,
  examples or commit messages. Use the documentation addresses `192.0.2.x`.
- **Windows and Linux, Python 3.12.** The tests need no network and no hardware.
- **Plain English** in messages, docs and commit messages: short sentences, no jargon that the reader has to look up.
- **One commit per ticket** on `465-dummy-test-tool` (see "Branches and pull requests"). Branch name
  `<issue>-<short-name>`. Commit messages `#<issue> :: <what the commit does>`. No AI attribution lines. The notes for
  later tickets go into [progress.md](progress.md).

## When the ticket and the code disagree

The tickets were written before the code, and they can be wrong.

- A small mistake (a name, a test that cannot work as written): fix it in your work, and say what and why in
  [progress.md](progress.md).
- A rule that cannot hold, or a change of design that later tickets or a host rely on (the tool contract, a file
  name, a command name, a parameter): stop and ask the owner, or the session that runs the tickets for the owner.
  Do not decide it alone.
- Never weaken a safety rule (the shutdown hooks, the clean-up of a test, one request at a time) to make a test pass.
