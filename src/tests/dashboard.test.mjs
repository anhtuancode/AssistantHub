import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.document = { addEventListener() {} };
globalThis.localStorage = { getItem() { return null; } };
const { buildDashboard } = await import('../../js/tabs/dashboard.js');
test('Dashboard follows actual slot dates and excludes the other teacher and expired supply slots', () => {
  const now = Date.parse('2026-12-18T08:00:00+07:00');
  const startMs = Date.parse('2026-12-18T18:00:00+07:00');
  const own = { id:'a', classCode:'ROB-A', isLec:true, roleResolved:true, otherSupplySessions:[3] };
  const supply = { id:'b', classCode:'ROB-B', isSupply:true, activeSupplySessions:[2] };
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
import {prepareHistory} from '../../js/tabs/progress.js';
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
  assert.match(elements['dash-week'].innerHTML,/ROB-a/);
  assert.match(elements['dash-week'].innerHTML,/ROB-b/);
  for(const view of ['day','month','week']){
    await elements['tab-dashboard'].click({target:{closest:s=>s.includes('data-view')?{dataset:{view}}:null}});
    assert.equal(elements['dash-week'].className,'dash-week cal-'+view);
  }
  await elements['tab-dashboard'].click({target:{closest:s=>s==='[data-class]'?{dataset:{class:'a'}}:null}});
  assert.deepEqual(nav,['tab-classes',{classId:'a'}]);
  assert.equal(calls.length,1);
});
