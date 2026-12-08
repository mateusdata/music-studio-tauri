import type { DiscoveredKontaktBundle } from "./webFilePickers";
import { getRelativePath } from "./webFilePickers";
import type { EngineParams, ImportedFolderResult, MidiConfig, MusicPackageSummary, PresetData } from "../types/engine";

const DB_NAME = "music-studio-web-v1";
const DB_VERSION = 3;
const STORE_CONFIG = "config";
const STORE_ASSETS = "assets";
const STORE_FOLDERS = "imported-folders";
const STORE_FOLDER_FILES = "imported-folder-files";
const CONFIG_KEY = "current-setup";
const FOLDER_FILE_BATCH_COUNT = 16;
const FOLDER_FILE_BATCH_BYTES = 32 * 1024 * 1024;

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

export interface PersistedFileRef {
  name: string;
  key: string;
  relPath?: string;
}

export type PersistedWebEntry =
  | { kind: "music"; fileName: string; filePath: string; fileKey: string }
  | { kind: "sty"; fileName: string; filePath: string; fileRefs: PersistedFileRef[] }
  | {
      kind: "kontakt";
      fileName: string;
      filePath: string;
      nkmRef: PersistedFileRef;
      nkmRelPath: string;
      folderDir: string;
      sampleRefs: PersistedFileRef[];
      styleRefs: PersistedFileRef[];
    };

export interface PersistedWebFolder extends Pick<ImportedFolderResult, "folder_path" | "folder_name" | "entries"> {
  schemaVersion: 2;
  mode: WebFolderMode;
  items: PersistedWebEntry[];
  activePath: string;
  soundfontRef?: string;
  savedAt: number;
}

export type LoadedWebFolderRecord =
  | PersistedWebFolder
  | (SavedWebFolder & { schemaVersion?: undefined });

interface StoredFolderFileRecord {
  id: string;
  mode: WebFolderMode;
  name: string;
  file: Blob;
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
      if (!db.objectStoreNames.contains(STORE_FOLDER_FILES)) {
        const filesStore = db.createObjectStore(STORE_FOLDER_FILES, { keyPath: "id" });
        filesStore.createIndex("by_mode", "mode", { unique: false });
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

function requestPersistentStorageBestEffort(): void {
  try {
    const storage = typeof navigator !== "undefined" ? navigator.storage : undefined;
    if (storage && typeof storage.persist === "function") {
      void storage.persist().catch(() => {});
    }
  } catch {
    // Ignore storage persistence permission errors.
  }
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
      tx.onerror = () => reject(tx.error ?? new Error("Falha ao acessar pastas importadas."));
      tx.onabort = () => reject(tx.error ?? new Error("Falha ao acessar pastas importadas."));
    });
  } finally {
    db.close();
  }
}

export function loadWebFolders(): Promise<LoadedWebFolderRecord[]> {
  return accessWebFolders("readonly", (store) => store.getAll());
}

function deleteFolderFilesByModeInDb(db: IDBDatabase, mode?: WebFolderMode): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_FOLDER_FILES, "readwrite");
    const store = tx.objectStore(STORE_FOLDER_FILES);
    if (!mode) {
      store.clear();
    } else {
      const index = store.index("by_mode");
      const req = index.openKeyCursor(IDBKeyRange.only(mode));
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          store.delete(cursor.primaryKey);
          cursor.continue();
        }
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Falha ao remover arquivos da pasta importada."));
    tx.onabort = () => reject(tx.error ?? new Error("Falha ao remover arquivos da pasta importada."));
  });
}

function putFolderFilesBatch(db: IDBDatabase, records: StoredFolderFileRecord[]): Promise<void> {
  if (records.length === 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_FOLDER_FILES, "readwrite");
    const store = tx.objectStore(STORE_FOLDER_FILES);
    for (const rec of records) {
      store.put(rec);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => {
      const err = tx.error;
      if (err && err.name === "QuotaExceededError") {
        reject(new Error("Espaço de armazenamento do navegador esgotado ao salvar a pasta."));
      } else {
        reject(err ?? new Error("Falha ao salvar arquivos da pasta no navegador."));
      }
    };
    tx.onabort = () => {
      const err = tx.error;
      if (err && err.name === "QuotaExceededError") {
        reject(new Error("Espaço de armazenamento do navegador esgotado ao salvar a pasta."));
      } else {
        reject(err ?? new Error("Falha ao salvar arquivos da pasta no navegador."));
      }
    };
  });
}

