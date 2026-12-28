/**
 * CurriculumService (Web ES Module)
 * Quản lý tra cứu dữ liệu 28 khóa học MindX và lưu trữ tùy chỉnh qua localStorage.
 */

const STORAGE_KEY_STUDENTBOOK = 'mindx_studentbook_overrides';
const STORAGE_KEY_SESSIONS = 'mindx_curriculum_overrides';

export class CurriculumService {
  constructor(basePath = './data/curriculum') {
    this.basePath = basePath;
    this.indexData = null;
    this.coursesCache = {};
    this.allCoursesData = null;
  }

  /**
   * Đọc cấu hình index.json
   */
  async getIndexData() {
    if (this.indexData) return this.indexData;
    try {
      const res = await fetch(`${this.basePath}/index.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status} tải index.json`);
      this.indexData = await res.json();
      return this.indexData;
    } catch (err) {
      console.error('[CurriculumService] Lỗi tải index.json:', err);
      return null;
    }
  }

  /**
   * Đọc dữ liệu ghi đè StudentBook từ localStorage
   */
  getStudentBookOverrides() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_STUDENTBOOK);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  /**
   * Lưu dữ liệu ghi đè StudentBook vào localStorage
   */
  setStudentBookOverrides(data) {
    try {
      localStorage.setItem(STORAGE_KEY_STUDENTBOOK, JSON.stringify(data));
      this.allCoursesData = null;
      return true;
    } catch (err) {
      console.error('[CurriculumService] Lỗi ghi localStorage StudentBook:', err);
      return false;
    }
  }

  /**
   * Đọc dữ liệu ghi đè buổi học từ localStorage
   */
  getSessionOverrides() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_SESSIONS);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  /**
   * Lưu dữ liệu ghi đè buổi học vào localStorage
   */
  setSessionOverrides(data) {
    try {
      localStorage.setItem(STORAGE_KEY_SESSIONS, JSON.stringify(data));
      this.allCoursesData = null;
      return true;
    } catch (err) {
      console.error('[CurriculumService] Lỗi ghi localStorage Sessions:', err);
      return false;
    }
  }

  /**
   * Tải và gộp dữ liệu 1 khóa học từ file JSON + Overrides trong localStorage
   */
  async getMergedCourseData(courseCode) {
    if (!courseCode) return null;
    const rawCode = String(courseCode).trim().toUpperCase();
    const code = rawCode === 'ROG' ? 'ROBOGEN' : rawCode;

    let baseData = this.coursesCache[code] || null;
    if (!baseData) {
      try {
        const res = await fetch(`${this.basePath}/${code}.json`);
        if (res.ok) {
          baseData = await res.json();
          this.coursesCache[code] = JSON.parse(JSON.stringify(baseData));
        }
      } catch (err) {
        console.warn(`[CurriculumService] Không thể tải ${code}.json:`, err.message);
      }
    }

    if (!baseData) return null;

    // Clone để không làm biến dạng cache gốc
    const courseData = JSON.parse(JSON.stringify(baseData));

    // 1. Gộp StudentBook Override
    const sbOverrides = this.getStudentBookOverrides();
    const cluster = courseData.cluster || '';
    if (sbOverrides[code]) {
      courseData.studentBookUrl = sbOverrides[code];
    } else if (cluster && sbOverrides[cluster]) {
      courseData.studentBookUrl = sbOverrides[cluster];
    }

    // 2. Gộp Session Overrides (nếu có chỉnh sửa slide, tóm tắt, số trang BTVN)
    const sessionOverrides = this.getSessionOverrides();
    const courseSessionOverrides = sessionOverrides[code];
    if (courseSessionOverrides && courseData.sessions) {
      let sessionsArray = Array.isArray(courseData.sessions)
        ? courseData.sessions
        : Object.values(courseData.sessions);

      sessionsArray.forEach(s => {
        const sNum = String(s.sessionNumber);
        if (courseSessionOverrides[sNum]) {
          Object.assign(s, courseSessionOverrides[sNum]);
        }
      });
      courseData.sessions = sessionsArray;
    } else if (courseData.sessions && !Array.isArray(courseData.sessions)) {
      courseData.sessions = Object.values(courseData.sessions);
    }

    // Sắp xếp các buổi học theo sessionNumber tăng dần và chuẩn hóa trường tùy chọn buildUrl, teacherFormUrl, studentFormUrl
    if (Array.isArray(courseData.sessions)) {
      courseData.sessions.forEach(s => {
        if (!s) return;
        if (typeof s.buildUrl !== 'string') s.buildUrl = '';
        s.teacherFormUrl = typeof s.teacherFormUrl === 'string' ? s.teacherFormUrl.trim() : '';
        s.studentFormUrl = typeof s.studentFormUrl === 'string' ? s.studentFormUrl.trim() : '';
      });
      courseData.sessions.sort((a, b) => (parseInt(a.sessionNumber, 10) || 0) - (parseInt(b.sessionNumber, 10) || 0));
    }

    return courseData;
  }

  /**
   * Tải toàn bộ 28 khóa học và trả về cấu trúc sẵn sàng cho giao diện
   */
  async getAllCourses({ forceRefresh = false } = {}) {
    if (!forceRefresh && this.allCoursesData) return this.allCoursesData;
    const indexData = await this.getIndexData();
    if (!indexData) return { courses: {}, categories: {} };

    const aliases = indexData.courseAliases || {};
    const codes = Object.keys(aliases);

    // Tải song song tất cả 28 file giáo trình
    await Promise.all(
      codes.map(async (code) => {
        if (!this.coursesCache[code]) {
          try {
            const res = await fetch(`${this.basePath}/${code}.json`);
            if (res.ok) {
              this.coursesCache[code] = await res.json();
            }
          } catch (_) {}
        }
      })
    );

    const sbOverrides = this.getStudentBookOverrides();
    const result = {};

    const findStudentBook = (cluster) => {
      if (!cluster || !indexData.categories) return '';
      for (const cat of Object.values(indexData.categories)) {
        if (cat.clusters && cat.clusters[cluster] && cat.clusters[cluster].studentBookUrl) {
          return cat.clusters[cluster].studentBookUrl;
        }
      }
      return '';
    };

    for (const [code, info] of Object.entries(aliases)) {
      const courseData = await this.getMergedCourseData(code);
      let sessionsList = [];
      let specificStudentBookUrl = '';

      if (courseData) {
        if (courseData.studentBookUrl && courseData.studentBookUrl.trim()) {
          specificStudentBookUrl = courseData.studentBookUrl.trim();
        }
        if (courseData.sessions) {
          sessionsList = Array.isArray(courseData.sessions) ? courseData.sessions : Object.values(courseData.sessions);
        }
      }

      let normalizedCategory = (courseData && courseData.category) || info.category || 'CODING';
      if (normalizedCategory.toUpperCase().startsWith('ROB')) {
        normalizedCategory = 'ROBOTICS';
      } else {
        normalizedCategory = 'CODING';
      }

      let clusterCode = (courseData && courseData.cluster) || info.cluster || '';
      if (!clusterCode) {
        if (code.startsWith('ROBOGEN')) clusterCode = 'ROBOGEN';
        else if (code.startsWith('KIND')) clusterCode = 'KIND';
        else if (code.startsWith('PRE')) clusterCode = 'PRE';
        else if (code.startsWith('ARM')) clusterCode = 'ARM';
        else if (code.startsWith('SEMI')) clusterCode = 'SEMI';
        else if (['SB', 'SA', 'SI'].includes(code)) clusterCode = 'SCRATCH';
        else if (['GB', 'GA', 'GI'].includes(code)) clusterCode = 'GAMEMAKER';
        else if (['PTB', 'PTA', 'PTI'].includes(code)) clusterCode = 'PYTHON';
        else if (['JSB', 'JSA', 'JSI'].includes(code)) clusterCode = 'WEB_JS';
        else if (['CSB', 'CSA', 'CSI'].includes(code)) clusterCode = 'COMPUTER_SCIENCE';
      }

      // Kiểm tra xem có override riêng của khóa hay cụm không
      const hasCustom = Boolean(sbOverrides[code] || (clusterCode && sbOverrides[clusterCode]));
      const defaultSb = findStudentBook(clusterCode);

      result[code] = {
        code,
        name: (courseData && courseData.courseName) || info.name || code,
        category: normalizedCategory,
        platform: (courseData && courseData.platform) || info.platform || '',
        cluster: clusterCode,
        studentBookUrl: specificStudentBookUrl || defaultSb,
        hasCustomStudentBook: hasCustom,
        sessionsCount: sessionsList.length,
        sessions: sessionsList
      };
    }

    this.allCoursesData = {
      courses: result,
      categories: indexData.categories || {},
      courseAliases: aliases
    };

    return this.allCoursesData;
  }

  /**
   * Lưu link StudentBook (cho cụm hoặc riêng từng khóa học)
   */
  async saveStudentBook(clusterOrCode, studentBookUrl = '', courseCode = null) {
    const overrides = this.getStudentBookOverrides();
    const targetKey = courseCode || clusterOrCode;

    if (studentBookUrl && studentBookUrl.trim()) {
      overrides[targetKey] = studentBookUrl.trim();
      // Nếu là cụm, gán cho cụm để các môn cùng cụm hưởng chung
      if (clusterOrCode && clusterOrCode !== targetKey) {
        overrides[clusterOrCode] = studentBookUrl.trim();
      }
    } else {
      delete overrides[targetKey];
      if (clusterOrCode) delete overrides[clusterOrCode];
    }

    this.setStudentBookOverrides(overrides);

    // Cập nhật bộ nhớ đệm
    if (this.allCoursesData && this.allCoursesData.courses) {
      if (courseCode && this.allCoursesData.courses[courseCode]) {
        this.allCoursesData.courses[courseCode].studentBookUrl = studentBookUrl.trim();
        this.allCoursesData.courses[courseCode].hasCustomStudentBook = Boolean(studentBookUrl.trim());
      }
      if (clusterOrCode) {
        Object.values(this.allCoursesData.courses).forEach(c => {
          if (c.cluster === clusterOrCode && (!courseCode || c.code === courseCode)) {
            c.studentBookUrl = studentBookUrl.trim();
            c.hasCustomStudentBook = Boolean(studentBookUrl.trim());
          }
        });
      }
    }

    return {
      success: true,
      cluster: clusterOrCode,
      courseCode,
      studentBookUrl: studentBookUrl.trim()
    };
  }

  /**
   * Lưu chỉnh sửa 1 buổi học (slide, review, tóm tắt, số trang BTVN)
   */
  async saveSessionChanges(courseCode, sessionNumber, sessionData = {}) {
    const code = (courseCode || '').toUpperCase();
    const sNum = String(sessionNumber);
    const overrides = this.getSessionOverrides();

    if (!overrides[code]) overrides[code] = {};
    if (!overrides[code][sNum]) overrides[code][sNum] = {};

    Object.assign(overrides[code][sNum], sessionData);
    this.setSessionOverrides(overrides);

    // Cập nhật bộ nhớ đệm
    if (this.allCoursesData && this.allCoursesData.courses && this.allCoursesData.courses[code]) {
      const course = this.allCoursesData.courses[code];
      if (course.sessions) {
        const s = course.sessions.find(x => String(x.sessionNumber) === sNum);
        if (s) {
          Object.assign(s, sessionData);
        }
      }
    }

    return { success: true, courseCode: code, sessionNumber: parseInt(sNum, 10) };
  }

  /**
   * Nhận diện mã khóa học từ chuỗi (mã lớp / tên lớp)
   */
  extractCourseCode(text = '') {
    if (!text) return null;
    const combined = String(text).toUpperCase();
    const match = combined.match(/(?:^|[^A-Z])(ROBOGEN|ROG|KINDB|KINDA|KINDI|SEMIB|SEMIA|SEMII|PREB|PREA|PREI|ARMB|ARMA|ARMI|PTB|PTA|PTI|JSB|JSA|JSI|CSB|CSA|CSI|GB|GA|GI|SB|SA|SI)(?![A-Z])/i);
    if (!match) return null;
    const raw = match[1].toUpperCase();
    return raw === 'ROG' ? 'ROBOGEN' : raw;
  }

  /**
   * Bóc tách số buổi học (số nguyên đầu tiên) từ tham số session.
   */
  extractSessionNumber(session) {
    if (session === undefined || session === null || session === '') return null;
    const match = String(session).match(/\d+/);
    if (!match) return null;
    const num = parseInt(match[0], 10);
    return Number.isNaN(num) ? null : num;
  }

  /**
   * Sinh chuỗi formattedSummary đầy đủ, chuẩn sư phạm MindX.
   */
  formatSessionSummary(sessionNumber, sessionObj = {}) {
    const rawTitle = typeof sessionObj.title === 'string' ? sessionObj.title.trim() : '';
    const cleanTitle = rawTitle.replace(/^Buổi\s*\d+\s*[:.\-–]?\s*/i, '').trim();

    const lines = [];
    if (cleanTitle) {
      lines.push(`Buổi ${sessionNumber}: ${cleanTitle}.`);
    } else {
      lines.push(`Buổi ${sessionNumber}.`);
    }

    const summary = typeof sessionObj.summary === 'string' ? sessionObj.summary.trim() : '';
    if (summary) {
      lines.push(`- Nội dung trọng tâm: ${summary}`);
    }

    const hardwareAndCommands = typeof sessionObj.hardwareAndCommands === 'string'
      ? sessionObj.hardwareAndCommands.trim()
      : '';
    if (hardwareAndCommands) {
      lines.push(`- Kiến thức & Câu lệnh / Linh kiện: ${hardwareAndCommands}`);
    }

    const objectives = Array.isArray(sessionObj.objectives)
      ? sessionObj.objectives.map(o => String(o || '').trim()).filter(Boolean)
      : [];
    if (objectives.length > 0) {
      lines.push('- Mục tiêu buổi học:');
      objectives.forEach(obj => {
        lines.push(`  + ${obj}`);
      });
    }

    lines.push('- Đánh giá chung: Cả lớp tham gia học tập tích cực, hoàn thành tốt các yêu cầu thực hành và đạt mục tiêu bài giảng đề ra.');

    return lines.join('\n');
  }

  /**
   * Lấy tóm tắt buổi học chuẩn giáo trình theo classCode / courseCode và session.
   */
  async getSessionSummary({ classCode = '', courseCode = '', session = '' } = {}) {
    const rawExplicit = (courseCode && String(courseCode).trim()) ? String(courseCode).trim().toUpperCase() : '';
    const resolvedCourseCode = rawExplicit
      ? (rawExplicit === 'ROG' ? 'ROBOGEN' : rawExplicit)
      : this.extractCourseCode(classCode);

    if (!resolvedCourseCode) {
      throw new Error('Thiếu hoặc không nhận diện được mã khóa học từ classCode/courseCode.');
    }

    const sessionNumber = this.extractSessionNumber(session);
    if (!sessionNumber || sessionNumber < 1) {
      throw new Error('Tham số session không hợp lệ hoặc bị thiếu.');
    }

    const courseData = await this.getMergedCourseData(resolvedCourseCode);
    if (!courseData) {
      throw new Error(`Không tìm thấy giáo trình cho mã khóa học "${resolvedCourseCode}".`);
    }

    const sessions = Array.isArray(courseData.sessions) ? courseData.sessions : [];
    const sessionObj = sessions.find(s => Number(s && s.sessionNumber) === sessionNumber);
    if (!sessionObj) {
      throw new Error(`Không tìm thấy Buổi ${sessionNumber} trong giáo trình ${resolvedCourseCode}.`);
    }

    const normalizedSession = {
      title: typeof sessionObj.title === 'string' ? sessionObj.title.trim() : '',
      summary: typeof sessionObj.summary === 'string' ? sessionObj.summary.trim() : '',
      hardwareAndCommands: typeof sessionObj.hardwareAndCommands === 'string' ? sessionObj.hardwareAndCommands.trim() : '',
      objectives: Array.isArray(sessionObj.objectives)
        ? sessionObj.objectives.map(o => String(o || '').trim()).filter(Boolean)
        : []
    };

    const formattedSummary = this.formatSessionSummary(sessionNumber, normalizedSession);

    return {
      courseCode: courseData.courseCode || resolvedCourseCode,
      courseName: courseData.courseName || '',
      category: courseData.category || '',
      sessionNumber,
      session: normalizedSession,
      formattedSummary
    };
  }

  /**
   * Trả về mã khóa học tiếp theo theo lộ trình chuẩn MindX (C4K & Robotics).
   */
  getNextCourseCode(courseCode = '') {
    const code = String(courseCode || '').trim().toUpperCase();
    const NEXT_COURSE_MAP = {
      // Coding (C4K)
      SB: 'SA',
      SA: 'SI',
      SI: 'GB',
      GB: 'GA',
      GA: 'GI',
      GI: 'PTB',
      PTB: 'PTA',
      PTA: 'PTI',
      PTI: 'JSB',
      JSB: 'JSA',
      JSA: 'JSI',
      JSI: 'CSB',
      CSB: 'CSA',
      CSA: 'CSI',
      CSI: '18+',
      // Robotics (ROB)
      KINDB: 'KINDA',
      KINDA: 'KINDI',
      KINDI: 'PREB',
      PREB: 'PREA',
      PREA: 'PREI',
      PREI: 'ARMB',
      ARMB: 'ARMA',
      ARMA: 'ARMI',
      ARMI: 'SEMIB',
      SEMIB: 'SEMIA',
      SEMIA: 'SEMII',
      SEMII: 'GB'
    };
    return NEXT_COURSE_MAP[code] || '';
  }

  /**
   * Tổng hợp nội dung đã học của khóa hiện tại + thông tin khóa kế tiếp (phục vụ Thư từ MindX Buổi 14).
   */
  async getCourseProgressionContext(classCodeOrCourseCode = '') {
    const resolved = this.extractCourseCode(classCodeOrCourseCode);
    const courseCode = resolved || String(classCodeOrCourseCode || '').trim().toUpperCase();
    const currentData = courseCode ? await this.getMergedCourseData(courseCode).catch(() => null) : null;

    const getTopicTitles = (data) => {
      if (!data) return [];
      const sessions = Array.isArray(data.sessions) ? data.sessions : [];
      return sessions
        .filter(s => s && Number(s.sessionNumber) <= 13 && s.title && !/checkpoint|bảo vệ|thuyết trình|sản phẩm cuối khóa/i.test(s.title))
        .map(s => String(s.title).trim())
        .filter(Boolean);
    };

    const nextCode = this.getNextCourseCode(courseCode);
    let nextCourse = null;
    if (nextCode === '18+') {
      nextCourse = {
        code: '18+',
        name: 'Khóa học lập trình chuyên sâu 18+ tại MindX',
        topics: [],
        overview: 'Phát triển tư duy kỹ thuật phần mềm chuyên sâu, xây dựng sản phẩm thực tế quy mô lớn và định hướng nghề nghiệp công nghệ.'
      };
    } else if (nextCode) {
      const nextData = await this.getMergedCourseData(nextCode).catch(() => null);
      const nextTopics = getTopicTitles(nextData);
      const FUTURE_COURSE_FALLBACKS = {
        KINDA: {
          name: 'Robotics Kinder Advance (KINDA — LEGO SPIKE Essential)',
          platform: 'LEGO SPIKE Essential',
          overview: 'Tiếp tục rèn luyện kỹ năng lắp ráp mô hình LEGO, tư duy logic và lập trình điều khiển cảm biến với bộ Kit LEGO SPIKE Essential trước khi chuyển tiếp lên lộ trình PREB (VEX GO).'
        },
        KINDI: {
          name: 'Robotics Kinder Intensive (KINDI — LEGO SPIKE Essential)',
          platform: 'LEGO SPIKE Essential',
          overview: 'Hoàn thiện kỹ năng sáng tạo robot và lập trình điều khiển nâng cao trên bộ Kit LEGO SPIKE Essential, sẵn sàng bước vào lộ trình Robotics Pre (PREB).'
        },
        GB: {
          name: 'Game Creator - Basic',
          platform: 'GameMaker',
          overview: 'Làm quen với công cụ phát triển trò chơi chuyên nghiệp GameMaker, học về Sprite, Object, Event, Action, xử lý va chạm, biến số và tự tay xây dựng sản phẩm game hoàn chỉnh.'
        }
      };
      const fallbackInfo = (!nextData && FUTURE_COURSE_FALLBACKS[nextCode]) ? FUTURE_COURSE_FALLBACKS[nextCode] : null;
      nextCourse = {
        code: nextCode,
        name: nextData?.courseName || fallbackInfo?.name || nextCode,
        platform: nextData?.platform || fallbackInfo?.platform || '',
        topics: nextTopics,
        overview: nextTopics.slice(0, 8).join(', ') || fallbackInfo?.overview || 'Tiếp tục phát triển kỹ năng chuyên môn và tư duy công nghệ ở cấp độ tiếp theo.'
      };
    }

    const curTopics = getTopicTitles(currentData);
    return {
      currentCourse: {
        code: courseCode,
        name: currentData?.courseName || courseCode || 'khóa học tại MindX',
        platform: currentData?.platform || '',
        category: currentData?.category || '',
        topics: curTopics,
        overview: curTopics.slice(0, 10).join(', ')
      },
      nextCourse
    };
  }

  /**
   * Tạo sẵn 3 đoạn nội dung Thư từ MindX hoàn toàn từ dữ liệu giáo trình + lộ trình khóa sau (không dùng AI).
   */
  async buildDefaultStudentLetter({ classCode = '', rating = 'Khá', note = '' } = {}) {
    const { currentCourse, nextCourse } = await this.getCourseProgressionContext(classCode);
    const curName = currentCourse.name || classCode || 'khóa học tại MindX';
    const platformHint = currentCourse.platform ? ` trên nền tảng ${currentCourse.platform}` : '';

    // 1. Con đã học được gì từ MindX?
    const isPtb = String(currentCourse.code || '').toUpperCase() === 'PTB';
    const topics = currentCourse.topics || [];
    const learnedClosing = isPtb
      ? 'Bên cạnh kiến thức nền tảng, học viên còn vận dụng tổng hợp những gì đã học để rèn luyện tư duy thuật toán và tham gia thi đấu cuối khóa trên nền tảng HackerRank (Coding Showdown).'
      : 'Bên cạnh kiến thức nền tảng, học viên còn vận dụng tổng hợp những gì đã học để tự tay thiết kế, hoàn thiện và thuyết trình sản phẩm cuối khóa của riêng mình.';
    const learnedFromMindx = topics.length > 0
      ? `Trong khóa học ${curName}${platformHint}, học viên đã được trang bị và thực hành các kiến thức trọng tâm gồm: ${topics.slice(0, 8).join(', ')}. ${learnedClosing}`
      : `Trong khóa học ${curName}${platformHint}, học viên đã được trang bị kiến thức nền tảng vững chắc, rèn luyện tư duy logic và ${isPtb ? 'vận dụng giải quyết các bài toán lập trình trên HackerRank.' : 'vận dụng thực hành để tự tay xây dựng, hoàn thiện sản phẩm cuối khóa.'}`;

    // 2. Những điều MindX muốn đề xuất tới bố mẹ
    const ratingAdviceMap = {
      'Giỏi': isPtb
        ? `Học viên có nền tảng Python, khả năng ghi nhớ cú pháp và tư duy logic rất tốt trong suốt khóa ${curName}. Gia đình có thể khuyến khích con tiếp tục thử sức với các bài toán lập trình nâng cao trên HackerRank để phát huy thế mạnh.`
        : `Học viên có nền tảng và khả năng tiếp thu rất tốt trong suốt khóa ${curName}. Gia đình có thể khuyến khích con tiếp tục mở rộng, sáng tạo thêm tính năng mới cho sản phẩm và thử sức với các bài toán nâng cao hơn.`,
      'Khá': isPtb
        ? `Học viên đã hoàn thành tốt các yêu cầu của khóa ${curName}. Gia đình nên khuyến khích con chủ động ôn tập lại cú pháp Python, luyện giải thêm các bài toán tư duy logic và tự kiểm tra lỗi (debug) đều đặn.`
        : `Học viên đã hoàn thành tốt các yêu cầu của khóa ${curName}. Gia đình nên khuyến khích con chủ động ôn tập lại kiến thức trọng tâm, thực hành đều đặn và rèn thêm sự tự tin khi trình bày ý tưởng sản phẩm.`,
      'Trung bình khá': `Học viên có tinh thần cố gắng và đã hoàn thành khóa ${curName}. Gia đình nên đồng hành nhắc con ôn tập kỹ lại các khái niệm cốt lõi, hoàn thành đầy đủ bài tập thực hành để thao tác vững vàng và nhanh nhẹn hơn.`,
      'Trung bình': `Học viên đã nỗ lực hoàn thành khóa ${curName}. Gia đình nên dành thêm thời gian hỗ trợ con xem lại các bài học nền tảng và luyện tập từng bước nhỏ ở nhà để củng cố kiến thức chắc chắn hơn.`,
      'Yếu': `Học viên cần thêm thời gian để làm quen và củng cố kiến thức nền tảng của khóa ${curName}. Gia đình nên đồng hành sát sao, khích lệ con ôn lại các ví dụ cơ bản và thực hành thường xuyên để tiến bộ vững chắc hơn.`
    };
    const baseSuggestion = ratingAdviceMap[rating] || ratingAdviceMap['Khá'];
    const cleanNote = String(note || '').trim();
    const suggestionsFromMindx = cleanNote
      ? `${baseSuggestion} Ghi chú thêm từ giáo viên trong buổi tổng kết: ${cleanNote}.`
      : baseSuggestion;

    // 3. Định hướng tương lai cho học viên (liên hệ khóa tiếp theo)
    let futureDirection = '';
    const isSemiiToGb = String(currentCourse.code || '').toUpperCase() === 'SEMII' && nextCourse && String(nextCourse.code || '').toUpperCase() === 'GB';
    if (nextCourse && nextCourse.code === '18+') {
      futureDirection = `Sau khi hoàn thành khóa ${curName}, học viên đã sẵn sàng tiến tới ${nextCourse.name}. Ở chặng tiếp theo, học viên sẽ tiếp tục đào sâu kỹ thuật phần mềm chuyên nghiệp, rèn luyện tư duy thiết kế hệ thống và xây dựng các sản phẩm công nghệ thực tế có chiều sâu hơn.`;
    } else if (isSemiiToGb) {
      const nextPlatform = nextCourse.platform ? ` (${nextCourse.platform})` : '';
      const topicsText = nextCourse.topics && nextCourse.topics.length > 0
        ? ` và khám phá các chủ đề làm game thú vị như: ${nextCourse.topics.slice(0, 6).join(', ')}`
        : '';
      futureDirection = `Sau khi hoàn thành trọn vẹn lộ trình Robotics với khóa ${curName}, học viên đã sẵn sàng bước sang chặng học mới về lập trình Game với khóa ${nextCourse.name}${nextPlatform}. Kế thừa nền tảng tư duy logic và thuật toán từ Robotics, học viên sẽ làm quen với công cụ thiết kế trò chơi chuyên nghiệp GameMaker${topicsText}. Từ đó, học viên từng bước tự tay xây dựng các sản phẩm game hoàn chỉnh và mở rộng tư duy lập trình phần mềm.`;
    } else if (nextCourse && nextCourse.topics && nextCourse.topics.length > 0) {
      const nextPlatform = nextCourse.platform ? ` (${nextCourse.platform})` : '';
      futureDirection = `Ở chặng học tiếp theo với khóa ${nextCourse.name}${nextPlatform}, học viên sẽ tiếp tục kế thừa nền tảng từ khóa ${curName} để khám phá các chủ đề nâng cao hơn như: ${nextCourse.topics.slice(0, 6).join(', ')}. Từ đó, học viên từng bước nâng cao tư duy giải quyết vấn đề và khả năng tự xây dựng các dự án công nghệ hoàn chỉnh.`;
    } else if (nextCourse) {
      futureDirection = `Ở chặng học tiếp theo với ${nextCourse.name}, học viên sẽ tiếp tục phát huy nền tảng đã đạt được từ khóa ${curName}: ${nextCourse.overview}`;
    } else {
      futureDirection = `Trong các chặng học tiếp theo tại MindX, học viên sẽ tiếp tục mở rộng kiến thức chuyên sâu, phát triển tư duy công nghệ và rèn luyện kỹ năng xây dựng sản phẩm thực tế ngày càng hoàn thiện hơn.`;
    }

    return {
      learnedFromMindx,
      suggestionsFromMindx,
      futureDirection
    };
  }
}

export const curriculumService = new CurriculumService();
