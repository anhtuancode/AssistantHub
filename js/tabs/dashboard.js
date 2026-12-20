import { dayKey, showCalendar, navigateCalendar } from './calendar.js';
import { apiRequest, getCachedClasses, getCachedSessions, CLASSES_CACHE_KEY, SESSIONS_CACHE_KEY } from '../services/apiBridge.js';
import { isOwnLec, getClassDisplayRole } from '../services/classVisibility.js';
import { getEffectiveClassCommentStatus, handleSyncClasses } from './classes.js';
import { checkTeacherPointEligibility, findEligibleOrMissedRobSessions, loadTpHistory } from './teacherPoint.js';
import { analyzeClassSessionProgress, extractC4KCourseCode } from '../services/googleSheetsClient.js';
import { isCheckpointSession } from './students.js';

const dayMs = 86400000;

const dateLabel = time => new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'short', day: '2-digit', month: '2-digit' }).format(time);
const code = cls => cls.classCode || cls.code || cls.title || '';
const id = cls => cls.classId || cls.id || cls.link || code(cls);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let bound = false;
let revision = 0;
let signature = '';
let timer;

export function buildDashboard(classes, sessionsByClass, history, now = Date.now()) {
  const days = Array.from({ length: 7 }, (_, i) => ({ key: dayKey(now + i * dayMs), label: dateLabel(now + i * dayMs), lessons: [] }));
  const tasks = [];
  const milestones = [], lessons = [];
  let lec = 0, supply = 0, unknown = 0, pending = 0, tp = 0, fp = 0, incomplete = 0;
  for (const cls of classes) {
    const own = isOwnLec(cls);
    const role = getClassDisplayRole(cls);
    if (role.role === 'LEC') lec++;
    else if (role.role === 'SUPPLY') supply++;
    else unknown++;
    const sessions = sessionsByClass.get(id(cls));
    if (!sessions?.length) incomplete++;
    if (role.role === 'UNKNOWN') continue;
    const status = getEffectiveClassCommentStatus(cls, now);
    if (status.needsComment && (role.role !== 'SUPPLY' || role.sessions.includes(Number(status.sessionNumber)))) {
      pending++;
      tasks.push({ classId:id(cls), number:status.sessionNumber, title: code(cls), detail: status.badgeText, tab: 'tab-classes', urgent: status.state === 'overdue' });
    }
    if (!sessions?.length) continue;
    if (own) {
      const due = findEligibleOrMissedRobSessions(sessions, code(cls), history).filter(s => !s.tpHistory?.sentCount);
      for (const item of due) {
        tp++;
        tasks.push({ number:item.sessionNumber, title: code(cls), detail: 'Teacher Point · Buổi ' + item.sessionNumber, tab: 'tab-teacher-point' });
      }
      if (extractC4KCourseCode(cls) && analyzeClassSessionProgress(cls, sessions, 10).isAtLeast10) {
        fp++;
        tasks.push({ title: code(cls), detail: 'Kiểm tra sản phẩm cuối khóa', tab: 'tab-final-project' });
      }
    }
    for (const session of sessions) {
      const n = Number(session.sessionNumber);
      if (role.role === 'SUPPLY' ? !role.sessions.includes(n) : session.taughtByOtherSupply || cls.otherSupplySessions?.includes(n)) continue;
      if (!Number.isFinite(session.startMs) || session.startMs <= 0) continue;
      const day = days.find(d => d.key === dayKey(session.startMs));
      const tags = [];
      if (isCheckpointSession(code(cls), n, cls.courseName)) tags.push('Checkpoint');
      if (checkTeacherPointEligibility(cls,session).eligible) tags.push('Teacher Point');
      if (n === Number(cls.numberOfSessions || 14)) tags.push('Demo');
      const lesson = { classId: id(cls), slotId: session.slotId, end: session.endMs, tags, code: code(cls), course: cls.courseName || '', number: n, supply: role.role === 'SUPPLY', time: session.timeRangeText || 'Chưa rõ giờ', start: session.startMs };
      lessons.push(lesson);
      if (day) day.lessons.push(lesson);
      if (session.startMs >= now && (n === Number(cls.numberOfSessions || 14) || isCheckpointSession(code(cls), n, cls.courseName))) {
        milestones.push({ ...lesson, kind: n === Number(cls.numberOfSessions || 14) ? 'Demo cuối khóa' : 'Checkpoint' });
      }
    }
  }
  days.forEach(d => d.lessons.sort((a,b) => a.start-b.start));
  tasks.sort((a,b) => Number(!!b.urgent)-Number(!!a.urgent));
  milestones.sort((a,b) => a.start-b.start);
  return { lessons: lessons.sort((a,b)=>a.start-b.start), days, tasks, milestones, total: classes.length, lec, supply, unknown, pending, tp, fp, incomplete };
}

