// ---------- Check with AI: one prompt per AI (web search first), a tip per button, and "Paste the AI's answer" ----------
// The pasted answer is read in the prompt's fixed format. Every Booking.com / Expedia / Hotels.com link is checked with the audit's own
// property-page rule (common.py listing_id: a real property page, not a search, city or list page) and the hotel name in the link must
// match one of these hotels. Only links that pass are shown as Verified; MapMate cannot open the pages itself (the sites block it).
const MM_AI_TIP = {
  Claude: 'Turn on Web search first: the slider or + button under the message box.',
  ChatGPT: 'Turn on Search first: the + button under the message box, then Web search.',
  Gemini: 'Gemini searches Google by itself. If the answer has no links, ask it to search the web.',
  'Duck.ai': 'Choose a model with web search and switch search on under the box, if shown.' };
const MM_AI_FIRST = {
  Claude: 'Turn on your Web search tool (the slider or + button under the message box) and use it for this answer.',
  ChatGPT: 'Use Search (web browsing) for this answer. If Search is off, turn it on first (+ under the message box, then Web search).',
  Gemini: 'Use Google Search to check the live web for this answer.',
  'Duck.ai': 'Use web search for this answer.' };
const mmAiFirst = ai => `FIRST: ${MM_AI_FIRST[ai] || 'Turn on or use your web search / browsing for this answer.'} If you cannot browse the web, reply only: "I cannot browse the web, so I cannot check this." Do not answer from memory.\n\n`;
const MM_AIHS = {}; let MM_AIN = 0;   // hotels of each Check with AI bar, for its Paste button

