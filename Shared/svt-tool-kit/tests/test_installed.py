"""A normal (not editable) install of the kit works, and the kit imports nothing of the WP tool, of svt-wp-core, of
Kafka or of a database driver.

The test builds a wheel of the package (pip wheel --no-deps) from a copy of its sources, unpacks it into a temporary
folder, and runs the check in a child Python with that folder first on `sys.path`. Unlike svt-wp-core, the kit needs
PyYAML: the child sees the installed packages (no -I, no -S), and the check makes sure that the kit itself comes from
the unpacked wheel, not from the editable install of the test run. An editable install proves nothing about the files
of the wheel, because it reads them from the source folder.

pip builds the wheel with the setuptools of the extra dev (--no-build-isolation), so the test needs no network.

Run (from Shared/svt-tool-kit):  python -m pytest tests/test_installed.py -q
"""

import importlib.util
import json
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

import svt_tool_kit

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
MODULE_FILES = [
    "svt_tool_kit/__init__.py",
    "svt_tool_kit/abort.py",
    "svt_tool_kit/builtin.py",
    "svt_tool_kit/cli.py",
    "svt_tool_kit/config.py",
    "svt_tool_kit/data.py",
    "svt_tool_kit/engine.py",
    "svt_tool_kit/events.py",
    "svt_tool_kit/harness.py",
    "svt_tool_kit/launch.py",
    "svt_tool_kit/lines.py",
    "svt_tool_kit/logs.py",
    "svt_tool_kit/params.py",
    "svt_tool_kit/programs.py",
    "svt_tool_kit/registry.py",
    "svt_tool_kit/replies.py",
    "svt_tool_kit/signals.py",
    "svt_tool_kit/testtool.py",
    "svt_tool_kit/tool.py",
    "svt_tool_kit/modes/__init__.py",
    "svt_tool_kit/modes/call.py",
    "svt_tool_kit/modes/describe.py",
    "svt_tool_kit/modes/run.py",
    "svt_tool_kit/modes/serve.py",
    "svt_tool_kit/modes/shell.py",
]
# Top-level packages that the kit must never import: the WP tool and its shared core, Kafka clients, database drivers.
FORBIDDEN = [
    "wptool", "svt_wp_core", "sentio_prober_control",
    "confluent_kafka", "kafka", "aiokafka",
    "psycopg", "psycopg2", "asyncpg", "pymysql", "MySQLdb", "mysql", "sqlite3", "sqlalchemy", "pymongo", "redis",
]

CHECK = r"""
import importlib
import json
import pkgutil
import sys

sys.path.insert(0, sys.argv[1])
forbidden = set(json.loads(sys.argv[2]))
before = {name.split(".")[0] for name in sys.modules}

import svt_tool_kit
from svt_tool_kit import Level, Param, Tool
from svt_tool_kit.harness import run_request

names = ["svt_tool_kit"] + [m.name for m in pkgutil.walk_packages(svt_tool_kit.__path__, "svt_tool_kit.")]
for name in names:
    importlib.import_module(name)

tool = Tool(name="installed-tool", version="1.0.0", command="installedtool", description="A check of the install.")
tool.command(name="Add", summary="Add two numbers", level=Level.USER,
             params={"a": Param("number", required=True), "b": Param("number", required=True)})(
    lambda ctx, a, b: {"message": "Added", "sum": a + b})
reply, events = run_request(tool, "Add", {"a": "1", "b": 2})
print(json.dumps({
    "package": svt_tool_kit.__file__,
    "version": svt_tool_kit.__version__,
    "contract": svt_tool_kit.CONTRACT_VERSION,
    "modules": names,
    "reply": reply.to_dict(),
    "forbidden": sorted(({name.split(".")[0] for name in sys.modules} - before) & forbidden),
    "yaml": sys.modules["yaml"].__file__,
}))
"""


@pytest.fixture(scope="module")
def wheel(tmp_path_factory):
    """The wheel, built from a copy of the sources, so that the build leaves nothing (build/, *.egg-info) in the folder.
    The copy has tests/ too, so that the check that the tests are not in the wheel can fail."""
    assert importlib.util.find_spec("setuptools") is not None, "setuptools is missing: install the extra dev"
    sources = tmp_path_factory.mktemp("sources")
    for name in ["pyproject.toml", "README.md"]:
        shutil.copy2(PACKAGE_ROOT / name, sources / name)
    for folder in ["svt_tool_kit", "tests"]:
        shutil.copytree(PACKAGE_ROOT / folder, sources / folder, ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache", "*.log"))

    out = tmp_path_factory.mktemp("wheel")
    run = subprocess.run([sys.executable, "-m", "pip", "wheel", ".", "--no-deps", "--no-build-isolation", "-w", str(out)],
                         cwd=sources, capture_output=True, text=True, timeout=600)
    assert run.returncode == 0, f"pip wheel failed:\n{run.stdout}\n{run.stderr}"
    wheels = list(out.glob("svt_tool_kit-*.whl"))
    assert len(wheels) == 1, wheels
    return wheels[0]


def test_the_wheel_holds_the_modules_and_not_the_tests(wheel):
    names = set(zipfile.ZipFile(wheel).namelist())
    for name in MODULE_FILES:
        assert name in names, f"{name} is not in {wheel.name}"
    assert not [n for n in names if n.startswith("tests/")], "the tests must not be in the wheel"
    metadata = next(n for n in names if n.endswith(".dist-info/METADATA"))
    text = zipfile.ZipFile(wheel).read(metadata).decode("utf-8")
    assert "Requires-Dist: PyYAML==6.0.2" in text
    assert "Requires-Python: >=3.12" in text


def test_the_kit_runs_from_the_install_and_imports_nothing_forbidden(wheel, tmp_path):
    site = tmp_path / "site"
    zipfile.ZipFile(wheel).extractall(site)
    run = subprocess.run([sys.executable, "-c", CHECK, str(site), json.dumps(FORBIDDEN)],
                         cwd=tmp_path, capture_output=True, text=True, encoding="utf-8", timeout=120)
    assert run.returncode == 0, f"the check failed:\n{run.stdout}\n{run.stderr}"
    result = json.loads(run.stdout.strip().splitlines()[-1])

    assert Path(result["package"]).resolve().is_relative_to(site.resolve()), result["package"]
    assert {name.replace(".", "/") for name in result["modules"]} >= {f[:-3].removesuffix("/__init__") for f in MODULE_FILES}
    assert result["reply"] == {"status": "Success", "data": {"message": "Added", "sum": 3.0}}
    assert result["forbidden"] == []
    # PyYAML comes from the installed packages, not from the wheel.
    assert not Path(result["yaml"]).resolve().is_relative_to(site.resolve())

    version = wheel.name.split("-")[1]
    assert result["version"] == version == svt_tool_kit.__version__, "__version__ and the version of pyproject.toml differ"
    assert result["contract"] == "0.2"
