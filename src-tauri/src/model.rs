use crate::room::RoomRates;
use serde::{Deserialize, Serialize};

/// Sync columns carried by every record, flattened into its JSON.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncMeta {
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub device_id: String,
    #[serde(default)]
    pub deleted: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RateTier {
    pub max_hours: i64,
    pub label: String,
    pub non_member: i64,
    pub member: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanRate {
    #[serde(rename = "type")]
    pub plan_type: String,
    pub label: String,
    pub days: i64,
    pub non_member: i64,
    pub member: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub shop_name: String,
    pub branch_name: String,
    pub address: String,
    pub open_hour: i64,
    pub close_hour: i64,
    pub weekly_hours: Vec<crate::billing::DayHours>,
    pub short_stay_rules: Vec<crate::billing::ShortStayRule>,
    pub membership_card_price: i64,
    pub qr_ph_image_url: String,
    pub backup_folder: String,
    pub tiers: Vec<RateTier>,
    pub plans: Vec<PlanRate>,
    #[serde(default)]
    pub room_rates: RoomRates,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Product {
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub category: String,
    pub price: i64,
    pub active: i64,
    #[serde(default)]
    pub image_url: Option<String>,
    #[serde(flatten, default)]
    pub sync: SyncMeta,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Student {
    #[serde(default)]
    pub id: String,
    pub student_no: Option<String>,
    pub name: String,
    pub member_card_no: Option<String>,
    pub is_member: i64,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub school: Option<String>,
    pub suggestions: Option<String>,
    pub form_row: Option<i64>,
    pub created_at: String,
    #[serde(flatten, default)]
    pub sync: SyncMeta,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanSub {
    #[serde(default)]
    pub id: String,
    pub customer_id: String,
    pub customer_name: String,
    pub plan_type: String,
    pub start_date: String,
    pub end_date: String,
    pub price: i64,
    pub is_member: i64,
    pub active: i64,
    #[serde(flatten, default)]
    pub sync: SyncMeta,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VisitFoodItem {
    #[serde(default)]
    pub id: String,
    pub visit_id: String,
    pub product_id: String,
    pub item_name: String,
    pub qty: i64,
    pub unit_price: i64,
    pub amount: i64,
    #[serde(flatten, default)]
    pub sync: SyncMeta,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Visit {
    #[serde(default)]
    pub id: String,
    pub customer_id: Option<String>,
    pub customer_name: String,
    pub member_card_no: Option<String>,
    pub is_member: i64,
    pub plan_sub_id: Option<String>,
    pub time_in: String,
    pub time_out: Option<String>,
    pub status: String,
    pub notes: Option<String>,
    #[serde(flatten, default)]
    pub sync: SyncMeta,
}

/// A visit with its food items, as the UI consumes it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VisitWithItems {
    #[serde(flatten)]
    pub visit: Visit,
    pub food_items: Vec<VisitFoodItem>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Sale {
    #[serde(default)]
    pub id: String,
    pub receipt_no: String,
    pub created_at: String,
    pub staff_name: String,
    pub customer_name: String,
    pub is_member: i64,
    pub minutes_stayed: i64,
    pub subtotal: i64,
    pub discount: i64,
    pub total: i64,
    pub status: String,
    #[serde(flatten, default)]
    pub sync: SyncMeta,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SaleLine {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub sale_id: String,
    #[serde(rename = "type")]
    pub line_type: String,
    pub item: String,
    pub qty: i64,
    pub unit_price: i64,
    pub amount: i64,
    #[serde(default)]
    pub product_id: Option<String>,
    #[serde(flatten, default)]
    pub sync: SyncMeta,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Payment {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub sale_id: String,
    pub method: String,
    pub amount: i64,
    pub tendered: Option<i64>,
    pub ref_no: Option<String>,
    #[serde(flatten, default)]
    pub sync: SyncMeta,
}

/// A sale with its lines and payments, as the UI consumes it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SaleRecord {
    #[serde(flatten)]
    pub sale: Sale,
    pub lines: Vec<SaleLine>,
    pub payments: Vec<Payment>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Expense {
    #[serde(default)]
    pub id: String,
    pub created_at: String,
    pub category: String,
    pub amount: i64,
    pub method: String,
    pub note: String,
    pub staff_name: String,
    #[serde(flatten, default)]
    pub sync: SyncMeta,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Shift {
    #[serde(default)]
    pub id: String,
    pub opened_at: String,
    pub closed_at: Option<String>,
    pub opened_by: String,
    pub closed_by: Option<String>,
    pub opening_cash: i64,
    pub counted_cash: Option<i64>,
    pub expected_cash: Option<i64>,
    pub notes: Option<String>,
    #[serde(flatten, default)]
    pub sync: SyncMeta,
}
