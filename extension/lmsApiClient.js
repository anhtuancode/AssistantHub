/**
 * MindX LMS Direct GraphQL API Client (Zero-Tab)
 * Chạy ngầm 100% trong background.js, tốc độ < 0.5s, tự động fallback về DOM nếu lỗi schema.
 */
(() => {
  const LMS_GRAPHQL_URL = 'https://lms-api.mindx.edu.vn/';
  const BASE_GRAPHQL_URL = 'https://base-api.mindx.edu.vn/';
  const JWT_SESSION_KEY = 'mindx_lms_jwt_session';
  const CLASS_CTX_KEY = 'mindx_lms_active_class_ctx';
  const SESSION_CTX_KEY = 'mindx_lms_active_session_ctx';

  let activeClassContext = null;
  let activeSessionContext = null;

  async function persistContext(key, value) {
    const area = getSessionStorageArea();
    if (!area) return;
    await area.set({ [key]: value }).catch(() => {});
  }

  async function loadContext(key) {
    const area = getSessionStorageArea();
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
    activeClassContext = await loadContext(CLASS_CTX_KEY);
    return activeClassContext;
  }

  async function ensureSessionContext() {
    if (activeSessionContext) return activeSessionContext;
    activeSessionContext = await loadContext(SESSION_CTX_KEY);
    return activeSessionContext;
  }

  function getQueries() {
    return globalThis.LMS_GRAPHQL_QUERIES || {};
  }

  function decodeBase64Url(str) {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/').padEnd(str.length + ((4 - (str.length % 4)) % 4), '=');
    if (typeof atob === 'function') {
      const bin = atob(padded);
      const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
      return new TextDecoder('utf-8').decode(bytes);
    }
    return Buffer.from(padded, 'base64').toString('utf8');
  }

  function parseJwtPayload(token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length < 2) return null;
    try {
      return JSON.parse(decodeBase64Url(parts[1]));
    } catch (_) {
      return null;
    }
  }

  function getSessionStorageArea() {
    if (typeof chrome !== 'undefined' && chrome.storage) {
      return chrome.storage.local || chrome.storage.session || null;
    }
    return null;
  }

  async function getStoredAuth() {
    const area = getSessionStorageArea();
    if (!area) return null;
    try {
      const res = await area.get(JWT_SESSION_KEY);
      return res ? res[JWT_SESSION_KEY] || null : null;
    } catch (_) {
      return null;
    }
  }

  async function saveJwtToken(token, extra = {}) {
    if (!token) return null;
    const area = getSessionStorageArea();
    const payload = parseJwtPayload(token) || {};
    const existing = await getStoredAuth();
    const record = {
      token,
      expMs: payload.exp ? payload.exp * 1000 : null,
      userId: payload.id || (existing && existing.userId) || null,
      email: payload.email || (existing && existing.email) || null,
      teacherId: extra.teacherId || (existing && existing.teacherId) || null,
      savedAt: Date.now()
    };
    if (area) {
      await area.set({ [JWT_SESSION_KEY]: record }).catch(() => {});
    }
    return record;
  }

  async function saveTeacherId(teacherId) {
    if (!teacherId) return;
    const area = getSessionStorageArea();
    const existing = await getStoredAuth();
    if (!existing || !area) return;
    existing.teacherId = teacherId;
    await area.set({ [JWT_SESSION_KEY]: existing }).catch(() => {});
  }

  async function refreshTokenFromBaseApi() {
    const queries = getQueries();
    if (!queries.GET_CUSTOM_TOKEN_MUTATION) return null;
    try {
      const res = await fetch(BASE_GRAPHQL_URL, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operationName: 'GetCustomToken',
          variables: {},
          query: queries.GET_CUSTOM_TOKEN_MUTATION
        })
      });
      if (!res.ok) return null;
      const json = await res.json();
      const customToken = json?.data?.users?.getCustomToken?.customToken || null;
      return customToken ? { customToken } : null;
    } catch (_) {
      return null;
    }
  }

  async function extractJwtFromLmsTab() {
    if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.scripting) return null;
    try {
      const tabs = await chrome.tabs.query({ url: ['https://lms.mindx.edu.vn/*'] });
      if (!tabs || tabs.length === 0) return null;
      const tab = tabs[0];
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          return new Promise((resolve) => {
            try {
              const req = indexedDB.open('firebaseLocalStorageDb');
              req.onerror = () => resolve(null);
              req.onsuccess = () => {
                try {
                  const db = req.result;
                  if (!db.objectStoreNames.contains('firebaseLocalStorage')) {
                    resolve(null);
                    return;
                  }
                  const tx = db.transaction('firebaseLocalStorage', 'readonly');
                  const store = tx.objectStore('firebaseLocalStorage');
                  const getAll = store.getAll();
                  getAll.onerror = () => resolve(null);
                  getAll.onsuccess = () => {
                    const items = Array.isArray(getAll.result) ? getAll.result : [];
                    for (const item of items) {
                      const val = item && item.value;
                      const token = val && val.stsTokenManager && val.stsTokenManager.accessToken;
                      const exp = val && val.stsTokenManager && val.stsTokenManager.expirationTime;
                      if (token) {
                        resolve({ token, expMs: exp || null });
                        return;
                      }
                    }
                    resolve(null);
                  };
                } catch (_) {
                  resolve(null);
                }
              };
            } catch (_) {
              resolve(null);
            }
          });
        }
      });
      const data = results && results[0] && results[0].result;
      if (data && data.token) {
        return await saveJwtToken(data.token);
      }
    } catch (_) {}
    return null;
  }

  const JWT_REFRESH_BUFFER_MS = 120000; // 2 phút trước khi hết hạn

  function isTokenFresh(authRecord, bufferMs = JWT_REFRESH_BUFFER_MS) {
    if (!authRecord || !authRecord.token) return false;
    if (!authRecord.expMs) return true;
    return Date.now() <= authRecord.expMs - bufferMs;
  }

  async function silentReloadLmsTabForToken(timeoutMs = 5000) {
    if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.tabs.query) return null;
    try {
      const tabs = await chrome.tabs.query({ url: ['https://lms.mindx.edu.vn/*'] });
      if (!tabs || tabs.length === 0) return null;
      const tab = tabs[0];
      if (!tab || !tab.id) return null;

      // Silent reload tab LMS ở chế độ nền (không cướp focus của người dùng)
      if (typeof chrome.tabs.reload === 'function') {
        await chrome.tabs.reload(tab.id).catch(() => {});
      }

      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        await new Promise(r => setTimeout(r, 350));
        const currentTab = await chrome.tabs.get(tab.id).catch(() => null);
        if (currentTab && currentTab.url && (currentTab.url.includes('base.mindx.edu.vn/login') || currentTab.url.includes('/login'))) {
          return null;
        }
        const stored = await getStoredAuth();
        if (isTokenFresh(stored)) {
          return stored;
        }
        const fromIdb = await extractJwtFromLmsTab();
        if (isTokenFresh(fromIdb)) {
          return fromIdb;
        }
      }
    } catch (_) {}
    return null;
  }

  async function getValidAuth({ forceRefresh = false } = {}) {
    if (!forceRefresh) {
      const stored = await getStoredAuth();
      if (isTokenFresh(stored)) {
        return stored;
      }
    }

    // 1. Thử đọc lại accessToken mới từ IndexedDB của tab lms.mindx.edu.vn đang mở
    const fromTab = await extractJwtFromLmsTab();
    if (isTokenFresh(fromTab)) {
      return fromTab;
    }

    // 2. Thử silent reload tab LMS ở chế độ nền và đợi tối đa 5s cho webRequest / IndexedDB bắt lại JWT mới
    const reloadedAuth = await silentReloadLmsTabForToken(5000);
    if (isTokenFresh(reloadedAuth)) {
      return reloadedAuth;
    }

    // 3. Thử gọi base-api GetCustomToken làm fallback cuối
    await refreshTokenFromBaseApi();
    const afterBase = await getStoredAuth();
    if (isTokenFresh(afterBase)) {
      return afterBase;
    }

    const err = new Error('Phiên đăng nhập MindX LMS đã hết hạn hoặc chưa mở LMS. Vui lòng mở lms.mindx.edu.vn đăng nhập 1 lần.');
    err.errorCode = 'TOKEN_EXPIRED';
    err.code = 'TOKEN_EXPIRED';
    throw err;
  }

  async function graphqlRequest(endpoint, operationName, variables, query, { token, _retriedAuth = false } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) {
      headers.Authorization = token;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ operationName, variables, query })
    });

    if (res.status === 401 || res.status === 403) {
      if (!_retriedAuth && endpoint === LMS_GRAPHQL_URL) {
        const refreshed = await getValidAuth({ forceRefresh: true });
        return await graphqlRequest(endpoint, operationName, variables, query, {
          token: refreshed.token,
          _retriedAuth: true
        });
      }
      const err = new Error('Phiên đăng nhập MindX LMS đã hết hạn.');
      err.errorCode = 'TOKEN_EXPIRED';
      err.code = 'TOKEN_EXPIRED';
      throw err;
    }

    const json = await res.json().catch(() => null);
    if (!res.ok || !json) {
      const err = new Error(`GraphQL HTTP ${res.status}`);
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }

    if (Array.isArray(json.errors) && json.errors.length > 0) {
      const msg = json.errors.map(e => e.message).filter(Boolean).join('; ') || 'GraphQL error';
      const isAuthErr = /unauthenticated|unauthorized|jwt|token expired|invalid token/i.test(msg);
      if (isAuthErr && !_retriedAuth && endpoint === LMS_GRAPHQL_URL) {
        const refreshed = await getValidAuth({ forceRefresh: true });
        return await graphqlRequest(endpoint, operationName, variables, query, {
          token: refreshed.token,
          _retriedAuth: true
        });
      }
      const err = new Error(msg);
      if (isAuthErr) {
        err.errorCode = 'TOKEN_EXPIRED';
        err.code = 'TOKEN_EXPIRED';
      } else {
        err.errorCode = 'GRAPHQL_ERROR';
      }
      throw err;
    }

    return json.data;
  }

  async function resolveTeacherId(auth) {
    if (auth.teacherId) return auth.teacherId;
    if (!auth.userId) return null;
    const queries = getQueries();
    if (!queries.FIND_INFO_IN_ROLE_BY_ID_MUTATION) return null;
    try {
      const data = await graphqlRequest(
        LMS_GRAPHQL_URL,
        'FindInfoInRoleById',
        { payload: { id: auth.userId } },
        queries.FIND_INFO_IN_ROLE_BY_ID_MUTATION,
        { token: auth.token }
      );
      const info = data?.users?.findInfoInRoleById?.info;
      const teacherId = (info && (info.id || info._id)) || null;
      if (teacherId) await saveTeacherId(teacherId);
      return teacherId;
    } catch (_) {
      return null;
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

  function mapAttendanceStatus(rawStatus = '') {
    const s = String(rawStatus || '').trim().toUpperCase();
    if (s === 'ABSENT' || s === 'VẮNG' || s === 'OFF') return 'ABSENT';
    if (s === 'ATTENDED' || s === 'PRESENT' || s === 'CÓ MẶT' || s === 'LATE' || s === 'EXCUSED') return 'ATTENDED';
    return 'UNMARKED';
  }

  function isCheckpointSession(classCode = '', sessionNumber = null) {
    const upper = String(classCode || '').toUpperCase();
    const sNum = Number(sessionNumber);
    if (!Number.isFinite(sNum)) return false;
    if (upper.includes('ROB')) return sNum === 4 || sNum === 8;
    const isC4K = upper.includes('C4K') || /(?:^|[-_])(SB|SA|SI|GB|GA|GI|PTB|PTA|PTI|JSB|JSA|JSI|CSB|CSA|CSI)(?:\d|[-_]|$)/.test(upper);
    if (isC4K) return sNum === 5 || sNum === 9;
    return false;
  }

  function isParentSurveyArea(area = {}) {
    const label = `${area.name || ''} ${area.fieldName || ''}`.normalize('NFC').toLowerCase();
    if (/phụ huynh|parent|khảo sát|survey/.test(label)) return true;
    if (area.type === 'RATE' && Array.isArray(area.rates) && area.rates.length > 0) {
      const hasScale1to5 = area.rates.some(r => {
        const v = Number(r?.value);
        return Number.isFinite(v) && v >= 1 && v <= 5;
      });
      if (!hasScale1to5) return true;
    }
    return false;
  }

  function getDefaultGradeFromRating(rating = '') {
    const map = {
      'Giỏi': 5,
      'Khá': 4,
      'Trung bình khá': 3,
      'Trung bình': 3,
      'Yếu': 2
    };
    return map[String(rating || '').trim()] || 4;
  }

  function resolveRateGrade(area = {}, cpInput = {}, rating = '') {
    const rateGrades = (cpInput && cpInput.rateGrades && typeof cpInput.rateGrades === 'object')
      ? cpInput.rateGrades
      : {};
    const candidates = [
      area.id !== undefined ? rateGrades[area.id] : undefined,
      area.commentAreaId !== undefined ? rateGrades[area.commentAreaId] : undefined,
      area.fieldName !== undefined ? rateGrades[area.fieldName] : undefined,
      rateGrades._default
    ];
    for (const raw of candidates) {
      const g = Number(raw);
      if (Number.isFinite(g) && g >= 1 && g <= 5) {
        return Math.round(g);
      }
    }
    return getDefaultGradeFromRating(rating || cpInput?.rating);
  }

  function getActiveCheckpointAreas(defaultCommentAreas = [], sessionNumber = null, slotIndex = null, slotId = null) {
    const sNum = Number(sessionNumber);
    const allActive = (Array.isArray(defaultCommentAreas) ? defaultCommentAreas : [])
      .filter(a => a && a.isActive !== false);

    const hasZeroBasedSlot = allActive.some(a =>
      Array.isArray(a.slots) && a.slots.some(s => s !== null && s !== '' && Number(s) === 0)
    );
    const zeroIdx = (typeof slotIndex === 'number' && !Number.isNaN(slotIndex)) ? slotIndex : (sNum - 1);

    const matchByTarget = (targetNum) => allActive
      .filter(a => {
        if (!Array.isArray(a.slots) || a.slots.length === 0) {
          return a.type === 'CONTENT' || a.isRequired === true;
        }
        if (slotId && a.slots.includes(slotId)) return true;
        return a.slots.some(s => s !== null && s !== '' && Number(s) === targetNum);
      })
      .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));

    const primaryTarget = hasZeroBasedSlot ? zeroIdx : sNum;
    let matched = matchByTarget(primaryTarget);

    // Fallback: nếu không tìm thấy bất kỳ tiêu chí RATE/CHECKPOINT nào theo primaryTarget, thử chỉ số còn lại (0-based <-> 1-based)
    const hasCpOrRate = matched.some(a => a.type === 'RATE' || a.type === 'CHECKPOINT');
    if (!hasCpOrRate) {
      const altTarget = hasZeroBasedSlot ? sNum : zeroIdx;
      const altMatched = matchByTarget(altTarget);
      if (altMatched.some(a => a.type === 'RATE' || a.type === 'CHECKPOINT')) {
        matched = altMatched;
      }
    }
    return matched;
  }

  function buildDefaultCheckpointQuestions(existingQuestions = [], correctCount = null, area = null) {
    const templateQuestions = Array.isArray(area?.checkpointQuestions) && area.checkpointQuestions.length > 0
      ? area.checkpointQuestions
      : null;
    const count = templateQuestions ? templateQuestions.length : 10;
    const targetCorrect = typeof correctCount === 'number' && !Number.isNaN(correctCount)
      ? Math.max(0, Math.min(count, Math.round(correctCount)))
      : null;

    return Array.from({ length: count }, (_, idx) => {
      const existing = Array.isArray(existingQuestions) ? existingQuestions[idx] : null;
      const tpl = templateQuestions ? templateQuestions[idx] : null;
      const score = Number(existing?.score ?? tpl?.score ?? 0.5) || 0.5;
      const title = String(existing?.title || tpl?.title || `${idx + 1}. `).trimEnd() + (existing?.title || tpl?.title ? '' : ' ');
      const result = targetCorrect !== null
        ? idx < targetCorrect
        : Boolean(existing?.result);
      const item = {
        title: title.startsWith(`${idx + 1}.`) ? title : `${idx + 1}. ${title}`,
        result,
        score
      };
      if (existing?.id) item.id = existing.id;
      else if (tpl?.id) item.id = tpl.id;
      return item;
    });
  }

  function round1(num) {
    return Math.round((Number(num) || 0) * 10) / 10;
  }

  function computeCheckpointRank(totalScore) {
    const s = Number(totalScore) || 0;
    if (s >= 4.5) return 'S';
    if (s >= 4.2) return 'A';
    if (s >= 3.5) return 'B';
    if (s >= 2.5) return 'C';
    return 'D';
  }

  function computeCheckpointScores(checkpointData = {}, activeAreas = [], weights = null, rating = '') {
    const rateGrades = (checkpointData && checkpointData.rateGrades && typeof checkpointData.rateGrades === 'object')
      ? checkpointData.rateGrades
      : {};
    const rateAreas = (Array.isArray(activeAreas) ? activeAreas : [])
      .filter(a => a && a.type === 'RATE' && !isParentSurveyArea(a));

    let rateSum = 0;
    let rateCount = 0;
    if (rateAreas.length > 0) {
      for (const area of rateAreas) {
        const g = resolveRateGrade(area, checkpointData, rating);
        if (g > 0) {
          rateSum += g;
          rateCount++;
        }
      }
    } else {
      for (const val of Object.values(rateGrades)) {
        const g = Number(val);
        if (g > 0) {
          rateSum += g;
          rateCount++;
        }
      }
    }

    const competencyScore = rateCount > 0
      ? round1(rateSum / rateCount)
      : round1(checkpointData.competencyScore || getDefaultGradeFromRating(rating || checkpointData.rating));
    const practiceScore = Math.max(0, Math.min(5, round1(checkpointData.practiceScore ?? 0)));

    const questions = Array.isArray(checkpointData.checkpointQuestions) ? checkpointData.checkpointQuestions : [];
    const computedQuiz = questions.length > 0
      ? round1(questions.reduce((acc, q) => acc + (q && q.result ? (Number(q.score) || 0.5) : 0), 0))
      : round1(checkpointData.checkpointScore ?? 0);
    const checkpointScore = checkpointData.checkpointScore !== undefined && checkpointData.checkpointScore !== null && questions.length === 0
      ? Math.max(0, Math.min(5, round1(checkpointData.checkpointScore)))
      : Math.max(0, Math.min(5, computedQuiz));

    const wComp = Number(weights?.competency ?? 0.4);
    const wPrac = Number(weights?.practice ?? 0.4);
    const wQuiz = Number(weights?.checkpoint ?? 0.2);
    const totalScore = round1(competencyScore * wComp + practiceScore * wPrac + checkpointScore * wQuiz);
    const rank = computeCheckpointRank(totalScore);

    return { competencyScore, practiceScore, checkpointScore, totalScore, rank };
  }

  function escapeHtmlText(str = '') {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function buildCheckpointSummaryHtml({
    commentText = '',
    checkpointScore = 0,
    practiceScore = 0,
    competencyScore = 0,
    checkpointQuestions = [],
    rateEntries = []
  } = {}) {
    const qLines = (Array.isArray(checkpointQuestions) ? checkpointQuestions : []).map((q, idx) => {
      const label = escapeHtmlText(q?.title || `${idx + 1}.`);
      const pts = q && q.result ? (Number(q.score) || 0.5) : 0;
      return `<li>${label} ${pts} điểm</li>`;
    }).join('');

    const rateLines = (Array.isArray(rateEntries) ? rateEntries : []).map((entry) => {
      const areaTitle = escapeHtmlText(entry.name || 'Tiêu chí');
      const sampleText = escapeHtmlText(stripHtmlToText(entry.content || '') || `Mức ${entry.grade}/5`);
      return `<li><strong>${areaTitle} (${entry.grade}/5):</strong> ${sampleText}</li>`;
    }).join('');

    const commentHtml = toHtmlParagraphs(commentText);

    return [
      '<div style="list-style-type:circle">',
      `<p><strong>Điểm lý thuyết:</strong> ${checkpointScore}/5</p>`,
      qLines ? `<ul>${qLines}</ul>` : '',
      `<p><strong>Điểm thực hành:</strong> ${practiceScore}/5</p>`,
      `<p><strong>Điểm năng lực:</strong> ${competencyScore}/5</p>`,
      rateLines ? `<ul>${rateLines}</ul>` : '',
      commentHtml ? `<p><strong>Đánh giá chung:</strong></p>${commentHtml}` : '',
      '</div>'
    ].filter(Boolean).join('');
  }

  async function scanClasses({ status = 'running', search = '' } = {}) {
    const auth = await getValidAuth();
    const queries = getQueries();
    const teacherId = await resolveTeacherId(auth);

    const variables = {
      pageIndex: 0,
      itemsPerPage: 50,
      orderBy: 'createdAt_desc'
    };
    if (teacherId) variables.teacherId = teacherId;
    if (search) variables.search = search;

    const data = await graphqlRequest(
      LMS_GRAPHQL_URL,
      'GetClasses',
      variables,
      queries.GET_CLASSES_QUERY,
      { token: auth.token }
    );

    const list = Array.isArray(data?.classes?.data) ? data.classes.data : [];
    const mapped = list.map((cls) => {
      const cleanCode = String(cls.name || '').trim();
      const courseName = cls.course?.name || '';
      const teacherName = cls.teachers?.[0]?.teacher?.fullName || cls.teachers?.[0]?.teacher?.username || '';
      const statusText = String(cls.status || '').trim();

      return {
        id: cls.id,
        classId: cls.id,
        code: cleanCode,
        classCode: cleanCode,
        courseName,
        teacherName,
        title: courseName ? `${cleanCode} — ${courseName}` : cleanCode,
        className: courseName ? `${cleanCode} — ${courseName}` : cleanCode,
        scheduleText: `Mã: ${cleanCode}`,
        statusText,
        numberOfSessions: cls.numberOfSessions || (Array.isArray(cls.slots) ? cls.slots.length : 14)
      };
    });

    const filtered = mapped.filter((c) => {
      if (!status || status === 'all') return true;
      const s = (c.statusText || '').toLowerCase();
      if (status === 'running') {
        return s === 'running' || s === 'đang diễn ra';
      }
      return true;
    });

    return { success: true, classes: filtered };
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

  async function selectClassAndScanSessions(classId) {
    if (!classId) throw new Error('Class ID không được để trống.');
    const auth = await getValidAuth();
    const queries = getQueries();

    const data = await graphqlRequest(
      LMS_GRAPHQL_URL,
      'GetClassById',
      { id: classId },
      queries.GET_CLASS_BY_ID_QUERY,
      { token: auth.token }
    );

    const cls = data?.classesById;
    if (!cls) {
      const err = new Error(`Không tìm thấy lớp học ${classId}`);
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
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
    const normalizedSlots = sortAndNormalizeSlots(Array.isArray(cls.slots) ? cls.slots : []);

    activeClassContext = {
      classId: cls.id,
      classCode: cls.name || classId,
      className: cls.name || classId,
      classSiteId,
      courseProcessId,
      defaultCommentAreas,
      slots: normalizedSlots.map(item => item.slot),
      normalizedSlots,
      students: Array.isArray(cls.students) ? cls.students : []
    };

    const now = Date.now();
    const sessions = normalizedSlots.map(({ slot, sessionNumber }) => {
      const dateStr = formatDateShort(slot.date);
      const hasAttendance = Array.isArray(slot.studentAttendance) && slot.studentAttendance.length > 0;
      const slotTime = slot.date ? new Date(slot.date).getTime() : 0;
      const isAvailable = Boolean(hasAttendance || slot.summary || (slotTime > 0 && slotTime <= now));
      const commentedCount = hasAttendance
        ? slot.studentAttendance.filter(a => a.comment && a.comment.trim()).length
        : 0;
      const isCompleted = hasAttendance && commentedCount > 0 && commentedCount === slot.studentAttendance.length;

      return {
        sessionNumber,
        slotId: slot._id,
        sessionId: slot._id,
        slotType: 'Default',
        title: `Buổi ${sessionNumber}${dateStr ? ` (${dateStr})` : ''}`,
        subtext: dateStr ? `Buổi ${sessionNumber} | Ngày ${dateStr}` : `Buổi ${sessionNumber} | Sẵn sàng điểm danh & nhận xét`,
        isAvailable,
        isCompleted,
        summary: stripHtmlToText(slot.summary || '')
      };
    });

    activeClassContext.mappedSessions = sessions;
    await persistContext(CLASS_CTX_KEY, activeClassContext);

    return {
      success: true,
      context: {
        classId: cls.id,
        classCode: cls.name || classId,
        className: cls.name || classId,
        classSiteId,
        courseProcessId
      },
      sessions
    };
  }

  async function getCachedSessionsFromContext() {
    const clsCtx = await ensureClassContext();
    if (!clsCtx || !Array.isArray(clsCtx.mappedSessions)) {
      const err = new Error('Chưa có dữ liệu lớp học trong bộ nhớ.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }
    return { success: true, sessions: clsCtx.mappedSessions };
  }

  async function selectSessionAndReadData(sessionNumber) {
    const clsCtx = await ensureClassContext();
    if (!clsCtx) {
      const err = new Error('Chưa chọn lớp học.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }
    const auth = await getValidAuth();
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
    const makeupComments = await graphqlRequest(
      LMS_GRAPHQL_URL,
      'FindAllWithClass',
      { payload: { sessionId: slot._id, classId: clsCtx.classId } },
      queries.FIND_ALL_WITH_CLASS_QUERY,
      { token: auth.token }
    ).catch(() => ({ findAllWithClass: [] }));

    const makeupByStudentId = new Map();
    if (Array.isArray(makeupComments?.findAllWithClass)) {
      for (const mk of makeupComments.findAllWithClass) {
        if (mk.studentId) makeupByStudentId.set(mk.studentId, mk);
      }
    }

    const isCheckpoint = isCheckpointSession(clsCtx.classCode, targetNum);
    const slotIndex = typeof slot.index === 'number' ? slot.index : (slot.index !== undefined && slot.index !== null && slot.index !== '' ? Number(slot.index) : null);
    const activeCheckpointAreas = isCheckpoint
      ? getActiveCheckpointAreas(clsCtx.defaultCommentAreas || [], targetNum, slotIndex, slot._id)
      : [];

    const rawAttendances = Array.isArray(slot.studentAttendance) ? slot.studentAttendance : [];
    const students = rawAttendances.map((att, idx) => {
      const stId = att.student?.id || `st-${idx}`;
      const stName = att.student?.fullName || `Học viên ${idx + 1}`;
      const attStatus = mapAttendanceStatus(att.status);
      const mk = makeupByStudentId.get(stId);
      const rawComment = att.comment || (mk && mk.content) || '';

      let studentCommentText = stripHtmlToText(rawComment);
      let checkpointData = null;

      if (isCheckpoint) {
        const savedByAreas = Array.isArray(att.commentByAreas) && att.commentByAreas.length > 0
          ? att.commentByAreas
          : (Array.isArray(mk?.commentByAreas) ? mk.commentByAreas : []);
        const contentAreaSaved = savedByAreas.find(a => a && a.type === 'CONTENT');
        if (contentAreaSaved && contentAreaSaved.content) {
          studentCommentText = stripHtmlToText(contentAreaSaved.content);
        }

        const rateGrades = {};
        savedByAreas
          .filter(a => a && a.type === 'RATE' && a.commentAreaId)
          .forEach((a) => {
            if (Number(a.grade) > 0) rateGrades[a.commentAreaId] = Number(a.grade);
          });

        const cpAreaSaved = savedByAreas.find(a => a && a.type === 'CHECKPOINT');
        const cpObj = cpAreaSaved?.checkpoint || null;
        if (cpObj || Object.keys(rateGrades).length > 0) {
          const questions = buildDefaultCheckpointQuestions(cpObj?.checkpointQuestions || []);
          const scores = computeCheckpointScores({
            rateGrades,
            practiceScore: cpObj?.practiceScore ?? 0,
            checkpointScore: cpObj?.checkpointScore ?? 0,
            checkpointQuestions: questions
          }, activeCheckpointAreas);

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

      const baseStudent = {
        id: stId,
        studentId: stId,
        studentAttendanceId: att._id,
        name: stName,
        studentName: stName,
        attendanceStatus: attStatus,
        attendance: attStatus === 'ABSENT' ? 'ABSENT' : 'PRESENT',
        attendanceLabel: attStatus === 'ABSENT' ? 'Vắng' : (attStatus === 'ATTENDED' ? 'Có mặt' : 'Chưa điểm danh'),
        comment: studentCommentText,
        commentStatus: att.commentStatus?.status || (rawComment ? 'COMMENTED' : 'PENDING'),
        sendCommentStatus: att.sendCommentStatus || 'PENDING',
        canComment: attStatus !== 'ABSENT'
      };

      if (isCheckpoint && checkpointData) {
        baseStudent.checkpointData = checkpointData;
      }

      return baseStudent;
    });

    const summary = stripHtmlToText(slot.summary || '');

    activeSessionContext = {
      classId: clsCtx.classId,
      classCode: clsCtx.classCode,
      classSiteId: clsCtx.classSiteId,
      courseProcessId: clsCtx.courseProcessId,
      defaultCommentAreas: clsCtx.defaultCommentAreas || [],
      isCheckpoint,
      activeCheckpointAreas,
      slotId: slot._id,
      slotIndex,
      slotType: 'Default',
      sessionNumber: targetNum,
      summary,
      students
    };
    await persistContext(SESSION_CTX_KEY, activeSessionContext);

    return {
      success: true,
      sessionNumber: targetNum,
      summary,
      students,
      ...(isCheckpoint ? { isCheckpoint: true, defaultCommentAreas: activeCheckpointAreas } : {})
    };
  }

  async function getCachedSummaryFromContext() {
    const sessCtx = await ensureSessionContext();
    if (!sessCtx) {
      const err = new Error('Chưa chọn buổi học.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }
    return { success: true, summary: sessCtx.summary || '' };
  }

  async function getCachedStudentsFromContext() {
    const sessCtx = await ensureSessionContext();
    if (!sessCtx) {
      const err = new Error('Chưa chọn buổi học.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }
    return {
      success: true,
      students: sessCtx.students || [],
      ...(sessCtx.isCheckpoint ? { isCheckpoint: true, defaultCommentAreas: sessCtx.activeCheckpointAreas || [] } : {})
    };
  }

  async function saveSummary({ content }) {
    const sessCtx = await ensureSessionContext();
    if (!sessCtx) {
      const err = new Error('Chưa có ngữ cảnh buổi học để lưu Summary.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }
    const auth = await getValidAuth();
    const queries = getQueries();

    const htmlSummary = toHtmlParagraphs(content);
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

    await graphqlRequest(
      LMS_GRAPHQL_URL,
      'UpdateSlotComment',
      { payload },
      queries.UPDATE_SLOT_COMMENT_MUTATION,
      { token: auth.token }
    );

    sessCtx.summary = String(content || '');
    await persistContext(SESSION_CTX_KEY, sessCtx);
    return { success: true, message: 'Đã lưu Summary lên MindX LMS qua GraphQL API.' };
  }

  async function getActiveSessionMeta() {
    const sessCtx = await ensureSessionContext();
    if (!sessCtx) return null;
    return {
      classId: sessCtx.classId,
      classCode: sessCtx.classCode,
      sessionNumber: sessCtx.sessionNumber,
      isCheckpoint: isCheckpointSession(sessCtx.classCode, sessCtx.sessionNumber)
    };
  }

  async function saveSingleComment({ studentName, studentId, commentText }) {
    const sessCtx = await ensureSessionContext();
    if (!sessCtx) {
      const err = new Error('Chưa có ngữ cảnh buổi học để lưu nhận xét.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }

    // Các buổi Checkpoint (ROB 4, 8 và C4K 5, 9) KHÔNG dùng GraphQL API — chạy thẳng luồng DOM automation
    if (isCheckpointSession(sessCtx.classCode, sessCtx.sessionNumber)) {
      const err = new Error('Buổi Checkpoint sử dụng luồng DOM automation trực tiếp, bỏ qua GraphQL API.');
      err.errorCode = 'CHECKPOINT_DOM_ONLY';
      throw err;
    }

    const auth = await getValidAuth();
    const queries = getQueries();

    const targetNorm = normalizeName(studentName);
    const st = sessCtx.students.find(s =>
      (studentId && s.studentId === studentId) ||
      (targetNorm && normalizeName(s.studentName) === targetNorm)
    );

    if (!st || !st.studentAttendanceId || !st.studentId) {
      const err = new Error(`Không tìm thấy thông tin học viên "${studentName}" trong buổi ${sessCtx.sessionNumber}.`);
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }

    // Luồng buổi thường: giữ nguyên 100% schema & logic cũ
    const areas = sessCtx.defaultCommentAreas || [];
    const contentArea = areas.find(a => a.type === 'CONTENT' || a.fieldName === 'content') || areas[0] || null;
    const htmlComment = toHtmlParagraphs(commentText);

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

    await graphqlRequest(
      LMS_GRAPHQL_URL,
      'UpdateSlotComment',
      { payload },
      queries.UPDATE_SLOT_COMMENT_MUTATION,
      { token: auth.token }
    );

    st.comment = String(commentText || '');
    await persistContext(SESSION_CTX_KEY, sessCtx);
    return {
      success: true,
      status: 'VERIFIED',
      studentName: st.studentName,
      message: `Đã lưu nhận xét cho ${st.studentName} qua GraphQL API.`,
      savedContent: commentText
    };
  }

  function resetContexts() {
    activeClassContext = null;
    activeSessionContext = null;
  }

  const client = {
    parseJwtPayload,
    saveJwtToken,
    saveTeacherId,
    getStoredAuth,
    getValidAuth,
    refreshTokenFromBaseApi,
    scanClasses,
    selectClassAndScanSessions,
    getCachedSessionsFromContext,
    selectSessionAndReadData,
    getCachedSummaryFromContext,
    getCachedStudentsFromContext,
    saveSummary,
    saveSingleComment,
    getActiveSessionMeta,
    resetContexts,
    isCheckpointSession,
    computeCheckpointScores,
    buildDefaultCheckpointQuestions,
    buildCheckpointSummaryHtml
  };

  globalThis.lmsApiClient = client;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = client;
  }
})();
