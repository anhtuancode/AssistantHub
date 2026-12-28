import { isClassExpired, getClassDisplayRole, isOwnSupplySession } from '../services/classVisibility.js';
/**
 * Page 4: Duyệt & Lưu nhận xét LMS (Review Tab Controller)
 * Hiển thị 2 cột rà soát nhận xét, thanh tiến trình trực quan và lưu lên MindX LMS.
 */

import { switchTab } from '../main.js';
import { toast, showConfirm } from '../services/toast.js';
import { handleSessionExpiredIfAny } from '../services/sessionGuard.js';
import { saveCurrentDraft, scheduleDraft, flushDraft, markSessionSavedToLms, syncStudentStatusesToDraft, isCheckpointSession, classifyCourseGroup } from './students.js';
import { getGeminiConfig } from './config.js';
import { loadCommentStyleConfig, getStyleSignature, resolveStyleConfigForCourse } from '../config/commentStyles.js';
import { checkTeacherPointEligibility } from './teacherPoint.js';
import { ICONS } from '../services/icons.js';
import { apiRequest, getCachedClasses } from '../services/apiBridge.js';
import { curriculumService } from '../services/curriculum.js';
import { loadProgressSummary } from '../services/progressSummary.js';
import {
  inferRubricScoresFromStudent,
  buildRubricAnchorHint,
  generateOfflineRobCheckpointComment,
  buildStageCurriculumContext,
  buildCompactHistoryHint
} from '../config/checkpointRubrics.js';
import { analyzeReviewCommentQuality } from '../config/commentQuality.js';

const DEEP_COMMENT_MODE_KEY = 'mindx_deep_comment_mode';

function isDeepCommentModeEnabled() {
  const chk = document.getElementById('chk-review-deep-mode');
  if (chk) return Boolean(chk.checked);
  try {
    const saved = localStorage.getItem(DEEP_COMMENT_MODE_KEY);
    return saved === null ? true : saved === '1';
  } catch (_) {
    return true;
  }
}

let reviewClass = null;
let reviewSession = null;
let reviewSummary = '';
let reviewStudents = [];
let selectedStudentIndex = 0;
let reviewFilterMode = 'all';
let isBatchCancelled = false;
let isBatchRunning = false;
let batchAbortController = null;
let isAiStreaming = false;
let isSingleRegenRunning = false;
let userPickedStudentDuringStream = false;
let isResultModalBound = false;
let isReviewEventsBound = false;

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function populateDefaultLettersForSession14({ force = false } = {}) {
  if (Number(reviewSession ? reviewSession.sessionNumber : null) !== 14) return;
  const classCode = getReviewClassCode();
  const isSemii = /(?:^|[-_])SEMII(?:\d|[-_]|$)/i.test(String(classCode || ''));
  let updated = false;
  for (const st of reviewStudents) {
    if (!st || (st.attendance || '').toUpperCase() === 'ABSENT') continue;
    const existing = st.studentLetter || {};
    const isStaleSemiiFuture = isSemii && /Lộ trình Robotics nâng cao/i.test(String(existing.futureDirection || ''));
    const needLearned = force || !existing.learnedFromMindx || !existing.learnedFromMindx.trim();
    const needSuggest = force || !existing.suggestionsFromMindx || !existing.suggestionsFromMindx.trim();
    const needFuture = force || !existing.futureDirection || !existing.futureDirection.trim() || isStaleSemiiFuture;
    if (!needLearned && !needSuggest && !needFuture) continue;
    try {
      const def = await curriculumService.buildDefaultStudentLetter({
        classCode,
        rating: st.rating || 'Khá',
        note: st.note || ''
      });
      st.studentLetter = {
        ...existing,
        learnedFromMindx: needLearned ? def.learnedFromMindx : existing.learnedFromMindx,
        suggestionsFromMindx: needSuggest ? def.suggestionsFromMindx : existing.suggestionsFromMindx,
        futureDirection: needFuture ? def.futureDirection : existing.futureDirection
      };
      updated = true;
    } catch (err) {
      console.warn('[Review] Lỗi tạo mẫu Thư từ MindX từ giáo trình:', err);
    }
  }
  if (updated) {
    saveCurrentDraft();
    renderReviewUI();
  }
}

export function setReviewData(cls, session, summary, students) {
  reviewClass = cls;
  reviewSession = session;
  reviewSummary = summary || '';
  const all = Array.isArray(students) ? students : [];
  const isCp = isReviewCheckpoint();
  // Ở buổi thường lọc bỏ học viên Vắng mặt; ở buổi Checkpoint giữ toàn bộ học viên để nhập bắt buộc
  reviewStudents = all.filter(s => isStudentRequiredForReview(s, isCp));
  selectedStudentIndex = 0;
  reviewFilterMode = 'all';
  renderReviewUI();
  restoreFillProgress(cls, session);
  if (Number(reviewSession ? reviewSession.sessionNumber : null) === 14) {
    populateDefaultLettersForSession14();
  }
}

async function restoreFillProgress(cls, session) {
  if (!cls || !session?.slotId || !reviewStudents.some(s => ['saving', 'unverified'].includes(s.saveStatus))) return;
  if (isBatchRunning) return;
  try {
    const reply = await apiRequest('/api/automation/fill-status', { method: 'POST', body: {
      classId: cls.classId || cls.id, slotId: session.slotId
    } });
    if (reviewClass !== cls || reviewSession !== session || !reply.report) return;
    const report = reply.report;
    const byStudent = new Map((report.details || []).map(item => [item.studentId, item]));
    const ordinary = !isReviewCheckpoint() && Number(session.sessionNumber) !== 14;
    for (const student of reviewStudents) {
      if (!['saving', 'unverified'].includes(student.saveStatus)) continue;
      const item = byStudent.get(student.studentId || student.id);
      if (ordinary && item?.success && ['SAVED', 'VERIFIED'].includes(item.status) &&
          typeof item.savedContent === 'string' && item.savedContent === student.comment) {
        student.saveStatus = 'saved';
        student.verification = item.verification || 'ACKNOWLEDGED';
        student.saveError = '';
      } else {
        student.saveStatus = 'unverified';
        student.saveError = 'Chưa xác định đầy đủ kết quả lần lưu trước. Hãy đối chiếu LMS.';
      }
    }
    syncStudentStatusesToDraft(reviewStudents);
    renderReviewUI();
  } catch (_) {}
}

function isReviewCheckpoint() {
  if (!reviewClass || !reviewSession) return false;
  return isCheckpointSession(
    getReviewClassCode(),
    reviewSession.sessionNumber,
    reviewClass.courseName || reviewClass.title || ''
  );
}

function markCompletedReview() {
  const required = reviewStudents.filter(s => isStudentRequiredForReview(s, isReviewCheckpoint()));
  if (!required.length || !required.every(s => s.saveStatus === 'saved')) return;
  const fullyReadBack = !isReviewCheckpoint() && Number(reviewSession?.sessionNumber) !== 14 && required.every(s => s.verification === 'READ_BACK');
  if (fullyReadBack) markSessionSavedToLms(reviewStudents);
  else globalThis.window?.dispatchEvent?.(new Event('mindx-comments-saved'));

}

function isStudentRequiredForReview(st, isCp = isReviewCheckpoint()) {
  if (!st) return false;
  if (isCp) return st.canComment !== false;
  return (st.attendance || st.attendanceStatus || 'PRESENT').toUpperCase() !== 'ABSENT';
}

function getReviewClassCode() {
  if (!reviewClass) return '';
  return String(
    reviewClass.classCode ||
    reviewClass.code ||
    (reviewClass.title ? reviewClass.title.split('—')[0].trim() : '') ||
    reviewClass.id ||
    ''
  ).trim();
}

function closeResultModal() {
  if (isBatchRunning) return;
  const modal = document.getElementById('review-result-modal');
  if (modal) {
    modal.style.display = 'none';
  }
}

function bindResultModalEvents() {
  if (isResultModalBound) return;
  isResultModalBound = true;

  const modal = document.getElementById('review-result-modal');
  const closeBtn = document.getElementById('btn-review-result-close');
  if (closeBtn) {
    closeBtn.addEventListener('click', closeResultModal);
  }
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal && !isBatchRunning) {
        closeResultModal();
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    if (isBatchRunning) return;
    const currentModal = document.getElementById('review-result-modal');
    if (!currentModal || currentModal.style.display !== 'flex') return;

    if (e.key === 'Escape') {
      closeResultModal();
    } else if (e.key === 'Enter') {
      const primaryBtn = currentModal.querySelector('#review-result-actions .result-modal-btn-primary, #review-result-actions .btn-primary-red');
      if (primaryBtn) {
        e.preventDefault();
        primaryBtn.click();
      }
    }
  });
}

function createModalButton(labelHtml, className, onClick, isHtml = false) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  if (isHtml) {
    btn.innerHTML = labelHtml;
  } else {
    btn.textContent = labelHtml;
  }
  btn.addEventListener('click', onClick);
  return btn;
}

