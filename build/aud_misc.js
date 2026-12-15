async function fetchAll(make) { let all = [], from = 0; for (;;) { const { data, error } = await make().range(from, from + 999); if (error) throw error; all = all.concat(data); if (data.length < 1000) return all; from += 1000; } }
let toastT = null;
function toast(text, label, fn) {
  const t = $('toast'); t.innerHTML = `<span>${esc(text)}</span>` + (label ? `<button type="button">${esc(label)}</button>` : ''); t.classList.remove('hidden');
  if (label) t.querySelector('button').onclick = () => { t.classList.add('hidden'); fn(); };
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), label ? 12000 : 6000);
}
function siteOfUrl(u) {
  let h = ''; try { h = new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch (e) { return 'Link'; }
  const K = [['booking.', 'Booking.com'], ['expedia.', 'Expedia'], ['hotels.com', 'Hotels.com'], ['skyscanner.', 'Skyscanner'], ['trip.com', 'Trip.com'], ['agoda.', 'Agoda'], ['tripadvisor.', 'Tripadvisor'], ['google.', 'Google'], ['airbnb.', 'Airbnb']];
  const k = K.find(([x]) => h.includes(x)); return k ? k[1] : h;
}
// ---------- map (OpenStreetMap, free) ----------
let leafletP = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(); if (leafletP) return leafletP;
  leafletP = new Promise((ok, bad) => { const c = document.createElement('link'); c.rel = 'stylesheet'; c.href = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(c);
    const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js'; s.onload = ok; s.onerror = () => { leafletP = null; bad(new Error('map library could not load')); }; document.head.appendChild(s); });
  return leafletP;
}
