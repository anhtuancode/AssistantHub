/**
 * Automated Test Suite for MindX Teacher Assistant
 * Covers: MutationObserver waitForCondition, SPA pushState + fallback,
 * background tab active:false, 30-min Cache (classes & sessions), and CSP compliance.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '../..');
const visibilityUrl = pathToFileURL(path.join(ROOT, 'js/services/classVisibility.js')).href;

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}\n  -> ${err.stack || err.message}`);
    failed++;
  }
}

async function main() {
  // 1. Test MutationObserver in extension/content-lms.js
  await runTest('MutationObserver waitForCondition resolves on DOM mutation and disconnects', async () => {
    const code = fs.readFileSync(path.join(ROOT, 'extension/content-lms.js'), 'utf8');
    let onMessageListener = null;
    let disconnectCalls = 0;
    let observeCalls = 0;
    let observerCallback = null;
    let drawerVisible = false;

    class MockMutationObserver {
      constructor(cb) {
        observerCallback = cb;
      }
      observe(target, opts) {
        observeCalls++;
        assert.strictEqual(opts.childList, true);
        assert.strictEqual(opts.subtree, true);
        assert.strictEqual(opts.attributes, true);
      }
      disconnect() {
        disconnectCalls++;
      }
    }

    const mockDrawer = {
      innerText: 'Thông tin chung Nhận xét Điểm danh',
      getBoundingClientRect: () => ({ width: 500, height: 600 }),
      querySelector: () => ({ innerText: 'PVT-ROB-ARMA26' })
    };

    const sandbox = {
      console,
      setTimeout,
      clearTimeout,
      Promise,
      Date,
      Math,
      Map,
      Set,
      Array,
      Object,
      String,
      Number,
      Boolean,
      MutationObserver: MockMutationObserver,
      CustomEvent: class CustomEvent { constructor(t, d) { this.type = t; this.detail = d?.detail; } },
      window: {
        location: { href: 'https://lms.mindx.edu.vn/admin/classes' },
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => {},
        getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' })
      },
      document: {
        body: {},
        documentElement: {},
        querySelector: (sel) => (sel === '.MuiDrawer-modal' && drawerVisible ? mockDrawer : null),
        querySelectorAll: () => []
      },
      chrome: {
        runtime: {
          sendMessage: () => Promise.resolve({}),
          onMessage: {
            addListener: (fn) => { onMessageListener = fn; }
          }
        }
      }
    };
    sandbox.window.window = sandbox.window;

    vm.runInNewContext(code, sandbox);
    assert.strictEqual(typeof onMessageListener, 'function');

    // Trigger LMS_VERIFY_CLASS_DRAWER while drawer is not yet in DOM
    const resultPromise = new Promise((resolve) => {
      onMessageListener({ action: 'LMS_VERIFY_CLASS_DRAWER', classId: 'cls-1', classCode: 'ROB-1' }, {}, resolve);
    });

    // Wait a tick for observer.observe to be called
    await new Promise(r => setTimeout(r, 20));
    assert.strictEqual(observeCalls, 1);
    assert.strictEqual(disconnectCalls, 0);

    // Simulate DOM mutation adding the drawer
    drawerVisible = true;
    observerCallback([]);

    const res = await resultPromise;
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.context.classId, 'cls-1');
    assert.strictEqual(disconnectCalls, 1);
  });

  await runTest('MutationObserver waitForCondition disconnects on timeout', async () => {
    const code = fs.readFileSync(path.join(ROOT, 'extension/content-lms.js'), 'utf8');
    let onMessageListener = null;
    let disconnectCalls = 0;

    class MockMutationObserver {
      constructor() {}
      observe() {}
      disconnect() { disconnectCalls++; }
    }

    const sandbox = {
      console,
      setTimeout,
      clearTimeout,
      Promise,
      Date,
      Math,
      Map,
      Set,
      Array,
      Object,
      String,
      Number,
      Boolean,
      MutationObserver: MockMutationObserver,
      CustomEvent: class CustomEvent { constructor(t, d) { this.type = t; this.detail = d?.detail; } },
      window: {
        location: { href: 'https://lms.mindx.edu.vn/admin/classes' },
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => {},
        getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' })
      },
      document: {
        body: {},
        documentElement: {},
        querySelector: () => null,
        querySelectorAll: () => []
      },
      chrome: {
        runtime: {
          sendMessage: () => Promise.resolve({}),
          onMessage: { addListener: (fn) => { onMessageListener = fn; } }
        }
      }
    };

    // Patch waitForCondition timeout test via LMS_SPA_SELECT_CLASS (3.5s) -> use short fake timer or verify disconnect
    // Here we test SPA_NAVIGATE_CLASS + timeout using fast setTimeout override
    const realSetTimeout = setTimeout;
    sandbox.setTimeout = (fn, ms) => realSetTimeout(fn, ms > 50 ? 30 : ms);

    vm.runInNewContext(code, sandbox);
    const res = await new Promise((resolve) => {
      onMessageListener({ action: 'LMS_SPA_SELECT_CLASS', classId: 'cls-timeout', classCode: 'ROB-T' }, {}, resolve);
    });

    assert.strictEqual(res.success, false);
    assert.strictEqual(disconnectCalls, 1);
  });

  // 2. Test SPA pushState in extension/main-world.js
  await runTest('main-world.js SPA_NAVIGATE_CLASS executes pushState and dispatches popstate', async () => {
    const code = fs.readFileSync(path.join(ROOT, 'extension/main-world.js'), 'utf8');
    const listeners = {};
    const pushStateCalls = [];
    const dispatchedEvents = [];

    const sandbox = {
      console,
      CustomEvent: class CustomEvent { constructor(t, d) { this.type = t; this.detail = d?.detail; } },
      PopStateEvent: class PopStateEvent { constructor(t) { this.type = t; } },
      document: { querySelectorAll: () => [], querySelector: () => null },
      window: {
        history: {
          pushState: (state, title, url) => pushStateCalls.push({ state, title, url })
        },
        addEventListener: (ev, fn) => {
          listeners[ev] = listeners[ev] || [];
          listeners[ev].push(fn);
        },
        dispatchEvent: (ev) => {
          dispatchedEvents.push(ev);
          (listeners[ev.type] || []).forEach(fn => fn(ev));
        }
      }
    };

    vm.runInNewContext(code, sandbox);

    let response = null;
    listeners['MINDX_MAIN_WORLD_RES'] = [(e) => { response = e.detail.result; }];
    sandbox.window.dispatchEvent(new sandbox.CustomEvent('MINDX_MAIN_WORLD_REQ', {
      detail: { reqId: 'r1', action: 'SPA_NAVIGATE_CLASS', payload: { classId: 'abc123' } }
    }));

    assert.strictEqual(pushStateCalls.length, 1);
    assert.strictEqual(pushStateCalls[0].url, '/admin/classes?tab=0&id=%22abc123%22');
    assert.ok(dispatchedEvents.some(e => e.type === 'popstate'));
    assert.strictEqual(response.navigated, true);
  });

  // 3. Class/session reads must use the API for both success and failures.
  await runTest('background.js reads classes and sessions without opening or navigating LMS tabs', async () => {
    const code = fs.readFileSync(path.join(ROOT, 'extension/background.js'), 'utf8');
    let listener;
    let fail = false;
    let tabTouches = 0;
    const db = {};
    const read = async () => {
      if (fail) throw Object.assign(new Error('LMS not available'), { errorCode: 'TOKEN_EXPIRED' });
      return { success: true, sessions: [] };
    };
    const sandbox = {
      console, setTimeout, clearTimeout, Promise, Date, URL,
      lmsApiClient: { selectClassAndScanSessions: read, getCachedSessionsFromContext: read,
        selectSessionAndReadData: read, getCachedSummaryFromContext: read, getCachedStudentsFromContext: read },
      chrome: {
        action: { onClicked: { addListener() {} } },
        runtime: { onMessage: { addListener(fn) { listener = fn; } } },
        storage: { local: { get: async () => db, set: async values => Object.assign(db, values) } },
        tabs: Object.fromEntries(['query', 'get', 'create', 'update', 'sendMessage', 'reload'].map(key => [key, async () => { tabTouches++; throw new Error('Unexpected tab operation'); }]))
      }
    };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'extension/services/commentService.js'), 'utf8'), sandbox);
    vm.runInNewContext(code, sandbox);
    for (const type of ['API_SELECT_CLASS', 'API_GET_SESSIONS', 'API_SELECT_SESSION', 'API_GET_SUMMARY', 'API_GET_STUDENTS']) {
      fail = false;
      const success = await new Promise(resolve => listener({ type, payload: { classId: 'test', sessionNumber: 1 } }, {}, resolve));
      assert.equal(success.success, true);
      fail = true;
      const error = await new Promise(resolve => listener({ type, payload: { classId: 'test', sessionNumber: 1 } }, {}, resolve));
      assert.equal(error.errorCode, 'TOKEN_EXPIRED');
    }
    assert.equal(tabTouches, 0);
  });

  // 4. Test Cache in js/services/apiBridge.js
  await runTest('apiBridge.js caches classes and sessions for 30 minutes and respects forceRefresh', async () => {
    const store = {};
    let bgCalls = [];

    global.chrome = {
      storage: {
        local: {
          get: async (k) => ({ [k]: store[k] }),
          set: async (obj) => Object.assign(store, obj)
        }
      },
      runtime: {
        lastError: null,
        sendMessage: (msg, cb) => {
          bgCalls.push(msg);
          if (msg.type === 'API_GET_CLASSES') {
            cb({ success: true, classes: [{ id: 'c1', classCode: 'ROB-1', roleResolved: true, isLec: true }] });
          } else if (msg.type === 'API_GET_SESSIONS') {
            cb({ success: true, sessions: [{ sessionNumber: 1, title: 'Buổi 1' }] });
          } else {
            cb({ success: true });
          }
        }
      }
    };

    const rawBridge = fs.readFileSync(path.join(ROOT, 'js/services/apiBridge.js'), 'utf8').replace('./classVisibility.js', visibilityUrl)
      .replace('./cacheManager.js', require('node:url').pathToFileURL(path.join(ROOT, 'js/services/cacheManager.js')).href)
      .replace("import { geminiClient } from './geminiClient.js';", 'const geminiClient = {};')
      .replace("import { teacherPointClient } from './teacherPointClient.js';", 'const teacherPointClient = {};')
      .replace("import { curriculumService } from './curriculum.js';", 'const curriculumService = {};');
    const dataUrl = `data:text/javascript;base64,${Buffer.from(rawBridge, 'utf8').toString('base64')}`;
    const {
      apiRequest,
      getCachedClasses,
      setCachedClasses,
      getCachedSessions,
      setCachedSessions,
      CACHE_TTL_MS
    } = await import(dataUrl);

    assert.strictEqual(CACHE_TTL_MS, 30 * 60 * 1000);

    // First call: cache miss -> calls background & writes cache
    const cRes1 = await apiRequest('/api/automation/classes?status=running');
    assert.strictEqual(cRes1.success, true);
    assert.strictEqual(cRes1.fromCache, false);
    assert.strictEqual(bgCalls.length, 1);

    // Second call: cache hit -> 0 background calls
    const cRes2 = await apiRequest('/api/automation/classes?status=running');
    assert.strictEqual(cRes2.success, true);
    assert.strictEqual(cRes2.fromCache, true);
    assert.strictEqual(bgCalls.length, 1);

    // forceRefresh=1 -> calls background again
    const cRes3 = await apiRequest('/api/automation/classes?status=running&forceRefresh=1');
    assert.strictEqual(cRes3.fromCache, false);
    assert.strictEqual(bgCalls.length, 2);

    // Expired cache (> 30 min) -> returns null
    await setCachedClasses([{ id: 'old' }], Date.now() - (31 * 60 * 1000));
    const expired = await getCachedClasses();
    assert.strictEqual(expired, null);

    // Hai tab cùng nạp buổi học không được ghi đè cache của nhau.
    await Promise.all(['rob', 'c4k'].map(id => setCachedSessions(id, [{ sessionNumber: 10 }])));
    assert.ok(await getCachedSessions('rob'));
    assert.ok(await getCachedSessions('c4k'));

    // Sessions cache per classId
    const sRes1 = await apiRequest('/api/automation/sessions?classId=c1');
    assert.strictEqual(sRes1.success, true);
    assert.strictEqual(sRes1.fromCache, false);
    assert.strictEqual(bgCalls.length, 3);

    const sRes2 = await apiRequest('/api/automation/sessions?classId=c1');
    assert.strictEqual(sRes2.fromCache, true);
    assert.strictEqual(bgCalls.length, 3);

    // Expired session cache
    await setCachedSessions('c1', [{ sessionNumber: 1 }], Date.now() - (31 * 60 * 1000));
    assert.strictEqual(await getCachedSessions('c1'), null);

    // Stale 0-based session cache (Buổi 0) should be invalidated automatically
    await setCachedSessions('c-zero', [{ sessionNumber: 0, title: 'Buổi 0' }], Date.now());
    assert.strictEqual(await getCachedSessions('c-zero'), null);
  });

  // 5. CSP Manifest V3 check (no inline onclick="..." attributes in HTML or template strings)
  await runTest('CSP Manifest V3: no inline onclick attributes in HTML/JS files', async () => {
    const files = ['index.html', 'js/tabs/classes.js', 'js/tabs/review.js', 'extension/content-lms.js'];
    for (const f of files) {
      const content = fs.readFileSync(path.join(ROOT, f), 'utf8');
      assert.strictEqual(/\bonclick\s*=\s*["']/i.test(content), false, `Found inline onclick= in ${f}`);
    }
  });

  // 6. Zero-Tab GraphQL Client (extension/lmsQueries.js + extension/lmsApiClient.js)
  await runTest('lmsApiClient.js executes GetClasses, GetClassById, FindAllWithClass, and UpdateSlotComment (summary + studentComment)', async () => {
    const queries = require(path.join(ROOT, 'extension/lmsQueries.js'));
    assert.ok(queries.GET_CLASSES_QUERY.includes('query GetClasses'));
    assert.ok(queries.GET_CLASS_BY_ID_QUERY.includes('query GetClassById'));
    assert.ok(queries.FIND_ALL_WITH_CLASS_QUERY.includes('query FindAllWithClass'));
    assert.ok(queries.UPDATE_SLOT_COMMENT_MUTATION.includes('mutation UpdateSlotComment'));

    const sessionStore = {};
    const graphqlCalls = [];

    global.chrome = {
      storage: {
        session: {
          get: async (k) => ({ [k]: sessionStore[k] }),
          set: async (obj) => Object.assign(sessionStore, obj)
        }
      }
    };

    global.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      graphqlCalls.push({ url, operationName: body.operationName, variables: body.variables });

      if (body.operationName === 'FindInfoInRoleById') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: { users: { findInfoInRoleById: { info: { id: 'teacher-1' }, role: 'TEACHER' } } } })
        };
      }
      if (body.operationName === 'GetClasses') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              classes: {
                data: [
                  {
                    id: 'cls-1',
                    name: 'PVT-ROB-ARMA26',
                    status: 'RUNNING',
                    numberOfSessions: 14,
                    course: { id: 'c1', name: 'Robotics ARM A', shortName: 'ARMA' },
                    teachers: [{ teacher: { id: 'teacher-1', fullName: 'Nguyễn Anh Tuấn' }, role: { shortName: 'LEC' } }],
                    slots: []
                  },
                  {
                    id: 'cls-2',
                    name: 'OLD-CLASS',
                    status: 'FINISHED',
                    numberOfSessions: 14,
                    course: { id: 'c2', name: 'Old', shortName: 'OLD' },
                    teachers: [],
                    slots: []
                  }
                ]
              }
            }
          })
        };
      }
      if (body.operationName === 'GetClassById') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              classesById: {
                id: 'cls-1',
                name: 'PVT-ROB-ARMA26',
                classSites: [{ _id: 'site-1', name: 'PVT' }],
                courseProcessId: 'cp-1',
                courseProcess: {
                  id: 'cp-1',
                  defaultCommentAreas: [{ id: 'area-1', type: 'CONTENT', fieldName: 'content' }]
                },
                slots: [
                  {
                    _id: 'slot-3',
                    index: 3,
                    date: '2026-11-20T10:00:00.000Z',
                    summary: '<p>Bài 3: OOP</p>',
                    studentAttendance: [
                      {
                        _id: 'att-1',
                        status: 'ATTENDED',
                        comment: '<p>Học tốt</p>',
                        sendCommentStatus: 'SENT',
                        commentStatus: { status: 'APPROVED' },
                        student: { id: 'st-1', fullName: 'Nguyễn Minh An' }
                      },
                      {
                        _id: 'att-2',
                        status: 'ABSENT',
                        comment: '',
                        student: { id: 'st-2', fullName: 'Trần Bảo Bình' }
                      }
                    ]
                  }
                ],
                students: []
              }
            }
          })
        };
      }
      if (body.operationName === 'FindAllWithClass') {
        return { ok: true, status: 200, json: async () => ({ data: { findAllWithClass: [] } }) };
      }
      if (body.operationName === 'UpdateSlotComment') {
        return { ok: true, status: 200, json: async () => ({ data: { classes: { updateSlotComment: { id: 'cls-1', slots: [] } } } }) };
      }
      throw new Error(`Unexpected op: ${body.operationName}`);
    };

    const client = require(path.join(ROOT, 'extension/lmsApiClient.js'));
    client.resetContexts();

    // Create a valid mock JWT (exp 1h in the future)
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ id: 'user-1', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    const mockJwt = `${header}.${payload}.sig`;
    await client.saveJwtToken(mockJwt);

    // 1. SCAN_CLASSES
    const clsRes = await client.scanClasses({ status: 'running' });
    assert.strictEqual(clsRes.success, true);
    assert.strictEqual(clsRes.classes.length, 1);
    assert.strictEqual(clsRes.classes[0].classCode, 'PVT-ROB-ARMA26');

    // 2. SELECT_CLASS & SCAN_SESSIONS
    const sessRes = await client.selectClassAndScanSessions('cls-1');
    assert.strictEqual(sessRes.success, true);
    assert.strictEqual(sessRes.sessions.length, 1);
    assert.strictEqual(sessRes.sessions[0].sessionNumber, 3);
    assert.strictEqual(sessRes.sessions[0].isAvailable, true);

    // 3. SELECT_SESSION & READ_SUMMARY_AND_STUDENTS
    const readRes = await client.selectSessionAndReadData(3);
    assert.strictEqual(readRes.success, true);
    assert.strictEqual(readRes.summary, 'Bài 3: OOP');
    assert.strictEqual(readRes.students.length, 2);
    assert.strictEqual(readRes.students[0].attendance, 'PRESENT');
    assert.strictEqual(readRes.students[1].attendance, 'ABSENT');

    // 4. SAVE_SUMMARY
    const sumSave = await client.saveSummary({ content: 'Tóm tắt mới' });
    assert.strictEqual(sumSave.success, true);
    const sumCall = graphqlCalls.find(c => c.operationName === 'UpdateSlotComment' && c.variables.payload.summary);
    assert.ok(sumCall);
    assert.strictEqual(sumCall.variables.payload.summary, '<p>Tóm tắt mới</p>');
    assert.strictEqual(sumCall.variables.payload.classSiteId, 'site-1');

    // 5. SAVE_SINGLE_COMMENT
    const stSave = await client.saveSingleComment({ studentName: 'Nguyễn Minh An', commentText: 'Rất tích cực' });
    assert.strictEqual(stSave.success, true);
    assert.strictEqual(stSave.status, 'VERIFIED');
    const stCall = graphqlCalls.find(c => c.operationName === 'UpdateSlotComment' && c.variables.payload.studentComment);
    assert.ok(stCall);
    assert.strictEqual(stCall.variables.payload.studentComment.studentAttendanceId, 'att-1');
    assert.strictEqual(stCall.variables.payload.studentComment.byAreas[0].commentAreaId, 'area-1');
  });

  // 7. Zero-based slot.index mapping (PVT-ROB-ARMI24: 21/11 -> #11, 28/11 -> #12)
  await runTest('lmsApiClient.js maps 0-based slot.index (index 10 on 21/11 -> Buổi 11) and saves to exact slotId & sessionNumber', async () => {
    const updatePayloads = [];
    const zeroBasedSlots = Array.from({ length: 12 }, (_, idx) => {
      if (idx === 10) {
        return {
          _id: 'slot-11-id',
          index: 10,
          date: '2026-11-21T09:00:00.000Z',
          summary: '<p>Buổi 11</p>',
          studentAttendance: [
            { _id: 'att-khang', status: 'ATTENDED', comment: '', student: { id: 'st-khang', fullName: 'Phạm Trần Phúc Khang' } },
            { _id: 'att-phat', status: 'ABSENT', comment: '', student: { id: 'st-phat', fullName: 'Nguyễn Tiến An Phát' } }
          ]
        };
      }
      if (idx === 11) {
        return {
          _id: 'slot-12-id',
          index: 11,
          date: '2026-11-28T09:00:00.000Z',
          summary: '',
          studentAttendance: []
        };
      }
      return {
        _id: `slot-${idx + 1}-id`,
        index: idx,
        date: `2026-09-${String(idx + 1).padStart(2, '0')}T09:00:00.000Z`,
        summary: '',
        studentAttendance: []
      };
    });

    // Reverse order to verify sorting by index
    const shuffledSlots = [...zeroBasedSlots].reverse();

    global.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.operationName === 'GetClassById') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              classesById: {
                id: 'cls-armi24',
                name: 'PVT-ROB-ARMI24',
                classSites: [{ _id: 'site-armi24', name: 'PVT' }],
                courseProcessId: 'cp-armi24',
                courseProcess: { id: 'cp-armi24', defaultCommentAreas: [{ id: 'area-armi24', type: 'CONTENT' }] },
                slots: shuffledSlots,
                students: []
              }
            }
          })
        };
      }
      if (body.operationName === 'FindAllWithClass') {
        return { ok: true, status: 200, json: async () => ({ data: { findAllWithClass: [] } }) };
      }
      if (body.operationName === 'UpdateSlotComment') {
        updatePayloads.push(body.variables.payload);
        return { ok: true, status: 200, json: async () => ({ data: { classes: { updateSlotComment: { id: 'cls-armi24', slots: [] } } } }) };
      }
      throw new Error(`Unexpected op: ${body.operationName}`);
    };

    const client = require(path.join(ROOT, 'extension/lmsApiClient.js'));
    client.resetContexts();

    const sessRes = await client.selectClassAndScanSessions('cls-armi24');
    assert.strictEqual(sessRes.sessions.length, 12);

    const session11 = sessRes.sessions.find(s => s.slotId === 'slot-11-id');
    const session12 = sessRes.sessions.find(s => s.slotId === 'slot-12-id');
    assert.ok(session11);
    assert.ok(session12);
    assert.strictEqual(session11.sessionNumber, 11);
    assert.strictEqual(session11.title, 'Buổi 11 (21/11)');
    assert.strictEqual(session12.sessionNumber, 12);
    assert.strictEqual(session12.title, 'Buổi 12 (28/11)');

    const read11 = await client.selectSessionAndReadData(11);
    assert.strictEqual(read11.sessionNumber, 11);
    assert.strictEqual(read11.students[0].name, 'Phạm Trần Phúc Khang');

    // Simulate MV3 Service Worker sleep (clear in-memory contexts)
    client.resetContexts();

    await client.saveSummary({ content: 'Tóm tắt buổi 11' });
    await client.saveSingleComment({ studentName: 'Phạm Trần Phúc Khang', commentText: 'Nhận xét buổi 11' });

    assert.strictEqual(updatePayloads.length, 2);
    assert.strictEqual(updatePayloads[0].slotId, 'slot-11-id');
    assert.strictEqual(updatePayloads[0].sessionNumber, 11);
    assert.strictEqual(updatePayloads[1].slotId, 'slot-11-id');
    assert.strictEqual(updatePayloads[1].sessionNumber, 11);
  });

  // 8. Comment Styles Test 1 — Persistence (Lưu & Đọc Custom)
  await runTest('CommentStyles Test 1: saveCommentStyleConfig & loadCommentStyleConfig persist custom mode and bullets format across reload', async () => {
    const localMap = {};
    const chromeMap = {};
    global.localStorage = {
      getItem: (k) => (k in localMap ? localMap[k] : null),
      setItem: (k, v) => { localMap[k] = String(v); }
    };
    global.chrome = {
      storage: {
        local: {
          get: async (k) => ({ [k]: chromeMap[k] }),
          set: async (obj) => Object.assign(chromeMap, obj)
        }
      }
    };

    const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
    const url1 = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;
    const mod1 = await import(url1);

    await mod1.saveCommentStyleConfig({
      mode: 'custom',
      customCriteria: 'Thái độ học tập, Kỹ năng lắp ráp, Kỹ năng lập trình',
      outputFormat: 'bullets'
    });

    // Simulate page reload by importing a fresh module instance (bust URL with comment)
    const url2 = `data:text/javascript;base64,${Buffer.from(rawStyles + '\n// reload', 'utf8').toString('base64')}`;
    const mod2 = await import(url2);
    const loaded = await mod2.loadCommentStyleConfig();

    assert.strictEqual(loaded.mode, 'custom');
    assert.strictEqual(loaded.customCriteria, 'Thái độ học tập, Kỹ năng lắp ráp, Kỹ năng lập trình');
    assert.strictEqual(loaded.outputFormat, 'bullets');
    assert.strictEqual(chromeMap.commentStyleConfig.mode, 'custom');
    assert.strictEqual(JSON.parse(localMap.commentStyleConfig).outputFormat, 'bullets');
  });

  // 9. Comment Styles Test 2 — buildStylePrompt() Preset & Concise
  await runTest('CommentStyles Test 2: buildStylePrompt generates distinct prompts for 5 presets and enforces length on concise', async () => {
    const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
    const url = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;
    const { COMMENT_PRESETS, buildStylePrompt } = await import(url);

    assert.strictEqual(COMMENT_PRESETS.length, 5);
    const prompts = new Set();
    for (const preset of COMMENT_PRESETS) {
      const prompt = buildStylePrompt({ mode: 'preset', presetId: preset.id });
      assert.ok(prompt.includes(preset.name));
      assert.ok(prompt.includes('KHÔNG dùng ký tự Markdown'));
      prompts.add(prompt);
    }
    assert.strictEqual(prompts.size, 5);

    const concisePrompt = buildStylePrompt({ mode: 'preset', presetId: 'concise' });
    assert.ok(concisePrompt.includes('2–3 câu'));
    assert.ok(concisePrompt.includes('dưới 50 từ'));
  });

  // 10. Comment Styles Test 3 — buildStylePrompt() Custom Bullets, Paragraph & Empty Fallback
  await runTest('CommentStyles Test 3: buildStylePrompt handles custom bullets, custom paragraph, and empty fallback', async () => {
    const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
    const url = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;
    const { buildStylePrompt } = await import(url);

    const bullets = buildStylePrompt({
      mode: 'custom',
      customCriteria: 'Thái độ học tập, Kỹ năng lắp ráp, Kỹ năng lập trình',
      outputFormat: 'bullets'
    });
    assert.ok(bullets.includes('- Thái độ học tập:'));
    assert.ok(bullets.includes('- Kỹ năng lắp ráp:'));
    assert.ok(bullets.includes('- Kỹ năng lập trình:'));

    const para = buildStylePrompt({
      mode: 'custom',
      customCriteria: 'Thái độ học tập, Kỹ năng lắp ráp, Kỹ năng lập trình',
      outputFormat: 'paragraph'
    });
    assert.ok(para.includes('1. Thái độ học tập'));
    assert.ok(para.includes('1 đoạn văn liền mạch'));

    const fallback = buildStylePrompt({ mode: 'custom', customCriteria: '   ', outputFormat: 'bullets' });
    assert.ok(fallback.includes('Chuẩn sư phạm'));
  });

  // 11. Comment Styles Test 4 — Style Signature & Regeneration Trigger
  await runTest('CommentStyles Test 4: getStyleSignature changes whenever mode, presetId, customCriteria, or outputFormat changes', async () => {
    const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
    const url = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;
    const { getStyleSignature } = await import(url);

    const s1 = getStyleSignature({ mode: 'preset', presetId: 'standard', customCriteria: '', outputFormat: 'paragraph' });
    const s2 = getStyleSignature({ mode: 'preset', presetId: 'concise', customCriteria: '', outputFormat: 'paragraph' });
    const s3 = getStyleSignature({ mode: 'custom', presetId: 'concise', customCriteria: 'A, B', outputFormat: 'paragraph' });
    const s4 = getStyleSignature({ mode: 'custom', presetId: 'concise', customCriteria: 'A, B', outputFormat: 'bullets' });
    const s5 = getStyleSignature({ mode: 'custom', presetId: 'concise', customCriteria: 'A, B, C', outputFormat: 'bullets' });

    const unique = new Set([s1, s2, s3, s4, s5]);
    assert.strictEqual(unique.size, 5);
  });

  // 12. Comment Styles Test 5 — End-to-End Gemini Payload & Strict No-Fallback Error Propagation
  await runTest('CommentStyles Test 5: GeminiClient sends apiKey, systemInstruction stylePrompt, custom criteria bullets, and throws instead of falling back', async () => {
    const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
    const stylesUrl = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;
    const rawProviders = fs.readFileSync(path.join(ROOT, 'js/config/aiProviders.js'), 'utf8');
    const providersUrl = `data:text/javascript;base64,${Buffer.from(rawProviders, 'utf8').toString('base64')}`;

    const rawGemini = fs.readFileSync(path.join(ROOT, 'js/services/geminiClient.js'), 'utf8')
      .replace("from '../config/commentStyles.js'", `from '${stylesUrl}'`)
      .replace("from '../config/aiProviders.js'", `from '${providersUrl}'`);
    const geminiUrl = `data:text/javascript;base64,${Buffer.from(rawGemini, 'utf8').toString('base64')}`;
    const { geminiClient } = await import(geminiUrl);

    let capturedBody = null;
    let capturedHeaders = null;
    global.fetch = async (url, opts) => {
      capturedHeaders = opts && opts.headers ? opts.headers : null;
      capturedBody = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{
            content: {
              parts: [{
                text: '- Thái độ học tập: Con tập trung tốt.\n- Kỹ năng lắp ráp: Con lắp chắc chắn.\n- Kỹ năng lập trình: Con lập trình đúng logic.'
              }]
            }
          }]
        })
      };
    };

    const multiLineSummary = '- Nội dung trọng tâm: Lắp ráp và điều khiển robot.\n- Kiến thức: VEX GO.';
    const result = await geminiClient.generateStudentComment(
      { name: 'Nguyễn Minh An', rating: 'Giỏi', note: 'Tập trung tốt', studentIndex: 0 },
      { classCode: 'PVT-ROB-ARMA26', title: 'Buổi 5', sessionNumber: 5, summary: multiLineSummary },
      'AIzaFakeKey123',
      'gemini-2.0-flash',
      {
        mode: 'custom',
        presetId: 'standard',
        customCriteria: 'Thái độ học tập, Kỹ năng lắp ráp, Kỹ năng lập trình',
        outputFormat: 'bullets'
      }
    );

    assert.strictEqual(capturedHeaders['x-goog-api-key'], 'AIzaFakeKey123');
    assert.strictEqual(capturedBody.generationConfig.maxOutputTokens, 1536);
    assert.ok(result.includes('- Thái độ học tập:'));
    assert.strictEqual(result.includes('Con có một buổi học thật sự nổi bật'), false);

    // Verify Gemini 3 Flash Preview uses 1-call SSE streaming JSON batch with thinkingLevel = 'MINIMAL' & progressive onStream
    let batchFetchCount = 0;
    let capturedStreamUrl = '';
    let capturedG3Config = null;
    const streamEvents = [];
    const sseChunks = [
      'data: {"candidates":[{"content":{"parts":[{"text":"[{\\"id\\":0,\\"comment\\":\\"- Thái độ: Con rất "}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"tập trung.\\"},{\\"id\\":1,\\"comment\\":\\"- Thái độ: "}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"Con chăm chỉ.\\"},{\\"id\\":2,\\"comment\\":\\"- Thái độ: Con chủ động.\\"}]"}]}}]}\n\n'
    ];

    global.fetch = async (url, opts) => {
      batchFetchCount++;
      capturedStreamUrl = url;
      capturedG3Config = JSON.parse(opts.body).generationConfig;
      const encoder = new TextEncoder();
      let chunkIdx = 0;
      return {
        ok: true,
        status: 200,
        body: {
          getReader() {
            return {
              async read() {
                if (chunkIdx < sseChunks.length) {
                  return { value: encoder.encode(sseChunks[chunkIdx++]), done: false };
                }
                return { value: undefined, done: true };
              }
            };
          }
        }
      };
    };

    const batchRes = await geminiClient.generateBatchComments(
      [
        { name: 'HS 1', attendance: 'PRESENT', rating: 'Giỏi' },
        { name: 'HS 2', attendance: 'ABSENT', rating: 'Khá' },
        { name: 'HS 3', attendance: 'PRESENT', rating: 'Khá' },
        { name: 'HS 4', attendance: 'PRESENT', rating: 'Giỏi' }
      ],
      { classCode: 'ROB-1', title: 'Buổi 1', sessionNumber: 1, summary: 'Test' },
      'AIzaFakeKey123',
      'gemini-3-flash-preview',
      { mode: 'custom', customCriteria: 'Thái độ', outputFormat: 'bullets' },
      null,
      (ev) => streamEvents.push(ev)
    );
    assert.strictEqual(batchFetchCount, 1, 'Expected exactly 1 Gemini API call for entire batch');
    assert.ok(capturedStreamUrl.includes(':streamGenerateContent?alt=sse'));
    assert.strictEqual(capturedG3Config.thinkingConfig.thinkingLevel, 'MINIMAL');
    assert.strictEqual(capturedG3Config.responseMimeType, 'application/json');
    assert.ok(streamEvents.some(e => e.batchId === 0 && !e.done && e.comment.includes('Con rất ')));
    assert.strictEqual(batchRes.length, 4);
    assert.strictEqual(batchRes[1].skipped, true);
    assert.strictEqual(batchRes[0].comment, '- Thái độ: Con rất tập trung.');
    assert.strictEqual(batchRes[2].comment, '- Thái độ: Con chăm chỉ.');
    assert.strictEqual(batchRes[3].comment, '- Thái độ: Con chủ động.');

    const sysText = capturedBody.systemInstruction.parts[0].text;
    const userText = capturedBody.contents[0].parts[0].text;
    assert.ok(sysText.includes('Thái độ học tập'));
    assert.ok(sysText.includes('Kỹ năng lắp ráp'));
    assert.ok(sysText.includes('Kỹ năng lập trình'));
    assert.ok(sysText.includes('- Thái độ học tập:'));
    assert.ok(userText.includes('- Thái độ học tập:'));
    assert.strictEqual(userText.includes('trong chủ đề "- Nội dung trọng tâm:'), false);

    // Verify missing API key throws an explicit error (no silent hardcoded fallback)
    await assert.rejects(
      () => geminiClient.generateStudentComment(
        { name: 'Trần Hữu Dương', rating: 'Khá', note: 'Tập trung tốt', studentIndex: 1 },
        { classCode: 'PVT-ROB-ARMA24', title: 'Buổi 12', sessionNumber: 12, summary: 'Giải đề cuối khóa' },
        '',
        'gemini-2.0-flash',
        { mode: 'custom', customCriteria: 'Thái độ học tập, Kỹ năng lắp ráp, Kỹ năng lập trình', outputFormat: 'bullets' }
      ),
      /API Key/i
    );

    // Verify API HTTP error throws instead of returning hardcoded template
    global.fetch = async () => ({
      ok: false,
      status: 403,
      json: async () => ({ error: { message: 'API key not valid' } })
    });
    await assert.rejects(
      () => geminiClient.generateStudentComment(
        { name: 'Trần Hữu Dương', rating: 'Khá', note: '', studentIndex: 1 },
        { classCode: 'PVT-ROB-ARMA24', title: 'Buổi 12', sessionNumber: 12, summary: 'Giải đề' },
        'AIzaInvalidKey',
        'gemini-2.0-flash',
        { mode: 'preset', presetId: 'standard' }
      ),
      /API key not valid/i
    );
  });

  // 14. Dynamic Gemini models.list & Auto model selection
  await runTest('GeminiClient listModels filters non-text models and auto-selects latest Flash model', async () => {
    const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
    const stylesUrl = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;
    const rawProviders = fs.readFileSync(path.join(ROOT, 'js/config/aiProviders.js'), 'utf8');
    const providersUrl = `data:text/javascript;base64,${Buffer.from(rawProviders, 'utf8').toString('base64')}`;

    const rawGemini = fs.readFileSync(path.join(ROOT, 'js/services/geminiClient.js'), 'utf8')
      .replace("from '../config/commentStyles.js'", `from '${stylesUrl}'`)
      .replace("from '../config/aiProviders.js'", `from '${providersUrl}'`);
    const geminiUrl = `data:text/javascript;base64,${Buffer.from(rawGemini, 'utf8').toString('base64')}`;
    const { geminiClient } = await import(geminiUrl);

    let calledGenerateUrl = '';
    let capturedHeaders = null;
    global.fetch = async (url, opts) => {
      capturedHeaders = opts && opts.headers ? opts.headers : null;
      if (url.endsWith('/v1beta/models')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            models: [
              { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
              { name: 'models/gemini-3-pro-image', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash-lite', displayName: 'Gemini 2.5 Flash-Lite', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.1-pro-preview', displayName: 'Gemini 3.1 Pro Preview', supportedGenerationMethods: ['generateContent'] }
            ]
          })
        };
      }
      calledGenerateUrl = url;
      return {
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] })
      };
    };

    const listRes = await geminiClient.listModels('AQ.TestAuthKey', { forceRefresh: true });
    assert.strictEqual(listRes.success, true);
    assert.strictEqual(listRes.models.length, 3);
    assert.strictEqual(listRes.recommendedModel, 'gemini-3.8-flash');
    assert.strictEqual(capturedHeaders['x-goog-api-key'], 'AQ.TestAuthKey');

    const testRes = await geminiClient.testConnection('AQ.TestAuthKey', 'auto');
    assert.strictEqual(testRes.success, true);
    assert.strictEqual(testRes.resolvedModel, 'gemini-3.8-flash');
    assert.ok(calledGenerateUrl.includes('/models/gemini-3.8-flash:generateContent'));
    assert.strictEqual(capturedHeaders['x-goog-api-key'], 'AQ.TestAuthKey');
  });

  // 13. Comment Styles Test 6 — UI & CSP Compliance
  await runTest('CommentStyles Test 6: index.html has no conflicting #cfg-gemini-style dropdown and 0 inline events/scripts', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.strictEqual(html.includes('cfg-gemini-style'), false, 'Found conflicting old #cfg-gemini-style dropdown');
    assert.strictEqual(/<script\b(?![^>]*\bsrc=)[^>]*>/i.test(html), false, 'Found inline <script> in index.html');

    const files = ['index.html', 'js/tabs/config.js', 'js/tabs/students.js', 'js/tabs/classes.js', 'js/tabs/review.js'];
    for (const f of files) {
      const content = fs.readFileSync(path.join(ROOT, f), 'utf8');
      assert.strictEqual(/\bon(click|change|input|submit)\s*=\s*["']/i.test(content), false, `Found inline event in ${f}`);
    }
  });

  // 16. Multi-Provider Test 1 — detectProviderFromKey()
  await runTest('Multi-Provider Test 1: detectProviderFromKey() detects Gemini, Groq, OpenRouter, and OpenAI prefixes', async () => {
    const rawProviders = fs.readFileSync(path.join(ROOT, 'js/config/aiProviders.js'), 'utf8');
    const providersUrl = `data:text/javascript;base64,${Buffer.from(rawProviders, 'utf8').toString('base64')}`;
    const { detectProviderFromKey } = await import(providersUrl);

    assert.strictEqual(detectProviderFromKey('AIzaSyD123456789'), 'gemini');
    assert.strictEqual(detectProviderFromKey('gsk_abc123xyz'), 'groq');
    assert.strictEqual(detectProviderFromKey('sk-or-v1-abc123'), 'openrouter');
    assert.strictEqual(detectProviderFromKey('sk-proj-abc123'), 'openai');
    assert.strictEqual(detectProviderFromKey('sk-abc123'), 'openai');
    assert.strictEqual(detectProviderFromKey('unknown-key'), null);
    assert.strictEqual(detectProviderFromKey(''), null);
  });

  // 17. Multi-Provider Test 2 — pickBestEconomicalModel() & dead/unusable model filtering
  await runTest('Multi-Provider Test 2: pickBestEconomicalModel() picks cheapest/fastest model and filters dead/unusable/reasoning models', async () => {
    const rawProviders = fs.readFileSync(path.join(ROOT, 'js/config/aiProviders.js'), 'utf8');
    const providersUrl = `data:text/javascript;base64,${Buffer.from(rawProviders, 'utf8').toString('base64')}`;
    const { pickBestEconomicalModel, filterEconomicalModels, isExcludedModel } = await import(providersUrl);

    const geminiModels = [
      { id: 'gemini-2.5-pro' },
      { id: 'gemini-2.0-flash' },
      { id: 'gemini-2.5-flash' },
      { id: 'gemini-3.8-live' },
      { id: 'gemini-nano-banana-2.1' },
      { id: 'gemma-3-27b-it' },
      { id: 'gemini-2.5-flash-lite' },
      { id: 'gemini-2.5-flash-image' }
    ];
    assert.strictEqual(pickBestEconomicalModel('gemini', geminiModels), 'gemini-2.5-flash-lite');
    const filteredGemini = filterEconomicalModels('gemini', geminiModels);
    assert.strictEqual(filteredGemini.length, 1);
    assert.strictEqual(filteredGemini[0].id, 'gemini-2.5-flash-lite');

    const openaiModels = [
      { id: 'o1-preview' },
      { id: 'o3-mini' },
      { id: 'gpt-3.5-turbo' },
      { id: 'babbage-002' },
      { id: 'gpt-4o' },
      { id: 'gpt-4o-mini' },
      { id: 'gpt-4.1-mini' },
      { id: 'tts-1' }
    ];
    assert.strictEqual(pickBestEconomicalModel('openai', openaiModels), 'gpt-4.1-mini');
    assert.strictEqual(filterEconomicalModels('openai', openaiModels).some(m => (
      m.id.startsWith('o1') || m.id.startsWith('o3') || m.id === 'tts-1' || m.id === 'gpt-3.5-turbo' || m.id === 'babbage-002'
    )), false);

    const groqModels = [
      { id: 'whisper-large-v3' },
      { id: 'llama-3.3-70b-versatile' },
      { id: 'qwen-qwq-32b' },
      { id: 'meta-llama/llama-guard-4-12b' },
      { id: 'canopylabs/orpheus-v1-english' },
      { id: 'groq/compound' },
      { id: 'llama-3.1-8b-instant' },
      { id: 'openai/gpt-oss-20b' }
    ];
    assert.strictEqual(pickBestEconomicalModel('groq', groqModels), 'llama-3.1-8b-instant');
    assert.deepStrictEqual(
      filterEconomicalModels('groq', groqModels).map(m => m.id),
      ['llama-3.1-8b-instant', 'openai/gpt-oss-20b']
    );

    const deepseekModels = [
      { id: 'deepseek-reasoner' },
      { id: 'deepseek-chat' }
    ];
    assert.strictEqual(pickBestEconomicalModel('deepseek', deepseekModels), 'deepseek-chat');
    assert.strictEqual(filterEconomicalModels('deepseek', deepseekModels).some(m => m.id.includes('reasoner')), false);

    const openrouterModels = [
      { id: 'openai/gpt-4o-mini' },
      { id: 'google/gemini-2.0-flash-exp:free' },
      { id: 'google/gemini-2.5-flash-lite:free' },
      { id: 'meta-llama/llama-3.3-70b-instruct:free' }
    ];
    assert.strictEqual(pickBestEconomicalModel('openrouter', openrouterModels), 'meta-llama/llama-3.3-70b-instruct:free');
    assert.strictEqual(isExcludedModel('openrouter', 'google/gemini-2.0-flash-exp:free'), true);
    assert.strictEqual(isExcludedModel('openrouter', 'google/gemini-2.5-flash-lite:free'), true);
    assert.strictEqual(isExcludedModel('openrouter', 'openrouter/free'), false);
  });

  // 18. Multi-Provider Test 3 — Payload & commentStyleConfig for both Gemini and OpenAI-compatible
  await runTest('Multi-Provider Test 3: Gemini and OpenAI-compatible payloads include commentStyleConfig and token limits', async () => {
    const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
    const stylesUrl = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;
    const rawProviders = fs.readFileSync(path.join(ROOT, 'js/config/aiProviders.js'), 'utf8');
    const providersUrl = `data:text/javascript;base64,${Buffer.from(rawProviders, 'utf8').toString('base64')}`;

    const rawGemini = fs.readFileSync(path.join(ROOT, 'js/services/geminiClient.js'), 'utf8')
      .replace("from '../config/commentStyles.js'", `from '${stylesUrl}'`)
      .replace("from '../config/aiProviders.js'", `from '${providersUrl}'`);
    const geminiUrl = `data:text/javascript;base64,${Buffer.from(rawGemini, 'utf8').toString('base64')}`;
    const { geminiClient } = await import(geminiUrl);

    const styleConfig = {
      mode: 'custom',
      presetId: 'standard',
      customCriteria: 'Thái độ học tập, Kỹ năng lập trình',
      outputFormat: 'bullets'
    };

    let capturedGroqUrl = '';
    let capturedGroqAuth = '';
    let capturedGroqBody = null;
    global.fetch = async (url, opts) => {
      capturedGroqUrl = url;
      capturedGroqAuth = opts.headers.Authorization;
      capturedGroqBody = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: '- Thái độ học tập: Tốt.\n- Kỹ năng lập trình: Khá.' } }]
        })
      };
    };

    const groqComment = await geminiClient.generateStudentComment(
      { name: 'HS A', rating: 'Giỏi', note: 'Chăm chỉ', studentIndex: 0 },
      { classCode: 'C4K-1', title: 'Buổi 2', sessionNumber: 2, summary: 'Biến và vòng lặp' },
      'gsk_TestGroqKey',
      'llama-3.1-8b-instant',
      styleConfig,
      'groq'
    );

    assert.strictEqual(capturedGroqUrl, 'https://api.groq.com/openai/v1/chat/completions');
    assert.strictEqual(capturedGroqAuth, 'Bearer gsk_TestGroqKey');
    assert.strictEqual(capturedGroqBody.model, 'llama-3.1-8b-instant');
    assert.strictEqual(capturedGroqBody.max_tokens, 1536);
    assert.strictEqual(capturedGroqBody.messages[0].role, 'system');
    assert.ok(capturedGroqBody.messages[0].content.includes('Thái độ học tập'));
    assert.ok(capturedGroqBody.messages[0].content.includes('Kỹ năng lập trình'));
    assert.ok(groqComment.includes('- Thái độ học tập:'));

    // Verify testConnection uses max_tokens: 10 and "Trả lời: OK"
    let capturedTestBody = null;
    global.fetch = async (_url, opts) => {
      capturedTestBody = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: 'OK' } }] })
      };
    };
    const testRes = await geminiClient.testConnection('gsk_TestGroqKey', 'llama-3.1-8b-instant', 'groq');
    assert.strictEqual(testRes.success, true);
    assert.strictEqual(capturedTestBody.max_tokens, 10);
    assert.strictEqual(capturedTestBody.messages[0].content, 'Trả lời: OK');
  });

  // (Curriculum tests 19-30 & 45-47 migrated to src/tests/curriculum.test.mjs)

  // 31. Task 1: API-only saving (Zero-Tab GraphQL) — no DOM fallback on save Summary/Comment/Checkpoint, Fail-Fast on GraphQL error
  await runTest('Task 1 API-only save: content-lms.js removes DOM save actions; background.js never opens/messages LMS tab on save or error (Fail-Fast)', async () => {
    const contentCode = fs.readFileSync(path.join(ROOT, 'extension/content-lms.js'), 'utf8');
    let contentListener = null;

    const contentSandbox = {
      console,
      setTimeout,
      clearTimeout,
      Promise,
      Date,
      Math,
      Map,
      Set,
      Array,
      Object,
      String,
      Number,
      Boolean,
      RegExp,
      window: {
        location: { href: 'https://lms.mindx.edu.vn/admin/classes' },
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => {},
        getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' })
      },
      document: {
        body: {},
        documentElement: {},
        querySelector: () => null,
        querySelectorAll: () => []
      },
      chrome: {
        runtime: {
          sendMessage: () => Promise.resolve({}),
          onMessage: { addListener: (fn) => { contentListener = fn; } }
        }
      }
    };
    contentSandbox.window.window = contentSandbox.window;
    vm.runInNewContext(contentCode, contentSandbox);

    // Removed DOM save actions must return Unknown LMS action
    for (const removedAction of ['LMS_FILL_SUMMARY', 'LMS_COMMENT_SINGLE', 'LMS_COMMENT_CHECKPOINT']) {
      const res = await new Promise(resolve => contentListener({ action: removedAction }, {}, resolve));
      assert.strictEqual(res.success, false);
      assert.ok(String(res.error || '').includes('Unknown LMS action'), `Expected Unknown LMS action for ${removedAction}`);
    }

    // Retained login error check action must still work
    const loginErrRes = await new Promise(resolve => contentListener({ action: 'LMS_CHECK_LOGIN_ERROR' }, {}, resolve));
    assert.strictEqual(loginErrRes.error, null);

    // Now verify background.js API_COMMENT_SINGLE & Port API_FILL_ALL never touch chrome.tabs even on GraphQL error
    const bgCode = fs.readFileSync(path.join(ROOT, 'extension/background.js'), 'utf8');
    let bgMsgListener = null;
    let bgConnectListener = null;
    let tabTouches = 0;
    const storageData = {};
    let shouldFailSummary = false;
    let shouldFailComment = false;

    const mockApiClient = {
      saveSummary: async ({ content }) => {
        if (shouldFailSummary) {
          const err = new Error('GraphQL UpdateSlotComment summary rejected');
          err.errorCode = 'GRAPHQL_ERROR';
          throw err;
        }
        return { success: true, message: `Saved summary: ${content}` };
      },
      saveSingleComment: async ({ studentName, commentText }) => {
        if (shouldFailComment) {
          const err = new Error(`GraphQL UpdateSlotComment failed for ${studentName}`);
          err.errorCode = 'GRAPHQL_ERROR';
          throw err;
        }
        return { success: true, status: 'VERIFIED', studentName, savedContent: commentText };
      }
    };

    const bgSandbox = {
      console,
      setTimeout,
      clearTimeout,
      Promise,
      Date,
      URL,
      AbortController,
      globalThis: {},
      chrome: {
        action: { onClicked: { addListener: () => {} } },
        runtime: {
          getURL: (p) => `chrome-extension://id/${p}`,
          onMessage: { addListener: (fn) => { bgMsgListener = fn; } },
          onConnect: { addListener: (fn) => { bgConnectListener = fn; } }
        },
        storage: {
          local: {
            get: async (k) => ({ [k]: storageData[k] }),
            set: async (obj) => Object.assign(storageData, obj)
          }
        },
        tabs: {
          query: async () => { tabTouches++; return []; },
          get: async () => { tabTouches++; return null; },
          create: async () => { tabTouches++; return { id: 99 }; },
          update: async () => { tabTouches++; return { id: 99 }; },
          sendMessage: async () => { tabTouches++; return { success: false }; },
          onUpdated: { addListener: () => {}, removeListener: () => {} }
        },
        windows: { update: async () => {} },
        scripting: { executeScript: async () => {} }
      }
    };
    bgSandbox.globalThis = bgSandbox;
    bgSandbox.lmsApiClient = mockApiClient;

    bgSandbox.crypto = require('node:crypto').webcrypto;
    bgSandbox.TextEncoder = TextEncoder;
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'extension/services/commentService.js'), 'utf8'), bgSandbox);
    vm.runInNewContext(bgCode, bgSandbox);

    // 1. API_COMMENT_SINGLE success -> 0 tab touches
    const singleOk = await new Promise(resolve => {
      bgMsgListener({
        type: 'API_COMMENT_SINGLE',
        payload: { studentName: 'Nguyễn Minh An', studentId: 'st-1', commentText: 'Học tốt' }
      }, {}, resolve);
    });
    assert.strictEqual(singleOk.success, true);
    assert.strictEqual(singleOk.status, 'SAVED');
    assert.strictEqual(singleOk.verification, 'ACKNOWLEDGED');
    assert.strictEqual(tabTouches, 0);

    // 2. API_COMMENT_SINGLE GraphQL error -> Fail-Fast with exact error, 0 tab touches
    shouldFailComment = true;
    const singleFail = await new Promise(resolve => {
      bgMsgListener({
        type: 'API_COMMENT_SINGLE',
        payload: { studentName: 'Nguyễn Minh An', studentId: 'st-1', commentText: 'Học tốt' }
      }, {}, resolve);
    });
    assert.strictEqual(singleFail.success, false);
    assert.strictEqual(singleFail.errorCode, 'GRAPHQL_ERROR');
    assert.ok(singleFail.error.includes('GraphQL UpdateSlotComment failed'));
    assert.strictEqual(tabTouches, 0, 'Must never touch LMS tab on GraphQL comment failure');

    // 3. Port API_FILL_ALL with Summary GraphQL error -> Fail-Fast immediately, 0 tab touches
    shouldFailSummary = true;
    shouldFailComment = false;
    const portMessages = [];
    let portMsgHandler = null;
    const mockPort = {
      name: 'mindx-batch-worker',
      onDisconnect: { addListener: () => {} },
      onMessage: { addListener: (fn) => { portMsgHandler = fn; } },
      postMessage: (m) => { portMessages.push(m); }
    };
    bgConnectListener(mockPort);

    await portMsgHandler({
      type: 'API_FILL_ALL',
      payload: {
        summary: 'Tóm tắt buổi học',
        students: [{ id: 'st-1', name: 'Nguyễn Minh An', attendance: 'PRESENT', comment: 'Tốt' }]
      }
    });
    const doneMsg = portMessages.find(m => m.type === 'DONE');
    assert.ok(doneMsg, 'Port must emit DONE on Summary Fail-Fast');
    assert.strictEqual(doneMsg.result.success, false);
    assert.strictEqual(doneMsg.result.errorCode, 'GRAPHQL_ERROR');
    assert.ok(doneMsg.result.error.includes('summary rejected'));
    assert.strictEqual(tabTouches, 0, 'Must never touch LMS tab on GraphQL summary failure');

    // Class sync must not open/navigate LMS on ordinary API failures.
    for (const errorCode of ['TOKEN_EXPIRED', 'GRAPHQL_ERROR', 'CONTEXT_CHANGED']) {
      mockApiClient.scanClasses = async () => {
        throw Object.assign(new Error('LMS request failed'), { errorCode });
      };
      const reply = await new Promise(resolve => bgMsgListener({ type: 'API_GET_CLASSES' }, {}, resolve));
      assert.strictEqual(reply.errorCode, errorCode);
      portMessages.length = 0;
      await portMsgHandler({ type: 'API_SYNC_CLASSES' });
      assert.strictEqual(portMessages.find(m => m.type === 'DONE').result.errorCode, errorCode);
      assert.strictEqual(tabTouches, 0, 'Class API failures must not open LMS');
    }
    mockApiClient.scanClasses = async () => ({ success: true, classes: [] });
    const classReply = await new Promise(resolve => bgMsgListener({ type: 'API_GET_CLASSES' }, {}, resolve));
    assert.strictEqual(classReply.success, true);
    assert.strictEqual(tabTouches, 0);

    // 4. Port API_FILL_ALL full success -> 0 tab touches
    shouldFailSummary = false;
    portMessages.length = 0;
    await portMsgHandler({
      type: 'API_FILL_ALL',
      payload: {
        summary: 'Tóm tắt buổi học',
        students: [{ id: 'st-1', name: 'Nguyễn Minh An', attendance: 'PRESENT', comment: 'Tốt' }]
      }
    });
    const doneOk = portMessages.find(m => m.type === 'DONE');
    assert.ok(doneOk);
    assert.strictEqual(doneOk.result.success, true);
    assert.strictEqual(doneOk.savedCount, 1);
    assert.strictEqual(tabTouches, 0, 'Must never touch LMS tab during GraphQL API_FILL_ALL');
    mockApiClient.getStoredAuth = async () => ({ userId: 'teacher' });
    let capturedFinal = null;
    mockApiClient.saveSingleComment = async input => {
      capturedFinal = input;
      return { success: true, status: 'VERIFIED' };
    };
    mockApiClient.saveStudentWork = async () => { throw new Error('Không lưu được sản phẩm'); };
    const partial = await new Promise(resolve => bgMsgListener({
      type: 'API_COMMENT_BATCH', payload: {
        classId: 'C', slotId: 'S', sessionNumber: 14, students: [{ id: 'st-1', name: 'An', comment: 'Tốt',
          finalData: { score: 4 }, studentLetter: { sourceContent: 'Thư' } }]
      }
    }, {}, resolve));
    assert.strictEqual(partial.success, false);
    assert.strictEqual(partial.report.verifiedCount, 0);
    assert.strictEqual(partial.report.details[0].status, 'PARTIAL');
    assert.strictEqual(capturedFinal.finalData.score, 4);
    assert.strictEqual(capturedFinal.studentLetter.sourceContent, 'Thư');
    const originalFinal = capturedFinal;
    mockApiClient.saveStudentWork = async () => ({ success: true, status: 'VERIFIED', work: { id: 'work' } });
    const retryWork = await new Promise(resolve => bgMsgListener({
      type: 'API_COMMENT_SINGLE', payload: { classId: 'C', slotId: 'S', studentName: 'An', studentId: 'st-1', sessionNumber: 14, commentText: 'Tốt', finalData: { score: 4 }, studentLetter: { sourceContent: 'Thư' }, retryPart: 'studentWork' }
    }, {}, resolve));
    assert.strictEqual(retryWork.success, true, JSON.stringify(retryWork));
    assert.strictEqual(capturedFinal, originalFinal, 'Retry sản phẩm không được ghi lại điểm Final');


    let finishWrite;
    mockApiClient.saveSingleComment = () => new Promise(resolve => { finishWrite = resolve; });
    const pending = new Promise(resolve => bgMsgListener({
      type: 'API_COMMENT_SINGLE', payload: { studentName: 'An' }
    }, {}, resolve));
    while (!finishWrite) await Promise.resolve();
    const busy = await new Promise(resolve => bgMsgListener({
      type: 'API_COMMENT_BATCH', payload: { students: [{ name: 'An', comment: 'Tốt' }] }
    }, {}, resolve));
    assert.strictEqual(busy.errorCode, 'BUSY');
    finishWrite({ success: true, status: 'VERIFIED' });
    assert.strictEqual((await pending).success, true);

  });

  function assertLegoSessions(check) {
    for (const code of ['PVT-ROB-KINDB01', 'TK-KINDA02', 'ROB-KINDI03', 'ROB-LEGO01']) {
      assert.strictEqual(check(code, '8'), false, code);
      assert.strictEqual(check(code, 4), false, code);
      assert.strictEqual(check(code, 5), true, code);
      assert.strictEqual(check(code, 9), true, code);
    }
    assert.strictEqual(check('ROB-01', 8, 'Robotics Kinder Basic'), false);
    assert.strictEqual(check('ROB-01', 8, 'LEGO SPIKE Essential'), false);
    assert.strictEqual(check('ROB-01', 9, 'LEGO SPIKE Essential'), true);
    assert.strictEqual(check('ROB-ARMA01', 8), true);
  }

  // 32. Task 2: Checkpoint session detection (ROB & C4K incl. course prefixes), 2-decimal totalScore & Rank thresholds
  await runTest('Task 2 Checkpoint detection & scoring: ROB (4,8), C4K (5,9), 2-decimal totalScore (4.37 -> Rank A) & empty-area fallback', async () => {
    const client = require(path.join(ROOT, 'extension/lmsApiClient.js'));

    // Robotics (with and without explicit ROB) -> sessions 4, 8
    assert.strictEqual(client.isCheckpointSession('PVT-ROB-ARMA26', 4), true);
    assertLegoSessions((...args) => client.isCheckpointSession(...args));
    assert.strictEqual(client.isCheckpointSession('PVT-ROB-ARMA26', 8), true);
    assert.strictEqual(client.isCheckpointSession('PVT-PREB01', 4), true);
    assert.strictEqual(client.isCheckpointSession('TK-SEMII02', 8), true);
    // ROBOGEN -> sessions 5, 9 (exception to Robotics 4, 8), detected via class code or course name
    assert.strictEqual(client.isCheckpointSession('PVT-ROBOGEN01', 5), true);
    assert.strictEqual(client.isCheckpointSession('PVT-ROBOGEN01', 9), true);
    assert.strictEqual(client.isCheckpointSession('PVT-ROBOGEN01', 4), false);
    assert.strictEqual(client.isCheckpointSession('PVT-ROBOGEN01', 8), false);
    assert.strictEqual(client.isCheckpointSession('PVT-ROG-260509', 5), true);
    assert.strictEqual(client.isCheckpointSession('PVT-ROB-260509', 5, 'Robogen - VEX GO'), true);
    assert.strictEqual(client.isCheckpointSession('PVT-ROB-260509', 4, 'Robogen - VEX GO'), false);
    assert.strictEqual(client.isCheckpointSession('PVT-ROB-ARMA26', 5), false);

    // Coding (with and without explicit C4K) -> sessions 5, 9
    assert.strictEqual(client.isCheckpointSession('TT-CSA04-HB', 5), true);
    assert.strictEqual(client.isCheckpointSession('TT-CSA04-HB', 9), true);
    assert.strictEqual(client.isCheckpointSession('QT-C4K-PTB12', 5), true);
    assert.strictEqual(client.isCheckpointSession('PVT-JSB03', 9), true);
    assert.strictEqual(client.isCheckpointSession('TT-CSA04-HB', 4), false);

    // Exact 2-decimal scoring: grades [5, 5, 4] -> competency = 4.67; practice = 4.0; quiz = 4.5
    // total = round2(4.67 * 0.4 + 4.0 * 0.4 + 4.5 * 0.2) = round2(1.868 + 1.6 + 0.9) = 4.37 -> Rank A
    const areas = [
      { id: 'a1', type: 'RATE', name: '[ĐNL] Kiến thức', rates: [{ value: 1 }, { value: 2 }, { value: 3 }, { value: 4 }, { value: 5 }] },
      { id: 'a2', type: 'RATE', name: '[ĐNL] Kỹ năng', rates: [{ value: 1 }, { value: 2 }, { value: 3 }, { value: 4 }, { value: 5 }] },
      { id: 'a3', type: 'RATE', name: '[ĐNL] Thái độ', rates: [{ value: 1 }, { value: 2 }, { value: 3 }, { value: 4 }, { value: 5 }] },
      { id: 'a-gen', type: 'RATE', name: 'Nhận xét chung', rates: [] },
      { id: 'a-parent', type: 'RATE', name: 'Khảo sát phụ huynh', rates: [{ value: 1 }, { value: 5 }] }
    ];
    assert.strictEqual(client.isCompetencyRateArea(areas[0]), true);
    assert.strictEqual(client.isGeneralCommentRateArea(areas[3]), true);
    assert.strictEqual(client.isCompetencyRateArea(areas[3]), false);
    assert.strictEqual(client.isCompetencyRateArea(areas[4]), false);

    const qs9 = Array.from({ length: 10 }, (_, i) => ({ title: `${i + 1}. `, result: i < 9, score: i < 9 ? 0.5 : 0 }));
    const sc = client.computeCheckpointScores({
      rateGrades: { a1: 5, a2: 5, a3: 4 },
      practiceScore: 4.0,
      checkpointQuestions: qs9
    }, areas, null, 'Khá');
    assert.strictEqual(sc.competencyScore, 4.67);
    assert.strictEqual(sc.practiceScore, 4);
    assert.strictEqual(sc.checkpointScore, 4.5);
    assert.strictEqual(sc.totalScore, 4.37);
    assert.strictEqual(sc.rank, 'A');

    // Empty areas fallback (avoid divide by 0 -> defaults to rating grade 5 for Giỏi)
    const scEmpty = client.computeCheckpointScores({
      rateGrades: {},
      practiceScore: 4.5,
      checkpointQuestions: qs9
    }, [], null, 'Giỏi');
    assert.strictEqual(scEmpty.competencyScore, 5);
    assert.strictEqual(scEmpty.totalScore, 4.7);
    assert.strictEqual(scEmpty.rank, 'S');
  });

  // 33. Task 2: End-to-End Checkpoint 100% GraphQL (FindOneStudentCheckpoint + UpdateSlotComment, preserve TA CONTENT, includes ABSENT on Checkpoint)
  await runTest('Task 2 Checkpoint GraphQL E2E: calls FindOneStudentCheckpoint + UpdateSlotComment with CheckPoint payload, preserves TA CONTENT, saves ABSENT on Checkpoint', async () => {
    const queries = require(path.join(ROOT, 'extension/lmsQueries.js'));
    assert.ok(queries.FIND_ONE_STUDENT_CHECKPOINT_QUERY.includes('query FindOneStudentCheckpoint'));

    const sessionStore = {};
    const gqlLog = [];
    global.chrome = {
      storage: {
        local: {
          get: async (k) => ({ [k]: sessionStore[k] }),
          set: async (obj) => Object.assign(sessionStore, obj)
        }
      }
    };

    const dbQuestions = Array.from({ length: 10 }, (_, idx) => ({
      id: `q-db-${idx + 1}`,
      title: `${idx + 1}. `,
      result: false,
      score: 0,
      __typename: 'CheckpointQuestion'
    }));

    global.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      gqlLog.push({ operationName: body.operationName, variables: body.variables });

      if (body.operationName === 'GetClassById') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              classesById: {
                id: 'cls-csa04',
                name: 'TT-CSA04-HB',
                classSites: [{ _id: 'site-tt', name: 'TT' }],
                courseProcessId: 'proc-csa',
                courseProcess: {
                  id: 'proc-csa',
                  defaultCommentAreas: [
                    { id: 'cp-area-default', type: 'CHECKPOINT', name: 'Checkpoint Score', slots: [5, 9], isActive: true, sortOrder: 1 },
                    { id: 'general-rate-id', type: 'RATE', name: 'Nhận xét chung', slots: [5, 9], rates: [], isActive: true, sortOrder: 2 },
                    {
                      id: 'area-kt',
                      type: 'RATE',
                      name: '[ĐNL] Kiến thức thuật toán',
                      slots: [5, 9],
                      rates: [
                        { value: 1, commentSamples: ['Chưa nắm kiến thức cơ bản'] },
                        { value: 4, commentSamples: ['Hiểu tốt kiến thức thuật toán'] },
                        { value: 5, commentSamples: ['Nắm vững xuất sắc toàn bộ kiến thức thuật toán'] }
                      ],
                      isActive: true,
                      sortOrder: 3
                    },
                    {
                      id: 'area-kn',
                      type: 'RATE',
                      name: '[ĐNL] Kỹ năng lập trình & thuyết trình',
                      slots: [5, 9],
                      rates: [
                        { value: 1, commentSamples: ['Cần hỗ trợ nhiều khi code'] },
                        { value: 5, commentSamples: ['Code mạch lạc và thuyết trình tự tin'] }
                      ],
                      isActive: true,
                      sortOrder: 4
                    },
                    {
                      id: 'area-td',
                      type: 'RATE',
                      name: '[ĐNL] Thái độ học tập',
                      slots: [5, 9],
                      rates: [
                        { value: 1, commentSamples: ['Cần tập trung hơn'] },
                        { value: 4, commentSamples: ['Chăm chỉ và hợp tác tốt trong giờ học'] },
                        { value: 5, commentSamples: ['Cực kỳ chủ động và tích cực'] }
                      ],
                      isActive: true,
                      sortOrder: 5
                    },
                    { id: 'ta-content-id', type: 'CONTENT', name: 'Nhận xét trợ giảng', slots: [5, 9], isActive: true, sortOrder: 6 }
                  ]
                },
                slots: [
                  {
                    _id: 'slot-1-csa',
                    index: 0,
                    date: '2026-10-23T09:00:00.000Z',
                    summary: '',
                    studentAttendance: [
                      {
                        _id: 'att-excused-normal',
                        status: 'EXCUSED',
                        comment: '',
                        student: { id: 'st-excused', fullName: 'Lê Minh Tuấn' }
                      }
                    ]
                  },
                  { _id: 'slot-2-csa', index: 1, date: '2026-10-30T09:00:00.000Z', summary: '', studentAttendance: [] },
                  { _id: 'slot-3-csa', index: 2, date: '2026-11-06T09:00:00.000Z', summary: '', studentAttendance: [] },
                  { _id: 'slot-4-csa', index: 3, date: '2026-11-13T09:00:00.000Z', summary: '', studentAttendance: [] },
                  {
                    _id: 'slot-5-csa',
                    index: 4,
                    date: '2026-11-20T09:00:00.000Z',
                    summary: '<p>Checkpoint 1</p>',
                    studentAttendance: [
                      {
                        _id: 'att-khoi',
                        status: 'ATTENDED',
                        comment: '',
                        commentByAreas: [
                          {
                            grade: 0,
                            content: '<p>TA nhận xét: Con chăm chỉ</p>',
                            commentAreaId: 'ta-content-id',
                            type: 'CONTENT',
                            __typename: 'CommentByArea'
                          }
                        ],
                        student: { id: 'st-khoi', fullName: 'Nguyễn Minh Khôi' }
                      },
                      {
                        _id: 'att-huy',
                        status: 'ABSENT',
                        comment: '',
                        commentByAreas: [],
                        student: { id: 'st-huy', fullName: 'Trần Gia Huy' }
                      }
                    ]
                  }
                ],
                students: []
              }
            }
          })
        };
      }
      if (body.operationName === 'FindAllWithClass') {
        return { ok: true, status: 200, json: async () => ({ data: { findAllWithClass: [] } }) };
      }
      if (body.operationName === 'FindOneStudentCheckpoint') {
        const reqStudentId = body.variables?.payload?.studentId || 'st-khoi';
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              findOneStudentCheckpoint: {
                id: `cp-rec-${reqStudentId}`,
                studentId: reqStudentId,
                classId: 'cls-csa04',
                sessionId: 'slot-5-csa',
                sessionNumber: 5,
                commentAreaId: 'cp-area-from-query',
                commented: false,
                scoreDetail: {
                  practiceScore: 0,
                  checkpointScore: 0,
                  checkpointQuestions: dbQuestions
                },
                studentSubmissions: []
              }
            }
          })
        };
      }
      if (body.operationName === 'UpdateSlotComment') {
        return { ok: true, status: 200, json: async () => ({ data: { classes: { updateSlotComment: { id: 'cls-csa04', slots: [] } } } }) };
      }
      throw new Error(`Unexpected op: ${body.operationName}`);
    };

    const client = require(path.join(ROOT, 'extension/lmsApiClient.js'));
    client.resetContexts();

    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ id: 'u-1', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    await client.saveJwtToken(`${header}.${payload}.sig`);

    await client.selectClassAndScanSessions('cls-csa04');
    const readRes = await client.selectSessionAndReadData(5);
    assert.strictEqual(readRes.isCheckpoint, true);

    gqlLog.length = 0;

    // 1. Save PRESENT Checkpoint student
    const saveRes = await client.saveSingleComment({
      studentName: 'Nguyễn Minh Khôi',
      studentId: 'st-khoi',
      rating: 'Khá',
      commentText: 'Con hoàn thành tốt sản phẩm Checkpoint 1 và trình bày rõ ràng.',
      checkpointData: {
        practiceScore: 4.0,
        correctCount: 9,
        rateGrades: { 'area-kt': 5, 'area-kn': 5, 'area-td': 4 },
        checkpointQuestions: Array.from({ length: 10 }, (_, idx) => ({
          title: `${idx + 1}. `,
          result: idx < 9,
          score: idx < 9 ? 0.5 : 0
        }))
      }
    });

    assert.strictEqual(saveRes.success, true);
    assert.strictEqual(saveRes.status, 'VERIFIED');
    assert.strictEqual(saveRes.checkpointSummary.totalScore, 4.37);
    assert.strictEqual(saveRes.checkpointSummary.rank, 'A');

    // Must call FindOneStudentCheckpoint followed by UpdateSlotComment
    assert.strictEqual(gqlLog.length, 2);
    assert.strictEqual(gqlLog[0].operationName, 'FindOneStudentCheckpoint');
    assert.deepStrictEqual(gqlLog[0].variables, { payload: { sessionId: 'slot-5-csa', studentId: 'st-khoi' } });

    assert.strictEqual(gqlLog[1].operationName, 'UpdateSlotComment');
    const up = gqlLog[1].variables.payload;
    assert.strictEqual(up.slotType, 'CheckPoint');
    assert.strictEqual(up.totalScore, 4.37);
    assert.strictEqual(up.rank, 'A');
    assert.strictEqual(up.courseProcessId, 'proc-csa');

    // Verify byAreas structure
    const areasOut = up.studentComment.byAreas;
    assert.strictEqual(areasOut.length, 6);

    const cpOut = areasOut.find(a => a.type === 'CHECKPOINT');
    assert.ok(cpOut);
    assert.strictEqual(cpOut.commentAreaId, 'cp-area-from-query');
    assert.strictEqual(cpOut.grade, 0);
    assert.ok(cpOut.content.includes('Điểm thực hành: 4'));
    assert.ok(cpOut.content.includes('<p>Điểm trắc nghiệm: 4.5</p>'));
    assert.strictEqual(cpOut.checkpoint.practiceScore, 4);
    assert.strictEqual(cpOut.checkpoint.checkpointScore, 4.5);
    assert.strictEqual(cpOut.checkpoint.checkpointQuestions.length, 10);
    assert.strictEqual(cpOut.checkpoint.checkpointQuestions[0].id, 'q-db-1');
    assert.strictEqual(cpOut.checkpoint.checkpointQuestions[0].result, true);
    assert.strictEqual(cpOut.checkpoint.checkpointQuestions[0].score, 0.5);
    assert.strictEqual(cpOut.checkpoint.checkpointQuestions[9].id, 'q-db-10');
    assert.strictEqual(cpOut.checkpoint.checkpointQuestions[9].result, false);
    assert.strictEqual(cpOut.checkpoint.checkpointQuestions[9].score, 0.5, 'False question must preserve max question weight (0.5)');
    assert.strictEqual('__typename' in cpOut.checkpoint.checkpointQuestions[0], false);

    // General comment area (legacy RATE with grade: 0)
    const genOut = areasOut.find(a => a.commentAreaId === 'general-rate-id');
    assert.ok(genOut);
    assert.strictEqual(genOut.type, 'RATE');
    assert.strictEqual(genOut.grade, 0);
    assert.strictEqual(genOut.content, 'Con hoàn thành tốt sản phẩm Checkpoint 1 và trình bày rõ ràng.');

    // Preserved TA CONTENT area
    const taOut = areasOut.find(a => a.commentAreaId === 'ta-content-id');
    assert.ok(taOut);
    assert.strictEqual(taOut.type, 'CONTENT');
    assert.strictEqual(taOut.content, '<p>TA nhận xét: Con chăm chỉ</p>');

    // Competency RATE areas (1..5 with rubric descriptions)
    const ktOut = areasOut.find(a => a.commentAreaId === 'area-kt');
    const knOut = areasOut.find(a => a.commentAreaId === 'area-kn');
    const tdOut = areasOut.find(a => a.commentAreaId === 'area-td');
    assert.strictEqual(ktOut.grade, 5);
    assert.strictEqual(ktOut.content, '- Nắm vững xuất sắc toàn bộ kiến thức thuật toán');
    assert.strictEqual(knOut.grade, 5);
    assert.strictEqual(tdOut.grade, 4);

    // Verify View Mode summary HTML (MindX LMS Quill format)
    const html = up.studentComment.content;
    assert.ok(html.includes('Điểm lý thuyết') && html.includes('4.5 điểm'));
    assert.ok(html.includes('1. : 0.5 điểm'));
    assert.ok(html.includes('10. : 0 điểm'));
    assert.ok(html.includes('Điểm thực hành') && html.includes('4 điểm'));
    assert.ok(html.includes('Điểm năng lực:') && html.includes('4.67 điểm'));
    assert.ok(html.includes('KIẾN THỨC:'));
    assert.ok(html.includes('KỸ NĂNG:'));
    assert.ok(html.includes('THÁI ĐỘ:'));

    // 2. ABSENT student MUST also be saved on Checkpoint session (vắng hay có mặt đều bắt buộc nhập Checkpoint)
    assert.strictEqual(readRes.students[1].attendance, 'ABSENT');
    assert.strictEqual(readRes.students[1].canComment, true);
    gqlLog.length = 0;
    const absentCpRes = await client.saveSingleComment({
      studentName: 'Trần Gia Huy',
      studentId: 'st-huy',
      rating: 'Khá',
      commentText: 'Con vắng buổi Checkpoint, cần ôn tập lại kiến thức và hoàn thành bài kiểm tra bù.',
      checkpointData: {
        practiceScore: 3.5,
        correctCount: 7,
        rateGrades: { 'area-kt': 4, 'area-kn': 4, 'area-td': 4 }
      }
    });
    assert.strictEqual(absentCpRes.success, true);
    assert.strictEqual(absentCpRes.status, 'VERIFIED');
    assert.strictEqual(gqlLog.length, 2);

    // 3. Normal non-Checkpoint session still skips EXCUSED (vắng có phép) with 0 GraphQL calls
    const normalRead = await client.selectSessionAndReadData(1);
    assert.strictEqual(normalRead.students[0].attendance, 'ABSENT');
    assert.strictEqual(normalRead.students[0].attendanceLabel, 'Vắng có phép');
    assert.strictEqual(normalRead.students[0].canComment, false);
    gqlLog.length = 0;
    const excusedRes = await client.saveSingleComment({
      studentName: 'Lê Minh Tuấn',
      studentId: 'st-excused',
      commentText: 'Should be skipped on normal session'
    });
    assert.strictEqual(excusedRes.status, 'SKIPPED_ABSENT');
    assert.strictEqual(gqlLog.length, 0);
  });

  // 34. Task 2: Checkpoint AI Prompt focuses on qualitative performance (no score/rank numbers, no Denise, no thuyết trình)
  await runTest('Task 2 Checkpoint AI Prompt: classifies TT-CSA04-HB as C4K Checkpoint, omits numeric scores/rank, forbids Denise & thuyết trình', async () => {
    const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
    const stylesUrl = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;
    const rawProviders = fs.readFileSync(path.join(ROOT, 'js/config/aiProviders.js'), 'utf8');
    const providersUrl = `data:text/javascript;base64,${Buffer.from(rawProviders, 'utf8').toString('base64')}`;
    const rawGemini = fs.readFileSync(path.join(ROOT, 'js/services/geminiClient.js'), 'utf8')
      .replace("from '../config/commentStyles.js'", `from '${stylesUrl}'`)
      .replace("from '../config/aiProviders.js'", `from '${providersUrl}'`);
    const geminiUrl = `data:text/javascript;base64,${Buffer.from(rawGemini, 'utf8').toString('base64')}`;
    const { geminiClient } = await import(geminiUrl);

    assert.strictEqual(geminiClient.classifyCourseType('TT-CSA04-HB').group, 'C4K');
    assert.strictEqual(geminiClient.isCheckpointSession('TT-CSA04-HB', 5), true);

    let capturedPrompt = '';
    global.fetch = async (url, opts) => {
      const parsed = JSON.parse(opts.body);
      capturedPrompt = parsed.contents[0].parts[0].text;
      return {
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: 'Con hoàn thành tốt Checkpoint 1.' }] } }] })
      };
    };

    await geminiClient.generateStudentComment(
      {
        name: 'Nguyễn Minh Khôi',
        rating: 'Khá',
        note: 'Nắm vững kiến thức cũ',
        checkpointData: { practiceScore: 4, checkpointScore: 4.5, competencyScore: 4.67, totalScore: 4.37, rank: 'A' }
      },
      { classCode: 'TT-CSA04-HB', title: 'Buổi 5', sessionNumber: 5, summary: 'Checkpoint 1' },
      'AIzaFakeKey123',
      'gemini-2.5-flash'
    );

    assert.strictEqual(capturedPrompt.includes('4.37'), false, 'Prompt must not pass numeric totalScore into comment text');
    assert.strictEqual(capturedPrompt.includes('Rank A'), false, 'Prompt must not pass rank label into comment text');
    assert.ok(capturedPrompt.includes('TUYỆT ĐỐI KHÔNG viết con số điểm số'));
    assert.ok(capturedPrompt.includes('TUYỆT ĐỐI KHÔNG nhắc làm BTVN trên Denise'));
    assert.ok(capturedPrompt.includes('KHÔNG phải buổi thuyết trình'));
    assert.strictEqual(capturedPrompt.includes('Nguyễn Minh Khôi'), false, 'Prompt must not inject student name');
  });

  // 35. Real MindX LMS checkpointSessions (12 byAreas + 60/20/20 weights + FindOneStudentCheckpoint "Error serializing response" fallback)
  await runTest('Real MindX LMS checkpointSessions: builds all 12 byAreas, uses 60/20/20 gradeTree (2.5 -> C), and survives FindOneStudentCheckpoint Error serializing response', async () => {
    const queries = require(path.join(ROOT, 'extension/lmsQueries.js'));
    assert.ok(queries.GET_CLASS_BY_ID_QUERY.includes('checkpointSessions'));
    assert.ok(queries.GET_CLASS_BY_ID_QUERY.includes('checkpointGradeTrees'));
    assert.ok(queries.GET_CLASS_BY_ID_QUERY.includes('configEvaluationRank'));
    assert.ok(queries.UPDATE_SLOT_COMMENT_MUTATION.includes('updateSlotComment'));
    assert.doesNotMatch(queries.UPDATE_SLOT_COMMENT_MUTATION, /studentAttendance|checkpointQuestions|slots/);

    const sessionStore = {};
    const gqlLog = [];
    global.chrome = {
      storage: {
        local: {
          get: async (k) => ({ [k]: sessionStore[k] }),
          set: async (obj) => Object.assign(sessionStore, obj)
        }
      }
    };

    const makeRateArea = (id, name, samples) => ({
      id,
      name,
      type: 'RATE',
      isActive: true,
      rates: [
        { value: 1, commentSamples: ['Cần cố gắng thêm'] },
        { value: 4, commentSamples: samples },
        { value: 5, commentSamples: ['Xuất sắc'] }
      ]
    });

    const cpQuestionsFromClass = Array.from({ length: 10 }, (_, idx) => ({
      id: `q-real-${idx + 1}`,
      question: `${idx + 1}. `,
      grade: 0.5
    }));

    const mockClassById = {
      id: 'cls-real-c4k',
      name: 'PVT-C4K-GA61',
      classSites: [{ _id: 'site-pvt', name: 'PVT' }],
      courseProcessId: 'proc-real-1',
      courseProcess: {
        id: 'proc-real-1',
        defaultCommentAreas: [],
        configEvaluationRank: {
          id: 'rank-cfg-1',
          isCalculate: true,
          evaluationRanks: [
            { id: 'r-s', minScore: 4.5, maxScore: 5, rank: 'S' },
            { id: 'r-a', minScore: 4.2, maxScore: 4.49, rank: 'A' },
            { id: 'r-b', minScore: 3.5, maxScore: 4.19, rank: 'B' },
            { id: 'r-c', minScore: 2.5, maxScore: 3.49, rank: 'C' },
            { id: 'r-d', minScore: 0, maxScore: 2.49, rank: 'D' }
          ]
        },
        checkpointGradeTrees: [
          {
            slot: 5,
            categories: [
              { id: 'cat-comp', name: 'Competency Score', parentCategoryId: null, weight: 60, componentType: 'COMPETENCY', items: [] },
              { id: 'cat-prac', name: 'Practice Score', parentCategoryId: null, weight: 20, componentType: 'PRACTICE', items: [] },
              { id: 'cat-quiz', name: 'Checkpoint Score', parentCategoryId: null, weight: 20, componentType: 'CHECKPOINT', items: [] }
            ]
          }
        ],
        checkpointSessions: [
          {
            id: 'cp-sess-5',
            session: 5,
            alwaysShow: true,
            checkpointCommentArea: {
              id: 'area-cp-real',
              name: 'Checkpoint 1',
              type: 'CHECKPOINT',
              isActive: true,
              checkpoint: { gradeFrom: 0, gradeTo: 5, questions: cpQuestionsFromClass }
            },
            otherComments: [
              {
                id: 'area-survey-ph',
                name: 'KHẢO SÁT ĐÁNH GIÁ CHẤT LƯỢNG DỊCH VỤ - DÀNH CHO PHỤ HUYNH',
                type: 'RATE',
                isActive: true,
                sortOrder: 1,
                rates: [{ value: 0, commentSamples: ['Cảm ơn Quý phụ huynh.\nhttps://forms.office.com/r/aD9aPGAw2A'] }]
              },
              {
                id: 'area-gen-content',
                name: 'Nhận xét chung của giáo viên',
                type: 'CONTENT',
                isActive: true,
                sortOrder: 2
              }
            ],
            evaluations: [
              {
                id: 'ev-kt',
                title: 'KIẾN THỨC',
                commentAreas: [
                  makeRateArea('dnl-1', '[ĐNL] Kiến thức học viên tự học', ['Chủ động tìm kiếm nguồn ngoài']),
                  makeRateArea('dnl-2', '[ĐNL] Kiến thức học viên đã được học tại lớp', ['Hiểu kiến thức ngay trong buổi học', 'Áp dụng tốt vào thực hành'])
                ]
              },
              {
                id: 'ev-kn',
                title: 'KỸ NĂNG',
                commentAreas: [
                  makeRateArea('dnl-3', '[ĐNL] Kỹ năng giao tiếp, hợp tác', ['Tích cực thảo luận']),
                  makeRateArea('dnl-4', '[ĐNL] Kỹ năng sử dụng máy tính', ['Gõ phím 2 tay tốc độ vừa phải']),
                  makeRateArea('dnl-5', '[ĐNL] Kỹ năng giải quyết vấn đề', ['Phân tích vấn đề tốt']),
                  makeRateArea('dnl-6', '[ĐNL] Tư duy sáng tạo', ['Biết trả lời câu hỏi mở rộng']),
                  makeRateArea('dnl-7', '[ĐNL] Tư duy máy tính', ['Có cái nhìn tổng quát về thuật toán'])
                ]
              },
              {
                id: 'ev-td',
                title: 'THÁI ĐỘ',
                commentAreas: [
                  makeRateArea('dnl-8', '[ĐNL] Thái độ luyện tập về nhà', ['Hoàn thiện đầy đủ homework']),
                  makeRateArea('dnl-9', '[ĐNL] Thái độ học tập trên lớp', ['Chú ý lắng nghe bài giảng tốt', 'Chấp hành tốt nội quy lớp học'])
                ]
              }
            ]
          }
        ]
      },
      slots: [
        { _id: 'sl-1', index: 0, date: '2026-10-01T09:00:00.000Z', summary: '', studentAttendance: [] },
        { _id: 'sl-2', index: 1, date: '2026-10-08T09:00:00.000Z', summary: '', studentAttendance: [] },
        { _id: 'sl-3', index: 2, date: '2026-10-15T09:00:00.000Z', summary: '', studentAttendance: [] },
        { _id: 'sl-4', index: 3, date: '2026-10-22T09:00:00.000Z', summary: '', studentAttendance: [] },
        {
          _id: 'sl-5',
          index: 4,
          date: '2026-10-29T09:00:00.000Z',
          summary: '<p>Checkpoint 1</p>',
          studentAttendance: [
            { _id: 'att-new-st', status: 'ATTENDED', comment: '', commentByAreas: [], student: { id: 'st-new-1', fullName: 'LÊ VĂN TIẾN MINH' } }
          ]
        }
      ],
      students: []
    };

    global.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      gqlLog.push({ operationName: body.operationName, variables: body.variables });

      if (body.operationName === 'GetClassById') {
        return { ok: true, status: 200, json: async () => ({ data: { classesById: mockClassById } }) };
      }
      if (body.operationName === 'FindAllWithClass') {
        return { ok: true, status: 200, json: async () => ({ data: { findAllWithClass: [] } }) };
      }
      if (body.operationName === 'FindOneStudentCheckpoint') {
        // Simulate real MindX gRPC error for students with no prior checkpoint record!
        return { ok: true, status: 200, json: async () => ({ errors: [{ message: 'Error serializing response' }] }) };
      }
      if (body.operationName === 'UpdateSlotComment') {
        return { ok: true, status: 200, json: async () => ({ data: { classes: { updateSlotComment: { id: 'cls-real-c4k', slots: [] } } } }) };
      }
      throw new Error(`Unexpected op: ${body.operationName}`);
    };

    const client = require(path.join(ROOT, 'extension/lmsApiClient.js'));
    client.resetContexts();
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ id: 'u-1', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    await client.saveJwtToken(`${header}.${payload}.sig`);

    await client.selectClassAndScanSessions('cls-real-c4k');
    const readRes = await client.selectSessionAndReadData(5);
    assert.strictEqual(readRes.isCheckpoint, true);
    assert.strictEqual(readRes.defaultCommentAreas.filter(a => client.isCompetencyRateArea(a)).length, 9);
    assert.deepStrictEqual(readRes.checkpointGradingConfig.weights, { competency: 0.6, practice: 0.2, checkpoint: 0.2 });

    gqlLog.length = 0;

    // Exact Hồ Tấn Thịnh numbers: competency=4, practice=0, only Q10 true (checkpoint=0.5) => 4*0.6 + 0*0.2 + 0.5*0.2 = 2.5 (Rank C)
    const userQs = Array.from({ length: 10 }, (_, idx) => ({ title: `${idx + 1}. `, result: idx === 9, score: 0.5 }));
    const res = await client.saveSingleComment({
      studentName: 'LÊ VĂN TIẾN MINH',
      studentId: 'st-new-1',
      rating: 'Khá',
      commentText: 'Con cố gắng ôn luyện thêm để tự tin hơn ở bài thực hành.',
      checkpointData: {
        practiceScore: 0,
        rateGrades: { _default: 4 },
        checkpointQuestions: userQs
      }
    });

    assert.strictEqual(res.success, true);
    assert.strictEqual(res.checkpointSummary.totalScore, 2.5);
    assert.strictEqual(res.checkpointSummary.rank, 'C');

    // Must NOT crash on FindOneStudentCheckpoint error and must NOT loop!
    assert.strictEqual(gqlLog.length, 2);
    assert.strictEqual(gqlLog[0].operationName, 'FindOneStudentCheckpoint');
    assert.strictEqual(gqlLog[1].operationName, 'UpdateSlotComment');

    const up = gqlLog[1].variables.payload;
    assert.strictEqual(up.totalScore, 2.5);
    assert.strictEqual(up.rank, 'C');

    const byAreas = up.studentComment.byAreas;
    assert.strictEqual(byAreas.length, 12, 'Must include Survey + General CONTENT + CHECKPOINT + all 9 ĐNL areas = 12');

    // 0: Parent Survey RATE (required by LMS backend!)
    assert.strictEqual(byAreas[0].commentAreaId, 'area-survey-ph');
    assert.strictEqual(byAreas[0].type, 'RATE');
    assert.strictEqual(byAreas[0].grade, 0);
    assert.ok(byAreas[0].content.includes('https://forms.office.com/r/aD9aPGAw2A'));

    // 1: Teacher General Comment CONTENT (HTML)
    assert.strictEqual(byAreas[1].commentAreaId, 'area-gen-content');
    assert.strictEqual(byAreas[1].type, 'CONTENT');
    assert.strictEqual(byAreas[1].grade, 0);
    assert.strictEqual(byAreas[1].content, '<p>Con cố gắng ôn luyện thêm để tự tin hơn ở bài thực hành.</p>');

    // 2: CHECKPOINT fallback IDs from GetClassById & score: 0.5 preserved on false questions
    assert.strictEqual(byAreas[2].commentAreaId, 'area-cp-real');
    assert.strictEqual(byAreas[2].type, 'CHECKPOINT');
    assert.strictEqual(byAreas[2].checkpoint.checkpointQuestions[0].id, 'q-real-1');
    assert.strictEqual(byAreas[2].checkpoint.checkpointQuestions[0].result, false);
    assert.strictEqual(byAreas[2].checkpoint.checkpointQuestions[0].score, 0.5);
    assert.strictEqual(byAreas[2].checkpoint.checkpointQuestions[9].id, 'q-real-10');
    assert.strictEqual(byAreas[2].checkpoint.checkpointQuestions[9].result, true);
    assert.strictEqual(byAreas[2].checkpoint.checkpointQuestions[9].score, 0.5);

    // 3..11: All 9 [ĐNL] competency areas with ALL commentSamples joined
    const dnl2 = byAreas.find(a => a.commentAreaId === 'dnl-2');
    assert.strictEqual(dnl2.grade, 4);
    assert.strictEqual(dnl2.content, '- Hiểu kiến thức ngay trong buổi học\n- Áp dụng tốt vào thực hành');

    const dnl9 = byAreas.find(a => a.commentAreaId === 'dnl-9');
    assert.strictEqual(dnl9.content, '- Chú ý lắng nghe bài giảng tốt\n- Chấp hành tốt nội quy lớp học');

    // View Mode HTML has all 3 exact evaluation groups & multi-line bullets
    const html = up.studentComment.content;
    assert.ok(html.includes('KIẾN THỨC:'));
    assert.ok(html.includes('KỸ NĂNG:'));
    assert.ok(html.includes('THÁI ĐỘ:'));
    assert.ok(html.includes('Áp dụng tốt vào thực hành'));
    assert.ok(html.includes('Chấp hành tốt nội quy lớp học'));
  });

  // 36. Stale Cache Auto-Hydration Guard (bounded max 1 GetClassById call, zero infinite loop)
  await runTest('Checkpoint Stale Cache Guard: hydrates checkpointSessions at most ONCE even across multiple students (zero infinite loop)', async () => {
    const sessionStore = {};
    let getClassCalls = 0;
    let updateCalls = 0;

    global.chrome = {
      storage: {
        local: {
          get: async (k) => ({ [k]: sessionStore[k] }),
          set: async (obj) => Object.assign(sessionStore, obj)
        }
      }
    };

    const client = require(path.join(ROOT, 'extension/lmsApiClient.js'));
    client.resetContexts();
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ id: 'u-1', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    await client.saveJwtToken(`${header}.${payload}.sig`);

    // Inject stale session context (as if cached BEFORE extension update: no checkpointSchemaLoaded & no checkpointSession)
    sessionStore.mindx_lms_active_session_ctx = {
      classId: 'cls-stale',
      classCode: 'PVT-C4K-GA61',
      classSiteId: 'site-1',
      courseProcessId: 'proc-1',
      defaultCommentAreas: [],
      isCheckpoint: true,
      activeCheckpointAreas: [],
      slotId: 'sl-5',
      slotIndex: 4,
      slotType: 'Default',
      sessionNumber: 5,
      summary: 'CP1',
      students: [
        { id: 'st-1', studentId: 'st-1', studentAttendanceId: 'att-1', studentName: 'Học viên A', attendance: 'PRESENT', rawCommentByAreas: [] },
        { id: 'st-2', studentId: 'st-2', studentAttendanceId: 'att-2', studentName: 'Học viên B', attendance: 'PRESENT', rawCommentByAreas: [] }
      ]
    };

    global.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.operationName === 'GetClassById') {
        getClassCalls++;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              classesById: {
                id: 'cls-stale',
                name: 'PVT-C4K-GA61',
                courseProcess: {
                  id: 'proc-1',
                  checkpointSessions: [{
                    id: 'cs-5',
                    session: 5,
                    checkpointCommentArea: {
                      id: 'cp-hydrated',
                      type: 'CHECKPOINT',
                      checkpoint: { questions: Array.from({ length: 10 }, (_, i) => ({ id: `hq-${i + 1}`, question: `${i + 1}. `, grade: 0.5 })) }
                    },
                    otherComments: [{ id: 'gen-hydrated', type: 'CONTENT', name: 'Nhận xét chung', isActive: true }],
                    evaluations: [{ id: 'ev-1', title: 'KIẾN THỨC', commentAreas: [{ id: 'dnl-h1', type: 'RATE', name: '[ĐNL] KT', isActive: true, rates: [{ value: 1, commentSamples: ['A'] }, { value: 4, commentSamples: ['Tốt'] }] }] }]
                  }]
                },
                slots: []
              }
            }
          })
        };
      }
      if (body.operationName === 'FindOneStudentCheckpoint') {
        return { ok: true, status: 200, json: async () => ({ errors: [{ message: 'Error serializing response' }] }) };
      }
      if (body.operationName === 'UpdateSlotComment') {
        updateCalls++;
        return { ok: true, status: 200, json: async () => ({ data: { classes: { updateSlotComment: { id: 'cls-stale', slots: [] } } } }) };
      }
      throw new Error(`Unexpected op: ${body.operationName}`);
    };

    const r1 = await client.saveSingleComment({ studentName: 'Học viên A', studentId: 'st-1', commentText: 'Tốt A', rating: 'Khá' });
    const r2 = await client.saveSingleComment({ studentName: 'Học viên B', studentId: 'st-2', commentText: 'Tốt B', rating: 'Khá' });
    assert.strictEqual(r1.success, true);
    assert.strictEqual(r2.success, true);
    assert.strictEqual(getClassCalls, 1, 'Stale cache hydration must execute GetClassById at most ONCE');
    assert.strictEqual(updateCalls, 2);
  });

  // 38. Quick Note Tags per course group & session type (C4K normal BTVN vs Checkpoint without thuyết trình)
  await runTest('Quick Note Tags: C4K normal shows BTVN tags, ROB normal hides BTVN, Checkpoint 4/8 ROB & 5/9 C4K omit thuyết trình & trắc nghiệm', async () => {
    const mockStub = (name) => `data:text/javascript;base64,${Buffer.from(`export const ${name} = {};`, 'utf8').toString('base64')}`;
    const rawMain = `data:text/javascript;base64,${Buffer.from('export function switchTab() {}', 'utf8').toString('base64')}`;
    const rawReview = `data:text/javascript;base64,${Buffer.from('export function setReviewData() {} export function runReviewAiStreaming() {}', 'utf8').toString('base64')}`;
    const rawConfig = `data:text/javascript;base64,${Buffer.from('export function getGeminiConfig() { return {}; }', 'utf8').toString('base64')}`;
    const rawCur = `data:text/javascript;base64,${Buffer.from('export const curriculumService = {};', 'utf8').toString('base64')}`;
    const rawToast = `data:text/javascript;base64,${Buffer.from('export const toast = {};', 'utf8').toString('base64')}`;
    const rawGuard = `data:text/javascript;base64,${Buffer.from('export function handleSessionExpiredIfAny() {}', 'utf8').toString('base64')}`;
    const rawTp = `data:text/javascript;base64,${Buffer.from('export function setTeacherPointContext() {}', 'utf8').toString('base64')}`;
    const rawFp = `data:text/javascript;base64,${Buffer.from('export function setFinalProjectContext() {}', 'utf8').toString('base64')}`;
    const rawIcons = `data:text/javascript;base64,${Buffer.from('export const ICONS = {};', 'utf8').toString('base64')}`;
    const rawBridge = `data:text/javascript;base64,${Buffer.from('export function apiRequest() {}', 'utf8').toString('base64')}`;
    const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
    const stylesUrl = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;

    const rawStudents = fs.readFileSync(path.join(ROOT, 'js/tabs/students.js'), 'utf8').replace('../services/classVisibility.js', visibilityUrl)
      .replace("from '../main.js'", `from '${rawMain}'`)
      .replace("from './review.js'", `from '${rawReview}'`)
      .replace("from './config.js'", `from '${rawConfig}'`)
      .replace("from '../services/curriculum.js'", `from '${rawCur}'`)
      .replace("from '../services/toast.js'", `from '${rawToast}'`)
      .replace("from '../services/sessionGuard.js'", `from '${rawGuard}'`)
      .replace("from './teacherPoint.js'", `from '${rawTp}'`)
      .replace("from './finalProject.js'", `from '${rawFp}'`)
      .replace("from '../services/icons.js'", `from '${rawIcons}'`)
      .replace("from '../services/apiBridge.js'", `from '${rawBridge}'`)
      .replace("from '../config/commentStyles.js'", `from '${stylesUrl}'`);
    const studentsUrl = `data:text/javascript;base64,${Buffer.from(rawStudents, 'utf8').toString('base64')}`;
    const {
      classifyCourseGroup,
      isCheckpointSession,
      getQuickNoteTagsForSession,
      buildDistributedGradePool,
      generateDistributedRateGrades,
      getRankBadgeInfo
    } = await import(studentsUrl);

    assert.strictEqual(classifyCourseGroup('QT-C4K-PTB12'), 'C4K');
    assert.strictEqual(classifyCourseGroup('PVT-ROB-ARMA26'), 'ROB');
    assert.strictEqual(classifyCourseGroup('UNKNOWN-01'), 'GENERAL');

    assert.strictEqual(isCheckpointSession('PVT-ROB-ARMA26', 4), true);
    assertLegoSessions((...args) => isCheckpointSession(...args));
    assert.strictEqual(isCheckpointSession('PVT-ROB-ARMA26', 8), true);
    assert.strictEqual(isCheckpointSession('PVT-ROB-ARMA26', 5), false);
    assert.strictEqual(isCheckpointSession('QT-C4K-PTB12', 5), true);
    assert.strictEqual(isCheckpointSession('QT-C4K-PTB12', 9), true);
    assert.strictEqual(isCheckpointSession('QT-C4K-PTB12', 4), false);

    const c4kNormalLabels = getQuickNoteTagsForSession('QT-C4K-PTB12', 3).map(t => t.label);
    assert.ok(c4kNormalLabels.includes('Chưa làm bài tập về nhà'));
    assert.ok(c4kNormalLabels.includes('Đã hoàn thành BTVN'));

    const robNormalLabels = getQuickNoteTagsForSession('PVT-ROB-ARMA26', 3).map(t => t.label);
    assert.strictEqual(robNormalLabels.includes('Chưa làm bài tập về nhà'), false);
    assert.ok(robNormalLabels.includes('Tập trung tốt'));

    const robCpLabels = getQuickNoteTagsForSession('PVT-ROB-ARMA26', 4).map(t => t.label);
    assert.ok(robCpLabels.includes('Nắm vững kiến thức cũ'));
    assert.ok(robCpLabels.includes('Còn cần thầy hỗ trợ nhiều'));
    assert.ok(robCpLabels.includes('Lắp ráp & lập trình đúng yêu cầu'));
    assert.strictEqual(robCpLabels.some(l => /thuyết trình|trắc nghiệm|còn chậm/i.test(l)), false);

    const c4kCpLabels = getQuickNoteTagsForSession('QT-C4K-PTB12', 5).map(t => t.label);
    assert.ok(c4kCpLabels.includes('Tư duy logic & debug tốt'));
    assert.ok(c4kCpLabels.includes('Còn cần thầy hỗ trợ nhiều'));
    assert.strictEqual(c4kCpLabels.some(l => /thuyết trình|trắc nghiệm|còn chậm/i.test(l)), false);
    void mockStub;

    // Verify Checkpoint weighted random criteria grade distributions (9 criteria like real LMS)
    const countFreq = (arr) => arr.reduce((acc, v) => { acc[v] = (acc[v] || 0) + 1; return acc; }, {});

    const yeuFreq = countFreq(buildDistributedGradePool(9, 'Yếu'));
    assert.strictEqual(Object.keys(yeuFreq).every(k => ['1', '2', '3'].includes(k)), true);
    assert.ok(yeuFreq[2] > (yeuFreq[1] || 0) && yeuFreq[2] > (yeuFreq[3] || 0), 'Yếu: 2 must be majority');
    assert.ok(yeuFreq[1] >= 1 && yeuFreq[3] >= 1, 'Yếu: includes some 1 and 3');

    const tbFreq = countFreq(buildDistributedGradePool(9, 'Trung bình'));
    assert.strictEqual(Object.keys(tbFreq).every(k => ['2', '3'].includes(k)), true);
    assert.ok(tbFreq[3] > (tbFreq[2] || 0), 'Trung bình: 3 must be majority');
    assert.ok(tbFreq[2] >= 1, 'Trung bình: includes some 2');

    const tbkFreq = countFreq(buildDistributedGradePool(9, 'Trung bình khá'));
    assert.strictEqual(Object.keys(tbkFreq).every(k => ['2', '3', '4'].includes(k)), true);
    assert.ok(tbkFreq[3] > (tbkFreq[2] || 0) && tbkFreq[3] > (tbkFreq[4] || 0), 'TBK: 3 must be majority');
    assert.ok(tbkFreq[2] >= 1 && tbkFreq[4] >= 1, 'TBK: includes some 2 and 4');

    const khaFreq = countFreq(buildDistributedGradePool(9, 'Khá'));
    assert.strictEqual(Object.keys(khaFreq).every(k => ['3', '4', '5'].includes(k)), true);
    assert.ok(khaFreq[4] > (khaFreq[3] || 0) && khaFreq[4] > (khaFreq[5] || 0), 'Khá: 4 must be majority');
    assert.ok(khaFreq[3] >= 1 && khaFreq[5] >= 1, 'Khá: includes some 3 and 5');

    const gioiFreq = countFreq(buildDistributedGradePool(9, 'Giỏi'));
    assert.strictEqual(Object.keys(gioiFreq).every(k => ['4', '5'].includes(k)), true);
    assert.ok(gioiFreq[4] > (gioiFreq[5] || 0), 'Giỏi: 4 must be majority');
    assert.ok(gioiFreq[5] >= 1, 'Giỏi: includes some 5');

    // Verify multiple draws for Giỏi & Khá produce varied NL averages and minorities stay in [1..3]
    const avg = (arr) => Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100;
    const gioiAvgs = new Set();
    const khaAvgs = new Set();
    for (let i = 0; i < 60; i++) {
      const gPool = buildDistributedGradePool(9, 'Giỏi');
      const gFreq = countFreq(gPool);
      assert.ok(gFreq[5] >= 1 && gFreq[5] <= 3, `Giỏi 5s must be in [1..3], got ${gFreq[5]}`);
      assert.ok(gFreq[4] > gFreq[5]);
      gioiAvgs.add(avg(gPool));

      const kPool = buildDistributedGradePool(9, 'Khá');
      const kFreq = countFreq(kPool);
      assert.ok(kFreq[3] >= 1 && kFreq[3] <= 3 && kFreq[5] >= 1 && kFreq[5] <= 3, `Khá minorities must be in [1..3], got 3:${kFreq[3]} 5:${kFreq[5]}`);
      assert.ok(kFreq[4] > 4);
      khaAvgs.add(avg(kPool));

      const tb12Freq = countFreq(buildDistributedGradePool(12, 'Trung bình'));
      assert.ok(tb12Freq[2] >= 1 && tb12Freq[2] <= 3, `TB(12) 2s must be in [1..3], got ${tb12Freq[2]}`);
    }
    assert.ok(gioiAvgs.size >= 2, `Expected varied Giỏi averages, got: ${[...gioiAvgs]}`);
    assert.ok(khaAvgs.size >= 2, `Expected varied Khá averages, got: ${[...khaAvgs]}`);

    // Edge cases: count = 0, 1, 4, and generateDistributedRateGrades mapping
    assert.deepStrictEqual(buildDistributedGradePool(0, 'Khá'), []);
    assert.deepStrictEqual(buildDistributedGradePool(1, 'Giỏi'), [4]);
    const areas = Array.from({ length: 9 }, (_, i) => ({ id: `area-${i + 1}` }));
    const mapped = generateDistributedRateGrades(areas, 'Trung bình khá');
    assert.strictEqual(Object.keys(mapped).length, 9);
    const mappedVals = Object.values(mapped);
    assert.ok(mappedVals.every(v => v >= 2 && v <= 4));
    assert.deepStrictEqual(generateDistributedRateGrades([], 'Giỏi'), { _default: 4 });

    // Rank badge info mapping (A, B, C, D, S, empty)
    assert.deepStrictEqual(getRankBadgeInfo('A'), { text: 'A', cls: 'rank-a', tooltip: 'Rank A — Xuất sắc' });
    assert.strictEqual(getRankBadgeInfo('b').cls, 'rank-b');
    assert.strictEqual(getRankBadgeInfo('C').cls, 'rank-c');
    assert.strictEqual(getRankBadgeInfo('D').cls, 'rank-d');
    assert.strictEqual(getRankBadgeInfo('').text, '-');
    assert.strictEqual(getRankBadgeInfo('').cls, 'rank-empty');
  });

  // 39. Compact 6-column Students UI (with dedicated Rank column) & Quick-Note Popover structure in index.html
  await runTest('Students Compact UI: 6-column table with Rank column, collapsible summary bar, quick-note popover, no THAO TÁC / inline events', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const studentsSecMatch = html.match(/<section id="tab-students"[\s\S]*?<\/section>/);
    assert.ok(studentsSecMatch, 'Missing #tab-students section in index.html');
    const studentsSec = studentsSecMatch[0];
    assert.ok(studentsSec.includes('id="btn-toggle-summary-bar"'));
    assert.ok(studentsSec.includes('id="students-summary-collapse"'));
    assert.ok(studentsSec.includes('id="quick-note-popover"'));
    assert.ok(studentsSec.includes('id="btn-proceed-to-review"'));
    assert.ok(studentsSec.includes('class="col-cp-rank"'));
    assert.strictEqual(studentsSec.includes('THAO TÁC'), false, 'THAO TÁC column must be removed');
    assert.strictEqual(studentsSec.includes('btn-gen-single-comment'), false, 'Per-row AI comment button must be removed');
    const thMatches = studentsSec.match(/<th[\s>]/g) || [];
    assert.strictEqual(thMatches.length, 6, `Expected 6 table columns in tab-students, got ${thMatches.length}`);
    assert.strictEqual(/on(click|change|input|submit)=/i.test(studentsSec), false, 'No inline event handlers in tab-students');
  });

  // 39. PTB Homework mapping (sessions 1, 2, 3, 6, 7, 8), Python Checkpoint/SPCK preservation & reactive DOM sync
  await runTest('Zalo PTB Homework: PTB_HOMEWORK_CONFIG, PTB.json alignment, Session 1 custom note, pages 2/3/6/7/8 & reactive sync', async () => {
    const store = {};
    global.localStorage = {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); }
    };
    global.document = {
      getElementById: () => null,
      querySelectorAll: () => []
    };

    const ptbJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/curriculum/PTB.json'), 'utf8'));
    const ptbSessions = Object.values(ptbJson.sessions);
    const ptbCourse = {
      ...ptbJson,
      code: 'PTB',
      name: ptbJson.courseName,
      sessions: ptbSessions
    };

    // Verify PTB.json itself has exact updated page ranges
    assert.strictEqual(ptbJson.sessions['1'].studentBookPageFrom, undefined);
    assert.strictEqual(ptbJson.sessions['1'].studentBookPageTo, undefined);
    assert.strictEqual(ptbJson.sessions['2'].studentBookPageFrom, 3);
    assert.strictEqual(ptbJson.sessions['2'].studentBookPageTo, 6);
    assert.strictEqual(ptbJson.sessions['3'].studentBookPageFrom, 3);
    assert.strictEqual(ptbJson.sessions['3'].studentBookPageTo, 6);
    assert.strictEqual(ptbJson.sessions['6'].studentBookPageFrom, 7);
    assert.strictEqual(ptbJson.sessions['6'].studentBookPageTo, 12);
    assert.strictEqual(ptbJson.sessions['7'].studentBookPageFrom, 12);
    assert.strictEqual(ptbJson.sessions['7'].studentBookPageTo, 17);
    assert.strictEqual(ptbJson.sessions['8'].studentBookPageFrom, 17);
    assert.strictEqual(ptbJson.sessions['8'].studentBookPageTo, 22);

    const rawCurriculum = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
    const currUrl = `data:text/javascript;base64,${Buffer.from(rawCurriculum, 'utf8').toString('base64')}`;
    const rawToast = fs.readFileSync(path.join(ROOT, 'js/services/toast.js'), 'utf8');
    const toastUrl = `data:text/javascript;base64,${Buffer.from(rawToast, 'utf8').toString('base64')}`;

    const rawZalo = fs.readFileSync(path.join(ROOT, 'js/tabs/zalo.js'), 'utf8').replace('../services/classVisibility.js', visibilityUrl)
      .replace("from '../services/curriculum.js'", `from '${currUrl}'`)
      .replace("from '../services/toast.js'", `from '${toastUrl}'`);
    const zaloUrl = `data:text/javascript;base64,${Buffer.from(rawZalo, 'utf8').toString('base64')}`;
    const {
      PTB_HOMEWORK_CONFIG,
      resolveHomeworkDefaults,
      buildCodingHomeworkContent,
      initZaloTab,
      renderZaloReportPreview
    } = await import(zaloUrl);

    assert.ok(PTB_HOMEWORK_CONFIG[1] && PTB_HOMEWORK_CONFIG[2] && PTB_HOMEWORK_CONFIG[3] && PTB_HOMEWORK_CONFIG[6] && PTB_HOMEWORK_CONFIG[7] && PTB_HOMEWORK_CONFIG[8]);

    // 1. PTB Session 1 custom note & no page range
    const s1 = buildCodingHomeworkContent({
      courseCode: 'PTB',
      sessionNum: 1,
      classCode: 'QT-C4K-PTB12',
      course: ptbCourse,
      sessionData: ptbJson.sessions['1']
    });
    assert.ok(s1.plainText.includes('📌 BÀI TẬP VỀ NHÀ BUỔI 1 (QT-C4K-PTB12):'));
    assert.ok(s1.plainText.includes('- Ôn tập kiến thức: Các con ôn tập lại các kiến thức Python cơ bản đã học trước đó.'));
    assert.ok(s1.plainText.includes('- Tài liệu StudentBook (PTB): Các con xem trước nội dung Bài số 2 trong StudentBook để chuẩn bị cho buổi học tới.'));
    assert.ok(s1.plainText.includes(`- Link StudentBook: ${ptbJson.studentBookUrl}`));
    assert.strictEqual(s1.plainText.includes('từ trang'), false);
    assert.strictEqual(/class=/i.test(s1.richHtml), false);

    // 2. PTB Sessions 2, 3, 6, 7, 8 page ranges
    const expectedRanges = [
      [2, 3, 6],
      [3, 3, 6],
      [6, 7, 12],
      [7, 12, 17],
      [8, 17, 22]
    ];
    for (const [num, from, to] of expectedRanges) {
      const def = resolveHomeworkDefaults({ courseCode: 'PTB', sessionNum: num, sessionData: ptbJson.sessions[String(num)] });
      assert.strictEqual(def.fromPage, String(from));
      assert.strictEqual(def.toPage, String(to));
      assert.strictEqual(def.disablePageInputs, false);

      const hw = buildCodingHomeworkContent({
        courseCode: 'PTB',
        sessionNum: num,
        classCode: 'QT-C4K-PTB12',
        course: ptbCourse,
        sessionData: ptbJson.sessions[String(num)],
        deniseVal: def.deniseTask,
        pageFrom: def.fromPage,
        pageTo: def.toPage
      });
      assert.ok(hw.plainText.includes(`Tài liệu StudentBook (PTB): Các con xem lại kiến thức và làm thêm bài tập từ trang ${from} đến trang ${to}.`), `Session ${num} missing expected page range ${from}-${to}`);
      assert.ok(hw.plainText.includes(ptbJson.studentBookUrl));
      assert.strictEqual(hw.plainText.includes('(PTA)'), false);
      if (num === 8) {
        assert.ok(hw.plainText.includes('ÔN TẬP KIỂM TRA CHECKPOINT 2 (BUỔI 9)'), 'Session 8 must keep Checkpoint 2 review list');
      }
    }

    // 3. Preserve Python Track Checkpoint (5, 9) & PTA Final Project (10-14)
    const ptbCp5 = buildCodingHomeworkContent({ courseCode: 'PTB', sessionNum: 5, classCode: 'QT-C4K-PTB12', course: ptbCourse });
    assert.ok(ptbCp5.plainText.includes('Ôn tập kiến thức (Checkpoint 1)'));
    assert.strictEqual(ptbCp5.plainText.includes('trên Denise'), false);

    const ptaSpck10 = buildCodingHomeworkContent({ courseCode: 'PTA', sessionNum: 10, classCode: 'QT-C4K-PTA01', course: { studentBookUrl: 'https://example.com/pta' } });
    assert.ok(ptaSpck10.plainText.includes('Sản phẩm cuối khóa'));
    assert.strictEqual(ptaSpck10.plainText.includes('hoàn thành đầy đủ bài tập'), false);

    // 4. Reactive DOM sync across sessions & manual page editing
    const listeners = {};
    const makeEl = (initial = {}) => ({
      value: '',
      innerHTML: '',
      innerText: '',
      textContent: '',
      disabled: false,
      placeholder: '',
      options: [],
      dataset: {},
      style: { display: 'none' },
      classList: { toggle: () => {}, remove: () => {}, add: () => {} },
      appendChild(child) {
        if (child.tagName === 'OPTGROUP' && Array.isArray(child._children)) {
          this.options.push(...child._children);
        } else if (child.tagName === 'OPTION') {
          this.options.push(child);
        }
      },
      addEventListener(evt, fn) {
        listeners[this.id] = listeners[this.id] || {};
        listeners[this.id][evt] = fn;
      },
      ...initial
    });

    const mockEls = {
      'select-zalo-course': makeEl({ id: 'select-zalo-course' }),
      'select-zalo-session': makeEl({ id: 'select-zalo-session' }),
      'input-zalo-class-code': makeEl({ id: 'input-zalo-class-code' }),
      'input-zalo-teacher-name': makeEl({ id: 'input-zalo-teacher-name' }),
      'zalo-message-editor': makeEl({ id: 'zalo-message-editor' }),
      'textarea-zalo-message': makeEl({ id: 'textarea-zalo-message' }),
      'zalo-homework-card': makeEl({ id: 'zalo-homework-card' }),
      'input-zalo-homework-denise': makeEl({ id: 'input-zalo-homework-denise' }),
      'input-zalo-homework-page-from': makeEl({ id: 'input-zalo-homework-page-from' }),
      'input-zalo-homework-page-to': makeEl({ id: 'input-zalo-homework-page-to' }),
      'zalo-homework-editor': makeEl({ id: 'zalo-homework-editor' }),
      'textarea-zalo-homework': makeEl({ id: 'textarea-zalo-homework' })
    };

    global.document = {
      getElementById: (id) => mockEls[id] || null,
      querySelectorAll: () => [],
      createElement: (tag) => ({
        tagName: tag.toUpperCase(),
        _children: [],
        value: '',
        textContent: '',
        label: '',
        appendChild(c) { this._children.push(c); }
      })
    };

    // Mock fetch for curriculumService.getAllCourses() inside initZaloTab
    global.fetch = async (url) => {
      if (url.endsWith('index.json')) {
        return {
          ok: true,
          json: async () => ({
            categories: {},
            courseAliases: { PTB: { name: ptbJson.courseName, category: 'CODING', cluster: 'PYTHON' } }
          })
        };
      }
      if (url.endsWith('PTB.json')) {
        return { ok: true, json: async () => ptbJson };
      }
      return { ok: false, status: 404 };
    };

    await initZaloTab('PTB', 1, 'QT-C4K-PTB12');
    assert.strictEqual(mockEls['zalo-homework-card'].style.display, 'block');
    assert.strictEqual(mockEls['input-zalo-homework-page-from'].disabled, true);
    assert.strictEqual(mockEls['input-zalo-homework-page-to'].disabled, true);
    assert.strictEqual(mockEls['input-zalo-homework-page-from'].value, '');
    assert.strictEqual(mockEls['input-zalo-homework-page-to'].value, '');
    assert.ok(mockEls['textarea-zalo-homework'].value.includes('xem trước nội dung Bài số 2'));

    // Switch to Session 2 -> Denise + pages 3..6 update immediately & page inputs re-enabled
    mockEls['select-zalo-session'].value = '2';
    mockEls['select-zalo-session'].onchange();
    assert.strictEqual(mockEls['input-zalo-homework-page-from'].disabled, false);
    assert.strictEqual(mockEls['input-zalo-homework-page-to'].disabled, false);
    assert.strictEqual(mockEls['input-zalo-homework-denise'].value, 'Buổi 2');
    assert.strictEqual(mockEls['input-zalo-homework-page-from'].value, '3');
    assert.strictEqual(mockEls['input-zalo-homework-page-to'].value, '6');
    assert.ok(mockEls['textarea-zalo-homework'].value.includes('từ trang 3 đến trang 6.'));

    // Switch to Session 6 -> pages 7..12
    mockEls['select-zalo-session'].value = '6';
    mockEls['select-zalo-session'].onchange();
    assert.strictEqual(mockEls['input-zalo-homework-denise'].value, 'Buổi 6');
    assert.strictEqual(mockEls['input-zalo-homework-page-from'].value, '7');
    assert.strictEqual(mockEls['input-zalo-homework-page-to'].value, '12');
    assert.ok(mockEls['textarea-zalo-homework'].value.includes('từ trang 7 đến trang 12.'));

    // Manual edit in Từ trang / Đến trang updates preview immediately
    mockEls['input-zalo-homework-page-from'].value = '9';
    mockEls['input-zalo-homework-page-to'].value = '14';
    listeners['input-zalo-homework-page-from'].input();
    assert.ok(mockEls['textarea-zalo-homework'].value.includes('từ trang 9 đến trang 14.'));

    // Switch back to Session 1 -> clears & disables page inputs again
    mockEls['select-zalo-session'].value = '1';
    mockEls['select-zalo-session'].onchange();
    assert.strictEqual(mockEls['input-zalo-homework-page-from'].disabled, true);
    assert.strictEqual(mockEls['input-zalo-homework-page-from'].value, '');
    assert.ok(mockEls['textarea-zalo-homework'].value.includes('xem trước nội dung Bài số 2'));
    void renderZaloReportPreview;
  });

  // 40. Session 14 Student Works (findAllStudentWorks + UpdateStudentWork + CreateStudentWork)
  await runTest('Session 14 StudentWork: reads findAllStudentWorks, updates existing preserving media/links, creates for missing, skips ABSENT', async () => {
    const store = {};
    global.chrome = {
      storage: {
        local: {
          get: async (keys) => {
            if (Array.isArray(keys)) {
              const out = {};
              keys.forEach(k => { if (k in store) out[k] = store[k]; });
              return out;
            }
            if (typeof keys === 'string') return keys in store ? { [keys]: store[keys] } : {};
            return { ...store };
          },
          set: async (obj) => { Object.assign(store, obj); }
        }
      },
      tabs: { query: async () => [] }
    };

    const swCalls = [];
    global.LMS_GRAPHQL_QUERIES = require(path.join(ROOT, 'extension/lmsQueries.js'));
    global.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      swCalls.push({ operationName: body.operationName, variables: body.variables });

      if (body.operationName === 'FindInfoInRoleById') {
        return { ok: true, status: 200, json: async () => ({ data: { users: { findInfoInRoleById: { info: { id: 'user-1' } } } } }) };
      }
      if (body.operationName === 'GetEmailTemplates') {
        return { ok: true, status: 200, json: async () => ({ data: { emailTemplates: { data: [] } } }) };
      }
      if (body.operationName === 'FindOneByCriteria') {
        return { ok: true, status: 200, json: async () => ({ data: { findOneByCriteria: null } }) };
      }
      if (body.operationName === 'GetClasses') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              classes: {
                data: [
                  {
                    id: 'cls-14',
                    name: 'QT-C4K-CSB14',
                    numberOfSessions: 14,
                    course: { id: 'course-1', name: 'Coding CSB', shortName: 'CSB' },
                    slots: []
                  }
                ],
                pagination: { total: 1 }
              }
            }
          })
        };
      }

      if (body.operationName === 'GetClassById') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              classesById: {
                id: 'cls-14',
                name: 'QT-C4K-CSB14',
                numberOfSessions: 14,
                classSites: [{ _id: 'site-1' }],
                course: {
                  id: 'course-1',
                  name: 'Coding CSB',
                  shortName: 'CSB',
                  defaultCommentAreas: [{ id: 'area-1', name: 'Comment', type: 'CONTENT', fieldName: 'content' }]
                },
                slots: [
                  {
                    _id: 'slot-14',
                    index: 14,
                    date: '2026-12-05T08:00:00.000Z',
                    summary: '<p>Bảo vệ SPCK</p>',
                    studentAttendance: [
                      {
                        _id: 'att-kiet',
                        status: 'ATTENDED',
                        comment: '',
                        student: { id: 'st-kiet', fullName: 'PHẠM TUẤN KIỆT' }
                      },
                      {
                        _id: 'att-trung',
                        status: 'ATTENDED',
                        comment: '',
                        student: { id: 'st-trung', fullName: 'Trần Đình Trung' }
                      },
                      {
                        _id: 'att-vang',
                        status: 'ABSENT',
                        comment: '',
                        student: { id: 'st-vang', fullName: 'Học Viên Vắng' }
                      }
                    ]
                  }
                ],
                students: []
              }
            }
          })
        };
      }
      if (body.operationName === 'FindAllWithClass') {
        return { ok: true, status: 200, json: async () => ({ data: { findAllWithClass: [] } }) };
      }
      if (body.operationName === 'findAllStudentWorks') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              findAllStudentWorks: {
                data: [
                  {
                    id: 'sw-kiet-1',
                    status: 'PENDING',
                    studentId: 'st-kiet',
                    classSessionId: 'slot-14',
                    classId: 'cls-14',
                    displayOrder: 0,
                    latestData: {
                      title: 'SPCK của PHẠM TUẤN KIỆT',
                      thumbnail: 'https://resources.mindx.edu.vn/uploads/images/custom-thumb.jpg',
                      videoUrls: ['https://youtu.be/demo'],
                      imageUrl: ['https://resources.mindx.edu.vn/img1.png'],
                      attachmentUrls: ['https://resources.mindx.edu.vn/doc1.pdf'],
                      comment: ',',
                      rejectReason: null,
                      relatedUrls: [{ name: 'Demo', url: 'https://scratch.mit.edu/projects/123', __typename: 'RelatedUrl' }]
                    }
                  }
                ]
              }
            }
          })
        };
      }
      if (body.operationName === 'UpdateStudentWork') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              studentWorks: {
                update: {
                  id: body.variables.payload.id,
                  status: 'PENDING',
                  studentId: body.variables.payload.payload.studentId,
                  displayOrder: 0,
                  latestData: body.variables.payload.payload.latestData
                }
              }
            }
          })
        };
      }
      if (body.operationName === 'CreateStudentWork') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              studentWorks: {
                create: {
                  id: 'sw-trung-new',
                  status: 'PENDING',
                  studentId: body.variables.payload.studentId,
                  displayOrder: 0,
                  latestData: body.variables.payload.latestData
                }
              }
            }
          })
        };
      }
      throw new Error(`Unexpected op: ${body.operationName}`);
    };

    delete require.cache[require.resolve(path.join(ROOT, 'extension/lmsApiClient.js'))];
    const client = require(path.join(ROOT, 'extension/lmsApiClient.js'));
    client.resetContexts();

    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ id: 'user-1', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    await client.saveJwtToken(`${header}.${payload}.sig`);

    await client.scanClasses({ status: 'running' });
    await client.selectClassAndScanSessions('cls-14');
    const read14 = await client.selectSessionAndReadData(14);
    assert.strictEqual(read14.isStudentWorkSession, true);
    assert.strictEqual(read14.students[0].studentWork.id, 'sw-kiet-1');
    assert.strictEqual(read14.students[1].studentWork, null);

    // 1. Update existing student work: preserves thumbnail, media, relatedUrls (without __typename) & updates comment
    const updRes = await client.saveStudentWork({
      studentName: 'PHẠM TUẤN KIỆT',
      studentId: 'st-kiet',
      commentText: 'Sản phẩm hoàn thiện tốt, slide rõ ràng, trả lời câu hỏi BGK tự tin.'
    });
    assert.strictEqual(updRes.success, true);
    assert.strictEqual(updRes.action, 'updated');
    const updCall = swCalls.find(c => c.operationName === 'UpdateStudentWork');
    assert.ok(updCall);
    assert.strictEqual(updCall.variables.payload.id, 'sw-kiet-1');
    assert.strictEqual(updCall.variables.payload.payload.latestData.title, 'SPCK của PHẠM TUẤN KIỆT');
    assert.strictEqual(updCall.variables.payload.payload.latestData.thumbnail, 'https://resources.mindx.edu.vn/uploads/images/custom-thumb.jpg');
    assert.deepStrictEqual(updCall.variables.payload.payload.latestData.videoUrls, ['https://youtu.be/demo']);
    assert.deepStrictEqual(updCall.variables.payload.payload.latestData.relatedUrls, [{ name: 'Demo', url: 'https://scratch.mit.edu/projects/123' }]);
    assert.strictEqual(updCall.variables.payload.payload.latestData.comment, 'Sản phẩm hoàn thiện tốt, slide rõ ràng, trả lời câu hỏi BGK tự tin.');

    // 2. Create new student work for student without existing record
    const crtRes = await client.saveStudentWork({
      studentName: 'Trần Đình Trung',
      studentId: 'st-trung',
      commentText: 'Thuyết trình mạch lạc, cần bổ sung thêm hiệu ứng âm thanh.'
    });
    assert.strictEqual(crtRes.success, true);
    assert.strictEqual(crtRes.action, 'created');
    const crtCall = swCalls.find(c => c.operationName === 'CreateStudentWork');
    assert.ok(crtCall);
    assert.strictEqual(crtCall.variables.payload.classSessionNumber, 14);
    assert.strictEqual(crtCall.variables.payload.latestData.title, 'Sản phẩm cuối khóa của Trần Đình Trung');
    assert.ok(crtCall.variables.payload.latestData.thumbnail.startsWith('https://resources.mindx.edu.vn/'));
    assert.strictEqual(crtCall.variables.payload.latestData.comment, 'Thuyết trình mạch lạc, cần bổ sung thêm hiệu ứng âm thanh.');

    // 3. Skip absent student
    const absRes = await client.saveStudentWork({
      studentName: 'Học Viên Vắng',
      studentId: 'st-vang',
      commentText: 'Không có'
    });
    assert.strictEqual(absRes.status, 'SKIPPED_ABSENT');
  });

  // 41. scanClasses includes FINISHED classes within 7 days of endDate / last slot date
  await runTest('scanClasses includes RUNNING and FINISHED classes within 7-day grace period, excludes >7 days', async () => {
    const store = {};
    global.chrome = {
      storage: {
        local: {
          get: async (keys) => {
            if (Array.isArray(keys)) {
              const out = {};
              keys.forEach(k => { if (k in store) out[k] = store[k]; });
              return out;
            }
            if (typeof keys === 'string') return keys in store ? { [keys]: store[keys] } : {};
            return { ...store };
          },
          set: async (obj) => { Object.assign(store, obj); }
        }
      },
      tabs: { query: async () => [] }
    };

    const nowMs = Date.parse('2026-12-05T13:50:00.000Z');
    global.LMS_GRAPHQL_QUERIES = require(path.join(ROOT, 'extension/lmsQueries.js'));
    global.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.operationName === 'FindInfoInRoleById') {
        return { ok: true, status: 200, json: async () => ({ data: { users: { findInfoInRoleById: { info: { id: 'user-1' } } } } }) };
      }
      if (body.operationName === 'GetClasses') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              classes: {
                data: [
                  { id: 'c-run', name: 'TK-C4K-RUN01', status: 'RUNNING', endDate: '2026-12-20T00:00:00.000Z', slots: [] },
                  { id: 'c-fin-6d', name: 'TK-C4K-PTA32', status: 'FINISHED', endDate: '2026-11-29T08:00:00.000Z', slots: [] },
                  { id: 'c-fin-slot', name: 'TK-C4K-SLOT5D', status: 'Finished', endDate: null, slots: [{ date: '2026-11-30T10:00:00.000Z' }] },
                  { id: 'c-fin-8d', name: 'TK-C4K-OLD8D', status: 'FINISHED', endDate: '2026-11-27T08:00:00.000Z', slots: [] },
                  { id: 'c-fin-nodate', name: 'TK-C4K-NODATE', status: 'FINISHED', endDate: null, slots: [] },
                  { id: 'c-rej', name: 'TK-C4K-REJ01', status: 'REJECTED', endDate: '2026-12-04T00:00:00.000Z', slots: [] }
                ].map(cls => ({ ...cls, teachers: [{ teacher: { id: 'user-1' }, role: { shortName: 'LEC' } }] }))
              }
            }
          })
        };
      }
      throw new Error(`Unexpected op: ${body.operationName}`);
    };

    delete require.cache[require.resolve(path.join(ROOT, 'extension/lmsApiClient.js'))];
    const client = require(path.join(ROOT, 'extension/lmsApiClient.js'));
    client.resetContexts();

    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ id: 'user-1', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    await client.saveJwtToken(`${header}.${payload}.sig`);

    const res = await client.scanClasses({ status: 'running', now: nowMs });
    assert.strictEqual(res.success, true);
    const ids = res.classes.map(c => c.id);
    assert.deepStrictEqual(ids, ['c-run', 'c-fin-6d', 'c-fin-slot', 'c-fin-nodate']);
  });

  // 42. Session 14 Quick Note Tags (thuyết trình, slide, sản phẩm, hỏi đáp BGK)
  await runTest('Session 14: dedicated presentation/slide/BGK quick-note tags', async () => {
    const rawMain = `data:text/javascript;base64,${Buffer.from('export function switchTab() {}', 'utf8').toString('base64')}`;
    const rawReview = `data:text/javascript;base64,${Buffer.from('export function setReviewData() {} export function runReviewAiStreaming() {}', 'utf8').toString('base64')}`;
    const rawConfig = `data:text/javascript;base64,${Buffer.from('export function getGeminiConfig() { return {}; }', 'utf8').toString('base64')}`;
    const rawCur = `data:text/javascript;base64,${Buffer.from('export const curriculumService = {};', 'utf8').toString('base64')}`;
    const rawToast = `data:text/javascript;base64,${Buffer.from('export const toast = {};', 'utf8').toString('base64')}`;
    const rawGuard = `data:text/javascript;base64,${Buffer.from('export function handleSessionExpiredIfAny() {}', 'utf8').toString('base64')}`;
    const rawTp = `data:text/javascript;base64,${Buffer.from('export function setTeacherPointContext() {}', 'utf8').toString('base64')}`;
    const rawFp = `data:text/javascript;base64,${Buffer.from('export function setFinalProjectContext() {}', 'utf8').toString('base64')}`;
    const rawIcons = `data:text/javascript;base64,${Buffer.from('export const ICONS = {};', 'utf8').toString('base64')}`;
    const rawBridge = `data:text/javascript;base64,${Buffer.from('export function apiRequest() {}', 'utf8').toString('base64')}`;
    const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
    const stylesUrl = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;
    const rawStudents = fs.readFileSync(path.join(ROOT, 'js/tabs/students.js'), 'utf8').replace('../services/classVisibility.js', visibilityUrl)
      .replace("from '../main.js'", `from '${rawMain}'`)
      .replace("from './review.js'", `from '${rawReview}'`)
      .replace("from './config.js'", `from '${rawConfig}'`)
      .replace("from '../services/curriculum.js'", `from '${rawCur}'`)
      .replace("from '../services/toast.js'", `from '${rawToast}'`)
      .replace("from '../services/sessionGuard.js'", `from '${rawGuard}'`)
      .replace("from './teacherPoint.js'", `from '${rawTp}'`)
      .replace("from './finalProject.js'", `from '${rawFp}'`)
      .replace("from '../services/icons.js'", `from '${rawIcons}'`)
      .replace("from '../services/apiBridge.js'", `from '${rawBridge}'`)
      .replace("from '../config/commentStyles.js'", `from '${stylesUrl}'`);
    const studentsUrl = `data:text/javascript;base64,${Buffer.from(rawStudents, 'utf8').toString('base64')}`;
    const { getQuickNoteTagsForSession } = await import(studentsUrl);

    const tags14 = getQuickNoteTagsForSession('TK-C4K-PTA32', 14).map(t => t.label);
    assert.ok(tags14.some(l => l.includes('Slide thuyết trình')));
    assert.ok(tags14.some(l => l.includes('BGK')));
    assert.ok(tags14.some(l => l.includes('Sản phẩm')));
    assert.strictEqual(tags14.some(l => l.includes('BTVN')), false);

    const tags13 = getQuickNoteTagsForSession('TK-C4K-PTA32', 13).map(t => t.label);
    assert.ok(tags13.some(l => l.includes('BTVN')));
    assert.strictEqual(tags13.some(l => l.includes('BGK')), false);

    // PTB Session 14: HackerRank Coding Showdown (tập trung, kỹ năng lập trình, ghi nhớ, tư duy logic — không thuyết trình/slide/BGK)
    const tagsPtb14 = getQuickNoteTagsForSession('PVT-C4K-PTB35-HB', 14).map(t => t.label);
    assert.ok(tagsPtb14.some(l => l.includes('Tập trung')));
    assert.ok(tagsPtb14.some(l => l.includes('lập trình')));
    assert.ok(tagsPtb14.some(l => l.includes('Ghi nhớ')));
    assert.ok(tagsPtb14.some(l => l.includes('Tư duy logic')));
    assert.strictEqual(tagsPtb14.some(l => l.includes('Slide thuyết trình') || l.includes('BGK')), false);
  });

  // 43. Session 14 Final Evaluation (Demo + ĐNL + StudentLetters) & Course Progression Map
  await runTest('Session 14 Final: distributeDemoScore(4.5), 60/40 score (4.49->B), UpdateSlotComment(Final) + StudentLetters + roadmap', async () => {
    const store = {};
    global.chrome = {
      storage: {
        local: {
          get: async (keys) => {
            if (Array.isArray(keys)) {
              const out = {};
              keys.forEach(k => { if (k in store) out[k] = store[k]; });
              return out;
            }
            if (typeof keys === 'string') return keys in store ? { [keys]: store[keys] } : {};
            return { ...store };
          },
          set: async (obj) => { Object.assign(store, obj); }
        }
      },
      tabs: { query: async () => [] }
    };

    const calls = [];
    global.LMS_GRAPHQL_QUERIES = require(path.join(ROOT, 'extension/lmsQueries.js'));
    global.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push({ operationName: body.operationName, variables: body.variables });

      if (body.operationName === 'GetClassById') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              classesById: {
                id: 'cls-final-14',
                name: 'TK-C4K-PTA32',
                numberOfSessions: 14,
                classSites: [{ _id: 'site-14' }],
                courseProcessId: 'cp-14',
                course: { id: 'crs-pta', name: 'App Producer Advanced', shortName: 'PTA' },
                courseProcess: {
                  id: 'cp-14',
                  configEvaluationRank: {
                    isCalculate: true,
                    evaluationRanks: [
                      { id: 'r1', rank: 'S', minScore: 4.75, maxScore: 5 },
                      { id: 'r2', rank: 'A', minScore: 4.5, maxScore: 4.74 },
                      { id: 'r3', rank: 'B', minScore: 4.0, maxScore: 4.49 },
                      { id: 'r4', rank: 'C', minScore: 3.0, maxScore: 3.99 },
                      { id: 'r5', rank: 'D', minScore: 0, maxScore: 2.99 }
                    ]
                  },
                  finalSession: {
                    id: 'fs-1',
                    demoScore: {
                      id: 'demo-proc-1',
                      commentAreas: [
                        {
                          id: 'area-demo-1',
                          name: 'Demo2024 | PTA',
                          type: 'DEMO',
                          isActive: true,
                          demo: [
                            { id: 'd1', title: 'Tư duy máy tính, tư duy thuật toán', maxScore: 1.5 },
                            { id: 'd2', title: 'Tư duy sáng tạo', maxScore: 1 },
                            { id: 'd3', title: 'Kỹ năng giao tiếp, hợp tác', maxScore: 0.5 },
                            { id: 'd4', title: 'Giải quyết vấn đề', maxScore: 1 },
                            { id: 'd5', title: 'Kỹ năng sử dụng máy tính', maxScore: 1 }
                          ]
                        }
                      ]
                    },
                    finalEvaluations: [
                      {
                        id: 'eval-kt',
                        title: 'KIẾN THỨC',
                        commentAreas: [
                          { id: 'r-kt-1', name: 'Kiến thức lớp', type: 'RATE', isActive: true, rates: [{ value: 4, commentSamples: ['- Hiểu bài tốt'] }] },
                          { id: 'r-kt-2', name: 'Tự học', type: 'RATE', isActive: true, rates: [{ value: 5, commentSamples: ['- Tự học xuất sắc'] }] }
                        ]
                      },
                      {
                        id: 'eval-kn',
                        title: 'KỸ NĂNG',
                        commentAreas: [
                          { id: 'r-kn-1', name: 'Giao tiếp', type: 'RATE', isActive: true, rates: [{ value: 4, commentSamples: ['- Tích cực thảo luận'] }] }
                        ]
                      }
                    ]
                  }
                },
                slots: [
                  {
                    _id: 'slot-f14',
                    index: 14,
                    date: '2026-11-29T08:00:00.000Z',
                    summary: '<p>DEMO</p>',
                    studentAttendance: [
                      {
                        _id: 'att-kiet-14',
                        status: 'ATTENDED',
                        comment: '',
                        student: { id: 'st-kiet', fullName: 'PHẠM TUẤN KIỆT' }
                      }
                    ]
                  }
                ]
              }
            }
          })
        };
      }
      if (body.operationName === 'FindAllWithClass') {
        return { ok: true, status: 200, json: async () => ({ data: { findAllWithClass: [] } }) };
      }
      if (body.operationName === 'findAllStudentWorks') {
        return { ok: true, status: 200, json: async () => ({ data: { findAllStudentWorks: { data: [] } } }) };
      }
      if (body.operationName === 'GetEmailTemplates') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              emailTemplates: {
                data: [
                  {
                    id: 'tpl-1',
                    name: 'Default Letter',
                    content: '<div>Gửi @studentFullName (@studentName) khóa @courseName: @learnedFromMindx | @suggestionsFromMindx | @futureDirection</div>'
                  }
                ]
              }
            }
          })
        };
      }
      if (body.operationName === 'FindOneByCriteria') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              findOneByCriteria: {
                id: 'letter-kiet-1',
                studentId: 'st-kiet',
                classId: 'cls-final-14',
                emailTemplateId: 'tpl-1',
                sourceContent: '<div>Gửi @studentFullName (@studentName) khóa @courseName: @learnedFromMindx | @suggestionsFromMindx | @futureDirection</div>',
                macros: []
              }
            }
          })
        };
      }
      if (body.operationName === 'UpdateSlotComment') {
        return { ok: true, status: 200, json: async () => ({ data: { classes: { updateSlotComment: { id: 'cls-final-14', slots: [] } } } }) };
      }
      if (body.operationName === 'StudentLetters') {
        return { ok: true, status: 200, json: async () => ({ data: { studentLetters: { update: { id: 'letter-kiet-1' } } } }) };
      }
      throw new Error(`Unexpected op: ${body.operationName}`);
    };

    delete require.cache[require.resolve(path.join(ROOT, 'extension/lmsApiClient.js'))];
    const client = require(path.join(ROOT, 'extension/lmsApiClient.js'));
    client.resetContexts();

    // 1. Test distributeDemoScore(4.5) matches exact total 4.5 and respects maxScore
    const ptaDemoQs = [
      { courseProcessDemoDetailId: 'd1', title: 'Q1', maxScore: 1.5 },
      { courseProcessDemoDetailId: 'd2', title: 'Q2', maxScore: 1 },
      { courseProcessDemoDetailId: 'd3', title: 'Q3', maxScore: 0.5 },
      { courseProcessDemoDetailId: 'd4', title: 'Q4', maxScore: 1 },
      { courseProcessDemoDetailId: 'd5', title: 'Q5', maxScore: 1 }
    ];
    const dist45 = client.distributeDemoScore(4.5, ptaDemoQs);
    const sum45 = Math.round(dist45.reduce((acc, q) => acc + q.score, 0) * 100) / 100;
    assert.strictEqual(sum45, 4.5);
    dist45.forEach(q => assert.ok(q.score >= 0 && q.score <= q.maxScore));

    // 2. Test 60/40 final score calculation (4.75 & 4.11 -> 4.49 Rank B)
    const calc = client.computeFinalScores(
      { demoScore: 4.75, competencyScore: 4.11, rateGrades: {} },
      null,
      {
        demoWeight: 0.6,
        competencyWeight: 0.4,
        evaluationRanks: [
          { rank: 'S', minScore: 4.75, maxScore: 5 },
          { rank: 'A', minScore: 4.5, maxScore: 4.74 },
          { rank: 'B', minScore: 4.0, maxScore: 4.49 }
        ]
      }
    );
    assert.strictEqual(calc.totalScore, 4.49);
    assert.strictEqual(calc.rank, 'B');

    // 3. E2E read & save Final (UpdateSlotComment slotType='Final' + StudentLetters update)
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ id: 'user-1', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    await client.saveJwtToken(`${header}.${payload}.sig`);

    await client.selectClassAndScanSessions('cls-final-14');
    const read14 = await client.selectSessionAndReadData(14);
    assert.strictEqual(read14.isFinalSession, true);
    assert.strictEqual(read14.finalBundle.demoConfig.courseProcessDemoId, 'demo-proc-1');
    assert.strictEqual(read14.students[0].studentLetter.id, 'letter-kiet-1');

    const saveRes = await client.saveSingleComment({
      studentName: 'PHẠM TUẤN KIỆT',
      studentId: 'st-kiet',
      rating: 'Giỏi',
      finalData: {
        demoScore: 4.5,
        demoQuestions: dist45,
        rateGrades: { 'r-kt-1': 4, 'r-kt-2': 5, 'r-kn-1': 4 }
      },
      studentLetter: {
        id: 'letter-kiet-1',
        learnedFromMindx: 'Con đã nắm vững Python OOP và PyQt6.',
        suggestionsFromMindx: 'Con nên luyện thêm thiết kế giao diện.',
        futureDirection: 'Khóa PTI tiếp theo con sẽ học phát triển ứng dụng nâng cao.'
      }
    });
    assert.strictEqual(saveRes.success, true);
    assert.strictEqual(saveRes.letterSaved, true);

    const slotCall = calls.find(c => c.operationName === 'UpdateSlotComment');
    assert.ok(slotCall);
    assert.strictEqual(slotCall.variables.payload.slotType, 'Final');
    assert.strictEqual(slotCall.variables.payload.studentComment.byAreas[0].type, 'DEMO');
    assert.strictEqual(slotCall.variables.payload.studentComment.byAreas[0].courseProcessDemoId, 'demo-proc-1');
    assert.strictEqual(slotCall.variables.payload.studentComment.byAreas[1].type, 'RATE');
    assert.strictEqual(slotCall.variables.payload.studentComment.byAreas[1].courseProcessFinalEvaluationId, 'eval-kt');
    assert.strictEqual(slotCall.variables.payload.studentComment.byAreas[1].courseProcessFinalEvaluationTitle, 'KIẾN THỨC');

    const letterCall = calls.find(c => c.operationName === 'StudentLetters');
    assert.ok(letterCall);
    assert.strictEqual(letterCall.variables.payload.id, 'letter-kiet-1');
    assert.ok(letterCall.variables.payload.content.includes('PHẠM TUẤN KIỆT'));
    assert.ok(letterCall.variables.payload.content.includes('Con đã nắm vững Python OOP và PyQt6.'));
    assert.ok(letterCall.variables.payload.content.includes('Khóa PTI tiếp theo'));

    // 4. Test C4K & Robotics Course Progression Roadmap + buildDefaultStudentLetter (no AI)
    const { curriculumService } = await import(pathToFileURL(path.join(ROOT, 'js/services/curriculum.js')).href);
    assert.strictEqual(curriculumService.getNextCourseCode('SI'), 'GB');
    assert.strictEqual(curriculumService.getNextCourseCode('GI'), 'PTB');
    assert.strictEqual(curriculumService.getNextCourseCode('PTI'), 'JSB');
    assert.strictEqual(curriculumService.getNextCourseCode('JSI'), 'CSB');
    assert.strictEqual(curriculumService.getNextCourseCode('CSI'), '18+');
    assert.strictEqual(curriculumService.getNextCourseCode('PREI'), 'ARMB');
    assert.strictEqual(curriculumService.getNextCourseCode('ARMI'), 'SEMIB');
    assert.strictEqual(curriculumService.getNextCourseCode('SEMII'), 'GB');

    // Mock fetch for curriculum JSON files inside buildDefaultStudentLetter
    const prevFetch = global.fetch;
    global.fetch = async (url) => {
      const name = String(url).split('/').pop();
      const filePath = path.join(ROOT, 'data/curriculum', name);
      if (fs.existsSync(filePath)) {
        return { ok: true, json: async () => JSON.parse(fs.readFileSync(filePath, 'utf8')) };
      }
      return { ok: false, status: 404 };
    };
    const defaultLetter = await curriculumService.buildDefaultStudentLetter({
      classCode: 'TK-C4K-PTA32',
      rating: 'Khá',
      note: 'Thuyết trình tự tin'
    });
    const semiiLetter = await curriculumService.buildDefaultStudentLetter({
      classCode: 'TK-ROB-SEMII08',
      rating: 'Giỏi',
      note: 'Thuyết trình rõ ràng, lập trình robot mượt'
    });
    global.fetch = prevFetch;
    assert.ok(defaultLetter.learnedFromMindx.includes('App Producer'));
    assert.ok(defaultLetter.suggestionsFromMindx.includes('Thuyết trình tự tin'));
    assert.ok(defaultLetter.futureDirection.includes('Intensive') || defaultLetter.futureDirection.includes('PTI'));
    assert.ok(semiiLetter.futureDirection.includes('Game Creator - Basic'), 'SEMII futureDirection must point to GB (Game Creator - Basic)');
    assert.ok(semiiLetter.futureDirection.includes('GameMaker'), 'SEMII futureDirection must mention GameMaker');

    // 5. Verify saveStudentWork prioritizes new commentText over old placeholder "," in studentWorkData
    let swUpdatePayload = null;
    global.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.operationName === 'findAllStudentWorks') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              findAllStudentWorks: {
                data: [
                  {
                    id: 'sw-quan-1',
                    studentId: 'st-kiet',
                    displayOrder: 0,
                    latestData: { title: 'SPCK', thumbnail: 'https://resources.mindx.edu.vn/t.jpg', comment: ',', videoUrls: [], imageUrl: [], attachmentUrls: [], relatedUrls: [] }
                  }
                ]
              }
            }
          })
        };
      }
      if (body.operationName === 'UpdateStudentWork') {
        swUpdatePayload = body.variables.payload;
        return { ok: true, status: 200, json: async () => ({ data: { studentWorks: { update: { id: 'sw-quan-1', latestData: swUpdatePayload.payload.latestData } } } }) };
      }
      throw new Error(`Unexpected op in SW test: ${body.operationName}`);
    };
    const swRes = await client.saveStudentWork({
      studentName: 'PHẠM TUẤN KIỆT',
      studentId: 'st-kiet',
      studentWorkData: { id: 'sw-quan-1', latestData: { title: 'SPCK', comment: ',' } },
      commentText: 'Nhận xét thuyết trình mới cực kỳ chi tiết'
    });
    assert.strictEqual(swRes.success, true);
    assert.strictEqual(swRes.action, 'updated');
    assert.strictEqual(swUpdatePayload.payload.latestData.comment, 'Nhận xét thuyết trình mới cực kỳ chi tiết');
  });

  // 44. Auto-switch custom criteria between Robotics and Coding based on active class group
  await runTest('CommentStyles Auto-Switch: swaps Robotics <-> Coding custom criteria automatically when class type mismatches', async () => {
    const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
    const stylesUrl = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;
    const { resolveStyleConfigForCourse, CUSTOM_CRITERIA_TEMPLATES } = await import(stylesUrl);

    const robTpl = CUSTOM_CRITERIA_TEMPLATES.find(t => t.id === 'robotics').criteria;
    const codTpl = CUSTOM_CRITERIA_TEMPLATES.find(t => t.id === 'coding').criteria;
    const threeTpl = CUSTOM_CRITERIA_TEMPLATES.find(t => t.id === 'three_parts').criteria;

    // 1. Robotics criteria on C4K class -> auto-switched to Coding
    const resC4K = resolveStyleConfigForCourse({ mode: 'custom', customCriteria: robTpl, outputFormat: 'bullets' }, 'C4K');
    assert.strictEqual(resC4K.customCriteria, codTpl);
    assert.strictEqual(resC4K.outputFormat, 'bullets');

    // 2. Coding criteria on ROB class -> auto-switched to Robotics
    const resROB = resolveStyleConfigForCourse({ mode: 'custom', customCriteria: codTpl, outputFormat: 'paragraph' }, 'ROB');
    assert.strictEqual(resROB.customCriteria, robTpl);
    assert.strictEqual(resROB.outputFormat, 'paragraph');

    // 3. Neutral 3-part criteria stays untouched
    const resNeutral = resolveStyleConfigForCourse({ mode: 'custom', customCriteria: threeTpl, outputFormat: 'bullets' }, 'C4K');
    assert.strictEqual(resNeutral.customCriteria, threeTpl);
  });

  // 48. ROB Session 14: StudentLetters create when missing letterId + Final CONTENT area (Xếp hạng giải)
  await runTest('ROB Session 14: creates StudentLetter when letterId is null and saves CONTENT area with grade + HTML content', async () => {
    const queries = require(path.join(ROOT, 'extension/lmsQueries.js'));
    assert.ok(queries.CREATE_STUDENT_LETTERS_MUTATION.includes('create(payload: $payload)'), 'CREATE_STUDENT_LETTERS_MUTATION must exist');

    const prevChrome = global.chrome;
    const prevFetch = global.fetch;
    const storageMem = {};
    const graphqlCalls = [];

    try {
      const dummyJwt = `hdr.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 7200 })).toString('base64')}.sig`;
      storageMem.mindx_lms_jwt_session = { token: dummyJwt, savedAt: Date.now() };

      const robFinalBundle = {
        id: 'final-rob-1',
        demoConfig: {
          courseProcessDemoId: 'demo-proc-1',
          commentAreaId: 'area-demo-1',
          areaName: 'Demo2024 | ROB',
          maxTotalScore: 5,
          demoQuestions: [
            { courseProcessDemoDetailId: 'dq1', title: 'Tư duy máy tính', maxScore: 1.25, score: 1, result: false },
            { courseProcessDemoDetailId: 'dq2', title: 'Sáng tạo mô hình', maxScore: 0.75, score: 0.75, result: false },
            { courseProcessDemoDetailId: 'dq3', title: 'Giao tiếp, hợp tác', maxScore: 1, score: 1, result: false },
            { courseProcessDemoDetailId: 'dq4', title: 'Sử dụng máy tính', maxScore: 0.5, score: 0.5, result: false },
            { courseProcessDemoDetailId: 'dq5', title: 'Giải quyết vấn đề', maxScore: 1.5, score: 1.5, result: false }
          ]
        },
        finalEvaluationGroups: [
          {
            id: 'grp-kt',
            title: 'KIẾN THỨC',
            alwaysShow: true,
            areas: [
              { id: 'r1', type: 'RATE', name: 'KT 1', rates: [{ value: 4, description: 'KT1-4' }] },
              { id: 'r2', type: 'RATE', name: 'KT 2', rates: [{ value: 3, description: 'KT2-3' }] }
            ]
          },
          {
            id: 'grp-kn',
            title: 'KỸ NĂNG',
            alwaysShow: true,
            areas: [
              { id: 'r3', type: 'RATE', name: 'KN 1', rates: [{ value: 3, description: 'KN1-3' }] },
              { id: 'r4', type: 'RATE', name: 'KN 2', rates: [{ value: 3, description: 'KN2-3' }] },
              { id: 'r5', type: 'RATE', name: 'KN 3', rates: [{ value: 3, description: 'KN3-3' }] },
              { id: 'r6', type: 'RATE', name: 'KN 4', rates: [{ value: 3, description: 'KN4-3' }] },
              { id: 'r7', type: 'RATE', name: 'KN 5', rates: [{ value: 4, description: 'KN5-4' }] }
            ]
          },
          {
            id: 'grp-td',
            title: 'THÁI ĐỘ',
            alwaysShow: true,
            areas: [
              { id: 'r8', type: 'RATE', name: 'TD 1', rates: [{ value: 4, description: 'TD1-4' }] },
              { id: 'r9', type: 'RATE', name: 'TD 2', rates: [{ value: 3, description: 'TD2-3' }] }
            ]
          },
          {
            id: 'grp-rank',
            title: 'XẾP HẠNG GIẢI CỦA HỌC VIÊN',
            alwaysShow: true,
            areas: [
              { id: 'c-rank', type: 'CONTENT', name: 'Xếp hạng học viên trên lớp' }
            ]
          }
        ],
        allFinalRateAreas: [
          { id: 'r1', type: 'RATE' }, { id: 'r2', type: 'RATE' },
          { id: 'r3', type: 'RATE' }, { id: 'r4', type: 'RATE' }, { id: 'r5', type: 'RATE' }, { id: 'r6', type: 'RATE' }, { id: 'r7', type: 'RATE' },
          { id: 'r8', type: 'RATE' }, { id: 'r9', type: 'RATE' },
          { id: 'c-rank', type: 'CONTENT' }
        ],
        contentAreas: [{ id: 'c-rank', type: 'CONTENT', name: 'Xếp hạng học viên trên lớp' }]
      };

      storageMem.mindx_lms_active_session_ctx = {
        classId: 'cls-rob-14',
        classCode: 'PVT-ROB-ARMI24',
        courseName: 'Robotics Arm Intensive',
        classSiteId: 'site-1',
        courseProcessId: 'cp-proc-1',
        slotId: 'slot-14',
        sessionNumber: 14,
        finalSchemaLoaded: true,
        finalBundle: robFinalBundle,
        finalGradingConfig: { demoWeight: 0.6, competencyWeight: 0.4 },
        studentLetterTemplate: {
          id: 'tpl-letter-1',
          content: '<div>Gửi @studentFullName (@studentName) - @courseName | @learnedFromMindx | @suggestionsFromMindx | @futureDirection</div>'
        },
        students: [
          {
            studentId: 'stu-khang',
            studentAttendanceId: 'att-khang',
            studentName: 'Phạm Trần Phúc Khang',
            attendanceStatus: 'PRESENT',
            studentLetter: {
              id: null,
              emailTemplateId: 'tpl-letter-1',
              sourceContent: '<div>Gửi @studentFullName (@studentName) - @courseName | @learnedFromMindx | @suggestionsFromMindx | @futureDirection</div>',
              learnedFromMindx: '',
              suggestionsFromMindx: '',
              futureDirection: ''
            }
          }
        ]
      };

      global.chrome = {
        storage: {
          local: {
            get: async (keys) => {
              if (typeof keys === 'string') return { [keys]: storageMem[keys] };
              const out = {};
              for (const k of (Array.isArray(keys) ? keys : Object.keys(keys || {}))) out[k] = storageMem[k];
              return out;
            },
            set: async (obj) => { Object.assign(storageMem, obj); },
            remove: async (k) => { delete storageMem[k]; }
          }
        }
      };

      global.fetch = async (_url, opts) => {
        const body = JSON.parse(opts.body);
        graphqlCalls.push(body);
        if (body.operationName === 'UpdateSlotComment') {
          return { ok: true, status: 200, json: async () => ({ data: { classes: { updateSlotComment: { id: 'cls-rob-14' } } } }) };
        }
        if (body.operationName === 'FindOneByCriteria') {
          return { ok: true, status: 200, json: async () => ({ data: { findOneByCriteria: null } }) };
        }
        if (body.operationName === 'StudentLetters') {
          if (body.query.includes('create(payload:')) {
            return { ok: true, status: 200, json: async () => ({ data: { studentLetters: { create: { id: 'letter-created-99' } } } }) };
          }
          return { ok: true, status: 200, json: async () => ({ data: { studentLetters: { update: { id: body.variables.payload.id } } } }) };
        }
        return { ok: true, status: 200, json: async () => ({ data: {} }) };
      };

      delete require.cache[require.resolve(path.join(ROOT, 'extension/lmsApiClient.js'))];
      const client = require(path.join(ROOT, 'extension/lmsApiClient.js'));

      const res1 = await client.saveSingleComment({
        studentName: 'Phạm Trần Phúc Khang',
        studentId: 'stu-khang',
        rating: 'Khá',
        commentText: 'Con thuyết trình tự tin, lập trình robot mượt mà và trả lời câu hỏi BGK tốt.',
        finalData: {
          demoQuestions: robFinalBundle.demoConfig.demoQuestions,
          rateGrades: { r1: 4, r2: 3, r3: 3, r4: 3, r5: 3, r6: 3, r7: 4, r8: 4, r9: 3, 'c-rank': 1 },
          areaContents: {}
        },
        studentLetter: {
          id: null,
          emailTemplateId: 'tpl-letter-1',
          sourceContent: storageMem.mindx_lms_active_session_ctx.studentLetterTemplate.content,
          learnedFromMindx: 'Đã học lắp ráp và lập trình VEX GO.',
          suggestionsFromMindx: 'Khuyến khích con luyện tập thêm.',
          futureDirection: 'Sẵn sàng lên lớp Semi.'
        }
      });

      assert.strictEqual(res1.success, true);
      assert.strictEqual(res1.letterSaved, true, 'Letter must be created and saved even when initial letterId is null');
      assert.strictEqual(res1.finalSummary.demoScore, 4.75);
      assert.strictEqual(res1.finalSummary.competencyScore, 3.1);
      assert.strictEqual(res1.finalSummary.totalScore, 4.09);
      assert.strictEqual(res1.finalSummary.rank, 'B');

      const updateSlotCall = graphqlCalls.find(c => c.operationName === 'UpdateSlotComment');
      assert.ok(updateSlotCall, 'UpdateSlotComment must be called');
      const contentAreaPayload = updateSlotCall.variables.payload.studentComment.byAreas.find(a => a.commentAreaId === 'c-rank');
      assert.ok(contentAreaPayload, 'XẾP HẠNG GIẢI area must be included in byAreas');
      assert.strictEqual(contentAreaPayload.type, 'CONTENT');
      assert.strictEqual(contentAreaPayload.grade, 1);
      assert.ok(contentAreaPayload.content.includes('thuyết trình tự tin'), 'CONTENT area must fallback to commentText when areaContents is empty');
      assert.ok(updateSlotCall.variables.payload.studentComment.content.includes('XẾP HẠNG GIẢI CỦA HỌC VIÊN'));

      const createLetterCall = graphqlCalls.find(c => c.operationName === 'StudentLetters' && c.query.includes('create(payload:'));
      assert.ok(createLetterCall, 'StudentLetters.create must be called when letterId is null');
      assert.strictEqual(createLetterCall.variables.payload.classId, 'cls-rob-14');
      assert.strictEqual(createLetterCall.variables.payload.studentId, 'stu-khang');
      assert.strictEqual(createLetterCall.variables.payload.emailTemplateId, 'tpl-letter-1');
      assert.ok(createLetterCall.variables.payload.content.includes('Đã học lắp ráp và lập trình VEX GO.'));

      // Second save should reuse created letterId and call update instead of create
      const res2 = await client.saveSingleComment({
        studentName: 'Phạm Trần Phúc Khang',
        studentId: 'stu-khang',
        rating: 'Giỏi',
        commentText: 'Comment fallback',
        finalData: {
          demoQuestions: robFinalBundle.demoConfig.demoQuestions,
          rateGrades: { r1: 4, r2: 3, r3: 3, r4: 3, r5: 3, r6: 3, r7: 4, r8: 4, r9: 3, 'c-rank': 5 },
          areaContents: { 'c-rank': 'Nhận xét riêng từ ô trang Học viên.' }
        },
        studentLetter: {
          learnedFromMindx: 'Cập nhật nội dung thư.',
          suggestionsFromMindx: 'Gợi ý mới.',
          futureDirection: 'Định hướng mới.'
        }
      });
      assert.strictEqual(res2.letterSaved, true);
      const updateLetterCall = graphqlCalls.find(c => c.operationName === 'StudentLetters' && c.query.includes('update(payload:'));
      assert.ok(updateLetterCall, 'Second save must call StudentLetters.update using the created letterId');
      assert.strictEqual(updateLetterCall.variables.payload.id, 'letter-created-99');

      const updateSlotCall2 = graphqlCalls.filter(c => c.operationName === 'UpdateSlotComment')[1];
      const contentAreaPayload2 = updateSlotCall2.variables.payload.studentComment.byAreas.find(a => a.commentAreaId === 'c-rank');
      assert.strictEqual(contentAreaPayload2.grade, 5);
      assert.ok(contentAreaPayload2.content.includes('Nhận xét riêng từ ô trang Học viên.'));
    } finally {
      global.chrome = prevChrome;
      global.fetch = prevFetch;
    }
  });

  // 49. Zalo Session 1 Welcome & Session 14 Graduation messages (RGB Whitelist & Roadmap)
  await runTest('Zalo Session 1 Welcome & Session 14 Graduation: generates RGB-whitelist rich text with teacher intro, roadmap, and album link', async () => {
    const rawZalo = fs.readFileSync(path.join(ROOT, 'js/tabs/zalo.js'), 'utf8').replace('../services/classVisibility.js', visibilityUrl);
    const stubServices = `data:text/javascript;base64,${Buffer.from('export const curriculumService = { getNextCourseCode: () => "" }; export const toast = { success(){}, warning(){}, error(){} }; export const getGeminiConfig = () => ({}); export const geminiClient = {}; export const apiRequest = async () => ({});', 'utf8').toString('base64')}`;
    const patchedZalo = rawZalo
      .replace(/from\s+['"]\.\.\/services\/curriculum\.js['"]/g, `from '${stubServices}'`)
      .replace(/from\s+['"]\.\.\/services\/toast\.js['"]/g, `from '${stubServices}'`)
      .replace(/from\s+['"]\.\/config\.js['"]/g, `from '${stubServices}'`)
      .replace(/from\s+['"]\.\.\/services\/geminiClient\.js['"]/g, `from '${stubServices}'`)
      .replace(/from\s+['"]\.\.\/services\/apiBridge\.js['"]/g, `from '${stubServices}'`);
    const zaloUrl = `data:text/javascript;base64,${Buffer.from(patchedZalo, 'utf8').toString('base64')}`;
    const { buildZaloWelcomeContent, buildZaloGraduationContent } = await import(zaloUrl);

    const allowedRgb = new Set([
      'rgb(242, 120, 6)',
      'rgb(219, 52, 46)',
      'rgb(21, 168, 95)',
      'rgb(8, 28, 54)',
      'rgb(255, 255, 255)'
    ]);
    const assertZaloWhitelist = (html, label) => {
      assert.ok(!/class\s*=/i.test(html), `${label}: must not use CSS class`);
      assert.ok(!/#[0-9a-f]{3,6}\b/i.test(html), `${label}: must not use hex colors`);
      const rgbs = html.match(/rgb\([^)]+\)/gi) || [];
      assert.ok(rgbs.length > 0, `${label}: must contain inline RGB colors`);
      for (const c of rgbs) {
        assert.ok(allowedRgb.has(c.toLowerCase()), `${label}: disallowed RGB ${c}`);
      }
    };

    // 1. Session 1 Welcome - Robotics ARMA
    const welcomeArma = buildZaloWelcomeContent({
      courseCode: 'ARMA',
      teacherName: 'Nguyễn Anh Tuấn',
      teacherIntro: 'Thầy có kinh nghiệm đồng hành cùng nhiều lớp Robotics tại MindX.',
      classCode: 'PVT-ROB-ARMA26',
      course: {
        name: 'Robotics Arm Advance',
        platform: 'VEX GO',
        sessions: [
          { sessionNumber: 1, title: 'Cánh tay Robot' },
          { sessionNumber: 2, title: 'Cảm biến màu sắc' },
          { sessionNumber: 4, title: 'Checkpoint 1' }
        ]
      }
    });
    assertZaloWhitelist(welcomeArma.richHtml, 'Welcome ARMA');
    assert.ok(welcomeArma.plainText.includes('Kính chào Quý Phụ huynh lớp PVT-ROB-ARMI24') || welcomeArma.plainText.includes('Kính chào Quý Phụ huynh lớp PVT-ROB-ARMA26'));
    assert.ok(welcomeArma.plainText.includes('Nguyễn Anh Tuấn'));
    assert.ok(welcomeArma.plainText.includes('Thầy có kinh nghiệm đồng hành'));
    assert.ok(welcomeArma.plainText.includes('Buổi 4 & Buổi 8'));
    assert.ok(welcomeArma.plainText.includes('Cánh tay Robot'));
    assert.ok(welcomeArma.plainText.includes('NHỮNG GIÁ TRỊ CON SẼ GẶT HÁI'));

    // 2. Session 1 Welcome - ROBOGEN -> Checkpoint 5 & 9
    const welcomeRobogen = buildZaloWelcomeContent({
      courseCode: 'ROBOGEN',
      teacherName: 'Nguyễn Anh Tuấn',
      classCode: 'PVT-ROG-01',
      course: { name: 'Robogen', platform: 'VEX GO', sessions: [] }
    });
    assert.ok(welcomeRobogen.plainText.includes('Buổi 5 & Buổi 9'));

    // 3. Session 1 Welcome - PTB -> HackerRank final
    const welcomePtb = buildZaloWelcomeContent({
      courseCode: 'PTB',
      teacherName: 'Nguyễn Anh Tuấn',
      classCode: 'TK-C4K-PTB12',
      course: { name: 'Python Basic', platform: 'Python', sessions: [] }
    });
    assert.ok(welcomePtb.plainText.includes('Buổi 5 & Buổi 9'));
    assert.ok(welcomePtb.plainText.includes('HackerRank'));

    // 4. Session 14 Graduation - Formal & professional thank-you message + SEMII -> GB (GameMaker)
    const gradFormal = buildZaloGraduationContent({
      courseCode: 'SEMII',
      teacherName: 'Nguyễn Anh Tuấn',
      classCode: 'TK-ROB-SEMII08',
      course: {
        name: 'Robotics Semi Intensive',
        platform: 'VEX IQ',
        sessions: [
          { sessionNumber: 1, title: 'Cảm biến tiên tiến' },
          { sessionNumber: 2, title: 'Robot đa năng' }
        ]
      },
      nextCourse: { code: 'GB', name: 'Game Creator - Basic', platform: 'GameMaker' }
    });
    assertZaloWhitelist(gradFormal.richHtml, 'Graduation formal');
    assert.ok(gradFormal.plainText.includes('Kính chào Quý Phụ huynh'));
    assert.ok(gradFormal.plainText.includes('Game Creator - Basic'));
    assert.ok(gradFormal.plainText.includes('GameMaker'));
    assert.ok(!gradFormal.plainText.includes('BÀI HỌC TIẾP THEO'));
    assert.ok(!gradFormal.plainText.includes('BÀI TẬP VỀ NHÀ'));
    assert.ok(!gradFormal.plainText.includes('GHI NHẬN CHUNG'));
  });

  // 50. AI Quota Optimization: Flash Lite priority (500 RPD), Custom itemLength & 12-student batching
  await runTest('AI Quota Optimization: Flash Lite models prioritized before 20-RPD Flash, compact custom prompts & 12-student batching', async () => {
    const rawProviders = fs.readFileSync(path.join(ROOT, 'js/config/aiProviders.js'), 'utf8');
    const providersUrl = `data:text/javascript;base64,${Buffer.from(rawProviders, 'utf8').toString('base64')}`;
    const { AI_PROVIDERS } = await import(providersUrl);

    const gemPriority = AI_PROVIDERS.gemini.priorityModels;
    const idx35Lite = gemPriority.indexOf('gemini-3.5-flash-lite');
    const idx31Lite = gemPriority.indexOf('gemini-3.1-flash-lite');
    const idx25Lite = gemPriority.indexOf('gemini-2.5-flash-lite');
    const idx38 = gemPriority.indexOf('gemini-3.8-flash');
    const idx36 = gemPriority.indexOf('gemini-3.6-flash');
    assert.ok(idx35Lite >= 0 && idx31Lite >= 0 && idx25Lite >= 0, 'All 3 Flash Lite models must be listed');
    assert.ok(idx35Lite < idx38 && idx31Lite < idx38 && idx25Lite < idx38, 'All Flash Lite models must precede 20-RPD Flash models');
    assert.ok(idx25Lite < idx36, 'All Flash Lite models must precede gemini-3.6-flash');

    const rawStyles = fs.readFileSync(path.join(ROOT, 'js/config/commentStyles.js'), 'utf8');
    const stylesUrl = `data:text/javascript;base64,${Buffer.from(rawStyles, 'utf8').toString('base64')}`;
    const { DEFAULT_COMMENT_STYLE_CONFIG, buildStylePrompt, getStyleSignature, formatStyleSummaryLabel } = await import(stylesUrl);

    assert.strictEqual(DEFAULT_COMMENT_STYLE_CONFIG.mode, 'custom');
    assert.strictEqual(DEFAULT_COMMENT_STYLE_CONFIG.itemLength, 'balanced');

    const bulletsShort = buildStylePrompt({
      mode: 'custom',
      customCriteria: 'Thái độ, Lắp ráp, Lập trình, Nhóm, Cải thiện',
      outputFormat: 'bullets',
      itemLength: 'short'
    }, 'ROB');
    assert.ok(bulletsShort.includes('1 câu ngắn gọn'));
    assert.ok(!bulletsShort.includes('Ví dụ văn phong chuẩn'), 'Bullets custom prompt should omit paragraph few-shot example to save tokens');
    assert.strictEqual((bulletsShort.match(/Thái độ/g) || []).length, 1, 'Bullets prompt must list each criterion only once');

    const sigShort = getStyleSignature({ mode: 'custom', customCriteria: 'A, B', outputFormat: 'bullets', itemLength: 'short' });
    const sigDetailed = getStyleSignature({ mode: 'custom', customCriteria: 'A, B', outputFormat: 'bullets', itemLength: 'detailed' });
    assert.notStrictEqual(sigShort, sigDetailed);
    assert.ok(formatStyleSummaryLabel({ mode: 'custom', customCriteria: 'A, B', outputFormat: 'bullets', itemLength: 'short' }).includes('Ngắn gọn'));

    const rawGemini = fs.readFileSync(path.join(ROOT, 'js/services/geminiClient.js'), 'utf8')
      .replace("from '../config/commentStyles.js'", `from '${stylesUrl}'`)
      .replace("from '../config/aiProviders.js'", `from '${providersUrl}'`);
    const geminiUrl = `data:text/javascript;base64,${Buffer.from(rawGemini, 'utf8').toString('base64')}`;
    const { geminiClient } = await import(geminiUrl);

    const balanced5 = { mode: 'custom', customCriteria: 'A, B, C, D, E', outputFormat: 'bullets', itemLength: 'balanced' };
    const detailed5 = { mode: 'custom', customCriteria: 'A, B, C, D, E', outputFormat: 'bullets', itemLength: 'detailed' };
    assertLegoSessions((...args) => geminiClient.isCheckpointSession(...args));
    assert.strictEqual(geminiClient._getAdaptiveChunkLimit(balanced5), 12);
    assert.strictEqual(geminiClient._getAdaptiveChunkLimit(detailed5), 8);
    assert.strictEqual(geminiClient._splitTasksBalanced(new Array(12).fill({}), balanced5).length, 1, '12 students in balanced custom mode must fit in 1 request');
    assert.strictEqual(geminiClient._splitTasksBalanced(new Array(12).fill({}), detailed5).length, 2, '12 students in detailed 5-criteria mode split into 2 chunks');
  });

  // 51. Supply vs LEC classification, 7-day grace retention even when filled, and session-only UI filtering
  await runTest('Supply vs LEC classification: catches SUP/shortName/slot-dominance, retains all assigned sessions, preserves real LEC', async () => {
    const store = {};
    global.chrome = {
      storage: {
        local: {
          get: async (keys) => {
            if (Array.isArray(keys)) {
              const out = {};
              keys.forEach(k => { if (k in store) out[k] = store[k]; });
              return out;
            }
            if (typeof keys === 'string') return keys in store ? { [keys]: store[keys] } : {};
            return { ...store };
          },
          set: async (obj) => { Object.assign(store, obj); }
        }
      },
      tabs: { query: async () => [] }
    };

    const me = { id: 't-tuanna3', user: 'u-tuanna3', username: 'tuanna3', email: 'tuanna3@mindx.edu.vn', fullName: 'Nguyễn Anh Tuấn' };
    const other = { id: 't-dungvd', user: 'u-dungvd', username: 'dungvd', email: 'dungvd@mindx.edu.vn', fullName: 'Văn Đình Dũng' };
    const buildSlots = (count, overrideByIndex = {}, startIso = '2026-11-08T03:00:00.000Z') => {
      const startBase = Date.parse(startIso);
      const weekMs = 7 * 24 * 60 * 60 * 1000;
      const slots = [];
      for (let i = 0; i < count; i++) {
        const slotStart = new Date(startBase + i * weekMs);
        const slotEnd = new Date(slotStart.getTime() + 2 * 60 * 60 * 1000);
        const baseSlot = {
          _id: `sl-${i + 1}`,
          index: i,
          date: slotStart.toISOString(),
          startTime: slotStart.toISOString(),
          endTime: slotEnd.toISOString(),
          teachers: [{ _id: `st-${i + 1}`, isActive: true, teacher: other, role: { id: 'r-lec', shortName: 'LEC', name: 'Lecturer' } }],
          teacherAttendance: [],
          studentAttendance: [
            { _id: `sa-${i + 1}`, student: { id: 'stu-1', fullName: 'Học viên A' }, status: 'PRESENT', comment: '', sendCommentStatus: null }
          ]
        };
        slots.push({ ...baseSlot, ...(overrideByIndex[i] || {}) });
      }
      return slots;
    };

    // Case 1: PVT-JSA33 where #2 (15/11) has shortName 'SUP' + name 'Supply' AND cls.teachers has null role for tuanna3
    const pvtJsa33Sup = {
      id: 'cls-jsa33',
      name: 'PVT-JSA33',
      status: 'RUNNING',
      course: { name: 'Web Developer Advance' },
      teachers: [{ _id: 'ct-1', isActive: true, teacher: me, role: null }],
      slots: buildSlots(14, {
        1: {
          teachers: [{ _id: 'st-2', isActive: true, teacher: me, role: { id: 'r-sup', shortName: 'SUP', name: 'Supply' } }],
          teacherAttendance: [{ _id: 'ta-2', teacher: me, status: 'PRESENT' }],
          studentAttendance: [
            { _id: 'sa-2', student: { id: 'stu-1', fullName: 'Học viên A' }, status: 'PRESENT', comment: '<p>Đã nhận xét</p>', sendCommentStatus: 'SENT' }
          ]
        }
      })
    };

    // Case 2: Slot-dominance Supply (slot #2 has unknown/null role for me while other teacher has 13 LEC slots)
    const dominanceSupply = {
      id: 'cls-dom-sup',
      name: 'TT-CSA04-HB',
      status: 'RUNNING',
      course: { name: 'Computer Scientist Advance' },
      teachers: [{ _id: 'ct-2', isActive: true, teacher: me, role: null }],
      slots: buildSlots(14, {
        1: {
          teachers: [{ _id: 'st-2', isActive: true, teacher: me, role: { id: 'r-cov', shortName: 'SP', name: '' } }]
        }
      }, '2026-12-06T03:00:00.000Z') // #2 is 2026-12-13 03:00Z -> 05:00Z
    };

    // Case 3: Slot-dominance without explicit SUP string (role: null on slot #2 only vs 13 LEC slots of other teacher)
    const nullRoleSupply = {
      id: 'cls-null-sup',
      name: 'PVT-CSA-SUP2',
      status: 'RUNNING',
      course: { name: 'Computer Scientist Advance' },
      teachers: [],
      slots: buildSlots(14, {
        1: {
          teachers: [{ _id: 'st-2', isActive: true, teacher: me, role: null }]
        }
      }, '2026-12-06T03:00:00.000Z')
    };

    // Case 4: Real LEC active supply-like edge cases (PXL-ROB-SEMIA15, TK-C4K-PTI30 with new class/null role)
    const realLecBrandNew = {
      id: 'cls-pti30',
      name: 'TK-C4K-PTI30',
      status: 'RUNNING',
      course: { name: 'App Producer Intensive' },
      teachers: [{ _id: 'ct-pti', isActive: true, teacher: me, role: null }],
      slots: [
        {
          _id: 'sl-pti-1',
          index: 0,
          date: '2026-12-13T01:00:00.000Z',
          startTime: '2026-12-13T01:00:00.000Z',
          endTime: '2026-12-13T03:00:00.000Z',
          teachers: [{ _id: 'st-pti-1', isActive: true, teacher: me, role: { shortName: 'GV', name: 'Giảng viên' } }],
          teacherAttendance: [],
          studentAttendance: []
        }
      ]
    };

    // Case 5: Supply on Session #3 (ended 2026-12-13 05:00Z), ALREADY FILLED, check 7-day retention & expiry at day 7+1h
    const supplySession3Filled = {
      id: 'cls-rob-preb40',
      name: 'TK-ROB-PREB40',
      status: 'RUNNING',
      course: { name: 'Pre-Robotics Basic' },
      teachers: [],
      slots: buildSlots(14, {
        2: {
          teachers: [{ _id: 'st-3', isActive: true, teacher: me, role: { shortName: 'SUP', name: 'Supply' } }],
          studentAttendance: [
            { _id: 'sa-3', student: { id: 'stu-1', fullName: 'Học viên A' }, status: 'PRESENT', comment: '<p>Tốt</p>', sendCommentStatus: 'SENT' }
          ]
        }
      }, '2026-11-29T03:00:00.000Z') // #1: 29/11, #2: 06/12, #3: 13/12 03:00..05:00Z
    };

    const nowWithinWeek = Date.parse('2026-12-17T13:00:00.000Z'); // 4 days after 13/12
    const nowAfterWeek = Date.parse('2026-12-20T06:00:00.000Z');  // 7 days + 1h after 13/12 05:00Z

    global.LMS_GRAPHQL_QUERIES = require(path.join(ROOT, 'extension/lmsQueries.js'));
    global.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.operationName === 'FindInfoInRoleById') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { users: { findInfoInRoleById: { info: { id: me.id, email: me.email, username: me.username, fullName: me.fullName } } } }
          })
        };
      }
      if (body.operationName === 'GetClasses') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              classes: {
                data: [pvtJsa33Sup, dominanceSupply, nullRoleSupply, realLecBrandNew, supplySession3Filled]
              }
            }
          })
        };
      }
      throw new Error(`Unexpected op: ${body.operationName}`);
    };

    delete require.cache[require.resolve(path.join(ROOT, 'extension/lmsApiClient.js'))];
    const client = require(path.join(ROOT, 'extension/lmsApiClient.js'));
    client.resetContexts();

    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ id: me.user, email: me.email, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    await client.saveJwtToken(`${header}.${payload}.sig`);

    // Direct role analysis checks
    const roleJsa33 = client.analyzeClassTeacherRole(pvtJsa33Sup, me, nowWithinWeek);
    assert.strictEqual(roleJsa33.isSupply, true, 'PVT-JSA33 with SUP shortName must be classified as Supply');
    assert.strictEqual(roleJsa33.isLec, false);
    assert.deepStrictEqual(roleJsa33.supplySessions, [2]);
    assert.strictEqual(roleJsa33.isSupply, true);

    const roleNullSup = client.analyzeClassTeacherRole(nullRoleSupply, me, nowWithinWeek);
    assert.strictEqual(roleNullSup.isSupply, true, 'Single slot with null role vs 13 LEC slots must be Supply');
    assert.deepStrictEqual(roleNullSup.supplySessions, [2]);

    const rolePti30 = client.analyzeClassTeacherRole(realLecBrandNew, me, nowWithinWeek);
    assert.strictEqual(rolePti30.isSupply, false, 'Real LEC class must never be flagged as Supply');
    assert.strictEqual(rolePti30.isLec, true);

    const roleFilledWithinWeek = client.analyzeClassTeacherRole(supplySession3Filled, me, nowWithinWeek);
    assert.strictEqual(roleFilledWithinWeek.isSupply, true);
    assert.deepStrictEqual(roleFilledWithinWeek.supplySessions, [3]);
    assert.strictEqual(roleFilledWithinWeek.isSupply, true);

    const roleFilledAfterWeek = client.analyzeClassTeacherRole(supplySession3Filled, me, nowAfterWeek);
    assert.strictEqual(roleFilledAfterWeek.isSupply, true);

    // scanClasses filtering at nowWithinWeek vs nowAfterWeek
    const scanMidWeek = await client.scanClasses({ status: 'running', now: nowWithinWeek });
    assert.strictEqual(scanMidWeek.success, true);
    const midIds = scanMidWeek.classes.map(c => c.id);
    assert.ok(midIds.includes('cls-jsa33'), 'Giữ lớp Supply khi lớp chưa kết thúc đủ 7 ngày');
    assert.ok(midIds.includes('cls-pti30'), 'Real LEC class TK-C4K-PTI30 must remain');
    assert.ok(midIds.includes('cls-dom-sup'), 'Recent Supply class within 7d must remain');
    assert.ok(midIds.includes('cls-rob-preb40'), 'Filled Supply session #3 within 7d must remain');

    const scanExpired = await client.scanClasses({ status: 'running', now: nowAfterWeek });
    const expiredIds = scanExpired.classes.map(c => c.id);
    assert.ok(expiredIds.includes('cls-rob-preb40'), 'Giữ lớp Supply khi lớp chưa kết thúc đủ 7 ngày');
    assert.ok(expiredIds.includes('cls-dom-sup'), 'Giữ lớp Supply khi lớp chưa kết thúc đủ 7 ngày');
    assert.ok(expiredIds.includes('cls-pti30'), 'Real LEC class remains after 7 days');

    // UI tests for classes.js: isSupplyClassCompleted ignores legacy localStorage early-hide key, expires via supplyExpiryMs,
    // and renderSessionsList shows ONLY assigned Supply session preserving original index!
    const prevDocument = global.document;
    const prevLocalStorage = global.localStorage;
    const prevWindow = global.window;
    global.window = {};
    const lsStore = {
      mindx_completed_supply_sessions: JSON.stringify(['TK-ROB-PREB40_B3'])
    };
    global.localStorage = {
      getItem: (k) => (k in lsStore ? lsStore[k] : null),
      setItem: (k, v) => { lsStore[k] = String(v); },
      removeItem: (k) => { delete lsStore[k]; }
    };

    const selectHandlers = [];
    const sessionClickHandlers = [];
    let selectedSessionPayload = null;
    const sessionsContainer = {
      innerHTML: '',
      querySelectorAll: (sel) => {
        if (sel === '.btn-view-session:not([disabled])') {
          const matches = Array.from(sessionsContainer.innerHTML.matchAll(/class="btn[^"]*btn-view-session"[^>]*data-session-idx="(\d+)"[^>]*>/g)).filter(m => !/\sdisabled(?:\s|>)/.test(m[0]));
          return matches.map((m) => ({
            disabled: false,
            textContent: 'Xem',
            getAttribute: (attr) => (attr === 'data-session-idx' ? m[1] : null),
            addEventListener: (_ev, fn) => sessionClickHandlers.push(fn)
          }));
        }
        return [];
      }
    };
    const classesContainer = {
      innerHTML: '',
      querySelectorAll: (sel) => {
        if (sel === '.btn-select-class') {
          const matches = Array.from(classesContainer.innerHTML.matchAll(/class="btn[^"]*btn-select-class"[^>]*data-class-idx="(\d+)"/g));
          return matches.map((m) => ({
            getAttribute: (attr) => (attr === 'data-class-idx' ? m[1] : null),
            addEventListener: (_ev, fn) => selectHandlers.push({ idx: Number(m[1]), fn })
          }));
        }
        return [];
      }
    };
    const countBadge = { textContent: '' };
    const badgeSelected = { textContent: '', style: {} };
    global.document = {
      getElementById: (id) => {
        if (id === 'classes-list-cards') return classesContainer;
        if (id === 'classes-count-badge') return countBadge;
        if (id === 'sessions-list-cards') return sessionsContainer;
        if (id === 'selected-class-code-badge') return badgeSelected;
        return null;
      },
      querySelectorAll: () => []
    };

    const rawClassesJs = fs.readFileSync(path.join(ROOT, 'js/tabs/classes.js'), 'utf8').replace('../services/classVisibility.js', visibilityUrl);
    const stubMain = `data:text/javascript;base64,${Buffer.from('export function switchTab() {}', 'utf8').toString('base64')}`;
    const stubStudents = `data:text/javascript;base64,${Buffer.from(
      `export function setSelectedClassAndSession(c, s) { globalThis.__testSelectedSession = { classCode: c.classCode, sessionNumber: s.sessionNumber }; }
       export function resetStudentsWorkspace() {}`,
      'utf8'
    ).toString('base64')}`;
    const stubToast = `data:text/javascript;base64,${Buffer.from('export const toast = { success(){}, warning(){}, error(){} };', 'utf8').toString('base64')}`;
    const stubGuard = `data:text/javascript;base64,${Buffer.from('export async function handleSessionExpiredIfAny() { return false; }', 'utf8').toString('base64')}`;
    const stubIcons = `data:text/javascript;base64,${Buffer.from('export const ICONS = { lock: () => "", folderOpen: () => "", clipboardList: () => "" };', 'utf8').toString('base64')}`;
    const stubSheets = `data:text/javascript;base64,${Buffer.from('export async function cleanupExpiredClassSheets() {}', 'utf8').toString('base64')}`;
    const supplySessionsMock = Array.from({ length: 14 }, (_, idx) => ({
      sessionNumber: idx + 1,
      title: `Buổi ${idx + 1} (13/12)`,
      subtext: `Buổi ${idx + 1}`,
      isAvailable: idx + 1 <= 4
    }));
    const classesForUi = scanMidWeek.classes.map(c => ({
      ...c, supplyDeadlines: Object.fromEntries(Object.entries(c.supplyDeadlines || {})
        .map(([n, ts]) => [n, Date.now() + ts - nowWithinWeek]))
    }));
    const stubBridge = `data:text/javascript;base64,${Buffer.from(
      `export async function apiRequest(url) {
         if (url.includes('/classes/select')) return { success: true };
         if (url.includes('/sessions')) return { success: true, sessions: ${JSON.stringify(supplySessionsMock)} };
         if (url.includes('/classes?')) return { success: true, classes: ${JSON.stringify(classesForUi)}, updatedAt: ${nowWithinWeek} };
         if (url.includes('/sessions/select')) return { success: true };
         return { success: true };
       }
       export async function getCachedClasses() { return null; }
       export async function setCachedClasses() {}
       export async function getCachedSessions() { return null; }
       export async function getCachedSessionsBatch() { return new Map(); }
       export const CACHE_TTL_MS = 30 * 60 * 1000;`,
      'utf8'
    ).toString('base64')}`;

    const patchedClassesJs = rawClassesJs
      .replace("from '../main.js'", `from '${stubMain}'`)
      .replace("from './students.js'", `from '${stubStudents}'`)
      .replace("from '../services/toast.js'", `from '${stubToast}'`)
      .replace("from '../services/sessionGuard.js'", `from '${stubGuard}'`)
      .replace("from '../services/icons.js'", `from '${stubIcons}'`)
      .replace("from '../services/apiBridge.js'", `from '${stubBridge}'`)
      .replace("from '../services/googleSheetsClient.js'", `from '${stubSheets}'`);
    const classesMod = await import(`data:text/javascript;base64,${Buffer.from(patchedClassesJs, 'utf8').toString('base64')}`);

    try {
      const { visibleClasses } = await import(visibilityUrl);
      const supplyClassWithin7d = visibleClasses(scanMidWeek.classes, 'test', nowWithinWeek).find(c => c.id === 'cls-rob-preb40');
      assert.deepStrictEqual(supplyClassWithin7d.supplySessions, [3]);
      assert.ok(visibleClasses([supplyClassWithin7d], 'test', nowWithinWeek + 7 * 86400000 + 1).length);

      await classesMod.initClassesTab();
      await new Promise(r => setTimeout(r, 20));
      assert.ok(classesContainer.innerHTML.includes('TK-ROB-PREB40'), 'Filled Supply class within 7d must render in list');
      assert.ok(!classesContainer.innerHTML.includes('Dạy thay (Supply'), 'Class list hides Supply badge');

      const supplyIdx = classesForUi.findIndex(c => c.id === 'cls-rob-preb40');
      const selectBtnHandler = selectHandlers.find(h => h.idx === supplyIdx);
      assert.ok(selectBtnHandler, 'Select button handler for Supply class must exist');
      selectBtnHandler.fn();
      await new Promise(r => setTimeout(r, 30));

      assert.ok(sessionsContainer.innerHTML.includes('Buổi 3 (13/12)'), 'Right pane must render assigned Supply Buổi 3');
      assert.ok(sessionsContainer.innerHTML.includes('★ Bạn dạy thay (Supply)'), 'Right pane must highlight Supply session');
      assert.ok(sessionsContainer.innerHTML.includes('data-session-idx="2"'), 'Original index 2 (Buổi 3) must be preserved');
      assert.ok(sessionsContainer.innerHTML.includes('Buổi 1 (13/12)'), 'Hiện đầy đủ buổi tham khảo');
      assert.ok(sessionsContainer.innerHTML.includes('Buổi 2 (13/12)'), 'Hiện đầy đủ buổi tham khảo');
      assert.ok(sessionsContainer.innerHTML.includes('Buổi 4 (13/12)'), 'Hiện đầy đủ buổi tham khảo');

      assert.strictEqual(sessionClickHandlers.length, 4, 'All four opened sessions must have View buttons');
      await sessionClickHandlers[0]();
      assert.deepStrictEqual(globalThis.__testSelectedSession, { classCode: 'TK-ROB-PREB40', sessionNumber: 1 });
      sessionClickHandlers[2]();
      await new Promise(r => setTimeout(r, 20));
      selectedSessionPayload = globalThis.__testSelectedSession;
      assert.deepStrictEqual(selectedSessionPayload, { classCode: 'TK-ROB-PREB40', sessionNumber: 3 });
    } finally {
      delete globalThis.__testSelectedSession;
      global.window = prevWindow;
      global.document = prevDocument;
      global.localStorage = prevLocalStorage;
    }

    // Also verify googleSheetsClient Final Project rejects isSupply
    const rawSheets = fs.readFileSync(path.join(ROOT, 'js/services/googleSheetsClient.js'), 'utf8');
    const stubCur = `data:text/javascript;base64,${Buffer.from('export const curriculumService = { extractCourseCode: () => "JSA" };', 'utf8').toString('base64')}`;
    const patchedSheets = rawSheets.replace("from './curriculum.js'", `from '${stubCur}'`);
    const sheetsMod = await import(`data:text/javascript;base64,${Buffer.from(patchedSheets, 'utf8').toString('base64')}`);
    const fpCheck = sheetsMod.checkFinalProjectEligibility({ classCode: 'PVT-JSA33', isSupply: true }, { sessionNumber: 12 });
    assert.strictEqual(fpCheck.eligible, false, 'Final Project must reject isSupply classes');
  });

  // 52. LEC vs Supply deep edge cases: GetClassById fallback preservation, empty supplySessions, mixed expired+active Supply, otherSupply on LEC, token profile preservation, pagination
  await runTest('LEC vs Supply deep fixes: GetClassById fallback, unassigned Supply, multiple Supply sessions, otherSupply on LEC, profile hydration & pagination', async () => {
    const store = {};
    global.chrome = {
      storage: {
        local: {
          get: async (keys) => {
            if (Array.isArray(keys)) {
              const out = {};
              keys.forEach(k => { if (k in store) out[k] = store[k]; });
              return out;
            }
            if (typeof keys === 'string') return keys in store ? { [keys]: store[keys] } : {};
            return { ...store };
          },
          set: async (obj) => { Object.assign(store, obj); }
        }
      },
      tabs: { query: async () => [] }
    };

    const me = { id: 't-tuanna3', user: 'u-tuanna3', username: 'tuanna3', email: 'tuanna3@mindx.edu.vn', fullName: 'Nguyễn Anh Tuấn' };
    const other = { id: 't-dungvd', user: 'u-dungvd', username: 'dungvd', email: 'dungvd@mindx.edu.vn', fullName: 'Văn Đình Dũng' };
    const supOther = { id: 't-minhnh', user: 'u-minhnh', username: 'minhnh', email: 'minhnh@mindx.edu.vn', fullName: 'Nguyễn Hoàng Minh' };

    const nowMs = Date.parse('2026-12-18T02:00:00.000Z');
    const buildSlot = (idx, startIso, teachers, studentAttendance = []) => {
      const startMs = Date.parse(startIso);
      const endMs = startMs + 2 * 60 * 60 * 1000;
      return {
        _id: `slot-${idx + 1}`,
        index: idx,
        date: new Date(startMs).toISOString(),
        startTime: new Date(startMs).toISOString(),
        endTime: new Date(endMs).toISOString(),
        teachers,
        teacherAttendance: [],
        studentAttendance
      };
    };

    // 1. Class where me is LEC, and slot #5 (16/12, within 2 days) was taught by another Supply teacher without comment yet
    const lecWithOtherSupply = {
      id: 'cls-lec-other-sup',
      name: 'PVT-ROB-ARMA26',
      status: 'RUNNING',
      course: { name: 'Robotics ARM A' },
      students: [{ student: { id: 's-1' }, activeInClass: true }],
      teachers: [{ _id: 'ct-lec', isActive: true, teacher: me, role: { shortName: 'LEC', name: 'Lecturer' } }],
      slots: [
        buildSlot(0, '2026-12-09T03:00:00.000Z', [{ isActive: true, teacher: me, role: { shortName: 'LEC', name: 'Lecturer' } }], [
          { _id: 'a-1', student: { id: 's-1', fullName: 'HV 1' }, status: 'PRESENT', comment: '<p>Tốt</p>', sendCommentStatus: 'SENT' }
        ]),
        buildSlot(4, '2026-12-16T03:00:00.000Z', [{ isActive: true, teacher: supOther, role: { shortName: 'SUP', name: 'Supply' } }], [
          { _id: 'a-5', student: { id: 's-1', fullName: 'HV 1' }, status: 'PRESENT', comment: '', sendCommentStatus: null }
        ])
      ]
    };

    // 2. Class where me is Supply at class-level ONLY (unassigned slots yet)
    const supplyUnassigned = {
      id: 'cls-sup-unassigned',
      name: 'QT-C4K-JSB10',
      status: 'RUNNING',
      course: { name: 'Web Basic' },
      teachers: [{ _id: 'ct-sup', isActive: true, teacher: me, role: { shortName: 'SUP', name: 'Supply' } }],
      slots: [
        buildSlot(0, '2026-12-16T03:00:00.000Z', [{ isActive: true, teacher: other, role: { shortName: 'LEC', name: 'Lecturer' } }], [
          { _id: 'a-u1', student: { id: 's-2', fullName: 'HV 2' }, status: 'PRESENT', comment: '', sendCommentStatus: null }
        ])
      ]
    };

    // 3. Class where me had 1 expired Supply slot (#2 on 01/12) and 1 active Supply slot (#4 on 17/12)
    const supplyMixedSlots = {
      id: 'cls-sup-mixed',
      name: 'TK-C4K-JSA05',
      status: 'RUNNING',
      course: { name: 'Web Advance' },
      teachers: [],
      slots: [
        buildSlot(0, '2026-11-24T03:00:00.000Z', [{ isActive: true, teacher: other, role: { shortName: 'LEC', name: 'Lecturer' } }], []),
        buildSlot(1, '2026-12-01T03:00:00.000Z', [{ isActive: true, teacher: me, role: { shortName: 'SUP', name: 'Supply' } }], [
          { _id: 'a-m2', student: { id: 's-3', fullName: 'HV 3' }, status: 'PRESENT', comment: '<p>Done</p>', sendCommentStatus: 'SENT' }
        ]),
        buildSlot(2, '2026-12-08T03:00:00.000Z', [{ isActive: true, teacher: other, role: { shortName: 'LEC', name: 'Lecturer' } }], []),
        buildSlot(3, '2026-12-17T08:00:00.000Z', [{ isActive: true, teacher: me, role: { shortName: 'SUP', name: 'Supply' } }], [
          { _id: 'a-m4', student: { id: 's-3', fullName: 'HV 3' }, status: 'PRESENT', comment: '', sendCommentStatus: null }
        ])
      ]
    };

    // Build 100 filler classes for page 0 + 1 Supply class on page 1 to verify pagination
    const page0Classes = Array.from({ length: 100 }, (_, i) => (
      i === 0 ? lecWithOtherSupply : (i === 1 ? supplyUnassigned : {
        id: `cls-filler-${i}`,
        name: `PVT-ROB-F${i}`,
        status: 'FINISHED',
        endDate: '2025-01-01T00:00:00.000Z',
        teachers: [{ isActive: true, teacher: me, role: { shortName: 'LEC', name: 'Lecturer' } }],
        slots: []
      })
    ));

    let getClassesPages = [];
    global.LMS_GRAPHQL_QUERIES = require(path.join(ROOT, 'extension/lmsQueries.js'));
    global.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.operationName === 'FindInfoInRoleById') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { users: { findInfoInRoleById: { info: { id: me.id, email: me.email, username: me.username, fullName: me.fullName } } } }
          })
        };
      }
      if (body.operationName === 'GetClasses') {
        if (body.variables.statusIn?.includes('FINISHED')) {
          assert.ok(body.variables.endDateFrom);
          return { ok: true, json: async () => ({ data: { classes: { data: [] } } }) };
        }
        getClassesPages.push(body.variables.pageIndex);
        if (body.variables.pageIndex === 0) {
          return { ok: true, status: 200, json: async () => ({ data: { classes: { data: page0Classes, pagination: { total: 101 } } } }) };
        }
        return { ok: true, status: 200, json: async () => ({ data: { classes: { data: [supplyMixedSlots], pagination: { total: 101 } } } }) };
      }
      if (body.operationName === 'GetClassById') {
        // Simulate schema fallback or stripped teachers on GetClassById
        if (body.query.includes('teacherAttendance')) {
          return { ok: true, status: 200, json: async () => ({ errors: [{ message: 'Cannot query field "teacherAttendance" on type "Slot"' }] }) };
        }
        if (body.variables.id === 'cls-lec-other-sup') {
          return { ok: true, status: 200, json: async () => ({ data: { classesById: lecWithOtherSupply } }) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              classesById: {
                id: 'cls-sup-unassigned',
                name: 'QT-C4K-JSB10',
                slots: supplyUnassigned.slots,
                students: []
              }
            }
          })
        };
      }
      throw new Error(`Unexpected op: ${body.operationName}`);
    };

    delete require.cache[require.resolve(path.join(ROOT, 'extension/lmsApiClient.js'))];
    const client = require(path.join(ROOT, 'extension/lmsApiClient.js'));
    client.resetContexts();

    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ user_id: me.user, email: me.email, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    await client.saveJwtToken(`${header}.${payload}.sig`);
    // Simulate webRequest capturing teacherId before FindInfoInRoleById ran
    await client.saveTeacherId(me.id);
    // Token refresh must NOT wipe out username/fullName once hydrated
    const scanRes = await client.scanClasses({ status: 'running', now: nowMs });
    await client.saveJwtToken(`${header}.${payload}.sig`);
    const storedAfterRefresh = await client.getStoredAuth();
    assert.strictEqual(storedAfterRefresh.username, me.username, 'saveJwtToken must preserve username for same user');
    assert.strictEqual(storedAfterRefresh.fullName, me.fullName, 'saveJwtToken must preserve fullName for same user');

    assert.deepStrictEqual(getClassesPages, [0, 1], 'scanClasses must paginate past 100 items');
    const clsLec = scanRes.classes.find(c => c.id === 'cls-lec-other-sup');
    const clsUnassigned = scanRes.classes.find(c => c.id === 'cls-sup-unassigned');
    const clsMixed = scanRes.classes.find(c => c.id === 'cls-sup-mixed');

    assert.ok(clsLec && clsLec.isLec && !clsLec.isSupply);
    assert.deepStrictEqual(clsLec.otherSupplySessions, [5]);
    assert.strictEqual(clsLec.commentStatus.state, 'done', 'LEC must NOT be flagged unfilled for slot #5 taught by another Supply teacher');

    assert.ok(clsUnassigned?.isSupply, 'Giữ lớp Supply chưa có buổi');
    assert.ok(clsMixed && clsMixed.isSupply);
    assert.deepStrictEqual(clsMixed.supplySessions, [4, 2].sort((a, b) => a - b));
    assert.deepStrictEqual(clsMixed.supplySessions, [2, 4], 'Giữ toàn bộ buổi dạy thay');
    assert.strictEqual(clsMixed.commentStatus.sessionNumber, 4, 'Active Supply slot #4 must drive commentStatus');

    // GetClassById fallback to BASE + knownRoleMeta preservation
    const sessUnassigned = await client.selectClassAndScanSessions('cls-sup-unassigned', {
      isSupply: true,
      supplySessions: [],
      isSupplyCompleted: false,
      supplyExpiryMs: null
    });
    assert.strictEqual(sessUnassigned.classMeta.isSupply, true, 'knownRoleMeta must preserve Supply when GetClassById lacks teachers');

    const sessLec = await client.selectClassAndScanSessions('cls-lec-other-sup');
    const s5 = sessLec.sessions.find(s => s.sessionNumber === 5);
    assert.strictEqual(s5.taughtByOtherSupply, true);
    assert.strictEqual(s5.otherSupplyTeacherName, 'Nguyễn Hoàng Minh');
    assert.strictEqual(s5.slotRole, 'OTHER_SUPPLY');
  });

  // 53. Classes Unified List UI: Tất cả / Ưu tiên fill, distinct LEC (blue) vs Supply (yellow) color pills, right-pane Supply toggle
  await runTest('Classes UI renders unified list with Tất cả / Ưu tiên fill, distinct LEC/Supply color badges & all Supply sessions', async () => {
    const prevDocument = global.document;
    const prevLocalStorage = global.localStorage;
    const prevWindow = global.window;

    const lsStore = {};
    global.window = {};
    global.localStorage = {
      getItem: (k) => (k in lsStore ? lsStore[k] : null),
      setItem: (k, v) => { lsStore[k] = String(v); },
      removeItem: (k) => { delete lsStore[k]; }
    };

    const listeners = {};
    const makeEl = (id) => ({
      id,
      innerHTML: '',
      textContent: '',
      disabled: false,
      style: {},
      tabIndex: 0,
      attrs: {},
      getAttribute(k) { return this.attrs[k] ?? null; },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      addEventListener(ev, fn) { (listeners[id] = listeners[id] || {})[ev] = fn; },
      focus() {}
    });

    const toggleSupplyBtn = makeEl('btn-toggle-supply-all-sessions');
    const classesContainer = makeEl('classes-list-cards');
    const selectHandlers = {};
    classesContainer.querySelectorAll = (sel) => {
      if (sel === '.btn-select-class') {
        const matches = Array.from(classesContainer.innerHTML.matchAll(/class="btn[^"]*btn-select-class"[^>]*data-class-idx="(\d+)"/g));
        return matches.map(m => ({
          getAttribute: (attr) => (attr === 'data-class-idx' ? m[1] : null),
          addEventListener: (_ev, fn) => { selectHandlers[m[1]] = fn; }
        }));
      }
      return [];
    };

    const sessionsContainer = makeEl('sessions-list-cards');
    sessionsContainer.querySelectorAll = () => [];
    const countBadge = makeEl('classes-count-badge');
    const allBtn = makeEl('btn-classes-view-all');
    allBtn.attrs['data-view-mode'] = 'all';
    const priorityBtn = makeEl('btn-classes-view-priority');
    priorityBtn.attrs['data-view-mode'] = 'priority';
    const viewToolbar = makeEl('classes-view-toolbar');
    viewToolbar.querySelectorAll = () => [allBtn, priorityBtn];
    const selectedBadge = makeEl('selected-class-code-badge');

    const elMap = {
      'btn-toggle-supply-all-sessions': toggleSupplyBtn,
      'classes-view-toolbar': viewToolbar,
      'btn-classes-view-all': allBtn,
      'btn-classes-view-priority': priorityBtn,
      'classes-list-cards': classesContainer,
      'sessions-list-cards': sessionsContainer,
      'classes-count-badge': countBadge,
      'selected-class-code-badge': selectedBadge
    };

    global.document = {
      getElementById: (id) => elMap[id] || null,
      querySelectorAll: () => []
    };

    const nowMs = Date.parse('2026-12-18T02:00:00.000Z');
    const mockClasses = [
      {
        id: 'c-lec-1', roleResolved: true,
        classId: 'c-lec-1',
        classCode: 'PVT-ROB-ARMA26',
        title: 'PVT-ROB-ARMA26 — Robotics ARM A',
        isSupply: false,
        isLec: true,
        otherSupplySessions: [2],
        otherSupplyBySession: { 2: 'Cô Hoa' },
        commentStatus: { state: 'done', sessionNumber: 3, needsComment: false }
      },
      {
        id: 'c-sup-1', roleResolved: true,
        classId: 'c-sup-1',
        classCode: 'TK-C4K-JSA05',
        title: 'TK-C4K-JSA05 — Web Advance',
        isSupply: true,
        isLec: false,
        supplySessions: [2],
        activeSupplySessions: [2],
        isSupplyCompleted: false,
        supplyExpiryMs: nowMs + 5 * 24 * 60 * 60 * 1000,
        commentStatus: { state: 'pending', sessionNumber: 2, deadlineMs: nowMs + 12 * 3600 * 1000, missingCount: 3, needsComment: true }
      },
      {
        id: 'c-unknown', classId: 'c-unknown', teacherScoped: true, roleResolved: false,
        classCode: 'TK-C4K-PTI30', title: 'TK-C4K-PTI30 — App Producer Intensive', statusText: 'Running'
      }
    ];
    const mockSessionsByClass = {
      'c-lec-1': [
        { sessionNumber: 1, title: 'Buổi 1', isAvailable: true, isCompleted: true },
        { sessionNumber: 2, title: 'Buổi 2', isAvailable: true, isCompleted: false, taughtByOtherSupply: true, otherSupplyTeacherName: 'Cô Hoa' }
      ],
      'c-sup-1': [
        { sessionNumber: 1, title: 'Buổi 1 (LEC)', isAvailable: true, isCompleted: true },
        { sessionNumber: 2, title: 'Buổi 2 (Supply)', isAvailable: true, isCompleted: false, isMySupplySlot: true }
      ],
      'c-unknown': [
        { sessionNumber: 1, title: 'Buổi 1', isAvailable: true },
        { sessionNumber: 2, title: 'Buổi 2', isAvailable: false }
      ]
    };

    const rawClassesJs = fs.readFileSync(path.join(ROOT, 'js/tabs/classes.js'), 'utf8').replace('../services/classVisibility.js', visibilityUrl);
    const stubMain = `data:text/javascript;base64,${Buffer.from('export function switchTab() {}', 'utf8').toString('base64')}`;
    const stubStudents = `data:text/javascript;base64,${Buffer.from('export function setSelectedClassAndSession() {} export function resetStudentsWorkspace() {}', 'utf8').toString('base64')}`;
    const stubToast = `data:text/javascript;base64,${Buffer.from('export const toast = { success(){}, warning(){}, error(){} };', 'utf8').toString('base64')}`;
    const stubGuard = `data:text/javascript;base64,${Buffer.from('export async function handleSessionExpiredIfAny() { return false; }', 'utf8').toString('base64')}`;
    const stubIcons = `data:text/javascript;base64,${Buffer.from('export const ICONS = { lock: () => "", folderOpen: () => "", clipboardList: () => "" };', 'utf8').toString('base64')}`;
    const stubSheets = `data:text/javascript;base64,${Buffer.from('export async function cleanupExpiredClassSheets() {}', 'utf8').toString('base64')}`;
    const stubBridge = `data:text/javascript;base64,${Buffer.from(
      `let lastCid = '';
       export async function apiRequest(url, opts = {}) {
         if (url.includes('/classes/select')) { lastCid = JSON.parse(opts.body).classId; return { success: true }; }
         if (url.includes('/sessions')) { return { success: true, sessions: (${JSON.stringify(mockSessionsByClass)})[lastCid] || [] }; }
         if (url.includes('/classes?')) { return { success: true, classes: ${JSON.stringify(mockClasses)}, updatedAt: ${nowMs} }; }
         return { success: true };
       }
       export async function getCachedClasses() { return null; }
       export async function setCachedClasses() {}
       export async function getCachedSessions() { return null; }
       export async function getCachedSessionsBatch() { return new Map(); }
       export const CACHE_TTL_MS = 30 * 60 * 1000;`,
      'utf8'
    ).toString('base64')}`;

    const patched = rawClassesJs
      .replace("from '../main.js'", `from '${stubMain}'`)
      .replace("from './students.js'", `from '${stubStudents}'`)
      .replace("from '../services/toast.js'", `from '${stubToast}'`)
      .replace("from '../services/sessionGuard.js'", `from '${stubGuard}'`)
      .replace("from '../services/icons.js'", `from '${stubIcons}'`)
      .replace("from '../services/apiBridge.js'", `from '${stubBridge}'`)
      .replace("from '../services/googleSheetsClient.js'", `from '${stubSheets}'`);
    const classesMod = await import(`data:text/javascript;base64,${Buffer.from(patched, 'utf8').toString('base64')}`);

    try {
      await classesMod.initClassesTab();
      await new Promise(r => setTimeout(r, 25));

      // Single unified list: both classes rendered with distinct role colors below class title
      assert.strictEqual(countBadge.textContent, '3');
      assert.ok(classesContainer.innerHTML.includes('PVT-ROB-ARMA26'), 'Unified list must show LEC class');
      assert.ok(classesContainer.innerHTML.includes('TK-C4K-JSA05'), 'Unified list must show Supply class');
      assert.ok(!classesContainer.innerHTML.includes('>LEC</span>'), 'Class list hides LEC badge');
      assert.ok(!classesContainer.innerHTML.includes('Dạy thay (Supply'), 'Class list hides Supply badge');
      assert.ok(priorityBtn.innerHTML.includes('1'), 'Ưu tiên fill pill must count unfilled class');

      // Select LEC class -> check Buổi 2 shows GV khác dạy thay & Supply toggle hidden
      selectHandlers['0']();
      await new Promise(r => setTimeout(r, 25));
      assert.ok(sessionsContainer.innerHTML.includes('GV khác dạy thay (Cô Hoa)'), 'LEC session taught by another Supply must show label');

      // Switch view mode to Ưu tiên fill & verify unfilled Supply ranks first
      listeners['btn-classes-view-priority'].click();
      assert.ok(classesContainer.innerHTML.indexOf('TK-C4K-JSA05') < classesContainer.innerHTML.indexOf('PVT-ROB-ARMA26'), 'Unfilled class must sort first in Priority mode');

      // Select Supply class -> shows only Supply Buổi 2, toggle reveals reference Buổi 1
      selectHandlers['1']();
      await new Promise(r => setTimeout(r, 25));
      assert.ok(sessionsContainer.innerHTML.includes('Buổi 2 (Supply)'));
      assert.ok(sessionsContainer.innerHTML.includes('Buổi 1 (LEC)'), 'Hiện tất cả mặc định');

      assert.equal(listeners['btn-toggle-supply-all-sessions']?.click, undefined);
      assert.ok(sessionsContainer.innerHTML.includes('Buổi 1 (LEC)'));
      assert.ok(!sessionsContainer.innerHTML.includes('Buổi của LEC (tham khảo)'));
      assert.ok(!sessionsContainer.innerHTML.includes('disabled'));
      // Running classes with unresolved roles allow opening occurred sessions as well.
      listeners['btn-classes-view-all'].click();
      selectHandlers['2']();
      await new Promise(r => setTimeout(r, 25));
      assert.match(sessionsContainer.innerHTML, /data-session-idx="0"\s*>\s*Xem/);
      assert.match(sessionsContainer.innerHTML, /data-session-idx="1"\s+disabled[^>]*>\s*Khóa/);
    } finally {
      global.window = prevWindow;
      global.document = prevDocument;
      global.localStorage = prevLocalStorage;
    }
  });

  // 54. TeacherPoint validation + apiBridge teacherKey isolation + Zalo skips Supply workspace
  await runTest('TeacherPoint rejects isSupply, apiBridge scopes cache by teacherKey, Zalo ignores Supply workspace', async () => {
    const rawTpClient = fs.readFileSync(path.join(ROOT, 'js/services/teacherPointClient.js'), 'utf8');
    const tpUrl = `data:text/javascript;base64,${Buffer.from(rawTpClient, 'utf8').toString('base64')}`;
    const { teacherPointClient } = await import(tpUrl);

    const tpCheckSup = teacherPointClient.validateEligibility('PVT-ROB-ARMA26', 4, { isSupply: true });
    assert.strictEqual(tpCheckSup.eligible, false);
    assert.strictEqual(tpCheckSup.isSupply, true);
    const tpCheckLec = teacherPointClient.validateEligibility('PVT-ROB-ARMA26', 4, { isSupply: false });
    assert.strictEqual(tpCheckLec.eligible, true);

    // apiBridge teacherKey cache isolation & role-blind DOM guard
    const store = {};
    let currentTeacherKey = 'teacher-A';
    global.chrome = {
      storage: {
        local: {
          get: async (k) => ({ [k]: store[k] }),
          set: async (obj) => Object.assign(store, obj)
        }
      },
      runtime: {
        lastError: null,
        sendMessage: (msg, cb) => {
          if (msg.type === 'API_GET_CLASSES') {
            cb({ success: true, classes: [{ id: `cls-${currentTeacherKey}`, roleResolved: true, isLec: true }], teacherKey: currentTeacherKey });
          } else {
            cb({ success: true });
          }
        }
      }
    };
    const rawBridge = fs.readFileSync(path.join(ROOT, 'js/services/apiBridge.js'), 'utf8').replace('./classVisibility.js', visibilityUrl)
      .replace('./cacheManager.js', require('node:url').pathToFileURL(path.join(ROOT, 'js/services/cacheManager.js')).href)
      .replace("import { geminiClient } from './geminiClient.js';", 'const geminiClient = {};')
      .replace("import { teacherPointClient } from './teacherPointClient.js';", 'const teacherPointClient = {};')
      .replace("import { curriculumService } from './curriculum.js';", 'const curriculumService = {};');
    const bridgeMod = await import(`data:text/javascript;base64,${Buffer.from(rawBridge, 'utf8').toString('base64')}`);

    const resA = await bridgeMod.apiRequest('/api/automation/classes?status=running');
    assert.strictEqual(resA.classes[0].id, 'cls-teacher-A');
    const hitA = await bridgeMod.getCachedClasses(bridgeMod.CACHE_TTL_MS, { teacherKey: 'teacher-A' });
    assert.ok(hitA && hitA.classes[0].id === 'cls-teacher-A');
    const missB = await bridgeMod.getCachedClasses(bridgeMod.CACHE_TTL_MS, { teacherKey: 'teacher-B' });
    assert.strictEqual(missB, null, 'Cache must isolate different LMS teacher accounts');

    // Zalo ignores Supply in mindx_last_active_workspace
    const prevDoc = global.document;
    const prevLs = global.localStorage;
    const prevWin = global.window;
    const prevFetch = global.fetch;
    const lsMap = {
      mindx_last_active_workspace: JSON.stringify({
        cls: { classCode: 'TK-C4K-JSA05', isSupply: true },
        session: { sessionNumber: 2 }
      })
    };
    global.window = { __mindxActiveClassCode: 'TK-C4K-JSA05', __mindxActiveIsSupply: true };
    global.localStorage = {
      getItem: (k) => (k in lsMap ? lsMap[k] : null),
      setItem: (k, v) => { lsMap[k] = String(v); },
      removeItem: (k) => { delete lsMap[k]; }
    };
    const classInp = { value: '', dataset: {}, addEventListener() {} };
    global.document = {
      getElementById: (id) => (id === 'input-zalo-class-code' ? classInp : null),
      querySelectorAll: () => []
    };
    global.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ courses: { ARMA: { code: 'ARMA', name: 'Robotics ARM A', category: 'ROB', sessions: [] } } })
    });
    const rawCur = fs.readFileSync(path.join(ROOT, 'js/services/curriculum.js'), 'utf8');
    const curUrl = `data:text/javascript;base64,${Buffer.from(rawCur, 'utf8').toString('base64')}`;
    const rawToast = 'export const toast = { success(){}, warning(){}, error(){} };';
    const toastUrl = `data:text/javascript;base64,${Buffer.from(rawToast, 'utf8').toString('base64')}`;
    const rawZalo = fs.readFileSync(path.join(ROOT, 'js/tabs/zalo.js'), 'utf8').replace('../services/classVisibility.js', visibilityUrl)
      .replace("from '../services/curriculum.js'", `from '${curUrl}'`)
      .replace("from '../services/toast.js'", `from '${toastUrl}'`);
    const zaloMod = await import(`data:text/javascript;base64,${Buffer.from(rawZalo, 'utf8').toString('base64')}`);
    try {
      await zaloMod.initZaloTab();
      assert.notStrictEqual(classInp.value, 'TK-C4K-JSA05', 'Zalo must NOT auto-load a Supply class from workspace');
    } finally {
      global.document = prevDoc;
      global.localStorage = prevLs;
      global.window = prevWin;
      global.fetch = prevFetch;
    }
  });

  // 55. Root-cause regressions for PVT-JSA30-HB / PVT-JSA33: FindInfoInRoleById Forbidden + mindx_lms_config fallback,
  // inactive Supply entry fallback, stripped GetClasses -> GetClassById hydration, & DOM hydrateClassesRoles expiry
  await runTest('PVT-JSA30-HB / PVT-JSA33 root-cause fixes: fallback identity, isActive=false Supply, GetClassById hydration & DOM retention', async () => {
    const store = {
      mindx_lms_config: { url: 'https://lms.mindx.edu.vn', email: 'tuanna3@mindx.edu.vn', name: 'Nguyễn Anh Tuấn', pass: 'enc:v1:stub' }
    };
    global.chrome = {
      storage: {
        local: {
          get: async (keys) => {
            if (Array.isArray(keys)) {
              const out = {};
              keys.forEach(k => { if (k in store) out[k] = store[k]; });
              return out;
            }
            if (typeof keys === 'string') return keys in store ? { [keys]: store[keys] } : {};
            return { ...store };
          },
          set: async (obj) => { Object.assign(store, obj); }
        }
      },
      tabs: { query: async () => [] }
    };

    const me = { id: 't-tuanna3', user: 'u-tuanna3', username: 'tuanna3', email: 'tuanna3@mindx.edu.vn', fullName: 'Nguyễn Anh Tuấn' };
    const dungvd = { id: 't-dungvd', user: 'u-dungvd', username: 'dungvd', email: 'dungvd@mindx.edu.vn', fullName: 'Văn Đình Dũng' };
    const nowMs = Date.parse('2026-12-18T02:15:00.000Z');

    const makeSlot = (idx, startIso, teachers) => ({
      _id: `slot-${idx + 1}`,
      index: idx,
      date: startIso,
      startTime: startIso,
      endTime: new Date(Date.parse(startIso) + 2 * 3600000).toISOString(),
      teachers,
      teacherAttendance: [],
      studentAttendance: []
    });

    // 1. PVT-JSA30-HB (#8 Supply 10/11 marked isActive: false; dungvd LEC on #1..#7, #9..#10)
    const jsa30InactiveSup = {
      id: 'cls-jsa30-hb',
      name: 'PVT-JSA30-HB',
      status: 'RUNNING',
      course: { name: 'Web Developer Advance' },
      teachers: [{ _id: 'ct-dung', isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }],
      slots: [
        ...Array.from({ length: 7 }, (_, i) => makeSlot(i, '2026-10-01T02:00:00.000Z', [{ isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }])),
        makeSlot(7, '2026-11-10T02:00:00.000Z', [{ isActive: false, teacher: me, role: { shortName: 'SUP', name: 'Supply' } }]),
        makeSlot(8, '2026-12-15T02:00:00.000Z', [{ isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }]),
        makeSlot(9, '2026-12-22T02:00:00.000Z', [{ isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }])
      ]
    };

    // 2. PVT-JSA33 stripped in GetClasses (no slots returned) -> must hydrate via GetClassById
    const jsa33ListStub = {
      id: 'cls-jsa33-real',
      name: 'PVT-JSA33',
      status: 'RUNNING',
      course: { name: 'Web Developer Advance' },
      teachers: [{ _id: 'ct-dung-2', isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }],
      slots: []
    };
    const jsa33Full = {
      ...jsa33ListStub,
      slots: [
        makeSlot(0, '2026-11-08T02:00:00.000Z', [{ isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }]),
        makeSlot(1, '2026-11-15T02:00:00.000Z', [{ isActive: true, teacher: me, role: { shortName: 'SUP', name: 'Supply' } }]),
        ...Array.from({ length: 7 }, (_, i) => makeSlot(i + 2, '2026-12-20T02:00:00.000Z', [{ isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }]))
      ]
    };

    // 3. Active LEC class (my class)
    const activeLec = {
      id: 'cls-my-lec',
      name: 'PVT-ROB-ARMA25',
      status: 'RUNNING',
      course: { name: 'Robotics ARM A' },
      teachers: [{ _id: 'ct-me', isActive: true, teacher: me, role: { shortName: 'LEC', name: 'Lecturer' } }],
      slots: [
        makeSlot(0, '2026-12-16T02:00:00.000Z', [{ isActive: true, teacher: me, role: { shortName: 'LEC', name: 'Lecturer' } }])
      ]
    };

    let getClassByIdCalls = [];
    global.LMS_GRAPHQL_QUERIES = require(path.join(ROOT, 'extension/lmsQueries.js'));
    global.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.operationName === 'FindInfoInRoleById') {
        // Simulate LMS Forbidden on FindInfoInRoleById
        return { ok: true, status: 200, json: async () => ({ errors: [{ message: 'Forbidden' }] }) };
      }
      if (body.operationName === 'GetClasses') {
        return { ok: true, status: 200, json: async () => ({ data: { classes: { data: [jsa30InactiveSup, jsa33ListStub, activeLec], pagination: { total: 3 } } } }) };
      }
      if (body.operationName === 'GetClassById') {
        getClassByIdCalls.push(body.variables.id);
        if (body.variables.id === 'cls-jsa33-real') {
          return { ok: true, status: 200, json: async () => ({ data: { classesById: jsa33Full } }) };
        }
        return { ok: true, status: 200, json: async () => ({ data: { classesById: activeLec } }) };
      }
      throw new Error(`Unexpected op: ${body.operationName}`);
    };

    delete require.cache[require.resolve(path.join(ROOT, 'extension/lmsApiClient.js'))];
    const client = require(path.join(ROOT, 'extension/lmsApiClient.js'));
    client.resetContexts();

    // JWT only has Firebase UID + personal Gmail (different from MindX email), FindInfoInRoleById returns Forbidden
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ user_id: 'firebase-uid-only', email: 'personal.gmail@gmail.com', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    await client.saveJwtToken(`${header}.${payload}.sig`);

    const scanRes = await client.scanClasses({ status: 'running', now: nowMs });
    assert.strictEqual(scanRes.success, true);
    const scannedIds = scanRes.classes.map(c => c.id);
    assert.ok(scannedIds.includes('cls-jsa30-hb'), 'Giữ lớp Supply khi lớp chưa kết thúc đủ 7 ngày');
    assert.ok(scannedIds.includes('cls-jsa33-real'), 'Giữ lớp Supply khi lớp chưa kết thúc đủ 7 ngày');
    assert.ok(scannedIds.includes('cls-my-lec'), 'My active LEC class resolved via mindx_lms_config fallback must stay visible');
    assert.ok(getClassByIdCalls.includes('cls-jsa33-real'), 'GetClassById hydration must be called for unresolved class');

    // Verify DOM fallback hydration (`hydrateClassesRoles`) removes expired PVT-JSA33 from role-blind DOM list
    const domBlindList = [
      { id: 'cls-jsa33-real', classId: 'cls-jsa33-real', code: 'PVT-JSA33', statusText: 'Running', roleResolved: false },
      { id: 'cls-my-lec', classId: 'cls-my-lec', code: 'PVT-ROB-ARMA25', statusText: 'Running', roleResolved: false }
    ];
    const domHydrated = await client.hydrateClassesRoles(domBlindList, { status: 'running', now: nowMs });
    assert.strictEqual(domHydrated.roleResolved, true);
    assert.deepStrictEqual(domHydrated.classes.map(c => c.id), ['cls-jsa33-real', 'cls-my-lec'], 'Giữ Supply cũ cả khi đọc từ DOM');
  });

  // 56. Guard OTHER_LEC (class owned by dungvd LEC) + GetClassById Forbidden + Sheet cleanup for disqualified classes
  await runTest('Teacher-scoped Running list preserves unresolved classes and Final Project eligibility', async () => {
    const store = {
      mindx_final_project_sheets: {
        'PVT-JSA30-HB': { spreadsheetId: 'sheet-jsa30', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-jsa30' },
        'PVT-JSI20-HB': { spreadsheetId: 'sheet-jsi20', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-jsi20' }
      }
    };
    global.chrome = {
      storage: {
        local: {
          get: async (keys) => {
            if (Array.isArray(keys)) {
              const out = {};
              keys.forEach(k => { if (k in store) out[k] = store[k]; });
              return out;
            }
            if (typeof keys === 'string') return keys in store ? { [keys]: store[keys] } : {};
            return { ...store };
          },
          set: async (obj) => { Object.assign(store, obj); }
        }
      },
      runtime: {
        getManifest: () => ({ oauth2: { client_id: 'real-client-id.apps.googleusercontent.com' } }),
        lastError: { message: 'No silent auth' }
      },
      identity: {
        getAuthToken: (_opts, cb) => cb(null)
      },
      tabs: { query: async () => [] }
    };

    const me = { id: 't-tuanna3', user: 'u-tuanna3', username: 'tuanna3', email: 'tuanna3@mindx.edu.vn', fullName: 'Nguyễn Anh Tuấn' };
    const dungvd = { id: 't-dungvd', user: 'u-dungvd', username: 'dungvd', email: 'dungvd@mindx.edu.vn', fullName: 'Văn Đình Dũng' };
    const nowMs = Date.parse('2026-12-18T02:27:00.000Z');

    // Case A: PVT-JSA30-HB where cls.teachers has tuanna3 (role: null) + dungvd (LEC), GetClasses omits slots -> GetClassById provides slot proof of dungvd LEC
    const jsa30NullRoleOtherLec = {
      id: 'cls-jsa30-forbid',
      name: 'PVT-JSA30-HB',
      status: 'RUNNING',
      course: { name: 'Web Developer Advance' },
      teachers: [
        { _id: 'ct-1', isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } },
        { _id: 'ct-2', isActive: true, teacher: me, role: null }
      ],
      slots: []
    };
    const jsa30HydratedSlots = [
      { _id: 'j30-1', index: 0, date: '2026-10-01T02:00:00.000Z', teachers: [{ isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }] },
      { _id: 'j30-2', index: 1, date: '2026-10-08T02:00:00.000Z', teachers: [{ isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }] },
      { _id: 'j30-8', index: 7, date: '2026-11-10T02:00:00.000Z', teachers: [{ isActive: true, teacher: { id: 'other-sup', username: 'unknown' }, role: { shortName: 'SUP', name: 'Supply' } }] },
      { _id: 'j30-9', index: 8, date: '2026-12-15T02:00:00.000Z', teachers: [{ isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }] }
    ];

    // Case B: PVT-JSA33 where dungvd is LEC across slots and tuanna3 wasn't matched (GetClassById fails Forbidden)
    const jsa33UnmatchedOtherLec = {
      id: 'cls-jsa33-forbid',
      name: 'PVT-JSA33',
      status: 'RUNNING',
      course: { name: 'Web Developer Advance' },
      teachers: [{ _id: 'ct-3', isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }],
      slots: [
        { _id: 's1', index: 0, date: '2026-11-08T02:00:00.000Z', teachers: [{ isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }] },
        { _id: 's2', index: 1, date: '2026-11-15T02:00:00.000Z', teachers: [{ isActive: true, teacher: { id: 'other-x', username: 'unknown' }, role: { shortName: 'SUP', name: 'Supply' } }] },
        { _id: 's3', index: 2, date: '2026-11-22T02:00:00.000Z', teachers: [{ isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }] }
      ]
    };

    // Case C: Monday PXL co-taught / transferred class where another LEC exists on cls.teachers & 2 early slots, while me has 4 null-role slots -> must await LEC confirmation
    const pxlMondayCoTaught = {
      id: 'cls-pxl-monday',
      name: 'PXL-ROB-SEMIA15',
      status: 'RUNNING',
      course: { name: 'Semi Robotics Advanced' },
      teachers: [
        { _id: 'ct-prev', isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } },
        { _id: 'ct-me-pxl', isActive: true, teacher: me, role: null }
      ],
      slots: [
        { _id: 'px1', index: 0, date: '2026-11-16T10:00:00.000Z', teachers: [{ isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }] },
        { _id: 'px2', index: 1, date: '2026-11-23T10:00:00.000Z', teachers: [{ isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } }] },
        { _id: 'px3', index: 2, date: '2026-11-30T10:00:00.000Z', teachers: [{ isActive: true, teacher: me, role: null }] },
        { _id: 'px4', index: 3, date: '2026-12-07T10:00:00.000Z', teachers: [{ isActive: true, teacher: me, role: null }] },
        { _id: 'px5', index: 4, date: '2026-12-14T10:00:00.000Z', teachers: [{ isActive: true, teacher: me, role: null }] },
        { _id: 'px6', index: 5, date: '2026-12-21T10:00:00.000Z', teachers: [{ isActive: true, teacher: me, role: null }] }
      ]
    };

    // Case D: Monday PXL C4K class where cls.teachers has coTeacher LEC + me (role: null) and slots lack teacher details (GetClassById returns Forbidden) -> must await LEC confirmation
    const pxlMondayEmptySlots = {
      id: 'cls-pxl-jsi12',
      name: 'PXL-C4K-JSI12-HB',
      status: 'RUNNING',
      course: { name: 'Web Developer Intensive' },
      teachers: [
        { _id: 'ct-co', isActive: true, teacher: dungvd, role: { shortName: 'LEC', name: 'Lecturer' } },
        { _id: 'ct-me-2', isActive: true, teacher: me, role: null }
      ],
      slots: []
    };

    // Case E: Real own C4K class PVT-JSI20-HB (FINISHED within 7 days)
    const ownJsi20 = {
      id: 'cls-jsi20',
      name: 'PVT-JSI20-HB',
      status: 'FINISHED',
      endDate: '2026-12-15T04:00:00.000Z',
      course: { name: 'Web Intensive' },
      teachers: [{ _id: 'ct-me', isActive: true, teacher: me, role: { shortName: 'LEC', name: 'Lecturer' } }],
      slots: [
        { _id: 's14', index: 13, date: '2026-12-15T02:00:00.000Z', teachers: [{ isActive: true, teacher: me, role: { shortName: 'LEC', name: 'Lecturer' } }] }
      ]
    };

    let hydratedReqIds = [];
    global.LMS_GRAPHQL_QUERIES = require(path.join(ROOT, 'extension/lmsQueries.js'));
    global.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.operationName === 'FindInfoInRoleById') {
        return { ok: true, status: 200, json: async () => ({ data: { users: { findInfoInRoleById: { info: me } } } }) };
      }
      if (body.operationName === 'GetClasses') {
        return { ok: true, status: 200, json: async () => ({ data: { classes: { data: [jsa30NullRoleOtherLec, jsa33UnmatchedOtherLec, pxlMondayCoTaught, pxlMondayEmptySlots, ownJsi20], pagination: { total: 5 } } } }) };
      }
      if (body.operationName === 'GetClassById') {
        hydratedReqIds.push(body.variables.id);
        if (body.variables.id === 'cls-jsa30-forbid') {
          return { ok: true, status: 200, json: async () => ({ data: { classesById: { ...jsa30NullRoleOtherLec, slots: jsa30HydratedSlots } } }) };
        }
        return { ok: true, status: 200, json: async () => ({ errors: [{ message: 'Forbidden' }] }) };
      }
      throw new Error(`Unexpected op: ${body.operationName}`);
    };

    delete require.cache[require.resolve(path.join(ROOT, 'extension/lmsApiClient.js'))];
    const client = require(path.join(ROOT, 'extension/lmsApiClient.js'));
    client.resetContexts();

    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ user_id: me.user, email: me.email, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    await client.saveJwtToken(`${header}.${payload}.sig`);

    const scanRes = await client.scanClasses({ status: 'running', now: nowMs });
    assert.strictEqual(scanRes.success, true);
    assert.ok(hydratedReqIds.includes('cls-jsa30-forbid'), 'Null-role class with another LEC must trigger GetClassById hydration');
    const keptIds = scanRes.classes.map(c => c.id);
    assert.ok(keptIds.includes('cls-jsa30-forbid'), 'Giữ lớp Running thuộc phạm vi tài khoản');
    assert.notEqual(scanRes.classes.find(c => c.id === 'cls-jsa30-forbid').roleResolved, true);
    assert.ok(keptIds.includes('cls-jsa33-forbid'), 'Giữ lớp Running thuộc phạm vi tài khoản');
    assert.notEqual(scanRes.classes.find(c => c.id === 'cls-jsa33-forbid').roleResolved, true);
    assert.ok(keptIds.includes('cls-pxl-monday'), 'Giữ lớp Running thuộc phạm vi tài khoản');
    assert.notEqual(scanRes.classes.find(c => c.id === 'cls-pxl-monday').roleResolved, true);
    assert.ok(keptIds.includes('cls-pxl-jsi12'), 'Giữ lớp Running thuộc phạm vi tài khoản');
    assert.notEqual(scanRes.classes.find(c => c.id === 'cls-pxl-jsi12').roleResolved, true);
    assert.ok(keptIds.includes('cls-jsi20'), 'Valid own LEC class PVT-JSI20-HB must stay visible');

    // Verify Final Project eligibility & Sheet purge for disqualified classes without Drive auth
    const rawSheets = fs.readFileSync(path.join(ROOT, 'js/services/googleSheetsClient.js'), 'utf8');
    const stubCur = `data:text/javascript;base64,${Buffer.from('export const curriculumService = { extractCourseCode: () => "JSA" };', 'utf8').toString('base64')}`;
    const sheetsMod = await import(`data:text/javascript;base64,${Buffer.from(rawSheets.replace("from './curriculum.js'", `from '${stubCur}'`), 'utf8').toString('base64')}`);

    const otherLecCheck = sheetsMod.checkFinalProjectEligibility({ classCode: 'PVT-JSA30-HB', isOtherTeacherClass: true, isLec: false }, { sessionNumber: 12 });
    assert.strictEqual(otherLecCheck.eligible, false, 'Final Project must reject OTHER_LEC class');
    const progressCheck = sheetsMod.analyzeClassSessionProgress({ classCode: 'PVT-JSA30-HB', isOtherTeacherClass: true, isLec: false }, [{ sessionNumber: 12, isAvailable: true }], 10);
    assert.strictEqual(progressCheck.isAtLeast10, false, 'analyzeClassSessionProgress must reject OTHER_LEC class');

    assert.equal(sheetsMod.cleanupExpiredClassSheets, undefined);
    assert.ok(store.mindx_final_project_sheets['PVT-JSA30-HB']);
    assert.ok(store.mindx_final_project_sheets['PVT-JSI20-HB'], 'Valid own LEC class sheet must remain untouched');
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
