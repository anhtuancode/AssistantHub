/** Local, account-scoped audit of Fill attempts. Never stores comment content or credentials. */
(function () {
  const keyFor = owner => 'mindx_fill_journal:' + encodeURIComponent(owner);
  const maxEntries = 1500;
  function createFillJournal({ storage, now = Date.now }) {
    let tail = Promise.resolve();
    function append(owner, context, student, attemptId, phase, result = {}) {
      if (!owner || !context?.classId || !context?.slotId || !student?.studentId) return Promise.resolve(false);
      const entry = {
        at: now(), attemptId, phase, classId: String(context.classId),
        classCode: String(context.classCode || context.classId), slotId: String(context.slotId),
        sessionNumber: Number(context.sessionNumber) || null,
        studentId: String(student.studentId), studentName: String(student.studentName || ''),
        status: String(result.status || phase), verification: String(result.verification || ''),
        errorCode: String(result.errorCode || result.code || '')
      };
      const operation = tail.then(async () => {
        const key = keyFor(owner);
        const current = (await storage.get(key))?.[key];
        const previous = Array.isArray(current?.entries) ? current.entries : [];
        const entries = [...previous, entry];
        const dropped = Math.max(0, entries.length - maxEntries);
        await storage.set({ [key]: { entries: entries.slice(-maxEntries), dropped: (current?.dropped || 0) + dropped } });
        return true;
      });
      tail = operation.catch(() => {});
      return operation;
    }
    async function read(owner, { classId, slotId, studentId, limit = 100 } = {}) {
      if (!owner) return { entries: [], dropped: 0 };
      await tail;
      const key = keyFor(owner);
      const data = (await storage.get(key))?.[key] || {};
      const entries = (Array.isArray(data.entries) ? data.entries : []).filter(row =>
        (!classId || row.classId === String(classId)) &&
        (!slotId || row.slotId === String(slotId)) &&
        (!studentId || row.studentId === String(studentId)));
      return { entries: entries.slice(-Math.min(maxEntries, Math.max(1, Number(limit) || 100))).reverse(), dropped: data.dropped || 0 };
    }
    return { append, read };
  }
  globalThis.createFillJournal = createFillJournal;
  if (typeof module !== 'undefined' && module.exports) module.exports = createFillJournal;
})();
