import test from 'node:test';
import assert from 'node:assert/strict';
import client from '../../extension/lmsApiClient.js';
const now = Date.parse('2026-12-21T05:43:00Z'), hour = 3600000;
const learner = id => ({ student: { id }, activeInClass: true });
const row = (id, comment = '', status = 'ATTENDED', extra = {}) => ({ student: { id }, status, comment, ...extra });
const slot = (index, hours, studentAttendance) => ({
  _id: 'slot-' + index, index, date: new Date(now - (hours + 2) * hour).toISOString(),
  startTime: new Date(now - (hours + 2) * hour).toISOString(),
  endTime: new Date(now - hours * hour).toISOString(), studentAttendance
});
const role = { isSupply: false, otherSupplySessions: [] };
const cls = (slots, ids = ['a']) => ({ id: 'C', name: 'ROB-TEST', status: 'RUNNING', students: ids.map(learner), slots });
const audit = (slots, ids, partition = role) => client.analyzeClassScheduleAndDeadline(cls(slots, ids), partition, now);

test('1.5.1 detects blank comments and accepts a completed ordinary lesson', () => {
  assert.equal(audit([slot(1, 3, [row('a')])]).commentStatus.state, 'pending');
  assert.equal(audit([slot(1, 3, [row('a', 'Tốt')])]).commentStatus.state, 'done');
});
test('new enrolment or unmarked row does not reopen a completed historical lesson', () => {
  for (const attendance of [[row('a', 'Tốt'), row('b', '', 'UNMARKED')], [row('a', 'Tốt')]]) {
    const result = audit([slot(1, 3, attendance)], ['a', 'b']);
    assert.equal(result.commentStatus.state, 'done');
    assert.equal(result.pendingSessions.length, 0);
  }
});
test('LMS completion status has priority over local reconstruction', () => {
  for (const extra of [{ sendCommentStatus:'SENT' }, { commentStatus:{status:'APPROVED'} }, { commentStatus:{status:'COMMENTED'} }]) {
    assert.equal(audit([slot(1,3,[row('a','','UNMARKED',extra)])]).commentStatus.state,'done');
  }
  for (const attendee of [row('a','', 'ATTENDED',{commentByAreas:[{content:'Survey'}]}), row('a','<p>.</p>')]) {
    assert.equal(audit([slot(1,3,[attendee])]).pendingSessions[0].missingCount,1);
  }
});
test('empty attendance, duplicates and unmarked rows alone do not create a Fill deadline', () => {
  for (const attendance of [[], [row('a','','UNMARKED')], [row('a','Tốt'),row('a','Tốt')]]) {
    assert.equal(audit([slot(1,3,attendance)]).pendingSessions.length,0);
  }
});
test('only recent missing sessions are actionable and supply scope remains correct', () => {
  const slots = [slot(1,192,[row('a')]),slot(2,48,[row('a')]),slot(3,3,[row('a')])];
  assert.deepEqual(audit(slots).pendingSessions.map(s=>s.sessionNumber).sort(),[2,3]);
  assert.deepEqual(audit(slots,['a'],{isSupply:true,supplySessions:[2]}).pendingSessions.map(s=>s.sessionNumber),[2]);
  assert.equal(client.collectPendingRows(cls(slots),role,now).length,2);
});
test('final and checkpoint already filled are not permanently flagged for verification', () => {
  for (const number of [4,14]) {
    assert.equal(audit([slot(number,3,[row('a','Điểm Demo')])]).commentStatus.state,'done');
    assert.equal(audit([slot(number,3,[row('a')])]).pendingSessions[0].missingCount,1);
  }
});
test('absent learner is skipped in ordinary lesson but required at checkpoint', () => {
  assert.equal(audit([slot(1,3,[row('a','','ABSENT')])]).commentStatus.state,'done');
  assert.equal(audit([slot(4,3,[row('a','','ABSENT')])]).pendingSessions[0].missingCount,1);
});
test('today before class and ongoing class cannot produce missing Fill alert', () => {
  assert.equal(audit([slot(7,-7,[row('a','','UNMARKED')])]).commentStatus.state,'upcoming');
  assert.equal(audit([slot(7,-1,[row('a')])]).commentStatus.state,'ongoing');
});

test('unmarked learner does not hide a genuinely missing comment from an attending learner', () => {
  const result=audit([slot(2,3,[row('a'),row('b','','UNMARKED')])],['a','b']);
  assert.equal(result.pendingSessions[0].missingCount,1);
  assert.equal(result.pendingSessions[0].issues[0].studentId,'a');
});
