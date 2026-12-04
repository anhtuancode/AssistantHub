/**
 * Page 3: Học viên & Ghi chú (Students Tab Controller)
 * Quản lý thông tin lớp, tạo Summary bằng AI, danh sách học viên và sinh nhận xét.
 */

import { switchTab } from '../main.js';
import { setReviewData, runReviewAiStreaming } from './review.js';
import { getGeminiConfig } from './config.js';
import { curriculumService } from '../services/curriculum.js';
import { toast } from '../services/toast.js';
import { handleSessionExpiredIfAny } from '../services/sessionGuard.js';
import { setTeacherPointContext } from './teacherPoint.js';
import { ICONS } from '../services/icons.js';
import { apiRequest } from '../services/apiBridge.js';
import {
  COMMENT_PRESETS,
  CUSTOM_CRITERIA_TEMPLATES,
  DEFAULT_COMMENT_STYLE_CONFIG,
  loadCommentStyleConfig,
  saveCommentStyleConfig,
  formatStyleSummaryLabel,
  getStyleSignature
} from '../config/commentStyles.js';

let currentClass = null;
let currentSession = null;
let currentStudents = [];
let currentSummary = '';
let currentCheckpointAreas = [];
let currentCheckpointGradingConfig = null;
let isRestoredDraft = false;
let currentDraftStatus = null; // 'draft' | 'saved' | null
let currentSavedAt = null;
let currentStyleConfig = { ...DEFAULT_COMMENT_STYLE_CONFIG };
let isQuickStyleBound = false;

export function isCheckpointSession(classCode = '', sessionNumber = null) {
  const upper = String(classCode || '').toUpperCase();
  const sNum = Number(sessionNumber);
  if (!Number.isFinite(sNum)) return false;
  const isRob = upper.includes('ROB') || /(?:^|[-_])(ROBOGEN|PREB|PREA|PREI|ARMB|ARMA|ARMI|SEMIB|SEMIA|SEMII|PRE|ARM|SEMI)(?:\d|[-_]|$)/.test(upper);
  if (isRob) return sNum === 4 || sNum === 8;
  const isC4K = upper.includes('C4K') || /(?:^|[-_])(SB|SA|SI|GB|GA|GI|PTB|PTA|PTI|JSB|JSA|JSI|CSB|CSA|CSI)(?:\d|[-_]|$)/.test(upper);
  if (isC4K) return sNum === 5 || sNum === 9;
  return false;
}

export function getCheckpointNumber(classCode = '', sessionNumber = null) {
  if (!isCheckpointSession(classCode, sessionNumber)) return null;
  const sNum = Number(sessionNumber);
  return (sNum === 4 || sNum === 5) ? 1 : 2;
}

function getCurrentClassCode() {
  if (!currentClass) return '';
  return String(
    currentClass.classCode ||
    currentClass.code ||
    (currentClass.title ? currentClass.title.split('—')[0].trim() : '') ||
    currentClass.id ||
    ''
  ).trim();
}

function isCurrentSessionCheckpoint() {
  return isCheckpointSession(getCurrentClassCode(), currentSession ? currentSession.sessionNumber : null);
}

function hasScale1to5Rates(area = {}) {
  if (!area || !Array.isArray(area.rates) || area.rates.length === 0) return false;
  const vals = new Set(
    area.rates
      .map(r => Number(r?.value))
      .filter(v => Number.isFinite(v) && v >= 1 && v <= 5)
  );
  return vals.size >= 2;
}

function isParentSurveyArea(area = {}) {
  const label = `${area.name || ''} ${area.fieldName || ''}`.normalize('NFC').toLowerCase();
  return /phụ huynh|parent|khảo sát|survey/.test(label);
}