function showResultModal({ totalCount, savedCount, failedStudents }) {
  const modal = document.getElementById('review-result-modal');
  const iconEl = document.getElementById('review-result-icon');
  const titleEl = document.getElementById('review-result-title');
  const descEl = document.getElementById('review-result-desc');
  const summaryEl = document.getElementById('review-result-summary');
  const errorsEl = document.getElementById('review-result-errors');
  const tpNoteEl = document.getElementById('review-result-tp-note');
  const actionsEl = document.getElementById('review-result-actions');

  if (!modal || !iconEl || !titleEl || !descEl || !summaryEl || !errorsEl || !tpNoteEl || !actionsEl) {
    return;
  }

  const classCode = getReviewClassCode() || 'N/A';
  const sessionNumber = reviewSession && reviewSession.sessionNumber ? reviewSession.sessionNumber : null;
  const failedCount = failedStudents.length;
  const isFullSuccess = failedCount === 0 && savedCount > 0;

  actionsEl.innerHTML = '';
  errorsEl.innerHTML = '';

  const pillClass = isFullSuccess ? 'success' : 'warning';
  const pillText = isFullSuccess
    ? `✓ ${savedCount}/${totalCount} học viên`
    : `! ${savedCount}/${totalCount} học viên (${failedCount} lỗi)`;

  summaryEl.style.display = 'flex';
  summaryEl.innerHTML = `
    <div class="result-summary-row">
      <span class="result-summary-label">Lớp học</span>
      <span class="result-summary-value">${escapeHtml(classCode)}</span>
    </div>
    <div class="result-summary-row">
      <span class="result-summary-label">Buổi học</span>
      <span class="result-summary-value">${sessionNumber ? `Buổi ${sessionNumber}` : 'N/A'}</span>
    </div>
    <div class="result-summary-divider"></div>
    <div class="result-summary-row">
      <span class="result-summary-label">Kết quả</span>
      <span class="result-summary-pill ${pillClass}">${escapeHtml(pillText)}</span>
    </div>
  `;

  if (isFullSuccess) {
    iconEl.className = 'result-modal-icon success';
    iconEl.innerHTML = ICONS.check(26);
    titleEl.textContent = 'Lưu nhận xét thành công!';
    descEl.textContent = 'Toàn bộ nhận xét đã được đồng bộ lên MindX LMS.';

    errorsEl.style.display = 'none';

    const tpEligibility = checkTeacherPointEligibility(reviewClass, reviewSession);
    if (tpEligibility.eligible) {
      tpNoteEl.style.display = 'block';
      tpNoteEl.textContent = `Nhắc nhỏ: Lớp ${tpEligibility.classCode} — Buổi ${tpEligibility.sessionNumber} đủ điều kiện gửi khảo sát Teacher Point.`;
    } else {
      tpNoteEl.style.display = 'none';
    }

    if (reviewClass && reviewClass.isSupply) {
      actionsEl.appendChild(
        createModalButton('Về Lớp & Buổi học', 'result-modal-btn-secondary', () => {
          closeResultModal();
          switchTab('tab-classes');
        })
      );
      actionsEl.appendChild(
        createModalButton('Hoàn tất', 'result-modal-btn-primary', () => {
          closeResultModal();
        })
      );
    } else {
      actionsEl.appendChild(
        createModalButton('Ở lại trang này', 'result-modal-btn-secondary', () => {
          closeResultModal();
        })
      );
      actionsEl.appendChild(
        createModalButton(`<span>Sang Báo bài Zalo</span>${ICONS.arrowRight(16)}`, 'result-modal-btn-primary', () => {
          closeResultModal();
          switchTab('tab-zalo', {
            classCode: classCode === 'N/A' ? '' : classCode,
            sessionNumber
          });
        }, true)
      );
    }
  } else {
    iconEl.className = 'result-modal-icon warning';
    iconEl.innerHTML = ICONS.alertTriangle(26);
    titleEl.textContent = 'Hoàn tất một phần';
    descEl.textContent = `Đã lưu thành công ${savedCount}/${totalCount} học viên. Còn ${failedCount} học viên bị lỗi, vui lòng kiểm tra và lưu lại.`;

    tpNoteEl.style.display = 'none';

    if (failedStudents.length > 0) {
      errorsEl.style.display = 'flex';
      failedStudents.forEach(({ name, reason }) => {
        const item = document.createElement('div');
        item.className = 'result-error-item';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'result-error-name';
        nameSpan.textContent = name;
        item.appendChild(nameSpan);

        if (reason) {
          item.appendChild(document.createTextNode(` — ${reason}`));
        }
        errorsEl.appendChild(item);
      });
    } else {
      errorsEl.style.display = 'none';
    }

    actionsEl.appendChild(
      createModalButton('Vẫn sang Báo bài Zalo', 'result-modal-btn-secondary', () => {
        closeResultModal();
        switchTab('tab-zalo', {
          classCode: classCode === 'N/A' ? '' : classCode,
          sessionNumber
        });
      })
    );
    actionsEl.appendChild(
      createModalButton('OK — Ở lại kiểm tra', 'result-modal-btn-primary', () => {
        closeResultModal();
      })
    );
  }

  modal.style.display = 'flex';
}

function reviewSaveSnapshot(student) {
  return JSON.stringify([reviewClass?.classId || reviewClass?.id, reviewSession?.slotId,
    student.studentId || student.id, student.comment, student.rating,
    student.checkpointData, student.finalData, student.studentLetter, student.studentWork]);
}

function retryPartFor(student) {
  return student.retrySnapshot === reviewSaveSnapshot(student) ? student.retryPart : undefined;
}

function applySaveFailure(student, result) {
  student.saveStatus = result.status === 'PARTIAL' ? 'partial' : result.status === 'UNVERIFIED' ? 'unverified' : 'error';
  student.saveError = result.message || result.error || 'Chưa lưu được nhận xét';
  student.retryPart = result.retryPart || null;
  student.retrySnapshot = result.retryPart ? reviewSaveSnapshot(student) : null;
}

async function runBatchSave(targetIndices, { skipSummary = false } = {}) {
  const btnFillAll = document.getElementById('btn-review-fill-all');
  if (!targetIndices || targetIndices.length === 0) {
    toast.warning('Không có học viên có mặt nào có nội dung nhận xét.');
    return;
  }

  isBatchCancelled = false;
  isBatchRunning = true;
  batchAbortController = new AbortController();

  if (btnFillAll) {
    btnFillAll.disabled = true;
    btnFillAll.innerHTML = '⏳ Đang lưu lên LMS...';
  }

  const shouldSaveSummary = !skipSummary && Boolean(reviewSummary && reviewSummary.trim());
  const batchStudents = targetIndices.map(({ s }) => ({
    id: s.id,
    studentId: s.studentId || s.id,
    name: s.name,
    attendance: s.attendance || 'PRESENT',
    rating: s.rating || 'Khá',
    comment: s.comment,
    checkpointData: s.checkpointData || null,
    finalData: s.finalData || null,
    studentLetter: s.studentLetter || null,
    studentWork: s.studentWork || null,
    retryPart: retryPartFor(s)
  }));

  try {
    updateProgressUI(true, 'Đang kết nối API lưu nhận xét lên MindX LMS...', 5);

    const res = await apiRequest('/api/automation/fill-all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: batchAbortController.signal,
      onProgress: (msg) => {
        if (msg.stage === 'SUMMARY') {
          updateProgressUI(true, 'Đang lưu Tóm tắt buổi học (Summary) qua API...', msg.percent || 5);
        } else if (typeof msg.index === 'number' && targetIndices[msg.index]) {
          const { s, i } = targetIndices[msg.index];
          s.saveStatus = 'saving';
          s.saveError = '';
          scheduleDraft();
          updateReviewStudentStatus(i);
          updateProgressUI(true, `Đang lưu qua API (${msg.current}/${msg.total}): ${s.name}...`, msg.percent || 10);
        }
      },
      onItemDone: (msg) => {
        if (typeof msg.index !== 'number' || !targetIndices[msg.index]) return;
        const { s, i } = targetIndices[msg.index];
        const itemRes = msg.result || {};
        if (itemRes.success && ['SAVED', 'VERIFIED'].includes(itemRes.status)) {
          s.saveStatus = 'saved';
          if (!isReviewCheckpoint()) s.attendance = 'PRESENT';
          s.verification = itemRes.verification || 'ACKNOWLEDGED';
          s.saveError = '';
          s.retryPart = null;
          s.retrySnapshot = null;
          if (itemRes.studentWorkResult && itemRes.studentWorkResult.work) {
            s.studentWork = itemRes.studentWorkResult.work;
          }
        } else if (itemRes.status === 'SKIPPED_ABSENT') {
          s.attendance = 'ABSENT';
          s.saveStatus = 'skipped';
          s.saveError = '';
        } else {
          applySaveFailure(s, itemRes);
        }
        scheduleDraft();
        updateReviewStudentStatus(i);
      },
      body: JSON.stringify({
        classId: reviewClass ? (reviewClass.classId || reviewClass.id || null) : null,
        teacherKey: reviewClass?.teacherKey,
        classCode: getReviewClassCode(),
        slotId: reviewSession?.slotId,
        sessionNumber: reviewSession ? reviewSession.sessionNumber : null,
        summary: shouldSaveSummary ? reviewSummary : '',
        students: batchStudents,
        forceOverwrite: true
      })
    });

    if (res.cancelled || isBatchCancelled || res.code === 'CANCELLED') {
      reviewStudents.filter(s => s.saveStatus === 'saving').forEach(s => { s.saveStatus = 'unverified'; s.saveError = 'Đã dừng khi đang gửi yêu cầu. Hãy kiểm tra LMS.'; });
      syncStudentStatusesToDraft(reviewStudents);
      renderReviewUI();
      toast.warning('Đã dừng tiến trình lưu nhận xét.');
      updateProgressUI(false);
      return;
    }

    if (await handleSessionExpiredIfAny(res)) {
      updateProgressUI(false);
      return;
    }

    if (!res.success && !res.report?.details?.length && (res.message || res.error)) {
      reviewStudents.filter(s => s.saveStatus === 'saving').forEach(s => { s.saveStatus = 'unverified'; s.saveError = 'Chưa xác định kết quả ghi trên LMS.'; });
      syncStudentStatusesToDraft(reviewStudents);
      renderReviewUI();
      const errMsg = res.message || res.error;
      updateProgressUI(false);
      toast.error(`Lưu lên LMS thất bại (${res.code || 'API_ERROR'}): ${errMsg}`, 6000);
      return;
    }

    const isCpNow = isReviewCheckpoint();
    const allPresent = reviewStudents.filter(
      s => isStudentRequiredForReview(s, isCpNow) && s.comment && s.comment.trim()
    );
    const totalSaved = allPresent.filter(s => s.saveStatus === 'saved').length;
    const failedStudents = allPresent
      .filter(s => s.saveStatus !== 'saved')
      .map(s => ({ name: s.name, reason: s.saveError || '' }));

    updateProgressUI(true, `Hoàn tất ${totalSaved}/${allPresent.length} học viên!`, 100);

    if (failedStudents.length === 0) {
      if (totalSaved > 0) {
        markCompletedReview();
      }
      toast.success(`Đã lưu thành công Summary và ${totalSaved}/${allPresent.length} nhận xét lên LMS.`, 4000);
    } else {
      syncStudentStatusesToDraft(reviewStudents);
      toast.warning(`Hoàn tất: ${totalSaved} thành công, ${failedStudents.length} lỗi (bấm "Thử lại" tại học viên bị lỗi).`, 5000);
    }

    showResultModal({
      totalCount: allPresent.length,
      savedCount: totalSaved,
      failedStudents
    });
  } finally {
    flushDraft();
    isBatchRunning = false;
    batchAbortController = null;
    if (btnFillAll) {
      btnFillAll.disabled = false;
      btnFillAll.innerHTML = `${ICONS.send(16)} Lưu tất cả lên LMS`;
    }
  }
}

