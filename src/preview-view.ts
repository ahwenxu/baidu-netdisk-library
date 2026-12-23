import { ItemView, Notice, Platform, ViewStateResult, WorkspaceLeaf } from "obsidian";
import { buildBaiduWebUrl } from "./card-generator";
import type BaiduNetdiskLibraryPlugin from "./main";
import { BaiduFileItem, getBaseName, normalizeNetdiskPath } from "./types";

export const VIEW_TYPE_BAIDU_PREVIEW = "baidu-netdisk-online-preview";

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ElectronNativeImageLike {
  toDataURL?: () => string;
  isEmpty?: () => boolean;
}

interface ElectronWebviewElement extends HTMLElement {
  src: string;
  canGoBack?: () => boolean;
  canGoForward?: () => boolean;
  goBack?: () => void;
  goForward?: () => void;
  reload?: () => void;
  getURL?: () => string;
  getTitle?: () => string;
  executeJavaScript?: (code: string, userGesture?: boolean) => Promise<unknown>;
  capturePage?: (rect?: CropRect) => Promise<ElectronNativeImageLike>;
}

const MIN_CROP_SIZE_PX = 12;

export interface PlatformFlags {
  isMacOS?: boolean;
  isWin?: boolean;
}

export function buildCleanChromeUserAgent(platform: PlatformFlags): string {
  if (platform.isWin) {
    return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  }
  if (platform.isMacOS) {
    return "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  }
  return "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
}

function setCropBoxGeometry(
  box: HTMLElement,
  left: number,
  top: number,
  width: number,
  height: number
): void {
  box.setCssStyles({
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
  });
}

export function normalizeCropRect(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  maxWidth: number,
  maxHeight: number
): CropRect | null {
  const clampedStartX = Math.max(0, Math.min(maxWidth, startX));
  const clampedStartY = Math.max(0, Math.min(maxHeight, startY));
  const clampedEndX = Math.max(0, Math.min(maxWidth, endX));
  const clampedEndY = Math.max(0, Math.min(maxHeight, endY));

  const x = Math.round(Math.min(clampedStartX, clampedEndX));
  const y = Math.round(Math.min(clampedStartY, clampedEndY));
  const width = Math.round(Math.abs(clampedEndX - clampedStartX));
  const height = Math.round(Math.abs(clampedEndY - clampedStartY));

  if (width < MIN_CROP_SIZE_PX || height < MIN_CROP_SIZE_PX) {
    return null;
  }
  return { x, y, width, height };
}

/**
 * Derive the target book title for an excerpt card. If the user navigated
 * inside Baidu Netdisk Web to preview another PDF/Word document, pick up that
 * document's clean title automatically while still allowing manual edit.
 */
export function inferBookTitleFromPreview(
  item: BaiduFileItem | null,
  webviewTitle: string
): string {
  const rawTitle = (webviewTitle || "").trim();
  if (rawTitle) {
    const stripped = rawTitle
      .replace(/\s*[-–—|_]\s*百度网盘.*$/i, "")
      .replace(/^百度网盘\s*[-–—|_]\s*/i, "")
      .trim();
    if (
      stripped &&
      /\.(pdf|docx?|pptx?|txt|epub|md)$/i.test(stripped)
    ) {
      return stripped.replace(/\.[^.]+$/, "").trim() || stripped;
    }
  }
  if (item?.name) {
    return item.name.replace(/\.[^.]+$/, "").trim() || item.name;
  }
  return "未命名资料";
}

/**
 * Safe guest-page helper injected ONLY on pan.baidu.com / yun.baidu.com:
 * 1) Keeps Baidu Web's target="_blank" / window.open PDF preview tabs inside
 *    the same Obsidian preview pane so the screenshot-OCR toolbar stays attached.
 * 2) Gently scrolls to and highlights the target file in the folder view.
 */
export function buildWebviewHelperScript(targetFileName: string): string {
  const safeFileName = JSON.stringify(targetFileName || "");
  return `(function() {
    try {
      var host = String(location.hostname || "").toLowerCase();
      if (!/(^|\\.)(pan|yun)\\.baidu\\.com$/.test(host)) return;

      if (!window.__bnlPreviewBridgeInstalled) {
        window.__bnlPreviewBridgeInstalled = true;
        var origOpen = window.open;
        window.open = function(url, target, features) {
          try {
            if (typeof url === "string" && url.trim()) {
              var resolved = new URL(url, location.href);
              if (/(^|\\.)(pan|yun)\\.baidu\\.com$/.test(resolved.hostname)) {
                location.href = resolved.href;
                return window;
              }
            }
          } catch (e) {}
          return origOpen ? origOpen.apply(window, arguments) : null;
        };

        document.addEventListener("click", function(ev) {
          try {
            var el = ev.target;
            while (el && el.tagName !== "A") {
              el = el.parentElement;
            }
            if (!el || el.tagName !== "A") return;
            var href = el.getAttribute("href") || "";
            if (!href || href.startsWith("javascript:") || href === "#") return;
            var resolved = new URL(href, location.href);
            if (
              el.getAttribute("target") === "_blank" &&
              /(^|\\.)(pan|yun)\\.baidu\\.com$/.test(resolved.hostname)
            ) {
              ev.preventDefault();
              location.href = resolved.href;
            }
          } catch (e) {}
        }, true);
      }

      var targetName = ${safeFileName};
      if (targetName && /\\/disk\\/main/i.test(location.pathname)) {
        var attempts = 0;
        var tryHighlight = function() {
          attempts += 1;
          try {
            var candidates = document.querySelectorAll("[title], a, span, div");
            for (var i = 0; i < candidates.length; i++) {
              var node = candidates[i];
              var tAttr = (node.getAttribute && node.getAttribute("title")) || "";
              var txt = node.childElementCount === 0 ? String(node.textContent || "").trim() : "";
              if (tAttr === targetName || txt === targetName) {
                var row = node.closest("tr, li, [class*='row'], [class*='item']") || node;
                if (row && row.scrollIntoView) {
                  row.scrollIntoView({ behavior: "smooth", block: "center" });
                }
                if (row && row.style) {
                  row.style.outline = "2px solid #4c8dff";
                  row.style.outlineOffset = "-2px";
                  row.style.borderRadius = "6px";
                }
                return;
              }
            }
          } catch (e) {}
          if (attempts < 10) {
            setTimeout(tryHighlight, 600);
          }
        };
        setTimeout(tryHighlight, 700);
      }
    } catch (err) {}
  })();`;
}

async function cropDataUrlWithCanvas(
  fullDataUrl: string,
  rect: CropRect,
  viewportWidth: number,
  viewportHeight: number
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scaleX = viewportWidth > 0 ? img.naturalWidth / viewportWidth : 1;
        const scaleY = viewportHeight > 0 ? img.naturalHeight / viewportHeight : 1;
        const sx = Math.max(0, Math.round(rect.x * scaleX));
        const sy = Math.max(0, Math.round(rect.y * scaleY));
        const sw = Math.max(1, Math.min(img.naturalWidth - sx, Math.round(rect.width * scaleX)));
        const sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.round(rect.height * scaleY)));

        const canvas = document.createElement("canvas");
        canvas.width = sw;
        canvas.height = sh;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("无法创建裁切画布"));
          return;
        }
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
        resolve(canvas.toDataURL("image/png"));
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () => reject(new Error("截屏图片解码失败"));
    img.src = fullDataUrl;
  });
}

