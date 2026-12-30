# Android app

Expo SDK 58 (React Native 0.88, React 19.3), Expo Router, TanStack Query, Zustand, MMKV, secure storage for the session. Android only (Google Play); the web target exists only to preview screens during development.

## What's built

- **Onboarding in about a minute:** language → exam paper → district (when place data is loaded) → daily goal. No sign-up: the app starts an anonymous session on first launch.
- **Home:** Continue (the set in progress survives a restart), daily quiz, today's goal, streak, revision due, exam countdown, tip of the day.
- **Practice:** the main paper's syllabus by subject and topic with progress (not started, practising, needs work, strong) and question counts; whole paper, subject or topic; Smart (adaptive), Easy, Medium, Hard or Mixed; 5–30 questions.
- **Question screen:**
  - a large, readable stem and full-width option cards (≥ 56 dp)
  - feedback with icon and colour, and the explanation
  - "I guessed", bookmark, report a problem
  - Assamese / English / both, and A− / A+ text size
  - Previous / Next in thumb reach
- **Mock tests (Tests tab):** open, upcoming and past tests for the main paper.
  - The exam screen: a countdown held by the server (correct even with a wrong phone clock), section and marking, the question palette (answered, not answered, marked, not visited), mark for review, clear answer, and no feedback until the end.
  - Answers are kept on the phone and checkpointed to the server; the test is submitted automatically when time runs out.
  - The result screen: score, sections, rank, percentile and district rank once published, topics to practise next, and solutions after the window closes.
- **Live quiz (Compete tab):** host a game (5–20 questions, 10–45 s each) or join with a code. The game screen covers:
  - the lobby, with the code to share on WhatsApp and the players joining live
  - countdown, then each question with a timer bar
  - the reveal: right answer, your points and rank, top players
  - the podium
  - Reconnecting resyncs with the server.
- **Challenges and groups (Compete tab):**
  - A challenge sends 10 questions from your exam: a code and a link to share, play once, a scoreboard after. The result screen links to it.
  - Groups show this week's points among friends, with the invite code to share. Create, join and leave groups.
- **Share cards:** a Share button on practice and quiz results, mock-test results, the live podium and challenges; tapping the streak on home shares that too. A sheet shows the card, then the system share menu sends it as a 1080 × 1350 picture (4:5, shown uncropped on WhatsApp status and Instagram) in the app language. On the web preview it uses the browser's share menu or downloads the picture.
  - **Drawn on the phone, not the server** (`src/components/share-card.tsx`, captured with react-native-view-shot): Android's own text shaping gets Assamese right, while server-side SVG renderers (resvg) broke conjuncts and dropped spaces after vowel signs. It also costs the server nothing and works offline.
  - Cards keep the brand's light colours whatever theme the app is in, since they are seen outside it.
