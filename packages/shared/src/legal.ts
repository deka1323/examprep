/**
 * The legal pages, written once and shown in two places: the app (Me → About & legal, the plans
 * page, sign-in) and public web pages served by the API at /legal/<id> (Google Play Console
 * needs a privacy policy URL).
 *
 * BEFORE RELEASE: have the texts read by a lawyer. They are drafted for an individual (sole proprietor) in India
 * selling a one-time Pro pass through Google Play, not registered for GST.
 */

export const OPERATOR = {
  /** Your full legal name, as on your PAN. */
  name: "Chiman Deka",
  /**
   * Town or city and state, for the courts too. The full postal address is kept off these pages on
   * purpose and given on request; Google Play shows it on the store page itself.
   */
  city: "Guwahati, Assam",
  /** The support and grievance email. */
  email: "infoexampreponlione@gmail.com",
  /** The app's name as shown on Google Play. */
  app: "Jagoron",
} as const;

export const LEGAL_UPDATED = "2026-12-31";

export type LegalId =
  "terms" | "privacy" | "refund" | "cancellation" | "faq" | "ads" | "delete-account" | "contact";

export interface LegalSection {
  heading?: string;
  /** Paragraphs; a paragraph starting with "• " is shown as a bullet. */
  body: string[];
}

export interface LegalDoc {
  id: LegalId;
  title: string;
  summary: string;
  sections: LegalSection[];
}

const o = OPERATOR;

const terms: LegalDoc = {
  id: "terms",
  title: "Terms of Use",
  summary: "The rules for using the app, Basic and Pro.",
  sections: [
    {
      body: [
        `${o.app} ("the app") is run by ${o.name}, an individual based in ${o.city} ("we", "us"). By using the app you agree to these terms. If you don't agree, please don't use the app.`,
      ],
    },
    {
      heading: "1. What the app is",
      body: [
        "The app helps you prepare for government recruitment exams in Assam: daily practice, study by topic, notes, previous-year papers, mock tests, quizzes with friends and fitness tracking for physical tests.",
        "We are not connected with any recruitment board, commission or government department. Exam dates, patterns and syllabi in the app are taken from public notices and may change; always check the official notification.",
      ],
    },
    {
      heading: "2. Your account",
      body: [
        "You can start without an account. To buy Pro or keep your progress on a new phone you sign in with Google, or with your email and mobile number (a one-time code is sent to your email).",
        "Keep your phone and account to yourself. One account is for one person; please don't share, sell or transfer it.",
        "The app is for exam candidates aged 13 and above. If you are under 18, use it only with the consent of a parent or guardian.",
      ],
    },
    {
      heading: "3. Basic and Pro",
      body: [
        "Basic is free. It includes 15 daily-practice questions a day, all previous-year papers, all fitness features, notes for one subject, one Study topic per subject (both can be changed once every 30 days), and up to 7 quizzes a week (creating at most 1 a day and 3 a week). Basic shows ads (see the Ads page). Mock tests and progress analysis are not included.",
        "Pro is a one-time payment that unlocks everything, for all the exams you prepare for, with no ads, until your exams are over.",
        "We may change what Basic includes. Anything you have already paid for in Pro will not be reduced during your Pro period.",
      ],
    },
    {
      heading: "4. How long Pro lasts",
      body: [
        "• Pro lasts until 15 days after the last exam date among the exams you have chosen in the app when you buy it.",
        "• If no exam date has been announced yet, Pro lasts 12 months from purchase.",
        "• If an exam is postponed, Pro is extended automatically to 15 days after the new date, up to 18 months from purchase in total.",
        "• Pro always lasts at least 30 days.",
        "The end date is shown on the Plans page before you pay and in the app afterwards.",
      ],
    },
    {
      heading: "5. Payment",
      body: [
        "Pro is bought through Google Play, which handles the payment. We never see or store your card, UPI or bank details.",
        "The price shown on Google Play is the price you pay. We are not registered for GST, so no GST is charged by us and the Google Play receipt is not a tax invoice.",
        "Refunds and cancellation are explained in the Refund Policy and the Cancellation Policy, which are part of these terms.",
      ],
    },
    {
      heading: "6. Content",
      body: [
        "Questions, explanations and notes are prepared and checked with care, but mistakes can happen. If you find one, please report it from the question (the flag button) and we will fix it.",
        "The content is for your personal preparation. Please don't copy, publish, sell or share it outside the app, or use automated tools to download it.",
      ],
    },
    {
      heading: "7. Fair use",
      body: [
        "• Don't cheat in quizzes, mock tests or leaderboards, or try to get Pro features without paying.",
        "• Don't post anything abusive, misleading or unlawful in names or anything others can see.",
        "• Don't try to break, overload or reverse-engineer the app or its servers.",
        "We may suspend or close an account that breaks these rules. If we close a Pro account for breaking them, no refund is due.",
      ],
    },
    {
      heading: "8. Fitness",
      body: [
        "Running, walking and other fitness features are for practice only and are not medical advice. Check with a doctor before starting hard training, stop if you feel unwell, and stay safe on roads. While you track a run, walk or ride, the app uses your location to measure it, including when the screen is off or the app is in the background.",
      ],
    },
    {
      heading: "9. Availability and liability",
      body: [
        "We work to keep the app running and correct, but we can't promise it will always be available or free of errors.",
        "To the extent the law allows, we are not responsible for indirect losses, and our total responsibility to you is limited to the amount you paid us for Pro in the 12 months before the claim. Nothing in these terms limits rights you have under the Consumer Protection Act, 2019.",
      ],
    },
    {
      heading: "10. Changes, law and disputes",
      body: [
        "We may update these terms; the date above will change and important changes will be shown in the app. Continuing to use the app means you accept the updated terms.",
        `These terms are governed by the laws of India. Courts in ${o.city} have jurisdiction, without affecting your right to approach a consumer commission.`,
      ],
    },
    {
      heading: "11. Contact and grievances",
      body: [
        `Grievance Officer: ${o.name}, ${o.city}. Email: ${o.email}. Our full postal address is available on request by email. We acknowledge complaints within 24 hours and resolve them within 15 days.`,
      ],
    },
  ],
};

