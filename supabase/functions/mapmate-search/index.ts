// MapMate free web-search helper (extra only; never used for the verdict).
// Keys live in Supabase Edge Function secrets, never in the browser: GOOGLE_CSE_KEY + GOOGLE_CSE_CX, TAVILY_API_KEY, EXA_API_KEY, BRAVE_API_KEY.
// Each search goes to the first source in the chain that has a key and free budget left today (budgets: mapmate_search_take);
// a source that fails is skipped for the rest of the request. No key or no budget anywhere: returns { off: true } and the audit carries on.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const SB = Deno.env.get('SUPABASE_URL')!;
const OTA = ['booking.com', 'expedia.com', 'hotels.com'];
type Item = { url: string; title: string; snippet: string };
type Src = { name: string; ok: () => boolean; run: (q: string, ota: boolean) => Promise<Item[]> };
const env = (k: string) => Deno.env.get(k) || '';
const SOURCES: Src[] = [
  { name: 'google', ok: () => !!(env('GOOGLE_CSE_KEY') && env('GOOGLE_CSE_CX')), run: async (q) => {
    const r = await fetch(`https://www.googleapis.com/customsearch/v1?num=10&key=${encodeURIComponent(env('GOOGLE_CSE_KEY'))}&cx=${encodeURIComponent(env('GOOGLE_CSE_CX'))}&q=${encodeURIComponent(q)}`);
    if (!r.ok) throw new Error('google ' + r.status); const j = await r.json();
    return (j.items || []).map((x: any) => ({ url: x.link, title: x.title || '', snippet: x.snippet || '' })); } },
  { name: 'tavily', ok: () => !!env('TAVILY_API_KEY'), run: async (q, ota) => {
    const r = await fetch('https://api.tavily.com/search', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env('TAVILY_API_KEY') },
      body: JSON.stringify({ query: q, search_depth: 'basic', max_results: 8, ...(ota ? { include_domains: OTA } : {}) }) });
    if (!r.ok) throw new Error('tavily ' + r.status); const j = await r.json();
    return (j.results || []).map((x: any) => ({ url: x.url, title: x.title || '', snippet: (x.content || '').slice(0, 300) })); } },
  { name: 'exa', ok: () => !!env('EXA_API_KEY'), run: async (q, ota) => {
    const r = await fetch('https://api.exa.ai/search', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': env('EXA_API_KEY') },
      body: JSON.stringify({ query: q, numResults: 8, ...(ota ? { includeDomains: OTA } : {}) }) });
    if (!r.ok) throw new Error('exa ' + r.status); const j = await r.json();
    return (j.results || []).map((x: any) => ({ url: x.url, title: x.title || '', snippet: (x.text || x.summary || '').slice(0, 300) })); } },
  { name: 'brave', ok: () => !!env('BRAVE_API_KEY'), run: async (q) => {
    const r = await fetch(`https://api.search.brave.com/res/v1/web/search?count=10&q=${encodeURIComponent(q)}`, { headers: { Accept: 'application/json', 'X-Subscription-Token': env('BRAVE_API_KEY') } });
    if (!r.ok) throw new Error('brave ' + r.status); const j = await r.json();
    return ((j.web || {}).results || []).map((x: any) => ({ url: x.url, title: x.title || '', snippet: (x.description || '').replace(/<[^>]+>/g, '') })); } },
];
async function rpc(apikey: string, fn: string, args: unknown) {
  const r = await fetch(`${SB}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey, Authorization: 'Bearer ' + apikey, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(fn + ' ' + r.status + ' ' + (await r.text()).slice(0, 200)); return r.json();
}
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const apikey = req.headers.get('apikey') || '';
    const body = await req.json();
    if (body.status) return json({ sources: SOURCES.map(s => ({ source: s.name, key: s.ok() })) });   // which keys exist (Usage page); no search
    const token = body.token, qs: { q: string; ota: boolean; hotel: number; kind: string }[] = (body.queries || []).slice(0, 3);
    if (!token || !qs.length) return json({ error: 'nothing to search' }, 400);
    const dead = new Set<string>(), out: unknown[] = [], used: Record<string, number> = {};
    for (const q of qs) {
      let done = false;
      for (const s of SOURCES) {
        if (done || dead.has(s.name) || !s.ok()) continue;
        const t = await rpc(apikey, 'mapmate_search_take', { p_token: token, p_source: s.name, p_n: 1 });
        if (!t.allowed) { dead.add(s.name); continue; }
        try {
          const items = await Promise.race([s.run(q.q, q.ota), new Promise<Item[]>((_, rej) => setTimeout(() => rej(new Error('timeout')), 12000))]);
          out.push({ ...q, source: s.name, items: items.slice(0, 10) }); used[s.name] = (used[s.name] || 0) + 1; done = true;
        } catch (e) { dead.add(s.name); await rpc(apikey, 'mapmate_search_failed', { p_token: token, p_source: s.name }).catch(() => {}); }
      }
    }
    return json({ off: !out.length, results: out, used });
  } catch (e) { return json({ off: true, error: String((e as Error).message || e).slice(0, 200) }); }
});
