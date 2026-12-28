import test from 'node:test';
import assert from 'node:assert/strict';

import { analyzeReviewCommentQuality } from '../../js/config/commentQuality.js';

test('commentQuality đếm từ/ký tự và cảnh báo nhận xét quá ngắn hoặc quá dài', () => {
  const empty = analyzeReviewCommentQuality({ name: 'Minh An', comment: '   ' });
  assert.equal(empty.wordCount, 0);
  assert.equal(empty.charCount, 0);
  assert.deepEqual(empty.warnings, []);

  const absent = analyzeReviewCommentQuality({ name: 'Minh An', attendance: 'ABSENT', comment: 'Vắng.' });
  assert.deepEqual(absent.warnings, []);

  const tooShort = analyzeReviewCommentQuality({ name: 'Minh An', comment: 'Con học tốt và hoàn thành bài.' });
  assert.equal(tooShort.wordCount, 7);
  assert.equal(tooShort.isTooShort, true);
  assert.equal(tooShort.isTooLong, false);
  assert.ok(tooShort.warnings.some(w => w.code === 'TOO_SHORT' && w.level === 'info'));

  const longText = Array.from({ length: 180 }, () => 'conhoc').join(' ');
  const tooLong = analyzeReviewCommentQuality({ name: 'Minh An', comment: longText });
  assert.ok(tooLong.charCount > 1200);
  assert.equal(tooLong.isTooLong, true);
  assert.ok(tooLong.warnings.some(w => w.code === 'TOO_LONG' && w.level === 'info'));
});

test('commentQuality phát hiện chèn tên học viên nhưng không báo sai cụm tiếng Việt thường', () => {
  const fullLeak = analyzeReviewCommentQuality({
    name: 'Nguyễn Thành Công',
    comment: 'Trong buổi hôm nay nguyễn thành công rất tích cực thực hành lắp ráp và lập trình cảm biến màu.'
  });
  assert.equal(fullLeak.mentionsName, true);
  assert.ok(fullLeak.warnings.some(w => w.code === 'NAME_LEAK' && w.level === 'warn'));

  const honorificLeak = analyzeReviewCommentQuality({
    name: 'Đỗ Bình An',
    comment: 'Buổi học hôm nay bạn An rất hăng hái phát biểu và hoàn thành mô hình robot chạy ổn định.'
  });
  assert.equal(honorificLeak.mentionsName, true);

  const midSentenceCap = analyzeReviewCommentQuality({
    name: 'Trần Minh Khang',
    comment: 'Hôm nay con hoàn thành tốt bài tập, Khang cũng hỗ trợ các bạn trong nhóm kiểm tra cảm biến.'
  });
  assert.equal(midSentenceCap.mentionsName, true);

  const twoWordCap = analyzeReviewCommentQuality({
    name: 'Lê Minh Khôi',
    comment: 'Minh Khôi hoàn thành xuất sắc thử thách điều khiển động cơ trên mô hình buổi học hôm nay.'
  });
  assert.equal(twoWordCap.mentionsName, true);

  // Không báo sai với từ tiếng Việt thông thường
  const falsePos1 = analyzeReviewCommentQuality({
    name: 'Nguyễn Thành Công',
    comment: 'Hôm nay con đã hoàn thành mô hình và chạy thành công bài toán điều khiển động cơ với cảm biến màu.'
  });
  assert.equal(falsePos1.mentionsName, false);

  const falsePos2 = analyzeReviewCommentQuality({
    name: 'Đỗ Bình An',
    comment: 'Con luôn giữ thái độ bình tĩnh khi gặp lỗi chương trình và biết tự kiểm tra lại từng khối lệnh.'
  });
  assert.equal(falsePos2.mentionsName, false);
});

test('commentQuality phát hiện nhận xét trùng lặp trong lớp và bỏ qua học viên vắng mặt', () => {
  const shared = 'Buổi học hôm nay con tham gia rất tích cực và hoàn thành tốt nhiệm vụ lắp ráp cảm biến siêu âm.';
  const students = [
    { name: 'HS A', attendance: 'PRESENT', comment: shared },
    { name: 'HS B', attendance: 'PRESENT', comment: 'Buổi học hôm nay con tham gia rất tích cực, và hoàn thành tốt nhiệm vụ lắp ráp cảm biến siêu âm!' },
    { name: 'HS C', attendance: 'ABSENT', comment: shared }
  ];

  const qa = analyzeReviewCommentQuality(students[0], students, 0);
  assert.deepEqual(qa.duplicateWith, ['HS B']);
  assert.ok(qa.warnings.some(w => w.code === 'DUPLICATE' && w.level === 'warn'));

  const unique = analyzeReviewCommentQuality(
    { name: 'HS D', attendance: 'PRESENT', comment: 'Con hợp tác nhóm tốt và chủ động tinh chỉnh tốc độ quay của hai động cơ khi rẽ trái.' },
    students,
    3
  );
  assert.deepEqual(unique.duplicateWith, []);
});