const privacy: LegalDoc = {
  id: "privacy",
  title: "Privacy Policy",
  summary: "What we collect, why, and your rights.",
  sections: [
    {
      body: [
        `This policy explains how ${o.name} ("we"), who runs ${o.app}, handles your personal data, under India's Digital Personal Data Protection Act, 2023 and the IT Act, 2000. We collect only what the app needs and we never sell your data.`,
      ],
    },
    {
      heading: "What we collect",
      body: [
        "• Account: your email and mobile number (when you sign in; the number is optional with Google), the name you choose, your district, and the exams you prepare for. If you sign in with Google, Google also gives us your name, email and profile picture link.",
        "• Study: the questions you answer, your answers and time taken, bookmarks, quizzes, mock test results and streaks.",
        "• Fitness: the activities and exercises you record, and Men, Women or Other if you choose it, to compare you with the right physical test standard. While you track a run, walk or ride, the app uses your location to measure distance and pace, including when the screen is off or the app is in the background. It stops when you end the activity, and location is not used for anything else.",
        "• Purchases: Google Play tells us your order number, product, price and status. We never receive your card, UPI or bank details.",
        "• Device: app version and device model, to keep the app working, and a scrambled form of your phone's Android ID, which can't be turned back into the ID, to stop misuse of the free days.",
        "• How you found us: the link or code that brought you to the app, and your answer if we ask where you heard about it.",
        "• Ads (Basic only): Google AdMob uses your device's advertising ID to show ads, limit repeats and measure them, not to personalise them. It also receives your IP address, which gives an approximate location, and ad performance and crash information. See the Ads page.",
      ],
    },
    {
      heading: "Why we use it",
      body: [
        "To run the app and your account, pick questions for you, show your progress and leaderboards, give Pro to those who paid, prevent fraud and misuse, answer your questions, and improve the app. The legal basis is your consent, which you give by signing in and using the app, and our legitimate need to provide the service you asked for.",
      ],
    },
    {
      heading: "Who we share it with",
      body: [
        "• Google (sign-in, Play billing and AdMob ads).",
        "• Our hosting and email providers, only to run the app and send sign-in codes and account emails.",
        "• Other students see only your chosen name, district and quiz or leaderboard scores.",
        "• Authorities, when the law requires it.",
        "These providers may process data outside India under their own safeguards.",
      ],
    },
    {
      heading: "How long we keep it",
      body: [
        `We keep your data while your account is active. You can delete your account yourself in the app: Me → Settings → Delete account. Your account and personal data are deleted at once; copies in our backups, which only we can access, are gone within 30 days. Purchase records are kept for up to 8 years because the law requires it, without your name, email or number. If you can't open the app, email ${o.email} from the address on your account and we delete it within 30 days.`,
      ],
    },
    {
      heading: "Your rights",
      body: [
        "You can ask to see, correct or delete your data, withdraw consent, and nominate someone to act for you. Most of this you can do in the app; for the rest, email us. You may also complain to the Data Protection Board of India.",
      ],
    },
    {
      heading: "Children",
      body: [
        "The app is for exam candidates aged 13 and above. If you are under 18, use it only with the consent of a parent or guardian. We don't show personalised ads.",
      ],
    },
    {
      heading: "Security",
      body: [
        "Data is encrypted in transit, access is limited to the people who run the app, and every staff action on payments is logged. No system is perfectly secure; if we learn of a breach that affects you, we will tell you and the authorities as the law requires.",
      ],
    },
    {
      heading: "Contact",
      body: [
        `Grievance Officer: ${o.name}, ${o.city}. Email: ${o.email}. Our full postal address is available on request by email.`,
        "We may update this policy; the date above will change.",
      ],
    },
  ],
};

