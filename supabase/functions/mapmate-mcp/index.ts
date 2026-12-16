// MapMate Claude connector: a remote MCP server (Streamable HTTP, JSON responses) for ONE admin's Claude account.
// Link: <supabase>/functions/v1/mapmate-mcp/<connector token>. The token is checked against its hash in MapMate on every call,
// and nothing works while the "Claude connector" switch in MapMate Settings is OFF. Claude does the web research itself;
// MapMate only lists the queue, checks links with the audit's property-page rule and saves the result.
// Never touches the audit portal, the shared runner or audit_jobs.
const SB = Deno.env.get('SUPABASE_URL')!;
const PUB = 'sb_publishable_kWkqFCsC2PokKI8Aq4VHgw_Y7TBTh3f';   // MapMate's public browser key (already public in config.js); all checks happen in the database functions
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS, DELETE', 'Access-Control-Expose-Headers': 'Mcp-Session-Id' };
const env = (k: string) => Deno.env.get(k) || '';

async function rpc(fn: string, args: unknown) {
  const r = await fetch(`${SB}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: PUB, Authorization: 'Bearer ' + PUB, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const t = await r.text();
  if (!r.ok) { let m = t; try { m = JSON.parse(t).message || t; } catch (_) { /* text */ } throw new Error(m.replace(/^MAPMATE_[A-Z_]+:\s*/, '')); }
  return t ? JSON.parse(t) : null;
}

// ---- the audit's property-page rule (same as MapMate's page and the audit kit's listing_id) ----
function siteOf(host: string) {
  host = String(host || '').toLowerCase().split(':')[0];
  if (/(^|\.)booking\.com$/.test(host)) return 'Booking.com';
  if (/(^|\.)expedia\.[a-z.]+$/.test(host)) return 'Expedia';
  if (/(^|\.)(hotels|hoteles|hoteis)\.com(\.[a-z]{2})?$/.test(host) || /(^|\.)hotels\.com\.au$/.test(host)) return 'Hotels.com';
  return null;
}
function listingId(url: string): [string | null, string | null] {
  let u: URL; try { u = new URL(String(url || '').trim()); } catch (_) { return [null, null]; }
  if (!/^https?:$/.test(u.protocol)) return [null, null];
  const s = siteOf(u.host), p = u.pathname; let m;
  if (s === 'Booking.com') { m = p.match(/^\/hotel\/([a-z]{2})\/([^/?#]+?)(\.[a-z]{2}(-[a-z]{2,4})?)?\.html$/i); return [s, m ? `${m[1].toLowerCase()}/${m[2].toLowerCase()}` : null]; }
  if (s === 'Expedia') { m = p.match(/\.h(\d+)\.Hotel-/i) || p.match(/^\/h(\d+)\.Hotel-/i); return [s, m ? 'h' + m[1] : null]; }
  if (s === 'Hotels.com') { m = p.match(/^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/ho(\d+)(\/|$)/i); if (m) return [s, 'ho' + m[1]]; m = p.match(/^\/property\/(\d+)(\/|$)/i); return [s, m ? 'p' + m[1] : null]; }
  return [null, null];
}
const STOP = new Set('hotel hotels the by and inn resort apartments apartment suites suite spa a de la le hostel guest house villa b residence at of in information hotel-information html www com'.split(' '));
const fold = (s: string) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
function slugHotel(url: string, names: string[]): number | null {
  let p = ''; try { p = decodeURIComponent(new URL(url).pathname); } catch (_) { return null; }
  const w = new Set(fold(p).filter(t => !/^\d+$/.test(t) && !/^(ho|h|p)\d+$/.test(t) && !STOP.has(t) && t.length >= 2));
  if (!w.size) return null;
  const score = names.map(n => { const t = fold(n).filter(x => x.length >= 3 && !STOP.has(x) && !/^\d+$/.test(x)); if (!t.length) return 0;
    const key = t.reduce((a, b) => b.length > a.length ? b : a); return w.has(key) ? t.filter(x => w.has(x)).length / t.length : 0; });
  const best = score.indexOf(Math.max(...score));
  return score[best] >= 0.5 ? best : -1;
}
function checkLink(url: string, names: string[]) {
  const [site, id] = listingId(url);
  if (!site) return { url, verified: false, why: 'not a Booking.com, Expedia or Hotels.com link (other sites can be proof links, never listings)' };
  if (!id) return { url, site, verified: false, why: 'not a property page (a search, city, list or map page)' };
  const h = names.length ? slugHotel(url, names) : null;
  if (names.length && h == null) return { url, site, id, verified: false, why: 'a property page, but the link does not show the hotel name: open it and check the name and address' };
  if (names.length && h != null && h < 0) return { url, site, id, verified: false, why: 'the hotel name in the link is not one of these hotels' };
  return { url, site, id, verified: true, hotel: h == null ? null : h + 1, why: 'property page' + (h == null ? '' : ` of hotel ${h + 1}`) };
}

// ---- the audit criteria Claude must follow (same rules as MapMate's Check with AI prompt) ----
const RULES = `HOW TO CHECK A PAIR (the audit's own criteria)
- Use your own web search and open the pages. Never invent or guess a link: give a link only if you opened it and it is that hotel's own property page.
- RULE 1 - DOUBLE WEB first: search Booking.com, Expedia and Hotels.com for each hotel ("<name> <city> booking.com" etc., then without the country, with the street, with the other hotel's name). For each site note each hotel's own property page or "Not found". Double web = ONE site has 2 separate listings (2 different property IDs) of these hotels -> Different. The same property ID in another language/country version is one listing. A Booking.com link that only redirects to a renamed property is also-known-as proof, not a second listing. Other sites never make a double web.
- RULE 2 - no double web: name and address exactly the same -> Same. Also/formerly known as: search "<name 1>" formerly, "<name 2>" also known as, "<name 1>" "<name 2>", renamed. 100% RULE: a name is confirmed only if a reliable page clearly shows both names are one property. Confirmed also-known-as and no double web -> Same. A different street/building number alone never proves different properties. Nothing links them -> Different.
- RULE 3 - OYO / Capital O / Collection O / Townhouse / Flagship / Spot On / Silver Key / Sunday: find the OYO ID and every former name; the same OYO ID at the same address is strong proof (100% rule).
- RULE 4 - FIELD CHECK (always): compare the two records field by field and mark each Match, Mismatch or Missing: Name (whole name; spelling variants, brand prefixes, "The", abbreviations), Address (street and number, area, city, state/region, postal code), Country, Country code (the 2-letter code and the phone country code from the leading +). A different country code is a strong mismatch: say it clearly, e.g. "Different country code: +91 vs +971, likely NOT the same hotel". Also flag a code that does not fit the country in the address (data error) and a country or code missing on one side. Give it in save_result as field_check.
- CONFIDENCE: High = a double web, one listing per site for both hotels, or confirmed also-known-as; Medium = one strong proof; Low = weak or conflicting. Always choose Same or Different. When unsure, fill manual_check with a short reason.
- Use check_listing_link on every listing link before saving; fix or drop links that are Not verified.`;

const TOOLS = [
  { name: 'get_pending_requests', description: 'List the MapMate pairs waiting for Claude ("Needs Claude" queue), oldest first, with both hotels and MapMate\'s free result. Process them one by one: compare_hotels(request_id) -> your own web research with the audit criteria -> check_listing_link -> save_result.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 25, description: 'How many requests (default 10)' } } } },
  { name: 'compare_hotels', description: 'Start one queued request (marks it "working" so the user sees it) and return both hotels, MapMate\'s free result and the audit criteria to follow. Or, without request_id, give hotel_1 and hotel_2 for a quick free rules check.',
    inputSchema: { type: 'object', properties: { request_id: { type: 'string' }, hotel_1: { type: 'string', description: 'name, address, city, country' }, hotel_2: { type: 'string' } } } },
  { name: 'check_listing_link', description: 'The audit\'s property-page rule: is this link really a hotel\'s own property page on Booking.com, Expedia or Hotels.com (not a search, city or list page), and does its name match one of the hotels? Returns Verified or Not verified with the reason. Does not open the page.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' }, hotel_names: { type: 'array', items: { type: 'string' }, description: 'The hotel names of the pair' } }, required: ['url'] } },
  { name: 'find_listing_links', description: 'Free helper search (Tavily, then Exa; a few searches a day in total) limited to booking.com, expedia.com and hotels.com, every result checked with the property-page rule. Use it as an extra to your own web search; when the free quota is used up it says so.',
    inputSchema: { type: 'object', properties: { hotel_name: { type: 'string' }, city: { type: 'string' }, country: { type: 'string' } }, required: ['hotel_name'] } },
  { name: 'save_result', description: 'Save the result of one request. MapMate checks every link again and shows the result to the user who asked, in the same card as the audit, marked "From Claude (checked by MapMate)", and in History. Verdict must be Same or Different.',
    inputSchema: { type: 'object', required: ['request_id', 'verdict', 'confidence', 'reason'], properties: {
      request_id: { type: 'string' }, verdict: { type: 'string', enum: ['Same', 'Different'] }, confidence: { type: 'string', enum: ['High', 'Medium', 'Low'] }, reason: { type: 'string', description: 'one line' },
      hotel_1_links: { type: 'object', properties: { booking: { type: 'string' }, expedia: { type: 'string' }, hotels: { type: 'string' } }, description: 'Hotel 1 property pages; leave out a site if not found' },
      hotel_2_links: { type: 'object', properties: { booking: { type: 'string' }, expedia: { type: 'string' }, hotels: { type: 'string' } } },
      double_web: { type: 'object', properties: { site: { type: 'string' }, link_1: { type: 'string' }, link_2: { type: 'string' } }, description: 'Only if ONE site has 2 separate listings of these hotels' },
      also_known_as: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, proof_link: { type: 'string' }, source: { type: 'string' } } }, description: 'Confirmed names only (100% rule)' },
      possible_not_confirmed: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, link: { type: 'string' } } } },
      proof_links: { type: 'array', items: { type: 'object', properties: { url: { type: 'string' }, shows: { type: 'string' } } } },
      field_check: { type: 'object', description: 'Field by field: each { status: Match | Mismatch | Missing, note }', properties: Object.fromEntries(['name', 'address', 'country', 'country_code'].map(k => [k, { type: 'object', properties: { status: { type: 'string', enum: ['Match', 'Mismatch', 'Missing'] }, note: { type: 'string' } } }])) },
      manual_check: { type: 'string', description: 'Short reason when the evidence is weak; leave out when sure' } } } },
];

const txt = (o: unknown, isError = false) => ({ content: [{ type: 'text', text: typeof o === 'string' ? o : JSON.stringify(o, null, 1) }], ...(isError ? { isError: true } : {}) });
const hname = (h: any) => String((h && (h.HotelName || h.name)) || '');

function quickRules(a: string, b: string) {   // only for ad-hoc pairs without a queued request: name words, street number, postal code
  const wa = new Set(fold(a.split(',')[0]).filter(x => !STOP.has(x))), wb = new Set(fold(b.split(',')[0]).filter(x => !STOP.has(x)));
  const common = [...wa].filter(x => wb.has(x)), ratio = common.length / Math.max(1, Math.min(wa.size, wb.size));
  const num = (s: string) => (s.match(/\b\d{1,5}[a-z]?\b/gi) || []).map(x => x.toLowerCase());
  const sameNum = num(a).some(x => num(b).includes(x));
  const v = ratio >= 0.6 && sameNum ? 'Same' : 'Different';
  return { verdict: v, confidence: 'Low', why: `name words in common: ${common.join(', ') || 'none'}; same building / postal number: ${sameNum ? 'yes' : 'no'}`, note: 'quick name/number rules only: do the full check with the audit criteria' };
}

async function call(name: string, a: any, tok: string) {
  if (name === 'get_pending_requests') {
    const rows = await rpc('mapmate_mcp_pending', { p_ctoken: tok, p_limit: a.limit || 10 });
    return txt({ pending: rows.length, requests: (rows || []).map((r: any) => ({ request_id: r.request_id, status: r.status, asked_by: r.asked_by, asked_at: r.asked_at, mode: r.mode === 'rej' ? 'Rejected duplicate (the team kept them separate: check if they are really one hotel)' : 'Duplicate review',
      hotel_1: r.hotels[0], hotel_2: r.hotels[1], mapmate_free_result: r.mapmate_free_result })), next: rows.length ? 'Call compare_hotels with the first request_id.' : 'The queue is empty.' });
  }
  if (name === 'compare_hotels') {
    if (a.request_id) {
      const q = await rpc('mapmate_mcp_take', { p_ctoken: tok, p_id: a.request_id });
      return txt({ request_id: q.id, status: 'working (the user now sees "Claude is checking")', hotel_1: q.hotels[0], hotel_2: q.hotels[1], mapmate_free_result: q.free_result, criteria: RULES,
        next: 'Do your web research with these criteria, check every listing link with check_listing_link, then call save_result.' });
    }
    if (!a.hotel_1 || !a.hotel_2) return txt('Give request_id, or hotel_1 and hotel_2.', true);
    await rpc('mapmate_mcp_pending', { p_ctoken: tok, p_limit: 1 });   // token + switch check
    return txt({ ...quickRules(String(a.hotel_1), String(a.hotel_2)), criteria: RULES });
  }
  if (name === 'check_listing_link') {
    await rpc('mapmate_mcp_pending', { p_ctoken: tok, p_limit: 1 });
    const r = checkLink(String(a.url || ''), (a.hotel_names || []).map(String));
    return txt({ ...r, result: r.verified ? 'Verified' : 'Not verified' });
  }
  if (name === 'find_listing_links') {
    const q = `"${a.hotel_name}" ${[a.city, a.country].filter(Boolean).join(' ')}`.trim(), OTA = ['booking.com', 'expedia.com', 'hotels.com'];
    const srcs = [
      { n: 'tavily', ok: !!env('TAVILY_API_KEY'), run: async () => { const r = await fetch('https://api.tavily.com/search', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env('TAVILY_API_KEY') }, body: JSON.stringify({ query: q, search_depth: 'basic', max_results: 10, include_domains: OTA }) }); if (!r.ok) throw new Error('tavily ' + r.status); return ((await r.json()).results || []).map((x: any) => ({ url: x.url, title: x.title })); } },
      { n: 'exa', ok: !!env('EXA_API_KEY'), run: async () => { const r = await fetch('https://api.exa.ai/search', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': env('EXA_API_KEY') }, body: JSON.stringify({ query: q, numResults: 10, includeDomains: OTA }) }); if (!r.ok) throw new Error('exa ' + r.status); return ((await r.json()).results || []).map((x: any) => ({ url: x.url, title: x.title })); } },
    ];
    if (!srcs.some(s => s.ok)) { await rpc('mapmate_mcp_pending', { p_ctoken: tok, p_limit: 1 }); return txt({ off: true, message: 'No free search key is set in MapMate (Tavily / Exa). Use your own web search.' }); }
    for (const s of srcs) {
      if (!s.ok) continue;
      const t = await rpc('mapmate_mcp_search_take', { p_ctoken: tok, p_source: s.n });
      if (!t.allowed) continue;
      try { const items = await s.run(); return txt({ source: s.n, query: q, links: items.map((i: any) => ({ title: i.title, ...checkLink(i.url, [String(a.hotel_name)]) })), note: 'Open the Verified pages to confirm the name and address.' }); }
      catch (_) { /* try the next source */ }
    }
    return txt({ off: true, message: 'The free search quota for today is used up (or the sources failed). Use your own web search.' });
  }
  if (name === 'save_result') {
    const q = await rpc('mapmate_mcp_take', { p_ctoken: tok, p_id: a.request_id }), hs = q.hotels || [], names = hs.map(hname);
    const L = (o: any) => ({ booking: o && o.booking || 'Not found', expedia: o && o.expedia || 'Not found', hotels: o && o.hotels || 'Not found' });
    const h1 = L(a.hotel_1_links), h2 = L(a.hotel_2_links), dw = a.double_web && a.double_web.link_1 && a.double_web.link_2 ? a.double_web : null;
    const FL: Record<string, string> = { name: 'Name', address: 'Address', country: 'Country', country_code: 'Country code' }, fc = a.field_check || {};
    const fcl = Object.keys(FL).filter(k => fc[k] && fc[k].status).map(k => `- ${FL[k]}: ${fc[k].status}${fc[k].note ? ' - ' + String(fc[k].note).replace(/\n/g, ' ') : ''}`);
    const lines = [`Verdict: ${a.verdict}`, `Confidence: ${a.confidence}`, `Reason: ${String(a.reason || '').replace(/\n/g, ' ')}`, ...(fcl.length ? ['Field check:', ...fcl] : []),
      ...[h1, h2].flatMap((h, k) => [`Hotel ${k + 1} - ${names[k]}`, `- Booking.com: ${h.booking}`, `- Expedia: ${h.expedia}`, `- Hotels.com: ${h.hotels}`]),
      `Double web: ${dw ? `${dw.site || ''}: ${dw.link_1} and ${dw.link_2}` : 'None'}`,
      'Also known as: ' + ((a.also_known_as || []).length ? '\n' + a.also_known_as.map((x: any) => `- ${x.name} - ${x.proof_link || ''} (${x.source || 'source'})`).join('\n') : 'Not found'),
      'Possible, not confirmed: ' + ((a.possible_not_confirmed || []).length ? '\n' + a.possible_not_confirmed.map((x: any) => `- ${x.name} - ${x.link || ''}`).join('\n') : 'None'),
      'Proof links: ' + ((a.proof_links || []).length ? '\n' + a.proof_links.map((x: any) => `- ${x.url} - ${x.shows || ''}`).join('\n') : 'None'),
      ...(a.manual_check ? [`Manual check recommended: ${a.manual_check}`] : [])];
    const all = [...Object.values(h1), ...Object.values(h2), ...(dw ? [dw.link_1, dw.link_2] : [])].filter(u => /^https?:/.test(String(u)));
    const checks = all.map(u => checkLink(String(u), names)), bad = checks.filter(c => !c.verified);
    let manual = a.manual_check || '';
    if (!manual && bad.length) manual = `${bad.length} listing link(s) not verified by MapMate`;
    if (!manual && a.verdict === 'Same' && !checks.some(c => c.verified) && !(a.also_known_as || []).length) manual = 'Same without a verified listing or confirmed also-known-as';
    if (!manual && a.confidence === 'Low') manual = 'Low confidence';
    if (fc.country_code && fc.country_code.status === 'Mismatch' && a.verdict === 'Same') manual = (manual ? manual + '; ' : '') + 'Same, but the country code differs: ' + (fc.country_code.note || 'check it');
    const saved = await rpc('mapmate_mcp_save', { p_ctoken: tok, p_id: a.request_id, p_verdict: a.verdict, p_confidence: a.confidence, p_manual: manual || null, p_answer: lines.join('\n'),
      p_parsed: { verdict: a.verdict, confidence: a.confidence, verified: checks.filter(c => c.verified).length, notVerified: bad.length, mode: q.mode, via: 'connector', hotels: hs.map((h: any) => ({ HotelName: hname(h), CityName: h.CityName || '' })) } });
    return txt({ saved: true, answer_id: saved.answer_id, shown_to_user_as: 'From Claude (checked by MapMate)', links_checked: checks.map(c => ({ url: c.url, result: c.verified ? 'Verified' : 'Not verified', why: c.why })),
      manual_check_shown: manual || null, next: 'Call get_pending_requests for the next pair.' });
  }
  return txt('Unknown tool: ' + name, true);
}

async function handle(msg: any, tok: string) {
  const id = msg.id, m = msg.method, P = msg.params || {};
  if (id === undefined || id === null) return null;   // notification
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result });
  try {
    if (m === 'initialize') return ok({ protocolVersion: P.protocolVersion || '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'MapMate', version: '1.1.0' },
      instructions: 'MapMate hotel-pair checks. When asked to "process the MapMate queue": call get_pending_requests, then for each request: compare_hotels(request_id), do your own web research with the audit criteria it returns, check every listing link with check_listing_link, then save_result. One pair at a time. Never invent links. ' + RULES });
    if (m === 'ping') return ok({});
    if (m === 'tools/list') return ok({ tools: TOOLS });
    if (m === 'tools/call') { try { return ok(await call(P.name, P.arguments || {}, tok)); } catch (e) { return ok(txt('MapMate: ' + String((e as Error).message || e).slice(0, 300), true)); } }
    if (m === 'resources/list') return ok({ resources: [] });
    if (m === 'prompts/list') return ok({ prompts: [] });
    return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
  } catch (e) { return { jsonrpc: '2.0', id, error: { code: -32603, message: String((e as Error).message || e).slice(0, 300) } }; }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const seg = new URL(req.url).pathname.split('/').filter(Boolean), tok = seg[seg.length - 1] === 'mapmate-mcp' ? '' : seg[seg.length - 1];
  if (!/^[a-f0-9]{48}$/.test(tok)) return new Response('Not found', { status: 404, headers: CORS });
  if (req.method === 'GET' || req.method === 'DELETE') return new Response(null, { status: 405, headers: { ...CORS, Allow: 'POST' } });
  let body: any; try { body = await req.json(); } catch (_) { return new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }), { status: 400, headers: { ...CORS, 'Content-Type': 'application/json' } }); }
  const msgs = Array.isArray(body) ? body : [body], out = (await Promise.all(msgs.map(x => handle(x, tok)))).filter(Boolean);
  if (!out.length) return new Response(null, { status: 202, headers: CORS });
  return new Response(JSON.stringify(Array.isArray(body) ? out : out[0]), { headers: { ...CORS, 'Content-Type': 'application/json' } });
});
