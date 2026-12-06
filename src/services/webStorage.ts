import type { EngineParams, MidiConfig, MusicPackageSummary, PresetData } from "../types/engine";

const DB_NAME = "music-studio-web-v1";
const DB_VERSION = 1;
const STORE_CONFIG = "config";
const STORE_ASSETS = "assets";
const CONFIG_KEY = "current-setup";

export interface SavedWebConfiguration {
  version: 1;
  saved_at: string;
  params: EngineParams;
  instrument_id: string;
  preset_id: string;
  preset_b_id: string | null;
  midi_config: MidiConfig;
  arranger: MusicPackageSummary;
  active_package_ref: string | null;
  active_soundfont_ref: string | null;
  user_presets: PresetData[];
}

export interface StoredWebAsset {
  id: string;
  name: string;
  kind: "music" | "sty" | "sf2" | "instrument" | "kontakt";
  sha256: string;
  size: number;
  bytes: ArrayBuffer;
  saved_at: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB indisponível neste navegador."));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CONFIG)) {
        db.createObjectStore(STORE_CONFIG);
      }
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        db.createObjectStore(STORE_ASSETS, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Falha ao abrir IndexedDB."));
  });
}

export async function sha256HexBrowser(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const hash = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // Deterministic non-crypto fallback for insecure test contexts
  const bytes = new Uint8Array(buffer);
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return `fnv-${(h >>> 0).toString(16).padStart(8, "0")}-${bytes.length}`;
}

export async function saveWebConfiguration(cfg: SavedWebConfiguration): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CONFIG, "readwrite");
      tx.objectStore(STORE_CONFIG).put(cfg, CONFIG_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        const err = tx.error;
        if (err && err.name === "QuotaExceededError") {
          reject(new Error("Espaço de armazenamento do navegador esgotado (QuotaExceededError)."));
        } else {
          reject(err ?? new Error("Falha ao salvar configuração no navegador."));
        }
      };
    });
  } finally {
    db.close();
  }
}

export async function loadWebConfiguration(): Promise<SavedWebConfiguration | null> {
  const db = await openDb();
  try {
    return await new Promise<SavedWebConfiguration | null>((resolve, reject) => {
      const tx = db.transaction(STORE_CONFIG, "readonly");
      const req = tx.objectStore(STORE_CONFIG).get(CONFIG_KEY);
      req.onsuccess = () => {
        const val = req.result as SavedWebConfiguration | undefined;
        if (!val || val.version !== 1) {
          resolve(null);
        } else {
          resolve(val);
        }
      };
      req.onerror = () => reject(req.error ?? new Error("Falha ao ler configuração salva."));
    });
  } finally {
    db.close();
  }
}

export async function clearWebConfiguration(): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CONFIG, "readwrite");
      tx.objectStore(STORE_CONFIG).delete(CONFIG_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Falha ao limpar configuração salva."));
    });
  } finally {
    db.close();
  }
}

export async function putWebAsset(asset: StoredWebAsset): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, "readwrite");
      tx.objectStore(STORE_ASSETS).put(asset);
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        const err = tx.error;
        if (err && err.name === "QuotaExceededError") {
          reject(new Error("Cota de armazenamento do navegador excedida ao salvar asset."));
        } else {
          reject(err ?? new Error("Falha ao salvar asset no IndexedDB."));
        }
      };
    });
  } finally {
    db.close();
  }
}

export async function getWebAsset(id: string): Promise<StoredWebAsset | null> {
  const db = await openDb();
  try {
    return await new Promise<StoredWebAsset | null>((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, "readonly");
      const req = tx.objectStore(STORE_ASSETS).get(id);
      req.onsuccess = () => resolve((req.result as StoredWebAsset | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("Falha ao ler asset do IndexedDB."));
    });
  } finally {
    db.close();
  }
}
