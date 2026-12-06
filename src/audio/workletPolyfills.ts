// Must be imported BEFORE wasm-bindgen generated JS in AudioWorkletGlobalScope,
// because browsers do not expose TextDecoder/TextEncoder in AudioWorkletGlobalScope.
if (typeof globalThis.TextDecoder === "undefined") {
  class MiniTextDecoder {
    readonly encoding = "utf-8";
    readonly fatal = false;
    readonly ignoreBOM = true;

    constructor(_label?: string, _options?: TextDecoderOptions) {}

    decode(input?: ArrayBufferView | ArrayBuffer): string {
      if (!input) return "";
      const bytes =
        input instanceof ArrayBuffer
          ? new Uint8Array(input)
          : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
      let out = "";
      let i = 0;
      while (i < bytes.length) {
        const c = bytes[i++];
        if (c < 0x80) {
          out += String.fromCharCode(c);
        } else if (c < 0xe0) {
          const c2 = bytes[i++] & 0x3f;
          out += String.fromCharCode(((c & 0x1f) << 6) | c2);
        } else if (c < 0xf0) {
          const c2 = bytes[i++] & 0x3f;
          const c3 = bytes[i++] & 0x3f;
          out += String.fromCharCode(((c & 0x0f) << 12) | (c2 << 6) | c3);
        } else {
          const c2 = bytes[i++] & 0x3f;
          const c3 = bytes[i++] & 0x3f;
          const c4 = bytes[i++] & 0x3f;
          const cp = (((c & 0x07) << 18) | (c2 << 12) | (c3 << 6) | c4) - 0x10000;
          out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
        }
      }
      return out;
    }
  }
  (globalThis as unknown as { TextDecoder: typeof MiniTextDecoder }).TextDecoder = MiniTextDecoder;
}

if (typeof globalThis.TextEncoder === "undefined") {
  class MiniTextEncoder {
    readonly encoding = "utf-8";

    encode(str = ""): Uint8Array {
      const out: number[] = [];
      for (let i = 0; i < str.length; i++) {
        let cp = str.charCodeAt(i);
        if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < str.length) {
          const next = str.charCodeAt(++i);
          cp = 0x10000 + ((cp - 0xd800) << 10) + (next - 0xdc00);
        }
        if (cp < 0x80) {
          out.push(cp);
        } else if (cp < 0x800) {
          out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
        } else if (cp < 0x10000) {
          out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        } else {
          out.push(
            0xf0 | (cp >> 18),
            0x80 | ((cp >> 12) & 0x3f),
            0x80 | ((cp >> 6) & 0x3f),
            0x80 | (cp & 0x3f),
          );
        }
      }
      return new Uint8Array(out);
    }

    encodeInto(source: string, destination: Uint8Array): { read: number; written: number } {
      const encoded = this.encode(source);
      const len = Math.min(encoded.length, destination.length);
      destination.set(encoded.subarray(0, len));
      return { read: source.length, written: len };
    }
  }
  (globalThis as unknown as { TextEncoder: typeof MiniTextEncoder }).TextEncoder = MiniTextEncoder;
}
