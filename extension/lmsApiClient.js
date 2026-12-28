/**
 * MindX LMS Direct GraphQL API Client (Zero-Tab)
 * Gọi GraphQL và gia hạn phiên Firebase trực tiếp trong Service Worker.
 */
(() => {
  const LMS_GRAPHQL_URL = 'https://lms-api.mindx.edu.vn/';
  const CLASS_CTX_KEY = 'mindx_lms_active_class_ctx';
  const SESSION_CTX_KEY = 'mindx_lms_active_session_ctx';

  let activeClassContext = null;
  let activeSessionContext = null;
  let sessionPersistDeferred = false;
  let sessionPersistDirty = false;

  async function persistContext(key, value) {
    if (key === SESSION_CTX_KEY) {
      if (value && value !== activeSessionContext) return;
      if (sessionPersistDeferred && value) {
        sessionPersistDirty = true;
        return;
      }
      if (!value) sessionPersistDirty = false;
    }
    const area = globalThis.chrome?.storage?.session || getSessionStorageArea();
    if (!area) return;
    await area.set({ [key]: value }).catch(() => console.warn('Không ghi được ngữ cảnh LMS.'));
  }

  async function loadContext(key) {
    const area = globalThis.chrome?.storage?.session || getSessionStorageArea();
    if (!area) return null;
    try {
      const res = await area.get(key);
      return res ? res[key] || null : null;
    } catch (_) {
      return null;
    }
  }

  async function ensureClassContext() {
    if (activeClassContext) return activeClassContext;
    const epoch = classEpoch;
    const stored = await loadContext(CLASS_CTX_KEY);
    if (epoch !== classEpoch) throw contextError();
    activeClassContext ||= stored;
    return activeClassContext;
  }

  async function ensureSessionContext() {
    if (activeSessionContext) return activeSessionContext;
    const epoch = sessionEpoch;
    const stored = await loadContext(SESSION_CTX_KEY);
    if (epoch !== sessionEpoch) throw contextError();
    activeSessionContext ||= stored;
    return activeSessionContext;
  }

  function getQueries() {
    return globalThis.LMS_GRAPHQL_QUERIES || {};
  }

  const createAuth = typeof module !== 'undefined' && module.exports
    ? require('./auth/sessionManager.js') : globalThis.createLmsAuth;
  const {
    parseJwtPayload, getSessionStorageArea, getStoredAuth, saveJwtToken,
    saveTeacherId, captureFirebaseSession, getValidAuth, resumeAuthCapture,
    disconnectAuth, jwtOwner, sameFirebaseProject, isTokenFresh, authError,
    getLatestAuth
  } = createAuth({
    contextError,
    invalidateContexts: async () => {
      resetContexts();
      await Promise.all([persistContext(CLASS_CTX_KEY, null), persistContext(SESSION_CTX_KEY, null)]);
    }
  });

  async function checkSession() {
    const auth = await getValidAuth();
    const data = await graphqlRequest(LMS_GRAPHQL_URL, 'FindInfoInRoleById',
      { payload: { id: auth.userId } }, getQueries().FIND_INFO_IN_ROLE_BY_ID_MUTATION,
      { token: auth.token });
    if (!data?.users?.findInfoInRoleById) {
      throw Object.assign(new Error('LMS không trả dữ liệu xác minh tài khoản.'), { errorCode: 'GRAPHQL_ERROR' });
    }
    const info = data.users.findInfoInRoleById.info;
    if (info?.id || info?._id) await saveTeacherId(info.id || info._id, { ...info, profileResolved: true }, auth.userId);
    return true;
  }

  const createGraphqlClient = typeof module !== 'undefined' && module.exports
    ? require('./api/graphqlClient.js') : globalThis.createGraphqlClient;
  const graphqlRequest = createGraphqlClient({
    LMS_GRAPHQL_URL, jwtOwner, parseJwtPayload, getLatestAuth, getValidAuth,
    sameFirebaseProject, isTokenFresh, contextError, authError
  });

  function optionalReadFallback(err, empty) {
    if (['TOKEN_EXPIRED', 'CONTEXT_CHANGED', 'NETWORK_ERROR', 'TIMEOUT', 'RATE_LIMIT', 'SERVICE_UNAVAILABLE', 'AUTH_REFRESH_UNAVAILABLE'].includes(err?.errorCode)) throw err;
    return empty;
  }

  async function resolveTeacherId(auth) {
    const hasProfileInfo = Boolean(auth.username || auth.fullName || auth.profileResolved);
    const profileAge = Date.now() - Number(auth.profileResolvedAt || auth.savedAt || Date.now());
    if (auth.teacherId && hasProfileInfo && profileAge < 24 * 60 * 60 * 1000) return auth.teacherId;
    if (!auth.userId) return auth.teacherId || null;
    const queries = getQueries();
    if (!queries.FIND_INFO_IN_ROLE_BY_ID_MUTATION) return auth.teacherId || null;
    try {
      const data = await graphqlRequest(
        LMS_GRAPHQL_URL,
        'FindInfoInRoleById',
        { payload: { id: auth.userId } },
        queries.FIND_INFO_IN_ROLE_BY_ID_MUTATION,
        { token: auth.token }
      );
      const info = data?.users?.findInfoInRoleById?.info;
      const teacherId = (info && (info.id || info._id)) || auth.teacherId || null;
      if (teacherId) {
        await saveTeacherId(teacherId, {
          email: info?.email || '',
          username: info?.username || '',
          fullName: info?.fullName || '',
          profileResolved: true
        }, auth.userId);
      }
      return teacherId;
    } catch (err) {
      if (['TOKEN_EXPIRED', 'CONTEXT_CHANGED', 'NETWORK_ERROR', 'TIMEOUT', 'RATE_LIMIT', 'SERVICE_UNAVAILABLE'].includes(err.errorCode)) throw err;
      return auth.teacherId || null;
    }
  }

  function stripHtmlToText(html = '') {
    if (!html) return '';
    return String(html)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>\s*<p>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .trim();
  }

  function toHtmlParagraphs(text = '') {
    const str = String(text || '').trim();
    if (!str) return '';
    if (/^<p[\s>]/i.test(str)) return str;
    return str
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean)
      .map(line => `<p>${line}</p>`)
      .join('');
  }

  function normalizeName(str = '') {
    return String(str || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function formatDateShort(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mm}`;
  }

  const ABSENT_STATUSES = new Set([
    'ABSENT',
    'OFF',
    'VẮNG',
    'NGHỈ',
    'LEAVE',
    'ON_LEAVE',
    'EXCUSED',
    'ABSENT_WITH_PERMISSION',
    'ABSENT_WITHOUT_PERMISSION',
    'ABSENT_PERMISSION',
    'PERMISSION',
    'EXCUSED_ABSENCE',
    'UNEXCUSED',
    'UNEXCUSED_ABSENCE',
    'WITHOUT_PERMISSION',
    'NO_PERMISSION',
    'NGHỈ CÓ PHÉP',
    'VẮNG CÓ PHÉP',
    'NGHỈ KHÔNG PHÉP',
    'VẮNG KHÔNG PHÉP',
    'XIN PHÉP',
    'NO_SHOW'
  ]);
  const ATTENDED_STATUSES = new Set([
    'ATTENDED',
    'PRESENT',
    'CÓ MẶT',
    'LATE',
    'ĐI TRỄ',
    'TRỄ',
    'MUỘN',
    'ONLINE',
    'IN_CLASS',
    'ON_TIME'
  ]);

  function mapAttendanceStatus(rawStatus = '') {
    const s = String(rawStatus || '').trim().toUpperCase();
    if (!s) return 'UNMARKED';
    if (ABSENT_STATUSES.has(s) || /VẮNG|NGHỈ|XIN PHÉP|ABSENT|EXCUSED|LEAVE|NO_SHOW/.test(s)) {
      return 'ABSENT';
    }
    if (ATTENDED_STATUSES.has(s) || /LATE|TRỄ|MUỘN|ATTEND|PRESENT|CÓ MẶT|ON_TIME/.test(s)) {
      return 'ATTENDED';
    }
    return 'UNMARKED';
  }

  function formatAttendanceLabel(rawStatus = '', mappedStatus = 'UNMARKED') {
    const s = String(rawStatus || '').trim().toUpperCase();
    if (mappedStatus === 'ABSENT') {
      if (s === 'EXCUSED' || /PERMISSION|EXCUSED|LEAVE|CÓ PHÉP|XIN PHÉP/.test(s)) {
        return 'Vắng có phép';
      }
      return 'Vắng';
    }
    if (mappedStatus === 'ATTENDED') {
      if (s === 'LATE' || /LATE|TRỄ|MUỘN/.test(s)) {
        return 'Đi trễ';
      }
      return 'Có mặt';
    }
    return 'Chưa điểm danh';
  }

  const DEFAULT_STUDENT_WORK_THUMBNAIL = 'https://resources.mindx.edu.vn/uploads/images/mindx-1796452988038-42921-7701.jpg';

  const createGrading = typeof module !== 'undefined' && module.exports
    ? require('./domain/grading.js') : globalThis.createLmsGrading;
  const {
    isStudentWorkSession,
    isFinalSession,
    isFinalContentArea,
    extractFinalSessionBundle,
    distributeDemoScore,
    resolveFinalGradingConfig,
    computeFinalScores,
    buildDemoAreaHtml,
    buildFinalSummaryHtml,
    renderStudentLetterHtml,
    extractLetterFieldsFromMacros,
    isCheckpointSession,
    isParentSurveyArea,
    isCompetencyRateArea,
    isGeneralCommentRateArea,
    getAreaDisplayName,
    extractRateSampleContent,
    resolveParentSurveyContent,
    findCheckpointSessionConfig,
    normalizeTemplateQuestionsFromArea,
    extractCheckpointSessionBundle,
    resolveCheckpointGradingConfig,
    getCheckpointDefaultsFromRating,
    resolveRateGrade,
    getActiveCheckpointAreas,
    buildDefaultCheckpointQuestions,
    mapCheckpointQuestionsPreservingIds,
    computeCheckpointScores,
    buildCheckpointSummaryHtml
  } = createGrading({ stripHtmlToText, toHtmlParagraphs, normalizeName, formatDateShort });

  const createSchedule = typeof module !== 'undefined' && module.exports
    ? require('./domain/schedule.js') : globalThis.createLmsSchedule;
  const {
    FINISHED_CLASS_GRACE_MS,
    resolveSlotTiming,
    getInactiveStudentIdSet,
    getSlotCommentStats,
    analyzeClassScheduleAndDeadline,
    resolveClassFinishTimeMs,
    isFinishedWithinGrace,
    isCurrentClass,
    collectPendingRows
  } = createSchedule({ stripHtmlToText, mapAttendanceStatus, isCheckpointSession, sortAndNormalizeSlots, formatDateShort });

  const createTeacherRole = typeof module !== 'undefined' && module.exports
    ? require('./domain/teacherRole.js') : globalThis.createTeacherRole;
  const {
    enrichAuthFromClassesList,
    pickMainTeacherName,
    analyzeClassTeacherRole
  } = createTeacherRole({ resolveSlotTiming, sortAndNormalizeSlots });

  async function getFallbackIdentityFromStorage() {
    const area = getSessionStorageArea();
    if (!area || typeof area.get !== 'function') return { emails: [], names: [] };
    try {
      const res = await area.get(['mindx_lms_config', 'mindx_teacher_name']);
      const cfg = res?.mindx_lms_config && typeof res.mindx_lms_config === 'object' ? res.mindx_lms_config : null;
      const emails = [];
      const names = [];
      if (cfg?.email) emails.push(String(cfg.email).trim().toLowerCase());
      if (cfg?.name) names.push(String(cfg.name).trim());
      if (typeof res?.mindx_teacher_name === 'string' && res.mindx_teacher_name.trim()) {
        names.push(res.mindx_teacher_name.trim());
      }
      return { emails, names };
    } catch (_) {
      return { emails: [], names: [] };
    }
  }

  async function buildTeacherAuthInfo(auth) {
    const teacherId = await resolveTeacherId(auth);
    const freshAuth = await getStoredAuth();
    if (!freshAuth || freshAuth.userId !== auth.userId || !sameFirebaseProject(parseJwtPayload(auth.token), parseJwtPayload(freshAuth.token))) throw contextError();
    const fallback = teacherId && (freshAuth.email || auth.email) ? { emails: [], names: [] } : await getFallbackIdentityFromStorage();
    const candidateEmails = Array.from(new Set([freshAuth.email, auth.email, ...(!teacherId ? fallback.emails : [])]
      .map(v => String(v || '').trim().toLowerCase())
      .filter(Boolean)));
    const candidateUsernames = Array.from(new Set([
      freshAuth.username,
      ...candidateEmails.map(em => (em.includes('@') ? em.split('@')[0] : em))
    ].map(v => String(v || '').trim().toLowerCase()).filter(Boolean)));
    const candidateFullNames = Array.from(new Set([freshAuth.fullName || (!freshAuth.email && !auth.email ? fallback.names[0] : null)]
      .map(v => String(v || '').trim())
      .filter(Boolean)));

    return {
      teacherId,
      userId: freshAuth.userId || auth.userId,
      email: freshAuth.email || auth.email || candidateEmails[0] || '',
      username: freshAuth.username || candidateUsernames[0] || '',
      fullName: freshAuth.fullName || candidateFullNames[0] || '',
      candidateEmails,
      candidateUsernames,
      candidateFullNames
    };
  }

  async function fetchClassByIdWithFallback(queries, classId, token, { scheduleOnly = false } = {}) {
    const primary = scheduleOnly ? queries.GET_CLASS_SCHEDULE_QUERY : queries.GET_CLASS_BY_ID_QUERY;
    const fallback = scheduleOnly ? queries.GET_CLASS_SCHEDULE_QUERY_BASE : queries.GET_CLASS_BY_ID_QUERY_BASE;
    try {
      return await graphqlRequest(LMS_GRAPHQL_URL, 'GetClassById', { id: classId }, primary, { token });
    } catch (err) {
      if (err.errorCode === 'GRAPHQL_ERROR' && fallback && /cannot query field|unknown argument|validation/i.test(err.message)) {
        return graphqlRequest(LMS_GRAPHQL_URL, 'GetClassById', { id: classId }, fallback, { token });
      }
      throw err;
    }
  }

  async function fetchClassesPageWithFallback(queries, variables, token, schema) {
    const queryChain = [...new Set([
      queries.GET_CLASSES_QUERY,
      queries.GET_CLASSES_QUERY_BASE,
      queries.GET_CLASSES_QUERY_MINIMAL
    ].filter(Boolean))];

    let lastErr = null;
    for (let i = schema.index; i < queryChain.length; i++) {
      try {
        const data = await graphqlRequest(
          LMS_GRAPHQL_URL,
          'GetClasses',
          variables,
          queryChain[i],
          { token }
        );
        schema.index = Math.max(schema.index, i);
        return data;
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || '');
        const hasNext = i + 1 < queryChain.length;
        const isSchemaOrFieldPermErr =
          err?.errorCode === 'GRAPHQL_ERROR' &&
          /cannot query field|unknown argument|validation|forbidden/i.test(msg);
        if (hasNext && isSchemaOrFieldPermErr) {
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  async function mapWithConcurrency(items, concurrency, worker) {
    const results = new Array(items.length);
    let nextIdx = 0;
    const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (nextIdx < items.length) {
        const cur = nextIdx++;
        results[cur] = await worker(items[cur], cur);
      }
    });
    await Promise.all(runners);
    return results;
  }

  function mergeClassWithDetails(cls, freshCls) {
    if (!freshCls || typeof freshCls !== 'object') return cls;
    return {
      ...cls,
      course: freshCls.course || cls.course,
      status: freshCls.status || cls.status,
      endDate: freshCls.endDate || cls.endDate,
      sessionHour: freshCls.sessionHour || cls.sessionHour,
      scheduleSettings: (Array.isArray(freshCls.scheduleSettings) && freshCls.scheduleSettings.length > 0)
        ? freshCls.scheduleSettings
        : cls.scheduleSettings,
      teachers: (Array.isArray(freshCls.teachers) && freshCls.teachers.length > 0)
        ? freshCls.teachers
        : cls.teachers,
      slots: (Array.isArray(freshCls.slots) && freshCls.slots.length > 0)
        ? freshCls.slots
        : cls.slots,
      students: (Array.isArray(freshCls.students) && freshCls.students.length > 0)
        ? freshCls.students
        : cls.students
    };
  }

  function buildScannedClassItem(cls, roleInfo, scheduleInfo) {
    const cleanCode = String(cls.name || cls.classCode || cls.code || '').trim();
    const courseName = cls.course?.name || cls.courseName || '';
    const teacherName = pickMainTeacherName(cls) || cls.teacherName || '';
    const statusText = String(cls.status || cls.statusText || '').trim();
    const finishTimeMs = resolveClassFinishTimeMs(cls);
    const scheduleLabel = scheduleInfo.scheduleLabel || '';
    return {
      id: cls.id || cls.classId,
      classId: cls.id || cls.classId,
      code: cleanCode,
      classCode: cleanCode,
      courseName,
      numberOfSessions: Number(cls.numberOfSessions || cls.course?.numberOfSession) || 14,
      teacherName,
      roleType: roleInfo.roleType,
      roleSource: roleInfo.roleSource,
      isSupply: roleInfo.isSupply,
      isLec: roleInfo.isLec,
      isOtherTeacherClass: Boolean(roleInfo.isOtherTeacherClass),
      roleResolved: roleInfo.roleResolved !== false,
      supplySessions: roleInfo.supplySessions,
      otherSupplySessions: roleInfo.otherSupplySessions,
      otherSupplyBySession: roleInfo.otherSupplyBySession,
      supplyUnassignedSlots: roleInfo.supplyUnassignedSlots,
      weekdayOrder: scheduleInfo.weekdayOrder,
      weekdayLabel: scheduleInfo.weekdayLabel,
      startMinutes: scheduleInfo.startMinutes,
      endMinutes: scheduleInfo.endMinutes,
      timeRangeText: scheduleInfo.timeRangeText,
      scheduleLabel,
      commentStatus: scheduleInfo.commentStatus,
      pendingSessions: scheduleInfo.pendingSessions,
      title: courseName ? `${cleanCode} — ${courseName}` : cleanCode,
      className: courseName ? `${cleanCode} — ${courseName}` : cleanCode,
      scheduleText: scheduleLabel ? `${scheduleLabel} | Mã: ${cleanCode}` : (cls.scheduleText || `Mã: ${cleanCode}`),
      statusText,
      endDate: cls.endDate || (Number.isNaN(finishTimeMs) ? null : new Date(finishTimeMs).toISOString()),
      classExpiryMs: /^(finished|completed|đã kết thúc|hoàn thành)$/i.test(statusText) && Number.isFinite(finishTimeMs) ? finishTimeMs + FINISHED_CLASS_GRACE_MS : null,
      _rawFinishTimeMs: finishTimeMs,
      _rawCls: cls
    };
  }

  function shouldIncludeClassInStatusFilter(c, rawCls, status = 'running', nowMs = Date.now()) {
    if (!c.teacherScoped && (c.roleResolved !== true || c.isOtherTeacherClass)) return false;
    if (!c.teacherScoped && !c.isSupply && c.isLec !== true) return false;
    if (!status || status === 'all') return true;
    if (!rawCls && c.classExpiryMs && /^(finished|completed|đã kết thúc|hoàn thành)$/i.test(c.statusText || c.status || '')) return nowMs < c.classExpiryMs;
    return status !== 'running' || isCurrentClass(rawCls || c, nowMs);
  }

  async function hydrateClassesRoles(classesList = [], { status = 'running', now = Date.now(), maxHydrate = 20, concurrency = 4 } = {}) {
    if (!Array.isArray(classesList) || classesList.length === 0) return { classes: [], roleResolved: false };
    const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    let auth;
    try {
      auth = await getValidAuth();
    } catch (_) {
      return { classes: classesList, roleResolved: classesList.some(c => c.roleResolved !== false) };
    }
    const queries = getQueries();
    if (!queries.GET_CLASS_BY_ID_QUERY) {
      return { classes: classesList, roleResolved: classesList.some(c => c.roleResolved !== false) };
    }
    const teacherAuthInfo = await buildTeacherAuthInfo(auth);

    const targets = [];
    for (let i = 0; i < classesList.length; i++) {
      const c = classesList[i];
      if (!c) continue;
      const cid = c.classId || c.id;
      const needsHydrate = c.roleResolved === false || (c.isSupply === true && !c.supplySessions?.length);
      if (cid && needsHydrate && targets.length < maxHydrate) {
        targets.push({ index: i, cid, item: c });
      }
    }

    if (targets.length === 0) {
      const filtered = classesList.filter(c => shouldIncludeClassInStatusFilter(c, null, status, nowMs));
      return { classes: filtered, roleResolved: filtered.some(c => c.roleResolved !== false) };
    }

    const updated = [...classesList];
    await mapWithConcurrency(targets, concurrency, async ({ index, cid, item }) => {
      try {
        const res = await fetchClassByIdWithFallback(queries, cid, auth.token, { scheduleOnly: true });
        const freshCls = res?.classesById;
        if (!freshCls) return;
        enrichAuthFromClassesList([freshCls], teacherAuthInfo);
        const roleInfo = analyzeClassTeacherRole(freshCls, teacherAuthInfo, nowMs);
        const scheduleInfo = analyzeClassScheduleAndDeadline(freshCls, roleInfo, nowMs);
        const scanned = buildScannedClassItem(freshCls, roleInfo, scheduleInfo);
        const { _rawCls, _rawFinishTimeMs, ...clean } = scanned;
        updated[index] = {
          ...item,
          ...clean,
          scheduleText: clean.scheduleLabel ? clean.scheduleText : (item.scheduleText || clean.scheduleText),
          _rawClsForFilter: freshCls
        };
      } catch (_) {}
    });

    const filtered = updated
      .filter(c => shouldIncludeClassInStatusFilter(c, c._rawClsForFilter || c, status, nowMs))
      .map(({ _rawClsForFilter, ...rest }) => rest);
    const anyResolved = filtered.some(c => c.roleResolved !== false);
    const teacherKey = String(teacherAuthInfo.teacherId || teacherAuthInfo.userId || teacherAuthInfo.email || '').trim();
    return { classes: filtered, roleResolved: anyResolved, teacherKey };
  }

  async function scanClasses({ status = 'running', search = '', now = Date.now(), report = null, knownClasses = [] } = {}) {
    const auth = await getValidAuth();
    const queries = getQueries();
    const teacherAuthInfo = await buildTeacherAuthInfo(auth);
    let teacherId = teacherAuthInfo.teacherId;
    const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();

    const itemsPerPage = 100;
    const maxPages = 50;
    const schema = { index: 0 };
    async function fetchGroup(filter) {
      const list = [];
      const seenIds = new Set();

      for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
        const variables = {
          pageIndex,
          itemsPerPage,
          orderBy: 'createdAt_desc'
        };
        if (teacherId) variables.teacherId = teacherId;
        Object.assign(variables, filter);
        if (search) variables.search = search;

        const pageRes = await fetchClassesPageWithFallback(queries, variables, auth.token, schema);
        if (!Array.isArray(pageRes?.classes?.data)) throw new Error('Thiếu dữ liệu lớp.');
        const pageData = pageRes.classes.data;
        const before = seenIds.size;
        for (const item of pageData) {
          if (!item) continue;
          const itemId = item.id || item._id || item.name;
          if (!itemId || seenIds.has(itemId)) continue;
          seenIds.add(itemId);
          // Chỉ giữ lớp Running hoặc lớp đã kết thúc còn trong thời gian lưu trữ.
          if (status !== 'running' || isCurrentClass(item, nowMs)) list.push(item);
        }
        const total = Number(pageRes.classes.pagination?.total);
        if (total > 0 && seenIds.size >= total) break;
        if (pageData.length < itemsPerPage && !(total > seenIds.size)) break;
        if (seenIds.size === before || pageIndex + 1 === maxPages) {
          throw new Error('Danh sách lớp chưa đầy đủ.');
        }
      }

      return list;
    }

    // Tách truy vấn để lớp Running thiếu endDate vẫn được lấy. Chừa một ngày
    // cho LMS lưu ngày cuối ở 00:00, sau đó kiểm tra đúng giờ kết thúc demo.
    const groups = status === 'running' ? await Promise.all([
      fetchGroup({ statusIn: ['RUNNING'] }),
      fetchGroup({ statusIn: ['FINISHED', 'COMPLETED'],
        endDateFrom: new Date(nowMs - FINISHED_CLASS_GRACE_MS - 86400000).toISOString() })
    ]) : [await fetchGroup({})];
    const list = [...new Map(groups.flat().map(c => [c.id || c._id || c.name, c])).values()];
    // Kiểm tra riêng lớp đã lưu nhưng vắng mặt, kể cả khi đã kết thúc ngoài cửa sổ truy vấn.
    const expiredIds = [];
    const scopedTeacherId = teacherId;
    const presentIds = new Set(list.map(c => String(c.id || c._id || c.name)));
    if (!report && !search && status === 'running' && scopedTeacherId) {
      const missing = knownClasses.filter(c => String(c.teacherKey) === String(scopedTeacherId) && c.classId && !presentIds.has(String(c.classId)));
      await mapWithConcurrency(missing, 4, async c => {
        try {
          const detail = (await fetchClassByIdWithFallback(queries, c.classId, auth.token, { scheduleOnly: true }))?.classesById;
          if (!detail) return;
          const finished = /^(finished|completed|đã kết thúc|hoàn thành)$/i.test(detail.status || '');
          if (finished && !isFinishedWithinGrace(detail, nowMs)) expiredIds.push(c.classId);
          else if (isCurrentClass(detail, nowMs)) list.push(detail);
        } catch (err) {
          if (['TOKEN_EXPIRED', 'CONTEXT_CHANGED'].includes(err.errorCode)) throw err;
          // Giữ lớp đã lưu khi LMS không trả chi tiết.
        }
      });
    }
    const discovered = enrichAuthFromClassesList(list, teacherAuthInfo);
    if (discovered && discovered.teacherId) {
      teacherId = discovered.teacherId;
      saveTeacherId(discovered.teacherId, discovered.profile, auth.userId).catch(() => {});
    }

    // Hydrate bổ sung via GetClassById cho các lớp Running/gần đây nhưng chưa đọc được role từ GetClasses
    const initialRoles = list.map(cls => analyzeClassTeacherRole(cls, teacherAuthInfo, nowMs));
    const hydrateTargets = [];
    if (queries.GET_CLASS_BY_ID_QUERY) {
      for (let i = 0; i < list.length; i++) {
        const cls = list[i];
        const r = initialRoles[i];
        if (!cls?.id || !r?.needsRoleHydration) continue;
        const s = String(cls.status || '').trim().toLowerCase();
        const isRunning = s === 'running' || s === 'đang diễn ra';
        const isRecentFinished = (s === 'finished' || s === 'đã kết thúc' || s === 'completed' || s === 'hoàn thành')
          && isFinishedWithinGrace(cls, nowMs);
        if ((status !== 'running' || isRunning || isRecentFinished)) {
          hydrateTargets.push({ index: i, cls });
        }
      }
    }

    const workingList = [...list];
    if (hydrateTargets.length > 0) {
      await mapWithConcurrency(hydrateTargets, 4, async ({ index, cls }) => {
        try {
          const detailRes = await fetchClassByIdWithFallback(queries, cls.id, auth.token, { scheduleOnly: true });
          if (detailRes?.classesById) {
            const merged = mergeClassWithDetails(cls, detailRes.classesById);
            // Một số phiên bản GetClassById lược bỏ teachers ở slot.
            const prior = new Map(sortAndNormalizeSlots(cls.slots || []).map(s => [s.sessionNumber, s.slot]));
            for (const { slot, sessionNumber } of sortAndNormalizeSlots(merged.slots || [])) {
              const original = prior.get(sessionNumber);
              if (!slot.teachers?.length && original?.teachers?.length) slot.teachers = original.teachers;
            }
            workingList[index] = merged;
          }
          else if (report) throw new Error('Thiếu chi tiết lớp.');
        } catch (error) {
          if (report || ['TOKEN_EXPIRED', 'CONTEXT_CHANGED'].includes(error.errorCode)) throw error;
        }
      });
      const postHydrateDiscovered = enrichAuthFromClassesList(workingList, teacherAuthInfo);
      if (postHydrateDiscovered && postHydrateDiscovered.teacherId) {
        teacherId = postHydrateDiscovered.teacherId;
        saveTeacherId(postHydrateDiscovered.teacherId, postHydrateDiscovered.profile, auth.userId).catch(() => {});
      }
    }

    const mapped = workingList.map((cls) => {
      const roleInfo = analyzeClassTeacherRole(cls, teacherAuthInfo, nowMs);
      const scheduleInfo = analyzeClassScheduleAndDeadline(cls, roleInfo, nowMs);
      return { ...buildScannedClassItem(cls, roleInfo, scheduleInfo), teacherScoped: Boolean(scopedTeacherId) };
    });

    const filtered = mapped
      .filter(c => shouldIncludeClassInStatusFilter(c, c._rawCls, status, nowMs))
      .map(({ _rawCls, _rawFinishTimeMs, ...rest }) => rest);

    const teacherKey = String(teacherId || teacherAuthInfo.userId || teacherAuthInfo.email || '').trim();
    if (report) {
      const rows = mapped.filter(c => c.roleResolved === true && !c.isOtherTeacherClass &&
          (c.isLec || c.isSupply) && shouldIncludeClassInStatusFilter(c, c._rawCls, status, nowMs))
        .filter(c => c.isSupply ? report.supply : report.lec)
        .flatMap(c => collectPendingRows(c._rawCls, c, nowMs));
      verifyContext({ owner: auth.userId || auth.teacherId }, {}, await getStoredAuth());
      return { success: true, rows, teacherKey };
    }
    // Reuse only complete schedules. The UI still loads full details before editing.
    const sessionLists = [];
    const included = new Set(filtered.map(c => c.classId));
    for (const item of mapped) {
      const cls = item._rawCls;
      if (!included.has(item.classId) || !cls.slots?.length ||
          cls.slots.length < item.numberOfSessions ||
          !cls.slots.every(s => s?._id && s.date && Array.isArray(s.studentAttendance))) continue;
      const sessions = mapSessionList(cls, item, nowMs, sortAndNormalizeSlots(cls.slots), cls.course?.name, item.classId);
      sessionLists.push({ classId: item.classId, sessions });
    }
    verifyContext({ owner: auth.userId || auth.teacherId }, {}, await getStoredAuth());
    return { success: true, classes: filtered, teacherKey, sessionLists, expiredIds };
  }

  function sortAndNormalizeSlots(rawSlots = []) {
    const indexed = rawSlots.map((slot, originalIdx) => ({ slot, originalIdx }));
    indexed.sort((a, b) => {
      const aHasIdx = typeof a.slot.index === 'number';
      const bHasIdx = typeof b.slot.index === 'number';
      if (aHasIdx && bHasIdx && a.slot.index !== b.slot.index) {
        return a.slot.index - b.slot.index;
      }
      const aTime = a.slot.date || a.slot.startTime ? new Date(a.slot.date || a.slot.startTime).getTime() : NaN;
      const bTime = b.slot.date || b.slot.startTime ? new Date(b.slot.date || b.slot.startTime).getTime() : NaN;
      if (!Number.isNaN(aTime) && !Number.isNaN(bTime) && aTime !== bTime) {
        return aTime - bTime;
      }
      return a.originalIdx - b.originalIdx;
    });

    const isZeroBased = indexed.some(({ slot }) => Number(slot.index) === 0);
    return indexed.map(({ slot }, idx) => {
      const rawIdx = typeof slot.index === 'number' ? slot.index : Number(slot.index);
      const hasNumericIdx = !Number.isNaN(rawIdx) && slot.index !== null && slot.index !== '';
      const sessionNumber = hasNumericIdx
        ? (isZeroBased ? rawIdx + 1 : Math.max(1, rawIdx))
        : (idx + 1);
      return { slot, sessionNumber };
    });
  }

  function mapSessionList(cls, roleInfoForClass, now, normalizedSlots, courseName, classId) {
    const supplySessionSet = new Set(
      roleInfoForClass.isSupply && Array.isArray(roleInfoForClass.supplySessions)
        ? roleInfoForClass.supplySessions.map(n => Number(n))
        : []
    );
    const otherSupplySessionSet = new Set(
      !roleInfoForClass.isSupply && Array.isArray(roleInfoForClass.otherSupplySessions)
        ? roleInfoForClass.otherSupplySessions.map(n => Number(n))
        : []
    );
    const otherSupplyBySession = roleInfoForClass.otherSupplyBySession || {};

    const inactiveStudentIds = getInactiveStudentIdSet(cls);
    const sessions = normalizedSlots.map(({ slot, sessionNumber }) => {
      const timing = resolveSlotTiming(slot, cls.scheduleSettings, cls.sessionHour);
      const dateStr = formatDateShort(slot.date);
      const isCp = isCheckpointSession(cls.name || classId, sessionNumber, courseName);
      const stats = getSlotCommentStats(slot, inactiveStudentIds, null, { isCheckpoint: isCp, isFinal: sessionNumber === 14, students: cls.students });
      const hasAttendance = stats.hasAttendance;
      const isAvailable = Number.isFinite(timing.startMs) ? timing.startMs <= now : Boolean(hasAttendance || slot.summary);
      const isCompleted = Boolean(Number.isFinite(timing.endMs) && timing.endMs <= now && hasAttendance && stats.isDone);
      const isMySupplySlot = Boolean(roleInfoForClass.isSupply && supplySessionSet.has(Number(sessionNumber)));
      const taughtByOtherSupply = Boolean(!roleInfoForClass.isSupply && otherSupplySessionSet.has(Number(sessionNumber)));
      const otherSupplyTeacherName = taughtByOtherSupply ? (otherSupplyBySession[sessionNumber] || '') : '';
      const slotRole = isMySupplySlot ? 'SUPPLY' : (taughtByOtherSupply ? 'OTHER_SUPPLY' : 'LEC');

      return {
        sessionNumber,
        startMs: Number.isFinite(timing.startMs) ? timing.startMs : null,
        endMs: Number.isFinite(timing.endMs) ? timing.endMs : null,
        timeRangeText: timing.timeRangeText,
        slotId: slot._id,
        sessionId: slot._id,
        slotType: 'Default',
        slotRole,
        isMySupplySlot,

        taughtByOtherSupply,
        otherSupplyTeacherName,
        title: `Buổi ${sessionNumber}${dateStr ? ` (${dateStr})` : ''}`,
        subtext: dateStr ? `Buổi ${sessionNumber} | Ngày ${dateStr}` : `Buổi ${sessionNumber} | Sẵn sàng nhận xét`,
        isAvailable,
        hasAttendance,
        isCompleted,
        commentCheckedAt: now,
        missingCount: stats.missingCount,
        unmarkedCount: stats.unmarkedCount,
        unverifiableCount: stats.unverifiableCount,
        commentIssues: stats.issues,
        commentedCount: stats.commentedCount,
        nonAbsentCount: stats.nonAbsentCount,
        summary: stripHtmlToText(slot.summary || '')
      };
    });

    return sessions;
  }

  let classEpoch = 0;
  let sessionEpoch = 0;

  function contextError() {
    return Object.assign(new Error('Tài khoản, lớp hoặc buổi đã thay đổi. Hãy mở lại buổi học.'), { errorCode: 'CONTEXT_CHANGED' });
  }

  function verifyContext(ctx, expected, auth) {
    if (!ctx || !auth || (expected.teacherKey && ![auth.teacherId, auth.userId, auth.email].map(String).includes(String(expected.teacherKey))) || (ctx.owner && ctx.owner !== (auth.userId || auth.teacherId)) ||
        (expected.classId && expected.classId !== ctx.classId) ||
        (expected.sessionNumber && Number(expected.sessionNumber) !== Number(ctx.sessionNumber)) ||
        (expected.slotId && expected.slotId !== ctx.slotId)) throw contextError();
  }

  async function readClassBatch(ids) {
    const unique = [...new Set(ids)];
    if (!unique.length) return [];
    const auth = await getValidAuth();
    const teacherInfo = await buildTeacherAuthInfo(auth);
    const results = await mapWithConcurrency(unique, 3, async classId => {
      try {
        const { sessions } = await selectClassAndScanSessions(classId, null, { readOnly: true, teacherInfo });
        return { classId, sessions };
      } catch (err) {
        return { classId, error: err.message };
      }
    });
    verifyContext({ owner: auth.userId || auth.teacherId }, {}, await getStoredAuth());
    return results;
  }

  async function selectClassAndScanSessions(classId, knownRoleMeta = null, { readOnly = false, rosterSession = null, progress = null, teacherInfo = null, sessionSelectionEpoch = null } = {}) {
    if (sessionSelectionEpoch !== null && sessionSelectionEpoch !== sessionEpoch) throw contextError();
    const epoch = readOnly ? classEpoch : ++classEpoch;
    if (!readOnly && sessionSelectionEpoch === null) sessionEpoch++;
    if (!classId) throw new Error('Class ID không được để trống.');
    const auth = await getValidAuth();
    const queries = getQueries();

    const data = await fetchClassByIdWithFallback(queries, classId, auth.token, { scheduleOnly: readOnly && !rosterSession && !progress });

    const cls = data?.classesById;
    if (!cls) {
      const err = new Error(`Không tìm thấy lớp học ${classId}`);
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }

    if (readOnly && progress) {
      const info = await buildTeacherAuthInfo(auth);
      const owner = String(info.teacherId || info.userId || info.email || '').trim();
      const role = analyzeClassTeacherRole(cls, info, Date.now());
      const slots = sortAndNormalizeSlots(cls.slots || []);
      const selected = slots.find(x => x.slot._id === progress.slotId);
      const attendance = selected?.slot.studentAttendance || [];
      const rosterIds = new Set([
        ...attendance.map(a => a.student?.id),
        ...(cls.students || []).filter(s => s.activeInClass !== false).map(s => s.student?.id)
      ].filter(Boolean));
      const ids = [...new Set(Array.isArray(progress.studentIds) ? progress.studentIds : [progress.studentId])];
      const stored = await getSessionStorageArea()?.get('mindx_classes_cache');
      const cache = stored?.mindx_classes_cache;
      const scoped = cache?.teacherKey === owner && cache.classes?.some(c =>
        (c.classId || c.id) === classId && c.teacherScoped === true);
      const confirmed = role.roleResolved === true && !role.isOtherTeacherClass && (role.isLec || role.isSupply);
      if (!owner || owner !== progress.teacherKey || cls.id !== classId || !selected ||
          !ids.length || ids.length > rosterIds.size || ids.some(id => !id || !rosterIds.has(id)) ||
          !isCurrentClass(cls, Date.now()) || (!scoped && !confirmed)) throw contextError();
      const selectedTime = resolveSlotTiming(selected.slot, cls.scheduleSettings, cls.sessionHour).startMs;
      if (!(selectedTime > 0 && selectedTime <= Date.now())) throw contextError();
      const histories = new Map(ids.map(id => [id, []]));
      for (const { slot, sessionNumber } of slots) {
        const start = resolveSlotTiming(slot, cls.scheduleSettings, cls.sessionHour).startMs;
        if (!(start > 0 && start <= Date.now())) continue;
        for (const att of slot.studentAttendance || []) {
          const rows = histories.get(att.student?.id);
          if (!rows) continue;
          const comment = stripHtmlToText(att.comment || '').trim() ||
            (att.commentByAreas || []).filter(a => a?.content && !/survey/i.test(a.type || ''))
              .map(a => stripHtmlToText(a.content)).join(' ').trim();
          rows.push({ sessionNumber, start, comment, absent: mapAttendanceStatus(att.status) === 'ABSENT',
            checkpoint: isCheckpointSession(cls.name, sessionNumber, cls.course?.name),
            demo: sessionNumber === Number(cls.numberOfSessions || cls.course?.numberOfSession || 14) });
        }
      }
      verifyContext({ owner: auth.userId || auth.teacherId }, {}, await getStoredAuth());
      if (Array.isArray(progress.studentIds)) {
        return { success: true, histories: ids.map(studentId => ({ studentId, rows: histories.get(studentId) })) };
      }
      return { success: true, rows: histories.get(ids[0]) };
    }

    const classSiteId = cls.classSites?.[0]?._id || cls.students?.[0]?.classSite?._id || null;
    const courseProcessId = cls.courseProcessId || cls.courseProcess?.id || cls.course?.courseProcess?.id || null;
    const clsAreas = Array.isArray(cls.courseProcess?.defaultCommentAreas) && cls.courseProcess.defaultCommentAreas.length > 0
      ? cls.courseProcess.defaultCommentAreas
      : null;
    const crsAreas = Array.isArray(cls.course?.courseProcess?.defaultCommentAreas) && cls.course.courseProcess.defaultCommentAreas.length > 0
      ? cls.course.courseProcess.defaultCommentAreas
      : [];
    const crsAreaMap = new Map(crsAreas.map(a => [a.id, a]));
    const defaultCommentAreas = clsAreas
      ? clsAreas.map(a => {
          const fallback = crsAreaMap.get(a.id);
          if (!fallback) return a;
          return {
            ...fallback,
            ...a,
            rates: (Array.isArray(a.rates) && a.rates.length > 0) ? a.rates : (fallback.rates || []),
            translations: (Array.isArray(a.translations) && a.translations.length > 0) ? a.translations : (fallback.translations || []),
            guideline: a.guideline ?? fallback.guideline ?? null
          };
        })
      : crsAreas;
    const primaryProcess = cls.courseProcess || cls.course?.courseProcess || {};
    const fallbackProcess = cls.course?.courseProcess || {};
    const checkpointSessions =
      (Array.isArray(primaryProcess.checkpointSessions) && primaryProcess.checkpointSessions.length > 0)
        ? primaryProcess.checkpointSessions
        : (Array.isArray(fallbackProcess.checkpointSessions) ? fallbackProcess.checkpointSessions : []);
    const configEvaluationRank = primaryProcess.configEvaluationRank || fallbackProcess.configEvaluationRank || null;
    const gradingStandard =
      (Array.isArray(primaryProcess.gradingStandard) && primaryProcess.gradingStandard.length > 0)
        ? primaryProcess.gradingStandard
        : (Array.isArray(fallbackProcess.gradingStandard) ? fallbackProcess.gradingStandard : []);
    const checkpointGradeTrees =
      (Array.isArray(primaryProcess.checkpointGradeTrees) && primaryProcess.checkpointGradeTrees.length > 0)
        ? primaryProcess.checkpointGradeTrees
        : (Array.isArray(fallbackProcess.checkpointGradeTrees) ? fallbackProcess.checkpointGradeTrees : []);
    const scoreConfiguration = cls.scoreConfiguration || null;
    const finalSession = primaryProcess.finalSession || fallbackProcess.finalSession || null;
    const courseName = cls.course?.name || '';

    const normalizedSlots = sortAndNormalizeSlots(Array.isArray(cls.slots) ? cls.slots : []);

    if (String(cls.id) !== String(classId)) throw contextError();
    const localClass = {
      owner: auth.userId || auth.teacherId,
      classId: cls.id,
      classCode: cls.name || classId,
      className: cls.name || classId,
      courseName,
      classSiteId,
      courseProcessId,
      defaultCommentAreas,
      checkpointSessions,
      finalSession,
      configEvaluationRank,
      gradingStandard,
      checkpointGradeTrees,
      scoreConfiguration,
      checkpointSchemaLoaded: true,
      finalSchemaLoaded: true,
      slots: normalizedSlots.map(item => item.slot),
      normalizedSlots,
      students: Array.isArray(cls.students) ? cls.students : []
    };

    const now = Date.now();
    let roleInfoForClass = {
      roleType: 'LEC',
      isSupply: false,
      isLec: true,
      supplySessions: [],

      otherSupplySessions: [],
      otherSupplyBySession: {},
      supplyUnassignedSlots: false,


    };
    try {
      const teacherAuthInfo = teacherInfo || await buildTeacherAuthInfo(auth);
      roleInfoForClass = analyzeClassTeacherRole(cls, teacherAuthInfo, now);
    } catch (_) {}

    // Bảo toàn ngữ cảnh Supply đã nhận diện từ scanClasses nếu GetClassById thiếu trường phân vai
    if (knownRoleMeta && typeof knownRoleMeta === 'object' && knownRoleMeta.isSupply && !roleInfoForClass.isSupply) {
      const knownSupList = Array.isArray(knownRoleMeta.supplySessions) ? knownRoleMeta.supplySessions.map(n => Number(n)).filter(Number.isFinite) : [];
      roleInfoForClass = {
        ...roleInfoForClass,
        roleType: 'SUPPLY',
        isSupply: true,
        isLec: false,
        supplySessions: knownSupList,

        otherSupplySessions: [],
        otherSupplyBySession: {},
        supplyUnassignedSlots: knownSupList.length === 0,


      };
    }

    const sessions = mapSessionList(cls, roleInfoForClass, now, normalizedSlots, courseName, classId);
    const scheduleMeta = analyzeClassScheduleAndDeadline(cls, roleInfoForClass, now);
    scheduleMeta.roleType = roleInfoForClass.roleType;
    scheduleMeta.isSupply = roleInfoForClass.isSupply;
    scheduleMeta.isLec = roleInfoForClass.isLec;
    scheduleMeta.supplySessions = roleInfoForClass.supplySessions;

    scheduleMeta.otherSupplySessions = roleInfoForClass.otherSupplySessions;
    scheduleMeta.otherSupplyBySession = roleInfoForClass.otherSupplyBySession;
    scheduleMeta.supplyUnassignedSlots = roleInfoForClass.supplyUnassignedSlots;



    localClass.mappedSessions = sessions;
    localClass.classMeta = scheduleMeta;
    verifyContext(localClass, {}, await getStoredAuth());
    if (readOnly && rosterSession) return selectSessionAndReadData(rosterSession, { classId }, localClass);
    if (!readOnly) {
      if (epoch !== classEpoch || (sessionSelectionEpoch !== null && sessionSelectionEpoch !== sessionEpoch)) throw contextError();
      activeClassContext = localClass;
      activeSessionContext = null;
      await persistContext(CLASS_CTX_KEY, localClass);
      await persistContext(SESSION_CTX_KEY, null);
    }

    return {
      success: true,
      context: {
        classId: cls.id,
        classCode: cls.name || classId,
        className: cls.name || classId,
        classSiteId,
        courseProcessId,
        roleType: roleInfoForClass.roleType,
        isSupply: roleInfoForClass.isSupply
      },
      classMeta: scheduleMeta,
      sessions
    };
  }

  async function getCachedSessionsFromContext(expected = {}) {
    const clsCtx = await ensureClassContext();
    if (clsCtx) verifyContext(clsCtx, expected, await getStoredAuth());
    if (!clsCtx || !Array.isArray(clsCtx.mappedSessions)) {
      const err = new Error('Chưa có dữ liệu lớp học trong bộ nhớ.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }
    return {
      success: true,
      sessions: clsCtx.mappedSessions,
      ...(clsCtx.classMeta ? { classMeta: clsCtx.classMeta } : {})
    };
  }

  async function selectSessionAndReadData(sessionNumber, expected = {}, detached = null) {
    const epoch = detached ? sessionEpoch : ++sessionEpoch;
    let clsCtx = detached || await ensureClassContext();
    const auth = await getValidAuth();
    if (!detached && expected.classId && expected.teacherKey && (!clsCtx || clsCtx.classId !== expected.classId)) {
      if (![auth.teacherId, auth.userId, auth.email].map(String).includes(String(expected.teacherKey))) throw contextError();
      await selectClassAndScanSessions(expected.classId, expected.roleMeta || null, { sessionSelectionEpoch: epoch });
      if (epoch !== sessionEpoch) throw contextError();
      clsCtx = await ensureClassContext();
    }
    if (clsCtx || expected.classId) verifyContext(clsCtx, { classId: expected.classId, teacherKey: expected.teacherKey }, auth);
    if (!clsCtx) {
      const err = new Error('Chưa chọn lớp học.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }
    const queries = getQueries();

    const targetNum = Number(sessionNumber);
    const normalizedSlots = Array.isArray(clsCtx.normalizedSlots) ? clsCtx.normalizedSlots : [];
    const matched = normalizedSlots.find(entry => entry.sessionNumber === targetNum);
    if (!matched) {
      const err = new Error(`Không tìm thấy Buổi ${sessionNumber} trong lớp ${clsCtx.classCode}.`);
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }

    const slot = matched.slot;
    if (expected.slotId && expected.slotId !== slot._id) throw contextError();
    const isStudentWork = isStudentWorkSession(clsCtx.classCode, targetNum);
    const isFinal = isFinalSession(clsCtx.classCode, targetNum);

    // Hydrate finalSession nếu clsCtx lấy từ cache cũ trước khi nâng cấp schema Final
    if (isFinal && !clsCtx.finalSession && !clsCtx.finalSchemaLoaded && clsCtx.classId && queries.GET_CLASS_BY_ID_QUERY) {
      clsCtx.finalSchemaLoaded = true;
      try {
        const freshData = await graphqlRequest(
          LMS_GRAPHQL_URL,
          'GetClassById',
          { id: clsCtx.classId },
          queries.GET_CLASS_BY_ID_QUERY,
          { token: auth.token }
        );
        const freshCls = freshData?.classesById;
        if (freshCls) {
          const pProc = freshCls.courseProcess || freshCls.course?.courseProcess || {};
          const fProc = freshCls.course?.courseProcess || {};
          clsCtx.finalSession = pProc.finalSession || fProc.finalSession || null;
          clsCtx.courseName = freshCls.course?.name || clsCtx.courseName || '';
          clsCtx.configEvaluationRank = pProc.configEvaluationRank || fProc.configEvaluationRank || clsCtx.configEvaluationRank || null;
          clsCtx.gradingStandard = (Array.isArray(pProc.gradingStandard) && pProc.gradingStandard.length > 0)
            ? pProc.gradingStandard
            : (Array.isArray(fProc.gradingStandard) ? fProc.gradingStandard : (clsCtx.gradingStandard || []));
          clsCtx.scoreConfiguration = freshCls.scoreConfiguration || clsCtx.scoreConfiguration || null;
          if (!detached && epoch === sessionEpoch) await persistContext(CLASS_CTX_KEY, clsCtx);
        }
      } catch (_) {}
    }

    const [makeupComments, studentWorksRes, emailTemplatesRes] = await Promise.all([
      graphqlRequest(
        LMS_GRAPHQL_URL,
        'FindAllWithClass',
        { payload: { sessionId: slot._id, classId: clsCtx.classId } },
        queries.FIND_ALL_WITH_CLASS_QUERY,
        { token: auth.token }
      ).catch(err => optionalReadFallback(err, { findAllWithClass: [] })),
      isStudentWork && queries.FIND_ALL_STUDENT_WORKS_QUERY
        ? graphqlRequest(
            LMS_GRAPHQL_URL,
            'findAllStudentWorks',
            { classSessionId: slot._id, classId: clsCtx.classId },
            queries.FIND_ALL_STUDENT_WORKS_QUERY,
            { token: auth.token }
          ).catch(err => optionalReadFallback(err, { findAllStudentWorks: { data: [] } }))
        : Promise.resolve({ findAllStudentWorks: { data: [] } }),
      isFinal && queries.GET_EMAIL_TEMPLATES_QUERY
        ? graphqlRequest(
            LMS_GRAPHQL_URL,
            'GetEmailTemplates',
            {
              payload: {
                filter_textSearch: '',
                itemsPerPage: 50,
                pageIndex: 0,
                paginationType: 'OFFSET',
                isActive_eq: true,
                systemCode_eq: 'StudentLetter'
              }
            },
            queries.GET_EMAIL_TEMPLATES_QUERY,
            { token: auth.token }
          ).catch(err => optionalReadFallback(err, { emailTemplates: { data: [] } }))
        : Promise.resolve({ emailTemplates: { data: [] } })
    ]);

    const makeupByStudentId = new Map();
    if (Array.isArray(makeupComments?.findAllWithClass)) {
      for (const mk of makeupComments.findAllWithClass) {
        if (mk.studentId) makeupByStudentId.set(mk.studentId, mk);
      }
    }

    const studentWorksByStudentId = new Map();
    const rawStudentWorks = studentWorksRes?.findAllStudentWorks?.data;
    if (Array.isArray(rawStudentWorks)) {
      for (const sw of rawStudentWorks) {
        if (!sw || !sw.studentId) continue;
        if (!studentWorksByStudentId.has(sw.studentId)) {
          studentWorksByStudentId.set(sw.studentId, []);
        }
        studentWorksByStudentId.get(sw.studentId).push(sw);
      }
      for (const list of studentWorksByStudentId.values()) {
        list.sort((a, b) => (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0));
      }
    }

    const isCheckpoint = isCheckpointSession(clsCtx.classCode, targetNum, clsCtx.courseName);
    const slotIndex = typeof slot.index === 'number' ? slot.index : (slot.index !== undefined && slot.index !== null && slot.index !== '' ? Number(slot.index) : null);
    const matchedCpSession = isCheckpoint
      ? findCheckpointSessionConfig(clsCtx.checkpointSessions || [], targetNum, slotIndex)
      : null;
    const fallbackCpAreas = isCheckpoint
      ? getActiveCheckpointAreas(clsCtx.defaultCommentAreas || [], targetNum, slotIndex, slot._id)
      : [];
    const cpBundle = isCheckpoint
      ? extractCheckpointSessionBundle(matchedCpSession, fallbackCpAreas)
      : null;
    const activeCheckpointAreas = isCheckpoint
      ? (cpBundle && cpBundle.allFlatAreas.length > 0 ? cpBundle.allFlatAreas : fallbackCpAreas)
      : [];
    const checkpointGradingConfig = isCheckpoint
      ? resolveCheckpointGradingConfig({
          checkpointGradeTrees: clsCtx.checkpointGradeTrees || [],
          scoreConfiguration: clsCtx.scoreConfiguration || null,
          configEvaluationRank: clsCtx.configEvaluationRank || null,
          gradingStandard: clsCtx.gradingStandard || [],
          sessionNumber: targetNum,
          slotIndex,
          competencyAreaIds: (cpBundle?.competencyAreas || []).map(a => a.id)
        })
      : null;

    const rawAttendances = Array.isArray(slot.studentAttendance) ? slot.studentAttendance : [];

    const finalBundle = isFinal ? extractFinalSessionBundle(clsCtx.finalSession) : null;
    const finalGradingConfig = isFinal
      ? resolveFinalGradingConfig({
          scoreConfiguration: clsCtx.scoreConfiguration || null,
          configEvaluationRank: clsCtx.configEvaluationRank || null,
          gradingStandard: clsCtx.gradingStandard || [],
          sessionNumber: targetNum
        })
      : null;
    const studentLetterTemplate = isFinal
      ? ((Array.isArray(emailTemplatesRes?.emailTemplates?.data) && emailTemplatesRes.emailTemplates.data[0]) || null)
      : null;

    const studentLettersByStudentId = new Map();
    if (isFinal && queries.FIND_ONE_STUDENT_LETTER_QUERY && rawAttendances.length > 0) {
      await mapWithConcurrency(rawAttendances, 4, async (att) => {
        const sid = att?.student?.id;
        if (!sid) return;
        const letterRes = await graphqlRequest(
          LMS_GRAPHQL_URL,
          'FindOneByCriteria',
          { payload: { classId_equals: clsCtx.classId, studentId_equals: sid } },
          queries.FIND_ONE_STUDENT_LETTER_QUERY,
          { token: auth.token }
        ).catch(err => optionalReadFallback(err, { findOneByCriteria: null }));
        const letter = letterRes?.findOneByCriteria || null;
        if (letter) {
          studentLettersByStudentId.set(sid, letter);
        }
      });
    }

    // Thu thập sẵn nội dung Khảo sát phụ huynh đã có từ bất kỳ học viên nào trong slot (nếu có)
    const slotSurveyContentMap = {};
    if (isCheckpoint && cpBundle && cpBundle.parentSurveyAreas.length > 0) {
      const surveyIds = new Set(cpBundle.parentSurveyAreas.map(a => a.id).filter(Boolean));
      for (const att of rawAttendances) {
        const list = Array.isArray(att?.commentByAreas) ? att.commentByAreas : [];
        for (const item of list) {
          if (item && item.commentAreaId && surveyIds.has(item.commentAreaId) && typeof item.content === 'string' && item.content.trim()) {
            slotSurveyContentMap[item.commentAreaId] = item.content;
          }
        }
      }
    }

    const commentAudit = getSlotCommentStats(slot, getInactiveStudentIdSet(clsCtx), makeupByStudentId, {
      isCheckpoint, isFinal, students: clsCtx.students
    });
    const students = rawAttendances.map((att, idx) => {
      const stId = att.student?.id || `st-${idx}`;
      const stName = att.student?.fullName || `Học viên ${idx + 1}`;
      const attStatus = mapAttendanceStatus(att.status);
      const mk = makeupByStudentId.get(stId);
      const rawComment = att.comment || (mk && mk.content) || '';

      let studentCommentText = stripHtmlToText(rawComment);
      let checkpointData = null;
      let rawCommentByAreas = [];

      if (isCheckpoint) {
        const savedByAreas = Array.isArray(att.commentByAreas) && att.commentByAreas.length > 0
          ? att.commentByAreas
          : (Array.isArray(mk?.commentByAreas) ? mk.commentByAreas : []);
        rawCommentByAreas = savedByAreas
          .filter(Boolean)
          .map((a) => ({
            grade: Number(a.grade) || 0,
            content: typeof a.content === 'string' ? a.content : '',
            commentAreaId: a.commentAreaId || null,
            type: a.type || null
          }))
          .filter(a => a.commentAreaId);

        const generalAreaDef = cpBundle?.generalCommentArea || activeCheckpointAreas.find(a => a.type === 'CONTENT' && !isParentSurveyArea(a)) || activeCheckpointAreas.find(a => isGeneralCommentRateArea(a)) || null;
        const generalAreaSaved = generalAreaDef
          ? savedByAreas.find(a => a && a.commentAreaId === generalAreaDef.id)
          : null;
        const contentAreaSaved = savedByAreas.find(a => a && a.type === 'CONTENT');
        if (generalAreaSaved && generalAreaSaved.content) {
          studentCommentText = stripHtmlToText(generalAreaSaved.content);
        } else if (contentAreaSaved && contentAreaSaved.content) {
          studentCommentText = stripHtmlToText(contentAreaSaved.content);
        } else if (/Điểm lý thuyết\s*:/i.test(studentCommentText)) {
          studentCommentText = '';
        }

        const competencyAreaIds = new Set(
          (cpBundle?.competencyAreas || activeCheckpointAreas.filter(a => isCompetencyRateArea(a))).map(a => a.id)
        );
        const rateGrades = {};
        savedByAreas
          .filter(a => a && a.type === 'RATE' && a.commentAreaId && (competencyAreaIds.size === 0 || competencyAreaIds.has(a.commentAreaId)))
          .forEach((a) => {
            if (a.grade != null && Number(a.grade) >= 0) rateGrades[a.commentAreaId] = Number(a.grade);
          });

        const cpAreaSaved = savedByAreas.find(a => a && a.type === 'CHECKPOINT');
        const cpObj = cpAreaSaved?.checkpoint || null;
        if (cpObj || Object.keys(rateGrades).length > 0) {
          const questions = buildDefaultCheckpointQuestions(cpObj?.checkpointQuestions || [], null, cpBundle?.checkpointArea || null);
          const scores = computeCheckpointScores({
            rateGrades,
            practiceScore: cpObj?.practiceScore ?? 0,
            checkpointScore: cpObj?.checkpointScore ?? 0,
            checkpointQuestions: questions
          }, activeCheckpointAreas, null, '', checkpointGradingConfig);

          checkpointData = {
            rateGrades,
            practiceScore: scores.practiceScore,
            checkpointScore: scores.checkpointScore,
            competencyScore: scores.competencyScore,
            totalScore: scores.totalScore,
            rank: scores.rank,
            checkpointQuestions: questions
          };
        }
      }

      const stWorks = studentWorksByStudentId.get(stId) || [];
      const primaryWork = stWorks[0] || null;

      let finalData = null;
      let studentLetter = null;
      if (isFinal) {
        const savedByAreas = Array.isArray(att.commentByAreas) && att.commentByAreas.length > 0
          ? att.commentByAreas
          : (Array.isArray(mk?.commentByAreas) ? mk.commentByAreas : []);
        const rateGrades = {};
        const areaContents = {};
        savedByAreas
          .filter(a => a && (a.type === 'RATE' || a.type === 'CONTENT') && a.commentAreaId)
          .forEach((a) => {
            if (a.grade != null && Number(a.grade) >= 0) rateGrades[a.commentAreaId] = Number(a.grade);
            if (a.type === 'CONTENT' && typeof a.content === 'string') {
              const stripped = stripHtmlToText(a.content).trim();
              if (stripped && stripped !== '.' && stripped !== ',') {
                areaContents[a.commentAreaId] = stripped;
              }
            }
          });
        const demoAreaSaved = savedByAreas.find(a => a && a.type === 'DEMO');
        const savedDemoQs = Array.isArray(demoAreaSaved?.demoQuestions) && demoAreaSaved.demoQuestions.length > 0
          ? demoAreaSaved.demoQuestions.map(q => ({
              courseProcessDemoDetailId: q.courseProcessDemoDetailId || q.id || '',
              title: String(q.title || ''),
              result: Boolean(q.result),
              maxScore: Number(q.maxScore) || 1,
              score: Number(q.score) || 0
            }))
          : null;

        if (savedDemoQs || Object.keys(rateGrades).length > 0 || Object.keys(areaContents).length > 0) {
          const scores = computeFinalScores(
            {
              demoQuestions: savedDemoQs || undefined,
              rateGrades
            },
            finalBundle,
            finalGradingConfig
          );
          finalData = {
            rateGrades,
            areaContents,
            demoQuestions: scores.demoQuestions,
            demoScore: scores.demoScore,
            competencyScore: scores.competencyScore,
            totalScore: scores.totalScore,
            rank: scores.rank
          };
        }

        const rawLetter = studentLettersByStudentId.get(stId) || null;
        if (rawLetter) {
          const fields = extractLetterFieldsFromMacros(rawLetter.macros || []);
          studentLetter = {
            id: rawLetter.id,
            emailTemplateId: rawLetter.emailTemplateId || studentLetterTemplate?.id || '',
            sourceContent: rawLetter.sourceContent || studentLetterTemplate?.content || '',
            status: rawLetter.status || '',
            learnedFromMindx: fields.learnedFromMindx,
            suggestionsFromMindx: fields.suggestionsFromMindx,
            futureDirection: fields.futureDirection
          };
        } else if (studentLetterTemplate) {
          studentLetter = {
            id: null,
            emailTemplateId: studentLetterTemplate.id || '',
            sourceContent: studentLetterTemplate.content || '',
            status: '',
            learnedFromMindx: '',
            suggestionsFromMindx: '',
            futureDirection: ''
          };
        }

        if (primaryWork && primaryWork.latestData && typeof primaryWork.latestData.comment === 'string' && primaryWork.latestData.comment.trim() && primaryWork.latestData.comment.trim() !== ',' && primaryWork.latestData.comment.trim() !== '.') {
          studentCommentText = primaryWork.latestData.comment.trim();
        } else if (/Điểm Demo\s*:/i.test(studentCommentText)) {
          studentCommentText = '';
        }
      }

      const baseStudent = {
        id: stId,
        studentId: stId,
        studentAttendanceId: att._id,
        lmsCommentIssues: commentAudit.issues.filter(issue => issue.studentId === stId).map(issue => issue.reason),
        name: stName,
        studentName: stName,
        attendanceStatus: attStatus,
        attendance: attStatus === 'ATTENDED' ? 'PRESENT' : attStatus,
        attendanceLabel: formatAttendanceLabel(att.status, attStatus),
        comment: studentCommentText,
        commentStatus: att.commentStatus?.status || (rawComment ? 'COMMENTED' : 'PENDING'),
        sendCommentStatus: att.sendCommentStatus || 'PENDING',
        canComment: isCheckpoint ? true : (attStatus !== 'ABSENT'),
        rawCommentByAreas,
        ...(isStudentWork ? { studentWorks: stWorks, studentWork: primaryWork } : {}),
        ...(isFinal && finalData ? { finalData } : {}),
        ...(isFinal && studentLetter ? { studentLetter } : {})
      };

      if (isCheckpoint && checkpointData) {
        baseStudent.checkpointData = checkpointData;
      }

      return baseStudent;
    });

    const summary = stripHtmlToText(slot.summary || '');

    const localSession = {
      owner: auth.userId || auth.teacherId,
      classId: clsCtx.classId,
      classCode: clsCtx.classCode,
      courseName: clsCtx.courseName || '',
      classSiteId: clsCtx.classSiteId,
      courseProcessId: clsCtx.courseProcessId,
      defaultCommentAreas: clsCtx.defaultCommentAreas || [],
      checkpointSessions: clsCtx.checkpointSessions || [],
      checkpointSession: matchedCpSession,
      checkpointGradingConfig,
      checkpointSchemaLoaded: Boolean(clsCtx.checkpointSchemaLoaded),
      finalSchemaLoaded: Boolean(clsCtx.finalSchemaLoaded),
      slotSurveyContentMap,
      isCheckpoint,
      isStudentWorkSession: isStudentWork,
      isFinalSession: isFinal,
      finalBundle,
      finalGradingConfig,
      studentLetterTemplate,
      activeCheckpointAreas,
      slotId: slot._id,
      slotIndex,
      slotType: isFinal ? 'Final' : 'Default',
      sessionNumber: targetNum,
      summary,
      students
    };
    verifyContext(localSession, expected, await getStoredAuth());
    if (!detached) {
      if (epoch !== sessionEpoch || clsCtx !== activeClassContext) throw contextError();
      activeSessionContext = localSession;
      await persistContext(SESSION_CTX_KEY, localSession);
    }

    return {
      success: true,
      sessionNumber: targetNum,
      summary,
      students,
      commentAudit,
      ...(isStudentWork ? { isStudentWorkSession: true } : {}),
      ...(isFinal
        ? {
            isFinalSession: true,
            courseName: clsCtx.courseName || '',
            finalBundle,
            finalGradingConfig,
            studentLetterTemplate
          }
        : {}),
      ...(isCheckpoint
        ? {
            isCheckpoint: true,
            defaultCommentAreas: activeCheckpointAreas,
            checkpointGradingConfig
          }
        : {})
    };
  }

  async function getCachedSummaryFromContext(expected = {}) {
    const sessCtx = await ensureSessionContext();
    if (sessCtx) verifyContext(sessCtx, expected, await getStoredAuth());
    if (!sessCtx) {
      const err = new Error('Chưa chọn buổi học.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }
    return { success: true, summary: sessCtx.summary || '' };
  }

  async function getCachedStudentsFromContext(expected = {}) {
    const sessCtx = await ensureSessionContext();
    if (sessCtx) verifyContext(sessCtx, expected, await getStoredAuth());
    if (!sessCtx) {
      const err = new Error('Chưa chọn buổi học.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }
    return {
      success: true,
      students: sessCtx.students || [],
      ...(sessCtx.isStudentWorkSession ? { isStudentWorkSession: true } : {}),
      ...(sessCtx.isFinalSession
        ? {
            isFinalSession: true,
            courseName: sessCtx.courseName || '',
            finalBundle: sessCtx.finalBundle || null,
            finalGradingConfig: sessCtx.finalGradingConfig || null,
            studentLetterTemplate: sessCtx.studentLetterTemplate || null
          }
        : {}),
      ...(sessCtx.isCheckpoint
        ? {
            isCheckpoint: true,
            defaultCommentAreas: sessCtx.activeCheckpointAreas || [],
            checkpointGradingConfig: sessCtx.checkpointGradingConfig || null
          }
        : {})
    };
  }

  async function updateSlotComment(payload, auth) {
    const data = await graphqlRequest(LMS_GRAPHQL_URL, 'UpdateSlotComment', { payload },
      getQueries().UPDATE_SLOT_COMMENT_MUTATION, { token: auth.token });
    const savedId = data?.classes?.updateSlotComment?.id;
    if (!savedId || String(savedId) !== String(payload.classId)) {
      throw authError('LMS chưa xác nhận đúng lớp sau khi lưu. Hãy tải lại buổi học để kiểm tra trước khi thử lại.', 'SAVE_UNVERIFIED');
    }
  }

  async function saveSummary({ content, expected = {} }) {
    const sessCtx = await ensureSessionContext();
    if (!sessCtx) {
      const err = new Error('Chưa có ngữ cảnh buổi học để lưu Summary.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }
    const auth = await getValidAuth();

    verifyContext(sessCtx, expected, auth);
    const htmlSummary = toHtmlParagraphs(content);
    if (typeof sessCtx.serverSummary === 'string' && stripHtmlToText(sessCtx.serverSummary) === stripHtmlToText(htmlSummary)) {
      return { success: true, verification: 'READ_BACK', message: 'Tóm tắt đã khớp với LMS.' };
    }
    const payload = {
      slotId: sessCtx.slotId,
      classSiteId: sessCtx.classSiteId,
      sessionNumber: sessCtx.sessionNumber,
      summary: htmlSummary,
      classId: sessCtx.classId,
      slotType: sessCtx.slotType || 'Default',
      totalScore: null,
      rank: '',
      courseProcessId: sessCtx.courseProcessId
    };

    await updateSlotComment(payload, auth);

    sessCtx.summary = String(content || '');
    sessCtx.serverSummary = htmlSummary;
    await persistContext(SESSION_CTX_KEY, sessCtx);
    return { success: true, message: 'Đã lưu Summary lên MindX LMS qua GraphQL API.' };
  }

  async function readAttendanceSnapshot(expected, evaluation = false) {
    const ctx = await ensureSessionContext();
    const auth = await getValidAuth();
    verifyContext(ctx, expected, auth);
    const result = await graphqlRequest(LMS_GRAPHQL_URL, 'GetClassById', { id: ctx.classId },
      evaluation ? getQueries().GET_CLASS_EVALUATION_READBACK_QUERY : getQueries().GET_CLASS_ATTENDANCE_QUERY, { token: auth.token });
    const cls = result?.classesById;
    const slot = cls?.slots?.find(entry => entry._id === ctx.slotId);
    if (cls?.id !== ctx.classId || !slot || !Array.isArray(slot.studentAttendance)) {
      throw authError('LMS chưa trả dữ liệu điểm danh của đúng buổi học.', 'CONTEXT_CHANGED');
    }
    verifyContext(ctx, expected, await getStoredAuth());
    if (ctx !== activeSessionContext) throw contextError();
    return { ctx, slot };
  }

  async function refreshAttendanceForWrite(expected) {
    const auth = await getValidAuth();
    const previous = await ensureSessionContext();
    try { verifyContext(previous, expected, auth); }
    catch (error) {
      // Restore only an explicitly identified workspace belonging to the connected teacher.
      if (!expected.teacherKey || !expected.classId || !expected.slotId || !expected.sessionNumber ||
          ![auth.teacherId, auth.userId, auth.email].map(String).includes(String(expected.teacherKey))) throw error;
      await selectClassAndScanSessions(expected.classId);
      await selectSessionAndReadData(expected.sessionNumber, expected);
    }
    const { ctx, slot } = await readAttendanceSnapshot(expected);
    ctx.serverSummary = typeof slot.summary === 'string' ? slot.summary : null;
    const attendance = new Map(slot.studentAttendance.map(entry => [entry.student?.id, entry]));
    for (const student of ctx.students) {
      const entry = attendance.get(student.studentId);
      student.studentAttendanceId = entry?._id || null;
      student.serverComment = entry?.comment || null;
      student.attendanceStatus = mapAttendanceStatus(entry?.status);
      student.attendance = student.attendanceStatus === 'ATTENDED' ? 'PRESENT' : student.attendanceStatus;
    }
    await persistContext(SESSION_CTX_KEY, ctx);
    const known = new Set(ctx.students.map(student => student.studentId));
    return [...ctx.students.map(student => ({ studentId: student.studentId, attendance: student.attendance })),
      ...slot.studentAttendance.filter(entry => entry.student?.id && !known.has(entry.student.id)).map(entry => {
        const status = mapAttendanceStatus(entry.status);
        return { studentId: entry.student.id, attendance: status === "ATTENDED" ? "PRESENT" : status };
      })];
  }

  async function verifySavedComments(expected, items) {
    const evaluation = items.some(item => Array.isArray(item.savedAreas) && item.savedAreas.length);
    const { slot } = await readAttendanceSnapshot(expected, evaluation);
    const attendance = new Map(slot.studentAttendance.map(entry => [entry.student?.id, entry]));
    const normalize = value => stripHtmlToText(value).replace(/\s+/g, ' ').trim();
    const numberMatches = (actual, wanted) => actual !== null && actual !== undefined &&
      Number.isFinite(Number(actual)) && Math.abs(Number(actual) - Number(wanted)) < 0.001;
    const compareQuestions = (actual, wanted, key, fields) => {
      if (!wanted?.length) return true;
      if (!Array.isArray(actual)) return false;
      return wanted.every(question => {
        const match = actual.find(entry => entry[key] && entry[key] === question[key]);
        return match && fields.every(field => typeof question[field] === 'number'
          ? numberMatches(match[field], question[field]) : match[field] === question[field]);
      });
    };
    const matchesArea = (actual, wanted) => {
      if (!actual || actual.type !== wanted.type || normalize(actual.content) !== normalize(wanted.content)) return false;
      if ((Number(wanted.grade) > 0 || (wanted.type === "RATE" && wanted.grade === 0)) && !numberMatches(actual.grade, wanted.grade)) return false;
      if (wanted.checkpoint && (!actual.checkpoint ||
          !numberMatches(actual.checkpoint.practiceScore, wanted.checkpoint.practiceScore) ||
          !numberMatches(actual.checkpoint.checkpointScore, wanted.checkpoint.checkpointScore) ||
          !compareQuestions(actual.checkpoint.checkpointQuestions, wanted.checkpoint.checkpointQuestions, 'id', ['result', 'score']))) return false;
      return compareQuestions(actual.demoQuestions, wanted.demoQuestions, 'courseProcessDemoDetailId', ['score', 'maxScore']);
    };
    return items.map(item => {
      const entry = attendance.get(item.studentId);
      if (!entry) return { studentId: item.studentId, verified: false };
      if (item.savedAreas?.length) {
        const byId = new Map((entry.commentByAreas || []).map(area => [area.commentAreaId, area]));
        const verified = item.savedAreas.every(area => matchesArea(byId.get(area.commentAreaId), area));
        return { studentId: item.studentId, verified, scope: 'EVALUATION' };
      }
      const values = [entry.comment, ...(entry.commentByAreas || []).map(area => area.content)];
      return { studentId: item.studentId, verified: values.some(value => normalize(value) === normalize(item.savedContent)), scope: 'COMMENT' };
    });
  }

  async function getActiveSessionMeta() {
    const sessCtx = await ensureSessionContext();
    if (!sessCtx) return null;
    return {
      classId: sessCtx.classId,
      classCode: sessCtx.classCode,
      sessionNumber: sessCtx.sessionNumber,
      isCheckpoint: isCheckpointSession(sessCtx.classCode, sessCtx.sessionNumber, sessCtx.courseName)
    };
  }

  async function findOneStudentCheckpoint(sessionId, studentId, auth) {
    const queries = getQueries();
    if (!queries.FIND_ONE_STUDENT_CHECKPOINT_QUERY || !sessionId || !studentId) {
      return null;
    }
    const data = await graphqlRequest(
      LMS_GRAPHQL_URL,
      'FindOneStudentCheckpoint',
      { payload: { sessionId, studentId } },
      queries.FIND_ONE_STUDENT_CHECKPOINT_QUERY,
      { token: auth.token }
    );
    return data?.findOneStudentCheckpoint || null;
  }

  async function hydrateCheckpointSchemaOnceIfMissing(sessCtx, auth) {
    if (!sessCtx) return;
    if (sessCtx._hydrateCpPromise) {
      await sessCtx._hydrateCpPromise;
      return;
    }
    if (sessCtx.checkpointSchemaLoaded || sessCtx.checkpointSession || sessCtx._hydratedCheckpointSchema || !sessCtx.classId) {
      return;
    }
    // Đánh dấu ngay trước khi gọi API để đảm bảo chỉ gọi tối đa 1 lần (tuyệt đối không lặp)
    sessCtx._hydratedCheckpointSchema = true;
    sessCtx.checkpointSchemaLoaded = true;
    const queries = getQueries();
    if (!queries.GET_CLASS_BY_ID_QUERY) return;

    sessCtx._hydrateCpPromise = (async () => {
      try {
        const data = await graphqlRequest(
          LMS_GRAPHQL_URL,
          'GetClassById',
          { id: sessCtx.classId },
          queries.GET_CLASS_BY_ID_QUERY,
          { token: auth.token }
        );
        const cls = data?.classesById;
        if (!cls) return;

        const primaryProcess = cls.courseProcess || cls.course?.courseProcess || {};
        const fallbackProcess = cls.course?.courseProcess || {};
        const checkpointSessions =
          (Array.isArray(primaryProcess.checkpointSessions) && primaryProcess.checkpointSessions.length > 0)
            ? primaryProcess.checkpointSessions
            : (Array.isArray(fallbackProcess.checkpointSessions) ? fallbackProcess.checkpointSessions : []);
        const configEvaluationRank = primaryProcess.configEvaluationRank || fallbackProcess.configEvaluationRank || null;
        const gradingStandard =
          (Array.isArray(primaryProcess.gradingStandard) && primaryProcess.gradingStandard.length > 0)
            ? primaryProcess.gradingStandard
            : (Array.isArray(fallbackProcess.gradingStandard) ? fallbackProcess.gradingStandard : []);
        const checkpointGradeTrees =
          (Array.isArray(primaryProcess.checkpointGradeTrees) && primaryProcess.checkpointGradeTrees.length > 0)
            ? primaryProcess.checkpointGradeTrees
            : (Array.isArray(fallbackProcess.checkpointGradeTrees) ? fallbackProcess.checkpointGradeTrees : []);
        const scoreConfiguration = cls.scoreConfiguration || null;

        const matchedCpSession = findCheckpointSessionConfig(checkpointSessions, sessCtx.sessionNumber, sessCtx.slotIndex);
        const fallbackCpAreas = getActiveCheckpointAreas(sessCtx.defaultCommentAreas || [], sessCtx.sessionNumber, sessCtx.slotIndex, sessCtx.slotId);
        const cpBundle = extractCheckpointSessionBundle(matchedCpSession, fallbackCpAreas);

        sessCtx.checkpointSessions = checkpointSessions;
        sessCtx.checkpointSession = matchedCpSession;
        if (cpBundle.allFlatAreas.length > 0) {
          sessCtx.activeCheckpointAreas = cpBundle.allFlatAreas;
        }
        sessCtx.checkpointGradingConfig = resolveCheckpointGradingConfig({
          checkpointGradeTrees,
          scoreConfiguration,
          configEvaluationRank,
          gradingStandard,
          sessionNumber: sessCtx.sessionNumber,
          slotIndex: sessCtx.slotIndex,
          competencyAreaIds: cpBundle.competencyAreas.map(a => a.id)
        });

        // Thu thập nội dung khảo sát phụ huynh từ slot hiện tại nếu có
        const slots = Array.isArray(cls.slots) ? cls.slots : [];
        const currentSlot = slots.find(sl => sl && sl._id === sessCtx.slotId);
        if (currentSlot && Array.isArray(currentSlot.studentAttendance) && cpBundle.parentSurveyAreas.length > 0) {
          const surveyIds = new Set(cpBundle.parentSurveyAreas.map(a => a.id).filter(Boolean));
          sessCtx.slotSurveyContentMap = sessCtx.slotSurveyContentMap || {};
          for (const att of currentSlot.studentAttendance) {
            const list = Array.isArray(att?.commentByAreas) ? att.commentByAreas : [];
            for (const item of list) {
              if (item && item.commentAreaId && surveyIds.has(item.commentAreaId) && typeof item.content === 'string' && item.content.trim()) {
                sessCtx.slotSurveyContentMap[item.commentAreaId] = item.content;
              }
            }
          }
        }

        await persistContext(SESSION_CTX_KEY, sessCtx);
      } catch (err) {
        if (err && (err.errorCode === 'TOKEN_EXPIRED' || err.code === 'TOKEN_EXPIRED')) {
          throw err;
        }
        // Không crash khi tự nạp bổ sung thất bại; giữ nguyên dữ liệu hiện có
      } finally {
        delete sessCtx._hydrateCpPromise;
      }
    })();
    await sessCtx._hydrateCpPromise;
  }

  async function saveCheckpointCommentGraphql(sessCtx, st, { commentText, rating = 'Khá', checkpointData = null }, auth) {

    // 0. Nếu ngữ cảnh buổi học là bản cache cũ chưa có checkpointSession, tự nạp GetClassById đúng 1 lần
    if (!sessCtx.checkpointSession && !sessCtx._hydratedCheckpointSchema) {
      await hydrateCheckpointSchemaOnceIfMissing(sessCtx, auth);
    }

    const fallbackAreas = (Array.isArray(sessCtx.activeCheckpointAreas) && sessCtx.activeCheckpointAreas.length > 0)
      ? sessCtx.activeCheckpointAreas
      : getActiveCheckpointAreas(sessCtx.defaultCommentAreas || [], sessCtx.sessionNumber, sessCtx.slotIndex, sessCtx.slotId);
    const allAreas = Array.isArray(sessCtx.defaultCommentAreas) ? sessCtx.defaultCommentAreas : [];
    const cpBundle = extractCheckpointSessionBundle(
      sessCtx.checkpointSession || findCheckpointSessionConfig(sessCtx.checkpointSessions || [], sessCtx.sessionNumber, sessCtx.slotIndex),
      fallbackAreas.length > 0 ? fallbackAreas : allAreas
    );

    // 1. Gọi FindOneStudentCheckpoint để lấy bản ghi có sẵn (nếu có).
    // Lưu ý: Với học viên CHƯA từng lưu Checkpoint trên LMS, backend gRPC hay trả "Error serializing response"
    // -> Bọc try/catch và fallback mượt sang checkpointCommentArea lấy từ GetClassById (chỉ throw lại nếu hết token).
    let cpRecord = null;
    try {
      cpRecord = await findOneStudentCheckpoint(sessCtx.slotId, st.studentId, auth);
    } catch (cpErr) {
      if (cpErr && (cpErr.errorCode === 'TOKEN_EXPIRED' || cpErr.code === 'TOKEN_EXPIRED')) {
        throw cpErr;
      }
      cpRecord = null;
    }

    const checkpointAreaDef =
      cpBundle.checkpointArea ||
      fallbackAreas.find(a => a && a.type === 'CHECKPOINT') ||
      allAreas.find(a => a && a.type === 'CHECKPOINT') ||
      null;
    const checkpointAreaId = cpRecord?.commentAreaId || checkpointAreaDef?.id || null;

    if (!checkpointAreaId) {
      const err = new Error(`Không tìm thấy commentAreaId cho khối điểm CHECKPOINT (Buổi ${sessCtx.sessionNumber}). Hãy chọn lại lớp để tải mới cấu trúc Checkpoint.`);
      err.errorCode = 'CHECKPOINT_AREA_MISSING';
      err.code = 'CHECKPOINT_AREA_MISSING';
      throw err;
    }

    const competencyAreaDefs = cpBundle.competencyAreas.length > 0
      ? cpBundle.competencyAreas
      : fallbackAreas.filter(a => isCompetencyRateArea(a));
    const generalCommentAreaDef = cpBundle.generalCommentArea || null;
    const generalCommentAreaId = generalCommentAreaDef?.id || null;
    const parentSurveyAreaDefs = Array.isArray(cpBundle.parentSurveyAreas) ? cpBundle.parentSurveyAreas : [];
    const extraOtherCommentDefs = Array.isArray(cpBundle.extraOtherComments) ? cpBundle.extraOtherComments : [];

    // 2. Map đủ 10 câu trắc nghiệm, giữ nguyên id, title & trọng số score (0.5) ngay cả khi result === false
    const ratingDefaults = getCheckpointDefaultsFromRating(rating || checkpointData?.rating);
    const cpInput = checkpointData || st.checkpointData || {};
    const templateQuestions = normalizeTemplateQuestionsFromArea(checkpointAreaDef);
    const baseQuestions =
      (Array.isArray(cpRecord?.scoreDetail?.checkpointQuestions) && cpRecord.scoreDetail.checkpointQuestions.length > 0)
        ? cpRecord.scoreDetail.checkpointQuestions
        : (templateQuestions.length > 0
          ? templateQuestions
          : (Array.isArray(st.checkpointData?.checkpointQuestions) ? st.checkpointData.checkpointQuestions : []));

    const fallbackCorrectCount = typeof cpInput.correctCount === 'number'
      ? cpInput.correctCount
      : (typeof cpInput.checkpointScore === 'number'
        ? Math.round(cpInput.checkpointScore / 0.5)
        : ratingDefaults.correctCount);

    const mappedQuestions = mapCheckpointQuestionsPreservingIds(
      baseQuestions,
      cpInput.checkpointQuestions || [],
      fallbackCorrectCount
    );

    const rawPracticeScore = (cpInput.practiceScore !== undefined && cpInput.practiceScore !== null)
      ? Number(cpInput.practiceScore)
      : (cpRecord?.scoreDetail?.practiceScore !== undefined && cpRecord?.scoreDetail?.practiceScore !== null
        ? Number(cpRecord.scoreDetail.practiceScore)
        : ratingDefaults.practiceScore);

    // 3. Tính toán các điểm thành phần, Tổng điểm (2 chữ số thập phân) và Rank theo cấu hình động từ LMS
    const gradingConfig = sessCtx.checkpointGradingConfig || null;
    const {
      competencyScore,
      practiceScore,
      checkpointScore,
      totalScore,
      rank
    } = computeCheckpointScores({
      ...cpInput,
      practiceScore: rawPracticeScore,
      checkpointQuestions: mappedQuestions
    }, competencyAreaDefs.length > 0 ? competencyAreaDefs : fallbackAreas, null, rating, gradingConfig);

    // 4. Chuẩn bị toàn bộ các khối tiêu chí Đánh giá năng lực ([ĐNL] type "RATE" thang 1..5)
    const selectedCompetencyAreas = competencyAreaDefs.map((area) => {
      const grade = resolveRateGrade(area, cpInput, rating);
      return {
        commentAreaId: area.id,
        name: getAreaDisplayName(area),
        fieldName: area.fieldName || '',
        group: area.group || area.evaluationTitle || '',
        evaluationTitle: area.evaluationTitle || area.group || '',
        grade,
        content: grade === 0 ? String(commentText || "").trim() : extractRateSampleContent(area, grade)
      };
    });

    // 5. Chuẩn bị các khối Khảo sát phụ huynh & otherComments bắt buộc từ checkpointSessions
    const existingAreas = Array.isArray(st.rawCommentByAreas) ? st.rawCommentByAreas : [];
    const parentSurveyEntries = parentSurveyAreaDefs
      .filter(a => a && a.id)
      .map(area => ({
        grade: 0,
        content: resolveParentSurveyContent(area, existingAreas, sessCtx.slotSurveyContentMap || {}),
        commentAreaId: area.id,
        type: area.type || 'RATE',
        demoQuestions: []
      }));

    const extraOtherEntries = extraOtherCommentDefs
      .filter(a => a && a.id)
      .map(area => ({
        grade: 0,
        content: resolveParentSurveyContent(area, existingAreas, sessCtx.slotSurveyContentMap || {}),
        commentAreaId: area.id,
        type: area.type || 'CONTENT',
        demoQuestions: []
      }));

    // 6. Giữ nguyên các khối có sẵn khác (VD: khối riêng của TA) từ commentByAreas hiện tại của học viên
    const managedAreaIds = new Set(
      [
        checkpointAreaId,
        generalCommentAreaId,
        ...parentSurveyEntries.map(a => a.commentAreaId),
        ...extraOtherEntries.map(a => a.commentAreaId),
        ...selectedCompetencyAreas.map(a => a.commentAreaId)
      ].filter(Boolean)
    );
    const preservedOtherAreas = existingAreas
      .filter(a => a && a.commentAreaId && a.type !== 'CHECKPOINT' && !managedAreaIds.has(a.commentAreaId))
      .map(a => ({
        grade: Number(a.grade) || 0,
        content: typeof a.content === 'string' ? a.content : '',
        commentAreaId: a.commentAreaId,
        demoQuestions: [],
        type: a.type || 'CONTENT'
      }));

    // 7. Ghép danh sách byAreas khớp 1:1 với MindX LMS:
    //    otherComments (Khảo sát phụ huynh RATE + Nhận xét chung CONTENT HTML) -> CHECKPOINT -> preserved -> 9 khối [ĐNL] RATE
    const generalCommentText = String(commentText || '').trim();
    const generalCommentEntry = generalCommentAreaId
      ? [{
          grade: 0,
          content: (generalCommentAreaDef?.type === 'CONTENT')
            ? toHtmlParagraphs(generalCommentText)
            : generalCommentText,
          commentAreaId: generalCommentAreaId,
          type: generalCommentAreaDef?.type || 'CONTENT',
          demoQuestions: []
        }]
      : [];

    const rawByAreas = [
      // 1. Khối Khảo sát phụ huynh bắt buộc (otherComments type "RATE", grade 0)
      ...parentSurveyEntries,
      // 2. Khối Nhận xét chung của giáo viên (otherComments type "CONTENT", HTML <p>...</p>)
      ...generalCommentEntry,
      // 3. Khối điểm CHECKPOINT
      {
        grade: 0,
        content: `Điểm thực hành: ${practiceScore}\n    <p>Điểm trắc nghiệm: ${checkpointScore}</p>`,
        commentAreaId: checkpointAreaId,
        checkpoint: {
          practiceScore,
          checkpointScore,
          checkpointQuestions: mappedQuestions
        },
        demoQuestions: [],
        type: 'CHECKPOINT'
      },
      // 4. Các khối otherComments phụ hoặc khối riêng có sẵn khác (VD: của TA)
      ...extraOtherEntries,
      ...preservedOtherAreas,
      // 5. Toàn bộ các khối tiêu chí Đánh giá năng lực (evaluations[].commentAreas, type "RATE" thang 1..5)
      ...selectedCompetencyAreas.map(area => ({
        grade: area.grade,
        content: area.content,
        commentAreaId: area.commentAreaId,
        type: 'RATE',
        demoQuestions: []
      }))
    ];

    // Khử trùng commentAreaId để tránh gửi lặp khối lên LMS
    const seenAreaIds = new Set();
    const byAreas = [];
    for (const item of rawByAreas) {
      if (!item || !item.commentAreaId || seenAreaIds.has(item.commentAreaId)) continue;
      seenAreaIds.add(item.commentAreaId);
      byAreas.push(item);
    }

    const summaryHtml = buildCheckpointSummaryHtml({
      checkpointScore,
      checkpointQuestions: mappedQuestions,
      practiceScore,
      competencyScore,
      selectedCompetencyAreas
    });

    const payload = {
      slotId: sessCtx.slotId,
      sessionNumber: sessCtx.sessionNumber,
      classSiteId: sessCtx.classSiteId,
      studentComment: {
        studentAttendanceId: st.studentAttendanceId,
        studentId: st.studentId,
        content: summaryHtml,
        byAreas
      },
      classId: sessCtx.classId,
      slotType: 'CheckPoint',
      totalScore,
      rank,
      courseProcessId: sessCtx.courseProcessId
    };

    await updateSlotComment(payload, auth);

    // Cập nhật bộ nhớ ngữ cảnh sau khi lưu thành công
    const nextRateGrades = {};
    selectedCompetencyAreas.forEach((a) => { nextRateGrades[a.commentAreaId] = a.grade; });
    st.comment = generalCommentText;
    st.checkpointData = {
      rateGrades: nextRateGrades,
      practiceScore,
      checkpointScore,
      competencyScore,
      totalScore,
      rank,
      checkpointQuestions: mappedQuestions
    };
    st.rawCommentByAreas = byAreas.map(a => ({
      grade: a.grade,
      content: a.content,
      commentAreaId: a.commentAreaId,
      type: a.type
    }));
    await persistContext(SESSION_CTX_KEY, sessCtx);

    return {
      success: true,
      status: 'VERIFIED',
      studentName: st.studentName,
      message: `Đã lưu điểm & nhận xét Checkpoint cho ${st.studentName} qua GraphQL API (${totalScore}/5 • Rank ${rank}).`,
      savedContent: generalCommentText,
      savedAreas: byAreas,
      checkpointSummary: {
        practiceScore,
        checkpointScore,
        competencyScore,
        totalScore,
        rank
      }
    };
  }

  async function hydrateFinalSchemaOnceIfMissing(sessCtx, auth) {
    if (!sessCtx || sessCtx.finalBundle || !sessCtx.classId) {
      return;
    }
    if (sessCtx._hydrateFinalPromise) {
      await sessCtx._hydrateFinalPromise;
      return;
    }
    if (sessCtx._hydratedFinalSchema) {
      return;
    }
    sessCtx._hydratedFinalSchema = true;
    sessCtx.finalSchemaLoaded = true;
    const queries = getQueries();
    if (!queries.GET_CLASS_BY_ID_QUERY) return;

    sessCtx._hydrateFinalPromise = (async () => {
      try {
        const data = await graphqlRequest(
          LMS_GRAPHQL_URL,
          'GetClassById',
          { id: sessCtx.classId },
          queries.GET_CLASS_BY_ID_QUERY,
          { token: auth.token }
        );
        const cls = data?.classesById;
        if (!cls) return;

        const primaryProcess = cls.courseProcess || cls.course?.courseProcess || {};
        const fallbackProcess = cls.course?.courseProcess || {};
        const finalSession = primaryProcess.finalSession || fallbackProcess.finalSession || null;
        const configEvaluationRank = primaryProcess.configEvaluationRank || fallbackProcess.configEvaluationRank || null;
        const gradingStandard = (Array.isArray(primaryProcess.gradingStandard) && primaryProcess.gradingStandard.length > 0)
          ? primaryProcess.gradingStandard
          : (Array.isArray(fallbackProcess.gradingStandard) ? fallbackProcess.gradingStandard : []);
        const scoreConfiguration = cls.scoreConfiguration || null;

        sessCtx.courseName = cls.course?.name || sessCtx.courseName || '';
        sessCtx.courseProcessId = cls.courseProcessId || primaryProcess.id || fallbackProcess.id || sessCtx.courseProcessId;
        sessCtx.finalBundle = extractFinalSessionBundle(finalSession);
        sessCtx.finalGradingConfig = resolveFinalGradingConfig({
          scoreConfiguration,
          configEvaluationRank,
          gradingStandard,
          sessionNumber: sessCtx.sessionNumber
        });
        await persistContext(SESSION_CTX_KEY, sessCtx);
      } catch (_) {
      } finally {
        delete sessCtx._hydrateFinalPromise;
      }
    })();
    await sessCtx._hydrateFinalPromise;
  }

  async function saveFinalCommentGraphql(sessCtx, st, { finalData = null, studentLetter = null, rating = 'Khá', commentText = '', retryLetterOnly = false } = {}, auth) {
    const queries = getQueries();
    await hydrateFinalSchemaOnceIfMissing(sessCtx, auth);
    const finalBundle = sessCtx.finalBundle || null;
    const finalGradingConfig = sessCtx.finalGradingConfig || resolveFinalGradingConfig({ sessionNumber: sessCtx.sessionNumber });

    const effectiveFinal = finalData || st.finalData || {};
    const defaultGradeByRating = {
      'Giỏi': 5,
      'Khá': 4,
      'Trung bình khá': 4,
      'Trung bình': 3,
      'Yếu': 2
    };
    const fallbackGrade = defaultGradeByRating[rating] || 4;
    const rateGrades = { ...(effectiveFinal.rateGrades || {}) };
    const areaContents = { ...(effectiveFinal.areaContents || {}) };
    const groups = finalBundle?.finalEvaluationGroups || [];
    for (const grp of groups) {
      for (const area of grp.areas) {
        if (!Number.isFinite(Number(rateGrades[area.id])) || Number(rateGrades[area.id]) < 1) {
          rateGrades[area.id] = fallbackGrade;
        }
      }
    }

    const scores = computeFinalScores(
      {
        ...effectiveFinal,
        rateGrades
      },
      finalBundle,
      finalGradingConfig
    );

    const byAreas = [];
    const demoConfig = finalBundle?.demoConfig || null;
    if (demoConfig && demoConfig.commentAreaId) {
      const demoHtml = buildDemoAreaHtml(demoConfig.areaName, scores.demoScore, scores.demoQuestions);
      byAreas.push({
        grade: 0,
        demoQuestions: scores.demoQuestions.map(q => ({
          courseProcessDemoDetailId: q.courseProcessDemoDetailId,
          title: q.title,
          result: false,
          maxScore: Number(q.maxScore) || 0,
          score: Number(q.score) || 0
        })),
        content: demoHtml,
        commentAreaId: demoConfig.commentAreaId,
        type: 'DEMO',
        courseProcessDemoId: demoConfig.courseProcessDemoId
      });
    }

    for (const grp of groups) {
      for (const area of grp.areas) {
        const g = Math.max(1, Math.min(5, Math.round(Number(rateGrades[area.id]) || fallbackGrade)));
        if (isFinalContentArea(area)) {
          const explicitText = typeof areaContents[area.id] === 'string' ? areaContents[area.id].trim() : '';
          const resolvedText = explicitText || String(commentText || '').trim();
          areaContents[area.id] = resolvedText;
          byAreas.push({
            grade: g,
            content: toHtmlParagraphs(resolvedText || '.'),
            commentAreaId: area.id,
            type: 'CONTENT',
            courseProcessFinalEvaluationId: grp.id,
            courseProcessFinalEvaluationTitle: grp.title
          });
        } else {
          const sampleText = extractRateSampleContent(area, g);
          byAreas.push({
            grade: g,
            content: sampleText,
            commentAreaId: area.id,
            type: 'RATE',
            courseProcessFinalEvaluationId: grp.id,
            courseProcessFinalEvaluationTitle: grp.title,
            demoQuestions: []
          });
        }
      }
    }

    const summaryHtml = buildFinalSummaryHtml({
      demoAreaName: demoConfig?.areaName || 'Demo',
      demoScore: scores.demoScore,
      demoQuestions: scores.demoQuestions,
      competencyScore: scores.competencyScore,
      finalEvaluationGroups: groups,
      rateGrades,
      areaContents,
      fallbackContentText: String(commentText || '').trim()
    });

    const slotPayload = {
      slotId: sessCtx.slotId,
      sessionNumber: sessCtx.sessionNumber,
      classSiteId: sessCtx.classSiteId,
      studentComment: {
        studentAttendanceId: st.studentAttendanceId,
        studentId: st.studentId,
        content: summaryHtml,
        byAreas
      },
      classId: sessCtx.classId,
      slotType: 'Final',
      totalScore: scores.totalScore,
      rank: scores.rank,
      courseProcessId: sessCtx.courseProcessId
    };

    if (!retryLetterOnly) await updateSlotComment(slotPayload, auth);

    // Cập nhật hoặc tạo mới Thư từ MindX (StudentLetters update / create)
    let letterSaved = false;
    let letterError = '';
    try {
      const incomingLetter = studentLetter || st.studentLetter || null;
      let letterId = incomingLetter?.id || st.studentLetter?.id || null;
      let sourceContent = incomingLetter?.sourceContent || st.studentLetter?.sourceContent || sessCtx.studentLetterTemplate?.content || '';
      let emailTemplateId = incomingLetter?.emailTemplateId || st.studentLetter?.emailTemplateId || sessCtx.studentLetterTemplate?.id || '';

      if (incomingLetter && (!letterId || !sourceContent) && queries.FIND_ONE_STUDENT_LETTER_QUERY) {
        const freshLetterRes = await graphqlRequest(
          LMS_GRAPHQL_URL,
          'FindOneByCriteria',
          { payload: { classId_equals: sessCtx.classId, studentId_equals: st.studentId } },
          queries.FIND_ONE_STUDENT_LETTER_QUERY,
          { token: auth.token }
        );
        const fl = freshLetterRes?.findOneByCriteria || null;
        if (fl) {
          letterId = letterId || fl.id || null;
          sourceContent = sourceContent || fl.sourceContent || '';
          emailTemplateId = emailTemplateId || fl.emailTemplateId || '';
        }
      }

      if (incomingLetter && (!sourceContent || !emailTemplateId) && queries.GET_EMAIL_TEMPLATES_QUERY) {
        const tplRes = await graphqlRequest(
          LMS_GRAPHQL_URL,
          'GetEmailTemplates',
          {
            payload: {
              isActive_eq: true,
              systemCode_eq: 'StudentLetter'
            }
          },
          queries.GET_EMAIL_TEMPLATES_QUERY,
          { token: auth.token }
        ).catch(err => optionalReadFallback(err, { emailTemplates: { data: [] } }));
        const tpl = (Array.isArray(tplRes?.emailTemplates?.data) && tplRes.emailTemplates.data[0]) || null;
        if (tpl) {
          sessCtx.studentLetterTemplate = tpl;
          sourceContent = sourceContent || tpl.content || '';
          emailTemplateId = emailTemplateId || tpl.id || '';
        }
      }

      if (incomingLetter && sourceContent && emailTemplateId) {
        const fullName = String(st.studentName || '').trim();
        const shortName = fullName.split(/\s+/).filter(Boolean).slice(-1)[0] || fullName;
        const courseName = String(sessCtx.courseName || sessCtx.classCode || '').trim();

        const macros = [
          { key: '@studentFullName', value: fullName },
          { key: '@studentName', value: shortName },
          { key: '@courseName', value: courseName },
          { key: '@learnedFromMindx', value: toHtmlParagraphs(incomingLetter.learnedFromMindx || '') },
          { key: '@suggestionsFromMindx', value: toHtmlParagraphs(incomingLetter.suggestionsFromMindx || '') },
          { key: '@futureDirection', value: toHtmlParagraphs(incomingLetter.futureDirection || '') }
        ];
        const renderedContent = renderStudentLetterHtml(sourceContent, macros);

        if (letterId && queries.UPDATE_STUDENT_LETTERS_MUTATION) {
          const updatedLetter = await graphqlRequest(
            LMS_GRAPHQL_URL,
            'StudentLetters',
            {
              payload: {
                id: letterId,
                content: renderedContent,
                emailTemplateId,
                macros,
                sourceContent
              }
            },
            queries.UPDATE_STUDENT_LETTERS_MUTATION,
            { token: auth.token }
          );
          if (updatedLetter?.studentLetters?.update?.id !== letterId) throw authError('LMS chưa xác nhận cập nhật thư.', 'SAVE_UNVERIFIED');
          letterSaved = true;
        } else if (!letterId && queries.CREATE_STUDENT_LETTERS_MUTATION) {
          const createRes = await graphqlRequest(
            LMS_GRAPHQL_URL,
            'StudentLetters',
            {
              payload: {
                classId: sessCtx.classId,
                studentId: st.studentId,
                content: renderedContent,
                emailTemplateId,
                macros,
                sourceContent
              }
            },
            queries.CREATE_STUDENT_LETTERS_MUTATION,
            { token: auth.token }
          );
          letterId = createRes?.studentLetters?.create?.id;
          if (!letterId) throw authError('LMS chưa xác nhận tạo thư.', 'SAVE_UNVERIFIED');
          letterSaved = true;
        }

        if (letterSaved) {
          st.studentLetter = {
            ...st.studentLetter,
            ...incomingLetter,
            id: letterId,
            emailTemplateId,
            sourceContent
          };
        }
      }

      if (incomingLetter && !letterSaved) letterError = 'Thiếu dữ liệu hoặc xác nhận lưu thư MindX.';
    } catch (error) { letterError = error.message; }

    st.finalData = {
      rateGrades,
      areaContents,
      demoQuestions: scores.demoQuestions,
      demoScore: scores.demoScore,
      competencyScore: scores.competencyScore,
      totalScore: scores.totalScore,
      rank: scores.rank
    };
    await persistContext(SESSION_CTX_KEY, sessCtx);

    return {
      success: true,
      status: letterError ? 'PARTIAL' : 'VERIFIED',
      studentName: st.studentName,
      ...(letterError ? { success: false, commentSaved: true, letterError } : {}),
      letterSaved,
      savedContent: summaryHtml,
      savedAreas: byAreas,
      finalSummary: {
        demoScore: scores.demoScore,
        competencyScore: scores.competencyScore,
        totalScore: scores.totalScore,
        rank: scores.rank
      },
      message: letterError ? `Đã lưu điểm Final. Cần kiểm tra thư MindX: ${letterError}` : `Đã lưu điểm Final cho ${st.studentName} (${scores.totalScore}/5 • Rank ${scores.rank})${letterSaved ? ' + Thư từ MindX' : ''}.`
    };
  }

  async function saveSingleComment({ expected = {}, studentName, studentId, commentText, rating = 'Khá', checkpointData = null, finalData = null, studentLetter = null, retryLetterOnly = false }) {
    const sessCtx = await ensureSessionContext();
    if (!sessCtx) {
      const err = new Error('Chưa có ngữ cảnh buổi học để lưu nhận xét.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }

    const auth = await getValidAuth();

    verifyContext(sessCtx, expected, auth);
    const targetNorm = normalizeName(studentName);
    const matches = sessCtx.students.filter(s => studentId ? s.studentId === studentId :
      targetNorm && normalizeName(s.studentName) === targetNorm);
    const st = matches.length === 1 ? matches[0] : null;

    if (!st || !st.studentAttendanceId || !st.studentId) {
      const err = new Error(`Không tìm thấy thông tin học viên "${studentName}" trong buổi ${sessCtx.sessionNumber}.`);
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }

    const isCp = isCheckpointSession(sessCtx.classCode, sessCtx.sessionNumber, sessCtx.courseName);
    if (!isCp && String(st.attendanceStatus || st.attendance || '').toUpperCase() === 'UNMARKED') {
      throw authError('Học viên chưa điểm danh. Vui lòng tải lại buổi học trước khi lưu.', 'ATTENDANCE_UNMARKED');
    }
    if (!isCp && (st.attendanceStatus || st.attendance || '').toUpperCase() === 'ABSENT') {
      return {
        success: true,
        status: 'SKIPPED_ABSENT',
        studentName: st.studentName,
        message: 'Bỏ qua do học viên vắng mặt.'
      };
    }

    // Luồng buổi Final (Buổi 14): UpdateSlotComment (slotType: "Final") + StudentLetters (update / create)
    if (isFinalSession(sessCtx.classCode, sessCtx.sessionNumber)) {
      return await saveFinalCommentGraphql(sessCtx, st, { finalData, studentLetter, rating, commentText, retryLetterOnly }, auth);
    }

    // Luồng buổi Checkpoint (ROB 4, 8 và C4K 5, 9): 100% GraphQL API (FindOneStudentCheckpoint -> UpdateSlotComment)
    if (isCp) {
      return await saveCheckpointCommentGraphql(sessCtx, st, { commentText, rating, checkpointData }, auth);
    }

    // Luồng buổi thường: giữ nguyên 100% schema & logic cũ
    const areas = sessCtx.defaultCommentAreas || [];
    const contentArea = areas.find(a => a.type === 'CONTENT' || a.fieldName === 'content') || areas[0] || null;
    const htmlComment = toHtmlParagraphs(commentText);
    if (typeof st.serverComment === 'string' && stripHtmlToText(st.serverComment) === stripHtmlToText(htmlComment)) {
      return { success: true, status: 'VERIFIED', verification: 'READ_BACK', studentName: st.studentName, savedContent: commentText, message: 'Nhận xét đã khớp với LMS.' };
    }

    const byAreas = contentArea
      ? [{
          grade: 0,
          content: htmlComment,
          commentAreaId: contentArea.id,
          demoQuestions: [],
          type: contentArea.type || 'CONTENT'
        }]
      : [];

    const payload = {
      slotId: sessCtx.slotId,
      sessionNumber: sessCtx.sessionNumber,
      classSiteId: sessCtx.classSiteId,
      studentComment: {
        studentAttendanceId: st.studentAttendanceId,
        studentId: st.studentId,
        content: htmlComment,
        byAreas
      },
      classId: sessCtx.classId,
      slotType: sessCtx.slotType || 'Default',
      totalScore: null,
      rank: 'N/A',
      courseProcessId: sessCtx.courseProcessId
    };

    await updateSlotComment(payload, auth);

    st.comment = String(commentText || '');
    st.serverComment = htmlComment;
    await persistContext(SESSION_CTX_KEY, sessCtx);
    return {
      success: true,
      status: 'VERIFIED',
      studentName: st.studentName,
      message: `Đã lưu nhận xét cho ${st.studentName} qua GraphQL API.`,
      savedContent: commentText
    };
  }

  function sanitizeRelatedUrls(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter(u => u && (u.name || u.url))
      .map(u => ({ name: String(u.name || ''), url: String(u.url || '') }));
  }

  async function saveStudentWork({ expected = {}, studentName, studentId, studentWorkData = null, commentText = '' }) {
    const sessCtx = await ensureSessionContext();
    if (!sessCtx) {
      const err = new Error('Chưa có ngữ cảnh buổi học để lưu sản phẩm học viên.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }

    const auth = await getValidAuth();
    const queries = getQueries();

    verifyContext(sessCtx, expected, auth);
    const targetNorm = normalizeName(studentName);
    const matches = sessCtx.students.filter(s => studentId ? s.studentId === studentId :
      targetNorm && normalizeName(s.studentName) === targetNorm);
    const st = matches.length === 1 ? matches[0] : null;

    if (!st || !st.studentId) {
      const err = new Error(`Không tìm thấy thông tin học viên "${studentName}" trong buổi ${sessCtx.sessionNumber}.`);
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }

    if (String(st.attendanceStatus || '').toUpperCase() === 'UNMARKED') throw authError('Học viên chưa điểm danh.', 'ATTENDANCE_UNMARKED');
    if ((st.attendanceStatus || st.attendance || '').toUpperCase() === 'ABSENT') {
      return {
        success: true,
        status: 'SKIPPED_ABSENT',
        studentName: st.studentName,
        message: 'Bỏ qua sản phẩm học viên do học viên vắng mặt.'
      };
    }

    let existingList = Array.isArray(st.studentWorks) ? st.studentWorks : [];
    let existingWork = (studentWorkData && studentWorkData.id
      ? existingList.find(w => w.id === studentWorkData.id)
      : null) || existingList.find(w => Number(w.displayOrder) === 0) || existingList[0] || st.studentWork || null;

    // Nếu chưa có existingWork.id trong cache, gọi findAllStudentWorks trực tiếp cho học viên này để tránh tạo trùng hoặc ghi sai
    if ((!existingWork || !existingWork.id) && queries.FIND_ALL_STUDENT_WORKS_QUERY) {
      const swLookup = await graphqlRequest(
        LMS_GRAPHQL_URL,
        'findAllStudentWorks',
        { studentId: st.studentId, classSessionId: sessCtx.slotId, classId: sessCtx.classId },
        queries.FIND_ALL_STUDENT_WORKS_QUERY,
        { token: auth.token }
      );
      const rawFound = Array.isArray(swLookup?.findAllStudentWorks?.data) ? swLookup.findAllStudentWorks.data : [];
      const found = rawFound.filter(w => w && w.studentId === st.studentId);
      if (found.length > 0) {
        found.sort((a, b) => (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0));
        existingList = found;
        existingWork = found.find(w => Number(w.displayOrder) === 0) || found[0];
        st.studentWorks = found;
        st.studentWork = existingWork;
      }
    }

    const prevLatest = (existingWork && existingWork.latestData) || {};
    const overrideLatest = (studentWorkData && studentWorkData.latestData) || studentWorkData || {};

    const resolvedTitle = String(
      (typeof overrideLatest.title === 'string' && overrideLatest.title.trim()) ||
      (typeof prevLatest.title === 'string' && prevLatest.title.trim()) ||
      `Sản phẩm cuối khóa của ${st.studentName}`
    ).slice(0, 100);

    const isPlaceholderComment = (txt) => {
      const t = String(txt || '').trim();
      return !t || t === ',' || t === '.';
    };

    // Luôn ưu tiên commentText mới từ ô nhận xét buổi thuyết trình của giáo viên
    const resolvedComment = String(
      (typeof commentText === 'string' && !isPlaceholderComment(commentText) ? commentText.trim() : '') ||
      (typeof overrideLatest.comment === 'string' && !isPlaceholderComment(overrideLatest.comment) ? overrideLatest.comment.trim() : '') ||
      (typeof prevLatest.comment === 'string' && !isPlaceholderComment(prevLatest.comment) ? prevLatest.comment.trim() : '') ||
      '.'
    );

    const resolvedThumbnail = String(
      (typeof overrideLatest.thumbnail === 'string' && overrideLatest.thumbnail.trim()) ||
      (typeof prevLatest.thumbnail === 'string' && prevLatest.thumbnail.trim()) ||
      DEFAULT_STUDENT_WORK_THUMBNAIL
    );

    const latestData = {
      title: resolvedTitle,
      thumbnail: resolvedThumbnail,
      videoUrls: Array.isArray(overrideLatest.videoUrls)
        ? [...overrideLatest.videoUrls]
        : (Array.isArray(prevLatest.videoUrls) ? [...prevLatest.videoUrls] : []),
      imageUrl: Array.isArray(overrideLatest.imageUrl)
        ? [...overrideLatest.imageUrl]
        : (Array.isArray(prevLatest.imageUrl) ? [...prevLatest.imageUrl] : []),
      attachmentUrls: Array.isArray(overrideLatest.attachmentUrls)
        ? [...overrideLatest.attachmentUrls]
        : (Array.isArray(prevLatest.attachmentUrls) ? [...prevLatest.attachmentUrls] : []),
      comment: resolvedComment,
      rejectReason: prevLatest.rejectReason ?? (existingWork && existingWork.id ? null : ''),
      relatedUrls: Array.isArray(overrideLatest.relatedUrls)
        ? sanitizeRelatedUrls(overrideLatest.relatedUrls)
        : sanitizeRelatedUrls(prevLatest.relatedUrls)
    };

    let savedWork = null;
    let action = 'updated';

    if (existingWork && existingWork.id) {
      const updatePayload = {
        id: existingWork.id,
        payload: {
          classId: sessCtx.classId,
          classSessionId: sessCtx.slotId,
          studentId: st.studentId,
          displayOrder: Number.isFinite(Number(existingWork.displayOrder)) ? Number(existingWork.displayOrder) : 0,
          latestData
        }
      };
      const res = await graphqlRequest(
        LMS_GRAPHQL_URL,
        'UpdateStudentWork',
        { payload: updatePayload },
        queries.UPDATE_STUDENT_WORK_MUTATION,
        { token: auth.token }
      );
      savedWork = res?.studentWorks?.update;
      if (!savedWork?.id || savedWork.id !== existingWork.id) throw authError('LMS chưa xác nhận cập nhật sản phẩm.', 'SAVE_UNVERIFIED');
    } else {
      action = 'created';
      const createPayload = {
        classId: sessCtx.classId,
        classSessionId: sessCtx.slotId,
        studentId: st.studentId,
        displayOrder: 0,
        latestData,
        classSessionNumber: Number(sessCtx.sessionNumber) || 14
      };
      const res = await graphqlRequest(
        LMS_GRAPHQL_URL,
        'CreateStudentWork',
        { payload: createPayload },
        queries.CREATE_STUDENT_WORK_MUTATION,
        { token: auth.token }
      );
      savedWork = res?.studentWorks?.create;
      if (!savedWork?.id) throw authError('LMS chưa xác nhận tạo sản phẩm.', 'SAVE_UNVERIFIED');
    }

    if (savedWork && ((savedWork.studentId && savedWork.studentId !== st.studentId) || (savedWork.classId && savedWork.classId !== sessCtx.classId) || (savedWork.classSessionId && savedWork.classSessionId !== sessCtx.slotId))) throw authError('LMS xác nhận sai sản phẩm.', 'SAVE_UNVERIFIED');
    if (savedWork) {
      const nextList = Array.isArray(st.studentWorks) ? [...st.studentWorks] : [];
      const idx = savedWork.id ? nextList.findIndex(w => w.id === savedWork.id) : -1;
      if (idx >= 0) nextList[idx] = savedWork;
      else nextList.unshift(savedWork);
      st.studentWorks = nextList;
      st.studentWork = nextList[0] || savedWork;
      await persistContext(SESSION_CTX_KEY, sessCtx);
    }

    return {
      success: true,
      status: 'VERIFIED',
      action,
      studentName: st.studentName,
      work: savedWork,
      message: `Đã ${action === 'created' ? 'tạo mới' : 'cập nhật'} sản phẩm học viên cho ${st.studentName}.`
    };
  }

  function beginBatchPersist() {
    sessionPersistDeferred = true;
  }

  async function flushSessionContext() {
    sessionPersistDeferred = false;
    if (!sessionPersistDirty || !activeSessionContext) {
      sessionPersistDirty = false;
      return;
    }
    sessionPersistDirty = false;
    await persistContext(SESSION_CTX_KEY, activeSessionContext);
  }

  function resetContexts() {
    classEpoch++;
    sessionEpoch++;
    activeClassContext = null;
    activeSessionContext = null;
    sessionPersistDeferred = false;
    sessionPersistDirty = false;
  }

  const client = {
    parseJwtPayload,
    saveJwtToken,
    captureFirebaseSession,
    resumeAuthCapture,
    disconnectAuth,
    saveTeacherId,
    getStoredAuth,
    getValidAuth,
    checkSession,
    analyzeClassTeacherRole,
    analyzeClassScheduleAndDeadline,
    isCurrentClass,
    collectPendingRows,

    sortAndNormalizeSlots,
    resolveClassFinishTimeMs,
    hydrateClassesRoles,
    scanClasses,
    readClassBatch,
    selectClassAndScanSessions,
    getCachedSessionsFromContext,
    selectSessionAndReadData,
    getCachedSummaryFromContext,
    getCachedStudentsFromContext,
    saveSummary,
    saveSingleComment,
    saveStudentWork,
    getActiveSessionMeta,
    refreshAttendanceForWrite,
    verifySavedComments,
    beginBatchPersist,
    flushSessionContext,
    resetContexts,
    isCheckpointSession,
    isStudentWorkSession,
    isFinalSession,
    extractFinalSessionBundle,
    distributeDemoScore,
    resolveFinalGradingConfig,
    computeFinalScores,
    buildFinalSummaryHtml,
    renderStudentLetterHtml,
    isCompetencyRateArea,
    isGeneralCommentRateArea,
    findOneStudentCheckpoint,
    findCheckpointSessionConfig,
    extractCheckpointSessionBundle,
    resolveCheckpointGradingConfig,
    extractRateSampleContent,
    mapCheckpointQuestionsPreservingIds,
    computeCheckpointScores,
    buildDefaultCheckpointQuestions,
    buildCheckpointSummaryHtml
  };

  globalThis.lmsApiClient = client;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = client;
  }
})();
