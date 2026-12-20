import { isClassExpired, getClassDisplayRole, isOwnSupplySession } from '../services/classVisibility.js';
/**
 * Page 4: Duyệt & Lưu nhận xét LMS (Review Tab Controller)
 * Hiển thị 2 cột rà soát nhận xét, thanh tiến trình trực quan và lưu lên MindX LMS.
 */

import { switchTab } from '../main.js';
import { toast, showConfirm } from '../services/toast.js';
import { handleSessionExpiredIfAny } from '../services/sessionGuard.js';
import { saveCurrentDraft, markSessionSavedToLms, syncStudentStatusesToDraft, isCheckpointSession, classifyCourseGroup } from './students.js';
import { getGeminiConfig } from './config.js';
import { loadCommentStyleConfig, getStyleSignature, resolveStyleConfigForCourse } from '../config/commentStyles.js';
import { checkTeacherPointEligibility } from './teacherPoint.js';
import { ICONS } from '../services/icons.js';
import { apiRequest } from '../services/apiBridge.js';
import { curriculumService } from '../services/curriculum.js';

let reviewClass = null;
let reviewSession = null;
let reviewSummary = '';
let reviewStudents = [];
let selectedStudentIndex = 0;
let isBatchCancelled = false;
let isBatchRunning = false;
let batchAbortController = null;
let isAiStreaming = false;
let userPickedStudentDuringStream = false;
let isResultModalBound = false;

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
  renderReviewUI();
  if (Number(reviewSession ? reviewSession.sessionNumber : null) === 14) {
    populateDefaultLettersForSession14();
  }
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
  markSessionSavedToLms(reviewStudents);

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
    studentWork: s.studentWork || null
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
          selectedStudentIndex = i;
          renderReviewUI();
          updateProgressUI(true, `Đang lưu qua API (${msg.current}/${msg.total}): ${s.name}...`, msg.percent || 10);
        }
      },
      onItemDone: (msg) => {
        if (typeof msg.index !== 'number' || !targetIndices[msg.index]) return;
        const { s } = targetIndices[msg.index];
        const itemRes = msg.result || {};
        if (itemRes.success && (itemRes.status === 'VERIFIED' || itemRes.status === 'SAVED_UNVERIFIED')) {
          s.saveStatus = 'saved';
          s.saveError = '';
          if (itemRes.studentWorkResult && itemRes.studentWorkResult.work) {
            s.studentWork = itemRes.studentWorkResult.work;
          }
        } else {
          s.saveStatus = 'error';
          s.saveError = itemRes.message || itemRes.error || 'Chưa lưu được nhận xét';
        }
        renderReviewUI();
      },
      body: JSON.stringify({
        classId: reviewClass ? (reviewClass.classId || reviewClass.id || null) : null,
        classCode: getReviewClassCode(),
        slotId: reviewSession?.slotId,
        sessionNumber: reviewSession ? reviewSession.sessionNumber : null,
        summary: shouldSaveSummary ? reviewSummary : '',
        students: batchStudents,
        forceOverwrite: true
      })
    });

    if (res.cancelled || isBatchCancelled || res.code === 'CANCELLED') {
      toast.warning('Đã dừng tiến trình lưu nhận xét.');
      updateProgressUI(false);
      return;
    }

    if (await handleSessionExpiredIfAny(res)) {
      updateProgressUI(false);
      return;
    }

    if (!res.success && (res.message || res.error)) {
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
  if (st.saveStatus === 'saved') {
    return '<span class="tag tag-green" style="font-size: 10.5px;">✓ Đã lưu</span>';
  }
  if (st.saveStatus === 'error') {
    return `<span class="tag tag-red" style="font-size: 10.5px;">! Lỗi</span>
      <button type="button" class="btn btn-secondary btn-xs btn-retry-single" data-idx="${idx}" style="padding: 1px 6px; font-size: 10.5px;">↻ Thử lại</button>`;
  }
  return '<span style="color: #94A3B8; font-size: 11px;">❯</span>';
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

  // Render Cột trái: Chỉ hiển thị học viên Có mặt + trạng thái lưu trực tiếp
  if (leftList) {
    const isCpList = isReviewCheckpoint();
    leftList.innerHTML = reviewStudents.map((st, idx) => {
      const isActive = idx === selectedStudentIndex;
      const snippet = st.comment ? (st.comment.substring(0, 45) + '...') : '(Chưa có nhận xét)';
      const isAbsentCp = isCpList && (st.attendance || '').toUpperCase() === 'ABSENT';
      const absentCpBadge = isAbsentCp
        ? '<span class="tag tag-red" style="font-size: 9.5px; padding: 1px 5px;">Vắng • CP</span>'
        : '';

      return `
        <div class="review-student-item ${isActive ? 'active' : ''}" data-idx="${idx}">
          <div style="min-width: 0; flex: 1;">
            <div style="font-weight: 700; font-size: 13.5px; color: #0F172A; display: flex; align-items: center; gap: 6px;">
              <span>${escapeHtml(st.name)}</span>
              ${absentCpBadge}
            </div>
            <div style="font-size: 11.5px; color: #64748B; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px;">
              ${escapeHtml(snippet)}
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 4px; flex-shrink: 0;">
            ${renderStatusBadge(st, idx)}
          </div>
        </div>
      `;
    }).join('');

    leftList.querySelectorAll('.review-student-item').forEach(item => {
      item.onclick = (e) => {
        if (e.target.closest('.btn-retry-single')) return;
        if (isAiStreaming) userPickedStudentDuringStream = true;
        selectedStudentIndex = parseInt(item.getAttribute('data-idx'), 10);
        renderReviewUI();
      };
    });

    leftList.querySelectorAll('.btn-retry-single').forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.getAttribute('data-idx'), 10);
        await saveSingleStudentToLms(idx);
      };
    });
  }

  // Render Cột phải: Chi tiết học viên đang chọn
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

  const student = reviewStudents[selectedStudentIndex];
  if (student) {
    const nameEl = document.getElementById('review-current-student-name');
    const commentEditor = document.getElementById('review-current-student-comment');
    const ratingTag = document.getElementById('review-current-student-rating');

    if (nameEl) nameEl.textContent = `${student.name} (${student.attendance === 'PRESENT' ? 'Có mặt' : 'Vắng mặt'})`;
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
}

