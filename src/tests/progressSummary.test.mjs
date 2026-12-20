import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseProgressSummary, progressSummaryKey, progressFingerprint, loadProgressSummary,
  saveProgressSummary, pendingProgressSummary, requestProgressSummary
} from '../../js/services/progressSummary.js';
import { geminiClient } from '../../js/services/geminiClient.js';

const owner = { teacherKey: 'T1', classId: 'C1', studentId: 'S1' };
const criteria = { strengths: 'Con chủ động thực hành.', improvements: 'Cần kiểm tra kết nối.', progress: 'Buổi 3 tiến bộ hơn buổi 1.' };
let db, local;
test.beforeEach(() => {
  db = {};
  local = new Map();
  globalThis.chrome = { storage: { local: {
    get: async key => ({ [key]: db[key] }),
    set: async entries => Object.assign(db, structuredClone(entries))
  } } };
  globalThis.localStorage = {
    getItem: key => local.get(key) ?? null,
    setItem: (key, val) => local.set(key, val)
  };
});

test('Ba tiêu chí nhận cả JSON thường và JSON bọc code fence, giới hạn độ dài', () => {
  assert.deepEqual(parseProgressSummary('~~~json\n' + JSON.stringify(criteria) + '\n~~~'), criteria);
  assert.throws(() => parseProgressSummary({ strengths: 'Tốt' }), /ba tiêu chí/);
  assert.throws(() => parseProgressSummary('Tốt'), /định dạng/);
  const long = parseProgressSummary({ ...criteria, progress: 'Tiến bộ '.repeat(100) });
  assert.ok(long.progress.length <= 180);
  assert.ok(long.progress.endsWith('…'));
});

test('Đọc kết quả đã lưu không gọi AI, mỗi học viên/lớp/tài khoản độc lập', async () => {
  let calls = 0;
  const analyze = async () => { calls++; return JSON.stringify(criteria); };
  assert.equal(await loadProgressSummary(owner), null);
  assert.equal(calls, 0);
  const result = await requestProgressSummary(owner, 'hash-a', 'Dữ liệu riêng', analyze, async () => true);
  assert.equal(result.saved, true);
  assert.deepEqual((await loadProgressSummary(owner)).criteria, criteria);
  assert.equal(calls, 1);
  for (const scope of [
    { ...owner, teacherKey: 'T2' }, { ...owner, classId: 'C2' }, { ...owner, studentId: 'S2' }
  ]) {
    assert.equal(await loadProgressSummary(scope), null);
    assert.notEqual(progressSummaryKey(scope), progressSummaryKey(owner));
  }
  assert.equal(calls, 1);
  assert.doesNotMatch(JSON.stringify(db), /Dữ liệu riêng/);
});

test('Nhận xét thay đổi làm đổi fingerprint, giữ bản đã lưu đến khi chủ động phân tích lại', async () => {
  const old = { input: 'Buổi 1 — Tốt', timeline: [{ sessionNumber: 1, start: 100, absent: false }] };
  const fresh = { ...old, input: 'Buổi 1 — Tốt\nBuổi 2 — Tiến bộ', timeline: [...old.timeline, { sessionNumber: 2, start: 200, absent: false }] };
  const hash = await progressFingerprint(old);
  assert.equal(await progressFingerprint(old), hash);
  assert.notEqual(await progressFingerprint(fresh), hash);
  await requestProgressSummary(owner, hash, old.input, async () => criteria, async () => true);
  assert.equal((await loadProgressSummary(owner)).fingerprint, hash);
  const newHash = await progressFingerprint(fresh);
  await requestProgressSummary(owner, newHash, fresh.input, async () => ({ ...criteria, progress: 'Đã làm độc lập.' }), async () => true);
  assert.equal((await loadProgressSummary(owner)).fingerprint, newHash);
});

test('Nhấn nhiều lần chỉ gọi AI một lần; lỗi và đổi tài khoản không ghi đè kết quả trước', async () => {
  let calls = 0;
  let resolve;
  const analyze = () => { calls++; return new Promise(done => { resolve = done; }); };
  const task = requestProgressSummary(owner, 'first', 'Lịch sử', analyze, async () => true);
  const duplicate = requestProgressSummary(owner, 'other', 'Lịch sử', analyze, async () => true);
  assert.equal(task, duplicate);
  assert.equal(pendingProgressSummary(owner), task);
  await Promise.resolve();
  assert.equal(calls, 1);
  resolve(criteria);
  await task;
  assert.equal(pendingProgressSummary(owner), undefined);
  const before = await loadProgressSummary(owner);
  await assert.rejects(requestProgressSummary(owner, 'new', 'Lịch sử', async () => 'bad', async () => true));
  assert.deepEqual(await loadProgressSummary(owner), before);
  let permitted = true;
  await assert.rejects(requestProgressSummary(owner, 'new', 'Lịch sử', async () => {
    permitted = false;
    return criteria;
  }, async () => permitted), /thay đổi/);
  assert.deepEqual(await loadProgressSummary(owner), before);
});