function metric(label, value, detail, tab, tone) {
  return '<button class="dash-metric card" data-dash-tab="' + tab + '"><span class="dash-metric-label">' + esc(label) + '</span><strong class="dash-value ' + tone + '">' + esc(value) + '</strong><span class="dash-muted">' + esc(detail) + '</span></button>';
}
function lessonRow(l) {
  return '<button data-class="' + esc(l.classId) + '" data-session="' + l.number + '" class="dash-lesson"><span class="dash-time">' + esc(l.time) + '</span><div><strong>' + esc(l.code) + '</strong><p>Buổi ' + l.number + ' · ' + esc(l.course) + '</p></div><span class="tag ' + (l.supply ? 'tag-amber' : 'tag-blue') + '">' + (l.supply ? 'Supply' : 'LEC') + '</span></button>';
}
const empty = text => '<p class="dash-empty">' + esc(text) + '</p>';

async function render() {
  const request = ++revision;
  const now = Date.now();
  const cached = await getCachedClasses(Infinity);
  if (request !== revision) return;
  document.getElementById('dash-date').textContent = new Date(now).toLocaleDateString('vi-VN',{dateStyle:'full',timeZone:'Asia/Ho_Chi_Minh'});
  if (document.visibilityState !== 'hidden' && (!cached || now-cached.updatedAt>=300000) && now-lastAttempt>=60000) {
    lastAttempt=now;
    handleSyncClasses({silent:true}).then(updateDashboard);
  }
  if (!cached) {
    if (request !== revision) return;
    document.getElementById('dash-status').textContent = 'Đang chờ LMS tự cập nhật. Nếu chưa đăng nhập, hãy mở Cấu hình.';
    document.getElementById('dash-metrics').innerHTML = metric('Tổng lớp', '—', 'Chưa đồng bộ', 'tab-classes', '') + metric('Lịch dạy hôm nay', '—', 'Chưa đồng bộ', 'tab-classes', '') + metric('Nhận xét', '—', 'Chưa đồng bộ', 'tab-classes', '') + metric('Teacher Point', '—', 'Chưa đồng bộ', 'tab-teacher-point', '') + metric('Sản phẩm cuối khóa', '—', 'Chưa đồng bộ', 'tab-final-project', '');
    signature='';
    showCalendar([],esc);
    for (const name of ['today','tasks','week','milestones']) document.getElementById('dash-'+name).innerHTML = empty('Chờ dữ liệu LMS.');
    return;
  }
  const classes = cached.classes;
  const history = await loadTpHistory();
  const cachedSessions = await Promise.all(classes.map(async cls => [id(cls), await getCachedSessions(id(cls), Infinity)]));
  if (request !== revision) return;
  const local = new Map(cachedSessions.filter(([, entry]) => entry?.sessions?.length).map(([key, entry]) => [key, entry.sessions]));
  const stale = cachedSessions.filter(([, entry]) => entry && now - entry.updatedAt >= 30 * 60000).length;
  paint(buildDashboard(classes, local, history, now), cached, stale, now);
  const batch = await apiRequest('/api/automation/classes/read', {method:'POST',body:JSON.stringify({ids:classes.map(id),partial:true})});
  if (request !== revision) return;
  const current = await getCachedClasses(Infinity);
  if (request !== revision || !current || current.teacherKey !== cached.teacherKey || current.updatedAt !== cached.updatedAt) return;
  if (batch.success) {
    const sessions = new Map([...local, ...(batch.sessions || new Map())]);
    paint(buildDashboard(classes, sessions, history, Date.now()), cached, batch.staleIds?.length || 0, Date.now());
  }
}

