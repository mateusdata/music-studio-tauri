//! WebAssembly bindings exposing `PortableAudioEngine` to Web AudioWorklet and browser runtimes.

use music_studio_core::contracts::{EngineParams, MidiConfig};
use music_studio_core::engine::PortableAudioEngine;
use music_studio_core::music_studio::MusicPackageSummary;
use serde::Deserialize;
use std::collections::HashMap;
use wasm_bindgen::prelude::*;

#[derive(Debug, Deserialize)]
struct PackedFileEntry {
    name: String,
    offset: usize,
    len: usize,
}

fn unpack_files(meta_json: &str, packed: &[u8]) -> Result<Vec<(String, Vec<u8>)>, JsValue> {
    let entries: Vec<PackedFileEntry> = serde_json::from_str(meta_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid packed file metadata: {e}")))?;
    let mut out = Vec::with_capacity(entries.len());
    for entry in entries {
        let end = entry
            .offset
            .checked_add(entry.len)
            .ok_or_else(|| JsValue::from_str("Packed file range overflow"))?;
        let slice = packed
            .get(entry.offset..end)
            .ok_or_else(|| JsValue::from_str("Packed file range out of bounds"))?;
        out.push((entry.name, slice.to_vec()));
    }
    Ok(out)
}

#[wasm_bindgen]
pub fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

#[wasm_bindgen]
pub struct WasmStudioEngine {
    inner: PortableAudioEngine,
    out_l: Vec<f32>,
    out_r: Vec<f32>,
}

#[wasm_bindgen]
impl WasmStudioEngine {
    #[wasm_bindgen(constructor)]
    pub fn new(sample_rate: f32) -> Self {
        Self {
            inner: PortableAudioEngine::new(sample_rate),
            out_l: vec![0.0; 1024],
            out_r: vec![0.0; 1024],
        }
    }

    pub fn set_sample_rate(&mut self, sample_rate: f32) {
        self.inner.set_sample_rate(sample_rate);
    }

    /// Zero-allocation real-time render into internal Wasm buffers (read via `out_l_ptr`/`out_r_ptr`).
    pub fn render_frames(&mut self, frames: usize) {
        if self.out_l.len() < frames {
            self.out_l.resize(frames, 0.0);
            self.out_r.resize(frames, 0.0);
        }
        self.inner
            .render_block(&mut self.out_l[..frames], &mut self.out_r[..frames]);
    }

    pub fn out_l_ptr(&self) -> *const f32 {
        self.out_l.as_ptr()
    }

    pub fn out_r_ptr(&self) -> *const f32 {
        self.out_r.as_ptr()
    }

    pub fn peak_l(&self) -> f32 {
        self.inner.telemetry.peak_l
    }

    pub fn peak_r(&self) -> f32 {
        self.inner.telemetry.peak_r
    }

    pub fn rms_l(&self) -> f32 {
        self.inner.telemetry.rms_l
    }

    pub fn rms_r(&self) -> f32 {
        self.inner.telemetry.rms_r
    }

    pub fn active_voices(&self) -> usize {
        self.inner.telemetry.active_voices
    }

    pub fn buffer_size(&self) -> usize {
        self.inner.telemetry.buffer_size
    }

    pub fn sample_rate(&self) -> u32 {
        self.inner.telemetry.sample_rate
    }

    pub fn beat_position(&self) -> f32 {
        self.inner.arranger.summary().beat_position
    }

    pub fn render(&mut self, out_l: &mut [f32], out_r: &mut [f32]) {
        self.inner.render_block(out_l, out_r);
    }

    pub fn process_midi_short(&mut self, status: u8, d1: u8, d2: u8) {
        let msg = [status, d1, d2];
        self.inner.process_midi_bytes(&msg);
    }

    pub fn note_on(&mut self, note: u8, velocity: u8) {
        self.inner.note_on(note, velocity);
    }

    pub fn note_off(&mut self, note: u8) {
        self.inner.note_off(note);
    }

    pub fn all_notes_off(&mut self) {
        self.inner.all_notes_off();
    }

    pub fn set_pedal(&mut self, pedal: &str, value: f32) {
        self.inner.set_pedal(pedal, value);
    }

    pub fn process_midi_bytes(&mut self, bytes: &[u8]) {
        self.inner.process_midi_bytes(bytes);
    }

    pub fn play_test_chord(&mut self) {
        let notes = [48_u8, 60, 64, 67, 71];
        for (idx, n) in notes.iter().enumerate() {
            self.inner.note_on(*n, 74 + (idx as u8 * 4));
        }
    }

    pub fn snapshot_json(&self) -> String {
        serde_json::to_string(&self.inner.snapshot()).unwrap_or_else(|_| "{}".to_string())
    }

    pub fn telemetry_json(&mut self) -> String {
        serde_json::to_string(&self.inner.telemetry()).unwrap_or_else(|_| "{}".to_string())
    }

    pub fn arranger_state_json(&self) -> String {
        serde_json::to_string(&self.inner.arranger_state()).unwrap_or_else(|_| "{}".to_string())
    }

    pub fn update_params_json(&mut self, params_json: &str) -> Result<(), JsValue> {
        let params: EngineParams = serde_json::from_str(params_json)
            .map_err(|e| JsValue::from_str(&format!("Invalid EngineParams JSON: {e}")))?;
        self.inner.set_params(params);
        Ok(())
    }

    pub fn update_midi_config_json(&mut self, config_json: &str) -> Result<(), JsValue> {
        let config: MidiConfig = serde_json::from_str(config_json)
            .map_err(|e| JsValue::from_str(&format!("Invalid MidiConfig JSON: {e}")))?;
        self.inner.set_midi_config(config);
        Ok(())
    }

    pub fn select_instrument(&mut self, instrument_id: &str) -> Result<String, JsValue> {
        let snap = self
            .inner
            .select_instrument(instrument_id)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&snap).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn select_preset(&mut self, preset_id: &str) -> Result<String, JsValue> {
        let snap = self
            .inner
            .select_preset(preset_id)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&snap).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn morph_presets(
        &mut self,
        preset_a_id: &str,
        preset_b_id: &str,
        t: f32,
    ) -> Result<String, JsValue> {
        let params = self
            .inner
            .morph_ab(preset_a_id, preset_b_id, t)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&params).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn save_user_preset(&mut self, name: &str, category: &str) -> Result<String, JsValue> {
        let preset = self
            .inner
            .save_preset(name, category)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&preset).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn play_demo_midi(&mut self) -> String {
        serde_json::to_string(&self.inner.play_demo_midi()).unwrap_or_else(|_| "{}".to_string())
    }

    pub fn stop_midi_transport(&mut self) -> String {
        serde_json::to_string(&self.inner.stop_midi_transport())
            .unwrap_or_else(|_| "{}".to_string())
    }

    pub fn toggle_midi_record(&mut self) -> String {
        serde_json::to_string(&self.inner.toggle_midi_record())
            .unwrap_or_else(|_| "{}".to_string())
    }

    pub fn play_recorded_midi(&mut self) -> String {
        serde_json::to_string(&self.inner.play_recorded_midi())
            .unwrap_or_else(|_| "{}".to_string())
    }

    pub fn set_midi_playback_speed(&mut self, speed: f32) -> String {
        serde_json::to_string(&self.inner.set_midi_playback_speed(speed))
            .unwrap_or_else(|_| "{}".to_string())
    }

    pub fn arm_midi_cc_learn(&mut self, param_path: Option<String>) -> Option<String> {
        self.inner.arm_midi_cc_learn(param_path)
    }

    pub fn set_arranger_section(&mut self, section_name: &str, immediate: bool) -> String {
        serde_json::to_string(&self.inner.set_arranger_section(section_name, immediate))
            .unwrap_or_else(|_| "{}".to_string())
    }

    pub fn set_arranger_transport(
        &mut self,
        playing: bool,
        sync_start: Option<bool>,
        bpm: Option<f32>,
        auto_fill: Option<bool>,
        tempo_locked: Option<bool>,
    ) -> String {
        serde_json::to_string(&self.inner.set_arranger_transport(
            playing,
            sync_start,
            bpm,
            auto_fill,
            tempo_locked,
        ))
        .unwrap_or_else(|_| "{}".to_string())
    }

    pub fn set_arranger_style(&mut self, style_index: usize) -> String {
        serde_json::to_string(&self.inner.set_arranger_style(style_index))
            .unwrap_or_else(|_| "{}".to_string())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn set_arranger_keyboard_voice(
        &mut self,
        slot: &str,
        instrument_index: Option<usize>,
        split_key: Option<u8>,
        split_enabled: Option<bool>,
        chord_scan_lower: Option<bool>,
        chord_scan_upper: Option<bool>,
        upper_octave: Option<i8>,
        transpose: Option<i8>,
        chord_mode: Option<String>,
    ) -> String {
        serde_json::to_string(&self.inner.set_arranger_voice(
            slot,
            instrument_index,
            split_key,
            split_enabled,
            chord_scan_lower,
            chord_scan_upper,
            upper_octave,
            transpose,
            chord_mode.as_deref(),
        ))
        .unwrap_or_else(|_| "{}".to_string())
    }

    pub fn set_arranger_chord(&mut self, root_pc: u8, quality: &str) -> String {
        serde_json::to_string(&self.inner.set_arranger_chord(root_pc, quality))
            .unwrap_or_else(|_| "{}".to_string())
    }

    pub fn set_arranger_track_volume(&mut self, track_index: usize, volume: f32) -> String {
        serde_json::to_string(&self.inner.set_arranger_track_volume(track_index, volume))
            .unwrap_or_else(|_| "{}".to_string())
    }

    pub fn set_arranger_track_instrument(
        &mut self,
        track_index: usize,
        instrument_index: Option<usize>,
    ) -> String {
        serde_json::to_string(
            &self
                .inner
                .set_arranger_track_instrument(track_index, instrument_index),
        )
        .unwrap_or_else(|_| "{}".to_string())
    }

    pub fn apply_arranger_ots(&mut self, ots_index: usize) -> String {
        serde_json::to_string(&self.inner.apply_arranger_ots(ots_index))
            .unwrap_or_else(|_| "{}".to_string())
    }

    pub fn reset_arranger_instruments(&mut self) -> String {
        serde_json::to_string(&self.inner.reset_arranger_instruments())
            .unwrap_or_else(|_| "{}".to_string())
    }

    pub fn restore_arranger_state_json(&mut self, summary_json: &str) -> Result<String, JsValue> {
        let summary: MusicPackageSummary = serde_json::from_str(summary_json)
            .map_err(|e| JsValue::from_str(&format!("Invalid MusicPackageSummary JSON: {e}")))?;
        self.inner.restore_arranger_state(&summary);
        serde_json::to_string(&self.inner.arranger_state())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn unload_arranger_package(&mut self) -> String {
        serde_json::to_string(&self.inner.unload_arranger_package())
            .unwrap_or_else(|_| "{}".to_string())
    }

    pub fn load_music_package_bytes(
        &mut self,
        file_name: &str,
        file_path: &str,
        bytes: &[u8],
    ) -> Result<String, JsValue> {
        let summary = self
            .inner
            .load_music_package_bytes(file_name, file_path, bytes)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&summary).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn load_sty_files_packed(
        &mut self,
        meta_json: &str,
        packed_bytes: &[u8],
    ) -> Result<String, JsValue> {
        let files = unpack_files(meta_json, packed_bytes)?;
        let summary = self
            .inner
            .load_sty_files_bytes(files)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&summary).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn load_kontakt_package_packed(
        &mut self,
        nkm_name: &str,
        nkm_path: &str,
        nkm_bytes: &[u8],
        samples_meta_json: &str,
        samples_packed: &[u8],
        styles_meta_json: &str,
        styles_packed: &[u8],
    ) -> Result<String, JsValue> {
        let sample_vec = unpack_files(samples_meta_json, samples_packed)?;
        let mut samples = HashMap::with_capacity(sample_vec.len());
        for (name, data) in sample_vec {
            samples.insert(name, data);
        }
        let styles = unpack_files(styles_meta_json, styles_packed)?;
        let summary = self
            .inner
            .load_kontakt_package_bytes(nkm_name, nkm_path, nkm_bytes, &samples, &styles)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&summary).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn load_soundfont_bytes(
        &mut self,
        file_name: &str,
        bytes: &[u8],
    ) -> Result<String, JsValue> {
        let summary = self
            .inner
            .load_soundfont_bytes(file_name, bytes.to_vec())
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&summary).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn import_instrument_bytes(
        &mut self,
        file_name: &str,
        bytes: &[u8],
        assign_upper1: bool,
    ) -> Result<String, JsValue> {
        let summary = self
            .inner
            .import_instrument_bytes(file_name, bytes, assign_upper1)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&summary).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn export_demo_wav_bytes(&self, sample_rate: u32) -> Result<Vec<u8>, JsValue> {
        self.inner
            .export_demo_wav_bytes(sample_rate)
            .map_err(|e| JsValue::from_str(&e))
    }
}
