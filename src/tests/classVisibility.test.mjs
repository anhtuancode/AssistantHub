import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleClasses, isOwnLec, isClassExpired, mergeClassLists } from '../../js/services/classVisibility.js';

const now = Date.UTC(2026, 11, 18);
const week = 7 * 86400000;
const supply = { id: 'c', teacherKey: 'A', statusText: 'Running', isSupply: true, roleResolved: true, supplySessions: [4, 8] };
const lec = { id: 'l', isLec: true, roleResolved: true, statusText: 'Running' };

test('LEC riêng cho phân hệ phụ, lớp Supply và lớp thuộc phạm vi tài khoản đều hiện', () => {
  const reference = { id: 'r', teacherScoped: true, roleResolved: false, statusText: 'Running' };
  const list = [lec, supply, reference, { id: 'x', isLec: true }, null];
  assert.deepEqual(list.filter(isOwnLec), [lec]);
  assert.deepEqual(visibleClasses(list).map(c => c.id), ['l', 'c', 'r']);
});

test('Bỏ qua toàn bộ mốc hết hạn và hoàn thành Supply cũ, kể cả các lớp chưa gán buổi', () => {
  const item = { ...supply, supplyExpiryMs: now, activeSupplySessions: [8], supplyDeadlines: {4: now}, isSupplyCompleted: true };
  const [retained] = visibleClasses([item], 'A', now + 8 * week);
  assert.deepEqual(retained.supplySessions, [4, 8]);
  assert.equal(retained.supplyExpiryMs, undefined);
  assert.equal(visibleClasses([{ ...supply, supplySessions: [] }]).length, 1);
});

test('Chỉ xóa lớp đã kết thúc đúng sau 168 giờ, Running luôn giữ', () => {
  for (const cls of [lec, supply]) {
    const item = { ...cls, statusText: 'FINISHED', classExpiryMs: now + week };
    assert.equal(visibleClasses([item], 'A', now + week - 1).length, 1);
    assert.equal(visibleClasses([item], 'A', now + week).length, 0);
    assert.equal(isClassExpired({ ...item, statusText: 'RUNNING' }, now + week), false);
    assert.equal(isClassExpired({ ...item, classExpiryMs: null }, now + week), false);
  }
});

test('Đồng bộ theo ID, giữ lớp vắng tạm thời và xóa lớp LMS xác minh hết hạn', () => {
  const fresh = { ...supply, supplySessions: [4, 8, 11] };
  assert.deepEqual(mergeClassLists([lec, supply], [fresh], [], 'A', now).map(c => c.id), ['l', 'c']);
  assert.deepEqual(mergeClassLists([lec, supply], [fresh], ['l'], 'A', now)[0].supplySessions, [4, 8, 11]);
  assert.deepEqual(mergeClassLists([lec], [], ['l'], 'A', now), []);
});

test('Dùng vai trò đã xác minh gần nhất khi Denise thiếu phân công', async () => {
  const { getClassDisplayRole } = await import('../../js/services/classVisibility.js');
  const [retained] = mergeClassLists([{ ...lec, teacherKey: 'A' }], [{ ...lec, teacherScoped: true, roleResolved: false }], [], 'A', now);
  assert.equal(getClassDisplayRole(retained).role, 'LEC');
  assert.equal(getClassDisplayRole(retained).source, 'cache');
  assert.equal(isOwnLec(retained), false);
  const [changed] = mergeClassLists([retained], [{ ...lec, teacherScoped: true, roleResolved: true, isLec: false, isSupply: true, supplySessions: [6] }], [], 'A', now);
  assert.equal(getClassDisplayRole(changed).role, 'SUPPLY');
  assert.deepEqual(getClassDisplayRole(changed).sessions, [6]);
});

test('Vai trò thủ công và buổi Supply lưu riêng theo giáo viên, có thể về tự động', async () => {
  const { getClassDisplayRole, setManualClassRole, isOwnSupplySession, canReadClassHistory } = await import('../../js/services/classVisibility.js');
  const storage = new Map();
  const previous = globalThis.localStorage;
  globalThis.localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) };
  try {
    const item = { id: 'm', teacherKey: 'A', teacherScoped: true, roleResolved: false, statusText: 'RUNNING' };
    assert.ok(setManualClassRole(item, 'SUPPLY', ['8', 3, 8, 0]));
    assert.deepEqual(getClassDisplayRole(item), { role: 'SUPPLY', sessions: [3, 8], source: 'manual' });
    assert.equal(isOwnSupplySession(item, { sessionNumber: 8 }), true);
    assert.equal(isOwnSupplySession(item, { sessionNumber: 2 }), false);
    assert.equal(getClassDisplayRole({ ...item, teacherKey: 'B' }).role, 'UNKNOWN');
    assert.equal(isOwnLec(item), false);
    assert.equal(canReadClassHistory(item), true);
    assert.ok(setManualClassRole(item, 'AUTO'));
    assert.equal(getClassDisplayRole(item).role, 'UNKNOWN');
  } finally { globalThis.localStorage = previous; }
});
