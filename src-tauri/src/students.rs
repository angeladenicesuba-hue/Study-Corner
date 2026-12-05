use crate::search::{edit_distance, max_typos, tokens};
use std::collections::BTreeMap;

/// A student or form row keyed by canonical field names (plus `id` for students).
pub type Record = BTreeMap<String, String>;

const STUDENT_NO_ALPHABET: &[u8] = b"23456789ABCDEFGHJKMNPQRSTVWXYZ";
const FILLABLE: [&str; 6] = ["fullName", "mobile", "email", "school", "suggestions", "memberCardNo"];

pub fn normalize_mobile(raw: &str) -> Option<String> {
    let s: String = raw.chars().filter(|c| !matches!(c, ' ' | '-' | '.' | '(' | ')')).collect();
    let rest = s.strip_prefix("+63").or_else(|| s.strip_prefix("63")).map(|r| format!("0{r}"));
    let s = rest.unwrap_or(s);
    (s.len() == 11 && s.starts_with("09") && s.bytes().all(|b| b.is_ascii_digit())).then_some(s)
}

pub fn normalize_email(raw: &str) -> String {
    raw.trim().to_lowercase()
}

pub fn normalize_member_card(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "na" | "n/a" | "n / a" | "n.a" | "n.a." | "none" | "nil" | "null" | "-" | "--" | "---" | "no" | "wala"
    ) {
        return None;
    }
    Some(trimmed.to_string())
}

const ALIASES: &[(&str, &[&str])] = &[
    ("fullName", &["fullname", "name", "studentname", "customername", "nameofstudent"]),
    (
        "mobile",
        &["mobilenumber", "mobileno", "mobile", "phone", "phonenumber", "phoneno", "contact", "contactno", "contactnumber", "cellphone", "cellphonenumber", "cellno"],
    ),
    ("email", &["emailaddress", "email", "emailadd"]),
    (
        "school",
        &[
            "schoolcompanyetc", "schoolcompany", "schoolcompanyoffice", "school", "company", "schooloffice", "affiliation",
            "schooluniversitycompany", "schoolorcompany", "nameofschoolcompany", "schoolcompanyaffiliation",
            "schoolworkcompany", "schooluniversity",
        ],
    ),
    (
        "suggestions",
        &["suggestions", "suggestion", "comments", "feedback", "remarks", "suggestionsimprovements", "improvements", "improvement", "commentsimprovements"],
    ),
    (
        "memberCardNo",
        &[
            "membercardnumber", "membercardno", "membercard", "cardnumber", "cardno", "memberno", "membershipcardnumber",
            "oldcard", "membercardnoifany", "membershipcard", "cardid", "idcard",
        ],
    ),
    ("studentNo", &["studentno", "studentid", "studentnumber"]),
    ("timestamp", &["timestamp", "submittedat", "datesubmitted", "timedate", "oras"]),
];

const IGNORED_HEADERS: &[&str] = &["ofhour", "ofhours", "out", "timein", "timeout", "noofhours", "hours"];

