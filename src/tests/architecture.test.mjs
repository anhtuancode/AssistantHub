import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

test('Các module LMS nạp được theo importScripts trong môi trường Service Worker giả lập', () => {
  const root = fileURLToPath(new URL('../../extension/', import.meta.url));
  let registered = false;
  const sandbox = vm.createContext({ console, TextDecoder, TextEncoder, URL, URLSearchParams, AbortSignal, AbortController,
    chrome: { action: { onClicked: { addListener() {} } }, runtime: { onMessage: { addListener() { registered = true; } } }, storage: {} } });
  sandbox.importScripts = (...files) => {
    for (const file of files) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox, { filename: file });
  };
  vm.runInContext(fs.readFileSync(path.join(root, 'background.js'), 'utf8'), sandbox, { filename: 'background.js' });
  assert.equal(registered, true);
  assert.equal(typeof sandbox.lmsApiClient.refreshAttendanceForWrite, 'function');
  const zero = sandbox.lmsApiClient.computeCheckpointScores({rateGrades:{_default:0},practiceScore:0,checkpointScore:0});
  assert.equal(zero.totalScore, 0);
  assert.equal(zero.competencyScore, 0);
  assert.equal(sandbox.lmsApiClient.isCheckpointSession('ROB-TEST', 4), true);
  assert.equal(typeof sandbox.lmsApiClient.scanClasses, 'function');
  assert.equal(typeof sandbox.lmsApiClient.saveSingleComment, 'function');
});


test('Cache tìm kiếm và lớp đã kết thúc giữ nguyên danh sách lớp đang chạy', async () => {
  const { createCacheManager } = await import('../../js/services/cacheManager.js');
  const data = {};
  globalThis.chrome = { storage: { local: {
    get: async key => ({ [key]: data[key] }), set: async entries => Object.assign(data, entries)
  } } };
  const cache = createCacheManager({ visibleClasses: classes => classes, getGeneration: () => 0 });
  await cache.setCachedClasses([{ id: 'running' }], Date.now(), { teacherKey: 'A' });
  await cache.setCachedClasses([{ id: 'finished' }], Date.now(), { teacherKey: 'A', status: 'finished' });
  await cache.setCachedClasses([{ id: 'search' }], Date.now(), { teacherKey: 'A', search: 'ROB' });
  assert.equal((await cache.getCachedClasses()).classes[0].id, 'running');
  assert.equal((await cache.getCachedClasses(Infinity, { status: 'finished' })).classes[0].id, 'finished');
  assert.equal((await cache.getCachedClasses(Infinity, { search: 'ROB' })).classes[0].id, 'search');
  assert.equal(await cache.getCachedClasses(Infinity, { search: 'C4K' }), null);
  assert.equal(await cache.getCachedClasses(Infinity, { teacherKey: 'B' }), null);
});


test('Một lần đối chiếu cuối batch điều chỉnh chính xác số xác nhận và kết quả chưa khớp', async () => {
  const { default: createCommentService } = await import('../../extension/services/commentService.js');
  const events = [];
  let reads = 0;
  const api = {
    async saveSingleComment({ studentId, commentText }) {
      return { success: true, status: 'VERIFIED', studentId, savedContent: commentText };
    },
    async verifySavedComments(expected, items) {
      reads++;
      return items.map(item => ({ studentId: item.studentId, verified: item.studentId === 'one' }));
    }
  };
  globalThis.lmsApiClient = api;
  let state;
  const service = createCommentService({ setState: async patch => { state = { ...state, ...patch }; }, appendLog: async () => {} });
  await service.runFillBatch({ classId: 'C', slotId: 'S', sessionNumber: 3,
    students: [{ id: 'one', name: 'One', comment: 'A' }, { id: 'two', name: 'Two', comment: 'B' }] },
    new AbortController(), event => events.push(event));
  const done = events.find(event => event.type === 'DONE');
  assert.equal(reads, 1);
  assert.equal(done.result.success, false);
  assert.equal(done.savedCount, 1);
  assert.equal(done.failedCount, 1);
  assert.equal(done.result.report.verifiedCount, 1);
  assert.equal(state.lastReport.details[1].status, 'UNVERIFIED');
  assert.equal(service.isWriting(), false);
});

test('Upgrading removes the retired deadline alarm and its badge without scanning LMS', async () => {
  const root = fileURLToPath(new URL('../../extension/', import.meta.url));
  const data = { mindx_fill_monitor: { enabled: true } }, alarms = [], startup = [], installed = [], cleared = [], badges = [];
  let scans = 0;
  const sandbox = vm.createContext({ console, TextDecoder, TextEncoder, URL, URLSearchParams, AbortSignal, AbortController,
    chrome: {
      action: { onClicked: { addListener() {} }, async setBadgeText({text}) { badges.push(text); } },
      runtime: { onMessage: { addListener() {} }, onStartup: { addListener(fn){startup.push(fn);} }, onInstalled: { addListener(fn){installed.push(fn);} } },
      storage: { local: { async get(key){return {[key]:data[key]};}, async set(values){Object.assign(data,values);}, async remove(key){delete data[key];} },
        onChanged: {addListener(){}} },
      alarms: {onAlarm:{addListener(fn){alarms.push(fn);}},async create(){},async clear(name){cleared.push(name);}}
    }
  });
  sandbox.importScripts = (...files) => {
    for (const file of files) vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),sandbox,{filename:file});
  };
  vm.runInContext(fs.readFileSync(path.join(root,'background.js'),'utf8'),sandbox,{filename:'background.js'});
  sandbox.lmsApiClient.getStoredAuth = async () => null;
  sandbox.lmsApiClient.scanClasses = async () => { scans++; };
  assert.ok(alarms.length >= 1 && installed.length >= 1);
  await Promise.all(installed.map(listener => listener({ reason: 'update' })));
  for (const listener of alarms) listener({ name: 'mindx-fill-deadline' });
  assert.deepEqual(cleared, ['mindx-fill-deadline']);
  assert.deepEqual(badges, ['']);
  assert.equal(data.mindx_fill_monitor, undefined);
  assert.equal(scans, 0);
});

test('Sheet mới riêng tư và yêu cầu tạo lại không xóa Sheet đã liên kết', async t => {
  const { createFinalProjectSpreadsheet } = await import('../../js/services/googleSheetsClient.js');
  const db = {}, calls = [];
  globalThis.chrome = {
    storage: { local: { get: async () => db, set: async data => Object.assign(db, data) } },
    runtime: { getManifest: () => ({ oauth2: { client_id: 'test-client' } }) },
    identity: { getAuthToken: (_options, callback) => callback('mock-token') }
  };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options.method]);
    return { ok: true, status: 200, json: async () => ({
      spreadsheetId: 'test-sheet', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/test-sheet'
    }) };
  });
  const request = { classCode: 'TEST-C4K-SA', students: [{ id: 'test', name: 'Test Student' }] };
  const created = await createFinalProjectSpreadsheet(request);
  assert.equal(created.shareRole, 'private');
  assert.equal(calls.length, 3);
  assert.ok(calls.every(([url, method]) => !url.includes('/permissions') && method !== 'DELETE'));
  const existing = await createFinalProjectSpreadsheet(request);
  assert.equal(existing.spreadsheetId, created.spreadsheetId);
  assert.equal(calls.length, 3);
});
