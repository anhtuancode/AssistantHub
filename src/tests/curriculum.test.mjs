import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const visibilityUrl = pathToFileURL(path.join(ROOT, 'js/services/classVisibility.js')).href;
// 19. PREB Curriculum Test 1 — 14/14 sessions & class code extraction
test('PREB Curriculum: loads all 14/14 sessions and auto-detects PREB from class codes', async () => {
  const store = {};
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  };
  global.fetch = async (url) => {
    const cleanPath = url.replace(/^\.\//, '');
    const fullPath = path.join(ROOT, cleanPath);
    if (!fs.existsSync(fullPath)) {
      return { ok: false, status: 404 };
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(content)
    };
  };

  const rawCurriculum = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
  const currUrl = `data:text/javascript;base64,${Buffer.from(rawCurriculum, 'utf8').toString('base64')}`;
  const { CurriculumService } = await import(currUrl);
  const service = new CurriculumService('./data/curriculum');

  // Auto-detect PREB from various class codes
  assert.strictEqual(service.extractCourseCode('PVT-ROB-PREB05'), 'PREB');
  assert.strictEqual(service.extractCourseCode('PVT-ROB-PREB01'), 'PREB');
  assert.strictEqual(service.extractCourseCode('PREB12'), 'PREB');

  const prebData = await service.getMergedCourseData('PREB');
  assert.ok(prebData, 'PREB data should be loaded');
  assert.strictEqual(prebData.sessions.length, 14, 'PREB must have 14 sessions');
  for (let i = 1; i <= 14; i++) {
    const s = prebData.sessions.find(x => x.sessionNumber === i);
    assert.ok(s, `Missing session ${i}`);
    assert.ok(s.title && s.title.trim().length > 0, `Session ${i} missing title`);
    assert.ok(s.summary && s.summary.trim().length > 0, `Session ${i} missing summary`);
    assert.ok(Array.isArray(s.objectives) && s.objectives.length > 0, `Session ${i} missing objectives`);
  }

  // Verify all 12 first sessions of PREB have official docs.google.com/presentation/d/ slide URLs without trailing junk
  const expectedPrebSlides = {
    1: 'https://docs.google.com/presentation/d/1b3ergNl3Cw4H8ZKmppkd6KbNyf8xenzz/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    2: 'https://docs.google.com/presentation/d/1OgbI98eWMS1ckoX0x6wvWabq3IZ6VDfE/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    3: 'https://docs.google.com/presentation/d/1bKb4shzsnx-i2zDBhIqqcf_55FVLxJ5H/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    4: 'https://docs.google.com/presentation/d/17Mt4npZUyqZkGO54k7YjDOZ9IC99n2s1/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    5: 'https://docs.google.com/presentation/d/1q1R6x5_oYDqCyYaLRSI3Xrl72sKu38Uq/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    6: 'https://docs.google.com/presentation/d/1320eKpDvGCrlgZQs_dQvU3WeTVgwjmCy/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    7: 'https://docs.google.com/presentation/d/12lke974DzxV3c0-E0uym7RWrwz0Hx2Kv/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    8: 'https://docs.google.com/presentation/d/1uqR-yDptAWbYmhSp6nNkZIYxDr5AsFZ8/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    9: 'https://docs.google.com/presentation/d/1i1DO99n5_lII_V_4Q4rEqxbYIOdp11Xj/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    10: 'https://docs.google.com/presentation/d/1Irz2firrgClnqsK5SCkRVkoaSJVQ8tca/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    11: 'https://docs.google.com/presentation/d/1gZix23zDFNT4vS8BGdXP64CJ0AAXy-2t/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    12: 'https://docs.google.com/presentation/d/10WdXGrkU4LQLGZOvDZM0nbh5MrVFzH0K/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true'
  };
  assert.strictEqual(prebData.slideFolderUrl, 'https://drive.google.com/drive/folders/1gT_JMi6OGl28QShozGbsW-RrgBBKE2vO');
  for (let i = 1; i <= 12; i++) {
    const s = prebData.sessions.find(x => x.sessionNumber === i);
    assert.strictEqual(s.slideUrl, expectedPrebSlides[i], `PREB Session ${i} slideUrl mismatch`);
    assert.ok(s.slideUrl.startsWith('https://docs.google.com/presentation/d/'));
    assert.ok(s.slideUrl.endsWith('&sd=true'));
  }

  // Verify Tab Học viên summary lookup via classCode
  const summaryRes = await service.getSessionSummary({ classCode: 'PVT-ROB-PREB05', session: 1 });
  assert.strictEqual(summaryRes.courseCode, 'PREB');
  assert.strictEqual(summaryRes.sessionNumber, 1);
  assert.ok(summaryRes.formattedSummary.includes('Buổi 1: Bệ phóng tên lửa.'));
  assert.ok(summaryRes.formattedSummary.includes('VEX GO Kit'));
});

// 20. PREB Curriculum Test 2 — Zalo report for sessions 1, 3, 12, 13 & dynamic teacherName
test('PREB Zalo Report: sessions 1, 3, 12, 13 have all Slide/Doc links and dynamic teacherName (no Quang Thường)', async () => {
  const store = {
    mindx_lms_config: JSON.stringify({ name: 'Trần Minh Khang' })
  };
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  };
  global.document = {
    getElementById: () => null
  };

  const rawCurriculum = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
  const currUrl = `data:text/javascript;base64,${Buffer.from(rawCurriculum, 'utf8').toString('base64')}`;
  const rawToast = fs.readFileSync(path.join(ROOT, 'js/services/toast.js'), 'utf8');
  const toastUrl = `data:text/javascript;base64,${Buffer.from(rawToast, 'utf8').toString('base64')}`;

  const rawZalo = fs.readFileSync(path.join(ROOT, 'js/tabs/zalo.js'), 'utf8').replace('../services/classVisibility.js', visibilityUrl)
    .replace("from '../services/curriculum.js'", `from '${currUrl}'`)
    .replace("from '../services/toast.js'", `from '${toastUrl}'`);
  const zaloUrl = `data:text/javascript;base64,${Buffer.from(rawZalo, 'utf8').toString('base64')}`;
  const { buildZaloReportContent } = await import(zaloUrl);

  const prebJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/curriculum/PREB.json'), 'utf8'));
  const sessionsArr = Object.values(prebJson.sessions);
  const courseObj = { ...prebJson, sessions: sessionsArr };

  const checkSession = (num, expectedLinks, extraAssertions) => {
    const sessionData = sessionsArr.find(s => s.sessionNumber === num);
    const { richHtml, plainText } = buildZaloReportContent({
      courseCode: 'PREB',
      sessionNum: num,
      teacherName: '', // Should dynamically pick up 'Trần Minh Khang' from Cấu hình
      classCode: 'PVT-ROB-PREB05',
      course: courseObj,
      sessionData
    });

    assert.strictEqual(plainText.includes('Quang Thường'), false, `Session ${num} plainText must not hardcode Quang Thường`);
    assert.strictEqual(richHtml.includes('Quang Thường'), false, `Session ${num} richHtml must not hardcode Quang Thường`);
    assert.ok(plainText.includes('Trần Minh Khang'), `Session ${num} must use dynamic teacherName from Cấu hình`);
    assert.ok(plainText.includes('PVT-ROB-PREB05'), `Session ${num} must include classCode`);

    for (const link of expectedLinks) {
      assert.ok(plainText.includes(link), `Session ${num} plainText missing link: ${link}`);
      assert.ok(richHtml.includes(link.replace(/&/g, '&amp;')), `Session ${num} richHtml missing link: ${link}`);
    }
    if (extraAssertions) extraAssertions({ richHtml, plainText });
  };

  // Buổi 1
  checkSession(1, [
    'https://docs.google.com/presentation/d/1b3ergNl3Cw4H8ZKmppkd6KbNyf8xenzz/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    'https://docs.google.com/document/d/128jE81vrOxp9GFllW0UPq_dK3wjyZ12Y/edit'
  ], ({ plainText }) => {
    assert.ok(plainText.includes('Dấu ấn sao Hỏa'));
  });

  // Buổi 3 (including parent conversation prompts)
  checkSession(3, [
    'https://docs.google.com/presentation/d/1bKb4shzsnx-i2zDBhIqqcf_55FVLxJ5H/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    'https://drive.google.com/file/d/1wpc4bWEV84Opk1Vnmk3LAhSRDZ41kdiV/view'
  ], ({ plainText }) => {
    assert.ok(plainText.includes('GỢI Ý BA MẸ TRÒ CHUYỆN CÙNG CON'));
    assert.ok(plainText.includes('bề mặt Sao Hỏa có gì đặc biệt'));
  });

  // Buổi 12
  checkSession(12, [
    'https://docs.google.com/presentation/d/10WdXGrkU4LQLGZOvDZM0nbh5MrVFzH0K/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    'https://docs.google.com/document/d/19XeTiGp4mVjTECy4yYIo0wc9dKmC7GmD/edit?usp=sharing&ouid=111038164751870348560&rtpof=true&sd=true',
    'https://www.canva.com/design/DAG8U-o52U8/HnTOqovtVM1XW44r9bV-XQ/edit?utm_content=DAG8U-o52U8&utm_campaign=designshare&utm_medium=link2&utm_source=sharebutton'
  ]);

  // Buổi 13
  checkSession(13, [
    'https://www.canva.com/design/DAGUoXyaa2s/wMyF14hYbVXqYoRYffe6OQ/edit?utm_content=DAGUoXyaa2s&utm_campaign=designshare&utm_medium=link2&utm_source=sharebutton',
    'https://canva.link/fv8qli46cgresec',
    'https://canva.link/rve6x45weaol44q'
  ]);
});

