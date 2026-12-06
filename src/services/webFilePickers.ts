export interface NamedBinaryFile {
  name: string;
  relativePath: string;
  bytes: ArrayBuffer;
}

export interface PackedBinaryBundle {
  metaJson: string;
  packedBytes: ArrayBuffer;
}

export function packBinaryFiles(files: { name: string; bytes: ArrayBuffer }[]): PackedBinaryBundle {
  let total = 0;
  const meta: { name: string; offset: number; len: number }[] = [];
  for (const f of files) {
    meta.push({ name: f.name, offset: total, len: f.bytes.byteLength });
    total += f.bytes.byteLength;
  }
  const combined = new Uint8Array(total);
  let cursor = 0;
  for (const f of files) {
    combined.set(new Uint8Array(f.bytes), cursor);
    cursor += f.bytes.byteLength;
  }
  return {
    metaJson: JSON.stringify(meta),
    packedBytes: combined.buffer,
  };
}

/**
 * Streams browser `File` objects in small batches directly into a single pre-sized
 * `ArrayBuffer`, avoiding holding both all per-file buffers and the packed buffer
 * in RAM at the same time (critical for large Kontakt `.ncw` sample folders).
 */
export async function packBrowserFilesStreaming(
  files: File[],
  batchSize = 16,
): Promise<PackedBinaryBundle> {
  let total = 0;
  const meta: { name: string; offset: number; len: number }[] = [];
  for (const f of files) {
    meta.push({ name: f.name, offset: total, len: f.size });
    total += f.size;
  }
  const combined = new Uint8Array(total);
  let cursor = 0;
  for (let i = 0; i < files.length; i += batchSize) {
    const slice = files.slice(i, i + batchSize);
    const buffers = await Promise.all(slice.map((f) => f.arrayBuffer()));
    for (let j = 0; j < buffers.length; j++) {
      const view = new Uint8Array(buffers[j]);
      const expected = meta[i + j].len;
      const copyLen = Math.min(view.byteLength, expected, combined.byteLength - cursor);
      if (copyLen > 0) {
        combined.set(view.subarray(0, copyLen), cursor);
      }
      meta[i + j].len = copyLen;
      cursor += expected;
    }
  }
  return {
    metaJson: JSON.stringify(meta),
    packedBytes: combined.buffer,
  };
}

const RELATIVE_PATH_SYMBOL = Symbol("piangutecRelativePath");

type FileWithCustomPath = File & {
  webkitRelativePath?: string;
  [RELATIVE_PATH_SYMBOL]?: string;
};

function attachRelativePath(file: File, relativePath: string): File {
  const tagged = file as FileWithCustomPath;
  tagged[RELATIVE_PATH_SYMBOL] = relativePath;
  return tagged;
}

interface FsHandleLike {
  kind: "file" | "directory";
  name: string;
}

interface FsFileHandleLike extends FsHandleLike {
  kind: "file";
  getFile(): Promise<File>;
}

interface FsDirectoryHandleLike extends FsHandleLike {
  kind: "directory";
  values(): AsyncIterableIterator<FsHandleLike>;
}

async function collectDirectoryHandleFiles(
  dirHandle: FsDirectoryHandleLike,
  prefix: string,
  out: File[],
  maxDepth = 8,
): Promise<void> {
  if (maxDepth < 0) return;
  for await (const entry of dirHandle.values()) {
    if (entry.name.startsWith("._") || entry.name === ".DS_Store") continue;
    const rel = `${prefix}/${entry.name}`;
    if (entry.kind === "file") {
      try {
        const file = await (entry as FsFileHandleLike).getFile();
        out.push(attachRelativePath(file, rel));
      } catch {
        // Ignore unreadable system/locked files inside a directory tree.
      }
    } else if (entry.kind === "directory") {
      await collectDirectoryHandleFiles(entry as FsDirectoryHandleLike, rel, out, maxDepth - 1);
    }
  }
}

function openFileInput(options: {
  accept?: string;
  multiple?: boolean;
  directory?: boolean;
}): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.style.display = "none";
    if (options.accept) input.accept = options.accept;
    if (options.multiple) input.multiple = true;
    if (options.directory) {
      input.setAttribute("webkitdirectory", "");
      input.setAttribute("directory", "");
      input.multiple = true;
    }

    let settled = false;
    const finish = (files: File[] | null) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("focus", handleFocus);
      input.remove();
      resolve(files);
    };

    // Only use the focus-cancel heuristic for regular file pickers, NEVER for
    // webkitdirectory: Chrome fires window.focus while showing the secondary
    // "Upload X files?" confirmation and while scanning large sample folders.
    const handleFocus = () => {
      if (options.directory) return;
      window.setTimeout(() => {
        if (!settled) {
          const list = input.files ? Array.from(input.files) : [];
          finish(list.length > 0 ? list : null);
        }
      }, 350);
    };

    input.addEventListener("change", () => {
      const list = input.files ? Array.from(input.files) : [];
      finish(list.length > 0 ? list : null);
    });
    input.addEventListener("cancel", () => finish(null));
    if (!options.directory) {
      window.addEventListener("focus", handleFocus);
    }

    document.body.appendChild(input);
    input.click();
  });
}

export async function pickBrowserFiles(accept: string, multiple = false): Promise<File[] | null> {
  return openFileInput({ accept, multiple });
}

