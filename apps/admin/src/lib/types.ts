// Shapes returned by the staff API (apps/api/src/admin/routes.ts).
import type { QuestionDraftPayload } from "@examprep/shared";

export type DraftStatus =
  "PENDING_CHECKS" | "REJECTED_AUTO" | "NEEDS_REVIEW" | "APPROVED" | "REJECTED";

export interface CheckResult {
  passed: boolean | null;
  detail: string;
  gate: boolean;
}

export interface Draft {
  id: string;
  status: DraftStatus;
  payload: QuestionDraftPayload;
  checks: Record<string, CheckResult> | null;
  confidence: number | null;
  rejectReason: string | null;
  createdAt: string;
  run: { flow: string; createdAt: string } | null;
}

export interface Overview {
  questions: Record<string, number>;
  drafts: Record<string, number>;
  openReports: number;
  pipelineRuns24h: Record<string, number>;
  llmCostUsd24h: number;
  activeExams: number;
  activeTopics: number;
  contentDrafts: number;
}

export interface Paper {
  id: string;
  code: string;
  nameEn: string;
  nameAs: string | null;
  isActive: boolean;
  qualificationLevel: string | null;
}

export interface Exam {
  id: string;
  code: string;
  nameEn: string;
  nameAs: string | null;
  category: string;
  isActive: boolean;
  body: { code: string; nameEn: string };
  papers: Paper[];
  cycles: ExamCycle[];
}

export interface ExamCycle {
  id: string;
  label: string;
  year: number;
  status: string;
  vacancies: number | null;
  officialUrl: string | null;
  notificationUrl: string | null;
  notesEn: string | null;
  events: Array<{
    id: string;
    type: string;
    titleEn: string | null;
    startsAt: string;
    endsAt: string | null;
    isTentative: boolean;
    examPaperId: string | null;
  }>;
}

export interface Subject {
  id: string;
  code: string;
  nameEn: string;
  nameAs: string | null;
  explanationRequired: boolean;
  _count: { topics: number };
}

export interface Topic {
  id: string;
  subjectId: string;
  parentId: string | null;
  slug: string;
  path: string;
  depth: number;
  nameEn: string;
  nameAs: string | null;
  generationNotes: string | null;
  isActive: boolean;
  _count: { questionTopics: number };
}

/** A topic in the all-topics list, with what uses it. */
export interface TopicRow extends Omit<Topic, "_count"> {
  subject: { id: string; code: string; nameEn: string };
  _count: {
    questionTopics: number;
    facts: number;
    generationTargets: number;
    syllabusTopics: number;
  };
}

export interface GenerationTarget {
  id: string;
  topicId: string;
  examPaperId: string | null;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  targetCount: number;
  priority: number;
  isEnabled: boolean;
  topic: { path: string; nameEn: string };
  examPaper: { code: string; exam: { code: string } } | null;
  published: number;
}

export interface PipelineRun {
  id: string;
  flow: string;
  status: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";
  trigger: string;
  parameters: Record<string, unknown> | null;
  stats: Record<string, unknown> | null;
  error: string | null;
  costUsd: number;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  _count: { drafts: number };
}

export type SourceKind = "OFFICIAL" | "AGGREGATOR" | "NEWS" | "GOVERNMENT_PRESS" | "TEXTBOOK";

export interface Source {
  id: string;
  name: string;
  kind: SourceKind;
  url: string;
  crawlEveryMinutes: number;
  trust: number;
  needsBrowser: boolean;
  isEnabled: boolean;
  lastCrawledAt: string | null;
  lastChangedAt: string | null;
  lastError: string | null;
  _count: { documents: number };
}

export interface ProposedEvent {
  type: string;
  paperCode: string | null;
  titleEn: string | null;
  startsAt: string;
  endsAt: string | null;
  isTentative: boolean;
  linkUrl: string | null;
}

