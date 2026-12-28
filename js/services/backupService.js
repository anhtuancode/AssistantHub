/**
 * BackupService (ES Module)
 * Sao lưu / khôi phục cấu hình không nhạy cảm, thống kê bộ nhớ cục bộ
 * và định dạng báo cáo chẩn đoán đã lọc bí mật.
 */

export const BACKUP_SCHEMA_VERSION = 1;

export const BACKUP_ALLOWLIST_KEYS = [
  'commentStyleConfig',
  'mindx_teacher_name',
  'mindx_curriculum_overrides',
  'mindx_studentbook_overrides',
  'mindx_deep_comment_mode',
  'hub-nav-mode',
  'mindx_classes_view_mode'
];

const ALLOWLIST_SET = new Set(BACKUP_ALLOWLIST_KEYS);
const FORBIDDEN_EXACT_KEYS = new Set([
  'mindx_gemini_config',
  'mindx_lms_config',
  'mindx_lms_jwt_session',
  'mindx_crypto_key_v1',
  'mindx_automation_logs'
]);
const FORBIDDEN_KEY_PATTERN = /key|token|secret|pass|auth|jwt|crypto|cookie|credential/i;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_CRITERIA_LENGTH = 4000;
const MAX_TEACHER_NAME_LENGTH = 120;
const CHROME_MIRROR_KEYS = new Set([
  'mindx_teacher_name',
  'mindx_curriculum_overrides',
  'mindx_studentbook_overrides'
]);

const KEY_LABELS = {
  commentStyleConfig: 'Tiêu chí nhận xét AI',
  mindx_teacher_name: 'Tên hiển thị giáo viên',
  mindx_curriculum_overrides: 'Tùy chỉnh buổi học giáo trình',
  mindx_studentbook_overrides: 'Tùy chỉnh link StudentBook',
  mindx_deep_comment_mode: 'Chế độ nhận xét chuyên sâu',
  'hub-nav-mode': 'Bố cục điều hướng',
  mindx_classes_view_mode: 'Chế độ xem danh sách lớp'
};

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function getDefaultLocalStorage() {
  return typeof localStorage !== 'undefined' ? localStorage : null;
}

export function isForbiddenSecretKey(key) {
  const name = String(key || '').trim();
  if (!name) return true;
  if (FORBIDDEN_EXACT_KEYS.has(name)) return true;
  if (name.startsWith('mindx_fill_journal:')) return true;
  return FORBIDDEN_KEY_PATTERN.test(name);
}

export function redactSensitiveText(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(/\bAIza[0-9A-Za-z_-]{10,}\b/g, '[REDACTED]')
    .replace(/\bsk-[0-9A-Za-z_-]{10,}\b/g, '[REDACTED]')
    .replace(/\bgsk_[0-9A-Za-z_-]{10,}\b/g, '[REDACTED]')
    .replace(/\bBearer\s+[0-9A-Za-z._-]+\b/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[0-9A-Za-z_-]+\.[0-9A-Za-z_-]+\.[0-9A-Za-z_-]+\b/g, '[REDACTED]');
}

export function getBackupKeyLabel(key) {
  return KEY_LABELS[key] || key;
}

function normalizeCommentStyleValue(raw) {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.customCriteria !== 'string') return null;
  const customCriteria = raw.customCriteria.slice(0, MAX_CRITERIA_LENGTH);
  const outputFormat = raw.outputFormat === 'bullets'
    ? 'bullets'
    : (raw.outputFormat === 'paragraph' ? 'paragraph' : null);
  const itemLength = ['short', 'balanced', 'detailed'].includes(raw.itemLength)
    ? raw.itemLength
    : null;
  if (!outputFormat || !itemLength) return null;
  return {
    mode: 'custom',
    customCriteria,
    outputFormat,
    itemLength
  };
}