function isCompetencyRateArea(area = {}) {
  if (!area || area.type !== 'RATE') return false;
  if (isParentSurveyArea(area)) return false;
  return hasScale1to5Rates(area);
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function getDefaultGradeForRating(rating = 'Khá') {
  const map = { 'Giỏi': 5, 'Khá': 4, 'Trung bình khá': 3, 'Trung bình': 3, 'Yếu': 2 };
  return map[String(rating || '').trim()] || 4;
}

function computeRankFromTotal(total, gradingConfig = currentCheckpointGradingConfig) {
  const s = Number(total) || 0;
  const evalRanks = Array.isArray(gradingConfig?.evaluationRanks) && gradingConfig.evaluationRanks.length > 0
    ? gradingConfig.evaluationRanks
    : null;
  if (evalRanks) {
    const sorted = [...evalRanks].sort((a, b) => Number(b.minScore) - Number(a.minScore));
    for (const r of sorted) {
      const minS = Number(r.minScore);
      const maxS = (r.maxScore !== null && r.maxScore !== undefined) ? Number(r.maxScore) : Infinity;
      if (s >= minS && s <= maxS) return r.rank;
    }
    if (s >= Number(sorted[0].minScore)) return sorted[0].rank;
    return sorted[sorted.length - 1].rank;
  }
  const standards = Array.isArray(gradingConfig?.gradingStandard) && gradingConfig.gradingStandard.length > 0
    ? gradingConfig.gradingStandard
    : null;
  if (standards) {
    const sorted = [...standards].sort((a, b) => Number(b.lowerBound) - Number(a.lowerBound));
    for (const gs of sorted) {
      if (s >= Number(gs.lowerBound)) return gs.name;
    }
    return sorted[sorted.length - 1].name;
  }
  if (s >= 4.5) return 'S';
  if (s >= 4.2) return 'A';
  if (s >= 3.5) return 'B';
  if (s >= 2.5) return 'C';
  return 'D';
}

function buildDefaultQuestionsForUi(existing = [], correctCount = 8) {
  const safeCount = Math.max(0, Math.min(10, Math.round(Number(correctCount) || 0)));
  return Array.from({ length: 10 }, (_, idx) => {
    const prev = Array.isArray(existing) ? existing[idx] : null;
    const isCorrect = prev && typeof prev.result === 'boolean' && arguments.length < 2 ? prev.result : idx < safeCount;
    const qWeight = Number(prev?.score) > 0 ? Number(prev.score) : 0.5;
    const item = {
      title: prev?.title || `${idx + 1}. `,
      result: isCorrect,
      score: qWeight
    };
    if (prev?.id) item.id = prev.id;
    return item;
  });
}

function recalculateCheckpointData(cpData = {}, areas = currentCheckpointAreas, rating = '', gradingConfig = currentCheckpointGradingConfig) {
  const rateAreas = (Array.isArray(areas) ? areas : []).filter(a => isCompetencyRateArea(a));
  const rateGrades = (cpData.rateGrades && typeof cpData.rateGrades === 'object') ? { ...cpData.rateGrades } : {};

  let rSum = 0;
  let rCnt = 0;
  if (rateAreas.length > 0) {
    rateAreas.forEach(a => {
      const g = Number(rateGrades[a.id] ?? rateGrades._default);
      if (g > 0) { rSum += g; rCnt++; }
    });
  } else {
    Object.entries(rateGrades).forEach(([k, v]) => {
      if (k === '_default' && Object.keys(rateGrades).length > 1) return;
      const g = Number(v);
      if (g > 0) { rSum += g; rCnt++; }
    });
  }

  const fallbackGrade = getDefaultGradeForRating(rating || cpData.rating);
  const competencyScore = rCnt > 0
    ? round2(rSum / rCnt)
    : round2(Number(cpData.competencyScore) > 0 ? cpData.competencyScore : fallbackGrade);
  const practiceScore = Math.max(0, Math.min(5, round2(cpData.practiceScore ?? 0)));
  const questions = Array.isArray(cpData.checkpointQuestions) && cpData.checkpointQuestions.length > 0
    ? cpData.checkpointQuestions
    : buildDefaultQuestionsForUi([], cpData.correctCount ?? 8);
  const correctCount = questions.filter(q => q && q.result).length;
  const checkpointScore = round2(questions.reduce((acc, q) => acc + (q && q.result ? (Number(q.score) > 0 ? Number(q.score) : 0.5) : 0), 0));
  const wComp = Number(gradingConfig?.weights?.competency ?? 0.4);
  const wPrac = Number(gradingConfig?.weights?.practice ?? 0.4);
  const wQuiz = Number(gradingConfig?.weights?.checkpoint ?? 0.2);
  const totalScore = Math.round((competencyScore * wComp + practiceScore * wPrac + checkpointScore * wQuiz) * 100) / 100;
  const rank = computeRankFromTotal(totalScore, gradingConfig);

  return {
    ...cpData,
    rateGrades,
    practiceScore,
    correctCount,
    checkpointScore,
    competencyScore,
    totalScore,
    rank,
    checkpointQuestions: questions
  };
}

function buildAutoMappedCheckpointData(rating = 'Khá', areas = currentCheckpointAreas, existingCp = null) {
  const presetMap = {
    'Giỏi': { practiceScore: 4.5, correctCount: 9, rateGrade: 5 },
    'Khá': { practiceScore: 4.0, correctCount: 8, rateGrade: 4 },
    'Trung bình khá': { practiceScore: 3.5, correctCount: 7, rateGrade: 3 },
    'Trung bình': { practiceScore: 3.0, correctCount: 6, rateGrade: 3 },
    'Yếu': { practiceScore: 2.0, correctCount: 4, rateGrade: 2 }
  };
  const preset = presetMap[rating] || presetMap['Khá'];
  const rateAreas = (Array.isArray(areas) ? areas : []).filter(a => isCompetencyRateArea(a));
  const rateGrades = {};
  rateAreas.forEach(a => { rateGrades[a.id] = preset.rateGrade; });
  if (rateAreas.length === 0) {
    rateGrades._default = preset.rateGrade;
  }

  const questions = buildDefaultQuestionsForUi(existingCp?.checkpointQuestions || [], preset.correctCount);
  return recalculateCheckpointData({
    rateGrades,
    practiceScore: preset.practiceScore,
    correctCount: preset.correctCount,
    checkpointQuestions: questions
  }, areas, rating);
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function getDraftKey(cls = currentClass, sess = currentSession) {
  if (!cls || !sess) return null;
  const code = cls.classCode || cls.code || cls.classId || cls.id || 'unknown';
  return `mindx_session_draft_${code}_${sess.sessionNumber}`;
}

function getStudentStatusKey(student, idx) {
  return String((student && (student.id || student.studentId || student.name)) || idx);
}

function buildStudentStatusesMap(students = currentStudents) {
  const map = {};
  (students || []).forEach((s, idx) => {
    const k = getStudentStatusKey(s, idx);
    if (s.saveStatus === 'saved') map[k] = 'saved';
    else if (s.saveStatus === 'error') map[k] = 'error';
    else map[k] = 'pending';
  });
  return map;
}

function formatSavedAtLabel(ts) {
  if (!ts) return '✓ Đã lưu lên LMS';
  const d = new Date(ts);
  const pad = n => String(n).padStart(2, '0');
  const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const now = new Date();
  const isSameDay = d.getDate() === now.getDate() && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  if (isSameDay) {
    return `✓ Đã lưu lên LMS lúc ${timeStr}`;
  }
  return `✓ Đã lưu lên LMS lúc ${timeStr} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}

export function saveCurrentDraft(options = {}) {
  const key = getDraftKey();
  if (!key) return;
  try {
    const summaryBox = document.getElementById('students-summary-editor');
    const summaryVal = summaryBox ? summaryBox.value : currentSummary;
    const nextStatus = options.status || 'draft';
    if (nextStatus === 'saved') {
      currentDraftStatus = 'saved';
      currentSavedAt = options.savedAt || Date.now();
    } else {
      currentDraftStatus = 'draft';
    }
    const payload = {
      status: currentDraftStatus,
      savedAt: currentDraftStatus === 'saved' ? currentSavedAt : (currentSavedAt || null),
      updatedAt: Date.now(),
      studentStatuses: buildStudentStatusesMap(currentStudents),
      summary: summaryVal,
      checkpointAreas: currentCheckpointAreas,
      checkpointGradingConfig: currentCheckpointGradingConfig,
      students: currentStudents
    };
    localStorage.setItem(key, JSON.stringify(payload));
    localStorage.setItem('mindx_last_active_workspace', JSON.stringify({ cls: currentClass, session: currentSession }));
    updateDraftBannerUI(true, currentDraftStatus === 'draft' && !options.isRestored ? 'Có thay đổi chưa lưu' : null);
  } catch (_) {}
}

export function markSessionSavedToLms(studentsList = null) {
  if (Array.isArray(studentsList) && studentsList.length > 0) {
    currentStudents = studentsList;
  }
  saveCurrentDraft({ status: 'saved', savedAt: Date.now() });
}

export function syncStudentStatusesToDraft(studentsList = null) {
  if (Array.isArray(studentsList) && studentsList.length > 0) {
    currentStudents = studentsList;
  }
  const key = getDraftKey();
  if (!key) return;
  try {
    const raw = localStorage.getItem(key);
    const existing = raw ? JSON.parse(raw) : {};
    const statusToKeep = existing.status || currentDraftStatus || 'draft';
    const payload = {
      ...existing,
      status: statusToKeep,
      savedAt: existing.savedAt || currentSavedAt || null,
      updatedAt: Date.now(),
      studentStatuses: buildStudentStatusesMap(currentStudents),
      summary: currentSummary,
      checkpointAreas: currentCheckpointAreas,
      checkpointGradingConfig: currentCheckpointGradingConfig,
      students: currentStudents
    };
    localStorage.setItem(key, JSON.stringify(payload));
  } catch (_) {}
}

export function cleanupExpiredSessionDrafts() {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const now = Date.now();
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || (!k.startsWith('mindx_session_draft_') && !k.startsWith('draft_'))) continue;
      try {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const ts = Number((parsed && (parsed.savedAt || parsed.updatedAt)) || 0);
        if (ts > 0 && (now - ts) > SEVEN_DAYS_MS) {
          keysToRemove.push(k);
        }
      } catch (_) {}
    }
    keysToRemove.forEach(k => localStorage.removeItem(k));
    return keysToRemove.length;
  } catch (_) {
    return 0;
  }
}

function updateDraftBannerUI(visible, customDraftLabel = null) {
  isRestoredDraft = Boolean(visible);
  const badge = document.getElementById('students-draft-badge');
  const resetBtn = document.getElementById('btn-reset-draft-from-lms');
  if (badge) {
    if (!visible) {
      badge.style.display = 'none';
    } else if (currentDraftStatus === 'saved') {
      badge.className = 'tag tag-green';
      badge.textContent = formatSavedAtLabel(currentSavedAt);
      badge.style.display = 'inline-block';
    } else {
      badge.className = 'tag tag-amber';
      badge.textContent = customDraftLabel || 'Đã khôi phục bản nháp';
      badge.style.display = 'inline-block';
    }
  }
  if (resetBtn) resetBtn.style.display = visible ? 'inline-flex' : 'none';
}

function tryRestoreDraftIfExists() {
  const key = getDraftKey();
  if (!key) return false;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return false;
    const draft = JSON.parse(raw);
    if (!draft || !Array.isArray(draft.students)) return false;

    const summaryBox = document.getElementById('students-summary-editor');
    if (typeof draft.summary === 'string') {
      currentSummary = draft.summary;
      if (summaryBox) summaryBox.value = draft.summary;
    }
    if (Array.isArray(draft.checkpointAreas) && draft.checkpointAreas.length > 0 && currentCheckpointAreas.length === 0) {
      currentCheckpointAreas = draft.checkpointAreas;
    }
    if (draft.checkpointGradingConfig && !currentCheckpointGradingConfig) {
      currentCheckpointGradingConfig = draft.checkpointGradingConfig;
    }
    const isCp = isCurrentSessionCheckpoint();
    if (draft.students.length > 0) {
      const statusMap = draft.studentStatuses && typeof draft.studentStatuses === 'object' ? draft.studentStatuses : {};
      currentStudents = draft.students.map((s, idx) => {
        const stKey = getStudentStatusKey(s, idx);
        const mappedStatus = statusMap[stKey];
        const nextSt = (!s.saveStatus && mappedStatus && mappedStatus !== 'pending')
          ? { ...s, saveStatus: mappedStatus }
          : { ...s };
        if (isCp && (nextSt.attendance || 'PRESENT') !== 'ABSENT') {
          const baseCp = nextSt.checkpointData || buildAutoMappedCheckpointData(nextSt.rating || 'Khá', currentCheckpointAreas);
          const rateAreas = currentCheckpointAreas.filter(a => isCompetencyRateArea(a));
          const mergedGrades = { ...(baseCp.rateGrades || {}) };
          const defaultGrade = Number(mergedGrades._default) || getDefaultGradeForRating(nextSt.rating || 'Khá');
          rateAreas.forEach(a => {
            const existingG = Number(mergedGrades[a.id] ?? mergedGrades[a.commentAreaId]);
            if (!(existingG >= 1 && existingG <= 5)) {
              mergedGrades[a.id] = defaultGrade;
            }
          });
          nextSt.checkpointData = recalculateCheckpointData({ ...baseCp, rateGrades: mergedGrades }, currentCheckpointAreas, nextSt.rating || 'Khá');
        }
        return nextSt;
      });
    }
    currentDraftStatus = draft.status === 'saved' ? 'saved' : 'draft';
    currentSavedAt = draft.savedAt || null;
    updateDraftBannerUI(true);
    renderStudentsTable();
    return true;
  } catch (_) {
    return false;
  }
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

export function resetStudentsWorkspace() {
  currentClass = null;
  currentSession = null;
  currentStudents = [];
  currentSummary = '';
  const summaryBox = document.getElementById('students-summary-editor');
  if (summaryBox) summaryBox.value = '';
  updateHeaderInfo();
  renderStudentsTable();
}

export function setSelectedClassAndSession(cls, session) {
  currentClass = cls;
  currentSession = session;
  currentStudents = [];
  currentSummary = '';
  const summaryBox = document.getElementById('students-summary-editor');
  if (summaryBox) summaryBox.value = '';
  setTeacherPointContext(cls, session, []);
  updateHeaderInfo();
  loadSessionDataFromLms();
}

async function loadSessionDataFromLms() {
  const tbody = document.getElementById('students-table-body');
  const countBadge = document.getElementById('students-count-header');
  const summaryBox = document.getElementById('students-summary-editor');

  // Reset sạch state của buổi cũ trước khi tải buổi mới
  currentSummary = '';
  currentStudents = [];
  currentCheckpointAreas = [];
  currentCheckpointGradingConfig = null;
  currentDraftStatus = null;
  currentSavedAt = null;
  if (summaryBox) summaryBox.value = '';
  updateDraftBannerUI(false);

  if (currentSession && currentSession.isAvailable === false) {
    const msg = 'Buổi học này chưa diễn ra nên chưa có dữ liệu điểm danh và danh sách học viên.';
    currentStudents = [];
    if (countBadge) countBadge.textContent = '0';
    if (tbody) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 30px; color: #B45309; background: #FFFBEB;">
            <span style="display: inline-flex; align-items: center; gap: 6px;">${ICONS.alertTriangle(16)} ${escapeHtml(msg)}</span>
          </td>
        </tr>
      `;
    }
    return;
  }

  if (tbody) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; padding: 30px; color: #64748B;">
          <span style="display: inline-flex; align-items: center; gap: 8px;">${ICONS.loader(16)} Đang chọn Buổi ${currentSession ? currentSession.sessionNumber : ''} trên LMS và tải dữ liệu...</span>
        </td>
      </tr>
    `;
  }

  try {
    // 1. BẮT BUỘC chạy SELECT_SESSION & VERIFY_SESSION_ACTIVE trước khi LOAD_SUMMARY và LOAD_STUDENTS
    if (currentSession && currentSession.sessionNumber) {
      const selData = await apiRequest('/api/automation/sessions/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionNumber: currentSession.sessionNumber })
      });
      if (!selData.success) {
        if (await handleSessionExpiredIfAny(selData)) return;
        const errMsg = selData.message || selData.error || 'Không thể chọn buổi học trên LMS.';
        currentStudents = [];
        if (countBadge) countBadge.textContent = '0';
        if (tbody) {
          tbody.innerHTML = `
            <tr>
              <td colspan="6" style="text-align: center; padding: 30px; color: #B91C1C; background: #FEF2F2;">
                <span style="display: inline-flex; align-items: center; gap: 6px;">${ICONS.alertTriangle(16)} ${escapeHtml(errMsg)}</span>
              </td>
            </tr>
          `;
        }
        return;
      }
      if (Array.isArray(selData.defaultCommentAreas)) {
        currentCheckpointAreas = selData.defaultCommentAreas;
      }
      if (selData.checkpointGradingConfig) {
        currentCheckpointGradingConfig = selData.checkpointGradingConfig;
      }
    }

    // 2. LOAD_SUMMARY từ LMS
    try {
      const sumData = await apiRequest('/api/automation/summary');
      if (sumData.success && sumData.summary && summaryBox) {
        summaryBox.value = sumData.summary;
        currentSummary = sumData.summary;
      } else {
        await loadDefaultSummaryForSession();
      }
    } catch (_) {
      await loadDefaultSummaryForSession();
    }

    // 3. LOAD_STUDENTS từ LMS
    await loadStudentsForSession();

    // 4. Kiểm tra và khôi phục bản nháp nếu có (chống mất dữ liệu khi F5)
    tryRestoreDraftIfExists();
  } catch (err) {
    console.warn('[Students] Lỗi quy trình SELECT_SESSION -> LOAD_STUDENTS:', err);
  }
}

export async function initStudentsTab() {
  bindStudentsEvents();
  currentStyleConfig = await loadCommentStyleConfig();
  renderStudentsQuickStyleUI();
  bindStudentsQuickStyleEvents();
  if (!currentClass || !currentSession) {
    try {
      const lastRaw = localStorage.getItem('mindx_last_active_workspace');
      if (lastRaw) {
        const parsed = JSON.parse(lastRaw);
        if (parsed && parsed.cls && parsed.session) {
          currentClass = parsed.cls;
          currentSession = parsed.session;
          tryRestoreDraftIfExists();
        }
      }
    } catch (_) {}
  }
  updateHeaderInfo();
}

function updateHeaderInfo() {
  const pill = document.getElementById('students-selected-pill');
  const cpBadge = document.getElementById('students-checkpoint-badge');
  const desc = document.getElementById('students-selected-desc');

  if (currentClass && currentSession) {
    if (pill) {
      pill.textContent = `${currentClass.title.split('—')[0].trim()} — ${currentSession.title || `Buổi ${currentSession.sessionNumber}`}`;
      pill.className = 'tag tag-blue';
    }
    if (cpBadge) {
      const cpNum = getCheckpointNumber(getCurrentClassCode(), currentSession.sessionNumber);
      if (cpNum) {
        cpBadge.textContent = `Buổi Checkpoint ${cpNum}`;
        cpBadge.style.display = 'inline-block';
      } else {
        cpBadge.style.display = 'none';
      }
    }
    if (desc) {
      desc.textContent = `Lớp: ${currentClass.title} | ${currentSession.subtext || 'Đang thực hiện tự động hóa'}`;
    }
  } else {
    if (pill) {
      pill.textContent = 'Chưa chọn buổi học';
      pill.className = 'tag tag-gray';
    }
    if (cpBadge) cpBadge.style.display = 'none';
    if (desc) {
      desc.textContent = 'Chọn lớp và buổi học ở bước trước để tải danh sách học viên.';
    }
  }
}

async function loadDefaultSummaryForSession() {
  if (!currentClass || !currentSession) return;
  const summaryBox = document.getElementById('students-summary-editor');
  if (!summaryBox || summaryBox.value.trim()) return;

  const classCode = currentClass.classCode || currentClass.code || currentClass.title || '';
  const sessionParam = currentSession.sessionNumber || currentSession.title || '';
  if (!classCode || !sessionParam) return;

  try {
    const params = new URLSearchParams({
      classCode,
      session: String(sessionParam)
    });
    const result = await apiRequest(`/api/curriculum/session-summary?${params.toString()}`);

    if (result.success && result.data && result.data.formattedSummary && !summaryBox.value.trim()) {
      summaryBox.value = result.data.formattedSummary;
      currentSummary = result.data.formattedSummary;
    }
  } catch (err) {
    console.warn('[Students] Lỗi tải tóm tắt giáo trình từ API:', err.message);
  }
}

function renderStudentsErrorBanner(errorInfo = {}) {
  const tbody = document.getElementById('students-table-body');
  const countBadge = document.getElementById('students-count-header');
  if (countBadge) countBadge.textContent = '0';
  if (!tbody) return;

  const code = errorInfo.code || 'API_ERROR';
  const message = errorInfo.message || 'Không thể tải danh sách học viên từ MindX LMS.';

  tbody.innerHTML = `
    <tr>
      <td colspan="6" style="padding: 24px;">
        <div id="students-error-banner" style="display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 20px; border: 1px solid #FECACA; background: #FEF2F2; border-radius: 10px; color: #991B1B; text-align: center;">
          <div style="display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 14px;">
            ${ICONS.alertTriangle(18)}
            <span>Lỗi tải danh sách học viên (${escapeHtml(code)})</span>
          </div>
          <div style="font-size: 13px; color: #7F1D1D; max-width: 560px;">${escapeHtml(message)}</div>
          <div style="display: flex; gap: 10px; flex-wrap: wrap; justify-content: center;">
            <button type="button" id="btn-retry-load-students" class="btn btn-primary btn-sm">↻ Thử lại</button>
            <button type="button" id="btn-check-lms-connection" class="btn btn-secondary btn-sm">Kiểm tra kết nối LMS</button>
          </div>
        </div>
      </td>
    </tr>
  `;

  const retryBtn = document.getElementById('btn-retry-load-students');
  if (retryBtn) {
    retryBtn.onclick = () => {
      loadStudentsForSession();
    };
  }

  const checkBtn = document.getElementById('btn-check-lms-connection');
  if (checkBtn) {
    checkBtn.onclick = async () => {
      checkBtn.disabled = true;
      checkBtn.textContent = '⏳ Đang kiểm tra...';
      try {
        const res = await apiRequest('/api/automation/check-session');
        if (res.ok && res.data && res.data.valid) {
          toast.success('Phiên đăng nhập MindX LMS hợp lệ! Đang thử tải lại danh sách...');
          await loadStudentsForSession();
        } else {
          toast.error('Phiên đăng nhập MindX LMS không hợp lệ hoặc đã hết hạn. Đang chuyển sang Cấu hình.');
          switchTab('tab-config');
        }
      } catch (err) {
        toast.error(`Không thể kiểm tra kết nối LMS: ${err.message}`);
      } finally {
        if (checkBtn) {
          checkBtn.disabled = false;
          checkBtn.textContent = 'Kiểm tra kết nối LMS';
        }
      }
    };
  }
}

async function loadStudentsForSession() {
  const tbody = document.getElementById('students-table-body');
  const countBadge = document.getElementById('students-count-header');
  if (tbody) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; padding: 30px; color: #64748B;">
          ⏳ Đang quét danh sách học viên từ LMS...
        </td>
      </tr>
    `;
  }

  try {
    const res = await apiRequest('/api/automation/students');
    const studentsList = (res && res.data && Array.isArray(res.data.students))
      ? res.data.students
      : (res && Array.isArray(res.students) ? res.students : null);

    if (res && res.ok && studentsList) {
      if (Array.isArray(res.defaultCommentAreas) && res.defaultCommentAreas.length > 0) {
        currentCheckpointAreas = res.defaultCommentAreas;
      }
      if (res.checkpointGradingConfig) {
        currentCheckpointGradingConfig = res.checkpointGradingConfig;
      }
      const isCp = isCurrentSessionCheckpoint();
      currentStudents = studentsList.map((s, idx) => {
        const rawAtt = (s.attendanceStatus || s.attendance || 'ATTENDED').toUpperCase();
        const normalizedAtt = rawAtt === 'ABSENT' ? 'ABSENT' : 'PRESENT';
        const stObj = {
          id: s.id || `st-${idx}`,
          name: s.studentName || s.name,
          attendance: normalizedAtt,
          attendanceLabel: s.attendanceLabel || '',
          canComment: s.canComment !== false && normalizedAtt !== 'ABSENT',
          rating: 'Khá',
          note: '',
          comment: ''
        };
        if (isCp) {
          stObj.checkpointData = s.checkpointData
            ? recalculateCheckpointData(s.checkpointData, currentCheckpointAreas)
            : buildAutoMappedCheckpointData('Khá', currentCheckpointAreas);
        }
        return stObj;
      });
    } else {
      await handleSessionExpiredIfAny(res);
      currentStudents = [];
      setTeacherPointContext(currentClass, currentSession, []);
      renderStudentsErrorBanner({
        code: (res && res.code) || 'API_ERROR',
        message: (res && (res.message || res.error)) || 'Không thể tải danh sách học viên từ MindX LMS.'
      });
      return;
    }
  } catch (err) {
    console.warn('[Students] Lỗi nạp học viên:', err);
    currentStudents = [];
    setTeacherPointContext(currentClass, currentSession, []);
    renderStudentsErrorBanner({
      code: (err && err.code) || 'NETWORK_ERROR',
      message: (err && err.message) || 'Lỗi kết nối khi tải danh sách học viên.'
    });
    return;
  }

  if (countBadge) countBadge.textContent = currentStudents.length;
  setTeacherPointContext(currentClass, currentSession, currentStudents);
  renderStudentsTable();
}

