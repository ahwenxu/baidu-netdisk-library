import { Notice, Platform, Plugin, TFile, normalizePath, requestUrl } from "obsidian";
import { BaiduNetdiskClient } from "./baidu-api";
import { VaultCacheManager } from "./cache-manager";
import {
  PROTOCOL_ACTION,
  buildBaiduWebUrl,
  buildCloudLinkMarkdown,
  buildDirectoryIndexMarkdown,
  buildExcerptBlockMarkdown,
  buildKnowledgeCardMarkdown,
  buildStandaloneExcerptCardMarkdown,
  insertExcerptIntoCardMarkdown,
  parseBaiduFileCodeBlock,
} from "./card-generator";
import { ConvertProgressInfo, ConvertTaskController } from "./convert-controller";
import {
  ExcerptCardModal,
  ExcerptSaveInput,
  ExportIndexModal,
  LargeFileConfirmModal,
  PdfConvertModal,
  PdfConvertModalResult,
  WordConvertModal,
  WordConvertModalResult,
} from "./modals";
import { dataUrlToUint8Array, recognizeImageDataUrl } from "./ocr-client";
import { convertPdfBufferToMarkdown } from "./pdf-converter";
import { BaiduOnlinePreviewView, VIEW_TYPE_BAIDU_PREVIEW } from "./preview-view";
import { BaiduLibrarySettingTab } from "./settings-tab";
import { BaiduLibrarySidebarView, VIEW_TYPE_BAIDU_LIBRARY } from "./sidebar-view";
import {
  BaiduFileItem,
  BaiduLibrarySettings,
  DEFAULT_SETTINGS,
  HttpRequestOptions,
  HttpRequester,
  HttpResponse,
  formatBytes,
  getBaseName,
  normalizeNetdiskPath,
  sanitizeFileName,
} from "./types";
import { convertDocxBufferToMarkdown } from "./word-converter";

function isWordFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".docx") || lower.endsWith(".doc");
}

function fmtSeconds(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}

export default class BaiduNetdiskLibraryPlugin extends Plugin {
  settings: BaiduLibrarySettings = { ...DEFAULT_SETTINGS };
  client!: BaiduNetdiskClient;
  cacheManager!: VaultCacheManager;
  private httpAdapter!: HttpRequester;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.httpAdapter = async (opts: HttpRequestOptions): Promise<HttpResponse> => {
      const resp = await requestUrl({
        url: opts.url,
        method: opts.method || "GET",
        headers: opts.headers,
        body: opts.body,
        throw: opts.throw ?? false,
      });
      return {
        status: resp.status,
        text: resp.text,
        arrayBuffer: resp.arrayBuffer,
        headers: resp.headers,
      };
    };

    this.client = new BaiduNetdiskClient(this.httpAdapter, {
      getSettings: () => this.settings,
      saveSettings: () => this.saveSettings(),
    });

    this.cacheManager = new VaultCacheManager(this.app, () => this.settings.cacheFolder);

    // 1. Register Sidebar Explorer View & Online Preview View
    this.registerView(
      VIEW_TYPE_BAIDU_LIBRARY,
      (leaf) => new BaiduLibrarySidebarView(leaf, this)
    );
    this.registerView(
      VIEW_TYPE_BAIDU_PREVIEW,
      (leaf) => new BaiduOnlinePreviewView(leaf, this)
    );

    // 2. Ribbon button
    this.addRibbonIcon("cloud", "打开百度网盘资料库", () => {
      void this.activateSidebarView();
    });

    // 3. Command Palette shortcuts
    this.addCommand({
      id: "open-baidu-library-sidebar",
      name: "打开百度网盘资料库侧边栏",
      callback: () => void this.activateSidebarView(),
    });

    this.addCommand({
      id: "open-baidu-web-preview-home",
      name: "打开百度网盘在线预览标签页（0 下载）",
      callback: () => {
        const rootDir = normalizeNetdiskPath(this.settings.defaultRootDir || "/");
        void this.openOnlinePreview({
          fsId: "",
          path: rootDir,
          name: rootDir === "/" ? "百度网盘" : getBaseName(rootDir),
          isDir: true,
          size: 0,
          mtime: 0,
          category: 6,
        });
      },
    });

    this.addCommand({
      id: "capture-online-preview-excerpt",
      name: "从当前百度在线预览框选截图识字并摘录",
      checkCallback: (checking) => {
        const view = this.findActiveOrOpenPreviewView();
        if (checking) return Boolean(view && Platform.isDesktopApp);
        if (view && Platform.isDesktopApp) {
          void this.app.workspace.revealLeaf(view.leaf);
          view.startCropMode();
        }
        return true;
      },
    });

