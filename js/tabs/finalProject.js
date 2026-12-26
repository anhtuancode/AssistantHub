import { isOwnLec, isClassExpired } from '../services/classVisibility.js';
/**
 * Page 8: Tiến độ Sản phẩm cuối khóa (C4K)
 * Tự động lấy danh sách lớp khi mở extension, chỉ lọc các lớp C4K đang ở Buổi >= 10 (isAvailable !== false).
 * Giao diện 2 cột gọn gàng: Trái chọn lớp -> Phải tạo Google Sheet & chấm tiến độ tự động.
 */

import { switchTab } from '../main.js';
import { setSelectedClassAndSession } from './students.js';
import { toast, showConfirm } from '../services/toast.js';
import { apiRequest, getCachedClasses, getCachedSessionsBatch } from '../services/apiBridge.js';
import {
  checkFinalProjectEligibility,
  analyzeClassSessionProgress,
  extractC4KCourseCode,
  getClassCodeFromClass,
  checkGoogleAuthStatus,
  getGoogleAuthToken,
  disconnectGoogleAuth,
  loadSavedSheetsMap,
  getClassSheetMeta,
  createFinalProjectSpreadsheet,
  deleteClassSheetAndMeta,
  syncAndEvaluateFinalProject,
  buildZaloReminderText,
  buildStudentProgressNote
} from '../services/googleSheetsClient.js';

let fpClass = null;
let fpSession = null;
let fpStudents = [];
let fpEvaluations = [];
let fpFilter = 'all';
let fpScannedClasses = [];
let fpIsScanning = false;
let fpHasAutoScanned = false;
let fpEventsBound = false;

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function setFinalProjectContext(cls, session, students = []) {
  if (!isOwnLec(cls)) {
    cls = null;
    session = null;
    students = [];
  }
  fpClass = cls;
  fpSession = session;
  fpStudents = Array.isArray(students)
    ? students.map(s => ({
        id: s.id,
        name: s.name || s.studentName || ''
      }))
    : [];
  fpEvaluations = [];
  updateSidebarFpBadge();
}

export function expireFinalProjects() {
  fpScannedClasses = fpScannedClasses.filter(({ cls }) => !isClassExpired(cls));
  if (isClassExpired(fpClass)) {
    setFinalProjectContext(null, null);
    refreshWorkspaceUI();
  }
  renderFilteredClassesList();
  updateSidebarFpBadge();
}

function updateSidebarFpBadge() {
  const badge = document.getElementById('sidebar-fp-badge');
  if (!badge) return;
  const count10 = fpScannedClasses.filter(x => x.isAtLeast10).length;
  if (count10 > 0) {
    badge.textContent = `${count10} lớp`;
    badge.style.display = 'inline-block';
    return;
  }
  const { eligible, sessionNumber } = checkFinalProjectEligibility(fpClass, fpSession);
  if (eligible) {
    badge.textContent = `B${sessionNumber}`;
    badge.style.display = 'inline-block';
  } else {
    badge.style.display = 'none';
  }
}

/**
 * Tự động quét lớp khi mở Extension (chạy nền, không chặn UI)
 */
export async function preloadFinalProjectClasses(reset = false) {
  if (reset) fpHasAutoScanned = false;
  if (fpHasAutoScanned || fpIsScanning) return;
  fpHasAutoScanned = true;
  const allCached = await loadClassesFromCacheForFilter();
  renderFilteredClassesList();
  updateSidebarFpBadge();
  // Chỉ quét LMS nếu cache hết hạn (>30 phút) hoặc còn lớp C4K chưa có cache buổi học
  if (!allCached) {
    await handleScanLmsClasses({ silent: true, forceRefresh: false });
  }
}

function clearDisqualifiedFpWorkspaceIfNeeded(classes = []) {
  if (!fpClass) return;
  const activeCode = getClassCodeFromClass(fpClass);
  const eligibleCodes = new Set(classes.filter(isOwnLec).map(getClassCodeFromClass).filter(Boolean));
  if (!isOwnLec(fpClass) || (activeCode && !eligibleCodes.has(activeCode))) {
    fpClass = null;
    fpSession = null;
    fpStudents = [];
    fpEvaluations = [];
  }
}

export async function initFinalProjectTab() {
  bindFinalProjectEvents();
  updateSidebarFpBadge();

  if (!fpHasAutoScanned && !fpIsScanning) {
    await preloadFinalProjectClasses();
  } else {
    await loadClassesFromCacheForFilter();
    renderFilteredClassesList();
    updateSidebarFpBadge();
  }

  await refreshAuthStatusUI();
  await refreshWorkspaceUI();
}

