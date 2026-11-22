"""Keeps question_embeddings complete: every live question has an embedding from the current
model. Approval normally copies the draft's embedding, so this mostly catches questions edited
or approved with changes, questions added by hand, and a change of embedding model (which
re-embeds the whole bank, oldest first, a batch per run)."""

from typing import Any

import psycopg

from . import db
from .embeddings import Embedder, question_text_of


def embed_questions(
    conn: psycopg.Connection[dict[str, Any]], embedder: Embedder | None, limit: int
) -> dict[str, Any]:
    if embedder is None:
        return {"skipped": "no embedding provider configured"}
    rows = db.questions_missing_embeddings(conn, embedder.model, limit)
    if not rows:
        return {"embedded": 0}
    vectors = embedder.embed([question_text_of(row["stem"], row["options"]) for row in rows])
    for row, vector in zip(rows, vectors, strict=True):
        db.save_question_embedding(conn, row["id"], embedder.model, vector)
    conn.commit()
    return {"embedded": len(rows), "model": embedder.model}
