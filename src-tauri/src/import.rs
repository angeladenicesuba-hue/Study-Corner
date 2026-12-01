//! One-time import of the old browser `localStorage` data (`sc_pos_state_v1`) into SQLite.
//!
//! The old outbox (`sc_pos_outbox_v1`) is never replayed: the old app applied every change to its
//! local state before queueing it for the LAN server, so each pending mutation is already
//! reflected in the state. They are counted and reported as skipped.

use crate::db::{self, Result};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;

#[derive(Serialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub already_done: bool,
    pub students: usize,
    pub plan_subs: usize,
    pub visits: usize,
    pub visit_items: usize,
    pub sales: usize,
    pub sale_lines: usize,
    pub payments: usize,
    pub expenses: usize,
    pub shifts: usize,
    pub products: usize,
    pub skipped_outbox: usize,
}

type IdMap = HashMap<i64, String>;

fn items<'a>(state: &'a Value, key: &str) -> &'a [Value] {
    state[key].as_array().map(Vec::as_slice).unwrap_or(&[])
}

fn remap(map: &IdMap, old: &Value) -> Option<String> {
    map.get(&old.as_i64()?).cloned()
}

/// Record timestamp as ISO text; plain dates get midnight UTC; falls back to `fallback`.
fn stamp(candidates: &[&Value], fallback: &str) -> String {
    for v in candidates {
        match v.as_str() {
            Some(s) if s.len() == 10 => return format!("{s}T00:00:00.000Z"),
            Some(s) if !s.is_empty() => return s.to_string(),
            _ => {}
        }
    }
    fallback.to_string()
}

/// `source` is the old record (plus its parent and position for child rows): every device that
/// imports the same old data derives the same id, so the sheet doesn't get one copy per device.
fn put_new(conn: &Connection, tbl: &str, mut row: Value, ts: &str, source: &str) -> Result<String> {
    if row.get("id").is_none() {
        row["id"] = json!(db::stable_id(&format!("legacy:{tbl}:{source}")));
    }
    let stored = db::put_at(conn, tbl, &row, Some(ts))?;
    Ok(stored["id"].as_str().unwrap_or_default().to_string())
}

