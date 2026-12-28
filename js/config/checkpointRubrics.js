/**
 * Dàn ý nhận xét Checkpoint Robotics (4 tiêu chí x 5 mức điểm 10/8/6/4/2)
 * & bộ dựng ngữ cảnh 3 tầng (Rubric + Lịch sử cũ + Kiến thức chặng giáo trình).
 */

export const RUBRIC_CRITERIA_ORDER = [
  'Thái độ học tập',
  'Hợp tác nhóm',
  'Bài tập trên lớp',
  'Chất lượng bài làm'
];

export const RUBRIC_SCORE_LEVELS = [10, 8, 6, 4, 2];

export const ROB_CHECKPOINT_RUBRIC = {
  'Thái độ học tập': {
    10: [
      'Luôn thể hiện sự tập trung cao độ và tích cực trong suốt quá trình học tập.',
      'Chủ động giơ tay phát biểu ý kiến, thể hiện sự ham học hỏi và tự giác cao.',
      'Luôn hoàn thành tốt các nhiệm vụ được giao và có ý thức tự học rất tốt.'
    ],
    8: [
      'Thường xuyên tập trung trong các giờ học, đôi khi cần được thầy cô khích lệ thêm.',
      'Có tinh thần tự giác học tập, tuy nhiên đôi lúc cần được nhắc nhở để phát huy tốt hơn.',
      'Tham gia vào các hoạt động học tập một cách tích cực.'
    ],
    6: [
      'Đôi khi còn xao nhãng, mất tập trung trong giờ học, cần được thầy cô quan tâm, nhắc nhở.',
      'Chưa thực sự chủ động trong việc giơ tay phát biểu xây dựng bài.',
      'Cần cố gắng hơn để tập trung trong giờ học và tự giác hơn trong việc học.'
    ],
    4: [
      'Có biểu hiện thụ động trong quá trình học tập, thường xuyên cần được thầy cô nhắc nhở.',
      'Ít khi tham gia đóng góp ý kiến vào bài học, cần mạnh dạn và chủ động hơn.',
      'Cần được quan tâm, động viên nhiều hơn để tạo hứng thú học tập.'
    ],
    2: [
      'Không tập trung trong giờ học, thường xuyên bị nhắc nhở nhiều lần.',
      'Chưa có tinh thần chủ động trong học tập, cần sự hỗ trợ và kèm cặp sát sao.',
      'Cần có biện pháp để cải thiện sự tập trung và nâng cao ý thức tự giác học tập.'
    ]
  },
  'Hợp tác nhóm': {
    10: [
      'Luôn thể hiện tinh thần hợp tác tuyệt vời, sẵn sàng hỗ trợ các bạn trong nhóm.',
      'Đóng góp ý kiến tích cực, giúp xây dựng không khí học tập sôi nổi trong nhóm.',
      'Là một thành viên gương mẫu, có trách nhiệm trong các hoạt động nhóm.'
    ],
    8: [
      'Hợp tác tốt với các bạn trong nhóm, tuy nhiên đôi khi còn rụt rè, cần mạnh dạn hơn.',
      'Đôi khi cần được nhắc nhở để chủ động giúp đỡ các bạn.',
      'Tham gia tích cực vào các hoạt động chung của nhóm.'
    ],
    6: [
      'Thỉnh thoảng có tham gia hợp tác với nhóm, nhưng chưa thực sự đều đặn.',
      'Đôi lúc còn làm việc riêng, chưa tập trung vào nhiệm vụ chung của nhóm.',
      'Cần cố gắng hơn để hòa đồng và đóng góp tích cực hơn vào hoạt động nhóm.'
    ],
    4: [
      'Chưa tích cực hợp tác với các bạn, cần được nhắc nhở và khuyến khích nhiều hơn.',
      'Chưa chủ động giúp đỡ các bạn trong nhóm, cần thay đổi thái độ.',
      'Cần được tạo cơ hội để tham gia nhiều hơn vào các hoạt động tập thể.'
    ],
    2: [
      'Không hợp tác với các bạn, gây ảnh hưởng đến kết quả chung của nhóm.',
      'Thường xuyên từ chối tham gia làm việc cùng nhóm.',
      'Cần có biện pháp để cải thiện tinh thần hợp tác và ý thức trách nhiệm với tập thể.'
    ]
  },
  'Bài tập trên lớp': {
    10: [
      'Luôn hoàn thành đầy đủ và tốt các bài tập được giao ngay tại lớp.',
      'Tập trung cao độ, làm bài một cách cẩn thận và chính xác.',
      'Thể hiện sự chủ động và tích cực trong quá trình hoàn thành bài tập.'
    ],
    8: [
      'Hoàn thành phần lớn bài tập trên lớp, đôi khi cần thêm thời gian.',
      'Có cố gắng hoàn thành bài, nhưng đôi lúc cần được thầy cô hướng dẫn thêm.',
      'Cần tập trung hơn để hoàn thành bài tập một cách nhanh chóng và hiệu quả.'
    ],
    6: [
      'Hoàn thành được một số bài tập trên lớp, nhưng chưa đầy đủ.',
      'Thỉnh thoảng cần được nhắc nhở để tập trung làm bài.',
      'Cần cải thiện tốc độ làm bài và sự tập trung để hoàn thành bài tập tốt hơn.'
    ],
    4: [
      'Thường xuyên không hoàn thành hết bài tập trên lớp.',
      'Cần được nhắc nhở và đôn đốc nhiều để làm bài.',
      'Cần sự hỗ trợ của thầy cô và bạn bè để theo kịp tiến độ.'
    ],
    2: [
      'Không hoàn thành bài tập trên lớp.',
      'Thường xuyên không tập trung làm bài trong giờ học.',
      'Cần có biện pháp để cải thiện tình trạng này, tránh ảnh hưởng đến kết quả học tập.'
    ]
  },
  'Chất lượng bài làm': {
    10: [
      'Bài làm luôn sạch đẹp, trình bày khoa học, rõ ràng.',
      'Nội dung chính xác, thể hiện sự hiểu biết sâu rộng về kiến thức.',
      'Luôn đạt kết quả cao trong các bài kiểm tra và bài tập.'
    ],
    8: [
      'Bài làm nhìn chung là tốt, tuy nhiên vẫn còn một vài lỗi nhỏ cần khắc phục.',
      'Nội dung bài làm cơ bản là đúng, thể hiện được sự đầu tư và tìm hiểu.',
      'Có thể đạt kết quả tốt hơn nếu cẩn thận và chỉn chu hơn nữa.'
    ],
    6: [
      'Bài làm đạt yêu cầu của giáo viên, nhưng vẫn còn nhiều lỗi cần sửa chữa.',
      'Cần cải thiện cả về cách trình bày lẫn nội dung kiến thức.',
      'Cần cố gắng hơn để nâng cao chất lượng bài làm.'
    ],
    4: [
      'Bài làm chưa đạt yêu cầu, còn mắc nhiều lỗi sai.',
      'Nội dung còn sơ sài, thiếu sót nhiều kiến thức quan trọng.',
      'Cần được kèm cặp và hướng dẫn thêm để cải thiện.'
    ],
    2: [
      'Bài làm không đạt yêu cầu.',
      'Nội dung không đầy đủ, cần phải cải thiện đáng kể trong thời gian tới.',
      'Cần có sự thay đổi lớn về phương pháp học tập để tiến bộ.'
    ]
  }
};

