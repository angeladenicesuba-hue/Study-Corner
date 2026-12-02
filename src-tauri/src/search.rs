use crate::students::{Record, normalize_mobile};

pub fn tokens(s: &str) -> Vec<String> {
    s.split(|c: char| !c.is_alphanumeric())
        .filter(|t| !t.is_empty())
        .map(str::to_lowercase)
        .collect()
}

/// Optimal string alignment distance: insert, delete, substitute, adjacent swap.
pub fn edit_distance(a: &str, b: &str) -> usize {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let mut d = vec![vec![0usize; b.len() + 1]; a.len() + 1];
    for (i, row) in d.iter_mut().enumerate() {
        row[0] = i;
    }
    for (j, cell) in d[0].iter_mut().enumerate() {
        *cell = j;
    }
    for i in 1..=a.len() {
        for j in 1..=b.len() {
            let cost = usize::from(a[i - 1] != b[j - 1]);
            d[i][j] = (d[i - 1][j] + 1).min(d[i][j - 1] + 1).min(d[i - 1][j - 1] + cost);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                d[i][j] = d[i][j].min(d[i - 2][j - 2] + 1);
            }
        }
    }
    d[a.len()][b.len()]
}

pub fn max_typos(token: &str) -> usize {
    match token.chars().count() {
        0..=3 => 0,
        4..=7 => 1,
        _ => 2,
    }
}

fn token_score(q: &str, field_tokens: &[String]) -> u32 {
    let digits = q.chars().all(|c| c.is_ascii_digit());
    field_tokens
        .iter()
        .map(|f| {
            if f == q {
                4
            } else if f.starts_with(q) {
                3
            } else if digits && q.len() >= 3 && f.contains(q) {
                2
            } else if !digits && edit_distance(q, f) <= max_typos(q) {
                1
            } else {
                0
            }
        })
        .max()
        .unwrap_or(0)
}

fn field<'a>(r: &'a Record, k: &str) -> &'a str {
    r.get(k).map(String::as_str).unwrap_or("")
}

/// Ranked student ids. Every query token must match some name, mobile,
/// email, school, member card or Student No. token (exact, prefix, or within a typo).
pub fn search(query: &str, students: &[Record], limit: usize) -> Vec<String> {
    if let Some(mobile) = normalize_mobile(query) {
        let hits: Vec<String> = students
            .iter()
            .filter(|s| normalize_mobile(field(s, "mobile")).as_deref() == Some(&mobile))
            .map(|s| field(s, "id").to_string())
            .collect();
        if !hits.is_empty() {
            return hits.into_iter().take(limit).collect();
        }
    }
    let q = tokens(query);
    if q.is_empty() {
        return vec![];
    }
    let mut scored: Vec<(u32, String, String)> = students
        .iter()
        .filter_map(|s| {
            let mut fields = tokens(field(s, "fullName"));
            fields.extend(tokens(field(s, "memberCardNo")));
            fields.extend(tokens(field(s, "studentNo")));
            fields.extend(tokens(field(s, "email")));
            fields.extend(tokens(field(s, "school")));
            fields.push(field(s, "mobile").chars().filter(char::is_ascii_digit).collect());
            let mut total = 0;
            for t in &q {
                match token_score(t, &fields) {
                    0 => return None,
                    n => total += n,
                }
            }
            Some((total, field(s, "fullName").to_lowercase(), field(s, "id").to_string()))
        })
        .collect();
    scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    scored.into_iter().take(limit).map(|s| s.2).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn st(id: &str, name: &str, mobile: &str, card: &str, no: &str) -> Record {
        [("id", id), ("fullName", name), ("mobile", mobile), ("memberCardNo", card), ("studentNo", no)]
            .into_iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    fn people() -> Vec<Record> {
        vec![
            st("1", "John Paul Reyes", "0999 123 4567", "", "SC-00003-K7QX"),
            st("2", "Juan Dela Cruz", "09181112222", "SC-0007", "SC-00002-H4TR"),
            st("3", "Maria Clara Santos", "09171234567", "SC-0001", "SC-00001-P8VB"),
            st("4", "Johnny Santos", "", "", ""),
        ]
    }

    #[test]
    fn typo_and_word_order() {
        let p = people();
        assert_eq!(search("jhon", &p, 5), vec!["1"]);
        assert_eq!(search("dela cruz juan", &p, 5), vec!["2"]);
        assert_eq!(search("santos maria", &p, 5), vec!["3"]);
        assert_eq!(search("marai", &p, 5), vec!["3"]);
    }

    #[test]
    fn mobile_card_student_no() {
        let p = people();
        assert_eq!(search("+63 999 123 4567", &p, 5), vec!["1"]);
        assert_eq!(search("0917-123-4567", &p, 5), vec!["3"]);
        assert_eq!(search("1112222", &p, 5), vec!["2"]);
        assert_eq!(search("sc-0007", &p, 5), vec!["2"]);
        assert_eq!(search("SC-00003-K7QX", &p, 5), vec!["1"]);
    }

    #[test]
    fn ranking_limit_and_misses() {
        let p = people();
        assert_eq!(search("santos", &p, 5), vec!["4", "3"]);
        assert_eq!(search("santos", &p, 1), vec!["4"]);
        assert!(search("zzzz", &p, 5).is_empty());
        assert!(search("  ", &p, 5).is_empty());
    }

    #[test]
    fn distance() {
        assert_eq!(edit_distance("jhon", "john"), 1);
        assert_eq!(edit_distance("abc", "abc"), 0);
        assert_eq!(edit_distance("kitten", "sitting"), 3);
    }

    #[test]
    fn email_and_school_fuzzy_search() {
        let mut a = st("1", "Kristine Bautista", "09175550199", "", "SC-00001-K7QX");
        a.insert("email".into(), "kj.bautista@gmail.com".into());
        a.insert("school".into(), "PUP Sta. Mesa".into());

        let mut b = st("2", "Juan Dela Cruz", "09181112222", "", "SC-00002-H4TR");
        b.insert("email".into(), "juan.dc@example.com".into());
        b.insert("school".into(), "Ateneo de Manila".into());

        let list = vec![a, b];
        assert_eq!(search("bautista@gmail.com", &list, 5), vec!["1"]);
        assert_eq!(search("bautitsa", &list, 5), vec!["1"]);
        assert_eq!(search("pup mesa", &list, 5), vec!["1"]);
        assert_eq!(search("atneo", &list, 5), vec!["2"]);
    }
}
