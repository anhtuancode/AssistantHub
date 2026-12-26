import test from 'node:test';
import assert from 'node:assert/strict';
import client from '../../extension/lmsApiClient.js';
import '../../extension/weeklyReport.js';

const report = globalThis.weeklyReport;
const day = 86400000;
const monday = Date.parse('2026-12-21T08:00:00+07:00');
const finish = Date.parse('2026-12-13T20:00:00+07:00');
const last = { index: 14, date: '2026-12-13', endTime: new Date(finish).toISOString() };
const cls = { status: 'FINISHED', name: 'PVT-ROB-ARMA25', numberOfSessions: 14, slots: [last],
  endDate: '2026-12-30T00:00:00Z' };

test('Chỉ lớp FINISHED hết hạn sau 168 giờ tính từ demo', () => {
  for (const status of ['RUNNING', 'FINISHED']) {
    const item = { ...cls, status };
    assert.equal(client.resolveClassFinishTimeMs(item), finish);
    assert.ok(client.isCurrentClass(item, finish + 7 * day - 1));
    assert.equal(client.isCurrentClass(item, finish + 7 * day), status === "RUNNING");
  }
  assert.ok(client.isCurrentClass({ status: 'RUNNING', startDate: '2027-01-01' }, monday));
  assert.ok(client.isCurrentClass({ status: 'FINISHED' }, monday));
  assert.ok(client.isCurrentClass({ status: 'RUNNING', slots: [{ ...last, index: 1 }] }, monday));
});

const recentFinish = monday - 2 * day;
const rows = [{ code: cls.name, sessionNumber: 4, endMs: recentFinish, supply: true, done: 1, total: 2 }];
test('Chọn đúng buổi phụ trách, bỏ buổi tương lai và đã đủ, tính vắng ở Checkpoint', () => {
  const attended = { status: 'ATTENDED', student: { id: 's1', fullName: 'Bí mật' } };
  const commented = { ...attended, comment: 'Đã xong' };
  const absent = { status: 'ABSENT', student: { id: 's2' } };
  const recent = { ...last, date: new Date(recentFinish - 2*3600000).toISOString(), endTime: new Date(recentFinish).toISOString() };
  const item = { ...cls, students: [{ student: { id: 's1' } }, { student: { id: 's2' } }], slots: [
    { ...recent, index: 3, studentAttendance: [commented, absent] },
    { ...recent, index: 4, studentAttendance: [commented, absent] },
    { ...recent, index: 5, studentAttendance: [attended, { ...commented, student: { id: 's2' } }] },
    { ...last, index: 6, endTime: '2027-01-01T10:00:00Z', studentAttendance: [attended] }
  ] };
  assert.deepEqual(client.collectPendingRows(item, { isSupply: true, supplySessions: [4] }, monday), rows);
  const lec = client.collectPendingRows(item, { isSupply: false, otherSupplySessions: [4] }, monday);
  assert.deepEqual(lec.map(r => r.sessionNumber), [5]);
  assert.ok(!report.table(lec).includes('Bí mật'));
  assert.deepEqual(client.collectPendingRows(cls, { isSupply: false, otherSupplySessions: [] }, monday), []);
  assert.throws(() => client.collectPendingRows({ ...cls, slots: [{ ...recent, index: 1 }] }, { isSupply: false, otherSupplySessions: [] }, monday));
});

test('Mốc thứ Hai tính theo giờ Việt Nam', () => {
  assert.equal(report.slot(monday - 1), monday - 7 * day);
  assert.equal(report.slot(monday), monday);
  assert.equal(report.slot(monday + 6 * day), monday);
  assert.throws(() => report.message('a@b.com\r\nBcc:x@y.com', 'x'));
});