function clampRubricLevel(score) {
  const num = Number(score);
  if (!Number.isFinite(num)) return 8;
  if (num >= 9) return 10;
  if (num >= 7) return 8;
  if (num >= 5) return 6;
  if (num >= 3) return 4;
  return 2;
}

function score5ToRubric10(scoreOn5) {
  const num = Number(scoreOn5);
  if (!Number.isFinite(num) || num <= 0) return null;
  return clampRubricLevel(num * 2);
}

/**
 * Suy luận mức điểm Rubric (10/8/6/4/2) cho 4 tiêu chí từ xếp loại, điểm Checkpoint và ghi chú GV.
 */
export function inferRubricScoresFromStudent(student = {}) {
  const ratingMap = {
    'Giỏi': { 'Thái độ học tập': 10, 'Hợp tác nhóm': 10, 'Bài tập trên lớp': 10, 'Chất lượng bài làm': 10 },
    'Khá': { 'Thái độ học tập': 8, 'Hợp tác nhóm': 8, 'Bài tập trên lớp': 8, 'Chất lượng bài làm': 8 },
    'Trung bình khá': { 'Thái độ học tập': 6, 'Hợp tác nhóm': 8, 'Bài tập trên lớp': 6, 'Chất lượng bài làm': 6 },
    'Trung bình': { 'Thái độ học tập': 6, 'Hợp tác nhóm': 6, 'Bài tập trên lớp': 6, 'Chất lượng bài làm': 6 },
    'Yếu': { 'Thái độ học tập': 4, 'Hợp tác nhóm': 4, 'Bài tập trên lớp': 4, 'Chất lượng bài làm': 4 }
  };

  const base = { ...(ratingMap[student.rating] || ratingMap['Khá']) };

  // Tinh chỉnh theo điểm Checkpoint thực tế (thang 5) nếu có
  const cp = student.checkpointData || student.checkpointScores || student.checkpoint || null;
  if (cp && typeof cp === 'object') {
    const practiceLv = score5ToRubric10(cp.practiceScore ?? cp.totalScore);
    const qualityLv = score5ToRubric10(cp.checkpointScore ?? cp.totalScore);
    const attitudeLv = score5ToRubric10(cp.competencyScore);
    if (practiceLv !== null) base['Bài tập trên lớp'] = practiceLv;
    if (qualityLv !== null) base['Chất lượng bài làm'] = qualityLv;
    if (attitudeLv !== null) base['Thái độ học tập'] = attitudeLv;
  }

  // Tinh chỉnh nhẹ theo từ khóa ghi chú riêng của GV
  const noteLower = String(student.note || '').toLowerCase();
  if (noteLower) {
    if (/mất tập trung|xao nhãng|nói chuyện|làm việc riêng/.test(noteLower)) {
      base['Thái độ học tập'] = Math.min(base['Thái độ học tập'], 6);
    }
    if (/rụt rè|ít trao đổi|chưa hợp tác/.test(noteLower)) {
      base['Hợp tác nhóm'] = Math.min(base['Hợp tác nhóm'], 6);
    }
    if (/chưa hoàn thành|thiếu bài|làm chậm/.test(noteLower)) {
      base['Bài tập trên lớp'] = Math.min(base['Bài tập trên lớp'], 6);
    }
    if (/tập trung cao|rất chủ động|xuất sắc|hăng hái/.test(noteLower)) {
      base['Thái độ học tập'] = Math.max(base['Thái độ học tập'], 10);
    }
    if (/hỗ trợ bạn|hợp tác tốt|phối hợp nhịp nhàng/.test(noteLower)) {
      base['Hợp tác nhóm'] = Math.max(base['Hợp tác nhóm'], 10);
    }
  }

  // Ghi đè tường minh nếu giáo viên chọn trực tiếp từng tiêu chí
  const overrides = student.rubricScores;
  if (overrides && typeof overrides === 'object') {
    for (const key of RUBRIC_CRITERIA_ORDER) {
      if (overrides[key] !== undefined && overrides[key] !== null) {
        base[key] = clampRubricLevel(overrides[key]);
      }
    }
  }

  return base;
}

