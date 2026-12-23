import { loadPdfJs } from "obsidian";
import { buildBaiduWebUrl, buildObsidianProtocolUrl } from "./card-generator";
import { ConvertProgressInfo, ConvertTaskController } from "./convert-controller";
import { recognizeImageDataUrl } from "./ocr-client";
import { BaiduFileItem, HttpRequester, formatBytes } from "./types";

export interface PdfTextItem {
  str: string;
  transform?: number[];
  width?: number;
  height?: number;
  hasEOL?: boolean;
}

export interface PdfOutlineNode {
  title: string;
  level: number;
  pageNumber?: number;
}

export interface PdfConvertOptions {
  pageRangeExpr?: string;
  includePageMarkers: boolean;
  includeToc: boolean;
  stripIsolatedPageNumbers: boolean;
  useVisionOcr?: boolean;
  ocrConfig?: {
    endpoint: string;
    apiKey: string;
    model: string;
    http: HttpRequester;
  };
  sourceBaiduItem?: BaiduFileItem;
  sourceLocalPath?: string;
  todayStr?: string;
  controller?: ConvertTaskController;
  onProgress?: (currentIdx: number, totalSelected: number, pageNum: number, stage: string) => void;
  onProgressInfo?: (info: ConvertProgressInfo) => void;
}

export interface PdfConvertResult {
  markdown: string;
  totalPages: number;
  convertedPages: number;
  totalChars: number;
  likelyScanned: boolean;
  usedVisionOcr: boolean;
  outlineCount: number;
}

interface VisualLine {
  y: number;
  x: number;
  fontSize: number;
  text: string;
}

const CJK_CHAR_RE = /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/;
const CHAPTER_HEADING_RE =
  /^(?:第[一二三四五六七八九十百千万零〇0-9]+[章节卷回篇部讲节]|Chapter\s+\d+|CHAPTER\s+\d+|Part\s+[IVX\d]+|[一二三四五六七八九十]+、|\d+\.\d*\s+\S)/;
const LIST_ITEM_RE = /^(?:[-•●▪◆◇*]\s+|\d+[.、)]\s+|[（(][一二三四五六七八九十0-9]+[)）]\s*)/;
const ISOLATED_PAGE_NUM_RE = /^[\s\-—–·]*\d{1,5}[\s\-—–·]*$/;
const SENTENCE_END_RE = /[。！？；：….”’」』）)!?;:]$/;

/**
 * Parse page range strings like "", "all", "1-20", "1-3, 8, 12-15" into sorted 1-based page numbers.
 */
export function parsePageRange(expr: string | undefined, totalPages: number): number[] {
  if (totalPages <= 0) return [];
  const raw = (expr || "").trim().toLowerCase();
  if (!raw || raw === "all" || raw === "全部" || raw === "*") {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const pages = new Set<number>();
  const normalized = raw.replace(/[，、；;]/g, ",").replace(/[～~—–]/g, "-");
  for (const part of normalized.split(",")) {
    const token = part.trim();
    if (!token) continue;
    const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      let start = parseInt(rangeMatch[1], 10);
      let end = parseInt(rangeMatch[2], 10);
      if (start > end) [start, end] = [end, start];
      start = Math.max(1, start);
      end = Math.min(totalPages, end);
      for (let p = start; p <= end; p++) pages.add(p);
      continue;
    }
    if (/^\d+$/.test(token)) {
      const p = parseInt(token, 10);
      if (p >= 1 && p <= totalPages) pages.add(p);
    }
  }

  const sorted = Array.from(pages).sort((a, b) => a - b);
  if (sorted.length === 0) {
    throw new Error(`页码范围「${expr}」无效（本书共 ${totalPages} 页，示例：1-20 或 1-5, 10, 18-25）`);
  }
  return sorted;
}

