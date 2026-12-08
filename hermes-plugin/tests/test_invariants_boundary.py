"""Static invariants of the plugin's Hermes boundary (EG.8): read every score_bridge source file, no imports of the module."""
import ast
import re
import sys
from pathlib import Path

PACKAGE = Path(__file__).resolve().parent.parent / "score_bridge"
SOURCES = sorted(PACKAGE.glob("*.py"))
STDLIB = set(sys.stdlib_module_names) | {"__future__"}


def _tree(path):
    return ast.parse(path.read_text(encoding="utf8"), filename=str(path))


def _imports(tree):
    """(top-level module name, relative?) of every import statement at any depth."""
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                yield alias.name.split(".")[0], False
        elif isinstance(node, ast.ImportFrom):
            yield (node.module or "").split(".")[0], node.level > 0


def test_there_are_sources_to_check():
    assert len(SOURCES) > 20 and PACKAGE / "hermes_private.py" in SOURCES


def test_only_hermes_private_imports_anything_but_the_standard_library_and_the_package():
    offenders = []
    for path in SOURCES:
        if path.name == "hermes_private.py":
            continue
        for module, relative in _imports(_tree(path)):
            if not relative and module not in STDLIB:
                offenders.append(f"{path.name}: {module}")
    assert offenders == []


def test_only_hermes_private_loads_modules_by_name_or_reads_attributes_off_them():
    offenders = []
    for path in SOURCES:
        if path.name == "hermes_private.py":
            continue
        for node in ast.walk(_tree(path)):
            if isinstance(node, ast.Call):
                func = node.func
                name = func.attr if isinstance(func, ast.Attribute) else getattr(func, "id", "")
                if name in ("import_module", "__import__"):
                    offenders.append(f"{path.name}:{node.lineno} {name}")
    assert offenders == []


def test_no_source_names_a_hermes_credential_file_except_the_redactor_that_hides_it():
    offenders = []
    for path in SOURCES:
        text = path.read_text(encoding="utf8")
        for needle in ("auth.json", "~/.hermes/.env", '".hermes" / ".env"'):
            if needle in text and path.name != "redact.py":
                offenders.append(f"{path.name}: {needle}")
    assert offenders == []


def test_no_source_runs_a_shell_string_and_every_sqlite_connect_is_read_only():
    offenders = []
    connects = 0
    for path in SOURCES:
        text = path.read_text(encoding="utf8")
        if re.search(r"shell\s*=\s*True|os\.system\(", text):
            offenders.append(f"{path.name}: shell string")
        for node in ast.walk(ast.parse(text)):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "connect" \
                    and getattr(node.func.value, "id", "") == "sqlite3":
                connects += 1
                if "mode=ro" not in (ast.get_source_segment(text, node) or ""):
                    offenders.append(f"{path.name}:{node.lineno} sqlite3.connect without mode=ro")
    assert connects >= 1  # the check must be reading something
    assert offenders == []
