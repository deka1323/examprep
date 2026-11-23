// Shapes of the student API's responses (apps/api/src/student). Kept by hand: small and stable.

export type Lang = "as" | "en";
export type Level = "EASY" | "MEDIUM" | "HARD";
export type Mode = Level | "MIXED" | "ADAPTIVE";
export type ReadingTheme = "SYSTEM" | "LIGHT" | "DARK" | "SEPIA";

/** Maths pre-rendered by the server, keyed "I:<tex>" (inline) / "D:<tex>" (display). */
export type MathMap = Record<
  string,
  { svg: string; widthEx: number; heightEx: number; verticalAlignEx: number }
>;

export interface QuestionText {
  stem: string;
  options: string[];
  explanation: string | null;
  optionRationales: Array<string | null> | null;
  isMachineTranslated: boolean;
  math: MathMap | null;
}

export interface Question {
  id: string;
  number: number;
  format: string;
  difficulty: Level;
  optionCount: number;
  correctOption: number;
  pyqYear: number | null;
  isCurrentAffairs: boolean;
  topic: { id: string; path: string; nameEn: string; nameAs: string | null } | null;
  translations: Partial<Record<Lang, QuestionText>>;
  bookmarked: boolean;
  note: string | null;
}

export interface Profile {
  displayName: string;
  appLanguage: "AS" | "EN";
  questionLanguage: "AS" | "EN";
  showBilingual: boolean;
  readingFontScale: number;
  readingTheme: ReadingTheme;
  dailyGoalQuestions: number;
  leaderboardVisibility: "PUBLIC" | "GROUPS_ONLY" | "HIDDEN";
}

export interface Me {
  id: string;
  isAnonymous: boolean;
  phoneNumber: string | null;
  profile: Profile | null;
  targets: Array<{ examPaperId: string; isPrimary: boolean }>;
  stats: {
    currentStreak: number;
    longestStreak: number;
    streakFreezes: number;
    totalAnswered: number;
    totalCorrect: number;
    xp: number;
  } | null;
}

export interface CatalogExam {
  id: string;
  nameEn: string;
  nameAs: string | null;
  shortNameEn: string | null;
  shortNameAs: string | null;
  category: string;
  papers: Array<{
    id: string;
    code: string;
    nameEn: string;
    nameAs: string | null;
    qualificationLevel: string | null;
    ready: boolean;
  }>;
}

export type TopicState = "NOT_STARTED" | "PRACTISING" | "WEAK" | "STRONG";

export interface PaperDetail {
  id: string;
  /** "WRITTEN" for exams with a single paper: show the exam's name then. */
  code: string;
  nameEn: string;
  nameAs: string | null;
  exam: { id: string; nameEn: string; nameAs: string | null };
  syllabus: {
    totalQuestions: number | null;
    durationMinutes: number | null;
    subjects: Array<{
      id: string;
      nameEn: string;
      nameAs: string | null;
      questionCount: number | null;
      started: number;
      topics: Array<{
        id: string;
        nameEn: string;
        nameAs: string | null;
        questions: number;
        progress: { answered: number; correct: number; mastery: number; state: TopicState };
      }>;
    }>;
  } | null;
  topicsStarted: number;
}

export interface Home {
  paper: {
    id: string;
    nameEn: string;
    nameAs: string | null;
    exam: { id: string; nameEn: string; nameAs: string | null };
  } | null;
  dailyQuiz: { id: string; questionCount: number; done: boolean } | null;
  countdown: { startsAt: string; isTentative: boolean; daysLeft: number } | null;
  today: { answered: number; goal: number };
  streak: { current: number; freezes: number };
  revisionDue: number;
  tip: { id: string; kind: string; title: string | null; body: string } | null;
  plan: { tier: Tier; ads: boolean; dailyLimit: number | null; remaining: number | null };
}

export interface RevisionCounts {
  due: number;
  mistakes: number;
  guesses: number;
  bookmarks: number;
}

export interface AttemptSummary {
  attemptId: string;
  correct: number;
  wrong: number;
  skipped: number;
  points: number;
  streak: number;
  today: { answered: number; goal: number };
}

export interface ExamCycle {
  id: string;
  label: string;
  year: number;
  status: string;
  vacancies: number | null;
  officialUrl: string | null;
  notificationUrl: string | null;
  events: Array<{
    id: string;
    type: string;
    titleEn: string | null;
    titleAs: string | null;
    startsAt: string;
    endsAt: string | null;
    isTentative: boolean;
    linkUrl: string | null;
  }>;
  countdown: { startsAt: string; isTentative: boolean; daysLeft: number } | null;
}

export type TestPhase = "upcoming" | "live" | "closed" | "results";

