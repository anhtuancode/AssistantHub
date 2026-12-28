import { isOwnLec, isClassExpired, isOwnSupplySession, canReadClassHistory, getClassDisplayRole } from '../services/classVisibility.js';
/**
 * Page 3: Học viên & Ghi chú (Students Tab Controller)
 * Quản lý thông tin lớp, chỉnh sửa Summary buổi học, danh sách học viên và sinh nhận xét.
 */

import { switchTab } from '../main.js';
import { setReviewData, runReviewAiStreaming } from './review.js';
import { getGeminiConfig } from './config.js';
import { curriculumService } from '../services/curriculum.js';
import { toast } from '../services/toast.js';
import { handleSessionExpiredIfAny } from '../services/sessionGuard.js';
import { setTeacherPointContext } from './teacherPoint.js';
import { setFinalProjectContext } from './finalProject.js';
import { ICONS } from '../services/icons.js';
import { apiRequest } from '../services/apiBridge.js';
import {
  CUSTOM_CRITERIA_TEMPLATES,
  DEFAULT_COMMENT_STYLE_CONFIG,
  loadCommentStyleConfig,
  saveCommentStyleConfig,
  formatStyleSummaryLabel,
  getStyleSignature,
  resolveStyleConfigForCourse
} from '../config/commentStyles.js';

let currentClass = null;
let currentSession = null;
let currentStudents = [];
let currentSummary = '';
let currentCheckpointAreas = [];
let currentCheckpointGradingConfig = null;
let currentFinalBundle = null;
let currentFinalGradingConfig = null;
let currentStudentLetterTemplate = null;
let isRestoredDraft = false;
let currentDraftStatus = null; // 'draft' | 'saved' | null
let currentSavedAt = null;
let currentStyleConfig = { ...DEFAULT_COMMENT_STYLE_CONFIG };
let isQuickStyleBound = false;
let isStudentsEventsBound = false;
let activeNotePopoverIdx = null;
let activeNotePopoverTrigger = null;

const ROB_CLASS_REGEX = /(?:^|[-_])(ROBOGEN|ROG|KINDB|KINDA|KINDI|KIND|PREB|PREA|PREI|ARMB|ARMA|ARMI|SEMIB|SEMIA|SEMII|PRE|ARM|SEMI)(?:\d|[-_]|$)/;
const C4K_CLASS_REGEX = /(?:^|[-_])(SB|SA|SI|GB|GA|GI|PTB|PTA|PTI|JSB|JSA|JSI|CSB|CSA|CSI)(?:\d|[-_]|$)/;

export function classifyCourseGroup(classCode = '') {
  const upper = String(classCode || '').toUpperCase();
  if (upper.includes('ROB') || ROB_CLASS_REGEX.test(upper)) return 'ROB';
  if (upper.includes('C4K') || C4K_CLASS_REGEX.test(upper)) return 'C4K';
  return 'GENERAL';
}

export function isRobogenCourse(...texts) {
  const combined = texts.map(t => String(t || '')).join(' ').toUpperCase();
  return /ROBOGEN/.test(combined) || /(?:^|[^A-Z])ROG(?:\d|[^A-Z]|$)/.test(combined);
}

export function isCheckpointSession(classCode = '', sessionNumber = null, courseName = '') {
  const sNum = Number(sessionNumber);
  if (!Number.isFinite(sNum)) return false;
  // LEGO Kinder: Checkpoint 5, 9.
  if (/(?:^|[^a-z])(?:lego|kinder|kind[bai]?)(?![a-z])/i.test([classCode, courseName].join(' '))) return sNum === 5 || sNum === 9;
  // ROBOGEN: Checkpoint ở Buổi 5 và Buổi 9 (khác đa số khóa Robotics là Buổi 4, 8)
  if (isRobogenCourse(classCode, courseName)) return sNum === 5 || sNum === 9;
  const group = classifyCourseGroup(classCode);
  if (group === 'ROB') return sNum === 4 || sNum === 8;
  if (group === 'C4K') return sNum === 5 || sNum === 9;
  return false;
}

export function getCheckpointNumber(classCode = '', sessionNumber = null, courseName = '') {
  if (!isCheckpointSession(classCode, sessionNumber, courseName)) return null;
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

function getCurrentCourseName() {
  if (!currentClass) return '';
  return String(currentClass.courseName || currentClass.title || currentClass.className || '').trim();
}

function isCurrentSessionCheckpoint() {
  return isCheckpointSession(getCurrentClassCode(), currentSession ? currentSession.sessionNumber : null, getCurrentCourseName());
}

function isCurrentSession14() {
  return Number(currentSession ? currentSession.sessionNumber : null) === 14;
}

function round2UI(num) {
  return Math.round((Number(num) || 0) * 100) / 100;
}

export function distributeDemoScoreUI(targetDemoScore, demoQuestions = []) {
  if (!Array.isArray(demoQuestions) || demoQuestions.length === 0) return [];
  const totalMax = round2UI(demoQuestions.reduce((acc, q) => acc + (Number(q.maxScore) || 0), 0));
  if (totalMax <= 0) return demoQuestions.map(q => ({ ...q, score: 0, result: false }));

  const target = Math.max(0, Math.min(totalMax, round2UI(Number(targetDemoScore) || 0)));
  const items = demoQuestions.map((q) => {
    const maxS = round2UI(Number(q.maxScore) || 0);
    const exact = (maxS / totalMax) * target;
    const floored = Math.min(maxS, Math.floor(exact * 4) / 4);
    return {
      courseProcessDemoDetailId: q.courseProcessDemoDetailId || q.id || '',
      title: String(q.title || ''),
      result: false,
      maxScore: maxS,
      score: round2UI(floored),
      _frac: exact - floored
    };
  });

  let currentSum = round2UI(items.reduce((acc, it) => acc + it.score, 0));
  let rem = round2UI(target - currentSum);

  let guard = 0;
  while (rem >= 0.25 && guard < 200) {
    guard++;
    const candidates = items
      .filter(it => round2UI(it.maxScore - it.score) >= 0.25)
      .sort((a, b) => (b._frac - a._frac) || (b.maxScore - a.maxScore));
    if (candidates.length === 0) break;
    candidates[0].score = round2UI(candidates[0].score + 0.25);
    candidates[0]._frac -= 0.25;
    rem = round2UI(rem - 0.25);
  }

  if (rem > 0) {
    for (const it of items) {
      const room = round2UI(it.maxScore - it.score);
      if (room > 0) {
        const add = Math.min(room, rem);
        it.score = round2UI(it.score + add);
        rem = round2UI(rem - add);
        if (rem <= 0) break;
      }
    }
  }

  return items.map(({ _frac, ...rest }) => rest);
}

function resolveFinalRankUI(totalScore, gradingCfg = currentFinalGradingConfig) {
  const s = Number(totalScore) || 0;
  const evalRanks = Array.isArray(gradingCfg?.evaluationRanks) && gradingCfg.evaluationRanks.length > 0
    ? gradingCfg.evaluationRanks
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
  if (s >= 4.75) return 'S';
  if (s >= 4.5) return 'A';
  if (s >= 4.0) return 'B';
  if (s >= 3.0) return 'C';
  return 'D';
}

function getPrimaryFinalContentArea(finalBundle = currentFinalBundle) {
  if (!finalBundle) return null;
  if (Array.isArray(finalBundle.contentAreas) && finalBundle.contentAreas.length > 0) {
    return finalBundle.contentAreas[0];
  }
  const all = Array.isArray(finalBundle.allFinalRateAreas) ? finalBundle.allFinalRateAreas : [];
  return all.find(a => a && String(a.type || '').toUpperCase() === 'CONTENT') || null;
}

function recalculateFinalData(fd = {}, finalBundle = currentFinalBundle, gradingCfg = currentFinalGradingConfig) {
  const tplQs = finalBundle?.demoConfig?.demoQuestions || [];
  let demoQuestions = [];
  if (Array.isArray(fd.demoQuestions) && fd.demoQuestions.length > 0) {
    demoQuestions = fd.demoQuestions.map(q => ({
      courseProcessDemoDetailId: q.courseProcessDemoDetailId || q.id || '',
      title: String(q.title || ''),
      result: false,
      maxScore: round2UI(Number(q.maxScore) || 1),
      score: Math.max(0, Math.min(round2UI(Number(q.maxScore) || 1), round2UI(Number(q.score) || 0)))
    }));
  } else if (tplQs.length > 0) {
    const target = Number.isFinite(Number(fd.demoScore)) ? Number(fd.demoScore) : 4.5;
    demoQuestions = distributeDemoScoreUI(target, tplQs);
  }

  const demoScore = demoQuestions.length > 0
    ? round2UI(demoQuestions.reduce((acc, q) => acc + (Number(q.score) || 0), 0))
    : round2UI(Number(fd.demoScore) || 0);

  const rateGrades = { ...(fd.rateGrades || {}) };
  const rateAreas = finalBundle?.allFinalRateAreas || [];
  let vals = [];
  if (rateAreas.length > 0) {
    vals = rateAreas.map(a => Number(rateGrades[a.id])).filter(v => Number.isFinite(v) && v >= 0 && v <= 5);
  } else {
    vals = Object.values(rateGrades).map(v => Number(v)).filter(v => Number.isFinite(v) && v >= 0 && v <= 5);
  }
  const competencyScore = vals.length > 0
    ? round2UI(vals.reduce((a, b) => a + b, 0) / vals.length)
    : round2UI(Number(fd.competencyScore ?? 4));

  const dw = Number.isFinite(Number(gradingCfg?.demoWeight)) ? Number(gradingCfg.demoWeight) : 0.6;
  const cw = Number.isFinite(Number(gradingCfg?.competencyWeight)) ? Number(gradingCfg.competencyWeight) : 0.4;
  const totalScore = round2UI(demoScore * dw + competencyScore * cw);
  const rank = resolveFinalRankUI(totalScore, gradingCfg);

  return {
    rateGrades,
    areaContents: { ...(fd.areaContents || {}) },
    demoQuestions,
    demoScore,
    competencyScore,
    totalScore,
    rank
  };
}

function buildAutoMappedFinalData(rating = 'Khá', finalBundle = currentFinalBundle, existingFd = null, gradingCfg = currentFinalGradingConfig) {
  const demoMap = {
    'Giỏi': 4.75,
    'Khá': 4.25,
    'Trung bình khá': 3.75,
    'Trung bình': 3.25,
    'Yếu': 2.5
  };
  const gradeMap = {
    'Giỏi': 5,
    'Khá': 4,
    'Trung bình khá': 4,
    'Trung bình': 3,
    'Yếu': 2
  };
  const targetDemo = Number.isFinite(Number(existingFd?.demoScore)) ? Number(existingFd.demoScore) : (demoMap[rating] ?? 4.25);
  const baseGrade = gradeMap[rating] ?? 4;
  const rateAreas = finalBundle?.allFinalRateAreas || [];
  const rateGrades = {};
  if (rateAreas.length > 0) {
    const pool = buildDistributedGradePool(rating, rateAreas.length);
    rateAreas.forEach((a, i) => {
      rateGrades[a.id] = pool[i] ?? baseGrade;
    });
  } else {
    rateGrades._default = baseGrade;
  }

  const tplQs = finalBundle?.demoConfig?.demoQuestions || [];
  const demoQuestions = tplQs.length > 0 ? distributeDemoScoreUI(targetDemo, tplQs) : [];
  const preservedContents = (existingFd && typeof existingFd.areaContents === 'object' && existingFd.areaContents)
    ? { ...existingFd.areaContents }
    : {};
  return recalculateFinalData({ demoScore: targetDemo, demoQuestions, rateGrades, areaContents: preservedContents }, finalBundle, gradingCfg);
}

function hasScale1to5Rates(area = {}) {
  if (!area || !Array.isArray(area.rates) || area.rates.length === 0) return false;
  const vals = new Set(
    area.rates
      .map(r => Number(r?.value))
      .filter(v => Number.isFinite(v) && v >= 0 && v <= 5)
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

const RATING_GRADE_DISTRIBUTIONS = {
  'Yếu': {
    primary: 2,
    choices: [
      { grade: 2, weight: 0.56 },
      { grade: 1, weight: 0.22 },
      { grade: 3, weight: 0.22 }
    ]
  },
  'Trung bình': {
    primary: 3,
    choices: [
      { grade: 3, weight: 0.70 },
      { grade: 2, weight: 0.30 }
    ]
  },
  'Trung bình khá': {
    primary: 3,
    choices: [
      { grade: 3, weight: 0.56 },
      { grade: 2, weight: 0.22 },
      { grade: 4, weight: 0.22 }
    ]
  },
  'Khá': {
    primary: 4,
    choices: [
      { grade: 4, weight: 0.56 },
      { grade: 3, weight: 0.22 },
      { grade: 5, weight: 0.22 }
    ]
  },
  'Giỏi': {
    primary: 4,
    choices: [
      { grade: 4, weight: 0.70 },
      { grade: 5, weight: 0.30 }
    ]
  }
};

function pickWeightedGrade(choices, rng = Math.random) {
  const r = rng();
  let acc = 0;
  for (const c of choices) {
    acc += c.weight;
    if (r < acc) return c.grade;
  }
  return choices[choices.length - 1].grade;
}

const MAX_MINORITY_COUNT = 3;

function isValidDistributedPool(pool, spec, n) {
  const counts = {};
  for (const g of pool) counts[g] = (counts[g] || 0) + 1;
  const primaryCount = counts[spec.primary] || 0;
  const minorGrades = spec.choices.filter(c => c.grade !== spec.primary).map(c => c.grade);

  if (n === 2) {
    return primaryCount === 1 && minorGrades.some(g => (counts[g] || 0) === 1);
  }
  if (n === 4 && minorGrades.length === 2) {
    return primaryCount >= 2 && minorGrades.every(g => (counts[g] || 0) === 1);
  }
  if (primaryCount <= n / 2) return false;
  if (minorGrades.length === 1) {
    const c = counts[minorGrades[0]] || 0;
    return c >= 1 && c <= MAX_MINORITY_COUNT;
  }
  if (n >= 5) {
    return minorGrades.every(g => {
      const c = counts[g] || 0;
      return c >= 1 && c <= MAX_MINORITY_COUNT;
    });
  }
  return minorGrades.some(g => {
    const c = counts[g] || 0;
    return c >= 1 && c <= MAX_MINORITY_COUNT;
  });
}

/** Tạo mảng mức điểm RATE 1–5 bằng random có trọng số; mỗi mức thiểu số ("một ít") dao động 1–3 tiêu chí. */
export function buildDistributedGradePool(count, rating = 'Khá', rng = Math.random) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n === 0) return [];
  const spec = RATING_GRADE_DISTRIBUTIONS[String(rating || '').trim()] || RATING_GRADE_DISTRIBUTIONS['Khá'];
  if (n === 1) return [spec.primary];

  for (let attempt = 0; attempt < 60; attempt++) {
    const candidate = [];
    for (let i = 0; i < n; i++) {
      candidate.push(pickWeightedGrade(spec.choices, rng));
    }
    if (isValidDistributedPool(candidate, spec, n)) {
      return candidate;
    }
  }

  // Fallback bảo đảm mỗi mức thiểu số trong [1..3] và mức chính luôn chiếm đa số
  const minorGrades = spec.choices.filter(c => c.grade !== spec.primary).map(c => c.grade);
  const maxMinorTotal = (minorGrades.length === 2 && n === 4) ? 2 : Math.max(1, Math.floor((n - 1) / 2));
  const pool = [];
  let remainingMinor = maxMinorTotal;
  minorGrades.forEach((g, idx) => {
    const reserveForNext = minorGrades.length - idx - 1;
    const maxForThis = Math.min(MAX_MINORITY_COUNT, remainingMinor - reserveForNext);
    if (maxForThis >= 1) {
      const pickCount = 1 + Math.floor(rng() * maxForThis);
      for (let k = 0; k < pickCount; k++) pool.push(g);
      remainingMinor -= pickCount;
    }
  });
  while (pool.length < n) {
    pool.push(spec.primary);
  }
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool;
}

/** Sinh map rateGrades (area.id -> 1..5) ngẫu nhiên có kiểm soát tỷ lệ theo xếp loại học viên. */
export function generateDistributedRateGrades(rateAreas = [], rating = 'Khá', rng = Math.random) {
  const areas = Array.isArray(rateAreas) ? rateAreas : [];
  const rateGrades = {};
  if (areas.length === 0) {
    const spec = RATING_GRADE_DISTRIBUTIONS[String(rating || '').trim()] || RATING_GRADE_DISTRIBUTIONS['Khá'];
    rateGrades._default = spec.primary;
    return rateGrades;
  }
  const pool = buildDistributedGradePool(areas.length, rating, rng);
  areas.forEach((a, idx) => {
    if (a && a.id) rateGrades[a.id] = pool[idx];
  });
  return rateGrades;
}

function getDefaultGradeForRating(rating = 'Khá') {
  const map = { 'Giỏi': 4, 'Khá': 4, 'Trung bình khá': 3, 'Trung bình': 3, 'Yếu': 2 };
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
      if (Number.isFinite(g) && g >= 0 && g <= 5) { rSum += g; rCnt++; }
    });
  } else {
    Object.entries(rateGrades).forEach(([k, v]) => {
      if (k === '_default' && Object.keys(rateGrades).length > 1) return;
      const g = Number(v);
      if (Number.isFinite(g) && g >= 0 && g <= 5) { rSum += g; rCnt++; }
    });
  }

  const fallbackGrade = getDefaultGradeForRating(rating || cpData.rating);
  const competencyScore = rCnt > 0
    ? round2(rSum / rCnt)
    : round2(cpData.competencyScore ?? fallbackGrade);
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

