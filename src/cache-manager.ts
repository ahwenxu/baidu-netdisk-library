import { App, TFile, TFolder, normalizePath } from "obsidian";
import { BaiduFileItem, sanitizeFileName } from "./types";

export interface CacheStats {
  fileCount: number;
  totalBytes: number;
}

export class VaultCacheManager {
  private readonly app: App;
  private readonly getCacheFolder: () => string;

  constructor(app: App, getCacheFolder: () => string) {
    this.app = app;
    this.getCacheFolder = getCacheFolder;
  }

  getCacheRoot(): string {
    const raw = (this.getCacheFolder() || "_baidu_cache").trim();
    return normalizePath(raw.replace(/^\/+|\/+$/g, "") || "_baidu_cache");
  }

  buildCachedPath(item: Pick<BaiduFileItem, "fsId" | "name">): string {
    const root = this.getCacheRoot();
    const safeName = sanitizeFileName(item.name);
    const idPrefix = item.fsId ? `${item.fsId.slice(-8)}_` : "";
    return normalizePath(`${root}/${idPrefix}${safeName}`);
  }

  findCachedFile(item: Pick<BaiduFileItem, "fsId" | "name">): TFile | null {
    const targetPath = this.buildCachedPath(item);
    const existing = this.app.vault.getAbstractFileByPath(targetPath);
    return existing instanceof TFile ? existing : null;
  }

  async ensureFolder(folderPath: string): Promise<void> {
    const norm = normalizePath(folderPath);
    if (!norm || norm === ".") return;
    const parts = norm.split("/");
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      const existing = this.app.vault.getAbstractFileByPath(current);
      if (!existing) {
        await this.app.vault.createFolder(current);
      }
    }
  }

  async saveToCache(item: Pick<BaiduFileItem, "fsId" | "name">, data: ArrayBuffer): Promise<TFile> {
    const root = this.getCacheRoot();
    await this.ensureFolder(root);
    const targetPath = this.buildCachedPath(item);
    const existing = this.app.vault.getAbstractFileByPath(targetPath);
    if (existing instanceof TFile) {
      await this.app.vault.modifyBinary(existing, data);
      return existing;
    }
    return this.app.vault.createBinary(targetPath, data);
  }

  getCacheStats(): CacheStats {
    const root = this.getCacheRoot();
    const folder = this.app.vault.getAbstractFileByPath(root);
    if (!(folder instanceof TFolder)) {
      return { fileCount: 0, totalBytes: 0 };
    }
    let fileCount = 0;
    let totalBytes = 0;
    const walk = (dir: TFolder) => {
      for (const child of dir.children) {
        if (child instanceof TFile) {
          fileCount += 1;
          totalBytes += child.stat.size || 0;
        } else if (child instanceof TFolder) {
          walk(child);
        }
      }
    };
    walk(folder);
    return { fileCount, totalBytes };
  }

  async clearCache(): Promise<CacheStats> {
    const before = this.getCacheStats();
    const root = this.getCacheRoot();
    const folder = this.app.vault.getAbstractFileByPath(root);
    if (!(folder instanceof TFolder)) {
      return before;
    }
    const files: TFile[] = [];
    const walk = (dir: TFolder) => {
      for (const child of dir.children) {
        if (child instanceof TFile) files.push(child);
        else if (child instanceof TFolder) walk(child);
      }
    };
    walk(folder);

    for (const f of files) {
      await this.app.fileManager.trashFile(f);
    }
    return before;
  }
}
