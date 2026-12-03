//! Tauri shell. The UI (app/ui) fetches lesson data from Colophon and asks Rust to grade.

use stylus_core::{grade as grade_item, Grade, InputRules, Item};

#[tauri::command]
fn grade(item: Item, response: String, rules: Option<InputRules>) -> Grade {
    grade_item(&item, &response, &rules.unwrap_or_default())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![grade])
        .run(tauri::generate_context!())
        .expect("error while running Stylus");
}
