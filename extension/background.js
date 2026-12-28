/**
 * Extension Service Worker (background.js)
 * Mở index.html khi click icon extension và điều phối các lệnh tới MindX LMS
 * Đọc lớp/buổi và lưu nhận xét bằng GraphQL; tab LMS chỉ phục vụ kết nối lần đầu và tương thích danh sách lớp.
 */

if (typeof importScripts === 'function') {
  try {
    importScripts('lmsQueries.js', 'auth/sessionManager.js', 'api/graphqlClient.js', 'domain/grading.js', 'domain/schedule.js', 'domain/teacherRole.js', 'lmsApiClient.js', 'services/fillJournal.js', 'services/commentService.js', 'reportTemplate.js', 'weeklyReport.js');
  } catch (error) {
    console.error('Không nạp được module nền của Hub', error.message);
  }
}

const LMS_CLASSES_URL = 'https://lms.mindx.edu.vn/admin/classes';
const LMS_LOGIN_URL = 'https://base.mindx.edu.vn/login?callbackUrl=https://lms.mindx.edu.vn/admin/classes';
const LOG_STORAGE_KEY = 'mindx_automation_logs';
const STATE_STORAGE_KEY = 'mindx_automation_state';

// Phiên LMS và cấu hình chỉ dành cho các trang extension tin cậy và Service Worker.
chrome.storage?.local?.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});

function formatLogTime() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

async function appendLog(level, message) {
  try {
    const data = await chrome.storage.local.get(LOG_STORAGE_KEY);
    const logs = Array.isArray(data[LOG_STORAGE_KEY]) ? data[LOG_STORAGE_KEY] : [];
    logs.push({ time: formatLogTime(), level, message: String(message || '') });
    if (logs.length > 150) logs.splice(0, logs.length - 150);
    await chrome.storage.local.set({ [LOG_STORAGE_KEY]: logs });
  } catch (_) {}
}

async function getState() {
  const defaults = {
    state: 'IDLE',
    currentTask: null,
    isCancelled: false,
    progress: { current: 0, total: 0, percent: 0, currentStudent: '' },
    hasSavedSession: false,
    lastReport: null
  };
  try {
    const res = await chrome.storage.local.get(STATE_STORAGE_KEY);
    return { ...defaults, ...(res[STATE_STORAGE_KEY] || {}) };
  } catch (_) {
    return defaults;
  }
}

let stateWrites = Promise.resolve();
function setState(patch) {
  const write = stateWrites.then(() => writeState(patch));
  stateWrites = write.catch(() => {});
  return write;
}

async function writeState(patch) {
  try {
    const current = await getState();
    const next = { ...current, ...patch };
    await chrome.storage.local.set({ [STATE_STORAGE_KEY]: next });
    if (patch.state) {
      await appendLog('INFO', `[State] ${patch.state}${patch.currentTask ? ` (${patch.currentTask})` : ''}`);
    }
    return next;
  } catch (_) {
    return null;
  }
}

// Mở trang ứng dụng index.html khi click icon extension
chrome.action.onClicked.addListener(async () => {
  const appUrl = chrome.runtime.getURL('index.html');
  const existingTabs = await chrome.tabs.query({ url: appUrl });
  if (existingTabs.length > 0) {
    const tab = existingTabs[0];
    await chrome.tabs.update(tab.id, { active: true });
    if (tab.windowId) {
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    }
  } else {
    await chrome.tabs.create({ url: appUrl, active: true });
  }
});

function waitForTabLoad(tabId, timeoutMs = 30000, { expectReload = false } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let sawLoading = !expectReload;
    let spaFallbackTimer = null;

    const cleanup = () => {
      if (spaFallbackTimer) clearTimeout(spaFallbackTimer);
      chrome.tabs.onUpdated.removeListener(listener);
    };

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve(false);
      }
    }, timeoutMs);

    const listener = (id, changeInfo) => {
      if (id !== tabId) return;
      if (changeInfo.status === 'loading') {
        sawLoading = true;
        if (spaFallbackTimer) {
          clearTimeout(spaFallbackTimer);
          spaFallbackTimer = null;
        }
      }
      if (changeInfo.status === 'complete' && sawLoading) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          cleanup();
          resolve(true);
        }
      }
    };

    chrome.tabs.onUpdated.addListener(listener);

    if (expectReload) {
      // Nếu sau 2s tab không chuyển sang 'loading' (do SPA đổi query param không reload trang), tự resolve để kiểm tra Drawer
      spaFallbackTimer = setTimeout(async () => {
        if (settled || sawLoading) return;
        const tab = await chrome.tabs.get(tabId).catch(() => null);
        if (!settled && !sawLoading && tab && tab.status === 'complete') {
          settled = true;
          clearTimeout(timer);
          cleanup();
          resolve(true);
        }
      }, 2000);
    } else {
      chrome.tabs.get(tabId).then(tab => {
        if (tab && tab.status === 'complete' && !settled) {
          settled = true;
          clearTimeout(timer);
          cleanup();
          resolve(true);
        }
      }).catch(err => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          cleanup();
          reject(err);
        }
      });
    }
  });
}

