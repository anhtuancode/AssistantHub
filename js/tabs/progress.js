import { apiRequest, getCachedClasses } from '../services/apiBridge.js';
import { isOwnLec } from '../services/classVisibility.js';
import { geminiClient } from '../services/geminiClient.js';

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

export async function openProgress(cls,session,student,config) {
  if (!isOwnLec(cls) || !student?.id || !session?.slotId) return;
  const classId=cls.classId||cls.id;
  const dialog=document.createElement('dialog');
  dialog.className='student-progress';
  dialog.innerHTML='<form method="dialog"><button class="btn btn-secondary btn-sm">Đóng</button></form><small>HỒ SƠ TIẾN ĐỘ</small><h2></h2><p role="status">Đang đọc nhận xét trên LMS…</p><section></section><div hidden><h3>Phân tích và dự thảo cuối khóa</h3><p></p><textarea aria-label="Nội dung gửi AI"></textarea><button class="btn btn-primary">Gửi phần trên cho AI</button><article aria-live="polite"></article></div>';
  document.body.append(dialog);
  const close=()=>dialog.close();
  for(const event of ['mindx-account-changed','mindx-class-expiry','mindx-login-success']) window.addEventListener(event,close);
  dialog.onclose=()=>{
    for(const event of ['mindx-account-changed','mindx-class-expiry','mindx-login-success']) window.removeEventListener(event,close);
    dialog.remove();
  };
  dialog.showModal();
  const el=selector=>dialog.querySelector(selector);
  el('h2').textContent=student.name+' · '+(cls.classCode||cls.code);
  const status=el('[role=status]');
  try {
    const cached=await getCachedClasses();
    const teacherKey=cached?.teacherKey;
    const allowed=c=>c?.teacherKey===teacherKey && c.classes.some(x=>(x.classId||x.id)===classId && isOwnLec(x));
    if (!teacherKey || !allowed(cached) || (cls.teacherKey && teacherKey!==cls.teacherKey)) throw Error();
    const res=await apiRequest('/api/automation/classes/read',{method:'POST',body:JSON.stringify({
      classId,progress:{teacherKey,studentId:student.id,slotId:session.slotId}
    })});
    if (!dialog.open) return;
    if (!res.success || !allowed(await getCachedClasses())) throw Error();
    const {timeline,input}=prepareHistory(res.rows,student.name);
    status.textContent=timeline.length+' buổi có điểm danh · '+timeline.filter(r=>r.comment).length+' nhận xét · '+timeline.filter(r=>r.repeat).length+' lần lặp nguyên văn';
    for(const r of timeline) {
      const row=document.createElement('article');
      const heading=document.createElement('strong');
      heading.textContent='Buổi '+r.sessionNumber+' · '+new Date(r.start).toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})+(r.absent?' · Vắng':'')+(r.repeat?' · Trùng buổi '+r.repeat:'');
      row.append(heading,document.createTextNode(r.comment||'Chưa có nhận xét'));
      el('section').append(row);
    }
    if (!input) return;
    el('div').hidden=false;
    el('div p').textContent='Chỉ xem trong cửa sổ này. Kiểm tra và xóa thông tin riêng còn sót trước khi gửi tới '+config.provider+'. Bản nháp cần giáo viên duyệt, không tự ghi lên LMS.';
    const field=el('textarea'), btn=el('div button'), answer=el('div article');
    field.value=input;
    btn.onclick=async()=>{
      if (!config.key) {answer.textContent='Hãy thiết lập khóa AI trong Cấu hình.'; return;}
      if (!field.value.trim()) return;
      btn.disabled=true;
      answer.textContent='Đang phân tích…';
      try {
        if (!allowed(await getCachedClasses()) || !dialog.open) return close();
        const result=await geminiClient.analyzeProgress(field.value,config);
        if (dialog.open) answer.textContent=result;
      } catch {answer.textContent='Không thể phân tích. Vui lòng kiểm tra kết nối và cấu hình AI.';}
      finally {btn.disabled=false;}
    };
  } catch {status.textContent='Không xác minh được lớp, buổi hoặc quyền LEC. Hãy mở lại buổi học từ danh sách lớp.';}
}
