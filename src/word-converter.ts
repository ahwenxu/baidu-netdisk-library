import { buildBaiduWebUrl, buildObsidianProtocolUrl } from "./card-generator";
import { ConvertProgressInfo, ConvertTaskController } from "./convert-controller";
import { BaiduFileItem, formatBytes } from "./types";

export interface WordConvertOptions {
  sourceBaiduItem?: BaiduFileItem;
  sourceLocalPath?: string;
  includeFootnotes?: boolean;
  todayStr?: string;
  controller?: ConvertTaskController;
  onProgress?: (info: ConvertProgressInfo) => void;
}

export interface WordConvertResult {
  markdown: string;
  blockCount: number;
  tableCount: number;
  footnoteCount: number;
  totalChars: number;
}

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: Array<XmlNode | string>;
}

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function isLegacyDocBinary(bytes: Uint8Array): boolean {
  if (bytes.length < OLE2_MAGIC.length) return false;
  for (let i = 0; i < OLE2_MAGIC.length; i++) {
    if (bytes[i] !== OLE2_MAGIC[i]) return false;
  }
  return true;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseAttributes(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z0-9_:\-.]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(attrStr)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? "");
  }
  return attrs;
}

/**
 * Lightweight, zero-dependency XML tree parser compatible with Obsidian Desktop,
 * iOS/Android WebView, and Node.js unit tests.
 */
export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { tag: "__root__", attrs: {}, children: [] };
  const stack: XmlNode[] = [root];
  const tokenRe =
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([A-Za-z0-9_:\-.]+)\s*>|<([A-Za-z0-9_:\-.]+)((?:\s+[^>"']*(?:"[^"]*"|'[^']*'))*\s*)(\/?)>|([^<]+)/g;

  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(xml)) !== null) {
    const parent = stack[stack.length - 1];
    if (m[1] !== undefined) {
      // CDATA
      parent.children.push(m[1]);
    } else if (m[2] !== undefined) {
      // Closing tag
      const closeTag = m[2];
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === closeTag) {
          stack.length = i;
          break;
        }
      }
    } else if (m[3] !== undefined) {
      // Opening or self-closing tag
      const node: XmlNode = {
        tag: m[3],
        attrs: m[4] ? parseAttributes(m[4]) : {},
        children: [],
      };
      parent.children.push(node);
      if (!m[5]) {
        stack.push(node);
      }
    } else if (m[6] !== undefined) {
      // Text node
      parent.children.push(decodeXmlEntities(m[6]));
    }
  }
  return root;
}

function localName(tag: string): string {
  const idx = tag.indexOf(":");
  return idx >= 0 ? tag.slice(idx + 1) : tag;
}

function getAttr(node: XmlNode, shortName: string): string | undefined {
  for (const [k, v] of Object.entries(node.attrs)) {
    if (k === shortName || localName(k) === shortName) return v;
  }
  return undefined;
}

function childElements(node: XmlNode, name?: string): XmlNode[] {
  const res: XmlNode[] = [];
  for (const c of node.children) {
    if (typeof c === "string") continue;
    if (!name || localName(c.tag) === name) res.push(c);
  }
  return res;
}

function firstChild(node: XmlNode, name: string): XmlNode | undefined {
  for (const c of node.children) {
    if (typeof c !== "string" && localName(c.tag) === name) return c;
  }
  return undefined;
}

function findDescendants(node: XmlNode, name: string, out: XmlNode[] = []): XmlNode[] {
  for (const c of node.children) {
    if (typeof c === "string") continue;
    if (localName(c.tag) === name) out.push(c);
    findDescendants(c, name, out);
  }
  return out;
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== "undefined") {
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    const writePromise = writer
      .write(compressed as BufferSource)
      .then(() => writer.close());
    const readPromise = new Response(ds.readable).arrayBuffer();
    const [, outBuf] = await Promise.all([writePromise, readPromise]);
    return new Uint8Array(outBuf);
  }
  throw new Error("当前环境不支持原生 deflate-raw 解压，请升级 Obsidian 到最新版本。");
}

/**
 * Extract named XML entries from a `.docx` ZIP archive by reading its Central Directory.
 * Reading the Central Directory guarantees support for MS Word / WPS files using bit-3 data descriptors.
 */
