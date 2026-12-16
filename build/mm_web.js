// ---------- Found by web search (extra): a free background helper that runs while the audit runs ----------
// It never gives the verdict (that always comes from the audit), never delays the audit, and switches itself off when every free quota is used.
// Searches go through MapMate's mapmate-search edge function (keys stay on the server); at most 3 per Compare; pairs already saved are skipped.
const MM_WEB = { gen: -1, state: '', data: null };
function mmWebQueries(hs) {
  const q = [], nm = h => String(h.HotelName || '').trim(), city = h => [h.CityName, h.CountryName].filter(Boolean).join(' ');
  hs.slice(0, 3).forEach((h, i) => { if (nm(h)) q.push({ hotel: i, kind: 'listing', ota: true, q: `"${nm(h)}" ${city(h)} booking.com OR expedia OR hotels.com` }); });
  if (q.length < 3 && nm(hs[0])) q.push({ hotel: 0, kind: 'aka', ota: false, q: `"${nm(hs[0])}" ${city(hs[0])} "formerly" OR "previously" OR "also known as" OR OYO OR "Capital O"` });
  return q.slice(0, 3);
}
const MM_WEB_AKA_RX = /\b(formerly|previously|also known as|a\.?k\.?a\.?|renamed|rebranded|now called|OYO\s*\d+|Capital O\s*\d+)\b/i;
function mmWebDigest(hs, res) {   // every link: which site, which hotel, Verified (property page + hotel name) or Not verified; also-known-as lines
  const links = [], aka = [], seen = new Set();
  (res.results || []).forEach(r => (r.items || []).forEach(it => {
    if (!it.url || seen.has(it.url)) return; seen.add(it.url);
    const [site] = mmListingId(it.url);
    if (site) { const c = mmLinkCheck(it.url, null, hs, r.kind === 'listing' ? r.hotel : null); links.push({ url: it.url, title: it.title, site, id: c.id, ok: c.ok, why: c.why, hotel: c.ok ? c.hotel : null, source: r.source }); }
    const txt = `${it.title} ${it.snippet}`;
    if (MM_WEB_AKA_RX.test(txt)) { const m = txt.match(new RegExp(`[^.]{0,90}${MM_WEB_AKA_RX.source}[^.]{0,90}`, 'i')); aka.push({ hotel: r.hotel, text: (m ? m[0] : txt).trim().slice(0, 220), url: it.url, source: r.source }); }
  }));
  return { at: new Date().toISOString(), used: res.used || {}, links, aka: aka.slice(0, 6) };
}
async function mmWebStart(R, gen) {   // fire and forget: the audit is already queued and never waits for this
  MM_WEB.gen = gen; MM_WEB.state = 'running'; MM_WEB.data = null;
  try {
    const { data, error } = await sb.functions.invoke('mapmate-search', { body: { token: MM.token, queries: mmWebQueries(R.hs) } });
    if (MM_WEB.gen !== gen) return;
    if (error || !data || data.off) { MM_WEB.state = 'off'; return; }   // no key / every free quota used / an error: off, silently
    MM_WEB.data = mmWebDigest(R.hs, data); MM_WEB.state = 'done';
    if (MM.cur && MM.cur.id) rpc('mapmate_extra_save', { p_compare: MM.cur.id, p_extra: MM_WEB.data }).catch(() => {});
    cmpPaint();
  } catch (e) { if (MM_WEB.gen === gen) MM_WEB.state = 'off'; }
}
// what the helper found that the audit's own result does not have, and whether it could change the answer
function mmWebVsAudit(R, rows, X) {
  const have = new Set(); (rows || []).forEach(r => ((r.data || {}).listings || []).forEach(l => { const [s, id] = mmListingId(l.url); if (id) have.add(s + '|' + id); }));
  const ok = X.links.filter(l => l.ok), extra = ok.filter(l => !have.has(l.site + '|' + l.id)), lines = [], manual = [];
  extra.forEach(l => lines.push(`${l.site} page for hotel ${l.hotel + 1} (${l.id}) that is not in the audit's links`));
  (rows || []).forEach((row, n) => {
    const p = R.pairs[n] || { i: 0, j: 1 }, v = mmLean(row, R, p).v;
    ['Booking.com', 'Expedia', 'Hotels.com'].forEach(s => {
      const a = new Set(ok.filter(l => l.site === s && l.hotel === p.i).map(l => l.id)), b = new Set(ok.filter(l => l.site === s && l.hotel === p.j).map(l => l.id));
      const sep = [...a].some(x => !b.has(x)) && [...b].some(x => !a.has(x));
      if (v === 'Same' && sep && a.size && b.size) manual.push(`web search found 2 separate ${s} pages (hotel ${p.i + 1} and hotel ${p.j + 1}), a possible double web, but the audit says Same`);
    });
  });
  return { extra, lines, manual };
}
function mmWebHtml(R) {
  const X = MM_WEB.data || (MM.cur && MM.cur.extra) || null;
  if (!X) return MM_WEB.state === 'running' ? '<div class="sub mmweb">Web search (extra) is running in the background…</div>' : '';
  const rows = CMP_AUD.st && CMP_AUD.st.status === 'done' ? CMP_AUD.rows : null, V = rows ? mmWebVsAudit(R, rows, X) : { lines: [], manual: [] };
  const lk = l => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.title || l.url)}</a>`;
  const list = X.links.length ? X.links.map(l => `<div class="pline">${l.ok ? '<span class="okm">Verified</span>' : '<span class="mis">Not verified</span>'} <b>${esc(l.site)}</b> ${lk(l)} <span class="sub">${l.ok ? 'hotel ' + (l.hotel + 1) : esc(l.why)} · ${esc(l.source)}</span></div>`).join('')
    : '<div class="sub">No Booking.com, Expedia or Hotels.com pages found by the web search.</div>';
  const aka = X.aka.length ? '<div class="pline"><b>Possible also-known-as (not verified):</b><br>' + X.aka.map(a => `${esc(a.text)} <a href="${esc(a.url)}" target="_blank" rel="noopener">source</a> <span class="sub">hotel ${a.hotel + 1}</span>`).join('<br>') + '</div>' : '';
  const ex = V.lines.length ? `<div class="pline"><b>Web search found extra:</b> ${V.lines.map(esc).join('; ')}</div>` : rows ? '<div class="pline sub">Web search found nothing the audit did not already have.</div>' : '';
  const man = V.manual.length ? `<div class="pline mis"><b>Manual check recommended:</b> ${V.manual.map(esc).join('; ')}</div>` : '';
  return `<div class="pcard audpair mmweb"><div class="ptitle"><b>Found by web search (extra)</b> <span class="sub">not part of the audit; the verdict always comes from the audit · sources: ${esc(Object.keys(X.used || {}).join(', ') || '-')}</span>
    <span class="sp"></span><button type="button" class="link mmfl" data-fold="web" data-what="web search"></button></div><div data-foldbox="web">${ex}${man}${list}${aka}
    <div class="sub">Verified = a real Booking.com / Expedia / Hotels.com property page whose name matches the hotel. Open the pages to confirm.</div></div></div>`;
}
