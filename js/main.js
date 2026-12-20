import { initWeeklyReport } from './tabs/weeklyReport.js';
/**
 * MindX Assistant — Teacher Automation v1.3.0
 * Main Application Orchestrator (ES Module)
 */

import { initConfigTab } from './tabs/config.js';
import { initClassesTab, openScheduledClass, preloadClassesTab, reloadClassesAfterLogin } from './tabs/classes.js';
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
    subtitle: 'Quản lý thông tin tài khoản LMS MindX và cấu hình Google Gemini API.'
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
  if (activeTab === 'tab-students') flushDraft();
  activeTab = tabId;

  // Cập nhật trạng thái sidebar buttons
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tabId);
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
  window.addEventListener('mindx-login-success', async () => {
    setReviewData(null, null, '', []);
    await reloadClassesAfterLogin();
  });
  preloadClassesTab();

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
  initConfigTab();
  switchTab('tab-dashboard');
});
