/**
 * Google Sheets & Drive Client cho Tiến độ Sản phẩm cuối khóa (C4K)
 * Sử dụng Google OAuth (chrome.identity) + Sheets API v4 + Drive API v3.
 */

const C4K_COURSE_CODES = [
  'SB', 'SA', 'SI',
  'GB', 'GA', 'GI',
  'PTB', 'PTA', 'PTI',
  'JSB', 'JSA', 'JSI',
  'CSB', 'CSA', 'CSI'
];

const NON_FINAL_PROJECT_C4K = new Set(['PTB', 'CSB']);
const ROBOTICS_MARKERS = ['ROB', 'PRE', 'ARM', 'SEMI', 'KIND', 'ROBOGEN', 'ROG'];
const STORAGE_KEY_FP_SHEETS = 'mindx_final_project_sheets';
const PLACEHOLDER_CLIENT_ID = 'YOUR_GOOGLE_CLIENT_ID';

export const RATING_OPTIONS = ['Chưa làm', 'Làm chưa tốt', 'Đạt', 'Tốt'];

const TRACK_PROFILES = {
  JSB: {
    trackName: 'Web Basic (HTML/CSS)',
    hints: {
      10: '[Lớp] Tìm kiếm ý tưởng, điền file theo dõi tiến độ. | [Nhà] Làm cơ bản các trang Đăng ký, Đăng nhập, Quên mật khẩu.',
      11: '[Lớp] Tìm kiếm thông tin sản phẩm cho chủ đề dự án, xây dựng trang Main. | [Nhà] Hoàn thiện trang Account và các trang liên quan.',
      12: '[Lớp] Kiểm tra Responsive (PC/Tablet/Mobile) & sửa lỗi CSS. | [Nhà] Thay nội dung/ảnh thật 100% & tinh chỉnh thẩm mỹ.',
      13: '[Lớp] Deploy GitHub Pages/Vercel, làm Slide & tập thuyết trình 3–5p. | [Nhà] Kiểm tra lại link live chuẩn bị Demo B14.'
    }
  },
  JSA: {
    trackName: 'Web Advanced (HTML/CSS/JS)',
    hints: {
      10: '[Lớp] Tìm kiếm ý tưởng, điền file theo dõi tiến độ. | [Nhà] Làm cơ bản các trang Đăng ký, Đăng nhập, Quên mật khẩu.',
      11: '[Lớp] Tìm kiếm thông tin sản phẩm cho chủ đề dự án, xây dựng trang Main + JS. | [Nhà] Hoàn thiện trang Account, các trang liên quan & tính năng JS.',
      12: '[Lớp] Kiểm thử luồng JS (≥80%), chỉnh Responsive & sửa bug. | [Nhà] Hoàn tất 100% tính năng & nội dung thật.',
      13: '[Lớp] Deploy GitHub Pages/Vercel, làm Slide & tập thuyết trình 3–5p. | [Nhà] Test lại link live chuẩn bị Demo B14.'
    }
  },
  JSI: {
    trackName: 'Web Intensive (Firebase & AI)',
    hints: {
      10: '[Lớp] Tìm kiếm ý tưởng, điền file theo dõi tiến độ. | [Nhà] Làm cơ bản trang Đăng ký, Đăng nhập, Quên mật khẩu & kết nối Firebase.',
      11: '[Lớp] Tìm kiếm thông tin sản phẩm cho chủ đề dự án, xây dựng trang Main + Firestore. | [Nhà] Hoàn thiện trang Account, các trang liên quan & AI Chatbot.',
      12: '[Lớp] Hoàn thiện ≥90% tính năng, deploy thử Firebase Hosting & sửa bug. | [Nhà] Hoàn tất 100% tính năng & kiểm tra dữ liệu thật.',
      13: '[Lớp] Nghiệm thu link Firebase Hosting, làm Slide & tập thuyết trình 3–5p. | [Nhà] Rà soát tài khoản demo & kịch bản trình bày B14.'
    }
  },
  GB: {
    trackName: 'GameMaker Basic',
    hints: {
      10: '[Lớp] Chốt ý tưởng game, tạo Sprite, Object, Room & di chuyển cơ bản. | [Nhà] Hoàn thiện map/Room chơi chính & va chạm cơ bản.',
      11: '[Lớp] Lập trình kẻ địch, bắn đạn, điểm số & thanh máu (HP). | [Nhà] Bổ sung vật phẩm/màn chơi phụ & test lỗi va chạm.',
      12: '[Lớp] Tạo Menu bắt đầu, Game Over, Victory & chèn âm thanh. | [Nhà] Cân bằng độ khó & kiểm thử toàn bộ game.',
      13: '[Lớp] Nghiệm thu, đóng gói game (.exe/.zip), làm Slide & tập thuyết trình. | [Nhà] Test lại file đóng gói chuẩn bị Demo B14.'
    }
  },
  GA: {
    trackName: 'GameMaker Advanced (GML)',
    hints: {
      10: '[Lớp] Chốt ý tưởng, vẽ Tileset, code GML di chuyển & Camera theo dõi. | [Nhà] Hoàn thiện bản đồ màn chơi & va chạm GML.',
      11: '[Lớp] Code GML kế thừa kẻ địch/vật phẩm, mảng bẫy, điểm/HP/đếm ngược. | [Nhà] Mở rộng thêm màn chơi/loại quái & sửa lỗi GML.',
      12: '[Lớp] Hoàn thiện Menu/Win/Lose, nhạc nền, hiệu ứng âm thanh & cân bằng. | [Nhà] Kiểm thử toàn diện & sửa triệt để lỗi gameplay.',
      13: '[Lớp] Đóng gói .exe/.zip, làm Slide & tập thuyết trình phản biện. | [Nhà] Test lại bản .exe & kịch bản Demo B14.'
    }
  },
  GI: {
    trackName: 'GameMaker Intensive (GX.games)',
    hints: {
      10: '[Lớp] Rà soát FSM nhân vật chính, code di chuyển/nhảy/tấn công & Camera lerp. | [Nhà] Hoàn thiện animation & va chạm chuẩn xác.',
      11: '[Lớp] Nâng cấp hệ sinh thái quái (kế thừa/AI), bẫy, HP bar & điểm số. | [Nhà] Tinh chỉnh AI quái & hoàn thiện màn chơi.',
      12: '[Lớp] Gameplay Testing, Menu/Win/Lose, âm thanh & xuất thử lên GX.games. | [Nhà] Cân bằng thông số & sửa lỗi từ bản test GX.games.',
      13: '[Lớp] Phát hành chính thức GX.games/.exe, làm Slide & tập thuyết trình. | [Nhà] Kiểm tra link GX.games sẵn sàng Demo B14.'
    }
  },
  PTA: {
    trackName: 'Python App (PyQt6)',
    hints: {
      10: '[Lớp] Chốt ý tưởng phần mềm, phác thảo giao diện (Uizard) & kế hoạch. | [Nhà] Chuẩn bị tài nguyên ảnh/icon & khung thư mục.',
      11: '[Lớp] Thiết kế các màn hình chính bằng Qt Designer & PyQt6. | [Nhà] Hoàn thiện bố cục màn hình phụ & gắn chuyển trang.',
      12: '[Lớp] Tinh chỉnh thẩm mỹ giao diện & kết nối các chức năng xử lý chính. | [Nhà] Hoàn thiện 100% tính năng & kiểm tra lỗi dữ liệu.',
      13: '[Lớp] Nghiệm thu phần mềm, làm Slide & tập thuyết trình. | [Nhà] Chạy thử lại toàn bộ luồng demo chuẩn bị cho B14.'
    }
  },
  PTI: {
    trackName: 'Python Intensive (QSS & PyInstaller)',
    hints: {
      10: '[Lớp] Chốt đề tài, thiết kế kiến trúc dữ liệu & khung giao diện PyQt6. | [Nhà] Hoàn thiện bộ màn hình & tạo style QSS cơ bản.',
      11: '[Lớp] Tinh chỉnh UX/UI bằng QSS hiện đại & kết nối luồng đọc/ghi dữ liệu. | [Nhà] Hoàn thiện các màn hình nhập/xuất dữ liệu.',
      12: '[Lớp] Hoàn chỉnh toàn bộ CRUD, xử lý trường hợp biên & kiểm soát đầu vào. | [Nhà] Kiểm thử kỹ các ca lỗi & dữ liệu mẫu.',
      13: '[Lớp] Debug triệt để, đóng gói .exe bằng PyInstaller, làm Slide & tập thuyết trình. | [Nhà] Test lại file .exe trên máy chuẩn bị Demo B14.'
    }
  },
  SB: {
    trackName: 'Scratch Basic',
    hints: {
      10: '[Lớp] Chốt ý tưởng, chọn nhân vật/phông nền & lập trình luồng chính. | [Nhà] Bổ sung nhân vật phụ & tính năng chính còn lại.',
      11: '[Lớp] Hoàn thiện tính năng chính, điểm số/thắng-thua & nắm dàn ý Slide. | [Nhà] Tạo Slide Canva & trang trí thêm cho sản phẩm.',
      12: '[Lớp] Đóng gói .sb3, hoàn thiện Slide Canva & luyện thuyết trình thử. | [Nhà] Chỉnh sửa lại sản phẩm/slide theo góp ý của thầy.',
      13: '[Lớp] Nghiệm thu sản phẩm, hoàn tất Slide & tổng duyệt thuyết trình. | [Nhà] Ôn lại lời thoại chuẩn bị Demo B14.'
    }
  },
  SA: {
    trackName: 'Scratch Advanced (My Blocks & AI)',
    hints: {
      10: '[Lớp] Chốt ý tưởng, chuẩn bị đồ họa/dữ liệu AI & khung điều khiển chính. | [Nhà] Hoàn thiện đồ họa các màn chơi & nhân vật.',
      11: '[Lớp] Lập trình List, My Blocks, tương tác AI/Webcam & sửa lỗi kỹ thuật. | [Nhà] Hoàn thiện các tính năng nâng cao còn lại.',
      12: '[Lớp] Làm Menu/Setting/Game Over, chuyển cảnh, âm thanh, thanh máu/bảng điểm. | [Nhà] Test toàn bộ màn chơi & sửa lỗi nhỏ.',
      13: '[Lớp] Nghiệm thu file .sb3, làm Slide (Canva/Slides) & tập trả lời phản biện. | [Nhà] Chạy thử lại sản phẩm & Slide chuẩn bị Demo B14.'
    }
  },
  SI: {
    trackName: 'Scratch Intensive (Phần cứng & MakeCode)',
    hints: {
      10: '[Lớp] Dựng Prototype đầu tiên, đấu nối cảm biến & code MakeCode cốt lõi. | [Nhà] Gia cố khung mô hình & ghi nhận lỗi kỹ thuật.',
      11: '[Lớp] Hoàn thiện tính năng phụ, đi dây gọn, tối ưu cơ khí & kiểm thử chéo. | [Nhà] Trang trí thẩm mỹ mô hình & tinh chỉnh code.',
      12: '[Lớp] Tổng duyệt toàn diện, sao lưu code & viết kịch bản Demo ngắn gọn. | [Nhà] Kiểm tra pin/thiết bị dự phòng & hoàn thiện Slide.',
      13: '[Lớp] Tập Demo vận hành mô hình thực tế & trả lời phản biện. | [Nhà] Lập checklist thiết bị mang theo cho Triển lãm B14.'
    }
  },
  CSA: {
    trackName: 'Data Science (Pandas & Streamlit)',
    hints: {
      10: '[Lớp] Chốt đề tài thực tiễn, đặt câu hỏi thống kê & làm quen Streamlit. | [Nhà] Tìm & tải bộ dữ liệu mở phù hợp với đề tài.',
      11: '[Lớp] Thực hiện EDA & làm sạch dữ liệu chuyên sâu với Pandas. | [Nhà] Hoàn thiện các biểu đồ phân tích trả lời câu hỏi thống kê.',
      12: '[Lớp] Huấn luyện mô hình ML dự đoán & tích hợp biểu đồ tương tác Streamlit. | [Nhà] Tinh chỉnh giao diện nhập tham số & kiểm tra kết quả.',
      13: '[Lớp] Hoàn thiện Data Storytelling, làm Slide & tập thuyết trình demo web. | [Nhà] Test lại app Streamlit chuẩn bị Demo B14.'
    }
  },
  CSI: {
    trackName: 'AI Application (CNN/LLM & Cloud)',
    hints: {
      10: '[Lớp] Chốt đề tài AI (CV/NLP/LLM), chọn stack (Keras/Gemini/Streamlit). | [Nhà] Chuẩn bị khung repo & dữ liệu/Knowledge Base ban đầu.',
      11: '[Lớp] Làm sạch dữ liệu, train CNN hoặc cấu hình Prompt/System cho LLM. | [Nhà] Tối ưu dữ liệu huấn luyện hoặc bộ câu hỏi test AI.',
      12: '[Lớp] Tinh chỉnh độ chính xác AI, xây UI Streamlit & nối luồng Inference. | [Nhà] Test kỹ các tình huống đầu vào & sửa lỗi hiển thị.',
      13: '[Lớp] Deploy lên Cloud (Streamlit Cloud/HF/Render), làm Slide & tập báo cáo. | [Nhà] Kiểm tra link Cloud & API key ổn định cho Demo B14.'
    }
  }
};

