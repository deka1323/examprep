# examprep (working name)

Exam preparation platform for Assam's lower-grade government recruitment exams (ADRE Grade III/IV, Assam Police, Forest and more), in Assamese and English.

- **Plan:** [docs/PLAN.md](docs/PLAN.md): product, UI/UX, architecture, tech stack, hosting, infrastructure roadmap, build phases
- **Database:** [docs/SCHEMA.md](docs/SCHEMA.md)
- **Deploying:** [deploy/README.md](deploy/README.md)

## Layout

```
apps/api/            Hono API (staff auth, student phone OTP, /v1), bundled to one file for production
packages/db/         Prisma 7 schema (multi-file), migrations, database client
packages/shared/     Shared helpers (environment validation, …)
packages/ui-tokens/  Design tokens (colours, type, spacing, motion) with WCAG contrast tests
deploy/              Production compose file, deploy/backup scripts, Nginx templates, server setup
docs/                Plan and schema design
```

Coming next: `apps/admin`, `apps/web`, `apps/mobile`, `apps/realtime`, `apps/workers`, and the Python content engine in `pipeline/`.

## Development

Requires Node 24+, pnpm 11 and Docker.

```bash
pnpm install
pnpm services:up                              # Postgres 17 + pgvector (5462), Redis (6399)
cp packages/db/.env.example packages/db/.env
cp apps/api/.env.example apps/api/.env
pnpm db:deploy                                # apply migrations
pnpm db:seed                                  # first staff owner (SEED_ADMIN_* in apps/api/.env)
pnpm dev                                      # API on http://localhost:4000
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