// the audit's listing_id (kit common.py), line for line
function mmSiteOf(host) {
  host = String(host || '').toLowerCase().split(':')[0];
  if (/(^|\.)booking\.com$/.test(host)) return 'Booking.com';
  if (/(^|\.)expedia\.[a-z.]+$/.test(host)) return 'Expedia';
  if (/(^|\.)(hotels|hoteles|hoteis)\.com(\.[a-z]{2})?$/.test(host) || /(^|\.)hotels\.com\.au$/.test(host)) return 'Hotels.com';
  return null;
}
function mmListingId(url) {
  let u; try { u = new URL(String(url || '').trim()); } catch (e) { return [null, null]; }
  if (!/^https?:$/.test(u.protocol) || !u.host) return [null, null];
  const s = mmSiteOf(u.host), p = u.pathname; let m;
  if (s === 'Booking.com') { m = p.match(/^\/hotel\/([a-z]{2})\/([^/?#]+?)(\.[a-z]{2}(-[a-z]{2,4})?)?\.html$/i); return [s, m ? `${m[1].toLowerCase()}/${m[2].toLowerCase()}` : null]; }
  if (s === 'Expedia') { m = p.match(/\.h(\d+)\.Hotel-/i) || p.match(/^\/h(\d+)\.Hotel-/i); return [s, m ? 'h' + m[1] : null]; }
  if (s === 'Hotels.com') { m = p.match(/^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/ho(\d+)(\/|$)/i); if (m) return [s, 'ho' + m[1]]; m = p.match(/^\/property\/(\d+)(\/|$)/i); return [s, m ? 'p' + m[1] : null]; }
  return [null, null];
}
const MM_NAME_STOP = new Set('hotel hotels the by and inn resort apartments apartment suites suite spa a de la le hostel guest house villa b residence at of in information hotel-information html www com'.split(' '));
const mmFoldW = s => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
// which hotel the link's own words name: index, -1 (names another place), null (the link has no name in it)
function mmSlugHotel(url, hs, prefer) {
  let p = ''; try { p = decodeURIComponent(new URL(url).pathname); } catch (e) { return null; }
  const w = new Set(mmFoldW(p).filter(t => !/^\d+$/.test(t) && !/^(ho|h|p)\d+$/.test(t) && !MM_NAME_STOP.has(t) && t.length >= 2));
  if (!w.size) return null;
  // the name's longest word (its most telling one, e.g. "corvatsch" in "Hotel Corvatsch Chile") must be in the link, and at least half of its words
  const score = hs.map(h => { const t = mmFoldW(h.HotelName).filter(x => x.length >= 3 && !MM_NAME_STOP.has(x) && !/^\d+$/.test(x)); if (!t.length) return 0;
    const key = t.reduce((a, b) => b.length > a.length ? b : a); return w.has(key) ? t.filter(x => w.has(x)).length / t.length : 0; });
  if (prefer != null && score[prefer] >= 0.5) return prefer;
  const best = score.indexOf(Math.max(...score));
  return score[best] >= 0.5 ? best : -1;
}
function mmLinkCheck(url, expect, hs, k) {
  const [s, id] = mmListingId(url), r = { url, site: s || expect || cmpHost(url), id, ok: false, why: '', hotel: k };
  if (!s) { r.why = 'not a Booking.com, Expedia or Hotels.com link'; return r; }
  if (expect && s !== expect) { r.why = `a ${s} link on the ${expect} line`; return r; }
  if (!id) { r.why = 'not a property page (a search, city or list page)'; return r; }
  const h = mmSlugHotel(url, hs, k);
  if (h == null) { r.why = 'property page, but the link does not show the hotel name (open it to check)'; return r; }
  if (h < 0) { r.why = 'the hotel name in the link is not one of these hotels'; return r; }
  r.ok = true; r.hotel = h; return r;
}

// read the fixed answer format (also with ChatGPT / Gemini markdown: bold, bullets, [text](link))
function mmAiParse(text) {
  let t = String(text || '').replace(/\r/g, '');
  t = t.replace(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, ' $2 ').replace(/\*\*|__|`/g, '').replace(/^[ \t]*[•·*]\s+/gm, '- ').replace(/^#+\s*/gm, '');
  const urls = s => (String(s).match(/https?:\/\/[^\s<>"')\]]+/g) || []).map(u => u.replace(/[.,;:]+$/, ''));
  const siteIn = s => /booking/i.test(s) ? 'Booking.com' : /expedia/i.test(s) ? 'Expedia' : /hotels\.com/i.test(s) ? 'Hotels.com' : '';
  const P = { fields: {}, verdict: '', confidence: '', reason: '', hotels: [], doubleWeb: [], aka: [], possible: [], proof: [], manual: '', cannot: false };
  P.cannot = /(cannot|can't|can not|unable to|not able to) (browse|access the (web|internet)|search the web|open (web )?pages)|no (web|internet|browsing) access|do not have (web|internet|browsing)/i.test(t);
  const item = (arr, s) => { s = s.replace(/^[-–]\s*/, '').trim(); if (!s || /^(none|not found|n\/a|-)\.?$/i.test(s)) return;
    const us = urls(s), name = s.replace(/https?:\/\/\S+/g, ' ').split(/\s+[-–—]\s+|\s*\(/)[0].replace(/[:\s]+$/, '').trim();
    arr.push({ text: s, name, urls: us, what: s.replace(/https?:\/\/\S+/g, ' ').replace(name, '').replace(/^[\s\-–—:,]+|[\s,]+$/g, '').replace(/\s+/g, ' ') }); };
  let sec = '', cur = null;
  for (const raw of t.split('\n')) {
    const l = raw.trim(); if (!l) continue; let m;
    if ((m = l.match(/^verdict\s*[:\-–]\s*(.*)$/i))) { P.verdict = /\bdifferent\b/i.test(m[1]) ? 'Different' : /\bsame\b/i.test(m[1]) ? 'Same' : ''; sec = ''; continue; }
    if ((m = l.match(/^confidence\s*[:\-–]\s*(.*)$/i))) { const c = (m[1].match(/high|medium|low/i) || [''])[0]; P.confidence = c ? c[0].toUpperCase() + c.slice(1).toLowerCase() : ''; continue; }
    if ((m = l.match(/^reason\s*[:\-–]\s*(.*)$/i))) { P.reason = m[1].trim(); sec = ''; continue; }
    if (/^field check\s*:?\s*$/i.test(l)) { sec = 'fc'; continue; }
    if (sec === 'fc' && (m = l.match(/^-?\s*(name|address|country code|country)\s*[:\-–]\s*(match|mismatch|missing)\b\s*[-–—:,]?\s*(.*)$/i))) { P.fields[m[1].toLowerCase().replace(' ', '_')] = { status: m[2][0].toUpperCase() + m[2].slice(1).toLowerCase(), note: m[3].trim() }; continue; }
    if ((m = l.match(/^hotel\s*(\d)\b\s*(?:[-–—:]\s*(.*))?$/i))) { cur = { n: +m[1], name: (m[2] || '').trim(), sites: {} }; P.hotels.push(cur); sec = 'hotel'; continue; }
    if ((m = l.match(/^double web\s*[:\-–]\s*(.*)$/i))) { sec = 'dw'; if (!/^none\b/i.test(m[1].trim()) && urls(m[1]).length) P.doubleWeb.push({ site: siteIn(m[1]), urls: urls(m[1]), text: m[1] }); continue; }
    if ((m = l.match(/^also known as\s*[:\-–]\s*(.*)$/i))) { sec = 'aka'; P.akaSeen = true; item(P.aka, m[1]); continue; }
    if ((m = l.match(/^possible,?\s*not confirmed\s*[:\-–]\s*(.*)$/i))) { sec = 'pos'; item(P.possible, m[1]); continue; }
    if ((m = l.match(/^proof links?\s*[:\-–]\s*(.*)$/i))) { sec = 'proof'; item(P.proof, m[1]); continue; }
    if ((m = l.match(/^manual check recommended\s*[:\-–]\s*(.*)$/i))) { P.manual = m[1].trim(); continue; }
    if (sec === 'hotel' && (m = l.match(/^-?\s*(booking(?:\.com)?|expedia|hotels\.com)\s*[:\-–]\s*(.*)$/i))) {
      const s = siteIn(m[1]); cur.sites[s] = { text: m[2], urls: urls(m[2]), notFound: /not found/i.test(m[2]) && !urls(m[2]).length, dw: /double web/i.test(m[2]) }; continue; }
    if (sec === 'aka') item(P.aka, l); else if (sec === 'pos') item(P.possible, l); else if (sec === 'proof') item(P.proof, l);
    else if (sec === 'dw' && urls(l).length) P.doubleWeb.push({ site: siteIn(l), urls: urls(l), text: l });
  }
  return P;
}

// MapMate's check of the parsed answer -> one row in the audit's own result format (only verified links are put in it)
function mmAiCheck(P, hs) {
  const ok = [], bad = [], seen = new Set();
  const forH = {};   // url -> the hotels the AI gave it for
  const add = (c, ctx, k) => { if (k != null) (forH[c.url] = forH[c.url] || new Set()).add(k); if (seen.has(c.url)) return; seen.add(c.url); (c.ok ? ok : bad).push({ ...c, ctx }); };
  P.hotels.forEach(h => Object.entries(h.sites).forEach(([s, x]) => x.urls.forEach(u => add(mmLinkCheck(u, s, hs, h.n - 1), `Hotel ${h.n}, ${s}`, h.n - 1))));
  P.doubleWeb.forEach(x => x.urls.forEach(u => add(mmLinkCheck(u, x.site || null, hs, null), 'Double web')));
  const akaOk = [], other = [];
  [['aka', P.aka], ['possible', P.possible], ['proof', P.proof]].forEach(([kind, arr]) => arr.forEach(x => x.urls.forEach(u => {
    const [s] = mmListingId(u), c = s ? mmLinkCheck(u, null, hs, null) : { url: u, site: cmpHost(u), ok: false, why: 'MapMate cannot open this page to check it' };
    if (seen.has(u)) return; seen.add(u);
    if (c.ok && kind === 'aka') akaOk.push({ url: u, site: c.site, whatItShows: `Also known as ${x.name}${x.what ? ' - ' + x.what : ''} (from the AI; property page checked)` });
    else if (c.ok) ok.push({ ...c, ctx: kind === 'proof' ? 'Proof link' : 'Possible name' });
    else other.push({ ...c, ctx: kind === 'aka' ? `Also known as: ${x.name}` : kind === 'possible' ? `Possible name: ${x.name}` : `Proof: ${x.what || x.name}` });
  })));
  const listings = ok.filter(c => MM_SITES3.includes(c.site) && c.id).map(c => ({ site: c.site, url: c.url, id: c.id, name: `${cmpHost(c.url)}`, address: `Verified · ${forH[c.url] && forH[c.url].size > 1 ? 'given for both hotels' : 'hotel ' + (c.hotel + 1)}`, forMaster: '' }));
  const uniq = [], ids = new Set(); listings.forEach(l => { const k = l.site + l.id; if (!ids.has(k)) { ids.add(k); uniq.push(l); } });
  const dwAll = MM_SITES3.map(s => { const ls = uniq.filter(l => l.site === s); return ls.length >= 2 ? { site: s, count: ls.length, kind: 'separate listings, verified by MapMate', listings: ls } : null; }).filter(Boolean);
  const both = ok.some(c => c.id && MM_SITES3.includes(c.site) && ((forH[c.url] && forH[c.url].has(0) && forH[c.url].has(1)) || [0, 1].every(k => mmSlugHotel(c.url, [hs[k]], 0) === 0)));
  let v = P.verdict, manual = '';
  if (dwAll.length && v !== 'Different') { manual = `the AI said ${v || 'nothing'}, but ${dwAll[0].site} has ${dwAll[0].count} separate listings`; v = 'Different'; }
  if (!v) { v = both || akaOk.length ? 'Same' : 'Different'; manual = manual || 'the AI answer has no clear verdict'; }
  if (!manual && P.cannot) manual = 'the AI could not browse the web';
  if (!manual && P.manual) manual = P.manual;
  if (!manual && P.confidence === 'Low') manual = P.reason || 'the AI was not sure';
  const wrong = bad.find(c => /not one of these hotels/.test(c.why));
  if (!manual && wrong) manual = `the AI gave a ${wrong.site} link for another hotel`;
  if (!manual && P.doubleWeb.length && !dwAll.length) manual = "the AI's double web links could not be verified";
  if (!manual && !ok.length && !akaOk.length) manual = bad.length + other.length ? "none of the AI's links could be verified" : 'the AI gave no links';
  if (!manual && v === 'Same' && !both && !akaOk.length && !(P.reason && /identical|same name and address|exactly the same/i.test(P.reason))) manual = 'no verified link shows they are one property';
  const siteStatus = {}; MM_SITES3.forEach(s => { siteStatus[s] = uniq.some(l => l.site === s) ? 'found' : P.hotels.every(h => !h.sites[s] || h.sites[s].notFound) ? 'not found (AI)' : 'link not verified'; });
  const data = { reasonShort: P.reason || '(the AI gave no reason)', confidence: manual ? 'Low' : (P.confidence || 'Medium'), manualReason: manual, listings: uniq, siteStatus,
    doubleWeb: dwAll[0] || null, doubleWebAll: dwAll, aka: akaOk, links: ok.filter(c => !MM_SITES3.includes(c.site)).map(c => ({ url: c.url, site: c.site, whatItShows: c.ctx })), scenario: 'From AI (checked by MapMate)',
    searches: P.akaSeen ? ['also known as (searched by the AI)'] : [] };
  return { row: { verdict: v, data }, ok, bad: bad.concat(other), v, manual, conf: data.confidence };
}

const mmAuditLine = (ai, au) => !au || !au.verdict ? 'No MapMate full audit result for this pair yet, so there is nothing to compare with.'
  : ai === au.verdict ? `The AI and the audit agree: ${ai}.` : `AI says ${ai}, audit says ${au.verdict} - check the proof links.`;
function mmAiResultHtml(hs, P, C, au, aiName, savedAt) {
  const R = { hs, pairs: [{ i: 0, j: 1 }] }, lk = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>`;
  if (aiName === MM_CLAUDE_AI && C.row && C.row.data) C.row.data.scenario = 'From Claude (checked by MapMate)';
  const vOk = C.ok.filter(c => c.site), card = cmpAudHtml(R, [C.row], { title: aiName === MM_CLAUDE_AI ? 'From Claude (checked by MapMate)' : 'From AI (checked by MapMate)', sub: `${aiName === MM_CLAUDE_AI ? "Claude's answer through the MapMate connector" : aiName ? aiName + ' answer' : 'AI answer'}${savedAt ? ' · saved ' + fmtDT(savedAt) : ''} · links checked with the audit's property-page rule`, saved: true, noFix: true, noAi: true, only: 0 });
  const cmp = `<div class="pline mmaicmp ${au && au.verdict && au.verdict !== C.v ? 'mis' : ''}"><b>${esc(mmAuditLine(C.v, au))}</b>${au && au.at ? ` <span class="sub">(audit of ${esc(fmtDT(au.at))})</span>` : ''}</div>`;
  const links = `<div class="pline"><b>Every link in the AI's answer</b> <span class="sub">(Verified = a real ${MM_SITES3.join(' / ')} property page whose name matches the hotel; MapMate cannot open the pages, so open them to confirm)</span><br>${
    vOk.map(c => `<span class="okm">Verified</span> ${lk(c.url, `${c.site}${c.id ? ' ' + c.id : ''}`)} <span class="sub">${esc(c.ctx)} · hotel ${c.hotel + 1}</span>`).concat(
    C.bad.map(c => `<span class="mis">Not verified</span> ${lk(c.url, c.site || cmpHost(c.url))} <span class="sub">${esc(c.ctx)} · ${esc(c.why)}</span>`)).join('<br>') || '<span class="sub">The answer has no links.</span>'}</div>`;
  const fk = Object.keys(MM_FLAB).filter(k => P.fields && P.fields[k]), fcCls = { Match: 'okm', Mismatch: 'mis', Missing: 'sub' };
  const fch = fk.length ? `<div class="mmfc${/likely not|different country code/i.test((P.fields.country_code || {}).note || '') ? ' strong' : ''}"><div class="mmph"><b>Field check by the AI</b></div><table class="mmfct">${fk.map(k => `<tr><td>${MM_FLAB[k]}</td><td><span class="${fcCls[P.fields[k].status]}">${P.fields[k].status}</span></td><td class="sub">${esc(P.fields[k].note)}</td></tr>`).join('')}</table></div>` : '';
  const warn = P.cannot ? '<div class="mmmanual">The AI said it cannot browse the web. Turn on its web search and ask again.</div>' : '';
  return `<div class="mmaires"><div class="mmph"><b>AI answer, checked by MapMate</b> <button type="button" class="link mmfl" data-fold="aires" data-what="result"></button></div><div data-foldbox="aires">${mmSees() ? cmp : ''}${warn}${card}${fch}${links}</div></div>`;
}

async function mmAiPaste(hs, mode, saved) {
  hs = (hs || []).filter(h => h && h.HotelName); if (hs.length < 2) return;
  const key = cmpPKey(hs[0], hs[1]);
  await modal({ title: saved ? 'Saved AI answer' : "Paste the AI's answer", body: `<div class="mmaipaste">
      <div class="sub">${hs.map((h, k) => `${k + 1}. ${esc(h.HotelName)} <span class="sub">${esc(h.CityName || '')}</span>`).join('<br>')}</div>
      ${saved ? '' : `<div class="mmph"><b>Paste box</b> <button type="button" class="link mmfl" data-fold="aipaste" data-what=""></button></div><div data-foldbox="aipaste"><label class="f">Which AI <select id="mmaiwho"><option>ChatGPT</option><option>Gemini</option><option>Claude</option><option>Duck.ai</option><option>Other</option></select></label>
      <label class="f">The AI's whole answer <textarea id="mmaitext" rows="9" placeholder="Copy the AI's whole answer (Verdict, Confidence, Reason, the links...) and paste it here."></textarea></label>
      <div><button type="button" id="mmaigo">Check the answer</button> <span class="sub">Saved in your History. Does not count in the daily full-audit limit.</span></div></div>`}
      <div id="mmaiout"></div><div class="msg bad merr"></div></div>`,
    buttons: [{ label: 'Close', cls: 'ghost', value: null }],
    onOpen: root => {
      root.querySelector('.modal').classList.add('wide');
      const out = root.querySelector('#mmaiout'); mmFoldApply();
      const show = async (text, who, at, auSaved) => {
        const P = mmAiParse(text), C = mmAiCheck(P, hs);
        let au = auSaved || null;
        const live = CMP_AUD.R && CMP_AUD.rows.length && CMP_AUD.R.pairs.findIndex(p => cmpPKey(CMP_AUD.R.hs[p.i], CMP_AUD.R.hs[p.j]) === key);
        if (!au && live != null && live >= 0 && CMP_AUD.rows[live]) au = { verdict: mmLean(CMP_AUD.rows[live], CMP_AUD.R, CMP_AUD.R.pairs[live]).v };
        if (!au) au = await rpc('mapmate_ai_audit_for', { p_key: key }).catch(() => null);
        out.innerHTML = mmAiResultHtml(hs, P, C, au, who, at); mmFoldApply();
        out.querySelectorAll('[data-audcp]').forEach(b => b.onclick = () => mmCopy(b.dataset.audcp).then(() => toast('Copied')));
        return { P, C, au };
      };
      const quiet = !mmSees();   // results hidden from users: the answer is saved for the admin, not shown as a result
      if (saved) { if (quiet || !saved.answer) { out.innerHTML = '<div class="msg">Saved for the admin. MapMate\'s result is hidden for users.</div>'; return; } show(saved.answer, saved.ai, saved.created_at, saved.audit_verdict ? { verdict: saved.audit_verdict } : null); return; }
      root.querySelector('#mmaigo').onclick = async () => {
        const text = root.querySelector('#mmaitext').value, who = root.querySelector('#mmaiwho').value;
        if (text.trim().length < 20) { root.querySelector('.merr').textContent = "Paste the AI's whole answer first."; return; }
        root.querySelector('.merr').textContent = '';
        let P, C, au = null;
        if (quiet) { P = mmAiParse(text); C = mmAiCheck(P, hs); out.innerHTML = '<div class="msg">Saving…</div>'; } else ({ P, C, au } = await show(text, who));
        try {
          await rpc('mapmate_ai_save', { p_pair_key: key, p_names: hs.map(h => h.HotelName), p_ai: who, p_verdict: C.v, p_confidence: C.conf, p_manual: C.manual || null, p_answer: text.slice(0, 20000),
            p_parsed: { verdict: P.verdict, confidence: P.confidence, verified: C.ok.length, notVerified: C.bad.length, mode: mode || MODE, hotels: hs.map(h => Object.fromEntries(['HotelName', ...MM_ADDR_KEYS].filter(k => h[k]).map(k => [k, String(h[k])]))) } });
          if (quiet) out.innerHTML = '<div class="msg ok">Saved. Your admin can see it in All history. MapMate\'s result is hidden for users.</div>';
          toast(quiet ? 'Saved for the admin' : 'Checked and saved in your History'); mmAiSavedBar();
        } catch (e) { if (quiet) out.innerHTML = `<div class="msg bad">Not saved: ${esc(e.message)}</div>`; toast('Not saved: ' + e.message); }
      };
    } });
}
// saved AI answers for the hotels on the Compare page (everyone's), shown under the Check with AI bar
async function mmAiSavedBar() {
  const b = $('mmaisaved'); if (!b) return;
  const hs = CMP.hotels.map(mmHotel).filter(Boolean); if (hs.length < 2) { b.innerHTML = ''; return; }
  const key = cmpPKey(hs[0], hs[1]);
  let rows = []; try { rows = await rpc('mapmate_ai_list', { p_keys: [key] }); } catch (e) { b.innerHTML = ''; return; }
  MM_AISAVED = rows || [];
  b.innerHTML = MM_AISAVED.length ? `<div class="mmaisv"><b>Saved AI answers for this pair:</b> ${MM_AISAVED.slice(0, 5).map((r, n) => `<button type="button" class="link" data-mmaisv="${n}">${esc(r.ai || 'AI')}${mmSees() ? ' · ' + esc(r.verdict || '?') : ''} · ${esc(r.name || r.email)} · ${esc(fmtDT(r.created_at))}</button>`).join(' ')}</div>` : '';
  b.querySelectorAll('[data-mmaisv]').forEach(x => x.onclick = () => mmAiPaste(hs, MODE, MM_AISAVED[+x.dataset.mmaisv]));
}
let MM_AISAVED = [];
// History: the saved AI answers (mine; everyone's on All history). Hide only hides an entry from my own view.
async function mmAiHistHtml(all, hidden, q) {
  let rows = []; try { rows = await rpc('mapmate_ai_list', { p_all: !!all, p_hidden: !!hidden }); } catch (e) { return ''; }
  const f = String(q || '').toLowerCase(); if (f) rows = rows.filter(r => [...(r.names || []), r.name, r.email, r.ai].join(' ').toLowerCase().includes(f));
  if (!rows.length) return '';
  MM_AIHIST = rows;
  const mine = r => ME && r.email === ME.email;
  return `<div class="mmaihist"><div class="mmph"><b>Saved AI answers</b> <span class="sub">(${rows.length}) · from "Paste the AI's answer" and "Ask Claude (admin)"${all ? '; every user\'s checks' : ''}; not full audits</span> <button type="button" class="link mmfl" data-fold="aihist${all ? 'all' : ''}" data-what=""></button></div>
    <div data-foldbox="aihist${all ? 'all' : ''}"><div class="tbl-wrap"><table class="mmtbl"><thead><tr><th>Date</th>${all ? '<th>User</th>' : ''}<th>Hotels</th><th>AI</th><th>Result</th><th>Audit</th><th></th></tr></thead><tbody>${rows.map((r, n) => `<tr class="${r.hidden ? 'mmhid' : ''}">
    <td>${esc(fmtDT(r.created_at))}${r.hidden ? '<br><span class="sub">hidden</span>' : ''}</td>${all ? `<td>${esc(r.name || r.email)}</td>` : ''}<td>${(r.names || []).map((h, k) => `${k + 1}. ${esc(h)}`).join('<br>')}</td><td>${esc(r.ai === MM_CLAUDE_AI ? 'From Claude (checked by MapMate)' : r.ai || '')}</td>
    ${mmSees() ? `<td>${mmVerdChips([{ verdict: r.verdict }])}${r.manual ? '<br><span class="mis">Manual check recommended</span>' : ''}</td><td>${r.audit_verdict ? mmVerdChips([{ verdict: r.audit_verdict }]) + (r.audit_verdict !== r.verdict ? '<br><span class="mis">differs</span>' : '') : '<span class="sub">none yet</span>'}</td>` : '<td colspan="2"><span class="sub">Saved for the admin</span></td>'}
    <td class="mmact">${mmSees() ? `<button class="sm" data-aih="${n}">Open</button>` : ''}${mine(r) ? `<button class="sm ghost" data-aihh="${n}">${r.hidden ? 'Unhide' : 'Hide'}</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div></div>`;
}
let MM_AIHIST = [];
function mmAiHistWire(box, reload) {
  box.querySelectorAll('[data-aih]').forEach(b => b.onclick = () => { const r = MM_AIHIST[+b.dataset.aih]; if (!r) return;
    const hs = ((r.parsed || {}).hotels || []).length ? r.parsed.hotels : (r.names || []).map(n => ({ HotelName: n, CityName: '' }));
    mmAiPaste(hs, (r.parsed || {}).mode, r); });
  box.querySelectorAll('[data-aihh]').forEach(b => b.onclick = async () => { const r = MM_AIHIST[+b.dataset.aihh]; if (!r) return;
    try { await rpcSave('mapmate_ai_hide', { p_id: r.id, p_hidden: !r.hidden }, r.hidden ? 'Shown again' : 'Hidden from your view (not deleted)'); } catch (e) { return; } reload && reload(); });
}

// ---------- Ask Claude (admin): the "Needs Claude" queue, answered by the admin's own Claude chat through the MapMate connector ----------
const MM_CLAUDE_AI = 'Claude (connector)';
const mmClaudeOn = () => !!(ME && ME.settings && +ME.settings.claude_connector === 1);
const MM_CQ_TXT = { waiting: 'Waiting for Claude. Claude checks the queue only when the admin asks it in her Claude chat.', working: 'Claude is checking this pair now…', failed: 'Claude could not finish this pair.' };
async function mmClaudeAsk(b) {
  const x = MM_AIHS[b.dataset.mmask]; if (!x) return;
  const hs = x.hs.slice(0, 2), key = cmpPKey(hs[0], hs[1]);
  const fb = b.dataset.v ? b : [...document.querySelectorAll('[data-mmask][data-v]')].find(x => x.dataset.v && x.parentNode.querySelector(`[data-mmaskst="${CSS.escape(key)}"]`));
  const free = fb && fb.dataset.v ? { verdict: fb.dataset.v, confidence: fb.dataset.c || null } : null;
  b.disabled = true;
  try {
    const r = await rpc('mapmate_claude_ask', { p_compare: (MM.cur && MM.cur.id) || null, p_pair_key: key, p_mode: x.mode || MODE,
      p_hotels: hs.map(h => Object.fromEntries(Object.entries(h).filter(([k, v]) => v != null && v !== '' && typeof v !== 'object' && String(v).length < 300))), p_free: free });
    toast(r.already ? 'This pair is already in the Needs Claude queue' : 'Added to the Needs Claude queue');
  } catch (e) { toast(e.message); b.disabled = false; return; }
  mmClaudePaint(document);
}
async function mmClaudePaint(root) {
  const els = [...root.querySelectorAll('[data-mmaskst]')]; if (!els.length) return;
  const keys = [...new Set(els.map(e => e.dataset.mmaskst))];
  let rows = []; try { rows = await rpc('mapmate_claude_status', { p_keys: keys }); } catch (e) { return; }
  let open = false;
  els.forEach(e => {
    const r = rows.find(x => x.pair_key === e.dataset.mmaskst), btn = e.parentNode.querySelector('[data-mmask]');
    if (!r) return;
    if (r.status === 'done') {
      e.innerHTML = `<span class="okm">Claude's answer is ready</span> <span class="sub">${esc(fmtDT(r.done_at))}</span> <button type="button" class="sm ghost" data-mmcans="${esc(r.answer_id)}">Open</button>`;
      if (btn) { btn.disabled = false; btn.textContent = 'Ask Claude again (admin)'; }
      e.querySelector('[data-mmcans]').onclick = () => mmClaudeOpen(r.answer_id, e.dataset.mmaskst);
    } else {
      open = open || r.status !== 'failed';
      e.innerHTML = `<span class="${r.status === 'failed' ? 'mis' : 'mmcqw'}">${esc(MM_CQ_TXT[r.status] || r.status)}</span> <span class="sub">asked ${esc(fmtDT(r.created_at))}${r.mine ? '' : ' by someone else (the answer is shared)'}</span>`;
      if (btn) btn.disabled = r.status !== 'failed';
    }
  });
  clearTimeout(mmClaudePaint.t);
  if (open) mmClaudePaint.t = setTimeout(() => mmClaudePaint(document), 20000);   // the user sees "working" and "done" without reloading
}
async function mmClaudeOpen(id, key) {
  let rows = []; try { rows = await rpc('mapmate_ai_list', { p_keys: [key] }); } catch (e) { toast(e.message); return; }
  const r = (rows || []).find(x => x.id === id); if (!r) { toast('The answer was not found'); return; }
  const hs = ((r.parsed || {}).hotels || []).length ? r.parsed.hotels : (r.names || []).map(n => ({ HotelName: n, CityName: '' }));
  mmAiPaste(hs, (r.parsed || {}).mode, r);
}
// Settings: the switch and the one connector link (only Pratiksha's Claude account uses it)
function mmVisHtml() {
  const on = +(((ME && ME.settings) || {}).show_result_to_users) === 1;
  return `<h3 class="mmh3">Result in Compare</h3><div class="mmset"><div class="mmsetrow"><span><b>Show the result to users</b> <span class="${on ? 'okm' : 'mis'}">${on ? 'SHOWN' : 'HIDDEN'}</span><br><span class="sub">${on ? 'Users see the result in Compare, as admins do.' : 'Users enter hotels (typed or pasted) and get the AI buttons (Claude, ChatGPT, Gemini, Duck.ai) with the prompt instead of the result. The database does not send them any result. Admins always see the result.'}</span></span>
    <button class="sm${on ? ' ghost' : ''}" data-visw="${on ? 0 : 1}">${on ? 'Hide from users' : 'Show to users'}</button></div></div>`;
}
function mmVisWire(box, reload) {
  box.querySelectorAll('[data-visw]').forEach(b => b.onclick = async e => { e.preventDefault();
    try { await rpcSave('mapmate_admin_setting', { p_key: 'show_result_to_users', p_value: +b.dataset.visw }, +b.dataset.visw ? 'Users now see the result' : 'The result is now hidden from users'); } catch (er) { toast(er.message); return; } await loadMe().catch(() => {}); reload(); });
}
async function mmConnectorHtml() {
  let i; try { i = await rpc('mapmate_admin_connector_info'); } catch (e) { return `<div class="msg bad">${esc(e.message)}</div>`; }
  const a = i.active;
  return `<h3 class="mmh3">Claude connector <button type="button" class="link mmfl" data-fold="cconn" data-what=""></button></h3><div data-foldbox="cconn"><div class="mmset">
    <div class="mmsetrow"><span><b>Claude connector</b> <span class="${i.on ? 'okm' : 'sub'}">${i.on ? 'ON' : 'OFF'}</span><br><span class="sub">ON shows the "Ask Claude (admin)" button on results. Pairs then wait in the "Needs Claude" queue until the admin tells Claude, in her own Claude chat, "process the MapMate queue". MapMate never starts Claude by itself and never uses the audit runner.</span></span>
      <button class="sm${i.on ? ' ghost' : ''}" data-ccsw="${i.on ? 0 : 1}">${i.on ? 'Switch off' : 'Switch on'}</button></div>
    <div class="mmsetrow"><span><b>Connector link</b> ${a ? `<span class="okm">active</span>` : '<span class="sub">none</span>'}<br><span class="sub">${a ? `Created ${esc(fmtDT(a.created_at))} by ${esc(a.created_by)} · last used ${a.last_used ? esc(fmtDT(a.last_used)) : 'never'}. The link is shown only once, when it is created.` : 'Create the link, then add it in Claude as a custom connector. It is shown only once.'}</span></span>
      <span><button class="sm" data-ccnew="1">${a ? 'Create a new link' : 'Create connector link'}</button>${a ? ' <button class="sm ghost" data-ccrev="1">Revoke</button>' : ''}</span></div>
    <div class="mmsetrow"><span><b>Needs Claude queue</b><br><span class="sub">${i.waiting} waiting · ${i.working} being checked</span></span><span></span></div></div>
    <details class="mmccsteps"><summary>How to connect it in Claude</summary><ol>
      <li>Create the connector link here and copy it.</li><li>In Claude (claude.ai or the Claude app), open <b>Settings</b>, then <b>Connectors</b>.</li><li>Click <b>Add custom connector</b>.</li><li>Name: <b>MapMate</b>. Remote MCP server URL: paste the link. Leave the advanced settings (OAuth) empty.</li><li>Click <b>Add</b>.</li>
      <li>In a new chat, open the <b>+</b> (Search and tools) menu and make sure <b>MapMate</b> and <b>Web search</b> are on.</li><li>Type: <b>process the MapMate queue</b>. Claude asks to allow each MapMate tool the first time; allow it.</li></ol>
      <div class="sub">Free plan: 1 custom connector. Team plan: only an Owner can add it. Anyone with the link can use the queue tools, so do not share it; Revoke makes it stop at once.</div></details></div>`;
}
function mmConnectorWire(box, reload) {
  box.querySelectorAll('[data-ccsw]').forEach(b => b.onclick = async e => { e.preventDefault();
    try { await rpcSave('mapmate_admin_setting', { p_key: 'claude_connector', p_value: +b.dataset.ccsw }, +b.dataset.ccsw ? 'Claude connector switched on' : 'Claude connector switched off'); } catch (er) { toast(er.message); return; } await loadMe().catch(() => {}); reload(); });
  box.querySelectorAll('[data-ccrev]').forEach(b => b.onclick = async e => { e.preventDefault();
    if (!await confirmBox('Revoke the connector link?', 'Claude can no longer use MapMate until you create a new link and add it again.', 'Revoke', 'Cancel')) return;
    try { await rpcSave('mapmate_admin_connector_revoke', {}, 'Connector link revoked'); } catch (er) { toast(er.message); return; } reload(); });
  box.querySelectorAll('[data-ccnew]').forEach(b => b.onclick = async e => { e.preventDefault();
    if (b.textContent.startsWith('Create a new') && !await confirmBox('Create a new link?', 'The old link stops working. Replace it in Claude afterwards.', 'Create', 'Cancel')) return;
    let r; try { r = await rpc('mapmate_admin_connector_new'); } catch (er) { toast(er.message); return; }
    const link = `${window.MAPMATE_CONFIG.supabaseDirectUrl}/functions/v1/mapmate-mcp/${r.token}`;
    await modal({ title: 'Connector link (shown only once)', body: `<div class="sub">Copy it now and paste it in Claude: Settings, Connectors, Add custom connector. Do not paste it in chats or share it.</div><input type="text" readonly id="mmcclink" value="${esc(link)}" style="width:100%;margin-top:8px"><div style="margin-top:8px"><button type="button" class="sm" id="mmcccp">Copy link</button></div>`,
      buttons: [{ label: 'Done', cls: 'ghost', value: null }],
      onOpen: root => { root.querySelector('#mmcccp').onclick = () => mmCopy(link).then(ok => toast(ok ? 'Link copied' : 'Select the link and copy it')); } });
    reload(); });
}
