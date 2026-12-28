import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read = file=>readFileSync(new URL('../../'+file,import.meta.url),'utf8');
const html=read('index.html');
test('Mỗi nút điều hướng có đúng một trang và không có ID trùng',()=>{
  const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length);
  const nav=[...html.matchAll(/data-tab="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(nav.length,9);
  assert.ok(nav.every(id=>ids.includes(id)));
  assert.ok(html.includes('v'+JSON.parse(read('manifest.json')).version));
});
test('Sidebar, chế độ chỉ icon và Dock dùng cùng nút điều hướng và lưu lựa chọn', async () => {
  const { initNavigation } = await import('../../js/layout.js');
  const nodes = new Map();
  const values = new Map([['hub-compact', '1']]);
  const label = { textContent: 'Tổng quan' };
  const makeNode = id => ({
    id, hidden: false,
    attributes: {},
    setAttribute(key, value) { this.attributes[key] = value; },
    addEventListener(event, handler) { this[event] = handler; },
    focus() { this.focused = true; },
    before(node) { node.parent = 'hub-sidebar'; },
    append(node) { node.parent = this.id; },
    querySelectorAll() { return [button]; }
  });
  const button = { ...makeNode('dashboard'), querySelector() { return label; } };
  for (const id of ['hub-sidebar', 'hub-navigation', 'compact-nav', 'nav-open', 'hub-dock', 'nav-dock-mode', 'nav-sidebar-mode']) {
    nodes.set(id, makeNode(id));
  }
  globalThis.document = { body: { dataset: {} }, getElementById: id => nodes.get(id) };
  globalThis.localStorage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  initNavigation();
  const get = id => nodes.get(id);
  assert.equal(document.body.dataset.navMode, 'compact');
  assert.equal(get('hub-sidebar').hidden, false);
  assert.equal(get('nav-open').hidden, false);
  get('nav-open').click();
  assert.equal(get('hub-sidebar').hidden, false);
  assert.equal(get('compact-nav').focused, true);
  get('nav-dock-mode').click();
  assert.equal(get('hub-navigation').parent, 'hub-dock');
  assert.equal(get('hub-dock').hidden, false);
  assert.equal(get('hub-sidebar').hidden, true);
  assert.equal(get('nav-open').hidden, true);
  assert.equal(values.get('hub-nav-mode'), 'dock');
  assert.equal(button.attributes['aria-label'], 'Tổng quan');
  get('nav-sidebar-mode').click();
  assert.equal(get('hub-navigation').parent, 'hub-sidebar');
  assert.equal(get('hub-dock').hidden, true);
  assert.equal(get('hub-sidebar').hidden, false);
  get('compact-nav').click();
  assert.equal(get('nav-open').focused, true);
  assert.equal(values.get('hub-nav-mode'), 'compact');
  values.set('hub-nav-mode', 'hidden');
  initNavigation();
  assert.equal(document.body.dataset.navMode, 'compact');
  assert.equal(get('hub-navigation').parent, 'hub-sidebar');
});

test('Gom 30 lần nhập, lưu khi rời trang và không ghi trùng sau khi đã lưu',()=>{
  const source=read('js/tabs/students.js');
  const log=[];
  const sandbox={
    currentClass:{classCode:'A',teacherKey:'T'},currentSession:{sessionNumber:6},
    currentStudents:[{id:'a',note:''}],currentSummary:'',currentDraftStatus:null,currentSavedAt:null,
    currentCheckpointAreas:[],currentCheckpointGradingConfig:null,currentFinalBundle:null,
    currentFinalGradingConfig:null,currentStudentLetterTemplate:null,
    document:{getElementById:()=>null},localStorage:{setItem:(key,value)=>log.push([key,JSON.parse(value)])},
    updateDraftBannerUI(){},setTimeout,clearTimeout
  };
  vm.runInNewContext(source.slice(source.indexOf('function getDraftKey'),source.indexOf('export function syncStudentStatusesToDraft')).replaceAll('export function','function'),sandbox);
  for(let i=0;i<30;i++) {
    sandbox.currentStudents[0].note+='a';
    sandbox.scheduleDraft();
  }
  assert.equal(log.length,0);
  sandbox.flushDraft();
  sandbox.flushDraft();
  assert.equal(log.length,2);
  assert.match(log[0][0],/T:A_6$/);
  assert.equal(log[0][1].students[0].note.length,30);
});
test('Zalo chỉ kế thừa buổi của đúng lớp LEC',()=>{
  const src=read('js/tabs/students.js');
  const context={currentClass:{isLec:true},currentSession:{sessionNumber:6},isOwnLec:c=>c.isLec,isClassExpired:()=>false,getCurrentClassCode:()=> 'A'};
  vm.runInNewContext(src.slice(src.indexOf('function activeReportContext'),src.indexOf('export function setSelectedClassAndSession')),context);
  assert.equal(context.activeReportContext().sessionNumber,6);
  context.currentClass={isSupply:true};
  assert.equal(context.activeReportContext(),null);
});

test('Khôi phục workspace mọi buổi đã mở, kể cả ngoài buổi Supply', () => {
  const src = read('js/tabs/students.js');
  const context = { isClassExpired: cls => Boolean(cls.expired) };
  vm.runInNewContext(src.slice(src.indexOf('function isWorkspaceExpired'), src.indexOf('export async function initStudentsTab')), context);
  const supply = { isSupply: true, supplySessions: [3] };
  assert.equal(context.isWorkspaceExpired(supply, { sessionNumber: 1, isAvailable: true }), false);
  assert.equal(context.isWorkspaceExpired({ roleResolved: false }, { sessionNumber: 1, isAvailable: true }), false);
  assert.equal(context.isWorkspaceExpired(supply, { sessionNumber: 4, isAvailable: false }), true);
  assert.equal(context.isWorkspaceExpired({ ...supply, expired: true }, { isAvailable: true }), true);
});

test('Cấu hình tinh gọn Profile Card & Welcome Overlay không còn ô mật khẩu / URL / giới thiệu ngắn', () => {
  assert.ok(html.includes('id="welcome-overlay"'));
  assert.ok(html.includes('id="btn-welcome-connect"'));
  assert.ok(html.includes('id="btn-welcome-skip"'));
  assert.ok(html.includes('id="cfg-account-card"'));
  assert.ok(html.includes('id="btn-edit-teacher-name"'));
  assert.ok(!html.includes('id="cfg-lms-url"'));
  assert.ok(!html.includes('id="cfg-lms-pass"'));
  assert.ok(!html.includes('id="cfg-teacher-intro"'));
});

test('Cột Điểm danh chỉ đọc từ LMS và đã gỡ bỏ dropdown sửa điểm danh thủ công', () => {
  const studentsJs = read('js/tabs/students.js');
  const stylesCss = read('css/styles.css');
  const classesJs = read('js/tabs/classes.js');
  const apiClientJs = read('extension/lmsApiClient.js');
  assert.ok(!studentsJs.includes('st-attendance-select'));
  assert.ok(!studentsJs.includes('Điểm danh đã sửa trong bản nháp MeoHub.'));
  assert.ok(studentsJs.includes('st-attendance-badge'));
  assert.ok(!stylesCss.includes('.st-attendance-select'));
  assert.ok(!classesJs.includes('Sẵn sàng điểm danh & nhận xét'));
  assert.ok(!apiClientJs.includes('Sẵn sàng điểm danh & nhận xét'));
});

test('P0/P1: index.html bỏ Google Fonts ngoài, có nút viết lại 1 bạn; review.js và students.js đúng cơ chế an toàn & hiệu suất', () => {
  assert.ok(!html.includes('fonts.googleapis.com'));
  assert.ok(!html.includes('fonts.gstatic.com'));
  assert.ok(html.includes('id="btn-review-regen-single"'));

  const reviewJs = read('js/tabs/review.js');
  assert.ok(reviewJs.includes('isReviewEventsBound'));
  assert.ok(reviewJs.includes('scheduleDraft()'));
  assert.ok(reviewJs.includes("st.saveStatus === 'edited'"));
  assert.ok(reviewJs.includes('requestAnimationFrame'));
  assert.ok(reviewJs.includes('function selectReviewStudent'));
  assert.ok(reviewJs.includes('function regenerateSingleStudentAi'));

  const studentsJs = read('js/tabs/students.js');
  assert.ok(studentsJs.includes('canRunOfflineRobCp'));
  assert.ok(studentsJs.includes("classifyCourseGroup(getCurrentClassCode()) === 'ROB'"));
});

test('P0/P1: geminiClient sửa lỗi ReferenceError fallback, gửi header x-goog-api-key và parse streaming tăng dần', async () => {
  const { geminiClient } = await import('../../js/services/geminiClient.js');

  // 1. _fallbackStudentComment không throw ReferenceError: classCode is not defined
  const fallback = geminiClient._fallbackStudentComment(
    'Minh',
    'Khá',
    'tích cực, cần kiểm tra kỹ hơn',
    'Bài 3: Cảm biến màu',
    { courseType: { group: 'ROB', kit: 'SPIKE' }, studentIndex: 2 }
  );
  assert.ok(typeof fallback === 'string' && fallback.length > 10);

  // 2. fetchModels gửi header x-goog-api-key thay vì ?key=
  const prevFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedHeaders = {};
  globalThis.fetch = async (url, opts = {}) => {
    capturedUrl = String(url);
    capturedHeaders = opts.headers || {};
    return {
      ok: true,
      status: 200,
      json: async () => ({ models: [{ name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] })
    };
  };
  try {
    await geminiClient.fetchModels('gemini', 'AIza-secret-header-check', { forceRefresh: true });
    assert.ok(!capturedUrl.includes('?key='), 'API key must not be in query string');
    assert.equal(capturedHeaders['x-goog-api-key'], 'AIza-secret-header-check');
  } finally {
    globalThis.fetch = prevFetch;
  }

  // 3. _createIncrementalStreamExtractor parse JSON array & NDJSON tăng dần
  const extractor = geminiClient._createIncrementalStreamExtractor(new Map([['1', 0], ['2', 1]]));
  const c1 = '[{"id":1,"comment":"Chào ';
  const r1 = extractor.feed(c1);
  assert.equal(r1.length, 1);
  assert.equal(r1[0].batchId, 0);
  assert.equal(r1[0].comment, 'Chào ');
  const pos1 = extractor.scanPos;

  const c2 = c1 + 'con"},{"id":2,"comment":"Rất tốt"}]';
  const r2 = extractor.feed(c2);
  assert.ok(extractor.scanPos > pos1, 'scanPos should move monotonically forward');
  assert.ok(r2.some(item => item.batchId === 0 && item.comment === 'Chào con'));
  assert.ok(r2.some(item => item.batchId === 1 && item.comment === 'Rất tốt'));

  const ndExtractor = geminiClient._createIncrementalStreamExtractor();
  const nd1 = ndExtractor.feed('{"id":0,"comment":"Dòng 1"}\n');
  assert.equal(nd1.length, 1);
  assert.equal(nd1[0].comment, 'Dòng 1');
  const ndPos = ndExtractor.scanPos;
  const nd2 = ndExtractor.feed('{"id":0,"comment":"Dòng 1"}\n{"id":1,"comment":"Dòng 2"}\n');
  assert.ok(ndExtractor.scanPos > ndPos);
  assert.equal(nd2.length, 1);
  assert.equal(nd2[0].comment, 'Dòng 2');
});

test('P1: curriculumService.getAllCourses cache kết quả và xóa cache khi cập nhật overrides', async () => {
  const { curriculumService } = await import('../../js/services/curriculum.js');
  const origGetIndexData = curriculumService.getIndexData;
  const origGetMergedCourseData = curriculumService.getMergedCourseData;
  const origCache = curriculumService.coursesCache;
  let indexCalls = 0;
  curriculumService.allCoursesData = null;
  curriculumService.coursesCache = { ARMB: { courseName: 'ARMB', sessions: [] } };
  curriculumService.getIndexData = async () => {
    indexCalls++;
    return { categories: {}, courseAliases: { ARMB: { name: 'ARMB', category: 'ROBOTICS' } } };
  };
  curriculumService.getMergedCourseData = async (code) => ({ courseName: code, sessions: [] });
  try {
    const first = await curriculumService.getAllCourses();
    const second = await curriculumService.getAllCourses();
    assert.equal(first, second);
    assert.equal(indexCalls, 1);

    curriculumService.setSessionOverrides({});
    await curriculumService.getAllCourses();
    assert.equal(indexCalls, 2);

    curriculumService.setStudentBookOverrides({});
    await curriculumService.getAllCourses();
    assert.equal(indexCalls, 3);
  } finally {
    curriculumService.getIndexData = origGetIndexData;
    curriculumService.getMergedCourseData = origGetMergedCourseData;
    curriculumService.coursesCache = origCache;
    curriculumService.allCoursesData = null;
  }
});

test('P2: index.html có đủ thanh lọc duyệt, điều hướng, ghi chú GV, thống kê, scope=col và ARIA labels', () => {
  for (const marker of [
    'id="review-filter-bar"',
    'id="btn-review-prev"',
    'id="btn-review-next"',
    'id="btn-review-copy-single"',
    'id="review-student-note-box"',
    'id="review-comment-meta"',
    'id="review-comment-warnings"',
    'id="students-attendance-summary"',
    'role="listbox"',
    'aria-label="Hiện API Key"',
    'aria-expanded="false" aria-controls="students-style-popover"',
    'aria-label="Quét lại lớp ROB từ LMS"',
    'aria-label="Quét lại lớp từ LMS"',
    'aria-label="Chọn tất cả học viên"'
  ]) {
    assert.ok(html.includes(marker), `Missing P2 marker in index.html: ${marker}`);
  }
  const studentsSec = html.match(/<section id="tab-students"[\s\S]*?<\/section>/)[0];
  const thScopes = studentsSec.match(/<th scope="col"/g) || [];
  assert.equal(thScopes.length, 6, 'All 6 <th> in #tab-students must have scope="col"');
  assert.equal(/on(click|change|input|submit)=/i.test(html), false, 'index.html must not contain inline event handlers');
});

test('P2: toast.js dùng native dialog closedby="any", không gắn role/aria-modal, reset returnValue, role region và giới hạn 4 toast', async () => {
  const toastSrc = read('js/services/toast.js');
  assert.ok(!/^\s*import\s+/m.test(toastSrc), 'toast.js must stay zero-import for standalone test imports');
  assert.ok(toastSrc.includes("setAttribute('closedby', 'any')"));
  assert.ok(toastSrc.includes("setAttribute('aria-labelledby', titleId)"));
  assert.ok(toastSrc.includes("dialog.returnValue = ''"));
  assert.ok(toastSrc.includes("setAttribute('role', 'region')"));
  assert.ok(toastSrc.includes("el.addEventListener('focusin', pauseTimer)"));
  assert.ok(toastSrc.includes('MAX_VISIBLE_TOASTS = 4'));

  // Kiểm tra hành vi runtime với DOM giả lập hỗ trợ <dialog>.showModal()
  const makeEl = (tag) => {
    const attrs = {};
    const listeners = {};
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      children: [],
      parentNode: null,
      returnValue: '',
      autofocus: false,
      classList: {
        add: (...names) => names.forEach(n => classes.add(n)),
        remove: (...names) => names.forEach(n => classes.delete(n)),
        contains: (n) => classes.has(n)
      },
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => attrs[k],
      appendChild(child) {
        child.parentNode = el;
        el.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = el.children.indexOf(child);
        if (idx >= 0) el.children.splice(idx, 1);
        child.parentNode = null;
      },
      addEventListener: (name, fn) => {
        (listeners[name] ||= []).push(fn);
      },
      dispatchEvent: (ev) => {
        (listeners[ev.type] || []).forEach(fn => fn(ev));
      },
      contains: (node) => node === el || el.children.includes(node),
      get firstElementChild() { return el.children[0] || null; },
      showPopover() { el._popoverOpen = true; },
      hidePopover() { el._popoverOpen = false; },
      matches: (sel) => sel === ':popover-open' && Boolean(el._popoverOpen),
      showModal() { el.open = true; },
      close(val) {
        if (val !== undefined) el.returnValue = val;
        el.open = false;
        el.dispatchEvent({ type: 'close' });
      },
      getBoundingClientRect: () => ({ left: 0, right: 100, top: 0, bottom: 100 }),
      querySelector: () => null
    };
    return el;
  };

  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const body = makeEl('body');
  const byId = new Map();
  const origAppend = body.appendChild.bind(body);
  body.appendChild = (child) => {
    if (child.id) byId.set(child.id, child);
    return origAppend(child);
  };
  body.removeChild = (child) => {
    const idx = body.children.indexOf(child);
    if (idx >= 0) body.children.splice(idx, 1);
    if (child.id) byId.delete(child.id);
    child.parentNode = null;
  };

  globalThis.requestAnimationFrame = (fn) => fn();
  globalThis.document = {
    body,
    activeElement: null,
    getElementById: (id) => byId.get(id) || null,
    createElement: makeEl
  };

  try {
    const toastUrl = `data:text/javascript;base64,${Buffer.from(toastSrc, 'utf8').toString('base64')}`;
    const { showToast, showConfirm } = await import(toastUrl);

    const t1 = showToast('Thông tin 1', 'info', 0);
    showToast('Cảnh báo 2', 'warning', 0);
    showToast('Thành công 3', 'success', 0);
    showToast('Lỗi 4', 'error', 0);
    showToast('Thông tin 5', 'info', 0);

    const container = byId.get('toast-container');
    assert.equal(container.getAttribute('role'), 'region');
    assert.equal(container.getAttribute('popover'), 'manual');
    assert.equal(container.children.length, 4, 'Should cap simultaneous visible toasts at 4');
    assert.equal(container.children[0].getAttribute('role'), 'alert');
    assert.equal(container.children[1].getAttribute('role'), 'status');
    assert.equal(container.children[2].getAttribute('role'), 'alert');
    assert.equal(container.children[3].getAttribute('role'), 'status');
    t1.dismiss({ immediate: true });

    const confirmPromise = showConfirm('Ghi đè toàn bộ?', { title: 'Cảnh báo', danger: true });
    const dialog = body.children.find(c => c.tagName === 'DIALOG');
    assert.ok(dialog, 'showConfirm should create native <dialog>');
    assert.equal(dialog.getAttribute('role'), undefined, 'Native <dialog> must not set role="dialog"');
    assert.equal(dialog.getAttribute('aria-modal'), undefined, 'Native <dialog> must not set aria-modal');
    assert.equal(dialog.getAttribute('closedby'), 'any');
    const form = dialog.children.find(c => c.tagName === 'FORM');
    assert.equal(form.children[0].autofocus, true, 'Cancel button should get autofocus when danger=true');
    assert.ok(form.children[1].className.includes('btn-danger'));
    dialog.close('confirm');
    assert.equal(await confirmPromise, true);
    assert.equal(dialog.returnValue, '', 'returnValue must be reset after close');
  } finally {
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
  }
});

test('P2: review.js, students.js, main.js, classes.js, config.js và CSS có đầy đủ nâng cấp P2', () => {
  const reviewJs = read('js/tabs/review.js');
  assert.ok(reviewJs.includes('analyzeReviewCommentQuality'));
  assert.ok(reviewJs.includes('reviewFilterMode'));
  assert.ok(reviewJs.includes('updateReviewFilterCounts'));
  assert.ok(reviewJs.includes('e.altKey'));
  assert.ok(reviewJs.includes('e.ctrlKey || e.metaKey'));
  assert.ok(reviewJs.includes("danger: true"));

  const studentsJs = read('js/tabs/students.js');
  assert.ok(studentsJs.includes('function updateStudentsSummaryMeta'));
  assert.ok(studentsJs.includes('e.isComposing'));
  assert.ok(studentsJs.includes('closeStylePopover'));
  assert.ok(studentsJs.includes('previousFocus'));

  const mainJs = read('js/main.js');
  assert.ok(mainJs.includes('document.title ='));

  const classesJs = read('js/tabs/classes.js');
  assert.ok(classesJs.includes("e.key === 'Escape' && search.value"));

  const configJs = read('js/tabs/config.js');
  assert.ok(configJs.includes("toggleGeminiKey.setAttribute('aria-pressed'"));
  assert.ok(configJs.includes('!e.isComposing'));
  assert.ok(configJs.includes('danger: true'));

  const stylesCss = read('css/styles.css');
  assert.ok(stylesCss.includes('overscroll-behavior: contain'));
  assert.ok(stylesCss.includes('dialog.confirm-modal-dialog'));
  assert.ok(stylesCss.includes('.btn-danger'));

  const componentsCss = read('css/components.css');
  assert.ok(componentsCss.includes('.toast-item'));
  assert.ok(componentsCss.includes('prefers-reduced-motion:reduce'));
});

test('P3: index.html có panel Chẩn đoán/Sao lưu dạng details chuẩn truy cập, không có heading trong summary', () => {
  assert.ok(html.includes('id="card-diagnostics-tools"'));
  assert.ok(html.includes('id="btn-cfg-export-backup"'));
  assert.ok(html.includes('id="btn-cfg-import-backup"'));
  assert.ok(html.includes('id="cfg-import-backup-file"'));
  assert.ok(html.includes('id="btn-cfg-cleanup-cache"'));
  assert.ok(html.includes('id="btn-cfg-refresh-diagnostics"'));
  assert.ok(html.includes('id="btn-cfg-copy-diagnostics"'));
  assert.ok(html.includes('id="cfg-fill-journal-list"'));
  assert.ok(html.includes('id="cfg-system-logs-pre"'));
  assert.ok(html.includes('role="region" aria-labelledby="cfg-logs-caption" tabindex="0"'));

  const summaryMatch = html.match(/<summary class="diag-disclosure-summary">([\s\S]*?)<\/summary>/);
  assert.ok(summaryMatch, 'Phải có summary trong card-diagnostics-tools');
  assert.ok(!/<h[1-6]\b|<button\b/i.test(summaryMatch[1]), 'Không đặt heading hoặc button bên trong summary');
});

test('P3: students.js dọn nháp saved >7d và nháp bỏ dở >30d, gỡ isPresent thừa; review.js có preflight chất lượng; config.js debounce; main.js đúng v1.5.6', () => {
  const studentsJs = read('js/tabs/students.js');
  assert.ok(!studentsJs.includes("const isPresent = st.attendance === 'PRESENT';"));

  const now = Date.UTC(2026, 11, 28);
  const day = 24 * 60 * 60 * 1000;
  const store = new Map([
    ['mindx_session_draft_saved_old', JSON.stringify({ status: 'saved', savedAt: now - 8 * day })],
    ['mindx_session_draft_saved_fresh', JSON.stringify({ status: 'saved', savedAt: now - 3 * day })],
    ['mindx_session_draft_draft_old', JSON.stringify({ status: 'draft', updatedAt: now - 31 * day })],
    ['mindx_session_draft_draft_fresh', JSON.stringify({ status: 'draft', updatedAt: now - 15 * day })]
  ]);
  const mockLs = {
    get length() { return store.size; },
    key(i) { return [...store.keys()][i] ?? null; },
    getItem(k) { return store.get(k) ?? null; },
    removeItem(k) { store.delete(k); }
  };
  const cleanupSrc = studentsJs
    .slice(studentsJs.indexOf('export function cleanupExpiredSessionDrafts()'), studentsJs.indexOf('function updateDraftBannerUI('))
    .replace('export function', 'function');
  const ctx = {
    localStorage: mockLs,
    SEVEN_DAYS_MS: 7 * day,
    Date: { now: () => now }
  };
  vm.runInNewContext(cleanupSrc + '\nglobalThis.__removed = cleanupExpiredSessionDrafts();', ctx);
  assert.equal(ctx.__removed, 2);
  assert.equal(store.has('mindx_session_draft_saved_old'), false);
  assert.equal(store.has('mindx_session_draft_draft_old'), false);
  assert.equal(store.has('mindx_session_draft_saved_fresh'), true);
  assert.equal(store.has('mindx_session_draft_draft_fresh'), true);

  const reviewJs = read('js/tabs/review.js');
  const fillAllSlice = reviewJs.slice(reviewJs.indexOf('btnFillAll.onclick = async () => {'), reviewJs.indexOf('const chkDeepMode ='));
  assert.ok(fillAllSlice.includes('analyzeReviewCommentQuality('));
  assert.ok(fillAllSlice.includes('Lưu ý chất lượng'));

  const configJs = read('js/tabs/config.js');
  assert.ok(configJs.includes('aiKeyPersistTimer'));
  assert.ok(configJs.includes('criteriaSaveTimer'));
  assert.ok(configJs.includes('bindDiagnosticsAndBackupEvents'));

  const mainJs = read('js/main.js');
  assert.ok(mainJs.includes('Teacher Automation v1.5.6'));
});


