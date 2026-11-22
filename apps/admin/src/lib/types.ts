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
