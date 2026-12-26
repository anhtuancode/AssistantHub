import { isOwnLec, isClassExpired } from '../services/classVisibility.js';
/**
 * Page 7: Teacher Point (Chỉ áp dụng lớp ROB Buổi 4 & Buổi 8)
 * Gửi Google Form siêu tốc bằng HTTP POST trực tiếp.
 */

import { switchTab } from '../main.js';
import { toast, showConfirm } from '../services/toast.js';
import { ICONS } from '../services/icons.js';
import { apiRequest, getCachedClasses, getCachedSessionsBatch } from '../services/apiBridge.js';

const DEFAULT_TP_FORM_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSfyK41x_vyFztgjU1sTgJGLiHE1yvf7mmHuUQe5gUQDLQcO_Q/viewform';
const STORAGE_KEY_TP_HISTORY = 'mindx_tp_submitted_history';

let tpClass = null;
let tpSession = null;
let tpStudents = [];
let tpFormLoaded = false;
let tpRobScannedClasses = [];
let tpIsScanning = false;
let tpHasAutoScanned = false;
let tpEventsBound = false;

export function getTpHistoryKey(classCode, sessionNumber) {
  return `${String(classCode || '').trim()}_B${parseInt(sessionNumber, 10) || 0}`;
}

export async function loadTpHistory() {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      const res = await chrome.storage.local.get(STORAGE_KEY_TP_HISTORY);
      return (res && res[STORAGE_KEY_TP_HISTORY]) || {};
    }
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY_TP_HISTORY);
      return raw ? JSON.parse(raw) : {};
    }
  } catch (_) {}
  return {};
}

export async function saveTpHistoryEntry(classCode, sessionNumber, entry) {
  if (!classCode || !sessionNumber) return;
  const map = await loadTpHistory();
  map[getTpHistoryKey(classCode, sessionNumber)] = entry;
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ [STORAGE_KEY_TP_HISTORY]: map });
    } else if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_TP_HISTORY, JSON.stringify(map));
    }
  } catch (_) {}
}

/**
 * Tìm các buổi B4/B8 hiện tại hoặc bị quên (chưa gửi TP) của 1 lớp ROB
 */
