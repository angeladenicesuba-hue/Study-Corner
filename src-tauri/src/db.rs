use crate::model::{AppSettings, PlanRate, RateTier};
use crate::room::RoomRates;
use rusqlite::types::ValueRef;
use rusqlite::{params_from_iter, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::path::Path;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

/// `updated_at` of seeded defaults: any real edit, on any device, wins a merge.
pub const SEED_STAMP: &str = "1970-01-01T00:00:00.000Z";

struct Table {
    name: &'static str,
    cols: &'static [(&'static str, &'static str)],
}

const T: &str = "TEXT";
const I: &str = "INTEGER";

// Every table also has: id TEXT PRIMARY KEY, updated_at, device_id, deleted.
// No FOREIGN KEY constraints on purpose: pulled rows arrive in any order.
const TABLES: &[Table] = &[
    Table { name: "students", cols: &[
        ("student_no", T), ("name", T), ("phone", T), ("email", T), ("school", T),
        ("suggestions", T), ("member_card_no", T), ("is_member", I), ("form_row", I), ("created_at", T),
    ]},
    Table { name: "plan_subs", cols: &[
        ("customer_id", T), ("customer_name", T), ("plan_type", T), ("start_date", T),
        ("end_date", T), ("price", I), ("is_member", I), ("active", I),
    ]},
    Table { name: "visits", cols: &[
        ("customer_id", T), ("customer_name", T), ("member_card_no", T), ("is_member", I),
        ("plan_sub_id", T), ("time_in", T), ("time_out", T), ("status", T), ("notes", T),
    ]},
    Table { name: "visit_items", cols: &[
        ("visit_id", T), ("product_id", T), ("item_name", T), ("qty", I), ("unit_price", I), ("amount", I),
    ]},
    Table { name: "sales", cols: &[
        ("receipt_no", T), ("created_at", T), ("staff_name", T), ("customer_name", T), ("is_member", I),
        ("minutes_stayed", I), ("subtotal", I), ("discount", I), ("total", I), ("status", T),
    ]},
    Table { name: "sale_lines", cols: &[
        ("sale_id", T), ("type", T), ("item", T), ("qty", I), ("unit_price", I), ("amount", I), ("product_id", T),
    ]},
    Table { name: "payments", cols: &[
        ("sale_id", T), ("method", T), ("amount", I), ("tendered", I), ("ref_no", T),
    ]},
    Table { name: "expenses", cols: &[
        ("created_at", T), ("category", T), ("amount", I), ("method", T), ("note", T), ("staff_name", T),
    ]},
    Table { name: "shifts", cols: &[
        ("opened_at", T), ("closed_at", T), ("opened_by", T), ("closed_by", T), ("opening_cash", I),
        ("counted_cash", I), ("expected_cash", I), ("notes", T),
    ]},
    Table { name: "products", cols: &[("name", T), ("category", T), ("price", I), ("active", I), ("image_url", T)] },
    Table { name: "materials", cols: &[("name", T), ("unit", T), ("low_at", I)] },
    Table { name: "product_materials", cols: &[("product_id", T), ("material_id", T), ("qty", I)] },
    // Append-only: stock = SUM(delta), so offline devices never overwrite each other's counts.
    Table { name: "stock_moves", cols: &[
        ("material_id", T), ("delta", I), ("reason", T), ("ref_id", T), ("note", T), ("created_at", T), ("staff_name", T),
    ]},
    Table { name: "room_bookings", cols: &[
        ("customer_name", T), ("contact", T), ("pax", I), ("start_at", T), ("end_at", T), ("status", T),
        ("total", I), ("downpayment", I), ("paid", I), ("notes", T), ("created_at", T), ("extension_hours", I),
    ]},
    Table { name: "room_charges", cols: &[("booking_id", T), ("label", T), ("amount", I)] },
    // id is the setting key
    Table { name: "settings", cols: &[("value", T)] },
];

const INDEXES: &[(&str, &str)] = &[
    ("visits", "status"),
    ("visit_items", "visit_id"),
    ("sale_lines", "sale_id"),
    ("payments", "sale_id"),
    ("plan_subs", "customer_id"),
    ("room_bookings", "start_at"),
    ("room_charges", "booking_id"),
    ("product_materials", "product_id"),
    ("stock_moves", "material_id"),
];

fn table(name: &str) -> Result<&'static Table> {
    TABLES
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("unknown table: {name}").into())
}

fn camel(snake: &str) -> String {
    let mut out = String::new();
    let mut up = false;
    for c in snake.chars() {
        if c == '_' {
            up = true;
        } else if up {
            out.extend(c.to_uppercase());
            up = false;
        } else {
            out.push(c);
        }
    }
    out
}

