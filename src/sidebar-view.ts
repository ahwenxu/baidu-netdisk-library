import { ItemView, Notice, WorkspaceLeaf } from "obsidian";
import type BaiduNetdiskLibraryPlugin from "./main";
import { BaiduFileItem, formatBytes, formatDate, getParentDir, normalizeNetdiskPath } from "./types";

export const VIEW_TYPE_BAIDU_LIBRARY = "baidu-netdisk-library-view";

function pickFileIcon(item: BaiduFileItem): string {
  if (item.isDir) return "📁";
  const lower = item.name.toLowerCase();
  if (lower.endsWith(".pdf")) return "📕";
  if (lower.endsWith(".md") || lower.endsWith(".txt")) return "📝";
  if (lower.endsWith(".epub") || lower.endsWith(".mobi") || lower.endsWith(".azw3")) return "📚";
  if (lower.endsWith(".doc") || lower.endsWith(".docx") || lower.endsWith(".rtf")) return "📘";
  if (lower.endsWith(".xls") || lower.endsWith(".xlsx") || lower.endsWith(".csv")) return "📊";
  if (item.category === 3) return "🖼️";
  if (item.category === 2) return "🎵";
  if (item.category === 1) return "🎬";
  return "📄";
}

export class BaiduLibrarySidebarView extends ItemView {
  private readonly plugin: BaiduNetdiskLibraryPlugin;
  private currentDir: string;
  private items: BaiduFileItem[] = [];
  private searchQuery = "";
  private searchGlobal = true;
  private isSearchMode = false;
  private loading = false;
  private errorMessage = "";

  private statusBannerEl!: HTMLElement;
  private breadcrumbEl!: HTMLElement;
  private listEl!: HTMLElement;
  private footerEl!: HTMLElement;
  private searchInputEl!: HTMLInputElement;

  constructor(leaf: WorkspaceLeaf, plugin: BaiduNetdiskLibraryPlugin) {
    super(leaf);
    this.plugin = plugin;
    this.currentDir = normalizeNetdiskPath(plugin.settings.defaultRootDir || "/");
  }

  getViewType(): string {
    return VIEW_TYPE_BAIDU_LIBRARY;
  }

  getDisplayText(): string {
    return "百度网盘资料库";
  }

  getIcon(): string {
    return "cloud";
  }

  getCurrentDir(): string {
    return this.currentDir;
  }

