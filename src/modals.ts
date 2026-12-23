import { App, Modal, Notice, Setting } from "obsidian";
import { BaiduNetdiskClient } from "./baidu-api";
import { buildBaiduWebUrl } from "./card-generator";
import {
  ConvertCancelledError,
  ConvertProgressInfo,
  ConvertTaskController,
} from "./convert-controller";
import { copyDataUrlImageToClipboard } from "./ocr-client";
import { exportPairingCode, importPairingCode } from "./pairing";
import { BaiduFileItem, DeviceCodeResponse, PairingPayload, formatBytes, normalizeNetdiskPath } from "./types";

export class DeviceAuthModal extends Modal {
  private readonly client: BaiduNetdiskClient;
  private readonly onSuccess: () => Promise<void>;
  private pollTimer: number | null = null;
  private deviceInfo: DeviceCodeResponse | null = null;
  private statusEl: HTMLElement | null = null;
  private closed = false;

  constructor(app: App, client: BaiduNetdiskClient, onSuccess: () => Promise<void>) {
    super(app);
    this.client = client;
    this.onSuccess = onSuccess;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("bnl-modal");
    contentEl.createEl("h2", { text: "授权连接你的百度网盘" });

    this.statusEl = contentEl.createDiv({ cls: "bnl-auth-status", text: "正在向百度网盘申请设备授权码..." });
    const bodyEl = contentEl.createDiv({ cls: "bnl-auth-body" });

    void this.startDeviceFlow(bodyEl);
  }

  private async startDeviceFlow(bodyEl: HTMLElement): Promise<void> {
    try {
      const info = await this.client.requestDeviceCode();
      if (this.closed) return;
      this.deviceInfo = info;
      this.setStatus("请用浏览器打开下方链接并输入设备码（或直接用百度 App 扫码）：");
      bodyEl.empty();

      const codeBox = bodyEl.createDiv({ cls: "bnl-code-box" });
      codeBox.createDiv({ cls: "bnl-code-label", text: "设备码" });
      codeBox.createDiv({ cls: "bnl-code-value", text: info.userCode });

      const btnRow = bodyEl.createDiv({ cls: "bnl-btn-row" });
      const copyBtn = btnRow.createEl("button", { text: "复制设备码" });
      copyBtn.addEventListener("click", () => {
        void navigator.clipboard.writeText(info.userCode);
        new Notice("已复制设备码");
      });

      const openBtn = btnRow.createEl("button", { text: "打开百度授权页", cls: "mod-cta" });
      openBtn.addEventListener("click", () => {
        window.open(info.verificationUrl, "_blank");
      });

      if (info.qrcodeUrl) {
        const qrWrap = bodyEl.createDiv({ cls: "bnl-qr-wrap" });
        const img = qrWrap.createEl("img", { cls: "bnl-qr-img" });
        img.src = info.qrcodeUrl;
        img.alt = "百度网盘扫码授权";
        qrWrap.createDiv({ cls: "bnl-hint", text: "也可以直接用手机「百度网盘 / 百度 App」扫一扫" });
      }

      const verifyBtn = bodyEl.createEl("button", {
        text: "我已在浏览器点击允许，立即检查连接",
        cls: "bnl-full-btn",
      });
      verifyBtn.addEventListener("click", () => {
        void this.checkOnce();
      });

      this.schedulePoll(Math.max(4, info.interval) * 1000);
      this.renderOobFallback(bodyEl);
    } catch (err) {
      if (this.closed) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.setStatus(`设备码方式暂不可用（${msg}），请直接用下方备用授权方式：`);
      bodyEl.empty();
      this.renderOobFallback(bodyEl, true);
    }
  }

  private renderOobFallback(container: HTMLElement, expanded = false): void {
    const details = container.createEl("details", { cls: "bnl-oob-details" });
    if (expanded) details.open = true;
    details.createEl("summary", { text: "备用方式：网页授权码（如果设备码失败时使用）" });

    let codeInputVal = "";
    const openRow = details.createDiv({ cls: "bnl-btn-row" });
    const linkBtn = openRow.createEl("button", { text: "1. 打开授权页获取授权码" });
    linkBtn.addEventListener("click", () => {
      try {
        window.open(this.client.buildOobAuthorizeUrl(), "_blank");
      } catch (e) {
        new Notice(e instanceof Error ? e.message : String(e));
      }
    });

    new Setting(details)
      .setName("2. 粘贴网页显示的授权码")
      .addText((text) => {
        text.setPlaceholder("粘贴百度页面返回的授权码").onChange((v) => {
          codeInputVal = v.trim();
        });
      })
      .addButton((btn) => {
        btn
          .setButtonText("确认连接")
          .setCta()
          .onClick(async () => {
            if (!codeInputVal) {
              new Notice("请先粘贴授权码");
              return;
            }
            try {
              this.setStatus("正在验证授权码...");
              await this.client.exchangeOobCode(codeInputVal);
              await this.finishSuccess();
            } catch (e) {
              new Notice(e instanceof Error ? e.message : String(e));
            }
          });
      });
  }

