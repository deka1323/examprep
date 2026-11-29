# Tier-1 exams: official sources, papers and syllabi

Research for loading real data into the local database: ADRE Grade III, ADRE Grade IV and Assam Police Constable (UB/AB). Checked on **24 November 2026**. Every official link below was opened on its official site that day, unless marked otherwise.

**Status:** loaded into the local database by `pnpm db:seed:tier1` on 24 November 2026: sources, recruitment cycles, syllabus drafts (to publish in the admin) and the papers to import (they run once the engine has API keys). Topic weights inside each subject start equal and are refined from the imported papers.

## Summary

| Exam                     | Latest written exam                                                 | Official papers + keys online                                                              | Next cycle                                                                                                   |
| ------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| ADRE Grade III           | 15 Sep 2024 (HSSLC level), 29 Sep 2024 (Degree; HSLC + LMV licence) | **Yes**: booklets still on the server (unlinked); provisional keys in the Internet Archive | Not notified. Results and department allotment done (Oct–Nov 2025)                                           |
| ADRE Grade IV            | 27 Oct 2024 (Paper I HSLC level, Paper II Class VIII level)         | **Yes**: question booklets sets A–F and **final** answer keys                              | Not notified. Results and department allotment done (Oct–Nov 2025)                                           |
| Police Constable (UB/AB) | 6 Apr 2025 (CWT-2025 Paper II, common to UB and AB)                 | **Yes**: question booklets sets A–D and **provisional** answer keys                        | **Open**: advertisement of 5 Dec 2025, 1,052 UB + 663 AB posts; PET/PST and written test dates not announced |

What this means:

