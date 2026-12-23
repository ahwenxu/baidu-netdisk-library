# Baidu Netdisk Library (百度网盘资料库)

A free, minimalist, open-source Obsidian plugin that connects your vault directly to your personal **Baidu Netdisk (百度网盘)** without syncing large PDFs/books into local storage or bloating iCloud / Obsidian Sync.

- **Zero third-party servers, 100% open-source (MIT)** — connects directly from your device to the official Baidu Netdisk Open Platform using your own personal OAuth app.
- **Zero-download online PDF preview (Desktop)** — open Baidu Netdisk's native web preview inside an Obsidian tab without downloading files locally or consuming iCloud storage; gracefully opens in browser/app on mobile.
- **Drag-to-crop screenshot OCR → Index cards (Desktop)** — draw a box over any passage or scanned ancient text inside the preview, recognize text via your own OpenAI-compatible Vision API (or auto-copy screenshot to clipboard with zero API keys), and append directly to the book's index card or a standalone excerpt card (text-only by default to keep iCloud lightweight; opt-in screenshot attachment).
- **Built-in PDF & Word (`.docx`) to Markdown** — offline text-layer PDF extraction (powered by Obsidian's built-in `pdf.js`) and zero-dependency `.docx` converter with a live progress bar, pause/resume, and instant cancel.
- **Lightweight directory index for AI** — export any Baidu Netdisk folder tree as a compact Markdown directory with clickable `obsidian://baidu-library` cloud links.
- **10-second mobile pairing** — encrypt credentials locally with Web Crypto AES-256-GCM (`BNL1:...`) to connect iPhone/iPad/Android quickly.

---

## Platform Support

| Feature | Desktop (macOS / Windows / Linux) | Mobile (iOS / Android) |
| --- | :---: | :---: |
| Browse & search Baidu Netdisk sidebar | Yes | Yes |
| Lightweight cloud links & knowledge cards | Yes | Yes |
| Zero-download online preview | Embedded tab inside Obsidian | Opens in mobile browser / Baidu app |
| Drag-crop screenshot OCR → Excerpt card | Yes | — |
| On-demand local cache & 1-click cleanup | Yes | Yes |
| PDF & Word (`.docx`) → Markdown (progress, pause, cancel) | Yes | Yes |
| AES-256-GCM encrypted pairing code | Export & Import | Import |

---

## Quick Start

1. Register a free personal app on the [Baidu Netdisk Open Platform](https://pan.baidu.com/union) to obtain your own `AppKey` and `SecretKey`.
2. Open **Settings → Community plugins → Baidu Netdisk Library**, paste your `AppKey` and `SecretKey`, and complete **Device Code / QR Authorization**.
3. Click the cloud icon docked in the right sidebar to browse or search your Baidu Netdisk folders.
4. Click **Online Preview (在线预览)** on any PDF to read without downloading, then click **✂️ 框选截图识字** to crop any passage and save it straight into your book's index card.

For a detailed Chinese step-by-step guide, see [docs/安装与百度密钥获取指南.md](./docs/安装与百度密钥获取指南.md).

---

## Network & Privacy Disclosures

This plugin communicates **only** with endpoints explicitly initiated or configured by the user:

1. **Baidu Netdisk Official APIs (`openapi.baidu.com`, `pan.baidu.com`, `d.pcs.baidu.com`)**: Used solely for OAuth2 authentication, listing/searching your own files, and on-demand downloading when you click "Download local" or "Convert to Markdown". Your credentials stay stored locally in your vault's plugin data (`data.json`).
2. **Baidu Netdisk Web Preview (`pan.baidu.com`, Desktop only)**: When you click "Online Preview" on desktop, an isolated Electron `<webview>` (`partition="persist:bnl-baidu-web"`) loads Baidu Netdisk's official web interface so PDFs render in the cloud with zero local download.
3. **Optional User-Configured Vision OCR Endpoint**: Disabled by default. Only when you fill in your own OpenAI-compatible Vision API Base URL, API Key, and model name — and explicitly trigger screenshot OCR or scanned-PDF OCR — does the plugin send the cropped image to your chosen provider.
4. **No telemetry, no analytics, no ads, no intermediary proxy server.**

---

## 中文简介（自用极简 · 兼容 iCloud）

专为「**平时用 iCloud 同步 Obsidian 笔记，但大量 PDF / 古籍 / Word 研究资料留在百度网盘**」的用户打造：

- **0 下载在线预览（电脑端）**：在 Obsidian 内直接开标签页调用百度网盘在线预览，不占硬盘、不拖慢 iCloud；同时保留「下载本地」备用按钮，手机端自动跳浏览器/网盘 App 打开。
- **预览内框选截图识字 → 写入索引卡**：看书时点顶部 **「✂️ 框选截图识字」**，拖框松手即可调用你自己的视觉 AI 接口 2 秒出字（不配 API 也会自动复制截图到剪贴板兜底），一键追加到本书索引卡或新建独立摘录卡；默认只存纯文字最省 iCloud，遇到重要图表可勾选附带截图。
- **内置 PDF / Word (`.docx`) 转 Markdown**：纯离线免费转换，支持实时进度条、暂停/继续与随时取消。
- **AI 省 Token 目录索引**：一键把指定网盘目录导出为极轻量的 Markdown 目录卡片。
- **电脑 10 秒配对手机**：本地 AES-256-GCM 加密配对码，手机端粘贴即连。

详细零基础中文教程请看：[docs/安装与百度密钥获取指南.md](./docs/安装与百度密钥获取指南.md)。

---

## Development & Tests

Zero external runtime dependencies (builds with Node.js 22+ built-in TypeScript stripping):

```bash
npm run build
npm test
```

## License

[MIT](./LICENSE)