export function initReviewTab() {
  if (isClassExpired(reviewClass)) setReviewData(null, null, '', []);
  bindReviewEvents();
  bindResultModalEvents();
  renderReviewUI();
}

function updateProgressUI(visible, label = '', percent = 0) {
  const box = document.getElementById('review-progress-box');
  const labelEl = document.getElementById('review-progress-label');
  const pctEl = document.getElementById('review-progress-percent');
  const fillEl = document.getElementById('review-progress-fill');

  if (box) box.style.display = visible ? 'block' : 'none';
  if (labelEl) labelEl.textContent = label;
  if (pctEl) pctEl.textContent = `${percent}%`;
  if (fillEl) fillEl.style.width = `${percent}%`;
}

function renderStatusBadge(st, idx) {
  if (st.saveStatus === 'saving') {
    return '<span class="tag tag-blue" style="font-size: 10.5px;">⏳ Đang lưu...</span>';
  }
  if (st.saveStatus === 'edited') {
    return '<span class="tag tag-amber" title="Nội dung đã chỉnh sửa sau lần lưu trước, cần lưu lại lên LMS.">✎ Chưa lưu sửa</span>';
  }
  if (st.saveStatus === 'saved') {
    if (st.verification === 'EVALUATION_READ_BACK') return '<span class="tag tag-green" title="Đã đối chiếu các vùng điểm và nhận xét từ LMS.">✓ Đã đối chiếu điểm</span>';
    return st.verification === 'READ_BACK'
      ? '<span class="tag tag-green" title="Đã đối chiếu nhận xét từ LMS.">✓ Đã đối chiếu</span>'
      : '<span class="tag tag-yellow" title="Máy chủ đã nhận lệnh, chưa đối chiếu.">Chờ đối chiếu</span>';
  }
  if (st.saveStatus === 'skipped') return '<span class="tag tag-gray">Vắng • Bỏ qua</span>';
  if (st.saveStatus === 'unverified') {
    return '<span class="tag tag-yellow" title="Tải lại buổi học để đối chiếu LMS trước khi lưu lại.">Cần kiểm tra</span>';
  }
  if (st.saveStatus === 'error' || st.saveStatus === 'partial') {
    return `<span class="tag tag-red" style="font-size: 10.5px;">${st.saveStatus === 'partial' ? 'Lưu một phần' : '! Lỗi'}</span>
      <button type="button" class="btn btn-secondary btn-xs btn-retry-single" data-idx="${idx}" style="padding: 1px 6px; font-size: 10.5px;">↻ Thử lại</button>`;
  }
  return '<span style="color: #94A3B8; font-size: 11px;">❯</span>';
}

function updateLeftListSnippet(idx, text) {
  const snippetEl = document.querySelector(`.review-student-item[data-idx="${idx}"] .review-student-snippet`);
  if (!snippetEl) return;
  snippetEl.textContent = text ? `${text.substring(0, 45)}...` : (isAiStreaming ? '⏳ AI đang viết...' : '(Chưa có nhận xét)');
}

function matchesReviewFilter(st, mode = reviewFilterMode) {
  if (!st) return false;
  if (mode === 'unsaved') return st.saveStatus !== 'saved' && st.saveStatus !== 'skipped';
  if (mode === 'attention') return ['edited', 'error', 'partial', 'unverified'].includes(st.saveStatus);
  return true;
}

function getVisibleReviewIndices() {
  const result = [];
  reviewStudents.forEach((st, idx) => {
    if (matchesReviewFilter(st, reviewFilterMode)) result.push(idx);
  });
  return result;
}

function updateReviewFilterCounts() {
  const bar = document.getElementById('review-filter-bar');
  if (!bar) return;
  const unsavedCount = reviewStudents.filter(st => matchesReviewFilter(st, 'unsaved')).length;
  const attentionCount = reviewStudents.filter(st => matchesReviewFilter(st, 'attention')).length;
  bar.querySelectorAll('.review-filter-pill').forEach((btn) => {
    const mode = btn.getAttribute('data-review-filter') || 'all';
    const active = mode === reviewFilterMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    if (mode === 'all') btn.textContent = 'Tất cả';
    else if (mode === 'unsaved') btn.textContent = `Chưa lưu (${unsavedCount})`;
    else if (mode === 'attention') btn.textContent = `Lỗi / Sửa (${attentionCount})`;
  });
}

function renderCommentQualityMeta() {
  const statsEl = document.getElementById('review-comment-stats');
  const warningsEl = document.getElementById('review-comment-warnings');
  const student = reviewStudents[selectedStudentIndex];
  const quality = analyzeReviewCommentQuality(student, reviewStudents, selectedStudentIndex);

  if (statsEl) {
    statsEl.textContent = `${quality.wordCount} từ · ${quality.charCount} ký tự`;
  }
  if (warningsEl) {
    warningsEl.innerHTML = '';
    if (!quality.warnings.length) {
      warningsEl.hidden = true;
    } else {
      warningsEl.hidden = false;
      quality.warnings.forEach((w) => {
        const chip = document.createElement('span');
        chip.className = `review-warn-chip level-${w.level === 'warn' ? 'warn' : 'info'}`;
        chip.textContent = w.text;
        warningsEl.appendChild(chip);
      });
    }
  }
}

function updateReviewStudentStatus(index) {
  const student = reviewStudents[index];
  const status = document.querySelector(`.review-student-item[data-idx="${index}"] [data-review-status]`);
  if (status && student) {
    status.innerHTML = renderStatusBadge(student, index);
    const retry = status.querySelector('.btn-retry-single');
    if (retry) retry.onclick = event => {
      event.stopPropagation();
      saveSingleStudentToLms(index);
    };
  }
  const required = reviewStudents.filter(s => isStudentRequiredForReview(s));
  const saved = required.filter(s => s.saveStatus === 'saved').length;
  const meter = document.getElementById('review-meter');
  if (meter) meter.value = saved;
  const badge = document.getElementById('review-students-count-badge');
  if (badge) badge.textContent = saved + '/' + required.length + ' đã lưu';
  updateReviewFilterCounts();
}

