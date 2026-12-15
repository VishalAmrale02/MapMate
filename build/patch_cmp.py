"""Adapts the audit portal's Compare hotels code (build 2026-12-15-compare-audit-5) for MapMate.
Every change is an exact text replacement that must match exactly once, so a change in the source is noticed."""
import re, sys

src = open(sys.argv[1], encoding='utf-8').read()

def rep(old, new, count=1):
    global src
    n = src.count(old)
    if n != count:
        raise SystemExit(f'expected {count} match(es), found {n}: {old[:90]!r}')
    src = src.replace(old, new)

def cut(start, end, new):
    """replace everything from `start` (included) up to `end` (excluded)"""
    global src
    a = src.index(start); b = src.index(end, a)
    if src.count(start) != 1: raise SystemExit('start not unique: ' + start[:60])
    src = src[:a] + new + src[b:]

# header comment
rep('// ---------- Compare hotels (DEMO, admins only) ----------', '// ---------- Compare hotels (from the audit portal, build 2026-12-15-compare-audit-5, adapted for MapMate) ----------')

# words on the verdicts: only Same / Different / Need Manual Check
rep("const CMP_V = { same: ['Same hotel', 'v-same'], diff: ['Different hotels', 'v-diff'], manual: ['Needs manual check', 'v-unsure'] };",
    "const CMP_V = { same: ['Same', 'v-same'], diff: ['Different', 'v-diff'], manual: ['Need Manual Check', 'v-unsure'] };")
rep("const CMP_VLBL = { same: 'Same hotel', diff: 'Different hotels' };", "const CMP_VLBL = { same: 'Same', diff: 'Different', manual: 'Need Manual Check' };")
rep("<b>${d.mode === 'rej' ? (d.verdict === 'same' ? 'Error (same hotel)' : 'Not an Error (different hotels)') : CMP_VLBL[d.verdict] || d.verdict}</b>",
    "<b>${CMP_VLBL[d.verdict] || d.verdict}</b>")
rep("match: <b>${esc(fb[0].data.verdict === 'same' ? 'Same hotel' : fb[0].data.verdict === 'diff' ? 'Different hotels' : fb[0].data.verdict)}</b>",
    "match: <b>${esc(CMP_VLBL[fb[0].data.verdict] || fb[0].data.verdict)}</b>")
# the audit card colours follow the MapMate words (in the Rejected rules "Error" means the SAME hotel)
rep("vc = /^(Error|Different)$/.test(v) ? 'v-diff' : /Manual/.test(v) ? 'v-unsure' : 'v-same';", "vc = L(v) === 'Different' ? 'v-diff' : /Manual/.test(v) ? 'v-unsure' : 'v-same';")

# pasted links of a hotel that is not on the form (saved results) must not break
rep("function cmpLinksOf(i) { return CMP_SITES.map(s => cmpListing((CMP.hotels[i] || {}).links[s], s)).filter(Boolean); }",
    "function cmpLinksOf(i) { return CMP_SITES.map(s => cmpListing(((CMP.hotels[i] || {}).links || {})[s], s)).filter(Boolean); }")
rep("$('cmpadd').disabled = CMP.hotels.length >= 4;", "$('cmpadd').disabled = CMP.hotels.length >= MM.maxHotels();")
rep("$('cmpadd').onclick = () => { if (CMP.hotels.length < 4) {", "$('cmpadd').onclick = () => { if (CMP.hotels.length < MM.maxHotels()) {")
rep("$('cmpmode').textContent = MODE === 'rej' ? 'Rejected and Add New' : 'Duplicate and Mapping';", "$('cmpmode').textContent = MODE === 'rej' ? 'Rejected and Add New' : 'Duplicate';")

# the audit card can also show a saved result (history, same pair again): cmpAudHtml(R, rows, options)
rep("function cmpAudHtml(R) {\n  const st = CMP_AUD.st; if (!st) return '';\n  const done = CMP_AUD.rows.length && CMP_AUD.rows.length >= R.pairs.length, el = cmpAudClock(Date.now() - CMP_AUD.at);\n  const head = `<div class=\"audh\"><b>Audit result</b> <span class=\"sub\">same research and rules as a file audit</span>`;",
    "function cmpAudHtml(R, ROWS, OPT = {}) {\n  const st = ROWS ? { status: 'done' } : CMP_AUD.st; if (!st) return ''; const RW = ROWS || CMP_AUD.rows;\n  const done = RW.length && RW.length >= R.pairs.length, el = cmpAudClock(Date.now() - CMP_AUD.at);\n  const head = `<div class=\"audh\"><b>${esc(OPT.title || 'Full audit result')}</b> <span class=\"sub\">${OPT.title ? '' : 'same research and rules as a file audit'}</span>`;")