// 21. PREA Curriculum Test 1 — 14/14 sessions & class code extraction
test('PREA Curriculum: loads all 14/14 sessions and auto-detects PREA from class codes', async () => {
  const store = {};
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  };
  global.fetch = async (url) => {
    const cleanPath = url.replace(/^\.\//, '');
    const fullPath = path.join(ROOT, cleanPath);
    if (!fs.existsSync(fullPath)) {
      return { ok: false, status: 404 };
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(content)
    };
  };

  const rawCurriculum = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
  const currUrl = `data:text/javascript;base64,${Buffer.from(rawCurriculum, 'utf8').toString('base64')}`;
  const { CurriculumService } = await import(currUrl);
  const service = new CurriculumService('./data/curriculum');

  assert.strictEqual(service.extractCourseCode('PVT-ROB-PREA03'), 'PREA');
  assert.strictEqual(service.extractCourseCode('PVT-ROB-PREA01'), 'PREA');
  assert.strictEqual(service.extractCourseCode('TK-ROB-PREA12'), 'PREA');

  const preaData = await service.getMergedCourseData('PREA');
  assert.ok(preaData, 'PREA data should be loaded');
  assert.strictEqual(preaData.sessions.length, 14, 'PREA must have 14 sessions');
  for (let i = 1; i <= 14; i++) {
    const s = preaData.sessions.find(x => x.sessionNumber === i);
    assert.ok(s, `Missing PREA session ${i}`);
    assert.ok(s.title && s.title.trim().length > 0, `PREA Session ${i} missing title`);
    assert.ok(s.summary && s.summary.trim().length > 0, `PREA Session ${i} missing summary`);
    assert.ok(Array.isArray(s.objectives) && s.objectives.length > 0, `PREA Session ${i} missing objectives`);
  }

  const summaryRes = await service.getSessionSummary({ classCode: 'PVT-ROB-PREA03', session: 2 });
  assert.strictEqual(summaryRes.courseCode, 'PREA');
  assert.strictEqual(summaryRes.sessionNumber, 2);
  assert.ok(summaryRes.formattedSummary.includes('Buổi 2: Cánh cổng thần kỳ.'));
});

// 22. PREA Curriculum Test 2 — Zalo report for sessions 2, 3, 5, 13 & dynamic teacherName
test('PREA Zalo Report: sessions 2, 3, 5, 13 have all Slide/Doc links and dynamic teacherName (no Quang Thường)', async () => {
  const store = {
    mindx_lms_config: JSON.stringify({ name: 'Nguyễn Minh Quân' })
  };
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  };
  global.document = {
    getElementById: () => null
  };

  const rawCurriculum = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
  const currUrl = `data:text/javascript;base64,${Buffer.from(rawCurriculum, 'utf8').toString('base64')}`;
  const rawToast = fs.readFileSync(path.join(ROOT, 'js/services/toast.js'), 'utf8');
  const toastUrl = `data:text/javascript;base64,${Buffer.from(rawToast, 'utf8').toString('base64')}`;

  const rawZalo = fs.readFileSync(path.join(ROOT, 'js/tabs/zalo.js'), 'utf8').replace('../services/classVisibility.js', visibilityUrl)
    .replace("from '../services/curriculum.js'", `from '${currUrl}'`)
    .replace("from '../services/toast.js'", `from '${toastUrl}'`);
  const zaloUrl = `data:text/javascript;base64,${Buffer.from(rawZalo, 'utf8').toString('base64')}`;
  const { buildZaloReportContent } = await import(zaloUrl);

  const preaJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/curriculum/PREA.json'), 'utf8'));
  const sessionsArr = Object.values(preaJson.sessions);
  const courseObj = { ...preaJson, sessions: sessionsArr };

  const checkSession = (num, expectedLinks, extraAssertions) => {
    const sessionData = sessionsArr.find(s => s.sessionNumber === num);
    const { richHtml, plainText } = buildZaloReportContent({
      courseCode: 'PREA',
      sessionNum: num,
      teacherName: '',
      classCode: 'PVT-ROB-PREA03',
      course: courseObj,
      sessionData
    });

    assert.strictEqual(plainText.includes('Quang Thường'), false, `PREA Session ${num} plainText must not hardcode Quang Thường`);
    assert.strictEqual(richHtml.includes('Quang Thường'), false, `PREA Session ${num} richHtml must not hardcode Quang Thường`);
    assert.ok(plainText.includes('Nguyễn Minh Quân'), `PREA Session ${num} must use dynamic teacherName`);
    assert.ok(plainText.includes('PVT-ROB-PREA03'), `PREA Session ${num} must include classCode`);

    for (const link of expectedLinks) {
      assert.ok(plainText.includes(link), `PREA Session ${num} plainText missing link: ${link}`);
      assert.ok(richHtml.includes(link.replace(/&/g, '&amp;')), `PREA Session ${num} richHtml missing link: ${link}`);
    }
    if (extraAssertions) extraAssertions({ richHtml, plainText });
  };

  // Buổi 2 (Slide, Doc, 3 parent questions)
  checkSession(2, [
    'https://drive.google.com/file/d/1sitII8Fh8MlS9RG91vYpcmtgiIcXdYfV/view',
    'https://drive.google.com/file/d/1V8f91Fr5qba2LUE3E4WF7nvdSXtmEcV8/view'
  ], ({ plainText }) => {
    assert.ok(plainText.includes('GỢI Ý BA MẸ TRÒ CHUYỆN CÙNG CON'));
    assert.ok(plainText.includes('Cánh cổng thần kỳ'));
  });

  // Buổi 3 (2 Slide links + 1 Doc link)
  checkSession(3, [
    'https://drive.google.com/file/d/1ZZuw2-e4JM4LJCtsPRlPEKEStnTIyH1n/view',
    'https://drive.google.com/file/d/1wpc4bWEV84Opk1Vnmk3LAhSRDZ41kdiV/view',
    'https://drive.google.com/file/d/1myk5NYwfcJNduvvwR3ESY9xE2Cr48G8V/view'
  ]);

  // Buổi 5 (2 Slide links + 1 Doc link)
  checkSession(5, [
    'https://docs.google.com/presentation/d/1lttcKve_wP-wi3M1YkCbdLUWa4hjWQUo/edit?rtpof=true',
    'https://docs.google.com/presentation/d/1Ih3aj1JJeSk-zQYeOaarE0jrOkZgAd6B/edit?slide=id.p11#slide=id.p11',
    'https://docs.google.com/document/d/106K__J3TmPSmDni4Aj_DfWqns0B1nbAi/edit?usp=sharing&ouid=111038164751870348560&rtpof=true&sd=true'
  ]);

  // Buổi 13 (Doc + Canva thuyết trình)
  checkSession(13, [
    'https://drive.google.com/file/d/1H19wZjiF6W0pKmn3shTempMsjn60NUP4/view?usp=sharing',
    'https://www.canva.com/design/DAGuQ3Red5g/HM7POidOqFBH4kl_tD30PA/edit?utm_content=DAGuQ3Red5g&utm_campaign=designshare&utm_medium=link2&utm_source=sharebutton'
  ]);
});

// 23. PREI Curriculum Test 1 — 14/14 sessions & class code extraction
test('PREI Curriculum: loads all 14/14 sessions and auto-detects PREI from class codes', async () => {
  const store = {};
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  };
  global.fetch = async (url) => {
    const cleanPath = url.replace(/^\.\//, '');
    const fullPath = path.join(ROOT, cleanPath);
    if (!fs.existsSync(fullPath)) {
      return { ok: false, status: 404 };
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(content)
    };
  };

  const rawCurriculum = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
  const currUrl = `data:text/javascript;base64,${Buffer.from(rawCurriculum, 'utf8').toString('base64')}`;
  const { CurriculumService } = await import(currUrl);
  const service = new CurriculumService('./data/curriculum');

  assert.strictEqual(service.extractCourseCode('PVT-ROB-PREI02'), 'PREI');
  assert.strictEqual(service.extractCourseCode('PVT-ROB-PREI01'), 'PREI');
  assert.strictEqual(service.extractCourseCode('TK-ROB-PREI08'), 'PREI');

  const preiData = await service.getMergedCourseData('PREI');
  assert.ok(preiData, 'PREI data should be loaded');
  assert.strictEqual(preiData.sessions.length, 14, 'PREI must have 14 sessions');
  for (let i = 1; i <= 14; i++) {
    const s = preiData.sessions.find(x => x.sessionNumber === i);
    assert.ok(s, `Missing PREI session ${i}`);
    assert.ok(s.title && s.title.trim().length > 0, `PREI Session ${i} missing title`);
    assert.ok(s.summary && s.summary.trim().length > 0, `PREI Session ${i} missing summary`);
    assert.ok(Array.isArray(s.objectives) && s.objectives.length > 0, `PREI Session ${i} missing objectives`);
  }

  const summaryRes = await service.getSessionSummary({ classCode: 'PVT-ROB-PREI02', session: 1 });
  assert.strictEqual(summaryRes.courseCode, 'PREI');
  assert.strictEqual(summaryRes.sessionNumber, 1);
  assert.ok(summaryRes.formattedSummary.includes('Buổi 1: Hội chợ việc làm dành cho Robot.'));
});

