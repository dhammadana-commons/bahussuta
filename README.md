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

## Rules

- Content is always free. No paywalls, premium lessons or ads.
- Guest mode keeps all progress on the device; an account is never required for content.
- Each lesson pack's licence follows its sources (Pāli packs are CC BY-NC-SA 4.0 via DPD).
