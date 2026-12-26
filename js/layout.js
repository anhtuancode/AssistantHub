const byId = id => document.getElementById(id);

function disclosure(card, folded) {
  if (!card || card.querySelector('.fold-toggle')) return;
  const heading = card.querySelector('.card-header');
  const body = card.querySelector('.card-body');
  if (!heading || !body) return;
  const button = document.createElement('button');
  button.className='dash-link fold-toggle';
  function toggle(closed) {
    body.hidden = closed;
    button.textContent=closed?'Mở':'Thu gọn';
    button.setAttribute('aria-expanded',String(!closed));
  }
  button.onclick=()=>toggle(!body.hidden);
  heading.append(button);
  toggle(folded);
}

export function initNavigation() {
  const sidebar = byId('hub-sidebar');
  const navigation = byId('hub-navigation');
  const close = byId('compact-nav');
  const open = byId('nav-open');
  const dock = byId('hub-dock');
  const toDock = byId('nav-dock-mode');
  const toSidebar = byId('nav-sidebar-mode');
  const saved = localStorage.getItem('hub-nav-mode');
  const initialMode = saved === 'hidden' || localStorage.getItem('hub-compact') === '1' && !saved
    ? 'compact'
    : ['sidebar', 'compact', 'dock'].includes(saved) ? saved : 'sidebar';

  function setMode(mode, focusTarget) {
    document.body.dataset.navMode = mode;
    if (mode === 'dock') dock.append(navigation);
    else toDock.before(navigation);
    sidebar.hidden = mode === 'dock';
    dock.hidden = mode !== 'dock';
    close.hidden = mode !== 'sidebar';
    open.hidden = mode !== 'compact';
    close.setAttribute('aria-expanded', String(mode === 'sidebar'));
    open.setAttribute('aria-expanded', String(mode === 'sidebar'));
    localStorage.setItem('hub-nav-mode', mode);
    if (focusTarget) focusTarget.focus();
  }

  close.addEventListener('click', () => setMode('compact', open));
  open.addEventListener('click', () => setMode('sidebar', close));
  toDock.addEventListener('click', () => setMode('dock', toSidebar));
  toSidebar.addEventListener('click', () => setMode('sidebar', toDock));
  navigation.querySelectorAll('.nav-btn').forEach(button => {
    button.title = button.querySelector('.label').textContent;
    button.setAttribute('aria-label', button.title);
  });
  setMode(initialMode);
}

export function initLayout() {
  initNavigation();
  const form=byId('input-tp-form-url');
  disclosure(form.closest('.card'),Boolean(form.value && byId('select-tp-campus').value));
  const more=document.createElement('details');
  more.className='copy-options';
  more.innerHTML='<summary>Tùy chọn sao chép</summary>';
  byId('btn-copy-zalo-bottom').after(more);
  more.append(byId('btn-copy-zalo-homework'),byId('btn-copy-zalo-all'));
  more.addEventListener('click',e=>{if(e.target.closest('button')) more.open=false;});
  const reset=byId('btn-reset-draft-from-lms');
  const menu=document.createElement('details');
  menu.className='reset-options';
  menu.hidden=reset.style.display==='none';
  menu.innerHTML='<summary>Tùy chọn</summary>';
  reset.before(menu);
  menu.append(reset);
  reset.addEventListener('click',()=>{menu.open=false;});
}
