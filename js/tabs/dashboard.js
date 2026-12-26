import { dayKey, showCalendar, navigateCalendar } from './calendar.js';
import { apiRequest, getCachedClasses, getCachedSessionsBatch, CACHE_TTL_MS, CLASSES_CACHE_KEY, SESSIONS_CACHE_KEY } from '../services/apiBridge.js';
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
    if (role.role === 'UNKNOWN' || (role.role === 'SUPPLY' && !role.sessions.length)) {
      if (sessions?.length) incomplete++;
      continue;
    }
    const otherSupply = new Set((cls.otherSupplySessions || []).map(Number));
    for (const session of sessions || []) {
      if (session.taughtByOtherSupply) otherSupply.add(Number(session.sessionNumber));
    }
    const ownsSession = n => Number.isInteger(n) && n > 0 && !otherSupply.has(n) &&
      (role.role !== 'SUPPLY' || role.sessions.includes(n));
    const inWindow = item => {
      const end = Number.isFinite(item.endMs) ? item.endMs : Number.isFinite(item.deadlineMs) ? item.deadlineMs - dayMs : null;
      return end !== null && end <= now && end >= now - 7 * dayMs && item.missingCount > 0;
    };
    const dueBySession = new Map();
    for (const item of cls.pendingSessions || []) {
      if (ownsSession(Number(item.sessionNumber)) && inWindow(item)) dueBySession.set(Number(item.sessionNumber), item);
    }
    for (const item of sessions || []) {
      const number = Number(item.sessionNumber);
      if (!ownsSession(number) || item.taughtByOtherSupply) continue;
      if (Array.isArray(cls.pendingSessions) && Number(cls.syncedAt) > 0 && Number(item.commentCheckedAt || 0) < Number(cls.syncedAt)) continue;
      if (item.isCompleted === true) {
        if (Number(item.commentCheckedAt) >= Number(cls.syncedAt || 0) && Number(item.commentCheckedAt) > 0) dueBySession.delete(number);
        continue;
      }
      if (inWindow(item)) dueBySession.set(number, item);
    }
    const status = getEffectiveClassCommentStatus(cls, now);
    if (status.needsComment && inWindow(status) && ownsSession(Number(status.sessionNumber)) && !dueBySession.has(Number(status.sessionNumber)) && !(sessions || []).some(item => Number(item.sessionNumber) === Number(status.sessionNumber) && item.isCompleted === true && Number(item.commentCheckedAt) >= Number(cls.syncedAt || 0) && Number(item.commentCheckedAt) > 0)) {
      dueBySession.set(Number(status.sessionNumber), status);
    }
    for (const [number, item] of dueBySession) {
      const deadline = item.deadlineMs || (item.endMs ? item.endMs + dayMs : null);
      const details = [item.missingCount ? item.missingCount + ' thiếu NX' : ''].filter(Boolean);
      const overdue = deadline != null && deadline <= now;
      pending++;
      tasks.push({ classId: id(cls), number, title: code(cls) + ' · B' + number, detail: deadlineText(deadline, now) + ' · ' + (details.join(' · ') || 'Cần kiểm tra'), tab: 'tab-classes', urgent: overdue, deadline });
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
      if (!ownsSession(n)) continue;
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
  tasks.sort((a,b) => Number(!!b.urgent)-Number(!!a.urgent) || (a.deadline || Infinity) - (b.deadline || Infinity));
  milestones.sort((a,b) => a.start-b.start);
  return { lessons: lessons.sort((a,b)=>a.start-b.start), days, tasks, milestones, total: classes.length, lec, supply, unknown, pending, tp, fp, incomplete };
}

