export interface BaiduLibrarySettings {
  appKey: string;
  secretKey: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  userName: string;
  vipType: number;
  defaultRootDir: string;
  cardFolder: string;
  cacheFolder: string;
  indexOutputPath: string;
  maxAutoDownloadMB: number;
  exportMaxDepth: number;
  exportMaxFiles: number;
  showHiddenFiles: boolean;
  pdfOutputFolder: string;
  wordOutputFolder: string;
  pdfIncludePageMarkers: boolean;
  pdfDeleteTempCacheAfterConvert: boolean;
  ocrEndpoint: string;
  ocrApiKey: string;
  ocrModel: string;
  hasAutoOpenedSidebar: boolean;
  defaultOpenMode: "online" | "local";
  excerptImageFolder: string;
}

export const DEFAULT_SETTINGS: BaiduLibrarySettings = {
  appKey: "",
  secretKey: "",
  accessToken: "",
  refreshToken: "",
  expiresAt: 0,
  userName: "",
  vipType: 0,
  defaultRootDir: "/",
  cardFolder: "网盘资料卡",
  cacheFolder: "_baidu_cache",
  indexOutputPath: "01_百度网盘资料目录.md",
  maxAutoDownloadMB: 50,
  exportMaxDepth: 4,
  exportMaxFiles: 500,
  showHiddenFiles: false,
  pdfOutputFolder: "PDF转Markdown",
  wordOutputFolder: "Word转Markdown",
  pdfIncludePageMarkers: true,
  pdfDeleteTempCacheAfterConvert: true,
  ocrEndpoint: "",
  ocrApiKey: "",
  ocrModel: "",
  hasAutoOpenedSidebar: false,
  defaultOpenMode: "online",
  excerptImageFolder: "网盘资料卡/摘录配图",
};

export interface BaiduFileItem {
  fsId: string;
  path: string;
  name: string;
  isDir: boolean;
  size: number;
  mtime: number;
  category: number;
  md5?: string;
  dlink?: string;
}

export interface BaiduUserInfo {
  baiduName: string;
  netdiskName: string;
  vipType: number;
  uk: string;
}

export interface DeviceCodeResponse {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  qrcodeUrl: string;
  expiresIn: number;
  interval: number;
}

export interface OAuthTokenResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface PairingPayload {
  appKey: string;
  secretKey: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  userName: string;
  vipType: number;
  defaultRootDir?: string;
}

export interface HttpRequestOptions {
  url: string;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  throw?: boolean;
}

export interface HttpResponse {
  status: number;
  text: string;
  arrayBuffer: ArrayBuffer;
  headers: Record<string, string>;
}

export type HttpRequester = (options: HttpRequestOptions) => Promise<HttpResponse>;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatDate(epochSeconds: number): string {
  if (!epochSeconds) return "";
  const d = new Date(epochSeconds * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function normalizeNetdiskPath(dir: string): string {
  const trimmed = (dir || "/").trim().replace(/\\/g, "/");
  if (!trimmed || trimmed === "/") return "/";
  const withLeading = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeading.replace(/\/+/g, "/").replace(/\/$/, "") || "/";
}

export function getParentDir(path: string): string {
  const norm = normalizeNetdiskPath(path);
  if (norm === "/") return "/";
  const idx = norm.lastIndexOf("/");
  return idx <= 0 ? "/" : norm.slice(0, idx);
}

export function getBaseName(path: string): string {
  const norm = normalizeNetdiskPath(path);
  if (norm === "/") return "/";
  const idx = norm.lastIndexOf("/");
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

export function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").trim() || "未命名文件";
}