export function findEligibleOrMissedRobSessions(sessions = [], classCode = '', tpHistory = {}) {
  if (!Array.isArray(sessions) || sessions.length === 0) return [];
  if (!String(classCode || '').toUpperCase().includes('ROB')) return [];

  const available = sessions
    .filter(s => s && s.isAvailable !== false && Number.isFinite(parseInt(s.sessionNumber, 10)))
    .sort((a, b) => parseInt(a.sessionNumber, 10) - parseInt(b.sessionNumber, 10));
  if (available.length === 0) return [];

  const latestNum = parseInt(available[available.length - 1].sessionNumber, 10);
  const matches = [];

  for (const sNum of [8, 4]) {
    const sessObj = available.find(s => parseInt(s.sessionNumber, 10) === sNum);
    if (!sessObj) continue;
    const hKey = getTpHistoryKey(classCode, sNum);
    const historyEntry = tpHistory[hKey] || null;
    const isSent = Boolean(historyEntry && historyEntry.sentCount > 0);
    const isLmsCompleted = Boolean(sessObj.isCompleted);

    if (sNum === latestNum) {
      matches.push({
        sessionNumber: sNum,
        targetSessionObj: sessObj,
        isCurrent: true,
        isMissed: false,
        taughtByOtherSupply: Boolean(sessObj.taughtByOtherSupply),
        otherSupplyTeacherName: sessObj.otherSupplyTeacherName || '',
        tpHistory: historyEntry,
        isLmsCompleted
      });
    } else if (sNum < latestNum && !isSent && (latestNum - sNum <= 2 || !isLmsCompleted)) {
      matches.push({
        sessionNumber: sNum,
        targetSessionObj: sessObj,
        isCurrent: false,
        isMissed: true,
        taughtByOtherSupply: Boolean(sessObj.taughtByOtherSupply),
        otherSupplyTeacherName: sessObj.otherSupplyTeacherName || '',
        tpHistory: null,
        isLmsCompleted
      });
    }
  }

  return matches;
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getClassCode(cls) {
  if (!cls) return '';
  return String(cls.classCode || cls.code || (cls.title ? cls.title.split('—')[0].trim() : '') || '').trim();
}

export function checkTeacherPointEligibility(cls, session) {
  const classCode = getClassCode(cls);
  const sessionNumber = session ? parseInt(session.sessionNumber, 10) : null;
  const isRob = classCode.toUpperCase().includes('ROB');
  const isTargetSession = sessionNumber === 4 || sessionNumber === 8;
  const isSupply = Boolean(cls && cls.isSupply);
  return {
    eligible: isRob && isTargetSession && isOwnLec(cls),
    isSupply,
    classCode,
    sessionNumber
  };
}

export function setTeacherPointContext(cls, session, students = []) {
  if (!isOwnLec(cls)) {
    cls = null;
    session = null;
    students = [];
  }
  tpClass = cls;
  tpSession = session;
  tpStudents = Array.isArray(students)
    ? students.map(s => ({
        id: s.id,
        name: s.name || s.studentName,
        attendance: (s.attendance || s.attendanceStatus || 'PRESENT').toUpperCase(),
        selected: (s.attendance || s.attendanceStatus || 'PRESENT').toUpperCase() !== 'ABSENT',
        tpStatus: 'pending'
      }))
    : [];

  updateSidebarReminderBadge();
}

export function expireTeacherPoints() {
  tpRobScannedClasses = tpRobScannedClasses.filter(({ cls }) => !isClassExpired(cls));
  if (isClassExpired(tpClass)) {
    setTeacherPointContext(null, null);
    document.getElementById('tp-active-box').style.display = 'none';
    document.getElementById('tp-locked-box').style.display = 'block';
  }
  renderTpRobClassesList();
  updateSidebarReminderBadge();
}

function updateSidebarReminderBadge() {
  const badge = document.getElementById('sidebar-tp-badge');
  if (!badge) return;

  const targetList = tpRobScannedClasses.filter(x => x.isTargetSession);
  const pendingCount = targetList.filter(x => !x.tpHistory || x.tpHistory.sentCount === 0).length;

  if (pendingCount > 0) {
    badge.className = 'tag tag-red';
    badge.textContent = `${pendingCount} chưa gửi`;
    badge.style.display = 'inline-block';
    return;
  }


  badge.style.display = 'none';
}

function clearUnassignedContext(classes) {
  if (tpClass && !classes.some(c => isOwnLec(c) && getClassCode(c) === getClassCode(tpClass))) {
    setTeacherPointContext(null, null);
  }
}

async function loadRobClassesFromCache() {
  const cached = await getCachedClasses(Infinity);
  const classes = cached && Array.isArray(cached.classes) ? cached.classes : null;
  if (classes) clearUnassignedContext(classes);
  if (!classes || classes.length === 0) {
    tpRobScannedClasses = [];
    return false;
  }

  const tpHistory = await loadTpHistory();
  const eligible = classes.filter(cls => isOwnLec(cls) && getClassCode(cls).toUpperCase().includes('ROB'));
  const cachedSessions = await getCachedSessionsBatch(eligible.map(cls => cls.classId || cls.id || cls.link || getClassCode(cls)), Infinity, cached.teacherKey);
  const items = [];
  let missingSessions = Date.now() - cached.updatedAt >= 300000;
  for (const cls of eligible) {
    const classCode = getClassCode(cls);
    const classId = cls.classId || cls.id || cls.link || classCode;
    const sessCache = cachedSessions.get(classId);
    if (sessCache && Date.now() - sessCache.updatedAt >= 30 * 60000) missingSessions = true;
    const sessions = sessCache && Array.isArray(sessCache.sessions) ? sessCache.sessions : [];
    if (sessions.length === 0) {
      missingSessions = true;
      continue;
    }
    const matches = findEligibleOrMissedRobSessions(sessions, classCode, tpHistory);
    if (matches.length === 0) {
      items.push({ cls, classId, classCode, currentSession: 0, isTargetSession: false });
    } else {
      matches.forEach(m => {
        items.push({
          key: getTpHistoryKey(classCode, m.sessionNumber),
          cls,
          classId,
          classCode,
          currentSession: m.sessionNumber,
          targetSessionObj: m.targetSessionObj,
          isMissed: m.isMissed,
          taughtByOtherSupply: Boolean(m.taughtByOtherSupply),
          otherSupplyTeacherName: m.otherSupplyTeacherName || '',
          tpHistory: m.tpHistory,
          isLmsCompleted: m.isLmsCompleted,
          isTargetSession: true
        });
      });
    }
  }
  tpRobScannedClasses = items;
  return !missingSessions;
}

function renderRobClassesSkeleton() {
  const container = document.getElementById('tp-rob-classes-list');
  if (!container) return;
  container.innerHTML = `
    <div class="mh-loading-bar"></div>
    ${Array.from({ length: 3 }, () => `
      <div class="mh-skeleton-card">
        <div style="flex: 1; display: flex; flex-direction: column; gap: 8px;">
          <div class="mh-skeleton mh-skeleton-line" style="width: 65%;"></div>
          <div class="mh-skeleton mh-skeleton-line" style="width: 40%; height: 10px;"></div>
        </div>
        <div class="mh-skeleton mh-skeleton-pill" style="width: 50px;"></div>
      </div>
    `).join('')}
  `;
}

function renderTpRobClassesList() {
  const container = document.getElementById('tp-rob-classes-list');
  const countBadge = document.getElementById('tp-rob-count-badge');
  if (!container) return;

  const eligibleList = tpRobScannedClasses.filter(x => x.isTargetSession);
  if (countBadge) countBadge.textContent = String(eligibleList.length);

  if (tpRobScannedClasses.length === 0) {
    container.innerHTML = `<div class="text-muted" style="padding: 16px 10px; text-align: center; font-size: 12px;">${tpIsScanning ? 'Đang quét lớp ROB...' : 'Chưa có dữ liệu. Bấm "↻" để quét từ LMS.'}</div>`;
    return;
  }

  if (eligibleList.length === 0) {
    container.innerHTML = `<div class="text-muted" style="padding: 16px 10px; text-align: center; font-size: 12px;">Hiện chưa có lớp ROB nào đang ở Buổi 4 hoặc Buổi 8.</div>`;
    return;
  }

  const activeCode = getClassCode(tpClass);
  const activeSession = tpSession ? parseInt(tpSession.sessionNumber, 10) : 0;
  container.innerHTML = eligibleList.map(item => {
    const isSelected = activeCode && activeCode === item.classCode && activeSession === item.currentSession;
    const sessionTag = item.isMissed
      ? `<span class="tag tag-yellow" style="font-size: 10.5px; padding: 1px 6px;">Quên B${item.currentSession}</span>`
      : `<span class="tag tag-red" style="font-size: 10.5px; padding: 1px 6px;">Buổi ${item.currentSession}</span>`;
    const tpStatusLine = (item.tpHistory && item.tpHistory.sentCount > 0)
      ? `<span style="font-size: 11px; color: #16A34A; font-weight: 600;">● Đã gửi (${item.tpHistory.sentCount}/${item.tpHistory.totalCount})</span>`
      : `<span style="font-size: 11px; color: #DC2626; font-weight: 600;">● Chưa gửi TP</span>`;
    const lmsStatusLine = item.isLmsCompleted
      ? `<span style="font-size: 10.5px; color: #059669;">✓ Đã nhận xét LMS</span>`
      : `<span style="font-size: 10.5px; color: #D97706;">○ Chưa nhận xét LMS</span>`;

    const otherSupplyBadge = item.taughtByOtherSupply
      ? `<span class="tag tag-yellow" style="font-size: 10px; padding: 1px 6px;">GV khác dạy thay B${item.currentSession}${item.otherSupplyTeacherName ? ` (${escapeHtml(item.otherSupplyTeacherName)})` : ''}</span>`
      : '';

    return `
      <button type="button" data-tp-select-key="${escapeHtml(item.key)}" data-tp-select-class="${escapeHtml(item.classCode)}" style="width: 100%; text-align: left; cursor: pointer; display: flex; flex-direction: column; gap: 5px; padding: 10px 12px; border: 1.5px solid ${isSelected ? '#E31E24' : '#E2E8F0'}; background: ${isSelected ? '#FEF2F2' : '#FFFFFF'}; border-radius: 10px;">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%;">
          <strong style="font-size: 12.5px; color: #0F172A;">${escapeHtml(item.classCode)}</strong>
          ${sessionTag}
        </div>
        ${otherSupplyBadge ? `<div style="display: flex; width: 100%;">${otherSupplyBadge}</div>` : ''}
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; width: 100%; flex-wrap: wrap;">
          ${tpStatusLine}
          ${lmsStatusLine}
        </div>
      </button>
    `;
  }).join('');
}

async function handleScanRobClasses({ silent = false, forceRefresh = false } = {}) {
  if (tpIsScanning) return;
  tpIsScanning = true;

  const btn = document.getElementById('btn-tp-scan-rob');
  const statusEl = document.getElementById('tp-rob-status');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '...';
  }
  if (statusEl) {
    statusEl.style.display = 'block';
    statusEl.textContent = 'Đang quét lớp ROB...';
  }
  if (tpRobScannedClasses.length === 0) {
    renderRobClassesSkeleton();
  }

  try {
    const endpoint = forceRefresh
      ? '/api/automation/classes?status=running&forceRefresh=1'
      : '/api/automation/classes?status=running';
    const res = await apiRequest(endpoint, forceRefresh ? { forceRefresh: true } : {});
    const classes = (res && res.success && Array.isArray(res.classes))
      ? res.classes
      : ((await getCachedClasses(24 * 60 * 60 * 1000))?.classes || []);

    clearUnassignedContext(classes);
    const robClasses = classes.filter(c => isOwnLec(c) && getClassCode(c).toUpperCase().includes('ROB'));
    const tpHistory = await loadTpHistory();
    const scanned = [];
    const batch = await apiRequest('/api/automation/classes/read', {
      method: 'POST',
      body: JSON.stringify({ ids: robClasses.map(c => c.classId || c.id || c.link || getClassCode(c)), refresh: forceRefresh })
    });
    if (!batch.success) throw new Error(batch.error || 'Không tải đủ buổi học.');


    for (let i = 0; i < robClasses.length; i++) {
      const cls = robClasses[i];
      const classCode = getClassCode(cls);
      const classId = cls.classId || cls.id || cls.link || classCode;
      if (statusEl) statusEl.textContent = `Kiểm tra (${i + 1}/${robClasses.length}): ${classCode}...`;

      const sessions = batch.sessions.get(classId) || [];
      const matches = findEligibleOrMissedRobSessions(sessions, classCode, tpHistory);
      if (matches.length === 0) {
        scanned.push({ cls, classId, classCode, currentSession: 0, isTargetSession: false });
      } else {
        matches.forEach(m => {
          scanned.push({
            key: getTpHistoryKey(classCode, m.sessionNumber),
            cls,
            classId,
            classCode,
            currentSession: m.sessionNumber,
            targetSessionObj: m.targetSessionObj,
            isMissed: m.isMissed,
            taughtByOtherSupply: Boolean(m.taughtByOtherSupply),
            otherSupplyTeacherName: m.otherSupplyTeacherName || '',
            tpHistory: m.tpHistory,
            isLmsCompleted: m.isLmsCompleted,
            isTargetSession: true
          });
        });
      }
    }

    tpRobScannedClasses = scanned;
    renderTpRobClassesList();
    updateSidebarReminderBadge();

    if (statusEl) {
      statusEl.style.display = 'none';
      statusEl.textContent = '';
    }
    if (!silent) {
      const cnt = scanned.filter(x => x.isTargetSession).length;
      toast.success(`Đã quét xong: ${cnt} lớp ROB đang ở Buổi 4 hoặc Buổi 8.`);
    }
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message || 'Chưa kết nối LMS.';
    if (!silent) toast.error(err.message || 'Không thể quét lớp ROB.');
  } finally {
    tpIsScanning = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = '↻';
    }
  }
}

