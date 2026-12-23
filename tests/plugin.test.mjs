import test from "node:test";
import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import zlib from "node:zlib";

if (typeof globalThis.window === "undefined") {
  globalThis.window = {
    setTimeout: (...args) => setTimeout(...args),
    clearTimeout: (...args) => clearTimeout(...args),
    setInterval: (...args) => setInterval(...args),
    clearInterval: (...args) => clearInterval(...args),
  };
}

const mockNotices = [];
let mockRequestUrlHandler = async () => ({
  status: 200,
  text: "{}",
  arrayBuffer: new ArrayBuffer(0),
  headers: {},
});

let mockPdfDocumentFactory = () => ({
  numPages: 2,
  async getOutline() {
    return [
      { title: "第一章 意向性与还原", dest: [{ num: 1 }], items: [] },
      { title: "第二章 时间意识", dest: [{ num: 2 }], items: [] },
    ];
  },
  async getPageIndex(ref) {
    return (ref?.num || 1) - 1;
  },
  async getPage(pageNum) {
    if (pageNum === 1) {
      return {
        async getTextContent() {
          return {
            items: [
              { str: "第一章 意向性与还原", transform: [18, 0, 0, 18, 50, 760], width: 200, height: 18 },
              { str: "胡塞", transform: [12, 0, 0, 12, 50, 720], width: 24, height: 12 },
              { str: "尔认为意识总是关于某物", transform: [12, 0, 0, 12, 74, 720], width: 130, height: 12 },
              { str: "的意识，即意向性结构。", transform: [12, 0, 0, 12, 50, 704], width: 130, height: 12 },
              { str: "This is phenomeno-", transform: [12, 0, 0, 12, 50, 670], width: 110, height: 12 },
              { str: "logy in practice.", transform: [12, 0, 0, 12, 50, 654], width: 100, height: 12 },
              { str: "- 1 -", transform: [10, 0, 0, 10, 260, 40], width: 20, height: 10 },
            ],
          };
        },
      };
    }
    return {
      async getTextContent() {
        return {
          items: [
            { str: "第二章 时间意识", transform: [18, 0, 0, 18, 50, 760], width: 160, height: 18 },
            { str: "滞留与前摄共同构成了活生生的当下。", transform: [12, 0, 0, 12, 50, 720], width: 220, height: 12 },
            { str: "2", transform: [10, 0, 0, 10, 260, 40], width: 8, height: 10 },
          ],
        };
      },
    };
  },
  async destroy() {},
});

class MockTAbstractFile {
  constructor(p) {
    this.path = p;
    this.name = p.split("/").pop() || p;
    const dot = this.name.lastIndexOf(".");
    this.extension = dot >= 0 ? this.name.slice(dot + 1) : "";
  }
}

class MockTFile extends MockTAbstractFile {
  constructor(p, data) {
    super(p);
    this.data = data;
    const byteLen =
      typeof data === "string" ? Buffer.byteLength(data, "utf8") : data.byteLength;
    this.stat = { size: byteLen, ctime: Date.now(), mtime: Date.now() };
  }
}

class MockTFolder extends MockTAbstractFile {
  constructor(p) {
    super(p);
    this.children = [];
  }
}

class MockVault {
  constructor() {
    this.entries = new Map();
  }
  getAbstractFileByPath(p) {
    return this.entries.get(p) || null;
  }
  async createFolder(p) {
    if (!this.entries.has(p)) {
      const folder = new MockTFolder(p);
      this.entries.set(p, folder);
      this._attachToParent(folder);
    }
  }
  async create(p, content) {
    const file = new MockTFile(p, content);
    this.entries.set(p, file);
    this._attachToParent(file);
    return file;
  }
  async modify(file, content) {
    file.data = content;
    file.stat.size = Buffer.byteLength(content, "utf8");
  }
  async createBinary(p, data) {
    const file = new MockTFile(p, data);
    this.entries.set(p, file);
    this._attachToParent(file);
    return file;
  }
  async modifyBinary(file, data) {
    file.data = data;
    file.stat.size = data.byteLength;
  }
  async read(file) {
    return typeof file.data === "string" ? file.data : "";
  }
  async readBinary(file) {
    return file.data;
  }
  async delete(file) {
    this.entries.delete(file.path);
    const parentPath = file.path.includes("/")
      ? file.path.slice(0, file.path.lastIndexOf("/"))
      : "";
    const parent = this.entries.get(parentPath);
    if (parent instanceof MockTFolder) {
      parent.children = parent.children.filter((c) => c !== file);
    }
  }
  _attachToParent(node) {
    if (!node.path.includes("/")) return;
    const parentPath = node.path.slice(0, node.path.lastIndexOf("/"));
    const parent = this.entries.get(parentPath);
    if (parent instanceof MockTFolder && !parent.children.includes(node)) {
      parent.children.push(node);
    }
  }
}

const mockPlatform = {
  isDesktopApp: true,
  isMobileApp: false,
};

