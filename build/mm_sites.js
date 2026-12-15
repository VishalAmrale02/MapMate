// ---------- MapMate decision layer, Websites table (Booking.com / Expedia / Hotels.com + also known as), Complete alert ----------
const MM_SITES3 = ['Booking.com', 'Expedia', 'Hotels.com'];
const MM_SUGV = { Same: 'Same', Different: 'Different', Error: 'Same', 'Not an Error': 'Different' };
// The audit's verdict is kept. Only when it says Needs Manual Check while its own findings lean one way (the audit's suggestion, or two
// separate listings on one site), MapMate shows that leaning with Low confidence and says so. No research of its own, no guess.
function mmLean(row) {
  const d = (row && row.data) || {}, v = L(row && row.verdict);
  if (v !== 'Need Manual Check') return { v, conf: d.confidence || null, lean: false };
  const sug = MM_SUGV[d.auditSuggestion] || MM_SUGV[(d.suggestion || {}).decision];
  if (sug) return { v: sug, conf: 'Low', lean: true, note: `The audit marked this Needs Manual Check (${d.scenario || 'not confirmed'}). Its own findings lean ${sug}, so MapMate shows ${sug} with Low confidence: please confirm.` };
  const dw = d.doubleWeb;
  if (dw && dw.count >= 2) return { v: 'Different', conf: 'Low', lean: true, note: `The audit marked this Needs Manual Check: ${dw.site} has ${dw.count} separate listings (${dw.kind}). Separate listings usually mean different hotels, so MapMate shows Different with Low confidence: please confirm.` };
  return { v, conf: d.confidence || 'Low', lean: false };
}
const MM_AKA_RX = /also known as|formerly|renamed|re-?brand|old name|previous(?:ly)? (?:name|called)|now (?:shows|called|named|operates)|a\.?k\.?a\.?\b|other name|known as/i;
const MM_UNSURE_RX = /possibl|may be|might|likely|unconfirmed|not confirmed|please confirm|probably|perhaps|could be|unclear|\bnot (?:listed|shown|found|linked|mentioned)\b|\bno (?:link|proof|mention)\b/i;
const MM_OYO_RX = /\b(oyo|capital o|collection o|townhouse|flagship|spot on|silver ?key|sunday|palette|smart o)\b/i;
function mmAkaOf(d) {   // also-known-as items from the audit's result: its aka list + proof links that say "also / formerly known as"
  const out = [], seen = new Set();
  const add = (x, from) => { const url = x.url || ''; if (seen.has(url + (x.name || ''))) return; seen.add(url + (x.name || ''));
    const text = x.whatItShows || x.why || '', sure = from === 'aka' ? !MM_UNSURE_RX.test(text) && x.confirmed !== false : !MM_UNSURE_RX.test(text);
    out.push({ name: x.name || '', url, src: x.site || cmpHost(url) || 'web', text, sure, forMaster: x.forMaster || '' }); };
  const owner = u => { const l = (d.listings || []).find(l => l.url === u); return l ? l.forMaster : ''; };   // an AKA list on a hotel's own listing belongs to that hotel
  (d.aka || []).forEach(x => add({ ...x, forMaster: x.forMaster || owner(x.url) }, 'aka'));
  (d.links || []).filter(x => MM_AKA_RX.test(x.whatItShows || '')).forEach(x => add({ ...x, forMaster: x.forMaster || owner(x.url) }, 'link'));
  return out;
}
const mmAkaSearched = d => (d.searches || []).some(q => MM_AKA_RX.test(q) || /renamed|formerly|also known/i.test(q));
function mmWhoIdx(f, R) { f = String(f || '').replace(/^M/i, ''); if (!f || /^both$/i.test(f)) return 'both'; const i = cmpAudHotel(f, R); return i < 0 ? 'both' : i; }
// one small table per hotel: Booking.com / Expedia / Hotels.com / Also known as. d = the audit's data, or null for a Fast / free check
function mmSitesModel(R, p, d) {
  const hs = [p.i, p.j], hotels = R.hs;
  const oyo = hs.some(k => MM_OYO_RX.test((hotels[k] || {}).HotelName || ''));
  if (!d) {   // Fast / free check: the 3 sites are not searched; open data names are only "possible"
    const W = CMP.web;
    return { fast: true, oyo, hotels: hs.map(k => {
      const pasted = cmpLinksOf(k);
      const sites = MM_SITES3.map(s => { const pl = pasted.filter(l => l.site === s && l.id);
        return { site: s, found: pl.map(l => ({ url: l.url, label: `${s} ${l.id}`, sub: 'your pasted link (not checked by the audit)' })), status: pl.length ? '' : 'Not searched in Fast check' }; });
      const w = W && W[k], aka = w ? cmpEff(k).aka.map(n => ({ name: n.name, url: n.url, src: n.src, sure: false, text: '' })) : [];
      const akaNone = !W || (w && ['waiting', 'checking'].includes(w.state)) ? 'Searching OpenStreetMap, Wikidata and Wikipedia…' : 'Searched OpenStreetMap, Wikidata and Wikipedia: nothing found (the booking sites are searched only in the Full audit)';
      return { k, name: hotels[k].HotelName, sites, aka, akaNone };
    }), other: [] };
  }
  const listings = d.listings || [], dws = new Set((d.doubleWebAll || (d.doubleWeb ? [d.doubleWeb] : [])).filter(x => x && x.count >= 2).map(x => x.site));
  const aka = mmAkaOf(d), searched = mmAkaSearched(d), ss = d.siteStatus || {};
  const other = (d.links || []).filter(x => !MM_SITES3.includes(x.site) && !MM_AKA_RX.test(x.whatItShows || ''));
  return { fast: false, oyo, hotels: hs.map(k => {
    const sites = MM_SITES3.map(s => {
      const all = listings.filter(l => l.site === s), mine = all.filter(l => { const w = mmWhoIdx(l.forMaster, R); return w === 'both' || w === k; });
      const st = String(ss[s] || '').toLowerCase();
      const status = mine.length ? '' : /block/.test(st) ? 'Blocked: the site could not be searched' : /not checked/.test(st) ? 'Not checked (the online check did not finish)' : all.length ? 'Not found for this hotel (searched)' : 'Not found (searched)';
      return { site: s, dw: dws.has(s), found: mine.map(l => ({ url: l.url, label: `${l.name || s}${l.id ? ' (' + l.id + ')' : ''}`, sub: [l.address, mmWhoIdx(l.forMaster, R) === 'both' ? 'shared by both hotels' : ''].filter(Boolean).join(' · ') })), status };
    });
    const ak = aka.filter(x => { const w = mmWhoIdx(x.forMaster, R); return w === 'both' || w === k; });
    return { k, name: hotels[k].HotelName, sites, aka: ak, akaNone: searched ? 'Searched, nothing found' : 'No also-known-as search was recorded for this pair' };
  }), other, searched };
}
function mmSitesHtml(R, p, d) {
  const M = mmSitesModel(R, p, d), a = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>`;
  const akaCell = h => {
    const sure = h.aka.filter(x => x.sure), maybe = h.aka.filter(x => !x.sure);
    const li = x => `${x.name ? `<b>${esc(x.name)}</b> ` : ''}${x.url ? a(x.url, x.src) : esc(x.src)}${x.text ? ` <span class="sub">${esc(x.text)}</span>` : ''}`;
    if (!sure.length && !maybe.length) return `<span class="sub${M.oyo && !M.fast && !M.searched ? ' mis' : ''}">${esc(h.akaNone)}</span>`;
    return (sure.length ? `<div><span class="okm">Confirmed</span><br>${sure.map(li).join('<br>')}</div>` : '') + (maybe.length ? `<div><span class="mmmaybe">Possible, please confirm</span><br>${maybe.map(li).join('<br>')}</div>` : '');
  };
  const one = h => `<div class="mmsite"><div class="mmsiteh">${h.k + 1}. ${esc(h.name)}</div><table class="kp mmsitet"><tbody>
    ${h.sites.map(s => `<tr><th>${s.dw ? `<span class="dwred">${esc(s.site)}</span>` : esc(s.site)}</th><td>${s.found.length ? `<span class="okm">Found</span>${s.dw ? ' <span class="dwred">double web</span>' : ''}<br>${s.found.map(f => `${a(f.url, f.label)}${f.sub ? ` <span class="sub">${esc(f.sub)}</span>` : ''}`).join('<br>')}` : `<span class="sub">${esc(s.status)}</span>`}</td></tr>`).join('')}
    <tr><th>Also known as${M.oyo ? ' <span class="mmreq">required for OYO / Capital O</span>' : ''}</th><td>${akaCell(h)}</td></tr></tbody></table></div>`;
  return `<div class="mmsites"><div class="mmph"><b>Websites</b> <span class="sub">${M.fast ? 'Fast check: the 3 booking sites are searched only in the Full audit' : 'Booking.com, Expedia and Hotels.com for each hotel'}</span></div><div class="mmsitesg">${M.hotels.map(one).join('')}</div>
    ${M.other.length ? `<div class="pline"><b>Found on other sites</b> <span class="sub">(not one of the 3 main sites)</span><br>${M.other.map(x => `${a(x.url, x.site || cmpHost(x.url))} <span class="sub">${esc(x.whatItShows || '')}</span>`).join('<br>')}</div>` : ''}</div>`;
}
function mmSitesText(R, p, d) {
  const M = mmSitesModel(R, p, d);
  return M.hotels.map(h => `Websites - hotel ${h.k + 1}: ${h.name}\n` + h.sites.map(s => `  ${s.site}${s.dw ? ' (DOUBLE WEB)' : ''}: ${s.found.length ? 'Found ' + s.found.map(f => `${f.label} ${f.url}`).join(' ; ') : s.status}`).join('\n')
    + `\n  Also known as: ${h.aka.length ? h.aka.map(x => `${x.sure ? 'confirmed' : 'possible, please confirm'}: ${x.name || x.src} ${x.url}`).join(' ; ') : h.akaNone}`).join('\n')
    + (M.other.length ? `\n  Other sites (not one of the 3 main sites): ${M.other.map(x => `${x.site || cmpHost(x.url)} ${x.url}`).join(' ; ')}` : '');
}
// ---------- "Complete in 0:52": sound, browser notification when on another tab, tab title ----------
const MM_TITLE = document.title;
function mmDone(kind, ms) {
  const t = `${kind} complete in ${cmpAudClock(ms)}`;
  try { const A = window.AudioContext || window.webkitAudioContext, ac = new A(); [0, .18].forEach((at, n) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = n ? 1175 : 880; g.gain.setValueAtTime(.0001, ac.currentTime + at); g.gain.exponentialRampToValueAtTime(.18, ac.currentTime + at + .02); g.gain.exponentialRampToValueAtTime(.0001, ac.currentTime + at + .16); o.connect(g); g.connect(ac.destination); o.start(ac.currentTime + at); o.stop(ac.currentTime + at + .18); }); setTimeout(() => ac.close(), 800); } catch (e) {}
  document.title = 'Result ready · MapMate';
  if (!document.hidden) setTimeout(() => { if (/^Result ready/.test(document.title)) document.title = MM_TITLE; }, 10000);
  if (document.hidden) {
    try { if (window.Notification && Notification.permission === 'granted') { const n = new Notification('MapMate: result ready', { body: t }); n.onclick = () => { window.focus(); n.close(); }; } } catch (e) {}
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && /^Result ready/.test(document.title)) setTimeout(() => { document.title = MM_TITLE; }, 4000); });
function mmAskNotify() { try { if (window.Notification && Notification.permission === 'default') Notification.requestPermission(); } catch (e) {} }
