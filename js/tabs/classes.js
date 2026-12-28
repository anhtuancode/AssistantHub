/**
 * Page 2: Lớp & Buổi học (Classes Tab Controller)
 * Quản lý danh sách lớp và buổi học dạng 2 cột theo đúng hình tham khảo số 2.
 */

import { switchTab } from '../main.js';
import { setSelectedClassAndSession, resetStudentsWorkspace } from './students.js';
import { toast } from '../services/toast.js';
import { handleSessionExpiredIfAny } from '../services/sessionGuard.js';
import { ICONS } from '../services/icons.js';
import { apiRequest, getCachedClasses, getCachedSessions, CACHE_TTL_MS } from '../services/apiBridge.js';
import { visibleClasses, isClassExpired, isOwnLec, getClassDisplayRole, getManualClassRole, setManualClassRole } from '../services/classVisibility.js';

let loadedClasses = [];
let selectedClass = null;
let selectedSessions = [];
let isLoadingSessions = false;
let latestClassRequestId = 0;
let classesCacheInfo = null;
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
  const roleBtn = document.getElementById('btn-class-role');
  if (roleBtn) roleBtn.hidden = !(selectedClass?.teacherKey && !isLoadingSessions);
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

const CLASSES_VIEW_MODE_KEY = 'mindx_classes_view_mode';
export const SORT_MODE_WEEKLY = 'weekly';
export const SORT_MODE_URGENT = 'urgent';
export const VIEW_MODE_ALL = 'all';
export const VIEW_MODE_PRIORITY = 'priority';

function cleanupExpiredWorkspaceIfNeeded(classes = [], nowMs = Date.now()) {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem('mindx_last_active_workspace');
    if (!raw) return;
    const parsed = JSON.parse(raw);
    const savedCls = parsed && parsed.cls;
    if (!savedCls) return;
    const savedId = getClassUniqueId(savedCls);
    const matched = Array.isArray(classes) ? classes.find(c => getClassUniqueId(c) === savedId) : null;
    const expired = isClassExpired(matched || savedCls, nowMs);
    if (expired) {
      localStorage.removeItem('mindx_last_active_workspace');
    }
  } catch (_) {}
}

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
  const role = getClassDisplayRole(cls);
  const cs = cls && cls.commentStatus && (!cls.teacherScoped || role.role !== 'UNKNOWN') &&
    (role.role !== 'SUPPLY' || role.sessions.includes(Number(cls.commentStatus.sessionNumber))) ? cls.commentStatus : null;
  if (!cs || !cs.state || cs.state === 'none') {
    return { state: 'none', sessionNumber: null, deadlineMs: null, endMs: null, needsComment: false, badgeText: '', badgeClass: '' };
  }
  const sNum = cs.sessionNumber;
  if (cs.state === 'pending' || cs.state === 'overdue') {
    const deadlineMs = Number(cs.deadlineMs || (cs.endMs ? cs.endMs + 24 * 60 * 60 * 1000 : 0));
    const endMs = cs.endMs || (deadlineMs ? deadlineMs - 86400000 : null);
    if (!endMs || endMs > nowMs || endMs < nowMs - 7 * 86400000 || !(cs.missingCount > 0)) return { ...cs, state: 'none', needsComment: false, badgeText: '', badgeClass: '' };
    const remainingMs = deadlineMs ? (deadlineMs - nowMs) : 0;
    const missingSuffix = `${cs.missingCount} thiếu NX`;
    if (remainingMs > 0) {
      return {
        ...cs,
        state: 'pending',
        needsComment: true,
        badgeText: `● Cần kiểm tra B${sNum}${missingSuffix ? " · " + missingSuffix : ""} • còn ${formatDurationShortVi(remainingMs)}`,
        badgeClass: 'tag-red'
      };
    }
    return {
      ...cs,
      state: 'overdue',
      needsComment: true,
      badgeText: `● Cần kiểm tra B${sNum}${missingSuffix ? " · " + missingSuffix : ""} • quá ${formatDurationShortVi(Math.abs(remainingMs))}`,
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
  if (eff.state === 'unverified') return 2;
  if (eff.state === 'ongoing') return 3;
  return 3;
}

export function sortClassesEntries(entries = [], mode = SORT_MODE_WEEKLY, nowMs = Date.now(), completedMap = null) {
  const enriched = entries.map((entry) => {
    const cls = entry?.cls ? entry.cls : entry;
    const origIdx = typeof entry?.origIdx === 'number' ? entry.origIdx : 0;
    const eff = entry?.effComment || getEffectiveClassCommentStatus(cls, nowMs);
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

let syncGeneration = 0;
export async function reloadClassesAfterLogin() {
  syncGeneration++;
  isClassesScanning = false;
  classesCacheInfo = null;

  loadedClasses = [];
  selectedClass = null;
  selectedSessions = [];
  latestClassRequestId++;
  isLoadingSessions = false;
  resetStudentsWorkspace();
  localStorage.removeItem('mindx_last_active_workspace');
  renderClassesList();
  renderSessionsList();
  await handleSyncClasses({ silent: true });
}

export async function preloadClassesTab() {
  if (hasAutoSyncedClasses || isClassesScanning) return;
  hasAutoSyncedClasses = true;

  if (loadedClasses.length === 0) {
    const cached = await getCachedClasses(Infinity);
    if (cached && Array.isArray(cached.classes)) {
      loadedClasses = cached.classes;
      classesCacheInfo = { fromCache: true, updatedAt: cached.updatedAt };
      renderClassesList();
      updateClassesCacheStatusUI();
    }
  }

  if (classesCacheInfo?.updatedAt && Date.now() - classesCacheInfo.updatedAt < 300000) {
    refreshClassVisibility();
    renderClassesList();
    return;
  }
  await handleSyncClasses({ silent: true });
}

export async function initClassesTab() {
  bindClassesEvents();
  const cached = await getCachedClasses(Infinity);
  if (cached && Array.isArray(cached.classes) && (!classesCacheInfo || cached.updatedAt >= classesCacheInfo.updatedAt)) {
    loadedClasses = cached.classes;
    classesCacheInfo = { fromCache: true, updatedAt: cached.updatedAt };
  }
  refreshClassVisibility();
  if (loadedClasses.length) cleanupExpiredWorkspaceIfNeeded(loadedClasses);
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
  const search = document.getElementById('class-search');
  if (search) {
    let searchTimer = null;
    search.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(renderClassesList, 150);
    });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && search.value) {
        e.preventDefault();
        clearTimeout(searchTimer);
        search.value = '';
        renderClassesList();
      }
    });
  }
  const btnSync = document.getElementById('btn-sync-classes');
  if (btnSync) {
    btnSync.addEventListener('click', () => handleSyncClasses({ silent: false }));
  }

  document.getElementById('btn-class-role')?.addEventListener('click', openClassRoleEditor);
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

