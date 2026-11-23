# Assam Exam Prep: Product and Engineering Plan

Working name until the brand is chosen. Last updated 2026-11-22.

## 1. Product

An Android app (Google Play only) that helps village and low-income aspirants prepare for Assam's lower-grade government recruitment exams, in **Assamese and English**.

| Tier      | Exams                                                                                                                  |
| --------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1 (first) | ADRE Grade III (HSLC / HS / Graduate papers), ADRE Grade IV (Class VIII / HSLC papers), Assam Police Constable (UB/AB) |
| 2         | Police SI (UB/AB), Forest Guard, **Forester**, AFPF Constable, Game Watcher, Jail Warder, Fireman, APRO Constable      |
| 3         | Gauhati High Court Grade III/IV, Health Grade III/IV, Secretariat Junior Assistant, Excise Constable, APDCL            |

Exam priority and question volumes are decided once the content engine is running. The platform is exam-agnostic: exams, papers, syllabi and targets are data managed in the admin panel.

### Features

- **Practice:** by exam paper, subject or topic; Easy / Medium / Hard / Mixed / Adaptive; explanations for every maths, reasoning and aptitude question.
- **No repeated questions**, plus **revision**: wrong answers, guesses, bookmarks with notes, spaced repetition.
- **Progress:** per-topic progress against each paper's syllabus ("attempted", "weak", "not started").
- **Test series:** full and sectional mocks in the real exam pattern, with scheduled windows, ranks and analysis.
- **Group play:** **live** real-time quizzes (core feature) and async challenges; result screen with everyone's scores and answers.
- **Leaderboards:** global, group, district, block, village; by exam and exam + subject; daily / weekly / monthly / all-time.
- **Exam info:** dates, apply / admit card / result links, countdowns, alerts.
- **Share cards:** WhatsApp, Instagram and Facebook cards for every result type, with referral links.
- **Encouragement:** tips, motivation and witty reminders in the app and through push notifications.
- **Plans:** Free / Basic / Pro via Google Play Billing; coupons, creator codes, seasonal offers, referrals; rewarded ads (switchable from admin).
- **Admin panel:** monitor, create, edit and delete everything; review queue; pipeline control; audit log.
- **Content engine:** crawls, extracts, generates, verifies and assembles content daily and periodically. You audit.
- **Public website:** search-friendly exam pages, Play Store link, invite and share landing pages.

## 2. UI/UX: designed for studying

The product succeeds or fails on one screen: **a question being read and answered on a cheap phone, in Assamese, in poor light, by someone who isn't a confident smartphone user.** Every design decision starts there.

### 2.1 Principles

1. **Reading comes first.** The question is the hero of the screen. Nothing competes with it: no ads, banners or animations while a question is on screen.
2. **Two taps to studying.** From opening the app, **Continue** (the next unfinished thing) or **Start daily quiz** is one tap away, and any practice set is at most three.
3. **Calm and premium, not busy.** Generous whitespace, one accent colour, a clear type hierarchy, soft depth. It should feel like a high-quality book, not a game arcade.
4. **Built for real conditions.** Fast on a 2 GB phone, works offline, large touch targets, readable in sunlight and at night, and usable one-handed.
5. **Learning science, quietly built in.** Retrieval practice, immediate feedback in practice, delayed feedback in mocks, spaced repetition, interleaving and a mistake notebook. The student never needs to know the terms.
6. **Bilingual without friction.** Assamese by default. One tap switches a question to English and back, or shows both stacked. Option order never changes between languages.
7. **Encouraging, never shaming.** Progress is framed positively. Streaks can be protected by streak freezes. Wrong answers lead straight to an explanation and a "revise later" option, not a red failure screen.

### 2.2 The question screen

- **Typography:**
  - Assamese: **Noto Sans Bengali** (covers ৰ, ৱ and all conjuncts), bundled with the app.
  - Latin script: **Inter**.
  - Numbers use tabular figures.
  - Default question text is 18 sp with 1.6 line height, options 17 sp.
  - Students can adjust the size from 0.8× to 2.0× (`reading_font_scale`) with an **A− / A+** control on the question screen itself.
- **Layout:**
  - Question number and topic chip at the top, quiet.
  - Then the stem, then **full-width option cards** (at least 56 dp tall, the whole card tappable, A/B/C/D markers).
  - **Previous / Next / Mark for review sit at the bottom, in thumb reach.**
  - Swipe left or right also moves between questions.
