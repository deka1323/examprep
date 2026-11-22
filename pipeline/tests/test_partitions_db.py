"""Nightly maintenance keeps the answers table partitioned ahead of time."""

import pytest

from examprep_engine.calibration import ensure_answer_partitions

pytestmark = pytest.mark.db


def test_the_next_months_partitions_exist(conn, engine_conn):
    conn.execute(
        """DO $$ DECLARE r record; BEGIN
             FOR r IN SELECT inhrelid::regclass::text AS name FROM pg_inherits
                       WHERE inhparent = 'attempt_answers'::regclass
                         AND inhrelid::regclass::text <> 'attempt_answers_default'
             LOOP EXECUTE format('DROP TABLE %I', r.name); END LOOP; END $$"""
    )
    conn.commit()
    ensure_answer_partitions(engine_conn)
    ensure_answer_partitions(engine_conn)  # idempotent
    names = [
        row[0]
        for row in conn.execute(
            """SELECT inhrelid::regclass::text FROM pg_inherits
                WHERE inhparent = 'attempt_answers'::regclass ORDER BY 1"""
        )
    ]
    monthly = [n for n in names if n != "attempt_answers_default"]
    assert len(monthly) == 4  # this month and the next three
