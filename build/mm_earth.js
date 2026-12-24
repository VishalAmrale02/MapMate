// ---------- the 3D Earth theme: one Earth behind the page that turns while you scroll ----------
// Nothing here runs or loads in the other themes. It draws only while something moves, so it is idle on a page that stands still.
// Picture: Natural Earth map (public domain) from the three-globe package, 245 KB, loaded once and kept by the browser.
const MM_EARTH_IMG = window.MM_EARTH_IMG || 'https://cdn.jsdelivr.net/npm/three-globe@2.45.7/example/img/earth-day.jpg';
const mmEarth = (() => {
  const root = document.documentElement, still = matchMedia('(prefers-reduced-motion: reduce)');
  let box, cv, gl, U, on = false, slow = false, raf = 0, t0 = 0, turn = 0, goal = 0, tops = new WeakMap(), page = '', late = 0;
  const css = n => getComputedStyle(root).getPropertyValue(n).trim();
  const rgb = n => { const h = css(n).slice(1); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255); };
  const signin = () => !$('login').classList.contains('hidden');
  const FS = `precision highp float; uniform vec2 size, mid; uniform float r, turn, light, ready; uniform vec3 space, glow; uniform sampler2D map;
    float rnd(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void main() {
      vec2 px = gl_FragCoord.xy, p = (px - mid) / r; float d = length(p); vec3 c = space;
      vec2 cell = floor((px + turn * r * .06) / 34.), at = fract((px + turn * r * .06) / 34.) - .2 - .6 * vec2(rnd(cell), rnd(cell + 7.)); float s = rnd(cell + 3.);
      if (s > .72) c += glow * smoothstep(.05, .0, length(at)) * s * .7;
      c += glow * .42 * light * exp(-max(d - 1., 0.) * 9.) * (.45 + .55 * smoothstep(-.8, .8, dot(p, vec2(.75, .5)))) * step(1., d);
      if (d < 1.005) {
        vec3 n = vec3(p, sqrt(max(0., 1. - d * d))); float a = .32; vec3 q = vec3(n.x, n.y * cos(a) + n.z * sin(a), n.z * cos(a) - n.y * sin(a));
        vec2 uv = vec2(fract((atan(q.x, q.z) + turn) / 6.2831853 + .5), .5 - asin(clamp(q.y, -1., 1.)) / 3.1415927);
        vec3 land = mix(glow * .35, texture2D(map, uv).rgb, ready); float sun = dot(n, normalize(vec3(.62, .42, .66)));
        vec3 e = land * (.05 + 1.05 * smoothstep(-.12, .95, sun)) + glow * pow(1. - n.z, 3.) * .75 * smoothstep(-.35, .7, sun);
        c = mix(e * light, c, smoothstep(.995, 1.005, d));
      }
      gl_FragColor = vec4(c, 1.);
    }`;
  function make() {
    box = document.createElement('div'); box.id = 'earth'; box.setAttribute('aria-hidden', 'true'); cv = document.createElement('canvas'); box.append(cv); document.body.prepend(box);
    const o = { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' };
    gl = cv.getContext('webgl', { ...o, failIfMajorPerformanceCaveat: true });
    if (!gl) { cv.remove(); cv = document.createElement('canvas'); box.append(cv); gl = cv.getContext('webgl', o); slow = true; }   // no graphics card: small and without gliding
    if (gl) try {
      const pr = gl.createProgram(), add = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(pr, x); };
      add(gl.VERTEX_SHADER, 'attribute vec2 v; void main() { gl_Position = vec4(v, 0., 1.); }'); add(gl.FRAGMENT_SHADER, FS); gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw 0;
      gl.useProgram(pr); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.bindAttribLocation(pr, 0, 'v'); gl.vertexAttribPointer(gl.getAttribLocation(pr, 'v'), 2, gl.FLOAT, false, 0, 0);
      U = {}; for (const k of ['size', 'mid', 'r', 'turn', 'light', 'ready', 'space', 'glow']) U[k] = gl.getUniformLocation(pr, k);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3));
      for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => { if (gl.isContextLost()) return; gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, im); gl.uniform1f(U.ready, 1); draw(); }; im.src = MM_EARTH_IMG;
      cv.addEventListener('webglcontextlost', () => { gl = null; box.classList.add('flat'); });
    } catch (e) { gl = null; }
    if (!gl) box.classList.add('flat');   // no 3D in this browser: a painted Earth from the tokens
  }
  function draw() {
    if (!gl || !on) return;
    const k = slow ? .5 : Math.min(devicePixelRatio || 1, 1.5), w = Math.round(innerWidth * k), h = Math.round(innerHeight * k);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
    const wide = innerWidth > 900, r = wide ? Math.min(h * .62, w * .4) : w * .62;
    gl.uniform2f(U.size, w, h); gl.uniform2f(U.mid, wide ? w * .64 : w * .6, h * (wide ? .46 : .3)); gl.uniform1f(U.r, r); gl.uniform1f(U.turn, 1.25 + turn); gl.uniform1f(U.light, signin() ? 1 : +css('--earth-light'));
    gl.uniform3fv(U.space, rgb('--bg')); gl.uniform3fv(U.glow, rgb('--earth-glow')); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  const idle = () => signin() && !slow && !still.matches;   // on the sign-in page it also turns slowly by itself
  function step(t) {
    raf = 0; const gap = t0 ? t - t0 : 16, dt = Math.min(50, gap); t0 = t; if (!on || document.hidden) return;
    late = gap > 45 && gap < 1000 ? late + 1 : Math.max(0, late - 1); if (late > 25) slow = true;   // this computer cannot keep up: from now on small and without gliding
    if (idle()) goal += dt * .00006;
    turn = slow || still.matches ? goal : turn + (goal - turn) * (1 - Math.exp(-dt / 140)); draw();
    if (idle() || Math.abs(goal - turn) > .0005) go(); else t0 = 0;
  }
  const go = () => { if (on && gl && !raf) { raf = requestAnimationFrame(step); } };
  addEventListener('scroll', e => {
    if (!on) return; const x = e.target === document ? document.scrollingElement : e.target; if (x !== document.scrollingElement && x !== $('login')) return;
    const y = x.scrollTop, d = y - (tops.get(x) || 0); tops.set(x, y); if (still.matches) return; goal += d * .0022; go();
  }, { capture: true, passive: true });
  addEventListener('resize', () => on && draw()); document.addEventListener('visibilitychange', () => { t0 = 0; go(); });
  function sync() {
    const want = css('--earth') === '1';
    if (want && !box) make();
    if (box) box.hidden = !want; const was = on; on = want; if (!on) return;
    const pg = signin() ? 'signin' : document.body.dataset.page; if (was && page !== pg && !still.matches) goal += .7; page = pg;   // a new page turns it a little
    if (still.matches) draw(); else go(); if (!was) draw();
  }
  const mo = new MutationObserver(sync); mo.observe(root, { attributes: true }); mo.observe(document.body, { attributes: true, attributeFilter: ['data-page', 'class'] }); mo.observe($('login'), { attributes: true, attributeFilter: ['class'] });
  sync(); return { get state() { return { on, slow, gl: !!gl, turn, goal, moving: !!raf }; } };
})();
