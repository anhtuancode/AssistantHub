import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_SCHEMA_VERSION,
  exportPreferencesSnapshot,
  validateBackupPayload,
  restorePreferencesSnapshot,
  collectStorageStats,
  formatDiagnosticsReport,
  isForbiddenSecretKey,
  redactSensitiveText
} from '../../js/services/backupService.js';
import { decryptSecret, encryptSecret, STORAGE_KEYS } from '../../js/services/storageService.js';

function createMockLocalStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    _dump() { return Object.fromEntries(map.entries()); }
  };
}

test('backupService chỉ xuất allowlist cài đặt không nhạy cảm và tuyệt đối bỏ qua secret keys', async () => {
  const ls = createMockLocalStorage({
    mindx_teacher_name: 'Thầy Tuấn',
    mindx_deep_comment_mode: '1',
    'hub-nav-mode': 'sidebar',
    mindx_classes_view_mode: 'priority',
    mindx_curriculum_overrides: JSON.stringify({ ROB: { 1: { title: 'Custom' } } }),
    mindx_studentbook_overrides: JSON.stringify({ ROB: 'https://example.com' }),
    mindx_gemini_config: JSON.stringify({ apiKeys: { gemini: 'AIzaSySecretKey1234567890' } }),
    mindx_lms_jwt_session: JSON.stringify({ token: 'eyJhbGciOiJIUzI1NiJ9.aaa.bbb' }),
    mindx_crypto_key_v1: '{"k":"secret"}'
  });

  const snapshot = await exportPreferencesSnapshot({
    localStorageObj: ls,
    loadCommentStyle: async () => ({
      mode: 'custom',
      customCriteria: 'Thái độ, Tư duy',
      outputFormat: 'bullets',
      itemLength: 'balanced'
    }),
    appVersion: '1.5.6'
  });

  assert.equal(snapshot.schemaVersion, BACKUP_SCHEMA_VERSION);
  assert.equal(snapshot.excludesSecrets, true);
  assert.equal(snapshot.settings.mindx_teacher_name, 'Thầy Tuấn');
  assert.equal(snapshot.settings.commentStyleConfig.outputFormat, 'bullets');
  assert.deepEqual(snapshot.settings.mindx_curriculum_overrides, { ROB: { 1: { title: 'Custom' } } });
  assert.equal('mindx_gemini_config' in snapshot.settings, false);
  assert.equal('mindx_lms_jwt_session' in snapshot.settings, false);
  assert.equal('mindx_crypto_key_v1' in snapshot.settings, false);
  assert.equal(isForbiddenSecretKey('mindx_fill_journal:u1'), true);
  assert.equal(isForbiddenSecretKey('custom_api_key'), true);
  assert.equal(isForbiddenSecretKey('commentStyleConfig'), false);
});

test('backupService xác thực schema, bỏ qua khóa bí mật khi khôi phục và round-trip sạch sẽ', async () => {
  const badJson = validateBackupPayload('{invalid json');
  assert.equal(badJson.valid, false);

  const badSchema = validateBackupPayload({ schemaVersion: 99, settings: { mindx_teacher_name: 'A' } });
  assert.equal(badSchema.valid, false);

  const mixed = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    settings: {
      mindx_teacher_name: 'Cô Lan',
      mindx_deep_comment_mode: '0',
      mindx_gemini_config: { key: 'AIzaSyShouldBeIgnored' },
      unknown_key: 'skip-me',
      commentStyleConfig: {
        customCriteria: 'Tập trung, Sáng tạo',
        outputFormat: 'paragraph',
        itemLength: 'short'
      }
    }
  };
  const targetLs = createMockLocalStorage();
  const chromeWrites = [];
  let savedStyle = null;

  const restored = await restorePreferencesSnapshot(JSON.stringify(mixed), {
    localStorageObj: targetLs,
    saveCommentStyle: async (v) => { savedStyle = v; },
    chromeStorageSet: async (k, v) => { chromeWrites.push([k, v]); }
  });

  assert.equal(restored.success, true);
  assert.deepEqual(restored.skippedKeys.sort(), ['mindx_gemini_config', 'unknown_key']);
  assert.equal(targetLs.getItem('mindx_teacher_name'), 'Cô Lan');
  assert.equal(targetLs.getItem('mindx_deep_comment_mode'), '0');
  assert.equal(targetLs.getItem('mindx_gemini_config'), null);
  assert.equal(savedStyle.itemLength, 'short');
  assert.ok(chromeWrites.some(([k, v]) => k === 'mindx_teacher_name' && v === 'Cô Lan'));
});