const QUICK_NOTE_TAGS = [
  { label: 'Tập trung tốt', type: 'strength' },
  { label: 'Chủ động phát biểu', type: 'strength' },
  { label: 'Hoàn thành bài nhanh', type: 'strength' },
  { label: 'Tư duy logic tốt', type: 'strength' },
  { label: 'Hỗ trợ bạn tốt', type: 'strength' },
  { label: 'Sáng tạo', type: 'strength' },
  { label: 'Cần tập trung hơn', type: 'improve' },
  { label: 'Cần cẩn thận hơn', type: 'improve' },
  { label: 'Còn hơi rụt rè', type: 'improve' },
  { label: 'Cần luyện thêm ở nhà', type: 'improve' },
  { label: 'Cần đọc kỹ đề', type: 'improve' }
];

const CHECKPOINT_QUICK_NOTE_TAGS = [
  { label: 'Thuyết trình tự tin', type: 'strength' },
  { label: 'Nắm vững kiến thức nền', type: 'strength' },
  { label: 'Tư duy giải quyết vấn đề tốt', type: 'strength' },
  { label: 'Sản phẩm Checkpoint hoàn thiện', type: 'strength' },
  { label: 'Cần cải thiện kỹ năng thuyết trình', type: 'improve' },
  { label: 'Cần ôn lại kiến thức nền', type: 'improve' },
  { label: 'Cần rèn thêm giải quyết vấn đề', type: 'improve' }
];