function deadlineText(deadline, now = Date.now()) {
  if (!Number.isFinite(deadline) || deadline <= 0) return 'Chưa rõ hạn';
  const delta = deadline - now;
  const minutes = Math.max(1, Math.ceil(Math.abs(delta) / 60000));
  const hours = Math.floor(minutes / 60);
  const duration = hours >= 24 ? Math.floor(hours / 24) + ' ngày ' + hours % 24 + ' giờ'
    : hours ? hours + ' giờ ' + minutes % 60 + ' phút' : minutes + ' phút';
  return (delta > 0 ? 'Còn ' : 'Quá hạn ') + duration;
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
    activeTasks = [];
    for (const key of ['tp', 'fp']) {
      const badge = document.getElementById('sidebar-' + key + '-badge');
      if (badge) { badge.textContent = ''; badge.style.display = 'none'; }
    }
    showCalendar([],esc);
    for (const name of ['today','tasks','week','milestones']) document.getElementById('dash-'+name).innerHTML = empty('Chờ dữ liệu LMS.');
    return;
  }
  const classes = cached.classes;
  const history = await loadTpHistory();
  const classIds = classes.map(id);
  const cachedSessions = await getCachedSessionsBatch(classIds, Infinity, cached.teacherKey);
  const verifiedCache = await getCachedClasses(Infinity);
  if (request !== revision || !verifiedCache || verifiedCache.teacherKey !== cached.teacherKey || verifiedCache.updatedAt !== cached.updatedAt) return;
  const entries = [...cachedSessions];
  const local = new Map(entries.filter(([, entry]) => entry.sessions.length).map(([key, entry]) => [key, entry.sessions]));
  const stale = entries.filter(([, entry]) => now - entry.updatedAt >= CACHE_TTL_MS).length;
  const missingOrStale = classIds.filter(key => !local.has(key) || now - cachedSessions.get(key).updatedAt >= CACHE_TTL_MS);
  paint(buildDashboard(classes, local, history, now), cached, stale, now);
  if (!missingOrStale.length) return;
  const batch = await apiRequest('/api/automation/classes/read', { method: 'POST', body: JSON.stringify({ ids: missingOrStale, partial: true }) });
  if (request !== revision) return;
  const current = await getCachedClasses(Infinity);
  if (request !== revision || !current || current.teacherKey !== cached.teacherKey || current.updatedAt !== cached.updatedAt) return;
  if (batch.success) {
    const sessions = new Map([...local, ...(batch.sessions || new Map())]);
    const stillStale = new Set(batch.staleIds || []);
    for (const key of missingOrStale) {
      if (local.has(key) && !batch.sessions?.has(key)) stillStale.add(key);
    }
    paint(buildDashboard(classes, sessions, history, Date.now()), cached, stillStale.size, Date.now());
  }
}

function paint(data, cached, staleCount, now) {
  const next = JSON.stringify([cached.teacherKey,cached.updatedAt,data,staleCount,now - cached.updatedAt >= 300000]);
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
  const partial = data.incomplete || staleCount || now - cached.updatedAt >= 300000;
  const count = value => value;
  document.getElementById('dash-metrics').innerHTML =
    metric('Tổng lớp', data.total, data.lec + ' LEC · ' + data.supply + ' Supply' + (data.unknown ? ' · ' + data.unknown + ' chưa rõ' : ''), 'tab-classes', 'blue') +
    metric('Lịch dạy hôm nay', count(data.days[0].lessons.length), 'Buổi theo lịch cá nhân', 'tab-classes', 'amber') +
    metric('Cần nhận xét', count(data.pending), 'Buổi cần kiểm tra', 'tab-classes', 'red') +
    metric('Teacher Point', count(data.tp), 'Buổi chưa gửi', 'tab-teacher-point', 'amber') +
    metric('Sản phẩm cuối khóa', count(data.fp), 'Lớp từ buổi 10', 'tab-final-project', 'blue');
  document.getElementById('dash-today').innerHTML = data.days[0].lessons.map(lessonRow).join('') || empty(partial ? 'Chưa xác minh đầy đủ lịch hôm nay.' : 'Hôm nay không có lịch dạy.');
  document.getElementById('dash-tasks').innerHTML = data.tasks.map((t,i) => '<button data-task="'+i+'" class="dash-task" data-dash-tab="' + t.tab + '"><span><strong>' + esc(t.title) + '</strong><small>' + esc(t.detail) + '</small></span><span>→</span></button>').join('') || empty(data.incomplete || staleCount || now - cached.updatedAt >= 300000 ? 'Chưa xác minh đầy đủ công việc từ LMS.' : 'Chưa phát hiện công việc thiếu trong dữ liệu LMS vừa kiểm tra.');

  document.getElementById('dash-milestones').innerHTML = data.milestones.slice(0,8).map(l => '<button data-class="' + esc(l.classId) + '" data-session="' + l.number + '" class="dash-lesson"><span class="dash-time">' + esc(dateLabel(l.start)) + '</span><div><strong>' + esc(l.code) + '</strong><p>Buổi ' + l.number + ' · ' + esc(l.time) + '</p></div><span class="tag tag-blue">' + esc(l.kind) + '</span></button>').join('') || empty('Chưa có mốc sắp tới trong lịch đã tải.');
  activeTasks=data.tasks;
  signature=next;
}

let activeTasks=[];
let lastAttempt = 0;
function updateDashboard() {
  if (!document.getElementById('tab-dashboard').classList.contains('active') || document.hidden) return;
  clearTimeout(timer);
  timer=setTimeout(()=>{ return render().catch(()=>{
    signature="";
    document.getElementById('dash-status').textContent='Không đọc được lịch LMS. Hệ thống sẽ tự thử lại.';
  }); },120);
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
      if (area === 'local' && Object.keys(changes).some(k => k === CLASSES_CACHE_KEY || k.startsWith(SESSIONS_CACHE_KEY) || k === 'mindx_tp_submitted_history' || k === 'mindx_lms_jwt_session')) update();
    });
    window.addEventListener('mindx-class-expiry', update);
    window.addEventListener('mindx-comments-saved', update);
    window.addEventListener('mindx-class-role-changed', update);
  }
  updateDashboard();
}
