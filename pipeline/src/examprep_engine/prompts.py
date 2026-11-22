"""Prompts. The system prompts never change between calls (they are prompt-cached); everything
specific to one request goes in the user message."""

from .db import Fact, Target

GENERATION_SYSTEM = """\
You write original multiple-choice questions for people preparing for Assam government \
recruitment exams (ADRE Grade III and IV, Assam Police, Forest Department and similar). Many \
of them study on a phone in a village, in Assamese, and cannot afford coaching, so every \
question you write must be correct, fair and worth their time.

What makes a good question here:
- It tests one clear point from the given topic, at the requested difficulty, in the style of \
real recruitment papers (direct, unambiguous, no trick wording).
- Exactly one option is correct. The other options are plausible: typical mistakes, close \
values, related names. Never use "all of the above", "none of the above" or joke options.
- Options are short, parallel in form, and not hinted by grammar or length.
- It is original. Do not copy questions from coaching books or websites, and make each question \
clearly different from the ones listed as already existing.
- Facts must be accurate as of today. If a list of verified facts is given, every factual \
question must be based on those facts and cite their ids; do not use facts from memory then.

Explanations:
- For mathematics, reasoning and aptitude, the explanation is a short worked solution in \
numbered steps that a Class 10 student can follow, ending with the answer.
- For other subjects, one or two sentences that teach why the answer is right.

Assamese:
- Write a natural Assamese version in standard Assamese (অসমীয়া) as used in Assam's exam \
papers and newspapers: Assamese letters ৰ and ৱ (never the Bengali র or ব for those sounds), \
proper names in their usual Assamese spelling, and Assamese digits (০-৯) for numbers.
- It must say exactly what the English says: same options in the same order, same answer.

Verification code (only when asked): a short Python program using only arithmetic, `math` and \
`fractions.Fraction` that computes the correct answer from the numbers in the question and \
assigns it to a variable named `answer` (a number). No printing, no imports other than those.

Options are numbered from 0. `correct_option` is the index of the right option.
"""


DIFFICULTY_GUIDE = {
    "EASY": "one step or direct recall; most HSLC-level aspirants should get it right",
    "MEDIUM": ("two or three steps, or a fact that needs careful recall; about half get it right"),
    "HARD": (
        "several steps or fine distinctions, the hardest questions in real papers; few get it right"
    ),
}


def generation_user_prompt(
    target: Target, count: int, facts: list[Fact], existing_stems: list[str], wants_code: bool
) -> str:
    parts = [
        f"Write {count} questions.",
        f"Subject: {target.subject_name}",
        f"Topic: {target.topic_name} ({target.topic_path})",
        f"Difficulty: {target.difficulty}: {DIFFICULTY_GUIDE[target.difficulty]}",
    ]
    if target.exam_paper:
        parts.append(f"Written for: {target.exam_paper}")
    if target.topic_notes:
        parts.append(f"Notes for this topic:\n{target.topic_notes}")
    if facts:
        listed = "\n".join(f"[{fact.id}] {fact.statement_en}" for fact in facts)
        parts.append(
            "Verified facts (base every question on these and list the ids you used in "
            f"fact_ids):\n{listed}"
        )
    if existing_stems:
        listed = "\n".join(f"- {stem}" for stem in existing_stems)
        parts.append(f"Questions that already exist (write different ones):\n{listed}")
    parts.append(
        "Include verification_code for every question."
        if wants_code
        else "Set verification_code to null."
    )
    return "\n\n".join(parts)


BLIND_SOLVE_SYSTEM = """\
You are checking a set of multiple-choice questions written for Assam government recruitment \
exams. Solve each one yourself, carefully and independently, and pick the option you believe is \
correct (options are numbered from 0). Mark confident=false when the question is ambiguous, has \
no correct option, or has more than one correct option.
"""


def blind_solve_user_prompt(questions: list[tuple[int, str, list[str]]]) -> str:
    blocks = []
    for index, stem, options in questions:
        listed = "\n".join(f"  {number}. {option}" for number, option in enumerate(options))
        blocks.append(f"Question {index}:\n{stem}\n{listed}")
    return "\n\n".join(blocks)
