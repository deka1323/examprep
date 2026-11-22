# examprep (working name)

Exam preparation platform for Assam's lower-grade government recruitment exams (ADRE Grade III/IV, Assam Police, Forest and more), in Assamese and English.

- **Plan:** [docs/PLAN.md](docs/PLAN.md): product, UI/UX, architecture, tech stack, hosting, infrastructure roadmap, build phases
- **Database:** [docs/SCHEMA.md](docs/SCHEMA.md), with the schema itself in [packages/db/prisma/schema](packages/db/prisma/schema)

## Layout (so far)

```
packages/db/   Prisma 7 schema (multi-file), migrations, external-table SQL
docs/          Plan and schema design
```

Apps (`apps/mobile`, `apps/api`, `apps/realtime`, `apps/workers`, `apps/admin`, `apps/web`) and the Python content engine (`pipeline/`) are added in Phase 0+.

## Database

Requires Node 24+, pnpm 11 and a PostgreSQL 17 server with the pgvector extension.

```bash
pnpm install
cp packages/db/.env.example packages/db/.env      # point DATABASE_URL at your database
pnpm --filter @examprep/db migrate:deploy
pnpm --filter @examprep/db generate
```

## Branches

`dev` deploys to qa automatically; `main` is production (manual deploy), following the same flow as Kalpana MIS.
