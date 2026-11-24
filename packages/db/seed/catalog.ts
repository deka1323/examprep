// Exam catalog seed: recruitment bodies, exams and papers, subjects and the first two levels of
// the shared topic tree. Idempotent (upserts by code / path): re-running updates names and adds
// what is missing; it never deletes anything and never re-activates what an admin switched off.
// Topics listed in `retiredTopics` are switched off.
//
// Every exam starts INACTIVE: which exams go live, and in what order, is decided in the admin
// panel once the content engine has built their question banks (docs/PLAN.md §1).
//
//   pnpm db:seed:catalog
//
// Assamese names are given only where certain; the rest are filled in from the admin panel.
import { createDatabase, type EducationLevel, type ExamCategory } from "../src/index.ts";

interface PaperSeed {
  code: string;
  nameEn: string;
  qualificationLevel?: EducationLevel;
}
interface ExamSeed {
  code: string;
  body: string;
  category: ExamCategory;
  nameEn: string;
  shortNameEn?: string;
  papers: PaperSeed[];
}

const bodies = [
  {
    code: "SLRC",
    nameEn: "State Level Recruitment Commission, Assam (ADRE)",
    // The commissions for Class III and Class IV posts publish through ASSEB Division-I (the
    // former SEBA): slrcg3.sebaonline.org and slrcg4.sebaonline.org (docs/research).
    websiteUrl: "https://site.sebaonline.org",
  },
  {
    code: "SLPRB",
    nameEn: "State Level Police Recruitment Board, Assam",
    websiteUrl: "https://slprbassam.in",
  },
];

const written = [{ code: "WRITTEN", nameEn: "Written examination" }];

const exams: ExamSeed[] = [
  {
    code: "ADRE_G3",
    body: "SLRC",
    category: "GENERAL_ADMINISTRATION",
    nameEn: "ADRE Grade III",
    shortNameEn: "Grade III",
    papers: [
      { code: "HSLC", nameEn: "HSLC level (driver posts)", qualificationLevel: "HSLC" },
      { code: "HS", nameEn: "HS level", qualificationLevel: "HS" },
      { code: "GRADUATE", nameEn: "Graduate level", qualificationLevel: "GRADUATE" },
    ],
  },
  {
    code: "ADRE_G4",
    body: "SLRC",
    category: "GENERAL_ADMINISTRATION",
    nameEn: "ADRE Grade IV",
    shortNameEn: "Grade IV",
    papers: [
      { code: "CLASS_8", nameEn: "Class VIII level", qualificationLevel: "CLASS_8" },
      { code: "HSLC", nameEn: "HSLC level", qualificationLevel: "HSLC" },
    ],
  },
  {
    code: "AP_CONSTABLE_UB",
    body: "SLPRB",
    category: "POLICE",
    nameEn: "Assam Police Constable (UB)",
    papers: written,
  },
  {
    code: "AP_CONSTABLE_AB",
    body: "SLPRB",
    category: "POLICE",
    nameEn: "Assam Police Constable (AB)",
    papers: written,
  },
  {
    code: "AP_SI_UB",
    body: "SLPRB",
    category: "POLICE",
    nameEn: "Assam Police Sub-Inspector (UB)",
    papers: written,
  },
  {
    code: "AP_SI_AB",
    body: "SLPRB",
    category: "POLICE",
    nameEn: "Assam Police Sub-Inspector (AB)",
    papers: written,
  },
  {
    code: "APRO_CONSTABLE",
    body: "SLPRB",
    category: "POLICE",
    nameEn: "APRO Constable",
    papers: written,
  },
  {
    code: "FOREST_GUARD",
    body: "SLPRB",
    category: "FOREST",
    nameEn: "Forest Guard",
    papers: written,
  },
  { code: "FORESTER", body: "SLPRB", category: "FOREST", nameEn: "Forester", papers: written },
  {
    code: "AFPF_CONSTABLE",
    body: "SLPRB",
    category: "FOREST",
    nameEn: "AFPF Constable",
    papers: written,
  },
  {
    code: "GAME_WATCHER",
    body: "SLPRB",
    category: "FOREST",
    nameEn: "Game Watcher",
    papers: written,
  },
  { code: "JAIL_WARDER", body: "SLPRB", category: "JAIL", nameEn: "Jail Warder", papers: written },
  {
    code: "FIREMAN",
    body: "SLPRB",
    category: "FIRE_AND_EMERGENCY",
    nameEn: "Fireman",
    papers: written,
  },
];