export function getTrackProfile(courseCode) {
  const code = String(courseCode || '').toUpperCase();
  return TRACK_PROFILES[code] || {
    trackName: 'Coding (C4K)',
    hints: {
      10: '[Lớp] Chốt ý tưởng, điền file theo dõi tiến độ & khởi tạo dự án.',
      11: '[Lớp] Xây dựng giao diện chính & tài nguyên cốt lõi.',
      12: '[Lớp] Hoàn thiện logic & ≥80% tính năng chính.',
      13: '[Lớp] Kiểm thử, đóng gói/deploy & tập thuyết trình chuẩn bị Demo B14.'
    }
  };
}

function getStorageArea() {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    return chrome.storage.local;
  }
  return null;
}

export async function loadSavedSheetsMap() {
  try {
    const area = getStorageArea();
    if (area) {
      const res = await area.get(STORAGE_KEY_FP_SHEETS);
      return (res && res[STORAGE_KEY_FP_SHEETS]) || {};
    }
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY_FP_SHEETS);
      return raw ? JSON.parse(raw) : {};
    }
  } catch (_) {}
  return {};
}

async function persistSavedSheetsMap(map) {
  try {
    const area = getStorageArea();
    if (area) {
      await area.set({ [STORAGE_KEY_FP_SHEETS]: map });
    } else if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_FP_SHEETS, JSON.stringify(map));
    }
  } catch (_) {}
}

export async function saveClassSheetMeta(classCode, meta) {
  if (!classCode) return;
  const map = await loadSavedSheetsMap();
  if (!meta) {
    delete map[classCode];
  } else {
    map[classCode] = meta;
  }
  await persistSavedSheetsMap(map);
}

export async function getClassSheetMeta(classCode) {
  if (!classCode) return null;
  const map = await loadSavedSheetsMap();
  return map[classCode] || null;
}

export function getClassCodeFromClass(cls) {
  if (!cls) return '';
  return String(cls.classCode || cls.code || (cls.title ? cls.title.split('—')[0].trim() : '') || '').trim();
}

export function extractC4KCourseCode(cls) {
  const classCode = getClassCodeFromClass(cls).toUpperCase();
  const courseName = String((cls && cls.courseName) || '').toUpperCase();
  const combined = `${classCode} ${courseName}`;

  for (const marker of ROBOTICS_MARKERS) {
    if (new RegExp(`(^|[^A-Z])${marker}`, 'i').test(classCode)) {
      return null;
    }
  }

  for (const code of C4K_COURSE_CODES) {
    if (new RegExp(`(^|[^A-Z])${code}([0-9]|[^A-Z]|$)`, 'i').test(combined)) {
      return code;
    }
  }

  if (classCode.includes('C4K') || classCode.includes('COD')) {
    return 'C4K';
  }
  return null;
}

