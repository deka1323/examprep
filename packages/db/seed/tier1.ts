// Tier-1 exam data from the official sources: ADRE Grade III, ADRE Grade IV and Assam Police
// Constable (UB/AB). Every value comes from docs/research/tier-1-sources.md, which cites the
// official notice it was read from.
//
//   pnpm db:seed:catalog && pnpm db:seed:tier1
//
// What it writes, idempotently:
//   - sources for the content engine to watch (existing rows keep their on/off switch);
//   - recruitment cycles and their dates (the 2024 ADRE cycles, the open 2025–26 Constable one);
//   - each paper's syllabus as a DRAFT version: publishing stays a person's decision in the
//     admin panel. A changed seed rewrites its own draft, never a published or hand-made version;
//   - the official papers to import, as previous-year imports (questions for students, through
//     the review queue) and as reference-library collections (style examples for the writer).
//
// It never deletes anything. Section weights inside a subject start equal; they are refined from
// the imported papers' topic counts.
import { createHash } from "node:crypto";

import {
  createDatabase,
  type Difficulty,
  type ExamCycleStatus,
  type ExamEventType,
  type ReferenceRights,
  type ReferenceSourceKind,
  type SourceKind,
} from "../src/index.ts";

const RESEARCH = "docs/research/tier-1-sources.md";
const HOUR = 60;
const DAY = 24 * HOUR;

// ---- Sources ----------------------------------------------------------------------------------

interface SourceSeed {
  name: string;
  kind: SourceKind;
  url: string;
  trust: number;
  crawlEveryMinutes: number;
  /** Off until switched on in the admin (textbooks cost a few dollars each to read). */
  startDisabled?: boolean;
}

const textbook = (name: string, url: string): SourceSeed => ({
  name: `ASSEB textbook: ${name}`,
  kind: "TEXTBOOK",
  url,
  trust: 0.95,
  crawlEveryMinutes: 180 * DAY,
  startDisabled: true,
});

const sources: SourceSeed[] = [
  // Official boards: notices, papers, keys, results. The SLRC portals serve plain HTTP only.
  {
    name: "SLRC Class III notices (ADRE Grade III)",
    kind: "OFFICIAL",
    url: "http://slrcg3.sebaonline.org/",
    trust: 1,
    crawlEveryMinutes: 6 * HOUR,
  },
  {
    name: "SLRC Class IV notices (ADRE Grade IV)",
    kind: "OFFICIAL",
    url: "http://slrcg4.sebaonline.org/",
    trust: 1,
    crawlEveryMinutes: 6 * HOUR,
  },
  {
    name: "SLPRB recruitment notices",
    kind: "OFFICIAL",
    url: "https://slprbassam.in/",
    trust: 1,
    crawlEveryMinutes: 6 * HOUR,
  },
  {
    name: "ASSEB Division-I (formerly SEBA)",
    kind: "OFFICIAL",
    url: "https://site.sebaonline.org/",
    trust: 0.9,
    crawlEveryMinutes: DAY,
  },
  // Government press: facts, schemes, announcements.
  {
    name: "Assam State Portal",
    kind: "GOVERNMENT_PRESS",
    url: "https://assam.gov.in/",
    trust: 0.9,
    crawlEveryMinutes: DAY,
  },
  {
    name: "DIPR Assam press releases",
    kind: "GOVERNMENT_PRESS",
    url: "https://dipr.assam.gov.in/",
    trust: 0.9,
    crawlEveryMinutes: DAY,
  },
  {
    name: "Chief Minister of Assam",
    kind: "GOVERNMENT_PRESS",
    url: "https://cm.assam.gov.in/",
    trust: 0.85,
    crawlEveryMinutes: DAY,
  },
  {
    name: "Finance Department, Assam",
    kind: "GOVERNMENT_PRESS",
    url: "https://finance.assam.gov.in/",
    trust: 0.9,
    crawlEveryMinutes: 7 * DAY,
  },
  {
    name: "Directorate of Economics & Statistics, Assam",
    kind: "GOVERNMENT_PRESS",
    url: "https://des.assam.gov.in/",
    trust: 0.9,
    crawlEveryMinutes: 30 * DAY,
  },
  {
    name: "Press Information Bureau",
    kind: "GOVERNMENT_PRESS",
    url: "https://pib.gov.in/",
    trust: 0.9,
    crawlEveryMinutes: DAY,
  },
  // News, for current affairs. (Asomiya Pratidin and Pratidin Time disallow crawling.)
  {
    name: "The Assam Tribune",
    kind: "NEWS",
    url: "https://assamtribune.com/",
    trust: 0.7,
    crawlEveryMinutes: DAY,
  },
  {
    name: "The Sentinel Assam",
    kind: "NEWS",
    url: "https://www.sentinelassam.com/",
    trust: 0.7,
    crawlEveryMinutes: DAY,
  },
  {
    name: "Northeast Now",
    kind: "NEWS",
    url: "https://nenow.in/",
    trust: 0.6,
    crawlEveryMinutes: DAY,
  },
  // Official Class IX–X textbooks (English medium) for the fact base; the papers are HSLC level.
  textbook(
    "History, Class IX",
    "https://site.sebaonline.org/textbooks/class-9/Social%20Science%20English%20History%20Part-I%20Class%20IX.pdf",
  ),
  textbook(
    "History, Class X",
    "https://site.sebaonline.org/textbooks/class-10/SocialScience%20English%20History%20Part-I%20Class%20X.pdf",
  ),
  textbook(
    "Geography, Class IX",
    "https://www.sebaonline.org/textbooks/updated/24_SSc_P_II_Geography_IX_Eng.pdf",
  ),
  textbook(
    "Geography, Class X",
    "https://www.sebaonline.org/textbooks/updated/25_SSc_P_II_Geography_X_English.pdf",
  ),
  textbook(
    "Polity and economics, Class IX",
    "https://www.sebaonline.org/textbooks/updated/22_S.Sc.Pt_III_IX_Eng_FM_25.pdf",
  ),
  textbook(
    "Polity and economics, Class X",
    "https://www.sebaonline.org/textbooks/updated/23_S.Sc.Pt_III_X_ENGLISH_Priyanka_25.pdf",
  ),
  textbook(
    "General Science, Class IX",
    "https://www.sebaonline.org/textbooks/class-9/General%20Science_Bigyan_Class%20IX.pdf",
  ),
  textbook(
    "General Science, Class X",
    "https://site.sebaonline.org/textbooks/class-10/General%20Science_Eng_Class%20X.pdf",
  ),
];

