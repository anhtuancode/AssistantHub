/**
 * StorageService (ES Module)
 * Hợp nhất cấu hình vào chrome.storage.local, tự động migrate từ localStorage,
 * và mã hóa AI API Keys bằng Web Crypto API (AES-GCM 256-bit).
 */

export const STORAGE_KEYS = {
  LMS_CONFIG: 'mindx_lms_config',
  AI_CONFIG: 'mindx_gemini_config',
  COMMENT_STYLE: 'commentStyleConfig',
  MODELS_BY_PROVIDER: 'mindx_ai_models_by_provider',
  MIGRATED_FLAG: 'mindx_storage_migrated_v1',
  CRYPTO_KEY_JWK: 'mindx_crypto_key_v1'
};

const ENC_PREFIX = 'enc:v1:';
const MIGRATE_LIST = [
  STORAGE_KEYS.LMS_CONFIG,
  STORAGE_KEYS.AI_CONFIG,
  STORAGE_KEYS.COMMENT_STYLE,
  STORAGE_KEYS.MODELS_BY_PROVIDER,
  'mindx_teacher_name',
  'mindx_zalo_class_code',
  'mindx_active_class_code',
  'mindx_studentbook_overrides',
  'mindx_curriculum_overrides',
  'mindx_short_url_cache'
];

let cachedCryptoKey = null;

function getSubtleCrypto() {
  const c = (typeof globalThis !== 'undefined' && globalThis.crypto) || (typeof window !== 'undefined' && window.crypto);
  return c && c.subtle ? { cryptoObj: c, subtle: c.subtle } : null;
}

function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i++) {
    bin += String.fromCharCode(arr[i]);
  }
  if (typeof btoa === 'function') return btoa(bin);
  return Buffer.from(arr).toString('base64');
}

function base64ToBytes(b64) {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

export async function chromeStorageGet(key) {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      const res = await chrome.storage.local.get(key);
      return res ? res[key] : undefined;
    }
  } catch (_) {}
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(key);
      if (raw === null) return undefined;
      try { return JSON.parse(raw); } catch { return raw; }
    }
  } catch (_) {}
  return undefined;
}

export async function chromeStorageSet(key, value) {
  let savedToChrome = false;
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ [key]: value });
      savedToChrome = true;
    }
  } catch (_) {}
  if (!savedToChrome) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
      }
    } catch (_) {}
  }
}

