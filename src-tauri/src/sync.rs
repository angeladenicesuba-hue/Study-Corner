use crate::db;
use crate::merge;
use crate::search;
use crate::students::{self, Match, Record};
use chrono::{DateTime, Duration as Span, SecondsFormat, Utc};
use rusqlite::{params, Connection};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};

type Db<'a> = State<'a, Mutex<Connection>>;
type CmdResult = Result<Value, String>;

const BATCH: usize = 500;
const PULL_OVERLAP_MINUTES: i64 = 5;
/// Form rows re-read below the last one seen, so a response that lands late is still imported.
const FORM_LOOKBACK_ROWS: i64 = 50;
const POLL: Duration = Duration::from_secs(30);
const MIN_GAP: Duration = Duration::from_secs(5);
const STALE_HOURS: i64 = 24;
const NOT_JSON: &str = "not json";
const PIN_ROUNDS: usize = 10_000;

/// Settings that belong to one device (an uploaded image is far over the sheet's cell limit).
const DEVICE_ONLY_SETTINGS: [&str; 2] = ["qrPhImageUrl", "backupFolder"];

struct Tab {
    name: &'static str,
    tbl: &'static str,
    /// Sheet columns after the common four: `name:type`, type s=text n=number b=true/false.
    cols: &'static str,
    /// (local field, sheet column) where the names differ.
    renames: &'static [(&'static str, &'static str)],
}

const STUDENT_REF: &[(&str, &str)] = &[("customerId", "studentId"), ("customerName", "studentName")];

const TABS: &[Tab] = &[
    Tab { name: "Students", tbl: "students", cols: "studentNo:s,fullName:s,mobile:s,email:s,school:s,suggestions:s,memberCardNo:s,isMember:b,formRow:n", renames: &[("name", "fullName"), ("phone", "mobile")] },
    Tab { name: "PlanSubs", tbl: "plan_subs", cols: "studentId:s,studentName:s,planType:s,startDate:s,endDate:s,price:n,isMember:b,active:b", renames: STUDENT_REF },
    Tab { name: "Visits", tbl: "visits", cols: "studentId:s,studentName:s,memberCardNo:s,isMember:b,planSubId:s,timeIn:s,timeOut:s,status:s,notes:s", renames: STUDENT_REF },
    Tab { name: "VisitItems", tbl: "visit_items", cols: "visitId:s,productId:s,itemName:s,qty:n,unitPrice:n,amount:n", renames: &[] },
    Tab { name: "Sales", tbl: "sales", cols: "receiptNo:s,createdAt:s,staffName:s,customerName:s,isMember:b,minutesStayed:n,subtotal:n,discount:n,total:n,status:s", renames: &[] },
    Tab { name: "SaleLines", tbl: "sale_lines", cols: "saleId:s,type:s,item:s,qty:n,unitPrice:n,amount:n,productId:s", renames: &[] },
    Tab { name: "Payments", tbl: "payments", cols: "saleId:s,method:s,amount:n,tendered:n,refNo:s", renames: &[] },
    Tab { name: "Expenses", tbl: "expenses", cols: "createdAt:s,category:s,amount:n,method:s,note:s,staffName:s", renames: &[] },
    Tab { name: "RoomBookings", tbl: "room_bookings", cols: "customerName:s,contact:s,pax:n,startAt:s,endAt:s,status:s,total:n,downpayment:n,paid:n,notes:s,createdAt:s,extensionHours:n", renames: &[] },
    Tab { name: "RoomCharges", tbl: "room_charges", cols: "bookingId:s,label:s,amount:n", renames: &[] },
    Tab { name: "Shifts", tbl: "shifts", cols: "openedAt:s,closedAt:s,openedBy:s,closedBy:s,openingCash:n,countedCash:n,expectedCash:n,notes:s", renames: &[] },
    Tab { name: "Products", tbl: "products", cols: "name:s,category:s,price:n,active:b,imageUrl:s", renames: &[] },
    Tab { name: "Materials", tbl: "materials", cols: "name:s,unit:s,lowAt:n", renames: &[] },
    Tab { name: "ProductMaterials", tbl: "product_materials", cols: "productId:s,materialId:s,qty:n", renames: &[] },
    Tab { name: "StockMoves", tbl: "stock_moves", cols: "materialId:s,delta:n,reason:s,refId:s,note:s,createdAt:s,staffName:s", renames: &[] },
    Tab { name: "Settings", tbl: "settings", cols: "key:s,value:s", renames: &[] },
];

fn tab_of_tbl(tbl: &str) -> Option<&'static Tab> {
    TABS.iter().find(|t| t.tbl == tbl)
}

impl Tab {
    fn columns(&self) -> impl Iterator<Item = (&'static str, char)> {
        self.cols.split(',').filter_map(|c| c.split_once(':')).map(|(n, t)| (n, t.chars().next().unwrap_or('s')))
    }

    fn local_key<'a>(&'a self, sheet: &'a str) -> &'a str {
        self.renames.iter().find(|r| r.1 == sheet).map_or(sheet, |r| r.0)
    }
}

pub type Reply = Result<Value, String>;

// ---------- state ----------

#[derive(Default)]
pub struct SyncState {
    unlocked: AtomicBool,
    running: Mutex<()>,
    // (wrong attempts, locked until)
    pin_fails: Mutex<(u32, Option<std::time::Instant>)>,
}

const PIN_MAX_TRIES: u32 = 5;
const PIN_LOCKOUT: std::time::Duration = std::time::Duration::from_secs(30);

static WAKE: (Mutex<bool>, Condvar) = (Mutex::new(false), Condvar::new());

/// Asks the background thread to sync soon.
pub fn nudge() {
    *WAKE.0.lock().unwrap_or_else(|e| e.into_inner()) = true;
    WAKE.1.notify_one();
}

fn lock(db: &Mutex<Connection>) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
    db.lock().map_err(|_| "Database is busy".to_string())
}

fn es(e: impl std::fmt::Display) -> String {
    e.to_string()
}

// ---------- row mapping ----------

fn utc_stamp(s: &str, fallback: &str) -> String {
    DateTime::parse_from_rfc3339(s)
        .map(|d| d.with_timezone(&Utc).to_rfc3339_opts(SecondsFormat::Millis, true))
        .unwrap_or_else(|_| fallback.to_string())
}

fn to_sheet(tab: &Tab, row: &Value, now: &str) -> Value {
    let mut out = Map::new();
    out.insert("id".into(), row["id"].clone());
    out.insert("updatedAt".into(), json!(utc_stamp(row["updatedAt"].as_str().unwrap_or(""), now)));
    out.insert("deviceId".into(), row["deviceId"].clone());
    out.insert("deleted".into(), json!(row["deleted"] == Value::Bool(true)));
    for (col, kind) in tab.columns() {
        let v = if tab.name == "Settings" && col == "key" { row["id"].clone() } else { row[tab.local_key(col)].clone() };
        let v = match (&v, kind) {
            (Value::Null, 's') => json!(""),
            (Value::Null, _) => continue,
            (Value::Number(n), 'b') => json!(n.as_i64() != Some(0)),
            _ => v,
        };
        out.insert(col.into(), v);
    }
    Value::Object(out)
}

/// Sheet row -> local row with every local field present. Cells the sheet does not carry
/// (and empty text the local row already holds as null) keep the existing local value.
fn to_local(tab: &Tab, remote: &Value, existing: Option<&Value>) -> Value {
    let mut out = Map::new();
    for k in ["id", "updatedAt", "deviceId"] {
        out.insert(k.into(), json!(remote[k].as_str().unwrap_or("")));
    }
    out.insert("deleted".into(), json!(remote["deleted"] == Value::Bool(true)));
    for (col, kind) in tab.columns() {
        if tab.name == "Settings" && col == "key" {
            continue;
        }
        let key = tab.local_key(col);
        let had = existing.map(|e| &e[key]);
        let v = match (&remote[col], kind) {
            (Value::String(s), 's') if s.is_empty() => match had {
                Some(h) if h.is_null() || h == "" => h.clone(),
                _ if key == "note" => json!(""),
                _ => Value::Null,
            },
            (Value::Bool(b), _) => json!(*b as i64),
            (Value::String(s), 'n') => s.parse::<i64>().map_or(Value::Null, |n| json!(n)),
            (v, _) => v.clone(),
        };
        out.insert(key.into(), v);
    }
    if tab.tbl == "students" {
        let created = existing.map(|e| e["createdAt"].clone()).filter(|c| !c.is_null());
        out.insert("createdAt".into(), created.unwrap_or_else(|| json!(remote["updatedAt"].as_str().unwrap_or(""))));
    }
    Value::Object(out)
}

fn enqueue_raw(conn: &Connection, tbl: &str, id: &str, at: &str) -> db::Result<()> {
    conn.execute(
        "INSERT INTO outbox (tbl, id, queued_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(tbl, id) DO UPDATE SET queued_at = excluded.queued_at",
        [tbl, id, at],
    )?;
    Ok(())
}

// ---------- engine ----------

fn check(reply: Value) -> Reply {
    if reply["ok"] == Value::Bool(true) {
        return Ok(reply);
    }
    Err(match reply["error"].as_str() {
        Some(e) => format!("Sheet refused the request: {e}"),
        None => "Wrong token".to_string(),
    })
}

fn push(db: &Mutex<Connection>, token: &str, send: &mut impl FnMut(&Value) -> Reply) -> Result<Option<String>, String> {
    let mut warning = None;
    loop {
        let (entries, rows, pushed, device) = {
            let conn = lock(db)?;
            let entries = db::pending_outbox(&conn, BATCH).map_err(es)?;
            if entries.is_empty() {
                return Ok(warning);
            }
            let now = db::now(&conn).map_err(es)?;
            let mut rows = Map::new();
            let mut pushed = Vec::new();
            for e in &entries {
                let Some(tab) = tab_of_tbl(&e.tbl) else { continue };
                if tab.name == "Settings" && DEVICE_ONLY_SETTINGS.contains(&e.id.as_str()) {
                    continue;
                }
                let Some(local) = db::row_as_json(&conn, &e.tbl, &e.id).map_err(es)? else { continue };
                let list = rows.entry(tab.name).or_insert_with(|| json!([]));
                list.as_array_mut().unwrap().push(to_sheet(tab, &local, &now));
                pushed.push((tab, local));
            }
            (entries, rows, pushed, db::device_id(&conn).map_err(es)?)
        };

        let mut assigned = Map::new();
        // Rows the sheet skipped because its copy is newer stay queued; the next pull merges them.
        let mut stale = std::collections::HashSet::new();
        if !pushed.is_empty() {
            let reply = check(send(&json!({ "token": token, "action": "push", "deviceId": device, "rows": rows }))?)?;
            if let Some(a) = reply["assigned"].as_object() {
                assigned = a.clone();
            }
            stale.extend(reply["stale"].as_array().into_iter().flatten().filter_map(|v| v.as_str().map(String::from)));
            let rejected = reply["rejected"].as_array().map(Vec::as_slice).unwrap_or(&[]);
            if let Some(first) = rejected.first() {
                warning = Some(format!(
                    "Sheet rejected {} row(s): {} ({})",
                    rejected.len(),
                    first["reason"].as_str().unwrap_or("invalid"),
                    first["tab"].as_str().unwrap_or("?")
                ));
            }
        }

        let conn = lock(db)?;
        db::atomic(&conn, || {
            for (id, no) in &assigned {
                if let Some(no) = no.as_str().filter(|n| !n.is_empty()) {
                    conn.execute("UPDATE students SET student_no = ?1 WHERE id = ?2", params![no, id])?;
                }
            }
            for (tab, mut local) in pushed {
                if stale.contains(local["id"].as_str().unwrap_or("")) {
                    continue;
                }
                if let Some(no) = assigned.get(local["id"].as_str().unwrap_or("")).filter(|n| tab.tbl == "students" && n.is_string()) {
                    local["studentNo"] = no.clone();
                }
                db::set_base(&conn, tab.tbl, local["id"].as_str().unwrap_or(""), &local)?;
            }
            let done: Vec<_> = entries.iter().filter(|e| !stale.contains(&e.id)).cloned().collect();
            db::clear_outbox(&conn, &done)
        })
        .map_err(es)?;
        if !stale.is_empty() {
            return Ok(warning);
        }
    }
}

