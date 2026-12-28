import { visibleClasses, mergeClassLists } from './classVisibility.js';
/**
 * ApiBridge (ES Module)
 * Lớp định tuyến thay thế toàn bộ REST API Express (/api/...) bằng Chrome Extension Messaging & Client Services.
 */

import { geminiClient } from './geminiClient.js';
import { teacherPointClient } from './teacherPointClient.js';
import { curriculumService } from './curriculum.js';

import { createCacheManager, CACHE_TTL_MS, CLASSES_CACHE_KEY, SESSIONS_CACHE_KEY,
  ACTIVE_TEACHER_KEY_STORAGE, CLASS_CACHE_TTL_MS, SESSIONS_CACHE_SCHEMA, classesCacheKey } from './cacheManager.js';
export { CACHE_TTL_MS, CLASSES_CACHE_KEY, SESSIONS_CACHE_KEY };
const inFlightClassesRequests = new Map();
let loginGeneration = 0;
globalThis.chrome?.storage?.onChanged?.addListener((changes, area) => {
  const auth = changes.mindx_lms_jwt_session;
  if (area !== 'local' || !auth?.oldValue?.userId || auth.oldValue.userId === auth.newValue?.userId) return;
  loginGeneration++;
  inFlightClassesRequests.clear();
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('mindx-account-changed'));
});

const {
  storageGet, storageSet, getCachedClasses, setCachedClasses, getCachedSessions,
  getCachedSessionsBatch, setCachedSessions, sessionKey, validSessionEntry, pruneSessions
} = createCacheManager({ visibleClasses, getGeneration: () => loginGeneration });
export { getCachedClasses, setCachedClasses, getCachedSessions, getCachedSessionsBatch, setCachedSessions };

export async function clearLocalCaches() {
  await pruneSessions(true).catch(() => {});
  inFlightClassesRequests.clear();
  try {
    await globalThis.chrome?.storage?.local?.remove?.([
      CLASSES_CACHE_KEY,
      `${CLASSES_CACHE_KEY}:finished`,
      `${CLASSES_CACHE_KEY}:search`,
      SESSIONS_CACHE_KEY
    ]);
  } catch (_) {}
  if (curriculumService && typeof curriculumService === 'object') {
    curriculumService.allCoursesData = null;
  }
  return { success: true };
}

let batchQueue = Promise.resolve();
async function readSessionsBatch(ids, refresh, generation, partial = false) {
  const result = new Map();
  const pending = [];
  const teacher = await storageGet(ACTIVE_TEACHER_KEY_STORAGE) || '';
  const unique = Array.from(new Set(ids));
  const area = globalThis.chrome?.storage?.local;
  const keys = unique.map(id => sessionKey(teacher, id));
  const cache = keys.length && area ? await area.get(keys) : {};
  const staleIds = new Set();
  for (const [index, id] of unique.entries()) {
    const cached = cache[keys[index]];
    const usable = validSessionEntry(cached, teacher, Infinity) && cached.sessions.length;
    if (usable && (partial || (!refresh && validSessionEntry(cached, teacher, CACHE_TTL_MS)))) result.set(id, cached.sessions);
    if (refresh || !usable || !validSessionEntry(cached, teacher, CACHE_TTL_MS)) {
      pending.push(id);
      if (usable) staleIds.add(id);
    }
  }
  if (pending.length) {
    const startedAt = Date.now();
    const reply = await sendToBackground('API_READ_CLASSES', { ids: pending });
    if (generation !== loginGeneration || teacher !== (await storageGet(ACTIVE_TEACHER_KEY_STORAGE) || '')) throw new Error('Đã đổi phiên LMS.');
    if (!reply.success) {
      if (!partial) throw new Error(reply.error || 'Không tải đủ buổi học.');
      return { success: true, sessions: result, staleIds: [...staleIds], incompleteIds: pending.filter(id => !result.has(id)) };
    }
    const writes = {};
    const latest = area ? await area.get(pending.map(id => sessionKey(teacher, id))) : {};
    if (generation !== loginGeneration || teacher !== (await storageGet(ACTIVE_TEACHER_KEY_STORAGE) || '')) throw new Error('Đã đổi phiên LMS.');
    for (const entry of reply.results || []) {
      if (!pending.includes(entry.classId)) continue;
      const key = sessionKey(teacher, entry.classId);
      const newer = latest[key];
      if (validSessionEntry(newer, teacher, Infinity) && newer.updatedAt > startedAt) {
        result.set(entry.classId, newer.sessions);
        staleIds.delete(entry.classId);
        continue;
      }
      if (partial && !entry.sessions?.length) continue;
      if (!entry.sessions) throw new Error(entry.error || 'Không tải đủ buổi học.');
      result.set(entry.classId, entry.sessions);
      staleIds.delete(entry.classId);
      writes[sessionKey(teacher, entry.classId)] = {
        teacherKey: teacher, updatedAt: Date.now(), sessions: entry.sessions, schemaVersion: SESSIONS_CACHE_SCHEMA
      };
    }
    if (area && Object.keys(writes).length) await area.set(writes).catch(() => console.warn('Không ghi được lịch lớp.'));
  }
  if (generation !== loginGeneration) throw new Error('Đã đổi phiên LMS.');
  return { success: true, sessions: result, staleIds: [...staleIds], incompleteIds: unique.filter(id => !result.has(id)) };
}

