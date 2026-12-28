import { isClassExpired } from '../services/classVisibility.js';
/**
 * Tab Báo bài Zalo (Zalo Tab ES Module)
 * Sinh mẫu tin nhắn Zalo gửi phụ huynh (Rich Text & Plain Text) kèm bài tập về nhà cho khối Coding.
 */

import { curriculumService } from '../services/curriculum.js';
import { toast } from '../services/toast.js';

let allCurriculaData = null;
let saveHwTimer = null;
let cachedConfigTeacherName = '';

function getSelectedClassChips() {
  const praise = [];
  const discipline = [];
  const progress = [];
  document.querySelectorAll('#zalo-class-comment-box .zalo-chip-btn.active').forEach(btn => {
    if (btn.style.display === 'none') return;
    const val = btn.getAttribute('data-chip') || btn.textContent.trim();
    const type = btn.getAttribute('data-chip-type');
    if (type === 'praise') praise.push(val);
    else if (type === 'discipline') discipline.push(val);
    else progress.push(val);
  });
  return { praise, discipline, progress };
}

function resetClassCommentInputs() {
  document.querySelectorAll('#zalo-class-comment-box .zalo-chip-btn.active').forEach(btn => {
    btn.classList.remove('active');
  });
  const noteInp = document.getElementById('input-zalo-class-note');
  if (noteInp) noteInp.value = '';
}

function updateClassChipsVisibility(isCoding) {
  document.querySelectorAll('#zalo-class-comment-box .zalo-chip-btn[data-group]').forEach(btn => {
    const grp = btn.getAttribute('data-group');
    const shouldShow = isCoding ? grp === 'C4K' : grp === 'ROB';
    btn.style.display = shouldShow ? 'inline-flex' : 'none';
    if (!shouldShow) btn.classList.remove('active');
  });
}

function joinVietnameseList(items) {
  const list = (items || []).map(x => String(x || '').trim()).filter(Boolean);
  if (list.length === 0) return '';
  if (list.length === 1) return list[0];
  if (list.length === 2) return `${list[0]} và ${list[1]}`;
  return `${list.slice(0, -1).join(', ')} và ${list[list.length - 1]}`;
}

function pickClassCommentVariant(pool, classCode = '', sessionNum = 1) {
  if (!Array.isArray(pool) || pool.length === 0) return '';
  let hash = Number(sessionNum) || 1;
  const code = String(classCode || '');
  for (let i = 0; i < code.length; i++) {
    hash = (hash * 31 + code.charCodeAt(i)) >>> 0;
  }
  return pool[hash % pool.length];
}

const PARENT_NOTE_DISCIPLINE_ONLY = [
  'Rất mong quý phụ huynh đồng hành nhắc nhở các con hạn chế nói chuyện riêng, chú ý lắng nghe hướng dẫn để tiếp thu bài tốt hơn ở buổi học tiếp theo ạ.',
  'Để đảm bảo chất lượng buổi học cho cả lớp, nhờ quý phụ huynh trao đổi và nhắc nhở các con nghiêm túc, giữ kỷ luật và tập trung hơn trong giờ học tới ạ.',
  'Nhờ quý phụ huynh nhắc nhở các con rèn thêm tính tự giác, lắng nghe hướng dẫn của giáo viên và tập trung hơn khi thực hành bài tập trên lớp ạ.'
];

const PARENT_NOTE_DISCIPLINE_AND_PROGRESS = [
  'Nhờ quý phụ huynh nhắc nhở các con giữ trật tự, tập trung nghe giảng và ôn lại bài cũ để buổi học tới đạt kết quả tốt hơn ạ.',
  'Nhờ quý phụ huynh phối hợp nhắc nhở các con giữ trật tự, tập trung trong giờ học và dành thời gian ôn lại kiến thức cũ để theo kịp tiến độ lớp ở buổi tới ạ.',
  'Các con trong lớp đều rất năng động, tuy nhiên nhờ quý phụ huynh nhắc nhở thêm để các con giữ sự tập trung tốt hơn và chủ động ôn bài trước buổi học tới ạ.'
];

const PARENT_NOTE_PROGRESS_ONLY = [
  'Kiến thức các buổi tới sẽ nâng cao dần, rất mong quý phụ huynh nhắc nhở các con ôn tập lại bài cũ để không bị chậm nhịp so với lớp ạ.',
  'Nhờ quý phụ huynh động viên các con dành thêm thời gian xem lại kiến thức hôm nay và hoàn thành bài tập để buổi tới thực hành tự tin hơn ạ.'
];

