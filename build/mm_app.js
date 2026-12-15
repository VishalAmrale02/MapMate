// ---------- MapMate: session, Compare wiring, free check, history and admin pages ----------
const MM_V2DB = { same: 'Same', diff: 'Different', manual: 'Need Manual Check' };
const MM_DB2V = { Same: 'same', Different: 'diff', 'Need Manual Check': 'manual' };
const MM = {
  token: (() => { try { return localStorage.getItem('mapmateToken') || null; } catch (e) { return null; } })(),
  cur: null, reuse: null, force: false, previousOf: null, prev: null, free: null, states: {}, alias: {},
  settings() { const s = (ME && ME.settings) || {}; const n = (k, d) => Number.isFinite(+s[k]) ? +s[k] : d;
    return { wait_start_min: n('wait_start_min', 5), wait_done_min: n('wait_done_min', 15), max_hotels: n('max_hotels', 4), trust_users: n('trust_users', 3) }; },
  maxHotels() { return this.settings().max_hotels; },
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
function mmErr(m) {
  m = String(m || '');
  if (/MAPMATE_SIGNED_OUT/.test(m)) return 'You were signed out. Please sign in again.';
  if (/MAPMATE_NOT_ALLOWED/.test(m)) return 'Only admins can do this.';
  if (/MAPMATE_NOT_FOUND/.test(m)) return 'Not found (it may have been deleted).';
  const x = m.match(/MAPMATE_[A-Z]+: (.*)/); return x ? x[1] : m;
}
async function rpc(fn, args = {}) {
  const { data, error } = await sb.rpc(fn, { p_token: MM.token, ...args });
  if (error) { const m = error.message || String(error); if (/MAPMATE_SIGNED_OUT/.test(m)) signedOut(); throw new Error(mmErr(m)); }
  return data;
}
async function rpcSave(fn, args, okText) {   // writes show Saving… / Saved like the audit portal
  paintSave('saving', 'Saving…');
  try { const d = await rpc(fn, args); paintSave('ok', okText || 'Saved'); return d; }
  catch (e) { paintSave('bad', 'Not saved: ' + e.message); throw e; }
}

// ---------- sign-in: email + 6-digit authenticator-app code (admins also their password) ----------
// First time only: an admin's one-time setup link (#setup=...) -> name (+ admin password) -> scan the QR code once.
// Then MapMate's own long session on this browser (1 year, renewed on every visit). 5 wrong tries = 15 minutes locked (database).
// No emails are sent, so there is no email limit.
let LSTATE = 'sign', MFA_SETUP = null, LINK = null, NEEDPW = false;
const LTXT = {
  sign: ['Sign in to MapMate', 'Type your work email and the 6-digit code from your authenticator app.', 'Sign in'],
  setup: ['Set up your authenticator app', 'Do this once. After that you sign in with the 6-digit code from the app.', 'Finish setup and sign in'],
  setpw: ['Welcome to MapMate', '', 'Continue'],
  forgot: ['Lost your phone or new here?', 'Type your work email. The admins get a request and send you a one-time setup link (it also replaces a lost phone).', 'Ask the admins for a setup link'],
};
function loginStep(st) {
  LSTATE = st; if (st !== 'sign') $('lhelp').classList.add('hidden'); const [t, x, go] = LTXT[st];
  $('loginTitle').textContent = st === 'setpw' && LINK && LINK.kind === 'reset' ? 'Reset your sign-in' : t; $('loginText').textContent = x; $('loginText').classList.toggle('hidden', !x); $('lgo').textContent = go;
  $('lsignBox').classList.toggle('hidden', !['sign', 'forgot'].includes(st)); $('lcodeRow').classList.toggle('hidden', st !== 'sign'); $('lpassRow').classList.toggle('hidden', st !== 'sign' || !NEEDPW);
  $('lsetupBox').classList.toggle('hidden', st !== 'setup'); $('lsetpwBox').classList.toggle('hidden', st !== 'setpw');
  $('lforgot').classList.toggle('hidden', st !== 'sign'); $('lback').classList.toggle('hidden', st === 'sign' || st === 'setup');
  setTimeout(() => ({ sign: !$('lemail').value ? $('lemail') : NEEDPW && !$('lpass').value ? $('lpass') : $('lcode'), setup: $('lscode'), setpw: !$('lnameRow').classList.contains('hidden') ? $('lname') : $('lnp1'), forgot: $('lemail') })[st].focus(), 30);
}
function showLogin(msg, ok) {
  $('login').classList.remove('hidden'); document.body.classList.add('locked');
  try { $('lemail').value = $('lemail').value || localStorage.getItem('mapmateEmail') || ''; } catch (e) {}
  loginStep('sign'); lmsg(msg || '', !ok && !!msg);
}
const lmsg = (t, bad) => { $('lmsg').textContent = t; $('lmsg').className = 'msg' + (t ? bad ? ' bad' : ' ok' : ''); };
// password rule (admins' passwords): at least 8 characters; only a short list of the most common passwords is refused (the database checks again)
const PW_COMMON = ['password', 'password1', 'password123', 'passw0rd', '12345678', '123456789', '1234567890', '87654321', '11111111', '00000000', 'qwerty123', 'qwertyuiop', 'admin123', 'administrator', 'welcome1', 'welcome123', 'iloveyou', 'abc12345', 'abcd1234', 'letmein1', 'mapmate1', 'mapmate123', 'vervotech', 'vervotech1', 'vervotech123'];
const PW_RULES = ['At least 8 characters.'];
function pwProblems(p) {
  p = p || '';
  if (p.length < 8) return ['At least 8 characters'];
  if (PW_COMMON.includes(p.toLowerCase())) return ['not one of the most common passwords (like password or 12345678)'];
  return [];
}
const pwWeak = p => p && p.length >= 8 && (p.length < 10 && (/^[a-z]+$/i.test(p) || /^\d+$/.test(p)) || /^(.)\1+$/.test(p));   // only a gentle warning
const PW_ERR = { too_short: 'The password must be at least 8 characters.', no_upper: 'Add at least 1 capital letter.', no_number: 'Add at least 1 number.', no_symbol: 'Add at least 1 symbol (e.g. ! @ # $ %).', contains_name: 'The password must not contain a word or number from your email or name.', too_common: 'That is one of the most common passwords. Please choose another one.',
  invalid: 'This setup link is not valid. Ask an admin for a new one.', used: 'This setup link was already used. Sign in with your app code, or ask an admin for a new link.', expired: 'This setup link has expired. Ask an admin for a new one.', not_active_user: 'This account is not active. Ask an admin.', name_needed: 'Please type your full name.' };
const lname = () => (LINK && (LINK.name || '')) || $('lname').value.trim();
function paintPwRules() {
  const p = $('lnp1').value, bad = pwProblems(p, LINK && LINK.email, LINK && lname());
  $('lnpRules').innerHTML = `<div class="${!p ? '' : bad.length ? 'no' : 'ok'}">${!p ? '' : bad.length ? '✗ ' : '✓ '}${bad.length && p.length >= 8 ? 'That is one of the most common passwords. Please choose another one.' : 'At least 8 characters.'}</div>${!bad.length && pwWeak(p) ? '<div class="warn">This password is easy to guess. A longer one is safer (you can still use it).</div>' : ''}`;
  const p2 = $('lnp2').value; $('lnpMatch').innerHTML = p2 ? (p2 === p ? '<span style="color:#067647">✓ Passwords match</span>' : '<span style="color:#b42318">✗ Passwords do not match</span>') : '';
}
['lnp1', 'lnp2', 'lname'].forEach(id => $(id).addEventListener('input', paintPwRules));
function showQr(d) {   // QR for Google / Microsoft Authenticator (standard otpauth link, 6 digits, 30 s)
  MFA_SETUP = d; loginStep('setup');
  const uri = `otpauth://totp/${encodeURIComponent('MapMate:' + d.email)}?secret=${d.secret}&issuer=MapMate&digits=6&period=30`;
  $('lsetupKey').textContent = d.secret.match(/.{1,4}/g).join(' '); $('lsetupLink').href = uri; $('lscode').value = '';
  try { const q = qrcode(0, 'M'); q.addData(uri); q.make(); $('lsetupQr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 2 }); }
  catch (e) { $('lsetupQr').innerHTML = '<span class="sub">The QR code could not be shown. Type the key instead.</span>'; }
}
async function openLinkFromUrl() {   // #setup=<one-time token> from an admin
  const m = location.hash.match(/^#setup=([0-9a-f]{64})$/); if (!m) return false;
  try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
  $('login').classList.remove('hidden'); document.body.classList.add('locked');
  const { data, error } = await sb.rpc('mapmate_link_info', { p_link: m[1] });
  if (error || !data || data.status !== 'ok') { showLogin(error ? 'This link could not be checked: ' + error.message : PW_ERR[data && data.status] || 'This link could not be checked. Ask an admin.'); return true; }
  LINK = { ...data, token: m[1] }; $('lemail').value = data.email;
  if (!data.name || data.password) {   // a first step only if there is something to type (name, admin password)
    $('lsetpwHead').innerHTML = `${data.kind === 'invite' ? 'Set up MapMate' : 'Reset your sign-in'} for <b>${esc(data.email)}</b> (${data.role === 'admin' ? 'Admin' : 'User'}).${data.password ? '<br>Admins use a password <b>and</b> the authenticator code. Choose your password; only a scrambled (hashed) copy is kept, nobody can read it.' : ''}${data.app ? '<br>Next: scan a QR code with your authenticator app.' : ''}<br><span class="sub">This link works once.</span>`;
    $('lnameRow').classList.toggle('hidden', !!data.name); $('lnewpw').classList.toggle('hidden', !data.password); $('lnp1').value = ''; $('lnp2').value = ''; paintPwRules(); loginStep('setpw'); lmsg('');
  } else await linkUse();
  return true;
}
window.addEventListener('hashchange', () => openLinkFromUrl());
async function linkUse() {
  const p1 = LINK.password ? $('lnp1').value : null;
  lmsg('Preparing…'); const { data, error } = await sb.rpc('mapmate_link_use', { p_link: LINK.token, p_password: p1, p_name: LINK.name ? null : lname(), p_ua: navigator.userAgent });
  if (error) { loginStep('setpw'); return lmsg(error.message, true); }
  try { localStorage.setItem('mapmateEmail', LINK.email); } catch (e2) {}
  if (data.status === 'mfa_setup') { $('lnp1').value = ''; $('lnp2').value = ''; showQr(data); return lmsg(''); }
  if (data.status === 'ok') { toast('Done. Welcome back to MapMate!'); return signedInWith(data); }
  if (LSTATE !== 'setpw') loginStep('sign');
  lmsg(PW_ERR[data.status] || 'Could not continue (' + data.status + ').', true);
}
function signedInWith(d) {
  MM.token = d.token; try { localStorage.setItem('mapmateToken', d.token); localStorage.setItem('mapmateEmail', d.email); } catch (e) {}
  LINK = null; MFA_SETUP = null; NEEDPW = false; ['lpass', 'lcode', 'lscode', 'lnp1', 'lnp2'].forEach(id => $(id).value = ''); lmsg('');
  $('login').classList.add('hidden'); document.body.classList.remove('locked');
  return boot().then(() => { if (ME && !ME.name) askName(true); });
}
$('lforgot').onclick = () => { loginStep('forgot'); lmsg(''); };
$('lhaveLink').onclick = () => { $('lpasteBox').classList.toggle('hidden'); $('lhowBox').classList.add('hidden'); $('lpaste').focus(); };
$('lhowLink').onclick = () => { $('lhowBox').classList.toggle('hidden'); $('lpasteBox').classList.add('hidden'); };
$('lpasteGo').onclick = () => { const m = $('lpaste').value.trim().match(/#setup=([0-9a-f]{64})\b/);
  if (!m) { lmsg('That is not a MapMate setup link. It ends with #setup= and a long code. Ask your admin for it.', true); return; }
  $('lhelp').classList.add('hidden'); $('lpaste').value = ''; location.hash = 'setup=' + m[1]; };
$('lback').onclick = () => { LINK = null; MFA_SETUP = null; loginStep('sign'); lmsg(''); };
$('loginForm').onsubmit = async e => {
  e.preventDefault();
  const email = $('lemail').value.trim().toLowerCase(), ua = navigator.userAgent, okEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
  $('lgo').disabled = true;
  try {
    if (LSTATE === 'setpw') {
      if (!LINK.name && lname().length < 2) return lmsg('Please type your full name.', true);
      if (LINK.password) { const p1 = $('lnp1').value, bad = pwProblems(p1, LINK.email, lname()); if (bad.length) return lmsg('Password needs: ' + bad.join('; ') + '.', true); if (p1 !== $('lnp2').value) return lmsg('The two passwords are not the same.', true); }
      return await linkUse();
    }
    if (LSTATE === 'setup') {
      const c = $('lscode').value.replace(/\D/g, ''); if (c.length !== 6) return lmsg('Type the 6-digit code shown in the app.', true);
      const { data, error } = await sb.rpc('mapmate_mfa_enable', { p_setup: MFA_SETUP.setup_token, p_code: c, p_ua: ua }); if (error) throw error;
      if (data.status === 'ok') { toast('Your authenticator app is set up. You stay signed in on this browser.'); return signedInWith(data); }
      if (data.status === 'expired') { loginStep('sign'); return lmsg('The QR setup took longer than 10 minutes. Open your setup link again to restart it.', true); }
      $('lscode').value = ''; return lmsg('That code is not right. Use the newest code in the app (and check the time on your phone is automatic).', true);
    }
    if (LSTATE === 'forgot') {
      if (!okEmail) return lmsg('Type your work email.', true);
      await sb.rpc('mapmate_request_reset', { p_email: email });
      loginStep('sign'); return lmsg('Request sent. If this email is on the MapMate list, an admin will check it is you and send you a one-time setup link.', false);
    }
    if (!okEmail) return lmsg('Type your work email.', true);
    const code = $('lcode').value.replace(/\D/g, ''); if (code.length !== 6) return lmsg('Type the 6-digit code from your authenticator app.', true);
    const pw = NEEDPW ? $('lpass').value : null; if (NEEDPW && !pw) return lmsg('Type your admin password.', true);
    lmsg('Checking…'); const { data, error } = await sb.rpc('mapmate_code_login', { p_email: email, p_code: code, p_password: pw, p_ua: ua }); if (error) throw error;
    if (data.status === 'ok') return signedInWith(data);
    if (data.status === 'password_required') { NEEDPW = true; loginStep('sign'); return lmsg('Admin account: type your password too.', false); }
    if (data.status === 'locked') return lmsg(`Too many wrong tries. This account is locked until ${fmtDT(data.until)}. Then try again, or use "Lost your phone or new here?".`, true);
    if (data.status === 'not_set_up') { lmsg('This email is not set up for MapMate yet.', true); $('lhelp').classList.remove('hidden'); return; }
    $('lcode').value = ''; lmsg(data.admin ? 'The password or the code is not right. Use the newest code in the app.' : 'That code is not right. Use the newest code in the app (and check the time on your phone is automatic).', true);
  } catch (err) { lmsg(String(err.message || err), true); }
  finally { $('lgo').disabled = false; }
};
function signedOut() {
  MM.token = null; ME = null; try { localStorage.removeItem('mapmateToken'); } catch (e) {}
  showLogin('You were signed out. Please sign in again.');
}
$('logoutbtn').onclick = async () => {
  if (!await confirmBox('Sign out?', 'To sign in again on this browser you will need the 6-digit code from your authenticator app' + (isAdmin() ? ' and your password.' : '.'), 'Sign out', 'Cancel')) return;
  try { await rpc('mapmate_logout'); } catch (e) {}
  MM.token = null; ME = null; try { localStorage.removeItem('mapmateToken'); } catch (e) {}
  showLogin('');
};
async function askName(first) {
  const n = await modal({ title: first ? 'Welcome to MapMate' : 'My name', body: `<label class="fixrow">Your full name <input type="text" id="mmname" maxlength="80" value="${esc((ME && ME.name) || '')}"></label><div class="sub">Shown in history, corrections and trusted results.</div><div class="msg bad merr"></div>`,
    buttons: [{ label: 'Cancel', cls: 'ghost', value: null }, { label: 'Save', value: m => m.querySelector('#mmname').value.trim(), validate: m => m.querySelector('#mmname').value.trim().length < 2 ? 'Please enter your name.' : '' }] });
  if (!n) return;
  try { await rpcSave('mapmate_set_name', { p_name: n }); ME.name = n; paintMe(); } catch (e) {}
}
async function changePw() {
  const r = await modal({ title: 'Change my password', body: `<div class="fixform"><label class="fixrow">Current password <input type="password" id="cpo" autocomplete="current-password"></label><label class="fixrow">New password <input type="password" id="cpn" autocomplete="new-password"></label><label class="fixrow">New password again <input type="password" id="cpn2" autocomplete="new-password"></label><label class="fixrow">6-digit code from your authenticator app <input type="text" inputmode="numeric" maxlength="6" id="cpc" autocomplete="one-time-code"></label><div class="sub">At least 8 characters.</div><div class="msg bad merr"></div></div>`,
    buttons: [{ label: 'Cancel', cls: 'ghost', value: null }, { label: 'Change password', value: m => ({ o: m.querySelector('#cpo').value, n: m.querySelector('#cpn').value, c: (m.querySelector('#cpc') || {}).value || null }),
      validate: m => { const n = m.querySelector('#cpn').value, bad = pwProblems(n, ME.email, ME.name); return !m.querySelector('#cpo').value ? 'Type your current password.' : bad.length ? 'New password needs: ' + bad.join('; ') + '.' : n !== m.querySelector('#cpn2').value ? 'The two new passwords are not the same.' : ''; } }] });
  if (!r) return;
  let d; try { d = await rpcSave('mapmate_change_password', { p_old: r.o, p_new: r.n, p_code: r.c }); } catch (e) { toast(e.message); return; }
  toast(d.status === 'ok' ? 'Password changed. Other devices were signed out.' : d.status === 'wrong' ? 'The current password or the app code is not right.' : d.status === 'locked' ? 'Too many wrong tries. Try again in 15 minutes.' : (PW_ERR[d.status] || 'Not changed (' + d.status + ').'));
}
$('userchip').onclick = async () => {
  const v = await modal({ title: ME.name || ME.email, body: `<div class="sub">${esc(ME.email)} · ${ME.role === 'admin' ? 'Admin' : 'User'}</div>`, buttons: [{ label: 'Close', cls: 'ghost', value: null }, { label: 'Change my name', cls: isAdmin() ? 'ghost' : '', value: 'name' }].concat(isAdmin() ? [{ label: 'Change my password', value: 'pw' }] : []) });
  if (v === 'name') askName(false); if (v === 'pw') changePw();
};

// ---------- who am I, usage chip, admin menu ----------
async function loadMe() { ME = await rpc('mapmate_me'); paintMe(); return ME; }
function paintMe() {
  if (!ME) return;
  $('profname').textContent = ME.name || ME.email; $('profsub').textContent = ME.role === 'admin' ? 'Admin' : 'User';
  $('profav').textContent = (String(ME.name || ME.email).trim().split(/[\s._@-]+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('') || '?').toUpperCase();
  document.querySelectorAll('[data-admin]').forEach(x => x.classList.toggle('hidden', !isAdmin()));
  $('mmuse').textContent = `Today: ${ME.used_today} of ${ME.daily_limit} full audits`;
  const b = $('trustbadge'); b.textContent = ME.unseen || 0; b.classList.toggle('hidden', !ME.unseen);
}
const mmUse = st => { if (ME && st && st.used_today != null) { ME.used_today = st.used_today + (st.ok ? 1 : 0); ME.daily_limit = st.daily_limit; paintMe(); } };

// ---------- pages ----------
const PAGES = ['compare', 'history', 'allhistory', 'users', 'signins', 'trusted', 'usage', 'feedback', 'settings'];
const ADMIN_PAGES = new Set(['allhistory', 'users', 'signins', 'trusted', 'usage', 'feedback', 'settings']);
function showPage(pg, o = {}) {
  if (!PAGES.includes(pg) || (ADMIN_PAGES.has(pg) && !isAdmin())) pg = 'compare';
  document.body.dataset.page = pg;
  document.querySelectorAll('main > [data-page]').forEach(s => s.classList.toggle('pgoff', s.dataset.page !== pg));
  document.querySelectorAll('[data-navgo]').forEach(b => { b.classList.toggle('on', b.dataset.navgo === pg); b.setAttribute('aria-current', b.dataset.navgo === pg ? 'page' : 'false'); });
  if (!o.fromHistory) { try { const u = new URL(location.href); if (pg === 'compare') u.searchParams.delete('page'); else u.searchParams.set('page', pg); if (u.href !== location.href) history.pushState({ page: pg }, '', u.href); } catch (e) {} }
  window.scrollTo(0, 0);
  if (pg === 'compare') cmpOpen();
  ({ history: () => pgHistory(false), allhistory: () => pgHistory(true), users: pgUsers, signins: pgSignins, trusted: pgTrusted, usage: pgUsage, feedback: pgFeedback, settings: pgSettings })[pg]?.();
}
document.querySelectorAll('[data-navgo]').forEach(b => b.onclick = () => showPage(b.dataset.navgo));
window.addEventListener('popstate', () => { let pg = 'compare'; try { pg = new URL(location.href).searchParams.get('page') || 'compare'; } catch (e) {} showPage(pg, { fromHistory: true }); });
$('snav').addEventListener('click', e => { if (isPhone() && e.target.closest('.ni')) setTimeout(closeMobileNav, 0); });
function paintMode() {
  document.querySelectorAll('.mmmodes [data-mode]').forEach(b => { b.setAttribute('aria-pressed', b.dataset.mode === MODE ? 'true' : 'false'); b.classList.toggle('on', b.dataset.mode === MODE); });
  document.body.classList.toggle('mode-rej', MODE === 'rej');
  if ($('cmpmode')) $('cmpmode').textContent = MODE === 'rej' ? 'Rejected and Add New' : 'Duplicate and Mapping';
}
document.querySelectorAll('.mmmodes [data-mode]').forEach(b => b.onclick = () => { MODE = b.dataset.mode; try { localStorage.setItem('mapmateMode', MODE); } catch (e) {} paintMode(); });
// theme (same toggle as the audit portal)
function paintTheme() { const d = document.documentElement.getAttribute('data-theme') === 'dark'; $('themeIcon').innerHTML = d ? SUN : MOON; $('themeLabel').textContent = d ? 'Light mode' : 'Dark mode'; $('themebtn').setAttribute('aria-pressed', d ? 'true' : 'false'); }
$('themebtn').onclick = () => { const d = document.documentElement.getAttribute('data-theme') !== 'dark'; if (d) document.documentElement.setAttribute('data-theme', 'dark'); else document.documentElement.removeAttribute('data-theme'); try { localStorage.setItem('mapmateTheme', d ? 'dark' : 'light'); } catch (e) {} paintTheme(); };

// ---------- Compare -> the real audit runner (hidden "compare" job, exactly like the audit portal's Compare tab) ----------
function mmPairs(hs) {   // what the database needs to find the same pair again (names / cities / streets in the Compare tab's own spelling)
  return cmpPairs(hs.length).map(([i, j]) => {
    const a = hs[i], b = hs[j], ord = cmpHKey(a) <= cmpHKey(b) ? [a, b] : [b, a];
    return { i, j, key: cmpPKey(a, b), n: ord.map(h => cmpCanon(h.HotelName)), c: ord.map(h => cmpFold(h.CityName)), a: ord.map(h => cmpFold(h.Line1)), names: ord.map(h => h.HotelName) };
  });
}
function cmpAudStop() { clearInterval(CMP_AUD.poll); CMP_AUD.poll = null; }
function cmpAudReset() {   // a new Compare: the earlier audit job keeps running (it is saved in history), only this page stops following it
  cmpAudStop(); MM.reuse = null; MM.free = null; MM.prev = null; MM.cur = null;
  Object.assign(CMP_AUD, { job: null, rows: [], st: { status: 'preparing' }, err: '', poll: null, at: Date.now(), gen: CMP_AUD.gen + 1 });
}
setInterval(() => { const c = document.getElementById('audclk'); if (c && CMP_AUD.st) c.textContent = cmpAudClock(Date.now() - CMP_AUD.at); }, 1000);   // live timer
async function cmpAudStart(R) {
  const gen = CMP_AUD.gen; CMP_AUD.R = R;
  const force = MM.force, previousOf = MM.previousOf; MM.force = false; MM.previousOf = null;
  let st;
  try {
    st = await rpc('mapmate_start', { p_mode: R.mode, p_hotels: R.hs, p_raw: CMP.hotels.slice(0, R.hs.length).map(h => ({ t: h.t, links: h.links })),
      p_pairs: mmPairs(R.hs), p_force: !!force, p_previous_of: previousOf });
  } catch (e) { if (CMP_AUD.gen === gen) { CMP_AUD.st = { status: 'error' }; CMP_AUD.err = e.message; cmpPaint(); mmStartFree('error', gen); } return; }
  if (CMP_AUD.gen !== gen) return;
  if (st.reused) {   // compared before: the saved result at once, no new research
    MM.reuse = st.compare; MM.cur = st.compare; CMP_AUD.st = { status: 'none' };
    CMP_AUD.rows = (st.compare.previous || []).map(x => x && x.row ? x.row : { verdict: x ? x.verdict : 'Need Manual Check', data: {} });
    await mmLoadStates(); cmpPaint(); return;
  }
  mmUse(st);
  MM.cur = { id: st.compare_id, kind: st.ok ? 'audit' : 'free', job_id: st.job_id };
  if (previousOf && (st.previous || []).some(Boolean)) MM.prev = st.previous;
  if (!st.ok) { CMP_AUD.st = { status: 'none' }; cmpPaint(); mmStartFree(st.reason, gen); return; }
  try {
    // coordinates from OpenStreetMap when the quick look already found the hotel itself (approximate); never wait more than 4 s for them
    for (let k = 0; k < 8 && CMP_AUD.gen === gen && !(CMP.web && CMP.web.length === R.hs.length && CMP.web.every(o => !['waiting', 'checking'].includes(o.state))); k++) await sleep(500);
    if (CMP_AUD.gen !== gen) return;
    const now = new Date(), who = (ME && ME.email) || '', rows = [CMP_AUD_COLS];
    const loc = i => { const x = CMP.web && CMP.web.length === R.hs.length && CMP.web[i]; return x && x.loc && x.loc.level === 'hotel' ? x.loc : null; };
    const row = i => { const h = R.hs[i], l = loc(i);
      return [who, now, now, cmpAudMaster(i), cmpAudMaster(i), l ? 'Compare (coordinates approximate, from OpenStreetMap)' : 'Compare', `H${i + 1}`, h.HotelName || '', h.Line1 || '', h.Line2 || '', h.CityName || '', h.StateName || '', '', h.ZipCode || '', '', h.CountryName || '', '', l ? +l.lat.toFixed(6) : null, l ? +l.lon.toFixed(6) : null, h.Phones || '', '', '', ''].map(v => v === '' ? null : v); };
    R.pairs.forEach(p => { rows.push(row(p.i), row(p.j)); });   // one pair = two rows, exactly like an uploaded file
    const ws = XLSX.utils.aoa_to_sheet(rows, { cellDates: true }), wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Compare');
    const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const path = `mapmate/${st.job_id}/compare.xlsx`, names = R.hs.map(h => h.HotelName).join(' vs ');
    const up = await sb.storage.from(BUCKET).upload(path, new Blob([bytes], { type: MIME['.xlsx'] }), { contentType: MIME['.xlsx'], upsert: true });
    if (up.error) throw up.error;
    await rpc('mapmate_queue', { p_compare: st.compare_id, p_path: path, p_names: names });
    if (CMP_AUD.gen !== gen) return;
    CMP_AUD.job = { id: st.job_id }; CMP_AUD.st = { status: 'queued' }; cmpPaint();
    CMP_AUD.poll = setInterval(() => cmpAudPoll(gen), 3000); cmpAudPoll(gen);
  } catch (e) { if (CMP_AUD.gen === gen) { CMP_AUD.st = { status: 'error' }; CMP_AUD.err = String(e.message || e); cmpPaint(); mmStartFree('error', gen); } }
}
async function cmpAudPoll(gen) {
  if (!MM.cur || CMP_AUD.gen !== gen) return;
  let c; try { c = await rpc('mapmate_finish', { p_compare: MM.cur.id }); } catch (e) { return; }
  if (CMP_AUD.gen !== gen) return;
  const job = c.job || {}, js = job.status;
  if (c.status === 'done') {
    cmpAudStop(); MM.cur = c; CMP_AUD.rows = (c.result || []).map(r => ({ verdict: r.verdict, data: r.data || {} })); CMP_AUD.st = { status: 'done' };
    await mmLoadStates(); loadMe().catch(() => {});
  } else if (c.status === 'failed' || js === 'failed' || js === 'cancelled') {
    cmpAudStop(); CMP_AUD.st = { status: 'failed', notes: job.notes || '' }; if (!MM.free) mmStartFree('failed', gen);
  } else {
    CMP_AUD.st = { status: js === 'processing' ? 'processing' : 'queued', notes: job.notes || '' };
    const S = MM.settings(), mins = (Date.now() - CMP_AUD.at) / 60000;
    if (!MM.free && js === 'queued' && mins >= S.wait_start_min) mmStartFree('slow_start', gen);
    else if (!MM.free && mins >= S.wait_done_min) mmStartFree('slow_done', gen);
  }
  const ae = document.activeElement, typing = ae && $('cmpout').contains(ae) && /^(TEXTAREA|INPUT|SELECT)$/.test(ae.tagName);
  if (!typing && CMP.tab !== 'map') cmpPaint();
}
function mmWaitNote() {
  const S = MM.settings();
  return `Compare jobs go first in the audit queue. If it has not started after ${S.wait_start_min} min (or is not finished after ${S.wait_done_min} min), the free check is shown meanwhile and the full result replaces it when ready.`;
}

// ---------- free check (not the full audit): the audit's own rules + OpenStreetMap / Wikidata, in the browser ----------
const MM_WHY = {
  limit: () => `You have used today's ${ME ? ME.daily_limit : ''} full audits. The limit protects the team's plan and resets at midnight (India time).`,
  queue: () => 'Several Compares are already waiting for the audit runner, so this one was not added to the queue.',
  busy: () => 'Your previous Compare is still running. One full audit at a time per person.',
  failed: () => 'The full audit could not run this time.',
  error: () => 'The pair could not be sent to the full audit' + (CMP_AUD.err ? ` (${CMP_AUD.err})` : '') + '.',
  slow_start: () => `The audit runner has not started this Compare after ${MM.settings().wait_start_min} minutes (it may be busy or restarting). It stays in the queue: the full result replaces this when it is ready.`,
  slow_done: () => `The full audit is taking longer than ${MM.settings().wait_done_min} minutes. It keeps running: the full result replaces this when it is ready.`,
};
function mmFreeOf(F) {
  let verdict = MM_V2DB[F.v] || 'Need Manual Check', confidence = F.conf || 'Low', why = F.why || '';
  if (confidence === 'Low') { if (verdict !== 'Need Manual Check') why = `Leaning ${verdict}: ${why}`; verdict = 'Need Manual Check'; }
  if (confidence === 'High' && !['Links', 'Correction'].includes(F.src)) confidence = 'Medium';   // without the booking sites the free check is never fully sure
  return { verdict, confidence, why, source: F.src || 'Rules' };
}
async function mmStartFree(reason, gen) {
  MM.free = { reason, state: 'waiting' }; cmpPaint();
  for (let k = 0; k < 120 && CMP_AUD.gen === gen; k++) { const R = CMP.res; if (R && R.pairs.length && CMP.web && !CMP.running) break; await sleep(500); }   // the quick look's web check, at most 60 s
  if (CMP_AUD.gen !== gen || !MM.free) return;
  const R = CMP.res; if (!R) { MM.free.state = 'none'; cmpPaint(); return; }
  const rows = R.pairs.map(p => mmFreeOf(p.fin || cmpVerdict(p, R)));
  MM.free = { reason, state: 'done', rows };
  try { if (MM.cur && MM.cur.id) await rpc('mapmate_free', { p_compare: MM.cur.id, p_result: rows, p_reason: reason }); } catch (e) {}
  cmpPaint();
}
function mmFreeHtml(R) {
  const F = MM.free, why = (MM_WHY[F.reason] || (() => ''))();
  const head = `<div class="audh"><b>Free check (not the full audit)</b> <span class="sub">${esc(why)}</span></div>`;
  const limits = `<div class="sub mmlim">The free check uses the audit's own name and address rules, your pasted links, saved corrections, OpenStreetMap, Wikidata and Wikipedia. It does <b>not</b> search Booking.com, Expedia or Hotels.com, so it cannot see double listings. Medium or Low means: check it yourself before deciding.</div>`;
  if (F.state !== 'done' && !F.saved) return `<div class="audcard mmfree">${head}<div class="audprog"><span class="spin" aria-hidden="true"></span> Running the free check (rules + open web data)…</div>${limits}</div>`;
  const rows = F.saved ? F.rows : R.pairs.map(p => mmFreeOf(p.fin || cmpVerdict(p, R)));
  return `<div class="audcard mmfree">${head}</div>` + rows.map((x, n) => { const p = R.pairs[n] || { i: 0, j: 1 }; if (!x) return '';
    const vc = x.verdict === 'Different' ? 'v-diff' : x.verdict === 'Same' ? 'v-same' : 'v-unsure';
    return `<div class="pcard audpair mmfree"><div class="ptitle">${R.pairs.length > 1 ? `${p.i + 1} vs ${p.j + 1} · ` : ''}<span class="verd ${vc}">${esc(x.verdict)}</span><span class="conf conf-${esc(String(x.confidence).toLowerCase())}">Confidence: ${esc(x.confidence)}</span> <span class="mmtag">Free check</span>
      <span class="sp"></span><button type="button" class="sm ghost" data-cmpfix="${p.i}-${p.j}" data-mmpair="${n}">✎ Correction</button></div>
      ${mmStateHtml(R, p)}<div class="why">${esc(x.why)}</div>${mmAiHtml(R.hs[p.i], R.hs[p.j], x.verdict, x.confidence)}</div>`; }).join('') + limits;
}
function mmMainHtml(R0) {
  const R = R0.pairs && R0.pairs.length ? R0 : { ...R0, pairs: cmpPairs(R0.hs.length).map(([i, j]) => ({ i, j })) };
  if (MM.reuse) {
    const c = MM.reuse, pv = (c.previous || []).find(Boolean) || {};
    return `<div class="mmban"><div><b>Compared before</b> · saved result from ${esc(fmtDT(pv.at))}${pv.name ? ' by ' + esc(pv.name) : ''}. Shown at once, no plan usage.</div>
      <button type="button" class="sm" data-mmagain>Check again</button></div>` + cmpAudHtml(R, CMP_AUD.rows, { title: 'Saved result', sub: pv.kind === 'audit' || !pv.kind ? 'full audit result' : '', saved: true });
  }
  const st = CMP_AUD.st || {}, done = st.status === 'done' && CMP_AUD.rows.length;
  let h = MM.free && !done ? mmFreeHtml(R) : '';
  const main = st.status === 'none' ? '' : cmpAudHtml(R);
  if (MM.prev) {
    const pv = MM.prev.find(Boolean) || {}, rows = MM.prev.map(x => x && x.row ? x.row : { verdict: x ? x.verdict : '—', data: { reasonShort: x ? '' : 'Not compared before' } });
    h += `<div class="mmside"><div><div class="mmsideh">Earlier result <span class="sub">${esc(fmtDT(pv.at))}${pv.name ? ' · ' + esc(pv.name) : ''}</span></div>${cmpAudHtml(R, rows, { title: 'Earlier result', sub: '', saved: true, noFix: true })}</div>
      <div><div class="mmsideh">New result</div>${main || '<div class="sub">No new full audit (see the free check above).</div>'}</div></div>`;
  } else h += main;
  if (MM.free && done) h += '<div class="sub mmlim">The free check was shown while waiting; this full audit result replaces it.</div>';
  return h;
}
function mmStateHtml(R, p) {
  const k = cmpPKey(R.hs[p.i], R.hs[p.j]), s = MM.states[MM.alias[k] || k]; if (!s) return '';
  const adm = isAdmin() ? ` <button type="button" class="link" data-mmadm="${esc(s.key)}">Change or delete</button>` : '';
  if (s.state === 'admin') return `<div class="mmtrust adm"><b>Admin result: ${esc(s.admin_verdict)}</b> <span class="sub">set by ${esc(s.admin_by || '')} · ${esc(fmtDT(s.admin_at))}</span>${adm}</div>`;
  if (s.state === 'trusted') { const u = (s.trusted_users || []); return `<div class="mmtrust"><b>Trusted result (${u.length} users agree): ${esc(s.trusted_verdict)}</b> <span class="sub">${esc(u.map(x => x.name || prettyWho(x.email)).join(', '))}</span>${adm}</div>`; }
  if (s.state === 'disagree') { const v = s.votes || [], ns = v.filter(x => x.verdict === 'Same').length; return `<div class="mmtrust dis"><b>Users disagree on this pair</b> <span class="sub">${ns} Same · ${v.length - ns} Different · admins have been told</span>${adm}</div>`; }
  return '';
}
function mmPrompt(a, b) {
  const one = h => [h.HotelName, h.Line1, h.Line2, h.CityName, h.StateName, h.ZipCode, h.CountryName].filter(Boolean).join(', ');
  return `Are these two hotels the same property?\nHotel 1: ${one(a)}\nHotel 2: ${one(b)}\nCheck Booking.com, Expedia, Hotels.com, Google Maps and the hotels' own websites. A separate listing for each hotel on the same site (double web) means different hotels; the same listing means the same hotel. Also look for other or former names (also known as) and whether the addresses are the same place.\nAnswer with Same, Different or Need Manual Check, your confidence (High, Medium or Low), a one-line reason, and the proof links.`;
}
function mmAiHtml(a, b, label, conf) {
  if (!a || !b || !(label === 'Need Manual Check' || /^(low|medium)$/i.test(conf || ''))) return '';
  const pr = mmPrompt(a, b), q = encodeURIComponent(pr);
  const g = encodeURIComponent(`"${a.HotelName}" "${b.HotelName}" ${a.CityName || b.CityName || ''}`.trim());
  return `<div class="mmai"><span class="sub">Not sure? Check with AI:</span>
    <a class="sm btn ghost" href="https://claude.ai/new?q=${q}" target="_blank" rel="noopener" data-mmaicp="${esc(pr)}">Open in Claude</a>
    <a class="sm btn ghost" href="https://chatgpt.com/?q=${q}" target="_blank" rel="noopener" data-mmaicp="${esc(pr)}">Open in ChatGPT</a>
    <a class="sm btn ghost" href="https://www.google.com/search?q=${g}" target="_blank" rel="noopener">Google search</a>
    <button type="button" class="sm ghost" data-mmcopy="${esc(pr)}">Copy prompt</button></div>`;
}
function mmWire(root) {
  root.querySelectorAll('[data-mmagain]').forEach(b => b.onclick = () => { const id = MM.reuse && MM.reuse.id; MM.force = true; MM.previousOf = id; cmpRun(undefined, true); });
  root.querySelectorAll('[data-mmcopy]').forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.mmcopy); toast('Prompt copied. Paste it into any AI chat.'); } catch (e) { prompt('Copy the prompt:', b.dataset.mmcopy); } });
  // the AI chat opens with the prompt filled in; it is also copied, in case that site shows an empty box
  root.querySelectorAll('[data-mmaicp]').forEach(a => a.addEventListener('click', () => { try { navigator.clipboard.writeText(a.dataset.mmaicp).then(() => toast('Prompt also copied: if the chat box is empty, paste it there.'), () => {}); } catch (e) {} }));
  root.querySelectorAll('[data-mmadm]').forEach(b => b.onclick = () => mmPairAdmin(b.dataset.mmadm));
}
async function mmLoadStates() {
  const R = CMP.res || CMP_AUD.R; if (!R) return;
  const keys = cmpPairs(R.hs.length).map(([i, j]) => cmpPKey(R.hs[i], R.hs[j]));
  MM.alias = {};
  ((MM.reuse && MM.reuse.previous) || []).forEach((x, n) => { if (x && x.pair_key && keys[n] && x.pair_key !== keys[n]) MM.alias[keys[n]] = x.pair_key; });
  try { const arr = await rpc('mapmate_states', { p_keys: [...new Set([...keys, ...Object.values(MM.alias)])] }); MM.states = {}; (arr || []).forEach(s => { if (s && s.key) MM.states[s.key] = s; }); } catch (e) {}
}

// ---------- corrections: one form per pair (verdict, one reason, optional proof links) ----------
async function mmLoadFb() {
  const rows = await rpc('mapmate_corrections_for', { p_keys: [], p_all: true });
  return (rows || []).map(f => ({ id: f.id, kind: 'match', pair_key: f.pair_key, email: f.email, created_by: f.name || f.email, created_at: f.created_at, edited_at: f.edited_at, edited_by: f.edited_by,
    data: { verdict: MM_DB2V[f.verdict] || 'manual', reason: f.reason || '', links: f.links || [], names: f.names || [] } }));
}
const mmCanEdit = f => isAdmin() || (ME && f.email === ME.email);
async function mmFix(compareId, n, R, src) {
  if (!compareId) { toast('This Compare was not saved, so it cannot take a correction. Press Compare again.'); return; }
  const p = R.pairs[n]; if (!p) return;
  const a = R.hs[p.i], b = R.hs[p.j];
  const nowV = CMP_AUD.rows[n] ? L(CMP_AUD.rows[n].verdict) : MM.free && MM.free.rows && MM.free.rows[n] ? MM.free.rows[n].verdict : p.fin ? MM_V2DB[p.fin.v] : '';
  const r = await modal({ title: `Correction: ${a.HotelName} vs ${b.HotelName}`, body: `<div class="fixform">
      <div class="fixh">Correct result <span class="sub">${nowV ? '(now: ' + esc(nowV) + ')' : ''}</span></div>
      <label class="fixrow"><input type="radio" name="mmv" value="Same"> Same hotel</label>
      <label class="fixrow"><input type="radio" name="mmv" value="Different"> Different hotels</label>
      <label class="fixrow"><input type="radio" name="mmv" value="Need Manual Check"> Need Manual Check</label>
      <label class="f" style="display:block;margin-top:8px">Reason <textarea id="mmr" rows="3" style="width:100%" placeholder="Why (short): e.g. Booking.com has one page for both"></textarea></label>
      ${linkRows('mmlinks', [''])}
      <div class="sub" style="margin-top:6px">Your correction counts toward the trusted result for this pair (3 users agreeing). You can edit or undo it later.</div><div class="msg bad merr"></div></div>`,
    onOpen: m => wireLinks(m),
    buttons: [{ label: 'Cancel', cls: 'ghost', value: null }, { label: 'Save correction', value: m => ({ v: m.querySelector('input[name=mmv]:checked').value, reason: m.querySelector('#mmr').value.trim(), links: readLinks(m, 'mmlinks') }),
      validate: m => !m.querySelector('input[name=mmv]:checked') ? 'Pick the correct result.' : !m.querySelector('#mmr').value.trim() ? 'Please write the reason.' : badLink(m, 'mmlinks') ? 'A proof link is not a valid web address.' : '' }] });
  if (!r) return;
  try { await rpcSave('mapmate_correct', { p_compare: compareId, p_pair: n, p_verdict: r.v, p_reason: r.reason, p_links: r.links }, 'Correction saved'); } catch (e) { toast('Could not save: ' + e.message); return; }
  await mmLoadStates(); await cmpAfterFb('Correction saved.');
}

// ---------- open a saved Compare from history ----------
async function mmOpen(id) {
  let c; try { c = await rpc('mapmate_get', { p_compare: id }); } catch (e) { toast(e.message); return; }
  showPage('compare');
  CMP_AUD.gen++; cmpAudStop(); const gen = CMP_AUD.gen;
  if (CMP.running) { CMP.stop = true; if (CMP.ctl) CMP.ctl.abort(); }
  MODE = c.mode === 'rej' ? 'rej' : 'dup'; paintMode();
  CMP.hotels = (c.raw || []).map(x => ({ t: x.t || '', links: x.links || {} })); if (CMP.hotels.length < 2) CMP.hotels = (c.hotels || []).map(h => ({ t: [h.HotelName, h.Line1, h.CityName, h.CountryName].filter(Boolean).join(', '), links: {} }));
  cmpPaintInputs(); CMP.res = null; CMP.web = null; CMP.tab = 'result';
  const hs = c.hotels || [];
  Object.assign(CMP_AUD, { job: c.job_id ? { id: c.job_id } : null, rows: [], st: { status: 'none' }, err: '', at: Date.parse(c.started_at || c.created_at), R: { hs, mode: c.mode, pairs: cmpPairs(hs.length).map(([i, j]) => ({ i, j })) } });
  MM.cur = c; MM.reuse = null; MM.free = null; MM.prev = null; MM.states = {}; MM.alias = {};
  if (c.kind === 'reused') { MM.reuse = c; CMP_AUD.rows = (c.previous || []).map(x => x && x.row ? x.row : { verdict: x ? x.verdict : 'Need Manual Check', data: {} }); }
  else if (c.status === 'done') { CMP_AUD.rows = (c.result || []).map(r => ({ verdict: r.verdict, data: r.data || {} })); CMP_AUD.st = { status: 'done' }; }
  else if (['queued', 'running'].includes(c.status)) { CMP_AUD.st = { status: 'queued' }; CMP_AUD.poll = setInterval(() => cmpAudPoll(gen), 3000); }
  if (c.free_result) MM.free = { reason: c.reason, state: 'done', saved: true, rows: c.free_result };
  else if (c.status === 'failed') MM.free = { reason: 'failed', state: 'done', saved: true, rows: [] };
  if (c.previous_of && c.previous) MM.prev = c.previous;
  (c.states || []).forEach(s => { if (s && s.key) MM.states[s.key] = s; });
  await mmLoadStates();
  $('cmpout').classList.remove('hidden'); cmpPaint();
  if (CMP_AUD.poll) cmpAudPoll(gen);
  const n = hs.length; if (n >= 2) cmpRun();   // the quick look again (Extra info, map); the saved result above does not change
}

// ---------- history ----------
const H = { q: '', hidden: false, rows: [] };
const mmHow = c => c.kind === 'reused' ? 'Saved result' : c.status === 'failed' ? 'Failed' : ['queued', 'running'].includes(c.status) ? 'Running' : c.kind === 'free' ? 'Free check' : 'Full audit';
const mmVerdChips = vs => (vs || []).map(x => { const v = x.verdict || '?'; return `<span class="verd ${v === 'Different' ? 'v-diff' : v === 'Same' ? 'v-same' : 'v-unsure'}">${esc(v)}</span>`; }).join(' ');
async function pgHistory(all) {
  const box = $(all ? 'allhistBody' : 'histBody');
  box.innerHTML = `<div class="filters"><input type="text" class="hq" placeholder="Search hotel names and cities${all ? ', users' : ''}…" value="${esc(H.q)}"><label class="sub"><input type="checkbox" class="hh" ${H.hidden ? 'checked' : ''}> Show hidden</label></div><div class="hl sub">Loading…</div>`;
  const load = async () => {
    let rows; try { rows = await rpc('mapmate_history', { p_q: H.q, p_hidden: H.hidden, p_all: all, p_limit: 300 }); } catch (e) { box.querySelector('.hl').textContent = e.message; return; }
    // a full audit that finished while nobody had it open: save its result now (the runner does not call MapMate)
    const stale = rows.filter(c => ['queued', 'running'].includes(c.status)).slice(0, 10);
    if (stale.length && !load.again) { load.again = true; await Promise.all(stale.map(c => rpc('mapmate_finish', { p_compare: c.id }).catch(() => null))); return load(); }
    load.again = false;
    box.querySelector('.hl').outerHTML = rows.length ? `<div class="tbl-wrap hl"><table class="mmtbl"><thead><tr><th>Date</th>${all ? '<th>User</th>' : ''}<th>Hotels</th><th>Task</th><th>Result</th><th>How</th><th></th></tr></thead><tbody>${rows.map(c => `<tr class="${c.hidden ? 'mmhid' : ''}">
      <td>${esc(fmtDT(c.created_at))}</td>${all ? `<td>${esc(c.name || c.email)}</td>` : ''}<td>${(c.hotels || []).map((h, k) => `${k + 1}. ${esc(h)} <span class="sub">${esc((c.cities || [])[k] || '')}</span>`).join('<br>')}</td>
      <td>${c.mode === 'rej' ? 'Rejected' : 'Duplicate'}</td><td>${mmVerdChips(c.verdicts)}</td><td>${esc(mmHow(c))}${c.previous_of ? ' <span class="sub">(check again)</span>' : ''}${c.hidden ? ' <span class="sub">· hidden</span>' : ''}</td>
      <td class="mmact"><button class="sm" data-ho="${c.id}">Open</button><button class="sm ghost" data-hh="${c.id}" data-v="${c.hidden ? 0 : 1}">${c.hidden ? 'Unhide' : 'Hide'}</button>${all ? `<button class="sm ghost danger" data-hd="${c.id}">Delete</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="hl sub">${H.q ? 'Nothing matches your search.' : 'No Compares yet.'}</div>`;
    box.querySelectorAll('[data-ho]').forEach(b => b.onclick = () => mmOpen(b.dataset.ho));
    box.querySelectorAll('[data-hh]').forEach(b => b.onclick = async () => { try { await rpcSave('mapmate_hide', { p_compare: b.dataset.hh, p_hidden: b.dataset.v === '1' }); } catch (e) { return; } reload(); });
    box.querySelectorAll('[data-hd]').forEach(b => b.onclick = async () => { if (!await confirmBox('Delete this Compare?', 'It disappears from every history. Votes and trusted results already counted stay.', 'Delete', 'Cancel', true)) return; try { await rpcSave('mapmate_delete', { p_compare: b.dataset.hd }, 'Deleted'); } catch (e) { return; } reload(); });
  };
  const reload = () => { const t = box.querySelector('.hl'); if (t) t.outerHTML = '<div class="hl sub">Loading…</div>'; load(); };
  let tq = null; box.querySelector('.hq').oninput = e => { clearTimeout(tq); tq = setTimeout(() => { H.q = e.target.value.trim(); reload(); }, 300); };
  box.querySelector('.hh').onchange = e => { H.hidden = e.target.checked; reload(); };
  load();
}

// ---------- admin: users & access ----------
function mmSignState(u) {
  const p = [];
  if (u.locked) p.push('<span class="mmpill bad">Locked 15 min</span>');
  p.push(u.app_code ? '<span class="mmpill ok">App set up</span>' : '<span class="mmpill warn">Not set up yet</span>');
  if (u.needs_pw) p.push(u.has_password ? '<span class="mmpill ok">Password set</span>' : '<span class="mmpill warn">No password yet</span>');
  if (u.link_until) p.push(`<span class="mmpill">Link valid until ${esc(fmtDT(u.link_until))}</span>`);
  return p.join(' ');
}
async function mmLinkFor(u, justAdded) {   // one-time setup / reset link, shown once (the audit portal's invitation links)
  const reset = !!u.app_code, adm = u.role === 'admin';
  const opts = await modal({ title: (reset ? 'Reset sign-in for ' : 'Setup link for ') + u.email,
    body: `<div class="mmlinkbox">${justAdded ? '<div class="msg ok">User added.</div>' : ''}<div class="sub">${reset ? 'Use this when they lost or changed their phone' + (adm ? ' or forgot their password' : '') + '. They open the link and set up again.' : 'They open the link, type their name' + (adm ? ', choose their admin password' : '') + ' and scan the QR code with Google or Microsoft Authenticator. Then they stay signed in on that browser.'}</div>
      <label class="fixrow">Link valid for <select id="lkh"><option value="24">24 hours</option><option value="72" selected>3 days</option><option value="168">7 days</option></select></label>
      ${reset ? `<label class="fixrow"><input type="checkbox" id="lkm" checked> New authenticator app (lost or new phone): the old codes stop working now and they are signed out everywhere</label>${adm ? '<label class="fixrow"><input type="checkbox" id="lkp"> New admin password</label>' : ''}` : ''}<div class="msg bad merr"></div></div>`,
    buttons: [{ label: 'Cancel', cls: 'ghost', value: null }, { label: 'Create link', value: m => ({ h: +m.querySelector('#lkh').value, mfa: reset ? !!(m.querySelector('#lkm') || {}).checked : true, pw: !!(m.querySelector('#lkp') || {}).checked }),
      validate: m => reset && !(m.querySelector('#lkm') || {}).checked && !(m.querySelector('#lkp') || {}).checked ? 'Choose what to reset.' : '' }] });
  if (!opts) return;
  let r; try { r = await rpcSave('mapmate_admin_link', { p_email: u.email, p_reset_mfa: opts.mfa, p_hours: opts.h, p_reset_pw: opts.pw }, 'Link created'); } catch (e) { toast(e.message); return; }
  const url = `${location.origin}${location.pathname}#setup=${r.link_token}`;
  await modal({ title: 'Send this link to ' + u.email, body: `<div class="mmlinkbox"><div class="sub">Copy it now: it is shown only once and works once, until ${esc(fmtDT(r.expires_at))} IST. Send it only to this person (Teams chat or email).</div><input type="text" readonly id="lkurl" value="${esc(url)}"><button type="button" class="sm" id="lkcopy">Copy link</button></div>`,
    buttons: [{ label: 'Done', value: true }], onOpen: m => { const i = m.querySelector('#lkurl'); i.select(); m.querySelector('#lkcopy').onclick = () => { navigator.clipboard.writeText(url).then(() => toast('Link copied')).catch(() => { i.select(); document.execCommand('copy'); toast('Link copied'); }); }; } });
  if (document.body.dataset.page === 'users') pgUsers();
}
async function pgUsers() {
  const box = $('usersBody'); box.innerHTML = '<div class="sub">Loading…</div>';
  let us; try { us = await rpc('mapmate_admin_users'); } catch (e) { box.innerHTML = `<div class="msg bad">${esc(e.message)}</div>`; return; }
  box.innerHTML = `<form class="filters mmadd" id="uadd"><input type="email" id="uemail" placeholder="name@vervotech.com" required><input type="text" id="uname" placeholder="Full name"><select id="urole"><option value="user">User</option><option value="admin">Admin</option></select><button class="sm" type="submit">Add user</button></form>
    <div class="tbl-wrap"><table class="mmtbl"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Sign-in</th><th>Compares</th><th>Today</th><th>Last sign-in</th><th></th></tr></thead><tbody>${us.map(u => `<tr class="${u.status === 'blocked' ? 'mmhid' : ''}">
      <td>${esc(u.name || '')}</td><td>${esc(u.email)}</td><td>${u.role === 'admin' ? '<b>Admin</b>' : 'User'}</td><td>${u.status === 'blocked' ? '<span class="mis">Blocked</span>' : 'Active'}${u.sessions ? ` <span class="sub">· ${u.sessions} device${u.sessions > 1 ? 's' : ''}</span>` : ''}</td>
      <td>${mmSignState(u)}</td>
      <td>${u.compares}</td><td>${u.today}</td><td>${u.last_login ? esc(fmtDT(u.last_login)) : '<span class="sub">never</span>'}</td>
      <td class="mmact">${u.status === 'active' && !(u.email === ME.email && u.app_code) ? `<button class="sm ghost" data-ul="${esc(u.email)}">${u.app_code ? 'Reset sign-in' : 'Setup link'}</button>` : ''}${u.email === ME.email ? '<span class="sub">you</span>' : `<button class="sm ghost" data-ur="${esc(u.email)}" data-v="${u.role === 'admin' ? 'user' : 'admin'}">${u.role === 'admin' ? 'Make user' : 'Make admin'}</button><button class="sm ghost" data-us="${esc(u.email)}" data-v="${u.status === 'blocked' ? 'active' : 'blocked'}">${u.status === 'blocked' ? 'Unblock' : 'Block'}</button><button class="sm ghost danger" data-ux="${esc(u.email)}">Remove</button>`}</td></tr>`).join('')}</tbody></table></div>
    <div class="sub" style="margin-top:8px">Adding someone gives you a one-time setup link to send them (Teams or email). They open it and scan a QR code with Google or Microsoft Authenticator (admins also choose a password), then sign in with email + the 6-digit app code and stay signed in on that browser. Use "Reset sign-in" when someone loses their phone. Blocking or removing someone signs them out on every device at once.</div>`;
  box.querySelectorAll('[data-ul]').forEach(b => b.onclick = () => { const u = us.find(x => x.email === b.dataset.ul); mmLinkFor(u); });
  const set = async (email, patch, ok) => { const u = us.find(x => x.email === email); try { await rpcSave('mapmate_admin_user_set', { p_email: email, p_name: u ? u.name : '', p_role: patch.role || u.role, p_status: patch.status || u.status }, ok); } catch (e) { toast(e.message); return; } pgUsers(); };
  box.querySelectorAll('[data-ur]').forEach(b => b.onclick = async () => { if (await confirmBox('Change role?', `${esc(b.dataset.ur)} becomes ${b.dataset.v === 'admin' ? 'an admin (sees everything and can change settings)' : 'a normal user'}.`, 'Change', 'Cancel')) set(b.dataset.ur, { role: b.dataset.v }, 'Role changed'); });
  box.querySelectorAll('[data-us]').forEach(b => b.onclick = async () => { if (b.dataset.v === 'active' || await confirmBox('Block this user?', `${esc(b.dataset.us)} is signed out now and cannot sign in until unblocked.`, 'Block', 'Cancel', true)) set(b.dataset.us, { status: b.dataset.v }, b.dataset.v === 'active' ? 'Unblocked' : 'Blocked'); });
  box.querySelectorAll('[data-ux]').forEach(b => b.onclick = async () => { if (await confirmBox('Remove this user?', `${esc(b.dataset.ux)} is signed out and removed from MapMate. Their history stays.`, 'Remove', 'Cancel', true)) set(b.dataset.ux, { status: 'removed' }, 'Removed'); });
  $('uadd').onsubmit = async e => { e.preventDefault(); const email = $('uemail').value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('Enter a valid email.'); return; }
    try { await rpcSave('mapmate_admin_user_set', { p_email: email, p_name: $('uname').value.trim(), p_role: $('urole').value, p_status: 'active' }, 'User added'); } catch (er) { toast(er.message); return; }
    await pgUsers(); mmLinkFor({ email, has_password: false, role: $('urole') ? $('urole').value : 'user' }, true); };
}
// ---------- admin: sign-ins ----------
async function pgSignins() {
  const box = $('signinsBody'); box.innerHTML = '<div class="sub">Loading…</div>';
  let ss; try { ss = await rpc('mapmate_admin_sessions'); } catch (e) { box.innerHTML = `<div class="msg bad">${esc(e.message)}</div>`; return; }
  const dev = ua => { ua = String(ua || ''); const b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser'; const o = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone / iPad' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : ''; return `${b}${o ? ' on ' + o : ''}`; };
  box.innerHTML = ss.length ? `<div class="tbl-wrap"><table class="mmtbl"><thead><tr><th>Signed in</th><th>User</th><th>Device</th><th>Last seen</th><th>Status</th><th></th></tr></thead><tbody>${ss.map(s => `<tr class="${s.active ? '' : 'mmhid'}">
    <td>${esc(fmtDT(s.created_at))}</td><td>${esc(s.name || s.email)}<br><span class="sub">${esc(s.email)}</span></td><td>${esc(dev(s.user_agent))}</td><td>${esc(fmtDT(s.last_seen))}</td>
    <td>${s.active ? `Active <span class="sub">until ${esc(fmtDate(s.expires_at))}</span>` : `Ended <span class="sub">${esc(fmtDT(s.ended_at || s.expires_at))}${s.ended_by ? ' · ' + esc(s.ended_by) : ''}</span>`}</td>
    <td>${s.active ? (s.this ? '<span class="sub">this device</span>' : `<button class="sm ghost" data-se="${s.id}">End session</button>`) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="sub">No sign-ins yet.</div>';
  box.querySelectorAll('[data-se]').forEach(b => b.onclick = async () => { if (!await confirmBox('End this session?', 'That device is signed out at its next action.', 'End session', 'Cancel')) return; try { await rpcSave('mapmate_admin_end_session', { p_id: b.dataset.se }, 'Session ended'); } catch (e) { return; } pgSignins(); });
}
// ---------- admin: settings ----------
const MM_SET = [
  ['daily_limit', 'Daily full audits per user', 'Full audits one user can run per day (India time). After that, Compare gives the free check.'],
  ['admin_daily_limit', 'Daily full audits per admin', 'The same limit for admins.'],
  ['queue_limit', 'Queue limit', 'At most this many MapMate Compares waiting for the runner at once. More than that get the free check.'],
  ['per_user_running', 'Running at once per user', 'Full audits one person can have running at the same time.'],
  ['wait_start_min', 'Wait before the free check (not started), minutes', 'If the runner has not started a Compare after this, the free check is shown meanwhile.'],
  ['wait_done_min', 'Wait before the free check (not finished), minutes', 'If a Compare is not finished after this, the free check is shown meanwhile.'],
  ['max_hotels', 'Hotels per Compare (2 to 4)', 'The audit runner takes up to 4 hotels in one job.'],
  ['trust_users', 'Users needed for a trusted result', 'Different users who must agree.'],
  ['trust_ratio', 'Agreement ratio', 'The agreeing side must outnumber the other side by at least this much (3 = 3 to 1).'],
  ['session_days', 'Stay signed in (days)', 'A session ends after this many days without a visit.']];
async function pgSettings() {
  const box = $('settingsBody'); await loadMe().catch(() => {}); const s = (ME && ME.settings) || {};
  box.innerHTML = `<div class="mmset">${MM_SET.map(([k, t, d]) => `<label class="mmsetrow"><span><b>${esc(t)}</b><br><span class="sub">${esc(d)}</span></span><input type="number" min="0" step="1" data-sk="${k}" value="${esc(s[k] ?? '')}"><button class="sm" data-ss="${k}">Save</button></label>`).join('')}</div>`;
  box.querySelectorAll('[data-ss]').forEach(b => b.onclick = async e => { e.preventDefault(); const k = b.dataset.ss, v = +box.querySelector(`[data-sk="${k}"]`).value;
    try { await rpcSave('mapmate_admin_setting', { p_key: k, p_value: v }, 'Setting saved'); } catch (er) { toast(er.message); return; } loadMe().catch(() => {}); });
}
// ---------- admin: trusted results & notifications ----------
async function mmPairAdmin(key) {
  const v = await modal({ title: 'Change or delete the result', body: `<div class="fixform"><div class="sub">${esc(key)}</div>
      <label class="fixrow"><input type="radio" name="pav" value="Same"> Confirm: Same hotel</label><label class="fixrow"><input type="radio" name="pav" value="Different"> Confirm: Different hotels</label><label class="fixrow"><input type="radio" name="pav" value="Need Manual Check"> Confirm: Need Manual Check</label>
      <label class="fixrow"><input type="radio" name="pav" value="__del"> Delete the trusted / admin result (votes before now no longer count; trust starts again)</label><div class="msg bad merr"></div></div>`,
    buttons: [{ label: 'Cancel', cls: 'ghost', value: null }, { label: 'Save', value: m => m.querySelector('input[name=pav]:checked').value, validate: m => m.querySelector('input[name=pav]:checked') ? '' : 'Pick one.' }] });
  if (!v) return;
  try { await rpcSave('mapmate_admin_pair_set', { p_key: key, p_verdict: v === '__del' ? null : v }, v === '__del' ? 'Deleted' : 'Result set'); } catch (e) { toast(e.message); return; }
  await mmLoadStates(); if (document.body.dataset.page === 'trusted') pgTrusted(); else cmpPaint();
}
const MM_NK = { trusted: 'New trusted result', challenged: 'Trusted result challenged', disagree: 'Users disagree', reset_request: 'Password reset request' };
async function pgTrusted(state) {
  const box = $('trustedBody'); box.innerHTML = '<div class="sub">Loading…</div>'; state = state || box.dataset.state || '';
  let ns, ps; try { [ns, ps] = await Promise.all([rpc('mapmate_admin_notifications', { p_mark_seen: true }), rpc('mapmate_admin_pairs', { p_state: state })]); } catch (e) { box.innerHTML = `<div class="msg bad">${esc(e.message)}</div>`; return; }
  box.dataset.state = state; if (ME) { ME.unseen = 0; paintMe(); }
  const names = x => esc(((x && x.names) || []).filter(Boolean).join(' vs '));
  box.innerHTML = `<h3 class="mmh3">Notifications</h3>${ns.length ? `<ul class="fblist">${ns.slice(0, 50).map(n => `<li${n.seen ? '' : ' class="fbnew"'}>${n.seen ? '' : '<span class="newtag">New</span> '}<b>${esc(MM_NK[n.kind] || n.kind)}</b>: ${names(n.data)} ${n.data.verdict ? '· <b>' + esc(n.data.verdict) + '</b>' : ''} <span class="sub">${n.kind === 'disagree' ? `${n.data.same} Same / ${n.data.different} Different` : `${n.data.agree || 0} agree / ${n.data.disagree || 0} disagree`}${n.data.by ? ' · by ' + esc(prettyWho(n.data.by)) : ''} · ${esc(fmtDT(n.created_at))}</span> <button class="link" data-pa="${esc(n.pair_key)}">Change or delete</button></li>`).join('')}</ul>` : '<div class="sub">No notifications yet.</div>'}
    <h3 class="mmh3">Pairs</h3><div class="filters">${[['', 'All'], ['trusted', 'Trusted'], ['disagree', 'Users disagree'], ['admin', 'Set by an admin']].map(([k, t]) => `<button class="sm ${k === state ? '' : 'ghost'}" data-pst="${k}">${t}</button>`).join('')}</div>
    ${ps.length ? `<div class="tbl-wrap"><table class="mmtbl"><thead><tr><th>Hotels</th><th>State</th><th>Votes</th><th>Updated</th><th></th></tr></thead><tbody>${ps.map(p => { const v = p.votes || [], ns2 = v.filter(x => x.verdict === 'Same').length;
      return `<tr><td>${names(p)}</td><td>${p.state === 'trusted' ? `<b>Trusted: ${esc(p.trusted_verdict)}</b>` : p.state === 'admin' ? `<b>Admin: ${esc(p.admin_verdict)}</b> <span class="sub">${esc(p.admin_by || '')}</span>` : p.state === 'disagree' ? '<span class="mis">Users disagree</span>' : esc(p.state)}</td>
      <td>${ns2} Same · ${v.length - ns2} Different<br><span class="sub">${esc(v.map(x => `${x.name}: ${x.verdict}`).join(', '))}</span></td><td>${esc(fmtDT(p.updated_at))}</td><td><button class="sm ghost" data-pa="${esc(p.key)}">Change or delete</button></td></tr>`; }).join('')}</tbody></table></div>` : '<div class="sub">No pairs here yet.</div>'}
    <details class="mmrules"><summary>How trusted results work</summary><ul>
      <li>Each user has one vote per pair: their latest full audit result or their correction, whichever is newer. Need Manual Check and free checks never count.</li>
      <li>A pair becomes trusted when at least ${esc((ME.settings || {}).trust_users || 3)} different users agree and they outnumber the others ${esc((ME.settings || {}).trust_ratio || 3)} to 1. Admins are told.</li>
      <li>If users split without reaching that, the pair is marked "Users disagree" and admins are told. If someone disagrees with a trusted result, it stays trusted but admins are told it was challenged.</li>
      <li>An admin result overrides everything and is not changed by votes. Deleting a trusted or admin result starts the count again from that moment.</li>
      <li>The same pair is found again even with small spelling differences (very similar names in the same cities), in either order.</li></ul></details>`;
  box.querySelectorAll('[data-pa]').forEach(b => b.onclick = () => mmPairAdmin(b.dataset.pa));
  box.querySelectorAll('[data-pst]').forEach(b => b.onclick = () => pgTrusted(b.dataset.pst || ' ').then(() => {}));
}
// ---------- admin: usage ----------
async function pgUsage(days) {
  const box = $('usageBody'); days = days || +box.dataset.days || 7; box.dataset.days = days; box.innerHTML = '<div class="sub">Loading…</div>';
  let u; try { u = await rpc('mapmate_admin_usage', { p_days: days }); } catch (e) { box.innerHTML = `<div class="msg bad">${esc(e.message)}</div>`; return; }
  const t = u.totals || {}, R2 = { limit: 'Daily limit reached', queue: 'Queue full', busy: 'Already running', failed: 'Audit failed', error: 'Could not send', slow_start: 'Runner slow to start', slow_done: 'Audit too slow' };
  box.innerHTML = `<div class="filters">${[[1, 'Today'], [7, 'Last 7 days'], [30, 'Last 30 days']].map(([d, l]) => `<button class="sm ${d === days ? '' : 'ghost'}" data-ud="${d}">${l}</button>`).join('')}</div>
    <div class="mmtiles">${[['Compares', t.all], ['Full audits', t.audit], ['Free checks', t.free], ['Saved results reused', t.reused], ['Pairs', t.pairs]].map(([l, n]) => `<div class="mmtile"><b>${n || 0}</b><span>${l}</span></div>`).join('')}</div>
    <h3 class="mmh3">By user</h3>${(u.by_user || []).length ? `<div class="tbl-wrap"><table class="mmtbl"><thead><tr><th>User</th><th>Compares</th><th>Full audits</th><th>Free checks</th><th>Reused</th></tr></thead><tbody>${u.by_user.map(x => `<tr><td>${esc(x.name || x.email)}</td><td>${x.all_n}</td><td>${x.audit}</td><td>${x.free}</td><td>${x.reused}</td></tr>`).join('')}</tbody></table></div>` : '<div class="sub">No Compares in this period.</div>'}
    <h3 class="mmh3">Why the free check was used</h3>${Object.keys(u.by_reason || {}).length ? `<ul>${Object.entries(u.by_reason).map(([k, n]) => `<li>${esc(R2[k] || k)}: <b>${n}</b></li>`).join('')}</ul>` : '<div class="sub">Not used in this period.</div>'}`;
  box.querySelectorAll('[data-ud]').forEach(b => b.onclick = () => pgUsage(+b.dataset.ud));
}
// ---------- feedback ----------
async function pgFeedback() {
  const box = $('feedbackBody'); box.innerHTML = '<div class="sub">Loading…</div>';
  let fs; try { fs = await rpc('mapmate_admin_feedback'); } catch (e) { box.innerHTML = `<div class="msg bad">${esc(e.message)}</div>`; return; }
  box.innerHTML = fs.length ? `<ul class="fblist">${fs.map(f => `<li class="${f.done_at ? 'mmhid' : ''}"><b>${esc(f.name || f.email)}</b> <span class="sub">${esc(fmtDT(f.created_at))}</span>${f.compare_id ? ` <button class="link" data-fo="${f.compare_id}">open the Compare</button>` : ''}<div style="white-space:pre-wrap;margin:4px 0">${esc(f.text)}</div><button class="sm ghost" data-fd="${f.id}" data-v="${f.done_at ? 0 : 1}">${f.done_at ? 'Mark as open' : 'Mark as done'}</button></li>`).join('')}</ul>` : '<div class="sub">No feedback yet.</div>';
  const open = fs.filter(f => !f.done_at).length; $('fbbadge').textContent = open; $('fbbadge').classList.toggle('hidden', !open);
  box.querySelectorAll('[data-fd]').forEach(b => b.onclick = async () => { try { await rpcSave('mapmate_admin_feedback_done', { p_id: +b.dataset.fd, p_done: b.dataset.v === '1' }); } catch (e) { return; } pgFeedback(); });
  box.querySelectorAll('[data-fo]').forEach(b => b.onclick = () => mmOpen(b.dataset.fo));
}
$('sendfb').onclick = async () => {
  const t = await modal({ title: 'Send feedback', body: `<div class="sub" style="margin-bottom:6px">Something wrong, missing or confusing? The admins read every message.${MM.cur && MM.cur.id ? ' Your current Compare is attached.' : ''}</div><textarea id="fbt" rows="5" style="width:100%"></textarea><div class="msg bad merr"></div>`,
    buttons: [{ label: 'Cancel', cls: 'ghost', value: null }, { label: 'Send', value: m => m.querySelector('#fbt').value.trim(), validate: m => m.querySelector('#fbt').value.trim() ? '' : 'Please write your feedback.' }] });
  if (!t) return;
  try { await rpcSave('mapmate_feedback_send', { p_text: t, p_compare: MM.cur && MM.cur.id ? MM.cur.id : null }, 'Feedback sent'); toast('Thank you. The admins will see it.'); } catch (e) { toast(e.message); }
};

// ---------- start ----------
async function boot() {
  if (await openLinkFromUrl()) return;
  if (!MM.token) { showLogin(''); return; }
  try { await loadMe(); } catch (e) { if (!MM.token) return; $('cmpeng').textContent = 'Could not reach the database: ' + e.message; return; }
  $('login').classList.add('hidden'); document.body.classList.remove('locked');
  let pg = 'compare'; try { pg = new URL(location.href).searchParams.get('page') || 'compare'; } catch (e) {}
  showPage(pg, { fromHistory: true });
  if (isAdmin()) rpc('mapmate_admin_feedback').then(fs => { const n = fs.filter(f => !f.done_at).length; $('fbbadge').textContent = n; $('fbbadge').classList.toggle('hidden', !n); }).catch(() => {});
}
try { setNav(localStorage.getItem('mapmateNav') !== '0' && !isPhone()); } catch (e) {}
paintTheme(); paintMode();
boot();
