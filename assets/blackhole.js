// A Schwarzschild black hole that swallows the night sky.
//
// The physics, applied per pixel to the live sky (WebGL):
//  • Gravitational lensing by the point-mass lens equation  β = θ − θE² / θ
//    (θ: where you see light, β: where it really came from, θE: Einstein radius).
//    Every star outside the ring has a second, flipped image inside it; stars smear into arcs near the ring.
//    Lensing conserves surface brightness, so colours are sampled, never multiplied.
//  • The shadow: light that passes closer than b = 3√3/2 · Rs ≈ 2.6 Rs is captured, so the dark disc is
//    ~2.6× the event horizon. A thin photon ring glows at its edge.
//  • A thin accretion disk seen nearly edge-on, inner edge at the ISCO (3 Rs ≈ 1.15 shadow radii),
//    temperature T ∝ r^(-3/4), Keplerian rotation ω ∝ r^(-3/2), and relativistic Doppler beaming
//    (the side spinning toward you is brighter and bluer). Its far side is lensed up over the top of the shadow.
//  • A gentle swirl near the hole stands in for frame dragging.
// Then the hole grows until there is nothing left but black.

const DURATION = 15000;

const VERT = `
attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }`;

const FRAG = `
precision highp float;
uniform sampler2D u_sky;
uniform vec2 u_res, u_c;
uniform float u_rs, u_te, u_time, u_disk, u_swirl, u_tilt;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec3 blackbody(float t){            // 0 = cool (deep red) … 1 = hot (blue-white)
  vec3 c = mix(vec3(0.9, 0.18, 0.04), vec3(1.0, 0.62, 0.25), smoothstep(0.0, 0.45, t));
  c = mix(c, vec3(1.0, 0.93, 0.82), smoothstep(0.4, 0.8, t));
  return mix(c, vec3(0.82, 0.88, 1.0), smoothstep(0.85, 1.1, t));
}
// disk emission at radius R (in shadow radii) and azimuth phi
vec3 disk(float R, float phi){
  float rin = 1.155, rout = 4.0;
  if (R < rin || R > rout) return vec3(0.0);
  float x = (R - rin) / (rout - rin);
  float temp = pow(rin / R, 0.75);
  float omega = pow(R, -1.5);
  float a = phi - u_time * omega * 2.4;
  float n = 0.55 * noise(vec2(a * 5.0, R * 4.0)) + 0.45 * noise(vec2(a * 13.0, R * 11.0));
  float beta = 0.5 / sqrt(R);                         // orbital speed as a fraction of c
  float D = 1.0 / (1.0 + beta * cos(phi));            // Doppler factor (left side approaches)
  float beam = D * D * D;
  float edge = smoothstep(0.0, 0.05, x) * (1.0 - smoothstep(0.45, 1.0, x));
  return blackbody(temp * D) * (0.3 + 0.8 * n) * edge * beam;
}

void main(){
  vec2 p = gl_FragCoord.xy;
  vec2 d = p - u_c;
  float r = length(d);
  vec2 dir = d / max(r, 0.001);
  vec3 col = vec3(0.0);

  if (r > u_rs) {
    float b = r - u_te * u_te / r;                      // lens equation
    float ang = u_swirl * u_rs / r;
    float ca = cos(ang), sa = sin(ang);
    vec2 sdir = vec2(ca * dir.x - sa * dir.y, sa * dir.x + ca * dir.y);
    vec2 uv = (u_c + sdir * b) / u_res;
    if (uv.x > 0.0 && uv.y > 0.0 && uv.x < 1.0 && uv.y < 1.0) col = texture2D(u_sky, uv).rgb;
    else col = vec3(0.004, 0.006, 0.02);
    float ring = exp(-pow((r - u_rs * 1.02) / (u_rs * 0.02 + 1.0), 2.0));
    col += (vec3(1.0, 0.82, 0.62) * u_disk + vec3(0.5, 0.6, 1.0) * 0.35) * ring * 0.8;
  }

  if (u_disk > 0.001) {
    float ct = cos(u_tilt), st = sin(u_tilt);
    vec2 q = vec2(ct * d.x + st * d.y, -st * d.x + ct * d.y) / u_rs;
    float inc = 0.16;                                     // ~81° inclination: nearly edge-on
    vec2 dq = vec2(q.x, q.y / inc);
    float R = length(dq);
    vec3 direct = disk(R, atan(dq.y, dq.x));
    float rr = length(q);
    if (q.y < 0.0 || rr > 1.0) col += direct * u_disk;    // near half crosses in front of the shadow
    if (q.y > 0.0 && rr > 1.03) {                         // far half, lensed up and over the top
      float Rb = 1.155 + (rr - 1.03) * 6.0;
      float fadePlane = smoothstep(0.0, 0.22, q.y / rr);   // blend into the direct image at the disk plane
      col += disk(Rb, atan(q.y, q.x) + 3.14159) * u_disk * (1.0 - smoothstep(1.3, 1.55, rr)) * 0.8 * fadePlane;
    }
  }
  col = 1.0 - exp(-col * 1.15);                           // soft tone-mapping: bright, never blown out
  gl_FragColor = vec4(col, 1.0);
}`;

