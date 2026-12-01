use crate::billing::SaleLine;
use crate::commands::{i, nonempty, op_add_expense, s, with, CmdResult, Db, ExpenseInput};
use crate::db::{self, Result};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;

fn stock_levels(conn: &Connection) -> Result<HashMap<String, i64>> {
    let mut stmt =
        conn.prepare("SELECT material_id, COALESCE(SUM(delta), 0) FROM stock_moves WHERE deleted = 0 GROUP BY material_id")?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
    Ok(rows.collect::<std::result::Result<_, _>>()?)
}

fn status(stock: i64, low_at: i64) -> &'static str {
    if stock <= 0 {
        "out"
    } else if stock <= low_at {
        "low"
    } else {
        "ok"
    }
}

fn rank(status: &str) -> u8 {
    match status {
        "out" => 2,
        "low" => 1,
        _ => 0,
    }
}

fn material(conn: &Connection, id: &str) -> Result<Value> {
    Ok(db::get(conn, "materials", id)?.ok_or("Material not found")?)
}

fn current_stock(conn: &Connection, material_id: &str) -> Result<i64> {
    Ok(stock_levels(conn)?.get(material_id).copied().unwrap_or(0))
}

pub fn op_list_inventory(conn: &Connection) -> Result<Value> {
    let stock = stock_levels(conn)?;
    let mut materials: Vec<Value> = db::list(conn, "materials")?
        .into_iter()
        .map(|mut m| {
            let level = stock.get(&s(&m, "id")).copied().unwrap_or(0);
            m["stock"] = json!(level);
            m["status"] = json!(status(level, i(&m, "lowAt")));
            m
        })
        .collect();
    materials.sort_by_key(|m| s(m, "name").to_lowercase());

    let status_of: HashMap<String, String> = materials.iter().map(|m| (s(m, "id"), s(m, "status"))).collect();
    let usage: Vec<Value> =
        db::list(conn, "product_materials")?.into_iter().filter(|u| status_of.contains_key(&s(u, "materialId"))).collect();
    let mut product_status = Map::new();
    for u in &usage {
        let st = &status_of[&s(u, "materialId")];
        let pid = s(u, "productId");
        let worse = product_status.get(&pid).and_then(Value::as_str).is_none_or(|cur| rank(st) > rank(cur));
        if worse {
            product_status.insert(pid, json!(st));
        }
    }
    Ok(json!({ "materials": materials, "usage": usage, "productStatus": product_status }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialInput {
    pub id: Option<String>,
    pub name: String,
    pub unit: Option<String>,
    pub low_at: Option<i64>,
}

pub fn op_save_material(conn: &Connection, input: MaterialInput) -> Result<Value> {
    let name = nonempty(Some(input.name)).ok_or("Material name is required")?;
    let low_at = input.low_at.unwrap_or(0);
    if low_at < 0 {
        return Err("Running-low level cannot be negative".into());
    }
    let mut row = json!({ "name": name, "unit": nonempty(input.unit).unwrap_or_else(|| "pcs".into()), "lowAt": low_at });
    if let Some(id) = nonempty(input.id) {
        row["id"] = json!(id);
    }
    db::put(conn, "materials", &row)
}

pub fn op_remove_material(conn: &Connection, id: &str) -> Result<Value> {
    material(conn, id)?;
    db::atomic(conn, || {
        for u in db::list_where(conn, "product_materials", "materialId", id)? {
            db::soft_delete(conn, "product_materials", &s(&u, "id"))?;
        }
        db::soft_delete(conn, "materials", id)?;
        Ok(json!({ "removed": id }))
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageInput {
    pub material_id: String,
    pub qty: i64,
}

/// Replaces what one unit of a product uses. Rows are updated in place to keep sync churn low.
pub fn op_set_product_materials(conn: &Connection, product_id: &str, items: Vec<UsageInput>) -> Result<Value> {
    db::get(conn, "products", product_id)?.ok_or("Product not found")?;
    db::atomic(conn, || {
        let mut existing: HashMap<String, Value> = db::list_where(conn, "product_materials", "productId", product_id)?
            .into_iter()
            .map(|u| (s(&u, "materialId"), u))
            .collect();
        for item in items.iter().filter(|it| it.qty > 0) {
            material(conn, &item.material_id)?;
            match existing.remove(&item.material_id) {
                Some(row) if i(&row, "qty") == item.qty => {}
                Some(row) => {
                    db::update(conn, "product_materials", &s(&row, "id"), &json!({ "qty": item.qty }))?;
                }
                None => {
                    db::put(conn, "product_materials", &json!({
                        "productId": product_id, "materialId": item.material_id, "qty": item.qty,
                    }))?;
                }
            }
        }
        for row in existing.values() {
            db::soft_delete(conn, "product_materials", &s(row, "id"))?;
        }
        op_list_inventory(conn)
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestockInput {
    pub material_id: String,
    pub qty: i64,
    /// Recorded as a "Stock purchase" expense when above zero.
    pub cost: Option<i64>,
    pub method: Option<String>,
    pub note: Option<String>,
    pub staff_name: String,
}

pub fn op_restock(conn: &Connection, now: &str, input: RestockInput) -> Result<Value> {
    if input.qty <= 0 {
        return Err("Restock quantity must be more than zero".into());
    }
    let m = material(conn, &input.material_id)?;
    db::atomic(conn, || {
        let mut ref_id = Value::Null;
        if let Some(cost) = input.cost.filter(|c| *c > 0) {
            let expense = op_add_expense(conn, now, ExpenseInput {
                category: "Stock purchase".into(),
                amount: cost,
                method: nonempty(input.method.clone()).unwrap_or_else(|| "cash".into()),
                note: Some(format!("{} {} {}", input.qty, s(&m, "unit"), s(&m, "name"))),
                staff_name: input.staff_name.clone(),
            })?;
            ref_id = expense["id"].clone();
        }
        db::put(conn, "stock_moves", &json!({
            "materialId": input.material_id, "delta": input.qty, "reason": "restock", "refId": ref_id,
            "note": nonempty(input.note.clone()).unwrap_or_default(), "createdAt": now, "staffName": input.staff_name,
        }))?;
        op_list_inventory(conn)
    })
}

/// A physical count: records the difference so the stock matches what is on the shelf.
pub fn op_count(conn: &Connection, now: &str, material_id: &str, counted: i64, note: Option<String>, staff: &str) -> Result<Value> {
    material(conn, material_id)?;
    let delta = counted - current_stock(conn, material_id)?;
    if delta != 0 {
        db::put(conn, "stock_moves", &json!({
            "materialId": material_id, "delta": delta, "reason": "count",
            "note": nonempty(note).unwrap_or_default(), "createdAt": now, "staffName": staff,
        }))?;
    }
    op_list_inventory(conn)
}

/// Called inside the sale transaction. Selling never blocks on stock: it can go negative.
pub fn deduct_for_sale(conn: &Connection, at: &str, sale_id: &str, lines: &[SaleLine], staff: &str) -> Result<()> {
    for line in lines {
        let Some(pid) = line.product_id.as_deref().filter(|p| !p.is_empty()) else { continue };
        for u in db::list_where(conn, "product_materials", "productId", pid)? {
            let mid = s(&u, "materialId");
            if db::get(conn, "materials", &mid)?.is_none() {
                continue;
            }
            db::put(conn, "stock_moves", &json!({
                "materialId": mid, "delta": -(i(&u, "qty") * line.qty), "reason": "sale", "refId": sale_id,
                "note": line.item, "createdAt": at, "staffName": staff,
            }))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn list_inventory(db: Db) -> CmdResult {
    with(&db, op_list_inventory)
}

#[tauri::command]
pub fn save_material(db: Db, input: MaterialInput) -> CmdResult {
    with(&db, |c| op_save_material(c, input))
}

#[tauri::command]
pub fn remove_material(db: Db, id: String) -> CmdResult {
    with(&db, |c| op_remove_material(c, &id))
}

#[tauri::command]
pub fn set_product_materials(db: Db, product_id: String, items: Vec<UsageInput>) -> CmdResult {
    with(&db, |c| op_set_product_materials(c, &product_id, items))
}

#[tauri::command]
pub fn restock_material(db: Db, input: RestockInput) -> CmdResult {
    with(&db, |c| op_restock(c, &db::now(c)?, input))
}

#[tauri::command]
pub fn count_material(db: Db, material_id: String, counted: i64, note: Option<String>, staff_name: String) -> CmdResult {
    with(&db, |c| op_count(c, &db::now(c)?, &material_id, counted, note, &staff_name))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::{op_record_sale, PaymentInput, RecordSaleInput};

    const NOW: &str = "2026-11-29T05:00:00.000Z";

    fn by_name(inv: &Value, name: &str) -> Value {
        inv["materials"].as_array().unwrap().iter().find(|m| m["name"] == name).unwrap().clone()
    }

    fn sell(conn: &Connection, pid: &str, item: &str, qty: i64, price: i64) {
        op_record_sale(conn, NOW, RecordSaleInput {
            visit_id: None,
            time_out_iso: None,
            staff_name: "Ana".into(),
            customer_name: "Walk-in".into(),
            is_member: false,
            minutes_stayed: None,
            lines: vec![SaleLine {
                line_type: "food".into(),
                item: item.into(),
                qty,
                unit_price: price,
                amount: qty * price,
                product_id: Some(pid.into()),
            }],
            discount: None,
            payments: vec![PaymentInput { method: "cash".into(), amount: qty * price, tendered: None, ref_no: None }],
            new_membership: None,
            new_plan: None,
        })
        .unwrap();
    }

    #[test]
    fn v4_seeds_menu_and_sample_retail_stock() {
        let c = db::open_in_memory().unwrap();
        let products = db::list(&c, "products").unwrap();
        let find = |name: &str| products.iter().find(|p| p["name"] == name).unwrap().clone();
        assert_eq!(find("Ice Coffee Dark Mocha (12oz)")["price"], 95);
        assert_eq!(find("Pancit Canton")["category"], "retail");
        assert_eq!(find("Beef Bulgogi")["active"], 0);
        assert_eq!(find("Milo Godzilla")["active"], 0);
        assert_eq!(find("Americano")["active"], 1);
        assert_eq!(db::pending_outbox(&c, 100).unwrap().len(), 0, "seeds are not pushed");

        let inv = op_list_inventory(&c).unwrap();
        assert_eq!(by_name(&inv, "Pancit Canton pack")["stock"], db::SAMPLE_STOCK);
    }

    #[test]
    fn sale_deducts_materials_and_flags_low_then_out() {
        let c = db::open_in_memory().unwrap();
        let pid = db::seed_product_id(18);
        sell(&c, &pid, "Pancit Canton", 18, 25);
        let inv = op_list_inventory(&c).unwrap();
        let m = by_name(&inv, "Pancit Canton pack");
        assert_eq!((m["stock"].as_i64(), m["status"].as_str()), (Some(6), Some("low")));
        assert_eq!(inv["productStatus"][&pid], "low");

        sell(&c, &pid, "Pancit Canton", 7, 25);
        let m = by_name(&op_list_inventory(&c).unwrap(), "Pancit Canton pack");
        assert_eq!((m["stock"].as_i64(), m["status"].as_str()), (Some(-1), Some("out")), "selling never blocks");
    }

    #[test]
    fn recipe_uses_several_materials_per_unit() {
        let c = db::open_in_memory().unwrap();
        let milk = op_save_material(&c, MaterialInput { id: None, name: "Milk".into(), unit: Some("ml".into()), low_at: Some(500) }).unwrap();
        let cup = op_save_material(&c, MaterialInput { id: None, name: "Cup 12oz".into(), unit: None, low_at: Some(10) }).unwrap();
        let latte = db::seed_product_id(2);
        op_set_product_materials(&c, &latte, vec![
            UsageInput { material_id: s(&milk, "id"), qty: 150 },
            UsageInput { material_id: s(&cup, "id"), qty: 1 },
        ]).unwrap();
        op_restock(&c, NOW, RestockInput {
            material_id: s(&milk, "id"), qty: 1000, cost: Some(95), method: None, note: None, staff_name: "Ana".into(),
        }).unwrap();
        op_count(&c, NOW, &s(&cup, "id"), 50, Some("shelf count".into()), "Ana").unwrap();
        sell(&c, &latte, "Iced Latte", 2, 80);

        let inv = op_list_inventory(&c).unwrap();
        assert_eq!(by_name(&inv, "Milk")["stock"], 700);
        assert_eq!(by_name(&inv, "Cup 12oz")["stock"], 48);
        let expenses = db::list(&c, "expenses").unwrap();
        assert_eq!((expenses.len(), expenses[0]["category"].as_str()), (1, Some("Stock purchase")));

        op_set_product_materials(&c, &latte, vec![UsageInput { material_id: s(&cup, "id"), qty: 1 }]).unwrap();
        let usage = db::list_where(&c, "product_materials", "productId", &latte).unwrap();
        assert_eq!(usage.len(), 1, "milk usage removed");
    }

    #[test]
    fn removing_material_or_product_drops_its_usage() {
        let c = db::open_in_memory().unwrap();
        let mid = db::seed_id(1, 19);
        op_remove_material(&c, &mid).unwrap();
        assert!(db::list_where(&c, "product_materials", "materialId", &mid).unwrap().is_empty());
        sell(&c, &db::seed_product_id(19), "Coke (can)", 1, 40);

        let pid = db::seed_product_id(20);
        crate::commands::op_remove_product(&c, &pid).unwrap();
        assert!(db::get(&c, "products", &pid).unwrap().is_none());
        assert!(db::list_where(&c, "product_materials", "productId", &pid).unwrap().is_empty());
    }

    #[test]
    fn custom_item_on_a_tab_is_an_other_line_and_touches_no_stock() {
        use crate::commands::{op_add_custom_item, op_preview_checkout, op_time_in, TimeInInput};
        let c = db::open_in_memory().unwrap();
        let student = db::put(&c, "students", &serde_json::json!({ "name": "Maria", "isMember": 0, "createdAt": NOW })).unwrap();
        let visit = op_time_in(&c, NOW, TimeInInput {
            customer_id: Some(s(&student, "id")), customer_name: "Maria".into(), member_card_no: None, is_member: None,
            plan_sub_id: None, notes: None, allow_outside_hours: Some(true),
        }).unwrap();
        let vid = s(&visit, "id");
        assert!(op_add_custom_item(&c, &vid, "", 0).is_err());
        op_add_custom_item(&c, &vid, " ", 15).unwrap();
        let preview = op_preview_checkout(&c, NOW, &vid).unwrap();
        let other = preview["lines"].as_array().unwrap().iter().find(|l| l["type"] == "other").unwrap().clone();
        assert_eq!((other["item"].as_str(), other["amount"].as_i64()), (Some("Other item"), Some(15)));
        assert!(other.get("productId").is_none());
        let before = db::list(&c, "stock_moves").unwrap().len();
        let lines: Vec<SaleLine> = serde_json::from_value(preview["lines"].clone()).unwrap();
        deduct_for_sale(&c, NOW, "sale-1", &lines, "Ana").unwrap();
        assert_eq!(db::list(&c, "stock_moves").unwrap().len(), before);
    }

    #[test]
    fn deleting_a_receipt_puts_its_stock_back_and_leaves_the_ledger() {
        use crate::commands::{op_delete_sale, op_get_ledger};
        let c = db::open_in_memory().unwrap();
        let stock = |c: &Connection| by_name(&op_list_inventory(c).unwrap(), "Pancit Canton pack")["stock"].as_i64().unwrap();
        let before = stock(&c);
        sell(&c, &db::seed_product_id(18), "Pancit Canton", 3, 25);
        assert_eq!(stock(&c), before - 3);
        let sale_id = s(&db::list(&c, "sales").unwrap()[0], "id");

        op_delete_sale(&c, &sale_id).unwrap();
        assert_eq!(stock(&c), before);
        let ledger = op_get_ledger(&c, NOW, Some("2026-11".into())).unwrap();
        assert_eq!((ledger["grossSales"].as_i64(), ledger["sales"].as_array().unwrap().len()), (Some(0), 0));
        assert!(db::list(&c, "sale_lines").unwrap().is_empty() && db::list(&c, "payments").unwrap().is_empty());
        assert!(op_delete_sale(&c, &sale_id).is_err(), "already deleted");
    }

    #[test]
    fn bad_inputs_are_rejected() {
        let c = db::open_in_memory().unwrap();
        assert!(op_save_material(&c, MaterialInput { id: None, name: " ".into(), unit: None, low_at: None }).is_err());
        let mid = db::seed_id(1, 18);
        assert!(op_restock(&c, NOW, RestockInput {
            material_id: mid, qty: 0, cost: None, method: None, note: None, staff_name: "Ana".into(),
        }).is_err());
    }
}