export async function handleSelectRobClass(selectKey) {
  const item = tpRobScannedClasses.find(x => x.key === selectKey || x.classCode === selectKey);
  if (!item) return;

  const statusEl = document.getElementById('tp-rob-status');
  if (statusEl) {
    statusEl.style.display = 'block';
    statusEl.textContent = `Đang nạp ${item.classCode} (Buổi ${item.currentSession})...`;
  }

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

    tpFormLoaded = false;
    setTeacherPointContext(item.cls, targetSess, students);
    if (statusEl) {
      statusEl.style.display = 'none';
      statusEl.textContent = '';
    }
    toast.success(`Đã nạp ${students.length} học viên lớp ${item.classCode} (Buổi ${item.currentSession})!`);
    await initTeacherPointTab();
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message || 'Lỗi tải học viên.';
    toast.error(err.message || `Không thể tải lớp ${item.classCode}.`);
  }
}

export async function preloadTeacherPointClasses(reset = false) {
  if (reset) tpHasAutoScanned = false;
  if (tpHasAutoScanned || tpIsScanning) return;
  tpHasAutoScanned = true;
  const allCached = await loadRobClassesFromCache();
  renderTpRobClassesList();
  updateSidebarReminderBadge();
  if (!allCached) {
    await handleScanRobClasses({ silent: true, forceRefresh: false });
  }
}

