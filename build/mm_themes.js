// ---------- themes: the values are in mm_tokens.css; here only the names, the picker and remembering the choice ----------
const MM_THEMES = [['indigo', 'Indigo', 'The look until now'], ['clean', 'Clean light', 'White and grey'], ['ocean', 'Ocean', 'Navy and blue'], ['sunny', 'Sunny', 'Yellow and black'], ['plum', 'Plum', 'Pink and plum'], ['dark', 'Dark', 'Easy on the eyes'], ['earth', '3D Earth', 'Turns while you scroll']];
const mmThemeOk = t => MM_THEMES.some(x => x[0] === t);
const mmThemeName = t => (MM_THEMES.find(x => x[0] === t) || ['', ''])[1];
const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} };
let mmThemeN = 0, mmThemeBusy = 0;   // so a slow answer from the database never undoes a choice made meanwhile
const mmThemeNow = () => document.documentElement.getAttribute('data-theme') || 'indigo';
const mmThemeOwnKey = () => 'mapmateThemeOwn:' + ((ME && ME.email) || '');
const mmTeamTheme = () => { const t = ((ME && ME.settings) || {}).default_theme; return mmThemeOk(t) ? t : 'indigo'; };
// dark mode was switched on in this browser before there were themes: it counts as the person's own choice
const MM_OLD_DARK = lsGet('mapmateTheme') === 'dark' && !lsGet('mapmateThemes');
function paintTheme() {
  const d = mmThemeNow() === 'dark';
  $('themeIcon').innerHTML = d ? SUN : MOON; $('themeLabel').textContent = d ? 'Light mode' : 'Dark mode'; $('themebtn').setAttribute('aria-pressed', d ? 'true' : 'false');
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = getComputedStyle(document.documentElement).getPropertyValue('--nav-bg').trim();
}
function mmThemeApply(t) {   // this browser also keeps it, for the sign-in page and to avoid a flash on opening
  if (!mmThemeOk(t)) t = 'indigo';
  document.documentElement.setAttribute('data-theme', t); lsSet('mapmateTheme', t); lsSet('mapmateThemes', '1'); if (t !== 'dark') lsSet('mapmateLight', t);
  paintTheme();
}
// the person's choice: from the database (every browser), else from this browser; none = the team's theme
function mmThemeOwn() { const t = (ME && ME.prefs && ME.prefs.theme) || lsGet(mmThemeOwnKey()) || (MM_OLD_DARK ? 'dark' : ''); return t === 'team' || mmThemeOk(t) ? t : ''; }
function mmThemeSync() {
  if (!ME) return;
  const own = mmThemeOwn(); mmThemeApply(mmThemeOk(own) ? own : mmTeamTheme());
  if (own && ME.prefs && 'theme' in ME.prefs && !ME.prefs.theme) mmThemeSave(own);   // chosen in this browser before the database could keep it
}
async function mmThemeSave(t) {
  mmThemeN++; mmThemeBusy++; lsSet(mmThemeOwnKey(), t); if (ME) ME.prefs = { ...(ME.prefs || {}), theme: t };
  try { await rpc('mapmate_pref_set', { p_key: 'theme', p_value: t }); return true; } catch (e) { return false; } finally { mmThemeBusy--; }
}
async function mmThemeChoose(t) {   // 'team' = follow the team's theme
  mmThemeApply(t === 'team' ? mmTeamTheme() : t); const all = await mmThemeSave(t);
  if (!all) toast('Theme changed in this browser. It could not be saved for your other browsers.');
}
$('themebtn').onclick = () => mmThemeChoose(mmThemeNow() === 'dark' ? (mmThemeOk(lsGet('mapmateLight')) ? lsGet('mapmateLight') : mmTeamTheme() === 'dark' ? 'indigo' : mmTeamTheme()) : 'dark');
$('themepick').onclick = () => {
  const cards = () => MM_THEMES.map(([k, n, d]) => `<button type="button" data-th="${k}" aria-pressed="${mmThemeNow() === k}"><span class="mmthp" data-theme="${k}" aria-hidden="true"><i></i><span>Aa<em></em></span></span><span class="mmthn">${n}<small>${d}${k === mmTeamTheme() ? ' · team theme' : ''}</small></span></button>`).join('');
  modal({ title: 'Choose your theme', body: `<div class="sub">It changes at once and is remembered for you on every browser. Other people keep their own.</div><div class="mmth"></div>`,
    buttons: [{ label: 'Use the team theme', cls: 'ghost', value: 'team' }, { label: 'Done', value: null }],
    onOpen: m => { const paint = () => { m.querySelector('.mmth').innerHTML = cards(); m.querySelectorAll('[data-th]').forEach(b => b.onclick = () => { mmThemeChoose(b.dataset.th); paint(); m.querySelector(`[data-th="${b.dataset.th}"]`).focus(); }); }; paint(); } }).then(v => { if (v === 'team') mmThemeChoose('team'); });
};
// sign-in page: MapMate does not know the person yet, so it shows the theme last used in this browser, else the team's theme
async function mmThemeSignIn() {
  if (lsGet('mapmateThemes') || MM_OLD_DARK) return;
  try { const { data, error } = await sb.rpc('mapmate_default_theme'); if (!error && mmThemeOk(data) && !ME) { document.documentElement.setAttribute('data-theme', data); paintTheme(); } } catch (e) {}
}
// admin: Settings
function mmThemeSetHtml() {
  return `<h3 class="mmh3">Theme</h3><div class="mmset"><label class="mmsetrow"><span><b>Team theme</b><br><span class="sub">For the sign-in page on a new browser and for everyone who has not picked their own theme. People can still pick their own with the Theme button.</span></span><select id="mmteamth">${MM_THEMES.map(([k, n]) => `<option value="${k}"${k === mmTeamTheme() ? ' selected' : ''}>${n}</option>`).join('')}</select><button class="sm" id="mmteamths">Save</button></label></div>`;
}
function mmThemeSetWire(box, reload) {
  $('mmteamths').onclick = async e => { e.preventDefault(); const t = $('mmteamth').value;
    try { await rpcSave('mapmate_admin_text_setting', { p_key: 'default_theme', p_value: t }, 'Team theme saved: ' + mmThemeName(t)); } catch (er) { toast(er.message); return; }
    await loadMe().catch(() => {}); reload(); };
}