async function findLmsTab() {
  const lmsTabs = await chrome.tabs.query({ url: ['https://lms.mindx.edu.vn/*', 'https://base.mindx.edu.vn/*'] });
  if (lmsTabs.length === 0) return null;
  const activeLms = lmsTabs.find(t => t.url && t.url.includes('lms.mindx.edu.vn'));
  return activeLms || lmsTabs[0];
}

async function ensureLmsTab(targetUrl = LMS_CLASSES_URL, { active = false, forceNavigate = false } = {}) {
  let tab = await findLmsTab();
  if (!tab) {
    tab = await chrome.tabs.create({ url: targetUrl, active });
    await waitForTabLoad(tab.id, 30000);
    tab = await chrome.tabs.get(tab.id);
    return tab;
  }

  if (active) {
    await chrome.tabs.update(tab.id, { active: true });
  }

  if (forceNavigate || (targetUrl && tab.url !== targetUrl && !tab.url.startsWith(targetUrl))) {
    await chrome.tabs.update(tab.id, { url: targetUrl, active: Boolean(active) });
    await waitForTabLoad(tab.id, 30000, { expectReload: true });
    tab = await chrome.tabs.get(tab.id);
  } else if (tab.status !== 'complete') {
    await waitForTabLoad(tab.id, 30000);
    tab = await chrome.tabs.get(tab.id);
  }

  return tab;
}

async function ensureScriptsInjected(tabId, url = '') {
  try {
    if (url.includes('lms.mindx.edu.vn')) {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['extension/main-world.js'],
        world: 'MAIN'
      });
    }
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['extension/content-lms.js']
    });
    await new Promise(r => setTimeout(r, 200));
  } catch (err) {
    await appendLog('WARN', `[Background] Không thể inject script vào tab ${tabId}: ${err.message}`);
  }
}

async function sendToLmsContent(tabId, payload) {
  try {
    return await chrome.tabs.sendMessage(tabId, payload);
  } catch (err) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    await ensureScriptsInjected(tabId, tab ? tab.url : '');
    return await chrome.tabs.sendMessage(tabId, payload);
  }
}

function isLoginUrl(url = '') {
  return url.includes('base.mindx.edu.vn/login') || url.includes('/login');
}

async function handleCheckSession() {
  await setState({ state: 'CHECKING_SESSION', currentTask: 'Kiểm tra phiên MindX LMS' });
  try {
    await globalThis.lmsApiClient.checkSession();
    const auth = await globalThis.lmsApiClient.getStoredAuth?.().catch(() => null);
    await setState({ state: 'IDLE', currentTask: null, hasSavedSession: true });
    return {
      success: true,
      valid: true,
      email: auth?.email || '',
      fullName: auth?.fullName || '',
      canRefresh: Boolean(auth?.firebaseRefreshToken && auth?.firebaseApiKey)
    };
  } catch (err) {
    if (err.errorCode === 'TOKEN_EXPIRED') {
      await setState({ state: 'SESSION_EXPIRED', currentTask: null, hasSavedSession: false });
      return { success: true, valid: false, reason: 'SESSION_EXPIRED' };
    }
    await setState({ state: 'IDLE', currentTask: null });
    return { success: false, errorCode: err.errorCode || 'API_ERROR', error: err.message };
  }
}