function setup(t) {
  const db = {}, sends = [], alarms = [];
  const env = { id: 'A', rows, db, sends, alarms, time: monday - 1 };
  t.mock.method(Date, 'now', () => env.time);
  globalThis.chrome = {
    alarms: { create: async (_, a) => alarms.push(a.when), clear: async () => {} },
    storage: { local: { get: async k => ({ [k]: structuredClone(db[k]) }), set: async o => Object.assign(db, structuredClone(o)) } },
    identity: { getAuthToken: async ({ scopes }) => {
      assert.deepEqual(scopes, ['https://www.googleapis.com/auth/gmail.send']);
      return { token: 'mock' };
    } }
  };
  globalThis.lmsApiClient = {
    getStoredAuth: async () => ({ userId: env.id, email: env.email || 'teacher@mindx.net.vn', username: env.username }),
    scanClasses: async ({ report }) => {
      assert.deepEqual(report, { lec: true, supply: true });
      if (env.fail) throw Error('LMS');
      return { success: true, rows: env.rows };
    }
  };
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    sends.push(Buffer.from(JSON.parse(options.body).raw, 'base64url').toString());
    if (env.timeout) throw Error('Timeout');
    if (env.refused) return {ok:false,status:403,json:async()=>({error:{status:'PERMISSION_DENIED'}})};
    return { ok: true };
  });
  return env;
}
test('Lịch mặc định, gửi bù một lần đúng mail MindX, không gửi tuần trống', async t => {
  const e = setup(t);
  await report.wake();
  assert.equal(e.alarms.at(-1), monday);
  assert.equal((await report.request('status')).needsPermission, false);
  assert.equal(e.sends.length, 0);
  e.time = monday + day;
  e.id = 'B';
  await report.wake();
  assert.equal(e.sends.length, 0);
  e.id = 'A';
  await Promise.all([report.wake(),report.wake(),report.wake()]);
  assert.equal(e.sends.length, 1);
  assert.match(e.sends[0], /^To: teacher@mindx\.net\.vn/);
  assert.ok(Buffer.from(e.sends[0].split('\r\n\r\n')[1], 'base64').toString().includes('Dạy thay'));
  e.time += 7 * day;
  e.rows = [];
  await report.wake();
  assert.equal(e.sends.length, 1);
});

test('Không dùng địa chỉ cũ hoặc Gmail cá nhân khi đổi tài khoản', async t => {
  const e = setup(t);
  e.db.mindx_report_v1_A = { enabled: false, email: 'old@example.org' };
  e.db.mindx_lms_config = { email: 'other@mindx.net.vn' };
  e.email = 'private@gmail.com';
  e.username = 'teacher';
  await report.wake();
  e.time = monday;
  await report.wake();
  assert.equal(e.sends.length, 0);
  e.db.mindx_lms_config.email = 'teacher@mindx.edu.vn';
  await report.wake();
  assert.match(e.sends[0], /^To: teacher@mindx\.edu\.vn/);
});

test('Đồng bộ lỗi được thử lại, Gmail mất phản hồi không gửi trùng', async t => {
  const e = setup(t);
  await report.wake();
  e.time = monday;
  e.fail = true;
  await report.wake();
  assert.equal(e.sends.length, 0);
  assert.equal(e.alarms.at(-1), monday + 3600000);
  e.fail = false;
  e.timeout = true;
  await report.wake();
  await report.wake();
  assert.equal(e.sends.length, 1);
});


test('Quét GraphQL đến báo cáo: loại Supply quá hạn dù chưa fill, giữ LEC và Supply mới', async t => {
  globalThis.LMS_GRAPHQL_QUERIES = (await import('../../extension/lmsQueries.js')).default;
  const db = { mindx_lms_jwt_session: { token: 'mock', teacherId: 'T', userId: 'A', profileResolved: true } };
  globalThis.chrome = { storage: { local: {
    get: async () => db, set: async o => Object.assign(db, o)
  } } };
  const fixture = (name, role, at) => {
    const assignment = { teacher: { id: 'T' }, role: { shortName: role } };
    return { name, id: name, numberOfSessions: 1, status: 'FINISHED', teachers: [assignment],
      slots: [{ index: 0, date: new Date(at - 7200000).toISOString(), endTime: new Date(at).toISOString(),
        teachers: [assignment], studentAttendance: [{ status: 'ATTENDED' }] }] };
  };
  const data = [fixture('OLD', 'SUP', monday - 7 * day), fixture('NEW', 'SUP', monday - day),
    fixture('OWN', 'LEC', monday - 2 * day)];
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    assert.equal(JSON.parse(options.body).operationName, 'GetClasses');
    return { ok: true, json: async () => ({ data: { classes: { data } } }) };
  });
  const result = await client.scanClasses({ now: monday, report: { lec: true, supply: true } });
  assert.deepEqual(result.rows.map(r => r.code), ['NEW', 'OWN']);
  assert.deepEqual((await client.scanClasses({ now: monday, report: { lec: true } })).rows.map(r => r.code), ['OWN']);
  const ui = await client.scanClasses({ now: monday });
  assert.deepEqual(ui.classes.map(c => c.classCode), ['NEW', 'OWN']);
  assert.equal(ui.classes[0].classExpiryMs, monday + 6 * day);
});