  private schedulePoll(delayMs: number): void {
    if (this.closed) return;
    if (this.pollTimer !== null) window.clearTimeout(this.pollTimer);
    this.pollTimer = window.setTimeout(() => {
      void this.checkOnce();
    }, delayMs);
  }

  private async checkOnce(): Promise<void> {
    if (this.closed || !this.deviceInfo) return;
    try {
      const res = await this.client.pollDeviceToken(this.deviceInfo.deviceCode);
      if (res.status === "success") {
        await this.finishSuccess();
        return;
      }
      const nextDelay = (res.status === "slow_down" ? this.deviceInfo.interval + 5 : this.deviceInfo.interval) * 1000;
      this.schedulePoll(Math.max(5000, nextDelay));
    } catch (err) {
      if (this.closed) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.setStatus(msg);
    }
  }

  private async finishSuccess(): Promise<void> {
    try {
      await this.client.getUserInfo();
    } catch {
      // Token is already saved; uinfo failure should not block login
    }
    new Notice("百度网盘连接成功！");
    await this.onSuccess();
    this.close();
  }

  private setStatus(text: string): void {
    if (this.statusEl) this.statusEl.setText(text);
  }

  onClose(): void {
    this.closed = true;
    if (this.pollTimer !== null) {
      window.clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.contentEl.empty();
  }
}

export class LargeFileConfirmModal extends Modal {
  private readonly item: BaiduFileItem;
  private readonly limitMB: number;
  private readonly onConfirm: () => void;

