// ---------- Paste rows: hotels copied from Excel as they are (with or without the header row), detected automatically ----------
// The working files (Duplicate Review, Rejected Duplicate, Manual Mapping, Add New) all share this column order; a copied row
// usually ends at Phones (34 columns) because the later columns are empty.
const MM_FILE_COLS = ['UserName', 'CreatedOn', 'ModifiedOn', 'IsPostalCodeMismatch', 'IsRatingMismatch', 'IsCityMismatch', 'IsCountryMismatch', 'NameScore', 'AddressScore', 'IsSuspectedBadMap', 'Distance', 'RatingDifference', 'IsBadMap', 'IsPropertyTypeMismatch', 'IsNumbersMismatchInName', 'IsFirstAddressNumberMatch', 'IsPhoneNumberMismatched', 'ExtMasterId', 'UnicaId', 'SupplierName', 'SupplierHotelId', 'HotelName', 'Line1', 'Line2', 'CityName', 'StateName', 'StateCode', 'ZipCode', 'CountryCode', 'CountryName', 'StarRating', 'Lat', 'Long', 'Phones', 'Fax', 'Email', 'Website', 'NumberOfRooms', 'CheckInEndTime', 'CheckInBeginTime', 'CheckOutTime', 'PropertyType', 'MasterPropertyType', 'MasterChainName', 'GooglePlusCode'];
const MM_LAYOUTS = [['working file', MM_FILE_COLS], ['Compare upload', CMP_AUD_COLS]];
const MM_KEEP = ['HotelName', 'Line1', 'Line2', 'CityName', 'StateName', 'StateCode', 'ZipCode', 'CountryCode', 'CountryName', 'UnicaId', 'ExtMasterId', 'SupplierName', 'SupplierHotelId', 'Lat', 'Long', 'Phones', 'Website', 'Email', 'StarRating', 'PropertyType'];
const mmNorm = k => String(k || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const MM_ALIAS = (() => {
  const m = new Map(MM_FILE_COLS.map(c => [mmNorm(c), c]));
  [[['name', 'hotel', 'propertyname', 'hotelnames'], 'HotelName'], [['address', 'address1', 'addressline1', 'street', 'streetaddress'], 'Line1'], [['address2', 'addressline2'], 'Line2'],
   [['city', 'town'], 'CityName'], [['state', 'province', 'region'], 'StateName'], [['zip', 'postalcode', 'postcode', 'pincode', 'postal'], 'ZipCode'], [['cc', 'country2'], 'CountryCode'],
   [['country'], 'CountryName'], [['unica', 'unicaid', 'unicaids'], 'UnicaId'], [['masterid', 'master'], 'ExtMasterId'], [['supplier'], 'SupplierName'],
   [['supplierid', 'supplierhotelcode', 'hotelid', 'hotelcode', 'supplierhotelids'], 'SupplierHotelId'], [['latitude'], 'Lat'], [['lng', 'lon', 'longitude'], 'Long'],
   [['phone', 'telephone', 'tel'], 'Phones'], [['url', 'web', 'site'], 'Website'], [['stars', 'star', 'rating'], 'StarRating']].forEach(([ks, v]) => ks.forEach(k => m.set(k, v)));
  return m;
})();
const MT = {
  email: v => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(v), date: v => /^\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}/.test(v), bool: v => /^(true|false)$/i.test(v),
  num: v => /^-?\d+([.,]\d+)?$/.test(v), id: v => /^\d{5,10}$/.test(v) || v === '0', cc: v => /^[A-Z]{2}$/.test(v),
  lat: v => /^-?\d{1,2}[.,]\d{3,}$/.test(v) && Math.abs(+v.replace(',', '.')) <= 90, lon: v => /^-?\d{1,3}[.,]\d{3,}$/.test(v) && Math.abs(+v.replace(',', '.')) <= 180, text: v => /\p{L}/u.test(v),
};
function mmColScore(col, v) {   // how well a cell fits a column of the layout (used only when there is no header row)
  if (v === '') return 0;
  switch (col) {
    case 'UserName': return MT.email(v) ? 3 : -1;
    case 'CreatedOn': case 'ModifiedOn': return MT.date(v) ? 2 : -1;
    case 'ExtMasterId': case 'UnicaId': return MT.id(v) ? 2 : -2;
    case 'HotelName': return MT.text(v) && !MT.email(v) && !MT.bool(v) && !MT.date(v) ? 1.5 : -3;
    case 'Line1': case 'CityName': return MT.text(v) && !MT.bool(v) ? 0.5 : -1;
    case 'CountryCode': return MT.cc(v) ? 3 : -2;
    case 'CountryName': return CMP_COUNTRY.has(v.toLowerCase()) ? 3 : -1;
    case 'Lat': return MT.lat(v) ? 3 : -2;
    case 'Long': return MT.lon(v) ? 3 : -2;
    case 'StarRating': return MT.num(v) && +v <= 7 ? 1 : -1;
    case 'Website': return /^https?:|^www\./i.test(v) ? 2 : -1;
    case 'Email': return MT.email(v) ? 1 : -1;
    case 'Phones': case 'Fax': return /^[+\d][\d\s()+-]{5,}$/.test(v) ? 1 : -0.5;
    case 'SupplierName': return MT.text(v) && !MT.bool(v) ? 0.5 : -1;
    case 'SupplierHotelId': return 0.2;
    default:
      if (/^Is/.test(col)) return MT.bool(v) ? 1 : -1;
      if (['NameScore', 'AddressScore', 'Distance', 'RatingDifference'].includes(col)) return MT.num(v) ? 0.5 : -1;
      return 0;
  }
}
function mmTsv(text) {   // Excel copy: tab-separated, a cell with a line break is quoted
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === '') q = true;
    else if (c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  row.push(cell); rows.push(row);
  return rows.map(r => r.map(x => x.replace(/\s+/g, ' ').trim())).filter(r => r.some(x => x !== ''));
}
function mmClean(o) {   // a detected row -> the hotel fields Compare uses (empty / null cells dropped, coordinates as numbers)
  const h = {};
  MM_KEEP.forEach(k => { let v = o[k]; if (v == null) return; v = String(v).trim(); if (!v || /^(null|none|n\/a|-)$/i.test(v)) return; h[k] = v; });
  const cn = s => CMP_COUNTRY.get(String(s).toLowerCase());
  if (h.CountryName && cn(h.CountryName)) h.CountryName = cn(h.CountryName);
  if (!h.CountryName && h.CountryCode && cn(h.CountryCode)) h.CountryName = cn(h.CountryCode);
  const lat = h.Lat != null ? +String(h.Lat).replace(',', '.') : NaN, lon = h.Long != null ? +String(h.Long).replace(',', '.') : NaN;
  if (isFinite(lat) && isFinite(lon) && (lat || lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) { h.Lat = lat; h.Long = lon; } else { delete h.Lat; delete h.Long; }
  if (h.ExtMasterId === '0') delete h.ExtMasterId;
  if (h.UnicaId === '0') delete h.UnicaId;
  if (!h.UnicaId && h.ExtMasterId) h.UnicaId = h.ExtMasterId;
  if (h.ExtMasterId && h.ExtMasterId === h.UnicaId) delete h.ExtMasterId;
  return h;
}
function mmFromText(t) {   // a free-text hotel: the Compare tab's own parser + ids / coordinates / country code found by pattern
  let s = String(t || ''); const extra = {};
  const ll = s.match(/(-?\d{1,2}[.]\d{3,})\s*[,;\t ]\s*(-?\d{1,3}[.]\d{3,})/);
  if (ll && Math.abs(+ll[1]) <= 90 && Math.abs(+ll[2]) <= 180) { extra.Lat = ll[1]; extra.Long = ll[2]; s = s.replace(ll[0], ' '); }
  const id = s.match(/(?:^|[\s,;\t])(?:unica\s*id\s*:?\s*)?(\d{7,9})(?=$|[\s,;\t])/i);
  if (id) { extra.UnicaId = id[1]; s = s.replace(id[0], ' '); }
  s = s.replace(/\s*[,;]\s*[,;]\s*/g, ', ').replace(/^[\s,;]+|[\s,;]+$/g, '');
  const h = cmpParse(s);
  return h ? mmClean({ ...h, ...extra }) : null;
}
function mmDetect(text) {   // -> { rows: [hotel], how: text shown under the box }
  text = String(text || '').replace(/\r\n?/g, '\n');
  if (!text.trim()) return { rows: [], how: '' };
  if (text.includes('\t')) {
    const T = mmTsv(text);
    const hi = T.findIndex(r => { const f = r.map(c => MM_ALIAS.get(mmNorm(c))); return f.includes('HotelName') && f.filter(Boolean).length >= 3; });
    if (hi >= 0) {   // header row: the column names decide
      const map = T[hi].map(c => MM_ALIAS.get(mmNorm(c)) || null), rows = [];
      T.slice(hi + 1).forEach(r => { const o = {}; r.forEach((v, k) => { const f = map[k]; if (f && o[f] == null && v !== '') o[f] = v; }); const h = mmClean(o); if (h.HotelName) rows.push(h); });
      return { rows, how: `Header row found: ${map.filter(Boolean).length} columns read by name.` };
    }
    // no header: try the working-file layouts at every column offset (a copy may start at any column)
    let best = null;
    for (const [lname, cols] of MM_LAYOUTS) {
      const hn = cols.indexOf('HotelName');
      for (let off = -hn; off < cols.length; off++) {
        let sc = 0, ok = true;
        for (const r of T) {
          const ni = hn - off; if (ni < 0 || ni >= r.length || !MT.text(r[ni] || '')) { ok = false; break; }
          r.forEach((v, k) => { const col = cols[k + off]; sc += col ? mmColScore(col, v) : (v ? -0.5 : 0); });
        }
        if (ok && (!best || sc > best.sc)) best = { sc, off, cols, lname };
      }
    }
    if (best && best.sc / T.length >= 5) {
      const rows = T.map(r => { const o = {}; r.forEach((v, k) => { const col = best.cols[k + best.off]; if (col) o[col] = v; }); return mmClean(o); }).filter(h => h.HotelName);
      const first = best.cols[Math.max(0, best.off)];
      return { rows, how: `No header row: columns matched to the ${best.lname} layout (the copy starts at ${first}). Check the preview.` };
    }
    return { rows: T.map(r => mmFromText(r.filter(Boolean).join('\t'))).filter(Boolean), how: 'Rows without a known layout: each row read as name, address, city and country.' };
  }
  const lines = text.split('\n').map(x => x.trim());
  const blocks = text.split(/\n\s*\n/).map(b => b.split('\n').map(x => x.trim()).filter(Boolean)).filter(b => b.length);
  if (blocks.length >= 2 && blocks.some(b => b.length > 1)) return { rows: blocks.map(b => mmFromText(b.join(', '))).filter(Boolean), how: `${blocks.length} blocks of text: one hotel per block.` };
  return { rows: lines.filter(Boolean).map(mmFromText).filter(Boolean), how: 'One hotel per line.' };
}
// ---------- the tab, the preview table and how the rows feed Compare ----------
const PASTE = { on: false, text: '', rows: [], how: '' };
const mmHotel = h => h && h.row ? (h.row.HotelName ? { ...h.row } : null) : cmpParse(h && h.t);
const mmRowLine = r => [r.HotelName, r.Line1, r.Line2, r.CityName, r.StateName, r.ZipCode, r.CountryName].filter(Boolean).join(', ');
const MM_PCOLS = [['HotelName', 'Hotel name'], ['Line1', 'Address'], ['CityName', 'City'], ['CountryName', 'Country'], ['UnicaId', 'UnicaId'], ['SupplierName', 'Supplier'], ['SupplierHotelId', 'Supplier ID'], ['LatLong', 'Lat, Long']];
function mmPasteSync() {   // the detected rows become the hotels Compare runs on (same Compare as the other tabs)
  if (!PASTE.on) return;
  const max = MM.maxHotels();
  CMP.hotels = PASTE.rows.slice(0, max).map(r => ({ t: mmRowLine(r), links: {}, row: r }));
  while (CMP.hotels.length < 2) CMP.hotels.push(cmpNew());
  mmAiBar();
}
function mmPastePaint() {
  const box = $('mmpaste'); if (!box) return;
  const max = MM.maxHotels(), R = PASTE.rows;
  const cell = (r, i, k) => { const v = k === 'LatLong' ? (r.Lat != null ? `${r.Lat}, ${r.Long}` : '') : (r[k] ?? '');
    return `<td><input type="text" data-pe="${i}" data-pk="${k}" value="${esc(String(v))}" aria-label="${esc(k)} of row ${i + 1}"${k === 'HotelName' && !v ? ' class="bad"' : ''}></td>`; };
  $('mmpprev').innerHTML = R.length ? `<div class="mmph"><b>Detected ${R.length} hotel${R.length === 1 ? '' : 's'}</b> <span class="sub">${esc(PASTE.how)} Click a cell to correct it.</span>
      <button type="button" class="link" data-fold="pprev" data-what="preview"></button></div>
    <div data-foldbox="pprev"><div class="tbl-wrap"><table class="mmtbl mmptbl"><thead><tr><th>#</th>${MM_PCOLS.map(([, t]) => `<th>${t}</th>`).join('')}<th></th></tr></thead><tbody>
    ${R.map((r, i) => `<tr class="${i >= max ? 'mmpover' : ''}"><td>${i + 1}</td>${MM_PCOLS.map(([k]) => cell(r, i, k)).join('')}<td><button type="button" class="sm ghost" data-prm="${i}">Remove</button></td></tr>`).join('')}</tbody></table></div>
    ${R.length > max ? `<div class="msg bad">Only the first ${max} rows are compared (the audit runner takes up to ${max} hotels in one Compare). Remove rows to choose.</div>` : ''}
    ${R.length === 1 ? '<div class="msg bad">Paste at least 2 hotels.</div>' : ''}${R.length >= 3 && R.length <= max ? `<div class="sub">${R.length} hotels: compared as a group (every pair), like "Add hotel".</div>` : ''}
    ${R.some(r => !r.HotelName) ? '<div class="msg bad">A row has no hotel name: type it in the red cell or remove the row.</div>' : ''}</div>`
    : (PASTE.text.trim() ? '<div class="msg bad">No hotel found in the paste.</div>' : '');
  box.querySelectorAll('[data-pe]').forEach(x => x.onchange = () => {
    const r = PASTE.rows[+x.dataset.pe], k = x.dataset.pk, v = x.value.trim();
    if (k === 'LatLong') { const m = v.match(/(-?\d+(?:[.,]\d+)?)\s*[,; ]\s*(-?\d+(?:[.,]\d+)?)/); Object.assign(r, mmClean({ ...r, Lat: m ? m[1] : null, Long: m ? m[2] : null })); if (!m) { delete r.Lat; delete r.Long; } }
    else if (v) { r[k] = v; if (k === 'CountryName') Object.assign(r, mmClean(r)); } else delete r[k];
    mmPasteSync(); mmPastePaint(); });
  box.querySelectorAll('[data-prm]').forEach(b => b.onclick = () => { PASTE.rows.splice(+b.dataset.prm, 1); mmPasteSync(); mmPastePaint(); });
  mmFoldApply();
}
function mmPasteRead() { const d = mmDetect(PASTE.text); PASTE.rows = d.rows; PASTE.how = d.how; mmPasteSync(); mmPastePaint(); }
function mmInputTab(paste) {   // "Paste rows" tab on / off; the typed hotels are kept for when you come back
  if (paste === PASTE.on) return;
  if (paste) { CMP.typed = CMP.hotels.filter(h => !h.row); PASTE.on = true; mmPasteSync(); }
  else { PASTE.on = false; CMP.hotels = CMP.typed && CMP.typed.length >= 2 ? CMP.typed : [cmpNew(), cmpNew()]; }
  mmPaintInputTab(); cmpPaintInputs();
}
function mmPaintInputTab() {
  $('cmphotels').classList.toggle('hidden', PASTE.on); $('cmpadd').classList.toggle('hidden', PASTE.on); $('mmpaste').classList.toggle('hidden', !PASTE.on);
  const b = document.querySelector('.mmmodes [data-intab]'); if (b) { b.setAttribute('aria-pressed', PASTE.on ? 'true' : 'false'); b.classList.toggle('on', PASTE.on); }
  document.querySelectorAll('.mmmodes [data-mode]').forEach(x => { const on = !PASTE.on && x.dataset.mode === MODE; x.setAttribute('aria-pressed', on ? 'true' : 'false'); x.classList.toggle('on', on); });
  const s = $('mmpmode'); if (s) s.value = MODE;
  if (PASTE.on) { $('mmptext').value = PASTE.text; mmPastePaint(); }
}
// ---------- what was pasted, shown with the result, kept in History, and in "Copy result" ----------
const mmHasIds = hs => (hs || []).some(h => h && (h.UnicaId || h.SupplierHotelId || h.SupplierName || h.Lat != null));
function mmIdsHtml(R) {
  const hs = R.hs || []; if (!mmHasIds(hs)) return '';
  const pd = cmpPairs(hs.length).map(([i, j]) => { const a = hs[i], b = hs[j]; return a.Lat != null && b.Lat != null ? `${i + 1} → ${j + 1}: <b>${cmpKm(cmpDist({ lat: a.Lat, lon: a.Long }, { lat: b.Lat, lon: b.Long }))}</b>` : ''; }).filter(Boolean);
  return `<div class="mmids"><div class="mmph"><b>Pasted rows</b> <span class="sub">which row is which</span> <button type="button" class="link" data-fold="ids" data-what="rows"></button></div>
    <div data-foldbox="ids"><div class="tbl-wrap"><table class="mmtbl"><thead><tr><th>#</th><th>Hotel</th><th>UnicaId</th><th>Supplier</th><th>Supplier ID</th><th>Lat, Long</th></tr></thead><tbody>
    ${hs.map((h, i) => `<tr><td>${i + 1}</td><td>${esc(h.HotelName)} <span class="sub">${esc([h.CityName, h.CountryName].filter(Boolean).join(', '))}</span></td><td>${esc(h.UnicaId || '')}</td><td>${esc(h.SupplierName || '')}</td><td>${esc(h.SupplierHotelId || '')}</td><td>${h.Lat != null ? `${h.Lat}, ${h.Long}` : ''}</td></tr>`).join('')}</tbody></table></div>
    ${pd.length ? `<div class="sub">Distance from the pasted coordinates: ${pd.join(' · ')}</div>` : ''}</div></div>`;
}
function mmIdsText(hs) {
  if (!mmHasIds(hs)) return '';
  return hs.map((h, i) => `Hotel ${i + 1}: ${h.HotelName}` + [h.UnicaId && `UnicaId ${h.UnicaId}`, h.SupplierName && `Supplier ${h.SupplierName}`, h.SupplierHotelId && `Supplier ID ${h.SupplierHotelId}`, h.Lat != null && `Lat, Long ${h.Lat}, ${h.Long}`].filter(Boolean).map(x => ' · ' + x).join('')).join('\n') + '\n\n';
}
// ---------- hide / show (input area, result area, each result card, pasted data in History); remembered while the page is open ----------
const MM_FOLD = {};
const mmFolded = (k, def) => k in MM_FOLD ? MM_FOLD[k] : !!def;
function mmFoldApply() {
  document.querySelectorAll('#cmpout .pcard').forEach((c, n) => {   // a small arrow on every result card
    const t = c.querySelector('.ptitle'); if (!t) return;
    if (!t.querySelector('.mmfoldc')) t.insertAdjacentHTML('afterbegin', `<button type="button" class="mmfoldc" data-fold="card${n}" data-what="this result"></button>`);
    c.classList.toggle('folded', mmFolded('card' + n));
  });
  document.querySelectorAll('[data-foldbox]').forEach(b => b.classList.toggle('hidden', mmFolded(b.dataset.foldbox, b.dataset.folddef)));
  document.querySelectorAll('[data-fold]').forEach(b => { const f = mmFolded(b.dataset.fold, b.dataset.folddef);
    b.textContent = b.classList.contains('mmfoldc') ? (f ? '▸' : '▾') : `${f ? '▸ Show' : '▾ Hide'} ${b.dataset.what || ''}`.trim();
    b.setAttribute('aria-expanded', f ? 'false' : 'true'); if (b.classList.contains('mmfoldc')) b.setAttribute('aria-label', (f ? 'Show ' : 'Hide ') + (b.dataset.what || '')); });
  const sum = $('cmpinsum'); if (sum) { const hs = CMP.hotels.map(mmHotel).filter(Boolean); sum.textContent = mmFolded('in') ? (hs.length ? hs.map((h, i) => `${i + 1}. ${h.HotelName}`).join('  ·  ') : 'No hotels entered') : ''; }
  const rb = document.querySelector('[data-fold="res"]'); if (rb) rb.classList.toggle('hidden', !$('cmpout').innerHTML.trim());
  const ro = mmFolded('res'); $('cmpout').classList.toggle('mmfoldhide', ro); $('cmpmapw').classList.toggle('mmfoldhide', ro);
}
document.addEventListener('click', e => { const b = e.target.closest('[data-fold]'); if (!b) return; e.preventDefault(); e.stopPropagation();
  const k = b.dataset.fold; MM_FOLD[k] = !mmFolded(k, b.dataset.folddef); mmFoldApply(); });
document.querySelector('.mmmodes [data-intab]').onclick = () => mmInputTab(true);
document.querySelectorAll('.mmmodes [data-mode]').forEach(b => b.addEventListener('click', () => mmInputTab(false)));
$('mmpmode').onchange = e => { MODE = e.target.value; try { localStorage.setItem('mapmateMode', MODE); } catch (er) {} paintMode(); mmPaintInputTab(); };
let mmPt = null;
$('mmptext').oninput = e => { PASTE.text = e.target.value; clearTimeout(mmPt); mmPt = setTimeout(mmPasteRead, 250); };
$('mmpclear').onclick = () => { PASTE.text = ''; PASTE.rows = []; $('mmptext').value = ''; mmPasteSync(); mmPastePaint(); $('mmptext').focus(); };