// ---- Recruitment cycles -----------------------------------------------------------------------

/** A date and time in India Standard Time. */
const ist = (date: string, time = "00:00") => new Date(`${date}T${time}:00+05:30`);

interface EventSeed {
  type: ExamEventType;
  titleEn: string;
  startsAt: Date;
  endsAt?: Date;
  paper?: string;
  linkUrl?: string;
}
interface CycleSeed {
  exam: string;
  label: string;
  year: number;
  status: ExamCycleStatus;
  vacancies?: number;
  officialUrl: string;
  notificationUrl?: string;
  notesEn: string;
  events: EventSeed[];
}

const SLRC3 = "http://slrcg3.sebaonline.org/";
const SLRC4 = "http://slrcg4.sebaonline.org/";
const CONSTABLE_ADVERTISEMENT =
  "https://slprbassam.in/pdf/Notice2025/05122025/Advertisement-Constable-(AB-UB).pdf";

const constableCycle = (exam: string, branch: string, vacancies: number): CycleSeed => ({
  exam,
  label: `Constable (${branch}) 2025–26`,
  year: 2026,
  status: "APPLICATION_CLOSED",
  vacancies,
  officialUrl: "https://slprbassam.in/",
  notificationUrl: CONSTABLE_ADVERTISEMENT,
  notesEn:
    "SLPRB advertisement 727/2025 of 5 Dec 2025. Applications opened on 16 Dec 2025; the period " +
    "was later extended and edit windows opened in February 2026. Stages: physical efficiency " +
    "and standard tests, then a written test (100 questions, 50 marks, no negative marking), then " +
    "a viva. Dates will be announced on slprbassam.in.",
  events: [
    {
      type: "NOTIFICATION",
      titleEn: "Advertisement published",
      startsAt: ist("2025-12-05"),
      linkUrl: CONSTABLE_ADVERTISEMENT,
    },
    {
      type: "APPLICATION_START",
      titleEn: "Online applications open",
      startsAt: ist("2025-12-16"),
      linkUrl: "https://slprbassam.in/",
    },
  ],
});

