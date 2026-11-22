import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/**
 * Rebuilds the integration-test database from the migrations, exactly as production applies
 * them. Refuses to touch any database whose name does not end in "_test".
 */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://app:app@localhost:5462/examprep_test";
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith("_test")) {
    throw new Error(`Refusing to reset "${name}": integration tests only run on a *_test database`);
  }
  process.env.TEST_DATABASE_URL = url;

  const cwd = fileURLToPath(new URL("../../../packages/db", import.meta.url));
  const env = { ...process.env, DATABASE_URL: url };
  execFileSync("pnpm", ["exec", "prisma", "db", "execute", "--stdin"], {
    cwd,
    env,
    input: "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;",
    stdio: ["pipe", "inherit", "inherit"],
  });
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], { cwd, env, stdio: "inherit" });
}
