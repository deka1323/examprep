import { OPERATOR, type LegalSection } from "./legal.ts";

/**
 * The agreement a creator accepts when they finish onboarding in the creator portal. Accepting
 * records this version, the time, their IP address and the full name they typed as signature.
 *
 * BEFORE RELEASE: fill in OPERATOR (legal.ts) and have a lawyer read this. Changing the terms
 * means a new CREATOR_TERMS_VERSION; creators who accepted an older version keep it until they
 * accept the new one.
 */

export const CREATOR_TERMS_VERSION = "2026-12-10";

export interface CreatorTerms {
  version: string;
  title: string;
  sections: LegalSection[];
}

const o = OPERATOR;

export const CREATOR_TERMS: CreatorTerms = {
  version: CREATOR_TERMS_VERSION,
  title: "Creator Partner Terms",
  sections: [
    {
      body: [
        `These terms are an agreement between you (the "Creator") and ${o.name}, an individual based in ${o.city}, who runs the ${o.app} app ("we", "us"). They apply when you promote ${o.app} with your own referral code and link. By ticking "I agree" and typing your name, you accept them.`,
      ],
    },
    {
      heading: "1. Your code and link",
      body: [
        "We give you a personal referral code and a link that carries it. Students who install the app through your link, or type your code, are credited to you. Your code may also lower the price of Pro for them, as shown in the creator portal.",
        "Your code and link are for you to share publicly with your audience (videos, descriptions, posts, groups). Don't sell them, hand them to someone else to use as their own, or put them on coupon or deal websites.",
        "We may change the discount your code gives, or stop it, with notice in the creator portal. Students who were already credited to you stay credited.",
      ],
    },
    {
      heading: "2. Who is credited to you",
      body: [
        "A student is credited to you when they:",
        "• install the app through your link;",
        "• type your code; or",
        "• choose you when the app asks where they heard about it.",
        "If we can see that a student tapped your link shortly before installing but the app store did not pass your code on, we may also credit them to you.",
        "Each student can be credited to one creator only. A link or a typed code counts above a student's own answer, and the first link or code is final, unless we correct a mistake.",
        "We decide credit from our records. If you think a student was credited wrongly, write to us within 30 days and we will look into it; our decision after checking is final.",
      ],
    },
    {
      heading: "3. What you earn",
      body: [
        "You earn a fixed amount for each qualified signup and for each student's first Pro purchase, at the rates shown in the creator portal on the day it happens. We may change the rates for the future with at least 7 days' notice in the portal; amounts already earned don't change.",
        "• A signup qualifies when a real person creates an account with a mobile number and uses the app within the qualifying period shown in the portal.",
        "• A Pro purchase counts once the refund hold period shown in the portal has passed without a refund.",
        "• Students credited only by their own answer, or by a link tap we matched, earn what the portal says for that kind of credit (it may be less, or nothing).",
        "Your own accounts, accounts of people in your household, and accounts made in bulk or for payment never earn anything.",
      ],
    },
    {
      heading: "4. Payment",
      body: [
        "We pay once a month, by bank transfer or UPI to the account you gave us, for everything that has become payable. If the amount is below the minimum payout shown in the portal, it is carried to the next month.",
        "You can see every earning, its status, and every payment with its reference number in the creator portal.",
        "If a Pro purchase we already paid you for is refunded later, that amount is taken off your next payment.",
        "If you change your bank account, payments go to the new account only after we approve the change. Keep your details correct: we are not responsible for payments made to the account you gave us.",
        "You are responsible for your own income tax and any GST on what you earn. If the law requires us to deduct tax (TDS) from your payments, we will deduct it and give you the details. Giving us your PAN helps avoid deduction at a higher rate.",
      ],
    },
    {
      heading: "5. Fair promotion",
      body: [
        "Promote the app honestly. In particular:",
        '• say clearly that you are paid for promoting it (for example "paid partnership" or "#ad"), as the Advertising Standards Council of India and the Consumer Protection Act require;',
        "• never promise selection, marks, jobs or results, and never claim the app is connected with any recruitment board, commission or government department;",
        "• don't share copied exam papers, leaked material or anything you don't have the right to share;",
        "• don't use spam, fake accounts, bots, paid installs, misleading ads, or ads that bid on our app's name;",
        "• don't post your code on our app's Play Store page reviews or impersonate us.",
      ],
    },
    {
      heading: "6. Fraud",
      body: [
        "If we find signups or purchases that are fake, self-made, bought, or made to collect earnings, we will not pay for them, we may take back amounts already paid for them, and we may end this agreement at once.",
      ],
    },
    {
      heading: "7. Students' privacy",
      body: [
        "The creator portal shows you the students credited to you in a limited form (initials, district, date, plan). Use it only to see how your promotion is doing. Don't try to identify or contact these students through the portal's information.",
        "We keep your own details (including bank details, stored encrypted) only to run this program and make payments, and as tax and accounting law requires. You can ask us to correct them at any time.",
      ],
    },
    {
      heading: "8. Our name and your content",
      body: [
        `You may use the ${o.app} name, logo and screenshots of the app only to promote it under these terms. We may share your public videos or posts that mention ${o.app}, with credit to you. You keep the rights to your own content.`,
      ],
    },
    {
      heading: "9. Ending the agreement",
      body: [
        "Either of us can end this agreement at any time by writing to the other (you can also write from the creator portal's email address). When it ends, your code stops giving discounts and crediting new students. We pay what had become payable before the end, except amounts linked to fraud or a breach of these terms.",
      ],
    },
    {
      heading: "10. Relationship",
      body: [
        "You are an independent creator, not our employee, agent or partner. Nothing here gives you the right to act or speak for us. We don't guarantee any number of students or any amount of earnings.",
      ],
    },
    {
      heading: "11. Liability",
      body: [
        "To the extent the law allows, our total liability to you under these terms is limited to the amounts payable to you for the last three months. Neither of us is liable for indirect losses.",
      ],
    },
    {
      heading: "12. Changes and law",
      body: [
        "We may update these terms. We'll show the new version in the creator portal; it applies once you accept it, and until then the version you accepted continues, except that we may stop new earnings if you don't accept within 30 days.",
        `These terms are governed by the laws of India. Courts at ${o.city} have jurisdiction.`,
        `Questions: ${o.email}.`,
      ],
    },
  ],
};