async function captureLoginSession(tabId, email = '') {
  const api = globalThis.lmsApiClient;
  if (!api) return null;
  const opts = { replaceCredentials: true };
  if (email) opts.expectedEmail = email;
  // Redirect có thể xảy ra trước khi Firebase hoàn tất ghi persistence.
  for (let i = 0; i < 10; i++) {
    const auth = await api.captureFirebaseSession(tabId, opts);
    if (auth?.firebaseRefreshToken && auth.firebaseApiKey) return auth;
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  return null;
}

async function finishLmsLogin(tab, email = '', existingCapture = null) {
  const api = globalThis.lmsApiClient;
  const captured = existingCapture || await captureLoginSession(tab.id, email);
  let auth = captured || await api?.getStoredAuth();
  const expected = String(email || '').trim().toLowerCase();
  if (auth && !auth.refreshInvalid && (!expected || !auth.email || String(auth.email).trim().toLowerCase() === expected)) {
    try {
      await api.checkSession();
      auth = await api.getStoredAuth();
    } catch (err) {
      await setState({ state: 'LOGIN_FAILED', currentTask: err.message });
      return { success: false, errorCode: err.errorCode || 'API_ERROR', error: err.message };
    }
  }
  const actualEmail = String(auth?.email || '').trim().toLowerCase();
  if (!auth || !actualEmail || (expected && actualEmail !== expected) || auth.refreshInvalid) {
    const error = expected
      ? 'Chưa xác nhận được đúng tài khoản MindX. Vui lòng hoàn tất đăng nhập LMS bằng email đã cấu hình.'
      : 'Chưa nhận được phiên đăng nhập MindX LMS. Vui lòng thử lại.';
    await setState({ state: 'LOGIN_FAILED', currentTask: error });
    return { success: false, error };
  }
  const canRefresh = Boolean(auth.firebaseRefreshToken && auth.firebaseApiKey);
  const message = canRefresh ? 'Đăng nhập MindX thành công. Có thể đóng tab LMS, MeoHub sẽ tự gia hạn phiên.'
    : 'Đăng nhập MindX thành công. Chưa đọc được thông tin gia hạn phiên, khi JWT hết hạn cần đăng nhập lại.';
  await setState({ state: 'IDLE', currentTask: null, hasSavedSession: true });
  await appendLog('INFO', `[Auth] ${message}`);
  return {
    success: true,
    message,
    canRefresh,
    email: auth.email || '',
    fullName: auth.fullName || '',
    currentUrl: tab.url
  };
}

async function handleLogin(email, password, options = {}) {
  const interactive = Boolean(options?.interactive) || (!email && !password);
  const api = globalThis.lmsApiClient;
  await api?.resumeAuthCapture();
  const configuredEmail = String(email || '').trim().toLowerCase();
  const stored = await api?.getStoredAuth();
  if (stored?.firebaseRefreshToken && (!configuredEmail || String(stored.email || '').toLowerCase() === configuredEmail)) {
    try {
      await api.checkSession();
      const fresh = await api.getStoredAuth().catch(() => stored);
      await setState({ state: 'IDLE', currentTask: null, hasSavedSession: true });
      return {
        success: true,
        canRefresh: true,
        email: fresh?.email || stored.email || '',
        fullName: fresh?.fullName || stored.fullName || '',
        message: 'Phiên MindX đang hoạt động và có thể tự gia hạn.'
      };
    } catch (err) {
      if (!['TOKEN_EXPIRED', 'AUTH_REFRESH_UNAVAILABLE'].includes(err.errorCode)) return { success: false, errorCode: err.errorCode || 'API_ERROR', error: err.message };
    }
  }
  const opened = await findLmsTab();
  if (opened?.url?.startsWith('https://lms.mindx.edu.vn/') && !isLoginUrl(opened.url)) {
    const captureOpts = configuredEmail ? { expectedEmail: configuredEmail } : { replaceCredentials: true };
    const captured = await api?.captureFirebaseSession(opened.id, captureOpts);
    if (captured?.firebaseRefreshToken && !captured.refreshInvalid) return finishLmsLogin(opened, configuredEmail, captured);
  }
  if (interactive) {
    await setState({ state: 'LOGIN', currentTask: 'Chờ đăng nhập trên MindX LMS' });
    await appendLog('INFO', '[Auth] Mở trang đăng nhập MindX LMS cho giáo viên xác thực');
    const tab = await ensureLmsTab(LMS_LOGIN_URL, { active: true, forceNavigate: true });
    for (let i = 0; i < 120; i++) {
      await new Promise(r => setTimeout(r, 1000));
      const t = await chrome.tabs.get(tab.id).catch(() => null);
      if (!t) break;
      if (t.url && t.url.includes('lms.mindx.edu.vn') && !isLoginUrl(t.url)) {
        return finishLmsLogin(t, configuredEmail);
      }
    }
    await setState({ state: 'LOGIN_FAILED', currentTask: 'Hết thời gian chờ đăng nhập' });
    return { success: false, error: 'Chưa hoàn tất đăng nhập trên trang MindX LMS. Vui lòng thử lại.' };
  }
  if (!email) {
    return { success: false, error: 'Vui lòng nhập email LMS.' };
  }
  if (!password) return { success: false, error: 'Phiên không thể khôi phục. Vui lòng kết nối lại qua trang đăng nhập MindX LMS.' };
  await setState({ state: 'LOGIN', currentTask: 'Đang đăng nhập MindX LMS' });
  await appendLog('INFO', `[Auth] Bắt đầu đăng nhập tài khoản: ${email}`);

  const tab = await ensureLmsTab(LMS_LOGIN_URL, { active: false, forceNavigate: true });
  await new Promise(r => setTimeout(r, 1000));

  const freshTab = await chrome.tabs.get(tab.id);
  if (freshTab.url && freshTab.url.includes('lms.mindx.edu.vn') && !isLoginUrl(freshTab.url)) {
    return finishLmsLogin(freshTab, configuredEmail);
  }

  const fillRes = await sendToLmsContent(tab.id, {
    action: 'LMS_LOGIN',
    email: email.trim(),
    password
  });

  if (!fillRes || !fillRes.success) {
    await setState({ state: 'LOGIN_FAILED', currentTask: fillRes?.error || 'Lỗi đăng nhập' });
    return { success: false, error: fillRes?.error || 'Không thể điền form đăng nhập.' };
  }

  // Chờ chuyển hướng sang lms.mindx.edu.vn (tối đa 25s)
  for (let i = 0; i < 25; i++) {
    await new Promise(r => setTimeout(r, 1000));
    const t = await chrome.tabs.get(tab.id).catch(() => null);
    if (!t) break;

    if (t.url && t.url.includes('lms.mindx.edu.vn') && !isLoginUrl(t.url)) {
      return finishLmsLogin(t, configuredEmail);
    }

    const errCheck = await sendToLmsContent(tab.id, { action: 'LMS_CHECK_LOGIN_ERROR' }).catch(() => null);
    if (errCheck && errCheck.error) {
      await setState({ state: 'LOGIN_FAILED', currentTask: errCheck.error });
      return { success: false, error: errCheck.error };
    }
  }

  await setState({ state: 'LOGIN_FAILED', currentTask: 'Hết thời gian chờ đăng nhập' });
  return { success: false, error: 'Đăng nhập không thành công (Hết thời gian chờ phản hồi từ LMS).' };
}

async function buildDomTeacherAuth() {
  const storedAuth = await globalThis.lmsApiClient?.getStoredAuth?.().catch(() => null);
  let lmsCfg = null;
  let savedTeacherName = '';
  try {
    const cfgRes = await chrome.storage.local.get(['mindx_lms_config', 'mindx_teacher_name']);
    lmsCfg = cfgRes?.mindx_lms_config && typeof cfgRes.mindx_lms_config === 'object' ? cfgRes.mindx_lms_config : null;
    if (typeof cfgRes?.mindx_teacher_name === 'string') savedTeacherName = cfgRes.mindx_teacher_name.trim();
  } catch (_) {}

  const candidateEmails = Array.from(new Set([storedAuth?.email, storedAuth?.teacherId ? null : lmsCfg?.email]
    .map(v => String(v || '').trim().toLowerCase())
    .filter(Boolean)));
  const candidateUsernames = Array.from(new Set([
    storedAuth?.username,
    ...candidateEmails.map(em => (em.includes('@') ? em.split('@')[0] : em))
  ].map(v => String(v || '').trim().toLowerCase()).filter(Boolean)));
  const candidateFullNames = Array.from(new Set([storedAuth?.fullName || (!storedAuth?.email ? lmsCfg?.name || savedTeacherName : null)]
    .map(v => String(v || '').trim())
    .filter(Boolean)));

  if (!storedAuth && candidateEmails.length === 0 && candidateFullNames.length === 0) return null;
  return {
    teacherId: storedAuth?.teacherId || null,
    userId: storedAuth?.userId || null,
    email: storedAuth?.email || candidateEmails[0] || '',
    username: storedAuth?.username || candidateUsernames[0] || '',
    fullName: storedAuth?.fullName || candidateFullNames[0] || '',
    candidateEmails,
    candidateUsernames,
    candidateFullNames
  };
}

async function hydrateDomClassesResultIfNeeded(res, status = 'running') {
  if (!res || !res.success || !Array.isArray(res.classes)) return res;
  const hydrator = globalThis.lmsApiClient?.hydrateClassesRoles;
  const needsHydrate = res.roleResolved === false || res.classes.some(c => c.roleResolved === false || (c.isSupply && !c.supplySessions?.length));
  if (needsHydrate && typeof hydrator === 'function') {
    const hydrated = await hydrator(res.classes, { status }).catch(() => null);
    if (hydrated && Array.isArray(hydrated.classes)) {
      res.classes = hydrated.classes;
      res.roleResolved = hydrated.roleResolved;
      if (hydrated.teacherKey && !res.teacherKey) {
        res.teacherKey = hydrated.teacherKey;
      }
    }
  }
  return res;
}

async function syncClasses(payload = {}, signal = null) {
  const api = globalThis.lmsApiClient;
  const status = payload.status || 'running';
  const search = payload.search || '';
  await setState({ classSync: { state: 'RUNNING', startedAt: Date.now() } });
  try {
    const result = await api.scanClasses({ status, search, knownClasses: payload.knownClasses || [] });
    if (signal?.aborted) throw new Error('CANCELLED');
    await setState({ classSync: { state: 'COMPLETED', completedAt: Date.now() }, hasSavedSession: true });
    return result;
  } catch (err) {
    if (signal?.aborted) { await setState({ classSync: { state: 'CANCELLED', completedAt: Date.now() } }); throw new Error('CANCELLED'); }
    const schemaError = err.errorCode === 'GRAPHQL_ERROR' &&
      /cannot query field|unknown argument|validation/i.test(err.message);
    if (schemaError) {
      const tab = await findLmsTab();
      if (tab?.url?.startsWith(LMS_CLASSES_URL) && !new URL(tab.url).searchParams.has('id')) {
        await appendLog('WARN', `[GraphQL] GetClasses fallback DOM: ${err.message}`);
        return handleGetClasses(tab, status, search);
      }
    }
    const expired = err.errorCode === 'TOKEN_EXPIRED';
    await setState({ classSync: { state: 'FAILED', completedAt: Date.now(), error: err.message },
      ...(expired ? { hasSavedSession: false } : {}) });
    throw err;
  }
}

async function handleGetClasses(tab, filterStatus = 'running', searchKeyword = '') {
  await setState({ state: 'LOAD_CLASSES', currentTask: 'Đang đọc danh sách lớp trên tab LMS hiện có' });
  const freshTab = await chrome.tabs.get(tab.id).catch(() => null);
  if (!freshTab?.url?.startsWith(LMS_CLASSES_URL) || new URL(freshTab.url).searchParams.has('id')) {
    await setState({ state: 'IDLE', currentTask: null });
    return { success: false, errorCode: 'GRAPHQL_ERROR', error: 'Cấu trúc API lớp đã thay đổi.' };
  }

  const teacherAuth = await buildDomTeacherAuth();

  const res = await sendToLmsContent(tab.id, {
    action: 'LMS_GET_CLASSES',
    filterStatus,
    searchKeyword,
    teacherAuth
  });

  if (res && res.success) {
    res.source = 'dom';
    if (teacherAuth && (teacherAuth.teacherId || teacherAuth.userId || teacherAuth.email)) {
      res.teacherKey = String(teacherAuth.teacherId || teacherAuth.userId || teacherAuth.email || '').trim();
    }
    const api = globalThis.lmsApiClient;
    if (api?.isCurrentClass && filterStatus === 'running') {
      res.classes = res.classes.filter(c => api.isCurrentClass(c.timingData || c, Date.now()))
        .map(({ timingData, ...c }) => {
          const finish = api.resolveClassFinishTimeMs(timingData || c);
          const finished = /^(finished|completed|đã kết thúc|hoàn thành)$/i.test(c.statusText || '');
          return { ...c, classExpiryMs: finished && Number.isFinite(finish) ? finish + 7 * 86400000 : null };
        });
    }
    await hydrateDomClassesResultIfNeeded(res, filterStatus);
    await setState({ state: 'IDLE', currentTask: null, hasSavedSession: true });
  } else if (res && res.errorCode === 'SESSION_EXPIRED') {
    await setState({ state: 'SESSION_EXPIRED', hasSavedSession: false });
  } else {
    await setState({ state: 'CLASS_NOT_FOUND', currentTask: res?.error });
  }
  return res;
}

const fillJournal = (typeof globalThis.createFillJournal === 'function' && chrome.storage?.local?.get && chrome.storage?.local?.set)
  ? globalThis.createFillJournal({ storage: chrome.storage.local })
  : null;
const { runExclusiveWrite, saveCommentItem, verifyCommentResults, runFillBatch, isWriting, cancelFill, recordUnstarted } =
  globalThis.createCommentService({ setState, appendLog, journal: fillJournal });

// Remove state left by the retired Fill deadline monitor on upgrade.
chrome.runtime.onInstalled?.addListener(async ({ reason } = {}) => {
  if (reason !== 'update') return;
  await Promise.allSettled([
    chrome.alarms.clear('mindx-fill-deadline'),
    chrome.action.setBadgeText({ text: '' }),
    chrome.storage.local.remove('mindx_fill_monitor')
  ]);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      const { type, payload = {} } = message || {};
      if (sender.url && sender.url !== chrome.runtime.getURL('index.html') && String(type).startsWith('API_')) {
        throw new Error('Nguồn yêu cầu không hợp lệ.');
      }

      if (type === 'WEEKLY_REPORT') {
        if (sender.url !== chrome.runtime.getURL('index.html')) throw new Error('Nguồn yêu cầu không hợp lệ.');
        if (!['status', 'authorize', 'test', 'preview'].includes(payload.action)) throw new Error('Thao tác không hợp lệ.');
        const result = await globalThis.weeklyReport.request(payload.action);
        sendResponse({ success: true, ...result });
        return;
      }

      if (type === 'BG_LOG') {
        await appendLog(payload.level || 'INFO', payload.message || '');
        sendResponse({ success: true });
        return;
      }

      if (type === 'API_SYNC_ATTENDANCE') {
        const api = globalThis.lmsApiClient;
        if (!api) throw new Error('Chưa kết nối LMS.');
        if (isWriting()) throw new Error('Đang lưu LMS. Vui lòng chờ hoàn tất.');
        const attendance = await api.refreshAttendanceForWrite(payload);
        sendResponse({ success: true, attendance });
        return;
      }

      if (type === 'API_FILL_STATUS') {
        const auth = await globalThis.lmsApiClient?.getStoredAuth?.();
        const report = (await getState()).lastReport;
        if (!auth?.userId || report?.owner !== auth.userId ||
            report.classId !== payload.classId || report.slotId !== payload.slotId) {
          sendResponse({ success: true, report: null });
          return;
        }
        sendResponse({ success: true, report });
        return;
      }

      if (type === 'API_LOGS') {
        const limit = Number(payload.limit) || 100;
        const data = await chrome.storage.local.get(LOG_STORAGE_KEY);
        const logs = Array.isArray(data[LOG_STORAGE_KEY]) ? data[LOG_STORAGE_KEY] : [];
        sendResponse({ success: true, logs: logs.slice(-limit) });
        return;
      }

      if (type === 'API_FILL_JOURNAL') {
        const auth = await globalThis.lmsApiClient?.getStoredAuth?.();
        if (!fillJournal || !auth?.userId) {
          sendResponse({ success: true, entries: [], dropped: 0 });
          return;
        }
        const limit = Math.min(200, Math.max(1, Number(payload.limit) || 50));
        const data = await fillJournal.read(auth.userId, {
          classId: payload.classId || undefined,
          slotId: payload.slotId || undefined,
          studentId: payload.studentId || undefined,
          limit
        });
        sendResponse({ success: true, entries: data.entries || [], dropped: data.dropped || 0 });
        return;
      }

      if (type === 'API_CANCEL') {
        cancelFill();
        await setState({ isCancelled: true, state: 'CANCELLED', currentTask: 'Người dùng đã bấm hủy tiến trình' });
        sendResponse({ success: true, message: 'Đã gửi lệnh hủy tiến trình.' });
        return;
      }

      if (type === 'API_CHECK_SESSION') {
        sendResponse(await handleCheckSession());
        return;
      }

      if (type === 'API_LOGIN') {
        if (isWriting()) { sendResponse({ success: false, errorCode: 'BUSY', error: 'Đang ghi LMS. Vui lòng chờ hoàn tất.' }); return; }
        const previousUser = (await globalThis.lmsApiClient?.getStoredAuth())?.userId;
        const login = await handleLogin(payload.email, payload.password, { interactive: Boolean(payload.interactive) });
        if (login.success) {
          const currentUser = (await globalThis.lmsApiClient?.getStoredAuth())?.userId;
          login.sameAccount = Boolean(previousUser && previousUser === currentUser);
          globalThis.weeklyReport?.wake();
        }
        sendResponse(login);
        return;
      }

      if (type === 'API_DISCONNECT_LMS') {
        if (isWriting()) { sendResponse({ success: false, errorCode: 'BUSY', error: 'Đang ghi LMS. Hãy hủy hoặc chờ tác vụ hoàn tất.' }); return; }
        if (sender.url !== chrome.runtime.getURL('index.html')) throw new Error('Nguồn yêu cầu không hợp lệ.');
        cancelFill();
        await globalThis.lmsApiClient.disconnectAuth();
        await chrome.storage.local.set({ [LOG_STORAGE_KEY]: [] });
        await setState({ state: 'IDLE', currentTask: null, hasSavedSession: false, lastReport: null });
        sendResponse({ success: true });
        return;
      }

      if (type === 'API_GET_CLASSES') {
        sendResponse(await syncClasses(payload));
        return;
      }

      if (type === 'API_READ_CLASSES') {
        const api = globalThis.lmsApiClient;
        if (payload.progress) {
          sendResponse(await api.selectClassAndScanSessions(payload.classId, null, {readOnly:true, progress:payload.progress}));
        } else if (payload.rosterSession) {
          sendResponse(await api.selectClassAndScanSessions(payload.classId, null, { readOnly: true, rosterSession: payload.rosterSession }));
        } else {
          sendResponse({ success: true, results: await api.readClassBatch(payload.ids) });
        }
        return;
      }
      if (type === 'API_SELECT_CLASS') {
        if (isWriting()) { sendResponse({ success: false, errorCode: 'BUSY', error: 'Đang lưu LMS. Vui lòng chờ hoàn tất trước khi đổi buổi.' }); return; }
        const api = globalThis.lmsApiClient;
        await setState({ state: 'SELECT_CLASS', currentTask: `Đang tải lớp: ${payload.classCode || payload.classId}` });
        const res = await api.selectClassAndScanSessions(payload.classId, payload.roleMeta || null);
        await setState({ state: 'IDLE', currentTask: null });
        sendResponse(res);
        return;
      }

      if (type === 'API_GET_SESSIONS') {
        sendResponse(await globalThis.lmsApiClient.getCachedSessionsFromContext(payload));
        return;
      }

      if (type === 'API_SELECT_SESSION') {
        if (isWriting()) { sendResponse({ success: false, errorCode: 'BUSY', error: 'Đang lưu LMS. Vui lòng chờ hoàn tất trước khi đổi buổi.' }); return; }
        await setState({ state: 'SELECT_SESSION', currentTask: `Đang tải Buổi ${payload.sessionNumber} (API)` });
        const res = await globalThis.lmsApiClient.selectSessionAndReadData(payload.sessionNumber, { classId: payload.classId, slotId: payload.slotId, teacherKey: payload.teacherKey, roleMeta: payload.roleMeta });
        await setState({ state: 'IDLE', currentTask: null });
        sendResponse(res);
        return;
      }

      if (type === 'API_GET_SUMMARY') {
        sendResponse(await globalThis.lmsApiClient.getCachedSummaryFromContext(payload));
        return;
      }

      if (type === 'API_GET_STUDENTS') {
        sendResponse(await globalThis.lmsApiClient.getCachedStudentsFromContext(payload));
        return;
      }

      if (type === 'API_COMMENT_SINGLE') {
        const api = globalThis.lmsApiClient;
        if (!api) {
          await setState({ state: 'FILL_FAILED', currentTask: null });
          sendResponse({
            success: false,
            status: 'FAILED',
            studentName: payload.studentName,
            code: 'GRAPHQL_CLIENT_UNAVAILABLE',
            errorCode: 'GRAPHQL_CLIENT_UNAVAILABLE',
            error: 'LMS GraphQL API Client chưa sẵn sàng.',
            message: 'LMS GraphQL API Client chưa sẵn sàng.'
          });
          return;
        }
        let writeStarted = false;
        try {
          const res = await runExclusiveWrite(async () => {
            await setState({ state: 'PROCESS_STUDENTS', currentTask: `Đang lưu nhận xét qua API: ${payload.studentName}` });
            await api.refreshAttendanceForWrite?.(payload);
            writeStarted = true;
            const result = await saveCommentItem(api, payload, payload);
            await verifyCommentResults(api, payload, [result]);
            return result;
          });
          await setState({ state: 'IDLE', currentTask: null });
          sendResponse(res);
          return;
        } catch (err) {
          const code = err?.errorCode || err?.code || 'GRAPHQL_ERROR';
          const isAuth = code === 'SESSION_EXPIRED' || code === 'TOKEN_EXPIRED';
          if (!writeStarted) await recordUnstarted?.((await api.getStoredAuth?.())?.userId, payload, [payload], code);
          await appendLog('ERROR', `[GraphQL] Lỗi lưu nhận xét (${payload.studentName}): ${err.message}`);
          if (code !== 'BUSY') await setState({
            state: isAuth ? 'SESSION_EXPIRED' : 'FILL_FAILED',
            currentTask: null,
            ...(isAuth ? { hasSavedSession: false } : {})
          });
          sendResponse({
            success: false,
            status: writeStarted && ['SAVE_UNVERIFIED', 'TIMEOUT', 'NETWORK_ERROR'].includes(code) ? 'UNVERIFIED' : 'FAILED',
            studentName: payload.studentName,
            code,
            errorCode: code,
            error: err.message,
            message: err.message
          });
          return;
        }
      }

      if (type === 'API_COMMENT_BATCH') {
        await runFillBatch(payload, new AbortController(), event => {
          if (event.type === 'DONE') sendResponse(event.result);
          if (event.type === 'CANCELLED') sendResponse({ success: false, code: 'CANCELLED', report: event.report });
        });
        return;
      }

      if (type === 'TEACHER_POINT_FETCH_FORM') {
        const targetUrl = String(payload?.formUrl || '').trim();
        if (!targetUrl) {
          sendResponse({ success: false, error: 'Thiếu URL Google Form.' });
          return;
        }
        let res = await fetch(targetUrl, {
          method: 'GET',
          credentials: 'omit',
          redirect: 'follow'
        });
        if (/accounts\.google\.com/i.test(res.url || '')) {
          res = await fetch(targetUrl, {
            method: 'GET',
            credentials: 'include',
            redirect: 'follow'
          });
        }
        const html = await res.text();
        sendResponse({
          success: res.ok,
          status: res.status,
          finalUrl: res.url || targetUrl,
          html,
          error: res.ok ? undefined : `Không thể tải Google Form (HTTP ${res.status}).`
        });
        return;
      }

      if (type === 'TEACHER_POINT_SUBMIT') {
        const formResponseUrl = String(payload?.submitUrl || '').trim();
        const bodyStr = String(payload?.body || '');
        if (!formResponseUrl || !bodyStr) {
          sendResponse({ success: false, error: 'Thiếu URL hoặc dữ liệu gửi Google Form.' });
          return;
        }
        let res = await fetch(formResponseUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'
          },
          body: bodyStr,
          credentials: 'omit',
          redirect: 'follow'
        });
        if (/accounts\.google\.com/i.test(res.url || '')) {
          res = await fetch(formResponseUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'
            },
            body: bodyStr,
            credentials: 'include',
            redirect: 'follow'
          });
        }
        const html = await res.text();
        const finalUrl = res.url || formResponseUrl;

        if (/accounts\.google\.com/i.test(finalUrl) || /ServiceLogin/i.test(html)) {
          const msg = 'Google Form yêu cầu đăng nhập tài khoản Google MindX trên Chrome.';
          await appendLog('ERROR', `[TeacherPoint] ${msg}`);
          sendResponse({ success: false, status: res.status, error: msg });
          return;
        }

        const hasFormReRender = /<form[^>]+action="[^"]*formResponse"/i.test(html);
        const hasConfirmText =
          /freebirdFormviewerViewResponseConfirmationMessage|class="[^"]*vHW8K[^"]*"/i.test(html) ||
          /đã ghi lại câu trả lời|câu trả lời của bạn đã được ghi lại|your response has been recorded|gửi ý kiến phản hồi khác|gửi phản hồi khác|submit another response|chỉnh sửa câu trả lời|edit your response/i.test(html);
        const confirmed = res.status === 200 && (hasConfirmText || !hasFormReRender);

        if (!confirmed) {
          const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
          const msg = `Google Form không xác nhận đã lưu câu trả lời (HTTP ${res.status}${titleMatch ? ` — ${titleMatch[1].trim()}` : ''}).`;
          await appendLog('ERROR', `[TeacherPoint] ${msg} (${finalUrl})`);
          sendResponse({ success: false, status: res.status, error: msg });
          return;
        }

        sendResponse({ success: true, status: res.status, finalUrl });
        return;
      }

      sendResponse({ success: false, error: `Unknown message type: ${type}` });
    } catch (err) {
      await appendLog('ERROR', `[Background] ${err.message}`);
      const expired = err.errorCode === 'TOKEN_EXPIRED';
      await setState({ state: expired ? 'SESSION_EXPIRED' : 'IDLE', currentTask: null, ...(expired ? { hasSavedSession: false } : {}) });
      sendResponse({ success: false, errorCode: err.errorCode || 'API_ERROR', error: err.message });
    }
  })();

  return true;
});