/// Returns `already_done: true` and changes nothing when an import has run before.
pub fn import_local_storage(conn: &Connection, state_json: &str, outbox_json: Option<&str>) -> Result<ImportResult> {
    if db::get_meta(conn, "import_done")?.is_some() {
        return Ok(ImportResult { already_done: true, ..Default::default() });
    }
    let state: Value = serde_json::from_str(state_json)?;
    if !state.is_object() {
        return Err("localStorage state is not a JSON object".into());
    }
    let skipped_outbox = outbox_json
        .and_then(|j| serde_json::from_str::<Value>(j).ok())
        .and_then(|v| v.as_array().map(Vec::len))
        .unwrap_or(0);

    db::atomic(conn, || {
        let now = db::now(conn)?;
        let mut res = ImportResult { skipped_outbox, ..Default::default() };

        import_settings(conn, &state["settings"])?;

        let mut products = IdMap::new();
        let existing = db::list(conn, "products")?;
        for p in items(&state, "products") {
            let same = |e: &&Value| e["name"] == p["name"] && e["category"] == p["category"];
            let mut row = json!({
                "name": &p["name"], "category": &p["category"], "price": &p["price"], "active": &p["active"]
            });
            let id = match existing.iter().find(same) {
                Some(e) => {
                    row["id"] = e["id"].clone();
                    if e["price"] == p["price"] && e["active"] == p["active"] {
                        e["id"].as_str().unwrap_or_default().to_string()
                    } else {
                        res.products += 1;
                        put_new(conn, "products", row, &now, &p.to_string())?
                    }
                }
                None => {
                    res.products += 1;
                    put_new(conn, "products", row, &now, &p.to_string())?
                }
            };
            if let Some(old) = p["id"].as_i64() {
                products.insert(old, id);
            }
        }

        let mut students = IdMap::new();
        for c in items(&state, "customers") {
            let row = json!({
                "name": &c["name"], "memberCardNo": &c["memberCardNo"], "isMember": &c["isMember"],
                "phone": &c["phone"], "createdAt": &c["createdAt"]
            });
            let id = put_new(conn, "students", row, &stamp(&[&c["createdAt"]], &now), &c.to_string())?;
            if let Some(old) = c["id"].as_i64() {
                students.insert(old, id);
            }
            res.students += 1;
        }

        let mut plans = IdMap::new();
        for p in items(&state, "planSubs") {
            let row = json!({
                "customerId": remap(&students, &p["customerId"]).unwrap_or_default(),
                "customerName": &p["customerName"], "planType": &p["planType"],
                "startDate": &p["startDate"], "endDate": &p["endDate"], "price": &p["price"],
                "isMember": &p["isMember"], "active": &p["active"]
            });
            let id = put_new(conn, "plan_subs", row, &stamp(&[&p["startDate"]], &now), &p.to_string())?;
            if let Some(old) = p["id"].as_i64() {
                plans.insert(old, id);
            }
            res.plan_subs += 1;
        }

        for v in items(&state, "visits") {
            let row = json!({
                "customerId": remap(&students, &v["customerId"]), "customerName": &v["customerName"],
                "memberCardNo": &v["memberCardNo"], "isMember": &v["isMember"],
                "planSubId": remap(&plans, &v["planSubId"]), "timeIn": &v["timeIn"],
                "timeOut": &v["timeOut"], "status": &v["status"], "notes": &v["notes"]
            });
            let visit_ts = stamp(&[&v["timeOut"], &v["timeIn"]], &now);
            let visit_id = put_new(conn, "visits", row, &visit_ts, &v.to_string())?;
            res.visits += 1;
            for (i, f) in items(v, "foodItems").iter().enumerate() {
                let row = json!({
                    "visitId": &visit_id, "productId": remap(&products, &f["productId"]).unwrap_or_default(),
                    "itemName": &f["itemName"], "qty": &f["qty"], "unitPrice": &f["unitPrice"], "amount": &f["amount"]
                });
                put_new(conn, "visit_items", row, &visit_ts, &format!("{visit_id}:{i}:{f}"))?;
                res.visit_items += 1;
            }
        }

        for s in items(&state, "sales") {
            let ts = stamp(&[&s["createdAt"]], &now);
            let row = json!({
                "receiptNo": &s["receiptNo"], "createdAt": &s["createdAt"], "staffName": &s["staffName"],
                "customerName": &s["customerName"], "isMember": &s["isMember"],
                "minutesStayed": &s["minutesStayed"], "subtotal": &s["subtotal"], "discount": &s["discount"],
                "total": &s["total"], "status": &s["status"]
            });
            let sale_id = put_new(conn, "sales", row, &ts, &s.to_string())?;
            res.sales += 1;
            for (i, l) in items(s, "lines").iter().enumerate() {
                let row = json!({
                    "saleId": &sale_id, "type": &l["type"], "item": &l["item"], "qty": &l["qty"],
                    "unitPrice": &l["unitPrice"], "amount": &l["amount"]
                });
                put_new(conn, "sale_lines", row, &ts, &format!("{sale_id}:{i}:{l}"))?;
                res.sale_lines += 1;
            }
            for (i, p) in items(s, "payments").iter().enumerate() {
                let row = json!({
                    "saleId": &sale_id, "method": &p["method"], "amount": &p["amount"],
                    "tendered": &p["tendered"], "refNo": &p["refNo"]
                });
                put_new(conn, "payments", row, &ts, &format!("{sale_id}:{i}:{p}"))?;
                res.payments += 1;
            }
        }

        for e in items(&state, "expenses") {
            let row = json!({
                "createdAt": &e["createdAt"], "category": &e["category"], "amount": &e["amount"],
                "method": &e["method"], "note": &e["note"], "staffName": &e["staffName"]
            });
            put_new(conn, "expenses", row, &stamp(&[&e["createdAt"]], &now), &e.to_string())?;
            res.expenses += 1;
        }

        for s in items(&state, "shifts") {
            let row = json!({
                "openedAt": &s["openedAt"], "closedAt": &s["closedAt"], "openedBy": &s["openedBy"],
                "closedBy": &s["closedBy"], "openingCash": &s["openingCash"], "countedCash": &s["countedCash"],
                "expectedCash": &s["expectedCash"], "notes": &s["notes"]
            });
            put_new(conn, "shifts", row, &stamp(&[&s["closedAt"], &s["openedAt"]], &now), &s.to_string())?;
            res.shifts += 1;
        }

        db::set_meta(conn, "import_done", &now)?;
        Ok(res)
    })
}

