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

/** A question of a previous year's paper as printed: no key, no explanation. */
export interface PyqPaperQuestion {
  id: string;
  translations: Partial<Record<Lang, Pick<QuestionText, "stem" | "options" | "math">>>;
}

export interface PyqPaper {
  year: number;
  questions: PyqPaperQuestion[];
  /** The printed papers (PDF), opened from our server. */
  officialFiles?: Array<{ id: string; sha256: string; sizeBytes: number }>;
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
  phoneNumberVerified?: boolean;
  email?: string | null;
  /** First name from Google, to offer when choosing a name. */
  suggestedName?: string | null;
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
    hasPhysicalTest: boolean;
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
  /** Basic: the week's quizzes are used up, so this one can't be played now (no questions). */
  limited: Record<string, unknown> | null;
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
  studyOneTopic: boolean;
  notesOneSubject: boolean;
  switchAfterDays: number;
  mockTests: boolean;
  progress: boolean;
  quizCreatesPerDay: number | null;
  quizCreatesPerWeek: number | null;
  quizzesPerWeek: number | null;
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
  /** The price the server chose for this student (sale, creator or offer code, or combined). */
  deal?: {
    pricePaise: number;
    regularPaise: number;
    playOfferId: string | null;
    parts: Array<{
      type: "SALE" | "CREATOR" | "CODE";
      label: { en: string; as: string | null };
      discountPaise: number;
    }>;
    couponCode: string | null;
  };
}

export interface PlanSummary {
  tier: Tier;
  limits: TierLimits;
  grants: Array<{ tier: Exclude<Tier, "FREE">; paperId: string | null; endsAt: string }>;
}

export interface PlansView {
  plans: PlanView[];
  /** When an all-exams pass bought now would end (15 days after the student's last exam). */
  passEndsOn: string;
  tiers: Record<Tier, TierLimits>;
  current: PlanSummary;
  canBuy: boolean;
  accountId: string;
  /** The creator the student is credited to, if any (their price is in each plan's deal). */
  creator?: { name: string } | null;
  /** Why the code in ?code= gives nothing (e.g. EXPIRED, CODE_LIMIT), if it doesn't. */
  couponProblem?: string | null;
}

export type HeardFrom =
  | "YOUTUBE"
  | "INSTAGRAM"
  | "FACEBOOK"
  | "TELEGRAM"
  | "WHATSAPP"
  | "FRIEND"
  | "PLAY_STORE"
  | "COACHING"
  | "OTHER";

export interface AttributionView {
  creator: { id: string; name: string; code: string } | null;
  method: string | null;
  heardFrom: HeardFrom | null;
  askHeardFrom: boolean;
}

// ---- Feed -------------------------------------------------------------------------------------

export type FeedShow = "MIXED" | "NEW" | "MISTAKES" | "PYQ" | "SAVED";
export type FeedReason = "NEW" | "REVISION" | "MISTAKE" | "WEAK" | "PYQ" | "SAVED";

export interface FeedPaper {
  id: string;
  code: string;
  nameEn: string;
  nameAs: string | null;
  exam: {
    id: string;
    nameEn: string;
    nameAs: string | null;
    shortNameEn: string | null;
    shortNameAs: string | null;
  };
  daysLeft: number | null;
}

export interface FeedItem {
  question: Question;
  paperIds: string[];
  reason: FeedReason;
  correctPct: number | null;
}

export interface FeedPage {
  items: FeedItem[];
  papers: FeedPaper[];
}

// ---- Fitness ----------------------------------------------------------------------------------

export type ActivityKind = "RUN" | "WALK" | "CYCLE";
export type LogKind =
  "PULL_UPS" | "PUSH_UPS" | "SIT_UPS" | "SQUATS" | "SKIPPING" | "LONG_JUMP" | "HIGH_JUMP" | "PLANK";
export type FitnessKind = ActivityKind | LogKind;
export type Feel = "EASY" | "GOOD" | "HARD" | "TOO_HARD";
export type Gender = "MALE" | "FEMALE" | "OTHER";

export interface ActivitySummary {
  id: string;
  kind: ActivityKind;
  source: "GPS" | "STOPWATCH" | "MANUAL";
  startedAt: string;
  date: string;
  movingSeconds: number;
  elapsedSeconds: number;
  distanceM: number;
  feel: Feel | null;
  flagged: boolean;
}

export interface ActivityDetail extends ActivitySummary {
  polyline: string | null;
  splits: number[] | null;
  bestEfforts: Record<string, number> | null;
}

export interface PetStandardView {
  id: string;
  kind: FitnessKind;
  gender: Gender | null;
  distanceM: number | null;
  maxSeconds: number | null;
  minValue: number | null;
  notesEn: string | null;
  notesAs: string | null;
  sourceUrl: string | null;
  best: number | null;
  ratio: number;
  met: boolean;
}

export interface FitnessOverview {
  today: string;
  streak: number;
  todayLogs: Partial<Record<LogKind, number>>;
  week: {
    days: Array<{ date: string; distanceM: number; active: boolean }>;
    distanceM: Partial<Record<ActivityKind, number>>;
    activeDays: number;
  };
  goals: Array<{ kind: FitnessKind; period: "DAY" | "WEEK"; target: number; progress: number }>;
  bests: {
    logs: Partial<Record<LogKind, number>>;
    efforts: Record<string, number>;
    longest: Partial<Record<ActivityKind, number>>;
  };
  milestones: {
    achieved: Array<{ code: string; achievedAt: string }>;
    next: Array<{ code: string; kind: FitnessKind | null; threshold: number; progress: number }>;
    total: number;
  };
  recent: ActivitySummary[];
  pet: Array<{
    paperId: string;
    nameEn: string;
    nameAs: string | null;
    exam: {
      nameEn: string;
      nameAs: string | null;
      shortNameEn: string | null;
      shortNameAs: string | null;
    };
    standards: PetStandardView[];
    genderNeeded: boolean;
    readiness: number | null;
  }>;
  profile: { gender: Gender | null; heightCm: number | null; weightKg: number | null } | null;
}

export interface LogScreenData {
  kind: LogKind;
  bestOf: boolean;
  today: Array<{ id: string; value: number; loggedAt: string }>;
  days: Array<{ date: string; value: number }>;
  best: number | null;
  bestDay: number | null;
  goal: { period: "DAY" | "WEEK"; target: number } | null;
}

export interface WorkoutResult {
  streak: number | null;
  milestones: string[];
}