/**
 * Kiểm tra điều kiện mở khóa Tab Sản phẩm cuối khóa:
 * - Lớp thuộc khối Coding (C4K)
 * - Buổi học từ Buổi 10 đến Buổi 14
 */
export function checkFinalProjectEligibility(cls, session) {
  const classCode = getClassCodeFromClass(cls);
  const courseCode = extractC4KCourseCode(cls);
  const sessionNumber = session && session.sessionNumber != null
    ? parseInt(session.sessionNumber, 10)
    : null;

  const isSupply = Boolean(cls && cls.isSupply);
  const isOtherTeacher = Boolean(cls && (cls.isOtherTeacherClass || (cls.isLec === false && !isSupply)));
  const isC4K = Boolean(courseCode) && !NON_FINAL_PROJECT_C4K.has(courseCode) && !isSupply && !isOtherTeacher;
  const isTargetSession = Number.isFinite(sessionNumber) && sessionNumber >= 10 && sessionNumber <= 14;

  let reason = '';
  if (!classCode) {
    reason = 'Chưa chọn lớp và buổi học.';
  } else if (isSupply || isOtherTeacher) {
    reason = `Lớp ${classCode} không phải lớp chủ nhiệm (LEC) của bạn — giáo viên chủ nhiệm phụ trách sản phẩm cuối khóa.`;
  } else if (!courseCode) {
    reason = `Lớp ${classCode} không thuộc khối Coding (C4K).`;
  } else if (NON_FINAL_PROJECT_C4K.has(courseCode)) {
    reason = `Khóa ${courseCode} học kiến thức nền tảng ở Buổi 10–13, không làm sản phẩm cuối khóa.`;
  } else if (!Number.isFinite(sessionNumber)) {
    reason = 'Chưa chọn buổi học cụ thể.';
  } else if (!isTargetSession) {
    reason = `Tiến độ Sản phẩm cuối khóa C4K áp dụng từ Buổi 10 đến Buổi 14 (hiện tại: Buổi ${sessionNumber}).`;
  }

  return {
    eligible: isC4K && isTargetSession,
    classCode,
    courseCode,
    sessionNumber,
    reason
  };
}

/**
 * Phân tích tiến độ buổi học hiện tại của 1 lớp C4K từ danh sách sessions.
 * Trả về { isC4K, courseCode, classCode, currentSession, isAtLeast10, isAtLeast6, targetSessionObj }.
 */
export function analyzeClassSessionProgress(cls, sessions = [], minSession = 10) {
  const classCode = getClassCodeFromClass(cls);
  const courseCode = extractC4KCourseCode(cls);
  if (cls && (cls.isSupply || cls.isOtherTeacherClass || cls.isLec === false)) {
    return { isC4K: false, courseCode: null, classCode, currentSession: 0, isAtLeast10: false, targetSessionObj: null };
  }
  if (!courseCode || NON_FINAL_PROJECT_C4K.has(courseCode)) {
    return { isC4K: false, courseCode: null, classCode, currentSession: 0, isAtLeast10: false, targetSessionObj: null };
  }

  let currentSession = 0;
  let targetSessionObj = null;

  if (Array.isArray(sessions) && sessions.length > 0) {
    const sorted = [...sessions].sort((a, b) => (Number(a.sessionNumber) || 0) - (Number(b.sessionNumber) || 0));

    // Giống hệt classes.js: buổi nào có isAvailable !== false là buổi đã diễn ra / có thể chọn & nhận xét
    for (const s of sorted) {
      const sNum = parseInt(s.sessionNumber, 10);
      if (!Number.isFinite(sNum)) continue;
      if (s.isAvailable !== false) {
        if (sNum >= currentSession) {
          currentSession = sNum;
          targetSessionObj = s;
        }
      }
    }
  } else if (cls && cls.currentSession != null) {
    const parsed = parseInt(cls.currentSession, 10);
    if (Number.isFinite(parsed)) currentSession = parsed;
  }

  return {
    isC4K: true,
    courseCode,
    classCode,
    currentSession,
    isAtLeast10: currentSession >= minSession,
    targetSessionObj
  };
}

/**
 * Chuẩn hóa tên Sheet Tab hợp lệ cho Google Sheets (tối đa 100 ký tự, không chứa ký tự cấm)
 */
export function sanitizeSheetTabName(name, usedNames = new Set()) {
  let base = String(name || 'HocVien')
    .replace(/[:\\/?*\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) base = 'HocVien';
  if (base.length > 90) base = base.slice(0, 90).trim();

  let candidate = base;
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${base} (${counter++})`;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

export function isOAuthConfigured() {
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function') {
      const manifest = chrome.runtime.getManifest();
      const clientId = manifest && manifest.oauth2 && manifest.oauth2.client_id;
      return Boolean(clientId && !clientId.includes(PLACEHOLDER_CLIENT_ID));
    }
  } catch (_) {}
  return false;
}

export function getGoogleAuthToken(interactive = true) {
  return new Promise((resolve, reject) => {
    if (typeof chrome === 'undefined' || !chrome.identity || typeof chrome.identity.getAuthToken !== 'function') {
      reject(new Error('Trình duyệt chưa hỗ trợ chrome.identity (chỉ chạy trong Chrome Extension).'));
      return;
    }
    if (!isOAuthConfigured()) {
      reject(new Error('Chưa cấu hình Google OAuth Client ID trong manifest.json (đang là YOUR_GOOGLE_CLIENT_ID).'));
      return;
    }

    chrome.identity.getAuthToken({ interactive, scopes: ['https://www.googleapis.com/auth/drive.file'] }, (token) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message || 'Không thể xác thực Google.'));
        return;
      }
      if (!token) {
        reject(new Error('Chưa đăng nhập tài khoản Google.'));
        return;
      }
      resolve(token);
    });
  });
}

export async function checkGoogleAuthStatus() {
  if (!isOAuthConfigured()) {
    return { configured: false, connected: false };
  }
  try {
    const token = await getGoogleAuthToken(false);
    return { configured: true, connected: Boolean(token) };
  } catch (_) {
    return { configured: true, connected: false };
  }
}

export async function disconnectGoogleAuth() {
  if (typeof chrome === 'undefined' || !chrome.identity) return;
  try {
    const token = await getGoogleAuthToken(false);
    if (token) {
      await new Promise((resolve) => {
        chrome.identity.removeCachedAuthToken({ token }, () => resolve());
      });
      await fetch(`https://accounts.google.com/o/oauth2/revoke?token=${encodeURIComponent(token)}`).catch(() => {});
    }
  } catch (_) {}
}