function selectReviewStudent(idx, { scrollIntoView = false } = {}) {
  selectedStudentIndex = idx;
  const leftList = document.getElementById('review-students-left-list');
  let activeItem = null;
  if (leftList) {
    leftList.querySelectorAll('.review-student-item').forEach((el) => {
      const isSelected = parseInt(el.getAttribute('data-idx'), 10) === selectedStudentIndex;
      el.classList.toggle('active', isSelected);
      el.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      if (isSelected) activeItem = el;
    });
  }
  if (scrollIntoView && activeItem) {
    activeItem.scrollIntoView?.({ block: 'nearest' });
  }
  renderReviewDetailPanel();
}

function renderReviewDetailPanel() {
  const isS14 = Number(reviewSession ? reviewSession.sessionNumber : null) === 14;
  const isRobS14 = isS14 && classifyCourseGroup(getReviewClassCode()) === 'ROB';
  const commentLabelEl = document.getElementById('review-comment-label');
  if (commentLabelEl) {
    commentLabelEl.textContent = isRobS14
      ? 'Nhận xét Buổi thuyết trình Robotics (lưu vào mục Xếp hạng giải & Sản phẩm học viên):'
      : (isS14
        ? 'Nhận xét Sản phẩm học viên (Buổi thuyết trình — lưu vào cột Sản phẩm học viên):'
        : 'Nội dung nhận xét (chỉnh sửa trực tiếp):');
  }
  const letterSection = document.getElementById('review-final-letter-section');
  if (letterSection) {
    letterSection.style.display = isS14 ? 'block' : 'none';
  }

  const visibleIndices = getVisibleReviewIndices();
  const pos = visibleIndices.indexOf(selectedStudentIndex);
  const posEl = document.getElementById('review-student-position');
  const prevBtn = document.getElementById('btn-review-prev');
  const nextBtn = document.getElementById('btn-review-next');
  if (posEl) posEl.textContent = pos >= 0 ? `${pos + 1}/${visibleIndices.length}` : `0/${visibleIndices.length}`;
  if (prevBtn) prevBtn.disabled = pos <= 0;
  if (nextBtn) nextBtn.disabled = pos < 0 || pos >= visibleIndices.length - 1;

  const student = reviewStudents[selectedStudentIndex];
  const noteBox = document.getElementById('review-student-note-box');
  const noteTextEl = document.getElementById('review-student-note-text');
  const rawNote = String(student?.note || '').trim();
  if (noteBox && noteTextEl) {
    noteBox.hidden = !rawNote;
    noteTextEl.textContent = rawNote;
  }

  if (student) {
    const nameEl = document.getElementById('review-current-student-name');
    const commentEditor = document.getElementById('review-current-student-comment');
    const ratingTag = document.getElementById('review-current-student-rating');

    if (nameEl) nameEl.textContent = `${student.name} (${student.attendance === 'PRESENT' ? 'Có mặt' : student.attendance === 'UNMARKED' ? 'Chưa điểm danh' : 'Vắng mặt'})`;
    if (commentEditor) commentEditor.value = student.comment || '';
    if (ratingTag) {
      const r = student.rating || 'Khá';
      const isCp = isCheckpointSession(
        getReviewClassCode(),
        reviewSession ? reviewSession.sessionNumber : null,
        reviewClass ? String(reviewClass.courseName || reviewClass.title || '') : ''
      );
      const cp = isCp ? student.checkpointData : null;
      const fd = isS14 ? student.finalData : null;
      if (cp) {
        ratingTag.textContent = `${r} • TH: ${cp.practiceScore ?? 0} | TN: ${cp.checkpointScore ?? 0} | Tổng: ${cp.totalScore ?? 0} (${cp.rank || 'B'})`;
      } else if (fd) {
        ratingTag.textContent = `${r} • Demo: ${fd.demoScore ?? 0} | ĐNL: ${fd.competencyScore ?? 0} | Tổng: ${fd.totalScore ?? 0} (${fd.rank || 'B'})`;
      } else {
        ratingTag.textContent = r;
      }
      if (r === 'Giỏi') ratingTag.className = 'tag tag-green';
      else if (r === 'Khá') ratingTag.className = 'tag tag-blue';
      else if (r === 'Yếu') ratingTag.className = 'tag tag-red';
      else ratingTag.className = 'tag tag-amber';
    }

    if (isS14) {
      const fd = student.finalData || null;
      const scoreSumEl = document.getElementById('review-final-score-summary');
      if (scoreSumEl) {
        const customContentNote = (fd && fd.areaContents && Object.values(fd.areaContents).some(v => String(v || '').trim()))
          ? ' • Đã có nhận xét riêng ở mục Xếp hạng giải'
          : '';
        scoreSumEl.textContent = fd
          ? `Điểm Final: Demo ${fd.demoScore ?? 0}/5 • ĐNL ${fd.competencyScore ?? 0}/5 • Tổng ${fd.totalScore ?? 0}/5 (Rank ${fd.rank || 'B'})${customContentNote}`
          : 'Điểm Final sẽ được tự động tổng hợp khi lưu lên LMS.';
      }
      const letter = student.studentLetter || {};
      const elLearned = document.getElementById('review-letter-learned');
      const elSuggest = document.getElementById('review-letter-suggestions');
      const elFuture = document.getElementById('review-letter-future');
      if (elLearned) elLearned.value = letter.learnedFromMindx || '';
      if (elSuggest) elSuggest.value = letter.suggestionsFromMindx || '';
      if (elFuture) elFuture.value = letter.futureDirection || '';
    }
  }
  renderCommentQualityMeta();
}

function renderReviewUI() {
  const leftList = document.getElementById('review-students-left-list');
  const countBadge = document.getElementById('review-students-count-badge');
  const roleBadge = document.getElementById('review-role-badge');
  const emptyRight = document.getElementById('review-empty-state-box');
  const contentRight = document.getElementById('review-active-content-box');

  const required = reviewStudents.filter(s=>isStudentRequiredForReview(s));
  const saved = required.filter(s=>s.saveStatus==='saved').length;
  const meter = document.getElementById('review-meter');
  if (meter) {
    meter.max = required.length || 1;
    meter.value = saved;
    meter.hidden = !required.length;
  }
  if (countBadge) countBadge.textContent = saved+'/'+required.length+' đã lưu';
  updateReviewFilterCounts();
  if (roleBadge) {
    if (reviewClass) {
      if (isOwnSupplySession(reviewClass, reviewSession)) {
        roleBadge.className = 'tag tag-yellow';
        roleBadge.textContent = reviewSession?.sessionNumber
          ? `Dạy thay (Supply • Buổi ${reviewSession.sessionNumber})`
          : 'Dạy thay (Supply)';
      } else if (getClassDisplayRole(reviewClass).role === 'LEC') {
        roleBadge.className = 'tag tag-blue';
        roleBadge.textContent = 'Chủ nhiệm (LEC)';
      }
      roleBadge.style.display = isOwnSupplySession(reviewClass, reviewSession) || getClassDisplayRole(reviewClass).role === 'LEC' ? 'inline-block' : 'none';
    } else {
      roleBadge.style.display = 'none';
    }
  }

  const hasComments = isAiStreaming || reviewStudents.some(s => s.comment && s.comment.trim());

  if (!hasComments) {
    if (leftList) {
      leftList.innerHTML = `
        <div style="text-align: center; padding: 40px 16px; color: #64748B;">
          <div style="color: #94A3B8; margin-bottom: 8px; display: flex; justify-content: center;">${ICONS.users(26)}</div>
          <div style="font-size: 13px;">Chưa có học viên có mặt nào có nhận xét để duyệt.</div>
        </div>
      `;
    }
    if (emptyRight) emptyRight.style.display = 'block';
    if (contentRight) contentRight.style.display = 'none';
    return;
  }

  if (emptyRight) emptyRight.style.display = 'none';
  if (contentRight) contentRight.style.display = 'block';

  const visibleIndices = getVisibleReviewIndices();
  if (leftList) {
    if (visibleIndices.length === 0 && reviewFilterMode !== 'all') {
      leftList.innerHTML = `
        <div class="review-filter-empty">
          <div>Không có học viên nào khớp bộ lọc hiện tại.</div>
          <button type="button" class="btn btn-secondary btn-xs" id="btn-review-clear-filter">Xem tất cả học viên</button>
        </div>
      `;
      const clearBtn = document.getElementById('btn-review-clear-filter');
      if (clearBtn) {
        clearBtn.onclick = () => {
          reviewFilterMode = 'all';
          renderReviewUI();
        };
      }
    } else {
      leftList.innerHTML = visibleIndices.map((idx) => {
        const st = reviewStudents[idx];
        const isActive = idx === selectedStudentIndex;
        const snippet = st.comment ? (st.comment.substring(0, 45) + '...') : '(Chưa có nhận xét)';

        return `
          <div class="review-student-item ${isActive ? 'active' : ''}" data-idx="${idx}" role="option" tabindex="0" aria-selected="${isActive ? 'true' : 'false'}">
            <div style="min-width: 0; flex: 1;">
              <div style="font-weight: 700; font-size: 13.5px; color: #0F172A; display: flex; align-items: center; gap: 6px;">
                <span>${escapeHtml(st.name)}</span>
              </div>
              <div class="review-student-snippet" style="font-size: 11.5px; color: #64748B; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px;">
                ${escapeHtml(snippet)}
              </div>
            </div>
            <div data-review-status style="display: flex; align-items: center; gap: 4px; flex-shrink: 0;">
              ${renderStatusBadge(st, idx)}
            </div>
          </div>
        `;
      }).join('');

      const itemNodes = Array.from(leftList.querySelectorAll('.review-student-item'));
      itemNodes.forEach((item, pos) => {
        const activateItem = () => {
          if (isAiStreaming) userPickedStudentDuringStream = true;
          selectReviewStudent(parseInt(item.getAttribute('data-idx'), 10));
        };
        item.onclick = (e) => {
          if (e.target.closest('.btn-retry-single')) return;
          activateItem();
        };
        item.addEventListener('keydown', (e) => {
          if (e.target.closest('.btn-retry-single')) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            activateItem();
          } else if (e.key === ' ') {
            if (e.target === item) e.preventDefault();
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            let targetPos = pos;
            if (e.key === 'ArrowDown') targetPos = Math.min(itemNodes.length - 1, pos + 1);
            else if (e.key === 'ArrowUp') targetPos = Math.max(0, pos - 1);
            else if (e.key === 'Home') targetPos = 0;
            else if (e.key === 'End') targetPos = itemNodes.length - 1;
            const targetEl = itemNodes[targetPos];
            if (targetEl) {
              targetEl.focus();
              if (isAiStreaming) userPickedStudentDuringStream = true;
              selectReviewStudent(parseInt(targetEl.getAttribute('data-idx'), 10), { scrollIntoView: true });
            }
          }
        });
        item.addEventListener('keyup', (e) => {
          if (e.key === ' ' && e.target === item) {
            activateItem();
          }
        });
      });

      leftList.querySelectorAll('.btn-retry-single').forEach(btn => {
        btn.onclick = async (e) => {
          e.stopPropagation();
          const idx = parseInt(btn.getAttribute('data-idx'), 10);
          await saveSingleStudentToLms(idx);
        };
      });
    }
  }

  // Render Cột phải: Chi tiết học viên đang chọn
  renderReviewDetailPanel();
}