let activePortController = null;
let activeFillPort = null;

function runViaPort(type, payload = {}, { onProgress, onItemDone, signal } = {}) {
  return new Promise((resolve) => {
    if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.connect !== 'function') {
      const fallbackType = type === 'API_SYNC_CLASSES'
        ? 'API_GET_CLASSES'
        : (type === 'API_FILL_ALL' ? 'API_COMMENT_BATCH' : type);
      sendToBackground(fallbackType, payload).then(result => {
        if (type === 'API_FILL_ALL') {
          for (const [index, item] of (result?.report?.details || []).entries()) onItemDone?.({ index, result: item });
        }
        resolve(result);
      });
      return;
    }

    let settled = false;
    let port = null;
    try {
      port = chrome.runtime.connect({ name: 'mindx-batch-worker' });
    } catch (err) {
      resolve({ success: false, code: 'PORT_ERROR', message: err.message, retryable: true });
      return;
    }

    if (type === 'API_FILL_ALL') activeFillPort = port;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      if (activeFillPort === port) activeFillPort = null;
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
      try { port.disconnect(); } catch (_) {}
      resolve(res);
    };

    const onAbort = () => {
      try {
        port.postMessage({ type: 'API_CANCEL' });
      } catch (_) {}
      finish({
        success: false,
        cancelled: true,
        code: 'CANCELLED',
        message: 'Tiến trình đã được hủy bởi người dùng.',
        retryable: false
      });
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    port.onDisconnect.addListener(() => {
      if (!settled) {
        const lastErr = chrome.runtime.lastError ? chrome.runtime.lastError.message : 'Port đã ngắt kết nối.';
        finish({ success: false, code: 'PORT_DISCONNECTED', message: lastErr, retryable: type !== 'API_FILL_ALL' });
      }
    });

    port.onMessage.addListener((msg) => {
      if (!msg || settled) return;
      if (msg.type === 'PROGRESS') {
        if (typeof onProgress === 'function') onProgress(msg);
        return;
      }
      if (msg.type === 'ITEM_DONE') {
        if (typeof onItemDone === 'function') onItemDone(msg);
        return;
      }
      if (msg.type === 'CANCELLED') {
        finish({
          success: false,
          cancelled: true,
          code: 'CANCELLED',
          message: msg.message || 'Tiến trình đã được hủy.',
          report: msg.report,
          retryable: false
        });
        return;
      }
      if (msg.type === 'DONE' || msg.type === 'COMPLETED') {
        finish(msg.result || { success: true, report: msg.report, savedCount: msg.savedCount, failedCount: msg.failedCount });
      }
    });

    port.postMessage({ type, payload });
  });
}

export function sendToBackground(type, payload = {}) {
  return new Promise((resolve) => {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
      resolve({ success: false, error: 'Môi trường không hỗ trợ Chrome Extension runtime.' });
      return;
    }
    chrome.runtime.sendMessage({ type, payload }, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ success: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { success: false, error: 'Không nhận được phản hồi từ Background Service Worker.' });
    });
  });
}

function parseBody(options = {}) {
  if (!options || !options.body) return {};
  if (typeof options.body === 'string') {
    try { return JSON.parse(options.body); } catch { return {}; }
  }
  return options.body;
}

