# Stylus

Stylus teaches dead languages by working backwards from the text you want to read. Pick a target text, and Stylus builds a graded path to it, with a coverage metric ("you know 78% of the words in Majjhima 1").

Pāli is the first example language, not the scope. Latin, Ancient Greek, Sanskrit and Akkadian follow.

## Status

Private, pre-build. The current milestone (Pāli lessons 1–3) is built by Colophon's ingestion engine and reviewed in a spreadsheet; the app comes after.

## How it fits together

- **[colophon](https://github.com/stylus-commons/colophon):** the course design studio: the course database with academic sign-in, the ingestion engine that builds candidate lessons from source texts, and a small web/mobile UI where scholars review and correct them.
- **stylus (this repo):** the learner app. It downloads approved lesson packs on request, works offline once cached, and grades answers locally against precomputed answer sets. It never calls an AI.

## Stack

Rust. Code is hosted on GitHub.

- `core/` (`stylus-core`): answer checking. Normalises (NFC, case, punctuation, per-language folds) and grades a response against a Colophon item's precomputed answers. Into the target language, word order is free and each word is checked against its slot, so the app can say "right word, wrong form".
- `app/`: the Tauri 2 app (Android first). `app/ui/` is the interface: language → target text → lessons → exercises, answered with word tiles or the language's in-app keyboard (declared by Colophon per language, so hieroglyphs or cuneiform never depend on the phone's keyboard). `app/src-tauri/` is the Rust shell exposing `grade`.

## Preview builds

Every push to `main` or an `app/*` branch builds a debug-signed APK in GitHub Actions and publishes it as a pre-release named `preview-<run>`. Open the release on an Android phone and install the APK. The app reads Colophon with the publishable key in `app/ui/config.js`. That key is public by design (it ships in every APK) and row-level security lets it read content only; secret keys never go in this repo.

## Rules

- Content is always free. No paywalls, premium lessons or ads.
- Guest mode keeps all progress on the device; an account is never required for content.
- Each lesson pack's licence follows its sources (Pāli packs are CC BY-NC-SA 4.0 via DPD).
