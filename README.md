# examprep (working name)

Exam preparation platform for Assam's lower-grade government recruitment exams (ADRE Grade III/IV, Assam Police, Forest and more), in Assamese and English.

- **Plan:** [docs/PLAN.md](docs/PLAN.md): product, UI/UX, architecture, tech stack, hosting, infrastructure roadmap, build phases
- **Database:** [docs/SCHEMA.md](docs/SCHEMA.md)
- **Deploying:** [deploy/README.md](deploy/README.md)

## Layout

```
apps/api/            Hono API (staff auth, student phone OTP, /v1, staff /admin/v1), bundled for production
apps/admin/          Admin panel (Next.js): review queue, exams, topics, generation targets, engine runs
packages/db/         Prisma 7 schema (multi-file), migrations, database client
packages/shared/     Shared helpers and contracts (question-draft schema shared with the engine)
packages/ui-tokens/  Design tokens (colours, type, spacing, motion) with WCAG contrast tests
pipeline/            Content engine (Python): generates and verifies questions with Claude, writes drafts
deploy/              Production compose file, deploy/backup scripts, Nginx templates, server setup
docs/                Plan and schema design
```

Coming next: `apps/web`, `apps/mobile`, `apps/realtime`, `apps/workers`.

## Development

Requires Node 24+, pnpm 11 and Docker.

```bash
pnpm install
pnpm services:up                              # Postgres 17 + pgvector (5462), Redis (6399)
cp packages/db/.env.example packages/db/.env
cp apps/api/.env.example apps/api/.env
pnpm db:deploy                                # apply migrations
pnpm db:seed                                  # first staff owner (SEED_ADMIN_* in apps/api/.env)
pnpm db:seed:catalog                          # exams, papers, subjects, topic tree
pnpm db:seed:tier1                            # tier-1 exams: sources, cycles, syllabus drafts, papers to import
pnpm dev                                      # API :4000, admin :3000 (forwards to the API)
```

| Command                     | Does                                                                             |
| --------------------------- | -------------------------------------------------------------------------------- |
| `pnpm lint` / `pnpm format` | ESLint / Prettier                                                                |
| `pnpm typecheck`            | TypeScript across all packages                                                   |
| `pnpm test`                 | Unit tests                                                                       |
| `pnpm test:integration`     | Tests against real Postgres + Redis (uses the separate `examprep_test` database) |
| `pnpm db:migrate`           | Create a migration from schema changes (review it: see docs/SCHEMA.md)           |
| `pnpm db:drift`             | Fails if the schema has changes with no migration                                |
| `pnpm build`                | Production builds                                                                |

## Branches

Work goes on `dev` (deploys to qa automatically); `main` is production, deployed manually from the Deploy workflow. Same flow as Kalpana MIS.