/**
 * Tạo gợi ý neo Rubric gọn (1 dòng) cho prompt AI, xoay vòng 3 biến thể theo studentIndex để tránh lặp văn mẫu.
 */
export function buildRubricAnchorHint(rubricScores = {}, studentIndex = 0) {
  const idx = Math.max(0, Number(studentIndex) || 0);
  const parts = [];
  for (let i = 0; i < RUBRIC_CRITERIA_ORDER.length; i++) {
    const criterion = RUBRIC_CRITERIA_ORDER[i];
    const level = clampRubricLevel(rubricScores[criterion] ?? 8);
    const pool = ROB_CHECKPOINT_RUBRIC[criterion]?.[level] || [];
    if (!pool.length) continue;
    const sample = pool[(idx + i) % pool.length];
    parts.push(`${criterion}: ${sample}`);
  }
  return parts.join(' | ');
}

/**
 * Tạo nhanh nhận xét Checkpoint ROB hoàn chỉnh không cần gọi AI (chế độ Offline / dự phòng).
 */
export function generateOfflineRobCheckpointComment(student = {}, studentIndex = 0) {
  const scores = inferRubricScoresFromStudent(student);
  const idx = Math.max(0, Number(studentIndex) || 0);
  const sentences = [];
  for (let i = 0; i < RUBRIC_CRITERIA_ORDER.length; i++) {
    const criterion = RUBRIC_CRITERIA_ORDER[i];
    const level = clampRubricLevel(scores[criterion] ?? 8);
    const pool = ROB_CHECKPOINT_RUBRIC[criterion]?.[level] || [];
    if (!pool.length) continue;
    const raw = pool[(idx + i) % pool.length];
    const normalized = i === 0 ? `Con ${raw.charAt(0).toLowerCase()}${raw.slice(1)}` : raw;
    sentences.push(normalized);
  }
  const note = String(student.note || '').trim();
  if (note) {
    sentences.push(`Ghi nhận thêm tại lớp: ${note.replace(/\.$/, '')}.`);
  }
  return sentences.join(' ');
}

