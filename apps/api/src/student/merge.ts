import type { Database } from "@examprep/db";

type Tx = Parameters<Parameters<Database["$transaction"]>[0]>[0];

/**
 * Moves everything an anonymous student did into the account they just signed in to (a new
 * phone account, or an existing one from an earlier install). Runs in one transaction from Better
 * Auth's link hook; afterwards Better Auth deletes the anonymous user.
 *
 * Practice history moves as is. Per-question memory and per-topic progress are combined with
 * what the account already has. Profile, attribution and the primary target exam are kept from
 * the account when it already has them (a returning student's settings win).
 *
 * Social features, mocks with ranks and purchases require a signed-in account, so an anonymous
 * user has none of those to move.
 */
export async function mergeStudent(db: Database, fromId: string, toId: string): Promise<void> {
  if (fromId === toId) return;
  await db.$transaction(async (tx) => {
    await moveAttempts(tx, fromId, toId);
    await mergeQuestionStates(tx, fromId, toId);
    await mergeTopicProgress(tx, fromId, toId);
    await mergeDailyUsage(tx, fromId, toId);
    await mergeStats(tx, fromId, toId);
    await mergeProfile(tx, fromId, toId);
    await tx.$executeRaw`UPDATE device_installations SET user_id = ${toId}::uuid WHERE user_id = ${fromId}::uuid`;
    await tx.$executeRaw`UPDATE question_reports SET user_id = ${toId}::uuid WHERE user_id = ${fromId}::uuid`;
    await tx.$executeRaw`UPDATE signup_prompts SET user_id = ${toId}::uuid WHERE user_id = ${fromId}::uuid`;
    await tx.$executeRaw`
      INSERT INTO student_devices (user_id, device_hash, first_seen_at, last_seen_at)
      SELECT ${toId}::uuid, device_hash, first_seen_at, last_seen_at
        FROM student_devices WHERE user_id = ${fromId}::uuid
      ON CONFLICT (user_id, device_hash) DO NOTHING`;
    await tx.$executeRaw`UPDATE ad_reward_grants SET user_id = ${toId}::uuid WHERE user_id = ${fromId}::uuid`;
    // Invited by a friend before signing in: the referral follows, unless the account already
    // came through one.
    await tx.$executeRaw`
      UPDATE referrals SET referred_id = ${toId}::uuid
       WHERE referred_id = ${fromId}::uuid
         AND NOT EXISTS (SELECT 1 FROM referrals WHERE referred_id = ${toId}::uuid)`;
    await tx.outboxEvent.create({
      data: {
        type: "student.merged",
        aggregateId: toId,
        payload: { fromUserId: fromId, toUserId: toId },
      },
    });
  });
}

async function moveAttempts(tx: Tx, fromId: string, toId: string) {
  // Attempt ids from the app are random UUIDs, so a clash means the same attempt was synced to
  // both accounts: keep the account's copy.
  await tx.$executeRaw`
    DELETE FROM attempts a USING attempts b
     WHERE a.user_id = ${fromId}::uuid AND b.user_id = ${toId}::uuid
       AND a.client_attempt_id = b.client_attempt_id`;
  await tx.$executeRaw`UPDATE attempts SET user_id = ${toId}::uuid WHERE user_id = ${fromId}::uuid`;
  await tx.$executeRaw`UPDATE attempt_answers SET user_id = ${toId}::uuid WHERE user_id = ${fromId}::uuid`;
}