const cycles: CycleSeed[] = [
  {
    exam: "ADRE_G3",
    label: "ADRE 2024 (Grade III)",
    year: 2024,
    status: "COMPLETED",
    officialUrl: SLRC3,
    notificationUrl: `${SLRC3}uploads/Class_III_Advertisement_1.pdf`,
    notesEn: "Results declared on 9 Oct 2025 and departments allotted on 3 Nov 2025.",
    events: [
      { type: "NOTIFICATION", titleEn: "Advertisement published", startsAt: ist("2023-10-30") },
      {
        type: "EXAM",
        titleEn: "Written exam, HSSLC level",
        startsAt: ist("2024-09-15", "10:30"),
        endsAt: ist("2024-09-15", "13:30"),
        paper: "HS",
      },
      {
        type: "EXAM",
        titleEn: "Written exam, Bachelor's degree level",
        startsAt: ist("2024-09-29", "09:00"),
        endsAt: ist("2024-09-29", "12:00"),
        paper: "GRADUATE",
      },
      {
        type: "EXAM",
        titleEn: "Written exam, HSLC level (driver posts)",
        startsAt: ist("2024-09-29", "13:30"),
        endsAt: ist("2024-09-29", "16:30"),
        paper: "HSLC",
      },
      {
        type: "ANSWER_KEY",
        titleEn: "Answer keys, HSSLC level",
        startsAt: ist("2024-09-28", "10:00"),
        paper: "HS",
      },
      {
        type: "ANSWER_KEY",
        titleEn: "Answer keys, degree and driver posts",
        startsAt: ist("2024-10-09", "06:00"),
      },
      {
        type: "RESULT",
        titleEn: "Provisional results of the written exam",
        startsAt: ist("2025-03-06"),
      },
      { type: "RESULT", titleEn: "Final results", startsAt: ist("2025-10-09") },
    ],
  },
  {
    exam: "ADRE_G4",
    label: "ADRE 2024 (Grade IV)",
    year: 2024,
    status: "COMPLETED",
    officialUrl: SLRC4,
    notificationUrl: `${SLRC4}uploads/Class_IV_Advertisement_1.pdf`,
    notesEn: "Results declared on 13 Oct 2025 and departments allotted on 4 Nov 2025.",
    events: [
      { type: "NOTIFICATION", titleEn: "Advertisement published", startsAt: ist("2023-10-27") },
      {
        type: "EXAM",
        titleEn: "Paper I (HSLC level)",
        startsAt: ist("2024-10-27", "09:00"),
        endsAt: ist("2024-10-27", "11:30"),
        paper: "HSLC",
      },
      {
        type: "EXAM",
        titleEn: "Paper II (Class VIII level)",
        startsAt: ist("2024-10-27", "13:30"),
        endsAt: ist("2024-10-27", "16:00"),
        paper: "CLASS_8",
      },
      {
        type: "RESULT",
        titleEn: "Provisional results of the written exam",
        startsAt: ist("2025-03-06"),
      },
      { type: "RESULT", titleEn: "Final results", startsAt: ist("2025-10-13") },
    ],
  },
  constableCycle("AP_CONSTABLE_UB", "UB", 1052),
  constableCycle("AP_CONSTABLE_AB", "AB", 663),
];

// ---- Syllabi ----------------------------------------------------------------------------------

interface SectionSeed {
  subject: string;
  titleEn: string;
  /** Official count; null for a part of a larger official section. */
  questionCount: number | null;
  marks: number | null;
  /** Share of "whole exam" practice; the parts of an official section split its share. */
  weightagePct: number;
  /** Topic paths, or "all" for every active topic of the subject. */
  topics: string[] | "all";
  except?: string[];
}
interface SyllabusSeed {
  exam: string;
  paper: string;
  cycle?: string;
  totalQuestions: number;
  totalMarks: number;
  durationMinutes: number | null;
  negativeMarkPerWrong: number;
  maxDifficulty: Difficulty;
  notes: string;
  sections: SectionSeed[];
}

const gkAssam = [
  "gk/assam-history",
  "gk/assam-geography",
  "gk/assam-culture",
  "gk/assam-polity-economy",
];

/**
 * ADRE's single "General Knowledge" section, as our GK subject (with the official count) plus
 * current affairs and science, which it also covers.
 */
const generalKnowledge = (count: number | null, sharePct: number): SectionSeed[] => [
  {
    subject: "GK",
    titleEn: "General Knowledge",
    questionCount: count,
    marks: count,
    weightagePct: round(sharePct * 0.6),
    topics: [...gkAssam, "gk/world-general"],
  },
  {
    subject: "CURRENT_AFFAIRS",
    titleEn: "General Knowledge: current affairs",
    questionCount: null,
    marks: null,
    weightagePct: round(sharePct * 0.25),
    topics: "all",
  },
  {
    subject: "GENERAL_SCIENCE",
    titleEn: "General Knowledge: science",
    questionCount: null,
    marks: null,
    weightagePct: round(sharePct - round(sharePct * 0.6) - round(sharePct * 0.25)),
    topics: "all",
  },
];

const round = (value: number) => Math.round(value * 100) / 100;
const share = (part: number, whole: number) => round((part / whole) * 100);

