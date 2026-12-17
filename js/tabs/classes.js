/**
 * Page 2: Lớp & Buổi học (Classes Tab Controller)
 * Quản lý danh sách lớp và buổi học dạng 2 cột theo đúng hình tham khảo số 2.
 */

import { switchTab } from '../main.js';
import { setSelectedClassAndSession, resetStudentsWorkspace } from './students.js';
import { toast } from '../services/toast.js';
import { handleSessionExpiredIfAny } from '../services/sessionGuard.js';
import { ICONS } from '../services/icons.js';
import { apiRequest, getCachedClasses, setCachedClasses, getCachedSessions } from '../services/apiBridge.js';
import { cleanupExpiredClassSheets } from '../services/googleSheetsClient.js';

let loadedClasses = [];
let selectedClass = null;
let selectedSessions = [];
let isLoadingSessions = false;
let latestClassRequestId = 0;
let classesCacheInfo = null;
let sessionsCacheInfo = null;
let lastLmsSelectedClassId = null;
let isClassesEventsBound = false;
let isClassesScanning = false;
let hasAutoSyncedClasses = false;

function formatCacheTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function updateClassesCacheStatusUI() {
  const statusEl = document.getElementById('classes-cache-status');
  if (!statusEl) return;
  if (classesCacheInfo && classesCacheInfo.fromCache && classesCacheInfo.updatedAt) {
    statusEl.textContent = `Dữ liệu bộ nhớ đệm • Cập nhật lúc ${formatCacheTime(classesCacheInfo.updatedAt)}`;
    statusEl.style.display = 'block';
  } else {
    statusEl.textContent = '';
    statusEl.style.display = 'none';
  }
}

function updateRefreshSessionsBtnUI() {
  const btn = document.getElementById('btn-refresh-sessions');
  if (!btn) return;
  btn.style.display = (selectedClass && !isLoadingSessions) ? 'inline-flex' : 'none';
}

function getClassUniqueId(cls) {
  if (!cls) return '';
  return String(cls.classId || cls.id || cls.classCode || cls.code || cls.title || '').trim();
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

const COMPLETED_SUPPLY_KEY = 'mindx_completed_supply_sessions';
const COMPLETED_COMMENT_KEY = 'mindx_completed_comment_sessions';
const CLASSES_VIEW_MODE_KEY = 'mindx_classes_view_mode';
export const SORT_MODE_WEEKLY = 'weekly';
export const SORT_MODE_URGENT = 'urgent';
export const VIEW_MODE_ALL = 'all';
export const VIEW_MODE_PRIORITY = 'priority';

function getSavedClassesViewMode() {
  try {
    if (typeof localStorage === 'undefined') return VIEW_MODE_ALL;
    const raw = localStorage.getItem(CLASSES_VIEW_MODE_KEY);
    return raw === VIEW_MODE_PRIORITY ? VIEW_MODE_PRIORITY : VIEW_MODE_ALL;
  } catch (_) {
    return VIEW_MODE_ALL;
  }
}

function saveClassesViewMode(mode) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        CLASSES_VIEW_MODE_KEY,
        mode === VIEW_MODE_PRIORITY ? VIEW_MODE_PRIORITY : VIEW_MODE_ALL
      );
    }
  } catch (_) {}
}

function hasNativeFocusGroup() {
  return typeof HTMLElement !== 'undefined' && ('focusGroup' in HTMLElement.prototype);
}

function updateViewToolbarUI(unfilledCount = null) {
  const toolbar = document.getElementById('classes-view-toolbar');
  if (!toolbar) return;
  const activeMode = getSavedClassesViewMode();
  const buttons = Array.from(toolbar.querySelectorAll('.sort-pill-btn'));
  buttons.forEach((btn, idx) => {
    const mode = btn.getAttribute('data-view-mode');
    const isPressed = mode === activeMode;
    btn.setAttribute('aria-pressed', isPressed ? 'true' : 'false');
    if (mode === VIEW_MODE_PRIORITY && unfilledCount !== null) {
      btn.innerHTML = unfilledCount > 0
        ? `Ưu tiên fill <span class="priority-pill-count">${unfilledCount}</span>`
        : 'Ưu tiên fill';
    }
    if (!hasNativeFocusGroup()) {
      btn.tabIndex = isPressed ? 0 : (activeMode ? -1 : (idx === 0 ? 0 : -1));
    }
  });
}