function buildAutoMappedCheckpointData(rating = 'Khá', areas = currentCheckpointAreas, existingCp = null, avoidScores = null) {
  const presetMap = {
    'Giỏi': { practiceScore: 4.5, correctCount: 9 },
    'Khá': { practiceScore: 4.0, correctCount: 8 },
    'Trung bình khá': { practiceScore: 3.5, correctCount: 7 },
    'Trung bình': { practiceScore: 3.0, correctCount: 6 },
    'Yếu': { practiceScore: 2.0, correctCount: 4 }
  };
  const preset = presetMap[rating] || presetMap['Khá'];
  const rateAreas = (Array.isArray(areas) ? areas : []).filter(a => isCompetencyRateArea(a));
  const questions = buildDefaultQuestionsForUi(existingCp?.checkpointQuestions || [], preset.correctCount);

  const maxTries = (avoidScores instanceof Set && avoidScores.size > 0 && rateAreas.length >= 2) ? 12 : 1;
  let result = null;
  for (let t = 0; t < maxTries; t++) {
    const rateGrades = generateDistributedRateGrades(rateAreas, rating);
    result = recalculateCheckpointData({
      rateGrades,
      practiceScore: preset.practiceScore,
      correctCount: preset.correctCount,
      checkpointQuestions: questions
    }, areas, rating);
    if (!(avoidScores instanceof Set) || !avoidScores.has(result.competencyScore)) {
      break;
    }
  }
  return result;
}

function isStudentCommentable(st, isCp = isCurrentSessionCheckpoint()) {
  if (!st) return false;
  if (isCp) return st.canComment !== false;
  return (st.attendance || 'PRESENT').toUpperCase() !== 'ABSENT';
}

function getPeerCompetencyScores(rating, excludeIdx = -1) {
  const scores = new Set();
  const isCp = isCurrentSessionCheckpoint();
  currentStudents.forEach((s, i) => {
    if (i !== excludeIdx && isStudentCommentable(s, isCp) && (s.rating || 'Khá') === rating && s.checkpointData) {
      const nl = Number(s.checkpointData.competencyScore);
      if (Number.isFinite(nl)) scores.add(nl);
    }
  });
  return scores;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function getDraftKey(cls = currentClass, sess = currentSession) {
  if (!cls || !sess) return null;
  const code = cls.classCode || cls.code || cls.classId || cls.id || 'unknown';
  return `mindx_session_draft_${cls.teacherKey ? encodeURIComponent(cls.teacherKey) + ":" : ""}${code}_${sess.sessionNumber}`;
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

let draftTimer;
export function scheduleDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(flushDraft, 350);
}
export function flushDraft() {
  if (draftTimer != null) saveCurrentDraft();
}
export function saveCurrentDraft(options = {}) {
  clearTimeout(draftTimer);
  draftTimer = null;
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
      teacherKey: currentClass?.teacherKey,
      slotId: currentSession?.slotId,
      status: currentDraftStatus,
      savedAt: currentDraftStatus === 'saved' ? currentSavedAt : (currentSavedAt || null),
      updatedAt: Date.now(),
      studentStatuses: buildStudentStatusesMap(currentStudents),
      summary: summaryVal,
      checkpointAreas: currentCheckpointAreas,
      checkpointGradingConfig: currentCheckpointGradingConfig,
      finalBundle: currentFinalBundle,
      finalGradingConfig: currentFinalGradingConfig,
      studentLetterTemplate: currentStudentLetterTemplate,
      students: currentStudents
    };
    localStorage.setItem(key, JSON.stringify(payload));
    localStorage.setItem('mindx_last_active_workspace', JSON.stringify({ cls: currentClass, session: currentSession }));
    updateDraftBannerUI(true, currentDraftStatus === 'draft' && !options.isRestored ? 'Đã lưu nháp trên máy' : null);
  } catch {
    toast.warning('Không lưu được nháp trên máy. Hãy kiểm tra dung lượng trước khi rời trang.');
  }
}

export function markSessionSavedToLms(studentsList = null) {
  if (Array.isArray(studentsList) && studentsList.length > 0) {
    currentStudents = studentsList;
  }
  saveCurrentDraft({ status: 'saved', savedAt: Date.now() });

  globalThis.window?.dispatchEvent?.(new Event('mindx-comments-saved'));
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
      teacherKey: currentClass?.teacherKey,
      slotId: currentSession?.slotId,
      status: statusToKeep,
      savedAt: existing.savedAt || currentSavedAt || null,
      updatedAt: Date.now(),
      studentStatuses: buildStudentStatusesMap(currentStudents),
      summary: currentSummary,
      checkpointAreas: currentCheckpointAreas,
      checkpointGradingConfig: currentCheckpointGradingConfig,
      finalBundle: currentFinalBundle,
      finalGradingConfig: currentFinalGradingConfig,
      studentLetterTemplate: currentStudentLetterTemplate,
      students: currentStudents
    };
    localStorage.setItem(key, JSON.stringify(payload));
  } catch (_) {}
}

