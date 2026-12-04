use crate::billing::{self, SaleLine};
use crate::db::{self, Result};
use crate::import;
use chrono::{DateTime, FixedOffset};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::State;

pub(crate) type Db<'a> = State<'a, Mutex<Connection>>;
pub(crate) type CmdResult = std::result::Result<Value, String>;

const MAX_QR_BYTES: usize = 2 * 1024 * 1024;

pub(crate) fn with(db: &Db, f: impl FnOnce(&Connection) -> Result<Value>) -> CmdResult {
    let conn = db.lock().map_err(|_| "Database is busy".to_string())?;
    let before = conn.total_changes();
    let result = f(&conn).map_err(|e| e.to_string());
    if conn.total_changes() != before {
        crate::sync::nudge();
    }
    result
}

fn manila_iso(iso: &str) -> String {
    let manila = FixedOffset::east_opt(8 * 3600).unwrap();
    DateTime::parse_from_rfc3339(iso)
        .map(|d| d.with_timezone(&manila).format("%Y-%m-%dT%H:%M:%S").to_string())
        .unwrap_or_else(|_| iso.to_string())
}

fn manila_date(iso: &str) -> String {
    manila_iso(iso).chars().take(10).collect()
}

fn flag(b: bool) -> i64 {
    b as i64
}

pub(crate) fn nonempty(s: Option<String>) -> Option<String> {
    s.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

pub(crate) fn i(v: &Value, key: &str) -> i64 {
    v[key].as_i64().unwrap_or(0)
}

pub(crate) fn s(v: &Value, key: &str) -> String {
    match &v[key] {
        Value::Null => String::new(),
        Value::String(x) => x.clone(),
        other => other.to_string(),
    }
}

fn rev(mut rows: Vec<Value>) -> Vec<Value> {
    rows.reverse();
    rows
}

fn chronological(mut rows: Vec<Value>) -> Vec<Value> {
    rows.sort_by(|a, b| a["createdAt"].as_str().cmp(&b["createdAt"].as_str()));
    rows
}

fn visit_json(conn: &Connection, id: &str) -> Result<Value> {
    let mut visit = db::get(conn, "visits", id)?.ok_or("Visit not found")?;
    visit["foodItems"] = Value::Array(db::list_where(conn, "visit_items", "visitId", id)?);
    Ok(visit)
}

fn shift_open(conn: &Connection) -> Result<Option<Value>> {
    Ok(db::list(conn, "shifts")?.into_iter().rev().find(|s| s["closedAt"].is_null()))
}

fn active_plan(conn: &Connection, student_id: &str, date: &str) -> Result<Option<Value>> {
    let mut plans: Vec<Value> = db::list_where(conn, "plan_subs", "customerId", student_id)?
        .into_iter()
        .filter(|p| {
            let sub = billing::PlanSub {
                start_date: s(p, "startDate"),
                end_date: s(p, "endDate"),
                active: i(p, "active"),
            };
            billing::is_plan_active_on_date(&sub, date)
        })
        .collect();
    plans.sort_by(|a, b| a["endDate"].as_str().cmp(&b["endDate"].as_str()));
    Ok(plans.pop())
}

const REQUIRE_REGISTERED_MSG: &str =
    "Select a registered student. New students must register via the Google Form and sync first.";

fn require_student(conn: &Connection, id: Option<&str>) -> Result<Value> {
    let id = id.map(str::trim).filter(|s| !s.is_empty()).ok_or(REQUIRE_REGISTERED_MSG)?;
    db::get(conn, "students", id)?.ok_or_else(|| REQUIRE_REGISTERED_MSG.into())
}

fn upsert_customer(conn: &Connection, input: CustomerInput, now: &str) -> Result<Value> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err("Customer name is required".into());
    }
    let card = input.member_card_no.and_then(|c| crate::students::normalize_member_card(&c));
    let is_member = input.is_member.unwrap_or_else(|| card.is_some());
    let mut fields = json!({
        "name": name,
        "memberCardNo": card,
        "isMember": flag(is_member),
    });
    if let Some(phone) = input.phone {
        fields["phone"] = json!(nonempty(Some(phone)).map(|p| crate::students::normalize_mobile(&p).unwrap_or(p)));
    }
    if let Some(email) = input.email {
        fields["email"] = json!(nonempty(Some(email)).map(|e| crate::students::normalize_email(&e)));
    }
    if let Some(school) = input.school {
        fields["school"] = json!(nonempty(Some(school)));
    }
    if let Some(suggestions) = input.suggestions {
        fields["suggestions"] = json!(nonempty(Some(suggestions)));
    }
    match input.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) if db::get(conn, "students", id)?.is_some() => db::update(conn, "students", id, &fields),
        id => {
            let mut row = fields;
            row["createdAt"] = json!(now);
            if let Some(id) = id {
                row["id"] = json!(id);
            }
            db::put(conn, "students", &row)
        }
    }
}

/// `YYMMDD-DDD-NNNN`: Manila date, first 3 chars of this device's id, per-device daily counter.
fn next_receipt_no(conn: &Connection, now: &str) -> Result<String> {
    let date = manila_date(now).replace('-', "");
    let yymmdd = &date[2..];
    let key = format!("receipt_seq_{yymmdd}");
    let seq = db::get_meta(conn, &key)?.and_then(|v| v.parse::<u32>().ok()).unwrap_or(0) + 1;
    db::set_meta(conn, &key, &seq.to_string())?;
    let device: String = db::device_id(conn)?.chars().take(3).collect::<String>().to_uppercase();
    Ok(format!("{yymmdd}-{device}-{seq:04}"))
}

// ---------- bootstrap ----------

pub fn op_get_bootstrap(conn: &Connection) -> Result<Value> {
    let mut products = db::list(conn, "products")?;
    products.sort_by(|a, b| {
        (a["category"].as_str(), a["name"].as_str()).cmp(&(b["category"].as_str(), b["name"].as_str()))
    });
    let mut visits = db::list_where(conn, "visits", "status", "active")?;
    visits.sort_by(|a, b| a["timeIn"].as_str().cmp(&b["timeIn"].as_str()));
    let active_visits = visits
        .iter()
        .map(|v| visit_json(conn, &s(v, "id")))
        .collect::<Result<Vec<_>>>()?;
    Ok(json!({
        "settings": db::get_app_settings(conn)?,
        "products": products,
        "activeVisits": active_visits,
        "customers": rev(db::list(conn, "students")?),
        "planSubs": rev(db::list(conn, "plan_subs")?),
        "currentShift": shift_open(conn)?,
    }))
}

// ---------- visits ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeInInput {
    pub customer_id: Option<String>,
    pub customer_name: String,
    pub member_card_no: Option<String>,
    pub is_member: Option<bool>,
    pub plan_sub_id: Option<String>,
    pub notes: Option<String>,
    pub allow_outside_hours: Option<bool>,
}

