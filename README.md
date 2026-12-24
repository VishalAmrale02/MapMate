# MapMate

Compare hotels for the Vervotech mapping team. Built from the Compare hotels tab of the Hotel Mapping Audit portal
(build 2026-12-15-compare-audit-3), with accounts, admins, history, saved results, trusted results and a free fallback.

## How it fits together
- **Site**: one static page (`index.html` + `config.js` + `logo.svg`), hosted as a free Render static site (render.yaml sets it up: Render > New > Blueprint > this repo).
  Render rewrite needed: `/sb/*` → `https://vseosfzshbjjlnzeaegu.supabase.co/*` (same as the audit portal).
- **Database**: the audit portal's Supabase project. MapMate has its own tables (`mapmate_*`), locked (no direct access);
  the site only calls `mapmate_*` functions, which check the MapMate session and the admin role on the server.
- **Audit runner**: the existing runner, unchanged. A Compare becomes a hidden job exactly like the audit portal's Compare tab
  (`env = 'compare'`, file name `Compare - ...`, file under `audit-files/mapmate/<job id>/compare.xlsx`), so it never shows in the
  audit portal's Files, Reports or Excel downloads, and Compare jobs keep priority.
- **Sign-in**: Supabase Auth (same accounts as the audit portal): email code or the audit portal password. Only people in
  MapMate's Users & access can sign in. MapMate then keeps its own session (90 days, extended on every visit).
- **Free check**: when the daily limit or queue limit is reached, the runner is slow or the job fails, the page shows the
  audit portal's quick look (audit rules in the browser + OpenStreetMap / Wikidata), labelled "Free check (not the full audit)".

## Files
- `supabase/001_mapmate_tables.sql`, `002_mapmate_functions.sql`, `003_mapmate_admins.sql`: database setup (already applied).
- The page is generated from the audit portal's code plus MapMate's own parts; edit `index.html` directly for small changes.

## Themes
- All colours, fonts and corner sizes are in `build/mm_tokens.css`, one block per theme (Indigo, Clean light, Ocean, Sunny, Plum, Dark, 3D Earth).
  The other CSS files only use the names; `build/build.py` stops if a colour is written anywhere else.
- `build/mm_themes.js` has the names, the Theme button, the Dark mode button and the team theme in Settings.
- The choice is kept per person in `mapmate_user_prefs.theme` and the team theme in `mapmate_settings.default_theme` (`supabase/027_mapmate_themes.sql`, undo `027_undo.sql`). The list of allowed names is in `supabase/028_mapmate_earth_theme.sql`.
- `build/mm_earth.js` draws the 3D Earth. It runs only in that theme, draws only while something moves, and stands still when the computer asks for reduced motion.
- After changing anything in `build/`, run `python3 build/build.py`: it writes `index.html`.
