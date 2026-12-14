/**
 * Cấu hình Phong cách nhận xét AI (Preset Styles) & Tùy chỉnh tiêu chí (Custom Criteria)
 */

export const COMMENT_STYLE_STORAGE_KEY = 'commentStyleConfig';

export const CUSTOM_CRITERIA_TEMPLATES = [
  {
    id: 'robotics',
    label: 'Robotics',
    criteria: 'Thái độ học tập, Kỹ năng lắp ráp, Kỹ năng lập trình'
  },
  {
    id: 'coding',
    label: 'Coding',
    criteria: 'Thái độ học tập, Tư duy logic & thuật toán, Hoàn thiện sản phẩm'
  },
  {
    id: 'three_parts',
    label: '3 phần chuẩn',
    criteria: 'Điểm mạnh hôm nay, Điểm cần cải thiện, Lời nhắn cho buổi sau'
  }
];

export const ITEM_LENGTH_OPTIONS = {
  short: { id: 'short', label: 'Ngắn gọn', desc: '1 câu ngắn gọn' },
  balanced: { id: 'balanced', label: 'Vừa phải', desc: '1–2 câu ngắn gọn, cụ thể' },
  detailed: { id: 'detailed', label: 'Chi tiết', desc: '2–3 câu ngắn cụ thể' }
};

export const DEFAULT_COMMENT_STYLE_CONFIG = {
  mode: 'custom', // 'custom' | 'preset'
  presetId: 'standard',
  customCriteria: CUSTOM_CRITERIA_TEMPLATES[0].criteria,
  outputFormat: 'paragraph', // 'paragraph' | 'bullets'
  itemLength: 'balanced' // 'short' | 'balanced' | 'detailed'
};

export const COMMENT_PRESETS = [
  {
    id: 'standard',
    name: 'Chuẩn sư phạm',
    badge: 'Mặc định',
    description: 'Cân bằng, lịch sự, mạch lạc (3–4 câu), khách quan cả điểm mạnh lẫn điểm cần rèn thêm.',
    instruction: 'Phong cách Chuẩn sư phạm: Giọng văn cân bằng, lịch sự, mạch lạc (3–4 câu). Đánh giá khách quan cả điểm mạnh nổi bật lẫn điểm cần rèn luyện thêm.'
  },
  {
    id: 'warm',
    name: 'Ấm áp & Khích lệ',
    badge: '',
    description: 'Nhẹ nhàng, giàu cảm xúc tích cực, ghi nhận nỗ lực nhỏ của con trước khi góp ý khéo léo.',
    instruction: 'Phong cách Ấm áp & Khích lệ: Giọng văn nhẹ nhàng, giàu cảm xúc tích cực, trân trọng từng nỗ lực nhỏ của con trước khi góp ý thật khéo léo và động viên.'
  },
  {
    id: 'concise',
    name: 'Ngắn gọn & Trực diện',
    badge: '',
    description: 'Súc tích (2–3 câu, dưới 50 từ), đi thẳng vào trọng tâm kết quả buổi học, không rườm rà.',
    instruction: 'Phong cách Ngắn gọn & Trực diện: BẮT BUỘC viết thật súc tích trong đúng 2–3 câu (tổng độ dài dưới 50 từ), đi thẳng vào trọng tâm kết quả thực hành và điểm cần lưu ý, tuyệt đối không lan man.'
  },
  {
    id: 'detailed',
    name: 'Chi tiết & Chuyên sâu',
    badge: '',
    description: 'Phân tích kỹ tư duy logic, thao tác kỹ thuật/lắp ráp và gợi ý cụ thể cho buổi sau.',
    instruction: 'Phong cách Chi tiết & Chuyên sâu: Viết 4–5 câu phân tích sâu về tư duy logic, thao tác kỹ thuật/lắp ráp và đưa ra gợi ý rèn luyện cụ thể cho buổi học tới.'
  },
  {
    id: 'friendly',
    name: 'Gần gũi & Năng động',
    badge: '',
    description: 'Tự nhiên như lời trò chuyện của thầy/cô với phụ huynh, trẻ trung, tránh cảm giác văn mẫu AI.',
    instruction: 'Phong cách Gần gũi & Năng động: Giọng văn tự nhiên, trẻ trung như lời thầy/cô trực tiếp trò chuyện chia sẻ với phụ huynh, tránh cảm giác văn mẫu máy móc.'
  }
];

export function parseCustomCriteria(raw = '') {
  return String(raw || '')
    .split(/[,\n]+/)
    .map(item => item.trim())
    .filter(Boolean);
}

