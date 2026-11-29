"""Question generation for one target: generate → check → score → write drafts.

Checks, in order:
  contract   the payload matches the shared contract (gate)
  facts      factual subjects must cite verified facts that were provided (gate)
  duplicate  not already in the bank or earlier in this batch (gate)
  similar    not a reworded copy of a bank question, a draft awaiting review, or another
             question in this batch, by embedding similarity (gate)
  blind      an independent solve, without the key, picks the same option
  math       for maths/reasoning, the model's verification program computes the keyed answer

A failed gate rejects the draft automatically. Everything else goes to the review queue with a
confidence score; nothing is published without a reviewer (the API promotes approved drafts).
"""

import re
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any, Literal

import psycopg
from pydantic import BaseModel

from . import db, sandbox
from .config import Settings
from .contract import content_hash, contract_problems
from .embeddings import Embedder, cosine, question_text
from .llm import LLM
from .prompts import (
    BLIND_SOLVE_SYSTEM,
    GENERATION_SYSTEM,
    blind_solve_user_prompt,
    generation_user_prompt,
)

#: Subjects whose questions must be generated from verified facts, never from model memory.
FACT_GROUNDED_SUBJECTS = {"GK", "CURRENT_AFFAIRS"}


# ---- Structured outputs ---------------------------------------------------------------------


class Translation(BaseModel):
    stem: str
    options: list[str]
    explanation: str | None


class GeneratedQuestion(BaseModel):
    english: Translation
    assamese: Translation
    correct_option: int
    difficulty: Literal["EASY", "MEDIUM", "HARD"]
    fact_ids: list[str]
    verification_code: str | None


class GenerationBatch(BaseModel):
    questions: list[GeneratedQuestion]


class SolvedAnswer(BaseModel):
    index: int
    chosen_option: int
    confident: bool


class BlindSolve(BaseModel):
    answers: list[SolvedAnswer]


# ---- Results --------------------------------------------------------------------------------


@dataclass
class Check:
    passed: bool | None  # None = not applicable
    detail: str = ""
    gate: bool = False

    def as_json(self) -> dict[str, Any]:
        return {"passed": self.passed, "detail": self.detail, "gate": self.gate}


@dataclass
class Candidate:
    payload: dict[str, Any]
    code: str | None
    checks: dict[str, Check] = field(default_factory=dict)
    #: (model, vector) once embedded; stored with the draft.
    embedding: tuple[str, list[float]] | None = None
    #: The closest bank question: (id, similarity), shown to the reviewer.
    nearest: tuple[str, float] | None = None

    @property
    def gate_failures(self) -> list[str]:
        return [name for name, check in self.checks.items() if check.gate and not check.passed]


@dataclass
class GenerationStats:
    generated: int = 0
    rejected_auto: int = 0
    needs_review: int = 0
    reasons: dict[str, int] = field(default_factory=dict)

    def as_json(self) -> dict[str, Any]:
        return {
            "generated": self.generated,
            "rejectedAuto": self.rejected_auto,
            "needsReview": self.needs_review,
            "rejectReasons": self.reasons,
        }


class BudgetExceeded(Exception):
    pass


class Spend:
    """Running cost of a run, checked before each model call against the run's own budget and,
    when given, what is left of today's and this month's spending caps (across all runs)."""

    def __init__(
        self,
        budget_usd: float,
        *,
        left_today: Decimal | None = None,
        left_this_month: Decimal | None = None,
    ):
        self.budget = Decimal(str(budget_usd))
        self.total = Decimal(0)
        self.left_today = left_today
        self.left_this_month = left_this_month

    def add(self, cost: Decimal) -> None:
        self.total += cost

    def ensure_room(self) -> None:
        if self.total >= self.budget:
            raise BudgetExceeded(f"run budget of ${self.budget} reached (${self.total:.4f})")
        if self.left_today is not None and self.total >= self.left_today:
            raise BudgetExceeded("today's spending cap reached; the engine carries on tomorrow")
        if self.left_this_month is not None and self.total >= self.left_this_month:
            raise BudgetExceeded("this month's spending cap reached; raise it in the admin")


# ---- Checks ---------------------------------------------------------------------------------

_NUMBER = re.compile(r"-?\d+(?:,\d{3})*(?:\.\d+)?(?:\s*/\s*\d+)?")


def option_number(option: str) -> float | None:
    """The single number in an option such as "₹ 1,250", "12.5%", "3/4 km"; None if there is
    no number or more than one."""
    found = _NUMBER.findall(option)
    if len(found) != 1:
        return None
    text = found[0].replace(",", "").replace(" ", "")
    if "/" in text:
        numerator, denominator = text.split("/")
        return float(numerator) / float(denominator) if float(denominator) else None
    return float(text)


