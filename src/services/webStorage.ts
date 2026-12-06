import type { DiscoveredKontaktBundle } from "./webFilePickers";
import type { EngineParams, ImportedFolderResult, MidiConfig, MusicPackageSummary, PresetData } from "../types/engine";

const DB_NAME = "music-studio-web-v1";
const DB_VERSION = 2;
const STORE_CONFIG = "config";
const STORE_ASSETS = "assets";
const STORE_FOLDERS = "imported-folders";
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

export type WebFolderMode = "music_studio" | "kontakt";

export type StoredWebEntry =
  | { kind: "music"; fileName: string; filePath: string; file?: File; bytes?: ArrayBuffer }
  | { kind: "sty"; fileName: string; filePath: string; files: File[] }
  | { kind: "kontakt"; fileName: string; filePath: string; bundle: DiscoveredKontaktBundle };

export interface SavedWebFolder extends Pick<ImportedFolderResult, "folder_path" | "folder_name" | "entries"> {
  mode: WebFolderMode;
  files: StoredWebEntry[];
  activePath: string;
  soundfontRef?: string;
  savedAt: number;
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
      if (!db.objectStoreNames.contains(STORE_FOLDERS)) {
        db.createObjectStore(STORE_FOLDERS, { keyPath: "mode" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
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

async function accessWebFolders<T>(
  mode: IDBTransactionMode,
  request: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE_FOLDERS, mode);
      const result = request(tx.objectStore(STORE_FOLDERS));
      tx.oncomplete = () => resolve(result.result);
      tx.onabort = () => reject(tx.error ?? new Error("Falha ao acessar pastas importadas."));
    });
  } finally {
    db.close();
  }
}

export function loadWebFolders(): Promise<SavedWebFolder[]> {
  return accessWebFolders("readonly", (store) => store.getAll());
}

export async function saveWebFolder(folder: SavedWebFolder): Promise<void> {
  await accessWebFolders("readwrite", (store) => store.put(folder));
}

export async function deleteWebFolders(
  mode: WebFolderMode | undefined,
  removedPaths: ReadonlySet<string>,
): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_FOLDERS, STORE_CONFIG], "readwrite");
      const folders = tx.objectStore(STORE_FOLDERS);
      if (mode) folders.delete(mode);
      else folders.clear();

      // Older versions could save an imported .Music as part of the setup.
      const config = tx.objectStore(STORE_CONFIG);
      const request = config.get(CONFIG_KEY);
      request.onsuccess = () => {
        const saved = request.result as SavedWebConfiguration | undefined;
        if (saved?.active_package_ref && removedPaths.has(saved.active_package_ref)) {
          config.put({ ...saved, active_package_ref: null }, CONFIG_KEY);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Falha ao limpar pastas importadas."));
      tx.onabort = () => reject(tx.error ?? new Error("Falha ao limpar pastas importadas."));
    });
  } finally {
    db.close();
  }
}