fn form_start_row(conn: &Connection) -> db::Result<i64> {
    Ok(db::get_meta(conn, "sheet_form_start_row")?
        .and_then(|v| v.parse::<i64>().ok())
        .filter(|&r| r >= 2)
        .unwrap_or(2))
}

fn pull(db: &Mutex<Connection>, token: &str, send: &mut impl FnMut(&Value) -> Reply) -> Result<Option<String>, String> {
    let (since, since_row) = {
        let conn = lock(db)?;
        let since = db::get_meta(&conn, "last_pull")
            .map_err(es)?
            .and_then(|t| DateTime::parse_from_rfc3339(&t).ok())
            .map(|t| (t.with_timezone(&Utc) - Span::minutes(PULL_OVERLAP_MINUTES)).to_rfc3339_opts(SecondsFormat::Millis, true))
            .unwrap_or_default();
        let start_row = form_start_row(&conn).map_err(es)?;
        let seen: i64 = db::get_meta(&conn, "form_row_seen").map_err(es)?.and_then(|r| r.parse().ok()).unwrap_or(1);
        (since, (seen - FORM_LOOKBACK_ROWS).max(start_row - 1).max(1))
    };
    let reply = check(send(&json!({ "token": token, "action": "pull", "since": since, "sinceRow": since_row }))?)?;
    let server_time = reply["serverTime"].as_str().ok_or("Sheet did not send serverTime")?.to_string();
    let conn = lock(db)?;
    db::atomic(&conn, || {
        for tab in TABS {
            for remote in reply["rows"][tab.name].as_array().map(Vec::as_slice).unwrap_or(&[]) {
                apply_remote(&conn, tab, remote)?;
            }
        }
        let warning = apply_forms(&conn, &reply["formRows"])?;
        merge_same_registration(&conn)?;
        db::set_meta(&conn, "last_pull", &server_time)?;
        Ok(warning)
    })
    .map_err(es)
}

fn apply_remote(conn: &Connection, tab: &Tab, remote_row: &Value) -> db::Result<()> {
    let (Some(id), Some(_)) = (remote_row["id"].as_str().filter(|s| !s.is_empty()), remote_row["updatedAt"].as_str()) else {
        return Ok(());
    };
    let local = db::row_as_json(conn, tab.tbl, id)?;
    let remote = to_local(tab, remote_row, local.as_ref());
    let base = db::get_base(conn, tab.tbl, id)?;
    match &local {
        None => db::apply_remote_row(conn, tab.tbl, &remote)?,
        Some(l) if base.as_ref() == Some(l) && l["deleted"] != Value::Bool(true) => {
            if remote["updatedAt"].as_str() < l["updatedAt"].as_str() {
                return Ok(());
            }
            db::apply_remote_row(conn, tab.tbl, &remote)?;
        }
        Some(l) => {
            let object = |v: &Value| v.as_object().cloned().unwrap_or_default();
            let merged = Value::Object(merge::merge(base.as_ref().map(object).as_ref(), &object(l), &object(&remote)));
            db::apply_remote_row(conn, tab.tbl, &merged)?;
            if merged != remote {
                enqueue_raw(conn, tab.tbl, id, &db::now(conn)?)?;
            }
        }
    }
    db::set_base(conn, tab.tbl, id, &remote)
}

fn text(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn student_record(s: &Value) -> Record {
    [("id", "id"), ("fullName", "name"), ("mobile", "phone"), ("email", "email"), ("school", "school"),
     ("suggestions", "suggestions"), ("memberCardNo", "memberCardNo"), ("studentNo", "studentNo")]
        .iter()
        .map(|(k, local)| (k.to_string(), text(&s[*local])))
        .collect()
}

fn student_records(conn: &Connection) -> db::Result<Vec<Record>> {
    Ok(db::list(conn, "students")?.iter().map(student_record).collect())
}

fn field<'a>(r: &'a Record, k: &str) -> &'a str {
    r.get(k).map_or("", |s| s.trim())
}

fn nonempty(s: &str) -> Value {
    if s.is_empty() { Value::Null } else { json!(s) }
}

fn clean(key: &str, v: &str) -> String {
    match key {
        "mobile" => students::normalize_mobile(v).unwrap_or_else(|| v.trim().to_string()),
        "email" => students::normalize_email(v),
        "memberCardNo" => students::normalize_member_card(v).unwrap_or_default(),
        _ => v.trim().to_string(),
    }
}

/// Every device derives the same id from the same form submission, so devices that import it
/// before seeing each other's copy still end up with one student.
fn form_student_id(form: &Record, form_row: Option<i64>) -> Option<String> {
    form_row.map(|n| db::stable_id(&form_key(form, n)))
}

fn form_key(form: &Record, n: i64) -> String {
    format!("form:{n}:{}:{}", field(form, "timestamp"), field(form, "fullName"))
}

/// Imported on this device already, or by a version before `form_imports` (same row and name).
fn form_imported(conn: &Connection, form: &Record, n: i64) -> db::Result<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM form_imports WHERE key = ?1)
             OR EXISTS (SELECT 1 FROM students WHERE form_row = ?2 AND lower(trim(name)) = lower(trim(?3)))",
        params![form_key(form, n), n, field(form, "fullName")],
        |r| r.get(0),
    )?)
}

fn create_student(conn: &Connection, form: &Record, form_row: Option<i64>) -> db::Result<Value> {
    let id = form_student_id(form, form_row);
    if let Some(existing) = id.as_deref().map(|id| db::row_as_json(conn, "students", id)).transpose()?.flatten() {
        return Ok(existing);
    }
    let get = |k: &str| nonempty(&clean(k, field(form, k)));
    let card = get("memberCardNo");
    let stamp = DateTime::parse_from_rfc3339(field(form, "timestamp")).ok().map(|d| utc_stamp(&d.to_rfc3339(), ""));
    db::put(conn, "students", &json!({
        "id": id,
        "name": if field(form, "fullName").is_empty() { "Unnamed" } else { field(form, "fullName") },
        "phone": get("mobile"), "email": get("email"), "school": get("school"), "suggestions": get("suggestions"),
        "isMember": card.is_string() as i64, "memberCardNo": card,
        "studentNo": get("studentNo"), "formRow": form_row,
        "createdAt": stamp.unwrap_or_else(|| db::now(conn).unwrap_or_default()),
    }))
}

/// Fills the student's empty fields from the form. Returns false when nothing needed filling.
fn link_student(conn: &Connection, student_id: &str, form: &Record, form_row: Option<i64>) -> db::Result<bool> {
    let student = db::get(conn, "students", student_id)?.ok_or("Student not found")?;
    let mut patch = Map::new();
    for (key, local) in [("fullName", "name"), ("mobile", "phone"), ("email", "email"), ("school", "school"),
                         ("suggestions", "suggestions"), ("memberCardNo", "memberCardNo"), ("studentNo", "studentNo")] {
        let value = clean(key, field(form, key));
        let existing_empty = if key == "memberCardNo" {
            students::normalize_member_card(&text(&student[local])).is_none()
        } else {
            text(&student[local]).trim().is_empty()
        };
        if existing_empty && !value.is_empty() {
            patch.insert(local.into(), json!(value));
            if key == "memberCardNo" {
                patch.insert("isMember".into(), json!(1));
            }
        } else if key == "memberCardNo" && !text(&student[local]).trim().is_empty() && existing_empty {
            patch.insert("memberCardNo".into(), Value::Null);
            patch.insert("isMember".into(), json!(0));
        }
    }
    if student["formRow"].is_null() && form_row.is_some() {
        patch.insert("formRow".into(), json!(form_row));
    }
    if patch.is_empty() {
        return Ok(false);
    }
    db::update(conn, "students", student_id, &Value::Object(patch))?;
    Ok(true)
}

/// Older app versions gave each device its own id for the same form row. Keep the earliest
/// student of each form row and name (same choice on every device), move visits and plans to
/// it, fill its empty fields from the others, and delete the others. The name must match too:
/// a row number from a previously linked sheet can point at a different person.
fn merge_same_registration(conn: &Connection) -> db::Result<()> {
    let mut stmt = conn.prepare(
        "SELECT id FROM students WHERE deleted = 0 AND (form_row, lower(trim(name))) IN
           (SELECT form_row, lower(trim(name)) FROM students WHERE deleted = 0 AND form_row IS NOT NULL
            GROUP BY form_row, lower(trim(name)) HAVING COUNT(*) > 1)
         ORDER BY form_row, lower(trim(name)), created_at, id",
    )?;
    let ids: Vec<String> = stmt.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
    let mut keeper: Option<Value> = None;
    for id in ids {
        let Some(student) = db::get(conn, "students", &id)? else { continue };
        let same = |k: &Value| k["formRow"] == student["formRow"] && text(&k["name"]).trim().to_lowercase() == text(&student["name"]).trim().to_lowercase();
        let Some(keep) = keeper.as_ref().filter(|k| same(k)) else {
            keeper = Some(student);
            continue;
        };
        let keep_id = keep["id"].as_str().unwrap_or_default().to_string();
        let mut patch = Map::new();
        for key in ["name", "phone", "email", "school", "suggestions", "memberCardNo", "studentNo"] {
            if text(&keep[key]).trim().is_empty() && !text(&student[key]).trim().is_empty() {
                patch.insert(key.into(), student[key].clone());
            }
        }
        if patch.contains_key("memberCardNo") {
            patch.insert("isMember".into(), json!(1));
        }
        for tbl in ["visits", "plan_subs"] {
            for row in db::list_where(conn, tbl, "customerId", &id)? {
                db::update(conn, tbl, row["id"].as_str().unwrap_or_default(), &json!({ "customerId": keep_id, "customerName": keep["name"] }))?;
            }
        }
        db::soft_delete(conn, "students", &id)?;
        if !patch.is_empty() {
            keeper = Some(db::update(conn, "students", &keep_id, &Value::Object(patch))?);
        }
    }
    conn.execute(
        "DELETE FROM possible_duplicates WHERE form_row IN (SELECT form_row FROM students WHERE deleted = 0 AND form_row IS NOT NULL)",
        [],
    )?;
    Ok(())
}

fn store_duplicate(conn: &Connection, form: &Record, form_row: i64, candidates: &[String]) -> db::Result<()> {
    conn.execute(
        "INSERT INTO possible_duplicates (id, source, fields, candidates, form_row, created_at)
         SELECT ?1, 'form', ?2, ?3, ?4, ?5 WHERE NOT EXISTS (SELECT 1 FROM possible_duplicates WHERE form_row = ?4)",
        params![uuid::Uuid::new_v4().to_string(), serde_json::to_string(form)?, serde_json::to_string(candidates)?, form_row, db::now(conn)?],
    )?;
    Ok(())
}

fn is_blank_form_row(form: &Record) -> bool {
    field(form, "fullName").is_empty()
        && field(form, "mobile").is_empty()
        && field(form, "email").is_empty()
        && students::normalize_member_card(field(form, "memberCardNo")).is_none()
}

