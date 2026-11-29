use chrono::{DateTime, Duration, FixedOffset, NaiveDate, NaiveDateTime, NaiveTime, Timelike, Datelike};
use serde::{Deserialize, Serialize};

pub const DEFAULT_OPEN_HOUR: i64 = 8;
pub const DEFAULT_CLOSE_HOUR: i64 = 21;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct DayHours {
    pub open: i64,
    pub close: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortStayRule {
    pub up_to_minutes: i64,
    pub non_member: i64,
    pub member: i64,
}

/// Index 0 = Sunday ... 6 = Saturday.
pub fn default_weekly_hours() -> Vec<DayHours> {
    (0..7)
        .map(|d| DayHours { open: DEFAULT_OPEN_HOUR, close: if d == 0 || d == 6 { 20 } else { DEFAULT_CLOSE_HOUR } })
        .collect()
}

pub fn default_short_stay_rules() -> Vec<ShortStayRule> {
    vec![
        ShortStayRule { up_to_minutes: 30, non_member: 0, member: 0 },
        ShortStayRule { up_to_minutes: 60, non_member: 50, member: 50 },
    ]
}

/// Hours for the Manila weekday of `iso`; malformed `weekly` falls back to the defaults.
pub fn day_hours(weekly: &[DayHours], iso: &str) -> Result<DayHours, String> {
    let day = manila_local(iso)?.weekday().num_days_from_sunday() as usize;
    Ok(*weekly.get(day).unwrap_or(&default_weekly_hours()[day]))
}

const MANILA_OFFSET_SECS: i32 = 8 * 3600;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RateTier {
    pub max_hours: i64,
    pub label: String,
    pub non_member: i64,
    pub member: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanRate {
    #[serde(rename = "type")]
    pub plan_type: String,
    pub label: String,
    pub days: i64,
    pub non_member: i64,
    pub member: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanSub {
    pub start_date: String,
    pub end_date: String,
    pub active: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleLine {
    #[serde(rename = "type")]
    pub line_type: String,
    pub item: String,
    pub qty: i64,
    pub unit_price: i64,
    pub amount: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub product_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeCharge {
    pub amount: i64,
    pub hours: i64,
    pub tier_label: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckoutPreview {
    pub time_out_iso: String,
    pub minutes_stayed: i64,
    pub hours_billed: i64,
    pub tier_label: String,
    pub time_charge: i64,
    pub lines: Vec<SaleLine>,
    pub subtotal: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleTotals {
    pub subtotal: i64,
    pub discount: i64,
    pub total: i64,
}

pub fn default_tiers() -> Vec<RateTier> {
    [
        (2, "1-2 hours", 80, 70),
        (5, "3-5 hours", 130, 120),
        (10, "6-10 hours", 190, 180),
        (13, "11-13 hours", 230, 210),
    ]
    .into_iter()
    .map(|(max_hours, label, non_member, member)| RateTier {
        max_hours,
        label: label.into(),
        non_member,
        member,
    })
    .collect()
}

pub fn default_plans() -> Vec<PlanRate> {
    [
        ("weekly", "Weekly (7 Days)", 7, 1000, 800),
        ("semi_month", "Semi-Month (15 Days)", 15, 1700, 1500),
        ("monthly", "Monthly (30 Days)", 30, 2500, 2200),
    ]
    .into_iter()
    .map(|(plan_type, label, days, non_member, member)| PlanRate {
        plan_type: plan_type.into(),
        label: label.into(),
        days,
        non_member,
        member,
    })
    .collect()
}

/// Parses an ISO-8601 timestamp and returns it as Manila wall-clock time.
fn manila_local(iso: &str) -> Result<NaiveDateTime, String> {
    let dt = DateTime::parse_from_rfc3339(iso).map_err(|e| format!("Invalid date '{iso}': {e}"))?;
    let manila = FixedOffset::east_opt(MANILA_OFFSET_SECS).unwrap();
    Ok(dt.with_timezone(&manila).naive_local())
}

/// No grace period: any started hour counts as a full hour, minimum 1.
pub fn billable_hours(minutes: i64) -> i64 {
    if minutes <= 0 { 1 } else { (minutes + 59) / 60 }
}

/// Caps the effective checkout at the closing hour of the check-in day (Manila time).
pub fn compute_elapsed_minutes(time_in_iso: &str, time_out_iso: &str, close_hour: i64) -> Result<i64, String> {
    let start = manila_local(time_in_iso)?;
    let end = manila_local(time_out_iso)?;
    let closing = start.date().and_time(NaiveTime::MIN) + Duration::hours(close_hour);
    let effective_end = if end > closing && start < closing { closing } else { end };
    let ms = effective_end.signed_duration_since(start).num_milliseconds();
    Ok((ms + 59_999).div_euclid(60_000).max(1))
}

/// Falls back to the highest tier when hours exceed every tier.
pub fn select_tier(minutes: i64, tiers: &[RateTier]) -> Result<(RateTier, i64), String> {
    let hours = billable_hours(minutes);
    let mut sorted = tiers.to_vec();
    sorted.sort_by_key(|t| t.max_hours);
    let matched = sorted
        .iter()
        .find(|t| hours <= t.max_hours)
        .or(sorted.last())
        .ok_or("No rate tiers configured")?;
    Ok((matched.clone(), hours))
}

pub fn compute_time_charge(
    minutes: i64,
    is_member: bool,
    has_active_plan: bool,
    tiers: &[RateTier],
    short_stays: &[ShortStayRule],
) -> Result<TimeCharge, String> {
    let mut rules = short_stays.to_vec();
    rules.sort_by_key(|r| r.up_to_minutes);
    if let Some(rule) = rules.iter().find(|r| minutes <= r.up_to_minutes) {
        let hours = billable_hours(minutes);
        if has_active_plan {
            return Ok(TimeCharge { amount: 0, hours, tier_label: format!("Covered by Plan ({hours}h stayed)") });
        }
        let (amount, who) = if is_member { (rule.member, "Member") } else { (rule.non_member, "Non-Member") };
        return Ok(TimeCharge { amount, hours, tier_label: format!("Up to {} min ({who})", rule.up_to_minutes) });
    }
    let (tier, hours) = select_tier(minutes, tiers)?;
    if has_active_plan {
        return Ok(TimeCharge {
            amount: 0,
            hours,
            tier_label: format!("Covered by Plan ({hours}h stayed)"),
        });
    }
    let (amount, who) = if is_member { (tier.member, "Member") } else { (tier.non_member, "Non-Member") };
    Ok(TimeCharge {
        amount,
        hours,
        tier_label: format!("{} ({who})", tier.label),
    })
}

#[allow(clippy::too_many_arguments)]
/// Bill for an active visit: one time line followed by the food lines.
pub fn preview_checkout(
    time_in_iso: &str,
    time_out_iso: &str,
    weekly: &[DayHours],
    is_member: bool,
    has_plan: bool,
    tiers: &[RateTier],
    short_stays: &[ShortStayRule],
    food_lines: &[SaleLine],
) -> Result<CheckoutPreview, String> {
    let close_hour = day_hours(weekly, time_in_iso)?.close;
    let minutes_stayed = compute_elapsed_minutes(time_in_iso, time_out_iso, close_hour)?;
    let bill = compute_time_charge(minutes_stayed, is_member, has_plan, tiers, short_stays)?;
    let mut lines = vec![SaleLine {
        line_type: "time".into(),
        item: format!("Study Time - {}", bill.tier_label),
        qty: 1,
        unit_price: bill.amount,
        amount: bill.amount,
        product_id: None,
    }];
    lines.extend_from_slice(food_lines);
    let subtotal = lines.iter().map(|l| l.amount).sum();
    Ok(CheckoutPreview {
        time_out_iso: time_out_iso.into(),
        minutes_stayed,
        hours_billed: bill.hours,
        tier_label: bill.tier_label,
        time_charge: bill.amount,
        lines,
        subtotal,
    })
}

/// Negative discounts count as 0; the total never goes below 0.
pub fn sale_totals(lines: &[SaleLine], discount: i64) -> SaleTotals {
    let discount = discount.max(0);
    let subtotal: i64 = lines.iter().map(|l| l.amount).sum();
    SaleTotals { subtotal, discount, total: (subtotal - discount).max(0) }
}

/// Open from `open_hour` up to, not including, `close_hour` (Manila time).
pub fn is_within_operating_hours(iso: &str, open_hour: i64, close_hour: i64) -> Result<bool, String> {
    let h = manila_local(iso)?.hour() as i64;
    Ok(h >= open_hour && h < close_hour)
}

/// True from 45 minutes before closing until closing.
pub fn is_closing_soon(iso: &str, close_hour: i64) -> Result<bool, String> {
    let t = manila_local(iso)?;
    Ok(t.hour() as i64 == close_hour - 1 && t.minute() >= 45)
}

/// Inclusive end date: start 2026-11-01 + 7 days = 2026-11-07.
pub fn compute_plan_end_date(start_date_ymd: &str, days: i64) -> Result<String, String> {
    let start = NaiveDate::parse_from_str(start_date_ymd, "%Y-%m-%d")
        .map_err(|e| format!("Invalid date '{start_date_ymd}': {e}"))?;
    Ok((start + Duration::days(days.max(1) - 1)).format("%Y-%m-%d").to_string())
}

pub fn is_plan_active_on_date(plan: &PlanSub, date_ymd: &str) -> bool {
    plan.active != 0 && date_ymd >= plan.start_date.as_str() && date_ymd <= plan.end_date.as_str()
}

pub fn format_peso(amount: i64) -> String {
    let digits = amount.unsigned_abs().to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    format!("₱{}{out}", if amount < 0 { "-" } else { "" })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn charge(minutes: i64, member: bool, plan: bool) -> TimeCharge {
        compute_time_charge(minutes, member, plan, &default_tiers(), &[]).unwrap()
    }

    fn food(item: &str, qty: i64, unit: i64) -> SaleLine {
        SaleLine { line_type: "food".into(), item: item.into(), qty, unit_price: unit, amount: qty * unit, product_id: None }
    }

    #[test]
    fn no_grace_period_rounds_up() {
        for (min, h) in [(1, 1), (45, 1), (60, 1), (61, 2), (120, 2), (121, 3), (300, 5), (301, 6), (600, 10), (601, 11)] {
            assert_eq!(billable_hours(min), h, "{min} min");
        }
    }

    #[test]
    fn minimum_one_hour() {
        assert_eq!(billable_hours(0), 1);
        assert_eq!(billable_hours(-30), 1);
        assert_eq!(charge(0, false, false).amount, 80);
    }

    #[test]
    fn exact_tier_prices() {
        for (min, non, mem) in [(120, 80, 70), (121, 130, 120), (301, 190, 180), (601, 230, 210)] {
            assert_eq!(charge(min, false, false).amount, non, "{min} non-member");
            assert_eq!(charge(min, true, false).amount, mem, "{min} member");
        }
    }

    #[test]
    fn tier_boundaries() {
        for (h, non, mem) in [
            (2, 80, 70), (3, 130, 120), (5, 130, 120), (6, 190, 180),
            (10, 190, 180), (11, 230, 210), (13, 230, 210),
        ] {
            let c = charge(h * 60, false, false);
            assert_eq!((c.hours, c.amount), (h, non), "{h}h");
            assert_eq!(charge(h * 60, true, false).amount, mem, "{h}h member");
        }
    }

    #[test]
    fn stays_beyond_13_hours_use_top_tier() {
        let c = charge(14 * 60, false, false);
        assert_eq!((c.hours, c.amount), (14, 230));
        assert_eq!(c.tier_label, "11-13 hours (Non-Member)");
        assert_eq!(charge(20 * 60, true, false).amount, 210);
    }

    #[test]
    fn unsorted_tiers_are_sorted() {
        let mut tiers = default_tiers();
        tiers.reverse();
        assert_eq!(compute_time_charge(121, false, false, &tiers, &[]).unwrap().amount, 130);
        assert!(compute_time_charge(60, false, false, &[], &[]).is_err());
    }

    #[test]
    fn plan_covers_time() {
        let c = charge(240, true, true);
        assert_eq!((c.amount, c.hours), (0, 4));
        assert_eq!(c.tier_label, "Covered by Plan (4h stayed)");
    }

    #[test]
    fn tier_labels() {
        assert_eq!(charge(90, true, false).tier_label, "1-2 hours (Member)");
        assert_eq!(charge(90, false, false).tier_label, "1-2 hours (Non-Member)");
    }

    #[test]
    fn elapsed_capped_at_closing() {
        let m = compute_elapsed_minutes("2026-11-11T08:00:00.000+08:00", "2026-11-11T22:30:00.000+08:00", 21).unwrap();
        assert_eq!(m, 780);
        assert_eq!(charge(m, false, false).amount, 230);
    }

    #[test]
    fn elapsed_exact_and_rounding() {
        let e = |a: &str, b: &str| compute_elapsed_minutes(a, b, 21).unwrap();
        assert_eq!(e("2026-11-11T10:00:00+08:00", "2026-11-11T11:00:00+08:00"), 60);
        assert_eq!(e("2026-11-11T10:00:00+08:00", "2026-11-11T11:00:01+08:00"), 61);
        assert_eq!(e("2026-11-11T10:00:00+08:00", "2026-11-11T12:15:00+08:00"), 135);
        assert_eq!(e("2026-11-11T10:00:00+08:00", "2026-11-11T10:00:00+08:00"), 1);
        assert_eq!(e("2026-11-11T10:00:00+08:00", "2026-11-11T09:00:00+08:00"), 1);
    }

    #[test]
    fn elapsed_closing_edges() {
        let e = |a: &str, b: &str| compute_elapsed_minutes(a, b, 21).unwrap();
        assert_eq!(e("2026-11-11T20:00:00+08:00", "2026-11-11T21:00:00+08:00"), 60);
        assert_eq!(e("2026-11-11T20:00:00+08:00", "2026-11-11T23:00:00+08:00"), 60);
        assert_eq!(e("2026-11-11T21:30:00+08:00", "2026-11-11T23:00:00+08:00"), 90);
        assert_eq!(e("2026-11-11T19:00:00+08:00", "2026-11-12T08:00:00+08:00"), 120);
    }

    #[test]
    fn elapsed_handles_other_offsets() {
        // 02:00Z = 10:00 Manila; 13:15Z = 21:15 Manila, capped at 21:00
        let m = compute_elapsed_minutes("2026-11-11T02:00:00Z", "2026-11-11T13:15:00Z", 21).unwrap();
        assert_eq!(m, 660);
        assert!(compute_elapsed_minutes("nope", "2026-11-11T13:15:00Z", 21).is_err());
    }

    #[test]
    fn operating_hours() {
        let w = |s: &str| is_within_operating_hours(s, DEFAULT_OPEN_HOUR, DEFAULT_CLOSE_HOUR).unwrap();
        assert!(!w("2026-11-11T07:59:00+08:00"));
        assert!(w("2026-11-11T08:00:00+08:00"));
        assert!(w("2026-11-11T20:59:00+08:00"));
        assert!(!w("2026-11-11T21:00:00+08:00"));
        assert!(w("2026-11-11T00:30:00Z")); // 08:30 Manila
    }

    #[test]
    fn closing_soon() {
        let c = |s: &str| is_closing_soon(s, DEFAULT_CLOSE_HOUR).unwrap();
        assert!(!c("2026-11-11T20:44:00+08:00"));
        assert!(c("2026-11-11T20:45:00+08:00"));
        assert!(c("2026-11-11T20:59:00+08:00"));
        assert!(!c("2026-11-11T21:00:00+08:00"));
    }

    #[test]
    fn plan_dates_inclusive() {
        let end = compute_plan_end_date("2026-11-01", 7).unwrap();
        assert_eq!(end, "2026-11-07");
        let sub = PlanSub { start_date: "2026-11-01".into(), end_date: end, active: 1 };
        assert!(!is_plan_active_on_date(&sub, "2026-10-31"));
        assert!(is_plan_active_on_date(&sub, "2026-11-01"));
        assert!(is_plan_active_on_date(&sub, "2026-11-07"));
        assert!(!is_plan_active_on_date(&sub, "2026-11-08"));
        let inactive = PlanSub { active: 0, ..sub };
        assert!(!is_plan_active_on_date(&inactive, "2026-11-03"));
    }

    #[test]
    fn plan_end_date_edges() {
        assert_eq!(compute_plan_end_date("2026-11-01", 1).unwrap(), "2026-11-01");
        assert_eq!(compute_plan_end_date("2026-11-01", 0).unwrap(), "2026-11-01");
        assert_eq!(compute_plan_end_date("2026-11-01", 30).unwrap(), "2026-11-30");
        assert_eq!(compute_plan_end_date("2026-12-20", 15).unwrap(), "2027-01-03");
        assert_eq!(compute_plan_end_date("2028-02-20", 15).unwrap(), "2028-03-05");
        assert!(compute_plan_end_date("11/01/2026", 7).is_err());
    }

    #[test]
    fn default_plan_rates() {
        let plans = default_plans();
        assert_eq!(plans.len(), 3);
        let m = &plans[2];
        assert_eq!((m.plan_type.as_str(), m.days, m.non_member, m.member), ("monthly", 30, 2500, 2200));
    }

    #[test]
    fn checkout_preview_matches_service_test() {
        let p = preview_checkout(
            "2026-11-11T10:00:00.000+08:00",
            "2026-11-11T12:15:00.000+08:00",
            &default_weekly_hours(), false, false, &default_tiers(), &[],
            &[food("Iced Latte", 2, 80)],
        )
        .unwrap();
        assert_eq!((p.hours_billed, p.time_charge, p.subtotal), (3, 130, 290));
        assert_eq!(p.minutes_stayed, 135);
        assert_eq!(p.lines.len(), 2);
        assert_eq!(p.lines[0].item, "Study Time - 3-5 hours (Non-Member)");
        assert_eq!(p.lines[0].line_type, "time");
    }

    #[test]
    fn member_and_plan_preview() {
        let t = default_tiers();
        let m = preview_checkout("2026-11-11T09:00:00.000+08:00", "2026-11-11T10:30:00.000+08:00", &default_weekly_hours(), true, false, &t, &[], &[]).unwrap();
        assert_eq!(m.time_charge, 70);
        let p = preview_checkout("2026-11-11T09:00:00.000+08:00", "2026-11-11T10:30:00.000+08:00", &default_weekly_hours(), true, true, &t, &[], &[food("Tea", 1, 60)]).unwrap();
        assert_eq!((p.time_charge, p.subtotal), (0, 60));
        assert_eq!(p.lines[0].item, "Study Time - Covered by Plan (2h stayed)");
    }

    #[test]
    fn totals_and_discount() {
        let lines = [food("a", 1, 100), food("b", 2, 50)];
        assert_eq!(sale_totals(&lines, 0), SaleTotals { subtotal: 200, discount: 0, total: 200 });
        assert_eq!(sale_totals(&lines, 30).total, 170);
        assert_eq!(sale_totals(&lines, -10), SaleTotals { subtotal: 200, discount: 0, total: 200 });
        assert_eq!(sale_totals(&lines, 500).total, 0);
    }

    #[test]
    fn peso_format() {
        assert_eq!(format_peso(0), "₱0");
        assert_eq!(format_peso(80), "₱80");
        assert_eq!(format_peso(1000), "₱1,000");
        assert_eq!(format_peso(1234567), "₱1,234,567");
        assert_eq!(format_peso(-2500), "₱-2,500");
    }

    #[test]
    fn serde_uses_camel_case() {
        let json = serde_json::to_value(&default_tiers()[0]).unwrap();
        assert_eq!(json["maxHours"], 2);
        assert_eq!(json["nonMember"], 80);
        let plan: PlanRate =
            serde_json::from_str(r#"{"type":"weekly","label":"W","days":7,"nonMember":1,"member":1}"#).unwrap();
        assert_eq!(plan.plan_type, "weekly");
    }

    fn short(minutes: i64, member: bool, plan: bool) -> i64 {
        compute_time_charge(minutes, member, plan, &default_tiers(), &default_short_stay_rules()).unwrap().amount
    }

    #[test]
    fn short_stay_defaults() {
        for (min, amount) in [(0, 0), (1, 0), (30, 0), (31, 50), (45, 50), (60, 50), (61, 80)] {
            assert_eq!(short(min, false, false), amount, "{min} non-member");
        }
        assert_eq!(short(30, true, false), 0);
        assert_eq!(short(45, true, false), 50);
        assert_eq!(short(61, true, false), 70);
        assert_eq!(short(45, true, true), 0);
        let c = compute_time_charge(45, false, false, &default_tiers(), &default_short_stay_rules()).unwrap();
        assert_eq!(c.tier_label, "Up to 60 min (Non-Member)");
    }

    #[test]
    fn short_stay_rules_are_editable() {
        let rules = vec![
            ShortStayRule { up_to_minutes: 45, non_member: 40, member: 30 },
            ShortStayRule { up_to_minutes: 15, non_member: 10, member: 5 },
        ];
        let amount = |m, mem| compute_time_charge(m, mem, false, &default_tiers(), &rules).unwrap().amount;
        assert_eq!((amount(10, false), amount(10, true)), (10, 5));
        assert_eq!((amount(40, false), amount(40, true)), (40, 30));
        assert_eq!(amount(50, false), 80);
    }

    #[test]
    fn weekend_closes_at_8pm_weekday_at_9pm() {
        let w = default_weekly_hours();
        // 2026-11-14 is a Saturday, 2026-11-13 a Friday.
        let sat = preview_checkout("2026-11-14T19:00:00.000+08:00", "2026-11-14T23:00:00.000+08:00", &w, false, false, &default_tiers(), &[], &[]).unwrap();
        assert_eq!(sat.minutes_stayed, 60);
        let fri = preview_checkout("2026-11-13T19:00:00.000+08:00", "2026-11-13T23:00:00.000+08:00", &w, false, false, &default_tiers(), &[], &[]).unwrap();
        assert_eq!(fri.minutes_stayed, 120);
        assert_eq!(day_hours(&w, "2026-11-15T10:00:00.000+08:00").unwrap(), DayHours { open: 8, close: 20 });
        assert_eq!(day_hours(&[], "2026-11-13T10:00:00.000+08:00").unwrap().close, 21);
    }

    #[test]
    fn preview_applies_short_stay() {
        let p = preview_checkout("2026-11-11T09:00:00.000+08:00", "2026-11-11T09:20:00.000+08:00", &default_weekly_hours(), false, false, &default_tiers(), &default_short_stay_rules(), &[]).unwrap();
        assert_eq!((p.minutes_stayed, p.time_charge), (20, 0));
    }
}