- **Every tier-1 paper has an official, keyed copy** we can import as PYQs.
- **Grade III's 2024 papers are official too.** The booklets are still on slrcg3 at their original addresses (only the links were removed), and the provisional keys published for objections are in the Internet Archive's copy of slrcg3. No third-party copies are needed.
- An "ADRE 3.0" is widely expected but **not notified**. Aggregator sites disagree on timing and vacancies ([ASSEB News](https://asseb.org/adre-2026/), [Assam Job Hive](https://assamjobhive.com/adre-3-0-notification-2026/), [Assam Job Alerts](https://assamjobalerts.com/adre)); none of it is confirmed.

## Who runs what

| Body                                          | Exams                                                                          | Official site                                                                                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| State Level Recruitment Commission, Class III | ADRE Grade III                                                                 | [slrcg3.sebaonline.org](http://slrcg3.sebaonline.org/) (run with ASSEB Division-I, formerly SEBA, and the Assam Administrative Staff College) |
| State Level Recruitment Commission, Class IV  | ADRE Grade IV                                                                  | [slrcg4.sebaonline.org](http://slrcg4.sebaonline.org/)                                                                                        |
| State Level Police Recruitment Board (SLPRB)  | Constable (UB/AB), SI, Forester, Forest Guard, Fireman, Jail Warder and others | [slprbassam.in](https://slprbassam.in/)                                                                                                       |
| ASSEB Division-I (formerly SEBA)              | Board of the SLRC portals; textbooks                                           | [site.sebaonline.org](https://site.sebaonline.org/)                                                                                           |

Catalog notes:

- SEBA is now **Assam State School Education Board (ASSEB) Division-I**. The seed's body name "State Level Recruitment Commission, Assam (ADRE)" is fine; its `websiteUrl` should be the two SLRC portals.
- The SLRC portals work only over **plain HTTP**: their HTTPS certificate is issued for another host (`sebamis.sebaonline.org`). Our engine's fetcher accepts `http`, so imports should work; tools that force HTTPS fail.
- **Constable UB and AB sit one common written paper** ("CWT Paper II … for Constable (AB&UB) and equivalent posts"). Our catalog has two exams, each with its own `WRITTEN` paper. Decide: one shared syllabus copied to both, or PYQs imported under one paper and reused.
- **ADRE Grade III's "HSLC level" paper is for driver posts** (HSLC pass plus an LMV driving licence), held with the Degree-level paper on 29 Sep 2024.
- The SLPRB site also lists a **2026 ASI (UB) departmental promotion exam** (ASSEB portal [portal.asseb.in/dpe_assampolice](https://portal.asseb.in/dpe_assampolice/)). It is internal to the police and not a target exam.

## ADRE Grade III

Official notices on [slrcg3.sebaonline.org](http://slrcg3.sebaonline.org/):

| Date       | Document                                                           | Link                                                                                                                                                               |
| ---------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 31-10-2023 | Advertisement, Class III posts                                     | [Class_III_Advertisement_1.pdf](http://slrcg3.sebaonline.org/uploads/Class_III_Advertisement_1.pdf)                                                                |
| 15-07-2024 | **Syllabus / question pattern of the written exam**                | [SLRC_ClassIII_150724_Notice_Written_Exam.pdf](http://slrcg3.sebaonline.org/uploads/SLRC_ClassIII_150724_Notice_Written_Exam.pdf) (410 KB)                         |
| 14-09-2024 | **Marking pattern**                                                | [SLRC_ClassIII_140924_marking_pattern.pdf](http://slrcg3.sebaonline.org/uploads/SLRC_ClassIII_140924_marking_pattern.pdf) (527 KB)                                 |
| 26-08-2024 | Exam-day notice, HSSLC-level posts (15 Sep 2024)                   | [SLRC_ClassIII_260824_exam_day_notice.pdf](http://slrcg3.sebaonline.org/uploads/SLRC_ClassIII_260824_exam_day_notice.pdf)                                          |
| 26-08-2024 | Exam-day notice, Degree level and HSLC + LMV licence (29 Sep 2024) | […BACHELOR_DEGREE_N_DRIVER.pdf](http://slrcg3.sebaonline.org/uploads/SLRC_ClassIII_260824_exam_day_notice.pdf_BACHELOR_DEGREE_N_DRIVER.pdf)                        |
| 26-09-2024 | Objections against the answer key, exam of 15 Sep 2024             | [SLRC_ClassIII_260924_Objection_on_AnswerKey.pdf](http://slrcg3.sebaonline.org/uploads/SLRC_ClassIII_260924_Objection_on_AnswerKey.pdf) (556 KB)                   |
| 07-10-2024 | Objections against the answer key, exam of 29 Sep 2024             | [SLRC_ClassIII_071024_Objection_on_AnswerKey_29092024.pdf](http://slrcg3.sebaonline.org/uploads/SLRC_ClassIII_071024_Objection_on_AnswerKey_29092024.pdf) (585 KB) |
| 06-03-2025 | Provisional results of the written exam                            | [SLRC_ClassIII_06032025_notice_adre_results_iii.pdf](http://slrcg3.sebaonline.org/uploads/SLRC_ClassIII_06032025_notice_adre_results_iii.pdf)                      |
| 09-10-2025 | Final results                                                      | [SLRC_ClassIII_09102025_Notice_95_declarationofresults.pdf](http://slrcg3.sebaonline.org/uploads/SLRC_ClassIII_09102025_Notice_95_declarationofresults.pdf)        |
| 03-11-2025 | Allotment of departments                                           | [SLRC_ClassIII_03112025_NOTICE_NO_97_allotmentofdeptts.pdf](http://slrcg3.sebaonline.org/uploads/SLRC_ClassIII_03112025_NOTICE_NO_97_allotmentofdeptts.pdf)        |

Previous-year papers (found through the Internet Archive's index of slrcg3; SLRC's notices of 25 Sep and 5 Oct 2024 say all 6 sets and their keys were published):

| Paper                                          | Question booklet, set A (live on slrcg3, unlinked)                                                    | Provisional key, set A (Internet Archive copy of slrcg3)                                                                      |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Paper 3, HSSLC level (15 Sep 2024)             | [15092024_Set_A.pdf](http://slrcg3.sebaonline.org/15092024files/15092024_Set_A.pdf) (1.3 MB)          | [AK_15092024/p3_a.pdf](https://web.archive.org/web/20240929013612id_/http://slrcg3.sebaonline.org/AK_15092024/p3_a.pdf)       |
| Paper 4, Bachelor's degree level (29 Sep 2024) | [29092024_P4_Set_A.pdf](http://slrcg3.sebaonline.org/29092024_PAPER_4/29092024_P4_Set_A.pdf) (592 KB) | [AK_P4_29092024/p4_a.pdf](https://web.archive.org/web/20241009220812id_/http://slrcg3.sebaonline.org/AK_P4_29092024/p4_a.pdf) |
| Paper 5, HSLC level, driver (29 Sep 2024)      | [29092024_P5_Set_A.pdf](http://slrcg3.sebaonline.org/29092024_PAPER_5/29092024_P5_Set_A.pdf) (365 KB) | [AK_P5_29092024/p5_a.pdf](https://web.archive.org/web/20241009043203id_/http://slrcg3.sebaonline.org/AK_P5_29092024/p5_a.pdf) |

Only provisional keys were published; final keys were not found. The **2022 (ADRE 1.0) papers III, IV and V** (set A) are also in the archive ([III](https://web.archive.org/web/20231003034140id_/http://slrcg3.sebaonline.org/files/SLRC_Paper_III_SET_A.pdf), [IV](https://web.archive.org/web/20231003050243id_/http://slrcg3.sebaonline.org/files/SLRC_Paper_IV_SET_A.pdf), [V](https://web.archive.org/web/20230702073321id_/http://slrcg3.sebaonline.org/files/SLRC_Paper_V_SET_A.pdf)), without keys and with their levels unconfirmed, so they go to the reference library only.

Third-party copies exist too ([Adda247](https://adda247.com/exams/assam/adre-question-paper-2024), [Assam Job Alerts](https://assamjobalerts.com/2024/09/adre-question-paper-answer-key.html), [Learnspot Assam](https://learnspotassam.blogspot.com/2024/09/adre-2024-official-question-papers.html)) but are no longer needed.

## ADRE Grade IV

Official notices on [slrcg4.sebaonline.org](http://slrcg4.sebaonline.org/):

| Date       | Document                                            | Link                                                                                                                                                  |
| ---------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 31-10-2023 | Advertisement, Class IV posts                       | [Class_IV_Advertisement_1.pdf](http://slrcg4.sebaonline.org/uploads/Class_IV_Advertisement_1.pdf)                                                     |
| 15-07-2024 | **Syllabus / question pattern of the written exam** | [SLRC_ClassIV_150724_Notice_Written_Exam.pdf](http://slrcg4.sebaonline.org/uploads/SLRC_ClassIV_150724_Notice_Written_Exam.pdf) (222 KB)              |
| 02-10-2024 | Notice regarding the written exam                   | [SLRC_ClassIV_021024_Notice_Written_Examination.pdf](http://slrcg4.sebaonline.org/uploads/SLRC_ClassIV_021024_Notice_Written_Examination.pdf) (1 MB)  |
| 14-11-2024 | Objections against the answer key                   | [SLRC_ClassIV_141124_notice_ojection_on_answerkey.pdf](http://slrcg4.sebaonline.org/uploads/SLRC_ClassIV_141124_notice_ojection_on_answerkey.pdf)     |
| 13-10-2025 | Final results                                       | [SLRC_ClassIV_13102025_notice_result_2025.pdf](http://slrcg4.sebaonline.org/uploads/SLRC_ClassIV_13102025_notice_result_2025.pdf)                     |
| 04-11-2025 | Allotment of departments                            | [SLRC_ClassIV_04112025_notice_allocation_department.pdf](http://slrcg4.sebaonline.org/uploads/SLRC_ClassIV_04112025_notice_allocation_department.pdf) |

Previous-year papers, exam of **27 Oct 2024** (official; sets A–F hold the same questions in a different order, so set A is enough):

| Paper                            | Question booklet, set A                                                                           | **Final** answer key, set A                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Paper I, HSLC-level posts        | [271024_P1_SET_A.pdf](http://slrcg4.sebaonline.org/27102024_1_files/271024_P1_SET_A.pdf) (462 KB) | [27102024_P1_SET_A.pdf](http://slrcg4.sebaonline.org/FINALAK_27102024_P1/27102024_P1_SET_A.pdf) (18 KB) |
| Paper II, Class VIII-level posts | [271024_P2_SET_A.pdf](http://slrcg4.sebaonline.org/27102024_2_files/271024_P2_SET_A.pdf) (1.4 MB) | [27102024_P2_SET_A.pdf](http://slrcg4.sebaonline.org/FINALAK_27102024_P2/27102024_P2_SET_A.pdf) (18 KB) |

Sets B–F follow the same pattern (`…_SET_B.pdf` … `…_SET_F.pdf`). Paper I is a small file and probably has a text layer; Paper II at 1.4 MB may be scanned, which transcribes less reliably.

## Assam Police Constable (UB/AB)

Current cycle on [slprbassam.in](https://slprbassam.in/):

| Date       | Reference                             | Document                                                                                                                                                                                                                                          |
| ---------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 05-12-2025 | SLPRB/REC/CONST (AB & UB)/727/2025/94 | **Advertisement: 1,052 Constable (UB) + 663 Constable (AB)** ([PDF](<https://slprbassam.in/pdf/Notice2025/05122025/Advertisement-Constable-(AB-UB).pdf>)). Holds the eligibility, the selection process and very likely the written-test syllabus |
| 16-01-2026 | …/727/2025/Vol-I/113                  | Application period extended; edit window ([PDF](https://slprbassam.in/pdf/Notice2026/16012026/extension_notice-16012026.pdf))                                                                                                                     |
| 19-01-2026 | …/727/2025/Vol-I/116                  | Upper age limit raised; last date brought forward ([PDF](https://slprbassam.in/pdf/Notice2026/19012026/Notice_and_Corrigendum.pdf))                                                                                                               |
| 07-02-2026 | …/727/2025/Vol-I/117                  | Edit window ([PDF](https://slprbassam.in/pdf/Notice2026/07022026/notice_various_posts-edit.pdf))                                                                                                                                                  |
| 26-02-2026 | …/727/2025/Vol-I/126                  | Edit window ([PDF](https://slprbassam.in/pdf/Notice2026/26022026/notice_reg_edit_option.pdf))                                                                                                                                                     |

The PET, PST, written-test and viva dates are **not announced**; the advertisement says they will be published on slprbassam.in. Trackers agree nothing is out yet ([Notifyhere](https://notifyhere.com/assam-police-constable-ub-ab-recruitment-2026/), [Assam Job Zone](https://assamjobzone.com/assam-police-admit-card/)).

Previous cycle (advertisement 617/2023, 1,645 posts): PET results in March 2025, then the **Combined Written Test (CWT-2025) Paper II on 6 April 2025** for Constable (AB & UB) and equivalent posts. Official booklets and keys (sets A–D, the same questions in a different order):

| Set | Question booklet                                                                                                                                 | Provisional answer key                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | [Question-Booklet-Set-A-(CWT-2025-Paper-II).pdf](<https://slprbassam.in/pdf/Notice2025/14042025/Question-Booklet-Set-A-(CWT-2025-Paper-II).pdf>) | [Provisional-Ans-Key-Set-A -(CWT-2025-Paper-II).pdf](<https://slprbassam.in/pdf/Notice2025/14042025/Provisional-Ans-Key-Set-A%20-(CWT-2025-Paper-II).pdf>) |

Only a **provisional** key is published, not a final one, so a few keyed answers may have been changed after objections. Import it with that noted; the engine's blind solve will flag disagreements for review.

**2019 written test** (two sessions with different questions; coaching sites such as [Adda247](https://www.adda247.com/exams/assam/assam-police-constable-previous-year-papers/) and [Testbook](https://testbook.com/assam-police-constable/previous-year-papers) call them "2020 Set 1 / Set 2", but SLPRB's server dates the files 17 Aug 2019). Old pattern: 50 questions × 2 marks with negative marking. Series A–D of a session are the same questions reordered, so series A is imported. Both are queued.

| Session             | Booklet, series A                                                      | Key                                                                                                                                                            |
| ------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Morning ("Set 1")   | [pdf/morning/Q1-A.pdf](https://slprbassam.in/pdf/morning/Q1-A.pdf)     | [CCE19019.pdf](https://slprbassam.in/pdf/CCE19019.pdf) (19 Aug 2019; the first key was [Morning Session.pdf](https://slprbassam.in/pdf/Morning%20Session.pdf)) |
| Afternoon ("Set 2") | [pdf/afternoon/Q2-A.pdf](https://slprbassam.in/pdf/afternoon/Q2-A.pdf) | [Afternoon Session.pdf](https://slprbassam.in/pdf/Afternoon%20Session.pdf)                                                                                     |

The "5 Jan 2025 Paper-I" Testbook lists as a Constable paper is the Sub-Inspector written test (SLPRB's notice of 28 Feb 2025).

Other tier-2 papers on the same page, for later:

- **SI (UB/AB), APRO SI (Comm.), Asstt. Deputy Controller Civil Defence**: CWT-2025 Paper I of 5 Jan 2025, question papers sets A–D with **final** keys ([set A](https://slprbassam.in/pdf/Notice2025/28022025/question_paper_Set-A.pdf), [key A](https://slprbassam.in/pdf/Notice2025/28022025/final_anskey-Set_A.pdf)).
- The open 2026 campaign also covers 211 Forester Grade-I, 504 Forest Guard, 74 Game Watcher, 405 AFPF Constable, 337 Fireman, 138 Jail Warder and more ([advertisement list](https://slprbassam.in/)).

## Syllabi and patterns

From the official notices, read in full. All papers are offline, on OMR sheets, with one correct option per question; choosing more than one option counts as wrong.

### ADRE Grade III (notice SLRC-G-III/91/Advertisement/2023/11, 15 Jul 2024; marking notice …/2023/35, 14 Sep 2024)

| Section                                    |          Degree level |   HSSLC level | HSLC level (driver) |
| ------------------------------------------ | --------------------: | ------------: | ------------------: |
| Social Studies                             |                    30 |            30 |                  20 |
| General Knowledge                          |                    35 |            30 |                  30 |
| Logical Reasoning and Mental Ability       |                    20 |            20 |                  20 |
| General Mathematics                        |                    30 |            35 |                  30 |
| General English                            |                    10 |            35 |                  30 |
| Reading Comprehension and English Language | 25 (**2 marks each**) |             — |                   — |
| Road Transport                             |                     — |             — |                  20 |
| **Questions / marks**                      |         **150 / 175** | **150 / 150** |       **150 / 150** |

- 3 hours. Question counts per section are "indicative and approximate"; the total is always 150.
- **Negative marking: ¼ of the question's marks** (−0.25 for 1-mark questions, −0.50 for 2-mark ones).
- Languages: **Assamese, Bengali, English, Bodo, Hindi**.
- 2024 dates: HSSLC level 15 Sep (10:30–13:30); Degree level 29 Sep (09:00–12:00); HSLC (driver) 29 Sep (13:30–16:30).
- Shortlisted candidates then take a skill test and other tests worth 25 marks.
- No topic-level syllabus is published: only the section names.

### ADRE Grade IV (notice of 15 Jul 2024; written-exam notice SLRC-G-IV/…/2023-24/01/57, 27 Sep 2024)

|                | Paper I: HSLC (Class X) passed, incl. HSLC + ITI (Wireman, Electrician, Fitter, Welder, Machinist, Electronics Mechanic) | Paper II: read up to Class VIII                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Syllabus level | In line with the **HSLC exam of SEBA (now ASSEB)**                                                                       | In line with the **Elementary School Pass Level exam of SCERT** |
| 2024 date      | 27 Oct, 09:00–11:30                                                                                                      | 27 Oct, 13:30–16:00                                             |

Both papers: subjects **English, Social Studies, Mathematics, General Knowledge, Mental Ability and Logical Reasoning**; **135 questions × 1 mark = 135**, 2 h 30 min, **−0.25 per wrong answer**; languages Assamese, Bengali, English, Bodo, Hindi. Shortlisting 1:2 against vacancies for an interview or skill test worth 15 marks. **No per-subject question counts are published**: they have to come from the 2024 papers.

### Assam Police Constable UB and AB (advertisement SLPRB/REC/CONST (AB & UB)/727/2025/94, 5 Dec 2025)

- **Written test, common to UB and AB:** 100 multiple-choice questions, **½ mark each = 50 marks**, **no negative marking**, OMR sheet, "questions of the level of class IX and X".
- Subjects (no counts given): **Elementary Arithmetic; General English; Logical reasoning / Mental ability; Assam's History, Geography, Polity, Economy; General Awareness / General Knowledge and current affairs**.
- Languages: **Assamese, Bodo, Bengali, English** (no Hindi).
- Order of stages: PET (+ medical) → PST → written test (5 × posts per category called, by PET marks) → viva (2 × posts called, by PET + written).
- Final merit: UB = PET 40 + written 50 + viva 5 + academic 5 (HS marks: 45–59.99% → 2, 60–74.99% → 3, 75%+ → 5) = 100. AB male = PET 60 + written 50 + viva 5 = 115. AB female = PET 40 + written 50 + viva 5 = 95.
- Eligibility: 18–25 on 1 Jan 2026 (born 1 Jan 2001 – 1 Jan 2008); relaxation SC/ST +5, OBC/MOBC +3; UB needs HS (Class XII), AB needs HSLC (Class X); permanent resident of Assam; must speak Assamese or another state language.
- Applications were open 16 Dec 2025 – 16 Jan 2026 (later extended, and the upper age limit was raised by the notice of 19 Jan 2026).
- PET (male, 3200 m in ≤ 14 min for any marks; long jump ≥ 335 cm; AB males also ≥ 4 chin-ups) and PET (female, 1600 m in ≤ 8 min; long jump ≥ 244 cm) are scored; worth showing in exam info.

### How the official sections map to our subjects and topics

| Official section                                            | Our subject / topics                                                                    | Gap                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Social Studies (ADRE III, IV)                               | GK → `indian-history`, `indian-geography`, `indian-polity`, `indian-economy`, `assam-*` | **No "Social Studies" subject.** ADRE marks it separately from GK, so syllabi can't show "30 Social Studies + 35 GK" without one. Proposal: add a `SOCIAL_STUDIES` subject (history, geography, polity, economics at HSLC level) and keep GK for general awareness, Assam GK and static GK. |
| General Knowledge                                           | GK, CURRENT_AFFAIRS, GENERAL_SCIENCE                                                    | General science has no section of its own in any tier-1 paper: it is asked within GK and Social Studies. Keep the subject; give it weight inside GK.                                                                                                                                        |
| Logical Reasoning and Mental Ability                        | REASONING                                                                               | Non-verbal (figure) questions can't be transcribed yet.                                                                                                                                                                                                                                     |
| General Mathematics / Elementary Arithmetic                 | MATHS                                                                                   | Fits.                                                                                                                                                                                                                                                                                       |
| General English; Reading Comprehension and English Language | ENGLISH (`comprehension` included)                                                      | Fits. Degree-level comprehension questions carry 2 marks: needs per-question marks in the pattern (the schema's sections can hold that).                                                                                                                                                    |
| Road Transport (ADRE III driver)                            | —                                                                                       | **New subject needed**: traffic rules and road signs, Motor Vehicles Act basics, licensing, vehicle parts and maintenance, first aid and road safety.                                                                                                                                       |
| Assam's History, Geography, Polity, Economy (Constable)     | GK → `assam-history`, `assam-geography`, `assam-polity-economy`                         | Fits.                                                                                                                                                                                                                                                                                       |
| (none)                                                      | ASSAMESE, COMPUTER                                                                      | **Neither is in any tier-1 written syllabus.** Keep them for later exams; leave them out of these syllabi.                                                                                                                                                                                  |

Topic weights: ADRE III's section counts give subject weights directly. Grade IV and Constable publish none, so their weights come from counting the topics in the 2024 and 2025 papers once imported.

## Question booklets: what the engine will see

Checked on ADRE Grade IV Paper I, set A (72 pages):

- **Every question is printed five times**: English, Assamese, Bengali, Bodo and Hindi, one after another. So each official paper gives us exact **English–Assamese pairs written by the examiners**, the best possible material for natural Assamese.
- **The Indic text uses legacy (non-Unicode) fonts.** Its embedded text comes out as garbage (no Assamese characters were extracted), while English extracts cleanly. Claude reads PDF pages as images too, so it can read the Assamese, but the transcription prompt must say to **ignore the garbled text layer and read Indic scripts from the page image**, and the Assamese output needs a spot check. A converter from the common legacy Assamese fonts to Unicode is a possible later improvement.
- **72 pages for 135 questions**: sending the whole paper with every batch of 25 is expensive (about 6 calls × 70 pages). Two engine changes cut that: cache the document between batches, and send only the pages a batch covers.
- Only Assamese and English need transcribing; the Bengali, Bodo and Hindi versions can be skipped (or kept for later).

## Sources to watch

To replace the two sample rows (`SLPRB notices (sample)`, `SEBA textbooks (sample)`) and the test cycle "Constable (UB) 2027". All were reachable, and their `robots.txt` allows crawling unless noted.

| Name                                  | Kind               | URL                            | Trust | Check every | Why                                                                 |
| ------------------------------------- | ------------------ | ------------------------------ | ----- | ----------- | ------------------------------------------------------------------- |
| SLRC Class III notices                | `OFFICIAL`         | http://slrcg3.sebaonline.org/  | 1.0   | 6 h         | ADRE Grade III notices, keys, results (HTTP only)                   |
| SLRC Class IV notices                 | `OFFICIAL`         | http://slrcg4.sebaonline.org/  | 1.0   | 6 h         | ADRE Grade IV notices, papers, keys                                 |
| SLPRB recruitment notices             | `OFFICIAL`         | https://slprbassam.in/         | 1.0   | 6 h         | Constable (and tier-2) notices, papers, keys                        |
| ASSEB Division-I notifications        | `OFFICIAL`         | https://site.sebaonline.org/   | 0.9   | 1 day       | The board behind the SLRC portals; links to new recruitment portals |
| Assam State Portal                    | `GOVERNMENT_PRESS` | https://assam.gov.in/          | 0.9   | 1 day       | ADRE announcements have appeared here; state facts                  |
| DIPR Assam (press releases)           | `GOVERNMENT_PRESS` | https://dipr.assam.gov.in/     | 0.9   | 1 day       | Schemes, appointments, state news for current affairs               |
| Chief Minister of Assam               | `GOVERNMENT_PRESS` | https://cm.assam.gov.in/       | 0.85  | 1 day       | Recruitment announcements usually come from the CM first            |
| Finance Department, Assam             | `GOVERNMENT_PRESS` | https://finance.assam.gov.in/  | 0.9   | 7 days      | State budget: schemes and figures                                   |
| Directorate of Economics & Statistics | `GOVERNMENT_PRESS` | https://des.assam.gov.in/      | 0.9   | 30 days     | Economic Survey of Assam, statistical handbook                      |
| Press Information Bureau              | `GOVERNMENT_PRESS` | https://pib.gov.in/            | 0.9   | 1 day       | National current affairs                                            |
| The Assam Tribune                     | `NEWS`             | https://assamtribune.com/      | 0.7   | 1 day       | Assam current affairs                                               |
| The Sentinel Assam                    | `NEWS`             | https://www.sentinelassam.com/ | 0.7   | 1 day       | Assam current affairs                                               |
| Northeast Now                         | `NEWS`             | https://nenow.in/              | 0.6   | 1 day       | North-east coverage                                                 |

Left out because their `robots.txt` disallows all crawling: Asomiya Pratidin (`asomiyapratidin.in`) and Pratidin Time (`pratidintime.com`). Both would be valuable Assamese sources; ask them for permission or a feed.

## Textbooks: facts and Assamese wording

The official ASSEB textbook index is [sebaonline.org/textbooks/textbooks.htm](https://www.sebaonline.org/textbooks/textbooks.htm), with free PDFs for Classes IX–X in Assamese and English medium. The written exams' GK, science and maths are pitched at this level (HSLC), and the Assamese editions are the best source of standard Assamese terms for the glossary. Use them for the **fact base** (kind `TEXTBOOK`), not as questions.

| Subject                      | English medium                                                                                                                                                                                                                                                                                                                      | Assamese medium                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| History, Class IX            | [History Part-I](https://site.sebaonline.org/textbooks/class-9/Social%20Science%20English%20History%20Part-I%20Class%20IX.pdf)                                                                                                                                                                                                      | [Itihash Part I](https://site.sebaonline.org/textbooks/class-9/Social%20Science%20Assamese%20Itihash%20Part%20I%20Class%20IX.pdf)                                                                                                                                                                                                                                                                                             |
| History, Class X             | [History Part-I](https://site.sebaonline.org/textbooks/class-10/SocialScience%20English%20History%20Part-I%20Class%20X.pdf)                                                                                                                                                                                                         | [Itihas Part-I](https://site.sebaonline.org/textbooks/class-10/Social%20Science%20Assamese%20Itihas%20Part-I%20Class%20X.pdf)                                                                                                                                                                                                                                                                                                 |
| Geography, Class IX          | [Geography Part-II](https://www.sebaonline.org/textbooks/updated/24_SSc_P_II_Geography_IX_Eng.pdf)                                                                                                                                                                                                                                  | [Bhugol Part-II](https://www.sebaonline.org/textbooks/updated/34_ssc_pt-ii_bhugol_ix_ass_2024_bobby.pdf)                                                                                                                                                                                                                                                                                                                      |
| Geography, Class X           | [Geography Part-II](https://www.sebaonline.org/textbooks/updated/25_SSc_P_II_Geography_X_English.pdf)                                                                                                                                                                                                                               | [Bhugol Part-II](https://www.sebaonline.org/textbooks/updated/6_ssc_ii_bhugol_x_ass_24_bobby.pdf)                                                                                                                                                                                                                                                                                                                             |
| Polity and economics, IX / X | [Part-III IX](https://www.sebaonline.org/textbooks/updated/22_S.Sc.Pt_III_IX_Eng_FM_25.pdf), [Part-III X](https://www.sebaonline.org/textbooks/updated/23_S.Sc.Pt_III_X_ENGLISH_Priyanka_25.pdf)                                                                                                                                    | [Part-III IX](https://www.sebaonline.org/textbooks/updated/4_S.Sc.P_III_IX_Ass_25_Jigyas.pdf), [Rajniti aru Arthabijnan X](https://www.sebaonline.org/textbooks/updated/5_Rajniti%20Aru%20Arth.%20Bijnan_X_Ass.pdf)                                                                                                                                                                                                           |
| General science, IX / X      | [Science IX](https://www.sebaonline.org/textbooks/class-9/General%20Science_Bigyan_Class%20IX.pdf), [Science X](https://site.sebaonline.org/textbooks/class-10/General%20Science_Eng_Class%20X.pdf)                                                                                                                                 | [Bigyan IX](https://site.sebaonline.org/textbooks/class-9/General%20Science_Bigyan_Assamese_Class%20IX.pdf), [Bigyan X](https://site.sebaonline.org/textbooks/class-10/General%20Science_Assamese_Class%20X.pdf)                                                                                                                                                                                                              |
| Mathematics, IX / X          | [Maths IX](https://www.sebaonline.org/textbooks/updated/20_Maths_IX_Eng_25_City.pdf), [Maths X](https://www.sebaonline.org/textbooks/updated/21_Maths_X_English_25_Partha_Final.pdf)                                                                                                                                                | [Ganit IX](https://www.sebaonline.org/textbooks/updated/2_Ganit_IX_Ass_25_Partha_final.pdf), [Ganit X](https://www.sebaonline.org/textbooks/updated/3_Ganit_Class%20X_Ass.pdf)                                                                                                                                                                                                                                                |
| Assamese language            |                                                                                                                                                                                                                                                                                                                                     | [Asomiya Byakaran Jyoti IX–X](https://www.sebaonline.org/textbooks/class-9/ASSAMESE%20MIL_Asomiya%20Byakaran%20Jyoti_Assamese_Class%20IX-X.pdf) (grammar), [Asomiya Sahitya Chayanika IX](https://site.sebaonline.org/textbooks/class-9/MIL_Assamese_Asomiya%20Sahitya%20Chayanika_Class%20IX.pdf), [X](https://site.sebaonline.org/textbooks/class-10/MIL_Assamese_Asomiya%20Sahitya%20Chayanika_Class%20X.pdf) (literature) |
| English language             | [Beehive IX](https://site.sebaonline.org/textbooks/class-9/English_Beehive%20Class%20IX.pdf)                                                                                                                                                                                                                                        |                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Computer                     | [Introduction to Computer Science IX](<https://www.sebaonline.org/textbooks/class-9/Computer%20Science%20(E)_An%20Introduction%20to%20Computer%20Science_English_Class%20IX.pdf>), [X](<https://www.sebaonline.org/textbooks/class-10/Computer%20Science%20(E)_Building%20Concept%20in%20Computer%20Science_English_Class%20X.pdf>) |                                                                                                                                                                                                                                                                                                                                                                                                                               |

ASSEB also publishes official **sample questions** (English, maths, science, social science) on the same page: good `OFFICIAL` reference-library material for the HSLC level.

The site states its material is copyright-protected, so these books feed the fact base and glossary; nothing is reproduced to students.

## Import plan

Queued in the local database by `pnpm db:seed:tier1`. The imports run once the API keys are in `pipeline/.env` (`uv run examprep-engine import-pyqs`, then `import-references`).

| What                                                        | Previous-year papers (practice, via review) | Reference library (style) | Key         | Est. cost\*                 |
| ----------------------------------------------------------- | ------------------------------------------- | ------------------------- | ----------- | --------------------------- |
| ADRE III 2024: HSSLC, degree and driver papers (set A)      | ADRE_G3 / HS, GRADUATE, HSLC (2024)         | yes                       | provisional | ~$2 each                    |
| ADRE IV 2024: Paper I and Paper II (set A)                  | ADRE_G4 / HSLC, CLASS_8 (2024)              | yes                       | **final**   | ~$2–3 each                  |
| Constable CWT-2025 Paper II (set A)                         | AP_CONSTABLE_UB / WRITTEN (2025)            | yes                       | provisional | ~$1–2                       |
| ADRE III 2022: papers III, IV, V (set A)                    | —                                           | yes (no paper set)        | none        | ~$1 each                    |
| 21 sources (13 on; 8 ASSEB textbooks off until switched on) | Sources                                     |                           |             | Ongoing; ~$2–4 per textbook |

\*Booklets run to about 70 pages (five languages); the engine reads only each batch's pages and caches documents. Total for all papers: roughly $25–35.

## What's done and what's left

Done:

- Engine: documents cached; each batch reads only its pages; only English and Assamese transcribed, Assamese read from the page image; long textbooks read 30 pages at a time.
- Catalog: **Social Studies** and **Road Transport** subjects; GK's four India topics (history, geography, polity, economy) switched off in favour of Social Studies; ADRE III's HSLC paper renamed "HSLC level (driver posts)".
- `pnpm db:seed:tier1`: 21 sources, 4 cycles (ADRE III and IV 2024, completed; Constable UB and AB 2025–26, applications closed) with their dates, **7 syllabus drafts**, 6 previous-year imports and 9 reference collections queued.

Left:

1. **Publish the syllabus drafts** in the admin (Syllabus page), after a look. Constable UB's draft is version 2: publishing it archives the old sample version 1.
2. **Add the API keys** to `pipeline/.env` and run the imports, then review the PYQ drafts in the review queue.
3. **Refine topic weights** from the imported papers' topic counts (the reference library's Coverage tab), especially for Grade IV and Constable, which publish no counts.
4. Switch on the textbook sources when the budget allows.
5. Two leftovers from earlier sample data in the local database: two fact-base entries citing `example.org` (one verified). Delete or re-source them.
