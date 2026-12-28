/**
 * Toast Notification & Confirm Modal Service
 * Thay thế 100% window.alert() và window.confirm() mặc định của trình duyệt.
 */

const TOAST_ICONS = {
  success: '✓',
  error: '✕',
  warning: '⚠',
  info: 'ℹ'
};

const MAX_VISIBLE_TOASTS = 4;
let confirmModalSeq = 0;

function ensureToastContainer() {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    container.setAttribute('role', 'region');
    container.setAttribute('aria-label', 'Thông báo');
    if (typeof container.showPopover === 'function') {
      container.setAttribute('popover', 'manual');
    }
    document.body.appendChild(container);
  }
  return container;
}

export function showToast(message, type = 'info', duration = null) {
  const container = ensureToastContainer();
  const safeType = ['success', 'error', 'warning', 'info'].includes(type) ? type : 'info';
  const autoHideMs = duration !== null ? duration : (safeType === 'error' ? 5000 : 3800);
  const msgText = String(message || '');

  // Giới hạn tối đa 4 toast hiển thị đồng thời
  while (container.children && container.children.length >= MAX_VISIBLE_TOASTS) {
    const oldest = container.firstElementChild;
    if (!oldest) break;
    if (typeof oldest._dismiss === 'function') {
      oldest._dismiss({ immediate: true });
    } else if (oldest.parentNode) {
      oldest.parentNode.removeChild(oldest);
    } else {
      break;
    }
  }

  const el = document.createElement('div');
  el.className = `toast-item toast-${safeType}`;
  el.setAttribute('role', (safeType === 'error' || safeType === 'warning') ? 'alert' : 'status');

  const iconSpan = document.createElement('span');
  iconSpan.className = 'toast-icon';
  iconSpan.setAttribute('aria-hidden', 'true');
  iconSpan.textContent = TOAST_ICONS[safeType];

  const msgDiv = document.createElement('div');
  msgDiv.className = 'toast-message';
  msgDiv.textContent = msgText;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-close';
  closeBtn.setAttribute('aria-label', 'Đóng thông báo');
  closeBtn.textContent = '×';

  el.appendChild(iconSpan);
  el.appendChild(msgDiv);
  el.appendChild(closeBtn);
  container.appendChild(el);

  if (typeof container.showPopover === 'function') {
    try {
      if (typeof container.matches !== 'function' || !container.matches(':popover-open')) {
        container.showPopover();
      }
    } catch (_) {}
  }

  if (typeof document.ariaNotify === 'function') {
    try {
      document.ariaNotify(msgText, { priority: safeType === 'error' ? 'high' : 'normal' });
    } catch (_) {}
  }

  // Trigger slide-in
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => el.classList.add('toast-show'));
  } else {
    el.classList.add('toast-show');
  }

  let timer = null;
  let remaining = autoHideMs;
  let startTime = Date.now();
  let dismissed = false;

  const removeToastNode = () => {
    if (el.parentNode) el.parentNode.removeChild(el);
    if (container.children && container.children.length === 0 && typeof container.hidePopover === 'function') {
      try {
        if (typeof container.matches !== 'function' || container.matches(':popover-open')) {
          container.hidePopover();
        }
      } catch (_) {}
    }
  };

  const dismiss = ({ immediate = false, fromCloseBtn = false } = {}) => {
    if (dismissed) return;
    dismissed = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (fromCloseBtn && el.contains(document.activeElement)) {
      const nextToast = el.nextElementSibling || el.previousElementSibling;
      const nextClose = nextToast?.querySelector?.('.toast-close');
      nextClose?.focus?.();
    }
    if (immediate) {
      removeToastNode();
      return;
    }
    el.classList.remove('toast-show');
    el.classList.add('toast-hide');
    setTimeout(removeToastNode, 220);
  };

  el._dismiss = dismiss;

  const startTimer = () => {
    if (dismissed || remaining <= 0 || timer) return;
    startTime = Date.now();
    timer = setTimeout(() => dismiss(), remaining);
  };

  const pauseTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
      remaining -= (Date.now() - startTime);
    }
  };

  closeBtn.onclick = () => dismiss({ fromCloseBtn: true });
  el.addEventListener('mouseenter', pauseTimer);
  el.addEventListener('mouseleave', startTimer);
  el.addEventListener('focusin', pauseTimer);
  el.addEventListener('focusout', (e) => {
    if (!e || !e.relatedTarget || !el.contains(e.relatedTarget)) {
      startTimer();
    }
  });
  startTimer();

  return { dismiss };
}

export const toast = {
  success: (msg, duration) => showToast(msg, 'success', duration),
  error: (msg, duration) => showToast(msg, 'error', duration),
  warning: (msg, duration) => showToast(msg, 'warning', duration),
  info: (msg, duration) => showToast(msg, 'info', duration)
};

