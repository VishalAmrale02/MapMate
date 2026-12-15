const ts = v => { if (v instanceof Date) return v; let s = String(v ?? '').trim().replace(' ', 'T'); if (/T\d/.test(s) && !/(Z|[+-]\d{2}(:?\d{2})?)$/i.test(s)) s += 'Z'; s = s.replace(/([+-]\d{2})$/, '$1:00'); return new Date(s); };   // database times are UTC
const IST = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const istParts = v => { const o = {}; const d = ts(v); if (isNaN(d)) return null; IST.formatToParts(d).forEach(p => o[p.type] = p.value); if (o.hour === '24') o.hour = '00'; return o; };
const fmtDate = v => { const p = istParts(v); return p ? `${p.day}-${p.month}-${p.year}` : '—'; };
const fmtTime = v => { const p = istParts(v); return p ? `${p.hour}:${p.minute}` : '—'; };
const fmtDT = v => `${fmtDate(v)} ${fmtTime(v)}`;
const ymd = v => { const p = istParts(v); return p ? `${p.year}-${p.month}-${p.day}` : ''; };
const fmtDay = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : '—'; };   // plain calendar date (report date), no time zone
const SUN = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M4.2 4.2l1.8 1.8M18 18l1.8 1.8M2 12h2.5M19.5 12H22M4.2 19.8L6 18M18 6l1.8-1.8"/></svg>';
const MOON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>';
