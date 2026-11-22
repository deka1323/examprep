from examprep_engine.generation import Check, confidence, math_check, option_number


def test_option_number_reads_common_formats():
    assert option_number("₹ 1,250") == 1250
    assert option_number("12.5%") == 12.5
    assert option_number("3/4 km") == 0.75
    assert option_number("Guwahati") is None
    assert option_number("between 10 and 20") is None


def test_math_check():
    assert math_check("answer = 50", "50", 3).passed is True
    assert math_check("answer = 49", "50", 3).passed is False
    assert math_check(None, "50", 3).passed is False
    assert math_check("answer = 1", "Brahmaputra", 3).passed is None


def test_confidence_counts_only_applicable_checks():
    assert confidence({"blind": Check(True), "math": Check(None)}) == 1.0
    assert confidence({"blind": Check(True), "math": Check(False)}) == 0.625
    assert confidence({"blind": Check(False), "math": Check(True)}) == 0.375
    assert confidence({}) == 0.0
