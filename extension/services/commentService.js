/**
 * Shared Fill workflow, cancellation, partial recovery and verification.
 * Each write is exclusive and progress is persisted by the background coordinator.
 */
(function () {
  function createCommentService({ setState, appendLog, journal = null }) {
    let activeBatchAbortController = null;
    let writeInProgress = false;

    async function runExclusiveWrite(work) {
      if (writeInProgress) throw Object.assign(new Error('Đang có tác vụ ghi LMS. Vui lòng chờ hoàn tất.'), { errorCode: 'BUSY' });
      writeInProgress = true;
      try { return await work(); } finally { writeInProgress = false; }
    }

    function stableValue(value) {
      if (Array.isArray(value)) return value.map(stableValue);
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
      }
      return value;
    }

    async function partialReceipt(api, expected, studentId, input) {
      const owner = (await api.getStoredAuth?.())?.userId;
      const area = globalThis.chrome?.storage?.local;
      if (!owner || !expected.classId || !expected.slotId || !studentId || !area) return null;
      const key = 'mindx_fill_partial:' + [owner, expected.classId, expected.slotId, studentId].map(encodeURIComponent).join(':');
      const snapshot = JSON.stringify(stableValue(input));
      const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(snapshot));
      const fingerprint = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
      const existing = (await area.get(key))?.[key];
      return {
        existing: existing?.fingerprint === fingerprint ? existing : null,
        store: async part => area.set({ [key]: { fingerprint, part } }),
        clear: async () => area.remove ? area.remove(key) : area.set({ [key]: null })
      };
    }

    async function journalEvent(owner, payload, student, attemptId, phase, result) {
      if (!journal || !owner) return;
      try { await journal.append(owner, payload, student, attemptId, phase, result); }
      catch (_) { await appendLog('WARN', 'Không lưu được nhật ký xác minh trên máy.'); }
    }

    async function recordUnstarted(owner, payload, students, errorCode) {
      if (!journal || !owner) return;
      for (const item of students) {
        const student = { studentId: item.studentId || item.id, studentName: item.studentName || item.name };
        const attemptId = globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2);
        await journalEvent(owner, payload, student, attemptId, 'NOT_STARTED', { status: 'NOT_STARTED', errorCode });
      }
    }

    async function saveCommentItem(api, payload, item) {
      const owner = journal ? (await api.getStoredAuth?.())?.userId : null;
      const student = { studentId: item.studentId || item.id, studentName: item.studentName || item.name };
      const attemptId = globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2);
      await journalEvent(owner, payload, student, attemptId, 'WRITE_STARTED', { status: 'PENDING' });
      try {
        const result = await writeCommentItem(api, payload, item);
        if (result) {
          result.studentId ||= student.studentId;
          if (owner) { result.journalAttemptId = attemptId; result.journalOwner = owner; }
          await journalEvent(owner, payload, student, attemptId, 'WRITE_RESULT', result);
        } else await journalEvent(owner, payload, student, attemptId, 'WRITE_RESULT', { status: 'UNVERIFIED' });
        return result;
      } catch (error) {
        await journalEvent(owner, payload, student, attemptId, 'WRITE_RESULT', {
          status: 'UNVERIFIED', errorCode: error.errorCode || 'WRITE_ERROR'
        });
        throw error;
      }
    }

    async function writeCommentItem(api, payload, item) {
      const studentName = item.studentName || item.name;
      const studentId = item.studentId || item.id;
      const expected = { classId: payload.classId, sessionNumber: payload.sessionNumber, slotId: payload.slotId, teacherKey: payload.teacherKey };
      const commentText = item.commentText ?? item.comment ?? '';
      const needsReceipt = Number(payload.sessionNumber) === 14 || item.studentWork || item.studentLetter || item.retryPart;
      const receipt = needsReceipt ? await partialReceipt(api, expected, studentId, {
        commentText, rating: item.rating || null, checkpointData: item.checkpointData || null,
        finalData: item.finalData || null, studentLetter: item.studentLetter || null, studentWork: item.studentWork || null
      }) : null;
      if (item.retryPart && (!receipt?.existing || receipt.existing.part !== item.retryPart)) {
        throw Object.assign(new Error('Chưa xác nhận được phần đã lưu từ lần trước. Hãy đối chiếu LMS trước khi thử lại.'), { errorCode: 'SAVE_UNVERIFIED' });
      }
      const retryPart = receipt?.existing?.part;
      const res = retryPart === 'studentWork'
        ? { success: true, status: 'VERIFIED', studentName, commentSaved: true }
        : await api.saveSingleComment({
        expected, studentName, studentId, commentText,
        rating: item.rating || null, checkpointData: item.checkpointData || null,
        finalData: item.finalData || null, studentLetter: item.studentLetter || null,
        retryLetterOnly: retryPart === 'studentLetter',
        forceOverwrite: payload.forceOverwrite !== false
      });
      if (!res?.success || res.status !== 'VERIFIED') {
        if (res?.letterError && res.commentSaved) {
          const persisted = receipt ? await receipt.store('studentLetter').then(() => true, () => false) : false;
          res.retryPart = persisted ? 'studentLetter' : null;
        }
        return res;
      }
      const activeMeta = payload.sessionNumber ? null : await api.getActiveSessionMeta?.();
      if ((Number(payload.sessionNumber || activeMeta?.sessionNumber) === 14 || item.studentWork) && api.saveStudentWork) {
        const persisted = receipt ? await receipt.store('studentWork').then(() => true, () => false) : false;
        try {
          const work = await api.saveStudentWork({ expected, studentName, studentId, studentWorkData: item.studentWork || null, commentText });
          if (!work?.success || work.status !== 'VERIFIED') throw new Error(work?.message || 'LMS chưa xác nhận sản phẩm.');
          res.studentWorkResult = work;
        } catch (error) {
          return { ...res, success: false, status: 'PARTIAL', commentSaved: true, retryPart: persisted ? 'studentWork' : null, studentWorkError: error.message,
            message: 'Đã lưu nhận xét. Cần kiểm tra sản phẩm học viên: ' + error.message };
        }
      }
      if (res.status === 'VERIFIED') {
        if (receipt) await receipt.clear().catch(() => {});
        res.studentId = studentId;
        res.verification ||= 'ACKNOWLEDGED';
        if (res.verification !== 'READ_BACK') res.status = 'SAVED';
      }
      return res;
    }

    async function verifyCommentResults(api, payload, results) {
      const candidates = results.filter(item => item?.success && item.verification !== 'READ_BACK' && item.studentId && typeof item.savedContent === 'string');
      if (!api.verifySavedComments || !candidates.length) return;
      try {
        const checked = await api.verifySavedComments(payload, candidates);
        for (const result of candidates) {
          const match = checked.find(item => item.studentId === result.studentId);
          if (match?.verified) {
            result.verification = match.scope === 'EVALUATION' ? 'EVALUATION_READ_BACK' : 'READ_BACK';
            if (!result.finalSummary) result.status = 'VERIFIED';
          }
          else Object.assign(result, { success: false, status: 'UNVERIFIED', verification: 'MISMATCH', message: 'Máy chủ đã nhận lệnh nhưng dữ liệu đọc lại chưa khớp. Hãy kiểm tra LMS.' });
          if (result.journalAttemptId) await journalEvent(result.journalOwner, payload, result, result.journalAttemptId, 'READ_BACK', result);
        }
      } catch (error) {
        for (const result of candidates) {
          result.verification = 'ACKNOWLEDGED';
          if (result.journalAttemptId) await journalEvent(result.journalOwner, payload, result, result.journalAttemptId, 'READ_BACK_FAILED', { ...result, verification: 'UNVERIFIED', errorCode: error.errorCode || 'READ_BACK_FAILED' });
        }
        await appendLog('WARN', 'Chưa đối chiếu được nhận xét: ' + error.message);
      }
    }

    async function runFillBatch(payload, controller, safePost) {
      let terminal = null;
      const postProgress = event => {
        if (event.type === 'DONE' || event.type === 'CANCELLED') terminal = event;
        else safePost(event);
      };
      try {
        await runExclusiveWrite(async () => {
          activeBatchAbortController = controller;
          try { await executeFillBatch(payload, controller.signal, postProgress); }
          finally { if (activeBatchAbortController === controller) activeBatchAbortController = null; }
        });
        if (terminal) safePost(terminal);
      } catch (error) {
        if (error.errorCode !== 'BUSY') await setState({ state: 'FILL_FAILED', currentTask: null });
        safePost({ type: 'DONE', result: { success: false, errorCode: error.errorCode || 'API_ERROR', message: error.message } });
      }
    }

    async function executeFillBatch(payload, signal, safePost) {
      const students = Array.isArray(payload.students) ? payload.students : [];
      const summaryContent = typeof payload.summary === 'string' ? payload.summary.trim() : '';
      const forceOverwrite = payload.forceOverwrite !== false;
      const api = globalThis.lmsApiClient;


      await setState({
        isCancelled: false,
        state: 'PROCESS_STUDENTS',
        currentTask: `Xử lý hàng loạt ${students.length} học viên`,
        progress: { current: 0, total: students.length, percent: 0, currentStudent: '' }
      });

      const report = {
        startTime: new Date().toISOString(),
        total: students.length,
        classId: payload.classId || null, slotId: payload.slotId || null,
        owner: (await api?.getStoredAuth?.())?.userId || null,
        savedCount: 0,
        verifiedCount: 0,
        skippedCount: 0,
        failedCount: 0,
        summarySaved: false,
        details: []
      };

      const totalSteps = students.length + (summaryContent ? 1 : 0);
      let completedSteps = 0;

      if (!api) {
        report.endTime = new Date().toISOString();
        await setState({ state: 'FILL_FAILED', currentTask: null, lastReport: report });
        safePost({
          type: 'DONE',
          savedCount: 0,
          failedCount: students.length,
          result: {
            success: false,
            code: 'GRAPHQL_CLIENT_UNAVAILABLE',
            errorCode: 'GRAPHQL_CLIENT_UNAVAILABLE',
            error: 'LMS GraphQL API Client chưa sẵn sàng.',
            message: 'LMS GraphQL API Client chưa sẵn sàng.',
            report
          }
        });
        return;
      }

      await setState({ lastReport: report });
      try { await api.refreshAttendanceForWrite?.(payload); }
      catch (error) {
        await recordUnstarted(report.owner, payload, students, error.errorCode || 'PREFLIGHT_FAILED');
        throw error;
      }
      if (summaryContent) {
        if (signal.aborted) {
          await recordUnstarted(report.owner, payload, students, 'CANCELLED');
          safePost({ type: 'CANCELLED', report });
          return;
        }
        safePost({
          type: 'PROGRESS',
          stage: 'SUMMARY',
          current: 0,
          total: students.length,
          percent: Math.round((0.3 / Math.max(1, totalSteps)) * 100),
          studentName: 'Tóm tắt buổi học (Summary)'
        });
        try {
          const sumRes = await api.saveSummary({ content: summaryContent, forceOverwrite, expected: payload });
          report.summarySaved = Boolean(sumRes && sumRes.success);
          if (!report.summarySaved) throw new Error(sumRes?.message || 'LMS chưa xác nhận lưu tóm tắt.');
        } catch (gqlErr) {
          const code = gqlErr?.errorCode || gqlErr?.code || 'GRAPHQL_ERROR';
          const isAuth = code === 'SESSION_EXPIRED' || code === 'TOKEN_EXPIRED';
          report.summarySaved = false;
          report.summaryError = gqlErr.message;
          report.summaryErrorCode = code;
          await recordUnstarted(report.owner, payload, students, 'SUMMARY_' + code);
          report.endTime = new Date().toISOString();
          await appendLog('ERROR', `[GraphQL] Lỗi lưu Summary: ${gqlErr.message}`);
          await setState({
            state: isAuth ? 'SESSION_EXPIRED' : 'FILL_FAILED',
            currentTask: null,
            ...(isAuth ? { hasSavedSession: false } : {}),
            lastReport: report
          });
          safePost({
            type: 'DONE',
            savedCount: 0,
            failedCount: students.length,
            result: {
              success: false,
              code,
              errorCode: code,
              error: gqlErr.message,
              message: gqlErr.message,
              report
            }
          });
          return;
        }
        completedSteps++;
      }

      const concurrency = Number(payload.sessionNumber) === 14 ? 2 : 3;
      const detailsByIndex = new Array(students.length);
      const started = new Set();
      let nextIdx = 0;
      let authError = null;
      let authErrObj = null;

      api.beginBatchPersist?.();
      try {
        const workerCount = Math.min(concurrency, Math.max(1, students.length));
        const workers = Array.from({ length: workerCount }, async () => {
          while (nextIdx < students.length) {
            if (signal.aborted || authError) break;
            const i = nextIdx++;
            if (signal.aborted || authError) break;
            started.add(i);

            const item = students[i];
            const studentName = item.name || item.studentName;
            const attendance = (item.attendance || '').toUpperCase();
            const percent = Math.min(99, Math.round((completedSteps / Math.max(1, totalSteps)) * 100));

            safePost({
              type: 'PROGRESS',
              stage: 'STUDENT',
              index: i,
              current: i + 1,
              total: students.length,
              percent,
              studentName
            });

            if (!api.refreshAttendanceForWrite && attendance === 'ABSENT' && !item.checkpointData) {
              report.skippedCount++;
              const skipRes = { success: true, studentName, studentId: item.studentId || item.id, status: 'SKIPPED_ABSENT', message: 'Bỏ qua do học viên vắng mặt' };
              detailsByIndex[i] = skipRes;
              completedSteps++;
              report.details = detailsByIndex.filter(Boolean);
              await setState({ lastReport: report });
              safePost({ type: 'ITEM_DONE', index: i, studentName, result: skipRes });
              continue;
            }

            try {
              const res = await saveCommentItem(api, payload, item);
              if (res && res.success && ['SAVED', 'VERIFIED'].includes(res.status)) {
                report.savedCount++;
                if (res.verification === 'READ_BACK') report.verifiedCount++;
              } else if (res && res.status && res.status.startsWith('SKIPPED')) {
                report.skippedCount++;
              } else {
                report.failedCount++;
              }
              detailsByIndex[i] = { ...(res || { studentName, status: 'FAILED', error: 'Không có phản hồi' }), studentId: item.studentId || item.id };
              completedSteps++;
              report.details = detailsByIndex.filter(Boolean);
              await setState({ lastReport: report });
              safePost({ type: 'ITEM_DONE', index: i, studentName, result: res });
            } catch (gqlErr) {
              const code = gqlErr?.errorCode || gqlErr?.code || 'GRAPHQL_ERROR';
              const isAuth = code === 'SESSION_EXPIRED' || code === 'TOKEN_EXPIRED';
              await appendLog('ERROR', `[GraphQL] Lỗi lưu nhận xét (${studentName}): ${gqlErr.message}`);
              report.failedCount++;
              const errRes = {
                success: false,
                studentName,
                studentId: item.studentId || item.id,
                status: ['SAVE_UNVERIFIED', 'TIMEOUT', 'NETWORK_ERROR'].includes(code) ? 'UNVERIFIED' : 'FAILED',
                code,
                errorCode: code,
                error: gqlErr.message,
                message: gqlErr.message
              };
              detailsByIndex[i] = errRes;
              completedSteps++;
              report.details = detailsByIndex.filter(Boolean);
              await setState({ lastReport: report });
              safePost({ type: 'ITEM_DONE', index: i, studentName, result: errRes });

              if (isAuth && !authError) {
                authError = code;
                authErrObj = gqlErr;
                break;
              }
            }
          }
        });

        await Promise.all(workers);
      } finally {
        await api.flushSessionContext?.().catch(() => {});
      }

      const unstarted = students.filter((_s, idx) => !started.has(idx));
      report.details = detailsByIndex.filter(Boolean);

      if (authError) {
        if (unstarted.length) await recordUnstarted(report.owner, payload, unstarted, authError);
        report.endTime = new Date().toISOString();
        await setState({ state: 'SESSION_EXPIRED', currentTask: null, hasSavedSession: false, lastReport: report });
        safePost({
          type: 'DONE',
          savedCount: report.savedCount,
          failedCount: report.failedCount,
          result: {
            success: false,
            code: authError,
            errorCode: authError,
            error: authErrObj?.message || 'Phiên đăng nhập đã hết hạn.',
            message: authErrObj?.message || 'Phiên đăng nhập đã hết hạn.',
            report
          }
        });
        return;
      }

      if (signal.aborted) {
        if (unstarted.length) await recordUnstarted(report.owner, payload, unstarted, 'CANCELLED');
        report.endTime = new Date().toISOString();
        await setState({ state: 'CANCELLED', currentTask: 'Đã hủy tiến trình', lastReport: report });
        safePost({ type: 'CANCELLED', current: started.size, total: students.length, report });
        return;
      }

      report.details = detailsByIndex;
      await verifyCommentResults(api, payload, report.details);
      report.readBackCount = report.details.filter(item => ['READ_BACK', 'EVALUATION_READ_BACK'].includes(item.verification)).length;
      report.verifiedCount = report.readBackCount;
      report.acknowledgedCount = report.details.filter(item => item.status === 'SAVED').length;
      for (const [index, item] of report.details.entries()) {
        if (['READ_BACK', 'EVALUATION_READ_BACK'].includes(item.verification)) safePost({ type: 'ITEM_DONE', index, result: item });
        if (item.verification === 'MISMATCH') {
          report.savedCount--;
          report.failedCount++;
          safePost({ type: 'ITEM_DONE', index, result: item });
        }
      }
      report.endTime = new Date().toISOString();
      await setState({
        state: 'COMPLETED',
        currentTask: `Hoàn tất: ${report.savedCount} thành công`,
        lastReport: report
      });
      safePost({
        type: 'DONE',
        savedCount: report.savedCount,
        failedCount: report.failedCount,
        result: { success: report.failedCount === 0, report }
      });
    }


    return {
      runExclusiveWrite, saveCommentItem, verifyCommentResults, runFillBatch, recordUnstarted,
      isWriting: () => writeInProgress,
      cancelFill: () => activeBatchAbortController?.abort()
    };
  }
  globalThis.createCommentService = createCommentService;
  if (typeof module !== 'undefined' && module.exports) module.exports = createCommentService;
})();
