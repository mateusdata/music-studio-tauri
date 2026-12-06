// AudioWorkletProcessor running the compiled Rust WasmStudioEngine in real time.
// workletPolyfills MUST be imported first so TextDecoder/TextEncoder exist before wasm-bindgen loads.
import "./workletPolyfills";
import { initSync, WasmStudioEngine } from "../wasm-pkg/music_studio_wasm.js";

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean;
}
declare function registerProcessor(
  name: string,
  processorCtor: new () => AudioWorkletProcessor,
): void;
declare const sampleRate: number;

type RpcMessage =
  | { type: "init"; wasmBytes: ArrayBuffer; sampleRate?: number }
  | { type: "note_on"; note: number; velocity: number }
  | { type: "note_off"; note: number }
  | { type: "all_notes_off" }
  | { type: "set_pedal"; pedal: string; value: number }
  | { type: "midi_short"; status: number; d1: number; d2: number }
  | { type: "midi_bytes"; bytes: Uint8Array }
  | { type: "rpc"; id: number; method: string; args?: Record<string, unknown> };

class MusicStudioWorkletProcessor extends AudioWorkletProcessor {
  private engine: WasmStudioEngine | null = null;
  private wasmMemory: WebAssembly.Memory | null = null;
  private framesSinceMeters = 0;
  private heldNotes = new Set<number>();
  private arrangerDirty = false;
  private cachedMemBuf: ArrayBufferLike | null = null;
  private cachedPtrL = 0;
  private cachedPtrR = 0;
  private cachedFrames = 0;
  private cachedViewL: Float32Array | null = null;
  private cachedViewR: Float32Array | null = null;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<RpcMessage>) => {
      this.handleMessage(event.data);
    };
  }

  private emitNoteState(): void {
    this.arrangerDirty = true;
    this.port.postMessage({
      type: "note_state",
      active_notes: Array.from(this.heldNotes),
    });
  }

  private trackMidiShort(status: number, d1: number, d2: number): void {
    const kind = status & 0xf0;
    if (kind === 0x90) {
      if (d2 > 0) this.heldNotes.add(d1 & 0x7f);
      else this.heldNotes.delete(d1 & 0x7f);
      this.emitNoteState();
    } else if (kind === 0x80) {
      this.heldNotes.delete(d1 & 0x7f);
      this.emitNoteState();
    } else if (kind === 0xb0 && (d1 === 120 || d1 === 123)) {
      this.heldNotes.clear();
      this.emitNoteState();
    }
  }

  private handleMessage(msg: RpcMessage): void {
    if (msg.type === "init") {
      try {
        const exports = initSync({ module: msg.wasmBytes });
        this.wasmMemory = exports.memory;
        const sr = msg.sampleRate || (typeof sampleRate === "number" ? sampleRate : 48000);
        this.engine = new WasmStudioEngine(sr);
        this.port.postMessage({
          type: "ready",
          snapshot: JSON.parse(this.engine.snapshot_json()),
          telemetry: JSON.parse(this.engine.telemetry_json()),
          arranger: JSON.parse(this.engine.arranger_state_json()),
        });
      } catch (err) {
        this.port.postMessage({
          type: "init_error",
          error: String(err),
        });
      }
      return;
    }

    const eng = this.engine;
    if (!eng) {
      if (msg.type === "rpc") {
        this.port.postMessage({
          type: "rpc_result",
          id: msg.id,
          error: "Motor Wasm ainda não inicializado",
        });
      }
      return;
    }

    switch (msg.type) {
      case "note_on":
        eng.note_on(msg.note, msg.velocity);
        if (msg.velocity > 0) this.heldNotes.add(msg.note & 0x7f);
        else this.heldNotes.delete(msg.note & 0x7f);
        this.emitNoteState();
        return;
      case "note_off":
        eng.note_off(msg.note);
        this.heldNotes.delete(msg.note & 0x7f);
        this.emitNoteState();
        return;
      case "all_notes_off":
        eng.all_notes_off();
        this.heldNotes.clear();
        this.emitNoteState();
        return;
      case "set_pedal":
        eng.set_pedal(msg.pedal, msg.value);
        return;
      case "midi_short":
        eng.process_midi_short(msg.status, msg.d1, msg.d2);
        this.trackMidiShort(msg.status, msg.d1, msg.d2);
        return;
      case "midi_bytes":
        eng.process_midi_bytes(msg.bytes);
        if (msg.bytes.length >= 2) {
          this.trackMidiShort(msg.bytes[0], msg.bytes[1], msg.bytes[2] ?? 0);
        }
        return;
      case "rpc":
        this.handleRpc(eng, msg.id, msg.method, msg.args ?? {});
        return;
    }
  }

  private handleRpc(
    eng: WasmStudioEngine,
    id: number,
    method: string,
    args: Record<string, unknown>,
  ): void {
    try {
      let result: unknown = undefined;
      switch (method) {
        case "get_engine_snapshot":
          result = JSON.parse(eng.snapshot_json());
          break;
        case "get_telemetry":
          result = JSON.parse(eng.telemetry_json());
          break;
        case "get_arranger_state":
          result = JSON.parse(eng.arranger_state_json());
          break;
        case "update_engine_params":
          eng.update_params_json(JSON.stringify(args.params));
          break;
        case "update_midi_config":
          eng.update_midi_config_json(JSON.stringify(args.config));
          break;
        case "select_instrument":
          result = JSON.parse(eng.select_instrument(String(args.instrumentId)));
          break;
        case "select_preset":
          result = JSON.parse(eng.select_preset(String(args.presetId)));
          break;
        case "morph_presets":
          result = JSON.parse(
            eng.morph_presets(String(args.presetAId), String(args.presetBId), Number(args.t)),
          );
          break;
        case "save_user_preset_cmd":
          result = JSON.parse(
            eng.save_user_preset(String(args.name), String(args.category)),
          );
          break;
        case "play_test_chord":
          eng.play_test_chord();
          break;
        case "play_demo_midi":
          result = JSON.parse(eng.play_demo_midi());
          break;
        case "stop_midi_transport":
          result = JSON.parse(eng.stop_midi_transport());
          break;
        case "toggle_midi_record":
          result = JSON.parse(eng.toggle_midi_record());
          break;
        case "play_recorded_midi":
          result = JSON.parse(eng.play_recorded_midi());
          break;
        case "set_midi_playback_speed":
          result = JSON.parse(eng.set_midi_playback_speed(Number(args.speed)));
          break;
        case "arm_midi_cc_learn":
          result = eng.arm_midi_cc_learn(
            args.paramPath === null || args.paramPath === undefined
              ? undefined
              : String(args.paramPath),
          ) ?? null;
          break;
        case "set_arranger_section":
          result = JSON.parse(
            eng.set_arranger_section(String(args.sectionName), Boolean(args.immediate)),
          );
          break;
        case "set_arranger_transport":
          result = JSON.parse(
            eng.set_arranger_transport(
              Boolean(args.playing),
              args.syncStart === null || args.syncStart === undefined
                ? undefined
                : Boolean(args.syncStart),
              args.bpm === null || args.bpm === undefined ? undefined : Number(args.bpm),
              args.autoFill === null || args.autoFill === undefined
                ? undefined
                : Boolean(args.autoFill),
              args.tempoLocked === null || args.tempoLocked === undefined
                ? undefined
                : Boolean(args.tempoLocked),
            ),
          );
          break;
        case "set_arranger_style":
          result = JSON.parse(eng.set_arranger_style(Number(args.styleIndex)));
          break;
        case "set_arranger_keyboard_voice":
          result = JSON.parse(
            eng.set_arranger_keyboard_voice(
              String(args.slot),
              args.instrumentIndex === null || args.instrumentIndex === undefined
                ? undefined
                : Number(args.instrumentIndex),
              args.splitKey === null || args.splitKey === undefined
                ? undefined
                : Number(args.splitKey),
              args.splitEnabled === null || args.splitEnabled === undefined
                ? undefined
                : Boolean(args.splitEnabled),
              args.chordScanLower === null || args.chordScanLower === undefined
                ? undefined
                : Boolean(args.chordScanLower),
              args.chordScanUpper === null || args.chordScanUpper === undefined
                ? undefined
                : Boolean(args.chordScanUpper),
              args.upperOctave === null || args.upperOctave === undefined
                ? undefined
                : Number(args.upperOctave),
              args.transpose === null || args.transpose === undefined
                ? undefined
                : Number(args.transpose),
              args.chordMode === null || args.chordMode === undefined
                ? undefined
                : String(args.chordMode),
            ),
          );
          break;
        case "set_arranger_chord":
          result = JSON.parse(eng.set_arranger_chord(Number(args.rootPc), String(args.quality)));
          break;
        case "set_arranger_track_volume":
          result = JSON.parse(
            eng.set_arranger_track_volume(Number(args.trackIndex), Number(args.volume)),
          );
          break;
        case "set_arranger_track_instrument":
          result = JSON.parse(
            eng.set_arranger_track_instrument(
              Number(args.trackIndex),
              args.instrumentIndex === null || args.instrumentIndex === undefined
                ? undefined
                : Number(args.instrumentIndex),
            ),
          );
          break;
        case "apply_arranger_ots":
          result = JSON.parse(eng.apply_arranger_ots(Number(args.otsIndex)));
          break;
        case "reset_arranger_instruments":
          result = JSON.parse(eng.reset_arranger_instruments());
          break;
        case "restore_arranger_state":
          result = JSON.parse(eng.restore_arranger_state_json(JSON.stringify(args.summary)));
          break;
        case "unload_arranger_package":
          result = JSON.parse(eng.unload_arranger_package());
          break;
        case "load_music_package_bytes":
          result = JSON.parse(
            eng.load_music_package_bytes(
              String(args.fileName),
              String(args.filePath),
              new Uint8Array(args.bytes as ArrayBuffer),
            ),
          );
          break;
        case "load_sty_files_packed":
          result = JSON.parse(
            eng.load_sty_files_packed(
              String(args.metaJson),
              new Uint8Array(args.packedBytes as ArrayBuffer),
            ),
          );
          break;
        case "load_kontakt_package_packed":
          result = JSON.parse(
            eng.load_kontakt_package_packed(
              String(args.nkmName),
              String(args.nkmPath),
              new Uint8Array(args.nkmBytes as ArrayBuffer),
              String(args.samplesMetaJson),
              new Uint8Array(args.samplesPacked as ArrayBuffer),
              String(args.stylesMetaJson),
              new Uint8Array(args.stylesPacked as ArrayBuffer),
            ),
          );
          break;
        case "load_soundfont_bytes":
          result = JSON.parse(
            eng.load_soundfont_bytes(
              String(args.fileName),
              new Uint8Array(args.bytes as ArrayBuffer),
            ),
          );
          break;
        case "import_instrument_bytes":
          result = JSON.parse(
            eng.import_instrument_bytes(
              String(args.fileName),
              new Uint8Array(args.bytes as ArrayBuffer),
              Boolean(args.assignUpper1),
            ),
          );
          break;
        case "export_demo_wav_bytes": {
          const wav = eng.export_demo_wav_bytes(
            Number(args.sampleRate || (typeof sampleRate === "number" ? sampleRate : 48000)),
          );
          const copy = new Uint8Array(wav);
          this.port.postMessage({ type: "rpc_result", id, result: copy.buffer }, [copy.buffer]);
          return;
        }
        default:
          throw new Error(`Unknown worklet RPC method: ${method}`);
      }
      this.port.postMessage({ type: "rpc_result", id, result });
    } catch (err) {
      this.port.postMessage({
        type: "rpc_result",
        id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const outL = out[0];
    const outR = out[1];
    if (!this.engine || !this.wasmMemory) {
      outL.fill(0);
      if (outR) outR.fill(0);
      return true;
    }

    const frames = outL.length;
    this.engine.render_frames(frames);
    // Reuse cached Float32Array views over Wasm linear memory to avoid per-quantum GC jitter.
    const memBuf = this.wasmMemory.buffer;
    const ptrL = this.engine.out_l_ptr();
    const ptrR = this.engine.out_r_ptr();
    if (
      memBuf !== this.cachedMemBuf ||
      ptrL !== this.cachedPtrL ||
      ptrR !== this.cachedPtrR ||
      frames !== this.cachedFrames ||
      !this.cachedViewL ||
      !this.cachedViewR
    ) {
      this.cachedMemBuf = memBuf;
      this.cachedPtrL = ptrL;
      this.cachedPtrR = ptrR;
      this.cachedFrames = frames;
      this.cachedViewL = new Float32Array(memBuf, ptrL, frames);
      this.cachedViewR = new Float32Array(memBuf, ptrR, frames);
    }
    outL.set(this.cachedViewL);
    if (outR) {
      outR.set(this.cachedViewR);
    }

    this.framesSinceMeters += frames;
    if (this.framesSinceMeters >= sampleRate * 0.064) {
      this.framesSinceMeters = 0;
      const sr = this.engine.sample_rate();
      const buf = this.engine.buffer_size();
      const arranger = this.arrangerDirty ? JSON.parse(this.engine.arranger_state_json()) : undefined;
      this.arrangerDirty = false;
      this.port.postMessage({
        type: "meters",
        peak_l: this.engine.peak_l(),
        peak_r: this.engine.peak_r(),
        rms_l: this.engine.rms_l(),
        rms_r: this.engine.rms_r(),
        active_voices: this.engine.active_voices(),
        active_notes: Array.from(this.heldNotes),
        buffer_size: buf,
        sample_rate: sr,
        latency_ms: sr > 0 ? (buf / sr) * 1000 : 0,
        arranger,
      });
    }
    return true;
  }
}

registerProcessor("music-studio-processor", MusicStudioWorkletProcessor);
