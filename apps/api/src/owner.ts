import type { Runtime } from "./main.ts";

export interface OwnerInput {
  email: string;
  password: string;
  name: string;
}

/** Creates a staff owner with an email + password login, unless the email already exists. */
export async function ensureOwner(
  { db, auth }: Pick<Runtime, "db" | "auth">,
  input: OwnerInput,
): Promise<"created" | "exists"> {
  const email = input.email.toLowerCase();
  const existing = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) return "exists";
  const context = await auth.$context;
  const hash = await context.password.hash(input.password);
  await db.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: { kind: "STAFF", name: input.name, email, emailVerified: true, role: "admin" },
    });
    await tx.account.create({
      data: { userId: user.id, accountId: user.id, providerId: "credential", password: hash },
    });
  });
  return "created";
}
