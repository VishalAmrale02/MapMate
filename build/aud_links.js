function linkRows(id, links) {
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:8px"><span class="sub">Proof links (optional): hotel website, Google Maps, booking page…</span><button type="button" class="sm ghost" data-addl="${id}">+ Add link</button></div><div class="rlinks" id="${id}">${(links || []).map(l => linkRow(l.url)).join('')}</div>`;
}
const linkRow = (u = '') => `<span class="rlink"><input type="url" placeholder="https://www.booking.com/hotel/..." value="${esc(u)}"><button type="button" class="rx" title="Remove this link" aria-label="Remove this link">×</button></span>`;
function wireLinks(root) {
  root.querySelectorAll('[data-addl]').forEach(b => b.onclick = e => { e.preventDefault(); const box = root.querySelector('#' + b.dataset.addl); box.insertAdjacentHTML('beforeend', linkRow()); wireLinks(root); box.lastElementChild.querySelector('input').focus(); });
  root.querySelectorAll('.rlink .rx').forEach(x => x.onclick = e => { e.preventDefault(); x.closest('.rlink').remove(); });
}
const badLink = (root, id) => [...root.querySelectorAll(`#${id} input`)].map(i => i.value.trim()).find(u => u && !/^https?:\/\/[^\s/]+\.[^\s]+/i.test(u));
const readLinks = (root, id) => [...new Set([...root.querySelectorAll(`#${id} input`)].map(i => i.value.trim()).filter(Boolean))].slice(0, 30).map(url => ({ url, site: siteOfUrl(url) }));