pub fn op_time_in(conn: &Connection, now: &str, input: TimeInInput) -> Result<Value> {
    let settings = db::get_app_settings(conn)?;
    let hours = billing::day_hours(&settings.weekly_hours, now)?;
    if !input.allow_outside_hours.unwrap_or(false)
        && !billing::is_within_operating_hours(now, hours.open, hours.close)?
    {
        return Err(format!(
            "Shop operating hours today are {}:00 to {}:00. Use override if needed.",
            hours.open, hours.close
        )
        .into());
    }
    let student = require_student(conn, input.customer_id.as_deref())?;
    let customer_id = s(&student, "id");
    let student_name = s(&student, "name");
    let name = if student_name.trim().is_empty() {
        input.customer_name.trim().to_string()
    } else {
        student_name
    };
    if name.is_empty() {
        return Err("Customer name is required".into());
    }
    let is_member = i(&student, "isMember") != 0;
    let card = student["memberCardNo"].as_str().map(String::from);
    let mut plan_sub_id = nonempty(input.plan_sub_id);
    if plan_sub_id.is_none() {
        plan_sub_id = active_plan(conn, &customer_id, &manila_date(now))?.map(|p| s(&p, "id"));
    }
    let visit = db::put(conn, "visits", &json!({
        "customerId": customer_id, "customerName": name, "memberCardNo": card, "isMember": flag(is_member),
        "planSubId": plan_sub_id, "timeIn": now, "status": "active", "notes": nonempty(input.notes),
    }))?;
    visit_json(conn, &s(&visit, "id"))
}

pub fn op_add_food(conn: &Connection, visit_id: &str, product_id: &str, qty: i64) -> Result<Value> {
    let visit = visit_json(conn, visit_id).map_err(|_| "Active visit not found")?;
    if visit["status"] != "active" {
        return Err("Active visit not found".into());
    }
    let product = db::get(conn, "products", product_id)?.ok_or("Product not found")?;
    let price = i(&product, "price");
    let existing = visit["foodItems"].as_array().into_iter().flatten().find(|f| f["productId"] == product_id);
    match existing {
        Some(item) => {
            let new_qty = i(item, "qty") + qty;
            if new_qty <= 0 {
                db::soft_delete(conn, "visit_items", &s(item, "id"))?;
            } else {
                db::update(conn, "visit_items", &s(item, "id"), &json!({ "qty": new_qty, "amount": new_qty * price }))?;
            }
        }
        None if qty > 0 => {
            db::put(conn, "visit_items", &json!({
                "visitId": visit_id, "productId": product_id, "itemName": product["name"],
                "qty": qty, "unitPrice": price, "amount": qty * price,
            }))?;
        }
        None => {}
    }
    visit_json(conn, visit_id)
}

pub const MAX_CUSTOM_AMOUNT: i64 = 100_000;

/// A one-off item that is not on the menu (e.g. something bought from the shelf).
pub fn op_add_custom_item(conn: &Connection, visit_id: &str, label: &str, amount: i64) -> Result<Value> {
    let visit = visit_json(conn, visit_id).map_err(|_| "Active visit not found")?;
    if visit["status"] != "active" {
        return Err("Active visit not found".into());
    }
    if amount <= 0 || amount > MAX_CUSTOM_AMOUNT {
        return Err(format!("Amount must be between 1 and {MAX_CUSTOM_AMOUNT}").into());
    }
    let label = nonempty(Some(label.to_string())).unwrap_or_else(|| "Other item".into());
    db::put(conn, "visit_items", &json!({
        "visitId": visit_id, "productId": "", "itemName": label, "qty": 1, "unitPrice": amount, "amount": amount,
    }))?;
    visit_json(conn, visit_id)
}

pub fn op_remove_food(conn: &Connection, visit_id: &str, item_id: &str) -> Result<Value> {
    if db::get(conn, "visit_items", item_id)?.is_some_and(|f| f["visitId"] == visit_id) {
        db::soft_delete(conn, "visit_items", item_id)?;
    }
    visit_json(conn, visit_id)
}

pub fn op_preview_checkout(conn: &Connection, now: &str, visit_id: &str) -> Result<Value> {
    let visit = visit_json(conn, visit_id)?;
    let settings = db::get_app_settings(conn)?;
    let food: Vec<SaleLine> = visit["foodItems"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|f| {
            let product_id = nonempty(Some(s(f, "productId")));
            SaleLine {
                line_type: if product_id.is_some() { "food" } else { "other" }.into(),
                item: s(f, "itemName"),
                qty: i(f, "qty"),
                unit_price: i(f, "unitPrice"),
                amount: i(f, "amount"),
                product_id,
            }
        })
        .collect();
    let tiers: Vec<billing::RateTier> = serde_json::from_value(serde_json::to_value(&settings.tiers)?)?;
    let preview = billing::preview_checkout(
        &s(&visit, "timeIn"),
        now,
        &settings.weekly_hours,
        i(&visit, "isMember") != 0,
        visit["planSubId"].is_string(),
        &tiers,
        &settings.short_stay_rules,
        &food,
    )?;
    let mut out = serde_json::to_value(preview)?;
    out["visit"] = visit;
    Ok(out)
}