async function saveSingleStudentToLms(idx) {
  const student = reviewStudents[idx];
  if (student?.saveStatus === 'unverified') { toast.warning('Hãy tải lại buổi học và đối chiếu LMS trước khi lưu lại.'); return false; }
  if (!student || !student.comment || !student.comment.trim()) {
    toast.warning('Học viên chưa có nội dung nhận xét.');
    return false;
  }

  student.saveStatus = 'saving';
  syncStudentStatusesToDraft(reviewStudents);
  selectedStudentIndex = idx;
  updateReviewStudentStatus(idx);
  renderReviewDetailPanel();
  updateProgressUI(true, `Đang lưu nhận xét qua API cho học viên: ${student.name}...`, 40);

  try {
    const data = await apiRequest('/api/automation/comment/single', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        classId: reviewClass ? (reviewClass.classId || reviewClass.id || null) : null,
        teacherKey: reviewClass?.teacherKey,
        classCode: getReviewClassCode(),
        slotId: reviewSession?.slotId,
        sessionNumber: reviewSession ? reviewSession.sessionNumber : null,
        studentName: student.name,
        studentId: student.studentId || student.id,
        rating: student.rating || 'Khá',
        commentText: student.comment,
        checkpointData: student.checkpointData || null,
        finalData: student.finalData || null,
        studentLetter: student.studentLetter || null,
        studentWork: student.studentWork || null,
        retryPart: retryPartFor(student),
        forceOverwrite: true
      })
    });
    if (await handleSessionExpiredIfAny(data)) {
      student.saveStatus = 'error';
      updateReviewStudentStatus(idx);
      if (selectedStudentIndex === idx) renderReviewDetailPanel();
      updateProgressUI(false);
      return false;
    }
    if (data.success && ['SAVED', 'VERIFIED'].includes(data.status)) {
      student.saveStatus = 'saved';
      if (!isReviewCheckpoint()) student.attendance = 'PRESENT';
      student.verification = data.verification || 'ACKNOWLEDGED';
      student.retryPart = null;
      student.retrySnapshot = null;
      if (data.studentWorkResult && data.studentWorkResult.work) {
        student.studentWork = data.studentWorkResult.work;
      }
      const isCpNow = isReviewCheckpoint();
      const allPresent = reviewStudents.filter(
        s => isStudentRequiredForReview(s, isCpNow) && s.comment && s.comment.trim()
      );
      if (allPresent.length > 0 && allPresent.every(s => s.saveStatus === 'saved')) {
        markCompletedReview();
      } else {
        syncStudentStatusesToDraft(reviewStudents);
      }
      updateReviewStudentStatus(idx);
      if (selectedStudentIndex === idx) renderReviewDetailPanel();
      updateProgressUI(true, `Đã lưu nhận xét qua API cho ${student.name}!`, 100);
      toast.success(`Đã lưu nhận xét cho "${student.name}" lên LMS qua API.`);
      return true;
    }
    if (data.status === 'SKIPPED_ABSENT') {
      student.attendance = 'ABSENT';
      student.saveStatus = 'skipped';
      syncStudentStatusesToDraft(reviewStudents);
      updateReviewStudentStatus(idx);
      if (selectedStudentIndex === idx) renderReviewDetailPanel();
      updateProgressUI(false);
      toast.info('Bỏ qua học viên vắng mặt theo điểm danh LMS.');
      return false;
    }
    applySaveFailure(student, data);
    syncStudentStatusesToDraft(reviewStudents);
    updateReviewStudentStatus(idx);
    if (selectedStudentIndex === idx) renderReviewDetailPanel();
    updateProgressUI(false);
    toast.error(`Lưu thất bại (${student.name}): ${student.saveError}`, 6000);
    return false;
  } catch (err) {
    student.saveStatus = 'error';
    syncStudentStatusesToDraft(reviewStudents);
    updateReviewStudentStatus(idx);
    if (selectedStudentIndex === idx) renderReviewDetailPanel();
    toast.error(`Lỗi thực thi: ${err.message}`);
    return false;
  }
}

