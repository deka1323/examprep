import { z } from "zod";

import { readBody } from "../admin/http.ts";
import type { StudentApp, StudentDeps } from "./context.ts";

const profilePatch = z
  .object({
    displayName: z.string().trim().min(1).max(40).optional(),
    educationLevel: z
      .enum(["CLASS_8", "HSLC", "HS", "GRADUATE", "POST_GRADUATE"])
      .nullable()
      .optional(),
    appLanguage: z.enum(["AS", "EN"]).optional(),
    questionLanguage: z.enum(["AS", "EN"]).optional(),
    showBilingual: z.boolean().optional(),
    readingFontScale: z.number().min(0.8).max(2).optional(),
    readingTheme: z.enum(["SYSTEM", "LIGHT", "DARK", "SEPIA"]).optional(),
    dailyGoalQuestions: z.number().int().min(5).max(500).optional(),
    /** The most specific place chosen (village, panchayat, block or district); null clears it. */
    locationId: z.uuid().nullable().optional(),
    leaderboardVisibility: z.enum(["PUBLIC", "GROUPS_ONLY", "HIDDEN"]).optional(),
  })
  .strict();

const firstName = (name: string) => name.trim().split(/\s+/)[0]?.slice(0, 40) || null;

/** The student's account, preferences and target exams (onboarding writes these). */
export function registerProfile(app: StudentApp, { db }: StudentDeps) {
  app.get("/me", async (c) => {
    const { id, isAnonymous } = c.get("student");
    const [user, profile, targets, stats] = await Promise.all([
      db.user.findUniqueOrThrow({
        where: { id },
        select: { phoneNumber: true, phoneNumberVerified: true, email: true, name: true },
      }),
      db.studentProfile.findUnique({ where: { userId: id } }),
      db.userTargetExam.findMany({
        where: { userId: id },
        orderBy: [{ isPrimary: "desc" }, { addedAt: "asc" }],
        select: { examPaperId: true, isPrimary: true },
      }),
      db.userStats.findUnique({ where: { userId: id } }),
    ]);
    return c.json({
      id,
      isAnonymous,
      phoneNumber: user.phoneNumber,
      phoneNumberVerified: user.phoneNumberVerified,
      // Placeholder addresses (phone-only and guest accounts) aren't shown.
      email: user.email.endsWith(".invalid") ? null : user.email,
      // The first name from Google, offered when they choose the name others see.
      suggestedName: isAnonymous || user.name === "Aspirant" ? null : firstName(user.name),
      profile: profile ? { ...profile, readingFontScale: Number(profile.readingFontScale) } : null,
      targets,
      stats: stats
        ? {
            currentStreak: stats.currentStreak,
            longestStreak: stats.longestStreak,
            streakFreezes: stats.streakFreezes,
            totalAnswered: stats.totalAnswered,
            totalCorrect: stats.totalCorrect,
            xp: Number(stats.xp),
          }
        : null,
    });
  });

  app.put("/me/profile", async (c) => {
    const body = await readBody(c, profilePatch);
    if (!body.ok) return body.response;
    const { locationId, ...fields } = body.data;
    // District and block are stored alongside the chosen place so local leaderboards need no
    // tree walk; they come from the place's path in the location tree.
    let place:
      { locationId: string | null; districtId: string | null; blockId: string | null } | undefined;
    if (locationId !== undefined) {
      place = { locationId: null, districtId: null, blockId: null };
      if (locationId) {
        const location = await db.location.findFirst({ where: { id: locationId, isActive: true } });
        if (!location || location.level === "STATE") {
          return c.json(
            { error: "VALIDATION", issues: [{ path: "locationId", message: "unknown place" }] },
            400,
          );
        }
        // Walk up the tree (at most state → district → block → panchayat → village).
        const all: Array<{ id: string; level: string }> = [];
        let current: { id: string; level: string; parentId: string | null } | null = location;
        while (current && all.length < 6) {
          all.push(current);
          current = current.parentId
            ? await db.location.findUnique({
                where: { id: current.parentId },
                select: { id: true, level: true, parentId: true },
              })
            : null;
        }
        place = {
          locationId: location.id,
          districtId: all.find((l) => l.level === "DISTRICT")?.id ?? null,
          blockId: all.find((l) => l.level === "BLOCK")?.id ?? null,
        };
      }
    }
    const { id } = c.get("student");
    const profile = await db.studentProfile.upsert({
      where: { userId: id },
      create: { userId: id, displayName: fields.displayName ?? "Aspirant", ...fields, ...place },
      update: { ...fields, ...place },
    });
    return c.json({ ...profile, readingFontScale: Number(profile.readingFontScale) });
  });

  app.put("/me/target-exams", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          papers: z
            .array(z.object({ examPaperId: z.uuid(), isPrimary: z.boolean() }).strict())
            .min(1)
            .max(5),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const { papers } = body.data;
    if (papers.filter((p) => p.isPrimary).length !== 1) {
      return c.json(
        {
          error: "VALIDATION",
          issues: [{ path: "papers", message: "choose exactly one main exam" }],
        },
        400,
      );
    }
    if (new Set(papers.map((p) => p.examPaperId)).size !== papers.length) {
      return c.json(
        { error: "VALIDATION", issues: [{ path: "papers", message: "a paper is listed twice" }] },
        400,
      );
    }
    const known = await db.examPaper.count({
      where: {
        id: { in: papers.map((p) => p.examPaperId) },
        isActive: true,
        exam: { isActive: true },
      },
    });
    if (known !== papers.length) {
      return c.json(
        {
          error: "VALIDATION",
          issues: [{ path: "papers", message: "unknown or unavailable paper" }],
        },
        400,
      );
    }
    const { id } = c.get("student");
    await db.$transaction([
      db.userTargetExam.deleteMany({ where: { userId: id } }),
      db.userTargetExam.createMany({
        data: papers.map((p) => ({
          userId: id,
          examPaperId: p.examPaperId,
          isPrimary: p.isPrimary,
        })),
      }),
    ]);
    return c.json({ ok: true });
  });

  /** Districts (no parent), then the places under the one chosen, for onboarding. */
  app.get("/locations", async (c) => {
    const parentId = c.req.query("parentId");
    if (parentId !== undefined && !z.uuid().safeParse(parentId).success) {
      return c.json({ error: "VALIDATION" }, 400);
    }
    const locations = await db.location.findMany({
      where: parentId ? { parentId, isActive: true } : { level: "DISTRICT", isActive: true },
      orderBy: { nameEn: "asc" },
      select: { id: true, level: true, nameEn: true, nameAs: true },
    });
    return c.json(locations);
  });
}