async function googleApiFetch(url, token, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  if (!res.ok) {
    let msg = `Google API HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      if (errJson && errJson.error && errJson.error.message) {
        msg = errJson.error.message;
      }
    } catch (_) {}
    throw new Error(msg);
  }
  return res.json();
}

function splitClassAndHomeHint(rawHint) {
  const str = String(rawHint || '').trim();
  if (!str) return { inClass: '', atHome: '' };
  const parts = str.split('|').map(p => p.trim());
  const clean = (s, prefix) => s.replace(new RegExp(`^\\[${prefix}\\]\\s*`, 'i'), '').trim();
  if (parts.length >= 2) {
    return {
      inClass: clean(parts[0], 'Lớp'),
      atHome: clean(parts.slice(1).join(' | '), 'Nhà')
    };
  }
  return { inClass: clean(str, 'Lớp'), atHome: '' };
}

function buildStudentSheetRows(studentName, startSession, endSession, trackProfile = null) {
  const profile = trackProfile || getTrackProfile('');
  const rows = [];
  // Row 1 (index 0): Chủ đề
  rows.push(['Chủ đề:', '', '', '', '', '']);
  // Row 2 (index 1): Header Lý do & Đánh giá khả thi
  rows.push(['Lý do chọn đề tài', '', '', '', 'Đánh giá mức độ khả thi', '']);
  // Rows 3-6 (index 2-5): Nội dung Lý do & Khả thi
  for (let i = 0; i < 4; i++) {
    rows.push(['', '', '', '', '', '']);
  }
  // Row 7 (index 6): Tính năng nổi bật / Tham khảo / Của mình / Kết luận
  rows.push(['Tính năng nổi bật', 'Web / Sản phẩm tham khảo', 'Sản phẩm của mình', '', 'Kết luận', '']);
  // Rows 8-19 (index 7-18)
  for (let i = 0; i < 12; i++) {
    rows.push(['', '', '', '', '', '']);
  }
  // Row 20 (index 19): Link sản phẩm / Source code
  rows.push(['Link sản phẩm / Code:', '', '', '', '', '']);
  // Row 21 (index 20): Khoảng trống
  rows.push(['', '', '', '', '', '']);
  // Row 22 (index 21): Các trang / Phần cơ bản
  rows.push(['Các trang / Phần cơ bản', 'Các tính năng sẽ xây dựng trong phần này', '', '', 'Đánh giá', '']);
  // Rows 23-38 (index 22-37): 16 dòng tính năng
  for (let i = 0; i < 16; i++) {
    rows.push(['', '', '', '', 'Chưa làm', '']);
  }
  // Row 39: Khoảng trống
  rows.push(['', '', '', '', '', '']);
  // Row 40 (index 39): Tiến độ 4 buổi (B10-B13)
  rows.push([`Tiến độ Sản phẩm cuối khóa (${profile.trackName})`, '', '', '', '', '']);
  // Row 41 (index 40): Header Timeline tách 2 khung riêng biệt: Làm tại lớp & Làm ở nhà
  rows.push(['Buổi học', 'Làm tại lớp', 'Làm ở nhà (1 tuần)', '', 'Đánh giá', 'Ghi chú / Lỗi cần sửa']);

  // Rows 42+ (index 41+): Buổi startSession -> endSession
  const sStart = Math.max(10, parseInt(startSession, 10) || 10);
  const sEnd = Math.max(sStart, parseInt(endSession, 10) || 13);
  for (let s = sStart; s <= sEnd; s++) {
    const rawHint = (profile.hints && profile.hints[s]) || '';
    const { inClass, atHome } = splitClassAndHomeHint(rawHint);
    rows.push([`Buổi ${s}`, inClass, atHome, '', 'Chưa làm', '']);
  }
  return rows;
}

function buildStudentSheetFormattingRequests(sheetId, startSession, endSession) {
  const sStart = Math.max(1, parseInt(startSession, 10) || 10);
  const sEnd = Math.max(sStart, parseInt(endSession, 10) || 14);
  const totalSessions = sEnd - sStart + 1;
  const requests = [];

  const addColor = (r1, r2, c1, c2, bgRgb, bold = false, fgRgb = { red: 0.05, green: 0.09, blue: 0.16 }, align = 'LEFT') => {
    requests.push({
      repeatCell: {
        range: { sheetId, startRowIndex: r1, endRowIndex: r2, startColumnIndex: c1, endColumnIndex: c2 },
        cell: {
          userEnteredFormat: {
            backgroundColor: bgRgb,
            horizontalAlignment: align,
            verticalAlignment: 'MIDDLE',
            wrapStrategy: 'WRAP',
            textFormat: { bold, foregroundColor: fgRgb, fontSize: 10 }
          }
        },
        fields: 'userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,wrapStrategy,textFormat)'
      }
    });
  };

  // Merge các vùng giống mẫu PVT-JSI19
  const merges = [
    [0, 1, 1, 6],   // Chủ đề value
    [1, 2, 0, 4],   // Lý do chọn đề tài header
    [1, 2, 4, 6],   // Đánh giá khả thi header
    [2, 6, 0, 4],   // Lý do content
    [2, 6, 4, 6],   // Khả thi content
    [6, 7, 2, 4],   // Sản phẩm của mình header
    [6, 7, 4, 6],   // Kết luận header
    [19, 20, 1, 6], // Link sản phẩm / Code value
    [21, 22, 1, 4], // Các tính năng header
    [21, 22, 4, 6], // Đánh giá tính năng header
    [39, 40, 0, 6], // Tiến độ hàng tuần banner
    [40, 41, 2, 4]  // Làm ở nhà header (C:D), giữ cột B riêng cho Làm tại lớp
  ];
  for (let r = 7; r < 19; r++) {
    merges.push([r, r + 1, 2, 4]); // Sản phẩm của mình từng dòng
    merges.push([r, r + 1, 4, 6]); // Kết luận từng dòng
  }
  for (let r = 22; r < 38; r++) {
    merges.push([r, r + 1, 1, 4]);
    merges.push([r, r + 1, 4, 6]); // Đánh giá từng dòng
  }
  for (let r = 41; r < 41 + totalSessions; r++) {
    merges.push([r, r + 1, 2, 4]); // Khung Làm ở nhà (C:D), cột B riêng cho Làm tại lớp
  }

  for (const [r1, r2, c1, c2] of merges) {
    requests.push({
      mergeCells: {
        range: { sheetId, startRowIndex: r1, endRowIndex: r2, startColumnIndex: c1, endColumnIndex: c2 },
        mergeType: 'MERGE_ALL'
      }
    });
  }

  // Màu sắc header theo mẫu
  addColor(0, 1, 0, 6, { red: 0.98, green: 0.85, blue: 0.85 }, true, { red: 0.85, green: 0.12, blue: 0.15 }, 'CENTER');
  addColor(1, 2, 0, 6, { red: 0.97, green: 0.98, blue: 0.99 }, true);
  addColor(6, 7, 0, 6, { red: 0.95, green: 0.96, blue: 0.98 }, true, { red: 0.05, green: 0.09, blue: 0.16 }, 'CENTER');
  addColor(19, 20, 0, 1, { red: 0.93, green: 0.95, blue: 0.98 }, true, { red: 0.08, green: 0.22, blue: 0.48 });
  addColor(21, 22, 0, 6, { red: 0.08, green: 0.22, blue: 0.48 }, true, { red: 1, green: 1, blue: 1 });
  addColor(39, 40, 0, 6, { red: 0.12, green: 0.35, blue: 0.16 }, true, { red: 1, green: 1, blue: 1 }, 'CENTER');
  addColor(40, 41, 0, 6, { red: 0.22, green: 0.46, blue: 0.24 }, true, { red: 1, green: 1, blue: 1 });

  // Tô màu các dòng Timeline (xanh lá nhạt -> đậm, 2 buổi cuối đỏ cảnh báo)
  for (let i = 0; i < totalSessions; i++) {
    const r = 41 + i;
    const isFinal = i >= totalSessions - 2 && totalSessions >= 3;
    const bg = isFinal
      ? { red: 0.99, green: 0.85, blue: 0.85 }
      : (i % 2 === 0 ? { red: 0.88, green: 0.95, blue: 0.85 } : { red: 0.80, green: 0.92, blue: 0.77 });
    addColor(r, r + 1, 0, 6, bg, i === 0);
  }

  // Dropdown đánh giá cho bảng tính năng (E23:E38) và timeline (E42:E...)
  const validationRule = {
    condition: {
      type: 'ONE_OF_LIST',
      values: RATING_OPTIONS.map(v => ({ userEnteredValue: v }))
    },
    showCustomUi: true,
    strict: false
  };
  requests.push({
    setDataValidation: {
      range: { sheetId, startRowIndex: 22, endRowIndex: 38, startColumnIndex: 4, endColumnIndex: 5 },
      rule: validationRule
    }
  });
  requests.push({
    setDataValidation: {
      range: { sheetId, startRowIndex: 41, endRowIndex: 41 + totalSessions, startColumnIndex: 4, endColumnIndex: 5 },
      rule: validationRule
    }
  });

  // Viền bảng rõ ràng cho 4 khu vực nhập liệu của học viên
  const borderStyle = { style: 'SOLID', color: { red: 0.78, green: 0.82, blue: 0.87 } };
  const innerStyle = { style: 'SOLID', color: { red: 0.88, green: 0.90, blue: 0.94 } };
  [
    [0, 6],
    [6, 20],
    [21, 38],
    [39, 41 + totalSessions]
  ].forEach(([r1, r2]) => {
    requests.push({
      updateBorders: {
        range: { sheetId, startRowIndex: r1, endRowIndex: r2, startColumnIndex: 0, endColumnIndex: 6 },
        top: borderStyle,
        bottom: borderStyle,
        left: borderStyle,
        right: borderStyle,
        innerHorizontal: innerStyle,
        innerVertical: innerStyle
      }
    });
  });

  // Chiều cao dòng Timeline rộng rãi cho 2 khung Làm tại lớp & Làm ở nhà
  requests.push({
    updateDimensionProperties: {
      range: { sheetId, dimension: 'ROWS', startIndex: 41, endIndex: 41 + totalSessions },
      properties: { pixelSize: 48 },
      fields: 'pixelSize'
    }
  });

  // Độ rộng cột
  const widths = [120, 260, 175, 165, 130, 190];
  widths.forEach((pixelSize, idx) => {
    requests.push({
      updateDimensionProperties: {
        range: { sheetId, dimension: 'COLUMNS', startIndex: idx, endIndex: idx + 1 },
        properties: { pixelSize },
        fields: 'pixelSize'
      }
    });
  });

  return requests;
}

/**
 * Tạo Google Sheet cho 1 lớp C4K trên Drive của giáo viên
 */
export async function createFinalProjectSpreadsheet({
  classCode,
  students = [],
  startSession = 10,
  endSession = 13,
  shareRole = 'writer'
}) {
  if (!classCode) throw new Error('Thiếu mã lớp.');
  if (!Array.isArray(students) || students.length === 0) {
    throw new Error('Danh sách học viên trống. Vui lòng đồng bộ danh sách học viên trước.');
  }

  const token = await getGoogleAuthToken(true);
  // Đảm bảo 1 lớp chỉ có 1 Sheet duy nhất: xóa Sheet cũ trên Drive nếu đã tồn tại
  const prevMeta = await getClassSheetMeta(classCode);
  if (prevMeta && prevMeta.spreadsheetId) {
    await deleteGoogleDriveFile(prevMeta.spreadsheetId, { token }).catch(() => {});
  }

  const sStart = 10;
  const sEnd = 13;
  const totalSessions = sEnd - sStart + 1;
  const detectedCourse = extractC4KCourseCode({ classCode }) || '';
  const trackProfile = getTrackProfile(detectedCourse);

  const usedNames = new Set(['tong_quan_lop']);
  const studentTabs = students.map((st, idx) => {
    const rawName = st.name || st.studentName || `Học viên ${idx + 1}`;
    return {
      studentId: st.id || '',
      studentName: rawName,
      tabName: sanitizeSheetTabName(rawName, usedNames)
    };
  });

  // 1. Tạo Spreadsheet với Tab Tong_Quan_Lop + N Tab học viên
  const title = `${classCode} - Sản phẩm cuối khóa`;
  const createPayload = {
    properties: { title, locale: 'en_US' },
    sheets: [
      {
        properties: {
          sheetId: 0,
          title: 'Tong_Quan_Lop',
          gridProperties: { frozenRowCount: 5 }
        }
      },
      ...studentTabs.map((t, i) => ({
        properties: {
          sheetId: i + 1,
          title: t.tabName
        }
      }))
    ]
  };

  const created = await googleApiFetch(
    'https://sheets.googleapis.com/v4/spreadsheets',
    token,
    { method: 'POST', body: JSON.stringify(createPayload) }
  );

  const spreadsheetId = created.spreadsheetId;
  const spreadsheetUrl = created.spreadsheetUrl;

  // 2. Điền dữ liệu & công thức cho Tong_Quan_Lop (12 cột: B10-B13 + Mảng + Link sản phẩm) + từng Tab học viên
  const firstDataRow = 6;
  const lastDataRow = 5 + studentTabs.length;
  const createdDateStr = new Date().toLocaleDateString('vi-VN');

  const overviewRows = [
    [`BÁO CÁO TIẾN ĐỘ SẢN PHẨM CUỐI KHÓA — LỚP ${classCode}`, '', '', '', '', '', '', '', '', '', '', ''],
    [
      `Mảng: ${trackProfile.trackName}`, '',
      `Giai đoạn: Buổi ${sStart} → Buổi ${sEnd}`, '',
      `Ngày tạo: ${createdDateStr}`, '',
      `Sĩ số: ${studentTabs.length} học viên`, '',
      `="TB lớp: "&TEXT(IFERROR(AVERAGE(J${firstDataRow}:J${lastDataRow}),0),"0%")`, '', '', ''
    ],
    [
      `="Đạt: "&COUNTIF(K${firstDataRow}:K${lastDataRow},"Đạt")&" bạn"`, '',
      `="Cần đôn đốc: "&COUNTIF(K${firstDataRow}:K${lastDataRow},"Cần đôn đốc")&" bạn"`, '',
      `="Chưa làm: "&COUNTIF(K${firstDataRow}:K${lastDataRow},"Chưa làm")&" bạn"`, '',
      `=IF(COUNTIF(K${firstDataRow}:K${lastDataRow},"Đạt")=COUNTA(B${firstDataRow}:B${lastDataRow}),"Đạt 100% tiến độ","Cần đôn đốc nhắc nhở")`, '', '', '', '', ''
    ],
    ['', '', '', '', '', '', '', '', '', '', '', ''],
    ['STT', 'Họ và tên học viên', 'Mảng / Công cụ', 'Tên đề tài', 'Link sản phẩm / Code', 'B10', 'B11', 'B12', 'B13', '% Hoàn thành', 'Trạng thái', 'Tab chi tiết']
  ];

  studentTabs.forEach((t, idx) => {
    const escapedTab = t.tabName.replace(/'/g, "''");
    const rowNum = firstDataRow + idx;
    const topicFormula = `=IF(COUNTA('${escapedTab}'!B1)=0, "(Chưa nhập)", '${escapedTab}'!B1)`;
    const linkFormula = `=IF(COUNTA('${escapedTab}'!B20)=0, "(Chưa nộp)", '${escapedTab}'!B20)`;
    const b10Formula = `='${escapedTab}'!E42`;
    const b11Formula = `='${escapedTab}'!E43`;
    const b12Formula = `='${escapedTab}'!E44`;
    const b13Formula = `='${escapedTab}'!E45`;
    const pctFormula = `=(COUNTIF(F${rowNum}:I${rowNum},"Đạt")+COUNTIF(F${rowNum}:I${rowNum},"Tốt"))/4`;
    const statusFormula = `=IF(COUNTA('${escapedTab}'!B1)=0,"Chưa làm",IF(COUNTIF(F${rowNum}:I${rowNum},"Làm chưa tốt")>0,"Cần đôn đốc",IF((COUNTIF(F${rowNum}:I${rowNum},"Đạt")+COUNTIF(F${rowNum}:I${rowNum},"Tốt"))=0,"Chưa làm","Đạt")))`;
    overviewRows.push([
      idx + 1,
      t.studentName,
      trackProfile.trackName,
      topicFormula,
      linkFormula,
      b10Formula,
      b11Formula,
      b12Formula,
      b13Formula,
      pctFormula,
      statusFormula,
      `=HYPERLINK("#gid=${idx + 1}", "Mở Tab →")`
    ]);
  });

  const valueData = [
    { range: `'Tong_Quan_Lop'!A1`, values: overviewRows },
    ...studentTabs.map(t => ({
      range: `'${t.tabName.replace(/'/g, "''")}'!A1`,
      values: buildStudentSheetRows(t.studentName, sStart, sEnd, trackProfile)
    }))
  ];

  await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: valueData
      })
    }
  );

  // 3. Áp dụng định dạng chuyên nghiệp cho Tong_Quan_Lop (12 cột) & các Tab học viên
  const requests = [
    { mergeCells: { range: { sheetId: 0, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 12 }, mergeType: 'MERGE_ALL' } },
    { mergeCells: { range: { sheetId: 0, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 2 }, mergeType: 'MERGE_ALL' } },
    { mergeCells: { range: { sheetId: 0, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 2, endColumnIndex: 4 }, mergeType: 'MERGE_ALL' } },
    { mergeCells: { range: { sheetId: 0, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 4, endColumnIndex: 6 }, mergeType: 'MERGE_ALL' } },
    { mergeCells: { range: { sheetId: 0, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 6, endColumnIndex: 8 }, mergeType: 'MERGE_ALL' } },
    { mergeCells: { range: { sheetId: 0, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 8, endColumnIndex: 12 }, mergeType: 'MERGE_ALL' } },
    { mergeCells: { range: { sheetId: 0, startRowIndex: 2, endRowIndex: 3, startColumnIndex: 0, endColumnIndex: 2 }, mergeType: 'MERGE_ALL' } },
    { mergeCells: { range: { sheetId: 0, startRowIndex: 2, endRowIndex: 3, startColumnIndex: 2, endColumnIndex: 4 }, mergeType: 'MERGE_ALL' } },
    { mergeCells: { range: { sheetId: 0, startRowIndex: 2, endRowIndex: 3, startColumnIndex: 4, endColumnIndex: 6 }, mergeType: 'MERGE_ALL' } },
    { mergeCells: { range: { sheetId: 0, startRowIndex: 2, endRowIndex: 3, startColumnIndex: 6, endColumnIndex: 12 }, mergeType: 'MERGE_ALL' } },
    // Row 1 Banner
    {
      repeatCell: {
        range: { sheetId: 0, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 12 },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.06, green: 0.18, blue: 0.37 },
            horizontalAlignment: 'CENTER',
            verticalAlignment: 'MIDDLE',
            textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 }, fontSize: 13 }
          }
        },
        fields: 'userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,textFormat)'
      }
    },
    // Row 2 Info bar
    {
      repeatCell: {
        range: { sheetId: 0, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 12 },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.95, green: 0.96, blue: 0.98 },
            horizontalAlignment: 'CENTER',
            verticalAlignment: 'MIDDLE',
            textFormat: { bold: true, foregroundColor: { red: 0.12, green: 0.16, blue: 0.23 }, fontSize: 10 }
          }
        },
        fields: 'userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,textFormat)'
      }
    },
    // Row 3 KPI Cards
    {
      repeatCell: {
        range: { sheetId: 0, startRowIndex: 2, endRowIndex: 3, startColumnIndex: 0, endColumnIndex: 2 },
        cell: { userEnteredFormat: { backgroundColor: { red: 0.86, green: 0.99, blue: 0.91 }, horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE', textFormat: { bold: true, foregroundColor: { red: 0.09, green: 0.40, blue: 0.20 }, fontSize: 10 } } },
        fields: 'userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,textFormat)'
      }
    },
    {
      repeatCell: {
        range: { sheetId: 0, startRowIndex: 2, endRowIndex: 3, startColumnIndex: 2, endColumnIndex: 4 },
        cell: { userEnteredFormat: { backgroundColor: { red: 1, green: 0.95, blue: 0.78 }, horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE', textFormat: { bold: true, foregroundColor: { red: 0.57, green: 0.25, blue: 0.05 }, fontSize: 10 } } },
        fields: 'userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,textFormat)'
      }
    },
    {
      repeatCell: {
        range: { sheetId: 0, startRowIndex: 2, endRowIndex: 3, startColumnIndex: 4, endColumnIndex: 6 },
        cell: { userEnteredFormat: { backgroundColor: { red: 1, green: 0.89, blue: 0.89 }, horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE', textFormat: { bold: true, foregroundColor: { red: 0.60, green: 0.11, blue: 0.11 }, fontSize: 10 } } },
        fields: 'userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,textFormat)'
      }
    },
    {
      repeatCell: {
        range: { sheetId: 0, startRowIndex: 2, endRowIndex: 3, startColumnIndex: 6, endColumnIndex: 12 },
        cell: { userEnteredFormat: { backgroundColor: { red: 0.93, green: 0.95, blue: 0.98 }, horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE', textFormat: { bold: true, foregroundColor: { red: 0.12, green: 0.23, blue: 0.54 }, fontSize: 10 } } },
        fields: 'userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,textFormat)'
      }
    },
    // Row 5 Table Header
    {
      repeatCell: {
        range: { sheetId: 0, startRowIndex: 4, endRowIndex: 5, startColumnIndex: 0, endColumnIndex: 12 },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.12, green: 0.16, blue: 0.23 },
            horizontalAlignment: 'CENTER',
            verticalAlignment: 'MIDDLE',
            textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 }, fontSize: 10 }
          }
        },
        fields: 'userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,textFormat)'
      }
    },
    // Căn giữa & format % cho bảng dữ liệu
    {
      repeatCell: {
        range: { sheetId: 0, startRowIndex: 5, endRowIndex: lastDataRow, startColumnIndex: 0, endColumnIndex: 12 },
        cell: {
          userEnteredFormat: {
            verticalAlignment: 'MIDDLE',
            wrapStrategy: 'WRAP',
            textFormat: { fontSize: 10 }
          }
        },
        fields: 'userEnteredFormat(verticalAlignment,wrapStrategy,textFormat)'
      }
    },
    {
      repeatCell: {
        range: { sheetId: 0, startRowIndex: 5, endRowIndex: lastDataRow, startColumnIndex: 0, endColumnIndex: 1 },
        cell: { userEnteredFormat: { horizontalAlignment: 'CENTER' } },
        fields: 'userEnteredFormat.horizontalAlignment'
      }
    },
    {
      repeatCell: {
        range: { sheetId: 0, startRowIndex: 5, endRowIndex: lastDataRow, startColumnIndex: 5, endColumnIndex: 12 },
        cell: { userEnteredFormat: { horizontalAlignment: 'CENTER' } },
        fields: 'userEnteredFormat.horizontalAlignment'
      }
    },
    {
      repeatCell: {
        range: { sheetId: 0, startRowIndex: 5, endRowIndex: lastDataRow, startColumnIndex: 9, endColumnIndex: 10 },
        cell: { userEnteredFormat: { numberFormat: { type: 'PERCENT', pattern: '0%' } } },
        fields: 'userEnteredFormat.numberFormat'
      }
    },
    // Viền mảnh cho toàn bộ bảng
    {
      updateBorders: {
        range: { sheetId: 0, startRowIndex: 4, endRowIndex: lastDataRow, startColumnIndex: 0, endColumnIndex: 12 },
        top: { style: 'SOLID', color: { red: 0.80, green: 0.83, blue: 0.88 } },
        bottom: { style: 'SOLID', color: { red: 0.80, green: 0.83, blue: 0.88 } },
        left: { style: 'SOLID', color: { red: 0.80, green: 0.83, blue: 0.88 } },
        right: { style: 'SOLID', color: { red: 0.80, green: 0.83, blue: 0.88 } },
        innerHorizontal: { style: 'SOLID', color: { red: 0.89, green: 0.91, blue: 0.94 } },
        innerVertical: { style: 'SOLID', color: { red: 0.89, green: 0.91, blue: 0.94 } }
      }
    },
    // Chiều cao dòng Banner / Info / KPI / Header
    { updateDimensionProperties: { range: { sheetId: 0, dimension: 'ROWS', startIndex: 0, endIndex: 1 }, properties: { pixelSize: 40 }, fields: 'pixelSize' } },
    { updateDimensionProperties: { range: { sheetId: 0, dimension: 'ROWS', startIndex: 1, endIndex: 3 }, properties: { pixelSize: 28 }, fields: 'pixelSize' } },
    { updateDimensionProperties: { range: { sheetId: 0, dimension: 'ROWS', startIndex: 3, endIndex: 4 }, properties: { pixelSize: 10 }, fields: 'pixelSize' } },
    { updateDimensionProperties: { range: { sheetId: 0, dimension: 'ROWS', startIndex: 4, endIndex: 5 }, properties: { pixelSize: 34 }, fields: 'pixelSize' } },
    { updateDimensionProperties: { range: { sheetId: 0, dimension: 'ROWS', startIndex: 5, endIndex: lastDataRow }, properties: { pixelSize: 28 }, fields: 'pixelSize' } },
    // Độ rộng 12 cột Tong_Quan_Lop
    ...[50, 180, 145, 220, 190, 95, 95, 95, 95, 105, 120, 110].map((pixelSize, idx) => ({
      updateDimensionProperties: {
        range: { sheetId: 0, dimension: 'COLUMNS', startIndex: idx, endIndex: idx + 1 },
        properties: { pixelSize },
        fields: 'pixelSize'
      }
    })),
    {
      addConditionalFormatRule: {
        rule: {
          ranges: [
            { sheetId: 0, startRowIndex: 5, endRowIndex: lastDataRow, startColumnIndex: 5, endColumnIndex: 9 },
            { sheetId: 0, startRowIndex: 5, endRowIndex: lastDataRow, startColumnIndex: 10, endColumnIndex: 11 }
          ],
          booleanRule: {
            condition: { type: 'TEXT_EQ', values: [{ userEnteredValue: 'Chưa làm' }] },
            format: { backgroundColor: { red: 0.99, green: 0.85, blue: 0.85 }, textFormat: { bold: true, foregroundColor: { red: 0.78, green: 0.12, blue: 0.12 } } }
          }
        },
        index: 0
      }
    },
    {
      addConditionalFormatRule: {
        rule: {
          ranges: [
            { sheetId: 0, startRowIndex: 5, endRowIndex: lastDataRow, startColumnIndex: 5, endColumnIndex: 9 },
            { sheetId: 0, startRowIndex: 5, endRowIndex: lastDataRow, startColumnIndex: 10, endColumnIndex: 11 }
          ],
          booleanRule: {
            condition: { type: 'TEXT_EQ', values: [{ userEnteredValue: 'Làm chưa tốt' }] },
            format: { backgroundColor: { red: 1, green: 0.95, blue: 0.78 }, textFormat: { bold: true, foregroundColor: { red: 0.68, green: 0.42, blue: 0.02 } } }
          }
        },
        index: 1
      }
    },
    {
      addConditionalFormatRule: {
        rule: {
          ranges: [
            { sheetId: 0, startRowIndex: 5, endRowIndex: lastDataRow, startColumnIndex: 5, endColumnIndex: 9 },
            { sheetId: 0, startRowIndex: 5, endRowIndex: lastDataRow, startColumnIndex: 10, endColumnIndex: 11 }
          ],
          booleanRule: {
            condition: { type: 'TEXT_EQ', values: [{ userEnteredValue: 'Cần đôn đốc' }] },
            format: { backgroundColor: { red: 1, green: 0.95, blue: 0.78 }, textFormat: { bold: true, foregroundColor: { red: 0.68, green: 0.42, blue: 0.02 } } }
          }
        },
        index: 2
      }
    },
    {
      addConditionalFormatRule: {
        rule: {
          ranges: [
            { sheetId: 0, startRowIndex: 5, endRowIndex: lastDataRow, startColumnIndex: 5, endColumnIndex: 9 },
            { sheetId: 0, startRowIndex: 5, endRowIndex: lastDataRow, startColumnIndex: 10, endColumnIndex: 11 }
          ],
          booleanRule: {
            condition: { type: 'TEXT_EQ', values: [{ userEnteredValue: 'Đạt' }] },
            format: { backgroundColor: { red: 0.84, green: 0.96, blue: 0.88 }, textFormat: { bold: true, foregroundColor: { red: 0.05, green: 0.50, blue: 0.25 } } }
          }
        },
        index: 3
      }
    },
    // Khóa bảo vệ Tab đầu tiên (Tong_Quan_Lop): chỉ chủ sở hữu (GV) được sửa, học viên chỉ xem
    {
      addProtectedRange: {
        protectedRange: {
          range: { sheetId: 0 },
          description: 'Chỉ giáo viên được chỉnh sửa Tab Tong_Quan_Lop',
          warningOnly: false
        }
      }
    }
  ];

  studentTabs.forEach((_, idx) => {
    requests.push(...buildStudentSheetFormattingRequests(idx + 1, sStart, sEnd));
  });

  await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
    token,
    { method: 'POST', body: JSON.stringify({ requests }) }
  );

  // 4. Bật chia sẻ link công khai qua Google Drive API
  await googleApiFetch(
    `https://www.googleapis.com/drive/v3/files/${spreadsheetId}/permissions`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        role: shareRole === 'reader' ? 'reader' : 'writer',
        type: 'anyone'
      })
    }
  );

  const meta = {
    classCode,
    spreadsheetId,
    spreadsheetUrl,
    title,
    startSession: sStart,
    endSession: sEnd,
    shareRole,
    studentTabs,
    createdAt: Date.now(),
    lastSyncedAt: null
  };
  await saveClassSheetMeta(classCode, meta);
  return meta;
}

