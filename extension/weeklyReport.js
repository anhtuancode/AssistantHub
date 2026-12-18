// Báo cáo mặc định, gắn với tài khoản LMS đang đăng nhập.
globalThis.weeklyReport = (() => {
  const WEEK = 7 * 86400000;
  const MONDAY = Date.UTC(1970, 0, 5, 1); // 08:00 giờ Việt Nam
  const ALARM = 'mindx-weekly';
  const scope = 'https://www.googleapis.com/auth/gmail.send';
  const slot = time => MONDAY + Math.floor((time - MONDAY) / WEEK) * WEEK;
  const key = id => 'mindx_report_v1_' + id;
  const store = () => chrome.storage.local;
  const read = async id => (await store().get(key(id)))[key(id)] || {};
  const write = (id, state) => store().set({ [key(id)]: state });
  const account = async () => (await globalThis.lmsApiClient.getStoredAuth())?.userId;
  if (!globalThis.createReportTemplate && typeof require === 'function') require('./reportTemplate.js');
  const { table, render, message, validEmail } = globalThis.createReportTemplate(slot);

  async function authorize(interactive) {
    try {
      const result = await chrome.identity.getAuthToken({ interactive, scopes: [scope] });
      if (result?.token) return result.token;
    } catch (error) {
      if (interactive) throw new Error('Google OAuth: ' + error.message);
    }
    throw new Error('Chưa có quyền gửi Gmail. Hãy kiểm tra tài khoản Google, Gmail API và thử cấp quyền lại.');
  }

  async function send(token, to, rows, id, test = false) {
    let png = '';
    if (globalThis.chrome?.runtime?.getURL) {
      const image = await fetch(chrome.runtime.getURL('icons/icon-128.png'));
      if (image.ok) png = btoa(String.fromCharCode(...new Uint8Array(await image.arrayBuffer())));
    }
    const auth = await globalThis.lmsApiClient.getStoredAuth();
    if (auth?.userId !== id || to !== await recipient(id)) throw new Error('Phiên LMS thay đổi.');
    const name = auth.fullName;

    const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: message(to, rows, { name, test, png }) }), signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      const reason = body?.error?.details?.find(d => d.reason)?.reason || body?.error?.errors?.[0]?.reason;
      const detail = reason || body?.error?.status || 'Kiểm tra quyền gửi Gmail';
      const error = new Error('Gmail từ chối gửi (' + response.status + '): ' + detail);
      error.rejected = [401, 403, 429].includes(response.status);
      if (response.status === 401) await chrome.identity.removeCachedAuthToken?.({ token }).catch(() => {});
      throw error;
    }
  }

  async function scan(id, options) {
    let data;
    try {
      data = await globalThis.lmsApiClient.scanClasses({ report: options });
    } catch (_) {
      throw new Error('Chưa đồng bộ đủ dữ liệu. Hãy kiểm tra kết nối và phiên đăng nhập LMS.');
    }
    if (!data?.success || !Array.isArray(data.rows) || id !== await account()) {
      throw new Error('Phiên LMS thay đổi hoặc dữ liệu chưa đầy đủ.');
    }
    return data.rows;
  }

  async function schedule(when) {
    await chrome.alarms.create(ALARM, { when });
  }

  async function recipient(id) {
    const auth = await globalThis.lmsApiClient.getStoredAuth();
    if (!id || auth?.userId !== id) return '';
    const normalize = value => String(value || '').trim().toLowerCase();
    const official = email => validEmail(email) && /@mindx\.(edu|net)\.vn$/.test(email);
    const email = normalize(auth.email);
    if (official(email)) return email;
    const cfg = (await store().get('mindx_lms_config')).mindx_lms_config;
    const configured = normalize(cfg?.email);
    // Chỉ dùng cấu hình dự phòng nếu tên tài khoản LMS trùng khớp.
    return official(configured) && normalize(auth.username) === configured.split('@')[0] ? configured : '';
  }

  async function run(now = Date.now()) {
    const id = await account();
    if (!id) return;
    const previous = await read(id);
    const state = { start: previous.start, handled: previous.handled, sent: previous.sent, status: previous.status };
    const due = slot(now);
    const next = due + WEEK;
    if (!state.start) {
      state.start = next;
      await write(id, state);
    }
    if (state.start > due || state.handled >= due) {
      await schedule(next);
      return;
    }
    // Đặt lịch dự phòng trước khi quét để có thể khôi phục khi worker bị dừng.
    await schedule(Math.min(next, now + 3600000));
    try {
      const rows = await scan(id, { lec: true, supply: true });
      const email = await recipient(id);
      if (rows.length && !email) throw new Error('Chưa xác minh được email MindX.');
      const token = rows.length ? await authorize(false) : null;
      if (id !== await account() || slot(Date.now()) !== due) return;
      // Ghi dấu trước POST. Nếu mất kết nối giữa chừng, không gửi bản thứ hai.
      state.handled = due;
      state.status = rows.length ? 'Đang gửi, chưa có xác nhận từ Gmail.' : 'Không có buổi còn thiếu. Đã bỏ qua tuần này.';
      await write(id, state);
      if (rows.length) {
        if (email !== await recipient(id)) throw new Error('Phiên LMS thay đổi.');
        await send(token, email, rows, id);
        state.sent = Date.now();
        state.status = 'Đã gửi báo cáo tuần.';
        await write(id, state);
      }
      await schedule(next);
    } catch (error) {
      // Retry only explicit rejection. Unknown POST results stay marked to avoid duplicates.
      if (error.rejected) state.handled = previous.handled;
      state.status = state.handled === due
        ? 'Chưa xác nhận gửi thành công. Kiểm tra thư đã gửi trong Gmail. Không tự gửi lại tuần này.'
        : error.message + ' Sẽ thử kiểm tra lại.';
      await write(id, state);
    }
  }

  async function handle(action) {
    const id = await account();
    if (action === 'preview') {
      const email = await recipient(id);
      if (!email) throw new Error('Không xác minh được email MindX.');
      const rows = await scan(id, { lec: true, supply: true });
      return { email, html: render(rows, { name: (await globalThis.lmsApiClient.getStoredAuth())?.fullName, test: true, logo: 'icons/icon-128.png' }).html };
    }
    if (action === 'test') {
      const email = await recipient(id);
      if (!email) throw new Error('Đăng nhập lại LMS để xác minh email MindX.');
      const token = await authorize(false);
      const rows = await scan(id, { lec: true, supply: true });
      if (email !== await recipient(id)) throw new Error('Phiên LMS thay đổi.');
      await send(token, email, rows, id, true);
      return { email, count: rows.length };
    }
    if (!id) return { needsPermission: false };
    if (action === 'authorize') {
      await authorize(true);
      await run();
      return { needsPermission: false, canTest: true };
    }
    if (action !== 'status') throw new Error('Thao tác không hợp lệ.');
    if (!(await read(id)).start) await run();
    try {
      await authorize(false);
      return { needsPermission: false, canTest: true };
    } catch (_) {
      return { needsPermission: true };
    }
  }

  let queue = Promise.resolve();
  function enqueue(fn) {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
  }
  const wake = () => enqueue(() => run()).catch(() => {});
  if (globalThis.chrome?.alarms) {
    chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === ALARM) wake(); });
    chrome.runtime.onStartup.addListener(wake);
    chrome.runtime.onInstalled.addListener(wake);
    chrome.storage.onChanged.addListener((changes, area) => {
      const change = changes.mindx_lms_jwt_session;
      if (area === 'local' && change?.newValue?.userId && change.newValue.userId !== change.oldValue?.userId) wake();
    });
  }
  return { slot, table, render, message, wake, request: action => enqueue(() => handle(action)) };
})();