export interface CycleProposal {
  examCode: string;
  label: string;
  year: number;
  status: string;
  vacancies: number | null;
  officialUrl: string | null;
  notificationUrl: string | null;
  events: ProposedEvent[];
}

export interface Proposal {
  id: string;
  entity: string;
  summary: string;
  confidence: number;
  status: string;
  current: CycleProposal | null;
  proposed: CycleProposal;
  createdAt: string;
  sourceDocument: {
    url: string;
    title: string | null;
    kind: string;
    fetchedAt: string;
    source: { name: string; kind: SourceKind } | null;
  } | null;
}

export interface FactTopic {
  id: string;
  path: string;
  nameEn: string;
  depth: number;
  isActive: boolean;
  facts: number;
  verified: number;
}

export interface Fact {
  id: string;
  topicId: string;
  statementEn: string;
  statementAs: string | null;
  sourceUrl: string | null;
  verifiedAt: string | null;
  recheckAfter: string | null;
  createdAt: string;
  topic: { path: string };
  sourceDocument: { title: string | null; url: string } | null;
}

export interface QuestionStatsRow {
  attempts: number;
  correct: number;
  skipped: number;
  avgTimeMs: number | null;
  pValue: number | null;
  pointBiserial: number | null;
  optionPicks: number[] | null;
  openReports: number;
}

export interface QuestionRow {
  id: string;
  number: number;
  status: "PUBLISHED" | "SUSPENDED" | "RETIRED" | "IN_REVIEW";
  origin: string;
  difficulty: string;
  version: number;
  suspendedReason: string | null;
  calibratedAt: string | null;
  stats: QuestionStatsRow | null;
  reports: Array<{
    id: string;
    reason: string;
    note: string | null;
    language: string;
    createdAt: string;
  }>;
  payload: import("@examprep/shared").QuestionDraftPayload;
}

export type ContentKind = "TIP" | "MOTIVATION" | "REMINDER" | "STUDY_HACK" | "EXAM_STRATEGY";

export interface ContentItem {
  id: string;
  kind: ContentKind;
  language: "AS" | "EN";
  title: string | null;
  body: string;
  tags: string[];
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  isGenerated: boolean;
  createdAt: string;
}

export type Level = "EASY" | "MEDIUM" | "HARD";
export type SyllabusStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

export interface SyllabusSummary {
  id: string;
  version: number;
  status: SyllabusStatus;
  totalQuestions: number | null;
  totalMarks: number | null;
  durationMinutes: number | null;
  negativeMarkPerWrong: number;
  publishedAt: string | null;
  createdAt: string;
  _count: { subjects: number };
}

export interface SyllabusTopic {
  topicId: string;
  weight: number;
  maxDifficulty: Level;
  includeDescendants: boolean;
  topic: { path: string; nameEn: string; depth: number };
}

export interface SyllabusSubject {
  subjectId: string;
  questionCount: number | null;
  marks: number | null;
  weightagePct: number | null;
  titleEn: string | null;
  titleAs: string | null;
  subject: { code: string; nameEn: string; nameAs: string | null };
  topics: SyllabusTopic[];
}

export interface SyllabusDetail extends Omit<SyllabusSummary, "_count"> {
  notes: string | null;
  examPaper: { code: string; nameEn: string; exam: { code: string; nameEn: string } };
  subjects: SyllabusSubject[];
  problems: string[];
}

export interface BlueprintSection {
  subjectId: string;
  titleEn: string;
  titleAs: string | null;
  questionCount: number;
  marksPerQuestion: number;
  negativeMark: number;
}

export interface BlueprintConfig {
  sections: BlueprintSection[];
  durationMinutes: number;
  difficultyMix: Record<Level, number>;
  avoidRecentDays: number;
}

export interface Blueprint {
  id: string;
  name: string;
  config: BlueprintConfig;
  isActive: boolean;
  createdAt: string;
  syllabus: { version: number; status: SyllabusStatus };
  _count: { tests: number };
}