/**
 * Gom ngữ cảnh kiến thức cả chặng ôn tập cho buổi Checkpoint từ dữ liệu giáo trình.
 * VD: ROB Buổi 4 -> Buổi 1-3; ROB Buổi 8 -> Buổi 5-7; C4K/ROBOGEN Buổi 5 -> 1-4; Buổi 9 -> 6-8.
 */
export function buildStageCurriculumContext(courseData, sessionNumber, { isCheckpoint = false } = {}) {
  if (!courseData || !Array.isArray(courseData.sessions) || !courseData.sessions.length) return '';
  const sNum = Number(sessionNumber);
  if (!Number.isFinite(sNum) || sNum <= 1) return '';

  let startSession = sNum;
  let endSession = sNum;
  if (isCheckpoint) {
    if (sNum === 4) { startSession = 1; endSession = 3; }
    else if (sNum === 5) { startSession = 1; endSession = 4; }
    else if (sNum === 8) { startSession = 5; endSession = 7; }
    else if (sNum === 9) { startSession = 6; endSession = 8; }
    else { startSession = Math.max(1, sNum - 3); endSession = sNum - 1; }
  } else if (sNum === 14) {
    startSession = Math.max(1, sNum - 5);
    endSession = sNum - 1;
  } else {
    return '';
  }

  const stageSessions = courseData.sessions.filter(s => {
    const n = Number(s?.sessionNumber);
    return n >= startSession && n <= endSession;
  });
  if (!stageSessions.length) return '';

  const topics = stageSessions
    .map(s => (s.title ? `B${s.sessionNumber}: ${String(s.title).trim()}` : ''))
    .filter(Boolean);
  const hwSet = [];
  for (const s of stageSessions) {
    const hw = String(s.hardwareAndCommands || '').trim();
    if (hw && !hwSet.includes(hw)) hwSet.push(hw);
  }

  const pieces = [];
  if (topics.length) pieces.push(`Chặng B${startSession}–B${endSession} (${topics.join('; ')})`);
  if (hwSet.length) pieces.push(`Linh kiện/kiến thức trọng tâm: ${hwSet.slice(0, 3).join('; ').slice(0, 260)}`);
  return pieces.join('. ');
}

/**
 * Nén hồ sơ lịch sử học viên (từ progressSummary đã cache + thống kê chuyên cần) thành chuỗi ngắn ~35-50 từ.
 */
export function buildCompactHistoryHint({ progressSummary = null, historyRows = null } = {}) {
  const parts = [];
  if (progressSummary?.criteria) {
    const { strengths, improvements, progress } = progressSummary.criteria;
    if (progress) parts.push(`Tiến bộ: ${String(progress).trim()}`);
    if (strengths) parts.push(`Điểm mạnh cũ: ${String(strengths).trim()}`);
    if (improvements) parts.push(`Cần khắc phục: ${String(improvements).trim()}`);
  }
  if (Array.isArray(historyRows) && historyRows.length > 0) {
    const absentSessions = historyRows
      .filter(r => r && r.absent)
      .map(r => `B${r.sessionNumber}`);
    if (absentSessions.length > 0) {
      parts.push(`Vắng trước đó: ${absentSessions.slice(-3).join(', ')}`);
    }
    if (!progressSummary?.criteria) {
      const latestWithComment = [...historyRows]
        .filter(r => r && !r.absent && typeof r.comment === 'string' && r.comment.trim())
        .sort((a, b) => (b.sessionNumber || 0) - (a.sessionNumber || 0))[0];
      if (latestWithComment) {
        const snippet = latestWithComment.comment.replace(/\s+/g, ' ').trim().slice(0, 140);
        parts.push(`Nhận xét B${latestWithComment.sessionNumber}: ${snippet}`);
      }
    }
  }
  return parts.join(' | ').slice(0, 360);
}