test('Lưu lại kết quả khi Chrome storage gặp lỗi, bằng bộ nhớ cục bộ dự phòng', async () => {
  globalThis.chrome.storage.local.set = async () => { throw Error('quota'); };
  const record = { version: 1, fingerprint: 'x', analyzedAt: Date.now(), criteria, extra: 'không lưu' };
  assert.equal(await saveProgressSummary(owner, record), true);
  const stored = await loadProgressSummary(owner);
  assert.deepEqual(stored.criteria, criteria);
  assert.equal(stored.extra, undefined);
});

test('Provider AI được yêu cầu trả đúng ba tiêu chí ngắn, không gọi mạng trong test', async t => {
  t.mock.method(geminiClient, 'resolveModel', async () => 'mock-model');
  const provider = t.mock.method(geminiClient, '_callOpenAICompatible', async request => {
    assert.match(request.systemPrompt, /strengths.*improvements.*progress/);
    assert.match(request.systemPrompt, /160 ký tự/);
    assert.equal(request.userPrompt, 'Nhận xét đã ẩn tên');
    return JSON.stringify(criteria);
  });
  assert.deepEqual(parseProgressSummary(await geminiClient.analyzeProgress('Nhận xét đã ẩn tên',
    { key: 'fake', model: 'mock-model', provider: 'openai' })), criteria);
  assert.equal(provider.mock.callCount(), 1);
});
test('Panel mở và mở lại chỉ đọc cache, bấm Phân tích mới gọi AI', async t => {
  const { openProgress } = await import('../../js/tabs/progress.js');
  const { setCachedClasses } = await import('../../js/services/apiBridge.js');

  // A small DOM stand-in for the panel controls; no browser or live LMS is used.
  class Node {
    constructor(tag) {
      this.tagName = tag;
      this.children = [];
      this.textContent = '';
      this.classList = { toggle() {} };
      this.isConnected = true;
    }
    set innerHTML(_html) {
      this.selectors = {};
      for (const selector of ['.history-body','[role=status]','select','[data-class-title]','h2','[data-prev]','[data-next]','[data-matrix]']) {
        const node = new Node(selector === 'select' ? 'select' : 'div');
        this.selectors[selector] = node;
        this.append(node);
      }
    }
    get querySelector() { return selector => this.selectors?.[selector] || null; }
    append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    remove() { this.isConnected = false; if (this.parent) this.parent.children = this.parent.children.filter(n => n !== this); }
    setAttribute() {}
    addEventListener() {}
    showModal() { this.open = true; }
    close() { this.open = false; this.onclose?.(); }
    find(predicate) {
      if (predicate(this)) return this;
      for (const child of this.children) {
        const hit = child.find(predicate);
        if (hit) return hit;
      }
      return null;
    }
  }
  const root = new Node('body');
  const oldDocument = globalThis.document, oldWindow = globalThis.window;
  globalThis.document = {
    body: root, createElement: tag => new Node(tag),
    querySelector: () => root.children.find(n => n.open) || null
  };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  try {
    const cls = { classId: owner.classId, teacherKey: owner.teacherKey, classCode: 'ROB-A', roleResolved: true, isLec: true };
    const student = { id: owner.studentId, name: 'Nguyễn An' };
    const session = { slotId: 'slot', isAvailable: true };
    await setCachedClasses([cls], Date.now(), { teacherKey: owner.teacherKey });
    let history = [{ sessionNumber: 1, start: 100, comment: 'An thực hành tốt.', absent: false }];
    chrome.runtime = { sendMessage(_request, done) {
      done({ success: true, histories: [{ studentId: student.id, rows: history }] });
    } };
    const ai = t.mock.method(geminiClient, 'analyzeProgress', async input => {
      assert.doesNotMatch(input, /Nguyễn|\bAn\b/);
      return JSON.stringify(criteria);
    });

    await openProgress(cls, session, student, { key: 'fake' });
    assert.equal(ai.mock.callCount(), 0);
    assert.ok(root.find(n => n.textContent === 'Điểm mạnh nổi bật'));
    assert.ok(root.find(n => n.textContent === '—'));
    const trigger = root.find(n => n.tagName === 'button' && n.textContent === 'Phân tích');
    assert.equal(trigger.disabled, false);
    trigger.onclick();
    await pendingProgressSummary(owner);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(ai.mock.callCount(), 1);
    assert.ok(root.find(n => n.textContent === criteria.strengths));
    root.children[0].close();

    history = [...history, { sessionNumber: 2, start: 200, comment: 'Đã cải thiện.', absent: false }];
    await openProgress(cls, session, student, { key: 'fake' });
    assert.equal(ai.mock.callCount(), 1);
    assert.ok(root.find(n => n.textContent === criteria.progress));
    assert.ok(root.find(n => String(n.textContent).startsWith('Có nhận xét mới')));
    assert.ok(root.find(n => n.tagName === 'button' && n.textContent === 'Phân tích lại'));
    root.children[0].close();
  } finally {
    globalThis.document = oldDocument;
    globalThis.window = oldWindow;
  }
});