fn header_key(h: &str) -> String {
    h.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

pub struct HeaderMap {
    pub fields: Vec<Option<&'static str>>,
    pub unknown: Vec<String>,
}

fn keyword_fallback(key: &str, fields: &[Option<&'static str>]) -> Option<&'static str> {
    if !fields.contains(&Some("school")) && (key.contains("school") || key.contains("university") || key.contains("affiliation")) {
        Some("school")
    } else if !fields.contains(&Some("suggestions"))
        && (key.contains("suggest") || key.contains("improv") || key.contains("feedback") || key.contains("comment") || key.contains("remark"))
    {
        Some("suggestions")
    } else if !fields.contains(&Some("memberCardNo"))
        && (key.contains("card") || key.contains("memberno"))
        && !key.contains("student")
    {
        Some("memberCardNo")
    } else {
        None
    }
}

pub fn map_headers(headers: &[String]) -> HeaderMap {
    let keys: Vec<String> = headers.iter().map(|h| header_key(h)).collect();
    let mut fields: Vec<Option<&'static str>> = Vec::with_capacity(headers.len());
    for key in &keys {
        if IGNORED_HEADERS.contains(&key.as_str()) {
            fields.push(None);
            continue;
        }
        let found = ALIASES
            .iter()
            .find(|(canon, aliases)| aliases.contains(&key.as_str()) && !fields.contains(&Some(*canon)))
            .map(|(canon, _)| *canon);
        fields.push(found);
    }
    for i in 0..keys.len() {
        let key = &keys[i];
        if fields[i].is_none() && !key.is_empty() && !IGNORED_HEADERS.contains(&key.as_str()) {
            fields[i] = keyword_fallback(key, &fields);
        }
    }
    let unknown = headers
        .iter()
        .zip(&keys)
        .zip(&fields)
        .filter(|((_, key), field)| field.is_none() && !key.is_empty() && !IGNORED_HEADERS.contains(&key.as_str()))
        .map(|((h, _), _)| h.clone())
        .collect();
    HeaderMap { fields, unknown }
}

impl HeaderMap {
    pub fn record(&self, row: &[String]) -> Record {
        self.fields
            .iter()
            .zip(row)
            .filter_map(|(f, v)| f.map(|f| (f.to_string(), v.trim().to_string())))
            .collect()
    }
}

pub fn format_student_no(serial: u32, suffix: &str) -> String {
    format!("SC-{serial:05}-{suffix}")
}

pub fn random_suffix() -> String {
    let mut buf = [0u8; 4];
    getrandom::fill(&mut buf).expect("system randomness unavailable");
    buf.iter().map(|b| STUDENT_NO_ALPHABET[*b as usize % STUDENT_NO_ALPHABET.len()] as char).collect()
}

pub fn parse_student_no(s: &str) -> Option<(u32, String)> {
    let rest = s.strip_prefix("SC-")?;
    let (serial, suffix) = rest.split_once('-')?;
    let valid = serial.len() >= 5
        && serial.bytes().all(|b| b.is_ascii_digit())
        && suffix.len() == 4
        && suffix.bytes().all(|b| STUDENT_NO_ALPHABET.contains(&b));
    if !valid {
        return None;
    }
    Some((serial.parse().ok()?, suffix.to_string()))
}

#[derive(Debug, PartialEq)]
pub enum Match {
    /// Same person as an existing student; `fill` holds values for fields the student has empty.
    Link { student_id: String, fill: Record },
    New,
    /// Only the name resembles these students: staff must confirm.
    PossibleDuplicate { candidates: Vec<String> },
}

fn get<'a>(r: &'a Record, k: &str) -> &'a str {
    r.get(k).map(|s| s.trim()).unwrap_or("")
}

/// Email, mobile, member card: the exact keys, in priority order.
fn keys(r: &Record) -> [Option<String>; 3] {
    let email = Some(normalize_email(get(r, "email"))).filter(|e| !e.is_empty());
    let mobile = normalize_mobile(get(r, "mobile"));
    let card = normalize_member_card(get(r, "memberCardNo")).map(|c| c.replace(' ', "").to_uppercase());
    [email, mobile, card]
}

fn name_similar(a: &str, b: &str) -> bool {
    let (ta, tb) = (tokens(a), tokens(b));
    let (short, long) = if ta.len() <= tb.len() { (ta, tb) } else { (tb, ta) };
    (!short.is_empty() && short == long)
        || short.len() >= 2 && short.iter().all(|s| long.iter().any(|l| l == s || (s.len() >= 4 && edit_distance(s, l) <= max_typos(s).min(1))))
}

fn fill_for(form: &Record, student: &Record) -> Record {
    FILLABLE
        .iter()
        .filter(|f| {
            let empty_on_student = if **f == "memberCardNo" {
                normalize_member_card(get(student, f)).is_none()
            } else {
                get(student, f).is_empty()
            };
            empty_on_student && !get(form, f).is_empty()
        })
        .filter_map(|f| {
            let v = get(form, f);
            let v = match *f {
                "mobile" => normalize_mobile(v).unwrap_or_else(|| v.to_string()),
                "email" => normalize_email(v),
                "memberCardNo" => normalize_member_card(v)?,
                _ => v.to_string(),
            };
            Some((f.to_string(), v))
        })
        .collect()
}

/// Could be one person: similar names, a blank name, or a short form of the first name (Ben, Benjamin).
fn same_person_name(a: &str, b: &str) -> bool {
    let first = |s: &str| tokens(s).into_iter().next().unwrap_or_default();
    let (fa, fb) = (first(a), first(b));
    fa.is_empty() || fb.is_empty() || name_similar(a, b) || fa.starts_with(&fb) || fb.starts_with(&fa)
}

/// Matches one form row against students. Callers import rows in order and add each new
/// student to `students`, so a person who submits the form twice is matched to their first row.
/// A shared email, mobile or card links only when the names fit: friends often give one phone number.
pub fn match_row(form: &Record, students: &[Record]) -> Match {
    let form_keys = keys(form);
    let name = get(form, "fullName");
    for (k, key) in form_keys.iter().enumerate() {
        let Some(key) = key else { continue };
        if let Some(s) = students.iter().find(|s| keys(s)[k].as_ref() == Some(key) && same_person_name(name, get(s, "fullName"))) {
            return Match::Link { student_id: get(s, "id").to_string(), fill: fill_for(form, s) };
        }
    }
    let candidates: Vec<String> = students
        .iter()
        .filter(|s| name_similar(get(form, "fullName"), get(s, "fullName")))
        .map(|s| get(s, "id").to_string())
        .collect();
    if candidates.is_empty() { Match::New } else { Match::PossibleDuplicate { candidates } }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn load(name: &str) -> (HeaderMap, Vec<Vec<String>>) {
        let path = format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
        let text = std::fs::read_to_string(path).unwrap();
        let mut lines = text.lines().map(|l| l.split(',').map(str::to_string).collect::<Vec<_>>());
        let headers = lines.next().unwrap();
        (map_headers(&headers), lines.collect())
    }

    fn form_records() -> Vec<Record> {
        let (h, rows) = load("form_responses.csv");
        assert!(h.unknown.is_empty(), "{:?}", h.unknown);
        rows.iter().map(|r| h.record(r)).collect()
    }

    fn existing() -> Vec<Record> {
        let (h, rows) = load("app_customers_existing.csv");
        assert_eq!(h.unknown, vec!["id", "isMember", "createdAt"]);
        rows.iter()
            .map(|r| {
                let mut rec = h.record(r);
                rec.insert("id".into(), r[0].clone());
                rec
            })
            .collect()
    }

    /// Imports rows in order like sync does: each new student becomes matchable by later rows.
    fn match_rows(forms: &[Record], students: &[Record]) -> Vec<Match> {
        let mut known = students.to_vec();
        forms
            .iter()
            .enumerate()
            .map(|(i, f)| {
                let m = match_row(f, &known);
                if m == Match::New {
                    let mut s = f.clone();
                    s.insert("id".into(), format!("new{i}"));
                    known.push(s);
                }
                m
            })
            .collect()
    }

    #[test]
    fn fixture_cases() {
        let m = match_rows(&form_records(), &existing());
        let Match::Link { student_id, fill } = &m[0] else { panic!("maria: {:?}", m[0]) };
        assert_eq!(student_id, "1");
        assert_eq!(fill["email"], "maria.santos@example.com");
        assert!(!fill.contains_key("fullName") && !fill.contains_key("memberCardNo") && !fill.contains_key("mobile"));

        assert_eq!(m[1], Match::New);

        let Match::Link { student_id, fill } = &m[2] else { panic!("jhon: {:?}", m[2]) };
        assert_eq!(student_id, "2");
        assert_eq!(fill["memberCardNo"], "SC-0002");
        assert!(!fill.contains_key("mobile") && !fill.contains_key("fullName"));

        assert_eq!(m[3], Match::New);
        assert!(matches!(&m[4], Match::Link { student_id, .. } if student_id == "new1"), "re-registration: {:?}", m[4]);
        assert_eq!(m[5], Match::New);

        let linked: Vec<_> = m.iter().filter_map(|x| if let Match::Link { student_id, .. } = x { Some(student_id.as_str()) } else { None }).collect();
        assert!(!linked.contains(&"3"), "Mark is device-only");
    }

    #[test]
    fn kristine_mobile_normalizes() {
        assert_eq!(normalize_mobile("639175550199").as_deref(), Some("09175550199"));
        assert_eq!(form_records()[5]["mobile"], "639175550199");
    }

    #[test]
    fn mobile_formats() {
        for (raw, want) in [
            ("0917 123 4567", Some("09171234567")),
            ("+639181112222", Some("09181112222")),
            ("0920-555-0101", Some("09205550101")),
            ("0917.123.4567", Some("09171234567")),
            ("9171234567", None),
            ("0817 123 4567", None),
            ("0917123456", None),
            ("09171234abc", None),
            ("", None),
        ] {
            assert_eq!(normalize_mobile(raw).as_deref(), want, "{raw}");
        }
    }

    #[test]
    fn name_only_is_possible_duplicate() {
        let form: Record = [("fullName", "Mark Villanueva")].map(|(k, v)| (k.into(), v.into())).into_iter().collect();
        assert_eq!(match_rows(&[form], &existing()), vec![Match::PossibleDuplicate { candidates: vec!["3".into()] }]);
        let single: Record = [("fullName", "Mark")].map(|(k, v)| (k.into(), v.into())).into_iter().collect();
        assert_eq!(match_rows(std::slice::from_ref(&single), &existing()), vec![Match::New]);
        assert_eq!(match_rows(&[single.clone(), single], &[]), vec![Match::New, Match::PossibleDuplicate { candidates: vec!["new0".into()] }]);
    }

    #[test]
    fn card_links_when_email_and_mobile_missing() {
        let form: Record = [("fullName", "M"), ("memberCardNo", " sc-0004 ")].map(|(k, v)| (k.into(), v.into())).into_iter().collect();
        let m = match_rows(&[form], &existing());
        assert!(matches!(&m[0], Match::Link { student_id, .. } if student_id == "3"));
    }

    #[test]
    fn header_aliases() {
        let h = |v: &[&str]| map_headers(&v.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        let m = h(&["Contact #", "E-mail Address", "School / Company / Etc.", "Student No.", "Favorite color", "Phone"]);
        assert_eq!(m.fields[0], Some("mobile"));
        assert_eq!(m.fields[1], Some("email"));
        assert_eq!(m.fields[2], Some("school"));
        assert_eq!(m.fields[3], Some("studentNo"));
        assert_eq!(m.unknown, vec!["Favorite color", "Phone"]);
    }

    #[test]
    fn student_no_roundtrip() {
        let no = format_student_no(42, "K7QX");
        assert_eq!(no, "SC-00042-K7QX");
        assert_eq!(parse_student_no(&no), Some((42, "K7QX".into())));
        assert_eq!(parse_student_no("SC-00042-K7QO"), None);
        assert_eq!(parse_student_no("SC-42-K7QX"), None);
        assert_eq!(parse_student_no("SC-00042-K7Q"), None);
        for _ in 0..50 {
            let s = random_suffix();
            assert!(parse_student_no(&format_student_no(1, &s)).is_some(), "{s}");
        }
    }

    #[test]
    fn localized_mga_tugon_headers_and_staff_columns() {
        let headers: Vec<String> = [
            "TIMESTAMP",
            "NAME",
            "Email",
            "Mobile Number",
            "School / University / Company",
            "Suggestions / Improvements",
            "Member Card No.",
            "of Hour",
            "out",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        let m = map_headers(&headers);
        assert!(m.unknown.is_empty(), "{:?}", m.unknown);
        assert_eq!(
            m.fields,
            vec![
                Some("timestamp"),
                Some("fullName"),
                Some("email"),
                Some("mobile"),
                Some("school"),
                Some("suggestions"),
                Some("memberCardNo"),
                None,
                None,
            ]
        );

        let extra: Vec<String> = [
            "Oras",
            "Name of School / Company",
            "Comments & Improvements",
            "Old Card (CAI)",
            "Student Card",
            "Time In",
            "Time Out",
            "No. of Hours",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        let m2 = map_headers(&extra);
        assert_eq!(m2.fields[0], Some("timestamp"));
        assert_eq!(m2.fields[1], Some("school"));
        assert_eq!(m2.fields[2], Some("suggestions"));
        assert_eq!(m2.fields[3], Some("memberCardNo"));
        assert_eq!(m2.unknown, vec!["Student Card"]);
    }

    #[test]
    fn placeholder_member_cards_are_ignored_in_matching() {
        for raw in ["", "  ", "na", "N/A", "none", "NONE", "nil", "null", "-", "--", "no", "wala"] {
            assert_eq!(normalize_member_card(raw), None, "{raw}");
        }
        assert_eq!(normalize_member_card(" sc-0004 ").as_deref(), Some("sc-0004"));

        let s1: Record = [("id", "1"), ("fullName", "Alice"), ("memberCardNo", "N/A")]
            .into_iter()
            .map(|(k, v)| (k.into(), v.into()))
            .collect();
        let f1: Record = [("fullName", "Bob"), ("memberCardNo", "na")]
            .into_iter()
            .map(|(k, v)| (k.into(), v.into()))
            .collect();
        let f2: Record = [("fullName", "Carol"), ("memberCardNo", "none")]
            .into_iter()
            .map(|(k, v)| (k.into(), v.into()))
            .collect();
        assert_eq!(match_rows(&[f1, f2], &[s1]), vec![Match::New, Match::New]);
    }
}
