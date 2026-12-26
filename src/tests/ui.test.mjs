import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read = file=>readFileSync(new URL('../../'+file,import.meta.url),'utf8');
const html=read('index.html');
test('Mỗi nút điều hướng có đúng một trang và không có ID trùng',()=>{
  const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length);
  const nav=[...html.matchAll(/data-tab="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(nav.length,9);
  assert.ok(nav.every(id=>ids.includes(id)));
  assert.ok(html.includes('v'+JSON.parse(read('manifest.json')).version));
});
test('Sidebar, chế độ chỉ icon và Dock dùng cùng nút điều hướng và lưu lựa chọn', async () => {
  const { initNavigation } = await import('../../js/layout.js');
  const nodes = new Map();
  const values = new Map([['hub-compact', '1']]);
  const label = { textContent: 'Tổng quan' };
  const makeNode = id => ({
    id, hidden: false,
    attributes: {},
    setAttribute(key, value) { this.attributes[key] = value; },
    addEventListener(event, handler) { this[event] = handler; },
    focus() { this.focused = true; },
    before(node) { node.parent = 'hub-sidebar'; },
    append(node) { node.parent = this.id; },
    querySelectorAll() { return [button]; }
  });
  const button = { ...makeNode('dashboard'), querySelector() { return label; } };
  for (const id of ['hub-sidebar', 'hub-navigation', 'compact-nav', 'nav-open', 'hub-dock', 'nav-dock-mode', 'nav-sidebar-mode']) {
    nodes.set(id, makeNode(id));
  }
  globalThis.document = { body: { dataset: {} }, getElementById: id => nodes.get(id) };
  globalThis.localStorage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  initNavigation();
  const get = id => nodes.get(id);
  assert.equal(document.body.dataset.navMode, 'compact');
  assert.equal(get('hub-sidebar').hidden, false);
  assert.equal(get('nav-open').hidden, false);
  get('nav-open').click();
  assert.equal(get('hub-sidebar').hidden, false);
  assert.equal(get('compact-nav').focused, true);
  get('nav-dock-mode').click();
  assert.equal(get('hub-navigation').parent, 'hub-dock');
  assert.equal(get('hub-dock').hidden, false);
  assert.equal(get('hub-sidebar').hidden, true);
  assert.equal(get('nav-open').hidden, true);
  assert.equal(values.get('hub-nav-mode'), 'dock');
  assert.equal(button.attributes['aria-label'], 'Tổng quan');
  get('nav-sidebar-mode').click();
  assert.equal(get('hub-navigation').parent, 'hub-sidebar');
  assert.equal(get('hub-dock').hidden, true);
  assert.equal(get('hub-sidebar').hidden, false);
  get('compact-nav').click();
  assert.equal(get('nav-open').focused, true);
  assert.equal(values.get('hub-nav-mode'), 'compact');
  values.set('hub-nav-mode', 'hidden');
  initNavigation();
  assert.equal(document.body.dataset.navMode, 'compact');
  assert.equal(get('hub-navigation').parent, 'hub-sidebar');
});

test('Gom 30 lần nhập, lưu khi rời trang và không ghi trùng sau khi đã lưu',()=>{
  const source=read('js/tabs/students.js');
  const log=[];
  const sandbox={
    currentClass:{classCode:'A',teacherKey:'T'},currentSession:{sessionNumber:6},
    currentStudents:[{id:'a',note:''}],currentSummary:'',currentDraftStatus:null,currentSavedAt:null,
    currentCheckpointAreas:[],currentCheckpointGradingConfig:null,currentFinalBundle:null,
    currentFinalGradingConfig:null,currentStudentLetterTemplate:null,
    document:{getElementById:()=>null},localStorage:{setItem:(key,value)=>log.push([key,JSON.parse(value)])},
    updateDraftBannerUI(){},setTimeout,clearTimeout
  };
  vm.runInNewContext(source.slice(source.indexOf('function getDraftKey'),source.indexOf('export function syncStudentStatusesToDraft')).replaceAll('export function','function'),sandbox);
  for(let i=0;i<30;i++) {
    sandbox.currentStudents[0].note+='a';
    sandbox.scheduleDraft();
  }
  assert.equal(log.length,0);
  sandbox.flushDraft();
  sandbox.flushDraft();
  assert.equal(log.length,2);
  assert.match(log[0][0],/T:A_6$/);
  assert.equal(log[0][1].students[0].note.length,30);
});
test('Zalo chỉ kế thừa buổi của đúng lớp LEC',()=>{
  const src=read('js/tabs/students.js');
  const context={currentClass:{isLec:true},currentSession:{sessionNumber:6},isOwnLec:c=>c.isLec,isClassExpired:()=>false,getCurrentClassCode:()=> 'A'};
  vm.runInNewContext(src.slice(src.indexOf('function activeReportContext'),src.indexOf('export function setSelectedClassAndSession')),context);
  assert.equal(context.activeReportContext().sessionNumber,6);
  context.currentClass={isSupply:true};
  assert.equal(context.activeReportContext(),null);
});

test('Khôi phục workspace mọi buổi đã mở, kể cả ngoài buổi Supply', () => {
  const src = read('js/tabs/students.js');
  const context = { isClassExpired: cls => Boolean(cls.expired) };
  vm.runInNewContext(src.slice(src.indexOf('function isWorkspaceExpired'), src.indexOf('export async function initStudentsTab')), context);
  const supply = { isSupply: true, supplySessions: [3] };
  assert.equal(context.isWorkspaceExpired(supply, { sessionNumber: 1, isAvailable: true }), false);
  assert.equal(context.isWorkspaceExpired({ roleResolved: false }, { sessionNumber: 1, isAvailable: true }), false);
  assert.equal(context.isWorkspaceExpired(supply, { sessionNumber: 4, isAvailable: false }), true);
  assert.equal(context.isWorkspaceExpired({ ...supply, expired: true }, { isAvailable: true }), true);
});

test('Cấu hình tinh gọn Profile Card & Welcome Overlay không còn ô mật khẩu / URL / giới thiệu ngắn', () => {
  assert.ok(html.includes('id="welcome-overlay"'));
  assert.ok(html.includes('id="btn-welcome-connect"'));
  assert.ok(html.includes('id="btn-welcome-skip"'));
  assert.ok(html.includes('id="cfg-account-card"'));
  assert.ok(html.includes('id="btn-edit-teacher-name"'));
  assert.ok(!html.includes('id="cfg-lms-url"'));
  assert.ok(!html.includes('id="cfg-lms-pass"'));
  assert.ok(!html.includes('id="cfg-teacher-intro"'));
});