// =========================================================================
// LIGHTWEIGHT JWT AUTH CAPTURE (Bắt ngầm Authorization JWT & teacherId)
// =========================================================================
if (typeof chrome !== 'undefined' && chrome.webRequest) {
  let capturedToken = '';
  let capturePending = null;
  let captureAttemptAt = 0;
  let tokenProvisioned = false;
  const lmsApiFilter = {
    urls: ['https://lms-api.mindx.edu.vn/*'],
    types: ['xmlhttprequest']
  };

  // teacherId trong bộ lọc tìm kiếm không xác định danh tính người đang đăng nhập.
  chrome.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      if (details.method === 'OPTIONS' || details.initiator?.startsWith('chrome-extension://') ||
          !Number.isInteger(details.tabId) || details.tabId < 0 ||
          (details.initiator && details.initiator !== 'https://lms.mindx.edu.vn')) return;
      const headers = Array.isArray(details.requestHeaders) ? details.requestHeaders : [];
      const authHeader = headers.find(h => String(h.name || '').toLowerCase() === 'authorization');
      const token = String(authHeader?.value || '').trim();
      if (!token || (token === capturedToken && (tokenProvisioned || capturePending || Date.now() - captureAttemptAt < 2000))) return;
      tokenProvisioned = false;
      capturedToken = token;
      captureAttemptAt = Date.now();
      const api = globalThis.lmsApiClient;
      if (!api) return;
      const attempt = (async () => {
        let auth = await api.saveJwtToken(token);
        if (!auth) {
          if (capturedToken === token) tokenProvisioned = true;
          return;
        }
        if (!auth.firebaseRefreshToken && !auth.refreshInvalid) {
          auth = await api.captureFirebaseSession(details.tabId, { expectedToken: token });
        }
        if (capturedToken === token) tokenProvisioned = Boolean(auth?.firebaseRefreshToken || auth?.refreshInvalid);
      })().catch(() => {});
      capturePending = attempt;
      attempt.finally(() => { if (capturePending === attempt) capturePending = null; });
    },
    lmsApiFilter,
    ['requestHeaders', 'extraHeaders']
  );
}