export function normalizeStyleConfig(input) {
  if (!input) return { ...DEFAULT_COMMENT_STYLE_CONFIG };
  if (typeof input === 'string') {
    const matched = COMMENT_PRESETS.find(p => p.id === input);
    return {
      ...DEFAULT_COMMENT_STYLE_CONFIG,
      mode: 'preset',
      presetId: matched ? matched.id : 'standard'
    };
  }
  const mode = input.mode === 'preset' ? 'preset' : 'custom';
  const presetExists = COMMENT_PRESETS.some(p => p.id === input.presetId);
  const outputFormat = input.outputFormat === 'bullets' ? 'bullets' : 'paragraph';
  const itemLength = (input.itemLength === 'short' || input.itemLength === 'detailed') ? input.itemLength : 'balanced';
  return {
    mode,
    presetId: presetExists ? input.presetId : 'standard',
    customCriteria: typeof input.customCriteria === 'string' ? input.customCriteria : '',
    outputFormat,
    itemLength
  };
}

export function buildStylePrompt(styleConfig, options = {}) {
  const cfg = normalizeStyleConfig(styleConfig);
  const rawCourseType = typeof options === 'string'
    ? options
    : (options && (options.courseType || options.group));
  const isRobotics = String(rawCourseType || '').toUpperCase() === 'ROB';

  const specificConstraint = isRobotics
    ? 'BẮT BUỘC nhắc đích danh tên chủ đề/mô hình, tên linh kiện hoặc khối lệnh điều khiển cụ thể của buổi học vào nhận xét; TUYỆT ĐỐI TRÁNH câu chung chung, sáo rỗng.'
    : 'BẮT BUỘC nhắc đích danh tên chủ đề/dự án, tên khối lệnh hoặc kiến thức lập trình cụ thể của buổi học vào nhận xét; TUYỆT ĐỐI TRÁNH câu chung chung, sáo rỗng.';

  const commonConstraints = [
    'TUYỆT ĐỐI KHÔNG tự bịa hoặc chèn họ tên riêng của học viên vào nội dung nhận xét.',
    'TUYỆT ĐỐI KHÔNG dùng ký tự Markdown (không dùng **, ##, *, `).',
    'Chỉ dùng đại từ xưng hô là "con" (viết hoa "Con" ở đầu câu), văn phong tiếng Việt sư phạm, chân thành, sạch đẹp để hiển thị trực tiếp trên MindX LMS.',
    specificConstraint
  ].join('\n- ');

  const fewShotExample = isRobotics
    ? 'Ví dụ văn phong chuẩn (Robotics): Trong buổi học [Tên chủ đề], con hợp tác nhóm tốt, lắp ráp chắc chắn các bộ phận chính và lập trình điều khiển robot hoàn thành thử thách theo hướng dẫn. Con cần chú ý căn chỉnh linh kiện chính xác hơn và ôn lại cách kết hợp khối lệnh để mô hình vận hành ổn định.'
    : 'Ví dụ văn phong chuẩn (Lập trình): Trong buổi học [Tên chủ đề], con tập trung tiếp thu kiến thức, vận dụng tốt các khối lệnh và cấu trúc lập trình trọng tâm để hoàn thiện sản phẩm. Con cần chủ động kiểm tra lại luồng logic và rèn kỹ năng tự sửa lỗi (debug) cẩn thận hơn ở các thử thách nâng cao.';

  if (cfg.mode === 'custom') {
    const criteriaList = parseCustomCriteria(cfg.customCriteria);
    if (criteriaList.length > 0) {
      const lenInfo = ITEM_LENGTH_OPTIONS[cfg.itemLength] || ITEM_LENGTH_OPTIONS.balanced;
      if (cfg.outputFormat === 'bullets') {
        const bulletTemplate = criteriaList.map(c => `- ${c}: [${lenInfo.desc} bám sát bài học]`).join('\n');
        return `CHẾ ĐỘ TÙY CHỈNH TIÊU CHÍ (CUSTOM CRITERIA):
Bắt buộc nhận xét đủ ${criteriaList.length} mục theo đúng thứ tự, kết hợp Summary, linh kiện/khối lệnh, xếp loại và ghi chú học viên (không gộp đoạn, mỗi mục ${lenInfo.desc}):
${bulletTemplate}

Ràng buộc chung:
- ${commonConstraints}`;
      }

      const numbered = criteriaList.map((c, idx) => `${idx + 1}. ${c}`).join('\n');
      return `CHẾ ĐỘ TÙY CHỈNH TIÊU CHÍ (CUSTOM CRITERIA):
Bắt buộc nhận xét đầy đủ 100% ${criteriaList.length} tiêu chí sau theo ĐÚNG THỨ TỰ, kết hợp dữ liệu từ Summary buổi học, linh kiện/khối lệnh, xếp loại (Giỏi/Khá/...) và ghi chú riêng của học viên (mỗi ý ${lenInfo.desc}):
${numbered}

Định dạng đầu ra BẮT BUỘC: Lồng ghép mượt mà tất cả các tiêu chí trên theo đúng thứ tự thành 1 đoạn văn liền mạch, tự nhiên, bám sát tên chủ đề và linh kiện/khối lệnh của buổi học.

${fewShotExample}

Ràng buộc chung:
- ${commonConstraints}`;
    }
    // Fallback an toàn khi customCriteria rỗng -> quay về preset 'standard'
    cfg.mode = 'preset';
    cfg.presetId = 'standard';
  }

  const preset = COMMENT_PRESETS.find(p => p.id === cfg.presetId) || COMMENT_PRESETS[0];
  const includeExample = preset.id !== 'concise';
  return `PHONG CÁCH HÀNH VĂN (${preset.name}):
${preset.instruction}

${includeExample ? `${fewShotExample}\n\n` : ''}Ràng buộc chung:
- ${commonConstraints}`;
}