    this.addCommand({
      id: "export-baidu-directory-index",
      name: "导出轻量百度网盘资料目录（给 AI 省 Token）",
      callback: () => this.openExportIndexModal(),
    });

    this.addCommand({
      id: "convert-active-pdf-to-markdown",
      name: "将当前打开的 PDF 转换为 Markdown 笔记",
      checkCallback: (checking) => {
        const active = this.app.workspace.getActiveFile();
        const isPdf = Boolean(active && active.extension.toLowerCase() === "pdf");
        if (checking) return isPdf;
        if (active && isPdf) {
          this.openLocalPdfConvertModal(active);
        }
        return true;
      },
    });

    this.addCommand({
      id: "convert-active-word-to-markdown",
      name: "将当前打开的 Word (.docx) 转换为 Markdown 笔记",
      checkCallback: (checking) => {
        const active = this.app.workspace.getActiveFile();
        const isWord = Boolean(active && isWordFileName(active.name));
        if (checking) return isWord;
        if (active && isWord) {
          this.openLocalWordConvertModal(active);
        }
        return true;
      },
    });

    this.addCommand({
      id: "clear-baidu-local-cache",
      name: "一键清空百度网盘本地缓存",
      callback: () => void this.clearCacheWithNotice(),
    });

    // 4. Right-click context menu on local PDF & Word files in File Explorer
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFile)) return;
        const ext = file.extension.toLowerCase();
        if (ext === "pdf") {
          menu.addItem((item) => {
            item
              .setTitle("转换为 Markdown 笔记（百度网盘资料库）")
              .setIcon("file-text")
              .onClick(() => {
                this.openLocalPdfConvertModal(file);
              });
          });
        } else if (ext === "docx" || ext === "doc") {
          menu.addItem((item) => {
            item
              .setTitle("将此 Word 转换为 Markdown 笔记（百度网盘资料库）")
              .setIcon("file-text")
              .onClick(() => {
                this.openLocalWordConvertModal(file);
              });
          });
        }
      })
    );

    // 5. Register obsidian://baidu-library protocol handler
    this.registerObsidianProtocolHandler(PROTOCOL_ACTION, async (params) => {
      const fsId = (params.fsid || "").trim();
      const path = normalizeNetdiskPath(params.path || "/");
      const name = (params.name || getBaseName(path)).trim();
      const size = Number(params.size || 0);
      const modeParam = (params.mode || "").trim().toLowerCase();
      const item: BaiduFileItem = {
        fsId,
        path,
        name,
        isDir: false,
        size,
        mtime: 0,
        category: 6,
      };
      const targetMode =
        modeParam === "local" || modeParam === "online"
          ? modeParam
          : this.settings.defaultOpenMode || "online";
      if (targetMode === "local") {
        await this.openNetdiskFile(item);
      } else {
        await this.openOnlinePreview(item);
      }
    });

    // 6. Render ```baidu-file``` cards inside Markdown notes
    this.registerMarkdownCodeBlockProcessor("baidu-file", (source, el) => {
      const parsed = parseBaiduFileCodeBlock(source);
      const item: BaiduFileItem = {
        fsId: parsed.fsId || "",
        path: parsed.path || "/",
        name: parsed.name || getBaseName(parsed.path || "网盘文件"),
        isDir: false,
        size: parsed.size || 0,
        mtime: 0,
        category: 6,
      };
      const cached = Boolean(this.cacheManager.findCachedFile(item));

      const card = el.createDiv({ cls: "bnl-embed-card" });
      const info = card.createDiv({ cls: "bnl-embed-info" });
      info.createDiv({ cls: "bnl-embed-title", text: `☁️ ${item.name}` });
      const metaText = [
        item.path,
        item.size > 0 ? formatBytes(item.size) : "",
        cached ? "已缓存于本地" : "留在网盘（在线预览 0 下载）",
      ]
        .filter(Boolean)
        .join(" · ");
      info.createDiv({ cls: "bnl-embed-meta", text: metaText });

      const btns = card.createDiv({ cls: "bnl-embed-btns" });
      const onlineBtn = btns.createEl("button", {
        text: "☁️ 在线预览",
        cls: "mod-cta",
      });
      onlineBtn.addEventListener("click", () => {
        void this.openOnlinePreview(item);
      });

      const localBtn = btns.createEl("button", {
        text: cached ? "打开本地缓存" : "下载本地看",
      });
      localBtn.addEventListener("click", () => {
        void this.openNetdiskFile(item);
      });

      const lower = item.name.toLowerCase();
      if (lower.endsWith(".pdf")) {
        const pdfBtn = btns.createEl("button", { text: "转 Markdown" });
        pdfBtn.addEventListener("click", () => {
          this.openBaiduPdfConvertModal(item);
        });
      } else if (isWordFileName(lower)) {
        const wordBtn = btns.createEl("button", { text: "转 Markdown" });
        wordBtn.addEventListener("click", () => {
          this.openBaiduWordConvertModal(item);
        });
      }

      const webBtn = btns.createEl("button", { text: "网页版定位" });
      webBtn.addEventListener("click", () => {
        window.open(buildBaiduWebUrl(item.path), "_blank");
      });
    });

    // 7. Settings Tab
    this.addSettingTab(new BaiduLibrarySettingTab(this.app, this));

    // 8. Quietly dock the cloud icon tab in the right sidebar on first enable
    if (typeof this.app.workspace.onLayoutReady === "function") {
      this.app.workspace.onLayoutReady(() => {
        void this.ensureSidebarDockedOnFirstRun();
      });
    }
  }

  onunload(): void {
    // Obsidian automatically cleans up registered views, commands, and processors.
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  hasVisionOcrConfigured(): boolean {
    return Boolean(
      this.settings.ocrEndpoint.trim() &&
        this.settings.ocrApiKey.trim() &&
        this.settings.ocrModel.trim()
    );
  }

  openSettings(): void {
    const settingApi = (
      this.app as unknown as { setting?: { open: () => void; openTabById: (id: string) => void } }
    ).setting;
    if (settingApi && typeof settingApi.open === "function") {
      settingApi.open();
      if (typeof settingApi.openTabById === "function") {
        settingApi.openTabById(this.manifest.id);
      }
      return;
    }
    new Notice("请在 Obsidian 设置 → 第三方插件 → Baidu Netdisk Library 中配置");
  }

  refreshSidebar(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_BAIDU_LIBRARY)) {
      const view = leaf.view;
      if (view instanceof BaiduLibrarySidebarView) {
        view.refreshHeaderAndFooter();
        if (this.client.isConnected()) {
          void view.loadDirectory(view.getCurrentDir());
        }
      }
    }
  }

  async ensureSidebarDockedOnFirstRun(): Promise<void> {
    if (this.settings.hasAutoOpenedSidebar) return;
    const { workspace } = this.app;
    if (workspace.getLeavesOfType(VIEW_TYPE_BAIDU_LIBRARY).length === 0) {
      const rightLeaf = workspace.getRightLeaf(false) || workspace.getRightLeaf(true);
      if (rightLeaf) {
        await rightLeaf.setViewState({ type: VIEW_TYPE_BAIDU_LIBRARY, active: false });
      }
    }
    this.settings.hasAutoOpenedSidebar = true;
    await this.saveSettings();
  }

  async activateSidebarView(): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_BAIDU_LIBRARY)[0];
    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false) || workspace.getRightLeaf(true);
      if (rightLeaf) {
        await rightLeaf.setViewState({ type: VIEW_TYPE_BAIDU_LIBRARY, active: true });
        leaf = rightLeaf;
      }
    }
    if (leaf) {
      await workspace.revealLeaf(leaf);
    }
    if (!this.settings.hasAutoOpenedSidebar) {
      this.settings.hasAutoOpenedSidebar = true;
      await this.saveSettings();
    }
  }

  async openNetdiskFile(item: BaiduFileItem, skipLargeConfirm = false): Promise<void> {
    const cached = this.cacheManager.findCachedFile(item);
    if (cached) {
      await this.app.workspace.getLeaf(false).openFile(cached);
      return;
    }

    if (!this.client.isConnected()) {
      new Notice("请先在「百度网盘资料库」设置里完成授权连接");
      this.openSettings();
      return;
    }

    let resolved: BaiduFileItem;
    const resolvingNotice = new Notice(`正在获取「${item.name}」的网盘信息...`, 0);
    try {
      resolved = await this.client.resolveFileMeta(item.fsId, item.path);
    } catch (err) {
      resolvingNotice.hide();
      new Notice(err instanceof Error ? err.message : String(err));
      return;
    }
    resolvingNotice.hide();

    const limitBytes = Math.max(1, this.settings.maxAutoDownloadMB) * 1024 * 1024;
    if (!skipLargeConfirm && resolved.size > limitBytes) {
      new LargeFileConfirmModal(this.app, resolved, this.settings.maxAutoDownloadMB, () => {
        void this.openNetdiskFile(resolved, true);
      }).open();
      return;
    }

    const dlNotice = new Notice(
      `正在从百度网盘缓存「${resolved.name}」（${formatBytes(resolved.size)}）...`,
      0
    );
    try {
      const { data, meta } = await this.client.downloadFile(resolved);
      const savedFile = await this.cacheManager.saveToCache(meta, data);
      dlNotice.hide();
      new Notice(`已缓存在本地并打开：${meta.name}`);
      await this.app.workspace.getLeaf(false).openFile(savedFile);
      this.refreshSidebar();
    } catch (err) {
      dlNotice.hide();
      new Notice(err instanceof Error ? err.message : String(err));
    }
  }

  openBaiduPdfConvertModal(item: BaiduFileItem): void {
    const cached = this.cacheManager.findCachedFile(item);
    if (!this.client.isConnected() && !cached) {
      new Notice("请先在设置中连接百度网盘");
      this.openSettings();
      return;
    }
    new PdfConvertModal(
      this.app,
      {
        fileName: item.name,
        isRemote: true,
        isCachedLocally: Boolean(cached),
        hasOcrConfigured: this.hasVisionOcrConfigured(),
        defaults: {
          pageRangeExpr: "",
          outputFolder: this.settings.pdfOutputFolder || "PDF转Markdown",
          includePageMarkers: this.settings.pdfIncludePageMarkers,
          includeToc: true,
          deleteTempCache: this.settings.pdfDeleteTempCacheAfterConvert,
          useVisionOcr: false,
        },
      },
      async (opts, controller, onProgress) => {
        await this.convertBaiduPdfToMarkdown(item, opts, controller, onProgress);
      }
    ).open();
  }

  openLocalPdfConvertModal(file: TFile): void {
    new PdfConvertModal(
      this.app,
      {
        fileName: file.name,
        isRemote: false,
        hasOcrConfigured: this.hasVisionOcrConfigured(),
        defaults: {
          pageRangeExpr: "",
          outputFolder: this.settings.pdfOutputFolder || "PDF转Markdown",
          includePageMarkers: this.settings.pdfIncludePageMarkers,
          includeToc: true,
          deleteTempCache: false,
          useVisionOcr: false,
        },
      },
      async (opts, controller, onProgress) => {
        await this.convertLocalPdfToMarkdown(file, opts, controller, onProgress);
      }
    ).open();
  }

  openBaiduWordConvertModal(item: BaiduFileItem): void {
    const cached = this.cacheManager.findCachedFile(item);
    if (!this.client.isConnected() && !cached) {
      new Notice("请先在设置中连接百度网盘");
      this.openSettings();
      return;
    }
    new WordConvertModal(
      this.app,
      {
        fileName: item.name,
        isRemote: true,
        isCachedLocally: Boolean(cached),
        defaults: {
          outputFolder: this.settings.wordOutputFolder || "Word转Markdown",
          includeFootnotes: true,
          deleteTempCache: this.settings.pdfDeleteTempCacheAfterConvert,
        },
      },
      async (opts, controller, onProgress) => {
        await this.convertBaiduWordToMarkdown(item, opts, controller, onProgress);
      }
    ).open();
  }

  openLocalWordConvertModal(file: TFile): void {
    new WordConvertModal(
      this.app,
      {
        fileName: file.name,
        isRemote: false,
        defaults: {
          outputFolder: this.settings.wordOutputFolder || "Word转Markdown",
          includeFootnotes: true,
          deleteTempCache: false,
        },
      },
      async (opts, controller, onProgress) => {
        await this.convertLocalWordToMarkdown(file, opts, controller, onProgress);
      }
    ).open();
  }

  private async fetchBaiduBinaryWithControl(
    item: BaiduFileItem,
    deleteTempCache: boolean,
    controller?: ConvertTaskController,
    onProgress?: (info: ConvertProgressInfo) => void
  ): Promise<{ bytes: ArrayBuffer; meta: BaiduFileItem; downloadMs: number }> {
    const t0 = Date.now();
    await controller?.checkpoint();
    const cached = this.cacheManager.findCachedFile(item);
    if (cached) {
      onProgress?.({
        percent: 16,
        stage: "命中本地缓存，直接读取",
        detail: item.name,
      });
      const bytes = await this.app.vault.readBinary(cached);
      await controller?.checkpoint();
      return { bytes, meta: item, downloadMs: Date.now() - t0 };
    }

    onProgress?.({
      percent: 10,
      stage: "正在从百度网盘拉取文件",
      detail: item.size > 0 ? `${item.name}（${formatBytes(item.size)}，下载中可随时点取消）` : item.name,
      indeterminate: true,
    });
    const dlPromise = this.client.downloadFile(item);
    const dl = controller ? await controller.raceCancel(dlPromise) : await dlPromise;
    await controller?.checkpoint();

    if (!deleteTempCache) {
      await this.cacheManager.saveToCache(dl.meta, dl.data);
    }
    return { bytes: dl.data, meta: dl.meta, downloadMs: Date.now() - t0 };
  }

  async convertBaiduPdfToMarkdown(
    item: BaiduFileItem,
    opts: PdfConvertModalResult,
    controller?: ConvertTaskController,
    onProgress?: (info: ConvertProgressInfo) => void
  ): Promise<TFile> {
    const { bytes, meta, downloadMs } = await this.fetchBaiduBinaryWithControl(
      item,
      opts.deleteTempCache,
      controller,
      onProgress
    );

    const parseStart = Date.now();
    const res = await convertPdfBufferToMarkdown(bytes, meta.name, {
      pageRangeExpr: opts.pageRangeExpr,
      includePageMarkers: opts.includePageMarkers,
      includeToc: opts.includeToc,
      stripIsolatedPageNumbers: true,
      useVisionOcr: opts.useVisionOcr,
      ocrConfig: this.hasVisionOcrConfigured()
        ? {
            endpoint: this.settings.ocrEndpoint,
            apiKey: this.settings.ocrApiKey,
            model: this.settings.ocrModel,
            http: this.httpAdapter,
          }
        : undefined,
      sourceBaiduItem: meta,
      controller,
      onProgressInfo: onProgress,
    });
    const parseMs = Date.now() - parseStart;

    await controller?.checkpoint();
    const saved = await this.saveConvertedMarkdown(
      meta.name,
      opts.outputFolder,
      opts.pageRangeExpr,
      res.markdown
    );

    if (res.likelyScanned && !res.usedVisionOcr) {
      new Notice("已生成笔记，但该 PDF 像是纯扫描版（几乎无内置文字层），可在设置中选配视觉 OCR。");
    } else {
      new Notice(
        `PDF 转 Markdown 完成（${res.convertedPages} 页 · 拉取 ${fmtSeconds(downloadMs)} + 解析 ${fmtSeconds(parseMs)}）：${saved.path}`
      );
    }
    await this.app.workspace.getLeaf(false).openFile(saved);
    this.refreshSidebar();
    return saved;
  }

  async convertLocalPdfToMarkdown(
    file: TFile,
    opts: PdfConvertModalResult,
    controller?: ConvertTaskController,
    onProgress?: (info: ConvertProgressInfo) => void
  ): Promise<TFile> {
    await controller?.checkpoint();
    onProgress?.({ percent: 12, stage: "读取本地 PDF 文件", detail: file.name });
    const pdfBytes = await this.app.vault.readBinary(file);
    await controller?.checkpoint();

    const parseStart = Date.now();
    const res = await convertPdfBufferToMarkdown(pdfBytes, file.name, {
      pageRangeExpr: opts.pageRangeExpr,
      includePageMarkers: opts.includePageMarkers,
      includeToc: opts.includeToc,
      stripIsolatedPageNumbers: true,
      useVisionOcr: opts.useVisionOcr,
      ocrConfig: this.hasVisionOcrConfigured()
        ? {
            endpoint: this.settings.ocrEndpoint,
            apiKey: this.settings.ocrApiKey,
            model: this.settings.ocrModel,
            http: this.httpAdapter,
          }
        : undefined,
      sourceLocalPath: file.path,
      controller,
      onProgressInfo: onProgress,
    });
    const parseMs = Date.now() - parseStart;

    await controller?.checkpoint();
    const saved = await this.saveConvertedMarkdown(
      file.name,
      opts.outputFolder,
      opts.pageRangeExpr,
      res.markdown
    );

    if (res.likelyScanned && !res.usedVisionOcr) {
      new Notice("已生成笔记，但该 PDF 像是纯扫描版（几乎无内置文字层），可在设置中选配视觉 OCR。");
    } else {
      new Notice(`PDF 转 Markdown 完成（${res.convertedPages} 页 · 耗时 ${fmtSeconds(parseMs)}）：${saved.path}`);
    }
    await this.app.workspace.getLeaf(false).openFile(saved);
    return saved;
  }

  async convertBaiduWordToMarkdown(
    item: BaiduFileItem,
    opts: WordConvertModalResult,
    controller?: ConvertTaskController,
    onProgress?: (info: ConvertProgressInfo) => void
  ): Promise<TFile> {
    const { bytes, meta, downloadMs } = await this.fetchBaiduBinaryWithControl(
      item,
      opts.deleteTempCache,
      controller,
      onProgress
    );

    const parseStart = Date.now();
    const res = await convertDocxBufferToMarkdown(bytes, meta.name, {
      sourceBaiduItem: meta,
      includeFootnotes: opts.includeFootnotes,
      controller,
      onProgress,
    });
    const parseMs = Date.now() - parseStart;

    await controller?.checkpoint();
    const saved = await this.saveConvertedMarkdown(meta.name, opts.outputFolder, "", res.markdown);

    new Notice(
      `Word 转 Markdown 完成（拉取 ${fmtSeconds(downloadMs)} + 解析 ${fmtSeconds(parseMs)}）：${saved.path}`
    );
    await this.app.workspace.getLeaf(false).openFile(saved);
    this.refreshSidebar();
    return saved;
  }

  async convertLocalWordToMarkdown(
    file: TFile,
    opts: WordConvertModalResult,
    controller?: ConvertTaskController,
    onProgress?: (info: ConvertProgressInfo) => void
  ): Promise<TFile> {
    await controller?.checkpoint();
    onProgress?.({ percent: 15, stage: "读取本地 Word 文件", detail: file.name });
    const docxBytes = await this.app.vault.readBinary(file);
    await controller?.checkpoint();

    const parseStart = Date.now();
    const res = await convertDocxBufferToMarkdown(docxBytes, file.name, {
      sourceLocalPath: file.path,
      includeFootnotes: opts.includeFootnotes,
      controller,
      onProgress,
    });
    const parseMs = Date.now() - parseStart;

    await controller?.checkpoint();
    const saved = await this.saveConvertedMarkdown(file.name, opts.outputFolder, "", res.markdown);

    new Notice(`Word 转 Markdown 完成（耗时 ${fmtSeconds(parseMs)}）：${saved.path}`);
    await this.app.workspace.getLeaf(false).openFile(saved);
    return saved;
  }

  private async saveConvertedMarkdown(
    sourceFileName: string,
    outputFolder: string,
    pageRangeExpr: string,
    markdown: string
  ): Promise<TFile> {
    const cleanFolder = (outputFolder || "PDF转Markdown").trim().replace(/^\/+|\/+$/g, "");
    if (cleanFolder) {
      await this.cacheManager.ensureFolder(cleanFolder);
    }
    const base = sanitizeFileName(sourceFileName.replace(/\.(pdf|docx?)$/i, "") || sourceFileName);
    const rangeTag = pageRangeExpr.trim()
      ? `_p${sanitizeFileName(pageRangeExpr.trim().replace(/\s+/g, ""))}`
      : "";
    let candidate = normalizePath(
      cleanFolder ? `${cleanFolder}/${base}${rangeTag}.md` : `${base}${rangeTag}.md`
    );

    let suffix = 1;
    while (this.app.vault.getAbstractFileByPath(candidate)) {
      candidate = normalizePath(
        cleanFolder
          ? `${cleanFolder}/${base}${rangeTag}_${suffix}.md`
          : `${base}${rangeTag}_${suffix}.md`
      );
      suffix += 1;
    }

    return this.app.vault.create(candidate, markdown);
  }

  findActiveOrOpenPreviewView(): BaiduOnlinePreviewView | null {
    const activeView = this.app.workspace.getActiveViewOfType(BaiduOnlinePreviewView);
    if (activeView) return activeView;
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_BAIDU_PREVIEW);
    for (const leaf of leaves) {
      if (leaf.view instanceof BaiduOnlinePreviewView) return leaf.view;
    }
    return null;
  }

  async openOnlinePreview(item: BaiduFileItem): Promise<void> {
    if (!Platform.isDesktopApp) {
      window.open(buildBaiduWebUrl(item.path, item.isDir), "_blank");
      new Notice("手机端已为你用浏览器/百度网盘在线打开（0 下载）");
      return;
    }

    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_BAIDU_PREVIEW)[0] || null;
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
    }
    if (!leaf) {
      leaf = workspace.getLeaf(false);
    }
    await leaf.setViewState({
      type: VIEW_TYPE_BAIDU_PREVIEW,
      active: true,
      state: {
        item,
        currentUrl: buildBaiduWebUrl(item.path, item.isDir),
      },
    });
    await workspace.revealLeaf(leaf);
    if (leaf.view instanceof BaiduOnlinePreviewView) {
      await leaf.view.openFile(item);
    }
  }

  async openOrCreateBookCardSideBySide(
    item: BaiduFileItem,
    customBookTitle?: string
  ): Promise<TFile> {
    const cardFile = await this.ensureBookKnowledgeCard(item, customBookTitle);
    const leaf = this.app.workspace.getLeaf("split") || this.app.workspace.getLeaf(false);
    await leaf.openFile(cardFile);
    return cardFile;
  }

  private async ensureBookKnowledgeCard(
    item: BaiduFileItem,
    customBookTitle?: string
  ): Promise<TFile> {
    const folder = (this.settings.cardFolder || "网盘资料卡").trim().replace(/^\/+|\/+$/g, "");
    if (folder) {
      await this.cacheManager.ensureFolder(folder);
    }
    const rawTitle = (customBookTitle || "").trim() || item.name.replace(/\.[^.]+$/, "") || item.name;
    const baseName = sanitizeFileName(rawTitle);
    const targetPath = normalizePath(folder ? `${folder}/${baseName}.md` : `${baseName}.md`);

    const existing = this.app.vault.getAbstractFileByPath(targetPath);
    if (existing instanceof TFile) {
      return existing;
    }

    const cardItem: BaiduFileItem =
      customBookTitle && customBookTitle.trim()
        ? { ...item, name: customBookTitle.trim() }
        : item;
    const content = buildKnowledgeCardMarkdown(cardItem);
    return this.app.vault.create(targetPath, content);
  }

  openExcerptCardModal(opts: {
    item: BaiduFileItem;
    imageDataUrl: string;
    defaultBookTitle: string;
    defaultPageLabel?: string;
    onRememberPageLabel?: (label: string) => void;
  }): void {
    const hasOcr = this.hasVisionOcrConfigured();
    new ExcerptCardModal(this.app, {
      item: opts.item,
      imageDataUrl: opts.imageDataUrl,
      defaultBookTitle: opts.defaultBookTitle,
      defaultPageLabel: opts.defaultPageLabel,
      hasOcrConfigured: hasOcr,
      onRecognize: hasOcr
        ? async (dataUrl) =>
            recognizeImageDataUrl(
              dataUrl,
              {
                endpoint: this.settings.ocrEndpoint,
                apiKey: this.settings.ocrApiKey,
                model: this.settings.ocrModel,
                http: this.httpAdapter,
              },
              "excerpt"
            )
        : undefined,
      onOpenOcrSettings: () => this.openSettings(),
      onSave: async (input) => {
        opts.onRememberPageLabel?.(input.pageLabel);
        await this.saveExcerptToVault(opts.item, input);
      },
    }).open();
  }

  async saveExcerptToVault(item: BaiduFileItem, input: ExcerptSaveInput): Promise<TFile> {
    const bookTitle =
      (input.bookTitle || "").trim() ||
      item.name.replace(/\.[^.]+$/, "").trim() ||
      item.name;
    const cleanBookFileName = sanitizeFileName(bookTitle);

    // Optional screenshot attachment (default OFF per Choice 3A to protect iCloud storage)
    let savedImagePath = "";
    if (input.saveImage && input.imageDataUrl) {
      const imgFolder = (this.settings.excerptImageFolder || "网盘资料卡/摘录配图")
        .trim()
        .replace(/^\/+|\/+$/g, "");
      if (imgFolder) {
        await this.cacheManager.ensureFolder(imgFolder);
      }
      const { mime, bytes } = dataUrlToUint8Array(input.imageDataUrl);
      const ext = mime.toLowerCase().includes("jpeg") || mime.toLowerCase().includes("jpg") ? "jpg" : "png";
      const pageSlug = input.pageLabel
        ? `_${sanitizeFileName(input.pageLabel.replace(/\s+/g, ""))}`
        : "";
      const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
      let imgPath = normalizePath(
        imgFolder
          ? `${imgFolder}/${cleanBookFileName}${pageSlug}_${stamp}.${ext}`
          : `${cleanBookFileName}${pageSlug}_${stamp}.${ext}`
      );
      let idx = 1;
      while (this.app.vault.getAbstractFileByPath(imgPath)) {
        imgPath = normalizePath(
          imgFolder
            ? `${imgFolder}/${cleanBookFileName}${pageSlug}_${stamp}_${idx}.${ext}`
            : `${cleanBookFileName}${pageSlug}_${stamp}_${idx}.${ext}`
        );
        idx += 1;
      }
      await this.app.vault.createBinary(imgPath, bytes.buffer as ArrayBuffer);
      savedImagePath = imgPath;
    }

    let savedNote: TFile;
    if (input.mode === "standalone") {
      const folder = (this.settings.cardFolder || "网盘资料卡").trim().replace(/^\/+|\/+$/g, "");
      if (folder) {
        await this.cacheManager.ensureFolder(folder);
      }
      const pageTag = input.pageLabel
        ? sanitizeFileName(input.pageLabel.replace(/\s+/g, ""))
        : new Date().toISOString().slice(0, 10);
      let candidate = normalizePath(
        folder
          ? `${folder}/${cleanBookFileName}_摘录_${pageTag}.md`
          : `${cleanBookFileName}_摘录_${pageTag}.md`
      );
      let suffix = 1;
      while (this.app.vault.getAbstractFileByPath(candidate)) {
        candidate = normalizePath(
          folder
            ? `${folder}/${cleanBookFileName}_摘录_${pageTag}_${suffix}.md`
            : `${cleanBookFileName}_摘录_${pageTag}_${suffix}.md`
        );
        suffix += 1;
      }
      const md = buildStandaloneExcerptCardMarkdown({
        item,
        bookTitle,
        excerptText: input.excerptText,
        noteText: input.noteText,
        pageLabel: input.pageLabel,
        imageVaultPath: savedImagePath || undefined,
      });
      savedNote = await this.app.vault.create(candidate, md);
      new Notice(
        `已创建独立摘录卡：${savedNote.path}${savedImagePath ? "（含配图）" : "（纯文字，省空间）"}`
      );
    } else {
      const cardFile = await this.ensureBookKnowledgeCard(item, bookTitle);
      const current = await this.app.vault.read(cardFile);
      const block = buildExcerptBlockMarkdown({
        excerptText: input.excerptText,
        noteText: input.noteText,
        pageLabel: input.pageLabel,
        imageVaultPath: savedImagePath || undefined,
      });
      const updated = insertExcerptIntoCardMarkdown(current, block);
      await this.app.vault.modify(cardFile, updated);
      savedNote = cardFile;
      new Notice(
        `已追加摘录到索引卡：${savedNote.path}${savedImagePath ? "（含配图）" : "（纯文字，省空间）"}`
      );
    }

    if (input.openCardAfterSave) {
      const leaf = this.app.workspace.getLeaf("split") || this.app.workspace.getLeaf(false);
      await leaf.openFile(savedNote);
    }

    return savedNote;
  }

  async createKnowledgeCard(item: BaiduFileItem): Promise<void> {
    const folder = (this.settings.cardFolder || "网盘资料卡").trim().replace(/^\/+|\/+$/g, "");
    if (folder) {
      await this.cacheManager.ensureFolder(folder);
    }
    const baseName = sanitizeFileName(item.name.replace(/\.[^.]+$/, "") || item.name);
    const targetPath = normalizePath(folder ? `${folder}/${baseName}.md` : `${baseName}.md`);

    const existing = this.app.vault.getAbstractFileByPath(targetPath);
    if (existing instanceof TFile) {
      new Notice(`资料卡已存在，直接为你打开：${targetPath}`);
      await this.app.workspace.getLeaf(false).openFile(existing);
      return;
    }

    const content = buildKnowledgeCardMarkdown(item);
    const created = await this.app.vault.create(targetPath, content);
    new Notice(`已生成资料卡：${targetPath}`);
    await this.app.workspace.getLeaf(false).openFile(created);
  }

  async copyCloudLink(item: BaiduFileItem): Promise<void> {
    const md = buildCloudLinkMarkdown(item);
    await navigator.clipboard.writeText(md);
  }

  openExportIndexModal(initialDir?: string): void {
    if (!this.client.isConnected()) {
      new Notice("请先在设置中连接百度网盘");
      this.openSettings();
      return;
    }
    new ExportIndexModal(
      this.app,
      {
        rootDir: initialDir || this.settings.defaultRootDir || "/",
        outputPath: this.settings.indexOutputPath || "01_百度网盘资料目录.md",
        maxDepth: this.settings.exportMaxDepth || 4,
        maxFiles: this.settings.exportMaxFiles || 500,
      },
      async (rootDir, outputPath, maxDepth, maxFiles, onProgress) => {
        const { items, truncated } = await this.client.scanTreeForIndex(
          rootDir,
          maxDepth,
          maxFiles,
          onProgress
        );
        const md = buildDirectoryIndexMarkdown(rootDir, items, truncated);
        const normOut = normalizePath(outputPath.endsWith(".md") ? outputPath : `${outputPath}.md`);
        const parentDir = normOut.includes("/") ? normOut.slice(0, normOut.lastIndexOf("/")) : "";
        if (parentDir) {
          await this.cacheManager.ensureFolder(parentDir);
        }
        const existing = this.app.vault.getAbstractFileByPath(normOut);
        let file: TFile;
        if (existing instanceof TFile) {
          await this.app.vault.modify(existing, md);
          file = existing;
        } else {
          file = await this.app.vault.create(normOut, md);
        }
        new Notice(`已导出轻量目录索引（共 ${items.length} 份资料）：${normOut}`);
        await this.app.workspace.getLeaf(false).openFile(file);
      }
    ).open();
  }

  async clearCacheWithNotice(): Promise<void> {
    const cleared = await this.cacheManager.clearCache();
    if (cleared.fileCount === 0) {
      new Notice("本地缓存本来就是空的");
    } else {
      new Notice(`已清空 ${cleared.fileCount} 份缓存文件，释放 ${formatBytes(cleared.totalBytes)}`);
    }
  }
}
