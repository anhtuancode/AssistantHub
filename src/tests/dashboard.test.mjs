import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.document = { addEventListener() {} };
globalThis.localStorage = { getItem() { return null; } };
const { buildDashboard } = await import('../../js/tabs/dashboard.js');
test('Dashboard follows actual slot dates and excludes the other teacher and unassigned supply slots', () => {
  const now = Date.parse('2026-12-18T08:00:00+07:00');
  const startMs = Date.parse('2026-12-18T18:00:00+07:00');
  const own = { id:'a', classCode:'ROB-A', isLec:true, roleResolved:true, otherSupplySessions:[3] };
  const supply = { id:'b', classCode:'ROB-B', isSupply:true, roleResolved:true, supplySessions:[2] };
  const slot = number => ({ sessionNumber:number, startMs, timeRangeText:'18:00–20:00', isAvailable:false });
  const result = buildDashboard([own,supply], new Map([['a',[slot(1),slot(3)]],['b',[slot(1),slot(2)]]]), {}, now);
  assert.equal(result.lec,1);
  assert.equal(result.supply,1);
  assert.deepEqual(result.days[0].lessons.map(s=>[s.code,s.number]), [['ROB-A',1],['ROB-B',2]]);
  assert.equal(result.days.slice(1).flatMap(d=>d.lessons).length,0);
});
test('Dashboard marks missing session cache and does not invent a weekly schedule', () => {
  const result=buildDashboard([{id:'a',classCode:'ROB-A',roleResolved:true,isLec:true}],new Map(),{},Date.parse('2026-12-18T08:00:00+07:00'));
  assert.equal(result.incomplete,1);
  assert.equal(result.days.flatMap(d=>d.lessons).length,0);
});

import {calendarRange,dayKey,googleLink,calendarFile} from '../../js/tabs/calendar.js';
import {prepareHistory, summarizeHistory, buildHistoryMatrix, clickedOutsidePanel} from '../../js/tabs/progress.js';
test('Tuần bắt đầu thứ Hai, tháng nhuận, ngày giờ Việt Nam',()=>{
  assert.equal(dayKey(calendarRange('2027-01-03','week')[0]),'2026-12-28');
  assert.equal(calendarRange('2028-01-31','month',1).length,29);
  assert.equal(dayKey(Date.parse('2026-12-31T17:00:00Z')),'2027-01-01');
});
test('Xuất giờ UTC và không xuất ghi chú học viên',()=>{
  const l={code:'Lớp A',classId:'a',number:4,tags:['Teacher Point'],start:Date.parse('2026-12-18T18:00:00+07:00'),summary:'private'};
  assert.equal(googleLink(l),'');
  l.end=l.start+7200000;
  assert.equal(new URL(googleLink(l)).searchParams.get('dates'),'20261218T110000Z/20261218T130000Z');
  const file=calendarFile([l]);
  assert.match(file,/DTSTART:20261218T110000Z/);
  assert.doesNotMatch(file,/private/);
});
test('Lịch đánh dấu TP cho LEC và ngày Demo riêng của khóa',()=>{
  const cls={id:'c',classCode:'ROB-C',roleResolved:true,isLec:true,numberOfSessions:12};
  const sessions=[4,12].map(sessionNumber=>({sessionNumber,startMs:Date.now()}));
  const {lessons}=buildDashboard([cls],new Map([['c',sessions]]),{});
  assert.ok(lessons[0].tags.includes('Teacher Point'));
  assert.ok(lessons[1].tags.includes('Demo'));
});
test('Loại câu trùng, tên, email và số điện thoại khỏi trích đoạn AI',()=>{
  const rows=[2,1].map(n=>({sessionNumber:n,start:n,comment:'An học tốt. an@exam.vn 0901234567'}));
  const data=prepareHistory(rows,'Nguyễn An');
  assert.equal(data.timeline[1].repeat,1);
  assert.doesNotMatch(data.input,/An|@|090|Buổi 2/);
  assert.match(data.input,/học tốt/);
});