const mockObsidian = {
  Platform: mockPlatform,
  Plugin: class {
    constructor(app, manifest) {
      this.app = app;
      this.manifest = manifest;
      this._data = {};
      this._commands = [];
      this._events = [];
      this._protocols = new Map();
      this._codeBlocks = new Map();
      this._views = new Map();
    }
    async loadData() {
      return this._data;
    }
    async saveData(d) {
      this._data = JSON.parse(JSON.stringify(d));
    }
    registerView(id, creator) {
      this._views.set(id, creator);
    }
    registerEvent(ev) {
      this._events.push(ev);
    }
    addRibbonIcon() {}
    addCommand(cmd) {
      this._commands.push(cmd);
    }
    registerObsidianProtocolHandler(action, handler) {
      this._protocols.set(action, handler);
    }
    registerMarkdownCodeBlockProcessor(lang, handler) {
      this._codeBlocks.set(lang, handler);
    }
    addSettingTab() {}
  },
  ItemView: class {},
  Modal: class {
    constructor(app) {
      this.app = app;
    }
    open() {}
    close() {}
  },
  PluginSettingTab: class {
    constructor(app) {
      this.app = app;
    }
  },
  Setting: class {},
  Notice: class {
    constructor(msg) {
      this.msg = msg;
      mockNotices.push(msg);
    }
    hide() {}
  },
  TFile: MockTFile,
  TFolder: MockTFolder,
  normalizePath: (p) => p.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, ""),
  requestUrl: (opts) => mockRequestUrlHandler(opts),
  loadPdfJs: async () => ({
    getDocument: () => ({ promise: Promise.resolve(mockPdfDocumentFactory()) }),
  }),
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "obsidian") return mockObsidian;
  return origLoad.apply(this, arguments);
};

const req = Module.createRequire(import.meta.url);
const BaiduPlugin = req(path.resolve("main.js"));
const {
  types,
  convertController,
  baiduApi,
  pairing,
  cardGenerator,
  ocrClient,
  pdfConverter,
  wordConverter,
  previewView,
} = BaiduPlugin.__internals;

test("parseBaiduJson preserves 64-bit fs_id beyond Number.MAX_SAFE_INTEGER", () => {
  const raw =
    '{"errno":0,"list":[{"fs_id":999999999999999999,"server_filename":"悟真篇.pdf","isdir":0,"size":1048576}]}';
  const parsed = baiduApi.parseBaiduJson(raw);
  assert.equal(parsed.list[0].fs_id, "999999999999999999");
});

