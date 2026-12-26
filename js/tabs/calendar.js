const DAY = 86400000;
const formatter = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'});
export const dayKey = t => formatter.format(t);
const midnight = key => Date.parse(key+'T00:00:00+07:00');
const stamp = t => new Date(t).toISOString().replace(/[-:]|\.000/g,'');
const date = t => dayKey(t).split('-').reverse().join('/');
const title = l => [l.code,'Buổi '+l.number,l.supply?'Supply':'LEC',...l.tags].join(' · ');
const timed = l => l.end > l.start && Number.isFinite(l.end);
export function calendarRange(key, mode, offset=0) {
  const t = midnight(key);
  const d = new Date(t+7*3600000);
  const month = mode==='month';
  const week = mode==='week';
  const first = month ? Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+offset,1)-7*3600000 :
    t + DAY*(week ? offset*7-(d.getUTCDay()+6)%7 : offset);
  const count = month ? new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+offset+1,0)).getUTCDate() : week?7:1;
  return Array.from({length:count},(_,i)=>first+i*DAY);
}
export function googleLink(l) {
  if (!timed(l)) return '';
  return 'https://calendar.google.com/calendar/render?'+new URLSearchParams({
    action:'TEMPLATE',text:title(l),dates:stamp(l.start)+'/'+stamp(l.end),ctz:'Asia/Ho_Chi_Minh'
  });
}
function fold(line) {
  let out='',size=0;
  const encoder=new TextEncoder();
  for(const c of line) {
    const len=encoder.encode(c).length;
    if(size+len>75){out+='\r\n '; size=1;}
    out+=c; size+=len;
  }
  return out;
}
export function calendarFile(list) {
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Tuan Meo Hub//Teaching//VI'];
  for(const l of list.filter(timed)) {
    const summary=title(l).replace(/[\\;,]/g,'\\$&').replace(/[\r\n]+/g,' ');
    lines.push('BEGIN:VEVENT','UID:'+encodeURIComponent(JSON.stringify([l.classId,l.slotId||l.number]))+'@meohub',
      'DTSTAMP:'+stamp(Date.now()),'DTSTART:'+stamp(l.start),'DTEND:'+stamp(l.end),'SUMMARY:'+summary,'END:VEVENT');
  }
  return [...lines,'END:VCALENDAR',''].map(fold).join('\r\n');
}
let mode='week', anchor, lessons=[];
export function showCalendar(items, esc) {
  lessons=items;
  const days=calendarRange(anchor||dayKey(Date.now()),mode);
  const box=document.getElementById('dash-week');
  const last=days.at(-1);
  document.getElementById('cal-label').textContent=mode==='month'? 'Tháng '+date(last).slice(3): date(days[0])+(days.length>1?' – '+date(last):'');
  document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(mode===b.dataset.view)));
  const visible=items.filter(l=>l.start>=days[0] && l.start<last+DAY);
  const valid=visible.filter(timed);
  const download=document.getElementById('cal-export');
  download.disabled=!valid.length;
  download.textContent='Tải .ics ('+valid.length+')';
  download.onclick=()=>{
    const url=URL.createObjectURL(new Blob([calendarFile(valid)],{type:'text/calendar;charset=utf-8'}));
    const a=document.createElement('a');
    a.href=url; a.download='MeoHub-'+dayKey(days[0])+'.ics'; a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  };
  document.getElementById('cal-note').textContent='Giờ Việt Nam · Chọn mã lớp để mở lớp. Nhập tệp .ics vào Google Calendar.'+
    (valid.length<visible.length?' Có '+(visible.length-valid.length)+' buổi thiếu giờ kết thúc, chưa thể xuất.':'');
  box.className='dash-week cal-'+mode;
  box.innerHTML=days.map(t=>{
    const key=dayKey(t);
    const dow=new Date(t+7*3600000).getUTCDay();
    const rows=visible.filter(l=>dayKey(l.start)===key);
    return '<div class="dash-day '+(key===dayKey(Date.now())?'today':'')+'"><strong>'+(dow?'T'+(dow+1):'CN')+' · '+date(t).slice(0,5)+'</strong>'+
      rows.map(l=>'<div class="dash-week-lesson '+(l.supply?'supply':'')+'"><button data-class="'+esc(l.classId)+'" data-session="'+esc(l.number)+'"><b>'+esc(l.time)+'</b><span>'+esc(l.code)+'</span><small>B'+l.number+' · '+(l.supply?'Supply':'LEC')+'</small>'+l.tags.map(tag=>'<em>'+esc(tag)+'</em>').join('')+'</button>'+
      (timed(l)?'<a target="_blank" rel="noopener noreferrer" href="'+esc(googleLink(l))+'">+ Google Calendar</a>':'')+'</div>').join('')+
      (!rows.length && mode==='day'?'<p class="dash-empty">Chưa có buổi trong lịch đã tải.</p>':'')+'</div>';
  }).join('');
  box.style.setProperty('--first', String((new Date(days[0]+7*3600000).getUTCDay()+6)%7+1));
}
export function navigateCalendar(btn,esc) {
  if(btn.dataset.view) mode=btn.dataset.view;
  else if(btn.dataset.move==='0') anchor=null;
  else anchor=dayKey(calendarRange(anchor||dayKey(Date.now()),mode,Number(btn.dataset.move))[0]);
  showCalendar(lessons,esc);
}