async function mergeQuestionStates(tx: Tx, fromId: string, toId: string) {
  // Counts add up; "last" fields and the revision schedule come from whichever saw it later.
  await tx.$executeRaw`
    INSERT INTO user_question_states AS s (
      user_id, question_id, seen_count, correct_count, wrong_count, last_correct, last_guessed,
      first_seen_at, last_seen_at, is_bookmarked, bookmarked_at, note, srs_due_at,
      srs_interval_days, srs_ease, srs_repetitions, mastered)
    SELECT ${toId}::uuid, question_id, seen_count, correct_count, wrong_count, last_correct,
           last_guessed, first_seen_at, last_seen_at, is_bookmarked, bookmarked_at, note,
           srs_due_at, srs_interval_days, srs_ease, srs_repetitions, mastered
      FROM user_question_states WHERE user_id = ${fromId}::uuid
    ON CONFLICT (user_id, question_id) DO UPDATE SET
      seen_count = s.seen_count + EXCLUDED.seen_count,
      correct_count = s.correct_count + EXCLUDED.correct_count,
      wrong_count = s.wrong_count + EXCLUDED.wrong_count,
      first_seen_at = LEAST(s.first_seen_at, EXCLUDED.first_seen_at),
      last_correct = CASE WHEN EXCLUDED.last_seen_at > s.last_seen_at THEN EXCLUDED.last_correct ELSE s.last_correct END,
      last_guessed = CASE WHEN EXCLUDED.last_seen_at > s.last_seen_at THEN EXCLUDED.last_guessed ELSE s.last_guessed END,
      srs_due_at = CASE WHEN EXCLUDED.last_seen_at > s.last_seen_at THEN EXCLUDED.srs_due_at ELSE s.srs_due_at END,
      srs_interval_days = CASE WHEN EXCLUDED.last_seen_at > s.last_seen_at THEN EXCLUDED.srs_interval_days ELSE s.srs_interval_days END,
      srs_ease = CASE WHEN EXCLUDED.last_seen_at > s.last_seen_at THEN EXCLUDED.srs_ease ELSE s.srs_ease END,
      srs_repetitions = CASE WHEN EXCLUDED.last_seen_at > s.last_seen_at THEN EXCLUDED.srs_repetitions ELSE s.srs_repetitions END,
      last_seen_at = GREATEST(s.last_seen_at, EXCLUDED.last_seen_at),
      is_bookmarked = s.is_bookmarked OR EXCLUDED.is_bookmarked,
      bookmarked_at = COALESCE(s.bookmarked_at, EXCLUDED.bookmarked_at),
      note = COALESCE(s.note, EXCLUDED.note),
      mastered = s.mastered OR EXCLUDED.mastered`;
}

async function mergeTopicProgress(tx: Tx, fromId: string, toId: string) {
  await tx.$executeRaw`
    INSERT INTO user_topic_progress AS p (user_id, topic_id, answered, correct, unique_seen, mastery, last_practiced_at)
    SELECT ${toId}::uuid, topic_id, answered, correct, unique_seen, mastery, last_practiced_at
      FROM user_topic_progress WHERE user_id = ${fromId}::uuid
    ON CONFLICT (user_id, topic_id) DO UPDATE SET
      mastery = CASE WHEN p.answered + EXCLUDED.answered = 0 THEN p.mastery
                     ELSE (p.mastery * p.answered + EXCLUDED.mastery * EXCLUDED.answered)
                          / (p.answered + EXCLUDED.answered) END,
      answered = p.answered + EXCLUDED.answered,
      correct = p.correct + EXCLUDED.correct,
      last_practiced_at = GREATEST(p.last_practiced_at, EXCLUDED.last_practiced_at)`;
  // Distinct questions seen per topic, recounted from the merged memory (both accounts may
  // have seen the same question).
  await tx.$executeRaw`
    UPDATE user_topic_progress p SET unique_seen = sub.seen
      FROM (SELECT qt.topic_id, count(*)::int AS seen
              FROM user_question_states s
              JOIN question_topics qt ON qt.question_id = s.question_id AND qt.is_primary
             WHERE s.user_id = ${toId}::uuid
             GROUP BY qt.topic_id) sub
     WHERE p.user_id = ${toId}::uuid AND p.topic_id = sub.topic_id`;
}

async function mergeDailyUsage(tx: Tx, fromId: string, toId: string) {
  await tx.$executeRaw`
    INSERT INTO daily_usage AS d (user_id, date, questions_answered, quizzes_started, mocks_started, rewarded_unlocks, points_earned)
    SELECT ${toId}::uuid, date, questions_answered, quizzes_started, mocks_started, rewarded_unlocks, points_earned
      FROM daily_usage WHERE user_id = ${fromId}::uuid
    ON CONFLICT (user_id, date) DO UPDATE SET
      questions_answered = d.questions_answered + EXCLUDED.questions_answered,
      quizzes_started = d.quizzes_started + EXCLUDED.quizzes_started,
      mocks_started = d.mocks_started + EXCLUDED.mocks_started,
      rewarded_unlocks = d.rewarded_unlocks + EXCLUDED.rewarded_unlocks,
      points_earned = d.points_earned + EXCLUDED.points_earned`;
}