function smartJoinTokens(prev: string, next: string, gapPx: number, fontSize: number): string {
  if (!prev) return next;
  if (!next) return prev;
  const lastChar = prev[prev.length - 1];
  const firstChar = next[0];

  // If either side already has whitespace, normalize cleanly
  if (/\s$/.test(prev) || /^\s/.test(next)) {
    const pTrim = prev.replace(/\s+$/, "");
    const nTrim = next.replace(/^\s+/, "");
    if (!pTrim || !nTrim) return pTrim + nTrim;
    if (CJK_CHAR_RE.test(pTrim[pTrim.length - 1]) && CJK_CHAR_RE.test(nTrim[0]) && gapPx < fontSize * 1.4) {
      return pTrim + nTrim;
    }
    return `${pTrim} ${nTrim}`;
  }

  // Adjacent CJK characters without wide column gap -> join directly without artificial spaces
  if (CJK_CHAR_RE.test(lastChar) && CJK_CHAR_RE.test(firstChar)) {
    return gapPx > fontSize * 1.5 ? `${prev}  ${next}` : `${prev}${next}`;
  }

  // Latin words separated by noticeable horizontal gap -> insert single space
  if (gapPx > fontSize * 0.22) {
    return `${prev} ${next}`;
  }
  return `${prev}${next}`;
}

export function reconstructPageLines(items: PdfTextItem[]): VisualLine[] {
  const positioned: Array<{
    str: string;
    x: number;
    y: number;
    width: number;
    fontSize: number;
  }> = [];

  for (const item of items) {
    if (!item || typeof item.str !== "string") continue;
    const text = item.str.replace(/\u0000/g, "");
    if (!text.trim()) continue;
    const tr = Array.isArray(item.transform) && item.transform.length >= 6 ? item.transform : [12, 0, 0, 12, 0, 0];
    const fontSize = Math.max(6, Math.abs(item.height || Math.hypot(tr[0], tr[1]) || 12));
    positioned.push({
      str: text,
      x: tr[4],
      y: tr[5],
      width: Math.max(0, Number(item.width || 0)),
      fontSize,
    });
  }

  if (positioned.length === 0) return [];

  // PDF coordinate Y grows upwards -> sort top-to-bottom (descending Y), then left-to-right (ascending X)
  positioned.sort((a, b) => {
    const tol = Math.max(2.5, Math.min(a.fontSize, b.fontSize) * 0.45);
    if (Math.abs(a.y - b.y) > tol) return b.y - a.y;
    return a.x - b.x;
  });

  const groups: Array<typeof positioned> = [];
  for (const piece of positioned) {
    const lastGroup = groups[groups.length - 1];
    if (!lastGroup) {
      groups.push([piece]);
      continue;
    }
    const ref = lastGroup[0];
    const tol = Math.max(2.5, Math.min(ref.fontSize, piece.fontSize) * 0.45);
    if (Math.abs(piece.y - ref.y) <= tol) {
      lastGroup.push(piece);
    } else {
      groups.push([piece]);
    }
  }

  const lines: VisualLine[] = [];
  for (const grp of groups) {
    grp.sort((a, b) => a.x - b.x);
    let lineText = "";
    let prevRight = grp[0].x;
    let maxFont = grp[0].fontSize;

    for (let i = 0; i < grp.length; i++) {
      const seg = grp[i];
      if (seg.fontSize > maxFont) maxFont = seg.fontSize;
      const gap = i === 0 ? 0 : seg.x - prevRight;
      lineText = smartJoinTokens(lineText, seg.str, gap, seg.fontSize);
      const estWidth = seg.width > 0 ? seg.width : seg.str.length * seg.fontSize * 0.55;
      prevRight = Math.max(prevRight, seg.x + estWidth);
    }

    const cleaned = lineText.replace(/[ \t]{2,}/g, " ").trim();
    if (cleaned) {
      lines.push({
        y: grp[0].y,
        x: grp[0].x,
        fontSize: maxFont,
        text: cleaned,
      });
    }
  }

  return lines;
}