fn select_list(t: &Table) -> String {
    let mut cols = vec!["id", "updated_at", "device_id", "deleted"];
    cols.extend(t.cols.iter().map(|c| c.0));
    cols.iter().map(|c| format!("\"{c}\"")).collect::<Vec<_>>().join(", ")
}

fn row_to_json(t: &Table, row: &rusqlite::Row) -> rusqlite::Result<Value> {
    let mut m = Map::new();
    let names = ["id", "updatedAt", "deviceId", "deleted"]
        .map(String::from)
        .into_iter()
        .chain(t.cols.iter().map(|c| camel(c.0)));
    for (i, key) in names.enumerate() {
        let v = match row.get_ref(i)? {
            ValueRef::Null | ValueRef::Blob(_) => Value::Null,
            ValueRef::Integer(n) if key == "deleted" => Value::Bool(n != 0),
            ValueRef::Integer(n) => n.into(),
            ValueRef::Real(f) => f.into(),
            ValueRef::Text(s) => Value::String(String::from_utf8_lossy(s).into_owned()),
        };
        m.insert(key, v);
    }
    Ok(Value::Object(m))
}

fn json_to_sql(v: Option<&Value>) -> Result<rusqlite::types::Value> {
    use rusqlite::types::Value as S;
    Ok(match v {
        None | Some(Value::Null) => S::Null,
        Some(Value::Bool(b)) => S::Integer(*b as i64),
        Some(Value::Number(n)) => match n.as_i64() {
            Some(i) => S::Integer(i),
            None => S::Real(n.as_f64().ok_or("number out of range")?),
        },
        Some(Value::String(s)) => S::Text(s.clone()),
        Some(other) => return Err(format!("unsupported value: {other}").into()),
    })
}

pub fn open(path: &Path) -> Result<Connection> {
    init(Connection::open(path)?)
}

pub fn open_in_memory() -> Result<Connection> {
    init(Connection::open_in_memory()?)
}

fn init(conn: Connection) -> Result<Connection> {
    conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
    migrate(&conn)?;
    Ok(conn)
}

/// Runs `f` in a savepoint: all its writes commit together or not at all. Nests freely.
pub fn atomic<T>(conn: &Connection, f: impl FnOnce() -> Result<T>) -> Result<T> {
    conn.execute_batch("SAVEPOINT atomic")?;
    match f() {
        Ok(v) => {
            conn.execute_batch("RELEASE atomic")?;
            Ok(v)
        }
        Err(e) => {
            conn.execute_batch("ROLLBACK TO atomic; RELEASE atomic")?;
            Err(e)
        }
    }
}

pub(crate) fn migrate(conn: &Connection) -> Result<()> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version < 1 {
        atomic(conn, || {
            create_schema(conn)?;
            set_meta(conn, "device_id", &uuid::Uuid::new_v4().to_string())?;
            seed(conn)?;
            conn.execute_batch("PRAGMA user_version = 1")?;
            Ok(())
        })?;
    }
    if version < 2 {
        conn.execute_batch(
            "CREATE TABLE possible_duplicates (
                 id TEXT PRIMARY KEY, source TEXT NOT NULL, fields TEXT NOT NULL,
                 candidates TEXT NOT NULL, form_row INTEGER, created_at TEXT NOT NULL
             );
             PRAGMA user_version = 2;",
        )?;
    }
    if version < 3 {
        atomic(conn, || {
            create_tables(conn)?;
            conn.execute_batch("PRAGMA user_version = 3")?;
            Ok(())
        })?;
    }
    if version < 4 {
        atomic(conn, || {
            add_column(conn, "products", "image_url", T)?;
            add_column(conn, "sale_lines", "product_id", T)?;
            create_tables(conn)?;
            seed_menu_v4(conn)?;
            conn.execute_batch("PRAGMA user_version = 4")?;
            Ok(())
        })?;
    }
    if version < 5 {
        // Form responses this device has imported, by row and content: a row number alone is
        // reused when staff delete a response in the Sheet.
        conn.execute_batch("CREATE TABLE form_imports (key TEXT PRIMARY KEY); PRAGMA user_version = 5;")?;
    }
    Ok(())
}

fn add_column(conn: &Connection, tbl: &str, col: &str, ty: &str) -> Result<()> {
    let exists: bool = conn.query_row(
        &format!("SELECT COUNT(*) > 0 FROM pragma_table_info('{tbl}') WHERE name = ?1"),
        [col],
        |r| r.get(0),
    )?;
    if !exists {
        conn.execute_batch(&format!("ALTER TABLE {tbl} ADD COLUMN \"{col}\" {ty}"))?;
    }
    Ok(())
}

const MENU_V4_PRODUCTS: &[(usize, &str, &str, i64)] = &[
    (16, "Ice Coffee Caramel Macchiato (12oz)", "iced_coffee", 95),
    (17, "Ice Coffee Dark Mocha (12oz)", "iced_coffee", 95),
];

