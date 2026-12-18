// Một mốc cho từng tài khoản, lớp và buổi. Giữ mốc sau khi ẩn để lần quét sau không hiện lại.
const WEEK = 7 * 24 * 60 * 60 * 1000;

export function isOwnLec(cls) {
  return cls?.roleResolved === true && cls.isLec === true && !cls.isSupply && !cls.isOtherTeacherClass;
}

function completionKey(cls, session) {
  const id = cls.classId || cls.id || cls.classCode;
  if (!cls.teacherKey || !id) return null;
  return 'mindx_supply_done_' + JSON.stringify([cls.teacherKey, id, Number(session)]);
}

export function recordSupplyCompletion(cls, session, now = Date.now()) {
  if (!cls?.isSupply || !cls.supplySessions?.includes(Number(session))) return;
  const key = completionKey(cls, session);
  if (!key) return;
  try {
    if (!(Number(localStorage.getItem(key)) > 0)) {
      localStorage.setItem(key, String(now));
      // Service worker không đọc được localStorage khi giao diện đã đóng.
      globalThis.chrome?.storage?.local?.set({ [key]: now })?.catch(() => {});
    }
  } catch (_) {
    // Không ẩn buổi nếu trình duyệt không cho lưu mốc.
  }
}

export function visibleClasses(classes, teacherKey, now = Date.now()) {
  const result = [];
  for (const cls of classes) {
    if (cls?.classExpiryMs && now >= cls.classExpiryMs) continue;
    if (isOwnLec(cls)) {
      result.push(teacherKey ? { ...cls, teacherKey } : cls);
      continue;
    }
    if (!cls?.isSupply || cls.roleResolved !== true || cls.isOtherTeacherClass) continue;
    const item = { ...cls, teacherKey: teacherKey || cls.teacherKey };
    const sessions = (cls.supplySessions || []).map(Number).filter(n => Number.isInteger(n) && n > 0);
    item.supplySessions = sessions;
    const deadlines = [];
    item.activeSupplySessions = sessions.filter(n => {
      // Lịch buổi học là hạn cứng, kể cả chưa fill hoặc mới đồng bộ lần đầu.
      const deadline = Number(cls.supplyDeadlines?.[n]);
      if (deadline > 0) {
        if (now >= deadline) return false;
        deadlines.push(deadline);
        return true;
      }
      // Chỉ dùng mốc lưu khi LMS không cung cấp giờ buổi học.
      if (cls.filledSupplySessions?.includes(n)) recordSupplyCompletion(item, n, now);
      const key = completionKey(item, n);
      let saved = 0;
      try { saved = key && Number(localStorage.getItem(key)); } catch (_) {}
      if (!(saved > 0)) return true;
      if (now >= saved + WEEK) return false;
      deadlines.push(saved + WEEK);
      return true;
    });
    if (!item.activeSupplySessions.length) continue;
    item.nextSupplyExpiryMs = deadlines.length ? Math.min(...deadlines) : null;
    item.supplyExpiryMs = deadlines.length === item.activeSupplySessions.length ? Math.max(...deadlines) : null;
    if (item.classExpiryMs) item.supplyExpiryMs = Math.min(item.classExpiryMs, item.supplyExpiryMs || Infinity);
    item.isSupplyCompleted = false;
    result.push(item);
  }
  return result;
}