const ADRE3_NOTES =
  "SLRC Class III notice SLRC-G-III/91/Advertisement/2023/11 (15 Jul 2024) and marking notice " +
  "…/2023/35 (14 Sep 2024). Section counts are indicative; the total is always 150. Negative " +
  "marking is ¼ of the question's marks. Languages: Assamese, Bengali, English, Bodo, Hindi.";

const adre3: SyllabusSeed[] = [
  {
    exam: "ADRE_G3",
    paper: "HS",
    totalQuestions: 150,
    totalMarks: 150,
    durationMinutes: 180,
    negativeMarkPerWrong: 0.25,
    maxDifficulty: "HARD",
    notes: `HSSLC-level posts. ${ADRE3_NOTES}`,
    sections: [
      {
        subject: "SOCIAL_STUDIES",
        titleEn: "Social Studies",
        questionCount: 30,
        marks: 30,
        weightagePct: share(30, 150),
        topics: "all",
      },
      ...generalKnowledge(30, share(30, 150)),
      {
        subject: "REASONING",
        titleEn: "Logical Reasoning and Mental Ability",
        questionCount: 20,
        marks: 20,
        weightagePct: share(20, 150),
        topics: "all",
      },
      {
        subject: "ENGLISH",
        titleEn: "General English",
        questionCount: 35,
        marks: 35,
        weightagePct: share(35, 150),
        topics: "all",
      },
      {
        subject: "MATHS",
        titleEn: "General Mathematics",
        questionCount: 35,
        marks: 35,
        weightagePct: share(35, 150),
        topics: "all",
      },
    ],
  },
  {
    exam: "ADRE_G3",
    paper: "GRADUATE",
    totalQuestions: 150,
    totalMarks: 175,
    durationMinutes: 180,
    negativeMarkPerWrong: 0.25,
    maxDifficulty: "HARD",
    notes:
      `Bachelor's-degree-level posts. English is two official sections: General English (10 × 1 ` +
      `mark) and Reading Comprehension and English Language (25 × 2 marks, −0.50 when wrong). ${ADRE3_NOTES}`,
    sections: [
      {
        subject: "SOCIAL_STUDIES",
        titleEn: "Social Studies",
        questionCount: 30,
        marks: 30,
        weightagePct: share(30, 175),
        topics: "all",
      },
      ...generalKnowledge(35, share(35, 175)),
      {
        subject: "REASONING",
        titleEn: "Logical Reasoning and Mental Ability",
        questionCount: 20,
        marks: 20,
        weightagePct: share(20, 175),
        topics: "all",
      },
      {
        subject: "MATHS",
        titleEn: "General Mathematics",
        questionCount: 30,
        marks: 30,
        weightagePct: share(30, 175),
        topics: "all",
      },
      {
        subject: "ENGLISH",
        titleEn: "General English; Reading Comprehension and English Language",
        questionCount: 35,
        marks: 60,
        weightagePct: round(100 - share(30, 175) * 2 - share(35, 175) - share(20, 175)),
        topics: "all",
      },
    ],
  },
  {
    exam: "ADRE_G3",
    paper: "HSLC",
    totalQuestions: 150,
    totalMarks: 150,
    durationMinutes: 180,
    negativeMarkPerWrong: 0.25,
    maxDifficulty: "MEDIUM",
    notes: `HSLC-level posts (driver; an LMV driving licence is also required). ${ADRE3_NOTES}`,
    sections: [
      {
        subject: "SOCIAL_STUDIES",
        titleEn: "Social Studies",
        questionCount: 20,
        marks: 20,
        weightagePct: share(20, 150),
        topics: "all",
      },
      ...generalKnowledge(30, share(30, 150)),
      {
        subject: "REASONING",
        titleEn: "Logical Reasoning and Mental Ability",
        questionCount: 20,
        marks: 20,
        weightagePct: share(20, 150),
        topics: "all",
      },
      {
        subject: "ENGLISH",
        titleEn: "General English",
        questionCount: 30,
        marks: 30,
        weightagePct: share(30, 150),
        topics: "all",
      },
      {
        subject: "MATHS",
        titleEn: "General Mathematics",
        questionCount: 30,
        marks: 30,
        weightagePct: share(30, 150),
        topics: "all",
        except: ["maths/data-interpretation"],
      },
      {
        subject: "ROAD_TRANSPORT",
        titleEn: "Road Transport",
        questionCount: 20,
        marks: 20,
        weightagePct: share(20, 150),
        topics: "all",
      },
    ],
  },
];