def math_check(code: str | None, correct_option_text: str, timeout_s: float) -> Check:
    expected = option_number(correct_option_text)
    if expected is None:
        return Check(None, "answer is not a single number")
    if not code:
        return Check(False, "no verification program")
    result = sandbox.run(code, timeout_s)
    if not result.ok:
        return Check(False, f"program failed: {result.error}")
    if not isinstance(result.answer, (int, float)):
        return Check(False, f"program answer is not a number: {result.answer!r}")
    tolerance = max(abs(expected) * 1e-6, 0.005)
    if abs(float(result.answer) - expected) <= tolerance:
        return Check(True, f"computed {result.answer}")
    return Check(False, f"computed {result.answer}, key says {expected:g}")


def confidence(checks: dict[str, Check]) -> float:
    """0–1: how much the independent checks support the draft. Only applicable checks count."""
    # "key": True when the answer comes from an official answer key, False when the model had to
    # work it out (previous-year papers without a published key).
    weights = {"blind": 0.5, "math": 0.3, "facts": 0.2, "key": 0.3}
    score = total = 0.0
    for name, weight in weights.items():
        check = checks.get(name)
        if check is None or check.passed is None:
            continue
        total += weight
        score += weight if check.passed else 0.0
    return round(score / total, 3) if total else 0.0


def to_payload(question: GeneratedQuestion, target: db.Target) -> dict[str, Any]:
    def translation(t: Translation) -> dict[str, Any]:
        out: dict[str, Any] = {"stem": t.stem.strip(), "options": [o.strip() for o in t.options]}
        if t.explanation and t.explanation.strip():
            out["explanation"] = t.explanation.strip()
        return out

    payload: dict[str, Any] = {
        "format": "SINGLE_CHOICE",
        "difficulty": target.difficulty,
        "topicPaths": [target.topic_path],
        "correctOption": question.correct_option,
        "translations": {"en": translation(question.english), "as": translation(question.assamese)},
        "isCurrentAffairs": target.subject_code == "CURRENT_AFFAIRS",
    }
    if question.fact_ids:
        payload["factIds"] = question.fact_ids
    if target.subject_code == "CURRENT_AFFAIRS":
        # Current affairs go stale: served for six months, then out of circulation on their own.
        payload["validUntil"] = (
            (datetime.now(UTC) + timedelta(days=183)).replace(microsecond=0).isoformat()
        )
    return payload


# ---- The pipeline ---------------------------------------------------------------------------


def generate_for_target(
    conn: psycopg.Connection[dict[str, Any]],
    llm: LLM,
    settings: Settings,
    *,
    run_id: str,
    target: db.Target,
    count: int,
    spend: Spend,
    embedder: Embedder | None,
    facts: list[db.Fact] | None = None,
) -> GenerationStats:
    """`facts` restricts a fact-grounded target to those facts (e.g. only this week's news)."""
    stats = GenerationStats()
    fact_grounded = target.subject_code in FACT_GROUNDED_SUBJECTS
    if facts is None:
        facts = db.verified_facts(conn, target.topic_id) if fact_grounded else []
    if fact_grounded and not facts:
        stats.reasons["no_verified_facts"] = 1
        return stats
    fact_ids = {fact.id for fact in facts}
    wants_code = target.explanation_required

    remaining = count
    while remaining > 0:
        batch_size = min(settings.batch_size, remaining)
        spend.ensure_room()
        generated = llm.parse(
            purpose="generate",
            system=GENERATION_SYSTEM,
            user=generation_user_prompt(
                target,
                batch_size,
                facts,
                db.recent_stems(conn, target.topic_path),
                wants_code,
                db.pyq_examples(conn, target.topic_path),
            ),
            output_type=GenerationBatch,
            effort=settings.generation_effort,
        ).output.questions[:batch_size]
        remaining -= batch_size
        if not generated:
            break
        stats.generated += len(generated)

        candidates = [Candidate(to_payload(q, target), q.verification_code) for q in generated]
        _gate_checks(conn, candidates, settings, fact_grounded, fact_ids)
        similarity_checks(conn, embedder, settings, candidates)

        solvable = [c for c in candidates if not c.gate_failures]
        if solvable:
            spend.ensure_room()
            _blind_solve(llm, settings, solvable)
        for candidate in solvable:
            if wants_code:
                en = candidate.payload["translations"]["en"]
                candidate.checks["math"] = math_check(
                    candidate.code,
                    en["options"][candidate.payload["correctOption"]],
                    settings.sandbox_timeout_s,
                )

        for candidate in candidates:
            _write_draft(conn, run_id, candidate, stats)
        conn.commit()
    return stats


def _gate_checks(
    conn: psycopg.Connection[dict[str, Any]],
    candidates: list[Candidate],
    settings: Settings,
    fact_grounded: bool,
    fact_ids: set[str],
) -> None:
    hashes: dict[int, str] = {}
    for index, candidate in enumerate(candidates):
        problems = contract_problems(candidate.payload, settings.contract_path)
        candidate.checks["contract"] = Check(not problems, "; ".join(problems[:5]), gate=True)
        if not problems:
            hashes[index] = content_hash(candidate.payload)
        if fact_grounded:
            cited = set(candidate.payload.get("factIds", []))
            unknown = cited - fact_ids
            ok = bool(cited) and not unknown
            detail = (
                "no facts cited"
                if not cited
                else (f"unknown fact ids: {sorted(unknown)}" if unknown else "")
            )
            candidate.checks["facts"] = Check(ok, detail, gate=True)

    in_bank = db.existing_hashes(conn, list(hashes.values()))
    seen: set[str] = set()
    for index, candidate in enumerate(candidates):
        digest = hashes.get(index)
        if digest is None:
            continue
        if digest in in_bank:
            candidate.checks["duplicate"] = Check(False, "already in the question bank", gate=True)
        elif digest in seen:
            candidate.checks["duplicate"] = Check(False, "repeated within this batch", gate=True)
        else:
            candidate.checks["duplicate"] = Check(True, gate=True)
        seen.add(digest)


