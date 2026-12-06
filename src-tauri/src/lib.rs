pub mod audio;
pub mod commands;
pub mod contracts;
pub mod effects;
pub mod instruments;
pub mod kontakt;
pub mod midi;
pub mod music_studio;
pub mod presets;
pub mod soundfont;
pub mod style_library;
pub mod synthesis;
pub mod yamaha_sty;

use audio::AudioEngineManager;
use std::sync::Arc;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let engine = Arc::new(AudioEngineManager::start());

    tauri::Builder::default()
        .manage(engine)
        .setup(|app| {
            app.state::<Arc<AudioEngineManager>>()
                .inner()
                .initialize_background();
            if let Some(win) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon().cloned() {
                    let _ = win.set_icon(icon);
                }
                // Safety fallback: if WebKitGTK fails to invoke show_main_window, reveal after 1.5s.
                let fallback_win = win.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    if !fallback_win.is_visible().unwrap_or(true) {
                        let _ = fallback_win.show();
                        let _ = fallback_win.set_focus();
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_engine_snapshot,
            commands::get_telemetry,
            commands::note_on,
            commands::note_off,
            commands::all_notes_off,
            commands::set_pedal,
            commands::update_engine_params,
            commands::select_instrument,
            commands::select_preset,
            commands::morph_presets,
            commands::save_user_preset_cmd,
            commands::list_midi_devices,
            commands::connect_midi_device,
            commands::update_midi_config,
            commands::play_test_chord,
            commands::export_demo_wav,
            commands::play_demo_midi,
            commands::stop_midi_transport,
            commands::toggle_midi_record,
            commands::play_recorded_midi,
            commands::set_midi_playback_speed,
            commands::arm_midi_cc_learn,
            commands::list_music_packages,
            commands::load_music_package,
            commands::pick_music_package_dialog,
            commands::pick_music_folder_dialog,
            commands::import_instrument_file,
            commands::pick_instrument_dialog,
            commands::get_arranger_state,
            commands::set_arranger_section,
            commands::set_arranger_transport,
            commands::set_arranger_style,
            commands::set_arranger_keyboard_voice,
            commands::set_arranger_chord,
            commands::set_arranger_track_volume,
            commands::set_arranger_track_instrument,
            commands::apply_arranger_ots,
            commands::load_sty_files,
            commands::pick_sty_dialog,
            commands::pick_sty_folder_dialog,
            commands::load_soundfont_file,
            commands::pick_soundfont_dialog,
            commands::set_audio_buffer_size,
            commands::reset_arranger_instruments,
            commands::save_current_configuration,
            commands::clear_saved_configuration,
            commands::scan_style_duplicates,
            commands::cleanup_style_duplicates,
            commands::restore_style_duplicates,
            commands::show_main_window,
            commands::list_kontakt_packages,
            commands::load_kontakt_package,
            commands::pick_kontakt_dialog,
            commands::pick_kontakt_folder_dialog,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Piano Tect Tauri application");
}