  constructor(app: App, item: BaiduFileItem, limitMB: number, onConfirm: () => void) {
    super(app);
    this.item = item;
    this.limitMB = limitMB;
    this.onConfirm = onConfirm;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("bnl-modal");
    contentEl.createEl("h3", { text: "大文件下载提醒" });
    contentEl.createEl("p", {
      text: `「${this.item.name}」体积为 ${formatBytes(this.item.size)}，超过了你设置的 ${this.limitMB} MB 提醒阈值。`,
    });
    contentEl.createEl("p", {
      cls: "bnl-hint",
      text: "为避免占用手机流量或让 iCloud 同步大文件，你可以选择直接去百度网盘网页版查看，或确认下载到本地缓存（看完后可一键清理缓存）。",
    });

    const row = contentEl.createDiv({ cls: "bnl-btn-row" });
    const webBtn = row.createEl("button", { text: "去百度网盘网页版打开" });
    webBtn.addEventListener("click", () => {
      window.open(buildBaiduWebUrl(this.item.path), "_blank");
      this.close();
    });

    const okBtn = row.createEl("button", { text: "仍要下载到本地预览", cls: "mod-cta" });
    okBtn.addEventListener("click", () => {
      this.close();
      this.onConfirm();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class PairingExportModal extends Modal {
  private readonly payload: PairingPayload;

  constructor(app: App, payload: PairingPayload) {
    super(app);
    this.payload = payload;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("bnl-modal");
    contentEl.createEl("h3", { text: "导出手机端一键配对码" });
    contentEl.createEl("p", {
      cls: "bnl-hint",
      text: "设置一个临时密码（至少 4 位），生成加密配对码发到手机上粘贴即可直接登录，不需要在手机上重复输入 AppKey 或扫码。",
    });

    let pin = "";
    let outArea: HTMLTextAreaElement | null = null;

    new Setting(contentEl)
      .setName("临时配对密码")
      .addText((text) => {
        text.inputEl.type = "password";
        text.setPlaceholder("例如 6 位数字").onChange((v) => {
          pin = v;
        });
      })
      .addButton((btn) => {
        btn
          .setButtonText("生成并复制")
          .setCta()
          .onClick(async () => {
            try {
              const code = await exportPairingCode(this.payload, pin);
              if (outArea) outArea.value = code;
              await navigator.clipboard.writeText(code);
              new Notice("加密配对码已生成并复制到剪贴板！");
            } catch (e) {
              new Notice(e instanceof Error ? e.message : String(e));
            }
          });
      });

    outArea = contentEl.createEl("textarea", { cls: "bnl-textarea" });
    outArea.readOnly = true;
    outArea.rows = 4;
    outArea.placeholder = "生成的加密配对码会显示在这里...";
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class PairingImportModal extends Modal {
  private readonly onImported: (payload: PairingPayload) => Promise<void>;

  constructor(app: App, onImported: (payload: PairingPayload) => Promise<void>) {
    super(app);
    this.onImported = onImported;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("bnl-modal");
    contentEl.createEl("h3", { text: "导入电脑端配对码" });

    let code = "";
    let pin = "";

    const codeArea = contentEl.createEl("textarea", { cls: "bnl-textarea" });
    codeArea.rows = 4;
    codeArea.placeholder = "粘贴以 BNL1: 开头的配对码...";
    codeArea.addEventListener("input", () => {
      code = codeArea.value;
    });

    new Setting(contentEl)
      .setName("临时配对密码")
      .addText((text) => {
        text.inputEl.type = "password";
        text.setPlaceholder("输入在电脑端设置的密码").onChange((v) => {
          pin = v;
        });
      })
      .addButton((btn) => {
        btn
          .setButtonText("导入并连接")
          .setCta()
          .onClick(async () => {
            try {
              const payload = await importPairingCode(code, pin);
              await this.onImported(payload);
              new Notice("已导入配对配置，百度网盘连接成功！");
              this.close();
            } catch (e) {
              new Notice(e instanceof Error ? e.message : String(e));
            }
          });
      });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class ExportIndexModal extends Modal {
  private rootDir: string;
  private outputPath: string;
  private maxDepth: number;
  private maxFiles: number;
  private readonly onRun: (
    rootDir: string,
    outputPath: string,
    maxDepth: number,
    maxFiles: number,
    onProgress: (dirs: number, files: number) => void
  ) => Promise<void>;

  constructor(
    app: App,
    defaults: { rootDir: string; outputPath: string; maxDepth: number; maxFiles: number },
    onRun: (
      rootDir: string,
      outputPath: string,
      maxDepth: number,
      maxFiles: number,
      onProgress: (dirs: number, files: number) => void
    ) => Promise<void>
  ) {
    super(app);
    this.rootDir = defaults.rootDir;
    this.outputPath = defaults.outputPath;
    this.maxDepth = defaults.maxDepth;
    this.maxFiles = defaults.maxFiles;
    this.onRun = onRun;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("bnl-modal");
    contentEl.createEl("h3", { text: "导出轻量网盘资料目录（给 AI 省 Token）" });
    contentEl.createEl("p", {
      cls: "bnl-hint",
      text: "只扫描文件名、路径和大小生成一篇 Markdown 目录笔记，不下载任何原文件。每个库可以只导出自己对应的网盘目录（如 /内丹学 或 /现象学）。",
    });

    new Setting(contentEl)
      .setName("要扫描的百度网盘目录")
      .setDesc("例如 / 或 /内丹学 或 /现象学")
      .addText((t) =>
        t.setValue(this.rootDir).onChange((v) => {
          this.rootDir = normalizeNetdiskPath(v);
        })
      );

    new Setting(contentEl)
      .setName("保存到本库的文件名")
      .setDesc("会自动创建或覆盖更新该目录笔记")
      .addText((t) =>
        t.setValue(this.outputPath).onChange((v) => {
          this.outputPath = v.trim() || "01_百度网盘资料目录.md";
        })
      );

    new Setting(contentEl)
      .setName("最多扫描层数")
      .addText((t) =>
        t.setValue(String(this.maxDepth)).onChange((v) => {
          const n = parseInt(v, 10);
          if (Number.isFinite(n) && n >= 1 && n <= 10) this.maxDepth = n;
        })
      );

    const progressEl = contentEl.createDiv({ cls: "bnl-hint" });
    const row = contentEl.createDiv({ cls: "bnl-btn-row" });
    const runBtn = row.createEl("button", { text: "开始生成目录笔记", cls: "mod-cta" });
    runBtn.addEventListener("click", async () => {
      runBtn.disabled = true;
      progressEl.setText("正在扫描网盘目录，请稍候...");
      try {
        await this.onRun(
          this.rootDir,
          this.outputPath,
          this.maxDepth,
          this.maxFiles,
          (dirs, files) => {
            progressEl.setText(`已扫描 ${dirs} 个文件夹，发现 ${files} 份资料...`);
          }
        );
        this.close();
      } catch (e) {
        progressEl.setText(`导出失败：${e instanceof Error ? e.message : String(e)}`);
        runBtn.disabled = false;
      }
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export interface PdfConvertModalResult {
  pageRangeExpr: string;
  outputFolder: string;
  includePageMarkers: boolean;
  includeToc: boolean;
  deleteTempCache: boolean;
  useVisionOcr: boolean;
}

export interface WordConvertModalResult {
  outputFolder: string;
  includeFootnotes: boolean;
  deleteTempCache: boolean;
}

interface ProgressWidgetHandle {
  start: (controller: ConvertTaskController) => void;
  update: (info: ConvertProgressInfo) => void;
  finish: (msg: string, isError?: boolean) => void;
  dispose: () => void;
}

function createConvertProgressWidget(
  parentEl: HTMLElement,
  onStartClick: () => void,
  onCloseModal: () => void
): ProgressWidgetHandle {
  const wrap = parentEl.createDiv({ cls: "bnl-progress-wrap bnl-hidden" });
  const header = wrap.createDiv({ cls: "bnl-progress-header" });
  const stageEl = header.createSpan({ cls: "bnl-progress-stage", text: "准备中..." });
  const pctEl = header.createSpan({ cls: "bnl-progress-pct", text: "0% · 0s" });

  const track = wrap.createDiv({ cls: "bnl-progress-track" });
  const fill = track.createDiv({ cls: "bnl-progress-fill" });
  const detailEl = wrap.createDiv({ cls: "bnl-progress-detail" });

  const btnRow = parentEl.createDiv({ cls: "bnl-btn-row" });
  const closeBtn = btnRow.createEl("button", { text: "关闭" });
  const pauseBtn = btnRow.createEl("button", { text: "暂停", cls: "bnl-hidden" });
  const cancelBtn = btnRow.createEl("button", { text: "取消转换", cls: "mod-warning bnl-hidden" });
  const startBtn = btnRow.createEl("button", { text: "开始转换", cls: "mod-cta" });

  let activeController: ConvertTaskController | null = null;
  let unsubscribeState: (() => void) | null = null;
  let tickTimer: number | null = null;
  let startedAt = 0;
  let lastPercent = 0;

  const stopTimer = () => {
    if (tickTimer !== null) {
      window.clearInterval(tickTimer);
      tickTimer = null;
    }
  };

  const renderElapsed = () => {
    const secs = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    pctEl.setText(`${Math.round(lastPercent)}% · ${secs}s`);
  };

  closeBtn.addEventListener("click", () => {
    activeController?.cancel();
    onCloseModal();
  });

  pauseBtn.addEventListener("click", () => {
    if (!activeController) return;
    if (activeController.isPaused()) {
      activeController.resume();
    } else {
      activeController.pause();
    }
  });

  cancelBtn.addEventListener("click", () => {
    if (!activeController) return;
    cancelBtn.disabled = true;
    pauseBtn.disabled = true;
    stageEl.setText("正在取消转换...");
    activeController.cancel();
  });

  startBtn.addEventListener("click", () => {
    onStartClick();
  });

  return {
    start(controller: ConvertTaskController) {
      activeController = controller;
      startedAt = Date.now();
      lastPercent = 10;
      wrap.removeClass("bnl-hidden");
      startBtn.addClass("bnl-hidden");
      closeBtn.addClass("bnl-hidden");
      pauseBtn.removeClass("bnl-hidden");
      cancelBtn.removeClass("bnl-hidden");
      pauseBtn.disabled = false;
      cancelBtn.disabled = false;
      pauseBtn.setText("暂停");
      fill.removeClass("is-paused");
      fill.removeClass("is-complete");
      fill.addClass("is-indeterminate");
      fill.setCssStyles({ width: `${lastPercent}%` });
      stageEl.setText("准备开始转换...");
      detailEl.setText("");
      renderElapsed();

      stopTimer();
      tickTimer = window.setInterval(renderElapsed, 1000);

      unsubscribeState?.();
      unsubscribeState = controller.onStateChange((st) => {
        if (st === "paused") {
          pauseBtn.setText("继续转换");
          fill.addClass("is-paused");
          fill.removeClass("is-indeterminate");
          stageEl.setText("已暂停（点击「继续转换」恢复，不丢当前进度）");
        } else if (st === "running") {
          pauseBtn.setText("暂停");
          fill.removeClass("is-paused");
          stageEl.setText("已恢复转换...");
        } else if (st === "cancelled") {
          stopTimer();
          fill.removeClass("is-indeterminate");
          fill.addClass("is-paused");
        }
      });
    },

    update(info: ConvertProgressInfo) {
      lastPercent = Math.max(0, Math.min(100, info.percent));
      fill.setCssStyles({ width: `${lastPercent}%` });
      if (info.indeterminate) {
        fill.addClass("is-indeterminate");
      } else {
        fill.removeClass("is-indeterminate");
      }
      if (!activeController?.isPaused()) {
        stageEl.setText(info.stage);
      }
      detailEl.setText(info.detail || "");
      renderElapsed();
    },

    finish(msg: string, isError = false) {
      stopTimer();
      unsubscribeState?.();
      unsubscribeState = null;
      activeController = null;
      fill.removeClass("is-indeterminate");
      pauseBtn.addClass("bnl-hidden");
      cancelBtn.addClass("bnl-hidden");
      closeBtn.removeClass("bnl-hidden");
      startBtn.removeClass("bnl-hidden");
      startBtn.setText("重新转换");
      stageEl.setText(msg);
      if (isError) {
        fill.addClass("is-paused");
      } else {
        lastPercent = 100;
        fill.addClass("is-complete");
        fill.setCssStyles({ width: `${lastPercent}%` });
        renderElapsed();
      }
    },

    dispose() {
      stopTimer();
      unsubscribeState?.();
      unsubscribeState = null;
      activeController?.cancel();
      activeController = null;
    },
  };
}

export class PdfConvertModal extends Modal {
  private readonly fileName: string;
  private readonly isRemote: boolean;
  private readonly isCachedLocally: boolean;
  private readonly hasOcrConfigured: boolean;
  private state: PdfConvertModalResult;
  private progressWidget: ProgressWidgetHandle | null = null;
  private readonly onSubmit: (
    opts: PdfConvertModalResult,
    controller: ConvertTaskController,
    onProgress: (info: ConvertProgressInfo) => void
  ) => Promise<void>;

  constructor(
    app: App,
    config: {
      fileName: string;
      isRemote: boolean;
      isCachedLocally?: boolean;
      hasOcrConfigured: boolean;
      defaults: PdfConvertModalResult;
    },
    onSubmit: (
      opts: PdfConvertModalResult,
      controller: ConvertTaskController,
      onProgress: (info: ConvertProgressInfo) => void
    ) => Promise<void>
  ) {
    super(app);
    this.fileName = config.fileName;
    this.isRemote = config.isRemote;
    this.isCachedLocally = Boolean(config.isCachedLocally);
    this.hasOcrConfigured = config.hasOcrConfigured;
    this.state = { ...config.defaults };
    this.onSubmit = onSubmit;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("bnl-modal");
    contentEl.createEl("h3", { text: "PDF 转 Markdown 笔记" });
    contentEl.createEl("p", {
      cls: "bnl-hint",
      text: `源文件：${this.fileName}（${
        this.isRemote
          ? this.isCachedLocally
            ? "已命中本地缓存，无需重新下载"
            : "来自百度网盘，先拉取再本地转换"
          : "来自当前 Obsidian 库，100% 离线转换"
      }）`,
    });

    new Setting(contentEl)
      .setName("转换页码范围")
      .setDesc("留空默认转全本；几百页大部头建议分批转，例如 1-30 或 1-5, 12-20")
      .addText((t) =>
        t
          .setPlaceholder("留空 = 全本（例：1-30）")
          .setValue(this.state.pageRangeExpr)
          .onChange((v) => {
            this.state.pageRangeExpr = v.trim();
          })
      );

    new Setting(contentEl)
      .setName("保存到文件夹")
      .setDesc("例如 1_原典精读、3_我的研究 或 PDF转Markdown")
      .addText((t) =>
        t.setValue(this.state.outputFolder).onChange((v) => {
          this.state.outputFolder = v.trim() || "PDF转Markdown";
        })
      );

    new Setting(contentEl)
      .setName("保留每页页码标注")
      .setDesc("每页前加上「> 第 X 页」，方便学术与原典引用核对页码")
      .addToggle((tg) =>
        tg.setValue(this.state.includePageMarkers).onChange((v) => {
          this.state.includePageMarkers = v;
        })
      );

    new Setting(contentEl)
      .setName("提取原书目录（PDF 书签）")
      .setDesc("若 PDF 自带书签目录，自动整理在笔记最前面")
      .addToggle((tg) =>
        tg.setValue(this.state.includeToc).onChange((v) => {
          this.state.includeToc = v;
        })
      );

    if (this.isRemote) {
      new Setting(contentEl)
        .setName("转换后不留本地临时 PDF")
        .setDesc("分批转同一本大书时可暂时关闭以复用缓存，全转完后再点侧边栏「一键清理」")
        .addToggle((tg) =>
          tg.setValue(this.state.deleteTempCache).onChange((v) => {
            this.state.deleteTempCache = v;
          })
        );
    }

    if (this.hasOcrConfigured) {
      new Setting(contentEl)
        .setName("启用视觉 OCR 识别（扫描影印版专用）")
        .setDesc("仅当 PDF 无文字层时开启；建议先设小页码范围如 1-5 试转")
        .addToggle((tg) =>
          tg.setValue(this.state.useVisionOcr).onChange((v) => {
            this.state.useVisionOcr = v;
          })
        );
    } else {
      contentEl.createEl("p", {
        cls: "bnl-hint",
        text: "提示：文字版 PDF 将 100% 离线免费秒转；若遇到无文字层的纯扫描影印古籍，可在插件设置中选配视觉 OCR 接口。",
      });
    }

    this.progressWidget = createConvertProgressWidget(
      contentEl,
      () => {
        const controller = new ConvertTaskController();
        this.progressWidget?.start(controller);
        void (async () => {
          try {
            await this.onSubmit(this.state, controller, (info) => {
              this.progressWidget?.update(info);
            });
            this.progressWidget?.finish("转换完成！");
            this.close();
          } catch (err) {
            if (err instanceof ConvertCancelledError) {
              this.progressWidget?.finish("已取消转换", true);
              new Notice("已取消 PDF 转换");
            } else {
              this.progressWidget?.finish(
                `转换失败：${err instanceof Error ? err.message : String(err)}`,
                true
              );
            }
          }
        })();
      },
      () => this.close()
    );
  }

  onClose(): void {
    this.progressWidget?.dispose();
    this.progressWidget = null;
    this.contentEl.empty();
  }
}

export class WordConvertModal extends Modal {
  private readonly fileName: string;
  private readonly isRemote: boolean;
  private readonly isCachedLocally: boolean;
  private state: WordConvertModalResult;
  private progressWidget: ProgressWidgetHandle | null = null;
  private readonly onSubmit: (
    opts: WordConvertModalResult,
    controller: ConvertTaskController,
    onProgress: (info: ConvertProgressInfo) => void
  ) => Promise<void>;

  constructor(
    app: App,
    config: {
      fileName: string;
      isRemote: boolean;
      isCachedLocally?: boolean;
      defaults: WordConvertModalResult;
    },
    onSubmit: (
      opts: WordConvertModalResult,
      controller: ConvertTaskController,
      onProgress: (info: ConvertProgressInfo) => void
    ) => Promise<void>
  ) {
    super(app);
    this.fileName = config.fileName;
    this.isRemote = config.isRemote;
    this.isCachedLocally = Boolean(config.isCachedLocally);
    this.state = { ...config.defaults };
    this.onSubmit = onSubmit;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("bnl-modal");
    contentEl.createEl("h3", { text: "Word (.docx) 转 Markdown 笔记" });
    contentEl.createEl("p", {
      cls: "bnl-hint",
      text: `源文件：${this.fileName}（${
        this.isRemote
          ? this.isCachedLocally
            ? "已命中本地缓存，无需重新下载"
            : "来自百度网盘，按需读取后本地无损转换"
          : "来自当前 Obsidian 库，100% 离线转换"
      }）`,
    });

    if (this.fileName.toLowerCase().endsWith(".doc")) {
      contentEl.createEl("p", {
        cls: "bnl-error",
        text: "⚠️ 该文件后缀为旧版 .doc（Word 97-2003）。如果它不是伪装的 .docx，转换会提示失败——请先在 Word 或 WPS 中「另存为 .docx」后再转换。",
      });
    }

    new Setting(contentEl)
      .setName("保存到文件夹")
      .setDesc("例如 1_原典精读、3_我的研究 或 Word转Markdown")
      .addText((t) =>
        t.setValue(this.state.outputFolder).onChange((v) => {
          this.state.outputFolder = v.trim() || "Word转Markdown";
        })
      );

    new Setting(contentEl)
      .setName("保留学术脚注")
      .setDesc("将 Word 里的脚注自动转为 Markdown 脚注（[^1]），保留在文末")
      .addToggle((tg) =>
        tg.setValue(this.state.includeFootnotes).onChange((v) => {
          this.state.includeFootnotes = v;
        })
      );

    if (this.isRemote) {
      new Setting(contentEl)
        .setName("转换后不留本地临时 Word 文件")
        .setDesc("推荐开启：只保留轻巧的 Markdown 笔记与网盘原件链接，不占硬盘和 iCloud")
        .addToggle((tg) =>
          tg.setValue(this.state.deleteTempCache).onChange((v) => {
            this.state.deleteTempCache = v;
          })
        );
    }

    contentEl.createEl("p", {
      cls: "bnl-hint",
      text: "支持还原：多级标题（兼容微软 Word 与 WPS 中文标题）、加粗/斜体/删除线、超链接、有序/无序列表、Markdown 表格与脚注。",
    });

    this.progressWidget = createConvertProgressWidget(
      contentEl,
      () => {
        const controller = new ConvertTaskController();
        this.progressWidget?.start(controller);
        void (async () => {
          try {
            await this.onSubmit(this.state, controller, (info) => {
              this.progressWidget?.update(info);
            });
            this.progressWidget?.finish("转换完成！");
            this.close();
          } catch (err) {
            if (err instanceof ConvertCancelledError) {
              this.progressWidget?.finish("已取消转换", true);
              new Notice("已取消 Word 转换");
            } else {
              this.progressWidget?.finish(
                `转换失败：${err instanceof Error ? err.message : String(err)}`,
                true
              );
            }
          }
        })();
      },
      () => this.close()
    );
  }

  onClose(): void {
    this.progressWidget?.dispose();
    this.progressWidget = null;
    this.contentEl.empty();
  }
}

export interface ExcerptSaveInput {
  bookTitle: string;
  excerptText: string;
  noteText: string;
  pageLabel: string;
  mode: "append" | "standalone";
  saveImage: boolean;
  imageDataUrl: string;
  openCardAfterSave: boolean;
}

export interface ExcerptCardModalOptions {
  item: BaiduFileItem;
  imageDataUrl: string;
  defaultBookTitle: string;
  defaultPageLabel?: string;
  hasOcrConfigured: boolean;
  onRecognize?: (dataUrl: string) => Promise<string>;
  onOpenOcrSettings: () => void;
  onSave: (input: ExcerptSaveInput) => Promise<void>;
}

export class ExcerptCardModal extends Modal {
  private readonly opts: ExcerptCardModalOptions;
  private bookTitle: string;
  private excerptText = "";
  private noteText = "";
  private pageLabel: string;
  private saveMode: "append" | "standalone" = "append";
  private saveImage = false;
  private userEditedExcerpt = false;
  private closed = false;
  private saving = false;

  private statusEl: HTMLElement | null = null;
  private excerptTextarea: HTMLTextAreaElement | null = null;

  constructor(app: App, opts: ExcerptCardModalOptions) {
    super(app);
    this.opts = opts;
    this.bookTitle =
      opts.defaultBookTitle.trim() ||
      opts.item.name.replace(/\.[^.]+$/, "").trim() ||
      opts.item.name;
    this.pageLabel = (opts.defaultPageLabel || "").trim();
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("bnl-modal", "bnl-excerpt-modal");

    contentEl.createEl("h3", { text: "✂️ 截图识字 · 做摘录建索引卡" });

    // Cropped screenshot preview
    const previewWrap = contentEl.createDiv({ cls: "bnl-excerpt-preview-wrap" });
    const imgEl = previewWrap.createEl("img", { cls: "bnl-excerpt-preview-img" });
    imgEl.src = this.opts.imageDataUrl;
    imgEl.alt = "框选截图预览";

    // OCR status & quick actions bar
    const ocrBar = contentEl.createDiv({ cls: "bnl-excerpt-ocr-bar" });
    this.statusEl = ocrBar.createDiv({ cls: "bnl-excerpt-status" });
    const ocrBtns = ocrBar.createDiv({ cls: "bnl-excerpt-ocr-btns" });

    const copyBtn = ocrBtns.createEl("button", { text: "📋 复制截图", cls: "bnl-mini-btn" });
    copyBtn.addEventListener("click", async () => {
      const ok = await copyDataUrlImageToClipboard(this.opts.imageDataUrl);
      new Notice(ok ? "已复制框选截图到剪贴板" : "当前环境不支持自动写入图片到剪贴板");
    });

    if (this.opts.hasOcrConfigured && this.opts.onRecognize) {
      const retryBtn = ocrBtns.createEl("button", { text: "🔄 重新识别", cls: "bnl-mini-btn" });
      retryBtn.addEventListener("click", () => {
        void this.runVisionOcr(true);
      });
    } else {
      const cfgBtn = ocrBtns.createEl("button", { text: "⚙️ 配置自动识字", cls: "bnl-mini-btn" });
      cfgBtn.addEventListener("click", () => {
        this.close();
        this.opts.onOpenOcrSettings();
      });
    }

    // Book title / target index card name
    new Setting(contentEl)
      .setName("归属书名 / 索引卡名")
      .setDesc("摘录将写入此书对应的索引卡（如果你在网盘里切换看了别的书，可直接改名）")
      .addText((t) =>
        t
          .setPlaceholder("例如：滴天髓阐微")
          .setValue(this.bookTitle)
          .onChange((v) => {
            this.bookTitle = v.trim();
          })
      );

    // Excerpt text box
    const textSection = contentEl.createDiv({ cls: "bnl-field-block" });
    textSection.createEl("label", {
      text: "摘录原文（可直接修改错字或粘贴识字结果）",
      cls: "bnl-field-label",
    });
    this.excerptTextarea = textSection.createEl("textarea", {
      cls: "bnl-textarea bnl-excerpt-textarea",
    });
    this.excerptTextarea.rows = 5;
    this.excerptTextarea.placeholder = this.opts.hasOcrConfigured
      ? "正在自动识别框选文字，完成后会自动填入这里..."
      : "可直接粘贴系统/微信识字结果，或手动记录关键句...";
    this.excerptTextarea.addEventListener("input", () => {
      this.userEditedExcerpt = true;
      this.excerptText = this.excerptTextarea?.value || "";
    });

    // Page number & reflection
    new Setting(contentEl)
      .setName("页码 / 位置（选填）")
      .setDesc("例如 P.42 或 卷二 第18页，方便日后翻原书核对")
      .addText((t) =>
        t
          .setPlaceholder("例如 P.42")
          .setValue(this.pageLabel)
          .onChange((v) => {
            this.pageLabel = v.trim();
          })
      );

    const noteSection = contentEl.createDiv({ cls: "bnl-field-block" });
    noteSection.createEl("label", {
      text: "我的批注 / 感悟（选填）",
      cls: "bnl-field-label",
    });
    const noteArea = noteSection.createEl("textarea", {
      cls: "bnl-textarea bnl-note-textarea",
    });
    noteArea.rows = 2;
    noteArea.placeholder = "顺手记一句你的理解、点评或关联思考...";
    noteArea.addEventListener("input", () => {
      this.noteText = noteArea.value;
    });

    // Save mode: append to book index card vs standalone card
    new Setting(contentEl)
      .setName("保存方式")
      .addDropdown((dd) => {
        dd.addOption("append", "追加到本书索引卡（无则自动新建）");
        dd.addOption("standalone", "新建独立摘录卡（双向关联本书索引卡）");
        dd.setValue(this.saveMode);
        dd.onChange((v) => {
          this.saveMode = v === "standalone" ? "standalone" : "append";
        });
      });

    // Choice 3A: Default false (save iCloud space), opt-in to save screenshot
    new Setting(contentEl)
      .setName("同时保存这张截图到笔记中")
      .setDesc("默认关闭（只存纯文字，最省 iCloud 空间）；遇到命盘图、古籍插图或重要图表时再开启")
      .addToggle((tg) =>
        tg.setValue(this.saveImage).onChange((v) => {
          this.saveImage = v;
        })
      );

    // Footer buttons
    const btnRow = contentEl.createDiv({ cls: "bnl-btn-row" });
    const cancelBtn = btnRow.createEl("button", { text: "取消" });
    cancelBtn.addEventListener("click", () => this.close());

    const saveOpenBtn = btnRow.createEl("button", { text: "保存并打开卡片" });
    saveOpenBtn.addEventListener("click", () => {
      void this.handleSave(true, saveOpenBtn, saveKeepBtn);
    });

    const saveKeepBtn = btnRow.createEl("button", {
      text: "保存并继续阅读",
      cls: "mod-cta",
    });
    saveKeepBtn.addEventListener("click", () => {
      void this.handleSave(false, saveOpenBtn, saveKeepBtn);
    });

    // Kick off OCR or zero-API clipboard fallback immediately
    if (this.opts.hasOcrConfigured && this.opts.onRecognize) {
      void this.runVisionOcr(false);
    } else {
      void this.runClipboardFallback();
    }
  }

  private async runVisionOcr(forceOverwrite: boolean): Promise<void> {
    if (!this.opts.onRecognize || this.closed) return;
    this.setStatus("⏳ 正在用视觉 AI 识别框选文字，请稍候 2～3 秒...", false);
    try {
      const text = await this.opts.onRecognize(this.opts.imageDataUrl);
      if (this.closed) return;
      if (forceOverwrite || !this.userEditedExcerpt) {
        this.excerptText = text;
        if (this.excerptTextarea) {
          this.excerptTextarea.value = text;
        }
      }
      if (text) {
        this.setStatus("✅ 已自动识别文字，可直接校对修改后保存", false);
      } else {
        const copied = await copyDataUrlImageToClipboard(this.opts.imageDataUrl);
        this.setStatus(
          copied
            ? "⚠️ 本次未识别出文字（已自动复制截图到剪贴板），可手动补充或勾选保存截图"
            : "⚠️ 本次未识别出文字，可手动补充或勾选保存截图",
          true
        );
      }
    } catch (err) {
      if (this.closed) return;
      const msg = err instanceof Error ? err.message : String(err);
      const copied = await copyDataUrlImageToClipboard(this.opts.imageDataUrl);
      this.setStatus(
        `⚠️ 自动识字失败（${msg}）。${
          copied ? "已自动将截图复制到剪贴板，可用系统/微信识字后粘贴。" : "可点右侧「复制截图」备用。"
        }`,
        true
      );
    }
  }

  private async runClipboardFallback(): Promise<void> {
    const copied = await copyDataUrlImageToClipboard(this.opts.imageDataUrl);
    if (this.closed) return;
    if (copied) {
      this.setStatus(
        "📋 截图已自动复制到剪贴板（尚未配置视觉 AI 接口）。可用系统/微信识字后粘贴到下方，或勾选「同时保存截图」存入索引卡。",
        false
      );
    } else {
      this.setStatus(
        "ℹ️ 尚未配置视觉 AI 接口：可点右侧「复制截图」后用系统/微信识字粘贴，或点「配置自动识字」开启全自动识别。",
        false
      );
    }
  }

  private setStatus(text: string, isError: boolean): void {
    if (!this.statusEl) return;
    this.statusEl.setText(text);
    if (isError) this.statusEl.addClass("bnl-error");
    else this.statusEl.removeClass("bnl-error");
  }

  private async handleSave(
    openCardAfterSave: boolean,
    btn1: HTMLButtonElement,
    btn2: HTMLButtonElement
  ): Promise<void> {
    if (this.saving) return;
    const excerpt = (this.excerptTextarea?.value ?? this.excerptText).trim();
    const note = this.noteText.trim();
    if (!excerpt && !note && !this.saveImage) {
      new Notice("请先等待文字识别完成、输入摘录/批注，或勾选「同时保存这张截图」");
      return;
    }

    this.saving = true;
    btn1.disabled = true;
    btn2.disabled = true;
    try {
      await this.opts.onSave({
        bookTitle:
          this.bookTitle.trim() ||
          this.opts.item.name.replace(/\.[^.]+$/, "").trim() ||
          this.opts.item.name,
        excerptText: excerpt,
        noteText: note,
        pageLabel: this.pageLabel.trim(),
        mode: this.saveMode,
        saveImage: this.saveImage,
        imageDataUrl: this.opts.imageDataUrl,
        openCardAfterSave,
      });
      this.close();
    } catch (err) {
      new Notice(`保存摘录失败：${err instanceof Error ? err.message : String(err)}`);
      this.saving = false;
      btn1.disabled = false;
      btn2.disabled = false;
    }
  }

  onClose(): void {
    this.closed = true;
    this.contentEl.empty();
  }
}