const refund: LegalDoc = {
  id: "refund",
  title: "Refund Policy",
  summary: "No refunds after payment, except for duplicate or failed payments.",
  sections: [
    {
      body: [
        "Pro is a one-time payment for digital content that you can use as soon as you pay. For that reason payments are not refunded once made, including if you stop using the app, change your exam plans or pass your exam early.",
      ],
    },
    {
      heading: "When we do refund",
      body: [
        "• You were charged twice for Pro (a duplicate payment): we refund the extra payment.",
        "• You paid but Pro did not start on your account, and we could not fix it within 7 days of your report.",
        "• A technical failure on our side stopped you from using Pro and we could not fix it.",
        "• We stop offering the app while your Pro is still running: we refund the unused part.",
      ],
    },
    {
      heading: "How to ask",
      body: [
        `Email ${o.email} within 30 days of the payment, with the email or mobile number on your account and the Google Play order number (it starts with GPA., and is in your Google Play receipt email). First try "Restore purchases" on the Plans page: it fixes most activation problems.`,
        "Approved refunds are made through Google Play to the way you paid, usually within 5–10 working days. Pro ends on the refunded purchase.",
      ],
    },
    {
      heading: "Google Play",
      body: [
        "Google may also refund a purchase under its own policies (for example, a request made on Google Play shortly after buying). If Google refunds a payment, Pro bought with it ends. For a purchase you did not make, contact Google Play support.",
      ],
    },
  ],
};

const cancellation: LegalDoc = {
  id: "cancellation",
  title: "Cancellation Policy",
  summary: "Pro is a one-time pass: nothing renews, nothing to cancel.",
  sections: [
    {
      body: [
        "Pro is a one-time pass, not a subscription. You pay once, it never renews, and you will never be charged again unless you buy again. There is nothing to cancel.",
        "Pro stays active until its end date (shown on the Plans page). You can stop using the app at any time.",
      ],
    },
    {
      heading: "If you delete your account",
      body: [
        "Deleting your account (Me → Settings → Delete account) ends Pro at once and it can't be restored. Under the Refund Policy, no refund is due for unused time.",
      ],
    },
    {
      heading: "If we suspend an account",
      body: [
        "We may suspend or close an account that breaks the Terms of Use (for example cheating or sharing the account). We will tell you why, and you can reply to the grievance email.",
      ],
    },
  ],
};

