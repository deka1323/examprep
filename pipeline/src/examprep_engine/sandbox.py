"""Runs the short programs the model writes to verify a maths answer.

Defence in depth, because the code is model-written:
1. A static allow-list: only arithmetic, comparisons, simple loops/comprehensions, a few
   built-ins and the `math` / `fractions` modules. No attribute access except `math.*`, no
   dunder names, no other imports, no I/O, no exec/eval/open.
2. A separate, isolated interpreter (`python -I -S`) with an empty environment.
3. Resource limits (CPU time, memory, no child processes, no files) and a wall-clock timeout.
In production the engine runs in its own container with no inbound ports.
"""

import ast
import json
import resource
import subprocess
import sys
from dataclasses import dataclass

ALLOWED_NODES = (
    ast.Module,
    ast.Expr,
    ast.Assign,
    ast.AugAssign,
    ast.AnnAssign,
    ast.Name,
    ast.Load,
    ast.Store,
    ast.Constant,
    ast.BinOp,
    ast.UnaryOp,
    ast.BoolOp,
    ast.Compare,
    ast.IfExp,
    ast.Call,
    ast.Attribute,
    ast.List,
    ast.Tuple,
    ast.Dict,
    ast.Set,
    ast.ListComp,
    ast.SetComp,
    ast.GeneratorExp,
    ast.DictComp,
    ast.comprehension,
    ast.For,
    ast.If,
    ast.While,
    ast.Break,
    ast.Continue,
    ast.Subscript,
    ast.Slice,
    ast.Import,
    ast.ImportFrom,
    ast.alias,
    ast.keyword,
    ast.operator,
    ast.unaryop,
    ast.boolop,
    ast.cmpop,
)
ALLOWED_CALLS = {
    "abs",
    "round",
    "min",
    "max",
    "sum",
    "range",
    "len",
    "int",
    "float",
    "pow",
    "divmod",
    "sorted",
    "list",
    "tuple",
    "set",
    "Fraction",
    "all",
    "any",
    "enumerate",
    "zip",
    "str",
}
ALLOWED_IMPORTS = {("math", None), ("fractions", "Fraction")}

RUNNER = r"""
import json, math, sys
from fractions import Fraction
SAFE = {name: __builtins__[name] if isinstance(__builtins__, dict) else getattr(__builtins__, name)
        for name in %(builtins)r}
MODULES = {"math": math, "fractions": sys.modules["fractions"]}
SAFE["__import__"] = lambda name, *a, **k: MODULES[name]
scope = {"__builtins__": SAFE, "math": math, "Fraction": Fraction}
exec(compile(sys.stdin.read(), "<verification>", "exec"), scope)
value = scope.get("answer")
if isinstance(value, Fraction):
    value = float(value)
if value is not None and not isinstance(value, (int, float)):
    value = str(value)
print(json.dumps({"answer": value}))
"""


class UnsafeCode(Exception):
    pass


@dataclass(frozen=True)
class SandboxResult:
    ok: bool
    answer: float | str | None = None
    error: str | None = None


def check_code(code: str) -> None:
    """Raises UnsafeCode if the program uses anything outside the allow-list."""
    try:
        tree = ast.parse(code)
    except SyntaxError as error:
        raise UnsafeCode(f"syntax error: {error.msg}") from error
    for node in ast.walk(tree):
        if not isinstance(node, ALLOWED_NODES):
            raise UnsafeCode(f"not allowed: {type(node).__name__}")
        if isinstance(node, ast.Name) and node.id.startswith("__"):
            raise UnsafeCode(f"not allowed: name {node.id}")
        if isinstance(node, ast.Attribute):
            if not (isinstance(node.value, ast.Name) and node.value.id == "math"):
                raise UnsafeCode("attribute access is limited to math.*")
            if node.attr.startswith("_"):
                raise UnsafeCode(f"not allowed: math.{node.attr}")
        if isinstance(node, ast.Call):
            func = node.func
            if isinstance(func, ast.Name) and func.id not in ALLOWED_CALLS:
                raise UnsafeCode(f"call not allowed: {func.id}")
        if isinstance(node, ast.Import):
            for alias in node.names:
                if (alias.name, None) not in ALLOWED_IMPORTS or alias.asname:
                    raise UnsafeCode(f"import not allowed: {alias.name}")
        if isinstance(node, ast.ImportFrom):
            for alias in node.names:
                if (node.module, alias.name) not in ALLOWED_IMPORTS or alias.asname:
                    raise UnsafeCode(f"import not allowed: {node.module}.{alias.name}")


def _limit_resources() -> None:  # pragma: no cover - runs in the child process
    resource.setrlimit(resource.RLIMIT_CPU, (2, 2))
    resource.setrlimit(resource.RLIMIT_NPROC, (0, 0))
    resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))
    if sys.platform != "darwin":  # macOS does not enforce RLIMIT_AS
        resource.setrlimit(resource.RLIMIT_AS, (256 * 1024 * 1024, 256 * 1024 * 1024))


def run(code: str, timeout_s: float = 3.0) -> SandboxResult:
    """Runs a verification program and returns the value it assigned to `answer`."""
    try:
        check_code(code)
    except UnsafeCode as error:
        return SandboxResult(ok=False, error=str(error))
    runner = RUNNER % {"builtins": sorted(ALLOWED_CALLS - {"Fraction"})}
    try:
        completed = subprocess.run(  # noqa: S603 - fixed argv, code is on stdin after the AST check
            [sys.executable, "-I", "-S", "-c", runner],
            input=code,
            capture_output=True,
            text=True,
            timeout=timeout_s,
            env={},
            preexec_fn=_limit_resources,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return SandboxResult(ok=False, error="timed out")
    if completed.returncode != 0:
        last = (completed.stderr.strip().splitlines() or ["failed"])[-1]
        return SandboxResult(ok=False, error=last[:300])
    try:
        answer = json.loads(completed.stdout)["answer"]
    except (ValueError, KeyError):
        return SandboxResult(ok=False, error="no answer printed")
    if answer is None:
        return SandboxResult(ok=False, error="program did not set `answer`")
    return SandboxResult(ok=True, answer=answer)
