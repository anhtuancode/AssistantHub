import test from 'node:test';
import assert from 'node:assert/strict';
import api from '../../extension/lmsApiClient.js';
import queries from '../../extension/lmsQueries.js';

function setup(t) {
  api.resetContexts();
  globalThis.LMS_GRAPHQL_QUERIES = queries;
  const db = {mindx_lms_jwt_session:{token:'mock',userId:'user',teacherId:'T',profileResolved:true}};
  const area = {get:async()=>db,set:async data=>Object.assign(db,structuredClone(data))};
  globalThis.chrome={storage:{local:area,session:area}};
  const state={db,calls:[],peak:0};
  let active=0;
  t.mock.method(globalThis,'fetch',async (_,options)=>{
    const {operationName,variables:{id}}=JSON.parse(options.body);
    state.calls.push(operationName);
    if(operationName!=='GetClassById') return {ok:true,json:async()=>({data:{}})};
    state.peak=Math.max(++active,state.peak);
    await new Promise(resolve=>setTimeout(resolve,id==='slow'?35:1));
    active--;
    const slots=[{index:0,_id:'slot-'+id,date:'2026-12-10',summary:id,teachers:[{teacher:{id:'T'},role:{shortName:'LEC'}}],studentAttendance:[]}];
    if(state.profile) return {ok:true,json:async()=>({data:{classesById:state.profile}})};
    return {ok:true,json:async()=>({data:{classesById:{id,name:id,status:'RUNNING',slots}}})};
  });
  return state;
}
const conflict={errorCode:'CONTEXT_CHANGED'};
test('Đọc nền tối đa 3 lớp, gộp ID trùng, giữ lớp A',async t=>{
  const s=setup(t);
  await api.selectClassAndScanSessions('A');
  const list=await api.readClassBatch(['B','C','D','E','B']);
  assert.equal(list.length,4);
  assert.equal(s.peak,3);
  assert.equal((await api.getCachedSessionsFromContext({classId:'A'})).sessions[0].summary,'A');
  await assert.rejects(api.getCachedSessionsFromContext({classId:'B'}), conflict);
});
test('Phản hồi cũ đến muộn không ghi đè lớp mới',async t=>{
  setup(t);
  const late=assert.rejects(api.selectClassAndScanSessions('slow'), conflict);
  await api.selectClassAndScanSessions('B');
  await late;
  assert.equal((await api.getCachedSessionsFromContext()).sessions[0].summary,'B');
});
test('Sai lớp hoặc mã buổi bị dừng trước khi lấy dữ liệu học viên', async t=>{
  const s=setup(t);
  await api.selectClassAndScanSessions('A');
  await assert.rejects(api.selectSessionAndReadData(1,{classId:'B'}),conflict);
  await assert.rejects(api.selectSessionAndReadData(1,{classId:'A',slotId:'slot-B'}),conflict);
  assert.deepEqual(s.calls,['GetClassById']);
});
test('Chặn ghi sai lớp, buổi, học viên trùng tên và đổi tài khoản',async t=>{
  const {db,calls}=setup(t);
  db.mindx_lms_active_session_ctx={owner:'user',classId:'A',slotId:'s',sessionNumber:1,
    students:['a','b'].map(studentId=>({studentId,studentName:'Same',studentAttendanceId:studentId}))};
  for(const expected of [{classId:'B'},{slotId:'bad'},{sessionNumber:2}]) {
    await assert.rejects(api.saveSingleComment({expected,studentId:'a'}),conflict);
    await assert.rejects(api.saveSummary({expected,content:'x'}),conflict);
    await assert.rejects(api.saveStudentWork({expected,studentId:'a'}),conflict);
  }
  for(const studentId of ['wrong',null]) await assert.rejects(api.saveSingleComment({studentName:'Same',studentId}),/Không tìm thấy/);
  db.mindx_lms_jwt_session.userId='another';
  await assert.rejects(api.saveSingleComment({studentId:'a'}),conflict);
  assert.deepEqual(calls,[]);
});
test('Danh sách không yêu cầu hồ sơ liên lạc của học viên',()=>{
  for(const q of [queries.GET_CLASSES_QUERY,queries.GET_CLASSES_QUERY_BASE]) {
    const fields=q.split('studentAttendance {')[1].split('teachers {')[0];
    assert.doesNotMatch(fields,/phoneNumber|email|imageUrl|customer|fullName/);
    assert.match(fields,/activeInClass/);
  }
});