async function saveSingleStudentToLms(idx) {
  const student = reviewStudents[idx];
  if (!student || !student.comment || !student.comment.trim()) {
    toast.warning('Học viên chưa có nội dung nhận xét.');
    return false;
  }

  student.saveStatus = 'saving';
  selectedStudentIndex = idx;
  renderReviewUI();
  updateProgressUI(true, `Đang lưu nhận xét qua API cho học viên: ${student.name}...`, 40);

  try {
    const data = await apiRequest('/api/automation/comment/single', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        classId: reviewClass ? (reviewClass.classId || reviewClass.id || null) : null,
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
        forceOverwrite: true
      })
    });
    if (await handleSessionExpiredIfAny(data)) {
      student.saveStatus = 'error';
      renderReviewUI();
      updateProgressUI(false);
      return false;
    }
    if (data.success && (data.status === 'VERIFIED' || data.status === 'SAVED_UNVERIFIED')) {
      student.saveStatus = 'saved';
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
      renderReviewUI();
      updateProgressUI(true, `Đã lưu nhận xét qua API cho ${student.name}!`, 100);
      toast.success(`Đã lưu nhận xét cho "${student.name}" lên LMS qua API.`);
      return true;
    }
    student.saveStatus = 'error';
    student.saveError = data.message || data.error || 'Chưa lưu được nhận xét';
    syncStudentStatusesToDraft(reviewStudents);
    renderReviewUI();
    updateProgressUI(false);
    toast.error(`Lưu thất bại (${student.name}): ${student.saveError}`, 6000);
    return false;
  } catch (err) {
    student.saveStatus = 'error';
    syncStudentStatusesToDraft(reviewStudents);
    renderReviewUI();
    toast.error(`Lỗi thực thi: ${err.message}`);
    return false;
  }
}

function bindReviewEvents() {
  const btnEmptyAi = document.getElementById('btn-review-empty-trigger-ai');
  if (btnEmptyAi) {
    btnEmptyAi.onclick = () => switchTab('tab-students');
  }

  // Lưu chỉnh sửa nhận xét & đồng bộ bản nháp
  const commentEditor = document.getElementById('review-current-student-comment');
  if (commentEditor) {
    commentEditor.addEventListener('input', () => {
      if (reviewStudents[selectedStudentIndex]) {
        reviewStudents[selectedStudentIndex].comment = commentEditor.value;
        saveCurrentDraft();
      }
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
      saveCurrentDraft();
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
        if (next>=0) { selectedStudentIndex=next; renderReviewUI(); }
      }
      btnFillSingle.disabled = false;
      btnFillSingle.textContent = 'Lưu học viên này';
    };
  }

  // Nút Lưu tất cả lên LMS (Progress Bar trực quan + cập nhật icon từng học viên)
  const btnFillAll = document.getElementById('btn-review-fill-all');
  if (btnFillAll) {
    btnFillAll.onclick = async () => {
      const isCpNow = isReviewCheckpoint();
      const presentIndices = reviewStudents
        .map((s, i) => ({ s, i }))
        .filter(({ s }) => isStudentRequiredForReview(s, isCpNow) && s.comment && s.comment.trim());

      if (presentIndices.length === 0) {
        toast.warning('Không có học viên có mặt nào có nội dung nhận xét.');
        return;
      }

      const ok = await showConfirm(
        `1. Lưu Tóm tắt buổi học (Summary) lên LMS qua API.\n2. Lần lượt lưu nhận xét cho ${presentIndices.length} học viên có mặt qua GraphQL API.`,
        {
          title: 'Xác nhận lưu tất cả lên LMS',
          confirmText: 'Lưu tất cả lên LMS'
        }
      );
      if (!ok) return;

      await runBatchSave(presentIndices, { skipSummary: false });
    };
  }

  // Nút Tạo lại nhận xét AI theo cấu hình phong cách mới nhất
  const btnRegenerateAi = document.getElementById('btn-review-regenerate-ai');
  if (btnRegenerateAi) {
    btnRegenerateAi.onclick = async () => {
      await runReviewAiStreaming({ forceAll: true });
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
      await apiRequest('/api/automation/cancel', { method: 'POST' });
      toast.info('Đã gửi lệnh dừng tiến trình.');
    };
  }
}