test('Dashboard tự đọc cache, chỉ tải lịch thiếu và chuyển chế độ không gọi LMS',async t=>{
  const {initDashboard}=await import('../../js/tabs/dashboard.js');
  const api=await import('../../js/services/apiBridge.js');
  const db={}, elements={}, calls=[];
  const lesson={sessionNumber:2,startMs:Date.now(),endMs:Date.now()+3600000,timeRangeText:'18:00–19:00'};
  globalThis.chrome={storage:{local:{get:async()=>db,set:async v=>Object.assign(db,v)}},runtime:{
    sendMessage({type,payload},done){
      calls.push([type,payload.ids]);
      done({success:true,results:[{classId:'b',sessions:[lesson]}]});
    }
  }};
  globalThis.window={addEventListener(){}};
  t.mock.method(globalThis,'setInterval',()=>0);
  document.querySelectorAll=()=>[];
  document.getElementById=id=>elements[id]??={style:{setProperty(){}},classList:{contains:()=>true},addEventListener(k,fn){this[k]=fn;}};
  await api.setCachedClasses(['a','b'].map(id=>({id,classCode:'ROB-'+id,isLec:true,roleResolved:true})),Date.now(),{teacherKey:'T'});
  await api.setCachedSessions('a',[lesson]);
  let nav;
  initDashboard((...args)=>{nav=args;});
  await new Promise(resolve=>setTimeout(resolve,250));
  assert.deepEqual(calls,[['API_READ_CLASSES',['b']]]);
  assert.match(elements['dash-week'].innerHTML,/data-class="a" data-session="2"/);
  assert.match(elements['dash-week'].innerHTML,/ROB-a/);
  assert.match(elements['dash-week'].innerHTML,/ROB-b/);
  for(const view of ['day','month','week']){
    await elements['tab-dashboard'].click({target:{closest:s=>s.includes('data-view')?{dataset:{view}}:null}});
    assert.equal(elements['dash-week'].className,'dash-week cal-'+view);
  }
  await elements['tab-dashboard'].click({target:{closest:s=>s==='[data-class]'?{dataset:{class:'a',session:'2'}}:null}});
  assert.deepEqual(nav,['tab-classes',{classId:'a',number:2}]);
  assert.equal(calls.length,1);
});
test('Hồ sơ tóm tắt, ma trận cả lớp và đóng khi bấm nền', () => {
  const first = { sessionNumber: 1, start: 100, comment: 'Tốt', absent: false };
  const second = { sessionNumber: 2, start: 200, comment: '', absent: true };
  const third = { sessionNumber: 3, start: 300, comment: 'Tiến bộ', absent: false };
  const info = summarizeHistory([first, second, third]);
  assert.deepEqual([info.attended, info.absent, info.comments, info.latest.sessionNumber], [2, 1, 2, 3]);
  const matrix = buildHistoryMatrix(new Map([['a', [third, first]], ['b', [second, third]]]));
  assert.deepEqual(matrix.map(s => s.number), [1, 2, 3]);
  const panel = { getBoundingClientRect: () => ({left:500,right:900,top:0,bottom:800}) };
  assert.equal(clickedOutsidePanel({target: panel, clientX: 30, clientY: 100}, panel), true);
  assert.equal(clickedOutsidePanel({target: panel, clientX: 600, clientY: 100}, panel), false);
  assert.equal(clickedOutsidePanel({target: {}, clientX: 30, clientY: 100}, panel), false);
});