async function loadClassesFromCacheForFilter() {
  const cached = await getCachedClasses(Infinity);
  const classes = cached && Array.isArray(cached.classes) ? cached.classes : null;
  if (classes) clearDisqualifiedFpWorkspaceIfNeeded(classes);
  if (!classes || classes.length === 0) {
    fpScannedClasses = [];
    return false;
  }

  const eligibleClasses = classes.filter(cls => isOwnLec(cls) && extractC4KCourseCode(cls));
  const sheetsMap = await loadSavedSheetsMap();
  const cachedSessions = await getCachedSessionsBatch(eligibleClasses.map(cls => cls.classId || cls.id || cls.link || getClassCodeFromClass(cls)), Infinity, cached.teacherKey);
  const items = [];
  let missingSessions = Date.now() - cached.updatedAt >= 300000;

  for (const cls of eligibleClasses) {
    const classId = cls.classId || cls.id || cls.link || getClassCodeFromClass(cls);
    const sessCache = cachedSessions.get(classId);
    if (sessCache && Date.now() - sessCache.updatedAt >= 30 * 60000) missingSessions = true;
    const sessions = sessCache && Array.isArray(sessCache.sessions) ? sessCache.sessions : [];
    if (sessions.length === 0) {
      missingSessions = true;
      continue;
    }
    const info = analyzeClassSessionProgress(cls, sessions, 10);
    items.push({
      cls,
      classId,
      ...info,
      hasSheet: Boolean(sheetsMap[info.classCode] && sheetsMap[info.classCode].spreadsheetId)
    });
  }
  fpScannedClasses = items;
  return !missingSessions;
}

function renderClassesSkeleton() {
  const container = document.getElementById('fp-classes-list');
  if (!container) return;
  container.innerHTML = `
    <div class="mh-loading-bar"></div>
    ${Array.from({ length: 4 }, () => `
      <div class="mh-skeleton-card">
        <div style="flex: 1; display: flex; flex-direction: column; gap: 8px;">
          <div class="mh-skeleton mh-skeleton-line" style="width: 65%;"></div>
          <div class="mh-skeleton mh-skeleton-line" style="width: 40%; height: 10px;"></div>
        </div>
        <div class="mh-skeleton mh-skeleton-pill" style="width: 56px;"></div>
      </div>
    `).join('')}
  `;
}

