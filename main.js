/*
 * Baidu Netdisk Library (百度网盘资料库) — Obsidian Plugin v1.0.1
 * Built cleanly with zero external runtime dependencies (Desktop + iOS + Android).
 */
"use strict";

const __obsidian = require("obsidian");
const __factories = Object.create(null);
const __cache = Object.create(null);

function __require(id) {
  if (id === "obsidian") return __obsidian;
  const key = id.startsWith("./") ? id.slice(2) : id;
  if (__cache[key]) return __cache[key].exports;
  const factory = __factories[key];
  if (!factory) {
    throw new Error("Module not found in bundle: " + id);
  }
  const mod = { exports: {} };
  __cache[key] = mod;
  factory(mod.exports, __require, mod);
  return mod.exports;
}

__factories["types"] = function(exports, require, module) {
const DEFAULT_SETTINGS = {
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
    excerptImageFolder: "网盘资料卡/摘录配图"
};
function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = [
        "B",
        "KB",
        "MB",
        "GB",
        "TB"
    ];
    const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const val = bytes / Math.pow(1024, idx);
    return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}
function formatDate(epochSeconds) {
    if (!epochSeconds) return "";
    const d = new Date(epochSeconds * 1000);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}
function normalizeNetdiskPath(dir) {
    const trimmed = (dir || "/").trim().replace(/\\/g, "/");
    if (!trimmed || trimmed === "/") return "/";
    const withLeading = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    return withLeading.replace(/\/+/g, "/").replace(/\/$/, "") || "/";
}
function getParentDir(path) {
    const norm = normalizeNetdiskPath(path);
    if (norm === "/") return "/";
    const idx = norm.lastIndexOf("/");
    return idx <= 0 ? "/" : norm.slice(0, idx);
}
function getBaseName(path) {
    const norm = normalizeNetdiskPath(path);
    if (norm === "/") return "/";
    const idx = norm.lastIndexOf("/");
    return idx >= 0 ? norm.slice(idx + 1) : norm;
}
function sanitizeFileName(name) {
    return name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").trim() || "未命名文件";
}

exports.formatBytes = formatBytes;
exports.formatDate = formatDate;
exports.normalizeNetdiskPath = normalizeNetdiskPath;
exports.getParentDir = getParentDir;
exports.getBaseName = getBaseName;
exports.sanitizeFileName = sanitizeFileName;
exports.DEFAULT_SETTINGS = DEFAULT_SETTINGS;

};

__factories["convert-controller"] = function(exports, require, module) {
class ConvertCancelledError extends Error {
    constructor(message = "已取消转换"){
        super(message);
        this.name = "ConvertCancelledError";
    }
}
class ConvertTaskController {
    state = "running";
    resumeWaiters = [];
    cancelListeners = [];
    stateListeners = [];
    getState() {
        return this.state;
    }
    isPaused() {
        return this.state === "paused";
    }
    isCancelled() {
        return this.state === "cancelled";
    }
    onStateChange(listener) {
        this.stateListeners.push(listener);
        return ()=>{
            this.stateListeners = this.stateListeners.filter((l)=>l !== listener);
        };
    }
    emitState() {
        for (const listener of this.stateListeners){
            try {
                listener(this.state);
            } catch  {}
        }
    }
    pause() {
        if (this.state !== "running") return;
        this.state = "paused";
        this.emitState();
    }
    resume() {
        if (this.state !== "paused") return;
        this.state = "running";
        const waiters = this.resumeWaiters;
        this.resumeWaiters = [];
        for (const wake of waiters)wake();
        this.emitState();
    }
    cancel() {
        if (this.state === "cancelled") return;
        this.state = "cancelled";
        const waiters = this.resumeWaiters;
        this.resumeWaiters = [];
        for (const wake of waiters)wake();
        const listeners = this.cancelListeners;
        this.cancelListeners = [];
        for (const fn of listeners){
            try {
                fn();
            } catch  {}
        }
        this.emitState();
    }
    async checkpoint() {
        if (this.state === "cancelled") {
            throw new ConvertCancelledError();
        }
        if (this.state === "paused") {
            await new Promise((resolve)=>{
                if (this.state !== "paused") {
                    resolve();
                    return;
                }
                this.resumeWaiters.push(resolve);
            });
            if (this.state === "cancelled") {
                throw new ConvertCancelledError();
            }
        }
    }
    raceCancel(promise) {
        if (this.state === "cancelled") {
            promise.catch(()=>{});
            return Promise.reject(new ConvertCancelledError());
        }
        return new Promise((resolve, reject)=>{
            let settled = false;
            const onCancel = ()=>{
                if (settled) return;
                settled = true;
                reject(new ConvertCancelledError());
            };
            this.cancelListeners.push(onCancel);
            promise.then((val)=>{
                if (settled) return;
                settled = true;
                this.cancelListeners = this.cancelListeners.filter((f)=>f !== onCancel);
                resolve(val);
            }, (err)=>{
                if (settled) return;
                settled = true;
                this.cancelListeners = this.cancelListeners.filter((f)=>f !== onCancel);
                reject(err);
            });
        });
    }
}

exports.ConvertCancelledError = ConvertCancelledError;
exports.ConvertTaskController = ConvertTaskController;

};

__factories["baidu-api"] = function(exports, require, module) {
const { BaiduFileItem, BaiduLibrarySettings, BaiduUserInfo, DeviceCodeResponse, HttpRequester, OAuthTokenResponse, getBaseName, getParentDir, normalizeNetdiskPath } = require("./types");
const OAUTH_DEVICE_CODE_URL = "https://openapi.baidu.com/oauth/2.0/device/code";
const OAUTH_TOKEN_URL = "https://openapi.baidu.com/oauth/2.0/token";
const OAUTH_AUTHORIZE_URL = "https://openapi.baidu.com/oauth/2.0/authorize";
const XPAN_FILE_URL = "https://pan.baidu.com/rest/2.0/xpan/file";
const XPAN_MULTIMEDIA_URL = "https://pan.baidu.com/rest/2.0/xpan/multimedia";
const XPAN_NAS_URL = "https://pan.baidu.com/rest/2.0/xpan/nas";
const ERRNO_MESSAGES = {
    [-6]: "百度网盘授权已失效，请重新授权连接",
    [-7]: "文件或目录名包含百度网盘不支持的特殊字符",
    [-9]: "网盘中找不到该文件或目录（可能已被移动或删除）",
    2: "请求参数有误，请检查网盘目录路径是否以 / 开头",
    111: "Access Token 已过期，正在或需要重新刷新授权",
    20020: "个人应用不支持该高级递归接口，已自动使用兼容扫描模式",
    31034: "请求过于频繁，请稍等几秒后重试",
    31326: "百度网盘下载触发限流或防盗链校验，请稍后重试"
};
class BaiduApiError extends Error {
    errno;
    oauthError;
    constructor(message, errno, oauthError){
        super(message);
        this.name = "BaiduApiError";
        this.errno = errno;
        this.oauthError = oauthError;
    }
}
function parseBaiduJson(rawText) {
    const safeJson = rawText.replace(/("(?:fs_id|fsid|uk)"\s*:\s*)(-?\d{10,})/g, '$1"$2"');
    return JSON.parse(safeJson);
}
function formatBaiduError(errno, fallbackMsg) {
    return ERRNO_MESSAGES[errno] || fallbackMsg || `百度网盘接口返回错误（errno=${errno}）`;
}
function buildQuery(params) {
    const pairs = [];
    for (const [k, v] of Object.entries(params)){
        if (v === undefined || v === null) continue;
        pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
    }
    return pairs.join("&");
}
function mapRawFileItem(raw) {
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
        dlink: raw.dlink ? String(raw.dlink) : undefined
    };
}
class BaiduNetdiskClient {
    http;
    store;
    refreshInFlight = null;
    constructor(http, store){
        this.http = http;
        this.store = store;
    }
    isConfigured() {
        const s = this.store.getSettings();
        return Boolean(s.appKey.trim() && s.secretKey.trim());
    }
    isConnected() {
        const s = this.store.getSettings();
        return Boolean(s.accessToken.trim());
    }
    buildOobAuthorizeUrl() {
        const s = this.store.getSettings();
        if (!s.appKey.trim()) {
            throw new BaiduApiError("请先填写百度网盘开放平台的 AppKey");
        }
        const qs = buildQuery({
            response_type: "code",
            client_id: s.appKey.trim(),
            redirect_uri: "oob",
            scope: "basic,netdisk",
            display: "page"
        });
        return `${OAUTH_AUTHORIZE_URL}?${qs}`;
    }
    async requestDeviceCode() {
        const s = this.store.getSettings();
        if (!s.appKey.trim()) {
            throw new BaiduApiError("请先填写百度网盘开放平台的 AppKey");
        }
        const url = `${OAUTH_DEVICE_CODE_URL}?${buildQuery({
            response_type: "device_code",
            client_id: s.appKey.trim(),
            scope: "basic,netdisk"
        })}`;
        const resp = await this.http({
            url,
            method: "GET",
            throw: false
        });
        const data = parseBaiduJson(resp.text);
        if (data.error) {
            throw new BaiduApiError(`申请设备码失败：${String(data.error_description || data.error)}`, undefined, String(data.error));
        }
        return {
            deviceCode: String(data.device_code || ""),
            userCode: String(data.user_code || ""),
            verificationUrl: String(data.verification_url || "https://openapi.baidu.com/device"),
            qrcodeUrl: String(data.qrcode_url || ""),
            expiresIn: Number(data.expires_in || 300),
            interval: Number(data.interval || 5)
        };
    }
    async pollDeviceToken(deviceCode) {
        const s = this.store.getSettings();
        if (!s.appKey.trim() || !s.secretKey.trim()) {
            throw new BaiduApiError("请先填写 AppKey 和 SecretKey");
        }
        const url = `${OAUTH_TOKEN_URL}?${buildQuery({
            grant_type: "device_token",
            code: deviceCode,
            client_id: s.appKey.trim(),
            client_secret: s.secretKey.trim()
        })}`;
        const resp = await this.http({
            url,
            method: "GET",
            throw: false
        });
        const data = parseBaiduJson(resp.text);
        if (data.error) {
            const err = String(data.error);
            if (err === "authorization_pending") {
                return {
                    status: "pending"
                };
            }
            if (err === "slow_down") {
                return {
                    status: "slow_down"
                };
            }
            throw new BaiduApiError(`授权未完成：${String(data.error_description || err)}`, undefined, err);
        }
        const token = {
            accessToken: String(data.access_token || ""),
            refreshToken: String(data.refresh_token || ""),
            expiresIn: Number(data.expires_in || 2592000)
        };
        await this.applyToken(token);
        return {
            status: "success",
            token
        };
    }
    async exchangeOobCode(code) {
        const s = this.store.getSettings();
        if (!s.appKey.trim() || !s.secretKey.trim()) {
            throw new BaiduApiError("请先填写 AppKey 和 SecretKey");
        }
        const url = `${OAUTH_TOKEN_URL}?${buildQuery({
            grant_type: "authorization_code",
            code: code.trim(),
            client_id: s.appKey.trim(),
            client_secret: s.secretKey.trim(),
            redirect_uri: "oob"
        })}`;
        const resp = await this.http({
            url,
            method: "GET",
            throw: false
        });
        const data = parseBaiduJson(resp.text);
        if (data.error) {
            throw new BaiduApiError(`授权码换取令牌失败：${String(data.error_description || data.error)}`, undefined, String(data.error));
        }
        const token = {
            accessToken: String(data.access_token || ""),
            refreshToken: String(data.refresh_token || ""),
            expiresIn: Number(data.expires_in || 2592000)
        };
        await this.applyToken(token);
        return token;
    }
    async refreshAccessToken() {
        if (this.refreshInFlight) {
            return this.refreshInFlight;
        }
        this.refreshInFlight = (async ()=>{
            const s = this.store.getSettings();
            if (!s.refreshToken.trim() || !s.appKey.trim() || !s.secretKey.trim()) {
                throw new BaiduApiError("缺少 Refresh Token 或应用密钥，请重新授权百度网盘", -6);
            }
            const url = `${OAUTH_TOKEN_URL}?${buildQuery({
                grant_type: "refresh_token",
                refresh_token: s.refreshToken.trim(),
                client_id: s.appKey.trim(),
                client_secret: s.secretKey.trim()
            })}`;
            const resp = await this.http({
                url,
                method: "GET",
                throw: false
            });
            const data = parseBaiduJson(resp.text);
            if (data.error || !data.access_token) {
                throw new BaiduApiError(`刷新授权令牌失败：${String(data.error_description || data.error || "请重新授权")}`, -6, data.error ? String(data.error) : undefined);
            }
            await this.applyToken({
                accessToken: String(data.access_token),
                refreshToken: String(data.refresh_token || s.refreshToken),
                expiresIn: Number(data.expires_in || 2592000)
            });
            return this.store.getSettings().accessToken;
        })();
        try {
            return await this.refreshInFlight;
        } finally{
            this.refreshInFlight = null;
        }
    }
    async applyToken(token) {
        const s = this.store.getSettings();
        s.accessToken = token.accessToken;
        if (token.refreshToken) {
            s.refreshToken = token.refreshToken;
        }
        s.expiresAt = Date.now() + Math.max(60, token.expiresIn) * 1000;
        await this.store.saveSettings();
    }
    async ensureValidToken() {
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
    async callXpanJson(baseUrl, params, allowRetry = true) {
        const token = await this.ensureValidToken();
        const url = `${baseUrl}?${buildQuery({
            ...params,
            access_token: token
        })}`;
        const resp = await this.http({
            url,
            method: "GET",
            headers: {
                "User-Agent": "pan.baidu.com"
            },
            throw: false
        });
        const data = parseBaiduJson(resp.text);
        const errno = Number(data.errno ?? 0);
        if ((errno === -6 || errno === 111) && allowRetry && this.store.getSettings().refreshToken) {
            await this.refreshAccessToken();
            return this.callXpanJson(baseUrl, params, false);
        }
        if (errno !== 0) {
            throw new BaiduApiError(formatBaiduError(errno, data.errmsg ? String(data.errmsg) : undefined), errno);
        }
        return data;
    }
    async getUserInfo() {
        const data = await this.callXpanJson(XPAN_NAS_URL, {
            method: "uinfo"
        });
        const info = {
            baiduName: String(data.baidu_name || ""),
            netdiskName: String(data.netdisk_name || ""),
            vipType: Number(data.vip_type ?? 0),
            uk: String(data.uk || "")
        };
        const s = this.store.getSettings();
        s.userName = info.netdiskName || info.baiduName || "已授权账号";
        s.vipType = info.vipType;
        await this.store.saveSettings();
        return info;
    }
    async listDirectory(dir, start = 0, limit = 100) {
        const normDir = normalizeNetdiskPath(dir);
        const data = await this.callXpanJson(XPAN_FILE_URL, {
            method: "list",
            dir: normDir,
            order: "name",
            desc: 0,
            start,
            limit,
            web: 1
        });
        const rawList = Array.isArray(data.list) ? data.list : [];
        const showHidden = this.store.getSettings().showHiddenFiles;
        const mapped = rawList.map(mapRawFileItem).filter((item)=>showHidden || !item.name.startsWith("."));
        mapped.sort((a, b)=>{
            if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
            return a.name.localeCompare(b.name, "zh-CN");
        });
        return mapped;
    }
    async listDirectoryAll(dir, maxItems = 1000) {
        const pageSize = 100;
        let start = 0;
        const all = [];
        while(all.length < maxItems){
            const batch = await this.listDirectory(dir, start, Math.min(pageSize, maxItems - all.length));
            all.push(...batch);
            if (batch.length < pageSize) break;
            start += pageSize;
        }
        all.sort((a, b)=>{
            if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
            return a.name.localeCompare(b.name, "zh-CN");
        });
        return all;
    }
    async searchFiles(keyword, dir = "/", page = 1, num = 50) {
        const trimmed = keyword.trim();
        if (!trimmed) return [];
        const data = await this.callXpanJson(XPAN_FILE_URL, {
            method: "search",
            key: trimmed,
            dir: normalizeNetdiskPath(dir),
            recursion: 1,
            page,
            num,
            web: 1
        });
        const rawList = Array.isArray(data.list) ? data.list : [];
        return rawList.map(mapRawFileItem);
    }
    async getFileMeta(fsId, allowRetry = true) {
        const cleanId = fsId.replace(/[^\d]/g, "");
        if (!cleanId) return null;
        const token = await this.ensureValidToken();
        const url = `${XPAN_MULTIMEDIA_URL}?method=filemetas` + `&access_token=${encodeURIComponent(token)}` + `&fsids=[${cleanId}]&dlink=1&thumb=1`;
        const resp = await this.http({
            url,
            method: "GET",
            headers: {
                "User-Agent": "pan.baidu.com"
            },
            throw: false
        });
        const data = parseBaiduJson(resp.text);
        const errno = Number(data.errno ?? 0);
        if ((errno === -6 || errno === 111) && allowRetry && this.store.getSettings().refreshToken) {
            await this.refreshAccessToken();
            return this.getFileMeta(fsId, false);
        }
        if (errno !== 0) {
            throw new BaiduApiError(formatBaiduError(errno, data.errmsg ? String(data.errmsg) : undefined), errno);
        }
        const list = Array.isArray(data.list) ? data.list : [];
        if (list.length === 0) return null;
        return mapRawFileItem(list[0]);
    }
    async resolveFileMeta(fsId, fallbackPath) {
        if (fsId) {
            const meta = await this.getFileMeta(fsId);
            if (meta) return meta;
        }
        if (fallbackPath) {
            const targetName = getBaseName(fallbackPath);
            const parent = getParentDir(fallbackPath);
            const candidates = await this.searchFiles(targetName, parent, 1, 20);
            const exact = candidates.find((c)=>!c.isDir && c.path === normalizeNetdiskPath(fallbackPath)) || candidates.find((c)=>!c.isDir && c.name === targetName);
            if (exact) {
                const meta = await this.getFileMeta(exact.fsId);
                if (meta) return meta;
            }
        }
        throw new BaiduApiError("无法在百度网盘中找到该文件，可能已被删除或移除。", -9);
    }
    async downloadFile(meta) {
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
            headers: {
                "User-Agent": "pan.baidu.com"
            },
            throw: false
        });
        if (resp.status >= 400) {
            throw new BaiduApiError(`下载失败（HTTP ${resp.status}），请稍后重试或检查网络。`);
        }
        return {
            data: resp.arrayBuffer,
            meta: resolved
        };
    }
    async scanTreeForIndex(rootDir, maxDepth = 4, maxFiles = 500, onProgress, delayMs = 100) {
        const normRoot = normalizeNetdiskPath(rootDir);
        const queue = [
            {
                dir: normRoot,
                depth: 0
            }
        ];
        const items = [];
        let scannedDirs = 0;
        let truncated = false;
        while(queue.length > 0){
            const current = queue.shift();
            const children = await this.listDirectoryAll(current.dir, 500);
            scannedDirs += 1;
            for (const child of children){
                if (child.isDir) {
                    if (current.depth + 1 < maxDepth) {
                        queue.push({
                            dir: child.path,
                            depth: current.depth + 1
                        });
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
                await new Promise((r)=>window.setTimeout(r, delayMs));
            }
        }
        return {
            items,
            truncated
        };
    }
}

exports.BaiduApiError = BaiduApiError;
exports.BaiduNetdiskClient = BaiduNetdiskClient;
exports.parseBaiduJson = parseBaiduJson;
exports.formatBaiduError = formatBaiduError;

};