async function getOrCreateAesKey() {
  if (cachedCryptoKey) return cachedCryptoKey;
  const ctx = getSubtleCrypto();
  if (!ctx) return null;

  const existingJwk = await chromeStorageGet(STORAGE_KEYS.CRYPTO_KEY_JWK);
  if (existingJwk && typeof existingJwk === 'object') {
    try {
      cachedCryptoKey = await ctx.subtle.importKey(
        'jwk',
        existingJwk,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
      return cachedCryptoKey;
    } catch (_) {}
  }

  const key = await ctx.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const jwk = await ctx.subtle.exportKey('jwk', key);
  await chromeStorageSet(STORAGE_KEYS.CRYPTO_KEY_JWK, jwk);

  cachedCryptoKey = await ctx.subtle.importKey(
    'jwk',
    jwk,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  return cachedCryptoKey;
}

export async function encryptSecret(plainText) {
  const str = String(plainText || '');
  if (!str) return '';
  if (str.startsWith(ENC_PREFIX)) return str;

  const ctx = getSubtleCrypto();
  const key = await getOrCreateAesKey();
  if (!ctx || !key) return str;

  const iv = ctx.cryptoObj.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(str);
  const cipherBuf = await ctx.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  return `${ENC_PREFIX}${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(cipherBuf))}`;
}

export async function decryptSecret(cipherText) {
  const str = String(cipherText || '');
  if (!str) return '';
  if (!str.startsWith(ENC_PREFIX)) return str;

  const body = str.slice(ENC_PREFIX.length);
  const colonIdx = body.indexOf(':');
  if (colonIdx <= 0) return '';

  const ivB64 = body.slice(0, colonIdx);
  const dataB64 = body.slice(colonIdx + 1);

  const ctx = getSubtleCrypto();
  const key = await getOrCreateAesKey();
  if (!ctx || !key) return '';

  try {
    const iv = base64ToBytes(ivB64);
    const cipherBytes = base64ToBytes(dataB64);
    const plainBuf = await ctx.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
    return new TextDecoder().decode(plainBuf);
  } catch (_) {
    return '';
  }
}

export async function saveLmsConfig(config = {}) {
  const payload = {
    url: config.url || 'https://lms.mindx.edu.vn',
    email: config.email || '',
    name: config.name || '',
    pass: ''
  };
  await chromeStorageSet(STORAGE_KEYS.LMS_CONFIG, payload);
  return payload;
}

export async function loadLmsConfig() {
  let raw = await chromeStorageGet(STORAGE_KEYS.LMS_CONFIG);
  if (!raw && typeof localStorage !== 'undefined') {
    try {
      const ls = localStorage.getItem(STORAGE_KEYS.LMS_CONFIG);
      if (ls) raw = JSON.parse(ls);
    } catch (_) {}
  }
  if (!raw || typeof raw !== 'object') return null;

  if (raw.pass) await chromeStorageSet(STORAGE_KEYS.LMS_CONFIG, { ...raw, pass: '' });
  try { localStorage.removeItem(STORAGE_KEYS.LMS_CONFIG); } catch (_) {}
  return {
    url: raw.url || 'https://lms.mindx.edu.vn',
    email: raw.email || '',
    name: raw.name || '',
    pass: ''
  };
}

export async function saveAiConfig(config = {}) {
  const activeProvider = config.provider || 'gemini';
  const rawKeys = config.apiKeys || {};
  const encKeys = {};
  for (const [prov, val] of Object.entries(rawKeys)) {
    encKeys[prov] = await encryptSecret(val || '');
  }
  const encMainKey = await encryptSecret(config.key || rawKeys[activeProvider] || '');

  const payload = {
    provider: activeProvider,
    key: encMainKey,
    model: config.model || 'auto',
    apiKeys: encKeys,
    models: config.models || {}
  };
  await chromeStorageSet(STORAGE_KEYS.AI_CONFIG, payload);
  return payload;
}

export async function loadAiConfig() {
  let raw = await chromeStorageGet(STORAGE_KEYS.AI_CONFIG);
  if (!raw && typeof localStorage !== 'undefined') {
    try {
      const ls = localStorage.getItem(STORAGE_KEYS.AI_CONFIG);
      if (ls) raw = JSON.parse(ls);
    } catch (_) {}
  }
  if (!raw || typeof raw !== 'object') return null;

  const plainKeys = {};
  if (raw.apiKeys && typeof raw.apiKeys === 'object') {
    for (const [prov, val] of Object.entries(raw.apiKeys)) {
      plainKeys[prov] = await decryptSecret(val || '');
    }
  }
  const plainMainKey = await decryptSecret(raw.key || '');
  return {
    provider: raw.provider || 'gemini',
    key: plainMainKey,
    model: raw.model || 'auto',
    apiKeys: plainKeys,
    models: raw.models || {}
  };
}

export async function migrateFromLocalStorageOnce() {
  const alreadyMigrated = await chromeStorageGet(STORAGE_KEYS.MIGRATED_FLAG);
  if (alreadyMigrated === true) return false;
  if (typeof localStorage === 'undefined') {
    await chromeStorageSet(STORAGE_KEYS.MIGRATED_FLAG, true);
    return false;
  }

  let migratedAny = false;
  for (const key of MIGRATE_LIST) {
    try {
      const lsRaw = localStorage.getItem(key);
      if (lsRaw === null || lsRaw === undefined) continue;
      let parsed = lsRaw;
      try { parsed = JSON.parse(lsRaw); } catch (_) {}

      const existing = await chromeStorageGet(key);
      if (existing === undefined) {
        if (key === STORAGE_KEYS.LMS_CONFIG && parsed && typeof parsed === 'object') {
          await saveLmsConfig(parsed);
          localStorage.removeItem(key);
        } else if (key === STORAGE_KEYS.AI_CONFIG && parsed && typeof parsed === 'object') {
          await saveAiConfig(parsed);
          localStorage.removeItem(key);
        } else {
          await chromeStorageSet(key, parsed);
        }
        migratedAny = true;
      }
    } catch (_) {}
  }

  await chromeStorageSet(STORAGE_KEYS.MIGRATED_FLAG, true);
  return migratedAny;
}