export async function exportPreferencesSnapshot({
  localStorageObj = getDefaultLocalStorage(),
  loadCommentStyle = null,
  appVersion = '1.5.6'
} = {}) {
  const settings = {};

  for (const key of BACKUP_ALLOWLIST_KEYS) {
    if (isForbiddenSecretKey(key)) continue;

    if (key === 'commentStyleConfig') {
      let styleRaw = null;
      if (typeof loadCommentStyle === 'function') {
        try {
          styleRaw = await loadCommentStyle();
        } catch (_) {
          styleRaw = null;
        }
      } else if (localStorageObj) {
        try {
          const raw = localStorageObj.getItem(key);
          if (raw) styleRaw = JSON.parse(raw);
        } catch (_) {
          styleRaw = null;
        }
      }
      const normalized = normalizeCommentStyleValue(styleRaw);
      if (normalized) settings[key] = normalized;
      continue;
    }

    if (!localStorageObj) continue;
    let raw = null;
    try {
      raw = localStorageObj.getItem(key);
    } catch (_) {
      raw = null;
    }
    if (raw === null || raw === undefined) continue;

    if (key === 'mindx_curriculum_overrides' || key === 'mindx_studentbook_overrides') {
      try {
        const parsed = JSON.parse(raw);
        if (isPlainObject(parsed)) settings[key] = parsed;
      } catch (_) {}
      continue;
    }

    if (key === 'mindx_teacher_name') {
      const cleaned = String(raw).trim().slice(0, MAX_TEACHER_NAME_LENGTH);
      if (cleaned) settings[key] = cleaned;
      continue;
    }

    if (key === 'mindx_deep_comment_mode' && (raw === '0' || raw === '1')) {
      settings[key] = raw;
      continue;
    }

    if (key === 'hub-nav-mode' && (raw === 'sidebar' || raw === 'topbar')) {
      settings[key] = raw;
      continue;
    }

    if (key === 'mindx_classes_view_mode' && (raw === 'all' || raw === 'priority')) {
      settings[key] = raw;
    }
  }

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    app: 'Tuấn Mèo Hub',
    appVersion: String(appVersion || '1.5.6'),
    exportedAt: new Date().toISOString(),
    excludesSecrets: true,
    settings
  };
}