rep("const ck = ((CMP_AUD.rows[0] || {}).data || {}).checkedAt", "const ck = ((RW[0] || {}).data || {}).checkedAt")
rep("return `<div class=\"audcard\">${head} <span class=\"sub\">· finished in ${took}</span></div>` + CMP_AUD.rows.map((row, n) => {",
    "return `<div class=\"audcard\">${head} <span class=\"sub\">${OPT.saved ? esc(OPT.sub || '') : '· finished in ' + took}</span></div>` + RW.map((row, n) => {\n    if (OPT.only != null && n !== OPT.only) return '';")
rep("const pl = [p.i, p.j].flatMap(k => cmpLinksOf(k)", "const pl = OPT.saved ? [] : [p.i, p.j].flatMap(k => cmpLinksOf(k)")
rep("<button type=\"button\" class=\"sm ghost\" data-cmpfix=\"${p.i}-${p.j}\">✎ Correction</button>",
    "${OPT.noFix ? '' : `<button type=\"button\" class=\"sm ghost\" data-cmpfix=\"${p.i}-${p.j}\" data-mmpair=\"${R.pairs.indexOf(p)}\">✎ Correction</button>`}")
rep("      <div class=\"why\">${esc(d.reasonShort || '')}</div>",
    "      ${mmStateHtml(R, p)}<div class=\"why\">${esc(d.reasonShort || '')}</div>\n      ${mmAiHtml(R.hs[p.i], R.hs[p.j], L(v), d.confidence)}")
# while waiting: the free check takes over after the wait time (MapMate) instead of the runner-restart note
rep("const slow = s === 'queued' && Date.now() - CMP_AUD.at > 120000 ?", "const slow = false && s === 'queued' && Date.now() - CMP_AUD.at > 120000 ?")
rep("<div class=\"sub\">The instant quick look is in \"Extra info\" below while you wait.</div></div>`;",
    "<div class=\"sub\">${esc(mmWaitNote())}</div></div>`;")

# main card: MapMate decides what comes first (saved result, free check, full audit, earlier result side by side)
rep("$('cmpout').innerHTML = CMP_AUD.st && CMP_AUD.R ? cmpAudHtml(CMP_AUD.R) + '<div class=\"qlook\"><span class=\"sub\">Extra info: instant quick look loading…</span></div>' : '';",
    "$('cmpout').innerHTML = CMP_AUD.st && CMP_AUD.R ? mmMainHtml(CMP_AUD.R) + '<div class=\"qlook\"><span class=\"sub\">Extra info: instant quick look loading…</span></div>' : '';")
rep("$('cmpout').innerHTML = cmpAudHtml(R) + (CMP_AUD.st ?", "$('cmpout').innerHTML = mmMainHtml(R) + (CMP_AUD.st ?")
rep("$('cmpout').innerHTML = cmpAudHtml({ hs: hs.slice(0, n), pairs: [] }) + '<div class=\"qlook\">", "$('cmpout').innerHTML = mmMainHtml({ hs: hs.slice(0, n), pairs: [] }) + '<div class=\"qlook\">")
rep("document.querySelectorAll('[data-cmpfix]').forEach(b => b.onclick = () => cmpFix(R.pairs.find(p => p.i + '-' + p.j === b.dataset.cmpfix)));",
    "document.querySelectorAll('#cmpout [data-cmpfix]').forEach(b => b.onclick = () => mmFix(MM.cur && MM.cur.id, +b.dataset.mmpair, R, b.dataset.mmsrc));\n  mmWire($('cmpout'));")
rep("summary>Extra info <span class=\"sub\">instant quick look (portal rules + OpenStreetMap / Wikidata) - not the audit</span></summary>",
    "summary>Extra info <span class=\"sub\">instant quick look (audit rules + OpenStreetMap / Wikidata) - not the full audit</span></summary>")
rep("const W = CMP.web, out = [`Compare hotels (manual check - not saved) - ${fmtDT(R.at)} IST", "const W = CMP.web, out = [`MapMate quick look - ${fmtDT(R.at)} IST")