export async function initTeacherPointTab() {
  bindTeacherPointEvents();
  if (!tpHasAutoScanned && !tpIsScanning) {
    await preloadTeacherPointClasses();
  } else {
    await loadRobClassesFromCache();
    renderTpRobClassesList();
  }
  updateSidebarReminderBadge();

  const lockedBox = document.getElementById('tp-locked-box');
  const activeBox = document.getElementById('tp-active-box');
  const lockedReason = document.getElementById('tp-locked-reason');
  const eligibleBadge = document.getElementById('tp-eligible-badge');

  const { eligible, isSupply, classCode, sessionNumber } = checkTeacherPointEligibility(tpClass, tpSession);

  if (!eligible) {
    if (lockedBox) lockedBox.style.display = 'block';
    if (activeBox) activeBox.style.display = 'none';
    if (lockedReason) {
      if (isSupply) {
        lockedReason.innerHTML = `Lớp <strong>${escapeHtml(classCode)}</strong> là lớp dạy thay (<strong>Supply</strong>) — giáo viên chủ nhiệm (LEC) sẽ phụ trách phiếu khảo sát Teacher Point.`;
      } else {
        const currentLabel = `${classCode || 'Chưa chọn lớp'} — ${sessionNumber ? `Buổi ${sessionNumber}` : 'Chưa chọn buổi'}`;
        lockedReason.innerHTML = `Phiếu khảo sát Teacher Point chỉ áp dụng cho khối lớp <strong>Robotics (ROB)</strong> tại <strong>Buổi 4</strong> và <strong>Buổi 8</strong>. (Hiện tại: <strong>${escapeHtml(currentLabel)}</strong>).`;
      }
    }
    return;
  }

  if (lockedBox) lockedBox.style.display = 'none';
  if (activeBox) activeBox.style.display = 'block';
  if (eligibleBadge) {
    eligibleBadge.textContent = `Đủ điều kiện — ${classCode} (Buổi ${sessionNumber})`;
  }

  const lmsBadge = document.getElementById('tp-lms-status-badge');
  const scannedMatch = tpRobScannedClasses.find(x => x.classCode === classCode && x.currentSession === sessionNumber);
  const isLmsDone = Boolean((tpSession && tpSession.isCompleted) || (scannedMatch && scannedMatch.isLmsCompleted));
  if (lmsBadge) {
    lmsBadge.style.display = 'inline-block';
    lmsBadge.className = isLmsDone ? 'tag tag-green' : 'tag tag-yellow';
    lmsBadge.textContent = isLmsDone ? '✓ Đã nhận xét LMS' : '○ Chưa nhận xét LMS';
  }

  const otherSupplyBanner = document.getElementById('tp-other-supply-banner');
  const hasOtherSupply = Boolean((tpSession && tpSession.taughtByOtherSupply) || (scannedMatch && scannedMatch.taughtByOtherSupply));
  if (otherSupplyBanner) {
    if (hasOtherSupply) {
      const otherName = (tpSession && tpSession.otherSupplyTeacherName) || (scannedMatch && scannedMatch.otherSupplyTeacherName) || '';
      otherSupplyBanner.textContent = `Lưu ý: Buổi ${sessionNumber} của lớp ${classCode} có giáo viên khác dạy thay${otherName ? ` (${otherName})` : ''} trên LMS — kiểm tra trước khi gửi Teacher Point.`;
      otherSupplyBanner.style.display = 'block';
    } else {
      otherSupplyBanner.style.display = 'none';
    }
  }

  const tpHistory = await loadTpHistory();
  const hEntry = tpHistory[getTpHistoryKey(classCode, sessionNumber)] || null;
  const submittedBanner = document.getElementById('tp-submitted-banner');
  if (submittedBanner) {
    if (hEntry && hEntry.sentCount > 0) {
      const timeLabel = hEntry.submittedAt
        ? new Date(hEntry.submittedAt).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })
        : '';
      submittedBanner.textContent = `✓ Đã gửi Teacher Point Buổi ${sessionNumber} cho ${hEntry.sentCount}/${hEntry.totalCount} học viên${timeLabel ? ` (lúc ${timeLabel})` : ''}. Bạn có thể tick thêm học viên nếu cần gửi bổ sung.`;
      submittedBanner.style.display = 'block';
    } else {
      submittedBanner.style.display = 'none';
    }
  }

  if (hEntry && Array.isArray(hEntry.sentNames) && hEntry.sentNames.length > 0) {
    const sentSet = new Set(hEntry.sentNames.map(n => String(n).trim().toLowerCase()));
    tpStudents.forEach(st => {
      if (st.tpStatus === 'pending' && sentSet.has(String(st.name || '').trim().toLowerCase())) {
        st.tpStatus = 'sent';
        st.selected = false;
      }
    });
  }

  const formUrlInp = document.getElementById('input-tp-form-url');
  if (formUrlInp && !formUrlInp.value.trim()) {
    formUrlInp.value = DEFAULT_TP_FORM_URL;
  }

  if (!tpFormLoaded) {
    await loadGoogleFormMetadata(false);
  }
  renderTpStudentsTable();
}