function paint(data, cached, staleCount, now) {
  const next = JSON.stringify([cached.teacherKey,cached.updatedAt,data,staleCount]);
  if (signature === next) return;
  showCalendar(data.lessons,esc);
  for (const [key,n] of [['tp',data.tp],['fp',data.fp]]) {
    const badge=document.getElementById('sidebar-'+key+'-badge');
    if (badge) {
      badge.textContent=String(n);
      badge.style.display=n?'inline-block':'none';
    }
  }
  const stamp = new Date(cached.updatedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
  document.getElementById('dash-status').textContent = 'Đồng bộ lúc ' + stamp +
    (now - cached.updatedAt >= 300000 || staleCount ? ' · Đang dùng dữ liệu đã lưu' : '') +
    (data.incomplete ? ' · ' + data.incomplete + ' lớp đang chờ lịch buổi' : '') +
    (data.unknown ? ' · ' + data.unknown + ' lớp chưa xác định lịch dạy cá nhân' : '');
  document.getElementById('dash-metrics').innerHTML =
    metric('Tổng lớp', data.total, 'Lớp đang lưu', 'tab-classes', 'blue') +
    metric('Lịch dạy hôm nay', data.days[0].lessons.length, 'Buổi theo lịch cá nhân', 'tab-classes', 'amber') +
    metric('Cần nhận xét', data.pending, 'Lớp được ưu tiên fill', 'tab-classes', 'red') +
    metric('Teacher Point', data.incomplete ? '≥ ' + data.tp : data.tp, 'Buổi chưa gửi', 'tab-teacher-point', 'amber') +
    metric('Sản phẩm cuối khóa', data.incomplete ? '≥ ' + data.fp : data.fp, 'Lớp từ buổi 10', 'tab-final-project', 'blue');
  document.getElementById('dash-today').innerHTML = data.days[0].lessons.map(lessonRow).join('') || empty(data.incomplete ? 'Đang chờ lịch đầy đủ.' : 'Hôm nay không có lịch dạy.');
  document.getElementById('dash-tasks').innerHTML = data.tasks.map((t,i) => '<button data-task="'+i+'" class="dash-task" data-dash-tab="' + t.tab + '"><span><strong>' + esc(t.title) + '</strong><small>' + esc(t.detail) + '</small></span><span>→</span></button>').join('') || empty(data.incomplete ? 'Đang chờ dữ liệu công việc.' : 'Bạn đã hoàn thành các công việc hiện tại.');

  document.getElementById('dash-milestones').innerHTML = data.milestones.slice(0,8).map(l => '<button data-class="' + esc(l.classId) + '" data-session="' + l.number + '" class="dash-lesson"><span class="dash-time">' + esc(dateLabel(l.start)) + '</span><div><strong>' + esc(l.code) + '</strong><p>Buổi ' + l.number + ' · ' + esc(l.time) + '</p></div><span class="tag tag-blue">' + esc(l.kind) + '</span></button>').join('') || empty('Chưa có mốc sắp tới trong lịch đã tải.');
  activeTasks=data.tasks;
  signature=next;
}

let activeTasks=[];
let lastAttempt = 0;
function updateDashboard() {
  if (!document.getElementById('tab-dashboard').classList.contains('active') || document.hidden) return;
  clearTimeout(timer);
  timer=setTimeout(()=>render().catch(()=>{
    signature="";
    document.getElementById('dash-status').textContent='Không đọc được lịch LMS. Hệ thống sẽ tự thử lại.';
  }),120);
}

export function initDashboard(switchTab) {
  const root = document.getElementById('tab-dashboard');
  if (!root) return;
  document.getElementById('dash-date').textContent = new Date().toLocaleDateString('vi-VN', {weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Ho_Chi_Minh'});
  const name = localStorage.getItem('mindx_teacher_name');
  document.getElementById('dash-greeting').textContent = 'Xin chào, ' + (name || 'giáo viên') + '!';
  if (!bound) {
    bound = true;
    root.addEventListener('click', async event => {
      const target = event.target.closest('[data-dash-tab]');
      if (target) {
        const task=activeTasks[target.dataset.task];
        switchTab(target.dataset.dashTab,task?{classId:task.classId,number:task.number,code:task.title}:null);
      }
      const button = event.target.closest('[data-view],[data-move]');
      if (button) navigateCalendar(button,esc);
      const entry = event.target.closest('[data-class]');
      if (entry) switchTab('tab-classes',{classId:entry.dataset.class, ...(entry.dataset.session ? {number:Number(entry.dataset.session)} : {})});
    });
    const update = updateDashboard;
    setInterval(update,60000);
    document.addEventListener('visibilitychange',update);
    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area === 'local' && Object.keys(changes).some(k => k === CLASSES_CACHE_KEY || k.startsWith(SESSIONS_CACHE_KEY) || k === 'mindx_tp_submitted_history')) update();
    });
    window.addEventListener('mindx-class-expiry', update);
    window.addEventListener('mindx-comments-saved', update);
    window.addEventListener('mindx-class-role-changed', update);
  }
  updateDashboard();
}
