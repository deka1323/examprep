import { APIError } from "better-auth/api";
import { createTransport } from "nodemailer";

import type { Env } from "./env.ts";
import type { Logger } from "./logger.ts";

/** Sends the one-time sign-in code to a student's email. */
export interface EmailSender {
  sendCode(email: string, code: string): Promise<void>;
}

/** Email sign-in switched off: every attempt fails clearly. */
export const disabledEmailSender: EmailSender = {
  async sendCode() {
    throw new APIError("SERVICE_UNAVAILABLE", { message: "Email sign-in is not available yet." });
  },
};

export function consoleEmailSender(logger: Logger): EmailSender {
  return {
    async sendCode(email, code) {
      // Development only (refused in production by env validation). Logged on purpose.
      logger.warn({ email }, `DEV EMAIL CODE for ${email}: ${code}`);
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
  const from = env.MAIL_FROM ?? `Examprep <${env.SMTP_USER}>`;
  return {
    async sendCode(email, code) {
      try {
        await transport.sendMail({
          from,
          to: email,
          subject: `${code} is your Examprep code`,
          text:
            `Your Examprep sign-in code is ${code}.\n\n` +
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
  };
}

function codeHtml(code: string) {
  return `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#faf9f6;font-family:system-ui,-apple-system,sans-serif;color:#1b1d24">
<div style="max-width:420px;margin:0 auto;background:#fff;border:1px solid #e6e4df;border-radius:16px;padding:28px">
<p style="margin:0 0 6px;font-size:15px;color:#5f6472">Examprep</p>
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