const faq: LegalDoc = {
  id: "faq",
  title: "Questions and answers",
  summary: "Plans, payment, refunds and your account.",
  sections: [
    {
      heading: "What is free in Basic?",
      body: [
        "15 daily-practice questions a day across your exams, all previous-year papers, all fitness features, notes for one subject, one Study topic per subject, and up to 7 quizzes a week. Basic shows a few ads, never while you answer questions.",
      ],
    },
    {
      heading: "What does Pro add?",
      body: [
        "Unlimited daily practice, every Study topic, notes for every subject, mock tests, progress analysis, unlimited quizzes and no ads, for all your exams.",
      ],
    },
    {
      heading: "How long does Pro last?",
      body: [
        "Until 15 days after the last exam you are preparing for. If no date is announced yet, 12 months. If an exam is postponed, Pro is extended automatically (up to 18 months in total). The exact date is shown before you pay.",
      ],
    },
    {
      heading: "Will I be charged again?",
      body: ["No. Pro is a one-time payment. It never renews automatically."],
    },
    {
      heading: "How do I pay?",
      body: [
        "Through Google Play, with UPI, card, net banking, Google Play balance or gift cards. You need to sign in first, so Pro stays with you on a new phone.",
      ],
    },
    {
      heading: "I paid but I don't have Pro.",
      body: [
        "Open Plans and tap Restore purchases. If it still doesn't work, email us with your Google Play order number (starts with GPA.). If we can't fix it within 7 days, we refund you.",
      ],
    },
    {
      heading: "Can I get a refund?",
      body: [
        "Payments are not refunded once made, except if you were charged twice, or Pro never started and we couldn't fix it. See the Refund Policy.",
      ],
    },
    {
      heading: "Can I change my free topic or notes subject?",
      body: [
        "Yes, once every 30 days. The old one locks and the new one opens. Your answers are kept.",
      ],
    },
    {
      heading: "What counts towards the 7 quizzes a week?",
      body: [
        "Live quizzes and challenges you create or join with friends. Public events run by the app don't count. The week starts on Monday.",
      ],
    },
    {
      heading: "Can I get more questions on Basic today?",
      body: [
        "Yes: when today's questions run out you can choose to watch a short ad for 5 more, twice a day.",
      ],
    },
    {
      heading: "Does Pro work on a new phone?",
      body: [
        "Yes. Sign in with the same email. If you changed your Google account too, use Restore purchases with the Google account you paid with.",
      ],
    },
    {
      heading: "How do I delete my account?",
      body: [
        `In the app: Me → Settings → Delete account, then type DELETE to confirm. Your account and data are deleted at once and can't be restored. Deleting the account also ends Pro, without a refund. If you can't open the app, email ${o.email} from the address on your account.`,
      ],
    },
  ],
};

const ads: LegalDoc = {
  id: "ads",
  title: "Ads",
  summary: "Where Basic shows ads, and what we never do.",
  sections: [
    {
      body: ["Basic is free because it shows a few ads, through Google AdMob. Pro has no ads."],
    },
    {
      heading: "Where ads appear",
      body: [
        "• A small banner on Home and at the end of some lists.",
        "• Sometimes a full-screen ad on the result screen after you finish a set, with sound off, not more than once every 10 minutes and 5 times a day.",
        "• After a long stretch of use (about 45 minutes), one longer ad as a short break.",
        "• A rewarded ad only when you choose to watch one for more questions.",
      ],
    },
    {
      heading: "Where ads never appear",
      body: [
        "While you answer a question, read notes, revise, take a mock test or play a live quiz.",
      ],
    },
    {
      heading: "What ads are allowed",
      body: [
        "We block gambling, betting, real-money games, fantasy sports, dating and adult ads, and allow only ads rated for a general audience.",
        "We ask Google for non-personalised ads only: they are not chosen from your interests or past activity. You can reset or delete your phone's advertising ID in Settings → Google → Ads.",
      ],
    },
  ],
};

const contact: LegalDoc = {
  id: "contact",
  title: "Contact us",
  summary: "Support, refunds and grievances.",
  sections: [
    {
      body: [
        `${o.app} is run by ${o.name}, ${o.city}. Our full postal address is available on request by email.`,
        `Email: ${o.email}. We reply within 2 working days.`,
        `Grievance Officer (IT Rules, 2021 and DPDP Act, 2023): ${o.name}, at the same email. Complaints are acknowledged within 24 hours and resolved within 15 days.`,
      ],
    },
  ],
};

