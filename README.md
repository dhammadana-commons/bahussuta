<p align="center"><img src="app/ui/brand/dhammadana-logo.svg" width="180" alt="Dhammadāna logo: the Dhamma wheel over an open book in an open hand"></p>

# Bahussuta

[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC%20BY--NC--SA%204.0-lightgrey.svg)](https://creativecommons.org/licenses/by-nc-sa/4.0/)

> **About AI.** The code in this repository was written largely with an AI coding assistant (Claude), directed and reviewed by a human maintainer. Some course text (lesson explanations, sentence templates, some glosses) was drafted with it too, and stays a proposal until a scholar reviews it. The exercises themselves are computed by deterministic rules from dictionaries (for Pāli, the Digital Pāḷi Dictionary) and the texts, SuttaCentral's texts are never sent to a language model, and no AI runs in the apps. Full details, and how to raise a concern: [AI-USE.md](https://github.com/dhammadana-commons/sangiti/blob/main/AI-USE.md).

*Bahussuta* (Pāli: "one who has heard much", learned in the Dhamma) is a free app for learning to read the Buddhist scriptures in their own languages. It is part of **Dhammadāna**, the gift of the Dhamma: every lesson is free, with no ads, paywalls or premium tiers.

Bahussuta works backwards from the text you want to read. Pick a text, and it builds a graded path to it, with a coverage metric ("you know 78% of the words in the Majjhima Nikāya").

Pāli comes first: the Majjhima Nikāya now, then the other Nikāyas one by one. The structure is multilingual so Buddhist texts in Sanskrit (the Bodhicaryāvatāra is next), Classical Chinese and Tibetan can follow.

## How it fits together

- **[sangiti](https://github.com/dhammadana-commons/sangiti):** *Saṅgīti*, the communal recitation where the canon was checked together. The course database with academic sign-in, the ingestion engine that builds candidate lessons from source texts, and a small web UI where scholars review and correct them.
- **bahussuta (this repo):** the learner app. It downloads approved lesson packs on request, works offline once cached, and grades answers locally against precomputed answer sets. It never calls an AI.

## Stack

Rust. Code is hosted on GitHub.

- `core/` (`bahussuta-core`): answer checking. Normalises (NFC, case, punctuation, per-language folds) and grades a response against a Saṅgīti item's precomputed answers. Into the target language, word order is free and each word is checked against its slot, so the app can say "right word, wrong form".
- `app/`: the Tauri 2 app (Android first). `app/ui/` is the interface: language → target text → lessons → exercises, answered with word tiles or the language's in-app keyboard (declared by Saṅgīti per language, so Devanāgarī or other scripts never depend on the phone's keyboard). `app/src-tauri/` is the Rust shell exposing `grade`.

## Preview builds

Every push to `main` or an `app/*` branch builds a debug-signed APK in GitHub Actions and publishes it as a pre-release named `preview-<run>`. Open the release on an Android phone and install the APK. The app reads Saṅgīti with the publishable key in `app/ui/config.js`. That key is public by design (it ships in every APK) and row-level security lets it read content only; secret keys never go in this repo.

## Brand

Colours, logo and icons come from the Dhammadāna brand kit in Saṅgīti ([docs/brand.md](https://github.com/dhammadana-commons/sangiti/blob/main/docs/brand.md)). `app/ui/style.css` copies its theme values; the app icons in `app/src-tauri/icons/` and `app/app-icon.*` are its exports (regenerate with `npx tauri icon app-icon.png`, then copy the kit's `icons/android/` PNGs over Tauri's so the adaptive icon keeps the logo inside the safe zone).

## Rules

- Content is always free. No paywalls, premium lessons or ads.
- Guest mode keeps all progress on the device; an account is never required for content.
- Each lesson pack's licence follows its sources (Pāli packs are CC BY-NC-SA 4.0 via DPD).

## Learning path and reviews

- Lessons form a path, in Saṅgīti's `sort` order: each opens once the one before it is
  passed at 80% in a session. Script lessons (letters to sounds, declared by the language
  pack) sit on the same path, just before the grammar lesson they prepare for.
- Every lesson teaches before it tests: the lesson's notes and paradigm tables, its new
  words (or letters) as flashcards, then a matching round, then the exercises. Each step
  can be skipped; "Straight to practice" appears once a lesson has been done.
- The path ends with the course credit, including the grammar whose lesson order it follows.
- Every answer updates a spaced-repetition record for that exercise, kept on the device
  (SM-2 style: correct pushes the next review to 1 day, 3 days, then interval × ease;
  a miss brings it back in 10 minutes). Lesson sessions mix in up to four due reviews
  from earlier lessons; the Review button runs due exercises only. A missed exercise
  also comes back once at the end of the session.
- Curricula are cached on the device after the first load, so opened courses work offline.
- The language and text lists come from Saṅgīti a page at a time, with search across
  language names and text titles (ignoring diacritics: "nikaya" finds the Nikāyas).

## Navigation

Every screen is a browser-history step, so Android's back button walks back through
exercise, lesson, path, text and language, and only leaves the app from the language list.
Within a lesson's notes it steps back a page; mid-session it asks before leaving.

## Report a problem

The ⚑ button on every screen sends a report: the learner picks a kind (content, app,
other) and types what's wrong. The app adds what was on screen (language, text, lesson,
exercise id, prompt, expected answer, the learner's answer) and nothing personal: no
account, device id or address. Reports queue on the device (`reports:queue`) and go to
Saṅgīti's write-only `reports` table when online; an Action in sangiti files them as
GitHub issues (sangiti `docs/reports.md`).

## Licence

[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC%20BY--NC--SA%204.0-lightgrey.svg)](https://creativecommons.org/licenses/by-nc-sa/4.0/)

Copyright © 2026 Dhammadāna Commons contributors. Code and content are licensed under [Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International](LICENSE) (CC BY-NC-SA 4.0), unless `REUSE.toml` declares otherwise for a path. That means anyone may use, share and adapt this work for non-commercial purposes, with attribution, under the same licence. CC BY-NC-SA is not an OSI open-source licence; that is deliberate.

**Dhammadāna.** These tools and courses are a gift of the Dhamma, and the Dhamma is not for sale. Please do not clone them into a paid product: the licence forbids it, and so does the spirit in which they are given.

**Attribution.** Credit "Dhammadāna Commons contributors" with a link to this repository, plus the upstream sources listed in [SOURCES.md](https://github.com/dhammadana-commons/sangiti/blob/main/SOURCES.md) where you reuse course content.

Contributions are welcome under the same licence, with a DCO sign-off: see [CONTRIBUTING.md](CONTRIBUTING.md).
