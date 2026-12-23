import {
  BaiduFileItem,
  BaiduLibrarySettings,
  BaiduUserInfo,
  DeviceCodeResponse,
  HttpRequester,
  OAuthTokenResponse,
  getBaseName,
  getParentDir,
  normalizeNetdiskPath,
} from "./types";

const OAUTH_DEVICE_CODE_URL = "https://openapi.baidu.com/oauth/2.0/device/code";
const OAUTH_TOKEN_URL = "https://openapi.baidu.com/oauth/2.0/token";
const OAUTH_AUTHORIZE_URL = "https://openapi.baidu.com/oauth/2.0/authorize";
const XPAN_FILE_URL = "https://pan.baidu.com/rest/2.0/xpan/file";
const XPAN_MULTIMEDIA_URL = "https://pan.baidu.com/rest/2.0/xpan/multimedia";
const XPAN_NAS_URL = "https://pan.baidu.com/rest/2.0/xpan/nas";

const ERRNO_MESSAGES: Record<number, string> = {
  [-6]: "百度网盘授权已失效，请重新授权连接",
  [-7]: "文件或目录名包含百度网盘不支持的特殊字符",
  [-9]: "网盘中找不到该文件或目录（可能已被移动或删除）",
  2: "请求参数有误，请检查网盘目录路径是否以 / 开头",
  111: "Access Token 已过期，正在或需要重新刷新授权",
  20020: "个人应用不支持该高级递归接口，已自动使用兼容扫描模式",
  31034: "请求过于频繁，请稍等几秒后重试",
  31326: "百度网盘下载触发限流或防盗链校验，请稍后重试",
};

export class BaiduApiError extends Error {
  readonly errno?: number;
  readonly oauthError?: string;

  constructor(message: string, errno?: number, oauthError?: string) {
    super(message);
    this.name = "BaiduApiError";
    this.errno = errno;
    this.oauthError = oauthError;
  }
}

/**
 * Quote 64-bit integer IDs (fs_id, fsid, uk) before JSON.parse so JavaScript
 * never corrupts large 16+ digit Baidu IDs beyond Number.MAX_SAFE_INTEGER.
 */
export function parseBaiduJson<T = Record<string, unknown>>(rawText: string): T {
  const safeJson = rawText.replace(
    /("(?:fs_id|fsid|uk)"\s*:\s*)(-?\d{10,})/g,
    '$1"$2"'
  );
  return JSON.parse(safeJson) as T;
}

export function formatBaiduError(errno: number, fallbackMsg?: string): string {
  return ERRNO_MESSAGES[errno] || fallbackMsg || `百度网盘接口返回错误（errno=${errno}）`;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const pairs: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return pairs.join("&");
}

function mapRawFileItem(raw: Record<string, unknown>): BaiduFileItem {
  const rawPath = String(raw.path || "/");
  const name = String(raw.server_filename || raw.filename || getBaseName(rawPath));
  return {
    fsId: String(raw.fs_id ?? ""),
    path: normalizeNetdiskPath(rawPath),
    name,
    isDir: Number(raw.isdir ?? 0) === 1,
    size: Number(raw.size ?? 0),
    mtime: Number(raw.server_mtime ?? raw.local_mtime ?? 0),
    category: Number(raw.category ?? 6),
    md5: raw.md5 ? String(raw.md5) : undefined,
    dlink: raw.dlink ? String(raw.dlink) : undefined,
  };
}

export interface TokenPersistenceHook {
  getSettings: () => BaiduLibrarySettings;
  saveSettings: () => Promise<void>;
}

export class BaiduNetdiskClient {
  private readonly http: HttpRequester;
  private readonly store: TokenPersistenceHook;
  private refreshInFlight: Promise<string> | null = null;

  constructor(http: HttpRequester, store: TokenPersistenceHook) {
    this.http = http;
    this.store = store;
  }

  isConfigured(): boolean {
    const s = this.store.getSettings();
    return Boolean(s.appKey.trim() && s.secretKey.trim());
  }

  isConnected(): boolean {
    const s = this.store.getSettings();
    return Boolean(s.accessToken.trim());
  }

  buildOobAuthorizeUrl(): string {
    const s = this.store.getSettings();
    if (!s.appKey.trim()) {
      throw new BaiduApiError("请先填写百度网盘开放平台的 AppKey");
    }
    const qs = buildQuery({
      response_type: "code",
      client_id: s.appKey.trim(),
      redirect_uri: "oob",
      scope: "basic,netdisk",
      display: "page",
    });
    return `${OAUTH_AUTHORIZE_URL}?${qs}`;
  }