function inferErrorCode(raw = {}, fallbackMsg = '') {
  if (raw && raw.code) return String(raw.code);
  if (raw && raw.errorCode) return String(raw.errorCode);
  const msg = String((raw && (raw.message || raw.error)) || fallbackMsg || '').toLowerCase();
  if (/session_expired|phiên đăng nhập.*hết hạn|401|unauthorized|unauthenticated/.test(msg)) return 'SESSION_EXPIRED';
  if (/429|rate limit|too many requests/.test(msg)) return 'RATE_LIMIT';
  if (/503|overloaded|high demand|unavailable/.test(msg)) return 'SERVICE_UNAVAILABLE';
  if (/timeout|hết thời gian chờ|aborted/.test(msg)) return 'TIMEOUT';
  if (/network|mạng|failed to fetch|net::/.test(msg)) return 'NETWORK_ERROR';
  return 'API_ERROR';
}

function isRetryableError(code = '', message = '') {
  if (/^(NETWORK_ERROR|TIMEOUT|RATE_LIMIT|SERVICE_UNAVAILABLE|HTTP_5\d\d|GRAPHQL_ERROR)$/i.test(code)) {
    return true;
  }
  return /timeout|hết thời gian|network|mạng|failed to fetch|429|500|502|503|504|quá tải/i.test(String(message || ''));
}

export function normalizeApiResponse(raw, source = 'runtime') {
  if (raw && typeof raw === 'object') {
    const isSuccess = raw.ok === true || raw.success === true || raw.status === 'OK';
    if (isSuccess) {
      const dataPayload = raw.data !== undefined ? raw.data : raw;
      return {
        ...raw,
        ok: true,
        success: true,
        data: dataPayload,
        source: raw.source || source
      };
    }

    const message = String(raw.message || raw.error || 'Lỗi hệ thống');
    const code = inferErrorCode(raw, message);
    const retryable = raw.retryable !== undefined ? Boolean(raw.retryable) : isRetryableError(code, message);
    return {
      ...raw,
      ok: false,
      success: false,
      code,
      errorCode: code,
      message,
      error: message,
      retryable,
      source: raw.source || source
    };
  }

  return {
    ok: false,
    success: false,
    code: 'INVALID_RESPONSE',
    errorCode: 'INVALID_RESPONSE',
    message: 'Phản hồi không hợp lệ từ hệ thống.',
    error: 'Phản hồi không hợp lệ từ hệ thống.',
    retryable: true,
    source
  };
}