// 24. PREI Curriculum Test 2 — Zalo report for sessions 6, 7, 10, 12, 13 & dynamic teacherName
test('PREI Zalo Report: sessions 6, 7, 10, 12, 13 have all Slide/Doc/Canva links and dynamic teacherName (no Quang Thường)', async () => {
  const store = {
    mindx_lms_config: JSON.stringify({ name: 'Lê Hoàng Nam' })
  };
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  };
  global.document = {
    getElementById: () => null
  };

  const rawCurriculum = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
  const currUrl = `data:text/javascript;base64,${Buffer.from(rawCurriculum, 'utf8').toString('base64')}`;
  const rawToast = fs.readFileSync(path.join(ROOT, 'js/services/toast.js'), 'utf8');
  const toastUrl = `data:text/javascript;base64,${Buffer.from(rawToast, 'utf8').toString('base64')}`;

  const rawZalo = fs.readFileSync(path.join(ROOT, 'js/tabs/zalo.js'), 'utf8').replace('../services/classVisibility.js', visibilityUrl)
    .replace("from '../services/curriculum.js'", `from '${currUrl}'`)
    .replace("from '../services/toast.js'", `from '${toastUrl}'`);
  const zaloUrl = `data:text/javascript;base64,${Buffer.from(rawZalo, 'utf8').toString('base64')}`;
  const { buildZaloReportContent } = await import(zaloUrl);

  const preiJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/curriculum/PREI.json'), 'utf8'));
  const sessionsArr = Object.values(preiJson.sessions);
  const courseObj = { ...preiJson, sessions: sessionsArr };

  const checkSession = (num, expectedLinks) => {
    const sessionData = sessionsArr.find(s => s.sessionNumber === num);
    const { richHtml, plainText } = buildZaloReportContent({
      courseCode: 'PREI',
      sessionNum: num,
      teacherName: '',
      classCode: 'PVT-ROB-PREI02',
      course: courseObj,
      sessionData
    });

    assert.strictEqual(plainText.includes('Quang Thường'), false, `PREI Session ${num} plainText must not hardcode Quang Thường`);
    assert.strictEqual(richHtml.includes('Quang Thường'), false, `PREI Session ${num} richHtml must not hardcode Quang Thường`);
    assert.ok(plainText.includes('Lê Hoàng Nam'), `PREI Session ${num} must use dynamic teacherName`);
    assert.ok(plainText.includes('PVT-ROB-PREI02'), `PREI Session ${num} must include classCode`);

    for (const link of expectedLinks) {
      assert.ok(plainText.includes(link), `PREI Session ${num} plainText missing link: ${link}`);
      assert.ok(richHtml.includes(link.replace(/&/g, '&amp;')), `PREI Session ${num} richHtml missing link: ${link}`);
    }
  };

  // Buổi 6
  checkSession(6, [
    'https://drive.google.com/file/d/1Ubwu-CZbHL7jv270q8uev1XgnncnN6qJ/view',
    'https://docs.google.com/document/d/1KFfaluIJG7LXktgV-7d-QdAPSgRS3J7JQmP0Qv0uwuk/edit?usp=sharing'
  ]);

  // Buổi 7
  checkSession(7, [
    'https://drive.google.com/file/d/1nNktYlYPoISfNr8nvKcQTcuFAYyJGvGb/view',
    'https://docs.google.com/document/d/1uB3D24jLgnTs7QIxNT3R7gxAPJ_4B4-nLcDZKaHSMhU/edit?usp=sharing'
  ]);

  // Buổi 10
  checkSession(10, [
    'https://drive.google.com/file/d/1CpWmXsTNzAYELZr65R14DmwH_QtiQD59/view',
    'https://docs.google.com/document/d/1heRUkdgVKDyg7gqWE7JkS1BpKeUaBjO1eAJnZ2NtqKI/edit?usp=sharing'
  ]);

  // Buổi 12
  checkSession(12, [
    'https://drive.google.com/file/d/1rc7izjuIVl-ZpjLZqMcuTO5Vqt4RQCUZ/view',
    'https://docs.google.com/document/d/1-hDdgUAZFU5iW-R2hts2NE19y2I46JBFUMu8O8nkiUY/edit?usp=sharing'
  ]);

  // Buổi 13 (3 links: Tài liệu ôn tập kiến thức + Đáp án BGK + Tài liệu ôn tập thuyết trình)
  checkSession(13, [
    'https://drive.google.com/file/d/1H19wZjiF6W0pKmn3shTempMsjn60NUP4/view?usp=sharing',
    'https://www.canva.com/design/DAHCxGoi9Q0/IuTN3hKfABxw1ZNRpmW1Ew/edit?utm_content=DAHCxGoi9Q0&utm_campaign=designshare&utm_medium=link2&utm_source=sharebutton',
    'https://www.canva.com/design/DAHCxPkH_7U/4RnptsLX4BH5icFb3up7iQ/edit?utm_content=DAHCxPkH_7U&utm_campaign=designshare&utm_medium=link2&utm_source=sharebutton'
  ]);
});

// 25. ARMB Curriculum Test — 14/14 sessions, class code extraction & official slide URLs
test('ARMB Curriculum: auto-detects ARMB from class code and has all 14 official slide URLs', async () => {
  const store = {};
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  };
  global.fetch = async (url) => {
    const cleanPath = url.replace(/^\.\//, '');
    const fullPath = path.join(ROOT, cleanPath);
    if (!fs.existsSync(fullPath)) {
      return { ok: false, status: 404 };
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(content)
    };
  };

  const rawCurriculum = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
  const currUrl = `data:text/javascript;base64,${Buffer.from(rawCurriculum, 'utf8').toString('base64')}`;
  const { CurriculumService } = await import(currUrl);
  const service = new CurriculumService('./data/curriculum');

  assert.strictEqual(service.extractCourseCode('PVT-ROB-ARMB02'), 'ARMB');
  assert.strictEqual(service.extractCourseCode('PVT-ROB-ARMB01'), 'ARMB');
  assert.strictEqual(service.extractCourseCode('TK-ROB-ARMB05'), 'ARMB');

  const armbData = await service.getMergedCourseData('ARMB');
  assert.ok(armbData, 'ARMB data should be loaded');
  assert.strictEqual(armbData.sessions.length, 14, 'ARMB must have 14 sessions');

  const expectedArmbSlides = {
    1: 'https://drive.google.com/file/d/1uRYIb3JIehtb8wOOnCq6Jd3D5-wJSZS4/view',
    2: 'https://drive.google.com/file/d/1AqlTxIDeW_J0BoSnhcDveHvxqgfl8HyU/view',
    3: 'https://drive.google.com/file/d/1BK3xDIDbuylMEnybMxQ-CIE_xF7egdHn/view',
    4: 'https://drive.google.com/file/d/1oDGk7aujcWtWb1KDPDZCK44c8RHaobw-/view',
    5: 'https://docs.google.com/presentation/d/1e2CCh3jg7pK8eagePuvyLB732hQRH0in/edit#slide=id.p3',
    6: 'https://docs.google.com/presentation/d/1gFEEiBSDrHfebiYvdh7Mo7pZNKUIWxAktrdj0LNmKM0/edit#slide=id.p2',
    7: 'https://drive.google.com/file/d/1UMeHD3tV8qwK3jqf820NPAF-MvalD85K/view',
    8: 'https://drive.google.com/file/d/1t9ONCYf1d7qvv48LVF455MuYQR4Bz1MB/view',
    9: 'https://drive.google.com/file/d/16IsRmKpdFHtySQFGo2umbisBT3JpEKJv/view',
    10: 'https://drive.google.com/file/d/17efAukao2RCvRPw0pIAHfsmsdoHplICs/view',
    11: 'https://drive.google.com/file/d/16xye9E8uVlNkk_eZay3DIEAHK1jXataB/view',
    12: 'https://drive.google.com/file/d/1-IQaXb0RVlydHnabp90jUbM7PryySF_a/view',
    13: 'https://drive.google.com/file/d/1dM3_4vn80jS6sMiJV9wvDOvO9eBUYVBK/view',
    14: 'https://docs.google.com/presentation/d/1PO_rpYDPOljiMq4wpU-VEOFLOfL0lJvn/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true'
  };

  for (let i = 1; i <= 14; i++) {
    const s = armbData.sessions.find(x => x.sessionNumber === i);
    assert.ok(s, `Missing ARMB session ${i}`);
    assert.strictEqual(s.slideUrl, expectedArmbSlides[i], `ARMB Session ${i} slideUrl mismatch`);
    assert.ok(s.slideUrl.startsWith('https://'), `ARMB Session ${i} slideUrl must be https`);
    if (i <= 13) {
      assert.ok(s.reviewDocUrl && s.reviewDocUrl.startsWith('https://drive.google.com/file/d/'), `ARMB Session ${i} must have reviewDocUrl`);
    }
    assert.ok(s.nextLesson && s.nextLesson.trim().length > 0, `ARMB Session ${i} must have nextLesson`);
  }

  const s7 = armbData.sessions.find(x => x.sessionNumber === 7);
  const s11 = armbData.sessions.find(x => x.sessionNumber === 11);
  const s13 = armbData.sessions.find(x => x.sessionNumber === 13);
  assert.strictEqual(s7.parentQuestions.length, 4, 'ARMB Session 7 must have 4 parentQuestions');
  assert.strictEqual(s11.parentQuestions.length, 5, 'ARMB Session 11 must have 5 parentQuestions');
  assert.strictEqual(s13.extraLinks.length, 2, 'ARMB Session 13 must have 2 Canva extraLinks');
  assert.ok(s13.builds.length === 3, 'ARMB Session 13 must preserve 3 build guides');
  const rawArmb = fs.readFileSync(path.join(ROOT, 'data/curriculum/ARMB.json'), 'utf8');
  assert.ok(!rawArmb.includes('Quang Thường'), 'ARMB.json must not hardcode teacher name');
});

