import { initWeeklyReport } from './tabs/weeklyReport.js';
import { apiRequest, getCachedClasses } from './services/apiBridge.js';
/**
 * MindX Assistant — Teacher Automation v1.5.6
 * Main Application Orchestrator (ES Module)
 */

import { initConfigTab, connectLmsInteractive, renderLmsAccountCard, getLmsConfig } from './tabs/config.js';
import { saveLmsConfig } from './services/storageService.js';
import { initClassesTab, openScheduledClass, reloadClassesAfterLogin, handleSyncClasses } from './tabs/classes.js';
import { activeReportContext, flushDraft, initStudentsTab, cleanupExpiredSessionDrafts } from './tabs/students.js';
import { initReviewTab, setReviewData } from './tabs/review.js';

import { initLayout } from './layout.js';
import { initTeacherPointTab, handleSelectRobClass, getTpHistoryKey, expireTeacherPoints } from './tabs/teacherPoint.js';
import { initFinalProjectTab, handleSelectFilteredClass, expireFinalProjects } from './tabs/finalProject.js';


import { initDashboard } from './tabs/dashboard.js';

let activeTab = 'tab-dashboard';

const TAB_METADATA = {
  'tab-dashboard': { title: 'Tổng quan', subtitle: 'Lịch dạy, tiến độ nhận xét và công việc cần xử lý.' },
  'tab-config': {
    title: 'Cấu hình & Bảo mật',
    subtitle: 'Quản lý tài khoản MindX LMS, nhà cung cấp AI và tiêu chí nhận xét.'
  },
  'tab-classes': {
    title: 'Lớp & Buổi học',
    subtitle: 'Quản lý danh sách lớp học và lựa chọn buổi học cần nhận xét.'
  },
  'tab-students': {
    title: 'Học viên & Ghi chú',
    subtitle: 'Soạn tóm tắt buổi học và cá nhân hóa nhận xét từng học sinh trước khi lưu.'
  },
  'tab-review': {
    title: 'Duyệt & Lưu nhận xét LMS',
    subtitle: 'Rà soát nội dung lần cuối và lưu nhận xét trực tiếp lên MindX LMS.'
  },
  'tab-curriculum': {
    title: 'Kho Giáo trình MindX',
    subtitle: 'Tra cứu 28 khóa học Robotics & Coding, xem chi tiết buổi học và tài liệu StudentBook.'
  },
  'tab-zalo': {
    title: 'Báo bài Zalo Phụ huynh',
    subtitle: 'Soạn mẫu tin nhắn báo bài gửi phụ huynh kèm bài tập về nhà khối Coding.'
  },
  'tab-teacher-point': {
    title: 'Teacher Point (Khảo sát Robotics)',
    subtitle: 'Gửi nhanh phiếu khảo sát Teacher Point cho khối Robotics (ROB) tại Buổi 4 và Buổi 8.'
  },
  'tab-final-project': {
    title: 'Tiến độ sản phẩm cuối khóa',
    subtitle: 'Tự động lọc các lớp C4K từ Buổi 10 trở đi, tạo Google Sheet lớp và chấm lọc tiến độ học viên.'
  }
};

