const MM_FULL_AUDIT = false;   // the full audit (audit runner, Claude research agents) is OFF: Compare never uses the team's Claude plan
// ---------- MapMate: session, Compare wiring, free check, history and admin pages ----------
const MM_V2DB = { same: 'Same', diff: 'Different', manual: 'Different' };
const MM_DB2V = { Same: 'same', Different: 'diff', 'Need Manual Check': 'diff' };
const MM = {
  token: (() => { try { return localStorage.getItem('mapmateToken') || null; } catch (e) { return null; } })(),
  cur: null, reuse: null, force: false, previousOf: null, prev: null, free: null, states: {}, alias: {},
  settings() { const s = (ME && ME.settings) || {}; const n = (k, d) => Number.isFinite(+s[k]) ? +s[k] : d;
    return { wait_start_min: n('wait_start_min', 5), wait_done_min: n('wait_done_min', 15), max_hotels: Math.min(10, n('max_hotels', 4)), trust_users: n('trust_users', 3) }; },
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

// ---------- sign-in: email -> Proceed -> (first time) QR + first app code -> own password; (next times) password OR app code (admins: both) ----------
// Company emails (allowed domains, a setting) set themselves up; an optional team join code (a setting) is asked for new people; only while not set up yet; a QR code keeps its key until it is confirmed or 20 minutes pass (supabase/025);
// 15 wrong codes or passwords from one network address = a 15 minute wait (never a lock); admins are told about every first-time setup (one-click Reset / Block).
// Then MapMate's own session on this browser (1 year, renewed on every visit). No emails are sent.
// Reset (supabase/023): email -> proof (users: password OR old app code; admins: both; or a one-time code from an admin) -> new QR + code -> new password.
// The reset never says whether an email exists or belongs to an admin: same screen and same answer for every email (supabase/024).
let LSTATE = 'email', LADMIN = false, LMETH = 'pw', MFA_SETUP = null, PWSET = null, LEMAIL = '', LNAME = '', LINK = null, RESET = false, LPROOF = 'both';
const LTXT = {
  email: ['Sign in to MapMate', 'Type your work email and press Proceed.', 'Proceed'],
  signin: ['Welcome back', 'Sign in with your password or with the 6-digit code from your authenticator app.', 'Sign in'],
  setup: ['Set up MapMate on your phone', 'First time only. Add MapMate to your authenticator app.', 'Confirm code'],
  setcode: ['Finish your setup', 'Type the 6-digit code from your authenticator app, then choose your password.', 'Confirm code'],
  setpw: ['Choose your password', 'Last step. Next time you sign in with this password or the code from your authenticator app.', 'Save and sign in'],
  forgot: ['Get a new QR code', 'For a lost or broken authenticator, a new phone or a forgotten password. Type your work email first.', 'Next'],
  prove: ['Show it is you', '', 'Show my new QR code'],
};
function loginStep(st) {
  LSTATE = st; const [t, x, go] = LTXT[st];
  $('loginTitle').textContent = t; $('loginText').textContent = x; $('lgo').textContent = go;
  const who = ['signin', 'setup', 'setcode', 'setpw', 'prove'].includes(st);
  if (['email', 'signin', 'forgot', 'prove', 'setcode'].includes(st)) RESET = false;
  if (RESET && st === 'setup') { $('loginTitle').textContent = 'Scan your new QR code'; $('loginText').textContent = 'Your old sign-in keeps working until you finish the last step.'; }
  if (RESET && st === 'setpw') { $('loginTitle').textContent = 'Choose your new password'; $('loginText').textContent = 'Last step. You are then signed out on all other devices.'; }
  const pr = st === 'prove' ? LPROOF : '';
  $('lprove').classList.toggle('hidden', !pr); $('lrcRow').classList.toggle('hidden', pr !== 'rc'); $('laskadm').classList.toggle('hidden', !pr);
  if (pr) {
    $('lprove').innerHTML = [['both', 'Password or old app'], ['rc', 'Admin code']].map(([k, l]) => `<button type="button" data-lp="${k}" aria-pressed="${k === pr}">${l}</button>`).join('');
    $('lprove').querySelectorAll('[data-lp]').forEach(b => b.onclick = () => { LPROOF = b.dataset.lp; loginStep('prove'); lmsg(''); });
    $('loginText').textContent = { both: 'Type your password, or the MapMate code from your old authenticator app. Admins must fill in both.', rc: 'Ask another MapMate admin for a reset code and type it here. It works once, for 24 hours.' }[pr];
  }
  $('lemailRow').classList.toggle('hidden', who); $('lwho').classList.toggle('hidden', !who); $('lwhoEmail').textContent = LEMAIL;
  if (st === 'signin') $('loginText').textContent = LADMIN ? 'Admins sign in with the password and the 6-digit code from the authenticator app.' : 'Sign in with your password or with the 6-digit code from your authenticator app.';
  const meth = st === 'signin' && !LADMIN; $('lmeth').classList.toggle('hidden', !meth);
  $('lmeth').querySelectorAll('[data-lm]').forEach(b => b.setAttribute('aria-pressed', b.dataset.lm === LMETH ? 'true' : 'false'));
  $('lpassRow').classList.toggle('hidden', pr ? pr !== 'both' : st !== 'signin' || (meth && LMETH !== 'pw')); $('lcodeRow').classList.toggle('hidden', !(st === 'setcode' || pr === 'both' || (st === 'signin' && (!meth || LMETH === 'code'))));
  if (st !== 'email') $('ljoinRow').classList.add('hidden');
  $('lsetupBox').classList.toggle('hidden', st !== 'setup'); $('lsetpwBox').classList.toggle('hidden', st !== 'setpw');
  $('lsteps').classList.toggle('hidden', !['setup', 'setcode', 'setpw'].includes(st));
  $('lsteps').querySelectorAll('span').forEach(x => x.classList.toggle('on', +x.dataset.s === (st === 'setpw' ? 2 : 1)));
  $('lforgot').classList.toggle('hidden', !['email', 'signin'].includes(st)); $('lforgotT').textContent = st === 'signin' ? 'Show new QR code' : 'Lost or broken authenticator? Get a new QR code';
  $('lqrhint').classList.toggle('hidden', st !== 'signin'); $('lqrhint').textContent = LADMIN ? 'New phone or lost authenticator? Admins need a code from another admin.' : 'New phone or lost authenticator? Type your password above, then press Show new QR code.'; $('lback').classList.toggle('hidden', !['forgot', 'prove'].includes(st));
  setTimeout(() => ({ email: $('lemail'), signin: LADMIN || LMETH === 'pw' ? $('lpass') : $('lcode'), setup: $('lscode'), setcode: $('lcode'), setpw: !$('lnameRow').classList.contains('hidden') ? $('lname') : $('lnp1'), forgot: $('lemail'), prove: pr === 'rc' ? $('lrc') : $('lpass') })[st].focus(), 30);
}
function showLogin(msg, ok) {
  $('login').classList.remove('hidden'); document.body.classList.add('locked');
  try { $('lemail').value = $('lemail').value || localStorage.getItem('mapmateEmail') || ''; } catch (e) {}
  loginStep('email'); lmsg(msg || '', !ok && !!msg);
  const p = pendGet(); if (p && !MM.token) resumeQr(p).catch(() => {});
}
// the QR code on this tab: only its token is kept, so a refresh or a second click shows the SAME QR code again
const pendSet = d => { try { d ? sessionStorage.setItem('mapmateSetup', JSON.stringify({ t: d.setup_token, e: d.email, r: RESET })) : sessionStorage.removeItem('mapmateSetup'); } catch (e) {} };
const pendGet = () => { try { return JSON.parse(sessionStorage.getItem('mapmateSetup')) || null; } catch (e) { return null; } };
async function resumeQr(p) {   // true = the same QR code (or the password step after it) is on the page again
  const { data, error } = await sb.rpc('mapmate_setup_resume', { p_setup: p.t });
  if (error) return false;
  if (data.status !== 'setup' && data.status !== 'confirmed') { pendSet(null); return false; }
  LEMAIL = data.email; LNAME = data.reset ? data.name || data.email : data.name || ''; RESET = !!data.reset;
  if (data.status === 'confirmed') { MFA_SETUP = data; toPassword(data.setup_token); } else { showQr(data); lmsg('This is the same QR code as before. If you already scanned it, just type the code.', false); }
  return true;
}
const lmsg = (t, bad) => { $('lmsg').textContent = t; $('lmsg').className = 'msg' + (t ? bad ? ' bad' : ' ok' : ''); };
// password rule: at least 8 characters; only a short list of the most common passwords is refused (the database checks again)
const PW_COMMON = ['password', 'password1', 'password123', 'passw0rd', '12345678', '123456789', '1234567890', '87654321', '11111111', '00000000', 'qwerty123', 'qwertyuiop', 'admin123', 'administrator', 'welcome1', 'welcome123', 'iloveyou', 'abc12345', 'abcd1234', 'letmein1', 'mapmate1', 'mapmate123', 'vervotech', 'vervotech1', 'vervotech123'];
function pwProblems(p) {
  p = p || '';
  if (p.length < 8) return ['At least 8 characters'];
  if (PW_COMMON.includes(p.toLowerCase())) return ['not one of the most common passwords (like password or 12345678)'];
  return [];
}
const pwWeak = p => p && p.length >= 8 && (p.length < 10 && (/^[a-z]+$/i.test(p) || /^\d+$/.test(p)) || /^(.)\1+$/.test(p));   // only a gentle warning
const PW_ERR = { too_short: 'The password must be at least 8 characters.', too_common: 'That is one of the most common passwords. Please choose another one.',
  invalid: 'This setup link is not valid. Sign in with your email instead.', used: 'This setup link was already used. Sign in with your email instead.', expired: 'This setup link has expired. Sign in with your email instead.', not_active_user: 'This account is not active. Ask an admin.' };
function paintPwRules() {
  const p = $('lnp1').value, bad = pwProblems(p);
  $('lnpRules').innerHTML = `<div class="${!p ? '' : bad.length ? 'no' : 'ok'}">${!p ? '' : bad.length ? '✗ ' : '✓ '}${bad.length && p.length >= 8 ? 'That is one of the most common passwords. Please choose another one.' : 'At least 8 characters.'}</div>${!bad.length && pwWeak(p) ? '<div class="warn">This password is easy to guess. A longer one is safer (you can still use it).</div>' : ''}`;
  const p2 = $('lnp2').value; $('lnpMatch').innerHTML = p2 ? (p2 === p ? '<span style="color:#067647">✓ Passwords match</span>' : '<span style="color:#b42318">✗ Passwords do not match</span>') : '';
}
['lnp1', 'lnp2'].forEach(id => $(id).addEventListener('input', paintPwRules));
function showQr(d) {   // standard authenticator QR (TOTP: 6 digits, 30 s): shows as "MapMate" with the email in Microsoft / Google Authenticator
  MFA_SETUP = d; pendSet(d); loginStep('setup'); $('lsetupWho').textContent = d.email;
  const uri = `otpauth://totp/${encodeURIComponent('MapMate:' + d.email)}?secret=${d.secret}&issuer=MapMate&algorithm=SHA1&digits=6&period=30`;
  $('lsetupKey').textContent = d.secret.match(/.{1,4}/g).join(' '); $('lsetupLink').href = uri; $('lscode').value = '';
  try { const q = qrcode(0, 'M'); q.addData(uri); q.make(); $('lsetupQr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 2 }); }
  catch (e) { $('lsetupQr').innerHTML = '<span class="sub">The QR code could not be shown. Type the key instead.</span>'; }
}
function toPassword(pwset) { PWSET = pwset; $('lnameRow').classList.toggle('hidden', !!LNAME); $('lnp1').value = ''; $('lnp2').value = ''; paintPwRules(); loginStep('setpw'); lmsg(RESET ? 'Your new authenticator code works.' : 'Your authenticator app is set up.', false); }
async function openLinkFromUrl() {   // older one-time setup links still work (admins gave some out before 15 Dec 11:10)
  const m = location.hash.match(/^#setup=([0-9a-f]{64})$/); if (!m) return false;
  try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
  $('login').classList.remove('hidden'); document.body.classList.add('locked');
  const { data } = await sb.rpc('mapmate_link_info', { p_link: m[1] });
  showLogin(data && data.status === 'ok' ? '' : PW_ERR[data && data.status] || '', true);
  if (data && data.status === 'ok') { $('lemail').value = data.email; lmsg('Setup links are no longer needed: press Proceed to set up with your email.', false); }
  return true;
}
window.addEventListener('hashchange', () => openLinkFromUrl());
function signedInWith(d) {
  MM.token = d.token; try { localStorage.setItem('mapmateToken', d.token); localStorage.setItem('mapmateEmail', d.email); } catch (e) {}
  MFA_SETUP = null; PWSET = null; RESET = false; pendSet(null); ['lpass', 'lcode', 'lscode', 'lnp1', 'lnp2', 'lrc'].forEach(id => $(id).value = ''); lmsg('');
  $('login').classList.add('hidden'); document.body.classList.remove('locked');
  return boot().then(() => { if (ME && !ME.name) askName(true); });
}
$('lmeth').querySelectorAll('[data-lm]').forEach(b => b.onclick = () => { LMETH = b.dataset.lm; try { localStorage.setItem('mapmateMeth', LMETH); } catch (e) {} loginStep('signin'); lmsg(''); });
try { LMETH = localStorage.getItem('mapmateMeth') === 'code' ? 'code' : 'pw'; } catch (e) {}
function toProve() { LPROOF = 'both'; ['lpass', 'lcode', 'lrc'].forEach(id => $(id).value = ''); loginStep('prove'); lmsg(''); }
const pendReset = () => { const p = pendGet(); return p && p.r && p.e === LEMAIL ? p : null; };
$('lforgot').onclick = async () => { if (LSTATE === 'signin') {   // what is already typed counts as the proof: a user's password (or app code), an admin's password and code
    const p = pendReset(); if (p && await resumeQr(p)) return;
    const usePw = LADMIN || LMETH === 'pw', pw = usePw ? $('lpass').value : '', code = LADMIN || LMETH === 'code' ? $('lcode').value.replace(/\D/g, '') : '';
    toProve(); const ready = LADMIN ? pw && code.length === 6 : pw || code.length === 6;
    if (ready) { $('lpass').value = pw; $('lcode').value = code; $('loginForm').requestSubmit(); }
    else if (LADMIN) { LPROOF = 'rc'; loginStep('prove'); }
    return;
  }
  if (LEMAIL) $('lemail').value = LEMAIL; loginStep('forgot'); lmsg(''); };
$('lback').onclick = () => { if (MM.token) return location.reload(); loginStep('email'); lmsg(''); };   // opened from "New phone or authenticator" while signed in: back to the app
$('laskadm').onclick = async () => {
  try { const { error } = await sb.rpc('mapmate_request_reset', { p_email: LEMAIL }); if (error) throw error; } catch (e) { return lmsg(String(e.message || e), true); }
  LPROOF = 'rc'; loginStep('prove'); lmsg('If this email is on MapMate, the admins now see your request. Message or call an admin too: they check it is you and give you a reset code to type here.', false);
};
$('lchange').onclick = () => { if (MM.token) { pendSet(null); return location.reload(); } MFA_SETUP = null; PWSET = null; loginStep('email'); lmsg(''); };
const CODE_BAD = 'That code is not right. Use the newest code in the app (and check the time on your phone is set automatically).';
const setupBad = () => `That code is not right. In your app, use the MapMate entry for ${LEMAIL} that you just scanned, and its newest code. The QR code on this page still works.`;
const waitMsg = d => { const m = d.minutes || 15; return `Too many tries, please wait ${m} minute${m === 1 ? '' : 's'} and try again.`; };
const isWait = d => d.status === 'wait' || d.status === 'locked';
const QR_OLD = 'This QR code no longer works: it was already used, or a newer one was made for this account. Delete its MapMate entry in your app.';
$('loginForm').onsubmit = async e => {
  e.preventDefault();
  const ua = navigator.userAgent; $('lgo').disabled = true;
  try {
    if (LSTATE === 'email' || LSTATE === 'forgot') {
      const email = $('lemail').value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return lmsg('Type your work email.', true);
      if (LSTATE === 'forgot') { LEMAIL = email; LNAME = ''; try { localStorage.setItem('mapmateEmail', email); } catch (e2) {} const pr0 = pendReset(); if (pr0 && await resumeQr(pr0)) return; return toProve(); }   // the server is not asked about the email, so nothing shows whether it exists
      const jn = $('ljoinRow').classList.contains('hidden') ? null : $('ljoin').value.trim();
      const pn = pendGet(); if (pn && !pn.r && pn.e === email && await resumeQr(pn)) return;
      const { data, error } = await sb.rpc('mapmate_signin_join', { p_email: email, p_join: jn || null }); if (error) throw error;
      LADMIN = !!data.admin;
      LEMAIL = email; LNAME = data.name || ''; try { localStorage.setItem('mapmateEmail', email); } catch (e2) {}
      if (data.status === 'signin') { $('lpass').value = ''; $('lcode').value = ''; loginStep('signin'); return lmsg(''); }
      if (data.status === 'setup') { showQr(data); return lmsg(''); }
      if (data.status === 'need_password') { $('lcode').value = ''; loginStep('setcode'); return lmsg(''); }
      if (data.status === 'not_allowed') return lmsg('This email is not allowed. Use your company email.', true);
      if (data.status === 'need_join_code') { $('ljoinRow').classList.remove('hidden'); $('ljoin').focus(); return lmsg('New to MapMate: type the team join code (ask a MapMate admin), then press Proceed.', false); }
      if (data.status === 'wrong_join_code') { $('ljoin').value = ''; $('ljoin').focus(); return lmsg('That join code is not right. Ask a MapMate admin for the current code.', true); }
      if (data.status === 'not_added' || data.status === 'removed') return lmsg('This email was removed from MapMate. Ask an admin.', true);
      if (data.status === 'blocked') return lmsg('This account is blocked. Ask a MapMate admin.', true);
      if (isWait(data)) return lmsg(waitMsg(data), true);
      if (data.status === 'too_many') return lmsg('Too many QR codes were made for this email in the last hour. Please wait an hour or ask an admin.', true);
      return lmsg('Could not continue (' + data.status + ').', true);
    }
    if (LSTATE === 'prove') {
      const viaAdmin = LPROOF === 'rc', pw = viaAdmin ? '' : $('lpass').value, code = viaAdmin ? '' : $('lcode').value.replace(/\D/g, ''), rc = viaAdmin ? $('lrc').value.replace(/[^A-Za-z0-9]/g, '') : '';
      if (viaAdmin && rc.length !== 8) return lmsg('Type the 8-character reset code an admin gave you.', true);
      if (!viaAdmin && !pw && !code) return lmsg('Type your password or the code from your old app (admins: both).', true);
      if (code && code.length !== 6) return lmsg('The code from the app has 6 digits.', true);
      lmsg('Checking…'); const { data, error } = await sb.rpc('mapmate_reset_start', { p_email: LEMAIL, p_password: pw || null, p_code: code || null, p_reset_code: rc || null }); if (error) throw error;
      if (data.status === 'setup') { ['lpass', 'lcode', 'lrc'].forEach(id => $(id).value = ''); LNAME = data.name || LNAME || LEMAIL; RESET = true; showQr(data); return lmsg(''); }
      if (isWait(data)) return lmsg(waitMsg(data), true);
      if (data.status === 'too_many') return lmsg('Too many resets in one hour. Wait an hour and try again.', true);
      $('lcode').value = ''; return lmsg((viaAdmin ? 'This was not accepted. Check the email and the code. The code works once, for 24 hours.' : 'This was not accepted. Check the email and what you typed. Admins need both the password and the MapMate code.') + ' No luck? Ask the admins below.', true);
    }
    if (LSTATE === 'setup' && RESET) {
      const c = $('lscode').value.replace(/\D/g, ''); if (c.length !== 6) return lmsg('Type the 6-digit code from the app.', true);
      const { data, error } = await sb.rpc('mapmate_reset_confirm', { p_setup: MFA_SETUP.setup_token, p_code: c }); if (error) throw error;
      if (data.status === 'ok') return toPassword(MFA_SETUP.setup_token);
      if (isWait(data)) return lmsg(waitMsg(data), true);
      if (data.status === 'expired' || data.status === 'replaced') { pendSet(null); loginStep('forgot'); return lmsg(data.status === 'expired' ? 'This QR code is older than 20 minutes. Press Next to get a new one, then delete the old MapMate entry you just added.' : QR_OLD + ' Press Next to get a new QR code.', true); }
      $('lscode').value = ''; return lmsg(setupBad(), true);
    }
    if (LSTATE === 'setup' || LSTATE === 'setcode') {
      const c = (LSTATE === 'setup' ? $('lscode') : $('lcode')).value.replace(/\D/g, ''); if (c.length !== 6) return lmsg('Type the 6-digit code from the app.', true);
      const { data, error } = LSTATE === 'setup' ? await sb.rpc('mapmate_setup_confirm', { p_setup: MFA_SETUP.setup_token, p_code: c }) : await sb.rpc('mapmate_setup_code', { p_email: LEMAIL, p_code: c });
      if (error) throw error;
      if (data.status === 'ok') { pendSet(null); return toPassword(data.pwset); }
      if (data.status === 'expired' || data.status === 'replaced') { pendSet(null); loginStep('email'); return lmsg(data.status === 'expired' ? 'This QR code is older than 20 minutes. Press Proceed to get a new one, then delete the old MapMate entry you just added.' : QR_OLD + ' Press Proceed to continue.', true); }
      if (isWait(data)) return lmsg(waitMsg(data), true);
      const inSetup = LSTATE === 'setup'; $('lscode').value = ''; $('lcode').value = ''; return lmsg(inSetup ? setupBad() : CODE_BAD, true);
    }
    if (LSTATE === 'setpw') {
      const p1 = $('lnp1').value, nm = $('lname').value.trim();
      if (!LNAME && nm.length < 2) return lmsg('Please type your full name.', true);
      const bad = pwProblems(p1); if (bad.length) return lmsg('Password needs: ' + bad.join('; ') + '.', true);
      if (p1 !== $('lnp2').value) return lmsg('The two passwords are not the same.', true);
      if (RESET) {
        const { data, error } = await sb.rpc('mapmate_reset_finish', { p_setup: PWSET, p_password: p1, p_ua: ua }); if (error) throw error;
        if (data.status === 'ok') { toast('Your sign-in is reset. You can delete the old MapMate entry in your authenticator app.'); return signedInWith(data); }
        if (data.status === 'expired') { pendSet(null); loginStep('forgot'); return lmsg('This reset is no longer valid. Your old sign-in was not changed. Press Next to start again.', true); }
        return lmsg(PW_ERR[data.status] || 'Could not save (' + data.status + ').', true);
      }
      const { data, error } = await sb.rpc('mapmate_setup_password', { p_pwset: PWSET, p_password: p1, p_name: LNAME ? null : nm, p_ua: ua }); if (error) throw error;
      if (data.status === 'ok') { toast('You are set up. MapMate keeps you signed in on this browser.'); return signedInWith(data); }
      if (data.status === 'expired') { loginStep('email'); return lmsg('That took longer than 15 minutes. Press Proceed and type a new app code to choose your password.', true); }
      return lmsg(PW_ERR[data.status] || 'Could not save (' + data.status + ').', true);
    }
    // signin: users = password OR app code; admins = password AND app code
    const usePw = LADMIN || LMETH === 'pw', useCode = LADMIN || LMETH === 'code';
    const pw = usePw ? $('lpass').value : '', code = useCode ? $('lcode').value.replace(/\D/g, '') : '';
    if (usePw && !pw) return lmsg('Type your password.', true);
    if (useCode && code.length !== 6) return lmsg('Type the 6-digit code from your authenticator app.', true);
    lmsg('Checking…'); const { data, error } = await sb.rpc('mapmate_code_login', { p_email: LEMAIL, p_code: code || null, p_password: pw || null, p_ua: ua }); if (error) throw error;
    if (data.status === 'ok') return signedInWith(data);
    if (isWait(data)) return lmsg(waitMsg(data), true);
    if (data.status === 'not_set_up') { loginStep('email'); return lmsg('Your sign-in was reset by an admin. Press Proceed to set up again.', true); }
    $('lcode').value = ''; lmsg(LADMIN ? 'The password or the code is not right. Use the code under "MapMate" in your app (not the Hotel Mapping Audit one) and your MapMate password. Lost it? Get a new QR code below.' : usePw ? 'That password is not right. Try again, or sign in with the authenticator code.' : 'That code is not right. Use the newest code in the app, or sign in with your password.', true);
  } catch (err) { lmsg(String(err.message || err), true); }
  finally { $('lgo').disabled = false; }
};
function signedOut() {
  MM.token = null; ME = null; try { localStorage.removeItem('mapmateToken'); } catch (e) {}
  showLogin('You were signed out. Please sign in again.');
}
$('logoutbtn').onclick = async () => {
  if (!await confirmBox('Sign out?', isAdmin() ? 'To sign in again on this browser you will need your password and the 6-digit code from your authenticator app.' : 'To sign in again on this browser you will need your password or the 6-digit code from your authenticator app.', 'Sign out', 'Cancel')) return;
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
  toast(d.status === 'ok' ? 'Password changed. Other devices were signed out.' : d.status === 'wrong' ? 'The current password or the app code is not right.' : isWait(d) ? waitMsg(d) : (PW_ERR[d.status] || 'Not changed (' + d.status + ').'));
}
$('userchip').onclick = async () => {
  const v = await modal({ title: ME.name || ME.email, body: `<div class="sub">${esc(ME.email)} · ${ME.role === 'admin' ? 'Admin' : 'User'}</div>`, buttons: [{ label: 'Close', cls: 'ghost', value: null }, { label: 'Change my name', cls: 'ghost', value: 'name' }, { label: 'New phone or authenticator', cls: 'ghost', value: 'auth' }, { label: 'Change my password', value: 'pw' }] });
  if (v === 'name') askName(false); if (v === 'pw') changePw();
  if (v === 'auth') { LEMAIL = ME.email; LNAME = ME.name || ''; LADMIN = ME.role === 'admin'; $('login').classList.remove('hidden'); document.body.classList.add('locked'); toProve(); }
};

// ---------- who am I, usage chip, admin menu ----------
async function loadMe() { const prefs = ME && ME.prefs; ME = await rpc('mapmate_me'); if (prefs) ME.prefs = prefs; paintMe(); mmLoadPrefs(); return ME; }
function paintMe() {
  if (!ME) return;
  $('profname').textContent = ME.name || ME.email; $('profsub').textContent = ME.role === 'admin' ? 'Admin' : 'User';
  $('profav').textContent = (String(ME.name || ME.email).trim().split(/[\s._@-]+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('') || '?').toUpperCase();
  document.querySelectorAll('[data-admin]').forEach(x => x.classList.toggle('hidden', !isAdmin()));
  $("mmuse").textContent = MM_FULL_AUDIT ? `Today: ${ME.used_today} of ${ME.daily_limit} full audits` : "Free checks · no Claude plan use";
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
  if (PASTE.on) mmPaintInputTab();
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
  cmpAudStop(); MM.reuse = null; MM.free = null; MM.prev = null; MM.cur = null; MM.hidden = null;
  Object.assign(CMP_AUD, { job: null, rows: [], st: { status: 'preparing' }, err: '', poll: null, at: Date.now(), gen: CMP_AUD.gen + 1 });
}
setInterval(() => { const c = document.getElementById('audclk'); if (c && CMP_AUD.st) c.textContent = cmpAudClock(Date.now() - CMP_AUD.at); }, 1000);   // live timer
// The full audit (Compare jobs for the audit runner, Claude research agents) is switched OFF: Compare must never use the team's Claude plan.
// The code stays below; it only runs if MM_FULL_AUDIT is turned on again (planned: an admin setting "Enable full audit", default off).
async function cmpAudStart(R) {
  const gen = CMP_AUD.gen; CMP_AUD.R = R;
  const force = MM.force, previousOf = MM.previousOf; MM.force = false; MM.previousOf = null;
  let st;
  if (!MM_FULL_AUDIT) {   // free result only: the audit's own rules + pasted links + saved corrections + OpenStreetMap / Wikidata / Wikipedia, in the browser
    try {
      st = await rpc('mapmate_fast_start', { p_mode: R.mode, p_hotels: R.hs, p_raw: CMP.hotels.slice(0, R.hs.length).map(h => h.row ? { t: h.t, links: {}, row: h.row } : { t: h.t, links: h.links }),
        p_pairs: mmPairs(R.hs), p_force: !!force });
    } catch (e) { if (CMP_AUD.gen === gen) { CMP_AUD.st = { status: 'none' }; CMP_AUD.err = e.message; MM.cur = null; mmStartFree('off', gen); } return; }
    if (CMP_AUD.gen !== gen) return;
    if (st.reused) {
      MM.reuse = st.compare; MM.cur = st.compare; CMP_AUD.st = { status: 'none' };
      CMP_AUD.rows = (st.compare.previous || []).map(x => x && x.row ? x.row : { verdict: x ? x.verdict : 'Needs Manual Check', data: {} });
      await mmLoadStates(); cmpPaint(); return;
    }
    MM.cur = { id: st.compare_id, kind: 'free' };
    if (previousOf && (st.previous || []).some(Boolean)) MM.prev = st.previous;
    CMP_AUD.st = { status: 'none' }; cmpPaint(); mmStartFree('off', gen); return;
  }
  try {
    st = await rpc('mapmate_start', { p_mode: R.mode, p_hotels: R.hs, p_raw: CMP.hotels.slice(0, R.hs.length).map(h => h.row ? { t: h.t, links: {}, row: h.row } : { t: h.t, links: h.links }),
      p_pairs: mmPairs(R.hs), p_force: !!force, p_previous_of: previousOf });
  } catch (e) { if (CMP_AUD.gen === gen) { CMP_AUD.st = { status: 'error' }; CMP_AUD.err = e.message; cmpPaint(); mmStartFree('error', gen); } return; }
  if (CMP_AUD.gen !== gen) return;
  if (st.reused) {   // compared before: the saved result at once, no new research
    MM.reuse = st.compare; MM.cur = st.compare; CMP_AUD.st = { status: 'none' };
    CMP_AUD.rows = (st.compare.previous || []).map(x => x && x.row ? x.row : { verdict: x ? x.verdict : 'Needs Manual Check', data: {} });
    await mmLoadStates(); cmpPaint(); return;
  }
  mmUse(st);
  MM.cur = { id: st.compare_id, kind: st.ok ? 'audit' : 'free', job_id: st.job_id };
  if (previousOf && (st.previous || []).some(Boolean)) MM.prev = st.previous;
  if (!st.ok) { CMP_AUD.st = { status: 'none' }; cmpPaint(); mmStartFree(st.reason, gen); return; }
  try {
    // no waiting: OpenStreetMap coordinates are added only when the quick look already has them (they were used in 1 of 18 jobs; the runner checks the location itself)
    if (CMP_AUD.gen !== gen) return;
    const now = new Date(), who = (ME && ME.email) || '', rows = [CMP_AUD_COLS];
    const loc = i => { const x = CMP.web && CMP.web.length === R.hs.length && CMP.web[i]; return x && x.loc && x.loc.level === 'hotel' ? x.loc : null; };
    const row = i => { const h = R.hs[i], g = h.Lat != null && h.Long != null, l = g ? null : loc(i);
      return [who, now, now, cmpAudMaster(i), cmpAudMaster(i), g ? 'Compare' : l ? 'Compare (coordinates approximate, from OpenStreetMap)' : 'Compare', `H${i + 1}`, h.HotelName || '', h.Line1 || '', h.Line2 || '', h.CityName || '', h.StateName || '', h.StateCode || '', h.ZipCode || '', h.CountryCode || '', h.CountryName || '', h.StarRating || '',
        g ? +h.Lat : l ? +l.lat.toFixed(6) : null, g ? +h.Long : l ? +l.lon.toFixed(6) : null, h.Phones || '', '', h.Email || '', h.Website || ''].map(v => v === '' ? null : v); };
    R.pairs.forEach(p => { rows.push(row(p.i), row(p.j)); });   // one pair = two rows, exactly like an uploaded file
    const ws = XLSX.utils.aoa_to_sheet(rows, { cellDates: true }), wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Compare');
    const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const path = `mapmate/${st.job_id}/compare.xlsx`, names = R.hs.map(h => h.HotelName).join(' vs ');
    const up = await sb.storage.from(BUCKET).upload(path, new Blob([bytes], { type: MIME['.xlsx'] }), { contentType: MIME['.xlsx'], upsert: true });
    if (up.error) throw up.error;
    await rpc('mapmate_queue', { p_compare: st.compare_id, p_path: path, p_names: names });
    if (CMP_AUD.gen !== gen) return;
    CMP_AUD.job = { id: st.job_id }; CMP_AUD.st = { status: 'queued' }; cmpPaint();
    CMP_AUD.poll = setInterval(() => cmpAudPoll(gen), 1000); cmpAudPoll(gen);
  } catch (e) { if (CMP_AUD.gen === gen) { CMP_AUD.st = { status: 'error' }; CMP_AUD.err = String(e.message || e); cmpPaint(); mmStartFree('error', gen); } }
}
async function cmpAudPoll(gen) {
  if (!MM.cur || CMP_AUD.gen !== gen) return;
  if (CMP_AUD.busy) return; CMP_AUD.busy = true;   // checked every second; never two checks at once
  let c; try { c = await rpc('mapmate_finish', { p_compare: MM.cur.id }); } catch (e) { return; } finally { CMP_AUD.busy = false; }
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
  off: () => 'The full audit is switched off, so Compare never uses the team\'s Claude plan. This result is free and in seconds.',
  slow_start: () => `The audit runner has not started this Compare after ${MM.settings().wait_start_min} minutes (it may be busy or restarting). It stays in the queue: the full result replaces this when it is ready.`,
  slow_done: () => `The full audit is taking longer than ${MM.settings().wait_done_min} minutes. It keeps running: the full result replaces this when it is ready.`,
};
function mmFreeOf(F) {   // the free check: always Same or Different; never fully sure without the booking sites
  const verdict = F.v === 'same' ? 'Same' : 'Different', why = F.why || '';
  let confidence = F.conf || 'Low'; if (confidence === 'High' && !['Links', 'Correction'].includes(F.src)) confidence = 'Medium';
  return { verdict, confidence, why, source: F.src || 'Rules', manual: confidence === 'Low' ? why.replace(/^Not enough evidence for the same hotel \(?|\)$/g, '') || 'not enough evidence' : '' };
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
// One overall verdict for 3+ hotels: is every hotel the same as hotel 1? Unsure = Low confidence. Groups: hotel 1's group, the rest grouped by name + address.
function mmByField(R, p, x) {   // a low-confidence free result where every field matches and both have a street number
  if (!/^low$/i.test(x.confidence || '') || p.i !== 0) return false; const a = R.hs[p.i], b = R.hs[p.j]; if (!a || !b) return false; const F = mmFieldCheck(a, b);
  return !F.strong && Object.values(F.rows).every(r => r.status === 'Match') && [a, b].every(h => /\d/.test([h.Line1, h.Line2].join(' ')));
}
function mmOverallHtml(R, rows) {
  const hs = R.hs, n = hs.length, same = [1], diff = [], unsure = [], why = {}, byField = [];
  rows.forEach((x, k) => { const p = R.pairs[k]; if (!x || !p || p.i !== 0) return; const j = p.j + 1, F = mmFieldCheck(hs[0], hs[p.j]);
    const bad = Object.entries(F.rows).filter(([, r]) => r.status === 'Mismatch').map(([f]) => MM_FLAB[f].toLowerCase()), miss = Object.entries(F.rows).filter(([, r]) => r.status === 'Missing').map(([f]) => MM_FLAB[f].toLowerCase());
    why[j] = (bad.length ? bad.join(', ') + ' mismatch' : '') + (miss.length ? (bad.length ? '; ' : '') + miss.join(', ') + ' missing' : '') + (F.strong ? ' (different country code)' : '') || (x.why || '');
    const st = f => F.rows[f].status, low = /^low$/i.test(x.confidence || '');
    // a low-confidence free result is settled by the field check when it clearly agrees; otherwise the hotel is listed as unsure
    if (F.strong || (!low && x.verdict !== 'Same') || (low && st('name') === 'Mismatch' && st('address') === 'Mismatch')) diff.push(j);
    else if (x.verdict === 'Same' && !low) same.push(j);
    // the free rules were not sure (no web data): every field matches and both have a street number -> same by the field check
    else if (low && !bad.length && !miss.length && [hs[0], hs[p.j]].every(h => /\d/.test([h.Line1, h.Line2].join(' ')))) { same.push(j); byField.push(j); }
    else { unsure.push(j); if (low && !bad.length && !miss.length) why[j] = 'street address missing, so it cannot be confirmed'; } });
  const L = a => a.length === 1 ? String(a[0]) : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  const groups = [], left = diff.slice();   // the hotels that are not hotel 1: which of them look like one another (name and address match)
  while (left.length) { const a = left.shift(), g = [a]; for (let k = left.length - 1; k >= 0; k--) { const F = mmFieldCheck(hs[a - 1], hs[left[k] - 1]); if (F.rows.name.status === 'Match' && F.rows.address.status !== 'Mismatch' && !F.strong) g.push(left.splice(k, 1)[0]); } groups.push(g.sort((x, y) => x - y)); }
  const head = !diff.length && !unsure.length ? `<span class="okm">All ${n} are the same hotel</span>`
    : !diff.length ? `<span class="mmunsure">Hotels ${L(same)} are the same; unsure about ${L(unsure)}</span>` : `<span class="mis">Not all the same: ${diff.length === 1 ? 'hotel' : 'hotels'} ${L(diff)} ${diff.length === 1 ? 'is' : 'are'} different</span>`;
  const gl = [(same.length === 1 ? 'Hotel 1 is on its own' : `Hotels ${L(same)} are the same`)].concat(groups.map(g => g.length > 1 ? `${L(g)} look like one other hotel (same name and address)` : `${g[0]} is a different hotel`));
  return `<div class="mmoverall"><div class="mmovh"><b>Overall:</b> ${head}</div>
    ${diff.length ? `<ul class="mmovl">${diff.map(j => `<li>Hotel ${j} (${esc(hs[j - 1].HotelName || '')}): ${esc(why[j] || 'different')}</li>`).join('')}</ul>` : ''}
    ${unsure.length ? `<div class="mmovu"><b>Unsure</b> (could not be decided, check by hand): ${unsure.map(j => `hotel ${j} (${esc(hs[j - 1].HotelName || '')})${why[j] ? ': ' + esc(why[j]) : ''}`).join(', ')}</div>` : ''}
    ${byField.length ? `<div class="sub">Hotel${byField.length === 1 ? '' : 's'} ${L(byField)}: the free check found no web proof, so ${byField.length === 1 ? 'it is' : 'they are'} counted as the same because name, street address, country and country code all match hotel 1. Check with AI to confirm.</div>` : ''}
    <div class="sub">Groups: ${esc(gl.join('; '))}${unsure.length ? `; unsure: ${L(unsure)}` : ''}. Every hotel is compared with hotel 1; the groups among the others come from their names and addresses.</div></div>`;
}
function mmFreeHtml(R) {   // shown only when the full audit cannot run (runner unavailable, plan limit): never a choice
  const F = MM.free, why = (MM_WHY[F.reason] || (() => ''))();
  const head = `<div class="audh"><b>Free check (not the full audit)</b> <span class="sub">${esc(why)}</span></div>`;
  const limits = `<div class="sub mmlim">The free check uses the audit's own name and address rules, your pasted links, saved corrections, OpenStreetMap, Wikidata and Wikipedia. It does <b>not</b> search Booking.com, Expedia or Hotels.com, so it cannot see double listings.</div>`;
  if (F.state !== 'done' && !F.saved) return `<div class="audcard mmfree">${head}<div class="audprog"><span class="spin" aria-hidden="true"></span> Running the free check (rules + open web data)…</div>${limits}</div>`;
  const rows = F.saved ? F.rows : R.pairs.map(p => mmFreeOf(p.fin || cmpVerdict(p, R)));
  const many = (rows || []).length > 1;
  return `<div class="audcard mmfree">${head}` + (R.hs.length > 2 ? mmOverallHtml(R, rows || []) : '') + (rows || []).map((x, n) => { const p = R.pairs[n] || { i: 0, j: 1 }; if (!x) return '';
    const v = x.verdict === 'Same' ? 'Same' : 'Different', conf = x.confidence || 'Low', man = x.manual || (conf === 'Low' ? x.why : '');
    return (many ? `<details class="mmpd"><summary>Hotel ${p.j + 1} vs hotel ${p.i + 1}: <span class="verd ${v === 'Same' ? 'v-same' : 'v-diff'}">${v}</span> <span class="sub">${esc(conf)} · ${esc((R.hs[p.j] || {}).HotelName || '')}</span>${mmByField(R, p, x) ? ' <span class="okm sub">counted as the same: name, street, country and code all match hotel 1</span>' : ''}</summary>` : '') + `<div class="pcard audpair mmfree"><div class="ptitle">${R.pairs.length > 1 ? `${p.i + 1} vs ${p.j + 1} · ` : ''}<span class="verd ${v === 'Same' ? 'v-same' : 'v-diff'}">${v}</span><span class="conf conf-${esc(String(conf).toLowerCase())}">Confidence: ${esc(conf)}</span> <span class="mmtag">Free check (not the full audit)</span>
      <span class="sp"></span><button type="button" class="sm ghost" data-cmpfix="${p.i}-${p.j}" data-mmpair="${n}">✎ Correction</button></div>
      ${mmStateHtml(R, p)}<div class="why">${esc(x.why)}</div>${R.hs[p.i] && R.hs[p.j] ? mmSitesHtml(R, p, null) + mmFieldHtml(R.hs[p.i], R.hs[p.j]) : ''}${mmAiHtml([R.hs[p.i], R.hs[p.j]], v, conf)}${mmManualHtml({ manual: man })}</div>` + (many ? '</details>' : ''); }).join('') + limits + '</div>';
}
// ---------- the Compare button and the blue progress line under it (elapsed time + step, like the audit portal) ----------
const RUN = { kind: null, at: 0, end: 0, procAt: 0 };
function mmCanRun() { const hs = CMP.hotels.map(mmHotel), n = hs.filter(Boolean).length; return n >= 2 && !hs.slice(0, n).some(h => !h); }
// Result visibility (admin setting, default hidden): normal users get the AI buttons instead of the result; the database removes results for them too
const mmSees = () => isAdmin() || +(((ME && ME.settings) || {}).show_result_to_users) === 1;
const MM_CAI = { ChatGPT: 'https://chatgpt.com/?q=', Claude: 'https://claude.ai/new?q=', Gemini: 'https://gemini.google.com/app', 'Duck.ai': 'https://duck.ai/' };
const MM_CAI_FILL = { ChatGPT: true, Claude: true };
const mmCaiKey = () => 'mapmateCompareAi:' + ((ME && ME.email) || '');
function mmCompareAi() { const a = (ME && ME.prefs && ME.prefs.compare_ai) || localStorage.getItem(mmCaiKey()); return MM_CAI[a] ? a : 'ChatGPT'; }
async function mmSetCompareAi(ai) {
  localStorage.setItem(mmCaiKey(), ai); if (ME) ME.prefs = { ...(ME.prefs || {}), compare_ai: ai };
  rpc('mapmate_pref_set', { p_key: 'compare_ai', p_value: ai }).catch(() => {});   // remembered for the person on every device (database change 022); this browser remembers it anyway
  mmPickPaint();
}
async function mmLoadPrefs() { try { const p = await rpc('mapmate_prefs'); if (ME && p) ME.prefs = p; } catch (e) {} mmPickPaint(); }
function mmOpenAi(ai, prompt) {
  const url = MM_CAI_FILL[ai] ? MM_CAI[ai] + encodeURIComponent(prompt) : MM_CAI[ai];
  window.open(url, '_blank', 'noopener');
  mmCopy(prompt).then(ok => toast(ok ? (MM_CAI_FILL[ai] ? `Opened ${ai} with the prompt. If its box is empty, paste it (Ctrl+V).` : `Opened ${ai}. The prompt is copied: paste it (Ctrl+V).`) : `Opened ${ai}. Use Copy prompt below, then paste it there.`));
}
function mmPickPaint() {   // the small "limit reached?" button next to Compare, only for users while results are hidden
  const b = $('mmaipick'); if (!b) return;
  if (!ME) { b.classList.add('hidden'); b.innerHTML = ''; return; }
  const ai = mmCompareAi();
  b.classList.remove('hidden');
  b.innerHTML = `<span class="sub">Compare opens <b>${esc(ai)}</b>.</span> <button type="button" class="sm ghost" id="mmaipickb">${esc(ai)} limit reached? Use another AI</button>${ai !== 'ChatGPT' ? ' <button type="button" class="link" id="mmaiback">Switch back to ChatGPT</button>' : ''}
    <div class="sub mmaihint">MapMate cannot see when an AI's free limit is reached. If ${esc(ai)} says you have reached its limit, press this button once and pick another AI: Compare then opens that one.</div>`;
  $('mmaipickb').onclick = async () => {
    const opts = Object.keys(MM_CAI).filter(x => x !== ai && x !== 'ChatGPT').concat(ai === 'ChatGPT' ? [] : ['ChatGPT']).filter((x, i, a) => a.indexOf(x) === i);
    const v = await modal({ title: 'Which AI should Compare open from now on?', body: `<div class="sub">MapMate remembers your choice. You can switch back to ChatGPT at any time.</div>`,
      buttons: [...opts.map(x => ({ label: x, value: x })), { label: 'Cancel', cls: 'ghost', value: null }] });
    if (v) { await mmSetCompareAi(v); toast(`Compare now opens ${v}`); }
  };
  const back = $('mmaiback'); if (back) back.onclick = async () => { await mmSetCompareAi('ChatGPT'); toast('Compare opens ChatGPT again'); };
}
async function mmGoHidden() {
  const hs = CMP.hotels.map(mmHotel).filter(Boolean).slice(0, MM.maxHotels()); if (hs.length < 2) return;
  const ai = mmCompareAi(), B = mmPromptBatches(hs); mmOpenAi(ai, mmPrompt(B[0].hs, MODE, ai, B[0].nums, B.length > 1 ? `1 of ${B.length}` : ''));
  cmpAudReset(); const gen = CMP_AUD.gen; MM.hidden = { hs, state: 'saving' }; mmRunBegin('hidden'); cmpPaint();
  try { const st = await rpc('mapmate_fast_start', { p_mode: MODE, p_hotels: hs, p_raw: CMP.hotels.slice(0, hs.length).map(h => h.row ? { t: h.t, links: {}, row: h.row } : { t: h.t, links: h.links }), p_pairs: mmPairs(hs), p_force: true });
    if (CMP_AUD.gen === gen) MM.cur = { id: st.compare_id, kind: 'free' }; } catch (e) { toast(e.message); }
  if (CMP_AUD.gen !== gen) return; MM.hidden.state = 'done'; cmpPaint();
}
function mmHiddenHtml() {
  const hs = MM.hidden.hs, pairs = cmpPairs(hs.length);
  return `<div class="audcard mmhidres"><div class="audh"><b>Check these hotels with AI</b></div>
    <div class="sub" style="margin:4px 0 8px">${MM.hidden.saved ? 'A saved Compare: open an AI below with the prompt' : `Compare opened <b>${esc(mmCompareAi())}</b> with the prompt`} (each hotel's full address, country codes and the field check).${MM.hidden.saved ? '' : ' The other AIs are below.'} ${mmSees() ? 'MapMate does not show its own free check; paste the AI\'s answer back here to save it.' : 'MapMate\'s own result is hidden by the admin; you can paste the AI\'s answer back here to save it for the admin.'}</div>
    ${mmBatchesHtml(hs)}</div>`;
}
function mmBatchesHtml(hs) {   // one AI bar per batch (one batch up to 6 hotels: hotel 1 + 5 others)
  const B = mmPromptBatches(hs);
  return (B.length > 1 ? `<div class="mmbatchnote"><b>The list is split into ${B.length} prompts</b> so each stays short enough for a free AI chat: every prompt has hotel 1 plus up to ${MM_BATCH} others (${B.map((b, k) => `part ${k + 1}: hotels ${b.nums.join(', ')}`).join('; ')}). Compare opened part 1; open the others below.</div>` : '')
    + B.map((b, k) => `<div class="pcard">${mmAiHtml(b.hs, '', '', B.length > 1 ? `Part ${k + 1} of ${B.length}: hotels ${b.nums.join(', ')}` : hs.length === 2 ? `${esc(hs[0].HotelName)} and ${esc(hs[1].HotelName)}: check with AI` : `All ${hs.length} hotels: check with AI`, undefined, b.nums, B.length > 1 ? `${k + 1} of ${B.length}` : '')}</div>`).join('');
}
function mmGoFull() { mmAskNotify(); if (!mmSees() || !MM_FULL_AUDIT) {   // no free check result for anyone while the full audit is off (user 17 Dec): Compare opens the AI
 if (!mmCanRun()) { toast(PASTE.on ? 'Paste at least 2 hotels (each with a hotel name).' : 'Enter at least 2 hotels, one per line.'); return; } mmGoHidden(); return; } if (!mmCanRun()) { toast(PASTE.on ? 'Paste at least 2 hotels (each with a hotel name).' : 'Enter at least 2 hotels, one per line.'); return; } MM.force = false; MM.previousOf = null;
  { const hs = CMP.hotels.map(mmHotel).filter(Boolean).slice(0, MM.maxHotels()); if (hs.length >= 2) { const ai = mmCompareAi(), B = mmPromptBatches(hs); mmOpenAi(ai, mmPrompt(B[0].hs, MODE, ai, B[0].nums, B.length > 1 ? `1 of ${B.length}` : '')); } }   // admins too: the AI opens next to the free result
  mmRunBegin('full'); cmpRun(undefined, true); }
function mmRunBegin(kind) { Object.assign(RUN, { kind, at: Date.now(), end: 0, procAt: 0, ok: false }); MM.step = ''; mmRunTick(); }
function mmRunEnd(hide) { if (hide) { RUN.kind = null; mmRunTick(); } else if (!RUN.end) RUN.end = Date.now(); }
function mmRunTick() {
  const box = $('mmrun'); if (!box) return;
  if (!RUN.kind) { box.classList.add('hidden'); return; }
  let step = '', done = false;
  if (RUN.kind === 'hidden') { done = MM.hidden && MM.hidden.state === 'done'; step = done ? 'Saved in your History: check the hotels with AI below' : 'Saving in your History…'; }
  else if (MM.reuse) { done = true; step = 'Compared before: the saved result is shown (no new search)'; }
  else {
    const st = CMP_AUD.st || {}, s = st.status;
    if (s === 'done') { done = true; step = 'Complete: the result is below'; }
    else if (s === 'none' && MM.free) { if (MM.free.state === 'done') { done = true; step = MM.free.reason === 'off' ? 'Complete: the free result is below' : 'Free check shown: ' + ((MM_WHY[MM.free.reason] || (() => ''))() || 'the full audit could not run'); } else step = 'Checking with the audit rules, your links and open web data…'; }
    else if (['error', 'failed', 'cancelled'].includes(s)) { done = true; step = 'The full audit could not run'; }
    else if (s === 'preparing') step = 'Sending the hotels to the audit runner…';
    else if (s === 'queued') step = 'Waiting for the audit runner…';
    else if (s === 'processing') { if (!RUN.procAt) RUN.procAt = Date.now(); const p = (Date.now() - RUN.procAt) / 1000; step = p < 45 ? 'Searching Booking.com, Expedia and Hotels.com…' : p < 70 ? 'Searching also / formerly known as…' : 'Writing the result…'; }
    else step = 'Starting…';
  }
  if (done && !RUN.end && /^Complete|saved result|^Saved in your History/i.test(step)) { RUN.ok = true; if (RUN.kind !== 'hidden') mmDone(MM_FULL_AUDIT ? 'Full audit' : 'Free check', Date.now() - RUN.at); }
  if (done) mmRunEnd(false);
  const ms = (RUN.end || Date.now()) - RUN.at, expect = MM_FULL_AUDIT ? 80000 : 10000;
  box.classList.remove('hidden'); box.classList.toggle('done', done);
  $('mmrunspin').classList.toggle('hidden', done);
  $('mmrunkind').textContent = RUN.kind === 'hidden' ? 'Compare' : MM_FULL_AUDIT ? 'Full audit' : 'Free check';
  $('mmrunstep').textContent = step;
  $('mmrunclk').textContent = (done ? (RUN.ok ? 'Complete in ' : 'Ended after ') : 'Running… ') + cmpAudClock(ms);
  $('mmrunbar').style.width = (done ? 100 : Math.min(95, 100 * (1 - Math.exp(-1.2 * ms / expect)) / (1 - Math.exp(-1.2)))) + '%';
}
setInterval(mmRunTick, 500);
function mmAiBar() {   // Check with AI for the hotels typed on the Compare page, before or without running anything
  const b = $('mmaibar'); if (!b) return;
  const hs = CMP.hotels.map(mmHotel).filter(Boolean);
  b.innerHTML = hs.length >= 2 ? (mmPromptBatches(hs).length > 1 ? mmBatchesHtml(hs) : mmAiHtml(hs, '', '', 'Check these hotels with AI:')) + '<div id="mmaisaved"></div>' : ''; mmWire(b); mmFoldApply();
  clearTimeout(mmAiBar.t); mmAiBar.t = setTimeout(mmAiSavedBar, 600);
}
function mmMainHtml(R0) { return mmIdsHtml(R0) + mmMainHtml0(R0); }
function mmMainHtml0(R0) {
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
// The Check with AI prompt: the audit's own rules (BRIEF.md / BRIEF_REJ.md and decide.py), double web first, the OYO / Capital O rule,
// no guessed links, and one fixed short answer format, so Claude, ChatGPT, Gemini and Duck.ai all answer the same way.
const MM_PF = [['Name', 'HotelName'], ['Address', 'Line1'], ['Address 2', 'Line2'], ['City', 'CityName'], ['State', 'StateName'], ['Postal code', 'ZipCode'], ['Country', 'CountryName'],
  ['Lat / Long', h => h.Lat != null && h.Long != null && h.Lat !== '' ? `${h.Lat}, ${h.Long}` : ''], ['Phone', 'Phones'], ['Website', 'Website'], ['Email', 'Email'], ['Stars', 'StarRating'],
  ['Supplier', 'SupplierName'], ['Supplier hotel ID', 'SupplierHotelId'], ['UnicaId', 'UnicaId'], ['Master ID', 'ExtMasterId']];
// the hotel's whole stored address on one line (only the parts we have; nothing is invented)
const MM_ADDR_KEYS = ['Line1', 'Line2', 'Area', 'District', 'Locality', 'Neighborhood', 'CityName', 'StateName', 'ZipCode', 'CountryName'];
const mmFullAddr = h => { const seen = new Set(); return MM_ADDR_KEYS.map(k => String((h && h[k]) ?? '').trim()).filter(v => v && !seen.has(v.toLowerCase()) && seen.add(v.toLowerCase())).join(', '); };
function mmPromptHotel(h, k, num) {
  const fa = mmFullAddr(h), f0 = MM_PF.map(([l, g]) => [l, String((typeof g === 'function' ? g(h) : h[g]) ?? '').trim()]).filter(x => x[1]);
  const links = Object.values((CMP.hotels[k] && CMP.hotels[k].links) || {}).filter(Boolean);
  const iso = mmIso(h), pc = mmPhoneCode(h), fa2 = fa && iso ? `${fa} (${iso.iso})` : fa;
  const at = f0.length && f0[0][0] === 'Name' ? 1 : 0, f1 = fa2 && fa !== String(h.CityName || '').trim() ? [...f0.slice(0, at), ['Full address', fa2], ...f0.slice(at)] : f0;
  const ci = f1.findIndex(x => x[0] === 'Country'), extra = [iso ? ['Country code', iso.iso + (iso.from === 'name' ? ' (from the country name)' : '')] : null, pc ? ['Phone country code', pc] : null].filter(Boolean);
  const f = ci >= 0 ? [...f1.slice(0, ci + 1), ...extra, ...f1.slice(ci + 1)] : [...f1, ...extra];
  return `Hotel ${num || k + 1}\n` + f.map(([l, v]) => `- ${l}: ${v}`).join('\n') + (links.length ? `\n- Listing links given by the user: ${links.join(' ')}` : '');
}
// 3+ hotels: the question is whether ALL of them are the same single hotel (each compared with hotel 1). Long lists are split into
// batches of hotel 1 + up to 5 others, keeping the hotel numbers of the page.
const MM_BATCH = 5;
function mmPromptBatches(hs) {
  if (hs.length <= MM_BATCH + 1) return [{ hs, nums: hs.map((h, k) => k + 1) }];
  const out = []; for (let a = 1; a < hs.length; a += MM_BATCH) { const idx = [0, ...hs.slice(a, a + MM_BATCH).map((h, k) => a + k)]; out.push({ hs: idx.map(i => hs[i]), nums: idx.map(i => i + 1) }); }
  return out;
}
function mmPrompt(hs, mode, ai, nums, batch) {   // hs: hotels (objects from the Compare tab, or {HotelName, CityName} from history); ai: which AI (its own first line)
  const n = hs.length, rej = (mode || MODE) === 'rej', oyo = hs.some(h => MM_OYO_RX.test(h.HotelName || '')), N = nums || hs.map((h, k) => k + 1), others = N.slice(1);
  const L = a => a.length === 1 ? String(a[0]) : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  return mmAiFirst(ai) + `You are checking hotel records for a hotel-mapping audit. ${n === 2 ? `Decide if these 2 hotels are the same property.` : `Decide whether ALL these ${n} hotels are the same single hotel: compare hotel ${L(others)} with Hotel 1, one by one.${batch ? ` (Part ${batch}: the list is longer, so only some hotels are here.)` : ''}`} Follow the rules exactly and answer only in the format at the end.

${hs.map((h, k) => mmPromptHotel(h, k, N[k])).join('\n\n')}
${rej ? '\nThe team kept these as separate hotels. Check if they are really one hotel.\n' : ''}
BROWSING
- You must open web pages to answer. If you cannot browse the web, reply only: "I cannot browse the web, so I cannot check this." Do not guess.
- Never invent or guess a link. Give a link only if you opened it and it is that hotel's own property page on that site (not a search page, a city page, a list or a map).

RULE 1 - DOUBLE WEB (do this first, for every hotel)
- Search Booking.com, Expedia and Hotels.com for each hotel: "<hotel name> <city> booking.com", "<hotel name> <city> expedia", "<hotel name> <city> hotels.com". Then try without the country, with the street address, and with the other hotel's name.
- For each site give each hotel's own property page, with the exact name and address shown on that page. If not found, write exactly "Not found".
- Double web = ONE site has 2 separate listings (2 different property IDs or pages) of these hotels. Then the answer is Different. Any difference in the listing name or address counts, even a capital letter, a hyphen or a missing word.
- The same property ID in another language or country version (for example expedia.ie and expedia.com) is the same listing: list it once.
- A Booking.com link that only redirects to a renamed property is not a second listing; it is also-known-as proof.
- Other sites never make a double web. They are proof only.

RULE 2 - NO DOUBLE WEB
- Name and address exactly the same: Same.
- Also / formerly known as: search "<name 1>" formerly, "<name 2>" also known as, "<name 1>" "<name 2>", "<name 1>" renamed, on any website. A name counts as confirmed only if a reliable page clearly shows both names are one property (100% rule). One property page that shows both names counts. If only the address differs, a page with just the shared name is not proof.
- Confirmed also-known-as with no double web: Same.
- A different street number or building number alone never proves different properties. Check the map position, the street and the listings first.
- Nothing links them: Different.

RULE 3 - OYO / CAPITAL O${oyo ? ' (these are OYO / Capital O hotels: this check is compulsory)' : ' (compulsory when a hotel is OYO, Capital O, Collection O, Townhouse, Flagship, Spot On, Silver Key or Sunday)'}
- Find the OYO ID (the number in the name, for example Capital O 14451) and every former or alternate name, from anywhere on the web (OYO pages, booking sites, Google, maps, travel sites).
- Same OYO ID at the same address is strong proof of the same property. Use the 100% rule: only names and links that a reliable page clearly confirms count as confirmed.

RULE 4 - FIELD CHECK (always, before the verdict)
- Compare the two records field by field and mark each Match, Mismatch or Missing:
  Name: the whole name (spelling variants, brand prefixes, "The", abbreviations like St. = Saint count as the same).
  Address: street and number, area, city, state or region, postal code.
  Country: the country in each address.
  Country code: the country code and the phone country code (for example +91, +971) of each hotel.
- A different country code means a strong mismatch: write it clearly, for example "Different country code: +91 vs +971, likely NOT the same hotel".
- Also flag a country code or phone code that does not fit the country in the address (data error), and a country or country code missing on one side.

CONFIDENCE
- High: a double web, or one listing per site for both hotels, or confirmed also-known-as. Medium: one strong proof only. Low: weak or conflicting evidence. Always choose Same or Different, even when it is Low.

ANSWER FORMAT (only this, no other text, no explanation, no filler)
${n > 2 ? `Overall: "All ${n} are the same hotel", or "Not all the same: hotels <numbers> are different" with the reason for each (name, address, country or country code mismatch)
Unsure: <hotel numbers you could not decide>, or None
Groups: which hotels are the same as each other, for example "Hotels 1, 2, 4 are the same; 3 and 7 are one other hotel"
${others.map(j => `Hotel ${j} vs Hotel 1: Same or Different - <short reason>`).join('\n')}
` : ''}Verdict: Same or Different${n > 2 ? ' (Same only if ALL these hotels are the same hotel)' : ''}
Confidence: High, Medium or Low
Reason: one line
Field check${n > 2 ? ' (each hotel against Hotel 1; one line per hotel and field, e.g. "- Hotel 3 country code: Mismatch - +91 vs +971")' : ''}:
- Name: Match, Mismatch or Missing - <short note>
- Address: Match, Mismatch or Missing - <short note>
- Country: Match, Mismatch or Missing - <short note>
- Country code: Match, Mismatch or Missing - <codes of both hotels; flag a different code>
${hs.map((h, k) => `Hotel ${N[k]} - ${h.HotelName}
- Booking.com: <link> or Not found
- Expedia: <link> or Not found
- Hotels.com: <link> or Not found`).join('\n')}
(If one site has 2 listings, give both links on that line and add "Double web".)
Double web: <site>: <link 1> and <link 2>, or None
Also known as: <name> - <proof link> (source), one per line, or Not found
Possible, not confirmed: <name> - <link>, or None
Proof links: <link> - what it shows, one per line, or None
If the evidence is weak, add one last line: Manual check recommended: <short reason>`;
}
function mmAiHtml(hs, label, conf, title, mode, nums, batch) {
  hs = (hs || []).filter(h => h && h.HotelName); if (hs.length < 2) return '';
  const unsure = /^low$/i.test(conf || ''), id = 'ai' + (++MM_AIN); MM_AIHS[id] = { hs, mode };
  const pr = mmPrompt(hs, mode, undefined, nums, batch);
  const g = encodeURIComponent(hs.map(h => `"${h.HotelName}"`).join(' ') + ' ' + ((hs.find(h => h.CityName) || {}).CityName || '') + ' booking.com OR expedia OR hotels.com');
  // Claude and ChatGPT take the prompt in the link; Gemini and Duck.ai do not, so the prompt is copied and the person pastes it.
  // Each AI gets its own first line (turn on / use web search) and a short tip under its button.
  const ai = (name, url, pre) => { const p = mmPrompt(hs, mode, name, nums, batch), q = encodeURIComponent(p);
    return `<span class="mmaib"><a class="sm btn ghost" href="${pre ? url + q : url}" target="_blank" rel="noopener" data-mmaicp="${esc(p)}" data-ai="${name}"${pre ? '' : ' data-paste="1"'}>Open in ${name}</a><span class="mmaitip">${esc(MM_AI_TIP[name])}</span></span>`; };
  return `<div class="mmai${unsure ? ' unsure' : ''}"><div class="mmaitop"><span class="mmaih">${title ? esc(title) : unsure ? 'Not sure? Check with AI:' : 'Check with AI:'}</span> <button type="button" class="link mmfl" data-fold="aibar" data-what=""></button></div>
    <div data-foldbox="aibar"><div class="mmaibtns">${ai('Claude', 'https://claude.ai/new?q=', true)}${ai('ChatGPT', 'https://chatgpt.com/?q=', true)}${ai('Gemini', 'https://gemini.google.com/app', false)}${ai('Duck.ai', 'https://duck.ai/', false)}</div>
    <div class="mmaibtns"><a class="sm btn ghost" href="https://www.google.com/search?q=${g}" target="_blank" rel="noopener">Search on Google</a>
    <button type="button" class="sm ghost" data-mmcopy="${esc(pr)}">Copy prompt</button>
    <button type="button" class="sm" data-mmpaste="${id}">Paste the AI's answer</button></div>
    ${mmClaudeOn() ? `<div class="mmaibtns mmask" data-mmaskbox="${id}"><button type="button" class="sm" data-mmask="${id}" data-v="${esc(label || '')}" data-c="${esc(conf || '')}">Ask Claude (admin)</button> <span class="mmaskst sub" data-mmaskst="${esc(cmpPKey(hs[0], hs[1]))}">Puts this pair in the "Needs Claude" queue. Claude checks it only when the admin asks it to process the queue in her Claude chat, so it can take hours.</span></div>` : ''}
    <div class="sub mmainote">Without web search the AI can give a wrong answer. Paste its answer back here: MapMate checks every link with the audit's property-page check.</div></div></div>`;
}
async function mmCopy(t) {   // clipboard, with an old-browser fallback
  try { await navigator.clipboard.writeText(t); return true; } catch (e) {}
  try { const x = document.createElement('textarea'); x.value = t; x.style.position = 'fixed'; x.style.opacity = '0'; document.body.appendChild(x); x.select(); const ok = document.execCommand('copy'); x.remove(); return ok; } catch (e) { return false; }
}
function mmWire(root) {
  root.querySelectorAll('[data-mmagain]').forEach(b => b.onclick = () => { const id = MM.reuse && MM.reuse.id; MM.reuse = null; MM.force = true; MM.previousOf = id; mmRunBegin('full'); cmpRun(undefined, true); });
  root.querySelectorAll('[data-mmask]').forEach(b => b.onclick = () => mmClaudeAsk(b));
  if (mmClaudeOn()) mmClaudePaint(root);
  root.querySelectorAll('[data-mmpaste]').forEach(b => b.onclick = () => { const x = MM_AIHS[b.dataset.mmpaste]; if (x) mmAiPaste(x.hs, x.mode); });
  root.querySelectorAll('[data-mmcopy]').forEach(b => b.onclick = async () => { if (await mmCopy(b.dataset.mmcopy)) toast('Prompt copied. Paste it (Ctrl+V) in any AI chat.'); else prompt('Copy the prompt:', b.dataset.mmcopy); });
  // the chat opens with the prompt in the link; it is ALSO copied, in case that site shows an empty box (then paste it)
  root.querySelectorAll('[data-mmaicp]').forEach(a => a.addEventListener('click', () => { mmCopy(a.dataset.mmaicp).then(ok => { if (ok) toast(a.dataset.paste ? 'Prompt copied, paste it (Ctrl+V)' : `Prompt copied. If the ${a.dataset.ai} box is empty, paste it (Ctrl+V).`); else if (a.dataset.paste) prompt('Copy the prompt, then paste it (Ctrl+V):', a.dataset.mmaicp); }); }));
  root.querySelectorAll('[data-mmfull]').forEach(b => b.onclick = () => { window.scrollTo({ top: 0, behavior: 'smooth' }); mmGoFull(); });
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
  showPage('compare'); mmRunEnd(true);
  CMP_AUD.gen++; cmpAudStop(); const gen = CMP_AUD.gen;
  if (CMP.running) { CMP.stop = true; if (CMP.ctl) CMP.ctl.abort(); }
  MODE = c.mode === 'rej' ? 'rej' : 'dup'; paintMode();
  const pr = (c.raw || []).filter(x => x && x.row);
  if (pr.length >= 2) { PASTE.on = false; mmInputTab(true); PASTE.text = ''; PASTE.rows = pr.map(x => x.row); PASTE.how = 'Rows from History.'; mmPasteSync(); mmPaintInputTab(); }
  else if (PASTE.on) mmInputTab(false);
  CMP.hotels = PASTE.on ? CMP.hotels : (c.raw || []).map(x => ({ t: x.t || '', links: x.links || {} })); if (CMP.hotels.length < 2) CMP.hotels = (c.hotels || []).map(h => ({ t: [h.HotelName, h.Line1, h.CityName, h.CountryName].filter(Boolean).join(', '), links: {} }));
  cmpPaintInputs(); CMP.res = null; CMP.web = null; CMP.tab = 'result';
  const hs = c.hotels || [];
  MM.hidden = null;
  if (c.result_hidden || !mmSees() || !MM_FULL_AUDIT) { MM.cur = { id: c.id, kind: c.kind }; MM.reuse = null; MM.free = null; MM.hidden = { hs, state: 'done', saved: true }; cmpPaint(); return; }
  Object.assign(CMP_AUD, { job: c.job_id ? { id: c.job_id } : null, rows: [], st: { status: 'none' }, err: '', at: Date.parse(c.started_at || c.created_at), R: { hs, mode: c.mode, pairs: cmpPairs(hs.length).map(([i, j]) => ({ i, j })) } });
  MM.cur = c; MM.reuse = null; MM.free = null; MM.prev = null; MM.states = {}; MM.alias = {};
  if (c.kind === 'reused') { MM.reuse = c; CMP_AUD.rows = (c.previous || []).map(x => x && x.row ? x.row : { verdict: x ? x.verdict : 'Needs Manual Check', data: {} }); }
  else if (c.status === 'done') { CMP_AUD.rows = (c.result || []).map(r => ({ verdict: r.verdict, data: r.data || {} })); CMP_AUD.st = { status: 'done' }; }
  else if (['queued', 'running'].includes(c.status)) { CMP_AUD.st = { status: 'queued' }; CMP_AUD.poll = setInterval(() => cmpAudPoll(gen), 1000); }
  if (c.free_result) MM.free = { reason: c.reason, state: 'done', saved: true, rows: c.free_result };
  else if (c.status === 'failed') MM.free = { reason: 'failed', state: 'done', saved: true, rows: [] };
  const runFree = !c.free_result && c.kind === 'free' && c.status === 'free';   // e.g. a user's Compare while results were hidden: the admin gets the free check now
  if (c.previous_of && c.previous) MM.prev = c.previous;
  (c.states || []).forEach(s => { if (s && s.key) MM.states[s.key] = s; });
  await mmLoadStates();
  $('cmpout').classList.remove('hidden'); cmpPaint();
  if (CMP_AUD.poll) cmpAudPoll(gen);
  const n = hs.length; if (n >= 2) cmpRun();   // the quick look again (Extra info, map); the saved result above does not change
  if (runFree && n >= 2 && MM_FULL_AUDIT) mmStartFree('off', gen);
}

// ---------- history ----------
const H = { q: '', hidden: false, rows: [] };
const mmHow = c => c.kind === 'reused' ? 'Saved result' : c.status === 'failed' ? 'Failed' : ['queued', 'running'].includes(c.status) ? 'Running' : c.kind === 'free' ? (c.reason === 'fast' ? 'Fast check' : 'Free check') : 'Full audit';
const mmVerdChips = vs => (vs || []).map(x => { const v = x.verdict === 'Same' ? 'Same' : x.verdict === 'Different' ? 'Different' : (x.verdict || '?'); return `<span class="verd ${v === 'Same' ? 'v-same' : 'v-diff'}" title="${esc(x.confidence ? 'Confidence: ' + x.confidence : '')}">${esc(v)}</span>${x.manual ? ` <span class="mmchk" title="${esc('Manual check recommended: ' + x.manual)}">check</span>` : ''}`; }).join(' ');
async function pgHistory(all) {
  const box = $(all ? 'allhistBody' : 'histBody');
  box.innerHTML = `<div class="filters"><input type="text" class="hq" placeholder="Search hotel names and cities${all ? ', users' : ''}…" value="${esc(H.q)}"><label class="sub"><input type="checkbox" class="hh" ${H.hidden ? 'checked' : ''}> Show hidden</label></div><div class="mmaihw"></div><div class="hl sub">Loading…</div>`;
  const loadAi = async () => { const w = box.querySelector('.mmaihw'); if (!w) return; w.innerHTML = await mmAiHistHtml(all, H.hidden, H.q); mmAiHistWire(w, loadAi); mmFoldApply(); };
  const load = async () => {
    loadAi();
    let rows; try { rows = await rpc('mapmate_history', { p_q: H.q, p_hidden: H.hidden, p_all: all, p_limit: 300 }); } catch (e) { box.querySelector('.hl').textContent = e.message; return; }
    // a full audit that finished while nobody had it open: save its result now (the runner does not call MapMate)
    const stale = rows.filter(c => ['queued', 'running'].includes(c.status)).slice(0, 10);
    if (stale.length && !load.again) { load.again = true; await Promise.all(stale.map(c => rpc('mapmate_finish', { p_compare: c.id }).catch(() => null))); return load(); }
    load.again = false;
    box.querySelector('.hl').outerHTML = rows.length ? `<div class="tbl-wrap hl"><table class="mmtbl"><thead><tr><th>Date</th>${all ? '<th>User</th>' : ''}<th>Hotels</th><th>Task</th><th>Result</th><th>How</th><th></th></tr></thead><tbody>${rows.map(c => `<tr class="${c.hidden ? 'mmhid' : ''}">
      <td>${esc(fmtDT(c.created_at))}</td>${all ? `<td>${esc(c.name || c.email)}</td>` : ''}<td>${(c.hotels || []).map((h, k) => `${k + 1}. ${esc(h)} <span class="sub">${esc((c.cities || [])[k] || '')}</span>`).join('<br>')}${mmHasIds(c.hotels_full) ? `<div><button type="button" class="link" data-fold="h${c.id}" data-folddef="1" data-what="pasted data"></button></div><div data-foldbox="h${c.id}" data-folddef="1" class="hidden mmhrows">${(c.hotels_full || []).map((h, k) => `${k + 1}. ${[h.UnicaId && 'UnicaId ' + h.UnicaId, h.SupplierName, h.SupplierHotelId && 'ID ' + h.SupplierHotelId, h.Lat != null && `${h.Lat}, ${h.Long}`, [h.Line1, h.CityName, h.CountryName].filter(Boolean).join(', ')].filter(Boolean).map(esc).join(' · ')}`).join('<br>')}</div>` : ''}</td>
      <td>${c.mode === 'rej' ? 'Rejected' : 'Duplicate'}</td><td>${c.result_hidden ? '<span class="sub">Hidden by the admin: use Check with AI</span>' : mmVerdChips(c.verdicts)}</td><td>${esc(mmHow(c))}${c.previous_of ? ' <span class="sub">(check again)</span>' : ''}${c.hidden ? ' <span class="sub">· hidden</span>' : ''}</td>
      <td class="mmact"><button class="sm" data-ho="${c.id}">Open</button><button class="sm ghost" data-hai="${c.id}">Check with AI</button><button class="sm ghost" data-hh="${c.id}" data-v="${c.hidden ? 0 : 1}">${c.hidden ? 'Unhide' : 'Hide'}</button>${all ? `<button class="sm ghost danger" data-hd="${c.id}">Delete</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="hl sub">${H.q ? 'Nothing matches your search.' : 'No Compares yet.'}</div>`;
    mmFoldApply();
    box.querySelectorAll('[data-ho]').forEach(b => b.onclick = () => mmOpen(b.dataset.ho));
    box.querySelectorAll('[data-hai]').forEach(b => b.onclick = () => { const c = rows.find(x => String(x.id) === b.dataset.hai); if (!c) return;
      const hs = (c.hotels_full && c.hotels_full.length ? c.hotels_full : (c.hotels || []).map((h, k) => ({ HotelName: h, CityName: (c.cities || [])[k] || '' })));
      modal({ title: 'Check with AI', body: `<div class="sub" style="margin-bottom:8px">${hs.map((h, k) => `${k + 1}. ${esc(h.HotelName)} <span class="sub">${esc(h.CityName || '')}</span>`).join('<br>')}</div>${mmAiHtml(hs, '', '', '', c.mode)}`, buttons: [{ label: 'Close', cls: 'ghost', value: null }], onOpen: m => mmWire(m) }); });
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
  if (u.wait_until) p.push(`<span class="mmpill warn">Waiting until ${esc(fmtDT(u.wait_until))}</span>`);
  p.push(u.app_code && u.has_password ? '<span class="mmpill ok">Set up</span>' : u.app_code ? '<span class="mmpill warn">App set up, no password yet</span>' : '<span class="mmpill warn">Not set up yet</span>');
  return p.join(' ');
}
async function mmResetCode(email, then) {   // for someone with neither the password nor the phone: a one-time code, shown once; their old sign-in keeps working until they finish
  if (!await confirmBox('Give a reset code?', `First check that it is really <b>${esc(email)}</b> who is asking: call them or speak to them. Anyone with this code can reset this account.`, 'It is them, show the code', 'Cancel')) return;
  let d; try { d = await rpcSave('mapmate_admin_reset_code', { p_email: email }, 'Reset code made'); } catch (e) { toast(String(e.message).replace(/^MAPMATE_\w+: /, '')); return; }
  const v = await modal({ title: 'Reset code', body: `<div>For <b>${esc(email)}</b>. Works once, until ${esc(fmtDT(d.expires_at))}. It is not shown again.</div><div class="mmrcode">${esc(d.code)}</div><div class="sub">On the sign-in page they press "Lost or broken authenticator? Get a new QR code", type their email, choose "Admin code" and type it. Then they scan a new QR code and choose a new password.</div>`,
    buttons: [{ label: 'Close', cls: 'ghost', value: null }, { label: 'Copy code', value: 'copy' }] });
  if (v === 'copy') { try { await navigator.clipboard.writeText(d.code); toast('Reset code copied.'); } catch (e) { toast('Could not copy. The code is ' + d.code); } }
  if (then) then();
}
async function mmReset(email, then) {   // one click (+ confirm): they set up again from the sign-in page
  if (!await confirmBox('Reset sign-in?', `${esc(email)} is signed out everywhere. Their password and authenticator stop working. Next time they press Proceed on the sign-in page they scan a new QR code and choose a new password.`, 'Reset sign-in', 'Cancel', true)) return;
  try { await rpcSave('mapmate_admin_reset', { p_email: email }, 'Sign-in reset'); } catch (e) { toast(e.message); return; }
  toast(`${email} can set up again from the sign-in page.`); if (then) then();
}
async function pgUsers() {
  const box = $('usersBody'); box.innerHTML = '<div class="sub">Loading…</div>';
  let us; try { us = await rpc('mapmate_admin_users'); } catch (e) { box.innerHTML = `<div class="msg bad">${esc(e.message)}</div>`; return; }
  box.innerHTML = `<form class="filters mmadd" id="uadd"><input type="email" id="uemail" placeholder="name@vervotech.com" required><input type="text" id="uname" placeholder="Full name"><select id="urole"><option value="user">User</option><option value="admin">Admin</option></select><button class="sm" type="submit">Add user</button></form>
    <div class="tbl-wrap"><table class="mmtbl"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Sign-in</th><th>Compares</th><th>Today</th><th>Last sign-in</th><th></th></tr></thead><tbody>${us.map(u => `<tr class="${u.status === 'blocked' ? 'mmhid' : ''}">
      <td>${esc(u.name || '')}${u.is_new ? ' <span class="newtag">New</span>' : ''}${u.self ? '<br><span class="sub">joined by themselves</span>' : ''}</td><td>${esc(u.email)}</td><td>${u.role === 'admin' ? '<b>Admin</b>' : 'User'}</td><td>${u.status === 'blocked' ? '<span class="mis">Blocked</span>' : 'Active'}${u.sessions ? ` <span class="sub">· ${u.sessions} device${u.sessions > 1 ? 's' : ''}</span>` : ''}</td>
      <td>${mmSignState(u)}</td>
      <td>${u.compares}</td><td>${u.today}</td><td>${u.last_login ? esc(fmtDT(u.last_login)) : '<span class="sub">never</span>'}</td>
      <td class="mmact">${u.wait_until ? `<button class="sm ghost" data-uw="${esc(u.email)}">Clear wait</button>` : ''}${u.email !== ME.email && u.app_code && u.has_password && u.status === 'active' ? `<button class="sm ghost" data-ul="${esc(u.email)}">Give reset code</button>` : ''}${u.email === ME.email ? '<span class="sub">you</span>' : `<button class="sm ghost" data-ur="${esc(u.email)}" data-v="${u.role === 'admin' ? 'user' : 'admin'}">${u.role === 'admin' ? 'Make user' : 'Make admin'}</button><button class="sm ghost" data-us="${esc(u.email)}" data-v="${u.status === 'blocked' ? 'active' : 'blocked'}">${u.status === 'blocked' ? 'Unblock' : 'Block'}</button>${u.role === 'admin' ? '' : `<button class="sm ghost danger" data-ux="${esc(u.email)}">Remove completely</button>`}`}</td></tr>`).join('')}</tbody></table></div>
    <div class="sub" style="margin-top:8px">Anyone with an allowed company email (Settings) can set themselves up: they open MapMate, type their email and press Proceed, scan the QR code with Microsoft or Google Authenticator and choose a password. Then they stay signed in on that browser for a year and sign in with their password or the app code; admins always need both. You get a notification for every new person, and they show a "New" tag here for 7 days. People can reset their own sign-in on the sign-in page if they still have their password or their old app (admins need both). Use "Give reset code" for someone who has neither, after checking it is really them. Blocking or removing someone signs them out on every device at once.</div>`;
  box.querySelectorAll('[data-uw]').forEach(b => b.onclick = async () => { try { await rpcSave('mapmate_admin_clear_wait', { p_email: b.dataset.uw }, 'Wait cleared'); } catch (e) { toast(e.message); return; } pgUsers(); });
  box.querySelectorAll('[data-ul]').forEach(b => b.onclick = () => mmResetCode(b.dataset.ul, pgUsers));
  const set = async (email, patch, ok) => { const u = us.find(x => x.email === email); try { await rpcSave('mapmate_admin_user_set', { p_email: email, p_name: u ? u.name : '', p_role: patch.role || u.role, p_status: patch.status || u.status }, ok); } catch (e) { toast(e.message); return; } pgUsers(); };
  box.querySelectorAll('[data-ur]').forEach(b => b.onclick = async () => { if (await confirmBox('Change role?', `${esc(b.dataset.ur)} becomes ${b.dataset.v === 'admin' ? 'an admin (sees everything and can change settings)' : 'a normal user'}.`, 'Change', 'Cancel')) set(b.dataset.ur, { role: b.dataset.v }, 'Role changed'); });
  box.querySelectorAll('[data-us]').forEach(b => b.onclick = async () => { if (b.dataset.v === 'active' || await confirmBox('Block this user?', `${esc(b.dataset.us)} is signed out now and cannot sign in until unblocked.`, 'Block', 'Cancel', true)) set(b.dataset.us, { status: b.dataset.v }, b.dataset.v === 'active' ? 'Unblocked' : 'Blocked'); });
  box.querySelectorAll('[data-ux]').forEach(b => b.onclick = async () => { if (!await confirmBox('Remove this person completely?', `${esc(b.dataset.ux)} is signed out on every device, and their password and authenticator setup are wiped. They disappear from this list and cannot sign in or set up again. Their saved Compares stay in All history.`, 'Remove completely', 'Cancel', true)) return;
    try { await rpcSave('mapmate_admin_user_remove', { p_email: b.dataset.ux }, 'Removed'); } catch (e) { toast(e.message); return; } pgUsers(); });
  $('uadd').onsubmit = async e => { e.preventDefault(); const email = $('uemail').value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('Enter a valid email.'); return; }
    try { await rpcSave('mapmate_admin_user_set', { p_email: email, p_name: $('uname').value.trim(), p_role: $('urole').value, p_status: 'active' }, 'User added'); } catch (er) { toast(er.message); return; }
    toast(`${email} is added. They open MapMate, type this email and press Proceed to set up.`); pgUsers(); };
}
// ---------- admin: sign-ins ----------
async function pgSignins() {
  const box = $('signinsBody'); box.innerHTML = '<div class="sub">Loading…</div>';
  let ss; try { ss = await rpc('mapmate_admin_sessions'); } catch (e) { box.innerHTML = `<div class="msg bad">${esc(e.message)}</div>`; return; }
  const dev = ua => { ua = String(ua || ''); const b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser'; const o = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone / iPad' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : ''; return `${b}${o ? ' on ' + o : ''}`; };
  let rs = null; try { rs = await rpc('mapmate_admin_resets'); } catch (e) {}
  const RP = { password: 'password', app_code: 'code from the old app', 'password+app_code': 'password and old app code', admin_code: 'code from an admin' };
  const RS = { finished: '<b>Finished</b>', open: 'Open', replaced: 'Replaced or cancelled', expired: 'Not finished' };
  const rlog = `<h3 class="mmh3">Sign-in resets</h3>${!rs ? '<div class="sub">The reset log could not be loaded.</div>' : rs.length ? `<div class="tbl-wrap"><table class="mmtbl" id="rlog"><thead><tr><th>When</th><th>Account</th><th>What</th><th>Result</th></tr></thead><tbody>${rs.map(x => `<tr><td>${esc(fmtDT(x.created_at))}</td><td>${esc(x.name || x.email)}<br><span class="sub">${esc(x.email)}</span></td><td>${x.kind === 'approval' ? `Reset code given by ${esc(x.by || '')}` : `New QR code shown, proved with ${esc(RP[x.proof] || x.proof || '')}`}</td><td>${RS[x.state] || esc(x.state)}${x.used_at ? ` <span class="sub">${esc(fmtDT(x.used_at))}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="sub">No resets yet.</div>'}`;
  let ts = null; try { ts = await rpc('mapmate_admin_tries'); } catch (e) {}
  const tlog = `<h3 class="mmh3">Failed tries</h3>${!ts ? '<div class="sub">The log of failed tries could not be loaded.</div>' : ts.length ? `<div class="tbl-wrap"><table class="mmtbl" id="tlog"><thead><tr><th>When</th><th>Account</th><th>Step</th><th>Real reason</th><th>Network address</th></tr></thead><tbody>${ts.map(x => `<tr><td>${esc(fmtDT(x.at))}</td><td>${esc(x.name || x.email)}<br><span class="sub">${esc(x.email)}</span></td><td>${esc(x.step)}</td><td>${esc(x.reason || '')}</td><td>${esc(x.ip)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="sub">No failed tries yet.</div>'}<h3 class="mmh3">Devices</h3>`;
  box.innerHTML = rlog + tlog + (ss.length ? `<div class="tbl-wrap"><table class="mmtbl"><thead><tr><th>Signed in</th><th>User</th><th>Device</th><th>Last seen</th><th>Status</th><th></th></tr></thead><tbody>${ss.map(s => `<tr class="${s.active ? '' : 'mmhid'}">
    <td>${esc(fmtDT(s.created_at))}</td><td>${esc(s.name || s.email)}<br><span class="sub">${esc(s.email)}</span></td><td>${esc(dev(s.user_agent))}</td><td>${esc(fmtDT(s.last_seen))}</td>
    <td>${s.active ? `Active <span class="sub">until ${esc(fmtDate(s.expires_at))}</span>` : `Ended <span class="sub">${esc(fmtDT(s.ended_at || s.expires_at))}${s.ended_by ? ' · ' + esc(s.ended_by) : ''}</span>`}</td>
    <td>${s.active ? (s.this ? '<span class="sub">this device</span>' : `<button class="sm ghost" data-se="${s.id}">End session</button>`) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="sub">No sign-ins yet.</div>');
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
  ['max_hotels', 'Hotels per Compare (2 to 10)', 'Each hotel is checked against hotel 1: 4 hotels = 3 pairs, 10 hotels = 9 pairs, with one overall verdict on top.'],
  ['trust_users', 'Users needed for a trusted result', 'Different users who must agree.'],
  ['trust_ratio', 'Agreement ratio', 'The agreeing side must outnumber the other side by at least this much (3 = 3 to 1).'],
  ['session_days', 'Stay signed in (days)', 'A session ends after this many days without a visit.'],
  ['self_join_per_hour', 'New people per hour', 'At most this many new people can set themselves up in one hour (protection against misuse).']];
const MM_TSET = [
  ['allowed_domains', 'Allowed email domains', 'Only emails ending in these domains can set themselves up. Separate several with commas, for example vervotech.com.', v => (Array.isArray(v) ? v : []).join(', ')],
  ['join_code', 'Team join code (optional)', 'If set, a new person must also type this code the first time (share it with the team yourself). Leave empty to switch it off.', v => typeof v === 'string' ? v : '']];
async function pgSettings() {
  const box = $('settingsBody'); await loadMe().catch(() => {}); const s = (ME && ME.settings) || {};
  const cc = await mmConnectorHtml();
  box.innerHTML = mmVisHtml() + cc + `<h3 class="mmh3">Who can join</h3><div class="mmset">${MM_TSET.map(([k, t, d, f]) => `<label class="mmsetrow"><span><b>${esc(t)}</b><br><span class="sub">${esc(d)}</span></span><input type="text" data-tk="${k}" value="${esc(f(s[k]))}" placeholder="${k === 'join_code' ? 'off' : 'vervotech.com'}"><button class="sm" data-ts="${k}">Save</button></label>`).join('')}</div>
    <h3 class="mmh3">Limits</h3><div class="mmset">${MM_SET.map(([k, t, d]) => `<label class="mmsetrow"><span><b>${esc(t)}</b><br><span class="sub">${esc(d)}</span></span><input type="number" min="0" step="1" data-sk="${k}" value="${esc(s[k] ?? '')}"><button class="sm" data-ss="${k}">Save</button></label>`).join('')}</div>`;
  mmConnectorWire(box, pgSettings); mmVisWire(box, pgSettings); mmFoldApply();
  box.querySelectorAll('[data-ts]').forEach(b => b.onclick = async e => { e.preventDefault(); const k = b.dataset.ts, v = box.querySelector(`[data-tk="${k}"]`).value;
    try { await rpcSave('mapmate_admin_text_setting', { p_key: k, p_value: v }, k === 'join_code' ? (v.trim() ? 'Join code saved' : 'Join code switched off') : 'Allowed domains saved'); } catch (er) { toast(er.message); return; } pgSettings(); });
  box.querySelectorAll('[data-ss]').forEach(b => b.onclick = async e => { e.preventDefault(); const k = b.dataset.ss, v = +box.querySelector(`[data-sk="${k}"]`).value;
    try { await rpcSave('mapmate_admin_setting', { p_key: k, p_value: v }, 'Setting saved'); } catch (er) { toast(er.message); return; } loadMe().catch(() => {}); });
}
// ---------- admin: trusted results & notifications ----------
async function mmPairAdmin(key) {
  const v = await modal({ title: 'Change or delete the result', body: `<div class="fixform"><div class="sub">${esc(key)}</div>
      <label class="fixrow"><input type="radio" name="pav" value="Same"> Confirm: Same hotel</label><label class="fixrow"><input type="radio" name="pav" value="Different"> Confirm: Different hotels</label>
      <label class="fixrow"><input type="radio" name="pav" value="__del"> Delete the trusted / admin result (votes before now no longer count; trust starts again)</label><div class="msg bad merr"></div></div>`,
    buttons: [{ label: 'Cancel', cls: 'ghost', value: null }, { label: 'Save', value: m => m.querySelector('input[name=pav]:checked').value, validate: m => m.querySelector('input[name=pav]:checked') ? '' : 'Pick one.' }] });
  if (!v) return;
  try { await rpcSave('mapmate_admin_pair_set', { p_key: key, p_verdict: v === '__del' ? null : v }, v === '__del' ? 'Deleted' : 'Result set'); } catch (e) { toast(e.message); return; }
  await mmLoadStates(); if (document.body.dataset.page === 'trusted') pgTrusted(); else cmpPaint();
}
const mmDev = ua => { ua = String(ua || ''); const b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : ''; const o = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone / iPad' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : ''; return b ? `${b}${o ? ' on ' + o : ''}` : ''; };
const mmAcctNote = n => `<li${n.seen ? '' : ' class="fbnew"'}>${n.seen ? '' : '<span class="newtag">New</span> '}<b>${esc(n.kind === 'first_setup' && n.data.self ? 'New person joined MapMate' : MM_NK[n.kind])}</b>: ${esc(n.data.name || '')} <span class="sub">${esc(n.data.email)}${n.data.ua ? ' · ' + esc(mmDev(n.data.ua)) : ''} · ${esc(fmtDT(n.created_at))}</span> ${n.kind === 'self_reset' ? `<span class="sub">proved with ${esc({ password: 'their password', app_code: 'their old app', 'password+app_code': 'password and old app', admin_code: 'an admin code' }[n.data.proof] || '')}</span> ` : ''}${n.kind !== 'reset_request' ? '<span class="sub">Not them?</span> ' : ''}${n.kind === 'reset_request' ? `<button class="sm ghost" data-nc="${esc(n.data.email)}">Give reset code</button>` : n.kind === 'first_setup' ? `<button class="sm ghost" data-nr="${esc(n.data.email)}">Reset sign-in</button>` : ''} ${n.kind !== 'reset_request' ? `<button class="sm ghost danger" data-nb="${esc(n.data.email)}">Block</button>` : ''}</li>`;
const MM_NK = { trusted: 'New trusted result', challenged: 'Trusted result challenged', disagree: 'Users disagree', reset_request: 'Sign-in reset request', first_setup: 'First-time setup done', self_reset: 'Sign-in reset done' };
async function pgTrusted(state) {
  const box = $('trustedBody'); box.innerHTML = '<div class="sub">Loading…</div>'; state = state || box.dataset.state || '';
  let ns, ps; try { [ns, ps] = await Promise.all([rpc('mapmate_admin_notifications', { p_mark_seen: true }), rpc('mapmate_admin_pairs', { p_state: state })]); } catch (e) { box.innerHTML = `<div class="msg bad">${esc(e.message)}</div>`; return; }
  box.dataset.state = state; if (ME) { ME.unseen = 0; paintMe(); }
  const names = x => esc(((x && x.names) || []).filter(Boolean).join(' vs '));
  box.innerHTML = `<h3 class="mmh3">Notifications</h3>${ns.length ? `<ul class="fblist">${ns.slice(0, 50).map(n => ['first_setup', 'reset_request', 'self_reset'].includes(n.kind) ? mmAcctNote(n) : `<li${n.seen ? '' : ' class="fbnew"'}>${n.seen ? '' : '<span class="newtag">New</span> '}<b>${esc(MM_NK[n.kind] || n.kind)}</b>: ${names(n.data)} ${n.data.verdict ? '· <b>' + esc(n.data.verdict) + '</b>' : ''} <span class="sub">${n.kind === 'disagree' ? `${n.data.same} Same / ${n.data.different} Different` : `${n.data.agree || 0} agree / ${n.data.disagree || 0} disagree`}${n.data.by ? ' · by ' + esc(prettyWho(n.data.by)) : ''} · ${esc(fmtDT(n.created_at))}</span> <button class="link" data-pa="${esc(n.pair_key)}">Change or delete</button></li>`).join('')}</ul>` : '<div class="sub">No notifications yet.</div>'}
    <h3 class="mmh3">Pairs</h3><div class="filters">${[['', 'All'], ['trusted', 'Trusted'], ['disagree', 'Users disagree'], ['admin', 'Set by an admin']].map(([k, t]) => `<button class="sm ${k === state ? '' : 'ghost'}" data-pst="${k}">${t}</button>`).join('')}</div>
    ${ps.length ? `<div class="tbl-wrap"><table class="mmtbl"><thead><tr><th>Hotels</th><th>State</th><th>Votes</th><th>Updated</th><th></th></tr></thead><tbody>${ps.map(p => { const v = p.votes || [], ns2 = v.filter(x => x.verdict === 'Same').length;
      return `<tr><td>${names(p)}</td><td>${p.state === 'trusted' ? `<b>Trusted: ${esc(p.trusted_verdict)}</b>` : p.state === 'admin' ? `<b>Admin: ${esc(p.admin_verdict)}</b> <span class="sub">${esc(p.admin_by || '')}</span>` : p.state === 'disagree' ? '<span class="mis">Users disagree</span>' : esc(p.state)}</td>
      <td>${ns2} Same · ${v.length - ns2} Different<br><span class="sub">${esc(v.map(x => `${x.name}: ${x.verdict}`).join(', '))}</span></td><td>${esc(fmtDT(p.updated_at))}</td><td><button class="sm ghost" data-pa="${esc(p.key)}">Change or delete</button></td></tr>`; }).join('')}</tbody></table></div>` : '<div class="sub">No pairs here yet.</div>'}
    <details class="mmrules"><summary>How trusted results work</summary><ul>
      <li>Each user has one vote per pair: their latest full audit result or their correction, whichever is newer. Free checks and answers marked "Manual check recommended" never count.</li>
      <li>A pair becomes trusted when at least ${esc((ME.settings || {}).trust_users || 3)} different users agree and they outnumber the others ${esc((ME.settings || {}).trust_ratio || 3)} to 1. Admins are told.</li>
      <li>If users split without reaching that, the pair is marked "Users disagree" and admins are told. If someone disagrees with a trusted result, it stays trusted but admins are told it was challenged.</li>
      <li>An admin result overrides everything and is not changed by votes. Deleting a trusted or admin result starts the count again from that moment.</li>
      <li>The same pair is found again even with small spelling differences (very similar names in the same cities), in either order.</li></ul></details>`;
  box.querySelectorAll('[data-nc]').forEach(b => b.onclick = () => mmResetCode(b.dataset.nc, () => pgTrusted()));
  box.querySelectorAll('[data-nr]').forEach(b => b.onclick = () => mmReset(b.dataset.nr, () => pgTrusted()));
  box.querySelectorAll('[data-nb]').forEach(b => b.onclick = async () => { if (!await confirmBox('Block this user?', `${esc(b.dataset.nb)} is signed out now and cannot sign in until an admin unblocks them in Users & access.`, 'Block', 'Cancel', true)) return;
    try { const us = await rpc('mapmate_admin_users'); const u = us.find(x => x.email === b.dataset.nb) || {}; await rpcSave('mapmate_admin_user_set', { p_email: b.dataset.nb, p_name: u.name || '', p_role: u.role || 'user', p_status: 'blocked' }, 'Blocked'); } catch (e) { toast(e.message); return; } pgTrusted(); });
  box.querySelectorAll('[data-pa]').forEach(b => b.onclick = () => mmPairAdmin(b.dataset.pa));
  box.querySelectorAll('[data-pst]').forEach(b => b.onclick = () => pgTrusted(b.dataset.pst || ' ').then(() => {}));
}
// ---------- admin: usage ----------
async function pgUsage(days) {
  const box = $('usageBody'); days = days || +box.dataset.days || 7; box.dataset.days = days; box.innerHTML = '<div class="sub">Loading…</div>';
  let u; try { u = await rpc('mapmate_admin_usage', { p_days: days }); } catch (e) { box.innerHTML = `<div class="msg bad">${esc(e.message)}</div>`; return; }
  const t = u.totals || {}, R2 = { fast: 'Fast check chosen', limit: 'Daily limit reached', queue: 'Queue full', busy: 'Already running', failed: 'Audit failed', error: 'Could not send', slow_start: 'Runner slow to start', slow_done: 'Audit too slow' };
  box.innerHTML = `<div class="filters">${[[1, 'Today'], [7, 'Last 7 days'], [30, 'Last 30 days']].map(([d, l]) => `<button class="sm ${d === days ? '' : 'ghost'}" data-ud="${d}">${l}</button>`).join('')}</div>
    <div class="mmtiles">${[['Compares', t.all], ['Full audits', t.audit], ['Free checks', t.free], ['Saved results reused', t.reused], ['Pairs', t.pairs]].map(([l, n]) => `<div class="mmtile"><b>${n || 0}</b><span>${l}</span></div>`).join('')}</div>
    <h3 class="mmh3">By user</h3>${(u.by_user || []).length ? `<div class="tbl-wrap"><table class="mmtbl"><thead><tr><th>User</th><th>Compares</th><th>Full audits</th><th>Free checks</th><th>Reused</th></tr></thead><tbody>${u.by_user.map(x => `<tr><td>${esc(x.name || x.email)}</td><td>${x.all_n}</td><td>${x.audit}</td><td>${x.free}</td><td>${x.reused}</td></tr>`).join('')}</tbody></table></div>` : '<div class="sub">No Compares in this period.</div>'}
    <h3 class="mmh3">Free checks, by reason</h3>${Object.keys(u.by_reason || {}).length ? `<ul>${Object.entries(u.by_reason).map(([k, n]) => `<li>${esc(R2[k] || k)}: <b>${n}</b></li>`).join('')}</ul>` : '<div class="sub">Not used in this period.</div>'}`;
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
// a page opened before a deploy keeps the old code: check for a newer build and offer a reload (nothing reloads by itself)
async function mmNewBuild() {
  if (/BUILD\*/.test(BUILD) || $('mmnewver')) return;
  try {
    const t = await (await fetch(location.pathname + '?v=' + Date.now(), { cache: 'no-store' })).text(), m = t.match(/const BUILD = '([^']+)'/);
    if (!m || m[1] === BUILD) return;
    const d = document.createElement('div'); d.id = 'mmnewver'; d.className = 'mmnewver';
    d.innerHTML = 'A new version of MapMate is ready. <button type="button" class="sm">Reload</button> <span class="sub">(finish what you are typing first)</span>';
    d.querySelector('button').onclick = () => location.reload(); document.body.appendChild(d);
  } catch (e) {}
}
setInterval(mmNewBuild, 5 * 60000); window.addEventListener('focus', () => { clearTimeout(mmNewBuild.t); mmNewBuild.t = setTimeout(mmNewBuild, 1000); });
