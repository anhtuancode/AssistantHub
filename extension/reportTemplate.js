// Shared renderer for preview, manual test and automatic delivery.
globalThis.createReportTemplate = slot => {
  const formatDate = time => new Date(time).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const escape = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const validEmail = email => /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email);

  function table(rows) {
    const missing = rows.reduce((n, r) => n + r.total - r.done, 0);
    let text = 'Tuấn Mèo Hub • Báo cáo nhận xét\n\n' +
      new Set(rows.map(r => r.code)).size + ' lớp · ' + rows.length + ' buổi · ' + missing + ' lượt cần kiểm tra\n';
    for (const supply of [false, true]) {
      const group = rows.filter(r => r.supply === supply).sort((a,b) => a.endMs - b.endMs);
      if (!group.length) continue;
      text += supply ? '\nDạy thay (Supply)\n' : '\nGiáo viên chính (LEC)\n';
      for (const r of group) {
        text += r.code + ' • B' + r.sessionNumber + ' • ' + formatDate(r.endMs) +
          (r.unmarked ? ' • Chưa có điểm danh' : r.needsVerification ? ' • Cần đối chiếu dữ liệu' : ' • Đã nhận xét ' + r.done + '/' + r.total) + '\n';
      }
    }
    return text + '\nMở LMS: https://lms.mindx.edu.vn/admin/classes';
  }

  function base64(value) {
    const bytes = new TextEncoder().encode(value);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }

  function render(rows, { now = Date.now(), name = '', test = false, logo = '' } = {}) {
    const start = slot(now + 8 * 3600000);
    const week = formatDate(start) + ' – ' + formatDate(start + 6 * 86400000);
    const pending = rows.length > 0;
    const missing = rows.reduce((n, r) => n + Math.max(0, r.total - r.done), 0);
    const unmarked = rows.filter(r => r.unmarked).length;
    const subject = '[Tuấn Mèo Hub] ' + (test ? '[Gửi thử] ' : '') + 'Báo cáo nhận xét tuần ' + week;
    const grid = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';
    const metrics = [[new Set(rows.map(r => r.code)).size, 'Lớp cần xử lý'], [rows.length, 'Buổi cần xử lý'], [missing, 'Lượt cần kiểm tra']]
      .map(([n,label],i) => `<td width="33%" align="center" style="padding:16px 3px;${i ? 'border-left:1px solid #dfe6ee' : ''}">
        <b style="font-size:27px;color:${pending ? '#991b32' : '#087954'}">${n}</b><br>
        <span style="font-size:12px;color:#485770">${label}</span></td>`).join('');
    function section(supply) {
      const group = rows.filter(r => !!r.supply === supply).sort((a,b) => a.endMs - b.endMs);
      if (!group.length) return '';
      const lines = group.map(r => {
        const pct = r.total ? Math.min(100,Math.round(r.done * 100 / r.total)) : 0;
        const progress = r.unmarked ? 'Chưa điểm danh' : r.needsVerification ? 'Cần đối chiếu dữ liệu' : `${r.done}/${r.total} đã nhận xét
          <div style="margin-top:6px;background:#e7edf4;border-radius:4px">
          <div style="width:${pct}%;height:5px;font-size:1px;background:#168269;border-radius:4px"></div></div>`;
        return `<tr><td style="padding:13px 6px 13px 0;border-bottom:1px solid #e7edf4;word-break:break-word">
          <b>${escape(r.code)}</b><br><span style="color:#586882;font-size:13px">Buổi ${Number(r.sessionNumber)} · ${formatDate(r.endMs)}</span></td>
          <td width="38%" align="right" style="border-bottom:1px solid #e7edf4;font-size:13px">${progress}</td></tr>`;
      }).join('');
      return `<h3 style="margin:26px 0 4px;color:${supply ? '#a35108' : '#175696'};font-size:16px">${supply ? 'Dạy thay (Supply)' : 'Giáo viên chính (LEC)'}</h3>
        <table ${grid} style="font:14px/1.55 Arial,sans-serif;color:#172945">${lines}</table>
        ${supply ? '<p style="font-size:13px;color:#586882">Buổi dạy thay tự ẩn sau 7 ngày kể từ khi kết thúc.</p>' : ''}`;
    }
    const title = pending ? 'Bạn còn ' + rows.length + ' buổi cần xử lý' : 'Chưa phát hiện buổi thiếu trong phạm vi quét';
    const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
      <body style="margin:0;background:#eef1f6"><table ${grid} bgcolor="#eef1f6"><tr><td align="center" style="padding:22px 8px">
      <table ${grid} bgcolor="#ffffff" style="max-width:600px;border-radius:16px;overflow:hidden;font:15px/1.55 Arial,sans-serif;color:#182c48">
      <tr><td bgcolor="#94132d" style="padding:16px 24px;color:white">
      <table ${grid} style="color:#fff;font:13px Arial,sans-serif"><tr>
      ${logo ? `<td width="54"><img src="${logo}" width="42" height="42" alt="" style="display:block;border-radius:11px"></td>` : ''}
      <td><b style="font-size:20px">Tuấn Mèo Hub</b><br>MindX Teacher Assistant</td>
      ${test ? '<td align="right"><b style="font-size:11px;letter-spacing:1px">GỬI THỬ</b></td>' : ''}</tr></table></td></tr>
      <tr><td align="center" bgcolor="#ce1936" style="padding:28px 14px;color:white">
      <h1 style="font-size:26px;line-height:1.25;margin:0 0 7px">Báo cáo nhận xét tuần</h1>${week}</td></tr>
      <tr><td style="padding:24px"><p style="margin:0 0 14px">Xin chào${name ? ' <b>' + escape(name) + '</b>' : ''},</p>
      <h2 style="margin:0 0 6px;font-size:21px;color:${pending ? '#172945' : '#087954'}">${title}</h2>
      <p style="margin:0 0 20px;color:#53647c">${pending ? 'Hãy kiểm tra các buổi bên dưới, bắt đầu từ buổi cũ nhất trong mỗi nhóm.' : 'Tính đến ' + formatDate(now) + ', Hub chưa ghi nhận buổi nào còn thiếu nhận xét. Chúc bạn một tuần dạy học vui vẻ!'}</p>
      <table ${grid} bgcolor="${pending ? '#fff3f3' : '#ecfaf5'}" style="border-radius:12px;font-family:Arial,sans-serif"><tr>${metrics}</tr></table>
      ${unmarked ? '<p>Có ' + unmarked + ' buổi chưa điểm danh nên chưa tính được số nhận xét còn thiếu.</p>' : ''}
      ${section(false)}${section(true)}
      <div style="text-align:center;margin:26px 0 4px"><a href="https://lms.mindx.edu.vn/admin/classes" style="background:#ce1936;color:#fff;display:inline-block;border-radius:9px;padding:13px 26px;font-weight:bold;text-decoration:none">Mở MindX LMS →</a></div>
      </td></tr><tr><td align="center" bgcolor="#f8fafc" style="padding:20px 16px;color:#596982;font-size:12px;border-top:1px solid #e5eaf1">
      <b>Tuấn Mèo Hub</b> · Trợ lý giáo viên<br>Báo cáo lúc 08:00 thứ Hai (giờ Việt Nam) khi còn buổi cần xử lý.<br>© ${new Date(start).getUTCFullYear()} Nguyễn Anh Tuấn</td></tr>
      </table></td></tr></table></body></html>`;
    return { html, subject };
  }

  function message(to, rows, options = {}) {
    if (!validEmail(to)) throw new Error('Email không hợp lệ.');
    const { html, subject } = render(rows, { ...options, logo: options.png ? 'cid:logo@meohub' : '' });
    const wrap = value => value.match(/.{1,76}/g).join('\r\n');
    const boundary = 'meohub_weekly';
    const mime = ['To: ' + to, 'Subject: =?UTF-8?B?' + base64(subject) + '?=', 'MIME-Version: 1.0',
      ...(options.png ? ['Content-Type: multipart/related; boundary="' + boundary + '"', '', '--' + boundary] : []),
      'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', wrap(base64(html)),
      ...(options.png ? ['--' + boundary, 'Content-Type: image/png', 'Content-ID: <logo@meohub>',
        'Content-Disposition: inline', 'Content-Transfer-Encoding: base64', '', wrap(options.png), '--' + boundary + '--'] : [])
    ].join('\r\n');
    return base64(mime).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  }

  return { table, render, message, validEmail };
};
