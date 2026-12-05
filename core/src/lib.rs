//! Answer checking for Bahussuta. Items come from Saṅgīti with precomputed answer sets, so
//! grading is local and deterministic: normalise, then compare. No AI, no network.

use serde::{Deserialize, Serialize};

// Item and InputRules deserialise from Colophon rows; Grade goes back to the UI.
use std::collections::BTreeMap;
use unicode_normalization::UnicodeNormalization;

/// How a language compares answers: extra character folds on top of NFC, lowercasing and
/// dropping punctuation (from the language's `input.fold` in Colophon).
#[derive(Debug, Clone, Default, Deserialize)]
pub struct InputRules {
    #[serde(default)]
    pub fold: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Slot {
    pub form: String,
    #[serde(default)]
    pub accepted_forms: Vec<String>,
    #[serde(default)]
    pub english: String,
    #[serde(default)]
    pub headword: String,
    #[serde(default)]
    pub features: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Item {
    pub direction: String,
    pub answer: String,
    #[serde(default)]
    pub accepted_answers: Vec<String>,
    #[serde(default)]
    pub tiles: Vec<String>,
    #[serde(default)]
    pub slots: Vec<Slot>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct WordResult {
    pub expected: String,
    /// What the learner gave for this word, if anything matched it.
    pub given: Option<String>,
    pub ok: bool,
    /// "right word, wrong form", "missing", …
    pub note: Option<String>,
    pub grammar: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Grade {
    pub correct: bool,
    pub answer: String,
    pub words: Vec<WordResult>,
    /// Words the learner gave that belong to no slot.
    pub extra: Vec<String>,
}

pub fn normalise(s: &str, rules: &InputRules) -> String {
    let mut t: String = s.nfc().collect::<String>().to_lowercase();
    for (from, to) in &rules.fold {
        t = t.replace(from.as_str(), to);
    }
    t.chars()
        .map(|c| if c.is_alphanumeric() || c == '\'' || c == '-' || c.is_whitespace() || is_mark(c) { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn is_mark(c: char) -> bool {
    // Combining marks survive (NFC leaves some, e.g. under hieroglyph transliteration), and
    // so do Devanāgarī signs such as virāma and anusvāra, so क् and क stay different answers.
    matches!(c as u32, 0x0300..=0x036F | 0x1AB0..=0x1AFF | 0x1DC0..=0x1DFF | 0x20D0..=0x20FF | 0x0900..=0x0903 | 0x093A..=0x094F | 0x0951..=0x0957 | 0x0962..=0x0963)
}

fn target_direction(item: &Item) -> bool {
    item.direction.starts_with("en->")
}

/// Grade a response. Into the target language, word order is free (inflection carries the
/// roles) and each word is checked against its slot's accepted forms. Into English, the
/// whole sentence must match one of the accepted renderings.
pub fn grade(item: &Item, response: &str, rules: &InputRules) -> Grade {
    if !target_direction(item) {
        let r = normalise(response, rules);
        let correct = item.accepted_answers.iter().chain(std::iter::once(&item.answer)).any(|a| normalise(a, rules) == r);
        return Grade { correct, answer: item.answer.clone(), words: vec![], extra: vec![] };
    }
    let mut given: Vec<String> = normalise(response, rules).split(' ').filter(|w| !w.is_empty()).map(str::to_string).collect();
    let tiles: Vec<String> = item.tiles.iter().map(|t| normalise(t, rules)).collect();
    let mut words = Vec::new();
    // First pass: exact matches, so a correct word is never consumed by the wrong slot.
    let mut taken: Vec<Option<String>> = vec![None; item.slots.len()];
    for (i, s) in item.slots.iter().enumerate() {
        let ok: Vec<String> = s.accepted_forms.iter().chain(std::iter::once(&s.form)).map(|f| normalise(f, rules)).collect();
        if let Some(p) = given.iter().position(|g| ok.contains(g)) {
            taken[i] = Some(given.remove(p));
        }
    }
    for (i, s) in item.slots.iter().enumerate() {
        let grammar = s.features.values().cloned().collect::<Vec<_>>().join(" ");
        match &taken[i] {
            Some(g) => words.push(WordResult { expected: s.form.clone(), given: Some(g.clone()), ok: true, note: None, grammar }),
            None => {
                // A leftover word sharing the slot's stem is "right word, wrong form".
                let stem: String = normalise(&s.form, rules).chars().take(3).collect();
                let near = given.iter().position(|g| g.starts_with(&stem) && (tiles.contains(g) || g.chars().count() > 2));
                let (gv, note) = match near {
                    Some(p) => (Some(given.remove(p)), "right word, wrong form"),
                    None => (None, "missing"),
                };
                words.push(WordResult { expected: s.form.clone(), given: gv, ok: false, note: Some(note.into()), grammar });
            }
        }
    }
    let correct = words.iter().all(|w| w.ok) && given.is_empty();
    Grade { correct, answer: item.answer.clone(), words, extra: given }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(json: &str) -> Item {
        serde_json::from_str(json).unwrap()
    }

    const EN2T: &str = r#"{"direction":"en->pli","answer":"Sāvako viharati.","tiles":["sāvakaṃ","sāvako","viharati","viharāsi"],
      "slots":[{"form":"sāvako","accepted_forms":["sāvako"],"features":{"case":"nom","number":"sg"}},
               {"form":"viharati","accepted_forms":["viharati"],"features":{"person":"3rd","number":"sg"}}]}"#;

    #[test]
    fn any_order_and_folds() {
        let rules = InputRules { fold: [("ṁ".to_string(), "ṃ".to_string())].into() };
        let it = item(EN2T);
        assert!(grade(&it, "Viharati sāvako", &rules).correct);
        assert!(grade(&it, "sāvako viharati.", &rules).correct);
        assert_eq!(normalise("Sāvakaṁ!", &rules), "sāvakaṃ");
    }

    #[test]
    fn wrong_form_is_named() {
        let g = grade(&item(EN2T), "sāvakaṃ viharati", &InputRules::default());
        assert!(!g.correct);
        assert_eq!(g.words[0].note.as_deref(), Some("right word, wrong form"));
        assert!(g.words[1].ok);
    }

    #[test]
    fn extra_and_missing_words() {
        let g = grade(&item(EN2T), "sāvako", &InputRules::default());
        assert_eq!(g.words[1].note.as_deref(), Some("missing"));
        let g = grade(&item(EN2T), "sāvako viharati viharati", &InputRules::default());
        assert!(!g.correct);
        assert_eq!(g.extra, vec!["viharati"]);
    }

    #[test]
    fn script_letters() {
        let it = item(r#"{"direction":"roman->glyph","answer":"क्","accepted_answers":["क्"],"tiles":["क","क्","ख"]}"#);
        let r = InputRules::default();
        assert!(grade(&it, "क्", &r).correct);
        assert!(!grade(&it, "क", &r).correct);
        let it = item(r#"{"direction":"glyph->roman","answer":"ś","accepted_answers":["ś"]}"#);
        assert!(grade(&it, "ś", &r).correct);
        assert!(!grade(&it, "s", &r).correct);
    }

    #[test]
    fn into_english() {
        let it = item(r#"{"direction":"pli->en","answer":"The disciple lives.","accepted_answers":["The disciple lives.","A disciple lives."]}"#);
        let r = InputRules::default();
        assert!(grade(&it, "a disciple lives", &r).correct);
        assert!(!grade(&it, "the disciples live", &r).correct);
    }
}