function parseNoteTokens(noteStr) {
  return String(noteStr || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

function toggleQuickTagInNote(currentNote, tagLabel) {
  const tokens = parseNoteTokens(currentNote);
  const idx = tokens.findIndex(t => t.toLowerCase() === tagLabel.toLowerCase());
  if (idx >= 0) {
    tokens.splice(idx, 1);
  } else {
    tokens.push(tagLabel);
  }
  return tokens.join(', ');
}

function renderStudentsTable() {
  const tbody = document.getElementById('students-table-body');
  const countBadge = document.getElementById('students-count-header');
  if (!tbody) return;

  if (countBadge) countBadge.textContent = currentStudents.length;

  if (currentStudents.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; padding: 40px; color: #64748B;">
          <div style="color: #94A3B8; margin-bottom: 8px; display: flex; justify-content: center;">${ICONS.users(28)}</div>
          <div>Chưa có học viên. Hãy chọn lớp và buổi học để tải dữ liệu.</div>
        </td>
      </tr>
    `;
    return;
  }

  const isCp = isCurrentSessionCheckpoint();
  const activeTags = isCp ? CHECKPOINT_QUICK_NOTE_TAGS : QUICK_NOTE_TAGS;

  tbody.innerHTML = currentStudents.map((st, idx) => {
    const isPresent = st.attendance === 'PRESENT';
    const isAbsent = !isPresent;
    const noteTokens = parseNoteTokens(st.note).map(t => t.toLowerCase());
    const disabledAttr = isAbsent ? 'disabled' : '';
    const disabledStyle = isAbsent ? 'opacity: 0.5; cursor: not-allowed; background-color: #F1F5F9;' : '';

    if (isCp && isPresent && !st.checkpointData) {
      st.checkpointData = buildAutoMappedCheckpointData(st.rating || 'Khá', currentCheckpointAreas);
    }
    const cp = st.checkpointData || null;

    const chipsHtml = isAbsent ? '' : `
      <div class="quick-note-chips" data-idx="${idx}">
        ${activeTags.map(tag => {
          const isActive = noteTokens.includes(tag.label.toLowerCase());
          const typeCls = tag.type === 'improve' ? 'chip-improve' : '';
          return `<button type="button" class="quick-note-chip ${typeCls} ${isActive ? 'active' : ''}" data-idx="${idx}" data-tag="${escapeHtml(tag.label)}">${escapeHtml(tag.label)}</button>`;
        }).join('')}
      </div>
    `;

    const cpInlineHtml = (isCp && isPresent && cp) ? `
      <div class="cp-inline-bar" data-idx="${idx}" style="margin-top: 8px; padding: 8px 10px; background: #FFFBEB; border: 1px solid #FDE68A; border-radius: 8px; display: flex; flex-wrap: wrap; align-items: center; gap: 10px; font-size: 12px;">
        <label style="display: inline-flex; align-items: center; gap: 4px; font-weight: 600; color: #92400E;">
          Thực hành:
          <input type="number" class="form-control st-cp-practice" data-idx="${idx}" min="0" max="5" step="0.5" value="${cp.practiceScore ?? 4}" style="width: 60px; padding: 2px 6px; font-size: 12px;">
        </label>
        <label style="display: inline-flex; align-items: center; gap: 4px; font-weight: 600; color: #92400E;">
          Trắc nghiệm (câu):
          <input type="number" class="form-control st-cp-correct" data-idx="${idx}" min="0" max="10" step="1" value="${cp.correctCount ?? 8}" style="width: 56px; padding: 2px 6px; font-size: 12px;">
          <span class="st-cp-quiz-score" data-idx="${idx}" style="color: #B45309;">(${cp.checkpointScore ?? 4}đ)</span>
        </label>
        <span class="tag tag-amber st-cp-summary-badge" data-idx="${idx}" style="font-size: 11px;">
          NL: ${cp.competencyScore ?? 4} | Tổng: ${cp.totalScore ?? 4} | Rank: ${cp.rank || 'B'}
        </span>
        <button type="button" class="btn btn-secondary btn-xs btn-cp-criteria-detail" data-idx="${idx}" style="margin-left: auto;">
          Chi tiết tiêu chí
        </button>
      </div>
    ` : '';

    return `
      <tr data-student-idx="${idx}" class="${isAbsent ? 'student-row-absent' : ''}">
        <td style="font-weight: 600; color: #64748B;">${idx + 1}</td>
        <td style="font-weight: 700; color: ${isAbsent ? '#94A3B8' : '#0F172A'};">
          ${escapeHtml(st.name)}
          ${isAbsent ? '<span class="tag tag-red" style="font-size: 10px; padding: 1px 6px; margin-left: 6px;">Vắng</span>' : ''}
        </td>
        <td>
          <select class="form-control st-attendance-select" data-idx="${idx}" style="font-size: 12px; padding: 5px 8px; width: 110px; ${isAbsent ? 'border-color: #FCA5A5; color: #DC2626; background: #FEF2F2; font-weight: 600;' : ''}">
            <option value="PRESENT" ${isPresent ? 'selected' : ''}>Có mặt</option>
            <option value="ABSENT" ${isAbsent ? 'selected' : ''}>Vắng mặt</option>
          </select>
        </td>
        <td>
          <select class="form-control st-rating-select" data-idx="${idx}" ${disabledAttr} style="font-size: 12px; padding: 5px 8px; width: 135px; ${disabledStyle}">
            <option value="Giỏi" ${st.rating === 'Giỏi' ? 'selected' : ''}>Giỏi</option>
            <option value="Khá" ${!st.rating || st.rating === 'Khá' ? 'selected' : ''}>Khá</option>
            <option value="Trung bình khá" ${st.rating === 'Trung bình khá' ? 'selected' : ''}>Trung bình khá</option>
            <option value="Trung bình" ${st.rating === 'Trung bình' ? 'selected' : ''}>Trung bình</option>
            <option value="Yếu" ${st.rating === 'Yếu' ? 'selected' : ''}>Yếu</option>
          </select>
        </td>
        <td>
          <input type="text" class="form-control st-note-input" data-idx="${idx}" value="${escapeHtml(st.note || '')}" ${disabledAttr} placeholder="${isAbsent ? 'Học viên vắng mặt' : 'Điểm mạnh / điểm cần sửa...'}" style="font-size: 12.5px; padding: 5px 10px; ${disabledStyle}">
          ${chipsHtml}
          ${cpInlineHtml}
        </td>
        <td style="white-space: nowrap;">
          <button type="button" class="btn btn-secondary btn-xs btn-gen-single-comment" data-idx="${idx}" ${disabledAttr} style="${isAbsent ? 'opacity: 0.5; cursor: not-allowed;' : ''}">
            ${ICONS.sparkles(13)} Tạo nhận xét
          </button>
        </td>
      </tr>
    `;
  }).join('');

  // Gắn sự kiện thay đổi điểm danh -> re-render ngay để khóa/mở khóa hàng + lưu nháp
  tbody.querySelectorAll('.st-attendance-select').forEach(sel => {
    sel.onchange = () => {
      const idx = parseInt(sel.getAttribute('data-idx'), 10);
      currentStudents[idx].attendance = sel.value;
      saveCurrentDraft();
      renderStudentsTable();
    };
  });

  tbody.querySelectorAll('.st-rating-select').forEach(sel => {
    sel.onchange = () => {
      const idx = parseInt(sel.getAttribute('data-idx'), 10);
      currentStudents[idx].rating = sel.value;
      if (isCp) {
        currentStudents[idx].checkpointData = buildAutoMappedCheckpointData(
          sel.value,
          currentCheckpointAreas,
          currentStudents[idx].checkpointData
        );
        saveCurrentDraft();
        renderStudentsTable();
        return;
      }
      saveCurrentDraft();
    };
  });

  if (isCp) {
    const syncInlineCpBadge = (idx) => {
      const cp = currentStudents[idx]?.checkpointData;
      if (!cp) return;
      const quizEl = tbody.querySelector(`.st-cp-quiz-score[data-idx="${idx}"]`);
      const badgeEl = tbody.querySelector(`.st-cp-summary-badge[data-idx="${idx}"]`);
      if (quizEl) quizEl.textContent = `(${cp.checkpointScore}đ)`;
      if (badgeEl) badgeEl.textContent = `NL: ${cp.competencyScore} | Tổng: ${cp.totalScore} | Rank: ${cp.rank}`;
    };

    tbody.querySelectorAll('.st-cp-practice').forEach(inp => {
      inp.oninput = () => {
        const idx = parseInt(inp.getAttribute('data-idx'), 10);
        const val = Math.max(0, Math.min(5, Number(inp.value) || 0));
        const st = currentStudents[idx];
        if (!st) return;
        st.checkpointData = recalculateCheckpointData({
          ...(st.checkpointData || buildAutoMappedCheckpointData(st.rating || 'Khá')),
          practiceScore: val
        }, currentCheckpointAreas);
        syncInlineCpBadge(idx);
        saveCurrentDraft();
      };
    });

    tbody.querySelectorAll('.st-cp-correct').forEach(inp => {
      inp.oninput = () => {
        const idx = parseInt(inp.getAttribute('data-idx'), 10);
        const count = Math.max(0, Math.min(10, Math.round(Number(inp.value) || 0)));
        const st = currentStudents[idx];
        if (!st) return;
        const prevCp = st.checkpointData || buildAutoMappedCheckpointData(st.rating || 'Khá');
        const questions = buildDefaultQuestionsForUi(prevCp.checkpointQuestions || [], count);
        st.checkpointData = recalculateCheckpointData({
          ...prevCp,
          correctCount: count,
          checkpointQuestions: questions
        }, currentCheckpointAreas);
        syncInlineCpBadge(idx);
        saveCurrentDraft();
      };
    });

    tbody.querySelectorAll('.btn-cp-criteria-detail').forEach(btn => {
      btn.onclick = () => {
        const idx = parseInt(btn.getAttribute('data-idx'), 10);
        openCheckpointCriteriaModal(idx);
      };
    });
  }

  tbody.querySelectorAll('.st-note-input').forEach(inp => {
    inp.oninput = () => {
      const idx = parseInt(inp.getAttribute('data-idx'), 10);
      currentStudents[idx].note = inp.value;
      saveCurrentDraft();
      const tokens = parseNoteTokens(inp.value).map(t => t.toLowerCase());
      const chipContainer = tbody.querySelector(`.quick-note-chips[data-idx="${idx}"]`);
      if (chipContainer) {
        chipContainer.querySelectorAll('.quick-note-chip').forEach(chip => {
          const tag = (chip.getAttribute('data-tag') || '').toLowerCase();
          chip.classList.toggle('active', tokens.includes(tag));
        });
      }
    };
  });

  // Quick note chips click handler
  tbody.querySelectorAll('.quick-note-chip').forEach(chip => {
    chip.onclick = () => {
      const idx = parseInt(chip.getAttribute('data-idx'), 10);
      const tagLabel = chip.getAttribute('data-tag');
      if (!currentStudents[idx] || currentStudents[idx].attendance === 'ABSENT') return;

      const updatedNote = toggleQuickTagInNote(currentStudents[idx].note, tagLabel);
      currentStudents[idx].note = updatedNote;
      saveCurrentDraft();

      const inp = tbody.querySelector(`.st-note-input[data-idx="${idx}"]`);
      if (inp) inp.value = updatedNote;

      const tokens = parseNoteTokens(updatedNote).map(t => t.toLowerCase());
      const chipContainer = tbody.querySelector(`.quick-note-chips[data-idx="${idx}"]`);
      if (chipContainer) {
        chipContainer.querySelectorAll('.quick-note-chip').forEach(c => {
          const t = (c.getAttribute('data-tag') || '').toLowerCase();
          c.classList.toggle('active', tokens.includes(t));
        });
      }
    };
  });

  // Tạo nhận xét cho từng bạn
  tbody.querySelectorAll('.btn-gen-single-comment').forEach(btn => {
    btn.onclick = async () => {
      const idx = parseInt(btn.getAttribute('data-idx'), 10);
      const student = currentStudents[idx];

      if (student.attendance === 'ABSENT') {
        toast.warning(`Học viên "${student.name}" vắng mặt, không thể tạo nhận xét.`);
        return;
      }

      const geminiConfig = getGeminiConfig();
      if (!geminiConfig.key) {
        toast.error('Chưa cấu hình API Key AI. Vui lòng vào tab Cấu hình để nhập API Key.');
        return;
      }

      btn.disabled = true;
      btn.textContent = '⏳ Đang tạo...';

      currentStyleConfig = await loadCommentStyleConfig();
      const styleSig = getStyleSignature(currentStyleConfig);
      const summaryBox = document.getElementById('students-summary-editor');
      const classCode = currentClass ? (currentClass.classCode || currentClass.code || (currentClass.title ? currentClass.title.split('—')[0].trim() : '')) : '';
      const summaryText = summaryBox ? summaryBox.value.trim() : currentSummary;
      try {
        const data = await apiRequest('/api/gemini/comment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            student: { ...student, studentIndex: idx },
            lessonData: {
              classCode,
              title: currentSession ? currentSession.title : 'Buổi học',
              sessionNumber: currentSession ? currentSession.sessionNumber : 1,
              summary: summaryText
            },
            provider: geminiConfig.provider,
            apiKey: geminiConfig.key,
            model: geminiConfig.model,
            styleConfig: currentStyleConfig
          })
        });
        if (data.success && data.comment) {
          student.comment = data.comment;
          student.generatedStyleSignature = styleSig;
          student._lastCommentSignature = `${student.rating}|${student.note || ''}|${styleSig}`;
          saveCurrentDraft();
          toast.success(`Đã tạo nhận xét AI cho ${student.name}.`);
        } else {
          toast.error(`Không thể tạo nhận xét AI: ${data.error || 'Gemini API không trả về kết quả.'}`, 6000);
        }
      } catch (err) {
        toast.error(`Lỗi tạo nhận xét: ${err.message}`, 6000);
      } finally {
        btn.disabled = false;
        btn.innerHTML = `${ICONS.sparkles(13)} Tạo nhận xét`;
      }
    };
  });
}

function bindStudentsEvents() {
  // Nút Đặt lại dữ liệu gốc từ LMS (xóa bản nháp)
  const btnResetDraft = document.getElementById('btn-reset-draft-from-lms');
  if (btnResetDraft) {
    btnResetDraft.onclick = async () => {
      const key = getDraftKey();
      if (key) localStorage.removeItem(key);
      updateDraftBannerUI(false);
      await loadSessionDataFromLms();
      toast.info('Đã khôi phục dữ liệu gốc từ MindX LMS.');
    };
  }

  // Tự động lưu nháp khi chỉnh sửa ô Summary
  const summaryEditorEl = document.getElementById('students-summary-editor');
  if (summaryEditorEl) {
    summaryEditorEl.addEventListener('input', () => {
      currentSummary = summaryEditorEl.value;
      saveCurrentDraft();
    });
  }

  // Nút Chọn lại lớp học
  const btnReselect = document.getElementById('btn-reselect-class');
  if (btnReselect) {
    btnReselect.onclick = () => switchTab('tab-classes');
  }

  // Nút Tạo Summary bằng AI
  const btnGenSummary = document.getElementById('btn-ai-generate-summary');
  const summaryBox = document.getElementById('students-summary-editor');
  if (btnGenSummary && summaryBox) {
    btnGenSummary.onclick = async () => {
      btnGenSummary.disabled = true;
      btnGenSummary.innerHTML = '⏳ AI đang soạn tóm tắt...';

      const geminiConfig = getGeminiConfig();
      try {
        const data = await apiRequest('/api/gemini/summary', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lessonData: {
              title: currentSession ? currentSession.title : 'Bài học',
              sessionNumber: currentSession ? currentSession.sessionNumber : 1,
              summary: summaryBox.value
            },
            provider: geminiConfig.provider,
            apiKey: geminiConfig.key,
            model: geminiConfig.model
          })
        });
        if (data.success && data.summary) {
          summaryBox.value = data.summary;
          currentSummary = data.summary;
          toast.success('Đã tạo nội dung tóm tắt buổi học bằng AI.');
        }
      } catch (err) {
        toast.error(`Lỗi tạo Summary: ${err.message}`);
      } finally {
        btnGenSummary.disabled = false;
        btnGenSummary.innerHTML = `${ICONS.sparkles(14)} Tạo nội dung bằng AI`;
      }
    };
  }

  // Quick rating pills (Đặt nhanh: Tốt, Khá, Xuất sắc)
  document.querySelectorAll('.btn-quick-rate').forEach(btn => {
    btn.onclick = () => {
      const rate = btn.getAttribute('data-rate');
      const isCp = isCurrentSessionCheckpoint();
      currentStudents.forEach(st => {
        if (st.attendance === 'PRESENT') {
          st.rating = rate;
          if (isCp) {
            st.checkpointData = buildAutoMappedCheckpointData(rate, currentCheckpointAreas, st.checkpointData);
          }
        }
      });
      if (isCp) saveCurrentDraft();
      renderStudentsTable();
    };
  });

  // Nút "Chuyển sang Duyệt & Lưu": Chuyển sang tab Duyệt & Lưu và stream 1 lượt gọi Gemini AI đánh chữ trực tiếp
  const btnProceedReview = document.getElementById('btn-proceed-to-review');
  if (btnProceedReview) {
    btnProceedReview.onclick = async () => {
      const summaryText = summaryBox ? summaryBox.value : currentSummary;
      const presentStudents = currentStudents.filter(st => st.attendance !== 'ABSENT');
      if (presentStudents.length === 0) {
        setReviewData(currentClass, currentSession, summaryText, currentStudents);
        switchTab('tab-review');
        return;
      }

      const geminiConfig = getGeminiConfig();
      if (!geminiConfig.key) {
        toast.error('Chưa cấu hình Gemini API Key. Vui lòng vào tab Cấu hình để nhập API Key trước khi tạo nhận xét.', 6000);
        return;
      }

      switchTab('tab-review');
      await runReviewAiStreaming({
        cls: currentClass,
        session: currentSession,
        summary: summaryText,
        students: currentStudents
      });
    };
  }
}

function renderStudentsQuickStyleUI() {
  const summaryEl = document.getElementById('students-style-summary');
  const presetsEl = document.getElementById('students-quick-presets');
  const templatesEl = document.getElementById('students-quick-templates');
  const fmtRow = document.getElementById('students-quick-format-row');
  const btnPara = document.getElementById('btn-students-fmt-paragraph');
  const btnBullets = document.getElementById('btn-students-fmt-bullets');

  if (summaryEl) {
    summaryEl.textContent = formatStyleSummaryLabel(currentStyleConfig);
  }

  if (presetsEl) {
    presetsEl.innerHTML = '';
    COMMENT_PRESETS.forEach((preset) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      const isActive = currentStyleConfig.mode === 'preset' && currentStyleConfig.presetId === preset.id;
      chip.className = `style-chip-btn${isActive ? ' active' : ''}`;
      chip.textContent = preset.name;
      chip.addEventListener('click', async () => {
        currentStyleConfig = await saveCommentStyleConfig({
          ...currentStyleConfig,
          mode: 'preset',
          presetId: preset.id
        });
        renderStudentsQuickStyleUI();
        toast.success(`Đã đổi nhanh phong cách: ${preset.name}`);
      });
      presetsEl.appendChild(chip);
    });
  }

  if (templatesEl) {
    templatesEl.innerHTML = '';
    CUSTOM_CRITERIA_TEMPLATES.forEach((tpl) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      const isActive = currentStyleConfig.mode === 'custom' && (currentStyleConfig.customCriteria || '').trim() === tpl.criteria;
      chip.className = `style-chip-btn${isActive ? ' active' : ''}`;
      chip.textContent = tpl.label;
      chip.addEventListener('click', async () => {
        currentStyleConfig = await saveCommentStyleConfig({
          ...currentStyleConfig,
          mode: 'custom',
          customCriteria: tpl.criteria
        });
        renderStudentsQuickStyleUI();
        toast.success(`Đã chọn bộ tiêu chí: ${tpl.label}`);
      });
      templatesEl.appendChild(chip);
    });
  }

  if (fmtRow) {
    fmtRow.style.display = currentStyleConfig.mode === 'custom' ? 'flex' : 'none';
  }
  if (btnPara) {
    btnPara.classList.toggle('active', currentStyleConfig.outputFormat !== 'bullets');
  }
  if (btnBullets) {
    btnBullets.classList.toggle('active', currentStyleConfig.outputFormat === 'bullets');
  }
}

function bindStudentsQuickStyleEvents() {
  if (isQuickStyleBound) return;
  isQuickStyleBound = true;

  const btnToggle = document.getElementById('btn-students-quick-style');
  const popover = document.getElementById('students-style-popover');
  const btnPara = document.getElementById('btn-students-fmt-paragraph');
  const btnBullets = document.getElementById('btn-students-fmt-bullets');

  if (btnToggle && popover) {
    btnToggle.addEventListener('click', () => {
      const isOpen = popover.style.display === 'flex';
      popover.style.display = isOpen ? 'none' : 'flex';
      btnToggle.textContent = isOpen ? 'Đổi nhanh' : 'Thu gọn';
    });
  }

  if (btnPara) {
    btnPara.addEventListener('click', async () => {
      currentStyleConfig = await saveCommentStyleConfig({
        ...currentStyleConfig,
        outputFormat: 'paragraph'
      });
      renderStudentsQuickStyleUI();
    });
  }

  if (btnBullets) {
    btnBullets.addEventListener('click', async () => {
      currentStyleConfig = await saveCommentStyleConfig({
        ...currentStyleConfig,
        outputFormat: 'bullets'
      });
      renderStudentsQuickStyleUI();
    });
  }
}

function openCheckpointCriteriaModal(studentIdx) {
  const modal = document.getElementById('checkpoint-criteria-modal');
  const titleEl = document.getElementById('cp-modal-title');
  const subEl = document.getElementById('cp-modal-subtitle');
  const bodyEl = document.getElementById('cp-modal-body');
  const btnClose = document.getElementById('btn-cp-modal-close');
  const btnCancel = document.getElementById('btn-cp-modal-cancel');
  const btnSave = document.getElementById('btn-cp-modal-save');
  const student = currentStudents[studentIdx];
  if (!modal || !bodyEl || !student) return;

  const cp = recalculateCheckpointData(
    student.checkpointData || buildAutoMappedCheckpointData(student.rating || 'Khá', currentCheckpointAreas),
    currentCheckpointAreas
  );
  const rateAreas = (Array.isArray(currentCheckpointAreas) ? currentCheckpointAreas : [])
    .filter(a => isCompetencyRateArea(a));

  if (titleEl) titleEl.textContent = `Chi tiết tiêu chí Checkpoint — ${student.name}`;
  if (subEl) {
    subEl.textContent = `Thực hành: ${cp.practiceScore}/5 | Trắc nghiệm: ${cp.checkpointScore}/5 | Năng lực: ${cp.competencyScore}/5 | Tổng: ${cp.totalScore} (Rank ${cp.rank})`;
  }

  let rateSectionHtml = '';
  if (rateAreas.length > 0) {
    const groupsMap = new Map();
    const groupOrder = [];
    rateAreas.forEach(area => {
      const gTitle = String(area.group || area.evaluationTitle || '').trim();
      if (!groupsMap.has(gTitle)) {
        groupsMap.set(gTitle, []);
        groupOrder.push(gTitle);
      }
      groupsMap.get(gTitle).push(area);
    });
    rateSectionHtml = groupOrder.map(gTitle => {
      const header = gTitle
        ? `<div style="font-size: 11.5px; font-weight: 700; color: #475569; text-transform: uppercase; letter-spacing: 0.4px; margin-top: 6px; padding-left: 2px;">${escapeHtml(gTitle)}</div>`
        : '';
      const rows = groupsMap.get(gTitle).map(area => {
        const val = Number(cp.rateGrades?.[area.id] ?? 4);
        return `
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 10px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 6px;">
            <span style="font-size: 13px; font-weight: 600; color: #0F172A;">${escapeHtml(area.name || area.fieldName || 'Tiêu chí năng lực')}</span>
            <select class="form-control cp-modal-rate-select" data-area-id="${escapeHtml(area.id)}" style="width: 110px; font-size: 12.5px; padding: 4px 8px;">
              ${[1, 2, 3, 4, 5].map(n => `<option value="${n}" ${val === n ? 'selected' : ''}>Mức ${n}/5</option>`).join('')}
            </select>
          </div>
        `;
      }).join('');
      return header + rows;
    }).join('');
  } else {
    rateSectionHtml = `
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 10px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 6px;">
        <span style="font-size: 13px; font-weight: 600; color: #0F172A;">Điểm năng lực chung (RATE 1–5)</span>
        <select class="form-control cp-modal-rate-select" data-area-id="_default" style="width: 110px; font-size: 12.5px; padding: 4px 8px;">
          ${[1, 2, 3, 4, 5].map(n => `<option value="${n}" ${(Number(cp.rateGrades?._default ?? 4) === n) ? 'selected' : ''}>Mức ${n}/5</option>`).join('')}
        </select>
      </div>
    `;
  }

  const questionsHtml = (cp.checkpointQuestions || []).map((q, qIdx) => `
    <label style="display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 10px; border: 1px solid #E2E8F0; border-radius: 6px; font-size: 12.5px; cursor: pointer;">
      <span>Câu ${qIdx + 1} (0.5đ)</span>
      <input type="checkbox" class="cp-modal-q-check" data-q-idx="${qIdx}" ${q.result ? 'checked' : ''}>
    </label>
  `).join('');

  bodyEl.innerHTML = `
    <div>
      <div style="font-size: 13px; font-weight: 700; color: #334155; margin-bottom: 8px;">Tiêu chí năng lực (RATE 1–5)</div>
      <div style="display: flex; flex-direction: column; gap: 6px;">${rateSectionHtml}</div>
    </div>
    <div>
      <div style="font-size: 13px; font-weight: 700; color: #334155; margin-bottom: 8px;">Chi tiết 10 câu Trắc nghiệm (0.5đ / câu)</div>
      <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px;">${questionsHtml}</div>
    </div>
  `;

  const close = () => { modal.style.display = 'none'; };
  if (btnClose) btnClose.onclick = close;
  if (btnCancel) btnCancel.onclick = close;
  modal.onclick = (e) => { if (e.target === modal) close(); };

  if (btnSave) {
    btnSave.onclick = () => {
      const nextRateGrades = { ...(cp.rateGrades || {}) };
      bodyEl.querySelectorAll('.cp-modal-rate-select').forEach(sel => {
        const areaId = sel.getAttribute('data-area-id');
        if (areaId) nextRateGrades[areaId] = Number(sel.value) || 4;
      });
      const nextQuestions = (cp.checkpointQuestions || []).map(q => ({ ...q }));
      bodyEl.querySelectorAll('.cp-modal-q-check').forEach(chk => {
        const qIdx = parseInt(chk.getAttribute('data-q-idx'), 10);
        if (nextQuestions[qIdx]) {
          nextQuestions[qIdx].result = chk.checked;
          nextQuestions[qIdx].score = Number(nextQuestions[qIdx].score) > 0 ? Number(nextQuestions[qIdx].score) : 0.5;
        }
      });

      student.checkpointData = recalculateCheckpointData({
        ...cp,
        rateGrades: nextRateGrades,
        checkpointQuestions: nextQuestions
      }, currentCheckpointAreas, student.rating || 'Khá');
      saveCurrentDraft();
      renderStudentsTable();
      close();
      toast.success(`Đã cập nhật tiêu chí Checkpoint cho ${student.name}.`);
    };
  }

  modal.style.display = 'flex';
}