function bindReviewEvents() {
  if (isReviewEventsBound) return;
  isReviewEventsBound = true;

  const btnEmptyAi = document.getElementById('btn-review-empty-trigger-ai');
  if (btnEmptyAi) {
    btnEmptyAi.onclick = () => switchTab('tab-students');
  }

  // Bộ lọc trạng thái học viên cột trái
  const filterBar = document.getElementById('review-filter-bar');
  if (filterBar) {
    filterBar.querySelectorAll('.review-filter-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        reviewFilterMode = btn.getAttribute('data-review-filter') || 'all';
        const visible = getVisibleReviewIndices();
        if (visible.length > 0 && !visible.includes(selectedStudentIndex)) {
          selectedStudentIndex = visible[0];
        }
        renderReviewUI();
      });
    });
  }

  const navigateVisibleStudent = (delta) => {
    const visible = getVisibleReviewIndices();
    if (!visible.length) return;
    const currentPos = visible.indexOf(selectedStudentIndex);
    const nextPos = currentPos === -1 ? 0 : Math.max(0, Math.min(visible.length - 1, currentPos + delta));
    if (visible[nextPos] !== undefined) {
      if (isAiStreaming) userPickedStudentDuringStream = true;
      selectReviewStudent(visible[nextPos], { scrollIntoView: true });
    }
  };

  const btnPrev = document.getElementById('btn-review-prev');
  const btnNext = document.getElementById('btn-review-next');
  if (btnPrev) btnPrev.onclick = () => navigateVisibleStudent(-1);
  if (btnNext) btnNext.onclick = () => navigateVisibleStudent(1);

  const btnCopySingle = document.getElementById('btn-review-copy-single');
  if (btnCopySingle) {
    btnCopySingle.onclick = async () => {
      const st = reviewStudents[selectedStudentIndex];
      const text = String(st?.comment || '').trim();
      if (!text) {
        toast.warning('Học viên chưa có nội dung nhận xét để sao chép.');
        return;
      }
      try {
        await navigator.clipboard?.writeText(text);
        toast.success(`Đã sao chép nhận xét của ${st.name}.`);
      } catch (err) {
        toast.error(`Không thể sao chép nhận xét: ${err.message}`);
      }
    };
  }

  // Lưu chỉnh sửa nhận xét & đồng bộ bản nháp
  const commentEditor = document.getElementById('review-current-student-comment');
  if (commentEditor) {
    commentEditor.addEventListener('input', () => {
      const st = reviewStudents[selectedStudentIndex];
      if (!st) return;
      st.comment = commentEditor.value;
      if (st.saveStatus === 'saved') {
        st.saveStatus = 'edited';
        st.verification = '';
        updateReviewStudentStatus(selectedStudentIndex);
      }
      updateLeftListSnippet(selectedStudentIndex, commentEditor.value);
      renderCommentQualityMeta();
      scheduleDraft();
    });
  }

  // Lưu chỉnh sửa 3 ô Thư từ MindX (Buổi 14) & đồng bộ bản nháp
  const bindLetterField = (elId, fieldKey) => {
    const el = document.getElementById(elId);
    if (!el) return;
    el.addEventListener('input', () => {
      const st = reviewStudents[selectedStudentIndex];
      if (!st) return;
      if (!st.studentLetter) st.studentLetter = {};
      st.studentLetter[fieldKey] = el.value;
      if (st.saveStatus === 'saved') {
        st.saveStatus = 'edited';
        st.verification = '';
        updateReviewStudentStatus(selectedStudentIndex);
      }
      scheduleDraft();
    });
  };
  bindLetterField('review-letter-learned', 'learnedFromMindx');
  bindLetterField('review-letter-suggestions', 'suggestionsFromMindx');
  bindLetterField('review-letter-future', 'futureDirection');

  const btnRefreshLetter = document.getElementById('btn-review-refresh-letter');
  if (btnRefreshLetter) {
    btnRefreshLetter.onclick = async () => {
      await populateDefaultLettersForSession14({ force: true });
      toast.success('Đã làm mới mẫu Thư từ MindX theo lộ trình giáo trình mới nhất.');
    };
  }

  // Nút Lưu học viên này
  const btnFillSingle = document.getElementById('btn-review-fill-single');
  if (btnFillSingle) {
    btnFillSingle.onclick = async () => {
      const student = reviewStudents[selectedStudentIndex];
      if (!student || !student.comment || !student.comment.trim()) {
        toast.warning('Học viên chưa có nội dung nhận xét.');
        return;
      }
      if (!isStudentRequiredForReview(student)) {
        toast.warning(`Học viên "${student.name}" vắng mặt, hệ thống sẽ bỏ qua.`);
        return;
      }

      const ok = await showConfirm(`Xác nhận lưu nhận xét cho "${student.name}" lên MindX LMS qua API?`, {
        title: 'Lưu nhận xét học viên',
        confirmText: 'Lưu lên LMS'
      });
      if (!ok) return;

      btnFillSingle.disabled = true;
      btnFillSingle.textContent = '⏳ Đang lưu lên LMS...';
      const index = selectedStudentIndex;
      const okSaved = await saveSingleStudentToLms(index);
      if (okSaved && selectedStudentIndex === index && reviewStudents[index] === student) {
        const next = reviewStudents.findIndex((s,i)=>i>index && isStudentRequiredForReview(s) && s.saveStatus!=='saved');
        if (next>=0) selectReviewStudent(next, { scrollIntoView: true });
      }
      btnFillSingle.disabled = false;
      btnFillSingle.textContent = 'Lưu học viên này';
    };
  }

  // Nút Viết lại AI riêng cho học viên đang chọn
  const btnRegenSingle = document.getElementById('btn-review-regen-single');
  if (btnRegenSingle) {
    btnRegenSingle.onclick = async () => {
      await regenerateSingleStudentAi(selectedStudentIndex);
    };
  }

  // Nút Lưu tất cả lên LMS (Progress Bar trực quan + cập nhật icon từng học viên)
  const btnFillAll = document.getElementById('btn-review-fill-all');
  if (btnFillAll) {
    btnFillAll.onclick = async () => {
      const isCpNow = isReviewCheckpoint();
      const presentIndices = reviewStudents
        .map((s, i) => ({ s, i }))
        .filter(({ s }) => isStudentRequiredForReview(s, isCpNow) && s.comment && s.comment.trim() && !['saved', 'unverified', 'saving'].includes(s.saveStatus));

      if (presentIndices.length === 0) {
        toast.warning('Không có học viên có mặt nào có nội dung nhận xét.');
        return;
      }

      let nameLeakCount = 0;
      let dupCount = 0;
      let shortCount = 0;
      let warnedStudents = 0;
      for (const { s, i } of presentIndices) {
        const quality = analyzeReviewCommentQuality(s, reviewStudents, i);
        const warnings = Array.isArray(quality?.warnings) ? quality.warnings : [];
        if (warnings.some(w => w.code === 'NAME_LEAK')) nameLeakCount++;
        if (warnings.some(w => w.code === 'DUPLICATE')) dupCount++;
        if (warnings.some(w => w.code === 'TOO_SHORT')) shortCount++;
        if (warnings.some(w => w.level === 'warn')) warnedStudents++;
      }

      let confirmMessage = `1. Lưu Tóm tắt buổi học (Summary) lên LMS qua API.\n2. Lần lượt lưu nhận xét cho ${presentIndices.length} học viên có mặt qua GraphQL API.`;
      if (warnedStudents > 0) {
        const parts = [];
        if (nameLeakCount > 0) parts.push(`${nameLeakCount} có dấu hiệu chèn tên`);
        if (dupCount > 0) parts.push(`${dupCount} trùng lặp nội dung`);
        if (shortCount > 0) parts.push(`${shortCount} hơi ngắn`);
        confirmMessage += `\n\n⚠️ Lưu ý chất lượng: Có ${warnedStudents} học viên có cảnh báo (${parts.join(', ')}). Bạn vẫn có thể lưu ngay hoặc Hủy để rà lại.`;
      }

      const ok = await showConfirm(
        confirmMessage,
        {
          title: 'Xác nhận lưu tất cả lên LMS',
          confirmText: 'Lưu tất cả lên LMS'
        }
      );
      if (!ok) return;

      await runBatchSave(presentIndices, { skipSummary: false });
    };
  }

  // Công tắc Chế độ nhận xét Chuyên sâu (Lịch sử + Rubric)
  const chkDeepMode = document.getElementById('chk-review-deep-mode');
  if (chkDeepMode) {
    try {
      const saved = localStorage.getItem(DEEP_COMMENT_MODE_KEY);
      chkDeepMode.checked = saved === null ? true : saved === '1';
    } catch (_) {
      chkDeepMode.checked = true;
    }
    chkDeepMode.onchange = () => {
      try { localStorage.setItem(DEEP_COMMENT_MODE_KEY, chkDeepMode.checked ? '1' : '0'); } catch (_) {}
    };
  }

  // Nút Tạo lại nhận xét AI theo cấu hình phong cách mới nhất
  const btnRegenerateAi = document.getElementById('btn-review-regenerate-ai');
  if (btnRegenerateAi) {
    btnRegenerateAi.onclick = async () => {
      const isCpNow = isReviewCheckpoint();
      const eligible = reviewStudents.filter(
        s => isStudentRequiredForReview(s, isCpNow) && (s.attendance || '').toUpperCase() !== 'ABSENT'
      );
      const savedCount = eligible.filter(s => s.saveStatus === 'saved').length;
      const unsavedCount = eligible.length - savedCount;
      const hasAnyComment = eligible.some(s => s.comment && s.comment.trim());

      if (savedCount > 0 && unsavedCount > 0) {
        const ok = await showConfirm(
          `Hiện có ${savedCount} học viên đã lưu lên LMS và ${unsavedCount} học viên chưa lưu.\n\nChỉ tạo lại nhận xét AI cho ${unsavedCount} học viên chưa lưu (giữ nguyên ${savedCount} học viên đã lưu). Nếu muốn viết lại bạn đã lưu, hãy dùng nút "✨ Viết lại bạn này".`,
          { title: 'Tạo lại nhận xét AI', confirmText: `Tạo lại ${unsavedCount} học viên` }
        );
        if (!ok) return;
        await runReviewAiStreaming({ forceAll: true, skipSaved: true });
      } else if (savedCount > 0 && unsavedCount === 0) {
        const ok = await showConfirm(
          `Tất cả ${savedCount} học viên đã được lưu lên LMS.\n\nBạn có chắc chắn muốn tạo lại AI và ghi đè toàn bộ nội dung đã lưu?`,
          { title: 'Ghi đè toàn bộ nhận xét đã lưu?', confirmText: 'Ghi đè tất cả', danger: true }
        );
        if (!ok) return;
        await runReviewAiStreaming({ forceAll: true, skipSaved: false });
      } else if (hasAnyComment) {
        const ok = await showConfirm(
          `Tạo lại nhận xét AI cho toàn bộ ${eligible.length} học viên? Nội dung hiện tại sẽ bị thay thế.`,
          { title: 'Xác nhận tạo lại nhận xét AI', confirmText: 'Tạo lại tất cả' }
        );
        if (!ok) return;
        await runReviewAiStreaming({ forceAll: true, skipSaved: false });
      } else {
        await runReviewAiStreaming({ forceAll: true, skipSaved: false });
      }
    };
  }

  // Nút Dừng / Hủy
  const btnCancelAuto = document.getElementById('btn-review-cancel-auto');
  if (btnCancelAuto) {
    btnCancelAuto.onclick = async () => {
      isBatchCancelled = true;
      if (batchAbortController && !batchAbortController.signal.aborted) {
        batchAbortController.abort();
      }
      else await apiRequest('/api/automation/cancel', { method: 'POST' });
      toast.info('Đã gửi lệnh dừng tiến trình.');
    };
  }

  // Phím tắt duyệt nhanh ở tab Review
  document.addEventListener('keydown', (e) => {
    const tab = document.getElementById('tab-review');
    if (!tab || !tab.classList.contains('active')) return;
    if (document.querySelector('dialog[open]')) return;
    const resultModal = document.getElementById('review-result-modal');
    const cpModal = document.getElementById('checkpoint-criteria-modal');
    if ((resultModal && resultModal.style.display === 'flex') || (cpModal && cpModal.style.display === 'flex')) {
      return;
    }

    if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      navigateVisibleStudent(e.key === 'ArrowDown' ? 1 : -1);
      return;
    }

    if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
      e.preventDefault();
      if (isBatchRunning || isAiStreaming || isSingleRegenRunning) return;
      const st = reviewStudents[selectedStudentIndex];
      if (!st || !isStudentRequiredForReview(st) || !st.comment || !st.comment.trim() || st.saveStatus === 'unverified') {
        return;
      }
      saveSingleStudentToLms(selectedStudentIndex);
    }
  });
}