async function mergeStats(tx: Tx, fromId: string, toId: string) {
  await tx.$executeRaw`
    INSERT INTO user_stats AS u (user_id, current_streak, longest_streak, streak_freezes, last_active_date, total_answered, total_correct, xp, updated_at)
    SELECT ${toId}::uuid, current_streak, longest_streak, streak_freezes, last_active_date, total_answered, total_correct, xp, now()
      FROM user_stats WHERE user_id = ${fromId}::uuid
    ON CONFLICT (user_id) DO UPDATE SET
      current_streak = CASE
        WHEN EXCLUDED.last_active_date IS NULL THEN u.current_streak
        WHEN u.last_active_date IS NULL OR EXCLUDED.last_active_date > u.last_active_date THEN EXCLUDED.current_streak
        WHEN EXCLUDED.last_active_date = u.last_active_date THEN GREATEST(u.current_streak, EXCLUDED.current_streak)
        ELSE u.current_streak END,
      last_active_date = GREATEST(u.last_active_date, EXCLUDED.last_active_date),
      longest_streak = GREATEST(u.longest_streak, EXCLUDED.longest_streak),
      streak_freezes = GREATEST(u.streak_freezes, EXCLUDED.streak_freezes),
      total_answered = u.total_answered + EXCLUDED.total_answered,
      total_correct = u.total_correct + EXCLUDED.total_correct,
      xp = u.xp + EXCLUDED.xp,
      updated_at = now()`;
}

async function mergeProfile(tx: Tx, fromId: string, toId: string) {
  const [hasProfile, hasAttribution, hasPrimary] = await Promise.all([
    tx.studentProfile.count({ where: { userId: toId } }),
    tx.userAttribution.count({ where: { userId: toId } }),
    tx.userTargetExam.count({ where: { userId: toId, isPrimary: true } }),
  ]);
  if (!hasProfile) {
    await tx.$executeRaw`UPDATE student_profiles SET user_id = ${toId}::uuid WHERE user_id = ${fromId}::uuid`;
  }
  if (!hasAttribution) {
    await tx.$executeRaw`UPDATE user_attributions SET user_id = ${toId}::uuid WHERE user_id = ${fromId}::uuid`;
  } else {
    // Both have one: the account keeps its own, filling only what it lacks from the guest's (a
    // creator credit the guest got from a link or their answer, the install's tags).
    await tx.$executeRaw`
      UPDATE user_attributions t SET
        creator_id = coalesce(t.creator_id, f.creator_id),
        method = CASE WHEN t.creator_id IS NULL THEN f.method ELSE t.method END,
        locked_at = CASE WHEN t.creator_id IS NULL THEN f.locked_at ELSE t.locked_at END,
        credited_at = CASE WHEN t.creator_id IS NULL THEN f.credited_at ELSE t.credited_at END,
        heard_from = coalesce(t.heard_from, f.heard_from),
        heard_from_text = coalesce(t.heard_from_text, f.heard_from_text),
        install_referrer = coalesce(t.install_referrer, f.install_referrer),
        utm_source = coalesce(t.utm_source, f.utm_source),
        utm_medium = coalesce(t.utm_medium, f.utm_medium),
        utm_campaign = coalesce(t.utm_campaign, f.utm_campaign),
        invite_code = coalesce(t.invite_code, f.invite_code),
        updated_at = now()
      FROM user_attributions f
      WHERE t.user_id = ${toId}::uuid AND f.user_id = ${fromId}::uuid`;
  }
  // Every source signal follows the student, and so does a matched link tap.
  await tx.$executeRaw`UPDATE attribution_touches SET user_id = ${toId}::uuid WHERE user_id = ${fromId}::uuid`;
  await tx.$executeRaw`UPDATE link_clicks SET matched_user_id = ${toId}::uuid WHERE matched_user_id = ${fromId}::uuid`;
  await tx.$executeRaw`
    INSERT INTO user_target_exams (user_id, exam_paper_id, cycle_id, is_primary, added_at)
    SELECT ${toId}::uuid, exam_paper_id, cycle_id, is_primary AND ${hasPrimary === 0}, added_at
      FROM user_target_exams WHERE user_id = ${fromId}::uuid
    ON CONFLICT (user_id, exam_paper_id) DO NOTHING`;
}
