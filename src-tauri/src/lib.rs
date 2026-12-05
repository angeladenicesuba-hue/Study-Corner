pub mod backup;
pub mod billing;
pub mod commands;
pub mod db;
pub mod import;
pub mod inventory;
pub mod merge;
pub mod model;
pub mod room;
pub mod search;
pub mod students;
pub mod sync;

use std::sync::Mutex;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .setup(|app| {
      let dir = app.path().app_data_dir()?;
      std::fs::create_dir_all(&dir)?;
      let conn = db::open(&dir.join("study_corner.sqlite")).map_err(|e| e.to_string())?;
      app.manage(Mutex::new(conn));
      app.manage(backup::BackupDir(dir.join("backups")));
      app.manage(sync::SyncState::default());
      sync::spawn(app.handle().clone());
      backup::spawn(app.handle().clone());
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      commands::get_bootstrap,
      commands::time_in,
      commands::add_food_to_visit,
      commands::remove_food_from_visit,
      commands::preview_checkout,
      commands::record_sale,
      commands::add_expense,
      commands::get_ledger,
      commands::open_shift,
      commands::close_shift,
      commands::delete_student,
      commands::delete_sale,
      commands::delete_expense,
      commands::restore_deleted,
      backup::list_backups,
      backup::backup_now,
      backup::restore_backup,
      backup::export_backup,
      commands::save_product,
      commands::remove_product,
      commands::add_custom_item_to_visit,
      inventory::list_inventory,
      inventory::save_material,
      inventory::remove_material,
      inventory::set_product_materials,
      inventory::restock_material,
      inventory::count_material,
      commands::save_customer,
      commands::save_settings,
      commands::upload_qr_ph,
      commands::export_csv,
      commands::sync_status,
      commands::import_status,
      commands::import_local_storage,
      room::list_room_bookings,
      room::plan_room,
      room::quote_room_booking,
      room::create_room_booking,
      room::update_room_booking,
      room::pay_room_downpayment,
      room::start_room_booking,
      room::extend_room_booking,
      room::add_room_charge,
      room::remove_room_charge,
      room::checkout_room_booking,
      room::cancel_room_booking,
      sync::sheet_status,
      sync::sheet_set_pin,
      sync::sheet_unlock,
      sync::sheet_lock,
      sync::sheet_reset_pin,
      sync::sheet_connect,
      sync::sheet_configure,
      sync::sheet_setup_form,
      sync::sheet_disconnect,
      sync::sync_now,
      sync::sheet_preview,
      sync::search_students,
      sync::list_duplicates,
      sync::resolve_duplicate,
    ])
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