- **Feedback:**
  - Practice mode: after answering, the correct option turns green and a wrong pick is marked. The explanation expands below, and maths explanations are numbered steps.
  - Mock mode: no feedback until submission, as in the real exam.
- **Confidence tag:** a small "I guessed" toggle per answer feeds revision.
- **Maths and figures:**
  - Formulas are server-rendered SVG: sharp at any size, no lag.
  - Images open full-screen with pinch-to-zoom.
  - Tables scroll horizontally inside the card, never the whole page.
- **Timer:** subtle and readable at a glance. A colour shift in the last minute, no flashing. It can be hidden in practice mode.
- **Question palette** (mocks): a bottom-sheet grid showing answered, unanswered, marked and not visited, matching the real exam's interface so students rehearse it.
- **Reading themes:** Light, Dark and **Sepia** (gentle for long sessions), plus following the system setting.
- **Report a problem:** one tap from any question, with preset reasons.

### 2.3 Navigation and information architecture

Bottom tabs, each with an icon **and** a label:

| Tab          | Contents                                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| **Home**     | Continue card, daily quiz, exam countdown, today's goal ring, revision due count, one tip or motivation card                    |
| **Practice** | Exam paper → subjects → topics (with progress bars), difficulty mode, question count; "Weak topics" and "Not started" shortcuts |
| **Tests**    | Test series, upcoming and live mocks, past results with analysis                                                                |
| **Compete**  | Live quiz (host or join with a code), challenges, groups, leaderboards                                                          |
| **Me**       | Progress, revision (mistakes, guesses, bookmarks, due today), profile, plan, settings                                           |

- **Onboarding in about 60 seconds:**
  1. Language
  2. Exam paper (with a qualification hint)
  3. District / block / village (skippable)
  4. Daily goal
  5. Phone login, deferred until something needs an account, so the first quiz can happen before sign-up.
- **Exploration:** a search box (exam, subject, topic) on Practice; breadcrumb chips on subject and topic screens; empty states that always offer a next step.
- **Consistency:** the same card, list and chip components everywhere. A back gesture or button always behaves predictably, and nothing important is hidden behind gestures alone.

### 2.4 Visual design system

- **Design tokens** (colour, type, spacing, radius, elevation, motion) live in `packages/ui-tokens` and are shared by the app, admin, website and share cards, so the brand is identical everywhere.
- **Colour:**
  - A calm, warm neutral base and one confident accent, chosen with the brand.
  - Green and red only for correct and wrong, always paired with an icon so colour-blind users aren't excluded.
  - Every text and background pair meets WCAG AA contrast (4.5:1).
- **Shape and depth:** 16 dp card radius, soft low-contrast shadows, an 8 dp spacing grid.
- **Motion:** 150–250 ms ease-out transitions, light haptics on answer, respects "reduce motion". Celebrations (streaks, podium) are short and skippable.
- **Iconography:** one consistent rounded icon set. Exam and subject icons are designed, not clip art.
- **Premium details:** skeleton loading instead of spinners, optimistic updates, crisp share cards, polished empty and error states, illustrated milestone moments.

### 2.5 Performance and accessibility budgets

- Cold start under 2 s on a 2 GB-RAM Android 8 device. 60 fps lists (FlashList). APK/AAB download under 25 MB.
- Every screen works offline or says clearly what needs a connection. Answers queue offline and sync later.
- TalkBack labels on all controls, alt text on images, system font scaling respected (on top of the in-app size), 48 dp minimum touch targets.
- **Low-data mode:** no images until tapped, smaller packs.

### 2.6 Monetisation without hurting study

- **Ads:** never on the question screen. Interstitials only between sessions, capped (from remote config); rewarded ads only when the student chooses them.
- **Paywall:** one clear comparison, prices shown honestly in ₹, the offer or coupon applied visibly. It never interrupts mid-quiz.

### 2.7 Admin panel UX

- **Review queue is keyboard-first:**
  - `A` approve, `R` reject (with a reason), `E` edit, `J`/`K` next/previous.
  - A **live phone-sized preview in both languages** shows exactly what students will see.
- **Dense, scannable tables:** saved filters, bulk actions, a before/after diff for every change proposal.
- **Dashboard first:** health, the review backlog, pipeline cost, and alerts that need you.

### 2.8 How we get the design right

1. **Design system and key screens in Figma first:**
   - question (practice and mock modes)
   - home
   - practice browser
   - result and analysis
   - live lobby and podium
   - paywall
   - share cards
2. **Five-person usability test** with real village aspirants before building each major flow (clickable Figma prototype). Then again on the beta.
3. **Instrumented with PostHog:** time to first question, quiz completion rate, revision usage, drop-off per screen. Fix the biggest drop first.