interface SubjectSeed {
  code: string;
  nameEn: string;
  nameAs?: string;
  icon: string;
  explanationRequired: boolean;
  topics: Array<[slug: string, nameEn: string]>;
}

const subjects: SubjectSeed[] = [
  {
    code: "GK",
    nameEn: "General Knowledge",
    nameAs: "সাধাৰণ জ্ঞান",
    icon: "globe",
    explanationRequired: false,
    topics: [
      ["assam-history", "History of Assam"],
      ["assam-geography", "Geography of Assam"],
      ["assam-culture", "Art, culture and literature of Assam"],
      ["assam-polity-economy", "Polity, economy and schemes of Assam"],
      ["indian-history", "Indian history"],
      ["indian-geography", "Indian geography"],
      ["indian-polity", "Indian polity and constitution"],
      ["indian-economy", "Indian economy"],
      ["world-general", "World and general awareness"],
    ],
  },
  {
    // ADRE marks Social Studies apart from General Knowledge (docs/research/tier-1-sources.md):
    // school-level history, geography, polity and economics of India and the world. Assam's own
    // history, geography and polity stay under GK, as the Constable syllabus names them.
    code: "SOCIAL_STUDIES",
    nameEn: "Social Studies",
    icon: "map",
    explanationRequired: false,
    topics: [
      ["history", "History (India and the world)"],
      ["geography", "Geography (India and the world)"],
      ["polity", "Polity and civics"],
      ["economics", "Economics"],
    ],
  },
  {
    code: "CURRENT_AFFAIRS",
    nameEn: "Current Affairs",
    nameAs: "সাম্প্ৰতিক পৰিঘটনা",
    icon: "newspaper",
    explanationRequired: false,
    topics: [
      ["assam", "Assam"],
      ["national", "National"],
      ["international", "International"],
      ["sports", "Sports"],
      ["awards-honours", "Awards and honours"],
      ["government-schemes", "Government schemes"],
    ],
  },
  {
    code: "GENERAL_SCIENCE",
    nameEn: "General Science",
    nameAs: "সাধাৰণ বিজ্ঞান",
    icon: "flask",
    explanationRequired: false,
    topics: [
      ["physics", "Physics"],
      ["chemistry", "Chemistry"],
      ["biology", "Biology"],
      ["environment", "Environment and ecology"],
      ["health-nutrition", "Health and nutrition"],
    ],
  },
  {
    code: "MATHS",
    nameEn: "Mathematics",
    nameAs: "গণিত",
    icon: "calculator",
    explanationRequired: true,
    topics: [
      ["number-system", "Number system"],
      ["simplification", "Simplification and approximation"],
      ["percentage", "Percentage"],
      ["ratio-proportion", "Ratio and proportion"],
      ["average", "Average"],
      ["profit-loss", "Profit and loss"],
      ["interest", "Simple and compound interest"],
      ["time-work", "Time and work"],
      ["time-speed-distance", "Time, speed and distance"],
      ["mensuration", "Mensuration"],
      ["algebra", "Basic algebra"],
      ["data-interpretation", "Data interpretation"],
    ],
  },
  {
    code: "REASONING",
    nameEn: "Reasoning",
    icon: "puzzle",
    explanationRequired: true,
    topics: [
      ["series", "Number and letter series"],
      ["analogy", "Analogy"],
      ["classification", "Classification (odd one out)"],
      ["coding-decoding", "Coding and decoding"],
      ["blood-relations", "Blood relations"],
      ["direction-sense", "Direction sense"],
      ["order-ranking", "Order and ranking"],
      ["seating-arrangement", "Seating arrangement"],
      ["syllogism", "Syllogism"],
      ["non-verbal", "Non-verbal reasoning"],
    ],
  },
  {
    code: "ENGLISH",
    nameEn: "English",
    nameAs: "ইংৰাজী",
    icon: "book",
    explanationRequired: false,
    topics: [
      ["grammar", "Grammar"],
      ["vocabulary", "Vocabulary"],
      ["sentence-correction", "Sentence correction"],
      ["comprehension", "Reading comprehension"],
    ],
  },
  {
    code: "ASSAMESE",
    nameEn: "Assamese",
    nameAs: "অসমীয়া",
    icon: "book-open",
    explanationRequired: false,
    topics: [
      ["grammar", "Grammar"],
      ["vocabulary", "Vocabulary"],
      ["literature", "Literature"],
      ["comprehension", "Comprehension"],
    ],
  },
  {
    code: "COMPUTER",
    nameEn: "Computer Knowledge",
    icon: "monitor",
    explanationRequired: false,
    topics: [
      ["basics", "Computer basics"],
      ["ms-office", "Office applications"],
      ["internet", "Internet and e-mail"],
    ],
  },
  {
    // ADRE Grade III, HSLC level (driver posts): 20 of 150 questions.
    code: "ROAD_TRANSPORT",
    nameEn: "Road Transport",
    icon: "truck",
    explanationRequired: false,
    topics: [
      ["traffic-rules-signs", "Traffic rules and road signs"],
      ["licences-documents", "Motor Vehicles Act, licences and documents"],
      ["vehicle-maintenance", "Vehicle parts and maintenance"],
      ["road-safety-first-aid", "Road safety and first aid"],
    ],
  },
];