function buildActiveClassCommentLines(classCode = '', sessionNum = 1) {
  const { praise, discipline, progress } = getSelectedClassChips();
  const noteInp = document.getElementById('input-zalo-class-note');
  const customNote = noteInp ? noteInp.value.trim() : '';

  if (praise.length === 0 && discipline.length === 0 && progress.length === 0 && !customNote) {
    return [];
  }

  const praisePhrase = joinVietnameseList(praise.map(x => x.toLowerCase()));
  const disciplinePhrase = joinVietnameseList(discipline.map(x => x.toLowerCase()));

  let attitudeText = '';
  if (discipline.length > 0 && praise.length > 0) {
    const templates = [
      `Lớp ghi nhận điểm tích cực là ${praisePhrase}; tuy nhiên một số thời điểm vẫn còn tình trạng ${disciplinePhrase}, cần điều chỉnh để giữ nhịp học chung.`,
      `Các con có ưu điểm là ${praisePhrase}, song trong giờ vẫn có lúc ${disciplinePhrase} làm giảm sự tập trung của cả lớp.`
    ];
    attitudeText = pickClassCommentVariant(templates, classCode, sessionNum);
  } else if (discipline.length > 0) {
    const templates = [
      `Trong buổi học hôm nay, lớp còn tình trạng ${disciplinePhrase}, phần nào ảnh hưởng đến sự tập trung và tiến độ chung của cả lớp.`,
      `Không khí lớp hôm nay khá sôi nổi nhưng một số thời điểm các con còn ${disciplinePhrase}, cần nghiêm túc hơn khi nghe giảng.`
    ];
    attitudeText = pickClassCommentVariant(templates, classCode, sessionNum);
  } else if (praise.length > 0) {
    const templates = [
      `Cả lớp duy trì tinh thần học tập rất tích cực, ${praisePhrase}.`,
      `Trong suốt buổi học hôm nay, các con giữ thái độ nghiêm túc và ${praisePhrase}.`,
      `Không khí lớp học diễn ra hào hứng, các con ${praisePhrase}.`
    ];
    attitudeText = pickClassCommentVariant(templates, classCode, sessionNum);
  } else {
    attitudeText = 'Lớp giữ thái độ học tập ổn định và hợp tác trong suốt buổi học.';
  }

  const progressLower = joinVietnameseList(progress.map(x => x.toLowerCase()));
  let progressText = '';
  if (progress.length > 0 && customNote) {
    progressText = `Về phần chuyên môn, ${progressLower}; ngoài ra ${customNote}.`;
  } else if (progress.length > 0) {
    const templates = [
      `Về tiến độ và mức độ tiếp thu bài học, ghi nhận ${progressLower}.`,
      `Trong phần thực hành nội dung hôm nay, ${progressLower}.`
    ];
    progressText = pickClassCommentVariant(templates, classCode, sessionNum);
  } else if (customNote) {
    progressText = `${customNote.charAt(0).toUpperCase()}${customNote.slice(1)}.`;
  } else if (discipline.length > 0) {
    progressText = 'Các bạn vẫn theo kịp nội dung chính của buổi học nhưng sẽ hoàn thành bài nhanh và chắc chắn hơn nếu giữ tập trung xuyên suốt.';
  } else {
    progressText = 'Các bạn tiếp thu bài tốt và hoàn thành trọn vẹn yêu cầu thực hành của buổi học.';
  }

  const lines = [
    `- Thái độ & Nề nếp: ${attitudeText}`,
    `- Tiến độ & Tiếp thu: ${progressText}`
  ];

  const needsReview = progress.some(c => /ôn lại|khá khó|chậm/i.test(c));
  if (discipline.length > 0 && needsReview) {
    lines.push(`- Lưu ý phụ huynh: ${pickClassCommentVariant(PARENT_NOTE_DISCIPLINE_AND_PROGRESS, classCode, sessionNum)}`);
  } else if (discipline.length > 0) {
    lines.push(`- Lưu ý phụ huynh: ${pickClassCommentVariant(PARENT_NOTE_DISCIPLINE_ONLY, classCode, sessionNum)}`);
  } else if (needsReview) {
    lines.push(`- Lưu ý phụ huynh: ${pickClassCommentVariant(PARENT_NOTE_PROGRESS_ONLY, classCode, sessionNum)}`);
  }

  return lines;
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

function getTeacherNameFromConfig() {
  const cfgNameInp = document.getElementById('cfg-lms-name');
  if (cfgNameInp && cfgNameInp.value && cfgNameInp.value.trim()) {
    return cfgNameInp.value.trim();
  }
  if (cachedConfigTeacherName) return cachedConfigTeacherName;
  try {
    if (typeof localStorage !== 'undefined') {
      const lmsCfg = JSON.parse(localStorage.getItem('mindx_lms_config') || '{}');
      if (lmsCfg && typeof lmsCfg.name === 'string' && lmsCfg.name.trim()) {
        return lmsCfg.name.trim();
      }
    }
  } catch (_) {}
  return '';
}

export async function initZaloTab(defaultCourse = null, defaultSession = null, defaultClassCode = null) {
  allCurriculaData = await curriculumService.getAllCourses();

  // Đọc ngữ cảnh lớp & buổi học đang mở ở tab Học viên / Duyệt & Lưu (bỏ qua lớp Supply vì không cần báo bài)
  let workspaceClassCode = '';
  let workspaceSessionNum = null;
  try {
    const lastRaw = localStorage.getItem('mindx_last_active_workspace');
    if (lastRaw) {
      const parsed = JSON.parse(lastRaw);
      if (parsed && parsed.cls && !parsed.cls.isSupply && !isClassExpired(parsed.cls)) {
        workspaceClassCode = (parsed.cls.classCode || parsed.cls.code || '').trim();
        if (parsed.session && parsed.session.sessionNumber) {
          workspaceSessionNum = parsed.session.sessionNumber;
        }
      }
    }
  } catch (_) {}

  const activeWindowClass = (typeof window !== 'undefined' && window.__mindxActiveClassCode && !window.__mindxActiveIsSupply)
    ? String(window.__mindxActiveClassCode).trim()
    : '';

  const resolvedClassCode = (defaultClassCode && String(defaultClassCode).trim())
    || activeWindowClass
    || workspaceClassCode
    || localStorage.getItem('mindx_zalo_class_code')
    || '';

  const resolvedSession = defaultSession || (resolvedClassCode === workspaceClassCode ? workspaceSessionNum : 1);
  const resolvedCourse = defaultCourse
    || (resolvedClassCode ? curriculumService.extractCourseCode(resolvedClassCode) : null);

  // Khôi phục tên GV & mã lớp đã lưu (ưu tiên đồng bộ từ chrome.storage.local qua storageService)
  const teacherInp = document.getElementById('input-zalo-teacher-name');
  if (teacherInp) {
    let configTeacherName = getTeacherNameFromConfig();
    if (!configTeacherName) {
      try {
        const { loadLmsConfig } = await import('../services/storageService.js');
        const lms = await loadLmsConfig();
        if (lms && typeof lms.name === 'string' && lms.name.trim()) {
          cachedConfigTeacherName = lms.name.trim();
          configTeacherName = cachedConfigTeacherName;
        }
      } catch (_) {}
    }
    const savedTeacher = localStorage.getItem('mindx_teacher_name') || configTeacherName || 'Giáo viên';
    teacherInp.value = savedTeacher;
    if (!teacherInp.dataset.bound) {
      teacherInp.dataset.bound = '1';
      teacherInp.addEventListener('input', () => {
        localStorage.setItem('mindx_teacher_name', teacherInp.value.trim());
        renderZaloReportPreview();
      });
    }
  }

  const classCodeInp = document.getElementById('input-zalo-class-code');
  if (classCodeInp) {
    classCodeInp.value = resolvedClassCode;
    if (!classCodeInp.dataset.bound) {
      classCodeInp.dataset.bound = '1';
      classCodeInp.addEventListener('input', () => {
        const val = classCodeInp.value.trim();
        localStorage.setItem('mindx_zalo_class_code', val);
        const detected = curriculumService.extractCourseCode(val);
        const courseSelEl = document.getElementById('select-zalo-course');
        if (detected && allCurriculaData && allCurriculaData.courses && allCurriculaData.courses[detected] && courseSelEl && courseSelEl.value !== detected) {
          courseSelEl.value = detected;
          populateZaloSessionDropdown();
        }
        renderZaloReportPreview();
      });
    }
  }

  // Khởi tạo dropdown khóa học
  populateZaloCourseDropdown(resolvedCourse);

  // Khởi tạo dropdown buổi học
  populateZaloSessionDropdown(resolvedSession);

  // Lắng nghe sự kiện thay đổi
  const courseSel = document.getElementById('select-zalo-course');
  if (courseSel) {
    courseSel.onchange = () => {
      resetClassCommentInputs();
      populateZaloSessionDropdown();
      renderZaloReportPreview();
    };
  }

  const sessionSel = document.getElementById('select-zalo-session');
  if (sessionSel) {
    sessionSel.onchange = () => {
      resetClassCommentInputs();
      renderZaloReportPreview();
    };
  }

  resetClassCommentInputs();

  // Sự kiện nút Báo bài & BTVN
  setupZaloActionButtons();

  // Sinh nội dung báo bài xem trước
  renderZaloReportPreview();
}

function setupZaloActionButtons() {
  const refreshBtn = document.getElementById('btn-refresh-zalo');
  if (refreshBtn) {
    refreshBtn.onclick = () => {
      resetClassCommentInputs();
      const hwCard = document.getElementById('zalo-homework-card');
      if (hwCard && hwCard.dataset) delete hwCard.dataset.contextKey;
      renderZaloReportPreview();
    };
  }

  // Quick Chips & Note cho Nhận xét chung của lớp
  document.querySelectorAll('#zalo-class-comment-box .zalo-chip-btn').forEach(btn => {
    btn.onclick = () => {
      btn.classList.toggle('active');
      renderZaloReportPreview();
    };
  });

  const classNoteInp = document.getElementById('input-zalo-class-note');
  if (classNoteInp && !classNoteInp.dataset.bound) {
    classNoteInp.dataset.bound = '1';
    classNoteInp.addEventListener('input', () => {
      renderZaloReportPreview();
    });
  }

  const copyReportBtn = document.getElementById('btn-copy-zalo-bottom');
  if (copyReportBtn) {
    copyReportBtn.onclick = copyZaloReportHandler;
  }

  document.querySelectorAll('.zalo-s1-mode-btn').forEach(btn => {
    btn.onclick = () => {
      activeSession1Mode = btn.getAttribute('data-s1-mode') === 'report' ? 'report' : 'welcome';
      updateSession1ModeButtons();
      renderZaloReportPreview();
    };
  });

  const copyHwBtn = document.getElementById('btn-copy-zalo-homework');
  if (copyHwBtn) {
    copyHwBtn.onclick = copyZaloHomeworkHandler;
  }

  const copyAllBtn = document.getElementById('btn-copy-zalo-all');
  if (copyAllBtn) {
    copyAllBtn.onclick = copyZaloAllHandler;
  }

  // BTVN inputs
  const deniseInp = document.getElementById('input-zalo-homework-denise');
  const pageFromInp = document.getElementById('input-zalo-homework-page-from');
  const pageToInp = document.getElementById('input-zalo-homework-page-to');

  [deniseInp, pageFromInp, pageToInp].forEach(inp => {
    if (inp) {
      inp.addEventListener('input', handleHomeworkPagesInput);
    }
  });
}

function populateZaloCourseDropdown(preferredCourse = null) {
  const sel = document.getElementById('select-zalo-course');
  if (!sel || !allCurriculaData || !allCurriculaData.courses) return;

  const currentVal = preferredCourse || sel.value || 'ARMA';
  sel.innerHTML = '';

  const courses = Object.values(allCurriculaData.courses);
  const robCourses = courses.filter(c => (c.category || '').toUpperCase().startsWith('ROB'));
  const codCourses = courses.filter(c => {
    const cat = (c.category || '').toUpperCase();
    return cat.startsWith('COD') || cat === 'C4K';
  });

  const robGroup = document.createElement('optgroup');
  robGroup.label = `Robotics (${robCourses.length} khóa)`;
  robCourses.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c.code;
    opt.textContent = `${c.code} - ${c.name}`;
    robGroup.appendChild(opt);
  });
  sel.appendChild(robGroup);

  const codGroup = document.createElement('optgroup');
  codGroup.label = `Coding - C4K (${codCourses.length} khóa)`;
  codCourses.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c.code;
    opt.textContent = `${c.code} - ${c.name}`;
    codGroup.appendChild(opt);
  });
  sel.appendChild(codGroup);

  if (currentVal && allCurriculaData.courses[currentVal]) {
    sel.value = currentVal;
  } else {
    sel.value = 'ARMA';
  }
}

