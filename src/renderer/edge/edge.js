// Edge light: a WebGL glow hugging the screen edge, coloured from the album art and pushed by the beat,
// with embers drifting in from the border. Stops drawing completely when nothing plays.
import { boot, S, subscribe, isPlaying } from '../shared/core.js';

await boot();
const canvas = document.getElementById('c');
const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false, powerPreference: 'low-power' });

const VS = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }`;
const FS = `#version 300 es
precision highp float;
uniform vec2 res; uniform float time, level, bass, beat, high, thick, glow, radius, fade, style, flow, react, flick, sat, soft, breath;
uniform vec3 c1, c2, c3;
out vec4 o;
float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float v=0., a=.5; for(int i=0;i<4;i++){ v+=a*noise(p); p*=2.03; a*=.5; } return v; }
vec3 pal(float t){ t = fract(t); return t < .333 ? mix(c1,c2,smoothstep(0.,.333,t)) : t < .666 ? mix(c2,c3,smoothstep(.333,.666,t)) : mix(c3,c1,smoothstep(.666,1.,t)); }
void main(){
  vec2 p = gl_FragCoord.xy, h = res*.5;
  vec2 q = abs(p-h) - (h - radius);
  float sd = length(max(q,0.)) + min(max(q.x,q.y),0.) - radius;
  float d = max(0., -sd);                       // distance inward from the edge (px)
  float energy = (.55*level + .45*bass) * react;
  float b = beat * react;
  float w = thick * soft * (0.7 + 0.75*energy + 0.55*b) * (1. + breath*0.18*sin(time*0.9));
  if (d > w*4.5) { discard; }
  vec2 cdir = (p-h)/h;
  float u = atan(cdir.y, cdir.x)/6.2831853 + .5;  // position around the screen 0..1
  // flame-like turbulence along the border, faster with highs
  float n = fbm(vec2(u*(style==3.?6.:18.), time*(0.35+0.8*high) - d/w*0.6));
  float n2 = noise(vec2(u*60., time*2.));
  float wob = style==2. ? 1. : mix(1., 0.72 + 0.7*n, flick);
  float ww = w*wob;
  float core = exp(-d/(ww*.07));
  float bloom = exp(-d/(ww*.42));
  float haze = exp(-d/(ww*(style==3.?2.4:1.3)))*.22;
  float a = (core*0.95 + bloom*0.85 + haze);
  a *= mix(1., 0.75 + 0.5*n2, 0.35*flick*(1.-float(style==2.)));
  a *= 1. - breath*0.25*(0.5+0.5*sin(time*0.9));
  float t = u*(style==1.?0.:2.) + time*flow*(0.04 + 0.12*level*react);
  vec3 col = pal(t);
  if (style==1.) col = mix(c1, c2, b);        // pulse: one colour that flashes to the second on kicks
  col = mix(vec3(dot(col, vec3(.333))), col, sat);   // saturation
  col = mix(col, vec3(1.,.97,.92), core*(.25+.2*flick+.35*b)); // white-hot rim
  col = clamp(col, 0., 1.);
  float alpha = clamp(a*glow*fade, 0., 1.);
  o = vec4(col*alpha, alpha);
}`;

const PVS = `#version 300 es
in vec4 a; in vec4 b;       // a: x,y,size,life01  b: r,g,b,alpha
uniform vec2 res; out vec4 vc; out float vl;
void main(){ vec2 c = a.xy/res*2.-1.; gl_Position = vec4(c.x, c.y, 0., 1.); gl_PointSize = a.z; vc = b; vl = a.w; }`;
const PFS = `#version 300 es
precision mediump float; in vec4 vc; in float vl; out vec4 o;
void main(){ vec2 d = gl_PointCoord-.5; float r = length(d); float k = smoothstep(.5,.0,r); k = k*.7 + k*k*.3;
  float al = vc.a * k * sin(3.14159*vl); o = vec4(mix(vc.rgb, vec3(1.), k*.6)*al, al); }`;

function prog(vs, fs) {
  const p = gl.createProgram();
  for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}
const P = prog(VS, FS), PP = prog(PVS, PFS);
const U = {}; for (const n of ['res', 'time', 'level', 'bass', 'beat', 'high', 'thick', 'glow', 'radius', 'fade', 'style', 'flow', 'react', 'flick', 'sat', 'soft', 'breath', 'c1', 'c2', 'c3']) U[n] = gl.getUniformLocation(P, n);
const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
const vaoQ = gl.createVertexArray(); gl.bindVertexArray(vaoQ);
const lp = gl.getAttribLocation(P, 'p'); gl.enableVertexAttribArray(lp); gl.vertexAttribPointer(lp, 2, gl.FLOAT, false, 0, 0);

const MAXP = 1400;
const pdata = new Float32Array(MAXP * 8);
const pbuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, pbuf); gl.bufferData(gl.ARRAY_BUFFER, pdata.byteLength, gl.DYNAMIC_DRAW);
const vaoP = gl.createVertexArray(); gl.bindVertexArray(vaoP);
const la = gl.getAttribLocation(PP, 'a'), lb = gl.getAttribLocation(PP, 'b');
gl.enableVertexAttribArray(la); gl.vertexAttribPointer(la, 4, gl.FLOAT, false, 32, 0);
gl.enableVertexAttribArray(lb); gl.vertexAttribPointer(lb, 4, gl.FLOAT, false, 32, 16);
const uPres = gl.getUniformLocation(PP, 'res');

// ------------------------------------------------------------------ sizing
const q = new URLSearchParams(location.search);
let scale = 1, W = 0, H = 0;
function resize() {
  const sf = window.devicePixelRatio || 1;
  scale = S.env?.optimized ? sf * 0.5 : sf;
  W = Math.round(innerWidth * scale); H = Math.round(innerHeight * scale);
  canvas.width = W; canvas.height = H;
  gl.viewport(0, 0, W, H);
}
addEventListener('resize', resize); resize();

// ------------------------------------------------------------------ embers
const parts = [];
function spawn(n) {
  const pal = S.palette;
  for (let i = 0; i < n && parts.length < MAXP; i++) {
    const per = 2 * (W + H), s = Math.random() * per;
    let x, y, vx, vy;
    const inward = (14 + Math.random() * 70) * scale;
    if (s < W) { x = s; y = 0; vx = 0; vy = inward; }
    else if (s < W + H) { x = W; y = s - W; vx = -inward; vy = 0; }
    else if (s < 2 * W + H) { x = s - W - H; y = H; vx = 0; vy = -inward; }
    else { x = 0; y = s - 2 * W - H; vx = inward; vy = 0; }
    const tang = (Math.random() - 0.5) * 50 * scale;
    if (vx === 0) vx = tang; else vy = tang;
    const c = [pal.primary, pal.secondary, pal.light][Math.random() < 0.55 ? 0 : Math.random() < 0.6 ? 1 : 2];
    parts.push({ x, y, vx, vy, life: 0, max: 0.8 + Math.random() * 2.2, size: (2 + Math.random() * 4) * scale, c, a: 0.5 + Math.random() * 0.5 });
  }
}

// ------------------------------------------------------------------ colours (eased between songs)
const cur = { c1: [...S.palette.primary], c2: [...S.palette.secondary], c3: [...S.palette.tertiary] };
function easeColors(dt) {
  const k = 1 - Math.exp(-dt * 2.5);
  let tgt = { c1: S.palette.primary, c2: S.palette.secondary, c3: S.palette.tertiary };
  const mode = S.settings.edge.color || 'album';
  const pastel = (c) => c.map(v => v * 0.55 + 255 * 0.32);
  if (mode === 'pastel') tgt = { c1: pastel(tgt.c1), c2: pastel(tgt.c2), c3: pastel(tgt.c3) };
  else if (mode === 'mono') tgt = { c1: tgt.c1, c2: tgt.c1.map(v => v * 0.85), c3: tgt.c1.map(v => Math.min(255, v * 1.1)) };
  else if (mode === 'warm') tgt = { c1: [255, 176, 96], c2: [255, 140, 70], c3: [255, 214, 160] };
  else if (mode === 'moon') tgt = { c1: [150, 180, 255], c2: [190, 160, 255], c3: [210, 230, 255] };
  if (mode === 'album' && S.settings.accent && S.settings.accent !== 'album') {
    const n = parseInt(S.settings.accent.slice(1), 16); const a = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    tgt.c1 = a; tgt.c2 = a.map(v => Math.min(255, v * 1.15)); tgt.c3 = a.map(v => v * 0.8);
  }
  for (const k2 of ['c1', 'c2', 'c3']) for (let i = 0; i < 3; i++) cur[k2][i] += (tgt[k2][i] - cur[k2][i]) * k;
}

// ------------------------------------------------------------------ loop
const STYLES = { flow: 0, pulse: 1, solid: 2, aurora: 3 };
let fade = 0, running = false, last = performance.now(), t0 = performance.now(), accum = 0;
const A = { level: 0, bass: 0, beat: 0, high: 0 };

function frame(now) {
  const e = S.settings.edge;
  const dt = Math.min(0.05, (now - last) / 1000);
  const cap = S.cap || (S.env?.optimized ? 30 : 0);
  const minDt = cap ? 1 / (cap + 1) : 0;
  if (now - last < minDt * 1000) { requestAnimationFrame(frame); return; }
  last = now;
  const playing = isPlaying() || (S.local && S.local.playing);
  const target = playing ? 1 : (e.idleFade ? 0 : 0.35);
  fade += (target - fade) * (1 - Math.exp(-dt * (playing ? 3 : 1.4)));   // eases to a stop on pause
  for (const k of ['level', 'bass', 'beat', 'high']) A[k] += ((S.audio[k] || 0) - A[k]) * (k === 'beat' ? 0.6 : 0.35);
  easeColors(dt);

  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  gl.useProgram(P); gl.bindVertexArray(vaoQ);
  gl.uniform2f(U.res, W, H); gl.uniform1f(U.time, (now - t0) / 1000);
  gl.uniform1f(U.level, A.level); gl.uniform1f(U.bass, A.bass); gl.uniform1f(U.beat, A.beat); gl.uniform1f(U.high, A.high);
  gl.uniform1f(U.thick, e.thickness * scale); gl.uniform1f(U.glow, e.glow); gl.uniform1f(U.radius, e.corners * scale);
  gl.uniform1f(U.fade, fade); gl.uniform1f(U.style, STYLES[e.style] ?? 0); gl.uniform1f(U.flow, e.speed ?? 1);
  gl.uniform1f(U.react, e.react ?? 1); gl.uniform1f(U.flick, e.flicker ?? 1); gl.uniform1f(U.sat, e.color === 'pastel' ? 0.85 : (e.saturation ?? 1.3));
  gl.uniform1f(U.soft, e.softness ?? 1); gl.uniform1f(U.breath, e.breathe ? 1 : 0);
  gl.uniform3f(U.c1, ...cur.c1.map(v => v / 255)); gl.uniform3f(U.c2, ...cur.c2.map(v => v / 255)); gl.uniform3f(U.c3, ...cur.c3.map(v => v / 255));
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  // embers
  if (e.sparks) {
    const amt = e.embers ?? 1, rx = e.react ?? 1;
    const rate = (S.env?.optimized || S.cap ? 60 : 190) * amt * (0.25 + A.level * 1.1 * rx) * fade;
    accum += rate * dt + (A.beat > 0.85 && playing && rx > 0.3 ? (S.env?.optimized ? 3 : 10) * fade * amt * rx : 0);
    const n = accum | 0; accum -= n; spawn(n);
    let j = 0;
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i]; p.life += dt;
      if (p.life >= p.max) { parts.splice(i, 1); continue; }
      const boost = 1 + A.beat * 1.5 * (e.react ?? 1);
      p.x += p.vx * dt * boost; p.y += p.vy * dt * boost; p.vx *= 0.985; p.vy *= 0.985;
      const o = j * 8; j++;
      pdata[o] = p.x; pdata[o + 1] = H - p.y; pdata[o + 2] = p.size * (1 + A.beat * 0.6); pdata[o + 3] = p.life / p.max;
      pdata[o + 4] = p.c[0] / 255; pdata[o + 5] = p.c[1] / 255; pdata[o + 6] = p.c[2] / 255; pdata[o + 7] = p.a * fade;
    }
    if (j) {
      gl.useProgram(PP); gl.bindVertexArray(vaoP);
      gl.bindBuffer(gl.ARRAY_BUFFER, pbuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pdata, 0, j * 8);
      gl.uniform2f(uPres, W, H);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawArrays(gl.POINTS, 0, j);
    }
  }

  drawEq(dt, fade);

  if (!playing && fade < 0.003 && parts.length === 0) {
    running = false; gl.clear(gl.COLOR_BUFFER_BIT); return;   // rests in silence: no more frames
  }
  requestAnimationFrame(frame);
}
// ------------------------------------------------------------------ equalizer (spectrum bars along the edge)
const eqc = document.getElementById('eq'), eg = eqc.getContext('2d');
let eqVals = new Float32Array(96);
function eqResize() { eqc.width = Math.round(innerWidth * (window.devicePixelRatio || 1)); eqc.height = Math.round(innerHeight * (window.devicePixelRatio || 1)); }
addEventListener('resize', eqResize); eqResize();
let eqWasOn = false;
function drawEq(dt, fade) {
  const e = S.settings.edge, mode = e.eq || 'off';
  if (mode === 'off') { if (eqWasOn) { eg.clearRect(0, 0, eqc.width, eqc.height); eqWasOn = false; } return; }
  eqWasOn = true;
  const bands = S.audio.bands || [];
  const n = Math.max(8, Math.min(96, e.eqBars || 48));
  const Wc = eqc.width, Hc = eqc.height, sf = window.devicePixelRatio || 1;
  eg.clearRect(0, 0, Wc, Hc);
  if (fade < 0.01) return;
  const maxH = (e.eqHeight || 90) * sf, gap = 3 * sf, bw = (Wc - gap * (n + 1)) / n;
  const c1 = cur.c1, c2 = cur.c2;
  const grad = (y0, y1) => { const g = eg.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, `rgba(${c2.map(v => v | 0)},0)`); g.addColorStop(1, `rgba(${c1.map(v => v | 0)},${0.85 * fade})`); return g; };
  const k = 1 - Math.exp(-dt * 14), soft = e.react ?? 1;
  for (let i = 0; i < n; i++) {
    const src = bands.length ? bands[Math.floor(i / n * bands.length)] || 0 : 0;
    const v = Math.min(1, src * (0.4 + 0.6 * soft));
    eqVals[i] += (v - eqVals[i]) * (v > eqVals[i] ? k : k * 0.35);
  }
  eg.globalCompositeOperation = 'lighter';
  const drawRow = (bottom) => {
    eg.fillStyle = bottom ? grad(Hc - maxH, Hc) : grad(maxH, 0);
    for (let i = 0; i < n; i++) {
      const h = Math.max(2 * sf, eqVals[i] * maxH), x = gap + i * (bw + gap);
      const r = Math.min(bw / 2, 4 * sf);
      eg.beginPath();
      if (bottom) eg.roundRect(x, Hc - h, bw, h + r, r); else eg.roundRect(x, -r, bw, h + r, r);
      eg.fill();
    }
  };
  drawRow(true);
  if (mode === 'mirror') drawRow(false);
  eg.globalCompositeOperation = 'source-over';
}

function wake() { if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); } }

subscribe((what) => {
  if (what === 'media' || what === 'local' || what === 'settings') wake();
  if (what === 'env' || what === 'cap') { resize(); wake(); }
});
wake();
