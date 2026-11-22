"""The question-draft contract shared with the API (packages/shared/src/contracts).

The JSON Schema is exported from the API's zod schema, so structural rules can't drift; the few
cross-field rules zod enforces in code are mirrored here and covered by tests on both sides.
"""

import hashlib
import json
import unicodedata
from functools import lru_cache
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator


@lru_cache
def _validator(path: Path) -> Draft202012Validator:
    return Draft202012Validator(json.loads(path.read_text()))


def contract_problems(payload: dict[str, Any], contract_path: Path) -> list[str]:
    """Every way the payload breaks the contract (empty list = valid)."""
    problems = [
        f"{'.'.join(str(p) for p in error.absolute_path) or '(root)'}: {error.message}"
        for error in _validator(contract_path).iter_errors(payload)
    ]
    if problems:
        return problems
    translations: dict[str, dict[str, Any]] = payload["translations"]
    count = len(translations["en"]["options"])
    if payload["correctOption"] >= count:
        problems.append("correctOption: points past the options")
    for lang, translation in translations.items():
        options = translation["options"]
        if len(options) != count:
            problems.append(f"translations.{lang}.options: has {len(options)}, English has {count}")
        if len({option.strip().lower() for option in options}) != len(options):
            problems.append(f"translations.{lang}.options: has duplicate options")
        rationales = translation.get("optionRationales")
        if rationales is not None and len(rationales) != count:
            problems.append(f"translations.{lang}.optionRationales: one entry per option")
    return problems


def _normalise(value: str) -> str:
    return " ".join(unicodedata.normalize("NFC", value).lower().split())


def content_hash(payload: dict[str, Any]) -> str:
    """Same algorithm as the API's contentHash(): English stem + sorted options, normalised."""
    en = payload["translations"]["en"]
    options = sorted(_normalise(option) for option in en["options"])
    joined = "\u0001".join([_normalise(en["stem"]), *options])
    return hashlib.sha256(joined.encode()).hexdigest()
