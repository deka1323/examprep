import type { z } from "zod";

/** Values copied from .env.example that must never reach production. */
const PLACEHOLDERS = ["CHANGE_ME", "change-this-password"];

export class EnvironmentError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid environment:\n  - ${problems.join("\n  - ")}`);
    this.name = "EnvironmentError";
  }
}

/**
 * Validates the environment once at start-up, so a missing or placeholder value stops the
 * service with a clear message instead of failing on the first request that needs it.
 */
export function loadEnv<S extends z.ZodType>(
  schema: S,
  source: Record<string, string | undefined> = process.env,
): z.infer<S> {
  const problems: string[] = [];
  const result = schema.safeParse(source);
  if (!result.success) {
    for (const issue of result.error.issues) {
      problems.push(`${issue.path.join(".") || "(root)"}: ${issue.message}`);
    }
  }
  if (source.NODE_ENV === "production") {
    for (const [name, value] of Object.entries(source)) {
      if (value && PLACEHOLDERS.some((placeholder) => value.includes(placeholder))) {
        problems.push(`${name}: still has its example value`);
      }
    }
  }
  if (problems.length > 0 || !result.success) throw new EnvironmentError(problems);
  return result.data;
}