/**
 * Topics replaced by others: switched off (never deleted, since questions and syllabi may point
 * at them). India's history, geography, polity and economy moved to Social Studies.
 */
const retiredTopics = [
  "gk/indian-history",
  "gk/indian-geography",
  "gk/indian-polity",
  "gk/indian-economy",
];

const db = createDatabase({ url: process.env.DATABASE_URL ?? "", applicationName: "seed-catalog" });

try {
  const bodyIds = new Map<string, string>();
  for (const body of bodies) {
    const row = await db.recruitmentBody.upsert({
      where: { code: body.code },
      create: body,
      update: { nameEn: body.nameEn, websiteUrl: body.websiteUrl ?? null },
    });
    bodyIds.set(body.code, row.id);
  }

  for (const [index, exam] of exams.entries()) {
    const slug = exam.code.toLowerCase().replaceAll("_", "-");
    const row = await db.exam.upsert({
      where: { code: exam.code },
      create: {
        code: exam.code,
        slug,
        nameEn: exam.nameEn,
        shortNameEn: exam.shortNameEn ?? null,
        category: exam.category,
        bodyId: bodyIds.get(exam.body)!,
        sortOrder: index,
      },
      update: { nameEn: exam.nameEn, category: exam.category },
    });
    for (const [paperIndex, paper] of exam.papers.entries()) {
      await db.examPaper.upsert({
        where: { examId_code: { examId: row.id, code: paper.code } },
        create: {
          examId: row.id,
          code: paper.code,
          nameEn: paper.nameEn,
          qualificationLevel: paper.qualificationLevel ?? null,
          sortOrder: paperIndex,
        },
        update: { nameEn: paper.nameEn },
      });
    }
  }

  for (const [index, subject] of subjects.entries()) {
    const row = await db.subject.upsert({
      where: { code: subject.code },
      create: {
        code: subject.code,
        nameEn: subject.nameEn,
        nameAs: subject.nameAs ?? null,
        icon: subject.icon,
        explanationRequired: subject.explanationRequired,
        sortOrder: index,
      },
      update: {
        nameEn: subject.nameEn,
        icon: subject.icon,
        explanationRequired: subject.explanationRequired,
        sortOrder: index,
      },
    });
    const prefix = subject.code.toLowerCase().replaceAll("_", "-");
    for (const [topicIndex, [slug, nameEn]] of subject.topics.entries()) {
      const path = `${prefix}/${slug}`;
      await db.topic.upsert({
        where: { path },
        create: { subjectId: row.id, slug, nameEn, path, depth: 1, sortOrder: topicIndex },
        update: { nameEn },
      });
    }
  }

  await db.topic.updateMany({
    where: { path: { in: retiredTopics }, isActive: true },
    data: { isActive: false },
  });

  const counts = {
    bodies: await db.recruitmentBody.count(),
    exams: await db.exam.count(),
    papers: await db.examPaper.count(),
    subjects: await db.subject.count(),
    topics: await db.topic.count(),
  };
  console.log("catalog seeded:", counts);
} finally {
  await db.$disconnect();
}
