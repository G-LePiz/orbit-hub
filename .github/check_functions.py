"""Apply the function-size budget to application code, excluding bundled packages."""

import ast
from pathlib import Path


def check():
    violations = []
    for root in ('agent', 'collector', 'web'):
        for path in Path(root).rglob('*.py'):
            if 'vendor' in path.parts:
                continue
            tree = ast.parse(path.read_text(encoding='utf-8'), filename=str(path))
            for node in ast.walk(tree):
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    length = node.end_lineno - node.lineno + 1
                    if length > 100:
                        violations.append(f'{path}:{node.lineno} {node.name} ({length} lines)')
    if violations:
        raise SystemExit('Review functions over 100 lines\n' + '\n'.join(violations))


if __name__ == '__main__':
    check()
