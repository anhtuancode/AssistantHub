/** Teacher-scoped local cache, shared by all application tabs. */
export const CACHE_TTL_MS = 30 * 60 * 1000; // 30 phút
export const CLASSES_CACHE_KEY = 'mindx_classes_cache';
export const SESSIONS_CACHE_KEY = 'mindx_sessions_cache';
export const ACTIVE_TEACHER_KEY_STORAGE = 'mindx_active_teacher_key';
export const CLASS_CACHE_TTL_MS = 15 * 60 * 1000;
export const CLASSES_CACHE_SCHEMA = 19;
export const SESSIONS_CACHE_SCHEMA = 11;

export function classesCacheKey(status = 'running', search = '') {
  if (search) return CLASSES_CACHE_KEY + ':search';
  return status === 'running' ? CLASSES_CACHE_KEY : CLASSES_CACHE_KEY + ':' + status;
}

export function createCacheManager({ visibleClasses, getGeneration }) {
  async function storageGet(key) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      const res = await chrome.storage.local.get(key);
      return res ? res[key] : undefined;
    }
    return undefined;
  }

  async function storageSet(key, value) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ [key]: value });
    }
  }

  async function getCachedClasses(ttlMs = CLASS_CACHE_TTL_MS, options = {}) {
    try {
      const entry = await storageGet(classesCacheKey(options.status, options.search));
      if (!entry || !Array.isArray(entry.classes) || !entry.updatedAt) return null;
      if (entry.schemaVersion !== CLASSES_CACHE_SCHEMA) return null;
      if (Date.now() - entry.updatedAt >= ttlMs) return null;
      const reqStatus = options.status || 'running';
      const reqSearch = options.search || '';
      if (entry.status && entry.status !== reqStatus) return null;
      if ((entry.search || '') !== reqSearch) return null;
      const activeTeacherKey = options.teacherKey || (await storageGet(ACTIVE_TEACHER_KEY_STORAGE)) || '';
      if ((entry.teacherKey || '') !== activeTeacherKey) {
        return null;
      }
      return { classes: visibleClasses(entry.classes, entry.teacherKey), updatedAt: entry.updatedAt, teacherKey: entry.teacherKey || '' };
    } catch (_) {
      return null;
    }
  }

  async function setCachedClasses(classes, updatedAt = Date.now(), meta = {}) {
    const generation = getGeneration();
    try {
      const existingTeacherKey = meta.teacherKey || (await storageGet(ACTIVE_TEACHER_KEY_STORAGE)) || '';
      if (generation !== getGeneration()) return;
      const entry = {
        classes: visibleClasses(classes, existingTeacherKey, Date.now()),
        updatedAt,
        schemaVersion: CLASSES_CACHE_SCHEMA,
        status: meta.status || 'running',
        search: meta.search || '',
        teacherKey: existingTeacherKey
      };
      const area = globalThis.chrome?.storage?.local;
      if (area) await area.set({
        [classesCacheKey(meta.status, meta.search)]: entry,
        ...(meta.teacherKey ? { [ACTIVE_TEACHER_KEY_STORAGE]: meta.teacherKey } : {})
      });
    } catch (_) {}
  }

  async function getCachedSessions(classId, ttlMs = CACHE_TTL_MS) {
    if (!classId) return null;
    try {
      const teacher = await storageGet(ACTIVE_TEACHER_KEY_STORAGE) || '';
      const entry = await storageGet(sessionKey(teacher, classId));
      if (!validSessionEntry(entry, teacher, ttlMs)) return null;
      return { sessions: entry.sessions, updatedAt: entry.updatedAt };
    } catch (_) {
      return null;
    }
  }

  async function getCachedSessionsBatch(classIds, ttlMs = CACHE_TTL_MS, expectedTeacher = null) {
    const ids = [...new Set(classIds.filter(Boolean))];
    const result = new Map();
    if (!ids.length) return result;
    try {
      const teacher = expectedTeacher ?? (await storageGet(ACTIVE_TEACHER_KEY_STORAGE) || '');
      const area = globalThis.chrome?.storage?.local;
      if (!area) return result;
      const keys = ids.map(id => sessionKey(teacher, id));
      const entries = await area.get([ACTIVE_TEACHER_KEY_STORAGE, ...keys]);
      if (teacher !== (entries[ACTIVE_TEACHER_KEY_STORAGE] || '')) return result;
      for (const [index, id] of ids.entries()) {
        const entry = entries[keys[index]];
        if (validSessionEntry(entry, teacher, ttlMs)) result.set(id, { sessions: entry.sessions, updatedAt: entry.updatedAt });
      }
    } catch (_) {}
    return result;
  }

  function validSessionEntry(entry, teacher, ttlMs) {
    return entry?.schemaVersion === SESSIONS_CACHE_SCHEMA && (entry.teacherKey || '') === teacher &&
      Number.isFinite(entry.updatedAt) && Date.now() - entry.updatedAt < ttlMs &&
      Array.isArray(entry.sessions) && entry.sessions.every(s => Number(s?.sessionNumber) >= 1);
  }

  const sessionKey = (owner, id) => SESSIONS_CACHE_KEY + ':' + JSON.stringify([owner, id]);

  async function pruneSessions(clear = false) {
    const area = globalThis.chrome?.storage?.local;
    if (!area?.getKeys || !area.remove) return;
    const allKeys = await area.getKeys();
    if (allKeys.includes(SESSIONS_CACHE_KEY)) await area.remove(SESSIONS_CACHE_KEY);
    const keys = allKeys.filter(k => k.startsWith(SESSIONS_CACHE_KEY + ':'));
    if (!keys.length) return;
    const entries = clear ? {} : await area.get(keys);
    const expired = keys.filter(k => clear || !entries[k]?.sessions);
    if (expired.length) await area.remove(expired);
  }

  async function setCachedSessions(classId, sessions, updatedAt = Date.now(), meta = {}) {
    if (!classId) return;
    const generation = getGeneration();
    const teacherKey = meta.teacherKey || await storageGet(ACTIVE_TEACHER_KEY_STORAGE) || '';
    if (generation !== getGeneration()) return;
    await storageSet(sessionKey(teacherKey, classId), {
      sessions, updatedAt, teacherKey, schemaVersion: SESSIONS_CACHE_SCHEMA
    }).catch(() => console.warn('Không thể ghi cache buổi học.'));
  }

  return {
    storageGet, storageSet, getCachedClasses, setCachedClasses, getCachedSessions,
    getCachedSessionsBatch, setCachedSessions, sessionKey, validSessionEntry, pruneSessions
  };
}