const ADRE4_NOTES =
  "SLRC Class IV notices of 15 Jul 2024 and 27 Sep 2024 (SLRC-G-IV/…/2023-24/01/57). 135 " +
  "questions × 1 mark, 2 h 30 min, −0.25 per wrong answer. Languages: Assamese, Bengali, " +
  "English, Bodo, Hindi. No per-subject counts are published: section shares are equal until the " +
  "2024 papers are counted.";

/** Grade IV names five subjects without counts: equal shares. */
const adre4Sections = (except: string[] = []): SectionSeed[] => [
  {
    subject: "ENGLISH",
    titleEn: "English",
    questionCount: null,
    marks: null,
    weightagePct: 20,
    topics: "all",
    except,
  },
  {
    subject: "SOCIAL_STUDIES",
    titleEn: "Social Studies",
    questionCount: null,
    marks: null,
    weightagePct: 20,
    topics: "all",
  },
  {
    subject: "MATHS",
    titleEn: "Mathematics",
    questionCount: null,
    marks: null,
    weightagePct: 20,
    topics: "all",
    except,
  },
  ...generalKnowledge(null, 20),
  {
    subject: "REASONING",
    titleEn: "Mental Ability and Logical Reasoning",
    questionCount: null,
    marks: null,
    weightagePct: 20,
    topics: "all",
    except,
  },
];

const adre4: SyllabusSeed[] = [
  {
    exam: "ADRE_G4",
    paper: "HSLC",
    totalQuestions: 135,
    totalMarks: 135,
    durationMinutes: 150,
    negativeMarkPerWrong: 0.25,
    maxDifficulty: "HARD",
    notes: `Paper I: HSLC (Class X) passed, including HSLC + ITI posts. In line with the HSLC exam of ASSEB (formerly SEBA). ${ADRE4_NOTES}`,
    sections: adre4Sections(),
  },
  {
    exam: "ADRE_G4",
    paper: "CLASS_8",
    totalQuestions: 135,
    totalMarks: 135,
    durationMinutes: 150,
    negativeMarkPerWrong: 0.25,
    maxDifficulty: "MEDIUM",
    notes: `Paper II: read up to Class VIII. In line with SCERT's Elementary School Pass Level exam. ${ADRE4_NOTES}`,
    sections: adre4Sections([
      "maths/data-interpretation",
      "maths/algebra",
      "reasoning/syllogism",
      "english/comprehension",
    ]),
  },
];

const constableSyllabus = (exam: string, cycle: string): SyllabusSeed => ({
  exam,
  paper: "WRITTEN",
  cycle,
  totalQuestions: 100,
  totalMarks: 50,
  durationMinutes: null,
  negativeMarkPerWrong: 0,
  maxDifficulty: "MEDIUM",
  notes:
    "SLPRB advertisement 727/2025 (5 Dec 2025), para 7.8: 100 multiple-choice questions, ½ mark " +
    "each, 50 marks, no negative marking, Class IX–X level, one written test for UB and AB. " +
    "Languages: Assamese, Bodo, Bengali, English. The duration is not stated. Five subjects " +
    "without counts: equal shares until the 2025 paper is counted.",
  sections: [
    {
      subject: "MATHS",
      titleEn: "Elementary Arithmetic",
      questionCount: null,
      marks: null,
      weightagePct: 20,
      topics: "all",
      except: ["maths/algebra", "maths/data-interpretation"],
    },
    {
      subject: "ENGLISH",
      titleEn: "General English",
      questionCount: null,
      marks: null,
      weightagePct: 20,
      topics: "all",
    },
    {
      subject: "REASONING",
      titleEn: "Logical reasoning / Mental ability",
      questionCount: null,
      marks: null,
      weightagePct: 20,
      topics: "all",
    },
    // "Assam's History, Geography, Polity, Economy" and "General Awareness / GK and current
    // affairs" are both our GK subject (they can't be two sections of one subject).
    {
      subject: "GK",
      titleEn: "Assam's History, Geography, Polity, Economy; General Knowledge",
      questionCount: null,
      marks: null,
      weightagePct: 28,
      topics: [...gkAssam, "gk/world-general"],
    },
    {
      subject: "CURRENT_AFFAIRS",
      titleEn: "Current affairs",
      questionCount: null,
      marks: null,
      weightagePct: 8,
      topics: "all",
    },
    {
      subject: "GENERAL_SCIENCE",
      titleEn: "General awareness: science",
      questionCount: null,
      marks: null,
      weightagePct: 4,
      topics: "all",
    },
  ],
});

const syllabi: SyllabusSeed[] = [
  ...adre3,
  ...adre4,
  constableSyllabus("AP_CONSTABLE_UB", "Constable (UB) 2025–26"),
  constableSyllabus("AP_CONSTABLE_AB", "Constable (AB) 2025–26"),
];

// ---- Papers to import -------------------------------------------------------------------------

