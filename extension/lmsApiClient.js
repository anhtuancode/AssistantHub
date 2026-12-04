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
      const err = new Error(`GraphQL HTTP ${res.status} (${operationName})`);
      err.errorCode = 'GRAPHQL_ERROR';
      err.operationName = operationName;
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
      const err = new Error(`[${operationName}] ${msg}`);
      err.operationName = operationName;
      err.rawMessage = msg;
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
    const isRob = upper.includes('ROB') || /(?:^|[-_])(ROBOGEN|PREB|PREA|PREI|ARMB|ARMA|ARMI|SEMIB|SEMIA|SEMII|PRE|ARM|SEMI)(?:\d|[-_]|$)/.test(upper);
    if (isRob) return sNum === 4 || sNum === 8;
    const isC4K = upper.includes('C4K') || /(?:^|[-_])(SB|SA|SI|GB|GA|GI|PTB|PTA|PTI|JSB|JSA|JSI|CSB|CSA|CSI)(?:\d|[-_]|$)/.test(upper);
    if (isC4K) return sNum === 5 || sNum === 9;
    return false;
  }

  function hasScale1to5Rates(area = {}) {
    if (!area || !Array.isArray(area.rates) || area.rates.length === 0) return false;
    const validVals = new Set(
      area.rates
        .map(r => Number(r?.value))
        .filter(v => Number.isFinite(v) && v >= 1 && v <= 5)
    );
    return validVals.size >= 2;
  }

  function isParentSurveyArea(area = {}) {
    const label = `${area.name || ''} ${area.fieldName || ''}`.normalize('NFC').toLowerCase();
    return /phụ huynh|parent|khảo sát|survey/.test(label);
  }

  function isCompetencyRateArea(area = {}) {
    if (!area || area.type !== 'RATE') return false;
    if (isParentSurveyArea(area)) return false;
    return hasScale1to5Rates(area);
  }

  function isGeneralCommentRateArea(area = {}) {
    if (!area || area.type !== 'RATE') return false;
    if (isParentSurveyArea(area)) return false;
    return !hasScale1to5Rates(area);
  }

  function getAreaDisplayName(area = {}) {
    if (area && typeof area.name === 'string' && area.name.trim()) return area.name.trim();
    if (Array.isArray(area?.translations)) {
      const vi = area.translations.find(t => t && /vi/i.test(t.locale || '') && t.value);
      if (vi && vi.value) return String(vi.value).trim();
      const any = area.translations.find(t => t && t.value);
      if (any && any.value) return String(any.value).trim();
    }
    return String(area?.fieldName || '').trim();
  }

  function extractRateSampleContent(area = {}, grade = 4) {
    const g = Math.max(1, Math.min(5, Math.round(Number(grade) || 4)));
    if (Array.isArray(area?.rates)) {
      const matched = area.rates.find(r => Number(r?.value) === g);
      if (matched) {
        const samples = matched.commentSamples;
        if (Array.isArray(samples)) {
          const lines = samples
            .map(s => String(s || '').trim())
            .filter(Boolean)
            .map(s => (/^[-•]\s*/.test(s) ? s : `- ${s}`));
          if (lines.length > 0) return lines.join('\n');
        } else if (typeof samples === 'string' && samples.trim()) {
          const s = samples.trim();
          return /^[-•]\s*/.test(s) ? s : `- ${s}`;
        }
      }
    }
    const label = getAreaDisplayName(area);
    return label ? `- ${label} (Mức ${g}/5)` : `- Mức ${g}/5`;
  }

  function resolveParentSurveyContent(area = {}, existingAreas = [], slotSurveyContentMap = {}) {
    if (!area) return '';
    const areaId = area.id || area.commentAreaId;
    if (areaId && Array.isArray(existingAreas)) {
      const saved = existingAreas.find(a => a && a.commentAreaId === areaId && typeof a.content === 'string' && a.content.trim());
      if (saved) return saved.content;
    }
    if (areaId && slotSurveyContentMap && typeof slotSurveyContentMap[areaId] === 'string' && slotSurveyContentMap[areaId].trim()) {
      return slotSurveyContentMap[areaId];
    }
    if (Array.isArray(area.rates) && area.rates.length > 0) {
      const zeroRate = area.rates.find(r => Number(r?.value) === 0) || area.rates[0];
      const samples = zeroRate?.commentSamples;
      if (Array.isArray(samples)) {
        const lines = samples.map(s => String(s || '').trim()).filter(Boolean);
        if (lines.length > 0) return lines.join('\n');
      } else if (typeof samples === 'string' && samples.trim()) {
        return samples.trim();
      }
    }
    if (typeof area.guideline === 'string' && area.guideline.trim()) {
      return stripHtmlToText(area.guideline) || area.guideline.trim();
    }
    return getAreaDisplayName(area) || 'Khảo sát đánh giá chất lượng dịch vụ';
  }

  function findCheckpointSessionConfig(checkpointSessions = [], sessionNumber = null, slotIndex = null) {
    const list = Array.isArray(checkpointSessions) ? checkpointSessions.filter(Boolean) : [];
    if (list.length === 0) return null;

    const sNum = Number(sessionNumber);
    const zeroIdx = (typeof slotIndex === 'number' && !Number.isNaN(slotIndex)) ? slotIndex : (sNum - 1);
    const sessionNums = list
      .map(cs => Number(cs.session))
      .filter(n => Number.isFinite(n));

    // Phát hiện xem checkpointSessions[].session đang là 0-based (VD: 4, 8 cho C4K hoặc 3, 7 cho ROB) hay 1-based (5, 9 hoặc 4, 8)
    const hasZero = sessionNums.includes(0);
    const looksZeroBasedC4K = (sNum === 5 || sNum === 9) && !sessionNums.includes(5) && !sessionNums.includes(9) && (sessionNums.includes(4) || sessionNums.includes(8));
    const looksZeroBasedRob = (sNum === 4 || sNum === 8) && !sessionNums.includes(4) && !sessionNums.includes(8) && (sessionNums.includes(3) || sessionNums.includes(7));
    const preferZeroBased = hasZero || looksZeroBasedC4K || looksZeroBasedRob;

    if (preferZeroBased) {
      const byZero = list.find(cs => Number(cs.session) === zeroIdx);
      if (byZero) return byZero;
      const byOne = list.find(cs => Number(cs.session) === sNum);
      if (byOne) return byOne;
    } else {
      const byOne = list.find(cs => Number(cs.session) === sNum);
      if (byOne) return byOne;
      const byZero = list.find(cs => Number(cs.session) === zeroIdx);
      if (byZero) return byZero;
    }

    if (list.length === 2) {
      const sorted = [...list].sort((a, b) => (Number(a.session) || 0) - (Number(b.session) || 0));
      return sNum <= 5 ? sorted[0] : sorted[1];
    }
    return list[0] || null;
  }

  function normalizeTemplateQuestionsFromArea(area = null) {
    const rawQs = Array.isArray(area?.checkpoint?.questions) && area.checkpoint.questions.length > 0
      ? area.checkpoint.questions
      : (Array.isArray(area?.checkpointQuestions) ? area.checkpointQuestions : []);
    return rawQs.map((q, idx) => {
      const rawTitle = (typeof q?.question === 'string' && q.question.length > 0)
        ? q.question
        : ((typeof q?.title === 'string' && q.title.length > 0) ? q.title : `${idx + 1}. `);
      const weight = Number(q?.grade) > 0
        ? Number(q.grade)
        : (Number(q?.score) > 0 ? Number(q.score) : 0.5);
      const item = {
        title: rawTitle,
        score: weight,
        result: Boolean(q?.result)
      };
      if (q?.id) item.id = q.id;
      return item;
    });
  }

  function extractCheckpointSessionBundle(cpSession = null, fallbackAreas = []) {
    if (cpSession && typeof cpSession === 'object') {
      const cpAreaRaw = cpSession.checkpointCommentArea || null;
      const checkpointArea = cpAreaRaw
        ? {
            ...cpAreaRaw,
            type: cpAreaRaw.type || 'CHECKPOINT',
            checkpointQuestions: normalizeTemplateQuestionsFromArea(cpAreaRaw)
          }
        : null;

      const otherComments = (Array.isArray(cpSession.otherComments) ? cpSession.otherComments : [])
        .filter(a => a && a.isActive !== false)
        .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));

      const isTaArea = (a = {}) => /trợ\s*giảng|\bta\b|teaching\s*assistant/i.test(getAreaDisplayName(a));
      const generalCommentArea =
        otherComments.find(a => a.type === 'CONTENT' && !isParentSurveyArea(a) && !isTaArea(a)) ||
        otherComments.find(a => a.type === 'CONTENT' && !isParentSurveyArea(a)) ||
        otherComments.find(a => isGeneralCommentRateArea(a)) ||
        null;

      const parentSurveyAreas = otherComments.filter(a =>
        a && a.id !== generalCommentArea?.id && (isParentSurveyArea(a) || a.type === 'RATE')
      );

      const usedOtherIds = new Set([
        generalCommentArea?.id,
        ...parentSurveyAreas.map(a => a.id)
      ].filter(Boolean));
      const extraOtherComments = otherComments.filter(a => a && a.id && !usedOtherIds.has(a.id));

      const evaluationGroups = (Array.isArray(cpSession.evaluations) ? cpSession.evaluations : [])
        .filter(Boolean)
        .map(ev => {
          const groupTitle = String(ev.title || '').trim();
          const areas = (Array.isArray(ev.commentAreas) ? ev.commentAreas : [])
            .filter(a => a && a.isActive !== false)
            .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0))
            .map(a => ({
              ...a,
              group: groupTitle,
              evaluationTitle: groupTitle,
              evaluationId: ev.id || null
            }));
          return {
            id: ev.id || null,
            title: groupTitle,
            commentAreas: areas
          };
        })
        .filter(g => g.commentAreas.length > 0);

      const competencyAreas = evaluationGroups.flatMap(g => g.commentAreas);
      const allFlatAreas = [
        ...(checkpointArea ? [checkpointArea] : []),
        ...otherComments,
        ...competencyAreas
      ];

      return {
        source: 'checkpointSessions',
        checkpointArea,
        generalCommentArea,
        parentSurveyAreas,
        extraOtherComments,
        otherComments,
        evaluationGroups,
        competencyAreas,
        allFlatAreas
      };
    }

    // Fallback cho khóa cũ hoặc môi trường mock chỉ có defaultCommentAreas
    const pool = Array.isArray(fallbackAreas) ? fallbackAreas.filter(Boolean) : [];
    const cpAreaRaw = pool.find(a => a.type === 'CHECKPOINT') || null;
    const checkpointArea = cpAreaRaw
      ? {
          ...cpAreaRaw,
          checkpointQuestions: normalizeTemplateQuestionsFromArea(cpAreaRaw)
        }
      : null;
    const competencyAreas = pool.filter(a => isCompetencyRateArea(a));
    const parentSurveyAreas = pool.filter(a => isParentSurveyArea(a));
    const isTaArea = (a = {}) => /trợ\s*giảng|\bta\b|teaching\s*assistant/i.test(getAreaDisplayName(a));
    const generalCommentArea =
      pool.find(a => a.type === 'CONTENT' && !isParentSurveyArea(a) && !isTaArea(a)) ||
      pool.find(a => isGeneralCommentRateArea(a)) ||
      null;

    return {
      source: 'defaultCommentAreas',
      checkpointArea,
      generalCommentArea,
      parentSurveyAreas,
      extraOtherComments: [],
      otherComments: [...parentSurveyAreas, ...(generalCommentArea ? [generalCommentArea] : [])],
      evaluationGroups: [],
      competencyAreas,
      allFlatAreas: pool
    };
  }

  function resolveCheckpointGradingConfig({
    checkpointGradeTrees = [],
    scoreConfiguration = null,
    configEvaluationRank = null,
    gradingStandard = [],
    sessionNumber = null,
    slotIndex = null,
    competencyAreaIds = []
  } = {}) {
    let weights = null;
    const sNum = Number(sessionNumber);
    const zeroIdx = (typeof slotIndex === 'number' && !Number.isNaN(slotIndex)) ? slotIndex : (sNum - 1);
    const compIdSet = new Set((competencyAreaIds || []).filter(Boolean));

    const classifyBucket = (cat = {}) => {
      const scoreParts = Array.isArray(cat.items) ? cat.items.map(it => String(it?.scorePart || '').toLowerCase()).join(' ') : '';
      const text = `${cat.componentType || ''} ${cat.name || ''} ${scoreParts}`.normalize('NFC').toLowerCase();
      if (/practice|thực\s*hành/.test(text)) return 'practice';
      if (/checkpoint|theory|lý\s*thuyết|quiz|trắc\s*nghiệm/.test(text)) return 'checkpoint';
      if (/competency|evaluation|rate|năng\s*lực|kiến\s*thức|kỹ\s*năng|thái\s*độ/.test(text)) return 'competency';
      if (Array.isArray(cat.items) && cat.items.some(it => it?.commentAreaId && compIdSet.has(it.commentAreaId))) {
        return 'competency';
      }
      return null;
    };

    // 1. Ưu tiên checkpointGradeTrees theo đúng slot
    const trees = Array.isArray(checkpointGradeTrees) ? checkpointGradeTrees.filter(Boolean) : [];
    if (trees.length > 0) {
      const slotNums = trees.map(t => Number(t.slot)).filter(n => Number.isFinite(n));
      const hasZero = slotNums.includes(0);
      const looksZeroC4K = (sNum === 5 || sNum === 9) && !slotNums.includes(5) && !slotNums.includes(9) && (slotNums.includes(4) || slotNums.includes(8));
      const looksZeroRob = (sNum === 4 || sNum === 8) && !slotNums.includes(4) && !slotNums.includes(8) && (slotNums.includes(3) || slotNums.includes(7));
      const preferZero = hasZero || looksZeroC4K || looksZeroRob;
      const tree = preferZero
        ? (trees.find(t => Number(t.slot) === zeroIdx) || trees.find(t => Number(t.slot) === sNum))
        : (trees.find(t => Number(t.slot) === sNum) || trees.find(t => Number(t.slot) === zeroIdx));

      if (tree && Array.isArray(tree.categories) && tree.categories.length > 0) {
        const topCats = tree.categories.filter(c => c && !c.parentCategoryId && Number(c.weight) > 0);
        const candidates = topCats.length > 0 ? topCats : tree.categories.filter(c => c && Number(c.weight) > 0);
        const sums = { competency: 0, practice: 0, checkpoint: 0 };
        for (const cat of candidates) {
          const bucket = classifyBucket(cat);
          const w = Number(cat.weight) || 0;
          if (bucket && w > 0) sums[bucket] += w;
        }
        const totalW = sums.competency + sums.practice + sums.checkpoint;
        if (totalW > 0) {
          const normComp = sums.competency / totalW;
          const normPrac = sums.practice / totalW;
          const normQuiz = sums.checkpoint / totalW;
          const nonZeroCount = [normComp, normPrac, normQuiz].filter(v => v > 0).length;
          if (nonZeroCount >= 2) {
            weights = {
              competency: Math.round(normComp * 10000) / 10000,
              practice: Math.round(normPrac * 10000) / 10000,
              checkpoint: Math.round(normQuiz * 10000) / 10000
            };
          }
        }
      }
    }

    // 2. Fallback sang scoreConfiguration.configurations nếu chưa tìm thấy từ tree
    if (!weights && scoreConfiguration && scoreConfiguration.isActive !== false && Array.isArray(scoreConfiguration.configurations)) {
      const cfgs = scoreConfiguration.configurations.filter(c => c && Number(c.percentage) > 0);
      const matchedCfgs = cfgs.filter(c => c.sessionIndex === null || c.sessionIndex === undefined || Number(c.sessionIndex) === zeroIdx || Number(c.sessionIndex) === sNum);
      const pool = matchedCfgs.length > 0 ? matchedCfgs : cfgs;
      const sums = { competency: 0, practice: 0, checkpoint: 0 };
      for (const c of pool) {
        const bucket = classifyBucket({ componentType: c.type, name: c.name });
        if (bucket) sums[bucket] += Number(c.percentage) || 0;
      }
      const totalW = sums.competency + sums.practice + sums.checkpoint;
      const nonZeroCount = [sums.competency, sums.practice, sums.checkpoint].filter(v => v > 0).length;
      if (totalW > 0 && nonZeroCount >= 2) {
        weights = {
          competency: Math.round((sums.competency / totalW) * 10000) / 10000,
          practice: Math.round((sums.practice / totalW) * 10000) / 10000,
          checkpoint: Math.round((sums.checkpoint / totalW) * 10000) / 10000
        };
      }
    }

    const evaluationRanks = (configEvaluationRank && configEvaluationRank.isCalculate !== false && Array.isArray(configEvaluationRank.evaluationRanks) && configEvaluationRank.evaluationRanks.length > 0)
      ? configEvaluationRank.evaluationRanks
          .filter(r => r && r.rank && Number.isFinite(Number(r.minScore)))
          .map(r => ({
            minScore: Number(r.minScore),
            maxScore: (r.maxScore !== null && r.maxScore !== undefined && r.maxScore !== '') ? Number(r.maxScore) : null,
            rank: String(r.rank).trim()
          }))
      : null;

    const normalizedGradingStandard = Array.isArray(gradingStandard) && gradingStandard.length > 0
      ? gradingStandard
          .filter(g => g && g.name && Number.isFinite(Number(g.lowerBound)))
          .map(g => ({ name: String(g.name).trim(), lowerBound: Number(g.lowerBound) }))
      : null;

    return {
      weights: weights || { competency: 0.4, practice: 0.4, checkpoint: 0.2 },
      evaluationRanks,
      gradingStandard: normalizedGradingStandard
    };
  }

  function classifyCompetencyGroup(entry = {}) {
    const explicit = String(entry.group || entry.category || '').normalize('NFC').toUpperCase();
    if (explicit.includes('KIẾN THỨC') || explicit === 'KNOWLEDGE') return 'KIẾN THỨC';
    if (explicit.includes('THÁI ĐỘ') || explicit === 'ATTITUDE') return 'THÁI ĐỘ';
    if (explicit.includes('KỸ NĂNG') || explicit === 'SKILL') return 'KỸ NĂNG';

    const label = `${entry.name || ''} ${entry.fieldName || ''} ${entry.content || ''}`.normalize('NFC').toLowerCase();
    if (/kiến\s*thức|knowledge|lý\s*thuyết|khái\s*niệm|nguyên\s*lý|cú\s*pháp/.test(label)) return 'KIẾN THỨC';
    if (/thái\s*độ|attitude|tập\s*trung|chủ\s*động|ý\s*thức|nề\s*nếp|kỷ\s*luật|tự\s*giác|tinh\s*thần|trách\s*nhiệm/.test(label)) return 'THÁI ĐỘ';
    return 'KỸ NĂNG';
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

  function getCheckpointDefaultsFromRating(rating = '') {
    const presets = {
      'Giỏi': { practiceScore: 4.5, correctCount: 9, rateGrade: 5 },
      'Khá': { practiceScore: 4.0, correctCount: 8, rateGrade: 4 },
      'Trung bình khá': { practiceScore: 3.5, correctCount: 7, rateGrade: 3 },
      'Trung bình': { practiceScore: 3.0, correctCount: 6, rateGrade: 3 },
      'Yếu': { practiceScore: 2.0, correctCount: 4, rateGrade: 2 }
    };
    return presets[String(rating || '').trim()] || presets['Khá'];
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
      : normalizeTemplateQuestionsFromArea(area);
    const hasTemplate = Array.isArray(templateQuestions) && templateQuestions.length > 0;
    const count = hasTemplate ? templateQuestions.length : (Array.isArray(existingQuestions) && existingQuestions.length > 0 ? existingQuestions.length : 10);
    const targetCorrect = typeof correctCount === 'number' && !Number.isNaN(correctCount)
      ? Math.max(0, Math.min(count, Math.round(correctCount)))
      : null;

    return Array.from({ length: count }, (_, idx) => {
      const existing = Array.isArray(existingQuestions) ? existingQuestions[idx] : null;
      const tpl = hasTemplate ? templateQuestions[idx] : null;
      const rawTitle = (existing && typeof existing.title === 'string' && existing.title.length > 0)
        ? existing.title
        : ((tpl && typeof tpl.title === 'string' && tpl.title.length > 0) ? tpl.title : `${idx + 1}. `);
      const result = targetCorrect !== null
        ? idx < targetCorrect
        : Boolean(existing?.result);
      const qWeight = Number(tpl?.score) > 0
        ? Number(tpl.score)
        : (Number(existing?.score) > 0 ? Number(existing.score) : 0.5);
      const item = {
        title: rawTitle,
        result,
        score: qWeight
      };
      if (existing?.id) item.id = existing.id;
      else if (tpl?.id) item.id = tpl.id;
      return item;
    });
  }

  function mapCheckpointQuestionsPreservingIds(baseQuestions = [], userQuestions = [], fallbackCorrectCount = 8) {
    const base = Array.isArray(baseQuestions) && baseQuestions.length > 0 ? baseQuestions : [];
    const user = Array.isArray(userQuestions) && userQuestions.length > 0 ? userQuestions : [];
    const count = base.length > 0 ? base.length : (user.length > 0 ? user.length : 10);

    const userById = new Map();
    user.forEach((q) => {
      if (q && q.id) userById.set(String(q.id), q);
    });

    return Array.from({ length: count }, (_, idx) => {
      const bq = base[idx] || null;
      const uq = (bq && bq.id && userById.has(String(bq.id)))
        ? userById.get(String(bq.id))
        : (user[idx] || null);
      const isCorrect = uq && typeof uq.result === 'boolean'
        ? Boolean(uq.result)
        : (idx < Math.max(0, Math.min(count, Math.round(Number(fallbackCorrectCount) || 0))));
      const title = (bq && typeof bq.title === 'string' && bq.title.length > 0)
        ? bq.title
        : ((bq && typeof bq.question === 'string' && bq.question.length > 0)
          ? bq.question
          : ((uq && typeof uq.title === 'string' && uq.title.length > 0) ? uq.title : `${idx + 1}. `));
      // MindX LMS luôn giữ nguyên trọng số câu hỏi (VD: 0.5) ngay cả khi result === false
      const qWeight = Number(bq?.score) > 0
        ? Number(bq.score)
        : (Number(bq?.grade) > 0
          ? Number(bq.grade)
          : (Number(uq?.score) > 0 ? Number(uq.score) : 0.5));
      const mapped = {
        title,
        result: isCorrect,
        score: qWeight
      };
      if (bq?.id) mapped.id = bq.id;
      else if (uq?.id) mapped.id = uq.id;
      return mapped;
    });
  }

  function round2(num) {
    return Math.round((Number(num) || 0) * 100) / 100;
  }

  function computeCheckpointRank(totalScore, gradingConfig = null) {
    const s = Number(totalScore) || 0;
    const evalRanks = Array.isArray(gradingConfig?.evaluationRanks) && gradingConfig.evaluationRanks.length > 0
      ? gradingConfig.evaluationRanks
      : null;
    if (evalRanks) {
      const sorted = [...evalRanks].sort((a, b) => Number(b.minScore) - Number(a.minScore));
      for (const r of sorted) {
        const minS = Number(r.minScore);
        const maxS = (r.maxScore !== null && r.maxScore !== undefined) ? Number(r.maxScore) : Infinity;
        if (s >= minS && s <= maxS) return r.rank;
      }
      if (s >= Number(sorted[0].minScore)) return sorted[0].rank;
      return sorted[sorted.length - 1].rank;
    }

    const standards = Array.isArray(gradingConfig?.gradingStandard) && gradingStandardIsValid(gradingConfig.gradingStandard)
      ? gradingConfig.gradingStandard
      : null;
    if (standards) {
      const sorted = [...standards].sort((a, b) => Number(b.lowerBound) - Number(a.lowerBound));
      for (const gs of sorted) {
        if (s >= Number(gs.lowerBound)) return gs.name;
      }
      return sorted[sorted.length - 1].name;
    }

    if (s >= 4.5) return 'S';
    if (s >= 4.2) return 'A';
    if (s >= 3.5) return 'B';
    if (s >= 2.5) return 'C';
    return 'D';
  }

  function gradingStandardIsValid(arr) {
    return Array.isArray(arr) && arr.length > 0 && arr.some(g => g && g.name && Number.isFinite(Number(g.lowerBound)));
  }

  function computeCheckpointScores(checkpointData = {}, activeAreas = [], weights = null, rating = '', gradingConfig = null) {
    const rateGrades = (checkpointData && checkpointData.rateGrades && typeof checkpointData.rateGrades === 'object')
      ? checkpointData.rateGrades
      : {};
    const rateAreas = (Array.isArray(activeAreas) ? activeAreas : [])
      .filter(a => isCompetencyRateArea(a));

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
      for (const [k, val] of Object.entries(rateGrades)) {
        if (k === '_default' && Object.keys(rateGrades).length > 1) continue;
        const g = Number(val);
        if (g > 0) {
          rateSum += g;
          rateCount++;
        }
      }
    }

    const fallbackGrade = getDefaultGradeFromRating(rating || checkpointData.rating);
    const competencyScore = rateCount > 0
      ? round2(rateSum / rateCount)
      : round2(Number(checkpointData.competencyScore) > 0 ? checkpointData.competencyScore : fallbackGrade);
    const practiceScore = Math.max(0, Math.min(5, round2(checkpointData.practiceScore ?? 0)));

    const questions = Array.isArray(checkpointData.checkpointQuestions) ? checkpointData.checkpointQuestions : [];
    const computedQuiz = questions.length > 0
      ? round2(questions.reduce((acc, q) => acc + (q && q.result ? (Number(q.score) > 0 ? Number(q.score) : 0.5) : 0), 0))
      : round2(checkpointData.checkpointScore ?? 0);
    const checkpointScore = checkpointData.checkpointScore !== undefined && checkpointData.checkpointScore !== null && questions.length === 0
      ? Math.max(0, Math.min(5, round2(checkpointData.checkpointScore)))
      : Math.max(0, Math.min(5, computedQuiz));

    const effectiveWeights = weights || gradingConfig?.weights || null;
    const wComp = Number(effectiveWeights?.competency ?? 0.4);
    const wPrac = Number(effectiveWeights?.practice ?? 0.4);
    const wQuiz = Number(effectiveWeights?.checkpoint ?? 0.2);
    const totalScore = Math.round((competencyScore * wComp + practiceScore * wPrac + checkpointScore * wQuiz) * 100) / 100;
    const rank = computeCheckpointRank(totalScore, gradingConfig);

    return { competencyScore, practiceScore, checkpointScore, totalScore, rank };
  }

  function escapeHtmlText(str = '') {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function buildCheckpointSummaryHtml({
    checkpointScore = 0,
    practiceScore = 0,
    competencyScore = 0,
    checkpointQuestions = [],
    selectedCompetencyAreas = null,
    rateEntries = []
  } = {}) {
    const qLines = (Array.isArray(checkpointQuestions) ? checkpointQuestions : []).map((q, idx) => {
      const rawTitle = String(q?.title || `${idx + 1}.`).trim();
      const safeTitle = escapeHtmlText(rawTitle.replace(/:\s*$/, ''));
      const pts = q && q.result ? (Number(q.score) > 0 ? Number(q.score) : 0.5) : 0;
      return `<li data-list="bullet"><span class="ql-ui"></span><span style="color:rgb(0, 0, 0)">${safeTitle} : ${pts} điểm</span></li>`;
    }).join('');

    const areasList = Array.isArray(selectedCompetencyAreas) && selectedCompetencyAreas.length > 0
      ? selectedCompetencyAreas
      : (Array.isArray(rateEntries) ? rateEntries : []);

    const groupOrder = [];
    const groupedMap = new Map();

    areasList.forEach((entry) => {
      if (!entry) return;
      const rawGroup = String(entry.group || entry.evaluationTitle || '').trim();
      const groupName = rawGroup || classifyCompetencyGroup(entry);
      if (!groupedMap.has(groupName)) {
        groupedMap.set(groupName, []);
        groupOrder.push(groupName);
      }
      const descText = stripHtmlToText(entry.content || '') || `Mức ${entry.grade}/5`;
      const lines = descText
        .split(/\r?\n/)
        .map(line => line.replace(/^[-•]\s*/, '').trim())
        .filter(Boolean);
      if (lines.length > 0) {
        const areaBullets = lines
          .map(line => `<li data-list="bullet" class="ql-indent-2"><span class="ql-ui"></span>${escapeHtmlText(line)}</li>`)
          .join('');
        groupedMap.get(groupName).push(`<ul><span style="color:rgb(0, 0, 0)">${areaBullets}</span></ul>`);
      }
    });

    const groupItemsHtml = groupOrder
      .filter(g => (groupedMap.get(g) || []).length > 0)
      .map(groupKey => {
        const innerLists = groupedMap.get(groupKey).join('');
        return `<li data-list="bullet" style="list-style-type:circle"><span class="ql-ui"></span><strong style="color:rgb(226, 80, 65)"></strong><strong style="color:rgb(0, 0, 0)">${escapeHtmlText(groupKey)}: </strong>${innerLists}</li>`;
      })
      .join('');

    return [
      '<div style="list-style-type:circle">',
      `<p><strong style="color:rgb(0, 0, 0)">Điểm lý thuyết</strong><span style="color:rgb(0, 0, 0)">: </span><strong style="color:rgb(226, 80, 65)">${checkpointScore} điểm</strong></p>`,
      qLines ? `<ul>${qLines}</ul>` : '',
      `<p><strong style="color:rgb(0, 0, 0)">Điểm thực hành</strong><span style="color:rgb(0, 0, 0)">: </span><strong style="color:rgb(226, 80, 65)">${practiceScore} điểm</strong></p>`,
      `<p><strong style="color:rgb(0, 0, 0)">Điểm năng lực: </strong><strong style="color:rgb(226, 80, 65)">${competencyScore} điểm</strong></p>`,
      groupItemsHtml ? `<ul>${groupItemsHtml}</ul>` : '',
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

    const normalizedSlots = sortAndNormalizeSlots(Array.isArray(cls.slots) ? cls.slots : []);

    activeClassContext = {
      classId: cls.id,
      classCode: cls.name || classId,
      className: cls.name || classId,
      classSiteId,
      courseProcessId,
      defaultCommentAreas,
      checkpointSessions,
      configEvaluationRank,
      gradingStandard,
      checkpointGradeTrees,
      scoreConfiguration,
      checkpointSchemaLoaded: true,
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
            if (Number(a.grade) > 0) rateGrades[a.commentAreaId] = Number(a.grade);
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
        canComment: attStatus !== 'ABSENT',
        rawCommentByAreas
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
      checkpointSessions: clsCtx.checkpointSessions || [],
      checkpointSession: matchedCpSession,
      checkpointGradingConfig,
      checkpointSchemaLoaded: Boolean(clsCtx.checkpointSchemaLoaded),
      slotSurveyContentMap,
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
      ...(isCheckpoint
        ? {
            isCheckpoint: true,
            defaultCommentAreas: activeCheckpointAreas,
            checkpointGradingConfig
          }
        : {})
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
      ...(sessCtx.isCheckpoint
        ? {
            isCheckpoint: true,
            defaultCommentAreas: sessCtx.activeCheckpointAreas || [],
            checkpointGradingConfig: sessCtx.checkpointGradingConfig || null
          }
        : {})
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
    if (!sessCtx || sessCtx.checkpointSchemaLoaded || sessCtx.checkpointSession || sessCtx._hydratedCheckpointSchema || !sessCtx.classId) {
      return;
    }
    // Đánh dấu ngay trước khi gọi API để đảm bảo chỉ gọi tối đa 1 lần (tuyệt đối không lặp)
    sessCtx._hydratedCheckpointSchema = true;
    sessCtx.checkpointSchemaLoaded = true;
    const queries = getQueries();
    if (!queries.GET_CLASS_BY_ID_QUERY) return;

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
    }
  }

  async function saveCheckpointCommentGraphql(sessCtx, st, { commentText, rating = 'Khá', checkpointData = null }, auth) {
    const queries = getQueries();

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
        content: extractRateSampleContent(area, grade)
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

    await graphqlRequest(
      LMS_GRAPHQL_URL,
      'UpdateSlotComment',
      { payload },
      queries.UPDATE_SLOT_COMMENT_MUTATION,
      { token: auth.token }
    );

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
      checkpointSummary: {
        practiceScore,
        checkpointScore,
        competencyScore,
        totalScore,
        rank
      }
    };
  }

  async function saveSingleComment({ studentName, studentId, commentText, rating = 'Khá', checkpointData = null }) {
    const sessCtx = await ensureSessionContext();
    if (!sessCtx) {
      const err = new Error('Chưa có ngữ cảnh buổi học để lưu nhận xét.');
      err.errorCode = 'GRAPHQL_ERROR';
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

    if ((st.attendanceStatus || st.attendance || '').toUpperCase() === 'ABSENT') {
      return {
        success: true,
        status: 'SKIPPED_ABSENT',
        studentName: st.studentName,
        message: 'Bỏ qua do học viên vắng mặt.'
      };
    }

    // Luồng buổi Checkpoint (ROB 4, 8 và C4K 5, 9): 100% GraphQL API (FindOneStudentCheckpoint -> UpdateSlotComment)
    if (isCheckpointSession(sessCtx.classCode, sessCtx.sessionNumber)) {
      return await saveCheckpointCommentGraphql(sessCtx, st, { commentText, rating, checkpointData }, auth);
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
