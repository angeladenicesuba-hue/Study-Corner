//! Copies of the database kept on the device: one a day automatically, one after each shift
//! close, and any made by hand. The newest `KEEP` are kept.

use crate::commands::{CmdResult, Db};
use crate::db::{self, Result};
use chrono::{DateTime, FixedOffset};
use rusqlite::{Connection, OpenFlags, MAIN_DB};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use tauri::{Manager, State};

pub struct BackupDir(pub PathBuf);

const KEEP: usize = 14;
const AUTO_EVERY: Duration = Duration::from_secs(20 * 3600);
const PREFIX: &str = "study-corner-";

fn is_backup_name(name: &str) -> bool {
    name.starts_with(PREFIX)
        && name.ends_with(".sqlite")
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
}

fn names(dir: &Path) -> Result<Vec<String>> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Ok(vec![]) };
    let mut out: Vec<String> = entries
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|n| is_backup_name(n))
        .collect();
    out.sort_by(|a, b| b.cmp(a));
    Ok(out)
}

/// Newest first.
pub fn list(dir: &Path) -> Result<Value> {
    let rows: Vec<Value> = names(dir)?
        .into_iter()
        .filter_map(|name| {
            let meta = std::fs::metadata(dir.join(&name)).ok()?;
            let saved: DateTime<chrono::Utc> = meta.modified().ok()?.into();
            Some(json!({ "name": name, "bytes": meta.len(), "savedAt": saved.to_rfc3339_opts(chrono::SecondsFormat::Millis, true) }))
        })
        .collect();
    Ok(Value::Array(rows))
}

/// Snapshot of the whole database. `note` ends up in the file name, e.g. "shift-close".
pub fn make(conn: &Connection, dir: &Path, now: &str, note: &str) -> Result<String> {
    std::fs::create_dir_all(dir)?;
    let manila = FixedOffset::east_opt(8 * 3600).unwrap();
    let stamp = DateTime::parse_from_rfc3339(now)?.with_timezone(&manila).format("%Y-%m-%d_%H%M%S");
    let name = if note.is_empty() { format!("{PREFIX}{stamp}.sqlite") } else { format!("{PREFIX}{stamp}-{note}.sqlite") };
    let path = dir.join(&name);
    if path.exists() {
        std::fs::remove_file(&path)?;
    }
    conn.execute("VACUUM INTO ?1", [path.to_string_lossy()])?;
    for old in names(dir)?.into_iter().skip(KEEP) {
        let _ = std::fs::remove_file(dir.join(old));
    }
    Ok(name)
}

/// Makes the daily copy when the newest one is older than a day (or there is none).
pub fn auto(conn: &Connection, dir: &Path) -> Result<Option<String>> {
    let newest = names(dir)?
        .first()
        .and_then(|n| std::fs::metadata(dir.join(n)).ok()?.modified().ok());
    let due = newest.is_none_or(|t| SystemTime::now().duration_since(t).unwrap_or_default() >= AUTO_EVERY);
    if !due {
        return Ok(None);
    }
    make(conn, dir, &db::now(conn)?, "auto").map(Some)
}

/// Replaces the database with a backup. A copy of the current data is saved first.
pub fn restore(conn: &mut Connection, dir: &Path, name: &str) -> Result<String> {
    if !is_backup_name(name) || !names(dir)?.iter().any(|n| n == name) {
        return Err("Backup not found".into());
    }
    let path = dir.join(name);
    {
        let check = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let ok: String = check.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
        let has_students: i64 =
            check.query_row("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'students'", [], |r| r.get(0))?;
        if ok != "ok" || has_students == 0 {
            return Err("That backup is damaged and was not restored".into());
        }
    }
    let safety = make(conn, dir, &db::now(conn)?, "before-restore")?;
    conn.restore(MAIN_DB, &path, None::<fn(rusqlite::backup::Progress)>)?;
    db::migrate(conn)?;
    Ok(safety)
}

/// Spawned at startup: the daily copy, checked every hour while the app stays open.
pub fn spawn(app: tauri::AppHandle) {
    std::thread::spawn(move || loop {
        let dir = app.state::<BackupDir>().0.clone();
        let result = app.state::<std::sync::Mutex<Connection>>().lock().ok().map(|conn| auto(&conn, &dir));
        if let Some(Err(e)) = result {
            eprintln!("auto backup failed: {e}");
        }
        std::thread::sleep(Duration::from_secs(3600));
    });
}

