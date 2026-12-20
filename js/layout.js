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

export function initLayout() {
  const toggle=byId('compact-nav');
  const setCompact=compact=>{
    document.body.classList.toggle('compact',compact);
    toggle.textContent=compact?'›':'‹';
    toggle.setAttribute('aria-expanded',String(!compact));
    toggle.setAttribute('aria-label',compact?'Mở thanh bên':'Thu gọn thanh bên');
  };
  setCompact(localStorage.getItem('hub-compact')==='1');
  toggle.onclick=()=>{
    const compact=!document.body.classList.contains('compact');
    setCompact(compact);
    localStorage.setItem('hub-compact',compact?'1':'0');
  };
  document.querySelectorAll('.nav-btn').forEach(b=>{
    b.title=b.querySelector('.label').textContent;
    b.setAttribute('aria-label',b.title);
  });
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
