// ---------- field-by-field check: name, full address, country, country code (ISO + phone) ----------
// Phone country codes by ISO 3166 code (ITU E.164). Shared codes (+1, +7, +44, +61...) are fine: a different code always means a different country.
const MM_DIAL = Object.fromEntries('AF93 AL355 DZ213 AS1 AD376 AO244 AI1 AG1 AR54 AM374 AW297 AU61 AT43 AZ994 BS1 BH973 BD880 BB1 BY375 BE32 BZ501 BJ229 BM1 BT975 BO591 BA387 BW267 BR55 VG1 BN673 BG359 BF226 BI257 KH855 CM237 CA1 CV238 KY1 CF236 TD235 CL56 CN86 CO57 KM269 CG242 CD243 CK682 CR506 CI225 HR385 CU53 CW599 CY357 CZ420 DK45 DJ253 DM1 DO1 EC593 EG20 SV503 GQ240 ER291 EE372 SZ268 ET251 FO298 FJ679 FI358 FR33 GF594 PF689 GA241 GM220 GE995 DE49 GH233 GI350 GR30 GL299 GD1 GP590 GU1 GT502 GG44 GN224 GW245 GY592 HT509 HN504 HK852 HU36 IS354 IN91 ID62 IR98 IQ964 IE353 IM44 IL972 IT39 JM1 JP81 JE44 JO962 KZ7 KE254 KI686 XK383 KW965 KG996 LA856 LV371 LB961 LS266 LR231 LY218 LI423 LT370 LU352 MO853 MG261 MW265 MY60 MV960 ML223 MT356 MH692 MQ596 MR222 MU230 YT262 MX52 FM691 MD373 MC377 MN976 ME382 MS1 MA212 MZ258 MM95 NA264 NR674 NP977 NL31 NC687 NZ64 NI505 NE227 NG234 KP850 MK389 MP1 NO47 OM968 PK92 PW680 PS970 PA507 PG675 PY595 PE51 PH63 PL48 PT351 PR1 QA974 RE262 RO40 RU7 RW250 BL590 KN1 LC1 MF590 PM508 VC1 WS685 SM378 ST239 SA966 SN221 RS381 SC248 SL232 SG65 SX1 SK421 SI386 SB677 SO252 ZA27 KR82 SS211 ES34 LK94 SD249 SR597 SE46 CH41 SY963 TW886 TJ992 TZ255 TH66 TL670 TG228 TO676 TT1 TN216 TR90 TM993 TC1 TV688 UG256 UA380 AE971 GB44 US1 UY598 UZ998 VU678 VA39 VE58 VN84 VI1 WF681 YE967 ZM260 ZW263 BQ599 BV47 SJ47 AX358 EH212'.split(' ').map(x => [x.slice(0, 2), x.slice(2)]));
const MM_DIALS = [...new Set(Object.values(MM_DIAL))].sort((a, b) => b.length - a.length);
const MM_ISO = (() => { const m = new Map(); try { const dn = new Intl.DisplayNames(['en'], { type: 'region' }); Object.keys(MM_DIAL).forEach(c => { const n = dn.of(c); if (n && n !== c) m.set(cmpFold(n), c); }); } catch (e) {}
  [['usa', 'US'], ['united states of america', 'US'], ['uk', 'GB'], ['great britain', 'GB'], ['england', 'GB'], ['scotland', 'GB'], ['wales', 'GB'], ['uae', 'AE'], ['russia', 'RU'], ['south korea', 'KR'], ['korea', 'KR'], ['vietnam', 'VN'], ['viet nam', 'VN'], ['czech republic', 'CZ'], ['turkey', 'TR'], ['turkiye', 'TR'], ['ivory coast', 'CI'], ['holland', 'NL'], ['macau', 'MO'], ['hong kong', 'HK'], ['taiwan', 'TW'], ['bolivia', 'BO'], ['iran', 'IR'], ['laos', 'LA'], ['syria', 'SY'], ['tanzania', 'TZ'], ['moldova', 'MD'], ['venezuela', 'VE'], ['swaziland', 'SZ'], ['burma', 'MM'], ['cape verde', 'CV'], ['palestine', 'PS'], ['the netherlands', 'NL'], ['the bahamas', 'BS'], ['the gambia', 'GM']].forEach(([n, c]) => m.set(n, c));
  return m; })();