export async function apiRequest(endpoint, options = {}) {
  const generation = loginGeneration;
  const method = (options.method || 'GET').toUpperCase();
  const body = parseBody(options);
  const url = new URL(endpoint, 'http://extension.local');
  const path = url.pathname;

  try {
    // --- Automation Routes ---
    if (path === '/api/automation/check-session') {
      return normalizeApiResponse(await sendToBackground('API_CHECK_SESSION'), 'background');
    }
    if (path === '/api/automation/login' && method === 'POST') {
      const login = normalizeApiResponse(await sendToBackground('API_LOGIN', body), 'background');
      if (login.success && login.sameAccount) {
        if (typeof window !== 'undefined') window.dispatchEvent(new Event('mindx-lms-reconnected'));
      } else if (login.success) {
        loginGeneration++;
        inFlightClassesRequests.clear();
        await pruneSessions(true).catch(() => {});
        await storageSet(CLASSES_CACHE_KEY, null);
        await globalThis.chrome?.storage?.local?.remove?.(SESSIONS_CACHE_KEY);
        await storageSet(ACTIVE_TEACHER_KEY_STORAGE, '');
        if (typeof window !== 'undefined') window.dispatchEvent(new Event('mindx-login-success'));
      }
      return login;
    }
    if (path === '/api/automation/disconnect' && method === 'POST') {
      const result = await sendToBackground('API_DISCONNECT_LMS');
      if (result?.success) {
        loginGeneration++;
        inFlightClassesRequests.clear();
      }
      return normalizeApiResponse(result, 'background');
    }
    if (path === '/api/automation/classes' && method === 'GET') {
      const forceRefresh =
        url.searchParams.get('forceRefresh') === '1' ||
        url.searchParams.get('forceRefresh') === 'true' ||
        options.forceRefresh === true;
      const statusParam = url.searchParams.get('status') || 'running';
      const searchParam = url.searchParams.get('search') || '';
      const reqKey = `${statusParam}::${searchParam}`;

      if (!forceRefresh) {
        if (inFlightClassesRequests.has(reqKey)) {
          return await inFlightClassesRequests.get(reqKey);
        }
        const cached = await getCachedClasses(CLASS_CACHE_TTL_MS, { status: statusParam, search: searchParam });
        if (cached) {
          return normalizeApiResponse({
            success: true,
            classes: cached.classes,
            fromCache: true,
            updatedAt: cached.updatedAt
          }, 'cache');
        }
      }

      if (inFlightClassesRequests.has(reqKey) && !options.onProgress) {
        return await inFlightClassesRequests.get(reqKey);
      }

      const fetchPromise = (async () => {
        const previous = await storageGet(classesCacheKey(statusParam, searchParam));
        const activeTeacher = await storageGet(ACTIVE_TEACHER_KEY_STORAGE) || '';
        const priorClasses = previous?.teacherKey === activeTeacher && activeTeacher &&
          (previous.status || 'running') === statusParam && (previous.search || '') === searchParam
          ? previous.classes || [] : [];
        const res = await runViaPort('API_SYNC_CLASSES', {
          status: statusParam,
          search: searchParam,
          knownClasses: priorClasses.map(c => ({ classId: c.classId || c.id, teacherKey: activeTeacher }))
        }, {
          onProgress: options.onProgress,
          signal: options.signal
        });
        if (generation !== loginGeneration) return { success: false, error: 'Đã đổi phiên LMS.' };
        if (res && res.success && Array.isArray(res.classes)) {
          const updatedAt = Date.now();
          const sameOwner = res.teacherKey && res.teacherKey === activeTeacher;
          res.classes = mergeClassLists(sameOwner ? priorClasses : [], res.classes,
            res.expiredIds, res.teacherKey, updatedAt);
          const isRoleBlindDomFallback = res.source === 'dom' && res.roleResolved === false;
          if (isRoleBlindDomFallback && sameOwner && priorClasses.length) {
            return normalizeApiResponse({ ...res, classes: visibleClasses(priorClasses, activeTeacher), updatedAt: previous.updatedAt, fromCache: true }, 'cache');
          }
          if (!isRoleBlindDomFallback && (res.teacherKey || !activeTeacher)) {
            if (res.sessionLists?.length && res.teacherKey && globalThis.chrome?.storage?.local) {
              const entries = Object.fromEntries(res.sessionLists.map(({ classId, sessions }) =>
                [sessionKey(res.teacherKey, classId), { sessions, updatedAt, teacherKey: res.teacherKey, schemaVersion: SESSIONS_CACHE_SCHEMA }]));
              await chrome.storage.local.set(entries).catch(() => console.warn('Không ghi được lịch lớp.'));
            }
            delete res.sessionLists;
            if (generation !== loginGeneration) throw new Error('Đã đổi phiên LMS.');
            if (sameOwner && res.expiredIds?.length && globalThis.chrome?.storage?.local?.remove) {
              await chrome.storage.local.remove(res.expiredIds.map(id => sessionKey(res.teacherKey, id))).catch(() => {});
            }
            await setCachedClasses(res.classes, updatedAt, {
              status: statusParam,
              search: searchParam,
              teacherKey: res.teacherKey || ''
            });
          }
          return normalizeApiResponse({ ...res, fromCache: false, updatedAt }, res.source || 'background');
        }
        if (priorClasses.length && res?.errorCode !== 'SESSION_EXPIRED' && res?.errorCode !== 'TOKEN_EXPIRED') {
          return normalizeApiResponse({ success: true, fromCache: true,
            classes: visibleClasses(priorClasses, activeTeacher), updatedAt: previous.updatedAt }, 'cache');
        }
        return normalizeApiResponse(res, 'background');
      })();

      inFlightClassesRequests.set(reqKey, fetchPromise);
      try {
        return await fetchPromise;
      } finally {
        if (inFlightClassesRequests.get(reqKey) === fetchPromise) {
          inFlightClassesRequests.delete(reqKey);
        }
      }
    }
    if (path === '/api/automation/classes/read') {
      if (body.rosterSession || body.progress) {
        const reply = await sendToBackground('API_READ_CLASSES', body);
        if (generation !== loginGeneration) throw new Error('Đã đổi phiên LMS.');
        return normalizeApiResponse(reply, 'background');
      }
      const task = batchQueue.then(() => readSessionsBatch(body.ids, body.refresh, generation, body.partial));
      batchQueue = task.catch(() => {});
      return await task;
    }
    if (path === '/api/automation/classes/select' && method === 'POST') {
      const res = await sendToBackground('API_SELECT_CLASS', body);
      if (generation !== loginGeneration) throw new Error('Đã đổi phiên LMS.');
      if (generation === loginGeneration && res && res.success && Array.isArray(res.sessions) && body && body.classId) {
        await setCachedSessions(body.classId, res.sessions, Date.now());
      }
      return normalizeApiResponse(res, 'background');
    }
    if (path === '/api/automation/sessions' && method === 'GET') {
      const classId = url.searchParams.get('classId') || '';
      const forceRefresh =
        url.searchParams.get('forceRefresh') === '1' ||
        url.searchParams.get('forceRefresh') === 'true' ||
        options.forceRefresh === true;

      if (classId && !forceRefresh) {
        const cached = await getCachedSessions(classId);
        if (cached) {
          return normalizeApiResponse({
            success: true,
            sessions: cached.sessions,
            fromCache: true,
            updatedAt: cached.updatedAt
          }, 'cache');
        }
      }

      const res = await sendToBackground('API_GET_SESSIONS', { classId });
      if (generation !== loginGeneration) throw new Error('Đã đổi phiên LMS.');
      if (generation === loginGeneration && classId && res && res.success && Array.isArray(res.sessions)) {
        const updatedAt = Date.now();
        await setCachedSessions(classId, res.sessions, updatedAt);
        return normalizeApiResponse({ ...res, fromCache: false, updatedAt }, 'background');
      }
      return normalizeApiResponse(res, 'background');
    }
    if (path === '/api/automation/sessions/select' && method === 'POST') {
      const selected = await sendToBackground('API_SELECT_SESSION', body);
      if (generation !== loginGeneration) throw new Error('Đã đổi phiên LMS.');
      return normalizeApiResponse(selected, 'background');
    }
    if (path === '/api/automation/summary' && method === 'GET') {
      const sNum = url.searchParams.get('sessionNumber');
      return normalizeApiResponse(
        await sendToBackground('API_GET_SUMMARY', { ...options.expected, sessionNumber: options.expected?.sessionNumber || (sNum ? parseInt(sNum, 10) : null) }),
        'background'
      );
    }
    if (path === '/api/automation/students' && method === 'GET') {
      const sNum = url.searchParams.get('sessionNumber');
      return normalizeApiResponse(
        await sendToBackground('API_GET_STUDENTS', { ...options.expected, sessionNumber: options.expected?.sessionNumber || (sNum ? parseInt(sNum, 10) : null) }),
        'background'
      );
    }
    if (path === '/api/automation/comment/single' && method === 'POST') {
      return normalizeApiResponse(await sendToBackground('API_COMMENT_SINGLE', body), 'graphql');
    }
    if (path === '/api/automation/attendance/sync' && method === 'POST') {
      return normalizeApiResponse(await sendToBackground('API_SYNC_ATTENDANCE', body), 'background');
    }
    if (path === '/api/automation/fill-status' && method === 'POST') {
      return normalizeApiResponse(await sendToBackground('API_FILL_STATUS', body), 'background');
    }
    if (path === '/api/automation/fill-all' && method === 'POST') {
      const controller = options.signal ? null : new AbortController();
      activePortController = controller;
      const signal = options.signal || controller.signal;
      try {
        const res = await runViaPort('API_FILL_ALL', body, {
          onProgress: options.onProgress,
          onItemDone: options.onItemDone,
          signal
        });
        return normalizeApiResponse(res, 'graphql');
      } finally {
        if (activePortController === controller) activePortController = null;
      }
    }
    if (path === '/api/automation/cancel' && method === 'POST') {
      if (activePortController && !activePortController.signal.aborted) {
        activePortController.abort();
      }
      if (activeFillPort) {
        try { activeFillPort.postMessage({ type: 'API_CANCEL' }); } catch (_) {}
        return normalizeApiResponse({ success: true }, 'background');
      }
      return normalizeApiResponse({ success: true }, 'background');
    }
    if (path === '/api/automation/logs' && method === 'GET') {
      const limit = parseInt(url.searchParams.get('limit'), 10) || 100;
      return normalizeApiResponse(await sendToBackground('API_LOGS', { limit }), 'background');
    }
    if (path === '/api/automation/fill-journal' && method === 'GET') {
      const limit = parseInt(url.searchParams.get('limit'), 10) || 50;
      const classId = url.searchParams.get('classId') || '';
      const slotId = url.searchParams.get('slotId') || '';
      const studentId = url.searchParams.get('studentId') || '';
      return normalizeApiResponse(
        await sendToBackground('API_FILL_JOURNAL', { limit, classId, slotId, studentId }),
        'background'
      );
    }

    // --- AI Multi-Provider Routes ---
    if (path === '/api/gemini/models' && method === 'POST') {
      const res = body.provider
        ? await geminiClient.fetchModels(body.provider, body.apiKey, { forceRefresh: body.forceRefresh !== false })
        : await geminiClient.listModels(body.apiKey, { forceRefresh: body.forceRefresh !== false });
      return normalizeApiResponse(res, 'ai');
    }
    if (path === '/api/gemini/test' && method === 'POST') {
      return normalizeApiResponse(
        await geminiClient.testConnection(body.apiKey, body.model, body.provider || 'gemini'),
        'ai'
      );
    }
    if (path === '/api/gemini/comment' && method === 'POST') {
      const comment = await geminiClient.generateStudentComment(
        body.student,
        body.lessonData,
        body.apiKey,
        body.model,
        body.styleConfig || body.style,
        body.provider || 'gemini'
      );
      return normalizeApiResponse({ success: true, comment, usedFallback: Boolean(geminiClient._lastUsedFallback) }, 'ai');
    }
    if (path === '/api/gemini/batch-comments' && method === 'POST') {
      const results = await geminiClient.generateBatchComments(
        body.students || [],
        body.lessonData,
        body.apiKey,
        body.model,
        body.styleConfig || body.style,
        typeof options.onProgress === 'function' ? options.onProgress : null,
        typeof options.onStream === 'function' ? options.onStream : null,
        body.provider || 'gemini'
      );
      return normalizeApiResponse({ success: true, results, usedFallback: Boolean(geminiClient._lastUsedFallback) }, 'ai');
    }

    // --- Curriculum Routes ---
    if (path === '/api/curriculum/session-summary' && method === 'GET') {
      const data = await curriculumService.getSessionSummary({
        classCode: url.searchParams.get('classCode') || '',
        courseCode: url.searchParams.get('courseCode') || '',
        session: url.searchParams.get('session') || ''
      });
      return normalizeApiResponse({ success: true, data }, 'curriculum');
    }

    // --- Teacher Point Routes ---
    if (path === '/api/teacher-point/form' && method === 'GET') {
      const formUrl = url.searchParams.get('url') || teacherPointClient.getDefaultFormUrl();
      const force = url.searchParams.get('refresh') === '1';
      const classCode = url.searchParams.get('classCode') || '';
      const schema = await teacherPointClient.parseGoogleForm(formUrl, force);
      const suggestedCampus = teacherPointClient.suggestCampus(classCode, schema.campuses);
      return normalizeApiResponse({
        success: true,
        formUrl: schema.formUrl,
        defaultUrl: teacherPointClient.getDefaultFormUrl(),
        campuses: schema.campuses,
        suggestedCampus,
        fieldsCount: schema.fields.length
      }, 'teacher-point');
    }
    if (path === '/api/teacher-point/submit-single' && method === 'POST') {
      if (!body.studentName || !String(body.studentName).trim()) {
        return normalizeApiResponse({
          success: false,
          code: 'VALIDATION_ERROR',
          message: 'Tên học viên không được để trống.',
          retryable: false
        }, 'teacher-point');
      }
      return normalizeApiResponse(await teacherPointClient.submitSingleStudent({
        formUrl: body.formUrl,
        studentName: String(body.studentName).trim(),
        classCode: body.classCode,
        sessionNumber: body.sessionNumber,
        campus: body.campus,
        isSupply: Boolean(body.isSupply)
      }), 'teacher-point');
    }

    return normalizeApiResponse({
      success: false,
      code: 'ENDPOINT_NOT_FOUND',
      message: `Endpoint không được hỗ trợ: ${path}`,
      retryable: false
    }, 'runtime');
  } catch (err) {
    const message = (err && err.message) ? err.message : 'Lỗi hệ thống';
    const code = inferErrorCode(err, message);
    return normalizeApiResponse({
      success: false,
      code,
      message,
      retryable: isRetryableError(code, message)
    }, 'runtime');
  }
}
