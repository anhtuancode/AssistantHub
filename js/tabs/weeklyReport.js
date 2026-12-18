import { sendToBackground } from '../services/apiBridge.js';
import { toast } from '../services/toast.js';

export function initWeeklyReport() {
  const grant = document.getElementById('gmail-grant');
  const test = document.getElementById('gmail-test');
  const preview = test.cloneNode(false);
  preview.id = 'gmail-preview';
  preview.textContent = 'Xem báo cáo';
  test.after(preview);
  preview.addEventListener('click', async () => {
    preview.disabled = true;
    const result = await sendToBackground('WEEKLY_REPORT', { action: 'preview' });
    if (!result.success) {
      preview.disabled = false;
      return toast.error(result.error);
    }
    const output = document.createElement('iframe');
    output.title = 'Báo cáo tuần';
    output.setAttribute('sandbox', '');
    output.style.cssText = 'width:100%;height:580px;border:0;flex-basis:100%';
    output.srcdoc = result.html;
    preview.after(output);
  });
  test.addEventListener('click', async () => {
    test.disabled = true;
    test.textContent = 'Đang tổng hợp báo cáo…';
    try {
      const result = await sendToBackground('WEEKLY_REPORT', { action: 'test' });
      test.textContent = result.success ? 'Đã gửi đến ' + result.email + ' • ' + result.count + ' buổi' :
        (result.error || 'Chưa xác nhận gửi. Kiểm tra Gmail.');
    } catch {
      test.textContent = 'Mất kết nối. Kiểm tra thư đã gửi trong Gmail.';
    }
  });
  async function check(action) {
    const result = await sendToBackground('WEEKLY_REPORT', { action });
    document.getElementById('report-tools').hidden = !result.success || !result.canTest;
    if (result.success) preview.style.display = test.style.display = result.needsPermission || !result.canTest ? 'none' : 'inline-flex';
    if (result.success) grant.style.display = result.needsPermission ? 'inline-flex' : 'none';
    if (action === 'authorize') {
      if (result.success) toast.success('Đã cấp quyền Gmail cho báo cáo sáng thứ Hai.');
      else {
        grant.title = result.error || 'Chưa cấp được quyền gửi Gmail.';
        toast.error(grant.title);
      }
    }
  }
  grant.addEventListener('click', () => check('authorize'));
  window.addEventListener('mindx-login-success', () => check('status'));
  check('status');
}
