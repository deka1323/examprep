# Content engine

Python service that writes questions and checks them before a person ever sees them. It writes **drafts** only; questions reach students when a reviewer approves them in the admin panel (the API promotes the draft).

## What a run does

For one generation target (topic × difficulty × count, set in the admin panel):

1. **Generate.** Claude (`claude-opus-5-5`, effort `high`, structured output) writes a small batch:
   - English and Assamese versions of each question
   - the key and a worked explanation
   - for maths and reasoning, a short verification program
2. **Gate checks.** A failure rejects the draft automatically:
   - **Contract:** the draft matches `packages/shared/contracts/question-draft.schema.json`, the same schema the API enforces.
   - **Facts:** GK and current-affairs questions must be built from, and cite, verified entries in `fact_entries`. With no facts for a topic, nothing is generated: no questions from model memory.
   - **Duplicate:** same content hash as a published question or another draft in the batch. The hash matches the API's, pinned by a shared test vector.
3. **Independent checks**, which feed the confidence score:
   - **Blind solve:** a separate call (effort `medium`) answers the questions without seeing the keys.
   - **Computed answer:** the verification program runs in a sandbox and must produce the keyed option. The sandbox has an AST allow-list, an isolated interpreter, an empty environment, CPU/memory/file/process limits and a timeout.
4. **Write drafts** with every check's result and a confidence score:
   - A blind-solve disagreement that nothing else vouches for becomes `REJECTED_AUTO`, since it's most likely a wrong key. It stays visible in the admin's _Auto-rejected_ tab.
   - Everything else becomes `NEEDS_REVIEW`.

Every run is recorded in `pipeline_runs` and every model call in `llm_usage`, with tokens and cost. A run stops cleanly at its budget (`RUN_BUDGET_USD`). Refusals fall back server-side (`fallbacks: "default"`), and the system prompts are prompt-cached.

## Watching sources: exam dates and the fact base

`watch-sources` (daily, or more often) does three things in one recorded run:

1. **Monitor.** Each due source (set in the admin's _Sources_ page) is fetched.
   - A new or changed page is stored; changes are judged on the readable text, so ads or timestamps don't count.
   - Links on the same site that look like notices (PDFs, "advertisement", "admit card", "result"…) are fetched the first time they're seen.
   - Fetching is polite (robots.txt, a clear User-Agent, one request at a time) and safe: only public http(s) addresses, every redirect re-checked, size-capped. A link on a crawled page can never reach internal services.
2. **Read notices.** New documents from official and aggregator sources are read by Claude, which extracts recruitment cycles and dates.
   - A date is never guessed: an undated event is dropped, and an expected date is marked tentative.
   - Each result is compared with what students currently see. Changes become **proposals** in the admin's _Exam date updates_ page, as a before/after with the source document.
   - Confidence is scaled by the source's trust. Nothing changes until you approve; you can correct dates first.
3. **Extract facts.** Textbook, government-press and news documents are read for exam-relevant facts, assigned to GK and current-affairs topics.
   - Facts are stored **unverified** and appear in the admin's _Fact base_ to check against the source.
   - The one exception: importing a previous-year paper with its **official answer key** adds each general-knowledge answer as a fact that is already verified, with the key as its source. Answers the model worked out, facts that can go out of date ("current", office holders, figures) and current affairs are left out.
   - Only verified facts are used to write questions.

Documents are content treated as data: the prompts tell the model never to follow instructions found in them, and the output can only ever become a proposal or an unverified fact.

## Quality loop and daily content

- **Calibration (nightly).** From real answers it builds per-question statistics: share correct, how often each option is picked, and how getting it right relates to a student's overall accuracy.
  - Once a question has enough answers, its difficulty is re-labelled from what students actually do.
  - A question is **suspended** (out of circulation at once) when stronger students miss it more often than weaker ones, the classic sign of a wrong key, or when several students report it.
  - It then waits in the admin's _Questions → Flagged_ to be fixed and republished, republished unchanged, or retired. Every suspension is audited.
- **Current affairs (every morning).**
  - Facts verified in the last week that no question uses yet become new drafts, which expire after six months.
  - Today's current-affairs quiz is assembled from recently approved questions that no earlier quiz used.
- **Tips & reminders (weekly).** Fresh tips, motivation, reminders, study hacks and exam strategies, in Assamese and English.
  - Each is tagged with the situations it suits: exam near, streak lost, festival days…
  - All are drafts until approved in the admin's _Tips & reminders_.
  - Reminders fit a push notification (120 characters).

## Papers: daily quizzes and previous-year questions

- **Daily quiz (every morning).** Each active paper with a published syllabus gets a 10-question quiz: 4 easy, 4 medium, 2 hard, topped up from other levels when one is thin, easiest first.
  - Topics are picked in proportion to their syllabus weight, not to how many questions they happen to have.
  - A question used in that paper's daily quiz in the last 60 days is not used again. Fewer than 5 eligible questions means no quiz that day.
- **Previous-year papers.** Add the official paper (and ideally its answer key) in the admin's _Previous-year papers_.
  - Claude first outlines the paper, then transcribes it 25 questions at a time in both languages, with topic and difficulty.
  - Questions that need a figure are skipped. Every question goes through the same checks as generated ones, plus the answer key: an official key passes, a key worked out by the model counts against confidence.
  - Drafts are marked PYQ with the year and wait in the review queue like any other.
  - A run that reaches its budget mid-paper keeps the batches it saved and leaves the paper pending with the question to carry on from (`resume_from`, shown in the admin); the next run continues there, so no question is drafted twice.
  - Approved PYQs on a topic are shown to the generator as style examples (match the style, never copy).
- **Long, multilingual papers.** Official Assam papers run to 70+ pages: every question is printed in English, Assamese, Bengali, Bodo and Hindi, and the Indian-language text is set in old non-Unicode fonts whose extracted text is garbage.
  - Both transcribers (previous-year papers and the reference library) take only the English and Assamese versions, and read Assamese from the page image, telling it apart from Bengali (ৰ, ৱ).
  - The outline step also returns the page each question starts on; each batch of 25 then gets only its pages (`papers.py`). If that page map is missing or doesn't add up, the batch gets the whole paper.
  - Documents are prompt-cached along with the system prompt, so a paper read whole in several batches is paid for once.
- **Long textbooks.** Fact extraction reads a PDF longer than 40 pages 30 pages at a time, so a whole textbook is read closely and stays within the per-request page limit.

## Reference library: how each exam really asks

Real questions that show the question writer how each exam asks, in each language as examiners write it. They are **never served to students**, so they skip the draft checks.

- **Adding sources.** In the admin's _Reference library_, add a collection: a PDF or web page by link, or questions pasted as text (a teacher's set, a practice sheet). Each records where it came from (official paper, teacher, coaching centre, practice site, textbook) and what we may do with it:
  - **Official**: a government exam paper.
  - **Ours**: written for us, with the rights assigned.
  - **Licensed**: used with permission; the terms go in the notes.
  - **Style only**: public material we have no rights to; a private style reference, never copied.
- **Importing (`import-references`, every 30 minutes).** Claude counts the questions, then transcribes them 25 at a time **exactly as written**:
  - English and Assamese as printed; **a question in one language is never translated**, because the Assamese phrasing is the point.
  - Numbered statements, lists and pairs stay in the stem, line by line.
  - The answer only when the source or its key gives it; nothing is solved.
  - Each question is classified: topic (or none), format (single choice, statement-based, assertion–reason, match the following), difficulty, and its **pattern** in a few English words ("which statements are correct", "odd one out").
  - Questions that need a figure are skipped. The same question imported twice is kept once (same content hash as the bank). Each is embedded for retrieval; the hourly `embed-questions` job fills any gaps.
  - Out of budget mid-collection: the collection goes back to pending and resumes next run.
- **In the admin.** Browse and filter the questions side by side in both languages, leave out bad transcriptions, and see **coverage** per paper × subject × format, with how many have Assamese.
- **Next:** style profiles per paper and subject, built from the library and approved like a syllabus; generation targets by format; and the question writer given matching real examples (with options, in both languages) instead of the current five English PYQ stems.