function populateZaloSessionDropdown(preferredSession = null) {
  const courseSel = document.getElementById('select-zalo-course');
  const sessionSel = document.getElementById('select-zalo-session');
  if (!courseSel || !sessionSel) return;

  const currentVal = preferredSession || sessionSel.value;
  const courseCode = courseSel.value || 'ARMA';
  const course = allCurriculaData && allCurriculaData.courses ? allCurriculaData.courses[courseCode] : null;

  sessionSel.innerHTML = '';
  const sessions = (course && course.sessions) ? course.sessions : [];

  if (sessions.length > 0) {
    sessions.forEach(s => {
      const opt = document.createElement('option');
      opt.value = s.sessionNumber;
      opt.textContent = `Buổi ${s.sessionNumber}: ${s.title || '(Chưa cập nhật)'}`;
      sessionSel.appendChild(opt);
    });
  } else {
    for (let i = 1; i <= 14; i++) {
      const opt = document.createElement('option');
      opt.value = i;
      opt.textContent = `Buổi ${i}`;
      sessionSel.appendChild(opt);
    }
  }

  if (currentVal && Array.from(sessionSel.options).some(o => String(o.value) === String(currentVal))) {
    sessionSel.value = String(currentVal);
  } else {
    sessionSel.value = '1';
  }
}

function isCodingCourse(courseCode, course) {
  if (course && course.category) {
    const cat = String(course.category).toUpperCase();
    if (cat === 'CODING' || cat === 'C4K') return true;
    if (cat === 'ROB' || cat === 'ROBOTICS') return false;
  }
  const codingCodes = ['SB', 'SA', 'SI', 'GB', 'GA', 'GI', 'PTB', 'PTA', 'PTI', 'JSB', 'JSA', 'JSI', 'CSB', 'CSA', 'CSI'];
  const code = (courseCode || '').toUpperCase();
  return codingCodes.includes(code);
}

function getTeacherIntroFromConfig() {
  try {
    return (localStorage.getItem('mindx_teacher_intro') || '').trim();
  } catch (_) {
    return '';
  }
}

function getCourseTopicHighlights(course = null, maxItems = 5) {
  if (!course || !Array.isArray(course.sessions)) return [];
  return course.sessions
    .filter(s => s && Number(s.sessionNumber) <= 13 && s.title && !/checkpoint|bảo vệ|thuyết trình|sản phẩm cuối khóa|tổng kết/i.test(s.title))
    .map(s => String(s.title).trim())
    .filter(Boolean)
    .slice(0, maxItems);
}

let activeSession1Mode = 'welcome';

