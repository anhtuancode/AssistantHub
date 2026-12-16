/**
 * Page 7: Teacher Point (Chỉ áp dụng lớp ROB Buổi 4 & Buổi 8)
 * Gửi Google Form siêu tốc bằng HTTP POST trực tiếp.
 */

import { switchTab } from '../main.js';
import { toast, showConfirm } from '../services/toast.js';
import { ICONS } from '../services/icons.js';
import { apiRequest, getCachedClasses, getCachedSessions } from '../services/apiBridge.js';

const DEFAULT_TP_FORM_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSfyK41x_vyFztgjU1sTgJGLiHE1yvf7mmHuUQe5gUQDLQcO_Q/viewform';

let tpClass = null;
let tpSession = null;
let tpStudents = [];
let tpFormLoaded = false;
let tpRobScannedClasses = [];
let tpIsScanning = false;
let tpHasAutoScanned = false;
let tpEventsBound = false;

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
  return {
    eligible: isRob && isTargetSession,
    classCode,
    sessionNumber
  };
}

export function setTeacherPointContext(cls, session, students = []) {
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

function updateSidebarReminderBadge() {
  const badge = document.getElementById('sidebar-tp-badge');
  if (!badge) return;
  const { eligible, sessionNumber } = checkTeacherPointEligibility(tpClass, tpSession);
  if (eligible) {
    badge.textContent = `Buổi ${sessionNumber}`;
    badge.style.display = 'inline-block';
    return;
  }
  const eligibleRobCount = tpRobScannedClasses.filter(x => x.isTargetSession).length;
  if (eligibleRobCount > 0) {
    badge.textContent = `${eligibleRobCount} lớp`;
    badge.style.display = 'inline-block';
  } else {
    badge.style.display = 'none';
  }
}

function getLatestAvailableSession(sessions = []) {
  let latestNum = 0;
  let latestObj = null;
  if (!Array.isArray(sessions)) return { currentSession: 0, targetSessionObj: null };
  const sorted = [...sessions].sort((a, b) => (Number(a.sessionNumber) || 0) - (Number(b.sessionNumber) || 0));
  for (const s of sorted) {
    const sNum = parseInt(s.sessionNumber, 10);
    if (!Number.isFinite(sNum)) continue;
    if (s.isAvailable !== false && sNum >= latestNum) {
      latestNum = sNum;
      latestObj = s;
    }
  }
  return { currentSession: latestNum, targetSessionObj: latestObj };
}

async function loadRobClassesFromCache() {
  const cached = await getCachedClasses();
  const classes = cached && Array.isArray(cached.classes) ? cached.classes : null;
  if (!classes || classes.length === 0) {
    tpRobScannedClasses = [];
    return false;
  }

  const items = [];
  let missingSessions = false;
  for (const cls of classes) {
    const classCode = getClassCode(cls);
    if (!classCode.toUpperCase().includes('ROB')) continue;
    const classId = cls.classId || cls.id || cls.link || classCode;
    const sessCache = await getCachedSessions(classId);
    const sessions = sessCache && Array.isArray(sessCache.sessions) ? sessCache.sessions : [];
    if (sessions.length === 0) {
      missingSessions = true;
      continue;
    }
    const { currentSession, targetSessionObj } = getLatestAvailableSession(sessions);
    items.push({
      cls,
      classId,
      classCode,
      currentSession,
      targetSessionObj,
      isTargetSession: currentSession === 4 || currentSession === 8
    });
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
  container.innerHTML = eligibleList.map(item => {
    const isSelected = activeCode && activeCode === item.classCode;
    return `
      <button type="button" data-tp-select-class="${escapeHtml(item.classCode)}" style="width: 100%; text-align: left; cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border: 1.5px solid ${isSelected ? '#E31E24' : '#E2E8F0'}; background: ${isSelected ? '#FEF2F2' : '#FFFFFF'}; border-radius: 10px;">
        <strong style="font-size: 12.5px; color: #0F172A;">${escapeHtml(item.classCode)}</strong>
        <span class="tag tag-red" style="font-size: 10.5px; padding: 1px 6px;">Buổi ${item.currentSession}</span>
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

    const robClasses = classes.filter(c => getClassCode(c).toUpperCase().includes('ROB'));
    const scanned = [];

    for (let i = 0; i < robClasses.length; i++) {
      const cls = robClasses[i];
      const classCode = getClassCode(cls);
      const classId = cls.classId || cls.id || cls.link || classCode;
      if (statusEl) statusEl.textContent = `Kiểm tra (${i + 1}/${robClasses.length}): ${classCode}...`;

      let sessions = [];
      const cachedSess = forceRefresh ? null : await getCachedSessions(classId);
      if (cachedSess && Array.isArray(cachedSess.sessions) && cachedSess.sessions.length > 0) {
        sessions = cachedSess.sessions;
      } else {
        try {
          const selRes = await apiRequest('/api/automation/classes/select', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ classId, classCode })
          });
          if (selRes && Array.isArray(selRes.sessions) && selRes.sessions.length > 0) {
            sessions = selRes.sessions;
          } else {
            const sessRes = await apiRequest(`/api/automation/sessions?classId=${encodeURIComponent(classId)}`);
            if (sessRes && sessRes.success && Array.isArray(sessRes.sessions)) {
              sessions = sessRes.sessions;
            }
          }
        } catch (_) {}
      }

      const { currentSession, targetSessionObj } = getLatestAvailableSession(sessions);
      scanned.push({
        cls,
        classId,
        classCode,
        currentSession,
        targetSessionObj,
        isTargetSession: currentSession === 4 || currentSession === 8
      });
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

async function handleSelectRobClass(classCode) {
  const item = tpRobScannedClasses.find(x => x.classCode === classCode);
  if (!item) return;

  const statusEl = document.getElementById('tp-rob-status');
  if (statusEl) {
    statusEl.style.display = 'block';
    statusEl.textContent = `Đang nạp ${classCode} (Buổi ${item.currentSession})...`;
  }

  try {
    await apiRequest('/api/automation/classes/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ classId: item.classId, classCode: item.classCode })
    });
    const targetSess = item.targetSessionObj || { sessionNumber: item.currentSession };
    await apiRequest('/api/automation/sessions/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionNumber: targetSess.sessionNumber || item.currentSession })
    });
    const stuRes = await apiRequest('/api/automation/students');
    const students = (stuRes && stuRes.data && Array.isArray(stuRes.data.students))
      ? stuRes.data.students
      : (stuRes && Array.isArray(stuRes.students) ? stuRes.students : []);

    tpFormLoaded = false;
    setTeacherPointContext(item.cls, targetSess, students);
    if (statusEl) {
      statusEl.style.display = 'none';
      statusEl.textContent = '';
    }
    toast.success(`Đã nạp ${students.length} học viên lớp ${classCode} (Buổi ${item.currentSession})!`);
    await initTeacherPointTab();
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message || 'Lỗi tải học viên.';
    toast.error(err.message || `Không thể tải lớp ${classCode}.`);
  }
}

export async function preloadTeacherPointClasses() {
  if (tpHasAutoScanned || tpIsScanning) return;
  tpHasAutoScanned = true;
  const allCached = await loadRobClassesFromCache();
  renderTpRobClassesList();
  updateSidebarReminderBadge();
  if (!allCached) {
    handleScanRobClasses({ silent: true, forceRefresh: false });
  }
}

export async function initTeacherPointTab() {
  bindTeacherPointEvents();
  if (!tpHasAutoScanned && !tpIsScanning) {
    await preloadTeacherPointClasses();
  } else {
    renderTpRobClassesList();
  }
  updateSidebarReminderBadge();

  const lockedBox = document.getElementById('tp-locked-box');
  const activeBox = document.getElementById('tp-active-box');
  const lockedReason = document.getElementById('tp-locked-reason');
  const eligibleBadge = document.getElementById('tp-eligible-badge');

  const { eligible, classCode, sessionNumber } = checkTeacherPointEligibility(tpClass, tpSession);

  if (!eligible) {
    if (lockedBox) lockedBox.style.display = 'block';
    if (activeBox) activeBox.style.display = 'none';
    if (lockedReason) {
      const currentLabel = `${classCode || 'Chưa chọn lớp'} — ${sessionNumber ? `Buổi ${sessionNumber}` : 'Chưa chọn buổi'}`;
      lockedReason.innerHTML = `Phiếu khảo sát Teacher Point chỉ áp dụng cho khối lớp <strong>Robotics (ROB)</strong> tại <strong>Buổi 4</strong> và <strong>Buổi 8</strong>. (Hiện tại: <strong>${escapeHtml(currentLabel)}</strong>).`;
    }
    return;
  }

  if (lockedBox) lockedBox.style.display = 'none';
  if (activeBox) activeBox.style.display = 'block';
  if (eligibleBadge) {
    eligibleBadge.textContent = `Đủ điều kiện — ${classCode} (Buổi ${sessionNumber})`;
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
        const code = btn.getAttribute('data-tp-select-class');
        if (code) handleSelectRobClass(code);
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
              campus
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
      if (errCount === 0) {
        toast.success(`Đã gửi Teacher Point thành công cho ${sentCount}/${targets.length} học viên.`);
      } else {
        toast.warning(`Đã gửi ${sentCount} thành công, ${errCount} lỗi.${firstError ? ` Lý do: ${firstError}` : ''}`, 8000);
      }
    };
  }
}
