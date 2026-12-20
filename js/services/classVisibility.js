const FINISHED_STATUS = /^(finished|completed|đã kết thúc|hoàn thành)$/i;

export function isOwnLec(cls) {
  return cls?.roleResolved === true && cls.isLec === true && !cls.isSupply && !cls.isOtherTeacherClass;
}

function normalizeSupplySessions(sessions) {
  return [...new Set((sessions || []).map(Number).filter(n => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
}

function roleKey(cls) {
  const id = cls?.classId || cls?.id;
  return cls?.teacherKey && id ? 'mindx_manual_class_role:' + JSON.stringify([cls.teacherKey, id]) : null;
}

function confirmedRole(cls) {
  if (!cls || cls.roleResolved !== true || cls.isOtherTeacherClass) return null;
  if (cls.isSupply) return { role: 'SUPPLY', sessions: normalizeSupplySessions(cls.supplySessions), source: cls.roleSource || 'lms' };
  if (cls.isLec) return { role: 'LEC', sessions: [], source: cls.roleSource || 'lms' };
  return null;
}

export function getManualClassRole(cls) {
  const key = roleKey(cls);
  try {
    const saved = key && JSON.parse(globalThis.localStorage?.getItem(key) || 'null');
    if (saved && ['LEC', 'SUPPLY'].includes(saved.role)) {
      return { role: saved.role, sessions: normalizeSupplySessions(saved.sessions), source: 'manual' };
    }
  } catch (_) {}
  return null;
}

export function setManualClassRole(cls, role, sessions = []) {
  const key = roleKey(cls);
  if (!key || !['AUTO', 'LEC', 'SUPPLY'].includes(role)) return false;
  try {
    if (role === 'AUTO') localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify({ role, sessions: role === 'SUPPLY' ? normalizeSupplySessions(sessions) : [] }));
    return true;
  } catch (_) { return false; }
}

export function getClassDisplayRole(cls) {
  const manual = getManualClassRole(cls);
  if (manual) return manual;
  const current = confirmedRole(cls);
  if (current) return current;
  if (cls?.lastVerifiedRole && !cls.isOtherTeacherClass) return { ...cls.lastVerifiedRole, source: 'cache' };
  return { role: 'UNKNOWN', sessions: [], source: 'unknown' };
}

export function isOwnSupplySession(cls, session) {
  const display = getClassDisplayRole(cls);
  return display.role === 'SUPPLY' && display.sessions.includes(Number(session?.sessionNumber));
}

export function canReadClassHistory(cls) {
  return Boolean(cls && !isClassExpired(cls) && (cls.teacherScoped || isOwnLec(cls) || (cls.roleResolved === true && cls.isSupply)));
}

export function completedCommentKey(cls, sessionNumber) {
  const code = String(cls?.classCode || cls?.code || '').trim();
  if (!code || !Number(sessionNumber)) return '';
  return cls.teacherKey
    ? JSON.stringify([cls.teacherKey, cls.classId || cls.id || code, Number(sessionNumber)])
    : code + '_B' + Number(sessionNumber);
}

export function isClassExpired(cls, now = Date.now()) {
  const status = String(cls?.statusText || cls?.status || '').trim();
  return FINISHED_STATUS.test(status) && Number(cls?.classExpiryMs) > 0 && now >= Number(cls.classExpiryMs);
}

export function visibleClasses(classes, teacherKey, now = Date.now()) {
  return classes.filter(cls => cls && !isClassExpired(cls, now) &&
    (cls.teacherScoped === true || isOwnLec(cls) ||
      (cls.isSupply && cls.roleResolved === true && !cls.isOtherTeacherClass)))
    .map(cls => {
      const { activeSupplySessions, supplyDeadlines, supplyExpiryMs, nextSupplyExpiryMs,
        isSupplyCompleted, filledSupplySessions, ...item } = cls;
      if (teacherKey) item.teacherKey = teacherKey;
      return item;
    });
}

export function mergeClassLists(previous, fresh, expiredIds = [], teacherKey, now = Date.now()) {
  const id = cls => String(cls.classId || cls.id || cls.classCode || cls.code || '');
  const byId = new Map(visibleClasses(previous, teacherKey, now).map(cls => [id(cls), cls]));
  for (const cls of fresh) {
    if (!id(cls)) continue;
    const previousRole = byId.get(id(cls));
    const lastVerifiedRole = confirmedRole(cls) || confirmedRole(previousRole) || previousRole?.lastVerifiedRole;
    byId.set(id(cls), { ...cls, syncedAt: now, ...(lastVerifiedRole ? { lastVerifiedRole } : {}) });
  }
  for (const expiredId of expiredIds) byId.delete(String(expiredId));
  return visibleClasses([...byId.values()], teacherKey, now);
}
