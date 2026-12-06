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

    const handleFocus = () => {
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
    window.addEventListener("focus", handleFocus);

    document.body.appendChild(input);
    input.click();
  });
}

export async function pickBrowserFiles(accept: string, multiple = false): Promise<File[] | null> {
  return openFileInput({ accept, multiple });
}

export async function pickBrowserDirectory(): Promise<File[] | null> {
  return openFileInput({ directory: true, multiple: true });
}

export function getRelativePath(file: File): string {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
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
 * Groups Kontakt `.nkm`/`.nki` files inside a selected directory with their companion
 * `.ncw`/`.wav` samples and `.STY` rhythm files (supports nested multi-rhythm folders).
 */
export function discoverKontaktBundlesInFiles(files: File[]): DiscoveredKontaktBundle[] {
  const validFiles = files.filter((f) => !f.name.startsWith("._"));
  const nkmFiles = validFiles.filter((f) => /\.nkm$/i.test(f.name));
  const candidates =
    nkmFiles.length > 0 ? nkmFiles : validFiles.filter((f) => /\.nki$/i.test(f.name));

  const bundles: DiscoveredKontaktBundle[] = [];
  for (const nkmFile of candidates) {
    const nkmRelPath = getRelativePath(nkmFile);
    const dir = parentDir(nkmRelPath);
    const parent = parentDir(dir);
    const prefix = dir ? `${dir}/` : "";

    const sampleFiles = validFiles.filter((f) => {
      if (!isSampleExt(f.name)) return false;
      const rel = getRelativePath(f);
      return !prefix || rel.startsWith(prefix);
    });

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