export async function extractDocxXmlEntries(
  buffer: ArrayBuffer,
  wantedNames: Set<string>
): Promise<Map<string, string>> {
  const bytes = new Uint8Array(buffer);
  if (isLegacyDocBinary(bytes)) {
    throw new Error(
      "检测到这是旧版二进制 .doc 文件（Word 97-2003）。请先用 Word 或 WPS 打开并「另存为 .docx」后再转换，新版 .docx 支持离线一键秒转。"
    );
  }
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error("这不是有效的 .docx 文件（文件头不是 ZIP 格式，可能已损坏或实为旧版 .doc）。");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (signature 0x06054b50) scanning backwards
  const maxScan = Math.min(bytes.length, 65557);
  let eocdOffset = -1;
  for (let pos = bytes.length - 22; pos >= bytes.length - maxScan; pos--) {
    if (pos >= 0 && view.getUint32(pos, true) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("无法解析 .docx 压缩目录结构（文件可能不完整）。");
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder("utf-8");
  const results = new Map<string, string>();

  let offset = cdOffset;
  for (let i = 0; i < entryCount && offset + 46 <= bytes.length; i++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const compressionMethod = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);

    const nameBytes = bytes.subarray(offset + 46, offset + 46 + nameLen);
    const entryName = decoder.decode(nameBytes).replace(/\\/g, "/");
    offset += 46 + nameLen + extraLen + commentLen;

    if (!wantedNames.has(entryName)) continue;

    if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      continue;
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) continue;

    const rawSlice = bytes.subarray(dataStart, dataEnd);
    let plainBytes: Uint8Array;
    if (compressionMethod === 0) {
      plainBytes = rawSlice;
    } else if (compressionMethod === 8) {
      plainBytes = await inflateRawBytes(rawSlice);
    } else {
      throw new Error(`不支持的 .docx 压缩算法（method=${compressionMethod}）`);
    }
    results.set(entryName, decoder.decode(plainBytes));
  }

  return results;
}

interface StyleMeta {
  headingLevel?: number;
  isQuote?: boolean;
}

function parseStylesMap(stylesXml?: string): Map<string, StyleMeta> {
  const map = new Map<string, StyleMeta>();
  if (!stylesXml) return map;
  const root = parseXml(stylesXml);
  for (const styleNode of findDescendants(root, "style")) {
    const styleId = getAttr(styleNode, "styleId");
    if (!styleId) continue;
    const nameNode = firstChild(styleNode, "name");
    const styleName = (nameNode ? getAttr(nameNode, "val") : "") || "";
    const pPr = firstChild(styleNode, "pPr");
    const outlineNode = pPr ? firstChild(pPr, "outlineLvl") : undefined;
    const outlineVal = outlineNode ? getAttr(outlineNode, "val") : undefined;

    const meta: StyleMeta = {};
    if (outlineVal !== undefined && /^\d+$/.test(outlineVal)) {
      const lvl = parseInt(outlineVal, 10);
      if (lvl >= 0 && lvl <= 5) meta.headingLevel = lvl + 1;
    } else {
      const headingMatch =
        styleName.match(/^(?:heading|标题)\s*([1-6])$/i) ||
        styleId.match(/^(?:Heading|heading|标题)([1-6])$/i);
      if (headingMatch) {
        meta.headingLevel = parseInt(headingMatch[1], 10);
      } else if (/^(?:title|主标题)$/i.test(styleName) || /^title$/i.test(styleId)) {
        meta.headingLevel = 1;
      } else if (/^(?:subtitle|副标题)$/i.test(styleName)) {
        meta.headingLevel = 2;
      }
    }

    if (/quote|引用/i.test(styleName) || /quote/i.test(styleId)) {
      meta.isQuote = true;
    }
    if (meta.headingLevel || meta.isQuote) {
      map.set(styleId, meta);
    }
  }
  return map;
}

function parseRelsMap(relsXml?: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!relsXml) return map;
  const root = parseXml(relsXml);
  for (const rel of findDescendants(root, "Relationship")) {
    const id = getAttr(rel, "Id");
    const target = getAttr(rel, "Target");
    if (id && target) map.set(id, target);
  }
  return map;
}

function parseNumberingOrderedMap(numberingXml?: string): Map<string, Map<number, boolean>> {
  const abstractFormats = new Map<string, Map<number, boolean>>();
  const numFormats = new Map<string, Map<number, boolean>>();
  if (!numberingXml) return numFormats;

  const root = parseXml(numberingXml);
  for (const abs of findDescendants(root, "abstractNum")) {
    const absId = getAttr(abs, "abstractNumId");
    if (!absId) continue;
    const lvlMap = new Map<number, boolean>();
    for (const lvl of childElements(abs, "lvl")) {
      const ilvl = parseInt(getAttr(lvl, "ilvl") || "0", 10);
      const numFmtNode = firstChild(lvl, "numFmt");
      const fmt = (numFmtNode ? getAttr(numFmtNode, "val") : "") || "";
      const isOrdered = fmt !== "" && fmt !== "bullet" && fmt !== "none";
      lvlMap.set(ilvl, isOrdered);
    }
    abstractFormats.set(absId, lvlMap);
  }

  for (const num of findDescendants(root, "num")) {
    const numId = getAttr(num, "numId");
    const absRef = firstChild(num, "abstractNumId");
    const absId = absRef ? getAttr(absRef, "val") : undefined;
    if (numId && absId && abstractFormats.has(absId)) {
      numFormats.set(numId, abstractFormats.get(absId)!);
    }
  }
  return numFormats;
}

