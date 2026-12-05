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
    /// "fixed" when word order carries the roles (Classical Chinese): into the target
    /// language, the words must come in the answer's order. Default: free order.
    #[serde(default)]
    pub word_order: Option<String>,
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
    // Tokens are words, or syllables/characters where the script has no spaces (Tibetan
    // tsheg is punctuation, so it splits like a space). A slot's form may span several
    // tokens (རྒྱལ་པོས = རྒྱལ + པོས), so slots match contiguous runs.
    let given: Vec<String> = normalise(response, rules).split(' ').filter(|w| !w.is_empty()).map(str::to_string).collect();
    let toks = |f: &str| -> Vec<String> { normalise(f, rules).split(' ').filter(|w| !w.is_empty()).map(str::to_string).collect() };
    let tiles: Vec<String> = item.tiles.iter().map(|t| normalise(t, rules)).collect();
    let mut used = vec![false; given.len()];
    // Where a run of unused tokens equal to `want` starts, if anywhere.
    let find = |want: &[String], used: &[bool]| -> Option<usize> {
        if want.is_empty() || want.len() > given.len() {
            return None;
        }
        (0..=given.len() - want.len()).find(|&p| (0..want.len()).all(|k| !used[p + k] && given[p + k] == want[k]))
    };
    // First pass: exact matches, longest forms first, so a correct word is never consumed
    // by the wrong slot.
    let mut taken: Vec<Option<(usize, usize)>> = vec![None; item.slots.len()];
    for (i, s) in item.slots.iter().enumerate() {
        let mut ok: Vec<Vec<String>> = s.accepted_forms.iter().chain(std::iter::once(&s.form)).map(|f| toks(f)).collect();
        ok.sort_by_key(|t| std::cmp::Reverse(t.len()));
        for want in &ok {
            if let Some(p) = find(want, &used) {
                (p..p + want.len()).for_each(|k| used[k] = true);
                taken[i] = Some((p, want.len()));
                break;
            }
        }
    }
    let run = |p: usize, n: usize| given[p..p + n].join(" ");
    let mut words = Vec::new();
    let mut placed: Vec<(usize, usize)> = Vec::new(); // (position in answer, position given)
    let answer_toks = toks(&item.answer);
    for (i, s) in item.slots.iter().enumerate() {
        let grammar = s.features.values().cloned().collect::<Vec<_>>().join(" ");
        let form = toks(&s.form);
        match taken[i] {
            Some((p, n)) => {
                let want_at = (0..answer_toks.len()).find(|&a| answer_toks[a..].starts_with(&form)).unwrap_or(i);
                placed.push((want_at, p));
                words.push(WordResult { expected: s.form.clone(), given: Some(run(p, n)), ok: true, note: None, grammar })
            }
            None => {
                // A leftover word sharing the slot's stem (its first syllable, for forms of
                // several) is "right word, wrong form".
                let near = if form.len() > 1 {
                    (0..given.len()).find(|&p| !used[p] && given[p] == form[0])
                } else {
                    let stem: String = form.first().map(|f| f.chars().take(3).collect()).unwrap_or_default();
                    (0..given.len()).find(|&p| !used[p] && given[p].starts_with(&stem) && (tiles.contains(&given[p]) || given[p].chars().count() > 2))
                };
                let (gv, note) = match near {
                    Some(p) => {
                        let n = (p..given.len().min(p + form.len())).take_while(|&k| !used[k]).count().max(1);
                        (p..p + n).for_each(|k| used[k] = true);
                        (Some(run(p, n)), "right word, wrong form")
                    }
                    None => (None, "missing"),
                };
                words.push(WordResult { expected: s.form.clone(), given: gv, ok: false, note: Some(note.into()), grammar });
            }
        }
    }
    // Fixed word order: the words found must come in the order the answer has them.
    if rules.word_order.as_deref() == Some("fixed") && words.iter().all(|w| w.ok) {
        let mut by_answer = placed.clone();
        by_answer.sort();
        if by_answer.windows(2).any(|w| w[0].1 > w[1].1) {
            for w in words.iter_mut() {
                w.ok = false;
                w.note = Some("word order".into());
            }
        }
    }
    let extra: Vec<String> = given.iter().zip(&used).filter(|(_, u)| !**u).map(|(g, _)| g.clone()).collect();
    let correct = words.iter().all(|w| w.ok) && extra.is_empty();
    Grade { correct, answer: item.answer.clone(), words, extra }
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
        let rules = InputRules { fold: [("ṁ".to_string(), "ṃ".to_string())].into(), ..Default::default() };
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

    // Tibetan: tsheg separates syllables, forms span several, answers may be typed with
    // or without spaces between words.
    const BO: &str = r#"{"direction":"en->xct","answer":"རྒྱལ་པོས་ཆོས་ཐོས་སོ།","tiles":["རྒྱལ་པོས","རྒྱལ་པོ","ཆོས","ཐོས་སོ"],
      "slots":[{"form":"རྒྱལ་པོས","features":{"case":"agn"}},{"form":"ཆོས","features":{"case":"abs"}},{"form":"ཐོས་སོ","features":{"mood":"ind"}}]}"#;

    #[test]
    fn syllable_runs() {
        let r = InputRules::default();
        assert!(grade(&item(BO), "རྒྱལ་པོས་ཆོས་ཐོས་སོ།", &r).correct);
        assert!(grade(&item(BO), "རྒྱལ་པོས ཆོས ཐོས་སོ", &r).correct);
        let g = grade(&item(BO), "རྒྱལ་པོ་ཆོས་ཐོས་སོ", &r);
        assert!(!g.correct);
        assert_eq!(g.words[0].note.as_deref(), Some("right word, wrong form"));
        assert!(g.words[1].ok && g.words[2].ok);
    }

    #[test]
    fn fixed_order() {
        let free = InputRules::default();
        let fixed = InputRules { word_order: Some("fixed".into()), ..Default::default() };
        let it = item(r#"{"direction":"en->lzh","answer":"色即是空","slots":[{"form":"色"},{"form":"即是"},{"form":"空"}]}"#);
        assert!(grade(&it, "色 即是 空", &fixed).correct);
        assert!(!grade(&it, "空 即是 色", &fixed).correct);
        assert!(grade(&it, "空 即是 色", &free).correct);
    }

    #[test]
    fn into_english() {
        let it = item(r#"{"direction":"pli->en","answer":"The disciple lives.","accepted_answers":["The disciple lives.","A disciple lives."]}"#);
        let r = InputRules::default();
        assert!(grade(&it, "a disciple lives", &r).correct);
        assert!(!grade(&it, "the disciples live", &r).correct);
    }
}