/// Sample retail shelf (removable): product seed n, material seed n, starting stock.
const SAMPLE_RETAIL: &[(usize, &str, i64, &str)] = &[
    (18, "Pancit Canton", 25, "Pancit Canton pack"),
    (19, "Coke (can)", 40, "Coke can"),
    (20, "Sprite (can)", 40, "Sprite can"),
    (21, "Royal (can)", 40, "Royal can"),
    (22, "Bottled Water", 20, "Bottled water"),
];
pub const SAMPLE_STOCK: i64 = 24;
const SAMPLE_LOW_AT: i64 = 6;

/// Stable seed ids per kind so every device seeds the same rows.
pub fn seed_id(kind: u8, n: usize) -> String {
    format!("00000000-0000-4000-80{kind:02}-{n:012}")
}

fn seed_menu_v4(conn: &Connection) -> Result<()> {
    let device = device_id(conn)?;
    let seed = |tbl: &str, id: &str, row: Value| write_row(conn, table(tbl)?, &row, id, SEED_STAMP, &device, false);
    for &(n, name, category, price) in MENU_V4_PRODUCTS {
        let id = seed_product_id(n);
        seed("products", &id, serde_json::json!({ "name": name, "category": category, "price": price, "active": 1 }))?;
    }
    for &(n, name, price, material) in SAMPLE_RETAIL {
        let pid = seed_product_id(n);
        let (mid, uid, sid) = (seed_id(1, n), seed_id(2, n), seed_id(3, n));
        seed("products", &pid, serde_json::json!({ "name": name, "category": "retail", "price": price, "active": 1 }))?;
        seed("materials", &mid, serde_json::json!({ "name": material, "unit": "pcs", "lowAt": SAMPLE_LOW_AT }))?;
        seed("product_materials", &uid, serde_json::json!({ "productId": pid, "materialId": mid, "qty": 1 }))?;
        seed("stock_moves", &sid, serde_json::json!({
            "materialId": mid, "delta": SAMPLE_STOCK, "reason": "count", "note": "Sample starting stock",
            "createdAt": SEED_STAMP, "staffName": "",
        }))?;
    }
    // Menu board: Lunch & Dinner and Milo Godzilla marked not available. Only untouched seeds change.
    conn.execute(
        "UPDATE products SET active = 0 WHERE updated_at = ?1 AND (category = 'lunch_dinner' OR id = ?2)",
        rusqlite::params![SEED_STAMP, seed_product_id(12)],
    )?;
    Ok(())
}

fn create_schema(conn: &Connection) -> Result<()> {
    let sql = String::from(
        "CREATE TABLE outbox (tbl TEXT NOT NULL, id TEXT NOT NULL, queued_at TEXT NOT NULL, PRIMARY KEY (tbl, id));
         CREATE TABLE sync_base (tbl TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (tbl, id));
         CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
    );
    conn.execute_batch(&sql)?;
    create_tables(conn)
}

/// Safe to run again: existing databases get tables added by later migrations.
fn create_tables(conn: &Connection) -> Result<()> {
    let mut sql = String::new();
    for t in TABLES {
        let cols: String = t.cols.iter().map(|(n, ty)| format!(", \"{n}\" {ty}")).collect();
        sql += &format!(
            "CREATE TABLE IF NOT EXISTS {} (id TEXT PRIMARY KEY, updated_at TEXT NOT NULL, device_id TEXT NOT NULL, \
             deleted INTEGER NOT NULL DEFAULT 0{cols});",
            t.name
        );
    }
    for (tbl, col) in INDEXES {
        sql += &format!("CREATE INDEX IF NOT EXISTS idx_{tbl}_{col} ON {tbl} ({col});");
    }
    conn.execute_batch(&sql)?;
    Ok(())
}

pub fn default_app_settings() -> AppSettings {
    let tier = |max_hours, label: &str, non_member, member| RateTier {
        max_hours,
        label: label.into(),
        non_member,
        member,
    };
    let plan = |t: &str, label: &str, days, non_member, member| PlanRate {
        plan_type: t.into(),
        label: label.into(),
        days,
        non_member,
        member,
    };
    AppSettings {
        shop_name: "Study Corner".into(),
        branch_name: "Sta. Mesa / San Marcelino".into(),
        address: "1943 Rd 5 Sta. Mesa / San Marcelino Ermita, Manila".into(),
        open_hour: 8,
        close_hour: 21,
        weekly_hours: crate::billing::default_weekly_hours(),
        short_stay_rules: crate::billing::default_short_stay_rules(),
        membership_card_price: 100,
        qr_ph_image_url: String::new(),
        backup_folder: String::new(),
        tiers: vec![
            tier(2, "1-2 hours", 80, 70),
            tier(5, "3-5 hours", 130, 120),
            tier(10, "6-10 hours", 190, 180),
            tier(13, "11-13 hours", 230, 210),
        ],
        plans: vec![
            plan("weekly", "Weekly (7 Days)", 7, 1000, 800),
            plan("semi_month", "Semi-Month (15 Days)", 15, 1700, 1500),
            plan("monthly", "Monthly (30 Days)", 30, 2500, 2200),
        ],
        room_rates: RoomRates::default(),
    }
}

