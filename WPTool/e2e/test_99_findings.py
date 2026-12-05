"""E2E-99: the run ends red when it wrote findings: values that did not stop the run but need a look (the summary of
record.md lists them). The test cases: WPTool/docs/e2e-tests.md.
"""


def test_no_findings(record):
    """E2E-99.1: no findings in the whole run."""
    assert not record.findings, f"{len(record.findings)} finding(s), see the summary of {record.md}: " + "; ".join(text for _, text in record.findings)
