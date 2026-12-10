import { Prisma, type Database } from "@examprep/db";
import { z } from "zod";

import { readBody } from "../admin/http.ts";
import { INDIAN_MOBILE, type Auth } from "../auth.ts";
import { forgetAccess } from "../billing/access.ts";
import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";
import type { StudentApp } from "./context.ts";

/**
 * The account itself: the mobile number given at sign-up, and deleting the account (Google Play
 * requires that a student can do it inside the app).
 */
export function registerAccount(
  app: StudentApp,
  deps: { db: Database; auth: Auth; redis: Redis; logger: Logger },
) {
  const { db, auth, redis, logger } = deps;

  /**
   * Saves the mobile number entered at sign-up. Codes go by email for now, so the number is
   * stored unverified; SMS verification comes with an SMS provider.
   */
  app.put("/me/phone", async (c) => {
    const student = c.get("student");
    if (student.isAnonymous) return c.json({ error: "SIGN_IN_REQUIRED" }, 403);
    const body = await readBody(
      c,
      z.object({ phoneNumber: z.string().regex(INDIAN_MOBILE, "+91 and 10 digits") }).strict(),
    );
    if (!body.ok) return body.response;
    const current = await db.user.findUniqueOrThrow({
      where: { id: student.id },
      select: { phoneNumber: true, phoneNumberVerified: true },
    });
    if (current.phoneNumber === body.data.phoneNumber) return c.json(current);
    // A verified number stays until it can be verified again by SMS.
    if (current.phoneNumberVerified) return c.json({ error: "PHONE_VERIFIED" }, 409);
    try {
      const saved = await db.user.update({
        where: { id: student.id },
        data: { phoneNumber: body.data.phoneNumber, phoneNumberVerified: false },
        select: { phoneNumber: true, phoneNumberVerified: true },
      });
      return c.json(saved);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        return c.json({ error: "PHONE_TAKEN" }, 409);
      throw error;
    }
  });

  /**
   * Deletes the account and everything about the student: profile, answers, progress, fitness,
   * quizzes, groups, sessions. Purchase records are kept, as the law requires, but no longer
   * point to anyone (and give no access). Can't be undone.
   */
  app.delete("/me", async (c) => {
    const student = c.get("student");
    const body = await readBody(c, z.object({ confirm: z.literal("DELETE") }).strict());
    if (!body.ok) return body.response;
    const context = await auth.$context;
    await context.internalAdapter.deleteUser(student.id);
    await forgetAccess(redis, student.id).catch(() => undefined);
    // No personal data in the log: only that an account went, for the deletion count.
    logger.info({ userId: student.id }, "account: deleted by the student");
    return c.body(null, 204);
  });
}
