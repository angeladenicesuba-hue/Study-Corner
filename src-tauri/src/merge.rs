use serde_json::{Map, Value};
use std::collections::{BTreeSet, HashMap};

pub type Row = Map<String, Value>;

fn stamp(r: &Row) -> (&str, &str) {
    let s = |k| r.get(k).and_then(Value::as_str).unwrap_or("");
    (s("updatedAt"), s("deviceId"))
}

fn is_deleted(r: &Row) -> bool {
    r.get("deleted") == Some(&Value::Bool(true))
}

/// Three-way merge. `base` is the last synced copy (None if never synced).
pub fn merge(base: Option<&Row>, local: &Row, remote: &Row) -> Row {
    let newer = if stamp(local) >= stamp(remote) { local } else { remote };
    let keys: BTreeSet<&String> = local.keys().chain(remote.keys()).collect();
    let mut out = Row::new();
    for k in keys {
        let (l, r) = (local.get(k), remote.get(k));
        let b = base.map(|b| b.get(k));
        let pick = if l == r {
            l
        } else if b == Some(l) {
            r
        } else if b == Some(r) {
            l
        } else {
            newer.get(k)
        };
        if let Some(v) = pick {
            out.insert(k.clone(), v.clone());
        }
    }
    for k in ["updatedAt", "deviceId"] {
        if let Some(v) = newer.get(k) {
            out.insert(k.into(), v.clone());
        }
    }
    if is_deleted(local) || is_deleted(remote) {
        out.insert("deleted".into(), Value::Bool(true));
    }
    out
}

/// Union of two child lists by `id`; ids on both sides are merged.
pub fn union_by_id(a: &[Row], b: &[Row]) -> Vec<Row> {
    let id = |r: &Row| r.get("id").and_then(Value::as_str).unwrap_or("").to_string();
    let mut out: Vec<Row> = a.to_vec();
    let mut at: HashMap<String, usize> = out.iter().enumerate().map(|(i, r)| (id(r), i)).collect();
    for r in b {
        match at.get(&id(r)) {
            Some(&i) => out[i] = merge(None, &out[i], r),
            None => {
                at.insert(id(r), out.len());
                out.push(r.clone());
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn row(v: Value) -> Row {
        v.as_object().unwrap().clone()
    }

    fn base() -> Row {
        row(json!({"id":"a","updatedAt":"2026-11-01T00:00:00.000Z","deviceId":"d0","deleted":false,
                   "fullName":"Maria","mobile":"0917","school":"PUP"}))
    }

    #[test]
    fn one_side_changes_are_kept() {
        let b = base();
        let mut l = b.clone();
        l.insert("mobile".into(), json!("0918"));
        l.insert("updatedAt".into(), json!("2026-11-02T00:00:00.000Z"));
        l.insert("deviceId".into(), json!("d1"));
        let mut r = b.clone();
        r.insert("school".into(), json!("UST"));
        r.insert("updatedAt".into(), json!("2026-11-03T00:00:00.000Z"));
        r.insert("deviceId".into(), json!("d2"));
        let m = merge(Some(&b), &l, &r);
        assert_eq!(m["mobile"], "0918");
        assert_eq!(m["school"], "UST");
        assert_eq!(m["updatedAt"], "2026-11-03T00:00:00.000Z");
        assert_eq!(m, merge(Some(&b), &r, &l));
    }

    #[test]
    fn both_change_newest_wins() {
        let b = base();
        let mut l = b.clone();
        l.insert("fullName".into(), json!("Maria L"));
        l.insert("updatedAt".into(), json!("2026-11-05T00:00:00.000Z"));
        let mut r = b.clone();
        r.insert("fullName".into(), json!("Maria R"));
        r.insert("updatedAt".into(), json!("2026-11-04T00:00:00.000Z"));
        assert_eq!(merge(Some(&b), &l, &r)["fullName"], "Maria L");
        assert_eq!(merge(Some(&b), &r, &l)["fullName"], "Maria L");
        assert_eq!(merge(None, &l, &r)["fullName"], "Maria L");
    }

    #[test]
    fn tombstone_sticks() {
        let b = base();
        let mut l = b.clone();
        l.insert("deleted".into(), json!(true));
        l.insert("updatedAt".into(), json!("2026-11-02T00:00:00.000Z"));
        let mut r = b.clone();
        r.insert("fullName".into(), json!("Edited"));
        r.insert("updatedAt".into(), json!("2026-11-09T00:00:00.000Z"));
        let m = merge(Some(&b), &l, &r);
        assert_eq!(m["deleted"], true);
        assert_eq!(m["fullName"], "Edited");
    }

    #[test]
    fn union_adds_and_merges() {
        let a = vec![row(json!({"id":"1","qty":1,"updatedAt":"2026-11-01T00:00:00.000Z"}))];
        let b = vec![
            row(json!({"id":"1","qty":2,"updatedAt":"2026-11-02T00:00:00.000Z"})),
            row(json!({"id":"2","qty":5,"updatedAt":"2026-11-02T00:00:00.000Z"})),
        ];
        let u = union_by_id(&a, &b);
        assert_eq!(u.len(), 2);
        assert_eq!(u[0]["qty"], 2);
        assert_eq!(u[1]["id"], "2");
    }
}