def similarity_checks(
    conn: psycopg.Connection[dict[str, Any]],
    embedder: Embedder | None,
    settings: Settings,
    candidates: list[Candidate],
    *,
    gate: bool = True,
) -> None:
    """Near-duplicate check for candidates that passed the other gates (no point embedding the
    rest). Compared with the bank, with drafts awaiting review, and with each other. With
    `gate=False` (official previous-year questions, which exams do repeat) a match is shown to
    the reviewer but rejects nothing."""
    todo = [c for c in candidates if not c.gate_failures]
    if not todo:
        return
    if embedder is None:
        for candidate in todo:
            candidate.checks["similar"] = Check(None, "not run: no embedding provider configured")
        return
    vectors = embedder.embed([question_text(c.payload) for c in todo])
    threshold = settings.near_duplicate_similarity
    accepted: list[list[float]] = []
    for candidate, vector in zip(todo, vectors, strict=True):
        candidate.embedding = (embedder.model, vector)
        question = db.nearest_question(conn, embedder.model, vector)
        if question:
            candidate.nearest = (question.id, round(question.similarity, 4))
        closest = [
            match
            for match in (question, db.nearest_open_draft(conn, embedder.model, vector))
            if match is not None
        ]
        closest += [
            db.Similar("", "another question in this batch", cosine(vector, other))
            for other in accepted
        ]
        best = max(closest, key=lambda match: match.similarity, default=None)
        if best and best.similarity >= threshold:
            candidate.checks["similar"] = Check(
                False,
                f"reworded copy of {best.label} (similarity {best.similarity:.2f})",
                gate=gate,
            )
            continue
        detail = f"closest: {best.label} ({best.similarity:.2f})" if best else "bank is empty"
        candidate.checks["similar"] = Check(True, detail, gate=gate)
        accepted.append(vector)


def _blind_solve(llm: LLM, settings: Settings, candidates: list[Candidate]) -> None:
    listed = [
        (index, c.payload["translations"]["en"]["stem"], c.payload["translations"]["en"]["options"])
        for index, c in enumerate(candidates)
    ]
    answers = llm.parse(
        purpose="blind_solve",
        system=BLIND_SOLVE_SYSTEM,
        user=blind_solve_user_prompt(listed),
        output_type=BlindSolve,
        effort=settings.check_effort,
    ).output.answers
    by_index = {answer.index: answer for answer in answers}
    for index, candidate in enumerate(candidates):
        answer = by_index.get(index)
        key = candidate.payload["correctOption"]
        if answer is None:
            candidate.checks["blind"] = Check(False, "solver gave no answer")
        elif not answer.confident:
            candidate.checks["blind"] = Check(
                False, f"solver unsure (picked {answer.chosen_option})"
            )
        elif answer.chosen_option != key:
            candidate.checks["blind"] = Check(
                False, f"solver picked {answer.chosen_option}, key is {key}"
            )
        else:
            candidate.checks["blind"] = Check(True, "solver agrees")


def _write_draft(
    conn: psycopg.Connection[dict[str, Any]],
    run_id: str,
    candidate: Candidate,
    stats: GenerationStats,
) -> None:
    checks = candidate.checks
    reject_reason: str | None = None
    gates = candidate.gate_failures
    if gates:
        reject_reason = "; ".join(f"{name}: {checks[name].detail}" for name in gates)
    elif (
        checks.get("blind")
        and not checks["blind"].passed
        and not (checks.get("math") and checks["math"].passed)
    ):
        # The independent solver disagrees and nothing else vouches for the key: most likely a
        # wrong answer key. Kept (status REJECTED_AUTO) so it can still be inspected and approved.
        gates = ["blind"]
        reject_reason = f"blind: {checks['blind'].detail}"

    status = "REJECTED_AUTO" if gates else "NEEDS_REVIEW"
    score = 0.0 if gates else confidence(checks)
    db.insert_draft(
        conn,
        run_id,
        status=status,
        payload=candidate.payload,
        checks={name: check.as_json() for name, check in checks.items()},
        confidence=score,
        reject_reason=reject_reason,
        embedding=candidate.embedding,
        nearest=candidate.nearest,
    )
    if gates:
        stats.rejected_auto += 1
        for name in gates:
            stats.reasons[name] = stats.reasons.get(name, 0) + 1
    else:
        stats.needs_review += 1