test('Lịch đầy đủ tái sử dụng được ngay sau hai truy vấn danh sách', async t => {
  const db={mindx_lms_jwt_session:{token:'mock',userId:'user',teacherId:'T',profileResolved:true}};
  globalThis.chrome={storage:{local:{get:async()=>db,set:async data=>Object.assign(db,data)}}};
  globalThis.LMS_GRAPHQL_QUERIES=queries;
  const calls=[];
  const teacher={teacher:{id:'T'},role:{shortName:'LEC'}};
  const classes=Array.from({length:9},(_,i)=>({
    id:'rob-'+i,name:'ROB-'+i,status:'RUNNING',teachers:[teacher],
    slots:Array.from({length:14},(_,index)=>({
      index,_id:'s'+index,date:new Date(Date.UTC(2026,11,1+index)).toISOString(),
      teachers:[teacher],studentAttendance:[],summary:'s'+index
    }))
  }));
  t.mock.method(globalThis,'fetch',async(_,options)=>{
    const {operationName,variables}=JSON.parse(options.body);
    calls.push(operationName);
    const data=variables.statusIn.includes('RUNNING')?classes:[];
    return {ok:true,json:async()=>({data:{classes:{data}}})};
  });
  const result=await api.scanClasses({now:Date.UTC(2026,11,8)});
  assert.deepEqual(calls,['GetClasses','GetClasses']);
  assert.equal(result.sessionLists.length,9);
  assert.ok(result.sessionLists.every(c=>c.sessions.length===14 && c.sessions[0].slotId==='s0'));
});

test('Hồ sơ trả đúng học viên thuộc phạm vi lớp, giữ nguyên lớp đang mở',async t=>{
  const s=setup(t);
  await api.selectClassAndScanSessions('A');
  const teacher={teacher:{id:'T'},role:{shortName:'LEC'}};
  s.profile={id:'B',name:'ROB-B',status:'RUNNING',teachers:[teacher],slots:[
    {index:0,_id:'s',date:new Date(Date.now()-86400000).toISOString(),teachers:[teacher],studentAttendance:[
      {student:{id:'1'},comment:'Tốt'},{student:{id:'2'},comment:'Riêng'}]}]};
  const read=opts=>api.selectClassAndScanSessions('B',null,{readOnly:true,progress:{teacherKey:'T',slotId:'s',studentId:'1',...opts}});
  const result=await read({});
  assert.deepEqual(result.rows.map(r=>r.comment),['Tốt']);
  assert.equal((await api.getCachedSessionsFromContext()).sessions[0].summary,'A');
  for (const args of [{teacherKey:'X'},{slotId:'x'},{studentId:'x'}]) await assert.rejects(read(args),conflict);
  teacher.role.shortName='SUPPLY';
  assert.deepEqual((await read({})).rows.map(r=>r.comment), ['Tốt']);
  teacher.role = null;
  await assert.rejects(read({}),conflict);
  s.db.mindx_classes_cache = { teacherKey: 'T', classes: [{ classId: 'B', teacherScoped: true }] };
  assert.deepEqual((await read({})).rows.map(r=>r.comment), ['Tốt']);
  const matrix = await read({studentIds:['1','2']});
  assert.deepEqual(matrix.histories.map(h=>[h.studentId,h.rows[0].comment]), [['1','Tốt'],['2','Riêng']]);
  await assert.rejects(read({studentIds:['1','x']}),conflict);
  s.db.mindx_classes_cache.teacherKey = 'X';
  await assert.rejects(read({studentIds:['1','2']}),conflict);
});