/** An archived copy of an official file, exactly as the board's server returned it. */
const archived = (timestamp: string, url: string) =>
  `https://web.archive.org/web/${timestamp}id_/${url}`;

interface PaperImport {
  name: string;
  exam: string;
  paper: string;
  year: number;
  url: string;
  answerKeyUrl: string | null;
  notes: string;
}

const officialPapers: PaperImport[] = [
  {
    name: "ADRE Grade III 2024, HSSLC level (15 Sep 2024), set A",
    exam: "ADRE_G3",
    paper: "HS",
    year: 2024,
    url: `${SLRC3}15092024files/15092024_Set_A.pdf`,
    answerKeyUrl: archived("20240929013612", `${SLRC3}AK_15092024/p3_a.pdf`),
    notes:
      "Official booklet (still on slrcg3, unlinked). Key: the provisional key published for objections on 28 Sep 2024, from the Internet Archive's copy of slrcg3.",
  },
  {
    name: "ADRE Grade III 2024, Bachelor's degree level (29 Sep 2024), set A",
    exam: "ADRE_G3",
    paper: "GRADUATE",
    year: 2024,
    url: `${SLRC3}29092024_PAPER_4/29092024_P4_Set_A.pdf`,
    answerKeyUrl: archived("20241009220812", `${SLRC3}AK_P4_29092024/p4_a.pdf`),
    notes:
      "Official booklet (paper 4, still on slrcg3, unlinked). Key: the provisional key published on 9 Oct 2024, from the Internet Archive's copy of slrcg3.",
  },
  {
    name: "ADRE Grade III 2024, HSLC level, driver posts (29 Sep 2024), set A",
    exam: "ADRE_G3",
    paper: "HSLC",
    year: 2024,
    url: `${SLRC3}29092024_PAPER_5/29092024_P5_Set_A.pdf`,
    answerKeyUrl: archived("20241009043203", `${SLRC3}AK_P5_29092024/p5_a.pdf`),
    notes:
      "Official booklet (paper 5, still on slrcg3, unlinked). Key: the provisional key published on 9 Oct 2024, from the Internet Archive's copy of slrcg3.",
  },
  {
    name: "ADRE Grade IV 2024, Paper I, HSLC level (27 Oct 2024), set A",
    exam: "ADRE_G4",
    paper: "HSLC",
    year: 2024,
    url: `${SLRC4}27102024_1_files/271024_P1_SET_A.pdf`,
    answerKeyUrl: `${SLRC4}FINALAK_27102024_P1/27102024_P1_SET_A.pdf`,
    notes: "Official booklet and final answer key, both on slrcg4.",
  },
  {
    name: "ADRE Grade IV 2024, Paper II, Class VIII level (27 Oct 2024), set A",
    exam: "ADRE_G4",
    paper: "CLASS_8",
    year: 2024,
    url: `${SLRC4}27102024_2_files/271024_P2_SET_A.pdf`,
    answerKeyUrl: `${SLRC4}FINALAK_27102024_P2/27102024_P2_SET_A.pdf`,
    notes: "Official booklet and final answer key, both on slrcg4.",
  },
  {
    name: "Assam Police Constable CWT-2025 Paper II (6 Apr 2025), set A",
    exam: "AP_CONSTABLE_UB",
    paper: "WRITTEN",
    year: 2025,
    url: "https://slprbassam.in/pdf/Notice2025/14042025/Question-Booklet-Set-A-(CWT-2025-Paper-II).pdf",
    answerKeyUrl:
      "https://slprbassam.in/pdf/Notice2025/14042025/Provisional-Ans-Key-Set-A%20-(CWT-2025-Paper-II).pdf",
    notes:
      "The written test common to Constable UB and AB (imported once, under UB; the AB syllabus has the same topics). Key: provisional; no final key was published.",
  },
  // The 2019 Constable written test, held in two sessions with different questions. Coaching
  // sites list them as "2020 Set 1 / Set 2"; SLPRB's server dates the files 17 Aug 2019.
  // Series A–D of a session hold the same questions in a different order: series A is enough.
  {
    name: "Assam Police Constable 2019 written test, morning session, series A",
    exam: "AP_CONSTABLE_UB",
    paper: "WRITTEN",
    year: 2019,
    url: "https://slprbassam.in/pdf/morning/Q1-A.pdf",
    answerKeyUrl: "https://slprbassam.in/pdf/CCE19019.pdf",
    notes:
      "Official booklet on slprbassam.in (old pattern: 50 questions × 2 marks with negative marking). Key: CCE19019.pdf (19 Aug 2019, probably the revised one); the first key was https://slprbassam.in/pdf/Morning%20Session.pdf (17 Aug 2019).",
  },
  {
    name: "Assam Police Constable 2019 written test, afternoon session, series A",
    exam: "AP_CONSTABLE_UB",
    paper: "WRITTEN",
    year: 2019,
    url: "https://slprbassam.in/pdf/afternoon/Q2-A.pdf",
    answerKeyUrl: "https://slprbassam.in/pdf/Afternoon%20Session.pdf",
    notes:
      "Official booklet and key on slprbassam.in (17 Aug 2019). Old pattern: 50 questions × 2 marks with negative marking.",
  },
];