function setStreamingButtonsState(streaming) {
  const btnRegenerateAi = document.getElementById('btn-review-regenerate-ai');
  const btnFillAll = document.getElementById('btn-review-fill-all');
  const btnFillSingle = document.getElementById('btn-review-fill-single');
  const btnRegenSingle = document.getElementById('btn-review-regen-single');

  if (btnFillAll) btnFillAll.disabled = streaming;
  if (btnFillSingle) btnFillSingle.disabled = streaming;
  if (btnRegenSingle) btnRegenSingle.disabled = streaming || isSingleRegenRunning;
  if (btnRegenerateAi) {
    btnRegenerateAi.disabled = streaming;
    if (!streaming) {
      btnRegenerateAi.innerHTML = `${ICONS.sparkles(14)} ✨ Tạo lại nhận xét AI`;
    }
  }
}

async function collectReviewAiContext(targetIndices, { classCode, isCp, deepMode }) {
  const sessionNum = reviewSession ? Number(reviewSession.sessionNumber) : 1;
  let lessonHardware = '';
  let lessonObjectives = [];
  let stageContext = '';
  try {
    const courseCode = curriculumService.extractCourseCode(classCode);
    if (courseCode) {
      const courseData = await curriculumService.getMergedCourseData(courseCode);
      const currSession = courseData?.sessions?.find(s => Number(s.sessionNumber) === sessionNum);
      if (currSession) {
        lessonHardware = String(currSession.hardwareAndCommands || '').trim();
        lessonObjectives = Array.isArray(currSession.objectives) ? currSession.objectives : [];
      }
      if (deepMode) {
        stageContext = buildStageCurriculumContext(courseData, sessionNum, { isCheckpoint: isCp });
      }
    }
  } catch (_) {}

  const historyHintsByIdx = new Map();
  if (deepMode) {
    try {
      const cachedClasses = await getCachedClasses(Infinity);
      const teacherKey = cachedClasses?.teacherKey || reviewClass?.teacherKey || '';
      const classId = reviewClass?.classId || reviewClass?.id || '';
      if (teacherKey && classId) {
        await Promise.all(targetIndices.map(async (realIdx) => {
          const st = reviewStudents[realIdx];
          const studentId = st?.studentId || st?.id;
          if (!studentId) return;
          const summary = await loadProgressSummary({ teacherKey, classId, studentId }).catch(() => null);
          const hint = buildCompactHistoryHint({ progressSummary: summary });
          if (hint) historyHintsByIdx.set(realIdx, hint);
        }));
      }
    } catch (_) {}
  }

  return { sessionNum, lessonHardware, lessonObjectives, stageContext, historyHintsByIdx };
}

async function regenerateSingleStudentAi(idx) {
  if (isBatchRunning) {
    toast.warning('Đang có tiến trình lưu nhận xét chạy, vui lòng chờ hoàn tất.');
    return false;
  }
  if (isAiStreaming || isSingleRegenRunning) {
    toast.warning('AI đang tạo nhận xét, vui lòng chờ giây lát.');
    return false;
  }

  const st = reviewStudents[idx];
  if (!st) {
    toast.warning('Chưa chọn học viên để viết lại nhận xét.');
    return false;
  }
  if ((st.attendance || '').toUpperCase() === 'ABSENT') {
    toast.warning(`Học viên "${st.name}" vắng mặt nên không cần tạo lại nhận xét.`);
    return false;
  }

  const classCode = getReviewClassCode();
  const courseGroup = classifyCourseGroup(classCode);
  const isCp = isReviewCheckpoint();
  const deepMode = isDeepCommentModeEnabled();
  const rawStyleConfig = await loadCommentStyleConfig();
  const styleConfig = resolveStyleConfigForCourse(rawStyleConfig, courseGroup);
  const styleSig = `${getStyleSignature(styleConfig)}|deep:${deepMode ? 1 : 0}`;
  const geminiConfig = getGeminiConfig();

  if (!geminiConfig.key) {
    if (isCp && courseGroup === 'ROB') {
      st.comment = generateOfflineRobCheckpointComment(st, idx);
      st.generatedStyleSignature = styleSig;
      st._lastCommentSignature = `${st.rating || 'Khá'}|${st.note || ''}|${styleSig}`;
      if (st.saveStatus === 'saved') {
        st.saveStatus = 'edited';
        st.verification = '';
      }
      if (selectedStudentIndex === idx) renderReviewDetailPanel();
      updateLeftListSnippet(idx, st.comment);
      updateReviewStudentStatus(idx);
      scheduleDraft();
      toast.info(`Đã tạo lại nhận xét Checkpoint ROB offline cho ${st.name}.`);
      return true;
    }
    toast.error('Chưa cấu hình API Key AI. Vui lòng vào tab Cấu hình để nhập API Key.', 6000);
    return false;
  }

  const btnRegenSingle = document.getElementById('btn-review-regen-single');
  isSingleRegenRunning = true;
  if (btnRegenSingle) {
    btnRegenSingle.disabled = true;
    btnRegenSingle.textContent = '⏳ Đang viết lại...';
  }

  try {
    const {
      sessionNum,
      lessonHardware,
      lessonObjectives,
      stageContext,
      historyHintsByIdx
    } = await collectReviewAiContext([idx], { classCode, isCp, deepMode });

    const rubricHint = (deepMode && isCp && courseGroup === 'ROB')
      ? buildRubricAnchorHint(inferRubricScoresFromStudent(st), idx)
      : '';

    const data = await apiRequest('/api/gemini/comment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        student: {
          id: st.id,
          studentId: st.studentId,
          name: st.name,
          attendance: st.attendance,
          rating: st.rating,
          note: st.note,
          studentIndex: idx,
          historyHint: historyHintsByIdx.get(idx) || '',
          rubricHint
        },
        lessonData: {
          classCode,
          courseName: reviewClass ? String(reviewClass.courseName || reviewClass.title || '') : '',
          title: reviewSession ? reviewSession.title : 'Buổi học',
          sessionNumber: sessionNum,
          summary: reviewSummary,
          hardwareAndCommands: lessonHardware,
          objectives: lessonObjectives,
          stageContext
        },
        styleConfig,
        provider: geminiConfig.provider,
        model: geminiConfig.model,
        apiKey: geminiConfig.key
      })
    });

    if (!data.success || !data.comment) {
      toast.error(`Không thể viết lại nhận xét cho ${st.name}: ${data.error || data.message || 'Lỗi không xác định.'}`, 6000);
      return false;
    }

    st.comment = data.comment;
    st.generatedStyleSignature = styleSig;
    st._lastCommentSignature = `${st.rating || 'Khá'}|${st.note || ''}|${styleSig}`;
    if (st.saveStatus === 'saved') {
      st.saveStatus = 'edited';
      st.verification = '';
    }
    if (selectedStudentIndex === idx) renderReviewDetailPanel();
    updateLeftListSnippet(idx, st.comment);
    updateReviewStudentStatus(idx);
    scheduleDraft();
    toast.success(`Đã viết lại nhận xét AI cho ${st.name}.`);
    return true;
  } catch (err) {
    toast.error(`Lỗi gọi Gemini AI: ${err.message}`, 6000);
    return false;
  } finally {
    isSingleRegenRunning = false;
    if (btnRegenSingle) {
      btnRegenSingle.disabled = isAiStreaming;
      btnRegenSingle.textContent = '✨ Viết lại bạn này';
    }
  }
}