## 3. Architecture

The architecture is fixed at its full target from day 1. Only the infrastructure it runs on grows (section 6). No component is dropped to fit hardware.

```
 Android app (Expo) ──► Cloudflare: DNS · WAF · DDoS · rate limits · CDN
                                 │
                       Nginx (host, shared VPS)  →  load balancer tier later
        ┌───────────────┬────────┴──────┬──────────────┬──────────────┐
      api ×2+        realtime         web            admin          webhooks
      Hono REST     Socket.IO +       Next.js        Next.js        (Play RTDN,
      /v1 stateless Redis adapter     public site    + Foundry RBAC  AdMob SSV)
        │               │
        ├── Redis: cache · sessions · leaderboards · live rooms · rate limits · BullMQ
        ├── BullMQ workers ◄── transactional outbox (Postgres)
        ├── PgBouncer → PostgreSQL 17 + pgvector (partitioned answers, WAL-G PITR)
        └── Cloudflare R2: images · share cards · offline/test packs · backups

 Content engine: Prefect server + workers (Python) → Claude API · crawlers · PDF/OCR ·
                 embeddings API → drafts → review/auto-approve → live question bank

 Observability: OpenTelemetry (traces · metrics · logs) → Grafana Cloud · Sentry · uptime checks
 Delivery: GitHub Actions → tests + scans → GHCR images (sha) → deploy.sh with auto-rollback
```

## 4. Tech stack

| Layer             | Choice                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo          | pnpm workspaces + Turborepo; Node 24; TypeScript                                                                                                                                                                                                                                                                                                                                                        |
| Mobile            | Expo (Android): Expo Router, typed theme on the shared design tokens (NativeWind dropped: its stable release is tied to Tailwind 3 and v5 is still a release candidate), TanStack Query, Zustand, op-sqlite + Drizzle (offline), MMKV, typed bilingual strings (compile-checked), FlashList, socket.io-client, expo-notifications (FCM), AdMob, react-native-iap (Play Billing), Play Integrity, Sentry |
| API               | Hono + zod (OpenAPI), versioned `/v1`, minimum-app-version gate                                                                                                                                                                                                                                                                                                                                         |
| Auth              | Better Auth: phone OTP (WhatsApp first, SMS fallback) + Google for students; email + password + 2FA for staff                                                                                                                                                                                                                                                                                           |
| Staff permissions | Foundry authz packages (as in Kalpana MIS)                                                                                                                                                                                                                                                                                                                                                              |
| Realtime          | Socket.IO + Redis adapter, sticky sessions when scaled out                                                                                                                                                                                                                                                                                                                                              |
| Jobs              | BullMQ + transactional outbox relay                                                                                                                                                                                                                                                                                                                                                                     |
| Web               | Next.js 16: `admin` (shadcn/ui, TanStack Table) and `web` (public, ISR)                                                                                                                                                                                                                                                                                                                                 |
| Database          | PostgreSQL 17 + pgvector, Prisma 7, PgBouncer, WAL-G → R2                                                                                                                                                                                                                                                                                                                                               |
| Cache             | Redis 7                                                                                                                                                                                                                                                                                                                                                                                                 |
| Content engine    | Python 3.12, uv, Prefect, SQLAlchemy/psycopg, Claude API (Batch + prompt caching + structured output + web search), Playwright/httpx, PyMuPDF, Tesseract (`asm`), hosted embeddings                                                                                                                                                                                                                     |
| Payments          | Google Play Billing; server verification via the Play Developer API + real-time developer notifications (Pub/Sub)                                                                                                                                                                                                                                                                                       |
| Storage / CDN     | Cloudflare R2 + CDN                                                                                                                                                                                                                                                                                                                                                                                     |
| Push              | Firebase Cloud Messaging                                                                                                                                                                                                                                                                                                                                                                                |
| Observability     | OpenTelemetry, Grafana Cloud, Sentry, PostHog, external uptime monitor                                                                                                                                                                                                                                                                                                                                  |
| Quality           | vitest, pytest, Maestro (mobile end-to-end), Playwright (admin end-to-end), k6 (load), CodeQL, Dependabot, Trivy                                                                                                                                                                                                                                                                                        |
| Infrastructure    | Docker Compose, GitHub Actions, GHCR. Stage 1 setup uses idempotent scripts on the shared server (same as Kalpana); an Ansible playbook provisions the dedicated servers from Stage 2.                                                                                                                                                                                                                  |