fn import_settings(conn: &Connection, old: &Value) -> Result<()> {
    let Some(old) = old.as_object() else { return Ok(()) };
    let Value::Object(mut merged) = serde_json::to_value(db::get_app_settings(conn)?)? else {
        return Ok(());
    };
    let known: Map<String, Value> = merged.clone();
    for (k, v) in old {
        if known.contains_key(k) && !v.is_null() {
            merged.insert(k.clone(), v.clone());
        }
    }
    db::save_app_settings(conn, &serde_json::from_value(Value::Object(merged))?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{list, list_where, pending_outbox, seed_product_id};

    fn old_state() -> Value {
        json!({
            "version": 1, "lastUpdatedAt": "2026-03-02T10:00:00.000Z", "lastServerSyncAt": null,
            "settings": { "shopName": "Study Corner QC", "openHour": 9, "membershipCardPrice": 150, "noise": 1 },
            "products": [
                {"id": 1, "name": "Americano", "category": "iced_coffee", "price": 65, "active": 1},
                {"id": 3, "name": "Vietnamese", "category": "iced_coffee", "price": 95, "active": 1},
                {"id": 16, "name": "Brownie", "category": "other", "price": 50, "active": 1}
            ],
            "customers": [
                {"id": 1, "name": "Ana Reyes", "memberCardNo": "M-001", "isMember": 1, "phone": "09171234567", "createdAt": "2026-02-01T08:00:00.000Z"},
                {"id": 2, "name": "Ben Cruz", "memberCardNo": null, "isMember": 0, "phone": null, "createdAt": "2026-02-02T08:00:00.000Z"}
            ],
            "planSubs": [
                {"id": 1, "customerId": 1, "customerName": "Ana Reyes", "planType": "weekly",
                 "startDate": "2026-03-01", "endDate": "2026-03-08", "price": 800, "isMember": 1, "active": 1}
            ],
            "visits": [
                {"id": 1, "customerId": 2, "customerName": "Ben Cruz", "memberCardNo": null, "isMember": 0, "planSubId": null,
                 "timeIn": "2026-03-02T09:00:00.000Z", "timeOut": "2026-03-02T11:00:00.000Z", "status": "checked_out", "notes": null, "foodItems": []},
                {"id": 2, "customerId": 1, "customerName": "Ana Reyes", "memberCardNo": "M-001", "isMember": 1, "planSubId": 1,
                 "timeIn": "2026-03-02T09:30:00.000Z", "timeOut": null, "status": "active", "notes": "window seat",
                 "foodItems": [
                    {"id": 1, "visitId": 2, "productId": 3, "itemName": "Vietnamese", "qty": 2, "unitPrice": 95, "amount": 190},
                    {"id": 2, "visitId": 2, "productId": 16, "itemName": "Brownie", "qty": 1, "unitPrice": 50, "amount": 50}
                 ]}
            ],
            "sales": [
                {"id": 1, "receiptNo": "SC-20260302-00001", "createdAt": "2026-03-02T11:00:00.000Z", "staffName": "Front Desk",
                 "customerName": "Ben Cruz", "isMember": 0, "minutesStayed": 120, "subtotal": 80, "discount": 0, "total": 80, "status": "paid",
                 "lines": [
                    {"type": "time", "item": "Study Time - 1-2 hours", "qty": 1, "unitPrice": 60, "amount": 60},
                    {"type": "food", "item": "Americano", "qty": 1, "unitPrice": 20, "amount": 20}
                 ],
                 "payments": [
                    {"method": "cash", "amount": 50, "tendered": 100},
                    {"method": "qrph", "amount": 30, "refNo": "QR123"}
                 ]}
            ],
            "expenses": [
                {"id": 1, "createdAt": "2026-03-02T12:00:00.000Z", "category": "supplies", "amount": 120, "method": "cash", "note": "cups", "staffName": "Front Desk"}
            ],
            "shifts": [
                {"id": 1, "openedAt": "2026-03-02T08:00:00.000Z", "closedAt": null, "openedBy": "Front Desk", "closedBy": null,
                 "openingCash": 500, "countedCash": null, "expectedCash": null, "notes": null}
            ],
            "lanIps": [], "port": 8787, "dataDir": "x"
        })
    }

    fn old_outbox() -> String {
        json!([
            {"id": "mut_1", "createdAt": "t", "endpoint": "/api/visits/time-in", "method": "POST", "body": {}},
            {"id": "mut_2", "createdAt": "t", "endpoint": "/api/expenses", "method": "POST", "body": {}}
        ])
        .to_string()
    }

    #[test]
    fn imports_with_foreign_keys_remapped() {
        let c = db::open_in_memory().unwrap();
        let res = import_local_storage(&c, &old_state().to_string(), Some(&old_outbox())).unwrap();
        assert_eq!(
            res,
            ImportResult {
                already_done: false, students: 2, plan_subs: 1, visits: 2, visit_items: 2, sales: 1,
                sale_lines: 2, payments: 2, expenses: 1, shifts: 1, products: 2, skipped_outbox: 2,
            }
        );

        let students = list(&c, "students").unwrap();
        let ana = students.iter().find(|s| s["name"] == "Ana Reyes").unwrap();
        let ben = students.iter().find(|s| s["name"] == "Ben Cruz").unwrap();
        assert_eq!(ana["id"].as_str().unwrap().len(), 36);
        assert_eq!(ana["createdAt"], "2026-02-01T08:00:00.000Z");
        assert_eq!(ana["updatedAt"], "2026-02-01T08:00:00.000Z");

        let plan = &list(&c, "plan_subs").unwrap()[0];
        assert_eq!(plan["customerId"], ana["id"]);
        assert_eq!(plan["startDate"], "2026-03-01");

        let visits = list(&c, "visits").unwrap();
        let done = visits.iter().find(|v| v["status"] == "checked_out").unwrap();
        let active = visits.iter().find(|v| v["status"] == "active").unwrap();
        assert_eq!(done["customerId"], ben["id"]);
        assert_eq!(active["customerId"], ana["id"]);
        assert_eq!(active["planSubId"], plan["id"]);
        assert_eq!(done["planSubId"], Value::Null);

        let food = list_where(&c, "visit_items", "visitId", active["id"].as_str().unwrap()).unwrap();
        assert_eq!(food.len(), 2);
        let viet = food.iter().find(|f| f["itemName"] == "Vietnamese").unwrap();
        assert_eq!(viet["productId"], seed_product_id(3), "matched to the seeded product, not duplicated");
        let brownie_id = food.iter().find(|f| f["itemName"] == "Brownie").unwrap()["productId"].clone();
        let brownie = db::get(&c, "products", brownie_id.as_str().unwrap()).unwrap().unwrap();
        assert_eq!(brownie["name"], "Brownie");

        let products = list(&c, "products").unwrap();
        assert_eq!(products.len(), 23);
        assert_eq!(db::get(&c, "products", &seed_product_id(1)).unwrap().unwrap()["price"], 65);

        let sale = &list(&c, "sales").unwrap()[0];
        assert_eq!(sale["receiptNo"], "SC-20260302-00001");
        let sid = sale["id"].as_str().unwrap();
        assert_eq!(list_where(&c, "sale_lines", "saleId", sid).unwrap().len(), 2);
        let pays = list_where(&c, "payments", "saleId", sid).unwrap();
        assert_eq!(pays.len(), 2);
        assert_eq!(pays.iter().find(|p| p["method"] == "qrph").unwrap()["refNo"], "QR123");

        assert_eq!(list(&c, "expenses").unwrap()[0]["amount"], 120);
        assert_eq!(list(&c, "shifts").unwrap()[0]["openingCash"], 500);

        let s = db::get_app_settings(&c).unwrap();
        assert_eq!((s.shop_name.as_str(), s.open_hour, s.membership_card_price), ("Study Corner QC", 9, 150));
        assert_eq!(s.close_hour, 21);

        assert!(!pending_outbox(&c, 1000).unwrap().is_empty(), "imported rows are queued for the sheet");
        assert!(db::get_meta(&c, "import_done").unwrap().is_some());
    }

    #[test]
    fn two_devices_importing_the_same_old_data_get_the_same_ids() {
        let ids = |tbl: &str| {
            let c = db::open_in_memory().unwrap();
            import_local_storage(&c, &old_state().to_string(), None).unwrap();
            let mut ids: Vec<String> = list(&c, tbl).unwrap().iter().map(|r| r["id"].as_str().unwrap().to_string()).collect();
            ids.sort();
            ids
        };
        for tbl in ["students", "plan_subs", "visits", "visit_items", "sales", "sale_lines", "payments", "expenses", "shifts", "products"] {
            assert_eq!(ids(tbl), ids(tbl), "{tbl}");
        }
    }

    #[test]
    fn second_run_imports_nothing() {
        let c = db::open_in_memory().unwrap();
        import_local_storage(&c, &old_state().to_string(), None).unwrap();
        let count = |c: &Connection| {
            ["students", "visits", "sales", "products", "expenses"]
                .iter()
                .map(|t| list(c, t).unwrap().len())
                .collect::<Vec<_>>()
        };
        let (before, queued) = (count(&c), pending_outbox(&c, 1000).unwrap().len());
        let again = import_local_storage(&c, &old_state().to_string(), Some(&old_outbox())).unwrap();
        assert_eq!(again, ImportResult { already_done: true, ..Default::default() });
        assert_eq!(count(&c), before);
        assert_eq!(pending_outbox(&c, 1000).unwrap().len(), queued);
    }

    #[test]
    fn bad_json_imports_nothing_and_can_retry() {
        let c = db::open_in_memory().unwrap();
        assert!(import_local_storage(&c, "not json", None).is_err());
        assert!(db::get_meta(&c, "import_done").unwrap().is_none());
        assert_eq!(import_local_storage(&c, &old_state().to_string(), None).unwrap().students, 2);
    }
}