export interface Shortfall {
  section: string;
  difficulty: Level;
  needed: number;
  available: number;
}

export type TestStatus = "DRAFT" | "SCHEDULED" | "LIVE" | "CLOSED" | "RESULTS_PUBLISHED";

export interface TestRow {
  id: string;
  kind: string;
  status: TestStatus;
  titleEn: string;
  titleAs: string | null;
  durationMinutes: number;
  totalMarks: number;
  isFree: boolean;
  opensAt: string | null;
  closesAt: string | null;
  resultsAt: string | null;
  createdAt: string;
  series: { titleEn: string } | null;
  _count: { questions: number };
}

export interface TestDetail extends Omit<TestRow, "series" | "_count"> {
  seriesId: string | null;
  sections: Array<{
    id: string;
    titleEn: string;
    position: number;
    questionCount: number;
    marksPerQuestion: number;
    negativeMark: number;
  }>;
  questions: Array<{
    position: number;
    sectionId: string;
    questionId: string;
    number: number;
    difficulty: Level;
    pyqYear: number | null;
    stem: string;
    topic: string | null;
  }>;
}

export interface TestSeries {
  id: string;
  slug: string;
  titleEn: string;
  titleAs: string | null;
  status: string;
  _count: { tests: number };
}

export interface PyqImport {
  id: string;
  examPaperId: string;
  year: number;
  paperUrl: string;
  answerKeyUrl: string | null;
  status: "PENDING" | "PROCESSING" | "DONE" | "FAILED";
  error: string | null;
  questionsFound: number | null;
  draftsCreated: number | null;
  /** Set while an import stopped at the run budget waits to carry on from this question. */
  resumeFrom: number | null;
  createdAt: string;
  finishedAt: string | null;
  examPaper: { code: string; nameEn: string; exam: { code: string; nameEn: string } };
}

export type ReferenceSourceKind =
  "OFFICIAL_PAPER" | "COACHING" | "PRACTICE_SITE" | "TEXTBOOK" | "TEACHER" | "OTHER";
export type ReferenceRights = "OFFICIAL" | "OWNED" | "LICENSED" | "STYLE_ONLY";
export type QuestionFormatName =
  "SINGLE_CHOICE" | "STATEMENT_BASED" | "ASSERTION_REASON" | "MATCH_THE_FOLLOWING" | "FIGURE_BASED";

export interface ReferenceCollection {
  id: string;
  name: string;
  kind: ReferenceSourceKind;
  rights: ReferenceRights;
  examPaperId: string | null;
  year: number | null;
  url: string | null;
  answerKeyUrl: string | null;
  notes: string | null;
  status: "PENDING" | "PROCESSING" | "DONE" | "FAILED";
  error: string | null;
  questionsFound: number | null;
  questionsAdded: number | null;
  createdAt: string;
  finishedAt: string | null;
  examPaper: { code: string; nameEn: string; exam: { code: string; nameEn: string } } | null;
}

export interface ReferenceQuestion {
  id: string;
  collectionId: string;
  examPaperId: string | null;
  year: number | null;
  format: QuestionFormatName;
  difficulty: "EASY" | "MEDIUM" | "HARD" | null;
  number: number | null;
  stemEn: string | null;
  optionsEn: string[] | null;
  stemAs: string | null;
  optionsAs: string[] | null;
  correctOption: number | null;
  pattern: string | null;
  isExcluded: boolean;
  createdAt: string;
  topic: { path: string; nameEn: string } | null;
  collection: { name: string; kind: ReferenceSourceKind; rights: ReferenceRights };
  examPaper: { code: string; exam: { code: string } } | null;
}

export interface ReferenceCoverageRow {
  examPaperId: string | null;
  paper: string | null;
  subject: string | null;
  format: QuestionFormatName;
  total: number;
  assamese: number;
  english: number;
  unclassified: number;
}

