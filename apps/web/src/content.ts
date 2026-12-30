// Every word on the site. English leads; the fields named `as` are the few Assamese lines shown
// beside it. Limits and prices must match the app's plans (packages/shared/src/legal.ts, FAQ).

export interface Content {
  title: string;
  description: string;
  /** The name in the top bar, in Assamese ("Assam Jagoron"). */
  brand: string;
  skip: string;
  nav: { exams: string; features: string; plans: string; faq: string };
  hero: { title: [string, string]; as: string; body: string; note: string; screenAlt: string };
  store: { soonSmall: string; liveSmall: string; name: string };
  exams: {
    title: string;
    body: string;
    groups: Array<{ name: string; as?: string; items: string[] }>;
    note: string;
  };
  features: {
    title: string;
    main: Array<{ screen: "question" | "quizzes"; title: string; body: string; alt: string }>;
    more: Array<{ icon: string; title: string; body: string }>;
  };
  fitness: { title: string; body: string; points: string[]; alt: string };
  why: { as: string; quote: string; body: string; alt: string };
  plans: {
    title: string;
    body: string;
    feature: string;
    free: string;
    pro: string;
    price: string;
    yes: string;
    no: string;
    rows: Array<{ name: string; free: string | boolean; pro: string | boolean }>;
    note: string;
  };
  faq: { title: string; items: Array<{ q: string; a: string }> };
  download: { title: string; soon: string; live: string };
  footer: { legal: Array<{ id: string; label: string }>; disclaimer: string };
}