fn apply_forms(conn: &Connection, rows: &Value) -> db::Result<Option<String>> {
    let Some(list) = rows.as_array().filter(|l| !l.is_empty()) else { return Ok(None) };
    let headers: Vec<String> = list
        .iter()
        .filter_map(Value::as_object)
        .flat_map(|o| o.keys().filter(|k| *k != "_row").cloned())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let map = students::map_headers(&headers);
    let seen: i64 = db::get_meta(conn, "form_row_seen")?.and_then(|r| r.parse().ok()).unwrap_or(1);
    let start_row = form_start_row(conn)?;

    let mut forms = Vec::new();
    let mut numbers = Vec::new();
    let mut last = seen.max(start_row - 1);
    for r in list {
        let n = r["_row"].as_i64().unwrap_or(0);
        if n < start_row {
            continue;
        }
        last = last.max(n);
        let values: Vec<String> = headers.iter().map(|h| text(&r[h.as_str()])).collect();
        let form = map.record(&values);
        if is_blank_form_row(&form) || form_imported(conn, &form, n)? {
            continue;
        }
        forms.push(form);
        numbers.push(n);
    }

    // One row at a time, so a second submission by the same person links to the first.
    let mut known = student_records(conn)?;
    for (form, &n) in forms.iter().zip(&numbers) {
        let student = match students::match_row(form, &known) {
            Match::Link { student_id, .. } => {
                link_student(conn, &student_id, form, Some(n))?;
                known.retain(|k| field(k, "id") != student_id);
                db::get(conn, "students", &student_id)?
            }
            Match::New => Some(create_student(conn, form, Some(n))?).filter(|s| s["deleted"] != true),
            Match::PossibleDuplicate { candidates } => {
                store_duplicate(conn, form, n, &candidates)?;
                None
            }
        };
        conn.execute("INSERT OR IGNORE INTO form_imports (key) VALUES (?1)", [form_key(form, n)])?;
        known.extend(student.as_ref().map(student_record));
    }
    db::set_meta(conn, "form_row_seen", &last.to_string())?;
    Ok((!map.unknown.is_empty()).then(|| format!("Ignored unknown Form columns: {}", map.unknown.join(", "))))
}

/// Pull first so a row edited on two devices is merged before the sheet sees it, then push.
pub fn sync_once(db: &Mutex<Connection>, token: &str, send: &mut impl FnMut(&Value) -> Reply) -> Result<(), String> {
    let result = pull(db, token, send).and_then(|a| Ok(a.or(push(db, token, send)?)));
    let conn = lock(db)?;
    match result {
        Ok(warning) => {
            let now = db::now(&conn).map_err(es)?;
            db::set_meta(&conn, "last_sync_at", &now).map_err(es)?;
            db::set_meta(&conn, "last_error", &warning.unwrap_or_default()).map_err(es)
        }
        Err(e) => {
            db::set_meta(&conn, "last_error", &e).map_err(es)?;
            Err(e)
        }
    }
}

// ---------- transport ----------

pub fn http(url: &str) -> impl FnMut(&Value) -> Reply + use<> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(90))).build().into();
    let url = url.to_string();
    move |body| {
        let mut resp = agent.post(&url).send_json(body).map_err(|e| format!("Could not reach the sheet: {e}"))?;
        resp.body_mut().with_config().limit(64 * 1024 * 1024).read_json::<Value>().map_err(|_| NOT_JSON.to_string())
    }
}

fn config(conn: &Connection) -> db::Result<Option<(String, String)>> {
    Ok(db::get_meta(conn, "sheet_url")?.zip(db::get_meta(conn, "sheet_token")?))
}

fn saved(db: &Mutex<Connection>) -> Result<Option<(String, String)>, String> {
    let conn = lock(db)?;
    config(&conn).map_err(es)
}

fn run_configured(db: &Mutex<Connection>, st: &SyncState) -> Result<bool, String> {
    let Some((url, token)) = saved(db)? else { return Ok(false) };
    let _one_at_a_time = st.running.lock().unwrap_or_else(|e| e.into_inner());
    sync_once(db, &token, &mut http(&url)).map(|_| true)
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last = Instant::now() - MIN_GAP;
        loop {
            if let Some(gap) = MIN_GAP.checked_sub(last.elapsed()) {
                std::thread::sleep(gap);
            }
            let (db, st) = (app.state::<Mutex<Connection>>(), app.state::<SyncState>());
            let _ = run_configured(&db, &st);
            last = Instant::now();
            let mut woken = WAKE.0.lock().unwrap_or_else(|e| e.into_inner());
            if !*woken {
                woken = WAKE.1.wait_timeout(woken, POLL).unwrap_or_else(|e| e.into_inner()).0;
            }
            *woken = false;
        }
    });
}

// ---------- PIN ----------

fn hash_pin(salt: &str, pin: &str) -> String {
    let mut digest = Sha256::digest(format!("{salt}:{pin}"));
    for _ in 0..PIN_ROUNDS {
        digest = Sha256::digest(digest);
    }
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn valid_pin(pin: &str) -> Result<(), String> {
    if (4..=8).contains(&pin.len()) && pin.bytes().all(|b| b.is_ascii_digit()) {
        Ok(())
    } else {
        Err("PIN must be 4 to 8 digits".into())
    }
}

fn store_pin(conn: &Connection, pin: &str) -> Result<(), String> {
    valid_pin(pin)?;
    let salt = uuid::Uuid::new_v4().to_string();
    db::set_meta(conn, "sheet_pin_salt", &salt).map_err(es)?;
    db::set_meta(conn, "sheet_pin_hash", &hash_pin(&salt, pin)).map_err(es)
}

fn has_pin(conn: &Connection) -> Result<bool, String> {
    Ok(db::get_meta(conn, "sheet_pin_hash").map_err(es)?.is_some())
}

// ---------- operations ----------

pub fn status(db: &Mutex<Connection>, st: &SyncState) -> CmdResult {
    let conn = lock(db)?;
    let unlocked = st.unlocked.load(Ordering::SeqCst);
    let configured = config(&conn).map_err(es)?.is_some();
    let last_sync = db::get_meta(&conn, "last_sync_at").map_err(es)?;
    let count = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0)).map_err(es);
    let stale = configured
        && match &last_sync {
            Some(t) => conn
                .query_row("SELECT (julianday('now') - julianday(?1)) * 24 > ?2", params![t, STALE_HOURS], |r| r.get::<_, bool>(0))
                .map_err(es)?,
            None => false,
        };
    let form_tab = db::get_meta(&conn, "sheet_form_tab").map_err(es)?.filter(|s| !s.is_empty());
    let form_url = db::get_meta(&conn, "sheet_form_url").map_err(es)?.filter(|s| !s.is_empty());
    let form_start_row = form_start_row(&conn).map_err(es)?;
    let form_row_seen: i64 = db::get_meta(&conn, "form_row_seen").map_err(es)?.and_then(|r| r.parse().ok()).unwrap_or(1);
    let has_form_trigger = db::get_meta(&conn, "sheet_has_form_trigger").map_err(es)?.and_then(|v| match v.as_str() {
        "true" => Some(true),
        "false" => Some(false),
        _ => None,
    });
    let tabs: Vec<String> = db::get_meta(&conn, "sheet_tabs")
        .map_err(es)?
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    Ok(json!({
        "configured": configured,
        "url": if unlocked { db::get_meta(&conn, "sheet_url").map_err(es)? } else { None },
        "hasPin": has_pin(&conn)?,
        "unlocked": unlocked,
        "lastSyncAt": last_sync,
        "lastError": db::get_meta(&conn, "last_error").map_err(es)?.filter(|e| !e.is_empty()),
        "pendingCount": count("SELECT COUNT(*) FROM outbox")?,
        "duplicateCount": count("SELECT COUNT(*) FROM possible_duplicates")?,
        "stale": stale,
        "formTab": form_tab,
        "formUrl": form_url,
        "formStartRow": form_start_row,
        "formRowSeen": form_row_seen,
        "hasFormTrigger": has_form_trigger,
        "tabs": tabs,
    }))
}

fn require_unlocked(st: &SyncState) -> Result<(), String> {
    if st.unlocked.load(Ordering::SeqCst) { Ok(()) } else { Err("Enter the PIN first".into()) }
}

pub fn set_pin(db: &Mutex<Connection>, st: &SyncState, pin: &str) -> CmdResult {
    {
        let conn = lock(db)?;
        if has_pin(&conn)? {
            require_unlocked(st)?;
        }
        store_pin(&conn, pin)?;
    }
    st.unlocked.store(true, Ordering::SeqCst);
    status(db, st)
}

pub fn unlock(db: &Mutex<Connection>, st: &SyncState, pin: &str) -> CmdResult {
    let mut fails = st.pin_fails.lock().map_err(es)?;
    if let Some(until) = fails.1 {
        let now = std::time::Instant::now();
        if now < until {
            return Err(format!("Too many wrong PINs. Try again in {} s", (until - now).as_secs() + 1));
        }
        *fails = (0, None);
    }
    {
        let conn = lock(db)?;
        let (Some(salt), Some(hash)) = (db::get_meta(&conn, "sheet_pin_salt").map_err(es)?, db::get_meta(&conn, "sheet_pin_hash").map_err(es)?) else {
            return Err("No PIN set yet".into());
        };
        if !same(&hash, &hash_pin(&salt, pin)) {
            fails.0 += 1;
            if fails.0 >= PIN_MAX_TRIES {
                fails.1 = Some(std::time::Instant::now() + PIN_LOCKOUT);
            }
            return Err("Wrong PIN".into());
        }
    }
    *fails = (0, None);
    drop(fails);
    st.unlocked.store(true, Ordering::SeqCst);
    status(db, st)
}

pub fn reset_pin(db: &Mutex<Connection>, st: &SyncState, token: &str, new_pin: &str) -> CmdResult {
    {
        let conn = lock(db)?;
        let saved = db::get_meta(&conn, "sheet_token").map_err(es)?.ok_or("No sheet is connected, so there is no token to check")?;
        if !same(&saved, token.trim()) {
            return Err("Wrong token".into());
        }
        store_pin(&conn, new_pin)?;
    }
    st.unlocked.store(true, Ordering::SeqCst);
    status(db, st)
}

fn valid_url(url: &str) -> bool {
    url.strip_prefix("https://script.google.com/").is_some_and(|rest| rest.contains("macros/") && rest.ends_with("/exec"))
}

/// Everything must reach the new sheet: queue all rows and forget what the old sheet had.
fn reset_for_new_sheet(conn: &Connection) -> db::Result<()> {
    let now = db::now(conn)?;
    conn.execute_batch(
        "DELETE FROM sync_base;
         DELETE FROM possible_duplicates;
         DELETE FROM form_imports;
         DELETE FROM meta WHERE key IN (
             'last_pull', 'form_row_seen', 'last_sync_at', 'last_error',
             'sheet_form_tab', 'sheet_form_url', 'sheet_form_start_row', 'sheet_tabs', 'sheet_has_form_trigger'
         );
         UPDATE students SET form_row = NULL;",
    )?;
    for tab in TABS {
        conn.execute(
            &format!("INSERT INTO outbox (tbl, id, queued_at) SELECT '{0}', id, ?1 FROM {0} WHERE true
                      ON CONFLICT(tbl, id) DO UPDATE SET queued_at = excluded.queued_at", tab.tbl),
            [&now],
        )?;
    }
    Ok(())
}

fn delete_meta(conn: &Connection, key: &str) -> db::Result<()> {
    conn.execute("DELETE FROM meta WHERE key = ?1", [key])?;
    Ok(())
}

fn save_opt_meta(conn: &Connection, key: &str, val: Option<&str>) -> db::Result<()> {
    match val.map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => db::set_meta(conn, key, s),
        None => delete_meta(conn, key),
    }
}

