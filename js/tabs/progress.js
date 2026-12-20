import { apiRequest, getCachedClasses } from '../services/apiBridge.js';
import { canReadClassHistory } from '../services/classVisibility.js';
import { geminiClient } from '../services/geminiClient.js';
import {
  PROGRESS_CRITERIA, progressFingerprint, loadProgressSummary, saveProgressSummary,
  pendingProgressSummary, requestProgressSummary
} from '../services/progressSummary.js';

export function prepareHistory(rows,name) {
  const seen = new Map(), lines=[];
  const names = String(name||'').trim().split(/\s+/).filter(Boolean);
  const pattern = names.length ? new RegExp('(?<![\\p{L}\\p{N}])(?:'+names.map(n=>n.replace(/[.*+?^$\{}()|[\]\\]/g,'\\$&')).join('|')+')(?![\\p{L}\\p{N}])','giu') : null;
  const timeline = [...rows].sort((a,b)=>a.start-b.start).map(row=>{
    const comment = row.comment.trim();
    if (!comment) return row;
    const key = comment.toLocaleLowerCase('vi').replace(/[\s.,!?]+/g,' ').trim();
    if (seen.has(key)) return {...row,repeat:seen.get(key)};
    seen.set(key,row.sessionNumber);
    let text=comment.normalize('NFC').replace(/https?:\/\/\S+|\S+@\S+|(?:\+?\d[\s.-]*){8,}/gi,'[ẩn]');
    if (pattern) text=text.replace(pattern,'[HV]');
    lines.push('Buổi '+row.sessionNumber+' — '+text.slice(0,1200));
    return row;
  });
  return {timeline,input:lines.join('\n')};
}


export function summarizeHistory(rows) {
  const newest = [...rows].sort((a, b) => b.start - a.start);
  return {
    attended: rows.filter(row => !row.absent).length,
    absent: rows.filter(row => row.absent).length,
    comments: rows.filter(row => row.comment).length,
    repeated: rows.filter(row => row.repeat).length,
    latest: newest.find(row => row.comment) || null
  };
}

export function buildHistoryMatrix(histories) {
  const sessions = new Map();
  for (const rows of histories.values()) {
    for (const row of rows) sessions.set(row.sessionNumber, { number: row.sessionNumber, start: row.start });
  }
  return [...sessions.values()].sort((a, b) => a.start - b.start || a.number - b.number);
}

const dateLabel = time => new Date(time).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function clickedOutsidePanel(event, panel) {
  if (event.target !== panel) return false;
  const bounds = panel.getBoundingClientRect();
  return event.clientX < bounds.left || event.clientX > bounds.right ||
    event.clientY < bounds.top || event.clientY > bounds.bottom;
}