export const content: Content = {
  title: "Jagoron – Assam Govt Exam Prep",
  description:
    "Prepare for ADRE, Assam Police, Forest, Jail and Fire recruitment exams in Assamese and English. Daily practice, previous papers, mock tests, notes, live quizzes and fitness in one app.",
  brand: "অসম জাগৰণ",
  skip: "Skip to content",
  nav: { exams: "Exams", features: "Features", plans: "Free and Pro", faq: "Questions" },
  hero: {
    title: ["Every day closer to your dream", "government job"],
    as: "প্ৰতিদিনৰ প্ৰস্তুতি, সপোনৰ চাকৰি",
    body: "Practice, previous papers, mock tests and fitness for Assam's recruitment exams, in Assamese and English.",
    note: "For Android. Start without signing up.",
    screenAlt: "The Jagoron home screen with today's practice",
  },
  store: { soonSmall: "Coming soon on", liveSmall: "Get it on", name: "Google Play" },
  exams: {
    title: "13 Assam exams in one app",
    body: "Choose one exam or several. Your practice is mixed from all of them.",
    groups: [
      { name: "ADRE", items: ["Grade III", "Grade IV"] },
      {
        name: "Assam Police",
        as: "অসম আৰক্ষী",
        items: [
          "Constable (UB)",
          "Constable (AB)",
          "Sub-Inspector (UB)",
          "Sub-Inspector (AB)",
          "APRO Constable",
        ],
      },
      {
        name: "Forest",
        as: "বন বিভাগ",
        items: ["Forest Guard", "Forester", "AFPF Constable", "Game Watcher"],
      },
      { name: "Jail and Fire", as: "কাৰাগাৰ আৰু অগ্নিনিৰ্বাপক", items: ["Jail Warder", "Fireman"] },
    ],
    note: "We add questions exam by exam. The app shows which ones are ready.",
  },
  features: {
    title: "Everything you need to prepare",
    main: [
      {
        screen: "question",
        title: "A little practice, every day",
        body: "A fresh set of questions from your exams each day. Read each one in Assamese or English, and switch with one tap. Keep your streak going.",
        alt: "A practice question in Assamese with four options",
      },
      {
        screen: "quizzes",
        title: "Play live with your friends",
        body: "Host a live quiz, share the code and answer the same questions together. Challenge a friend, make a group and climb the leaderboard.",
        alt: "The quizzes screen with the live quiz, challenges and groups",
      },
    ],
    more: [
      {
        icon: "scroll",
        title: "Previous papers",
        body: "Read the real questions from past years, then practise them.",
      },
      {
        icon: "stopwatch",
        title: "Mock tests",
        body: "Full timed tests in the real exam pattern, with ranks.",
      },
      {
        icon: "books",
        title: "Study by topic",
        body: "Pick a subject or one topic and work through it.",
      },
      { icon: "notebook", title: "Notes", body: "Short notes to read and revise." },
      {
        icon: "light-bulb",
        title: "Revision",
        body: "Your wrong answers come back first, so you fix them.",
      },
      {
        icon: "chart-increasing",
        title: "Progress",
        body: "See your accuracy, weak topics and how ready you are.",
      },
    ],
  },
  fitness: {
    title: "Train for the physical test too",
    body: "Police and forest posts also need you to pass a physical test. Prepare for it in the same app. All fitness features are free.",
    points: [
      "Measure runs, walks and rides with GPS",
      "Log long jump, high jump, pull-ups and more",
      "Workouts keep your daily streak going",
    ],
    alt: "The fitness screen with the run button and exercise log",
  },
  why: {
    as: "প্ৰতিদিনৰ সৰু খোজেই ডাঙৰ সফলতা আনে।",
    quote: "Small steps every day lead to big results.",
    body: "Jagoron means awakening. We made it for students in every town and village of Assam who study after work, after chores, whenever they find an hour. Give it a little time each day. We'll keep the next question ready.",
    alt: "Two Assamese students studying while two others train on a running track",
  },
  plans: {
    title: "Start free. Go Pro if you need more.",
    body: "Pro is one payment for all your exams. It never renews by itself.",
    feature: "What you get",
    free: "Basic, free",
    pro: "Pro",
    price: "₹149",
    yes: "Yes",
    no: "No",
    rows: [
      { name: "Previous papers", free: true, pro: true },
      { name: "Fitness", free: true, pro: true },
      { name: "Practice questions a day", free: "15", pro: "Unlimited" },
      { name: "Study topics", free: "1 per subject", pro: "All" },
      { name: "Notes", free: "1 subject", pro: "All" },
      { name: "Quizzes", free: "7 a week", pro: "Unlimited" },
      { name: "Mock tests", free: false, pro: true },
      { name: "Progress analysis", free: false, pro: true },
      { name: "No ads", free: false, pro: true },
    ],
    note: "In Basic, ads never appear while you answer questions.",
  },
  faq: {
    title: "Questions students ask",
    items: [
      {
        q: "Can I use the app in Assamese?",
        a: "Yes. You can use the app and read questions in Assamese or English, and change the language at any time.",
      },
      {
        q: "Do I have to pay?",
        a: "No. Basic is free, with 15 practice questions a day, all previous papers and all fitness features.",
      },
      {
        q: "How long does Pro last?",
        a: "Until 15 days after the last exam you are preparing for, or 12 months if no date is announced yet. If an exam is postponed, Pro is extended automatically, up to 18 months in total.",
      },
      {
        q: "Can I prepare for more than one exam?",
        a: "Yes. Choose all the exams you want, and daily practice mixes questions from all of them.",
      },
      {
        q: "Is Jagoron a government app?",
        a: "No. Jagoron is an independent app. For notices, dates and applications, always check the official websites, such as slprbassam.in for police and forest posts.",
      },
    ],
  },
  download: {
    title: "Your preparation starts today",
    soon: "The app is almost ready. It will be on Google Play soon.",
    live: "Download the app and answer your first question in a minute.",
  },
  footer: {
    legal: [
      { id: "privacy", label: "Privacy" },
      { id: "terms", label: "Terms" },
      { id: "refund", label: "Refunds" },
      { id: "faq", label: "Help" },
      { id: "contact", label: "Contact" },
    ],
    disclaimer:
      "Jagoron is not affiliated with the Government of Assam, SLRC, SLPRB or any other government body.",
  },
};