// 26. ARMI Curriculum Test — 14/14 sessions, class code extraction & official slide URLs (1-13)
test('ARMI Curriculum: auto-detects ARMI from class code and has 14 sessions with official slide URLs (1-13)', async () => {
  const store = {};
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  };
  global.fetch = async (url) => {
    const cleanPath = url.replace(/^\.\//, '');
    const fullPath = path.join(ROOT, cleanPath);
    if (!fs.existsSync(fullPath)) {
      return { ok: false, status: 404 };
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(content)
    };
  };

  const rawCurriculum = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
  const currUrl = `data:text/javascript;base64,${Buffer.from(rawCurriculum, 'utf8').toString('base64')}`;
  const { CurriculumService } = await import(currUrl);
  const service = new CurriculumService('./data/curriculum');

  assert.strictEqual(service.extractCourseCode('PVT-ROB-ARMI02'), 'ARMI');
  assert.strictEqual(service.extractCourseCode('PVT-ROB-ARMI01'), 'ARMI');
  assert.strictEqual(service.extractCourseCode('TK-ROB-ARMI05'), 'ARMI');

  const armiData = await service.getMergedCourseData('ARMI');
  assert.ok(armiData, 'ARMI data should be loaded');
  assert.strictEqual(armiData.sessions.length, 14, 'ARMI must have 14 sessions');

  const expectedArmiSlides = {
    1: 'https://docs.google.com/presentation/d/1EP5YQJFvAjZEE3u0yxUelZzaLUTLEFCT/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    2: 'https://docs.google.com/presentation/d/1fd49Wsea-msOE-Qzp_OU_dxPV4aLMFGx/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    3: 'https://docs.google.com/presentation/d/15jF3KNorg9XhcODNcivYooO3zAYnJWc7/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    4: 'https://docs.google.com/presentation/d/1iPL08QDkgQcU8EcKSAZuQyOtet8oQ_ty/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    5: 'https://docs.google.com/presentation/d/1WsNzAdPwgeTi0PvknZD82FCP4i_Hl0zh/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    6: 'https://docs.google.com/presentation/d/19d6AE7cFZlkVCKzGrWpcIN02w0sJSXb2/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    7: 'https://docs.google.com/presentation/d/1hW2GFfVk14gRUPhcKt9EVLXG0n9Pq7Zx/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    8: 'https://docs.google.com/presentation/d/1elbGMwwnS0uhNDgwYfiOzhLr8766uDhA/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    9: 'https://docs.google.com/presentation/d/1DCHbOylZkhMjw5jVflKZmZJ5BFTPqPLF/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    10: 'https://docs.google.com/presentation/d/1tInt0dczA7bWpUsfqeDi8YS2S62I9LEI/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    11: 'https://docs.google.com/presentation/d/1iTDo7Lv8QrPSsvE2EGhjeMgZaFOkryZg/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    12: 'https://docs.google.com/presentation/d/1b6E-lhaYXfGIIQ4YIlOsz6E8ooAeGYZh/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    13: 'https://docs.google.com/presentation/d/1snejwFjqijfrLyJ0qG56R6jwYmy2TqzP/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true'
  };

  for (let i = 1; i <= 13; i++) {
    const s = armiData.sessions.find(x => x.sessionNumber === i);
    assert.ok(s, `Missing ARMI session ${i}`);
    assert.strictEqual(s.slideUrl, expectedArmiSlides[i], `ARMI Session ${i} slideUrl mismatch`);
    assert.ok(s.slideUrl.startsWith('https://docs.google.com/presentation/d/'));
    assert.ok(s.slideUrl.endsWith('&sd=true'));
  }

  const s14 = armiData.sessions.find(x => x.sessionNumber === 14);
  assert.ok(s14, 'Missing ARMI session 14');
  assert.strictEqual(s14.slideUrl, '');
});

// 27. ARMA Curriculum Test — 14/14 sessions, class code extraction & official slide URLs (1-12)
test('ARMA Curriculum: auto-detects ARMA from class code and has 14 sessions with official slide URLs (1-12)', async () => {
  const store = {};
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  };
  global.fetch = async (url) => {
    const cleanPath = url.replace(/^\.\//, '');
    const fullPath = path.join(ROOT, cleanPath);
    if (!fs.existsSync(fullPath)) {
      return { ok: false, status: 404 };
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(content)
    };
  };

  const rawCurriculum = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
  const currUrl = `data:text/javascript;base64,${Buffer.from(rawCurriculum, 'utf8').toString('base64')}`;
  const { CurriculumService } = await import(currUrl);
  const service = new CurriculumService('./data/curriculum');

  assert.strictEqual(service.extractCourseCode('PVT-ROB-ARMA02'), 'ARMA');
  assert.strictEqual(service.extractCourseCode('PVT-ROB-ARMA01'), 'ARMA');
  assert.strictEqual(service.extractCourseCode('TK-ROB-ARMA05'), 'ARMA');

  const armaData = await service.getMergedCourseData('ARMA');
  assert.ok(armaData, 'ARMA data should be loaded');
  assert.strictEqual(armaData.sessions.length, 14, 'ARMA must have 14 sessions');

  const expectedArmaSlides = {
    1: 'https://docs.google.com/presentation/d/1h89IOyPCo4FSDIwqbj1UyoTyyyxFy2_T/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    2: 'https://docs.google.com/presentation/d/1qKn--eumiEBH77xBzebXLuiVx37DRRzV/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    3: 'https://docs.google.com/presentation/d/1vcs2-fGzFDqFBHT2ZF10CtdHTmbhdS2g/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    4: 'https://docs.google.com/presentation/d/1VrtLb6XD811RU5xSJsORXpX4ZyR1WbZa/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    5: 'https://docs.google.com/presentation/d/1mC2fS_dxIb5Jl9UHHZP7ITpdvnKUxfW0/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    6: 'https://docs.google.com/presentation/d/1DnThP36PoR03-MWvofV98zCcC3AaZqWv/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    7: 'https://docs.google.com/presentation/d/1G2eQ08jWymFIqEmYE94aEImVDvhQhKJd/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    8: 'https://docs.google.com/presentation/d/1JZz5nYlOXRyGa0Zxfg-oPP0r0IEsoiGi/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    9: 'https://docs.google.com/presentation/d/1o2ObKgq4Ef_MHMiCFqiqYefG6lDI2v0m/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    10: 'https://docs.google.com/presentation/d/16MI7akEzi9Pb-XiQQsEJ8Gj7yKEYuVSy/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    11: 'https://docs.google.com/presentation/d/1cJ9pHNrnevIOF6laT6KwAEsKyTmf3kJv/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true',
    12: 'https://docs.google.com/presentation/d/1HfEwx2myZboErYR_PpB7ZXoTOmOrafBu/edit?usp=drivesdk&ouid=101545815412274045929&rtpof=true&sd=true'
  };

  for (let i = 1; i <= 12; i++) {
    const s = armaData.sessions.find(x => x.sessionNumber === i);
    assert.ok(s, `Missing ARMA session ${i}`);
    assert.strictEqual(s.slideUrl, expectedArmaSlides[i], `ARMA Session ${i} slideUrl mismatch`);
    assert.ok(s.slideUrl.startsWith('https://docs.google.com/presentation/d/'));
    assert.ok(s.slideUrl.endsWith('&sd=true'));
  }

  const s13 = armaData.sessions.find(x => x.sessionNumber === 13);
  const s14 = armaData.sessions.find(x => x.sessionNumber === 14);
  assert.ok(s13 && s14, 'Missing ARMA session 13 or 14');
  assert.strictEqual(s13.slideUrl, '');
  assert.strictEqual(s14.slideUrl, '');
});