fn err(e: impl ToString) -> String {
    e.to_string()
}

#[tauri::command]
pub fn list_backups(dir: State<BackupDir>) -> CmdResult {
    list(&dir.0).map_err(err)
}

#[tauri::command]
pub fn backup_now(db: Db, dir: State<BackupDir>) -> CmdResult {
    let conn = db.lock().map_err(|_| "Database is busy")?;
    make(&conn, &dir.0, &db::now(&conn).map_err(err)?, "").map_err(err)?;
    list(&dir.0).map_err(err)
}

#[tauri::command]
pub fn restore_backup(db: Db, dir: State<BackupDir>, name: String) -> CmdResult {
    let mut conn = db.lock().map_err(|_| "Database is busy")?;
    let safety = restore(&mut conn, &dir.0, &name).map_err(err)?;
    crate::sync::nudge();
    Ok(json!({ "restored": name, "safetyCopy": safety, "backups": list(&dir.0).map_err(err)? }))
}

/// Copies a backup to the Downloads folder so it can be kept off the device.
#[tauri::command]
pub fn export_backup(app: tauri::AppHandle, dir: State<BackupDir>, name: String) -> CmdResult {
    if !is_backup_name(&name) {
        return Err("Backup not found".into());
    }
    let downloads = app.path().download_dir().map_err(|_| "This device has no Downloads folder")?;
    std::fs::create_dir_all(&downloads).map_err(err)?;
    let target = downloads.join(&name);
    std::fs::copy(dir.0.join(&name), &target).map_err(err)?;
    Ok(json!({ "path": target.to_string_lossy() }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("sc-backup-{tag}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn student(c: &Connection, name: &str) -> String {
        db::put(c, "students", &json!({ "name": name, "isMember": 0, "createdAt": "t" })).unwrap()["id"].as_str().unwrap().to_string()
    }

    #[test]
    fn backup_then_restore_brings_data_back_and_keeps_a_safety_copy() {
        let dir = temp_dir("restore");
        let mut c = db::open_in_memory().unwrap();
        let ana = student(&c, "Ana");
        let name = make(&c, &dir, "2026-12-01T06:30:00.000Z", "").unwrap();
        assert_eq!(name, "study-corner-2026-12-01_143000.sqlite", "named in Manila time");

        db::soft_delete(&c, "students", &ana).unwrap();
        student(&c, "Ben");
        let safety = restore(&mut c, &dir, &name).unwrap();

        let names: Vec<String> = db::list(&c, "students").unwrap().iter().map(|s| s["name"].as_str().unwrap().to_string()).collect();
        assert_eq!(names, vec!["Ana"]);
        assert!(safety.ends_with("-before-restore.sqlite") && dir.join(&safety).exists());
        assert!(db::get(&c, "products", &db::seed_product_id(1)).unwrap().is_some(), "still a working database");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn keeps_the_newest_and_rejects_bad_names_and_damaged_files() {
        let dir = temp_dir("keep");
        let mut c = db::open_in_memory().unwrap();
        for day in 1..=(KEEP + 3) {
            make(&c, &dir, &format!("2026-11-{day:02}T01:00:00.000Z"), "").unwrap();
        }
        let all = names(&dir).unwrap();
        assert_eq!(all.len(), KEEP);
        assert_eq!(all[0], format!("study-corner-2026-11-{:02}_090000.sqlite", KEEP + 3));

        assert!(restore(&mut c, &dir, "../study_corner.sqlite").is_err());
        assert!(restore(&mut c, &dir, "study-corner-1999-01-01_000000.sqlite").is_err());
        std::fs::write(dir.join("study-corner-2099-01-01_000000.sqlite"), b"not a database").unwrap();
        assert!(restore(&mut c, &dir, "study-corner-2099-01-01_000000.sqlite").is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn auto_makes_one_copy_a_day() {
        let dir = temp_dir("auto");
        let c = db::open_in_memory().unwrap();
        assert!(auto(&c, &dir).unwrap().is_some());
        assert!(auto(&c, &dir).unwrap().is_none(), "already made today");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