export interface EngineBudget {
  dailyUsd: number;
  monthlyUsd: number;
  /** True while no caps have been saved and the engine uses its defaults. */
  isDefault: boolean;
  spentTodayUsd: number;
  spentThisMonthUsd: number;
  batchSpentThisMonthUsd: number;
}

/** GET /syllabi/:id/suggestion: what the imported previous-year papers say the weights should be. */
export interface TopicSuggestion {
  topicId: string;
  name: string;
  path: string;
  byYear: Record<string, number>;
  total: number;
  currentShare: number;
  suggestedShare: number;
  currentWeight: number;
  suggestedWeight: number;
  significant: boolean;
}

export interface SubjectSuggestion {
  subjectId: string;
  name: string;
  byYear: Record<string, number>;
  total: number;
  currentCount: number | null;
  suggestedCount: number | null;
  currentPct: number | null;
  suggestedPct: number;
  significant: boolean;
  hasData: boolean;
  topics: TopicSuggestion[];
}

export interface WeightSuggestion {
  years: Array<{ year: number; questions: number; weightPct: number }>;
  counted: number;
  unclassified: number;
  outside: Array<{
    subjectName: string | null;
    topicName: string | null;
    path: string | null;
    count: number;
  }>;
  countsMode: "official" | "suggested" | "kept";
  subjects: SubjectSuggestion[];
  significantChanges: number;
}

export interface SyllabusVersionBrief {
  id: string;
  version: number;
  totalQuestions: number | null;
  totalMarks: number | null;
  durationMinutes: number | null;
  negativeMarkPerWrong: number;
  subjects: number;
  publishedAt: string | null;
  updatedAt: string;
}

/** One exam paper on the Syllabus page. */
export interface SyllabusOverviewRow {
  paperId: string;
  paperCode: string;
  paperName: string;
  qualificationLevel: string | null;
  paperActive: boolean;
  exam: {
    id: string;
    code: string;
    nameEn: string;
    isActive: boolean;
    category: string;
    body: string;
  };
  live: SyllabusVersionBrief | null;
  draft: SyllabusVersionBrief | null;
  versions: number;
  bankQuestions: number;
  pyqQuestions: number;
  nextExam: { startsAt: string; isTentative: boolean } | null;
}

/** GET /engine-jobs: the engine's jobs, their schedules and how they last ran. */
export interface EngineJob {
  id: string;
  name: string;
  description: string;
  defaultCron: string;
  usesModel: boolean;
  scheduled: boolean;
  cron: string;
  isDefault: boolean;
  lastRun: {
    id: string;
    status: PipelineRun["status"];
    trigger: string;
    createdAt: string;
    finishedAt: string | null;
    costUsd: number;
    stoppedBy: string | null;
  } | null;
  lastRequest: {
    id: string;
    status: "PENDING" | "STARTED" | "FAILED";
    createdAt: string;
    error: string | null;
  } | null;
}

export interface EngineJobs {
  engine: {
    seenAt: string;
    schedulesAllowed: boolean;
    timezone: string;
    isRunning: boolean;
  } | null;
  jobs: EngineJob[];
}

/** What POST /drafts/bulk did: drafts left as they were are counted by reason. */
export interface BulkReviewResult {
  matched: number;
  approved: number;
  rejected: number;
  skipped: number;
  skippedBy: Partial<
    Record<
      "NOT_FOUND" | "NOT_REVIEWABLE" | "INVALID_PAYLOAD" | "UNKNOWN_TOPIC" | "DUPLICATE",
      number
    >
  >;
  failures: Array<{ id: string; code: string; message: string }>;
}

export interface Note {
  id: string;
  examPaperId: string;
  subjectId: string | null;
  titleEn: string;
  titleAs: string | null;
  language: "EN" | "AS";
  sizeBytes: number;
  sha256: string;
  isPublished: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  examPaper: {
    code: string;
    nameEn: string;
    exam: { code: string; shortNameEn: string | null; nameEn: string };
  };
  subject: { nameEn: string } | null;
}