export async function pickBrowserDirectory(): Promise<File[] | null> {
  const showDirPicker = (
    window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: "read" | "readwrite" }) => Promise<FsDirectoryHandleLike>;
    }
  ).showDirectoryPicker;

  if (typeof showDirPicker === "function") {
    try {
      const dirHandle = await showDirPicker({ mode: "read" });
      const files: File[] = [];
      await collectDirectoryHandleFiles(dirHandle, dirHandle.name, files);
      return files;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return null;
      }
      // Fall back to <input webkitdirectory> if File System Access API is blocked/unsupported.
    }
  }
  return openFileInput({ directory: true, multiple: true });
}

export function getRelativePath(file: File): string {
  const tagged = file as FileWithCustomPath;
  const custom = tagged[RELATIVE_PATH_SYMBOL];
  if (custom && custom.length > 0) {
    return custom.replace(/\\/g, "/");
  }
  const rel = tagged.webkitRelativePath;
  return rel && rel.length > 0 ? rel.replace(/\\/g, "/") : file.name;
}

export function extractRootFolderName(files: File[], fallback = "Pasta importada"): string {
  for (const f of files) {
    const rel = getRelativePath(f);
    const parts = rel.split("/").filter(Boolean);
    if (parts.length >= 2) {
      return parts[0];
    }
  }
  return fallback;
}

export interface DiscoveredKontaktBundle {
  nkmFile: File;
  nkmRelPath: string;
  folderDir: string;
  sampleFiles: File[];
  styleFiles: File[];
}

function isStyExt(name: string): boolean {
  return /\.(sty|prs|sst|bcs)$/i.test(name);
}

function isSampleExt(name: string): boolean {
  return /\.(ncw|wav)$/i.test(name);
}

function parentDir(relPath: string): string {
  const idx = relPath.lastIndexOf("/");
  return idx >= 0 ? relPath.slice(0, idx) : "";
}

/**
 * Groups `.nkm`/`.nki` files inside a selected directory with their companion
 * `.ncw`/`.wav` samples and `.STY` rhythm files (supports nested multi-rhythm folders).
 * Per directory, prefers `.nkm` when present and falls back to `.nki` otherwise.
 */
export function discoverKontaktBundlesInFiles(files: File[]): DiscoveredKontaktBundle[] {
  const validFiles = files.filter((f) => !f.name.startsWith("._"));

  const nkmByDir = new Map<string, File[]>();
  const nkiByDir = new Map<string, File[]>();
  for (const f of validFiles) {
    const dir = parentDir(getRelativePath(f));
    if (/\.nkm$/i.test(f.name)) {
      const list = nkmByDir.get(dir) ?? [];
      list.push(f);
      nkmByDir.set(dir, list);
    } else if (/\.nki$/i.test(f.name)) {
      const list = nkiByDir.get(dir) ?? [];
      list.push(f);
      nkiByDir.set(dir, list);
    }
  }

  const candidates: File[] = [];
  const allDirs = new Set([...nkmByDir.keys(), ...nkiByDir.keys()]);
  for (const dir of allDirs) {
    const nkms = nkmByDir.get(dir);
    if (nkms && nkms.length > 0) {
      candidates.push(...nkms);
    } else {
      const nkis = nkiByDir.get(dir);
      if (nkis && nkis.length > 0) {
        candidates.push(...nkis);
      }
    }
  }

  const bundles: DiscoveredKontaktBundle[] = [];
  for (const nkmFile of candidates) {
    const nkmRelPath = getRelativePath(nkmFile);
    const dir = parentDir(nkmRelPath);
    const parent = parentDir(dir);
    const prefix = dir ? `${dir}/` : "";
    const parentPrefix = parent ? `${parent}/` : "";

    let sampleFiles = validFiles.filter((f) => {
      if (!isSampleExt(f.name)) return false;
      const rel = getRelativePath(f);
      return !prefix || rel.startsWith(prefix);
    });
    if (sampleFiles.length === 0 && parentPrefix) {
      sampleFiles = validFiles.filter((f) => {
        if (!isSampleExt(f.name)) return false;
        return getRelativePath(f).startsWith(parentPrefix);
      });
    }

    let styleFiles = validFiles.filter((f) => {
      if (!isStyExt(f.name)) return false;
      const rel = getRelativePath(f);
      return parentDir(rel) === dir || (prefix && rel.startsWith(prefix));
    });
    if (styleFiles.length === 0 && parent) {
      styleFiles = validFiles.filter((f) => {
        if (!isStyExt(f.name)) return false;
        return parentDir(getRelativePath(f)) === parent;
      });
    }

    bundles.push({
      nkmFile,
      nkmRelPath,
      folderDir: dir || nkmFile.name,
      sampleFiles,
      styleFiles,
    });
  }

  bundles.sort((a, b) => {
    const aHasSty = a.styleFiles.length > 0 ? 0 : 1;
    const bHasSty = b.styleFiles.length > 0 ? 0 : 1;
    if (aHasSty !== bHasSty) return aHasSty - bHasSty;
    return a.nkmFile.name.toLowerCase().localeCompare(b.nkmFile.name.toLowerCase());
  });
  return bundles;
}

export function triggerWavDownload(bytes: ArrayBuffer, filename: string): void {
  const blob = new Blob([bytes], { type: "audio/wav" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
