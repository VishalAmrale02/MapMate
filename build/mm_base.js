// ---------- MapMate: base (same client setup as the Hotel Mapping Audit portal) ----------
const cfg = window.MAPMATE_CONFIG || {};
const BUILD = '/*BUILD*/';
let saveN = 0, saveT = null;
function paintSave(state, text) { const e = document.getElementById('savei'); if (!e) return; e.className = 'savei ' + state; e.textContent = text; clearTimeout(saveT); if (state === 'ok') saveT = setTimeout(() => e.classList.add('hidden'), 4000); }
window.addEventListener('offline', () => paintSave('bad', 'Internet lost - nothing can be saved until it is back'));
window.addEventListener('online', () => paintSave('ok', 'Back online'));
const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: false } });
// sign-in only: the verified email comes from Supabase Auth (the same accounts as the audit portal); MapMate then keeps its own long session
const sbAuth = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { storageKey: 'mapmate-login', persistSession: false, detectSessionInUrl: false, autoRefreshToken: false } });
const BUCKET = 'audit-files';
const T = n => n;   // the audit tables MapMate reads (rules and learning) are the live ones, read only
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MIME = { '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
// MapMate answers only Same or Different (the audit's Rejected tab says Error = the same hotel, Not an Error = different hotels)
const L = v => ({ Error: 'Same', 'Not an Error': 'Different', 'Needs Manual Check': 'Not decided by the audit', 'Need Manual Check': 'Not decided by the audit' })[v] || v;
let MODE = 'dup';
try { MODE = localStorage.getItem('mapmateMode') === 'rej' ? 'rej' : 'dup'; } catch (e) {}
let ME = null;   // {email, name, role, used_today, daily_limit, settings, unseen}
const myName = () => ME ? (ME.name || ME.email) : '';
const prettyWho = w => { const s = String(w || ''); return s.includes('@') ? s.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : s; };
const isAdmin = () => !!(ME && ME.role === 'admin');
