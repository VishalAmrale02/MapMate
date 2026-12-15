// ---------- modal ----------
function modal({ title, body, buttons, onOpen }) {
  return new Promise(resolve => {
    const root = $('modalRoot');
    root.innerHTML = `<div class="modal-bg"><div class="modal" role="dialog" aria-modal="true"><div class="mh">${esc(title)}</div><div class="mb">${body}</div><div class="mf">${buttons.map((b, i) => `<button class="${b.cls || ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div></div></div>`;
    const done = v => { root.innerHTML = ''; resolve(v); };
    root.querySelectorAll('[data-i]').forEach(btn => btn.onclick = () => {
      const b = buttons[+btn.dataset.i];
      if (b.validate) { const err = b.validate(root); if (err) { root.querySelector('.merr').textContent = err; return; } }
      done(b.value === undefined ? b.label : (typeof b.value === 'function' ? b.value(root) : b.value));
    });
    root.querySelector('.modal-bg').onclick = e => { if (e.target.classList.contains('modal-bg')) done(null); };
    if (onOpen) onOpen(root);
  });
}
const confirmBox = (title, text, yes = 'Yes', no = 'No', danger) => modal({ title, body: `<div>${text}</div>`, buttons: [{ label: no, cls: 'ghost', value: false }, { label: yes, cls: danger ? 'danger solid' : '', value: true }] });
