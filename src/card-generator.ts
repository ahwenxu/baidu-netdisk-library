import {
  BaiduFileItem,
  formatBytes,
  formatDate,
  getParentDir,
  normalizeNetdiskPath,
} from "./types";

export const PROTOCOL_ACTION = "baidu-library";

export function buildObsidianProtocolUrl(
  item: {
    fsId: string;
    path: string;
    name: string;
    size?: number;
  },
  mode?: "online" | "local"
): string {
  const params = new URLSearchParams();
  if (item.fsId) params.set("fsid", item.fsId);
  params.set("path", normalizeNetdiskPath(item.path));
  params.set("name", item.name);
  if (item.size !== undefined) params.set("size", String(item.size));
  if (mode) params.set("mode", mode);
  return `obsidian://${PROTOCOL_ACTION}?${params.toString()}`;
}

export function buildBaiduWebUrl(path: string, isDir = false): string {
  const targetDir = isDir ? normalizeNetdiskPath(path) : getParentDir(path);
  return `https://pan.baidu.com/disk/main#/index?category=all&path=${encodeURIComponent(targetDir)}`;
}

export function buildCloudLinkMarkdown(item: BaiduFileItem): string {
  const url = buildObsidianProtocolUrl(item);
  const sizeStr = item.size > 0 ? ` (${formatBytes(item.size)})` : "";
  return `[☁️ ${item.name}${sizeStr}](${url})`;
}

export function buildKnowledgeCardMarkdown(item: BaiduFileItem, todayStr?: string): string {
  const today = todayStr || new Date().toISOString().slice(0, 10);
  const baseTitle = item.name.replace(/\.[^.]+$/, "") || item.name;
  const openUrl = buildObsidianProtocolUrl(item);
  const webUrl = buildBaiduWebUrl(item.path);

  const lines = [
    `# ${baseTitle}`,
    "",
    "> 一句话核心要点：（读完后写一句话总结，方便自己回顾，也方便 AI 不用读原文就快速看懂）",
    "",
    `- 资料来源：百度网盘（原文件留在网盘，不占本地和 iCloud 空间）`,
    `- 网盘路径：\`${item.path}\``,
    `- 文件大小：${formatBytes(item.size)}`,
    `- 建卡日期：${today}`,
    `- 快捷操作：[☁️ 在线预览原书](${openUrl}) ｜ [🌐 在百度网盘网页版定位](${webUrl})`,
    "",
    "```baidu-file",
    `fsid: ${item.fsId}`,
    `name: ${item.name}`,
    `path: ${item.path}`,
    `size: ${item.size}`,
    "```",
    "",
    "## 关键摘录与页码",
    "- ",
    "",
    "## 我的理解与思考",
    "- ",
    "",
    "## 关联笔记",
    "- [[ ]]",
    "",
  ];
  return lines.join("\n");
}

export interface ExcerptBlockInput {
  excerptText: string;
  noteText?: string;
  pageLabel?: string;
  imageVaultPath?: string;
  dateStr?: string;
}

export function buildExcerptBlockMarkdown(input: ExcerptBlockInput): string {
  const today = input.dateStr || new Date().toISOString().slice(0, 10);
  const pageTag = (input.pageLabel || "").trim();
  const heading = pageTag
    ? `### 📌 摘录 · ${pageTag}（${today}）`
    : `### 📌 摘录（${today}）`;

  const lines: string[] = [heading];

  const cleanExcerpt = (input.excerptText || "").trim();
  if (cleanExcerpt) {
    for (const rawLine of cleanExcerpt.split(/\r?\n/)) {
      const trimmed = rawLine.trimEnd();
      lines.push(trimmed ? `> ${trimmed}` : ">");
    }
  }

  const cleanNote = (input.noteText || "").trim();
  if (cleanNote) {
    if (cleanExcerpt) lines.push("");
    lines.push(`- **我的批注**：${cleanNote.replace(/\r?\n+/g, "\n  ")}`);
  }

  const imgPath = (input.imageVaultPath || "").trim();
  if (imgPath) {
    if (cleanExcerpt && !cleanNote) lines.push("");
    lines.push(`- **原书截图**：![[${imgPath}]]`);
  }

  return lines.join("\n").trim();
}

/**
 * Insert a formatted excerpt block neatly into a book knowledge card under
 * `## 关键摘录与页码`, automatically removing the untouched `- ` placeholder.
 */