export function cleanupExpiredSessionDrafts() {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || (!k.startsWith('mindx_session_draft_') && !k.startsWith('draft_'))) continue;
      try {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const ts = Math.max(Number(parsed?.savedAt || 0), Number(parsed?.updatedAt || 0));
        if (!ts) continue;
        const maxAge = parsed?.status === 'saved' ? SEVEN_DAYS_MS : THIRTY_DAYS_MS;
        if ((now - ts) > maxAge) {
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
  if (resetBtn?.closest?.('.reset-options')) resetBtn.closest('.reset-options').hidden=!visible;
  if (resetBtn) resetBtn.style.display = visible ? 'inline-flex' : 'none';
}

function tryRestoreDraftIfExists({ offline = false } = {}) {
  const key = getDraftKey();
  if (!key) return false;
  try {
    let raw = localStorage.getItem(key);
    if (!raw && currentClass?.teacherKey && currentStudents.length) {
      // Legacy drafts have no owner. Only offer recovery with matching LMS student IDs.
      const oldKey = getDraftKey({ ...currentClass, teacherKey: '' }, currentSession);
      const legacy = localStorage.getItem(oldKey);
      if (legacy) {
        const prior = JSON.parse(legacy);
        const ids = new Set(currentStudents.map(s => s.studentId || s.id).filter(Boolean));
        if (prior?.students?.length && prior.students.every(s => ids.has(s.studentId || s.id)) &&
            (!prior.teacherKey || prior.teacherKey === currentClass.teacherKey) &&
            (!prior.slotId || prior.slotId === currentSession.slotId) &&
            (prior.teacherKey || window.confirm('Có bản nháp phiên bản cũ trùng danh sách học viên nhưng chưa xác định tài khoản. Khôi phục vào buổi này?'))) {
          raw = JSON.stringify({ ...prior, teacherKey: currentClass.teacherKey, slotId: currentSession.slotId });
          localStorage.setItem(key, raw);
        }
      }
    }
    if (!raw) return false;
    const draft = JSON.parse(raw);
    if (!draft || !Array.isArray(draft.students)) return false;
    if (offline && (!draft.teacherKey || !draft.slotId || draft.teacherKey !== currentClass?.teacherKey || draft.slotId !== currentSession?.slotId)) return false;
    if (draft.teacherKey && draft.teacherKey !== currentClass?.teacherKey) return false;
    if (draft.slotId && draft.slotId !== currentSession?.slotId) return false;
    const ids = new Set(currentStudents.map(s => s.studentId || s.id).filter(Boolean));
    if (ids.size && draft.students.some(s => (s.studentId || s.id) && !ids.has(s.studentId || s.id))) return false;

    const summaryBox = document.getElementById('students-summary-editor');
    if (typeof draft.summary === 'string') {
      currentSummary = draft.summary;
      if (summaryBox) summaryBox.value = draft.summary;
      updateSummaryPreview(draft.summary);
    }
    if (Array.isArray(draft.checkpointAreas) && draft.checkpointAreas.length > 0 && currentCheckpointAreas.length === 0) {
      currentCheckpointAreas = draft.checkpointAreas;
    }
    if (draft.checkpointGradingConfig && !currentCheckpointGradingConfig) {
      currentCheckpointGradingConfig = draft.checkpointGradingConfig;
    }
    if (draft.finalBundle && !currentFinalBundle) {
      currentFinalBundle = draft.finalBundle;
    }
    if (draft.finalGradingConfig && !currentFinalGradingConfig) {
      currentFinalGradingConfig = draft.finalGradingConfig;
    }
    if (draft.studentLetterTemplate && !currentStudentLetterTemplate) {
      currentStudentLetterTemplate = draft.studentLetterTemplate;
    }
    const isCp = isCurrentSessionCheckpoint();
    if (draft.students.length > 0) {
      const freshById = new Map(currentStudents.map(s => [s.id, s]));
      const statusMap = draft.studentStatuses && typeof draft.studentStatuses === 'object' ? draft.studentStatuses : {};
      currentStudents = draft.students.map((s, idx) => {
        const stKey = getStudentStatusKey(s, idx);
        const mappedStatus = statusMap[stKey];
        const nextSt = (!s.saveStatus && mappedStatus && mappedStatus !== 'pending')
          ? { ...s, saveStatus: mappedStatus }
          : { ...s };
        const fresh = freshById.get(s.id);
        nextSt.lmsCommentIssues = fresh?.lmsCommentIssues || [];
        if (nextSt.saveStatus === 'saving') { nextSt.saveStatus = 'unverified'; nextSt.saveError = 'Tác vụ bị gián đoạn. Hãy kiểm tra LMS.'; }
        if (!offline && fresh) {
          updateStudentAttendance(nextSt, fresh.attendance, isCp, isCurrentSession14(), fresh.attendanceLabel || '');
        }
        if (nextSt.attendance === "ABSENT" && !nextSt.note && !nextSt.comment && !nextSt.saveStatus) {
          applyAbsentDefaults(nextSt, isCp, isCurrentSession14());
        }
        if (isCp && nextSt.canComment !== false) {
          const baseCp = nextSt.checkpointData || buildAutoMappedCheckpointData(nextSt.rating || 'Khá', currentCheckpointAreas);
          const rateAreas = currentCheckpointAreas.filter(a => isCompetencyRateArea(a));
          const mergedGrades = { ...(baseCp.rateGrades || {}) };
          const missingAreas = rateAreas.filter(a => {
            const existingG = Number(mergedGrades[a.id] ?? mergedGrades[a.commentAreaId]);
            return !(existingG >= 0 && existingG <= 5);
          });
          if (missingAreas.length > 0) {
            if (nextSt.attendance === 'ABSENT') missingAreas.forEach(area => { mergedGrades[area.id] = mergedGrades._default ?? 0; });
            else Object.assign(mergedGrades, generateDistributedRateGrades(missingAreas, nextSt.rating || 'Khá'));
          }
          nextSt.checkpointData = recalculateCheckpointData({ ...baseCp, rateGrades: mergedGrades }, currentCheckpointAreas, nextSt.rating || 'Khá');
        }
        return nextSt;
      });
    }
    currentDraftStatus = draft.status === 'saved' ? 'saved' : 'draft';
    currentSavedAt = draft.savedAt || null;
    updateDraftBannerUI(true);
    renderStudentsTable();
    if (!currentSummary || !currentSummary.trim()) {
      loadDefaultSummaryForSession();
    }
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
  flushDraft();
  currentClass = null;
  currentSession = null;
  currentStudents = [];
  currentSummary = '';
  const summaryBox = document.getElementById('students-summary-editor');
  if (summaryBox) summaryBox.value = '';
  updateSummaryPreview('');
  updateHeaderInfo();
  updateStudentsSummaryMeta();
  renderStudentsTable();
}

async function syncStyleConfigForActiveClass() {
  const activeCode = getCurrentClassCode();
  if (!activeCode) return;
  try {
    const loaded = await loadCommentStyleConfig();
    const resolved = resolveStyleConfigForCourse(loaded, classifyCourseGroup(activeCode));
    if (getStyleSignature(resolved) !== getStyleSignature(loaded)) {
      currentStyleConfig = await saveCommentStyleConfig(resolved);
    } else {
      currentStyleConfig = loaded;
    }
    renderStudentsQuickStyleUI();
  } catch (_) {}
}

export function activeReportContext() {
  if (!isOwnLec(currentClass) || !currentSession || isClassExpired(currentClass)) return null;
  return {classCode:getCurrentClassCode(),sessionNumber:currentSession.sessionNumber};
}

export function setSelectedClassAndSession(cls, session) {
  flushDraft();
  currentClass = cls;
  currentSession = session;
  currentStudents = [];
  currentSummary = '';
  const summaryBox = document.getElementById('students-summary-editor');
  if (summaryBox) summaryBox.value = '';
  updateSummaryPreview('');
  setTeacherPointContext(cls, session, []);
  setFinalProjectContext(cls, session, []);
  updateHeaderInfo();
  syncStyleConfigForActiveClass();
  loadSessionDataFromLms();
}

async function loadSessionDataFromLms() {
  const tbody = document.getElementById('students-table-body');
  const countBadge = document.getElementById('students-count-header');
  const summaryBox = document.getElementById('students-summary-editor');

  // Reset sạch state của buổi cũ trước khi tải buổi mới
  const historyButton = document.getElementById('btn-class-history');
  if (historyButton) historyButton.hidden = true;
  currentSummary = '';
  currentStudents = [];
  currentCheckpointAreas = [];
  currentCheckpointGradingConfig = null;
  currentDraftStatus = null;
  currentSavedAt = null;
  if (summaryBox) summaryBox.value = '';
  updateSummaryPreview('');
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
        <td colspan="6" style="padding: 10px 14px 4px 14px; border-bottom: none;">
          <div class="mh-loading-bar"></div>
          <div style="font-size: 12px; color: #64748B; display: flex; align-items: center; gap: 6px;">
            <span class="mh-spinner" style="color: #E31E24;"></span>
            <span>Đang đồng bộ Buổi ${currentSession ? currentSession.sessionNumber : ''} và danh sách học viên từ MindX LMS...</span>
          </div>
        </td>
      </tr>
      ${Array.from({ length: 5 }, () => `
        <tr>
          <td><div class="mh-skeleton mh-skeleton-line" style="width: 75%;"></div></td>
          <td><div class="mh-skeleton mh-skeleton-pill" style="width: 96px;"></div></td>
          <td><div class="mh-skeleton mh-skeleton-pill" style="width: 112px;"></div></td>
          <td class="col-cp-scores"><div class="mh-skeleton mh-skeleton-pill" style="width: 120px;"></div></td>
          <td class="col-cp-rank"><div class="mh-skeleton mh-skeleton-pill" style="width: 32px; margin: 0 auto;"></div></td>
          <td><div class="mh-skeleton mh-skeleton-pill" style="width: 100%;"></div></td>
        </tr>
      `).join('')}
    `;
  }

  try {
    let selectedData;
    const requestedClass = currentClass;
    const requestedSession = currentSession;
    // 1. BẮT BUỘC chạy SELECT_SESSION & VERIFY_SESSION_ACTIVE trước khi LOAD_SUMMARY và LOAD_STUDENTS
    if (currentSession && currentSession.sessionNumber) {
      const selData = await apiRequest('/api/automation/sessions/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ classId: currentClass?.classId || currentClass?.id, teacherKey: currentClass?.teacherKey, roleMeta: { isSupply: currentClass?.isSupply, supplySessions: currentClass?.supplySessions }, sessionNumber: currentSession.sessionNumber, slotId: currentSession.slotId })
      });
      if (requestedClass !== currentClass || requestedSession !== currentSession) return;
      selectedData = selData;
      if (!selData.success) {
        if (tryRestoreDraftIfExists({ offline: true })) {
          toast.warning('LMS chưa đồng bộ được. Đang mở bản nháp đã lưu; MeoHub sẽ kiểm tra điểm danh trước khi Fill.');
          return;
        }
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
      if (selData.finalBundle !== undefined) {
        currentFinalBundle = selData.finalBundle || null;
      }
      if (selData.finalGradingConfig !== undefined) {
        currentFinalGradingConfig = selData.finalGradingConfig || null;
      }
      if (selData.studentLetterTemplate !== undefined) {
        currentStudentLetterTemplate = selData.studentLetterTemplate || null;
      }
    }

    // 2. LOAD_SUMMARY từ LMS
    try {
      const sumData = selectedData?.summary !== undefined ? selectedData : await apiRequest('/api/automation/summary', { expected: { classId: requestedClass?.classId || requestedClass?.id, sessionNumber: requestedSession?.sessionNumber, slotId: requestedSession?.slotId } });
      if (requestedClass !== currentClass || requestedSession !== currentSession) return;
      if (sumData.success && sumData.summary && summaryBox) {
        summaryBox.value = sumData.summary;
        currentSummary = sumData.summary;
        updateSummaryPreview(sumData.summary);
      } else {
        await loadDefaultSummaryForSession();
      }
    } catch (_) {
      await loadDefaultSummaryForSession();
    }

    if (requestedClass !== currentClass || requestedSession !== currentSession) return;
    await loadStudentsForSession(selectedData);

    if (requestedClass !== currentClass || requestedSession !== currentSession) return;
    // 4. Kiểm tra và khôi phục bản nháp nếu có (chống mất dữ liệu khi F5)
    const restored = tryRestoreDraftIfExists();
    if (!restored && currentClass?.teacherKey && currentSession?.slotId && currentStudents.length) saveCurrentDraft({ isRestored: true });
  } catch (err) {
    if (tryRestoreDraftIfExists({ offline: true })) toast.warning('Đang sử dụng bản nháp đã lưu vì LMS chưa phản hồi.');
    console.warn('[Students] Lỗi quy trình SELECT_SESSION -> LOAD_STUDENTS:', err);
  }
}

function isWorkspaceExpired(cls, session) {
  if (!cls) return false;
  return isClassExpired(cls) || session?.isAvailable === false;
}

export async function initStudentsTab() {
  bindStudentsEvents();
  currentStyleConfig = await loadCommentStyleConfig();
  if (isWorkspaceExpired(currentClass, currentSession)) resetStudentsWorkspace();
  if (!currentClass || !currentSession) {
    try {
      const lastRaw = localStorage.getItem('mindx_last_active_workspace');
      if (lastRaw) {
        const parsed = JSON.parse(lastRaw);
        if (parsed && parsed.cls && parsed.session) {
          const active = await globalThis.chrome?.storage?.local?.get('mindx_active_teacher_key');
          if ((active && (!parsed.cls.teacherKey || parsed.cls.teacherKey !== active.mindx_active_teacher_key)) ||
              isWorkspaceExpired(parsed.cls, parsed.session)) {
            localStorage.removeItem('mindx_last_active_workspace');
          } else {
            currentClass = parsed.cls;
            currentSession = parsed.session;
            tryRestoreDraftIfExists();
          }
        }
      }
    } catch (_) {}
  }
  const activeCode = getCurrentClassCode();
  if (activeCode) {
    const resolvedStyle = resolveStyleConfigForCourse(currentStyleConfig, classifyCourseGroup(activeCode));
    if (getStyleSignature(resolvedStyle) !== getStyleSignature(currentStyleConfig)) {
      currentStyleConfig = await saveCommentStyleConfig(resolvedStyle);
    }
  }
  renderStudentsQuickStyleUI();
  bindStudentsQuickStyleEvents();
  updateHeaderInfo();
  updateSummaryPreview();
}

function updateHeaderInfo() {
  const pill = document.getElementById('students-selected-pill');
  const roleBadge = document.getElementById('students-role-badge');
  const cpBadge = document.getElementById('students-checkpoint-badge');
  const desc = document.getElementById('students-selected-desc');

  if (currentClass && currentSession) {
    if (pill) {
      pill.textContent = `${currentClass.title.split('—')[0].trim()} — ${currentSession.title || `Buổi ${currentSession.sessionNumber}`}`;
      pill.className = 'tag tag-blue';
    }
    if (roleBadge) {
      if (isOwnSupplySession(currentClass, currentSession)) {
        roleBadge.className = 'tag tag-yellow';
        roleBadge.textContent = currentSession.sessionNumber
          ? `Dạy thay (Supply • Buổi ${currentSession.sessionNumber})`
          : 'Dạy thay (Supply)';
      } else if (getClassDisplayRole(currentClass).role === 'LEC') {
        roleBadge.className = 'tag tag-blue';
        roleBadge.textContent = 'Chủ nhiệm (LEC)';
      }
      roleBadge.style.display = isOwnSupplySession(currentClass, currentSession) || getClassDisplayRole(currentClass).role === 'LEC' ? 'inline-block' : 'none';
    }
    if (cpBadge) {
      const cpNum = getCheckpointNumber(getCurrentClassCode(), currentSession.sessionNumber, getCurrentCourseName());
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
    if (roleBadge) roleBadge.style.display = 'none';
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

    if (classCode !== (currentClass?.classCode || currentClass?.code || currentClass?.title) ||
        sessionParam !== (currentSession?.sessionNumber || currentSession?.title)) return;
    if (result.success && result.data && result.data.formattedSummary && !summaryBox.value.trim()) {
      summaryBox.value = result.data.formattedSummary;
      currentSummary = result.data.formattedSummary;
      updateSummaryPreview(result.data.formattedSummary);
      if (isRestoredDraft) saveCurrentDraft();
    }
  } catch (err) {
    console.warn('[Students] Lỗi tải tóm tắt giáo trình từ API:', err.message);
  }
}

function updateSummaryPreview(textOverride = null) {
  const previewEl = document.getElementById('students-summary-preview');
  const summaryBox = document.getElementById('students-summary-editor');
  const raw = textOverride !== null ? textOverride : (summaryBox ? summaryBox.value : currentSummary);
  const compact = String(raw || '').replace(/\s+/g, ' ').trim();
  if (previewEl) {
    previewEl.textContent = compact || 'Chưa có tóm tắt buổi học (bấm để mở rộng)';
    previewEl.classList.toggle('is-empty', !compact);
  }
}

function updateStudentsSummaryMeta() {
  const metaEl = document.getElementById('students-attendance-summary');
  if (!metaEl) return;
  if (!Array.isArray(currentStudents) || currentStudents.length === 0) {
    metaEl.textContent = '';
    return;
  }
  const isCp = isCurrentSessionCheckpoint();
  let present = 0;
  let absent = 0;
  let unmarked = 0;
  let commentable = 0;
  let noted = 0;
  for (const st of currentStudents) {
    if (!st) continue;
    if (st.attendance === 'ABSENT') absent++;
    else if (st.attendance === 'UNMARKED') unmarked++;
    else present++;
    if (isStudentCommentable(st, isCp)) {
      commentable++;
      if (String(st.note || '').trim()) noted++;
    }
  }
  const parts = [`${present} có mặt`];
  if (absent > 0) parts.push(`${absent} vắng`);
  if (unmarked > 0) parts.push(`${unmarked} chưa điểm danh`);
  parts.push(`${noted}/${commentable} đã ghi chú`);
  metaEl.textContent = parts.join(' · ');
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
        } else if (res.ok && res.data?.valid === false) {
          toast.error('Phiên đăng nhập MindX LMS không hợp lệ hoặc đã hết hạn. Đang chuyển sang Cấu hình.');
          switchTab('tab-config');
        } else {
          toast.error(`Không thể kiểm tra kết nối LMS: ${res.error || 'LMS chưa phản hồi.'}`);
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

async function loadStudentsForSession(selectedData) {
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
    const selected = currentSession;
    const res = Array.isArray(selectedData?.students) ? selectedData : await apiRequest('/api/automation/students', {
      expected: { classId: currentClass?.classId || currentClass?.id, sessionNumber: selected?.sessionNumber, slotId: selected?.slotId }
    });
    if (currentSession !== selected) return;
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
      if (res.finalBundle !== undefined) {
        currentFinalBundle = res.finalBundle || null;
      }
      if (res.finalGradingConfig !== undefined) {
        currentFinalGradingConfig = res.finalGradingConfig || null;
      }
      if (res.studentLetterTemplate !== undefined) {
        currentStudentLetterTemplate = res.studentLetterTemplate || null;
      }
      if (res.commentAudit?.issues?.some(issue => issue.reason === 'MISSING_ATTENDANCE')) {
        const missing = res.commentAudit.issues.filter(issue => issue.reason === 'MISSING_ATTENDANCE');
        toast.warning('LMS chưa trả điểm danh cho ' + missing.length + ' học viên trong danh sách lớp. Cần kiểm tra trước khi kết luận đã Fill đủ.');
      }
      const isCp = isCurrentSessionCheckpoint();
      const isS14 = isCurrentSession14();
      const usedInitScores = new Set();
      currentStudents = studentsList.map((s, idx) => {
        const rawAtt = (s.attendanceStatus || s.attendance || 'UNMARKED').toUpperCase();
        const normalizedAtt = rawAtt === 'ABSENT' || rawAtt === 'UNMARKED' ? rawAtt : 'PRESENT';
        const stObj = {
          id: s.id || `st-${idx}`,
          name: s.studentName || s.name,
          attendance: normalizedAtt,
          attendanceLabel: s.attendanceLabel || '',
          lmsCommentIssues: Array.isArray(s.lmsCommentIssues) ? s.lmsCommentIssues : [],
          canComment: isCp ? (s.canComment !== false) : (s.canComment !== false && normalizedAtt !== 'ABSENT'),
          rating: 'Khá',
          note: '',
          comment: '',
          ...(s.studentWork ? { studentWork: s.studentWork } : {}),
          ...(Array.isArray(s.studentWorks) ? { studentWorks: s.studentWorks } : {}),
          ...(s.studentLetter ? { studentLetter: s.studentLetter } : {})
        };
        if (isCp) {
          if (s.checkpointData) {
            stObj.checkpointData = recalculateCheckpointData(s.checkpointData, currentCheckpointAreas);
          } else {
            stObj.checkpointData = buildAutoMappedCheckpointData('Khá', currentCheckpointAreas, null, usedInitScores);
            if (stObj.canComment !== false) usedInitScores.add(stObj.checkpointData.competencyScore);
          }
        } else if (isS14) {
          if (s.finalData) {
            stObj.finalData = recalculateFinalData(s.finalData, currentFinalBundle, currentFinalGradingConfig);
          } else {
            stObj.finalData = buildAutoMappedFinalData('Khá', currentFinalBundle, null, currentFinalGradingConfig);
          }
          if (!stObj.studentLetter && currentStudentLetterTemplate) {
            stObj.studentLetter = {
              id: null,
              emailTemplateId: currentStudentLetterTemplate.id || '',
              sourceContent: currentStudentLetterTemplate.content || '',
              learnedFromMindx: '',
              suggestionsFromMindx: '',
              futureDirection: ''
            };
          }
        }
        if (normalizedAtt === "ABSENT") {
          const savedComment = String(s.comment || "").trim();
          if (savedComment) stObj.comment = stObj.note = savedComment;
          applyAbsentDefaults(stObj, isCp, isS14, Boolean(savedComment && (isCp ? s.checkpointData : s.finalData)));
        }
        return stObj;
      });
    } else {
      await handleSessionExpiredIfAny(res);
      currentStudents = [];
      setTeacherPointContext(currentClass, currentSession, []);
      setFinalProjectContext(currentClass, currentSession, []);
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
    setFinalProjectContext(currentClass, currentSession, []);
    renderStudentsErrorBanner({
      code: (err && err.code) || 'NETWORK_ERROR',
      message: (err && err.message) || 'Lỗi kết nối khi tải danh sách học viên.'
    });
    return;
  }

  if (countBadge) countBadge.textContent = currentStudents.length;
  setTeacherPointContext(currentClass, currentSession, currentStudents);
  setFinalProjectContext(currentClass, currentSession, currentStudents);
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

const C4K_EXTRA_QUICK_NOTE_TAGS = [
  { label: 'Đã hoàn thành BTVN', type: 'strength' },
  { label: 'Tự sửa lỗi (debug) tốt', type: 'strength' },
  { label: 'Chưa làm bài tập về nhà', type: 'improve' },
  { label: 'Làm BTVN chưa đầy đủ', type: 'improve' },
  { label: 'Còn hay lỗi cú pháp / nhầm khối lệnh', type: 'improve' }
];

const CHECKPOINT_QUICK_NOTE_TAGS = [
  { label: 'Nắm vững kiến thức cũ', type: 'strength' },
  { label: 'Hoàn thành tốt bài thực hành', type: 'strength' },
  { label: 'Vận dụng kiến thức linh hoạt', type: 'strength' },
  { label: 'Làm bài độc lập, tự giác', type: 'strength' },
  { label: 'Cần ôn lại kiến thức cũ', type: 'improve' },
  { label: 'Bài thực hành chưa hoàn thiện', type: 'improve' },
  { label: 'Cần đọc kỹ đề bài hơn', type: 'improve' },
  { label: 'Còn phụ thuộc gợi ý, cần rèn làm độc lập', type: 'improve' },
  { label: 'Còn cần thầy hỗ trợ nhiều', type: 'improve' }
];

const CHECKPOINT_ROB_EXTRA_TAGS = [
  { label: 'Lắp ráp & lập trình đúng yêu cầu', type: 'strength' },
  { label: 'Cần ôn lại cấu trúc lắp ráp / khối lệnh', type: 'improve' }
];

const CHECKPOINT_C4K_EXTRA_TAGS = [
  { label: 'Tư duy logic & debug tốt', type: 'strength' },
  { label: 'Cần rèn thêm cách xử lý lỗi (debug)', type: 'improve' }
];

const SESSION14_PRESENTATION_TAGS = [
  { label: 'Sản phẩm hoàn thiện tốt, sáng tạo', type: 'strength' },
  { label: 'Sản phẩm chạy mượt, đúng chủ đề', type: 'strength' },
  { label: 'Slide thuyết trình đẹp, rõ ràng', type: 'strength' },
  { label: 'Thuyết trình tự tin, mạch lạc', type: 'strength' },
  { label: 'Trả lời câu hỏi BGK rất tốt', type: 'strength' },
  { label: 'Làm chủ tốt nội dung sản phẩm', type: 'strength' },
  { label: 'Sản phẩm cần hoàn thiện thêm tính năng', type: 'improve' },
  { label: 'Slide cần gọn gàng, trực quan hơn', type: 'improve' },
  { label: 'Thuyết trình còn hơi nhỏ / rụt rè', type: 'improve' },
  { label: 'Cần tự tin hơn khi trả lời câu hỏi BGK', type: 'improve' },
  { label: 'Cần chuẩn bị kỹ hơn phần demo sản phẩm', type: 'improve' }
];

const SESSION14_ROB_PRESENTATION_TAGS = [
  { label: 'Thuyết trình tự tin, trình bày rõ ý tưởng thiết kế robot', type: 'strength' },
  { label: 'Phần lập trình robot mượt mà, điều khiển chính xác', type: 'strength' },
  { label: 'Mô hình robot lắp ráp chắc chắn, sáng tạo', type: 'strength' },
  { label: 'Trả lời câu hỏi BGK tự tin, hiểu rõ sản phẩm', type: 'strength' },
  { label: 'Phối hợp nhóm ăn ý khi demo và thuyết trình', type: 'strength' },
  { label: 'Thuyết trình còn hơi rụt rè, cần nói to rõ hơn', type: 'improve' },
  { label: 'Cần giải thích rõ hơn phần lập trình / khối lệnh điều khiển', type: 'improve' },
  { label: 'Cần tự tin hơn khi trả lời câu hỏi của BGK', type: 'improve' },
  { label: 'Cần tinh chỉnh thêm độ ổn định của mô hình robot', type: 'improve' }
];

const SESSION14_PTB_HACKERRANK_TAGS = [
  { label: 'Tập trung cao độ, làm bài thi nghiêm túc', type: 'strength' },
  { label: 'Bình tĩnh, chủ động xử lý đề thi HackerRank', type: 'strength' },
  { label: 'Kỹ năng lập trình Python vững, code sạch rõ ràng', type: 'strength' },
  { label: 'Tự debug tốt, vượt qua nhiều test case', type: 'strength' },
  { label: 'Ghi nhớ tốt cú pháp, vòng lặp, hàm và kiểu dữ liệu', type: 'strength' },
  { label: 'Tư duy logic tốt, phân tích bài toán mạch lạc', type: 'strength' },
  { label: 'Cần tập trung hơn, tránh vội vàng khi gặp bài khó', type: 'improve' },
  { label: 'Cần rèn thêm tốc độ viết code và kiểm tra lỗi cú pháp', type: 'improve' },
  { label: 'Cần luyện thêm kỹ năng debug và xử lý test case biên', type: 'improve' },
  { label: 'Cần ôn lại cú pháp Python để ghi nhớ chắc chắn hơn', type: 'improve' },
  { label: 'Cần đọc kỹ đề và phân tích tư duy logic trước khi code', type: 'improve' }
];

function isPtbClassCode(classCode = '') {
  return /(?:^|[-_])PTB(?:\d|[-_]|$)/i.test(String(classCode || '').trim());
}

function mergeTagsStrengthFirst(...tagLists) {
  const all = tagLists.flat();
  const strengths = all.filter(t => t.type !== 'improve');
  const improves = all.filter(t => t.type === 'improve');
  return [...strengths, ...improves];
}

/** Trả về danh sách tag ghi chú nhanh phù hợp với nhóm lớp và loại buổi (thường / Checkpoint / Buổi 14). */
export function getQuickNoteTagsForSession(classCode = '', sessionNumber = null, courseName = '') {
  const group = classifyCourseGroup(classCode);
  if (Number(sessionNumber) === 14) {
    if (isPtbClassCode(classCode)) return SESSION14_PTB_HACKERRANK_TAGS;
    if (group === 'ROB') return SESSION14_ROB_PRESENTATION_TAGS;
    return SESSION14_PRESENTATION_TAGS;
  }
  const isCp = isCheckpointSession(classCode, sessionNumber, courseName);
  if (isCp) {
    const extra = group === 'ROB'
      ? CHECKPOINT_ROB_EXTRA_TAGS
      : (group === 'C4K' ? CHECKPOINT_C4K_EXTRA_TAGS : []);
    return mergeTagsStrengthFirst(CHECKPOINT_QUICK_NOTE_TAGS, extra);
  }
  const extra = group === 'C4K' ? C4K_EXTRA_QUICK_NOTE_TAGS : [];
  return mergeTagsStrengthFirst(QUICK_NOTE_TAGS, extra);
}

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

function closeQuickNotePopover() {
  const popoverEl = document.getElementById('quick-note-popover');
  if (activeNotePopoverTrigger) {
    activeNotePopoverTrigger.classList.remove('is-open');
    activeNotePopoverTrigger = null;
  }
  activeNotePopoverIdx = null;
  if (!popoverEl) return;
  if (typeof popoverEl.hidePopover === 'function') {
    try {
      if (popoverEl.matches(':popover-open')) popoverEl.hidePopover();
    } catch (_) {}
  }
  popoverEl.classList.remove('is-open-fallback');
}

function positionQuickNotePopover(popoverEl, triggerBtn) {
  if (!popoverEl || !triggerBtn) return;
  const rect = triggerBtn.getBoundingClientRect();
  const popW = popoverEl.offsetWidth || 420;
  const popH = popoverEl.offsetHeight || 280;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const gap = 6;
  const pad = 12;

  const left = Math.max(pad, Math.min(rect.right - popW, vw - popW - pad));
  const spaceBelow = vh - rect.bottom - pad;
  const spaceAbove = rect.top - pad;
  const top = (popH + gap <= spaceBelow || spaceBelow >= spaceAbove)
    ? Math.min(vh - popH - pad, rect.bottom + gap)
    : Math.max(pad, rect.top - popH - gap);

  popoverEl.style.left = `${Math.round(left)}px`;
  popoverEl.style.top = `${Math.round(top)}px`;
}

function renderQuickNotePopoverContent(studentIdx) {
  const bodyEl = document.getElementById('quick-note-popover-body');
  const student = currentStudents[studentIdx];
  if (!bodyEl || !student) return;

  const activeTags = getQuickNoteTagsForSession(
    getCurrentClassCode(),
    currentSession ? currentSession.sessionNumber : null,
    getCurrentCourseName()
  );
  const strengths = activeTags.filter(t => t.type !== 'improve');
  const improves = activeTags.filter(t => t.type === 'improve');
  const noteTokens = parseNoteTokens(student.note).map(t => t.toLowerCase());

  const renderGroup = (title, cls, items) => {
    if (items.length === 0) return '';
    return `
      <div>
        <div class="quick-note-popover-group-title ${cls}">${title}</div>
        <div class="quick-note-popover-chips">
          ${items.map(tag => {
            const isActive = noteTokens.includes(tag.label.toLowerCase());
            const prefix = isActive ? '✓' : '+';
            const chipCls = cls === 'improve' ? 'qn-improve' : 'qn-strength';
            return `<button type="button" class="qn-pop-chip ${chipCls} ${isActive ? 'active' : ''}" data-tag="${escapeHtml(tag.label)}"><span>${prefix}</span><span>${escapeHtml(tag.label)}</span></button>`;
          }).join('')}
        </div>
      </div>
    `;
  };

  bodyEl.innerHTML = renderGroup('Điểm mạnh', 'strength', strengths) + renderGroup('Điểm cần sửa', 'improve', improves);

  bodyEl.querySelectorAll('.qn-pop-chip').forEach(chip => {
    chip.onclick = () => {
      const tagLabel = chip.getAttribute('data-tag');
      const st = currentStudents[studentIdx];
      if (!st || !isStudentCommentable(st)) return;

      const updatedNote = toggleQuickTagInNote(st.note, tagLabel);
      st.note = updatedNote;
      if (st.attendance === "ABSENT") st.comment = updatedNote;
      scheduleDraft();
      updateStudentsSummaryMeta();

      const inp = document.querySelector(`#students-table-body .st-note-input[data-idx="${studentIdx}"]`);
      if (inp) inp.value = updatedNote;
      renderQuickNotePopoverContent(studentIdx);
      if (activeNotePopoverTrigger) {
        const popEl = document.getElementById('quick-note-popover');
        positionQuickNotePopover(popEl, activeNotePopoverTrigger);
      }
    };
  });
}

