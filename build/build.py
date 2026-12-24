import datetime, re
import os; B = os.path.dirname(os.path.abspath(__file__)) + '/'
build = 'mapmate-' + datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d-%H%M')
logo = open(B + 'logo.svg').read().strip()   # the file (browser tab) keeps its own colour; inside the page the logo follows the theme
def logo_at(px): return re.sub('#4f46e5', 'var(--logo)', logo).replace('<svg ', f'<svg width="{px}" height="{px}" aria-hidden="true" ', 1)
js = '\n'.join(open(B + f).read() for f in ['mm_base.js', 'aud_fmt.js', 'aud_modal.js', 'aud_links.js', 'aud_misc.js', 'aud_nav.js', 'cmp_mm.js', 'mm_paste.js', 'mm_fields.js', 'mm_sites.js', 'mm_ai.js', 'mm_themes.js', 'mm_earth.js', 'mm_app.js'])
js = js.replace('/*BUILD*/', build).replace("localStorage.setItem('auditNav'", "localStorage.setItem('mapmateNav'")
html = open(B + 'mm_shell.html').read()
cmpcss = lambda t: re.sub(r'#cmp(?=[ .:\[])', ':is(#cmp, .mmaires)', t)   # result-card styles also inside the AI answer check (it opens in a window)
for f in ['aud_css.css', 'mm.css', 'mm_theme.css', 'mm_themes.js', 'mm_earth.js', 'mm_app.js', 'mm_ai.js', 'cmp_mm.js']:   # colours live only in mm_tokens.css
    bad = re.findall(r'(?<![\w&/$\'"(])#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b(?!\s*[.{,\[:])|rgba?\([0-9][^)]*\)', open(B + f).read())
    assert not bad, (f, bad[:5], 'put colours in mm_tokens.css')
for k, v in [('/*MM_TOKENS*/', open(B + 'mm_tokens.css').read()), ('/*AUD_CSS*/', cmpcss(open(B + 'aud_css.css').read())), ('/*MM_CSS*/', open(B + 'mm.css').read()), ('/*MM_THEME*/', cmpcss(open(B + 'mm_theme.css').read())), ('/*LOGO28*/', logo_at(28)), ('/*LOGO26*/', logo_at(26)), ('/*LOGO24*/', logo_at(24))]:
    assert html.count(k) == 1, k; html = html.replace(k, v)
assert html.count('/*JS*/') == 1; html = html.replace('/*JS*/', js)
open(B + '../index.html', 'w').write(html)
open(B + '../logo.svg', 'w').write(logo + '\n')

print(build, len(html))
