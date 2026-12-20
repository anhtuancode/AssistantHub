import { chromeStorageGet, chromeStorageSet } from './storageService.js';

export const PROGRESS_CRITERIA = [
  ['strengths', 'Điểm mạnh nổi bật'],
  ['improvements', 'Điểm cần cải thiện'],
  ['progress', 'Mức độ tiến bộ']
];

const VERSION = 1;
const inFlight = new Map();

export function parseProgressSummary(value) {
  let raw = value;
  if (typeof value === 'string') {
    const first = value.indexOf('{');
    const last = value.lastIndexOf('}');
    if (first < 0 || last <= first) throw new Error('AI không trả đúng định dạng tóm tắt.');
    try { raw = JSON.parse(value.slice(first, last + 1)); }
    catch (_) { throw new Error('AI không trả đúng định dạng tóm tắt.'); }
  }
  const criteria = {};
  for (const [key] of PROGRESS_CRITERIA) {
    if (typeof raw?.[key] !== 'string' || !raw[key].trim()) {
      throw new Error('AI chưa trả đủ ba tiêu chí tóm tắt.');
    }
    let text = raw[key].replace(/\s+/g, ' ').trim();
    if (text.length > 180) {
      const prefix = text.slice(0, 179);
      const boundary = prefix.lastIndexOf(' ');
      text = (boundary > 135 ? prefix.slice(0, boundary) : prefix) + '…';
    }
    criteria[key] = text;
  }
  return criteria;
}

export function progressSummaryKey({ teacherKey, classId, studentId }) {
  if (!teacherKey || !classId || !studentId) return null;
  return 'mindx_progress_summary:' + JSON.stringify([String(teacherKey), String(classId), String(studentId)]);
}

export async function progressFingerprint(history) {
  // Hash only the evidence used for analysis and its context; no raw history is persisted.
  const source = JSON.stringify([
    history.input,
    history.timeline.map(row => [row.sessionNumber, row.start, Boolean(row.absent), row.repeat || null])
  ]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function loadProgressSummary(scope) {
  const key = progressSummaryKey(scope);
  if (!key) return null;
  const stored = await chromeStorageGet(key);
  let local;
  try { local = JSON.parse(globalThis.localStorage?.getItem(key) || 'null'); } catch (_) {}
  // A write to Chrome may fail even if reads still work; use the newest valid local result.
  for (const record of [stored, local].sort((a, b) => (b?.analyzedAt || 0) - (a?.analyzedAt || 0))) {
    if (record?.version !== VERSION || typeof record.fingerprint !== 'string' || !Number.isFinite(record.analyzedAt) || record.analyzedAt <= 0) continue;
    try {
      return { version: VERSION, fingerprint: record.fingerprint, analyzedAt: record.analyzedAt,
        criteria: parseProgressSummary(record.criteria) };
    } catch (_) {}
  }
  return null;
}

export async function saveProgressSummary(scope, record) {
  const key = progressSummaryKey(scope);
  if (!key) return false;
  const safeRecord = { version: VERSION, fingerprint: record.fingerprint, analyzedAt: record.analyzedAt,
    criteria: parseProgressSummary(record.criteria) };
  await chromeStorageSet(key, safeRecord);
  const stored = await loadProgressSummary(scope);
  return Boolean(stored && stored.analyzedAt === record.analyzedAt &&
    stored.fingerprint === record.fingerprint && JSON.stringify(stored.criteria) === JSON.stringify(record.criteria));
}

export function pendingProgressSummary(scope) {
  return inFlight.get(progressSummaryKey(scope));
}

export function requestProgressSummary(scope, fingerprint, input, analyze, authorize) {
  const key = progressSummaryKey(scope);
  if (!key || !input.trim()) return Promise.reject(new Error('Chưa có nhận xét để phân tích.'));
  if (inFlight.has(key)) return inFlight.get(key);
  const task = (async () => {
    if (!await authorize()) throw new Error('Phiên LMS đã thay đổi.');
    const criteria = parseProgressSummary(await analyze(input));
    if (!await authorize()) throw new Error('Phiên LMS đã thay đổi.');
    const record = { version: VERSION, fingerprint, criteria, analyzedAt: Date.now() };
    const saved = await saveProgressSummary(scope, record);
    return { record, saved };
  })();
  inFlight.set(key, task);
  task.then(() => inFlight.delete(key), () => inFlight.delete(key));
  return task;
}