/** Google Play needs this page: how to ask for deletion on the web, without the app installed. */
const deleteAccount: LegalDoc = {
  id: "delete-account",
  title: "Delete your account",
  summary: "How to delete your account and data, with or without the app.",
  sections: [
    {
      body: [
        `You can delete your ${o.app} account and the data in it at any time. It is free, and it can't be undone.`,
      ],
    },
    {
      heading: "In the app",
      body: [
        "• Open Me → Settings → Delete account.",
        "• Type DELETE and confirm.",
        "Your account and data are deleted at once. If you use the app without signing up, this is the only way, because we can't tell which guest is you.",
      ],
    },
    {
      heading: "Without the app",
      body: [
        `• Email ${o.email} from the email address on your ${o.app} account.`,
        `• Use the subject "Delete my ${o.app} account".`,
        "We may write back to check that the request is really yours. We delete the account within 30 days and tell you when it is done.",
      ],
    },
    {
      heading: "What is deleted",
      body: [
        "• Your name, email, mobile number, district and chosen exams.",
        "• Your answers, results, bookmarks, progress, streaks and leaderboard places.",
        "• Your runs and other fitness records, including their routes.",
        "• Your quizzes, challenges and groups.",
        "• Pro, if you have it. It ends at once, without a refund for unused time.",
      ],
    },
    {
      heading: "What is kept, and for how long",
      body: [
        "• Purchase records, for up to 8 years because the law requires it, without your name, email or number.",
        "• Copies in our backups, which only we can access, for up to 30 days.",
      ],
    },
  ],
};

export const LEGAL_DOCS: Record<LegalId, LegalDoc> = {
  terms,
  privacy,
  refund,
  cancellation,
  faq,
  ads,
  "delete-account": deleteAccount,
  contact,
};

export const LEGAL_ORDER: LegalId[] = [
  "faq",
  "terms",
  "privacy",
  "refund",
  "cancellation",
  "ads",
  "delete-account",
  "contact",
];

const escape = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
/** Escaped text with the support email as a link. */
const rich = (text: string) =>
  escape(text).replaceAll(
    OPERATOR.email,
    `<a href="mailto:${OPERATOR.email}">${OPERATOR.email}</a>`,
  );

/** A plain, readable web page for a document (for Play Console and links outside the app). */
export function legalHtml(doc: LegalDoc): string {
  const sections = doc.sections
    .map((s) => {
      const heading = s.heading ? `<h2>${escape(s.heading)}</h2>` : "";
      const parts: string[] = [];
      let bullets: string[] = [];
      const flush = () => {
        if (bullets.length) parts.push(`<ul>${bullets.join("")}</ul>`);
        bullets = [];
      };
      for (const p of s.body) {
        if (p.startsWith("• ")) bullets.push(`<li>${rich(p.slice(2))}</li>`);
        else {
          flush();
          parts.push(`<p>${rich(p)}</p>`);
        }
      }
      flush();
      return heading + parts.join("");
    })
    .join("");
  const links = LEGAL_ORDER.map(
    (id) => `<a href="/legal/${id}">${escape(LEGAL_DOCS[id].title)}</a>`,
  ).join(" · ");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(doc.title)} · ${escape(OPERATOR.app)}</title><style>body{font:16px/1.6 system-ui,-apple-system,sans-serif;max-width:720px;margin:0 auto;padding:24px;color:#1b1d24;background:#faf9f6}h1{font-size:28px;margin:0 0 4px}h2{font-size:19px;margin:28px 0 6px}.muted{color:#5f6472;font-size:14px}nav{margin-top:40px;font-size:14px;line-height:2}a{color:#3b45d1}@media(prefers-color-scheme:dark){body{background:#111318;color:#e9eaf0}.muted{color:#a2a6b4}a{color:#949eff}}</style></head><body><h1>${escape(doc.title)}</h1><p class="muted">${escape(OPERATOR.app)} · Last updated ${LEGAL_UPDATED}</p>${sections}<nav>${links}</nav></body></html>`;
}
