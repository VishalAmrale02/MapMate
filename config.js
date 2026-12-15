// Public settings for MapMate (the publishable key is safe in the browser: MapMate's own tables are locked and every
// MapMate action goes through database functions that check the session and the role).
// Requests go through this site's /sb rewrite (set on the Render static site) because some networks block *.supabase.co.
window.MAPMATE_CONFIG = {
  supabaseUrl: location.origin + '/sb',
  supabaseDirectUrl: 'https://vseosfzshbjjlnzeaegu.supabase.co',
  supabaseAnonKey: 'sb_publishable_kWkqFCsC2PokKI8Aq4VHgw_Y7TBTh3f',
};
// local preview without the rewrite: open the page with ?direct=1
if (/[?&]direct=1/.test(location.search)) window.MAPMATE_CONFIG.supabaseUrl = window.MAPMATE_CONFIG.supabaseDirectUrl;