function getCompletedSupplyKeys() {
  try {
    if (typeof localStorage === 'undefined') return new Set();
    const raw = localStorage.getItem(COMPLETED_SUPPLY_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch (_) {
    return new Set();
  }
}

function getCompletedCommentMap() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(COMPLETED_COMMENT_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function reconcileCompletedCommentsWithSync(classes = [], syncTimeMs = Date.now()) {
  try {
    if (typeof localStorage === 'undefined') return;
    const map = getCompletedCommentMap();
    let changed = false;
    for (const cls of classes) {
      const cs = cls?.commentStatus;
      if (!cs || (cs.state !== 'pending' && cs.state !== 'overdue') || !cs.sessionNumber) continue;
      const code = String(cls.classCode || cls.code || '').trim();
      const key = `${code}_B${cs.sessionNumber}`;
      if (key in map && Number(map[key]) < syncTimeMs) {
        delete map[key];
        changed = true;
      }
    }
    if (changed) {
      localStorage.setItem(COMPLETED_COMMENT_KEY, JSON.stringify(map));
    }
  } catch (_) {}
}

function formatDurationShortVi(ms) {
  const safeMs = Math.max(0, Number(ms) || 0);
  if (safeMs < 60 * 60 * 1000) {
    return `${Math.max(1, Math.ceil(safeMs / 60000))}p`;
  }
  const hours = Math.floor(safeMs / 3600000);
  if (hours < 24) {
    const mins = Math.floor((safeMs % 3600000) / 60000);
    return (hours < 3 && mins > 0) ? `${hours}h${mins}p` : `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  return `${days} ngày`;
}

export function getEffectiveClassCommentStatus(cls, nowMs = Date.now(), completedMap = null) {
  const cs = cls && cls.commentStatus ? cls.commentStatus : null;
  if (!cs || !cs.state || cs.state === 'none') {
    return { state: 'none', sessionNumber: null, deadlineMs: null, endMs: null, needsComment: false, badgeText: '', badgeClass: '' };
  }
  const code = String(cls.classCode || cls.code || (cls.title ? cls.title.split('—')[0].trim() : '') || '').trim();
  const sNum = cs.sessionNumber;
  const doneMap = completedMap || getCompletedCommentMap();
  const localKey = (code && sNum) ? `${code}_B${sNum}` : '';

  if ((cs.state === 'pending' || cs.state === 'overdue') && localKey && Number.isFinite(Number(doneMap[localKey]))) {
    const savedTs = Number(doneMap[localKey]);
    if (!cs.endMs || savedTs >= cs.endMs) {
      return {
        ...cs,
        state: 'done',
        needsComment: false,
        badgeText: `✓ Đã fill B${sNum}`,
        badgeClass: 'tag-green'
      };
    }
  }

  if (cs.state === 'pending' || cs.state === 'overdue') {
    const deadlineMs = Number(cs.deadlineMs || (cs.endMs ? cs.endMs + 24 * 60 * 60 * 1000 : 0));
    const remainingMs = deadlineMs ? (deadlineMs - nowMs) : 0;
    const missingSuffix = cs.missingCount > 0 ? ` (${cs.missingCount} HV)` : '';
    if (remainingMs > 0) {
      return {
        ...cs,
        state: 'pending',
        needsComment: true,
        badgeText: `● Chưa fill B${sNum}${missingSuffix} • còn ${formatDurationShortVi(remainingMs)}`,
        badgeClass: 'tag-red'
      };
    }
    return {
      ...cs,
      state: 'overdue',
      needsComment: true,
      badgeText: `● Chưa fill B${sNum}${missingSuffix} • quá ${formatDurationShortVi(Math.abs(remainingMs))}`,
      badgeClass: 'tag-red'
    };
  }

  if (cs.state === 'done') {
    return {
      ...cs,
      needsComment: false,
      badgeText: `✓ Đã fill B${sNum}`,
      badgeClass: 'tag-green'
    };
  }

  if (cs.state === 'ongoing') {
    return {
      ...cs,
      needsComment: false,
      badgeText: `● Đang học B${sNum}`,
      badgeClass: 'tag-blue'
    };
  }

  if (cs.state === 'upcoming') {
    return {
      ...cs,
      needsComment: false,
      badgeText: `Sắp tới B${sNum}`,
      badgeClass: 'tag-gray'
    };
  }

  return { ...cs, needsComment: false, badgeText: '', badgeClass: '' };
}

function getSortCodeFallback(cls) {
  return String(cls?.classCode || cls?.code || cls?.title || '').trim();
}

export function compareClassesWeekly(aEntry, bEntry) {
  const a = aEntry?.cls || aEntry || {};
  const b = bEntry?.cls || bEntry || {};
  const aDay = Number.isFinite(Number(a.weekdayOrder)) ? Number(a.weekdayOrder) : 99;
  const bDay = Number.isFinite(Number(b.weekdayOrder)) ? Number(b.weekdayOrder) : 99;
  if (aDay !== bDay) return aDay - bDay;

  const aStart = Number.isFinite(Number(a.startMinutes)) ? Number(a.startMinutes) : 9999;
  const bStart = Number.isFinite(Number(b.startMinutes)) ? Number(b.startMinutes) : 9999;
  if (aStart !== bStart) return aStart - bStart;

  const aEnd = Number.isFinite(Number(a.endMinutes)) ? Number(a.endMinutes) : 9999;
  const bEnd = Number.isFinite(Number(b.endMinutes)) ? Number(b.endMinutes) : 9999;
  if (aEnd !== bEnd) return aEnd - bEnd;

  return getSortCodeFallback(a).localeCompare(getSortCodeFallback(b), 'vi');
}

function getUrgentBucket(eff) {
  if (eff.state === 'pending') return 0;
  if (eff.state === 'overdue') return 1;
  if (eff.state === 'ongoing') return 2;
  return 3;
}

export function sortClassesEntries(entries = [], mode = SORT_MODE_WEEKLY, nowMs = Date.now(), completedMap = null) {
  const doneMap = completedMap || getCompletedCommentMap();
  const enriched = entries.map((entry) => {
    const cls = entry?.cls ? entry.cls : entry;
    const origIdx = typeof entry?.origIdx === 'number' ? entry.origIdx : 0;
    const eff = entry?.effComment || getEffectiveClassCommentStatus(cls, nowMs, doneMap);
    return { cls, origIdx, effComment: eff };
  });

  if (mode !== SORT_MODE_URGENT) {
    return enriched.toSorted(compareClassesWeekly);
  }

  return enriched.toSorted((a, b) => {
    const bA = getUrgentBucket(a.effComment);
    const bB = getUrgentBucket(b.effComment);
    if (bA !== bB) return bA - bB;
    if (bA === 0 || bA === 1) {
      const dA = Number(a.effComment.deadlineMs || Number.MAX_SAFE_INTEGER);
      const dB = Number(b.effComment.deadlineMs || Number.MAX_SAFE_INTEGER);
      if (dA !== dB) return dA - dB;
    }
    return compareClassesWeekly(a, b);
  });
}

export function isSupplyClassCompleted(cls) {
  if (!cls || !cls.isSupply) return false;
  if (cls.isSupplyCompleted) return true;
  const code = String(cls.classCode || cls.code || (cls.title ? cls.title.split('—')[0].trim() : '') || '').trim();
  const sessions = Array.isArray(cls.supplySessions) ? cls.supplySessions : [];
  if (!code || sessions.length === 0) return false;
  const doneSet = getCompletedSupplyKeys();
  return sessions.every(sNum => doneSet.has(`${code}_B${sNum}`));
}

export async function preloadClassesTab() {
  if (hasAutoSyncedClasses || isClassesScanning) return;
  hasAutoSyncedClasses = true;

  if (loadedClasses.length === 0) {
    const cached = await getCachedClasses();
    if (cached && Array.isArray(cached.classes)) {
      loadedClasses = cached.classes;
      classesCacheInfo = { fromCache: true, updatedAt: cached.updatedAt };
      renderClassesList();
      updateClassesCacheStatusUI();
    }
  }

  await handleSyncClasses({ silent: true });
}

export async function initClassesTab() {
  bindClassesEvents();
  if (loadedClasses.length === 0) {
    const cached = await getCachedClasses();
    if (cached && Array.isArray(cached.classes)) {
      loadedClasses = cached.classes;
      classesCacheInfo = { fromCache: true, updatedAt: cached.updatedAt };
    }
  }
  if (selectedClass && isSupplyClassCompleted(selectedClass)) {
    selectedClass = null;
    selectedSessions = [];
  }
  renderClassesList();
  renderSessionsList();
  updateClassesCacheStatusUI();
  updateRefreshSessionsBtnUI();

  if (!hasAutoSyncedClasses && !isClassesScanning) {
    preloadClassesTab();
  }
}

function bindClassesEvents() {
  if (isClassesEventsBound) return;
  isClassesEventsBound = true;

  const btnSync = document.getElementById('btn-sync-classes');
  if (btnSync) {
    btnSync.addEventListener('click', () => handleSyncClasses({ silent: false }));
  }

  const btnRefreshSessions = document.getElementById('btn-refresh-sessions');
  if (btnRefreshSessions) {
    btnRefreshSessions.addEventListener('click', () => {
      if (selectedClass && !isLoadingSessions) {
        handleSelectClass(selectedClass, { forceRefresh: true });
      }
    });
  }

  const toolbar = document.getElementById('classes-view-toolbar');
  if (toolbar) {
    const buttons = Array.from(toolbar.querySelectorAll('.sort-pill-btn'));
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-view-mode');
        saveClassesViewMode(mode);
        updateViewToolbarUI();
        renderClassesList();
        renderSessionsList();
      });
    });

    if (!hasNativeFocusGroup() && buttons.length > 0) {
      toolbar.addEventListener('focusin', ({ target }) => {
        if (buttons.includes(target)) {
          buttons.forEach(b => { b.tabIndex = b === target ? 0 : -1; });
        }
      });
      toolbar.addEventListener('keydown', (e) => {
        const currentIdx = buttons.indexOf(document.activeElement);
        if (currentIdx === -1) return;
        let nextIdx = -1;
        if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % buttons.length;
        else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + buttons.length) % buttons.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = buttons.length - 1;
        if (nextIdx !== -1) {
          e.preventDefault();
          buttons[nextIdx].focus();
        }
      });
    }
  }
}

async function handleSyncClasses({ silent = false } = {}) {
  if (isClassesScanning) return;
  isClassesScanning = true;

  const btnSync = document.getElementById('btn-sync-classes');
  const container = document.getElementById('classes-list-cards');
  if (btnSync) {
    btnSync.disabled = true;
    btnSync.innerHTML = '<span class="mh-spinner"></span>';
  }
  if (container && loadedClasses.length === 0) {
    container.innerHTML = `
      <div class="mh-loading-bar"></div>
      ${Array.from({ length: 5 }, () => `
        <div class="mh-skeleton-card">
          <div style="flex: 1; display: flex; flex-direction: column; gap: 8px;">
            <div class="mh-skeleton mh-skeleton-line" style="width: 68%;"></div>
            <div class="mh-skeleton mh-skeleton-line" style="width: 38%; height: 10px;"></div>
          </div>
          <div class="mh-skeleton mh-skeleton-pill" style="width: 74px;"></div>
        </div>
      `).join('')}
    `;
  }

  try {
    const data = await apiRequest('/api/automation/classes?status=running&forceRefresh=1', { forceRefresh: true });

    if (data.success && Array.isArray(data.classes)) {
      const syncTs = data.updatedAt || Date.now();
      reconcileCompletedCommentsWithSync(data.classes, syncTs);
      loadedClasses = data.classes;
      classesCacheInfo = { fromCache: false, updatedAt: syncTs };
      if (selectedClass) {
        const selectedId = getClassUniqueId(selectedClass);
        const refreshed = loadedClasses.find(c => getClassUniqueId(c) === selectedId);
        if (refreshed && !isSupplyClassCompleted(refreshed)) {
          selectedClass = refreshed;
        } else {
          selectedClass = null;
          selectedSessions = [];
        }
      }
      renderClassesList();
      renderSessionsList();
      updateClassesCacheStatusUI();
      if (!silent) {
        toast.success(`Đã đồng bộ ${data.classes.length} lớp học từ MindX LMS.`);
      }
      if (data.classes.length > 0) {
        cleanupExpiredClassSheets(data.classes).catch(() => {});
      }
    } else {
      if (!silent) {
        if (await handleSessionExpiredIfAny(data)) return;
        toast.error(`Không thể quét danh sách lớp từ LMS: ${data.error || 'Vui lòng kiểm tra đăng nhập LMS ở trang Cấu hình.'}`);
      } else if (loadedClasses.length === 0) {
        renderClassesList();
      }
    }
  } catch (err) {
    if (!silent) {
      toast.error(`Lỗi kết nối máy chủ: ${err.message}`);
    } else if (loadedClasses.length === 0) {
      renderClassesList();
    }
  } finally {
    isClassesScanning = false;
    if (btnSync) {
      btnSync.disabled = false;
      btnSync.textContent = '↻';
    }
  }
}

function renderClassCardHtml(entry, selectedId, viewMode = VIEW_MODE_ALL) {
  const { cls, origIdx, effComment } = entry;
  const currentId = getClassUniqueId(cls);
  const isSelected = Boolean(selectedId) && selectedId === currentId;
  const isPriorityView = viewMode === VIEW_MODE_PRIORITY;
  const stLower = String(cls.statusText || '').toLowerCase();
  const isFinished = stLower === 'finished' || stLower === 'đã kết thúc' || stLower === 'completed' || stLower === 'hoàn thành';
  const finishedBadge = isFinished
    ? '<span class="tag tag-amber" style="font-size: 10px; padding: 1px 6px;">Đã kết thúc</span>'
    : '';
  const supplySessionsText = Array.isArray(cls.supplySessions) && cls.supplySessions.length > 0
    ? ` • Buổi ${cls.supplySessions.join(', ')}`
    : '';
  const supplyBadge = cls.isSupply
    ? `<span class="tag tag-yellow" style="font-size: 10px; padding: 1px 6px;">Dạy thay (Supply${escapeHtml(supplySessionsText)})</span>`
    : '';
  const scheduleBadge = cls.scheduleLabel
    ? `<span class="tag tag-gray" style="font-size: 10.5px; padding: 1px 7px; font-weight: 600;">${escapeHtml(cls.scheduleLabel)}</span>`
    : '';

  const isUnfilled = Boolean(effComment && effComment.needsComment);
  const isDone = Boolean(effComment && effComment.state === 'done');
  const commentBadge = (isPriorityView && effComment && effComment.badgeText)
    ? `<span class="tag ${escapeHtml(effComment.badgeClass || 'tag-gray')} ${isUnfilled ? 'class-badge-pulse' : ''}" style="font-size: 10.5px; padding: 1px 7px; font-weight: 600;">${isUnfilled ? '<span class="pulse-dot" aria-hidden="true"></span>' : ''}${escapeHtml(effComment.badgeText.replace(/^●\s*/, ''))}</span>`
    : '';
  const stateCardClass = isPriorityView
    ? (isUnfilled ? 'class-card-unfilled' : (isDone ? 'class-card-done' : ''))
    : '';
  const hasBadges = Boolean(scheduleBadge || commentBadge || supplyBadge || finishedBadge);

  return `
    <div class="class-card-item ${stateCardClass} ${isSelected ? 'selected' : ''}" data-class-idx="${origIdx}">
      <div style="min-width: 0; flex: 1;">
        <div class="class-card-title">${escapeHtml(cls.title)}</div>
        ${hasBadges ? `<div class="class-card-badges">${scheduleBadge}${commentBadge}${supplyBadge}${finishedBadge}</div>` : ''}
      </div>
      <div>
        <button type="button" class="btn ${isSelected ? 'btn-primary' : 'btn-secondary'} btn-sm btn-select-class" data-class-idx="${origIdx}" ${isLoadingSessions ? 'disabled' : ''} style="white-space: nowrap;">
          ${isSelected ? (isLoadingSessions ? '⏳ Đang tải...' : 'Đang chọn') : 'Chọn lớp'}
        </button>
      </div>
    </div>
  `;
}

function renderClassesList() {
  const container = document.getElementById('classes-list-cards');
  const countEl = document.getElementById('classes-count-badge');
  if (!container) return;

  const visibleEntries = loadedClasses
    .map((cls, origIdx) => ({ cls, origIdx }))
    .filter(({ cls }) => !isSupplyClassCompleted(cls));

  if (countEl) {
    countEl.textContent = visibleEntries.length;
  }

  if (visibleEntries.length === 0) {
    updateViewToolbarUI(0);
    container.innerHTML = isClassesScanning
      ? `
        <div class="mh-loading-bar"></div>
        <div style="text-align: center; padding: 30px 20px; color: #64748B;">Đang tự động tải danh sách lớp từ MindX LMS...</div>
      `
      : `
        <div style="text-align: center; padding: 40px 20px; color: #64748B; background: #FFFFFF; border: 1px dashed #CBD5E1; border-radius: 12px;">
          <div style="color: #94A3B8; margin-bottom: 10px; display: flex; justify-content: center;">${ICONS.folderOpen(30)}</div>
          <div style="font-weight: 600; margin-bottom: 4px; color: #0F172A;">Chưa có danh sách lớp học</div>
          <div style="font-size: 12.5px;">Bấm nút <strong>"↻"</strong> ở góc trên để tải lại dữ liệu từ MindX LMS.</div>
        </div>
      `;
    return;
  }

  const nowMs = Date.now();
  const viewMode = getSavedClassesViewMode();
  const sortMode = viewMode === VIEW_MODE_PRIORITY ? SORT_MODE_URGENT : SORT_MODE_WEEKLY;
  const sortedEntries = sortClassesEntries(visibleEntries, sortMode, nowMs);
  const unfilledCount = sortedEntries.filter(e => e.effComment && e.effComment.needsComment).length;
  updateViewToolbarUI(unfilledCount);
  const selectedId = getClassUniqueId(selectedClass);

  container.innerHTML = sortedEntries.map(e => renderClassCardHtml(e, selectedId, viewMode)).join('');

  // Gắn sự kiện Chọn lớp
  container.querySelectorAll('.btn-select-class').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.getAttribute('data-class-idx'), 10);
      handleSelectClass(loadedClasses[idx]);
    });
  });
}

async function handleSelectClass(cls, { forceRefresh = false } = {}) {
  // Chống double-click / gọi trùng khi đang loading
  if (isLoadingSessions) return;
  const reqId = ++latestClassRequestId;
  const classTarget = getClassUniqueId(cls);
  const activeClassCode = cls.classCode || cls.code || (cls.title ? cls.title.split('—')[0].trim() : '');

  selectedClass = cls;
  if (activeClassCode) {
    window.__mindxActiveClassCode = activeClassCode;
    try { localStorage.setItem('mindx_active_class_code', activeClassCode); } catch (_) {}
  }

  const sessionHeaderBadge = document.getElementById('selected-class-code-badge');
  if (sessionHeaderBadge) {
    sessionHeaderBadge.textContent = activeClassCode || cls.id;
    sessionHeaderBadge.style.display = 'inline-block';
  }

  // Kiểm tra cache buổi học trước để hiển thị ngay 0ms
  if (!forceRefresh && classTarget) {
    const cachedSess = await getCachedSessions(classTarget);
    if (reqId !== latestClassRequestId) return;
    if (cachedSess && Array.isArray(cachedSess.sessions)) {
      selectedSessions = cachedSess.sessions;
      sessionsCacheInfo = { fromCache: true, updatedAt: cachedSess.updatedAt };
      isLoadingSessions = false;
      resetStudentsWorkspace();
      renderClassesList();
      renderSessionsList();
      updateRefreshSessionsBtnUI();
      return;
    }
  }

  // 1. Reset ngay state buổi học, học viên, summary và bật trạng thái loading
  selectedSessions = [];
  sessionsCacheInfo = null;
  isLoadingSessions = true;
  resetStudentsWorkspace();
  renderClassesList();
  renderSessionsList();
  updateRefreshSessionsBtnUI();

  try {
    // 2. Điều hướng vào lớp mới trên tab LMS (SPA pushState hoặc fallback URL)
    const selectTarget = cls.classId || cls.id || cls.link || cls.classCode || cls.code;
    const selData = await apiRequest('/api/automation/classes/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ classId: selectTarget, classCode: activeClassCode })
    });

    if (reqId !== latestClassRequestId) return;

    if (!selData.success) {
      selectedSessions = [];
      isLoadingSessions = false;
      renderClassesList();
      renderSessionsList();
      updateRefreshSessionsBtnUI();
      if (await handleSessionExpiredIfAny(selData)) return;
      toast.error(`Không thể truy cập lớp "${cls.title}": ${selData.error || 'Lỗi điều hướng LMS'}`);
      return;
    }

    lastLmsSelectedClassId = classTarget;

    // 3. Lấy danh sách buổi học mới từ tab Comments trên LMS và lưu cache
    const sessData = await apiRequest(
      `/api/automation/sessions?classId=${encodeURIComponent(classTarget)}&forceRefresh=1`,
      { forceRefresh: true }
    );

    if (reqId !== latestClassRequestId) return;

    if (sessData.success && Array.isArray(sessData.sessions)) {
      selectedSessions = sessData.sessions;
      sessionsCacheInfo = { fromCache: false, updatedAt: sessData.updatedAt || Date.now() };
      const freshMeta = selData.classMeta || sessData.classMeta;
      if (freshMeta && freshMeta.commentStatus) {
        cls.commentStatus = freshMeta.commentStatus;
        if (freshMeta.scheduleLabel && !cls.scheduleLabel) {
          cls.scheduleLabel = freshMeta.scheduleLabel;
        }
        setCachedClasses(loadedClasses, classesCacheInfo?.updatedAt || Date.now()).catch(() => {});
      }
    } else {
      selectedSessions = [];
    }
  } catch (err) {
    if (reqId !== latestClassRequestId) return;
    console.warn('[Classes] Lỗi nạp buổi học từ LMS:', err);
    selectedSessions = [];
  } finally {
    if (reqId === latestClassRequestId) {
      isLoadingSessions = false;
      renderClassesList();
      renderSessionsList();
      updateRefreshSessionsBtnUI();
    }
  }
}

function generateDefaultSessions() {
  const list = [];
  for (let i = 1; i <= 14; i++) {
    list.push({
      sessionNumber: i,
      title: `Buổi ${i}`,
      subtext: `Buổi ${i} | Diễn ra theo lịch học`
    });
  }
  return list;
}

function renderSessionsList() {
  const container = document.getElementById('sessions-list-cards');
  if (!container) return;

  if (!selectedClass) {
    container.innerHTML = `
      <div style="text-align: center; padding: 50px 20px; color: #64748B; background: #FFFFFF; border: 1px dashed #CBD5E1; border-radius: 12px;">
        <div style="color: #94A3B8; margin-bottom: 10px; display: flex; justify-content: center;">${ICONS.clipboardList(30)}</div>
        <div style="font-weight: 600; margin-bottom: 4px; color: #0F172A;">Chưa chọn lớp học</div>
        <div style="font-size: 12.5px;">Vui lòng chọn lớp học ở danh sách bên trái để xem danh sách buổi học.</div>
      </div>
    `;
    return;
  }

  if (isLoadingSessions) {
    container.innerHTML = `
      <div class="mh-loading-bar"></div>
      <div style="font-size: 12px; color: #64748B; margin-bottom: 10px; display: flex; align-items: center; gap: 6px;">
        <span class="mh-spinner" style="color: #E31E24;"></span>
        <span>Đang tải danh sách buổi học từ MindX LMS...</span>
      </div>
      ${Array.from({ length: 6 }, () => `
        <div class="mh-skeleton-card">
          <div style="flex: 1; display: flex; flex-direction: column; gap: 8px;">
            <div class="mh-skeleton mh-skeleton-line" style="width: 55%;"></div>
            <div class="mh-skeleton mh-skeleton-line" style="width: 35%; height: 10px;"></div>
          </div>
          <div class="mh-skeleton mh-skeleton-pill" style="width: 58px;"></div>
        </div>
      `).join('')}
    `;
    return;
  }

  if (selectedSessions.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; padding: 30px; color: #64748B;">
        Không tìm thấy buổi học nào cho lớp này.
      </div>
    `;
    return;
  }

  const supplySet = new Set(
    selectedClass && selectedClass.isSupply && Array.isArray(selectedClass.supplySessions)
      ? selectedClass.supplySessions.map(n => Number(n))
      : []
  );
  const activeCode = String(
    selectedClass?.classCode || selectedClass?.code || (selectedClass?.title ? selectedClass.title.split('—')[0].trim() : '') || ''
  ).trim();
  const viewMode = getSavedClassesViewMode();
  const isPriorityView = viewMode === VIEW_MODE_PRIORITY;
  const doneCommentMap = getCompletedCommentMap();

  container.innerHTML = selectedSessions.map((sess, idx) => {
    const isAvailable = sess.isAvailable !== false;
    const isMySupplySession = supplySet.has(Number(sess.sessionNumber));
    const localKey = (activeCode && sess.sessionNumber) ? `${activeCode}_B${sess.sessionNumber}` : '';
    const isLocallyFilled = Boolean(localKey && Number.isFinite(Number(doneCommentMap[localKey])));
    const isSessionFilled = Boolean(sess.isCompleted || isLocallyFilled);

    const statusBadge = isAvailable
      ? `<span class="tag ${isPriorityView ? 'tag-gray' : 'tag-green'}" style="font-size: 11px; margin-left: 6px;">Đã diễn ra</span>`
      : `<span class="tag tag-gray" style="font-size: 11px; margin-left: 6px;">${ICONS.lock(11)} Chưa diễn ra</span>`;
    let fillBadge = '';
    if (isPriorityView && isAvailable) {
      if (isSessionFilled) {
        fillBadge = '<span class="tag tag-green" style="font-size: 11px; margin-left: 6px; font-weight: 600;">✓ Đã fill</span>';
      } else {
        const missingSuffix = sess.missingCount > 0 ? ` (${sess.missingCount} HV)` : '';
        fillBadge = `<span class="tag tag-red class-badge-pulse" style="font-size: 11px; margin-left: 6px; font-weight: 600;"><span class="pulse-dot" aria-hidden="true"></span>Chưa fill${escapeHtml(missingSuffix)}</span>`;
      }
    }
    const supplySessionBadge = isMySupplySession
      ? '<span class="tag tag-yellow" style="font-size: 11px; margin-left: 6px;">★ Bạn dạy thay (Supply)</span>'
      : '';
    const sessionStateClass = !isAvailable
      ? 'session-disabled'
      : (isMySupplySession
        ? 'session-card-supply'
        : (isPriorityView ? (isSessionFilled ? 'session-card-done' : 'session-card-unfilled') : ''));

    return `
      <div class="session-card-item ${sessionStateClass}" data-session-idx="${idx}">
        <div>
          <div class="session-card-title">${escapeHtml(sess.title || `Buổi ${sess.sessionNumber}`)} ${statusBadge}${fillBadge}${supplySessionBadge}</div>
          <div class="session-card-sub">${escapeHtml(sess.subtext || (isAvailable ? `Buổi ${sess.sessionNumber} | Sẵn sàng điểm danh & nhận xét` : `Buổi ${sess.sessionNumber} | Chưa diễn ra`))}</div>
        </div>
        <div>
          <button type="button" class="btn ${isMySupplySession && isAvailable ? 'btn-primary' : 'btn-secondary'} btn-sm btn-view-session" data-session-idx="${idx}" ${isAvailable ? '' : 'disabled title="Buổi học chưa diễn ra"'}>
            ${isAvailable ? 'Xem' : 'Khóa'}
          </button>
        </div>
      </div>
    `;
  }).join('');

  // Chỉ gắn sự kiện click cho các buổi đã diễn ra (isAvailable !== false)
  container.querySelectorAll('.btn-view-session:not([disabled])').forEach(btn => {
    btn.addEventListener('click', async () => {
      const idx = parseInt(btn.getAttribute('data-session-idx'), 10);
      const session = selectedSessions[idx];
      if (!session || session.isAvailable === false) return;

      const currentClassId = getClassUniqueId(selectedClass);
      if (lastLmsSelectedClassId !== currentClassId) {
        btn.disabled = true;
        btn.textContent = '⏳...';
        const selectTarget = selectedClass.classId || selectedClass.id || selectedClass.link || selectedClass.classCode || selectedClass.code;
        const activeClassCode = selectedClass.classCode || selectedClass.code || (selectedClass.title ? selectedClass.title.split('—')[0].trim() : '');
        const selData = await apiRequest('/api/automation/classes/select', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ classId: selectTarget, classCode: activeClassCode })
        });
        btn.disabled = false;
        btn.textContent = 'Xem';
        if (!selData.success) {
          if (await handleSessionExpiredIfAny(selData)) return;
          toast.error(`Không thể mở lớp "${selectedClass.title}": ${selData.error || 'Lỗi điều hướng LMS'}`);
          return;
        }
        lastLmsSelectedClassId = currentClassId;
      }

      // Chuyển dữ liệu sang Page 3
      setSelectedClassAndSession(selectedClass, session);

      // Chuyển tab sang tab-students
      switchTab('tab-students');
    });
  });
}