fn save_sheet_meta(conn: &Connection, reply: &Value, clear_missing: bool) -> db::Result<()> {
    if reply.get("formTab").is_some() || clear_missing {
        save_opt_meta(conn, "sheet_form_tab", reply["formTab"].as_str())?;
    }
    if reply.get("formUrl").is_some() || clear_missing {
        save_opt_meta(conn, "sheet_form_url", reply["formUrl"].as_str())?;
    }
    if let Some(start) = reply["formStartRow"].as_i64() {
        if start >= 2 {
            db::set_meta(conn, "sheet_form_start_row", &start.to_string())?;
        } else {
            delete_meta(conn, "sheet_form_start_row")?;
        }
    } else if clear_missing {
        delete_meta(conn, "sheet_form_start_row")?;
    }
    if let Some(tabs) = reply["tabs"].as_array() {
        let names: Vec<String> = tabs.iter().filter_map(|v| v.as_str().map(String::from)).collect();
        db::set_meta(conn, "sheet_tabs", &serde_json::to_string(&names)?)?;
    } else if clear_missing {
        delete_meta(conn, "sheet_tabs")?;
    }
    if reply.get("hasFormTrigger").is_some() || clear_missing {
        match reply["hasFormTrigger"].as_bool() {
            Some(b) => db::set_meta(conn, "sheet_has_form_trigger", if b { "true" } else { "false" })?,
            None => delete_meta(conn, "sheet_has_form_trigger")?,
        }
    }
    Ok(())
}

pub fn connect(
    db: &Mutex<Connection>,
    st: &SyncState,
    url: &str,
    token: &str,
    start_row: Option<i64>,
    send: &mut impl FnMut(&Value) -> Reply,
) -> CmdResult {
    require_unlocked(st)?;
    let (url, token) = (url.trim(), token.trim());
    if !valid_url(url) {
        return Err("Link is not an Apps Script web app (it should start with https://script.google.com/macros/s/ and end with /exec)".into());
    }
    if token.is_empty() {
        return Err("Enter the token".into());
    }
    let mut reply = send(&json!({ "token": token, "action": "ping" })).map_err(|e| {
        if e == NOT_JSON { "Link is not an Apps Script web app (or it is not shared with Anyone)".to_string() } else { e }
    })?;
    if reply["ok"] != Value::Bool(true) {
        return Err(match reply["error"].as_str() {
            Some("unknown action") => "The script is out of date: paste the latest Code.gs and deploy a new version".into(),
            Some(e) => format!("Sheet refused the request: {e}"),
            None => "Wrong token".into(),
        });
    }
    let custom_start = start_row.filter(|&r| r >= 2);
    if let Some(r) = custom_start {
        let cfg = send(&json!({ "token": token, "action": "configure", "formStartRow": r }))?;
        if cfg["ok"] == Value::Bool(true) {
            reply = cfg;
        } else if cfg["error"].as_str() != Some("unknown action") {
            check(cfg)?;
        }
    }
    {
        let conn = lock(db)?;
        db::atomic(&conn, || {
            if db::get_meta(&conn, "sheet_url")?.as_deref() != Some(url) {
                reset_for_new_sheet(&conn)?;
            }
            db::set_meta(&conn, "sheet_url", url)?;
            db::set_meta(&conn, "sheet_token", token)?;
            save_sheet_meta(&conn, &reply, true)?;
            if let Some(r) = custom_start {
                db::set_meta(&conn, "sheet_form_start_row", &r.to_string())?;
                db::set_meta(&conn, "form_row_seen", &(r - 1).to_string())?;
                conn.execute("DELETE FROM possible_duplicates WHERE form_row < ?1", [r])?;
            } else {
                let effective = form_start_row(&conn)?;
                if effective > 2 && db::get_meta(&conn, "form_row_seen")?.is_none() {
                    db::set_meta(&conn, "form_row_seen", &(effective - 1).to_string())?;
                }
            }
            Ok(())
        })
        .map_err(es)?;
    }
    nudge();
    status(db, st)
}

pub fn configure(
    db: &Mutex<Connection>,
    st: &SyncState,
    start_row: Option<i64>,
    form_tab: Option<String>,
    send: &mut impl FnMut(&Value) -> Reply,
) -> CmdResult {
    require_unlocked(st)?;
    let (_, token) = saved(db)?.ok_or("Connect a sheet first")?;
    let mut req = Map::new();
    req.insert("token".into(), json!(token));
    req.insert("action".into(), json!("configure"));
    let normalized_start = start_row.map(|r| r.max(2));
    if let Some(r) = normalized_start {
        req.insert("formStartRow".into(), json!(r));
    }
    if let Some(tab) = &form_tab {
        req.insert("formTab".into(), json!(tab.trim()));
    }
    let reply = check(send(&Value::Object(req))?)?;
    {
        let conn = lock(db)?;
        db::atomic(&conn, || {
            let prev_start = form_start_row(&conn)?;
            save_sheet_meta(&conn, &reply, false)?;
            if let Some(r) = normalized_start {
                db::set_meta(&conn, "sheet_form_start_row", &r.to_string())?;
            }
            let new_start = normalized_start.unwrap_or_else(|| form_start_row(&conn).unwrap_or(2));
            if new_start != prev_start {
                db::set_meta(&conn, "form_row_seen", &(new_start - 1).max(1).to_string())?;
                conn.execute("DELETE FROM possible_duplicates WHERE form_row < ?1", [new_start])?;
            }
            Ok(())
        })
        .map_err(es)?;
    }
    nudge();
    status(db, st)
}

pub fn setup_form(
    db: &Mutex<Connection>,
    st: &SyncState,
    create_form: bool,
    form_start_row_arg: Option<i64>,
    form_title: Option<String>,
    force_new: Option<bool>,
    send: &mut impl FnMut(&Value) -> Reply,
) -> CmdResult {
    require_unlocked(st)?;
    let (_, token) = saved(db)?.ok_or("Connect a sheet first")?;
    let mut req = Map::new();
    req.insert("token".into(), json!(token));
    req.insert("action".into(), json!("setup"));
    req.insert("createForm".into(), json!(create_form));
    if force_new.unwrap_or(false) {
        req.insert("forceNew".into(), json!(true));
    }
    let normalized_start = form_start_row_arg.map(|r| r.max(2));
    if let Some(r) = normalized_start {
        req.insert("formStartRow".into(), json!(r));
    }
    if let Some(title) = form_title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        req.insert("formTitle".into(), json!(title));
    }
    let reply = check(send(&Value::Object(req))?)?;
    {
        let conn = lock(db)?;
        db::atomic(&conn, || {
            save_sheet_meta(&conn, &reply, false)?;
            if let Some(r) = normalized_start {
                db::set_meta(&conn, "sheet_form_start_row", &r.to_string())?;
                db::set_meta(&conn, "form_row_seen", &(r - 1).max(1).to_string())?;
                conn.execute("DELETE FROM possible_duplicates WHERE form_row < ?1", [r])?;
            } else if force_new.unwrap_or(false) {
                db::set_meta(&conn, "sheet_form_start_row", "2")?;
                db::set_meta(&conn, "form_row_seen", "1")?;
            } else if let Some(r) = reply["formStartRow"].as_i64().filter(|&r| r > 2)
                && db::get_meta(&conn, "form_row_seen")?.is_none()
            {
                db::set_meta(&conn, "form_row_seen", &(r - 1).to_string())?;
            }
            Ok(())
        })
        .map_err(es)?;
    }
    nudge();
    status(db, st)
}

pub fn disconnect(db: &Mutex<Connection>, st: &SyncState) -> CmdResult {
    require_unlocked(st)?;
    lock(db)?
        .execute(
            "DELETE FROM meta WHERE key IN (
                'sheet_url', 'sheet_token', 'sheet_form_tab', 'sheet_form_url',
                'sheet_form_start_row', 'sheet_tabs', 'sheet_has_form_trigger'
            )",
            [],
        )
        .map_err(es)?;
    status(db, st)
}

pub fn preview(db: &Mutex<Connection>, st: &SyncState, tab: &str, send: &mut impl FnMut(&Value) -> Reply) -> CmdResult {
    require_unlocked(st)?;
    let (_, token) = saved(db)?.ok_or("Connect a sheet first")?;
    let reply = check(send(&json!({ "token": token, "action": "preview", "tab": tab, "limit": 50 }))?)?;
    let headers: Vec<String> = reply["headers"].as_array().map(|h| h.iter().map(text).collect()).unwrap_or_default();
    let rows: Vec<Vec<String>> = reply["rows"].as_array().map(|r| r.iter().map(|row| row.as_array().map(|c| c.iter().map(text).collect()).unwrap_or_default()).collect()).unwrap_or_default();
    let resolved_tab = reply["resolvedTab"].as_str().unwrap_or(tab);
    Ok(json!({ "headers": headers, "rows": rows, "resolvedTab": resolved_tab }))
}

pub fn sync_with(db: &Mutex<Connection>, st: &SyncState, send: &mut impl FnMut(&Value) -> Reply) -> CmdResult {
    let (_, token) = saved(db)?.ok_or("Connect a sheet first")?;
    {
        let _one_at_a_time = st.running.lock().unwrap_or_else(|e| e.into_inner());
        let _ = sync_once(db, &token, send);
    }
    status(db, st)
}

// ---------- duplicates and search ----------

pub fn duplicates(db: &Mutex<Connection>) -> CmdResult {
    let conn = lock(db)?;
    duplicates_json(&conn).map_err(es)
}

fn duplicates_json(conn: &Connection) -> db::Result<Value> {
    let mut stmt = conn.prepare("SELECT id, source, fields, candidates FROM possible_duplicates ORDER BY form_row, rowid")?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?)))?;
    let mut out = Vec::new();
    for row in rows {
        let (id, source, fields, candidates) = row?;
        let form: Record = serde_json::from_str(&fields)?;
        let ids: Vec<String> = serde_json::from_str(&candidates)?;
        let people: Vec<Value> = ids.iter().filter_map(|c| db::get(conn, "students", c).transpose()).collect::<db::Result<_>>()?;
        let shown: Map<String, Value> = ["fullName", "mobile", "email", "school", "memberCardNo"]
            .iter()
            .map(|k| (k.to_string(), json!(field(&form, k))))
            .collect();
        out.push(json!({ "id": id, "source": source, "fields": shown, "candidates": people }));
    }
    Ok(Value::Array(out))
}

