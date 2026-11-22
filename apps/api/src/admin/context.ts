import type { Database } from "@examprep/db";
import type { Hono } from "hono";

export type Staff = { id: string; email: string; role: string | null };
export type AdminEnv = { Variables: { staff: Staff } };
export type AdminApp = Hono<AdminEnv>;
export interface AdminDeps {
  db: Database;
}
