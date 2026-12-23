import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type BaiduNetdiskLibraryPlugin from "./main";
import { DeviceAuthModal, PairingExportModal, PairingImportModal } from "./modals";
import { formatBytes, normalizeNetdiskPath } from "./types";

export class BaiduLibrarySettingTab extends PluginSettingTab {
  private readonly plugin: BaiduNetdiskLibraryPlugin;

  constructor(app: App, plugin: BaiduNetdiskLibraryPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("p", {
      cls: "setting-item-description",
      text: "纯本地直连你自己的百度网盘开放平台应用，不经过任何第三方服务器。原文件留在网盘，Obsidian 中只放轻量资料卡与云链接，与 iCloud 同步完全兼容。",
    });

    // Section 1: Connection Status
    new Setting(containerEl).setName("1. 连接状态与授权").setHeading();

    const connected = this.plugin.client.isConnected();
    const vipLabels = ["普通账号", "普通会员", "超级会员"];
    const statusDesc = connected
      ? `已连接账号：${this.plugin.settings.userName || "已授权"}（${vipLabels[this.plugin.settings.vipType] || "个人账号"}）`
      : "尚未连接。请先填好下方 AppKey / SecretKey，然后点「扫码/设备码授权」；手机端可直接点「导入配对码」。";

    const connSetting = new Setting(containerEl).setName("当前状态").setDesc(statusDesc);
    if (connected) {
      connSetting.addButton((b) =>
        b
          .setButtonText("打开网盘侧边栏")
          .setCta()
          .onClick(async () => {
            await this.plugin.activateSidebarView();
          })
      );
      connSetting.addButton((b) =>
        b.setButtonText("导出手机配对码").onClick(() => {
          const s = this.plugin.settings;
          new PairingExportModal(this.app, {
            appKey: s.appKey,
            secretKey: s.secretKey,
            accessToken: s.accessToken,
            refreshToken: s.refreshToken,
            expiresAt: s.expiresAt,
            userName: s.userName,
            vipType: s.vipType,
            defaultRootDir: s.defaultRootDir,
          }).open();
        })
      );
      connSetting.addButton((b) =>
        b
          .setButtonText("断开授权")
          .setWarning()
          .onClick(async () => {
            this.plugin.settings.accessToken = "";
            this.plugin.settings.refreshToken = "";
            this.plugin.settings.expiresAt = 0;
            this.plugin.settings.userName = "";
            await this.plugin.saveSettings();
            this.plugin.refreshSidebar();
            this.display();
            new Notice("已清除本机百度网盘授权");
          })
      );
    } else {
      connSetting.addButton((b) =>
        b
          .setButtonText("扫码 / 设备码授权")
          .setCta()
          .onClick(() => {
            if (!this.plugin.client.isConfigured()) {
              new Notice("请先在下方填写 AppKey 和 SecretKey");
              return;
            }
            new DeviceAuthModal(this.app, this.plugin.client, async () => {
              await this.plugin.activateSidebarView();
              this.plugin.refreshSidebar();
              this.display();
            }).open();
          })
      );
      connSetting.addButton((b) =>
        b.setButtonText("导入配对码（手机推荐）").onClick(() => {
          new PairingImportModal(this.app, async (payload) => {
            this.plugin.settings.appKey = payload.appKey;
            this.plugin.settings.secretKey = payload.secretKey;
            this.plugin.settings.accessToken = payload.accessToken;
            this.plugin.settings.refreshToken = payload.refreshToken;
            this.plugin.settings.expiresAt = payload.expiresAt;
            this.plugin.settings.userName = payload.userName;
            this.plugin.settings.vipType = payload.vipType;
            await this.plugin.saveSettings();
            await this.plugin.activateSidebarView();
            this.plugin.refreshSidebar();
            this.display();
          }).open();
        })
      );
    }

    new Setting(containerEl)
      .setName("百度开放平台 AppKey")
      .setDesc("在 pan.baidu.com/union 免费创建个人应用后获得（仅保存在本机）")
      .addText((text) =>
        text
          .setPlaceholder("粘贴你的 AppKey")
          .setValue(this.plugin.settings.appKey)
          .onChange(async (value) => {
            this.plugin.settings.appKey = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("百度开放平台 SecretKey")
      .setDesc("用于自动刷新 30 天有效期令牌，切勿分享给他人")
      .addText((text) => {
        text.inputEl.type = "password";
        text
          .setPlaceholder("粘贴你的 SecretKey")
          .setValue(this.plugin.settings.secretKey)
          .onChange(async (value) => {
            this.plugin.settings.secretKey = value.trim();
            await this.plugin.saveSettings();
          });
      });

    // Section 2: Per-Vault Preferences
    new Setting(containerEl).setName("2. 本库专属路径").setHeading();

    new Setting(containerEl)
      .setName("默认打开的网盘目录")
      .setDesc("不同库可分别设置：例如八字命理填 /八字，内丹学填 /内丹学，现象学填 /现象学")
      .addText((text) =>
        text
          .setPlaceholder("/")
          .setValue(this.plugin.settings.defaultRootDir)
          .onChange(async (value) => {
            this.plugin.settings.defaultRootDir = normalizeNetdiskPath(value || "/");
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("「建资料卡」保存目录")
      .setDesc("点击建资料卡时，新笔记自动存放到本库的哪个文件夹（例如 1_原典精读 或 3_我的研究）")
      .addText((text) =>
        text
          .setPlaceholder("网盘资料卡")
          .setValue(this.plugin.settings.cardFolder)
          .onChange(async (value) => {
            this.plugin.settings.cardFolder = value.trim() || "网盘资料卡";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("轻量目录索引保存路径")
      .setDesc("一键导出网盘资料目录时的默认保存文件名")
      .addText((text) =>
        text
          .setPlaceholder("01_百度网盘资料目录.md")
          .setValue(this.plugin.settings.indexOutputPath)
          .onChange(async (value) => {
            this.plugin.settings.indexOutputPath = value.trim() || "01_百度网盘资料目录.md";
            await this.plugin.saveSettings();
          })
      );

    // Section 3: Online Preview, Excerpt & Cache Protection
    new Setting(containerEl).setName("3. 在线预览、截图摘录与 iCloud 瘦身").setHeading();

    new Setting(containerEl)
      .setName("点击云链接时的默认打开方式")
      .setDesc("推荐「百度在线预览」：电脑端在 Obsidian 内直接零下载浏览并支持框选截图识字，手机端自动跳浏览器/网盘打开")
      .addDropdown((dd) => {
        dd.addOption("online", "百度网盘在线预览（0 下载，推荐）");
        dd.addOption("local", "下载到本地缓存后用 Obsidian 打开");
        dd.setValue(this.plugin.settings.defaultOpenMode || "online");
        dd.onChange(async (value) => {
          this.plugin.settings.defaultOpenMode = value === "local" ? "local" : "online";
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("摘录配图保存目录（按需保存）")
      .setDesc("框选截图摘录默认只存纯文字（最省 iCloud 空间）；只有当你在摘录弹窗里手动勾选「同时保存截图」时，图片才会存到此目录")
      .addText((text) =>
        text
          .setPlaceholder("网盘资料卡/摘录配图")
          .setValue(this.plugin.settings.excerptImageFolder)
          .onChange(async (value) => {
            this.plugin.settings.excerptImageFolder = value.trim() || "网盘资料卡/摘录配图";
            await this.plugin.saveSettings();
          })
      );

    const stats = this.plugin.cacheManager.getCacheStats();
    new Setting(containerEl)
      .setName("本地缓存文件夹（备用下载阅读）")
      .setDesc(`当前缓存：${stats.fileCount} 份文件（共 ${formatBytes(stats.totalBytes)}）。仅当你手动点「下载本地」时才会使用此目录。`)
      .addText((text) =>
        text
          .setPlaceholder("_baidu_cache")
          .setValue(this.plugin.settings.cacheFolder)
          .onChange(async (value) => {
            this.plugin.settings.cacheFolder = value.trim() || "_baidu_cache";
            await this.plugin.saveSettings();
          })
      )
      .addButton((b) =>
        b.setButtonText("立即清空缓存").onClick(async () => {
          await this.plugin.clearCacheWithNotice();
          this.plugin.refreshSidebar();
          this.display();
        })
      );

    new Setting(containerEl)
      .setName("大文件下载提醒阈值（MB）")
      .setDesc("超过此大小的文件在手动点「下载本地」前会先弹窗确认，防止手机端误下大体积文件")
      .addText((text) =>
        text
          .setValue(String(this.plugin.settings.maxAutoDownloadMB))
          .onChange(async (value) => {
            const num = parseInt(value, 10);
            if (Number.isFinite(num) && num >= 1) {
              this.plugin.settings.maxAutoDownloadMB = num;
              await this.plugin.saveSettings();
            }
          })
      );

    // Section 4: Built-in PDF & Word to Markdown
    new Setting(containerEl).setName("4. 内置 PDF / Word 转 Markdown").setHeading();
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text: "文字版 PDF 与新版 Word (.docx) 均在本地 100% 离线免费转换（电脑和手机通用），支持转换进度条、暂停/继续与随时取消。",
    });

    new Setting(containerEl)
      .setName("PDF 转换结果保存目录")
      .setDesc("例如 1_原典精读、3_我的研究 或 PDF转Markdown")
      .addText((text) =>
        text
          .setPlaceholder("PDF转Markdown")
          .setValue(this.plugin.settings.pdfOutputFolder)
          .onChange(async (value) => {
            this.plugin.settings.pdfOutputFolder = value.trim() || "PDF转Markdown";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Word (.docx) 转换结果保存目录")
      .setDesc("点击网盘或本地 .docx 的「转 Markdown」时保存到的文件夹")
      .addText((text) =>
        text
          .setPlaceholder("Word转Markdown")
          .setValue(this.plugin.settings.wordOutputFolder)
          .onChange(async (value) => {
            this.plugin.settings.wordOutputFolder = value.trim() || "Word转Markdown";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("默认保留每页页码标注")
      .setDesc("在每页正文前保留「> 第 X 页」，方便论文/古籍引用核对原页码")
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.pdfIncludePageMarkers).onChange(async (v) => {
          this.plugin.settings.pdfIncludePageMarkers = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("网盘 PDF 转换后不留本地临时文件")
      .setDesc("推荐开启：只保留转换好的轻巧 Markdown 笔记与网盘原件链接，不占 iCloud 空间")
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.pdfDeleteTempCacheAfterConvert).onChange(async (v) => {
          this.plugin.settings.pdfDeleteTempCacheAfterConvert = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl).setName("5. 视觉 AI 自动识字 OCR（可选，截图摘录 & 扫描古籍共用）").setHeading();
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text: "不填也能照常使用（在线预览框选截图会自动复制到剪贴板供你粘贴或存图）。填入任意兼容 OpenAI 格式的视觉大模型接口后，既可实现「预览框选截图 2 秒自动识字入卡」，也可用于「扫描版古籍 PDF 转 Markdown」。",
    });

    new Setting(containerEl)
      .setName("视觉接口地址（Base URL）")
      .setDesc("例如 https://api.siliconflow.cn/v1 或 https://openrouter.ai/api/v1")
      .addText((text) =>
        text
          .setPlaceholder("留空则使用剪贴板/离线模式")
          .setValue(this.plugin.settings.ocrEndpoint)
          .onChange(async (value) => {
            this.plugin.settings.ocrEndpoint = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("视觉接口 API Key")
      .addText((text) => {
        text.inputEl.type = "password";
        text
          .setPlaceholder("可选")
          .setValue(this.plugin.settings.ocrApiKey)
          .onChange(async (value) => {
            this.plugin.settings.ocrApiKey = value.trim();
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("视觉模型名称")
      .setDesc("例如 Qwen/Qwen2.5-VL-72B-Instruct 或 gemini-2.5-flash")
      .addText((text) =>
        text
          .setPlaceholder("可选")
          .setValue(this.plugin.settings.ocrModel)
          .onChange(async (value) => {
            this.plugin.settings.ocrModel = value.trim();
            await this.plugin.saveSettings();
          })
      );
  }
}