chrome.runtime.onInstalled?.addListener(async () => {
  try {
    const { mindx_lms_config: config } = await chrome.storage.local.get('mindx_lms_config');
    if (config?.pass) await chrome.storage.local.set({ mindx_lms_config: { ...config, pass: '' } });
  } catch (_) {}
  try {
    const api = globalThis.lmsApiClient;
    const auth = await api?.getStoredAuth();
    if (!auth || auth.firebaseRefreshToken || auth.refreshInvalid) return;
    const tabs = await chrome.tabs.query({ url: ['https://lms.mindx.edu.vn/*'] });
    for (const tab of tabs) {
      const captured = await api.captureFirebaseSession(tab.id, { expectedToken: auth.token });
      if (captured?.firebaseRefreshToken) break;
    }
  } catch (_) {}
});

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onConnect) {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'mindx-batch-worker' && port.name !== 'mindx-batch-progress') return;
    if (port.sender?.url && port.sender.url !== chrome.runtime.getURL('index.html')) { port.disconnect(); return; }

    let portAbortController = null;
    let isDisconnected = false;
    let portBusy = false;

    const safePost = (data) => {
      if (isDisconnected) return;
      try {
        port.postMessage(data);
      } catch (_) {}
    };

    port.onDisconnect.addListener(() => {
      isDisconnected = true;
      if (portAbortController && !portAbortController.signal.aborted) {
        portAbortController.abort();
      }
    });

    port.onMessage.addListener(async (msg) => {
      if (!msg || !msg.type) return;

      if (msg.type === 'API_CANCEL') {
        if (portAbortController && !portAbortController.signal.aborted) {
          portAbortController.abort();
        }
        safePost({ type: 'CANCELLED', message: 'Đã dừng tiến trình ngay lập tức.' });
        return;
      }

      if (portBusy) { safePost({ type: 'DONE', result: { success: false, errorCode: 'BUSY', message: 'Tác vụ đang chạy.' } }); return; }
      if (msg.type === 'API_SYNC_CLASSES') {
        portBusy = true;
        const payload = msg.payload || {};
        portAbortController = new AbortController();
        const signal = portAbortController.signal;

        try {
          safePost({ type: 'PROGRESS', percent: 20, stage: 'SYNC_CLASSES' });
          const res = await syncClasses(payload, signal);
          if (signal.aborted) {
            safePost({ type: 'CANCELLED' });
            return;
          }
          safePost({ type: 'DONE', result: res });
        } catch (err) {
          if (signal.aborted) {
            safePost({ type: 'CANCELLED' });
            return;
          }
          safePost({
            type: 'DONE',
            result: { success: false, errorCode: err.errorCode || 'API_ERROR', error: err.message }
          });
        } finally { portBusy = false; }
        return;
      }

      if (msg.type === 'API_FILL_ALL' || msg.type === 'START_BATCH') {
        const payload = msg.payload || msg;
        portAbortController = new AbortController();
        portBusy = true;
        try { await runFillBatch(payload, portAbortController, safePost); } finally { portBusy = false; }

      }
    });
  });
}