function openQuickNotePopover(studentIdx, triggerBtn) {
  const popoverEl = document.getElementById('quick-note-popover');
  const student = currentStudents[studentIdx];
  if (!popoverEl || !triggerBtn || !student || !isStudentCommentable(student)) return;

  const isAlreadyOpenForSame = activeNotePopoverIdx === studentIdx && (
    (typeof popoverEl.matches === 'function' && popoverEl.matches(':popover-open')) ||
    popoverEl.classList.contains('is-open-fallback')
  );
  if (isAlreadyOpenForSame) {
    closeQuickNotePopover();
    return;
  }

  if (activeNotePopoverTrigger) {
    activeNotePopoverTrigger.classList.remove('is-open');
  }
  activeNotePopoverIdx = studentIdx;
  activeNotePopoverTrigger = triggerBtn;
  triggerBtn.classList.add('is-open');

  renderQuickNotePopoverContent(studentIdx);

  if (typeof popoverEl.showPopover === 'function') {
    try {
      if (!popoverEl.matches(':popover-open')) popoverEl.showPopover();
    } catch (_) {
      popoverEl.classList.add('is-open-fallback');
    }
  } else {
    popoverEl.classList.add('is-open-fallback');
  }
  positionQuickNotePopover(popoverEl, triggerBtn);
}

