// Sem janela de console no Windows em release. Toda a montagem está em `app_lib::run`.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    app_lib::run()
}
