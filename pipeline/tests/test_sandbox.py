import pytest

from examprep_engine import sandbox


def test_computes_an_answer():
    result = sandbox.run("price = 1200\nanswer = price * (1 - 0.25)")
    assert result.ok and result.answer == 900


def test_math_and_fractions_are_allowed():
    code = "import math\nfrom fractions import Fraction\nanswer = math.sqrt(144) + Fraction(1, 2)"
    assert sandbox.run(code).answer == 12.5


@pytest.mark.parametrize(
    "code",
    [
        "import os\nanswer = 1",
        "answer = open('/etc/passwd').read()",
        "answer = __import__('os').system('id')",
        "answer = ().__class__.__bases__[0].__subclasses__()",
        "answer = eval('1+1')",
        "import math as m\nanswer = 1",
        "answer = math._private",
    ],
)
def test_unsafe_code_is_refused_before_running(code):
    result = sandbox.run(code)
    assert not result.ok
    assert result.error


def test_infinite_loops_time_out():
    result = sandbox.run("x = 0\nwhile True:\n    x += 1", timeout_s=1)
    assert not result.ok
    assert result.error == "timed out"


def test_missing_answer_is_an_error():
    assert sandbox.run("x = 1").error == "program did not set `answer`"