export async function openProgress(cls, session, student, config, roster = [student]) {
  const students = roster.filter(s => s?.id && !/^st-\d+$/.test(s.id));
  if (!canReadClassHistory(cls) || session?.isAvailable === false || !session?.slotId || !students.length) return;
  document.querySelector('dialog.student-progress[open]')?.close();
  const classId = cls.classId || cls.id;
  const dialog = document.createElement('dialog');
  dialog.className = 'student-progress';
  dialog.innerHTML = '<header class="history-header"><div><small>HỒ SƠ TIẾN ĐỘ</small><h2></h2><p data-class-title></p></div><form method="dialog"><button class="btn btn-secondary btn-sm" aria-label="Đóng hồ sơ">Đóng</button></form></header><div class="history-toolbar"><button type="button" class="btn btn-secondary btn-xs" data-prev>‹ Trước</button><select class="form-control" aria-label="Chọn học viên"></select><button type="button" class="btn btn-secondary btn-xs" data-next>Sau ›</button><button type="button" class="btn btn-secondary btn-xs" data-matrix>Cả lớp</button></div><p role="status" class="history-status"></p><div class="history-body"></div>';
  document.body.append(dialog);
  const el = selector => dialog.querySelector(selector);
  const body = el('.history-body');
  const status = el('[role=status]');
  const picker = el('select');
  const histories = new Map();
  let currentIndex = Math.max(0, students.findIndex(s => s.id === student?.id));
  let revision = 0;
  let teacherKey;
  let view = 'student';

  const close = () => { if (dialog.open) dialog.close(); };
  for (const event of ['mindx-account-changed', 'mindx-class-expiry', 'mindx-login-success']) window.addEventListener(event, close);
  dialog.addEventListener('click', event => {
    if (clickedOutsidePanel(event, dialog)) close();
  });
  dialog.onclose = () => {
    revision++;
    for (const event of ['mindx-account-changed', 'mindx-class-expiry', 'mindx-login-success']) window.removeEventListener(event, close);
    histories.clear();
    dialog.remove();
  };
  el('[data-class-title]').textContent = cls.classCode || cls.code || '';
  students.forEach((s, index) => {
    const option = element('option', s.name);
    option.value = index;
    picker.append(option);
  });
  dialog.showModal();

  async function allowed() {
    const cached = await getCachedClasses(Infinity);
    if (!teacherKey) teacherKey = cached?.teacherKey;
    return Boolean(teacherKey && cached?.teacherKey === teacherKey &&
      (!cls.teacherKey || cls.teacherKey === teacherKey) &&
      cached.classes.some(c => (c.classId || c.id) === classId && canReadClassHistory(c)));
  }

  async function fetchHistories(ids) {
    if (!await allowed() || !dialog.open) throw Error('Không xác minh được quyền truy cập lớp.');
    const missing = ids.filter(id => !histories.has(id));
    if (!missing.length) return;
    const res = await apiRequest('/api/automation/classes/read', {
      method: 'POST', body: JSON.stringify({
        classId, progress: { teacherKey, studentIds: missing, slotId: session.slotId }
      })
    });
    if (!dialog.open || !res.success || !await allowed() || !Array.isArray(res.histories)) {
      throw Error('LMS không cung cấp lịch sử nhận xét.');
    }
    for (const entry of res.histories) {
      if (missing.includes(entry.studentId)) {
        const selected = students.find(s => s.id === entry.studentId);
        histories.set(entry.studentId, prepareHistory(entry.rows, selected.name));
      }
    }
    if (missing.some(id => !histories.has(id))) throw Error('Thiếu dữ liệu nhận xét.');
  }

  function button(label, handler, primary = false) {
    const btn = element('button', label, 'btn ' + (primary ? 'btn-primary' : 'btn-secondary') + ' btn-sm');
    btn.type = 'button';
    btn.onclick = handler;
    return btn;
  }

  function setNavigation(matrix) {
    picker.value = currentIndex;
    el('[data-prev]').disabled = matrix || currentIndex === 0;
    el('[data-next]').disabled = matrix || currentIndex === students.length - 1;
    el('[data-matrix]').textContent = matrix ? 'Về học viên' : 'Cả lớp';
    dialog.classList.toggle('history-matrix-mode', matrix);
  }

  function renderDetails(data, focusSession) {
    const detail = element('section', undefined, 'history-details');
    const controls = element('div', undefined, 'history-toolbar history-filters');
    const search = element('input');
    search.type = 'search';
    search.className = 'form-control';
    search.placeholder = 'Tìm trong nhận xét…';
    search.setAttribute('aria-label', 'Tìm nhận xét');
    const filter = element('select');
    filter.className = 'form-control';
    for (const [value, text] of [['all', 'Tất cả'], ['comment', 'Có nhận xét'], ['checkpoint', 'Checkpoint / Demo'], ['absent', 'Vắng mặt']]) {
      const option = element('option', text);
      option.value = value;
      filter.append(option);
    }
    controls.append(search, filter);
    const list = element('div', undefined, 'history-list');
    detail.append(element('h3', 'Nhận xét theo buổi'), controls, list);
    const rows = [...data.timeline].reverse();
    function renderRows() {
      list.replaceChildren();
      const term = search.value.trim().toLocaleLowerCase('vi');
      const filtered = rows.filter(row => {
        const matches = filter.value === 'all' || (filter.value === 'comment' && row.comment) ||
          (filter.value === 'checkpoint' && (row.checkpoint || row.demo)) || (filter.value === 'absent' && row.absent);
        return matches && (!term || (row.comment || '').toLocaleLowerCase('vi').includes(term));
      });
      for (const [index, row] of filtered.entries()) {
        const card = element('details', undefined, 'history-lesson');
        card.open = focusSession ? Number(row.sessionNumber) === Number(focusSession) : index === 0;
        const heading = element('summary', 'Buổi ' + row.sessionNumber + ' · ' + dateLabel(row.start));
        if (row.checkpoint || row.demo) heading.append(element('span', row.demo ? 'Demo' : 'Checkpoint', 'tag tag-amber'));
        if (row.absent) heading.append(element('span', 'Vắng', 'tag tag-red'));
        if (row.repeat) heading.append(element('span', 'Trùng buổi ' + row.repeat, 'tag tag-gray'));
        const content = element('article', row.comment || 'Chưa có nhận xét');
        card.append(heading, content);
        if (row.comment) card.append(button('Sao chép', async () => {
          try { await navigator.clipboard.writeText(row.comment); status.textContent = 'Đã sao chép nhận xét buổi ' + row.sessionNumber; }
          catch (_) { status.textContent = 'Không sao chép được. Bạn có thể chọn nội dung nhận xét để sao chép.'; }
        }));
        list.append(card);
      }
      if (!filtered.length) list.append(element('p', 'Không tìm thấy nhận xét phù hợp.', 'history-empty'));
    }
    search.oninput = filter.onchange = renderRows;
    renderRows();
    return detail;
  }

  function renderProgressAnalysis(scope, data, saved, fingerprint) {
    const section = element('section', undefined, 'history-summary history-ai-summary');
    const header = element('div', undefined, 'history-ai-header');
    const title = element('h3', 'Tóm tắt học viên');
    const meta = element('p', undefined, 'history-ai-meta');
    meta.setAttribute('aria-live', 'polite');
    const list = element('dl', undefined, 'history-ai-criteria');
    const fields = new Map();
    let record = saved;
    let persisted = Boolean(saved);
    let busy = false;
    let feedback = '';

    for (const [key, label] of PROGRESS_CRITERIA) {
      const group = element('div', undefined, 'history-ai-criterion history-ai-' + key);
      const value = element('dd', '—');
      group.append(element('dt', label), value);
      list.append(group);
      fields.set(key, value);
    }

    const preview = element('details', undefined, 'history-ai-preview');
    preview.append(element('summary', 'Xem dữ liệu gửi AI'));
    const field = element('textarea');
    field.setAttribute('aria-label', 'Dữ liệu gửi AI');
    field.value = data?.input || '';
    preview.append(field);
    preview.hidden = !data?.input;

    const retrySave = button('Lưu lại kết quả', async () => {
      if (!record || !await allowed()) return;
      retrySave.disabled = true;
      try {
        persisted = await saveProgressSummary(scope, record);
        feedback = persisted ? '' : 'Chưa lưu được kết quả. Hãy thử lại.';
      } catch (_) { feedback = 'Chưa lưu được kết quả. Hãy thử lại.'; }
      finally { retrySave.disabled = false; refresh(); }
    });

    const analyze = button('Phân tích', () => {
      if (busy || !data?.input || !dialog.open) return;
      if (!config?.key) {
        feedback = 'Hãy thiết lập khóa AI trong Cấu hình.';
        refresh();
        return;
      }
      if (!field.value.trim()) {
        feedback = 'Chưa có nội dung để phân tích.';
        refresh();
        return;
      }
      watch(requestProgressSummary(scope, fingerprint, field.value,
        input => geminiClient.analyzeProgress(input, config), allowed));
    }, true);

    function refresh() {
      for (const [key, value] of fields) value.textContent = record?.criteria[key] || '—';
      analyze.textContent = busy ? 'Đang phân tích…' : (record ? 'Phân tích lại' : 'Phân tích');
      analyze.disabled = busy || !data?.input || !fingerprint;
      retrySave.hidden = !record || persisted || busy;
      if (feedback) meta.textContent = feedback;
      else if (busy) meta.textContent = 'Đang tổng hợp ba tiêu chí…';
      else if (record) {
        const when = new Date(record.analyzedAt).toLocaleString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short'
        });
        const stale = fingerprint && record.fingerprint !== fingerprint;
        meta.textContent = (stale ? 'Có nhận xét mới · ' : '') + (persisted ? 'Đã lưu ' : 'Đã phân tích ') + when;
      } else meta.textContent = data?.input ? 'Chưa phân tích.' : 'Chưa có nhận xét để phân tích.';
      meta.classList.toggle('history-ai-stale', Boolean(record && fingerprint && record.fingerprint !== fingerprint));
    }

    function watch(task) {
      busy = true;
      feedback = '';
      refresh();
      task.then(result => {
        record = result.record;
        persisted = result.saved;
        feedback = persisted ? '' : 'Đã phân tích, chưa lưu được kết quả.';
      }, error => {
        feedback = error.message || 'Không thể phân tích. Hãy kiểm tra kết nối và cấu hình AI.';
      }).finally(() => {
        busy = false;
        if (section.isConnected) refresh();
      });
    }

    header.append(title, analyze);
    section.append(header, meta, list, retrySave, preview);
    refresh();
    const pending = pendingProgressSummary(scope);
    if (pending) watch(pending);
    return section;
  }

  async function showStudent(index, focusSession = null) {
    view = 'student';
    currentIndex = Number(index);
    const selected = students[currentIndex];
    const request = ++revision;
    setNavigation(false);
    el('h2').textContent = selected.name;
    body.replaceChildren();
    status.textContent = 'Đang đọc lịch sử từ LMS…';
    let scope = null;
    let saved = null;
    try {
      const authorized = await allowed();
      if (!dialog.open || request !== revision) return;
      if (!authorized) throw Error('Không xác minh được quyền truy cập lớp.');
      scope = { teacherKey, classId, studentId: selected.id };
      saved = await loadProgressSummary(scope);
      if (!dialog.open || request !== revision) return;
      if (saved) body.append(renderProgressAnalysis(scope, null, saved, null));

      await fetchHistories([selected.id]);
      if (!dialog.open || request !== revision) return;
      const data = histories.get(selected.id);
      const fingerprint = await progressFingerprint(data);
      saved = await loadProgressSummary(scope);
      const stillAllowed = await allowed();
      if (!dialog.open || request !== revision) return;
      if (!stillAllowed) throw Error('Không xác minh được quyền truy cập lớp.');
      status.textContent = '';
      body.replaceChildren();
      const summary = summarizeHistory(data.timeline);
      const metrics = element('div', undefined, 'history-metrics');
      for (const [value, label] of [[summary.attended, 'Có mặt'], [summary.absent, 'Vắng'], [summary.comments, 'Nhận xét'], [summary.repeated, 'Trùng']]) {
        const metric = element('div', undefined, 'history-metric');
        metric.append(element('b', value), element('span', label));
        metrics.append(metric);
      }
      body.append(metrics, renderProgressAnalysis(scope, data, saved, fingerprint));
      let details = null;
      const toggle = button('Xem chi tiết nhận xét', () => {
        if (details) {
          details.remove();
          details = null;
          toggle.textContent = 'Xem chi tiết nhận xét';
        } else {
          details = renderDetails(data, focusSession);
          body.append(details);
          toggle.textContent = 'Thu gọn nhận xét';
        }
      }, true);
      body.append(toggle);
      if (focusSession) toggle.click();
    } catch (error) {
      if (dialog.open && request === revision) {
        status.textContent = error.message || 'Không tải được hồ sơ tiến độ.';
        body.replaceChildren();
        if (saved && scope && await allowed() && dialog.open && request === revision) {
          body.append(renderProgressAnalysis(scope, null, saved, null));
        }
        if (dialog.open && request === revision) body.append(button('Thử lại', () => showStudent(currentIndex, focusSession)));
      }
    }
  }

  async function showMatrix() {
    view = 'matrix';
    const request = ++revision;
    setNavigation(true);
    el('h2').textContent = 'Lịch sử nhận xét cả lớp';
    body.replaceChildren();
    status.textContent = 'Đang tải nhận xét cả lớp từ LMS…';
    try {
      await fetchHistories(students.map(s => s.id));
      if (!dialog.open || request !== revision) return;
      const rowsByStudent = new Map(students.map(s => [s.id, histories.get(s.id).timeline]));
      const sessions = buildHistoryMatrix(rowsByStudent);
      status.textContent = students.length + ' học viên · ' + sessions.length + ' buổi có dữ liệu';
      const legend = element('p', 'Có nhận xét · Chưa nhận xét · Vắng · — Chưa có dữ liệu', 'history-date');
      const scroller = element('div', undefined, 'history-matrix-scroll');
      const table = element('table', undefined, 'history-matrix-table');
      const head = element('thead');
      const header = element('tr');
      header.append(element('th', 'Học viên'));
      for (const s of sessions) header.append(element('th', 'B' + s.number));
      head.append(header);
      const tbody = element('tbody');
      students.forEach((selected, index) => {
        const tr = element('tr');
        const cell = element('th');
        cell.append(button(selected.name, () => showStudent(index)));
        tr.append(cell);
        const bySession = new Map(rowsByStudent.get(selected.id).map(row => [row.sessionNumber, row]));
        for (const s of sessions) {
          const row = bySession.get(s.number);
          const td = element('td');
          if (!row) td.textContent = '—';
          else {
            const label = row.absent ? 'Vắng' : row.comment ? '✓ Có' : 'Chưa';
            const btn = button(label, () => showStudent(index, s.number));
            btn.classList.add(row.absent ? 'history-absent' : row.comment ? 'history-done' : 'history-pending');
            btn.title = selected.name + ' · Buổi ' + s.number + ' · ' + label;
            td.append(btn);
          }
          tr.append(td);
        }
        tbody.append(tr);
      });
      table.append(head, tbody);
      scroller.append(table);
      body.append(legend, scroller);
    } catch (error) {
      if (dialog.open && request === revision) {
        status.textContent = error.message || 'Không tải được lịch sử cả lớp.';
        body.replaceChildren(button('Thử lại', showMatrix));
      }
    }
  }

  picker.onchange = () => showStudent(picker.value);
  el('[data-prev]').onclick = () => showStudent(currentIndex - 1);
  el('[data-next]').onclick = () => showStudent(currentIndex + 1);
  el('[data-matrix]').onclick = () => view === 'matrix' ? showStudent(currentIndex) : showMatrix();
  if (student) await showStudent(currentIndex);
  else await showMatrix();
}
