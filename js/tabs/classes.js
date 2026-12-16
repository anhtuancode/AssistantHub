/**
 * Page 2: Lớp & Buổi học (Classes Tab Controller)
 * Quản lý danh sách lớp và buổi học dạng 2 cột theo đúng hình tham khảo số 2.
 */

import { switchTab } from '../main.js';
import { setSelectedClassAndSession, resetStudentsWorkspace } from './students.js';
import { toast } from '../services/toast.js';
import { handleSessionExpiredIfAny } from '../services/sessionGuard.js';
import { ICONS } from '../services/icons.js';
import { apiRequest, getCachedClasses, getCachedSessions } from '../services/apiBridge.js';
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

export function isSupplyClassCompleted(cls) {
  if (!cls || !cls.isSupply) return false;
  if (cls.isSupplyCompleted) return true;
  const code = String(cls.classCode || cls.code || (cls.title ? cls.title.split('—')[0].trim() : '') || '').trim();
  const sessions = Array.isArray(cls.supplySessions) ? cls.supplySessions : [];
  if (!code || sessions.length === 0) return false;
  const doneSet = getCompletedSupplyKeys();
  return sessions.every(sNum => doneSet.has(`${code}_B${sNum}`));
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
}

function bindClassesEvents() {
  if (isClassesEventsBound) return;
  isClassesEventsBound = true;

  const btnSync = document.getElementById('btn-sync-classes');
  if (btnSync) {
    btnSync.addEventListener('click', handleSyncClasses);
  }

  const btnRefreshSessions = document.getElementById('btn-refresh-sessions');
  if (btnRefreshSessions) {
    btnRefreshSessions.addEventListener('click', () => {
      if (selectedClass && !isLoadingSessions) {
        handleSelectClass(selectedClass, { forceRefresh: true });
      }
    });
  }
}

async function handleSyncClasses() {
  const btnSync = document.getElementById('btn-sync-classes');
  const container = document.getElementById('classes-list-cards');
  if (btnSync) {
    btnSync.disabled = true;
    btnSync.innerHTML = '<span class="mh-spinner"></span> Đang quét danh sách lớp...';
  }
  if (container) {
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
      loadedClasses = data.classes;
      classesCacheInfo = { fromCache: false, updatedAt: data.updatedAt || Date.now() };
      renderClassesList();
      updateClassesCacheStatusUI();
      toast.success(`Đã đồng bộ ${data.classes.length} lớp học từ MindX LMS.`);
      if (data.classes.length > 0) {
        cleanupExpiredClassSheets(data.classes).catch(() => {});
      }
    } else {
      if (await handleSessionExpiredIfAny(data)) return;
      toast.error(`Không thể quét danh sách lớp từ LMS: ${data.error || 'Vui lòng kiểm tra đăng nhập LMS ở trang Cấu hình.'}`);
    }
  } catch (err) {
    toast.error(`Lỗi kết nối máy chủ: ${err.message}`);
  } finally {
    if (btnSync) {
      btnSync.disabled = false;
      btnSync.innerHTML = `${ICONS.refresh(16)} Quét danh sách lớp từ LMS`;
    }
  }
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
    container.innerHTML = `
      <div style="text-align: center; padding: 40px 20px; color: #64748B; background: #FFFFFF; border: 1px dashed #CBD5E1; border-radius: 12px;">
        <div style="color: #94A3B8; margin-bottom: 10px; display: flex; justify-content: center;">${ICONS.folderOpen(30)}</div>
        <div style="font-weight: 600; margin-bottom: 4px; color: #0F172A;">Chưa có danh sách lớp học</div>
        <div style="font-size: 12.5px;">Bấm nút <strong>"Quét danh sách lớp từ LMS"</strong> ở trên để nạp dữ liệu.</div>
      </div>
    `;
    return;
  }

  const selectedId = getClassUniqueId(selectedClass);

  container.innerHTML = visibleEntries.map(({ cls, origIdx }) => {
    const currentId = getClassUniqueId(cls);
    const isSelected = Boolean(selectedId) && selectedId === currentId;
    const code = cls.classCode || cls.code || (cls.title ? cls.title.split('—')[0].trim() : (cls.id || `Lớp ${origIdx + 1}`));
    const stLower = String(cls.statusText || '').toLowerCase();
    const isFinished = stLower === 'finished' || stLower === 'đã kết thúc' || stLower === 'completed' || stLower === 'hoàn thành';
    const finishedBadge = isFinished
      ? ' <span class="tag tag-amber" style="font-size: 10px; padding: 1px 6px; margin-left: 6px; vertical-align: middle;">Đã kết thúc</span>'
      : '';
    const supplySessionsText = Array.isArray(cls.supplySessions) && cls.supplySessions.length > 0
      ? ` • Buổi ${cls.supplySessions.join(', ')}`
      : '';
    const supplyBadge = cls.isSupply
      ? ` <span class="tag tag-yellow" style="font-size: 10px; padding: 1px 6px; margin-left: 6px; vertical-align: middle;">Dạy thay (Supply${escapeHtml(supplySessionsText)})</span>`
      : '';

    return `
      <div class="class-card-item ${isSelected ? 'selected' : ''}" data-class-idx="${origIdx}">
        <div style="min-width: 0; flex: 1;">
          <div class="class-card-title">${escapeHtml(cls.title)}${supplyBadge}${finishedBadge}</div>
          <div class="class-card-sub">Mã: ${escapeHtml(code)} ${cls.cells && cls.cells[2] ? `| ${escapeHtml(cls.cells[2])}` : ''}</div>
        </div>
        <div>
          <button type="button" class="btn ${isSelected ? 'btn-primary' : 'btn-secondary'} btn-sm btn-select-class" data-class-idx="${origIdx}" ${isLoadingSessions ? 'disabled' : ''} style="white-space: nowrap;">
            ${isSelected ? (isLoadingSessions ? '⏳ Đang tải...' : 'Đang chọn') : 'Chọn lớp'}
          </button>
        </div>
      </div>
    `;
  }).join('');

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

  container.innerHTML = selectedSessions.map((sess, idx) => {
    const isAvailable = sess.isAvailable !== false;
    const isMySupplySession = supplySet.has(Number(sess.sessionNumber));
    const statusBadge = isAvailable
      ? '<span class="tag tag-green" style="font-size: 11px; margin-left: 6px;">Đã diễn ra</span>'
      : `<span class="tag tag-gray" style="font-size: 11px; margin-left: 6px;">${ICONS.lock(11)} Chưa diễn ra</span>`;
    const supplySessionBadge = isMySupplySession
      ? '<span class="tag tag-yellow" style="font-size: 11px; margin-left: 6px;">★ Bạn dạy thay (Supply)</span>'
      : '';
    const highlightStyle = isMySupplySession
      ? 'style="border-color: #F59E0B; background: #FFFBEB;"'
      : '';

    return `
      <div class="session-card-item ${isAvailable ? '' : 'session-disabled'}" data-session-idx="${idx}" ${highlightStyle}>
        <div>
          <div class="session-card-title">${escapeHtml(sess.title || `Buổi ${sess.sessionNumber}`)} ${statusBadge}${supplySessionBadge}</div>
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
