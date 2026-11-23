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
