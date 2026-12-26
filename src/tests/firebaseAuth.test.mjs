import test from 'node:test';
import assert from 'node:assert/strict';
import client from '../../extension/lmsApiClient.js';
import queries from '../../extension/lmsQueries.js';

const AUTH_KEY = 'mindx_lms_jwt_session';
const tokenService = 'https://securetoken.googleapis.com/v1/token?key=fake-project-key';
const lmsService = 'https://lms-api.mindx.edu.vn/';
const now = () => Math.floor(Date.now() / 1000);
const jwt = (uid = 'teacher-a', { exp = now() + 3600, iat = now(), aud = 'fake-project', authTime = now() - 7200 } = {}) =>
  `${Buffer.from('{"alg":"RS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({
    sub: uid, user_id: uid, email: `${uid}@example.test`, aud, iss: `https://securetoken.google.com/${aud}`, exp, iat, auth_time: authTime
  })).toString('base64url')}.test-signature`;
const ok = data => ({ ok: true, status: 200, json: async () => data });
const failure = (status, message) => ({ ok: false, status, json: async () => ({ error: { message } }) });

function setup() {
  client.resetContexts();
  globalThis.LMS_GRAPHQL_QUERIES = queries;
  const db = {};
  const calls = [];
  const tabCalls = [];
  const area = { get: async () => structuredClone(db), set: async values => Object.assign(db, structuredClone(values)),
    remove: async keys => { for (const key of Array.isArray(keys) ? keys : [keys]) delete db[key]; } };
  globalThis.chrome = {
    storage: { local: area, session: area },
    tabs: Object.fromEntries(['query', 'create', 'reload', 'update'].map(key => [key, async () => {
      tabCalls.push(key);
      assert.fail(`Unexpected tab operation: ${key}`);
    }]))
  };
  return { db, calls, tabCalls };
}

async function enrolled({ expired = true, bearer = false, uid = 'teacher-a' } = {}) {
  const token = jwt(uid, { exp: expired ? now() - 10 : now() + 1800, iat: now() - 3600 });
  await client.saveJwtToken(bearer ? `Bearer ${token}` : token, {
    firebaseRefreshToken: 'fake-refresh-a', firebaseApiKey: 'fake-project-key', teacherId: 'T', profileResolved: true
  });
  return bearer ? `Bearer ${token}` : token;
}

function refreshResult(token, refresh = 'fake-refresh-rotated', uid = 'teacher-a') {
  return ok({ id_token: token, refresh_token: refresh, expires_in: '3600', user_id: uid });
}

test('JWT hết hạn: concurrent callers refresh once with no LMS tab, persist rotated refresh token', async t => {
  const { db, calls, tabCalls } = setup();
  await enrolled({ bearer: true });
  const fresh = jwt();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    assert.equal(url, tokenService);
    assert.equal(options.credentials, 'omit');
    assert.deepEqual(Object.fromEntries(new URLSearchParams(options.body)), { grant_type: 'refresh_token', refresh_token: 'fake-refresh-a' });
    await new Promise(resolve => setTimeout(resolve, 10));
    return refreshResult(fresh);
  });
  const result = await Promise.all(Array.from({ length: 8 }, () => client.getValidAuth()));
  assert.ok(result.every(auth => auth.token === `Bearer ${fresh}`));
  assert.deepEqual(calls, [tokenService]);
  assert.equal(db[AUTH_KEY].firebaseRefreshToken, 'fake-refresh-rotated');
  assert.equal(db[AUTH_KEY].teacherId, 'T');
  assert.equal((await client.getValidAuth()).token, `Bearer ${fresh}`);
  assert.deepEqual(calls, [tokenService]);
  assert.deepEqual(tabCalls, []);
});

test('401 khi Fill nhận xét: gia hạn rồi gửi lại chính xác mutation một lần', async t => {
  const { db, calls, tabCalls } = setup();
  const old = await enrolled({ expired: false, bearer: true });
  const fresh = jwt();
  db.mindx_lms_active_session_ctx = { owner: 'teacher-a', classId: 'C', classCode: 'ROB-TEST', slotId: 'S', sessionNumber: 3,
    students: [{ studentId: 'ST', studentName: 'Test', studentAttendanceId: 'ATT', attendanceStatus: 'ATTENDED' }] };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    if (url === tokenService) return refreshResult(fresh);
    assert.equal(url, lmsService);
    requests.push({ token: options.headers.Authorization, payload: JSON.parse(options.body) });
    return requests.length === 1 ? failure(401, 'Unauthorized') : ok({ data: { classes: { updateSlotComment: { id: 'C' } } } });
  });
  const res = await client.saveSingleComment({ expected: { classId: 'C', slotId: 'S', sessionNumber: 3 }, studentId: 'ST', commentText: 'Existing feedback' });
  assert.equal(res.success, true);
  assert.deepEqual(calls, [lmsService, tokenService, lmsService]);
  assert.equal(requests[0].token, old);
  assert.equal(requests[1].token, `Bearer ${fresh}`);
  assert.deepEqual(requests[0].payload, requests[1].payload);
  assert.equal(requests[1].payload.operationName, 'UpdateSlotComment');
  assert.deepEqual(tabCalls, []);
});

test('403 quyền truy cập không kích hoạt gia hạn token hay fallback DOM', async t => {
  const { calls } = setup();
  await enrolled({ expired: false });
  t.mock.method(globalThis, 'fetch', async url => { calls.push(url); return failure(403, 'Forbidden'); });
  await assert.rejects(client.checkSession(), { errorCode: 'ACCESS_DENIED' });
  assert.deepEqual(calls, [lmsService]);
});

test('Refresh bị thu hồi: xóa bí mật gia hạn và yêu cầu kết nối lại, không thử LMS tab', async t => {
  const { db, calls } = setup();
  await enrolled();
  t.mock.method(globalThis, 'fetch', async url => { calls.push(url); return failure(400, 'INVALID_REFRESH_TOKEN'); });
  await assert.rejects(client.getValidAuth(), { errorCode: 'TOKEN_EXPIRED' });
  assert.equal(db[AUTH_KEY].firebaseRefreshToken, null);
  assert.equal(db[AUTH_KEY].refreshInvalid, true);
  await assert.rejects(client.getValidAuth(), { errorCode: 'TOKEN_EXPIRED' });
  assert.deepEqual(calls, [tokenService]);
});

test('Firebase tạm thời offline: giữ refresh token để lần sau gia hạn được', async t => {
  const { db } = setup();
  await enrolled();
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++attempts === 1) throw new TypeError('Failed to fetch');
    return refreshResult(jwt());
  });
  await assert.rejects(client.getValidAuth(), { errorCode: 'NETWORK_ERROR' });
  assert.equal(db[AUTH_KEY].firebaseRefreshToken, 'fake-refresh-a');
  assert.equal((await client.getValidAuth()).firebaseRefreshToken, 'fake-refresh-rotated');
  assert.equal(attempts, 2);
});

test('Không nhận JWT của tài khoản hoặc dự án Firebase khác', async t => {
  const { db } = setup();
  const old = await enrolled();
  let wrong = jwt('teacher-b');
  t.mock.method(globalThis, 'fetch', async () => refreshResult(wrong));
  await assert.rejects(client.getValidAuth(), { errorCode: 'CONTEXT_CHANGED' });
  wrong = jwt('teacher-a', { aud: 'other-project' });
  await assert.rejects(client.getValidAuth(), { errorCode: 'CONTEXT_CHANGED' });
  assert.equal(db[AUTH_KEY].token, old);
  assert.equal(db[AUTH_KEY].firebaseRefreshToken, 'fake-refresh-a');
});

test('Đổi tài khoản khi yêu cầu refresh đang chạy không ghi đè tài khoản mới', async t => {
  const { db } = setup();
  await enrolled();
  let started, release;
  const ready = new Promise(resolve => { started = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  t.mock.method(globalThis, 'fetch', async () => { started(); await blocked; return refreshResult(jwt()); });
  const pending = assert.rejects(client.getValidAuth(), { errorCode: 'CONTEXT_CHANGED' });
  await ready;
  const other = jwt('teacher-b');
  await client.saveJwtToken(other, { firebaseRefreshToken: 'fake-refresh-b', firebaseApiKey: 'fake-project-key' });
  release();
  await pending;
  assert.equal(db[AUTH_KEY].token, other);
  assert.equal(db[AUTH_KEY].firebaseRefreshToken, 'fake-refresh-b');
  assert.equal(db[AUTH_KEY].teacherId, null);
});

test('Migration: lấy refresh token đúng UID từ tab đã mở, không reload; JWT cũ không ghi đè phiên mới', async t => {
  const { db } = setup();
  const stale = jwt('teacher-a', { exp: now() - 60, iat: now() - 3800 });
  await client.saveJwtToken(stale);
  let tabReads = 0;
  globalThis.chrome.tabs.query = async () => [{ id: 11 }];
  globalThis.chrome.scripting = { executeScript: async ({ target }) => {
    assert.equal(target.tabId, 11);
    tabReads++;
    return [{ result: [
      { token: jwt('teacher-b'), refreshToken: 'other-account', apiKey: 'other-key', uid: 'teacher-b' },
      { token: stale, refreshToken: 'fake-refresh-a', apiKey: 'fake-project-key', uid: 'teacher-a' }
    ] }];
  } };
  const fresh = jwt();
  t.mock.method(globalThis, 'fetch', async url => { assert.equal(url, tokenService); return refreshResult(fresh); });
  assert.equal((await client.getValidAuth()).token, fresh);
  assert.equal(tabReads, 1);
  await client.saveJwtToken(stale);
  assert.equal(db[AUTH_KEY].token, fresh);
  assert.equal(db[AUTH_KEY].firebaseRefreshToken, 'fake-refresh-rotated');
  assert.equal((await client.getValidAuth()).token, fresh);
  assert.equal(tabReads, 1);
});

test('Cache buổi học cùng tài khoản vẫn đọc được khi JWT đã hết hạn, không gọi mạng', async t => {
  const { db } = setup();
  await enrolled();
  db.mindx_lms_active_session_ctx = { owner: 'teacher-a', classId: 'C', slotId: 'S', sessionNumber: 3, summary: 'Offline', students: [{studentId: 'ST'}] };
  t.mock.method(globalThis, 'fetch', async () => assert.fail('Cache-only read must not renew or call LMS'));
  assert.equal((await client.getCachedSummaryFromContext({ classId: 'C', slotId: 'S' })).summary, 'Offline');
  assert.equal((await client.getCachedStudentsFromContext({ classId: 'C', slotId: 'S' })).students.length, 1);
  await assert.rejects(client.getCachedStudentsFromContext({ classId: 'another' }), { errorCode: 'CONTEXT_CHANGED' });
});

test('Đọc cấu trúc Firebase IndexedDB dạng fbase_key bằng mock trình duyệt', async t => {
  const { db } = setup();
  const old = await enrolled();
  const originalGlobals = Object.fromEntries(['location','indexedDB','localStorage','sessionStorage'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis,key)]));
  t.after(() => {
    for (const [key, descriptor] of Object.entries(originalGlobals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const key = 'firebase:authUser:fake-project-key:[DEFAULT]';
  const value = { uid: 'teacher-a', email: 'teacher-a@example.test', stsTokenManager: {
    accessToken: jwt(), refreshToken: 'fake-refresh-from-idb', expirationTime: Date.now() + 3600000
  } };
  const emptyStorage = { length: 0, key: () => null, getItem: () => null };
  const mockDb = { objectStoreNames: { contains: name => name === 'firebaseLocalStorage' }, close() {}, transaction() {
    const tx = { objectStore: () => ({ getAll() {
      const req = { result: [{ fbase_key: key, value }] };
      queueMicrotask(() => { req.onsuccess(); tx.oncomplete(); });
      return req;
    } }) };
    return tx;
  } };
  for (const [name, value] of Object.entries({ location: { origin: 'https://lms.mindx.edu.vn' },
    indexedDB: { open() { const req = { result: mockDb }; queueMicrotask(() => req.onsuccess()); return req; } },
    localStorage: emptyStorage, sessionStorage: emptyStorage })) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  globalThis.chrome.scripting = { executeScript: async ({ func }) => [{ result: await func() }] };
  const auth = await client.captureFirebaseSession(11, { expectedToken: old, replaceCredentials: true });
  assert.equal(auth.firebaseRefreshToken, 'fake-refresh-from-idb');
  assert.equal(auth.firebaseApiKey, 'fake-project-key');
  assert.equal(db[AUTH_KEY].token, value.stsTokenManager.accessToken);
});

test('Ngắt kết nối xóa bí mật và chặn tự ghi nhận phiên từ tab cho tới khi người dùng kết nối lại', async t => {
  const { db } = setup();
  await enrolled();
  await client.disconnectAuth();
  assert.equal(db[AUTH_KEY], null);
  assert.equal(db.mindx_lms_auth_disconnected, true);
  t.mock.method(globalThis, 'fetch', async () => assert.fail('Disconnected account must not access network'));
  await assert.rejects(client.getValidAuth(), { errorCode: 'TOKEN_EXPIRED' });
  assert.equal(await client.saveJwtToken(jwt()), null);
  await client.resumeAuthCapture();
  await enrolled({ expired: false });
  assert.equal(db[AUTH_KEY].userId, 'teacher-a');
});

test('JWT hết hạn khi đồng bộ danh sách lớp: một lần gia hạn cho hai truy vấn GetClasses', async t => {
  const { calls, tabCalls } = setup();
  await enrolled();
  const fresh = jwt();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    if (url === tokenService) return refreshResult(fresh);
    assert.equal(options.headers.Authorization, fresh);
    assert.equal(JSON.parse(options.body).operationName, 'GetClasses');
    return ok({ data: { classes: { data: [], pagination: { total: 0 } } } });
  });
  const result = await client.scanClasses();
  assert.equal(result.success, true);
  assert.deepEqual(calls, [tokenService, lmsService, lmsService]);
  assert.deepEqual(tabCalls, []);
});

test('API lưu nhận xét chỉ yêu cầu mã lớp, phản hồi sai lớp không đánh dấu đã lưu hoặc gửi lại', async t => {
  const { db, calls } = setup();
  await enrolled({ expired: false });
  db.mindx_lms_active_session_ctx = { owner: 'teacher-a', classId: 'C', classCode: 'ROB-TEST', slotId: 'S', sessionNumber: 3,
    students: [{ studentId: 'ST', studentName: 'Test', studentAttendanceId: 'ATT', attendanceStatus: 'ATTENDED', comment: 'Previous' }] };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    const request = JSON.parse(options.body);
    assert.equal(request.operationName, 'UpdateSlotComment');
    assert.doesNotMatch(request.query, /studentAttendance|slots|checkpointQuestions/);
    return ok({ data: { classes: { updateSlotComment: { id: 'WRONG' } } } });
  });
  await assert.rejects(client.saveSingleComment({ studentId: 'ST', commentText: 'New' }), { errorCode: 'SAVE_UNVERIFIED' });
  assert.equal(db.mindx_lms_active_session_ctx.students[0].comment, 'Previous');
  assert.deepEqual(calls, [lmsService]);
});

test('Lịch nền dùng query nhỏ, lớp được chọn để Fill vẫn có schema Checkpoint và Demo đầy đủ', async t => {
  const { tabCalls } = setup();
  await enrolled({ expired: false });
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, lmsService);
    const req = JSON.parse(options.body);
    seen.push(req.query);
    assert.equal(req.operationName, 'GetClassById');
    return ok({ data: { classesById: { id: req.variables.id, name: req.variables.id, status: 'RUNNING', slots: [], teachers: [] } } });
  });
  await client.readClassBatch(['A']);
  await client.selectClassAndScanSessions('B');
  assert.equal(seen.length, 2);
  assert.doesNotMatch(seen[0], /checkpointSessions|finalSession|gradingStandard|fullName[\s\S]*studentAttendance[\s\S]*fullName[\s\S]*commentStatus/);
  assert.match(seen[1], /checkpointSessions/);
  assert.match(seen[1], /finalSession/);
  assert.ok(seen[0].length < seen[1].length / 8);
  assert.deepEqual(tabCalls, []);
});

test('Tất cả lựa chọn GraphQL dự phòng cân bằng ngoặc và vẫn giữ dữ liệu buổi học', () => {
  for (const [name, query] of Object.entries(queries)) {
    let depth = 0;
    for (const char of query) {
      if (char === '{') depth++;
      if (char === '}') depth--;
      assert.ok(depth >= 0, name);
    }
    assert.equal(depth, 0, name);
  }
  for(const query of [queries.GET_CLASS_BY_ID_QUERY_BASE, queries.GET_CLASS_SCHEDULE_QUERY_BASE]) {
    assert.match(query, /slots\s*\{/);
    assert.match(query, /studentAttendance\s*\{/);
    assert.doesNotMatch(query, /teacherAttendance\s*\{/);
  }
});


test('Kiểm tra điểm danh mới trước ghi và không lưu học viên chưa điểm danh', async t => {
  const { db, calls, tabCalls } = setup();
  await enrolled({ expired: false });
  db.mindx_lms_active_session_ctx = { owner: 'teacher-a', classId: 'C', classCode: 'ROB-TEST',
    sessionNumber: 3, slotId: 'S', students: [{ studentId: 'ST', studentName: 'Test', studentAttendanceId: 'OLD', attendanceStatus: 'ATTENDED' }] };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(JSON.parse(options.body).operationName);
    return ok({ data: { classesById: { id: 'C', slots: [{ _id: 'S', studentAttendance: [
      { _id: 'NEW', student: { id: 'ST' }, status: '' }
    ] }] } } });
  });
  const expected = { classId: 'C', slotId: 'S', sessionNumber: 3 };
  assert.deepEqual(await client.refreshAttendanceForWrite(expected), [{ studentId: "ST", attendance: "UNMARKED" }]);
  await assert.rejects(client.saveSingleComment({ expected, studentId: 'ST', commentText: 'Tốt' }), { errorCode: 'ATTENDANCE_UNMARKED' });
  assert.deepEqual(calls, ['GetClassById']);
  assert.equal(db.mindx_lms_active_session_ctx.students[0].studentAttendanceId, 'NEW');
  assert.deepEqual(tabCalls, []);
});

test('Bỏ qua mutation khi nội dung khớp, đối chiếu một lần các nhận xét khác', async t => {
  const { db, calls } = setup();
  await enrolled({ expired: false });
  db.mindx_lms_active_session_ctx = { owner: 'teacher-a', classId: 'C', classCode: 'ROB-TEST',
    sessionNumber: 3, slotId: 'S', students: [{ studentId: 'ST', studentName: 'Test', studentAttendanceId: 'ATT', attendanceStatus: 'ATTENDED' }] };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(JSON.parse(options.body).operationName);
    return ok({ data: { classesById: { id: 'C', slots: [{ _id: 'S', summary: '<p>Tóm tắt</p>',
      studentAttendance: [{ _id: 'ATT', student: { id: 'ST' }, status: 'ATTENDED', comment: '<p>Tốt</p>' }]
    }] } } });
  });
  const expected = { classId: 'C', slotId: 'S', sessionNumber: 3 };
  await client.refreshAttendanceForWrite(expected);
  assert.equal((await client.saveSummary({ content: 'Tóm tắt', expected })).verification, 'READ_BACK');
  assert.equal((await client.saveSingleComment({ expected, studentId: 'ST', commentText: 'Tốt' })).verification, 'READ_BACK');
  const verified = await client.verifySavedComments(expected, [
    { studentId: 'ST', savedContent: 'Tốt' }, { studentId: 'ST', savedContent: 'Khác' }
  ]);
  assert.deepEqual(verified.map(item => item.verified), [true, false]);
  assert.deepEqual(calls, ['GetClassById', 'GetClassById']);
});


test('Đối chiếu các vùng điểm Checkpoint và phát hiện điểm chưa khớp', async t => {
  const { db } = setup();
  await enrolled({ expired: false });
  db.mindx_lms_active_session_ctx = { owner: 'teacher-a', classId: 'C', slotId: 'S', sessionNumber: 4, students: [] };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(JSON.parse(options.body).query, /checkpointQuestions/);
    return ok({ data: { classesById: { id: 'C', slots: [{ _id: 'S', studentAttendance: [
      { student: { id: 'ST' }, commentByAreas: [{ commentAreaId: 'area', type: 'RATE', grade: 4, content: '<p>Tốt</p>' }] }
    ] }] } } });
  });
  const expected = { classId: 'C', slotId: 'S', sessionNumber: 4 };
  const valid = { studentId: 'ST', savedAreas: [{ commentAreaId: 'area', type: 'RATE', grade: 4, content: 'Tốt' }] };
  const mismatch = { studentId: 'ST', savedAreas: [{ ...valid.savedAreas[0], grade: 5 }] };
  const result = await client.verifySavedComments(expected, [valid, mismatch]);
  assert.deepEqual(result.map(entry => [entry.scope, entry.verified]), [['EVALUATION', true], ['EVALUATION', false]]);
});


test('Ngắt kết nối dọn cache theo truy vấn và dấu xác nhận Fill một phần', async () => {
  const { db } = setup();
  await enrolled({ expired: false });
  db['mindx_sessions_cache:session'] = { fake: true };
  db['mindx_classes_cache:search'] = { fake: true };
  db['mindx_fill_partial:teacher:C:S:ST'] = { fake: true };
  db.mindx_gemini_config = { provider: 'gemini' };
  await client.disconnectAuth();
  assert.equal(db[AUTH_KEY], null);
  assert.equal(db['mindx_sessions_cache:session'], undefined);
  assert.equal(db['mindx_classes_cache:search'], undefined);
  assert.equal(db['mindx_fill_partial:teacher:C:S:ST'], undefined);
  assert.equal(db.mindx_gemini_config.provider, 'gemini');
});