pub fn resolve(db: &Mutex<Connection>, id: &str, action: &str, student_id: Option<&str>) -> CmdResult {
    let conn = lock(db)?;
    db::atomic(&conn, || {
        let (fields, candidates, form_row): (String, String, Option<i64>) = conn
            .query_row("SELECT fields, candidates, form_row FROM possible_duplicates WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(|_| "That duplicate was already handled")?;
        let form: Record = serde_json::from_str(&fields)?;
        match action {
            "link" => {
                let first: Vec<String> = serde_json::from_str(&candidates)?;
                let target = student_id.map(String::from).or_else(|| first.into_iter().next()).ok_or("Choose which student to link")?;
                link_student(&conn, &target, &form, form_row)?;
            }
            "new" => {
                // The stable id may belong to a student deleted earlier: staff asked for it back.
                let s = create_student(&conn, &form, form_row)?;
                if s["deleted"] == true {
                    db::update(&conn, "students", s["id"].as_str().unwrap_or_default(), &json!({ "deleted": false }))?;
                }
            }
            "dismiss" => {}
            other => return Err(format!("Unknown action: {other}").into()),
        }
        conn.execute("DELETE FROM possible_duplicates WHERE id = ?1", [id])?;
        Ok(())
    })
    .map_err(es)?;
    duplicates_json(&conn).map_err(es)
}

pub fn find_students(db: &Mutex<Connection>, query: &str, limit: usize) -> CmdResult {
    let conn = lock(db)?;
    let records = student_records(&conn).map_err(es)?;
    let found = search::search(query, &records, limit)
        .iter()
        .filter_map(|id| db::get(&conn, "students", id).transpose())
        .collect::<db::Result<Vec<_>>>()
        .map_err(es)?;
    Ok(Value::Array(found))
}

// ---------- Tauri commands ----------

#[tauri::command]
pub fn sheet_status(db: Db, st: State<SyncState>) -> CmdResult {
    status(&db, &st)
}

#[tauri::command]
pub fn sheet_set_pin(db: Db, st: State<SyncState>, pin: String) -> CmdResult {
    set_pin(&db, &st, &pin)
}

#[tauri::command]
pub fn sheet_unlock(db: Db, st: State<SyncState>, pin: String) -> CmdResult {
    unlock(&db, &st, &pin)
}

#[tauri::command]
pub fn sheet_lock(db: Db, st: State<SyncState>) -> CmdResult {
    st.unlocked.store(false, Ordering::SeqCst);
    status(&db, &st)
}

#[tauri::command]
pub fn sheet_reset_pin(db: Db, st: State<SyncState>, token: String, new_pin: String) -> CmdResult {
    reset_pin(&db, &st, &token, &new_pin)
}

#[tauri::command]
pub async fn sheet_connect(
    db: Db<'_>,
    st: State<'_, SyncState>,
    url: String,
    token: String,
    start_row: Option<i64>,
) -> CmdResult {
    connect(&db, &st, &url, &token, start_row, &mut http(url.trim()))
}

#[tauri::command]
pub async fn sheet_configure(
    db: Db<'_>,
    st: State<'_, SyncState>,
    start_row: Option<i64>,
    form_tab: Option<String>,
) -> CmdResult {
    let url = saved(&db)?.map(|c| c.0).unwrap_or_default();
    configure(&db, &st, start_row, form_tab, &mut http(&url))
}

#[tauri::command]
pub async fn sheet_setup_form(
    db: Db<'_>,
    st: State<'_, SyncState>,
    create_form: bool,
    form_start_row: Option<i64>,
    form_title: Option<String>,
    force_new: Option<bool>,
) -> CmdResult {
    let url = saved(&db)?.map(|c| c.0).unwrap_or_default();
    setup_form(&db, &st, create_form, form_start_row, form_title, force_new, &mut http(&url))
}

#[tauri::command]
pub fn sheet_disconnect(db: Db, st: State<SyncState>) -> CmdResult {
    disconnect(&db, &st)
}

#[tauri::command]
pub async fn sync_now(db: Db<'_>, st: State<'_, SyncState>) -> CmdResult {
    let url = saved(&db)?.map(|c| c.0).unwrap_or_default();
    sync_with(&db, &st, &mut http(&url))
}

#[tauri::command]
pub async fn sheet_preview(db: Db<'_>, st: State<'_, SyncState>, tab: String) -> CmdResult {
    let url = saved(&db)?.map(|c| c.0).unwrap_or_default();
    preview(&db, &st, &tab, &mut http(&url))
}

#[tauri::command]
pub fn search_students(db: Db, query: String, limit: Option<u32>) -> CmdResult {
    find_students(&db, &query, limit.unwrap_or(20) as usize)
}

#[tauri::command]
pub fn list_duplicates(db: Db) -> CmdResult {
    duplicates(&db)
}

#[tauri::command]
pub fn resolve_duplicate(db: Db, id: String, action: String, student_id: Option<String>) -> CmdResult {
    resolve(&db, &id, &action, student_id.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[derive(Default)]
    struct Fake {
        rows: BTreeMap<String, BTreeMap<String, Value>>,
        forms: Vec<Value>,
        log: Vec<Value>,
        offline: bool,
        only_action: &'static str,
        serial: u32,
        // Another device's write that lands between our pull and our push.
        race: Option<(String, String, Value)>,
        form_tab: Option<String>,
        form_url: Option<String>,
        form_start_row: Option<i64>,
        has_form_trigger: Option<bool>,
        tabs: Vec<String>,
        preview_resolved_tab: Option<String>,
        legacy_no_configure: bool,
    }

    const REMOTE_LATER: &str = "2099-01-01T00:00:00.000Z";

    impl Fake {
        fn ping_payload(&self) -> Value {
            let mut out = json!({
                "ok": true,
                "serverTime": "2026-11-29T00:00:00.000Z",
                "tabs": self.tabs,
            });
            if let Some(t) = &self.form_tab {
                out["formTab"] = json!(t);
            }
            if let Some(u) = &self.form_url {
                out["formUrl"] = json!(u);
            }
            if let Some(r) = self.form_start_row {
                out["formStartRow"] = json!(r);
            }
            if let Some(b) = self.has_form_trigger {
                out["hasFormTrigger"] = json!(b);
            }
            out
        }

        fn handle(&mut self, req: &Value) -> Reply {
            self.log.push(req.clone());
            if self.offline && (self.only_action.is_empty() || req["action"] == self.only_action) {
                return Err("Could not reach the sheet: offline".into());
            }
            if req["token"] != "tok" {
                return Ok(json!({ "ok": false }));
            }
            match req["action"].as_str().unwrap() {
                "ping" => Ok(self.ping_payload()),
                "configure" => {
                    if self.legacy_no_configure {
                        return Ok(json!({ "ok": false, "error": "unknown action" }));
                    }
                    if let Some(r) = req["formStartRow"].as_i64() {
                        self.form_start_row = Some(r);
                    }
                    if let Some(t) = req["formTab"].as_str() {
                        self.form_tab = if t.is_empty() { None } else { Some(t.to_string()) };
                    }
                    Ok(self.ping_payload())
                }
                "setup" => {
                    if req["createForm"] == true {
                        self.form_tab = Some("Form Responses 1".into());
                        self.form_url = Some("https://docs.google.com/forms/d/e/NEWFORM/viewform".into());
                    }
                    self.has_form_trigger = Some(true);
                    if let Some(r) = req["formStartRow"].as_i64() {
                        self.form_start_row = Some(r);
                    }
                    if !self.tabs.contains(&"Students".to_string()) {
                        self.tabs.push("Students".into());
                    }
                    Ok(self.ping_payload())
                }
                "preview" => {
                    let mut out = json!({ "ok": true, "headers": ["a", "b"], "rows": [["1", null], [2, true]] });
                    if let Some(rt) = &self.preview_resolved_tab {
                        out["resolvedTab"] = json!(rt);
                    }
                    Ok(out)
                }
                "push" => {
                    if let Some((tab, id, row)) = self.race.take() {
                        self.rows.entry(tab).or_default().insert(id, row);
                    }
                    let mut assigned = Map::new();
                    let mut stale = Vec::new();
                    for (tab, list) in req["rows"].as_object().unwrap() {
                        for row in list.as_array().unwrap() {
                            let stamp = row["updatedAt"].as_str().unwrap();
                            assert!(stamp.len() == 24 && stamp.ends_with('Z') && stamp.as_bytes()[19] == b'.', "{stamp}");
                            let table = self.rows.entry(tab.clone()).or_default();
                            let id = row["id"].as_str().unwrap().to_string();
                            let mut stored = table.get(&id).cloned().unwrap_or(json!({}));
                            if stored["updatedAt"].as_str() > row["updatedAt"].as_str() {
                                stale.push(json!(id));
                                continue;
                            }
                            for (k, v) in row.as_object().unwrap() {
                                stored[k] = v.clone();
                            }
                            if tab == "Students" {
                                if stored["studentNo"].as_str().unwrap_or("").is_empty() {
                                    self.serial += 1;
                                    stored["studentNo"] = json!(format!("SC-{:05}-ABCD", self.serial));
                                }
                                assigned.insert(id.clone(), stored["studentNo"].clone());
                            }
                            table.insert(id, stored);
                        }
                    }
                    Ok(json!({ "ok": true, "serverTime": "2026-11-29T00:00:00.000Z", "assigned": assigned, "rejected": [], "stale": stale }))
                }
                "pull" => {
                    let since = req["since"].as_str().unwrap();
                    let after = req["sinceRow"].as_i64().unwrap();
                    let mut rows = Map::new();
                    for (tab, table) in &self.rows {
                        let list: Vec<_> = table.values().filter(|r| r["updatedAt"].as_str().unwrap() > since).cloned().collect();
                        rows.insert(tab.clone(), json!(list));
                    }
                    let forms: Vec<_> = self.forms.iter().filter(|f| f["_row"].as_i64().unwrap() > after).collect();
                    Ok(json!({ "ok": true, "serverTime": "2026-11-29T00:00:00.000Z", "rows": rows, "formRows": forms }))
                }
                other => panic!("unexpected action {other}"),
            }
        }

        fn row(&self, tab: &str, id: &str) -> &Value {
            &self.rows[tab][id]
        }

        fn pushes(&self) -> Vec<&Value> {
            self.log.iter().filter(|r| r["action"] == "push").collect()
        }
    }

    fn setup() -> (Mutex<Connection>, SyncState) {
        (Mutex::new(db::open_in_memory().unwrap()), SyncState::default())
    }

    fn run(db: &Mutex<Connection>, fake: &mut Fake) -> Result<(), String> {
        sync_once(db, "tok", &mut |r| fake.handle(r))
    }

    fn put(db: &Mutex<Connection>, tbl: &str, row: Value) -> Value {
        db::put(&db.lock().unwrap(), tbl, &row).unwrap()
    }

    fn local(db: &Mutex<Connection>, tbl: &str, id: &str) -> Value {
        db::row_as_json(&db.lock().unwrap(), tbl, id).unwrap().unwrap()
    }

    fn pending(db: &Mutex<Connection>) -> usize {
        db::pending_outbox(&db.lock().unwrap(), 10_000).unwrap().len()
    }

    fn student(name: &str) -> Value {
        json!({ "name": name, "phone": "09171234567", "isMember": 1, "createdAt": "2026-11-29T00:00:00.000Z" })
    }

    #[test]
    fn push_maps_tabs_columns_and_applies_student_no() {
        let (db, _) = setup();
        let s = put(&db, "students", student("Maria"));
        let sid = s["id"].as_str().unwrap();
        put(&db, "plan_subs", json!({ "customerId": sid, "customerName": "Maria", "planType": "weekly", "startDate": "2026-11-29",
            "endDate": "2026-12-06", "price": 800, "isMember": 1, "active": 1 }));
        put(&db, "expenses", json!({ "createdAt": "x", "category": "c", "amount": 5, "method": "cash", "note": "", "staffName": "s" }));
        let mut fake = Fake::default();
        run(&db, &mut fake).unwrap();

        let push = fake.pushes()[0].clone();
        assert_eq!(push["deviceId"], db::device_id(&db.lock().unwrap()).unwrap());
        let tabs: Vec<_> = push["rows"].as_object().unwrap().keys().cloned().collect();
        assert_eq!(tabs, ["Expenses", "PlanSubs", "Students"]);
        let row = &push["rows"]["Students"][0];
        assert_eq!((&row["fullName"], &row["mobile"], &row["isMember"], &row["deleted"]), (&json!("Maria"), &json!("09171234567"), &json!(true), &json!(false)));
        assert!(row.get("name").is_none() && row.get("createdAt").is_none());
        assert_eq!(push["rows"]["PlanSubs"][0]["studentId"], sid);
        assert_eq!(push["rows"]["PlanSubs"][0]["active"], true);
        assert_eq!(push["rows"]["Expenses"][0]["note"], "");

        let after = local(&db, "students", sid);
        assert_eq!(after["studentNo"], "SC-00001-ABCD");
        assert_eq!(after["updatedAt"], s["updatedAt"], "assigned number is not a local edit");
        assert_eq!(pending(&db), 0);
        assert_eq!(db::get_base(&db.lock().unwrap(), "students", sid).unwrap().unwrap()["studentNo"], "SC-00001-ABCD");
        assert!(db::get_meta(&db.lock().unwrap(), "last_sync_at").unwrap().is_some());
    }

    #[test]
    fn room_tabs_push_and_pull() {
        let (db, _) = setup();
        let b = {
            let c = db.lock().unwrap();
            let b = crate::room::op_create(&c, "2026-11-30T01:00:00.000Z", crate::room::RoomBookingInput {
                id: None, customer_name: "Ana".into(), contact: None, pax: 8,
                start_at: "2026-12-01T10:00".into(), end_at: "2026-12-01T14:00".into(), notes: None, downpayment: None,
            }).unwrap();
            crate::room::op_add_charge(&c, b["id"].as_str().unwrap(), "Extra chairs", 100).unwrap();
            b
        };
        let mut fake = Fake::default();
        run(&db, &mut fake).unwrap();
        let rows = fake.pushes()[0]["rows"].clone();
        let booking = &rows["RoomBookings"][0];
        assert_eq!((&booking["customerName"], &booking["total"], &booking["startAt"]), (&json!("Ana"), &json!(1240), &json!("2026-12-01T10:00")));
        assert_eq!((&rows["RoomCharges"][0]["bookingId"], &rows["RoomCharges"][0]["amount"]), (&b["id"], &json!(100)));
        assert_eq!(pending(&db), 0);

        fake.rows.entry("RoomBookings".into()).or_default().insert("r1".into(), json!({
            "id": "r1", "updatedAt": REMOTE_LATER, "deviceId": "other", "deleted": false, "customerName": "Ben", "contact": "", "pax": 3,
            "startAt": "2026-12-02T09:00", "endAt": "2026-12-02T12:00", "status": "reserved", "total": 1000, "downpayment": 500,
            "paid": 500, "notes": "", "createdAt": "x", "extensionHours": 0 }));
        run(&db, &mut fake).unwrap();
        let r = local(&db, "room_bookings", "r1");
        assert_eq!((&r["customerName"], &r["status"], &r["paid"]), (&json!("Ben"), &json!("reserved"), &json!(500)));
    }

    #[test]
    fn utc_stamp_converts_offsets() {
        assert_eq!(utc_stamp("2026-11-29T08:00:00+08:00", ""), "2026-11-29T00:00:00.000Z");
        assert_eq!(utc_stamp("garbage", "fallback"), "fallback");
    }

    #[test]
    fn failed_push_keeps_outbox_and_records_error() {
        let (db, st) = setup();
        put(&db, "students", student("Maria"));
        let mut fake = Fake { offline: true, only_action: "push", ..Default::default() };
        assert!(run(&db, &mut fake).is_err());
        assert_eq!(fake.pushes().len(), 1, "pull succeeded, push failed");
        assert_eq!(pending(&db), 1);
        assert!(db::get_meta(&db.lock().unwrap(), "last_sync_at").unwrap().is_none());
        assert!(status(&db, &st).unwrap()["lastError"].as_str().unwrap().contains("offline"));

        fake.offline = false;
        run(&db, &mut fake).unwrap();
        assert_eq!(pending(&db), 0);
        assert_eq!(status(&db, &st).unwrap()["lastError"], Value::Null);
    }

    #[test]
    fn wrong_token_is_reported() {
        let (db, _) = setup();
        let mut fake = Fake::default();
        let err = sync_once(&db, "nope", &mut |r| fake.handle(r)).unwrap_err();
        assert_eq!(err, "Wrong token");
    }

    #[test]
    fn pull_applies_remote_rows_without_queueing() {
        let (db, _) = setup();
        let mut fake = Fake::default();
        fake.rows.entry("Products".into()).or_default().insert("p1".into(), json!({
            "id": "p1", "updatedAt": REMOTE_LATER, "deviceId": "other", "deleted": false,
            "name": "Latte", "category": "iced_coffee", "price": 99, "active": true }));
        fake.rows.entry("Settings".into()).or_default().insert("shopName".into(), json!({
            "id": "shopName", "updatedAt": REMOTE_LATER, "deviceId": "other", "deleted": false, "key": "shopName", "value": "Remote Shop" }));
        run(&db, &mut fake).unwrap();
        let p = local(&db, "products", "p1");
        assert_eq!((&p["name"], &p["price"], &p["active"], &p["deviceId"]), (&json!("Latte"), &json!(99), &json!(1), &json!("other")));
        assert_eq!(db::get_app_settings(&db.lock().unwrap()).unwrap().shop_name, "Remote Shop");
        assert_eq!(pending(&db), 0);
        assert_eq!(fake.pushes().len(), 0);
    }

    #[test]
    fn concurrent_edits_merge_field_wise_and_push_back() {
        let (db, _) = setup();
        let sid = put(&db, "students", student("Maria"))["id"].as_str().unwrap().to_string();
        let mut fake = Fake::default();
        run(&db, &mut fake).unwrap();

        db::update(&db.lock().unwrap(), "students", &sid, &json!({ "phone": "09189999999" })).unwrap();
        let sheet = fake.rows.get_mut("Students").unwrap().get_mut(&sid).unwrap();
        sheet["school"] = json!("UST");
        sheet["updatedAt"] = json!(REMOTE_LATER);
        run(&db, &mut fake).unwrap();

        let merged = local(&db, "students", &sid);
        assert_eq!((&merged["phone"], &merged["school"]), (&json!("09189999999"), &json!("UST")));
        let sheet = fake.row("Students", &sid);
        assert_eq!((&sheet["mobile"], &sheet["school"]), (&json!("09189999999"), &json!("UST")));
        assert_eq!(pending(&db), 0);
    }

    #[test]
    fn row_skipped_as_stale_stays_queued_and_merges_next_sync() {
        let (db, _) = setup();
        let sid = put(&db, "students", student("Maria"))["id"].as_str().unwrap().to_string();
        let mut fake = Fake::default();
        run(&db, &mut fake).unwrap();

        db::update(&db.lock().unwrap(), "students", &sid, &json!({ "phone": "09189999999" })).unwrap();
        let mut theirs = fake.row("Students", &sid).clone();
        theirs["school"] = json!("UST");
        theirs["updatedAt"] = json!(REMOTE_LATER);
        fake.race = Some(("Students".into(), sid.clone(), theirs));
        run(&db, &mut fake).unwrap();
        assert_eq!(pending(&db), 1, "skipped row must not be marked synced");

        run(&db, &mut fake).unwrap();
        let sheet = fake.row("Students", &sid);
        assert_eq!((&sheet["mobile"], &sheet["school"]), (&json!("09189999999"), &json!("UST")));
        assert_eq!(pending(&db), 0);
    }

    #[test]
    fn tombstone_wins_over_remote_edit() {
        let (db, _) = setup();
        let sid = put(&db, "students", student("Maria"))["id"].as_str().unwrap().to_string();
        let mut fake = Fake::default();
        run(&db, &mut fake).unwrap();

        db::soft_delete(&db.lock().unwrap(), "students", &sid).unwrap();
        let sheet = fake.rows.get_mut("Students").unwrap().get_mut(&sid).unwrap();
        sheet["school"] = json!("UST");
        sheet["updatedAt"] = json!(REMOTE_LATER);
        run(&db, &mut fake).unwrap();

        assert_eq!(local(&db, "students", &sid)["deleted"], true);
        assert_eq!(local(&db, "students", &sid)["school"], "UST");
        assert_eq!(fake.row("Students", &sid)["deleted"], true);

        run(&db, &mut fake).unwrap();
        assert_eq!(local(&db, "students", &sid)["deleted"], true, "stays deleted on later pulls");
    }

    fn csv(name: &str) -> (Vec<String>, Vec<Vec<String>>) {
        let text = std::fs::read_to_string(format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap();
        let mut lines = text.lines().map(|l| l.split(',').map(str::to_string).collect::<Vec<_>>());
        (lines.next().unwrap(), lines.collect())
    }

    #[test]
    fn form_fixture_outcomes() {
        let (db, st) = setup();
        let (h, rows) = csv("app_customers_existing.csv");
        for r in &rows {
            let mut s = Map::new();
            for (k, v) in h.iter().zip(r) {
                s.insert(k.clone(), if k == "isMember" { json!(v.parse::<i64>().unwrap()) } else if v.is_empty() { Value::Null } else { json!(v) });
            }
            put(&db, "students", Value::Object(s));
        }
        let mut fake = Fake::default();
        let (h, rows) = csv("form_responses.csv");
        for (i, r) in rows.iter().enumerate() {
            let mut o = Map::new();
            o.insert("_row".into(), json!(i + 2));
            for (k, v) in h.iter().zip(r) {
                o.insert(k.clone(), json!(v));
            }
            fake.forms.push(Value::Object(o));
        }
        run(&db, &mut fake).unwrap();

        let maria = local(&db, "students", "1");
        assert_eq!((&maria["email"], &maria["formRow"], &maria["studentNo"]), (&json!("maria.santos@example.com"), &json!(2), &json!("SC-7K2M-9QXD")));
        assert_eq!((&maria["name"], &maria["phone"]), (&json!("Maria Santos"), &json!("09171234567")));
        let jhon = local(&db, "students", "2");
        assert_eq!((&jhon["memberCardNo"], &jhon["name"], &jhon["phone"]), (&json!("SC-0002"), &json!("John Paul Reyes"), &json!("0999 123 4567")));

        let all = db::list(&db.lock().unwrap(), "students").unwrap();
        assert_eq!(all.len(), 6);
        let by_name = |n: &str| all.iter().find(|s| s["name"] == n).unwrap().clone();
        let kristine = by_name("Kristine Joy Bautista");
        assert_eq!((&kristine["phone"], &kristine["memberCardNo"], &kristine["isMember"]), (&json!("09175550199"), &json!("SC-0003"), &json!(1)));
        let juan = by_name("Juan Dela Cruz");
        assert_eq!((&juan["phone"], &juan["studentNo"]), (&json!("09181112222"), &json!("SC-H4TR-2WNA")));
        assert!(all.iter().all(|s| s["name"] != "juan dela cruz"), "re-registration is not a second student");

        assert_eq!((&juan["suggestions"], &juan["formRow"]), (&json!("re-registered by mistake"), &json!(3)), "re-registration fills empty fields only");
        assert!(duplicates(&db).unwrap().as_array().unwrap().is_empty(), "same mobile and email link without asking staff");
        assert_eq!(status(&db, &st).unwrap()["duplicateCount"], 0);

        let sheet_students = &fake.rows["Students"];
        let mark = &sheet_students["3"];
        assert_eq!((&mark["fullName"], &mark["memberCardNo"]), (&json!("Mark Villanueva"), &json!("SC-0004")));
        assert_eq!(sheet_students.len(), 6);
        assert_eq!(local(&db, "students", "3")["studentNo"], mark["studentNo"]);
        assert_eq!(pending(&db), 0);

        let before = fake.log.len();
        run(&db, &mut fake).unwrap();
        assert_eq!(db::list(&db.lock().unwrap(), "students").unwrap().len(), 6, "form rows are processed once");
        assert_eq!(fake.log[before]["action"], "pull");
        assert_eq!(fake.log[before]["sinceRow"], 1, "re-reads the last rows in case one landed late");
    }

    fn live_students(db: &Mutex<Connection>) -> Vec<Value> {
        db::list(&db.lock().unwrap(), "students").unwrap()
    }

    fn live_sheet_students(fake: &Fake) -> usize {
        fake.rows.get("Students").map_or(0, |t| t.values().filter(|r| r["deleted"] != true).count())
    }

    #[test]
    fn two_devices_importing_the_same_form_row_make_one_student() {
        let (a, _) = setup();
        let (b, _) = setup();
        let mut fake = Fake::default();
        fake.forms.push(json!({ "_row": 2, "Timestamp": "11/20/2026 09:14:02", "Full Name": "Ana Lim", "Email Address": "ana@example.com" }));

        // A imports the row but goes offline before pushing; B imports and pushes the same row.
        fake.offline = true;
        fake.only_action = "push";
        assert!(run(&a, &mut fake).is_err());
        fake.offline = false;
        run(&b, &mut fake).unwrap();
        run(&a, &mut fake).unwrap();
        run(&b, &mut fake).unwrap();

        assert_eq!(live_sheet_students(&fake), 1);
        assert_eq!(live_students(&a).len(), 1);
        assert_eq!(live_students(&b).len(), 1);
        assert_eq!(live_students(&a)[0]["id"], live_students(&b)[0]["id"]);
    }

    #[test]
    fn same_person_twice_in_one_batch_is_one_student() {
        let (db, _) = setup();
        let mut fake = Fake::default();
        fake.forms.push(json!({ "_row": 2, "Full Name": "Ana Lim", "Mobile Number": "0920 555 0101" }));
        fake.forms.push(json!({ "_row": 3, "Full Name": "Ana Lim", "Mobile Number": "09205550101", "Email Address": "ana@example.com" }));
        fake.forms.push(json!({ "_row": 4, "Full Name": "Ben", "Member Card Number": "SC-0009" }));
        fake.forms.push(json!({ "_row": 5, "Full Name": "Benjamin", "Member Card Number": "sc-0009" }));
        run(&db, &mut fake).unwrap();

        let all = live_students(&db);
        assert_eq!(all.len(), 2, "{all:?}");
        let ana = all.iter().find(|s| s["name"] == "Ana Lim").unwrap();
        assert_eq!(ana["email"], "ana@example.com", "later row fills empty fields");
        assert!(duplicates(&db).unwrap().as_array().unwrap().is_empty());
    }

    #[test]
    fn existing_duplicates_from_one_form_row_are_merged() {
        let (db, _) = setup();
        let keep = put(&db, "students", json!({ "name": "Ana Lim", "phone": "09205550101", "formRow": 7, "isMember": 0, "createdAt": "2026-11-20T01:00:00.000Z" }));
        let dup = put(&db, "students", json!({ "name": "Ana Lim", "email": "ana@example.com", "formRow": 7, "isMember": 0, "createdAt": "2026-11-20T01:00:05.000Z" }));
        let (keep_id, dup_id) = (keep["id"].as_str().unwrap(), dup["id"].as_str().unwrap());
        let visit = put(&db, "visits", json!({ "customerId": dup_id, "customerName": "Ana Lim", "isMember": 0, "timeIn": "t", "status": "done" }));
        let plan = put(&db, "plan_subs", json!({ "customerId": dup_id, "customerName": "Ana Lim", "planType": "weekly", "startDate": "2026-11-20", "endDate": "2026-11-27", "price": 1000, "isMember": 0, "active": 1 }));
        let mut fake = Fake::default();
        run(&db, &mut fake).unwrap();

        let all = live_students(&db);
        assert_eq!(all.len(), 1);
        assert_eq!((&all[0]["id"], &all[0]["email"]), (&json!(keep_id), &json!("ana@example.com")));
        assert_eq!(local(&db, "visits", visit["id"].as_str().unwrap())["customerId"], keep_id);
        assert_eq!(local(&db, "plan_subs", plan["id"].as_str().unwrap())["customerId"], keep_id);
        assert_eq!(live_sheet_students(&fake), 1);
        assert_eq!(fake.row("Students", dup_id)["deleted"], true);
        assert_eq!(local(&db, "visits", visit["id"].as_str().unwrap())["customerName"], "Ana Lim");
    }

    #[test]
    fn friends_sharing_one_phone_are_separate_students() {
        let (db, _) = setup();
        let mut fake = Fake::default();
        for (row, name) in [(2, "Ana Lim"), (3, "Carlo Reyes"), (4, "Mika Tan"), (5, "Jose Cruz")] {
            fake.forms.push(json!({ "_row": row, "Timestamp": "12/04/2026 14:00:01", "Full Name": name, "Mobile Number": "09175550101" }));
        }
        run(&db, &mut fake).unwrap();
        assert_eq!(live_students(&db).len(), 4, "{:?}", live_students(&db));
        assert_eq!(live_sheet_students(&fake), 4);
        assert!(duplicates(&db).unwrap().as_array().unwrap().is_empty());
    }

    #[test]
    fn a_row_that_lands_late_is_still_imported() {
        let (db, _) = setup();
        let mut fake = Fake::default();
        fake.forms.push(json!({ "_row": 2, "Full Name": "Ana Lim", "Mobile Number": "09175550101" }));
        fake.forms.push(json!({ "_row": 4, "Full Name": "Mika Tan", "Mobile Number": "09175550103" }));
        run(&db, &mut fake).unwrap();
        fake.forms.push(json!({ "_row": 3, "Full Name": "Carlo Reyes", "Mobile Number": "09175550102" }));
        run(&db, &mut fake).unwrap();
        assert_eq!(live_students(&db).len(), 3);
    }

    #[test]
    fn a_new_response_in_a_deleted_rows_place_is_imported() {
        let (db, _) = setup();
        let mut fake = Fake::default();
        fake.forms.push(json!({ "_row": 2, "Timestamp": "12/04/2026 09:00:00", "Full Name": "Test Only", "Mobile Number": "09175550199" }));
        run(&db, &mut fake).unwrap();
        // Staff delete the test response in the Sheet; the next submission takes row 2.
        fake.forms = vec![json!({ "_row": 2, "Timestamp": "12/04/2026 15:30:00", "Full Name": "Ana Lim", "Mobile Number": "09175550101" })];
        run(&db, &mut fake).unwrap();
        assert!(live_students(&db).iter().any(|s| s["name"] == "Ana Lim"));
    }

    #[test]
    fn a_resolved_duplicate_is_not_asked_again() {
        let (db, _) = setup();
        let mut fake = Fake::default();
        fake.forms.push(json!({ "_row": 2, "Full Name": "Mark Villanueva" }));
        fake.forms.push(json!({ "_row": 3, "Full Name": "Mark Villanueva" }));
        run(&db, &mut fake).unwrap();
        let list = duplicates(&db).unwrap();
        let id = list[0]["id"].as_str().unwrap().to_string();
        resolve(&db, &id, "new", None).unwrap();
        run(&db, &mut fake).unwrap();
        assert!(duplicates(&db).unwrap().as_array().unwrap().is_empty());
        assert_eq!(live_students(&db).len(), 2);
    }

    #[test]
    fn same_form_row_with_different_names_is_not_merged() {
        let (db, _) = setup();
        put(&db, "students", json!({ "name": "Maria Santos", "formRow": 5, "isMember": 0, "createdAt": "2026-10-01T01:00:00.000Z" }));
        put(&db, "students", json!({ "name": "Juan Dela Cruz", "formRow": 5, "isMember": 0, "createdAt": "2026-11-20T01:00:00.000Z" }));
        run(&db, &mut Fake::default()).unwrap();
        assert_eq!(live_students(&db).len(), 2, "a row number from an old sheet is not the same person");
    }

    #[test]
    fn resolving_duplicates() {
        let (db, _) = setup();
        let a = put(&db, "students", json!({ "name": "Mark Villanueva", "isMember": 0, "createdAt": "t" }));
        let form: Record = [("fullName", "Mark V."), ("mobile", "+639171112233"), ("school", "PUP"), ("studentNo", "SC-X")]
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .into_iter()
            .collect();
        {
            let c = db.lock().unwrap();
            store_duplicate(&c, &form, 9, &[a["id"].as_str().unwrap().to_string()]).unwrap();
            store_duplicate(&c, &form, 9, &[]).unwrap();
        }
        let list = duplicates(&db).unwrap();
        assert_eq!(list.as_array().unwrap().len(), 1, "one entry per form row");
        let id = list[0]["id"].as_str().unwrap();
        assert!(resolve(&db, id, "bogus", None).is_err());
        assert!(resolve(&db, id, "link", Some("missing")).is_err());
        assert_eq!(duplicates(&db).unwrap().as_array().unwrap().len(), 1, "failed resolve changes nothing");

        assert!(resolve(&db, id, "link", None).unwrap().as_array().unwrap().is_empty());
        let linked = local(&db, "students", a["id"].as_str().unwrap());
        assert_eq!((&linked["phone"], &linked["school"], &linked["name"], &linked["formRow"]), (&json!("09171112233"), &json!("PUP"), &json!("Mark Villanueva"), &json!(9)));

        store_duplicate(&db.lock().unwrap(), &form, 10, &[]).unwrap();
        let id = duplicates(&db).unwrap()[0]["id"].as_str().unwrap().to_string();
        resolve(&db, &id, "new", None).unwrap();
        assert_eq!(db::list(&db.lock().unwrap(), "students").unwrap().len(), 2);
    }

    #[test]
    fn new_sheet_requeues_everything() {
        let (db, st) = setup();
        let sid = put(&db, "students", student("Maria"))["id"].as_str().unwrap().to_string();
        let mut fake = Fake::default();
        run(&db, &mut fake).unwrap();
        db::set_meta(&db.lock().unwrap(), "form_row_seen", "5").unwrap();
        assert_eq!(pending(&db), 0);

        let a = "https://script.google.com/macros/s/AAA/exec";
        let b = "https://script.google.com/macros/s/BBB/exec";
        set_pin(&db, &st, "1234").unwrap();
        connect(&db, &st, a, "tok", None, &mut |r| fake.handle(r)).unwrap();
        let queued_after_first = pending(&db);
        assert!(queued_after_first > 15, "seeded products and settings are included: {queued_after_first}");

        run(&db, &mut fake).unwrap();
        assert_eq!(pending(&db), 0);
        connect(&db, &st, a, "tok", None, &mut |r| fake.handle(r)).unwrap();
        assert_eq!(pending(&db), 0, "same link keeps its state");

        connect(&db, &st, b, "tok", None, &mut |r| fake.handle(r)).unwrap();
        assert_eq!(pending(&db), queued_after_first);
        let c = db.lock().unwrap();
        assert!(db::get_base(&c, "students", &sid).unwrap().is_none());
        assert!(db::get_meta(&c, "last_pull").unwrap().is_none() && db::get_meta(&c, "form_row_seen").unwrap().is_none());
    }

    #[test]
    fn connect_validates_and_reports_human_errors() {
        let (db, st) = setup();
        let mut fake = Fake::default();
        let good = "https://script.google.com/macros/s/AAA/exec";
        assert_eq!(connect(&db, &st, good, "tok", None, &mut |r| fake.handle(r)).unwrap_err(), "Enter the PIN first");
        set_pin(&db, &st, "1234").unwrap();
        let err = connect(&db, &st, "https://example.com/exec", "tok", None, &mut |r| fake.handle(r)).unwrap_err();
        assert!(err.starts_with("Link is not an Apps Script web app"));
        assert_eq!(connect(&db, &st, good, "bad", None, &mut |r| fake.handle(r)).unwrap_err(), "Wrong token");
        assert!(fake.log.len() == 1, "bad link never reaches the network");
        let err = connect(&db, &st, good, "tok", None, &mut |_| Err(NOT_JSON.to_string())).unwrap_err();
        assert!(err.starts_with("Link is not an Apps Script web app"));
        assert!(!status(&db, &st).unwrap()["configured"].as_bool().unwrap(), "nothing saved on failure");

        let s = connect(&db, &st, good, "tok", None, &mut |r| fake.handle(r)).unwrap();
        assert_eq!((&s["configured"], &s["url"]), (&json!(true), &json!(good)));
        assert!(!serde_json::to_string(&s).unwrap().contains("tok\""), "token never returned");
        assert_eq!(preview(&db, &st, "Students", &mut |r| fake.handle(r)).unwrap(), json!({ "headers": ["a", "b"], "rows": [["1", ""], ["2", "true"]], "resolvedTab": "Students" }));
        let s = sync_with(&db, &st, &mut |r| fake.handle(r)).unwrap();
        assert!(s["lastSyncAt"].is_string() && s["pendingCount"] == 0);
        let s = disconnect(&db, &st).unwrap();
        assert_eq!(s["configured"], false);
        assert!(sync_with(&db, &st, &mut |r| fake.handle(r)).is_err());
    }

    #[test]
    fn pin_set_unlock_wrong_reset() {
        let (db, st) = setup();
        let s = status(&db, &st).unwrap();
        assert_eq!((&s["hasPin"], &s["unlocked"]), (&json!(false), &json!(false)));
        assert!(set_pin(&db, &st, "12").is_err());
        assert!(set_pin(&db, &st, "12ab").is_err());
        assert!(set_pin(&db, &st, "123456789").is_err());
        let s = set_pin(&db, &st, "1234").unwrap();
        assert_eq!((&s["hasPin"], &s["unlocked"]), (&json!(true), &json!(true)));
        {
            let c = db.lock().unwrap();
            let stored = db::get_meta(&c, "sheet_pin_hash").unwrap().unwrap();
            assert!(!stored.contains("1234") && stored.len() == 64);
        }

        st.unlocked.store(false, Ordering::SeqCst);
        assert!(set_pin(&db, &st, "9999").is_err(), "cannot replace the PIN while locked");
        assert_eq!(unlock(&db, &st, "0000").unwrap_err(), "Wrong PIN");
        assert_eq!(status(&db, &st).unwrap()["unlocked"], false);
        assert_eq!(unlock(&db, &st, "1234").unwrap()["unlocked"], true);
        st.unlocked.store(false, Ordering::SeqCst);
        for _ in 0..PIN_MAX_TRIES {
            assert_eq!(unlock(&db, &st, "0000").unwrap_err(), "Wrong PIN");
        }
        assert!(unlock(&db, &st, "1234").unwrap_err().starts_with("Too many wrong PINs"), "locked out even with the right PIN");
        *st.pin_fails.lock().unwrap() = (0, None);
        assert_eq!(unlock(&db, &st, "1234").unwrap()["unlocked"], true);
        set_pin(&db, &st, "5678").unwrap();

        st.unlocked.store(false, Ordering::SeqCst);
        assert_eq!(unlock(&db, &st, "1234").unwrap_err(), "Wrong PIN");
        assert!(reset_pin(&db, &st, "tok", "4321").is_err(), "needs a saved token");
        db::set_meta(&db.lock().unwrap(), "sheet_token", "tok").unwrap();
        assert_eq!(reset_pin(&db, &st, "other", "4321").unwrap_err(), "Wrong token");
        assert_eq!(reset_pin(&db, &st, "tok", "4321").unwrap()["unlocked"], true);
        st.unlocked.store(false, Ordering::SeqCst);
        assert_eq!(unlock(&db, &st, "5678").unwrap_err(), "Wrong PIN");
        assert!(unlock(&db, &st, "4321").is_ok());
    }

    #[test]
    fn search_finds_students() {
        let (db, _) = setup();
        put(&db, "students", student("Maria Clara Santos"));
        put(&db, "students", student("Juan Dela Cruz"));
        let hits = find_students(&db, "santos maria", 10).unwrap();
        assert_eq!(hits.as_array().unwrap().len(), 1);
        assert_eq!(hits[0]["name"], "Maria Clara Santos");
        assert_eq!(find_students(&db, "mria", 10).unwrap().as_array().unwrap().len(), 1);
    }

    #[test]
    fn placeholder_cards_and_blank_form_rows_are_filtered() {
        let (db, _) = setup();
        let existing = put(&db, "students", json!({
            "name": "Existing User", "phone": "09171111111", "email": "exist@example.com",
            "isMember": 0, "createdAt": "2026-11-29T00:00:00.000Z"
        }));
        let mut fake = Fake {
            forms: vec![
                json!({
                    "_row": 2, "TIMESTAMP": "2026-11-29T01:00:00Z", "NAME": "Stranger One",
                    "Email": "s1@example.com", "Mobile Number": "09180000001",
                    "School / University / Company": "PUP", "Suggestions / Improvements": "More seats",
                    "Member Card No.": "N/A", "of Hour": "3", "out": "17:00"
                }),
                json!({
                    "_row": 3, "TIMESTAMP": "2026-11-29T02:00:00Z", "NAME": "Stranger Two",
                    "Email": "s2@example.com", "Mobile Number": "09180000002",
                    "School / University / Company": "UST", "Suggestions / Improvements": "",
                    "Member Card No.": "na", "of Hour": "", "out": ""
                }),
                json!({
                    "_row": 4, "TIMESTAMP": "2026-11-29T03:00:00Z", "NAME": "Existing User",
                    "Email": "exist@example.com", "Mobile Number": "09171111111",
                    "School / University / Company": "FEU", "Suggestions / Improvements": "Great",
                    "Member Card No.": "none", "of Hour": "", "out": ""
                }),
                json!({
                    "_row": 5, "TIMESTAMP": "2026-11-29T04:00:00Z", "NAME": "",
                    "Email": "", "Mobile Number": "", "School / University / Company": "",
                    "Suggestions / Improvements": "", "Member Card No.": "", "of Hour": "5", "out": "18:00"
                }),
            ],
            ..Default::default()
        };
        run(&db, &mut fake).unwrap();
        let err = db::get_meta(&db.lock().unwrap(), "last_error").unwrap().unwrap_or_default();
        assert!(err.is_empty(), "staff tracking columns should not warn: {err}");

        let list = db::list(&db.lock().unwrap(), "students").unwrap();
        assert_eq!(list.len(), 3, "blank row skipped and strangers not merged");
        let s1 = list.iter().find(|s| s["name"] == "Stranger One").unwrap();
        let s2 = list.iter().find(|s| s["name"] == "Stranger Two").unwrap();
        assert!(s1["memberCardNo"].is_null() && s1["isMember"] == 0);
        assert!(s2["memberCardNo"].is_null() && s2["isMember"] == 0);
        assert_eq!((&s1["school"], &s1["suggestions"]), (&json!("PUP"), &json!("More seats")));

        let linked = local(&db, "students", existing["id"].as_str().unwrap());
        assert!(linked["memberCardNo"].is_null() && linked["isMember"] == 0);
        assert_eq!(linked["school"], "FEU");
    }

    #[test]
    fn start_row_connect_and_configure_skip_older_rows() {
        let (db, st) = setup();
        let url = "https://script.google.com/macros/s/AAA/exec";
        set_pin(&db, &st, "1234").unwrap();

        // Older script ignores configure ("unknown action"), still sets local start_row=603 and form_row_seen=602.
        let mut legacy_fake = Fake { legacy_no_configure: true, ..Default::default() };
        let s = connect(&db, &st, url, "tok", Some(603), &mut |r| legacy_fake.handle(r)).unwrap();
        assert_eq!((&s["formStartRow"], &s["formRowSeen"]), (&json!(603), &json!(602)));

        // Re-configure on a modern script: changing start_row resets form_row_seen & prunes older duplicates.
        {
            let c = db.lock().unwrap();
            store_duplicate(&c, &Record::new(), 500, &[]).unwrap();
            store_duplicate(&c, &Record::new(), 605, &[]).unwrap();
        }
        let mut fake = Fake {
            form_tab: Some("Mga Tugon sa Form 1".into()),
            form_url: Some("https://docs.google.com/forms/d/e/OLD/viewform".into()),
            tabs: vec!["Students".into(), "Mga Tugon sa Form 1".into()],
            has_form_trigger: Some(true),
            preview_resolved_tab: Some("Mga Tugon sa Form 1".into()),
            ..Default::default()
        };
        let s = connect(&db, &st, url, "tok", Some(603), &mut |r| fake.handle(r)).unwrap();
        assert_eq!(
            (&s["formTab"], &s["formUrl"], &s["formStartRow"], &s["formRowSeen"], &s["hasFormTrigger"]),
            (&json!("Mga Tugon sa Form 1"), &json!("https://docs.google.com/forms/d/e/OLD/viewform"), &json!(603), &json!(602), &json!(true))
        );
        assert_eq!(preview(&db, &st, "__FORM__", &mut |r| fake.handle(r)).unwrap()["resolvedTab"], "Mga Tugon sa Form 1");

        // Defense-in-depth: even if server sends _row < 603, apply_forms skips 2..=602 and imports 603.
        fake.forms = vec![
            json!({ "_row": 2, "NAME": "Old Row 2", "Mobile Number": "09170000002" }),
            json!({ "_row": 602, "NAME": "Old Row 602", "Mobile Number": "09170000602" }),
            json!({ "_row": 603, "NAME": "Fresh Row 603", "Mobile Number": "09170000603" }),
        ];
        run(&db, &mut fake).unwrap();
        let pull_req = fake.log.iter().find(|r| r["action"] == "pull").unwrap();
        assert_eq!(pull_req["sinceRow"], 602);
        let students = db::list(&db.lock().unwrap(), "students").unwrap();
        assert_eq!(students.len(), 1);
        assert_eq!((&students[0]["name"], &students[0]["formRow"]), (&json!("Fresh Row 603"), &json!(603)));
        assert_eq!(status(&db, &st).unwrap()["formRowSeen"], 603);

        // Changing formTab alone (start_row unchanged at 603) preserves form_row_seen = 603.
        let s = configure(&db, &st, Some(603), Some("Form Responses 2".into()), &mut |r| fake.handle(r)).unwrap();
        assert_eq!((&s["formTab"], &s["formRowSeen"]), (&json!("Form Responses 2"), &json!(603)));

        // Increasing start_row to 610 updates form_row_seen=609 and removes possible_duplicates < 610.
        let s = configure(&db, &st, Some(610), None, &mut |r| fake.handle(r)).unwrap();
        assert_eq!((&s["formStartRow"], &s["formRowSeen"]), (&json!(610), &json!(609)));
        let dup_count: i64 = db.lock().unwrap().query_row("SELECT COUNT(*) FROM possible_duplicates", [], |r| r.get(0)).unwrap();
        assert_eq!(dup_count, 0);
    }

    #[test]
    fn setup_form_and_reset_for_new_sheet_metadata() {
        let (db, st) = setup();
        let url_a = "https://script.google.com/macros/s/AAA/exec";
        let url_b = "https://script.google.com/macros/s/BBB/exec";
        set_pin(&db, &st, "1234").unwrap();
        let mut fake = Fake::default();
        connect(&db, &st, url_a, "tok", None, &mut |r| fake.handle(r)).unwrap();

        let s = setup_form(&db, &st, true, Some(25), Some("Study Corner Reg".into()), None, &mut |r| fake.handle(r)).unwrap();
        assert_eq!(
            (&s["formTab"], &s["formUrl"], &s["hasFormTrigger"], &s["formStartRow"], &s["formRowSeen"]),
            (&json!("Form Responses 1"), &json!("https://docs.google.com/forms/d/e/NEWFORM/viewform"), &json!(true), &json!(25), &json!(24))
        );
        assert!(s["tabs"].as_array().unwrap().contains(&json!("Students")));

        store_duplicate(&db.lock().unwrap(), &Record::new(), 30, &[]).unwrap();
        assert_eq!(status(&db, &st).unwrap()["duplicateCount"], 1);

        let mut fake_b = Fake::default();
        let sb = connect(&db, &st, url_b, "tok", None, &mut |r| fake_b.handle(r)).unwrap();
        assert_eq!(sb["duplicateCount"], 0, "reset_for_new_sheet clears possible_duplicates");
        assert!(sb["formTab"].is_null() && sb["formUrl"].is_null() && sb["hasFormTrigger"].is_null());
        assert_eq!(sb["formStartRow"], 2);
        assert_eq!(sb["tabs"], json!([]));
    }
}