function buildPersistedFolderAndFiles(folder: SavedWebFolder): {
  meta: PersistedWebFolder;
  fileRecords: StoredFolderFileRecord[];
} {
  const uniqueFiles = new Map<string, StoredFolderFileRecord>();
  const registerFile = (relKey: string, name: string, blob: Blob): string => {
    const id = `${folder.mode}::${relKey}`;
    if (!uniqueFiles.has(id)) {
      uniqueFiles.set(id, { id, mode: folder.mode, name, file: blob });
    }
    return id;
  };

  const items: PersistedWebEntry[] = [];
  for (const entry of folder.files) {
    if (entry.kind === "music") {
      const blob: Blob =
        entry.file ?? new Blob([entry.bytes ?? new ArrayBuffer(0)], { type: "application/octet-stream" });
      const fileKey = registerFile(entry.filePath, entry.fileName, blob);
      items.push({
        kind: "music",
        fileName: entry.fileName,
        filePath: entry.filePath,
        fileKey,
      });
    } else if (entry.kind === "sty") {
      const fileRefs: PersistedFileRef[] = entry.files.map((f, idx) => {
        const rel = getRelativePath(f) || `${idx}-${f.name}`;
        return {
          name: f.name,
          relPath: rel,
          key: registerFile(`sty/${entry.filePath}/${rel}`, f.name, f),
        };
      });
      items.push({
        kind: "sty",
        fileName: entry.fileName,
        filePath: entry.filePath,
        fileRefs,
      });
    } else {
      const { bundle } = entry;
      const nkmKey = registerFile(`kontakt/${bundle.nkmRelPath}`, bundle.nkmFile.name, bundle.nkmFile);
      const sampleRefs: PersistedFileRef[] = bundle.sampleFiles.map((f, idx) => {
        const rel = getRelativePath(f) || `${bundle.folderDir}/sample-${idx}-${f.name}`;
        return {
          name: f.name,
          relPath: rel,
          key: registerFile(`kontakt/${rel}`, f.name, f),
        };
      });
      const styleRefs: PersistedFileRef[] = bundle.styleFiles.map((f, idx) => {
        const rel = getRelativePath(f) || `${bundle.folderDir}/style-${idx}-${f.name}`;
        return {
          name: f.name,
          relPath: rel,
          key: registerFile(`kontakt/${rel}`, f.name, f),
        };
      });
      items.push({
        kind: "kontakt",
        fileName: entry.fileName,
        filePath: entry.filePath,
        nkmRef: { name: bundle.nkmFile.name, key: nkmKey, relPath: bundle.nkmRelPath },
        nkmRelPath: bundle.nkmRelPath,
        folderDir: bundle.folderDir,
        sampleRefs,
        styleRefs,
      });
    }
  }

  return {
    meta: {
      schemaVersion: 2,
      mode: folder.mode,
      folder_path: folder.folder_path,
      folder_name: folder.folder_name,
      entries: folder.entries,
      items,
      activePath: folder.activePath,
      soundfontRef: folder.soundfontRef,
      savedAt: folder.savedAt,
    },
    fileRecords: [...uniqueFiles.values()],
  };
}

export async function saveWebFolder(folder: SavedWebFolder): Promise<void> {
  requestPersistentStorageBestEffort();
  const { meta, fileRecords } = buildPersistedFolderAndFiles(folder);
  const db = await openDb();
  try {
    await deleteFolderFilesByModeInDb(db, folder.mode);

    let batch: StoredFolderFileRecord[] = [];
    let batchBytes = 0;
    for (const rec of fileRecords) {
      const size = rec.file.size;
      if (
        batch.length > 0 &&
        (batch.length >= FOLDER_FILE_BATCH_COUNT || batchBytes + size > FOLDER_FILE_BATCH_BYTES)
      ) {
        await putFolderFilesBatch(db, batch);
        batch = [];
        batchBytes = 0;
      }
      batch.push(rec);
      batchBytes += size;
    }
    if (batch.length > 0) {
      await putFolderFilesBatch(db, batch);
    }

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FOLDERS, "readwrite");
      tx.objectStore(STORE_FOLDERS).put(meta);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Falha ao salvar metadados da pasta importada."));
      tx.onabort = () => reject(tx.error ?? new Error("Falha ao salvar metadados da pasta importada."));
    });
  } finally {
    db.close();
  }
}

export async function updateWebFolderActivePath(mode: WebFolderMode, activePath: string): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FOLDERS, "readwrite");
      const store = tx.objectStore(STORE_FOLDERS);
      const req = store.get(mode);
      req.onsuccess = () => {
        const existing = req.result as LoadedWebFolderRecord | undefined;
        if (existing) {
          store.put({ ...existing, activePath, savedAt: Date.now() });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Falha ao atualizar ritmo ativo da pasta."));
      tx.onabort = () => reject(tx.error ?? new Error("Falha ao atualizar ritmo ativo da pasta."));
    });
  } finally {
    db.close();
  }
}

export async function readWebFolderFiles(keys: string[]): Promise<Map<string, File>> {
  const uniqueKeys = [...new Set(keys)];
  const out = new Map<string, File>();
  if (uniqueKeys.length === 0) return out;
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FOLDER_FILES, "readonly");
      const store = tx.objectStore(STORE_FOLDER_FILES);
      for (const key of uniqueKeys) {
        const req = store.get(key);
        req.onsuccess = () => {
          const rec = req.result as StoredFolderFileRecord | undefined;
          if (!rec) return;
          const file =
            typeof File !== "undefined" && rec.file instanceof File
              ? rec.file
              : new File([rec.file], rec.name, { type: rec.file.type || "application/octet-stream" });
          out.set(key, file);
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Falha ao ler arquivos da pasta importada."));
      tx.onabort = () => reject(tx.error ?? new Error("Falha ao ler arquivos da pasta importada."));
    });
    return out;
  } finally {
    db.close();
  }
}

export async function deleteWebFolders(
  mode: WebFolderMode | undefined,
  removedPaths: ReadonlySet<string>,
): Promise<void> {
  const db = await openDb();
  try {
    await deleteFolderFilesByModeInDb(db, mode);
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