function updateSession1ModeButtons() {
  document.querySelectorAll('.zalo-s1-mode-btn').forEach(btn => {
    const mode = btn.getAttribute('data-s1-mode');
    const isActive = mode === activeSession1Mode;
    btn.classList.toggle('btn-primary', isActive);
    btn.classList.toggle('btn-secondary', !isActive);
    btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
}

export function buildZaloWelcomeContent({
  courseCode = 'ARMA',
  teacherName = 'Giáo viên',
  teacherIntro = '',
  classCode = '',
  course = null
} = {}) {
  const upperCode = String(courseCode || '').trim().toUpperCase();
  const resolvedClassCode = (classCode && classCode.trim()) ? classCode.trim() : upperCode;
  const resolvedTeacher = (teacherName && teacherName.trim()) ? teacherName.trim() : (getTeacherNameFromConfig() || 'Giáo viên');
  const resolvedIntro = (teacherIntro && teacherIntro.trim()) ? teacherIntro.trim() : getTeacherIntroFromConfig();
  const courseName = (course && (course.name || course.courseName)) ? String(course.name || course.courseName).trim() : upperCode;
  const platform = (course && course.platform) ? String(course.platform).trim() : '';
  const studentBookUrl = (course && course.studentBookUrl) ? String(course.studentBookUrl).trim() : '';
  const isCoding = isCodingCourse(upperCode, course);
  const isRobogen = /ROBOGEN/.test(upperCode) || upperCode === 'ROG' || /ROBOGEN/i.test(courseName);
  const isPtb = upperCode === 'PTB';

  const isLego = /(?:^|[^a-z])(?:lego|kinder|kind[bai]?)(?![a-z])/i.test([upperCode, courseName].join(' '));
  const checkpointText = (isCoding || isRobogen || isLego) ? 'Buổi 5 & Buổi 9' : 'Buổi 4 & Buổi 8';
  const topics = getCourseTopicHighlights(course, 6);
  const topicsSuffix = topics.length > 0 ? ` (${topics.join(', ')}...)` : '';

  const coreValueLabel = isCoding ? 'Tư duy lập trình & sáng tạo sản phẩm:' : 'Tư duy kỹ thuật & lập trình:';
  const coreValueDesc = isCoding
    ? `Tự tay thiết kế, lập trình và hoàn thiện sản phẩm công nghệ qua các chủ đề thực tế${topicsSuffix}.`
    : `Tự tay thiết kế, lắp ráp và điều khiển robot qua các chủ đề thực tế${topicsSuffix}.`;

  const finalSkillLabel = isPtb ? 'Bản lĩnh thi đấu & tư duy thuật toán:' : 'Kỹ năng thuyết trình & phản biện:';
  const finalSkillDesc = isPtb
    ? 'Tỏa sáng tại Buổi 14 — Kỳ thi tổng kết Coding Showdown trên nền tảng HackerRank.'
    : 'Tỏa sáng tại Buổi 14 — Bảo vệ sản phẩm cuối khóa trước Ban Giám Khảo.';

  const ZALO_P = 'margin: 0px; line-height: 1.4;';
  const ZALO_ORANGE = 'color: rgb(242, 120, 6); font-weight: 700; font-size: 12pt; background-color: rgb(255, 255, 255);';
  const ZALO_RED = 'color: rgb(219, 52, 46); font-weight: 700; font-size: 12pt; background-color: rgb(255, 255, 255);';
  const ZALO_GREEN = 'color: rgb(21, 168, 95); font-weight: 700; font-size: 12pt; background-color: rgb(255, 255, 255);';
  const ZALO_TEXT = 'color: rgb(8, 28, 54); font-weight: 400; font-size: 12pt; background-color: rgb(255, 255, 255);';

  const richLines = [
    `<p style="${ZALO_P}"><span style="${ZALO_ORANGE}">Kính chào Quý Phụ huynh lớp ${escapeHtml(resolvedClassCode)}, em là ${escapeHtml(resolvedTeacher)}, Giáo viên phụ trách lớp ${escapeHtml(courseName)}${platform ? ` (${escapeHtml(platform)})` : ''} tại MindX. Rất hân hạnh được đồng hành cùng gia đình và các con trong 14 buổi học sắp tới.</span></p>`,
    ...(resolvedIntro ? [
      `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">${escapeHtml(resolvedIntro)}</span></p>`
    ] : []),
    `<p style="${ZALO_P}"><br></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_RED}">Những giá trị con sẽ gặt hái qua khóa học:</span></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- ${escapeHtml(coreValueLabel)} ${escapeHtml(coreValueDesc)}</span></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- Đánh giá sát sao: Qua 2 đợt Checkpoint (${escapeHtml(checkpointText)}) để kịp thời củng cố điểm mạnh và hỗ trợ phần con còn yếu.</span></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- ${escapeHtml(finalSkillLabel)} ${escapeHtml(finalSkillDesc)}</span></p>`,
    ...(studentBookUrl ? [
      `<p style="${ZALO_P}"><span style="${ZALO_GREEN}">Tài liệu StudentBook khóa học: </span><a href="${escapeHtml(studentBookUrl)}" target="_blank" style="color: rgb(21, 168, 95); text-decoration: underline;"><span style="${ZALO_GREEN}">${escapeHtml(studentBookUrl)}</span></a></p>`
    ] : []),
    `<p style="${ZALO_P}"><br></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_GREEN}">Kết nối giữa Giáo viên &amp; Gia đình:</span></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- Sau mỗi buổi học, em sẽ gửi báo bài chi tiết vào nhóm lớp để Ba Mẹ theo sát tiến độ của con.</span></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- Quý Phụ huynh cần trao đổi riêng về tình hình học tập của con xin cứ nhắn trực tiếp cho em ạ.</span></p>`,
    `<p style="${ZALO_P}"><br></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_ORANGE}">Chúc các con có một khóa học thật bổ ích và tiến bộ vượt bậc!</span></p>`
  ];

  const plainLines = [
    `Kính chào Quý Phụ huynh lớp ${resolvedClassCode}, em là ${resolvedTeacher}, Giáo viên phụ trách lớp ${courseName}${platform ? ` (${platform})` : ''} tại MindX. Rất hân hạnh được đồng hành cùng gia đình và các con trong 14 buổi học sắp tới.`,
    ...(resolvedIntro ? [resolvedIntro] : []),
    ``,
    `🌟 NHỮNG GIÁ TRỊ CON SẼ GẶT HÁI QUA KHÓA HỌC:`,
    `- ${coreValueLabel} ${coreValueDesc}`,
    `- Đánh giá sát sao: Qua 2 đợt Checkpoint (${checkpointText}) để kịp thời củng cố điểm mạnh và hỗ trợ phần con còn yếu.`,
    `- ${finalSkillLabel} ${finalSkillDesc}`,
    ...(studentBookUrl ? [`- Tài liệu StudentBook khóa học: ${studentBookUrl}`] : []),
    ``,
    `🤝 KẾT NỐI GIỮA GIÁO VIÊN & GIA ĐÌNH:`,
    `- Sau mỗi buổi học, em sẽ gửi báo bài chi tiết vào nhóm lớp để Ba Mẹ theo sát tiến độ của con.`,
    `- Quý Phụ huynh cần trao đổi riêng về tình hình học tập của con xin cứ nhắn trực tiếp cho em ạ.`,
    ``,
    `Chúc các con có một khóa học thật bổ ích và tiến bộ vượt bậc!`
  ];

  return {
    richHtml: richLines.join(''),
    plainText: plainLines.join('\n').replace(/\n{3,}/g, '\n\n')
  };
}

export function buildZaloGraduationContent({
  courseCode = 'ARMA',
  teacherName = 'Giáo viên',
  classCode = '',
  course = null,
  nextCourse = null
} = {}) {
  const upperCode = String(courseCode || '').trim().toUpperCase();
  const resolvedClassCode = (classCode && classCode.trim()) ? classCode.trim() : upperCode;
  const resolvedTeacher = (teacherName && teacherName.trim()) ? teacherName.trim() : (getTeacherNameFromConfig() || 'Giáo viên');
  const courseName = (course && (course.name || course.courseName)) ? String(course.name || course.courseName).trim() : upperCode;
  const platform = (course && course.platform) ? String(course.platform).trim() : '';
  const isPtb = upperCode === 'PTB';
  const topics = getCourseTopicHighlights(course, 5);

  const finalActivityText = isPtb
    ? 'kỳ thi tổng kết Coding Showdown trên nền tảng HackerRank'
    : 'buổi thuyết trình và bảo vệ sản phẩm cuối khóa ngày hôm nay';
  const topicsText = topics.length > 0 ? topics.join(', ') : '';

  const recapFormal = topicsText
    ? `Xuyên suốt 14 buổi học${platform ? ` trên nền tảng ${platform}` : ''}, các con đã được trang bị bài bản các kiến thức trọng tâm như: ${topicsText}... và hoàn thành tốt ${finalActivityText}.`
    : `Xuyên suốt 14 buổi học${platform ? ` trên nền tảng ${platform}` : ''}, các con đã rèn luyện tư duy công nghệ bài bản và hoàn thành tốt ${finalActivityText}.`;

  let nextStepLine = '';
  if (nextCourse && nextCourse.code === '18+') {
    nextStepLine = 'Sau khóa học này, các con đã sẵn sàng tiến tới lộ trình lập trình chuyên sâu 18+ tại MindX để tiếp tục phát triển tư duy kỹ thuật phần mềm và xây dựng các sản phẩm thực tế quy mô lớn hơn.';
  } else if (upperCode === 'SEMII' && nextCourse && String(nextCourse.code || '').toUpperCase() === 'GB') {
    const nName = nextCourse.name || 'Game Creator - Basic';
    const nPlat = nextCourse.platform ? ` (${nextCourse.platform})` : ' (GameMaker)';
    nextStepLine = `Hoàn thành trọn vẹn lộ trình Robotics, ở chặng học tiếp theo các con sẽ chuyển sang khóa lập trình Game: ${nName}${nPlat} để kế thừa tư duy logic, thuật toán và tự tay thiết kế, lập trình những sản phẩm trò chơi hoàn chỉnh.`;
  } else if (nextCourse && (nextCourse.name || nextCourse.courseName || nextCourse.code)) {
    const nName = nextCourse.name || nextCourse.courseName || nextCourse.code;
    const nPlat = nextCourse.platform ? ` (${nextCourse.platform})` : '';
    nextStepLine = `Ở chặng học tiếp theo với khóa ${nName}${nPlat}, các con sẽ tiếp tục kế thừa nền tảng đã đạt được để khám phá kiến thức nâng cao và hoàn thiện tư duy công nghệ vững vàng hơn.`;
  }

  const ZALO_P = 'margin: 0px; line-height: 1.4;';
  const ZALO_ORANGE = 'color: rgb(242, 120, 6); font-weight: 700; font-size: 12pt; background-color: rgb(255, 255, 255);';
  const ZALO_RED = 'color: rgb(219, 52, 46); font-weight: 700; font-size: 12pt; background-color: rgb(255, 255, 255);';
  const ZALO_GREEN = 'color: rgb(21, 168, 95); font-weight: 700; font-size: 12pt; background-color: rgb(255, 255, 255);';
  const ZALO_TEXT = 'color: rgb(8, 28, 54); font-weight: 400; font-size: 12pt; background-color: rgb(255, 255, 255);';

  const richLines = [
    `<p style="${ZALO_P}"><span style="${ZALO_ORANGE}">Kính chào Quý Phụ huynh và các bạn học viên lớp ${escapeHtml(resolvedClassCode)}! Em là ${escapeHtml(resolvedTeacher)}, Giáo viên chủ nhiệm của lớp. Vậy là hành trình 14 buổi của khóa học ${escapeHtml(courseName)} đã chính thức khép lại thành công tốt đẹp.</span></p>`,
    `<p style="${ZALO_P}"><br></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_RED}">Lời cảm ơn gửi Quý Phụ huynh &amp; Các bạn học viên:</span></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- Em xin gửi lời cảm ơn chân thành đến Quý Phụ huynh đã tin tưởng lựa chọn MindX, luôn đồng hành, hỗ trợ và tạo điều kiện tốt nhất cho các con trong suốt khóa học.</span></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- Xin chúc mừng các bạn học viên lớp ${escapeHtml(resolvedClassCode)} vì sự nghiêm túc, tinh thần học hỏi và nỗ lực không ngừng để hoàn thiện bản thân qua từng buổi học.</span></p>`,
    `<p style="${ZALO_P}"><br></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_GREEN}">Tổng kết khóa học &amp; Định hướng chặng tiếp theo:</span></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- ${escapeHtml(recapFormal)}</span></p>`,
    ...(nextStepLine ? [`<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- ${escapeHtml(nextStepLine)}</span></p>`] : []),
    `<p style="${ZALO_P}"><br></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_ORANGE}">Một lần nữa, em xin chân thành cảm ơn sự đồng hành của Quý Phụ huynh. Kính chúc Quý gia đình sức khỏe, hạnh phúc và chúc các con tiếp tục gặt hái nhiều thành tích xuất sắc ở những chặng học tiếp theo tại MindX!</span></p>`
  ];

  const plainLines = [
    `Kính chào Quý Phụ huynh và các bạn học viên lớp ${resolvedClassCode}! Em là ${resolvedTeacher}, Giáo viên chủ nhiệm của lớp. Vậy là hành trình 14 buổi của khóa học ${courseName} đã chính thức khép lại thành công tốt đẹp.`,
    ``,
    `💐 LỜI CẢM ƠN GỬI QUÝ PHỤ HUYNH & CÁC BẠN HỌC VIÊN:`,
    `- Em xin gửi lời cảm ơn chân thành đến Quý Phụ huynh đã tin tưởng lựa chọn MindX, luôn đồng hành, hỗ trợ và tạo điều kiện tốt nhất cho các con trong suốt khóa học.`,
    `- Xin chúc mừng các bạn học viên lớp ${resolvedClassCode} vì sự nghiêm túc, tinh thần học hỏi và nỗ lực không ngừng để hoàn thiện bản thân qua từng buổi học.`,
    ``,
    `🎓 TỔNG KẾT KHÓA HỌC & ĐỊNH HƯỚNG CHẶNG TIẾP THEO:`,
    `- ${recapFormal}`,
    ...(nextStepLine ? [`- ${nextStepLine}`] : []),
    ``,
    `Một lần nữa, em xin chân thành cảm ơn sự đồng hành của Quý Phụ huynh. Kính chúc Quý gia đình sức khỏe, hạnh phúc và chúc các con tiếp tục gặt hái nhiều thành tích xuất sắc ở những chặng học tiếp theo tại MindX!`
  ];

  return {
    richHtml: richLines.join(''),
    plainText: plainLines.join('\n').replace(/\n{3,}/g, '\n\n')
  };
}

export function buildZaloReportContent({
  courseCode = 'ARMA',
  sessionNum = 1,
  teacherName = 'Giáo viên',
  classCode = '',
  course = null,
  sessionData = null,
  classCommentLines = []
} = {}) {
  const resolvedClassCode = (classCode && classCode.trim()) ? classCode.trim() : courseCode;
  const resolvedTeacher = (teacherName && teacherName.trim()) ? teacherName.trim() : (getTeacherNameFromConfig() || 'Giáo viên');
  const studentBookUrl = (course && course.studentBookUrl) ? course.studentBookUrl.trim() : '';
  const isCoding = isCodingCourse(courseCode, course);

  let nextLessonTitle = 'Tổng kết cuối khóa';
  if (sessionData && typeof sessionData.nextLesson === 'string' && sessionData.nextLesson.trim()) {
    nextLessonTitle = sessionData.nextLesson.trim();
  } else if (course && course.sessions) {
    const totalSessions = course.sessions.length;
    if (sessionNum < totalSessions) {
      const nextSession = course.sessions.find(s => s.sessionNumber === sessionNum + 1);
      if (nextSession && nextSession.title && nextSession.title.trim()) {
        nextLessonTitle = nextSession.title.trim();
      } else {
        nextLessonTitle = `Buổi ${sessionNum + 1}`;
      }
    }
  }

  const title = (sessionData && sessionData.title && sessionData.title.trim()) ? sessionData.title.trim() : `Bài học Buổi ${sessionNum}`;
  const summary = (sessionData && sessionData.summary && sessionData.summary.trim()) ? sessionData.summary.trim() : 'Nắm vững và thực hành toàn diện các kiến thức trọng tâm buổi học.';
  const hardware = (sessionData && sessionData.hardwareAndCommands && sessionData.hardwareAndCommands.trim()) ? sessionData.hardwareAndCommands.trim() : 'Linh kiện và câu lệnh lập trình theo bài học.';

  let objectivesList = ['Hoàn thiện sản phẩm bài học và phát triển tư duy sáng tạo.'];
  if (sessionData && sessionData.objectives && sessionData.objectives.length > 0) {
    objectivesList = sessionData.objectives;
  }

  const slideUrl = (sessionData && sessionData.slideUrl && sessionData.slideUrl.trim()) ? sessionData.slideUrl.trim() : '';
  const reviewDocUrl = (sessionData && sessionData.reviewDocUrl && sessionData.reviewDocUrl.trim()) ? sessionData.reviewDocUrl.trim() : '';
  const reviewDocLabel = (sessionData && sessionData.reviewDocLabel && sessionData.reviewDocLabel.trim()) ? sessionData.reviewDocLabel.trim() : 'Tài liệu ôn tập / Bài tập';
  const extraLinks = (sessionData && Array.isArray(sessionData.extraLinks))
    ? sessionData.extraLinks.filter(item => item && item.url && String(item.url).trim())
    : [];
  const parentQuestions = (sessionData && Array.isArray(sessionData.parentQuestions))
    ? sessionData.parentQuestions.map(q => String(q || '').trim()).filter(Boolean)
    : [];

  const ZALO_P = 'margin: 0px; line-height: 1.4;';
  const ZALO_ORANGE = 'color: rgb(242, 120, 6); font-weight: 700; font-size: 12pt; background-color: rgb(255, 255, 255);';
  const ZALO_RED = 'color: rgb(219, 52, 46); font-weight: 700; font-size: 12pt; background-color: rgb(255, 255, 255);';
  const ZALO_GREEN = 'color: rgb(21, 168, 95); font-weight: 700; font-size: 12pt; background-color: rgb(255, 255, 255);';
  const ZALO_TEXT = 'color: rgb(8, 28, 54); font-weight: 400; font-size: 12pt; background-color: rgb(255, 255, 255);';

  // Link tài liệu buổi học (Whitelist RGB chuẩn Zalo PC)
  const linkHtmlParts = [];
  if (slideUrl) {
    linkHtmlParts.push(`<p style="${ZALO_P}"><span style="${ZALO_GREEN}">Slide bài học: </span><a href="${escapeHtml(slideUrl)}" target="_blank" style="color: rgb(21, 168, 95); text-decoration: underline;"><span style="${ZALO_GREEN}">${escapeHtml(slideUrl)}</span></a></p>`);
  }
  if (reviewDocUrl) {
    linkHtmlParts.push(`<p style="${ZALO_P}"><span style="${ZALO_GREEN}">${escapeHtml(reviewDocLabel)}: </span><a href="${escapeHtml(reviewDocUrl)}" target="_blank" style="color: rgb(21, 168, 95); text-decoration: underline;"><span style="${ZALO_GREEN}">${escapeHtml(reviewDocUrl)}</span></a></p>`);
  }
  extraLinks.forEach(item => {
    const lbl = (item.label && String(item.label).trim()) ? String(item.label).trim() : 'Tài liệu bổ sung';
    const url = String(item.url).trim();
    linkHtmlParts.push(`<p style="${ZALO_P}"><span style="${ZALO_GREEN}">${escapeHtml(lbl)}: </span><a href="${escapeHtml(url)}" target="_blank" style="color: rgb(21, 168, 95); text-decoration: underline;"><span style="${ZALO_GREEN}">${escapeHtml(url)}</span></a></p>`);
  });
  if (!isCoding && studentBookUrl) {
    linkHtmlParts.push(`<p style="${ZALO_P}"><span style="${ZALO_GREEN}">Tài liệu StudentBook: </span><a href="${escapeHtml(studentBookUrl)}" target="_blank" style="color: rgb(21, 168, 95); text-decoration: underline;"><span style="${ZALO_GREEN}">${escapeHtml(studentBookUrl)}</span></a></p>`);
  }

  // 1. Rich Text HTML theo đúng chuẩn Whitelist RGB của Zalo PC
  const richLines = [
    `<p style="${ZALO_P}"><span style="${ZALO_ORANGE}">Xin chào quý phụ huynh! Em là ${escapeHtml(resolvedTeacher)} giáo viên chủ nhiệm của lớp ${escapeHtml(resolvedClassCode)}, xin phép gửi nội dung buổi học ${sessionNum} như sau:</span></p>`,
    `<p style="${ZALO_P}"><br></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_RED}">Tóm tắt buổi học: ${escapeHtml(title)}.</span></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- ${escapeHtml(summary)}</span></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- Linh kiện &amp; Kiến thức lập trình: ${escapeHtml(hardware)}</span></p>`,
    `<p style="${ZALO_P}"><br></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_RED}">Mục tiêu buổi học:</span></p>`,
    ...objectivesList.map(o => `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- ${escapeHtml(o)}</span></p>`),
    ...(Array.isArray(classCommentLines) && classCommentLines.length > 0 ? [
      `<p style="${ZALO_P}"><br></p>`,
      `<p style="${ZALO_P}"><span style="${ZALO_RED}">Nhận xét lớp học:</span></p>`,
      ...classCommentLines.map(line => `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">${escapeHtml(line)}</span></p>`)
    ] : []),
    ...(parentQuestions.length > 0 ? [
      `<p style="${ZALO_P}"><br></p>`,
      `<p style="${ZALO_P}"><span style="${ZALO_RED}">Gợi ý ba mẹ trò chuyện cùng con:</span></p>`,
      ...parentQuestions.map((q, idx) => `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">${idx + 1}. ${escapeHtml(q)}</span></p>`)
    ] : []),
    ...(linkHtmlParts.length > 0 ? [
      `<p style="${ZALO_P}"><br></p>`,
      `<p style="${ZALO_P}"><span style="${ZALO_RED}">Tài liệu buổi học:</span></p>`,
      ...linkHtmlParts
    ] : []),
    `<p style="${ZALO_P}"><br></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_GREEN}">Bài học tiếp theo: ${escapeHtml(nextLessonTitle)}.</span></p>`,
    `<p style="${ZALO_P}"><br></p>`,
    `<p style="${ZALO_P}"><span style="${ZALO_ORANGE}">Em xin chân thành cảm ơn quý phụ huynh đã dành chút thời gian để xem thông tin này! Trong quá trình học tập các bạn học viên có thắc mắc về kiến thức bài học phụ huynh có thể liên hệ trực tiếp với giáo viên để được hỗ trợ ạ!</span></p>`
  ];
  const richHtml = richLines.join('');

  // 2. Plain Text
  const plainLinkParts = [];
  if (slideUrl) plainLinkParts.push(`Slide bài học: ${slideUrl}`);
  if (reviewDocUrl) plainLinkParts.push(`${reviewDocLabel}: ${reviewDocUrl}`);
  extraLinks.forEach(item => {
    const lbl = (item.label && String(item.label).trim()) ? String(item.label).trim() : 'Tài liệu bổ sung';
    plainLinkParts.push(`${lbl}: ${String(item.url).trim()}`);
  });
  if (!isCoding && studentBookUrl) plainLinkParts.push(`Tài liệu StudentBook: ${studentBookUrl}`);

  const plainLines = [
    `Xin chào quý phụ huynh! Em là ${resolvedTeacher} giáo viên chủ nhiệm của lớp ${resolvedClassCode}, xin phép gửi nội dung buổi học ${sessionNum} như sau:`,
    ``,
    `📌 TÓM TẮT BUỔI HỌC: ${title}.`,
    `- ${summary}`,
    `- Linh kiện & Kiến thức lập trình: ${hardware}`,
    ``,
    `🎯 MỤC TIÊU BUỔI HỌC:`,
    ...objectivesList.map(o => `- ${o}`)
  ];

  if (Array.isArray(classCommentLines) && classCommentLines.length > 0) {
    plainLines.push(``);
    plainLines.push(`💬 NHẬN XÉT LỚP HỌC:`);
    classCommentLines.forEach(line => plainLines.push(line));
  }

  if (parentQuestions.length > 0) {
    plainLines.push(``);
    plainLines.push(`💬 GỢI Ý BA MẸ TRÒ CHUYỆN CÙNG CON:`);
    parentQuestions.forEach((q, idx) => plainLines.push(`${idx + 1}. ${q}`));
  }

  if (plainLinkParts.length > 0) {
    plainLines.push(``);
    plainLines.push(`📚 TÀI LIỆU BUỔI HỌC:`);
    plainLines.push(...plainLinkParts);
  }

  plainLines.push(``);
  plainLines.push(`⏭️ BÀI HỌC TIẾP THEO: ${nextLessonTitle}.`);
  plainLines.push(``);
  plainLines.push(`Em xin chân thành cảm ơn quý phụ huynh đã dành chút thời gian để xem thông tin này! Trong quá trình học tập các bạn học viên có thắc mắc về kiến thức bài học phụ huynh có thể liên hệ trực tiếp với giáo viên để được hỗ trợ ạ!`);

  const plainText = plainLines.join('\n').replace(/\n{3,}/g, '\n\n');

  return { richHtml, plainText };
}

export function renderZaloReportPreview() {
  const courseSel = document.getElementById('select-zalo-course');
  const sessionSel = document.getElementById('select-zalo-session');
  const teacherInp = document.getElementById('input-zalo-teacher-name');
  const classCodeInp = document.getElementById('input-zalo-class-code');
  const editor = document.getElementById('zalo-message-editor');
  const textarea = document.getElementById('textarea-zalo-message');
  if ((!editor && !textarea) || !courseSel || !sessionSel) return;

  const courseCode = courseSel.value || 'ARMA';
  const sessionNum = parseInt(sessionSel.value, 10) || 1;
  const teacherName = (teacherInp && teacherInp.value.trim()) ? teacherInp.value.trim() : (getTeacherNameFromConfig() || 'Giáo viên');
  const classCode = (classCodeInp && classCodeInp.value.trim()) ? classCodeInp.value.trim() : courseCode;

  const course = allCurriculaData && allCurriculaData.courses ? allCurriculaData.courses[courseCode] : null;
  const sessionData = (course && course.sessions) ? course.sessions.find(s => s.sessionNumber === sessionNum) : null;

  const isCoding = isCodingCourse(courseCode, course);
  updateClassChipsVisibility(isCoding);
  const classCommentLines = buildActiveClassCommentLines(classCode, sessionNum);

  const s1ModeBar = document.getElementById('zalo-session1-mode-bar');
  const isSession1 = sessionNum === 1;
  const isGraduation = sessionNum === 14;
  const isWelcomeMode = Boolean(s1ModeBar) && isSession1 && activeSession1Mode === 'welcome';

  if (s1ModeBar) {
    s1ModeBar.style.display = isSession1 ? 'inline-flex' : 'none';
    if (isSession1) updateSession1ModeButtons();
  }

  const classCommentBox = document.getElementById('zalo-class-comment-box');
  const msgLabel = document.getElementById('label-zalo-message-editor');

  if (classCommentBox) classCommentBox.style.display = (isGraduation || isWelcomeMode) ? 'none' : '';
  if (msgLabel) {
    msgLabel.textContent = isGraduation
      ? 'Buổi 14 - Lời cảm ơn'
      : (isWelcomeMode
        ? 'Buổi 1 - Lời chào Khai giảng (chỉnh sửa trực tiếp):'
        : 'Nội dung tin nhắn Zalo gửi Phụ huynh (chỉnh sửa trực tiếp):');
  }

  let mainContent;
  if (isWelcomeMode) {
    mainContent = buildZaloWelcomeContent({
      courseCode,
      teacherName,
      teacherIntro: getTeacherIntroFromConfig(),
      classCode,
      course
    });
  } else if (isGraduation) {
    const nextCode = curriculumService.getNextCourseCode(courseCode);
    let nextCourseObj = null;
    if (nextCode === '18+') {
      nextCourseObj = { code: '18+', name: 'Khóa học lập trình chuyên sâu 18+ tại MindX', platform: '' };
    } else if (nextCode && allCurriculaData && allCurriculaData.courses && allCurriculaData.courses[nextCode]) {
      nextCourseObj = allCurriculaData.courses[nextCode];
    } else if (nextCode) {
      nextCourseObj = { code: nextCode, name: nextCode, platform: '' };
    }
    mainContent = buildZaloGraduationContent({
      courseCode,
      teacherName,
      classCode,
      course,
      nextCourse: nextCourseObj
    });
  } else {
    mainContent = buildZaloReportContent({
      courseCode,
      sessionNum,
      teacherName,
      classCode,
      course,
      sessionData,
      classCommentLines
    });
  }

  if (editor) editor.innerHTML = mainContent.richHtml;
  if (textarea) textarea.value = mainContent.plainText;

  // 3. Khối BTVN (Denise + StudentBook) cho khối Coding — ẨN ở Buổi 14 và khi đang ở tab Lời chào Khai giảng Buổi 1
  const hwCard = document.getElementById('zalo-homework-card');

  if (hwCard) {
    if (isCoding && !isGraduation && !isWelcomeMode) {
      hwCard.style.display = 'block';
      const deniseInp = document.getElementById('input-zalo-homework-denise');
      const pageFromInp = document.getElementById('input-zalo-homework-page-from');
      const pageToInp = document.getElementById('input-zalo-homework-page-to');
      const nextContextKey = `${String(courseCode || '').toUpperCase()}:${sessionNum}`;
      const prevContextKey = hwCard.dataset ? hwCard.dataset.contextKey : '';

      if (!hwCard.dataset || prevContextKey !== nextContextKey) {
        const defaults = resolveHomeworkDefaults({
          courseCode,
          sessionNum,
          sessionData,
          overrides: curriculumService.getSessionOverrides()
        });

        if (deniseInp) deniseInp.value = defaults.deniseTask;
        if (pageFromInp) {
          pageFromInp.value = defaults.fromPage;
          pageFromInp.disabled = Boolean(defaults.disablePageInputs);
          pageFromInp.placeholder = defaults.disablePageInputs ? 'Không dùng' : 'Ví dụ: 40';
        }
        if (pageToInp) {
          pageToInp.value = defaults.toPage;
          pageToInp.disabled = Boolean(defaults.disablePageInputs);
          pageToInp.placeholder = defaults.disablePageInputs ? 'Không dùng' : 'Ví dụ: 46';
        }
        if (hwCard.dataset) hwCard.dataset.contextKey = nextContextKey;
      }

      renderZaloHomeworkPreview();
    } else {
      hwCard.style.display = 'none';
      if (hwCard.dataset) delete hwCard.dataset.contextKey;
    }
  }
}

export const PTB_HOMEWORK_CONFIG = {
  1: {
    deniseTask: 'Ôn tập kiến thức Python cơ bản',
    fromPage: '',
    toPage: '',
    disablePageInputs: true,
    customNote: 'Các con ôn tập lại các kiến thức Python cơ bản đã học trước đó.',
    studentBookCustomNote: 'Các con xem trước nội dung Bài số 2 trong StudentBook để chuẩn bị cho buổi học tới.'
  },
  2: {
    deniseTask: 'Buổi 2',
    fromPage: 3,
    toPage: 6
  },
  3: {
    deniseTask: 'Buổi 3',
    fromPage: 3,
    toPage: 6
  },
  6: {
    deniseTask: 'Buổi 6',
    fromPage: 7,
    toPage: 12
  },
  7: {
    deniseTask: 'Buổi 7',
    fromPage: 12,
    toPage: 17
  },
  8: {
    deniseTask: 'Buổi 8',
    fromPage: 17,
    toPage: 22
  }
};

export function resolveHomeworkDefaults({
  courseCode = 'PTB',
  sessionNum = 1,
  sessionData = null,
  overrides = null
} = {}) {
  const upperCode = String(courseCode || '').trim().toUpperCase();
  const sNum = Number(sessionNum) || 1;
  const ptbCfg = upperCode === 'PTB' ? PTB_HOMEWORK_CONFIG[sNum] || null : null;

  if (ptbCfg && ptbCfg.disablePageInputs) {
    return {
      deniseTask: ptbCfg.deniseTask || `Buổi ${sNum}`,
      fromPage: '',
      toPage: '',
      disablePageInputs: true,
      customNote: ptbCfg.customNote || '',
      studentBookCustomNote: ptbCfg.studentBookCustomNote || ''
    };
  }

  if (ptbCfg) {
    const courseOv = overrides && overrides[upperCode] ? overrides[upperCode][String(sNum)] : null;
    const hasOvFrom = courseOv && courseOv.studentBookPageFrom !== undefined && courseOv.studentBookPageFrom !== '';
    const hasOvTo = courseOv && courseOv.studentBookPageTo !== undefined && courseOv.studentBookPageTo !== '';
    return {
      deniseTask: ptbCfg.deniseTask || `Buổi ${sNum}`,
      fromPage: hasOvFrom ? String(courseOv.studentBookPageFrom) : (ptbCfg.fromPage !== undefined ? String(ptbCfg.fromPage) : ''),
      toPage: hasOvTo ? String(courseOv.studentBookPageTo) : (ptbCfg.toPage !== undefined ? String(ptbCfg.toPage) : ''),
      disablePageInputs: false,
      customNote: ptbCfg.customNote || '',
      studentBookCustomNote: ptbCfg.studentBookCustomNote || ''
    };
  }

  const fromVal = (sessionData && sessionData.studentBookPageFrom !== undefined && sessionData.studentBookPageFrom !== null)
    ? String(sessionData.studentBookPageFrom)
    : '';
  const toVal = (sessionData && sessionData.studentBookPageTo !== undefined && sessionData.studentBookPageTo !== null)
    ? String(sessionData.studentBookPageTo)
    : '';

  return {
    deniseTask: `Buổi ${sNum}`,
    fromPage: fromVal,
    toPage: toVal,
    disablePageInputs: false,
    customNote: '',
    studentBookCustomNote: ''
  };
}

export function buildCodingHomeworkContent({
  courseCode = 'PTB',
  sessionNum = 1,
  classCode = '',
  course = null,
  sessionData = null,
  deniseVal = '',
  pageFrom = '',
  pageTo = ''
} = {}) {
  const sNum = Number(sessionNum) || 1;
  const upperCode = String(courseCode || '').trim().toUpperCase();
  const resolvedClassCode = (classCode && String(classCode).trim()) ? String(classCode).trim() : (upperCode || 'PTB');
  const studentBookUrl = (course && course.studentBookUrl) ? course.studentBookUrl.trim() : '';

  const ptbCfg = upperCode === 'PTB' ? PTB_HOMEWORK_CONFIG[sNum] || null : null;
  const defaults = resolveHomeworkDefaults({ courseCode: upperCode, sessionNum: sNum, sessionData });

  const resolvedDenise = (deniseVal && String(deniseVal).trim()) ? String(deniseVal).trim() : defaults.deniseTask;
  const resolvedFrom = (pageFrom !== undefined && pageFrom !== null && String(pageFrom).trim() !== '')
    ? String(pageFrom).trim()
    : '';
  const resolvedTo = (pageTo !== undefined && pageTo !== null && String(pageTo).trim() !== '')
    ? String(pageTo).trim()
    : '';

  let pagesText = '';
  if (ptbCfg && ptbCfg.studentBookCustomNote) {
    pagesText = ptbCfg.studentBookCustomNote;
  } else if (resolvedFrom && resolvedTo) {
    pagesText = `Các con xem lại kiến thức và làm thêm bài tập từ trang ${resolvedFrom} đến trang ${resolvedTo}.`;
  } else if (resolvedFrom) {
    pagesText = `Các con xem lại kiến thức và làm thêm bài tập từ trang ${resolvedFrom}.`;
  } else {
    pagesText = `Các con xem lại nội dung bài học Buổi ${sNum} trong StudentBook.`;
  }

  const ZALO_P = 'margin: 0px; line-height: 1.4;';
  const ZALO_RED = 'color: rgb(219, 52, 46); font-weight: 700; font-size: 12pt; background-color: rgb(255, 255, 255);';
  const ZALO_GREEN = 'color: rgb(21, 168, 95); font-weight: 700; font-size: 12pt; background-color: rgb(255, 255, 255);';
  const ZALO_TEXT = 'color: rgb(8, 28, 54); font-weight: 400; font-size: 12pt; background-color: rgb(255, 255, 255);';

  const isPythonTrack = ['PTB', 'PTA', 'PTI'].includes(upperCode);
  const isCheckpointSession = isPythonTrack && (sNum === 5 || sNum === 9);
  const isFinalProjectSession = ['PTA', 'PTI'].includes(upperCode) && sNum >= 10 && sNum <= 14;

  let homeworkMainRich = '';
  let homeworkMainPlain = '';
  if (isCheckpointSession) {
    const cpNum = sNum === 5 ? 1 : 2;
    const cpMsg = `Các con học bài và ôn lại toàn bộ kiến thức các buổi trước để chuẩn bị thật tốt cho bài kiểm tra Checkpoint ${cpNum}.`;
    homeworkMainRich = `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- </span><span style="${ZALO_GREEN}">Ôn tập kiến thức (Checkpoint ${cpNum}):</span> <span style="${ZALO_TEXT}">${escapeHtml(cpMsg)}</span></p>`;
    homeworkMainPlain = `- Ôn tập kiến thức (Checkpoint ${cpNum}): ${cpMsg}`;
  } else if (isFinalProjectSession) {
    const spckMsg = 'Các con tập trung nghiên cứu và hoàn thiện sản phẩm cuối khóa theo tiến độ trên lớp (không cần làm bài tập trên hệ thống Denise).';
    homeworkMainRich = `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- </span><span style="${ZALO_GREEN}">Sản phẩm cuối khóa:</span> <span style="${ZALO_TEXT}">${escapeHtml(spckMsg)}</span></p>`;
    homeworkMainPlain = `- Sản phẩm cuối khóa: ${spckMsg}`;
  } else if (ptbCfg && ptbCfg.customNote) {
    const reviewMsg = (resolvedDenise && resolvedDenise !== ptbCfg.deniseTask) ? resolvedDenise : ptbCfg.customNote;
    homeworkMainRich = `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- </span><span style="${ZALO_GREEN}">Ôn tập kiến thức:</span> <span style="${ZALO_TEXT}">${escapeHtml(reviewMsg)}</span></p>`;
    homeworkMainPlain = `- Ôn tập kiến thức: ${reviewMsg}`;
  } else {
    homeworkMainRich = `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- </span><span style="${ZALO_GREEN}">Bài tập trên hệ thống Denise:</span> <span style="${ZALO_TEXT}">Các con hoàn thành đầy đủ bài tập của ${escapeHtml(resolvedDenise)} trên Denise trước buổi học tới.</span></p>`;
    homeworkMainPlain = `- Bài tập trên hệ thống Denise: Các con hoàn thành đầy đủ bài tập của ${resolvedDenise} trên Denise trước buổi học tới.`;
  }

  const checkpointReviewItems = [];
  if (sNum === 4 || sNum === 8) {
    const targetNums = sNum === 4 ? [1, 2, 3, 4] : [1, 2, 3, 4, 6, 7, 8];
    const sessionsArr = (course && Array.isArray(course.sessions)) ? course.sessions : [];
    targetNums.forEach(num => {
      const sObj = sessionsArr.find(x => Number(x.sessionNumber) === num);
      const sTitle = (sObj && sObj.title && sObj.title.trim()) ? sObj.title.trim() : `Buổi ${num}`;
      checkpointReviewItems.push(`Buổi ${num}: ${sTitle}`);
    });
  }
  const cpReviewNum = sNum === 4 ? 1 : 2;

  let fpReminderLines = [];
  if (sNum >= 10 && sNum <= 13 && resolvedClassCode && typeof localStorage !== 'undefined') {
    try {
      const rawFp = localStorage.getItem(`mindx_fp_zalo_reminder_${resolvedClassCode}`);
      if (rawFp) {
        const parsedFp = JSON.parse(rawFp);
        if (parsedFp && parsedFp.text && (!parsedFp.updatedAt || (Date.now() - parsedFp.updatedAt < 7 * 86400 * 1000))) {
          fpReminderLines = String(parsedFp.text).split('\n').map(l => l.trimEnd()).filter(Boolean);
        }
      }
    } catch (_) {}
  }

  const hwRichLines = [
    `<p style="${ZALO_P}"><span style="${ZALO_RED}">📌 BÀI TẬP VỀ NHÀ BUỔI ${sNum} (${escapeHtml(resolvedClassCode)}):</span></p>`,
    homeworkMainRich,
    `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- </span><span style="${ZALO_GREEN}">Tài liệu StudentBook (${escapeHtml(courseCode)}):</span> <span style="${ZALO_TEXT}">${escapeHtml(pagesText)}</span></p>`,
    ...(studentBookUrl ? [
      `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">- </span><span style="${ZALO_GREEN}">Link StudentBook:</span> <a href="${escapeHtml(studentBookUrl)}" target="_blank" style="color: rgb(21, 168, 95); text-decoration: underline;"><span style="${ZALO_GREEN}">${escapeHtml(studentBookUrl)}</span></a></p>`
    ] : []),
    ...(checkpointReviewItems.length > 0 ? [
      `<p style="${ZALO_P}"><br></p>`,
      `<p style="${ZALO_P}"><span style="${ZALO_RED}">📝 ÔN TẬP KIỂM TRA CHECKPOINT ${cpReviewNum} (BUỔI ${sNum + 1}):</span></p>`,
      `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">Các con ôn lại kiến thức trọng tâm các buổi sau để chuẩn bị cho bài kiểm tra:</span></p>`,
      ...checkpointReviewItems.map(item => `<p style="${ZALO_P}"><span style="${ZALO_TEXT}">  • ${escapeHtml(item)}</span></p>`)
    ] : []),
    ...(fpReminderLines.length > 0 ? [
      `<p style="${ZALO_P}"><br></p>`,
      ...fpReminderLines.map((line, i) => `<p style="${ZALO_P}"><span style="${i === 0 ? ZALO_RED : ZALO_TEXT}">${escapeHtml(line)}</span></p>`)
    ] : [])
  ];
  const richHtml = hwRichLines.join('');

  const hwPlainLines = [
    `📌 BÀI TẬP VỀ NHÀ BUỔI ${sNum} (${resolvedClassCode}):`,
    homeworkMainPlain,
    `- Tài liệu StudentBook (${courseCode}): ${pagesText}`
  ];
  if (studentBookUrl) {
    hwPlainLines.push(`- Link StudentBook: ${studentBookUrl}`);
  }
  if (checkpointReviewItems.length > 0) {
    hwPlainLines.push('');
    hwPlainLines.push(`📝 ÔN TẬP KIỂM TRA CHECKPOINT ${cpReviewNum} (BUỔI ${sNum + 1}):`);
    hwPlainLines.push('Các con ôn lại kiến thức trọng tâm các buổi sau để chuẩn bị cho bài kiểm tra:');
    checkpointReviewItems.forEach(item => hwPlainLines.push(`  • ${item}`));
  }
  if (fpReminderLines.length > 0) {
    hwPlainLines.push('');
    fpReminderLines.forEach(line => hwPlainLines.push(line));
  }
  const plainText = hwPlainLines.join('\n').replace(/\n{3,}/g, '\n\n');

  return { richHtml, plainText };
}

function renderZaloHomeworkPreview() {
  const courseSel = document.getElementById('select-zalo-course');
  const sessionSel = document.getElementById('select-zalo-session');
  const classCodeInp = document.getElementById('input-zalo-class-code');
  const hwEditor = document.getElementById('zalo-homework-editor');
  const hwTextarea = document.getElementById('textarea-zalo-homework');
  if (!hwEditor && !hwTextarea) return;

  const courseCode = courseSel ? (courseSel.value || 'PTB') : 'PTB';
  const sessionNum = sessionSel ? (parseInt(sessionSel.value, 10) || 1) : 1;
  const classCode = classCodeInp ? (classCodeInp.value.trim() || courseCode) : courseCode;

  const course = allCurriculaData && allCurriculaData.courses ? allCurriculaData.courses[courseCode] : null;
  const sessionData = (course && course.sessions) ? course.sessions.find(s => Number(s.sessionNumber) === sessionNum) : null;

  const deniseInp = document.getElementById('input-zalo-homework-denise');
  const pageFromInp = document.getElementById('input-zalo-homework-page-from');
  const pageToInp = document.getElementById('input-zalo-homework-page-to');

  const { richHtml, plainText } = buildCodingHomeworkContent({
    courseCode,
    sessionNum,
    classCode,
    course,
    sessionData,
    deniseVal: deniseInp ? deniseInp.value : '',
    pageFrom: pageFromInp ? pageFromInp.value : '',
    pageTo: pageToInp ? pageToInp.value : ''
  });

  if (hwEditor) hwEditor.innerHTML = richHtml;
  if (hwTextarea) hwTextarea.value = plainText;
}

function handleHomeworkPagesInput() {
  renderZaloHomeworkPreview();

  const courseSel = document.getElementById('select-zalo-course');
  const sessionSel = document.getElementById('select-zalo-session');
  if (!courseSel || !sessionSel) return;
  const courseCode = courseSel.value;
  const sessionNum = parseInt(sessionSel.value, 10);
  const pageFromInp = document.getElementById('input-zalo-homework-page-from');
  const pageToInp = document.getElementById('input-zalo-homework-page-to');
  if (pageFromInp && pageFromInp.disabled && pageToInp && pageToInp.disabled) {
    return;
  }
  const pageFrom = pageFromInp ? pageFromInp.value.trim() : '';
  const pageTo = pageToInp ? pageToInp.value.trim() : '';

  clearTimeout(saveHwTimer);
  saveHwTimer = setTimeout(async () => {
    const studentBookPages = (pageFrom && pageTo) ? `${pageFrom}-${pageTo}` : (pageFrom || '');
    await curriculumService.saveSessionChanges(courseCode, sessionNum, {
      studentBookPageFrom: pageFrom,
      studentBookPageTo: pageTo,
      studentBookPages
    });
    const saveStatus = document.getElementById('zalo-homework-save-status');
    if (saveStatus) {
      saveStatus.textContent = 'Đã lưu số trang ✓';
      saveStatus.style.display = 'inline-block';
      setTimeout(() => { saveStatus.style.display = 'none'; }, 2000);
    }
  }, 400);
}

async function copyToClipboard(htmlContent, textContent) {
  const zaloHtml = `<html><body><!--StartFragment-->${htmlContent}<!--EndFragment--></body></html>`;
  try {
    if (navigator.clipboard && window.ClipboardItem) {
      const htmlBlob = new Blob([zaloHtml], { type: 'text/html' });
      const textBlob = new Blob([textContent], { type: 'text/plain' });
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': htmlBlob,
          'text/plain': textBlob
        })
      ]);
      return true;
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(textContent);
      return true;
    }
  } catch (err) {
    console.warn('[Clipboard] Thử sao chép fallback qua textarea:', err.message);
  }

  // Fallback qua textarea
  try {
    const ta = document.createElement('textarea');
    ta.value = textContent;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (e) {
    console.error('[Clipboard] Lỗi sao chép:', e);
    return false;
  }
}