async function loadGoogleFormMetadata(forceRefresh = false) {
  const formUrlInp = document.getElementById('input-tp-form-url');
  const campusSel = document.getElementById('select-tp-campus');
  const formUrl = formUrlInp ? formUrlInp.value.trim() : DEFAULT_TP_FORM_URL;
  const classCode = getClassCode(tpClass);

  try {
    const data = await apiRequest(`/api/teacher-point/form?url=${encodeURIComponent(formUrl)}&classCode=${encodeURIComponent(classCode)}&refresh=${forceRefresh ? '1' : '0'}`);
    if (data.success && Array.isArray(data.campuses)) {
      tpFormLoaded = true;
      if (campusSel) {
        campusSel.innerHTML = data.campuses
          .map(c => `<option value="${escapeHtml(c)}" ${c === data.suggestedCampus ? 'selected' : ''}>${escapeHtml(c)}</option>`)
          .join('');
      }
      if (!forceRefresh && campusSel?.value && data.suggestedCampus===campusSel.value) {
        const toggle=campusSel.closest('.card')?.querySelector('.fold-toggle[aria-expanded="true"]');
        if (toggle) {
          toggle.click();
          toggle.textContent=campusSel.value+' · Mở';
        }
      }
      if (forceRefresh) toast.success(`Đã tải lại cấu trúc Form (${data.fieldsCount} câu hỏi).`);
    } else {
      toast.error(data.error || 'Không thể tải cấu trúc Google Form.');
    }
  } catch (err) {
    toast.error(`Lỗi tải Google Form: ${err.message}`);
  }
}

