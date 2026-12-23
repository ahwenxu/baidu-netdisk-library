import { HttpRequester } from "./types";

export interface VisionOcrConfig {
  endpoint: string;
  apiKey: string;
  model: string;
  http: HttpRequester;
}

export type VisionOcrMode = "page" | "excerpt";

export function hasValidOcrConfig(
  cfg?: Partial<VisionOcrConfig> | null
): cfg is VisionOcrConfig {
  return Boolean(
    cfg &&
      typeof cfg.endpoint === "string" &&
      cfg.endpoint.trim() &&
      typeof cfg.apiKey === "string" &&
      cfg.apiKey.trim() &&
      typeof cfg.model === "string" &&
      cfg.model.trim() &&
      typeof cfg.http === "function"
  );
}

export function extractChatContent(raw: unknown): string {
  if (typeof raw === "string") return raw.trim();
  if (Array.isArray(raw)) {
    const parts: string[] = [];
    for (const item of raw) {
      if (typeof item === "string") {
        parts.push(item);
      } else if (item && typeof item === "object" && "text" in item) {
        const t = (item as { text?: unknown }).text;
        if (typeof t === "string") parts.push(t);
      }
    }
    return parts.join("\n").trim();
  }
  return "";
}

function stripOuterMarkdownFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:markdown|md|text|txt)?\s*\n([\s\S]*?)\n```$/i);
  return match ? match[1].trim() : trimmed;
}

export async function recognizeImageDataUrl(
  dataUrl: string,
  ocr: VisionOcrConfig,
  mode: VisionOcrMode = "page"
): Promise<string> {
  const base = ocr.endpoint.trim().replace(/\/+$/, "");
  const url = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
  const prompt =
    mode === "excerpt"
      ? "请准确识别这张截图中的文字内容，直接输出干净可读的中文/外文文本。如果是古籍竖排或繁体字，请按正确阅读顺序忠实保留原文与标点；不要添加「识别结果如下」等寒暄说明，也不要用代码块包裹。"
      : "请将这页 PDF 图片中的文字准确转写为干净的 Markdown。保留原有标题层级、段落与标点，不要添加多余解释或页眉页脚，古籍繁体字请忠实保留原文。";

  const resp = await ocr.http({
    url,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${ocr.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: ocr.model.trim(),
      temperature: 0.1,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: prompt,
            },
            {
              type: "image_url",
              image_url: { url: dataUrl },
            },
          ],
        },
      ],
    }),
    throw: false,
  });

  if (resp.status >= 400) {
    throw new Error(`视觉 OCR 接口返回 HTTP ${resp.status}：${resp.text.slice(0, 160)}`);
  }

  const json = JSON.parse(resp.text) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const extracted = extractChatContent(json.choices?.[0]?.message?.content);
  return mode === "excerpt" ? stripOuterMarkdownFence(extracted) : extracted;
}

/**
 * Pure Web-API data URL decoder (safe on Desktop, iOS, and Android without Node Buffer).
 */
export function dataUrlToUint8Array(dataUrl: string): { mime: string; bytes: Uint8Array } {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) {
    throw new Error("无效的图片数据格式");
  }
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/^data:([^;]+);base64$/i);
  const mime = mimeMatch ? mimeMatch[1] : "image/png";

  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return { mime, bytes };
}

/**
 * Copy a PNG/JPEG data URL image to the OS clipboard when supported.
 * Returns true if copied successfully, false if unsupported or denied.
 */
export async function copyDataUrlImageToClipboard(dataUrl: string): Promise<boolean> {
  try {
    if (
      typeof navigator === "undefined" ||
      !navigator.clipboard ||
      typeof navigator.clipboard.write !== "function" ||
      typeof ClipboardItem === "undefined"
    ) {
      return false;
    }
    const { mime, bytes } = dataUrlToUint8Array(dataUrl);
    const pngBlob = new Blob([bytes.buffer as ArrayBuffer], { type: mime || "image/png" });
    await navigator.clipboard.write([
      new ClipboardItem({
        [pngBlob.type || "image/png"]: pngBlob,
      }),
    ]);
    return true;
  } catch {
    return false;
  }
}