function isTogglePropOn(rPr: XmlNode | undefined, propName: string): boolean {
  if (!rPr) return false;
  const node = firstChild(rPr, propName);
  if (!node) return false;
  const val = getAttr(node, "val");
  return val !== "0" && val !== "false";
}

function renderRun(runNode: XmlNode, usedFootnotes: Set<string>): string {
  const rPr = firstChild(runNode, "rPr");
  const isBold = isTogglePropOn(rPr, "b");
  const isItalic = isTogglePropOn(rPr, "i");
  const isStrike = isTogglePropOn(rPr, "strike");

  let text = "";
  for (const child of runNode.children) {
    if (typeof child === "string") continue;
    const name = localName(child.tag);
    if (name === "t" || name === "delText") {
      for (const tc of child.children) {
        if (typeof tc === "string") text += tc;
      }
    } else if (name === "tab") {
      text += "  ";
    } else if (name === "br" || name === "cr") {
      text += "\n";
    } else if (name === "footnoteReference") {
      const fnId = getAttr(child, "id");
      if (fnId && /^\d+$/.test(fnId) && parseInt(fnId, 10) > 0) {
        usedFootnotes.add(fnId);
        text += `[^${fnId}]`;
      }
    }
  }

  if (!text) return "";
  if (!text.trim()) return text;

  // Preserve leading/trailing whitespace outside emphasis markers so Markdown stays valid
  const lead = text.match(/^\s*/)?.[0] || "";
  const trail = text.match(/\s*$/)?.[0] || "";
  let core = text.slice(lead.length, text.length - trail.length);

  if (isStrike) core = `~~${core}~~`;
  if (isBold && isItalic) core = `***${core}***`;
  else if (isBold) core = `**${core}**`;
  else if (isItalic) core = `*${core}*`;

  return `${lead}${core}${trail}`;
}