test('Phương án phân vai theo cấp lớp, buổi học, và điểm danh khi thiếu role', () => {
  const teacher = { id: 'T' };
  const me = { teacherId: 'T' };
  const now = Date.parse('2026-12-20T12:00:00Z');
  const slots = Array.from({length: 4}, (_, index) => ({
    index, date: new Date(Date.UTC(2026, 11, 1 + index, 8)).toISOString(),
    teachers: [{ teacher, role: null }],
    teacherAttendance: [{ teacher, status: 'ATTENDED' }]
  }));
  const cls = { id: 'roles', status: 'RUNNING', slots };
  const byClass = api.analyzeClassTeacherRole({ ...cls, teachers: [{teacher, role:{shortName:'LEC'}}] }, me, now);
  assert.equal(byClass.roleSource, 'class-assignment');
  const bySlot = api.analyzeClassTeacherRole({ ...cls, slots: slots.map((s, index) => ({
    ...s, teachers: index === 1 ? [{ teacher, role:{shortName:'SUP'} }] : []
  })) }, me, now);
  assert.equal(bySlot.roleSource, 'slot-assignment');
  assert.equal(bySlot.isSupply, true);
  const byAttendance = api.analyzeClassTeacherRole(cls, me, now);
  assert.equal(byAttendance.roleResolved, true);
  assert.equal(byAttendance.roleSource, 'attendance');
  const absent = api.analyzeClassTeacherRole({ ...cls, slots: slots.map(s=>({
    ...s, teacherAttendance:[{teacher, status:'ABSENT'}]
  })) }, me, now);
  assert.equal(absent.roleResolved, false);
});

// Phiên JWT còn hạn phải hoạt động dù người dùng đã đóng tab LMS.
test('Đồng bộ lớp và kiểm tra phiên gọi API trực tiếp, không tìm tab LMS', async t => {
  const s = setup(t);
  s.db.mindx_lms_jwt_session.expMs = Date.now() + 30_000;
  globalThis.chrome.tabs = { query: async () => { assert.fail('JWT còn hạn không cần tìm tab'); } };
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { operationName } = JSON.parse(options.body);
    s.calls.push(operationName);
    const data = operationName === 'GetClasses'
      ? { classes: { data: [], pagination: { total: 0 } } }
      : { users: { findInfoInRoleById: { info: { id: 'T' } } } };
    return { ok: true, json: async () => ({ data }) };
  });
  assert.equal((await api.scanClasses()).success, true);
  assert.equal(await api.checkSession(), true);
  assert.deepEqual(s.calls, ['GetClasses', 'GetClasses', 'FindInfoInRoleById']);
});

test('JWT bị từ chối không được dùng lại hoặc gọi API custom token khi LMS đã đóng', async t => {
  const s = setup(t);
  let tabQueries = 0;
  globalThis.chrome.tabs = { query: async () => { tabQueries++; return []; },
    create: async () => assert.fail('Không được tự mở tab LMS') };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://lms-api.mindx.edu.vn/');
    s.calls.push(JSON.parse(options.body).operationName);
    return { ok: false, status: 401 };
  });
  await assert.rejects(api.checkSession(), { errorCode: 'TOKEN_EXPIRED' });
  assert.equal(tabQueries, 1);
  assert.deepEqual(s.calls, ['FindInfoInRoleById']);
});

test('Chọn buổi từ cache lớp B tự thiết lập đúng ngữ cảnh, không tự báo đổi tài khoản',async t=>{
  setup(t);
  await api.selectClassAndScanSessions('A');
  const result = await api.selectSessionAndReadData(1,{classId:'B',slotId:'slot-B',teacherKey:'T'});
  assert.equal(result.success,true);
  assert.equal(result.sessionNumber,1);
  assert.equal((await api.getCachedSessionsFromContext({classId:'B'})).sessions[0].summary,'B');
  await assert.rejects(api.selectSessionAndReadData(1,{classId:'A',slotId:'slot-A',teacherKey:'other'}),conflict);
});
test('Chuyển buổi chậm từ cache không được ghi đè lựa chọn lớp mới',async t=>{
  setup(t);
  await api.selectClassAndScanSessions('A');
  const late = assert.rejects(api.selectSessionAndReadData(1,{classId:'slow',slotId:'slot-slow',teacherKey:'T'}),conflict);
  await new Promise(resolve=>setTimeout(resolve,5));
  await api.selectClassAndScanSessions('B');
  await late;
  assert.equal((await api.getCachedSessionsFromContext({classId:'B'})).sessions[0].summary,'B');
});
