/**
 * Extension Service Worker (background.js)
 * Mở index.html khi click icon extension và điều phối các lệnh tới MindX LMS
 * (Lưu Summary, nhận xét & Checkpoint 100% qua Zero-Tab GraphQL API; đăng nhập và quét lớp/buổi giữ hỗ trợ DOM).
 */

if (typeof importScripts === 'function') {
  try {
    importScripts('lmsQueries.js', 'lmsApiClient.js', 'reportTemplate.js', 'weeklyReport.js');
  } catch (error) {
    console.error('Không nạp được module nền của Hub', error.message);
  }
}

const LMS_CLASSES_URL = 'https://lms.mindx.edu.vn/admin/classes';
const LMS_LOGIN_URL = 'https://base.mindx.edu.vn/login?callbackUrl=https://lms.mindx.edu.vn/admin/classes';
const LOG_STORAGE_KEY = 'mindx_automation_logs';
const STATE_STORAGE_KEY = 'mindx_automation_state';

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

async function setState(patch) {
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

function buildClassDetailUrl(classId) {
  const url = new URL(LMS_CLASSES_URL);
  url.searchParams.set('tab', '0');
  url.searchParams.set('id', `"${classId}"`);
  return url.toString();
}

async function handleCheckSession() {
  await setState({ state: 'CHECKING_SESSION', currentTask: 'Kiểm tra phiên MindX LMS' });
  const tab = await ensureLmsTab(LMS_CLASSES_URL, { active: false });
  await new Promise(r => setTimeout(r, 1500));
  const freshTab = await chrome.tabs.get(tab.id);
  const url = freshTab.url || '';

  if (url.includes('lms.mindx.edu.vn') && !isLoginUrl(url)) {
    await setState({ state: 'IDLE', currentTask: null, hasSavedSession: true });
    return { success: true, valid: true, url };
  }
  await setState({ state: 'SESSION_EXPIRED', currentTask: null, hasSavedSession: false });
  return { success: true, valid: false, reason: 'SESSION_EXPIRED', redirectUrl: url };
}

async function handleLogin(email, password) {
  if (!email || !password) {
    return { success: false, error: 'Email và mật khẩu không được để trống.' };
  }
  await setState({ state: 'LOGIN', currentTask: 'Đang đăng nhập MindX LMS' });
  await appendLog('INFO', `[Auth] Bắt đầu đăng nhập tài khoản: ${email}`);

  const tab = await ensureLmsTab(LMS_LOGIN_URL, { active: false, forceNavigate: true });
  await new Promise(r => setTimeout(r, 1000));

  const freshTab = await chrome.tabs.get(tab.id);
  if (freshTab.url && freshTab.url.includes('lms.mindx.edu.vn') && !isLoginUrl(freshTab.url)) {
    await setState({ state: 'IDLE', currentTask: 'Đăng nhập thành công', hasSavedSession: true });
    return { success: true, message: 'Đã đăng nhập sẵn vào MindX LMS.', currentUrl: freshTab.url };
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
      await setState({ state: 'IDLE', currentTask: 'Đăng nhập thành công', hasSavedSession: true });
      await appendLog('INFO', '[Auth] Đăng nhập MindX LMS thành công! ✓');
      return { success: true, message: 'Đăng nhập MindX LMS thành công.', currentUrl: t.url };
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
  const needsHydrate = res.roleResolved === false || res.classes.some(c => c.roleResolved === false || (c.isSupply && c.isSupplyCompleted === undefined));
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

async function handleGetClasses(filterStatus = 'running', searchKeyword = '') {
  await setState({ state: 'LOAD_CLASSES', currentTask: 'Đang tải danh sách lớp học' });
  let tab = await findLmsTab();

  if (!tab || !tab.url || !tab.url.includes('lms.mindx.edu.vn/admin/classes') || tab.url.includes('id=')) {
    tab = await ensureLmsTab(LMS_CLASSES_URL, { active: false, forceNavigate: true });
    await new Promise(r => setTimeout(r, 1200));
  }

  const freshTab = await chrome.tabs.get(tab.id);
  if (isLoginUrl(freshTab.url || '')) {
    await setState({ state: 'SESSION_EXPIRED', hasSavedSession: false });
    return {
      success: false,
      errorCode: 'SESSION_EXPIRED',
      error: 'Phiên đăng nhập MindX LMS đã hết hạn. Vui lòng đăng nhập lại để tiếp tục.'
    };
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
          if (c.isSupply && timingData) {
            const slots = api.sortAndNormalizeSlots(timingData.slots).filter(s => c.supplySessions.includes(s.sessionNumber));
            c.supplyDeadlines = api.getSupplyDeadlines(timingData, slots);
            c.activeSupplySessions = c.supplySessions.filter(n => !c.supplyDeadlines[n] || Date.now() < c.supplyDeadlines[n]);
            c.isSupplyCompleted = !c.activeSupplySessions.length;
          }
          return { ...c, classExpiryMs: Number.isFinite(finish) ? finish + 7 * 86400000 : null };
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

async function handleSelectClass(classId, classCode = '') {
  if (!classId) return { success: false, error: 'Class ID lớp học không được để trống.' };
  await setState({ state: 'SELECT_CLASS', currentTask: `Đang vào lớp: ${classCode || classId}` });

  let tab = await findLmsTab();
  if (tab && tab.url && tab.url.includes('lms.mindx.edu.vn/admin/classes') && !isLoginUrl(tab.url)) {
    await appendLog('INFO', `[ClassService] Thử chuyển lớp mượt bằng SPA pushState: ${classCode || classId}`);
    const spaRes = await sendToLmsContent(tab.id, {
      action: 'LMS_SPA_SELECT_CLASS',
      classId,
      classCode
    }).catch(() => null);

    if (spaRes && spaRes.success) {
      await setState({ state: 'IDLE', currentTask: null });
      return spaRes;
    }
    if (spaRes && spaRes.errorCode === 'SESSION_EXPIRED') {
      await setState({ state: 'SESSION_EXPIRED', hasSavedSession: false });
      return spaRes;
    }
    await appendLog('WARN', '[ClassService] SPA pushState chưa mở được Drawer sau 3.5s, fallback về điều hướng URL trực tiếp.');
  }

  const targetUrl = buildClassDetailUrl(classId);
  await appendLog('INFO', `[ClassService] Điều hướng trực tiếp bằng URL: ${targetUrl}`);
  tab = await ensureLmsTab(targetUrl, { active: false, forceNavigate: true });
  await new Promise(r => setTimeout(r, 800));

  const freshTab = await chrome.tabs.get(tab.id);
  if (isLoginUrl(freshTab.url || '')) {
    await setState({ state: 'SESSION_EXPIRED', hasSavedSession: false });
    return {
      success: false,
      errorCode: 'SESSION_EXPIRED',
      error: 'Phiên đăng nhập MindX LMS đã hết hạn. Vui lòng đăng nhập lại để tiếp tục.'
    };
  }

  const res = await sendToLmsContent(tab.id, {
    action: 'LMS_VERIFY_CLASS_DRAWER',
    classId,
    classCode
  });

  if (res && res.success) {
    await setState({ state: 'IDLE', currentTask: null });
  } else if (res && res.errorCode === 'SESSION_EXPIRED') {
    await setState({ state: 'SESSION_EXPIRED', hasSavedSession: false });
  } else {
    await setState({ state: 'CLASS_NOT_FOUND', currentTask: res?.error });
  }
  return res;
}

async function forwardToActiveLmsTab(action, payload = {}) {
  const tab = await findLmsTab();
  if (!tab) {
    return {
      success: false,
      errorCode: 'SESSION_EXPIRED',
      error: 'Chưa mở tab MindX LMS. Vui lòng đăng nhập hoặc quét danh sách lớp trước.'
    };
  }
  if (isLoginUrl(tab.url || '')) {
    return {
      success: false,
      errorCode: 'SESSION_EXPIRED',
      error: 'Phiên đăng nhập MindX LMS đã hết hạn. Vui lòng đăng nhập lại để tiếp tục.'
    };
  }
  return await sendToLmsContent(tab.id, { action, ...payload });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      const { type, payload = {} } = message || {};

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

      if (type === 'API_LOGS') {
        const limit = Number(payload.limit) || 100;
        const data = await chrome.storage.local.get(LOG_STORAGE_KEY);
        const logs = Array.isArray(data[LOG_STORAGE_KEY]) ? data[LOG_STORAGE_KEY] : [];
        sendResponse({ success: true, logs: logs.slice(-limit) });
        return;
      }

      if (type === 'API_CANCEL') {
        if (activeBatchAbortController && !activeBatchAbortController.signal.aborted) {
          activeBatchAbortController.abort();
        }
        await setState({ isCancelled: true, state: 'CANCELLED', currentTask: 'Người dùng đã bấm hủy tiến trình' });
        sendResponse({ success: true, message: 'Đã gửi lệnh hủy tiến trình.' });
        return;
      }

      if (type === 'API_CHECK_SESSION') {
        sendResponse(await handleCheckSession());
        return;
      }

      if (type === 'API_LOGIN') {
        const login = await handleLogin(payload.email, payload.password);
        if (login.success) globalThis.weeklyReport?.wake();
        sendResponse(login);
        return;
      }

      if (type === 'API_GET_CLASSES') {
        const api = globalThis.lmsApiClient;
        if (api) {
          try {
            await setState({ state: 'LOAD_CLASSES', currentTask: 'Đang tải danh sách lớp (API)' });
            const res = await api.scanClasses({ status: payload.status || 'running', search: payload.search || '' });
            await setState({ state: 'IDLE', currentTask: null, hasSavedSession: true });
            sendResponse(res);
            return;
          } catch (err) {
            await appendLog('WARN', `[GraphQL] GetClasses fallback DOM: ${err.message}`);
          }
        }
        sendResponse(await handleGetClasses(payload.status || 'running', payload.search || ''));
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
        const api = globalThis.lmsApiClient;
        if (api && payload.classId) {
          try {
            await setState({ state: 'SELECT_CLASS', currentTask: `Đang tải lớp: ${payload.classCode || payload.classId}` });
            const res = await api.selectClassAndScanSessions(payload.classId, payload.roleMeta || null);
            await setState({ state: 'IDLE', currentTask: null });
            sendResponse(res);
            return;
          } catch (err) {
            if (err.errorCode === 'CONTEXT_CHANGED') throw err;
            await appendLog('WARN', `[GraphQL] GetClassById fallback DOM: ${err.message}`);
          }
        }
        sendResponse(await handleSelectClass(payload.classId, payload.classCode || ''));
        return;
      }

      if (type === 'API_GET_SESSIONS') {
        const api = globalThis.lmsApiClient;
        if (api) {
          try {
            const res = await api.getCachedSessionsFromContext(payload);
            await setState({ state: 'IDLE', currentTask: null });
            sendResponse(res);
            return;
          } catch (err) {
            if (err.errorCode === 'CONTEXT_CHANGED') throw err;
          }
        }
        await setState({ state: 'LOAD_SESSIONS', currentTask: 'Đang tải danh sách buổi học' });
        const res = await forwardToActiveLmsTab('LMS_GET_SESSIONS');
        await setState({ state: res.success ? 'IDLE' : 'SESSION_NOT_FOUND', currentTask: null });
        sendResponse(res);
        return;
      }

      if (type === 'API_SELECT_SESSION') {
        const api = globalThis.lmsApiClient;
        if (api && payload.sessionNumber) {
          try {
            await setState({ state: 'SELECT_SESSION', currentTask: `Đang tải Buổi ${payload.sessionNumber} (API)` });
            const res = await api.selectSessionAndReadData(payload.sessionNumber, { classId: payload.classId, slotId: payload.slotId });
            await setState({ state: 'IDLE', currentTask: null });
            sendResponse(res);
            return;
          } catch (err) {
            if (err.errorCode === 'CONTEXT_CHANGED') throw err;
            await appendLog('WARN', `[GraphQL] SelectSession fallback DOM: ${err.message}`);
          }
        }
        await setState({ state: 'SELECT_SESSION', currentTask: `Đang chọn Buổi ${payload.sessionNumber}` });
        const res = await forwardToActiveLmsTab('LMS_SELECT_SESSION', { sessionNumber: payload.sessionNumber });
        await setState({ state: res.success ? 'IDLE' : 'SESSION_NOT_FOUND', currentTask: null });
        sendResponse(res);
        return;
      }

      if (type === 'API_GET_SUMMARY') {
        const api = globalThis.lmsApiClient;
        if (api) {
          try {
            const res = await api.getCachedSummaryFromContext(payload);
            await setState({ state: 'IDLE', currentTask: null });
            sendResponse(res);
            return;
          } catch (err) {
            if (err.errorCode === 'CONTEXT_CHANGED') throw err;
          }
        }
        await setState({ state: 'LOAD_SUMMARY', currentTask: 'Đang đọc Summary buổi học' });
        const res = await forwardToActiveLmsTab('LMS_GET_SUMMARY', { sessionNumber: payload.sessionNumber });
        await setState({ state: res.success ? 'IDLE' : 'SUMMARY_NOT_FOUND', currentTask: null });
        sendResponse(res);
        return;
      }

      if (type === 'API_GET_STUDENTS') {
        const api = globalThis.lmsApiClient;
        if (api) {
          try {
            const res = await api.getCachedStudentsFromContext(payload);
            await setState({ state: 'IDLE', currentTask: null });
            sendResponse(res);
            return;
          } catch (err) {
            if (err.errorCode === 'CONTEXT_CHANGED') throw err;
          }
        }
        await setState({ state: 'LOAD_STUDENTS', currentTask: 'Đang quét danh sách học viên' });
        const res = await forwardToActiveLmsTab('LMS_GET_STUDENTS', { sessionNumber: payload.sessionNumber });
        await setState({ state: res.success ? 'IDLE' : 'STUDENT_NOT_FOUND', currentTask: null });
        sendResponse(res);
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
        try {
          await setState({ state: 'PROCESS_STUDENTS', currentTask: `Đang lưu nhận xét qua API: ${payload.studentName}` });
          const res = await api.saveSingleComment({
            expected: { classId: payload.classId, sessionNumber: payload.sessionNumber, slotId: payload.slotId },
            studentName: payload.studentName,
            studentId: payload.studentId,
            commentText: payload.commentText,
            rating: payload.rating || null,
            checkpointData: payload.checkpointData || null,
            finalData: payload.finalData || null,
            studentLetter: payload.studentLetter || null,
            forceOverwrite: payload.forceOverwrite !== false
          });
          const activeMeta = typeof api.getActiveSessionMeta === 'function' ? await api.getActiveSessionMeta() : null;
          const isSwSession = Number(payload.sessionNumber || activeMeta?.sessionNumber) === 14 || Boolean(payload.studentWork);
          if (
            isSwSession &&
            typeof api.saveStudentWork === 'function' &&
            res &&
            (res.status === 'VERIFIED' || res.status === 'SAVED_UNVERIFIED')
          ) {
            try {
              const swRes = await api.saveStudentWork({
                expected: { classId: payload.classId, sessionNumber: payload.sessionNumber, slotId: payload.slotId },
                studentName: payload.studentName,
                studentId: payload.studentId,
                studentWorkData: payload.studentWork || null,
                commentText: payload.commentText
              });
              res.studentWorkResult = swRes;
            } catch (swErr) {
              const swCode = swErr?.errorCode || swErr?.code || 'GRAPHQL_ERROR';
              if (swCode === 'SESSION_EXPIRED' || swCode === 'TOKEN_EXPIRED') throw swErr;
              await appendLog('WARN', `[GraphQL] Lỗi lưu sản phẩm học viên (${payload.studentName}): ${swErr.message}`);
              res.studentWorkError = swErr.message;
              res.message = `${res.message || 'Đã lưu điểm Final'} (Lưu ý: Sản phẩm học viên bị lỗi: ${swErr.message})`;
            }
          }
          await setState({ state: 'IDLE', currentTask: null });
          sendResponse(res);
          return;
        } catch (err) {
          const code = err?.errorCode || err?.code || 'GRAPHQL_ERROR';
          const isAuth = code === 'SESSION_EXPIRED' || code === 'TOKEN_EXPIRED';
          await appendLog('ERROR', `[GraphQL] Lỗi lưu nhận xét (${payload.studentName}): ${err.message}`);
          await setState({
            state: isAuth ? 'SESSION_EXPIRED' : 'FILL_FAILED',
            currentTask: null,
            ...(isAuth ? { hasSavedSession: false } : {})
          });
          sendResponse({
            success: false,
            status: 'FAILED',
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
        const students = payload.students || [];
        const api = globalThis.lmsApiClient;
        await setState({
          isCancelled: false,
          state: 'PROCESS_STUDENTS',
          currentTask: `Lưu qua API ${students.length} học viên`,
          progress: { current: 0, total: students.length, percent: 0, currentStudent: '' }
        });

        const report = {
          startTime: new Date().toISOString(),
          total: students.length,
          verifiedCount: 0,
          skippedCount: 0,
          failedCount: 0,
          details: []
        };

        if (!api) {
          report.endTime = new Date().toISOString();
          await setState({ state: 'FILL_FAILED', currentTask: null, lastReport: report });
          sendResponse({
            success: false,
            code: 'GRAPHQL_CLIENT_UNAVAILABLE',
            errorCode: 'GRAPHQL_CLIENT_UNAVAILABLE',
            error: 'LMS GraphQL API Client chưa sẵn sàng.',
            message: 'LMS GraphQL API Client chưa sẵn sàng.',
            report
          });
          return;
        }

        for (let i = 0; i < students.length; i++) {
          const st = await getState();
          if (st.isCancelled) break;

          const item = students[i];
          const studentName = item.name || item.studentName;
          const commentText = item.comment;
          const attendance = (item.attendance || 'PRESENT').toUpperCase();

          await setState({
            progress: {
              current: i + 1,
              total: students.length,
              percent: Math.round(((i + 1) / students.length) * 100),
              currentStudent: studentName
            }
          });

          if (attendance === 'ABSENT') {
            report.skippedCount++;
            report.details.push({ studentName, status: 'SKIPPED_ABSENT', message: 'Bỏ qua do học viên vắng mặt' });
            continue;
          }

          try {
            const res = await api.saveSingleComment({
              expected: { classId: payload.classId, sessionNumber: payload.sessionNumber, slotId: payload.slotId },
              studentName,
              studentId: item.studentId || item.id,
              commentText,
              rating: item.rating || null,
              checkpointData: item.checkpointData || null,
              forceOverwrite: payload.forceOverwrite !== false
            });
            if (res.status === 'VERIFIED' || res.status === 'SAVED_UNVERIFIED') {
              report.verifiedCount++;
            } else if (res.status && res.status.startsWith('SKIPPED')) {
              report.skippedCount++;
            } else {
              report.failedCount++;
            }
            report.details.push(res);
          } catch (gqlErr) {
            const code = gqlErr?.errorCode || gqlErr?.code || 'GRAPHQL_ERROR';
            const isAuth = code === 'SESSION_EXPIRED' || code === 'TOKEN_EXPIRED';
            await appendLog('ERROR', `[GraphQL] Lỗi lưu nhận xét (${studentName}): ${gqlErr.message}`);
            report.failedCount++;
            report.details.push({
              success: false,
              studentName,
              status: 'FAILED',
              code,
              errorCode: code,
              error: gqlErr.message,
              message: gqlErr.message
            });
            if (isAuth) {
              report.endTime = new Date().toISOString();
              await setState({ state: 'SESSION_EXPIRED', currentTask: null, hasSavedSession: false, lastReport: report });
              sendResponse({
                success: false,
                code,
                errorCode: code,
                error: gqlErr.message,
                message: gqlErr.message,
                report
              });
              return;
            }
          }
        }

        report.endTime = new Date().toISOString();
        await setState({
          state: 'COMPLETED',
          currentTask: `Hoàn tất: ${report.verifiedCount} thành công`,
          lastReport: report
        });
        sendResponse({ success: true, report });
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
      sendResponse({ success: false, error: err.message });
    }
  })();

  return true;
});

// =========================================================================
// LIGHTWEIGHT JWT AUTH CAPTURE (Bắt ngầm Authorization JWT & teacherId)
// =========================================================================
if (typeof chrome !== 'undefined' && chrome.webRequest) {
  const lmsApiFilter = {
    urls: ['https://lms-api.mindx.edu.vn/*'],
    types: ['xmlhttprequest']
  };

  // teacherId trong bộ lọc tìm kiếm không xác định danh tính người đang đăng nhập.
  chrome.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      if (details.method === 'OPTIONS' || details.initiator?.startsWith('chrome-extension://')) return;
      const headers = Array.isArray(details.requestHeaders) ? details.requestHeaders : [];
      const authHeader = headers.find(h => String(h.name || '').toLowerCase() === 'authorization');
      if (authHeader && authHeader.value) {
        globalThis.lmsApiClient?.saveJwtToken(String(authHeader.value).trim());
      }
    },
    lmsApiFilter,
    ['requestHeaders', 'extraHeaders']
  );
}

let activeBatchAbortController = null;

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onConnect) {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'mindx-batch-worker' && port.name !== 'mindx-batch-progress') return;

    let portAbortController = null;
    let isDisconnected = false;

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
        if (activeBatchAbortController && !activeBatchAbortController.signal.aborted) {
          activeBatchAbortController.abort();
        }
        await setState({ isCancelled: true, state: 'CANCELLED', currentTask: 'Người dùng đã bấm hủy tiến trình' });
        safePost({ type: 'CANCELLED', message: 'Đã dừng tiến trình ngay lập tức.' });
        return;
      }

      if (msg.type === 'API_SYNC_CLASSES') {
        const payload = msg.payload || {};
        portAbortController = new AbortController();
        activeBatchAbortController = portAbortController;
        const signal = portAbortController.signal;

        try {
          safePost({ type: 'PROGRESS', percent: 20, stage: 'SYNC_CLASSES' });
          const api = globalThis.lmsApiClient;
          let res = null;
          if (api) {
            try {
              await setState({ state: 'LOAD_CLASSES', currentTask: 'Đang tải danh sách lớp (API)' });
              res = await api.scanClasses({ status: payload.status || 'running', search: payload.search || '' });
            } catch (err) {
              if (signal.aborted) throw new Error('CANCELLED');
              await appendLog('WARN', `[GraphQL] GetClasses fallback DOM: ${err.message}`);
            }
          }
          if (signal.aborted) {
            safePost({ type: 'CANCELLED' });
            return;
          }
          if (!res) {
            res = await handleGetClasses(payload.status || 'running', payload.search || '');
          }
          await setState({ state: 'IDLE', currentTask: null, hasSavedSession: Boolean(res && res.success) });
          safePost({ type: 'DONE', result: res });
        } catch (err) {
          safePost({
            type: 'DONE',
            result: { success: false, errorCode: err.errorCode || 'API_ERROR', error: err.message }
          });
        }
        return;
      }

      if (msg.type === 'API_FILL_ALL' || msg.type === 'START_BATCH') {
        const payload = msg.payload || msg;
        const students = Array.isArray(payload.students) ? payload.students : [];
        const summaryContent = typeof payload.summary === 'string' ? payload.summary.trim() : '';
        const forceOverwrite = payload.forceOverwrite !== false;
        const api = globalThis.lmsApiClient;

        portAbortController = new AbortController();
        activeBatchAbortController = portAbortController;
        const signal = portAbortController.signal;

        await setState({
          isCancelled: false,
          state: 'PROCESS_STUDENTS',
          currentTask: `Xử lý hàng loạt ${students.length} học viên`,
          progress: { current: 0, total: students.length, percent: 0, currentStudent: '' }
        });

        const report = {
          startTime: new Date().toISOString(),
          total: students.length,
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

        if (summaryContent) {
          if (signal.aborted) {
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
          } catch (gqlErr) {
            const code = gqlErr?.errorCode || gqlErr?.code || 'GRAPHQL_ERROR';
            const isAuth = code === 'SESSION_EXPIRED' || code === 'TOKEN_EXPIRED';
            report.summarySaved = false;
            report.summaryError = gqlErr.message;
            report.summaryErrorCode = code;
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

        for (let i = 0; i < students.length; i++) {
          const stState = await getState();
          if (signal.aborted || stState.isCancelled) {
            report.endTime = new Date().toISOString();
            await setState({ state: 'CANCELLED', currentTask: 'Đã hủy tiến trình', lastReport: report });
            safePost({ type: 'CANCELLED', current: i, total: students.length, report });
            return;
          }

          const item = students[i];
          const studentName = item.name || item.studentName;
          const attendance = (item.attendance || 'PRESENT').toUpperCase();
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

          if (attendance === 'ABSENT') {
            report.skippedCount++;
            const skipRes = { success: true, studentName, status: 'SKIPPED_ABSENT', message: 'Bỏ qua do học viên vắng mặt' };
            report.details.push(skipRes);
            safePost({ type: 'ITEM_DONE', index: i, studentName, result: skipRes });
            completedSteps++;
            continue;
          }

          try {
            const res = await api.saveSingleComment({
              expected: { classId: payload.classId, sessionNumber: payload.sessionNumber, slotId: payload.slotId },
              studentName,
              studentId: item.studentId || item.id,
              commentText: item.comment,
              rating: item.rating || null,
              checkpointData: item.checkpointData || null,
              finalData: item.finalData || null,
              studentLetter: item.studentLetter || null,
              forceOverwrite
            });

            if (signal.aborted) {
              report.endTime = new Date().toISOString();
              safePost({ type: 'CANCELLED', current: i, total: students.length, report });
              return;
            }

            const activeMeta = typeof api.getActiveSessionMeta === 'function' ? await api.getActiveSessionMeta() : null;
            const isSwSession = Number(payload.sessionNumber || activeMeta?.sessionNumber) === 14 || Boolean(item.studentWork);
            if (
              isSwSession &&
              typeof api.saveStudentWork === 'function' &&
              res &&
              (res.status === 'VERIFIED' || res.status === 'SAVED_UNVERIFIED')
            ) {
              try {
                const swRes = await api.saveStudentWork({
                  expected: { classId: payload.classId, sessionNumber: payload.sessionNumber, slotId: payload.slotId },
                  studentName,
                  studentId: item.studentId || item.id,
                  studentWorkData: item.studentWork || null,
                  commentText: item.comment || ''
                });
                res.studentWorkResult = swRes;
              } catch (swErr) {
                const swCode = swErr?.errorCode || swErr?.code || 'GRAPHQL_ERROR';
                if (swCode === 'SESSION_EXPIRED' || swCode === 'TOKEN_EXPIRED') throw swErr;
                await appendLog('WARN', `[GraphQL] Lỗi lưu sản phẩm học viên (${studentName}): ${swErr.message}`);
                res.studentWorkError = swErr.message;
                res.message = `${res.message || 'Đã lưu điểm Final'} (Lưu ý: Sản phẩm học viên bị lỗi: ${swErr.message})`;
              }
            }

            if (res && (res.status === 'VERIFIED' || res.status === 'SAVED_UNVERIFIED')) {
              report.verifiedCount++;
            } else if (res && res.status && res.status.startsWith('SKIPPED')) {
              report.skippedCount++;
            } else {
              report.failedCount++;
            }
            report.details.push(res || { studentName, status: 'FAILED', error: 'Không có phản hồi' });
            safePost({ type: 'ITEM_DONE', index: i, studentName, result: res });
          } catch (gqlErr) {
            const code = gqlErr?.errorCode || gqlErr?.code || 'GRAPHQL_ERROR';
            const isAuth = code === 'SESSION_EXPIRED' || code === 'TOKEN_EXPIRED';
            await appendLog('ERROR', `[GraphQL] Lỗi lưu nhận xét (${studentName}): ${gqlErr.message}`);
            report.failedCount++;
            const errRes = {
              success: false,
              studentName,
              status: 'FAILED',
              code,
              errorCode: code,
              error: gqlErr.message,
              message: gqlErr.message
            };
            report.details.push(errRes);
            safePost({ type: 'ITEM_DONE', index: i, studentName, result: errRes });

            if (isAuth) {
              report.endTime = new Date().toISOString();
              await setState({ state: 'SESSION_EXPIRED', currentTask: null, hasSavedSession: false, lastReport: report });
              safePost({
                type: 'DONE',
                savedCount: report.verifiedCount,
                failedCount: report.failedCount,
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
          }
          completedSteps++;
        }

        report.endTime = new Date().toISOString();
        await setState({
          state: 'COMPLETED',
          currentTask: `Hoàn tất: ${report.verifiedCount} thành công`,
          lastReport: report
        });
        safePost({
          type: 'DONE',
          savedCount: report.verifiedCount,
          failedCount: report.failedCount,
          result: { success: true, report }
        });
      }
    });
  });
}