const RANK_LABEL_MAP = {
  S: 'Rank S — Xuất sắc vượt trội',
  A: 'Rank A — Xuất sắc',
  B: 'Rank B — Khá',
  C: 'Rank C — Trung bình',
  D: 'Rank D — Cần cố gắng'
};

export function getRankBadgeInfo(rank) {
  const r = String(rank || '').trim().toUpperCase();
  if (r === 'S' || r === 'A' || r === 'B' || r === 'C' || r === 'D') {
    return {
      text: r,
      cls: `rank-${r.toLowerCase()}`,
      tooltip: RANK_LABEL_MAP[r]
    };
  }
  return {
    text: '-',
    cls: 'rank-empty',
    tooltip: 'Chưa có Rank'
  };
}

function renderStudentsTable(rowIndex = null) {
  closeQuickNotePopover();
  const tableEl = document.getElementById('students-main-table');
  const tbody = document.getElementById('students-table-body');
  const countBadge = document.getElementById('students-count-header');
  if (!tbody) return;

  if (countBadge) countBadge.textContent = currentStudents.length;
  updateStudentsSummaryMeta();
  const historyButton = document.getElementById('btn-class-history');
  if (historyButton) {
    historyButton.hidden = !(canReadClassHistory(currentClass) && currentSession?.slotId && currentStudents.some(s => s.id && !/^st-\d+$/.test(s.id)));
    historyButton.onclick = async () => {
      const { openProgress } = await import('./progress.js');
      if (!historyButton.hidden) openProgress(currentClass, currentSession, null, getGeminiConfig(), currentStudents);
    };
  }

  const isCp = isCurrentSessionCheckpoint();
  const isSession14 = isCurrentSession14();
  if (tableEl) {
    tableEl.classList.toggle('is-checkpoint-mode', isCp || isSession14);
  }

  if (currentStudents.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; padding: 36px; color: #64748B;">
          <div style="color: #94A3B8; margin-bottom: 8px; display: flex; justify-content: center;">${ICONS.users(28)}</div>
          <div>Chưa có học viên. Hãy chọn lớp và buổi học để tải dữ liệu.</div>
        </td>
      </tr>
    `;
    return;
  }

  const studentRow = (st, idx) => {
    const isAbsent = st.attendance === 'ABSENT';
    const isUnmarked = st.attendance === 'UNMARKED';
    const attBadgeClass = isAbsent
      ? 'tag-red'
      : (isUnmarked ? 'tag-gray' : (st.attendanceLabel === 'Đi trễ' ? 'tag-amber' : 'tag-green'));
    const attBadgeText = st.attendanceLabel || (isAbsent ? 'Vắng mặt' : (isUnmarked ? 'Chưa điểm danh' : 'Có mặt'));
    const isEditable = isCp || !isAbsent;
    const disabledAttr = isEditable ? '' : 'disabled';
    const disabledStyle = isEditable ? '' : 'opacity: 0.55; cursor: not-allowed; background-color: #F1F5F9;';

    if (isCp && isEditable && !st.checkpointData) {
      st.checkpointData = buildAutoMappedCheckpointData(
        st.rating || 'Khá',
        currentCheckpointAreas,
        null,
        getPeerCompetencyScores(st.rating || 'Khá', idx)
      );
    }
    const cp = st.checkpointData || null;

    let cpCellHtml = '<td class="col-cp-scores"></td><td class="col-cp-rank"></td>';
    const rankContentArea = isSession14 ? getPrimaryFinalContentArea(currentFinalBundle) : null;
    if (isCp) {
      if (isEditable && cp) {
        const rankInfo = getRankBadgeInfo(cp.rank);
        cpCellHtml = `
          <td class="col-cp-scores">
            <div class="cp-scores-cell-inner">
              <input type="number" class="form-control cp-score-input st-cp-practice" data-idx="${idx}" min="0" max="5" step="0.5" value="${cp.practiceScore ?? 4}" title="Điểm Thực hành (0–5)">
              <input type="number" class="form-control cp-score-input cp-score-input-quiz st-cp-correct" data-idx="${idx}" min="0" max="10" step="1" value="${cp.correctCount ?? 8}" title="Số câu Trắc nghiệm đúng (${cp.checkpointScore ?? 4}đ)">
              <span class="cp-total-badge st-cp-total-badge" data-idx="${idx}" title="Tổng điểm: ${cp.totalScore ?? 4} (NL: ${cp.competencyScore ?? 4})">${cp.totalScore ?? 4}</span>
              <button type="button" class="btn-cp-detail-link btn-cp-criteria-detail" data-idx="${idx}">Chi tiết</button>
            </div>
          </td>
          <td class="col-cp-rank">
            <span class="cp-rank-box ${rankInfo.cls} st-cp-rank-badge" data-idx="${idx}" title="${escapeHtml(rankInfo.tooltip)}">${escapeHtml(rankInfo.text)}</span>
          </td>
        `;
      } else {
        cpCellHtml = `
          <td class="col-cp-scores">
            <div class="cp-scores-cell-inner" style="opacity: 0.55;">
              <input type="number" class="form-control cp-score-input" value="0" disabled aria-label="Điểm thực hành">
              <input type="number" class="form-control cp-score-input cp-score-input-quiz" value="0" disabled aria-label="Số câu trắc nghiệm">
              <span class="cp-total-badge">—</span>
            </div>
          </td>
          <td class="col-cp-rank">
            <span class="cp-rank-box rank-empty" title="Chưa có Rank">-</span>
          </td>
        `;
      }
    } else if (isSession14) {
      if (isEditable) {
        if (!st.finalData) {
          st.finalData = buildAutoMappedFinalData(st.rating || 'Khá', currentFinalBundle, null, currentFinalGradingConfig);
        }
        const fd = st.finalData;
        const rankInfo = getRankBadgeInfo(fd.rank);
        const maxDemo = currentFinalBundle?.demoConfig?.maxTotalScore || 5;
        const awardVal = rankContentArea ? Math.max(0, Math.min(5, Math.round(Number(fd.rateGrades?.[rankContentArea.id] ?? 4)))) : null;
        const awardSelectHtml = rankContentArea
          ? `<select class="form-control st-final-award-rank" data-idx="${idx}" data-area-id="${escapeHtml(rankContentArea.id)}" title="${escapeHtml(rankContentArea.name || 'Xếp hạng giải trên lớp')}" style="width: 82px; padding: 3px 6px; font-size: 12px; height: 30px;">
              ${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}" ${awardVal === n ? 'selected' : ''}>Hạng ${n}</option>`).join('')}
            </select>`
          : '';
        cpCellHtml = `
          <td class="col-cp-scores">
            <div class="cp-scores-cell-inner" style="flex-wrap: wrap; gap: 4px;">
              <input type="number" class="form-control cp-score-input st-final-demo" data-idx="${idx}" min="0" max="${maxDemo}" step="0.25" value="${fd.demoScore ?? 4.25}" title="Điểm Demo (0–${maxDemo}, tự động phân bổ các tiêu chí)">
              ${awardSelectHtml}
              <span class="cp-total-badge st-final-total-badge" data-idx="${idx}" title="Tổng Final: ${fd.totalScore} (Demo: ${fd.demoScore} • ĐNL: ${fd.competencyScore})">${fd.totalScore}</span>
              <button type="button" class="btn-cp-detail-link btn-final-criteria-detail" data-idx="${idx}">Chi tiết</button>
            </div>
          </td>
          <td class="col-cp-rank">
            <span class="cp-rank-box ${rankInfo.cls} st-final-rank-badge" data-idx="${idx}" title="${escapeHtml(rankInfo.tooltip)}">${escapeHtml(rankInfo.text)}</span>
          </td>
        `;
      } else {
        cpCellHtml = `
          <td class="col-cp-scores">
            <div class="cp-scores-cell-inner" style="opacity: 0.55;">
              <input type="number" class="form-control cp-score-input" value="0" disabled aria-label="Điểm Demo">
              <span class="cp-total-badge">—</span>
            </div>
          </td>
          <td class="col-cp-rank">
            <span class="cp-rank-box rank-empty" title="Chưa có Rank">-</span>
          </td>
        `;
      }
    }

    const isPtbS14 = isSession14 && isPtbClassCode(getCurrentClassCode());
    const isRobS14 = isSession14 && classifyCourseGroup(getCurrentClassCode()) === 'ROB';
    const notePlaceholder = (!isEditable)
      ? 'Học viên vắng mặt'
      : (isPtbS14
        ? 'Ghi chú thái độ tập trung, kỹ năng lập trình, khả năng ghi nhớ, tư duy logic...'
        : (isRobS14
          ? 'Ghi chú nhanh: thuyết trình, lập trình robot, trả lời câu hỏi BGK...'
          : (isSession14 ? 'Ghi chú thuyết trình, slide, sản phẩm, hỏi đáp BGK...' : 'Điểm mạnh / điểm cần sửa...')));

    const robFinalContentVal = (isSession14 && rankContentArea && st.finalData?.areaContents)
      ? (st.finalData.areaContents[rankContentArea.id] || '')
      : '';
    const robFinalContentBoxHtml = (isSession14 && rankContentArea && isEditable)
      ? `<textarea class="form-control st-final-content-input" data-idx="${idx}" data-area-id="${escapeHtml(rankContentArea.id)}" rows="2" placeholder="Nhận xét buổi thuyết trình (thuyết trình, lập trình Robot, trả lời BGK) — để trống AI tự điền..." style="margin-top: 6px; font-size: 12px; line-height: 1.4; resize: vertical; background: #FFFDF7; border-color: #FDE68A;">${escapeHtml(robFinalContentVal)}</textarea>`
      : '';

    return `
      <tr data-student-idx="${idx}" class="${(!isEditable) ? 'student-row-absent' : ''}">
        <td style="font-weight: 700; color: ${(!isEditable) ? '#94A3B8' : '#0F172A'};">
          ${escapeHtml(st.name)}
          ${canReadClassHistory(currentClass) && currentSession?.slotId && st.id && !/^st-\d+$/.test(st.id) ? '<button type="button" class="dash-link progress-link" data-profile="'+idx+'">Xem tiến độ →</button>' : ''}
        </td>
        <td>
          <span class="tag ${attBadgeClass} st-attendance-badge" title="Trạng thái điểm danh đọc từ MindX LMS">${escapeHtml(attBadgeText)}</span>
        </td>
        <td>
          <select class="form-control st-rating-select" data-idx="${idx}" ${disabledAttr} style="width: 132px; ${disabledStyle}">
            <option value="Giỏi" ${st.rating === 'Giỏi' ? 'selected' : ''}>Giỏi</option>
            <option value="Khá" ${!st.rating || st.rating === 'Khá' ? 'selected' : ''}>Khá</option>
            <option value="Trung bình khá" ${st.rating === 'Trung bình khá' ? 'selected' : ''}>Trung bình khá</option>
            <option value="Trung bình" ${st.rating === 'Trung bình' ? 'selected' : ''}>Trung bình</option>
            <option value="Yếu" ${st.rating === 'Yếu' ? 'selected' : ''}>Yếu</option>
          </select>
        </td>
        ${cpCellHtml}
        <td>
          <div class="note-cell-inner">
            <input type="text" class="form-control st-note-input compact-note-input" data-idx="${idx}" value="${escapeHtml(st.note || '')}" ${disabledAttr} placeholder="${notePlaceholder}" style="${disabledStyle}">
            <button type="button" class="btn-note-tag-trigger" data-idx="${idx}" ${disabledAttr}>+ Tag</button>
          </div>
          ${robFinalContentBoxHtml}
        </td>
      </tr>
    `;
  };
  let scope = tbody;
  const old = rowIndex === null ? null : tbody.querySelector('[data-student-idx="'+rowIndex+'"]');
  if (old) {
    const active = old.contains(document.activeElement) ? document.activeElement.classList[1] : null;
    old.outerHTML = studentRow(currentStudents[rowIndex],rowIndex);
    scope = tbody.querySelector('[data-student-idx="'+rowIndex+'"]');
    if (active) scope.querySelector('.'+active)?.focus({preventScroll:true});
  } else {
    tbody.innerHTML = currentStudents.map(studentRow).join('');
  }

  scope.querySelectorAll('[data-profile]').forEach(btn => {
    btn.onclick = async () => {
      const { openProgress } = await import('./progress.js');
      if (btn.isConnected) openProgress(currentClass,currentSession,currentStudents[Number(btn.dataset.profile)],getGeminiConfig(),currentStudents);
    };
  });

  scope.querySelectorAll('.st-rating-select').forEach(sel => {
    sel.onchange = () => {
      const idx = parseInt(sel.getAttribute('data-idx'), 10);
      currentStudents[idx].rating = sel.value;
      if (isCp) {
        currentStudents[idx].checkpointData = buildAutoMappedCheckpointData(
          sel.value,
          currentCheckpointAreas,
          currentStudents[idx].checkpointData,
          getPeerCompetencyScores(sel.value, idx)
        );
        saveCurrentDraft();
        renderStudentsTable(idx);
        return;
      }
      if (isSession14) {
        const prevContents = currentStudents[idx]?.finalData?.areaContents || {};
        currentStudents[idx].finalData = buildAutoMappedFinalData(
          sel.value,
          currentFinalBundle,
          { areaContents: prevContents },
          currentFinalGradingConfig
        );
        saveCurrentDraft();
        renderStudentsTable(idx);
        return;
      }
      saveCurrentDraft();
    };
  });

  if (isSession14) {
    const syncFinalRowBadges = (idx) => {
      const fd = currentStudents[idx]?.finalData;
      if (!fd) return;
      const badge = scope.querySelector(`.st-final-total-badge[data-idx="${idx}"]`);
      if (badge) {
        badge.textContent = String(fd.totalScore);
        badge.title = `Tổng Final: ${fd.totalScore} (Demo: ${fd.demoScore} • ĐNL: ${fd.competencyScore})`;
      }
      const rankBadge = scope.querySelector(`.st-final-rank-badge[data-idx="${idx}"]`);
      if (rankBadge) {
        const rankInfo = getRankBadgeInfo(fd.rank);
        rankBadge.className = `cp-rank-box ${rankInfo.cls} st-final-rank-badge`;
        rankBadge.textContent = rankInfo.text;
        rankBadge.title = rankInfo.tooltip;
      }
    };

    scope.querySelectorAll('.st-final-demo').forEach(inp => {
      inp.oninput = () => {
        const idx = parseInt(inp.getAttribute('data-idx'), 10);
        const st = currentStudents[idx];
        if (!st) return;
        const targetDemo = parseFloat(inp.value);
        const safeDemo = Number.isFinite(targetDemo) ? targetDemo : 0;
        const tplQs = currentFinalBundle?.demoConfig?.demoQuestions || (st.finalData?.demoQuestions || []);
        const distributedQs = tplQs.length > 0 ? distributeDemoScoreUI(safeDemo, tplQs) : [];
        st.finalData = recalculateFinalData(
          {
            ...(st.finalData || buildAutoMappedFinalData(st.rating || 'Khá', currentFinalBundle, null, currentFinalGradingConfig)),
            demoScore: safeDemo,
            demoQuestions: distributedQs
          },
          currentFinalBundle,
          currentFinalGradingConfig
        );
        syncFinalRowBadges(idx);
        scheduleDraft();
      };
    });

    scope.querySelectorAll('.st-final-award-rank').forEach(sel => {
      sel.onchange = () => {
        const idx = parseInt(sel.getAttribute('data-idx'), 10);
        const areaId = sel.getAttribute('data-area-id');
        const st = currentStudents[idx];
        if (!st || !areaId) return;
        const baseFd = st.finalData || buildAutoMappedFinalData(st.rating || 'Khá', currentFinalBundle, null, currentFinalGradingConfig);
        const nextRateGrades = { ...(baseFd.rateGrades || {}), [areaId]: Number(sel.value) };
        st.finalData = recalculateFinalData(
          { ...baseFd, rateGrades: nextRateGrades },
          currentFinalBundle,
          currentFinalGradingConfig
        );
        syncFinalRowBadges(idx);
        saveCurrentDraft();
      };
    });

    scope.querySelectorAll('.st-final-content-input').forEach(ta => {
      ta.oninput = () => {
        const idx = parseInt(ta.getAttribute('data-idx'), 10);
        const areaId = ta.getAttribute('data-area-id');
        const st = currentStudents[idx];
        if (!st || !areaId) return;
        if (!st.finalData) {
          st.finalData = buildAutoMappedFinalData(st.rating || 'Khá', currentFinalBundle, null, currentFinalGradingConfig);
        }
        st.finalData.areaContents = {
          ...(st.finalData.areaContents || {}),
          [areaId]: ta.value
        };
        scheduleDraft();
      };
    });

    scope.querySelectorAll('.btn-final-criteria-detail').forEach(btn => {
      btn.onclick = () => {
        const idx = parseInt(btn.getAttribute('data-idx'), 10);
        openFinalCriteriaModal(idx);
      };
    });
  }

  if (isCp) {
    const syncInlineCpBadge = (idx) => {
      const cp = currentStudents[idx]?.checkpointData;
      if (!cp) return;
      const quizInp = scope.querySelector(`.st-cp-correct[data-idx="${idx}"]`);
      const totalEl = scope.querySelector(`.st-cp-total-badge[data-idx="${idx}"]`);
      const rankEl = scope.querySelector(`.st-cp-rank-badge[data-idx="${idx}"]`);
      if (quizInp) quizInp.title = `Số câu Trắc nghiệm đúng (${cp.checkpointScore}đ)`;
      if (totalEl) {
        totalEl.textContent = `${cp.totalScore}`;
        totalEl.title = `Tổng điểm: ${cp.totalScore} (NL: ${cp.competencyScore})`;
      }
      if (rankEl) {
        const nextInfo = getRankBadgeInfo(cp.rank);
        rankEl.textContent = nextInfo.text;
        rankEl.title = nextInfo.tooltip;
        rankEl.classList.remove('rank-s', 'rank-a', 'rank-b', 'rank-c', 'rank-d', 'rank-empty');
        rankEl.classList.add(nextInfo.cls);
      }
    };

    scope.querySelectorAll('.st-cp-practice').forEach(inp => {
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
        scheduleDraft();
      };
    });

    scope.querySelectorAll('.st-cp-correct').forEach(inp => {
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
        scheduleDraft();
      };
    });

    scope.querySelectorAll('.btn-cp-criteria-detail').forEach(btn => {
      btn.onclick = () => {
        const idx = parseInt(btn.getAttribute('data-idx'), 10);
        openCheckpointCriteriaModal(idx);
      };
    });
  }

  scope.querySelectorAll('.st-note-input').forEach(inp => {
    inp.oninput = () => {
      const idx = parseInt(inp.getAttribute('data-idx'), 10);
      currentStudents[idx].note = inp.value;
      if (currentStudents[idx].attendance === 'ABSENT') currentStudents[idx].comment = inp.value;
      scheduleDraft();
      updateStudentsSummaryMeta();
      if (activeNotePopoverIdx === idx) {
        renderQuickNotePopoverContent(idx);
      }
    };
    inp.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      const inputs = Array.from(tbody.querySelectorAll('.st-note-input:not([disabled])'));
      const pos = inputs.indexOf(inp);
      if (pos === -1) return;
      const target = inputs[pos + (e.shiftKey ? -1 : 1)];
      if (target) {
        target.focus();
        target.scrollIntoView?.({ block: 'nearest' });
      }
    });
  });

  // + Tag button -> mở floating popover chọn nhanh nhận xét
  scope.querySelectorAll('.btn-note-tag-trigger').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const idx = parseInt(btn.getAttribute('data-idx'), 10);
      openQuickNotePopover(idx, btn);
    };
  });
}

const ABSENT_COMMENT = 'Học viên vắng mặt trong buổi học nên chưa có đủ cơ sở đánh giá.';

export function applyAbsentDefaults(st, isCp, isFinal, preserveScores = false) {
  if (!st.note) st.note = ABSENT_COMMENT;
  if (!st.comment) st.comment = ABSENT_COMMENT;
  if (preserveScores) return;
  if (isCp) {
    const rateGrades = { _default: 0 };
    currentCheckpointAreas.filter(isCompetencyRateArea).forEach(area => { rateGrades[area.id] = 0; });
    st.checkpointData = recalculateCheckpointData({ rateGrades, practiceScore: 0, competencyScore: 0,
      checkpointQuestions: buildDefaultQuestionsForUi(st.checkpointData?.checkpointQuestions || [], 0) });
  } else if (isFinal) {
    const rateGrades = { _default: 0 };
    (currentFinalBundle?.allFinalRateAreas || []).forEach(area => { rateGrades[area.id] = 0; });
    st.finalData = recalculateFinalData({ demoScore: 0, competencyScore: 0, rateGrades });
  }
}

function updateStudentAttendance(st, attendance, isCp, isFinal, attendanceLabel = null) {
  const previous = st.attendance;
  st.attendance = attendance;
  if (attendanceLabel !== null) {
    st.attendanceLabel = attendanceLabel;
  } else if (attendance !== previous) {
    st.attendanceLabel = attendance === 'ABSENT' ? 'Vắng mặt' : (attendance === 'UNMARKED' ? 'Chưa điểm danh' : 'Có mặt');
  }
  st.canComment = isCp || attendance !== 'ABSENT';
  if (attendance === 'ABSENT' && previous !== 'ABSENT') applyAbsentDefaults(st, isCp, isFinal);
  if (attendance === 'PRESENT' && previous === 'ABSENT') {
    if (st.note === ABSENT_COMMENT) {
      st.note = '';
      if (isCp && st.checkpointData?.totalScore === 0) st.checkpointData = buildAutoMappedCheckpointData(st.rating || 'Khá', currentCheckpointAreas);
      if (isFinal && st.finalData?.totalScore === 0) st.finalData = buildAutoMappedFinalData(st.rating || 'Khá', currentFinalBundle, null, currentFinalGradingConfig);
    }
    if (st.comment === ABSENT_COMMENT) st.comment = '';
  }
}

async function syncAttendance(button) {
  if (!currentClass?.teacherKey || !currentSession?.slotId || !currentStudents.length) {
    toast.warning('Hãy mở buổi học từ LMS trước khi đồng bộ.');
    return;
  }
  const cls = currentClass;
  const session = currentSession;
  button.disabled = true;
  try {
    const result = await apiRequest('/api/automation/attendance/sync', { method: 'POST', body: JSON.stringify({
      classId: cls.classId || cls.id, teacherKey: cls.teacherKey, slotId: session.slotId, sessionNumber: session.sessionNumber
    }) });
    if (currentClass !== cls || currentSession !== session) return;
    if (!result.ok || !Array.isArray(result.attendance)) throw new Error(result.message || 'Không đọc được điểm danh LMS.');
    const byId = new Map(result.attendance.map(row => [String(row.studentId), row.attendance]));
    let matched = 0;
    for (const st of currentStudents) {
      const value = byId.get(String(st.id));
      if (!['PRESENT', 'ABSENT', 'UNMARKED'].includes(value)) continue;
      updateStudentAttendance(st, value, isCurrentSessionCheckpoint(), isCurrentSession14());
      matched++;
    }
    saveCurrentDraft();
    renderStudentsTable();
    toast.success('Đã đồng bộ điểm danh từ LMS cho ' + matched + ' học viên.');
    if (matched !== currentStudents.length || byId.size !== matched) toast.warning('Danh sách lớp đã thay đổi. Hãy mở lại buổi để kiểm tra.');
  } catch (error) {
    toast.error(error.message || 'Đồng bộ điểm danh thất bại.');
  } finally { button.disabled = false; }
}

function bindStudentsEvents() {
  if (isStudentsEventsBound) return;
  isStudentsEventsBound = true;
  const syncButton = document.getElementById("btn-sync-attendance");
  if (syncButton) syncButton.onclick = () => syncAttendance(syncButton);
  window.addEventListener('pagehide', flushDraft);
  document.addEventListener('visibilitychange', flushDraft);
  document.getElementById('tab-students').addEventListener('focusout', flushDraft);

  // Nút Đặt lại dữ liệu gốc từ LMS (xóa bản nháp)
  const btnResetDraft = document.getElementById('btn-reset-draft-from-lms');
  if (btnResetDraft) {
    btnResetDraft.onclick = async () => {
      flushDraft();
      const key = getDraftKey();
      if (key) localStorage.removeItem(key);
      updateDraftBannerUI(false);
      await loadSessionDataFromLms();
      toast.info('Đã khôi phục dữ liệu gốc từ MindX LMS.');
    };
  }

  // Collapsible Bar: Tóm tắt buổi học (Summary)
  const summaryToggleBar = document.getElementById('btn-toggle-summary-bar');
  const summaryCollapse = document.getElementById('students-summary-collapse');
  if (summaryToggleBar && summaryCollapse) {
    summaryToggleBar.addEventListener('click', () => {
      const isOpen = summaryCollapse.style.display === 'block';
      summaryCollapse.style.display = isOpen ? 'none' : 'block';
      summaryToggleBar.setAttribute('aria-expanded', String(!isOpen));
    });
  }

  // Đóng / light-dismiss popover + Tag
  const popoverEl = document.getElementById('quick-note-popover');
  const btnClosePopover = document.getElementById('btn-close-note-popover');
  if (btnClosePopover) {
    btnClosePopover.onclick = () => closeQuickNotePopover();
  }
  if (popoverEl) {
    popoverEl.addEventListener('toggle', (e) => {
      if (e.newState === 'closed') {
        if (activeNotePopoverTrigger) {
          activeNotePopoverTrigger.classList.remove('is-open');
          activeNotePopoverTrigger = null;
        }
        activeNotePopoverIdx = null;
      }
    });
  }
  document.addEventListener('click', (e) => {
    if (activeNotePopoverIdx === null || !popoverEl) return;
    if (typeof popoverEl.showPopover === 'function' && popoverEl.matches(':popover-open')) return;
    if (popoverEl.contains(e.target) || (activeNotePopoverTrigger && activeNotePopoverTrigger.contains(e.target))) return;
    closeQuickNotePopover();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activeNotePopoverIdx !== null) {
      closeQuickNotePopover();
    }
  });
  window.addEventListener('resize', () => {
    if (activeNotePopoverIdx !== null && activeNotePopoverTrigger && popoverEl) {
      positionQuickNotePopover(popoverEl, activeNotePopoverTrigger);
    }
  });
  const contentBodyEl = document.querySelector('.content-body');
  if (contentBodyEl) {
    contentBodyEl.addEventListener('scroll', () => {
      if (activeNotePopoverIdx !== null && activeNotePopoverTrigger && popoverEl) {
        positionQuickNotePopover(popoverEl, activeNotePopoverTrigger);
      }
    }, { passive: true });
  }

  // Tự động lưu nháp khi chỉnh sửa ô Summary + cập nhật preview bar
  const summaryEditorEl = document.getElementById('students-summary-editor');
  if (summaryEditorEl) {
    summaryEditorEl.addEventListener('input', () => {
      currentSummary = summaryEditorEl.value;
      updateSummaryPreview(summaryEditorEl.value);
      scheduleDraft();
    });
  }

  // Nút Chọn lại lớp học
  const btnReselect = document.getElementById('btn-reselect-class');
  if (btnReselect) {
    btnReselect.onclick = () => switchTab('tab-classes');
  }

  // Quick rating pills (Đặt nhanh: Giỏi | Khá | Trung bình khá | Trung bình | Yếu)
  document.querySelectorAll('.btn-quick-rate').forEach(btn => {
    btn.onclick = () => {
      const rate = btn.getAttribute('data-rate');
      const isCp = isCurrentSessionCheckpoint();
      const isS14 = isCurrentSession14();
      const usedScores = new Set();
      currentStudents.forEach(st => {
        if (st.attendance !== 'ABSENT') {
          st.rating = rate;
          if (isCp) {
            st.checkpointData = buildAutoMappedCheckpointData(rate, currentCheckpointAreas, st.checkpointData, usedScores);
            usedScores.add(st.checkpointData.competencyScore);
          } else if (isS14) {
            const prevContents = st.finalData?.areaContents || {};
            st.finalData = buildAutoMappedFinalData(rate, currentFinalBundle, { areaContents: prevContents }, currentFinalGradingConfig);
          }
        }
      });
      saveCurrentDraft();
      renderStudentsTable();
    };
  });

  // Nút "Duyệt & Lưu": Chuyển sang tab Duyệt & Lưu và stream 1 lượt gọi Gemini AI
  const btnProceedReview = document.getElementById('btn-proceed-to-review');
  if (btnProceedReview) {
    btnProceedReview.onclick = async () => {
      const summaryText = summaryEditorEl ? summaryEditorEl.value : currentSummary;
      const isCpNow = isCurrentSessionCheckpoint();
      const presentStudents = currentStudents.filter(st => isStudentCommentable(st, isCpNow));
      if (presentStudents.length === 0) {
        setReviewData(currentClass, currentSession, summaryText, currentStudents);
        switchTab('tab-review');
        return;
      }

      const geminiConfig = getGeminiConfig();
      const canRunOfflineRobCp = isCpNow && classifyCourseGroup(getCurrentClassCode()) === 'ROB';
      if (!geminiConfig.key && !canRunOfflineRobCp && presentStudents.some(st => st.attendance !== 'ABSENT')) {
        toast.error('Chưa cấu hình API Key AI. Vui lòng vào tab Cấu hình để nhập API Key trước khi tạo nhận xét.', 6000);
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
  const templatesEl = document.getElementById('students-quick-templates');
  const fmtRow = document.getElementById('students-quick-format-row');
  const btnPara = document.getElementById('btn-students-fmt-paragraph');
  const btnBullets = document.getElementById('btn-students-fmt-bullets');
  const btnLenShort = document.getElementById('btn-students-len-short');
  const btnLenBalanced = document.getElementById('btn-students-len-balanced');
  const btnLenDetailed = document.getElementById('btn-students-len-detailed');

  if (summaryEl) {
    summaryEl.textContent = formatStyleSummaryLabel(currentStyleConfig);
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
    fmtRow.style.display = 'flex';
  }
  if (btnPara) {
    btnPara.classList.toggle('active', currentStyleConfig.outputFormat !== 'bullets');
  }
  if (btnBullets) {
    btnBullets.classList.toggle('active', currentStyleConfig.outputFormat === 'bullets');
  }

  const len = currentStyleConfig.itemLength || 'balanced';
  if (btnLenShort) btnLenShort.classList.toggle('active', len === 'short');
  if (btnLenBalanced) btnLenBalanced.classList.toggle('active', len !== 'short' && len !== 'detailed');
  if (btnLenDetailed) btnLenDetailed.classList.toggle('active', len === 'detailed');
}

function bindStudentsQuickStyleEvents() {
  if (isQuickStyleBound) return;
  isQuickStyleBound = true;

  const btnToggle = document.getElementById('btn-students-quick-style');
  const popover = document.getElementById('students-style-popover');
  const btnPara = document.getElementById('btn-students-fmt-paragraph');
  const btnBullets = document.getElementById('btn-students-fmt-bullets');
  const btnLenShort = document.getElementById('btn-students-len-short');
  const btnLenBalanced = document.getElementById('btn-students-len-balanced');
  const btnLenDetailed = document.getElementById('btn-students-len-detailed');

  const closeStylePopover = (returnFocus = false) => {
    if (!popover || popover.style.display !== 'flex') return;
    popover.style.display = 'none';
    if (btnToggle) {
      btnToggle.setAttribute('aria-expanded', 'false');
      if (returnFocus) btnToggle.focus?.();
    }
  };

  if (btnToggle && popover) {
    btnToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = popover.style.display === 'flex';
      popover.style.display = isOpen ? 'none' : 'flex';
      btnToggle.setAttribute('aria-expanded', String(!isOpen));
    });
    document.addEventListener('click', (e) => {
      if (popover.style.display !== 'flex') return;
      if (popover.contains(e.target) || btnToggle.contains(e.target)) return;
      closeStylePopover(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && popover.style.display === 'flex') {
        e.preventDefault();
        closeStylePopover(true);
      }
    });
  }

  if (btnPara) {
    btnPara.addEventListener('click', async () => {
      currentStyleConfig = await saveCommentStyleConfig({
        ...currentStyleConfig,
        mode: 'custom',
        outputFormat: 'paragraph'
      });
      renderStudentsQuickStyleUI();
    });
  }

  if (btnBullets) {
    btnBullets.addEventListener('click', async () => {
      currentStyleConfig = await saveCommentStyleConfig({
        ...currentStyleConfig,
        mode: 'custom',
        outputFormat: 'bullets'
      });
      renderStudentsQuickStyleUI();
    });
  }

  [
    [btnLenShort, 'short'],
    [btnLenBalanced, 'balanced'],
    [btnLenDetailed, 'detailed']
  ].forEach(([btn, lenVal]) => {
    if (!btn) return;
    btn.addEventListener('click', async () => {
      currentStyleConfig = await saveCommentStyleConfig({
        ...currentStyleConfig,
        mode: 'custom',
        itemLength: lenVal
      });
      renderStudentsQuickStyleUI();
    });
  });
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
  const previousFocus = document.activeElement;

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
              ${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}" ${val === n ? 'selected' : ''}>Mức ${n}/5</option>`).join('')}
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
          ${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}" ${(Number(cp.rateGrades?._default ?? 4) === n) ? 'selected' : ''}>Mức ${n}/5</option>`).join('')}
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
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px;">
        <div style="font-size: 13px; font-weight: 700; color: #334155;">Tiêu chí năng lực (RATE 1–5)</div>
        <button type="button" class="btn btn-secondary btn-xs" id="btn-cp-modal-reroll">Random lại (${escapeHtml(student.rating || 'Khá')})</button>
      </div>
      <div style="display: flex; flex-direction: column; gap: 6px;">${rateSectionHtml}</div>
    </div>
    <div>
      <div style="font-size: 13px; font-weight: 700; color: #334155; margin-bottom: 8px;">Chi tiết 10 câu Trắc nghiệm (0.5đ / câu)</div>
      <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px;">${questionsHtml}</div>
    </div>
  `;

  const collectModalCheckpointState = () => {
    const nextRateGrades = { ...(cp.rateGrades || {}) };
    bodyEl.querySelectorAll('.cp-modal-rate-select').forEach(sel => {
      const areaId = sel.getAttribute('data-area-id');
      if (areaId) nextRateGrades[areaId] = Number(sel.value);
    });
    const nextQuestions = (cp.checkpointQuestions || []).map(q => ({ ...q }));
    bodyEl.querySelectorAll('.cp-modal-q-check').forEach(chk => {
      const qIdx = parseInt(chk.getAttribute('data-q-idx'), 10);
      if (nextQuestions[qIdx]) {
        nextQuestions[qIdx].result = chk.checked;
        nextQuestions[qIdx].score = Number(nextQuestions[qIdx].score) > 0 ? Number(nextQuestions[qIdx].score) : 0.5;
      }
    });
    return recalculateCheckpointData({
      ...cp,
      rateGrades: nextRateGrades,
      checkpointQuestions: nextQuestions
    }, currentCheckpointAreas, student.rating || 'Khá');
  };

  const updateModalSubtitlePreview = () => {
    if (!subEl) return;
    const previewCp = collectModalCheckpointState();
    subEl.textContent = `Thực hành: ${previewCp.practiceScore}/5 | Trắc nghiệm: ${previewCp.checkpointScore}/5 | Năng lực: ${previewCp.competencyScore}/5 | Tổng: ${previewCp.totalScore} (Rank ${previewCp.rank})`;
  };

  bodyEl.querySelectorAll('.cp-modal-rate-select').forEach(sel => {
    sel.onchange = updateModalSubtitlePreview;
  });
  bodyEl.querySelectorAll('.cp-modal-q-check').forEach(chk => {
    chk.onchange = updateModalSubtitlePreview;
  });

  const btnReroll = document.getElementById('btn-cp-modal-reroll');
  if (btnReroll) {
    btnReroll.onclick = () => {
      const currentPreview = collectModalCheckpointState();
      const nextCp = buildAutoMappedCheckpointData(
        student.rating || 'Khá',
        currentCheckpointAreas,
        currentPreview,
        new Set([currentPreview.competencyScore])
      );
      bodyEl.querySelectorAll('.cp-modal-rate-select').forEach(sel => {
        const areaId = sel.getAttribute('data-area-id');
        if (areaId && nextCp.rateGrades && nextCp.rateGrades[areaId] !== undefined) {
          sel.value = String(nextCp.rateGrades[areaId]);
        }
      });
      updateModalSubtitlePreview();
    };
  }

  const onKeydown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };
  const close = () => {
    document.removeEventListener('keydown', onKeydown);
    modal.style.display = 'none';
    if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
      previousFocus.focus();
    }
  };
  document.addEventListener('keydown', onKeydown);
  if (btnClose) btnClose.onclick = close;
  if (btnCancel) btnCancel.onclick = close;
  modal.onclick = (e) => { if (e.target === modal) close(); };

  if (btnSave) {
    btnSave.onclick = () => {
      student.checkpointData = collectModalCheckpointState();
      saveCurrentDraft();
      renderStudentsTable(studentIdx);
      close();
      toast.success(`Đã cập nhật tiêu chí Checkpoint cho ${student.name}.`);
    };
  }

  modal.style.display = 'flex';
  const firstControl = bodyEl.querySelector('select, input, button') || btnClose;
  firstControl?.focus?.();
}

function openFinalCriteriaModal(studentIdx) {
  const modal = document.getElementById('checkpoint-criteria-modal');
  const titleEl = document.getElementById('cp-modal-title');
  const subEl = document.getElementById('cp-modal-subtitle');
  const bodyEl = document.getElementById('cp-modal-body');
  const btnSave = document.getElementById('btn-cp-modal-save');
  const btnCancel = document.getElementById('btn-cp-modal-cancel');
  const btnClose = document.getElementById('btn-cp-modal-close');
  const student = currentStudents[studentIdx];
  if (!modal || !bodyEl || !student) return;
  const previousFocus = document.activeElement;

  const fd = recalculateFinalData(
    student.finalData || buildAutoMappedFinalData(student.rating || 'Khá', currentFinalBundle, null, currentFinalGradingConfig),
    currentFinalBundle,
    currentFinalGradingConfig
  );
  const groups = currentFinalBundle?.finalEvaluationGroups || [];
  const demoQs = fd.demoQuestions || [];

  if (titleEl) titleEl.textContent = `Chi tiết điểm Buổi 14 (Final) — ${student.name}`;
  if (subEl) {
    subEl.textContent = `Demo: ${fd.demoScore}/5 | Năng lực (ĐNL): ${fd.competencyScore}/5 | Tổng: ${fd.totalScore} (Rank ${fd.rank})`;
  }

  let demoSectionHtml = '';
  if (demoQs.length > 0) {
    demoSectionHtml = demoQs.map((q, qIdx) => `
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 10px; background: #FFFBEB; border: 1px solid #FDE68A; border-radius: 6px;">
        <span style="font-size: 13px; font-weight: 600; color: #0F172A;">${escapeHtml(q.title)} <span style="color: #64748B; font-weight: 400;">(tối đa ${q.maxScore}đ)</span></span>
        <input type="number" class="form-control final-modal-demo-input" data-q-idx="${qIdx}" min="0" max="${q.maxScore}" step="0.25" value="${q.score}" style="width: 88px; font-size: 12.5px; padding: 4px 8px;">
      </div>
    `).join('');
  } else {
    demoSectionHtml = `<div style="font-size: 12.5px; color: #64748B;">Chưa có danh sách tiêu chí Demo từ LMS (hiện đang dùng tổng điểm Demo: ${fd.demoScore}).</div>`;
  }

  let rateSectionHtml = '';
  if (groups.length > 0) {
    rateSectionHtml = groups.map(grp => {
      const header = `<div style="font-size: 11.5px; font-weight: 700; color: #475569; text-transform: uppercase; letter-spacing: 0.4px; margin-top: 6px; padding-left: 2px;">${escapeHtml(grp.title)}</div>`;
      const rows = (grp.areas || []).map(area => {
        const val = Number(fd.rateGrades?.[area.id] ?? 4);
        const isContentArea = String(area.type || '').toUpperCase() === 'CONTENT';
        if (isContentArea) {
          const contentVal = (fd.areaContents && typeof fd.areaContents[area.id] === 'string') ? fd.areaContents[area.id] : '';
          return `
            <div style="display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; background: #FFFDF7; border: 1px solid #FDE68A; border-radius: 6px;">
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px;">
                <span style="font-size: 13px; font-weight: 600; color: #0F172A;">${escapeHtml(area.name || area.fieldName || 'Xếp hạng giải của học viên')}</span>
                <select class="form-control final-modal-rate-select" data-area-id="${escapeHtml(area.id)}" style="width: 110px; font-size: 12.5px; padding: 4px 8px;">
                  ${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}" ${val === n ? 'selected' : ''}>Hạng ${n}</option>`).join('')}
                </select>
              </div>
              <textarea class="form-control final-modal-content-input" data-area-id="${escapeHtml(area.id)}" rows="3" placeholder="Nhận xét buổi thuyết trình (thuyết trình, phần lập trình Robot, trả lời câu hỏi BGK)..." style="font-size: 12.5px; line-height: 1.45; background: #FFFFFF;">${escapeHtml(contentVal)}</textarea>
            </div>
          `;
        }
        return `
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 10px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 6px;">
            <span style="font-size: 13px; font-weight: 600; color: #0F172A;">${escapeHtml(area.name || area.fieldName || 'Tiêu chí năng lực')}</span>
            <select class="form-control final-modal-rate-select" data-area-id="${escapeHtml(area.id)}" style="width: 110px; font-size: 12.5px; padding: 4px 8px;">
              ${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}" ${val === n ? 'selected' : ''}>Mức ${n}/5</option>`).join('')}
            </select>
          </div>
        `;
      }).join('');
      return header + rows;
    }).join('');
  } else {
    rateSectionHtml = `<div style="font-size: 12.5px; color: #64748B;">Chưa có danh sách tiêu chí ĐNL từ LMS.</div>`;
  }

  bodyEl.innerHTML = `
    <div>
      <div style="font-size: 13px; font-weight: 700; color: #92400E; margin-bottom: 8px;">Chi tiết Điểm Demo (${escapeHtml(currentFinalBundle?.demoConfig?.areaName || 'Demo')})</div>
      <div style="display: flex; flex-direction: column; gap: 6px;">${demoSectionHtml}</div>
    </div>
    <div>
      <div style="font-size: 13px; font-weight: 700; color: #334155; margin-bottom: 8px;">Đánh giá năng lực (ĐNL 1–5)</div>
      <div style="display: flex; flex-direction: column; gap: 6px;">${rateSectionHtml}</div>
    </div>
  `;

  const collectModalFinalState = () => {
    const nextRateGrades = { ...(fd.rateGrades || {}) };
    bodyEl.querySelectorAll('.final-modal-rate-select').forEach(sel => {
      const areaId = sel.getAttribute('data-area-id');
      if (areaId) nextRateGrades[areaId] = Number(sel.value);
    });
    const nextAreaContents = { ...(fd.areaContents || {}) };
    bodyEl.querySelectorAll('.final-modal-content-input').forEach(ta => {
      const areaId = ta.getAttribute('data-area-id');
      if (areaId) nextAreaContents[areaId] = ta.value;
    });
    const nextDemoQs = demoQs.map(q => ({ ...q }));
    bodyEl.querySelectorAll('.final-modal-demo-input').forEach(inp => {
      const qIdx = parseInt(inp.getAttribute('data-q-idx'), 10);
      if (nextDemoQs[qIdx]) {
        const val = parseFloat(inp.value);
        const maxS = Number(nextDemoQs[qIdx].maxScore) || 1;
        nextDemoQs[qIdx].score = Number.isFinite(val) ? Math.max(0, Math.min(maxS, round2UI(val))) : 0;
      }
    });
    return recalculateFinalData(
      { ...fd, demoQuestions: nextDemoQs, rateGrades: nextRateGrades, areaContents: nextAreaContents },
      currentFinalBundle,
      currentFinalGradingConfig
    );
  };

  const updateSubPreview = () => {
    if (!subEl) return;
    const p = collectModalFinalState();
    subEl.textContent = `Demo: ${p.demoScore}/5 | Năng lực (ĐNL): ${p.competencyScore}/5 | Tổng: ${p.totalScore} (Rank ${p.rank})`;
  };

  bodyEl.querySelectorAll('.final-modal-demo-input').forEach(inp => { inp.oninput = updateSubPreview; });
  bodyEl.querySelectorAll('.final-modal-rate-select').forEach(sel => { sel.onchange = updateSubPreview; });

  const onKeydown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };
  const close = () => {
    document.removeEventListener('keydown', onKeydown);
    modal.style.display = 'none';
    if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
      previousFocus.focus();
    }
  };
  document.addEventListener('keydown', onKeydown);
  if (btnClose) btnClose.onclick = close;
  if (btnCancel) btnCancel.onclick = close;
  modal.onclick = (e) => { if (e.target === modal) close(); };

  if (btnSave) {
    btnSave.onclick = () => {
      student.finalData = collectModalFinalState();
      saveCurrentDraft();
      renderStudentsTable(studentIdx);
      close();
      toast.success(`Đã cập nhật điểm Final cho ${student.name}.`);
    };
  }

  modal.style.display = 'flex';
  const firstControl = bodyEl.querySelector('input, select, textarea, button') || btnClose;
  firstControl?.focus?.();
}
