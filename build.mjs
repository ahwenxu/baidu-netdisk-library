#!/usr/bin/env node
/**
 * Zero-dependency bundler for Obsidian plugin `main.js` using Node 22's built-in
 * `module.stripTypeScriptTypes`. Produces a clean, mobile-safe CommonJS bundle
 * requiring ONLY `"obsidian"`.
 */
import fs from "node:fs";
import path from "node:path";
import { stripTypeScriptTypes } from "node:module";

const ROOT = process.cwd();
const MODULE_ORDER = [
  "types",
  "convert-controller",
  "baidu-api",
  "pairing",
  "card-generator",
  "ocr-client",
  "pdf-converter",
  "word-converter",
  "cache-manager",
  "modals",
  "preview-view",
  "sidebar-view",
  "settings-tab",
  "main",
];

function esmToCjs(code) {
  let out = code;

  // Strip `import type ...` remnants if any
  out = out.replace(/^\s*import\s+type\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "");

  // Convert named imports: `import { a, b as c } from "mod";`
  out = out.replace(
    /^\s*import\s*\{([\s\S]*?)\}\s*from\s*["']([^"']+)["'];?/gm,
    (_m, specifiers, mod) => {
      const cleaned = specifiers
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => s.replace(/\s+as\s+/, ": "))
        .join(", ");
      return `const { ${cleaned} } = require("${mod}");`;
    }
  );

  // Convert default imports: `import Foo from "mod";`
  out = out.replace(
    /^\s*import\s+([A-Za-z_$][\w$]*)\s+from\s*["']([^"']+)["'];?/gm,
    (_m, name, mod) => `const ${name} = require("${mod}").default || require("${mod}");`
  );

  const namedExports = [];
  let defaultExportName = null;

  // `export default class Foo ...`
  out = out.replace(
    /^\s*export\s+default\s+class\s+([A-Za-z_$][\w$]*)/gm,
    (_m, name) => {
      defaultExportName = name;
      return `class ${name}`;
    }
  );

  // `export class Foo`
  out = out.replace(
    /^\s*export\s+class\s+([A-Za-z_$][\w$]*)/gm,
    (_m, name) => {
      namedExports.push(name);
      return `class ${name}`;
    }
  );

  // `export async function foo` / `export function foo`
  out = out.replace(
    /^\s*export\s+(async\s+)?function\s+([A-Za-z_$][\w$]*)/gm,
    (_m, asyncKw, name) => {
      namedExports.push(name);
      return `${asyncKw || ""}function ${name}`;
    }
  );

  // `export const|let|var foo`
  out = out.replace(
    /^\s*export\s+(const|let|var)\s+([A-Za-z_$][\w$]*)/gm,
    (_m, kw, name) => {
      namedExports.push(name);
      return `${kw} ${name}`;
    }
  );

  const exportLines = [];
  for (const name of namedExports) {
    exportLines.push(`exports.${name} = ${name};`);
  }
  if (defaultExportName) {
    exportLines.push(`exports.default = ${defaultExportName};`);
    exportLines.push(`module.exports = ${defaultExportName};`);
  }

  return `${out.trim()}\n\n${exportLines.join("\n")}\n`;
}

const chunks = [];
chunks.push(`/*
 * Baidu Netdisk Library (百度网盘资料库) — Obsidian Plugin v1.0.0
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
`);

for (const modName of MODULE_ORDER) {
  const tsPath = path.join(ROOT, "src", `${modName}.ts`);
  const tsSource = fs.readFileSync(tsPath, "utf8");
  const jsSource = stripTypeScriptTypes(tsSource, { mode: "transform" });
  const cjsBody = esmToCjs(jsSource);
  chunks.push(`__factories[${JSON.stringify(modName)}] = function(exports, require, module) {\n${cjsBody}\n};\n`);
}

chunks.push(`const __entry = __require("main");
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
`);

const outPath = path.join(ROOT, "main.js");
fs.writeFileSync(outPath, chunks.join("\n"), "utf8");
const sizeKB = (fs.statSync(outPath).size / 1024).toFixed(1);
console.log(`[BUILD OK] Wrote ${outPath} (${sizeKB} KB, ${MODULE_ORDER.length} modules)`);