/** Official papers for the reference library only (no answer key, or level not yet confirmed). */
const referenceOnly: Array<
  Omit<PaperImport, "exam" | "paper"> & { exam?: string; paper?: string }
> = [
  {
    name: "ADRE Grade III 2022 (ADRE 1.0), paper III, set A",
    year: 2022,
    url: archived("20231003034140", `${SLRC3}files/SLRC_Paper_III_SET_A.pdf`),
    answerKeyUrl: null,
    notes:
      "From the Internet Archive's copy of slrcg3. Probably the HSSLC-level paper; level not yet confirmed. No answer key found.",
  },
  {
    name: "ADRE Grade III 2022 (ADRE 1.0), paper IV, set A",
    year: 2022,
    url: archived("20231003050243", `${SLRC3}files/SLRC_Paper_IV_SET_A.pdf`),
    answerKeyUrl: null,
    notes:
      "From the Internet Archive's copy of slrcg3. Probably the degree-level paper; level not yet confirmed. No answer key found.",
  },
  {
    name: "ADRE Grade III 2022 (ADRE 1.0), paper V, set A",
    year: 2022,
    url: archived("20230702073321", `${SLRC3}files/SLRC_Paper_V_SET_A.pdf`),
    answerKeyUrl: null,
    notes:
      "From the Internet Archive's copy of slrcg3. Probably the HSLC-level (driver) paper; level not yet confirmed. No answer key found.",
  },
];

// ---- Writing it -------------------------------------------------------------------------------

const db = createDatabase({ url: process.env.DATABASE_URL ?? "", applicationName: "seed-tier1" });
const tally: Record<string, number> = {};
const count = (what: string) => {
  tally[what] = (tally[what] ?? 0) + 1;
};

async function paperId(exam: string, paper: string): Promise<string> {
  const row = await db.examPaper.findFirst({
    where: { code: paper, exam: { code: exam } },
    select: { id: true },
  });
  if (!row) throw new Error(`paper ${exam}/${paper} not found: run pnpm db:seed:catalog first`);
  return row.id;
}

async function seedSources() {
  for (const source of sources) {
    const existing = await db.source.findUnique({ where: { url: source.url } });
    const values = {
      name: source.name,
      kind: source.kind,
      trust: source.trust,
      crawlEveryMinutes: source.crawlEveryMinutes,
    };
    if (existing) await db.source.update({ where: { id: existing.id }, data: values });
    else
      await db.source.create({
        data: { ...values, url: source.url, isEnabled: !source.startDisabled },
      });
    count(existing ? "sources updated" : "sources added");
  }
}

async function seedCycles(): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const cycle of cycles) {
    const exam = await db.exam.findUniqueOrThrow({ where: { code: cycle.exam } });
    const values = {
      year: cycle.year,
      status: cycle.status,
      vacancies: cycle.vacancies ?? null,
      officialUrl: cycle.officialUrl,
      notificationUrl: cycle.notificationUrl ?? null,
      notesEn: cycle.notesEn,
    };
    const row = await db.examCycle.upsert({
      where: { examId_label: { examId: exam.id, label: cycle.label } },
      create: { examId: exam.id, label: cycle.label, ...values },
      update: values,
    });
    ids.set(cycle.label, row.id);
    for (const event of cycle.events) {
      const examPaperId = event.paper ? await paperId(cycle.exam, event.paper) : null;
      const existing = await db.examEvent.findFirst({
        where: { cycleId: row.id, type: event.type, titleEn: event.titleEn, examPaperId },
      });
      const data = {
        startsAt: event.startsAt,
        endsAt: event.endsAt ?? null,
        isTentative: false,
        linkUrl: event.linkUrl ?? cycle.officialUrl,
      };
      if (existing) await db.examEvent.update({ where: { id: existing.id }, data });
      else
        await db.examEvent.create({
          data: { cycleId: row.id, type: event.type, titleEn: event.titleEn, examPaperId, ...data },
        });
    }
    count("cycles");
  }
  return ids;
}

const SEED_MARK = `Seeded from ${RESEARCH}`;