function renderEvalLoadingState(isLoading, message = 'Đang đồng bộ & chấm tiến độ từ Google Sheet...') {
  const tbody = document.getElementById('fp-students-tbody');
  const emptyBox = document.getElementById('fp-empty-eval-box');
  if (!isLoading) return;
  if (emptyBox) emptyBox.style.display = 'none';
  if (tbody) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="padding: 18px 14px;">
          <div class="mh-loading-bar"></div>
          <div style="font-size: 12.5px; color: #64748B; margin-bottom: 10px; display: flex; align-items: center; gap: 8px;">
            <span class="mh-spinner" style="color: #E31E24;"></span>
            <span>${escapeHtml(message)}</span>
          </div>
          ${Array.from({ length: 4 }, () => `
            <div class="mh-skeleton-card" style="margin-bottom: 6px;">
              <div class="mh-skeleton mh-skeleton-line" style="width: 24%;"></div>
              <div class="mh-skeleton mh-skeleton-line" style="width: 30%;"></div>
              <div class="mh-skeleton mh-skeleton-pill" style="width: 80px;"></div>
            </div>
          `).join('')}
        </td>
      </tr>
    `;
  }
}

async function handleScanLmsClasses({ silent = false, forceRefresh = false } = {}) {
  if (fpIsScanning) return;
  fpIsScanning = true;

  const btn = document.getElementById('btn-fp-scan-classes');
  const statusEl = document.getElementById('fp-scan-status');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '...';
  }
  if (statusEl) {
    statusEl.style.display = 'block';
    statusEl.textContent = 'Đang quét lớp từ LMS...';
  }
  if (fpScannedClasses.length === 0) {
    renderClassesSkeleton();
  }

  try {
    let classes = [];
    const endpoint = forceRefresh
      ? '/api/automation/classes?status=running&forceRefresh=1'
      : '/api/automation/classes?status=running';
    const res = await apiRequest(endpoint, forceRefresh ? { forceRefresh: true } : {});
    if (res && res.success && Array.isArray(res.classes)) {
      classes = res.classes;
    } else {
      const cached = await getCachedClasses(24 * 60 * 60 * 1000);
      classes = (cached && cached.classes) || [];
    }

    clearDisqualifiedFpWorkspaceIfNeeded(classes);
    const c4kClasses = classes.filter(c => isOwnLec(c) && Boolean(extractC4KCourseCode(c)));
    const sheetsMap = await loadSavedSheetsMap();
    const scanned = [];
    const batch = await apiRequest('/api/automation/classes/read', {
      method: 'POST',
      body: JSON.stringify({ ids: c4kClasses.map(c => c.classId || c.id || c.link || getClassCodeFromClass(c)), refresh: forceRefresh })
    });
    if (!batch.success) throw new Error(batch.error || 'Không tải đủ buổi học.');


    for (let i = 0; i < c4kClasses.length; i++) {
      const cls = c4kClasses[i];
      const classCode = getClassCodeFromClass(cls);
      const classId = cls.classId || cls.id || cls.link || classCode;
      if (statusEl) {
        statusEl.textContent = `Đang kiểm tra buổi học (${i + 1}/${c4kClasses.length}): ${classCode}...`;
      }

      const sessions = batch.sessions.get(classId) || [];
      const info = analyzeClassSessionProgress(cls, sessions, 10);
      scanned.push({
        cls,
        classId,
        ...info,
        hasSheet: Boolean(sheetsMap[info.classCode] && sheetsMap[info.classCode].spreadsheetId)
      });
    }

    fpScannedClasses = scanned;
    renderFilteredClassesList();
    updateSidebarFpBadge();

    const count10 = scanned.filter(x => x.isAtLeast10).length;
    if (statusEl) {
      statusEl.style.display = 'none';
      statusEl.textContent = '';
    }
    if (!silent) {
      toast.success(`Đã cập nhật: ${count10} lớp C4K đang ở Buổi ≥ 10.`);
    }
  } catch (err) {
    if (statusEl) {
      statusEl.style.display = 'block';
      statusEl.textContent = err.message || 'Chưa kết nối LMS.';
    }
    if (!silent) {
      toast.error(err.message || 'Không thể quét danh sách lớp từ LMS.');
    }
  } finally {
    fpIsScanning = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = '↻';
    }
  }
}

function renderFilteredClassesList() {
  const container = document.getElementById('fp-classes-list');
  const countBadge = document.getElementById('fp-classes-count-badge');
  if (!container) return;

  // Chỉ lấy những lớp hiện tại đang ở Buổi 10 trở đi (có thể chọn & nhận xét từ Buổi 10)
  const filtered = fpScannedClasses.filter(item => item.isAtLeast10);
  if (countBadge) {
    countBadge.textContent = `${filtered.length} lớp`;
  }

  if (fpScannedClasses.length === 0) {
    container.innerHTML = `<div class="text-muted" style="padding: 20px 12px; text-align: center; font-size: 12.5px;">${fpIsScanning ? 'Đang tự động quét lớp từ LMS...' : 'Chưa có dữ liệu lớp. Hãy đảm bảo đã đăng nhập LMS và bấm "Quét lại".'}</div>`;
    return;
  }

  if (filtered.length === 0) {
    container.innerHTML = `<div class="text-muted" style="padding: 20px 12px; text-align: center; font-size: 12.5px;">Hiện chưa có lớp C4K nào đạt Buổi 10 trở đi (đã quét ${fpScannedClasses.length} lớp C4K).</div>`;
    return;
  }

  const activeCode = getClassCodeFromClass(fpClass);
  container.innerHTML = filtered.map(item => {
    const isSelected = activeCode && activeCode === item.classCode;
    const sheetDot = item.hasSheet
      ? '<span style="font-size: 11px; color: #16A34A; font-weight: 600;">● Đã có Sheet</span>'
      : '<span style="font-size: 11px; color: #94A3B8;">● Chưa tạo</span>';
    const isLmsDone = Boolean(item.targetSessionObj && item.targetSessionObj.isCompleted);
    const lmsTag = isLmsDone
      ? '<span style="font-size: 10.5px; color: #059669;">✓ Đã NX LMS</span>'
      : '<span style="font-size: 10.5px; color: #D97706;">○ Chưa NX LMS</span>';

    return `
      <button type="button" class="fp-class-card" data-fp-select-class="${escapeHtml(item.classCode)}" style="width: 100%; text-align: left; cursor: pointer; display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border: 1.5px solid ${isSelected ? '#E31E24' : '#E2E8F0'}; background: ${isSelected ? '#FEF2F2' : '#FFFFFF'}; border-radius: 10px; transition: all 0.15s ease;">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
          <strong style="font-size: 13px; color: #0F172A;">${escapeHtml(item.classCode)}</strong>
          <span class="tag tag-red" style="font-size: 10.5px; padding: 1px 6px;">Buổi ${item.currentSession}</span>
        </div>
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap;">
          <span class="tag tag-blue" style="font-size: 10.5px; padding: 1px 6px;">${escapeHtml(item.courseCode)}</span>
          ${sheetDot}
        </div>
        <div style="display: flex; justify-content: flex-end;">
          ${lmsTag}
        </div>
      </button>
    `;
  }).join('');
}

export async function handleSelectFilteredClass(classCode) {
  const item = fpScannedClasses.find(x => x.classCode === classCode);
  if (!item) return;

  const statusEl = document.getElementById('fp-scan-status');
  if (statusEl) {
    statusEl.style.display = 'block';
    statusEl.textContent = `Đang tải ${classCode}...`;
  }

  // Mở khung workspace ngay để hiển thị trang load skeleton giống các tab khác
  const emptyPrompt = document.getElementById('fp-no-class-prompt');
  const workspaceBox = document.getElementById('fp-workspace-box');
  const activeBadge = document.getElementById('fp-eligible-badge');
  if (emptyPrompt) emptyPrompt.style.display = 'none';
  if (workspaceBox) workspaceBox.style.display = 'block';
  if (activeBadge) activeBadge.textContent = `${classCode} • Đang tải...`;
  renderEvalLoadingState(true, `Đang tải danh sách học viên lớp ${classCode}...`);

  try {
    const targetSess = item.targetSessionObj || { sessionNumber: item.currentSession };
    const stuRes = await apiRequest('/api/automation/classes/read', {
      method: 'POST',
      body: JSON.stringify({ classId: item.classId, rosterSession: targetSess.sessionNumber || item.currentSession })
    });
    if (!stuRes.success) throw new Error(stuRes.error || 'Không tải được học viên.');
    const students = (stuRes && stuRes.data && Array.isArray(stuRes.data.students))
      ? stuRes.data.students
      : (stuRes && Array.isArray(stuRes.students) ? stuRes.students : []);

    setFinalProjectContext(item.cls, targetSess, students);

    if (statusEl) {
      statusEl.style.display = 'none';
      statusEl.textContent = '';
    }
    renderFilteredClassesList();
    await refreshWorkspaceUI();
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message || 'Lỗi tải học viên.';
    toast.error(err.message || `Không thể tải học viên lớp ${classCode}.`);
  }
}

async function refreshWorkspaceUI() {
  const emptyPrompt = document.getElementById('fp-no-class-prompt');
  const workspaceBox = document.getElementById('fp-workspace-box');
  const activeBadge = document.getElementById('fp-eligible-badge');

  const classCode = getClassCodeFromClass(fpClass);
  const courseCode = extractC4KCourseCode(fpClass);
  const sessionNumber = fpSession && fpSession.sessionNumber != null ? parseInt(fpSession.sessionNumber, 10) : null;

  if (!classCode || !courseCode) {
    if (emptyPrompt) emptyPrompt.style.display = 'block';
    if (workspaceBox) workspaceBox.style.display = 'none';
    return;
  }

  if (emptyPrompt) emptyPrompt.style.display = 'none';
  if (workspaceBox) workspaceBox.style.display = 'block';
  if (activeBadge) {
    activeBadge.textContent = `${classCode} • Buổi ${sessionNumber || '?'} • ${fpStudents.length} HV`;
  }

  await refreshSheetStateUI();

  // Nếu lớp đã có Sheet và chưa đồng bộ phiên này -> tự động đồng bộ & hiển thị luôn
  const meta = await getClassSheetMeta(classCode);
  if (meta && meta.spreadsheetId && fpEvaluations.length === 0) {
    await handleSyncAndEvaluate({ silent: true });
  }
}

async function refreshAuthStatusUI() {
  const statusBadge = document.getElementById('fp-auth-status-badge');
  const connectBtn = document.getElementById('btn-fp-google-connect');
  const disconnectBtn = document.getElementById('btn-fp-google-disconnect');
  const oauthWarn = document.getElementById('fp-oauth-placeholder-warn');

  const status = await checkGoogleAuthStatus();
  if (oauthWarn) {
    oauthWarn.style.display = status.configured ? 'none' : 'block';
  }

  if (statusBadge) {
    if (!status.configured) {
      statusBadge.className = 'tag tag-red';
      statusBadge.textContent = 'Chưa có Client ID';
    } else if (status.connected) {
      statusBadge.className = 'tag tag-green';
      statusBadge.textContent = 'Đã kết nối Google';
    } else {
      statusBadge.className = 'tag tag-yellow';
      statusBadge.textContent = 'Chưa đăng nhập Google';
    }
  }

  if (connectBtn) connectBtn.style.display = status.connected ? 'none' : 'inline-flex';
  if (disconnectBtn) disconnectBtn.parentElement.hidden = !status.connected;
  if (disconnectBtn) disconnectBtn.style.display = status.connected ? 'inline-flex' : 'none';
}

async function refreshSheetStateUI() {
  const classCode = getClassCodeFromClass(fpClass);
  const meta = await getClassSheetMeta(classCode);

  const autoBadge = document.getElementById('fp-auto-sync-badge');
  if (autoBadge) autoBadge.style.display = fpEvaluations.length > 0 ? 'inline-block' : 'none';

  const createBox = document.getElementById('fp-create-sheet-box');
  const sheetInfoBox = document.getElementById('fp-sheet-info-box');
  const sheetUrlLink = document.getElementById('fp-sheet-url-link');

  if (meta && meta.spreadsheetId) {
    if (createBox) createBox.style.display = 'none';
    if (sheetInfoBox) sheetInfoBox.style.display = 'block';
    if (sheetUrlLink) {
      sheetUrlLink.href = meta.spreadsheetUrl;
    }
  } else {
    if (createBox) createBox.style.display = 'block';
    if (sheetInfoBox) sheetInfoBox.style.display = 'none';
  }

  renderEvaluationsTable();
}

function renderEvaluationsTable() {
  const tbody = document.getElementById('fp-students-tbody');
  const emptyBox = document.getElementById('fp-empty-eval-box');
  const kpiTotal = document.getElementById('fp-kpi-total');
  const kpiGood = document.getElementById('fp-kpi-good');
  const kpiNeeds = document.getElementById('fp-kpi-needs');
  const kpiNotStarted = document.getElementById('fp-kpi-not-started');

  const total = fpEvaluations.length;
  const goodCount = fpEvaluations.filter(s => s.status === 'good').length;
  const needsCount = fpEvaluations.filter(s => s.status === 'needs_work').length;
  const notStartedCount = fpEvaluations.filter(s => s.status === 'not_started').length;

  if (kpiTotal) kpiTotal.textContent = String(total);
  if (kpiGood) kpiGood.textContent = String(goodCount);
  if (kpiNeeds) kpiNeeds.textContent = String(needsCount);
  if (kpiNotStarted) kpiNotStarted.textContent = String(notStartedCount);

  if (!tbody) return;

  const filtered = fpFilter === 'all'
    ? fpEvaluations
    : fpEvaluations.filter(s => s.status === fpFilter);

  if (filtered.length === 0) {
    tbody.innerHTML = '';
    if (emptyBox) {
      emptyBox.style.display = 'block';
      emptyBox.textContent = total === 0
        ? 'Bấm "Đồng bộ & Chấm tiến độ" sau khi tạo Google Sheet để xem kết quả.'
        : 'Không có học viên nào thuộc bộ lọc hiện tại.';
    }
    return;
  }

  if (emptyBox) emptyBox.style.display = 'none';

  tbody.innerHTML = filtered.map((item, idx) => {
    let badgeClass = 'tag tag-green';
    let statusLabel = '● Đạt';
    let barColor = '#16A34A';
    if (item.status === 'not_started') {
      badgeClass = 'tag tag-red';
      statusLabel = '● Chưa làm';
      barColor = '#CBD5E1';
    } else if (item.status === 'needs_work') {
      badgeClass = 'tag tag-yellow';
      statusLabel = '● Chưa tốt';
      barColor = '#D97706';
    }

    const sessionBadgeText = item.currentEntry ? escapeHtml(item.currentEntry.label) : 'Buổi 10';
    const issueSummary = item.issues && item.issues.length > 0
      ? `<div style="font-size: 11px; color: #B91C1C; margin-top: 3px; line-height: 1.3;">${escapeHtml(item.issues[0])}</div>`
      : '';
    const sttStr = String(idx + 1).padStart(2, '0');

    const featText = item.featureCount > 0
      ? `${item.featuresDoneCount || 0}/${item.featureCount} tính năng`
      : '0 tính năng';

    return `
      <tr>
        <td class="text-muted">${sttStr}</td>
        <td><strong>${escapeHtml(item.studentName)}</strong></td>
        <td>${item.topic ? escapeHtml(item.topic) : '<span class="text-muted" style="font-style: italic;">Chưa đăng ký chủ đề</span>'}</td>
        <td>${featText}</td>
        <td><span class="tag tag-blue" style="font-size: 11px;">${sessionBadgeText}</span></td>
        <td>
          <div style="display: flex; align-items: center; gap: 6px;">
            <div style="flex: 1; height: 6px; background: #E2E8F0; border-radius: 999px; overflow: hidden; min-width: 54px;">
              <div style="width: ${item.completionPct}%; height: 100%; background: ${barColor}; border-radius: 999px;"></div>
            </div>
            <strong style="font-size: 11.5px; color: #0F172A; min-width: 32px; text-align: right;">${item.completionPct}%</strong>
          </div>
        </td>
        <td>
          <span class="${badgeClass}" style="white-space: nowrap;">${statusLabel}</span>
          ${issueSummary}
        </td>
      </tr>
    `;
  }).join('');
}

async function handleCreateSheet() {
  const classCode = getClassCodeFromClass(fpClass);
  const btn = document.getElementById('btn-fp-create-sheet');

  if (fpStudents.length === 0) {
    toast.warning('Chưa có danh sách học viên. Hãy chọn lại lớp ở cột bên trái.');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Đang tạo Google Sheet...';
  }
  try {
    const meta = await createFinalProjectSpreadsheet({
      classCode,
      students: fpStudents,
      startSession: 10,
      endSession: 13
    });
    const matched = fpScannedClasses.find(x => x.classCode === classCode);
    if (matched) matched.hasSheet = true;
    renderFilteredClassesList();

    toast.success(`Đã tạo Sheet cho lớp ${classCode}. Mở Sheet để cấp quyền cho người cần truy cập.`);
    await refreshAuthStatusUI();
    await refreshSheetStateUI();
    if (meta && meta.spreadsheetUrl && navigator.clipboard) {
      await navigator.clipboard.writeText(meta.spreadsheetUrl).catch(() => {});
    }
  } catch (err) {
    toast.error(err.message || 'Lỗi khi tạo Google Sheet.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Tạo Google Sheet (Buổi 10–13)';
    }
  }
}

async function handleSyncAndEvaluate({ silent = false } = {}) {
  const classCode = getClassCodeFromClass(fpClass);
  const meta = await getClassSheetMeta(classCode);
  const btn = document.getElementById('btn-fp-sync-eval');

  if (!meta || !meta.spreadsheetId) {
    if (!silent) toast.warning('Lớp này chưa có Google Sheet. Hãy tạo mới trước.');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Đang đồng bộ...';
  }
  renderEvalLoadingState(true, 'Đang đồng bộ & chấm tiến độ từ Google Sheet...');
  try {
    const currentSession = fpSession ? parseInt(fpSession.sessionNumber, 10) : meta.startSession;
    fpEvaluations = await syncAndEvaluateFinalProject({
      classCode,
      spreadsheetId: meta.spreadsheetId,
      studentTabs: meta.studentTabs || [],
      currentSession,
      startSession: meta.startSession || 10
    });
    renderEvaluationsTable();

    // Tự động đẩy ghi chú tiến độ sang Nhận xét (draft) & lưu nhắc nhở Zalo ngay khi xem tiến độ
    autoSyncDraftAndZaloReminder(classCode, currentSession, fpEvaluations, meta.spreadsheetUrl || '');

    const notStarted = fpEvaluations.filter(s => s.status === 'not_started').length;
    const needsWork = fpEvaluations.filter(s => s.status === 'needs_work').length;
    if (!silent) {
      toast.success(`Đã chấm ${fpEvaluations.length} bạn & tự động cập nhật Nhận xét/Zalo (${notStarted} chưa làm, ${needsWork} chưa tốt).`);
    }
  } catch (err) {
    renderEvaluationsTable();
    if (!silent) toast.error(err.message || 'Không thể đồng bộ Google Sheet.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '↻ Đồng bộ & Chấm';
    }
  }
}

function autoSyncDraftAndZaloReminder(classCode, sessionNumber, evaluations = [], spreadsheetUrl = '') {
  if (!classCode || !Array.isArray(evaluations) || evaluations.length === 0) return;

  // 1. Tự động lưu tin nhắn nhắc nhở Zalo cho lớp
  try {
    const reminderText = buildZaloReminderText(classCode, evaluations, spreadsheetUrl);
    localStorage.setItem(`mindx_fp_zalo_reminder_${classCode}`, JSON.stringify({
      classCode,
      sessionNumber,
      text: reminderText,
      spreadsheetUrl,
      updatedAt: Date.now()
    }));
  } catch (_) {}

  // 2. Tự động đồng bộ ghi chú tiến độ SPCK sang bản nháp tab Học viên
  if (!sessionNumber) return;
  const noteByName = new Map();
  evaluations.forEach(item => {
    noteByName.set(String(item.studentName || '').trim().toLowerCase(), buildStudentProgressNote(item));
  });

  const draftKey = `mindx_session_draft_${fpClass?.teacherKey ? encodeURIComponent(fpClass.teacherKey) + ":" : ""}${classCode}_${sessionNumber}`;
  let draft = {};
  try {
    const raw = localStorage.getItem(draftKey);
    if (raw) draft = JSON.parse(raw) || {};
    if (draft.teacherKey && draft.teacherKey !== fpClass?.teacherKey) return;
    draft.teacherKey = fpClass?.teacherKey;
  } catch (_) {}

  const baseStudents = Array.isArray(draft.students) && draft.students.length > 0
    ? draft.students
    : fpStudents.map((s, idx) => ({ id: s.id || `st-${idx}`, name: s.name, note: '' }));

  const updatedStudents = baseStudents.map(st => {
    const key = String(st.name || st.studentName || '').trim().toLowerCase();
    const fpNote = noteByName.get(key);
    if (!fpNote) return st;
    const existingNote = String(st.note || '').trim();
    if (!existingNote || existingNote.startsWith('Tiến độ SPCK')) {
      return { ...st, note: fpNote };
    }
    return st;
  });

  try {
    localStorage.setItem(draftKey, JSON.stringify({
      ...draft,
      status: draft.status || 'draft',
      updatedAt: Date.now(),
      students: updatedStudents
    }));
    const autoBadge = document.getElementById('fp-auto-sync-badge');
    if (autoBadge) autoBadge.style.display = 'inline-block';
  } catch (_) {}
}

async function handleCopyReminder() {
  const classCode = getClassCodeFromClass(fpClass);
  const meta = await getClassSheetMeta(classCode);
  if (fpEvaluations.length === 0) {
    toast.warning('Hãy bấm "Đồng bộ & Chấm tiến độ" trước để lấy danh sách nhắc nhở.');
    return;
  }
  const text = buildZaloReminderText(classCode, fpEvaluations, meta ? meta.spreadsheetUrl : '');
  try {
    await navigator.clipboard.writeText(text);
    toast.success('Đã copy tin nhắn nhắc nhở Zalo vào Clipboard!');
  } catch (_) {
    toast.error('Không thể copy vào Clipboard.');
  }
}

async function handlePushToComments() {
  const classCode = getClassCodeFromClass(fpClass);
  const sessionNumber = fpSession && fpSession.sessionNumber != null ? parseInt(fpSession.sessionNumber, 10) : null;
  if (!classCode || !sessionNumber) {
    toast.warning('Vui lòng chọn lớp ở cột bên trái trước.');
    return;
  }
  if (fpEvaluations.length === 0) {
    toast.warning('Hãy bấm "↻ Đồng bộ & Chấm" trước để lấy dữ liệu phân tích tiến độ.');
    return;
  }

  const noteByName = new Map();
  fpEvaluations.forEach(item => {
    noteByName.set(String(item.studentName || '').trim().toLowerCase(), buildStudentProgressNote(item));
  });

  const draftKey = `mindx_session_draft_${fpClass?.teacherKey ? encodeURIComponent(fpClass.teacherKey) + ":" : ""}${classCode}_${sessionNumber}`;
  let draft = {};
  try {
    const raw = localStorage.getItem(draftKey);
    if (raw) draft = JSON.parse(raw) || {};
    if (draft.teacherKey && draft.teacherKey !== fpClass?.teacherKey) return;
    draft.teacherKey = fpClass?.teacherKey;
  } catch (_) {}

  const baseStudents = Array.isArray(draft.students) && draft.students.length > 0
    ? draft.students
    : fpStudents.map((s, idx) => ({ id: s.id || `st-${idx}`, name: s.name, note: '' }));

  const updatedStudents = baseStudents.map(st => {
    const key = String(st.name || st.studentName || '').trim().toLowerCase();
    const fpNote = noteByName.get(key);
    if (!fpNote) return st;
    return { ...st, note: fpNote };
  });

  try {
    localStorage.setItem(draftKey, JSON.stringify({
      ...draft,
      status: draft.status || 'draft',
      updatedAt: Date.now(),
      students: updatedStudents
    }));
  } catch (_) {}

  toast.success(`Đã đẩy ghi chú tiến độ SPCK cho ${fpEvaluations.length} bạn sang tab Học viên!`);
  setSelectedClassAndSession(fpClass, fpSession);
  switchTab('tab-students');
}

function bindFinalProjectEvents() {
  if (fpEventsBound) return;
  fpEventsBound = true;

  const scanBtn = document.getElementById('btn-fp-scan-classes');
  if (scanBtn) {
    scanBtn.addEventListener('click', () => handleScanLmsClasses({ silent: false, forceRefresh: true }));
  }

  const classesListEl = document.getElementById('fp-classes-list');
  if (classesListEl) {
    classesListEl.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-fp-select-class]');
      if (!btn) return;
      const code = btn.getAttribute('data-fp-select-class');
      if (code) handleSelectFilteredClass(code);
    });
  }

  const startSel = document.getElementById('select-fp-start-session');
  if (startSel) {
    startSel.addEventListener('change', () => {
      startSel.dataset.userChanged = '1';
    });
  }

  const connectBtn = document.getElementById('btn-fp-google-connect');
  if (connectBtn) {
    connectBtn.addEventListener('click', async () => {
      try {
        await getGoogleAuthToken(true);
        toast.success('Kết nối Google Drive thành công!');
        await refreshAuthStatusUI();
      } catch (err) {
        toast.error(err.message || 'Đăng nhập Google thất bại.');
      }
    });
  }

  const disconnectBtn = document.getElementById('btn-fp-google-disconnect');
  if (disconnectBtn) {
    disconnectBtn.addEventListener('click', async () => {
      await disconnectGoogleAuth();
      toast.info('Đã ngắt kết nối tài khoản Google.');
      await refreshAuthStatusUI();
    });
  }

  const createBtn = document.getElementById('btn-fp-create-sheet');
  if (createBtn) createBtn.addEventListener('click', handleCreateSheet);

  const syncBtn = document.getElementById('btn-fp-sync-eval');
  if (syncBtn) syncBtn.addEventListener('click', () => handleSyncAndEvaluate({ silent: false }));

  const copyLinkBtn = document.getElementById('btn-fp-copy-link');
  if (copyLinkBtn) {
    copyLinkBtn.addEventListener('click', async () => {
      const classCode = getClassCodeFromClass(fpClass);
      const meta = await getClassSheetMeta(classCode);
      if (meta && meta.spreadsheetUrl) {
        await navigator.clipboard.writeText(meta.spreadsheetUrl);
        toast.success('Đã copy link Google Sheet lớp!');
      }
    });
  }

  const resetSheetBtn = document.getElementById('btn-fp-reset-sheet');
  if (resetSheetBtn) {
    resetSheetBtn.addEventListener('click', async () => {
      const classCode = getClassCodeFromClass(fpClass);
      const ok = await showConfirm(`Xóa Sheet cũ của lớp ${classCode} trên Google Drive để tạo lại Sheet mới?`);
      if (!ok) return;
      try {
        await deleteClassSheetAndMeta(classCode, { interactive: true });
        toast.success(`Đã xóa Sheet cũ của lớp ${classCode} trên Drive.`);
      } catch (err) {
        toast.error(err.message || 'Không thể xóa Sheet cũ trên Drive.');
        return;
      }
      const matched = fpScannedClasses.find(x => x.classCode === classCode);
      if (matched) matched.hasSheet = false;
      fpEvaluations = [];
      renderFilteredClassesList();
      await refreshSheetStateUI();
    });
  }

  const reminderBtn = document.getElementById('btn-fp-copy-reminder');
  if (reminderBtn) reminderBtn.addEventListener('click', handleCopyReminder);

  const pushCommentsBtn = document.getElementById('btn-fp-push-comments');
  if (pushCommentsBtn) pushCommentsBtn.addEventListener('click', handlePushToComments);

  const filterGroup = document.getElementById('fp-filter-group');
  if (filterGroup) {
    filterGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-fp-filter]');
      if (!btn) return;
      fpFilter = btn.getAttribute('data-fp-filter') || 'all';
      filterGroup.querySelectorAll('button[data-fp-filter]').forEach(b => {
        b.classList.toggle('active', b === btn);
        b.classList.toggle('btn-primary', b === btn);
        b.classList.toggle('btn-secondary', b !== btn);
      });
      renderEvaluationsTable();
    });
  }
}