# the one correction form per pair: MapMate version (one reason box, optional proof link)
cut("async function cmpFix(p) {", "// ---------- full audit of the entered pair", "// (cmpFix of the audit portal is replaced by mmFix in MapMate)\n")
# the hidden Compare job: MapMate sends it through its own checked functions (limits, history, reuse)
cut("async function cmpAudStop() {", "const cmpAudClock = ", "// (cmpAudStop / cmpAudReset / cmpAudStart / cmpAudPoll come from MapMate: mm_app.js)\n")

# saved corrections: MapMate's own table through checked functions (never the audit's compare_feedback)
cut("const CMP_FB = () => T('compare_feedback');\nasync function cmpLoadFb() {", "const cmpWho = ",
    "async function cmpLoadFb() { try { CMP.fb = await mmLoadFb(); } catch (e) { CMP.fb = CMP.fb || []; } }\n")
rep("  const { error } = await sb.from(CMP_FB()).update({ data: nd, edited_at: new Date().toISOString(), edited_by: cmpWho() }).eq('id', f.id);\n  if (error) { alert('Could not save: ' + error.message); return; }",
    "  try { await rpc('mapmate_correction_edit', { p_id: f.id, p_verdict: MM_V2DB[nd.verdict], p_reason: nd.reason || '', p_links: d.links || [] }); } catch (e) { alert('Could not save: ' + e.message); return; }")
rep("const body = f.kind === 'match' ? `<label class=\"fixrow\"><input type=\"radio\" name=\"fev\" value=\"same\" ${d.verdict === 'same' ? 'checked' : ''}> Same hotel</label><label class=\"fixrow\"><input type=\"radio\" name=\"fev\" value=\"diff\" ${d.verdict === 'diff' ? 'checked' : ''}> Different hotels</label>",
    "const body = f.kind === 'match' ? `<label class=\"fixrow\"><input type=\"radio\" name=\"fev\" value=\"same\" ${d.verdict === 'same' ? 'checked' : ''}> Same</label><label class=\"fixrow\"><input type=\"radio\" name=\"fev\" value=\"diff\" ${d.verdict === 'diff' ? 'checked' : ''}> Different</label><label class=\"fixrow\"><input type=\"radio\" name=\"fev\" value=\"manual\" ${d.verdict === 'manual' ? 'checked' : ''}> Need Manual Check</label>")
rep("validate: m => f.kind === 'website'", "validate: m => f.kind === 'match' && !m.querySelector('#fer').value.trim() ? 'Please write the reason.' : f.kind === 'website'")
rep("  const { error } = await sb.from(CMP_FB()).update({ removed_at: new Date().toISOString(), removed_by: cmpWho() }).eq('id', f.id).is('removed_at', null);\n  if (error) { alert('Could not undo: ' + error.message); return; }",
    "  try { await rpc('mapmate_correction_undo', { p_id: f.id }); } catch (e) { alert('Could not undo: ' + e.message); return; }")
rep("<div class=\"sub\">Used by Compare hotels to improve future results. Never used by the audit itself.</div>",
    "<div class=\"sub\">Your team's corrections for these hotels. They count toward trusted results and are never used by the audit itself.</div>")
rep("<button type=\"button\" class=\"sm ghost\" data-fbe=\"${f.id}\">Edit</button><button type=\"button\" class=\"sm ghost\" data-fbu=\"${f.id}\">Undo</button>",
    "${mmCanEdit(f) ? `<button type=\"button\" class=\"sm ghost\" data-fbe=\"${f.id}\">Edit</button><button type=\"button\" class=\"sm ghost\" data-fbu=\"${f.id}\">Undo</button>` : ''}")
rep("$('cmpclear').onclick = () => { CMP_AUD.gen++; cmpAudStop();", "$('cmpclear').onclick = () => { CMP_AUD.gen++; cmpAudStop(); MM.cur = null; MM.reuse = null;")
rep("$('cmpgo').onclick = () => cmpRun(undefined, true);", "$('cmpgo').onclick = () => { MM.force = false; MM.previousOf = null; cmpRun(undefined, true); };")

# the old detailed correction form (cmpCorrect) is not reachable in MapMate: its save goes to MapMate too, in case
rep("  const { error } = await sb.from(CMP_FB()).insert(rows.map(r => ({ ...r, created_by: who, created_by_email: email })));\n  if (error) { alert('Could not save: ' + error.message); return; }",
    "  alert('Use the ✎ Correction button on the result.'); return;")

for bad in ('compare_feedback', "T('audit_jobs')", "sb.from(T('audit_pairs')"):
    if bad in src: raise SystemExit('left over: ' + bad)
open(sys.argv[2], 'w', encoding='utf-8').write(src)
print('patched OK', len(src))