## 5. Hosting (Stage 1): the shared VPS

**Server:** the navyasys VPS (2 vCPU, 7.7 GB RAM, 96 GB disk). It is shared with Kalpana MIS and Navyasis MIS and follows their conventions exactly (see Kalpana's `deploy/README.md`).

- **Separation from the other projects:**
  - Deploy user `examprep_deploy`; directories `/srv/examprep` and `/srv/examprep_qa`; compose projects named after the directories.
  - Ports bound to localhost only: live **3021** web, **3022** admin, **3023/3024** API replicas, **3025** realtime; qa **3031–3035** the same way.
  - Our own Postgres and Redis containers on `internal: true` networks.
- **Nginx:** only new site files are added, with `examprep_`-prefixed upstreams, rate-limit zones and the WebSocket upgrade map. Nginx reloads only if `nginx -t` passes.
- **Cloudflare proxied** (orange cloud), with real client IPs restored in our server blocks.
- **Resource limits:** every container has CPU and memory caps; the content engine has the lowest CPU priority; heavy jobs run at 01:00–02:15 and 05:00–07:00; swap file as a safety buffer.
- **Backups:** WAL-G continuous archiving + nightly dump (04:15 live, 04:45 qa) to R2, with a monthly restore drill.
- **Release flow** (as Kalpana): `dev` → CI → images → automatic qa deploy; `main` → images → manual production deploy. `deploy.sh` backs up, migrates, rolls out each service with a health check, and rolls everything back on failure.
- **Mobile releases:** a tag builds a signed AAB → fastlane → Play internal track → closed → staged production rollout.

## 6. Infrastructure roadmap

|                       | Stage 1                                                   | Stage 2                                                      | Stage 3                                                                               | Stage 4                                                                                      |
| --------------------- | --------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| When                  | Build → launch                                            | Growth, first exam season                                    | Statewide peaks                                                                       | Mass scale                                                                                   |
| Daily users (rough)   | ≤3k                                                       | ≤30k                                                         | ≤100k                                                                                 | 100k+                                                                                        |
| Servers               | Shared VPS                                                | App (8 vCPU/16 GB) + DB (4/16 NVMe) + content engine (2–4/8) | 2–3 app nodes + LB, Postgres primary + replicas (Patroni or managed), Redis + replica | Managed Kubernetes, managed Postgres across data centres, Redis cluster, analytics warehouse |
| Redundancy            | Backup and restore (lose ≤5 min of data, back within 1 h) | Same                                                         | Automatic failover                                                                    | Across data centres + second region                                                          |
| Containers managed by | Compose                                                   | Compose                                                      | k3s / Swarm                                                                           | Managed Kubernetes                                                                           |
| Code changes          | —                                                         | None                                                         | None (config)                                                                         | None (config + Terraform)                                                                    |

**Move from Stage 1 to Stage 2 when any of these happen:**

- Load average above 1.6 for 15+ minutes
- Available memory below 1.5 GB
- About 3,000 daily users
- p95 API latency above 300 ms
- **Before the first big marketing push or exam notification**

Ansible + WAL-G make the move about half a day of work.

## 7. Build phases

| Phase                     | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Est.       |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| 0. Foundations            | **Built:** monorepo, database schema ([SCHEMA.md](SCHEMA.md)), local dev stack, API service with staff auth and phone OTP, design tokens, CI/CD with an end-to-end deploy test, production stack and server scripts ([deploy/README.md](../deploy/README.md)). **Still to do:** running the server setup on the VPS, WAL-G, OpenTelemetry export; Play developer account (organization account needs D-U-N-S; personal accounts need a 14-day closed test).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ~2 weeks   |
| 1. Admin + content engine | **Built (first slice):** exam catalog seed (13 exams incl. Forester, 8 subjects, 53 topics); admin API (staff-only, audited) for exams, topics, generation targets, review queue with promotion to live questions; content engine (Python) that generates bilingual questions with Claude and checks them (contract, verified facts, duplicates, blind solve, sandboxed computed answer) before writing drafts; admin panel (Next.js) with keyboard-first review and a phone-sized bilingual preview. Second slice: safe source monitoring, notices read into exam-date proposals (approve or correct in the admin), facts extracted from trusted sources into the fact base (verify in the admin). Third slice: admin, Prefect server and engine in the production stack (admin on its own domain with the API forwarded same-origin; engine schedules on live only), all four images released and deploy-tested in CI. Fourth slice: nightly calibration with automatic suspension of suspect questions and a Flagged questions page (fix, republish, retire), daily current-affairs questions and quiz, a bilingual tips & reminders library with approval. Fifth slice: versioned syllabus editor per paper (pattern, subjects, weighted topics with difficulty ceilings; publish archives the previous version; one-step generation targets for a whole syllabus), test blueprints and seeded mock assembly (difficulty quotas, topic-weighted picks, no reuse within a window, exact shortfall report), per-question swap, scheduling with window checks, test series, a daily quiz per active paper, and previous-year paper import (official paper + answer key → PYQ drafts through the same checks; real PYQs also guide the style of generated questions). Sixth slice: near-duplicate search with Voyage embeddings (reworded copies of bank questions, of drafts awaiting review, or within a batch are rejected; the closest question is shown to the reviewer; approval carries the embedding over; an hourly job keeps the bank embedded and re-embeds on a model change), and JavaScript-only sources rendered in a separate headless-Chromium container with every request and redirect hop checked. **Phase 1 complete.** | ~5–6 weeks |
| 1b. Design                | Figma design system + key screens + usability test with 5 aspirants (alongside Phase 1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ~2 weeks   |
| 2. Student app core       | Onboarding, practice, question screen, explanations, progress, revision, offline packs, exam info. **Built (first slice):** the student API ([apps/api/README.md](../apps/api/README.md)): anonymous sessions from first launch with progress moved on phone sign-in, onboarding and profile, catalog and exam info, no-repeat practice weighted by the syllabus, server-scored attempts (idempotent, offline-safe) updating spaced repetition, topic mastery, daily goal, points and streaks, daily quiz, revision, bookmarks and reports, home in one request; answer partitions maintained nightly. Second slice: the Expo app ([apps/mobile/README.md](../apps/mobile/README.md)): onboarding without sign-up, home, practice browser with topic progress, the question screen (readable stem, full-width options, feedback with icons, explanations, guess/bookmark/report, Assamese/English/both, A−/A+), results, revision, settings with sepia theme, phone sign-in, exam info; answers saved offline and retried. Third slice: offline packs (unseen questions kept on the phone and refreshed in the background, practice without a connection, screens cached for a week, answers sent when back online) and maths pre-rendered to SVG by the server (MathJax 4, stored with the question). **Still needs you:** Android builds through EAS (Expo account), a Play developer account, and a native speaker's review of the Assamese copy. Phase 2 code is otherwise complete.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ~5 weeks   |
| 3. Social                 | Live quiz, challenges, leaderboards, test series, share cards. **Built (first slice):** mock tests for students (one attempt each, server-held deadline, checkpoints, negative marking, solutions after the window, ranks/percentile/district rank, weak topics) and the background worker (BullMQ) that expires, ranks and publishes. Second slice: leaderboards (Redis sorted sets fed by the outbox relay, by area × exam/subject × period, visibility respected, nightly snapshots, rebuild from Postgres) and the Compete tab with a place picker. Third slice: live quizzes (realtime service on Socket.IO with the Redis adapter, server-run games with state and deadlines in Redis, speed scoring, podium, results saved as LIVE attempts; Nginx route and deploy wiring). Fourth slice: challenges ("beat my score" by code or link, guests welcome, one go each, scoreboard) and study groups (invite code, weekly points among members, owner hand-over). Fifth slice: share cards (practice, mock test, live podium, challenge, streak; Assamese or English; a 1080 × 1350 picture drawn on the phone and shared through the system sheet, with the challenge code as text). **Phase 3 code is complete.** The Assam place list (LGD districts, blocks, villages) still needs loading                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ~4 weeks   |
| 4. Money + engagement     | Play Billing, offers and coupons, creator codes, referrals, ads, push campaigns, tips and reminders. **Built (first slice):** plans and Google Play billing: Free / Basic / Pro with limits in remote config (free daily questions, paid mock tests, ads); subscriptions and one-time exam passes verified with the Play Developer API, acknowledged, and kept current by real-time developer notifications (signed Pub/Sub push) plus a daily reconcile; entitlements cached in Redis; the paywall in the app (Play prices, seasonal offers, restore, manage); admin pages for plans, offers, tier limits and student grants. **Next:** coupons and creator codes, referrals, ads, push campaigns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ~3 weeks   |
| 5. Public website         | Exam pages, Play Store link, invite landing pages (alongside Phase 2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ~1–2 weeks |

## 8. Open items

- App name and domain (later).
- Play developer account type: organization (D-U-N-S) or personal (closed test).
- Embedding model: Voyage `voyage-4` at 1024 dimensions (matches `vector(1024)`); changing models only re-embeds, the width stays.