export function formatStyleSummaryLabel(styleConfig) {
  const cfg = normalizeStyleConfig(styleConfig);
  if (cfg.mode === 'custom') {
    const criteria = parseCustomCriteria(cfg.customCriteria);
    if (criteria.length > 0) {
      const fmtLabel = cfg.outputFormat === 'bullets' ? 'Gạch đầu dòng' : 'Đoạn văn';
      const lenLabel = (ITEM_LENGTH_OPTIONS[cfg.itemLength] || ITEM_LENGTH_OPTIONS.balanced).label;
      return `✨ Tiêu chí tùy chỉnh (${criteria.length} mục • ${fmtLabel} • ${lenLabel})`;
    }
  }
  const preset = COMMENT_PRESETS.find(p => p.id === cfg.presetId) || COMMENT_PRESETS[0];
  return `✨ Phong cách AI: ${preset.name}`;
}

export function getStyleSignature(styleConfig) {
  const cfg = normalizeStyleConfig(styleConfig);
  return `${cfg.mode}|${cfg.presetId}|${cfg.customCriteria.trim()}|${cfg.outputFormat}|${cfg.itemLength}`;
}

/**
 * Tự động điều chỉnh tiêu chí tùy chỉnh giữa Robotics <-> Coding cho khớp với loại lớp đang nhận xét
 * (tránh trường hợp GV quên đổi cấu hình khi chuyển qua lại giữa lớp C4K và ROB).
 */
export function resolveStyleConfigForCourse(styleConfig, courseGroup = '') {
  const cfg = normalizeStyleConfig(styleConfig);
  if (cfg.mode !== 'custom') return cfg;

  const group = String(courseGroup || '').toUpperCase();
  if (group !== 'C4K' && group !== 'ROB') return cfg;

  const robTpl = CUSTOM_CRITERIA_TEMPLATES.find(t => t.id === 'robotics');
  const codTpl = CUSTOM_CRITERIA_TEMPLATES.find(t => t.id === 'coding');
  if (!robTpl || !codTpl) return cfg;

  const normText = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const curNorm = normText(cfg.customCriteria);
  const isRobCriteria = curNorm === normText(robTpl.criteria) || /kỹ năng lắp ráp/i.test(curNorm);
  const isCodCriteria = curNorm === normText(codTpl.criteria) || (/tư duy logic\s*&\s*thuật toán/i.test(curNorm) && !/lắp ráp/i.test(curNorm));

  if (group === 'C4K' && isRobCriteria) {
    return {
      ...cfg,
      customCriteria: codTpl.criteria
    };
  }
  if (group === 'ROB' && isCodCriteria) {
    return {
      ...cfg,
      customCriteria: robTpl.criteria
    };
  }
  return cfg;
}

export async function loadCommentStyleConfig() {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(COMMENT_STYLE_STORAGE_KEY);
      if (raw) {
        return normalizeStyleConfig(JSON.parse(raw));
      }
    }
  } catch (_) {}

  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      const res = await chrome.storage.local.get(COMMENT_STYLE_STORAGE_KEY);
      if (res && res[COMMENT_STYLE_STORAGE_KEY]) {
        const cfg = normalizeStyleConfig(res[COMMENT_STYLE_STORAGE_KEY]);
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(COMMENT_STYLE_STORAGE_KEY, JSON.stringify(cfg));
          }
        } catch (_) {}
        return cfg;
      }
    }
  } catch (_) {}

  return { ...DEFAULT_COMMENT_STYLE_CONFIG };
}

export async function saveCommentStyleConfig(styleConfig) {
  const normalized = normalizeStyleConfig(styleConfig);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(COMMENT_STYLE_STORAGE_KEY, JSON.stringify(normalized));
    }
  } catch (_) {}

  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ [COMMENT_STYLE_STORAGE_KEY]: normalized });
    }
  } catch (_) {}

  return normalized;
}
