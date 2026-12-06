// @ts-ignore Node built-in used only inside Vitest Node test runner
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { initSync, sha256_hex, WasmStudioEngine } from "../../src/wasm-pkg/music_studio_wasm.js";

describe("Real Rust WasmStudioEngine parity & DSP verification", () => {
  beforeAll(() => {
    const wasmBytes = readFileSync("src/wasm-pkg/music_studio_wasm_bg.wasm");
    initSync({ module: wasmBytes });
  });

  it("renders audible, finite stereo physical piano + FX audio at 44.1 kHz and 48 kHz", () => {
    for (const sr of [44100, 48000]) {
      const eng = new WasmStudioEngine(sr);
      eng.note_on(60, 96);
      const outL = new Float32Array(512);
      const outR = new Float32Array(512);
      eng.render(outL, outR);

      let peak = 0;
      for (let i = 0; i < 512; i++) {
        expect(Number.isFinite(outL[i])).toBe(true);
        expect(Number.isFinite(outR[i])).toBe(true);
        peak = Math.max(peak, Math.abs(outL[i]), Math.abs(outR[i]));
      }
      expect(peak).toBeGreaterThan(0.001);

      const telemetry = JSON.parse(eng.telemetry_json());
      expect(telemetry.sample_rate).toBe(sr);
      expect(telemetry.buffer_size).toBe(512);
      expect(telemetry.active_voices).toBeGreaterThan(0);
      eng.free();
    }
  });

  it("maintains block-partition numerical parity (128 vs 512 frames) at 44.1 and 48 kHz", () => {
    for (const sr of [44100, 48000]) {
      const eng128 = new WasmStudioEngine(sr);
      const eng512 = new WasmStudioEngine(sr);
      eng128.note_on(64, 90);
      eng512.note_on(64, 90);

      const total = 2048;
      const l128 = new Float32Array(total);
      const r128 = new Float32Array(total);
      for (let off = 0; off < total; off += 128) {
        const sl = new Float32Array(128);
        const srBuf = new Float32Array(128);
        eng128.render(sl, srBuf);
        l128.set(sl, off);
        r128.set(srBuf, off);
      }

      const l512 = new Float32Array(total);
      const r512 = new Float32Array(total);
      for (let off = 0; off < total; off += 512) {
        const sl = new Float32Array(512);
        const srBuf = new Float32Array(512);
        eng512.render(sl, srBuf);
        l512.set(sl, off);
        r512.set(srBuf, off);
      }

      let maxDiff = 0;
      for (let i = 0; i < total; i++) {
        maxDiff = Math.max(maxDiff, Math.abs(l128[i] - l512[i]), Math.abs(r128[i] - r512[i]));
      }
      expect(maxDiff).toBeLessThan(1e-4);

      eng128.free();
      eng512.free();
    }
  });

  it("processes raw MIDI bytes, pedals, CC Learn, presets, morphing, and offline WAV export", () => {
    const eng = new WasmStudioEngine(48000);
    const snap = JSON.parse(eng.snapshot_json());
    expect(snap.instruments.length).toBeGreaterThanOrEqual(60);
    expect(snap.presets.length).toBeGreaterThanOrEqual(300);

    // CC Learn + Sustain pedal
    eng.arm_midi_cc_learn("reverb.mix");
    eng.process_midi_bytes(new Uint8Array([0xb0, 74, 127]));
    eng.process_midi_bytes(new Uint8Array([0xb0, 64, 127]));
    const updatedSnap = JSON.parse(eng.snapshot_json());
    expect(updatedSnap.params.reverb.mix).toBeCloseTo(1.0, 2);
    const telemetry = JSON.parse(eng.telemetry_json());
    expect(telemetry.pedals.sustain).toBeCloseTo(1.0, 2);

    // Morph A/B + Save User Preset
    const presetA = snap.presets[0].id;
    const presetB = snap.presets[1].id;
    const morphed = JSON.parse(eng.morph_presets(presetA, presetB, 0.5));
    expect(typeof morphed.volume_db).toBe("number");
    const saved = JSON.parse(eng.save_user_preset("Web Test Preset", "User"));
    expect(saved.name).toBe("Web Test Preset");
    expect(saved.is_factory).toBe(false);

    // Offline WAV export (RIFF/WAVE 32-bit float)
    const wav = eng.export_demo_wav_bytes(44100);
    expect(wav.byteLength).toBeGreaterThan(44);
    expect(String.fromCharCode(wav[0], wav[1], wav[2], wav[3])).toBe("RIFF");
    expect(String.fromCharCode(wav[8], wav[9], wav[10], wav[11])).toBe("WAVE");

    // SHA-256 helper matches deterministic hex length
    expect(sha256_hex(new Uint8Array([1, 2, 3]))).toHaveLength(64);
    eng.free();
  });

  it("reports explicit errors for invalid assets without silent timbre substitution", () => {
    const eng = new WasmStudioEngine(48000);
    expect(() =>
      eng.load_music_package_bytes("bad.Music", "web://bad.Music", new Uint8Array([0, 1, 2, 3])),
    ).toThrow();
    expect(() =>
      eng.load_soundfont_bytes("bad.sf2", new Uint8Array([0, 1, 2, 3])),
    ).toThrow();
    eng.free();
  });
});