  async requestDeviceCode(): Promise<DeviceCodeResponse> {
    const s = this.store.getSettings();
    if (!s.appKey.trim()) {
      throw new BaiduApiError("请先填写百度网盘开放平台的 AppKey");
    }
    const url = `${OAUTH_DEVICE_CODE_URL}?${buildQuery({
      response_type: "device_code",
      client_id: s.appKey.trim(),
      scope: "basic,netdisk",
    })}`;
    const resp = await this.http({ url, method: "GET", throw: false });
    const data = parseBaiduJson<Record<string, unknown>>(resp.text);
    if (data.error) {
      throw new BaiduApiError(
        `申请设备码失败：${String(data.error_description || data.error)}`,
        undefined,
        String(data.error)
      );
    }
    return {
      deviceCode: String(data.device_code || ""),
      userCode: String(data.user_code || ""),
      verificationUrl: String(data.verification_url || "https://openapi.baidu.com/device"),
      qrcodeUrl: String(data.qrcode_url || ""),
      expiresIn: Number(data.expires_in || 300),
      interval: Number(data.interval || 5),
    };
  }

  async pollDeviceToken(
    deviceCode: string
  ): Promise<{ status: "pending" | "slow_down" | "success"; token?: OAuthTokenResponse }> {
    const s = this.store.getSettings();
    if (!s.appKey.trim() || !s.secretKey.trim()) {
      throw new BaiduApiError("请先填写 AppKey 和 SecretKey");
    }
    const url = `${OAUTH_TOKEN_URL}?${buildQuery({
      grant_type: "device_token",
      code: deviceCode,
      client_id: s.appKey.trim(),
      client_secret: s.secretKey.trim(),
    })}`;
    const resp = await this.http({ url, method: "GET", throw: false });
    const data = parseBaiduJson<Record<string, unknown>>(resp.text);

    if (data.error) {
      const err = String(data.error);
      if (err === "authorization_pending") {
        return { status: "pending" };
      }
      if (err === "slow_down") {
        return { status: "slow_down" };
      }
      throw new BaiduApiError(
        `授权未完成：${String(data.error_description || err)}`,
        undefined,
        err
      );
    }

    const token: OAuthTokenResponse = {
      accessToken: String(data.access_token || ""),
      refreshToken: String(data.refresh_token || ""),
      expiresIn: Number(data.expires_in || 2592000),
    };
    await this.applyToken(token);
    return { status: "success", token };
  }

  async exchangeOobCode(code: string): Promise<OAuthTokenResponse> {
    const s = this.store.getSettings();
    if (!s.appKey.trim() || !s.secretKey.trim()) {
      throw new BaiduApiError("请先填写 AppKey 和 SecretKey");
    }
    const url = `${OAUTH_TOKEN_URL}?${buildQuery({
      grant_type: "authorization_code",
      code: code.trim(),
      client_id: s.appKey.trim(),
      client_secret: s.secretKey.trim(),
      redirect_uri: "oob",
    })}`;
    const resp = await this.http({ url, method: "GET", throw: false });
    const data = parseBaiduJson<Record<string, unknown>>(resp.text);
    if (data.error) {
      throw new BaiduApiError(
        `授权码换取令牌失败：${String(data.error_description || data.error)}`,
        undefined,
        String(data.error)
      );
    }
    const token: OAuthTokenResponse = {
      accessToken: String(data.access_token || ""),
      refreshToken: String(data.refresh_token || ""),
      expiresIn: Number(data.expires_in || 2592000),
    };
    await this.applyToken(token);
    return token;
  }