async function copyZaloReportHandler() {
  const editor = document.getElementById('zalo-message-editor');
  const textarea = document.getElementById('textarea-zalo-message');
  if (!editor && !textarea) return;

  const htmlContent = editor ? editor.innerHTML : '';
  const textContent = ((textarea && textarea.value) ? textarea.value : (editor ? editor.innerText : '')).replace(/\n{3,}/g, '\n\n');

  const ok = await copyToClipboard(htmlContent, textContent);
  if (ok) {
    toast.success('Đã sao chép nội dung báo bài.');
    const feedback = document.getElementById('zalo-copy-feedback');
    if (feedback) {
      feedback.textContent = 'Đã sao chép nội dung báo bài!';
      feedback.style.display = 'inline-block';
      setTimeout(() => { feedback.style.display = 'none'; }, 2500);
    }
  } else {
    toast.warning('Không thể tự động sao chép. Vui lòng chọn và copy nội dung bằng Ctrl+C.');
  }
}

async function copyZaloHomeworkHandler() {
  const editor = document.getElementById('zalo-homework-editor');
  const textarea = document.getElementById('textarea-zalo-homework');
  if (!editor && !textarea) return;

  const htmlContent = editor ? editor.innerHTML : '';
  const textContent = ((textarea && textarea.value) ? textarea.value : (editor ? editor.innerText : '')).replace(/\n{3,}/g, '\n\n');

  const ok = await copyToClipboard(htmlContent, textContent);
  if (ok) {
    toast.success('Đã sao chép BTVN.');
    const feedback = document.getElementById('zalo-copy-hw-feedback');
    if (feedback) {
      feedback.textContent = 'Đã sao chép BTVN!';
      feedback.style.display = 'inline-block';
      setTimeout(() => { feedback.style.display = 'none'; }, 2500);
    }
  } else {
    toast.warning('Không thể tự động sao chép. Vui lòng chọn và copy nội dung bằng Ctrl+C.');
  }
}