function setStreamingButtonsState(streaming) {
  const btnRegenerateAi = document.getElementById('btn-review-regenerate-ai');
  const btnFillAll = document.getElementById('btn-review-fill-all');
  const btnFillSingle = document.getElementById('btn-review-fill-single');

  if (btnFillAll) btnFillAll.disabled = streaming;
  if (btnFillSingle) btnFillSingle.disabled = streaming;
  if (btnRegenerateAi) {
    btnRegenerateAi.disabled = streaming;
    if (!streaming) {
      btnRegenerateAi.innerHTML = `${ICONS.sparkles(14)} ✨ Tạo lại nhận xét AI`;
    }
  }
}

export async function runReviewAiStreaming({ cls = reviewClass, session = reviewSession, summary = reviewSummary, students = null, forceAll = false } = {}) {
  if (isBatchRunning) {
    toast.warning('Đang có tiến trình lưu nhận xét chạy, vui lòng chờ hoàn tất.');
    return false;
  }
  if (isAiStreaming) {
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
  }

  if (reviewStudents.length === 0) {
    renderReviewUI();
    return true;
  }

  const geminiConfig = getGeminiConfig();
  if (!geminiConfig.key) {
    toast.error('Chưa cấu hình Gemini API Key. Vui lòng vào tab Cấu hình để nhập API Key.', 6000);
    return false;
  }

  const classCode = getReviewClassCode();
  const rawStyleConfig = await loadCommentStyleConfig();
  const styleConfig = resolveStyleConfigForCourse(rawStyleConfig, classifyCourseGroup(classCode));
  const styleSig = getStyleSignature(styleConfig);

  const targetIndices = [];
  reviewStudents.forEach((st, idx) => {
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

  isAiStreaming = true;
  userPickedStudentDuringStream = false;
  const activeEditor = document.getElementById('review-current-student-comment');
  if (activeEditor) activeEditor.classList.add('mh-ai-streaming-active');
  targetIndices.forEach((idx) => {
    const st = reviewStudents[idx];
    st.comment = '';
    if (st.saveStatus === 'saved' || st.saveStatus === 'error') {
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

        reviewStudents[realIdx].comment = comment;
        if (!userPickedStudentDuringStream && selectedStudentIndex !== realIdx) {
          selectedStudentIndex = realIdx;
        }

        // Update active textarea & left list snippet smoothly
        if (selectedStudentIndex === realIdx) {
          const nameEl = document.getElementById('review-current-student-name');
          const commentEditor = document.getElementById('review-current-student-comment');
          if (nameEl) nameEl.textContent = `${reviewStudents[realIdx].name} (Có mặt)`;
          if (commentEditor) {
            commentEditor.value = comment;
            commentEditor.scrollTop = commentEditor.scrollHeight;
          }
        }

        const leftItem = document.querySelector(`.review-student-item[data-idx="${realIdx}"]`);
        if (leftItem) {
          const snippetEl = leftItem.querySelector('div > div:nth-child(2)');
          if (snippetEl) {
            snippetEl.textContent = comment ? `${comment.substring(0, 45)}...` : '⏳ AI đang viết...';
          }
          if (!userPickedStudentDuringStream) {
            document.querySelectorAll('.review-student-item').forEach((el, idx) => {
              el.classList.toggle('active', idx === selectedStudentIndex);
            });
          }
        }
      },
      body: JSON.stringify({
        students: targetIndices.map((realIdx) => {
          const st = reviewStudents[realIdx];
          return {
            id: st.id,
            studentId: st.studentId,
            name: st.name,
            attendance: st.attendance,
            rating: st.rating,
            note: st.note,
            studentIndex: realIdx
          };
        }),
        lessonData: {
          classCode,
          courseName: reviewClass ? String(reviewClass.courseName || reviewClass.title || '') : '',
          title: reviewSession ? reviewSession.title : 'Buổi học',
          sessionNumber: reviewSession ? reviewSession.sessionNumber : 1,
          summary: reviewSummary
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
    isAiStreaming = false;
    const activeEditor = document.getElementById('review-current-student-comment');
    if (activeEditor) activeEditor.classList.remove('mh-ai-streaming-active');
    setStreamingButtonsState(false);
    renderReviewUI();
  }
}