export function insertExcerptIntoCardMarkdown(
  existingMarkdown: string,
  excerptBlock: string
): string {
  const block = excerptBlock.trim();
  if (!block) return existingMarkdown;

  const sectionHeader = "## 关键摘录与页码";
  const headerRe = /^##\s+关键摘录与页码\s*$/m;
  const match = headerRe.exec(existingMarkdown);

  if (!match) {
    const trimmed = existingMarkdown.trimEnd();
    return `${trimmed}\n\n${sectionHeader}\n\n${block}\n`;
  }

  const sectionStart = match.index + match[0].length;
  const rest = existingMarkdown.slice(sectionStart);
  const nextHeadingMatch = /\r?\n##\s+/.exec(rest);
  const sectionEnd = nextHeadingMatch ? sectionStart + nextHeadingMatch.index : existingMarkdown.length;

  const beforeHeader = existingMarkdown.slice(0, sectionStart);
  const currentBody = existingMarkdown.slice(sectionStart, sectionEnd);
  const afterSection = existingMarkdown.slice(sectionEnd);

  // Strip the default untouched placeholder "- " if nothing has been written yet
  const normalizedBody = currentBody.replace(/^\s*-\s*$/gm, "").trim();

  const updatedSection = normalizedBody
    ? `\n\n${normalizedBody}\n\n${block}`
    : `\n\n${block}`;

  const trailing = afterSection
    ? afterSection.startsWith("\n\n")
      ? afterSection
      : `\n${afterSection}`
    : "\n";

  return `${beforeHeader}${updatedSection}${trailing}`.replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

export function buildStandaloneExcerptCardMarkdown(input: {
  item: BaiduFileItem;
  bookTitle: string;
  excerptText: string;
  noteText?: string;
  pageLabel?: string;
  imageVaultPath?: string;
  dateStr?: string;
}): string {
  const today = input.dateStr || new Date().toISOString().slice(0, 10);
  const bookTitle = (input.bookTitle || input.item.name.replace(/\.[^.]+$/, "")).trim() || "未命名资料";
  const pageTag = (input.pageLabel || "").trim();
  const title = pageTag ? `${bookTitle}｜摘录 ${pageTag}` : `${bookTitle}｜摘录 ${today}`;
  const openUrl = buildObsidianProtocolUrl(input.item);
  const webUrl = buildBaiduWebUrl(input.item.path);

  const lines: string[] = [
    `# ${title}`,
    "",
    `- 出处索引卡：[[${bookTitle}]]`,
    `- 网盘原书：\`${input.item.path}\``,
  ];
  if (pageTag) {
    lines.push(`- 所在页码：${pageTag}`);
  }
  lines.push(
    `- 摘录日期：${today}`,
    `- 原文直达：[☁️ 在线预览原书](${openUrl}) ｜ [🌐 百度网盘定位](${webUrl})`,
    "",
    "## 摘录原文",
    ""
  );

  const cleanExcerpt = (input.excerptText || "").trim();
  if (cleanExcerpt) {
    for (const rawLine of cleanExcerpt.split(/\r?\n/)) {
      const trimmed = rawLine.trimEnd();
      lines.push(trimmed ? `> ${trimmed}` : ">");
    }
  } else {
    lines.push("*（纯图或待补充文字摘录）*");
  }

  const imgPath = (input.imageVaultPath || "").trim();
  if (imgPath) {
    lines.push("", `![[${imgPath}]]`);
  }

  lines.push("", "## 我的理解与批注", "");
  const cleanNote = (input.noteText || "").trim();
  lines.push(cleanNote ? cleanNote : "- ");
  lines.push("");

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

export function parseBaiduFileCodeBlock(source: string): Partial<BaiduFileItem> {
  const out: Partial<BaiduFileItem> = {};
  for (const rawLine of source.split(/\r?\n/)) {
    const idx = rawLine.indexOf(":");
    if (idx === -1) continue;
    const key = rawLine.slice(0, idx).trim().toLowerCase();
    const val = rawLine.slice(idx + 1).trim();
    if (!val) continue;
    if (key === "fsid" || key === "fs_id") out.fsId = val;
    else if (key === "name" || key === "filename") out.name = val;
    else if (key === "path") out.path = normalizeNetdiskPath(val);
    else if (key === "size") out.size = Number(val) || 0;
  }
  return out;
}

export function buildDirectoryIndexMarkdown(
  rootDir: string,
  items: BaiduFileItem[],
  truncated: boolean,
  todayStr?: string
): string {
  const today = todayStr || new Date().toISOString().slice(0, 10);
  const normRoot = normalizeNetdiskPath(rootDir);
  const grouped = new Map<string, BaiduFileItem[]>();

  for (const item of items) {
    if (item.isDir) continue;
    const parent = getParentDir(item.path);
    const list = grouped.get(parent) || [];
    list.push(item);
    grouped.set(parent, list);
  }

  const totalBytes = items.reduce((sum, i) => sum + (i.size || 0), 0);
  const lines: string[] = [
    `# 百度网盘资料目录（${normRoot}）`,
    "",
    `> 自动生成日期：${today} ｜ 资料总数：**${items.length} 份**（约 ${formatBytes(totalBytes)}，全部留在网盘不占本地空间）`,
    "> **用法**：点击任意资料即可直接在线预览（0 下载，电脑端支持框选截图识字摘录入卡）；需要让 AI 知道你有哪些研究资料时，把本页发给 AI 即可极省 Token。",
    "",
  ];

  if (truncated) {
    lines.push(
      "> ⚠️ 提示：该目录下文件较多，本次仅收录前 " +
        `${items.length} 份资料。可在插件设置中缩小导出目录（如分别导出 \`/内丹学\`、\`/现象学\`）或调高上限。`,
      ""
    );
  }

  const sortedDirs = Array.from(grouped.keys()).sort((a, b) => a.localeCompare(b, "zh-CN"));
  for (const dir of sortedDirs) {
    const files = grouped.get(dir)!;
    files.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
    lines.push(`## ${dir} (${files.length})`);
    for (const f of files) {
      const link = buildCloudLinkMarkdown(f);
      const dateStr = formatDate(f.mtime);
      lines.push(`- ${link}${dateStr ? ` · ${dateStr}` : ""}`);
    }
    lines.push("");
  }

  if (sortedDirs.length === 0) {
    lines.push("（当前目录下暂无文件。）", "");
  }

  return lines.join("\n");
}
