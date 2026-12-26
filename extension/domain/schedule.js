/** Class schedule, attendance completeness and comment deadlines. */
(function () {
  function createLmsSchedule({ stripHtmlToText, mapAttendanceStatus, isCheckpointSession, sortAndNormalizeSlots, formatDateShort }) {
    const FINISHED_CLASS_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

    const DAY_24H_MS = 24 * 60 * 60 * 1000;
    const WEEKDAY_LABELS_VI = {
      1: 'Thứ 2',
      2: 'Thứ 3',
      3: 'Thứ 4',
      4: 'Thứ 5',
      5: 'Thứ 6',
      6: 'Thứ 7',
      7: 'CN'
    };

    function getViWeekdayOrder(dateObj) {
      if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return 99;
      const d = dateObj.getDay();
      return d === 0 ? 7 : d;
    }

    function formatMinutesHHMM(mins) {
      if (!Number.isFinite(mins)) return '';
      const norm = ((Math.round(mins) % 1440) + 1440) % 1440;
      const hh = String(Math.floor(norm / 60)).padStart(2, '0');
      const mm = String(norm % 60).padStart(2, '0');
      return `${hh}:${mm}`;
    }

    function parseDateInput(raw) {
      if (raw === null || raw === undefined || raw === '') return null;
      if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        const d = new Date(raw);
        return Number.isNaN(d.getTime()) ? null : d;
      }
      const str = String(raw).trim();
      if (!str) return null;
      const ymdMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (ymdMatch) {
        const d = new Date(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3]));
        return Number.isNaN(d.getTime()) ? null : d;
      }
      const d = new Date(str);
      return Number.isNaN(d.getTime()) ? null : d;
    }

    function parseTimeClockValue(raw) {
      if (raw === null || raw === undefined || raw === '') return null;
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        const d = new Date(raw);
        if (Number.isNaN(d.getTime())) return null;
        return {
          hours: d.getHours(),
          minutes: d.getMinutes(),
          seconds: d.getSeconds(),
          minutesOfDay: d.getHours() * 60 + d.getMinutes(),
          dateObj: d,
          isClockOnly: false,
          isEpochAnchor: d.getFullYear() < 2000
        };
      }
      const str = String(raw).trim();
      if (!str) return null;
      const hm = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
      if (hm) {
        const hours = Number(hm[1]);
        const minutes = Number(hm[2]);
        const seconds = hm[3] ? Number(hm[3]) : 0;
        if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
          return {
            hours,
            minutes,
            seconds,
            minutesOfDay: hours * 60 + minutes,
            dateObj: null,
            isClockOnly: true,
            isEpochAnchor: false
          };
        }
      }
      const d = new Date(str);
      if (Number.isNaN(d.getTime())) return null;
      return {
        hours: d.getHours(),
        minutes: d.getMinutes(),
        seconds: d.getSeconds(),
        minutesOfDay: d.getHours() * 60 + d.getMinutes(),
        dateObj: d,
        isClockOnly: false,
        isEpochAnchor: d.getFullYear() < 2000
      };
    }

    function resolveSettingTimingFallback(scheduleSettings = [], targetWeekday = 99) {
      const list = Array.isArray(scheduleSettings) ? scheduleSettings.filter(Boolean) : [];
      if (list.length === 0) return null;
      if (targetWeekday !== 99) {
        const exact = list.find((item) => {
          const d = parseDateInput(item.date || item.startTime);
          return d && d.getFullYear() >= 2000 && getViWeekdayOrder(d) === targetWeekday;
        });
        if (exact) return exact;
      }
      return list[0];
    }

    function resolveSlotTiming(slot = {}, scheduleSettings = [], defaultHour = 2) {
      const dateObj = parseDateInput(slot?.date);
      const dateWeekday = dateObj && dateObj.getFullYear() >= 2000 ? getViWeekdayOrder(dateObj) : 99;
      const settingFallback = resolveSettingTimingFallback(scheduleSettings, dateWeekday);

      const startParsed = parseTimeClockValue(slot?.startTime ?? settingFallback?.startTime);
      const endParsed = parseTimeClockValue(slot?.endTime ?? settingFallback?.endTime);

      const rawDateStr = slot?.date ? String(slot.date).trim() : '';
      const dateIsMidnightPlaceholder =
        /^\d{4}-\d{2}-\d{2}$/.test(rawDateStr) ||
        /T00:00:00(?:\.000)?Z$/i.test(rawDateStr);

      let startDate = null;
      let hasExplicitTime = false;
      let startMinutes = null;

      if (startParsed) {
        hasExplicitTime = true;
        startMinutes = startParsed.minutesOfDay;
        if (!startParsed.isClockOnly && !startParsed.isEpochAnchor && startParsed.dateObj) {
          startDate = startParsed.dateObj;
        } else if (dateObj) {
          startDate = new Date(
            dateObj.getFullYear(),
            dateObj.getMonth(),
            dateObj.getDate(),
            startParsed.hours,
            startParsed.minutes,
            startParsed.seconds || 0,
            0
          );
        }
      } else if (dateObj) {
        startDate = dateObj;
        if (!dateIsMidnightPlaceholder && !(dateObj.getHours() === 0 && dateObj.getMinutes() === 0)) {
          hasExplicitTime = true;
          startMinutes = dateObj.getHours() * 60 + dateObj.getMinutes();
        }
      }

      const durationHour = Number(slot?.sessionHour) > 0
        ? Number(slot.sessionHour)
        : (Number(defaultHour) > 0 ? Number(defaultHour) : 2);
      const durationMs = Math.round(durationHour * 60) * 60 * 1000;

      let endDate = null;
      let endMinutes = null;
      if (endParsed) {
        endMinutes = endParsed.minutesOfDay;
        if (!endParsed.isClockOnly && !endParsed.isEpochAnchor && endParsed.dateObj) {
          endDate = endParsed.dateObj;
        } else if (startDate || dateObj) {
          const base = startDate || dateObj;
          endDate = new Date(
            base.getFullYear(),
            base.getMonth(),
            base.getDate(),
            endParsed.hours,
            endParsed.minutes,
            endParsed.seconds || 0,
            0
          );
        }
      } else if (startDate && hasExplicitTime) {
        endDate = new Date(startDate.getTime() + durationMs);
        endMinutes = (startMinutes + Math.round(durationHour * 60)) % 1440;
      } else if (dateObj) {
        endDate = new Date(
          dateObj.getFullYear(),
          dateObj.getMonth(),
          dateObj.getDate(),
          23,
          59,
          59,
          999
        );
      }

      const startMs = startDate && !Number.isNaN(startDate.getTime()) ? startDate.getTime() : NaN;
      let endMs = endDate && !Number.isNaN(endDate.getTime()) ? endDate.getTime() : NaN;
      if (Number.isFinite(startMs) && (!Number.isFinite(endMs) || endMs <= startMs)) {
        endMs = startMs + durationMs;
      }

      const weekdayBase = startDate || dateObj || (settingFallback ? parseDateInput(settingFallback.date || settingFallback.startTime) : null);
      const weekdayOrder = weekdayBase && weekdayBase.getFullYear() >= 2000
        ? getViWeekdayOrder(weekdayBase)
        : 99;
      const weekdayLabel = WEEKDAY_LABELS_VI[weekdayOrder] || '';
      const timeRangeText = hasExplicitTime && Number.isFinite(startMinutes)
        ? `${formatMinutesHHMM(startMinutes)}${Number.isFinite(endMinutes) ? `–${formatMinutesHHMM(endMinutes)}` : ''}`
        : '';
      const scheduleLabel = [weekdayLabel, timeRangeText].filter(Boolean).join(' • ');

      return {
        weekdayOrder,
        weekdayLabel,
        startMinutes: Number.isFinite(startMinutes) ? startMinutes : 9999,
        endMinutes: Number.isFinite(endMinutes) ? endMinutes : 9999,
        hasExplicitTime,
        timeRangeText,
        scheduleLabel,
        startMs,
        endMs
      };
    }

    const INACTIVE_STUDENT_STATUSES = new Set([
      'DROPPED',
      'INACTIVE',
      'STOPPED',
      'TRANSFERRED',
      'PAUSED',
      'CANCELLED',
      'RESERVE',
      'QUIT',
      'WITHDRAWN',
      'NGHỈ',
      'BẢO LƯU',
      'CHUYỂN LỚP'
    ]);
    function getInactiveStudentIdSet(cls = {}) {
      const set = new Set();
      const list = Array.isArray(cls?.students) ? cls.students : [];
      for (const s of list) {
        if (!s) continue;
        const stId = String(s.student?.id || s.studentId || '').trim();
        if (!stId) continue;
        const stStatus = String(s.student?.status || '').trim().toUpperCase();
        if (s.activeInClass === false || (stStatus && INACTIVE_STUDENT_STATUSES.has(stStatus))) {
          set.add(stId);
        }
      }
      return set;
    }

    // These are the LMS attendance-level completion fields used by earlier releases.
    // They are stronger evidence than reconstructed grading fields or today's class roster.
    const COMPLETED_COMMENT = new Set(['COMMENTED', 'APPROVED', 'SENT', 'DONE', 'COMPLETED', 'REVIEWED']);
    const SENT_COMMENT = new Set(['SENT', 'SUCCESS', 'APPROVED', 'COMMENTED', 'COMPLETED']);

    function hasAttendanceCommented(att, makeupByStudentId, options = {}) {
      const status = String(att.commentStatus?.status || '').trim().toUpperCase();
      const sent = String(att.sendCommentStatus || '').trim().toUpperCase();
      if (COMPLETED_COMMENT.has(status) || SENT_COMMENT.has(sent)) return true;
      const meaningful = value => stripHtmlToText(value || '').trim().replace(/[.,\s]/g, '').length > 0;
      if (meaningful(att.comment)) return true;
      // Only an explicit content area can serve as fallback evidence; survey/rating text alone cannot.
      if (Array.isArray(att.commentByAreas) && att.commentByAreas.some(area =>
        String(area?.type || '').toUpperCase() === 'CONTENT' && meaningful(area.content))) return true;
      const id = String(att.student?.id || att.studentId || '').trim();
      return Boolean(id && makeupByStudentId instanceof Map && meaningful(makeupByStudentId.get(id)?.content));
    }

    function getSlotCommentStats(slot = {}, inactiveStudentIds = null, makeupByStudentId = null, options = {}) {
      const attendance = Array.isArray(slot.studentAttendance) ? slot.studentAttendance : [];
      const byStudent = new Map();
      let unmarked = 0;
      for (const [index, row] of attendance.entries()) {
        if (!row || typeof row !== 'object') continue;
        const studentId = String(row.student?.id || row.studentId || '').trim();
        const status = mapAttendanceStatus(row.status);
        const commented = hasAttendanceCommented(row, makeupByStudentId, options);
        if (status === 'UNMARKED' && !commented) {
          unmarked++;
          continue;
        }
        if (status === 'ABSENT' && !options.isCheckpoint) {
          if (!byStudent.has(studentId || index)) byStudent.set(studentId || index, { studentId, absent: true, commented: false });
          continue;
        }
        const key = studentId || index;
        const previous = byStudent.get(key);
        byStudent.set(key, { studentId, absent: false, commented: commented || Boolean(previous?.commented) });
      }
      const eligible = [...byStudent.values()].filter(row => !row.absent);
      const missing = eligible.filter(row => !row.commented);
      // A new enrolment or unmarked row is an attendance question, not a missing Fill.
      // Use the attendance actually recorded for the lesson, never today's roster.
      return {
        hasAttendance: attendance.length > 0,
        totalCount: attendance.length,
        nonAbsentCount: eligible.length,
        commentedCount: eligible.length - missing.length,
        missingCount: missing.length,
        unmarkedCount: unmarked,
        unverifiableCount: 0,
        issues: missing.map(row => ({ studentId: row.studentId, reason: 'MISSING_COMMENT' })),
        isDone: byStudent.size > 0 && missing.length === 0
      };
    }

    function analyzeClassScheduleAndDeadline(cls = {}, roleInfo = {}, nowMs = Date.now()) {
      const rawSlots = Array.isArray(cls?.slots) ? cls.slots : [];
      const settings = Array.isArray(cls?.scheduleSettings) ? cls.scheduleSettings : [];
      const inactiveStudentIds = getInactiveStudentIdSet(cls);
      const normalized = sortAndNormalizeSlots(rawSlots).map(({ slot, sessionNumber }) => {
        const isCp = isCheckpointSession(cls?.name || '', sessionNumber, cls?.course?.name || '');
        return {
          slot,
          sessionNumber,
          timing: resolveSlotTiming(slot, settings, cls?.sessionHour),
          stats: getSlotCommentStats(slot, inactiveStudentIds, null, { isCheckpoint: isCp, isFinal: sessionNumber === 14, students: cls.students })
        };
      });

      const isSupply = Boolean(roleInfo && roleInfo.isSupply);
      const supplySet = new Set((roleInfo?.supplySessions || []).map(Number));
      const otherSupplySet = new Set(
        (!isSupply && roleInfo && Array.isArray(roleInfo.otherSupplySessions))
          ? roleInfo.otherSupplySessions.map(n => Number(n))
          : []
      );

      let scopedSlots;
      if (isSupply) {
        // Nếu lớp Supply chưa được gán slot cụ thể trên LMS thì không rơi về 14 buổi của LEC
        scopedSlots = supplySet.size > 0
          ? normalized.filter(item => supplySet.has(Number(item.sessionNumber)))
          : [];
      } else if (otherSupplySet.size > 0) {
        // Lớp LEC: bỏ qua các buổi đã có GV khác đứng SUP dạy thay khỏi cảnh báo thiếu nhận xét của LEC
        scopedSlots = normalized.filter(item => !otherSupplySet.has(Number(item.sessionNumber)));
      } else {
        scopedSlots = normalized;
      }

      const undonePendingInWindow = [];
      const undoneOverdueInWindow = [];
      let latestFinishedSlot = null;
      let ongoingSlot = null;
      let nextUpcomingSlot = null;

      for (const item of scopedSlots) {
        const { startMs, endMs } = item.timing;
        if (!Number.isFinite(endMs)) {
          // Unknown time cannot establish a Fill deadline.
          continue;
        }

        if (Number.isFinite(startMs) && startMs <= nowMs && nowMs < endMs) {
          if (!ongoingSlot || endMs < ongoingSlot.timing.endMs) {
            ongoingSlot = item;
          }
          continue;
        }

        if (endMs <= nowMs) {
          if (!latestFinishedSlot || endMs >= latestFinishedSlot.timing.endMs) {
            latestFinishedSlot = item;
          }
          {
            const needsComment = item.stats.missingCount > 0 && endMs >= nowMs - FINISHED_CLASS_GRACE_MS;
            if (needsComment) {
              const deadlineMs = endMs + DAY_24H_MS;
              const entry = { ...item, deadlineMs };
              if (deadlineMs > nowMs) {
                undonePendingInWindow.push(entry);
              } else {
                undoneOverdueInWindow.push(entry);
              }
            }
          }
        } else if (!nextUpcomingSlot || endMs < nextUpcomingSlot.timing.endMs) {
          nextUpcomingSlot = item;
        }
      }

      undonePendingInWindow.sort((a, b) => a.deadlineMs - b.deadlineMs);
      undoneOverdueInWindow.sort((a, b) => b.timing.endMs - a.timing.endMs);

      let commentStatus = {
        state: 'none',
        sessionNumber: null,
        endMs: null,
        deadlineMs: null,
        missingCount: 0,
        nonAbsentCount: 0
      };

      if (undonePendingInWindow.length > 0) {
        const target = undonePendingInWindow[0];
        commentStatus = {
          state: 'pending',
          sessionNumber: target.sessionNumber,
          endMs: target.timing.endMs,
          deadlineMs: target.deadlineMs,
          missingCount: target.stats.missingCount,
          unmarkedCount: target.stats.unmarkedCount,
          unverifiableCount: target.stats.unverifiableCount,
          issues: target.stats.issues,
          nonAbsentCount: target.stats.nonAbsentCount
        };
      } else if (undoneOverdueInWindow.length > 0) {
        const target = undoneOverdueInWindow[0];
        commentStatus = {
          state: 'overdue',
          sessionNumber: target.sessionNumber,
          endMs: target.timing.endMs,
          deadlineMs: target.deadlineMs,
          missingCount: target.stats.missingCount,
          unmarkedCount: target.stats.unmarkedCount,
          unverifiableCount: target.stats.unverifiableCount,
          issues: target.stats.issues,
          nonAbsentCount: target.stats.nonAbsentCount
        };
      } else if (ongoingSlot) {
        commentStatus = {
          state: 'ongoing',
          sessionNumber: ongoingSlot.sessionNumber,
          endMs: ongoingSlot.timing.endMs,
          deadlineMs: ongoingSlot.timing.endMs + DAY_24H_MS,
          missingCount: 0,
          nonAbsentCount: ongoingSlot.stats.nonAbsentCount
        };
      } else if (latestFinishedSlot && latestFinishedSlot.stats.hasAttendance && latestFinishedSlot.stats.isDone) {
        commentStatus = {
          state: 'done',
          sessionNumber: latestFinishedSlot.sessionNumber,
          endMs: latestFinishedSlot.timing.endMs,
          deadlineMs: latestFinishedSlot.timing.endMs + DAY_24H_MS,
          missingCount: 0,
          nonAbsentCount: latestFinishedSlot.stats.nonAbsentCount
        };
      } else if (nextUpcomingSlot) {
        commentStatus = {
          state: 'upcoming',
          sessionNumber: nextUpcomingSlot.sessionNumber,
          endMs: nextUpcomingSlot.timing.endMs,
          deadlineMs: null,
          missingCount: 0,
          nonAbsentCount: 0
        };
      }

      const activeSlot =
        undonePendingInWindow[0] ||
        ongoingSlot ||
        undoneOverdueInWindow[0] ||
        latestFinishedSlot ||
        nextUpcomingSlot ||
        scopedSlots[scopedSlots.length - 1] ||
        (!isSupply ? normalized[normalized.length - 1] : null) ||
        null;

      let scheduleTiming = activeSlot ? activeSlot.timing : resolveSlotTiming({}, settings, cls?.sessionHour);
      if (!scheduleTiming || (scheduleTiming.weekdayOrder === 99 && scheduleTiming.startMinutes === 9999)) {
        const fallback = resolveSlotTiming({}, settings, cls?.sessionHour);
        if (fallback) scheduleTiming = fallback;
      }

      return {
        weekdayOrder: scheduleTiming.weekdayOrder,
        weekdayLabel: scheduleTiming.weekdayLabel,
        startMinutes: scheduleTiming.startMinutes,
        endMinutes: scheduleTiming.endMinutes,
        timeRangeText: scheduleTiming.timeRangeText,
        scheduleLabel: scheduleTiming.scheduleLabel,
        commentStatus,
        pendingSessions: [...undonePendingInWindow, ...undoneOverdueInWindow].map(item => ({
          sessionNumber: item.sessionNumber, slotId: item.slot._id, endMs: item.timing.endMs,
          deadlineMs: item.deadlineMs, ...item.stats
        }))
      };
    }

    function resolveClassFinishTimeMs(cls = {}) {
      const slots = sortAndNormalizeSlots(cls?.slots || []);
      const count = Number(cls?.numberOfSessions || cls?.course?.numberOfSession) || 14;
      const finished = /^(finished|completed|đã kết thúc|hoàn thành)$/i.test(cls?.status || cls?.statusText || '');
      const final = slots.find(x => x.sessionNumber === count) || (finished ? slots.at(-1) : null);
      const finalEnd = final && resolveSlotTiming(final.slot, cls.scheduleSettings, cls.sessionHour).endMs;
      const declared = Date.parse(cls?.endDate);
      // Ưu tiên giờ kết thúc demo thực tế, không lấy buổi mới nhất của lớp đang học dở.
      if (Number.isFinite(finalEnd) && (final.sessionNumber === count || !Number.isFinite(declared))) return finalEnd;
      return Number.isFinite(declared) ? declared : NaN;
    }

    function isFinishedWithinGrace(cls, nowMs) {
      const finish = resolveClassFinishTimeMs(cls);
      return !Number.isFinite(finish) || nowMs < finish + FINISHED_CLASS_GRACE_MS;
    }

    function isCurrentClass(cls, nowMs) {
      const status = String(cls?.status || cls?.statusText || '').trim();
      if (/^(finished|completed|đã kết thúc|hoàn thành)$/i.test(status)) return isFinishedWithinGrace(cls, nowMs);
      if (!/^(running|đang diễn ra)$/i.test(status)) return false;
      return true;
    }

    function collectPendingRows(cls, role, nowMs) {
      if (!Array.isArray(cls.slots) || !cls.slots.length) throw new Error('LMS thiếu danh sách buổi học.');
      const inactive = getInactiveStudentIdSet(cls);
      const rows = [];
      for (const { slot, sessionNumber } of sortAndNormalizeSlots(cls.slots)) {
        if (role.isSupply ? !role.supplySessions.includes(sessionNumber) : role.otherSupplySessions.includes(sessionNumber)) continue;
        const { endMs } = resolveSlotTiming(slot, cls.scheduleSettings, cls.sessionHour);
        if (!Number.isFinite(endMs)) throw new Error('LMS thiếu giờ học.');
        if (endMs > nowMs || endMs < nowMs - FINISHED_CLASS_GRACE_MS) continue;
        if (!Array.isArray(slot.studentAttendance)) throw new Error('LMS thiếu dữ liệu điểm danh.');
        const stats = getSlotCommentStats(slot, inactive, null, {
          isCheckpoint: isCheckpointSession(cls.name, sessionNumber, cls.course?.name),
          isFinal: sessionNumber === 14, students: cls.students
        });
        if (stats.missingCount > 0) rows.push({
          code: cls.name || cls.classCode, sessionNumber, endMs, supply: role.isSupply,
          done: stats.commentedCount, total: stats.nonAbsentCount,
          ...(stats.unmarkedCount || !stats.hasAttendance ? { unmarked: true } : {}),
          ...(stats.unverifiableCount ? { needsVerification: true } : {})
        });
      }
      return rows;
    }

    function isSlotCommentDone(slot, inactiveStudentIds = null, options = {}) {
      const stats = getSlotCommentStats(slot, inactiveStudentIds, null, options);
      return Boolean(stats.hasAttendance && stats.isDone && stats.commentedCount > 0);
    }

    return {
      FINISHED_CLASS_GRACE_MS,
      resolveSlotTiming,
      getInactiveStudentIdSet,
      getSlotCommentStats,
      analyzeClassScheduleAndDeadline,
      resolveClassFinishTimeMs,
      isFinishedWithinGrace,
      isCurrentClass,
      collectPendingRows
    };
  }
  globalThis.createLmsSchedule = createLmsSchedule;
  if (typeof module !== 'undefined' && module.exports) module.exports = createLmsSchedule;
})();