function median(values: number[]): number {
  if (values.length === 0) return 12;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function mergeWrappedLine(prev: string, next: string): string {
  if (!prev) return next;
  if (!next) return prev;
  // Fix English hyphenation across line break: "phenomeno-" + "logy" -> "phenomenology"
  if (/[A-Za-z]-$/.test(prev) && /^[a-z]/.test(next)) {
    return prev.slice(0, -1) + next;
  }
  const lastChar = prev[prev.length - 1];
  const firstChar = next[0];
  if (CJK_CHAR_RE.test(lastChar) && CJK_CHAR_RE.test(firstChar)) {
    return `${prev}${next}`;
  }
  return `${prev} ${next}`;
}

export function formatPageLinesToMarkdown(
  lines: VisualLine[],
  bodyFontSize: number,
  stripIsolatedPageNumbers = true
): string {
  if (lines.length === 0) return "";

  const filtered = lines.filter((line, idx) => {
    if (!stripIsolatedPageNumbers) return true;
    const isEdge = idx === 0 || idx === lines.length - 1;
    if (isEdge && ISOLATED_PAGE_NUM_RE.test(line.text)) return false;
    return true;
  });

  if (filtered.length === 0) return "";

  const yGaps: number[] = [];
  for (let i = 1; i < filtered.length; i++) {
    const dy = filtered[i - 1].y - filtered[i].y;
    if (dy > 0 && dy < bodyFontSize * 4) yGaps.push(dy);
  }
  const normalLineStep = yGaps.length > 0 ? median(yGaps) : bodyFontSize * 1.35;

  const blocks: string[] = [];
  let para = "";
  let prevLine: VisualLine | null = null;

  const flushPara = () => {
    if (para.trim()) blocks.push(para.trim());
    para = "";
  };

  for (const line of filtered) {
    const text = line.text;
    const isLargeHeading = line.fontSize >= bodyFontSize * 1.22 && text.length <= 70;
    const isChapterPattern = CHAPTER_HEADING_RE.test(text) && text.length <= 60;
    const isList = LIST_ITEM_RE.test(text);

    if (isLargeHeading || isChapterPattern) {
      flushPara();
      const level = line.fontSize >= bodyFontSize * 1.45 ? "##" : "###";
      blocks.push(`${level} ${text}`);
      prevLine = line;
      continue;
    }

    if (isList) {
      flushPara();
      const normalizedItem = text.replace(/^[•●▪◆◇*]\s+/, "- ");
      blocks.push(normalizedItem);
      prevLine = line;
      continue;
    }

    if (!prevLine) {
      para = text;
      prevLine = line;
      continue;
    }

    const verticalGap = prevLine.y - line.y;
    const indentShift = line.x - prevLine.x;
    const startsNewParagraph =
      verticalGap > normalLineStep * 1.45 ||
      (indentShift > bodyFontSize * 1.3 && SENTENCE_END_RE.test(para)) ||
      (para.length > 12 && SENTENCE_END_RE.test(para) && prevLine.text.length < 22);

    if (startsNewParagraph) {
      flushPara();
      para = text;
    } else {
      para = mergeWrappedLine(para, text);
    }
    prevLine = line;
  }

  flushPara();
  return blocks.join("\n\n");
}

export function buildPdfMarkdownDocument(params: {
  title: string;
  totalPages: number;
  pageBodies: Array<{ pageNumber: number; markdown: string }>;
  outline: PdfOutlineNode[];
  includePageMarkers: boolean;
  includeToc: boolean;
  likelyScanned: boolean;
  usedVisionOcr: boolean;
  sourceBaiduItem?: BaiduFileItem;
  sourceLocalPath?: string;
  todayStr?: string;
}): string {
  const today = params.todayStr || new Date().toISOString().slice(0, 10);
  const cleanTitle = params.title.replace(/\.pdf$/i, "").trim() || "未命名PDF";
  const pageNumbers = params.pageBodies.map((p) => p.pageNumber);
  const rangeSummary =
    pageNumbers.length === params.totalPages
      ? `全本共 ${params.totalPages} 页`
      : `第 ${pageNumbers[0]}–${pageNumbers[pageNumbers.length - 1]} 页（已转 ${pageNumbers.length} / ${params.totalPages} 页）`;

  const lines: string[] = [
    `# ${cleanTitle}`,
    "",
    "> 一句话核心要点：（读完后写一句摘要，方便回顾和给 AI 省 Token）",
    "",
    `- 转换日期：${today}`,
    `- 转换范围：${rangeSummary}${params.usedVisionOcr ? "（视觉 OCR 识别）" : "（离线文本层提取）"}`,
  ];

  if (params.sourceBaiduItem) {
    const item = params.sourceBaiduItem;
    const openUrl = buildObsidianProtocolUrl(item);
    const webUrl = buildBaiduWebUrl(item.path);
    lines.push(`- 百度网盘原件：\`${item.path}\`（${formatBytes(item.size)}）`);
    lines.push(`- 快捷打开：[☁️ 从百度网盘打开原 PDF](${openUrl}) ｜ [🌐 在网页版定位](${webUrl})`);
  } else if (params.sourceLocalPath) {
    lines.push(`- 本地原件：[[${params.sourceLocalPath}]]`);
  }

  lines.push("");

  if (params.likelyScanned && !params.usedVisionOcr) {
    lines.push(
      "> ⚠️ **检测到该 PDF 基本没有内置文字层（大概率是扫描影印版）**。",
      "> 离线引擎只能提取文字版 PDF；如果你需要把扫描版古籍或老书转成 Markdown，可以在「百度网盘资料库 → 设置 → 扫描版 PDF 视觉 OCR（可选）」里填入任意兼容 OpenAI 的视觉大模型接口后再点转换。",
      ""
    );
  }

  if (params.includeToc && params.outline.length > 0) {
    lines.push("## 原书目录（PDF 书签）", "");
    for (const node of params.outline.slice(0, 120)) {
      const indent = "  ".repeat(Math.min(4, Math.max(0, node.level)));
      const pg = node.pageNumber ? `（第 ${node.pageNumber} 页）` : "";
      lines.push(`${indent}- ${node.title}${pg}`);
    }
    lines.push("");
  }

  lines.push("---", "");

  for (const p of params.pageBodies) {
    if (params.includePageMarkers) {
      lines.push(`> **第 ${p.pageNumber} 页**`, "");
    }
    lines.push(p.markdown || "*（本页未提取到文字内容）*", "");
  }

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

async function extractOutlineNodes(pdfDoc: any): Promise<PdfOutlineNode[]> {
  try {
    const rawOutline = await pdfDoc.getOutline();
    if (!Array.isArray(rawOutline) || rawOutline.length === 0) return [];
    const nodes: PdfOutlineNode[] = [];

    const walk = async (list: any[], level: number) => {
      for (const entry of list) {
        if (!entry || !entry.title) continue;
        let pageNumber: number | undefined;
        try {
          let dest = entry.dest;
          if (typeof dest === "string") {
            dest = await pdfDoc.getDestination(dest);
          }
          if (Array.isArray(dest) && dest[0]) {
            const idx = await pdfDoc.getPageIndex(dest[0]);
            if (Number.isFinite(idx)) pageNumber = idx + 1;
          }
        } catch {
          // Ignore malformed bookmark destinations
        }
        nodes.push({ title: String(entry.title).trim(), level, pageNumber });
        if (Array.isArray(entry.items) && entry.items.length > 0 && nodes.length < 200) {
          await walk(entry.items, level + 1);
        }
      }
    };

    await walk(rawOutline, 0);
    return nodes;
  } catch {
    return [];
  }
}

async function renderPageToJpegDataUrl(page: any): Promise<string> {
  const viewport = page.getViewport({ scale: 1.6 });
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(2200, Math.ceil(viewport.width));
  canvas.height = Math.min(3000, Math.ceil(viewport.height));
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("无法创建画布上下文以渲染扫描页");
  }
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas.toDataURL("image/jpeg", 0.85);
}

async function ocrImageDataUrl(
  dataUrl: string,
  ocr: NonNullable<PdfConvertOptions["ocrConfig"]>
): Promise<string> {
  return recognizeImageDataUrl(dataUrl, ocr, "page");
}

/**
 * Convert raw PDF bytes into clean Markdown using Obsidian's built-in `loadPdfJs()`
 * (100% offline & free for text-layer PDFs; optional Vision OCR for scanned PDFs).
 */
export async function convertPdfBufferToMarkdown(
  pdfData: ArrayBuffer,
  title: string,
  options: PdfConvertOptions
): Promise<PdfConvertResult> {
  const controller = options.controller;
  await controller?.checkpoint();

  options.onProgressInfo?.({
    percent: 20,
    stage: "加载 PDF 引擎与目录结构",
  });

  const pdfjsLib = await loadPdfJs();
  await controller?.checkpoint();

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(pdfData.slice(0)),
  });
  const pdfDoc = controller
    ? await controller.raceCancel<any>(loadingTask.promise)
    : await loadingTask.promise;

  try {
    await controller?.checkpoint();
    const totalPages = Number(pdfDoc.numPages || 0);
    const targetPages = parsePageRange(options.pageRangeExpr, totalPages);
    const outline = options.includeToc ? await extractOutlineNodes(pdfDoc) : [];
    const willUseOcr = Boolean(
      options.useVisionOcr &&
        options.ocrConfig?.endpoint &&
        options.ocrConfig?.apiKey &&
        options.ocrConfig?.model
    );

    // First pass: extract text lines for selected pages so we know global median body font size
    const extractedPages: Array<{ pageNumber: number; lines: VisualLine[]; rawPage?: any }> = [];
    const allFontSizes: number[] = [];
    let totalChars = 0;
    const textEndPct = willUseOcr ? 35 : 90;

    for (let i = 0; i < targetPages.length; i++) {
      await controller?.checkpoint();
      const pageNum = targetPages[i];
      const pct = Math.min(
        textEndPct,
        22 + Math.round(((i + 1) / Math.max(1, targetPages.length)) * (textEndPct - 22))
      );
      options.onProgress?.(i + 1, targetPages.length, pageNum, "提取文字层");
      options.onProgressInfo?.({
        percent: pct,
        stage: "提取 PDF 文字层",
        detail: `第 ${i + 1} / ${targetPages.length} 页（原书第 ${pageNum} 页）`,
      });

      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const lines = reconstructPageLines((textContent.items || []) as PdfTextItem[]);
      for (const l of lines) {
        allFontSizes.push(l.fontSize);
        totalChars += l.text.length;
      }
      extractedPages.push({
        pageNumber: pageNum,
        lines,
        rawPage: willUseOcr ? page : undefined,
      });

      // Keep Obsidian UI responsive so Pause/Cancel clicks respond immediately on long PDFs
      if (i % 3 === 2) {
        await new Promise((r) => window.setTimeout(r, 0));
      }
    }

    await controller?.checkpoint();
    const avgCharsPerPage = targetPages.length > 0 ? totalChars / targetPages.length : 0;
    const likelyScanned = avgCharsPerPage < 15;
    const bodyFontSize = median(allFontSizes);

    const pageBodies: Array<{ pageNumber: number; markdown: string }> = [];
    let usedVisionOcr = false;

    if (willUseOcr && options.ocrConfig) {
      usedVisionOcr = true;
      totalChars = 0;
      for (let i = 0; i < extractedPages.length; i++) {
        await controller?.checkpoint();
        const entry = extractedPages[i];
        const pct = Math.min(
          95,
          36 + Math.round(((i + 1) / Math.max(1, extractedPages.length)) * 59)
        );
        options.onProgress?.(i + 1, extractedPages.length, entry.pageNumber, "视觉 OCR 识别中");
        options.onProgressInfo?.({
          percent: pct,
          stage: "视觉 OCR 识别扫描页",
          detail: `第 ${i + 1} / ${extractedPages.length} 页（原书第 ${entry.pageNumber} 页）`,
        });

        const page = entry.rawPage || (await pdfDoc.getPage(entry.pageNumber));
        const imgUrl = await renderPageToJpegDataUrl(page);
        await controller?.checkpoint();
        const ocrPromise = ocrImageDataUrl(imgUrl, options.ocrConfig);
        const mdText = controller ? await controller.raceCancel(ocrPromise) : await ocrPromise;
        totalChars += mdText.length;
        pageBodies.push({ pageNumber: entry.pageNumber, markdown: mdText });
      }
    } else {
      options.onProgressInfo?.({
        percent: 94,
        stage: "智能重组标题与段落",
      });
      for (const entry of extractedPages) {
        await controller?.checkpoint();
        const mdText = formatPageLinesToMarkdown(
          entry.lines,
          bodyFontSize,
          options.stripIsolatedPageNumbers
        );
        pageBodies.push({ pageNumber: entry.pageNumber, markdown: mdText });
      }
    }

    await controller?.checkpoint();
    const markdown = buildPdfMarkdownDocument({
      title,
      totalPages,
      pageBodies,
      outline,
      includePageMarkers: options.includePageMarkers,
      includeToc: options.includeToc,
      likelyScanned,
      usedVisionOcr,
      sourceBaiduItem: options.sourceBaiduItem,
      sourceLocalPath: options.sourceLocalPath,
      todayStr: options.todayStr,
    });

    options.onProgressInfo?.({
      percent: 100,
      stage: "转换完成",
    });

    return {
      markdown,
      totalPages,
      convertedPages: targetPages.length,
      totalChars,
      likelyScanned,
      usedVisionOcr,
      outlineCount: outline.length,
    };
  } finally {
    try {
      await pdfDoc.destroy();
    } catch {
      // Ignore cleanup errors
    }
  }
}