test('Tổng lớp gồm cả lớp chưa rõ vai trò và lịch dùng vai trò đã lưu', () => {
  const now = Date.now();
  const base = { teacherScoped:true, roleResolved:false, statusText:'Running' };
  const classes = [{ ...base, id:'a', lastVerifiedRole:{role:'SUPPLY',sessions:[2],source:'lms'} }, {...base,id:'b'}];
  const sessions = new Map([['a',[{sessionNumber:1,startMs:now},{sessionNumber:2,startMs:now}]],['b',[{sessionNumber:1,startMs:now}]]]);
  const data = buildDashboard(classes,sessions,{},now);
  assert.equal(data.total,2);
  assert.equal(data.unknown,1);
  assert.deepEqual(data.lessons.map(l=>[l.classId,l.number,l.supply]),[['a',2,true]]);
});

test('Lịch cũ vẫn hiển thị khi LMS lỗi, không lẫn cache tài khoản', async () => {
  const api = await import('../../js/services/apiBridge.js');
  const db = {};
  const old = [{sessionNumber:1,startMs:1}];
  globalThis.chrome = { storage:{local:{ get:async()=>db, set:async v=>Object.assign(db,v) }},
    runtime:{ sendMessage(_msg,done){done({success:false,error:'LMS offline'});} } };
  await api.setCachedClasses([{id:'a',teacherScoped:true,statusText:'Running'}],Date.now()-40*60000,{teacherKey:'A'});
  await api.setCachedSessions('a',old,Date.now()-40*60000,{teacherKey:'A'});
  assert.equal(await api.getCachedClasses(),null);
  assert.equal((await api.getCachedClasses(Infinity)).classes.length,1);
  const batch=await api.apiRequest('/api/automation/classes/read',{method:'POST',body:JSON.stringify({ids:['a','b'],partial:true})});
  assert.deepEqual(batch.sessions.get('a'),old);
  assert.deepEqual(batch.staleIds,['a']);
  assert.deepEqual(batch.incompleteIds,['b']);
  await api.setCachedClasses([{id:'a',teacherScoped:true}],Date.now(),{teacherKey:'B'});
  assert.equal(await api.getCachedSessions('a',Infinity),null);
});

test('Đọc lịch nhiều lớp từ cache bằng một lần storage.get, bảo toàn phạm vi tài khoản', async () => {
  const api = await import('../../js/services/apiBridge.js');
  const db = {}, reads = [];
  globalThis.chrome = { storage: { local: {
    get: async keys => { reads.push(keys); return db; },
    set: async values => Object.assign(db, values)
  } } };
  await api.setCachedClasses(['A','B','C'].map(id => ({ id, teacherScoped: true, statusText: 'Running' })), Date.now(), { teacherKey: 'T' });
  await api.setCachedSessions('A', [{ sessionNumber: 1 }]);
  await api.setCachedSessions('B', [{ sessionNumber: 2 }]);
  reads.length = 0;
  const entries = await api.getCachedSessionsBatch(['A','B','A','C'], Infinity, 'T');
  assert.deepEqual([...entries.keys()], ['A','B']);
  assert.equal(reads.length, 1);
  assert.equal(reads[0].length, 4);
  await api.setCachedClasses([], Date.now(), { teacherKey: 'OTHER' });
  assert.equal((await api.getCachedSessionsBatch(['A','B'], Infinity, 'T')).size, 0);
});