/**
 * Đánh giá tự động dữ liệu 1 tab học viên theo quy tắc nghiệp vụ
 */
export function evaluateStudentSheetValues(studentName, tabName, rows = [], currentSession = 10, startSession = 10) {
  const getCell = (r, c) => (rows[r] && rows[r][c] ? String(rows[r][c]).trim() : '');

  const topic = getCell(0, 1);
  const reason = getCell(2, 0);
  const feasibility = getCell(2, 4);

  let featureCount = 0;
  let featuresDoneCount = 0;
  for (let r = 22; r < 38; r++) {
    if (getCell(r, 0) || getCell(r, 1)) {
      featureCount++;
      const fRating = getCell(r, 4);
      if (fRating === 'Đạt' || fRating === 'Tốt') {
        featuresDoneCount++;
      }
    }
  }

  const timeline = [];
  for (let r = 41; r < rows.length; r++) {
    const label = getCell(r, 0);
    if (!label) break;
    const inClass = getCell(r, 1);
    const atHome = getCell(r, 2);
    timeline.push({
      label,
      inClass,
      atHome,
      content: [inClass, atHome].filter(Boolean).join(' | '),
      rating: getCell(r, 4) || 'Chưa làm',
      note: getCell(r, 5)
    });
  }

  const doneCount = timeline.filter(t => t.rating === 'Đạt' || t.rating === 'Tốt').length;
  const hasAnyNeedsWork = timeline.some(t => t.rating === 'Làm chưa tốt');
  const completionPct = timeline.length > 0
    ? Math.round((doneCount / timeline.length) * 100)
    : 0;

  const targetIdx = Math.max(0, (parseInt(currentSession, 10) || startSession) - startSession);
  const currentEntry = timeline[targetIdx] || timeline[timeline.length - 1] || null;

  const issues = [];
  if (!topic) issues.push('Chưa nhập Chủ đề sản phẩm');
  if (featureCount === 0) issues.push('Chưa liệt kê tính năng sản phẩm');

  if (currentEntry) {
    if (currentEntry.rating === 'Làm chưa tốt') {
      issues.push(`${currentEntry.label} đang đánh giá "Làm chưa tốt"`);
    } else if (currentEntry.rating === 'Chưa làm') {
      issues.push(`Chưa hoàn thành nhiệm vụ ${currentEntry.label}`);
    }
  }

  if (hasAnyNeedsWork && !issues.some(i => i.includes('Làm chưa tốt'))) {
    issues.push('Có buổi đang đánh giá "Làm chưa tốt"');
  }

  let status = 'good';
  if (!topic && featureCount === 0 && doneCount === 0 && !hasAnyNeedsWork) {
    status = 'not_started';
  } else if (issues.length > 0) {
    status = 'needs_work';
  }

  return {
    studentName,
    tabName,
    topic,
    reason,
    feasibility,
    featureCount,
    featuresDoneCount,
    timeline,
    currentEntry,
    status,
    issues,
    completionPct
  };
}