const DEFAULT_PRODUCTS: &[(&str, &str, i64)] = &[
    ("Americano", "iced_coffee", 60),
    ("Iced Latte", "iced_coffee", 80),
    ("Vietnamese", "iced_coffee", 95),
    ("Spanish Latte", "iced_coffee", 95),
    ("Salted Caramel", "iced_coffee", 95),
    ("Butterscotch", "iced_coffee", 95),
    ("White Mocha", "iced_coffee", 95),
    ("Lemon Sprite-Tea", "non_coffee", 70),
    ("Milo Dinosaur", "non_coffee", 85),
    ("Strawberry Milk", "non_coffee", 90),
    ("Matcha Latte", "non_coffee", 95),
    ("Milo Godzilla", "non_coffee", 95),
    ("Beef Bulgogi", "lunch_dinner", 169),
    ("Chicken Pastil w/ Egg", "lunch_dinner", 80),
    ("Chicken Bulgogi", "lunch_dinner", 169),
];

/// Same id on every device, so two fresh installs do not seed duplicate products.
/// Same key, same id on every device, so two devices importing one record make one row.
pub fn stable_id(key: &str) -> String {
    use sha2::Digest;
    let digest = sha2::Sha256::digest(key.as_bytes());
    uuid::Builder::from_random_bytes(digest[..16].try_into().expect("sha256 is 32 bytes")).into_uuid().to_string()
}

pub fn seed_product_id(n: usize) -> String {
    format!("00000000-0000-4000-8000-{n:012}")
}

fn seed(conn: &Connection) -> Result<()> {
    let device = device_id(conn)?;
    for (i, (name, category, price)) in DEFAULT_PRODUCTS.iter().enumerate() {
        let row = serde_json::json!({
            "id": seed_product_id(i + 1), "name": name, "category": category, "price": price, "active": 1
        });
        write_row(conn, table("products")?, &row, &seed_product_id(i + 1), SEED_STAMP, &device, false)?;
    }
    for (key, value) in settings_to_kv(&default_app_settings())? {
        let row = serde_json::json!({ "id": key, "value": value });
        write_row(conn, table("settings")?, &row, &key, SEED_STAMP, &device, false)?;
    }
    Ok(())
}

pub fn now(conn: &Connection) -> Result<String> {
    Ok(conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |r| r.get(0))?)
}

pub fn get_meta(conn: &Connection, key: &str) -> Result<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0))
        .optional()?)
}

pub fn set_meta(conn: &Connection, key: &str, value: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [key, value],
    )?;
    Ok(())
}

pub fn device_id(conn: &Connection) -> Result<String> {
    get_meta(conn, "device_id")?.ok_or_else(|| "device_id missing".into())
}

fn write_row(
    conn: &Connection,
    t: &Table,
    row: &Value,
    id: &str,
    updated_at: &str,
    device_id: &str,
    deleted: bool,
) -> Result<()> {
    let col_names: Vec<String> = t.cols.iter().map(|c| format!("\"{}\"", c.0)).collect();
    let marks = (0..t.cols.len() + 4).map(|i| format!("?{}", i + 1)).collect::<Vec<_>>().join(", ");
    let updates: String = ["updated_at", "device_id", "deleted"]
        .iter()
        .map(|c| c.to_string())
        .chain(t.cols.iter().map(|c| format!("\"{}\"", c.0)))
        .map(|c| format!("{c} = excluded.{c}"))
        .collect::<Vec<_>>()
        .join(", ");
    let sql = format!(
        "INSERT INTO {} (id, updated_at, device_id, deleted{}{}) VALUES ({marks}) ON CONFLICT(id) DO UPDATE SET {updates}",
        t.name,
        if col_names.is_empty() { "" } else { ", " },
        col_names.join(", "),
    );
    let mut args = vec![
        rusqlite::types::Value::Text(id.into()),
        rusqlite::types::Value::Text(updated_at.into()),
        rusqlite::types::Value::Text(device_id.into()),
        rusqlite::types::Value::Integer(deleted as i64),
    ];
    for (name, _) in t.cols {
        args.push(json_to_sql(row.get(camel(name)))?);
    }
    conn.execute(&sql, params_from_iter(args))?;
    Ok(())
}

fn enqueue(conn: &Connection, tbl: &str, id: &str, queued_at: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO outbox (tbl, id, queued_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(tbl, id) DO UPDATE SET queued_at = excluded.queued_at",
        [tbl, id, queued_at],
    )?;
    Ok(())
}

