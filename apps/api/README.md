# API

Hono on Node 24, Prisma 7 (PgBouncer → Postgres 17), Redis, Better Auth. Two replicas behind Nginx in production; stateless, so more replicas only need a bigger load balancer pool.

| Path                | Who                  | What                                                                         |
| ------------------- | -------------------- | ---------------------------------------------------------------------------- |
| `/api/auth/*`       | everyone             | Better Auth: anonymous sessions, phone OTP, staff email + password + 2FA     |
| `/v1/*`             | the Android app      | The student API below, behind the minimum-build gate (426 → "please update") |
| `/admin/v1/*`       | staff (admin panel)  | Content, catalog, review and engine control; every change audited            |
| `/health`, `/ready` | Nginx, deploy script | Liveness; readiness checks Postgres and Redis                                |

## Students: sessions and sign-in

1. **First launch:** the app calls `POST /api/auth/sign-in/anonymous` and keeps the token from the `set-auth-token` response header in secure storage. Every `/v1` request sends it as `Authorization: Bearer <token>`. The first quiz happens before any sign-up.
2. **When something needs an account** (leaderboards, groups, purchases, a second phone), the student verifies a phone number (`/api/auth/phone-number/send-otp`, then `/verify`, with the anonymous token attached).
3. **Their progress moves with them** (`src/student/merge.ts`, in one transaction): attempts and answers, per-question memory (counts added up, the later schedule wins), topic progress, daily usage, streak and totals, profile and target exams, install, reports and referral. A returning student's own settings win over the anonymous ones. The anonymous account is then deleted.

Anonymous sign-in is rate-limited per IP generously (30/min), because Indian mobile networks put many phones behind one address.

## The student API (`/v1`)

| Endpoint                          | Purpose                                                                                       |
| --------------------------------- | --------------------------------------------------------------------------------------------- |
| `GET /me`                         | Account (anonymous or not), profile, target exams, streak and totals                          |
| `PUT /me/profile`                 | Languages, reading size and theme, daily goal, place (district and block derived), visibility |
| `PUT /me/target-exams`            | Up to 5 papers, exactly one main                                                              |
| `GET /locations?parentId=`        | Districts, then the places under the one chosen                                               |
| `GET /catalog`                    | Active exams and papers (`ready` = a published syllabus)                                      |
| `GET /papers/:id`                 | The paper's syllabus by subject and topic, questions available, and the student's progress    |
| `GET /papers/:id/exam-info`       | Live recruitment cycles: dates, links, and the countdown to the exam                          |
| `GET /home`                       | Everything the home screen shows, in one round trip                                           |
| `POST /practice`                  | A practice set for a paper, subject or topic, in a difficulty mode                            |
| `POST /packs`                     | An offline pack: up to 400 unseen questions for a paper, with its syllabus map                |
| `GET /daily-quiz?paperId=`        | Today's daily quiz and whether it is done                                                     |
| `POST /attempts`                  | Submit an attempt (practice, quiz or revision); idempotent by `clientAttemptId`               |
| `GET /revision`, `POST /revision` | Counts and sets: due reviews, mistakes, guesses, bookmarks                                    |
| `PUT /questions/:id/state`        | Bookmark, private note, "I've got this"                                                       |
| `POST /questions/:id/report`      | Report a problem (one open report per student per question)                                   |

### How practice works

