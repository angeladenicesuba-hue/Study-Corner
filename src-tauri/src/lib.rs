pub mod billing;
pub mod db;
pub mod import;
pub mod merge;
pub mod model;
pub mod search;
pub mod students;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