test('Dashboard excludes old and attendance-only alerts while keeping recent actual missing comments', () => {
  const now = Date.parse('2026-12-21T04:00:00Z');
  const hour = 3600000;
  const cls = { id:'a', classCode:'ROB-A', isLec:true, roleResolved:true, syncedAt:now,
    pendingSessions:[{sessionNumber:1,endMs:now-192*hour,missingCount:1},{sessionNumber:2,endMs:now-3*hour,unmarkedCount:1},{sessionNumber:3,endMs:now-4*hour,missingCount:1}],
    commentStatus:{state:'pending',sessionNumber:2,deadlineMs:now+21*hour} };
  const slots = [{sessionNumber:1,endMs:now-192*hour,isCompleted:false},{sessionNumber:2,endMs:now-3*hour,isCompleted:false}];
  const result = buildDashboard([cls],new Map([['a',slots]]),{},now);
  const tasks = result.tasks.filter(task => task.tab === 'tab-classes');
  assert.deepEqual(tasks.map(task => task.number), [3]);
  assert.equal(result.pending,1);
});
test('Dashboard keeps newer pending scan over older cached completion', () => {
  const now = Date.parse('2026-12-21T04:00:00Z');
  const cls = {id:'a',classCode:'ROB-A',isLec:true,roleResolved:true,syncedAt:now,
    pendingSessions:[{sessionNumber:1,endMs:now-3600000,missingCount:1}],commentStatus:{state:'pending',sessionNumber:1,endMs:now-3600000}};
  const old = {sessionNumber:1,endMs:now-3600000,isCompleted:true,commentCheckedAt:now-1000};
  assert.equal(buildDashboard([cls],new Map([['a',[old]]]),{},now).pending,1);
  const fresh = {...old,commentCheckedAt:now+1000};
  assert.equal(buildDashboard([cls],new Map([['a',[fresh]]]),{},now+1000).pending,0);
});

test('fresh completed class scan cannot be overwritten by an older cached missing slot',()=>{
  const now=Date.parse('2026-12-21T05:00:00Z');
  const cls={id:'a',classCode:'ROB-A',isLec:true,roleResolved:true,syncedAt:now,pendingSessions:[],
    commentStatus:{state:'done',sessionNumber:1,endMs:now-3600000}};
  const stale={sessionNumber:1,endMs:now-3600000,isCompleted:false,missingCount:1,commentCheckedAt:now-60000};
  assert.equal(buildDashboard([cls],new Map([['a',[stale]]]),{},now).pending,0);
});

test('Lớp chưa xác minh không tạo công việc cần xử lý', () => {
  const now = Date.now();
  const cls = { id:'unknown', classCode:'UNVERIFIED', roleResolved:false };
  const result = buildDashboard([cls], new Map([[cls.id,[{sessionNumber:1,startMs:now}]]]), {}, now);
  assert.equal(result.tasks.length, 0);
});
test('Học viên vắng mặc định điểm Checkpoint và Final bằng 0, giữ nhận xét đã sửa', async () => {
  const { applyAbsentDefaults } = await import('../../js/tabs/students.js');
  const cp = { note:'Giáo viên đã sửa', comment:'Nhận xét riêng' };
  applyAbsentDefaults(cp, true, false);
  assert.equal(cp.checkpointData.totalScore, 0);
  assert.equal(cp.checkpointData.correctCount, 0);
  assert.equal(cp.checkpointData.competencyScore, 0);
  assert.equal(cp.note, 'Giáo viên đã sửa');
  assert.equal(cp.comment, 'Nhận xét riêng');
  const final = {};
  applyAbsentDefaults(final, false, true);
  assert.equal(final.finalData.totalScore, 0);
  assert.match(final.comment, /vắng mặt/);
});

test('Lịch và công việc bỏ buổi do giáo viên khác dạy, kể cả khi cache lớp còn báo thiếu', () => {
  const now = Date.now();
  const cls = { id:'a', classCode:'ROB-A', isLec:true, roleResolved:true,
    otherSupplySessions:['2'], pendingSessions:[
      { sessionNumber:1, endMs:now-3600000, missingCount:1 },
      { sessionNumber:2, endMs:now-3600000, missingCount:1 },
      { sessionNumber:3, endMs:now-3600000, missingCount:1 }
    ] };
  const sessions = [1,2,3].map(sessionNumber => ({
    sessionNumber, startMs:now-7200000, endMs:now-3600000,
    taughtByOtherSupply:sessionNumber===3
  }));
  const data = buildDashboard([cls], new Map([['a', sessions]]), {}, now);
  assert.deepEqual(data.lessons.map(l => l.number), [1]);
  assert.deepEqual(data.tasks.filter(t => t.tab === 'tab-classes').map(t => t.number), [1]);
});