export interface TestListItem {
  id: string;
  kind: string;
  titleEn: string;
  titleAs: string | null;
  series: { id: string; titleEn: string; titleAs: string | null } | null;
  durationMinutes: number;
  totalMarks: number;
  questionCount: number;
  opensAt: string;
  closesAt: string;
  resultsAt: string | null;
  phase: TestPhase;
  isFree: boolean;
  locked: boolean;
  myAttempt: { id: string; status: string; score: number } | null;
}

export interface TestSection {
  id: string;
  titleEn: string;
  titleAs: string | null;
  questionCount: number;
  marksPerQuestion: number;
  negativeMark: number;
}

/** A question during a live test: no key or explanation yet. */
export type TestQuestion = Omit<Question, "correctOption"> & {
  correctOption: number | null;
  sectionId: string;
};

export interface StartedTest {
  attemptId: string;
  testId: string;
  titleEn: string;
  titleAs: string | null;
  instructionsEn: string | null;
  instructionsAs: string | null;
  startedAt: string;
  deadline: string;
  serverTime: string;
  sections: TestSection[];
  questions: TestQuestion[];
  saved: Array<{ questionId: string; selectedOption: number | null }>;
}

export interface TestResultView {
  attemptId: string;
  status: string;
  test: {
    id: string;
    titleEn: string;
    titleAs: string | null;
    totalMarks: number;
    closesAt: string;
    resultsAt: string;
    phase: TestPhase;
  };
  score: number;
  correct: number;
  wrong: number;
  skipped: number;
  durationMs: number | null;
  sections: Array<{
    sectionId: string;
    titleEn: string;
    titleAs: string | null;
    score: number;
    maxScore: number;
    correct: number;
    wrong: number;
    skipped: number;
  }>;
  rank: { rank: number; of: number; percentile: number; districtRank: number | null } | null;
  weakTopics: Array<{ id: string; nameEn: string; nameAs: string | null }>;
  solutions: Array<Question & { selectedOption: number | null; isCorrect: boolean | null }> | null;
}

export type BoardScope = "GLOBAL" | "DISTRICT" | "BLOCK" | "VILLAGE";
export type BoardPeriod = "DAILY" | "WEEKLY" | "MONTHLY" | "ALL_TIME";

export interface BoardRow {
  rank: number;
  userId: string;
  name: string;
  district: { nameEn: string; nameAs: string | null } | null;
  points: number;
}

export interface Board {
  scope: BoardScope;
  place: { nameEn: string; nameAs: string | null } | null;
  period: BoardPeriod;
  eligible: boolean;
  rows: BoardRow[];
  me: { rank: number; points: number } | null;
  total: number;
}

export interface PreviousBoard {
  rows: BoardRow[];
  me: { rank: number; points: number } | null;
}

export interface ChallengeView {
  inviteCode: string;
  quizId: string;
  examPaperId: string | null;
  creator: string;
  isMine: boolean;
  expiresAt: string;
  open: boolean;
  played: boolean;
  questionCount: number;
  board: Array<{
    rank: number;
    name: string;
    isMe: boolean;
    correct: number;
    total: number;
    durationMs: number | null;
  }>;
  questions: Question[] | null;
}

export interface ChallengeItem {
  inviteCode: string;
  creator: string;
  isMine: boolean;
  expiresAt: string;
  open: boolean;
  questionCount: number;
  players: number;
}

export interface GroupItem {
  id: string;
  name: string;
  role: "OWNER" | "ADMIN" | "MEMBER";
  members: number;
}

export interface GroupView {
  id: string;
  name: string;
  inviteCode: string;
  role: "OWNER" | "ADMIN" | "MEMBER";
  members: Array<{
    rank: number;
    userId: string;
    name: string;
    district: { nameEn: string; nameAs: string | null } | null;
    role: string;
    isMe: boolean;
    weekPoints: number;
  }>;
}

export type Tier = "FREE" | "BASIC" | "PRO";

export interface TierLimits {
  dailyQuestions: number | null;
  paidTests: boolean;
  ads: boolean;
}

export interface PlanView {
  id: string;
  code: string;
  nameEn: string;
  nameAs: string | null;
  tier: Exclude<Tier, "FREE">;
  scope: "SINGLE_EXAM" | "ALL_EXAMS";
  billing: "SUBSCRIPTION" | "EXAM_PASS";
  playProductId: string;
  playBasePlanId: string | null;
  examPaperId: string | null;
  displayPricePaise: number;
  features: Array<{ en: string; as: string | null }>;
  offers: Array<{
    playOfferId: string;
    kind: string;
    labelEn: string;
    labelAs: string | null;
    discountPct: number | null;
    freeDays: number | null;
    validUntil: string | null;
  }>;
}

export interface PlanSummary {
  tier: Tier;
  limits: TierLimits;
  grants: Array<{ tier: Exclude<Tier, "FREE">; paperId: string | null; endsAt: string }>;
}

export interface PlansView {
  plans: PlanView[];
  tiers: Record<Tier, TierLimits>;
  current: PlanSummary;
  canBuy: boolean;
  accountId: string;
}