async function optimizeOversizedImageDataUrl(dataUrl: string): Promise<string> {
  // Keep crisp PNG for normal cropped excerpts; only compress huge screenshots (> 2.2 MB)
  if (dataUrl.length <= 2_900_000) return dataUrl;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1800;
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight, 1));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.9));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export class BaiduOnlinePreviewView extends ItemView {
  private readonly plugin: BaiduNetdiskLibraryPlugin;
  private item: BaiduFileItem | null = null;
  private currentUrl = "https://pan.baidu.com/disk/main";
  private latestWebviewTitle = "";
  private cropActive = false;
  private dragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private lastPageLabel = "";
  private tipDismissed = false;

  private titleBadgeEl: HTMLElement | null = null;
  private cropBtnEl: HTMLButtonElement | null = null;
  private tipEl: HTMLElement | null = null;
  private stageEl: HTMLElement | null = null;
  private webviewEl: ElectronWebviewElement | null = null;
  private overlayEl: HTMLElement | null = null;
  private cropBoxEl: HTMLElement | null = null;
  private cropDimEl: HTMLElement | null = null;
  private keydownHandler: ((ev: KeyboardEvent) => void) | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: BaiduNetdiskLibraryPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE_BAIDU_PREVIEW;
  }

  getDisplayText(): string {
    return this.item ? `在线预览：${this.item.name}` : "百度网盘在线预览";
  }

  getIcon(): string {
    return "eye";
  }

  getCurrentItem(): BaiduFileItem | null {
    return this.item;
  }

  getState(): Record<string, unknown> {
    return {
      item: this.item,
      currentUrl: this.currentUrl,
    };
  }

  async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
    await super.setState(state, result);
    if (state && typeof state === "object" && state.item && typeof state.item === "object") {
      const raw = state.item as Partial<BaiduFileItem>;
      if (raw.path || raw.name) {
        this.item = {
          fsId: String(raw.fsId || ""),
          path: normalizeNetdiskPath(String(raw.path || "/")),
          name: String(raw.name || getBaseName(String(raw.path || "/"))),
          isDir: Boolean(raw.isDir),
          size: Number(raw.size || 0),
          mtime: Number(raw.mtime || 0),
          category: Number(raw.category ?? 6),
        };
      }
    }
    if (typeof state?.currentUrl === "string" && state.currentUrl.startsWith("http")) {
      this.currentUrl = state.currentUrl;
    } else if (this.item) {
      this.currentUrl = buildBaiduWebUrl(this.item.path, this.item.isDir);
    }

    if (this.stageEl) {
      this.updateTitleBadge();
      this.navigateWebview(this.currentUrl);
    }
  }

  async openFile(item: BaiduFileItem): Promise<void> {
    this.item = item;
    this.lastPageLabel = "";
    this.latestWebviewTitle = "";
    this.currentUrl = buildBaiduWebUrl(item.path, item.isDir);
    this.exitCropMode();
    this.updateTitleBadge();
    this.navigateWebview(this.currentUrl);
  }

  async onOpen(): Promise<void> {
    const container = this.containerEl.children[1] as HTMLElement;
    container.empty();
    container.addClass("bnl-preview-view");

    // 1. Top toolbar
    const toolbar = container.createDiv({ cls: "bnl-preview-toolbar" });
    const leftGroup = toolbar.createDiv({ cls: "bnl-preview-toolbar-group" });

    const backBtn = leftGroup.createEl("button", { text: "←", cls: "bnl-mini-btn", title: "后退" });
    backBtn.addEventListener("click", () => {
      if (this.webviewEl?.canGoBack?.()) this.webviewEl.goBack?.();
    });

    const fwdBtn = leftGroup.createEl("button", { text: "→", cls: "bnl-mini-btn", title: "前进" });
    fwdBtn.addEventListener("click", () => {
      if (this.webviewEl?.canGoForward?.()) this.webviewEl.goForward?.();
    });

    const reloadBtn = leftGroup.createEl("button", { text: "↻", cls: "bnl-mini-btn", title: "刷新当前页" });
    reloadBtn.addEventListener("click", () => {
      this.webviewEl?.reload?.();
    });

    const locateBtn = leftGroup.createEl("button", {
      text: "📁 所在目录",
      cls: "bnl-mini-btn",
      title: "回到当前文件所在的百度网盘目录",
    });
    locateBtn.addEventListener("click", () => {
      if (this.item) {
        this.navigateWebview(buildBaiduWebUrl(this.item.path, this.item.isDir));
      }
    });

    this.titleBadgeEl = leftGroup.createSpan({ cls: "bnl-preview-title-badge" });
    this.updateTitleBadge();

    const rightGroup = toolbar.createDiv({ cls: "bnl-preview-toolbar-group" });

    if (Platform.isDesktopApp) {
      this.cropBtnEl = rightGroup.createEl("button", {
        text: "✂️ 框选截图识字",
        cls: "bnl-mini-btn mod-cta",
        title: "直接在当前预览画面拖框截图 → 自动识字 → 一键写入索引卡",
      });
      this.cropBtnEl.addEventListener("click", () => {
        if (this.cropActive) this.exitCropMode();
        else this.startCropMode();
      });
    }

    const cardBtn = rightGroup.createEl("button", {
      text: "📝 本书索引卡",
      cls: "bnl-mini-btn",
      title: "在分屏中打开或新建本书索引卡，边读边看摘录",
    });
    cardBtn.addEventListener("click", () => {
      if (!this.item) {
        new Notice("当前未关联具体网盘文件");
        return;
      }
      const effectiveTitle = inferBookTitleFromPreview(this.item, this.latestWebviewTitle);
      void this.plugin.openOrCreateBookCardSideBySide(this.item, effectiveTitle);
    });

    const dlBtn = rightGroup.createEl("button", {
      text: "⬇️ 下载本地看",
      cls: "bnl-mini-btn",
      title: "备用方式：把文件缓存到本地用 Obsidian 内置阅读器打开",
    });
    dlBtn.addEventListener("click", () => {
      if (!this.item || this.item.isDir) {
        new Notice("请先从右侧边栏点选具体的 PDF/文档文件，再选择下载到本地");
        return;
      }
      void this.plugin.openNetdiskFile(this.item);
    });

    const extBtn = rightGroup.createEl("button", {
      text: "🌐 浏览器打开",
      cls: "bnl-mini-btn",
      title: "在系统默认浏览器中打开当前页面",
    });
    extBtn.addEventListener("click", () => {
      const target = this.webviewEl?.getURL?.() || this.currentUrl;
      window.open(target, "_blank");
    });

    // 2. Concise dismissible onboarding strip
    if (!this.tipDismissed && Platform.isDesktopApp) {
      this.tipEl = container.createDiv({ cls: "bnl-preview-tip" });
      this.tipEl.createSpan({
        text: "☁️ 零下载在线预览：首次使用请在下方登录百度网盘（登录一次长期记住）；点开文件即可直接预览，随时点右上角「✂️ 框选截图识字」摘录进索引卡。",
      });
      const dismissBtn = this.tipEl.createEl("button", { text: "知道了", cls: "bnl-mini-btn" });
      dismissBtn.addEventListener("click", () => {
        this.tipDismissed = true;
        this.tipEl?.remove();
        this.tipEl = null;
      });
    }

    // 3. Stage area (Webview + Crop Overlay on Desktop, or clean fallback on Mobile)
    this.stageEl = container.createDiv({ cls: "bnl-preview-stage" });

    if (Platform.isDesktopApp) {
      this.mountDesktopWebview();
      this.mountCropOverlay();
    } else {
      this.renderMobileFallback();
    }

    this.keydownHandler = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && this.cropActive) {
        ev.preventDefault();
        this.exitCropMode();
      }
    };
    window.addEventListener("keydown", this.keydownHandler);
  }

  async onClose(): Promise<void> {
    if (this.keydownHandler) {
      window.removeEventListener("keydown", this.keydownHandler);
      this.keydownHandler = null;
    }
    this.exitCropMode();
    this.webviewEl = null;
    this.overlayEl = null;
    this.cropBoxEl = null;
    this.cropDimEl = null;
    this.stageEl = null;
    this.containerEl.empty();
  }

  private updateTitleBadge(): void {
    if (!this.titleBadgeEl) return;
    if (this.item) {
      this.titleBadgeEl.setText(`${this.item.name} · 0 下载`);
      this.titleBadgeEl.title = this.item.path;
    } else {
      this.titleBadgeEl.setText("百度网盘在线预览 · 0 下载");
    }
  }

  private mountDesktopWebview(): void {
    if (!this.stageEl) return;
    const wv = document.createElement("webview") as unknown as ElectronWebviewElement;
    wv.className = "bnl-webview";
    wv.setAttribute("partition", "persist:bnl-baidu-web");
    wv.setAttribute("allowpopups", "");
    wv.setAttribute("useragent", buildCleanChromeUserAgent(Platform));
    wv.src = this.currentUrl;

    const injectHelper = () => {
      try {
        const targetName = this.item?.name || "";
        void wv.executeJavaScript?.(buildWebviewHelperScript(targetName));
      } catch {
        // Non-fatal if webview is navigating
      }
    };

    wv.addEventListener("dom-ready", () => {
      injectHelper();
    });
    wv.addEventListener("did-finish-load", () => {
      injectHelper();
    });
    wv.addEventListener("did-navigate", (ev: Event) => {
      const url = (ev as unknown as { url?: string }).url;
      if (url) this.currentUrl = url;
    });
    wv.addEventListener("did-navigate-in-page", (ev: Event) => {
      const url = (ev as unknown as { url?: string }).url;
      if (url) this.currentUrl = url;
      injectHelper();
    });
    wv.addEventListener("page-title-updated", (ev: Event) => {
      const title = (ev as unknown as { title?: string }).title;
      if (typeof title === "string" && title.trim()) {
        this.latestWebviewTitle = title.trim();
      }
    });

    this.stageEl.appendChild(wv);
    this.webviewEl = wv;
  }

  private navigateWebview(url: string): void {
    this.currentUrl = url;
    if (this.webviewEl) {
      this.webviewEl.src = url;
    }
  }

  private renderMobileFallback(): void {
    if (!this.stageEl) return;
    this.stageEl.empty();
    const box = this.stageEl.createDiv({ cls: "bnl-empty-state" });
    box.createEl("div", { cls: "bnl-empty-title", text: "手机端请用外部浏览器或百度网盘 App 在线预览" });
    box.createEl("p", {
      cls: "bnl-hint",
      text: "手机版 Obsidian 受系统限制无法内嵌网页预览；你可以直接零下载跳转到百度网盘打开，或者按需缓存到本机查看。",
    });
    const row = box.createDiv({ cls: "bnl-btn-row" });
    const webBtn = row.createEl("button", { text: "🌐 跳转百度网盘预览（0 下载）", cls: "mod-cta" });
    webBtn.addEventListener("click", () => {
      window.open(this.currentUrl, "_blank");
    });
    if (this.item) {
      const dlBtn = row.createEl("button", { text: "⬇️ 下载到本机查看" });
      dlBtn.addEventListener("click", () => {
        if (this.item) void this.plugin.openNetdiskFile(this.item);
      });
    }
  }

  private mountCropOverlay(): void {
    if (!this.stageEl) return;
    const overlay = this.stageEl.createDiv({ cls: "bnl-crop-overlay bnl-hidden" });
    overlay.createDiv({
      cls: "bnl-crop-banner",
      text: "✂️ 按住鼠标左键拖框选择要摘录的文字或图表 · 按 Esc 取消",
    });

    const box = overlay.createDiv({ cls: "bnl-crop-box bnl-hidden" });
    const dim = box.createSpan({ cls: "bnl-crop-dim" });

    overlay.addEventListener("pointerdown", (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      const bounds = overlay.getBoundingClientRect();
      this.dragging = true;
      this.dragStartX = ev.clientX - bounds.left;
      this.dragStartY = ev.clientY - bounds.top;

      box.removeClass("bnl-hidden");
      setCropBoxGeometry(box, this.dragStartX, this.dragStartY, 0, 0);
      dim.setText("");

      try {
        overlay.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
    });

    overlay.addEventListener("pointermove", (ev: PointerEvent) => {
      if (!this.dragging) return;
      ev.preventDefault();
      const bounds = overlay.getBoundingClientRect();
      const curX = Math.max(0, Math.min(bounds.width, ev.clientX - bounds.left));
      const curY = Math.max(0, Math.min(bounds.height, ev.clientY - bounds.top));
      const left = Math.min(this.dragStartX, curX);
      const top = Math.min(this.dragStartY, curY);
      const width = Math.abs(curX - this.dragStartX);
      const height = Math.abs(curY - this.dragStartY);

      setCropBoxGeometry(box, left, top, width, height);
      dim.setText(`${Math.round(width)} × ${Math.round(height)}`);
    });

    overlay.addEventListener("pointerup", (ev: PointerEvent) => {
      if (!this.dragging) return;
      ev.preventDefault();
      this.dragging = false;
      try {
        overlay.releasePointerCapture(ev.pointerId);
      } catch {
        // Ignore
      }

      const bounds = overlay.getBoundingClientRect();
      const endX = ev.clientX - bounds.left;
      const endY = ev.clientY - bounds.top;
      const rect = normalizeCropRect(
        this.dragStartX,
        this.dragStartY,
        endX,
        endY,
        bounds.width,
        bounds.height
      );

      if (!rect) {
        box.addClass("bnl-hidden");
        new Notice("框选区域太小，请按住鼠标左键拖动框选一段文字或图表");
        return;
      }

      this.exitCropMode();
      void this.handleCapturedRect(rect, bounds.width, bounds.height);
    });

    this.overlayEl = overlay;
    this.cropBoxEl = box;
    this.cropDimEl = dim;
  }

  startCropMode(): void {
    if (!Platform.isDesktopApp || !this.webviewEl || !this.overlayEl) {
      new Notice("框选截图识字仅支持电脑端在线预览标签页");
      return;
    }
    this.cropActive = true;
    this.dragging = false;
    this.overlayEl.removeClass("bnl-hidden");
    this.cropBoxEl?.addClass("bnl-hidden");
    if (this.cropBtnEl) {
      this.cropBtnEl.setText("取消框选 (Esc)");
    }
  }

  exitCropMode(): void {
    this.cropActive = false;
    this.dragging = false;
    this.overlayEl?.addClass("bnl-hidden");
    this.cropBoxEl?.addClass("bnl-hidden");
    this.cropDimEl?.setText("");
    if (this.cropBtnEl) {
      this.cropBtnEl.setText("✂️ 框选截图识字");
    }
  }

  private async captureRegionDataUrl(
    rect: CropRect,
    viewportWidth: number,
    viewportHeight: number
  ): Promise<string> {
    if (!this.webviewEl || typeof this.webviewEl.capturePage !== "function") {
      throw new Error("当前 Obsidian 版本不支持内嵌预览区截屏");
    }

    let dataUrl = "";
    try {
      const nativeImg = await this.webviewEl.capturePage(rect);
      if (nativeImg && (!nativeImg.isEmpty || !nativeImg.isEmpty()) && nativeImg.toDataURL) {
        dataUrl = nativeImg.toDataURL();
      }
    } catch {
      // Fall through to full-page capture + canvas crop fallback
    }

    if (!dataUrl || dataUrl === "data:image/png;base64,") {
      const fullImg = await this.webviewEl.capturePage();
      if (!fullImg || (fullImg.isEmpty && fullImg.isEmpty()) || !fullImg.toDataURL) {
        throw new Error("未能截取到预览画面，请确认文档已加载完成");
      }
      dataUrl = await cropDataUrlWithCanvas(
        fullImg.toDataURL(),
        rect,
        viewportWidth,
        viewportHeight
      );
    }

    return optimizeOversizedImageDataUrl(dataUrl);
  }

  private async handleCapturedRect(
    rect: CropRect,
    viewportWidth: number,
    viewportHeight: number
  ): Promise<void> {
    try {
      const imageDataUrl = await this.captureRegionDataUrl(rect, viewportWidth, viewportHeight);
      const fallbackItem: BaiduFileItem = this.item || {
        fsId: "",
        path: "/",
        name: this.latestWebviewTitle || "百度网盘文档",
        isDir: false,
        size: 0,
        mtime: 0,
        category: 6,
      };
      const inferredBook = inferBookTitleFromPreview(
        this.item,
        this.webviewEl?.getTitle?.() || this.latestWebviewTitle
      );

      this.plugin.openExcerptCardModal({
        item: fallbackItem,
        imageDataUrl,
        defaultBookTitle: inferredBook,
        defaultPageLabel: this.lastPageLabel,
        onRememberPageLabel: (label) => {
          this.lastPageLabel = label;
        },
      });
    } catch (err) {
      new Notice(`截屏失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