test("OAuth device code + polling + single-flight refreshAccessToken", async () => {
  const settings = {
    ...types.DEFAULT_SETTINGS,
    appKey: "test-app-key",
    secretKey: "test-secret-key",
  };
  let savedCount = 0;
  let refreshCalls = 0;

  const mockHttp = async ({ url }) => {
    if (url.includes("/oauth/2.0/device/code")) {
      return {
        status: 200,
        text: JSON.stringify({
          device_code: "dev_123",
          user_code: "ABCD1234",
          verification_url: "https://openapi.baidu.com/device",
          qrcode_url: "https://openapi.baidu.com/qr.png",
          expires_in: 300,
          interval: 5,
        }),
        arrayBuffer: new ArrayBuffer(0),
        headers: {},
      };
    }
    if (url.includes("grant_type=device_token")) {
      return {
        status: 200,
        text: JSON.stringify({
          access_token: "tok_initial",
          refresh_token: "ref_1",
          expires_in: 2592000,
        }),
        arrayBuffer: new ArrayBuffer(0),
        headers: {},
      };
    }
    if (url.includes("grant_type=refresh_token")) {
      refreshCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return {
        status: 200,
        text: JSON.stringify({
          access_token: "tok_refreshed",
          refresh_token: "ref_2",
          expires_in: 2592000,
        }),
        arrayBuffer: new ArrayBuffer(0),
        headers: {},
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const client = new baiduApi.BaiduNetdiskClient(mockHttp, {
    getSettings: () => settings,
    saveSettings: async () => {
      savedCount += 1;
    },
  });

  const dc = await client.requestDeviceCode();
  assert.equal(dc.userCode, "ABCD1234");

  const poll = await client.pollDeviceToken(dc.deviceCode);
  assert.equal(poll.status, "success");
  assert.equal(settings.accessToken, "tok_initial");
  assert.equal(savedCount, 1);

  const [t1, t2] = await Promise.all([
    client.refreshAccessToken(),
    client.refreshAccessToken(),
  ]);
  assert.equal(t1, "tok_refreshed");
  assert.equal(t2, "tok_refreshed");
  assert.equal(refreshCalls, 1);
  assert.equal(settings.refreshToken, "ref_2");
});

test("AES-256-GCM pairing code roundtrip and wrong-PIN rejection", async () => {
  const payload = {
    appKey: "my_key",
    secretKey: "my_secret",
    accessToken: "my_access",
    refreshToken: "my_refresh",
    expiresAt: 1800000000000,
    userName: "测试用户",
    vipType: 2,
  };
  const code = await pairing.exportPairingCode(payload, "202688");
  assert.ok(code.startsWith("BNL1:"));

  const restored = await pairing.importPairingCode(code, "202688");
  assert.deepEqual(restored, payload);

  await assert.rejects(() => pairing.importPairingCode(code, "000000"), /密码错误/);
});

test("parsePageRange supports ranges, Chinese commas, and rejects invalid inputs", () => {
  assert.deepEqual(pdfConverter.parsePageRange("", 4), [1, 2, 3, 4]);
  assert.deepEqual(pdfConverter.parsePageRange("全部", 3), [1, 2, 3]);
  assert.deepEqual(pdfConverter.parsePageRange("1-3，8，12-10", 15), [1, 2, 3, 8, 10, 11, 12]);
  assert.throws(() => pdfConverter.parsePageRange("99-120", 10), /无效/);
});

test("Compiled main.js E2E: protocol open, Baidu PDF -> Markdown (zero cache leftover), local PDF -> Markdown", async () => {
  const vault = new MockVault();
  const openedFiles = [];
  const openedPreviewStates = [];
  let trashedCount = 0;
  const mockApp = {
    vault,
    fileManager: {
      trashFile: async (f) => {
        trashedCount += 1;
        await vault.delete(f);
      },
    },
    workspace: {
      on: (ev, cb) => ({ ev, cb }),
      getActiveFile: () => null,
      getActiveViewOfType: () => null,
      getLeavesOfType: () => [],
      revealLeaf: async () => {},
      getLeaf: () => ({
        view: null,
        setViewState: async (vs) => {
          openedPreviewStates.push(vs);
        },
        openFile: async (f) => {
          openedFiles.push(f.path);
        },
      }),
    },
  };

  const samplePdf = new TextEncoder().encode("%PDF-1.7 胡塞尔现象学示例").buffer;
  let capturedUA = "";
  mockRequestUrlHandler = async ({ url, headers }) => {
    if (url.includes("method=filemetas")) {
      assert.ok(url.includes("fsids=[123456789012345678]"));
      return {
        status: 200,
        text: '{"errno":0,"list":[{"fs_id":123456789012345678,"path":"/现象学/胡塞尔_纯粹现象学通论.pdf","filename":"胡塞尔_纯粹现象学通论.pdf","isdir":0,"size":2048,"dlink":"https://d.pcs.baidu.com/file/mock?fid=1"}]}',
        arrayBuffer: new ArrayBuffer(0),
        headers: {},
      };
    }
    if (url.startsWith("https://d.pcs.baidu.com/file/mock")) {
      capturedUA = headers?.["User-Agent"] || "";
      return { status: 200, text: "", arrayBuffer: samplePdf, headers: {} };
    }
    throw new Error(`Unexpected mock request: ${url}`);
  };

  const plugin = new BaiduPlugin(mockApp, { id: "baidu-netdisk-library" });
  plugin._data = {
    appKey: "k",
    secretKey: "s",
    accessToken: "valid_tok",
    refreshToken: "ref_tok",
    expiresAt: Date.now() + 3600_000,
    cardFolder: "1_原典精读",
    pdfOutputFolder: "1_原典精读",
    cacheFolder: "_baidu_cache",
  };

  await plugin.onload();
  assert.ok(plugin._protocols.has("baidu-library"));
  assert.ok(plugin._codeBlocks.has("baidu-file"));
  assert.equal(plugin._commands.length, 7);
  assert.equal(plugin._events.length, 1);

  const item = {
    fsId: "123456789012345678",
    path: "/现象学/胡塞尔_纯粹现象学通论.pdf",
    name: "胡塞尔_纯粹现象学通论.pdf",
    isDir: false,
    size: 2048,
    mtime: 1700000000,
    category: 4,
  };

  // 1. Convert Baidu PDF -> Markdown with deleteTempCache=true (should leave 0 files in _baidu_cache!)
  const mdFile = await plugin.convertBaiduPdfToMarkdown(item, {
    pageRangeExpr: "1-2",
    outputFolder: "1_原典精读",
    includePageMarkers: true,
    includeToc: true,
    deleteTempCache: true,
    useVisionOcr: false,
  });
  assert.equal(capturedUA, "pan.baidu.com");
  assert.equal(plugin.cacheManager.getCacheStats().fileCount, 0);
  assert.ok(mdFile.path.startsWith("1_原典精读/胡塞尔_纯粹现象学通论"));
  assert.ok(mdFile.data.includes("## 原书目录（PDF 书签）"));
  assert.ok(mdFile.data.includes("## 第一章 意向性与还原"));
  // Verify CJK seamless join + English hyphen healing + stripped isolated page number "- 1 -"
  assert.ok(mdFile.data.includes("胡塞尔认为意识总是关于某物的意识，即意向性结构。"));
  assert.ok(mdFile.data.includes("This is phenomenology in practice."));
  assert.ok(!mdFile.data.includes("- 1 -"));
  assert.ok(mdFile.data.includes("obsidian://baidu-library?"));

  // 2. Convert a local PDF inside the vault offline
  const localPdf = await vault.createBinary("本地资料/悟真篇注疏.pdf", samplePdf);
  const localMd = await plugin.convertLocalPdfToMarkdown(localPdf, {
    pageRangeExpr: "1",
    outputFolder: "PDF转Markdown",
    includePageMarkers: true,
    includeToc: false,
    deleteTempCache: false,
    useVisionOcr: false,
  });
  assert.ok(localMd.data.includes("[[本地资料/悟真篇注疏.pdf]]"));
  assert.ok(localMd.data.includes("> **第 1 页**"));
  assert.ok(!localMd.data.includes("第二章 时间意识"));

  // 3a. Default obsidian://baidu-library protocol -> zero-download online preview (Choice 1A)
  const handler = plugin._protocols.get("baidu-library");
  await handler({
    fsid: "123456789012345678",
    path: "/现象学/胡塞尔_纯粹现象学通论.pdf",
    name: "胡塞尔_纯粹现象学通论.pdf",
    size: "2048",
  });
  assert.equal(openedPreviewStates.length, 1);
  assert.equal(openedPreviewStates[0].type, previewView.VIEW_TYPE_BAIDU_PREVIEW);
  assert.equal(plugin.cacheManager.getCacheStats().fileCount, 0);

  // 3b. Explicit mode=local -> downloads to cache & opens locally, then clear cache
  await handler({
    fsid: "123456789012345678",
    path: "/现象学/胡塞尔_纯粹现象学通论.pdf",
    name: "胡塞尔_纯粹现象学通论.pdf",
    size: "2048",
    mode: "local",
  });
  assert.equal(plugin.cacheManager.getCacheStats().fileCount, 1);
  await plugin.clearCacheWithNotice();
  assert.equal(plugin.cacheManager.getCacheStats().fileCount, 0);

  // 4. Knowledge card & directory index
  await plugin.createKnowledgeCard(item);
  assert.ok(vault.getAbstractFileByPath("1_原典精读/胡塞尔_纯粹现象学通论.md"));
  const idxMd = cardGenerator.buildDirectoryIndexMarkdown("/现象学", [item], false, "2026-12-21");
  assert.ok(idxMd.includes("资料总数：**1 份**"));
});

test("Scanned image-only PDF triggers likelyScanned warning without crashing", async () => {
  const prevFactory = mockPdfDocumentFactory;
  mockPdfDocumentFactory = () => ({
    numPages: 2,
    async getOutline() {
      return [];
    },
    async getPage() {
      return {
        async getTextContent() {
          return { items: [] };
        },
      };
    },
    async destroy() {},
  });

  try {
    const res = await pdfConverter.convertPdfBufferToMarkdown(
      new ArrayBuffer(16),
      "道藏影印本.pdf",
      {
        includePageMarkers: true,
        includeToc: true,
        stripIsolatedPageNumbers: true,
      }
    );
    assert.equal(res.likelyScanned, true);
    assert.equal(res.usedVisionOcr, false);
    assert.ok(res.markdown.includes("纯扫描影印版") || res.markdown.includes("扫描影印版"));
  } finally {
    mockPdfDocumentFactory = prevFactory;
  }
});

test("Auto-refresh retries once on errno 111 and stops on persistent failure", async () => {
  const settings = {
    ...types.DEFAULT_SETTINGS,
    appKey: "k",
    secretKey: "s",
    accessToken: "expired_tok",
    refreshToken: "ref_tok",
    expiresAt: Date.now() + 3600_000,
  };
  let metaAttempts = 0;
  const mockHttp = async ({ url }) => {
    if (url.includes("grant_type=refresh_token")) {
      return {
        status: 200,
        text: JSON.stringify({ access_token: "fresh_tok", refresh_token: "ref_tok2", expires_in: 3600 }),
        arrayBuffer: new ArrayBuffer(0),
        headers: {},
      };
    }
    if (url.includes("method=filemetas")) {
      metaAttempts += 1;
      if (metaAttempts === 1) {
        return { status: 200, text: '{"errno":111,"errmsg":"Access token expired"}', arrayBuffer: new ArrayBuffer(0), headers: {} };
      }
      return {
        status: 200,
        text: '{"errno":0,"list":[{"fs_id":555555555555555555,"path":"/内丹学/悟真篇.pdf","filename":"悟真篇.pdf","isdir":0,"size":4096,"dlink":"https://d.pcs.baidu.com/ok"}]}',
        arrayBuffer: new ArrayBuffer(0),
        headers: {},
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const client = new baiduApi.BaiduNetdiskClient(mockHttp, {
    getSettings: () => settings,
    saveSettings: async () => {},
  });

  const meta = await client.getFileMeta("555555555555555555");
  assert.equal(metaAttempts, 2);
  assert.equal(settings.accessToken, "fresh_tok");
  assert.equal(meta.fsId, "555555555555555555");
});

test("BFS scanTreeForIndex respects maxDepth and maxFiles truncation", async () => {
  const settings = {
    ...types.DEFAULT_SETTINGS,
    appKey: "k",
    secretKey: "s",
    accessToken: "tok",
    expiresAt: Date.now() + 3600_000,
  };
  const mockHttp = async ({ url }) => {
    if (url.includes("dir=%2Fsub")) {
      return {
        status: 200,
        text: '{"errno":0,"list":[{"fs_id":10000000000001,"path":"/sub/a.pdf","server_filename":"a.pdf","isdir":0,"size":100},{"fs_id":10000000000002,"path":"/sub/b.pdf","server_filename":"b.pdf","isdir":0,"size":200}]}',
        arrayBuffer: new ArrayBuffer(0),
        headers: {},
      };
    }
    return {
      status: 200,
      text: '{"errno":0,"list":[{"fs_id":10000000000000,"path":"/sub","server_filename":"sub","isdir":1,"size":0},{"fs_id":10000000000003,"path":"/root.md","server_filename":"root.md","isdir":0,"size":50}]}',
      arrayBuffer: new ArrayBuffer(0),
      headers: {},
    };
  };
  const client = new baiduApi.BaiduNetdiskClient(mockHttp, {
    getSettings: () => settings,
    saveSettings: async () => {},
  });
  const res = await client.scanTreeForIndex("/", 3, 2, undefined, 0);
  assert.equal(res.items.length, 2);
  assert.equal(res.truncated, true);
});

test("First-run onload auto-docks right sidebar cloud tab once without Cmd+P", async () => {
  const vault = new MockVault();
  let setViewCalls = 0;
  let revealCalls = 0;
  const leaves = [];
  let readyCallback = null;

  const mockApp = {
    vault,
    workspace: {
      on: (ev, cb) => ({ ev, cb }),
      onLayoutReady: (cb) => {
        readyCallback = cb;
      },
      getActiveFile: () => null,
      getLeavesOfType: () => leaves,
      getRightLeaf: () => ({
        async setViewState(state) {
          setViewCalls += 1;
          assert.equal(state.type, "baidu-netdisk-library-view");
          leaves.push({ state });
        },
      }),
      async revealLeaf() {
        revealCalls += 1;
      },
      getLeaf: () => ({ openFile: async () => {} }),
    },
  };

  const plugin = new BaiduPlugin(mockApp, { id: "baidu-netdisk-library" });
  await plugin.onload();
  assert.equal(typeof readyCallback, "function");

  // Simulate Obsidian layout ready on first install -> should auto-dock cloud tab silently
  readyCallback();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(setViewCalls, 1);
  assert.equal(plugin.settings.hasAutoOpenedSidebar, true);

  // If user closes the tab later and restarts, it should NOT force-reopen on restart
  leaves.length = 0;
  await plugin.ensureSidebarDockedOnFirstRun();
  assert.equal(setViewCalls, 1);

  // Explicit activateSidebarView (e.g. after login or clicking button) should create & reveal
  await plugin.activateSidebarView();
  assert.equal(setViewCalls, 2);
  assert.equal(revealCalls, 1);
});

/** Build a real ZIP archive (with raw deflate compression & Central Directory) for `.docx` testing */
function buildMockZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, "utf8");
    const plainBuf = Buffer.from(content, "utf8");
    const compBuf = zlib.deflateRawSync(plainBuf);

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(8, 8); // deflate
    localHdr.writeUInt32LE(compBuf.length, 18);
    localHdr.writeUInt32LE(plainBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);

    localParts.push(localHdr, nameBuf, compBuf);

    const cdHdr = Buffer.alloc(46);
    cdHdr.writeUInt32LE(0x02014b50, 0);
    cdHdr.writeUInt16LE(20, 4);
    cdHdr.writeUInt16LE(20, 6);
    cdHdr.writeUInt16LE(8, 10); // deflate
    cdHdr.writeUInt32LE(compBuf.length, 20);
    cdHdr.writeUInt32LE(plainBuf.length, 24);
    cdHdr.writeUInt16LE(nameBuf.length, 28);
    cdHdr.writeUInt32LE(offset, 42);
    cdParts.push(cdHdr, nameBuf);

    offset += localHdr.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(entries).length, 8);
  eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  const full = Buffer.concat([...localParts, cdBuf, eocd]);
  return full.buffer.slice(full.byteOffset, full.byteOffset + full.byteLength);
}

test("Word (.docx) converter handles headings, bold/italic, links, lists, tables, footnotes, and Baidu E2E", async () => {
  const docxBuf = buildMockZip({
    "word/styles.xml": `<?xml version="1.0" encoding="UTF-8"?>
      <w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:style w:type="paragraph" w:styleId="2">
          <w:name w:val="标题 1"/>
          <w:pPr><w:outlineLvl w:val="0"/></w:pPr>
        </w:style>
        <w:style w:type="paragraph" w:styleId="Quote">
          <w:name w:val="引用"/>
        </w:style>
      </w:styles>`,
    "word/numbering.xml": `<?xml version="1.0" encoding="UTF-8"?>
      <w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:abstractNum w:abstractNumId="1">
          <w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl>
        </w:abstractNum>
        <w:abstractNum w:abstractNumId="2">
          <w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>
        </w:abstractNum>
        <w:num w:numId="10"><w:abstractNumId w:val="1"/></w:num>
        <w:num w:numId="20"><w:abstractNumId w:val="2"/></w:num>
      </w:numbering>`,
    "word/_rels/document.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId5" Target="https://example.com/ziping"/>
      </Relationships>`,
    "word/footnotes.xml": `<?xml version="1.0" encoding="UTF-8"?>
      <w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:footnote w:id="1">
          <w:p><w:r><w:t>出自沈孝瞻《子平真诠》卷一。</w:t></w:r></w:p>
        </w:footnote>
      </w:footnotes>`,
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
                  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <w:body>
          <w:p><w:pPr><w:pStyle w:val="2"/></w:pPr><w:r><w:t>第一章 八字格局总论</w:t></w:r></w:p>
          <w:p>
            <w:r><w:rPr><w:b/></w:rPr><w:t>月令</w:t></w:r>
            <w:r><w:t>为提纲，兼看</w:t></w:r>
            <w:r><w:rPr><w:i/></w:rPr><w:t>十神</w:t></w:r>
            <w:r><w:t>配合</w:t></w:r>
            <w:r><w:footnoteReference w:id="1"/></w:r>
            <w:r><w:t>，详见</w:t></w:r>
            <w:hyperlink r:id="rId5"><w:r><w:t>参考原典</w:t></w:r></w:hyperlink>
          </w:p>
          <w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr><w:r><w:t>八字用神，专求月令。</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="10"/></w:numPr></w:pPr><w:r><w:t>正官格</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="10"/></w:numPr></w:pPr><w:r><w:t>财格</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="20"/></w:numPr></w:pPr><w:r><w:t>先看月令</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="20"/></w:numPr></w:pPr><w:r><w:t>再看顺逆</w:t></w:r></w:p>
          <w:tbl>
            <w:tr><w:tc><w:p><w:r><w:t>天干</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>五行</w:t></w:r></w:p></w:tc></w:tr>
            <w:tr><w:tc><w:p><w:r><w:t>甲乙</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>木</w:t></w:r></w:p></w:tc></w:tr>
          </w:tbl>
        </w:body>
      </w:document>`,
  });

  const vault = new MockVault();
  const openedFiles = [];
  const mockApp = {
    vault,
    workspace: {
      on: (ev, cb) => ({ ev, cb }),
      getActiveFile: () => null,
      getLeavesOfType: () => [],
      getLeaf: () => ({ openFile: async (f) => openedFiles.push(f.path) }),
    },
  };

  mockRequestUrlHandler = async ({ url }) => {
    if (url.includes("method=filemetas")) {
      return {
        status: 200,
        text: '{"errno":0,"list":[{"fs_id":888888888888888888,"path":"/八字/子平真诠讲义.docx","filename":"子平真诠讲义.docx","isdir":0,"size":4096,"dlink":"https://d.pcs.baidu.com/word/mock"}]}',
        arrayBuffer: new ArrayBuffer(0),
        headers: {},
      };
    }
    if (url.startsWith("https://d.pcs.baidu.com/word/mock")) {
      return { status: 200, text: "", arrayBuffer: docxBuf, headers: {} };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const plugin = new BaiduPlugin(mockApp, { id: "baidu-netdisk-library" });
  plugin._data = {
    appKey: "k",
    secretKey: "s",
    accessToken: "tok",
    refreshToken: "ref",
    expiresAt: Date.now() + 3600_000,
  };
  await plugin.onload();

  const progressEvents = [];
  const controller = new convertController.ConvertTaskController();
  const saved = await plugin.convertBaiduWordToMarkdown(
    {
      fsId: "888888888888888888",
      path: "/八字/子平真诠讲义.docx",
      name: "子平真诠讲义.docx",
      isDir: false,
      size: 4096,
      mtime: 1700000000,
      category: 4,
    },
    { outputFolder: "Word转Markdown", includeFootnotes: true, deleteTempCache: true },
    controller,
    (info) => progressEvents.push(info)
  );

  assert.equal(plugin.cacheManager.getCacheStats().fileCount, 0);
  assert.ok(progressEvents.some((p) => p.percent === 100));
  assert.ok(saved.data.includes("# 第一章 八字格局总论"));
  assert.ok(saved.data.includes("**月令**为提纲，兼看*十神*配合[^1]，详见[参考原典](https://example.com/ziping)"));
  assert.ok(saved.data.includes("> 八字用神，专求月令。"));
  assert.ok(saved.data.includes("- 正官格\n- 财格"));
  assert.ok(saved.data.includes("1. 先看月令\n2. 再看顺逆"));
  assert.ok(saved.data.includes("| 天干 | 五行 |\n| --- | --- |\n| 甲乙 | 木 |"));
  assert.ok(saved.data.includes("[^1]: 出自沈孝瞻《子平真诠》卷一。"));
  assert.ok(saved.data.includes("obsidian://baidu-library?"));

  // Legacy binary .doc should raise friendly Chinese guidance error
  const legacyDoc = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]).buffer;
  await assert.rejects(
    () => wordConverter.convertDocxBufferToMarkdown(legacyDoc, "旧笔记.doc"),
    /另存为 \.docx/
  );
});

test("ConvertTaskController supports mid-conversion pause/resume and immediate cancel during slow download", async () => {
  // 1. Pause & Resume mid-PDF conversion
  const ctrl = new convertController.ConvertTaskController();
  let pausedAtPage1 = false;
  let resumedDone = false;

  const pdfPromise = pdfConverter.convertPdfBufferToMarkdown(
    new ArrayBuffer(16),
    "暂停测试.pdf",
    {
      includePageMarkers: true,
      includeToc: false,
      stripIsolatedPageNumbers: true,
      controller: ctrl,
      onProgressInfo: (info) => {
        if (info.detail && info.detail.includes("第 1 / 2 页") && !pausedAtPage1) {
          pausedAtPage1 = true;
          ctrl.pause();
          setTimeout(() => {
            assert.equal(resumedDone, false);
            assert.equal(ctrl.isPaused(), true);
            ctrl.resume();
          }, 30);
        }
      },
    }
  );

  const res = await pdfPromise;
  resumedDone = true;
  assert.equal(pausedAtPage1, true);
  assert.equal(res.convertedPages, 2);

  // 2. Immediate cancel during slow network download (must NOT wait for slow download or write file)
  const vault = new MockVault();
  const mockApp = {
    vault,
    workspace: {
      on: (ev, cb) => ({ ev, cb }),
      getActiveFile: () => null,
      getLeavesOfType: () => [],
      getLeaf: () => ({ openFile: async () => {} }),
    },
  };
  mockRequestUrlHandler = async () => {
    await new Promise((r) => setTimeout(r, 5000).unref());
    return { status: 200, text: "{}", arrayBuffer: new ArrayBuffer(0), headers: {} };
  };

  const plugin = new BaiduPlugin(mockApp, { id: "baidu-netdisk-library" });
  plugin._data = {
    appKey: "k",
    secretKey: "s",
    accessToken: "tok",
    expiresAt: Date.now() + 3600_000,
  };
  await plugin.onload();

  const cancelCtrl = new convertController.ConvertTaskController();
  setTimeout(() => cancelCtrl.cancel(), 20);
  const t0 = Date.now();
  await assert.rejects(
    () =>
      plugin.convertBaiduPdfToMarkdown(
        {
          fsId: "999",
          path: "/八字/超大书.pdf",
          name: "超大书.pdf",
          isDir: false,
          size: 99_000_000,
          mtime: 0,
          category: 4,
        },
        {
          pageRangeExpr: "1-5",
          outputFolder: "PDF转Markdown",
          includePageMarkers: true,
          includeToc: true,
          deleteTempCache: true,
          useVisionOcr: false,
        },
        cancelCtrl
      ),
    (err) => err instanceof convertController.ConvertCancelledError
  );
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 1000, `Cancel should abort immediately, took ${elapsed}ms`);
  assert.equal(vault.entries.size, 0);
});

test("online preview helpers: UA cleanup, crop clamping, title inference, and directory URLs", () => {
  const macUa = previewView.buildCleanChromeUserAgent({ isMacOS: true });
  assert.ok(!/Obsidian|Electron/i.test(macUa));
  assert.ok(macUa.includes("Macintosh") && macUa.includes("Chrome/"));

  const winUa = previewView.buildCleanChromeUserAgent({ isWin: true });
  assert.ok(winUa.includes("Windows NT 10.0") && winUa.includes("Chrome/"));

  // Reject tiny accidental clicks
  assert.equal(previewView.normalizeCropRect(10, 10, 18, 15, 800, 600), null);
  // Reverse drag + out-of-bounds clamping
  const rect = previewView.normalizeCropRect(300.6, 200.4, -20, 45.2, 800, 600);
  assert.deepEqual(rect, { x: 0, y: 45, width: 301, height: 155 });

  // Infer title when user opens another PDF inside Baidu Web
  const book1 = previewView.inferBookTitleFromPreview(
    { name: "滴天髓阐微.pdf", path: "/八字/滴天髓阐微.pdf" },
    "渊海子平.pdf - 百度网盘"
  );
  assert.equal(book1, "渊海子平");

  const book2 = previewView.inferBookTitleFromPreview(
    { name: "滴天髓阐微.pdf", path: "/八字/滴天髓阐微.pdf" },
    "百度网盘-全部文件"
  );
  assert.equal(book2, "滴天髓阐微");

  // Directory vs file URL
  assert.equal(
    cardGenerator.buildBaiduWebUrl("/八字/滴天髓阐微.pdf"),
    "https://pan.baidu.com/disk/main#/index?category=all&path=%2F%E5%85%AB%E5%AD%97"
  );
  assert.equal(
    cardGenerator.buildBaiduWebUrl("/八字", true),
    "https://pan.baidu.com/disk/main#/index?category=all&path=%2F%E5%85%AB%E5%AD%97"
  );

  // Guest helper script safely embeds target filename and stays scoped to Baidu hosts
  const script = previewView.buildWebviewHelperScript('滴天髓"测试".pdf');
  assert.ok(script.includes("pan|yun"));
  assert.ok(script.includes('\\"测试\\"'));
});

test("openOnlinePreview defaults to zero-download Desktop tab and graceful Mobile browser fallback", async () => {
  const vault = new MockVault();
  const openedTabs = [];
  const previewLeaf = {
    view: null,
    async setViewState(vs) {
      openedTabs.push(vs);
    },
    async openFile() {},
  };
  let revealed = 0;

  const mockApp = {
    vault,
    workspace: {
      on: (ev, cb) => ({ ev, cb }),
      getActiveFile: () => null,
      getActiveViewOfType: () => null,
      getLeavesOfType: () => [],
      getLeaf: () => previewLeaf,
      revealLeaf: async () => {
        revealed += 1;
      },
    },
  };

  const plugin = new BaiduPlugin(mockApp, { id: "baidu-netdisk-library" });
  await plugin.onload();
  assert.ok(plugin._views.has(previewView.VIEW_TYPE_BAIDU_PREVIEW));
  assert.ok(plugin._commands.some((c) => c.id === "capture-online-preview-excerpt"));

  const samplePdf = {
    fsId: "8888",
    path: "/八字/滴天髓阐微.pdf",
    name: "滴天髓阐微.pdf",
    isDir: false,
    size: 12_000_000,
    mtime: 0,
    category: 4,
  };

  // Desktop: opens embedded online preview tab without touching vault cache
  mockPlatform.isDesktopApp = true;
  await plugin.openOnlinePreview(samplePdf);
  assert.equal(openedTabs.length, 1);
  assert.equal(openedTabs[0].type, previewView.VIEW_TYPE_BAIDU_PREVIEW);
  assert.equal(revealed, 1);
  assert.equal(vault.entries.size, 0);

  // Mobile: falls back cleanly to opening Baidu Web URL in external browser
  mockPlatform.isDesktopApp = false;
  const externalUrls = [];
  const prevWindow = globalThis.window;
  globalThis.window = {
    open: (url) => externalUrls.push(url),
  };
  try {
    await plugin.openOnlinePreview(samplePdf);
    assert.equal(externalUrls.length, 1);
    assert.ok(externalUrls[0].startsWith("https://pan.baidu.com/disk/main"));
    assert.equal(vault.entries.size, 0);
  } finally {
    globalThis.window = prevWindow;
    mockPlatform.isDesktopApp = true;
  }
});

test("shared Vision OCR client decodes data URLs, handles string/array responses, and strips fences", async () => {
  const sampleDataUrl = "data:image/png;base64,iVBORw0KGgo=";
  const decoded = ocrClient.dataUrlToUint8Array(sampleDataUrl);
  assert.equal(decoded.mime, "image/png");
  assert.deepEqual(Array.from(decoded.bytes.slice(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

  // 1. Excerpt mode with markdown fence + array content
  const text1 = await ocrClient.recognizeImageDataUrl(
    sampleDataUrl,
    {
      endpoint: "https://api.example.com/v1",
      apiKey: "sk-test",
      model: "vision-test",
      http: async (opts) => {
        assert.equal(opts.url, "https://api.example.com/v1/chat/completions");
        return {
          status: 200,
          text: JSON.stringify({
            choices: [
              {
                message: {
                  content: [{ type: "text", text: "```markdown\n天道有常，不为尧存。\n```" }],
                },
              },
            ],
          }),
          arrayBuffer: new ArrayBuffer(0),
          headers: {},
        };
      },
    },
    "excerpt"
  );
  assert.equal(text1, "天道有常，不为尧存。");

  // 2. HTTP error surfaces cleanly
  await assert.rejects(
    () =>
      ocrClient.recognizeImageDataUrl(
        sampleDataUrl,
        {
          endpoint: "https://api.example.com/v1",
          apiKey: "bad",
          model: "vision-test",
          http: async () => ({
            status: 401,
            text: "Unauthorized",
            arrayBuffer: new ArrayBuffer(0),
            headers: {},
          }),
        },
        "excerpt"
      ),
    /HTTP 401/
  );
});

test("saveExcerptToVault appends text-only by default (3A), supports opt-in image & standalone cards", async () => {
  const vault = new MockVault();
  const openedFiles = [];
  const mockApp = {
    vault,
    workspace: {
      on: (ev, cb) => ({ ev, cb }),
      getActiveFile: () => null,
      getActiveViewOfType: () => null,
      getLeavesOfType: () => [],
      getLeaf: () => ({
        openFile: async (f) => {
          openedFiles.push(f.path);
        },
      }),
    },
  };

  const plugin = new BaiduPlugin(mockApp, { id: "baidu-netdisk-library" });
  await plugin.onload();

  const bookItem = {
    fsId: "666666",
    path: "/八字/滴天髓阐微.pdf",
    name: "滴天髓阐微.pdf",
    isDir: false,
    size: 8_388_608,
    mtime: 0,
    category: 4,
  };
  const tinyPngDataUrl = "data:image/png;base64,iVBORw0KGgo=";

  // 1. Default Choice 3A: saveImage=false -> creates book card, strips "- " placeholder, saves NO image file
  const card1 = await plugin.saveExcerptToVault(bookItem, {
    bookTitle: "滴天髓阐微",
    excerptText: "欲识三元万法宗，先观帝载与神功。",
    noteText: "总纲第一句，强调天地气机。",
    pageLabel: "P.12",
    mode: "append",
    saveImage: false,
    imageDataUrl: tinyPngDataUrl,
    openCardAfterSave: false,
  });

  assert.equal(card1.path, "网盘资料卡/滴天髓阐微.md");
  assert.equal(openedFiles.length, 0);
  const md1 = await vault.read(card1);
  assert.ok(md1.includes("### 📌 摘录 · P.12"));
  assert.ok(md1.includes("> 欲识三元万法宗，先观帝载与神功。"));
  assert.ok(md1.includes("总纲第一句，强调天地气机。"));
  assert.ok(!md1.includes("![["));
  assert.ok(!md1.includes("## 关键摘录与页码\n- "));
  // Verify NO screenshot file was written to vault (protects iCloud!)
  const pngFilesBefore = Array.from(vault.entries.keys()).filter((k) => k.endsWith(".png"));
  assert.equal(pngFilesBefore.length, 0);

  // 2. Append second excerpt WITH opt-in screenshot enabled -> saves PNG into excerptImageFolder & links it
  const card2 = await plugin.saveExcerptToVault(bookItem, {
    bookTitle: "滴天髓阐微",
    excerptText: "阳乘阳位阳气昌，最要行程安顿。",
    noteText: "重要格局图解",
    pageLabel: "P.28",
    mode: "append",
    saveImage: true,
    imageDataUrl: tinyPngDataUrl,
    openCardAfterSave: true,
  });

  assert.equal(card2.path, "网盘资料卡/滴天髓阐微.md");
  assert.deepEqual(openedFiles, ["网盘资料卡/滴天髓阐微.md"]);
  const md2 = await vault.read(card2);
  // Both excerpts remain in order, before "## 我的理解与思考"
  const idx1 = md2.indexOf("P.12");
  const idx2 = md2.indexOf("P.28");
  const idxThink = md2.indexOf("## 我的理解与思考");
  assert.ok(idx1 > 0 && idx2 > idx1 && idxThink > idx2);
  assert.ok(md2.includes("![[网盘资料卡/摘录配图/滴天髓阐微_P.28_"));

  const pngFilesAfter = Array.from(vault.entries.keys()).filter((k) => k.endsWith(".png"));
  assert.equal(pngFilesAfter.length, 1);

  // 3. Standalone excerpt card links back to parent book card [[滴天髓阐微]]
  const standalone = await plugin.saveExcerptToVault(bookItem, {
    bookTitle: "滴天髓阐微",
    excerptText: "五阳从气不从势，五阴从势无情义。",
    noteText: "阴阳日主从格之别",
    pageLabel: "P.45",
    mode: "standalone",
    saveImage: false,
    imageDataUrl: tinyPngDataUrl,
    openCardAfterSave: false,
  });

  assert.equal(standalone.path, "网盘资料卡/滴天髓阐微_摘录_P.45.md");
  const standaloneMd = await vault.read(standalone);
  assert.ok(standaloneMd.includes("[[滴天髓阐微]]"));
  assert.ok(standaloneMd.includes("> 五阳从气不从势，五阴从势无情义。"));
  assert.ok(standaloneMd.includes("obsidian://baidu-library?"));
});



