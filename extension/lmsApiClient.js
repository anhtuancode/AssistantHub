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
    if (key === SESSION_CTX_KEY && value && value !== activeSessionContext) return;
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
    const nextUserId = payload.id || payload.user_id || payload.sub || (existing && existing.userId) || null;
    const sameUser = Boolean(existing && nextUserId && nextUserId === existing.userId);
    const nextEmail = payload.email || extra.email || (sameUser && existing.email) || null;
    const record = {
      token,
      expMs: payload.exp ? payload.exp * 1000 : null,
      userId: nextUserId,
      email: nextEmail,
      teacherId: extra.teacherId || (sameUser && existing ? existing.teacherId : null) || null,
      username: extra.username || payload.username || (sameUser && existing ? existing.username : '') || '',
      fullName: extra.fullName || payload.name || (sameUser && existing ? existing.fullName : '') || '',
      profileResolved: Boolean(extra.profileResolved || (sameUser && existing && existing.profileResolved)),
      savedAt: Date.now()
    };
    if (existing && !sameUser && nextUserId) {
      resetContexts();
      await Promise.all([persistContext(CLASS_CTX_KEY, null), persistContext(SESSION_CTX_KEY, null)]);
      await area.set({ mindx_classes_cache: null, mindx_active_teacher_key: '' });
    }
    if (area) {
      await area.set({ [JWT_SESSION_KEY]: record }).catch(() => {});
    }
    return record;
  }

  async function saveTeacherId(teacherId, extraProfile = {}, expectedUser = null) {
    if (!teacherId) return;
    const area = getSessionStorageArea();
    const existing = await getStoredAuth();
    if (!existing || !area || (expectedUser && existing.userId !== expectedUser)) return;
    existing.teacherId = teacherId;
    if (extraProfile.email) existing.email = extraProfile.email;
    if (extraProfile.username) existing.username = extraProfile.username;
    if (extraProfile.fullName) existing.fullName = extraProfile.fullName;
    if (extraProfile.profileResolved || extraProfile.username || extraProfile.fullName) {
      existing.profileResolved = true;
    }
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
                        resolve({
                          token,
                          expMs: exp || null,
                          email: val.email || '',
                          fullName: val.displayName || ''
                        });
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
        return await saveJwtToken(data.token, {
          email: data.email || '',
          fullName: data.fullName || ''
        });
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

    const started = globalThis.performance?.now();
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ operationName, variables, query })
    });

    if (globalThis.MEO_PERF && started != null) {
      console.debug('[Hub]', operationName, Math.round(performance.now() - started), 'ms', res.status, res.headers?.get('content-length'));
    }
    if (res.status === 401 || res.status === 403) {
      if (!_retriedAuth && endpoint === LMS_GRAPHQL_URL) {
        const refreshed = await getValidAuth({ forceRefresh: true });
        const before = parseJwtPayload(token);
        const owner = before?.id || before?.user_id || before?.sub;
        if (owner && owner !== refreshed.userId) throw contextError();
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
        const before = parseJwtPayload(token);
        const owner = before?.id || before?.user_id || before?.sub;
        if (owner && owner !== refreshed.userId) throw contextError();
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
    const hasProfileInfo = Boolean(auth.username || auth.fullName || auth.profileResolved);
    if (auth.teacherId && hasProfileInfo) return auth.teacherId;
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
    } catch (_) {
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

  function isStudentWorkSession(_classCode = '', sessionNumber = null) {
    const sNum = Number(sessionNumber);
    return Number.isFinite(sNum) && sNum === 14;
  }

  function isFinalSession(_classCode = '', sessionNumber = null) {
    const sNum = Number(sessionNumber);
    return Number.isFinite(sNum) && sNum === 14;
  }

  function isFinalContentArea(area = null) {
    return String(area?.type || '').toUpperCase() === 'CONTENT';
  }

  function extractFinalSessionBundle(finalSession = null) {
    if (!finalSession || typeof finalSession !== 'object') return null;

    const rawEvals = Array.isArray(finalSession.finalEvaluations) ? finalSession.finalEvaluations : [];
    const finalEvaluationGroups = rawEvals
      .filter(Boolean)
      .map((grp) => {
        const areas = (Array.isArray(grp.commentAreas) ? grp.commentAreas : [])
          .filter(a => a && a.isActive !== false)
          .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0))
          .map(a => ({
            ...a,
            courseProcessFinalEvaluationId: grp.id || null,
            courseProcessFinalEvaluationTitle: grp.title || ''
          }));
        return {
          id: grp.id || null,
          title: grp.title || '',
          alwaysShow: Boolean(grp.alwaysShow),
          areas
        };
      })
      .filter(g => g.areas.length > 0);

    const allFinalRateAreas = finalEvaluationGroups.flatMap(g => g.areas);
    const contentAreas = allFinalRateAreas.filter(a => isFinalContentArea(a));

    const demoScoreObj = finalSession.demoScore || null;
    const demoAreas = Array.isArray(demoScoreObj?.commentAreas)
      ? demoScoreObj.commentAreas.filter(a => a && a.isActive !== false)
      : [];
    const primaryDemoArea = demoAreas.find(a => a.type === 'DEMO') || demoAreas[0] || null;

    let demoQuestions = [];
    if (primaryDemoArea) {
      if (Array.isArray(primaryDemoArea.demo) && primaryDemoArea.demo.length > 0) {
        demoQuestions = primaryDemoArea.demo.map((d, idx) => ({
          courseProcessDemoDetailId: d.id || `demo-${idx}`,
          title: String(d.title || `Tiêu chí ${idx + 1}`),
          maxScore: Number(d.maxScore) || 1,
          result: false,
          score: Number(d.maxScore) || 1
        }));
      } else if (primaryDemoArea.demo && Array.isArray(primaryDemoArea.demo.contents) && primaryDemoArea.demo.contents.length > 0) {
        demoQuestions = primaryDemoArea.demo.contents.map((c, idx) => ({
          courseProcessDemoDetailId: c.id || `demo-${idx}`,
          title: String(c.content || c.title || `Tiêu chí ${idx + 1}`),
          maxScore: Number(c.maxScore) || 1,
          result: false,
          score: Number(c.maxScore) || 1
        }));
      }
    }

    const demoConfig = primaryDemoArea
      ? {
          courseProcessDemoId: demoScoreObj?.id || null,
          commentAreaId: primaryDemoArea.id || null,
          areaName: primaryDemoArea.name || 'Demo',
          maxTotalScore: round2(demoQuestions.reduce((acc, q) => acc + (Number(q.maxScore) || 0), 0)) || 5,
          demoQuestions
        }
      : null;

    if (!demoConfig && allFinalRateAreas.length === 0) return null;

    return {
      id: finalSession.id || null,
      demoConfig,
      finalEvaluationGroups,
      allFinalRateAreas,
      contentAreas
    };
  }

  function distributeDemoScore(targetDemoScore, demoQuestions = []) {
    if (!Array.isArray(demoQuestions) || demoQuestions.length === 0) return [];
    const totalMax = round2(demoQuestions.reduce((acc, q) => acc + (Number(q.maxScore) || 0), 0));
    if (totalMax <= 0) return demoQuestions.map(q => ({ ...q, score: 0, result: false }));

    const target = Math.max(0, Math.min(totalMax, round2(Number(targetDemoScore) || 0)));
    const items = demoQuestions.map((q) => {
      const maxS = round2(Number(q.maxScore) || 0);
      const exact = (maxS / totalMax) * target;
      const floored = Math.min(maxS, Math.floor(exact * 4) / 4);
      return {
        courseProcessDemoDetailId: q.courseProcessDemoDetailId || q.id || '',
        title: String(q.title || ''),
        result: false,
        maxScore: maxS,
        score: round2(floored),
        _frac: exact - floored
      };
    });

    let currentSum = round2(items.reduce((acc, it) => acc + it.score, 0));
    let rem = round2(target - currentSum);

    // Phân bổ phần dư theo bước 0.25 (ưu tiên câu có phần lẻ lớn nhất)
    let guard = 0;
    while (rem >= 0.25 && guard < 200) {
      guard++;
      const candidates = items
        .filter(it => round2(it.maxScore - it.score) >= 0.25)
        .sort((a, b) => (b._frac - a._frac) || (b.maxScore - a.maxScore));
      if (candidates.length === 0) break;
      candidates[0].score = round2(candidates[0].score + 0.25);
      candidates[0]._frac -= 0.25;
      rem = round2(rem - 0.25);
    }

    // Nếu còn phần lẻ nhỏ hơn 0.25 (ví dụ nhập 4.35)
    if (rem > 0) {
      for (const it of items) {
        const room = round2(it.maxScore - it.score);
        if (room > 0) {
          const add = Math.min(room, rem);
          it.score = round2(it.score + add);
          rem = round2(rem - add);
          if (rem <= 0) break;
        }
      }
    }

    return items.map(({ _frac, ...rest }) => rest);
  }

  function resolveFinalGradingConfig({
    scoreConfiguration = null,
    configEvaluationRank = null,
    gradingStandard = [],
    sessionNumber = 14
  } = {}) {
    let demoWeight = 0.6;
    let competencyWeight = 0.4;

    const cfgs = Array.isArray(scoreConfiguration?.configurations) ? scoreConfiguration.configurations : [];
    const targetNum = Number(sessionNumber) || 14;
    const matched = cfgs.filter(c => Number(c.sessionIndex) === targetNum || Number(c.sessionIndex) === targetNum - 1);
    if (matched.length > 0) {
      let dw = 0;
      let cw = 0;
      for (const c of matched) {
        const t = String(c.type || c.name || '').toUpperCase();
        const pct = Number(c.percentage);
        if (!Number.isFinite(pct) || pct <= 0) continue;
        const w = pct > 1 ? pct / 100 : pct;
        if (t.includes('DEMO')) dw += w;
        else if (t.includes('COMPETENCY') || t.includes('EVALUATION') || t.includes('RATE') || t.includes('FINAL')) cw += w;
      }
      if (dw > 0 && cw > 0) {
        const sum = dw + cw;
        demoWeight = round2(dw / sum);
        competencyWeight = round2(cw / sum);
      }
    }

    const evaluationRanks = (configEvaluationRank && configEvaluationRank.isCalculate !== false && Array.isArray(configEvaluationRank.evaluationRanks))
      ? configEvaluationRank.evaluationRanks
      : [];

    return {
      demoWeight,
      competencyWeight,
      evaluationRanks,
      gradingStandard: Array.isArray(gradingStandard) ? gradingStandard : []
    };
  }

  function computeFinalScores(finalData = {}, finalBundle = null, finalGradingConfig = null) {
    const templateQuestions = finalBundle?.demoConfig?.demoQuestions || [];
    let demoQuestions = [];
    if (Array.isArray(finalData.demoQuestions) && finalData.demoQuestions.length > 0) {
      demoQuestions = finalData.demoQuestions.map((q) => {
        const maxS = round2(Number(q.maxScore) || 1);
        const s = Math.max(0, Math.min(maxS, round2(Number(q.score) || 0)));
        return {
          courseProcessDemoDetailId: q.courseProcessDemoDetailId || q.id || '',
          title: String(q.title || ''),
          result: false,
          maxScore: maxS,
          score: s
        };
      });
    } else if (templateQuestions.length > 0) {
      const target = Number.isFinite(Number(finalData.demoScore)) ? Number(finalData.demoScore) : 4.5;
      demoQuestions = distributeDemoScore(target, templateQuestions);
    }

    const demoScore = demoQuestions.length > 0
      ? round2(demoQuestions.reduce((acc, q) => acc + (Number(q.score) || 0), 0))
      : round2(Number(finalData.demoScore) || 0);

    const rateGrades = (finalData && typeof finalData.rateGrades === 'object' && finalData.rateGrades) ? finalData.rateGrades : {};
    const rateAreas = finalBundle?.allFinalRateAreas || [];
    let gradeValues = [];
    if (rateAreas.length > 0) {
      gradeValues = rateAreas
        .map(a => Number(rateGrades[a.id]))
        .filter(v => Number.isFinite(v) && v >= 1 && v <= 5);
    } else {
      gradeValues = Object.values(rateGrades)
        .map(v => Number(v))
        .filter(v => Number.isFinite(v) && v >= 1 && v <= 5);
    }

    const competencyScore = gradeValues.length > 0
      ? round2(gradeValues.reduce((a, b) => a + b, 0) / gradeValues.length)
      : round2(Number(finalData.competencyScore) || 4);

    const demoWeight = Number.isFinite(Number(finalGradingConfig?.demoWeight)) ? Number(finalGradingConfig.demoWeight) : 0.6;
    const competencyWeight = Number.isFinite(Number(finalGradingConfig?.competencyWeight)) ? Number(finalGradingConfig.competencyWeight) : 0.4;
    const totalScore = round2(demoScore * demoWeight + competencyScore * competencyWeight);
    const rank = computeCheckpointRank(totalScore, finalGradingConfig);

    return {
      demoQuestions,
      demoScore,
      competencyScore,
      totalScore,
      rank
    };
  }

  function buildDemoAreaHtml(demoAreaName = 'Demo', demoScore = 0, demoQuestions = []) {
    const liHtml = (Array.isArray(demoQuestions) ? demoQuestions : [])
      .map(q => `<li>${escapeHtmlText(q.title)}: ${Number(q.score) || 0} điểm</li>`)
      .join('');
    return `<div>\n                <p>\n                  <strong>${escapeHtmlText(demoAreaName)}:</strong>\n                  <strong style='color: rgb(226, 80, 65)'> ${demoScore} điểm</strong>\n                </p>\n                <ul>\n                  ${liHtml}\n                </ul>\n            </div>`;
  }

  function buildFinalSummaryHtml({
    demoAreaName = 'Demo',
    demoScore = 0,
    demoQuestions = [],
    competencyScore = 0,
    finalEvaluationGroups = [],
    rateGrades = {},
    areaContents = {},
    fallbackContentText = ''
  }) {
    const demoInnerHtml = buildDemoAreaHtml(demoAreaName, demoScore, demoQuestions);
    const groupsHtml = (Array.isArray(finalEvaluationGroups) ? finalEvaluationGroups : []).map((grp) => {
      const areaListsHtml = (Array.isArray(grp.areas) ? grp.areas : []).map((area) => {
        if (isFinalContentArea(area)) {
          const rawText = String(
            (areaContents && areaContents[area.id] !== undefined ? areaContents[area.id] : fallbackContentText) || ''
          ).trim();
          const contentHtml = toHtmlParagraphs(rawText || '.');
          return `<ul><span style="color:rgb(0, 0, 0)"><li data-list='bullet' class='ql-indent-2'>\n                        <span class='ql-ui'></span>${contentHtml}</li></span></ul>`;
        }
        const grade = Number(rateGrades[area.id]) || 4;
        const sampleText = extractRateSampleContent(area, grade);
        const lines = String(sampleText || '')
          .split(/\r?\n/)
          .map(l => l.replace(/^\s*[-•*]\s*/, '').trim())
          .filter(Boolean);
        if (lines.length === 0) return '';
        const itemsHtml = lines
          .map(line => `<li data-list='bullet' class='ql-indent-2'>\n                        <span class='ql-ui'></span>${escapeHtmlText(line)}</li>`)
          .join('');
        return `<ul><span style="color:rgb(0, 0, 0)">${itemsHtml}</span></ul>`;
      }).filter(Boolean).join('');

      return `<li data-list="bullet" style="list-style-type:circle"><span class="ql-ui"></span><strong style="color:rgb(226, 80, 65)"></strong><strong style="color:rgb(0, 0, 0)">${escapeHtmlText(grp.title)}: </strong>${areaListsHtml}</li>`;
    }).join('');

    return `<div style="list-style-type:circle"><p><strong style="color:rgb(0, 0, 0)">Điểm Demo</strong><span style="color:rgb(0, 0, 0)">: </span><strong style="color:rgb(226, 80, 65)">${demoScore} điểm</strong></p><ul><li data-list="bullet"><span class="ql-ui"></span><span style="color:rgb(0, 0, 0)">${demoInnerHtml}</span></li></ul><p><strong style="color:rgb(0, 0, 0)">Điểm năng lực: </strong><strong style="color:rgb(226, 80, 65)">${competencyScore} điểm</strong></p><ul>${groupsHtml}</ul></div>`;
  }

  function renderStudentLetterHtml(sourceContent = '', macros = []) {
    let html = String(sourceContent || '');
    for (const m of (Array.isArray(macros) ? macros : [])) {
      if (!m || !m.key) continue;
      html = html.split(String(m.key)).join(String(m.value ?? ''));
    }
    return html;
  }

  function extractLetterFieldsFromMacros(macros = []) {
    const map = {};
    for (const m of (Array.isArray(macros) ? macros : [])) {
      if (m && m.key) map[m.key] = String(m.value || '');
    }
    return {
      learnedFromMindx: stripHtmlToText(map['@learnedFromMindx'] || ''),
      suggestionsFromMindx: stripHtmlToText(map['@suggestionsFromMindx'] || ''),
      futureDirection: stripHtmlToText(map['@futureDirection'] || '')
    };
  }

  function isRobogenCourse(...texts) {
    const combined = texts.map(t => String(t || '')).join(' ').toUpperCase();
    return /ROBOGEN/.test(combined) || /(?:^|[^A-Z])ROG(?:\d|[^A-Z]|$)/.test(combined);
  }

  function isCheckpointSession(classCode = '', sessionNumber = null, courseName = '') {
    const upper = String(classCode || '').toUpperCase();
    const sNum = Number(sessionNumber);
    if (!Number.isFinite(sNum)) return false;
    // ROBOGEN: Checkpoint ở Buổi 5 và Buổi 9 (khác các khóa Robotics còn lại là Buổi 4, 8)
    if (isRobogenCourse(classCode, courseName)) return sNum === 5 || sNum === 9;
    const isRob = upper.includes('ROB') || /(?:^|[-_])(ROBOGEN|ROG|KINDB|KINDA|KINDI|KIND|PREB|PREA|PREI|ARMB|ARMA|ARMI|SEMIB|SEMIA|SEMII|PRE|ARM|SEMI)(?:\d|[-_]|$)/.test(upper);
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
  const COMMENTED_STATUSES = new Set([
    'COMMENTED',
    'APPROVED',
    'SENT',
    'DONE',
    'COMPLETED',
    'REVIEWED'
  ]);
  const SENT_STATUSES = new Set([
    'SENT',
    'SUCCESS',
    'APPROVED',
    'COMMENTED',
    'COMPLETED'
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

  function hasAttendanceCommented(att = {}, makeupByStudentId = null) {
    if (!att || typeof att !== 'object') return false;
    if (stripHtmlToText(att.comment || '').trim().length > 0) return true;
    if (Array.isArray(att.commentByAreas) && att.commentByAreas.some(a => stripHtmlToText(a?.content || '').trim().length > 0)) {
      return true;
    }
    const cStatus = String(att.commentStatus?.status || '').trim().toUpperCase();
    if (cStatus && COMMENTED_STATUSES.has(cStatus)) return true;
    const sStatus = String(att.sendCommentStatus || '').trim().toUpperCase();
    if (sStatus && SENT_STATUSES.has(sStatus)) return true;
    const stId = String(att.student?.id || att.studentId || '').trim();
    if (stId && makeupByStudentId instanceof Map) {
      const mk = makeupByStudentId.get(stId);
      if (mk && stripHtmlToText(mk.content || '').trim().length > 0) return true;
    }
    return false;
  }

  function getSlotCommentStats(slot = {}, inactiveStudentIds = null, makeupByStudentId = null, options = {}) {
    const isCheckpoint = Boolean(options && options.isCheckpoint);
    const att = Array.isArray(slot?.studentAttendance) ? slot.studentAttendance : [];
    const totalCount = att.length;
    if (totalCount === 0) {
      return { hasAttendance: false, totalCount: 0, nonAbsentCount: 0, commentedCount: 0, missingCount: 0, isDone: false };
    }

    const activeEntries = [];
    for (const a of att) {
      if (!a || typeof a !== 'object') continue;
      const stId = String(a.student?.id || a.studentId || '').trim();
      const commented = hasAttendanceCommented(a, makeupByStudentId);
      if (stId && inactiveStudentIds instanceof Set && inactiveStudentIds.has(stId) && !commented) {
        continue;
      }
      const mappedAtt = mapAttendanceStatus(a.status);
      // Ở buổi Checkpoint (ROB B4/B8, C4K B5/B9): vắng (có phép hay không phép) hay có mặt ĐỀU bắt buộc nhập
      if (!isCheckpoint && mappedAtt === 'ABSENT' && !commented) {
        continue;
      }
      activeEntries.push({
        att: a,
        commented,
        isPresentMarked: isCheckpoint ? true : (mappedAtt === 'ATTENDED'),
        isUnmarked: !isCheckpoint && mappedAtt === 'UNMARKED'
      });
    }

    const markedPresent = activeEntries.filter(x => x.isPresentMarked);
    const markedPresentMissing = markedPresent.filter(x => !x.commented).length;
    const markedPresentDone = markedPresent.filter(x => x.commented).length;

    // Nếu mọi học viên Có mặt/Đi trễ đều đã được fill nhận xét đầy đủ, bỏ qua các dòng UNMARKED (chưa điểm danh) chưa có nhận xét
    const scopedEntries = (!isCheckpoint && markedPresent.length > 0 && markedPresentDone > 0 && markedPresentMissing === 0)
      ? activeEntries.filter(x => !(x.isUnmarked && !x.commented))
      : activeEntries;

    const commentedCount = scopedEntries.filter(x => x.commented).length;
    const missingCount = Math.max(0, scopedEntries.length - commentedCount);
    return {
      hasAttendance: true,
      totalCount,
      nonAbsentCount: scopedEntries.length,
      commentedCount,
      missingCount,
      isDone: missingCount === 0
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
        stats: getSlotCommentStats(slot, inactiveStudentIds, null, { isCheckpoint: isCp })
      };
    });

    const isSupply = Boolean(roleInfo && roleInfo.isSupply);
    const activeSupplyList = (isSupply && Array.isArray(roleInfo.activeSupplySessions) && roleInfo.activeSupplySessions.length > 0)
      ? roleInfo.activeSupplySessions
      : (isSupply && Array.isArray(roleInfo.supplySessions) ? roleInfo.supplySessions : []);
    const supplySet = new Set(activeSupplyList.map(n => Number(n)));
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

    const hasEnrolledStudents = Array.isArray(cls?.students)
      ? cls.students.some(s => s && s.activeInClass !== false)
      : false;

    const recentWindowStart = nowMs - FINISHED_CLASS_GRACE_MS;
    const undonePendingInWindow = [];
    const undoneOverdueInWindow = [];
    let latestFinishedSlot = null;
    let ongoingSlot = null;
    let nextUpcomingSlot = null;

    for (const item of scopedSlots) {
      const { startMs, endMs } = item.timing;
      if (!Number.isFinite(endMs)) continue;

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
        if (endMs >= recentWindowStart) {
          const needsComment = item.stats.hasAttendance
            ? !item.stats.isDone
            : hasEnrolledStudents;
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
      commentStatus
    };
  }

  function resolveClassFinishTimeMs(cls = {}) {
    const slots = sortAndNormalizeSlots(cls?.slots || []);
    const count = Number(cls?.numberOfSessions) || 14;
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
    return finish <= nowMs && nowMs < finish + FINISHED_CLASS_GRACE_MS;
  }

  function isCurrentClass(cls, nowMs) {
    const status = String(cls?.status || cls?.statusText || '').trim();
    if (/^(finished|completed|đã kết thúc|hoàn thành)$/i.test(status)) return isFinishedWithinGrace(cls, nowMs);
    if (!/^(running|đang diễn ra)$/i.test(status)) return false;
    const first = sortAndNormalizeSlots(cls.slots || []).find(s => s.sessionNumber === 1);
    const firstStart = first && resolveSlotTiming(first.slot, cls.scheduleSettings, cls.sessionHour).startMs;
    const start = Number.isFinite(firstStart) ? firstStart : Date.parse(cls.startDate);
    if (start > nowMs) return false;
    const finish = resolveClassFinishTimeMs(cls);
    return !Number.isFinite(finish) || nowMs < finish + FINISHED_CLASS_GRACE_MS;
  }

  function collectPendingRows(cls, role, nowMs) {
    if (!Array.isArray(cls.slots) || !cls.slots.length) throw new Error('LMS thiếu danh sách buổi học.');
    const inactive = getInactiveStudentIdSet(cls);
    const rows = [];
    for (const { slot, sessionNumber } of sortAndNormalizeSlots(cls.slots)) {
      if (role.isSupply ? !(role.activeSupplySessions || role.supplySessions).includes(sessionNumber) : role.otherSupplySessions.includes(sessionNumber)) continue;
      const { endMs } = resolveSlotTiming(slot, cls.scheduleSettings, cls.sessionHour);
      if (!Number.isFinite(endMs)) throw new Error('LMS thiếu giờ học.');
      if (endMs > nowMs) continue;
      if (!Array.isArray(slot.studentAttendance)) throw new Error('LMS thiếu dữ liệu điểm danh.');
      const stats = getSlotCommentStats(slot, inactive, null, {
        isCheckpoint: isCheckpointSession(cls.name, sessionNumber, cls.course?.name)
      });
      if (!stats.hasAttendance && cls.students?.some(s => s && s.activeInClass !== false)) {
        rows.push({ code: cls.name || cls.classCode, sessionNumber, endMs, supply: role.isSupply,
          done: 0, total: 0, unmarked: true });
      }
      if (stats.missingCount > 0) rows.push({
        code: cls.name || cls.classCode, sessionNumber, endMs, supply: role.isSupply,
        done: stats.commentedCount, total: stats.nonAbsentCount
      });
    }
    return rows;
  }

  function isSlotCommentDone(slot, inactiveStudentIds = null, options = {}) {
    const stats = getSlotCommentStats(slot, inactiveStudentIds, null, options);
    return Boolean(stats.hasAttendance && stats.isDone && stats.commentedCount > 0);
  }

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
    const freshAuth = (await getStoredAuth()) || auth;
    const fallback = await getFallbackIdentityFromStorage();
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
        isSupply: false,
        isLec: true,
        supplySessions: [],
        activeSupplySessions: [],
        otherSupplySessions: Array.from(otherSet).sort((a, b) => a - b),
        otherSupplyBySession: otherMap,
        supplyUnassignedSlots: false,
        isSupplyCompleted: false,
        supplyExpiryMs: null,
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

        let attMatch = false;
        if (slotMeExplicitLec) {
          myExplicitLecSlots.push({ sessionNumber, slot });
        } else if (slotMeExplicitSupply) {
          myExplicitSupplySlots.push({ sessionNumber, slot });
        } else if (slotMeAmbiguous) {
          myAmbiguousSlots.push({ sessionNumber, slot });
        } else if (!slotMeMatched && Array.isArray(slot && slot.teacherAttendance)) {
          attMatch = slot.teacherAttendance.some(ta => ta && isCurrentTeacherMatch(ta.teacher, authInfo));
          if (attMatch) {
            matchedCount++;
            attendanceOnlySlots.push({ sessionNumber, slot });
          }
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
      return buildLecResult(otherSupplySlotEntries);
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
        taught.every(({ slot }) => {
          const active = (slot.teachers || []).filter(t => t && t.isActive !== false);
          return active.length === 1 && classifyTeacherRole(getTeacherRoleText(active[0])) === 'LEC'
            && slot.teacherAttendance.length === 1;
        })) {
      return buildLecResult(otherSupplySlotEntries);
    }
    if (!isConfirmedSupply) {
      return buildLecResult(otherSupplySlotEntries, { roleResolved: false, needsRoleHydration: true });
    }
    return buildSupplyRoleFromAssignedSlots(cls, assignedSlots, nowMs);
  }

  function getSupplyDeadlines(cls, assignments) {
    const deadlines = {};
    for (const { slot, sessionNumber } of assignments) {
      const { endMs } = resolveSlotTiming(slot, cls.scheduleSettings, cls.sessionHour);
      if (Number.isFinite(endMs)) deadlines[sessionNumber] = endMs + FINISHED_CLASS_GRACE_MS;
    }
    return deadlines;
  }

  function buildSupplyRoleFromAssignedSlots(cls, assignedSlots = [], nowMs = Date.now()) {
    const uniqueSessions = Array.from(new Set(assignedSlots.map(x => x.sessionNumber))).sort((a, b) => a - b);
    const supplyDeadlines = getSupplyDeadlines(cls, assignedSlots);
    const activeSupplySessions = uniqueSessions.filter(n => !supplyDeadlines[n] || nowMs < supplyDeadlines[n]);
    const inactive = getInactiveStudentIdSet(cls);
    const filledSupplySessions = assignedSlots
      .filter(({ slot, sessionNumber }) => isSlotCommentDone(slot, inactive, {
        isCheckpoint: isCheckpointSession(cls.name, sessionNumber, cls.course?.name)
      }))
      .map(item => item.sessionNumber);

    return {
      roleType: 'SUPPLY',
      isSupply: true,
      isLec: false,
      supplySessions: uniqueSessions,
      activeSupplySessions,
      supplyDeadlines,
      filledSupplySessions,
      otherSupplySessions: [],
      otherSupplyBySession: {},
      supplyUnassignedSlots: assignedSlots.length === 0,
      isSupplyCompleted: uniqueSessions.length > 0 && !activeSupplySessions.length,
      supplyExpiryMs: activeSupplySessions.length && activeSupplySessions.every(n => supplyDeadlines[n])
        ? Math.max(...activeSupplySessions.map(n => supplyDeadlines[n])) : null,
      roleResolved: true,
      needsRoleHydration: assignedSlots.length === 0
    };
  }

  async function fetchClassByIdWithFallback(queries, classId, token) {
    try {
      return await graphqlRequest(
        LMS_GRAPHQL_URL,
        'GetClassById',
        { id: classId },
        queries.GET_CLASS_BY_ID_QUERY,
        { token }
      );
    } catch (err) {
      const msg = String(err?.message || '');
      if (queries.GET_CLASS_BY_ID_QUERY_BASE && /cannot query field|unknown argument|validation/i.test(msg)) {
        return await graphqlRequest(
          LMS_GRAPHQL_URL,
          'GetClassById',
          { id: classId },
          queries.GET_CLASS_BY_ID_QUERY_BASE,
          { token }
        );
      }
      throw err;
    }
  }

  async function fetchClassesPageWithFallback(queries, variables, token) {
    const queryChain = [
      queries.GET_CLASSES_QUERY,
      queries.GET_CLASSES_QUERY_BASE,
      queries.GET_CLASSES_QUERY_MINIMAL
    ].filter(Boolean);

    let lastErr = null;
    for (let i = 0; i < queryChain.length; i++) {
      try {
        return await graphqlRequest(
          LMS_GRAPHQL_URL,
          'GetClasses',
          variables,
          queryChain[i],
          { token }
        );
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
      isSupply: roleInfo.isSupply,
      isLec: roleInfo.isLec,
      isOtherTeacherClass: Boolean(roleInfo.isOtherTeacherClass),
      roleResolved: roleInfo.roleResolved !== false,
      supplySessions: roleInfo.supplySessions,
      activeSupplySessions: roleInfo.activeSupplySessions,
      supplyDeadlines: roleInfo.supplyDeadlines,
      filledSupplySessions: roleInfo.filledSupplySessions || [],
      otherSupplySessions: roleInfo.otherSupplySessions,
      otherSupplyBySession: roleInfo.otherSupplyBySession,
      supplyUnassignedSlots: roleInfo.supplyUnassignedSlots,
      isSupplyCompleted: roleInfo.isSupplyCompleted,
      supplyExpiryMs: roleInfo.supplyExpiryMs,
      weekdayOrder: scheduleInfo.weekdayOrder,
      weekdayLabel: scheduleInfo.weekdayLabel,
      startMinutes: scheduleInfo.startMinutes,
      endMinutes: scheduleInfo.endMinutes,
      timeRangeText: scheduleInfo.timeRangeText,
      scheduleLabel,
      commentStatus: scheduleInfo.commentStatus,
      title: courseName ? `${cleanCode} — ${courseName}` : cleanCode,
      className: courseName ? `${cleanCode} — ${courseName}` : cleanCode,
      scheduleText: scheduleLabel ? `${scheduleLabel} | Mã: ${cleanCode}` : (cls.scheduleText || `Mã: ${cleanCode}`),
      statusText,
      endDate: cls.endDate || (Number.isNaN(finishTimeMs) ? null : new Date(finishTimeMs).toISOString()),
      classExpiryMs: Number.isFinite(finishTimeMs) ? finishTimeMs + FINISHED_CLASS_GRACE_MS : null,
      _rawFinishTimeMs: finishTimeMs,
      _rawCls: cls,
      numberOfSessions: cls.numberOfSessions || (Array.isArray(cls.slots) ? cls.slots.length : (cls.numberOfSessions || 14))
    };
  }

  function shouldIncludeClassInStatusFilter(c, rawCls, status = 'running', nowMs = Date.now()) {
    if (c.roleResolved !== true || c.isOtherTeacherClass) return false;
    if (c.isSupply ? c.isSupplyCompleted || !c.supplySessions?.length : c.isLec !== true) return false;
    if (!status || status === 'all') return true;
    if (!rawCls && c.classExpiryMs) return nowMs < c.classExpiryMs;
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
      const needsHydrate = c.roleResolved === false || (c.isSupply === true && c.isSupplyCompleted === undefined);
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
        const res = await fetchClassByIdWithFallback(queries, cid, auth.token);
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

  async function scanClasses({ status = 'running', search = '', now = Date.now(), report = null } = {}) {
    const auth = await getValidAuth();
    const queries = getQueries();
    const teacherAuthInfo = await buildTeacherAuthInfo(auth);
    let teacherId = teacherAuthInfo.teacherId;
    const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();

    const itemsPerPage = 100;
    const maxPages = 50;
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

        const pageRes = await fetchClassesPageWithFallback(queries, variables, auth.token);
        if (!Array.isArray(pageRes?.classes?.data)) throw new Error('Thiếu dữ liệu lớp.');
        const pageData = pageRes.classes.data;
        const before = seenIds.size;
        for (const item of pageData) {
          if (!item) continue;
          const itemId = item.id || item._id || item.name;
          if (!itemId || seenIds.has(itemId)) continue;
          seenIds.add(itemId);
          // Không giữ dữ liệu học viên của lớp cũ trong các trang kết quả tiếp theo.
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
          const detailRes = await fetchClassByIdWithFallback(queries, cls.id, auth.token);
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
          if (report) throw error;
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
      return buildScannedClassItem(cls, roleInfo, scheduleInfo);
    });

    const filtered = mapped
      .filter(c => shouldIncludeClassInStatusFilter(c, c._rawCls, status, nowMs))
      .map(({ _rawCls, _rawFinishTimeMs, ...rest }) => rest);

    const teacherKey = String(teacherId || teacherAuthInfo.userId || teacherAuthInfo.email || '').trim();
    if (report) {
      const rows = mapped.filter(c => shouldIncludeClassInStatusFilter(c, c._rawCls, status, nowMs))
        .filter(c => c.isSupply ? report.supply : report.lec)
        .flatMap(c => collectPendingRows(c._rawCls, c, nowMs).map(row => ({
          ...row,
          completionKey: row.supply && !c.supplyDeadlines?.[row.sessionNumber] ? 'mindx_supply_done_' +
            JSON.stringify([teacherKey, c.classId || c.classCode, row.sessionNumber]) : null
        })));
      const keys = rows.map(row => row.supply && row.completionKey).filter(Boolean);
      const saved = keys.length ? await getSessionStorageArea().get(keys) : {};
      const pending = rows.filter(row => !row.completionKey || !saved[row.completionKey] ||
        nowMs < saved[row.completionKey] + FINISHED_CLASS_GRACE_MS);
      return { success: true, rows: pending.map(({ completionKey, ...row }) => row), teacherKey };
    }
    // Reuse only complete schedules. The UI still loads full details before editing.
    const sessionLists = [];
    const included = new Set(filtered.map(c => c.classId));
    for (const item of mapped) {
      const cls = item._rawCls;
      if (!included.has(item.classId) || !cls.slots?.length ||
          !cls.slots.every(s => s?._id && s.date && Array.isArray(s.studentAttendance))) continue;
      const sessions = mapSessionList(cls, item, nowMs, sortAndNormalizeSlots(cls.slots), cls.course?.name, item.classId);
      sessionLists.push({ classId: item.classId, sessions });
    }
    verifyContext({ owner: auth.userId || auth.teacherId }, {}, await getValidAuth());
    return { success: true, classes: filtered, teacherKey, sessionLists };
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
    const activeSupplySet = new Set(
      roleInfoForClass.isSupply && Array.isArray(roleInfoForClass.activeSupplySessions)
        ? roleInfoForClass.activeSupplySessions.map(n => Number(n))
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
      const stats = getSlotCommentStats(slot, inactiveStudentIds, null, { isCheckpoint: isCp });
      const hasAttendance = stats.hasAttendance;
      const slotTime = slot.date ? new Date(slot.date).getTime() : 0;
      const isAvailable = Boolean(hasAttendance || slot.summary || (slotTime > 0 && slotTime <= now));
      const isCompleted = Boolean(hasAttendance && stats.isDone && (stats.nonAbsentCount > 0 || stats.totalCount > 0));
      const isMySupplySlot = Boolean(roleInfoForClass.isSupply && supplySessionSet.has(Number(sessionNumber)));
      const isExpiredSupplySlot = Boolean(isMySupplySlot && activeSupplySet.size > 0 && !activeSupplySet.has(Number(sessionNumber)));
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
        isExpiredSupplySlot,
        taughtByOtherSupply,
        otherSupplyTeacherName,
        title: `Buổi ${sessionNumber}${dateStr ? ` (${dateStr})` : ''}`,
        subtext: dateStr ? `Buổi ${sessionNumber} | Ngày ${dateStr}` : `Buổi ${sessionNumber} | Sẵn sàng điểm danh & nhận xét`,
        isAvailable,
        hasAttendance,
        isCompleted,
        missingCount: stats.missingCount,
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
    if (!ctx || (ctx.owner && ctx.owner !== (auth.userId || auth.teacherId)) ||
        (expected.classId && expected.classId !== ctx.classId) ||
        (expected.sessionNumber && Number(expected.sessionNumber) !== Number(ctx.sessionNumber)) ||
        (expected.slotId && expected.slotId !== ctx.slotId)) throw contextError();
  }

  async function readClassBatch(ids) {
    const auth = await getValidAuth();
    const results = await mapWithConcurrency([...new Set(ids)], 3, async classId => {
      try {
        const { sessions } = await selectClassAndScanSessions(classId, null, { readOnly: true });
        return { classId, sessions };
      } catch (err) {
        return { classId, error: err.message };
      }
    });
    verifyContext({ owner: auth.userId || auth.teacherId }, {}, await getValidAuth());
    return results;
  }

  async function selectClassAndScanSessions(classId, knownRoleMeta = null, { readOnly = false, rosterSession = null, progress = null } = {}) {
    const epoch = readOnly ? classEpoch : ++classEpoch;
    if (!readOnly) sessionEpoch++;
    if (!classId) throw new Error('Class ID không được để trống.');
    const auth = await getValidAuth();
    const queries = getQueries();

    let data;
    try {
      data = await graphqlRequest(
        LMS_GRAPHQL_URL,
        'GetClassById',
        { id: classId },
        queries.GET_CLASS_BY_ID_QUERY,
        { token: auth.token }
      );
    } catch (err) {
      const msg = String(err?.message || '');
      if (queries.GET_CLASS_BY_ID_QUERY_BASE && /cannot query field|unknown argument|validation/i.test(msg)) {
        data = await graphqlRequest(
          LMS_GRAPHQL_URL,
          'GetClassById',
          { id: classId },
          queries.GET_CLASS_BY_ID_QUERY_BASE,
          { token: auth.token }
        );
      } else {
        throw err;
      }
    }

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
      const sid = progress.studentId;
      if (!owner || owner !== progress.teacherKey || cls.id !== classId || !sid ||
          !selected || !progress.slotId || !selected.slot.studentAttendance?.some(a=>a.student?.id === sid) ||
          !role.isLec || role.isSupply || !shouldIncludeClassInStatusFilter(role,cls) ||
          role.otherSupplySessions?.includes(selected.sessionNumber)) throw contextError();
      const rows = [];
      for (const {slot,sessionNumber} of slots) {
        if (role.otherSupplySessions?.includes(sessionNumber)) continue;
        const att = slot.studentAttendance?.find(a=>a.student?.id === sid);
        if (!att) continue;
        const start = resolveSlotTiming(slot,cls.scheduleSettings,cls.sessionHour).startMs;
        if (!(start > 0 && start <= Date.now())) continue;
        const comment = stripHtmlToText(att.comment || '').trim() ||
          (att.commentByAreas || []).filter(a=>a?.content && !/survey/i.test(a.type || ''))
            .map(a=>stripHtmlToText(a.content)).join(' ').trim();
        rows.push({sessionNumber,start,comment,absent:mapAttendanceStatus(att.status)==='ABSENT'});
      }
      verifyContext({owner:auth.userId || auth.teacherId},{},await getValidAuth());
      return {success:true,rows};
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
      activeSupplySessions: [],
      otherSupplySessions: [],
      otherSupplyBySession: {},
      supplyUnassignedSlots: false,
      isSupplyCompleted: false,
      supplyExpiryMs: null
    };
    try {
      const teacherAuthInfo = await buildTeacherAuthInfo(auth);
      roleInfoForClass = analyzeClassTeacherRole(cls, teacherAuthInfo, now);
    } catch (_) {}

    // Bảo toàn ngữ cảnh Supply đã nhận diện từ scanClasses nếu GetClassById thiếu trường phân vai
    if (knownRoleMeta && typeof knownRoleMeta === 'object' && knownRoleMeta.isSupply && !roleInfoForClass.isSupply) {
      const knownSupList = Array.isArray(knownRoleMeta.supplySessions) ? knownRoleMeta.supplySessions.map(n => Number(n)).filter(Number.isFinite) : [];
      const knownActiveList = Array.isArray(knownRoleMeta.activeSupplySessions) && knownRoleMeta.activeSupplySessions.length > 0
        ? knownRoleMeta.activeSupplySessions.map(n => Number(n)).filter(Number.isFinite)
        : knownSupList;
      roleInfoForClass = {
        ...roleInfoForClass,
        roleType: 'SUPPLY',
        isSupply: true,
        isLec: false,
        supplySessions: knownSupList,
        activeSupplySessions: knownActiveList,
        otherSupplySessions: [],
        otherSupplyBySession: {},
        supplyUnassignedSlots: knownSupList.length === 0,
        isSupplyCompleted: Boolean(knownRoleMeta.isSupplyCompleted),
        supplyExpiryMs: knownRoleMeta.supplyExpiryMs ?? null
      };
    }

    const sessions = mapSessionList(cls, roleInfoForClass, now, normalizedSlots, courseName, classId);
    const scheduleMeta = analyzeClassScheduleAndDeadline(cls, roleInfoForClass, now);
    scheduleMeta.roleType = roleInfoForClass.roleType;
    scheduleMeta.isSupply = roleInfoForClass.isSupply;
    scheduleMeta.isLec = roleInfoForClass.isLec;
    scheduleMeta.supplySessions = roleInfoForClass.supplySessions;
    scheduleMeta.activeSupplySessions = roleInfoForClass.activeSupplySessions;
    scheduleMeta.otherSupplySessions = roleInfoForClass.otherSupplySessions;
    scheduleMeta.otherSupplyBySession = roleInfoForClass.otherSupplyBySession;
    scheduleMeta.supplyUnassignedSlots = roleInfoForClass.supplyUnassignedSlots;
    scheduleMeta.isSupplyCompleted = roleInfoForClass.isSupplyCompleted;
    scheduleMeta.supplyExpiryMs = roleInfoForClass.supplyExpiryMs;

    localClass.mappedSessions = sessions;
    localClass.classMeta = scheduleMeta;
    verifyContext(localClass, {}, await getValidAuth());
    if (readOnly && rosterSession) return selectSessionAndReadData(rosterSession, { classId }, localClass);
    if (!readOnly) {
      if (epoch !== classEpoch) throw contextError();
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
    if (clsCtx) verifyContext(clsCtx, expected, await getValidAuth());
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
    const clsCtx = detached || await ensureClassContext();
    if (clsCtx || expected.classId) verifyContext(clsCtx, { classId: expected.classId }, await getValidAuth());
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
      ).catch(() => ({ findAllWithClass: [] })),
      isStudentWork && queries.FIND_ALL_STUDENT_WORKS_QUERY
        ? graphqlRequest(
            LMS_GRAPHQL_URL,
            'findAllStudentWorks',
            { classSessionId: slot._id, classId: clsCtx.classId },
            queries.FIND_ALL_STUDENT_WORKS_QUERY,
            { token: auth.token }
          ).catch(() => ({ findAllStudentWorks: { data: [] } }))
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
          ).catch(() => ({ emailTemplates: { data: [] } }))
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
      await Promise.all(
        rawAttendances.map(async (att) => {
          const sid = att?.student?.id;
          if (!sid) return;
          const letterRes = await graphqlRequest(
            LMS_GRAPHQL_URL,
            'FindOneByCriteria',
            { payload: { classId_equals: clsCtx.classId, studentId_equals: sid } },
            queries.FIND_ONE_STUDENT_LETTER_QUERY,
            { token: auth.token }
          ).catch(() => ({ findOneByCriteria: null }));
          const letter = letterRes?.findOneByCriteria || null;
          if (letter) {
            studentLettersByStudentId.set(sid, letter);
          }
        })
      );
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
            if (Number(a.grade) > 0) rateGrades[a.commentAreaId] = Number(a.grade);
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
        name: stName,
        studentName: stName,
        attendanceStatus: attStatus,
        attendance: attStatus === 'ABSENT' ? 'ABSENT' : 'PRESENT',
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
    verifyContext(localSession, expected, await getValidAuth());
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
    if (sessCtx) verifyContext(sessCtx, expected, await getValidAuth());
    if (!sessCtx) {
      const err = new Error('Chưa chọn buổi học.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }
    return { success: true, summary: sessCtx.summary || '' };
  }

  async function getCachedStudentsFromContext(expected = {}) {
    const sessCtx = await ensureSessionContext();
    if (sessCtx) verifyContext(sessCtx, expected, await getValidAuth());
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

  async function saveSummary({ content, expected = {} }) {
    const sessCtx = await ensureSessionContext();
    if (!sessCtx) {
      const err = new Error('Chưa có ngữ cảnh buổi học để lưu Summary.');
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }
    const auth = await getValidAuth();
    const queries = getQueries();

    verifyContext(sessCtx, expected, auth);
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

  async function hydrateFinalSchemaOnceIfMissing(sessCtx, auth) {
    if (!sessCtx || sessCtx.finalBundle || sessCtx._hydratedFinalSchema || !sessCtx.classId) {
      return;
    }
    sessCtx._hydratedFinalSchema = true;
    sessCtx.finalSchemaLoaded = true;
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
    } catch (_) {}
  }

  async function saveFinalCommentGraphql(sessCtx, st, { finalData = null, studentLetter = null, rating = 'Khá', commentText = '' } = {}, auth) {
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

    await graphqlRequest(
      LMS_GRAPHQL_URL,
      'UpdateSlotComment',
      { payload: slotPayload },
      queries.UPDATE_SLOT_COMMENT_MUTATION,
      { token: auth.token }
    );

    // Cập nhật hoặc tạo mới Thư từ MindX (StudentLetters update / create)
    let letterSaved = false;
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
      ).catch(() => ({ findOneByCriteria: null }));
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
      ).catch(() => ({ emailTemplates: { data: [] } }));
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
        await graphqlRequest(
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
        letterId = createRes?.studentLetters?.create?.id || letterId;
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
      status: 'VERIFIED',
      studentName: st.studentName,
      letterSaved,
      finalSummary: {
        demoScore: scores.demoScore,
        competencyScore: scores.competencyScore,
        totalScore: scores.totalScore,
        rank: scores.rank
      },
      message: `Đã lưu điểm Final cho ${st.studentName} (${scores.totalScore}/5 • Rank ${scores.rank})${letterSaved ? ' + Thư từ MindX' : ''}.`
    };
  }

  async function saveSingleComment({ expected = {}, studentName, studentId, commentText, rating = 'Khá', checkpointData = null, finalData = null, studentLetter = null }) {
    const sessCtx = await ensureSessionContext();
    if (!sessCtx) {
      const err = new Error('Chưa có ngữ cảnh buổi học để lưu nhận xét.');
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

    if (!st || !st.studentAttendanceId || !st.studentId) {
      const err = new Error(`Không tìm thấy thông tin học viên "${studentName}" trong buổi ${sessCtx.sessionNumber}.`);
      err.errorCode = 'GRAPHQL_ERROR';
      throw err;
    }

    const isCp = isCheckpointSession(sessCtx.classCode, sessCtx.sessionNumber, sessCtx.courseName);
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
      return await saveFinalCommentGraphql(sessCtx, st, { finalData, studentLetter, rating, commentText }, auth);
    }

    // Luồng buổi Checkpoint (ROB 4, 8 và C4K 5, 9): 100% GraphQL API (FindOneStudentCheckpoint -> UpdateSlotComment)
    if (isCp) {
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
      ).catch(() => ({ findAllStudentWorks: { data: [] } }));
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
      savedWork = res?.studentWorks?.update || { ...existingWork, latestData };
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
      savedWork = res?.studentWorks?.create || { ...createPayload, status: 'PENDING' };
    }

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

  function resetContexts() {
    classEpoch++;
    sessionEpoch++;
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
    analyzeClassTeacherRole,
    analyzeClassScheduleAndDeadline,
    isCurrentClass,
    collectPendingRows,
    getSupplyDeadlines,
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
