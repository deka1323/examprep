import { APIError } from "better-auth/api";
import { OPERATOR } from "@examprep/shared/legal";
import { createTransport } from "nodemailer";

import type { Env } from "./env.ts";
import type { Logger } from "./logger.ts";

/** Emails to students. */
export interface EmailSender {
  /** The one-time sign-in code. */
  sendCode(email: string, code: string): Promise<void>;
  /** Once, when the account is created. `name` is their first name, when Google gave one. */
  sendWelcome(email: string, name: string | null): Promise<void>;
}

/** Email sign-in switched off: every attempt fails clearly. */
export const disabledEmailSender: EmailSender = {
  async sendCode() {
    throw new APIError("SERVICE_UNAVAILABLE", { message: "Email sign-in is not available yet." });
  },
  async sendWelcome() {},
};

export function consoleEmailSender(logger: Logger): EmailSender {
  return {
    async sendCode(email, code) {
      // Development only (refused in production by env validation). Logged on purpose.
      logger.warn({ email }, `DEV EMAIL CODE for ${email}: ${code}`);
    },
    async sendWelcome(email, name) {
      logger.warn({ email }, `DEV WELCOME EMAIL for ${email}:\n${welcomeEmail(email, name).text}`);
    },
  };
}

/**
 * Through an SMTP server: Gmail for now (smtp.gmail.com:465 with an App Password; Gmail allows
 * about 500 messages a day from a normal account). Moving to a provider such as Amazon SES,
 * Brevo or Resend later only means new SMTP_* values.
 */
export function smtpEmailSender(env: Env, logger: Logger): EmailSender {
  const transport = createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: { user: env.SMTP_USER!, pass: env.SMTP_PASS! },
  });
  const from = env.MAIL_FROM ?? `Jagoron <${env.SMTP_USER}>`;
  return {
    async sendCode(email, code) {
      try {
        await transport.sendMail({
          from,
          to: email,
          subject: `${code} is your Jagoron code`,
          text:
            `Your Jagoron sign-in code is ${code}.\n\n` +
            `It works for 10 minutes. If you didn't ask for it, ignore this email: ` +
            `nobody can sign in without the code.\n`,
          html: codeHtml(code),
        });
      } catch (error) {
        logger.error({ err: error }, "mail: sign-in code not sent");
        throw new APIError("SERVICE_UNAVAILABLE", {
          message: "The code couldn't be sent. Try again in a minute.",
        });
      }
    },
    async sendWelcome(email, name) {
      await transport.sendMail({
        from,
        to: email,
        replyTo: OPERATOR.email,
        ...welcomeEmail(email, name),
      });
    },
  };
}

const SITE = "https://jagoronapp.in";
const escape = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** The email a student gets when their account is created. */
export function welcomeEmail(email: string, name: string | null) {
  const hello = name ? `Hello ${name},` : "Hello,";
  const intro = `Your ${OPERATOR.app} account is ready. Your progress is now saved to ${email}.`;
  const phone = "On a new phone, sign in with this same email and carry on where you stopped.";
  const start = "Start today:";
  const steps = [
    "Answer today's practice questions",
    "Read and practise previous papers",
    "Record a run for the physical test",
  ];
  const help = `Questions? Reply to this email.`;
  const notYou = "Didn't create this account? Delete it here:";
  const link = `${SITE}/legal/delete-account`;
  const note = `${OPERATOR.app} is an independent exam preparation app, not a government service.`;
  const text = [
    hello,
    intro,
    phone,
    `${start}\n${steps.map((s) => `- ${s}`).join("\n")}`,
    "প্ৰতিদিনৰ প্ৰস্তুতি, সপোনৰ চাকৰি",
    help,
    `Team ${OPERATOR.app}\n${SITE}`,
    `${notYou} ${link}\n${note}`,
  ].join("\n\n");
  const p = (body: string, style = "") =>
    `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;${style}">${body}</p>`;
  const small = "font-size:13px;color:#5f6472;margin-bottom:8px";
  const html = `<!DOCTYPE html><html lang="en"><body style="margin:0;padding:24px;background:#faf9f6;font-family:system-ui,-apple-system,sans-serif;color:#1b1d24">
<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e6e4df;border-radius:16px;padding:28px">
${p(OPERATOR.app, "font-size:20px;font-weight:700;color:#3b45d1")}
${p(escape(hello))}
${p(escape(intro))}
${p(phone)}
<p style="margin:0 0 6px;font-size:16px;font-weight:600">${start}</p>
<ul style="margin:0 0 20px;padding-left:22px;font-size:16px;line-height:1.7">${steps.map((s) => `<li>${escape(s)}</li>`).join("")}</ul>
${p("প্ৰতিদিনৰ প্ৰস্তুতি, সপোনৰ চাকৰি", "font-weight:600;color:#b80f2a")}
${p(help)}
${p(`Team ${OPERATOR.app}<br><a href="${SITE}" style="color:#3b45d1">jagoronapp.in</a>`)}
<hr style="border:0;border-top:1px solid #e6e4df;margin:20px 0 14px">
${p(`${escape(notYou)} <a href="${link}" style="color:#3b45d1">jagoronapp.in/legal/delete-account</a>`, small)}
${p(note, small)}
</div></body></html>`;
  return { subject: `Welcome to ${OPERATOR.app}: your account is ready`, text, html };
}

function codeHtml(code: string) {
  return `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#faf9f6;font-family:system-ui,-apple-system,sans-serif;color:#1b1d24">
<div style="max-width:420px;margin:0 auto;background:#fff;border:1px solid #e6e4df;border-radius:16px;padding:28px">
<p style="margin:0 0 6px;font-size:15px;color:#5f6472">Jagoron</p>
<p style="margin:0 0 18px;font-size:17px">Your sign-in code:</p>
<p style="margin:0 0 18px;font-size:34px;font-weight:700;letter-spacing:8px;color:#3b45d1">${code}</p>
<p style="margin:0;font-size:14px;color:#5f6472">It works for 10 minutes. If you didn't ask for it, ignore this email: nobody can sign in without the code.</p>
</div></body></html>`;
}

export function createEmailSender(env: Env, logger: Logger): EmailSender {
  if (env.EMAIL_DELIVERY === "smtp") return smtpEmailSender(env, logger);
  if (env.EMAIL_DELIVERY === "disabled") return disabledEmailSender;
  return consoleEmailSender(logger);
}
