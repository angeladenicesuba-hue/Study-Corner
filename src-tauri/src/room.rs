use crate::billing::{self, SaleLine};
use crate::commands::{i, nonempty, op_add_expense, op_record_sale, s, with, CmdResult, Db, ExpenseInput, PaymentInput, RecordSaleInput};
use crate::db::{self, Result};
use chrono::{Datelike, NaiveDate, NaiveDateTime, NaiveTime, Timelike};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

const TIME_FMT: &str = "%Y-%m-%dT%H:%M";
const MAX_RANGE_DAYS: i64 = 62;
const ACTIVE: [&str; 3] = ["pending", "reserved", "in_use"];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RoomTier {
    pub min_hours: i64,
    pub max_hours: i64,
    pub price: i64,
    pub included_pax: i64,
    pub extra_per_pax: i64,
}

/// How a new booking's suggested downpayment is worked out.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Default)]
#[serde(rename_all = "lowercase")]
pub enum DownpaymentMode {
    /// `downpayment_default` pesos, at most the room total.
    #[default]
    Flat,
    /// `downpayment_pct` percent of the room total.
    Percent,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RoomRates {
    pub tiers: Vec<RoomTier>,
    pub max_pax: i64,
    pub extension_per_hour: i64,
    #[serde(default)]
    pub downpayment_mode: DownpaymentMode,
    /// The flat suggestion; staff can take any amount up to the room total.
    #[serde(default = "default_downpayment")]
    pub downpayment_default: i64,
    /// The percent suggestion. Older versions always used it, so they still read a sensible value.
    #[serde(default)]
    pub downpayment_pct: i64,
    pub refund_pct: i64,
}

fn default_downpayment() -> i64 {
    500
}

impl Default for RoomRates {
    fn default() -> Self {
        let tier = |min_hours, max_hours, price, extra_per_pax| RoomTier {
            min_hours,
            max_hours,
            price,
            included_pax: 6,
            extra_per_pax,
        };
        RoomRates {
            tiers: vec![tier(3, 5, 1000, 120), tier(6, 10, 1500, 180), tier(11, 13, 2000, 220)],
            max_pax: 10,
            extension_per_hour: 300,
            downpayment_mode: DownpaymentMode::Flat,
            downpayment_default: default_downpayment(),
            downpayment_pct: 50,
            refund_pct: 25,
        }
    }
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Quote {
    pub hours: f64,
    pub tier_min_hours: i64,
    pub tier_max_hours: i64,
    pub base: i64,
    pub included_pax: i64,
    pub extra_pax: i64,
    pub extra_pax_charge: i64,
    pub total: i64,
    pub downpayment: i64,
}

fn pct(amount: i64, pct: i64) -> i64 {
    (amount * pct + 50) / 100
}

/// Bookings under the first tier's minimum are charged at that tier; a started hour counts as a full one.
pub fn price(rates: &RoomRates, hours: f64, pax: i64) -> Result<Quote> {
    if pax < 1 || pax > rates.max_pax {
        return Err(format!("Pax must be between 1 and {}", rates.max_pax).into());
    }
    let billed = hours.ceil() as i64;
    let tier = rates
        .tiers
        .iter()
        .filter(|t| billed <= t.max_hours)
        .min_by_key(|t| t.max_hours)
        .ok_or_else(|| format!("No rate covers {hours} hours"))?;
    let extra_pax = (pax - tier.included_pax).max(0);
    let total = tier.price + extra_pax * tier.extra_per_pax;
    Ok(Quote {
        hours,
        tier_min_hours: tier.min_hours,
        tier_max_hours: tier.max_hours,
        base: tier.price,
        included_pax: tier.included_pax,
        extra_pax,
        extra_pax_charge: extra_pax * tier.extra_per_pax,
        total,
        downpayment: match rates.downpayment_mode {
            DownpaymentMode::Flat => rates.downpayment_default.clamp(0, total),
            DownpaymentMode::Percent => pct(total, rates.downpayment_pct.clamp(0, 100)),
        },
    })
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RoomBookingInput {
    pub id: Option<String>,
    #[serde(default)]
    pub customer_name: String,
    pub contact: Option<String>,
    pub pax: i64,
    pub start_at: String,
    pub end_at: String,
    pub notes: Option<String>,
    /// What staff chose to ask for; `None` takes the default from the rates.
    #[serde(default)]
    pub downpayment: Option<i64>,
}

fn rates(conn: &Connection) -> Result<RoomRates> {
    Ok(db::get_app_settings(conn)?.room_rates)
}

/// `weeklyHours` (index 0 = Sunday), falling back to the single open/close hour pair.
fn business_hours(conn: &Connection, date: NaiveDate) -> Result<(f64, f64)> {
    let weekly = db::get_setting(conn, "weeklyHours")?.and_then(|t| serde_json::from_str::<Vec<Value>>(&t).ok());
    let day = weekly.as_ref().and_then(|w| w.get(date.weekday().num_days_from_sunday() as usize));
    if let Some((open, close)) = day.and_then(|d| Some((d["open"].as_f64()?, d["close"].as_f64()?))) {
        return Ok((open, close));
    }
    let settings = db::get_app_settings(conn)?;
    Ok((settings.open_hour as f64, settings.close_hour as f64))
}

fn parse_time(text: &str) -> Result<NaiveDateTime> {
    let t = NaiveDateTime::parse_from_str(text, TIME_FMT).map_err(|_| format!("Invalid time '{text}'"))?;
    if t.minute() % 30 != 0 {
        return Err("Times must be on the hour or half hour".into());
    }
    Ok(t)
}

fn parse_slot(start_at: &str, end_at: &str) -> Result<(NaiveDateTime, NaiveDateTime)> {
    let (start, end) = (parse_time(start_at)?, parse_time(end_at)?);
    if end <= start {
        return Err("End time must be after the start time".into());
    }
    if start.date() != end.date() {
        return Err("A booking must start and end on the same day".into());
    }
    Ok((start, end))
}

fn minutes_of(t: NaiveDateTime) -> f64 {
    (t.hour() * 60 + t.minute()) as f64
}

fn check_slot(conn: &Connection, start: NaiveDateTime, end: NaiveDateTime, exclude: Option<&str>) -> Result<()> {
    let (open, close) = business_hours(conn, start.date())?;
    if minutes_of(start) < open * 60.0 || minutes_of(end) > close * 60.0 {
        return Err(format!("Bookings must fall within business hours ({open}:00 to {close}:00)").into());
    }
    let (from, to) = (start.format(TIME_FMT).to_string(), end.format(TIME_FMT).to_string());
    for b in db::list(conn, "room_bookings")? {
        let blocks = ACTIVE.contains(&s(&b, "status").as_str()) && Some(s(&b, "id").as_str()) != exclude;
        if blocks && s(&b, "startAt") < to && s(&b, "endAt") > from {
            return Err(format!(
                "That time overlaps another booking ({}, {} to {})",
                s(&b, "customerName"),
                &s(&b, "startAt")[11..],
                &s(&b, "endAt")[11..]
            )
            .into());
        }
    }
    Ok(())
}

/// ₱1,240
fn peso(n: i64) -> String {
    let digits = n.abs().to_string();
    let mut out = String::new();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(ch);
    }
    format!("{}₱{out}", if n < 0 { "-" } else { "" })
}

fn check_downpayment(amount: i64, total: i64) -> Result<()> {
    if amount < 1 || amount > total {
        return Err(format!("Downpayment must be between ₱1 and the room total of {}", peso(total)).into());
    }
    Ok(())
}

fn validated(conn: &Connection, input: &RoomBookingInput) -> Result<(Quote, String, String)> {
    let (start, end) = parse_slot(&input.start_at, &input.end_at)?;
    check_slot(conn, start, end, input.id.as_deref())?;
    let hours = (end - start).num_minutes() as f64 / 60.0;
    let mut quote = price(&rates(conn)?, hours, input.pax)?;
    if let Some(amount) = input.downpayment {
        check_downpayment(amount, quote.total)?;
        quote.downpayment = amount;
    }
    Ok((quote, start.format(TIME_FMT).to_string(), end.format(TIME_FMT).to_string()))
}

fn refund_for(status: &str, total: i64, paid: i64, rates: &RoomRates) -> i64 {
    if status == "reserved" { paid.min(pct(total, rates.refund_pct)) } else { 0 }
}

/// The booking with its charges and the amounts the counter needs.
fn view(conn: &Connection, id: &str) -> Result<Value> {
    let mut b = db::get(conn, "room_bookings", id)?.ok_or("Booking not found")?;
    let rates = rates(conn)?;
    let charges = db::list_where(conn, "room_charges", "bookingId", id)?;
    let charges_total: i64 = charges.iter().map(|c| i(c, "amount")).sum();
    let extension_fee = i(&b, "extensionHours") * rates.extension_per_hour;
    let grand = i(&b, "total") + extension_fee + charges_total;
    b["refundIfCancelled"] = json!(refund_for(&s(&b, "status"), i(&b, "total"), i(&b, "paid"), &rates));
    let settled = matches!(s(&b, "status").as_str(), "done" | "cancelled");
    b["balance"] = json!(if settled { 0 } else { (grand - i(&b, "paid")).max(0) });
    b["grandTotal"] = json!(grand);
    b["chargesTotal"] = json!(charges_total);
    b["extensionFee"] = json!(extension_fee);
    b["charges"] = json!(charges);
    Ok(b)
}

fn booking_in(conn: &Connection, id: &str, statuses: &[&str], action: &str) -> Result<Value> {
    let b = db::get(conn, "room_bookings", id)?.ok_or("Booking not found")?;
    if !statuses.contains(&s(&b, "status").as_str()) {
        return Err(format!("Cannot {action} a booking that is {}", s(&b, "status")).into());
    }
    Ok(b)
}

/// Everything the booking form needs for one day in one call: each half-hour start and whether
/// it is free, and for a chosen `start` ("HH:MM") each end time with its price. Ends stop being
/// free at the first one that overlaps an active booking. `exclude` is the booking being edited.
pub fn op_plan(conn: &Connection, date: &str, start: Option<&str>, pax: i64, exclude: Option<&str>) -> Result<Value> {
    let rates = rates(conn)?;
    if pax < 1 || pax > rates.max_pax {
        return Err(format!("Pax must be between 1 and {}", rates.max_pax).into());
    }
    let day = NaiveDate::parse_from_str(date, "%Y-%m-%d").map_err(|_| format!("Invalid date '{date}'"))?;
    let (open, close) = business_hours(conn, day)?;
    let (first, last) = ((open * 60.0).round() as i64, (close * 60.0).round() as i64);
    let stamp = |m: i64| format!("{date}T{:02}:{:02}", m / 60, m % 60);
    let mut booked: Vec<Value> = db::list(conn, "room_bookings")?
        .into_iter()
        .filter(|b| ACTIVE.contains(&s(b, "status").as_str()) && Some(s(b, "id").as_str()) != exclude && s(b, "startAt").starts_with(date))
        .collect();
    booked.sort_by_key(|b| s(b, "startAt"));
    let busy: Vec<(String, String)> = booked.iter().map(|b| (s(b, "startAt"), s(b, "endAt"))).collect();
    let free = |from: i64, to: i64| {
        let (from, to) = (stamp(from), stamp(to));
        !busy.iter().any(|(s, e)| *s < to && *e > from)
    };
    let starts: Vec<Value> = (first..last - 29)
        .step_by(30)
        .map(|m| json!({ "time": &stamp(m)[11..], "free": free(m, m + 30) }))
        .collect();
    let mut ends = vec![];
    if let Some(start) = start {
        let t = NaiveTime::parse_from_str(start, "%H:%M").map_err(|_| format!("Invalid time '{start}'"))?;
        let from = (t.hour() * 60 + t.minute()) as i64;
        if from < first || from + 30 > last || from % 30 != 0 {
            return Err(format!("Pick a start between {} and {}", &stamp(first)[11..], &stamp(last - 30)[11..]).into());
        }
        let mut open_run = true;
        for to in (from + 30..=last).step_by(30) {
            open_run = open_run && free(from, to);
            let hours = (to - from) as f64 / 60.0;
            if let Ok(q) = price(&rates, hours, pax) {
                ends.push(json!({ "end": &stamp(to)[11..], "hours": hours, "total": q.total, "downpayment": q.downpayment, "free": open_run }));
            }
        }
    }
    let busy_out: Vec<Value> = booked
        .iter()
        .map(|b| json!({ "start": &s(b, "startAt")[11..], "end": &s(b, "endAt")[11..], "customerName": s(b, "customerName") }))
        .collect();
    Ok(json!({ "date": date, "open": open, "close": close, "starts": starts, "ends": ends, "busy": busy_out }))
}

pub fn op_quote(conn: &Connection, input: &RoomBookingInput) -> Result<Value> {
    Ok(serde_json::to_value(validated(conn, input)?.0)?)
}

fn fields(input: &RoomBookingInput, quote: &Quote, start: String, end: String) -> Value {
    json!({
        "customerName": input.customer_name.trim(), "contact": nonempty(input.contact.clone()), "pax": input.pax,
        "startAt": start, "endAt": end, "total": quote.total, "downpayment": quote.downpayment,
        "notes": nonempty(input.notes.clone()),
    })
}

fn need_name(input: &RoomBookingInput) -> Result<()> {
    if input.customer_name.trim().is_empty() {
        return Err("Customer name is required".into());
    }
    Ok(())
}

pub fn op_create(conn: &Connection, now: &str, input: RoomBookingInput) -> Result<Value> {
    need_name(&input)?;
    let (quote, start, end) = validated(conn, &RoomBookingInput { id: None, ..input.clone() })?;
    let mut row = fields(&input, &quote, start, end);
    row["status"] = json!("pending");
    row["paid"] = json!(0);
    row["extensionHours"] = json!(0);
    row["createdAt"] = json!(now);
    let saved = db::put(conn, "room_bookings", &row)?;
    view(conn, &s(&saved, "id"))
}

pub fn op_update(conn: &Connection, id: &str, input: RoomBookingInput) -> Result<Value> {
    need_name(&input)?;
    let b = booking_in(conn, id, &["pending", "reserved"], "edit")?;
    // Once reserved, the downpayment is money already taken: edits change the slot, not that.
    let paid = s(&b, "status") == "reserved";
    let downpayment = if paid { None } else { input.downpayment };
    let (quote, start, end) = validated(conn, &RoomBookingInput { id: Some(id.into()), downpayment, ..input.clone() })?;
    let mut row = fields(&input, &quote, start, end);
    if paid {
        row["downpayment"] = b["downpayment"].clone();
    }
    db::update(conn, "room_bookings", id, &row)?;
    view(conn, id)
}

fn room_line(item: &str, qty: i64, unit_price: i64) -> SaleLine {
    SaleLine { line_type: "room".into(), item: item.into(), qty, unit_price, amount: qty * unit_price, product_id: None }
}

fn room_sale(customer: &str, staff: &str, lines: Vec<SaleLine>, discount: Option<i64>, payments: Vec<PaymentInput>) -> RecordSaleInput {
    RecordSaleInput {
        visit_id: None, time_out_iso: None, staff_name: staff.into(), customer_name: customer.into(), is_member: false,
        minutes_stayed: None, lines, discount, payments, new_membership: None, new_plan: None,
    }
}

/// `amount` is what the customer pays now (any amount up to the room total); `None` takes the booking's default.
pub fn op_pay_downpayment(conn: &Connection, now: &str, id: &str, amount: Option<i64>, payments: Vec<PaymentInput>, staff: &str) -> Result<Value> {
    let b = booking_in(conn, id, &["pending"], "take a downpayment for")?;
    let amount = amount.unwrap_or_else(|| i(&b, "downpayment"));
    check_downpayment(amount, i(&b, "total"))?;
    db::atomic(conn, || {
        let lines = vec![room_line("Meeting Room downpayment", 1, amount)];
        let sale = op_record_sale(conn, now, room_sale(&s(&b, "customerName"), staff, lines, None, payments))?;
        db::update(conn, "room_bookings", id, &json!({ "status": "reserved", "paid": amount, "downpayment": amount }))?;
        Ok(json!({ "booking": view(conn, id)?, "sale": sale }))
    })
}

pub fn op_start(conn: &Connection, id: &str) -> Result<Value> {
    booking_in(conn, id, &["reserved"], "start")?;
    db::update(conn, "room_bookings", id, &json!({ "status": "in_use" }))?;
    view(conn, id)
}

pub fn op_extend(conn: &Connection, id: &str, hours: i64) -> Result<Value> {
    if hours < 1 {
        return Err("Extension must be at least 1 hour".into());
    }
    let b = booking_in(conn, id, &["in_use"], "extend")?;
    let (start, end) = parse_slot(&s(&b, "startAt"), &s(&b, "endAt"))?;
    let new_end = end + chrono::Duration::hours(hours);
    if new_end.date() != end.date() {
        return Err("Extension runs past midnight".into());
    }
    check_slot(conn, start, new_end, Some(id))?;
    db::update(conn, "room_bookings", id, &json!({
        "endAt": new_end.format(TIME_FMT).to_string(), "extensionHours": i(&b, "extensionHours") + hours,
    }))?;
    view(conn, id)
}

pub fn op_add_charge(conn: &Connection, booking_id: &str, label: &str, amount: i64) -> Result<Value> {
    booking_in(conn, booking_id, &ACTIVE, "add a charge to")?;
    let label = label.trim();
    if label.is_empty() || label.len() > 200 {
        return Err("Charge label is required (200 characters at most)".into());
    }
    if amount < 1 {
        return Err("Charge amount must be more than zero".into());
    }
    db::put(conn, "room_charges", &json!({ "bookingId": booking_id, "label": label, "amount": amount }))?;
    view(conn, booking_id)
}

pub fn op_remove_charge(conn: &Connection, charge_id: &str) -> Result<Value> {
    let charge = db::get(conn, "room_charges", charge_id)?.ok_or("Charge not found")?;
    let booking_id = s(&charge, "bookingId");
    booking_in(conn, &booking_id, &ACTIVE, "remove a charge from")?;
    db::soft_delete(conn, "room_charges", charge_id)?;
    view(conn, &booking_id)
}

pub fn op_checkout(conn: &Connection, now: &str, id: &str, payments: Vec<PaymentInput>, discount: Option<i64>, staff: &str) -> Result<Value> {
    let b = booking_in(conn, id, &["in_use"], "check out")?;
    let rates = rates(conn)?;
    let mut lines = vec![];
    let balance = i(&b, "total") - i(&b, "paid");
    if balance > 0 {
        lines.push(room_line("Meeting Room balance", 1, balance));
    }
    if i(&b, "extensionHours") > 0 {
        lines.push(room_line("Meeting Room extension (per hour)", i(&b, "extensionHours"), rates.extension_per_hour));
    }
    for c in db::list_where(conn, "room_charges", "bookingId", id)? {
        lines.push(room_line(&s(&c, "label"), 1, i(&c, "amount")));
    }
    let due = billing::sale_totals(&lines, discount.unwrap_or(0)).total;
    db::atomic(conn, || {
        let sale = if lines.is_empty() {
            Value::Null
        } else {
            op_record_sale(conn, now, room_sale(&s(&b, "customerName"), staff, lines, discount, payments))?
        };
        db::update(conn, "room_bookings", id, &json!({ "status": "done", "paid": i(&b, "paid") + due }))?;
        Ok(json!({ "booking": view(conn, id)?, "sale": sale }))
    })
}

pub fn op_cancel(conn: &Connection, now: &str, id: &str, staff: &str) -> Result<Value> {
    let b = booking_in(conn, id, &["pending", "reserved"], "cancel")?;
    let refund = refund_for(&s(&b, "status"), i(&b, "total"), i(&b, "paid"), &rates(conn)?);
    db::atomic(conn, || {
        if refund > 0 {
            op_add_expense(conn, now, ExpenseInput {
                category: "Room refund".into(),
                amount: refund,
                method: "cash".into(),
                note: Some(format!("Meeting Room cancellation: {} {}", s(&b, "customerName"), s(&b, "startAt").replace('T', " "))),
                staff_name: staff.into(),
            })?;
        }
        db::update(conn, "room_bookings", id, &json!({ "status": "cancelled" }))?;
        Ok(json!({ "booking": view(conn, id)?, "refund": refund }))
    })
}

/// Bookings starting on `from`..=`to` (YYYY-MM-DD) plus each day's business hours.
pub fn op_list(conn: &Connection, from: &str, to: &str) -> Result<Value> {
    let parse = |d: &str| NaiveDate::parse_from_str(d, "%Y-%m-%d").map_err(|_| format!("Invalid date '{d}'"));
    let (first, last) = (parse(from)?, parse(to)?);
    if last < first || (last - first).num_days() > MAX_RANGE_DAYS {
        return Err("Invalid date range".into());
    }
    let mut rows: Vec<Value> = db::list(conn, "room_bookings")?
        .into_iter()
        .filter(|b| s(b, "startAt").get(..10).is_some_and(|d| d >= from && d <= to))
        .collect();
    rows.sort_by(|a, b| a["startAt"].as_str().cmp(&b["startAt"].as_str()));
    let bookings = rows.iter().map(|b| view(conn, &s(b, "id"))).collect::<Result<Vec<_>>>()?;
    let mut hours = Map::new();
    for d in first.iter_days().take_while(|d| *d <= last) {
        let (open, close) = business_hours(conn, d)?;
        hours.insert(d.format("%Y-%m-%d").to_string(), json!({ "open": open, "close": close }));
    }
    Ok(json!({ "bookings": bookings, "hours": hours }))
}

// ---------- Tauri commands ----------

#[tauri::command]
pub fn list_room_bookings(db: Db, from: String, to: String) -> CmdResult {
    with(&db, |c| op_list(c, &from, &to))
}

#[tauri::command]
pub fn plan_room(db: Db, date: String, start: Option<String>, pax: i64, exclude_id: Option<String>) -> CmdResult {
    with(&db, |c| op_plan(c, &date, start.as_deref(), pax, exclude_id.as_deref()))
}

#[tauri::command]
pub fn quote_room_booking(db: Db, input: RoomBookingInput) -> CmdResult {
    with(&db, |c| op_quote(c, &input))
}

#[tauri::command]
pub fn create_room_booking(db: Db, input: RoomBookingInput) -> CmdResult {
    with(&db, |c| op_create(c, &db::now(c)?, input))
}

#[tauri::command]
pub fn update_room_booking(db: Db, id: String, input: RoomBookingInput) -> CmdResult {
    with(&db, |c| op_update(c, &id, input))
}

#[tauri::command]
pub fn pay_room_downpayment(db: Db, id: String, amount: Option<i64>, payments: Vec<PaymentInput>, staff_name: String) -> CmdResult {
    with(&db, |c| op_pay_downpayment(c, &db::now(c)?, &id, amount, payments, &staff_name))
}

#[tauri::command]
pub fn start_room_booking(db: Db, id: String) -> CmdResult {
    with(&db, |c| op_start(c, &id))
}

#[tauri::command]
pub fn extend_room_booking(db: Db, id: String, hours: i64) -> CmdResult {
    with(&db, |c| op_extend(c, &id, hours))
}

#[tauri::command]
pub fn add_room_charge(db: Db, booking_id: String, label: String, amount: i64) -> CmdResult {
    with(&db, |c| op_add_charge(c, &booking_id, &label, amount))
}

#[tauri::command]
pub fn remove_room_charge(db: Db, charge_id: String) -> CmdResult {
    with(&db, |c| op_remove_charge(c, &charge_id))
}

#[tauri::command]
pub fn checkout_room_booking(db: Db, id: String, payments: Vec<PaymentInput>, discount: Option<i64>, staff_name: String) -> CmdResult {
    with(&db, |c| op_checkout(c, &db::now(c)?, &id, payments, discount, &staff_name))
}

#[tauri::command]
pub fn cancel_room_booking(db: Db, id: String, staff_name: String) -> CmdResult {
    with(&db, |c| op_cancel(c, &db::now(c)?, &id, &staff_name))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::op_get_ledger;

    const NOW: &str = "2026-11-30T01:00:00.000Z";

    fn conn() -> Connection {
        db::open_in_memory().unwrap()
    }

    fn input(start: &str, end: &str, pax: i64) -> RoomBookingInput {
        RoomBookingInput {
            id: None, customer_name: "Ana".into(), contact: Some("0917".into()), pax,
            start_at: format!("2026-12-01T{start}"), end_at: format!("2026-12-01T{end}"), notes: None, downpayment: None,
        }
    }

    fn cash(amount: i64) -> Vec<PaymentInput> {
        vec![PaymentInput { method: "cash".into(), amount, tendered: None, ref_no: None }]
    }

    fn total(h: f64, pax: i64) -> i64 {
        price(&RoomRates::default(), h, pax).unwrap().total
    }

    #[test]
    fn pricing_tiers_extra_pax_and_short_stays() {
        assert_eq!(total(4.0, 8), 1240);
        assert_eq!(total(4.0, 6), 1000);
        assert_eq!(total(2.0, 3), 1000, "under 3 h is charged at the 3-5 h tier");
        assert_eq!(total(5.5, 6), 1500, "a started hour counts");
        assert_eq!(total(8.0, 10), 1500 + 4 * 180);
        assert_eq!(total(12.0, 7), 2220);
        assert_eq!(price(&RoomRates::default(), 4.0, 8).unwrap().downpayment, 500);
        assert!(price(&RoomRates::default(), 4.0, 11).is_err());
        assert!(price(&RoomRates::default(), 4.0, 0).is_err());
        assert!(price(&RoomRates::default(), 14.0, 2).is_err());
    }

    #[test]
    fn validation_rules() {
        let c = conn();
        let err = |i: RoomBookingInput| op_quote(&c, &i).unwrap_err().to_string();
        assert!(err(input("07:00", "10:00", 2)).contains("business hours"));
        assert!(err(input("19:00", "22:00", 2)).contains("business hours"));
        assert!(err(input("10:15", "12:00", 2)).contains("half hour"));
        assert!(err(input("12:00", "10:00", 2)).contains("after the start"));
        assert!(err(input("10:00", "12:00", 11)).contains("Pax"));
        assert_eq!(op_quote(&c, &input("08:00", "21:00", 6)).unwrap()["total"], 2000);
        assert_eq!(op_quote(&c, &input("10:00", "12:30", 7)).unwrap()["total"], 1120);
    }

    #[test]
    fn weekly_hours_override_and_overlap() {
        let c = conn();
        // 2026-12-01 is a Tuesday (index 2)
        let mut week = vec![json!({"open": 8, "close": 21}); 7];
        week[2] = json!({"open": 9, "close": 12});
        db::set_setting(&c, "weeklyHours", &Value::Array(week).to_string()).unwrap();
        assert!(op_quote(&c, &input("08:00", "11:00", 2)).is_err());
        assert!(op_quote(&c, &input("10:00", "13:00", 2)).is_err());
        let b = op_create(&c, NOW, input("09:00", "12:00", 2)).unwrap();
        assert_eq!(b["status"], "pending");
        let err = op_create(&c, NOW, input("11:00", "12:00", 2)).unwrap_err().to_string();
        assert!(err.contains("overlaps"), "{err}");
        let mut same = input("09:00", "12:00", 3);
        same.id = Some(s(&b, "id"));
        op_quote(&c, &same).unwrap();
        let list = op_list(&c, "2026-12-01", "2026-12-02").unwrap();
        assert_eq!(list["bookings"].as_array().unwrap().len(), 1);
        assert_eq!(list["hours"]["2026-12-01"]["close"], 12.0);
        assert_eq!(list["hours"]["2026-12-02"]["open"], 8.0);
    }

    #[test]
    fn full_flow_with_extension_charges_and_ledger() {
        let c = conn();
        let b = op_create(&c, NOW, input("10:00", "14:00", 8)).unwrap();
        let id = s(&b, "id");
        assert_eq!((i(&b, "total"), i(&b, "downpayment")), (1240, 500));
        assert!(op_start(&c, &id).is_err(), "must be reserved first");

        let paid = op_pay_downpayment(&c, NOW, &id, Some(620), cash(620), "Ana").unwrap();
        assert_eq!(paid["booking"]["status"], "reserved");
        assert_eq!(paid["sale"]["total"], 620);
        assert_eq!(paid["sale"]["lines"][0]["type"], "room");
        assert!(op_pay_downpayment(&c, NOW, &id, Some(620), cash(620), "Ana").is_err());
        assert!(op_extend(&c, &id, 1).is_err(), "only in-use bookings extend");

        op_start(&c, &id).unwrap();
        let other = op_create(&c, NOW, input("15:00", "17:00", 2)).unwrap();
        assert_eq!(op_extend(&c, &id, 1).unwrap()["endAt"], "2026-12-01T15:00");
        assert!(op_extend(&c, &id, 1).unwrap_err().to_string().contains("overlaps"));
        op_cancel(&c, NOW, &s(&other, "id"), "Ana").unwrap();
        let b = op_extend(&c, &id, 1).unwrap();
        assert_eq!((i(&b, "extensionHours"), i(&b, "extensionFee")), (2, 600));

        op_add_charge(&c, &id, "Extra chairs", 100).unwrap();
        let b = op_add_charge(&c, &id, "Late cleanup", 200).unwrap();
        assert_eq!((i(&b, "grandTotal"), i(&b, "balance")), (1240 + 600 + 300, 1520));
        let b = op_remove_charge(&c, &s(&b["charges"][1], "id")).unwrap();
        assert_eq!(i(&b, "balance"), 1320);

        assert!(op_checkout(&c, NOW, &id, cash(100), None, "Ana").is_err(), "underpaid");
        let done = op_checkout(&c, NOW, &id, cash(1300), Some(20), "Ana").unwrap();
        assert_eq!(done["sale"]["total"], 1300);
        assert_eq!(done["booking"]["status"], "done");
        assert_eq!(done["booking"]["balance"], 0);
        let ledger = op_get_ledger(&c, NOW, Some("2026-11".into())).unwrap();
        assert_eq!(ledger["byCategory"]["room"], 620 + 620 + 600 + 100);
        assert_eq!(ledger["grossSales"], 620 + 1300);
        assert!(op_add_charge(&c, &id, "x", 5).is_err());
        let csv = crate::commands::op_export_csv(&c, "sales", "2026-11").unwrap();
        assert!(s(&csv, "content").contains(",ROOM,Meeting Room downpayment,"));
    }

    #[test]
    fn downpayment_is_a_flat_default_not_tied_to_hours() {
        let rates = RoomRates::default();
        assert_eq!(rates.downpayment_default, 500);
        assert_eq!(price(&rates, 3.0, 2).unwrap().downpayment, 500);
        assert_eq!(price(&rates, 12.0, 10).unwrap().downpayment, 500);
        let big = RoomRates { downpayment_default: 5000, ..RoomRates::default() };
        assert_eq!(price(&big, 3.0, 2).unwrap().downpayment, 1000, "never more than the total");
    }

    #[test]
    fn staff_take_any_downpayment_amount() {
        let c = conn();
        let b = op_create(&c, NOW, input("10:00", "14:00", 8)).unwrap();
        let id = s(&b, "id");
        assert!(op_pay_downpayment(&c, NOW, &id, Some(0), cash(0), "Ana").is_err());
        assert!(op_pay_downpayment(&c, NOW, &id, Some(1241), cash(1241), "Ana").is_err(), "more than the room total");
        let paid = op_pay_downpayment(&c, NOW, &id, Some(300), cash(300), "Ana").unwrap();
        let b = &paid["booking"];
        assert_eq!((s(b, "status"), i(b, "paid"), i(b, "downpayment"), i(b, "balance")), ("reserved".into(), 300, 300, 940));
        assert_eq!(paid["sale"]["total"], 300);
        op_start(&c, &id).unwrap();
        let done = op_checkout(&c, NOW, &id, cash(940), None, "Ana").unwrap();
        assert_eq!(done["sale"]["total"], 940);
    }

    fn with_down(mut i: RoomBookingInput, d: i64) -> RoomBookingInput {
        i.downpayment = Some(d);
        i
    }

    #[test]
    fn staff_set_the_downpayment_when_booking() {
        let c = conn();
        // 10:00-14:00 for 8 pax totals 1240.
        let b = op_create(&c, NOW, with_down(input("10:00", "14:00", 8), 300)).unwrap();
        assert_eq!(i(&b, "downpayment"), 300, "AC-3");
        let full = op_create(&c, NOW, with_down(input("15:00", "19:00", 8), 1240)).unwrap();
        assert_eq!(i(&full, "downpayment"), 1240, "AC-4: equal to the total is allowed");
        let plain = op_create(&c, NOW, input("08:00", "09:30", 2)).unwrap();
        assert_eq!(i(&plain, "downpayment"), 500, "AC-6: blank gets the default");
    }

    #[test]
    fn out_of_range_downpayments_are_refused_whole() {
        let c = conn();
        for bad in [0, -5, 1241] {
            let err = op_create(&c, NOW, with_down(input("10:00", "14:00", 8), bad)).unwrap_err().to_string();
            assert!(err.contains("₱1") && err.contains("1,240"), "AC-5 {bad}: {err}");
        }
        assert!(op_list(&c, "2026-12-01", "2026-12-01").unwrap()["bookings"].as_array().unwrap().is_empty(), "nothing saved");
        let b = op_create(&c, NOW, input("10:00", "14:00", 8)).unwrap();
        let id = s(&b, "id");
        assert!(op_update(&c, &id, with_down(input("10:00", "14:00", 8), 2000)).is_err());
        assert_eq!(i(&view(&c, &id).unwrap(), "downpayment"), 500, "AC-5: failed edit changes nothing");
    }

    #[test]
    fn edited_downpayment_is_what_payment_suggests() {
        let c = conn();
        let b = op_create(&c, NOW, input("10:00", "14:00", 8)).unwrap();
        let id = s(&b, "id");
        let b = op_update(&c, &id, with_down(input("10:00", "14:00", 8), 700)).unwrap();
        assert_eq!(i(&b, "downpayment"), 700, "AC-7");
        let paid = op_pay_downpayment(&c, NOW, &id, None, cash(700), "Ana").unwrap();
        assert_eq!(i(&paid["booking"], "paid"), 700, "AC-7: payment takes the edited amount");
    }

    #[test]
    fn editing_a_paid_booking_keeps_what_was_paid() {
        let c = conn();
        let b = op_create(&c, NOW, with_down(input("10:00", "13:00", 4), 300)).unwrap();
        let id = s(&b, "id");
        op_pay_downpayment(&c, NOW, &id, None, cash(300), "Ana").unwrap();
        let mut edit = input("10:00", "14:00", 4);
        edit.customer_name = "Ana B".into();
        let b = op_update(&c, &id, edit.clone()).unwrap();
        assert_eq!((i(&b, "downpayment"), i(&b, "paid")), (300, 300), "no default over a paid amount");
        let b = op_update(&c, &id, with_down(edit, 900)).unwrap();
        assert_eq!(i(&b, "downpayment"), 300, "a reserved booking's downpayment is already paid");
    }

    #[test]
    fn planner_lists_free_starts_for_the_day() {
        let c = conn();
        op_create(&c, NOW, input("10:00", "12:00", 2)).unwrap();
        let plan = op_plan(&c, "2026-12-01", None, 4, None).unwrap();
        let starts = plan["starts"].as_array().unwrap();
        assert_eq!(starts.first().unwrap()["time"], "08:00", "AC-1 from opening");
        assert_eq!(starts.last().unwrap()["time"], "20:30", "AC-1 to 30 min before closing (21:00)");
        let free = |t: &str| starts.iter().find(|x| x["time"] == t).unwrap()["free"].as_bool().unwrap();
        assert!(free("09:30") && !free("10:00") && !free("11:30") && free("12:00"), "AC-1 taken inside the booking");
        assert!(plan["ends"].as_array().unwrap().is_empty(), "no start chosen yet");
        assert_eq!(plan["busy"], json!([{ "start": "10:00", "end": "12:00", "customerName": "Ana" }]), "booked periods, named, for the form");
        assert_eq!((plan["open"].as_f64(), plan["close"].as_f64()), (Some(8.0), Some(21.0)));
    }

    #[test]
    fn planner_prices_every_length_and_stops_at_the_next_booking() {
        let c = conn();
        op_create(&c, NOW, input("15:00", "17:00", 2)).unwrap();
        let plan = op_plan(&c, "2026-12-01", Some("10:00"), 8, None).unwrap();
        let ends = plan["ends"].as_array().unwrap();
        assert_eq!(ends[0]["end"], "10:30", "AC-2 starts 30 min after");
        let at = |t: &str| ends.iter().find(|x| x["end"] == t).unwrap().clone();
        let four = at("14:00");
        assert_eq!((four["hours"].as_f64(), four["total"].as_i64(), four["downpayment"].as_i64(), four["free"].as_bool()),
                   (Some(4.0), Some(1240), Some(500), Some(true)), "AC-2 priced like a real booking");
        assert_eq!(at("15:00")["free"], true, "ending as the next one starts is fine");
        assert_eq!(at("15:30")["free"], false, "AC-3");
        assert_eq!(at("21:00")["free"], false, "AC-3 every later end stays taken");
    }

    #[test]
    fn planner_frees_the_booking_being_edited() {
        let c = conn();
        let b = op_create(&c, NOW, input("10:00", "12:00", 2)).unwrap();
        let plan = op_plan(&c, "2026-12-01", Some("10:00"), 2, Some(&s(&b, "id"))).unwrap();
        let starts = plan["starts"].as_array().unwrap();
        assert_eq!(starts.iter().find(|x| x["time"] == "10:30").unwrap()["free"], true, "AC-4");
        assert!(plan["ends"].as_array().unwrap().iter().all(|e| e["free"] == true), "AC-4");
    }

    #[test]
    fn planner_checks_persons() {
        let c = conn();
        for bad in [0, 11] {
            let err = op_plan(&c, "2026-12-01", Some("10:00"), bad, None).unwrap_err().to_string();
            assert!(err.contains("between 1 and 10"), "AC-5 {err}");
        }
    }

    #[test]
    fn rates_saved_by_older_versions_still_load() {
        let old = json!({
            "tiers": [{ "minHours": 3, "maxHours": 5, "price": 1000, "includedPax": 6, "extraPerPax": 120 }],
            "maxPax": 10, "extensionPerHour": 300, "downpaymentPct": 50, "refundPct": 25
        });
        let rates: RoomRates = serde_json::from_value(old).unwrap();
        assert_eq!(rates.downpayment_default, 500);
        assert_eq!(rates.downpayment_mode, DownpaymentMode::Flat, "AC-8");
    }

    #[test]
    fn percent_default_is_a_share_of_the_room_total() {
        let rates = RoomRates { downpayment_mode: DownpaymentMode::Percent, downpayment_pct: 30, ..RoomRates::default() };
        assert_eq!(price(&rates, 4.0, 8).unwrap().downpayment, 372, "30% of 1240");
        assert_eq!(price(&rates, 3.0, 2).unwrap().downpayment, 300);
    }

    #[test]
    fn owner_switches_the_default_in_settings() {
        let c = conn();
        let mut rates = serde_json::to_value(RoomRates::default()).unwrap();
        rates["downpaymentMode"] = json!("percent");
        rates["downpaymentPct"] = json!(30);
        crate::commands::op_save_settings(&c, &json!({ "roomRates": rates })).unwrap();
        assert_eq!(op_quote(&c, &input("10:00", "14:00", 8)).unwrap()["downpayment"], 372);
        rates["downpaymentMode"] = json!("flat");
        rates["downpaymentDefault"] = json!(800);
        crate::commands::op_save_settings(&c, &json!({ "roomRates": rates })).unwrap();
        assert_eq!(op_quote(&c, &input("10:00", "14:00", 8)).unwrap()["downpayment"], 800);
    }

    #[test]
    fn cancel_refunds_a_quarter_of_the_total() {
        let c = conn();
        let b = op_create(&c, NOW, input("10:00", "14:00", 8)).unwrap();
        let id = s(&b, "id");
        op_pay_downpayment(&c, NOW, &id, Some(620), cash(620), "Ana").unwrap();
        assert_eq!(i(&op_list(&c, "2026-12-01", "2026-12-01").unwrap()["bookings"][0], "refundIfCancelled"), 310);
        let out = op_cancel(&c, NOW, &id, "Ben").unwrap();
        assert_eq!((out["refund"].as_i64(), out["booking"]["status"].as_str()), (Some(310), Some("cancelled")));
        let ledger = op_get_ledger(&c, NOW, Some("2026-11-30".into())).unwrap();
        assert_eq!(ledger["expenses"][0]["category"], "Room refund");
        assert_eq!(ledger["expenses"][0]["amount"], 310);
        assert_eq!(ledger["netIncome"], 620 - 310);
        assert!(op_cancel(&c, NOW, &id, "Ben").is_err());
        assert!(op_create(&c, NOW, input("10:00", "14:00", 2)).is_ok(), "cancelled booking frees the slot");

        let pending = op_create(&c, NOW, input("16:00", "19:00", 2)).unwrap();
        assert_eq!(op_cancel(&c, NOW, &s(&pending, "id"), "Ben").unwrap()["refund"], 0);
    }

    #[test]
    fn edit_recomputes_price_for_open_bookings_only() {
        let c = conn();
        let b = op_create(&c, NOW, input("10:00", "13:00", 2)).unwrap();
        let id = s(&b, "id");
        let mut edit = input("10:00", "17:00", 9);
        edit.customer_name = "Ana B".into();
        let b = op_update(&c, &id, edit).unwrap();
        assert_eq!((i(&b, "total"), s(&b, "customerName")), (1500 + 3 * 180, "Ana B".to_string()));
        op_pay_downpayment(&c, NOW, &id, None, cash(i(&b, "downpayment")), "Ana").unwrap();
        op_start(&c, &id).unwrap();
        assert!(op_update(&c, &id, input("10:00", "13:00", 2)).is_err());
    }
}