export async function handleSyncClasses({ silent = false } = {}) {
  if (isClassesScanning) return;
  isClassesScanning = true;
  const generation = syncGeneration;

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
    const data = await apiRequest('/api/automation/classes?status=running', { forceRefresh: true });

    if (generation !== syncGeneration) return;
    if (data.success && Array.isArray(data.classes)) {
      const syncTs = data.updatedAt || Date.now();
      loadedClasses = visibleClasses(data.classes);
      cleanupExpiredWorkspaceIfNeeded(loadedClasses, syncTs);
      classesCacheInfo = { fromCache: Boolean(data.fromCache), updatedAt: syncTs };
      if (selectedClass) {
        const selectedId = getClassUniqueId(selectedClass);
        const refreshed = loadedClasses.find(c => getClassUniqueId(c) === selectedId);
        if (refreshed) {
          selectedClass = refreshed;
        } else {
          selectedClass = null;
          selectedSessions = [];

        }
      }
      renderClassesList();
      renderSessionsList();
      updateClassesCacheStatusUI();
      updateRefreshSessionsBtnUI();

      if (!silent) {
        if (data.fromCache) toast.warning('LMS chưa đồng bộ được, đang giữ dữ liệu đã lưu.');
        else toast.success(`Đã đồng bộ ${data.classes.length} lớp học từ MindX LMS.`);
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
    if (generation !== syncGeneration) return;
    isClassesScanning = false;
    if (btnSync) {
      btnSync.disabled = false;
      btnSync.textContent = '↻';
    }
  }
}

function openClassRoleEditor() {
  const cls = selectedClass;
  if (!cls?.teacherKey) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'class-role-dialog';
  dialog.innerHTML = '<form method="dialog"><button class="btn btn-secondary btn-xs" value="cancel">Đóng</button></form><h3>Vai trò giảng dạy</h3><p></p><label>Vai trò<select class="form-control"><option value="AUTO">Tự động theo LMS</option><option value="LEC">LEC</option><option value="SUPPLY">Supply</option></select></label><label class="class-role-sessions">Buổi dạy thay (phân cách bằng dấu phẩy)<input class="form-control" placeholder="Ví dụ: 3, 8, 11"></label><p class="class-role-error" role="alert"></p><button type="button" class="btn btn-primary" data-save-role>Lưu xác nhận</button>';
  document.body.append(dialog);
  const display = getClassDisplayRole(cls);
  const manual = getManualClassRole(cls);
  dialog.querySelector('p').textContent = (cls.classCode || cls.code || '') + ' · Hiện tại: ' + (display.role === 'UNKNOWN' ? 'Chưa xác minh' : display.role);
  const select = dialog.querySelector('select');
  const field = dialog.querySelector('input');
  const fieldLabel = dialog.querySelector('.class-role-sessions');
  select.value = manual?.role || 'AUTO';
  field.value = (manual?.sessions || display.sessions).join(', ');
  const update = () => { fieldLabel.hidden = select.value !== 'SUPPLY'; };
  select.onchange = update;
  update();
  dialog.querySelector('[data-save-role]').onclick = () => {
    const sessions = field.value.split(',').map(n => n.trim()).filter(Boolean).map(Number);
    const count = Number(cls.numberOfSessions) || Infinity;
    if (select.value === 'SUPPLY' && (!sessions.length || sessions.some(n => !Number.isInteger(n) || n < 1 || n > count))) {
      dialog.querySelector('[role=alert]').textContent = 'Nhập ít nhất một số buổi hợp lệ.';
      return;
    }
    if (!setManualClassRole(cls, select.value, sessions)) {
      dialog.querySelector('[role=alert]').textContent = 'Không lưu được vai trò trên thiết bị.';
      return;
    }
    dialog.close();
    renderClassesList();
    renderSessionsList();
    window.dispatchEvent(new Event('mindx-class-role-changed'));
  };
  dialog.addEventListener('click', event => { if (event.target === dialog) {
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  } });
  const close = () => dialog.close();
  window.addEventListener('mindx-account-changed', close);
  dialog.onclose = () => { window.removeEventListener('mindx-account-changed', close); dialog.remove(); };
  dialog.showModal();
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
  const hasBadges = Boolean(scheduleBadge || commentBadge || finishedBadge);

  return `
    <button type="button" aria-pressed="${isSelected}" ${isLoadingSessions ? 'disabled' : ''} class="btn-class class-card-item ${stateCardClass} ${isSelected ? 'selected' : ''} btn-select-class" data-class-idx="${origIdx}">
      <div style="min-width: 0; flex: 1;">
        <div class="class-card-title">${escapeHtml(cls.title)}</div>
        ${hasBadges ? `<div class="class-card-badges">${scheduleBadge}${commentBadge}${finishedBadge}</div>` : ''}
      </div>
      <span aria-hidden="true">${isSelected ? "✓" : "›"}</span>
    </button>
  `;
}

let expiryTimer;
function refreshClassVisibility() {
  loadedClasses = visibleClasses(loadedClasses);
  if (selectedClass) {
    const id = getClassUniqueId(selectedClass);
    selectedClass = loadedClasses.find(c => getClassUniqueId(c) === id) || null;
    if (!selectedClass) {
      window.__mindxActiveClassCode = '';
      selectedSessions = [];

    }
  }
}

function renderClassesList() {
  clearTimeout(expiryTimer);
  const next = Math.min(...loadedClasses.map(c => isClassExpired(c, Infinity) ? c.classExpiryMs : Infinity));
  if (Number.isFinite(next)) {
    expiryTimer = setTimeout(() => {
      refreshClassVisibility();
      cleanupExpiredWorkspaceIfNeeded(loadedClasses);
      window.dispatchEvent?.(new Event('mindx-class-expiry'));
      renderClassesList();
      renderSessionsList();

      updateRefreshSessionsBtnUI();
      handleSyncClasses({ silent: true });
    }, Math.min(2147483647, Math.max(1, next - Date.now())));
    expiryTimer.unref?.();
  }
  const container = document.getElementById('classes-list-cards');
  const countEl = document.getElementById('classes-count-badge');
  if (!container) return;

  const nowMs = Date.now();
  const visibleEntries = loadedClasses
    .map((cls, origIdx) => ({ cls, origIdx }))
    .filter(({ cls }) => !isClassExpired(cls, nowMs));

  if (countEl) {
    countEl.textContent = String(visibleEntries.length);
  }

  if (visibleEntries.length === 0) {
    updateViewToolbarUI(0);
    if (isClassesScanning) {
      container.innerHTML = `
        <div class="mh-loading-bar"></div>
        <div style="text-align: center; padding: 30px 20px; color: #64748B;">Đang tự động tải danh sách lớp từ MindX LMS...</div>
      `;
    } else {
      container.innerHTML = `
        <div style="text-align: center; padding: 40px 20px; color: #64748B; background: #FFFFFF; border: 1px dashed #CBD5E1; border-radius: 12px;">
          <div style="color: #94A3B8; margin-bottom: 10px; display: flex; justify-content: center;">${ICONS.folderOpen(30)}</div>
          <div style="font-weight: 600; margin-bottom: 4px; color: #0F172A;">Chưa có danh sách lớp học</div>
          <div style="font-size: 12.5px;">Bấm nút <strong>"↻"</strong> ở góc trên để tải lại dữ liệu từ MindX LMS.</div>
        </div>
      `;
    }
    return;
  }

  const viewMode = getSavedClassesViewMode();
  const sortMode = viewMode === VIEW_MODE_PRIORITY ? SORT_MODE_URGENT : SORT_MODE_WEEKLY;
  const sortedEntries = sortClassesEntries(visibleEntries, sortMode, nowMs);
  const unfilledCount = sortedEntries.filter(e => e.effComment && e.effComment.needsComment).length;
  updateViewToolbarUI(unfilledCount);
  const selectedId = getClassUniqueId(selectedClass);

  const term = document.getElementById('class-search')?.value?.trim().toLowerCase() || '';
  container.innerHTML = sortedEntries.filter(e => !term || String(e.cls.title).toLowerCase().includes(term))
    .map(e => renderClassCardHtml(e, selectedId, viewMode)).join('') || '<p class="dash-empty">Không tìm thấy lớp phù hợp.</p>';

  // Gắn sự kiện Chọn lớp
  container.querySelectorAll('.btn-select-class').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.getAttribute('data-class-idx'), 10);
      handleSelectClass(loadedClasses[idx]);
    });
  });
}