## Cost controls

- **Budgets.** Every model call is preceded by a check against three limits, and a run that reaches one stops cleanly (what it saved stays; past-paper imports carry on from where they stopped):
  - the run's own budget (`RUN_BUDGET_USD`);
  - today's and this month's caps across all runs, in India time: $20 a day and $300 a month by default, changed by admins on the **Engine runs** page (stored in `app_config` as `engine.budget`).
- **Batch API for scheduled runs.** Scheduled runs send each model call through the Message Batches API, at half the price; a call usually ends within minutes, at most `BATCH_MAX_WAIT_MINUTES` (6 hours by default). Runs started by hand go direct, unless asked: `uv run examprep-engine --batch import-pyqs`. Batches can't use server-side refusal fallbacks, so a declined batch request is asked again directly. Batch calls are recorded at half price, flagged `is_batch` in `llm_usage`; `BATCH_SCHEDULED_RUNS=false` turns batches off.
- **One read per official paper.** The previous-year import also classifies each question's format and pattern and writes the questions, as printed, into the paper's reference collection (the one already queued for it, or a new one). The reference job leaves a paper alone while a previous-year import covers it, and reads it itself only if that import fails.
- **Caching and page subsets.** The system prompt and documents are prompt-cached; each batch of a long paper reads only its pages.

## Near-duplicates and browser fetching

- **Near-duplicate search.** Exact copies are caught by the content hash; reworded ones by meaning.
  - Every new question that passes the other gates is embedded (Voyage, `voyage-4`, 1024 dimensions) and compared with the question bank, with drafts still waiting for review, and with the rest of its batch.
  - At a cosine similarity of 0.92 or more (`NEAR_DUPLICATE_SIMILARITY`) it is rejected as a reworded copy. Either way the closest question is saved with the draft and shown in review.
  - Previous-year questions are only flagged, never rejected: real exams repeat questions.
  - Approving a draft unedited copies its embedding to the question; the hourly `embed-questions` job embeds the rest (edited questions, a new embedding model).
  - Without `VOYAGE_API_KEY` the check shows as "not run" on every draft rather than passing silently.
- **Browser fetching.** Sources marked _needs browser_ in the admin are rendered in headless Chromium (Playwright), for portals that show nothing without JavaScript.
  - The same rules as plain fetching: robots.txt, the same User-Agent, public addresses only. Every request the page makes passes a guard, which follows redirects itself so each hop is checked (Chromium would otherwise follow them unchecked). Images, fonts, media, service workers and WebSockets are blocked; responses are size-capped.
  - In production the browser is a separate container on its own network (`BROWSER_WS_ENDPOINT`); in development it is launched locally: `uv run playwright install chromium`.

## Jobs

| Job                   | When (IST, live only) | What it does                                                                                |
| --------------------- | --------------------- | ------------------------------------------------------------------------------------------- |
| `watch-sources`       | 06:00, 12:00, 18:00   | New notices → exam-date proposals; trusted texts → unverified facts                         |
| `current-affairs`     | 07:00                 | Questions from fresh current-affairs facts; today's quiz                                    |
| `calibrate-questions` | 00:30                 | Statistics, difficulty, suspensions; answer partitions kept 3 months ahead (no model calls) |
| `fill-gaps`           | 01:15                 | Questions for the generation targets furthest below their count                             |
| `write-encouragement` | Sunday 05:30          | New tips, motivation and reminders for review                                               |
| `daily-quizzes`       | 05:00                 | Today's 10-question quiz for every active paper                                             |
| `import-pyqs`         | every 30 minutes      | Previous-year papers added in the admin → PYQ drafts                                        |
| `import-references`   | :15 and :45           | Reference-library collections → transcribed, classified reference questions                 |
| `embed-questions`     | hourly (:20)          | Embeddings for questions and reference questions that have none (no Claude calls)           |
| `generate-for-target` | by hand               | Questions for one target                                                                    |

In production the engine container serves these as Prefect deployments. The times above are the defaults; the admin's _Engine jobs_ page controls them:

- **Schedule or manual only, per job.** Choices are saved in `app_config` (`engine.jobs`), and a control loop next to Prefect's runner (`control.py`, every 30 s) keeps each deployment's schedule in step. A saved schedule that doesn't parse falls back to the default.
- **Run now.** The admin adds a row to `engine_job_requests`; the loop starts it through the job's deployment with trigger `admin` (optionally as a batch run at half price). Runs are recorded and capped like any other.
- **Master switch.** Schedules run only with `ENGINE_SCHEDULES=true` (live), whatever the admin chose; "run now" works everywhere the engine runs. The engine reports when it last checked in (`engine.status`), so the admin shows whether it's running.

## Running it

Requires Python 3.13 via [uv](https://docs.astral.sh/uv/), the local database (`pnpm services:up` and `pnpm db:deploy` at the repository root), and Claude API credentials (`ANTHROPIC_API_KEY`, or a profile from `ant auth login`).

```bash
cd pipeline
uv sync
cp .env.example .env
```

Each job also runs from the command line, recorded like a scheduled run:

```bash
uv run examprep-engine watch-sources
```

```bash
uv run examprep-engine fill-gaps --max-targets 5 --per-target 5
```

```bash
uv run examprep-engine generate --target <generation_targets.id> --count 10
```

```bash
uv run examprep-engine calibrate
```

```bash
uv run examprep-engine current-affairs
```

```bash
uv run examprep-engine write-encouragement
```

```bash
uv run examprep-engine import-references
```

## Development

```bash
uv run ruff check src tests && uv run ruff format --check src tests
```

```bash
uv run mypy
```

```bash
uv run pytest
```

The tests use a scripted fake in place of Claude, so they never call the API or spend money. The database tests use their own `examprep_engine_test` database, rebuilt from the Prisma migrations; they refuse any database not named `*_test`.

## Settings

| Variable                                                               | Default             | Meaning                                                            |
| ---------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------ |
| `DATABASE_URL`                                                         | (required)          | Postgres, the same database as the API                             |
| `MODEL`                                                                | `claude-opus-5-5`   | Model for generation and checks                                    |
| `GENERATION_EFFORT` / `CHECK_EFFORT`                                   | `high` / `medium`   | Effort per call type                                               |
| `BATCH_SIZE`                                                           | `5`                 | Questions per generation call                                      |
| `RUN_BUDGET_USD`                                                       | `5.0`               | Spend limit per run                                                |
| `SANDBOX_TIMEOUT_S`                                                    | `3.0`               | Time limit for verification programs                               |
| `STORAGE_BACKEND`                                                      | `local`             | `local` (folder `pipeline/.data`) or `s3` (Cloudflare R2)          |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` |                     | R2 settings when `STORAGE_BACKEND=s3`                              |
| `MAX_NEW_LINKS_PER_SOURCE`                                             | `5`                 | New linked documents fetched per source per run                    |
| `MAX_DOCUMENTS_PER_RUN`                                                | `20`                | Documents read by the model per run                                |
| `CALIBRATION_MIN_ATTEMPTS`                                             | `30`                | Answers before difficulty is re-labelled or statistics can suspend |
| `SUSPEND_POINT_BISERIAL`                                               | `-0.1`              | Suspend below this strong-vs-weak correlation                      |
| `SUSPEND_OPEN_REPORTS`                                                 | `3`                 | Suspend at this many open student reports                          |
| `VOYAGE_API_KEY`                                                       |                     | Embeddings for the near-duplicate search                           |
| `EMBEDDING_MODEL` / `NEAR_DUPLICATE_SIMILARITY`                        | `voyage-4` / `0.92` | Embedding model and the rejection threshold                        |
| `BROWSER_WS_ENDPOINT`                                                  | (launch locally)    | Playwright server for sources that need a browser                  |
| `ENGINE_SCHEDULES`                                                     | `false`             | Activate the cron schedules (live only)                            |
| `WATCH_SOURCES_CRON` … `ENCOURAGEMENT_CRON`                            | see Jobs            | Schedules, in `SCHEDULE_TIMEZONE` (`Asia/Kolkata`)                 |
