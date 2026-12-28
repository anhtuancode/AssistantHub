/**
 * Kiểm tra chất lượng nhận xét trước khi lưu lên LMS (thuần JS, không phụ thuộc DOM).
 */

const IGNORED_PROPER_NOUNS = new Set(['mindx', 'robot', 'python', 'scratch', 'roblox']);

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeForDuplicate(str) {
  return String(str || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s.,!?;:–—-]+/g, ' ')
    .trim();
}

function detectStudentNameLeak(text, studentName) {
  const cleanName = String(studentName || '').normalize('NFC').trim();
  if (!cleanName || !text) return false;
  const parts = cleanName.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return false;

  const escFull = escapeRegExp(parts.join(' '));
  // 1. Tên đầy đủ (>= 2 từ), không phân biệt hoa thường
  if (parts.length >= 2) {
    const fullRe = new RegExp(`(?<![\\p{L}\\p{N}])${escFull}(?![\\p{L}\\p{N}])`, 'iu');
    if (fullRe.test(text)) return true;
  }

  const given = parts[parts.length - 1];
  const escGiven = escapeRegExp(given);

  // 2. Tên gọi (>= 2 ký tự) đứng ngay sau danh xưng
  if (given.length >= 2 && !IGNORED_PROPER_NOUNS.has(given.toLowerCase())) {
    const honorificRe = new RegExp(
      `(?<![\\p{L}\\p{N}])(?:bạn|em|bé|cháu|học viên|con)\\s+${escGiven}(?![\\p{L}\\p{N}])`,
      'iu'
    );
    if (honorificRe.test(text)) return true;
  }

  // 3. Cụm 2 từ cuối đúng chữ hoa đầu từ (case-sensitive)
  if (parts.length >= 2) {
    const middleGiven = parts.slice(-2).join(' ');
    const escMiddleGiven = escapeRegExp(middleGiven);
    const middleGivenRe = new RegExp(
      `(?<![\\p{L}\\p{N}])${escMiddleGiven}(?![\\p{L}\\p{N}])`,
      'u'
    );
    if (middleGivenRe.test(text)) return true;
  }

  // 4. Tên gọi viết hoa đầu từ xuất hiện không phải đầu câu (case-sensitive)
  if (
    given.length >= 2 &&
    /^[A-ZÀ-Ỹ]/u.test(given) &&
    !IGNORED_PROPER_NOUNS.has(given.toLowerCase())
  ) {
    const midSentenceGivenRe = new RegExp(
      `(?<=[\\p{L}\\p{N},;][ \\t]+)${escGiven}(?![\\p{L}\\p{N}])`,
      'u'
    );
    if (midSentenceGivenRe.test(text)) return true;
  }

  return false;
}

/**
 * Phân tích độ dài, dấu hiệu chèn tên học viên và nội dung trùng lặp trong lớp.
 */
export function analyzeReviewCommentQuality(student, allStudents = [], studentIndex = -1) {
  const text = String(student?.comment || '').normalize('NFC').trim();
  const charCount = text.length;
  const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0;

  if (student?.attendance === 'ABSENT' || !text) {
    return {
      wordCount,
      charCount,
      isTooShort: false,
      isTooLong: false,
      mentionsName: false,
      duplicateWith: [],
      warnings: []
    };
  }

  const isTooShort = wordCount > 0 && wordCount < 15;
  const isTooLong = charCount > 1200;
  const mentionsName = detectStudentNameLeak(text, student?.name);

  const duplicateWith = [];
  const normText = normalizeForDuplicate(text);
  if (normText.length >= 25 && Array.isArray(allStudents)) {
    for (let i = 0; i < allStudents.length; i++) {
      if (i === studentIndex) continue;
      const other = allStudents[i];
      if (!other || other.attendance === 'ABSENT') continue;
      const otherText = String(other.comment || '').trim();
      if (!otherText) continue;
      if (normalizeForDuplicate(otherText) === normText) {
        duplicateWith.push(other.name || 'Học viên khác');
      }
    }
  }

  const warnings = [];
  if (mentionsName) {
    warnings.push({
      code: 'NAME_LEAK',
      level: 'warn',
      text: 'Có vẻ chứa tên học viên (nên xưng "con"/"Con").'
    });
  }
  if (duplicateWith.length > 0) {
    warnings.push({
      code: 'DUPLICATE',
      level: 'warn',
      text: 'Nội dung trùng với: ' + duplicateWith.slice(0, 2).join(', ') + (duplicateWith.length > 2 ? '…' : '') + '.'
    });
  }
  if (isTooShort) {
    warnings.push({
      code: 'TOO_SHORT',
      level: 'info',
      text: 'Nhận xét hơi ngắn (< 15 từ), nên bổ sung chi tiết.'
    });
  }
  if (isTooLong) {
    warnings.push({
      code: 'TOO_LONG',
      level: 'info',
      text: 'Nhận xét khá dài (> 1200 ký tự).'
    });
  }

  return {
    wordCount,
    charCount,
    isTooShort,
    isTooLong,
    mentionsName,
    duplicateWith,
    warnings
  };
}