function rumble(audio) {
  const ctx = audio && audio.ctx;
  if (!ctx || audio.muted) return null;
  ctx.resume();
  const len = ctx.sampleRate * 2;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; data[i] = last * 3.5; }
  const noise = ctx.createBufferSource();
  noise.buffer = buf; noise.loop = true;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = 110;
  const sub = ctx.createOscillator();
  sub.frequency.value = 36;
  const subGain = ctx.createGain();
  subGain.gain.value = 0.35;
  const out = ctx.createGain();
  out.gain.value = 0;
  noise.connect(lp).connect(out);
  sub.connect(subGain).connect(out);
  out.connect(ctx.destination);
  const now = ctx.currentTime;
  out.gain.linearRampToValueAtTime(0.9, now + DURATION / 1000 * 0.9);
  out.gain.linearRampToValueAtTime(0, now + DURATION / 1000 + 0.6);
  noise.start(); sub.start();
  sub.frequency.linearRampToValueAtTime(24, now + DURATION / 1000);
  return () => { try { noise.stop(now + DURATION / 1000 + 1); sub.stop(now + DURATION / 1000 + 1); } catch { /* ignore */ } };
}

export function consume({ lock, sky, audio, onStart, onProgress }) {
  return new Promise((resolve) => {
    const src = sky && sky.c;
    const canvas = document.createElement('canvas');
    canvas.className = 'bh';
    lock.append(canvas);
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const W = innerWidth, H = innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const diag = Math.hypot(canvas.width, canvas.height);

    const gl = canvas.getContext('webgl', { antialias: false, preserveDrawingBuffer: false });
    let draw;
    if (gl && src) {
      const sh = (type, code) => { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); return s; };
      const prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) console.warn(gl.getProgramInfoLog(prog));
      gl.useProgram(prog);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'a');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const u = (n) => gl.getUniformLocation(prog, n);
      const U = { res: u('u_res'), c: u('u_c'), rs: u('u_rs'), te: u('u_te'), time: u('u_time'), disk: u('u_disk'), swirl: u('u_swirl'), tilt: u('u_tilt') };
      gl.viewport(0, 0, canvas.width, canvas.height);
      draw = (s) => {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
        gl.uniform2f(U.res, canvas.width, canvas.height);
        gl.uniform2f(U.c, s.cx * dpr, canvas.height - s.cy * dpr);
        gl.uniform1f(U.rs, s.rs);
        gl.uniform1f(U.te, s.te);
        gl.uniform1f(U.time, s.time);
        gl.uniform1f(U.disk, s.disk);
        gl.uniform1f(U.swirl, s.swirl);
        gl.uniform1f(U.tilt, -0.12);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      };
    } else {
      // No WebGL: a simpler hole with a glowing edge.
      const c2 = canvas.getContext('2d');
      draw = (s) => {
        c2.clearRect(0, 0, canvas.width, canvas.height);
        if (src) c2.drawImage(src, 0, 0, canvas.width, canvas.height);
        const x = s.cx * dpr, y = s.cy * dpr;
        const g = c2.createRadialGradient(x, y, s.rs * 0.98, x, y, s.rs * 1.5);
        g.addColorStop(0, `rgba(255,190,140,${0.8 * s.disk})`); g.addColorStop(1, 'rgba(255,120,60,0)');
        c2.fillStyle = g; c2.beginPath(); c2.arc(x, y, s.rs * 1.5, 0, Math.PI * 2); c2.fill();
        c2.fillStyle = '#000'; c2.beginPath(); c2.arc(x, y, s.rs, 0, Math.PI * 2); c2.fill();
      };
    }

    const stopSound = rumble(audio);
    if (onStart) onStart();
    const cx = W / 2, cy = H / 2;
    const t0 = performance.now();
    const ease = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

    const frame = (now) => {
      const k = Math.min(1, (now - t0) / DURATION);
      if (onProgress) onProgress(k);
      const rs = 1.5 + diag * 0.62 * Math.pow(k, 3.1);                 // grows, faster and faster
      const state = {
        cx, cy, rs,
        te: rs * (2.3 + 0.6 * k),
        time: (now - t0) / 1000,
        disk: ease(0.02, 0.25, k) * (1 - ease(0.62, 0.9, k)),
        swirl: 0.6 + 1.8 * k,
      };
      draw(state);
      // the whole screen trembles harder as it grows
      const amp = (2 + 18 * Math.pow(k, 1.4)) * (1 - ease(0.94, 1, k));
      lock.style.transform = `translate(${((Math.random() * 2 - 1) * amp).toFixed(1)}px, ${((Math.random() * 2 - 1) * amp).toFixed(1)}px) rotate(${((Math.random() * 2 - 1) * amp * 0.02).toFixed(3)}deg) scale(1.04)`;
      if (k < 1) { requestAnimationFrame(frame); return; }
      lock.style.transform = '';
      if (sky && sky.stop) sky.stop();
      canvas.remove();
      if (stopSound) stopSound();
      resolve();
    };
    requestAnimationFrame(frame);
  });
}