export async function runReviewAiStreaming({ cls = reviewClass, session = reviewSession, summary = reviewSummary, students = null, forceAll = false, skipSaved = false } = {}) {
  if (isBatchRunning) {
    toast.warning('Đang có tiến trình lưu nhận xét chạy, vui lòng chờ hoàn tất.');
    return false;
  }
  if (isAiStreaming || isSingleRegenRunning) {
    toast.warning('AI đang tạo nhận xét, vui lòng chờ giây lát.');
    return false;
  }

  if (students !== null) {
    reviewClass = cls;
    reviewSession = session;
    reviewSummary = summary || '';
    const all = Array.isArray(students) ? students : [];
    const isCp = isReviewCheckpoint();
    reviewStudents = all.filter(s => isStudentRequiredForReview(s, isCp));
    selectedStudentIndex = 0;
    reviewFilterMode = 'all';
  }

  if (reviewStudents.length === 0) {
    renderReviewUI();
    return true;
  }

  const classCode = getReviewClassCode();
  const courseGroup = classifyCourseGroup(classCode);
  const isCp = isReviewCheckpoint();
  const deepMode = isDeepCommentModeEnabled();
  const rawStyleConfig = await loadCommentStyleConfig();
  const styleConfig = resolveStyleConfigForCourse(rawStyleConfig, courseGroup);
  const styleSig = `${getStyleSignature(styleConfig)}|deep:${deepMode ? 1 : 0}`;

  const targetIndices = [];
  reviewStudents.forEach((st, idx) => {
    if (st.attendance === "ABSENT") {
      if (!st.comment?.trim()) st.comment = st.note?.trim() || "Học viên vắng mặt trong buổi học nên chưa có đủ cơ sở đánh giá.";
      return;
    }
    if (skipSaved && st.saveStatus === 'saved') {
      return;
    }
    const currentSig = `${st.rating || 'Khá'}|${st.note || ''}|${styleSig}`;
    const hasValidComment = Boolean(st.comment && st.comment.trim());
    if (forceAll || !hasValidComment || st._lastCommentSignature !== currentSig) {
      targetIndices.push(idx);
    }
  });

  if (targetIndices.length === 0) {
    if (Number(reviewSession ? reviewSession.sessionNumber : null) === 14) {
      await populateDefaultLettersForSession14();
    }
    renderReviewUI();
    toast.success('Nhận xét của tất cả học viên đã khớp ghi chú & tiêu chí hiện tại (0 request AI).');
    return true;
  }

  const geminiConfig = getGeminiConfig();
  if (!geminiConfig.key) {
    if (isCp && courseGroup === 'ROB') {
      targetIndices.forEach((realIdx) => {
        const st = reviewStudents[realIdx];
        st.comment = generateOfflineRobCheckpointComment(st, realIdx);
        st.generatedStyleSignature = styleSig;
        st._lastCommentSignature = `${st.rating || 'Khá'}|${st.note || ''}|${styleSig}`;
      });
      saveCurrentDraft();
      renderReviewUI();
      toast.info(`Đã tạo nhận xét Checkpoint ROB theo dàn ý Rubric chuẩn (chế độ Offline — không dùng AI) cho ${targetIndices.length} học viên.`, 6000);
      return true;
    }
    toast.error('Chưa cấu hình API Key AI. Vui lòng vào tab Cấu hình để nhập API Key.', 6000);
    return false;
  }

  isAiStreaming = true;
  userPickedStudentDuringStream = false;
  const activeEditor = document.getElementById('review-current-student-comment');
  if (activeEditor) activeEditor.classList.add('mh-ai-streaming-active');
  targetIndices.forEach((idx) => {
    const st = reviewStudents[idx];
    st.comment = '';
    if (['saved', 'edited', 'error', 'partial', 'unverified'].includes(st.saveStatus)) {
      st.retryPart = null;
      st.retrySnapshot = null;
      st.saveStatus = '';
      st.saveError = '';
    }
  });

  renderReviewUI();
  setStreamingButtonsState(true);

  const btnRegenerateAi = document.getElementById('btn-review-regenerate-ai');
  if (btnRegenerateAi) {
    btnRegenerateAi.innerHTML = `${ICONS.loader(14)} AI đang viết (1/${targetIndices.length})...`;
  }

  // Gom ngữ cảnh 3 tầng (Giáo trình buổi/chặng + Lịch sử học viên đã cache + Rubric Checkpoint ROB)
  const {
    sessionNum,
    lessonHardware,
    lessonObjectives,
    stageContext,
    historyHintsByIdx
  } = await collectReviewAiContext(targetIndices, { classCode, isCp, deepMode });

  const pendingStreamUpdates = new Map();
  let streamRafId = null;
  const flushStreamUpdates = () => {
    streamRafId = null;
    if (pendingStreamUpdates.size === 0) return;
    const entries = Array.from(pendingStreamUpdates.entries());
    pendingStreamUpdates.clear();
    let shouldSyncActive = false;

    for (const [realIdx, comment] of entries) {
      const st = reviewStudents[realIdx];
      if (!st) continue;
      st.comment = comment;
      if (!userPickedStudentDuringStream && selectedStudentIndex !== realIdx) {
        selectedStudentIndex = realIdx;
        shouldSyncActive = true;
      }
      if (selectedStudentIndex === realIdx) {
        const nameEl = document.getElementById('review-current-student-name');
        const commentEditor = document.getElementById('review-current-student-comment');
        if (nameEl) {
          const att = st.attendance;
          nameEl.textContent = `${st.name} (${att === 'PRESENT' ? 'Có mặt' : att === 'UNMARKED' ? 'Chưa điểm danh' : 'Vắng mặt'})`;
        }
        if (commentEditor) {
          commentEditor.value = comment;
          commentEditor.scrollTop = commentEditor.scrollHeight;
        }
      }
      updateLeftListSnippet(realIdx, comment);
    }

    if (shouldSyncActive && !userPickedStudentDuringStream) {
      document.querySelectorAll('.review-student-item').forEach((el) => {
        const isSelected = parseInt(el.getAttribute('data-idx'), 10) === selectedStudentIndex;
        el.classList.toggle('active', isSelected);
        el.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      });
    }
  };

  try {
    const data = await apiRequest('/api/gemini/batch-comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      onProgress: ({ current, total }) => {
        if (btnRegenerateAi) {
          btnRegenerateAi.innerHTML = `${ICONS.loader(14)} AI đang viết (${current}/${total})...`;
        }
      },
      onStream: ({ batchId, comment }) => {
        const realIdx = (typeof batchId === 'number' && batchId >= 0 && batchId < targetIndices.length)
          ? targetIndices[batchId]
          : -1;
        if (realIdx < 0 || !reviewStudents[realIdx]) return;

        pendingStreamUpdates.set(realIdx, comment);
        if (typeof requestAnimationFrame !== 'function') {
          flushStreamUpdates();
        } else if (streamRafId === null) {
          streamRafId = requestAnimationFrame(flushStreamUpdates);
        }
      },
      body: JSON.stringify({
        students: targetIndices.map((realIdx) => {
          const st = reviewStudents[realIdx];
          const rubricHint = (deepMode && isCp && courseGroup === 'ROB')
            ? buildRubricAnchorHint(inferRubricScoresFromStudent(st), realIdx)
            : '';
          return {
            id: st.id,
            studentId: st.studentId,
            name: st.name,
            attendance: st.attendance,
            rating: st.rating,
            note: st.note,
            studentIndex: realIdx,
            historyHint: historyHintsByIdx.get(realIdx) || '',
            rubricHint
          };
        }),
        lessonData: {
          classCode,
          courseName: reviewClass ? String(reviewClass.courseName || reviewClass.title || '') : '',
          title: reviewSession ? reviewSession.title : 'Buổi học',
          sessionNumber: sessionNum,
          summary: reviewSummary,
          hardwareAndCommands: lessonHardware,
          objectives: lessonObjectives,
          stageContext
        },
        provider: geminiConfig.provider,
        apiKey: geminiConfig.key,
        model: geminiConfig.model,
        styleConfig
      })
    });

    if (!data.success || !Array.isArray(data.results)) {
      toast.error(`Không thể gọi Gemini AI: ${data.error || 'Lỗi không xác định khi tạo nhận xét.'}`, 7000);
      return false;
    }

    data.results.forEach((item, pos) => {
      const realIdx = targetIndices[pos];
      const st = (realIdx !== undefined && reviewStudents[realIdx])
        ? reviewStudents[realIdx]
        : reviewStudents.find(x => x.name === item.name);
      if (st && item.comment) {
        st.comment = item.comment;
        st.generatedStyleSignature = styleSig;
        st._lastCommentSignature = `${st.rating || 'Khá'}|${st.note || ''}|${styleSig}`;
      }
    });

    // Riêng Buổi 14: tự động điền 3 đoạn Thư từ MindX trực tiếp từ giáo trình + lộ trình khóa tiếp theo (không dùng AI)
    if (Number(reviewSession ? reviewSession.sessionNumber : null) === 14) {
      await populateDefaultLettersForSession14();
    }

    saveCurrentDraft();
    toast.success(`Đã tạo xong nhận xét AI cho ${targetIndices.length}/${reviewStudents.length} học viên.`);
    return true;
  } catch (err) {
    toast.error(`Lỗi gọi Gemini AI: ${err.message}`, 7000);
    return false;
  } finally {
    if (streamRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(streamRafId);
    }
    flushStreamUpdates();
    isAiStreaming = false;
    const activeEditor = document.getElementById('review-current-student-comment');
    if (activeEditor) activeEditor.classList.remove('mh-ai-streaming-active');
    setStreamingButtonsState(false);
    renderReviewUI();
  }
}
