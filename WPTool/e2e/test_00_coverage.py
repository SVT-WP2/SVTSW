"""E2E-00: the plan covers every command of the tool. Sends nothing to the machine.

The test cases: WPTool/docs/e2e-tests.md.
"""

from e2e_support import E2E_DIR


def test_every_command_has_an_e2e_test(record):
    """E2E-00.1: every command that `wptool describe` lists is sent by at least one test file of e2e/, so that a command
    added to the tool later is not forgotten here."""
    sources = [path.read_text(encoding="utf-8") for path in sorted(E2E_DIR.glob("test_*.py"))]
    missing = [name for name in record.commands if not any(f'"{name}"' in text for text in sources)]
    assert not missing, f"commands with no e2e test: {', '.join(missing)}: add a test, and its test case to e2e-tests.md"
