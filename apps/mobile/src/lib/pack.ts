import { api } from "./api.ts";
import { readJson, writeJson } from "./storage.ts";
import type { Level, Mode, Question } from "./types.ts";

/**
 * Offline practice. A pack is a bounded set of not-yet-seen questions for the student's paper
 * (chosen by the server like online practice), with the syllabus map so subject and topic
 * practice work without a connection. Questions used online or offline are marked so a pack is
 * not repeated; it is refreshed in the background when it runs low or gets old.
 *
 * Stored in MMKV: a pack is a few hundred questions (well under a megabyte), read as a whole.
 */
export interface Pack {
  examPaperId: string;
  generatedAt: string;
  topics: Array<{
    subjectId: string;
    topicId: string;
    path: string;
    includeDescendants: boolean;
    maxDifficulty: Level;
  }>;
  questions: Question[];
  used: string[];
}

const key = (paperId: string) => `pack.${paperId}`;
const REFRESH_BELOW = 30;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function readPack(paperId: string): Pack | null {
  return readJson<Pack>(key(paperId));
}

export function remaining(pack: Pack | null): number {
  if (!pack) return 0;
  const used = new Set(pack.used);
  return pack.questions.filter((q) => !used.has(q.id)).length;
}

let refreshing: Promise<Pack | null> | null = null;

/** Downloads a fresh pack (online only; failures leave the old one in place). */
export function refreshPack(paperId: string, size: number, force = false): Promise<Pack | null> {
  const current = readPack(paperId);
  const fresh =
    current &&
    Date.now() - Date.parse(current.generatedAt) < MAX_AGE_MS &&
    remaining(current) >= REFRESH_BELOW;
  if (fresh && !force) return Promise.resolve(current);
  refreshing ??= api<Omit<Pack, "used">>("/packs", {
    method: "POST",
    body: { examPaperId: paperId, size },
  })
    .then((pack) => {
      const next = { ...pack, used: [] };
      writeJson(key(paperId), next);
      return next;
    })
    .catch(() => current)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/** Marks questions as used in every stored pack (they were just practised). */
export function markUsed(paperId: string | null, ids: string[]): void {
  if (!paperId) return;
  const pack = readPack(paperId);
  if (!pack) return;
  const used = new Set([...pack.used, ...ids]);
  writeJson(key(paperId), {
    ...pack,
    used: [...used].filter((id) => pack.questions.some((q) => q.id === id)),
  });
}

/** A practice set from the pack, for the same choices as online practice. */
export function offlineSet(input: {
  paperId: string;
  subjectId?: string;
  topicId?: string;
  mode: Mode;
  count: number;
}): Question[] {
  const pack = readPack(input.paperId);
  if (!pack) return [];
  const used = new Set(pack.used);
  const scope = pack.topics.filter(
    (t) =>
      (!input.subjectId || t.subjectId === input.subjectId) &&
      (!input.topicId || t.topicId === input.topicId),
  );
  // A topic chosen outside the syllabus map (e.g. a sub-topic) matches by id.
  const inScope = (q: Question) =>
    !q.topic
      ? false
      : (input.topicId && q.topic.id === input.topicId) ||
        scope.some(
          (t) =>
            q.topic!.path === t.path ||
            (t.includeDescendants && q.topic!.path.startsWith(`${t.path}/`)),
        );
  const levels: Level[] =
    input.mode === "EASY" || input.mode === "MEDIUM" || input.mode === "HARD"
      ? [input.mode]
      : ["EASY", "MEDIUM", "HARD"];
  const pool = pack.questions.filter(
    (q) => !used.has(q.id) && levels.includes(q.difficulty) && inScope(q),
  );
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  const order = { EASY: 0, MEDIUM: 1, HARD: 2 };
  return pool.slice(0, input.count).sort((a, b) => order[a.difficulty] - order[b.difficulty]);
}
