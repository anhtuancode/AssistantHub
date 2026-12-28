import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ROB_CHECKPOINT_RUBRIC,
  RUBRIC_CRITERIA_ORDER,
  RUBRIC_SCORE_LEVELS,
  inferRubricScoresFromStudent,
  buildRubricAnchorHint,
  generateOfflineRobCheckpointComment,
  buildStageCurriculumContext,
  buildCompactHistoryHint
} from '../../js/config/checkpointRubrics.js';
import { geminiClient } from '../../js/services/geminiClient.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

test('ROB_CHECKPOINT_RUBRIC có đủ 4 tiêu chí x 5 mức điểm (10,8,6,4,2) x 3 mẫu câu', () => {
  assert.equal(RUBRIC_CRITERIA_ORDER.length, 4);
  for (const criterion of RUBRIC_CRITERIA_ORDER) {
    assert.ok(ROB_CHECKPOINT_RUBRIC[criterion], `Missing criterion ${criterion}`);
    for (const lv of RUBRIC_SCORE_LEVELS) {
      const list = ROB_CHECKPOINT_RUBRIC[criterion][lv];
      assert.ok(Array.isArray(list) && list.length === 3, `${criterion} level ${lv} must have 3 templates`);
      for (const s of list) {
        assert.ok(typeof s === 'string' && s.trim().length > 10);
      }
    }
  }
});

test('inferRubricScoresFromStudent tinh chỉnh điểm từ xếp loại, điểm Checkpoint, ghi chú GV và override', () => {
  const s1 = inferRubricScoresFromStudent({ rating: 'Giỏi', note: 'hơi mất tập trung lúc đầu' });
  assert.equal(s1['Thái độ học tập'], 6);
  assert.equal(s1['Hợp tác nhóm'], 10);

  const s2 = inferRubricScoresFromStudent({
    rating: 'Khá',
    checkpointScores: { practiceScore: 5, checkpointScore: 3, competencyScore: 4 },
    rubricScores: { 'Hợp tác nhóm': 10 }
  });
  assert.equal(s2['Bài tập trên lớp'], 10);
  assert.equal(s2['Chất lượng bài làm'], 6);
  assert.equal(s2['Thái độ học tập'], 8);
  assert.equal(s2['Hợp tác nhóm'], 10);

  const s3 = inferRubricScoresFromStudent({
    rating: 'Khá',
    checkpointData: { practiceScore: 2, checkpointScore: 5, competencyScore: 3 }
  });
  assert.equal(s3['Bài tập trên lớp'], 4);
  assert.equal(s3['Chất lượng bài làm'], 10);
  assert.equal(s3['Thái độ học tập'], 6);
  assert.equal(s3['Hợp tác nhóm'], 8);
});

test('buildRubricAnchorHint và generateOfflineRobCheckpointComment tạo biến thể khác nhau giữa các học viên', () => {
  const scores = inferRubricScoresFromStudent({ rating: 'Khá' });
  const h0 = buildRubricAnchorHint(scores, 0);
  const h1 = buildRubricAnchorHint(scores, 1);
  assert.notEqual(h0, h1, 'Adjacent students with same score should get distinct rubric anchors');

  const offline = generateOfflineRobCheckpointComment({ rating: 'Giỏi', note: 'lắp bánh răng chắc chắn' }, 0);
  assert.ok(offline.startsWith('Con '));
  assert.ok(offline.includes('lắp bánh răng chắc chắn'));
});

test('buildStageCurriculumContext gom đúng kiến thức chặng B1–B3 cho Checkpoint ARMB Buổi 4 và B5–B7 cho Buổi 8', () => {
  const armb = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/curriculum/ARMB.json'), 'utf8'));
  const courseData = { ...armb, sessions: Object.values(armb.sessions) };

  const stage4 = buildStageCurriculumContext(courseData, 4, { isCheckpoint: true });
  assert.ok(stage4.includes('B1–B3'));
  assert.ok(stage4.includes('Thám hiểm đáy đại dương'));
  assert.ok(stage4.includes('Hang động kỳ bí'));

  const stage8 = buildStageCurriculumContext(courseData, 8, { isCheckpoint: true });
  assert.ok(stage8.includes('B5–B7'));
  assert.ok(stage8.includes('Bão cát sa mạc'));
  assert.ok(stage8.includes('Bí ẩn Ai Cập'));
});

test('buildCompactHistoryHint nén tiến độ và buổi vắng gọn dưới 360 ký tự', () => {
  const hint = buildCompactHistoryHint({
    progressSummary: {
      criteria: {
        strengths: 'Lắp ráp nhanh và sáng tạo',
        improvements: 'Cần kiểm tra kỹ điều kiện If-Else',
        progress: 'Tiến bộ rõ về hợp tác nhóm từ Buổi 2'
      }
    },
    historyRows: [
      { sessionNumber: 1, absent: false, comment: 'Học tốt' },
      { sessionNumber: 3, absent: true, comment: '' }
    ]
  });
  assert.ok(hint.includes('Tiến bộ rõ về hợp tác nhóm'));
  assert.ok(hint.includes('Vắng trước đó: B3'));
  assert.ok(hint.length <= 360);
});

test('geminiClient nhúng stageContext, historyHint và rubricHint vào prompt cá nhân hóa 3 tầng', async () => {
  const prevFetch = globalThis.fetch;
  let capturedPrompt = '';
  globalThis.fetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    capturedPrompt = body.contents?.[0]?.parts?.[0]?.text || '';
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Nhận xét cá nhân hóa 3 tầng hoàn chỉnh.' }] } }]
      })
    };
  };

  try {
    const result = await geminiClient.generateStudentComment(
      {
        rating: 'Khá',
        note: 'tích cực hỗ trợ bạn',
        studentIndex: 1,
        historyHint: 'Tiến bộ: Chủ động hơn từ B2 | Vắng trước đó: B3',
        rubricHint: 'Thái độ học tập: Tham gia tích cực | Hợp tác nhóm: Đóng góp ý kiến tích cực'
      },
      {
        classCode: 'PVT-ROB-ARMB02',
        title: 'Công xưởng sáng tạo',
        sessionNumber: 4,
        summary: 'Thi đấu Robot địa hình',
        hardwareAndCommands: '02 động cơ, LED-Bumper, cảm biến mắt',
        stageContext: 'Chặng B1–B3 (B1: Thám hiểm đáy đại dương; B3: Hang động kỳ bí)'
      },
      'AIza-test-key',
      'gemini-2.5-flash-lite',
      'standard',
      'gemini'
    );

    assert.equal(result, 'Nhận xét cá nhân hóa 3 tầng hoàn chỉnh.');
    assert.ok(capturedPrompt.includes('Kiến thức chặng vừa học: Chặng B1–B3'));
    assert.ok(capturedPrompt.includes('Hồ sơ & tiến bộ các buổi trước'));
    assert.ok(capturedPrompt.includes('Dàn ý Rubric Checkpoint'));
  } finally {
    globalThis.fetch = prevFetch;
  }
});