function renderTpStudentsTable() {
  const tbody = document.getElementById('tp-students-tbody');
  const countBadge = document.getElementById('tp-selected-count-badge');
  const submitBtn = document.getElementById('btn-tp-submit-all');
  if (!tbody) return;

  const selectedCount = tpStudents.filter(s => s.selected).length;
  if (countBadge) countBadge.textContent = `${selectedCount} bạn`;
  if (submitBtn) submitBtn.innerHTML = `${ICONS.send(15)} Gửi nhanh toàn bộ (${selectedCount} bạn)`;

  if (tpStudents.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; padding: 24px; color: #64748B;">Chưa có học viên. Hãy chọn buổi học ở mục Lớp &amp; Buổi học.</td></tr>';
    return;
  }

  tbody.innerHTML = tpStudents.map((st, idx) => {
    const isAbsent = st.attendance === 'ABSENT';
    let statusHtml = '<span class="tag tag-gray">Chờ gửi</span>';
    if (st.tpStatus === 'sending') statusHtml = `<span class="tag tag-blue">${ICONS.clock(12)} Đang gửi...</span>`;
    else if (st.tpStatus === 'sent') statusHtml = `<span class="tag tag-green">${ICONS.check(12)} Đã gửi</span>`;
    else if (st.tpStatus === 'error') statusHtml = `<span class="tag tag-red" title="${escapeHtml(st.tpError || 'Lỗi gửi Form')}">${ICONS.x(12)} Lỗi</span>`;

    return `
      <tr data-tp-idx="${idx}">
        <td><input type="checkbox" class="chk-tp-student" data-idx="${idx}" ${st.selected ? 'checked' : ''}></td>
        <td style="font-weight: 600; color: #64748B;">${idx + 1}</td>
        <td style="font-weight: 700; color: #0F172A;">${escapeHtml(st.name)}</td>
        <td><span class="tag ${isAbsent ? 'tag-red' : 'tag-green'}">${isAbsent ? 'Vắng mặt' : 'Có mặt'}</span></td>
        <td>${statusHtml}</td>
      </tr>
    `;
  }).join('');

  tbody.querySelectorAll('.chk-tp-student').forEach(chk => {
    chk.onchange = () => {
      const idx = parseInt(chk.getAttribute('data-idx'), 10);
      tpStudents[idx].selected = chk.checked;
      const cnt = tpStudents.filter(s => s.selected).length;
      if (countBadge) countBadge.textContent = `${cnt} bạn`;
      if (submitBtn) submitBtn.innerHTML = `${ICONS.send(15)} Gửi nhanh toàn bộ (${cnt} bạn)`;
    };
  });
}