function renderParagraphInline(
  pNode: XmlNode,
  rels: Map<string, string>,
  usedFootnotes: Set<string>
): string {
  const parts: string[] = [];
  for (const child of pNode.children) {
    if (typeof child === "string") continue;
    const name = localName(child.tag);
    if (name === "r") {
      parts.push(renderRun(child, usedFootnotes));
    } else if (name === "hyperlink") {
      const rid = getAttr(child, "id");
      const url = rid ? rels.get(rid) : undefined;
      let linkText = "";
      for (const r of childElements(child, "r")) {
        linkText += renderRun(r, usedFootnotes);
      }
      if (url && linkText.trim()) {
        parts.push(`[${linkText.trim()}](${url})`);
      } else {
        parts.push(linkText);
      }
    } else if (name === "ins" || name === "smartTag" || name === "sdt") {
      for (const r of findDescendants(child, "r")) {
        parts.push(renderRun(r, usedFootnotes));
      }
    }
  }
  // Clean adjacent redundant emphasis markers like `****`
  return parts
    .join("")
    .replace(/\*\*\*\*/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

function resolveHeadingLevel(pPr: XmlNode | undefined, styles: Map<string, StyleMeta>): number | undefined {
  if (!pPr) return undefined;
  const outlineNode = firstChild(pPr, "outlineLvl");
  const outlineVal = outlineNode ? getAttr(outlineNode, "val") : undefined;
  if (outlineVal !== undefined && /^\d+$/.test(outlineVal)) {
    const lvl = parseInt(outlineVal, 10);
    if (lvl >= 0 && lvl <= 5) return lvl + 1;
  }
  const pStyle = firstChild(pPr, "pStyle");
  const styleId = pStyle ? getAttr(pStyle, "val") : undefined;
  if (styleId) {
    const meta = styles.get(styleId);
    if (meta?.headingLevel) return meta.headingLevel;
    const direct = styleId.match(/^(?:Heading|heading|标题)([1-6])$/i);
    if (direct) return parseInt(direct[1], 10);
  }
  return undefined;
}

function renderTable(
  tblNode: XmlNode,
  rels: Map<string, string>,
  usedFootnotes: Set<string>
): string {
  const rows: string[][] = [];
  for (const tr of childElements(tblNode, "tr")) {
    const cells: string[] = [];
    for (const tc of childElements(tr, "tc")) {
      const cellLines: string[] = [];
      for (const p of childElements(tc, "p")) {
        const txt = renderParagraphInline(p, rels, usedFootnotes);
        if (txt) cellLines.push(txt);
      }
      const joined = cellLines.join("<br>").replace(/\|/g, "\\|").replace(/\n/g, "<br>");
      cells.push(joined);
    }
    if (cells.length > 0) rows.push(cells);
  }

  if (rows.length === 0) return "";
  const colCount = Math.max(...rows.map((r) => r.length));
  const padRow = (r: string[]) => {
    const copy = [...r];
    while (copy.length < colCount) copy.push("");
    return `| ${copy.join(" | ")} |`;
  };

  const lines = [
    padRow(rows[0]),
    `| ${Array(colCount).fill("---").join(" | ")} |`,
    ...rows.slice(1).map(padRow),
  ];
  return lines.join("\n");
}

function parseFootnotesMap(
  footnotesXml: string | undefined,
  rels: Map<string, string>
): Map<string, string> {
  const map = new Map<string, string>();
  if (!footnotesXml) return map;
  const root = parseXml(footnotesXml);
  const dummySet = new Set<string>();
  for (const fn of findDescendants(root, "footnote")) {
    const id = getAttr(fn, "id");
    const type = getAttr(fn, "type");
    if (!id || type === "separator" || type === "continuationSeparator") continue;
    const parts: string[] = [];
    for (const p of childElements(fn, "p")) {
      const txt = renderParagraphInline(p, rels, dummySet);
      if (txt) parts.push(txt);
    }
    if (parts.length > 0) {
      map.set(id, parts.join(" "));
    }
  }
  return map;
}

/**
 * Convert a `.docx` ArrayBuffer into clean Obsidian Markdown with zero external dependencies.
 */
export async function convertDocxBufferToMarkdown(
  docxBuffer: ArrayBuffer,
  fileName: string,
  options: WordConvertOptions = {}
): Promise<WordConvertResult> {
  const controller = options.controller;
  await controller?.checkpoint();

  options.onProgress?.({
    percent: 25,
    stage: "解压 Word 文档结构",
    detail: fileName,
  });

  const wanted = new Set([
    "word/document.xml",
    "word/styles.xml",
    "word/numbering.xml",
    "word/_rels/document.xml.rels",
    "word/footnotes.xml",
  ]);
  const entries = await extractDocxXmlEntries(docxBuffer, wanted);
  await controller?.checkpoint();

  const documentXml = entries.get("word/document.xml");
  if (!documentXml) {
    throw new Error("未在 .docx 中找到正文内容（word/document.xml 缺失）。");
  }

  options.onProgress?.({
    percent: 40,
    stage: "解析样式、目录与列表规则",
  });

  const styles = parseStylesMap(entries.get("word/styles.xml"));
  const rels = parseRelsMap(entries.get("word/_rels/document.xml.rels"));
  const numbering = parseNumberingOrderedMap(entries.get("word/numbering.xml"));
  const footnotesMap =
    options.includeFootnotes !== false
      ? parseFootnotesMap(entries.get("word/footnotes.xml"), rels)
      : new Map<string, string>();

  const docRoot = parseXml(documentXml);
  const bodyNode = findDescendants(docRoot, "body")[0] || docRoot;
  const bodyChildren = childElements(bodyNode);

  const mdBlocks: string[] = [];
  const usedFootnotes = new Set<string>();
  const orderedCounters = new Map<string, number>();
  let tableCount = 0;
  let totalChars = 0;
  let lastWasList = false;

  const totalNodes = Math.max(1, bodyChildren.length);

  for (let i = 0; i < bodyChildren.length; i++) {
    if (i % 15 === 0) {
      await controller?.checkpoint();
      const pct = Math.min(95, 45 + Math.round(((i + 1) / totalNodes) * 50));
      options.onProgress?.({
        percent: pct,
        stage: "转换 Word 正文为 Markdown",
        detail: `第 ${i + 1} / ${totalNodes} 段落`,
      });
    }

    const node = bodyChildren[i];
    const tag = localName(node.tag);

    if (tag === "tbl") {
      orderedCounters.clear();
      lastWasList = false;
      const tblMd = renderTable(node, rels, usedFootnotes);
      if (tblMd) {
        mdBlocks.push(tblMd);
        tableCount += 1;
        totalChars += tblMd.length;
      }
      continue;
    }

    if (tag !== "p") continue;

    const pPr = firstChild(node, "pPr");
    const text = renderParagraphInline(node, rels, usedFootnotes);
    if (!text) continue;

    totalChars += text.length;
    const headingLvl = resolveHeadingLevel(pPr, styles);
    if (headingLvl) {
      orderedCounters.clear();
      lastWasList = false;
      const hashes = "#".repeat(Math.min(6, Math.max(1, headingLvl)));
      // Strip redundant outer bold on Word headings
      const cleanHeading = text.replace(/^\*\*(.+)\*\*$/, "$1").trim();
      mdBlocks.push(`${hashes} ${cleanHeading}`);
      continue;
    }

    const numPr = pPr ? firstChild(pPr, "numPr") : undefined;
    if (numPr) {
      const ilvlNode = firstChild(numPr, "ilvl");
      const numIdNode = firstChild(numPr, "numId");
      const ilvl = Math.min(5, Math.max(0, parseInt((ilvlNode && getAttr(ilvlNode, "val")) || "0", 10)));
      const numId = (numIdNode && getAttr(numIdNode, "val")) || "0";
      const isOrdered = numbering.get(numId)?.get(ilvl) ?? false;
      const indent = "  ".repeat(ilvl);

      let line: string;
      if (isOrdered) {
        const counterKey = `${numId}:${ilvl}`;
        const nextNum = (orderedCounters.get(counterKey) || 0) + 1;
        orderedCounters.set(counterKey, nextNum);
        line = `${indent}${nextNum}. ${text.replace(/\n/g, `\n${indent}   `)}`;
      } else {
        line = `${indent}- ${text.replace(/\n/g, `\n${indent}  `)}`;
      }

      if (lastWasList && mdBlocks.length > 0) {
        mdBlocks[mdBlocks.length - 1] += `\n${line}`;
      } else {
        mdBlocks.push(line);
      }
      lastWasList = true;
      continue;
    }

    orderedCounters.clear();
    lastWasList = false;

    const pStyle = pPr ? firstChild(pPr, "pStyle") : undefined;
    const styleId = pStyle ? getAttr(pStyle, "val") : undefined;
    if (styleId && styles.get(styleId)?.isQuote) {
      const quoted = text
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
      mdBlocks.push(quoted);
    } else {
      mdBlocks.push(text);
    }
  }

  await controller?.checkpoint();

  const today = options.todayStr || new Date().toISOString().slice(0, 10);
  const cleanTitle = fileName.replace(/\.docx?$/i, "").trim() || "未命名Word文档";
  const header: string[] = [
    `# ${cleanTitle}`,
    "",
    "> 一句话核心要点：（读完后写一句摘要，方便回顾和给 AI 省 Token）",
    "",
    `- 转换日期：${today}`,
    "- 转换方式：Word (.docx) 本地离线无损转换",
  ];

  if (options.sourceBaiduItem) {
    const item = options.sourceBaiduItem;
    const openUrl = buildObsidianProtocolUrl(item);
    const webUrl = buildBaiduWebUrl(item.path);
    header.push(`- 百度网盘原件：\`${item.path}\`（${formatBytes(item.size)}）`);
    header.push(`- 快捷打开：[☁️ 从百度网盘打开原 Word](${openUrl}) ｜ [🌐 在网页版定位](${webUrl})`);
  } else if (options.sourceLocalPath) {
    header.push(`- 本地原件：[[${options.sourceLocalPath}]]`);
  }

  header.push("", "---", "");

  const footnoteLines: string[] = [];
  if (options.includeFootnotes !== false && usedFootnotes.size > 0) {
    const sortedIds = Array.from(usedFootnotes).sort((a, b) => Number(a) - Number(b));
    for (const id of sortedIds) {
      const fnText = footnotesMap.get(id);
      if (fnText) {
        footnoteLines.push(`[^${id}]: ${fnText}`);
      }
    }
  }

  const bodyJoined = mdBlocks.join("\n\n");
  const fullParts = [header.join("\n"), bodyJoined];
  if (footnoteLines.length > 0) {
    fullParts.push("", "---", "", footnoteLines.join("\n"));
  }

  options.onProgress?.({
    percent: 100,
    stage: "转换完成",
  });

  const markdown = fullParts.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";

  return {
    markdown,
    blockCount: mdBlocks.length,
    tableCount,
    footnoteCount: footnoteLines.length,
    totalChars,
  };
}
