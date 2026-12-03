# Stylus

Stylus teaches dead languages by working backwards from the text you want to read. Pick a target text, and Stylus builds a graded path to it, with a coverage metric ("you know 78% of the words in Majjhima 1").

Pāli is the first example language, not the scope. Latin, Ancient Greek, Sanskrit and Akkadian follow.

## Status

Private, pre-release. Current milestone: Pāli lessons 1–3.

- Lemma frequencies for the Majjhima Nikāya (SuttaCentral text, lemmatised with DPD)
- Sentence templates for lessons 1–3
- A DPD-based morphological verifier that rejects any form it can't parse
- Review of generated items in a spreadsheet

## Layout

| Path | Contents | Licence |
| --- | --- | --- |
| `pipeline/` | Build-time code: frequency counts, templates, verifier | Undecided (AGPL-3.0 or MIT), set before the repo goes public |
| `content/pali/` | Generated Pāli course content | CC BY-NC-SA 4.0, inherited from DPD |

Licences are declared per path in `REUSE.toml`. Upstream sources and their conditions are in `SOURCES.md`.

## Stack

- Rust throughout: pipeline (frequency counts, templates, verifier) and app.
- Everything on GitHub: code, review (Colophon is Git-backed), and published lesson packs (GitHub Pages or Releases).

## Rules

- Content is always free. No paywalls, premium lessons or ads.
- Upstream data (DPD, SuttaCentral) is fetched at build time, never committed.
- No textbook text, vocabulary lists or exercises are copied. Lesson order follows de Silva's *Pali Primer*, with credit.
- AI-proposed sentences are proposals only. They must pass the verifier and scholar review before shipping. AI runs at build time, never in the app.