async function seedSyllabi(cycleIds: Map<string, string>) {
  const subjects = new Map((await db.subject.findMany()).map((s) => [s.code, s.id]));
  const topics = await db.topic.findMany({
    where: { isActive: true },
    select: { id: true, path: true, subjectId: true, depth: true },
  });

  for (const syllabus of syllabi) {
    const examPaperId = await paperId(syllabus.exam, syllabus.paper);
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(syllabus))
      .digest("hex")
      .slice(0, 12);
    const notes = `${syllabus.notes}\n\n${SEED_MARK} (${fingerprint}).`;
    const existing = await db.syllabus.findMany({
      where: { examPaperId },
      orderBy: { version: "desc" },
    });
    if (existing.some((s) => s.notes?.includes(`(${fingerprint})`))) {
      count("syllabi unchanged");
      continue;
    }

    const structure = syllabus.sections.map((section, index) => {
      const subjectId = subjects.get(section.subject);
      if (!subjectId) throw new Error(`subject ${section.subject} not found: run the catalog seed`);
      const paths =
        section.topics === "all"
          ? topics.filter((t) => t.subjectId === subjectId && t.depth === 1).map((t) => t.path)
          : section.topics;
      const picked = paths
        .filter((path) => !(section.except ?? []).includes(path))
        .map((path) => {
          const topic = topics.find((t) => t.path === path);
          if (!topic || topic.subjectId !== subjectId)
            throw new Error(`topic ${path} is not an active topic of ${section.subject}`);
          return { topicId: topic.id, weight: 1, maxDifficulty: syllabus.maxDifficulty };
        });
      return {
        subjectId,
        questionCount: section.questionCount,
        marks: section.marks,
        weightagePct: section.weightagePct,
        titleEn: section.titleEn,
        sortOrder: index,
        topics: { create: picked },
      };
    });
    const pattern = {
      totalQuestions: syllabus.totalQuestions,
      totalMarks: syllabus.totalMarks,
      durationMinutes: syllabus.durationMinutes,
      negativeMarkPerWrong: syllabus.negativeMarkPerWrong,
      cycleId: syllabus.cycle ? (cycleIds.get(syllabus.cycle) ?? null) : null,
      notes,
    };

    const latest = existing[0];
    await db.$transaction(async (tx) => {
      if (latest?.status === "DRAFT" && latest.notes?.includes(SEED_MARK)) {
        // Our own earlier draft: rewrite it.
        await tx.syllabusSubject.deleteMany({ where: { syllabusId: latest.id } });
        await tx.syllabus.update({
          where: { id: latest.id },
          data: { ...pattern, subjects: { create: structure } },
        });
        count("syllabus drafts updated");
      } else {
        await tx.syllabus.create({
          data: {
            examPaperId,
            version: (latest?.version ?? 0) + 1,
            status: "DRAFT",
            ...pattern,
            subjects: { create: structure },
          },
        });
        count("syllabus drafts added");
      }
    });
  }
}

async function seedImports() {
  for (const paper of officialPapers) {
    const examPaperId = await paperId(paper.exam, paper.paper);
    const pyq = await db.pyqImport.findFirst({
      where: { examPaperId, year: paper.year, paperUrl: paper.url },
    });
    if (!pyq) {
      await db.pyqImport.create({
        data: {
          examPaperId,
          year: paper.year,
          paperUrl: paper.url,
          answerKeyUrl: paper.answerKeyUrl,
        },
      });
      count("previous-year imports queued");
    }
    await referenceCollection({ ...paper, examPaperId });
  }
  for (const paper of referenceOnly) await referenceCollection({ ...paper, examPaperId: null });
}

async function referenceCollection(paper: {
  name: string;
  year: number;
  url: string;
  answerKeyUrl: string | null;
  notes: string;
  examPaperId: string | null;
}) {
  const existing = await db.referenceCollection.findFirst({
    where: { url: paper.url, status: { not: "FAILED" } },
  });
  if (existing) return;
  const kind: ReferenceSourceKind = "OFFICIAL_PAPER";
  const rights: ReferenceRights = "OFFICIAL";
  await db.referenceCollection.create({
    data: {
      name: paper.name,
      kind,
      rights,
      examPaperId: paper.examPaperId,
      year: paper.year,
      url: paper.url,
      answerKeyUrl: paper.answerKeyUrl,
      notes: paper.notes,
    },
  });
  count("reference collections queued");
}

try {
  await seedSources();
  const cycleIds = await seedCycles();
  await seedSyllabi(cycleIds);
  await seedImports();
  console.log("tier-1 seeded:", tally);
} finally {
  await db.$disconnect();
}