/**
 * Đồng bộ & chấm tiến độ tự động toàn bộ học viên từ Google Sheet của lớp
 */
export async function syncAndEvaluateFinalProject({
  classCode,
  spreadsheetId,
  studentTabs = [],
  currentSession = 10,
  startSession = 10
}) {
  if (!spreadsheetId) throw new Error('Chưa có Spreadsheet ID của lớp.');
  if (!Array.isArray(studentTabs) || studentTabs.length === 0) {
    throw new Error('Không tìm thấy danh sách Tab học viên.');
  }

  const token = await getGoogleAuthToken(true);
  const rangesQuery = studentTabs
    .map(t => `ranges=${encodeURIComponent(`'${t.tabName.replace(/'/g, "''")}'!A1:F55`)}`)
    .join('&');

  const data = await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${rangesQuery}`,
    token
  );

  const valueRanges = Array.isArray(data.valueRanges) ? data.valueRanges : [];
  const results = studentTabs.map((t, idx) => {
    const rows = (valueRanges[idx] && valueRanges[idx].values) || [];
    return evaluateStudentSheetValues(t.studentName, t.tabName, rows, currentSession, startSession);
  });

  const existing = await getClassSheetMeta(classCode);
  if (existing) {
    existing.lastSyncedAt = Date.now();
    await saveClassSheetMeta(classCode, existing);
  }

  return results;
}

/**
 * Tạo tin nhắn nhắc nhở Zalo cho các học viên Chưa làm / Làm chưa tốt
 */
export function buildZaloReminderText(classCode, evaluatedList = [], spreadsheetUrl = '') {
  const notStarted = evaluatedList.filter(s => s.status === 'not_started');
  const needsWork = evaluatedList.filter(s => s.status === 'needs_work');

  if (notStarted.length === 0 && needsWork.length === 0) {
    return `Lớp ${classCode}: Tất cả các bạn đều đang hoàn thành tốt tiến độ Sản phẩm cuối khóa!`;
  }

  const lines = [`[Nhắc nhở Tiến độ Sản phẩm cuối khóa - Lớp ${classCode}]`];
  if (notStarted.length > 0) {
    lines.push(`\nCác bạn CHƯA CẬP NHẬT file tiến độ (${notStarted.length} bạn):`);
    notStarted.forEach(s => lines.push(`- ${s.studentName}`));
  }
  if (needsWork.length > 0) {
    lines.push(`\nCác bạn CẦN BỔ SUNG / CHỈNH SỬA (${needsWork.length} bạn):`);
    needsWork.forEach(s => lines.push(`- ${s.studentName}: ${s.issues[0] || 'Cần hoàn thiện thêm'}`));
  }
  if (spreadsheetUrl) {
    lines.push(`\nLink file tiến độ lớp: ${spreadsheetUrl}`);
  }
  return lines.join('\n');
}

/**
 * Tạo ghi chú ngắn về tiến độ Sản phẩm cuối khóa cho từng học viên
 * để đẩy sang tab Học viên (làm đầu vào cho AI viết nhận xét).
 */
export function buildStudentProgressNote(item) {
  if (!item) return '';
  const topicText = item.topic ? `"${item.topic}"` : 'chưa chốt chủ đề';
  const featText = item.featureCount > 0
    ? `hoàn thiện ${item.featuresDoneCount || 0}/${item.featureCount} tính năng`
    : 'chưa liệt kê tính năng';
  const sessionLabel = item.currentEntry ? item.currentEntry.label : 'Buổi hiện tại';

  if (item.status === 'not_started') {
    return `Tiến độ SPCK: Chưa cập nhật chủ đề, tính năng và nhiệm vụ ${sessionLabel} trên file theo dõi (0%).`;
  }
  if (item.status === 'good') {
    return `Tiến độ SPCK (${topicText}): Đạt tiến độ ${sessionLabel} (${item.completionPct}% lộ trình, ${featText}).`;
  }
  const reasonText = item.issues && item.issues.length > 0 ? item.issues.join('; ') : 'cần bổ sung thêm';
  return `Tiến độ SPCK (${topicText}): Cần cố gắng thêm (${item.completionPct}% lộ trình, ${featText}) — ${reasonText}.`;
}

/**
 * Xóa vĩnh viễn 1 file trên Google Drive (dùng khi đổi Sheet hoặc dọn lớp đã kết thúc > 7 ngày)
 */
export async function deleteGoogleDriveFile(fileId, { interactive = true, token: existingToken = null } = {}) {
  if (!fileId) return false;
  const token = existingToken || await getGoogleAuthToken(interactive);
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { 'Authorization': `Bearer ${token}` }
  });
  if (res.status === 404) return true; // Đã bị xóa thủ công trước đó
  if (!res.ok) {
    let msg = `Google Drive Delete HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      if (errJson && errJson.error && errJson.error.message) msg = errJson.error.message;
    } catch (_) {}
    throw new Error(msg);
  }
  return true;
}