  async refreshAccessToken(): Promise<string> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }
    this.refreshInFlight = (async () => {
      const s = this.store.getSettings();
      if (!s.refreshToken.trim() || !s.appKey.trim() || !s.secretKey.trim()) {
        throw new BaiduApiError("缺少 Refresh Token 或应用密钥，请重新授权百度网盘", -6);
      }
      const url = `${OAUTH_TOKEN_URL}?${buildQuery({
        grant_type: "refresh_token",
        refresh_token: s.refreshToken.trim(),
        client_id: s.appKey.trim(),
        client_secret: s.secretKey.trim(),
      })}`;
      const resp = await this.http({ url, method: "GET", throw: false });
      const data = parseBaiduJson<Record<string, unknown>>(resp.text);
      if (data.error || !data.access_token) {
        throw new BaiduApiError(
          `刷新授权令牌失败：${String(data.error_description || data.error || "请重新授权")}`,
          -6,
          data.error ? String(data.error) : undefined
        );
      }
      await this.applyToken({
        accessToken: String(data.access_token),
        refreshToken: String(data.refresh_token || s.refreshToken),
        expiresIn: Number(data.expires_in || 2592000),
      });
      return this.store.getSettings().accessToken;
    })();

    try {
      return await this.refreshInFlight;
    } finally {
      this.refreshInFlight = null;
    }
  }

  private async applyToken(token: OAuthTokenResponse): Promise<void> {
    const s = this.store.getSettings();
    s.accessToken = token.accessToken;
    if (token.refreshToken) {
      s.refreshToken = token.refreshToken;
    }
    s.expiresAt = Date.now() + Math.max(60, token.expiresIn) * 1000;
    await this.store.saveSettings();
  }

  async ensureValidToken(): Promise<string> {
    const s = this.store.getSettings();
    if (!s.accessToken.trim()) {
      throw new BaiduApiError("尚未连接百度网盘，请先在插件设置中完成授权", -6);
    }
    const refreshMarginMs = 10 * 60 * 1000;
    if (s.expiresAt > 0 && Date.now() + refreshMarginMs >= s.expiresAt && s.refreshToken.trim()) {
      return this.refreshAccessToken();
    }
    return s.accessToken;
  }

  private async callXpanJson<T extends Record<string, unknown>>(
    baseUrl: string,
    params: Record<string, string | number | undefined>,
    allowRetry = true
  ): Promise<T> {
    const token = await this.ensureValidToken();
    const url = `${baseUrl}?${buildQuery({ ...params, access_token: token })}`;
    const resp = await this.http({
      url,
      method: "GET",
      headers: { "User-Agent": "pan.baidu.com" },
      throw: false,
    });
    const data = parseBaiduJson<T>(resp.text);
    const errno = Number(data.errno ?? 0);

    if ((errno === -6 || errno === 111) && allowRetry && this.store.getSettings().refreshToken) {
      await this.refreshAccessToken();
      return this.callXpanJson<T>(baseUrl, params, false);
    }

    if (errno !== 0) {
      throw new BaiduApiError(formatBaiduError(errno, data.errmsg ? String(data.errmsg) : undefined), errno);
    }
    return data;
  }

  async getUserInfo(): Promise<BaiduUserInfo> {
    const data = await this.callXpanJson<Record<string, unknown>>(XPAN_NAS_URL, {
      method: "uinfo",
    });
    const info: BaiduUserInfo = {
      baiduName: String(data.baidu_name || ""),
      netdiskName: String(data.netdisk_name || ""),
      vipType: Number(data.vip_type ?? 0),
      uk: String(data.uk || ""),
    };
    const s = this.store.getSettings();
    s.userName = info.netdiskName || info.baiduName || "已授权账号";
    s.vipType = info.vipType;
    await this.store.saveSettings();
    return info;
  }

  async listDirectory(dir: string, start = 0, limit = 100): Promise<BaiduFileItem[]> {
    const normDir = normalizeNetdiskPath(dir);
    const data = await this.callXpanJson<Record<string, unknown>>(XPAN_FILE_URL, {
      method: "list",
      dir: normDir,
      order: "name",
      desc: 0,
      start,
      limit,
      web: 1,
    });
    const rawList = Array.isArray(data.list) ? (data.list as Record<string, unknown>[]) : [];
    const showHidden = this.store.getSettings().showHiddenFiles;
    const mapped = rawList
      .map(mapRawFileItem)
      .filter((item) => showHidden || !item.name.startsWith("."));

    // Folders first, then files alphabetically (Chinese-aware)
    mapped.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, "zh-CN");
    });
    return mapped;
  }

  async listDirectoryAll(dir: string, maxItems = 1000): Promise<BaiduFileItem[]> {
    const pageSize = 100;
    let start = 0;
    const all: BaiduFileItem[] = [];
    while (all.length < maxItems) {
      const batch = await this.listDirectory(dir, start, Math.min(pageSize, maxItems - all.length));
      all.push(...batch);
      if (batch.length < pageSize) break;
      start += pageSize;
    }
    all.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, "zh-CN");
    });
    return all;
  }

  async searchFiles(keyword: string, dir = "/", page = 1, num = 50): Promise<BaiduFileItem[]> {
    const trimmed = keyword.trim();
    if (!trimmed) return [];
    const data = await this.callXpanJson<Record<string, unknown>>(XPAN_FILE_URL, {
      method: "search",
      key: trimmed,
      dir: normalizeNetdiskPath(dir),
      recursion: 1,
      page,
      num,
      web: 1,
    });
    const rawList = Array.isArray(data.list) ? (data.list as Record<string, unknown>[]) : [];
    return rawList.map(mapRawFileItem);
  }

  async getFileMeta(fsId: string, allowRetry = true): Promise<BaiduFileItem | null> {
    const cleanId = fsId.replace(/[^\d]/g, "");
    if (!cleanId) return null;
    const token = await this.ensureValidToken();
    // Pass raw numeric fsids=[...] array without quoting so Baidu xpan accepts 64-bit IDs
    const url =
      `${XPAN_MULTIMEDIA_URL}?method=filemetas` +
      `&access_token=${encodeURIComponent(token)}` +
      `&fsids=[${cleanId}]&dlink=1&thumb=1`;

    const resp = await this.http({
      url,
      method: "GET",
      headers: { "User-Agent": "pan.baidu.com" },
      throw: false,
    });
    const data = parseBaiduJson<Record<string, unknown>>(resp.text);
    const errno = Number(data.errno ?? 0);
    if ((errno === -6 || errno === 111) && allowRetry && this.store.getSettings().refreshToken) {
      await this.refreshAccessToken();
      return this.getFileMeta(fsId, false);
    }
    if (errno !== 0) {
      throw new BaiduApiError(formatBaiduError(errno, data.errmsg ? String(data.errmsg) : undefined), errno);
    }
    const list = Array.isArray(data.list) ? (data.list as Record<string, unknown>[]) : [];
    if (list.length === 0) return null;
    return mapRawFileItem(list[0]);
  }

  /**
   * Resolve a file's latest metadata & download link.
   * Prefers immutable fs_id (works even after renaming/moving in Baidu Netdisk),
   * and falls back to searching by filename in the last known directory.
   */
  async resolveFileMeta(fsId?: string, fallbackPath?: string): Promise<BaiduFileItem> {
    if (fsId) {
      const meta = await this.getFileMeta(fsId);
      if (meta) return meta;
    }
    if (fallbackPath) {
      const targetName = getBaseName(fallbackPath);
      const parent = getParentDir(fallbackPath);
      const candidates = await this.searchFiles(targetName, parent, 1, 20);
      const exact =
        candidates.find((c) => !c.isDir && c.path === normalizeNetdiskPath(fallbackPath)) ||
        candidates.find((c) => !c.isDir && c.name === targetName);
      if (exact) {
        const meta = await this.getFileMeta(exact.fsId);
        if (meta) return meta;
      }
    }
    throw new BaiduApiError("无法在百度网盘中找到该文件，可能已被删除或移除。", -9);
  }

  async downloadFile(
    meta: BaiduFileItem
  ): Promise<{ data: ArrayBuffer; meta: BaiduFileItem }> {
    const resolved = meta.dlink ? meta : await this.resolveFileMeta(meta.fsId, meta.path);
    if (!resolved.dlink) {
      throw new BaiduApiError("未能获取该文件的下载链接（请确认不是文件夹）");
    }
    const token = await this.ensureValidToken();
    const sep = resolved.dlink.includes("?") ? "&" : "?";
    const dlUrl = `${resolved.dlink}${sep}access_token=${encodeURIComponent(token)}`;
    const resp = await this.http({
      url: dlUrl,
      method: "GET",
      headers: { "User-Agent": "pan.baidu.com" },
      throw: false,
    });
    if (resp.status >= 400) {
      throw new BaiduApiError(`下载失败（HTTP ${resp.status}），请稍后重试或检查网络。`);
    }
    return { data: resp.arrayBuffer, meta: resolved };
  }

  /**
   * BFS directory tree scan using standard `method=list` (avoids personal-app errno 20020 on listall).
   */
  async scanTreeForIndex(
    rootDir: string,
    maxDepth = 4,
    maxFiles = 500,
    onProgress?: (scannedDirs: number, collectedFiles: number) => void,
    delayMs = 100
  ): Promise<{ items: BaiduFileItem[]; truncated: boolean }> {
    const normRoot = normalizeNetdiskPath(rootDir);
    const queue: Array<{ dir: string; depth: number }> = [{ dir: normRoot, depth: 0 }];
    const items: BaiduFileItem[] = [];
    let scannedDirs = 0;
    let truncated = false;

    while (queue.length > 0) {
      const current = queue.shift()!;
      const children = await this.listDirectoryAll(current.dir, 500);
      scannedDirs += 1;

      for (const child of children) {
        if (child.isDir) {
          if (current.depth + 1 < maxDepth) {
            queue.push({ dir: child.path, depth: current.depth + 1 });
          }
        } else {
          items.push(child);
          if (items.length >= maxFiles) {
            truncated = true;
            break;
          }
        }
      }

      if (onProgress) {
        onProgress(scannedDirs, items.length);
      }
      if (truncated) break;
      if (delayMs > 0 && queue.length > 0) {
        await new Promise((r) => window.setTimeout(r, delayMs));
      }
    }

    return { items, truncated };
  }
}