__factories["pairing"] = function(exports, require, module) {
const { PairingPayload } = require("./types");
const PAIRING_PREFIX = "BNL1:";
const PBKDF2_ITERATIONS = 150000;
function bytesToBase64Url(bytes) {
    let binary = "";
    for(let i = 0; i < bytes.length; i++){
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function base64UrlToBytes(str) {
    const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - str.length % 4) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for(let i = 0; i < binary.length; i++){
        out[i] = binary.charCodeAt(i);
    }
    return out;
}
async function deriveAesKey(pin, salt) {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey("raw", enc.encode(pin), {
        name: "PBKDF2"
    }, false, [
        "deriveKey"
    ]);
    return crypto.subtle.deriveKey({
        name: "PBKDF2",
        salt: salt,
        iterations: PBKDF2_ITERATIONS,
        hash: "SHA-256"
    }, baseKey, {
        name: "AES-GCM",
        length: 256
    }, false, [
        "encrypt",
        "decrypt"
    ]);
}
async function exportPairingCode(payload, pin) {
    const cleanPin = pin.trim();
    if (cleanPin.length < 4) {
        throw new Error("临时配对密码至少需要 4 位字符");
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(cleanPin, salt);
    const plainBytes = new TextEncoder().encode(JSON.stringify(payload));
    const cipherBuf = await crypto.subtle.encrypt({
        name: "AES-GCM",
        iv
    }, key, plainBytes);
    const cipherBytes = new Uint8Array(cipherBuf);
    const packed = new Uint8Array(salt.length + iv.length + cipherBytes.length);
    packed.set(salt, 0);
    packed.set(iv, salt.length);
    packed.set(cipherBytes, salt.length + iv.length);
    return PAIRING_PREFIX + bytesToBase64Url(packed);
}
async function importPairingCode(code, pin) {
    const trimmed = code.trim();
    if (!trimmed.startsWith(PAIRING_PREFIX)) {
        throw new Error("配对码格式不正确（应以 BNL1: 开头）");
    }
    const packed = base64UrlToBytes(trimmed.slice(PAIRING_PREFIX.length));
    if (packed.length < 16 + 12 + 16) {
        throw new Error("配对码不完整或已被截断");
    }
    const salt = packed.slice(0, 16);
    const iv = packed.slice(16, 28);
    const cipherBytes = packed.slice(28);
    const key = await deriveAesKey(pin.trim(), salt);
    let plainBuf;
    try {
        plainBuf = await crypto.subtle.decrypt({
            name: "AES-GCM",
            iv
        }, key, cipherBytes);
    } catch  {
        throw new Error("配对密码错误或配对码已损坏，请核对后重试");
    }
    const parsed = JSON.parse(new TextDecoder().decode(plainBuf));
    if (!parsed.appKey || !parsed.accessToken) {
        throw new Error("配对码内容缺少必要授权信息");
    }
    return parsed;
}

exports.exportPairingCode = exportPairingCode;
exports.importPairingCode = importPairingCode;

};

__factories["card-generator"] = function(exports, require, module) {
const { BaiduFileItem, formatBytes, formatDate, getParentDir, normalizeNetdiskPath } = require("./types");
const PROTOCOL_ACTION = "baidu-library";
function buildObsidianProtocolUrl(item, mode) {
    const params = new URLSearchParams();
    if (item.fsId) params.set("fsid", item.fsId);
    params.set("path", normalizeNetdiskPath(item.path));
    params.set("name", item.name);
    if (item.size !== undefined) params.set("size", String(item.size));
    if (mode) params.set("mode", mode);
    return `obsidian://${PROTOCOL_ACTION}?${params.toString()}`;
}
function buildBaiduWebUrl(path, isDir = false) {
    const targetDir = isDir ? normalizeNetdiskPath(path) : getParentDir(path);
    return `https://pan.baidu.com/disk/main#/index?category=all&path=${encodeURIComponent(targetDir)}`;
}
function buildCloudLinkMarkdown(item) {
    const url = buildObsidianProtocolUrl(item);
    const sizeStr = item.size > 0 ? ` (${formatBytes(item.size)})` : "";
    return `[☁️ ${item.name}${sizeStr}](${url})`;
}
function buildKnowledgeCardMarkdown(item, todayStr) {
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
        ""
    ];
    return lines.join("\n");
}
function buildExcerptBlockMarkdown(input) {
    const today = input.dateStr || new Date().toISOString().slice(0, 10);
    const pageTag = (input.pageLabel || "").trim();
    const heading = pageTag ? `### 📌 摘录 · ${pageTag}（${today}）` : `### 📌 摘录（${today}）`;
    const lines = [
        heading
    ];
    const cleanExcerpt = (input.excerptText || "").trim();
    if (cleanExcerpt) {
        for (const rawLine of cleanExcerpt.split(/\r?\n/)){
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
function insertExcerptIntoCardMarkdown(existingMarkdown, excerptBlock) {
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
    const normalizedBody = currentBody.replace(/^\s*-\s*$/gm, "").trim();
    const updatedSection = normalizedBody ? `\n\n${normalizedBody}\n\n${block}` : `\n\n${block}`;
    const trailing = afterSection ? afterSection.startsWith("\n\n") ? afterSection : `\n${afterSection}` : "\n";
    return `${beforeHeader}${updatedSection}${trailing}`.replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
function buildStandaloneExcerptCardMarkdown(input) {
    const today = input.dateStr || new Date().toISOString().slice(0, 10);
    const bookTitle = (input.bookTitle || input.item.name.replace(/\.[^.]+$/, "")).trim() || "未命名资料";
    const pageTag = (input.pageLabel || "").trim();
    const title = pageTag ? `${bookTitle}｜摘录 ${pageTag}` : `${bookTitle}｜摘录 ${today}`;
    const openUrl = buildObsidianProtocolUrl(input.item);
    const webUrl = buildBaiduWebUrl(input.item.path);
    const lines = [
        `# ${title}`,
        "",
        `- 出处索引卡：[[${bookTitle}]]`,
        `- 网盘原书：\`${input.item.path}\``
    ];
    if (pageTag) {
        lines.push(`- 所在页码：${pageTag}`);
    }
    lines.push(`- 摘录日期：${today}`, `- 原文直达：[☁️ 在线预览原书](${openUrl}) ｜ [🌐 百度网盘定位](${webUrl})`, "", "## 摘录原文", "");
    const cleanExcerpt = (input.excerptText || "").trim();
    if (cleanExcerpt) {
        for (const rawLine of cleanExcerpt.split(/\r?\n/)){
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
function parseBaiduFileCodeBlock(source) {
    const out = {};
    for (const rawLine of source.split(/\r?\n/)){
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
function buildDirectoryIndexMarkdown(rootDir, items, truncated, todayStr) {
    const today = todayStr || new Date().toISOString().slice(0, 10);
    const normRoot = normalizeNetdiskPath(rootDir);
    const grouped = new Map();
    for (const item of items){
        if (item.isDir) continue;
        const parent = getParentDir(item.path);
        const list = grouped.get(parent) || [];
        list.push(item);
        grouped.set(parent, list);
    }
    const totalBytes = items.reduce((sum, i)=>sum + (i.size || 0), 0);
    const lines = [
        `# 百度网盘资料目录（${normRoot}）`,
        "",
        `> 自动生成日期：${today} ｜ 资料总数：**${items.length} 份**（约 ${formatBytes(totalBytes)}，全部留在网盘不占本地空间）`,
        "> **用法**：点击任意资料即可直接在线预览（0 下载，电脑端支持框选截图识字摘录入卡）；需要让 AI 知道你有哪些研究资料时，把本页发给 AI 即可极省 Token。",
        ""
    ];
    if (truncated) {
        lines.push("> ⚠️ 提示：该目录下文件较多，本次仅收录前 " + `${items.length} 份资料。可在插件设置中缩小导出目录（如分别导出 \`/内丹学\`、\`/现象学\`）或调高上限。`, "");
    }
    const sortedDirs = Array.from(grouped.keys()).sort((a, b)=>a.localeCompare(b, "zh-CN"));
    for (const dir of sortedDirs){
        const files = grouped.get(dir);
        files.sort((a, b)=>a.name.localeCompare(b.name, "zh-CN"));
        lines.push(`## ${dir} (${files.length})`);
        for (const f of files){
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

exports.buildObsidianProtocolUrl = buildObsidianProtocolUrl;
exports.buildBaiduWebUrl = buildBaiduWebUrl;
exports.buildCloudLinkMarkdown = buildCloudLinkMarkdown;
exports.buildKnowledgeCardMarkdown = buildKnowledgeCardMarkdown;
exports.buildExcerptBlockMarkdown = buildExcerptBlockMarkdown;
exports.insertExcerptIntoCardMarkdown = insertExcerptIntoCardMarkdown;
exports.buildStandaloneExcerptCardMarkdown = buildStandaloneExcerptCardMarkdown;
exports.parseBaiduFileCodeBlock = parseBaiduFileCodeBlock;
exports.buildDirectoryIndexMarkdown = buildDirectoryIndexMarkdown;
exports.PROTOCOL_ACTION = PROTOCOL_ACTION;

};

__factories["ocr-client"] = function(exports, require, module) {
const { HttpRequester } = require("./types");
function hasValidOcrConfig(cfg) {
    return Boolean(cfg && typeof cfg.endpoint === "string" && cfg.endpoint.trim() && typeof cfg.apiKey === "string" && cfg.apiKey.trim() && typeof cfg.model === "string" && cfg.model.trim() && typeof cfg.http === "function");
}
function extractChatContent(raw) {
    if (typeof raw === "string") return raw.trim();
    if (Array.isArray(raw)) {
        const parts = [];
        for (const item of raw){
            if (typeof item === "string") {
                parts.push(item);
            } else if (item && typeof item === "object" && "text" in item) {
                const t = item.text;
                if (typeof t === "string") parts.push(t);
            }
        }
        return parts.join("\n").trim();
    }
    return "";
}
function stripOuterMarkdownFence(text) {
    const trimmed = text.trim();
    const match = trimmed.match(/^```(?:markdown|md|text|txt)?\s*\n([\s\S]*?)\n```$/i);
    return match ? match[1].trim() : trimmed;
}
async function recognizeImageDataUrl(dataUrl, ocr, mode = "page") {
    const base = ocr.endpoint.trim().replace(/\/+$/, "");
    const url = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
    const prompt = mode === "excerpt" ? "请准确识别这张截图中的文字内容，直接输出干净可读的中文/外文文本。如果是古籍竖排或繁体字，请按正确阅读顺序忠实保留原文与标点；不要添加「识别结果如下」等寒暄说明，也不要用代码块包裹。" : "请将这页 PDF 图片中的文字准确转写为干净的 Markdown。保留原有标题层级、段落与标点，不要添加多余解释或页眉页脚，古籍繁体字请忠实保留原文。";
    const resp = await ocr.http({
        url,
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${ocr.apiKey.trim()}`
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
                            text: prompt
                        },
                        {
                            type: "image_url",
                            image_url: {
                                url: dataUrl
                            }
                        }
                    ]
                }
            ]
        }),
        throw: false
    });
    if (resp.status >= 400) {
        throw new Error(`视觉 OCR 接口返回 HTTP ${resp.status}：${resp.text.slice(0, 160)}`);
    }
    const json = JSON.parse(resp.text);
    const extracted = extractChatContent(json.choices?.[0]?.message?.content);
    return mode === "excerpt" ? stripOuterMarkdownFence(extracted) : extracted;
}
function dataUrlToUint8Array(dataUrl) {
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
    for(let i = 0; i < bin.length; i++){
        bytes[i] = bin.charCodeAt(i);
    }
    return {
        mime,
        bytes
    };
}
async function copyDataUrlImageToClipboard(dataUrl) {
    try {
        if (typeof navigator === "undefined" || !navigator.clipboard || typeof navigator.clipboard.write !== "function" || typeof ClipboardItem === "undefined") {
            return false;
        }
        const { mime, bytes } = dataUrlToUint8Array(dataUrl);
        const pngBlob = new Blob([
            bytes.buffer
        ], {
            type: mime || "image/png"
        });
        await navigator.clipboard.write([
            new ClipboardItem({
                [pngBlob.type || "image/png"]: pngBlob
            })
        ]);
        return true;
    } catch  {
        return false;
    }
}

exports.hasValidOcrConfig = hasValidOcrConfig;
exports.extractChatContent = extractChatContent;
exports.recognizeImageDataUrl = recognizeImageDataUrl;
exports.dataUrlToUint8Array = dataUrlToUint8Array;
exports.copyDataUrlImageToClipboard = copyDataUrlImageToClipboard;

};

__factories["pdf-converter"] = function(exports, require, module) {
const { loadPdfJs } = require("obsidian");
const { buildBaiduWebUrl, buildObsidianProtocolUrl } = require("./card-generator");
const { ConvertProgressInfo, ConvertTaskController } = require("./convert-controller");
const { recognizeImageDataUrl } = require("./ocr-client");
const { BaiduFileItem, HttpRequester, formatBytes } = require("./types");
const CJK_CHAR_RE = /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/;
const CHAPTER_HEADING_RE = /^(?:第[一二三四五六七八九十百千万零〇0-9]+[章节卷回篇部讲节]|Chapter\s+\d+|CHAPTER\s+\d+|Part\s+[IVX\d]+|[一二三四五六七八九十]+、|\d+\.\d*\s+\S)/;
const LIST_ITEM_RE = /^(?:[-•●▪◆◇*]\s+|\d+[.、)]\s+|[（(][一二三四五六七八九十0-9]+[)）]\s*)/;
const ISOLATED_PAGE_NUM_RE = /^[\s\-—–·]*\d{1,5}[\s\-—–·]*$/;
const SENTENCE_END_RE = /[。！？；：….”’」』）)!?;:]$/;
function parsePageRange(expr, totalPages) {
    if (totalPages <= 0) return [];
    const raw = (expr || "").trim().toLowerCase();
    if (!raw || raw === "all" || raw === "全部" || raw === "*") {
        return Array.from({
            length: totalPages
        }, (_, i)=>i + 1);
    }
    const pages = new Set();
    const normalized = raw.replace(/[，、；;]/g, ",").replace(/[～~—–]/g, "-");
    for (const part of normalized.split(",")){
        const token = part.trim();
        if (!token) continue;
        const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
        if (rangeMatch) {
            let start = parseInt(rangeMatch[1], 10);
            let end = parseInt(rangeMatch[2], 10);
            if (start > end) [start, end] = [
                end,
                start
            ];
            start = Math.max(1, start);
            end = Math.min(totalPages, end);
            for(let p = start; p <= end; p++)pages.add(p);
            continue;
        }
        if (/^\d+$/.test(token)) {
            const p = parseInt(token, 10);
            if (p >= 1 && p <= totalPages) pages.add(p);
        }
    }
    const sorted = Array.from(pages).sort((a, b)=>a - b);
    if (sorted.length === 0) {
        throw new Error(`页码范围「${expr}」无效（本书共 ${totalPages} 页，示例：1-20 或 1-5, 10, 18-25）`);
    }
    return sorted;
}
function smartJoinTokens(prev, next, gapPx, fontSize) {
    if (!prev) return next;
    if (!next) return prev;
    const lastChar = prev[prev.length - 1];
    const firstChar = next[0];
    if (/\s$/.test(prev) || /^\s/.test(next)) {
        const pTrim = prev.replace(/\s+$/, "");
        const nTrim = next.replace(/^\s+/, "");
        if (!pTrim || !nTrim) return pTrim + nTrim;
        if (CJK_CHAR_RE.test(pTrim[pTrim.length - 1]) && CJK_CHAR_RE.test(nTrim[0]) && gapPx < fontSize * 1.4) {
            return pTrim + nTrim;
        }
        return `${pTrim} ${nTrim}`;
    }
    if (CJK_CHAR_RE.test(lastChar) && CJK_CHAR_RE.test(firstChar)) {
        return gapPx > fontSize * 1.5 ? `${prev}  ${next}` : `${prev}${next}`;
    }
    if (gapPx > fontSize * 0.22) {
        return `${prev} ${next}`;
    }
    return `${prev}${next}`;
}
function reconstructPageLines(items) {
    const positioned = [];
    for (const item of items){
        if (!item || typeof item.str !== "string") continue;
        const text = item.str.replace(/\u0000/g, "");
        if (!text.trim()) continue;
        const tr = Array.isArray(item.transform) && item.transform.length >= 6 ? item.transform : [
            12,
            0,
            0,
            12,
            0,
            0
        ];
        const fontSize = Math.max(6, Math.abs(item.height || Math.hypot(tr[0], tr[1]) || 12));
        positioned.push({
            str: text,
            x: tr[4],
            y: tr[5],
            width: Math.max(0, Number(item.width || 0)),
            fontSize
        });
    }
    if (positioned.length === 0) return [];
    positioned.sort((a, b)=>{
        const tol = Math.max(2.5, Math.min(a.fontSize, b.fontSize) * 0.45);
        if (Math.abs(a.y - b.y) > tol) return b.y - a.y;
        return a.x - b.x;
    });
    const groups = [];
    for (const piece of positioned){
        const lastGroup = groups[groups.length - 1];
        if (!lastGroup) {
            groups.push([
                piece
            ]);
            continue;
        }
        const ref = lastGroup[0];
        const tol = Math.max(2.5, Math.min(ref.fontSize, piece.fontSize) * 0.45);
        if (Math.abs(piece.y - ref.y) <= tol) {
            lastGroup.push(piece);
        } else {
            groups.push([
                piece
            ]);
        }
    }
    const lines = [];
    for (const grp of groups){
        grp.sort((a, b)=>a.x - b.x);
        let lineText = "";
        let prevRight = grp[0].x;
        let maxFont = grp[0].fontSize;
        for(let i = 0; i < grp.length; i++){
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
                text: cleaned
            });
        }
    }
    return lines;
}
function median(values) {
    if (values.length === 0) return 12;
    const sorted = [
        ...values
    ].sort((a, b)=>a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}
function mergeWrappedLine(prev, next) {
    if (!prev) return next;
    if (!next) return prev;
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
function formatPageLinesToMarkdown(lines, bodyFontSize, stripIsolatedPageNumbers = true) {
    if (lines.length === 0) return "";
    const filtered = lines.filter((line, idx)=>{
        if (!stripIsolatedPageNumbers) return true;
        const isEdge = idx === 0 || idx === lines.length - 1;
        if (isEdge && ISOLATED_PAGE_NUM_RE.test(line.text)) return false;
        return true;
    });
    if (filtered.length === 0) return "";
    const yGaps = [];
    for(let i = 1; i < filtered.length; i++){
        const dy = filtered[i - 1].y - filtered[i].y;
        if (dy > 0 && dy < bodyFontSize * 4) yGaps.push(dy);
    }
    const normalLineStep = yGaps.length > 0 ? median(yGaps) : bodyFontSize * 1.35;
    const blocks = [];
    let para = "";
    let prevLine = null;
    const flushPara = ()=>{
        if (para.trim()) blocks.push(para.trim());
        para = "";
    };
    for (const line of filtered){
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
        const startsNewParagraph = verticalGap > normalLineStep * 1.45 || indentShift > bodyFontSize * 1.3 && SENTENCE_END_RE.test(para) || para.length > 12 && SENTENCE_END_RE.test(para) && prevLine.text.length < 22;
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
function buildPdfMarkdownDocument(params) {
    const today = params.todayStr || new Date().toISOString().slice(0, 10);
    const cleanTitle = params.title.replace(/\.pdf$/i, "").trim() || "未命名PDF";
    const pageNumbers = params.pageBodies.map((p)=>p.pageNumber);
    const rangeSummary = pageNumbers.length === params.totalPages ? `全本共 ${params.totalPages} 页` : `第 ${pageNumbers[0]}–${pageNumbers[pageNumbers.length - 1]} 页（已转 ${pageNumbers.length} / ${params.totalPages} 页）`;
    const lines = [
        `# ${cleanTitle}`,
        "",
        "> 一句话核心要点：（读完后写一句摘要，方便回顾和给 AI 省 Token）",
        "",
        `- 转换日期：${today}`,
        `- 转换范围：${rangeSummary}${params.usedVisionOcr ? "（视觉 OCR 识别）" : "（离线文本层提取）"}`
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
        lines.push("> ⚠️ **检测到该 PDF 基本没有内置文字层（大概率是扫描影印版）**。", "> 离线引擎只能提取文字版 PDF；如果你需要把扫描版古籍或老书转成 Markdown，可以在「百度网盘资料库 → 设置 → 扫描版 PDF 视觉 OCR（可选）」里填入任意兼容 OpenAI 的视觉大模型接口后再点转换。", "");
    }
    if (params.includeToc && params.outline.length > 0) {
        lines.push("## 原书目录（PDF 书签）", "");
        for (const node of params.outline.slice(0, 120)){
            const indent = "  ".repeat(Math.min(4, Math.max(0, node.level)));
            const pg = node.pageNumber ? `（第 ${node.pageNumber} 页）` : "";
            lines.push(`${indent}- ${node.title}${pg}`);
        }
        lines.push("");
    }
    lines.push("---", "");
    for (const p of params.pageBodies){
        if (params.includePageMarkers) {
            lines.push(`> **第 ${p.pageNumber} 页**`, "");
        }
        lines.push(p.markdown || "*（本页未提取到文字内容）*", "");
    }
    return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}
async function extractOutlineNodes(pdfDoc) {
    try {
        const rawOutline = await pdfDoc.getOutline();
        if (!Array.isArray(rawOutline) || rawOutline.length === 0) return [];
        const nodes = [];
        const walk = async (list, level)=>{
            for (const entry of list){
                if (!entry || !entry.title) continue;
                let pageNumber;
                try {
                    let dest = entry.dest;
                    if (typeof dest === "string") {
                        dest = await pdfDoc.getDestination(dest);
                    }
                    if (Array.isArray(dest) && dest[0]) {
                        const idx = await pdfDoc.getPageIndex(dest[0]);
                        if (Number.isFinite(idx)) pageNumber = idx + 1;
                    }
                } catch  {}
                nodes.push({
                    title: String(entry.title).trim(),
                    level,
                    pageNumber
                });
                if (Array.isArray(entry.items) && entry.items.length > 0 && nodes.length < 200) {
                    await walk(entry.items, level + 1);
                }
            }
        };
        await walk(rawOutline, 0);
        return nodes;
    } catch  {
        return [];
    }
}
async function renderPageToJpegDataUrl(page) {
    const viewport = page.getViewport({
        scale: 1.6
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(2200, Math.ceil(viewport.width));
    canvas.height = Math.min(3000, Math.ceil(viewport.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
        throw new Error("无法创建画布上下文以渲染扫描页");
    }
    await page.render({
        canvasContext: ctx,
        viewport
    }).promise;
    return canvas.toDataURL("image/jpeg", 0.85);
}
async function ocrImageDataUrl(dataUrl, ocr) {
    return recognizeImageDataUrl(dataUrl, ocr, "page");
}
async function convertPdfBufferToMarkdown(pdfData, title, options) {
    const controller = options.controller;
    await controller?.checkpoint();
    options.onProgressInfo?.({
        percent: 20,
        stage: "加载 PDF 引擎与目录结构"
    });
    const pdfjsLib = await loadPdfJs();
    await controller?.checkpoint();
    const loadingTask = pdfjsLib.getDocument({
        data: new Uint8Array(pdfData.slice(0))
    });
    const pdfDoc = controller ? await controller.raceCancel(loadingTask.promise) : await loadingTask.promise;
    try {
        await controller?.checkpoint();
        const totalPages = Number(pdfDoc.numPages || 0);
        const targetPages = parsePageRange(options.pageRangeExpr, totalPages);
        const outline = options.includeToc ? await extractOutlineNodes(pdfDoc) : [];
        const willUseOcr = Boolean(options.useVisionOcr && options.ocrConfig?.endpoint && options.ocrConfig?.apiKey && options.ocrConfig?.model);
        const extractedPages = [];
        const allFontSizes = [];
        let totalChars = 0;
        const textEndPct = willUseOcr ? 35 : 90;
        for(let i = 0; i < targetPages.length; i++){
            await controller?.checkpoint();
            const pageNum = targetPages[i];
            const pct = Math.min(textEndPct, 22 + Math.round((i + 1) / Math.max(1, targetPages.length) * (textEndPct - 22)));
            options.onProgress?.(i + 1, targetPages.length, pageNum, "提取文字层");
            options.onProgressInfo?.({
                percent: pct,
                stage: "提取 PDF 文字层",
                detail: `第 ${i + 1} / ${targetPages.length} 页（原书第 ${pageNum} 页）`
            });
            const page = await pdfDoc.getPage(pageNum);
            const textContent = await page.getTextContent();
            const lines = reconstructPageLines(textContent.items || []);
            for (const l of lines){
                allFontSizes.push(l.fontSize);
                totalChars += l.text.length;
            }
            extractedPages.push({
                pageNumber: pageNum,
                lines,
                rawPage: willUseOcr ? page : undefined
            });
            if (i % 3 === 2) {
                await new Promise((r)=>window.setTimeout(r, 0));
            }
        }
        await controller?.checkpoint();
        const avgCharsPerPage = targetPages.length > 0 ? totalChars / targetPages.length : 0;
        const likelyScanned = avgCharsPerPage < 15;
        const bodyFontSize = median(allFontSizes);
        const pageBodies = [];
        let usedVisionOcr = false;
        if (willUseOcr && options.ocrConfig) {
            usedVisionOcr = true;
            totalChars = 0;
            for(let i = 0; i < extractedPages.length; i++){
                await controller?.checkpoint();
                const entry = extractedPages[i];
                const pct = Math.min(95, 36 + Math.round((i + 1) / Math.max(1, extractedPages.length) * 59));
                options.onProgress?.(i + 1, extractedPages.length, entry.pageNumber, "视觉 OCR 识别中");
                options.onProgressInfo?.({
                    percent: pct,
                    stage: "视觉 OCR 识别扫描页",
                    detail: `第 ${i + 1} / ${extractedPages.length} 页（原书第 ${entry.pageNumber} 页）`
                });
                const page = entry.rawPage || await pdfDoc.getPage(entry.pageNumber);
                const imgUrl = await renderPageToJpegDataUrl(page);
                await controller?.checkpoint();
                const ocrPromise = ocrImageDataUrl(imgUrl, options.ocrConfig);
                const mdText = controller ? await controller.raceCancel(ocrPromise) : await ocrPromise;
                totalChars += mdText.length;
                pageBodies.push({
                    pageNumber: entry.pageNumber,
                    markdown: mdText
                });
            }
        } else {
            options.onProgressInfo?.({
                percent: 94,
                stage: "智能重组标题与段落"
            });
            for (const entry of extractedPages){
                await controller?.checkpoint();
                const mdText = formatPageLinesToMarkdown(entry.lines, bodyFontSize, options.stripIsolatedPageNumbers);
                pageBodies.push({
                    pageNumber: entry.pageNumber,
                    markdown: mdText
                });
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
            todayStr: options.todayStr
        });
        options.onProgressInfo?.({
            percent: 100,
            stage: "转换完成"
        });
        return {
            markdown,
            totalPages,
            convertedPages: targetPages.length,
            totalChars,
            likelyScanned,
            usedVisionOcr,
            outlineCount: outline.length
        };
    } finally{
        try {
            await pdfDoc.destroy();
        } catch  {}
    }
}

exports.parsePageRange = parsePageRange;
exports.reconstructPageLines = reconstructPageLines;
exports.formatPageLinesToMarkdown = formatPageLinesToMarkdown;
exports.buildPdfMarkdownDocument = buildPdfMarkdownDocument;
exports.convertPdfBufferToMarkdown = convertPdfBufferToMarkdown;

};

__factories["word-converter"] = function(exports, require, module) {
const { buildBaiduWebUrl, buildObsidianProtocolUrl } = require("./card-generator");
const { ConvertProgressInfo, ConvertTaskController } = require("./convert-controller");
const { BaiduFileItem, formatBytes } = require("./types");
const OLE2_MAGIC = [
    0xd0,
    0xcf,
    0x11,
    0xe0,
    0xa1,
    0xb1,
    0x1a,
    0xe1
];
function isLegacyDocBinary(bytes) {
    if (bytes.length < OLE2_MAGIC.length) return false;
    for(let i = 0; i < OLE2_MAGIC.length; i++){
        if (bytes[i] !== OLE2_MAGIC[i]) return false;
    }
    return true;
}
function decodeXmlEntities(text) {
    return text.replace(/&#x([0-9a-fA-F]+);/g, (_m, hex)=>{
        const cp = parseInt(hex, 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    }).replace(/&#(\d+);/g, (_m, dec)=>{
        const cp = parseInt(dec, 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    }).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}
function parseAttributes(attrStr) {
    const attrs = {};
    const attrRe = /([A-Za-z0-9_:\-.]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m;
    while((m = attrRe.exec(attrStr)) !== null){
        attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? "");
    }
    return attrs;
}
function parseXml(xml) {
    const root = {
        tag: "__root__",
        attrs: {},
        children: []
    };
    const stack = [
        root
    ];
    const tokenRe = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([A-Za-z0-9_:\-.]+)\s*>|<([A-Za-z0-9_:\-.]+)((?:\s+[^>"']*(?:"[^"]*"|'[^']*'))*\s*)(\/?)>|([^<]+)/g;
    let m;
    while((m = tokenRe.exec(xml)) !== null){
        const parent = stack[stack.length - 1];
        if (m[1] !== undefined) {
            parent.children.push(m[1]);
        } else if (m[2] !== undefined) {
            const closeTag = m[2];
            for(let i = stack.length - 1; i >= 1; i--){
                if (stack[i].tag === closeTag) {
                    stack.length = i;
                    break;
                }
            }
        } else if (m[3] !== undefined) {
            const node = {
                tag: m[3],
                attrs: m[4] ? parseAttributes(m[4]) : {},
                children: []
            };
            parent.children.push(node);
            if (!m[5]) {
                stack.push(node);
            }
        } else if (m[6] !== undefined) {
            parent.children.push(decodeXmlEntities(m[6]));
        }
    }
    return root;
}
function localName(tag) {
    const idx = tag.indexOf(":");
    return idx >= 0 ? tag.slice(idx + 1) : tag;
}
function getAttr(node, shortName) {
    for (const [k, v] of Object.entries(node.attrs)){
        if (k === shortName || localName(k) === shortName) return v;
    }
    return undefined;
}
function childElements(node, name) {
    const res = [];
    for (const c of node.children){
        if (typeof c === "string") continue;
        if (!name || localName(c.tag) === name) res.push(c);
    }
    return res;
}
function firstChild(node, name) {
    for (const c of node.children){
        if (typeof c !== "string" && localName(c.tag) === name) return c;
    }
    return undefined;
}
function findDescendants(node, name, out = []) {
    for (const c of node.children){
        if (typeof c === "string") continue;
        if (localName(c.tag) === name) out.push(c);
        findDescendants(c, name, out);
    }
    return out;
}
async function inflateRawBytes(compressed) {
    if (typeof DecompressionStream !== "undefined") {
        const ds = new DecompressionStream("deflate-raw");
        const writer = ds.writable.getWriter();
        const writePromise = writer.write(compressed).then(()=>writer.close());
        const readPromise = new Response(ds.readable).arrayBuffer();
        const [, outBuf] = await Promise.all([
            writePromise,
            readPromise
        ]);
        return new Uint8Array(outBuf);
    }
    throw new Error("当前环境不支持原生 deflate-raw 解压，请升级 Obsidian 到最新版本。");
}
async function extractDocxXmlEntries(buffer, wantedNames) {
    const bytes = new Uint8Array(buffer);
    if (isLegacyDocBinary(bytes)) {
        throw new Error("检测到这是旧版二进制 .doc 文件（Word 97-2003）。请先用 Word 或 WPS 打开并「另存为 .docx」后再转换，新版 .docx 支持离线一键秒转。");
    }
    if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        throw new Error("这不是有效的 .docx 文件（文件头不是 ZIP 格式，可能已损坏或实为旧版 .doc）。");
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const maxScan = Math.min(bytes.length, 65557);
    let eocdOffset = -1;
    for(let pos = bytes.length - 22; pos >= bytes.length - maxScan; pos--){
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
    const results = new Map();
    let offset = cdOffset;
    for(let i = 0; i < entryCount && offset + 46 <= bytes.length; i++){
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
        let plainBytes;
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
function parseStylesMap(stylesXml) {
    const map = new Map();
    if (!stylesXml) return map;
    const root = parseXml(stylesXml);
    for (const styleNode of findDescendants(root, "style")){
        const styleId = getAttr(styleNode, "styleId");
        if (!styleId) continue;
        const nameNode = firstChild(styleNode, "name");
        const styleName = (nameNode ? getAttr(nameNode, "val") : "") || "";
        const pPr = firstChild(styleNode, "pPr");
        const outlineNode = pPr ? firstChild(pPr, "outlineLvl") : undefined;
        const outlineVal = outlineNode ? getAttr(outlineNode, "val") : undefined;
        const meta = {};
        if (outlineVal !== undefined && /^\d+$/.test(outlineVal)) {
            const lvl = parseInt(outlineVal, 10);
            if (lvl >= 0 && lvl <= 5) meta.headingLevel = lvl + 1;
        } else {
            const headingMatch = styleName.match(/^(?:heading|标题)\s*([1-6])$/i) || styleId.match(/^(?:Heading|heading|标题)([1-6])$/i);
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
function parseRelsMap(relsXml) {
    const map = new Map();
    if (!relsXml) return map;
    const root = parseXml(relsXml);
    for (const rel of findDescendants(root, "Relationship")){
        const id = getAttr(rel, "Id");
        const target = getAttr(rel, "Target");
        if (id && target) map.set(id, target);
    }
    return map;
}
function parseNumberingOrderedMap(numberingXml) {
    const abstractFormats = new Map();
    const numFormats = new Map();
    if (!numberingXml) return numFormats;
    const root = parseXml(numberingXml);
    for (const abs of findDescendants(root, "abstractNum")){
        const absId = getAttr(abs, "abstractNumId");
        if (!absId) continue;
        const lvlMap = new Map();
        for (const lvl of childElements(abs, "lvl")){
            const ilvl = parseInt(getAttr(lvl, "ilvl") || "0", 10);
            const numFmtNode = firstChild(lvl, "numFmt");
            const fmt = (numFmtNode ? getAttr(numFmtNode, "val") : "") || "";
            const isOrdered = fmt !== "" && fmt !== "bullet" && fmt !== "none";
            lvlMap.set(ilvl, isOrdered);
        }
        abstractFormats.set(absId, lvlMap);
    }
    for (const num of findDescendants(root, "num")){
        const numId = getAttr(num, "numId");
        const absRef = firstChild(num, "abstractNumId");
        const absId = absRef ? getAttr(absRef, "val") : undefined;
        if (numId && absId && abstractFormats.has(absId)) {
            numFormats.set(numId, abstractFormats.get(absId));
        }
    }
    return numFormats;
}
function isTogglePropOn(rPr, propName) {
    if (!rPr) return false;
    const node = firstChild(rPr, propName);
    if (!node) return false;
    const val = getAttr(node, "val");
    return val !== "0" && val !== "false";
}
function renderRun(runNode, usedFootnotes) {
    const rPr = firstChild(runNode, "rPr");
    const isBold = isTogglePropOn(rPr, "b");
    const isItalic = isTogglePropOn(rPr, "i");
    const isStrike = isTogglePropOn(rPr, "strike");
    let text = "";
    for (const child of runNode.children){
        if (typeof child === "string") continue;
        const name = localName(child.tag);
        if (name === "t" || name === "delText") {
            for (const tc of child.children){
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
    const lead = text.match(/^\s*/)?.[0] || "";
    const trail = text.match(/\s*$/)?.[0] || "";
    let core = text.slice(lead.length, text.length - trail.length);
    if (isStrike) core = `~~${core}~~`;
    if (isBold && isItalic) core = `***${core}***`;
    else if (isBold) core = `**${core}**`;
    else if (isItalic) core = `*${core}*`;
    return `${lead}${core}${trail}`;
}
function renderParagraphInline(pNode, rels, usedFootnotes) {
    const parts = [];
    for (const child of pNode.children){
        if (typeof child === "string") continue;
        const name = localName(child.tag);
        if (name === "r") {
            parts.push(renderRun(child, usedFootnotes));
        } else if (name === "hyperlink") {
            const rid = getAttr(child, "id");
            const url = rid ? rels.get(rid) : undefined;
            let linkText = "";
            for (const r of childElements(child, "r")){
                linkText += renderRun(r, usedFootnotes);
            }
            if (url && linkText.trim()) {
                parts.push(`[${linkText.trim()}](${url})`);
            } else {
                parts.push(linkText);
            }
        } else if (name === "ins" || name === "smartTag" || name === "sdt") {
            for (const r of findDescendants(child, "r")){
                parts.push(renderRun(r, usedFootnotes));
            }
        }
    }
    return parts.join("").replace(/\*\*\*\*/g, "").replace(/[ \t]+\n/g, "\n").trim();
}
function resolveHeadingLevel(pPr, styles) {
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
function renderTable(tblNode, rels, usedFootnotes) {
    const rows = [];
    for (const tr of childElements(tblNode, "tr")){
        const cells = [];
        for (const tc of childElements(tr, "tc")){
            const cellLines = [];
            for (const p of childElements(tc, "p")){
                const txt = renderParagraphInline(p, rels, usedFootnotes);
                if (txt) cellLines.push(txt);
            }
            const joined = cellLines.join("<br>").replace(/\|/g, "\\|").replace(/\n/g, "<br>");
            cells.push(joined);
        }
        if (cells.length > 0) rows.push(cells);
    }
    if (rows.length === 0) return "";
    const colCount = Math.max(...rows.map((r)=>r.length));
    const padRow = (r)=>{
        const copy = [
            ...r
        ];
        while(copy.length < colCount)copy.push("");
        return `| ${copy.join(" | ")} |`;
    };
    const lines = [
        padRow(rows[0]),
        `| ${Array(colCount).fill("---").join(" | ")} |`,
        ...rows.slice(1).map(padRow)
    ];
    return lines.join("\n");
}
function parseFootnotesMap(footnotesXml, rels) {
    const map = new Map();
    if (!footnotesXml) return map;
    const root = parseXml(footnotesXml);
    const dummySet = new Set();
    for (const fn of findDescendants(root, "footnote")){
        const id = getAttr(fn, "id");
        const type = getAttr(fn, "type");
        if (!id || type === "separator" || type === "continuationSeparator") continue;
        const parts = [];
        for (const p of childElements(fn, "p")){
            const txt = renderParagraphInline(p, rels, dummySet);
            if (txt) parts.push(txt);
        }
        if (parts.length > 0) {
            map.set(id, parts.join(" "));
        }
    }
    return map;
}
async function convertDocxBufferToMarkdown(docxBuffer, fileName, options = {}) {
    const controller = options.controller;
    await controller?.checkpoint();
    options.onProgress?.({
        percent: 25,
        stage: "解压 Word 文档结构",
        detail: fileName
    });
    const wanted = new Set([
        "word/document.xml",
        "word/styles.xml",
        "word/numbering.xml",
        "word/_rels/document.xml.rels",
        "word/footnotes.xml"
    ]);
    const entries = await extractDocxXmlEntries(docxBuffer, wanted);
    await controller?.checkpoint();
    const documentXml = entries.get("word/document.xml");
    if (!documentXml) {
        throw new Error("未在 .docx 中找到正文内容（word/document.xml 缺失）。");
    }
    options.onProgress?.({
        percent: 40,
        stage: "解析样式、目录与列表规则"
    });
    const styles = parseStylesMap(entries.get("word/styles.xml"));
    const rels = parseRelsMap(entries.get("word/_rels/document.xml.rels"));
    const numbering = parseNumberingOrderedMap(entries.get("word/numbering.xml"));
    const footnotesMap = options.includeFootnotes !== false ? parseFootnotesMap(entries.get("word/footnotes.xml"), rels) : new Map();
    const docRoot = parseXml(documentXml);
    const bodyNode = findDescendants(docRoot, "body")[0] || docRoot;
    const bodyChildren = childElements(bodyNode);
    const mdBlocks = [];
    const usedFootnotes = new Set();
    const orderedCounters = new Map();
    let tableCount = 0;
    let totalChars = 0;
    let lastWasList = false;
    const totalNodes = Math.max(1, bodyChildren.length);
    for(let i = 0; i < bodyChildren.length; i++){
        if (i % 15 === 0) {
            await controller?.checkpoint();
            const pct = Math.min(95, 45 + Math.round((i + 1) / totalNodes * 50));
            options.onProgress?.({
                percent: pct,
                stage: "转换 Word 正文为 Markdown",
                detail: `第 ${i + 1} / ${totalNodes} 段落`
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
            const cleanHeading = text.replace(/^\*\*(.+)\*\*$/, "$1").trim();
            mdBlocks.push(`${hashes} ${cleanHeading}`);
            continue;
        }
        const numPr = pPr ? firstChild(pPr, "numPr") : undefined;
        if (numPr) {
            const ilvlNode = firstChild(numPr, "ilvl");
            const numIdNode = firstChild(numPr, "numId");
            const ilvl = Math.min(5, Math.max(0, parseInt(ilvlNode && getAttr(ilvlNode, "val") || "0", 10)));
            const numId = numIdNode && getAttr(numIdNode, "val") || "0";
            const isOrdered = numbering.get(numId)?.get(ilvl) ?? false;
            const indent = "  ".repeat(ilvl);
            let line;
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
            const quoted = text.split("\n").map((l)=>`> ${l}`).join("\n");
            mdBlocks.push(quoted);
        } else {
            mdBlocks.push(text);
        }
    }
    await controller?.checkpoint();
    const today = options.todayStr || new Date().toISOString().slice(0, 10);
    const cleanTitle = fileName.replace(/\.docx?$/i, "").trim() || "未命名Word文档";
    const header = [
        `# ${cleanTitle}`,
        "",
        "> 一句话核心要点：（读完后写一句摘要，方便回顾和给 AI 省 Token）",
        "",
        `- 转换日期：${today}`,
        "- 转换方式：Word (.docx) 本地离线无损转换"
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
    const footnoteLines = [];
    if (options.includeFootnotes !== false && usedFootnotes.size > 0) {
        const sortedIds = Array.from(usedFootnotes).sort((a, b)=>Number(a) - Number(b));
        for (const id of sortedIds){
            const fnText = footnotesMap.get(id);
            if (fnText) {
                footnoteLines.push(`[^${id}]: ${fnText}`);
            }
        }
    }
    const bodyJoined = mdBlocks.join("\n\n");
    const fullParts = [
        header.join("\n"),
        bodyJoined
    ];
    if (footnoteLines.length > 0) {
        fullParts.push("", "---", "", footnoteLines.join("\n"));
    }
    options.onProgress?.({
        percent: 100,
        stage: "转换完成"
    });
    const markdown = fullParts.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
    return {
        markdown,
        blockCount: mdBlocks.length,
        tableCount,
        footnoteCount: footnoteLines.length,
        totalChars
    };
}

exports.parseXml = parseXml;
exports.extractDocxXmlEntries = extractDocxXmlEntries;
exports.convertDocxBufferToMarkdown = convertDocxBufferToMarkdown;

};

__factories["cache-manager"] = function(exports, require, module) {
const { App, TFile, TFolder, normalizePath } = require("obsidian");
const { BaiduFileItem, sanitizeFileName } = require("./types");
class VaultCacheManager {
    app;
    getCacheFolder;
    constructor(app, getCacheFolder){
        this.app = app;
        this.getCacheFolder = getCacheFolder;
    }
    getCacheRoot() {
        const raw = (this.getCacheFolder() || "_baidu_cache").trim();
        return normalizePath(raw.replace(/^\/+|\/+$/g, "") || "_baidu_cache");
    }
    buildCachedPath(item) {
        const root = this.getCacheRoot();
        const safeName = sanitizeFileName(item.name);
        const idPrefix = item.fsId ? `${item.fsId.slice(-8)}_` : "";
        return normalizePath(`${root}/${idPrefix}${safeName}`);
    }
    findCachedFile(item) {
        const targetPath = this.buildCachedPath(item);
        const existing = this.app.vault.getAbstractFileByPath(targetPath);
        return existing instanceof TFile ? existing : null;
    }
    async ensureFolder(folderPath) {
        const norm = normalizePath(folderPath);
        if (!norm || norm === ".") return;
        const parts = norm.split("/");
        let current = "";
        for (const part of parts){
            current = current ? `${current}/${part}` : part;
            const existing = this.app.vault.getAbstractFileByPath(current);
            if (!existing) {
                await this.app.vault.createFolder(current);
            }
        }
    }
    async saveToCache(item, data) {
        const root = this.getCacheRoot();
        await this.ensureFolder(root);
        const targetPath = this.buildCachedPath(item);
        const existing = this.app.vault.getAbstractFileByPath(targetPath);
        if (existing instanceof TFile) {
            await this.app.vault.modifyBinary(existing, data);
            return existing;
        }
        return this.app.vault.createBinary(targetPath, data);
    }
    getCacheStats() {
        const root = this.getCacheRoot();
        const folder = this.app.vault.getAbstractFileByPath(root);
        if (!(folder instanceof TFolder)) {
            return {
                fileCount: 0,
                totalBytes: 0
            };
        }
        let fileCount = 0;
        let totalBytes = 0;
        const walk = (dir)=>{
            for (const child of dir.children){
                if (child instanceof TFile) {
                    fileCount += 1;
                    totalBytes += child.stat.size || 0;
                } else if (child instanceof TFolder) {
                    walk(child);
                }
            }
        };
        walk(folder);
        return {
            fileCount,
            totalBytes
        };
    }
    async clearCache() {
        const before = this.getCacheStats();
        const root = this.getCacheRoot();
        const folder = this.app.vault.getAbstractFileByPath(root);
        if (!(folder instanceof TFolder)) {
            return before;
        }
        const files = [];
        const walk = (dir)=>{
            for (const child of dir.children){
                if (child instanceof TFile) files.push(child);
                else if (child instanceof TFolder) walk(child);
            }
        };
        walk(folder);
        for (const f of files){
            await this.app.fileManager.trashFile(f);
        }
        return before;
    }
}

exports.VaultCacheManager = VaultCacheManager;

};

__factories["modals"] = function(exports, require, module) {
const { App, Modal, Notice, Setting } = require("obsidian");
const { BaiduNetdiskClient } = require("./baidu-api");
const { buildBaiduWebUrl } = require("./card-generator");
const { ConvertCancelledError, ConvertProgressInfo, ConvertTaskController } = require("./convert-controller");
const { copyDataUrlImageToClipboard } = require("./ocr-client");
const { exportPairingCode, importPairingCode } = require("./pairing");
const { BaiduFileItem, DeviceCodeResponse, PairingPayload, formatBytes, normalizeNetdiskPath } = require("./types");
class DeviceAuthModal extends Modal {
    client;
    onSuccess;
    pollTimer = null;
    deviceInfo = null;
    statusEl = null;
    closed = false;
    constructor(app, client, onSuccess){
        super(app);
        this.client = client;
        this.onSuccess = onSuccess;
    }
    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("bnl-modal");
        contentEl.createEl("h2", {
            text: "授权连接你的百度网盘"
        });
        this.statusEl = contentEl.createDiv({
            cls: "bnl-auth-status",
            text: "正在向百度网盘申请设备授权码..."
        });
        const bodyEl = contentEl.createDiv({
            cls: "bnl-auth-body"
        });
        void this.startDeviceFlow(bodyEl);
    }
    async startDeviceFlow(bodyEl) {
        try {
            const info = await this.client.requestDeviceCode();
            if (this.closed) return;
            this.deviceInfo = info;
            this.setStatus("请用浏览器打开下方链接并输入设备码（或直接用百度 App 扫码）：");
            bodyEl.empty();
            const codeBox = bodyEl.createDiv({
                cls: "bnl-code-box"
            });
            codeBox.createDiv({
                cls: "bnl-code-label",
                text: "设备码"
            });
            codeBox.createDiv({
                cls: "bnl-code-value",
                text: info.userCode
            });
            const btnRow = bodyEl.createDiv({
                cls: "bnl-btn-row"
            });
            const copyBtn = btnRow.createEl("button", {
                text: "复制设备码"
            });
            copyBtn.addEventListener("click", ()=>{
                void navigator.clipboard.writeText(info.userCode);
                new Notice("已复制设备码");
            });
            const openBtn = btnRow.createEl("button", {
                text: "打开百度授权页",
                cls: "mod-cta"
            });
            openBtn.addEventListener("click", ()=>{
                window.open(info.verificationUrl, "_blank");
            });
            if (info.qrcodeUrl) {
                const qrWrap = bodyEl.createDiv({
                    cls: "bnl-qr-wrap"
                });
                const img = qrWrap.createEl("img", {
                    cls: "bnl-qr-img"
                });
                img.src = info.qrcodeUrl;
                img.alt = "百度网盘扫码授权";
                qrWrap.createDiv({
                    cls: "bnl-hint",
                    text: "也可以直接用手机「百度网盘 / 百度 App」扫一扫"
                });
            }
            const verifyBtn = bodyEl.createEl("button", {
                text: "我已在浏览器点击允许，立即检查连接",
                cls: "bnl-full-btn"
            });
            verifyBtn.addEventListener("click", ()=>{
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
    renderOobFallback(container, expanded = false) {
        const details = container.createEl("details", {
            cls: "bnl-oob-details"
        });
        if (expanded) details.open = true;
        details.createEl("summary", {
            text: "备用方式：网页授权码（如果设备码失败时使用）"
        });
        let codeInputVal = "";
        const openRow = details.createDiv({
            cls: "bnl-btn-row"
        });
        const linkBtn = openRow.createEl("button", {
            text: "1. 打开授权页获取授权码"
        });
        linkBtn.addEventListener("click", ()=>{
            try {
                window.open(this.client.buildOobAuthorizeUrl(), "_blank");
            } catch (e) {
                new Notice(e instanceof Error ? e.message : String(e));
            }
        });
        new Setting(details).setName("2. 粘贴网页显示的授权码").addText((text)=>{
            text.setPlaceholder("粘贴百度页面返回的授权码").onChange((v)=>{
                codeInputVal = v.trim();
            });
        }).addButton((btn)=>{
            btn.setButtonText("确认连接").setCta().onClick(async ()=>{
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
    schedulePoll(delayMs) {
        if (this.closed) return;
        if (this.pollTimer !== null) window.clearTimeout(this.pollTimer);
        this.pollTimer = window.setTimeout(()=>{
            void this.checkOnce();
        }, delayMs);
    }
    async checkOnce() {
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
    async finishSuccess() {
        try {
            await this.client.getUserInfo();
        } catch  {}
        new Notice("百度网盘连接成功！");
        await this.onSuccess();
        this.close();
    }
    setStatus(text) {
        if (this.statusEl) this.statusEl.setText(text);
    }
    onClose() {
        this.closed = true;
        if (this.pollTimer !== null) {
            window.clearTimeout(this.pollTimer);
            this.pollTimer = null;
        }
        this.contentEl.empty();
    }
}
class LargeFileConfirmModal extends Modal {
    item;
    limitMB;
    onConfirm;
    constructor(app, item, limitMB, onConfirm){
        super(app);
        this.item = item;
        this.limitMB = limitMB;
        this.onConfirm = onConfirm;
    }
    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("bnl-modal");
        contentEl.createEl("h3", {
            text: "大文件下载提醒"
        });
        contentEl.createEl("p", {
            text: `「${this.item.name}」体积为 ${formatBytes(this.item.size)}，超过了你设置的 ${this.limitMB} MB 提醒阈值。`
        });
        contentEl.createEl("p", {
            cls: "bnl-hint",
            text: "为避免占用手机流量或让 iCloud 同步大文件，你可以选择直接去百度网盘网页版查看，或确认下载到本地缓存（看完后可一键清理缓存）。"
        });
        const row = contentEl.createDiv({
            cls: "bnl-btn-row"
        });
        const webBtn = row.createEl("button", {
            text: "去百度网盘网页版打开"
        });
        webBtn.addEventListener("click", ()=>{
            window.open(buildBaiduWebUrl(this.item.path), "_blank");
            this.close();
        });
        const okBtn = row.createEl("button", {
            text: "仍要下载到本地预览",
            cls: "mod-cta"
        });
        okBtn.addEventListener("click", ()=>{
            this.close();
            this.onConfirm();
        });
    }
    onClose() {
        this.contentEl.empty();
    }
}
class PairingExportModal extends Modal {
    payload;
    constructor(app, payload){
        super(app);
        this.payload = payload;
    }
    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("bnl-modal");
        contentEl.createEl("h3", {
            text: "导出手机端一键配对码"
        });
        contentEl.createEl("p", {
            cls: "bnl-hint",
            text: "设置一个临时密码（至少 4 位），生成加密配对码发到手机上粘贴即可直接登录，不需要在手机上重复输入 AppKey 或扫码。"
        });
        let pin = "";
        let outArea = null;
        new Setting(contentEl).setName("临时配对密码").addText((text)=>{
            text.inputEl.type = "password";
            text.setPlaceholder("例如 6 位数字").onChange((v)=>{
                pin = v;
            });
        }).addButton((btn)=>{
            btn.setButtonText("生成并复制").setCta().onClick(async ()=>{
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
        outArea = contentEl.createEl("textarea", {
            cls: "bnl-textarea"
        });
        outArea.readOnly = true;
        outArea.rows = 4;
        outArea.placeholder = "生成的加密配对码会显示在这里...";
    }
    onClose() {
        this.contentEl.empty();
    }
}
class PairingImportModal extends Modal {
    onImported;
    constructor(app, onImported){
        super(app);
        this.onImported = onImported;
    }
    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("bnl-modal");
        contentEl.createEl("h3", {
            text: "导入电脑端配对码"
        });
        let code = "";
        let pin = "";
        const codeArea = contentEl.createEl("textarea", {
            cls: "bnl-textarea"
        });
        codeArea.rows = 4;
        codeArea.placeholder = "粘贴以 BNL1: 开头的配对码...";
        codeArea.addEventListener("input", ()=>{
            code = codeArea.value;
        });
        new Setting(contentEl).setName("临时配对密码").addText((text)=>{
            text.inputEl.type = "password";
            text.setPlaceholder("输入在电脑端设置的密码").onChange((v)=>{
                pin = v;
            });
        }).addButton((btn)=>{
            btn.setButtonText("导入并连接").setCta().onClick(async ()=>{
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
    onClose() {
        this.contentEl.empty();
    }
}
class ExportIndexModal extends Modal {
    rootDir;
    outputPath;
    maxDepth;
    maxFiles;
    onRun;
    constructor(app, defaults, onRun){
        super(app);
        this.rootDir = defaults.rootDir;
        this.outputPath = defaults.outputPath;
        this.maxDepth = defaults.maxDepth;
        this.maxFiles = defaults.maxFiles;
        this.onRun = onRun;
    }
    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("bnl-modal");
        contentEl.createEl("h3", {
            text: "导出轻量网盘资料目录（给 AI 省 Token）"
        });
        contentEl.createEl("p", {
            cls: "bnl-hint",
            text: "只扫描文件名、路径和大小生成一篇 Markdown 目录笔记，不下载任何原文件。每个库可以只导出自己对应的网盘目录（如 /内丹学 或 /现象学）。"
        });
        new Setting(contentEl).setName("要扫描的百度网盘目录").setDesc("例如 / 或 /内丹学 或 /现象学").addText((t)=>t.setValue(this.rootDir).onChange((v)=>{
                this.rootDir = normalizeNetdiskPath(v);
            }));
        new Setting(contentEl).setName("保存到本库的文件名").setDesc("会自动创建或覆盖更新该目录笔记").addText((t)=>t.setValue(this.outputPath).onChange((v)=>{
                this.outputPath = v.trim() || "01_百度网盘资料目录.md";
            }));
        new Setting(contentEl).setName("最多扫描层数").addText((t)=>t.setValue(String(this.maxDepth)).onChange((v)=>{
                const n = parseInt(v, 10);
                if (Number.isFinite(n) && n >= 1 && n <= 10) this.maxDepth = n;
            }));
        const progressEl = contentEl.createDiv({
            cls: "bnl-hint"
        });
        const row = contentEl.createDiv({
            cls: "bnl-btn-row"
        });
        const runBtn = row.createEl("button", {
            text: "开始生成目录笔记",
            cls: "mod-cta"
        });
        runBtn.addEventListener("click", async ()=>{
            runBtn.disabled = true;
            progressEl.setText("正在扫描网盘目录，请稍候...");
            try {
                await this.onRun(this.rootDir, this.outputPath, this.maxDepth, this.maxFiles, (dirs, files)=>{
                    progressEl.setText(`已扫描 ${dirs} 个文件夹，发现 ${files} 份资料...`);
                });
                this.close();
            } catch (e) {
                progressEl.setText(`导出失败：${e instanceof Error ? e.message : String(e)}`);
                runBtn.disabled = false;
            }
        });
    }
    onClose() {
        this.contentEl.empty();
    }
}
function createConvertProgressWidget(parentEl, onStartClick, onCloseModal) {
    const wrap = parentEl.createDiv({
        cls: "bnl-progress-wrap bnl-hidden"
    });
    const header = wrap.createDiv({
        cls: "bnl-progress-header"
    });
    const stageEl = header.createSpan({
        cls: "bnl-progress-stage",
        text: "准备中..."
    });
    const pctEl = header.createSpan({
        cls: "bnl-progress-pct",
        text: "0% · 0s"
    });
    const track = wrap.createDiv({
        cls: "bnl-progress-track"
    });
    const fill = track.createDiv({
        cls: "bnl-progress-fill"
    });
    const detailEl = wrap.createDiv({
        cls: "bnl-progress-detail"
    });
    const btnRow = parentEl.createDiv({
        cls: "bnl-btn-row"
    });
    const closeBtn = btnRow.createEl("button", {
        text: "关闭"
    });
    const pauseBtn = btnRow.createEl("button", {
        text: "暂停",
        cls: "bnl-hidden"
    });
    const cancelBtn = btnRow.createEl("button", {
        text: "取消转换",
        cls: "mod-warning bnl-hidden"
    });
    const startBtn = btnRow.createEl("button", {
        text: "开始转换",
        cls: "mod-cta"
    });
    let activeController = null;
    let unsubscribeState = null;
    let tickTimer = null;
    let startedAt = 0;
    let lastPercent = 0;
    const stopTimer = ()=>{
        if (tickTimer !== null) {
            window.clearInterval(tickTimer);
            tickTimer = null;
        }
    };
    const renderElapsed = ()=>{
        const secs = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
        pctEl.setText(`${Math.round(lastPercent)}% · ${secs}s`);
    };
    closeBtn.addEventListener("click", ()=>{
        activeController?.cancel();
        onCloseModal();
    });
    pauseBtn.addEventListener("click", ()=>{
        if (!activeController) return;
        if (activeController.isPaused()) {
            activeController.resume();
        } else {
            activeController.pause();
        }
    });
    cancelBtn.addEventListener("click", ()=>{
        if (!activeController) return;
        cancelBtn.disabled = true;
        pauseBtn.disabled = true;
        stageEl.setText("正在取消转换...");
        activeController.cancel();
    });
    startBtn.addEventListener("click", ()=>{
        onStartClick();
    });
    return {
        start (controller) {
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
            fill.setCssStyles({
                width: `${lastPercent}%`
            });
            stageEl.setText("准备开始转换...");
            detailEl.setText("");
            renderElapsed();
            stopTimer();
            tickTimer = window.setInterval(renderElapsed, 1000);
            unsubscribeState?.();
            unsubscribeState = controller.onStateChange((st)=>{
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
        update (info) {
            lastPercent = Math.max(0, Math.min(100, info.percent));
            fill.setCssStyles({
                width: `${lastPercent}%`
            });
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
        finish (msg, isError = false) {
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
                fill.setCssStyles({
                    width: `${lastPercent}%`
                });
                renderElapsed();
            }
        },
        dispose () {
            stopTimer();
            unsubscribeState?.();
            unsubscribeState = null;
            activeController?.cancel();
            activeController = null;
        }
    };
}
class PdfConvertModal extends Modal {
    fileName;
    isRemote;
    isCachedLocally;
    hasOcrConfigured;
    state;
    progressWidget = null;
    onSubmit;
    constructor(app, config, onSubmit){
        super(app);
        this.fileName = config.fileName;
        this.isRemote = config.isRemote;
        this.isCachedLocally = Boolean(config.isCachedLocally);
        this.hasOcrConfigured = config.hasOcrConfigured;
        this.state = {
            ...config.defaults
        };
        this.onSubmit = onSubmit;
    }
    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("bnl-modal");
        contentEl.createEl("h3", {
            text: "PDF 转 Markdown 笔记"
        });
        contentEl.createEl("p", {
            cls: "bnl-hint",
            text: `源文件：${this.fileName}（${this.isRemote ? this.isCachedLocally ? "已命中本地缓存，无需重新下载" : "来自百度网盘，先拉取再本地转换" : "来自当前 Obsidian 库，100% 离线转换"}）`
        });
        new Setting(contentEl).setName("转换页码范围").setDesc("留空默认转全本；几百页大部头建议分批转，例如 1-30 或 1-5, 12-20").addText((t)=>t.setPlaceholder("留空 = 全本（例：1-30）").setValue(this.state.pageRangeExpr).onChange((v)=>{
                this.state.pageRangeExpr = v.trim();
            }));
        new Setting(contentEl).setName("保存到文件夹").setDesc("例如 1_原典精读、3_我的研究 或 PDF转Markdown").addText((t)=>t.setValue(this.state.outputFolder).onChange((v)=>{
                this.state.outputFolder = v.trim() || "PDF转Markdown";
            }));
        new Setting(contentEl).setName("保留每页页码标注").setDesc("每页前加上「> 第 X 页」，方便学术与原典引用核对页码").addToggle((tg)=>tg.setValue(this.state.includePageMarkers).onChange((v)=>{
                this.state.includePageMarkers = v;
            }));
        new Setting(contentEl).setName("提取原书目录（PDF 书签）").setDesc("若 PDF 自带书签目录，自动整理在笔记最前面").addToggle((tg)=>tg.setValue(this.state.includeToc).onChange((v)=>{
                this.state.includeToc = v;
            }));
        if (this.isRemote) {
            new Setting(contentEl).setName("转换后不留本地临时 PDF").setDesc("分批转同一本大书时可暂时关闭以复用缓存，全转完后再点侧边栏「一键清理」").addToggle((tg)=>tg.setValue(this.state.deleteTempCache).onChange((v)=>{
                    this.state.deleteTempCache = v;
                }));
        }
        if (this.hasOcrConfigured) {
            new Setting(contentEl).setName("启用视觉 OCR 识别（扫描影印版专用）").setDesc("仅当 PDF 无文字层时开启；建议先设小页码范围如 1-5 试转").addToggle((tg)=>tg.setValue(this.state.useVisionOcr).onChange((v)=>{
                    this.state.useVisionOcr = v;
                }));
        } else {
            contentEl.createEl("p", {
                cls: "bnl-hint",
                text: "提示：文字版 PDF 将 100% 离线免费秒转；若遇到无文字层的纯扫描影印古籍，可在插件设置中选配视觉 OCR 接口。"
            });
        }
        this.progressWidget = createConvertProgressWidget(contentEl, ()=>{
            const controller = new ConvertTaskController();
            this.progressWidget?.start(controller);
            void (async ()=>{
                try {
                    await this.onSubmit(this.state, controller, (info)=>{
                        this.progressWidget?.update(info);
                    });
                    this.progressWidget?.finish("转换完成！");
                    this.close();
                } catch (err) {
                    if (err instanceof ConvertCancelledError) {
                        this.progressWidget?.finish("已取消转换", true);
                        new Notice("已取消 PDF 转换");
                    } else {
                        this.progressWidget?.finish(`转换失败：${err instanceof Error ? err.message : String(err)}`, true);
                    }
                }
            })();
        }, ()=>this.close());
    }
    onClose() {
        this.progressWidget?.dispose();
        this.progressWidget = null;
        this.contentEl.empty();
    }
}
class WordConvertModal extends Modal {
    fileName;
    isRemote;
    isCachedLocally;
    state;
    progressWidget = null;
    onSubmit;
    constructor(app, config, onSubmit){
        super(app);
        this.fileName = config.fileName;
        this.isRemote = config.isRemote;
        this.isCachedLocally = Boolean(config.isCachedLocally);
        this.state = {
            ...config.defaults
        };
        this.onSubmit = onSubmit;
    }
    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("bnl-modal");
        contentEl.createEl("h3", {
            text: "Word (.docx) 转 Markdown 笔记"
        });
        contentEl.createEl("p", {
            cls: "bnl-hint",
            text: `源文件：${this.fileName}（${this.isRemote ? this.isCachedLocally ? "已命中本地缓存，无需重新下载" : "来自百度网盘，按需读取后本地无损转换" : "来自当前 Obsidian 库，100% 离线转换"}）`
        });
        if (this.fileName.toLowerCase().endsWith(".doc")) {
            contentEl.createEl("p", {
                cls: "bnl-error",
                text: "⚠️ 该文件后缀为旧版 .doc（Word 97-2003）。如果它不是伪装的 .docx，转换会提示失败——请先在 Word 或 WPS 中「另存为 .docx」后再转换。"
            });
        }
        new Setting(contentEl).setName("保存到文件夹").setDesc("例如 1_原典精读、3_我的研究 或 Word转Markdown").addText((t)=>t.setValue(this.state.outputFolder).onChange((v)=>{
                this.state.outputFolder = v.trim() || "Word转Markdown";
            }));
        new Setting(contentEl).setName("保留学术脚注").setDesc("将 Word 里的脚注自动转为 Markdown 脚注（[^1]），保留在文末").addToggle((tg)=>tg.setValue(this.state.includeFootnotes).onChange((v)=>{
                this.state.includeFootnotes = v;
            }));
        if (this.isRemote) {
            new Setting(contentEl).setName("转换后不留本地临时 Word 文件").setDesc("推荐开启：只保留轻巧的 Markdown 笔记与网盘原件链接，不占硬盘和 iCloud").addToggle((tg)=>tg.setValue(this.state.deleteTempCache).onChange((v)=>{
                    this.state.deleteTempCache = v;
                }));
        }
        contentEl.createEl("p", {
            cls: "bnl-hint",
            text: "支持还原：多级标题（兼容微软 Word 与 WPS 中文标题）、加粗/斜体/删除线、超链接、有序/无序列表、Markdown 表格与脚注。"
        });
        this.progressWidget = createConvertProgressWidget(contentEl, ()=>{
            const controller = new ConvertTaskController();
            this.progressWidget?.start(controller);
            void (async ()=>{
                try {
                    await this.onSubmit(this.state, controller, (info)=>{
                        this.progressWidget?.update(info);
                    });
                    this.progressWidget?.finish("转换完成！");
                    this.close();
                } catch (err) {
                    if (err instanceof ConvertCancelledError) {
                        this.progressWidget?.finish("已取消转换", true);
                        new Notice("已取消 Word 转换");
                    } else {
                        this.progressWidget?.finish(`转换失败：${err instanceof Error ? err.message : String(err)}`, true);
                    }
                }
            })();
        }, ()=>this.close());
    }
    onClose() {
        this.progressWidget?.dispose();
        this.progressWidget = null;
        this.contentEl.empty();
    }
}
class ExcerptCardModal extends Modal {
    opts;
    bookTitle;
    excerptText = "";
    noteText = "";
    pageLabel;
    saveMode = "append";
    saveImage = false;
    userEditedExcerpt = false;
    closed = false;
    saving = false;
    statusEl = null;
    excerptTextarea = null;
    constructor(app, opts){
        super(app);
        this.opts = opts;
        this.bookTitle = opts.defaultBookTitle.trim() || opts.item.name.replace(/\.[^.]+$/, "").trim() || opts.item.name;
        this.pageLabel = (opts.defaultPageLabel || "").trim();
    }
    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("bnl-modal", "bnl-excerpt-modal");
        contentEl.createEl("h3", {
            text: "✂️ 截图识字 · 做摘录建索引卡"
        });
        const previewWrap = contentEl.createDiv({
            cls: "bnl-excerpt-preview-wrap"
        });
        const imgEl = previewWrap.createEl("img", {
            cls: "bnl-excerpt-preview-img"
        });
        imgEl.src = this.opts.imageDataUrl;
        imgEl.alt = "框选截图预览";
        const ocrBar = contentEl.createDiv({
            cls: "bnl-excerpt-ocr-bar"
        });
        this.statusEl = ocrBar.createDiv({
            cls: "bnl-excerpt-status"
        });
        const ocrBtns = ocrBar.createDiv({
            cls: "bnl-excerpt-ocr-btns"
        });
        const copyBtn = ocrBtns.createEl("button", {
            text: "📋 复制截图",
            cls: "bnl-mini-btn"
        });
        copyBtn.addEventListener("click", async ()=>{
            const ok = await copyDataUrlImageToClipboard(this.opts.imageDataUrl);
            new Notice(ok ? "已复制框选截图到剪贴板" : "当前环境不支持自动写入图片到剪贴板");
        });
        if (this.opts.hasOcrConfigured && this.opts.onRecognize) {
            const retryBtn = ocrBtns.createEl("button", {
                text: "🔄 重新识别",
                cls: "bnl-mini-btn"
            });
            retryBtn.addEventListener("click", ()=>{
                void this.runVisionOcr(true);
            });
        } else {
            const cfgBtn = ocrBtns.createEl("button", {
                text: "⚙️ 配置自动识字",
                cls: "bnl-mini-btn"
            });
            cfgBtn.addEventListener("click", ()=>{
                this.close();
                this.opts.onOpenOcrSettings();
            });
        }
        new Setting(contentEl).setName("归属书名 / 索引卡名").setDesc("摘录将写入此书对应的索引卡（如果你在网盘里切换看了别的书，可直接改名）").addText((t)=>t.setPlaceholder("例如：滴天髓阐微").setValue(this.bookTitle).onChange((v)=>{
                this.bookTitle = v.trim();
            }));
        const textSection = contentEl.createDiv({
            cls: "bnl-field-block"
        });
        textSection.createEl("label", {
            text: "摘录原文（可直接修改错字或粘贴识字结果）",
            cls: "bnl-field-label"
        });
        this.excerptTextarea = textSection.createEl("textarea", {
            cls: "bnl-textarea bnl-excerpt-textarea"
        });
        this.excerptTextarea.rows = 5;
        this.excerptTextarea.placeholder = this.opts.hasOcrConfigured ? "正在自动识别框选文字，完成后会自动填入这里..." : "可直接粘贴系统/微信识字结果，或手动记录关键句...";
        this.excerptTextarea.addEventListener("input", ()=>{
            this.userEditedExcerpt = true;
            this.excerptText = this.excerptTextarea?.value || "";
        });
        new Setting(contentEl).setName("页码 / 位置（选填）").setDesc("例如 P.42 或 卷二 第18页，方便日后翻原书核对").addText((t)=>t.setPlaceholder("例如 P.42").setValue(this.pageLabel).onChange((v)=>{
                this.pageLabel = v.trim();
            }));
        const noteSection = contentEl.createDiv({
            cls: "bnl-field-block"
        });
        noteSection.createEl("label", {
            text: "我的批注 / 感悟（选填）",
            cls: "bnl-field-label"
        });
        const noteArea = noteSection.createEl("textarea", {
            cls: "bnl-textarea bnl-note-textarea"
        });
        noteArea.rows = 2;
        noteArea.placeholder = "顺手记一句你的理解、点评或关联思考...";
        noteArea.addEventListener("input", ()=>{
            this.noteText = noteArea.value;
        });
        new Setting(contentEl).setName("保存方式").addDropdown((dd)=>{
            dd.addOption("append", "追加到本书索引卡（无则自动新建）");
            dd.addOption("standalone", "新建独立摘录卡（双向关联本书索引卡）");
            dd.setValue(this.saveMode);
            dd.onChange((v)=>{
                this.saveMode = v === "standalone" ? "standalone" : "append";
            });
        });
        new Setting(contentEl).setName("同时保存这张截图到笔记中").setDesc("默认关闭（只存纯文字，最省 iCloud 空间）；遇到命盘图、古籍插图或重要图表时再开启").addToggle((tg)=>tg.setValue(this.saveImage).onChange((v)=>{
                this.saveImage = v;
            }));
        const btnRow = contentEl.createDiv({
            cls: "bnl-btn-row"
        });
        const cancelBtn = btnRow.createEl("button", {
            text: "取消"
        });
        cancelBtn.addEventListener("click", ()=>this.close());
        const saveOpenBtn = btnRow.createEl("button", {
            text: "保存并打开卡片"
        });
        saveOpenBtn.addEventListener("click", ()=>{
            void this.handleSave(true, saveOpenBtn, saveKeepBtn);
        });
        const saveKeepBtn = btnRow.createEl("button", {
            text: "保存并继续阅读",
            cls: "mod-cta"
        });
        saveKeepBtn.addEventListener("click", ()=>{
            void this.handleSave(false, saveOpenBtn, saveKeepBtn);
        });
        if (this.opts.hasOcrConfigured && this.opts.onRecognize) {
            void this.runVisionOcr(false);
        } else {
            void this.runClipboardFallback();
        }
    }
    async runVisionOcr(forceOverwrite) {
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
                this.setStatus(copied ? "⚠️ 本次未识别出文字（已自动复制截图到剪贴板），可手动补充或勾选保存截图" : "⚠️ 本次未识别出文字，可手动补充或勾选保存截图", true);
            }
        } catch (err) {
            if (this.closed) return;
            const msg = err instanceof Error ? err.message : String(err);
            const copied = await copyDataUrlImageToClipboard(this.opts.imageDataUrl);
            this.setStatus(`⚠️ 自动识字失败（${msg}）。${copied ? "已自动将截图复制到剪贴板，可用系统/微信识字后粘贴。" : "可点右侧「复制截图」备用。"}`, true);
        }
    }
    async runClipboardFallback() {
        const copied = await copyDataUrlImageToClipboard(this.opts.imageDataUrl);
        if (this.closed) return;
        if (copied) {
            this.setStatus("📋 截图已自动复制到剪贴板（尚未配置视觉 AI 接口）。可用系统/微信识字后粘贴到下方，或勾选「同时保存截图」存入索引卡。", false);
        } else {
            this.setStatus("ℹ️ 尚未配置视觉 AI 接口：可点右侧「复制截图」后用系统/微信识字粘贴，或点「配置自动识字」开启全自动识别。", false);
        }
    }
    setStatus(text, isError) {
        if (!this.statusEl) return;
        this.statusEl.setText(text);
        if (isError) this.statusEl.addClass("bnl-error");
        else this.statusEl.removeClass("bnl-error");
    }
    async handleSave(openCardAfterSave, btn1, btn2) {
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
                bookTitle: this.bookTitle.trim() || this.opts.item.name.replace(/\.[^.]+$/, "").trim() || this.opts.item.name,
                excerptText: excerpt,
                noteText: note,
                pageLabel: this.pageLabel.trim(),
                mode: this.saveMode,
                saveImage: this.saveImage,
                imageDataUrl: this.opts.imageDataUrl,
                openCardAfterSave
            });
            this.close();
        } catch (err) {
            new Notice(`保存摘录失败：${err instanceof Error ? err.message : String(err)}`);
            this.saving = false;
            btn1.disabled = false;
            btn2.disabled = false;
        }
    }
    onClose() {
        this.closed = true;
        this.contentEl.empty();
    }
}

exports.DeviceAuthModal = DeviceAuthModal;
exports.LargeFileConfirmModal = LargeFileConfirmModal;
exports.PairingExportModal = PairingExportModal;
exports.PairingImportModal = PairingImportModal;
exports.ExportIndexModal = ExportIndexModal;
exports.PdfConvertModal = PdfConvertModal;
exports.WordConvertModal = WordConvertModal;
exports.ExcerptCardModal = ExcerptCardModal;

};

__factories["preview-view"] = function(exports, require, module) {
const { ItemView, Notice, Platform, ViewStateResult, WorkspaceLeaf } = require("obsidian");
const { buildBaiduWebUrl } = require("./card-generator");
const { BaiduFileItem, getBaseName, normalizeNetdiskPath } = require("./types");
const VIEW_TYPE_BAIDU_PREVIEW = "baidu-netdisk-online-preview";
const MIN_CROP_SIZE_PX = 12;
function buildCleanChromeUserAgent(platform) {
    if (platform.isWin) {
        return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    }
    if (platform.isMacOS) {
        return "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    }
    return "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
}
function setCropBoxGeometry(box, left, top, width, height) {
    box.setCssStyles({
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`
    });
}
function normalizeCropRect(startX, startY, endX, endY, maxWidth, maxHeight) {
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
    return {
        x,
        y,
        width,
        height
    };
}
function inferBookTitleFromPreview(item, webviewTitle) {
    const rawTitle = (webviewTitle || "").trim();
    if (rawTitle) {
        const stripped = rawTitle.replace(/\s*[-–—|_]\s*百度网盘.*$/i, "").replace(/^百度网盘\s*[-–—|_]\s*/i, "").trim();
        if (stripped && /\.(pdf|docx?|pptx?|txt|epub|md)$/i.test(stripped)) {
            return stripped.replace(/\.[^.]+$/, "").trim() || stripped;
        }
    }
    if (item?.name) {
        return item.name.replace(/\.[^.]+$/, "").trim() || item.name;
    }
    return "未命名资料";
}
function buildWebviewHelperScript(targetFileName) {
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
async function cropDataUrlWithCanvas(fullDataUrl, rect, viewportWidth, viewportHeight) {
    return new Promise((resolve, reject)=>{
        const img = new Image();
        img.onload = ()=>{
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
        img.onerror = ()=>reject(new Error("截屏图片解码失败"));
        img.src = fullDataUrl;
    });
}
async function optimizeOversizedImageDataUrl(dataUrl) {
    if (dataUrl.length <= 2_900_000) return dataUrl;
    return new Promise((resolve)=>{
        const img = new Image();
        img.onload = ()=>{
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
            } catch  {
                resolve(dataUrl);
            }
        };
        img.onerror = ()=>resolve(dataUrl);
        img.src = dataUrl;
    });
}
class BaiduOnlinePreviewView extends ItemView {
    plugin;
    item = null;
    currentUrl = "https://pan.baidu.com/disk/main";
    latestWebviewTitle = "";
    cropActive = false;
    dragging = false;
    dragStartX = 0;
    dragStartY = 0;
    lastPageLabel = "";
    tipDismissed = false;
    titleBadgeEl = null;
    cropBtnEl = null;
    tipEl = null;
    stageEl = null;
    webviewEl = null;
    overlayEl = null;
    cropBoxEl = null;
    cropDimEl = null;
    keydownHandler = null;
    constructor(leaf, plugin){
        super(leaf);
        this.plugin = plugin;
    }
    getViewType() {
        return VIEW_TYPE_BAIDU_PREVIEW;
    }
    getDisplayText() {
        return this.item ? `在线预览：${this.item.name}` : "百度网盘在线预览";
    }
    getIcon() {
        return "eye";
    }
    getCurrentItem() {
        return this.item;
    }
    getState() {
        return {
            item: this.item,
            currentUrl: this.currentUrl
        };
    }
    async setState(state, result) {
        await super.setState(state, result);
        if (state && typeof state === "object" && state.item && typeof state.item === "object") {
            const raw = state.item;
            if (raw.path || raw.name) {
                this.item = {
                    fsId: String(raw.fsId || ""),
                    path: normalizeNetdiskPath(String(raw.path || "/")),
                    name: String(raw.name || getBaseName(String(raw.path || "/"))),
                    isDir: Boolean(raw.isDir),
                    size: Number(raw.size || 0),
                    mtime: Number(raw.mtime || 0),
                    category: Number(raw.category ?? 6)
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
    async openFile(item) {
        this.item = item;
        this.lastPageLabel = "";
        this.latestWebviewTitle = "";
        this.currentUrl = buildBaiduWebUrl(item.path, item.isDir);
        this.exitCropMode();
        this.updateTitleBadge();
        this.navigateWebview(this.currentUrl);
    }
    async onOpen() {
        const container = this.containerEl.children[1];
        container.empty();
        container.addClass("bnl-preview-view");
        const toolbar = container.createDiv({
            cls: "bnl-preview-toolbar"
        });
        const leftGroup = toolbar.createDiv({
            cls: "bnl-preview-toolbar-group"
        });
        const backBtn = leftGroup.createEl("button", {
            text: "←",
            cls: "bnl-mini-btn",
            title: "后退"
        });
        backBtn.addEventListener("click", ()=>{
            if (this.webviewEl?.canGoBack?.()) this.webviewEl.goBack?.();
        });
        const fwdBtn = leftGroup.createEl("button", {
            text: "→",
            cls: "bnl-mini-btn",
            title: "前进"
        });
        fwdBtn.addEventListener("click", ()=>{
            if (this.webviewEl?.canGoForward?.()) this.webviewEl.goForward?.();
        });
        const reloadBtn = leftGroup.createEl("button", {
            text: "↻",
            cls: "bnl-mini-btn",
            title: "刷新当前页"
        });
        reloadBtn.addEventListener("click", ()=>{
            this.webviewEl?.reload?.();
        });
        const locateBtn = leftGroup.createEl("button", {
            text: "📁 所在目录",
            cls: "bnl-mini-btn",
            title: "回到当前文件所在的百度网盘目录"
        });
        locateBtn.addEventListener("click", ()=>{
            if (this.item) {
                this.navigateWebview(buildBaiduWebUrl(this.item.path, this.item.isDir));
            }
        });
        this.titleBadgeEl = leftGroup.createSpan({
            cls: "bnl-preview-title-badge"
        });
        this.updateTitleBadge();
        const rightGroup = toolbar.createDiv({
            cls: "bnl-preview-toolbar-group"
        });
        if (Platform.isDesktopApp) {
            this.cropBtnEl = rightGroup.createEl("button", {
                text: "✂️ 框选截图识字",
                cls: "bnl-mini-btn mod-cta",
                title: "直接在当前预览画面拖框截图 → 自动识字 → 一键写入索引卡"
            });
            this.cropBtnEl.addEventListener("click", ()=>{
                if (this.cropActive) this.exitCropMode();
                else this.startCropMode();
            });
        }
        const cardBtn = rightGroup.createEl("button", {
            text: "📝 本书索引卡",
            cls: "bnl-mini-btn",
            title: "在分屏中打开或新建本书索引卡，边读边看摘录"
        });
        cardBtn.addEventListener("click", ()=>{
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
            title: "备用方式：把文件缓存到本地用 Obsidian 内置阅读器打开"
        });
        dlBtn.addEventListener("click", ()=>{
            if (!this.item || this.item.isDir) {
                new Notice("请先从右侧边栏点选具体的 PDF/文档文件，再选择下载到本地");
                return;
            }
            void this.plugin.openNetdiskFile(this.item);
        });
        const extBtn = rightGroup.createEl("button", {
            text: "🌐 浏览器打开",
            cls: "bnl-mini-btn",
            title: "在系统默认浏览器中打开当前页面"
        });
        extBtn.addEventListener("click", ()=>{
            const target = this.webviewEl?.getURL?.() || this.currentUrl;
            window.open(target, "_blank");
        });
        if (!this.tipDismissed && Platform.isDesktopApp) {
            this.tipEl = container.createDiv({
                cls: "bnl-preview-tip"
            });
            this.tipEl.createSpan({
                text: "☁️ 零下载在线预览：首次使用请在下方登录百度网盘（登录一次长期记住）；点开文件即可直接预览，随时点右上角「✂️ 框选截图识字」摘录进索引卡。"
            });
            const dismissBtn = this.tipEl.createEl("button", {
                text: "知道了",
                cls: "bnl-mini-btn"
            });
            dismissBtn.addEventListener("click", ()=>{
                this.tipDismissed = true;
                this.tipEl?.remove();
                this.tipEl = null;
            });
        }
        this.stageEl = container.createDiv({
            cls: "bnl-preview-stage"
        });
        if (Platform.isDesktopApp) {
            this.mountDesktopWebview();
            this.mountCropOverlay();
        } else {
            this.renderMobileFallback();
        }
        this.keydownHandler = (ev)=>{
            if (ev.key === "Escape" && this.cropActive) {
                ev.preventDefault();
                this.exitCropMode();
            }
        };
        window.addEventListener("keydown", this.keydownHandler);
    }
    async onClose() {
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
    updateTitleBadge() {
        if (!this.titleBadgeEl) return;
        if (this.item) {
            this.titleBadgeEl.setText(`${this.item.name} · 0 下载`);
            this.titleBadgeEl.title = this.item.path;
        } else {
            this.titleBadgeEl.setText("百度网盘在线预览 · 0 下载");
        }
    }
    mountDesktopWebview() {
        if (!this.stageEl) return;
        const wv = document.createElement("webview");
        wv.className = "bnl-webview";
        wv.setAttribute("partition", "persist:bnl-baidu-web");
        wv.setAttribute("allowpopups", "");
        wv.setAttribute("useragent", buildCleanChromeUserAgent(Platform));
        wv.src = this.currentUrl;
        const injectHelper = ()=>{
            try {
                const targetName = this.item?.name || "";
                void wv.executeJavaScript?.(buildWebviewHelperScript(targetName));
            } catch  {}
        };
        wv.addEventListener("dom-ready", ()=>{
            injectHelper();
        });
        wv.addEventListener("did-finish-load", ()=>{
            injectHelper();
        });
        wv.addEventListener("did-navigate", (ev)=>{
            const url = ev.url;
            if (url) this.currentUrl = url;
        });
        wv.addEventListener("did-navigate-in-page", (ev)=>{
            const url = ev.url;
            if (url) this.currentUrl = url;
            injectHelper();
        });
        wv.addEventListener("page-title-updated", (ev)=>{
            const title = ev.title;
            if (typeof title === "string" && title.trim()) {
                this.latestWebviewTitle = title.trim();
            }
        });
        this.stageEl.appendChild(wv);
        this.webviewEl = wv;
    }
    navigateWebview(url) {
        this.currentUrl = url;
        if (this.webviewEl) {
            this.webviewEl.src = url;
        }
    }
    renderMobileFallback() {
        if (!this.stageEl) return;
        this.stageEl.empty();
        const box = this.stageEl.createDiv({
            cls: "bnl-empty-state"
        });
        box.createEl("div", {
            cls: "bnl-empty-title",
            text: "手机端请用外部浏览器或百度网盘 App 在线预览"
        });
        box.createEl("p", {
            cls: "bnl-hint",
            text: "手机版 Obsidian 受系统限制无法内嵌网页预览；你可以直接零下载跳转到百度网盘打开，或者按需缓存到本机查看。"
        });
        const row = box.createDiv({
            cls: "bnl-btn-row"
        });
        const webBtn = row.createEl("button", {
            text: "🌐 跳转百度网盘预览（0 下载）",
            cls: "mod-cta"
        });
        webBtn.addEventListener("click", ()=>{
            window.open(this.currentUrl, "_blank");
        });
        if (this.item) {
            const dlBtn = row.createEl("button", {
                text: "⬇️ 下载到本机查看"
            });
            dlBtn.addEventListener("click", ()=>{
                if (this.item) void this.plugin.openNetdiskFile(this.item);
            });
        }
    }
    mountCropOverlay() {
        if (!this.stageEl) return;
        const overlay = this.stageEl.createDiv({
            cls: "bnl-crop-overlay bnl-hidden"
        });
        overlay.createDiv({
            cls: "bnl-crop-banner",
            text: "✂️ 按住鼠标左键拖框选择要摘录的文字或图表 · 按 Esc 取消"
        });
        const box = overlay.createDiv({
            cls: "bnl-crop-box bnl-hidden"
        });
        const dim = box.createSpan({
            cls: "bnl-crop-dim"
        });
        overlay.addEventListener("pointerdown", (ev)=>{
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
            } catch  {}
        });
        overlay.addEventListener("pointermove", (ev)=>{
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
        overlay.addEventListener("pointerup", (ev)=>{
            if (!this.dragging) return;
            ev.preventDefault();
            this.dragging = false;
            try {
                overlay.releasePointerCapture(ev.pointerId);
            } catch  {}
            const bounds = overlay.getBoundingClientRect();
            const endX = ev.clientX - bounds.left;
            const endY = ev.clientY - bounds.top;
            const rect = normalizeCropRect(this.dragStartX, this.dragStartY, endX, endY, bounds.width, bounds.height);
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
    startCropMode() {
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
    exitCropMode() {
        this.cropActive = false;
        this.dragging = false;
        this.overlayEl?.addClass("bnl-hidden");
        this.cropBoxEl?.addClass("bnl-hidden");
        this.cropDimEl?.setText("");
        if (this.cropBtnEl) {
            this.cropBtnEl.setText("✂️ 框选截图识字");
        }
    }
    async captureRegionDataUrl(rect, viewportWidth, viewportHeight) {
        if (!this.webviewEl || typeof this.webviewEl.capturePage !== "function") {
            throw new Error("当前 Obsidian 版本不支持内嵌预览区截屏");
        }
        let dataUrl = "";
        try {
            const nativeImg = await this.webviewEl.capturePage(rect);
            if (nativeImg && (!nativeImg.isEmpty || !nativeImg.isEmpty()) && nativeImg.toDataURL) {
                dataUrl = nativeImg.toDataURL();
            }
        } catch  {}
        if (!dataUrl || dataUrl === "data:image/png;base64,") {
            const fullImg = await this.webviewEl.capturePage();
            if (!fullImg || fullImg.isEmpty && fullImg.isEmpty() || !fullImg.toDataURL) {
                throw new Error("未能截取到预览画面，请确认文档已加载完成");
            }
            dataUrl = await cropDataUrlWithCanvas(fullImg.toDataURL(), rect, viewportWidth, viewportHeight);
        }
        return optimizeOversizedImageDataUrl(dataUrl);
    }
    async handleCapturedRect(rect, viewportWidth, viewportHeight) {
        try {
            const imageDataUrl = await this.captureRegionDataUrl(rect, viewportWidth, viewportHeight);
            const fallbackItem = this.item || {
                fsId: "",
                path: "/",
                name: this.latestWebviewTitle || "百度网盘文档",
                isDir: false,
                size: 0,
                mtime: 0,
                category: 6
            };
            const inferredBook = inferBookTitleFromPreview(this.item, this.webviewEl?.getTitle?.() || this.latestWebviewTitle);
            this.plugin.openExcerptCardModal({
                item: fallbackItem,
                imageDataUrl,
                defaultBookTitle: inferredBook,
                defaultPageLabel: this.lastPageLabel,
                onRememberPageLabel: (label)=>{
                    this.lastPageLabel = label;
                }
            });
        } catch (err) {
            new Notice(`截屏失败：${err instanceof Error ? err.message : String(err)}`);
        }
    }
}

exports.BaiduOnlinePreviewView = BaiduOnlinePreviewView;
exports.buildCleanChromeUserAgent = buildCleanChromeUserAgent;
exports.normalizeCropRect = normalizeCropRect;
exports.inferBookTitleFromPreview = inferBookTitleFromPreview;
exports.buildWebviewHelperScript = buildWebviewHelperScript;
exports.VIEW_TYPE_BAIDU_PREVIEW = VIEW_TYPE_BAIDU_PREVIEW;

};

__factories["sidebar-view"] = function(exports, require, module) {
const { ItemView, Notice, WorkspaceLeaf } = require("obsidian");
const { BaiduFileItem, formatBytes, formatDate, getParentDir, normalizeNetdiskPath } = require("./types");
const VIEW_TYPE_BAIDU_LIBRARY = "baidu-netdisk-library-view";
function pickFileIcon(item) {
    if (item.isDir) return "📁";
    const lower = item.name.toLowerCase();
    if (lower.endsWith(".pdf")) return "📕";
    if (lower.endsWith(".md") || lower.endsWith(".txt")) return "📝";
    if (lower.endsWith(".epub") || lower.endsWith(".mobi") || lower.endsWith(".azw3")) return "📚";
    if (lower.endsWith(".doc") || lower.endsWith(".docx") || lower.endsWith(".rtf")) return "📘";
    if (lower.endsWith(".xls") || lower.endsWith(".xlsx") || lower.endsWith(".csv")) return "📊";
    if (item.category === 3) return "🖼️";
    if (item.category === 2) return "🎵";
    if (item.category === 1) return "🎬";
    return "📄";
}
class BaiduLibrarySidebarView extends ItemView {
    plugin;
    currentDir;
    items = [];
    searchQuery = "";
    searchGlobal = true;
    isSearchMode = false;
    loading = false;
    errorMessage = "";
    statusBannerEl;
    breadcrumbEl;
    listEl;
    footerEl;
    searchInputEl;
    constructor(leaf, plugin){
        super(leaf);
        this.plugin = plugin;
        this.currentDir = normalizeNetdiskPath(plugin.settings.defaultRootDir || "/");
    }
    getViewType() {
        return VIEW_TYPE_BAIDU_LIBRARY;
    }
    getDisplayText() {
        return "百度网盘资料库";
    }
    getIcon() {
        return "cloud";
    }
    getCurrentDir() {
        return this.currentDir;
    }
    async onOpen() {
        const container = this.containerEl.children[1];
        container.empty();
        container.addClass("bnl-sidebar");
        const header = container.createDiv({
            cls: "bnl-header"
        });
        this.statusBannerEl = header.createDiv({
            cls: "bnl-account-badge"
        });
        const topActions = header.createDiv({
            cls: "bnl-header-actions"
        });
        const exportBtn = topActions.createEl("button", {
            text: "导出目录",
            cls: "bnl-mini-btn"
        });
        exportBtn.title = "导出当前网盘目录为轻量 Markdown 索引，给 AI 省 Token";
        exportBtn.addEventListener("click", ()=>{
            this.plugin.openExportIndexModal(this.currentDir);
        });
        const refreshBtn = topActions.createEl("button", {
            text: "刷新",
            cls: "bnl-mini-btn"
        });
        refreshBtn.addEventListener("click", ()=>{
            if (this.isSearchMode && this.searchQuery) {
                void this.runSearch();
            } else {
                void this.loadDirectory(this.currentDir);
            }
        });
        const searchRow = container.createDiv({
            cls: "bnl-search-row"
        });
        this.searchInputEl = searchRow.createEl("input", {
            type: "search",
            placeholder: "搜索网盘资料（如：胡塞尔、悟真篇）",
            cls: "bnl-search-input"
        });
        this.searchInputEl.addEventListener("keydown", (e)=>{
            if (e.key === "Enter") {
                this.searchQuery = this.searchInputEl.value.trim();
                if (this.searchQuery) void this.runSearch();
                else void this.clearSearch();
            }
        });
        const scopeBtn = searchRow.createEl("button", {
            text: "全盘",
            cls: "bnl-mini-btn"
        });
        scopeBtn.title = "切换搜索范围：整个网盘 / 当前目录";
        scopeBtn.addEventListener("click", ()=>{
            this.searchGlobal = !this.searchGlobal;
            scopeBtn.setText(this.searchGlobal ? "全盘" : "本目录");
        });
        const searchBtn = searchRow.createEl("button", {
            text: "搜索",
            cls: "bnl-mini-btn mod-cta"
        });
        searchBtn.addEventListener("click", ()=>{
            this.searchQuery = this.searchInputEl.value.trim();
            if (this.searchQuery) void this.runSearch();
            else void this.clearSearch();
        });
        this.breadcrumbEl = container.createDiv({
            cls: "bnl-breadcrumbs"
        });
        this.listEl = container.createDiv({
            cls: "bnl-list"
        });
        this.footerEl = container.createDiv({
            cls: "bnl-footer"
        });
        this.refreshHeaderAndFooter();
        if (this.plugin.client.isConnected()) {
            await this.loadDirectory(this.currentDir);
        } else {
            this.renderDisconnectedState();
        }
    }
    async onClose() {
        this.containerEl.empty();
    }
    refreshHeaderAndFooter() {
        if (!this.statusBannerEl || !this.footerEl) return;
        this.statusBannerEl.empty();
        if (this.plugin.client.isConnected()) {
            const name = this.plugin.settings.userName || "百度网盘已连接";
            this.statusBannerEl.createSpan({
                cls: "bnl-dot bnl-dot-ok"
            });
            this.statusBannerEl.createSpan({
                text: name
            });
        } else {
            this.statusBannerEl.createSpan({
                cls: "bnl-dot bnl-dot-off"
            });
            const link = this.statusBannerEl.createEl("a", {
                text: "未连接 · 点此设置",
                href: "#"
            });
            link.addEventListener("click", (e)=>{
                e.preventDefault();
                this.plugin.openSettings();
            });
        }
        this.footerEl.empty();
        const stats = this.plugin.cacheManager.getCacheStats();
        this.footerEl.createSpan({
            text: `本地缓存：${stats.fileCount} 份 (${formatBytes(stats.totalBytes)})`
        });
        if (stats.fileCount > 0) {
            const clearLink = this.footerEl.createEl("a", {
                text: "一键清理",
                href: "#",
                cls: "bnl-clear-cache-link"
            });
            clearLink.addEventListener("click", async (e)=>{
                e.preventDefault();
                await this.plugin.clearCacheWithNotice();
                this.refreshHeaderAndFooter();
                this.renderItems();
            });
        }
    }
    async loadDirectory(dir) {
        this.currentDir = normalizeNetdiskPath(dir);
        this.isSearchMode = false;
        this.errorMessage = "";
        this.loading = true;
        this.renderBreadcrumbs();
        this.renderItems();
        try {
            this.items = await this.plugin.client.listDirectoryAll(this.currentDir, 500);
        } catch (err) {
            this.items = [];
            this.errorMessage = err instanceof Error ? err.message : String(err);
        } finally{
            this.loading = false;
            this.refreshHeaderAndFooter();
            this.renderBreadcrumbs();
            this.renderItems();
        }
    }
    async runSearch() {
        const kw = this.searchQuery.trim();
        if (!kw) {
            await this.clearSearch();
            return;
        }
        this.isSearchMode = true;
        this.errorMessage = "";
        this.loading = true;
        this.renderBreadcrumbs();
        this.renderItems();
        try {
            const scopeDir = this.searchGlobal ? "/" : this.currentDir;
            this.items = await this.plugin.client.searchFiles(kw, scopeDir, 1, 60);
        } catch (err) {
            this.items = [];
            this.errorMessage = err instanceof Error ? err.message : String(err);
        } finally{
            this.loading = false;
            this.renderBreadcrumbs();
            this.renderItems();
        }
    }
    async clearSearch() {
        this.searchQuery = "";
        if (this.searchInputEl) this.searchInputEl.value = "";
        this.isSearchMode = false;
        await this.loadDirectory(this.currentDir);
    }
    renderDisconnectedState() {
        this.breadcrumbEl.empty();
        this.listEl.empty();
        const box = this.listEl.createDiv({
            cls: "bnl-empty-state"
        });
        box.createEl("div", {
            cls: "bnl-empty-title",
            text: "还没有连接你的百度网盘"
        });
        box.createEl("p", {
            cls: "bnl-hint",
            text: "只需在设置里填入个人应用的 AppKey / SecretKey 并扫码授权（手机端可用电脑配对码一键导入）。原文件全部留在网盘，不占本地硬盘。"
        });
        const btn = box.createEl("button", {
            text: "前往插件设置",
            cls: "mod-cta"
        });
        btn.addEventListener("click", ()=>this.plugin.openSettings());
    }
    renderBreadcrumbs() {
        this.breadcrumbEl.empty();
        if (this.isSearchMode) {
            this.breadcrumbEl.createSpan({
                text: `搜索「${this.searchQuery}」（${this.searchGlobal ? "全盘" : this.currentDir}）`
            });
            const backBtn = this.breadcrumbEl.createEl("a", {
                text: "返回目录",
                href: "#",
                cls: "bnl-crumb-back"
            });
            backBtn.addEventListener("click", (e)=>{
                e.preventDefault();
                void this.clearSearch();
            });
            return;
        }
        const rootCrumb = this.breadcrumbEl.createEl("a", {
            text: "网盘根目录",
            href: "#",
            cls: "bnl-crumb"
        });
        rootCrumb.addEventListener("click", (e)=>{
            e.preventDefault();
            void this.loadDirectory("/");
        });
        if (this.currentDir !== "/") {
            const parts = this.currentDir.split("/").filter(Boolean);
            let acc = "";
            for (const p of parts){
                acc += `/${p}`;
                const target = acc;
                this.breadcrumbEl.createSpan({
                    text: " / ",
                    cls: "bnl-crumb-sep"
                });
                const link = this.breadcrumbEl.createEl("a", {
                    text: p,
                    href: "#",
                    cls: "bnl-crumb"
                });
                link.addEventListener("click", (e)=>{
                    e.preventDefault();
                    void this.loadDirectory(target);
                });
            }
        }
    }
    renderItems() {
        this.listEl.empty();
        if (!this.plugin.client.isConnected()) {
            this.renderDisconnectedState();
            return;
        }
        if (this.loading) {
            this.listEl.createDiv({
                cls: "bnl-empty-state",
                text: "正在读取百度网盘..."
            });
            return;
        }
        if (this.errorMessage) {
            const errBox = this.listEl.createDiv({
                cls: "bnl-empty-state bnl-error"
            });
            errBox.createDiv({
                text: this.errorMessage
            });
            const retryBtn = errBox.createEl("button", {
                text: "重试"
            });
            retryBtn.addEventListener("click", ()=>{
                if (this.isSearchMode) void this.runSearch();
                else void this.loadDirectory(this.currentDir);
            });
            return;
        }
        if (!this.isSearchMode && this.currentDir !== "/") {
            const upRow = this.listEl.createDiv({
                cls: "bnl-item bnl-item-dir"
            });
            upRow.createSpan({
                cls: "bnl-item-icon",
                text: "↩️"
            });
            upRow.createSpan({
                cls: "bnl-item-name",
                text: "返回上一级"
            });
            upRow.addEventListener("click", ()=>{
                void this.loadDirectory(getParentDir(this.currentDir));
            });
        }
        if (this.items.length === 0) {
            this.listEl.createDiv({
                cls: "bnl-empty-state",
                text: this.isSearchMode ? "没有搜到匹配的资料" : "当前文件夹为空"
            });
            return;
        }
        for (const item of this.items){
            if (item.isDir) {
                const row = this.listEl.createDiv({
                    cls: "bnl-item bnl-item-dir"
                });
                row.createSpan({
                    cls: "bnl-item-icon",
                    text: pickFileIcon(item)
                });
                const info = row.createDiv({
                    cls: "bnl-item-main"
                });
                info.createDiv({
                    cls: "bnl-item-name",
                    text: item.name
                });
                if (this.isSearchMode) {
                    info.createDiv({
                        cls: "bnl-item-meta",
                        text: item.path
                    });
                }
                row.addEventListener("click", ()=>{
                    void this.loadDirectory(item.path);
                });
            } else {
                const cached = Boolean(this.plugin.cacheManager.findCachedFile(item));
                const row = this.listEl.createDiv({
                    cls: "bnl-item bnl-item-file"
                });
                const topLine = row.createDiv({
                    cls: "bnl-file-top"
                });
                topLine.createSpan({
                    cls: "bnl-item-icon",
                    text: pickFileIcon(item)
                });
                const info = topLine.createDiv({
                    cls: "bnl-item-main"
                });
                info.createDiv({
                    cls: "bnl-item-name",
                    text: item.name,
                    title: item.path
                });
                const metaParts = [
                    formatBytes(item.size)
                ];
                const dStr = formatDate(item.mtime);
                if (dStr) metaParts.push(dStr);
                if (cached) metaParts.push("已缓存");
                if (this.isSearchMode) metaParts.push(getParentDir(item.path));
                info.createDiv({
                    cls: "bnl-item-meta",
                    text: metaParts.join(" · ")
                });
                const actions = row.createDiv({
                    cls: "bnl-file-actions"
                });
                const onlineBtn = actions.createEl("button", {
                    text: "在线预览",
                    cls: "bnl-action-btn bnl-action-preview"
                });
                onlineBtn.title = "直接调用百度网盘在线预览（0 下载，电脑端支持框选截图识字做摘录）";
                onlineBtn.addEventListener("click", async ()=>{
                    await this.plugin.openOnlinePreview(item);
                });
                const localBtn = actions.createEl("button", {
                    text: cached ? "打开缓存" : "下载本地",
                    cls: "bnl-action-btn"
                });
                localBtn.title = cached ? "打开已缓存在本地的副本" : "备用方式：下载到本地缓存并用 Obsidian 内置阅读器打开";
                localBtn.addEventListener("click", async ()=>{
                    await this.plugin.openNetdiskFile(item);
                    this.refreshHeaderAndFooter();
                    this.renderItems();
                });
                const cardBtn = actions.createEl("button", {
                    text: "建资料卡",
                    cls: "bnl-action-btn"
                });
                cardBtn.addEventListener("click", async ()=>{
                    await this.plugin.createKnowledgeCard(item);
                });
                const linkBtn = actions.createEl("button", {
                    text: "复制云链",
                    cls: "bnl-action-btn"
                });
                linkBtn.addEventListener("click", async ()=>{
                    await this.plugin.copyCloudLink(item);
                    new Notice("已复制轻量云链接，直接粘贴到笔记即可");
                });
                const lowerName = item.name.toLowerCase();
                if (lowerName.endsWith(".pdf")) {
                    const pdfBtn = actions.createEl("button", {
                        text: "转 Markdown",
                        cls: "bnl-action-btn mod-cta"
                    });
                    pdfBtn.addEventListener("click", ()=>{
                        this.plugin.openBaiduPdfConvertModal(item);
                    });
                } else if (lowerName.endsWith(".docx") || lowerName.endsWith(".doc")) {
                    const wordBtn = actions.createEl("button", {
                        text: "转 Markdown",
                        cls: "bnl-action-btn mod-cta"
                    });
                    wordBtn.addEventListener("click", ()=>{
                        this.plugin.openBaiduWordConvertModal(item);
                    });
                }
            }
        }
    }
}

exports.BaiduLibrarySidebarView = BaiduLibrarySidebarView;
exports.VIEW_TYPE_BAIDU_LIBRARY = VIEW_TYPE_BAIDU_LIBRARY;

};

__factories["settings-tab"] = function(exports, require, module) {
const { App, Notice, PluginSettingTab, Setting } = require("obsidian");
const { DeviceAuthModal, PairingExportModal, PairingImportModal } = require("./modals");
const { formatBytes, normalizeNetdiskPath } = require("./types");
class BaiduLibrarySettingTab extends PluginSettingTab {
    plugin;
    constructor(app, plugin){
        super(app, plugin);
        this.plugin = plugin;
    }
    display() {
        const { containerEl } = this;
        containerEl.empty();
        containerEl.createEl("p", {
            cls: "setting-item-description",
            text: "纯本地直连你自己的百度网盘开放平台应用，不经过任何第三方服务器。原文件留在网盘，Obsidian 中只放轻量资料卡与云链接，与 iCloud 同步完全兼容。"
        });
        new Setting(containerEl).setName("1. 连接状态与授权").setHeading();
        const connected = this.plugin.client.isConnected();
        const vipLabels = [
            "普通账号",
            "普通会员",
            "超级会员"
        ];
        const statusDesc = connected ? `已连接账号：${this.plugin.settings.userName || "已授权"}（${vipLabels[this.plugin.settings.vipType] || "个人账号"}）` : "尚未连接。请先填好下方 AppKey / SecretKey，然后点「扫码/设备码授权」；手机端可直接点「导入配对码」。";
        const connSetting = new Setting(containerEl).setName("当前状态").setDesc(statusDesc);
        if (connected) {
            connSetting.addButton((b)=>b.setButtonText("打开网盘侧边栏").setCta().onClick(async ()=>{
                    await this.plugin.activateSidebarView();
                }));
            connSetting.addButton((b)=>b.setButtonText("导出手机配对码").onClick(()=>{
                    const s = this.plugin.settings;
                    new PairingExportModal(this.app, {
                        appKey: s.appKey,
                        secretKey: s.secretKey,
                        accessToken: s.accessToken,
                        refreshToken: s.refreshToken,
                        expiresAt: s.expiresAt,
                        userName: s.userName,
                        vipType: s.vipType,
                        defaultRootDir: s.defaultRootDir
                    }).open();
                }));
            connSetting.addButton((b)=>b.setButtonText("断开授权").setWarning().onClick(async ()=>{
                    this.plugin.settings.accessToken = "";
                    this.plugin.settings.refreshToken = "";
                    this.plugin.settings.expiresAt = 0;
                    this.plugin.settings.userName = "";
                    await this.plugin.saveSettings();
                    this.plugin.refreshSidebar();
                    this.display();
                    new Notice("已清除本机百度网盘授权");
                }));
        } else {
            connSetting.addButton((b)=>b.setButtonText("扫码 / 设备码授权").setCta().onClick(()=>{
                    if (!this.plugin.client.isConfigured()) {
                        new Notice("请先在下方填写 AppKey 和 SecretKey");
                        return;
                    }
                    new DeviceAuthModal(this.app, this.plugin.client, async ()=>{
                        await this.plugin.activateSidebarView();
                        this.plugin.refreshSidebar();
                        this.display();
                    }).open();
                }));
            connSetting.addButton((b)=>b.setButtonText("导入配对码（手机推荐）").onClick(()=>{
                    new PairingImportModal(this.app, async (payload)=>{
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
                }));
        }
        new Setting(containerEl).setName("百度开放平台 AppKey").setDesc("在 pan.baidu.com/union 免费创建个人应用后获得（仅保存在本机）").addText((text)=>text.setPlaceholder("粘贴你的 AppKey").setValue(this.plugin.settings.appKey).onChange(async (value)=>{
                this.plugin.settings.appKey = value.trim();
                await this.plugin.saveSettings();
            }));
        new Setting(containerEl).setName("百度开放平台 SecretKey").setDesc("用于自动刷新 30 天有效期令牌，切勿分享给他人").addText((text)=>{
            text.inputEl.type = "password";
            text.setPlaceholder("粘贴你的 SecretKey").setValue(this.plugin.settings.secretKey).onChange(async (value)=>{
                this.plugin.settings.secretKey = value.trim();
                await this.plugin.saveSettings();
            });
        });
        new Setting(containerEl).setName("2. 本库专属路径").setHeading();
        new Setting(containerEl).setName("默认打开的网盘目录").setDesc("不同库可分别设置：例如八字命理填 /八字，内丹学填 /内丹学，现象学填 /现象学").addText((text)=>text.setPlaceholder("/").setValue(this.plugin.settings.defaultRootDir).onChange(async (value)=>{
                this.plugin.settings.defaultRootDir = normalizeNetdiskPath(value || "/");
                await this.plugin.saveSettings();
            }));
        new Setting(containerEl).setName("「建资料卡」保存目录").setDesc("点击建资料卡时，新笔记自动存放到本库的哪个文件夹（例如 1_原典精读 或 3_我的研究）").addText((text)=>text.setPlaceholder("网盘资料卡").setValue(this.plugin.settings.cardFolder).onChange(async (value)=>{
                this.plugin.settings.cardFolder = value.trim() || "网盘资料卡";
                await this.plugin.saveSettings();
            }));
        new Setting(containerEl).setName("轻量目录索引保存路径").setDesc("一键导出网盘资料目录时的默认保存文件名").addText((text)=>text.setPlaceholder("01_百度网盘资料目录.md").setValue(this.plugin.settings.indexOutputPath).onChange(async (value)=>{
                this.plugin.settings.indexOutputPath = value.trim() || "01_百度网盘资料目录.md";
                await this.plugin.saveSettings();
            }));
        new Setting(containerEl).setName("3. 在线预览、截图摘录与 iCloud 瘦身").setHeading();
        new Setting(containerEl).setName("点击云链接时的默认打开方式").setDesc("推荐「百度在线预览」：电脑端在 Obsidian 内直接零下载浏览并支持框选截图识字，手机端自动跳浏览器/网盘打开").addDropdown((dd)=>{
            dd.addOption("online", "百度网盘在线预览（0 下载，推荐）");
            dd.addOption("local", "下载到本地缓存后用 Obsidian 打开");
            dd.setValue(this.plugin.settings.defaultOpenMode || "online");
            dd.onChange(async (value)=>{
                this.plugin.settings.defaultOpenMode = value === "local" ? "local" : "online";
                await this.plugin.saveSettings();
            });
        });
        new Setting(containerEl).setName("摘录配图保存目录（按需保存）").setDesc("框选截图摘录默认只存纯文字（最省 iCloud 空间）；只有当你在摘录弹窗里手动勾选「同时保存截图」时，图片才会存到此目录").addText((text)=>text.setPlaceholder("网盘资料卡/摘录配图").setValue(this.plugin.settings.excerptImageFolder).onChange(async (value)=>{
                this.plugin.settings.excerptImageFolder = value.trim() || "网盘资料卡/摘录配图";
                await this.plugin.saveSettings();
            }));
        const stats = this.plugin.cacheManager.getCacheStats();
        new Setting(containerEl).setName("本地缓存文件夹（备用下载阅读）").setDesc(`当前缓存：${stats.fileCount} 份文件（共 ${formatBytes(stats.totalBytes)}）。仅当你手动点「下载本地」时才会使用此目录。`).addText((text)=>text.setPlaceholder("_baidu_cache").setValue(this.plugin.settings.cacheFolder).onChange(async (value)=>{
                this.plugin.settings.cacheFolder = value.trim() || "_baidu_cache";
                await this.plugin.saveSettings();
            })).addButton((b)=>b.setButtonText("立即清空缓存").onClick(async ()=>{
                await this.plugin.clearCacheWithNotice();
                this.plugin.refreshSidebar();
                this.display();
            }));
        new Setting(containerEl).setName("大文件下载提醒阈值（MB）").setDesc("超过此大小的文件在手动点「下载本地」前会先弹窗确认，防止手机端误下大体积文件").addText((text)=>text.setValue(String(this.plugin.settings.maxAutoDownloadMB)).onChange(async (value)=>{
                const num = parseInt(value, 10);
                if (Number.isFinite(num) && num >= 1) {
                    this.plugin.settings.maxAutoDownloadMB = num;
                    await this.plugin.saveSettings();
                }
            }));
        new Setting(containerEl).setName("4. 内置 PDF / Word 转 Markdown").setHeading();
        containerEl.createEl("p", {
            cls: "setting-item-description",
            text: "文字版 PDF 与新版 Word (.docx) 均在本地 100% 离线免费转换（电脑和手机通用），支持转换进度条、暂停/继续与随时取消。"
        });
        new Setting(containerEl).setName("PDF 转换结果保存目录").setDesc("例如 1_原典精读、3_我的研究 或 PDF转Markdown").addText((text)=>text.setPlaceholder("PDF转Markdown").setValue(this.plugin.settings.pdfOutputFolder).onChange(async (value)=>{
                this.plugin.settings.pdfOutputFolder = value.trim() || "PDF转Markdown";
                await this.plugin.saveSettings();
            }));
        new Setting(containerEl).setName("Word (.docx) 转换结果保存目录").setDesc("点击网盘或本地 .docx 的「转 Markdown」时保存到的文件夹").addText((text)=>text.setPlaceholder("Word转Markdown").setValue(this.plugin.settings.wordOutputFolder).onChange(async (value)=>{
                this.plugin.settings.wordOutputFolder = value.trim() || "Word转Markdown";
                await this.plugin.saveSettings();
            }));
        new Setting(containerEl).setName("默认保留每页页码标注").setDesc("在每页正文前保留「> 第 X 页」，方便论文/古籍引用核对原页码").addToggle((tg)=>tg.setValue(this.plugin.settings.pdfIncludePageMarkers).onChange(async (v)=>{
                this.plugin.settings.pdfIncludePageMarkers = v;
                await this.plugin.saveSettings();
            }));
        new Setting(containerEl).setName("网盘 PDF 转换后不留本地临时文件").setDesc("推荐开启：只保留转换好的轻巧 Markdown 笔记与网盘原件链接，不占 iCloud 空间").addToggle((tg)=>tg.setValue(this.plugin.settings.pdfDeleteTempCacheAfterConvert).onChange(async (v)=>{
                this.plugin.settings.pdfDeleteTempCacheAfterConvert = v;
                await this.plugin.saveSettings();
            }));
        new Setting(containerEl).setName("5. 视觉 AI 自动识字 OCR（可选，截图摘录 & 扫描古籍共用）").setHeading();
        containerEl.createEl("p", {
            cls: "setting-item-description",
            text: "不填也能照常使用（在线预览框选截图会自动复制到剪贴板供你粘贴或存图）。填入任意兼容 OpenAI 格式的视觉大模型接口后，既可实现「预览框选截图 2 秒自动识字入卡」，也可用于「扫描版古籍 PDF 转 Markdown」。"
        });
        new Setting(containerEl).setName("视觉接口地址（Base URL）").setDesc("例如 https://api.siliconflow.cn/v1 或 https://openrouter.ai/api/v1").addText((text)=>text.setPlaceholder("留空则使用剪贴板/离线模式").setValue(this.plugin.settings.ocrEndpoint).onChange(async (value)=>{
                this.plugin.settings.ocrEndpoint = value.trim();
                await this.plugin.saveSettings();
            }));
        new Setting(containerEl).setName("视觉接口 API Key").addText((text)=>{
            text.inputEl.type = "password";
            text.setPlaceholder("可选").setValue(this.plugin.settings.ocrApiKey).onChange(async (value)=>{
                this.plugin.settings.ocrApiKey = value.trim();
                await this.plugin.saveSettings();
            });
        });
        new Setting(containerEl).setName("视觉模型名称").setDesc("例如 Qwen/Qwen2.5-VL-72B-Instruct 或 gemini-2.5-flash").addText((text)=>text.setPlaceholder("可选").setValue(this.plugin.settings.ocrModel).onChange(async (value)=>{
                this.plugin.settings.ocrModel = value.trim();
                await this.plugin.saveSettings();
            }));
    }
}

exports.BaiduLibrarySettingTab = BaiduLibrarySettingTab;

};

__factories["main"] = function(exports, require, module) {
const { Notice, Platform, Plugin, TFile, normalizePath, requestUrl } = require("obsidian");
const { BaiduNetdiskClient } = require("./baidu-api");
const { VaultCacheManager } = require("./cache-manager");
const { PROTOCOL_ACTION, buildBaiduWebUrl, buildCloudLinkMarkdown, buildDirectoryIndexMarkdown, buildExcerptBlockMarkdown, buildKnowledgeCardMarkdown, buildStandaloneExcerptCardMarkdown, insertExcerptIntoCardMarkdown, parseBaiduFileCodeBlock } = require("./card-generator");
const { ConvertProgressInfo, ConvertTaskController } = require("./convert-controller");
const { ExcerptCardModal, ExcerptSaveInput, ExportIndexModal, LargeFileConfirmModal, PdfConvertModal, PdfConvertModalResult, WordConvertModal, WordConvertModalResult } = require("./modals");
const { dataUrlToUint8Array, recognizeImageDataUrl } = require("./ocr-client");
const { convertPdfBufferToMarkdown } = require("./pdf-converter");
const { BaiduOnlinePreviewView, VIEW_TYPE_BAIDU_PREVIEW } = require("./preview-view");
const { BaiduLibrarySettingTab } = require("./settings-tab");
const { BaiduLibrarySidebarView, VIEW_TYPE_BAIDU_LIBRARY } = require("./sidebar-view");
const { BaiduFileItem, BaiduLibrarySettings, DEFAULT_SETTINGS, HttpRequestOptions, HttpRequester, HttpResponse, formatBytes, getBaseName, normalizeNetdiskPath, sanitizeFileName } = require("./types");
const { convertDocxBufferToMarkdown } = require("./word-converter");
function isWordFileName(name) {
    const lower = name.toLowerCase();
    return lower.endsWith(".docx") || lower.endsWith(".doc");
}
function fmtSeconds(ms) {
    return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}
class BaiduNetdiskLibraryPlugin extends Plugin {
    settings = {
        ...DEFAULT_SETTINGS
    };
    client;
    cacheManager;
    httpAdapter;
    async onload() {
        await this.loadSettings();
        this.httpAdapter = async (opts)=>{
            const resp = await requestUrl({
                url: opts.url,
                method: opts.method || "GET",
                headers: opts.headers,
                body: opts.body,
                throw: opts.throw ?? false
            });
            return {
                status: resp.status,
                text: resp.text,
                arrayBuffer: resp.arrayBuffer,
                headers: resp.headers
            };
        };
        this.client = new BaiduNetdiskClient(this.httpAdapter, {
            getSettings: ()=>this.settings,
            saveSettings: ()=>this.saveSettings()
        });
        this.cacheManager = new VaultCacheManager(this.app, ()=>this.settings.cacheFolder);
        this.registerView(VIEW_TYPE_BAIDU_LIBRARY, (leaf)=>new BaiduLibrarySidebarView(leaf, this));
        this.registerView(VIEW_TYPE_BAIDU_PREVIEW, (leaf)=>new BaiduOnlinePreviewView(leaf, this));
        this.addRibbonIcon("cloud", "打开百度网盘资料库", ()=>{
            void this.activateSidebarView();
        });
        this.addCommand({
            id: "open-baidu-library-sidebar",
            name: "打开百度网盘资料库侧边栏",
            callback: ()=>void this.activateSidebarView()
        });
        this.addCommand({
            id: "open-baidu-web-preview-home",
            name: "打开百度网盘在线预览标签页（0 下载）",
            callback: ()=>{
                const rootDir = normalizeNetdiskPath(this.settings.defaultRootDir || "/");
                void this.openOnlinePreview({
                    fsId: "",
                    path: rootDir,
                    name: rootDir === "/" ? "百度网盘" : getBaseName(rootDir),
                    isDir: true,
                    size: 0,
                    mtime: 0,
                    category: 6
                });
            }
        });
        this.addCommand({
            id: "capture-online-preview-excerpt",
            name: "从当前百度在线预览框选截图识字并摘录",
            checkCallback: (checking)=>{
                const view = this.findActiveOrOpenPreviewView();
                if (checking) return Boolean(view && Platform.isDesktopApp);
                if (view && Platform.isDesktopApp) {
                    void this.app.workspace.revealLeaf(view.leaf);
                    view.startCropMode();
                }
                return true;
            }
        });
        this.addCommand({
            id: "export-baidu-directory-index",
            name: "导出轻量百度网盘资料目录（给 AI 省 Token）",
            callback: ()=>this.openExportIndexModal()
        });
        this.addCommand({
            id: "convert-active-pdf-to-markdown",
            name: "将当前打开的 PDF 转换为 Markdown 笔记",
            checkCallback: (checking)=>{
                const active = this.app.workspace.getActiveFile();
                const isPdf = Boolean(active && active.extension.toLowerCase() === "pdf");
                if (checking) return isPdf;
                if (active && isPdf) {
                    this.openLocalPdfConvertModal(active);
                }
                return true;
            }
        });
        this.addCommand({
            id: "convert-active-word-to-markdown",
            name: "将当前打开的 Word (.docx) 转换为 Markdown 笔记",
            checkCallback: (checking)=>{
                const active = this.app.workspace.getActiveFile();
                const isWord = Boolean(active && isWordFileName(active.name));
                if (checking) return isWord;
                if (active && isWord) {
                    this.openLocalWordConvertModal(active);
                }
                return true;
            }
        });
        this.addCommand({
            id: "clear-baidu-local-cache",
            name: "一键清空百度网盘本地缓存",
            callback: ()=>void this.clearCacheWithNotice()
        });
        this.registerEvent(this.app.workspace.on("file-menu", (menu, file)=>{
            if (!(file instanceof TFile)) return;
            const ext = file.extension.toLowerCase();
            if (ext === "pdf") {
                menu.addItem((item)=>{
                    item.setTitle("转换为 Markdown 笔记（百度网盘资料库）").setIcon("file-text").onClick(()=>{
                        this.openLocalPdfConvertModal(file);
                    });
                });
            } else if (ext === "docx" || ext === "doc") {
                menu.addItem((item)=>{
                    item.setTitle("将此 Word 转换为 Markdown 笔记（百度网盘资料库）").setIcon("file-text").onClick(()=>{
                        this.openLocalWordConvertModal(file);
                    });
                });
            }
        }));
        this.registerObsidianProtocolHandler(PROTOCOL_ACTION, async (params)=>{
            const fsId = (params.fsid || "").trim();
            const path = normalizeNetdiskPath(params.path || "/");
            const name = (params.name || getBaseName(path)).trim();
            const size = Number(params.size || 0);
            const modeParam = (params.mode || "").trim().toLowerCase();
            const item = {
                fsId,
                path,
                name,
                isDir: false,
                size,
                mtime: 0,
                category: 6
            };
            const targetMode = modeParam === "local" || modeParam === "online" ? modeParam : this.settings.defaultOpenMode || "online";
            if (targetMode === "local") {
                await this.openNetdiskFile(item);
            } else {
                await this.openOnlinePreview(item);
            }
        });
        this.registerMarkdownCodeBlockProcessor("baidu-file", (source, el)=>{
            const parsed = parseBaiduFileCodeBlock(source);
            const item = {
                fsId: parsed.fsId || "",
                path: parsed.path || "/",
                name: parsed.name || getBaseName(parsed.path || "网盘文件"),
                isDir: false,
                size: parsed.size || 0,
                mtime: 0,
                category: 6
            };
            const cached = Boolean(this.cacheManager.findCachedFile(item));
            const card = el.createDiv({
                cls: "bnl-embed-card"
            });
            const info = card.createDiv({
                cls: "bnl-embed-info"
            });
            info.createDiv({
                cls: "bnl-embed-title",
                text: `☁️ ${item.name}`
            });
            const metaText = [
                item.path,
                item.size > 0 ? formatBytes(item.size) : "",
                cached ? "已缓存于本地" : "留在网盘（在线预览 0 下载）"
            ].filter(Boolean).join(" · ");
            info.createDiv({
                cls: "bnl-embed-meta",
                text: metaText
            });
            const btns = card.createDiv({
                cls: "bnl-embed-btns"
            });
            const onlineBtn = btns.createEl("button", {
                text: "☁️ 在线预览",
                cls: "mod-cta"
            });
            onlineBtn.addEventListener("click", ()=>{
                void this.openOnlinePreview(item);
            });
            const localBtn = btns.createEl("button", {
                text: cached ? "打开本地缓存" : "下载本地看"
            });
            localBtn.addEventListener("click", ()=>{
                void this.openNetdiskFile(item);
            });
            const lower = item.name.toLowerCase();
            if (lower.endsWith(".pdf")) {
                const pdfBtn = btns.createEl("button", {
                    text: "转 Markdown"
                });
                pdfBtn.addEventListener("click", ()=>{
                    this.openBaiduPdfConvertModal(item);
                });
            } else if (isWordFileName(lower)) {
                const wordBtn = btns.createEl("button", {
                    text: "转 Markdown"
                });
                wordBtn.addEventListener("click", ()=>{
                    this.openBaiduWordConvertModal(item);
                });
            }
            const webBtn = btns.createEl("button", {
                text: "网页版定位"
            });
            webBtn.addEventListener("click", ()=>{
                window.open(buildBaiduWebUrl(item.path), "_blank");
            });
        });
        this.addSettingTab(new BaiduLibrarySettingTab(this.app, this));
        if (typeof this.app.workspace.onLayoutReady === "function") {
            this.app.workspace.onLayoutReady(()=>{
                void this.ensureSidebarDockedOnFirstRun();
            });
        }
    }
    onunload() {}
    async loadSettings() {
        this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    }
    async saveSettings() {
        await this.saveData(this.settings);
    }
    hasVisionOcrConfigured() {
        return Boolean(this.settings.ocrEndpoint.trim() && this.settings.ocrApiKey.trim() && this.settings.ocrModel.trim());
    }
    openSettings() {
        const settingApi = this.app.setting;
        if (settingApi && typeof settingApi.open === "function") {
            settingApi.open();
            if (typeof settingApi.openTabById === "function") {
                settingApi.openTabById(this.manifest.id);
            }
            return;
        }
        new Notice("请在 Obsidian 设置 → 第三方插件 → Baidu Netdisk Library 中配置");
    }
    refreshSidebar() {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_BAIDU_LIBRARY)){
            const view = leaf.view;
            if (view instanceof BaiduLibrarySidebarView) {
                view.refreshHeaderAndFooter();
                if (this.client.isConnected()) {
                    void view.loadDirectory(view.getCurrentDir());
                }
            }
        }
    }
    async ensureSidebarDockedOnFirstRun() {
        if (this.settings.hasAutoOpenedSidebar) return;
        const { workspace } = this.app;
        if (workspace.getLeavesOfType(VIEW_TYPE_BAIDU_LIBRARY).length === 0) {
            const rightLeaf = workspace.getRightLeaf(false) || workspace.getRightLeaf(true);
            if (rightLeaf) {
                await rightLeaf.setViewState({
                    type: VIEW_TYPE_BAIDU_LIBRARY,
                    active: false
                });
            }
        }
        this.settings.hasAutoOpenedSidebar = true;
        await this.saveSettings();
    }
    async activateSidebarView() {
        const { workspace } = this.app;
        let leaf = workspace.getLeavesOfType(VIEW_TYPE_BAIDU_LIBRARY)[0];
        if (!leaf) {
            const rightLeaf = workspace.getRightLeaf(false) || workspace.getRightLeaf(true);
            if (rightLeaf) {
                await rightLeaf.setViewState({
                    type: VIEW_TYPE_BAIDU_LIBRARY,
                    active: true
                });
                leaf = rightLeaf;
            }
        }
        if (leaf) {
            await workspace.revealLeaf(leaf);
        }
        if (!this.settings.hasAutoOpenedSidebar) {
            this.settings.hasAutoOpenedSidebar = true;
            await this.saveSettings();
        }
    }
    async openNetdiskFile(item, skipLargeConfirm = false) {
        const cached = this.cacheManager.findCachedFile(item);
        if (cached) {
            await this.app.workspace.getLeaf(false).openFile(cached);
            return;
        }
        if (!this.client.isConnected()) {
            new Notice("请先在「百度网盘资料库」设置里完成授权连接");
            this.openSettings();
            return;
        }
        let resolved;
        const resolvingNotice = new Notice(`正在获取「${item.name}」的网盘信息...`, 0);
        try {
            resolved = await this.client.resolveFileMeta(item.fsId, item.path);
        } catch (err) {
            resolvingNotice.hide();
            new Notice(err instanceof Error ? err.message : String(err));
            return;
        }
        resolvingNotice.hide();
        const limitBytes = Math.max(1, this.settings.maxAutoDownloadMB) * 1024 * 1024;
        if (!skipLargeConfirm && resolved.size > limitBytes) {
            new LargeFileConfirmModal(this.app, resolved, this.settings.maxAutoDownloadMB, ()=>{
                void this.openNetdiskFile(resolved, true);
            }).open();
            return;
        }
        const dlNotice = new Notice(`正在从百度网盘缓存「${resolved.name}」（${formatBytes(resolved.size)}）...`, 0);
        try {
            const { data, meta } = await this.client.downloadFile(resolved);
            const savedFile = await this.cacheManager.saveToCache(meta, data);
            dlNotice.hide();
            new Notice(`已缓存在本地并打开：${meta.name}`);
            await this.app.workspace.getLeaf(false).openFile(savedFile);
            this.refreshSidebar();
        } catch (err) {
            dlNotice.hide();
            new Notice(err instanceof Error ? err.message : String(err));
        }
    }
    openBaiduPdfConvertModal(item) {
        const cached = this.cacheManager.findCachedFile(item);
        if (!this.client.isConnected() && !cached) {
            new Notice("请先在设置中连接百度网盘");
            this.openSettings();
            return;
        }
        new PdfConvertModal(this.app, {
            fileName: item.name,
            isRemote: true,
            isCachedLocally: Boolean(cached),
            hasOcrConfigured: this.hasVisionOcrConfigured(),
            defaults: {
                pageRangeExpr: "",
                outputFolder: this.settings.pdfOutputFolder || "PDF转Markdown",
                includePageMarkers: this.settings.pdfIncludePageMarkers,
                includeToc: true,
                deleteTempCache: this.settings.pdfDeleteTempCacheAfterConvert,
                useVisionOcr: false
            }
        }, async (opts, controller, onProgress)=>{
            await this.convertBaiduPdfToMarkdown(item, opts, controller, onProgress);
        }).open();
    }
    openLocalPdfConvertModal(file) {
        new PdfConvertModal(this.app, {
            fileName: file.name,
            isRemote: false,
            hasOcrConfigured: this.hasVisionOcrConfigured(),
            defaults: {
                pageRangeExpr: "",
                outputFolder: this.settings.pdfOutputFolder || "PDF转Markdown",
                includePageMarkers: this.settings.pdfIncludePageMarkers,
                includeToc: true,
                deleteTempCache: false,
                useVisionOcr: false
            }
        }, async (opts, controller, onProgress)=>{
            await this.convertLocalPdfToMarkdown(file, opts, controller, onProgress);
        }).open();
    }
    openBaiduWordConvertModal(item) {
        const cached = this.cacheManager.findCachedFile(item);
        if (!this.client.isConnected() && !cached) {
            new Notice("请先在设置中连接百度网盘");
            this.openSettings();
            return;
        }
        new WordConvertModal(this.app, {
            fileName: item.name,
            isRemote: true,
            isCachedLocally: Boolean(cached),
            defaults: {
                outputFolder: this.settings.wordOutputFolder || "Word转Markdown",
                includeFootnotes: true,
                deleteTempCache: this.settings.pdfDeleteTempCacheAfterConvert
            }
        }, async (opts, controller, onProgress)=>{
            await this.convertBaiduWordToMarkdown(item, opts, controller, onProgress);
        }).open();
    }
    openLocalWordConvertModal(file) {
        new WordConvertModal(this.app, {
            fileName: file.name,
            isRemote: false,
            defaults: {
                outputFolder: this.settings.wordOutputFolder || "Word转Markdown",
                includeFootnotes: true,
                deleteTempCache: false
            }
        }, async (opts, controller, onProgress)=>{
            await this.convertLocalWordToMarkdown(file, opts, controller, onProgress);
        }).open();
    }
    async fetchBaiduBinaryWithControl(item, deleteTempCache, controller, onProgress) {
        const t0 = Date.now();
        await controller?.checkpoint();
        const cached = this.cacheManager.findCachedFile(item);
        if (cached) {
            onProgress?.({
                percent: 16,
                stage: "命中本地缓存，直接读取",
                detail: item.name
            });
            const bytes = await this.app.vault.readBinary(cached);
            await controller?.checkpoint();
            return {
                bytes,
                meta: item,
                downloadMs: Date.now() - t0
            };
        }
        onProgress?.({
            percent: 10,
            stage: "正在从百度网盘拉取文件",
            detail: item.size > 0 ? `${item.name}（${formatBytes(item.size)}，下载中可随时点取消）` : item.name,
            indeterminate: true
        });
        const dlPromise = this.client.downloadFile(item);
        const dl = controller ? await controller.raceCancel(dlPromise) : await dlPromise;
        await controller?.checkpoint();
        if (!deleteTempCache) {
            await this.cacheManager.saveToCache(dl.meta, dl.data);
        }
        return {
            bytes: dl.data,
            meta: dl.meta,
            downloadMs: Date.now() - t0
        };
    }
    async convertBaiduPdfToMarkdown(item, opts, controller, onProgress) {
        const { bytes, meta, downloadMs } = await this.fetchBaiduBinaryWithControl(item, opts.deleteTempCache, controller, onProgress);
        const parseStart = Date.now();
        const res = await convertPdfBufferToMarkdown(bytes, meta.name, {
            pageRangeExpr: opts.pageRangeExpr,
            includePageMarkers: opts.includePageMarkers,
            includeToc: opts.includeToc,
            stripIsolatedPageNumbers: true,
            useVisionOcr: opts.useVisionOcr,
            ocrConfig: this.hasVisionOcrConfigured() ? {
                endpoint: this.settings.ocrEndpoint,
                apiKey: this.settings.ocrApiKey,
                model: this.settings.ocrModel,
                http: this.httpAdapter
            } : undefined,
            sourceBaiduItem: meta,
            controller,
            onProgressInfo: onProgress
        });
        const parseMs = Date.now() - parseStart;
        await controller?.checkpoint();
        const saved = await this.saveConvertedMarkdown(meta.name, opts.outputFolder, opts.pageRangeExpr, res.markdown);
        if (res.likelyScanned && !res.usedVisionOcr) {
            new Notice("已生成笔记，但该 PDF 像是纯扫描版（几乎无内置文字层），可在设置中选配视觉 OCR。");
        } else {
            new Notice(`PDF 转 Markdown 完成（${res.convertedPages} 页 · 拉取 ${fmtSeconds(downloadMs)} + 解析 ${fmtSeconds(parseMs)}）：${saved.path}`);
        }
        await this.app.workspace.getLeaf(false).openFile(saved);
        this.refreshSidebar();
        return saved;
    }
    async convertLocalPdfToMarkdown(file, opts, controller, onProgress) {
        await controller?.checkpoint();
        onProgress?.({
            percent: 12,
            stage: "读取本地 PDF 文件",
            detail: file.name
        });
        const pdfBytes = await this.app.vault.readBinary(file);
        await controller?.checkpoint();
        const parseStart = Date.now();
        const res = await convertPdfBufferToMarkdown(pdfBytes, file.name, {
            pageRangeExpr: opts.pageRangeExpr,
            includePageMarkers: opts.includePageMarkers,
            includeToc: opts.includeToc,
            stripIsolatedPageNumbers: true,
            useVisionOcr: opts.useVisionOcr,
            ocrConfig: this.hasVisionOcrConfigured() ? {
                endpoint: this.settings.ocrEndpoint,
                apiKey: this.settings.ocrApiKey,
                model: this.settings.ocrModel,
                http: this.httpAdapter
            } : undefined,
            sourceLocalPath: file.path,
            controller,
            onProgressInfo: onProgress
        });
        const parseMs = Date.now() - parseStart;
        await controller?.checkpoint();
        const saved = await this.saveConvertedMarkdown(file.name, opts.outputFolder, opts.pageRangeExpr, res.markdown);
        if (res.likelyScanned && !res.usedVisionOcr) {
            new Notice("已生成笔记，但该 PDF 像是纯扫描版（几乎无内置文字层），可在设置中选配视觉 OCR。");
        } else {
            new Notice(`PDF 转 Markdown 完成（${res.convertedPages} 页 · 耗时 ${fmtSeconds(parseMs)}）：${saved.path}`);
        }
        await this.app.workspace.getLeaf(false).openFile(saved);
        return saved;
    }
    async convertBaiduWordToMarkdown(item, opts, controller, onProgress) {
        const { bytes, meta, downloadMs } = await this.fetchBaiduBinaryWithControl(item, opts.deleteTempCache, controller, onProgress);
        const parseStart = Date.now();
        const res = await convertDocxBufferToMarkdown(bytes, meta.name, {
            sourceBaiduItem: meta,
            includeFootnotes: opts.includeFootnotes,
            controller,
            onProgress
        });
        const parseMs = Date.now() - parseStart;
        await controller?.checkpoint();
        const saved = await this.saveConvertedMarkdown(meta.name, opts.outputFolder, "", res.markdown);
        new Notice(`Word 转 Markdown 完成（拉取 ${fmtSeconds(downloadMs)} + 解析 ${fmtSeconds(parseMs)}）：${saved.path}`);
        await this.app.workspace.getLeaf(false).openFile(saved);
        this.refreshSidebar();
        return saved;
    }
    async convertLocalWordToMarkdown(file, opts, controller, onProgress) {
        await controller?.checkpoint();
        onProgress?.({
            percent: 15,
            stage: "读取本地 Word 文件",
            detail: file.name
        });
        const docxBytes = await this.app.vault.readBinary(file);
        await controller?.checkpoint();
        const parseStart = Date.now();
        const res = await convertDocxBufferToMarkdown(docxBytes, file.name, {
            sourceLocalPath: file.path,
            includeFootnotes: opts.includeFootnotes,
            controller,
            onProgress
        });
        const parseMs = Date.now() - parseStart;
        await controller?.checkpoint();
        const saved = await this.saveConvertedMarkdown(file.name, opts.outputFolder, "", res.markdown);
        new Notice(`Word 转 Markdown 完成（耗时 ${fmtSeconds(parseMs)}）：${saved.path}`);
        await this.app.workspace.getLeaf(false).openFile(saved);
        return saved;
    }
    async saveConvertedMarkdown(sourceFileName, outputFolder, pageRangeExpr, markdown) {
        const cleanFolder = (outputFolder || "PDF转Markdown").trim().replace(/^\/+|\/+$/g, "");
        if (cleanFolder) {
            await this.cacheManager.ensureFolder(cleanFolder);
        }
        const base = sanitizeFileName(sourceFileName.replace(/\.(pdf|docx?)$/i, "") || sourceFileName);
        const rangeTag = pageRangeExpr.trim() ? `_p${sanitizeFileName(pageRangeExpr.trim().replace(/\s+/g, ""))}` : "";
        let candidate = normalizePath(cleanFolder ? `${cleanFolder}/${base}${rangeTag}.md` : `${base}${rangeTag}.md`);
        let suffix = 1;
        while(this.app.vault.getAbstractFileByPath(candidate)){
            candidate = normalizePath(cleanFolder ? `${cleanFolder}/${base}${rangeTag}_${suffix}.md` : `${base}${rangeTag}_${suffix}.md`);
            suffix += 1;
        }
        return this.app.vault.create(candidate, markdown);
    }
    findActiveOrOpenPreviewView() {
        const activeView = this.app.workspace.getActiveViewOfType(BaiduOnlinePreviewView);
        if (activeView) return activeView;
        const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_BAIDU_PREVIEW);
        for (const leaf of leaves){
            if (leaf.view instanceof BaiduOnlinePreviewView) return leaf.view;
        }
        return null;
    }
    async openOnlinePreview(item) {
        if (!Platform.isDesktopApp) {
            window.open(buildBaiduWebUrl(item.path, item.isDir), "_blank");
            new Notice("手机端已为你用浏览器/百度网盘在线打开（0 下载）");
            return;
        }
        const { workspace } = this.app;
        let leaf = workspace.getLeavesOfType(VIEW_TYPE_BAIDU_PREVIEW)[0] || null;
        if (!leaf) {
            leaf = workspace.getLeaf("tab");
        }
        if (!leaf) {
            leaf = workspace.getLeaf(false);
        }
        await leaf.setViewState({
            type: VIEW_TYPE_BAIDU_PREVIEW,
            active: true,
            state: {
                item,
                currentUrl: buildBaiduWebUrl(item.path, item.isDir)
            }
        });
        await workspace.revealLeaf(leaf);
        if (leaf.view instanceof BaiduOnlinePreviewView) {
            await leaf.view.openFile(item);
        }
    }
    async openOrCreateBookCardSideBySide(item, customBookTitle) {
        const cardFile = await this.ensureBookKnowledgeCard(item, customBookTitle);
        const leaf = this.app.workspace.getLeaf("split") || this.app.workspace.getLeaf(false);
        await leaf.openFile(cardFile);
        return cardFile;
    }
    async ensureBookKnowledgeCard(item, customBookTitle) {
        const folder = (this.settings.cardFolder || "网盘资料卡").trim().replace(/^\/+|\/+$/g, "");
        if (folder) {
            await this.cacheManager.ensureFolder(folder);
        }
        const rawTitle = (customBookTitle || "").trim() || item.name.replace(/\.[^.]+$/, "") || item.name;
        const baseName = sanitizeFileName(rawTitle);
        const targetPath = normalizePath(folder ? `${folder}/${baseName}.md` : `${baseName}.md`);
        const existing = this.app.vault.getAbstractFileByPath(targetPath);
        if (existing instanceof TFile) {
            return existing;
        }
        const cardItem = customBookTitle && customBookTitle.trim() ? {
            ...item,
            name: customBookTitle.trim()
        } : item;
        const content = buildKnowledgeCardMarkdown(cardItem);
        return this.app.vault.create(targetPath, content);
    }
    openExcerptCardModal(opts) {
        const hasOcr = this.hasVisionOcrConfigured();
        new ExcerptCardModal(this.app, {
            item: opts.item,
            imageDataUrl: opts.imageDataUrl,
            defaultBookTitle: opts.defaultBookTitle,
            defaultPageLabel: opts.defaultPageLabel,
            hasOcrConfigured: hasOcr,
            onRecognize: hasOcr ? async (dataUrl)=>recognizeImageDataUrl(dataUrl, {
                    endpoint: this.settings.ocrEndpoint,
                    apiKey: this.settings.ocrApiKey,
                    model: this.settings.ocrModel,
                    http: this.httpAdapter
                }, "excerpt") : undefined,
            onOpenOcrSettings: ()=>this.openSettings(),
            onSave: async (input)=>{
                opts.onRememberPageLabel?.(input.pageLabel);
                await this.saveExcerptToVault(opts.item, input);
            }
        }).open();
    }
    async saveExcerptToVault(item, input) {
        const bookTitle = (input.bookTitle || "").trim() || item.name.replace(/\.[^.]+$/, "").trim() || item.name;
        const cleanBookFileName = sanitizeFileName(bookTitle);
        let savedImagePath = "";
        if (input.saveImage && input.imageDataUrl) {
            const imgFolder = (this.settings.excerptImageFolder || "网盘资料卡/摘录配图").trim().replace(/^\/+|\/+$/g, "");
            if (imgFolder) {
                await this.cacheManager.ensureFolder(imgFolder);
            }
            const { mime, bytes } = dataUrlToUint8Array(input.imageDataUrl);
            const ext = mime.toLowerCase().includes("jpeg") || mime.toLowerCase().includes("jpg") ? "jpg" : "png";
            const pageSlug = input.pageLabel ? `_${sanitizeFileName(input.pageLabel.replace(/\s+/g, ""))}` : "";
            const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
            let imgPath = normalizePath(imgFolder ? `${imgFolder}/${cleanBookFileName}${pageSlug}_${stamp}.${ext}` : `${cleanBookFileName}${pageSlug}_${stamp}.${ext}`);
            let idx = 1;
            while(this.app.vault.getAbstractFileByPath(imgPath)){
                imgPath = normalizePath(imgFolder ? `${imgFolder}/${cleanBookFileName}${pageSlug}_${stamp}_${idx}.${ext}` : `${cleanBookFileName}${pageSlug}_${stamp}_${idx}.${ext}`);
                idx += 1;
            }
            await this.app.vault.createBinary(imgPath, bytes.buffer);
            savedImagePath = imgPath;
        }
        let savedNote;
        if (input.mode === "standalone") {
            const folder = (this.settings.cardFolder || "网盘资料卡").trim().replace(/^\/+|\/+$/g, "");
            if (folder) {
                await this.cacheManager.ensureFolder(folder);
            }
            const pageTag = input.pageLabel ? sanitizeFileName(input.pageLabel.replace(/\s+/g, "")) : new Date().toISOString().slice(0, 10);
            let candidate = normalizePath(folder ? `${folder}/${cleanBookFileName}_摘录_${pageTag}.md` : `${cleanBookFileName}_摘录_${pageTag}.md`);
            let suffix = 1;
            while(this.app.vault.getAbstractFileByPath(candidate)){
                candidate = normalizePath(folder ? `${folder}/${cleanBookFileName}_摘录_${pageTag}_${suffix}.md` : `${cleanBookFileName}_摘录_${pageTag}_${suffix}.md`);
                suffix += 1;
            }
            const md = buildStandaloneExcerptCardMarkdown({
                item,
                bookTitle,
                excerptText: input.excerptText,
                noteText: input.noteText,
                pageLabel: input.pageLabel,
                imageVaultPath: savedImagePath || undefined
            });
            savedNote = await this.app.vault.create(candidate, md);
            new Notice(`已创建独立摘录卡：${savedNote.path}${savedImagePath ? "（含配图）" : "（纯文字，省空间）"}`);
        } else {
            const cardFile = await this.ensureBookKnowledgeCard(item, bookTitle);
            const current = await this.app.vault.read(cardFile);
            const block = buildExcerptBlockMarkdown({
                excerptText: input.excerptText,
                noteText: input.noteText,
                pageLabel: input.pageLabel,
                imageVaultPath: savedImagePath || undefined
            });
            const updated = insertExcerptIntoCardMarkdown(current, block);
            await this.app.vault.modify(cardFile, updated);
            savedNote = cardFile;
            new Notice(`已追加摘录到索引卡：${savedNote.path}${savedImagePath ? "（含配图）" : "（纯文字，省空间）"}`);
        }
        if (input.openCardAfterSave) {
            const leaf = this.app.workspace.getLeaf("split") || this.app.workspace.getLeaf(false);
            await leaf.openFile(savedNote);
        }
        return savedNote;
    }
    async createKnowledgeCard(item) {
        const folder = (this.settings.cardFolder || "网盘资料卡").trim().replace(/^\/+|\/+$/g, "");
        if (folder) {
            await this.cacheManager.ensureFolder(folder);
        }
        const baseName = sanitizeFileName(item.name.replace(/\.[^.]+$/, "") || item.name);
        const targetPath = normalizePath(folder ? `${folder}/${baseName}.md` : `${baseName}.md`);
        const existing = this.app.vault.getAbstractFileByPath(targetPath);
        if (existing instanceof TFile) {
            new Notice(`资料卡已存在，直接为你打开：${targetPath}`);
            await this.app.workspace.getLeaf(false).openFile(existing);
            return;
        }
        const content = buildKnowledgeCardMarkdown(item);
        const created = await this.app.vault.create(targetPath, content);
        new Notice(`已生成资料卡：${targetPath}`);
        await this.app.workspace.getLeaf(false).openFile(created);
    }
    async copyCloudLink(item) {
        const md = buildCloudLinkMarkdown(item);
        await navigator.clipboard.writeText(md);
    }
    openExportIndexModal(initialDir) {
        if (!this.client.isConnected()) {
            new Notice("请先在设置中连接百度网盘");
            this.openSettings();
            return;
        }
        new ExportIndexModal(this.app, {
            rootDir: initialDir || this.settings.defaultRootDir || "/",
            outputPath: this.settings.indexOutputPath || "01_百度网盘资料目录.md",
            maxDepth: this.settings.exportMaxDepth || 4,
            maxFiles: this.settings.exportMaxFiles || 500
        }, async (rootDir, outputPath, maxDepth, maxFiles, onProgress)=>{
            const { items, truncated } = await this.client.scanTreeForIndex(rootDir, maxDepth, maxFiles, onProgress);
            const md = buildDirectoryIndexMarkdown(rootDir, items, truncated);
            const normOut = normalizePath(outputPath.endsWith(".md") ? outputPath : `${outputPath}.md`);
            const parentDir = normOut.includes("/") ? normOut.slice(0, normOut.lastIndexOf("/")) : "";
            if (parentDir) {
                await this.cacheManager.ensureFolder(parentDir);
            }
            const existing = this.app.vault.getAbstractFileByPath(normOut);
            let file;
            if (existing instanceof TFile) {
                await this.app.vault.modify(existing, md);
                file = existing;
            } else {
                file = await this.app.vault.create(normOut, md);
            }
            new Notice(`已导出轻量目录索引（共 ${items.length} 份资料）：${normOut}`);
            await this.app.workspace.getLeaf(false).openFile(file);
        }).open();
    }
    async clearCacheWithNotice() {
        const cleared = await this.cacheManager.clearCache();
        if (cleared.fileCount === 0) {
            new Notice("本地缓存本来就是空的");
        } else {
            new Notice(`已清空 ${cleared.fileCount} 份缓存文件，释放 ${formatBytes(cleared.totalBytes)}`);
        }
    }
}

exports.default = BaiduNetdiskLibraryPlugin;
module.exports = BaiduNetdiskLibraryPlugin;

};

const __entry = __require("main");
module.exports = __entry.default || __entry;
module.exports.__internals = {
  types: __require("types"),
  convertController: __require("convert-controller"),
  baiduApi: __require("baidu-api"),
  pairing: __require("pairing"),
  cardGenerator: __require("card-generator"),
  ocrClient: __require("ocr-client"),
  pdfConverter: __require("pdf-converter"),
  wordConverter: __require("word-converter"),
  cacheManager: __require("cache-manager"),
  previewView: __require("preview-view"),
};