function buildClassRoleMeta(cls) {
  if (!cls) return null;
  return {
    isSupply: Boolean(cls.isSupply),
    supplySessions: Array.isArray(cls.supplySessions) ? cls.supplySessions : []
  };
}

export async function openScheduledClass(classId, number) {
  const search = document.getElementById('class-search');
  if (search) search.value = '';
  const cls = visibleClasses(loadedClasses).find(c => getClassUniqueId(c) === classId);
  if (!cls || isLoadingSessions) return toast.warning('Lớp chưa sẵn sàng hoặc đã hết hạn.');
  await handleSelectClass(cls);
  if (selectedClass === cls && number && document.getElementById('tab-classes').classList.contains('active')) {
    const idx = selectedSessions.findIndex(s => Number(s.sessionNumber) === Number(number));
    document.querySelector('.btn-view-session[data-session-idx="'+idx+'"]:not([disabled])')?.click();
  }
}

async function handleSelectClass(cls, { forceRefresh = false } = {}) {
  // Chống double-click / gọi trùng khi đang loading
  if (isLoadingSessions) return;
  const reqId = ++latestClassRequestId;
  const classTarget = getClassUniqueId(cls);
  const activeClassCode = cls.classCode || cls.code || (cls.title ? cls.title.split('—')[0].trim() : '');

  selectedClass = cls;

  window.__mindxActiveIsSupply = Boolean(cls.isSupply);
  if (activeClassCode) {
    window.__mindxActiveClassCode = activeClassCode;
    try { localStorage.setItem('mindx_active_class_code', activeClassCode); } catch (_) {}
  }

  const sessionHeaderBadge = document.getElementById('selected-class-code-badge');
  if (sessionHeaderBadge) {
    sessionHeaderBadge.textContent = activeClassCode || cls.id;
    sessionHeaderBadge.style.display = 'inline-block';
  }

  const cached = classTarget ? await getCachedSessions(classTarget, Infinity) : null;
  if (reqId !== latestClassRequestId) return;
  const lastKnownSessions = cached?.sessions || [];
  if (!forceRefresh && cached && Date.now() - cached.updatedAt < CACHE_TTL_MS) {
    selectedSessions = cached.sessions;
    isLoadingSessions = false;
    resetStudentsWorkspace();
    renderClassesList();
    renderSessionsList();
    updateRefreshSessionsBtnUI();
    return;
  }

  // 1. Reset ngay state buổi học, học viên, summary và bật trạng thái loading
  selectedSessions = [];
  isLoadingSessions = true;
  resetStudentsWorkspace();
  renderClassesList();
  renderSessionsList();
  updateRefreshSessionsBtnUI();


  try {
    // 2. Đọc lớp trực tiếp qua GraphQL và thiết lập ngữ cảnh buổi học.
    const selectTarget = cls.classId || cls.id || cls.link || cls.classCode || cls.code;
    const selData = await apiRequest('/api/automation/classes/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ classId: selectTarget, classCode: activeClassCode, roleMeta: buildClassRoleMeta(cls) })
    });

    if (reqId !== latestClassRequestId) return;

    if (!selData.success) {
      selectedSessions = lastKnownSessions;
      isLoadingSessions = false;
      renderClassesList();
      renderSessionsList();
      updateRefreshSessionsBtnUI();

      if (await handleSessionExpiredIfAny(selData)) return;
      toast.error(`Không thể truy cập lớp "${cls.title}": ${selData.error || 'LMS chưa phản hồi'}`);
      return;
    }


    // 3. Sử dụng ngay danh sách buổi trong phản hồi chọn lớp.
    const sessData = Array.isArray(selData.sessions) ? selData : await apiRequest(
      `/api/automation/sessions?classId=${encodeURIComponent(classTarget)}&forceRefresh=1`,
      { forceRefresh: true }
    );

    if (reqId !== latestClassRequestId) return;

    if (sessData.success && Array.isArray(sessData.sessions)) {
      selectedSessions = sessData.sessions;
      const freshMeta = selData.classMeta || sessData.classMeta;
      if (freshMeta) {
        if (freshMeta.commentStatus && Boolean(freshMeta.isSupply) === Boolean(cls.isSupply)) {
          cls.commentStatus = freshMeta.commentStatus;
        }
        if (freshMeta.scheduleLabel && !cls.scheduleLabel) {
          cls.scheduleLabel = freshMeta.scheduleLabel;
        }
        if (!cls.isSupply && Array.isArray(freshMeta.otherSupplySessions)) {
          cls.otherSupplySessions = freshMeta.otherSupplySessions;
          cls.otherSupplyBySession = freshMeta.otherSupplyBySession || {};
        }
      }
    } else {
      selectedSessions = [];
    }
  } catch (err) {
    if (reqId !== latestClassRequestId) return;
    console.warn('[Classes] Lỗi nạp buổi học từ LMS:', err);
    selectedSessions = lastKnownSessions;
  } finally {
    if (reqId === latestClassRequestId) {
      isLoadingSessions = false;
      renderClassesList();
      renderSessionsList();
      updateRefreshSessionsBtnUI();

    }
  }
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

  const displayRole = getClassDisplayRole(selectedClass);
  const isSupplyRole = displayRole.role === 'SUPPLY';
  const rawSupplyList = displayRole.sessions;
  const supplySet = new Set(rawSupplyList.map(n => Number(n)));
  const otherSupplySet = new Set(
    !isSupplyRole && selectedClass && Array.isArray(selectedClass.otherSupplySessions)
      ? selectedClass.otherSupplySessions.map(n => Number(n))
      : []
  );
  const otherSupplyBySession = (!isSupplyRole && selectedClass && selectedClass.otherSupplyBySession) || {};

  const allSessionEntries = selectedSessions.map((sess, origIdx) => ({ sess, origIdx }));
  const activeCode = String(
    selectedClass?.classCode || selectedClass?.code || (selectedClass?.title ? selectedClass.title.split('—')[0].trim() : '') || ''
  ).trim();
  const viewMode = getSavedClassesViewMode();
  const isPriorityView = viewMode === VIEW_MODE_PRIORITY;


  container.innerHTML = allSessionEntries.map(({ sess, origIdx }) => {
    const sNum = Number(sess.sessionNumber);
    const isAvailable = sess.isAvailable !== false;
    const isMySupplySession = isSupplyRole && supplySet.has(sNum);
    const isOtherSupplySession = !isSupplyRole && (Boolean(sess.taughtByOtherSupply) || otherSupplySet.has(sNum));
    const otherTeacher = sess.otherSupplyTeacherName || otherSupplyBySession[sNum] || '';

    const isSessionFilled = sess.isCompleted === true;
    const ended = Number.isFinite(sess.endMs) && sess.endMs <= Date.now();
    const recent = ended && sess.endMs >= Date.now() - 7 * 86400000;
    const needsFill = recent && sess.missingCount > 0;

    const statusBadge = ended || (isAvailable && !Number.isFinite(sess.endMs))
      ? `<span class="tag ${isPriorityView ? 'tag-gray' : 'tag-green'}" style="font-size: 11px; margin-left: 6px;">Đã diễn ra</span>`
      : `<span class="tag tag-gray" style="font-size: 11px; margin-left: 6px;">${isAvailable ? "Đang học" : ICONS.lock(11) + " Chưa diễn ra"}</span>`;
    let fillBadge = '';
    if (isAvailable && !isOtherSupplySession && (!isSupplyRole || isMySupplySession) && (isSessionFilled || needsFill)) {
      if (isSessionFilled) {
        fillBadge = '<span class="tag tag-green" style="font-size: 11px; margin-left: 6px; font-weight: 600;">✓ Đã fill</span>';
      } else {
        const missingSuffix = `${sess.missingCount} thiếu NX`;
        fillBadge = `<span class="tag tag-red class-badge-pulse" style="font-size: 11px; margin-left: 6px; font-weight: 600;"><span class="pulse-dot" aria-hidden="true"></span>Cần kiểm tra${missingSuffix ? " · " + escapeHtml(missingSuffix) : ""}</span>`;
      }
    }
    const roleSessionBadge = isMySupplySession
      ? '<span class="tag tag-yellow" style="font-size: 11px; margin-left: 6px;">★ Bạn dạy thay (Supply)</span>'
      : (isOtherSupplySession
        ? `<span class="tag tag-gray" style="font-size: 11px; margin-left: 6px;">GV khác dạy thay${otherTeacher ? ` (${escapeHtml(otherTeacher)})` : ''}</span>`
        : '');

    const sessionStateClass = !isAvailable
      ? (isMySupplySession ? 'session-card-supply session-disabled' : 'session-disabled')
      : (isMySupplySession
        ? 'session-card-supply'
        : (isPriorityView ? (isSessionFilled ? 'session-card-done' : needsFill ? 'session-card-unfilled' : '') : ''));

    const btnLabel = isAvailable ? 'Xem' : 'Khóa';

    return `
      <div class="session-card-item ${sessionStateClass}" data-session-idx="${origIdx}">
        <div>
          <div class="session-card-title">${escapeHtml(sess.title || `Buổi ${sess.sessionNumber}`)} ${statusBadge}${fillBadge}${roleSessionBadge}</div>
          <div class="session-card-sub">${escapeHtml(sess.subtext || (isAvailable ? `Buổi ${sess.sessionNumber} | Sẵn sàng nhận xét` : `Buổi ${sess.sessionNumber} | Chưa diễn ra`))}</div>
        </div>
        <div>
          <button type="button" class="btn ${isMySupplySession && isAvailable ? 'btn-primary' : 'btn-secondary'} btn-sm btn-view-session" data-session-idx="${origIdx}" ${!isAvailable ? 'disabled title="Buổi học chưa diễn ra"' : ''}>
            ${btnLabel}
          </button>
        </div>
      </div>
    `;
  }).join('');

  const due = selectedClass && getEffectiveClassCommentStatus(selectedClass);
  if (due?.needsComment && container.querySelector) {
    const index = selectedSessions.findIndex(s=>Number(s.sessionNumber)===Number(due.sessionNumber));
    container.querySelector('.btn-view-session[data-session-idx="'+index+'"]')?.scrollIntoView?.({block:'nearest'});
  }
  // Chỉ gắn sự kiện click cho các buổi đã diễn ra (isAvailable !== false)
  container.querySelectorAll('.btn-view-session:not([disabled])').forEach(btn => {
    btn.addEventListener('click', async () => {
      const idx = parseInt(btn.getAttribute('data-session-idx'), 10);
      const session = selectedSessions[idx];
      if (!session || session.isAvailable === false) return;

      // Chuyển dữ liệu sang Page 3
      setSelectedClassAndSession(selectedClass, session);

      // Chuyển tab sang tab-students
      switchTab('tab-students');
    });
  });
}