export function validateBackupPayload(raw) {
  const errors = [];
  const sanitizedSettings = {};
  const skippedKeys = [];

  let payload = raw;
  if (typeof raw === 'string') {
    try {
      payload = JSON.parse(raw);
    } catch (_) {
      return {
        valid: false,
        errors: ['Tệp sao lưu không phải định dạng JSON hợp lệ.'],
        sanitizedSettings,
        skippedKeys,
        summary: []
      };
    }
  }

  if (!isPlainObject(payload)) {
    return {
      valid: false,
      errors: ['Cấu trúc tệp sao lưu không hợp lệ (cần đối tượng JSON).'],
      sanitizedSettings,
      skippedKeys,
      summary: []
    };
  }

  if (payload.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    errors.push(`Phiên bản schema sao lưu không được hỗ trợ (cần v${BACKUP_SCHEMA_VERSION}).`);
  }

  if (!isPlainObject(payload.settings)) {
    errors.push('Thiếu mục "settings" hợp lệ trong tệp sao lưu.');
    return { valid: false, errors, sanitizedSettings, skippedKeys, summary: [] };
  }

  for (const [key, value] of Object.entries(payload.settings)) {
    if (isForbiddenSecretKey(key) || !ALLOWLIST_SET.has(key)) {
      skippedKeys.push(key);
      continue;
    }

    if (key === 'commentStyleConfig') {
      const normalized = normalizeCommentStyleValue(value);
      if (!normalized) {
        errors.push('Cấu hình "commentStyleConfig" không hợp lệ.');
      } else {
        sanitizedSettings[key] = normalized;
      }
      continue;
    }

    if (key === 'mindx_teacher_name') {
      if (typeof value !== 'string') {
        errors.push('Giá trị "mindx_teacher_name" phải là chuỗi.');
      } else {
        sanitizedSettings[key] = value.trim().slice(0, MAX_TEACHER_NAME_LENGTH);
      }
      continue;
    }

    if (key === 'mindx_curriculum_overrides' || key === 'mindx_studentbook_overrides') {
      if (!isPlainObject(value)) {
        errors.push(`Giá trị "${key}" phải là đối tượng JSON.`);
      } else {
        sanitizedSettings[key] = value;
      }
      continue;
    }

    if (key === 'mindx_deep_comment_mode') {
      if (value !== '0' && value !== '1') {
        errors.push('Giá trị "mindx_deep_comment_mode" phải là "0" hoặc "1".');
      } else {
        sanitizedSettings[key] = value;
      }
      continue;
    }

    if (key === 'hub-nav-mode') {
      if (value !== 'sidebar' && value !== 'topbar') {
        errors.push('Giá trị "hub-nav-mode" phải là "sidebar" hoặc "topbar".');
      } else {
        sanitizedSettings[key] = value;
      }
      continue;
    }

    if (key === 'mindx_classes_view_mode') {
      if (value !== 'all' && value !== 'priority') {
        errors.push('Giá trị "mindx_classes_view_mode" phải là "all" hoặc "priority".');
      } else {
        sanitizedSettings[key] = value;
      }
    }
  }

  const keys = Object.keys(sanitizedSettings);
  if (errors.length === 0 && keys.length === 0) {
    errors.push('Không có cài đặt hợp lệ nào để khôi phục.');
  }

  return {
    valid: errors.length === 0 && keys.length > 0,
    errors,
    sanitizedSettings,
    skippedKeys,
    summary: keys.map(getBackupKeyLabel)
  };
}

export async function restorePreferencesSnapshot(raw, {
  localStorageObj = getDefaultLocalStorage(),
  saveCommentStyle = null,
  chromeStorageSet = null
} = {}) {
  const check = validateBackupPayload(raw);
  if (!check.valid) {
    return {
      success: false,
      restoredKeys: [],
      skippedKeys: check.skippedKeys,
      errors: check.errors,
      summary: []
    };
  }

  const restoredKeys = [];
  for (const [key, value] of Object.entries(check.sanitizedSettings)) {
    if (key === 'commentStyleConfig') {
      if (typeof saveCommentStyle === 'function') {
        await saveCommentStyle(value);
      } else if (localStorageObj) {
        localStorageObj.setItem(key, JSON.stringify(value));
      }
      restoredKeys.push(key);
      continue;
    }

    if (localStorageObj) {
      const serialized = typeof value === 'string' ? value : JSON.stringify(value);
      localStorageObj.setItem(key, serialized);
    }
    if (CHROME_MIRROR_KEYS.has(key) && typeof chromeStorageSet === 'function') {
      await chromeStorageSet(key, value);
    }
    restoredKeys.push(key);
  }

  return {
    success: true,
    restoredKeys,
    skippedKeys: check.skippedKeys,
    errors: [],
    summary: check.summary
  };
}