/// Insert or fully replace a row. Generates `id` when absent. Stamps and queues it for sync.
/// Returns the stored row.
pub fn put(conn: &Connection, tbl: &str, row: &Value) -> Result<Value> {
    put_at(conn, tbl, row, None)
}

pub(crate) fn put_at(conn: &Connection, tbl: &str, row: &Value, stamp: Option<&str>) -> Result<Value> {
    let t = table(tbl)?;
    let obj = row.as_object().ok_or("row must be a JSON object")?;
    let id = match obj.get("id").and_then(Value::as_str) {
        Some(s) if !s.is_empty() => s.to_string(),
        _ => uuid::Uuid::new_v4().to_string(),
    };
    let deleted = obj.get("deleted").and_then(Value::as_bool).unwrap_or(false);
    let ts = match stamp {
        Some(s) => s.to_string(),
        None => now(conn)?,
    };
    let device = device_id(conn)?;
    atomic(conn, || {
        write_row(conn, t, row, &id, &ts, &device, deleted)?;
        enqueue(conn, tbl, &id, &ts)
    })?;
    row_as_json(conn, tbl, &id)?.ok_or_else(|| "row vanished after write".into())
}

/// Merge `patch` (camelCase keys) into an existing row and save it.
pub fn update(conn: &Connection, tbl: &str, id: &str, patch: &Value) -> Result<Value> {
    let mut row = row_as_json(conn, tbl, id)?.ok_or_else(|| format!("{tbl}/{id} not found"))?;
    let (row_obj, patch_obj) = (row.as_object_mut().unwrap(), patch.as_object().ok_or("patch must be an object")?);
    for (k, v) in patch_obj {
        if !["id", "updatedAt", "deviceId"].contains(&k.as_str()) {
            row_obj.insert(k.clone(), v.clone());
        }
    }
    put(conn, tbl, &row)
}

/// Marks the row deleted; the row stays so the deletion syncs.
pub fn soft_delete(conn: &Connection, tbl: &str, id: &str) -> Result<()> {
    update(conn, tbl, id, &serde_json::json!({ "deleted": true })).map(|_| ())
}

/// The row as stored, including soft-deleted ones. Used by sync.
pub fn row_as_json(conn: &Connection, tbl: &str, id: &str) -> Result<Option<Value>> {
    let t = table(tbl)?;
    let sql = format!("SELECT {} FROM {} WHERE id = ?1", select_list(t), t.name);
    Ok(conn.query_row(&sql, [id], |r| row_to_json(t, r)).optional()?)
}

/// A live (not deleted) row.
pub fn get(conn: &Connection, tbl: &str, id: &str) -> Result<Option<Value>> {
    Ok(row_as_json(conn, tbl, id)?.filter(|r| r["deleted"] == Value::Bool(false)))
}

/// All live rows in insertion order.
pub fn list(conn: &Connection, tbl: &str) -> Result<Vec<Value>> {
    query_live(conn, tbl, "", None)
}

/// Live rows where `field` (camelCase, e.g. "saleId") equals `value`.
pub fn list_where(conn: &Connection, tbl: &str, field: &str, value: &str) -> Result<Vec<Value>> {
    let t = table(tbl)?;
    let col = t
        .cols
        .iter()
        .find(|c| camel(c.0) == field)
        .ok_or_else(|| format!("{tbl} has no field {field}"))?
        .0;
    query_live(conn, tbl, &format!(" AND \"{col}\" = ?1"), Some(value))
}

fn query_live(conn: &Connection, tbl: &str, extra: &str, arg: Option<&str>) -> Result<Vec<Value>> {
    let t = table(tbl)?;
    let sql = format!("SELECT {} FROM {} WHERE deleted = 0{extra} ORDER BY rowid", select_list(t), t.name);
    let mut stmt = conn.prepare(&sql)?;
    let rows = match arg {
        Some(a) => stmt.query_map([a], |r| row_to_json(t, r))?.collect::<rusqlite::Result<Vec<_>>>()?,
        None => stmt.query_map([], |r| row_to_json(t, r))?.collect::<rusqlite::Result<Vec<_>>>()?,
    };
    Ok(rows)
}