const mmIso = h => { const c = String(h.CountryCode || '').trim().toUpperCase(); if (/^[A-Z]{2}$/.test(c)) return { iso: c, from: 'code' }; const n = cmpFold(h.CountryName || ''); return n && MM_ISO.get(n) ? { iso: MM_ISO.get(n), from: 'name' } : null; };
const mmIsoOfName = h => { const n = cmpFold(h.CountryName || ''); return n ? MM_ISO.get(n) || null : null; };
const mmPhoneCode = h => { const p = String(h.Phones || h.Phone || '').trim(); const m = p.match(/^\s*(?:\+|00)\s*(\d[\d\s().-]*)/); if (!m) return null; const d = m[1].replace(/\D/g, ''); const c = MM_DIALS.find(x => d.startsWith(x)); return c ? '+' + c : null; };
const mmFold = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const MM_NSTOP = new Set('the hotel hotels inn by and & resort resorts spa suites suite apartments apartment hostel hostal guest house guesthouse b bnb a an de la le el del di da do das dos les at of'.split(' '));
const MM_ABBR = { st: 'saint', ste: 'sainte', mt: 'mount', intl: 'international', int: 'international', ctr: 'centre', center: 'centre', apts: 'apartments', apt: 'apartment', hse: 'house' };
const mmNameToks = s => { const all = mmFold(s).split(/[^a-z0-9]+/).filter(Boolean).map(t => MM_ABBR[t] || t), k = all.filter(t => !MM_NSTOP.has(t)); return k.length ? k : all; };
const mmAddrToks = s => mmFold(s).split(/[^a-z0-9]+/).filter(Boolean).map(t => ({ st: 'street', str: 'street', rd: 'road', ave: 'avenue', av: 'avenue', blvd: 'boulevard', ln: 'lane', dr: 'drive', no: '', nr: '' }[t] ?? t)).filter(Boolean);
function mmFieldCheck(a, b) {
  const S = (status, note) => ({ status, note }), rows = {};
  // name: spelling, brand prefixes, "The", abbreviations
  const na = mmNameToks(a.HotelName || ''), nb = mmNameToks(b.HotelName || '');
  if (!na.length || !nb.length) rows.name = S('Missing', !na.length ? 'hotel 1 has no name' : 'hotel 2 has no name');
  else { const A = new Set(na), B = new Set(nb), common = na.filter(t => B.has(t)), r = common.length / Math.min(A.size, B.size);
    rows.name = r === 1 ? S('Match', A.size === B.size ? 'same name words' : `one name has extra words: ${[...A, ...B].filter(t => !(A.has(t) && B.has(t))).join(', ')}`)
      : r >= 0.5 ? S('Mismatch', `partly the same (${common.join(', ')}); different: ${[...new Set([...na, ...nb])].filter(t => !common.includes(t)).join(', ')}`) : S('Mismatch', 'different names'); }
  // address: street, city, state, postal code (the country has its own row)
  const sa = mmAddrToks([a.Line1, a.Line2].filter(Boolean).join(' ')), sb = mmAddrToks([b.Line1, b.Line2].filter(Boolean).join(' '));
  const hasA = sa.length || a.CityName || a.ZipCode, hasB = sb.length || b.CityName || b.ZipCode, why = [];
  if (!hasA || !hasB) rows.address = S('Missing', !hasA && !hasB ? 'no address on either hotel' : `no address on hotel ${hasA ? 2 : 1}`);
  else {
    let bad = false; const nA = sa.filter(t => /\d/.test(t)), nB = sb.filter(t => /\d/.test(t));
    if (sa.length && sb.length) { const B = new Set(sb), c = sa.filter(t => B.has(t) && !/\d/.test(t)).length, w = Math.min(sa.filter(t => !/\d/.test(t)).length, sb.filter(t => !/\d/.test(t)).length);
      if (w && c / w < 0.5) { bad = true; why.push('different street'); } else why.push('same street');
      if (nA.length && nB.length && !nA.some(x => nB.includes(x))) why.push(`different number (${nA.join('/')} vs ${nB.join('/')})`); }
    else why.push('street missing on hotel ' + (sa.length ? 2 : 1));
    if (a.CityName && b.CityName) { if (cmpFold(a.CityName) !== cmpFold(b.CityName)) { bad = true; why.push(`different city (${a.CityName} vs ${b.CityName})`); } else why.push('same city'); } else why.push('city missing on hotel ' + (a.CityName ? 2 : 1));
    if (a.StateName && b.StateName && cmpFold(a.StateName) !== cmpFold(b.StateName)) why.push(`different state (${a.StateName} vs ${b.StateName})`);
    const za = String(a.ZipCode || '').replace(/\s/g, '').toLowerCase(), zb = String(b.ZipCode || '').replace(/\s/g, '').toLowerCase();
    if (za && zb) { if (za !== zb) { bad = true; why.push(`different postal code (${a.ZipCode} vs ${b.ZipCode})`); } else why.push('same postal code'); }
    rows.address = S(bad ? 'Mismatch' : 'Match', why.join('; '));
  }
  // country
  const ia = mmIso(a), ib = mmIso(b), ca = a.CountryName || (ia && ia.iso), cb = b.CountryName || (ib && ib.iso);
  rows.country = !ca || !cb ? S('Missing', `no country on hotel ${ca ? 2 : 1}`) : ia && ib ? S(ia.iso === ib.iso ? 'Match' : 'Mismatch', ia.iso === ib.iso ? ca : `${ca} vs ${cb}`)
    : S(cmpFold(ca) === cmpFold(cb) ? 'Match' : 'Mismatch', cmpFold(ca) === cmpFold(cb) ? ca : `${ca} vs ${cb}`);
  // country code: ISO code and phone country code; a different code is a strong mismatch; a code that does not fit the address country is a data error
  const flags = [], pa = mmPhoneCode(a), pb = mmPhoneCode(b), codes = [];
  [[a, ia, pa, 1], [b, ib, pb, 2]].forEach(([h, i, p, n]) => {
    const byName = mmIsoOfName(h);
    if (i && i.from === 'code' && byName && byName !== i.iso) flags.push(`hotel ${n}: country code ${i.iso} does not match the country "${h.CountryName}" (${byName}) - data error`);
    const iso = byName || (i && i.iso);
    if (p && iso && MM_DIAL[iso] && '+' + MM_DIAL[iso] !== p) flags.push(`hotel ${n}: phone code ${p} does not match ${h.CountryName || iso} (+${MM_DIAL[iso]}) - data error`);
  });
  let cc;
  if (pa && pb && pa !== pb) cc = S('Mismatch', `Different country code: ${pa} vs ${pb}, likely NOT the same hotel`);
  else if (ia && ib && ia.iso !== ib.iso) cc = S('Mismatch', `Different country code: ${ia.iso} vs ${ib.iso}${pa && pb ? ` (phone ${pa} / ${pb})` : ''}, likely NOT the same hotel`);
  else if (!ia || !ib) cc = S('Missing', `no country or country code on hotel ${ia ? 2 : 1}`);
  else { codes.push(ia.iso + (ia.from === 'name' ? ' (from the country name)' : '')); if (pa && pb) codes.push('phone ' + pa); else if (pa || pb) codes.push(`phone code only on hotel ${pa ? 1 : 2} (${pa || pb})`); cc = S('Match', codes.join(', ')); }
  if (flags.length) { cc = S(cc.status === 'Mismatch' ? 'Mismatch' : cc.status === 'Missing' ? 'Missing' : 'Mismatch', [cc.note, ...flags].join('; ')); }
  rows.country_code = cc;
  const strong = cc.status === 'Mismatch' && /likely NOT/.test(cc.note);
  const n = Object.values(rows).filter(r => r.status === 'Match').length;
  return { rows, strong, flags, summary: `${n} of 4 fields match` + (strong ? ' - different country code: likely NOT the same hotel' : '') };
}
const MM_FLAB = { name: 'Name', address: 'Address', country: 'Country', country_code: 'Country code' };
function mmFieldHtml(a, b) {
  if (!a || !b) return ''; const F = mmFieldCheck(a, b), cls = { Match: 'okm', Mismatch: 'mis', Missing: 'sub' };
  return `<div class="mmfc${F.strong ? ' strong' : ''}"><div class="mmph"><b>Field check</b> <span class="sub">${esc(F.summary)}</span></div><table class="mmfct">${Object.entries(F.rows).map(([k, r]) =>
    `<tr><td>${MM_FLAB[k]}</td><td><span class="${cls[r.status]}">${r.status}</span></td><td class="sub">${esc(r.note)}</td></tr>`).join('')}</table>${F.strong ? `<div class="mmmanual">${esc(F.rows.country_code.note)}</div>` : ''}</div>`;
}