  async onOpen(): Promise<void> {
    const container = this.containerEl.children[1] as HTMLElement;
    container.empty();
    container.addClass("bnl-sidebar");

    // 1. Top header
    const header = container.createDiv({ cls: "bnl-header" });
    this.statusBannerEl = header.createDiv({ cls: "bnl-account-badge" });

    const topActions = header.createDiv({ cls: "bnl-header-actions" });
    const exportBtn = topActions.createEl("button", { text: "导出目录", cls: "bnl-mini-btn" });
    exportBtn.title = "导出当前网盘目录为轻量 Markdown 索引，给 AI 省 Token";
    exportBtn.addEventListener("click", () => {
      this.plugin.openExportIndexModal(this.currentDir);
    });

    const refreshBtn = topActions.createEl("button", { text: "刷新", cls: "bnl-mini-btn" });
    refreshBtn.addEventListener("click", () => {
      if (this.isSearchMode && this.searchQuery) {
        void this.runSearch();
      } else {
        void this.loadDirectory(this.currentDir);
      }
    });

    // 2. Search bar
    const searchRow = container.createDiv({ cls: "bnl-search-row" });
    this.searchInputEl = searchRow.createEl("input", {
      type: "search",
      placeholder: "搜索网盘资料（如：胡塞尔、悟真篇）",
      cls: "bnl-search-input",
    });
    this.searchInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        this.searchQuery = this.searchInputEl.value.trim();
        if (this.searchQuery) void this.runSearch();
        else void this.clearSearch();
      }
    });

    const scopeBtn = searchRow.createEl("button", {
      text: "全盘",
      cls: "bnl-mini-btn",
    });
    scopeBtn.title = "切换搜索范围：整个网盘 / 当前目录";
    scopeBtn.addEventListener("click", () => {
      this.searchGlobal = !this.searchGlobal;
      scopeBtn.setText(this.searchGlobal ? "全盘" : "本目录");
    });

    const searchBtn = searchRow.createEl("button", { text: "搜索", cls: "bnl-mini-btn mod-cta" });
    searchBtn.addEventListener("click", () => {
      this.searchQuery = this.searchInputEl.value.trim();
      if (this.searchQuery) void this.runSearch();
      else void this.clearSearch();
    });

    // 3. Breadcrumb bar
    this.breadcrumbEl = container.createDiv({ cls: "bnl-breadcrumbs" });

    // 4. Scrollable file list
    this.listEl = container.createDiv({ cls: "bnl-list" });

    // 5. Footer cache indicator
    this.footerEl = container.createDiv({ cls: "bnl-footer" });

    this.refreshHeaderAndFooter();
    if (this.plugin.client.isConnected()) {
      await this.loadDirectory(this.currentDir);
    } else {
      this.renderDisconnectedState();
    }
  }

  async onClose(): Promise<void> {
    this.containerEl.empty();
  }

  refreshHeaderAndFooter(): void {
    if (!this.statusBannerEl || !this.footerEl) return;

    this.statusBannerEl.empty();
    if (this.plugin.client.isConnected()) {
      const name = this.plugin.settings.userName || "百度网盘已连接";
      this.statusBannerEl.createSpan({ cls: "bnl-dot bnl-dot-ok" });
      this.statusBannerEl.createSpan({ text: name });
    } else {
      this.statusBannerEl.createSpan({ cls: "bnl-dot bnl-dot-off" });
      const link = this.statusBannerEl.createEl("a", { text: "未连接 · 点此设置", href: "#" });
      link.addEventListener("click", (e) => {
        e.preventDefault();
        this.plugin.openSettings();
      });
    }

    this.footerEl.empty();
    const stats = this.plugin.cacheManager.getCacheStats();
    this.footerEl.createSpan({
      text: `本地缓存：${stats.fileCount} 份 (${formatBytes(stats.totalBytes)})`,
    });
    if (stats.fileCount > 0) {
      const clearLink = this.footerEl.createEl("a", {
        text: "一键清理",
        href: "#",
        cls: "bnl-clear-cache-link",
      });
      clearLink.addEventListener("click", async (e) => {
        e.preventDefault();
        await this.plugin.clearCacheWithNotice();
        this.refreshHeaderAndFooter();
        this.renderItems();
      });
    }
  }

  async loadDirectory(dir: string): Promise<void> {
    this.currentDir = normalizeNetdiskPath(dir);
    this.isSearchMode = false;
    this.errorMessage = "";
    this.loading = true;
    this.renderBreadcrumbs();
    this.renderItems();

    try {
      this.items = await this.plugin.client.listDirectoryAll(this.currentDir, 500);
    } catch (err) {
      this.items = [];
      this.errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      this.loading = false;
      this.refreshHeaderAndFooter();
      this.renderBreadcrumbs();
      this.renderItems();
    }
  }

  async runSearch(): Promise<void> {
    const kw = this.searchQuery.trim();
    if (!kw) {
      await this.clearSearch();
      return;
    }
    this.isSearchMode = true;
    this.errorMessage = "";
    this.loading = true;
    this.renderBreadcrumbs();
    this.renderItems();

    try {
      const scopeDir = this.searchGlobal ? "/" : this.currentDir;
      this.items = await this.plugin.client.searchFiles(kw, scopeDir, 1, 60);
    } catch (err) {
      this.items = [];
      this.errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      this.loading = false;
      this.renderBreadcrumbs();
      this.renderItems();
    }
  }

  async clearSearch(): Promise<void> {
    this.searchQuery = "";
    if (this.searchInputEl) this.searchInputEl.value = "";
    this.isSearchMode = false;
    await this.loadDirectory(this.currentDir);
  }

  private renderDisconnectedState(): void {
    this.breadcrumbEl.empty();
    this.listEl.empty();
    const box = this.listEl.createDiv({ cls: "bnl-empty-state" });
    box.createEl("div", { cls: "bnl-empty-title", text: "还没有连接你的百度网盘" });
    box.createEl("p", {
      cls: "bnl-hint",
      text: "只需在设置里填入个人应用的 AppKey / SecretKey 并扫码授权（手机端可用电脑配对码一键导入）。原文件全部留在网盘，不占本地硬盘。",
    });
    const btn = box.createEl("button", { text: "前往插件设置", cls: "mod-cta" });
    btn.addEventListener("click", () => this.plugin.openSettings());
  }

  private renderBreadcrumbs(): void {
    this.breadcrumbEl.empty();
    if (this.isSearchMode) {
      this.breadcrumbEl.createSpan({
        text: `搜索「${this.searchQuery}」（${this.searchGlobal ? "全盘" : this.currentDir}）`,
      });
      const backBtn = this.breadcrumbEl.createEl("a", { text: "返回目录", href: "#", cls: "bnl-crumb-back" });
      backBtn.addEventListener("click", (e) => {
        e.preventDefault();
        void this.clearSearch();
      });
      return;
    }

    const rootCrumb = this.breadcrumbEl.createEl("a", { text: "网盘根目录", href: "#", cls: "bnl-crumb" });
    rootCrumb.addEventListener("click", (e) => {
      e.preventDefault();
      void this.loadDirectory("/");
    });

    if (this.currentDir !== "/") {
      const parts = this.currentDir.split("/").filter(Boolean);
      let acc = "";
      for (const p of parts) {
        acc += `/${p}`;
        const target = acc;
        this.breadcrumbEl.createSpan({ text: " / ", cls: "bnl-crumb-sep" });
        const link = this.breadcrumbEl.createEl("a", { text: p, href: "#", cls: "bnl-crumb" });
        link.addEventListener("click", (e) => {
          e.preventDefault();
          void this.loadDirectory(target);
        });
      }
    }
  }

  private renderItems(): void {
    this.listEl.empty();

    if (!this.plugin.client.isConnected()) {
      this.renderDisconnectedState();
      return;
    }

    if (this.loading) {
      this.listEl.createDiv({ cls: "bnl-empty-state", text: "正在读取百度网盘..." });
      return;
    }

    if (this.errorMessage) {
      const errBox = this.listEl.createDiv({ cls: "bnl-empty-state bnl-error" });
      errBox.createDiv({ text: this.errorMessage });
      const retryBtn = errBox.createEl("button", { text: "重试" });
      retryBtn.addEventListener("click", () => {
        if (this.isSearchMode) void this.runSearch();
        else void this.loadDirectory(this.currentDir);
      });
      return;
    }

    // Parent directory shortcut when browsing subfolder
    if (!this.isSearchMode && this.currentDir !== "/") {
      const upRow = this.listEl.createDiv({ cls: "bnl-item bnl-item-dir" });
      upRow.createSpan({ cls: "bnl-item-icon", text: "↩️" });
      upRow.createSpan({ cls: "bnl-item-name", text: "返回上一级" });
      upRow.addEventListener("click", () => {
        void this.loadDirectory(getParentDir(this.currentDir));
      });
    }

    if (this.items.length === 0) {
      this.listEl.createDiv({
        cls: "bnl-empty-state",
        text: this.isSearchMode ? "没有搜到匹配的资料" : "当前文件夹为空",
      });
      return;
    }

    for (const item of this.items) {
      if (item.isDir) {
        const row = this.listEl.createDiv({ cls: "bnl-item bnl-item-dir" });
        row.createSpan({ cls: "bnl-item-icon", text: pickFileIcon(item) });
        const info = row.createDiv({ cls: "bnl-item-main" });
        info.createDiv({ cls: "bnl-item-name", text: item.name });
        if (this.isSearchMode) {
          info.createDiv({ cls: "bnl-item-meta", text: item.path });
        }
        row.addEventListener("click", () => {
          void this.loadDirectory(item.path);
        });
      } else {
        const cached = Boolean(this.plugin.cacheManager.findCachedFile(item));
        const row = this.listEl.createDiv({ cls: "bnl-item bnl-item-file" });

        const topLine = row.createDiv({ cls: "bnl-file-top" });
        topLine.createSpan({ cls: "bnl-item-icon", text: pickFileIcon(item) });

        const info = topLine.createDiv({ cls: "bnl-item-main" });
        info.createDiv({ cls: "bnl-item-name", text: item.name, title: item.path });
        const metaParts = [formatBytes(item.size)];
        const dStr = formatDate(item.mtime);
        if (dStr) metaParts.push(dStr);
        if (cached) metaParts.push("已缓存");
        if (this.isSearchMode) metaParts.push(getParentDir(item.path));
        info.createDiv({ cls: "bnl-item-meta", text: metaParts.join(" · ") });

        const actions = row.createDiv({ cls: "bnl-file-actions" });

        const onlineBtn = actions.createEl("button", {
          text: "在线预览",
          cls: "bnl-action-btn bnl-action-preview",
        });
        onlineBtn.title = "直接调用百度网盘在线预览（0 下载，电脑端支持框选截图识字做摘录）";
        onlineBtn.addEventListener("click", async () => {
          await this.plugin.openOnlinePreview(item);
        });

        const localBtn = actions.createEl("button", {
          text: cached ? "打开缓存" : "下载本地",
          cls: "bnl-action-btn",
        });
        localBtn.title = cached
          ? "打开已缓存在本地的副本"
          : "备用方式：下载到本地缓存并用 Obsidian 内置阅读器打开";
        localBtn.addEventListener("click", async () => {
          await this.plugin.openNetdiskFile(item);
          this.refreshHeaderAndFooter();
          this.renderItems();
        });

        const cardBtn = actions.createEl("button", {
          text: "建资料卡",
          cls: "bnl-action-btn",
        });
        cardBtn.addEventListener("click", async () => {
          await this.plugin.createKnowledgeCard(item);
        });

        const linkBtn = actions.createEl("button", {
          text: "复制云链",
          cls: "bnl-action-btn",
        });
        linkBtn.addEventListener("click", async () => {
          await this.plugin.copyCloudLink(item);
          new Notice("已复制轻量云链接，直接粘贴到笔记即可");
        });

        const lowerName = item.name.toLowerCase();
        if (lowerName.endsWith(".pdf")) {
          const pdfBtn = actions.createEl("button", {
            text: "转 Markdown",
            cls: "bnl-action-btn mod-cta",
          });
          pdfBtn.addEventListener("click", () => {
            this.plugin.openBaiduPdfConvertModal(item);
          });
        } else if (lowerName.endsWith(".docx") || lowerName.endsWith(".doc")) {
          const wordBtn = actions.createEl("button", {
            text: "转 Markdown",
            cls: "bnl-action-btn mod-cta",
          });
          wordBtn.addEventListener("click", () => {
            this.plugin.openBaiduWordConvertModal(item);
          });
        }
      }
    }
  }
}