// 28. Curriculum Bento Grid UI & CSP check
test('Curriculum Tab Bento Grid: no Zalo/Copy/EditSlide/counts, has 3 actions (Slide, Build, QR), and 0 inline events', async () => {
  const htmlContent = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const currTabJs = fs.readFileSync(path.join(ROOT, 'js/tabs/curriculum.js'), 'utf8');

  // Extract #tab-curriculum section from index.html
  const startIdx = htmlContent.indexOf('<section id="tab-curriculum"');
  const endIdx = htmlContent.indexOf('</section>', startIdx);
  const currHtml = htmlContent.slice(startIdx, endIdx);

  assert.strictEqual(currHtml.includes('(9 khóa)'), false, 'index.html must not contain (9 khóa)');
  assert.strictEqual(currHtml.includes('(15 khóa)'), false, 'index.html must not contain (15 khóa)');
  assert.strictEqual(currTabJs.includes('Báo bài Zalo'), false, 'curriculum.js must not contain Báo bài Zalo');
  assert.strictEqual(currTabJs.includes('Copy Tóm tắt'), false, 'curriculum.js must not contain Copy Tóm tắt');
  assert.strictEqual(currTabJs.includes('btn-slide-edit-inline'), false, 'curriculum.js must not contain slide edit pencil');
  assert.strictEqual(/\bon(click|change)\s*=\s*["']/i.test(currTabJs), false, 'curriculum.js must have 0 inline events');
  assert.strictEqual(/\bon(click|change)\s*=\s*["']/i.test(currHtml), false, 'curriculum HTML must have 0 inline events');

  // Verify 3 actions in curriculum.js card template
  assert.ok(currTabJs.includes('Mở Slide'));
  assert.ok(currTabJs.includes('Link lắp ráp'));
  assert.ok(currTabJs.includes('Mã QR'));
  assert.ok(currHtml.includes('sessions-bento-grid'));
});

// 29. QR Code Generator & Build-only Modal + Short URL fallback
test('Curriculum QR Modal: generates 240x240 SVG offline for buildUrl and handles Short URL caching/fallback', async () => {
  const rawQr = fs.readFileSync(path.join(ROOT, 'js/services/qrGenerator.js'), 'utf8');
  const qrUrl = `data:text/javascript;base64,${Buffer.from(rawQr, 'utf8').toString('base64')}`;
  const { generateQrSvg } = await import(qrUrl);

  const sampleBuild = 'https://drive.google.com/file/d/1wpc4bWEV84Opk1Vnmk3LAhSRDZ41kdiV/view';

  const svg1 = generateQrSvg(sampleBuild, 240);
  assert.ok(svg1.startsWith('<svg ') && svg1.includes('width="240"') && svg1.includes('height="240"'));
  assert.ok(svg1.includes('<path d="M'));

  // Mock DOM for openQrModal
  const elements = {};
  const makeEl = (id) => {
    const cls = new Set();
    return {
      id,
      style: {},
      textContent: '',
      innerHTML: '',
      title: '',
      classList: {
        add: (...c) => c.forEach(x => cls.add(x)),
        remove: (...c) => c.forEach(x => cls.delete(x)),
        toggle: (c, force) => { if (force) cls.add(c); else cls.delete(c); },
        contains: (c) => cls.has(c)
      },
      addEventListener: () => {}
    };
  };
  [
    'modal-qr', 'qr-modal-title', 'qr-modal-build-tabs', 'qr-modal-canvas', 'qr-modal-url'
  ].forEach(id => { elements[id] = makeEl(id); });

  global.document = {
    getElementById: (id) => elements[id] || null,
    querySelectorAll: () => []
  };
  const origFetch = global.fetch;
  global.fetch = async () => ({ ok: true, text: async () => 'https://tinyurl.com/mock123' });

  const rawCurr = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
  const currSvcUrl = `data:text/javascript;base64,${Buffer.from(rawCurr, 'utf8').toString('base64')}`;
  const rawToast = fs.readFileSync(path.join(ROOT, 'js/services/toast.js'), 'utf8');
  const toastUrl = `data:text/javascript;base64,${Buffer.from(rawToast, 'utf8').toString('base64')}`;
  const rawIcons = fs.readFileSync(path.join(ROOT, 'js/services/icons.js'), 'utf8');
  const iconsUrl = `data:text/javascript;base64,${Buffer.from(rawIcons, 'utf8').toString('base64')}`;

  const rawCurrTab = fs.readFileSync(path.join(ROOT, 'js/tabs/curriculum.js'), 'utf8')
    .replace("from '../services/curriculum.js'", `from '${currSvcUrl}'`)
    .replace("from '../services/toast.js'", `from '${toastUrl}'`)
    .replace("from '../services/icons.js'", `from '${iconsUrl}'`)
    .replace("from '../services/qrGenerator.js'", `from '${qrUrl}'`);
  const currTabUrl = `data:text/javascript;base64,${Buffer.from(rawCurrTab, 'utf8').toString('base64')}`;
  const { openQrModal } = await import(currTabUrl);

  openQrModal({
    sessionNumber: 3,
    title: 'Phương tiện di chuyển trên sao Hỏa',
    buildUrl: sampleBuild
  });

  await new Promise(r => setTimeout(r, 20));
  global.fetch = origFetch;

  assert.strictEqual(elements['modal-qr'].style.display, 'flex');
  assert.strictEqual(elements['qr-modal-build-tabs'].style.display, 'none');
  assert.strictEqual(elements['qr-modal-url'].textContent, 'https://tinyurl.com/mock123');
  assert.ok(elements['qr-modal-canvas'].innerHTML.includes('width="240"'));
});

// 30. ROBOGEN Curriculum Test — 14/14 sessions, VEX GO competition platform, index registration & class code extraction
test('ROBOGEN Curriculum: loads all 14/14 sessions, registers in index.json, and auto-detects ROBOGEN from class codes', async () => {
  const store = {};
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  };
  global.fetch = async (url) => {
    const cleanPath = url.replace(/^\.\//, '');
    const fullPath = path.join(ROOT, cleanPath);
    if (!fs.existsSync(fullPath)) {
      return { ok: false, status: 404 };
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(content)
    };
  };

  const rawCurriculum = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
  const currUrl = `data:text/javascript;base64,${Buffer.from(rawCurriculum, 'utf8').toString('base64')}`;
  const { CurriculumService } = await import(currUrl);
  const service = new CurriculumService('./data/curriculum');

  assert.strictEqual(service.extractCourseCode('PVT-ROB-ROBOGEN01'), 'ROBOGEN');
  assert.strictEqual(service.extractCourseCode('TK-ROBOGEN02'), 'ROBOGEN');
  assert.strictEqual(service.extractCourseCode('ROBOGEN-03'), 'ROBOGEN');

  const allData = await service.getAllCourses();
  assert.ok(allData.courses.ROBOGEN, 'ROBOGEN must be registered in getAllCourses()');
  assert.strictEqual(allData.courses.ROBOGEN.category, 'ROBOTICS');
  assert.strictEqual(allData.courses.ROBOGEN.platform, 'VEX GO');
  assert.strictEqual(allData.courses.ROBOGEN.cluster, 'ROBOGEN');

  const robogenData = await service.getMergedCourseData('ROBOGEN');
  assert.ok(robogenData, 'ROBOGEN data should be loaded');
  assert.strictEqual(robogenData.sessions.length, 14, 'ROBOGEN must have 14 sessions');
  for (let i = 1; i <= 14; i++) {
    const s = robogenData.sessions.find(x => x.sessionNumber === i);
    assert.ok(s, `Missing ROBOGEN session ${i}`);
    assert.ok(s.title && s.title.trim().length > 0, `Session ${i} missing title`);
    assert.ok(s.summary && s.summary.trim().length > 0, `Session ${i} missing summary`);
    assert.ok(s.hardwareAndCommands && s.hardwareAndCommands.trim().length > 0, `Session ${i} missing hardwareAndCommands`);
    assert.ok(Array.isArray(s.objectives) && s.objectives.length > 0, `Session ${i} missing objectives`);
  }

  const s1 = robogenData.sessions.find(x => x.sessionNumber === 1);
  const s4 = robogenData.sessions.find(x => x.sessionNumber === 4);
  const s8 = robogenData.sessions.find(x => x.sessionNumber === 8);
  const s11 = robogenData.sessions.find(x => x.sessionNumber === 11);
  const s14 = robogenData.sessions.find(x => x.sessionNumber === 14);
  assert.ok(s1.summary.includes('1800 x 2400 mm') && s1.summary.includes('490 x 410 mm'));
  assert.ok(s4.summary.includes('C1–C6') && s4.summary.includes('M4'));
  assert.ok(s8.summary.includes('Combo Sao Hỏa') && s8.summary.includes('M7') && s8.summary.includes('M8') && s8.summary.includes('M5'));
  assert.ok(s11.summary.includes('Combo Vô Cực') && s11.summary.includes('180 giây'));
  assert.ok(s14.summary.includes('50%'));
});

// 45. KINDB Curriculum Test — 14/14 sessions, LEGO SPIKE Essential, KIND before PRE, Zalo report, Checkpoint 5/9 & KINDB -> KINDA -> KINDI -> PREB
test('KINDB Curriculum: loads 14/14 sessions, LEGO SPIKE Essential kit, KIND before PRE, Zalo parentQuestions & roadmap', async () => {
  const store = {
    mindx_lms_config: JSON.stringify({ name: 'Nguyễn Thảo Vy' })
  };
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  };
  global.document = {
    getElementById: () => null
  };
  global.fetch = async (url) => {
    const cleanPath = url.replace(/^\.\//, '');
    const fullPath = path.join(ROOT, cleanPath);
    if (!fs.existsSync(fullPath)) {
      return { ok: false, status: 404 };
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(content)
    };
  };

  const rawCurriculum = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
  const currUrl = `data:text/javascript;base64,${Buffer.from(rawCurriculum, 'utf8').toString('base64')}`;
  const { CurriculumService } = await import(currUrl);
  const service = new CurriculumService('./data/curriculum');

  // 1. Class code extraction & cluster ordering (KIND before PRE)
  assert.strictEqual(service.extractCourseCode('PVT-ROB-KINDB01'), 'KINDB');
  assert.strictEqual(service.extractCourseCode('TK-KINDB02'), 'KINDB');
  assert.strictEqual(service.extractCourseCode('KINDB-03'), 'KINDB');

  const indexData = await service.getIndexData();
  const robClusters = Object.keys(indexData.categories.ROBOTICS.clusters);
  assert.ok(robClusters.indexOf('KIND') !== -1 && robClusters.indexOf('KIND') < robClusters.indexOf('PRE'), 'KIND cluster must come before PRE');

  const allData = await service.getAllCourses();
  assert.ok(allData.courses.KINDB, 'KINDB must be registered in getAllCourses()');
  assert.strictEqual(allData.courses.KINDB.category, 'ROBOTICS');
  assert.strictEqual(allData.courses.KINDB.platform, 'LEGO SPIKE Essential');
  assert.strictEqual(allData.courses.KINDB.cluster, 'KIND');

  // 2. Verify 14 sessions & all exact links / parentQuestions from user curriculum
  const kindbData = await service.getMergedCourseData('KINDB');
  assert.ok(kindbData, 'KINDB data should be loaded');
  assert.strictEqual(kindbData.sessions.length, 14, 'KINDB must have 14 sessions');
  for (let i = 1; i <= 14; i++) {
    const s = kindbData.sessions.find(x => x.sessionNumber === i);
    assert.ok(s, `Missing KINDB session ${i}`);
    assert.ok(s.title && s.title.trim().length > 0, `Session ${i} missing title`);
    assert.ok(s.summary && s.summary.trim().length > 0, `Session ${i} missing summary`);
    assert.ok(s.hardwareAndCommands && s.hardwareAndCommands.trim().length > 0, `Session ${i} missing hardwareAndCommands`);
    assert.ok(Array.isArray(s.objectives) && s.objectives.length > 0, `Session ${i} missing objectives`);
    if (i <= 13) {
      assert.ok(Array.isArray(s.parentQuestions) && s.parentQuestions.length === 2, `Session ${i} must include 2 parentQuestions`);
    }
  }

  const expectedSlides = {
    1: 'https://drive.google.com/file/d/1wBfvtRDMI_URCW8K-Z0l-eMHoldJYRpf/view',
    2: 'https://drive.google.com/file/d/1BMpc6AmCyy_owXf3AsdJ_zym0pTStkzU/view',
    3: 'https://drive.google.com/file/d/1ZoF1RYW_R-sEyFXCSe74WjcGUUDCGXdT/view',
    4: 'https://drive.google.com/file/d/19813LgTJy9q0y584uJ9njwKTYDRcblWS/view',
    5: 'https://drive.google.com/file/d/11LT4oeIfLXy70AglX20zJao7B74HdcE5/view',
    6: 'https://drive.google.com/file/d/1BS4bqiyXi18A-IGbGKK528zmrz9QuxnV/view',
    7: 'https://drive.google.com/file/d/13HSJqk3XLNKNrB1QT7Km9GKmKLRSDHmG/view',
    8: 'https://drive.google.com/file/d/10BALuB19XRWnGMNkI6OdgU2cacv4UvKO/view',
    9: 'https://drive.google.com/file/d/1dXuApNtaRo5o_L8P72tCMbrdyiXU4qhx/view',
    10: 'https://drive.google.com/file/d/1zyjeSxs_l4OQiqCx2zj0FkKToLu8VN_5/view',
    11: 'https://drive.google.com/file/d/1JiJpiFJRJ9RR7MZGdWdJC2lwhDWzIn0r/view',
    12: 'https://drive.google.com/file/d/19Tbghx1AozdTd5nQF0q64HxImji1B6-6/view'
  };
  for (let i = 1; i <= 12; i++) {
    const s = kindbData.sessions.find(x => x.sessionNumber === i);
    assert.strictEqual(s.slideUrl, expectedSlides[i], `KINDB Session ${i} slideUrl mismatch`);
  }
  assert.strictEqual(kindbData.sessions.find(x => x.sessionNumber === 13).slideUrl, '');
  assert.strictEqual(kindbData.sessions.find(x => x.sessionNumber === 14).slideUrl, '');

  // Verify reviewDocUrl presence (1-4, 6-8, 10-12) and Canva extraLinks (7, 8, 12, 13)
  [1, 2, 3, 4, 6, 7, 8, 10, 11, 12].forEach(num => {
    const s = kindbData.sessions.find(x => x.sessionNumber === num);
    assert.ok(s.reviewDocUrl && s.reviewDocUrl.startsWith('https://drive.google.com/file/d/'), `Session ${num} missing reviewDocUrl`);
  });
  [5, 9, 13, 14].forEach(num => {
    const s = kindbData.sessions.find(x => x.sessionNumber === num);
    assert.strictEqual(s.reviewDocUrl, '', `Session ${num} should have empty reviewDocUrl`);
  });
  assert.strictEqual(kindbData.sessions.find(x => x.sessionNumber === 7).extraLinks[0].url, 'https://www.canva.com/design/DAG5bK38vTs/neUlUzpq0LHg9qb_n5t1cg/edit?utm_content=DAG5bK38vTs&utm_campaign=designshare&utm_medium=link2&utm_source=sharebutton');
  assert.strictEqual(kindbData.sessions.find(x => x.sessionNumber === 8).extraLinks[0].url, 'https://www.canva.com/design/DAG6KaXqphE/1X5Mk4PHdm0d80aa-iByeg/edit?utm_content=DAG6KaXqphE&utm_campaign=designshare&utm_medium=link2&utm_source=sharebutton');
  assert.strictEqual(kindbData.sessions.find(x => x.sessionNumber === 12).extraLinks[0].url, 'https://www.canva.com/design/DAG8tGk33gk/6n2-HrFmJ4qJ19fQRIWycg/edit?utm_content=DAG8tGk33gk&utm_campaign=designshare&utm_medium=link2&utm_source=sharebutton');
  assert.strictEqual(kindbData.sessions.find(x => x.sessionNumber === 13).extraLinks[0].url, 'https://www.canva.com/design/DAG8tGk33gk/6n2-HrFmJ4qJ19fQRIWycg/edit?utm_content=DAG8tGk33gk&utm_campaign=designshare&utm_medium=link2&utm_source=sharebutton');

  // 3. Verify Zalo report renders parentQuestions + links cleanly
  const rawToast = fs.readFileSync(path.join(ROOT, 'js/services/toast.js'), 'utf8');
  const toastUrl = `data:text/javascript;base64,${Buffer.from(rawToast, 'utf8').toString('base64')}`;
  const rawZalo = fs.readFileSync(path.join(ROOT, 'js/tabs/zalo.js'), 'utf8').replace('../services/classVisibility.js', visibilityUrl)
    .replace("from '../services/curriculum.js'", `from '${currUrl}'`)
    .replace("from '../services/toast.js'", `from '${toastUrl}'`);
  const zaloUrl = `data:text/javascript;base64,${Buffer.from(rawZalo, 'utf8').toString('base64')}`;
  const { buildZaloReportContent } = await import(zaloUrl);

  const s7 = kindbData.sessions.find(x => x.sessionNumber === 7);
  const zalo7 = buildZaloReportContent({
    courseCode: 'KINDB',
    sessionNum: 7,
    teacherName: '',
    classCode: 'PVT-ROB-KINDB01',
    course: kindbData,
    sessionData: s7
  });
  assert.ok(zalo7.plainText.includes('Nguyễn Thảo Vy'));
  assert.ok(zalo7.plainText.includes('GỢI Ý BA MẸ TRÒ CHUYỆN CÙNG CON:'));
  assert.ok(zalo7.plainText.includes('Robot lắng nghe'));
  assert.ok(zalo7.plainText.includes('https://www.canva.com/design/DAG5bK38vTs/'));
  assert.ok(zalo7.richHtml.includes('Gợi ý ba mẹ trò chuyện cùng con:'));
  assert.ok(zalo7.richHtml.includes('rgb(242, 120, 6)'));

  // 4. Verify Roadmap & StudentLetter fallback for KINDB -> KINDA -> KINDI -> PREB
  assert.strictEqual(service.getNextCourseCode('KINDB'), 'KINDA');
  assert.strictEqual(service.getNextCourseCode('KINDA'), 'KINDI');
  assert.strictEqual(service.getNextCourseCode('KINDI'), 'PREB');

  const letter = await service.buildDefaultStudentLetter({
    classCode: 'PVT-ROB-KINDB01',
    rating: 'Giỏi',
    note: 'Lắp ráp nhanh'
  });
  assert.ok(letter.learnedFromMindx.includes('LEGO SPIKE Essential'));
  assert.ok(letter.suggestionsFromMindx.includes('Lắp ráp nhanh'));
  assert.ok(letter.futureDirection.includes('Robotics Kinder Advance') || letter.futureDirection.includes('KINDA'));
  assert.strictEqual(letter.futureDirection.trim().endsWith(':'), false, 'futureDirection must not end with dangling colon');

  // 5. Verify Kit detection in GeminiClient + Checkpoint 4/8 in lmsApiClient & GeminiClient
  const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
  const stylesUrl = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;
  const rawProviders = fs.readFileSync(path.join(ROOT, 'js/config/aiProviders.js'), 'utf8');
  const providersUrl = `data:text/javascript;base64,${Buffer.from(rawProviders, 'utf8').toString('base64')}`;
  const rawGemini = fs.readFileSync(path.join(ROOT, 'js/services/geminiClient.js'), 'utf8')
    .replace("from '../config/commentStyles.js'", `from '${stylesUrl}'`)
    .replace("from '../config/aiProviders.js'", `from '${providersUrl}'`);
  const geminiUrl = `data:text/javascript;base64,${Buffer.from(rawGemini, 'utf8').toString('base64')}`;
  const { geminiClient } = await import(geminiUrl);

  assert.deepStrictEqual(geminiClient.classifyCourseType('TK-KINDB02'), { group: 'ROB', kit: 'LEGO SPIKE Essential' });
  assert.deepStrictEqual(geminiClient.classifyCourseType('PVT-ROB-KINDB01'), { group: 'ROB', kit: 'LEGO SPIKE Essential' });
  assert.strictEqual(geminiClient.isCheckpointSession('TK-KINDB02', 4), false);
  assert.strictEqual(geminiClient.isCheckpointSession('TK-KINDB02', 8), false);
  assert.strictEqual(geminiClient.isCheckpointSession('TK-KINDB02', 5), true);
  assert.strictEqual(geminiClient.isCheckpointSession('TK-KINDB02', 9), true);

  const lmsClient = require(path.join(ROOT, 'extension/lmsApiClient.js'));
  assert.strictEqual(lmsClient.isCheckpointSession('TK-KINDB02', 4), false);
  assert.strictEqual(lmsClient.isCheckpointSession('TK-KINDB02', 8), false);
  assert.strictEqual(lmsClient.isCheckpointSession('TK-KINDB02', 5), true);
  assert.strictEqual(lmsClient.isCheckpointSession('TK-KINDB02', 9), true);
});

// 46. KINDA Curriculum Test — 14/14 sessions, LEGO SPIKE Essential, KIND cluster, Zalo report, Checkpoint 5/9 & KINDA -> KINDI
test('KINDA Curriculum: loads 14/14 sessions, LEGO SPIKE Essential kit, Zalo parentQuestions & roadmap', async () => {
  const store = {
    mindx_lms_config: JSON.stringify({ name: 'Nguyễn Thảo Vy' })
  };
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  };
  global.document = {
    getElementById: () => null
  };
  global.fetch = async (url) => {
    const cleanPath = url.replace(/^\.\//, '');
    const fullPath = path.join(ROOT, cleanPath);
    if (!fs.existsSync(fullPath)) {
      return { ok: false, status: 404 };
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(content)
    };
  };

  const rawCurriculum = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
  const currUrl = `data:text/javascript;base64,${Buffer.from(rawCurriculum, 'utf8').toString('base64')}`;
  const { CurriculumService } = await import(currUrl);
  const service = new CurriculumService('./data/curriculum');

  assert.strictEqual(service.extractCourseCode('PVT-ROB-KINDA01'), 'KINDA');
  assert.strictEqual(service.extractCourseCode('TK-KINDA02'), 'KINDA');
  assert.strictEqual(service.extractCourseCode('KINDA-03'), 'KINDA');

  const allData = await service.getAllCourses();
  assert.ok(allData.courses.KINDA, 'KINDA must be registered in getAllCourses()');
  assert.strictEqual(allData.courses.KINDA.category, 'ROBOTICS');
  assert.strictEqual(allData.courses.KINDA.platform, 'LEGO SPIKE Essential');
  assert.strictEqual(allData.courses.KINDA.cluster, 'KIND');

  const kindaData = await service.getMergedCourseData('KINDA');
  assert.ok(kindaData, 'KINDA data should be loaded');
  assert.strictEqual(kindaData.sessions.length, 14, 'KINDA must have 14 sessions');
  for (let i = 1; i <= 14; i++) {
    const s = kindaData.sessions.find(x => x.sessionNumber === i);
    assert.ok(s, `Missing KINDA session ${i}`);
    assert.ok(s.title && s.title.trim().length > 0, `Session ${i} missing title`);
    assert.ok(s.summary && s.summary.trim().length > 0, `Session ${i} missing summary`);
    assert.ok(s.hardwareAndCommands && s.hardwareAndCommands.trim().length > 0, `Session ${i} missing hardwareAndCommands`);
    assert.ok(Array.isArray(s.objectives) && s.objectives.length > 0, `Session ${i} missing objectives`);
    assert.ok(s.slideUrl && s.slideUrl.startsWith('https://drive.google.com/file/d/'), `Session ${i} missing slideUrl`);
    assert.ok(Array.isArray(s.parentQuestions) && s.parentQuestions.length === 2, `Session ${i} must include 2 parentQuestions`);
  }

  [1, 2, 3, 4, 6, 7, 8, 10, 11, 12].forEach(num => {
    const s = kindaData.sessions.find(x => x.sessionNumber === num);
    assert.ok(s.reviewDocUrl && s.reviewDocUrl.startsWith('https://drive.google.com/file/d/'), `Session ${num} missing reviewDocUrl`);
  });
  [5, 9, 13, 14].forEach(num => {
    const s = kindaData.sessions.find(x => x.sessionNumber === num);
    assert.strictEqual(s.reviewDocUrl, '', `Session ${num} should have empty reviewDocUrl`);
  });

  const rawToast = fs.readFileSync(path.join(ROOT, 'js/services/toast.js'), 'utf8');
  const toastUrl = `data:text/javascript;base64,${Buffer.from(rawToast, 'utf8').toString('base64')}`;
  const rawZalo = fs.readFileSync(path.join(ROOT, 'js/tabs/zalo.js'), 'utf8').replace('../services/classVisibility.js', visibilityUrl)
    .replace("from '../services/curriculum.js'", `from '${currUrl}'`)
    .replace("from '../services/toast.js'", `from '${toastUrl}'`);
  const zaloUrl = `data:text/javascript;base64,${Buffer.from(rawZalo, 'utf8').toString('base64')}`;
  const { buildZaloReportContent } = await import(zaloUrl);

  const s6 = kindaData.sessions.find(x => x.sessionNumber === 6);
  const zalo6 = buildZaloReportContent({
    courseCode: 'KINDA',
    sessionNum: 6,
    teacherName: '',
    classCode: 'PVT-ROB-KINDA01',
    course: kindaData,
    sessionData: s6
  });
  assert.ok(zalo6.plainText.includes('Nguyễn Thảo Vy'));
  assert.ok(zalo6.plainText.includes('Nhảy nhót cùng bạn cua'));
  assert.ok(zalo6.plainText.includes('GỢI Ý BA MẸ TRÒ CHUYỆN CÙNG CON:'));
  assert.ok(zalo6.richHtml.includes('rgb(242, 120, 6)'));

  const letter = await service.buildDefaultStudentLetter({
    classCode: 'PVT-ROB-KINDA01',
    rating: 'Khá',
    note: 'Phối hợp nhóm tốt'
  });
  assert.ok(letter.learnedFromMindx.includes('LEGO SPIKE Essential'));
  assert.ok(letter.futureDirection.includes('Robotics Kinder Intensive') || letter.futureDirection.includes('KINDI'));
  assert.strictEqual(letter.futureDirection.trim().endsWith(':'), false);

  const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
  const stylesUrl = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;
  const rawProviders = fs.readFileSync(path.join(ROOT, 'js/config/aiProviders.js'), 'utf8');
  const providersUrl = `data:text/javascript;base64,${Buffer.from(rawProviders, 'utf8').toString('base64')}`;
  const rawGemini = fs.readFileSync(path.join(ROOT, 'js/services/geminiClient.js'), 'utf8')
    .replace("from '../config/commentStyles.js'", `from '${stylesUrl}'`)
    .replace("from '../config/aiProviders.js'", `from '${providersUrl}'`);
  const geminiUrl = `data:text/javascript;base64,${Buffer.from(rawGemini, 'utf8').toString('base64')}`;
  const { geminiClient } = await import(geminiUrl);

  assert.deepStrictEqual(geminiClient.classifyCourseType('TK-KINDA02'), { group: 'ROB', kit: 'LEGO SPIKE Essential' });
  assert.strictEqual(geminiClient.isCheckpointSession('TK-KINDA02', 4), false);
  assert.strictEqual(geminiClient.isCheckpointSession('TK-KINDA02', 8), false);
  assert.strictEqual(geminiClient.isCheckpointSession('TK-KINDA02', 5), true);
  assert.strictEqual(geminiClient.isCheckpointSession('TK-KINDA02', 9), true);
});

// 47. KINDI Curriculum Test — 14/14 sessions, LEGO SPIKE Essential, KIND cluster, Zalo report, Checkpoint 5/9 & KINDI -> PREB
test('KINDI Curriculum: loads 14/14 sessions, LEGO SPIKE Essential kit, Zalo parentQuestions & roadmap KINDI -> PREB', async () => {
  const store = {
    mindx_lms_config: JSON.stringify({ name: 'Nguyễn Thảo Vy' })
  };
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  };
  global.document = {
    getElementById: () => null
  };
  global.fetch = async (url) => {
    const cleanPath = url.replace(/^\.\//, '');
    const fullPath = path.join(ROOT, cleanPath);
    if (!fs.existsSync(fullPath)) {
      return { ok: false, status: 404 };
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(content)
    };
  };

  const rawCurriculum = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
  const currUrl = `data:text/javascript;base64,${Buffer.from(rawCurriculum, 'utf8').toString('base64')}`;
  const { CurriculumService } = await import(currUrl);
  const service = new CurriculumService('./data/curriculum');

  assert.strictEqual(service.extractCourseCode('PVT-ROB-KINDI01'), 'KINDI');
  assert.strictEqual(service.extractCourseCode('TK-KINDI02'), 'KINDI');
  assert.strictEqual(service.extractCourseCode('KINDI-03'), 'KINDI');

  const allData = await service.getAllCourses();
  assert.ok(allData.courses.KINDI, 'KINDI must be registered in getAllCourses()');
  assert.strictEqual(allData.courses.KINDI.category, 'ROBOTICS');
  assert.strictEqual(allData.courses.KINDI.platform, 'LEGO SPIKE Essential');
  assert.strictEqual(allData.courses.KINDI.cluster, 'KIND');

  const kindiData = await service.getMergedCourseData('KINDI');
  assert.ok(kindiData, 'KINDI data should be loaded');
  assert.strictEqual(kindiData.sessions.length, 14, 'KINDI must have 14 sessions');
  for (let i = 1; i <= 14; i++) {
    const s = kindiData.sessions.find(x => x.sessionNumber === i);
    assert.ok(s, `Missing KINDI session ${i}`);
    assert.ok(s.title && s.title.trim().length > 0, `Session ${i} missing title`);
    assert.ok(s.summary && s.summary.trim().length > 0, `Session ${i} missing summary`);
    assert.ok(s.hardwareAndCommands && s.hardwareAndCommands.trim().length > 0, `Session ${i} missing hardwareAndCommands`);
    assert.ok(Array.isArray(s.objectives) && s.objectives.length > 0, `Session ${i} missing objectives`);
    if (i <= 12) {
      assert.ok(s.slideUrl && s.slideUrl.startsWith('https://drive.google.com/file/d/'), `Session ${i} missing slideUrl`);
    } else {
      assert.strictEqual(s.slideUrl, '', `Session ${i} should have empty slideUrl`);
    }
    if (i <= 13) {
      assert.ok(Array.isArray(s.parentQuestions) && s.parentQuestions.length === 2, `Session ${i} must include 2 parentQuestions`);
    }
  }
  assert.strictEqual(kindiData.sessions.find(x => x.sessionNumber === 7).extraLinks[0].url, 'https://www.canva.com/design/DAG5bK38vTs/neUlUzpq0LHg9qb_n5t1cg/edit?utm_content=DAG5bK38vTs&utm_campaign=designshare&utm_medium=link2&utm_source=sharebutton');
  assert.strictEqual(kindiData.sessions.find(x => x.sessionNumber === 13).extraLinks[0].url, 'https://www.canva.com/design/DAG4ZHrhSsg/tcISZc9_uX7CpKwaElCvHQ/edit?utm_content=DAG4ZHrhSsg&utm_campaign=designshare&utm_medium=link2&utm_source=sharebutton');

  const rawToast = fs.readFileSync(path.join(ROOT, 'js/services/toast.js'), 'utf8');
  const toastUrl = `data:text/javascript;base64,${Buffer.from(rawToast, 'utf8').toString('base64')}`;
  const rawZalo = fs.readFileSync(path.join(ROOT, 'js/tabs/zalo.js'), 'utf8').replace('../services/classVisibility.js', visibilityUrl)
    .replace("from '../services/curriculum.js'", `from '${currUrl}'`)
    .replace("from '../services/toast.js'", `from '${toastUrl}'`);
  const zaloUrl = `data:text/javascript;base64,${Buffer.from(rawZalo, 'utf8').toString('base64')}`;
  const { buildZaloReportContent } = await import(zaloUrl);

  const s13 = kindiData.sessions.find(x => x.sessionNumber === 13);
  const zalo13 = buildZaloReportContent({
    courseCode: 'KINDI',
    sessionNum: 13,
    teacherName: '',
    classCode: 'PVT-ROB-KINDI01',
    course: kindiData,
    sessionData: s13
  });
  assert.ok(zalo13.plainText.includes('Nguyễn Thảo Vy'));
  assert.ok(zalo13.plainText.includes('Demo Robot'));
  assert.ok(zalo13.plainText.includes('https://www.canva.com/design/DAG4ZHrhSsg/'));
  assert.ok(zalo13.plainText.includes('GỢI Ý BA MẸ TRÒ CHUYỆN CÙNG CON:'));
  assert.ok(zalo13.richHtml.includes('rgb(242, 120, 6)'));

  const letter = await service.buildDefaultStudentLetter({
    classCode: 'PVT-ROB-KINDI01',
    rating: 'Giỏi',
    note: 'Tư duy truyền tin tốt'
  });
  assert.ok(letter.learnedFromMindx.includes('LEGO SPIKE Essential'));
  assert.ok(letter.futureDirection.includes('Robotics Pre Basic'));
  assert.ok(letter.futureDirection.includes('VEX GO'));

  const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
  const stylesUrl = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;
  const rawProviders = fs.readFileSync(path.join(ROOT, 'js/config/aiProviders.js'), 'utf8');
  const providersUrl = `data:text/javascript;base64,${Buffer.from(rawProviders, 'utf8').toString('base64')}`;
  const rawGemini = fs.readFileSync(path.join(ROOT, 'js/services/geminiClient.js'), 'utf8')
    .replace("from '../config/commentStyles.js'", `from '${stylesUrl}'`)
    .replace("from '../config/aiProviders.js'", `from '${providersUrl}'`);
  const geminiUrl = `data:text/javascript;base64,${Buffer.from(rawGemini, 'utf8').toString('base64')}`;
  const { geminiClient } = await import(geminiUrl);

  assert.deepStrictEqual(geminiClient.classifyCourseType('TK-KINDI02'), { group: 'ROB', kit: 'LEGO SPIKE Essential' });
  assert.strictEqual(geminiClient.isCheckpointSession('TK-KINDI02', 4), false);
  assert.strictEqual(geminiClient.isCheckpointSession('TK-KINDI02', 8), false);
  assert.strictEqual(geminiClient.isCheckpointSession('TK-KINDI02', 5), true);
  assert.strictEqual(geminiClient.isCheckpointSession('TK-KINDI02', 9), true);
});