/**
 * Xóa Sheet cũ của lớp trên Google Drive và gỡ khỏi bộ nhớ cục bộ (1 lớp chỉ có 1 Sheet)
 */
export async function deleteClassSheetAndMeta(classCode, { interactive = true } = {}) {
  if (!classCode) return false;
  const meta = await getClassSheetMeta(classCode);
  if (meta && meta.spreadsheetId) {
    await deleteGoogleDriveFile(meta.spreadsheetId, { interactive });
  }
  await saveClassSheetMeta(classCode, null);
  return true;
}

/**
 * Đồng bộ vòng đời Sheet theo danh sách lớp đang còn hiệu lực ở Lớp & Buổi học:
 * Những lớp đã bị xóa khỏi LMS sau 1 tuần (không còn trong activeClasses) sẽ tự xóa luôn Sheet trên Drive.
 */
export async function cleanupExpiredClassSheets(activeClasses = [], disqualifiedClasses = []) {
  const activeList = Array.isArray(activeClasses) ? activeClasses : [];
  const disqualifiedList = Array.isArray(disqualifiedClasses) ? disqualifiedClasses : [];
  const activeCodes = new Set(
    activeList.map(c => getClassCodeFromClass(c)).filter(Boolean)
  );
  const disqualifiedCodes = new Set(
    disqualifiedList.map(c => getClassCodeFromClass(c)).filter(Boolean)
  );
  disqualifiedCodes.forEach(code => activeCodes.delete(code));

  const savedMap = await loadSavedSheetsMap();
  const savedKeys = Object.keys(savedMap);
  if (savedKeys.length === 0) {
    return { deletedCodes: [] };
  }

  const localDisqualified = savedKeys.filter(code => disqualifiedCodes.has(code));
  const expiredCodes = (activeCodes.size > 0 || localDisqualified.length > 0)
    ? savedKeys.filter(code => disqualifiedCodes.has(code) || (activeCodes.size > 0 && !activeCodes.has(code)))
    : [];
  if (expiredCodes.length === 0) {
    return { deletedCodes: [] };
  }

  let token = null;
  try {
    token = await getGoogleAuthToken(false);
  } catch (_) {}

  const deletedCodes = [];
  for (const code of expiredCodes) {
    const meta = savedMap[code];
    const isExplicitlyDisqualified = disqualifiedCodes.has(code);
    if (!token) {
      if (isExplicitlyDisqualified) {
        delete savedMap[code];
        deletedCodes.push(code);
      }
      continue;
    }
    try {
      if (meta && meta.spreadsheetId) {
        await deleteGoogleDriveFile(meta.spreadsheetId, { interactive: false, token });
      }
      delete savedMap[code];
      deletedCodes.push(code);
    } catch (_) {
      if (isExplicitlyDisqualified) {
        delete savedMap[code];
        deletedCodes.push(code);
      }
    }
  }

  if (deletedCodes.length > 0) {
    await persistSavedSheetsMap(savedMap);
  }
  return { deletedCodes };
}