export function collectStorageStats({
  localStorageObj = getDefaultLocalStorage(),
  now = Date.now()
} = {}) {
  const stats = {
    totalKeys: 0,
    approxKb: 0,
    savedDrafts: 0,
    activeDrafts: 0,
    expiredDrafts: 0,
    overrideKeys: 0
  };
  if (!localStorageObj) return stats;

  let totalBytes = 0;
  try {
    const count = Number(localStorageObj.length || 0);
    stats.totalKeys = count;
    for (let i = 0; i < count; i++) {
      const key = localStorageObj.key(i);
      if (!key) continue;
      totalBytes += key.length * 2;
      if (isForbiddenSecretKey(key)) continue;

      if (key === 'mindx_curriculum_overrides' || key === 'mindx_studentbook_overrides') {
        stats.overrideKeys++;
      }

      const raw = localStorageObj.getItem(key);
      if (typeof raw === 'string') totalBytes += raw.length * 2;

      if (!key.startsWith('mindx_session_draft_') && !key.startsWith('draft_')) continue;
      try {
        const parsed = raw ? JSON.parse(raw) : null;
        const ts = Math.max(Number(parsed?.savedAt || 0), Number(parsed?.updatedAt || 0));
        if (parsed?.status === 'saved') {
          if (ts > 0 && (now - ts) > SEVEN_DAYS_MS) stats.expiredDrafts++;
          else stats.savedDrafts++;
        } else {
          if (ts > 0 && (now - ts) > THIRTY_DAYS_MS) stats.expiredDrafts++;
          else stats.activeDrafts++;
        }
      } catch (_) {
        stats.activeDrafts++;
      }
    }
  } catch (_) {}

  stats.approxKb = Math.round((totalBytes / 1024) * 10) / 10;
  return stats;
}

export function formatDiagnosticsReport({
  appVersion = '1.5.6',
  userAgent = '',
  lmsConnected = false,
  aiProvider = '',
  aiModel = '',
  storageStats = null,
  journalEntries = [],
  journalDropped = 0,
  logs = []
} = {}) {
  const lines = [
    `=== Tuấn Mèo Hub Diagnostics (v${String(appVersion || '1.5.6')}) ===`,
    `Thời điểm: ${new Date().toISOString()}`,
    `Trình duyệt: ${String(userAgent || 'Không rõ')}`,
    `LMS: ${lmsConnected ? 'Đã kết nối' : 'Chưa kết nối'}`,
    `AI Provider/Model: ${String(aiProvider || 'chưa rõ')} / ${String(aiModel || 'auto')}`,
    ''
  ];

  if (storageStats) {
    lines.push('--- Bộ nhớ cục bộ (localStorage) ---');
    lines.push(`Tổng khóa: ${storageStats.totalKeys} (~${storageStats.approxKb} KB)`);
    lines.push(
      `Bản nháp: ${storageStats.activeDrafts} đang mở, ${storageStats.savedDrafts} đã lưu còn hạn, ${storageStats.expiredDrafts} hết hạn`
    );
    lines.push(`Tùy chỉnh giáo trình/StudentBook: ${storageStats.overrideKeys}`);
    lines.push('');
  }

  lines.push(`--- Fill Audit Journal (15 mục gần nhất${journalDropped ? `, đã xoay vòng ${journalDropped}` : ''}) ---`);
  const recentJournal = Array.isArray(journalEntries) ? journalEntries.slice(0, 15) : [];
  if (recentJournal.length === 0) {
    lines.push('(Chưa có lịch sử lưu nhận xét)');
  } else {
    for (const row of recentJournal) {
      const ts = row.at ? new Date(row.at).toISOString() : '';
      const cls = row.classCode || row.classId || '-';
      const sess = row.sessionNumber ? `B${row.sessionNumber}` : '-';
      const stu = row.studentName || row.studentId || '-';
      const code = row.errorCode ? ` [${row.errorCode}]` : '';
      lines.push(`${ts} | ${cls} ${sess} | ${stu} | ${row.phase || '-'}:${row.status || '-'}${code}`);
    }
  }
  lines.push('');

  lines.push('--- Nhật ký hoạt động nền (30 dòng gần nhất) ---');
  const recentLogs = Array.isArray(logs) ? logs.slice(-30) : [];
  if (recentLogs.length === 0) {
    lines.push('(Trống)');
  } else {
    for (const entry of recentLogs) {
      if (typeof entry === 'string') {
        lines.push(entry);
      } else {
        lines.push(`[${entry?.time || '--:--:--'}] [${entry?.level || 'INFO'}] ${entry?.message || ''}`);
      }
    }
  }

  return redactSensitiveText(lines.join('\n'));
}