test('collectStorageStats phân loại đúng bản nháp đã lưu, đang mở và hết hạn (>7d saved / >30d draft)', () => {
  const now = Date.UTC(2026, 11, 28);
  const day = 24 * 60 * 60 * 1000;
  const ls = createMockLocalStorage({
    'mindx_session_draft_fresh_saved': JSON.stringify({ status: 'saved', savedAt: now - 2 * day }),
    'mindx_session_draft_old_saved': JSON.stringify({ status: 'saved', savedAt: now - 9 * day }),
    'mindx_session_draft_fresh_draft': JSON.stringify({ status: 'draft', updatedAt: now - 10 * day }),
    'mindx_session_draft_old_draft': JSON.stringify({ status: 'draft', updatedAt: now - 35 * day }),
    mindx_curriculum_overrides: JSON.stringify({ ROB: {} }),
    mindx_gemini_config: '{"key":"AIzaSyDoNotReadMe123456789"}'
  });

  const stats = collectStorageStats({ localStorageObj: ls, now });
  assert.equal(stats.totalKeys, 6);
  assert.equal(stats.savedDrafts, 1);
  assert.equal(stats.activeDrafts, 1);
  assert.equal(stats.expiredDrafts, 2);
  assert.equal(stats.overrideKeys, 1);
  assert.ok(stats.approxKb > 0);
});

test('formatDiagnosticsReport che giấu toàn bộ API key, Bearer token và JWT', () => {
  const report = formatDiagnosticsReport({
    appVersion: '1.5.6',
    userAgent: 'Chrome/140',
    lmsConnected: true,
    aiProvider: 'gemini',
    aiModel: 'auto',
    storageStats: { totalKeys: 3, approxKb: 2.5, activeDrafts: 1, savedDrafts: 1, expiredDrafts: 0, overrideKeys: 1 },
    journalEntries: [{
      at: Date.UTC(2026, 11, 27, 10, 0, 0),
      classCode: 'ROB-101',
      sessionNumber: 4,
      studentName: 'Bé An',
      phase: 'SAVE',
      status: 'VERIFIED'
    }],
    logs: [
      { time: '10:00:01', level: 'ERROR', message: 'Key AIzaSyABCDEF1234567890 failed with Bearer abc.def.ghi' },
      { time: '10:00:02', level: 'INFO', message: 'JWT eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature123 and sk-proj1234567890 and gsk_abcdefghijklm' }
    ]
  });

  assert.ok(report.includes('ROB-101 B4'));
  assert.ok(report.includes('VERIFIED'));
  assert.ok(!report.includes('AIzaSyABCDEF1234567890'));
  assert.ok(!report.includes('abc.def.ghi'));
  assert.ok(!report.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.ok(!report.includes('sk-proj1234567890'));
  assert.ok(!report.includes('gsk_abcdefghijklm'));
  assert.equal(redactSensitiveText('plain safe text'), 'plain safe text');
});

test('storageService.decryptSecret trả về chuỗi rỗng an toàn khi ciphertext lỗi hoặc sai khóa', async () => {
  const mem = new Map();
  const prevChrome = globalThis.chrome;
  globalThis.chrome = {
    storage: {
      local: {
        async get(key) { return { [key]: mem.get(key) }; },
        async set(obj) { for (const [k, v] of Object.entries(obj)) mem.set(k, v); }
      }
    }
  };
  try {
    const encrypted = await encryptSecret('my-test-secret-value');
    assert.ok(encrypted.startsWith('enc:v1:'));
    assert.equal(await decryptSecret(encrypted), 'my-test-secret-value');
    assert.equal(await decryptSecret('enc:v1:bad!!!iv:bad!!!data'), '');
    assert.equal(await decryptSecret('enc:v1:AAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBBBB=='), '');
    assert.ok(mem.has(STORAGE_KEYS.CRYPTO_KEY_JWK));
  } finally {
    globalThis.chrome = prevChrome;
  }
});