- **Plans (paywall):** opened from Me → Plan, a locked mock test, or when the free day's questions run out (any 402 from the API). One comparison of Free / Basic / Pro (limits from the server), Play's own prices in ₹ with any seasonal offer, a buy button per plan, restore purchases, and "manage subscription" (Play's page). Home shows the free questions left today.
  - **Checkout** uses `expo-iap`. The app passes the student's id as `obfuscatedAccountId`, then hands each purchase to the server (`POST /v1/purchases`) and only finishes it on the phone once the server has verified it. Purchases that were paid but never reported (the app closed, no connection) are sent on the next launch.
  - **Have a code?** A field on the paywall (and links like `jagoron://plans?code=ASHA30`, which apply the code once the student is signed in):
    - free-days codes grant the plan at once
    - Play-offer codes mark the plan they apply to, show Play's offer price and check out with that offer
  - The Play install referrer (a creator's link, a campaign) is sent once after install, for creator credit.
  - Guests are asked to sign in with their phone first. The web preview shows plans without a buy button.
  - Real purchases need a Play developer account, products in Play Console and an Android build installed from a Play testing track; the server side is tested against a stand-in for Play.
- **Workout route map** (`src/components/route-map.tsx`): the summary draws the GPS route on a MapLibre map with OpenFreeMap tiles (free, no key; the credit on the map is required). The plain route drawing shows until the map loads, and stays when it can't: no connection, web, Expo Go, or an install without the native module. The live workout screen has no map, to save battery.
- **Compete tab:** leaderboards for today, this week, this month and all time, in Assam or the student's district, block or village, for their exam or all exams, with their own place pinned and last period's top 3. Settings hold the name shown, whether to show it, and the place (district → block → panchayat → village).
- **Result:** right, wrong and skipped counts, points, streak and goal, revise mistakes, a review of every question reached.
- **Me:** totals, revision (due today, mistakes, guesses, saved), settings (languages, reading size, theme incl. sepia, daily goal, exam), phone sign-in.
- **Exam info:** dates, links and countdown for the paper's live recruitment cycles.

## How it holds up on a cheap phone with a bad connection

- **Offline answers.** A finished set is saved on the phone before it is sent. Sets that could not be sent are retried on launch and whenever the app returns. The server keys each set by its id, so a retry never counts twice.
- **Offline practice.** A pack of not-yet-seen questions for the student's paper is kept on the phone and refreshed quietly when it runs low or is a week old. Its size is the student's choice in Settings: 50, 150 (default) or 300 questions.
  - With no connection, practice by paper, subject or topic draws from the pack (a note says so).
  - Questions practised online or offline are marked so the pack doesn't repeat them.
  - Screens keep their last data (cached on the phone for a week), so home and practice open without a connection.
  - The pack is stored in MMKV: a few hundred questions, well under a megabyte, read whole. A local database (op-sqlite) becomes worthwhile only if whole question banks are downloaded.
- **Maths** arrives as SVG drawn by the server and is shown inline (on the text baseline, following the reading size and theme colour) or as its own line, scrolling sideways when wide. One-line previews show it as plain text (¾ → 3/4).
- **No CSS runtime.** Styles come straight from `@examprep/ui-tokens` through a typed theme (`src/lib/theme.tsx`): the same colours, type scale and spacing as the admin panel and website, WCAG-checked.
- **Fonts are bundled.** Noto Sans Bengali is used automatically for any Assamese text (ৰ, ৱ and conjuncts), Inter for Latin.
- **Interface text.** Every string lives in `src/i18n/strings.ts` in both languages; a missing translation is a compile error. **The Assamese wording is a first draft and needs a native speaker's review before release.**

## Running

```bash
pnpm services:up && pnpm db:deploy             # Postgres + Redis
pnpm --filter @examprep/api dev                # API on :4000 (DEV_APP_ORIGIN allows the web preview)
pnpm --filter @examprep/api realtime           # live quizzes on :4100
pnpm --filter @examprep/api worker             # background jobs (tests, leaderboards)
pnpm --filter @examprep/mobile web             # screen preview in a browser on :8091
pnpm --filter @examprep/mobile typecheck
pnpm --filter @examprep/mobile doctor          # expo-doctor
```

## Installing on a phone (APK, outside the Play Store)

The **Android APK** workflow (`.github/workflows/android-apk.yml`) builds a release APK on GitHub's runners (no Android Studio needed), pointed at the qa API (`https://qa-api.189-72-185-45.sslip.io`) unless another URL is given.

1. **Build:** GitHub → Actions → _Android APK_ → Run workflow (or push a tag: `git tag android-v0.1.1 && git push origin android-v0.1.1`). It takes about 20–30 minutes.
2. **Download:** the APK is attached to the pre-release _Android preview N_ (Releases) and kept as a workflow artifact for 30 days.
3. **Install:** open the APK on the phone, allow "Install unknown apps" for the browser or file manager when Android asks, then install. Share the file over WhatsApp or Drive with testers in the same way.
4. **Updates:** each build has a higher version code. With the preview key set up once (`bash apps/mobile/scripts/preview-key.sh`, which saves the key in `~/.examprep-keys` and sets two repository secrets), a new APK installs over the old one and keeps the data. Without it, uninstall the old APK first.

In a sideloaded APK, Play purchases don't work (Play Billing needs an install from a Play testing track); everything else does, including GPS tracking with the screen off once location is allowed "all the time".

On a phone: a development build (`npx eas-cli build --profile development --platform android`, needs an Expo account) or Android Studio's emulator with `pnpm --filter @examprep/mobile android`. Set `EXPO_PUBLIC_API_URL` per build profile.

**Sign-up.** Guests use the app without an account. From their third day of practice the app asks them to save their progress (a card on Home, and a sheet after a 3-day streak or a test result, at most once a day, quiet for a few days after "Not now"). After 7 days of practice, starting anything new needs an account (the API answers 403 `SIGNUP_REQUIRED`); answers already given still save. The days are counted per phone (a hash of the Android ID), so reinstalling doesn't reset them. The numbers are set in the admin panel (Plans → Sign-up asks). "Continue with Google" needs `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` (the OAuth web client id, the same as the API's `GOOGLE_CLIENT_ID`) and a development or release build; without it the app offers email sign-up only.

## Not yet

- Brand: app name "Jagoron", Play package `com.jagoronapp.app` (permanent once uploaded), link scheme `jagoron://`. Logo files live in `assets/brand/`.