export function showConfirm(message, options = {}) {
  const {
    title = 'Xác nhận thao tác',
    confirmText = 'Xác nhận',
    cancelText = 'Hủy',
    danger = false
  } = options;

  return new Promise(resolve => {
    const seq = ++confirmModalSeq;
    const titleId = `confirm-modal-title-${seq}`;
    const bodyId = `confirm-modal-body-${seq}`;
    const probeDialog = document.createElement('dialog');
    const supportsNativeDialog = Boolean(probeDialog && typeof probeDialog.showModal === 'function');

    if (supportsNativeDialog) {
      const dialog = probeDialog;
      dialog.className = 'confirm-modal-dialog';
      dialog.setAttribute('closedby', 'any');
      dialog.setAttribute('aria-labelledby', titleId);
      dialog.setAttribute('aria-describedby', bodyId);

      const titleEl = document.createElement('h2');
      titleEl.id = titleId;
      titleEl.className = 'confirm-modal-title';
      titleEl.textContent = title;

      const bodyEl = document.createElement('div');
      bodyEl.id = bodyId;
      bodyEl.className = 'confirm-modal-body';
      bodyEl.textContent = String(message || '');

      const formEl = document.createElement('form');
      formEl.method = 'dialog';
      formEl.className = 'confirm-modal-actions';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'submit';
      cancelBtn.value = 'cancel';
      cancelBtn.className = 'btn btn-secondary btn-sm';
      cancelBtn.textContent = cancelText;
      if (danger) cancelBtn.autofocus = true;

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'submit';
      confirmBtn.value = 'confirm';
      confirmBtn.className = `btn ${danger ? 'btn-danger' : 'btn-primary'} btn-sm`;
      confirmBtn.textContent = confirmText;
      if (!danger) confirmBtn.autofocus = true;

      formEl.appendChild(cancelBtn);
      formEl.appendChild(confirmBtn);
      dialog.appendChild(titleEl);
      dialog.appendChild(bodyEl);
      dialog.appendChild(formEl);

      // Fallback light-dismiss khi trình duyệt chưa hỗ trợ closedby="any"
      const hasClosedBy = typeof HTMLDialogElement !== 'undefined' && ('closedBy' in HTMLDialogElement.prototype);
      if (!hasClosedBy) {
        const isOutside = (e) => {
          const rect = dialog.getBoundingClientRect();
          return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
        };
        let pressedOutside = false;
        dialog.addEventListener('pointerdown', (e) => { pressedOutside = isOutside(e); });
        dialog.addEventListener('pointerup', (e) => {
          if (pressedOutside && isOutside(e)) dialog.close('cancel');
        });
      }

      dialog.addEventListener('close', () => {
        const accepted = dialog.returnValue === 'confirm';
        dialog.returnValue = '';
        if (dialog.parentNode) dialog.parentNode.removeChild(dialog);
        resolve(accepted);
      });

      document.body.appendChild(dialog);
      dialog.showModal();
      return;
    }

    // Fallback cho môi trường DOM/test tối giản không hỗ trợ <dialog>.showModal()
    const overlay = document.createElement('div');
    overlay.className = 'confirm-modal-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', titleId);
    overlay.setAttribute('aria-describedby', bodyId);

    const box = document.createElement('div');
    box.className = 'confirm-modal-box';

    const titleEl = document.createElement('h2');
    titleEl.id = titleId;
    titleEl.className = 'confirm-modal-title';
    titleEl.textContent = title;

    const bodyEl = document.createElement('div');
    bodyEl.id = bodyId;
    bodyEl.className = 'confirm-modal-body';
    bodyEl.textContent = String(message || '');

    const actionsEl = document.createElement('div');
    actionsEl.className = 'confirm-modal-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-secondary btn-sm';
    cancelBtn.textContent = cancelText;

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = `btn ${danger ? 'btn-danger' : 'btn-primary'} btn-sm`;
    confirmBtn.textContent = confirmText;

    actionsEl.appendChild(cancelBtn);
    actionsEl.appendChild(confirmBtn);
    box.appendChild(titleEl);
    box.appendChild(bodyEl);
    box.appendChild(actionsEl);
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const onKeydown = (e) => {
      if (e.key === 'Escape') cleanup(false);
    };

    const cleanup = (result) => {
      if (typeof document.removeEventListener === 'function') {
        document.removeEventListener('keydown', onKeydown);
      }
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      resolve(result);
    };

    if (typeof document.addEventListener === 'function') {
      document.addEventListener('keydown', onKeydown);
    }
    cancelBtn.onclick = () => cleanup(false);
    confirmBtn.onclick = () => cleanup(true);
    overlay.onclick = (e) => {
      if (e.target === overlay) cleanup(false);
    };
  });
}