/// Writes a row pulled from the sheet exactly as given (its own `updatedAt`, `deviceId`,
/// `deleted`). Does not queue it for upload.
pub fn apply_remote_row(conn: &Connection, tbl: &str, row: &Value) -> Result<()> {
    let t = table(tbl)?;
    let id = row["id"].as_str().filter(|s| !s.is_empty()).ok_or("remote row has no id")?;
    let updated_at = row["updatedAt"].as_str().ok_or("remote row has no updatedAt")?;
    let device = row["deviceId"].as_str().unwrap_or("");
    let deleted = row["deleted"].as_bool().unwrap_or(false);
    write_row(conn, t, row, id, updated_at, device, deleted)
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OutboxEntry {
    pub tbl: String,
    pub id: String,
    pub queued_at: String,
}

pub fn pending_outbox(conn: &Connection, limit: usize) -> Result<Vec<OutboxEntry>> {
    let mut stmt = conn.prepare("SELECT tbl, id, queued_at FROM outbox ORDER BY queued_at, rowid LIMIT ?1")?;
    let rows = stmt.query_map([limit as i64], |r| {
        Ok(OutboxEntry { tbl: r.get(0)?, id: r.get(1)?, queued_at: r.get(2)? })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Removes entries that were pushed. An entry re-queued since (newer `queued_at`) stays.
pub fn clear_outbox(conn: &Connection, entries: &[OutboxEntry]) -> Result<()> {
    atomic(conn, || {
        for e in entries {
            conn.execute(
                "DELETE FROM outbox WHERE tbl = ?1 AND id = ?2 AND queued_at = ?3",
                [&e.tbl, &e.id, &e.queued_at],
            )?;
        }
        Ok(())
    })
}

pub fn set_base(conn: &Connection, tbl: &str, id: &str, row: &Value) -> Result<()> {
    conn.execute(
        "INSERT INTO sync_base (tbl, id, json) VALUES (?1, ?2, ?3)
         ON CONFLICT(tbl, id) DO UPDATE SET json = excluded.json",
        [tbl, id, &row.to_string()],
    )?;
    Ok(())
}

pub fn get_base(conn: &Connection, tbl: &str, id: &str) -> Result<Option<Value>> {
    let json: Option<String> = conn
        .query_row("SELECT json FROM sync_base WHERE tbl = ?1 AND id = ?2", [tbl, id], |r| r.get(0))
        .optional()?;
    Ok(json.map(|j| serde_json::from_str(&j)).transpose()?)
}

pub fn get_setting(conn: &Connection, key: &str) -> Result<Option<String>> {
    Ok(get(conn, "settings", key)?.and_then(|r| r["value"].as_str().map(String::from)))
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> Result<()> {
    put(conn, "settings", &serde_json::json!({ "id": key, "value": value })).map(|_| ())
}

const JSON_SETTINGS: &[&str] = &["openHour", "closeHour", "weeklyHours", "shortStayRules", "membershipCardPrice", "tiers", "plans", "roomRates"];

fn settings_to_kv(s: &AppSettings) -> Result<Vec<(String, String)>> {
    let Value::Object(m) = serde_json::to_value(s)? else { return Err("settings not an object".into()) };
    Ok(m.into_iter()
        .map(|(k, v)| {
            let text = match &v {
                Value::String(s) if !JSON_SETTINGS.contains(&k.as_str()) => s.clone(),
                _ => v.to_string(),
            };
            (k, text)
        })
        .collect())
}

pub fn get_app_settings(conn: &Connection) -> Result<AppSettings> {
    let Value::Object(mut m) = serde_json::to_value(default_app_settings())? else {
        return Err("settings not an object".into());
    };
    let rows = list(conn, "settings")?;
    for row in &rows {
        let (Some(key), Some(text)) = (row["id"].as_str(), row["value"].as_str()) else { continue };
        let v = if JSON_SETTINGS.contains(&key) {
            serde_json::from_str(text)?
        } else {
            Value::String(text.into())
        };
        m.insert(key.into(), v);
    }
    // Older data: a customised openHour/closeHour applies to every day until weeklyHours is saved.
    if !rows.iter().any(|r| r["id"] == "weeklyHours") {
        let (open, close) = (m["openHour"].clone(), m["closeHour"].clone());
        if (open, close) != (8.into(), 21.into()) {
            m.insert("weeklyHours".into(), Value::Array(vec![serde_json::json!({ "open": m["openHour"], "close": m["closeHour"] }); 7]));
        }
    }
    Ok(serde_json::from_value(Value::Object(m))?)
}

/// Writes only the keys whose value changed, so unrelated settings keep their timestamps.
pub fn save_app_settings(conn: &Connection, s: &AppSettings) -> Result<()> {
    atomic(conn, || {
        for (key, value) in settings_to_kv(s)? {
            if get_setting(conn, &key)?.as_deref() != Some(value.as_str()) {
                set_setting(conn, &key, &value)?;
            }
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::*;
    use serde_json::json;

    fn db() -> Connection {
        open_in_memory().unwrap()
    }

    #[test]
    fn legacy_open_close_hours_fill_every_day() {
        let c = db();
        c.execute("DELETE FROM settings WHERE id = 'weeklyHours'", []).unwrap();
        set_setting(&c, "closeHour", "22").unwrap();
        let s = get_app_settings(&c).unwrap();
        assert!(s.weekly_hours.iter().all(|d| d.open == 8 && d.close == 22), "{:?}", s.weekly_hours);
        set_setting(&c, "weeklyHours", "[{\"open\":9,\"close\":18},{\"open\":9,\"close\":18},{\"open\":9,\"close\":18},{\"open\":9,\"close\":18},{\"open\":9,\"close\":18},{\"open\":9,\"close\":18},{\"open\":9,\"close\":18}]").unwrap();
        assert_eq!(get_app_settings(&c).unwrap().weekly_hours[3].close, 18);
    }

    #[test]
    fn migrates_from_empty_and_seeds() {
        let c = db();
        let v: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, 5);
        assert_eq!(device_id(&c).unwrap().len(), 36);
        let products = list(&c, "products").unwrap();
        assert_eq!(products.len(), 22);
        assert_eq!(products[0]["id"], seed_product_id(1));
        assert_eq!(products[0]["updatedAt"], SEED_STAMP);
        assert_eq!(get_app_settings(&c).unwrap(), default_app_settings());
        assert!(pending_outbox(&c, 10).unwrap().is_empty(), "seed must not be queued");
    }

    #[test]
    fn migration_is_not_rerun_on_reopen() {
        let dir = std::env::temp_dir().join(format!("sc-db-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.sqlite");
        let first = open(&path).unwrap();
        let dev = device_id(&first).unwrap();
        put(&first, "expenses", &json!({"createdAt":"x","category":"c","amount":1,"method":"cash","note":"","staffName":"s"})).unwrap();
        drop(first);
        let again = open(&path).unwrap();
        assert_eq!(device_id(&again).unwrap(), dev);
        assert_eq!(list(&again, "products").unwrap().len(), 22);
        assert_eq!(list(&again, "expenses").unwrap().len(), 1);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn write_stamps_and_queues() {
        let c = db();
        let row = put(&c, "expenses", &json!({
            "createdAt": "2026-01-01T00:00:00.000Z", "category": "supplies", "amount": 50,
            "method": "cash", "note": "", "staffName": "Ana"
        })).unwrap();
        assert_eq!(row["deviceId"], device_id(&c).unwrap());
        assert_eq!(row["deleted"], false);
        assert!(row["updatedAt"].as_str().unwrap() > SEED_STAMP);
        let id = row["id"].as_str().unwrap();
        assert_eq!(id.len(), 36);
        let q = pending_outbox(&c, 10).unwrap();
        assert_eq!((q[0].tbl.as_str(), q[0].id.as_str()), ("expenses", id));

        update(&c, "expenses", id, &json!({"amount": 75})).unwrap();
        assert_eq!(get(&c, "expenses", id).unwrap().unwrap()["amount"], 75);
        assert_eq!(pending_outbox(&c, 10).unwrap().len(), 1, "one entry per record");
    }

    #[test]
    fn soft_delete_keeps_row_and_queues() {
        let c = db();
        let pid = seed_product_id(1);
        soft_delete(&c, "products", &pid).unwrap();
        assert!(get(&c, "products", &pid).unwrap().is_none());
        assert_eq!(list(&c, "products").unwrap().len(), 21);
        assert_eq!(row_as_json(&c, "products", &pid).unwrap().unwrap()["deleted"], true);
        assert_eq!(pending_outbox(&c, 10).unwrap().len(), 1);
    }

    #[test]
    fn remote_row_applies_verbatim_without_queue() {
        let c = db();
        let remote = json!({
            "id": "11111111-1111-4111-8111-111111111111", "updatedAt": "2026-05-05T05:05:05.000Z",
            "deviceId": "other-device", "deleted": false, "name": "Latte", "category": "iced_coffee",
            "price": 99, "active": 1, "imageUrl": null
        });
        apply_remote_row(&c, "products", &remote).unwrap();
        assert!(pending_outbox(&c, 10).unwrap().is_empty());
        assert_eq!(row_as_json(&c, "products", remote["id"].as_str().unwrap()).unwrap().unwrap(), remote);
    }

    #[test]
    fn clear_outbox_keeps_entries_requeued_meanwhile() {
        let c = db();
        let row = put(&c, "expenses", &json!({"createdAt":"x","category":"c","amount":1,"method":"cash","note":"","staffName":"s"})).unwrap();
        let sent = pending_outbox(&c, 10).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        update(&c, "expenses", row["id"].as_str().unwrap(), &json!({"amount": 2})).unwrap();
        clear_outbox(&c, &sent).unwrap();
        assert_eq!(pending_outbox(&c, 10).unwrap().len(), 1);
        clear_outbox(&c, &pending_outbox(&c, 10).unwrap()).unwrap();
        assert!(pending_outbox(&c, 10).unwrap().is_empty());
    }

    #[test]
    fn atomic_rolls_back_on_error() {
        let c = db();
        let r: Result<()> = atomic(&c, || {
            put(&c, "expenses", &json!({"id":"e1","createdAt":"x","category":"c","amount":1,"method":"cash","note":"","staffName":"s"}))?;
            Err("boom".into())
        });
        assert!(r.is_err());
        assert!(row_as_json(&c, "expenses", "e1").unwrap().is_none());
        assert!(pending_outbox(&c, 10).unwrap().is_empty());
    }

    #[test]
    fn base_roundtrip_and_meta() {
        let c = db();
        assert!(get_base(&c, "products", "x").unwrap().is_none());
        set_base(&c, "products", "x", &json!({"a": 1})).unwrap();
        set_base(&c, "products", "x", &json!({"a": 2})).unwrap();
        assert_eq!(get_base(&c, "products", "x").unwrap().unwrap(), json!({"a": 2}));
        set_meta(&c, "last_pull", "t1").unwrap();
        assert_eq!(get_meta(&c, "last_pull").unwrap().as_deref(), Some("t1"));
    }

    #[test]
    fn settings_roundtrip_writes_only_changes() {
        let c = db();
        let mut s = get_app_settings(&c).unwrap();
        s.shop_name = "Other".into();
        s.tiers[0].member = 71;
        save_app_settings(&c, &s).unwrap();
        assert_eq!(get_app_settings(&c).unwrap(), s);
        let queued: Vec<_> = pending_outbox(&c, 10).unwrap().into_iter().map(|e| e.id).collect();
        assert_eq!(queued.len(), 2);
        assert!(queued.contains(&"shopName".to_string()) && queued.contains(&"tiers".to_string()));
    }

    #[test]
    fn list_where_filters_children() {
        let c = db();
        for (i, sale) in ["s1", "s1", "s2"].iter().enumerate() {
            put(&c, "sale_lines", &json!({"id": format!("l{i}"), "saleId": sale, "type": "food", "item": "x", "qty": 1, "unitPrice": 1, "amount": 1})).unwrap();
        }
        assert_eq!(list_where(&c, "sale_lines", "saleId", "s1").unwrap().len(), 2);
        assert!(list_where(&c, "sale_lines", "nope", "s1").is_err());
        assert!(list(&c, "bogus").is_err());
    }

    /// Every table's JSON must round-trip through its model struct, so column and field names stay in step.
    #[test]
    fn rows_match_model_structs() {
        fn check<T: serde::de::DeserializeOwned + Serialize + PartialEq + std::fmt::Debug>(c: &Connection, tbl: &str, row: Value) {
            let stored = put(c, tbl, &row).unwrap();
            let typed: T = serde_json::from_value(stored.clone()).unwrap();
            assert_eq!(serde_json::to_value(&typed).unwrap(), stored, "{tbl}");
        }
        let c = db();
        check::<Student>(&c, "students", json!({"studentNo": null, "name": "A", "memberCardNo": "M1", "isMember": 1, "phone": "09171234567", "email": "a@x.com", "school": "UST", "suggestions": null, "formRow": 3, "createdAt": "t"}));
        check::<PlanSub>(&c, "plan_subs", json!({"customerId": "c", "customerName": "A", "planType": "weekly", "startDate": "2026-01-01", "endDate": "2026-01-08", "price": 1000, "isMember": 0, "active": 1}));
        check::<Visit>(&c, "visits", json!({"customerId": null, "customerName": "A", "memberCardNo": null, "isMember": 0, "planSubId": null, "timeIn": "t", "timeOut": null, "status": "active", "notes": null}));
        check::<VisitFoodItem>(&c, "visit_items", json!({"visitId": "v", "productId": "p", "itemName": "x", "qty": 2, "unitPrice": 60, "amount": 120}));
        check::<Sale>(&c, "sales", json!({"receiptNo": "SC-1", "createdAt": "t", "staffName": "s", "customerName": "A", "isMember": 0, "minutesStayed": 30, "subtotal": 80, "discount": 0, "total": 80, "status": "paid"}));
        check::<SaleLine>(&c, "sale_lines", json!({"saleId": "s", "type": "time", "item": "Study", "qty": 1, "unitPrice": 80, "amount": 80}));
        check::<Payment>(&c, "payments", json!({"saleId": "s", "method": "cash", "amount": 80, "tendered": 100, "refNo": null}));
        check::<Expense>(&c, "expenses", json!({"createdAt": "t", "category": "c", "amount": 5, "method": "cash", "note": "", "staffName": "s"}));
        check::<Shift>(&c, "shifts", json!({"openedAt": "t", "closedAt": null, "openedBy": "s", "closedBy": null, "openingCash": 500, "countedCash": null, "expectedCash": null, "notes": null}));
        check::<Product>(&c, "products", json!({"name": "P", "category": "other", "price": 1, "active": 1}));
    }
}