function updateTpProgress(visible, label = '', percent = 0) {
  const box = document.getElementById('tp-progress-box');
  const labelEl = document.getElementById('tp-progress-label');
  const pctEl = document.getElementById('tp-progress-percent');
  const fillEl = document.getElementById('tp-progress-fill');
  if (box) box.style.display = visible ? 'block' : 'none';
  if (labelEl) labelEl.textContent = label;
  if (pctEl) pctEl.textContent = `${percent}%`;
  if (fillEl) fillEl.style.width = `${percent}%`;
}

function bindTeacherPointEvents() {
  if (!tpEventsBound) {
    tpEventsBound = true;

    const btnScanRob = document.getElementById('btn-tp-scan-rob');
    if (btnScanRob) {
      btnScanRob.addEventListener('click', () => handleScanRobClasses({ silent: false, forceRefresh: true }));
    }

    const robList = document.getElementById('tp-rob-classes-list');
    if (robList) {
      robList.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-tp-select-class]');
        if (!btn) return;
        const key = btn.getAttribute('data-tp-select-key') || btn.getAttribute('data-tp-select-class');
        if (key) handleSelectRobClass(key);
      });
    }
  }

  const btnBack = document.getElementById('btn-tp-back-to-classes');
  if (btnBack) {
    btnBack.onclick = () => switchTab('tab-classes');
  }

  const btnReload = document.getElementById('btn-tp-reload-form');
  if (btnReload) {
    btnReload.onclick = () => loadGoogleFormMetadata(true);
  }

  const chkAll = document.getElementById('chk-tp-select-all');
  if (chkAll) {
    chkAll.onchange = () => {
      tpStudents.forEach(s => { s.selected = chkAll.checked; });
      renderTpStudentsTable();
    };
  }

  const btnSubmitAll = document.getElementById('btn-tp-submit-all');
  if (btnSubmitAll) {
    btnSubmitAll.onclick = async () => {
      const { eligible, classCode, sessionNumber } = checkTeacherPointEligibility(tpClass, tpSession);
      if (!eligible) {
        toast.warning('Chỉ áp dụng cho khối lớp Robotics (ROB) tại Buổi 4 và Buổi 8.');
        return;
      }

      const targets = tpStudents.map((s, i) => ({ s, i })).filter(({ s }) => s.selected);
      if (targets.length === 0) {
        toast.warning('Vui lòng chọn ít nhất 1 học viên để gửi.');
        return;
      }

      const campusSel = document.getElementById('select-tp-campus');
      const formUrlInp = document.getElementById('input-tp-form-url');
      const campus = campusSel ? campusSel.value : '';
      const formUrl = formUrlInp ? formUrlInp.value.trim() : DEFAULT_TP_FORM_URL;

      const ok = await showConfirm(
        `Xác nhận gửi phiếu Teacher Point cho ${targets.length} học viên lớp ${classCode} (Buổi ${sessionNumber})?`,
        { title: 'Gửi Teacher Point', confirmText: 'Gửi ngay' }
      );
      if (!ok) return;

      btnSubmitAll.disabled = true;
      let sentCount = 0;
      let errCount = 0;
      let firstError = '';

      for (let k = 0; k < targets.length; k++) {
        const { s } = targets[k];
        s.tpStatus = 'sending';
        s.tpError = '';
        renderTpStudentsTable();
        updateTpProgress(true, `Đang gửi ${k + 1}/${targets.length}: ${s.name}...`, Math.round((k / targets.length) * 100));

        try {
          const data = await apiRequest('/api/teacher-point/submit-single', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              formUrl,
              studentName: s.name,
              classCode,
              sessionNumber,
              campus,
              isSupply: Boolean(tpClass && tpClass.isSupply)
            })
          });
          if (data.success) {
            s.tpStatus = 'sent';
            sentCount++;
          } else {
            s.tpStatus = 'error';
            s.tpError = data.error || 'Không rõ lỗi';
            if (!firstError) firstError = s.tpError;
            errCount++;
          }
        } catch (err) {
          s.tpStatus = 'error';
          s.tpError = err.message || 'Lỗi kết nối';
          if (!firstError) firstError = s.tpError;
          errCount++;
        }

        renderTpStudentsTable();
        if (k < targets.length - 1) {
          await new Promise(r => setTimeout(r, 180));
        }
      }

      updateTpProgress(true, `Hoàn tất ${sentCount}/${targets.length} học viên!`, 100);
      btnSubmitAll.disabled = false;

      if (sentCount > 0) {
        const prevMap = await loadTpHistory();
        const hKey = getTpHistoryKey(classCode, sessionNumber);
        const prevSent = (prevMap[hKey] && Array.isArray(prevMap[hKey].sentNames)) ? prevMap[hKey].sentNames : [];
        const allSentNames = Array.from(new Set([
          ...prevSent,
          ...tpStudents.filter(s => s.tpStatus === 'sent').map(s => s.name)
        ]));
        const totalPresent = tpStudents.filter(s => s.attendance !== 'ABSENT').length || tpStudents.length;
        const nextEntry = {
          classCode,
          sessionNumber,
          sentCount: allSentNames.length,
          totalCount: totalPresent,
          sentNames: allSentNames,
          submittedAt: Date.now()
        };
        await saveTpHistoryEntry(classCode, sessionNumber, nextEntry);

        const matchItem = tpRobScannedClasses.find(x => x.classCode === classCode && x.currentSession === sessionNumber);
        if (matchItem) {
          matchItem.tpHistory = nextEntry;
          matchItem.isMissed = false;
        }
        renderTpRobClassesList();
        updateSidebarReminderBadge();

        const submittedBanner = document.getElementById('tp-submitted-banner');
        if (submittedBanner) {
          const timeLabel = new Date(nextEntry.submittedAt).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
          submittedBanner.textContent = `✓ Đã gửi Teacher Point Buổi ${sessionNumber} cho ${nextEntry.sentCount}/${nextEntry.totalCount} học viên (lúc ${timeLabel}).`;
          submittedBanner.style.display = 'block';
        }
      }

      if (errCount === 0) {
        toast.success(`Đã gửi Teacher Point thành công cho ${sentCount}/${targets.length} học viên.`);
      } else {
        toast.warning(`Đã gửi ${sentCount} thành công, ${errCount} lỗi.${firstError ? ` Lý do: ${firstError}` : ''}`, 8000);
      }
    };
  }
}
