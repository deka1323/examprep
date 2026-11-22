from examprep_engine.config import REPO_ROOT
from examprep_engine.contract import content_hash, contract_problems

CONTRACT = REPO_ROOT / "packages/shared/contracts/question-draft.schema.json"


def payload(**overrides):
    base = {
        "format": "SINGLE_CHOICE",
        "difficulty": "EASY",
        "topicPaths": ["maths/percentage"],
        "correctOption": 1,
        "translations": {
            "en": {"stem": "What is 25% of 200?", "options": ["25", "50", "75", "100"]},
            "as": {"stem": "২০০ৰ ২৫% কিমান?", "options": ["২৫", "৫০", "৭৫", "১০০"]},
        },
        "isCurrentAffairs": False,
    }
    base.update(overrides)
    return base


def test_shared_hash_vector_matches_the_api():
    # Same vector as apps/api/src/admin/promote.test.ts.
    vector = {
        "translations": {
            "en": {
                "stem": "  What is 25%  of ২০০ (two hundred)?\n",
                "options": ["Fifty", "25", "  ৫০ ", "100"],
            }
        }
    }
    assert (
        content_hash(vector) == "eedc185def4f6692f054d236a0c9ab4d6a9fe228be2d3f14a45189a06fa2258f"
    )


def test_valid_payload_has_no_problems():
    assert contract_problems(payload(), CONTRACT) == []


def test_structural_and_cross_field_problems_are_reported():
    assert any("correctOption" in p for p in contract_problems(payload(correctOption=7), CONTRACT))
    mismatched = payload()
    mismatched["translations"]["as"]["options"] = ["a", "b"]
    assert any("translations.as.options" in p for p in contract_problems(mismatched, CONTRACT))
    dupes = payload()
    dupes["translations"]["en"]["options"] = ["50", "50 ", "75", "100"]
    assert any("duplicate" in p for p in contract_problems(dupes, CONTRACT))
    assert contract_problems(payload(topicPaths=["Not A Path"]), CONTRACT)