export function switchTab(tabId, params = null) {
  if (!TAB_METADATA[tabId]) return;
  if (activeTab === 'tab-students' || activeTab === 'tab-review') flushDraft();
  activeTab = tabId;

  // Cập nhật trạng thái sidebar buttons
  document.querySelectorAll('.nav-btn').forEach(btn => {
    const selected = btn.getAttribute('data-tab') === tabId;
    btn.classList.toggle('active', selected);
    if (selected) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  // Cập nhật hiển thị tab-pane
  document.querySelectorAll('.tab-pane').forEach(pane => {
    pane.classList.toggle('active', pane.id === tabId);
  });

  // Cập nhật tiêu đề Topbar (ẩn topbar chung khi ở tab Học viên vì có compact header riêng)
  const topbarEl = document.querySelector('.topbar');
  const titleEl = document.getElementById('page-title');
  const subEl = document.getElementById('page-subtitle');
  const currSwitcher = document.getElementById('topbar-curriculum-switcher');
  const isCurrTab = tabId === 'tab-curriculum';
  const isStudentsTab = tabId === 'tab-students';

  if (topbarEl) {
    topbarEl.style.display = isStudentsTab ? 'none' : 'flex';
  }
  if (titleEl) titleEl.textContent = TAB_METADATA[tabId].title;
  if (typeof document !== 'undefined') {
    document.title = `${TAB_METADATA[tabId].title} — Tuấn Mèo Hub`;
  }
  if (subEl) {
    subEl.textContent = TAB_METADATA[tabId].subtitle;
    subEl.style.display = isCurrTab ? 'none' : 'block';
  }
  if (currSwitcher) {
    currSwitcher.style.display = isCurrTab ? 'inline-flex' : 'none';
  }

  // Khởi chạy controller của tab tương ứng
  if (tabId === 'tab-dashboard') {
    initDashboard(switchTab);
  } else if (tabId === 'tab-classes') {
    initClassesTab().then(() => { if (params?.classId && activeTab === tabId) openScheduledClass(params.classId,params.number); });
  } else if (tabId === 'tab-students') {
    initStudentsTab();
  } else if (tabId === 'tab-review') {
    initReviewTab();
  } else if (tabId === 'tab-curriculum') {
    import('./tabs/curriculum.js').then(m=>{ if(activeTab===tabId) m.initCurriculumTab(params?.courseCode); });
  } else if (tabId === 'tab-zalo') {
    params ||= activeReportContext();
    import('./tabs/zalo.js').then(m=>{ if(activeTab===tabId) m.initZaloTab(params?.courseCode ?? null,params?.sessionNumber ?? null,params?.classCode ?? null); });
  } else if (tabId === 'tab-teacher-point') {
    initTeacherPointTab().then(()=>{
      if (params?.code && activeTab===tabId) handleSelectRobClass(getTpHistoryKey(params.code,params.number));
    });
  } else if (tabId === 'tab-final-project') {
    initFinalProjectTab().then(()=>{
      if (params?.code && activeTab===tabId) handleSelectFilteredClass(params.code);
    });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  cleanupExpiredSessionDrafts();
  initWeeklyReport();
  window.addEventListener('mindx-class-expiry', () => {
    expireTeacherPoints();
    expireFinalProjects();
  });
  window.addEventListener('mindx-account-changed', () => {
    // Reset tab-local selections, roster and pending requests after external LMS account switches.
    localStorage.removeItem('mindx_last_active_workspace');
    window.location.reload();
  });
  window.addEventListener('mindx-lms-reconnected', async () => {
    if (!await getCachedClasses(300000)) await handleSyncClasses({ silent: true });
  });
  window.addEventListener('mindx-login-success', async () => {
    setReviewData(null, null, '', []);
    await reloadClassesAfterLogin();
  });

  // Gắn sự kiện chuyển tab trên Sidebar
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetTab = btn.getAttribute('data-tab');
      if (targetTab) {
        switchTab(targetTab);
      }
    });
  });

  initLayout();
  initConfigTab().then(() => initWelcomeOnboarding());
  switchTab('tab-dashboard');
});

async function initWelcomeOnboarding() {
  const overlay = document.getElementById('welcome-overlay');
  const btnConnect = document.getElementById('btn-welcome-connect');
  const btnSkip = document.getElementById('btn-welcome-skip');
  const statusEl = document.getElementById('welcome-connect-status');
  if (!overlay) return;

  const setWelcomeStatus = (text, tone = 'info') => {
    if (!statusEl) return;
    statusEl.hidden = !text;
    statusEl.textContent = text || '';
    statusEl.className = `welcome-status welcome-status-${tone}`;
  };

  if (btnSkip) {
    btnSkip.addEventListener('click', () => {
      overlay.hidden = true;
      try { sessionStorage.setItem('hub_welcome_skipped', '1'); } catch (_) {}
    });
  }

  if (btnConnect) {
    btnConnect.addEventListener('click', async () => {
      btnConnect.disabled = true;
      try {
        const res = await connectLmsInteractive({ onStatus: setWelcomeStatus });
        if (res && res.success) {
          overlay.hidden = true;
          switchTab('tab-dashboard');
        }
      } catch (err) {
        setWelcomeStatus(err.message || 'Không thể kết nối MindX LMS.', 'error');
      } finally {
        btnConnect.disabled = false;
      }
    });
  }

  try {
    const check = await apiRequest('/api/automation/check-session');
    if (check && check.success && check.valid) {
      const current = getLmsConfig();
      const resolvedEmail = String(check.email || current.email || '').trim();
      const resolvedName = String(current.name || check.fullName || '').trim();
      if (resolvedEmail || resolvedName) {
        saveLmsConfig({ url: 'https://lms.mindx.edu.vn', email: resolvedEmail, name: resolvedName }).catch(() => {});
        if (resolvedName) {
          try { localStorage.setItem('mindx_teacher_name', resolvedName); } catch (_) {}
        }
      }
      renderLmsAccountCard({
        email: resolvedEmail,
        name: resolvedName,
        connected: true,
        canRefresh: Boolean(check.canRefresh)
      });
      const greetingEl = document.getElementById('dash-greeting');
      if (greetingEl && resolvedName) greetingEl.textContent = `Xin chào, ${resolvedName}!`;
      overlay.hidden = true;
      return;
    }
  } catch (_) {}

  let skipped = false;
  try { skipped = sessionStorage.getItem('hub_welcome_skipped') === '1'; } catch (_) {}
  if (!skipped) {
    overlay.hidden = false;
  }
}
