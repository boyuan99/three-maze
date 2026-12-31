"""No text of a program in Python that a person can see, a message, a log line or an option's help,
carries an id of the plan or of its decisions (docs/plan-items.md): whoever reads it does not have
that page at hand. Comments and docstrings may. test/frontend/planItems.test.ts checks the other
languages."""
import ast
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
FOLDERS = ("threemaze", "backend", "experiments", "tools")

# D1 to D11 are also rules of device protocol v1: below D12 only what is called a decision counts
ID = re.compile(r"\b(?:DPR|MOT|REN|TS|REL|OA|OD|DEC)-\d+[a-z]?\b|\bD(?:1[2-9]|[2-9]\d)\b"
                r"|\bdecisions? D\d+\b")


def test_no_message_carries_a_plan_id():
    found = []
    for path in sorted(path for folder in FOLDERS for path in (REPO / folder).rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        docstrings = {id(node.value) for node in ast.walk(tree) if isinstance(node, ast.Expr)}
        found += [f"{path.relative_to(REPO)}:{node.lineno}: {node.value.strip()}"
                  for node in ast.walk(tree)
                  if isinstance(node, ast.Constant) and isinstance(node.value, str)
                  and id(node) not in docstrings and ID.search(node.value)]
    assert not found, "\n".join(found)
