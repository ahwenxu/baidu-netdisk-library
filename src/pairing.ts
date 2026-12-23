import { PairingPayload } from "./types";

const PAIRING_PREFIX = "BNL1:";
const PBKDF2_ITERATIONS = 150000;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(pin: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(pin),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

/**
 * Encrypt Baidu OAuth credentials into a single portable pairing string (`BNL1:...`)
 * using standard Web Crypto AES-256-GCM so mobile/iPad Obsidian can connect in 10 seconds.
 */
export async function exportPairingCode(payload: PairingPayload, pin: string): Promise<string> {
  const cleanPin = pin.trim();
  if (cleanPin.length < 4) {
    throw new Error("临时配对密码至少需要 4 位字符");
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(cleanPin, salt);
  const plainBytes = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    plainBytes
  );
  const cipherBytes = new Uint8Array(cipherBuf);
  const packed = new Uint8Array(salt.length + iv.length + cipherBytes.length);
  packed.set(salt, 0);
  packed.set(iv, salt.length);
  packed.set(cipherBytes, salt.length + iv.length);
  return PAIRING_PREFIX + bytesToBase64Url(packed);
}

export async function importPairingCode(code: string, pin: string): Promise<PairingPayload> {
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

  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      cipherBytes
    );
  } catch {
    throw new Error("配对密码错误或配对码已损坏，请核对后重试");
  }

  const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as PairingPayload;
  if (!parsed.appKey || !parsed.accessToken) {
    throw new Error("配对码内容缺少必要授权信息");
  }
  return parsed;
}