- **No repeats.** A set draws never-seen questions first, at random in proportion to each syllabus topic's weight (not to how many questions a topic has). Only when everything in scope has been seen do the questions seen longest ago come back. `unseen` in the response says how many are new.
- **Difficulty modes:** Easy, Medium, Hard, Mixed, and Adaptive (follows the student's mastery of the scope). Syllabus difficulty ceilings always apply.
- **Answers come with the set** (key, explanations, both languages): practice gives feedback at once and works offline. Mocks will withhold them.
- **Submitting** scores on the server (the app's own scoring is only for display) and, in one transaction per attempt with a per-student lock, updates:
  - per-question memory and **spaced repetition** (SM-2): wrong, skipped and guessed answers enter revision; once a question is in revision every answer reschedules it; after a 90-day interval it graduates
  - **topic mastery** (moves toward what each answer shows, easy questions alone never reach "strong", fades with a 60-day half-life when read)
  - the day's usage and goal, **points** (difficulty-weighted, 500 a day max for ranking), **streak** (IST days, freezes cover missed days)
  - an `attempt.submitted` outbox event for workers (leaderboards, badges)
- **Phone clocks are not trusted:** times more than 30 days old or in the future become the server's time.

### Mock tests

| Endpoint                            | Purpose                                                                          |
| ----------------------------------- | -------------------------------------------------------------------------------- |
| `GET /papers/:id/tests`             | Upcoming, open and past tests with the student's own attempt and access          |
| `POST /tests/:id/start`             | Start or resume the one attempt: questions without answers, server-held deadline |
| `PUT /test-attempts/:id/checkpoint` | Save answers so far (Redis), every 30 s and when the app goes to the background  |
| `POST /test-attempts/:id/submit`    | Score with each section's negative marking                                       |
| `GET /test-attempts/:id`            | Score at once, solutions once the window closes, rank and analysis with results  |

- **Who can take them:** a signed-in student, because ranks need real identities. Paid tests also need an active plan for the paper (entitlements; billing comes in Phase 4).
- **One attempt per student per test,** enforced by a unique index.
- **The deadline** is the attempt's own time limit or the window's close, whichever comes first, plus 2 minutes' grace for slow networks.
- **The worker** (`src/worker.ts`, same image, `node dist/worker.js`; BullMQ on Redis) runs a tick every minute (`src/worker/tests-tick.ts`):
  - attempts that ran out of time end with their last checkpoint
  - tests open, then close and are ranked (score, then time taken; percentile; district rank)
  - at the results time they are ranked again and published, with an outbox event
- Every step is idempotent, and only one of "submit" and "expire" can win.

### Leaderboards and the outbox

- **The outbox:** writes that others react to (an attempt submitted, a test finished, results published…) insert an `outbox_events` row in the same transaction. The worker's relay hands them to BullMQ every 5 seconds (job id = event id) and marks them published; published events are deleted after a week.
- **Live boards** are Redis sorted sets (`src/worker/leaderboards.ts`), one per area × exam × period:
  - areas: all of Assam, the student's district, block, village
  - exams: all exams, one paper, one paper + subject (points split by the subjects of the correct answers)
  - periods: today, this week, this month, all time (IST)
- **Counting:** each finished attempt is added once to every board it belongs to; a repeated event is recognised and skipped.
- **Who appears:** signed-in students only (guests can look), never hidden ones. "Groups only" students show as "Aspirant" outside their groups; every student sees their own name.
- **Snapshots:** at 00:05 IST the periods that just ended are frozen into `leaderboard_snapshots` (top 100 per board): the day, the week on Mondays, the month on the 1st. `GET /leaderboards/previous` serves them.
- **Rebuild:** Postgres (`attempts.points`) is the source of truth. `rebuildPeriod` rebuilds any period's boards from it under temporary keys and swaps them in, e.g. after losing Redis.
- `GET /leaderboards?scope&period&paperId&subjectId` returns the top 50, the student's own place and how many are on the board. A local board without a place set answers 422 `NO_PLACE`.

### Live quizzes (realtime service)

Same image, `node dist/realtime.js` (Socket.IO on its own port; Nginx sends `/socket.io/` there with WebSocket upgrade). Players connect with their session token (`auth.token`).

- **Hosting:** `POST /v1/live` opens a game with a 6-letter code for an exam paper, optionally narrowed to a subject or topic. `GET /v1/live/:code` previews it.
- **Questions** are picked when the host starts, once it's known who plays: 40% easy, 40% medium, 20% hard (a short level is topped up from the others), by syllabus weight, and questions none of the players has met come first.
- **Socket events:**
  - from the app: `live:join {code}`, `live:start`, `live:answer {index, option}`, `live:sync`
  - from the server: `live:players`, `live:countdown`, `live:question` (no key), `live:progress`, `live:reveal` (key, counts, leaders), `live:you` (to each player), `live:podium`, `live:final`, `live:cancelled`
- **The server runs the game** (`src/live/engine.ts`):
  - state and deadlines live in Redis (`live:due`); every instance looks for due games and a lock lets only one move each, so the Redis adapter plus sticky sessions scale it out
  - a crash can't freeze a game: it stays in the due queue until it has moved on, and the move (phase, next deadline, points) is one atomic script that applies once; a failed step is retried, and a game in play that keeps failing is closed
  - results are saved one player at a time and the game stays due until all are in, so a cut-short save carries on without doubling anything
  - one answer per player per question, accepted until the deadline plus 750 ms; the question ends early once everyone has answered
  - scoring: 500 for a right answer, plus up to 500 for speed
- **Saved at the end:** ranks and scores on `live_participants`, and each player's answers as a LIVE attempt, which feeds learning, streaks and leaderboards like practice. Lobbies nobody starts close after 30 minutes.
- **Tests:** `src/live/live.int.test.ts` plays a whole game over real sockets; `src/live/engine.int.test.ts` covers question picking and crashes between steps.

### Challenges and groups

- **Challenges ("beat my score"):** `POST /v1/challenges` picks 5–20 questions as practice does and returns a 7-letter code, valid 3 days.
  - `GET /v1/challenges/:code` shows who set it and the scoreboard (most right, then fastest; each player's first go counts, out of the whole set). It includes the questions only for someone who hasn't played and while it's open.
  - Anyone can play, even a guest who opened a friend's link, as a normal quiz attempt (`POST /v1/attempts` with the quiz id). `GET /v1/challenges` lists the student's own and played ones.
- **Groups** (signed-in students; up to 100 members, 20 groups each): create, join with an 8-letter code, `GET /v1/groups/:id` for members and this week's points among them.
  - Inside a group members see each other's names unless someone hid themselves entirely.
  - The owner can remove members. An owner who leaves hands the group to the longest-standing member, and an empty group is deleted.

### Plans and Google Play billing

Free, Basic and Pro. What each tier gets is remote config (`app_config` key `tiers`, edited in the admin's _Plans_ page, applied within a minute). Defaults:

| Tier  | Practice questions a day | Paid mock tests | Ads |
| ----- | ------------------------ | --------------- | --- |
| Free  | 60                       | no              | yes |
| Basic | unlimited                | no              | no  |
| Pro   | unlimited                | yes             | no  |

A plan covers all exams or the student's main exam. It is sold as a Play subscription (base plan, optional offers) or a one-time **exam pass**, which lasts until a week after the paper's last announced exam date (a year if none is announced, never less than 30 days).

| Endpoint                  | Purpose                                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| `GET /plans`              | The paywall: plans on sale with seasonal offers, the tiers compared, the student's plan, `canBuy`  |
| `GET /me/plan`            | The student's tier and limits (for a paper with `?paperId=`) and the grants behind them            |
| `POST /purchases`         | Report a Play purchase (after checkout or on restore): verified with Play, granted, acknowledged   |
| `POST /billing/play/rtdn` | Play's real-time notifications via Pub/Sub push (outside `/v1`; signed Google OIDC token required) |

- **Play is the truth for payments; `entitlements` is the truth for access.**
  - The app never decides access: it sends the purchase token and the server asks the Play Developer API (`src/billing/play.ts`, a service account).
  - `src/billing/sync.ts` brings the purchase and its entitlement up to date. Repeats are harmless, so the app, Play's notifications and the reconcile can all call it in any order.
- **Who owns a purchase:** the app sets the student's id as Play's `obfuscatedAccountId` at checkout. A token can only be claimed by that account, and only once. Buying needs a verified phone, so a plan survives a new phone.
- **States:**
  - Active, in grace and canceled-but-not-lapsed subscriptions give access until the paid period ends.
  - On hold, paused and expired ones give none.
  - Refunds and chargebacks (voided purchases) revoke access at once.
  - An upgrade or downgrade ends the old purchase.
- **Acknowledgement:** Play refunds purchases left unacknowledged for 3 days. The server acknowledges after granting, and the worker's daily reconcile (04:10 IST) retries any that failed. It also re-checks renewals and lapses due within a day, and pending purchases.
- **Limits:** `/practice` and `/revision` answer **402** `DAILY_LIMIT` when the free day's questions are used up, and paid tests answer 402 `LOCKED`. The app opens the paywall on any 402. Offline packs are not limited by the server; the app counts offline answers itself. Starting the daily quiz is always free.
- **Access is cached** per student in Redis (5 minutes, or until the first grant ends) and cleared on every change.
- **Coupons and creator codes** (`src/billing/coupons.ts`):
  - **Two kinds:**
    - A **Play-offer** coupon unlocks one of a plan's Play offers at checkout. The discount itself lives in Play; the server only decides who may see it.
    - A **free-days** coupon grants a tier for N days at once. Days stack after free days the student already has.
  - `POST /v1/coupons/redeem {code}`:
    - signed-in students only
    - case and spaces don't matter
    - 10 tries an hour per student, so codes can't be guessed
    - errors: `NOT_FOUND`, `EXPIRED`, `USED_UP`, `ALREADY_USED`, `NOT_ELIGIBLE`
  - **Limits:** total uses (taken atomically, so the last use can't be double-spent), uses per student, a validity window, and who may use it: new accounts, never paid, lapsed subscribers (win-back), districts, exam papers.
  - A Play-offer coupon is used when the purchase arrives (`couponCode` on `POST /v1/purchases`), and only if Play confirms that exact plan and offer was bought.
- **Creators:**
  - A coupon linked to a creator credits the student to them. The first creator wins.
  - So does a Play install from the creator's link. `POST /v1/attribution` takes Play's install referrer, e.g. `utm_source=youtube&utm_campaign=…&code=ASHA30`. Anonymous installs are credited too, and the credit moves with the student on sign-in.
  - The admin's _Creators_ page shows, per month (IST): students brought, codes used, plans bought by those students, the revenue and the creator's share.
  - Revenue counts each purchase once, at its start price; renewals in later months aren't counted yet.
- **Staff** manage plans, offers, tier limits and grants (always with a reason, audited) in the admin. Paid access ends only by refunding in Play Console.
- **Setup** (service account, Pub/Sub push, env): [deploy/README.md](../../deploy/README.md#8-google-play-billing-when-the-play-account-exists).

### Maths

Question text writes maths as `$…$` (inline) or `$$…$$` (its own line). When a question is approved or edited, `src/math.ts` turns each expression into SVG with MathJax 4 (stored in `question_translations.rendered_math`), so phones only draw it: no maths engine on a 2 GB device, sharp at every reading size, and it works offline.

- The SVGs use `currentColor`, so they follow the app's theme.
- The font parts that school and exam maths need are bundled into the API image. An expression needing anything else, or with a TeX error, is shown as typed.
- Questions approved before rendering existed get their SVGs the first time they are served.

The rules are pure functions in `src/student/learning.ts` with unit tests; the flows are covered by `src/student/student.int.test.ts` against real Postgres and Redis.

## Running

```bash
pnpm services:up && pnpm db:deploy
pnpm --filter @examprep/api dev
pnpm --filter @examprep/api test                 # unit
pnpm test:integration                             # real Postgres + Redis
```