async function copyZaloAllHandler() {
  const sessEditor = document.getElementById('zalo-message-editor');
  const sessTextarea = document.getElementById('textarea-zalo-message');
  const hwEditor = document.getElementById('zalo-homework-editor');
  const hwTextarea = document.getElementById('textarea-zalo-homework');

  const sessHtml = sessEditor ? sessEditor.innerHTML : '';
  const sessText = (sessTextarea && sessTextarea.value) ? sessTextarea.value : (sessEditor ? sessEditor.innerText : '');

  const hwHtml = hwEditor ? hwEditor.innerHTML : '';
  const hwText = (hwTextarea && hwTextarea.value) ? hwTextarea.value : (hwEditor ? hwEditor.innerText : '');

  const mergedHtml = hwHtml
    ? `${sessHtml}<p style="margin: 0px; line-height: 1.4;"><br></p>${hwHtml}`
    : sessHtml;

  const mergedText = (hwText
    ? `${sessText}\n\n${hwText}`
    : sessText).replace(/\n{3,}/g, '\n\n');

  const ok = await copyToClipboard(mergedHtml, mergedText);
  if (ok) {
    toast.success('Đã sao chép tất cả (Nội dung + BTVN).');
    const feedback = document.getElementById('zalo-copy-all-feedback');
    if (feedback) {
      feedback.textContent = 'Đã sao chép tất cả (Nội dung + BTVN)!';
      feedback.style.display = 'inline-block';
      setTimeout(() => { feedback.style.display = 'none'; }, 2500);
    }
  } else {
    toast.warning('Không thể tự động sao chép. Vui lòng chọn và copy nội dung bằng Ctrl+C.');
  }
}
