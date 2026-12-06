import type { MidiPortInfo } from "../types/engine";

interface WebMidiInputLike {
  id: string;
  name?: string | null;
  state?: string;
  onmidimessage: ((event: { data?: Uint8Array | null }) => void) | null;
}

interface WebMidiAccessLike {
  inputs: Map<string, WebMidiInputLike>;
  onstatechange: (() => void) | null;
}

export class WebMidiController {
  private access: WebMidiAccessLike | null = null;
  private accessRequest: Promise<WebMidiAccessLike | null> | null = null;
  private preferredPortName: string | null = null;
  private activeInput: WebMidiInputLike | null = null;
  private activePortName: string | null = null;
  private onBytes: (bytes: Uint8Array) => void;
  private onStatusChange?: (connected: boolean, portName: string | null) => void;
  private permissionError: string | null = null;

  constructor(
    onBytes: (bytes: Uint8Array) => void,
    onStatusChange?: (connected: boolean, portName: string | null) => void,
  ) {
    this.onBytes = onBytes;
    this.onStatusChange = onStatusChange;
  }

  private async ensureAccess(): Promise<WebMidiAccessLike | null> {
    if (this.access) return this.access;
    this.accessRequest ??= this.requestAccess().finally(() => {
      this.accessRequest = null;
    });
    return this.accessRequest;
  }

  private async requestAccess(): Promise<WebMidiAccessLike | null> {
    const nav = typeof navigator !== "undefined" ? (navigator as unknown as {
      requestMIDIAccess?: (opts?: { sysex?: boolean }) => Promise<WebMidiAccessLike>;
    }) : null;
    if (!nav || typeof nav.requestMIDIAccess !== "function") {
      this.permissionError = "Web MIDI API não suportada neste navegador.";
      return null;
    }
    try {
      const access = await nav.requestMIDIAccess({ sysex: false });
      this.access = access;
      this.permissionError = null;
      access.onstatechange = () => this.refreshConnection();
      this.refreshConnection();
      return access;
    } catch (err) {
      this.permissionError = `Permissão Web MIDI recusada ou indisponível: ${String(err)}`;
      return null;
    }
  }

  private findInputByName(name: string): WebMidiInputLike | null {
    if (!this.access) return null;
    for (const input of this.access.inputs.values()) {
      if (input.state !== "disconnected" && (input.name || input.id) === name) {
        return input;
      }
    }
    for (const input of this.access.inputs.values()) {
      if (input.state !== "disconnected" && (input.name || input.id).includes(name)) {
        return input;
      }
    }
    return null;
  }

  private refreshConnection(): void {
    const input = this.preferredPortName ? this.findInputByName(this.preferredPortName) : null;
    if (input === this.activeInput) return;
    if (input) this.bindInput(input);
    else this.unbindInput();
  }

  private bindInput(input: WebMidiInputLike): void {
    if (this.activeInput && this.activeInput !== input) {
      this.activeInput.onmidimessage = null;
    }
    this.activeInput = input;
    this.activePortName = input.name || input.id;
    const connectedAt = performance.now();
    input.onmidimessage = (event) => {
      const data = event.data;
      if (!data || data.length === 0) return;
      // Same 250ms connect grace period as desktop to drop stale buffered NoteOn bytes.
      const isNoteOn = (data[0] & 0xf0) === 0x90 && (data[2] ?? 0) > 0;
      if (isNoteOn && performance.now() - connectedAt < 250) {
        return;
      }
      this.onBytes(data);
    };
    this.onStatusChange?.(true, this.activePortName);
  }

  private unbindInput(): void {
    if (this.activeInput) {
      this.activeInput.onmidimessage = null;
      this.activeInput = null;
    }
    this.activePortName = null;
    this.onStatusChange?.(false, null);
  }

  async listDevices(): Promise<MidiPortInfo[]> {
    const access = await this.ensureAccess();
    if (!access) return [];
    const ports: MidiPortInfo[] = [];
    let idx = 0;
    for (const input of access.inputs.values()) {
      ports.push({
        index: idx++,
        name: input.name || input.id,
      });
    }
    return ports;
  }

  async restorePort(portName: string): Promise<void> {
    this.preferredPortName = portName;
    await this.ensureAccess();
    this.refreshConnection();
  }

  async connect(portName: string): Promise<string> {
    if (!portName) {
      this.preferredPortName = null;
      this.refreshConnection();
      return "";
    }
    const access = await this.ensureAccess();
    if (!access) {
      throw new Error(this.permissionError ?? "Web MIDI indisponível neste navegador.");
    }
    const input = this.findInputByName(portName);
    if (!input) {
      throw new Error(`Porta MIDI '${portName}' não encontrada.`);
    }
    this.preferredPortName = input.name || input.id;
    this.refreshConnection();
    return this.preferredPortName;
  }

  getConnectedPort(): string | null {
    return this.activePortName;
  }
}
