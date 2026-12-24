// ---------- Compare hotels (from the audit portal, build 2026-12-15-compare-audit-5, adapted for MapMate) ----------
// Rules check: the auditor's own Python rule functions (common.py, learn.py, prep_rej.py from kit_files, unchanged), run in the
// browser with Pyodide (free). Listing links: only the pasted URL text is read (the auditor's listing_id for Booking.com / Expedia /
// Hotels.com). Web check (best effort, free, no key): OpenStreetMap (Nominatim), Wikidata, Wikipedia. Nothing is written anywhere.
const CMP_GLUE = String.raw`# Compare hotels (demo): calls the auditor's own rule functions, loaded unchanged from kit_files. No rule of its own.
import sys, types, json, re
def _load(src):   # src: {'common.py': text, 'learn.py': text, 'prep_rej.py': text}; DATA: tables for the sbapi stand-in
    S = types.ModuleType('sbapi'); S.get = lambda table, q='': list(DATA.get(table, [])); sys.modules['sbapi'] = S
    for name in ('common', 'learn'):
        m = types.ModuleType(name); m.__file__ = name + '.py'; sys.modules[name] = m
        exec(compile(src[name + '.py'], name + '.py', 'exec'), m.__dict__)
    c = sys.modules['common']
    h = dict(c.__dict__)   # exact-text checks of the Rejected Duplicate / Add New rules, taken from prep_rej.py as written
    for fn in ('raw', 'same_name', 'same_addr'):
        line = next(l for l in src['prep_rej.py'].splitlines() if l.startswith(f'def {fn}('))
        exec(line, h)
    return c, sys.modules['learn'], h
DATA = {}
def init(src, data):
    global C, L, H, ITEMS, STATES
    DATA.clear(); DATA.update(data)
    C, L, H = _load(src)
    ITEMS = L.learned_items(); STATES = L.pattern_states(ITEMS)
    return json.dumps({'items': len(ITEMS), 'patterns': len(STATES)})
def pair(a, b, mode):
    a, b = json.loads(a) if isinstance(a, str) else a, json.loads(b) if isinstance(b, str) else b
    a.setdefault('ExtMasterId', ''); b.setdefault('ExtMasterId', '')
    revs = [(a, b)]
    b1, b2 = C.bno(a), C.bno(b)
    d = C.hav(a, b)
    unit = {'masters': sorted({str(x.get('ExtMasterId')) for x in (a, b)} - {''}), 'props': C.unit_props(revs)}
    sim = L.similar_list(unit, ITEMS, None, 0, {})
    lv, lp = L.learned_verdict(sim, ('Same', 'Different') if mode == 'dup' else ('Error', 'Not an Error'), STATES)
    return json.dumps({
        'nameRelation': C.name_relation(a, b), 'addrRelation': C.addr_relation(a, b), 'reviewRule': C.review_rule(a, b),
        'exactName': H['same_name'](a, b), 'exactAddress': H['same_addr'](a, b),
        'nameSame': bool(C.name_key(a.get('HotelName'))) and C.name_key(a.get('HotelName')) == C.name_key(b.get('HotelName')),
        'nameSim': round(C.name_sim(a.get('HotelName'), b.get('HotelName')), 2),
        'bno1': b1, 'bno2': b2, 'bnoDiffer': C.bno_differ(b1, b2), 'distM': None if d is None else round(d),
        'addrMissing': [C.addr_missing(x, C.addr_toks(x)) for x in (a, b)],
        'similar': [{'verdict': s['correctedVerdict'], 'why': s['why'], 'file': s['fileName'], 'unit': s['unitId'], 'names': s['hotelNames'], 'pattern': s.get('pattern')} for s in sim[:5]],
        'learned': lv, 'learnedPattern': lp})
def name_match_info(x, y):   # a found / also-known-as name vs a hotel name, with the auditor's own name checks
    a, b = {'HotelName': x}, {'HotelName': y}
    return json.dumps({'relation': C.name_relation(a, b), 'sim': round(C.name_sim(x, y), 2)})
def addr_info(a, b):
    a, b = json.loads(a) if isinstance(a, str) else a, json.loads(b) if isinstance(b, str) else b
    return json.dumps({'relation': C.addr_relation(a, b)})
def listing_info(url):   # the auditor's own property-page check (Booking.com / Expedia / Hotels.com)
    s, pid = C.listing_id(url)
    return json.dumps({'site': s, 'id': pid})
def bno_differ_info(b1, b2):   # the auditor's own building-number comparison
    return json.dumps({'differ': C.bno_differ(b1, b2)})
`;
const CMP_SITES = ['Expedia', 'Booking.com', 'Hotels.com', 'Tripadvisor', 'Agoda', 'Google Maps', 'Other'];
const cmpNew = () => ({ t: '', links: {} });
const CMP = { otaOpen: {}, py: null, loading: null, hotels: [cmpNew(), cmpNew()], res: null, web: null, stop: false, running: false, tab: 'result', open: {}, lopen: {} };
const CMP_COUNTRY = (() => { const m = new Map(); try { const dn = new Intl.DisplayNames(['en'], { type: 'region' }); for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) { const c = String.fromCharCode(a, b), n = dn.of(c); if (n && n !== c) { m.set(c.toLowerCase(), n); m.set(n.toLowerCase(), n); } } } catch (e) {} [['usa', 'United States'], ['united states of america', 'United States'], ['uk', 'United Kingdom'], ['england', 'United Kingdom'], ['scotland', 'United Kingdom'], ['wales', 'United Kingdom'], ['hellas', 'Greece'], ['czech republic', 'Czechia'], ['czech rep', 'Czechia'], ['holland', 'Netherlands'], ['the netherlands', 'Netherlands'], ['uae', 'United Arab Emirates'], ['turkey', m.get('tr') || 'Türkiye'], ['viet nam', 'Vietnam'], ['macedonia', 'North Macedonia'], ['swaziland', 'Eswatini'], ['ivory coast', m.get('ci') || 'Côte d’Ivoire'], ['korea', 'South Korea'], ['republic of korea', 'South Korea'], ['russian federation', 'Russia'], ['burma', 'Myanmar']].forEach(([k, v]) => m.set(k, v)); return m; })();
const CMP_ISO = (() => { const m = new Map(); try { const dn = new Intl.DisplayNames(['en'], { type: 'region' }); for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) { const c = String.fromCharCode(a, b), n = dn.of(c); if (n && n !== c) m.set(n, c); } } catch (e) {} return m; })();
const CMP_STATEW = /\b(department|departamento|province|provincia|state|estado|region|región|county|district|prefecture|oblast|governorate|canton|parish|territory|municipality)\b/i;
// postal codes: whole part, or at the start / end of a part ("847 00 Fira", "Paris 75008", "D5881")
const CMP_PC = String.raw`(?:\d{3}\s\d{2}|\d{5}-\d{4}|\d{2}-\d{3}|\d{3}-\d{4}|\d{4}\s?[A-Z]{2}|[A-Z]{1,2}\d[A-Z\d]?\s\d[A-Z]{2}|[A-Z]\d[A-Z]\s?\d[A-Z]\d|[A-Z]\d{4}[A-Z]{0,3}|\d{4,6})`;
const CMP_PC_ALL = new RegExp(`^${CMP_PC}$`, 'i'), CMP_PC_HEAD = new RegExp(`^(${CMP_PC})\\s+([^\\d]{2,})$`, 'i'), CMP_PC_TAIL = new RegExp(`^([^\\d]{2,}?)\\s+(${CMP_PC})$`, 'i');
const CMP_STREETW = /\b(street|st\.?|road|rd\.?|avenue|ave?\.?|avda\.?|avenida|calle|c\/|carrer|rua|rue|via|viale|strasse|straße|str\.?|gasse|weg|lane|ln\.?|blvd\.?|boulevard|ruta|route|km|camino|carrera|jalan|jl\.?|soi|plaza|piazza|platz|odos|odós|agiou|agias|leoforos|ul\.?|ulica|drive|dr\.?|way|highway|hwy|square|sq\.?|place|pl\.?|quay|marg|nagar)\b/i;
function cmpParse(line) {   // one free-text line -> the supplier-row fields the auditor's functions read
  const raw = String(line || '').trim(); if (!raw) return null;
  let parts = (raw.includes('\t') ? raw.split('\t') : raw.split(/\s*[,;|]\s*|\s+\/\s+/)).map(x => x.trim()).filter(Boolean);
  const h = { HotelName: parts.shift() || '' };
  let ci = parts.findIndex(x => CMP_COUNTRY.has(x.toLowerCase()));
  if (ci < 0) ci = parts.findIndex(x => { const w = x.split(/\s+/); return w.length > 1 && CMP_COUNTRY.has(w[w.length - 1].toLowerCase()) && !/\d/.test(x); });
  if (ci >= 0) { const x = parts[ci]; if (CMP_COUNTRY.has(x.toLowerCase())) { h.CountryName = CMP_COUNTRY.get(x.toLowerCase()); parts.splice(ci, 1); } else { const w = x.split(/\s+/); h.CountryName = CMP_COUNTRY.get(w.pop().toLowerCase()); parts[ci] = w.join(' '); } }
  let cityHint = null;
  for (let k = 0; k < parts.length && !h.ZipCode; k++) {
    const x = parts[k], m1 = x.match(CMP_PC_HEAD), m2 = x.match(CMP_PC_TAIL);
    if (CMP_PC_ALL.test(x) && !(/^\d{1,4}$/.test(x))) { h.ZipCode = x; parts.splice(k, 1); }
    else if (m1 && !CMP_STREETW.test(m1[2])) { h.ZipCode = m1[1]; parts[k] = cityHint = m1[2].trim(); }
    else if (m2 && !CMP_STREETW.test(m2[1])) { h.ZipCode = m2[2]; parts[k] = cityHint = m2[1].trim(); }
  }
  const si = parts.findIndex(x => CMP_STATEW.test(x) && x !== cityHint);
  if (si >= 0) { h.StateName = parts[si]; parts.splice(si, 1); }
  const streetLike = x => x !== cityHint && (/\d/.test(x) || CMP_STREETW.test(x));
  let city = -1;
  if (cityHint) city = parts.indexOf(cityHint);
  else {
    let ls = -1; parts.forEach((x, k) => { if (streetLike(x)) ls = k; });
    const non = parts.map((x, k) => k).filter(k => !streetLike(parts[k]));
    const after = non.filter(k => k > ls), before = non.filter(k => k < ls);
    city = ls < 0 ? non[non.length - 1] ?? -1 : after.length ? after[0] : before.length ? before[before.length - 1] : -1;
    if (city >= 0 && ls >= 0 && !h.StateName) { const nx = after.find(k => k > city); if (nx != null) { h.StateName = parts[nx]; parts = parts.map((x, k) => k === nx ? null : x); } }
  }
  if (city >= 0 && parts[city] != null) { h.CityName = parts[city]; parts[city] = null; }
  const rest = parts.filter(x => x != null);
  if (rest.length) h.Line1 = rest.join(', ');
  return h;
}
const cmpFields = h => h ? [['Name', h.HotelName], ['Street', h.Line1], ['City', h.CityName], ['State', h.StateName], ['Postal', h.ZipCode], ['Country', h.CountryName]].filter(x => x[1]).map(([k, v]) => `${k}: <b>${esc(v)}</b>`).join(' · ') : '';
// ---------- listing links: site + property ID from the pasted URL text only (nothing is fetched) ----------
function cmpListing(url, box) {
  const t = String(url || '').trim(); if (!t) return null;
  let u; try { u = new URL(/^https?:\/\//i.test(t) ? t : 'https://' + t); } catch (e) { return { site: box, id: null, url: t, bad: 'not a link' }; }
  const host = u.hostname.toLowerCase().replace(/^www\./, ''), path = decodeURIComponent(u.pathname);
  if (CMP.py) { const r = cmpPy('listing_info', u.href); if (r.site) return { site: r.site, id: r.id, url: u.href, bad: r.id ? null : 'not a property page' }; }
  let m;
  if (/(^|\.)tripadvisor\./.test(host)) { m = path.match(/-d(\d+)-/); return { site: 'Tripadvisor', id: m ? 'd' + m[1] : null, url: u.href, bad: m ? null : 'not a property page' }; }
  if (/(^|\.)agoda\./.test(host)) { const hid = u.searchParams.get('hid') || u.searchParams.get('hotel_id') || u.searchParams.get('selectedproperty'); m = path.match(/^\/(?:[a-z]{2}-[a-z]{2}\/)?([^/]+)\/hotel\//i); const id = hid ? 'hid' + hid : m ? m[1].toLowerCase() : null; return { site: 'Agoda', id, url: u.href, bad: id ? null : 'not a property page' }; }
  if (/(^|\.)google\.[a-z.]+$/.test(host) && /\/maps/.test(path) || /^maps\.(app\.goo\.gl|google\.)/.test(host) || host === 'goo.gl') {
    const cid = u.searchParams.get('cid') || u.searchParams.get('ludocid'), pid = u.searchParams.get('query_place_id') || u.searchParams.get('ftid');
    const ft = (u.href.match(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i) || [])[1] || (u.href.match(/[?&!]ftid=(0x[0-9a-f]+:0x[0-9a-f]+)/i) || [])[1];
    const short = /goo\.gl$/.test(host) ? 'link ' + path.replace(/\//g, '') : null;
    const id = cid ? 'cid ' + cid : ft ? ft.toLowerCase() : pid ? 'place ' + pid : short;
    return { site: 'Google Maps', id, url: u.href, bad: id ? null : 'no place ID in this link' };
  }
  return { site: host, id: (host + path).replace(/\/+$/, '').toLowerCase(), url: u.href, bad: null, other: true };
}
function cmpLinksOf(i) { return CMP_SITES.map(s => cmpListing(((CMP.hotels[i] || {}).links || {})[s], s)).filter(Boolean); }
function cmpListPair(i, j) {   // same site + same ID = same listing; same site + different ID = double listing
  const A = cmpLinksOf(i).filter(x => x.id), B = cmpLinksOf(j).filter(x => x.id), same = [], dbl = [];
  A.forEach(a => B.filter(b => b.site === a.site).forEach(b => (a.id === b.id ? same : dbl).push({ site: a.site, a, b })));
  return { same, dbl };
}
function cmpPaintInputs() {
  if (PASTE.on) { mmAiBar(); mmFoldApply(); return; }   // the Paste rows tab has its own box and preview
  $('cmphotels').innerHTML = CMP.hotels.map((h, i) => {
    const n = CMP_SITES.filter(s => h.links[s]).length, open = CMP.lopen[i];
    return `<div class="hrow"><span class="hn">${i + 1}</span><div class="hin"><input type="text" data-cmpi="${i}" value="${esc(h.t)}" placeholder="${i ? 'e.g. the same hotel written differently' : 'e.g. Hosteria Vegetariana, Junín Department, Merlo, AR, 5881'}" aria-label="Hotel ${i + 1}" autocomplete="off"><div class="parsed" id="cmpp${i}">${cmpFields(cmpParse(h.t))}</div>
      <button type="button" class="link lktog" data-cmplt="${i}" aria-expanded="${open ? 'true' : 'false'}">${open ? '▾' : '▸'} Paste listing links (optional)${n ? ` · ${n} added` : ''}</button>
      <div class="lkbox${open ? '' : ' hidden'}">${CMP_SITES.map(s => { const L2 = cmpListing(h.links[s], s); return `<label class="lkin"><span>${esc(s)}</span><input type="url" data-cmpl="${i}" data-site="${esc(s)}" value="${esc(h.links[s] || '')}" placeholder="Paste the ${esc(s === 'Other' ? 'property' : s)} page link"><small class="lkid" id="cmpid${i}_${CMP_SITES.indexOf(s)}">${L2 ? (L2.id ? `${esc(L2.site)} ID <b>${esc(L2.id)}</b>` : `<i>${esc(L2.bad || '')}</i>`) : ''}</small></label>`; }).join('')}</div>
    </div>${i >= 2 ? `<button type="button" class="sm ghost" data-cmprm="${i}" title="Remove hotel ${i + 1}" style="margin-top:4px">✕</button>` : ''}</div>`; }).join('');
  document.querySelectorAll('[data-cmpi]').forEach(x => { x.oninput = () => { CMP.hotels[+x.dataset.cmpi].t = x.value; $('cmpp' + x.dataset.cmpi).innerHTML = cmpFields(cmpParse(x.value)); mmAiBar(); }; x.onkeydown = e => { if (e.key === 'Enter') mmGoFull(); }; });
  document.querySelectorAll('[data-cmpl]').forEach(x => x.oninput = () => { const i = +x.dataset.cmpl, s = x.dataset.site; CMP.hotels[i].links[s] = x.value; const L2 = cmpListing(x.value, s); $(`cmpid${i}_${CMP_SITES.indexOf(s)}`).innerHTML = L2 ? (L2.id ? `${esc(L2.site)} ID <b>${esc(L2.id)}</b>` : `<i>${esc(L2.bad || '')}</i>`) : ''; });
  document.querySelectorAll('[data-cmplt]').forEach(b => b.onclick = () => { CMP.lopen[b.dataset.cmplt] = !CMP.lopen[b.dataset.cmplt]; cmpPaintInputs(); });
  document.querySelectorAll('[data-cmprm]').forEach(b => b.onclick = () => { CMP.hotels.splice(+b.dataset.cmprm, 1); CMP.lopen = {}; cmpPaintInputs(); });
  $('cmphotels').classList.toggle('many', CMP.hotels.length > 4);
  $('cmpadd').disabled = CMP.hotels.length >= MM.maxHotels(); mmAiBar(); mmFoldApply();
}
function cmpOpen() {
  $('cmpmode').textContent = MODE === 'rej' ? 'Rejected and Add New' : 'Duplicate';
  if (!$('cmphotels').children.length) cmpPaintInputs();
  cmpEngine().catch(() => {});
}
async function cmpEngine() {   // load Pyodide + the auditor's code once
  if (CMP.py) return CMP.py;
  if (CMP.loading) return CMP.loading;
  $('cmpeng').textContent = 'Loading the audit rules… (first time only, a few seconds)';
  CMP.loading = (async () => {
    if (!window.loadPyodide) await new Promise((ok, bad) => { const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js'; sc.onload = ok; sc.onerror = () => bad(new Error('could not load the Python engine')); document.head.appendChild(sc); });
    const py = await window.loadPyodide({ indexURL: 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/' });
    const { data: kf, error } = await sb.from('kit_files').select('name,content').in('name', ['common.py', 'learn.py', 'prep_rej.py']);
    if (error || !kf || kf.length < 3) throw new Error('could not read the audit rules' + (error ? ': ' + error.message : ''));
    const src = Object.fromEntries(kf.map(r => [r.name, r.content]));
    const [c, d, lp] = await Promise.all([
      fetchAll(() => sb.from(T('corrections')).select('*').is('removed_at', null).order('created_at')).catch(() => []),
      fetchAll(() => sb.from(T('pair_decisions')).select('*').is('removed_at', null).not('masters', 'is', null).order('created_at')).catch(() => []),
      sb.from(T('learn_patterns')).select('*').then(r => r.data || []).catch(() => [])]);
    py.runPython(CMP_GLUE);
    py.globals.set('SRC_JSON', JSON.stringify(src)); py.globals.set('DATA_JSON', JSON.stringify({ corrections: c, pair_decisions: d, learn_patterns: lp }));
    const info = JSON.parse(py.runPython('import json\ninit(json.loads(SRC_JSON), json.loads(DATA_JSON))'));
    await cmpLoadFb();
    CMP.py = py; $('cmpeng').textContent = `Audit rules ready · ${info.items} past corrections / decisions, ${info.patterns} learned patterns`;
    if (CMP.hotels.some(h => Object.values(h.links).some(Boolean))) cmpPaintInputs();   // listing IDs now read with the auditor's own check
    return py;
  })();
  CMP.loading.catch(e => { CMP.loading = null; $('cmpeng').textContent = 'Could not load the audit rules: ' + (e.message || e) + ' - press Compare to try again'; });
  return CMP.loading;
}
const cmpPy = (fn, ...a) => JSON.parse(CMP.py.globals.get(fn)(...a.map(x => typeof x === 'string' ? x : JSON.stringify(x))));
// spelling / language variants of the same word (accents are ignored anyway): Pension = Penzion = Pensión, Hotel = Hôtel ...
const CMP_VAR = { penzion: 'pension', pensione: 'pension', pensao: 'pension', pensiune: 'pension', pansiyon: 'pension', pensjonat: 'pension', hotell: 'hotel', hotelli: 'hotel', otel: 'hotel', hoteru: 'hotel',
  apartament: 'apartment', apartamento: 'apartment', apartamentos: 'apartments', appartement: 'apartment', appartamento: 'apartment', apartmani: 'apartments', apartmany: 'apartments', vila: 'villa', residencia: 'residence', residenza: 'residence', residenz: 'residence',
  hostel: 'hostel', ostello: 'hostel', albergue: 'hostel', guesthouse: 'guest house', gasthaus: 'guest house', pousada: 'pousada' };
const cmpWords = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const cmpCanon = n => cmpWords(n).split(' ').map(t => CMP_VAR[t] || t).join(' ');
const CMP_TYPEW = new Set(['pension', 'hotel', 'hostel', 'guest', 'house', 'guest house', 'apartment', 'apartments', 'villa', 'residence', 'inn', 'motel', 'resort', 'b', 'bb', 'lodge', 'pousada']);
const cmpCore = n => cmpCanon(n).split(' ').filter(t => t && !CMP_TYPEW.has(t)).join(' ');   // name without type words (Pension, Hotel ...)
// ---------- saved corrections (Compare hotels feedback; never used by the audit itself) ----------
const cmpHKey = h => `${cmpCanon(h.HotelName)}|${cmpFold(h.CityName)}`;
const cmpPKey = (a, b) => [cmpHKey(a), cmpHKey(b)].sort().join(' || ');
const cmpFbOf = (kind, f) => (CMP.fb || []).filter(x => x.kind === kind && f(x));   // newest first
function cmpNumFix(h, bno) {   // a saved "building number / street number" correction for this exact address wins over the rule
  const rows = cmpFbOf('number', x => x.hotel_key === cmpHKey(h) && cmpWords(x.data.line1) === cmpWords(h.Line1));
  let b = String(bno || '').toLowerCase(), fixed = false;
  const bld = rows.find(x => x.data.type === 'building');
  if (bld) { b = String(bld.data.number).toLowerCase(); fixed = true; }
  else if (b && rows.some(x => x.data.type === 'street' && String(x.data.number).toLowerCase() === b)) { b = ''; fixed = true; }
  return { b, fixed };
}
function cmpAddr(h, bnoIn) {
  const fx = typeof bnoIn === 'object' && bnoIn ? bnoIn : { b: bnoIn, fixed: false }, bno = fx.b;   // parts of an entered address. Only the auditor's bno() counts as a building / house number;
  // other numbers stay part of the street name ("Calle 5", "5th Avenue", "Route 66").
  const line = String(h.Line1 || ''), b = String(bno || '').toLowerCase();
  let rest = line;
  if (b) { const rx = new RegExp(`(^|[\\s,#])${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s,])`, 'i'); rest = line.replace(rx, '$1'); }
  const streetNums = (rest.match(/\b\d+[a-z]?\b/gi) || []).map(x => x.toLowerCase());
  return { street: cmpWords(rest), streetShow: rest.replace(/\s+,/g, ',').replace(/\s{2,}/g, ' ').replace(/^[\s,#]+|[\s,#]+$/g, ''), num: b, streetNums, fixed: fx.fixed,
    zip: cmpDigits(h.ZipCode), city: cmpFold(h.CityName) };
}
// same street address: same street (with its own street-name numbers) and the same building number; when a building number is
// missing on one side, the other details must agree instead (postal code, or the city when no postal code is given)
function cmpSameAddr(A, B) {
  if (!A.street || A.street !== B.street) return { same: false };
  if (A.num && B.num) return { same: A.num === B.num && (!A.city || !B.city || A.city === B.city), how: 'street and building number' };
  if (A.zip && B.zip) return { same: A.zip === B.zip, how: 'street and postal code (building number missing)', noNum: true };
  if (A.city && B.city) return { same: A.city === B.city, how: 'street and city (building number and postal code missing)', noNum: true };
  return { same: false };
}
const cmpDigits = z => String(z || '').replace(/\D/g, '');
const cmpFold = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');
const cmpSameV = v => v === 'Same' || v === 'Error';   // Duplicate tab: Same / Different; Rejected tab: Error = same hotel
const cmpPairs = n => { const o = []; for (let j = 1; j < n; j++) o.push([0, j]); return o; };   // the user's choice (16 Dec): is every hotel the same as hotel 1? 10 hotels = 9 pairs
function cmpDist(a, b) { if (!a || !b) return null; const p = Math.PI / 180, d = Math.sin((b.lat - a.lat) * p / 2) ** 2 + Math.cos(a.lat * p) * Math.cos(b.lat * p) * Math.sin((b.lon - a.lon) * p / 2) ** 2; return 12742000 * Math.asin(Math.sqrt(d)); }
function cmpDir(a, b) { const p = Math.PI / 180, y = Math.sin((b.lon - a.lon) * p) * Math.cos(b.lat * p), x = Math.cos(a.lat * p) * Math.sin(b.lat * p) - Math.sin(a.lat * p) * Math.cos(b.lat * p) * Math.cos((b.lon - a.lon) * p); const deg = (Math.atan2(y, x) / p + 360) % 360; return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(deg / 45) % 8]; }
const cmpKm = m => m == null ? '' : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
// ---------- the verdict: always Same / Different with a confidence; built from the auditor's rule outputs + listing / web proof ----------
// A wrong merge is worse than a missed duplicate: without enough evidence for Same the answer is "Different hotels" with Low confidence.
function cmpVerdict(p, R) {
  const r = p.r, a = R.hs[p.i], b = R.hs[p.j], lk = p.lk, w = p.web || {};
  const sv = p.variant ? ' (name: spelling variant only)' : '';
  const V = (v, conf, why, src) => ({ v, conf, why: why + (v === 'same' && sv && !/spelling/.test(why) ? sv : ''), src });
  const mc = cmpFbOf('match', f => f.pair_key === cmpPKey(a, b))[0];
  if (mc) return V(mc.data.verdict, 'High', `Saved correction by ${prettyWho(mc.edited_by || mc.created_by)} (${fmtDay(ymd(mc.edited_at || mc.created_at))})${mc.data.reason ? ': ' + mc.data.reason : ''}`, 'Correction');
  if (lk.dbl.length) { const d = lk.dbl[0]; return V('diff', 'High', `Double listing: ${d.site} has a separate page for each hotel (${d.a.id} / ${d.b.id})`, 'Links'); }
  if (lk.same.length) { const d = lk.same[0]; return V('same', 'High', `Same listing: both links are the same ${d.site} page (${d.a.id})`, 'Links'); }
  if (r.learned) return V(cmpSameV(r.learned) ? 'same' : 'diff', 'Medium', `Learned pattern: ${(r.learnedPattern || {}).count || 2} manual confirmations in a row for this kind of pair`, 'Rules');
  if (r.exactName && r.exactAddress) return V('same', 'High', 'Name and address are exactly the same', 'Rules');
  if (r.reviewRule === 'same_both') return V('same', 'High', 'Same name and same street address at the same place', 'Rules');
  if (r.reviewRule === 'diff_both') return V('diff', 'High', 'Name and address are both clearly different', 'Rules');
  const ca = cmpFbOf('aka', f => f.data.action === 'add' && ((f.hotel_key === cmpHKey(a) && cmpCanon(f.data.name) === cmpCanon(b.HotelName)) || (f.hotel_key === cmpHKey(b) && cmpCanon(f.data.name) === cmpCanon(a.HotelName))))[0];
  if (ca) return V('same', 'Medium', `Saved correction: "${ca.data.name}" is another name of hotel ${ca.hotel_key === cmpHKey(a) ? p.i + 1 : p.j + 1}`, 'Correction');
  // web proof (only real evidence changes the answer)
  if (w.sameOsm) return V('same', 'High', `Both are the same place on OpenStreetMap (${w.sameOsm})`, 'Web');
  if (w.aka) return V('same', 'Medium', `Also known as: "${w.aka.name}" (${w.aka.src}) matches hotel ${w.aka.other}`, 'Web');
  if (w.samePhone || w.sameWeb) return V('same', 'Medium', `Same ${w.samePhone ? 'phone number' : 'website'} on OpenStreetMap${w.dist != null ? `, ${cmpKm(w.dist)} apart` : ''}`, 'Web');
  if (w.dist != null && w.dist > 1000) return V('diff', 'Medium', `${cmpKm(w.dist)} apart on the map${r.nameRelation === 'same' ? ' although the names are the same' : ''}`, 'Web');
  if (w.addrDiffer) return V('diff', 'Medium', 'The addresses found on the web are clearly different', 'Web');
  if (w.diffPhone) return V('diff', 'Medium', 'Different phone numbers on OpenStreetMap', 'Web');
  if (w.doubleWeb) return V('diff', 'Medium', `Double web: each hotel has its own website (${[...new Set(w.doubleWeb.map(x => x.host))].slice(0, 2).join(' / ')})`, 'Web');
  if (w.dist != null && w.dist < 200 && r.nameRelation !== 'differ' && !r.bnoDiffer) return V('same', 'Medium', `Similar names and only ${cmpKm(w.dist)} apart on the map`, 'Web');
  if (r.bnoDiffer) return V('diff', 'Medium', `Building numbers differ (${r.bno1} vs ${r.bno2})`, 'Rules');
  const zA = cmpDigits(a.ZipCode), zB = cmpDigits(b.ZipCode), city = a.CityName && b.CityName && cmpFold(a.CityName) === cmpFold(b.CityName);
  if (r.nameRelation === 'same' && r.addrRelation !== 'differ' && city && zA && zA === zB) return V('same', 'Medium', `Same name${p.variant ? ' (spelling variant only)' : ''}, same city and same postal code`, 'Rules');
  if (r.nameRelation === 'differ') return V('diff', 'Medium', 'Names are clearly different and nothing links them', 'Rules');
  if (r.addrRelation === 'differ') return V('diff', 'Medium', 'Addresses are clearly different', 'Rules');
  if (zA && zB && zA !== zB) return V('diff', 'Medium', `Postal codes differ (${a.ZipCode} / ${b.ZipCode})`, 'Rules');
  const thin = h => !h.Line1 && !h.CityName && !h.ZipCode;
  if (thin(a) && thin(b) && r.nameRelation === 'unclear' && !w.anyFound) return V('diff', 'Low', 'Only the names were given and nothing else could be compared', 'Rules');
  if (p.sameAddr && r.nameRelation !== 'same') return V('diff', 'Low', 'Same address but different names: possibly another name or two businesses in one building', 'Rules');
  const what = [r.nameRelation === 'same' ? (p.variant ? 'same name, spelling variant only' : 'same name') : 'similar names', r.addrMissing.some(Boolean) ? 'a street address is missing' : 'the address could not be confirmed', city ? 'same city' : ''].filter(Boolean).join(', ');
  return V('diff', 'Low', `Not enough evidence for the same hotel (${what})`, w.done ? 'Web' : 'Rules');
}
function cmpBuildPairs(hs, mode) {
  return cmpPairs(hs.length).map(([i, j]) => {
    const a = hs[i], b = hs[j], variant = cmpCanon(a.HotelName) === cmpCanon(b.HotelName) && a.HotelName.trim() !== b.HotelName.trim() && cmpWords(a.HotelName) !== cmpWords(b.HotelName);
    // a spelling variant only: the rules see one spelling of the name (nothing else changes)
    const r0 = variant ? cmpPy('pair', { ...a, HotelName: cmpCanon(a.HotelName) }, { ...b, HotelName: cmpCanon(b.HotelName) }, mode) : cmpPy('pair', a, b, mode);
    const A = cmpAddr(a, cmpNumFix(a, r0.bno1)), B = cmpAddr(b, cmpNumFix(b, r0.bno2));
    const r = { ...r0, bno1: A.num, bno2: B.num, bnoDiffer: !!(A.num && B.num) && cmpPy('bno_differ_info', A.num, B.num).differ, numFixed: A.fixed || B.fixed };
    const sa = cmpSameAddr(A, B);
    return { i, j, r, variant, A, B, sameAddr: sa.same, sameAddrHow: sa.how, lk: cmpListPair(i, j), web: null };
  });
}
async function cmpRun(withWeb, audit, fast) {
  const hs = CMP.hotels.map(mmHotel);
  const n = hs.filter(Boolean).length;
  if (n < 2 || hs.slice(0, n).some(h => !h)) { toast('Enter at least 2 hotels, one per line.'); return; }
  const mode0 = MODE === 'rej' ? 'rej' : 'dup';
  if (audit || fast) CMP.fast = !!fast;
  if (audit) {   // the audit card and the audit job start at once - they do not wait for the instant check's rules engine
    cmpAudReset(); CMP.res = null; CMP.web = null; $('cmpout').classList.remove('hidden');
    $('cmpout').innerHTML = mmMainHtml({ hs: hs.slice(0, n), pairs: [] }) + '<div class="qlook"><span class="sub">Extra info: instant quick look loading…</span></div>';
    cmpAudStart({ hs: hs.slice(0, n), mode: mode0, pairs: cmpPairs(n).map(([i, j]) => ({ i, j })) });
  } else if (fast) {   // Fast check: the audit rules + open web data in the browser, no audit runner
    cmpAudReset(); CMP_AUD.st = { status: 'none' }; CMP.res = null; CMP.web = null; $('cmpout').classList.remove('hidden');
    mmFastStart({ hs: hs.slice(0, n), mode: mode0, pairs: cmpPairs(n).map(([i, j]) => ({ i, j })) });
  }
  if (fast) MM.step = 'Loading the audit rules…';
  try { await cmpEngine(); } catch (e) { $('cmpout').innerHTML = `<div class="msg bad">Could not load the audit rules: ${esc(e.message || e)}</div>`; return; }
  if (CMP.running) { CMP.stop = true; if (CMP.ctl) CMP.ctl.abort(); for (let k = 0; k < 50 && CMP.running; k++) await new Promise(r => setTimeout(r, 100)); }
  const mode = MODE === 'rej' ? 'rej' : 'dup';
  CMP.res = { hs: hs.slice(0, n), mode, at: new Date(), pairs: cmpBuildPairs(hs.slice(0, n), mode) };
  CMP.web = null; CMP.open = {}; CMP.reasonEdited = false; if (fast) MM.step = 'Checking names and addresses with the audit rules…'; cmpPaint();
  setTimeout(() => cmpWeb(), 50);   // best-effort web check in the background; the verdict above never waits for it
}
// ---------- web check: free, open data only, best effort ----------
const CMP_LIMIT = 20000, CMP_FAST_LIMIT = 15000;   // per hotel (all hotels run at the same time)
let cmpLastCall = 0, cmpOsmQ = Promise.resolve();
async function cmpFetch(url, signal, osm) {   // OpenStreetMap asks for at most 1 request per second (a queue, so parallel lookups keep to it)
  if (osm) { const slot = cmpOsmQ.then(async () => { const wait = Math.max(0, cmpLastCall + 1100 - Date.now()); if (wait) await new Promise(r => setTimeout(r, wait)); cmpLastCall = Date.now(); }); cmpOsmQ = slot.catch(() => {}); await slot; if (signal && signal.aborted) throw new Error('stopped'); }
  const r = await fetch(url, { signal, headers: { 'Accept-Language': 'en' } }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json();
}
const CMP_KIND = /^(hotel|hostel|guest_house|motel|apartment|chalet|camp_site|caravan_site|alpine_hut|resort|wilderness_hut)$/;
const nomi = q => `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&extratags=1&namedetails=1&limit=8&q=${encodeURIComponent(q)}`;
async function cmpLookup(h, signal) {
  const out = { found: false, aka: [], loc: null };
  const wpSearch = cmpFetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=3&format=json&origin=*&srsearch=${encodeURIComponent([h.HotelName, h.CityName].filter(Boolean).join(' '))}`, signal).catch(() => null);
  const qs = [...new Set([[h.HotelName, h.Line1, h.CityName, h.StateName, h.CountryName], [h.HotelName, h.CityName, h.CountryName], [h.HotelName, h.CountryName]].map(x => x.filter(Boolean).join(', ')))];
  let best = null;
  for (const q of qs) {
    const list = await cmpFetch(nomi(q), signal, true);
    if (list.length) out.candidates = (out.candidates || 0) + list.length;
    // accept only a very similar name in the same city (or postal code) and the same country
    const sc = list.map(x => { const nm = (x.namedetails || {}).name || x.name || '', rel = cmpPy('name_match_info', cmpCanon(h.HotelName), cmpCanon(nm)), ad = x.address || {};
        const cityOk = !!h.CityName && [ad.city, ad.town, ad.village, ad.municipality, ad.suburb, ad.hamlet].some(c => c && cmpFold(c) === cmpFold(h.CityName));
        const zipOk = !!(h.ZipCode && ad.postcode) && cmpDigits(ad.postcode) === cmpDigits(h.ZipCode);
        const iso = CMP_ISO.get(h.CountryName || ''), ctryOk = !h.CountryName || (iso && ad.country_code ? iso === String(ad.country_code).toUpperCase() : !ad.country || cmpFold(ad.country) === cmpFold(h.CountryName));
        const nameOk = cmpCanon(nm) === cmpCanon(h.HotelName) || (cmpCore(nm).length >= 3 && cmpCore(nm) === cmpCore(h.HotelName)) || (rel.relation !== 'differ' && rel.sim >= .85);
        return { x, nm, rel, ok: nameOk && (cityOk || zipOk) && ctryOk, score: rel.sim + (CMP_KIND.test(x.type) ? .15 : 0) }; })
      .filter(o => o.ok).sort((a, b) => b.score - a.score);
    if (sc.length) { best = sc[0]; out.same = sc.slice(1).filter(o => `${o.x.osm_type}/${o.x.osm_id}` !== `${best.x.osm_type}/${best.x.osm_id}` && cmpCore(o.nm) === cmpCore(best.nm)); break; }
  }
  out.webs = []; out.otaRaw = [];
  const addOta = (u, src, page) => { const t = String(u || '').trim(); if (t) out.otaRaw.push({ url: t, src, page }); };
  const addWeb = (u, src, name, page) => { const url = cmpUrl(u); if (!url) return; const host = cmpHost(url); if (host && !out.webs.some(x => x.host === host)) out.webs.push({ url, host, src, name, page }); };
  const addAka = (name, src, url) => { name = String(name || '').trim(); if (name && name.length < 90 && cmpFold(name) !== cmpFold(h.HotelName) && !out.aka.some(a => cmpFold(a.name) === cmpFold(name))) out.aka.push({ name, src, url }); };
  let wdId = null, wpTitle = null;
  if (best) {
    const x = best.x, nd = x.namedetails || {}, et = x.extratags || {}, ad = x.address || {}, osmUrl = `https://www.openstreetmap.org/${x.osm_type}/${x.osm_id}`;
    if (cmpWords(best.nm) !== cmpWords(h.HotelName)) addAka(best.nm, 'OpenStreetMap name', osmUrl);
    Object.entries(nd).filter(([k]) => /^(alt_name|old_name|official_name|short_name|loc_name|int_name|name:[a-z]{2,3})$/.test(k)).forEach(([, v]) => String(v).split(';').forEach(n => addAka(n, 'OpenStreetMap', osmUrl)));
    const street = [ad.house_number, ad.road].filter(Boolean).join(' ');
    Object.assign(out, { found: true, osm: `${x.osm_type}/${x.osm_id}`, url: osmUrl, name: best.nm, kind: x.type, display: x.display_name,
      row: { HotelName: best.nm, Line1: street, CityName: ad.city || ad.town || ad.village || ad.municipality || '', StateName: ad.state || '', ZipCode: ad.postcode || '', CountryName: ad.country || '' },
      website: cmpUrl(et.website || et['contact:website'] || et.url), phone: et.phone || et['contact:phone'] || null,
      loc: { lat: +x.lat, lon: +x.lon, level: 'hotel', label: best.nm } });
    // listing pages that OpenStreetMap stores for this entry (Booking.com / Expedia / Hotels.com only)
    Object.entries(et).filter(([k]) => /^(contact:)?(booking|booking\.com|expedia|hotels(\.com)?)$/i.test(k)).forEach(([k, v]) => String(v).split(';').forEach(u => {
      u = u.trim(); if (!u) return;
      if (/booking/i.test(k) && !/^https?:|\./i.test(u)) u = `https://www.booking.com/hotel/${u.replace(/^\/+|\.html$/g, '')}.html`;   // "cz/pension-x" form
      addOta(u, 'OpenStreetMap', osmUrl); }));
    ['website', 'contact:website', 'url', 'website:en'].forEach(k => String(et[k] || '').split(';').forEach(u => { if (/(booking\.com|expedia\.|hotels\.com)/i.test(u)) addOta(u, 'OpenStreetMap', osmUrl); }));
    ['website', 'contact:website', 'url', 'website:en'].forEach(k => String(et[k] || '').split(';').forEach(u => addWeb(u, 'OpenStreetMap', best.nm)));
    // other OpenStreetMap entries with the same name in the same city / postal code count too (each with its own website)
    (out.same || []).forEach(o => ['website', 'contact:website', 'url'].forEach(k => String((o.x.extratags || {})[k] || '').split(';').forEach(u => addWeb(u, 'OpenStreetMap (2nd entry)', o.nm, `https://www.openstreetmap.org/${o.x.osm_type}/${o.x.osm_id}`))));
    wdId = /^Q\d+$/.test(et.wikidata || '') ? et.wikidata : null;
    if (et.wikipedia && /^en:/.test(et.wikipedia)) wpTitle = et.wikipedia.slice(3);
    const f = cmpFold, row = out.row;
    out.zipOk = h.ZipCode && row.ZipCode ? cmpDigits(row.ZipCode) === cmpDigits(h.ZipCode) : null;
    out.cityOk = h.CityName ? [row.CityName, ad.town, ad.village, ad.city, ad.municipality, ad.suburb].some(c => c && f(c) === f(h.CityName)) || f(x.display_name).includes(f(h.CityName)) : null;
    out.streetOk = h.Line1 && street ? cmpPy('addr_info', h, row).relation !== 'differ' && f(h.Line1).includes(f(ad.road || '').slice(0, 8)) : null;
  }
  out.akaStep = true; if (CMP.fast) MM.step = 'Searching also / formerly known as… (Wikidata, Wikipedia)';
  try {   // Wikidata: other names (aliases), website, Wikipedia page
    if (wdId) {
      const wd = await cmpFetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${wdId}&props=aliases|labels|claims|sitelinks&sitefilter=enwiki&format=json&origin=*`, signal);
      const e = (wd.entities || {})[wdId] || {}, wdUrl = `https://www.wikidata.org/wiki/${wdId}`;
      Object.values(e.aliases || {}).flat().forEach(a => addAka(a.value, 'Wikidata', wdUrl));
      Object.values(e.labels || {}).forEach(a => addAka(a.value, 'Wikidata', wdUrl));
      const ids = p => ((e.claims || {})[p] || []).map(c => String(((c.mainsnak || {}).datavalue || {}).value || '').trim()).filter(Boolean);
      ids('P3607').forEach(v => addOta(`https://www.booking.com/hotel/${v.replace(/^\/+|\.html$/g, '')}.html`, 'Wikidata', wdUrl));   // Booking.com hotel ID
      ids('P5651').forEach(v => addOta(`https://www.expedia.com/h${v.replace(/^h/i, '')}.Hotel-Information`, 'Wikidata', wdUrl));   // Expedia hotel ID
      ((e.claims || {}).P856 || []).forEach(c => { const v = ((c.mainsnak || {}).datavalue || {}).value; addWeb(v, 'Wikidata', best ? best.nm : h.HotelName, wdUrl); if (!out.website && v) out.website = cmpUrl(v); });
      if (!wpTitle && e.sitelinks && e.sitelinks.enwiki) wpTitle = e.sitelinks.enwiki.title;
      out.wikidata = wdUrl;
    }
    if (!wpTitle) {   // Wikipedia search by name + city; only a page whose title is the same hotel name counts
      const s = (await wpSearch) || {};
      const hit = ((s.query || {}).search || []).find(x => cmpCanon(x.title.replace(/\s*\(.*\)$/, '')) === cmpCanon(h.HotelName) && (!h.CityName || cmpFold(x.snippet || '').includes(cmpFold(h.CityName)) || cmpFold(x.title).includes(cmpFold(h.CityName))));
      if (hit) wpTitle = hit.title;
    }
    if (wpTitle) {   // Wikipedia: redirects (other names) and "formerly / also known as" in the intro
      const wp = await cmpFetch(`https://en.wikipedia.org/w/api.php?action=query&prop=redirects|extracts&exintro=1&explaintext=1&rdlimit=50&redirects=1&format=json&origin=*&titles=${encodeURIComponent(wpTitle)}`, signal);
      const pg = Object.values((wp.query || {}).pages || {})[0] || {}, wpUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent((pg.title || wpTitle).replace(/ /g, '_'))}`;
      if (pg.pageid) {
        out.wikipedia = wpUrl;
        (pg.redirects || []).forEach(rd => addAka(rd.title, 'Wikipedia', wpUrl));
        const ex = String(pg.extract || ''), rx = /\b(?:formerly(?: known as)?|previously(?: known as)?|originally(?: known as)?|also known as|renamed from|was called|operated as)\s+(?:the\s+)?["“]?([A-Z][^,;.()"”\n]{2,60})/g;
        let m; while ((m = rx.exec(ex))) addAka(m[1].trim(), 'Wikipedia', wpUrl);
        if (!out.found) out.found = true;
      }
    }
  } catch (e) { if (signal.aborted) throw e; }
  if (!out.loc) {   // map position from the address, else the city only
    const q1 = h.Line1 ? [h.Line1, h.ZipCode, h.CityName, h.StateName, h.CountryName].filter(Boolean).join(', ') : null;
    const q2 = h.CityName ? [h.CityName, h.StateName, h.CountryName].filter(Boolean).join(', ') : null;
    for (const [q, level] of [[q1, 'address'], [q2, 'city']]) {
      if (!q) continue;
      const g = await cmpFetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(q)}`, signal, true);
      if (g[0]) { out.loc = { lat: +g[0].lat, lon: +g[0].lon, level, label: g[0].display_name }; break; }
    }
  }
  if (h.Lat != null && h.Long != null) out.loc = { lat: +h.Lat, lon: +h.Long, level: 'given', label: 'coordinates from the pasted row' };   // the row's own coordinates win
  return out;
}

async function cmpWeb() {   // all hotels at once (OpenStreetMap calls still queue at 1 per second)
  if (!CMP.res || CMP.running) return;
  const R = CMP.res;
  CMP.running = true; CMP.stop = false; const ctl = new AbortController(); CMP.ctl = ctl;
  $('cmpstop').classList.remove('hidden'); $('cmpweb').disabled = true;
  const hs = R.hs, out = hs.map(() => ({ state: 'checking' })); CMP.web = out; cmpPaint();
  if (CMP.fast) MM.step = 'Searching OpenStreetMap, Wikidata and Wikipedia…';
  const limit = CMP.fast ? CMP_FAST_LIMIT : CMP_LIMIT;
  await Promise.all(hs.map(async (h, i) => {
    const one = new AbortController(), kill = () => one.abort(); ctl.signal.addEventListener('abort', kill);
    const timer = setTimeout(kill, limit);
    try { Object.assign(out[i], await cmpLookup(h, one.signal), { state: 'done' }); }
    catch (e) { Object.assign(out[i], { state: CMP.stop ? 'stopped' : one.signal.aborted ? 'timeout' : 'error', err: String(e.message || e) }); }
    clearTimeout(timer); ctl.signal.removeEventListener('abort', kill);
  }));
  out.forEach(o => { if (o.state === 'waiting' || o.state === 'checking') o.state = 'stopped'; });
  CMP.running = false; $('cmpstop').classList.add('hidden'); $('cmpweb').disabled = false;
  if (CMP.res !== R) return;
  cmpEvalWeb();
  cmpPaint();
}
function cmpEff(i) {   // other names and websites of hotel i: what the web check verified, adjusted by saved corrections
  const R = CMP.res, h = R.hs[i], x = CMP.web && CMP.web[i], k = cmpHKey(h);
  const akaRm = new Set(cmpFbOf('aka', f => f.hotel_key === k && f.data.action === 'remove').map(f => cmpFold(f.data.name)));
  const webRm = new Set(cmpFbOf('website', f => f.hotel_key === k && f.data.action === 'remove').map(f => cmpHost(cmpUrl(f.data.url))));
  const aka = ((x && x.aka) || []).filter(n => !akaRm.has(cmpFold(n.name)));
  cmpFbOf('aka', f => f.hotel_key === k && f.data.action === 'add').forEach(f => { if (!aka.some(n => cmpFold(n.name) === cmpFold(f.data.name))) aka.push({ name: f.data.name, src: 'Correction', url: cmpUrl(f.data.proof) || null, fb: f.id }); });
  const webs = ((x && x.webs) || []).filter(y => !webRm.has(y.host));
  cmpFbOf('website', f => f.hotel_key === k && f.data.action === 'add').forEach(f => { const u = cmpUrl(f.data.url), host = cmpHost(u); if (u && !webs.some(y => y.host === host)) webs.push({ url: u, host, src: 'Correction', name: h.HotelName, fb: f.id }); });
  return { aka, webs, akaRm, webRm };
}
const CMP_OTA3 = ['Booking.com', 'Expedia', 'Hotels.com'];
function cmpOta(i) {   // this hotel's verified property pages on Booking.com / Expedia / Hotels.com (the auditor's listing_id check)
  const R = CMP.res, h = R.hs[i], x = CMP.web && CMP.web[i], k = cmpHKey(h), out = [];
  const add = (url, src, page) => { const l = cmpListing(url, ''); if (!l || !l.id || !CMP_OTA3.includes(l.site)) return; if (!out.some(o => o.site === l.site && o.id === l.id)) out.push({ site: l.site, id: l.id, url: l.url, src, page }); };
  CMP_OTA3.forEach(s => { const u = (CMP.hotels[i] || {}).links && CMP.hotels[i].links[s]; if (u) add(u, 'your link'); });
  ((x && x.otaRaw) || []).forEach(o => add(o.url, o.src, o.page));
  cmpFbOf('website', f => f.hotel_key === k && f.data.action === 'add').forEach(f => add(f.data.url, 'Correction'));
  const rm = cmpEff(i).webRm; return out.filter(o => !rm.has(cmpHost(o.url)));
}
function cmpOtaTab(i) {   // "Double Web" tab under the hotel's name; hidden when no verified listing on the three sites
  const L3 = cmpOta(i); if (!L3.length) return '';
  const by = s => L3.filter(o => o.site === s), dbl = CMP_OTA3.filter(s => by(s).length > 1), open = CMP.otaOpen[i] !== false;
  return `<div class="otatab"><button type="button" class="otatabh" data-cmpota="${i}" aria-expanded="${open}">Double Web <span class="sub">(${L3.length})</span></button>
    ${open ? `<div class="otapanel">${dbl.length ? `<div class="mis" style="font-size:12.5px;margin-bottom:4px">${dbl.map(s => `${by(s).length} separate listings on ${s}`).join(' · ')}</div>` : ''}${CMP_OTA3.map(s => by(s).map((o, n) => `<a class="lkchip${by(s).length > 1 ? ' otadbl' : ''}" href="${esc(o.url)}" target="_blank" rel="noopener" title="${esc(`${s} property ${o.id} - from ${o.src}`)}">${esc(s)}${by(s).length > 1 ? ` (${n + 1})` : ''}</a>`).join('')).join('')}</div>` : ''}</div>`;
}
function cmpEvalWeb() {   // web proof for each pair: same map object, a proven other name, distance, addresses, phone, websites
  const R = CMP.res, out = CMP.web, hs = R.hs; if (!R || !out || out.some(o => o.state === 'waiting' || o.state === 'checking')) return;
  R.pairs.forEach(p => {
    const a = out[p.i], b = out[p.j], ea = cmpEff(p.i), eb = cmpEff(p.j), w = { done: true, anyFound: !!((a && a.found) || (b && b.found)) };
    if (a.found && b.found && a.osm && a.osm === b.osm) w.sameOsm = a.name;
    const same = (n, m) => !!m && cmpPy('name_match_info', n, m).relation === 'same';
    const ak = (e, x, other, ox, k) => e.aka.filter(n => n.src !== 'Correction' && (same(n.name, other.HotelName) || (ox && ox.name && same(n.name, ox.name)))).map(n => ({ ...n, other: k + 1 }))[0] || null;
    w.aka = ak(ea, a, hs[p.j], b, p.j) || ak(eb, b, hs[p.i], a, p.i) || null;
    if (a.loc && b.loc) {
      const d = cmpDist(a.loc, b.loc); w.mapDist = d; w.dir = cmpDir(a.loc, b.loc); w.levels = [a.loc.level, b.loc.level];
      if (a.loc.level !== 'city' && b.loc.level !== 'city') w.dist = d;   // city-level pins never decide
    }
    if (a.found && b.found && a.row && b.row && a.row.Line1 && b.row.Line1 && a.osm !== b.osm && cmpPy('addr_info', a.row, b.row).relation === 'differ') w.addrDiffer = true;
    const ph = x => { const d = cmpDigits(x && x.phone); return d.length >= 7 ? d.slice(-8) : ''; };
    if (a.osm && b.osm && a.osm !== b.osm && ph(a) && ph(b)) { if (ph(a) === ph(b)) w.samePhone = true; else w.diffPhone = true; }
    const ha = new Set(ea.webs.map(x => x.host)), hb = eb.webs.map(x => x.host);
    if (ha.size && hb.some(x => ha.has(x))) w.sameWeb = true;
    else if (ha.size && hb.length && a.osm !== b.osm) w.doubleWeb = [...ea.webs.map(x => ({ ...x, hotel: p.i + 1 })), ...eb.webs.map(x => ({ ...x, hotel: p.j + 1 }))];
    w.osm = !a.osm || !b.osm ? 'none' : a.osm === b.osm ? 'same' : 'diff';
    p.web = w;
  });
}
// ---------- search chips ----------
function cmpChips(h, w) {   // built from this hotel's own name, address and city
  const nm = h.HotelName, q = encodeURIComponent([nm, h.Line1, h.CityName, h.StateName, h.CountryName].filter(Boolean).join(' ')), qn = encodeURIComponent([nm, h.CityName].filter(Boolean).join(' ')), g = s => `https://www.google.com/search?q=${encodeURIComponent(s)}`;
  const c = [['Google "also known as"', g(`"${nm}" ${h.CityName || ''} ("formerly" OR "also known as" OR "renamed" OR "previously")`)], ['Google', g([nm, h.Line1, h.CityName].filter(Boolean).join(' '))],
    ['Google Maps', `https://www.google.com/maps/search/?api=1&query=${q}`], ['Google Images', `https://www.google.com/search?tbm=isch&q=${qn}`],
    ['Booking.com', `https://www.booking.com/searchresults.html?ss=${qn}`], ['Expedia', `https://www.expedia.com/Hotel-Search?destination=${qn}`], ['Hotels.com', `https://www.hotels.com/Hotel-Search?destination=${qn}`],
    ['Tripadvisor', `https://www.tripadvisor.com/Search?q=${qn}`], ['Agoda', g(`site:agoda.com ${nm} ${h.CityName || ''}`)]];
  if (w && w.webs) w.webs.forEach(x => c.push([`Website: ${x.host}`, x.url]));
  if (w && w.wikipedia) c.push(['Wikipedia page', w.wikipedia]);
  if (w && w.wikidata) c.push(['Wikidata entry', w.wikidata]);
  return c.map(([l, u]) => lk(u, l)).join('');
}
// ---------- painting ----------
const CMP_V = { same: ['Same', 'v-same'], diff: ['Different', 'v-diff'], manual: ['Different', 'v-diff'] };
function cmpDwCol(p) {   // "Double web" column: per hotel, red when one name has several verified websites
  const R = CMP.res, col = (i) => { const E = cmpEff(i), x = CMP.web && CMP.web[i];
    const v = E.webs.length > 1 ? `<span class="mis">Double web</span> ${E.webs.map(y => `<span class="sitech bad"><b>${esc(y.src)}</b>${cmpWebA(y)}</span>`).join(' ')}`
      : E.webs.length === 1 ? `<span class="sub">No (1 website)</span> ${lk(E.webs[0].url, `${E.webs[0].host} (${E.webs[0].src})`)}` : `<span class="sub">${x && x.state === 'done' ? 'No verified website found' : !x ? 'not checked yet' : x.state === 'done' ? '' : 'checking…'}</span>`;
    return `<div class="acol"><div class="sub"><b>${i + 1}. ${esc(R.hs[i].HotelName)}</b> · Double web</div><div class="dwv">${v}</div></div>`; };
  const pw = p.web && p.web.doubleWeb ? `<div class="pline"><b>Double web:</b> <span class="mis">each hotel has its own website</span> ${p.web.doubleWeb.map(x => `<span class="sitech bad"><b>Hotel ${x.hotel}</b>${cmpWebA(x)}</span>`).join(' ')}</div>` : '';
  return `<div class="aview dwcol">${col(p.i)}${col(p.j)}</div>${pw}`;
}
function cmpWebA(x) { const u = cmpUrl(x.url); return u ? `<a href="${esc(u)}" target="_blank" rel="noopener" title="${esc(`${x.name} - website from ${x.src}`)}">${esc(x.host)}</a>` : ''; }
function cmpSiteChips(list, cls, p) {   // one chip per website, opening hotel 1's and hotel 2's page
  return list.map(d => `<span class="sitech ${cls}"><b>${esc(d.site)}</b>${d.a.id === d.b.id ? `<a href="${esc(d.a.url)}" target="_blank" rel="noopener">${esc(d.a.id)}</a>` : `<a href="${esc(d.a.url)}" target="_blank" rel="noopener" title="${esc(d.a.id)}">${p.i + 1}</a><a href="${esc(d.b.url)}" target="_blank" rel="noopener" title="${esc(d.b.id)}">${p.j + 1}</a>`}</span>`).join(' ');
}
function cmpAddrView(p, R) {   // entered addresses side by side: green = same as the other hotel, red = differs
  const a = R.hs[p.i], b = R.hs[p.j], A = p.A, B = p.B;
  const part = (lbl, mine, theirs, raw, none) => !raw ? `<span class="ap none">${lbl}: ${none || '-'}</span>` : `<span class="ap ${mine && theirs ? (mine === theirs ? 'm' : 'x') : ''}">${lbl}: <b>${esc(raw)}</b></span>`;
  const col = (h, X, Y, n) => `<div class="acol"><div class="sub"><b>${n}. ${esc(h.HotelName)}</b></div>${part('Street', X.street, Y.street, X.streetShow)}${part('Building no.', X.num, Y.num, X.num, X.streetNums.length ? 'not clear' : 'missing')}${part('Postal', X.zip, Y.zip, h.ZipCode)}${part('City', X.city, Y.city, h.CityName)}${X.streetNums.length ? `<span class="ap note">${X.num ? `${esc(X.streetNums.join(', '))} = part of the street name, not the building number` : `number${X.streetNums.length > 1 ? 's' : ''} in the street text (${esc(X.streetNums.join(', '))}) not confirmed as a building number - street, postal code and city compared instead`}</span>` : ''}</div>`;
  return `<div class="aview">${col(a, A, B, p.i + 1)}${col(b, B, A, p.j + 1)}</div>${p.sameAddrHow && p.sameAddr ? `<div class="sub">Same address by ${esc(p.sameAddrHow)}</div>` : ''}`;
}
const cmpUrl = u => { const t = String(u || '').trim().split(/[;\s]+/)[0]; if (!t) return null; try { const x = new URL(/^https?:\/\//i.test(t) ? t : 'https://' + t.replace(/^\/+/, '')); return /\./.test(x.hostname) ? x.href : null; } catch (e) { return null; } };
const cmpHost = u => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; } };
const lk = (u, t) => { const h = cmpUrl(u); return h ? `<a class="lkchip" href="${esc(h)}" target="_blank" rel="noopener" title="${esc(h)}">${esc(t)}</a>` : ''; };
function cmpPaint() {   // the audit card first (with its loading state from the first second); the instant check only inside the collapsed "Extra info"
  if (MM.hidden && (!mmSees() || !MM_FULL_AUDIT)) { $('cmpcopy').disabled = true; $('cmptabs').classList.add('hidden'); $('cmpmapw').classList.add('hidden'); $('cmpout').classList.remove('hidden'); $('cmpout').innerHTML = mmHiddenHtml(); mmWire($('cmpout')); mmFoldApply(); return; }
  const R = CMP.res; $('cmpcopy').disabled = !R; $('cmptabs').classList.toggle('hidden', !R);
  document.querySelectorAll('[data-cmptab]').forEach(b => b.setAttribute('aria-pressed', b.dataset.cmptab === CMP.tab ? 'true' : 'false'));
  if (!R) { $('cmpout').innerHTML = CMP_AUD.st && CMP_AUD.R ? mmMainHtml(CMP_AUD.R) + '<div class="qlook"><span class="sub">Extra info: instant quick look loading…</span></div>' : ''; $('cmpmapw').classList.add('hidden'); return; }   // audit card before the quick look is ready
  $('cmpout').classList.toggle('hidden', CMP.tab !== 'result'); $('cmpmapw').classList.toggle('hidden', CMP.tab !== 'map');
  R.pairs.forEach(p => p.fin = cmpVerdict(p, R));
  const extra = cmpExtraHtml(R);
  $('cmpout').innerHTML = mmMainHtml(R) + (CMP_AUD.st ? `<details class="qlook"${CMP.qlOpen ? ' open' : ''}><summary>Extra info <span class="sub">instant quick look (audit rules + OpenStreetMap / Wikidata) - not the full audit</span></summary>${extra}</details>` : `<div class="qlook">${extra}</div>`) + '<div id="cmpfb"></div>';
  const qd = document.querySelector('#cmpout details.qlook'); if (qd) qd.ontoggle = () => { CMP.qlOpen = qd.open; };
  document.querySelectorAll('#cmpout [data-cmpfix]').forEach(b => b.onclick = () => mmFix(MM.cur && MM.cur.id, +b.dataset.mmpair, R, b.dataset.mmsrc));
  mmWire($('cmpout'));
  document.querySelectorAll('[data-audcp]').forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.audcp); toast('Reason copied.'); } catch (e) { prompt('Copy the reason:', b.dataset.audcp); } });
  cmpPaintFb(); mmFoldApply();
  if (CMP.tab === 'map') cmpMap();
}
function cmpExtraHtml(R) {   // only what the audit card does not already show
  const W = CMP.web, busy = W && W.some(o => o.state === 'waiting' || o.state === 'checking');
  const ok = t => `<span class="okm">${t}</span>`, bad = t => `<span class="mis">${t}</span>`;
  const pairs = R.pairs.map(p => {
    const F = p.fin, r = p.r, w = p.web || {}, wa = W && W[p.i], wb = W && W[p.j], li = [];
    li.push(`<b>Quick look:</b> ${CMP_V[F.v][0]}${F.conf ? ` (${F.conf})` : ''} - ${esc(F.why)}`);
    if (busy) li.push('<span class="sub">Web check running…</span>');
    if (w.mapDist != null) li.push(`<b>Distance on the map:</b> ${cmpKm(w.mapDist)} ${esc(w.dir || '')}${w.dist == null ? ' <span class="sub">(approximate, city level)</span>' : ''}`);
    if (w.osm === 'same') li.push(`<b>OpenStreetMap:</b> ${ok('same entry for both hotels')}`);
    else if (w.osm === 'diff') li.push(`<b>OpenStreetMap:</b> ${bad('two different entries')} ${lk(wa.url, `${p.i + 1}: ${wa.name}`)} ${lk(wb.url, `${p.j + 1}: ${wb.name}`)}`);
    const pw = k => { const x = W && W[k]; return [x && x.phone ? esc(x.phone) : '', ...cmpEff(k).webs.map(y => lk(y.url, y.host))].filter(Boolean).join(' '); };
    if (W && (pw(p.i) || pw(p.j))) li.push(`<b>Phone / website:</b> ${p.i + 1}: ${pw(p.i) || '-'} · ${p.j + 1}: ${pw(p.j) || '-'}`);
    const ak = k => cmpEff(k).aka.slice(0, 4).map(n => esc(n.name)).join(', ');
    if (W && (ak(p.i) || ak(p.j))) li.push(`<b>Other names (OpenStreetMap / Wikidata):</b> ${p.i + 1}: ${ak(p.i) || '-'} · ${p.j + 1}: ${ak(p.j) || '-'}`);
    if (r.bnoDiffer) li.push(`<b>Building numbers:</b> ${esc(r.bno1)} / ${esc(r.bno2)}`);
    if (r.similar.length) li.push(`<b>Past corrections:</b> ${r.similar.slice(0, 2).map(x => `${esc(L(x.verdict) || x.verdict)} for ${esc((x.names || []).join(' / '))}`).join('; ')}`);
    return `<div class="xpair">${R.pairs.length > 1 ? `<div class="sub">${p.i + 1} vs ${p.j + 1}</div>` : ''}<ul class="xlist">${li.map(x => `<li>${x}</li>`).join('')}</ul></div>`;
  }).join('');
  return pairs;
}
// ---------- one correction form for the pair (like the audit file's correction / reason box) ----------
// (cmpFix of the audit portal is replaced by mmFix in MapMate)
// ---------- full audit of the entered pair: sent to the real audit runner (same research, same rules, same learning as a file pair) ----------
// The pair becomes a tiny hidden job (env "compare", file name "Compare - ..."): never shown in Files, Reports, the error sheet or the Excel downloads.
// The audit's result is the main result; the instant check above it is only a "quick look"; saved Compare corrections are shown as a separate layer.
const CMP_AUD = { job: null, rows: [], st: null, at: 0, err: '', poll: null, gen: 0 };
const CMP_AUD_COLS = ['UserName', 'CreatedOn', 'ModifiedOn', 'ExtMasterId', 'UnicaId', 'SupplierName', 'SupplierHotelId', 'HotelName', 'Line1', 'Line2', 'CityName', 'StateName', 'StateCode', 'ZipCode', 'CountryCode', 'CountryName', 'StarRating', 'Lat', 'Long', 'Phones', 'Fax', 'Email', 'Website'];
const cmpAudMaster = i => String(9100000001 + i);   // stand-in master IDs: hotel 1 = 9100000001, hotel 2 = 9100000002, ...
// (cmpAudStop / cmpAudReset / cmpAudStart / cmpAudPoll come from MapMate: mm_app.js)
const cmpAudClock = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function cmpAudHotel(m, R) { const i = +m - 9100000001; return i >= 0 && i < R.hs.length ? i : -1; }
function cmpAudHtml(R, ROWS, OPT = {}) {
  const st = ROWS ? { status: 'done' } : CMP_AUD.st; if (!st) return ''; const RW = ROWS || CMP_AUD.rows;
  const done = RW.length && RW.length >= R.pairs.length, el = cmpAudClock(Date.now() - CMP_AUD.at);
  const head = `<div class="audh"><b>${esc(OPT.title || 'Audit result')}</b> <span class="sub">${OPT.title ? '' : 'same research and rules as a file audit'}</span>`;
  if (!done) {
    const s = st.status, step = s === 'preparing' ? 'Preparing the pair (reading coordinates from the quick look)…' : s === 'queued' ? 'Waiting for the audit runner - Compare jobs go first…'
      : s === 'processing' ? (st.notes && !/^Re-audit/.test(st.notes) ? esc(st.notes) + '…' : 'Researching Booking.com, Expedia and Hotels.com…') : s === 'error' ? `<span class="mis">Could not send the pair to the audit: ${esc(CMP_AUD.err)}</span>`
      : s === 'failed' ? `<span class="mis">The audit could not run: ${esc(st.notes || '')}</span>` : s === 'cancelled' ? 'Stopped.' : esc(s);
    const slow = false && s === 'queued' && Date.now() - CMP_AUD.at > 120000 ? `<div class="sub">The runner has not picked it up yet. It checks every 15 s while it runs; it restarts every hour at :12 IST, so between about :08 and :14 IST a Compare waits for the restart. Your quick look below is ready meanwhile.</div>` : '';
    const live = !['error', 'failed', 'cancelled'].includes(s);
    return `<div class="audcard">${head}</div><div class="audprog">${live ? '<span class="spin" aria-hidden="true"></span> ' : ''}${step}${live ? ` <span class="audrun">Running… <b id="audclk">${el}</b></span>` : ''}</div>${slow}<div class="sub">${esc(mmWaitNote())}</div></div>`;
  }
  const lk = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>`, who = m => { const i = cmpAudHotel(String(m || '').replace(/^M/i, ''), R); return i < 0 ? (m ? esc(String(m)) : '') : `hotel ${i + 1}`; };
  const ck = ((RW[0] || {}).data || {}).checkedAt, took = ck && CMP_AUD.at ? cmpAudClock(new Date(ck) - CMP_AUD.at) : el;   // when the result was saved
  // 3 or more hotels: one block with the verdict of every pair, the double web and the listings of all hotels together
  let allH = '';
  if (R.hs.length > 2 && OPT.only == null) {
    const seen = new Set(), bySite = {}, dws = new Map();
    RW.forEach((row, n) => { const d = row.data || {}, pp = R.pairs[n] || R.pairs[0];
      (d.listings || []).forEach(l => { if (!l.url || seen.has(l.url)) return; seen.add(l.url); (bySite[l.site] = bySite[l.site] || []).push({ ...l, both: `hotels ${pp.i + 1} and ${pp.j + 1}` }); });
      (d.doubleWebAll || (d.doubleWeb ? [d.doubleWeb] : [])).filter(x => x && x.count >= 2).forEach(x => { const k = x.site + '|' + (x.listings || []).map(l => l.url).sort().join(' '); if (!dws.has(k)) dws.set(k, x); }); });
    const dwSites = new Set([...dws.values()].map(x => x.site)), sn = x => dwSites.has(x) ? `<span class="dwred">${esc(x)}</span>` : esc(x);
    const verd = RW.map((row, n) => { const p = R.pairs[n] || R.pairs[0], v = mmLean(row, R, p).v, vc = v === 'Different' ? 'v-diff' : 'v-same';
      return `<span class="mmpv">${p.i + 1} vs ${p.j + 1}: <span class="verd ${vc}">${esc(v)}</span></span>`; }).join(' ');
    const dwH = dws.size ? [...dws.values()].map(x => `<div class="pline dwtop"><b>Double web on ${sn(x.site)}: ${x.count} listings</b> <span class="mis">(${esc(x.kind || '')})</span><br>${(x.listings || []).map(l => `${lk(l.url, `${l.name || x.site}${l.id ? ' (' + l.id + ')' : ''}`)} <span class="sub">${esc(l.address || '')}</span>`).join('<br>')}</div>`).join('')
      : '<div class="pline dwtop"><b>Double web:</b> <span class="okm">none</span> (no site has 2 separate listings of these hotels)</div>';
    const rowsH = ['Booking.com', 'Expedia', 'Hotels.com'].map(st => { const ls = bySite[st] || [];
      return `<tr><th>${sn(st)}</th><td>${ls.length ? ls.map(l => `${lk(l.url, `${l.name || st}${l.id ? ' (' + l.id + ')' : ''}`)} <span class="sub">${esc(l.address || '')}${l.forMaster ? ' · ' + (/^both$/i.test(l.forMaster) ? l.both : who(l.forMaster)) : ''}</span>`).join('<br>') : '<span class="sub">not found</span>'}</td></tr>`; }).join('');
    allH = `<div class="pcard audpair mmall"><div class="ptitle"><b>All ${R.hs.length} hotels together</b> ${verd}</div>${dwH}<table class="kp"><tbody><tr><th colspan="2" class="lfh">Listings found</th></tr>${rowsH}</tbody></table></div>`;
  }
  if (R.hs.length > 2 && OPT.only == null) allH = mmOverallHtml(R, RW.map((row, n) => { const L = mmLean(row, R, R.pairs[n] || R.pairs[0]); return { verdict: L.v, confidence: L.conf || (row.data || {}).confidence, why: (row.data || {}).reasonShort || '' }; })) + allH;
  return `<div class="audcard">${head} <span class="sub">${OPT.saved ? esc(OPT.sub || '') : '· finished in ' + took}</span></div>` + allH + RW.map((row, n) => {
    if (OPT.only != null && n !== OPT.only) return '';
    const d = row.data || {}, p = R.pairs[n] || R.pairs[0], LN = mmLean(row, R, p), v = LN.v, vc = v === 'Different' ? 'v-diff' : 'v-same';
    const dw = d.doubleWeb, L3 = d.listings || [], bySite = {}, conf = LN.conf; L3.forEach(l => (bySite[l.site] = bySite[l.site] || []).push(l));
    const dwAll = (d.doubleWebAll || (dw ? [dw] : [])).filter(x => x && x.count >= 2), dwSet = new Set(dwAll.map(x => x.site)), sn = x => dwSet.has(x) ? `<span class="dwred">${esc(x)}</span>` : esc(x);   // a site with a double listing is shown in red everywhere
    const sites = ['Booking.com', 'Expedia', 'Hotels.com'].map(s => { const ls = bySite[s] || [], ss = (d.siteStatus || {})[s] || (ls.length ? 'found' : 'not found');
      return `<tr><th>${sn(s)}</th><td>${ls.length ? ls.map(l => `${lk(l.url, `${l.name || s}${l.id ? ' (' + l.id + ')' : ''}`)} <span class="sub">${esc(l.address || '')}${l.forMaster ? ' · ' + who(l.forMaster) : ''}${l.addressElsewhere ? ` · address seen on ${esc(l.addressElsewhere.site)}: ${esc(l.addressElsewhere.address)}` : ''}</span>`).join('<br>') : `<span class="sub">${esc(ss)}</span>`}</td></tr>`; }).join('');
    const akaU = new Set(mmAkaOf(d).map(x => x.url)), extra = (d.links || []).filter(x => !akaU.has(x.url));
    const pl = OPT.saved ? [] : [p.i, p.j].flatMap(k => cmpLinksOf(k).map(l => ({ ...l, k }))), found = new Set(L3.map(l => l.url));
    const pasted = pl.length ? `<div class="pline"><b>Your pasted links</b> <span class="sub">(checked with the audit's property-page check; not used for the verdict)</span><br>${pl.map(l => `${p.i === l.k ? p.i + 1 : p.j + 1}: ${lk(l.url, l.id ? `${l.site} ${l.id}` : l.site || cmpHost(l.url))} ${l.id ? '<span class="okm">property page</span>' : `<span class="sub">not a ${esc(l.site || 'booking-site')} property page</span>`}${found.has(l.url) ? ' <span class="sub">· also found by the audit</span>' : ''}`).join('<br>')}</div>` : '';
    const fb = cmpFbOf('match', f => f.pair_key === cmpPKey(R.hs[p.i], R.hs[p.j])), fbN = cmpFbOf('aka', f => [p.i, p.j].some(k => f.hotel_key === cmpHKey(R.hs[k]))).length + cmpFbOf('website', f => [p.i, p.j].some(k => f.hotel_key === cmpHKey(R.hs[k]))).length + fb.length;
    const layer = fbN ? `<div class="pline fblayer"><b>Saved Compare corrections</b> <span class="sub">(your layer on top - the audit result above is unchanged)</span>: ${fb.length ? `match: <b>${esc(CMP_VLBL[fb[0].data.verdict] || fb[0].data.verdict)}</b> by ${esc(fb[0].created_by || '')}; ` : ''}${fbN} correction${fbN === 1 ? '' : 's'} - see "Saved corrections" below</div>` : '';
    return `<div class="pcard audpair"><div class="ptitle">${R.pairs.length > 1 ? `${p.i + 1} vs ${p.j + 1} · ` : ''}<span class="verd ${vc}">${esc(v)}</span><span class="conf conf-${String(conf).toLowerCase()}">Confidence: ${esc(conf)}</span> <span class="sub">${esc(d.scenario || '')}</span> ${OPT.noFix ? '' : `<button type="button" class="sm ghost" data-cmpfix="${p.i}-${p.j}" data-mmpair="${R.pairs.indexOf(p)}">✎ Correction</button>`} <button type="button" class="sm ghost" data-audcp="${esc(`${v} (${conf}) - ${d.reasonShort || ''}${LN.manual ? '. Manual check recommended: ' + LN.manual : ''}`)}">Copy reason</button></div>
      ${dw && dw.count >= 2 ? `<div class="pline dwtop"><b>Double web on ${sn(dw.site)}: ${dw.count} listings</b> <span class="mis">(${esc(dw.kind)})</span>${dwAll.length > 1 ? ` <span class="sub">· also on ${dwAll.slice(1).map(x => `<b>${sn(x.site)}</b> (${x.count} listings, ${esc(x.kind)})`).join(', ')}</span>` : ''}<br>${(dw.listings || []).map(l => `${lk(l.url, `${l.name || dw.site}${l.id ? ' (' + l.id + ')' : ''}`)} <span class="sub">${esc(l.address || '')}</span>`).join('<br>')}</div>` : `<div class="pline dwtop"><b>Double web:</b> <span class="okm">none</span> <span class="sub">(no site has 2 separate listings of these hotels)</span></div>`}
      ${mmStateHtml(R, p)}<div class="why">${esc(d.reasonShort || '')}</div>
      ${d.note ? `<div class="amber">${esc(d.note)}</div>` : ''}
      <table class="kp"><tbody><tr><th colspan="2" class="lfh">Listings found</th></tr>${sites}</tbody></table>
      ${mmAkaHtml(R, p, d)}
      ${extra.length ? `<div class="pline"><b>Proof links:</b> <button type="button" class="link mmfl" data-fold="proof" data-what=""></button><div data-foldbox="proof">${extra.map(x => `${lk(x.url, x.site || cmpHost(x.url))} <span class="sub">${esc(x.whatItShows || '')}</span>`).join('<br>')}</div></div>` : ''}
      ${(d.photos || []).length ? `<div class="pline"><b>Photos:</b> ${(d.photos || []).map((x, k) => lk(x.url, `photo ${k + 1} (${who(x.forMaster)})`)).join(' ')}</div>` : ''}
      ${pasted}${layer}
      <details class="audmore"><summary>Show details</summary>
        ${d.reasonDetail ? `<div class="pline">${esc(d.reasonDetail)}</div>` : ''}
        ${d.suggestion && d.suggestion.decision ? `<div class="pline"><b>Suggestion:</b> ${esc(L(d.suggestion.decision))} - ${esc(d.suggestion.why || '')}</div>` : ''}
        ${d.addressCheck && (d.addressCheck.why || d.addressCheck.nearby) ? `<div class="pline"><b>Address check:</b> ${esc(d.addressCheck.why || '')} <span class="sub">${esc(d.addressCheck.nearby || '')}</span></div>` : ''}
        ${(d.similar || []).length ? `<div class="pline"><b>Similar to past correction:</b> ${(d.similar || []).slice(0, 2).map(s => `${esc(L(s.correctedVerdict))} - ${esc(s.reason || '')}`).join('<br>')}</div>` : ''}
        ${(d.searches || []).length ? `<div class="pline"><b>Searches run (${d.searches.length}):</b><br>${d.searches.map(q => esc(q)).join('<br>')}</div>` : ''}</details>
      ${R.hs[p.i] && R.hs[p.j] && mmSees() ? mmFieldHtml(R.hs[p.i], R.hs[p.j]) : ''}${OPT.noAi ? '' : mmAiHtml([R.hs[p.i], R.hs[p.j]], v, conf)}${mmManualHtml(LN)}</div>`;
  }).join('') + '</div>';   // closes the audcard
}
function cmpAudText() {   // for "Copy result"
  const R = CMP.res; if (!R || !CMP_AUD.rows.length) return '';
  return CMP_AUD.rows.map((row, n) => { const d = row.data || {}, p = R.pairs[n] || R.pairs[0], dw = d.doubleWeb;
    const LN = mmLean(row, R, p), akaU = new Set(mmAkaOf(d).map(x => x.url)), bySite = s => (d.listings || []).filter(l => l.site === s);
    return `Audit result${R.pairs.length > 1 ? ` ${p.i + 1} vs ${p.j + 1}` : ''}: ${LN.v} (${LN.conf}) - ${d.reasonShort || ''}` + (dw && dw.count >= 2 ? `\nDouble web on ${dw.site}: ${dw.count} listings (${dw.kind})` + ((d.doubleWebAll || []).length > 1 ? `; also on ${(d.doubleWebAll || []).slice(1).map(x => `${x.site} (${x.count} listings, ${x.kind})`).join(', ')}` : '') + (dw.listings || []).map(l => `\n  ${l.url}`).join('') : '\nDouble web: none')
      + MM_SITES3.map(s => `\n${s}: ${bySite(s).length ? bySite(s).map(l => `${l.name || s}${l.id ? ' (' + l.id + ')' : ''} ${l.url}`).join(' ; ') : ((d.siteStatus || {})[s] || 'not found')}`).join('')
      + '\n' + mmAkaText(R, p, d) + (d.links || []).filter(l => !akaU.has(l.url)).map(l => `\nProof (${l.site || cmpHost(l.url)}): ${l.url}`).join('')
      + (LN.manual ? `\nManual check recommended: ${LN.manual}` : ''); }).join('\n\n') + '\n\n';
}
// ---------- map tab ----------
let cmpLmap = null;
async function cmpMap() {
  const R = CMP.res, W = CMP.web; if (!R) return;
  const pts = R.hs.map((h, i) => W && W[i] && W[i].loc ? { i, ...W[i].loc } : null);
  const lines = [];
  R.hs.forEach((h, i) => { const x = pts[i]; lines.push(`<div><b>${i + 1}. ${esc(h.HotelName)}</b>: ${x ? (x.level === 'city' ? 'approximate (city level)' : x.level === 'hotel' ? 'hotel found on OpenStreetMap' : x.level === 'given' ? 'coordinates from the pasted row' : 'located from the address') : !W ? 'not located yet' : W[i].state === 'done' ? 'Location not found' : W[i].state === 'checking' || W[i].state === 'waiting' ? 'locating…' : 'not located (web check stopped)'}</div>`); });
  R.pairs.forEach(p => { const a = pts[p.i], b = pts[p.j]; if (a && b) { const d = cmpDist(a, b), city = a.level === 'city' || b.level === 'city'; lines.push(`<div>${p.i + 1} → ${p.j + 1}: <b>${cmpKm(d)}</b> ${cmpDir(a, b)}${city ? ' <span class="sub">(approximate)</span>' : d < 200 ? ' <span class="okm">very close</span>' : d > 1000 ? ' <span class="mis">far apart</span>' : ''}</div>`); } });
  $('cmpmapinfo').innerHTML = lines.join('');
  const have = pts.filter(Boolean);
  if (!have.length) { if (cmpLmap) { cmpLmap.remove(); cmpLmap = null; } $('cmpmap').innerHTML = `<div class="empty" style="padding:30px;text-align:center">${W ? (CMP.running ? 'Locating the hotels…' : 'Location not found for any hotel') : 'Locating the hotels…'}</div>`; return; }
  try { await loadLeaflet(); } catch (e) { $('cmpmap').innerHTML = '<div class="empty">The map could not be loaded.</div>'; return; }
  const LF = window.L;
  if (cmpLmap) { cmpLmap.remove(); cmpLmap = null; }
  $('cmpmap').innerHTML = '';
  cmpLmap = LF.map('cmpmap'); LF.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(cmpLmap);
  have.forEach(x => LF.marker([x.lat, x.lon]).addTo(cmpLmap).bindTooltip(`${x.i + 1}: ${R.hs[x.i].HotelName}${x.level === 'city' ? ' (approximate, city level)' : ''}`, { permanent: true }));
  R.pairs.forEach(p => { const a = pts[p.i], b = pts[p.j]; if (a && b) LF.polyline([[a.lat, a.lon], [b.lat, b.lon]], { color: getComputedStyle(document.documentElement).getPropertyValue('--info-solid').trim(), weight: 2, dashArray: a.level === 'city' || b.level === 'city' ? '6 6' : null }).addTo(cmpLmap).bindTooltip(cmpKm(cmpDist(a, b))); });
  if (have.length === 1) cmpLmap.setView([have[0].lat, have[0].lon], have[0].level === 'city' ? 11 : 16);
  else cmpLmap.fitBounds(have.map(x => [x.lat, x.lon]), { padding: [40, 40], maxZoom: 17 });
}
function cmpText() {
  const R = CMP.res, hs = (R && R.hs) || (CMP_AUD.R && CMP_AUD.R.hs) || [], F = MM.free;
  const fast = F && F.state === 'done' && (F.rows || []).length && !(CMP_AUD.st && CMP_AUD.st.status === 'done')
    ? F.rows.map((x, n) => { const p = (R && R.pairs[n]) || { i: 0, j: 1 }; return x ? `${F.reason === 'fast' ? 'Fast check' : 'Free check'}${hs.length > 2 ? ` ${p.i + 1} vs ${p.j + 1}` : ''}: ${x.verdict} (${x.confidence}) - ${x.why}` + (R ? '\n' + mmSitesText(R, p, null) : '') : ''; }).filter(Boolean).join('\n') + '\n\n' : '';
  return mmIdsText(hs) + fast + cmpAudText() + cmpText0();
}
function cmpText0() {
  const R = CMP.res; if (!R) return '';
  const W = CMP.web, out = [`MapMate quick look - ${fmtDT(R.at)} IST - ${R.mode === 'rej' ? 'Rejected and Add New' : 'Duplicate and Mapping'} rules`];
  R.hs.forEach((h, i) => out.push(`${i + 1}. ${[h.HotelName, h.Line1, h.CityName, h.StateName, h.ZipCode, h.CountryName].filter(Boolean).join(', ')}`));
  R.pairs.forEach(p => { const F = cmpVerdict(p, R); out.push(`${p.i + 1} vs ${p.j + 1}: ${CMP_V[F.v][0]}${F.conf ? ` (confidence ${F.conf})` : ''} - ${F.why} [${F.src}]`); });
  if (W) W.forEach((w, i) => out.push(`Web ${i + 1}: ${w.found ? [w.name, w.url, w.aka.length ? 'also known as: ' + w.aka.slice(0, 5).map(a => `${a.name} (${a.src})`).join(', ') : ''].filter(Boolean).join(' - ') : 'not found on the web'}`));
  return out.join('\n');
}
// ---------- Correction: review, confirm, save as feedback; view / edit / undo ----------
async function cmpLoadFb() { try { CMP.fb = await mmLoadFb(); } catch (e) { CMP.fb = CMP.fb || []; } }
const cmpWho = () => ME ? (ME.name || ME.email) : myName();
const CMP_VLBL = { same: 'Same', diff: 'Different', manual: 'Different' };
function cmpFbText(f) {
  const d = f.data || {};
  if (f.kind === 'match') return `${esc((d.names || []).join(' vs '))}: <b>${CMP_VLBL[d.verdict] || d.verdict}</b>${d.reason ? ' - ' + esc(d.reason) : ''}${(d.links || []).length ? ' ' + d.links.map(l => lk(l.url, l.site || cmpHost(l.url))).join(' ') : ''}`;
  if (f.kind === 'number') return `${esc(d.hotel || '')}: "<b>${esc(d.number)}</b>" in "${esc(d.line1 || '')}" is ${d.type === 'building' ? 'the <b>building / house number</b>' : 'a <b>street number</b> (part of the street name)'}`;
  if (f.kind === 'aka') return `${esc(d.hotel || '')}: ${d.action === 'add' ? 'also known as' : '<b>not</b> another name:'} "<b>${esc(d.name)}</b>"${d.proof ? ` ${lk(d.proof, 'proof')}` : ''}`;
  if (f.kind === 'website') return `${esc(d.hotel || '')}: ${d.action === 'add' ? 'website' : '<b>not</b> its website:'} ${lk(d.url, cmpHost(cmpUrl(d.url)) || d.url)}`;
  return '';
}
const cmpFbPlain = f => cmpFbText(f).replace(/<[^>]+>/g, '');
async function cmpAfterFb(msg) {
  await cmpLoadFb(); CMP.fbOpen = true; CMP.fbNewAt = Date.now();
  const R = CMP.res;
  if (R) { R.pairs = cmpBuildPairs(R.hs, R.mode); cmpEvalWeb(); CMP.reasonEdited = false; cmpPaint(); }
  if (msg) toast(msg);
  const fbBox = $('cmpfb'); if (fbBox) fbBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function cmpCorrect(p, draft) {
  const R = CMP.res, hs = [R.hs[p.i], R.hs[p.j]], ids = [p.i, p.j], X = [p.A, p.B];
  draft = draft || { verdict: '', reason: '', nums: {}, akaRm: {}, akaAdd: ['', ''], akaProof: ['', ''], webRm: {}, webAdd: ['', ''] };
  const F = cmpVerdict(p, R);
  const numsOf = k => { const x = X[k]; return [...new Set([...(x.num ? [x.num] : []), ...x.streetNums])].map(n => ({ n, type: n === x.num ? 'building' : 'street' })); };
  const sec = (k) => { const h = hs[k], E = cmpEff(ids[k]), nums = numsOf(k);
    return `<fieldset class="fixset"><legend>${ids[k] + 1}. ${esc(h.HotelName)}</legend>
      <div class="fixh">Address numbers <span class="sub">${esc(h.Line1 || 'no street given')}</span></div>
      ${nums.length ? nums.map(({ n, type }) => { const v = draft.nums[k + ':' + n] || type; return `<label class="fixrow">"<b>${esc(n)}</b>" is <select data-fxn="${k}:${esc(n)}"><option value="building" ${v === 'building' ? 'selected' : ''}>the building / house number</option><option value="street" ${v === 'street' ? 'selected' : ''}>a street number (part of the street name)</option></select>${v !== type ? ' <span class="src src-c">changed</span>' : ''}</label>`; }).join('') : '<div class="sub">No numbers in this address.</div>'}
      <div class="fixh">Other names (also known as)</div>
      ${E.aka.length ? E.aka.map(a => `<label class="fixrow"><input type="checkbox" data-fxa="${k}" value="${esc(a.name)}" ${draft.akaRm[k + ':' + a.name] ? 'checked' : ''}> "${esc(a.name)}" <span class="sub">(${esc(a.src)})</span> is wrong - remove</label>`).join('') : '<div class="sub">None found.</div>'}
      <label class="fixrow">Add another name <input type="text" data-fxaa="${k}" value="${esc(draft.akaAdd[k])}" placeholder="e.g. the old name"> <input type="text" inputmode="url" data-fxap="${k}" value="${esc(draft.akaProof[k])}" placeholder="Proof link (optional)"></label>
      <div class="fixh">Websites</div>
      ${E.webs.length ? E.webs.map(y => `<label class="fixrow"><input type="checkbox" data-fxw="${k}" value="${esc(y.host)}" data-url="${esc(y.url)}" ${draft.webRm[k + ':' + y.host] ? 'checked' : ''}> ${esc(y.host)} <span class="sub">(${esc(y.src)})</span> is not this hotel's website - remove</label>`).join('') : '<div class="sub">No verified website.</div>'}
      <label class="fixrow">Add website <input type="text" inputmode="url" data-fxwa="${k}" value="${esc(draft.webAdd[k])}" placeholder="https://…"></label></fieldset>`; };
  const ed = await modal({ title: `Correction: ${hs[0].HotelName} vs ${hs[1].HotelName}`, body: `<div class="fixform">
      <div class="fixh">Match <span class="sub">(now: ${esc(CMP_V[F.v][0])}${F.conf ? ', ' + F.conf : ''})</span></div>
      <label class="fixrow"><input type="radio" name="fxv" value="" ${!draft.verdict ? 'checked' : ''}> No change</label>
      <label class="fixrow"><input type="radio" name="fxv" value="same" ${draft.verdict === 'same' ? 'checked' : ''}> Same hotel</label>
      <label class="fixrow"><input type="radio" name="fxv" value="diff" ${draft.verdict === 'diff' ? 'checked' : ''}> Different hotels</label>
      <label class="fixrow">Reason <input type="text" id="fxr" value="${esc(draft.reason)}" placeholder="Why (short)"></label>
      <div class="fixcols">${sec(0)}${sec(1)}</div>
      <div class="sub">Saved corrections are used by Compare hotels only (never by the audit), and you can edit or undo them later.</div><div class="msg bad merr"></div></div>`,
    buttons: [{ label: 'Cancel', cls: 'ghost', value: null }, { label: 'Review', value: m => {
      const d = { verdict: m.querySelector('input[name=fxv]:checked').value, reason: m.querySelector('#fxr').value.trim(), nums: {}, akaRm: {}, akaAdd: [0, 1].map(k => m.querySelector(`[data-fxaa="${k}"]`).value.trim()), akaProof: [0, 1].map(k => m.querySelector(`[data-fxap="${k}"]`).value.trim()), webRm: {}, webAdd: [0, 1].map(k => m.querySelector(`[data-fxwa="${k}"]`).value.trim()) };
      m.querySelectorAll('[data-fxn]').forEach(x => d.nums[x.dataset.fxn] = x.value);
      m.querySelectorAll('[data-fxa]:checked').forEach(x => d.akaRm[x.dataset.fxa + ':' + x.value] = true);
      m.querySelectorAll('[data-fxw]:checked').forEach(x => d.webRm[x.dataset.fxw + ':' + x.value] = x.dataset.url);
      return d; },
      validate: m => { for (const k of [0, 1]) { const w = m.querySelector(`[data-fxwa="${k}"]`).value.trim(), pr = m.querySelector(`[data-fxap="${k}"]`).value.trim(); if (w && !cmpUrl(w)) return `Hotel ${ids[k] + 1}: the website is not a valid link.`; if (pr && !cmpUrl(pr)) return `Hotel ${ids[k] + 1}: the proof link is not a valid link.`; } return ''; } }],
    onOpen: m => m.querySelectorAll('[data-fxn]').forEach(x => x.onchange = () => {}) });
  if (!ed) return;
  const who = cmpWho(), email = ME ? ME.email : null, rows = [];
  if (ed.verdict) rows.push({ kind: 'match', pair_key: cmpPKey(hs[0], hs[1]), data: { verdict: ed.verdict, reason: ed.reason, names: hs.map(h => h.HotelName), cities: hs.map(h => h.CityName || '') } });
  [0, 1].forEach(k => { const h = hs[k], hk = cmpHKey(h);
    numsOf(k).forEach(({ n, type }) => { const v = ed.nums[k + ':' + n]; if (v && v !== type) rows.push({ kind: 'number', hotel_key: hk, data: { hotel: h.HotelName, line1: h.Line1 || '', number: n, type: v } }); });
    Object.keys(ed.akaRm).filter(x => x.startsWith(k + ':')).forEach(x => rows.push({ kind: 'aka', hotel_key: hk, data: { hotel: h.HotelName, name: x.slice(2), action: 'remove' } }));
    if (ed.akaAdd[k]) rows.push({ kind: 'aka', hotel_key: hk, data: { hotel: h.HotelName, name: ed.akaAdd[k], proof: cmpUrl(ed.akaProof[k]) || null, action: 'add' } });
    Object.entries(ed.webRm).filter(([x]) => x.startsWith(k + ':')).forEach(([x, u]) => rows.push({ kind: 'website', hotel_key: hk, data: { hotel: h.HotelName, url: u, action: 'remove' } }));
    if (ed.webAdd[k]) rows.push({ kind: 'website', hotel_key: hk, data: { hotel: h.HotelName, url: cmpUrl(ed.webAdd[k]), action: 'add' } }); });
  if (!rows.length) { toast('Nothing was changed.'); return; }
  const ok = await confirmBox('Review your corrections', `<div>These ${rows.length} correction${rows.length > 1 ? 's' : ''} will be saved as feedback for Compare hotels:</div><ul class="fixlist">${rows.map(r => `<li>${cmpFbText(r)}</li>`).join('')}</ul><div class="sub">You can edit or undo them later under "Saved corrections".</div>`, 'Confirm and save', 'Back');
  if (!ok) return cmpCorrect(p, ed);
  alert('Use the ✎ Correction button on the result.'); return;
  await cmpAfterFb(`${rows.length} correction${rows.length > 1 ? 's' : ''} saved.`);
}
async function cmpFbEdit(f) {
  const d = f.data || {};
  const body = f.kind === 'match' ? `<label class="fixrow"><input type="radio" name="fev" value="same" ${d.verdict === 'same' ? 'checked' : ''}> Same</label><label class="fixrow"><input type="radio" name="fev" value="diff" ${d.verdict === 'diff' ? 'checked' : ''}> Different</label><label class="fixrow">Reason <input type="text" id="fer" value="${esc(d.reason || '')}"></label>`
    : f.kind === 'number' ? `<div>"${esc(d.number)}" in "${esc(d.line1)}" is</div><label class="fixrow"><select id="fet"><option value="building" ${d.type === 'building' ? 'selected' : ''}>the building / house number</option><option value="street" ${d.type === 'street' ? 'selected' : ''}>a street number (part of the street name)</option></select></label>`
    : f.kind === 'aka' ? `<label class="fixrow">Name <input type="text" id="fen" value="${esc(d.name)}"></label>${d.action === 'add' ? `<label class="fixrow">Proof link <input type="text" inputmode="url" id="fep" value="${esc(d.proof || '')}"></label>` : ''}`
    : `<label class="fixrow">Website <input type="text" inputmode="url" id="feu" value="${esc(d.url)}"></label>`;
  const nd = await modal({ title: 'Edit correction', body: `<div class="fixform"><div class="sub">${esc(d.hotel || (d.names || []).join(' vs '))}</div>${body}<div class="msg bad merr"></div></div>`,
    buttons: [{ label: 'Cancel', cls: 'ghost', value: null }, { label: 'Review', value: m => f.kind === 'match' ? { ...d, verdict: m.querySelector('input[name=fev]:checked').value, reason: m.querySelector('#fer').value.trim() } : f.kind === 'number' ? { ...d, type: m.querySelector('#fet').value } : f.kind === 'aka' ? { ...d, name: m.querySelector('#fen').value.trim(), ...(m.querySelector('#fep') ? { proof: cmpUrl(m.querySelector('#fep').value) || null } : {}) } : { ...d, url: cmpUrl(m.querySelector('#feu').value) },
      validate: m => f.kind === 'match' && !m.querySelector('#fer').value.trim() ? 'Please write the reason.' : f.kind === 'website' && !cmpUrl(m.querySelector('#feu').value) ? 'Not a valid link.' : f.kind === 'aka' && !m.querySelector('#fen').value.trim() ? 'Enter a name.' : '' }] });
  if (!nd) return;
  if (!await confirmBox('Review the change', `<div>Before: ${cmpFbText(f)}</div><div style="margin-top:6px">After: ${cmpFbText({ ...f, data: nd })}</div>`, 'Confirm and save', 'Cancel')) return;
  try { await rpc('mapmate_correction_edit', { p_id: f.id, p_verdict: MM_V2DB[nd.verdict], p_reason: nd.reason || '', p_links: d.links || [] }); } catch (e) { alert('Could not save: ' + e.message); return; }
  await cmpAfterFb('Correction updated.');
}
async function cmpFbUndo(f) {
  if (!await confirmBox('Undo this correction?', `<div>${cmpFbText(f)}</div><div class="sub" style="margin-top:6px">It will no longer be used. It stays in the history (marked as undone).</div>`, 'Undo', 'Cancel')) return;
  try { await rpc('mapmate_correction_undo', { p_id: f.id }); } catch (e) { alert('Could not undo: ' + e.message); return; }
  await cmpAfterFb('Correction undone.');
}
function cmpPaintFb() {
  const box = $('cmpfb'), R = CMP.res; if (!box || !R) return;
  const keys = new Set(R.hs.map(cmpHKey)), pk = new Set(R.pairs.map(p => cmpPKey(R.hs[p.i], R.hs[p.j])));
  const mine = (CMP.fb || []).filter(f => keys.has(f.hotel_key) || pk.has(f.pair_key)), all = CMP.fb || [], list = CMP.fbAll ? all.slice(0, 200) : mine;
  const fresh = f => CMP.fbNewAt && Date.now() - CMP.fbNewAt < 120000 && Date.now() - new Date(f.edited_at || f.created_at) < 180000;
  box.innerHTML = `<details class="fbsec" id="cmpfbd"${CMP.fbOpen !== false ? ' open' : ''}><summary><b>Saved corrections</b> <span class="sub">(${mine.length} for these hotels · ${all.length} in total)</span></summary>
    <div class="sub">Your team's corrections for these hotels. They count toward trusted results and are never used by the audit itself.</div>
    ${list.length ? `<ul class="fblist">${list.map(f => `<li${fresh(f) ? ' class="fbnew"' : ''}>${fresh(f) ? '<span class="newtag">New</span> ' : ''}<span class="src src-c">${esc(f.kind === 'match' ? 'Match' : f.kind === 'number' ? 'Address number' : f.kind === 'aka' ? 'Other name' : 'Website')}</span> ${cmpFbText(f)} <span class="sub">· ${esc(prettyWho(f.edited_by || f.created_by))} ${fmtDT(f.edited_at || f.created_at)}${f.edited_at ? ' (edited)' : ''}</span> ${mmCanEdit(f) ? `<button type="button" class="sm ghost" data-fbe="${f.id}">Edit</button><button type="button" class="sm ghost" data-fbu="${f.id}">Undo</button>` : ''}</li>`).join('')}</ul>` : `<div class="sub" style="margin:6px 0">No saved corrections ${CMP.fbAll ? '' : 'for these hotels'} yet.</div>`}
    ${all.length > mine.length || CMP.fbAll ? `<button type="button" class="link" id="cmpfball">${CMP.fbAll ? 'Show only these hotels' : `Show all saved corrections (${all.length})`}</button>` : ''}</details>`;
  const fd = $('cmpfbd'); if (fd) fd.ontoggle = () => { CMP.fbOpen = fd.open; };
  box.querySelectorAll('[data-fbe]').forEach(b => b.onclick = () => cmpFbEdit(all.find(f => f.id === b.dataset.fbe)));
  box.querySelectorAll('[data-fbu]').forEach(b => b.onclick = () => cmpFbUndo(all.find(f => f.id === b.dataset.fbu)));
  const t = $('cmpfball'); if (t) t.onclick = () => { CMP.fbAll = !CMP.fbAll; cmpPaintFb(); };
}
$('cmpadd').onclick = () => { if (CMP.hotels.length < MM.maxHotels()) { CMP.hotels.push(cmpNew()); cmpPaintInputs(); const x = document.querySelector(`[data-cmpi="${CMP.hotels.length - 1}"]`); if (x) x.focus(); } };
$('cmpgo').onclick = () => mmGoFull();
$('cmpweb').onclick = () => CMP.res ? cmpWeb() : cmpRun();
$('cmpstop').onclick = () => { CMP.stop = true; if (CMP.ctl) CMP.ctl.abort(); };
$('cmpcopy').onclick = async () => { try { await navigator.clipboard.writeText(cmpText()); toast('Result copied.'); } catch (e) { prompt('Copy the result:', cmpText()); } };
$('cmpclear').onclick = async () => {
  const typed = PASTE.on ? (PASTE.rows.length || ($('mmptext') || {}).value) : CMP.hotels.some(h => h.t.trim() || Object.values(h.links || {}).some(Boolean));
  const many = PASTE.on ? PASTE.rows.length > 2 : CMP.hotels.filter(h => h.t.trim()).length > 2;
  if (many && !await confirmBox('Clear this page?', `This empties the ${PASTE.on ? 'pasted rows and their preview' : 'hotel rows and pasted links'} and the result. Your History is not touched.`, 'Clear', 'Cancel')) return;
  CMP_AUD.gen++; cmpAudStop(); if (CMP.running) { CMP.stop = true; if (CMP.ctl) CMP.ctl.abort(); }
  Object.assign(CMP_AUD, { job: null, rows: [], st: null, err: '', R: null });
  MM.cur = null; MM.reuse = null; MM.free = null; MM.prev = null; MM.hidden = null; MM.states = {}; MM.alias = {};
  CMP.qlOpen = false; CMP.hotels = [cmpNew(), cmpNew()]; CMP.res = null; CMP.web = null; CMP.lopen = {}; CMP.tab = 'result';
  if (PASTE.on) { PASTE.text = ''; PASTE.rows = []; PASTE.how = ''; const t = $('mmptext'); if (t) t.value = ''; mmPastePaint(); mmPasteSync(); }
  $('modalRoot').innerHTML = '';   // a pasted AI answer box that is still open
  $('cmpout').innerHTML = ''; $('cmpmapw').classList.add('hidden'); $('cmptabs').classList.add('hidden'); $('cmpcopy').disabled = true;
  cmpPaintInputs(); cmpPaint(); mmRunEnd(true); if (typed) toast('Cleared');
};
document.querySelectorAll('[data-cmptab]').forEach(b => b.onclick = () => { CMP.tab = b.dataset.cmptab; cmpPaint(); });

$('cmpmany').onclick = async () => {
  const max = MM.maxHotels();
  const v = await modal({ title: `Add up to ${max} hotels at once`, body: `<div class="sub">One hotel per line: name, address, city / state, country, postal code, in any order. A row copied from Excel works too. Empty lines are skipped.</div>
    <textarea id="mmmanyt" rows="11" style="width:100%;margin-top:8px" placeholder="Hotel Sai Palace, MG Road 12, Pune, Maharashtra 411001, India&#10;Sai Palace Hotel, M.G. Rd 12, Pune, India"></textarea><div class="msg bad merr"></div>`,
    buttons: [{ label: 'Cancel', cls: 'ghost', value: null }, { label: 'Add these hotels', value: m => m.querySelector('#mmmanyt').value, validate: m => m.querySelector('#mmmanyt').value.split('\n').some(l => l.trim()) ? '' : 'Paste at least one hotel.' }] });
  if (!v) return;
  const lines = v.split('\n').map(l => l.replace(/\s+$/, '')).filter(l => l.trim());
  if (PASTE.on) mmInputTab(false);
  const keep = CMP.hotels.filter(h => h.t.trim() || Object.values(h.links || {}).some(Boolean));
  const room = max - keep.length, add = lines.slice(0, Math.max(0, room));
  CMP.hotels = keep.concat(add.map(t => ({ ...cmpNew(), t }))); while (CMP.hotels.length < 2) CMP.hotels.push(cmpNew());
  CMP.lopen = {}; cmpPaintInputs();
  const left = lines.length - add.length;
  if (left > 0) await modal({ title: `Only ${add.length} of ${lines.length} hotels were added`, body: `<div>A Compare takes up to ${max} hotels${keep.length ? ` and ${keep.length} ${keep.length === 1 ? 'row was' : 'rows were'} already filled` : ''}. These ${left} lines were <b>not</b> added; copy them for your next Compare:</div><textarea readonly rows="${Math.min(10, left + 1)}" style="width:100%;margin-top:8px">${esc(lines.slice(add.length).join('\n'))}</textarea>`, buttons: [{ label: 'OK', value: true }] });
  else toast(`Added ${add.length} hotel${add.length === 1 ? '' : 's'}`);
};