// ---------- sales ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaymentInput {
    pub method: String,
    pub amount: i64,
    pub tendered: Option<i64>,
    pub ref_no: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewMembership {
    pub customer_id: Option<String>,
    pub customer_name: String,
    pub member_card_no: String,
    pub phone: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewPlan {
    pub customer_id: Option<String>,
    pub customer_name: String,
    pub is_member: bool,
    pub plan_type: String,
    pub start_date: String,
    pub days: i64,
    pub price: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordSaleInput {
    pub visit_id: Option<String>,
    pub time_out_iso: Option<String>,
    pub staff_name: String,
    pub customer_name: String,
    pub is_member: bool,
    pub minutes_stayed: Option<i64>,
    pub lines: Vec<SaleLine>,
    pub discount: Option<i64>,
    pub payments: Vec<PaymentInput>,
    pub new_membership: Option<NewMembership>,
    pub new_plan: Option<NewPlan>,
}

pub fn op_record_sale(conn: &Connection, now: &str, input: RecordSaleInput) -> Result<Value> {
    let totals = billing::sale_totals(&input.lines, input.discount.unwrap_or(0));
    let paid: i64 = input.payments.iter().map(|p| p.amount).sum();
    if paid < totals.total {
        return Err(format!("Payment total ({paid}) is less than sale total ({})", totals.total).into());
    }
    if let Some(p) = input.payments.iter().find(|p| !["cash", "card", "qrph"].contains(&p.method.as_str())) {
        return Err(format!("Unknown payment method '{}'", p.method).into());
    }
    let at = input.time_out_iso.as_deref().unwrap_or(now);
    if let Some(id) = &input.visit_id {
        visit_json(conn, id)?;
    }

    db::atomic(conn, || {
        let mut membership_student_id: Option<String> = None;
        if let Some(m) = &input.new_membership {
            let student = require_student(conn, m.customer_id.as_deref())?;
            let sid = s(&student, "id");
            let card = crate::students::normalize_member_card(&m.member_card_no);
            let mut patch = json!({
                "memberCardNo": card,
                "isMember": flag(true),
            });
            if let Some(phone) = nonempty(m.phone.clone()) {
                patch["phone"] = json!(crate::students::normalize_mobile(&phone).unwrap_or(phone));
            }
            db::update(conn, "students", &sid, &patch)?;
            membership_student_id = Some(sid);
        }
        if let Some(p) = &input.new_plan {
            let student = require_student(
                conn,
                p.customer_id.as_deref().or(membership_student_id.as_deref()),
            )?;
            let student_id = s(&student, "id");
            let customer_name = nonempty(Some(p.customer_name.clone())).unwrap_or_else(|| s(&student, "name"));
            let is_member = p.is_member || i(&student, "isMember") != 0;
            db::put(conn, "plan_subs", &json!({
                "customerId": student_id, "customerName": customer_name, "planType": p.plan_type,
                "startDate": p.start_date, "endDate": billing::compute_plan_end_date(&p.start_date, p.days)?,
                "price": p.price, "isMember": flag(is_member), "active": 1,
            }))?;
        }
        if let Some(id) = &input.visit_id {
            db::update(conn, "visits", id, &json!({ "timeOut": at, "status": "checked_out" }))?;
        }

        let sale = db::put(conn, "sales", &json!({
            "receiptNo": next_receipt_no(conn, now)?, "createdAt": at, "staffName": input.staff_name,
            "customerName": input.customer_name, "isMember": flag(input.is_member),
            "minutesStayed": input.minutes_stayed.unwrap_or(0), "subtotal": totals.subtotal,
            "discount": totals.discount, "total": totals.total, "status": "paid",
        }))?;
        let sale_id = s(&sale, "id");
        let mut lines = vec![];
        for l in &input.lines {
            lines.push(db::put(conn, "sale_lines", &json!({
                "saleId": sale_id, "type": l.line_type, "item": l.item, "qty": l.qty,
                "unitPrice": l.unit_price, "amount": l.amount, "productId": l.product_id,
            }))?);
        }
        crate::inventory::deduct_for_sale(conn, at, &sale_id, &input.lines, &input.staff_name)?;
        let mut payments = vec![];
        for p in &input.payments {
            payments.push(db::put(conn, "payments", &json!({
                "saleId": sale_id, "method": p.method, "amount": p.amount,
                "tendered": p.tendered.unwrap_or(p.amount), "refNo": nonempty(p.ref_no.clone()),
            }))?);
        }
        let mut record = sale;
        record["lines"] = Value::Array(lines);
        record["payments"] = Value::Array(payments);
        Ok(record)
    })
}

// ---------- expenses, shifts ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpenseInput {
    pub category: String,
    pub amount: i64,
    pub method: String,
    pub note: Option<String>,
    pub staff_name: String,
}

pub fn op_add_expense(conn: &Connection, now: &str, input: ExpenseInput) -> Result<Value> {
    if !["cash", "card", "qrph", "bank"].contains(&input.method.as_str()) {
        return Err(format!("Unknown payment method '{}'", input.method).into());
    }
    db::put(conn, "expenses", &json!({
        "createdAt": now, "category": input.category, "amount": input.amount, "method": input.method,
        "note": input.note.unwrap_or_default(), "staffName": input.staff_name,
    }))
}

pub fn op_open_shift(conn: &Connection, now: &str, opened_by: &str, opening_cash: i64) -> Result<Value> {
    if let Some(current) = shift_open(conn)? {
        return Ok(current);
    }
    db::put(conn, "shifts", &json!({ "openedAt": now, "openedBy": opened_by, "openingCash": opening_cash }))
}

pub fn op_close_shift(
    conn: &Connection,
    now: &str,
    closed_by: &str,
    counted_cash: i64,
    notes: Option<String>,
) -> Result<Value> {
    let current = shift_open(conn)?.ok_or("No open shift")?;
    let opened_at = s(&current, "openedAt");
    let paid_sales: Vec<String> = db::list(conn, "sales")?
        .iter()
        .filter(|x| x["status"] == "paid" && s(x, "createdAt") >= opened_at)
        .map(|x| s(x, "id"))
        .collect();
    let cash_in: i64 = db::list(conn, "payments")?
        .iter()
        .filter(|p| p["method"] == "cash" && paid_sales.contains(&s(p, "saleId")))
        .map(|p| i(p, "amount"))
        .sum();
    let cash_out: i64 = db::list(conn, "expenses")?
        .iter()
        .filter(|e| e["method"] == "cash" && s(e, "createdAt") >= opened_at)
        .map(|e| i(e, "amount"))
        .sum();
    let shift = db::update(conn, "shifts", &s(&current, "id"), &json!({
        "closedAt": now, "closedBy": closed_by, "countedCash": counted_cash,
        "expectedCash": i(&current, "openingCash") + cash_in - cash_out, "notes": notes,
    }))?;
    Ok(json!({ "shift": shift, "backupFile": "" }))
}

// ---------- deleting ----------

/// Deletes a student. Their past visits, plans and receipts stay in the ledger.
pub fn op_delete_student(conn: &Connection, id: &str) -> Result<Value> {
    let student = db::get(conn, "students", id)?.ok_or("Student not found")?;
    if db::list_where(conn, "visits", "customerId", id)?.iter().any(|v| v["status"] == "active") {
        return Err(format!("{} is checked in. Time them out first.", s(&student, "name")).into());
    }
    db::soft_delete(conn, "students", id)?;
    Ok(json!({ "removed": id }))
}

/// Deletes a receipt with its lines and payments, and puts back the stock it used.
pub fn op_delete_sale(conn: &Connection, id: &str) -> Result<Value> {
    db::get(conn, "sales", id)?.ok_or("Receipt not found")?;
    db::atomic(conn, || {
        for tbl in ["sale_lines", "payments"] {
            for row in db::list_where(conn, tbl, "saleId", id)? {
                db::soft_delete(conn, tbl, &s(&row, "id"))?;
            }
        }
        for mv in db::list_where(conn, "stock_moves", "refId", id)? {
            db::soft_delete(conn, "stock_moves", &s(&mv, "id"))?;
        }
        db::soft_delete(conn, "sales", id)?;
        Ok(json!({ "removed": id }))
    })
}

pub fn op_delete_expense(conn: &Connection, id: &str) -> Result<Value> {
    db::get(conn, "expenses", id)?.ok_or("Expense not found")?;
    db::soft_delete(conn, "expenses", id)?;
    Ok(json!({ "removed": id }))
}

/// Undo for the deletes above: brings back the row, and for a receipt the lines, payments and
/// stock moves that `op_delete_sale` removed with it.
pub fn op_restore(conn: &Connection, kind: &str, id: &str) -> Result<Value> {
    let tbl = match kind {
        "student" => "students",
        "expense" => "expenses",
        "sale" => "sales",
        other => return Err(format!("Cannot undo a deleted {other}").into()),
    };
    db::row_as_json(conn, tbl, id)?.ok_or("Nothing to undo")?;
    let undelete = |tbl: &str, id: &str| db::update(conn, tbl, id, &json!({ "deleted": false })).map(|_| ());
    db::atomic(conn, || {
        if kind == "sale" {
            for (child, col) in [("sale_lines", "sale_id"), ("payments", "sale_id"), ("stock_moves", "ref_id")] {
                let mut stmt = conn.prepare(&format!("SELECT id FROM {child} WHERE {col} = ?1 AND deleted = 1"))?;
                let ids: Vec<String> = stmt.query_map([id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
                for child_id in ids {
                    undelete(child, &child_id)?;
                }
            }
        }
        undelete(tbl, id)?;
        Ok(json!({ "restored": id }))
    })
}

// ---------- ledger & csv ----------

fn paid_sales_in(conn: &Connection, period: &str) -> Result<Vec<Value>> {
    let mut lines: HashMap<String, Vec<Value>> = HashMap::new();
    for l in db::list(conn, "sale_lines")? {
        lines.entry(s(&l, "saleId")).or_default().push(l);
    }
    let mut pays: HashMap<String, Vec<Value>> = HashMap::new();
    for p in db::list(conn, "payments")? {
        pays.entry(s(&p, "saleId")).or_default().push(p);
    }
    Ok(db::list(conn, "sales")?
        .into_iter()
        .filter(|x| x["status"] == "paid" && manila_iso(&s(x, "createdAt")).starts_with(period))
        .map(|mut x| {
            let id = s(&x, "id");
            x["lines"] = json!(lines.remove(&id).unwrap_or_default());
            x["payments"] = json!(pays.remove(&id).unwrap_or_default());
            x
        })
        .collect())
}

fn expenses_in(conn: &Connection, period: &str) -> Result<Vec<Value>> {
    Ok(db::list(conn, "expenses")?
        .into_iter()
        .filter(|e| manila_iso(&s(e, "createdAt")).starts_with(period))
        .collect())
}

pub fn op_get_ledger(conn: &Connection, now: &str, period: Option<String>) -> Result<Value> {
    let period = nonempty(period).unwrap_or_else(|| manila_date(now));
    let sales = rev(paid_sales_in(conn, &period)?);
    let expenses = rev(expenses_in(conn, &period)?);
    let mut by_category: HashMap<&str, i64> = HashMap::from([("time", 0), ("plan", 0), ("membership", 0), ("food", 0), ("room", 0), ("other", 0)]);
    let mut by_payment: HashMap<&str, i64> = HashMap::from([("cash", 0), ("card", 0), ("qrph", 0)]);
    for sale in &sales {
        for l in sale["lines"].as_array().into_iter().flatten() {
            if let Some(v) = l["type"].as_str().and_then(|t| by_category.get_mut(t)) {
                *v += i(l, "amount");
            }
        }
        for p in sale["payments"].as_array().into_iter().flatten() {
            if let Some(v) = p["method"].as_str().and_then(|m| by_payment.get_mut(m)) {
                *v += i(p, "amount");
            }
        }
    }
    let gross: i64 = sales.iter().map(|x| i(x, "total")).sum();
    let discounts: i64 = sales.iter().map(|x| i(x, "discount")).sum();
    let total_expenses: i64 = expenses.iter().map(|e| i(e, "amount")).sum();
    Ok(json!({
        "period": period, "grossSales": gross, "totalDiscounts": discounts, "totalExpenses": total_expenses,
        "netIncome": gross - total_expenses, "byCategory": by_category, "byPayment": by_payment,
        "sales": sales, "expenses": expenses, "currentShift": shift_open(conn)?,
    }))
}

fn csv_cell(s: String) -> String {
    if s.contains([',', '"', '\n', '\r']) { format!("\"{}\"", s.replace('"', "\"\"")) } else { s }
}

fn csv_row(cells: Vec<String>) -> String {
    cells.into_iter().map(csv_cell).collect::<Vec<_>>().join(",") + "\r\n"
}

fn date_time(iso: &str) -> (String, String) {
    let m = manila_iso(iso);
    (m.get(..10).unwrap_or("").into(), m.get(11..19).unwrap_or("").into())
}

pub fn op_export_csv(conn: &Connection, kind: &str, period: &str) -> Result<Value> {
    let (headers, rows): (&[&str], Vec<Vec<String>>) = match kind {
        "sales" => {
            let mut rows = vec![];
            for sale in chronological(paid_sales_in(conn, period)?) {
                let (date, time) = date_time(&s(&sale, "createdAt"));
                let methods = sale["payments"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|p| {
                        let r = s(p, "refNo");
                        let r = if r.is_empty() { r } else { format!("({r})") };
                        format!("{}:{}{r}", s(p, "method").to_uppercase(), i(p, "amount"))
                    })
                    .collect::<Vec<_>>()
                    .join(" | ");
                for l in sale["lines"].as_array().into_iter().flatten() {
                    rows.push(vec![
                        date.clone(), time.clone(), s(&sale, "receiptNo"), s(&sale, "staffName"),
                        s(&sale, "customerName"), if i(&sale, "isMember") != 0 { "YES" } else { "NO" }.into(),
                        s(&sale, "minutesStayed"), s(l, "type").to_uppercase(), s(l, "item"), s(l, "qty"),
                        s(l, "unitPrice"), s(l, "amount"), s(&sale, "discount"), s(&sale, "total"), methods.clone(),
                    ]);
                }
            }
            (&["Date", "Time", "Receipt_No", "Staff", "Customer", "Member", "Minutes_Stayed", "Category", "Item",
               "Qty", "Unit_Price_PHP", "Line_Amount_PHP", "Sale_Discount_PHP", "Sale_Total_PHP", "Payment_Methods"], rows)
        }
        "payments" => {
            let mut rows = vec![];
            for sale in chronological(paid_sales_in(conn, period)?) {
                let (date, time) = date_time(&s(&sale, "createdAt"));
                for p in sale["payments"].as_array().into_iter().flatten() {
                    let tendered = if p["tendered"].is_null() { s(p, "amount") } else { s(p, "tendered") };
                    rows.push(vec![
                        date.clone(), time.clone(), s(&sale, "receiptNo"), s(&sale, "customerName"),
                        s(p, "method").to_uppercase(), s(p, "amount"), tendered, s(p, "refNo"), s(&sale, "staffName"),
                    ]);
                }
            }
            (&["Date", "Time", "Receipt_No", "Customer", "Method", "Amount_PHP", "Tendered_PHP", "Reference_No", "Staff"], rows)
        }
        "expenses" => {
            let rows = chronological(expenses_in(conn, period)?)
                .iter()
                .map(|e| {
                    let (date, time) = date_time(&s(e, "createdAt"));
                    vec![date, time, s(e, "category"), s(e, "amount"), s(e, "method").to_uppercase(), s(e, "note"), s(e, "staffName")]
                })
                .collect();
            (&["Date", "Time", "Category", "Amount_PHP", "Payment_Method", "Note", "Staff"], rows)
        }
        other => return Err(format!("Unknown export kind '{other}'").into()),
    };
    let mut content = String::from('\u{FEFF}');
    content += &csv_row(headers.iter().map(|h| h.to_string()).collect());
    for r in rows {
        content += &csv_row(r);
    }
    Ok(json!({ "filename": format!("{kind}_{period}.csv"), "content": content }))
}

// ---------- catalog & settings ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductInput {
    pub id: Option<String>,
    pub name: String,
    pub category: String,
    pub price: i64,
    pub active: Option<i64>,
    /// None keeps the current picture, "" removes it.
    pub image_url: Option<String>,
}

/// Small WebP thumbnails fit in one Google Sheet cell (50,000 chars).
pub const MAX_IMAGE_CHARS: usize = 45_000;

pub fn op_save_product(conn: &Connection, input: ProductInput) -> Result<Value> {
    if input.name.trim().is_empty() {
        return Err("Product name is required".into());
    }
    if input.price < 0 {
        return Err("Price cannot be negative".into());
    }
    let mut row = json!({
        "name": input.name.trim(), "category": input.category, "price": input.price,
        "active": input.active.unwrap_or(1),
    });
    if let Some(img) = input.image_url {
        if !img.is_empty() && (!img.starts_with("data:image/") || img.len() > MAX_IMAGE_CHARS) {
            return Err("Picture must be a small image (it is resized automatically)".into());
        }
        row["imageUrl"] = json!(img);
    }
    if let Some(id) = nonempty(input.id) {
        row["id"] = json!(id);
    }
    db::put(conn, "products", &row)
}

pub fn op_remove_product(conn: &Connection, id: &str) -> Result<Value> {
    db::get(conn, "products", id)?.ok_or("Product not found")?;
    db::atomic(conn, || {
        for usage in db::list_where(conn, "product_materials", "productId", id)? {
            db::soft_delete(conn, "product_materials", &s(&usage, "id"))?;
        }
        db::soft_delete(conn, "products", id)?;
        Ok(json!({ "removed": id }))
    })
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomerInput {
    pub id: Option<String>,
    pub name: String,
    pub member_card_no: Option<String>,
    pub is_member: Option<bool>,
    pub phone: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub school: Option<String>,
    #[serde(default)]
    pub suggestions: Option<String>,
}

pub fn op_save_customer(conn: &Connection, now: &str, input: CustomerInput) -> Result<Value> {
    upsert_customer(conn, input, now)
}

pub fn op_save_settings(conn: &Connection, patch: &Value) -> Result<Value> {
    let Value::Object(mut merged) = serde_json::to_value(db::get_app_settings(conn)?)? else {
        return Err("settings not an object".into());
    };
    let patch: &Map<String, Value> = patch.as_object().ok_or("Settings must be an object")?;
    for (k, v) in patch {
        if merged.contains_key(k) {
            merged.insert(k.clone(), v.clone());
        }
    }
    let settings = serde_json::from_value(Value::Object(merged)).map_err(|e| format!("Invalid settings: {e}"))?;
    db::save_app_settings(conn, &settings)?;
    Ok(serde_json::to_value(db::get_app_settings(conn)?)?)
}

pub fn op_upload_qr_ph(conn: &Connection, data_url: &str) -> Result<Value> {
    if !data_url.starts_with("data:image/") {
        return Err("QR image must be a data:image/ URL".into());
    }
    if data_url.len() > MAX_QR_BYTES {
        return Err("QR image is larger than 2 MB".into());
    }
    op_save_settings(conn, &json!({ "qrPhImageUrl": data_url }))
}

pub fn op_sync_status(conn: &Connection) -> Result<Value> {
    let pending: i64 = conn.query_row("SELECT COUNT(*) FROM outbox", [], |r| r.get(0))?;
    let configured = db::get_meta(conn, "sheet_url")?.is_some() && db::get_meta(conn, "sheet_token")?.is_some();
    Ok(json!({ "pendingCount": pending, "lastSyncAt": db::get_meta(conn, "last_sync_at")?, "sheetConfigured": configured }))
}

// ---------- Tauri commands ----------

fn now(conn: &Connection) -> Result<String> {
    db::now(conn)
}

#[tauri::command]
pub fn get_bootstrap(db: Db) -> CmdResult {
    with(&db, op_get_bootstrap)
}

#[tauri::command]
pub fn time_in(db: Db, input: TimeInInput) -> CmdResult {
    with(&db, |c| op_time_in(c, &now(c)?, input))
}

#[tauri::command]
pub fn add_food_to_visit(db: Db, visit_id: String, product_id: String, qty: i64) -> CmdResult {
    with(&db, |c| op_add_food(c, &visit_id, &product_id, qty))
}

#[tauri::command]
pub fn remove_food_from_visit(db: Db, visit_id: String, item_id: String) -> CmdResult {
    with(&db, |c| op_remove_food(c, &visit_id, &item_id))
}

#[tauri::command]
pub fn preview_checkout(db: Db, visit_id: String) -> CmdResult {
    with(&db, |c| op_preview_checkout(c, &now(c)?, &visit_id))
}

#[tauri::command]
pub fn record_sale(db: Db, input: RecordSaleInput) -> CmdResult {
    with(&db, |c| op_record_sale(c, &now(c)?, input))
}

#[tauri::command]
pub fn add_expense(db: Db, input: ExpenseInput) -> CmdResult {
    with(&db, |c| op_add_expense(c, &now(c)?, input))
}

#[tauri::command]
pub fn get_ledger(db: Db, period: Option<String>) -> CmdResult {
    with(&db, |c| op_get_ledger(c, &now(c)?, period))
}

#[tauri::command]
pub fn open_shift(db: Db, opened_by: String, opening_cash: i64) -> CmdResult {
    with(&db, |c| op_open_shift(c, &now(c)?, &opened_by, opening_cash))
}

#[tauri::command]
pub fn delete_student(db: Db, id: String) -> CmdResult {
    with(&db, |c| op_delete_student(c, &id))
}

#[tauri::command]
pub fn delete_sale(db: Db, id: String) -> CmdResult {
    with(&db, |c| op_delete_sale(c, &id))
}

#[tauri::command]
pub fn restore_deleted(db: Db, kind: String, id: String) -> CmdResult {
    with(&db, |c| op_restore(c, &kind, &id))
}

#[tauri::command]
pub fn delete_expense(db: Db, id: String) -> CmdResult {
    with(&db, |c| op_delete_expense(c, &id))
}

#[tauri::command]
pub fn close_shift(db: Db, dir: State<crate::backup::BackupDir>, closed_by: String, counted_cash: i64, notes: Option<String>) -> CmdResult {
    let mut out = with(&db, |c| op_close_shift(c, &now(c)?, &closed_by, counted_cash, notes))?;
    // The shift is saved either way; a failed copy only leaves backupFile empty.
    if let Ok(conn) = db.lock() {
        let name = now(&conn).and_then(|t| crate::backup::make(&conn, &dir.0, &t, "shift-close"));
        out["backupFile"] = json!(name.unwrap_or_default());
    }
    Ok(out)
}

#[tauri::command]
pub fn save_product(db: Db, input: ProductInput) -> CmdResult {
    with(&db, |c| op_save_product(c, input))
}

#[tauri::command]
pub fn remove_product(db: Db, id: String) -> CmdResult {
    with(&db, |c| op_remove_product(c, &id))
}

#[tauri::command]
pub fn add_custom_item_to_visit(db: Db, visit_id: String, label: String, amount: i64) -> CmdResult {
    with(&db, |c| op_add_custom_item(c, &visit_id, &label, amount))
}

#[tauri::command]
pub fn save_customer(db: Db, input: CustomerInput) -> CmdResult {
    with(&db, |c| op_save_customer(c, &now(c)?, input))
}

#[tauri::command]
pub fn save_settings(db: Db, input: Value) -> CmdResult {
    with(&db, |c| op_save_settings(c, &input))
}

#[tauri::command]
pub fn upload_qr_ph(db: Db, data_url: String) -> CmdResult {
    with(&db, |c| op_upload_qr_ph(c, &data_url))
}

#[tauri::command]
pub fn export_csv(db: Db, kind: String, period: String) -> CmdResult {
    with(&db, |c| op_export_csv(c, &kind, &period))
}

#[tauri::command]
pub fn sync_status(db: Db) -> CmdResult {
    with(&db, op_sync_status)
}

#[tauri::command]
pub fn import_status(db: Db) -> CmdResult {
    with(&db, |c| Ok(json!({ "done": db::get_meta(c, "import_done")?.is_some() })))
}

#[tauri::command]
pub fn import_local_storage(db: Db, state_json: String, outbox_json: Option<String>) -> CmdResult {
    with(&db, |c| Ok(serde_json::to_value(import::import_local_storage(c, &state_json, outbox_json.as_deref())?)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: &str = "2026-11-10T02:00:00.000Z"; // 10:00 Manila

    fn conn() -> Connection {
        db::open_in_memory().unwrap()
    }

    fn id(v: &Value) -> String {
        s(v, "id")
    }

    fn seed_student(c: &Connection, name: &str) -> Value {
        db::put(c, "students", &json!({ "name": name, "isMember": 0, "createdAt": DAY })).unwrap()
    }

    fn time_in_input(customer_id: Option<String>, name: &str) -> TimeInInput {
        TimeInInput {
            customer_id, customer_name: name.into(), member_card_no: None, is_member: Some(false),
            plan_sub_id: None, notes: None, allow_outside_hours: None,
        }
    }

    fn sale_input(visit: Option<String>, lines: Vec<SaleLine>, discount: i64, payments: Vec<(&str, i64)>) -> RecordSaleInput {
        RecordSaleInput {
            visit_id: visit, time_out_iso: None, staff_name: "Ana".into(), customer_name: "Walk-in".into(),
            is_member: false, minutes_stayed: Some(60), lines, discount: Some(discount),
            payments: payments
                .into_iter()
                .map(|(m, a)| PaymentInput { method: m.into(), amount: a, tendered: None, ref_no: None })
                .collect(),
            new_membership: None, new_plan: None,
        }
    }

    fn line(t: &str, amount: i64) -> SaleLine {
        SaleLine { line_type: t.into(), item: t.into(), qty: 1, unit_price: amount, amount, product_id: None }
    }

    fn expense(amount: i64, method: &str, category: &str) -> ExpenseInput {
        ExpenseInput {
            category: category.into(), amount, method: method.into(), note: None, staff_name: "Ana".into(),
        }
    }

    #[test]
    fn deleting_students_and_expenses() {
        let c = conn();
        let ben = seed_student(&c, "Ben");
        let mut input = time_in_input(Some(id(&ben)), "Ben");
        input.allow_outside_hours = Some(true);
        let visit = op_time_in(&c, DAY, input).unwrap();
        let err = op_delete_student(&c, &id(&ben)).unwrap_err().to_string();
        assert!(err.contains("checked in"), "{err}");

        db::update(&c, "visits", &id(&visit), &json!({ "status": "checked_out" })).unwrap();
        op_delete_student(&c, &id(&ben)).unwrap();
        assert!(db::get(&c, "students", &id(&ben)).unwrap().is_none());
        assert!(db::get(&c, "visits", &id(&visit)).unwrap().is_some(), "history stays");
        assert!(op_delete_student(&c, &id(&ben)).is_err());

        let e = op_add_expense(&c, DAY, expense(300, "cash", "Supplies")).unwrap();
        op_delete_expense(&c, &id(&e)).unwrap();
        let ledger = op_get_ledger(&c, DAY, None).unwrap();
        assert_eq!(ledger["totalExpenses"], 0);
    }

    #[test]
    fn undo_brings_back_exactly_what_was_deleted() {
        let c = conn();
        let ben = seed_student(&c, "Ben");
        op_delete_student(&c, &id(&ben)).unwrap();
        op_restore(&c, "student", &id(&ben)).unwrap();
        assert_eq!(db::get(&c, "students", &id(&ben)).unwrap().unwrap()["name"], "Ben", "AC-16 student");

        let e = op_add_expense(&c, DAY, expense(300, "cash", "Supplies")).unwrap();
        op_delete_expense(&c, &id(&e)).unwrap();
        op_restore(&c, "expense", &id(&e)).unwrap();
        assert_eq!(op_get_ledger(&c, DAY, None).unwrap()["totalExpenses"], 300, "AC-16 expense");

        let coke = db::list(&c, "products").unwrap().into_iter().find(|p| p["name"] == "Coke (can)").unwrap();
        let stock = || crate::inventory::op_list_inventory(&c).unwrap()["materials"].as_array().unwrap().iter()
            .find(|m| m["name"] == "Coke can").unwrap()["stock"].as_i64().unwrap();
        let before = stock();
        let mut l = line("food", 80);
        (l.qty, l.unit_price, l.product_id) = (2, 40, Some(id(&coke)));
        let sale = op_record_sale(&c, DAY, sale_input(None, vec![l], 0, vec![("cash", 50), ("qrph", 30)])).unwrap();
        assert_eq!(stock(), before - 2);
        op_delete_sale(&c, &id(&sale)).unwrap();
        assert_eq!(stock(), before);
        op_restore(&c, "sale", &id(&sale)).unwrap();
        assert_eq!(stock(), before - 2, "AC-16 receipt stock");
        let ledger = op_get_ledger(&c, DAY, None).unwrap();
        assert_eq!((ledger["grossSales"].as_i64(), ledger["byPayment"]["qrph"].as_i64()), (Some(80), Some(30)), "AC-16 lines and payments");
        assert_eq!(ledger["sales"][0]["lines"].as_array().unwrap().len(), 1);

        assert!(op_restore(&c, "visit", &id(&sale)).is_err(), "only what the app can undo");
        assert!(op_restore(&c, "sale", "nope").is_err());
    }

    #[test]
    fn visit_to_sale_to_ledger() {
        let c = conn();
        let ben = seed_student(&c, "Ben");
        let vid = id(&op_time_in(&c, DAY, time_in_input(Some(id(&ben)), "Ben")).unwrap());
        let products = db::list(&c, "products").unwrap();
        let latte = products.iter().find(|p| p["name"] == "Iced Latte").unwrap();
        let v = op_add_food(&c, &vid, &id(latte), 2).unwrap();
        assert_eq!(v["foodItems"][0]["amount"], 160);
        let v = op_add_food(&c, &vid, &id(latte), -1).unwrap();
        assert_eq!(v["foodItems"][0]["qty"], 1);

        let out = "2026-11-10T04:00:00.000Z";
        let preview = op_preview_checkout(&c, out, &vid).unwrap();
        assert_eq!(preview["timeCharge"], 80);
        assert_eq!(preview["subtotal"], 160);
        let lines: Vec<SaleLine> = serde_json::from_value(preview["lines"].clone()).unwrap();

        let mut input = sale_input(Some(vid), lines, 10, vec![("cash", 100), ("qrph", 50)]);
        input.time_out_iso = Some(out.into());
        let sale = op_record_sale(&c, out, input).unwrap();
        assert_eq!(sale["total"], 150);
        assert_eq!(sale["payments"].as_array().unwrap().len(), 2);
        assert_eq!(op_get_bootstrap(&c).unwrap()["activeVisits"].as_array().unwrap().len(), 0);

        let ledger = op_get_ledger(&c, out, Some("2026-11".into())).unwrap();
        assert_eq!(ledger["grossSales"], 150);
        assert_eq!(ledger["totalDiscounts"], 10);
        assert_eq!(ledger["byCategory"]["time"], 80);
        assert_eq!(ledger["byCategory"]["food"], 80);
        assert_eq!(ledger["byPayment"]["cash"], 100);
        assert_eq!(ledger["byPayment"]["qrph"], 50);
        op_add_expense(&c, out, expense(30, "cash", "Supplies")).unwrap();
        let ledger = op_get_ledger(&c, out, Some("2026-11-10".into())).unwrap();
        assert_eq!(ledger["netIncome"], 120);
    }

    #[test]
    fn underpayment_and_outside_hours_are_rejected() {
        let c = conn();
        let late = seed_student(&c, "Late");
        let err = op_record_sale(&c, DAY, sale_input(None, vec![line("food", 100)], 0, vec![("cash", 50)])).unwrap_err();
        assert!(err.to_string().contains("less than sale total"));
        let err = op_time_in(&c, "2026-11-10T20:00:00.000Z", time_in_input(Some(id(&late)), "Late")).unwrap_err();
        assert!(err.to_string().contains("operating hours"));
        let mut ok = time_in_input(Some(id(&late)), "Late");
        ok.allow_outside_hours = Some(true);
        op_time_in(&c, "2026-11-10T20:00:00.000Z", ok).unwrap();
    }

    #[test]
    fn plan_purchase_zeroes_time_charge() {
        let c = conn();
        let cara_row = seed_student(&c, "Cara");
        let mut input = sale_input(None, vec![line("plan", 1000)], 0, vec![("cash", 1000)]);
        input.new_plan = Some(NewPlan {
            customer_id: Some(id(&cara_row)), customer_name: "Cara".into(), is_member: false, plan_type: "weekly".into(),
            start_date: "2026-11-10".into(), days: 7, price: 1000,
        });
        op_record_sale(&c, DAY, input).unwrap();
        let boot = op_get_bootstrap(&c).unwrap();
        let cara = boot["customers"][0].clone();
        assert_eq!(cara["name"], "Cara");
        assert_eq!(boot["planSubs"][0]["endDate"], "2026-11-16");

        let inp = time_in_input(Some(id(&cara)), "Cara");
        let visit = op_time_in(&c, DAY, inp).unwrap();
        assert!(visit["planSubId"].is_string());
        let preview = op_preview_checkout(&c, "2026-11-10T05:00:00.000Z", &id(&visit)).unwrap();
        assert_eq!(preview["timeCharge"], 0);
    }

    #[test]
    fn shift_expected_cash() {
        let c = conn();
        let open = op_open_shift(&c, "2026-11-10T01:00:00.000Z", "Ana", 500).unwrap();
        assert_eq!(id(&op_open_shift(&c, DAY, "Ben", 1).unwrap()), id(&open));
        op_record_sale(&c, DAY, sale_input(None, vec![line("food", 200)], 0, vec![("cash", 200)])).unwrap();
        op_record_sale(&c, DAY, sale_input(None, vec![line("food", 90)], 0, vec![("qrph", 90)])).unwrap();
        op_add_expense(&c, DAY, expense(50, "cash", "Ice")).unwrap();
        let closed = op_close_shift(&c, "2026-11-10T10:00:00.000Z", "Ana", 640, None).unwrap();
        assert_eq!(closed["shift"]["expectedCash"], 650);
        assert_eq!(closed["shift"]["countedCash"], 640);
        assert!(op_get_bootstrap(&c).unwrap()["currentShift"].is_null());
        assert_eq!(op_close_shift(&c, DAY, "Ana", 0, None).unwrap_err().to_string(), "No open shift");
    }

    #[test]
    fn receipt_numbers_are_unique_per_day() {
        let c = conn();
        let a = op_record_sale(&c, DAY, sale_input(None, vec![line("food", 10)], 0, vec![("cash", 10)])).unwrap();
        let b = op_record_sale(&c, DAY, sale_input(None, vec![line("food", 10)], 0, vec![("cash", 10)])).unwrap();
        let (ra, rb) = (s(&a, "receiptNo"), s(&b, "receiptNo"));
        assert_ne!(ra, rb);
        assert!(ra.starts_with("261110-") && ra.ends_with("-0001"), "{ra}");
        assert!(rb.ends_with("-0002"));
        assert_eq!(ra.len(), "YYMMDD-DDD-NNNN".len());
    }

    #[test]
    fn csv_headers_match_the_old_server() {
        let c = conn();
        let mut input = sale_input(None, vec![line("food", 100)], 0, vec![("cash", 120)]);
        input.payments[0].tendered = Some(120);
        op_record_sale(&c, DAY, input).unwrap();
        op_add_expense(&c, DAY, expense(5, "cash", "Ice, bags")).unwrap();
        let lines = |kind: &str| {
            let out = op_export_csv(&c, kind, "2026-11").unwrap();
            assert_eq!(out["filename"], format!("{kind}_2026-11.csv"));
            let content = s(&out, "content");
            assert!(content.starts_with('\u{FEFF}'));
            content.trim_start_matches('\u{FEFF}').lines().map(String::from).collect::<Vec<_>>()
        };
        let sales = lines("sales");
        assert_eq!(sales[0], "Date,Time,Receipt_No,Staff,Customer,Member,Minutes_Stayed,Category,Item,Qty,Unit_Price_PHP,Line_Amount_PHP,Sale_Discount_PHP,Sale_Total_PHP,Payment_Methods");
        assert!(sales[1].starts_with("2026-11-10,10:00:00,") && sales[1].ends_with(",CASH:120"));
        assert_eq!(lines("payments")[0], "Date,Time,Receipt_No,Customer,Method,Amount_PHP,Tendered_PHP,Reference_No,Staff");
        let exp = lines("expenses");
        assert_eq!(exp[0], "Date,Time,Category,Amount_PHP,Payment_Method,Note,Staff");
        assert!(exp[1].contains("\"Ice, bags\""));
        assert!(op_export_csv(&c, "nope", "2026-11").is_err());
    }

    #[test]
    fn qr_upload_validation_and_settings_merge() {
        let c = conn();
        assert!(op_upload_qr_ph(&c, "http://x/y.png").is_err());
        let big = format!("data:image/png;base64,{}", "A".repeat(MAX_QR_BYTES));
        assert!(op_upload_qr_ph(&c, &big).is_err());
        let out = op_upload_qr_ph(&c, "data:image/png;base64,AAAA").unwrap();
        assert_eq!(out["qrPhImageUrl"], "data:image/png;base64,AAAA");
        let out = op_save_settings(&c, &json!({ "shopName": "Corner", "bogus": 1 })).unwrap();
        assert_eq!(out["shopName"], "Corner");
        assert_eq!(out["qrPhImageUrl"], "data:image/png;base64,AAAA");
    }

    #[test]
    fn customers_products_and_status() {
        let c = conn();
        let cust = op_save_customer(&c, DAY, CustomerInput {
            id: None, name: " Dee ".into(), member_card_no: Some("".into()), is_member: Some(true), phone: None,
            ..Default::default()
        })
        .unwrap();
        assert_eq!(cust["name"], "Dee");
        assert!(cust["memberCardNo"].is_null());
        let upd = op_save_customer(&c, DAY, CustomerInput {
            id: Some(id(&cust)), name: "Dee".into(), member_card_no: Some("M-1".into()), is_member: Some(true), phone: None,
            email: Some("  DEE@Example.com ".into()), school: Some(" PUP ".into()), suggestions: Some(" More outlets ".into()),
        })
        .unwrap();
        assert_eq!(id(&upd), id(&cust));
        assert_eq!(upd["memberCardNo"], "M-1");
        assert_eq!(upd["email"], "dee@example.com");
        assert_eq!(upd["school"], "PUP");
        assert_eq!(upd["suggestions"], "More outlets");

        let deserialized: CustomerInput = serde_json::from_value(json!({ "name": "Legacy Caller" })).unwrap();
        assert_eq!(deserialized.name, "Legacy Caller");
        assert!(deserialized.email.is_none());

        let p = op_save_product(&c, ProductInput { id: None, name: "Tea".into(), category: "other".into(), price: 50, active: None, image_url: None }).unwrap();
        assert_eq!(p["active"], 1);
        let status = op_sync_status(&c).unwrap();
        assert_eq!(status["sheetConfigured"], false);
        assert!(status["pendingCount"].as_i64().unwrap() > 0);
    }

    #[test]
    fn unregistered_time_in_plan_and_membership_are_rejected() {
        let c = conn();
        let err = op_time_in(&c, DAY, time_in_input(None, "Walkin")).unwrap_err();
        assert_eq!(err.to_string(), REQUIRE_REGISTERED_MSG);
        let err = op_time_in(&c, DAY, time_in_input(Some("missing-id".into()), "Walkin")).unwrap_err();
        assert_eq!(err.to_string(), REQUIRE_REGISTERED_MSG);

        let mut plan_sale = sale_input(None, vec![line("plan", 1000)], 0, vec![("cash", 1000)]);
        plan_sale.new_plan = Some(NewPlan {
            customer_id: None, customer_name: "Walkin".into(), is_member: false, plan_type: "weekly".into(),
            start_date: "2026-11-10".into(), days: 7, price: 1000,
        });
        assert_eq!(op_record_sale(&c, DAY, plan_sale).unwrap_err().to_string(), REQUIRE_REGISTERED_MSG);

        let mut mem_sale = sale_input(None, vec![line("membership", 100)], 0, vec![("cash", 100)]);
        mem_sale.new_membership = Some(NewMembership {
            customer_id: Some("unknown".into()), customer_name: "Walkin".into(), member_card_no: "SC-0009".into(), phone: None,
        });
        assert_eq!(op_record_sale(&c, DAY, mem_sale).unwrap_err().to_string(), REQUIRE_REGISTERED_MSG);

        // Existing registered student keeps phone/email/school when upgraded to member without re-entering phone.
        let reg = db::put(&c, "students", &json!({
            "name": "Ana Reyes", "phone": "09171234567", "email": "ana@example.com", "school": "FEU",
            "isMember": 0, "createdAt": DAY
        })).unwrap();
        let mut upgrade = sale_input(None, vec![line("membership", 100)], 0, vec![("cash", 100)]);
        upgrade.new_membership = Some(NewMembership {
            customer_id: Some(id(&reg)), customer_name: "Ana Reyes".into(), member_card_no: "SC-0099".into(), phone: None,
        });
        op_record_sale(&c, DAY, upgrade).unwrap();
        let updated = db::get(&c, "students", &id(&reg)).unwrap().unwrap();
        assert_eq!((&updated["isMember"], &updated["memberCardNo"], &updated["phone"], &updated["email"], &updated["school"]),
                   (&json!(1), &json!("SC-0099"), &json!("09171234567"), &json!("ana@example.com"), &json!("FEU")));
    }
}