test('SEMIA15 chỉ phân công ở từng buổi, PTA30 dạy thay lần cuối 20/10', async t => {
  globalThis.LMS_GRAPHQL_QUERIES = (await import('../../extension/lmsQueries.js')).default;
  const db = { mindx_lms_jwt_session: { token: 'mock', teacherId: 'T', userId: 'A', profileResolved: true } };
  globalThis.chrome = { storage: { local: {
    get: async () => db, set: async o => Object.assign(db, o)
  } } };
  const own = { teacher: { id: 'T' }, role: { shortName: 'LEC' } };
  const other = { teacher: { id: 'O' }, role: { shortName: 'LEC' } };
  const semia = { id: 's', name: 'PXL-ROB-SEMIA15', status: 'RUNNING', teachers: [other],
    slots: Array.from({ length: 14 }, (_, index) => ({
      index, date: new Date(Date.UTC(2026,10,2+7*index,11)).toISOString(), teachers: [other], teacherAttendance: index < 6 ? [index ? own : other] : [],
      studentAttendance: [{ status: 'ATTENDED' }]
    })) };
  const pta = { id: 'p', name: 'PVT-C4K-PTA30-HB', status: 'FINISHED', endDate: '2026-12-15T13:30:00Z',
    slots: [6,7].map(index => ({ index, date: '2026-10-' + (index === 6 ? '13' : '20') + 'T11:30:00Z',
      teachers: [{ teacher: { id: 'T' }, role: { shortName: 'SUP' } }], studentAttendance: [] })) };
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { operationName, variables } = JSON.parse(options.body);
    if (operationName === 'GetClassById') return { ok: true, json: async () => ({ data: { classesById: semia } }) };
    assert.equal(operationName, 'GetClasses');
    const data = [pta, { ...semia, slots: semia.slots.map(({ teacherAttendance, ...slot }) => slot) }];
    return { ok: true, json: async () => ({ data: { classes: { data } } }) };
  });
  const now = Date.UTC(2026,11,18);
  const ui = await client.scanClasses({ now });
  assert.deepEqual(ui.classes.map(c => c.classCode), [pta.name, semia.name]);
  assert.equal(ui.classes.find(c => c.classCode === semia.name).isLec, true);
  const summary = await client.scanClasses({ now, report: { lec: true, supply: true } });
  assert.ok(summary.rows.some(row => row.code === semia.name));
  assert.ok(summary.rows.filter(row => row.code === pta.name).every(row => row.unmarked || row.needsVerification));
});

test('Hai mẫu HTML và logo nhúng, không chèn mã từ tên lớp', () => {
  const opts = { now: monday, test: true, name: 'A & B', png: 'AAAA' };
  const rows = [false,true].map(supply => ({ code: '<X>', sessionNumber: 3, endMs: monday-day, supply, done: 2, total: 4 }));
  const html = report.render(rows, opts).html;
  for (const part of ['LEC','Supply','width:50%', 'A &amp; B','&lt;X&gt;']) assert.ok(html.includes(part));
  assert.match(report.render([],opts).html, /Chưa phát hiện buổi thiếu/);
  const mime = Buffer.from(report.message('a@mindx.net.vn',rows,opts),'base64url').toString();
  assert.match(mime,/Content-ID: <logo@meohub>/);
  assert.match(Buffer.from(mime.split('base64\r\n\r\n')[1].split('--meohub')[0],'base64').toString(), /cid:logo@meohub/);
});

test('Gmail từ chối 403, gửi lại sau khắc phục, không lặp khi thành công',async t=>{
  const env=setup(t);
  await report.wake();
  env.time=monday;
  env.refused=true;
  await report.wake();
  env.refused=false;
  env.time+=3600000;
  await report.wake();
  await report.wake();
  assert.equal(env.sends.length,2);
});
