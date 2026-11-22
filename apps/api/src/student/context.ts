import type { Database } from "@examprep/db";
import type { Hono } from "hono";

export type Student = { id: string; isAnonymous: boolean };
export type StudentEnv = { Variables: { student: Student } };
export type StudentApp = Hono<StudentEnv>;
export interface StudentDeps {
  db: Database;
}
