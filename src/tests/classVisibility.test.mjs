import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleClasses, isOwnLec, recordSupplyCompletion } from '../../js/services/classVisibility.js';

const start = Date.UTC(2026, 11, 18);
const week = 7 * 86400000;
const supply = { id: 'c', teacherKey: 'A', isSupply: true, roleResolved: true, supplySessions: [4] };
const lec = { id: 'l', isLec: true, roleResolved: true };
test.beforeEach(() => {
  const storage = new Map();
  globalThis.localStorage = { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) };
});

test('Chỉ LEC đã xác minh được hiển thị trong hai phân hệ phụ', () => {
  const list = [lec, supply, { ...lec, roleResolved: false }, { ...lec, isOtherTeacherClass: true },
    { ...supply, supplySessions: [] }, { isLec: true }, null];
  assert.deepEqual(list.filter(isOwnLec), [lec]);
  assert.deepEqual(visibleClasses(list).map(c => c.id), ['l', 'c']);
});

test('Buổi chưa hoàn tất vẫn hiển thị dù đã qua nhiều tuần', () => {
  const item = { ...supply, supplyExpiryMs: start, filledSupplySessions: [] };
  assert.equal(visibleClasses([item], 'A', start + 8 * week).length, 1);
});

test('Tính đủ 7 ngày từ lần lưu đầu tiên, không gia hạn khi quét hoặc lưu lại', () => {
  recordSupplyCompletion(supply, 4, start);
  recordSupplyCompletion(supply, 4, start + 86400000);
  assert.equal(visibleClasses([supply], 'A', start + week - 1).length, 1);
  assert.equal(visibleClasses([supply], 'A', start + week).length, 0);
  assert.equal(visibleClasses([supply], 'B', start + week).length, 1);
  assert.equal(visibleClasses([{ ...supply, id: 'd' }], 'A', start + week).length, 1);
});

test('LMS đã có đủ nhận xét, mỗi buổi có thời hạn độc lập', () => {
  const item = { ...supply, supplySessions: [4, 8], filledSupplySessions: [4] };
  const [cached] = visibleClasses([item], 'A', start);
  assert.equal(cached.supplyExpiryMs, null);
  assert.deepEqual(visibleClasses([cached], 'A', start + week)[0].activeSupplySessions, [8]);
  recordSupplyCompletion(item, 8, start + week);
  assert.deepEqual(visibleClasses([item], 'A', start + 2 * week), []);
  assert.deepEqual(visibleClasses([{ ...item, supplySessions: [4, 8, 10] }], 'A', start + 3 * week)[0].activeSupplySessions, [10]);
});


test('Hạn lớp được ưu tiên hơn ngày fill muộn, kể cả khi đang đọc cache', () => {
  const classExpiryMs = start + 86400000;
  const items = [{ ...supply, classExpiryMs }, { ...lec, classExpiryMs }];
  recordSupplyCompletion(supply, 4, start);
  assert.equal(visibleClasses(items, 'A', start)[0].supplyExpiryMs, classExpiryMs);
  assert.deepEqual(visibleClasses(items, 'A', classExpiryMs), []);
});

test('Hạn từng buổi Supply không phụ thuộc ngày đồng bộ hay ngày fill', () => {
  const deadlines = { 4: start + week, 8: start + 2 * week };
  const cls = { ...supply, supplySessions: [4, 8], supplyDeadlines: deadlines, classExpiryMs: start + 5 * week };
  recordSupplyCompletion(cls, 4, start + 6 * 86400000);
  assert.deepEqual(visibleClasses([cls], 'A', deadlines[4])[0].activeSupplySessions, [8]);
  assert.deepEqual(visibleClasses([cls], 'A', deadlines[8]), []);
});
