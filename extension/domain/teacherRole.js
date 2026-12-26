/** Teacher identity matching and class/session responsibility. */
(function () {
  function createTeacherRole({ resolveSlotTiming, sortAndNormalizeSlots }) {
    function normalizePersonName(value = '') {
      return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
    }

    function buildAuthIdentityBuckets(authInfo = {}) {
      const emailSet = new Set();
      const userSet = new Set();
      const nameSet = new Set();
      const addEmail = (val) => {
        const clean = String(val || '').trim().toLowerCase();
        if (!clean) return;
        emailSet.add(clean);
        if (clean.includes('@')) {
          const local = clean.split('@')[0].trim();
          if (local) userSet.add(local);
        }
      };
      const addUser = (val) => {
        const clean = String(val || '').trim().toLowerCase();
        if (clean) userSet.add(clean);
      };
      const addName = (val) => {
        const clean = normalizePersonName(val);
        if (clean) nameSet.add(clean);
      };

      addEmail(authInfo.email);
      if (Array.isArray(authInfo.candidateEmails)) authInfo.candidateEmails.forEach(addEmail);
      addUser(authInfo.username);
      if (Array.isArray(authInfo.candidateUsernames)) authInfo.candidateUsernames.forEach(addUser);
      addName(authInfo.fullName);
      if (Array.isArray(authInfo.candidateFullNames)) authInfo.candidateFullNames.forEach(addName);
      return { emailSet, userSet, nameSet };
    }

    function isCurrentTeacherMatch(teacherObj, authInfo = {}) {
      if (!teacherObj || typeof teacherObj !== 'object') return false;
      const tId = String(teacherObj.id || teacherObj._id || '').trim();
      const tUserRef = String(teacherObj.user || '').trim();
      const myTeacherId = String(authInfo.teacherId || '').trim();
      const myUserId = String(authInfo.userId || '').trim();
      if (tId && ((myTeacherId && tId === myTeacherId) || (myUserId && tId === myUserId))) {
        return true;
      }
      if (tUserRef && ((myUserId && tUserRef === myUserId) || (myTeacherId && tUserRef === myTeacherId))) {
        return true;
      }
      if (tId && myTeacherId && tId !== myTeacherId) return false;
      const { emailSet, userSet, nameSet } = buildAuthIdentityBuckets(authInfo);

      const tEmail = String(teacherObj.email || '').trim().toLowerCase();
      if (tEmail && emailSet.has(tEmail)) return true;

      const tUser = String(teacherObj.username || '').trim().toLowerCase();
      const tCode = String(teacherObj.code || '').trim().toLowerCase();
      if (tUser && userSet.has(tUser)) return true;
      if (tCode && userSet.has(tCode)) return true;

      const tFullName = normalizePersonName(teacherObj.fullName || '');
      if (tFullName && nameSet.has(tFullName)) return true;
      return false;
    }

    const EXPLICIT_SUPPLY_ROLE_REGEX = /\bSUP\b|SUPPLY|SUBSTITUTE|\bSUB\b|\bSP\b|\bGVDT\b|DẠY THAY|THAY THẾ/i;
    const EXPLICIT_NON_LEC_ROLE_REGEX = /\bSUP\b|SUPPLY|SUBSTITUTE|\bSUB\b|\bSP\b|\bGVDT\b|DẠY THAY|THAY THẾ|\bTA\b|TRỢ GIẢNG|TEACHING ASSISTANT|OBSERVER|DỰ THÍNH/i;
    const EXPLICIT_LEC_ROLE_REGEX = /\bLEC\b|LECTURER|MAIN TEACHER|CHỦ NHIỆM|GIẢNG VIÊN(?:\s+CHÍNH)?|\bGV\b/i;

    function getTeacherRoleText(entry) {
      const shortName = String(entry?.role?.shortName || '').trim();
      const fullName = String(entry?.role?.name || '').trim();
      if (!shortName) return fullName;
      if (!fullName) return shortName;
      if (shortName.toLowerCase() === fullName.toLowerCase()) return fullName;
      return `${shortName} ${fullName}`.trim();
    }

    function classifyTeacherRole(roleStr = '') {
      const clean = String(roleStr || '').trim();
      if (!clean) return 'UNKNOWN';
      if (EXPLICIT_SUPPLY_ROLE_REGEX.test(clean)) return 'SUPPLY';
      if (EXPLICIT_NON_LEC_ROLE_REGEX.test(clean)) return 'NON_LEC';
      if (EXPLICIT_LEC_ROLE_REGEX.test(clean)) return 'LEC';
      return 'OTHER';
    }

    function isExplicitSupplyRole(roleStr = '') {
      return classifyTeacherRole(roleStr) === 'SUPPLY';
    }

    function enrichAuthFromTeacherObj(authInfo, teacherObj) {
      if (!authInfo || !teacherObj || typeof teacherObj !== 'object') return false;
      let changed = false;
      const tid = String(teacherObj.id || teacherObj._id || '').trim();
      const uRef = String(teacherObj.user || '').trim();
      const uname = String(teacherObj.username || '').trim().toLowerCase();
      const email = String(teacherObj.email || '').trim().toLowerCase();
      const fullName = String(teacherObj.fullName || '').trim();

      if (tid && !authInfo.teacherId) {
        authInfo.teacherId = tid;
        changed = true;
      }
      if (uRef && !authInfo.userId) {
        authInfo.userId = uRef;
        changed = true;
      }
      if (uname && !authInfo.username) {
        authInfo.username = uname;
        changed = true;
      }
      if (fullName && !authInfo.fullName) {
        authInfo.fullName = fullName;
        changed = true;
      }
      if (email) {
        if (!authInfo.email) authInfo.email = email;
        if (!Array.isArray(authInfo.candidateEmails)) authInfo.candidateEmails = [];
        if (!authInfo.candidateEmails.includes(email)) {
          authInfo.candidateEmails.push(email);
          changed = true;
        }
      }
      if (uname) {
        if (!Array.isArray(authInfo.candidateUsernames)) authInfo.candidateUsernames = [];
        if (!authInfo.candidateUsernames.includes(uname)) {
          authInfo.candidateUsernames.push(uname);
          changed = true;
        }
      }
      if (fullName) {
        if (!Array.isArray(authInfo.candidateFullNames)) authInfo.candidateFullNames = [];
        if (!authInfo.candidateFullNames.includes(fullName)) {
          authInfo.candidateFullNames.push(fullName);
          changed = true;
        }
      }
      return changed;
    }

    function enrichAuthFromClassesList(classesList = [], authInfo = {}) {
      let anyTeacherIdDiscovered = null;
      let discoveredProfile = null;
      for (const cls of classesList) {
        if (!cls || typeof cls !== 'object') continue;
        const entries = [];
        if (Array.isArray(cls.teachers)) {
          cls.teachers.forEach(t => { if (t?.teacher) entries.push(t.teacher); });
        }
        if (Array.isArray(cls.slots)) {
          cls.slots.forEach((sl) => {
            if (Array.isArray(sl?.teachers)) sl.teachers.forEach(t => { if (t?.teacher) entries.push(t.teacher); });
            if (Array.isArray(sl?.teacherAttendance)) sl.teacherAttendance.forEach(ta => { if (ta?.teacher) entries.push(ta.teacher); });
          });
        }
        for (const tObj of entries) {
          if (!isCurrentTeacherMatch(tObj, authInfo)) continue;
          const tid = String(tObj.id || tObj._id || '').trim();
          const changed = enrichAuthFromTeacherObj(authInfo, tObj);
          if (changed && tid) {
            anyTeacherIdDiscovered = tid;
            discoveredProfile = {
              email: tObj.email || authInfo.email || '',
              username: tObj.username || authInfo.username || '',
              fullName: tObj.fullName || authInfo.fullName || '',
              profileResolved: true
            };
          }
        }
      }
      return anyTeacherIdDiscovered ? { teacherId: anyTeacherIdDiscovered, profile: discoveredProfile } : null;
    }

    function pickMainTeacherName(cls = {}) {
      const list = Array.isArray(cls?.teachers) ? cls.teachers : [];
      const activeLec = list.find(t => t && t.isActive !== false && !isExplicitSupplyRole(getTeacherRoleText(t)));
      const first = activeLec || list[0] || null;
      return first?.teacher?.fullName || first?.teacher?.username || '';
    }

    function analyzeClassTeacherRole(cls, authInfo = {}, nowMs = Date.now()) {
      const buildLecResult = (otherEntries = [], extraMeta = {}) => {
        const otherMap = {};
        const otherSet = new Set();
        for (const item of otherEntries) {
          const sNum = Number(item?.sessionNumber);
          if (!Number.isFinite(sNum)) continue;
          otherSet.add(sNum);
          if (item.teacherName && !otherMap[sNum]) {
            otherMap[sNum] = item.teacherName;
          }
        }
        return {
          roleType: 'LEC',
          roleSource: extraMeta.roleSource || 'lms',
          isSupply: false,
          isLec: true,
          supplySessions: [],

          otherSupplySessions: Array.from(otherSet).sort((a, b) => a - b),
          otherSupplyBySession: otherMap,
          supplyUnassignedSlots: false,


          roleResolved: extraMeta.roleResolved !== false,
          needsRoleHydration: Boolean(extraMeta.needsRoleHydration),
          _otherExplicitLecSlotCount: Number(extraMeta.otherExplicitLecSlotCount || 0),
          _classOtherExplicitLecCount: Number(extraMeta.classOtherExplicitLecCount || 0),
          _otherSupplyEntries: Array.isArray(extraMeta.rawOtherEntries) ? extraMeta.rawOtherEntries : []
        };
      };

      if (!cls || typeof cls !== 'object') return buildLecResult();

      let matchedCount = 0;
      let classMeExplicitLec = false;
      let classMeExplicitSupply = false;
      let classOtherExplicitLecCount = 0;

      let inactiveMatchedCount = 0;
      let inactiveClassMeExplicitLec = false;
      let inactiveClassMeExplicitSupply = false;

      const classTeachers = Array.isArray(cls.teachers) ? cls.teachers : [];
      for (const entry of classTeachers) {
        if (!entry) continue;
        const roleStr = getTeacherRoleText(entry);
        const roleKind = classifyTeacherRole(roleStr);
        const matched = isCurrentTeacherMatch(entry.teacher, authInfo);
        if (entry.isActive === false) {
          if (matched) {
            inactiveMatchedCount++;
            if (roleKind === 'LEC') inactiveClassMeExplicitLec = true;
            else if (roleKind === 'SUPPLY') inactiveClassMeExplicitSupply = true;
          }
          continue;
        }
        if (matched) {
          matchedCount++;
          if (roleKind === 'LEC') {
            classMeExplicitLec = true;
          } else if (roleKind === 'SUPPLY') {
            classMeExplicitSupply = true;
          }
        } else if (roleKind === 'LEC') {
          classOtherExplicitLecCount++;
        }
      }

      const rawSlots = Array.isArray(cls.slots) ? cls.slots : [];
      const hasSlotTeacherData = rawSlots.some(s => Array.isArray(s?.teachers) && s.teachers.length > 0);
      const myExplicitLecSlots = [];
      const myExplicitSupplySlots = [];
      const myAmbiguousSlots = [];
      const attendanceOnlySlots = [];
      const otherSupplySlotEntries = [];
      let otherExplicitLecSlotCount = 0;
      let otherMainCandidateSlotCount = 0;

      const inactiveExplicitLecSlots = [];
      const inactiveExplicitSupplySlots = [];
      const inactiveAmbiguousSlots = [];

      if (rawSlots.length > 0) {
        const normalized = sortAndNormalizeSlots(rawSlots);
        for (const { slot, sessionNumber } of normalized) {
          const slotTeachers = Array.isArray(slot && slot.teachers) ? slot.teachers : [];
          let slotMeMatched = false;
          let slotMeExplicitLec = false;
          let slotMeExplicitSupply = false;
          let slotMeAmbiguous = false;
          let slotOtherExplicitLec = false;
          let slotOtherMainCandidate = false;
          let slotOtherExplicitSupply = false;
          let otherSupplyTeacherName = '';
          let otherSupplyTeacherObj = null;

          let slotMeInactiveLec = false;
          let slotMeInactiveSupply = false;
          let slotMeInactiveAmbiguous = false;

          for (const entry of slotTeachers) {
            if (!entry) continue;
            const roleStr = getTeacherRoleText(entry);
            const roleKind = classifyTeacherRole(roleStr);
            const matched = isCurrentTeacherMatch(entry.teacher, authInfo);
            if (entry.isActive === false) {
              if (matched) {
                inactiveMatchedCount++;
                if (roleKind === 'LEC') slotMeInactiveLec = true;
                else if (roleKind === 'SUPPLY') slotMeInactiveSupply = true;
                else if (roleKind === 'OTHER' || roleKind === 'UNKNOWN') slotMeInactiveAmbiguous = true;
              }
              continue;
            }
            if (matched) {
              matchedCount++;
              slotMeMatched = true;
              if (roleKind === 'LEC') {
                slotMeExplicitLec = true;
              } else if (roleKind === 'SUPPLY') {
                slotMeExplicitSupply = true;
              } else if (roleKind === 'OTHER' || roleKind === 'UNKNOWN') {
                slotMeAmbiguous = true;
              }
            } else if (roleKind === 'SUPPLY') {
              slotOtherExplicitSupply = true;
              if (!otherSupplyTeacherName) {
                otherSupplyTeacherName = entry.teacher?.fullName || entry.teacher?.username || '';
              }
              if (!otherSupplyTeacherObj && entry.teacher) {
                otherSupplyTeacherObj = entry.teacher;
              }
            } else if (roleKind === 'LEC') {
              slotOtherExplicitLec = true;
              slotOtherMainCandidate = true;
            } else if (roleKind === 'OTHER' || roleKind === 'UNKNOWN') {
              slotOtherMainCandidate = true;
            }
          }

          if (slotMeInactiveLec) inactiveExplicitLecSlots.push({ sessionNumber, slot });
          else if (slotMeInactiveSupply) inactiveExplicitSupplySlots.push({ sessionNumber, slot });
          else if (slotMeInactiveAmbiguous) inactiveAmbiguousSlots.push({ sessionNumber, slot });

          const attendanceMatch = Array.isArray(slot?.teacherAttendance) && slot.teacherAttendance.some(ta =>
            ta && isCurrentTeacherMatch(ta.teacher, authInfo) && !/^(ABSENT|NOT_ATTENDED|VẮNG)$/i.test(String(ta.status || '')));
          let attMatch = false;
          if (slotMeExplicitLec) {
            myExplicitLecSlots.push({ sessionNumber, slot });
          } else if (slotMeExplicitSupply) {
            myExplicitSupplySlots.push({ sessionNumber, slot });
          } else if (slotMeAmbiguous) {
            myAmbiguousSlots.push({ sessionNumber, slot });
            if (attendanceMatch) {
              attMatch = true;
              attendanceOnlySlots.push({ sessionNumber, slot });
            }
          } else if (!slotMeMatched && attendanceMatch) {
            attMatch = true;
            matchedCount++;
            attendanceOnlySlots.push({ sessionNumber, slot });
          }

          if (!slotMeExplicitLec && !slotMeExplicitSupply && !attMatch && slotOtherExplicitSupply) {
            otherSupplySlotEntries.push({ sessionNumber, slot, teacherName: otherSupplyTeacherName, teacherObj: otherSupplyTeacherObj });
          }

          if (!slotMeExplicitLec) {
            if (slotOtherExplicitLec) otherExplicitLecSlotCount++;
            if (slotOtherMainCandidate) otherMainCandidateSlotCount++;
          }
        }
      }

      // Fallback cho trường hợp LMS đánh dấu entry cũ (buổi Supply hoặc LEC đã qua) là isActive: false
      const hasAnyActiveSlotAssignment =
        myExplicitLecSlots.length > 0 ||
        myExplicitSupplySlots.length > 0 ||
        myAmbiguousSlots.length > 0 ||
        attendanceOnlySlots.length > 0;

      if (
        inactiveMatchedCount > 0 &&
        (matchedCount === 0 || (!hasAnyActiveSlotAssignment && !classMeExplicitLec && !classMeExplicitSupply))
      ) {
        matchedCount += inactiveMatchedCount;
        if (inactiveClassMeExplicitLec) classMeExplicitLec = true;
        if (inactiveClassMeExplicitSupply) classMeExplicitSupply = true;
        myExplicitLecSlots.push(...inactiveExplicitLecSlots);
        myExplicitSupplySlots.push(...inactiveExplicitSupplySlots);
        myAmbiguousSlots.push(...inactiveAmbiguousSlots);
      }

      for (const assignment of inactiveExplicitSupplySlots) {
        if (!myExplicitSupplySlots.some(item => item.sessionNumber === assignment.sessionNumber)) myExplicitSupplySlots.push(assignment);
      }
      const hasAnyExplicitOrAmbSlot =
        myExplicitLecSlots.length > 0 ||
        myExplicitSupplySlots.length > 0 ||
        myAmbiguousSlots.length > 0 ||
        attendanceOnlySlots.length > 0;

      const slotDominantOtherLec =
        hasSlotTeacherData &&
        (otherExplicitLecSlotCount >= Math.max(3, Math.ceil(rawSlots.length / 2)) ||
         (otherExplicitLecSlotCount >= 2 && otherSupplySlotEntries.length > 0));

      if (matchedCount === 0) {
        const hasOtherTeacherEvidence =
          otherExplicitLecSlotCount > 0 ||
          classOtherExplicitLecCount > 0 ||
          otherSupplySlotEntries.length > 0;
        const needsRoleHydration = Boolean(rawSlots.length === 0 || !hasSlotTeacherData || hasOtherTeacherEvidence);
        if (slotDominantOtherLec) {
          return {
            ...buildLecResult(otherSupplySlotEntries, {
              roleResolved: false,
              needsRoleHydration,
              otherExplicitLecSlotCount,
              classOtherExplicitLecCount,
              rawOtherEntries: otherSupplySlotEntries
            }),
            roleType: 'OTHER_LEC',
            isLec: false,
            isOtherTeacherClass: true
          };
        }
        return buildLecResult(otherSupplySlotEntries, {
          roleResolved: false,
          needsRoleHydration,
          otherExplicitLecSlotCount,
          classOtherExplicitLecCount,
          rawOtherEntries: otherSupplySlotEntries
        });
      }

      // Nếu không có slot dạy thay rõ ràng và có đánh dấu LEC -> chắc chắn là lớp LEC
      if (classMeExplicitLec || myExplicitLecSlots.length > 0) {
        return buildLecResult(otherSupplySlotEntries, { roleSource: classMeExplicitLec ? 'class-assignment' : 'slot-assignment' });
      }

      // Khi mới khớp qua cls.teachers với role null và chưa có slot teacher rõ ràng -> vẫn cần hydrate GetClassById
      const onlyUnresolvedClassNullMatch =
        !classMeExplicitLec &&
        !classMeExplicitSupply &&
        !hasAnyExplicitOrAmbSlot;
      if (onlyUnresolvedClassNullMatch && (rawSlots.length === 0 || !hasSlotTeacherData || classOtherExplicitLecCount > 0 || otherExplicitLecSlotCount > 0 || otherSupplySlotEntries.length > 0)) {
        return {
          ...buildLecResult(otherSupplySlotEntries, {
            roleResolved: false,
            needsRoleHydration: true,
            otherExplicitLecSlotCount,
            classOtherExplicitLecCount,
            rawOtherEntries: otherSupplySlotEntries
          }),
          ...(slotDominantOtherLec ? { roleType: 'OTHER_LEC', isLec: false, isOtherTeacherClass: true } : {})
        };
      }

      const dedupeSlots = (items) => {
        const bySession = new Map();
        for (const item of items) {
          if (!item || !Number.isFinite(Number(item.sessionNumber))) continue;
          const key = Number(item.sessionNumber);
          if (!bySession.has(key)) bySession.set(key, item);
        }
        return Array.from(bySession.values()).sort((a, b) => a.sessionNumber - b.sessionNumber);
      };

      const supplyThreshold = Math.max(2, Math.floor(rawSlots.length / 4));
      const candidateIsolatedSlots = dedupeSlots([
        ...myExplicitSupplySlots,
        ...myAmbiguousSlots,
        ...attendanceOnlySlots
      ]);

      let assignedSlots = [];
      let isConfirmedSupply = false;

      if (myExplicitSupplySlots.length > 0) {
        assignedSlots = dedupeSlots([
          ...myExplicitSupplySlots,
          ...(otherMainCandidateSlotCount >= 2 && candidateIsolatedSlots.length <= supplyThreshold
            ? candidateIsolatedSlots
            : attendanceOnlySlots)
        ]);
        isConfirmedSupply = true;
      } else if (classMeExplicitSupply) {
        assignedSlots = candidateIsolatedSlots;
        isConfirmedSupply = true;
      } else {
        const otherDominantCount = Math.max(otherExplicitLecSlotCount, otherMainCandidateSlotCount);
        const hasOtherDominantLec =
          otherExplicitLecSlotCount >= 2 ||
          (rawSlots.length > 0 && otherMainCandidateSlotCount >= Math.max(3, Math.ceil(rawSlots.length / 2)));

        if (
          hasOtherDominantLec &&
          candidateIsolatedSlots.length > 0 &&
          candidateIsolatedSlots.length <= supplyThreshold &&
          candidateIsolatedSlots.length * 2 < otherDominantCount
        ) {
          assignedSlots = candidateIsolatedSlots;
          isConfirmedSupply = true;
        }
      }

      // Khi LMS giữ phân công cũ, đối chiếu giáo viên thực tế của từng buổi.
      // Chỉ xét các buổi đã kết thúc, không tính buổi tương lai vào tỷ lệ.
      const elapsed = new Set(rawSlots.filter(slot => {
        const end = resolveSlotTiming(slot, cls.scheduleSettings, cls.sessionHour).endMs;
        return Number.isFinite(end) && end <= nowMs;
      }));
      const taught = attendanceOnlySlots.filter(({ slot }) => elapsed.has(slot));
      if (!isConfirmedSupply && !classMeExplicitSupply && !myExplicitSupplySlots.length &&
          taught.length >= 3 && taught.length > supplyThreshold && taught.length * 3 >= elapsed.size * 2 &&
          ((!classOtherExplicitLecCount && !otherExplicitLecSlotCount) || taught.every(({ slot }) => {
            const active = (slot.teachers || []).filter(t => t && t.isActive !== false);
            return active.length === 1 && classifyTeacherRole(getTeacherRoleText(active[0])) === 'LEC'
              && slot.teacherAttendance.length === 1;
          }))) {
        return buildLecResult(otherSupplySlotEntries, { roleSource: 'attendance' });
      }
      if (!isConfirmedSupply) {
        return buildLecResult(otherSupplySlotEntries, { roleResolved: false, needsRoleHydration: true });
      }
      return buildSupplyRoleFromAssignedSlots(assignedSlots, classMeExplicitSupply ? 'class-assignment' : (myExplicitSupplySlots.length || myAmbiguousSlots.length ? 'slot-assignment' : 'attendance'));
    }

    function buildSupplyRoleFromAssignedSlots(assignedSlots = [], roleSource = 'lms') {
      const uniqueSessions = Array.from(new Set(assignedSlots.map(x => x.sessionNumber))).sort((a, b) => a - b);
      return {
        roleType: 'SUPPLY',
        roleSource,
        isSupply: true,
        isLec: false,
        supplySessions: uniqueSessions,
        otherSupplySessions: [],
        otherSupplyBySession: {},
        supplyUnassignedSlots: assignedSlots.length === 0,
        roleResolved: true,
        needsRoleHydration: assignedSlots.length === 0
      };
    }

    return {
      enrichAuthFromClassesList,
      pickMainTeacherName,
      analyzeClassTeacherRole
    };
  }
  globalThis.createTeacherRole = createTeacherRole;
  if (typeof module !== 'undefined' && module.exports) module.exports = createTeacherRole;
})();
